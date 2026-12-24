import { BrowserWindow, dialog, ipcMain } from 'electron'
import { promises as fs } from 'fs'
import path from 'path'
import Store from 'electron-store'
import type { SerenityStore } from '../types'
import { sessionGeneration } from '../services/autoLock'
import { getMasterPassword, setMasterPassword } from '../services/session'
import { notifySyncVaultUpdated } from '../services/sync'
import {
  addAttachment,
  addIdentity,
  addPaymentCard,
  addSecureNote,
  generateRecoveryKey,
  getAttachmentById,
  getEntryById,
  getIdentityById,
  getPaymentCardById,
  getSecureNoteById,
  getVaultPath,
  getVaultStatus,
  listAttachments,
  listIdentities,
  listPasskeys,
  listPaymentCards,
  listSecureNotes,
  organization,
  recoverVaultWithKey,
  removeAttachment,
  removeIdentity,
  removePasskey,
  removePaymentCard,
  removeSecureNote,
  revokeRecoveryKey,
  setVaultPath,
  updateIdentity,
  updatePaymentCard,
  updateSecureNote,
  type CustomField,
  type Organization,
} from '../services/vault'

const MIME_BY_EXT: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.txt': 'text/plain',
  '.md': 'text/markdown',
  '.json': 'application/json',
  '.pem': 'application/x-pem-file',
  '.key': 'application/x-pem-file',
  '.pub': 'text/plain',
  '.crt': 'application/x-x509-ca-cert',
  '.cer': 'application/x-x509-ca-cert',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.zip': 'application/zip',
}

export function registerRichItemsHandlers(store: Store<SerenityStore>) {
  const broadcast = (channel: string, payload: unknown) => {
    for (const win of BrowserWindow.getAllWindows()) {
      win.webContents.send(channel, payload)
    }
  }

  ipcMain.handle('vault-entry-extras', async (_event, id: unknown) => {
    const pw = getMasterPassword()
    const gen = sessionGeneration()
    if (!pw || typeof id !== 'string' || !id.trim()) return null
    try {
      const entry = await getEntryById(id, pw)
      if (gen !== sessionGeneration() || !entry) return null
      return {
        urls: entry.urls,
        matchRule: entry.matchRule,
        notes: entry.notes,
        fields: entry.fields,
      }
    } catch {
      return null
    }
  })

  // ---- Secure Notes ----
  ipcMain.on('notes-list', async (event) => {
    const pw = getMasterPassword()
    const gen = sessionGeneration()
    if (!pw) return
    try {
      const list = await listSecureNotes(pw)
      if (gen === sessionGeneration()) event.reply('notes-list-result', list)
    } catch { /* ignore */ }
  })

  ipcMain.on('note-get', async (event, id: unknown) => {
    const pw = getMasterPassword()
    const gen = sessionGeneration()
    if (!pw || typeof id !== 'string') return
    try {
      const note = await getSecureNoteById(id, pw)
      if (gen === sessionGeneration() && note) event.reply('note-detail-result', note)
    } catch { /* ignore */ }
  })

  ipcMain.on('note-save', async (event, payload: unknown) => {
    const pw = getMasterPassword()
    const gen = sessionGeneration()
    if (!pw || !payload || typeof payload !== 'object') return
    const data = payload as Organization & { id?: unknown; title?: unknown; content?: unknown; fields?: CustomField[] }
    try {
      const isEdit = typeof data.id === 'string' && Boolean(data.id.trim())
      const id = isEdit
        ? await updateSecureNote(data.id as string, {
            ...organization(data),
            title: String(data.title || ''),
            content: String(data.content || ''),
            fields: Array.isArray(data.fields) ? data.fields : [],
          }, pw)
        : await addSecureNote({
            ...organization(data),
            title: String(data.title || ''),
            content: String(data.content || ''),
            fields: Array.isArray(data.fields) ? data.fields : [],
          }, pw)
      if (gen === sessionGeneration()) {
        broadcast('notes-list-result', await listSecureNotes(pw))
        event.reply('note-save-result', { id, mode: isEdit ? 'edit' : 'add' })
      }
      await notifySyncVaultUpdated()
    } catch (error) {
      if (gen === sessionGeneration()) {
        event.reply('note-save-error', error instanceof Error ? error.message : 'Enregistrement impossible.')
      }
    }
  })

  ipcMain.on('note-remove', async (event, id: unknown) => {
    const pw = getMasterPassword()
    const gen = sessionGeneration()
    if (!pw || typeof id !== 'string') return
    try {
      await removeSecureNote(id, pw)
      if (gen === sessionGeneration()) {
        broadcast('notes-list-result', await listSecureNotes(pw))
        event.reply('note-remove-result', id)
      }
      await notifySyncVaultUpdated()
    } catch { /* ignore */ }
  })

  // ---- Payment Cards ----
  ipcMain.on('cards-list', async (event) => {
    const pw = getMasterPassword()
    const gen = sessionGeneration()
    if (!pw) return
    try {
      const list = await listPaymentCards(pw)
      if (gen === sessionGeneration()) event.reply('cards-list-result', list)
    } catch { /* ignore */ }
  })

  ipcMain.on('card-get', async (event, id: unknown) => {
    const pw = getMasterPassword()
    const gen = sessionGeneration()
    if (!pw || typeof id !== 'string') return
    try {
      const card = await getPaymentCardById(id, pw)
      if (gen === sessionGeneration() && card) event.reply('card-detail-result', card)
    } catch { /* ignore */ }
  })

  ipcMain.on('card-save', async (event, payload: unknown) => {
    const pw = getMasterPassword()
    const gen = sessionGeneration()
    if (!pw || !payload || typeof payload !== 'object') return
    const data = payload as Record<string, unknown>
    try {
      const isEdit = typeof data.id === 'string' && Boolean(data.id.trim())
      const cardInput = {
        ...organization(data),
        label: String(data.label || ''),
        holder: typeof data.holder === 'string' ? data.holder : undefined,
        number: String(data.number || ''),
        expMonth: typeof data.expMonth === 'string' ? data.expMonth : undefined,
        expYear: typeof data.expYear === 'string' ? data.expYear : undefined,
        cvv: typeof data.cvv === 'string' ? data.cvv : undefined,
        notes: typeof data.notes === 'string' ? data.notes : undefined,
      }
      const id = isEdit
        ? await updatePaymentCard(data.id as string, cardInput, pw)
        : await addPaymentCard(cardInput, pw)
      if (gen === sessionGeneration()) {
        broadcast('cards-list-result', await listPaymentCards(pw))
        event.reply('card-save-result', { id, mode: isEdit ? 'edit' : 'add' })
      }
      await notifySyncVaultUpdated()
    } catch (error) {
      if (gen === sessionGeneration()) {
        event.reply('card-save-error', error instanceof Error ? error.message : 'Enregistrement impossible.')
      }
    }
  })

  ipcMain.on('card-remove', async (event, id: unknown) => {
    const pw = getMasterPassword()
    const gen = sessionGeneration()
    if (!pw || typeof id !== 'string') return
    try {
      await removePaymentCard(id, pw)
      if (gen === sessionGeneration()) {
        broadcast('cards-list-result', await listPaymentCards(pw))
        event.reply('card-remove-result', id)
      }
      await notifySyncVaultUpdated()
    } catch { /* ignore */ }
  })

  // ---- Identities ----
  ipcMain.on('identities-list', async (event) => {
    const pw = getMasterPassword()
    const gen = sessionGeneration()
    if (!pw) return
    try {
      const list = await listIdentities(pw)
      if (gen === sessionGeneration()) event.reply('identities-list-result', list)
    } catch { /* ignore */ }
  })

  ipcMain.on('identity-get', async (event, id: unknown) => {
    const pw = getMasterPassword()
    const gen = sessionGeneration()
    if (!pw || typeof id !== 'string') return
    try {
      const identity = await getIdentityById(id, pw)
      if (gen === sessionGeneration() && identity) event.reply('identity-detail-result', identity)
    } catch { /* ignore */ }
  })

  ipcMain.on('identity-save', async (event, payload: unknown) => {
    const pw = getMasterPassword()
    const gen = sessionGeneration()
    if (!pw || !payload || typeof payload !== 'object') return
    const data = payload as Record<string, unknown>
    try {
      const isEdit = typeof data.id === 'string' && Boolean(data.id.trim())
      const str = (k: string) => (typeof data[k] === 'string' ? (data[k] as string) : undefined)
      const input = {
        ...organization(data),
        label: String(data.label || ''),
        firstName: str('firstName'),
        lastName: str('lastName'),
        email: str('email'),
        phone: str('phone'),
        address: str('address'),
        city: str('city'),
        postalCode: str('postalCode'),
        country: str('country'),
        company: str('company'),
        idNumber: str('idNumber'),
        notes: str('notes'),
      }
      const id = isEdit
        ? await updateIdentity(data.id as string, input, pw)
        : await addIdentity(input, pw)
      if (gen === sessionGeneration()) {
        broadcast('identities-list-result', await listIdentities(pw))
        event.reply('identity-save-result', { id, mode: isEdit ? 'edit' : 'add' })
      }
      await notifySyncVaultUpdated()
    } catch (error) {
      if (gen === sessionGeneration()) {
        event.reply('identity-save-error', error instanceof Error ? error.message : 'Enregistrement impossible.')
      }
    }
  })

  ipcMain.on('identity-remove', async (event, id: unknown) => {
    const pw = getMasterPassword()
    const gen = sessionGeneration()
    if (!pw || typeof id !== 'string') return
    try {
      await removeIdentity(id, pw)
      if (gen === sessionGeneration()) {
        broadcast('identities-list-result', await listIdentities(pw))
        event.reply('identity-remove-result', id)
      }
      await notifySyncVaultUpdated()
    } catch { /* ignore */ }
  })

  // ---- Encrypted Attachments ----
  ipcMain.on('attachments-list', async (event) => {
    const pw = getMasterPassword()
    const gen = sessionGeneration()
    if (!pw) return
    try {
      const list = await listAttachments(pw)
      if (gen === sessionGeneration()) event.reply('attachments-list-result', list)
    } catch { /* ignore */ }
  })

  ipcMain.on('attachment-add', async (event, payload: unknown) => {
    const pw = getMasterPassword()
    const gen = sessionGeneration()
    if (!pw) return
    const win = BrowserWindow.getFocusedWindow()
    const choice = await dialog.showOpenDialog(win!, {
      title: 'Ajouter une pièce jointe chiffrée (2 Mo max)',
      properties: ['openFile'],
    })
    if (choice.canceled || !choice.filePaths[0]) return
    if (gen !== sessionGeneration()) return
    try {
      const filePath = choice.filePaths[0]
      const stat = await fs.stat(filePath)
      if (stat.size > 2 * 1024 * 1024) {
        event.reply('attachment-error', 'Fichier trop volumineux (maximum 2 Mo).')
        return
      }
      const buffer = await fs.readFile(filePath)
      const ext = path.extname(filePath).toLowerCase()
      const id = await addAttachment({
        ...organization((payload && typeof payload === 'object' ? payload : {}) as Record<string, unknown>),
        name: path.basename(filePath),
        mimeType: MIME_BY_EXT[ext] || 'application/octet-stream',
        buffer,
      }, pw)
      if (gen === sessionGeneration()) {
        broadcast('attachments-list-result', await listAttachments(pw))
        event.reply('attachment-add-result', id)
      }
      await notifySyncVaultUpdated()
    } catch (error) {
      if (gen === sessionGeneration()) {
        event.reply('attachment-error', error instanceof Error ? error.message : 'Ajout impossible.')
      }
    }
  })

  ipcMain.on('attachment-export', async (event, id: unknown) => {
    const pw = getMasterPassword()
    const gen = sessionGeneration()
    if (!pw || typeof id !== 'string') return
    try {
      const item = await getAttachmentById(id, pw)
      if (gen !== sessionGeneration() || !item) return
      const win = BrowserWindow.getFocusedWindow()
      const choice = await dialog.showSaveDialog(win!, {
        title: 'Exporter la pièce jointe déchiffrée',
        defaultPath: item.name,
      })
      if (choice.canceled || !choice.filePath) return
      if (gen !== sessionGeneration()) return
      await fs.writeFile(choice.filePath, Buffer.from(item.data_b64, 'base64'))
      event.reply('attachment-export-result', item.name)
    } catch (error) {
      if (gen === sessionGeneration()) {
        event.reply('attachment-error', error instanceof Error ? error.message : 'Export impossible.')
      }
    }
  })

  ipcMain.on('attachment-remove', async (event, id: unknown) => {
    const pw = getMasterPassword()
    const gen = sessionGeneration()
    if (!pw || typeof id !== 'string') return
    try {
      await removeAttachment(id, pw)
      if (gen === sessionGeneration()) {
        broadcast('attachments-list-result', await listAttachments(pw))
        event.reply('attachment-remove-result', id)
      }
      await notifySyncVaultUpdated()
    } catch { /* ignore */ }
  })

  // ---- Passkeys (WebAuthn / FIDO2) ----
  ipcMain.on('passkeys-list', async (event) => {
    const pw = getMasterPassword()
    const gen = sessionGeneration()
    if (!pw) return
    try {
      const list = await listPasskeys(pw)
      if (gen === sessionGeneration()) event.reply('passkeys-list-result', list)
    } catch { /* ignore */ }
  })

  ipcMain.on('passkey-remove', async (event, id: unknown) => {
    const pw = getMasterPassword()
    const gen = sessionGeneration()
    if (!pw || typeof id !== 'string') return
    try {
      await removePasskey(id, pw)
      if (gen === sessionGeneration()) {
        broadcast('passkeys-list-result', await listPasskeys(pw))
        event.reply('passkey-remove-result', id)
      }
      await notifySyncVaultUpdated()
    } catch { /* ignore */ }
  })

  // ---- Recovery Key ----
  ipcMain.on('recovery-status', async (event) => {
    const vaultPath = getVaultPath()
    if (!vaultPath) {
      event.reply('recovery-state', { hasRecovery: false })
      return
    }
    try {
      const status = await getVaultStatus(vaultPath)
      event.reply('recovery-state', { hasRecovery: Boolean(status.hasRecovery) })
    } catch {
      event.reply('recovery-state', { hasRecovery: false })
    }
  })

  ipcMain.on('recovery-generate', async (event) => {
    const pw = getMasterPassword()
    const gen = sessionGeneration()
    if (!pw) {
      event.reply('recovery-error', 'Coffre verrouillé.')
      return
    }
    try {
      const key = await generateRecoveryKey(pw)
      if (gen !== sessionGeneration()) return
      event.reply('recovery-generated', { key })
      broadcast('recovery-state', { hasRecovery: true })
      await notifySyncVaultUpdated()
    } catch (error) {
      if (gen === sessionGeneration()) {
        event.reply('recovery-error', error instanceof Error ? error.message : 'Génération impossible.')
      }
    }
  })

  ipcMain.on('recovery-revoke', async (event) => {
    const pw = getMasterPassword()
    const gen = sessionGeneration()
    if (!pw) return
    try {
      await revokeRecoveryKey(pw)
      if (gen !== sessionGeneration()) return
      broadcast('recovery-state', { hasRecovery: false })
      event.reply('recovery-revoked', null)
      await notifySyncVaultUpdated()
    } catch (error) {
      if (gen === sessionGeneration()) {
        event.reply('recovery-error', error instanceof Error ? error.message : 'Révocation impossible.')
      }
    }
  })

  ipcMain.on('recovery-recover', async (event, payload: unknown) => {
    const data = payload as { filePath?: unknown; recoveryKey?: unknown; newPassword?: unknown }
    const filePath = typeof data?.filePath === 'string' && data.filePath.trim() ? data.filePath.trim() : getVaultPath()
    const recoveryKey = typeof data?.recoveryKey === 'string' ? data.recoveryKey.trim() : ''
    const newPassword = typeof data?.newPassword === 'string' ? data.newPassword : ''
    if (!filePath) {
      event.reply('recovery-error', 'Aucun coffre sélectionné.')
      return
    }
    const gen = sessionGeneration()
    try {
      setVaultPath(filePath)
      await recoverVaultWithKey(recoveryKey, newPassword, filePath)
      if (gen !== sessionGeneration()) return
      const hello = store.get('hello')
      if (hello && hello.path === filePath) store.delete('hello')
      setMasterPassword(newPassword)
      broadcast('recovery-state', { hasRecovery: false })
      event.reply('recovery-recover-result', { ok: true })
      event.reply('master-password-verified', { initialized: false })
      await notifySyncVaultUpdated()
    } catch (error) {
      if (gen === sessionGeneration()) {
        event.reply('recovery-error', error instanceof Error ? error.message : 'Récupération impossible.')
      }
    }
  })
}
