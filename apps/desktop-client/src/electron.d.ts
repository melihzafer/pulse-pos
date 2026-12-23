// Type definitions for the Electron API exposed to the renderer (electron/preload.ts)
import type { PrintJob, PrintResponse } from '../electron/printer';

interface ElectronAPI {
  print: {
    send: (job: PrintJob) => Promise<PrintResponse>;
    savePdf: (job: PrintJob) => Promise<PrintResponse>;
  };
  /** Asks where to save. Resolves to the file name, or null when the person cancels. */
  saveTextFile: (name: string, text: string) => Promise<string | null>;
  /** Date and time fields follow it from the next start on */
  setLanguage: (language: string) => Promise<void>;
  showNotification: (data: { title: string; body: string }) => Promise<void>;
}

declare global {
  interface Window {
    electronAPI?: ElectronAPI;
  }
}

export {};
