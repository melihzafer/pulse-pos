import { app, BrowserWindow, dialog, ipcMain, nativeImage, type IpcMainInvokeEvent } from 'electron';
import { randomUUID } from 'node:crypto';
import { rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { PrintError, rasterJob, sendRaw, type PrintFailure } from './escpos';

export type Paper =
  | { kind: 'receipt'; widthMm: 58 | 80; cssWidth: number }
  | { kind: 'A4' }
  | { kind: 'label'; widthMm: number; heightMm: number };

export interface PrintJob {
  /** A complete HTML document. It is shown without scripts or network access. */
  html: string;
  title: string;
  paper: Paper;
  mode: 'dialog' | 'silent' | 'network';
  ip?: string;
  port?: number;
}

export type PrintResponse = { ok: true } | { ok: false; code: PrintFailure };

/** Printable dots across the paper of a 203 dpi receipt printer */
const DOTS = { 58: 384, 80: 576 } as const;
const MAX_HTML = 20_000_000;
const HOST = /^[a-zA-Z0-9]([a-zA-Z0-9.-]{0,253}[a-zA-Z0-9])?$/;

const between = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;

function parsePaper(value: unknown): Paper {
  const paper = (value ?? {}) as Record<string, unknown>;
  if (paper.kind === 'A4') return { kind: 'A4' };
  if (paper.kind === 'label' && between(paper.widthMm, 10, 300) && between(paper.heightMm, 10, 300)) {
    return { kind: 'label', widthMm: paper.widthMm, heightMm: paper.heightMm };
  }
  if (paper.kind === 'receipt' && (paper.widthMm === 58 || paper.widthMm === 80) && between(paper.cssWidth, 100, 600)) {
    return { kind: 'receipt', widthMm: paper.widthMm, cssWidth: Math.round(paper.cssWidth) };
  }
  throw new PrintError('INVALID', 'paper');
}

/** IPC input comes from the renderer and is not trusted. */
export function parseJob(input: unknown): PrintJob {
  const job = (input ?? {}) as Record<string, unknown>;
  const { html, title, mode } = job;
  if (typeof html !== 'string' || html.length === 0 || html.length > MAX_HTML) throw new PrintError('INVALID', 'html');
  if (typeof title !== 'string' || (mode !== 'dialog' && mode !== 'silent' && mode !== 'network')) throw new PrintError('INVALID', 'job');
  const cleanTitle = title.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 120);
  const parsed: PrintJob = { html, title: cleanTitle, mode, paper: parsePaper(job.paper) };
  if (mode === 'network') {
    const ip = typeof job.ip === 'string' ? job.ip.trim() : '';
    if (!ip) throw new PrintError('NO_IP');
    const port = job.port;
    if (!HOST.test(ip) || !between(port, 1, 65535) || !Number.isInteger(port)) throw new PrintError('INVALID', 'address');
    if (parsed.paper.kind !== 'receipt') throw new PrintError('INVALID', 'network paper');
    Object.assign(parsed, { ip, port });
  }
  return parsed;
}

const withTimeout = <T,>(work: Promise<T>, ms: number): Promise<T> => {
  let timer: NodeJS.Timeout;
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new PrintError('FAILED', 'render timeout')), ms); });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
};

/** Shows the document in a hidden window that can do nothing but lay it out. */
async function withPage<T>(job: PrintJob, owner: BrowserWindow | null, use: (page: BrowserWindow, contentHeight: number) => Promise<T>): Promise<T> {
  const file = path.join(app.getPath('temp'), `pulse-print-${randomUUID()}.html`);
  await writeFile(file, job.html, 'utf8');
  const page = new BrowserWindow({
    show: false,
    parent: job.mode === 'network' ? undefined : owner ?? undefined,
    width: job.paper.kind === 'receipt' ? job.paper.cssWidth : 800,
    height: 600,
    useContentSize: true,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, offscreen: job.mode === 'network', partition: 'print' },
  });
  try {
    // A printed page is complete in itself: it may load nothing from a network
    page.webContents.session.webRequest.onBeforeRequest((details, done) => done({ cancel: !/^(file|data|blob|devtools):/i.test(details.url) }));
    page.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    page.webContents.on('will-navigate', (event) => event.preventDefault());
    page.webContents.on('will-redirect', (event) => event.preventDefault());
    await withTimeout(page.loadFile(file), 15_000);
    const height: number = await withTimeout(page.webContents.executeJavaScript('Math.ceil(document.body.getBoundingClientRect().height)'), 5_000);
    return await use(page, Math.max(1, height));
  } finally {
    page.destroy();
    await rm(file, { force: true });
  }
}

const receiptHeightMm = (contentHeight: number) => Math.max(30, Math.ceil((contentHeight * 25.4) / 96) + 4);

async function printOnSystem(job: PrintJob, page: BrowserWindow, contentHeight: number): Promise<void> {
  const silent = job.mode === 'silent';
  if (silent && (await page.webContents.getPrintersAsync()).length === 0) throw new PrintError('NO_PRINTER');
  const { paper } = job;
  const microns = (mm: number) => Math.round(mm * 1000);
  const pageSize = paper.kind === 'A4'
    ? 'A4' as const
    : { width: microns(paper.widthMm), height: microns(paper.kind === 'label' ? paper.heightMm : receiptHeightMm(contentHeight)) };
  await new Promise<void>((resolve, reject) => {
    page.webContents.print({ silent, printBackground: true, pageSize, margins: { marginType: paper.kind === 'A4' ? 'default' : 'none' } }, (success, reason) => {
      if (success) resolve();
      else reject(new PrintError(/cancel/i.test(reason) ? 'CANCELLED' : 'FAILED', reason));
    });
  });
}

/** The receipt as a picture exactly as many dots wide as the paper. */
export async function renderRaster(job: PrintJob): Promise<Buffer> {
  const { paper } = job;
  if (paper.kind !== 'receipt') throw new PrintError('INVALID', 'network paper');
  const dots = DOTS[paper.widthMm];
  return withPage(job, null, async (page, height) => {
    const cdp = page.webContents.debugger;
    cdp.attach('1.3');
    await cdp.sendCommand('Emulation.setDeviceMetricsOverride', { width: paper.cssWidth, height, deviceScaleFactor: dots / paper.cssWidth, mobile: false });
    const shot: { data: string } = await withTimeout(cdp.sendCommand('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true }), 15_000);
    let image = nativeImage.createFromBuffer(Buffer.from(shot.data, 'base64'), { scaleFactor: 1 });
    if (image.getSize().width !== dots) image = image.resize({ width: dots, quality: 'best' });
    const size = image.getSize();
    return rasterJob(image.toBitmap(), size.width, size.height);
  });
}

export async function printJob(job: PrintJob, owner: BrowserWindow | null): Promise<void> {
  if (job.mode === 'network') {
    await sendRaw(job.ip ?? '', job.port ?? 0, await renderRaster(job));
    return;
  }
  await withPage(job, owner, (page, height) => printOnSystem(job, page, height));
}

export async function renderPdf(job: PrintJob, owner: BrowserWindow | null): Promise<Buffer> {
  const { paper } = job;
  const inches = (mm: number) => mm / 25.4;
  return withPage({ ...job, mode: 'dialog' }, owner, (page, height) => page.webContents.printToPDF({
    printBackground: true,
    margins: { top: 0, bottom: 0, left: 0, right: 0 },
    pageSize: paper.kind === 'A4'
      ? 'A4'
      : { width: inches(paper.widthMm), height: inches(paper.kind === 'label' ? paper.heightMm : receiptHeightMm(height)) },
  }));
}

async function savePdf(job: PrintJob, owner: BrowserWindow | null): Promise<void> {
  const name = job.title.replace(/[\\/:*?"<>|]+/g, '-').trim() || 'document';
  const options = { defaultPath: path.join(app.getPath('documents'), `${name}.pdf`), filters: [{ name: 'PDF', extensions: ['pdf'] }] };
  const { canceled, filePath } = owner ? await dialog.showSaveDialog(owner, options) : await dialog.showSaveDialog(options);
  if (canceled || !filePath) throw new PrintError('CANCELLED');
  await writeFile(filePath, await renderPdf(job, owner));
}

const handle = (run: (job: PrintJob, owner: BrowserWindow | null) => Promise<void>) =>
  async (event: IpcMainInvokeEvent, input: unknown): Promise<PrintResponse> => {
    try {
      await run(parseJob(input), BrowserWindow.fromWebContents(event.sender));
      return { ok: true };
    } catch (error) {
      if (!(error instanceof PrintError) || error.code === 'FAILED' || error.code === 'INVALID') console.error('Print job failed:', error);
      return { ok: false, code: error instanceof PrintError ? error.code : 'FAILED' };
    }
  };

export function setupPrinterIPC() {
  ipcMain.handle('print:send', handle(printJob));
  ipcMain.handle('print:pdf', handle(savePdf));
}
