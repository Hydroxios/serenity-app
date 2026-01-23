export * from './socket'
export * from './vault'
export type SerenityStore = {
  vaultPath?: string
  closePromptShown?: boolean
  minimizeOnClose?: boolean
  autoHidePasswordEnabled?: boolean
  autoHidePasswordSeconds?: number
  syncEnabled?: boolean
  syncSetupDone?: boolean
  syncLastUpdatedAt?: number
  deviceId?: string
}
