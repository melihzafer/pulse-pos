// Shim for Node's crypto module in browser/Electron renderer context.
// bcryptjs uses require('crypto') for randomBytes — this provides the browser equivalent.
export const randomBytes = (size: number): Uint8Array => {
  const buf = new Uint8Array(size);
  globalThis.crypto.getRandomValues(buf);
  return buf;
};

export default { randomBytes };
