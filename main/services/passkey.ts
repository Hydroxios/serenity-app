import crypto from 'crypto'

export type PasskeyRecord = {
  id: string
  rpId: string
  rpName?: string
  userId_b64: string
  userName: string
  userDisplayName?: string
  publicKeyPem: string
  privateKeyPem: string
  signCount: number
  createdAt: number
  lastUsedAt?: number
}

export type PasskeyCreateInput = {
  origin: string
  rpId: string
  rpName?: string
  challenge_b64: string
  userId_b64: string
  userName: string
  userDisplayName?: string
}

export type PasskeyGetInput = {
  origin: string
  rpId: string
  challenge_b64: string
}

const PUBLIC_SUFFIX_ONLY = new Set([
  'com', 'net', 'org', 'io', 'dev', 'app', 'fr', 'uk', 'de', 'es', 'it', 'nl', 'be', 'ch', 'ca', 'us',
  'co.uk', 'org.uk', 'gov.uk', 'com.au', 'co.jp', 'com.br', 'gouv.fr', 'edu', 'gov', 'mil',
])

export function isValidRpIdForOrigin(rpId: string, origin: string): boolean {
  const cleanRp = rpId.trim().toLowerCase().replace(/\.+$/, '')
  if (!cleanRp || cleanRp.includes('/') || cleanRp.includes(':') || cleanRp.includes(' ')) return false
  let parsed: URL
  try {
    parsed = new URL(origin)
  } catch {
    return false
  }
  const host = parsed.hostname.toLowerCase().replace(/\.+$/, '')
  const isLocal = host === 'localhost' || host === '127.0.0.1'
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLocal)) {
    return false
  }
  if (cleanRp === host) return true
  if (isLocal || /^(\d{1,3}\.){3}\d{1,3}$/.test(host)) return false
  if (PUBLIC_SUFFIX_ONLY.has(cleanRp)) return false
  return host.endsWith(`.${cleanRp}`)
}

// Minimal RFC 8949 CBOR encoder for WebAuthn COSE keys & attestationObject.
function cborHeader(major: number, length: number): Buffer {
  const mt = major << 5
  if (length < 24) return Buffer.from([mt | length])
  if (length < 0x100) return Buffer.from([mt | 24, length])
  if (length < 0x10000) {
    const b = Buffer.alloc(3)
    b[0] = mt | 25
    b.writeUInt16BE(length, 1)
    return b
  }
  const b = Buffer.alloc(5)
  b[0] = mt | 26
  b.writeUInt32BE(length, 1)
  return b
}

export function encodeCbor(value: unknown): Buffer {
  if (typeof value === 'number' && Number.isInteger(value)) {
    if (value >= 0) return cborHeader(0, value)
    return cborHeader(1, -1 - value)
  }
  if (Buffer.isBuffer(value)) {
    return Buffer.concat([cborHeader(2, value.length), value])
  }
  if (typeof value === 'string') {
    const utf8 = Buffer.from(value, 'utf8')
    return Buffer.concat([cborHeader(3, utf8.length), utf8])
  }
  if (Array.isArray(value)) {
    return Buffer.concat([cborHeader(4, value.length), ...value.map(encodeCbor)])
  }
  if (value instanceof Map) {
    const chunks: Buffer[] = [cborHeader(5, value.size)]
    for (const [k, v] of Array.from(value.entries())) {
      chunks.push(encodeCbor(k), encodeCbor(v))
    }
    return Buffer.concat(chunks)
  }
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
    const chunks: Buffer[] = [cborHeader(5, entries.length)]
    for (const [k, v] of entries) {
      chunks.push(encodeCbor(k), encodeCbor(v))
    }
    return Buffer.concat(chunks)
  }
  throw new Error('Type CBOR non pris en charge.')
}

function encodeCoseEs256PublicKey(publicKey: crypto.KeyObject): Buffer {
  const jwk = publicKey.export({ format: 'jwk' }) as { x?: string; y?: string }
  if (!jwk.x || !jwk.y) throw new Error('Clé publique EC invalide.')
  const x = Buffer.from(jwk.x, 'base64url')
  const y = Buffer.from(jwk.y, 'base64url')
  const map = new Map<number, number | Buffer>([
    [1, 2],   // kty: EC2
    [3, -7],  // alg: ES256
    [-1, 1],  // crv: P-256
    [-2, x],
    [-3, y],
  ])
  return encodeCbor(map)
}

export function createPasskeyCredential(input: PasskeyCreateInput) {
  const rpId = input.rpId.trim().toLowerCase()
  if (!isValidRpIdForOrigin(rpId, input.origin)) {
    throw new Error('Origine ou RP ID invalide pour la création de Passkey.')
  }
  if (!input.challenge_b64 || !input.userId_b64 || !input.userName.trim()) {
    throw new Error('Paramètres WebAuthn incomplets.')
  }

  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  const credentialId = crypto.randomBytes(32)
  const id = credentialId.toString('base64url')
  const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' }).toString()
  const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
  const spkiDer = publicKey.export({ type: 'spki', format: 'der' }) as Buffer
  const coseKey = encodeCoseEs256PublicKey(publicKey)

  const rpIdHash = crypto.createHash('sha256').update(rpId, 'utf8').digest()
  const flags = Buffer.from([0x45]) // UP (0x01) | UV (0x04) | AT (0x40)
  const signCountBuf = Buffer.alloc(4)
  const aaguid = Buffer.alloc(16)
  const credIdLen = Buffer.alloc(2)
  credIdLen.writeUInt16BE(credentialId.length, 0)

  const authenticatorData = Buffer.concat([
    rpIdHash,
    flags,
    signCountBuf,
    aaguid,
    credIdLen,
    credentialId,
    coseKey,
  ])

  const attestationObject = encodeCbor({
    fmt: 'none',
    attStmt: {},
    authData: authenticatorData,
  })

  const clientDataJSON = Buffer.from(JSON.stringify({
    type: 'webauthn.create',
    challenge: input.challenge_b64,
    origin: input.origin,
    crossOrigin: false,
  }), 'utf8')

  const record: PasskeyRecord = {
    id,
    rpId,
    rpName: input.rpName?.trim() || rpId,
    userId_b64: input.userId_b64,
    userName: input.userName.trim(),
    userDisplayName: input.userDisplayName?.trim() || input.userName.trim(),
    publicKeyPem,
    privateKeyPem,
    signCount: 0,
    createdAt: Date.now(),
  }

  return {
    record,
    credential: {
      id,
      rawId: id,
      type: 'public-key' as const,
      authenticatorAttachment: 'platform' as const,
      response: {
        clientDataJSON: clientDataJSON.toString('base64url'),
        attestationObject: attestationObject.toString('base64url'),
        authenticatorData: authenticatorData.toString('base64url'),
        publicKey: spkiDer.toString('base64url'),
        publicKeyAlgorithm: -7,
        transports: ['internal'],
      },
    },
  }
}

export function signPasskeyAssertion(record: PasskeyRecord, input: PasskeyGetInput) {
  const rpId = input.rpId.trim().toLowerCase()
  if (!isValidRpIdForOrigin(rpId, input.origin) || rpId !== record.rpId) {
    throw new Error('Passkey non autorisée pour cette origine.')
  }
  if (!input.challenge_b64) {
    throw new Error('Challenge WebAuthn manquant.')
  }

  const nextSignCount = (record.signCount || 0) + 1
  const rpIdHash = crypto.createHash('sha256').update(rpId, 'utf8').digest()
  const flags = Buffer.from([0x05]) // UP (0x01) | UV (0x04)
  const signCountBuf = Buffer.alloc(4)
  signCountBuf.writeUInt32BE(nextSignCount, 0)
  const authenticatorData = Buffer.concat([rpIdHash, flags, signCountBuf])

  const clientDataJSON = Buffer.from(JSON.stringify({
    type: 'webauthn.get',
    challenge: input.challenge_b64,
    origin: input.origin,
    crossOrigin: false,
  }), 'utf8')
  const clientDataHash = crypto.createHash('sha256').update(clientDataJSON).digest()
  const signedPayload = Buffer.concat([authenticatorData, clientDataHash])
  const signature = crypto.sign('sha256', signedPayload, record.privateKeyPem)

  return {
    nextSignCount,
    assertion: {
      id: record.id,
      rawId: record.id,
      type: 'public-key' as const,
      authenticatorAttachment: 'platform' as const,
      response: {
        clientDataJSON: clientDataJSON.toString('base64url'),
        authenticatorData: authenticatorData.toString('base64url'),
        signature: signature.toString('base64url'),
        userHandle: record.userId_b64,
      },
    },
  }
}

export function verifyPasskeyAssertion(
  publicKeyPem: string,
  assertion: { response: { clientDataJSON: string; authenticatorData: string; signature: string } }
): boolean {
  const authData = Buffer.from(assertion.response.authenticatorData, 'base64url')
  const clientData = Buffer.from(assertion.response.clientDataJSON, 'base64url')
  const clientDataHash = crypto.createHash('sha256').update(clientData).digest()
  const sig = Buffer.from(assertion.response.signature, 'base64url')
  return crypto.verify('sha256', Buffer.concat([authData, clientDataHash]), publicKeyPem, sig)
}
