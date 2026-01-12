import Store from 'electron-store'
import { registerWindowHandlers } from './window'
import { registerVaultHandlers } from './vault'
import type { SerenityStore } from '../types'

export function registerIpcHandlers(store: Store<SerenityStore>) {
    registerWindowHandlers()
    registerVaultHandlers(store)
}
