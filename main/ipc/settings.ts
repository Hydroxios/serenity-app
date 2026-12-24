import { lockDelay } from '../services/autoLock'
import { clearFavicons, purgeFaviconDiskCache } from '../services/favicon'
import { ipcMain } from 'electron'
import Store from 'electron-store'
import type { SerenityStore } from '../types'

export function registerSettingsHandlers(store: Store<SerenityStore>) {
  ipcMain.on('settings-get', (event) => {
    event.reply('settings-current', {
      autoLockMinutes: lockDelay(store.get('autoLockMinutes', 5)),
      minimizeOnClose: store.get('minimizeOnClose', false),
      autoHidePasswordEnabled: store.get('autoHidePasswordEnabled', true),
      autoHidePasswordSeconds: store.get('autoHidePasswordSeconds', 5),
      faviconsEnabled: store.get('faviconsEnabled', true),
      syncEnabled: store.get('syncEnabled', false),
      syncSetupDone: store.get('syncSetupDone', false),
    })
  })

  ipcMain.on('settings-set', (_event, payload: unknown) => {
    const data = payload as { key?: unknown; value?: unknown }
    if (data?.key === 'autoLockMinutes' && typeof data.value === 'number') {
      store.set('autoLockMinutes', lockDelay(data.value))
    }
    if (data?.key === 'minimizeOnClose' && typeof data.value === 'boolean') {
      store.set('minimizeOnClose', data.value)
    }
    if (data?.key === 'closePromptShown' && typeof data.value === 'boolean') {
      store.set('closePromptShown', data.value)
    }
    if (data?.key === 'autoHidePasswordEnabled' && typeof data.value === 'boolean') {
      store.set('autoHidePasswordEnabled', data.value)
    }
    if (data?.key === 'autoHidePasswordSeconds' && typeof data.value === 'number') {
      const allowed = [5, 10, 30]
      if (allowed.includes(data.value)) {
        store.set('autoHidePasswordSeconds', data.value)
      }
    }
    if (data?.key === 'faviconsEnabled' && typeof data.value === 'boolean') {
      store.set('faviconsEnabled', data.value)
      if (!data.value) {
        clearFavicons()
        void purgeFaviconDiskCache()
      }
    }
  })
}
