import {
  db, type HeldBatch, type LocalProductBatch, type LocalStockTransfer, type LocalStockTransferItem, type LocationStock,
} from '../database/dexieDb';
import { useSettingsStore } from '../store/settingsStore';
import { daysToExpiry, type BatchHistoryEntry } from './BatchService';
import { LocationService } from './LocationService';
import type { StockMovementRecord } from './StockService';

/*
 * How stock per location is modelled
 *
 * A product (and a variant) has one stock number. It is the shelf of the shop this computer
 * stands in: sales, returns, deliveries and counts change it and nothing else. Every other
 * shop keeps its quantities in location_stock, which only transfers fill and empty.
 *
 *   sent      the quantity leaves the sender
 *   received  it arrives at the receiver
 *   between   it is on the way, listed on the transfer and in neither shop
 *
 * So a transfer never changes what the business owns, unless goods are reported missing on
 * arrival. Moving this computer to another shop (switchShelf) swaps the two sets of numbers.
 * Once shops have had stock of their own they stay separate, sold out or not.
 *
 * Batches follow the goods. A sale takes from any batch of the product, so a batch record
 * only counts the units on this shelf. Units elsewhere are noted by batch id on their
 * location_stock row, or on the transfer item while on the way, and are added back to the
 * same record (same number and expiry) when they return to a shelf.
 */

export type TransferErrorCode =
  | 'SAME_LOCATION' | 'UNKNOWN_LOCATION' | 'NO_ITEMS' | 'UNKNOWN_PRODUCT' | 'INVALID_QUANTITY'
  | 'NOT_ENOUGH_STOCK' | 'NOT_FOUND' | 'WRONG_STATUS';

export class TransferError extends Error {
  constructor(readonly code: TransferErrorCode, readonly productName?: string) {
    super(code);
    this.name = 'TransferError';
  }
}

export interface StockLine {
  /** product id, or product id and variant id: one entry of the list */
  key: string;
  productId: string;
  variantId?: string;
  name: string;
  /** Codes a scanner may send for this line, with how many units one scan stands for */
  codes: Array<{ code: string; units: number }>;
  quantity: number;
  costPrice: number;
}

export type TransferWithItems = LocalStockTransfer & { items: LocalStockTransferItem[] };

export interface NewTransfer {
  workspaceId: string;
  fromLocationId: string;
  toLocationId: string;
  userId: string;
  items: Array<{ productId: string; variantId?: string; quantity: number }>;
  notes?: string;
  /** Send at once, in the same transaction */
  send?: boolean;
}

/** A transfer in one of these has not arrived and was not cancelled */
export const OPEN_TRANSFER_STATUSES = ['requested', 'approved', 'shipped'];

const roundQuantity = (quantity: number) => Math.round(quantity * 1000) / 1000;
const lineKey = (productId: string, variantId?: string) => (variantId ? `${productId}:${variantId}` : productId);
const stockId = (locationId: string, productId: string, variantId?: string) => `${locationId}:${productId}:${variantId ?? ''}`;
const shelfKey = (workspaceId: string) => `stock_shelf:${workspaceId}`;
const pending = { _synced: false, _dirty: true };

const tables = () => [
  db.stock_transfers, db.stock_transfer_items, db.location_stock, db.products, db.product_variants,
  db.product_batches, db.batch_transactions, db.stock_movements, db.locations, db.sync_metadata, db.product_barcodes,
];

/** The shop whose stock is the number on the product itself. Only reads, so live queries may call it. */
async function readShelf(workspaceId: string): Promise<string | undefined> {
  const stored = await db.sync_metadata.get({ key: shelfKey(workspaceId) });
  if (stored && (await db.locations.get(stored.value))) return stored.value;
  const active = await LocationService.getAllLocations(workspaceId);
  const chosen = useSettingsStore.getState().locationId;
  return (active.find((l) => l.id === chosen) ?? active[0])?.id;
}

/** As readShelf, creating the first shop when there is none. Call inside a write transaction. */
const shelfLocation = async (workspaceId: string): Promise<string> =>
  (await readShelf(workspaceId)) ?? (await LocationService.getOrCreateDefaultLocation(workspaceId)).id;

async function rememberShelf(workspaceId: string, locationId: string): Promise<void> {
  const row = await db.sync_metadata.get({ key: shelfKey(workspaceId) });
  await db.sync_metadata.put({ ...row, key: shelfKey(workspaceId), value: locationId, updated_at: new Date() });
}

/** Sellable things of the workspace with their quantity on the shelf of this computer */
async function shelfLines(workspaceId: string): Promise<StockLine[]> {
  const [products, variants, barcodes] = await Promise.all([
    db.products.where('workspace_id').equals(workspaceId).filter((p) => !p._deleted).toArray(),
    db.product_variants.where('workspace_id').equals(workspaceId).filter((v) => !v._deleted && v.is_active !== false).toArray(),
    db.product_barcodes.filter((b) => !b._deleted).toArray(),
  ]);
  const codes = (...values: Array<string | undefined>) => values.flatMap((code) => (code ? [{ code, units: 1 }] : []));
  return products.flatMap((product): StockLine[] => {
    const own = variants.filter((v) => v.product_id === product.id);
    if (own.length === 0) {
      const extra = barcodes.filter((b) => b.product_id === product.id).map((b) => ({ code: b.barcode, units: b.multiplier || 1 }));
      return [{
        key: product.id, productId: product.id, name: product.name, quantity: product.stock_quantity ?? 0,
        costPrice: product.cost_price ?? 0, codes: [...codes(product.barcode, product.sku), ...extra],
      }];
    }
    return own.map((variant) => ({
      key: lineKey(product.id, variant.id), productId: product.id, variantId: variant.id,
      name: `${product.name} (${variant.name})`, quantity: variant.stock_quantity ?? 0,
      costPrice: variant.cost_price ?? product.cost_price ?? 0, codes: codes(variant.barcode, variant.sku),
    }));
  });
}

type BatchNote = Pick<BatchHistoryEntry, 'reference_id' | 'notes' | 'user_id'>;

/** Changes the units a batch has on this shelf and records why */
async function changeBatch(batch: LocalProductBatch, change: number, shelf: string, note: BatchNote): Promise<void> {
  const quantity = roundQuantity(batch.quantity + change);
  const entry: BatchHistoryEntry = {
    id: crypto.randomUUID(), batch_id: batch.id, type: 'adjust', quantity: change, balance_after: quantity,
    created_at: new Date().toISOString(), ...note, ...pending,
  };
  await db.batch_transactions.add(entry);
  await db.product_batches.update(batch.id, {
    quantity, is_depleted: quantity === 0, location_id: change > 0 ? shelf : batch.location_id, _dirty: true,
  });
}

/**
 * Takes the batches of goods leaving the shelf, what expires first going first. Expired
 * lots only go when the shelf number can no longer account for them.
 */
async function takeBatches(
  productId: string, quantity: number, stockAfter: number, shelf: string, note: BatchNote,
): Promise<HeldBatch[]> {
  const batches = await db.product_batches.where('product_id').equals(productId).filter((b) => !b._deleted && b.quantity > 0).toArray();
  const expired = (b: LocalProductBatch) => b.is_expired || Boolean(b.expiry_date && daysToExpiry(b.expiry_date) < 0);
  batches.sort((a, b) => Number(expired(a)) - Number(expired(b))
    || (a.expiry_date || '9999').localeCompare(b.expiry_date || '9999') || a.received_at.localeCompare(b.received_at));
  let batched = batches.reduce((sum, b) => sum + b.quantity, 0);
  let left = quantity;
  const taken: HeldBatch[] = [];
  for (const batch of batches) {
    const most = expired(batch) ? Math.min(left, Math.max(0, batched - stockAfter)) : left;
    const units = roundQuantity(Math.min(batch.quantity, most));
    if (units <= 0) continue;
    await changeBatch(batch, -units, shelf, note);
    taken.push({ batch_id: batch.id, quantity: units });
    left = roundQuantity(left - units);
    batched = roundQuantity(batched - units);
  }
  return taken;
}

/** Puts units back on the batch records they came from */
async function returnBatches(held: HeldBatch[], shelf: string, note: BatchNote): Promise<void> {
  for (const { batch_id, quantity } of held) {
    const batch = await db.product_batches.get(batch_id);
    if (batch && !batch._deleted) await changeBatch(batch, quantity, shelf, note);
  }
}

/** Splits a list of held batches after the first `quantity` units */
function splitBatches(held: HeldBatch[], quantity: number): { first: HeldBatch[]; rest: HeldBatch[] } {
  let left = quantity;
  const first: HeldBatch[] = [];
  const rest: HeldBatch[] = [];
  for (const batch of held) {
    const units = roundQuantity(Math.min(batch.quantity, left));
    if (units > 0) first.push({ batch_id: batch.batch_id, quantity: units });
    if (units < batch.quantity) rest.push({ batch_id: batch.batch_id, quantity: roundQuantity(batch.quantity - units) });
    left = roundQuantity(left - units);
  }
  return { first, rest };
}

function joinBatches(a: HeldBatch[], b: HeldBatch[]): HeldBatch[] {
  const joined = new Map<string, number>();
  for (const { batch_id, quantity } of [...a, ...b]) joined.set(batch_id, roundQuantity((joined.get(batch_id) ?? 0) + quantity));
  return [...joined].map(([batch_id, quantity]) => ({ batch_id, quantity }));
}

/**
 * Adds to (or takes from) what a location holds. Goods coming in bring `batches` along;
 * goods going out return the ones they take. Returns undefined when the product no longer exists.
 */
async function moveQuantity(
  workspaceId: string, locationId: string, shelf: string, item: { product_id: string; variant_id?: string }, change: number,
  note: BatchNote, batches: HeldBatch[] = [],
): Promise<HeldBatch[] | undefined> {
  const product = await db.products.get(item.product_id);
  if (!product) return undefined;
  const now = new Date().toISOString();
  const arriving = splitBatches(batches, Math.max(change, 0)).first;
  if (locationId !== shelf) {
    const id = stockId(locationId, item.product_id, item.variant_id);
    const row = await db.location_stock.get(id);
    const { first: taken, rest } = splitBatches(row?.batches ?? [], Math.max(-change, 0));
    await db.location_stock.put({
      id, workspace_id: workspaceId, location_id: locationId, product_id: item.product_id, variant_id: item.variant_id,
      quantity: roundQuantity((row?.quantity ?? 0) + change), batches: joinBatches(rest, arriving), updated_at: now, ...pending,
    });
    return taken;
  }
  if (item.variant_id) {
    const variant = await db.product_variants.get(item.variant_id);
    if (!variant) return undefined;
    await db.product_variants.update(variant.id, { stock_quantity: roundQuantity((variant.stock_quantity ?? 0) + change), updated_at: now, ...pending });
    return [];
  }
  const after = roundQuantity((product.stock_quantity ?? 0) + change);
  await db.products.update(product.id, { stock_quantity: after, updated_at: now, ...pending });
  if (change < 0) return takeBatches(product.id, -change, after, shelf, note);
  await returnBatches(arriving, shelf, note);
  return [];
}

/**
 * Puts the shelf of `shelf` aside and fills it with what `locationId` holds. Every record with
 * a stock number takes part, hidden and deleted ones too, so no number stays behind.
 */
async function swapShelf(workspaceId: string, shelf: string, locationId: string): Promise<void> {
  const [products, variants, batches, arriving, names] = await Promise.all([
    db.products.where('workspace_id').equals(workspaceId).toArray(),
    db.product_variants.where('workspace_id').equals(workspaceId).toArray(),
    db.product_batches.where('workspace_id').equals(workspaceId).filter((b) => !b._deleted && b.quantity > 0).toArray(),
    db.location_stock.where('location_id').equals(locationId).toArray(),
    db.locations.bulkGet([shelf, locationId]),
  ]);
  const held = new Map(arriving.map((r) => [lineKey(r.product_id, r.variant_id), r]));
  const records = [
    ...products.map((p) => ({ productId: p.id, variantId: undefined, quantity: p.stock_quantity ?? 0 })),
    ...variants.map((v) => ({ productId: v.product_id, variantId: v.id, quantity: v.stock_quantity ?? 0 })),
  ];
  const now = new Date().toISOString();
  const leaving: LocationStock[] = [];
  const applied: string[] = [];
  for (const { productId, variantId, quantity } of records) {
    const gone: HeldBatch[] = [];
    for (const batch of variantId ? [] : batches.filter((b) => b.product_id === productId)) {
      await changeBatch(batch, -batch.quantity, shelf, { notes: names[0]?.name });
      gone.push({ batch_id: batch.id, quantity: batch.quantity });
    }
    leaving.push({
      id: stockId(shelf, productId, variantId), workspace_id: workspaceId, location_id: shelf,
      product_id: productId, variant_id: variantId, quantity, batches: gone, updated_at: now, ...pending,
    });
    const row = held.get(lineKey(productId, variantId));
    const change = { stock_quantity: row?.quantity ?? 0, updated_at: now, ...pending };
    if (variantId) await db.product_variants.update(variantId, change);
    else await db.products.update(productId, change);
    if (!row) continue;
    applied.push(row.id);
    await returnBatches(row.batches ?? [], locationId, { notes: names[1]?.name });
  }
  await db.location_stock.bulkPut(leaving);
  await db.location_stock.bulkDelete(applied);
}

async function quantityAt(locationId: string, shelf: string, productId: string, variantId?: string): Promise<number> {
  if (locationId !== shelf) return (await db.location_stock.get(stockId(locationId, productId, variantId)))?.quantity ?? 0;
  const row = variantId ? await db.product_variants.get(variantId) : await db.products.get(productId);
  return row?.stock_quantity ?? 0;
}

async function addMovement(
  transfer: LocalStockTransfer, locationId: string, item: LocalStockTransferItem, change: number, userId: string,
): Promise<void> {
  if (change === 0) return;
  const movement: StockMovementRecord = {
    id: crypto.randomUUID(),
    workspace_id: transfer.workspace_id,
    location_id: locationId,
    product_id: item.product_id,
    variant_id: item.variant_id,
    user_id: userId,
    quantity_change: change,
    reason: change > 0 ? 'restock' : 'correction',
    adjustment_notes: transfer.transfer_number,
    reference_id: transfer.id,
    created_at: new Date().toISOString(),
    synced_at: '',
    _synced: false,
  };
  await db.stock_movements.add(movement);
}

const itemsOf = (transferId: string) => db.stock_transfer_items.where('transfer_id').equals(transferId).toArray();

async function openTransfer(transferId: string, allowed: string[]): Promise<LocalStockTransfer> {
  const transfer = await db.stock_transfers.get(transferId);
  if (!transfer || transfer._deleted) throw new TransferError('NOT_FOUND');
  // Checked inside the transaction, so a second click finds the new status
  if (!allowed.includes(transfer.status)) throw new TransferError('WRONG_STATUS');
  return transfer;
}

const noteOf = (transfer: LocalStockTransfer, userId: string): BatchNote =>
  ({ reference_id: transfer.id, notes: transfer.transfer_number, user_id: userId });

/** Takes the goods from the sender. Call inside a transaction on tables(). */
async function send(transferId: string, userId: string): Promise<void> {
  const transfer = await openTransfer(transferId, ['requested', 'approved']);
  const shelf = await shelfLocation(transfer.workspace_id);
  await rememberShelf(transfer.workspace_id, shelf);
  for (const item of await itemsOf(transferId)) {
    const quantity = item.quantity_requested;
    if (quantity > (await quantityAt(transfer.from_location_id, shelf, item.product_id, item.variant_id))) {
      throw new TransferError('NOT_ENOUGH_STOCK', item.product_name);
    }
    const batches = await moveQuantity(
      transfer.workspace_id, transfer.from_location_id, shelf, item, -quantity, noteOf(transfer, userId),
    );
    if (!batches) throw new TransferError('UNKNOWN_PRODUCT', item.product_name);
    await db.stock_transfer_items.update(item.id, { quantity_approved: quantity, batches, ...pending });
    await addMovement(transfer, transfer.from_location_id, item, -quantity, userId);
  }
  const now = new Date().toISOString();
  await db.stock_transfers.update(transferId, {
    status: 'shipped', approved_by_user_id: userId, approved_date: now, shipped_date: now, updated_at: now, ...pending,
  });
}

export const StockTransferService = {
  /** The shop whose stock the product list shows */
  async getShelfLocation(workspaceId: string): Promise<string> {
    return (await readShelf(workspaceId)) ?? '';
  },

  /** What a location holds, one line per product or variant, by name. Lines with nothing are included. */
  async getStock(workspaceId: string, locationId: string): Promise<StockLine[]> {
    const shelf = await this.getShelfLocation(workspaceId);
    const lines = await shelfLines(workspaceId);
    if (locationId !== shelf) {
      const rows = await db.location_stock.where('location_id').equals(locationId).toArray();
      const held = new Map(rows.map((r) => [lineKey(r.product_id, r.variant_id), r.quantity]));
      for (const line of lines) line.quantity = held.get(line.key) ?? 0;
    }
    return lines.sort((a, b) => a.name.localeCompare(b.name));
  },

  /**
   * True once shops have had stock of their own, or while goods are on the way. Rows at zero
   * count: a sold out shop must not be given the stock of the next one.
   */
  async hasSeparateStock(workspaceId: string): Promise<boolean> {
    const held = await db.location_stock.filter((r) => r.workspace_id === workspaceId).count();
    if (held > 0) return true;
    return (await db.stock_transfers.where('workspace_id').equals(workspaceId).filter((t) => t.status === 'shipped').count()) > 0;
  },

  /**
   * This computer now stands in another shop. When the shops have stock of their own, the
   * old shop's shelf is put aside and the new shop's recorded stock becomes the shelf.
   * Otherwise only the label changes and the numbers stay with the computer.
   */
  async switchShelf(workspaceId: string, locationId: string): Promise<void> {
    await db.transaction('rw', tables(), async () => {
      const location = await db.locations.get(locationId);
      if (!location || !location.is_active || location.workspace_id !== workspaceId) throw new TransferError('UNKNOWN_LOCATION');
      const shelf = await shelfLocation(workspaceId);
      if (shelf !== locationId) {
        if (await this.hasSeparateStock(workspaceId)) {
          await swapShelf(workspaceId, shelf, locationId);
        } else {
          // The goods stay with the computer, so their batches do too
          await db.product_batches.where('workspace_id').equals(workspaceId).modify({ location_id: locationId, _dirty: true });
        }
        await db.products.where('workspace_id').equals(workspaceId).modify({ location_id: locationId, ...pending });
      }
      await rememberShelf(workspaceId, locationId);
    });
  },

  /** Saves a new transfer. Nothing moves until it is sent. */
  async createTransfer(data: NewTransfer): Promise<TransferWithItems> {
    return db.transaction('rw', tables(), async () => {
      const { workspaceId, fromLocationId, toLocationId, userId } = data;
      if (fromLocationId === toLocationId) throw new TransferError('SAME_LOCATION');
      const ends = await db.locations.bulkGet([fromLocationId, toLocationId]);
      if (ends.some((l) => !l || !l.is_active || l.workspace_id !== workspaceId)) throw new TransferError('UNKNOWN_LOCATION');

      const wanted = new Map<string, number>();
      for (const item of data.items) {
        if (!Number.isFinite(item.quantity) || roundQuantity(item.quantity) <= 0) throw new TransferError('INVALID_QUANTITY');
        const key = lineKey(item.productId, item.variantId);
        wanted.set(key, roundQuantity((wanted.get(key) ?? 0) + item.quantity));
      }
      if (wanted.size === 0) throw new TransferError('NO_ITEMS');

      const stock = new Map((await this.getStock(workspaceId, fromLocationId)).map((line) => [line.key, line]));
      const id = crypto.randomUUID();
      const items = [...wanted].map(([key, quantity]): LocalStockTransferItem => {
        const line = stock.get(key);
        if (!line) throw new TransferError('UNKNOWN_PRODUCT');
        if (quantity > line.quantity) throw new TransferError('NOT_ENOUGH_STOCK', line.name);
        return {
          id: crypto.randomUUID(), transfer_id: id, product_id: line.productId, variant_id: line.variantId,
          product_name: line.name, quantity_requested: quantity, quantity_approved: 0, quantity_received: 0, ...pending,
        };
      });

      const taken = await db.stock_transfers.where('workspace_id').equals(workspaceId).toArray();
      const next = Math.max(0, ...taken.map((t) => Number(t.transfer_number.split('-')[1]) || 0)) + 1;
      const now = new Date().toISOString();
      const transfer: LocalStockTransfer = {
        id,
        workspace_id: workspaceId,
        transfer_number: `TRF-${String(next).padStart(3, '0')}`,
        from_location_id: fromLocationId,
        to_location_id: toLocationId,
        status: 'requested',
        requested_by_user_id: userId,
        requested_date: now,
        notes: data.notes?.trim() || undefined,
        created_at: now,
        ...pending,
      };
      await db.stock_transfers.add(transfer);
      await db.stock_transfer_items.bulkAdd(items);
      if (data.send) await send(id, userId);
      return { ...((await db.stock_transfers.get(id)) ?? transfer), items: await itemsOf(id) };
    });
  },

  async sendTransfer(transferId: string, userId: string): Promise<void> {
    await db.transaction('rw', tables(), async () => send(transferId, userId));
  },

  /**
   * Books the goods in. `received` maps item ids to what really arrived, from nothing to the
   * sent quantity; items left out arrived complete. What is missing is written off.
   */
  async receiveTransfer(transferId: string, userId: string, received: Record<string, number> = {}): Promise<void> {
    await db.transaction('rw', tables(), async () => {
      const transfer = await openTransfer(transferId, ['shipped']);
      const shelf = await shelfLocation(transfer.workspace_id);
      for (const item of await itemsOf(transferId)) {
        const quantity = roundQuantity(received[item.id] ?? item.quantity_approved);
        if (!(quantity >= 0 && quantity <= item.quantity_approved)) throw new TransferError('INVALID_QUANTITY', item.product_name);
        await db.stock_transfer_items.update(item.id, { quantity_received: quantity, ...pending });
        if (!(quantity > 0)) continue;
        // A product or variant deleted while on the way has no stock to book into
        const product = await db.products.get(item.product_id);
        const variant = item.variant_id ? await db.product_variants.get(item.variant_id) : undefined;
        if (!product || product._deleted || (item.variant_id && (!variant || variant._deleted))) continue;
        if (await moveQuantity(
          transfer.workspace_id, transfer.to_location_id, shelf, item, quantity, noteOf(transfer, userId), item.batches,
        )) {
          await addMovement(transfer, transfer.to_location_id, item, quantity, userId);
        }
      }
      const now = new Date().toISOString();
      await db.stock_transfers.update(transferId, { status: 'received', received_date: now, updated_at: now, ...pending });
    });
  },

  /** Goods already on the way go back to the sender. */
  async cancelTransfer(transferId: string, userId: string): Promise<void> {
    await db.transaction('rw', tables(), async () => {
      const transfer = await openTransfer(transferId, OPEN_TRANSFER_STATUSES);
      if (transfer.status === 'shipped') {
        const shelf = await shelfLocation(transfer.workspace_id);
        for (const item of await itemsOf(transferId)) {
          if (await moveQuantity(
            transfer.workspace_id, transfer.from_location_id, shelf, item, item.quantity_approved,
            noteOf(transfer, userId), item.batches,
          )) {
            await addMovement(transfer, transfer.from_location_id, item, item.quantity_approved, userId);
          }
        }
      }
      await db.stock_transfers.update(transferId, { status: 'cancelled', updated_at: new Date().toISOString(), ...pending });
    });
  },

  /** All transfers with their items, newest first */
  async getTransfers(workspaceId: string): Promise<TransferWithItems[]> {
    const transfers = await db.stock_transfers.where('workspace_id').equals(workspaceId).filter((t) => !t._deleted).toArray();
    const items = transfers.length
      ? await db.stock_transfer_items.where('transfer_id').anyOf(transfers.map((t) => t.id)).toArray()
      : [];
    return transfers
      .sort((a, b) => b.requested_date.localeCompare(a.requested_date) || b.transfer_number.localeCompare(a.transfer_number, 'en', { numeric: true }))
      .map((t) => ({ ...t, items: items.filter((i) => i.transfer_id === t.id) }));
  },
};
