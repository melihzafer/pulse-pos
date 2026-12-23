/// <reference lib="es2022.object" />
import { app, BrowserWindow, dialog, ipcMain, Menu, Notification } from 'electron'
import { fileURLToPath, pathToFileURL } from 'node:url'
import fs from 'node:fs'
import path from 'node:path'
import { setupPrinterIPC } from './printer'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

// The built directory structure
//
// ├─┬─┬ dist
// │ │ └── index.html
// │ │
// │ ├─┬ dist-electron
// │ │ ├── main.js
// │ │ └── preload.mjs
// │
process.env.APP_ROOT = path.join(__dirname, '..')

// 🚧 Use ['ENV_NAME'] avoid vite:define plugin - Vite@2.x
export const VITE_DEV_SERVER_URL = process.env['VITE_DEV_SERVER_URL']
export const MAIN_DIST = path.join(process.env.APP_ROOT, 'dist-electron')
export const RENDERER_DIST = path.join(process.env.APP_ROOT, 'dist')

process.env.VITE_PUBLIC = VITE_DEV_SERVER_URL ? path.join(process.env.APP_ROOT, 'public') : RENDERER_DIST

const CHROMIUM_LANGUAGES: Record<string, string> = { en: 'en-GB', tr: 'tr', bg: 'bg' }
const languageFile = () => path.join(app.getPath('userData'), 'language')
function savedLanguage(): string {
  try {
    const key = fs.readFileSync(languageFile(), 'utf8').trim()
    return Object.hasOwn(CHROMIUM_LANGUAGES, key) ? CHROMIUM_LANGUAGES[key] : 'en-GB'
  } catch {
    return 'en-GB' // first start
  }
}

let win: BrowserWindow | null

/** True for the app's own page. Its query string and hash may differ. */
function isAppUrl(url: string): boolean {
  try {
    const target = new URL(url)
    const own = new URL(VITE_DEV_SERVER_URL ?? pathToFileURL(path.join(RENDERER_DIST, 'index.html')).href)
    return target.protocol === own.protocol && target.host === own.host && target.pathname === own.pathname
  } catch {
    return false
  }
}

function createWindow() {
  win = new BrowserWindow({
    icon: path.join(process.env.VITE_PUBLIC, 'icon.png'),
    width: 1366,
    height: 800,
    minWidth: 1024,
    minHeight: 700,
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.mjs'),
    },
  })
  // A till runs full window. Showing it when it is ready avoids a white flash.
  win.once('ready-to-show', () => {
    win?.maximize()
    win?.show()
  })

  // Open DevTools in development mode
  if (VITE_DEV_SERVER_URL) {
    win.webContents.openDevTools()
  }

  // DevTools stay available to support staff, but not on a key a cashier can hit by accident
  win.webContents.on('before-input-event', (_event, input) => {
    // Ctrl+Shift+I - Toggle DevTools
    if (input.control && input.shift && input.key === 'I') {
      if (win?.webContents.isDevToolsOpened()) {
        win.webContents.closeDevTools()
      } else {
        win?.webContents.openDevTools()
      }
    }
    // Ctrl+Shift+J - Open DevTools Console
    if (input.control && input.shift && input.key === 'J') {
      win?.webContents.openDevTools({ mode: 'detach' })
    }
  })

  // The only window the app opens itself is the customer display
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (!isAppUrl(url) || new URL(url).searchParams.get('mode') !== 'customer-display') return { action: 'deny' }
    return {
      action: 'allow',
      overrideBrowserWindowOptions: {
        autoHideMenuBar: true,
        width: 800,
        height: 600,
        webPreferences: {
          preload: path.join(__dirname, 'preload.mjs'),
        },
      }
    }
  })

  if (VITE_DEV_SERVER_URL) {
    win.loadURL(VITE_DEV_SERVER_URL)
  } else {
    // win.loadFile('dist/index.html')
    win.loadFile(path.join(RENDERER_DIST, 'index.html'))
  }
}

// Quit when all windows are closed, except on macOS. There, it's common
// for applications and their menu bar to stay active until the user quits
// explicitly with Cmd + Q.
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
    win = null
  }
})

app.on('activate', () => {
  // On OS X it's common to re-create a window in the app when the
  // dock icon is clicked and there are no other windows open.
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow()
  }
})

// A dropped file or a stray link must not replace the till with another page
app.on('web-contents-created', (_event, contents) => {
  contents.on('will-navigate', (event, url) => {
    if (!isAppUrl(url)) event.preventDefault()
  })
})

// Two windows on one database would overwrite each other's sales
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (win?.isMinimized()) win.restore()
    win?.focus()
  })

  // Date fields are drawn by Chromium, which only reads its language at start
  app.commandLine.appendSwitch('lang', savedLanguage())

  app.whenReady().then(() => {
    // The default menu brings reload and DevTools shortcuts that a cashier must not have
    if (!VITE_DEV_SERVER_URL && process.platform !== 'darwin') Menu.setApplicationMenu(null)
    createWindow()
    setupPrinterIPC()

    ipcMain.handle('save-text-file', async (_event, input: unknown) => {
      const { name, text } = (input ?? {}) as Record<string, unknown>
      if (typeof name !== 'string' || typeof text !== 'string') throw new Error('INVALID')
      // Only the file name is taken from the page: the folder is the person's choice
      const options = { defaultPath: path.join(app.getPath('downloads'), path.basename(name)) }
      const chosen = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
      if (chosen.canceled || !chosen.filePath) return null
      await fs.promises.writeFile(chosen.filePath, text, 'utf8')
      return path.basename(chosen.filePath)
    })

    ipcMain.handle('set-language', (_event, language: unknown) => {
      if (typeof language !== 'string' || !Object.hasOwn(CHROMIUM_LANGUAGES, language)) return
      fs.writeFileSync(languageFile(), language)
    })

    ipcMain.handle('show-notification', (_event, input: unknown) => {
      const { title, body } = (input ?? {}) as Record<string, unknown>
      if (typeof title !== 'string' || typeof body !== 'string') return
      if (!title.trim() || !body.trim() || title.length > 200 || body.length > 2000) return
      new Notification({ title, body }).show()
    })
  })
}
