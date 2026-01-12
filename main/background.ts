import path from 'path'
import { app, BrowserWindow } from 'electron'
import serve from 'electron-serve'
import Store from 'electron-store'
import { createWindow } from './helpers'
import { listVaultUrls } from './services/vault'
import { setSocketUpsertHandler, startSocketServer, stopSocketServer } from './services/socket'
import { getMasterPassword } from './services/session'
import { registerIpcHandlers } from './ipc'

const isProd = process.env.NODE_ENV === 'production'
const store = new Store<{ vaultPath?: string }>({ name: 'serenity' })

if (isProd) {
  serve({ directory: 'app' })
} else {
  app.setPath('userData', `${app.getPath('userData')} (development)`)
}

; (async () => {
  await app.whenReady()

  // Register all IPC handlers
  registerIpcHandlers(store)

  startSocketServer()
  setSocketUpsertHandler(async () => {
    const password = getMasterPassword()
    if (!password) return
    try {
      const urls = await listVaultUrls(password)
      for (const window of BrowserWindow.getAllWindows()) {
        window.webContents.send('vault-list-result', urls)
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to load vault entries.'
      for (const window of BrowserWindow.getAllWindows()) {
        window.webContents.send('vault-list-error', message)
      }
    }
  })

  const mainWindow = createWindow('main', {
    width: 1280,
    height: 720,
    frame: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
    },
  })

  if (isProd) {
    await mainWindow.loadURL('app://./home')
  } else {
    const port = process.argv[2]
    await mainWindow.loadURL(`http://localhost:${port}/home`)
    //mainWindow.webContents.openDevTools()
  }
})()

app.on('window-all-closed', () => {
  stopSocketServer()
  app.quit()
})

