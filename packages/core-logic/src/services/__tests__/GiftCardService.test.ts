import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db, LocalGiftCard } from '../../database/dexieDb';
import { GiftCardService } from '../GiftCardService';

const card = (over: Partial<LocalGiftCard> = {}): LocalGiftCard => ({
  id: 'card-1', workspace_id: 'ws', card_number: 'GC12345678000001', balance: 25, original_amount: 50,
  is_active: true, issued_date: '2026-12-01T10:00:00.000Z', ...over,
});

beforeEach(async () => {
  await db.gift_cards.clear();
});

describe('GiftCardService lookup', () => {
  it('finds a card typed in lower case and with spaces', async () => {
    await db.gift_cards.add(card());
    const found = await GiftCardService.getGiftCard(' gc1234 5678 000001 ');
    expect(found?.id).toBe('card-1');
  });

  it('ignores deleted cards', async () => {
    await db.gift_cards.add(card({ _deleted: true }));
    expect(await GiftCardService.getGiftCard('GC12345678000001')).toBeNull();
  });

  it('does not change the balance by looking it up', async () => {
    await db.gift_cards.add(card());
    await GiftCardService.getGiftCard('GC12345678000001');
    expect((await db.gift_cards.get('card-1'))?.balance).toBe(25);
  });

  it('makes numbers of the printed format', () => {
    expect(GiftCardService.generateCardNumber()).toMatch(/^GC\d{14}$/);
  });
});

describe('GiftCardService changes', () => {
  it('deactivates a card and marks it for sync, keeping the balance on record', async () => {
    await db.gift_cards.add(card());
    await GiftCardService.deactivateGiftCard('card-1');
    expect(await db.gift_cards.get('card-1')).toMatchObject({ is_active: false, balance: 25, _dirty: true });
  });

  it('saves a note and removes it again', async () => {
    await db.gift_cards.add(card());
    await GiftCardService.setNotes('card-1', '  For Maria  ');
    expect((await db.gift_cards.get('card-1'))?.notes).toBe('For Maria');
    await GiftCardService.setNotes('card-1', '   ');
    expect((await db.gift_cards.get('card-1'))?.notes).toBeUndefined();
  });
});
