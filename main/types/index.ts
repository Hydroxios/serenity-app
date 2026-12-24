export * from './socket'
export * from './vault'
export type SerenityStore = {
  devices?: import('../services/pairing').Device[]
  hello?: { path: string; key: string }
  clipboardSeconds?: number
  vaultPath?: string
  vaults?: import('../services/profiles').VaultProfile[]
  activeVaultId?: string
  closePromptShown?: boolean
  autoLockMinutes?: number
  minimizeOnClose?: boolean
  autoHidePasswordEnabled?: boolean
  autoHidePasswordSeconds?: number
  faviconsEnabled?: boolean
  syncEnabled?: boolean
  syncLinks?: import('../services/syncNode').SyncLink[]
  deviceId?: string
  autoUpdateEnabled?: boolean
  updateFeedUrl?: string
  updatePublicKey?: string
}
