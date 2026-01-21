import { ipcMain } from 'electron'
import Store from 'electron-store'
import { disableSync, enableSyncWithPassword, markSyncSetupDone, getSyncStatus } from '../services/sync'
import type { SerenityStore } from '../types'

export function registerSyncHandlers(store: Store<SerenityStore>) {
  ipcMain.on('sync-setup', async (event, payload: unknown) => {
    const data = payload as { enabled?: unknown; password?: unknown }
    const enabled = Boolean(data?.enabled)
    if (!enabled) {
      store.set('syncEnabled', false)
      markSyncSetupDone()
      await disableSync()
      event.reply('sync-disabled', { enabled: false })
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
      markSyncSetupDone()
      event.reply('sync-enabled', { enabled: true })
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to enable sync.'
      event.reply('sync-error', message)
    }
  })

  ipcMain.on('sync-enable', async (event, payload: unknown) => {
    const data = payload as { password?: unknown }
    const password = typeof data?.password === 'string' ? data.password.trim() : ''
    if (!password) {
      event.reply('sync-error', 'Master password required.')
      return
    }
    try {
      await enableSyncWithPassword(password)
      store.set('syncEnabled', true)
      markSyncSetupDone()
      event.reply('sync-enabled', { enabled: true })
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to enable sync.'
      event.reply('sync-error', message)
    }
  })

  ipcMain.on('sync-disable', async (event) => {
    store.set('syncEnabled', false)
    await disableSync()
    event.reply('sync-disabled', { enabled: false })
  })

  ipcMain.on('sync-status', (event) => {
    event.reply('sync-status', getSyncStatus())
  })
}
