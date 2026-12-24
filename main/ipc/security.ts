import { app, BrowserWindow, clipboard, ipcMain, safeStorage, systemPreferences } from 'electron'
import type Store from 'electron-store'
import type { SerenityStore } from '../types'
import { sessionGeneration, onSessionChange } from '../services/autoLock'
import { clearFavicons, favicon } from '../services/favicon'
import { secureClipboard, clipboardDelay } from '../services/clipboard'
import { pairingRegistry } from '../services/pairing'
import { disconnectDevice } from '../services/socket'
import { getMasterPassword, setMasterPassword } from '../services/session'
import { auditVault, verifiedKey, getVaultPath, getPasswordForEntry, getTotpConfigForEntry, getAllStandaloneTotpConfigs, getStandaloneTotpById } from '../services/vault'
import { generateTotp, type TotpCode } from '../services/totp'

export function registerSecurity(store: Store<SerenityStore>) {
  const board = secureClipboard(clipboard)
  const seal = (value: string) => safeStorage.encryptString(value).toString('base64')
  const unseal = (value: string) => safeStorage.decryptString(Buffer.from(value, 'base64'))
  const registry = pairingRegistry(() => store.get('devices', []), devices => store.set('devices', devices), seal, unseal)
  const method = process.platform === 'darwin' ? 'Touch ID' : 'Windows Hello'
  const checkBiometrics = async () => {
    if (!safeStorage.isEncryptionAvailable()) return false
    if (process.platform === 'darwin') return systemPreferences.canPromptTouchID()
    if (process.platform !== 'win32') return false
    const hello = require('@onekeyfe/electron-windows-hello') as typeof import('@onekeyfe/electron-windows-hello')
    return await hello.checkAvailability() === 'available'
  }
  // Rejects unless the user is verified by the system.
  const promptBiometrics = async (window: BrowserWindow, enroll: boolean) => {
    if (process.platform === 'darwin') {
      await systemPreferences.promptTouchID(enroll ? 'activer Touch ID pour Serenity' : 'déverrouiller Serenity')
      return
    }
    const hello = require('@onekeyfe/electron-windows-hello') as typeof import('@onekeyfe/electron-windows-hello')
    const result = await hello.requestVerification({
      windowHandle: window.getNativeWindowHandle(),
      message: enroll ? 'Activer Windows Hello pour Serenity' : 'Déverrouiller Serenity',
    })
    if (result !== 'verified') throw new Error()
  }
  let audit: AbortController | undefined
  let verifying = false
  let available = false
  let expiry: ReturnType<typeof setTimeout> | undefined
  const refresh = () => {
    const devices = registry.list()
    const unlocked = !!getMasterPassword()
    const hello = store.get('hello')
    for (const window of BrowserWindow.getAllWindows()) {
      window.webContents.send('security-state', {
        method, available, enrolled: !!hello && hello.path === getVaultPath(),
        seconds: clipboardDelay(store.get('clipboardSeconds', 30)),
        devices: unlocked ? devices : [], code: unlocked ? registry.current()?.code : undefined,
      })
    }
  }
  const cancel = () => {
    clearTimeout(expiry)
    registry.cancel()
  }
  onSessionChange(() => {
    clearFavicons()
    board.clear()
    cancel()
    audit?.abort()
    queueMicrotask(refresh)
  })
  app.on('before-quit', () => board.clear())
  ipcMain.handle('site-favicon', async (_event, url: unknown) => {
    if (!getMasterPassword() || !store.get('faviconsEnabled', true) || typeof url !== 'string') return null
    const generation = sessionGeneration()
    const result = await favicon(url)
    return generation === sessionGeneration() && store.get('faviconsEnabled', true) ? result : null
  })
  ipcMain.handle('vault-totp-codes', async () => {
    const password = getMasterPassword()
    const generation = sessionGeneration()
    if (!password) return {}
    try {
      const items = await getAllStandaloneTotpConfigs(password)
      if (generation !== sessionGeneration()) return {}
      const now = Date.now()
      const result: Record<string, TotpCode> = {}
      for (const item of items) {
        result[item.id] = generateTotp(item.totp, now)
      }
      return result
    } catch {
      return {}
    }
  })
  ipcMain.handle('vault-totp', async (_event, id: unknown) => {
    const password = getMasterPassword()
    const generation = sessionGeneration()
    if (!password || typeof id !== 'string' || !id.trim()) return null
    try {
      const standalone = await getStandaloneTotpById(id, password)
      if (generation !== sessionGeneration()) return null
      if (standalone) return generateTotp(standalone.totp)
      const result = await getTotpConfigForEntry(id, password)
      if (generation !== sessionGeneration() || !result) return null
      return generateTotp(result.totp)
    } catch {
      return null
    }
  })
  ipcMain.on('copy-totp', async (event, id: unknown) => {
    const password = getMasterPassword()
    const generation = sessionGeneration()
    if (!password || typeof id !== 'string') return
    try {
      const standalone = await getStandaloneTotpById(id, password)
      if (generation !== sessionGeneration()) return
      const config = standalone?.totp ?? (await getTotpConfigForEntry(id, password))?.totp
      if (generation !== sessionGeneration()) return
      if (!config) throw new Error()
      const { code } = generateTotp(config)
      board.copy(code, clipboardDelay(store.get('clipboardSeconds', 30)))
      event.reply('clipboard-result', 'Code 2FA copié')
    } catch {
      if (generation === sessionGeneration()) event.reply('clipboard-result', 'Copie impossible')
    }
  })
  ipcMain.on('copy-password', async (event, id: unknown) => {
    const password = getMasterPassword()
    const generation = sessionGeneration()
    if (!password || typeof id !== 'string') return
    try {
      const entry = await getPasswordForEntry(id, password)
      if (generation !== sessionGeneration()) return
      if (!entry) throw new Error()
      board.copy(entry.password, store.get('clipboardSeconds', 30))
      event.reply('clipboard-result', 'Mot de passe copié')
    } catch {
      if (generation === sessionGeneration()) event.reply('clipboard-result', 'Copie impossible')
    }
  })
  ipcMain.on('clipboard-write', (_event, text: unknown) => {
    if (getMasterPassword() && typeof text === 'string' && text) board.copy(text, clipboardDelay(store.get('clipboardSeconds', 30)))
  })
  ipcMain.on('security-status', async () => {
    refresh()
    try {
      available = await checkBiometrics()
    } catch { available = false }
    refresh()
  })
  ipcMain.on('security-action', async (event, data: { action: string; value?: unknown }) => {
    const password = getMasterPassword()
    const generation = sessionGeneration()
    const current = () => generation === sessionGeneration()
    const path = getVaultPath()
    if (!data || !path || (!password && data.action !== 'unlock')) return
    const value = typeof data.value === 'string' ? data.value : ''
    try {
      switch (data.action) {
        case 'clipboard':
          store.set('clipboardSeconds', clipboardDelay(Number(data.value)))
          break
        case 'invite':
          if (!safeStorage.isEncryptionAvailable() || (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text')) throw new Error()
          cancel()
          registry.create(value)
          expiry = setTimeout(() => { cancel(); refresh() }, 120000)
          break
        case 'cancel': cancel(); audit?.abort(); break
        case 'revoke':
          registry.revoke(value)
          disconnectDevice(value)
          break
        case 'audit': {
          audit?.abort()
          const controller = new AbortController()
          audit = controller
          const results = await auditVault(password!, data.value === true, controller.signal)
          if (current() && !controller.signal.aborted) event.reply('security-report', results)
          break
        }
        case 'disable':
          store.delete('hello')
          break
        case 'enroll':
        case 'unlock': {
          const window = BrowserWindow.fromWebContents(event.sender)
          if (!available || !window || verifying || !window.isFocused()) throw new Error()
          const enroll = data.action === 'enroll'
          if (enroll ? !value : !!password) throw new Error()
          verifying = true
          let key: Buffer | undefined
          try {
            if (enroll) key = await verifiedKey(value, path)
            if (!current()) return
            await promptBiometrics(window, enroll)
            if (!current() || path !== getVaultPath()) return
            if (enroll && key) {
              store.set('hello', { path, key: seal(key.toString('base64')) })
            } else {
              const saved = store.get('hello')
              if (!saved || saved.path !== path) throw new Error()
              key = Buffer.from(unseal(saved.key), 'base64')
              await verifiedKey(key, path)
              if (!current() || path !== getVaultPath()) return
              setMasterPassword(key)
              key = undefined
              event.reply('master-password-verified', { initialized: false })
            }
          } finally {
            key?.fill(0)
            verifying = false
          }
          break
        }
        default: return
      }
      refresh()
    } catch {
      if (!current()) return
      if (data.action === 'unlock') event.reply('master-password-invalid', `${method} indisponible ou annulé. Utilisez le mot de passe maître.`)
      else event.reply('security-error', data.action === 'audit' ? 'Audit interrompu. Réessayez en mode local.' : 'Opération annulée ou indisponible. Vérifiez vos paramètres.')
    }
  })
  const copySecret = (text: string) => {
    const seconds = clipboardDelay(store.get('clipboardSeconds', 30))
    board.copy(text, seconds)
    return seconds
  }
  return { registry, refresh, copySecret }
}
