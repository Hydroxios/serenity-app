import Store from 'electron-store'
import { registerWindowHandlers } from './window'
import { registerVaultHandlers } from './vault'
import { registerSettingsHandlers } from './settings'
import { registerSyncHandlers } from './sync'
import type { SerenityStore } from '../types'

export function registerIpcHandlers(store: Store<SerenityStore>) {
    registerWindowHandlers()
    registerVaultHandlers(store)
    registerSettingsHandlers(store)
    registerSyncHandlers(store)
}
