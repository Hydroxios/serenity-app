import crypto from 'crypto'
import { execFile } from 'child_process'
import { promises as fs } from 'fs'
import path from 'path'
import { promisify } from 'util'
import { KdfParams, CipherWrap, VaultFile, LegacyVaultFile, LegacyEntry } from '../types'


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
  await fs.rename(tempPath, filePath)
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

const deriveKey = (masterPassword: string, kdf: KdfParams) => {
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

type VaultEntryRecord = { id: string; username?: string; password: string }
type VaultEntries = Record<string, VaultEntryRecord[]>

const encryptData = (entries: VaultEntries, masterKey: Buffer) => {
  const payload = Buffer.from(JSON.stringify({ entries }), 'utf8')
  return encryptWithKey(payload, masterKey, DATA_AAD)
}

const decryptData = (wrap: CipherWrap, masterKey: Buffer) => {
  const payload = decryptWithKey(wrap, masterKey, DATA_AAD)
  const parsed = JSON.parse(payload.toString('utf8')) as {
    entries?: Record<string, VaultEntryRecord[] | VaultEntryRecord | string | string[]>
  }
  const rawEntries = parsed.entries ?? {}
  const normalized: VaultEntries = {}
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
          list.push({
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
  return { entries: normalized, changed }
}

const decryptLegacyEntry = (entry: LegacyEntry, masterPassword: string, url: string, kdf: KdfParams) => {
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
  if (!raw || (raw as VaultFile).version !== 1) {
    throw new Error('Invalid vault format.')
  }

  const hasMaster = Boolean((raw as VaultFile).master_key_wrap)
  return { exists: true, hasMaster }
}

const loadVault = async (filePath?: string) => {
  const vaultPath = ensureVaultPath(filePath)
  const raw = await readVaultFile(vaultPath)
  if (!raw || (raw as VaultFile).version !== 1) {
    throw new Error('Invalid vault format.')
  }

  const hasLegacyEntries = typeof (raw as LegacyVaultFile).entries === 'object'
  const kdf = normalizeKdf((raw as VaultFile).kdf ?? (raw as LegacyVaultFile).kdf)

  return {
    vaultPath,
    kdf,
    master_key_wrap: (raw as VaultFile).master_key_wrap,
    recovery_key_wrap: (raw as VaultFile).recovery_key_wrap,
    data: (raw as VaultFile).data,
    legacyEntries: hasLegacyEntries ? (raw as LegacyVaultFile).entries ?? {} : null,
  }
}

type LoadedVault = Awaited<ReturnType<typeof loadVault>>

export const verifyOrInitializeMasterPassword = async (
  masterPassword: string,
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
  } else {
    masterKey = crypto.randomBytes(32)
    vault.master_key_wrap = encryptWithKey(masterKey, derivedKey)
    initialized = true
  }

  let entries: VaultEntries = {}
  let changed = initialized
  if (vault.data) {
    const decoded = decryptData(vault.data, masterKey)
    entries = decoded.entries
    changed = changed || decoded.changed
  }

  if (vault.legacyEntries) {
    const migrated: VaultEntries = {}
    for (const [url, entry] of Object.entries(vault.legacyEntries)) {
      migrated[url] = [
        {
          id: crypto.randomUUID(),
          username: undefined,
          password: decryptLegacyEntry(entry, masterPassword, url, vault.kdf),
        },
      ]
    }
    entries = { ...entries, ...migrated }
    changed = true
  }

  if (changed) {
    await saveEntries(entries, masterKey, vault)
  }

  return { initialized }
}

export const changeMasterPassword = async (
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
  const newDerivedKey = deriveKey(newPassword, vault.kdf)
  const newMasterKey = crypto.randomBytes(32)
  vault.master_key_wrap = encryptWithKey(newMasterKey, newDerivedKey)
  await saveEntries(entries, newMasterKey, vault)
}

const getEntries = async (masterPassword: string, filePath?: string) => {
  const vault = await loadVault(filePath)
  if (!vault.master_key_wrap) {
    throw new Error('Master password not initialized.')
  }

  const derivedKey = deriveKey(masterPassword, vault.kdf)
  const masterKey = decryptWithKey(vault.master_key_wrap, derivedKey)
  let entries: VaultEntries = {}
  let changed = false
  if (vault.data) {
    const decoded = decryptData(vault.data, masterKey)
    entries = decoded.entries
    changed = decoded.changed
  }

  if (vault.legacyEntries) {
    const migrated: VaultEntries = {}
    for (const [url, entry] of Object.entries(vault.legacyEntries)) {
      migrated[url] = [
        {
          id: crypto.randomUUID(),
          username: undefined,
          password: decryptLegacyEntry(entry, masterPassword, url, vault.kdf),
        },
      ]
    }
    entries = { ...entries, ...migrated }
    changed = true
  }

  if (changed) {
    await saveEntries(entries, masterKey, vault)
  }

  return { entries, masterKey, vault }
}

const saveEntries = async (
  entries: VaultEntries,
  masterKey: Buffer,
  vault: LoadedVault
) => {
  const normalized: VaultFile = {
    version: 1,
    kdf: vault.kdf,
    master_key_wrap: vault.master_key_wrap,
    recovery_key_wrap: vault.recovery_key_wrap,
    data: encryptData(entries, masterKey),
  }

  await writeFileAtomic(vault.vaultPath, serializeVault(normalized))
}

export const savePasswordForUrl = async (
  url: string,
  password: string,
  masterPassword: string,
  filePath?: string,
  username?: string
) => {
  if (!url.trim()) {
    throw new Error('URL must not be empty.')
  }

  const { entries, masterKey, vault } = await getEntries(masterPassword, filePath)
  const list = entries[url] ?? []
  list.push({ id: crypto.randomUUID(), username, password })
  entries[url] = list
  await saveEntries(entries, masterKey, vault)
}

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
  masterPassword: string,
  filePath?: string
) => {
  const { entries } = await getEntries(masterPassword, filePath)
  const match = findEntryById(entries, entryId)
  if (!match) return null
  return {
    id: entryId,
    url: match.url,
    username: match.entry.username,
    password: match.entry.password,
  }
}

export const updateEntryById = async (
  entryId: string,
  data: { url: string; username?: string; password: string },
  masterPassword: string,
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

  const fromList = entries[fromUrl] ?? []
  entries[fromUrl] = fromList.filter((item) => item.id !== entryId)
  if (entries[fromUrl].length === 0) {
    delete entries[fromUrl]
  }

  const toList = entries[toUrl] ?? []
  toList.push({
    id: entryId,
    username: data.username,
    password: data.password,
  })
  entries[toUrl] = toList

  await saveEntries(entries, masterKey, vault)
}

export const getPasswordForEntry = async (
  entryId: string,
  masterPassword: string,
  filePath?: string
) => {
  const { entries } = await getEntries(masterPassword, filePath)
  const match = findEntryById(entries, entryId)
  if (!match) return null
  return { url: match.url, password: match.entry.password }
}

export const removePasswordForUrl = async (
  url: string,
  masterPassword: string,
  filePath?: string
) => {
  const { entries, masterKey, vault } = await getEntries(masterPassword, filePath)
  if (!entries[url]) {
    return
  }
  delete entries[url]
  await saveEntries(entries, masterKey, vault)
}

export const removePasswordEntry = async (
  entryId: string,
  masterPassword: string,
  filePath?: string
) => {
  const { entries, masterKey, vault } = await getEntries(masterPassword, filePath)
  const match = findEntryById(entries, entryId)
  if (!match) return false
  const list = entries[match.url] ?? []
  const filtered = list.filter((item) => item.id !== entryId)
  if (filtered.length === 0) {
    delete entries[match.url]
  } else {
    entries[match.url] = filtered
  }
  await saveEntries(entries, masterKey, vault)
  return true
}

export const listVaultUrls = async (masterPassword: string, filePath?: string) => {
  const { entries } = await getEntries(masterPassword, filePath)
  return Object.entries(entries).flatMap(([url, list]) =>
    list.map((entry) => ({
      id: entry.id,
      url,
      username: entry.username,
    }))
  )
}

export const getEntriesForUrl = async (
  url: string,
  masterPassword: string,
  filePath?: string
) => {
  if (!url.trim()) {
    throw new Error('URL must not be empty.')
  }
  const { entries } = await getEntries(masterPassword, filePath)
  return entries[url] ?? []
}
