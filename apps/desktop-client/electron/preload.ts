import { ipcRenderer, contextBridge } from 'electron'

// Only named calls are exposed: page code cannot reach other IPC channels
contextBridge.exposeInMainWorld('electronAPI', {
  print: {
    send: (job: unknown) => ipcRenderer.invoke('print:send', job),
    savePdf: (job: unknown) => ipcRenderer.invoke('print:pdf', job),
  },
  /** Asks where to save. False when the person cancels. */
  saveTextFile: (name: string, text: string) => ipcRenderer.invoke('save-text-file', { name, text }),
  setLanguage: (language: string) => ipcRenderer.invoke('set-language', language),
  showNotification: (data: { title: string; body: string }) => ipcRenderer.invoke('show-notification', data),
})
