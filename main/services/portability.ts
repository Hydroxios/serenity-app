import crypto from 'crypto'
import type { TotpConfig } from './totp'
import type { UrlMatchRule } from './urlMatch'

export type ImportSource = 'auto' | 'bitwarden' | 'chrome' | 'firefox' | 'keepass' | 'serenity'

export type PortableEntry = {
  url: string
  urls?: string[]
  matchRule?: UrlMatchRule
  username?: string
  password: string
  folder?: string
  tags?: string[]
  favorite?: boolean
  totpRaw?: string
  totp?: TotpConfig
  history?: { versionId: string; savedAt: number; url: string; username?: string; password: string }[]
}

export type SerenityBackupFile = {
  format: 'serenity-backup'
  version: 1
  createdAt: number
  kdf: {
    type: 'scrypt'
    salt_b64: string
    n: number
    r: number
    p: number
    key_len: number
  }
  data: {
    nonce_b64: string
    ciphertext_b64: string
  }
}

const BACKUP_AAD = 'serenity-backup-v1'
const SCRYPT_MAXMEM = 64 * 1024 * 1024

export function normalizeImportedUrl(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return ''
  if (/^[a-z][a-z\d+.-]*:\/\//i.test(trimmed)) return trimmed
  if (/^[^\s/]+\.[^\s/]+/.test(trimmed)) return `https://${trimmed}`
  return trimmed
}

export function parseCsv(input: string): string[][] {
  const text = input.replace(/^\uFEFF/, '')
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let inQuotes = false

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"'
          i++
        } else {
          inQuotes = false
        }
      } else {
        field += ch
      }
      continue
    }

    if (ch === '"') {
      inQuotes = true
    } else if (ch === ',') {
      row.push(field)
      field = ''
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i++
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else if (ch === '\n') {
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else {
      field += ch
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field)
    rows.push(row)
  }

  return rows.filter((r) => r.some((cell) => cell.trim() !== ''))
}

function csvToRecords(text: string): { headers: string[]; rows: Record<string, string>[] } {
  const matrix = parseCsv(text)
  if (matrix.length < 2) return { headers: [], rows: [] }
  const headers = matrix[0].map((h) => h.trim().toLowerCase())
  const rows = matrix.slice(1).map((cols) => {
    const obj: Record<string, string> = Object.create(null)
    headers.forEach((header, idx) => {
      obj[header] = (cols[idx] ?? '').trim()
    })
    return obj
  })
  return { headers, rows }
}

function parseBitwardenJson(parsed: unknown): PortableEntry[] {
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Fichier Bitwarden JSON invalide.')
  }
  const doc = parsed as {
    encrypted?: boolean
    folders?: { id?: string; name?: string }[]
    items?: {
      type?: number
      name?: string
      folderId?: string | null
      favorite?: boolean
      login?: {
        uris?: { uri?: string }[]
        username?: string | null
        password?: string | null
        totp?: string | null
      }
    }[]
  }
  if (doc.encrypted) {
    throw new Error('Les exports Bitwarden chiffrés ne sont pas pris en charge ; exportez au format JSON non chiffré.')
  }
  if (!Array.isArray(doc.items)) {
    throw new Error('Format Bitwarden JSON non reconnu (champ items manquant).')
  }

  const folderMap = new Map<string, string>()
  if (Array.isArray(doc.folders)) {
    for (const folder of doc.folders) {
      if (folder?.id && folder?.name) folderMap.set(folder.id, folder.name.trim())
    }
  }

  const entries: PortableEntry[] = []
  for (const item of doc.items) {
    if (!item || (item.type !== undefined && item.type !== 1) || !item.login) continue
    const password = typeof item.login.password === 'string' ? item.login.password : ''
    if (!password) continue
    const validUris = (item.login.uris || [])
      .map((u) => (typeof u?.uri === 'string' ? normalizeImportedUrl(u.uri) : ''))
      .filter(Boolean)
    const url = validUris[0] || normalizeImportedUrl(item.name || '')
    if (!url) continue
    const extraUrls = Array.from(new Set(validUris.slice(1))).filter((u) => u !== url)
    entries.push({
      url,
      ...(extraUrls.length ? { urls: extraUrls } : {}),
      username: typeof item.login.username === 'string' && item.login.username.trim() ? item.login.username.trim() : undefined,
      password,
      folder: item.folderId ? folderMap.get(item.folderId) : undefined,
      favorite: item.favorite === true,
      totpRaw: typeof item.login.totp === 'string' && item.login.totp.trim() ? item.login.totp.trim() : undefined,
    })
  }
  return entries
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&amp;/g, '&')
}

function stripXmlTagBlock(xml: string, tagName: string): string {
  const re = new RegExp(`<${tagName}\\b[^>]*>[\\s\\S]*?<\\/${tagName}>`, 'gi')
  return xml.replace(re, '')
}

function extractXmlTagText(block: string, tagName: string): string {
  const re = new RegExp(`<${tagName}\\b[^>]*>([\\s\\S]*?)<\\/${tagName}>`, 'i')
  const match = block.match(re)
  return match ? decodeXmlEntities(match[1]).trim() : ''
}

function parseKeePassXml(xml: string): PortableEntry[] {
  if (!/<KeePassFile\b/i.test(xml)) {
    throw new Error('Fichier KeePass XML invalide.')
  }
  const withoutHistory = stripXmlTagBlock(xml, 'History')
  const entries: PortableEntry[] = []

  // Walk nested <Group> and <Entry> tags in document order without expanding entities (safe against XXE).
  const tokenRe = /<(\/?)(Group|Entry)\b[^>]*>|<Name\b[^>]*>([\s\S]*?)<\/Name>/gi
  const groupStack: string[] = []
  let inEntry = false
  let entryStart = -1
  let entryDepth = 0

  let match: RegExpExecArray | null
  while ((match = tokenRe.exec(withoutHistory)) !== null) {
    const [, closing, tag, groupName] = match
    if (groupName !== undefined) {
      if (!inEntry && groupStack.length > 0 && groupStack[groupStack.length - 1] === '') {
        groupStack[groupStack.length - 1] = decodeXmlEntities(groupName).trim()
      }
      continue
    }
    const lowerTag = tag.toLowerCase()
    if (lowerTag === 'group') {
      if (closing) {
        if (!inEntry) groupStack.pop()
      } else if (!inEntry) {
        groupStack.push('')
      }
    } else if (lowerTag === 'entry') {
      if (!closing) {
        if (entryDepth === 0) {
          inEntry = true
          entryStart = match.index + match[0].length
        }
        entryDepth++
      } else if (entryDepth > 0) {
        entryDepth--
        if (entryDepth === 0) {
          const entryXml = withoutHistory.slice(entryStart, match.index)
          inEntry = false

          const fields: Record<string, string> = Object.create(null)
          const stringRe = /<String\b[^>]*>([\s\S]*?)<\/String>/gi
          let strMatch: RegExpExecArray | null
          while ((strMatch = stringRe.exec(entryXml)) !== null) {
            const k = extractXmlTagText(strMatch[1], 'Key')
            const v = extractXmlTagText(strMatch[1], 'Value')
            if (k) fields[k.toLowerCase()] = v
          }

          const password = fields.password || ''
          const url = normalizeImportedUrl(fields.url || fields.title || '')
          const groupPath = groupStack
            .filter((name) => name && name.toLowerCase() !== 'root' && name.toLowerCase() !== 'database')
            .filter((name) => name.toLowerCase() !== 'recycle bin' && name.toLowerCase() !== 'corbeille')
          if (groupStack.some((name) => name.toLowerCase() === 'recycle bin' || name.toLowerCase() === 'corbeille')) {
            continue
          }
          if (!password || !url) continue

          const rawTags = extractXmlTagText(entryXml, 'Tags')
          const tags = rawTags ? rawTags.split(/[;,]+/).map((t) => t.trim()).filter(Boolean) : []
          const totpRaw = fields.otp || fields.totp || fields['timeotp-secret-base32'] || undefined

          entries.push({
            url,
            username: fields.username || undefined,
            password,
            folder: groupPath.length ? groupPath[groupPath.length - 1] : undefined,
            tags,
            totpRaw,
          })
        }
      }
    }
  }

  return entries
}

function parseCsvBySource(text: string, source: Exclude<ImportSource, 'serenity'>): { detected: string; entries: PortableEntry[] } {
  const { headers, rows } = csvToRecords(text)
  if (!headers.length) {
    throw new Error('Fichier CSV vide ou invalide.')
  }

  const has = (name: string) => headers.includes(name)
  let resolved: 'bitwarden' | 'chrome' | 'firefox' | 'keepass'

  if (source !== 'auto') {
    resolved = source
  } else if (has('login_uri') || has('login_password')) {
    resolved = 'bitwarden'
  } else if (has('httprealm') || has('formactionorigin') || has('timepasswordchanged')) {
    resolved = 'firefox'
  } else if (has('group') || has('login name') || has('web site') || has('totp')) {
    resolved = 'keepass'
  } else if (has('url') && has('password')) {
    resolved = 'chrome'
  } else {
    throw new Error('Format CSV non reconnu. Formats pris en charge : Bitwarden, Chrome/Edge, Firefox, KeePass.')
  }

  const entries: PortableEntry[] = []

  for (const row of rows) {
    if (resolved === 'bitwarden') {
      const type = (row.type || 'login').toLowerCase()
      if (type && type !== 'login') continue
      const password = row.login_password || row.password || ''
      const url = normalizeImportedUrl(row.login_uri || row.url || row.name || '')
      if (!password || !url) continue
      const fav = (row.favorite || '').toLowerCase()
      entries.push({
        url,
        username: row.login_username || row.username || undefined,
        password,
        folder: row.folder || undefined,
        favorite: fav === '1' || fav === 'true',
        totpRaw: row.login_totp || row.totp || undefined,
      })
    } else if (resolved === 'firefox') {
      const rawUrl = row.url || ''
      if (!rawUrl || rawUrl.startsWith('chrome://')) continue
      const password = row.password || ''
      const url = normalizeImportedUrl(rawUrl)
      if (!password || !url) continue
      entries.push({
        url,
        username: row.username || undefined,
        password,
      })
    } else if (resolved === 'keepass') {
      const rawGroup = row.group || ''
      const groupParts = rawGroup.split('/').map((g) => g.trim()).filter((g) => g && g.toLowerCase() !== 'root')
      if (groupParts.some((g) => g.toLowerCase() === 'recycle bin' || g.toLowerCase() === 'corbeille')) continue
      const password = row.password || ''
      const url = normalizeImportedUrl(row.url || row['web site'] || row.title || row.account || '')
      if (!password || !url) continue
      entries.push({
        url,
        username: row.username || row['login name'] || undefined,
        password,
        folder: groupParts.length ? groupParts[groupParts.length - 1] : undefined,
        totpRaw: row.totp || row.otp || undefined,
      })
    } else {
      // Chrome / Edge / Brave
      const password = row.password || ''
      const url = normalizeImportedUrl(row.url || row.name || '')
      if (!password || !url) continue
      entries.push({
        url,
        username: row.username || undefined,
        password,
      })
    }
  }

  return { detected: resolved, entries }
}

export function isEncryptedBackupContent(raw: string): boolean {
  try {
    const parsed = JSON.parse(raw) as { format?: unknown; version?: unknown; data?: unknown }
    return parsed?.format === 'serenity-backup' && parsed?.version === 1 && Boolean(parsed?.data)
  } catch {
    return false
  }
}

export function createEncryptedBackup(
  entries: PortableEntry[],
  backupPassword: string,
  extras?: Record<string, unknown>
): string {
  if (!backupPassword || backupPassword.length < 8) {
    throw new Error('Le mot de passe de sauvegarde doit contenir au moins 8 caractères.')
  }
  const salt = crypto.randomBytes(16)
  const kdf = {
    type: 'scrypt' as const,
    salt_b64: salt.toString('base64url'),
    n: 32768,
    r: 8,
    p: 1,
    key_len: 32,
  }
  const key = crypto.scryptSync(backupPassword, salt, kdf.key_len, {
    N: kdf.n,
    r: kdf.r,
    p: kdf.p,
    maxmem: SCRYPT_MAXMEM,
  })
  try {
    const iv = crypto.randomBytes(12)
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv)
    cipher.setAAD(Buffer.from(BACKUP_AAD, 'utf8'))
    const payload = Buffer.from(JSON.stringify({ entries, ...(extras ? { extras } : {}) }), 'utf8')
    const ciphertext = Buffer.concat([cipher.update(payload), cipher.final()])
    const tag = cipher.getAuthTag()
    const backup: SerenityBackupFile = {
      format: 'serenity-backup',
      version: 1,
      createdAt: Date.now(),
      kdf,
      data: {
        nonce_b64: iv.toString('base64url'),
        ciphertext_b64: Buffer.concat([ciphertext, tag]).toString('base64url'),
      },
    }
    return JSON.stringify(backup, null, 2)
  } finally {
    key.fill(0)
  }
}

export function decryptEncryptedBackupBundle(
  raw: string,
  backupPassword: string
): { entries: PortableEntry[]; extras?: Record<string, unknown> } {
  if (!backupPassword) {
    throw new Error('Mot de passe de sauvegarde requis.')
  }
  let parsed: SerenityBackupFile
  try {
    parsed = JSON.parse(raw) as SerenityBackupFile
  } catch {
    throw new Error('Fichier de sauvegarde chiffrée invalide.')
  }
  if (parsed?.format !== 'serenity-backup' || parsed?.version !== 1 || !parsed.kdf || !parsed.data) {
    throw new Error('Format de sauvegarde Serenity non reconnu.')
  }

  const salt = Buffer.from(parsed.kdf.salt_b64, 'base64url')
  const key = crypto.scryptSync(backupPassword, salt, parsed.kdf.key_len || 32, {
    N: parsed.kdf.n,
    r: parsed.kdf.r,
    p: parsed.kdf.p,
    maxmem: SCRYPT_MAXMEM,
  })
  try {
    const iv = Buffer.from(parsed.data.nonce_b64, 'base64url')
    const combined = Buffer.from(parsed.data.ciphertext_b64, 'base64url')
    if (combined.length <= 16) throw new Error('Sauvegarde corrompue.')
    const ciphertext = combined.subarray(0, combined.length - 16)
    const tag = combined.subarray(combined.length - 16)
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv)
    decipher.setAAD(Buffer.from(BACKUP_AAD, 'utf8'))
    decipher.setAuthTag(tag)
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()])
    const decoded = JSON.parse(plaintext.toString('utf8')) as { entries?: PortableEntry[]; extras?: Record<string, unknown> }
    if (!Array.isArray(decoded?.entries)) {
      throw new Error('Sauvegarde vide ou corrompue.')
    }
    return {
      entries: decoded.entries.filter((e) => e && typeof e.url === 'string' && typeof e.password === 'string' && e.url.trim() && e.password),
      extras: decoded.extras && typeof decoded.extras === 'object' ? decoded.extras : undefined,
    }
  } catch (error) {
    if (error instanceof Error && (error.message.includes('Sauvegarde') || error.message.includes('Format'))) {
      throw error
    }
    throw new Error('Mot de passe de sauvegarde incorrect ou fichier altéré.')
  } finally {
    key.fill(0)
  }
}

export function decryptEncryptedBackup(raw: string, backupPassword: string): PortableEntry[] {
  return decryptEncryptedBackupBundle(raw, backupPassword).entries
}

export function parseImportFile(
  raw: string,
  source: ImportSource = 'auto',
  backupPassword?: string
): { detected: string; entries: PortableEntry[] } {
  const trimmed = raw.replace(/^\uFEFF/, '').trim()
  if (!trimmed) {
    throw new Error('Le fichier sélectionné est vide.')
  }

  if (source === 'serenity' || (source === 'auto' && isEncryptedBackupContent(trimmed))) {
    return {
      detected: 'serenity',
      entries: decryptEncryptedBackup(trimmed, backupPassword || ''),
    }
  }

  if (trimmed.startsWith('{')) {
    const parsed = JSON.parse(trimmed)
    return {
      detected: 'bitwarden',
      entries: parseBitwardenJson(parsed),
    }
  }

  if (trimmed.startsWith('<')) {
    return {
      detected: 'keepass',
      entries: parseKeePassXml(trimmed),
    }
  }

  return parseCsvBySource(trimmed, source)
}
