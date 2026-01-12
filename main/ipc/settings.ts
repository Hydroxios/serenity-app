import { ipcMain } from 'electron'
import Store from 'electron-store'
import type { SerenityStore } from '../types'

export function registerSettingsHandlers(store: Store<SerenityStore>) {
  ipcMain.on('settings-get', (event) => {
    event.reply('settings-current', {
      minimizeOnClose: store.get('minimizeOnClose', false),
    })
  })

  ipcMain.on('settings-set', (_event, payload: unknown) => {
    const data = payload as { key?: unknown; value?: unknown }
    if (data?.key === 'minimizeOnClose' && typeof data.value === 'boolean') {
      store.set('minimizeOnClose', data.value)
    }
    if (data?.key === 'closePromptShown' && typeof data.value === 'boolean') {
      store.set('closePromptShown', data.value)
    }
  })
}
