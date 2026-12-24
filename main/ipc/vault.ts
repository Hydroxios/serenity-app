import { ipcMain, dialog, BrowserWindow } from 'electron'
import Store from 'electron-store'
import {
    changeLibrary,
    organization,
    type LibraryAction,
    ensureVaultFile,
    getEntryById,
    getPasswordForEntry,
    getVaultPath,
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
import { formatTotpInput, parseTotp } from '../services/totp'
import { addOrUpdateProfile, ensureProfiles, removeProfile, renameProfile, type VaultProfile } from '../services/profiles'
import { sessionGeneration } from '../services/autoLock'
import { getMasterPassword, setMasterPassword } from '../services/session'
import { notifyVaultEntriesUpdated } from '../services/socket'
import { notifySyncVaultUpdated } from '../services/sync'
import type { SerenityStore } from '../types'

export function registerVaultHandlers(store: Store<SerenityStore>) {
    const readProfiles = () => {
        const { profiles, activeId } = ensureProfiles(
            store.get('vaults'),
            store.get('activeVaultId'),
            store.get('vaultPath')
        )
        const active = profiles.find((p) => p.id === activeId) ?? null
        return { profiles, activeId, active }
    }

    const persistProfiles = (profiles: VaultProfile[], activeId: string | null) => {
        store.set('vaults', profiles)
        if (activeId) {
            store.set('activeVaultId', activeId)
            const active = profiles.find((p) => p.id === activeId)
            if (active) store.set('vaultPath', active.path)
        } else {
            store.delete('activeVaultId')
            store.delete('vaultPath')
        }
        for (const win of BrowserWindow.getAllWindows()) {
            win.webContents.send('vault-profiles', { profiles, activeId })
        }
    }

    const activateProfile = async (
        profile: VaultProfile,
        profiles: VaultProfile[],
        reply: (channel: string, payload: unknown) => void
    ) => {
        const status = await getVaultStatus(profile.path)
        if (!status.exists) {
            throw new Error('Fichier de coffre introuvable.')
        }
        const hiddenPath = await hideVaultFile(profile.path)
        const resolvedPath = hiddenPath || profile.path
        const updatedProfiles = resolvedPath !== profile.path
            ? profiles.map((p) => (p.id === profile.id ? { ...p, path: resolvedPath } : p))
            : profiles
        setMasterPassword(null)
        setVaultPath(resolvedPath)
        persistProfiles(updatedProfiles, profile.id)
        reply('vault-path-loaded', {
            path: resolvedPath,
            hasMaster: status.hasMaster,
            hasRecovery: Boolean(status.hasRecovery),
            profileId: profile.id,
            name: profile.name,
        })
    }

    ipcMain.on('vault-profiles-list', (event) => {
        const { profiles, activeId } = readProfiles()
        event.reply('vault-profiles', { profiles, activeId })
    })

    ipcMain.on('vault-profile-add', async (event, payload: unknown) => {
        const data = (payload && typeof payload === 'object' ? payload : {}) as { mode?: unknown; name?: unknown }
        const mode = data.mode === 'open' ? 'open' : 'create'
        const customName = typeof data.name === 'string' && data.name.trim() ? data.name.trim() : undefined
        const window = BrowserWindow.getFocusedWindow()
        try {
            let selectedPath: string | undefined
            if (mode === 'open') {
                const result = await dialog.showOpenDialog(window!, {
                    title: 'Ouvrir un coffre Serenity',
                    properties: ['openFile'],
                    filters: [{ name: 'Serenity Vault', extensions: ['sv'] }],
                })
                if (result.canceled || !result.filePaths[0]) return
                selectedPath = result.filePaths[0]
            } else {
                const defaultFile = customName
                    ? `${customName.toLowerCase().replace(/[^a-z0-9-_]+/gi, '-') || 'coffre'}.sv`
                    : 'pro.sv'
                const result = await dialog.showSaveDialog(window!, {
                    title: 'Créer un nouveau coffre Serenity',
                    defaultPath: defaultFile,
                    filters: [{ name: 'Serenity Vault', extensions: ['sv'] }],
                })
                if (result.canceled || !result.filePath) return
                selectedPath = result.filePath
                await ensureVaultFile(selectedPath)
            }

            const { profiles } = readProfiles()
            const { profiles: nextProfiles, profile } = addOrUpdateProfile(profiles, selectedPath, customName)
            await activateProfile(profile, nextProfiles, (ch, p) => event.reply(ch, p))
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Impossible d’ajouter ce coffre.'
            event.reply('vault-profile-error', message)
        }
    })

    ipcMain.on('vault-profile-switch', async (event, id: unknown) => {
        if (typeof id !== 'string' || !id.trim()) return
        try {
            const { profiles, activeId } = readProfiles()
            const target = profiles.find((p) => p.id === id)
            if (id === activeId && getVaultPath() === target?.path) return
            if (!target) {
                event.reply('vault-profile-error', 'Coffre introuvable.')
                return
            }
            await activateProfile(target, profiles, (ch, p) => event.reply(ch, p))
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Impossible de basculer vers ce coffre.'
            event.reply('vault-profile-error', message)
        }
    })

    ipcMain.on('vault-profile-rename', (event, payload: unknown) => {
        const data = payload as { id?: unknown; name?: unknown }
        if (typeof data?.id !== 'string' || typeof data?.name !== 'string') return
        try {
            const { profiles, activeId } = readProfiles()
            const next = renameProfile(profiles, data.id, data.name)
            persistProfiles(next, activeId)
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Impossible de renommer ce coffre.'
            event.reply('vault-profile-error', message)
        }
    })

    ipcMain.on('vault-profile-remove', async (event, id: unknown) => {
        if (typeof id !== 'string' || !id.trim()) return
        try {
            const { profiles, activeId } = readProfiles()
            const removed = removeProfile(profiles, activeId, id)
            if (removed.activeChanged && removed.activeId) {
                const nextActive = removed.profiles.find((p) => p.id === removed.activeId)
                if (nextActive) {
                    await activateProfile(nextActive, removed.profiles, (ch, p) => event.reply(ch, p))
                    return
                }
            }
            persistProfiles(removed.profiles, removed.activeId)
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Impossible de retirer ce coffre.'
            event.reply('vault-profile-error', message)
        }
    })

    ipcMain.on('save-vault-dialog', async (event) => {
        const window = BrowserWindow.getFocusedWindow()
        const result = await dialog.showSaveDialog(window!, {
            title: 'Create Your Serenity Vault',
            defaultPath: 'serenity.sv',
            filters: [{ name: 'Serenity Vault', extensions: ['sv'] }],
        })

        if (!result.canceled && result.filePath) {
            setMasterPassword(null)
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
            await ensureVaultFile(filePath)
            const hiddenPath = await hideVaultFile(filePath)
            const resolvedPath = hiddenPath || filePath
            setVaultPath(resolvedPath)
            const { profiles } = readProfiles()
            const { profiles: nextProfiles, profile } = addOrUpdateProfile(profiles, resolvedPath)
            persistProfiles(nextProfiles, profile.id)
            event.reply('vault-created', resolvedPath)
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

        const generation = sessionGeneration()
        try {
            setVaultPath(data.filePath)
            const result = await verifyOrInitializeMasterPassword(data.password, data.filePath)
            if (generation !== sessionGeneration()) return
            setMasterPassword(data.password)
            event.reply('master-password-verified', result)
            if (result?.initialized) {
                await notifySyncVaultUpdated()
            }
        } catch (error) {
            if (generation !== sessionGeneration()) return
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
            const generation = sessionGeneration()
            const urls = await listVaultUrls(password)
            if (generation !== sessionGeneration()) return
            event.reply('vault-list-result', urls)
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Failed to load vault entries.'
            event.reply('vault-list-error', message)
        }
    })

    ipcMain.on('vault-lock', () => {
        setMasterPassword(null)
    })

    ipcMain.on('vault-action', async (event, data: { id: string; action: LibraryAction; versionId?: string }) => {
        const password = getMasterPassword()
        const generation = sessionGeneration()
        if (!password || typeof data?.id !== 'string') return
        try {
            const affected = await changeLibrary(data.id, data.action, password, data.versionId)
            for (const url of affected) notifyVaultEntriesUpdated(url)
            if (generation === sessionGeneration()) {
                const list = await listVaultUrls(password)
                if (generation === sessionGeneration()) {
                    event.reply('vault-list-result', list)
                    event.reply('vault-action-result', data.action)
                }
            }
            await notifySyncVaultUpdated()
        } catch (error) {
            if (generation === sessionGeneration()) {
                event.reply('vault-list-error', error instanceof Error ? error.message : 'Modification impossible.')
            }
        }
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
            const generation = sessionGeneration()
            const removed = await removePasswordEntry(url, password)
            if (!removed && url.includes('://')) {
                await removePasswordForUrl(url, password)
            }
            if (generation === sessionGeneration()) {
                const urls = await listVaultUrls(password)
                if (generation === sessionGeneration()) {
                    event.reply('vault-remove-result', url)
                    event.reply('vault-list-result', urls)
                    notifyVaultEntriesUpdated(removed || url)
                }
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
            const generation = sessionGeneration()
            const result = await getPasswordForEntry(url, password)
            if (generation !== sessionGeneration()) return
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
            const generation = sessionGeneration()
            const entry = await getEntryById(id, password)
            if (generation !== sessionGeneration()) return
            if (!entry) {
                event.reply('vault-entry-error', 'Entry not found.')
                return
            }
            event.reply('vault-entry-result', {
                ...entry,
                totp: formatTotpInput(entry.totp),
            })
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
        const { url, urls, matchRule, username, password: entryPassword, totp, notes, fields } = payload as {
            url?: unknown
            urls?: unknown
            matchRule?: unknown
            username?: unknown
            password?: unknown
            totp?: unknown
            notes?: unknown
            fields?: unknown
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
            const parsedTotp = typeof totp === 'string' && totp.trim() ? parseTotp(totp) : undefined
            const generation = sessionGeneration()
            const addedId = await savePasswordForUrl(
                url.trim(),
                entryPassword,
                password,
                undefined,
                typeof username === 'string' && username.trim() ? username.trim() : undefined,
                {
                    ...organization(payload),
                    ...(Array.isArray(urls) ? { urls: urls.filter((u): u is string => typeof u === 'string') } : {}),
                    ...(typeof matchRule === 'string' ? { matchRule: matchRule as 'base-domain' | 'host' | 'exact' | 'never' } : {}),
                    ...(typeof notes === 'string' ? { notes } : {}),
                    ...(Array.isArray(fields) ? { fields } : {}),
                },
                parsedTotp
            )
            if (generation === sessionGeneration()) {
                const urls = await listVaultUrls(password)
                if (generation === sessionGeneration()) {
                    event.reply('vault-add-result', addedId)
                    event.reply('vault-list-result', urls)
                    notifyVaultEntriesUpdated(url.trim())
                }
            }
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
        const { id, url, urls, matchRule, username, password: entryPassword, totp, notes, fields } = payload as {
            id?: unknown
            url?: unknown
            urls?: unknown
            matchRule?: unknown
            username?: unknown
            password?: unknown
            totp?: unknown
            notes?: unknown
            fields?: unknown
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
            const totpPatch = typeof totp === 'string'
                ? { totp: totp.trim() ? parseTotp(totp) : null }
                : {}
            const generation = sessionGeneration()
            const previousUrl = await updateEntryById(
                id.trim(),
                {
                    ...organization(payload),
                    ...totpPatch,
                    ...(Array.isArray(urls) ? { urls: urls.filter((u): u is string => typeof u === 'string') } : {}),
                    ...(typeof matchRule === 'string' ? { matchRule: matchRule as 'base-domain' | 'host' | 'exact' | 'never' } : {}),
                    ...(typeof notes === 'string' ? { notes } : {}),
                    ...(Array.isArray(fields) ? { fields } : {}),
                    url: url.trim(),
                    username: typeof username === 'string' && username.trim() ? username.trim() : undefined,
                    password: entryPassword,
                },
                password
            )
            if (generation === sessionGeneration()) {
                const urls = await listVaultUrls(password)
                if (generation === sessionGeneration()) {
                    if (previousUrl !== url.trim()) notifyVaultEntriesUpdated(previousUrl)
                    event.reply('vault-update-result', id.trim())
                    event.reply('vault-list-result', urls)
                    notifyVaultEntriesUpdated(url.trim())
                }
            }
            await notifySyncVaultUpdated()
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Failed to update entry.'
            event.reply('vault-update-error', message)
        }
    })

    ipcMain.on('get-vault-path', async (event) => {
        const { profiles, activeId, active } = readProfiles()
        if (active) {
            try {
                setVaultPath(active.path)
                const status = await getVaultStatus(active.path)
                if (!status.exists) {
                    const remaining = profiles.filter((p) => p.id !== active.id)
                    const fallback = remaining[0] ?? null
                    persistProfiles(remaining, fallback?.id ?? null)
                    if (fallback) {
                        await activateProfile(fallback, remaining, (ch, p) => event.reply(ch, p))
                        return
                    }
                    event.reply('vault-path-missing', active.path)
                    return
                }
                const hiddenPath = await hideVaultFile(active.path)
                const resolvedPath = hiddenPath || active.path
                const nextProfiles = resolvedPath !== active.path
                    ? profiles.map((p) => (p.id === active.id ? { ...p, path: resolvedPath } : p))
                    : profiles
                setVaultPath(resolvedPath)
                persistProfiles(nextProfiles, active.id)
                event.reply('vault-path-loaded', {
                    path: resolvedPath,
                    hasMaster: status.hasMaster,
                    hasRecovery: Boolean(status.hasRecovery),
                    profileId: active.id,
                    name: active.name,
                })
            } catch (error) {
                const message = error instanceof Error ? error.message : 'Invalid vault file.'
                event.reply('vault-path-invalid', message)
            }
        } else {
            event.reply('vault-profiles', { profiles, activeId })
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
            const generation = sessionGeneration()
            await changeMasterPassword(currentPassword, newPassword)
            if (generation !== sessionGeneration()) return
            store.delete('hello')
            setMasterPassword(newPassword)
            event.reply('master-password-changed', null)
            await notifySyncVaultUpdated()
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Failed to change master password.'
            event.reply('master-password-change-error', message)
        }
    })
}
