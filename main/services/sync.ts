import os from 'os'
import path from 'path'
import crypto from 'crypto'
import { promises as fs } from 'fs'
import Store from 'electron-store'
import { app, BrowserWindow, safeStorage } from 'electron'
import {
  getVaultPath, hideVaultFile, listVaultUrls, saveRemoteSnapshot, setVaultPath, writeImportedVault,
} from './vault'
import { sessionGeneration } from './autoLock'
import { getMasterPassword, setMasterPassword } from './session'
import { ensureProfiles } from './profiles'
import { createSyncNode, type SyncNode, type SyncState } from './syncNode'
import { notifyVaultEntriesUpdated } from './socket'
import type { SerenityStore } from '../types'

let store: Store<SerenityStore> | null = null
let node: SyncNode | null = null

const broadcast = (channel: string, payload: unknown) => {
  for (const window of BrowserWindow.getAllWindows()) window.webContents.send(channel, payload)
}

export const backupDirectory = () => path.join(app.getPath('userData'), 'vault-backups')

export const getSyncState = (): SyncState => {
  const state = node?.state() ?? { running: false, share: null, links: [], prompt: null }
  // The sharing code grants access to the encrypted vault: only show it while unlocked.
  return { ...state, share: getMasterPassword() ? state.share : null, enabled: store?.get('syncEnabled', false) ?? false }
}

const ensureDeviceId = (target: Store<SerenityStore>) => {
  const stored = target.get('deviceId')
  if (stored) return stored
  const id = crypto.randomUUID()
  target.set('deviceId', id)
  return id
}

const afterRemoteChange = async () => {
  const password = getMasterPassword()
  if (!password) return broadcast('vault-remote-updated', null)
  const generation = sessionGeneration()
  try {
    const entries = await listVaultUrls(password)
    if (generation !== sessionGeneration()) return
    broadcast('vault-list-result', entries)
    for (const entry of entries) notifyVaultEntriesUpdated(entry.url)
  } catch {
    // The master password was changed on the other device: ask for the new one.
    if (generation === sessionGeneration()) setMasterPassword(null)
  }
}

export const initializeSyncService = async (syncStore: Store<SerenityStore>) => {
  store = syncStore
  const stored = store.get('vaultPath')
  if (typeof stored === 'string' && stored.trim()) setVaultPath(stored)
  node = createSyncNode({
    deviceId: ensureDeviceId(store),
    deviceName: os.hostname(),
    readLinks: () => syncStore.get('syncLinks', []),
    writeLinks: links => syncStore.set('syncLinks', links),
    seal(value) {
      if (!safeStorage.isEncryptionAvailable()) throw new Error('Le stockage sécurisé du système est indisponible.')
      return safeStorage.encryptString(value).toString('base64')
    },
    unseal: value => safeStorage.decryptString(Buffer.from(value, 'base64')),
    activePath: getVaultPath,
    readVault: file => fs.readFile(file).catch(() => null),
    replaceVault: (file, data, expected) => saveRemoteSnapshot(file, data, { expected, backupDir: backupDirectory() }),
    async importVault(name, data) {
      const file = await writeImportedVault(app.getPath('documents'), name, data)
      return (await hideVaultFile(file)) || file
    },
    vaultName() {
      const { profiles, activeId } = ensureProfiles(syncStore.get('vaults'), syncStore.get('activeVaultId'), syncStore.get('vaultPath'))
      return profiles.find(profile => profile.id === activeId)?.name ?? 'Coffre'
    },
    async count() {
      const password = getMasterPassword()
      return password ? (await listVaultUrls(password)).filter(entry => !entry.deletedAt).length : null
    },
    onApplied: afterRemoteChange,
    onChange: () => broadcast('sync-state', getSyncState()),
    onError: message => broadcast('sync-error', message),
  })
  if (store.get('syncEnabled', false)) await node.start()
}

export const setSyncEnabled = async (enabled: boolean) => {
  store?.set('syncEnabled', enabled)
  if (enabled) await node?.start()
  else await node?.stop()
}

export const getSyncNode = () => {
  if (!node) throw new Error('Synchronisation indisponible.')
  return node
}

export const notifySyncVaultUpdated = async () => {
  await node?.refresh()
}

export const stopSyncService = async () => {
  await node?.stop()
}
