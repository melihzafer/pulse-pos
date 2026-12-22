import { ipcRenderer, contextBridge } from 'electron'

// Only named calls are exposed: page code cannot reach other IPC channels
contextBridge.exposeInMainWorld('electronAPI', {
  print: {
    send: (job: unknown) => ipcRenderer.invoke('print:send', job),
    savePdf: (job: unknown) => ipcRenderer.invoke('print:pdf', job),
  },
  setLanguage: (language: string) => ipcRenderer.invoke('set-language', language),
  showNotification: (data: { title: string; body: string }) => ipcRenderer.invoke('show-notification', data),
})
