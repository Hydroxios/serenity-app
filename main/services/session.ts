import { BrowserWindow } from 'electron'
import { invalidateSession } from './autoLock'
import { setSocketMasterPassword } from './socket'
import { clearVaultCryptoCache } from './vault'

let currentMasterPassword: string | Buffer | null = null

export function getMasterPassword() {
    return currentMasterPassword
}

export function setMasterPassword(password: string | Buffer | null) {
    if (Buffer.isBuffer(currentMasterPassword) && currentMasterPassword !== password) currentMasterPassword.fill(0)
    if (!password) clearVaultCryptoCache()
    invalidateSession()
    currentMasterPassword = password
    setSocketMasterPassword(password)
    if (!password) {
        for (const window of BrowserWindow.getAllWindows()) {
            window.webContents.send('vault-locked')
        }
    }
}

export function isVaultLocked() {
    return !currentMasterPassword
}
