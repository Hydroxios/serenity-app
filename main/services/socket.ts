import crypto from 'crypto'
import { pairingRegistry } from './pairing'
import { sessionGeneration } from './autoLock'
import { WebSocket, WebSocketServer } from 'ws'
import {
  addPasskeyRecord,
  clearVaultCryptoCache,
  findPasskeysForRp,
  getAllStandaloneTotpConfigs,
  getEntriesForUrl,
  getEntryById,
  getIdentityById,
  getPaymentCardById,
  getTotpConfigForEntry,
  getVaultPath,
  isEntryAuthorizedForUrl,
  listIdentities,
  listPaymentCards,
  listVaultUrls,
  recordPasskeyUse,
  removePasswordForUrl,
  savePasswordForUrl,
  updateEntryById,
  verifyOrInitializeMasterPassword,
} from './vault'
import { generateTotp } from './totp'
import { createPasskeyCredential, isValidRpIdForOrigin, signPasskeyAssertion } from './passkey'
import { notifySyncVaultUpdated } from './sync'
import {
  VaultUpsertPayload,
  VaultRemovePayload,
  VaultListPayload,
  VaultTotpPayload,
  VaultUpdatePayload,
  VaultPasskeyListPayload,
  VaultPasskeyCreatePayload,
  VaultPasskeyGetPayload,
  VaultSearchPayload,
  VaultByIdPayload,
  SocketRequest,
} from '../types'

const SOCKET_HOST = '127.0.0.1'
const SOCKET_PORT = 54545

let server: WebSocketServer | null = null
const clients = new Map<WebSocket, string>()
export function disconnectDevice(id: string) {
  for (const [client, device] of Array.from(clients)) {
    if (device === id) {
      clients.delete(client)
      client.close(4003, 'Access revoked')
    }
  }
}

let masterPassword: string | Buffer | null = null
let masterExpiresAt: number | null = null
let upsertHandler: ((url: string) => void) | null = null
let passkeyChangeHandler: (() => void) | null = null
let faviconHandler: ((url: string) => Promise<string | null>) | null = null
let clipboardHandler: ((text: string) => number) | null = null

const broadcastEvent = (event: string, data?: unknown) => {
  if (!server) return
  const payload = JSON.stringify({ event, data })
  for (const client of Array.from(clients.keys())) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(payload)
    }
  }
}

const sendResponse = (socket: WebSocket, id: string | null, ok: boolean, data?: unknown, error?: string) => {
  const payload = JSON.stringify({
    id,
    ok,
    data,
    error,
  })
  if (socket.readyState === WebSocket.OPEN) socket.send(payload)
}

const handleUpsert = async (payload: VaultUpsertPayload) => {
  if (!isMasterValid()) {
    throw new Error('Vault locked.')
  }
  const vaultPath = getVaultPath()
  if (!vaultPath) {
    throw new Error('Vault path not set.')
  }
  const url = payload?.entry?.url?.trim()
  const password = payload?.entry?.password
  const username = payload?.entry?.username
  if (!url || !password) {
    throw new Error('Invalid vault entry payload.')
  }
  await savePasswordForUrl(url, password, masterPassword!, vaultPath, username)
  if (upsertHandler) {
    upsertHandler(url)
  }
  broadcastEvent('vault.entries-updated', { url })
  await notifySyncVaultUpdated()
  return { saved: true }
}

const handleRemove = async (payload: VaultRemovePayload) => {
  if (!isMasterValid()) {
    throw new Error('Vault locked.')
  }
  const vaultPath = getVaultPath()
  if (!vaultPath) {
    throw new Error('Vault path not set.')
  }
  const url = payload?.url?.trim()
  if (!url) {
    throw new Error('Invalid url.')
  }
  await removePasswordForUrl(url, masterPassword!, vaultPath)
  if (upsertHandler) {
    upsertHandler(url)
  }
  broadcastEvent('vault.entries-updated', { url })
  await notifySyncVaultUpdated()
  return { removed: true }
}

const handleUnlock = async (payload: { password?: string }) => {
  const password = payload?.password
  if (typeof password !== 'string' || !password) {
    throw new Error('Master password required.')
  }
  const vaultPath = getVaultPath()
  if (!vaultPath) {
    throw new Error('Vault path not set.')
  }
  const generation = sessionGeneration()
  await verifyOrInitializeMasterPassword(password, vaultPath)
  if (generation !== sessionGeneration()) throw new Error('Vault locked.')
  if (isMasterValid() && !masterExpiresAt) return { unlocked: true, expiresAt: null }
  setSocketMasterPassword(password, 5 * 60 * 1000)
  return { unlocked: true, expiresAt: masterExpiresAt }
}

const handleList = async (payload: VaultListPayload) => {
  if (!isMasterValid()) {
    throw new Error('Vault locked.')
  }
  const vaultPath = getVaultPath()
  if (!vaultPath) {
    throw new Error('Vault path not set.')
  }
  const url = payload?.url?.trim()
  if (!url) {
    throw new Error('Invalid url.')
  }
  const generation = sessionGeneration()
  const entries = await getEntriesForUrl(url, masterPassword!, vaultPath)
  if (generation !== sessionGeneration() || !isMasterValid()) throw new Error('Vault locked.')
  return entries.map((entry) => ({
    id: entry.id,
    username: entry.username,
    password: entry.password,
    ...(entry.hasTotp ? { hasTotp: true } : {}),
  }))
}

const handleTotp = async (payload: VaultTotpPayload) => {
  if (!isMasterValid()) {
    throw new Error('Vault locked.')
  }
  const vaultPath = getVaultPath()
  if (!vaultPath) {
    throw new Error('Vault path not set.')
  }
  const id = payload?.id?.trim()
  const url = payload?.url?.trim()
  if (!id || !url) {
    throw new Error('Invalid totp request.')
  }
  const generation = sessionGeneration()
  const [result, authorized] = await Promise.all([
    getTotpConfigForEntry(id, masterPassword!, vaultPath),
    isEntryAuthorizedForUrl(id, url, masterPassword!, vaultPath),
  ])
  if (generation !== sessionGeneration() || !isMasterValid()) throw new Error('Vault locked.')
  if (!result || !authorized) {
    throw new Error('Aucun code 2FA pour ce compte.')
  }
  return generateTotp(result.totp)
}

const handleUpdate = async (payload: VaultUpdatePayload) => {
  if (!isMasterValid()) {
    throw new Error('Vault locked.')
  }
  const vaultPath = getVaultPath()
  if (!vaultPath) {
    throw new Error('Vault path not set.')
  }
  const id = payload?.id?.trim()
  const url = payload?.url?.trim()
  const password = payload?.password
  if (!id || !url || typeof password !== 'string' || !password) {
    throw new Error('Invalid vault update payload.')
  }
  const generation = sessionGeneration()
  const [existing, authorized] = await Promise.all([
    getEntryById(id, masterPassword!, vaultPath),
    isEntryAuthorizedForUrl(id, url, masterPassword!, vaultPath),
  ])
  if (generation !== sessionGeneration() || !isMasterValid()) throw new Error('Vault locked.')
  if (!existing || !authorized) {
    throw new Error('Entry not found.')
  }
  const nextUsername = typeof payload.username === 'string'
    ? (payload.username.trim() || undefined)
    : existing.username
  await updateEntryById(id, { url: existing.url, username: nextUsername, password }, masterPassword!, vaultPath)
  if (upsertHandler) {
    upsertHandler(existing.url)
  }
  broadcastEvent('vault.entries-updated', { url })
  if (existing.url !== url) broadcastEvent('vault.entries-updated', { url: existing.url })
  await notifySyncVaultUpdated()
  return { updated: true }
}

const resolveRpId = (origin: string, rawRpId?: string) => {
  const parsed = new URL(origin)
  const rpId = (typeof rawRpId === 'string' && rawRpId.trim() ? rawRpId : parsed.hostname).trim().toLowerCase()
  if (!isValidRpIdForOrigin(rpId, origin)) {
    throw new Error('Origine ou RP ID non autorisé.')
  }
  return rpId
}

const handlePasskeyList = async (payload: VaultPasskeyListPayload) => {
  if (!isMasterValid()) throw new Error('Vault locked.')
  const vaultPath = getVaultPath()
  if (!vaultPath) throw new Error('Vault path not set.')
  const origin = payload?.origin?.trim()
  if (!origin) throw new Error('Origine requise.')
  const rpId = resolveRpId(origin, payload?.rpId)
  const generation = sessionGeneration()
  const allowIds = Array.isArray(payload?.allowCredentialIds)
    ? payload.allowCredentialIds.filter((id): id is string => typeof id === 'string' && Boolean(id))
    : undefined
  const matches = await findPasskeysForRp(rpId, allowIds, masterPassword!, vaultPath)
  if (generation !== sessionGeneration() || !isMasterValid()) throw new Error('Vault locked.')
  return matches.map(({ id, rpId: rp, rpName, userName, userDisplayName, lastUsedAt }) => ({
    id,
    rpId: rp,
    rpName: rpName || rp,
    userName,
    userDisplayName,
    lastUsedAt,
  }))
}

const handlePasskeyCreate = async (payload: VaultPasskeyCreatePayload) => {
  if (!isMasterValid()) throw new Error('Vault locked.')
  const vaultPath = getVaultPath()
  if (!vaultPath) throw new Error('Vault path not set.')
  const origin = payload?.origin?.trim()
  const challenge = payload?.challenge?.trim()
  const userId = payload?.userId?.trim()
  const userName = payload?.userName?.trim()
  if (!origin || !challenge || !userId || !userName) {
    throw new Error('Paramètres WebAuthn incomplets.')
  }
  if (Array.isArray(payload?.pubKeyCredParams) && payload.pubKeyCredParams.length > 0) {
    const supportsEs256 = payload.pubKeyCredParams.some((p) => p?.alg === -7)
    if (!supportsEs256) {
      return { fallback: true }
    }
  }
  const rpId = resolveRpId(origin, payload?.rpId)
  const generation = sessionGeneration()
  const excludeIds = Array.isArray(payload?.excludeCredentialIds)
    ? payload.excludeCredentialIds.filter((id): id is string => typeof id === 'string' && Boolean(id))
    : []
  if (excludeIds.length > 0) {
    const existing = await findPasskeysForRp(rpId, excludeIds, masterPassword!, vaultPath)
    if (generation !== sessionGeneration() || !isMasterValid()) throw new Error('Vault locked.')
    if (existing.length > 0) {
      return { excluded: true }
    }
  }

  const { record, credential } = createPasskeyCredential({
    origin,
    rpId,
    rpName: payload?.rpName,
    challenge_b64: challenge,
    userId_b64: userId,
    userName,
    userDisplayName: payload?.userDisplayName,
  })
  await addPasskeyRecord(record, masterPassword!, vaultPath)
  if (passkeyChangeHandler) passkeyChangeHandler()
  await notifySyncVaultUpdated()
  return { credential }
}

const handlePasskeyGet = async (payload: VaultPasskeyGetPayload) => {
  if (!isMasterValid()) throw new Error('Vault locked.')
  const vaultPath = getVaultPath()
  if (!vaultPath) throw new Error('Vault path not set.')
  const origin = payload?.origin?.trim()
  const challenge = payload?.challenge?.trim()
  if (!origin || !challenge) throw new Error('Paramètres WebAuthn incomplets.')
  const rpId = resolveRpId(origin, payload?.rpId)
  const generation = sessionGeneration()
  const allowIds = Array.isArray(payload?.allowCredentialIds)
    ? payload.allowCredentialIds.filter((id): id is string => typeof id === 'string' && Boolean(id))
    : undefined
  const matches = await findPasskeysForRp(rpId, allowIds, masterPassword!, vaultPath)
  if (generation !== sessionGeneration() || !isMasterValid()) throw new Error('Vault locked.')
  if (matches.length === 0) {
    return { found: false }
  }
  const requestedId = typeof payload?.credentialId === 'string' ? payload.credentialId.trim() : ''
  const selected = requestedId
    ? matches.find((item) => item.id === requestedId)
    : matches.slice().sort((a, b) => (b.lastUsedAt || b.createdAt) - (a.lastUsedAt || a.createdAt))[0]
  if (!selected) {
    return { found: false }
  }
  const { nextSignCount, assertion } = signPasskeyAssertion(selected, {
    origin,
    rpId,
    challenge_b64: challenge,
  })
  await recordPasskeyUse(selected.id, nextSignCount, masterPassword!, vaultPath)
  if (passkeyChangeHandler) passkeyChangeHandler()
  await notifySyncVaultUpdated()
  return { found: true, assertion }
}

const handleSearch = async (payload: VaultSearchPayload) => {
  if (!isMasterValid()) throw new Error('Vault locked.')
  const vaultPath = getVaultPath()
  if (!vaultPath) throw new Error('Vault path not set.')
  const generation = sessionGeneration()
  const all = await listVaultUrls(masterPassword!, vaultPath)
  if (generation !== sessionGeneration() || !isMasterValid()) throw new Error('Vault locked.')
  const q = typeof payload?.query === 'string' ? payload.query.trim().toLowerCase() : ''
  return all
    .filter((item) => !item.deletedAt)
    .filter((item) => {
      if (!q) return true
      return [item.url, ...(item.urls ?? []), item.username, item.folder, ...(item.tags ?? [])]
        .some((f) => typeof f === 'string' && f.toLowerCase().includes(q))
    })
    .map((item) => ({
      id: item.id,
      url: item.url,
      ...(item.urls?.length ? { urls: item.urls } : {}),
      username: item.username,
      favorite: Boolean(item.favorite),
      hasTotp: Boolean(item.hasTotp),
    }))
}

const handleGetEntry = async (payload: VaultByIdPayload) => {
  if (!isMasterValid()) throw new Error('Vault locked.')
  const vaultPath = getVaultPath()
  if (!vaultPath) throw new Error('Vault path not set.')
  const id = payload?.id?.trim()
  if (!id) throw new Error('Invalid entry id.')
  const generation = sessionGeneration()
  const entry = await getEntryById(id, masterPassword!, vaultPath)
  if (generation !== sessionGeneration() || !isMasterValid()) throw new Error('Vault locked.')
  if (!entry) throw new Error('Entry not found.')
  return {
    id: entry.id,
    url: entry.url,
    username: entry.username,
    password: entry.password,
    hasTotp: Boolean(entry.totp),
  }
}

const handleTotpList = async () => {
  if (!isMasterValid()) throw new Error('Vault locked.')
  const vaultPath = getVaultPath()
  if (!vaultPath) throw new Error('Vault path not set.')
  const generation = sessionGeneration()
  const [standalone, entries] = await Promise.all([
    getAllStandaloneTotpConfigs(masterPassword!, vaultPath),
    listVaultUrls(masterPassword!, vaultPath),
  ])
  if (generation !== sessionGeneration() || !isMasterValid()) throw new Error('Vault locked.')
  const results: {
    id: string
    source: 'standalone' | 'entry'
    issuer: string
    account?: string
    url?: string
    code: string
    remaining: number
    period: number
  }[] = []
  for (const item of standalone) {
    try {
      const live = generateTotp(item.totp)
      results.push({
        id: item.id,
        source: 'standalone',
        issuer: item.issuer,
        account: item.account,
        url: item.url,
        code: live.code,
        remaining: live.remaining,
        period: live.period,
      })
    } catch { /* ignore malformed */ }
  }
  for (const entry of entries) {
    if (entry.deletedAt || !entry.hasTotp) continue
    try {
      const cfg = await getTotpConfigForEntry(entry.id, masterPassword!, vaultPath)
      if (!cfg) continue
      const live = generateTotp(cfg.totp)
      let host = entry.url
      try { host = new URL(entry.url).hostname.replace(/^www\./, '') } catch {}
      results.push({
        id: entry.id,
        source: 'entry',
        issuer: host,
        account: entry.username,
        url: entry.url,
        code: live.code,
        remaining: live.remaining,
        period: live.period,
      })
    } catch { /* ignore */ }
  }
  return results
}

const handleCardsList = async () => {
  if (!isMasterValid()) throw new Error('Vault locked.')
  const vaultPath = getVaultPath()
  if (!vaultPath) throw new Error('Vault path not set.')
  const generation = sessionGeneration()
  const cards = await listPaymentCards(masterPassword!, vaultPath)
  if (generation !== sessionGeneration() || !isMasterValid()) throw new Error('Vault locked.')
  return cards.map(({ id, label, holder, last4, brand, expMonth, expYear }) => ({
    id, label, holder, last4, brand, expMonth, expYear,
  }))
}

const handleCardGet = async (payload: VaultByIdPayload) => {
  if (!isMasterValid()) throw new Error('Vault locked.')
  const vaultPath = getVaultPath()
  if (!vaultPath) throw new Error('Vault path not set.')
  const id = payload?.id?.trim()
  if (!id) throw new Error('Invalid card id.')
  const generation = sessionGeneration()
  const card = await getPaymentCardById(id, masterPassword!, vaultPath)
  if (generation !== sessionGeneration() || !isMasterValid()) throw new Error('Vault locked.')
  if (!card) throw new Error('Card not found.')
  return {
    id: card.id,
    label: card.label,
    holder: card.holder,
    number: card.number,
    expMonth: card.expMonth,
    expYear: card.expYear,
    cvv: card.cvv,
    brand: card.brand,
  }
}

const handleIdentitiesList = async () => {
  if (!isMasterValid()) throw new Error('Vault locked.')
  const vaultPath = getVaultPath()
  if (!vaultPath) throw new Error('Vault path not set.')
  const generation = sessionGeneration()
  const items = await listIdentities(masterPassword!, vaultPath)
  if (generation !== sessionGeneration() || !isMasterValid()) throw new Error('Vault locked.')
  return items.map(({ id, label, firstName, lastName, email, phone, company }) => ({
    id, label, firstName, lastName, email, phone, company,
  }))
}

const handleIdentityGet = async (payload: VaultByIdPayload) => {
  if (!isMasterValid()) throw new Error('Vault locked.')
  const vaultPath = getVaultPath()
  if (!vaultPath) throw new Error('Vault path not set.')
  const id = payload?.id?.trim()
  if (!id) throw new Error('Invalid identity id.')
  const generation = sessionGeneration()
  const item = await getIdentityById(id, masterPassword!, vaultPath)
  if (generation !== sessionGeneration() || !isMasterValid()) throw new Error('Vault locked.')
  if (!item) throw new Error('Identity not found.')
  return {
    id: item.id,
    label: item.label,
    firstName: item.firstName,
    lastName: item.lastName,
    email: item.email,
    phone: item.phone,
    address: item.address,
    city: item.city,
    postalCode: item.postalCode,
    country: item.country,
    company: item.company,
  }
}

const handleFavicon = async (payload: { url?: string }) => {
  if (!isMasterValid()) throw new Error('Vault locked.')
  const url = typeof payload?.url === 'string' ? payload.url.trim() : ''
  if (!url || !faviconHandler) return { icon: null }
  const generation = sessionGeneration()
  const icon = await faviconHandler(url).catch(() => null)
  if (generation !== sessionGeneration() || !isMasterValid()) return { icon: null }
  return { icon }
}

const handleClipboardCopy = (payload: { text?: string }) => {
  if (!isMasterValid()) throw new Error('Vault locked.')
  const text = typeof payload?.text === 'string' ? payload.text : ''
  if (!text) throw new Error('Empty clipboard text.')
  if (!clipboardHandler) throw new Error('Clipboard unavailable.')
  const seconds = clipboardHandler(text)
  return { copied: true, seconds }
}

const handleRequest = async (request: SocketRequest) => {
  const action = request.action
  switch (action) {
    case 'vault.ping':
      return { ok: true, data: { reachable: true } }
    case 'vault.status':
      return { ok: true, data: { unlocked: isMasterValid() } }
    case 'vault.favicon':
      return { ok: true, data: await handleFavicon(request.payload as { url?: string }) }
    case 'vault.clipboard.copy':
      return { ok: true, data: handleClipboardCopy(request.payload as { text?: string }) }
    case 'vault.upsert':
      return { ok: true, data: await handleUpsert(request.payload as VaultUpsertPayload) }
    case 'vault.remove':
      return { ok: true, data: await handleRemove(request.payload as VaultRemovePayload) }
    case 'vault.unlock':
      return { ok: true, data: await handleUnlock(request.payload as { password?: string }) }
    case 'vault.list':
      return { ok: true, data: await handleList(request.payload as VaultListPayload) }
    case 'vault.search':
      return { ok: true, data: await handleSearch(request.payload as VaultSearchPayload) }
    case 'vault.get':
      return { ok: true, data: await handleGetEntry(request.payload as VaultByIdPayload) }
    case 'vault.totp':
      return { ok: true, data: await handleTotp(request.payload as VaultTotpPayload) }
    case 'vault.totp.list':
      return { ok: true, data: await handleTotpList() }
    case 'vault.cards.list':
      return { ok: true, data: await handleCardsList() }
    case 'vault.cards.get':
      return { ok: true, data: await handleCardGet(request.payload as VaultByIdPayload) }
    case 'vault.identities.list':
      return { ok: true, data: await handleIdentitiesList() }
    case 'vault.identities.get':
      return { ok: true, data: await handleIdentityGet(request.payload as VaultByIdPayload) }
    case 'vault.update':
      return { ok: true, data: await handleUpdate(request.payload as VaultUpdatePayload) }
    case 'vault.passkey.list':
      return { ok: true, data: await handlePasskeyList(request.payload as VaultPasskeyListPayload) }
    case 'vault.passkey.create':
      return { ok: true, data: await handlePasskeyCreate(request.payload as VaultPasskeyCreatePayload) }
    case 'vault.passkey.get':
      return { ok: true, data: await handlePasskeyGet(request.payload as VaultPasskeyGetPayload) }
    default:
      return { ok: false, error: 'Unknown action.' }
  }
}

export const startSocketServer = (registry: ReturnType<typeof pairingRegistry>, changed: () => void) => {
  if (server) {
    return
  }

  server = new WebSocketServer({ host: SOCKET_HOST, port: SOCKET_PORT, maxPayload: 65536 })

  server.on('connection', (socket, upgrade) => {
    const origin = upgrade.headers.origin || ''
    const isChromeExt = /^chrome-extension:\/\/[a-p]{32}$/.test(origin)
    const isFirefoxExt = /^moz-extension:\/\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(origin)
    if (!isChromeExt && !isFirefoxExt) {
      socket.close(4003)
      return
    }
    const challenge = crypto.randomBytes(32).toString('hex')
    const timeout = setTimeout(() => socket.close(4003), 10000)
    socket.on('error', () => socket.terminate())
    socket.on('close', () => {
      clearTimeout(timeout)
      clients.delete(socket)
    })
    socket.send(JSON.stringify({ challenge }))
    socket.on('message', async (data) => {
      let request: SocketRequest
      try {
        request = JSON.parse(data.toString())
      } catch (error) {
        sendResponse(socket, null, false, undefined, 'Invalid JSON.')
        return
      }

      const id = request?.id ?? null
      try {
        if (!clients.has(socket)) {
          const auth = request as { device?: string; nonce?: string; proof?: string }
          const signature = registry.authenticate(auth?.device || '', challenge, auth?.nonce || '', auth?.proof || '')
          if (!signature || !auth.device) {
            socket.close(4003, 'Pairing required')
            return
          }
          clearTimeout(timeout)
          clients.set(socket, signature.id)
          socket.send(JSON.stringify({ proof: signature.proof }))
          changed()
          return
        }
        const result = await handleRequest(request)
        if (!clients.has(socket)) return
        sendResponse(socket, id, result.ok, result.data, result.error)
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Socket handler error.'
        sendResponse(socket, id, false, undefined, message)
      }
    })
  })

  server.on('error', () => {})
}

export const stopSocketServer = async () => {
  if (!server) {
    return
  }
  await new Promise<void>((resolve) => {
    server?.close(() => resolve())
  })
  server = null
}

export const isMasterValid = () => {
  if (!masterPassword) return false
  if (masterExpiresAt && Date.now() >= masterExpiresAt) {
    setSocketMasterPassword(null)
    return false
  }
  return true
}

export const setSocketMasterPassword = (password: string | Buffer | null, ttlMs?: number | null) => {
  masterPassword = password
  if (password && ttlMs) {
    masterExpiresAt = Date.now() + ttlMs
  } else {
    masterExpiresAt = null
  }
  if (password) {
    broadcastEvent('vault.unlocked', { expiresAt: masterExpiresAt })
  } else {
    clearVaultCryptoCache()
    broadcastEvent('vault.locked', null)
  }
}

export const setSocketUpsertHandler = (handler: ((url: string) => void) | null) => {
  upsertHandler = handler
}

export const setSocketPasskeyHandler = (handler: (() => void) | null) => {
  passkeyChangeHandler = handler
}

export const setSocketFaviconHandler = (handler: ((url: string) => Promise<string | null>) | null) => {
  faviconHandler = handler
}

export const setSocketClipboardHandler = (handler: ((text: string) => number) | null) => {
  clipboardHandler = handler
}

export const notifyVaultEntriesUpdated = (url: string) => {
  if (!url) return
  broadcastEvent('vault.entries-updated', { url })
}
