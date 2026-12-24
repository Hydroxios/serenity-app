import crypto from 'crypto'
import { execFile } from 'child_process'
import { promises as fs } from 'fs'
import path from 'path'
import { promisify } from 'util'
import type { KdfParams, CipherWrap, VaultFile, LegacyVaultFile, LegacyEntry } from '../types'
import type { TotpConfig } from './totp'
import type { PasskeyRecord } from './passkey'
import type { UrlMatchRule } from './urlMatch'


const DEFAULT_KDF: Omit<KdfParams, 'salt_b64'> = {
  type: 'scrypt',
  n: 32768,
  r: 8,
  p: 1,
  key_len: 32,
}

const CIPHER_ALGO = 'aes-256-gcm'
const IV_LENGTH = 12
const TAG_LENGTH = 16
const DATA_AAD = 'serenity-vault-data-v1'
const SCRYPT_MAXMEM = 64 * 1024 * 1024

let currentVaultPath: string | null = null

const execFileAsync = promisify(execFile)

const toWindowsPath = (filePath: string) => {
  const match = filePath.match(/^\/mnt\/([a-zA-Z])\/(.*)$/)
  if (!match) return null
  const drive = match[1].toUpperCase()
  const rest = match[2].replace(/\//g, '\\')
  return `${drive}:\\${rest}`
}

const normalizeWindowsPath = (filePath: string) => {
  const mapped = toWindowsPath(filePath)
  if (mapped) return mapped
  if (filePath.includes('/')) {
    return filePath.replace(/\//g, '\\')
  }
  return filePath
}

const setWindowsHidden = async (filePath: string) => {
  const normalized = normalizeWindowsPath(filePath)
  const escapedPath = normalized.replace(/"/g, '""')
  if (process.platform === 'win32') {
    const systemRoot = process.env.SystemRoot || 'C:\\Windows'
    const attribExe = path.join(systemRoot, 'System32', 'attrib.exe')
    try {
      await execFileAsync(attribExe, ['+h', normalized])
      return normalized
    } catch {
      // Fall back to cmd below.
    }
    await execFileAsync('cmd', ['/c', `attrib +h "${escapedPath}"`])
    return normalized
  }
  await execFileAsync('cmd.exe', ['/c', `attrib +h "${escapedPath}"`])
  return normalized
}

const toB64Url = (value: Buffer) => value.toString('base64url')

const fromB64 = (value: string) => {
  if (value.includes('-') || value.includes('_')) {
    return Buffer.from(value, 'base64url')
  }
  return Buffer.from(value, 'base64')
}

const ensureVaultPath = (overridePath?: string) => {
  const resolved = overridePath ?? currentVaultPath
  if (!resolved) {
    throw new Error('Vault path is not set. Choose a .sv file in background.ts first.')
  }
  return resolved
}

const writeFileAtomic = async (filePath: string, data: string) => {
  await fs.mkdir(path.dirname(filePath), { recursive: true })
  const tempPath = `${filePath}.tmp`
  await fs.writeFile(tempPath, data, 'utf8')
  // On Windows, another process or a synchronization read can hold the file briefly.
  for (let attempt = 0; ; attempt++) {
    try {
      await fs.rename(tempPath, filePath)
      return
    } catch (error) {
      if (attempt >= 20 || !['EPERM', 'EACCES', 'EBUSY'].includes((error as NodeJS.ErrnoException).code || '')) throw error
      await new Promise(resolve => setTimeout(resolve, 10 + attempt * 5))
    }
  }
}

export const hideVaultFile = async (filePath: string) => {
  try {
    if (process.platform === 'win32') {
      return await setWindowsHidden(filePath)
    }
    if (process.platform === 'darwin') {
      await execFileAsync('chflags', ['hidden', filePath])
      return filePath
    }
    if (process.platform === 'linux') {
      const base = path.basename(filePath)
      if (base.startsWith('.')) {
        return filePath
      }
      const hiddenPath = path.join(path.dirname(filePath), `.${base}`)
      await fs.rename(filePath, hiddenPath)
      return hiddenPath
    }
  } catch {
    // Best effort: if hiding fails, keep the original path.
  }
  return filePath
}

const normalizeKdf = (raw: unknown): KdfParams => {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Invalid vault format: missing kdf.')
  }

  const candidate = raw as Partial<KdfParams> & {
    name?: string
    salt?: string
    N?: number
    keyLen?: number
  }

  if (candidate.type === 'scrypt' && candidate.salt_b64 && candidate.n && candidate.r && candidate.p && candidate.key_len) {
    return {
      type: 'scrypt',
      salt_b64: candidate.salt_b64,
      n: candidate.n,
      r: candidate.r,
      p: candidate.p,
      key_len: candidate.key_len,
    }
  }

  if (candidate.name === 'scrypt' && candidate.salt && candidate.N && candidate.r && candidate.p && candidate.keyLen) {
    return {
      type: 'scrypt',
      salt_b64: toB64Url(fromB64(candidate.salt)),
      n: candidate.N,
      r: candidate.r,
      p: candidate.p,
      key_len: candidate.keyLen,
    }
  }

  throw new Error('Invalid vault format: unsupported kdf.')
}

const createVaultFile = (): VaultFile => {
  const salt = toB64Url(crypto.randomBytes(16))
  return {
    version: 1,
    kdf: { ...DEFAULT_KDF, salt_b64: salt },
  }
}

const readVaultFile = async (filePath: string): Promise<VaultFile | LegacyVaultFile> => {
  try {
    const raw = await fs.readFile(filePath, 'utf8')
    return JSON.parse(raw) as VaultFile | LegacyVaultFile
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return createVaultFile()
    }
    throw error
  }
}

type CachedDerivedKey = {
  secretDigest: Buffer
  derivedKey: Buffer
}
const derivedKeyCache = new Map<string, CachedDerivedKey>()
const MAX_CACHED_KEYS = 8

const kdfCacheKey = (kdf: KdfParams) => `${kdf.type}:${kdf.salt_b64}:${kdf.n}:${kdf.r}:${kdf.p}:${kdf.key_len}`

const digestSecret = (secret: string) =>
  crypto.createHash('sha256').update('serenity-kdf-cache-v1:').update(secret, 'utf8').digest()

const rememberDerivedKey = (masterPassword: string | Buffer, kdf: KdfParams, derivedKey: Buffer) => {
  if (Buffer.isBuffer(masterPassword)) return
  const key = kdfCacheKey(kdf)
  const existing = derivedKeyCache.get(key)
  if (existing) {
    existing.derivedKey.fill(0)
    existing.secretDigest.fill(0)
    derivedKeyCache.delete(key)
  } else if (derivedKeyCache.size >= MAX_CACHED_KEYS) {
    const oldest = derivedKeyCache.keys().next().value
    if (oldest) {
      const old = derivedKeyCache.get(oldest)
      old?.derivedKey.fill(0)
      old?.secretDigest.fill(0)
      derivedKeyCache.delete(oldest)
    }
  }
  derivedKeyCache.set(key, {
    secretDigest: digestSecret(masterPassword),
    derivedKey: Buffer.from(derivedKey),
  })
}

export const clearVaultCryptoCache = () => {
  for (const entry of Array.from(derivedKeyCache.values())) {
    entry.derivedKey.fill(0)
    entry.secretDigest.fill(0)
  }
  derivedKeyCache.clear()
}

export const getVaultCryptoCacheSize = () => derivedKeyCache.size

const deriveKey = (masterPassword: string | Buffer, kdf: KdfParams) => {
  if (Buffer.isBuffer(masterPassword)) return masterPassword
  const key = kdfCacheKey(kdf)
  const cached = derivedKeyCache.get(key)
  if (cached) {
    const digest = digestSecret(masterPassword)
    const match = cached.secretDigest.length === digest.length && crypto.timingSafeEqual(cached.secretDigest, digest)
    digest.fill(0)
    if (match) return Buffer.from(cached.derivedKey)
  }
  return crypto.scryptSync(masterPassword, fromB64(kdf.salt_b64), kdf.key_len, {
    N: kdf.n,
    r: kdf.r,
    p: kdf.p,
    maxmem: SCRYPT_MAXMEM,
  })
}

const encryptWithKey = (plaintext: Buffer, key: Buffer, aad?: string): CipherWrap => {
  const iv = crypto.randomBytes(IV_LENGTH)
  const cipher = crypto.createCipheriv(CIPHER_ALGO, key, iv)
  if (aad) {
    cipher.setAAD(Buffer.from(aad, 'utf8'))
  }
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()])
  const tag = cipher.getAuthTag()
  const combined = Buffer.concat([ciphertext, tag])

  return {
    nonce_b64: toB64Url(iv),
    ciphertext_b64: toB64Url(combined),
  }
}

const decryptWithKey = (wrap: CipherWrap, key: Buffer, aad?: string) => {
  const iv = fromB64(wrap.nonce_b64)
  const combined = fromB64(wrap.ciphertext_b64)
  if (combined.length <= TAG_LENGTH) {
    throw new Error('Invalid ciphertext.')
  }
  const ciphertext = combined.subarray(0, combined.length - TAG_LENGTH)
  const tag = combined.subarray(combined.length - TAG_LENGTH)
  const decipher = crypto.createDecipheriv(CIPHER_ALGO, key, iv)
  if (aad) {
    decipher.setAAD(Buffer.from(aad, 'utf8'))
  }
  decipher.setAuthTag(tag)
  return Buffer.concat([decipher.update(ciphertext), decipher.final()])
}

export type Organization = { folder?: string; tags?: string[]; favorite?: boolean }
export type CustomField = { id: string; label: string; value: string; hidden?: boolean }
type Snapshot = { versionId: string; savedAt: number; url: string; username?: string; password: string }
type VaultEntryRecord = Organization & {
  id: string
  username?: string
  password: string
  urls?: string[]
  matchRule?: UrlMatchRule
  totp?: TotpConfig
  notes?: string
  fields?: CustomField[]
  history?: Snapshot[]
}
export type TotpEntryRecord = {
  id: string
  issuer: string
  account?: string
  url?: string
  totp: TotpConfig
  createdAt: number
}
export type SecureNoteRecord = Organization & {
  id: string
  title: string
  content: string
  fields?: CustomField[]
  createdAt: number
  updatedAt: number
}
export type PaymentCardRecord = Organization & {
  id: string
  label: string
  holder?: string
  number: string
  expMonth?: string
  expYear?: string
  cvv?: string
  brand?: string
  notes?: string
  createdAt: number
  updatedAt: number
}
export type IdentityRecord = Organization & {
  id: string
  label: string
  firstName?: string
  lastName?: string
  email?: string
  phone?: string
  address?: string
  city?: string
  postalCode?: string
  country?: string
  company?: string
  idNumber?: string
  notes?: string
  createdAt: number
  updatedAt: number
}
export type AttachmentRecord = Organization & {
  id: string
  name: string
  mimeType: string
  size: number
  sha256: string
  data_b64: string
  createdAt: number
}
type Deleted = { url: string; entry: VaultEntryRecord; deletedAt: number }
type VaultEntries = Record<string, VaultEntryRecord[]>
const retention = 30 * 86400000
const MAX_ATTACHMENT_BYTES = 2 * 1024 * 1024
const RECOVERY_AAD = 'serenity-recovery-wrap-v1'

function sanitizeFields(raw: unknown): CustomField[] {
  if (!Array.isArray(raw)) return []
  const result: CustomField[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const candidate = item as Partial<CustomField>
    const label = typeof candidate.label === 'string' ? candidate.label.trim() : ''
    const value = typeof candidate.value === 'string' ? candidate.value : ''
    if (!label && !value) continue
    result.push({
      id: typeof candidate.id === 'string' && candidate.id.trim() ? candidate.id.trim() : crypto.randomUUID(),
      label: label || 'Champ',
      value,
      hidden: candidate.hidden === true,
    })
  }
  return result
}

export function detectCardBrand(digits: string): string {
  if (/^4/.test(digits)) return 'Visa'
  if (/^(5[1-5]|2[2-7])/.test(digits)) return 'Mastercard'
  if (/^3[47]/.test(digits)) return 'Amex'
  if (/^6(?:011|5)/.test(digits)) return 'Discover'
  return 'Carte'
}

function deriveRecoveryWrapKey(recoveryKey: string, kdf: KdfParams): Buffer {
  const normalized = recoveryKey.toUpperCase().replace(/[^0-9A-F]/g, '')
  if (normalized.length !== 32) {
    throw new Error('Format de clé de récupération invalide (32 caractères hexadécimaux attendus).')
  }
  const salt = crypto.createHash('sha256').update(`serenity-recovery-v1:${kdf.salt_b64}`).digest()
  return crypto.scryptSync(normalized, salt, kdf.key_len, {
    N: kdf.n,
    r: kdf.r,
    p: kdf.p,
    maxmem: SCRYPT_MAXMEM,
  })
}

function sanitizeTotp(raw: unknown): TotpConfig | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const candidate = raw as Partial<TotpConfig>
  if (typeof candidate.secret !== 'string' || !candidate.secret.trim()) return undefined
  const algorithm = candidate.algorithm === 'SHA256' || candidate.algorithm === 'SHA512' ? candidate.algorithm : 'SHA1'
  const digits = typeof candidate.digits === 'number' && Number.isInteger(candidate.digits) && candidate.digits >= 6 && candidate.digits <= 8 ? candidate.digits : 6
  const period = typeof candidate.period === 'number' && Number.isInteger(candidate.period) && candidate.period >= 15 && candidate.period <= 120 ? candidate.period : 30
  return { secret: candidate.secret.trim().toUpperCase(), algorithm, digits, period }
}

export function organization(input: Organization) {
  const tags = Array.isArray(input.tags) ? input.tags.filter(tag => typeof tag === 'string').map(tag => tag.trim()).filter(Boolean) : []
  return {
    folder: typeof input.folder === 'string' ? input.folder.trim() : '',
    tags: Array.from(new Set(tags)),
    favorite: input.favorite === true,
  }
}

const MULTI_TLDS = new Set([
  'co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'me.uk', 'com.au', 'net.au', 'org.au', 'gov.au',
  'co.jp', 'ne.jp', 'or.jp', 'go.jp', 'com.br', 'net.br', 'org.br', 'gov.br',
  'co.nz', 'org.nz', 'co.za', 'co.in', 'com.mx', 'com.cn', 'com.tw', 'com.sg',
  'com.hk', 'co.kr', 'co.il', 'gouv.fr', 'asso.fr', 'com.es', 'com.tr', 'com.ar', 'com.pl',
])

function cleanMatchRule(raw: unknown): UrlMatchRule | undefined {
  if (raw === 'base-domain' || raw === 'host' || raw === 'exact' || raw === 'never') return raw
  return undefined
}

function cleanExtraUrls(raw: unknown, primary?: string): string[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>(primary ? [primary.trim().toLowerCase()] : [])
  const out: string[] = []
  for (const v of raw) {
    if (typeof v !== 'string') continue
    const t = v.trim()
    if (!t || seen.has(t.toLowerCase())) continue
    seen.add(t.toLowerCase())
    out.push(t)
  }
  return out
}

function vaultUrlBaseDomain(hostname: string): string {
  const host = hostname.toLowerCase().replace(/\.+$/, '')
  if (!host || host === 'localhost' || host === '127.0.0.1' || /^(\d{1,3}\.){3}\d{1,3}$/.test(host) || host.includes(':')) return host
  const parts = host.split('.').filter(Boolean)
  if (parts.length <= 2) return host
  const lastTwo = `${parts[parts.length - 2]}.${parts[parts.length - 1]}`
  return MULTI_TLDS.has(lastTwo) && parts.length >= 3 ? `${parts[parts.length - 3]}.${lastTwo}` : lastTwo
}

function vaultMatchesUrl(storedRaw: string, targetRaw: string, rule: UrlMatchRule = 'base-domain'): boolean {
  if (rule === 'never') return false
  let stored: URL
  let target: URL
  try {
    stored = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(storedRaw.trim()) ? storedRaw.trim() : `https://${storedRaw.trim()}`)
    target = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(targetRaw.trim()) ? targetRaw.trim() : `https://${targetRaw.trim()}`)
  } catch {
    return storedRaw.trim().toLowerCase() === targetRaw.trim().toLowerCase()
  }
  const sh = stored.hostname.toLowerCase()
  const th = target.hostname.toLowerCase()
  const isLocal = (h: string) => h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '[::1]'
  const isIp = (h: string) => /^(\d{1,3}\.){3}\d{1,3}$/.test(h.replace(/^\[|\]$/g, '')) || h.includes(':')
  if (stored.protocol === 'https:' && target.protocol === 'http:' && !isLocal(th)) return false
  if (rule === 'exact') {
    if (stored.origin !== target.origin) return false
    const sp = stored.pathname.replace(/\/+$/, '')
    const tp = target.pathname.replace(/\/+$/, '')
    return !sp || tp === sp || tp.startsWith(`${sp}/`)
  }
  if (isLocal(sh) || isIp(sh) || isLocal(th) || isIp(th)) return sh === th && stored.port === target.port
  if (rule === 'host') return sh === th
  return vaultUrlBaseDomain(sh) === vaultUrlBaseDomain(th)
}

function entryMatchesTargetUrl(primaryUrl: string, entry: VaultEntryRecord, targetUrl: string): boolean {
  const rule = entry.matchRule ?? 'base-domain'
  if (rule === 'never') return false
  if (vaultMatchesUrl(primaryUrl, targetUrl, rule)) return true
  return (entry.urls ?? []).some((alt) => vaultMatchesUrl(alt, targetUrl, rule))
}

const encryptData = (
  entries: VaultEntries,
  trash: Deleted[],
  totps: TotpEntryRecord[],
  notes: SecureNoteRecord[],
  cards: PaymentCardRecord[],
  identities: IdentityRecord[],
  attachments: AttachmentRecord[],
  passkeys: PasskeyRecord[],
  masterKey: Buffer
) => {
  const payload = Buffer.from(JSON.stringify({
    entries,
    trash,
    ...(totps.length ? { totps } : {}),
    ...(notes.length ? { notes } : {}),
    ...(cards.length ? { cards } : {}),
    ...(identities.length ? { identities } : {}),
    ...(attachments.length ? { attachments } : {}),
    ...(passkeys.length ? { passkeys } : {}),
  }), 'utf8')
  return encryptWithKey(payload, masterKey, DATA_AAD)
}

const decryptData = (wrap: CipherWrap, masterKey: Buffer) => {
  const payload = decryptWithKey(wrap, masterKey, DATA_AAD)
  const parsed = JSON.parse(payload.toString('utf8')) as {
    trash?: Deleted[]
    totps?: TotpEntryRecord[]
    notes?: SecureNoteRecord[]
    cards?: PaymentCardRecord[]
    identities?: IdentityRecord[]
    attachments?: AttachmentRecord[]
    passkeys?: PasskeyRecord[]
    entries?: Record<string, VaultEntryRecord[] | VaultEntryRecord | string | string[]>
  }
  const rawEntries = parsed.entries ?? {}
  const normalized: VaultEntries = Object.create(null)
  let changed = false
  for (const [url, entry] of Object.entries(rawEntries)) {
    if (Array.isArray(entry)) {
      const list: VaultEntryRecord[] = []
      for (const item of entry) {
        if (typeof item === 'string') {
          list.push({ id: crypto.randomUUID(), password: item })
          changed = true
        } else if (item && typeof item.password === 'string') {
          const id = typeof item.id === 'string' ? item.id : crypto.randomUUID()
          if (id !== item.id) changed = true
          const totp = sanitizeTotp(item.totp)
          const fields = sanitizeFields(item.fields)
          const itemNotes = typeof item.notes === 'string' && item.notes.trim() ? item.notes : undefined
          const extraUrls = cleanExtraUrls(item.urls, url)
          const matchRule = cleanMatchRule(item.matchRule)
          list.push({
            ...organization(item),
            ...(extraUrls.length ? { urls: extraUrls } : {}),
            ...(matchRule ? { matchRule } : {}),
            ...(totp ? { totp } : {}),
            ...(itemNotes ? { notes: itemNotes } : {}),
            ...(fields.length ? { fields } : {}),
            history: item.history,
            id,
            username: typeof item.username === 'string' ? item.username : undefined,
            password: item.password,
          })
        }
      }
      if (list.length) {
        normalized[url] = list
      }
      continue
    }

    if (typeof entry === 'string') {
      normalized[url] = [{ id: crypto.randomUUID(), password: entry }]
      changed = true
    } else if (entry && typeof entry.password === 'string') {
      const id = typeof entry.id === 'string' ? entry.id : crypto.randomUUID()
      if (id !== entry.id) changed = true
      normalized[url] = [
        {
          id,
          username: typeof entry.username === 'string' ? entry.username : undefined,
          password: entry.password,
        },
      ]
      changed = true
    }
  }
  const trash = (parsed.trash ?? []).filter(item => item.deletedAt + retention > Date.now())
  const totps: TotpEntryRecord[] = []
  if (Array.isArray(parsed.totps)) {
    for (const item of parsed.totps) {
      if (!item || typeof item !== 'object') continue
      const cleanTotp = sanitizeTotp(item.totp)
      const issuer = typeof item.issuer === 'string' ? item.issuer.trim() : ''
      if (!cleanTotp || !issuer) continue
      totps.push({
        id: typeof item.id === 'string' && item.id.trim() ? item.id.trim() : crypto.randomUUID(),
        issuer,
        account: typeof item.account === 'string' && item.account.trim() ? item.account.trim() : undefined,
        url: typeof item.url === 'string' && item.url.trim() ? item.url.trim() : undefined,
        totp: cleanTotp,
        createdAt: typeof item.createdAt === 'number' ? item.createdAt : Date.now(),
      })
    }
  }
  const notes: SecureNoteRecord[] = []
  if (Array.isArray(parsed.notes)) {
    for (const item of parsed.notes) {
      if (!item || typeof item !== 'object') continue
      const title = typeof item.title === 'string' ? item.title.trim() : ''
      if (!title) continue
      const fields = sanitizeFields(item.fields)
      notes.push({
        ...organization(item),
        id: typeof item.id === 'string' && item.id.trim() ? item.id.trim() : crypto.randomUUID(),
        title,
        content: typeof item.content === 'string' ? item.content : '',
        ...(fields.length ? { fields } : {}),
        createdAt: typeof item.createdAt === 'number' ? item.createdAt : Date.now(),
        updatedAt: typeof item.updatedAt === 'number' ? item.updatedAt : Date.now(),
      })
    }
  }
  const cards: PaymentCardRecord[] = []
  if (Array.isArray(parsed.cards)) {
    for (const item of parsed.cards) {
      if (!item || typeof item !== 'object') continue
      const label = typeof item.label === 'string' ? item.label.trim() : ''
      const number = typeof item.number === 'string' ? item.number.replace(/\D/g, '') : ''
      if (!label || !number) continue
      cards.push({
        ...organization(item),
        id: typeof item.id === 'string' && item.id.trim() ? item.id.trim() : crypto.randomUUID(),
        label,
        holder: typeof item.holder === 'string' && item.holder.trim() ? item.holder.trim() : undefined,
        number,
        expMonth: typeof item.expMonth === 'string' && item.expMonth.trim() ? item.expMonth.trim() : undefined,
        expYear: typeof item.expYear === 'string' && item.expYear.trim() ? item.expYear.trim() : undefined,
        cvv: typeof item.cvv === 'string' && item.cvv.trim() ? item.cvv.trim() : undefined,
        brand: typeof item.brand === 'string' && item.brand.trim() ? item.brand.trim() : detectCardBrand(number),
        notes: typeof item.notes === 'string' && item.notes.trim() ? item.notes : undefined,
        createdAt: typeof item.createdAt === 'number' ? item.createdAt : Date.now(),
        updatedAt: typeof item.updatedAt === 'number' ? item.updatedAt : Date.now(),
      })
    }
  }
  const identities: IdentityRecord[] = []
  if (Array.isArray(parsed.identities)) {
    for (const item of parsed.identities) {
      if (!item || typeof item !== 'object') continue
      const label = typeof item.label === 'string' ? item.label.trim() : ''
      if (!label) continue
      identities.push({
        ...organization(item),
        id: typeof item.id === 'string' && item.id.trim() ? item.id.trim() : crypto.randomUUID(),
        label,
        firstName: typeof item.firstName === 'string' && item.firstName.trim() ? item.firstName.trim() : undefined,
        lastName: typeof item.lastName === 'string' && item.lastName.trim() ? item.lastName.trim() : undefined,
        email: typeof item.email === 'string' && item.email.trim() ? item.email.trim() : undefined,
        phone: typeof item.phone === 'string' && item.phone.trim() ? item.phone.trim() : undefined,
        address: typeof item.address === 'string' && item.address.trim() ? item.address.trim() : undefined,
        city: typeof item.city === 'string' && item.city.trim() ? item.city.trim() : undefined,
        postalCode: typeof item.postalCode === 'string' && item.postalCode.trim() ? item.postalCode.trim() : undefined,
        country: typeof item.country === 'string' && item.country.trim() ? item.country.trim() : undefined,
        company: typeof item.company === 'string' && item.company.trim() ? item.company.trim() : undefined,
        idNumber: typeof item.idNumber === 'string' && item.idNumber.trim() ? item.idNumber.trim() : undefined,
        notes: typeof item.notes === 'string' && item.notes.trim() ? item.notes : undefined,
        createdAt: typeof item.createdAt === 'number' ? item.createdAt : Date.now(),
        updatedAt: typeof item.updatedAt === 'number' ? item.updatedAt : Date.now(),
      })
    }
  }
  const attachments: AttachmentRecord[] = []
  if (Array.isArray(parsed.attachments)) {
    for (const item of parsed.attachments) {
      if (!item || typeof item !== 'object') continue
      const name = typeof item.name === 'string' ? item.name.trim() : ''
      const data_b64 = typeof item.data_b64 === 'string' ? item.data_b64 : ''
      if (!name || !data_b64) continue
      attachments.push({
        ...organization(item),
        id: typeof item.id === 'string' && item.id.trim() ? item.id.trim() : crypto.randomUUID(),
        name,
        mimeType: typeof item.mimeType === 'string' && item.mimeType.trim() ? item.mimeType.trim() : 'application/octet-stream',
        size: typeof item.size === 'number' ? item.size : Buffer.from(data_b64, 'base64').length,
        sha256: typeof item.sha256 === 'string' ? item.sha256 : '',
        data_b64,
        createdAt: typeof item.createdAt === 'number' ? item.createdAt : Date.now(),
      })
    }
  }
  const passkeys: PasskeyRecord[] = []
  if (Array.isArray(parsed.passkeys)) {
    for (const item of parsed.passkeys) {
      if (!item || typeof item !== 'object') continue
      if (typeof item.id !== 'string' || typeof item.rpId !== 'string' || typeof item.privateKeyPem !== 'string' || typeof item.publicKeyPem !== 'string') continue
      passkeys.push({
        id: item.id,
        rpId: item.rpId.trim().toLowerCase(),
        rpName: typeof item.rpName === 'string' ? item.rpName.trim() : item.rpId,
        userId_b64: typeof item.userId_b64 === 'string' ? item.userId_b64 : '',
        userName: typeof item.userName === 'string' ? item.userName : '',
        userDisplayName: typeof item.userDisplayName === 'string' ? item.userDisplayName : undefined,
        publicKeyPem: item.publicKeyPem,
        privateKeyPem: item.privateKeyPem,
        signCount: typeof item.signCount === 'number' ? item.signCount : 0,
        createdAt: typeof item.createdAt === 'number' ? item.createdAt : Date.now(),
        lastUsedAt: typeof item.lastUsedAt === 'number' ? item.lastUsedAt : undefined,
      })
    }
  }
  return { entries: normalized, trash, totps, notes, cards, identities, attachments, passkeys, changed, expired: trash.length !== (parsed.trash?.length ?? 0) }
}

const decryptLegacyEntry = (entry: LegacyEntry, masterPassword: string | Buffer, url: string, kdf: KdfParams) => {
  const key = deriveKey(masterPassword, kdf)
  const iv = fromB64(entry.iv)
  const tag = fromB64(entry.tag)
  const ciphertext = fromB64(entry.ciphertext)
  const decipher = crypto.createDecipheriv(CIPHER_ALGO, key, iv)
  decipher.setAAD(Buffer.from(url, 'utf8'))
  decipher.setAuthTag(tag)
  const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()])
  return plaintext.toString('utf8')
}

const serializeVault = (vault: VaultFile) => JSON.stringify(vault, null, 2)

export const setVaultPath = (filePath: string) => {
  if (currentVaultPath !== filePath) clearVaultCryptoCache()
  currentVaultPath = filePath
}

export const getVaultPath = () => currentVaultPath

export const ensureVaultFile = async (filePath?: string) => {
  const vaultPath = ensureVaultPath(filePath)
  try {
    await fs.access(vaultPath)
    return
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw error
    }
  }

  const vault = createVaultFile()
  await writeFileAtomic(vaultPath, serializeVault(vault))
}

export const getVaultStatus = async (filePath?: string) => {
  const vaultPath = ensureVaultPath(filePath)
  try {
    await fs.access(vaultPath)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return { exists: false, hasMaster: false }
    }
    throw error
  }

  const raw = await readVaultFile(vaultPath)
  if (!raw || ![1, 2].includes(raw.version)) {
    throw new Error('Invalid vault format.')
  }

  const hasMaster = Boolean((raw as VaultFile).master_key_wrap)
  const hasRecovery = Boolean((raw as VaultFile).recovery_key_wrap)
  return { exists: true, hasMaster, hasRecovery }
}

const loadVault = async (filePath?: string) => {
  const vaultPath = ensureVaultPath(filePath)
  const raw = await readVaultFile(vaultPath)
  if (!raw || ![1, 2].includes(raw.version)) {
    throw new Error('Invalid vault format.')
  }

  const hasLegacyEntries = typeof (raw as LegacyVaultFile).entries === 'object'
  const kdf = normalizeKdf((raw as VaultFile).kdf ?? (raw as LegacyVaultFile).kdf)

  return {
    vaultPath,
    version: raw.version,
    trash: [] as Deleted[],
    totps: [] as TotpEntryRecord[],
    notes: [] as SecureNoteRecord[],
    cards: [] as PaymentCardRecord[],
    identities: [] as IdentityRecord[],
    attachments: [] as AttachmentRecord[],
    passkeys: [] as PasskeyRecord[],
    kdf,
    master_key_wrap: (raw as VaultFile).master_key_wrap,
    recovery_key_wrap: (raw as VaultFile).recovery_key_wrap,
    data: (raw as VaultFile).data,
    legacyEntries: hasLegacyEntries ? (raw as LegacyVaultFile).entries ?? {} : null,
  }
}

type LoadedVault = Awaited<ReturnType<typeof loadVault>>

export const verifyOrInitializeMasterPassword = serializeWrite(async (
  masterPassword: string | Buffer,
  filePath?: string
) => {
  if (!masterPassword) {
    throw new Error('Master password is required.')
  }

  const vault = await loadVault(filePath)
  const derivedKey = deriveKey(masterPassword, vault.kdf)

  let masterKey: Buffer
  let initialized = false

  if (vault.master_key_wrap) {
    masterKey = decryptWithKey(vault.master_key_wrap, derivedKey)
    rememberDerivedKey(masterPassword, vault.kdf, derivedKey)
  } else {
    masterKey = crypto.randomBytes(32)
    vault.master_key_wrap = encryptWithKey(masterKey, derivedKey)
    rememberDerivedKey(masterPassword, vault.kdf, derivedKey)
    initialized = true
  }

  let entries: VaultEntries = Object.create(null)
  let changed = initialized
  if (vault.data) {
    const decoded = decryptData(vault.data, masterKey)
    vault.trash = decoded.trash
    vault.totps = decoded.totps
    vault.notes = decoded.notes
    vault.cards = decoded.cards
    vault.identities = decoded.identities
    vault.attachments = decoded.attachments
    vault.passkeys = decoded.passkeys
    entries = decoded.entries
    changed = changed || decoded.changed || decoded.expired
  }

  if (vault.legacyEntries) {
    const migrated: VaultEntries = Object.create(null)
    for (const [url, entry] of Object.entries(vault.legacyEntries)) {
      migrated[url] = [
        {
          id: crypto.randomUUID(),
          username: undefined,
          password: decryptLegacyEntry(entry, masterPassword, url, vault.kdf),
        },
      ]
    }
    Object.assign(entries, migrated)
    changed = true
  }

  if (changed) {
    await saveEntries(entries, masterKey, vault)
  }

  return { initialized }
})

export const changeMasterPassword = serializeWrite(async (
  currentPassword: string,
  newPassword: string,
  filePath?: string
) => {
  if (!currentPassword || !newPassword) {
    throw new Error('Current and new passwords are required.')
  }
  if (currentPassword === newPassword) {
    throw new Error('New password must be different.')
  }

  const { entries, vault } = await getEntries(currentPassword, filePath)
  clearVaultCryptoCache()
  const newDerivedKey = deriveKey(newPassword, vault.kdf)
  const newMasterKey = crypto.randomBytes(32)
  vault.master_key_wrap = encryptWithKey(newMasterKey, newDerivedKey)
  vault.recovery_key_wrap = undefined
  await saveEntries(entries, newMasterKey, vault)
  rememberDerivedKey(newPassword, vault.kdf, newDerivedKey)
})

export const generateRecoveryKey = serializeWrite(async (
  masterPassword: string | Buffer,
  filePath?: string
) => {
  const { entries, masterKey, vault } = await getEntries(masterPassword, filePath)
  const rawHex = crypto.randomBytes(16).toString('hex').toUpperCase()
  const formatted = rawHex.match(/.{1,4}/g)!.join('-')
  const wrapKey = deriveRecoveryWrapKey(formatted, vault.kdf)
  try {
    vault.recovery_key_wrap = encryptWithKey(masterKey, wrapKey, RECOVERY_AAD)
    await saveEntries(entries, masterKey, vault)
    return formatted
  } finally {
    wrapKey.fill(0)
  }
})

export const revokeRecoveryKey = serializeWrite(async (
  masterPassword: string | Buffer,
  filePath?: string
) => {
  const { entries, masterKey, vault } = await getEntries(masterPassword, filePath)
  vault.recovery_key_wrap = undefined
  await saveEntries(entries, masterKey, vault)
})

export const recoverVaultWithKey = serializeWrite(async (
  recoveryKey: string,
  newMasterPassword: string,
  filePath?: string
) => {
  if (!recoveryKey.trim()) throw new Error('Clé de récupération requise.')
  if (!newMasterPassword || newMasterPassword.length < 4) {
    throw new Error('Nouveau mot de passe maître requis.')
  }
  const vault = await loadVault(filePath)
  if (!vault.recovery_key_wrap) {
    throw new Error('Aucune clé de récupération n’est configurée pour ce coffre.')
  }
  const wrapKey = deriveRecoveryWrapKey(recoveryKey, vault.kdf)
  let oldMasterKey: Buffer
  try {
    oldMasterKey = decryptWithKey(vault.recovery_key_wrap, wrapKey, RECOVERY_AAD)
  } catch {
    throw new Error('Clé de récupération invalide.')
  } finally {
    wrapKey.fill(0)
  }

  let entries: VaultEntries = Object.create(null)
  if (vault.data) {
    const decoded = decryptData(vault.data, oldMasterKey)
    vault.trash = decoded.trash
    vault.totps = decoded.totps
    vault.notes = decoded.notes
    vault.cards = decoded.cards
    vault.identities = decoded.identities
    vault.attachments = decoded.attachments
    vault.passkeys = decoded.passkeys
    entries = decoded.entries
  }

  clearVaultCryptoCache()
  const newDerivedKey = deriveKey(newMasterPassword, vault.kdf)
  const newMasterKey = crypto.randomBytes(32)
  vault.master_key_wrap = encryptWithKey(newMasterKey, newDerivedKey)
  vault.recovery_key_wrap = undefined
  await saveEntries(entries, newMasterKey, vault)
  rememberDerivedKey(newMasterPassword, vault.kdf, newDerivedKey)
  return { recovered: true }
})

const getEntries = async (masterPassword: string | Buffer, filePath?: string) => {
  const vault = await loadVault(filePath)
  if (!vault.master_key_wrap) {
    throw new Error('Master password not initialized.')
  }

  const derivedKey = deriveKey(masterPassword, vault.kdf)
  const masterKey = decryptWithKey(vault.master_key_wrap, derivedKey)
  rememberDerivedKey(masterPassword, vault.kdf, derivedKey)
  let entries: VaultEntries = Object.create(null)
  let changed = false
  if (vault.data) {
    const decoded = decryptData(vault.data, masterKey)
    vault.trash = decoded.trash
    vault.totps = decoded.totps
    vault.notes = decoded.notes
    vault.cards = decoded.cards
    vault.identities = decoded.identities
    vault.attachments = decoded.attachments
    vault.passkeys = decoded.passkeys
    entries = decoded.entries
    changed = decoded.changed
  }

  if (vault.legacyEntries) {
    const migrated: VaultEntries = Object.create(null)
    for (const [url, entry] of Object.entries(vault.legacyEntries)) {
      migrated[url] = [
        {
          id: crypto.randomUUID(),
          username: undefined,
          password: decryptLegacyEntry(entry, masterPassword, url, vault.kdf),
        },
      ]
    }
    Object.assign(entries, migrated)
    changed = true
  }

  if (changed) {
    await saveEntries(entries, masterKey, vault)
  }

  return { entries, masterKey, vault }
}

export async function verifiedKey(password: string | Buffer, path: string) {
  const { vault } = await getEntries(password, path)
  return deriveKey(password, vault.kdf)
}

export async function auditVault(password: string | Buffer, online: boolean, signal: AbortSignal) {
  const { entries } = await getEntries(password)
  signal.throwIfAborted()
  const { audit } = await import('./audit')
  return audit(entries, online, signal)
}

// Serialize read/modify/write cycles from Electron and the browser extension.
let writes: Promise<void> = Promise.resolve()
function serializeWrite<A extends unknown[], R>(operation: (...args: A) => Promise<R>) {
  return (...args: A) => {
    const path = currentVaultPath
    const next = writes.then(() => {
      if (currentVaultPath !== path) throw new Error('Le coffre actif a changé.')
      return operation(...args)
    })
    writes = next.then(() => {}, () => {})
    return next
  }
}

// Older clients cannot preserve history or trash. Never replace a migrated
// vault with a v1 snapshot during automatic synchronization.
// The current file is always backed up first, and never replaced if it changed meanwhile.
export const saveRemoteSnapshot = serializeWrite(async (vaultPath: string, data: Buffer, options: { expected?: string; backupDir?: string } = {}) => {
  const snapshot = JSON.parse(data.toString('utf8')) as VaultFile
  if (![1, 2].includes(snapshot?.version) || !snapshot.kdf) throw new Error('Format de coffre inconnu.')
  if (snapshot.version === 1 && (await readVaultFile(vaultPath)).version === 2) {
    throw new Error('Mettez les autres appareils à jour vers Serenity 1.2 avant de synchroniser.')
  }
  const current = await fs.readFile(vaultPath)
  if (options.expected && crypto.createHash('sha256').update(current).digest('hex') !== options.expected) {
    throw new Error('Le coffre a changé pendant la synchronisation.')
  }
  if (options.backupDir) await backupVault(vaultPath, current, options.backupDir)
  await writeFileAtomic(vaultPath, data.toString('utf8'))
})

// Keeps the 30 latest copies, plus the first of each day for the last 30 days with one.
export async function backupVault(vaultPath: string, data: Buffer, backupDir: string) {
  const id = crypto.createHash('sha256').update(vaultPath.toLowerCase()).digest('hex').slice(0, 8)
  const prefix = `${path.basename(vaultPath, '.sv').replace(/^\.+/, '')}-${id}-`
  await fs.mkdir(backupDir, { recursive: true })
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  await fs.writeFile(path.join(backupDir, `${prefix}${stamp}-${crypto.randomBytes(2).toString('hex')}.sv`), data, { flag: 'wx' })
  const copies = (await fs.readdir(backupDir)).filter(name => name.startsWith(prefix) && name.endsWith('.sv')).sort()
  const firsts = new Map<string, string>()
  for (const name of copies) {
    const day = name.slice(prefix.length, prefix.length + 10)
    if (!firsts.has(day)) firsts.set(day, name)
  }
  const keep = new Set([...copies.slice(-30), ...Array.from(firsts.values()).slice(-30)])
  for (const name of copies) if (!keep.has(name)) await fs.unlink(path.join(backupDir, name))
}

// Network imports land in a new file. An existing vault is never overwritten.
export async function writeImportedVault(directory: string, name: string, data: Buffer) {
  const base = name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-').replace(/^[. ]+|[. ]+$/g, '').slice(0, 60) || 'Coffre'
  await fs.mkdir(directory, { recursive: true })
  for (let index = 1; index < 1000; index++) {
    const target = path.join(directory, `${base}${index > 1 ? ' ' + index : ''}.sv`)
    try {
      await fs.writeFile(target, data, { flag: 'wx' })
      return target
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
  }
  throw new Error('Impossible de créer le coffre importé.')
}

const saveEntries = async (
  entries: VaultEntries,
  masterKey: Buffer,
  vault: LoadedVault
) => {
  const extended = vault.trash.length > 0 || vault.totps.length > 0 || vault.notes.length > 0 || vault.cards.length > 0
    || vault.identities.length > 0 || vault.attachments.length > 0 || vault.passkeys.length > 0
    || Object.values(entries).some(list =>
      list.some(item => item.folder || item.favorite || item.tags?.length || item.history?.length || item.totp || item.notes || item.fields?.length || item.urls?.length || (item.matchRule && item.matchRule !== 'base-domain')))
  const normalized: VaultFile = {
    version: extended ? 2 : vault.version,
    kdf: vault.kdf,
    master_key_wrap: vault.master_key_wrap,
    recovery_key_wrap: vault.recovery_key_wrap,
    data: encryptData(entries, vault.trash, vault.totps, vault.notes, vault.cards, vault.identities, vault.attachments, vault.passkeys, masterKey),
  }

  await writeFileAtomic(vault.vaultPath, serializeVault(normalized))
}

export const savePasswordForUrl = serializeWrite(async (
  url: string,
  password: string,
  masterPassword: string | Buffer,
  filePath?: string,
  username?: string,
  metadata: Organization & { notes?: string; fields?: CustomField[]; urls?: string[]; matchRule?: UrlMatchRule } = {},
  totp?: TotpConfig
) => {
  if (!url.trim()) {
    throw new Error('URL must not be empty.')
  }

  const { entries, masterKey, vault } = await getEntries(masterPassword, filePath)
  const list = entries[url] ?? []
  const id = crypto.randomUUID()
  const cleanTotp = sanitizeTotp(totp)
  const cleanFields = sanitizeFields(metadata.fields)
  const cleanNotes = typeof metadata.notes === 'string' && metadata.notes.trim() ? metadata.notes : undefined
  const extraUrls = cleanExtraUrls(metadata.urls, url)
  const matchRule = cleanMatchRule(metadata.matchRule)
  list.push({
    id,
    username,
    password,
    ...organization(metadata),
    ...(extraUrls.length ? { urls: extraUrls } : {}),
    ...(matchRule ? { matchRule } : {}),
    ...(cleanTotp ? { totp: cleanTotp } : {}),
    ...(cleanNotes ? { notes: cleanNotes } : {}),
    ...(cleanFields.length ? { fields: cleanFields } : {}),
  })
  entries[url] = list
  await saveEntries(entries, masterKey, vault)
  return id
})

const findEntryById = (entries: VaultEntries, entryId: string) => {
  for (const [url, list] of Object.entries(entries)) {
    const match = list.find((item) => item.id === entryId)
    if (match) {
      return { url, entry: match }
    }
  }
  return null
}

export const getEntryById = async (
  entryId: string,
  masterPassword: string | Buffer,
  filePath?: string
) => {
  const { entries } = await getEntries(masterPassword, filePath)
  const match = findEntryById(entries, entryId)
  if (!match) return null
  return {
    ...organization(match.entry),
    ...(match.entry.urls?.length ? { urls: match.entry.urls } : {}),
    ...(match.entry.matchRule ? { matchRule: match.entry.matchRule } : {}),
    ...(match.entry.totp ? { totp: match.entry.totp } : {}),
    ...(match.entry.notes ? { notes: match.entry.notes } : {}),
    ...(match.entry.fields?.length ? { fields: match.entry.fields } : {}),
    id: entryId,
    url: match.url,
    username: match.entry.username,
    password: match.entry.password,
  }
}

export const getTotpConfigForEntry = async (
  entryId: string,
  masterPassword: string | Buffer,
  filePath?: string
) => {
  const { entries } = await getEntries(masterPassword, filePath)
  const match = findEntryById(entries, entryId)
  if (!match || !match.entry.totp) return null
  return { url: match.url, totp: match.entry.totp }
}

export const updateEntryById = serializeWrite(async (
  entryId: string,
  data: Organization & { url: string; urls?: string[]; matchRule?: UrlMatchRule; username?: string; password: string; totp?: TotpConfig | null; notes?: string | null; fields?: CustomField[] },
  masterPassword: string | Buffer,
  filePath?: string
) => {
  const { entries, masterKey, vault } = await getEntries(masterPassword, filePath)
  const match = findEntryById(entries, entryId)
  if (!match) {
    throw new Error('Entry not found.')
  }

  const fromUrl = match.url
  const toUrl = data.url.trim()
  if (!toUrl) {
    throw new Error('URL must not be empty.')
  }

  if (fromUrl !== toUrl || data.username !== match.entry.username || data.password !== match.entry.password) {
    archive(match.entry, fromUrl)
  }
  const fromList = entries[fromUrl] ?? []
  entries[fromUrl] = fromList.filter((item) => item.id !== entryId)
  if (entries[fromUrl].length === 0) {
    delete entries[fromUrl]
  }

  const nextTotp = 'totp' in data ? sanitizeTotp(data.totp) : match.entry.totp
  const nextNotes = 'notes' in data
    ? (typeof data.notes === 'string' && data.notes.trim() ? data.notes : undefined)
    : match.entry.notes
  const nextFields = 'fields' in data ? sanitizeFields(data.fields) : (match.entry.fields ?? [])
  const nextUrls = 'urls' in data ? cleanExtraUrls(data.urls, toUrl) : cleanExtraUrls(match.entry.urls, toUrl)
  const nextRule = 'matchRule' in data ? cleanMatchRule(data.matchRule) : match.entry.matchRule
  const toList = entries[toUrl] ?? []
  toList.push({
    ...organization({ ...match.entry, ...data }),
    ...(nextUrls.length ? { urls: nextUrls } : {}),
    ...(nextRule ? { matchRule: nextRule } : {}),
    ...(nextTotp ? { totp: nextTotp } : {}),
    ...(nextNotes ? { notes: nextNotes } : {}),
    ...(nextFields.length ? { fields: nextFields } : {}),
    history: match.entry.history,
    id: entryId,
    username: data.username,
    password: data.password,
  })
  entries[toUrl] = toList

  await saveEntries(entries, masterKey, vault)
  return fromUrl
})

export const getPasswordForEntry = async (
  entryId: string,
  masterPassword: string | Buffer,
  filePath?: string
) => {
  const { entries } = await getEntries(masterPassword, filePath)
  const match = findEntryById(entries, entryId)
  if (!match) return null
  return { url: match.url, password: match.entry.password }
}

export const removePasswordForUrl = serializeWrite(async (
  url: string,
  masterPassword: string | Buffer,
  filePath?: string
) => {
  const { entries, masterKey, vault } = await getEntries(masterPassword, filePath)
  if (!entries[url]) {
    return
  }
  for (const entry of entries[url]) vault.trash.push({ url, entry, deletedAt: Date.now() })
  delete entries[url]
  await saveEntries(entries, masterKey, vault)
})

export const removePasswordEntry = serializeWrite(async (
  entryId: string,
  masterPassword: string | Buffer,
  filePath?: string
) => {
  const { entries, masterKey, vault } = await getEntries(masterPassword, filePath)
  const match = findEntryById(entries, entryId)
  if (!match) return false
  const list = entries[match.url] ?? []
  vault.trash.push({ url: match.url, entry: match.entry, deletedAt: Date.now() })
  const filtered = list.filter((item) => item.id !== entryId)
  if (filtered.length === 0) {
    delete entries[match.url]
  } else {
    entries[match.url] = filtered
  }
  await saveEntries(entries, masterKey, vault)
  return match.url
})

function archive(entry: VaultEntryRecord, url: string) {
  const { username, password } = entry
  entry.history = [{ versionId: crypto.randomUUID(), savedAt: Date.now(), url, username, password },
    ...(entry.history ?? [])].slice(0, 20)
}

export type LibraryAction = 'restore' | 'purge' | 'favorite' | 'restore-password' | 'restore-version'

export const changeLibrary = serializeWrite(async (id: string, action: LibraryAction, password: string | Buffer,
  versionId?: string, filePath?: string) => {
  const { entries, vault, masterKey } = await getEntries(password, filePath)
  const match = findEntryById(entries, id)
  const affected = new Set<string>()
  if (action === 'restore' || action === 'purge') {
    const index = vault.trash.findIndex(item => item.entry.id === id)
    if (index < 0 || match) throw new Error('Cet identifiant n’est plus dans la corbeille.')
    const [{ entry, url }] = vault.trash.splice(index, 1)
    if (action === 'restore') {
      ;(entries[url] ??= []).push(entry)
      affected.add(url)
    }
  } else {
    if (!match) throw new Error('Identifiant introuvable.')
    const { entry, url } = match
    affected.add(url)
    if (action === 'favorite') entry.favorite = !entry.favorite
    else if (action === 'restore-password' || action === 'restore-version') {
      const previous = entry.history?.find(item => item.versionId === versionId)
      if (!previous) throw new Error('Version introuvable.')
      archive(entry, url)
      entry.password = previous.password
      if (action === 'restore-version') {
        entry.username = previous.username
        if (previous.url !== url) {
          entries[url] = entries[url].filter(item => item.id !== id)
          if (!entries[url].length) delete entries[url]
          ;(entries[previous.url] ??= []).push(entry)
          affected.add(previous.url)
        }
      }
    } else throw new Error('Action inconnue.')
  }
  await saveEntries(entries, masterKey, vault)
  return Array.from(affected)
})

export async function listVaultUrls(masterPassword: string | Buffer, filePath?: string) {
  const { entries, vault } = await getEntries(masterPassword, filePath)
  const describe = (url: string, entry: VaultEntryRecord, deletedAt?: number) => ({
    id: entry.id, url,
    ...(entry.urls?.length ? { urls: entry.urls } : {}),
    ...(entry.matchRule ? { matchRule: entry.matchRule } : {}),
    username: entry.username, ...organization(entry),
    hasTotp: Boolean(entry.totp),
    hasNotes: Boolean(entry.notes),
    fieldCount: entry.fields?.length ?? 0,
    deletedAt,
    history: deletedAt ? [] : (entry.history ?? []).map(({ versionId, savedAt, url, username }) =>
      ({ versionId, savedAt, url, username })),
  })
  return [
    ...Object.entries(entries).flatMap(([url, list]) => list.map(entry => describe(url, entry))),
    ...vault.trash.map(({ url, entry, deletedAt }) => describe(url, entry, deletedAt)),
  ]
}

export const getEntriesForUrl = async (
  url: string,
  masterPassword: string | Buffer,
  filePath?: string
) => {
  if (!url.trim()) {
    throw new Error('URL must not be empty.')
  }
  const { entries } = await getEntries(masterPassword, filePath)
  const matched: { id: string; username?: string; password: string; hasTotp?: boolean }[] = []
  for (const [primaryUrl, list] of Object.entries(entries)) {
    for (const entry of list) {
      if (!entryMatchesTargetUrl(primaryUrl, entry, url)) continue
      matched.push({
        id: entry.id,
        username: entry.username,
        password: entry.password,
        ...(entry.totp ? { hasTotp: true } : {}),
      })
    }
  }
  return matched
}

export const isEntryAuthorizedForUrl = async (
  entryId: string,
  targetUrl: string,
  masterPassword: string | Buffer,
  filePath?: string
) => {
  const { entries } = await getEntries(masterPassword, filePath)
  const match = findEntryById(entries, entryId)
  if (!match) return false
  return entryMatchesTargetUrl(match.url, match.entry, targetUrl)
}

export const exportVaultEntries = async (
  masterPassword: string | Buffer,
  filePath?: string
) => {
  const { entries } = await getEntries(masterPassword, filePath)
  return Object.entries(entries).flatMap(([url, list]) =>
    list.map((entry) => ({
      url,
      ...(entry.urls?.length ? { urls: entry.urls } : {}),
      ...(entry.matchRule ? { matchRule: entry.matchRule } : {}),
      username: entry.username,
      password: entry.password,
      ...organization(entry),
      ...(entry.totp ? { totp: entry.totp } : {}),
      ...(entry.notes ? { notes: entry.notes } : {}),
      ...(entry.fields?.length ? { fields: entry.fields } : {}),
      ...(entry.history?.length ? { history: entry.history } : {}),
    }))
  )
}

export type VaultBackupExtras = {
  totps?: TotpEntryRecord[]
  notes?: SecureNoteRecord[]
  cards?: PaymentCardRecord[]
  identities?: IdentityRecord[]
  attachments?: AttachmentRecord[]
  passkeys?: PasskeyRecord[]
}

export const exportVaultExtras = async (
  masterPassword: string | Buffer,
  filePath?: string
): Promise<VaultBackupExtras> => {
  const { vault } = await getEntries(masterPassword, filePath)
  return {
    totps: vault.totps,
    notes: vault.notes,
    cards: vault.cards,
    identities: vault.identities,
    attachments: vault.attachments,
    passkeys: vault.passkeys,
  }
}

export const importVaultExtras = serializeWrite(async (
  extras: VaultBackupExtras,
  masterPassword: string | Buffer,
  filePath?: string
) => {
  const { entries, masterKey, vault } = await getEntries(masterPassword, filePath)
  let imported = 0

  if (Array.isArray(extras.totps)) {
    for (const item of extras.totps) {
      const clean = sanitizeTotp(item?.totp)
      if (!clean || !item.issuer?.trim()) continue
      if (vault.totps.some((t) => t.totp.secret === clean.secret && t.issuer === item.issuer.trim())) continue
      vault.totps.push({ ...item, id: crypto.randomUUID(), issuer: item.issuer.trim(), totp: clean, createdAt: item.createdAt || Date.now() })
      imported++
    }
  }
  if (Array.isArray(extras.notes)) {
    for (const item of extras.notes) {
      if (!item?.title?.trim()) continue
      if (vault.notes.some((n) => n.title === item.title.trim() && n.content === item.content)) continue
      vault.notes.push({ ...organization(item), id: crypto.randomUUID(), title: item.title.trim(), content: item.content || '', fields: sanitizeFields(item.fields), createdAt: item.createdAt || Date.now(), updatedAt: item.updatedAt || Date.now() })
      imported++
    }
  }
  if (Array.isArray(extras.cards)) {
    for (const item of extras.cards) {
      const num = typeof item?.number === 'string' ? item.number.replace(/\D/g, '') : ''
      if (!item?.label?.trim() || !num) continue
      if (vault.cards.some((c) => c.number === num && c.label === item.label.trim())) continue
      vault.cards.push({ ...organization(item), id: crypto.randomUUID(), label: item.label.trim(), number: num, brand: item.brand || detectCardBrand(num), holder: item.holder, expMonth: item.expMonth, expYear: item.expYear, cvv: item.cvv, notes: item.notes, createdAt: item.createdAt || Date.now(), updatedAt: item.updatedAt || Date.now() })
      imported++
    }
  }
  if (Array.isArray(extras.identities)) {
    for (const item of extras.identities) {
      if (!item?.label?.trim()) continue
      if (vault.identities.some((i) => i.label === item.label.trim() && i.email === item.email)) continue
      vault.identities.push({ ...organization(item), ...item, id: crypto.randomUUID(), label: item.label.trim(), createdAt: item.createdAt || Date.now(), updatedAt: item.updatedAt || Date.now() })
      imported++
    }
  }
  if (Array.isArray(extras.attachments)) {
    for (const item of extras.attachments) {
      if (!item?.name?.trim() || !item?.data_b64) continue
      if (vault.attachments.some((a) => a.name === item.name.trim() && a.sha256 === item.sha256)) continue
      vault.attachments.push({ ...organization(item), ...item, id: crypto.randomUUID(), name: item.name.trim(), createdAt: item.createdAt || Date.now() })
      imported++
    }
  }
  if (Array.isArray(extras.passkeys)) {
    for (const item of extras.passkeys) {
      if (!item?.id || !item?.rpId || !item?.privateKeyPem || !item?.publicKeyPem) continue
      if (vault.passkeys.some((p) => p.id === item.id)) continue
      vault.passkeys.push({ ...item, rpId: item.rpId.trim().toLowerCase() })
      imported++
    }
  }

  if (imported > 0) {
    await saveEntries(entries, masterKey, vault)
  }
  return imported
})

export type BulkImportItem = Organization & {
  url: string
  urls?: string[]
  matchRule?: UrlMatchRule
  username?: string
  password: string
  totp?: TotpConfig
  history?: Snapshot[]
}

export const importEntriesIntoVault = serializeWrite(async (
  items: BulkImportItem[],
  masterPassword: string | Buffer,
  filePath?: string
) => {
  const { entries, masterKey, vault } = await getEntries(masterPassword, filePath)
  let imported = 0
  let skipped = 0
  let invalid = 0
  const affected = new Set<string>()

  for (const item of items) {
    const url = typeof item?.url === 'string' ? item.url.trim() : ''
    const password = typeof item?.password === 'string' ? item.password : ''
    if (!url || !password) {
      invalid++
      continue
    }
    const username = typeof item.username === 'string' && item.username.trim() ? item.username.trim() : undefined
    const existingList = entries[url] ?? []
    const normUser = (username || '').toLowerCase()
    const duplicate = existingList.some(
      (existing) => (existing.username || '').trim().toLowerCase() === normUser && existing.password === password
    )
    if (duplicate) {
      skipped++
      continue
    }
    const cleanTotp = sanitizeTotp(item.totp)
    const cleanUrls = cleanExtraUrls(item.urls, url)
    const cleanRule = cleanMatchRule(item.matchRule)
    const cleanHistory = Array.isArray(item.history)
      ? item.history
          .filter((h) => h && typeof h.url === 'string' && typeof h.password === 'string' && typeof h.savedAt === 'number')
          .slice(0, 20)
          .map((h) => ({
            versionId: typeof h.versionId === 'string' && h.versionId ? h.versionId : crypto.randomUUID(),
            savedAt: h.savedAt,
            url: h.url,
            username: typeof h.username === 'string' ? h.username : undefined,
            password: h.password,
          }))
      : undefined
    existingList.push({
      id: crypto.randomUUID(),
      username,
      password,
      ...organization(item),
      ...(cleanUrls.length ? { urls: cleanUrls } : {}),
      ...(cleanRule && cleanRule !== 'base-domain' ? { matchRule: cleanRule } : {}),
      ...(cleanTotp ? { totp: cleanTotp } : {}),
      ...(cleanHistory?.length ? { history: cleanHistory } : {}),
    })
    entries[url] = existingList
    affected.add(url)
    imported++
  }

  if (imported > 0) {
    await saveEntries(entries, masterKey, vault)
  }

  return { imported, skipped, invalid, affected: Array.from(affected) }
})

export async function listStandaloneTotps(masterPassword: string | Buffer, filePath?: string) {
  const { vault } = await getEntries(masterPassword, filePath)
  return vault.totps.map(({ id, issuer, account, url, totp, createdAt }) => ({
    id,
    issuer,
    account,
    url,
    digits: totp.digits,
    period: totp.period,
    algorithm: totp.algorithm,
    createdAt,
  }))
}

export async function getAllStandaloneTotpConfigs(masterPassword: string | Buffer, filePath?: string) {
  const { vault } = await getEntries(masterPassword, filePath)
  return vault.totps.map((item) => ({ ...item }))
}

export async function getStandaloneTotpById(id: string, masterPassword: string | Buffer, filePath?: string) {
  const { vault } = await getEntries(masterPassword, filePath)
  return vault.totps.find((item) => item.id === id) ?? null
}

export const addStandaloneTotp = serializeWrite(async (
  data: { issuer: string; account?: string; url?: string; totp: TotpConfig },
  masterPassword: string | Buffer,
  filePath?: string
) => {
  const issuer = data.issuer.trim()
  if (!issuer) throw new Error('Le nom du service est requis.')
  const cleanTotp = sanitizeTotp(data.totp)
  if (!cleanTotp) throw new Error('Clé TOTP invalide.')
  const { entries, masterKey, vault } = await getEntries(masterPassword, filePath)
  const record: TotpEntryRecord = {
    id: crypto.randomUUID(),
    issuer,
    account: data.account?.trim() || undefined,
    url: data.url?.trim() || undefined,
    totp: cleanTotp,
    createdAt: Date.now(),
  }
  vault.totps.push(record)
  await saveEntries(entries, masterKey, vault)
  return record.id
})

export const updateStandaloneTotp = serializeWrite(async (
  id: string,
  data: { issuer: string; account?: string; url?: string; totp?: TotpConfig },
  masterPassword: string | Buffer,
  filePath?: string
) => {
  const issuer = data.issuer.trim()
  if (!issuer) throw new Error('Le nom du service est requis.')
  const { entries, masterKey, vault } = await getEntries(masterPassword, filePath)
  const existing = vault.totps.find((item) => item.id === id)
  if (!existing) throw new Error('Code 2FA introuvable.')
  const nextTotp = data.totp ? sanitizeTotp(data.totp) : existing.totp
  if (!nextTotp) throw new Error('Clé TOTP invalide.')
  existing.issuer = issuer
  existing.account = data.account?.trim() || undefined
  existing.url = data.url?.trim() || undefined
  existing.totp = nextTotp
  await saveEntries(entries, masterKey, vault)
  return id
})

export const removeStandaloneTotp = serializeWrite(async (
  id: string,
  masterPassword: string | Buffer,
  filePath?: string
) => {
  const { entries, masterKey, vault } = await getEntries(masterPassword, filePath)
  const before = vault.totps.length
  vault.totps = vault.totps.filter((item) => item.id !== id)
  if (vault.totps.length === before) return false
  await saveEntries(entries, masterKey, vault)
  return true
})

// Secure Notes CRUD
export async function listSecureNotes(masterPassword: string | Buffer, filePath?: string) {
  const { vault } = await getEntries(masterPassword, filePath)
  return vault.notes.map(({ id, title, fields, createdAt, updatedAt, ...org }) => ({
    id,
    title,
    ...organization(org),
    fieldCount: fields?.length ?? 0,
    createdAt,
    updatedAt,
  }))
}

export async function getSecureNoteById(id: string, masterPassword: string | Buffer, filePath?: string) {
  const { vault } = await getEntries(masterPassword, filePath)
  return vault.notes.find((item) => item.id === id) ?? null
}

export const addSecureNote = serializeWrite(async (
  data: Organization & { title: string; content: string; fields?: CustomField[] },
  masterPassword: string | Buffer,
  filePath?: string
) => {
  const title = data.title.trim()
  if (!title) throw new Error('Le titre de la note est requis.')
  const { entries, masterKey, vault } = await getEntries(masterPassword, filePath)
  const now = Date.now()
  const fields = sanitizeFields(data.fields)
  const record: SecureNoteRecord = {
    ...organization(data),
    id: crypto.randomUUID(),
    title,
    content: data.content || '',
    ...(fields.length ? { fields } : {}),
    createdAt: now,
    updatedAt: now,
  }
  vault.notes.push(record)
  await saveEntries(entries, masterKey, vault)
  return record.id
})

export const updateSecureNote = serializeWrite(async (
  id: string,
  data: Organization & { title: string; content: string; fields?: CustomField[] },
  masterPassword: string | Buffer,
  filePath?: string
) => {
  const title = data.title.trim()
  if (!title) throw new Error('Le titre de la note est requis.')
  const { entries, masterKey, vault } = await getEntries(masterPassword, filePath)
  const idx = vault.notes.findIndex((item) => item.id === id)
  if (idx < 0) throw new Error('Note introuvable.')
  const fields = sanitizeFields(data.fields)
  vault.notes[idx] = {
    ...organization({ ...vault.notes[idx], ...data }),
    id,
    title,
    content: data.content || '',
    ...(fields.length ? { fields } : {}),
    createdAt: vault.notes[idx].createdAt,
    updatedAt: Date.now(),
  }
  await saveEntries(entries, masterKey, vault)
  return id
})

export const removeSecureNote = serializeWrite(async (
  id: string,
  masterPassword: string | Buffer,
  filePath?: string
) => {
  const { entries, masterKey, vault } = await getEntries(masterPassword, filePath)
  const before = vault.notes.length
  vault.notes = vault.notes.filter((item) => item.id !== id)
  if (vault.notes.length === before) return false
  await saveEntries(entries, masterKey, vault)
  return true
})

// Payment Cards CRUD
export async function listPaymentCards(masterPassword: string | Buffer, filePath?: string) {
  const { vault } = await getEntries(masterPassword, filePath)
  return vault.cards.map(({ id, label, holder, number, expMonth, expYear, brand, createdAt, updatedAt, ...org }) => ({
    id,
    label,
    holder,
    last4: number.slice(-4),
    brand: brand || detectCardBrand(number),
    expMonth,
    expYear,
    ...organization(org),
    createdAt,
    updatedAt,
  }))
}

export async function getPaymentCardById(id: string, masterPassword: string | Buffer, filePath?: string) {
  const { vault } = await getEntries(masterPassword, filePath)
  return vault.cards.find((item) => item.id === id) ?? null
}

export const addPaymentCard = serializeWrite(async (
  data: Organization & { label: string; holder?: string; number: string; expMonth?: string; expYear?: string; cvv?: string; notes?: string },
  masterPassword: string | Buffer,
  filePath?: string
) => {
  const label = data.label.trim()
  const number = data.number.replace(/\D/g, '')
  if (!label) throw new Error('Le nom de la carte est requis.')
  if (number.length < 12 || number.length > 19) throw new Error('Numéro de carte invalide (12 à 19 chiffres).')
  const { entries, masterKey, vault } = await getEntries(masterPassword, filePath)
  const now = Date.now()
  const record: PaymentCardRecord = {
    ...organization(data),
    id: crypto.randomUUID(),
    label,
    holder: data.holder?.trim() || undefined,
    number,
    expMonth: data.expMonth?.trim() || undefined,
    expYear: data.expYear?.trim() || undefined,
    cvv: data.cvv?.replace(/\D/g, '') || undefined,
    brand: detectCardBrand(number),
    notes: data.notes?.trim() || undefined,
    createdAt: now,
    updatedAt: now,
  }
  vault.cards.push(record)
  await saveEntries(entries, masterKey, vault)
  return record.id
})

export const updatePaymentCard = serializeWrite(async (
  id: string,
  data: Organization & { label: string; holder?: string; number: string; expMonth?: string; expYear?: string; cvv?: string; notes?: string },
  masterPassword: string | Buffer,
  filePath?: string
) => {
  const label = data.label.trim()
  const number = data.number.replace(/\D/g, '')
  if (!label) throw new Error('Le nom de la carte est requis.')
  if (number.length < 12 || number.length > 19) throw new Error('Numéro de carte invalide (12 à 19 chiffres).')
  const { entries, masterKey, vault } = await getEntries(masterPassword, filePath)
  const idx = vault.cards.findIndex((item) => item.id === id)
  if (idx < 0) throw new Error('Carte introuvable.')
  vault.cards[idx] = {
    ...organization({ ...vault.cards[idx], ...data }),
    id,
    label,
    holder: data.holder?.trim() || undefined,
    number,
    expMonth: data.expMonth?.trim() || undefined,
    expYear: data.expYear?.trim() || undefined,
    cvv: data.cvv?.replace(/\D/g, '') || undefined,
    brand: detectCardBrand(number),
    notes: data.notes?.trim() || undefined,
    createdAt: vault.cards[idx].createdAt,
    updatedAt: Date.now(),
  }
  await saveEntries(entries, masterKey, vault)
  return id
})

export const removePaymentCard = serializeWrite(async (
  id: string,
  masterPassword: string | Buffer,
  filePath?: string
) => {
  const { entries, masterKey, vault } = await getEntries(masterPassword, filePath)
  const before = vault.cards.length
  vault.cards = vault.cards.filter((item) => item.id !== id)
  if (vault.cards.length === before) return false
  await saveEntries(entries, masterKey, vault)
  return true
})

// Identities CRUD
export async function listIdentities(masterPassword: string | Buffer, filePath?: string) {
  const { vault } = await getEntries(masterPassword, filePath)
  return vault.identities.map(({ id, label, firstName, lastName, email, phone, company, idNumber, createdAt, updatedAt, ...org }) => ({
    id,
    label,
    firstName,
    lastName,
    email,
    phone,
    company,
    hasIdNumber: Boolean(idNumber),
    ...organization(org),
    createdAt,
    updatedAt,
  }))
}

export async function getIdentityById(id: string, masterPassword: string | Buffer, filePath?: string) {
  const { vault } = await getEntries(masterPassword, filePath)
  return vault.identities.find((item) => item.id === id) ?? null
}

export const addIdentity = serializeWrite(async (
  data: Organization & Omit<IdentityRecord, 'id' | 'createdAt' | 'updatedAt' | 'folder' | 'tags' | 'favorite'>,
  masterPassword: string | Buffer,
  filePath?: string
) => {
  const label = data.label.trim()
  if (!label) throw new Error('Le libellé de l’identité est requis.')
  const { entries, masterKey, vault } = await getEntries(masterPassword, filePath)
  const now = Date.now()
  const record: IdentityRecord = {
    ...organization(data),
    id: crypto.randomUUID(),
    label,
    firstName: data.firstName?.trim() || undefined,
    lastName: data.lastName?.trim() || undefined,
    email: data.email?.trim() || undefined,
    phone: data.phone?.trim() || undefined,
    address: data.address?.trim() || undefined,
    city: data.city?.trim() || undefined,
    postalCode: data.postalCode?.trim() || undefined,
    country: data.country?.trim() || undefined,
    company: data.company?.trim() || undefined,
    idNumber: data.idNumber?.trim() || undefined,
    notes: data.notes?.trim() || undefined,
    createdAt: now,
    updatedAt: now,
  }
  vault.identities.push(record)
  await saveEntries(entries, masterKey, vault)
  return record.id
})

export const updateIdentity = serializeWrite(async (
  id: string,
  data: Organization & Omit<IdentityRecord, 'id' | 'createdAt' | 'updatedAt' | 'folder' | 'tags' | 'favorite'>,
  masterPassword: string | Buffer,
  filePath?: string
) => {
  const label = data.label.trim()
  if (!label) throw new Error('Le libellé de l’identité est requis.')
  const { entries, masterKey, vault } = await getEntries(masterPassword, filePath)
  const idx = vault.identities.findIndex((item) => item.id === id)
  if (idx < 0) throw new Error('Identité introuvable.')
  vault.identities[idx] = {
    ...organization({ ...vault.identities[idx], ...data }),
    id,
    label,
    firstName: data.firstName?.trim() || undefined,
    lastName: data.lastName?.trim() || undefined,
    email: data.email?.trim() || undefined,
    phone: data.phone?.trim() || undefined,
    address: data.address?.trim() || undefined,
    city: data.city?.trim() || undefined,
    postalCode: data.postalCode?.trim() || undefined,
    country: data.country?.trim() || undefined,
    company: data.company?.trim() || undefined,
    idNumber: data.idNumber?.trim() || undefined,
    notes: data.notes?.trim() || undefined,
    createdAt: vault.identities[idx].createdAt,
    updatedAt: Date.now(),
  }
  await saveEntries(entries, masterKey, vault)
  return id
})

export const removeIdentity = serializeWrite(async (
  id: string,
  masterPassword: string | Buffer,
  filePath?: string
) => {
  const { entries, masterKey, vault } = await getEntries(masterPassword, filePath)
  const before = vault.identities.length
  vault.identities = vault.identities.filter((item) => item.id !== id)
  if (vault.identities.length === before) return false
  await saveEntries(entries, masterKey, vault)
  return true
})

// Encrypted Attachments CRUD
export async function listAttachments(masterPassword: string | Buffer, filePath?: string) {
  const { vault } = await getEntries(masterPassword, filePath)
  return vault.attachments.map(({ id, name, mimeType, size, sha256, createdAt, ...org }) => ({
    id,
    name,
    mimeType,
    size,
    sha256,
    ...organization(org),
    createdAt,
  }))
}

export async function getAttachmentById(id: string, masterPassword: string | Buffer, filePath?: string) {
  const { vault } = await getEntries(masterPassword, filePath)
  return vault.attachments.find((item) => item.id === id) ?? null
}

export const addAttachment = serializeWrite(async (
  data: Organization & { name: string; mimeType?: string; buffer: Buffer },
  masterPassword: string | Buffer,
  filePath?: string
) => {
  const name = path.basename(data.name.trim())
  if (!name) throw new Error('Nom de fichier invalide.')
  if (!Buffer.isBuffer(data.buffer) || data.buffer.length === 0) throw new Error('Fichier vide.')
  if (data.buffer.length > MAX_ATTACHMENT_BYTES) {
    throw new Error('Pièce jointe trop volumineuse (maximum 2 Mo par fichier).')
  }
  const { entries, masterKey, vault } = await getEntries(masterPassword, filePath)
  const record: AttachmentRecord = {
    ...organization(data),
    id: crypto.randomUUID(),
    name,
    mimeType: data.mimeType?.trim() || 'application/octet-stream',
    size: data.buffer.length,
    sha256: crypto.createHash('sha256').update(data.buffer).digest('hex'),
    data_b64: data.buffer.toString('base64'),
    createdAt: Date.now(),
  }
  vault.attachments.push(record)
  await saveEntries(entries, masterKey, vault)
  return record.id
})

export const removeAttachment = serializeWrite(async (
  id: string,
  masterPassword: string | Buffer,
  filePath?: string
) => {
  const { entries, masterKey, vault } = await getEntries(masterPassword, filePath)
  const before = vault.attachments.length
  vault.attachments = vault.attachments.filter((item) => item.id !== id)
  if (vault.attachments.length === before) return false
  await saveEntries(entries, masterKey, vault)
  return true
})

// Passkeys (WebAuthn / FIDO2) CRUD
export async function listPasskeys(masterPassword: string | Buffer, filePath?: string) {
  const { vault } = await getEntries(masterPassword, filePath)
  return vault.passkeys.map(({ id, rpId, rpName, userName, userDisplayName, signCount, createdAt, lastUsedAt }) => ({
    id,
    rpId,
    rpName: rpName || rpId,
    userName,
    userDisplayName,
    signCount,
    createdAt,
    lastUsedAt,
  }))
}

export async function findPasskeysForRp(
  rpId: string,
  allowIds: string[] | undefined,
  masterPassword: string | Buffer,
  filePath?: string
): Promise<PasskeyRecord[]> {
  const cleanRp = rpId.trim().toLowerCase()
  const { vault } = await getEntries(masterPassword, filePath)
  const allowSet = Array.isArray(allowIds) && allowIds.length > 0 ? new Set(allowIds) : null
  return vault.passkeys.filter((item) => item.rpId === cleanRp && (!allowSet || allowSet.has(item.id)))
}

export const addPasskeyRecord = serializeWrite(async (
  record: PasskeyRecord,
  masterPassword: string | Buffer,
  filePath?: string
) => {
  const { entries, masterKey, vault } = await getEntries(masterPassword, filePath)
  // Replace an existing passkey for the exact same (rpId, userId_b64) per WebAuthn spec.
  vault.passkeys = vault.passkeys.filter(
    (item) => !(item.rpId === record.rpId && item.userId_b64 === record.userId_b64)
  )
  vault.passkeys.push(record)
  await saveEntries(entries, masterKey, vault)
  return record.id
})

export const recordPasskeyUse = serializeWrite(async (
  id: string,
  nextSignCount: number,
  masterPassword: string | Buffer,
  filePath?: string
) => {
  const { entries, masterKey, vault } = await getEntries(masterPassword, filePath)
  const match = vault.passkeys.find((item) => item.id === id)
  if (!match) return false
  match.signCount = nextSignCount
  match.lastUsedAt = Date.now()
  await saveEntries(entries, masterKey, vault)
  return true
})

export const removePasskey = serializeWrite(async (
  id: string,
  masterPassword: string | Buffer,
  filePath?: string
) => {
  const { entries, masterKey, vault } = await getEntries(masterPassword, filePath)
  const before = vault.passkeys.length
  vault.passkeys = vault.passkeys.filter((item) => item.id !== id)
  if (vault.passkeys.length === before) return false
  await saveEntries(entries, masterKey, vault)
  return true
})
