import path from 'path'
import { app, ipcMain, BrowserWindow } from 'electron'
import serve from 'electron-serve'
import Store from 'electron-store'
import { createWindow } from './helpers'
import { ensureVaultFile, getEntryById, getPasswordForEntry, getVaultStatus, listVaultUrls, removePasswordEntry, removePasswordForUrl, savePasswordForUrl, setVaultPath, updateEntryById, verifyOrInitializeMasterPassword } from './services/vault'
import { setSocketMasterPassword, setSocketUpsertHandler, startSocketServer, stopSocketServer } from './services/socket'

const isProd = process.env.NODE_ENV === 'production'
const store = new Store<{ vaultPath?: string }>({ name: 'serenity' })
let currentMasterPassword: string | null = null

if (isProd) {
  serve({ directory: 'app' })
} else {
  app.setPath('userData', `${app.getPath('userData')} (development)`)
}

; (async () => {
  await app.whenReady()
  startSocketServer()
  setSocketUpsertHandler(async () => {
    if (!currentMasterPassword) return
    try {
      const urls = await listVaultUrls(currentMasterPassword)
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


ipcMain.on('message', async (event, arg) => {
  event.reply('message', `${arg} World!`)
})

ipcMain.on('minimize-window', () => {
  const window = require('electron').BrowserWindow.getFocusedWindow();
  if (window) window.minimize();
});

ipcMain.on('maximize-window', () => {
  const window = require('electron').BrowserWindow.getFocusedWindow();
  if (window) {
    if (window.isMaximized()) {
      window.unmaximize();
    } else {
      window.maximize();
    }
  }
});

ipcMain.on('close-window', () => {
  const window = require('electron').BrowserWindow.getFocusedWindow();
  if (window) window.close();
});

ipcMain.on('save-vault-dialog', async (event) => {
  const { dialog } = require('electron')
  const window = require('electron').BrowserWindow.getFocusedWindow();

  const result = await dialog.showSaveDialog(window, {
    title: 'Create Your Serenity Vault',
    defaultPath: 'serenity.sv',
    filters: [
      { name: 'Serenity Vault', extensions: ['sv'] }
    ]
  })

  if (!result.canceled && result.filePath) {
    event.reply('vault-location-selected', result.filePath)
    setVaultPath(result.filePath)
    store.set('vaultPath', result.filePath)
  }
})

ipcMain.on('create-vault', async (event, filePath: unknown) => {
  if (typeof filePath !== 'string' || !filePath.trim()) {
    event.reply('vault-create-error', 'Invalid vault path.')
    return
  }

  try {
    setVaultPath(filePath)
    store.set('vaultPath', filePath)
    await ensureVaultFile(filePath)
    event.reply('vault-created', filePath)
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to create vault.'
    event.reply('vault-create-error', message)
  }
})

ipcMain.on('verify-master-password', async (event, payload: unknown) => {
  const data = payload as { filePath?: unknown; password?: unknown }
  if (!data || typeof data.filePath !== 'string' || typeof data.password !== 'string') {
    event.reply('master-password-invalid', 'Invalid master password payload.')
    return
  }

  try {
    setVaultPath(data.filePath)
    const result = await verifyOrInitializeMasterPassword(data.password, data.filePath)
    setSocketMasterPassword(data.password)
    currentMasterPassword = data.password
    event.reply('master-password-verified', result)
  } catch (error) {
    setSocketMasterPassword(null)
    currentMasterPassword = null
    const message = error instanceof Error ? error.message : 'Master password invalid.'
    event.reply('master-password-invalid', message)
  }
})

ipcMain.on('vault-list', async (event) => {
  if (!currentMasterPassword) {
    event.reply('vault-list-error', 'Vault locked.')
    return
  }
  try {
    const urls = await listVaultUrls(currentMasterPassword)
    event.reply('vault-list-result', urls)
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to load vault entries.'
    event.reply('vault-list-error', message)
  }
})

ipcMain.on('vault-lock', () => {
  currentMasterPassword = null
  setSocketMasterPassword(null)
})

ipcMain.on('vault-remove', async (event, url: unknown) => {
  if (!currentMasterPassword) {
    event.reply('vault-remove-error', 'Vault locked.')
    return
  }
  if (typeof url !== 'string' || !url.trim()) {
    event.reply('vault-remove-error', 'Invalid entry id.')
    return
  }
  try {
    const removed = await removePasswordEntry(url, currentMasterPassword)
    if (!removed && url.includes('://')) {
      await removePasswordForUrl(url, currentMasterPassword)
    }
    const urls = await listVaultUrls(currentMasterPassword)
    event.reply('vault-remove-result', url)
    event.reply('vault-list-result', urls)
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to remove entry.'
    event.reply('vault-remove-error', message)
  }
})

ipcMain.on('vault-get', async (event, url: unknown) => {
  if (!currentMasterPassword) {
    event.reply('vault-get-error', 'Vault locked.')
    return
  }
  if (typeof url !== 'string' || !url.trim()) {
    event.reply('vault-get-error', 'Invalid entry id.')
    return
  }
  try {
    const result = await getPasswordForEntry(url, currentMasterPassword)
    if (!result) {
      event.reply('vault-get-error', 'Entry not found.')
      return
    }
    event.reply('vault-get-result', { id: url, url: result.url, password: result.password })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to load entry.'
    event.reply('vault-get-error', message)
  }
})

ipcMain.on('vault-get-entry', async (event, id: unknown) => {
  if (!currentMasterPassword) {
    event.reply('vault-entry-error', 'Vault locked.')
    return
  }
  if (typeof id !== 'string' || !id.trim()) {
    event.reply('vault-entry-error', 'Invalid entry id.')
    return
  }
  try {
    const entry = await getEntryById(id, currentMasterPassword)
    if (!entry) {
      event.reply('vault-entry-error', 'Entry not found.')
      return
    }
    event.reply('vault-entry-result', entry)
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to load entry.'
    event.reply('vault-entry-error', message)
  }
})

ipcMain.on('vault-add', async (event, payload: unknown) => {
  if (!currentMasterPassword) {
    event.reply('vault-add-error', 'Vault locked.')
    return
  }
  if (!payload || typeof payload !== 'object') {
    event.reply('vault-add-error', 'Invalid entry payload.')
    return
  }
  const { url, username, password } = payload as {
    url?: unknown
    username?: unknown
    password?: unknown
  }
  if (typeof url !== 'string' || !url.trim()) {
    event.reply('vault-add-error', 'URL required.')
    return
  }
  if (typeof password !== 'string' || !password.trim()) {
    event.reply('vault-add-error', 'Password required.')
    return
  }
  try {
    await savePasswordForUrl(
      url.trim(),
      password,
      currentMasterPassword,
      undefined,
      typeof username === 'string' && username.trim() ? username.trim() : undefined
    )
    const urls = await listVaultUrls(currentMasterPassword)
    event.reply('vault-add-result', url.trim())
    event.reply('vault-list-result', urls)
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to add entry.'
    event.reply('vault-add-error', message)
  }
})

ipcMain.on('vault-update', async (event, payload: unknown) => {
  if (!currentMasterPassword) {
    event.reply('vault-update-error', 'Vault locked.')
    return
  }
  if (!payload || typeof payload !== 'object') {
    event.reply('vault-update-error', 'Invalid entry payload.')
    return
  }
  const { id, url, username, password } = payload as {
    id?: unknown
    url?: unknown
    username?: unknown
    password?: unknown
  }
  if (typeof id !== 'string' || !id.trim()) {
    event.reply('vault-update-error', 'Entry id required.')
    return
  }
  if (typeof url !== 'string' || !url.trim()) {
    event.reply('vault-update-error', 'URL required.')
    return
  }
  if (typeof password !== 'string' || !password.trim()) {
    event.reply('vault-update-error', 'Password required.')
    return
  }
  try {
    await updateEntryById(
      id.trim(),
      {
        url: url.trim(),
        username: typeof username === 'string' && username.trim() ? username.trim() : undefined,
        password,
      },
      currentMasterPassword
    )
    const urls = await listVaultUrls(currentMasterPassword)
    event.reply('vault-update-result', id.trim())
    event.reply('vault-list-result', urls)
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to update entry.'
    event.reply('vault-update-error', message)
  }
})

ipcMain.on('get-vault-path', async (event) => {
  const storedPath = store.get('vaultPath')
  if (typeof storedPath === 'string' && storedPath.trim()) {
    try {
      setVaultPath(storedPath)
      const status = await getVaultStatus(storedPath)
      if (!status.exists) {
        store.delete('vaultPath')
        event.reply('vault-path-missing', storedPath)
        return
      }
      event.reply('vault-path-loaded', { path: storedPath, hasMaster: status.hasMaster })
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Invalid vault file.'
      event.reply('vault-path-invalid', message)
    }
  }
})
