import net from 'node:net';

/** Why a print job did not happen. The renderer turns each code into a message. */
export type PrintFailure = 'NO_IP' | 'REFUSED' | 'TIMEOUT' | 'UNREACHABLE' | 'NO_PRINTER' | 'CANCELLED' | 'INVALID' | 'FAILED';

export class PrintError extends Error {
  constructor(readonly code: PrintFailure, detail?: string) {
    super(detail ?? code);
    this.name = 'PrintError';
  }
}

/** Rows per image command. Cheap printers have small buffers, so the picture goes in slices. */
const BAND_ROWS = 128;
/** Pixels darker than this are printed. Higher than middle grey, so thin letter edges stay solid. */
const THRESHOLD = 170;

/**
 * Turns a BGRA bitmap into an ESC/POS job: reset, the picture as raster bands (GS v 0),
 * feed and partial cut. Printing a picture keeps Turkish, Bulgarian and the euro sign
 * right on every printer, whatever code pages it has.
 */
export function rasterJob(bitmap: Uint8Array, width: number, height: number): Buffer {
  const rowBytes = Math.ceil(width / 8);
  const parts: Buffer[] = [Buffer.from([0x1b, 0x40])];
  for (let top = 0; top < height; top += BAND_ROWS) {
    const rows = Math.min(BAND_ROWS, height - top);
    const band = Buffer.alloc(rowBytes * rows);
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < width; x++) {
        const i = ((top + y) * width + x) * 4;
        const alpha = bitmap[i + 3] / 255;
        const light = (0.114 * bitmap[i] + 0.587 * bitmap[i + 1] + 0.299 * bitmap[i + 2]) * alpha + 255 * (1 - alpha);
        if (light < THRESHOLD) band[y * rowBytes + (x >> 3)] |= 0x80 >> (x & 7);
      }
    }
    parts.push(Buffer.from([0x1d, 0x76, 0x30, 0x00, rowBytes & 0xff, rowBytes >> 8, rows & 0xff, rows >> 8]), band);
  }
  parts.push(Buffer.from([0x1b, 0x64, 0x03, 0x1d, 0x56, 0x42, 0x00]));
  return Buffer.concat(parts);
}

const failureOf = (error: NodeJS.ErrnoException): PrintFailure => {
  if (error.code === 'ECONNREFUSED') return 'REFUSED';
  if (error.code === 'ETIMEDOUT') return 'TIMEOUT';
  if (['EHOSTUNREACH', 'ENETUNREACH', 'ENOTFOUND', 'EHOSTDOWN', 'EADDRNOTAVAIL'].includes(error.code ?? '')) return 'UNREACHABLE';
  return 'FAILED';
};

/** Sends a job to a network printer. Resolves only once every byte has left this computer. */
export function sendRaw(ip: string, port: number, data: Buffer, timeoutMs = 5000): Promise<void> {
  return new Promise((resolve, reject) => {
    const socket = new net.Socket();
    let settled = false;
    const fail = (code: PrintFailure, detail?: string) => {
      socket.destroy();
      if (settled) return;
      settled = true;
      reject(new PrintError(code, detail));
    };
    socket.setTimeout(timeoutMs, () => fail('TIMEOUT'));
    socket.on('error', (error: NodeJS.ErrnoException) => fail(failureOf(error), error.message));
    socket.connect(port, ip, () => {
      socket.write(data, (error) => {
        if (error) return fail('FAILED', error.message);
        settled = true;
        socket.end();
        resolve();
      });
    });
  });
}
