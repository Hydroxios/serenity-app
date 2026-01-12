import { setSocketMasterPassword } from './socket'

let currentMasterPassword: string | null = null

export function getMasterPassword() {
    return currentMasterPassword
}

export function setMasterPassword(password: string | null) {
    currentMasterPassword = password
    setSocketMasterPassword(password)
}

export function isVaultLocked() {
    return !currentMasterPassword
}
