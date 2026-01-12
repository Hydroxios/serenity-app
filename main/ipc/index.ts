import Store from 'electron-store'
import { registerWindowHandlers } from './window'
import { registerVaultHandlers } from './vault'

export function registerIpcHandlers(store: Store<{ vaultPath?: string }>) {
    registerWindowHandlers()
    registerVaultHandlers(store)
}
