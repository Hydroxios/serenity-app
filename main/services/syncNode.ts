import crypto from 'crypto'
import dgram from 'dgram'
import os from 'os'
import { WebSocket, WebSocketServer } from 'ws'

// LAN synchronization core, free of Electron so it can be tested end to end.
//
// - A vault only reaches another device through an import with a one-time code,
//   which always creates a new vault there. Both copies are then linked.
// - Linked copies follow each other only when one descends from the other.
//   Anything else (divergence, different vault, sharp shrink) waits for the user.
// - Every connection is mutually authenticated and encrypted. The master
//   password is never sent.

export type SyncLink = {
  id: string
  key: string
  path: string
  device: string
  deviceId: string
  lineage: string[]
  peak: number
}

export type SyncPrompt = {
  linkId: string
  device: string
  reason: 'conflict' | 'shrink' | 'different'
  localCount: number | null
  remoteCount: number | null
  hash: string
  dismissed: boolean
}

export type SyncDeps = {
  deviceId: string
  deviceName: string
  readLinks(): SyncLink[]
  writeLinks(links: SyncLink[]): void
  seal(value: string): string
  unseal(value: string): string
  activePath(): string | null
  readVault(path: string): Promise<Buffer | null>
  /** Must back up the current file, and fail if its hash is not `expected`. */
  replaceVault(path: string, data: Buffer, expected: string): Promise<void>
  /** Must create a new file and never overwrite an existing one. */
  importVault(name: string, data: Buffer): Promise<string>
  vaultName(): string
  count(): Promise<number | null>
  onApplied(): void | Promise<void>
  onChange(): void
  onError(message: string): void
  port?: number
  discoveryPort?: number | null
}

export const SYNC_PORT = 54546
const DISCOVERY_PORT = 54547
const DISCOVERY_TYPE = 'serenity-sync-2'
const MULTICAST_ADDR = '239.255.255.250'
const TICK_MS = 5000
const PEER_TTL_MS = 60000
const HANDSHAKE_MS = 10000
export const SHARE_MS = 5 * 60000
const MAX_PAYLOAD = 64 * 1024 * 1024
const MAX_CONNECTIONS = 32
const MAX_LINEAGE = 200
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

type Message = { t: string; [key: string]: unknown }
type Conn = {
  socket: WebSocket
  initiator: string
  linkId: string
  send(message: Message): void
  remote?: { hash: string; lineage: string[]; count: number | null }
  accepted?: string
}
type Peer = { addresses: Map<string, { port: number; seen: number }>; firstSeen: number; sharing: boolean; attempt: number }
type Share = { id: string; key: Buffer; code: string; expires: number; path: string }
type Session = { send(message: Message): void }

const sha256 = (data: Buffer | string) => crypto.createHash('sha256').update(data).digest('hex')
const hmac = (key: Buffer, ...parts: (string | Buffer)[]) => {
  const mac = crypto.createHmac('sha256', key)
  for (const part of parts) mac.update(part)
  return mac.digest()
}
const isHash = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)
const text = (value: unknown, fallback: string) => typeof value === 'string' && value.trim() ? value.trim().slice(0, 80) : fallback
const amount = (value: unknown) => typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null
const samePath = (a: string | null, b: string) => a !== null
  && (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b)

export function normalizeCode(raw: string) {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '')
}
export function createCode() {
  const code = Array.from({ length: 16 }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join('')
  return code.match(/.{4}/g)!.join('-')
}
const inviteKey = (code: string) => crypto.createHash('sha256').update('serenity-share-key:' + normalizeCode(code)).digest()
const inviteId = (code: string) => sha256('serenity-share-id:' + normalizeCode(code)).slice(0, 32)

function inspect(data: Buffer) {
  const vault = JSON.parse(data.toString('utf8'))
  const salt = vault?.kdf?.salt_b64
  const content = vault?.data?.ciphertext_b64
  if (![1, 2].includes(vault?.version) || typeof salt !== 'string' || typeof content !== 'string') {
    throw new Error('Format de coffre inconnu.')
  }
  return { salt, size: content.length }
}

// Ephemeral ECDH authenticated in both directions by a shared 256-bit key,
// then AES-256-GCM frames numbered per direction.
function secure(
  socket: WebSocket,
  options: {
    client?: { mode: 'link' | 'invite'; id: string; key: Buffer }
    findKey?: (mode: string, id: string) => Buffer | null
    onReady(session: Session, mode: string, id: string): void
    onMessage(message: Message): Promise<void>
  }
) {
  const ecdh = crypto.createECDH('prime256v1')
  const publicKey = ecdh.generateKeys('base64')
  const nonce = crypto.randomBytes(32).toString('base64')
  let key = options.client?.key ?? null
  let mode = options.client?.mode as string
  let id = options.client?.id as string
  let transcript = ''
  let sendKey: Buffer
  let receiveKey: Buffer
  let sent = 0
  let received = 0
  let stage: 'hello' | 'auth' | 'ready' = 'hello'
  let queue = Promise.resolve()
  const timer = setTimeout(() => socket.terminate(), HANDSHAKE_MS)
  const counter = (value: number) => {
    const iv = Buffer.alloc(12)
    iv.writeUIntBE(value, 6, 6)
    return iv
  }
  const raw = (message: unknown) => { if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message)) }
  const derive = (peerKey: string, client: boolean) => {
    const prk = hmac(key!, ecdh.computeSecret(Buffer.from(peerKey, 'base64')), transcript)
    const toServer = hmac(prk, 'client-to-server')
    const toClient = hmac(prk, 'server-to-client')
    sendKey = client ? toServer : toClient
    receiveKey = client ? toClient : toServer
  }
  const proof = (role: string) => hmac(key!, role + ':' + transcript)
  const matches = (role: string, value: unknown) => {
    const given = Buffer.from(typeof value === 'string' ? value : '', 'base64')
    const expected = proof(role)
    return given.length === expected.length && crypto.timingSafeEqual(given, expected)
  }
  const ready = () => {
    stage = 'ready'
    clearTimeout(timer)
    options.onReady({
      send(message) {
        if (socket.readyState !== WebSocket.OPEN) return
        const cipher = crypto.createCipheriv('aes-256-gcm', sendKey, counter(sent++))
        socket.send(Buffer.concat([cipher.update(JSON.stringify(message), 'utf8'), cipher.final(), cipher.getAuthTag()]))
      },
    }, mode, id)
  }
  const handle = async (data: Buffer, binary: boolean) => {
    if (stage === 'ready') {
      if (!binary || data.length < 16) throw new Error('Frame')
      const decipher = crypto.createDecipheriv('aes-256-gcm', receiveKey, counter(received++))
      decipher.setAuthTag(data.subarray(data.length - 16))
      const plain = Buffer.concat([decipher.update(data.subarray(0, data.length - 16)), decipher.final()])
      const message = JSON.parse(plain.toString('utf8'))
      if (typeof message?.t === 'string') await options.onMessage(message)
      return
    }
    if (binary || data.length > 2048) throw new Error('Handshake')
    const message = JSON.parse(data.toString('utf8'))
    if (options.client) {
      if (typeof message.pub !== 'string' || typeof message.nonce !== 'string') throw new Error('Handshake')
      transcript = sha256(JSON.stringify([mode, id, publicKey, nonce, message.pub, message.nonce]))
      if (!matches('server', message.proof)) throw new Error('Proof')
      derive(message.pub, true)
      raw({ proof: proof('client').toString('base64') })
      ready()
      return
    }
    if (stage === 'hello') {
      if (typeof message.pub !== 'string' || typeof message.nonce !== 'string') throw new Error('Handshake')
      mode = String(message.mode)
      id = String(message.id)
      key = options.findKey!(mode, id)
      if (!key) throw new Error('Unknown key')
      transcript = sha256(JSON.stringify([mode, id, message.pub, message.nonce, publicKey, nonce]))
      derive(message.pub, false)
      stage = 'auth'
      raw({ pub: publicKey, nonce, proof: proof('server').toString('base64') })
      return
    }
    if (!matches('client', message.proof)) throw new Error('Proof')
    ready()
  }
  socket.on('message', (data, binary) => {
    queue = queue.then(() => handle(data as Buffer, binary)).catch(() => socket.terminate())
  })
  socket.on('error', () => socket.terminate())
  socket.on('close', () => clearTimeout(timer))
  if (options.client) {
    const hello = () => raw({ mode, id, pub: publicKey, nonce })
    if (socket.readyState === WebSocket.OPEN) hello()
    else socket.on('open', hello)
  }
}

export function createSyncNode(deps: SyncDeps) {
  const port = deps.port ?? SYNC_PORT
  let running = false
  let server: WebSocketServer | null = null
  let udp: dgram.Socket | null = null
  let timer: NodeJS.Timeout | null = null
  let share: Share | null = null
  let work: Promise<unknown> = Promise.resolve()
  const peers = new Map<string, Peer>()
  const conns = new Map<string, Conn>()
  const connecting = new Set<string>()
  const prompts = new Map<string, SyncPrompt>()

  // Vault reads, comparisons and replacements never interleave.
  const exclusive = <T>(operation: () => Promise<T>): Promise<T> => {
    const next = work.then(operation)
    work = next.catch(() => {})
    return next
  }
  const linkOf = (id: string) => deps.readLinks().find(link => link.id === id)

  // Any change made here since the last look descends from what we had.
  const inspectLocal = async () => {
    const path = deps.activePath()
    const data = path ? await deps.readVault(path) : null
    if (!path || !data) return null
    const hash = sha256(data)
    const info = inspect(data)
    let changed = false
    const links = deps.readLinks().map(link => {
      if (!samePath(path, link.path) || link.lineage[link.lineage.length - 1] === hash) return link
      changed = true
      return { ...link, lineage: [...link.lineage.filter(item => item !== hash), hash].slice(-MAX_LINEAGE), peak: info.size }
    })
    if (changed) deps.writeLinks(links)
    return { path, data, hash, changed, ...info }
  }

  const announce = async (hash: string, only?: Conn) => {
    const count = await deps.count().catch(() => null)
    for (const conn of only ? [only] : Array.from(conns.values())) {
      const link = linkOf(conn.linkId)
      if (link && samePath(deps.activePath(), link.path)) conn.send({ t: 'state', hash, lineage: link.lineage, count })
    }
  }

  const ask = async (conn: Conn, link: SyncLink, reason: SyncPrompt['reason'], hash: string, remoteCount: number | null) => {
    const previous = prompts.get(link.id)
    prompts.set(link.id, {
      linkId: link.id, device: link.device, reason, hash, remoteCount,
      localCount: await deps.count().catch(() => null),
      dismissed: previous?.reason === reason && previous.dismissed,
    })
    deps.onChange()
  }
  const clearPrompt = (id: string) => { if (prompts.delete(id)) deps.onChange() }

  const evaluate = async (conn: Conn) => {
    const link = linkOf(conn.linkId)
    const remote = conn.remote
    if (!link || !remote || !samePath(deps.activePath(), link.path)) return
    const local = await inspectLocal()
    if (!local) return
    if (local.changed) await announce(local.hash)
    const lineage = linkOf(link.id)!.lineage
    if (remote.hash === local.hash || lineage.includes(remote.hash)) return clearPrompt(link.id)
    if (remote.lineage.includes(local.hash)) {
      const held = prompts.get(link.id)
      if (held?.hash === remote.hash && held.reason !== 'conflict') return
      conn.send({ t: 'get' })
    } else {
      await ask(conn, link, 'conflict', remote.hash, remote.count)
    }
  }

  const receive = async (conn: Conn, message: Message) => {
    const link = linkOf(conn.linkId)
    if (!link || !samePath(deps.activePath(), link.path) || typeof message.data !== 'string' || !conn.remote) return
    const data = Buffer.from(message.data, 'base64')
    const hash = sha256(data)
    if (hash !== message.hash) return
    const incoming = inspect(data)
    const local = await inspectLocal()
    const current = linkOf(link.id)!
    if (!local || local.hash === hash || current.lineage.includes(hash)) return
    const lineage = Array.isArray(message.lineage) ? message.lineage.filter(isHash).slice(-MAX_LINEAGE) : []
    const count = amount(message.count)
    const accepted = conn.accepted === hash
    conn.accepted = undefined
    if (!accepted) {
      if (!lineage.includes(local.hash)) return ask(conn, link, 'conflict', hash, count)
      if (incoming.salt !== local.salt) return ask(conn, link, 'different', hash, count)
      // The peak survives many small deletions, so a vault cannot be drained bit by bit.
      if (incoming.size < current.peak * 0.7 && current.peak - incoming.size > 150) return ask(conn, link, 'shrink', hash, count)
    }
    await deps.replaceVault(link.path, data, local.hash)
    deps.writeLinks(deps.readLinks().map(item => samePath(item.path, link.path) ? {
      ...item,
      lineage: [...item.lineage, ...lineage].filter((value, index, all) => value !== hash && all.indexOf(value) === index).concat(hash).slice(-MAX_LINEAGE),
      peak: accepted ? incoming.size : Math.max(item.peak, incoming.size),
    } : item))
    clearPrompt(link.id)
    await deps.onApplied()
    await announce(hash)
  }

  const unlinkLocal = (id: string) => {
    deps.writeLinks(deps.readLinks().filter(link => link.id !== id))
    prompts.delete(id)
    const conn = conns.get(id)
    conns.delete(id)
    setTimeout(() => conn?.socket.close(), 100)
    deps.onChange()
  }

  const onLinkMessage = (conn: Conn, message: Message) => exclusive(async () => {
    if (conns.get(conn.linkId) !== conn) return
    try {
      if (message.t === 'state' && isHash(message.hash)) {
        conn.remote = {
          hash: message.hash,
          lineage: Array.isArray(message.lineage) ? message.lineage.filter(isHash).slice(-MAX_LINEAGE) : [],
          count: amount(message.count),
        }
        await evaluate(conn)
      } else if (message.t === 'get') {
        const link = linkOf(conn.linkId)
        const local = link && samePath(deps.activePath(), link.path) ? await inspectLocal() : null
        if (local) {
          conn.send({
            t: 'vault', hash: local.hash, data: local.data.toString('base64'),
            lineage: linkOf(conn.linkId)!.lineage, count: await deps.count().catch(() => null),
          })
        }
      } else if (message.t === 'vault') {
        await receive(conn, message)
      } else if (message.t === 'unlink') {
        unlinkLocal(conn.linkId)
      }
    } catch (error) {
      deps.onError(error instanceof Error ? error.message : 'Échec de la synchronisation.')
    }
  })

  const register = (conn: Conn) => {
    const existing = conns.get(conn.linkId)
    if (existing && existing.socket.readyState === WebSocket.OPEN && conn.initiator < existing.initiator) {
      conn.socket.close()
      return
    }
    conns.set(conn.linkId, conn)
    existing?.socket.close()
    conn.socket.on('close', () => {
      if (conns.get(conn.linkId) !== conn) return
      conns.delete(conn.linkId)
      deps.onChange()
    })
    deps.onChange()
    void exclusive(async () => {
      const local = await inspectLocal()
      if (local) await announce(local.hash, conn)
    }).catch(() => {})
  }

  const currentShare = () => {
    if (share && share.expires <= Date.now()) share = null
    return share
  }

  const accept = (socket: WebSocket) => {
    if ((server?.clients.size ?? 0) > MAX_CONNECTIONS) return socket.terminate()
    let session: Session
    let conn: Conn | undefined
    let source: string | undefined
    let offered: SyncLink | undefined
    secure(socket, {
      findKey(mode, id) {
        const invite = currentShare()
        if (mode === 'invite') return invite && invite.id === id ? invite.key : null
        const link = mode === 'link' ? linkOf(id) : undefined
        return link ? Buffer.from(deps.unseal(link.key), 'base64') : null
      },
      onReady(value, mode, id) {
        session = value
        if (mode === 'invite') {
          source = currentShare()?.path
          share = null
          deps.onChange()
          return
        }
        const link = linkOf(id)
        if (!link) return socket.terminate()
        conn = { socket, initiator: link.deviceId, linkId: id, send: session.send }
        register(conn)
      },
      async onMessage(message) {
        if (conn) return void await onLinkMessage(conn, message)
        await exclusive(async () => {
          if (message.t === 'import' && source && !offered && samePath(deps.activePath(), source)) {
            const local = await inspectLocal()
            if (!local) return socket.terminate()
            const key = crypto.randomBytes(32).toString('base64')
            const id = crypto.randomBytes(16).toString('hex')
            offered = {
              id, key: deps.seal(key), path: local.path, device: text(message.device, 'Appareil'),
              deviceId: text(message.deviceId, ''), lineage: [local.hash], peak: local.size,
            }
            session.send({
              t: 'vault', id, key, hash: local.hash, data: local.data.toString('base64'), name: deps.vaultName(),
              device: deps.deviceName, deviceId: deps.deviceId, count: await deps.count().catch(() => null),
            })
          } else if (message.t === 'imported' && offered) {
            deps.writeLinks([...deps.readLinks(), offered])
            offered = undefined
            session.send({ t: 'linked' })
            deps.onChange()
          }
        })
      },
    })
  }

  const open = (address: string, targetPort: number) =>
    new WebSocket(`ws://${address.includes(':') ? `[${address}]` : address}:${targetPort}`, { handshakeTimeout: 4000, maxPayload: MAX_PAYLOAD, perMessageDeflate: false })

  const connectLink = (link: SyncLink, peer: Peer) => {
    if (conns.has(link.id) || connecting.has(link.id)) return
    const addresses = Array.from(peer.addresses)
    if (!addresses.length) return
    const [address, { port: target }] = addresses[peer.attempt++ % addresses.length]
    connecting.add(link.id)
    const socket = open(address, target)
    let conn: Conn | undefined
    socket.on('close', () => connecting.delete(link.id))
    secure(socket, {
      client: { mode: 'link', id: link.id, key: Buffer.from(deps.unseal(link.key), 'base64') },
      onReady(session) {
        connecting.delete(link.id)
        if (!linkOf(link.id)) return socket.terminate()
        conn = { socket, initiator: deps.deviceId, linkId: link.id, send: session.send }
        register(conn)
      },
      async onMessage(message) { if (conn) await onLinkMessage(conn, message) },
    })
  }

  // Resolves to 'refused' for a wrong code, 'unreachable' when nothing answered.
  const importFrom = (code: string, address: string, target: number) =>
    new Promise<{ path: string; name: string; device: string; count: number | null } | 'refused' | 'unreachable'>((resolve, reject) => {
      const socket = open(address, target)
      let session: Session
      let trusted = false
      let reached = false
      socket.on('open', () => { reached = true })
      let link: SyncLink | undefined
      let result: { path: string; name: string; device: string; count: number | null }
      const limit = setTimeout(() => socket.terminate(), 60000)
      socket.on('close', () => {
        clearTimeout(limit)
        if (trusted) reject(new Error('Connexion interrompue pendant l’import. Générez un nouveau code.'))
        else resolve(reached ? 'refused' : 'unreachable')
      })
      secure(socket, {
        client: { mode: 'invite', id: inviteId(code), key: inviteKey(code) },
        onReady(value) {
          trusted = true
          session = value
          session.send({ t: 'import', device: deps.deviceName, deviceId: deps.deviceId })
        },
        async onMessage(message) {
          if (message.t === 'vault' && !link && typeof message.data === 'string' && typeof message.key === 'string' && typeof message.id === 'string') {
            const data = Buffer.from(message.data, 'base64')
            if (sha256(data) !== message.hash) throw new Error('Checksum')
            const { size } = inspect(data)
            const name = text(message.name, 'Coffre importé')
            const device = text(message.device, 'Appareil')
            const path = await deps.importVault(name, data)
            link = { id: message.id, key: deps.seal(message.key), path, device, deviceId: text(message.deviceId, ''), lineage: [message.hash], peak: size }
            result = { path, name, device, count: amount(message.count) }
            session.send({ t: 'imported' })
          } else if (message.t === 'linked' && link) {
            deps.writeLinks([...deps.readLinks(), link])
            deps.onChange()
            resolve(result)
            socket.close()
          }
        },
      })
    })

  const addPeer = (id: string, address: string, targetPort: number, sharing = false) => {
    if (id === deps.deviceId) return
    const peer = peers.get(id) ?? { addresses: new Map(), firstSeen: Date.now(), sharing, attempt: 0 }
    peer.addresses.set(address, { port: targetPort, seen: Date.now() })
    peer.sharing = sharing
    peers.set(id, peer)
  }

  const broadcast = () => {
    if (!udp || !deps.discoveryPort) return
    const payload = JSON.stringify({ type: DISCOVERY_TYPE, id: deps.deviceId, port, sharing: Boolean(currentShare()) })
    const targets = new Set(['255.255.255.255', MULTICAST_ADDR])
    for (const net of Object.values(os.networkInterfaces())) {
      for (const item of net ?? []) {
        if (item.family !== 'IPv4' || item.internal || !item.netmask) continue
        const mask = item.netmask.split('.').map(Number)
        targets.add(item.address.split('.').map((part, index) => (Number(part) & mask[index]) | (~mask[index] & 255)).join('.'))
      }
    }
    for (const target of Array.from(targets)) udp.send(payload, deps.discoveryPort, target, () => {})
  }

  const refresh = () => exclusive(async () => {
    if (!running) return
    const local = await inspectLocal()
    if (local) await announce(local.hash)
    for (const conn of Array.from(conns.values())) await evaluate(conn)
  }).catch(() => {})

  let lastPath: string | null = null
  const tick = async () => {
    if (!running) return
    const hadShare = share
    if (hadShare && !currentShare()) deps.onChange()
    broadcast()
    for (const [id, peer] of Array.from(peers)) {
      for (const [address, entry] of Array.from(peer.addresses)) {
        if (deps.discoveryPort !== null && Date.now() - entry.seen > PEER_TTL_MS) peer.addresses.delete(address)
      }
      if (!peer.addresses.size) peers.delete(id)
    }
    for (const link of deps.readLinks()) {
      const peer = peers.get(link.deviceId)
      // One side leads; the other steps in when a firewall blocks the first.
      if (peer && (deps.deviceId > link.deviceId || Date.now() - peer.firstSeen > TICK_MS * 2)) connectLink(link, peer)
    }
    await exclusive(async () => {
      const path = deps.activePath()
      const local = await inspectLocal()
      if (local && (local.changed || path !== lastPath)) {
        await announce(local.hash)
        for (const conn of Array.from(conns.values())) await evaluate(conn)
      }
      lastPath = path
    }).catch(() => {})
  }

  const node = {
    async start() {
      if (running) return
      running = true
      server = new WebSocketServer({ host: '0.0.0.0', port, maxPayload: MAX_PAYLOAD, perMessageDeflate: false })
      server.on('connection', accept)
      server.on('error', () => deps.onError('Le port de synchronisation est déjà utilisé. Fermez l’autre Serenity ouvert sur cet appareil.'))
      if (deps.discoveryPort === undefined) deps.discoveryPort = DISCOVERY_PORT
      if (deps.discoveryPort) {
        udp = dgram.createSocket({ type: 'udp4', reuseAddr: true })
        udp.on('error', () => {})
        udp.on('message', (raw, info) => {
          try {
            const message = JSON.parse(raw.toString())
            if (message?.type !== DISCOVERY_TYPE || typeof message.id !== 'string') return
            if (!Number.isInteger(message.port) || message.port < 1 || message.port > 65535) return
            if (!peers.has(message.id) && peers.size >= 64) return
            addPeer(message.id, info.address, message.port, message.sharing === true)
          } catch { /* Not for us. */ }
        })
        udp.bind(deps.discoveryPort, () => {
          try { udp?.setBroadcast(true) } catch { /* Discovery stays partial. */ }
          try { udp?.addMembership(MULTICAST_ADDR) } catch { /* Discovery stays partial. */ }
          broadcast()
        })
      }
      timer = setInterval(() => void tick(), TICK_MS)
      deps.onChange()
    },
    async stop() {
      if (!running) return
      running = false
      share = null
      if (timer) clearInterval(timer)
      timer = null
      try { udp?.close() } catch { /* Already closed. */ }
      udp = null
      for (const conn of Array.from(conns.values())) conn.socket.terminate()
      for (const client of Array.from((server?.clients ?? []) as Iterable<WebSocket>)) client.terminate()
      conns.clear()
      peers.clear()
      prompts.clear()
      await new Promise<void>(resolve => server ? server.close(() => resolve()) : resolve())
      server = null
      await work
      deps.onChange()
    },
    share() {
      const path = deps.activePath()
      if (!running || !path) throw new Error('Ouvrez le coffre à partager.')
      const code = createCode()
      share = { id: inviteId(code), key: inviteKey(code), code, expires: Date.now() + SHARE_MS, path }
      broadcast()
      deps.onChange()
      return code
    },
    cancelShare() {
      share = null
      deps.onChange()
    },
    /** Always lands in a new vault. The code alone designates the source. */
    async import(code: string, waitMs = 20000) {
      if (!running) throw new Error('Activez la synchronisation locale.')
      if (normalizeCode(code).length !== 16) throw new Error('Le code comporte 16 caractères.')
      const refused = new Set<string>()
      let unreachable = false
      const deadline = Date.now() + waitMs
      do {
        for (const peer of Array.from(peers.values())) {
          if (!peer.sharing) continue
          for (const [address, entry] of Array.from(peer.addresses)) {
            const target = address + ' ' + entry.port
            if (refused.has(target)) continue
            const result = await importFrom(code, address, entry.port)
            if (typeof result === 'object') return result
            if (result === 'refused') refused.add(target)
            else unreachable = true
          }
        }
        await new Promise(resolve => setTimeout(resolve, 250))
      } while (Date.now() < deadline)
      throw new Error(refused.size
        ? 'Code refusé ou expiré. Générez-en un nouveau sur l’autre appareil.'
        : unreachable ? 'L’autre appareil a été trouvé mais ne répond pas. Autorisez Serenity dans son pare-feu.'
        : 'Aucun partage trouvé. Vérifiez que les deux appareils sont sur le même réseau et que le pare-feu autorise Serenity.')
    },
    /** Replace the local copy with the version shown in the prompt, after a backup. */
    accept(linkId: string) {
      const prompt = prompts.get(linkId)
      const conn = conns.get(linkId)
      if (!prompt || !conn) throw new Error('L’autre appareil n’est plus connecté.')
      conn.accepted = prompt.hash
      conn.send({ t: 'get' })
    },
    dismiss(linkId: string, dismissed = true) {
      const prompt = prompts.get(linkId)
      if (prompt) prompts.set(linkId, { ...prompt, dismissed })
      deps.onChange()
    },
    unlink(linkId: string) {
      conns.get(linkId)?.send({ t: 'unlink' })
      unlinkLocal(linkId)
    },
    refresh,
    tick,
    addPeer,
    state() {
      const active = currentShare()
      return {
        running,
        share: active ? { code: active.code, expires: active.expires } : null,
        links: deps.readLinks().map(link => ({
          id: link.id, device: link.device, path: link.path,
          active: samePath(deps.activePath(), link.path),
          connected: conns.has(link.id),
          pending: prompts.has(link.id),
        })),
        prompt: Array.from(prompts.values()).find(prompt => !prompt.dismissed) ?? null,
      }
    },
  }
  return node
}

export type SyncNode = ReturnType<typeof createSyncNode>
export type SyncState = ReturnType<SyncNode['state']> & { enabled: boolean }
