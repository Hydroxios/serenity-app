import { ipcMain, dialog, BrowserWindow } from 'electron'
import Store from 'electron-store'
import {
    ensureVaultFile,
    getEntryById,
    getPasswordForEntry,
    getVaultStatus,
    hideVaultFile,
    listVaultUrls,
    removePasswordEntry,
    removePasswordForUrl,
    savePasswordForUrl,
    setVaultPath,
    updateEntryById,
    verifyOrInitializeMasterPassword,
    changeMasterPassword,
} from '../services/vault'
import { getMasterPassword, setMasterPassword } from '../services/session'
import { notifyVaultEntriesUpdated } from '../services/socket'
import { notifySyncVaultUpdated } from '../services/sync'
import type { SerenityStore } from '../types'

export function registerVaultHandlers(store: Store<SerenityStore>) {
    ipcMain.on('save-vault-dialog', async (event) => {
        const window = BrowserWindow.getFocusedWindow()
        const result = await dialog.showSaveDialog(window!, {
            title: 'Create Your Serenity Vault',
            defaultPath: 'serenity.sv',
            filters: [{ name: 'Serenity Vault', extensions: ['sv'] }],
        })

        if (!result.canceled && result.filePath) {
            event.reply('vault-location-selected', result.filePath)
            setVaultPath(result.filePath)
            store.set('vaultPath', result.filePath)
        }
    })

    ipcMain.on('create-vault', async (event, filePath: unknown) => {
        if (typeof filePath !== 'string' || !filePath.trim()) {
            event.reply('vault-create-error', 'Invalid vault path.')
            return
        }

        try {
            setVaultPath(filePath)
            store.set('vaultPath', filePath)
            await ensureVaultFile(filePath)
            const hiddenPath = await hideVaultFile(filePath)
            if (hiddenPath !== filePath) {
                setVaultPath(hiddenPath)
                store.set('vaultPath', hiddenPath)
            }
            event.reply('vault-created', hiddenPath)
            await notifySyncVaultUpdated()
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Failed to create vault.'
            event.reply('vault-create-error', message)
        }
    })

    ipcMain.on('verify-master-password', async (event, payload: unknown) => {
        const data = payload as { filePath?: unknown; password?: unknown }
        if (!data || typeof data.filePath !== 'string' || typeof data.password !== 'string') {
            event.reply('master-password-invalid', 'Invalid master password payload.')
            return
        }

        try {
            setVaultPath(data.filePath)
            const result = await verifyOrInitializeMasterPassword(data.password, data.filePath)
            setMasterPassword(data.password)
            event.reply('master-password-verified', result)
            if (result?.initialized) {
                await notifySyncVaultUpdated()
            }
        } catch (error) {
            setMasterPassword(null)
            const message = error instanceof Error ? error.message : 'Master password invalid.'
            event.reply('master-password-invalid', message)
        }
    })

    ipcMain.on('vault-list', async (event) => {
        const password = getMasterPassword()
        if (!password) {
            event.reply('vault-list-error', 'Vault locked.')
            return
        }
        try {
            const urls = await listVaultUrls(password)
            event.reply('vault-list-result', urls)
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Failed to load vault entries.'
            event.reply('vault-list-error', message)
        }
    })

    ipcMain.on('vault-lock', () => {
        setMasterPassword(null)
    })

    ipcMain.on('vault-remove', async (event, url: unknown) => {
        const password = getMasterPassword()
        if (!password) {
            event.reply('vault-remove-error', 'Vault locked.')
            return
        }
        if (typeof url !== 'string' || !url.trim()) {
            event.reply('vault-remove-error', 'Invalid entry id.')
            return
        }
        try {
            const removed = await removePasswordEntry(url, password)
            if (!removed && url.includes('://')) {
                await removePasswordForUrl(url, password)
            }
            const urls = await listVaultUrls(password)
            event.reply('vault-remove-result', url)
            event.reply('vault-list-result', urls)
            if (url.includes('://')) {
                notifyVaultEntriesUpdated(url)
            }
            await notifySyncVaultUpdated()
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Failed to remove entry.'
            event.reply('vault-remove-error', message)
        }
    })

    ipcMain.on('vault-get', async (event, url: unknown) => {
        const password = getMasterPassword()
        if (!password) {
            event.reply('vault-get-error', 'Vault locked.')
            return
        }
        if (typeof url !== 'string' || !url.trim()) {
            event.reply('vault-get-error', 'Invalid entry id.')
            return
        }
        try {
            const result = await getPasswordForEntry(url, password)
            if (!result) {
                event.reply('vault-get-error', 'Entry not found.')
                return
            }
            event.reply('vault-get-result', { id: url, url: result.url, password: result.password })
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Failed to load entry.'
            event.reply('vault-get-error', message)
        }
    })

    ipcMain.on('vault-get-entry', async (event, id: unknown) => {
        const password = getMasterPassword()
        if (!password) {
            event.reply('vault-entry-error', 'Vault locked.')
            return
        }
        if (typeof id !== 'string' || !id.trim()) {
            event.reply('vault-entry-error', 'Invalid entry id.')
            return
        }
        try {
            const entry = await getEntryById(id, password)
            if (!entry) {
                event.reply('vault-entry-error', 'Entry not found.')
                return
            }
            event.reply('vault-entry-result', entry)
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Failed to load entry.'
            event.reply('vault-entry-error', message)
        }
    })

    ipcMain.on('vault-add', async (event, payload: unknown) => {
        const password = getMasterPassword()
        if (!password) {
            event.reply('vault-add-error', 'Vault locked.')
            return
        }
        if (!payload || typeof payload !== 'object') {
            event.reply('vault-add-error', 'Invalid entry payload.')
            return
        }
        const { url, username, password: entryPassword } = payload as {
            url?: unknown
            username?: unknown
            password?: unknown
        }
        if (typeof url !== 'string' || !url.trim()) {
            event.reply('vault-add-error', 'URL required.')
            return
        }
        if (typeof entryPassword !== 'string' || !entryPassword.trim()) {
            event.reply('vault-add-error', 'Password required.')
            return
        }
        try {
            await savePasswordForUrl(
                url.trim(),
                entryPassword,
                password,
                undefined,
                typeof username === 'string' && username.trim() ? username.trim() : undefined
            )
            const urls = await listVaultUrls(password)
            event.reply('vault-add-result', url.trim())
            event.reply('vault-list-result', urls)
            notifyVaultEntriesUpdated(url.trim())
            await notifySyncVaultUpdated()
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Failed to add entry.'
            event.reply('vault-add-error', message)
        }
    })

    ipcMain.on('vault-update', async (event, payload: unknown) => {
        const password = getMasterPassword()
        if (!password) {
            event.reply('vault-update-error', 'Vault locked.')
            return
        }
        if (!payload || typeof payload !== 'object') {
            event.reply('vault-update-error', 'Invalid entry payload.')
            return
        }
        const { id, url, username, password: entryPassword } = payload as {
            id?: unknown
            url?: unknown
            username?: unknown
            password?: unknown
        }
        if (typeof id !== 'string' || !id.trim()) {
            event.reply('vault-update-error', 'Entry id required.')
            return
        }
        if (typeof url !== 'string' || !url.trim()) {
            event.reply('vault-update-error', 'URL required.')
            return
        }
        if (typeof entryPassword !== 'string' || !entryPassword.trim()) {
            event.reply('vault-update-error', 'Password required.')
            return
        }
        try {
            await updateEntryById(
                id.trim(),
                {
                    url: url.trim(),
                    username: typeof username === 'string' && username.trim() ? username.trim() : undefined,
                    password: entryPassword,
                },
                password
            )
            const urls = await listVaultUrls(password)
            event.reply('vault-update-result', id.trim())
            event.reply('vault-list-result', urls)
            notifyVaultEntriesUpdated(url.trim())
            await notifySyncVaultUpdated()
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Failed to update entry.'
            event.reply('vault-update-error', message)
        }
    })

    ipcMain.on('get-vault-path', async (event) => {
        const storedPath = store.get('vaultPath')
        if (typeof storedPath === 'string' && storedPath.trim()) {
            try {
                setVaultPath(storedPath)
                const status = await getVaultStatus(storedPath)
                if (!status.exists) {
                    store.delete('vaultPath')
                    event.reply('vault-path-missing', storedPath)
                    return
                }
                const hiddenPath = await hideVaultFile(storedPath)
                const resolvedPath = hiddenPath || storedPath
                if (resolvedPath !== storedPath) {
                    setVaultPath(resolvedPath)
                    store.set('vaultPath', resolvedPath)
                }
                event.reply('vault-path-loaded', { path: resolvedPath, hasMaster: status.hasMaster })
            } catch (error) {
                const message = error instanceof Error ? error.message : 'Invalid vault file.'
                event.reply('vault-path-invalid', message)
            }
        }
    })

    ipcMain.on('change-master-password', async (event, payload: unknown) => {
        const data = payload as { currentPassword?: unknown; newPassword?: unknown }
        const currentPassword = typeof data?.currentPassword === 'string' ? data.currentPassword.trim() : ''
        const newPassword = typeof data?.newPassword === 'string' ? data.newPassword.trim() : ''
        if (!currentPassword || !newPassword) {
            event.reply('master-password-change-error', 'Current and new passwords are required.')
            return
        }
        if (currentPassword === newPassword) {
            event.reply('master-password-change-error', 'New password must be different.')
            return
        }
        try {
            await changeMasterPassword(currentPassword, newPassword)
            setMasterPassword(newPassword)
            event.reply('master-password-changed', null)
            await notifySyncVaultUpdated()
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Failed to change master password.'
            event.reply('master-password-change-error', message)
        }
    })
}
