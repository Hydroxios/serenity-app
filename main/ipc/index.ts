import Store from 'electron-store'
import { registerWindowHandlers } from './window'
import { registerVaultHandlers } from './vault'
import { registerSettingsHandlers } from './settings'
import { registerSyncHandlers } from './sync'
import { registerDistributionHandlers } from './distribution'
import { registerTotpHandlers } from './totp'
import { registerRichItemsHandlers } from './items'
import type { SerenityStore } from '../types'

export function registerIpcHandlers(store: Store<SerenityStore>) {
    registerWindowHandlers()
    registerVaultHandlers(store)
    registerTotpHandlers()
    registerRichItemsHandlers(store)
    registerSettingsHandlers(store)
    registerSyncHandlers(store)
    return registerDistributionHandlers(store)
}
