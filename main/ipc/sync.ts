import { ipcMain, shell } from 'electron'
import { promises as fs } from 'fs'
import Store from 'electron-store'
import { getMasterPassword } from '../services/session'
import { addOrUpdateProfile, ensureProfiles } from '../services/profiles'
import { backupDirectory, getSyncNode, getSyncState, setSyncEnabled } from '../services/sync'
import type { SerenityStore } from '../types'

export function registerSyncHandlers(store: Store<SerenityStore>) {
  let importing = false

  const handle = (channel: string, action: (value: unknown) => unknown) => {
    ipcMain.on(channel, async (event, value: unknown) => {
      try {
        await action(value)
      } catch (error) {
        event.reply('sync-error', error instanceof Error ? error.message : 'Synchronisation impossible.')
      }
      event.reply('sync-state', getSyncState())
    })
  }

  handle('sync-get', () => {})
  handle('sync-enable', value => setSyncEnabled(value === true))
  handle('sync-share', async () => {
    if (!getMasterPassword()) throw new Error('Déverrouillez le coffre à partager.')
    await setSyncEnabled(true)
    getSyncNode().share()
  })
  handle('sync-cancel-share', () => getSyncNode().cancelShare())
  handle('sync-accept', id => getSyncNode().accept(String(id)))
  handle('sync-dismiss', id => getSyncNode().dismiss(String(id)))
  handle('sync-review', id => getSyncNode().dismiss(String(id), false))
  handle('sync-unlink', id => getSyncNode().unlink(String(id)))
  handle('sync-open-backups', async () => {
    await fs.mkdir(backupDirectory(), { recursive: true })
    await shell.openPath(backupDirectory())
  })

  ipcMain.on('sync-import', async (event, code: unknown) => {
    if (importing || typeof code !== 'string') return
    importing = true
    try {
      await setSyncEnabled(true)
      const result = await getSyncNode().import(code)
      const current = ensureProfiles(store.get('vaults'), store.get('activeVaultId'), store.get('vaultPath'))
      const { profiles, profile } = addOrUpdateProfile(current.profiles, result.path, `${result.name} (${result.device})`)
      store.set('vaults', profiles)
      event.reply('vault-profiles', { profiles, activeId: current.activeId })
      event.reply('sync-import-result', { ok: true, profileId: profile.id, name: profile.name, count: result.count })
    } catch (error) {
      event.reply('sync-import-result', { ok: false, error: error instanceof Error ? error.message : 'Import impossible.' })
    } finally {
      importing = false
      event.reply('sync-state', getSyncState())
    }
  })
}
