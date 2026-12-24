import { BrowserWindow, ipcMain } from 'electron'
import { sessionGeneration } from '../services/autoLock'
import { getMasterPassword } from '../services/session'
import { notifySyncVaultUpdated } from '../services/sync'
import { extractOtpAuthMeta, formatTotpInput, parseTotp } from '../services/totp'
import {
  addStandaloneTotp,
  getStandaloneTotpById,
  listStandaloneTotps,
  removeStandaloneTotp,
  updateStandaloneTotp,
} from '../services/vault'

export function registerTotpHandlers() {
  const broadcastList = async (password: string | Buffer, generation: number) => {
    const list = await listStandaloneTotps(password)
    if (generation !== sessionGeneration()) return
    for (const win of BrowserWindow.getAllWindows()) {
      win.webContents.send('totp-list-result', list)
    }
  }

  ipcMain.on('totp-list', async (event) => {
    const password = getMasterPassword()
    const generation = sessionGeneration()
    if (!password) {
      event.reply('totp-list-error', 'Coffre verrouillé.')
      return
    }
    try {
      const list = await listStandaloneTotps(password)
      if (generation !== sessionGeneration()) return
      event.reply('totp-list-result', list)
    } catch (error) {
      if (generation !== sessionGeneration()) return
      event.reply('totp-list-error', error instanceof Error ? error.message : 'Chargement impossible.')
    }
  })

  ipcMain.on('totp-get', async (event, id: unknown) => {
    const password = getMasterPassword()
    const generation = sessionGeneration()
    if (!password || typeof id !== 'string' || !id.trim()) return
    try {
      const entry = await getStandaloneTotpById(id, password)
      if (generation !== sessionGeneration()) return
      if (!entry) {
        event.reply('totp-entry-error', 'Code 2FA introuvable.')
        return
      }
      event.reply('totp-entry-result', {
        id: entry.id,
        issuer: entry.issuer,
        account: entry.account || '',
        url: entry.url || '',
        totp: formatTotpInput(entry.totp) || '',
      })
    } catch (error) {
      if (generation !== sessionGeneration()) return
      event.reply('totp-entry-error', error instanceof Error ? error.message : 'Chargement impossible.')
    }
  })

  ipcMain.on('totp-add', async (event, payload: unknown) => {
    const password = getMasterPassword()
    const generation = sessionGeneration()
    if (!password) {
      event.reply('totp-save-error', 'Coffre verrouillé.')
      return
    }
    if (!payload || typeof payload !== 'object') {
      event.reply('totp-save-error', 'Données invalides.')
      return
    }
    const data = payload as { issuer?: unknown; account?: unknown; url?: unknown; totp?: unknown }
    const rawTotp = typeof data.totp === 'string' ? data.totp.trim() : ''
    if (!rawTotp) {
      event.reply('totp-save-error', 'Clé secrète TOTP requise.')
      return
    }
    try {
      const parsed = parseTotp(rawTotp)
      const meta = extractOtpAuthMeta(rawTotp)
      const issuer = (typeof data.issuer === 'string' && data.issuer.trim()) || meta.issuer || ''
      if (!issuer) {
        event.reply('totp-save-error', 'Nom du service requis.')
        return
      }
      const account = (typeof data.account === 'string' && data.account.trim()) || meta.account || undefined
      const url = typeof data.url === 'string' && data.url.trim() ? data.url.trim() : undefined
      const id = await addStandaloneTotp({ issuer, account, url, totp: parsed }, password)
      if (generation === sessionGeneration()) {
        await broadcastList(password, generation)
        event.reply('totp-save-result', { id, mode: 'add' })
      }
      await notifySyncVaultUpdated()
    } catch (error) {
      if (generation !== sessionGeneration()) return
      event.reply('totp-save-error', error instanceof Error ? error.message : 'Ajout impossible.')
    }
  })

  ipcMain.on('totp-update', async (event, payload: unknown) => {
    const password = getMasterPassword()
    const generation = sessionGeneration()
    if (!password) {
      event.reply('totp-save-error', 'Coffre verrouillé.')
      return
    }
    if (!payload || typeof payload !== 'object') {
      event.reply('totp-save-error', 'Données invalides.')
      return
    }
    const data = payload as { id?: unknown; issuer?: unknown; account?: unknown; url?: unknown; totp?: unknown }
    if (typeof data.id !== 'string' || !data.id.trim()) {
      event.reply('totp-save-error', 'Identifiant requis.')
      return
    }
    const issuer = typeof data.issuer === 'string' ? data.issuer.trim() : ''
    if (!issuer) {
      event.reply('totp-save-error', 'Nom du service requis.')
      return
    }
    try {
      const rawTotp = typeof data.totp === 'string' ? data.totp.trim() : ''
      const parsed = rawTotp ? parseTotp(rawTotp) : undefined
      const account = typeof data.account === 'string' && data.account.trim() ? data.account.trim() : undefined
      const url = typeof data.url === 'string' && data.url.trim() ? data.url.trim() : undefined
      await updateStandaloneTotp(data.id.trim(), { issuer, account, url, totp: parsed }, password)
      if (generation === sessionGeneration()) {
        await broadcastList(password, generation)
        event.reply('totp-save-result', { id: data.id.trim(), mode: 'edit' })
      }
      await notifySyncVaultUpdated()
    } catch (error) {
      if (generation !== sessionGeneration()) return
      event.reply('totp-save-error', error instanceof Error ? error.message : 'Mise à jour impossible.')
    }
  })

  ipcMain.on('totp-remove', async (event, id: unknown) => {
    const password = getMasterPassword()
    const generation = sessionGeneration()
    if (!password || typeof id !== 'string' || !id.trim()) return
    try {
      await removeStandaloneTotp(id.trim(), password)
      if (generation === sessionGeneration()) {
        await broadcastList(password, generation)
        event.reply('totp-remove-result', id.trim())
      }
      await notifySyncVaultUpdated()
    } catch (error) {
      if (generation !== sessionGeneration()) return
      event.reply('totp-list-error', error instanceof Error ? error.message : 'Suppression impossible.')
    }
  })
}
