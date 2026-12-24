import { app, BrowserWindow, dialog, ipcMain } from 'electron'
import { spawn } from 'child_process'
import { promises as fs } from 'fs'
import path from 'path'
import Store from 'electron-store'
import type { SerenityStore } from '../types'
import { onSessionChange, sessionGeneration } from '../services/autoLock'
import { getMasterPassword, setMasterPassword } from '../services/session'
import { notifyVaultEntriesUpdated } from '../services/socket'
import { notifySyncVaultUpdated } from '../services/sync'
import { parseTotp } from '../services/totp'
import {
  createEncryptedBackup,
  decryptEncryptedBackupBundle,
  isEncryptedBackupContent,
  parseImportFile,
  type ImportSource,
  type PortableEntry,
} from '../services/portability'
import {
  checkForUpdate,
  downloadAndVerifyUpdate,
  validateUpdateUrl,
  type UpdateManifest,
  type VerifiedDownload,
} from '../services/updater'
import {
  exportVaultEntries,
  exportVaultExtras,
  importEntriesIntoVault,
  importVaultExtras,
  listAttachments,
  listIdentities,
  listPasskeys,
  listPaymentCards,
  listSecureNotes,
  listStandaloneTotps,
  listVaultUrls,
  type BulkImportItem,
  type VaultBackupExtras,
} from '../services/vault'

const MAX_IMPORT_BYTES = 20 * 1024 * 1024

type UpdaterState = {
  currentVersion: string
  autoUpdateEnabled: boolean
  feedUrl: string
  hasPublicKey: boolean
  status: 'idle' | 'checking' | 'available' | 'up-to-date' | 'downloading' | 'ready' | 'error'
  progress?: number
  latestVersion?: string
  notes?: string
  signatureMethod?: string
  error?: string
}

function toBulkItems(entries: PortableEntry[]): BulkImportItem[] {
  return entries.map((entry) => {
    let totp = entry.totp
    if (!totp && entry.totpRaw) {
      try {
        totp = parseTotp(entry.totpRaw)
      } catch {
        // Keep password entry even if an exported TOTP string is malformed.
      }
    }
    return {
      url: entry.url,
      urls: entry.urls,
      matchRule: entry.matchRule,
      username: entry.username,
      password: entry.password,
      folder: entry.folder,
      tags: entry.tags,
      favorite: entry.favorite,
      totp,
      history: entry.history,
    }
  })
}

export function registerDistributionHandlers(store: Store<SerenityStore>) {
  let pendingBackup: { path: string; generation: number } | null = null
  let pendingManifest: UpdateManifest | null = null
  let verifiedDownload: VerifiedDownload | null = null
  let updaterAbort: AbortController | null = null

  const getFeedUrl = () => (store.get('updateFeedUrl') || process.env.SERENITY_UPDATE_URL || '').trim()
  const getPublicKey = () => (store.get('updatePublicKey') || process.env.SERENITY_UPDATE_PUBLIC_KEY || '').trim()

  let updaterState: UpdaterState = {
    currentVersion: app.getVersion(),
    autoUpdateEnabled: store.get('autoUpdateEnabled', true),
    feedUrl: getFeedUrl(),
    hasPublicKey: Boolean(getPublicKey()),
    status: 'idle',
  }

  const broadcastUpdater = (patch: Partial<UpdaterState> = {}) => {
    updaterState = {
      ...updaterState,
      ...patch,
      currentVersion: app.getVersion(),
      autoUpdateEnabled: store.get('autoUpdateEnabled', true),
      feedUrl: getFeedUrl(),
      hasPublicKey: Boolean(getPublicKey()),
    }
    for (const win of BrowserWindow.getAllWindows()) {
      win.webContents.send('updater-state', updaterState)
    }
  }

  onSessionChange(() => {
    pendingBackup = null
  })

  const runImport = async (
    event: Electron.IpcMainEvent,
    raw: string,
    source: ImportSource,
    backupPassword?: string
  ) => {
    const masterPassword = getMasterPassword()
    const generation = sessionGeneration()
    if (!masterPassword) {
      event.reply('vault-import-result', { ok: false, error: 'Coffre verrouillé.' })
      return
    }
    try {
      let entriesToImport: PortableEntry[] = []
      let detected = source as string
      let extras: VaultBackupExtras | undefined
      if (source === 'serenity' || (source === 'auto' && isEncryptedBackupContent(raw))) {
        const bundle = decryptEncryptedBackupBundle(raw, backupPassword || '')
        entriesToImport = bundle.entries
        extras = bundle.extras as VaultBackupExtras | undefined
        detected = 'serenity'
      } else {
        const parsed = parseImportFile(raw, source, backupPassword)
        entriesToImport = parsed.entries
        detected = parsed.detected
      }
      const bulk = toBulkItems(entriesToImport)
      const summary = bulk.length
        ? await importEntriesIntoVault(bulk, masterPassword)
        : { imported: 0, skipped: 0, invalid: 0, affected: [] as string[] }
      const extrasImported = extras ? await importVaultExtras(extras, masterPassword) : 0
      if (generation !== sessionGeneration()) return
      if (summary.imported === 0 && summary.skipped === 0 && extrasImported === 0) {
        event.reply('vault-import-result', { ok: false, error: 'Aucun élément valide trouvé dans ce fichier.' })
        return
      }
      const updatedList = await listVaultUrls(masterPassword)
      if (generation !== sessionGeneration()) return
      for (const url of summary.affected) notifyVaultEntriesUpdated(url)
      const [totps, notes, cards, identities, attachments, passkeys] = await Promise.all([
        listStandaloneTotps(masterPassword),
        listSecureNotes(masterPassword),
        listPaymentCards(masterPassword),
        listIdentities(masterPassword),
        listAttachments(masterPassword),
        listPasskeys(masterPassword),
      ])
      if (generation !== sessionGeneration()) return
      for (const win of BrowserWindow.getAllWindows()) {
        win.webContents.send('vault-list-result', updatedList)
        win.webContents.send('totp-list-result', totps)
        win.webContents.send('notes-list-result', notes)
        win.webContents.send('cards-list-result', cards)
        win.webContents.send('identities-list-result', identities)
        win.webContents.send('attachments-list-result', attachments)
        win.webContents.send('passkeys-list-result', passkeys)
      }
      if (summary.imported > 0 || extrasImported > 0) {
        await notifySyncVaultUpdated()
      }
      event.reply('vault-import-result', {
        ok: true,
        detected,
        imported: summary.imported + extrasImported,
        skipped: summary.skipped,
        invalid: summary.invalid,
      })
    } catch (error) {
      if (generation !== sessionGeneration()) return
      event.reply('vault-import-result', {
        ok: false,
        error: error instanceof Error ? error.message : 'Import impossible.',
      })
    }
  }

  ipcMain.on('vault-export-backup', async (event, payload: unknown) => {
    const masterPassword = getMasterPassword()
    const generation = sessionGeneration()
    if (!masterPassword) {
      event.reply('vault-export-result', { ok: false, error: 'Coffre verrouillé.' })
      return
    }
    const backupPassword = typeof (payload as { password?: unknown })?.password === 'string'
      ? (payload as { password: string }).password
      : ''
    if (backupPassword.length < 8) {
      event.reply('vault-export-result', {
        ok: false,
        error: 'Le mot de passe de sauvegarde doit contenir au moins 8 caractères.',
      })
      return
    }
    const win = BrowserWindow.getFocusedWindow()
    const dateStamp = new Date().toISOString().slice(0, 10)
    const choice = await dialog.showSaveDialog(win!, {
      title: 'Exporter une sauvegarde chiffrée Serenity',
      defaultPath: `serenity-backup-${dateStamp}.sbk`,
      filters: [{ name: 'Sauvegarde chiffrée Serenity', extensions: ['sbk'] }],
    })
    if (choice.canceled || !choice.filePath) {
      event.reply('vault-export-result', { ok: false, canceled: true })
      return
    }
    if (generation !== sessionGeneration()) return
    try {
      const entries = await exportVaultEntries(masterPassword)
      const extras = await exportVaultExtras(masterPassword)
      if (generation !== sessionGeneration()) return
      const encrypted = createEncryptedBackup(entries, backupPassword, extras)
      const tempPath = `${choice.filePath}.tmp`
      await fs.writeFile(tempPath, encrypted, 'utf8')
      await fs.rename(tempPath, choice.filePath)
      const totalCount =
        entries.length
        + (extras.totps?.length ?? 0)
        + (extras.notes?.length ?? 0)
        + (extras.cards?.length ?? 0)
        + (extras.identities?.length ?? 0)
        + (extras.attachments?.length ?? 0)
        + (extras.passkeys?.length ?? 0)
      event.reply('vault-export-result', {
        ok: true,
        count: totalCount,
        path: choice.filePath,
      })
    } catch (error) {
      if (generation !== sessionGeneration()) return
      event.reply('vault-export-result', {
        ok: false,
        error: error instanceof Error ? error.message : 'Export impossible.',
      })
    }
  })

  ipcMain.on('vault-import-pick', async (event, payload: unknown) => {
    const masterPassword = getMasterPassword()
    const generation = sessionGeneration()
    if (!masterPassword) {
      event.reply('vault-import-result', { ok: false, error: 'Coffre verrouillé.' })
      return
    }
    const rawSource = (payload as { source?: unknown })?.source
    const allowed: ImportSource[] = ['auto', 'bitwarden', 'chrome', 'firefox', 'keepass', 'serenity']
    const source: ImportSource = typeof rawSource === 'string' && allowed.includes(rawSource as ImportSource)
      ? (rawSource as ImportSource)
      : 'auto'

    const win = BrowserWindow.getFocusedWindow()
    const choice = await dialog.showOpenDialog(win!, {
      title: 'Importer des identifiants dans Serenity',
      properties: ['openFile'],
      filters: [
        { name: 'Exports & sauvegardes', extensions: ['csv', 'json', 'xml', 'sbk'] },
        { name: 'Tous les fichiers', extensions: ['*'] },
      ],
    })
    if (choice.canceled || !choice.filePaths[0]) return
    if (generation !== sessionGeneration()) return

    try {
      const filePath = choice.filePaths[0]
      const stats = await fs.stat(filePath)
      if (stats.size > MAX_IMPORT_BYTES) {
        event.reply('vault-import-result', { ok: false, error: 'Fichier trop volumineux (max 20 Mo).' })
        return
      }
      const raw = await fs.readFile(filePath, 'utf8')
      if (source === 'serenity' || isEncryptedBackupContent(raw)) {
        pendingBackup = { path: filePath, generation }
        event.reply('vault-import-need-password', { fileName: path.basename(filePath) })
        return
      }
      await runImport(event, raw, source)
    } catch (error) {
      event.reply('vault-import-result', {
        ok: false,
        error: error instanceof Error ? error.message : 'Lecture du fichier impossible.',
      })
    }
  })

  ipcMain.on('vault-import-backup', async (event, payload: unknown) => {
    const password = typeof (payload as { password?: unknown })?.password === 'string'
      ? (payload as { password: string }).password
      : ''
    if (!pendingBackup || pendingBackup.generation !== sessionGeneration()) {
      pendingBackup = null
      event.reply('vault-import-result', { ok: false, error: 'Sélectionnez à nouveau le fichier de sauvegarde.' })
      return
    }
    try {
      const raw = await fs.readFile(pendingBackup.path, 'utf8')
      pendingBackup = null
      await runImport(event, raw, 'serenity', password)
    } catch (error) {
      event.reply('vault-import-result', {
        ok: false,
        error: error instanceof Error ? error.message : 'Lecture de la sauvegarde impossible.',
      })
    }
  })

  ipcMain.on('vault-import-cancel', () => {
    pendingBackup = null
  })

  // Auto-updater IPC handlers
  const performCheck = async () => {
    const feedUrl = getFeedUrl()
    if (!feedUrl) {
      broadcastUpdater({
        status: 'error',
        error: 'Aucune URL de mise à jour configurée (HTTPS requis).',
      })
      return
    }
    updaterAbort?.abort()
    updaterAbort = new AbortController()
    pendingManifest = null
    verifiedDownload = null
    broadcastUpdater({ status: 'checking', progress: undefined, error: undefined, latestVersion: undefined, notes: undefined })
    try {
      const result = await checkForUpdate(feedUrl, app.getVersion(), {
        publicKeyPem: getPublicKey() || undefined,
        signal: updaterAbort.signal,
      })
      if (result.updateAvailable) {
        pendingManifest = result.manifest
        broadcastUpdater({
          status: 'available',
          latestVersion: result.latestVersion,
          notes: result.manifest.notes,
          error: undefined,
        })
      } else {
        broadcastUpdater({
          status: 'up-to-date',
          latestVersion: result.latestVersion,
          notes: undefined,
          error: undefined,
        })
      }
    } catch (error) {
      if (updaterAbort?.signal.aborted) return
      broadcastUpdater({
        status: 'error',
        error: error instanceof Error ? error.message : 'Vérification des mises à jour impossible.',
      })
    }
  }

  ipcMain.on('updater-status', (event) => {
    event.reply('updater-state', {
      ...updaterState,
      currentVersion: app.getVersion(),
      autoUpdateEnabled: store.get('autoUpdateEnabled', true),
      feedUrl: getFeedUrl(),
      hasPublicKey: Boolean(getPublicKey()),
    })
  })

  ipcMain.on('updater-config', (_event, payload: unknown) => {
    if (!payload || typeof payload !== 'object') return
    const data = payload as { autoUpdateEnabled?: unknown; feedUrl?: unknown; publicKey?: unknown }
    try {
      if (typeof data.autoUpdateEnabled === 'boolean') {
        store.set('autoUpdateEnabled', data.autoUpdateEnabled)
      }
      if (typeof data.feedUrl === 'string') {
        const trimmed = data.feedUrl.trim()
        if (trimmed) {
          validateUpdateUrl(trimmed)
          store.set('updateFeedUrl', trimmed)
        } else {
          store.delete('updateFeedUrl')
        }
      }
      if (typeof data.publicKey === 'string') {
        const trimmed = data.publicKey.trim()
        if (trimmed) store.set('updatePublicKey', trimmed)
        else store.delete('updatePublicKey')
      }
      broadcastUpdater({ error: undefined })
    } catch (error) {
      broadcastUpdater({
        status: 'error',
        error: error instanceof Error ? error.message : 'Configuration invalide.',
      })
    }
  })

  ipcMain.on('updater-check', () => {
    void performCheck()
  })

  ipcMain.on('updater-download', async () => {
    if (!pendingManifest) {
      broadcastUpdater({ status: 'error', error: 'Aucune mise à jour prête à télécharger.' })
      return
    }
    updaterAbort?.abort()
    updaterAbort = new AbortController()
    verifiedDownload = null
    broadcastUpdater({ status: 'downloading', progress: 0, error: undefined })
    try {
      const targetDir = path.join(app.getPath('temp'), 'serenity-updates')
      const verified = await downloadAndVerifyUpdate(pendingManifest, targetDir, {
        publicKeyPem: getPublicKey() || undefined,
        onProgress: (percent) => {
          broadcastUpdater({ status: 'downloading', progress: percent })
        },
        signal: updaterAbort.signal,
      })
      verifiedDownload = verified
      broadcastUpdater({
        status: 'ready',
        progress: 100,
        latestVersion: verified.version,
        signatureMethod: verified.signatureMethod,
        error: undefined,
      })
    } catch (error) {
      if (updaterAbort?.signal.aborted) return
      verifiedDownload = null
      broadcastUpdater({
        status: 'error',
        progress: undefined,
        error: error instanceof Error ? error.message : 'Téléchargement ou vérification échoué.',
      })
    }
  })

  ipcMain.on('updater-install', async () => {
    if (!verifiedDownload) {
      broadcastUpdater({ status: 'error', error: 'Aucune mise à jour vérifiée disponible.' })
      return
    }
    try {
      await fs.access(verifiedDownload.filePath)
      const installerPath = verifiedDownload.filePath
      setMasterPassword(null)
      const child = spawn(installerPath, [], {
        detached: true,
        stdio: 'ignore',
      })
      child.unref()
      app.quit()
    } catch (error) {
      verifiedDownload = null
      broadcastUpdater({
        status: 'error',
        error: error instanceof Error ? error.message : 'Lancement de l’installeur impossible.',
      })
    }
  })

  return {
    scheduleStartupCheck: () => {
      if (store.get('autoUpdateEnabled', true) && getFeedUrl()) {
        setTimeout(() => { void performCheck() }, 5000)
      }
    },
  }
}
