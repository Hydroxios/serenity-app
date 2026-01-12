import { WebSocket, WebSocketServer } from 'ws'
import { getEntriesForUrl, getVaultPath, removePasswordForUrl, savePasswordForUrl, verifyOrInitializeMasterPassword } from './vault'
import { VaultUpsertPayload, VaultRemovePayload, VaultListPayload, SocketRequest } from '../types'

const SOCKET_HOST = '127.0.0.1'
const SOCKET_PORT = 54545

let server: WebSocketServer | null = null
let masterPassword: string | null = null
let masterExpiresAt: number | null = null
let upsertHandler: ((url: string) => void) | null = null

const broadcastEvent = (event: string, data?: unknown) => {
  if (!server) return
  const payload = JSON.stringify({ event, data })
  for (const client of server.clients) {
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
  socket.send(payload)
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
  await savePasswordForUrl(url, password, masterPassword as string, vaultPath, username)
  if (upsertHandler) {
    upsertHandler(url)
  }
  broadcastEvent('vault.entries-updated', { url })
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
  await removePasswordForUrl(url, masterPassword as string, vaultPath)
  if (upsertHandler) {
    upsertHandler(url)
  }
  broadcastEvent('vault.entries-updated', { url })
  return { removed: true }
}

const handleUnlock = async (payload: { password?: string }) => {
  const password = payload?.password
  if (!password) {
    throw new Error('Master password required.')
  }
  const vaultPath = getVaultPath()
  if (!vaultPath) {
    throw new Error('Vault path not set.')
  }
  await verifyOrInitializeMasterPassword(password, vaultPath)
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
  const entries = await getEntriesForUrl(url, masterPassword as string, vaultPath)
  return entries.map((entry) => ({
    id: entry.id,
    username: entry.username,
    password: entry.password,
  }))
}

const handleRequest = async (request: SocketRequest) => {
  const action = request.action
  switch (action) {
    case 'vault.ping':
      return { ok: true, data: { reachable: true } }
    case 'vault.upsert':
      return { ok: true, data: await handleUpsert(request.payload as VaultUpsertPayload) }
    case 'vault.remove':
      return { ok: true, data: await handleRemove(request.payload as VaultRemovePayload) }
    case 'vault.unlock':
      return { ok: true, data: await handleUnlock(request.payload as { password?: string }) }
    case 'vault.list':
      return { ok: true, data: await handleList(request.payload as VaultListPayload) }
    default:
      return { ok: false, error: 'Unknown action.' }
  }
}

export const startSocketServer = () => {
  if (server) {
    return
  }

  server = new WebSocketServer({ host: SOCKET_HOST, port: SOCKET_PORT })

  server.on('listening', () => {
    console.log(`[Socket] listening on ws://${SOCKET_HOST}:${SOCKET_PORT}`)
  })

  server.on('connection', (socket) => {
    console.log('[Socket] client connected')
    socket.on('message', async (data) => {
      let request: SocketRequest
      try {
        request = JSON.parse(data.toString())
      } catch (error) {
        sendResponse(socket, null, false, undefined, 'Invalid JSON.')
        return
      }

      const id = request?.id ?? null
      console.log('[Socket] request', request?.action ?? 'unknown')
      try {
        const result = await handleRequest(request)
        sendResponse(socket, id, result.ok, result.data, result.error)
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Socket handler error.'
        sendResponse(socket, id, false, undefined, message)
      }
    })
  })

  server.on('error', (error) => {
    console.error('[Socket] server error', error)
  })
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

const isMasterValid = () => {
  if (!masterPassword) return false
  if (masterExpiresAt && Date.now() > masterExpiresAt) {
    masterPassword = null
    masterExpiresAt = null
    return false
  }
  return true
}

export const setSocketMasterPassword = (password: string | null, ttlMs?: number | null) => {
  masterPassword = password
  if (password && ttlMs) {
    masterExpiresAt = Date.now() + ttlMs
  } else {
    masterExpiresAt = null
  }
  if (password) {
    broadcastEvent('vault.unlocked', { expiresAt: masterExpiresAt })
  } else {
    broadcastEvent('vault.locked', null)
  }
}

export const setSocketUpsertHandler = (handler: ((url: string) => void) | null) => {
  upsertHandler = handler
}

export const notifyVaultEntriesUpdated = (url: string) => {
  if (!url) return
  broadcastEvent('vault.entries-updated', { url })
}
