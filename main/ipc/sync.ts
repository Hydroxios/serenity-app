import { ipcMain } from 'electron'
import Store from 'electron-store'
import { disableSync, enableSyncWithPassword, markSyncSetupDone, getSyncStatus, ensureSyncRunning, requestPullFromPeer, keepLocalAndSync } from '../services/sync'
import type { SerenityStore } from '../types'

export function registerSyncHandlers(store: Store<SerenityStore>) {
  ipcMain.on('sync-setup', async (event, payload: unknown) => {
    console.log('[Sync] setup', payload)
    const data = payload as { enabled?: unknown; password?: unknown }
    const enabled = Boolean(data?.enabled)
    if (!enabled) {
      store.set('syncEnabled', false)
      markSyncSetupDone()
      await disableSync()
      event.reply('sync-disabled', { enabled: false, running: false })
      return
    }

    const password = typeof data?.password === 'string' ? data.password.trim() : ''
    if (!password) {
      event.reply('sync-error', 'Master password required.')
      return
    }

    try {
      await enableSyncWithPassword(password)
      store.set('syncEnabled', true)
      const status = getSyncStatus()
      event.reply('sync-enabled', { enabled: true, running: status.running })
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to enable sync.'
      event.reply('sync-error', message)
    }
  })

  ipcMain.on('sync-enable', async (event, payload: unknown) => {
    console.log('[Sync] enable', payload)
    const data = payload as { password?: unknown }
    const password = typeof data?.password === 'string' ? data.password.trim() : ''
    if (!password) {
      event.reply('sync-error', 'Master password required.')
      return
    }
    try {
      await enableSyncWithPassword(password)
      store.set('syncEnabled', true)
      const status = getSyncStatus()
      event.reply('sync-enabled', { enabled: true, running: status.running })
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to enable sync.'
      event.reply('sync-error', message)
    }
  })

  ipcMain.on('sync-disable', async (event) => {
    console.log('[Sync] disable')
    store.set('syncEnabled', false)
    await disableSync()
    event.reply('sync-disabled', { enabled: false, running: false })
  })

  ipcMain.on('sync-status', (event) => {
    console.log('[Sync] status')
    ensureSyncRunning()
      .then((status) => event.reply('sync-status', status))
      .catch(() => event.reply('sync-status', getSyncStatus()))
  })

  ipcMain.on('sync-use-remote', async (event, payload: unknown) => {
    const data = payload as { peerId?: unknown; password?: unknown }
    const peerId = typeof data?.peerId === 'string' ? data.peerId : ''
    const password = typeof data?.password === 'string' ? data.password.trim() : ''
    if (!peerId || !password) {
      event.reply('sync-setup-complete', { ok: false, error: 'Peer and password required.' })
      return
    }
    try {
      requestPullFromPeer(peerId, password)
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to request sync.'
      event.reply('sync-setup-complete', { ok: false, error: message })
    }
  })

  ipcMain.on('sync-keep-local', async (event) => {
    try {
      await keepLocalAndSync()
      event.reply('sync-setup-complete', { ok: true })
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to keep local vault.'
      event.reply('sync-setup-complete', { ok: false, error: message })
    }
  })
}
