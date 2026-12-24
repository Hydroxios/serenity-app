import fs from 'fs'
import path from 'path'
import { app, powerMonitor, BrowserWindow, Tray, Menu, nativeImage } from 'electron'
import serve from 'electron-serve'
import Store from 'electron-store'
import { createWindow } from './helpers'
import { listPasskeys, listVaultUrls } from './services/vault'
import { favicon, setFaviconCacheDir } from './services/favicon'
import { monitorLock, sessionGeneration } from './services/autoLock'
import {
  isMasterValid,
  setSocketClipboardHandler,
  setSocketFaviconHandler,
  setSocketPasskeyHandler,
  setSocketUpsertHandler,
  startSocketServer,
  stopSocketServer,
} from './services/socket'
import { getSyncStatus, initializeSyncService, stopSyncService } from './services/sync'
import { getMasterPassword, setMasterPassword } from './services/session'
import { registerSecurity } from './ipc/security'
import { registerIpcHandlers } from './ipc'
import type { SerenityStore } from './types'

const isProd = process.env.NODE_ENV === 'production'
const store = new Store<SerenityStore>({ name: 'serenity' })
let tray: Tray | null = null
let mainWindow: BrowserWindow | null = null
let isQuitting = false

const resolveResourcePath = (fileName: string) => {
  const candidates = [
    path.join(process.resourcesPath, fileName),
    path.join(process.resourcesPath, 'resources', fileName),
    path.join(app.getAppPath(), 'resources', fileName),
    path.join(app.getAppPath(), 'app', 'resources', fileName),
  ]
  return candidates.find((candidate) => fs.existsSync(candidate)) ?? candidates[0]
}

const getTrayIconPath = () => {
  const iconName = process.platform === 'darwin' ? 'tray.png' : 'icon.ico'
  return resolveResourcePath(iconName)
}

const createTray = () => {
  if (tray) return
  const iconPath = getTrayIconPath()
  const image = nativeImage.createFromPath(iconPath)
  tray = new Tray(image)
  tray.setToolTip('Serenity')

  tray.on('click', () => {
    // macOS already opens the context menu on click.
    if (!mainWindow || process.platform === 'darwin') return
    if (mainWindow.isVisible()) {
      mainWindow.hide()
    } else {
      mainWindow.show()
      mainWindow.focus()
    }
  })

  const contextMenu = Menu.buildFromTemplate([
    {
      label: 'Afficher Serenity',
      click: () => {
        if (!mainWindow) return
        mainWindow.show()
        mainWindow.focus()
      },
    },
    {
      label: 'Masquer',
      click: () => {
        mainWindow?.hide()
      },
    },
    { type: 'separator' },
    {
      label: 'Quitter',
      click: () => {
        isQuitting = true
        app.quit()
      },
    },
  ])
  tray.setContextMenu(contextMenu)
}

if (isProd) {
  serve({ directory: 'app' })
} else {
  app.setPath('userData', `${app.getPath('userData')} (development)`)
}

; (async () => {
  await app.whenReady()

  // Register all IPC handlers
  const distribution = registerIpcHandlers(store)
  if (isProd) distribution.scheduleStartupCheck()

  const checkLock = monitorLock(
    powerMonitor,
    () => store.get('autoLockMinutes', 5),
    () => isMasterValid() || !!getMasterPassword(),
    () => setMasterPassword(null),
  )
  const lockTimer = setInterval(checkLock, 1000)
  app.once('before-quit', () => clearInterval(lockTimer))

  setFaviconCacheDir(path.join(app.getPath('userData'), 'favicon-cache'))
  const security = registerSecurity(store)
  setSocketFaviconHandler(async (url) => {
    if (!store.get('faviconsEnabled', true)) return null
    return favicon(url)
  })
  setSocketClipboardHandler((text) => security.copySecret(text))
  startSocketServer(security.registry, security.refresh)
  await initializeSyncService(store)
  setSocketUpsertHandler(async () => {
    const password = getMasterPassword()
    if (!password) return
    try {
      const generation = sessionGeneration()
      const urls = await listVaultUrls(password)
      if (generation !== sessionGeneration()) return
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

  setSocketPasskeyHandler(async () => {
    const password = getMasterPassword()
    if (!password) return
    try {
      const generation = sessionGeneration()
      const passkeys = await listPasskeys(password)
      if (generation !== sessionGeneration()) return
      for (const window of BrowserWindow.getAllWindows()) {
        window.webContents.send('passkeys-list-result', passkeys)
      }
    } catch {
      // Ignore refresh errors when vault locks concurrently.
    }
  })

  mainWindow = createWindow('main', {
    width: 1280,
    height: 720,
    minWidth: 700,
    minHeight: 520,
    frame: false,
    icon: resolveResourcePath('icon.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
    },
  })
  mainWindow.webContents.on('did-finish-load', () => {
    const status = getSyncStatus()
    if (status.running) {
      mainWindow?.webContents.send('sync-started', null)
    }
  })

  createTray()

  mainWindow.on('close', (event) => {
    if (isQuitting) return
    event.preventDefault()

    const minimizeOnClose = store.get('minimizeOnClose', false)
    if (minimizeOnClose) {
      mainWindow?.hide()
      return
    }

    const closePromptShown = store.get('closePromptShown', false)
    if (!closePromptShown) {
      mainWindow.webContents.send('close-prompt')
      return
    }

    isQuitting = true
    app.quit()
  })

  if (isProd) {
    await mainWindow.loadURL('app://./home')
  } else {
    const port = process.argv[2]
    await mainWindow.loadURL(`http://localhost:${port}/home`)
    //mainWindow.webContents.openDevTools()
  }
})()

app.on('before-quit', () => {
  isQuitting = true
  stopSocketServer()
  stopSyncService()
})

app.on('activate', () => {
  mainWindow?.show()
  mainWindow?.focus()
})

app.on('window-all-closed', () => {
  if (process.platform === 'darwin') return
  if (isQuitting) {
    app.quit()
  }
})
