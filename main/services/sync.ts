import { WebSocket, WebSocketServer } from 'ws'
import dgram from 'dgram'
import os from 'os'
import crypto from 'crypto'
import { promises as fs } from 'fs'
import Store from 'electron-store'
import { BrowserWindow } from 'electron'
import { getVaultPath, setVaultPath } from './vault'
import { getMasterPassword } from './session'
import { listVaultUrls } from './vault'
import { notifyVaultEntriesUpdated } from './socket'
import type { SerenityStore } from '../types'

const SYNC_WS_PORT = 54546
const SYNC_DISCOVERY_PORT = 54547
const SYNC_DISCOVERY_INTERVAL_MS = 5000
const DISCOVERY_TYPE = 'serenity-sync'

const MULTICAST_ADDR = '239.255.255.250'
const BROADCAST_ADDR = '255.255.255.255'
const LOOPBACK_PREFIX = '127.'

type VaultSnapshot = {
  hash: string | null
  updatedAt: number | null
}

type PeerState = {
  id: string
  address: string
  port: number
  lastSeen: number
  socket: WebSocket | null
  name?: string | null
}

let store: Store<SerenityStore> | null = null
let server: WebSocketServer | null = null
let udpSocket: dgram.Socket | null = null
let discoveryTimer: NodeJS.Timeout | null = null
let peers = new Map<string, PeerState>()
let lastSnapshot: VaultSnapshot = { hash: null, updatedAt: null }
let deviceId: string | null = null
let syncRunning = false
let lastBroadcastLoggedAt = 0
let setupPromptSent = false
let pendingAuthPeerId: string | null = null
let lastPeerReadyPayload: SyncPeerReadyPayload | null = null

const readVaultFile = async () => {
  const vaultPath = getVaultPath()
  if (!vaultPath) {
    return null
  }
  try {
    const data = await fs.readFile(vaultPath)
    return data
  } catch {
    return null
  }
}

const hashBuffer = (data: Buffer) => {
  return crypto.createHash('sha256').update(data).digest('hex')
}

const refreshSnapshot = async () => {
  const data = await readVaultFile()
  if (!data) {
    lastSnapshot = { hash: null, updatedAt: null }
    return lastSnapshot
  }
  const hash = hashBuffer(data)
  const storedUpdatedAt = store?.get('syncLastUpdatedAt')
  const updatedAt =
    typeof storedUpdatedAt === 'number'
      ? storedUpdatedAt
      : (await getVaultMtime()) ?? Date.now()
  lastSnapshot = { hash, updatedAt }
  return lastSnapshot
}

const ensureDeviceId = () => {
  if (!store) return null
  const stored = store.get('deviceId')
  if (stored) {
    deviceId = stored
    return stored
  }
  const next = crypto.randomUUID()
  store.set('deviceId', next)
  deviceId = next
  return next
}

const sendMessage = (socket: WebSocket, payload: unknown) => {
  if (socket.readyState !== WebSocket.OPEN) return
  socket.send(JSON.stringify(payload))
}

const sendMessageToPeer = (peerId: string, payload: unknown) => {
  const peer = peers.get(peerId)
  if (!peer?.socket || peer.socket.readyState !== WebSocket.OPEN) {
    throw new Error('Peer not connected.')
  }
  sendMessage(peer.socket, payload)
}

const getLocalSnapshot = async () => {
  if (!lastSnapshot.hash) {
    await refreshSnapshot()
  }
  return lastSnapshot
}

const shouldInitiateConnection = (peerId: string) => {
  if (!deviceId) return false
  return deviceId.localeCompare(peerId) > 0
}

const ipToInt = (ip: string) => {
  return ip
    .split('.')
    .map((part) => parseInt(part, 10))
    .reduce((acc, part) => (acc << 8) + (part & 0xff), 0) >>> 0
}

const intToIp = (value: number) => {
  return [
    (value >>> 24) & 0xff,
    (value >>> 16) & 0xff,
    (value >>> 8) & 0xff,
    value & 0xff,
  ].join('.')
}

const getBroadcastTargets = () => {
  const targets = new Set<string>()
  targets.add(BROADCAST_ADDR)
  const nets = os.networkInterfaces()
  for (const net of Object.values(nets)) {
    if (!net) continue
    for (const iface of net) {
      if (iface.family !== 'IPv4' || iface.internal) continue
      if (iface.address.startsWith(LOOPBACK_PREFIX)) continue
      if (!iface.netmask) continue
      try {
        const ipInt = ipToInt(iface.address)
        const maskInt = ipToInt(iface.netmask)
        const broadcastInt = (ipInt & maskInt) | (~maskInt >>> 0)
        targets.add(intToIp(broadcastInt))
      } catch {
        // Ignore interface parse errors.
      }
    }
  }
  return Array.from(targets)
}

const broadcastDiscovery = () => {
  if (!udpSocket || !deviceId) return
  const payload = JSON.stringify({
    type: DISCOVERY_TYPE,
    id: deviceId,
    port: SYNC_WS_PORT,
    name: os.hostname(),
    timestamp: Date.now(),
  })
  const targets = getBroadcastTargets()
  const now = Date.now()
  if (now - lastBroadcastLoggedAt > 30000) {
    console.log('[Sync] discovery broadcast', { targets })
    lastBroadcastLoggedAt = now
  }
  for (const target of targets) {
    try {
      udpSocket.send(payload, SYNC_DISCOVERY_PORT, target)
    } catch {
      // Ignore broadcast errors.
    }
  }
  try {
    udpSocket.send(payload, SYNC_DISCOVERY_PORT, MULTICAST_ADDR)
  } catch {
    // Ignore multicast errors.
  }
}

const upsertPeer = (peerId: string, address: string, port: number) => {
  const existing = peers.get(peerId)
  const next: PeerState = existing
    ? { ...existing, address, port, lastSeen: Date.now() }
    : { id: peerId, address, port, lastSeen: Date.now(), socket: null, name: null }
  peers.set(peerId, next)
  return next
}

const updatePeerMeta = (peerId: string, name: unknown) => {
  const peer = peers.get(peerId)
  if (!peer) return
  const normalized = typeof name === 'string' ? name : null
  peer.name = normalized
}

const attachSocket = (peerId: string, socket: WebSocket) => {
  const peer = peers.get(peerId)
  if (!peer) return
  if (peer.socket && peer.socket !== socket) {
    try {
      peer.socket.close()
    } catch {
      // Ignore close errors.
    }
  }
  peer.socket = socket
}

const sendHello = async (socket: WebSocket) => {
  const snapshot = await getLocalSnapshot()
  sendMessage(socket, {
    type: 'hello',
    id: deviceId,
    name: os.hostname(),
    vaultHash: snapshot.hash,
    vaultUpdatedAt: snapshot.updatedAt,
  })
}

const sendSyncPush = async (socket: WebSocket) => {
  const data = await readVaultFile()
  if (!data) return
  const hash = hashBuffer(data)
  const storedUpdatedAt = store?.get('syncLastUpdatedAt')
  const updatedAt =
    typeof storedUpdatedAt === 'number'
      ? storedUpdatedAt
      : (await getVaultMtime()) ?? Date.now()
  lastSnapshot = { hash, updatedAt }
  sendMessage(socket, {
    type: 'sync-push',
    from: deviceId,
    vaultHash: hash,
    vaultUpdatedAt: updatedAt,
    data: data.toString('base64'),
  })
}

const handlePeerState = async (socket: WebSocket, peerId: string, peerHash: string | null, peerUpdatedAt: number | null) => {
  if (store?.get('syncSetupDone', false) === false) {
    if (!setupPromptSent) {
      setupPromptSent = true
      const peer = peers.get(peerId)
      notifySyncPeerReady({
        peerId,
        address: peer?.address ?? null,
        name: peer?.name ?? null,
        vaultHash: peerHash,
        vaultUpdatedAt: peerUpdatedAt,
      })
    }
    return
  }
  const local = await getLocalSnapshot()
  if (!peerHash && !local.hash) return

  const localUpdatedAt = local.updatedAt ?? 0
  const remoteUpdatedAt = peerUpdatedAt ?? 0

  if (local.hash && peerHash && local.hash === peerHash) {
    return
  }

  if (localUpdatedAt > remoteUpdatedAt) {
    await sendSyncPush(socket)
    return
  }

  if (remoteUpdatedAt > localUpdatedAt) {
    sendMessage(socket, { type: 'sync-request' })
    return
  }

  if (peerId && deviceId && deviceId.localeCompare(peerId) > 0) {
    await sendSyncPush(socket)
  } else {
    sendMessage(socket, { type: 'sync-request' })
  }
}

const applyRemoteVault = async (payload: { vaultHash?: unknown; vaultUpdatedAt?: unknown; data?: unknown; from?: unknown }) => {
  const isSetupPull = Boolean(pendingAuthPeerId && payload?.from === pendingAuthPeerId)
  const finalizeSetup = (ok: boolean, error?: string) => {
    if (!isSetupPull) return
    pendingAuthPeerId = null
    if (ok) {
      markSyncSetupDone()
    }
    notifySyncSetupComplete(ok, error)
  }

  const vaultPath = getVaultPath()
  if (!vaultPath) {
    finalizeSetup(false, 'Vault path not set.')
    return
  }
  if (typeof payload.data !== 'string') {
    finalizeSetup(false, 'Invalid vault payload.')
    return
  }
  const data = Buffer.from(payload.data, 'base64')
  const hash = hashBuffer(data)
  if (typeof payload.vaultHash === 'string' && payload.vaultHash !== hash) {
    finalizeSetup(false, 'Vault checksum mismatch.')
    return
  }
  const incomingUpdatedAt = typeof payload.vaultUpdatedAt === 'number' ? payload.vaultUpdatedAt : Date.now()
  const localUpdatedAt = lastSnapshot.updatedAt ?? 0
  if (lastSnapshot.hash === hash) {
    finalizeSetup(true)
    return
  }
  if (!isSetupPull && incomingUpdatedAt < localUpdatedAt) {
    return
  }

  try {
    await fs.writeFile(vaultPath, data)
  } catch {
    finalizeSetup(false, 'Failed to write vault.')
    return
  }

  lastSnapshot = { hash, updatedAt: incomingUpdatedAt }
  store?.set('syncLastUpdatedAt', incomingUpdatedAt)

  const password = getMasterPassword()
  if (password) {
    try {
      const urls = await listVaultUrls(password)
      for (const window of BrowserWindow.getAllWindows()) {
        window.webContents.send('vault-list-result', urls)
      }
      for (const entry of urls) {
        if (entry && typeof entry.url === 'string') {
          notifyVaultEntriesUpdated(entry.url)
        }
      }
    } catch {
      for (const window of BrowserWindow.getAllWindows()) {
        window.webContents.send('vault-list-error', 'Failed to refresh entries.')
      }
    }
  } else {
    for (const window of BrowserWindow.getAllWindows()) {
      window.webContents.send('vault-remote-updated', null)
    }
  }

  finalizeSetup(true)
}

const getVaultMtime = async () => {
  const vaultPath = getVaultPath()
  if (!vaultPath) return null
  try {
    const stat = await fs.stat(vaultPath)
    return stat.mtimeMs
  } catch {
    return null
  }
}

const handleSocketMessage = async (socket: WebSocket, message: string) => {
  let payload: any
  try {
    payload = JSON.parse(message)
  } catch {
    return
  }

  if (payload?.type === 'hello') {
    const peerId = typeof payload.id === 'string' ? payload.id : ''
    if (!peerId || peerId === deviceId) return
    if (!peers.has(peerId)) {
      const remoteAddress = (socket as any)?._socket?.remoteAddress
      const address = typeof remoteAddress === 'string' ? remoteAddress : 'unknown'
      upsertPeer(peerId, address, SYNC_WS_PORT)
    }
    attachSocket(peerId, socket)
    updatePeerMeta(peerId, payload.name)
    sendMessage(socket, {
      type: 'hello-ack',
      id: deviceId,
      name: os.hostname(),
      vaultHash: lastSnapshot.hash,
      vaultUpdatedAt: lastSnapshot.updatedAt,
    })
    await handlePeerState(socket, peerId, payload.vaultHash ?? null, payload.vaultUpdatedAt ?? null)
    return
  }

  if (payload?.type === 'hello-ack') {
    const peerId = typeof payload.id === 'string' ? payload.id : ''
    if (!peerId || peerId === deviceId) return
    attachSocket(peerId, socket)
    updatePeerMeta(peerId, payload.name)
    await handlePeerState(socket, peerId, payload.vaultHash ?? null, payload.vaultUpdatedAt ?? null)
    return
  }

  if (payload?.type === 'sync-auth-request') {
    const password = typeof payload.password === 'string' ? payload.password : ''
    if (!password) {
      sendMessage(socket, { type: 'sync-auth-failed', error: 'Password required.' })
      return
    }
    const vaultPath = getVaultPath()
    if (!vaultPath) {
      sendMessage(socket, { type: 'sync-auth-failed', error: 'Vault path not set.' })
      return
    }
    try {
      const { verifyOrInitializeMasterPassword } = await import('./vault')
      await verifyOrInitializeMasterPassword(password, vaultPath)
      if (store?.get('syncSetupDone', false) === false) {
        markSyncSetupDone()
        setupPromptSent = true
        notifySyncSetupComplete(true)
      }
      sendMessage(socket, { type: 'sync-auth-ok' })
      await sendSyncPush(socket)
    } catch {
      sendMessage(socket, { type: 'sync-auth-failed', error: 'Invalid master password.' })
    }
    return
  }

  if (payload?.type === 'sync-auth-failed') {
    pendingAuthPeerId = null
    notifySyncSetupComplete(false, payload?.error)
    return
  }

  if (payload?.type === 'sync-request') {
    await sendSyncPush(socket)
    return
  }

  if (payload?.type === 'sync-push') {
    if (store?.get('syncSetupDone', false) === false) {
      if (pendingAuthPeerId && payload?.from === pendingAuthPeerId) {
        await applyRemoteVault(payload)
      }
      return
    }
    await applyRemoteVault(payload)
  }
}

const connectToPeer = (peer: PeerState) => {
  if (!peer || peer.socket) return
  const url = `ws://${peer.address}:${peer.port}`
  console.log('[Sync] connecting', { peerId: peer.id, url })
  const socket = new WebSocket(url)
  peer.socket = socket

  socket.on('open', () => {
    console.log('[Sync] connected', { peerId: peer.id })
    sendHello(socket)
  })

  socket.on('message', async (data) => {
    await handleSocketMessage(socket, data.toString())
  })

  socket.on('close', () => {
    if (peer.socket === socket) {
      peer.socket = null
    }
    console.log('[Sync] disconnected', { peerId: peer.id })
  })

  socket.on('error', () => {
    console.error('[Sync] socket error', { peerId: peer.id })
    try {
      socket.close()
    } catch {
      // Ignore close errors.
    }
  })
}

const startDiscovery = () => {
  if (udpSocket) return
  udpSocket = dgram.createSocket({ type: 'udp4', reuseAddr: true })

  udpSocket.on('message', (message, rinfo) => {
    let payload: any
    try {
      payload = JSON.parse(message.toString())
    } catch {
      return
    }
    if (payload?.type !== DISCOVERY_TYPE) return
    const peerId = typeof payload.id === 'string' ? payload.id : null
    const port = typeof payload.port === 'number' ? payload.port : SYNC_WS_PORT
    if (!peerId || peerId === deviceId) return
    console.log('[Sync] discovered peer', { peerId, address: rinfo.address, port })
    const peer = upsertPeer(peerId, rinfo.address, port)
    if (shouldInitiateConnection(peerId)) {
      connectToPeer(peer)
    }
  })

  udpSocket.on('error', () => {
    console.error('[Sync] discovery error')
  })

  udpSocket.bind(SYNC_DISCOVERY_PORT, () => {
    try {
      udpSocket?.setBroadcast(true)
    } catch {
      // Ignore broadcast setup errors.
    }
    try {
      udpSocket?.addMembership(MULTICAST_ADDR)
    } catch {
      // Ignore multicast errors.
    }
  })

  discoveryTimer = setInterval(broadcastDiscovery, SYNC_DISCOVERY_INTERVAL_MS)
  broadcastDiscovery()
}

const stopDiscovery = () => {
  if (discoveryTimer) {
    clearInterval(discoveryTimer)
    discoveryTimer = null
  }
  if (udpSocket) {
    try {
      udpSocket.close()
    } catch {
      // Ignore close errors.
    }
    udpSocket = null
  }
}

const startServer = () => {
  if (server) return
  server = new WebSocketServer({ host: '0.0.0.0', port: SYNC_WS_PORT })

  server.on('listening', () => {
    console.log(`[Sync] ws listening on ${SYNC_WS_PORT}`)
  })

  server.on('connection', (socket) => {
    console.log('[Sync] inbound connection')
    socket.on('message', async (data) => {
      await handleSocketMessage(socket, data.toString())
    })
  })

  server.on('error', (error) => {
    console.error('[Sync] ws error', error)
  })
}

const stopServer = async () => {
  if (!server) return
  await new Promise<void>((resolve) => {
    server?.close(() => resolve())
  })
  server = null
}

const startSync = async () => {
  if (syncRunning) return
  console.log('[Sync] starting')
  syncRunning = true
  ensureDeviceId()
  await refreshSnapshot()
  startServer()
  startDiscovery()
  notifySyncState('sync-started')
  console.log('[Sync] started')
}

const stopSync = async () => {
  if (!syncRunning) return
  console.log('[Sync] stopping')
  syncRunning = false
  stopDiscovery()
  for (const peer of Array.from(peers.values())) {
    try {
      peer.socket?.close()
    } catch {
      // Ignore close errors.
    }
  }
  peers.clear()
  await stopServer()
  notifySyncState('sync-stopped')
  console.log('[Sync] stopped')
}

const startSyncIfEnabled = async () => {
  if (!store) return
  const enabled = store.get('syncEnabled', false)
  if (enabled && !syncRunning) {
    await startSync()
  }
}

export const initializeSyncService = async (syncStore: Store<SerenityStore>) => {
  store = syncStore
  ensureDeviceId()
  const vaultPath = store.get('vaultPath')
  if (typeof vaultPath === 'string' && vaultPath.trim()) {
    setVaultPath(vaultPath)
  }
  await refreshSnapshot()
  console.log('[Sync] init', {
    enabled: store.get('syncEnabled', false),
    vaultPath: store.get('vaultPath'),
  })
  await startSyncIfEnabled()
}

export const enableSyncWithPassword = async (password: string) => {
  if (!store) {
    throw new Error('Sync store not initialized.')
  }
  const vaultPath = getVaultPath() ?? store.get('vaultPath')
  if (!vaultPath || typeof vaultPath !== 'string') {
    throw new Error('Vault path not set.')
  }
  setVaultPath(vaultPath)
  const { verifyOrInitializeMasterPassword } = await import('./vault')
  await verifyOrInitializeMasterPassword(password, vaultPath)
  store.set('syncEnabled', true)
  console.log('[Sync] enabled by user')
  await startSync()
}

export const disableSync = async () => {
  store?.set('syncEnabled', false)
  console.log('[Sync] disabled by user')
  await stopSync()
}

export const notifySyncVaultUpdated = async (force?: boolean) => {
  if (!syncRunning) return
  if (!force && store?.get('syncSetupDone', false) === false) {
    return
  }
  const data = await readVaultFile()
  if (!data) return
  const hash = hashBuffer(data)
  if (hash === lastSnapshot.hash) return
  const updatedAt = Date.now()
  lastSnapshot = { hash, updatedAt }
  store?.set('syncLastUpdatedAt', updatedAt)

  for (const peer of Array.from(peers.values())) {
    if (peer.socket && peer.socket.readyState === WebSocket.OPEN) {
      sendMessage(peer.socket, {
        type: 'sync-push',
        from: deviceId,
        vaultHash: hash,
        vaultUpdatedAt: updatedAt,
        data: data.toString('base64'),
      })
    }
  }
}

export const markSyncSetupDone = () => {
  store?.set('syncSetupDone', true)
}

export const requestPullFromPeer = (peerId: string, password: string) => {
  if (!peerId || !password) {
    throw new Error('Peer and password required.')
  }
  pendingAuthPeerId = peerId
  sendMessageToPeer(peerId, { type: 'sync-auth-request', password })
}

export const keepLocalAndSync = async () => {
  const data = await readVaultFile()
  if (data) {
    const hash = hashBuffer(data)
    const updatedAt = Date.now()
    lastSnapshot = { hash, updatedAt }
    store?.set('syncLastUpdatedAt', updatedAt)
  }
  markSyncSetupDone()
  setupPromptSent = true
  await notifySyncVaultUpdated(true)
  notifySyncSetupComplete(true)
}

export const getSyncStatus = () => {
  const setupDone = store?.get('syncSetupDone', false) ?? false
  return {
    enabled: store?.get('syncEnabled', false) ?? false,
    running: syncRunning,
    peers: peers.size,
    pendingPeer: setupDone ? null : lastPeerReadyPayload,
  }
}

export const ensureSyncRunning = async () => {
  await startSyncIfEnabled()
  return getSyncStatus()
}

export const stopSyncService = async () => {
  await stopSync()
}

type SyncPeerReadyPayload = {
  peerId: string
  address: string | null
  name: string | null
  vaultHash: string | null
  vaultUpdatedAt: number | null
}

const notifySyncPeerReady = (payload: SyncPeerReadyPayload) => {
  lastPeerReadyPayload = payload
  for (const window of BrowserWindow.getAllWindows()) {
    window.webContents.send('sync-peer-ready', payload)
  }
}

const notifySyncSetupComplete = (ok: boolean, error?: unknown) => {
  const data = { ok, error: typeof error === 'string' ? error : null }
  for (const window of BrowserWindow.getAllWindows()) {
    window.webContents.send('sync-setup-complete', data)
  }
}

const notifySyncState = (event: 'sync-started' | 'sync-stopped') => {
  for (const window of BrowserWindow.getAllWindows()) {
    window.webContents.send(event, null)
  }
}
