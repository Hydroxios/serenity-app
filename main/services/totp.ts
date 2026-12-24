import crypto from 'crypto'

export type TotpAlgorithm = 'SHA1' | 'SHA256' | 'SHA512'

export type TotpConfig = {
  secret: string
  algorithm: TotpAlgorithm
  digits: number
  period: number
}

export type TotpCode = {
  code: string
  remaining: number
  period: number
  expiresAt: number
}

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
const ALGORITHMS: Record<TotpAlgorithm, string> = {
  SHA1: 'sha1',
  SHA256: 'sha256',
  SHA512: 'sha512',
}

export function decodeBase32(input: string): Buffer {
  const cleaned = input.toUpperCase().replace(/[\s-]+/g, '').replace(/=+$/, '')
  if (!cleaned) {
    throw new Error('Clé TOTP vide.')
  }
  let bits = 0
  let value = 0
  const bytes: number[] = []
  for (let i = 0; i < cleaned.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(cleaned[i])
    if (idx < 0) {
      throw new Error('Clé TOTP invalide : utilisez une clé Base32 ou un lien otpauth://.')
    }
    value = (value << 5) | idx
    bits += 5
    if (bits >= 8) {
      bits -= 8
      bytes.push((value >>> bits) & 0xff)
    }
  }
  if (bytes.length < 10) {
    throw new Error('Clé TOTP trop courte (au moins 16 caractères Base32 requis).')
  }
  return Buffer.from(bytes)
}

export function normalizeBase32(input: string): string {
  const cleaned = input.toUpperCase().replace(/[\s-]+/g, '').replace(/=+$/, '')
  decodeBase32(cleaned)
  return cleaned
}

function parseAlgorithm(raw?: string | null): TotpAlgorithm {
  if (!raw) return 'SHA1'
  const upper = raw.trim().toUpperCase().replace(/-/g, '')
  if (upper === 'SHA1' || upper === 'SHA256' || upper === 'SHA512') {
    return upper
  }
  throw new Error('Algorithme TOTP non pris en charge (SHA1, SHA256 ou SHA512).')
}

function parseDigits(raw?: string | number | null): number {
  if (raw === undefined || raw === null || raw === '') return 6
  const value = Number(raw)
  if (!Number.isInteger(value) || value < 6 || value > 8) {
    throw new Error('Nombre de chiffres TOTP invalide (6 à 8).')
  }
  return value
}

function parsePeriod(raw?: string | number | null): number {
  if (raw === undefined || raw === null || raw === '') return 30
  const value = Number(raw)
  if (!Number.isInteger(value) || value < 15 || value > 120) {
    throw new Error('Période TOTP invalide (15 à 120 secondes).')
  }
  return value
}

export function parseTotp(input: string): TotpConfig {
  const trimmed = input.trim()
  if (!trimmed) {
    throw new Error('Clé TOTP vide.')
  }

  if (/^otpauth:\/\//i.test(trimmed)) {
    let parsed: URL
    try {
      parsed = new URL(trimmed)
    } catch {
      throw new Error('Lien otpauth:// invalide.')
    }
    const type = parsed.hostname.toLowerCase()
    if (type !== 'totp') {
      throw new Error('Seuls les codes TOTP (otpauth://totp/...) sont pris en charge.')
    }
    const secretParam = parsed.searchParams.get('secret')
    if (!secretParam) {
      throw new Error('Le lien otpauth:// ne contient pas de paramètre secret.')
    }
    return {
      secret: normalizeBase32(secretParam),
      algorithm: parseAlgorithm(parsed.searchParams.get('algorithm')),
      digits: parseDigits(parsed.searchParams.get('digits')),
      period: parsePeriod(parsed.searchParams.get('period')),
    }
  }

  return {
    secret: normalizeBase32(trimmed),
    algorithm: 'SHA1',
    digits: 6,
    period: 30,
  }
}

export function extractOtpAuthMeta(input: string): { issuer?: string; account?: string } {
  const trimmed = input.trim()
  if (!/^otpauth:\/\/totp\//i.test(trimmed)) return {}
  try {
    const parsed = new URL(trimmed)
    const rawLabel = decodeURIComponent(parsed.pathname.replace(/^\/+/, ''))
    const paramIssuer = parsed.searchParams.get('issuer')?.trim() || ''
    let labelIssuer = ''
    let account = ''
    if (rawLabel.includes(':')) {
      const idx = rawLabel.indexOf(':')
      labelIssuer = rawLabel.slice(0, idx).trim()
      account = rawLabel.slice(idx + 1).trim()
    } else {
      account = rawLabel.trim()
    }
    return {
      issuer: paramIssuer || labelIssuer || undefined,
      account: account || undefined,
    }
  } catch {
    return {}
  }
}

export function normalizeTotpConfig(raw: unknown): TotpConfig | undefined {
  if (!raw) return undefined
  if (typeof raw === 'string') {
    const trimmed = raw.trim()
    return trimmed ? parseTotp(trimmed) : undefined
  }
  if (typeof raw !== 'object') return undefined
  const candidate = raw as Partial<TotpConfig>
  if (typeof candidate.secret !== 'string' || !candidate.secret.trim()) return undefined
  return {
    secret: normalizeBase32(candidate.secret),
    algorithm: parseAlgorithm(candidate.algorithm),
    digits: parseDigits(candidate.digits),
    period: parsePeriod(candidate.period),
  }
}

export function formatTotpInput(config?: TotpConfig): string | undefined {
  if (!config?.secret) return undefined
  if (config.algorithm === 'SHA1' && config.digits === 6 && config.period === 30) {
    return config.secret
  }
  const params = new URLSearchParams({
    secret: config.secret,
    algorithm: config.algorithm,
    digits: String(config.digits),
    period: String(config.period),
  })
  return `otpauth://totp/Serenity?${params.toString()}`
}

export function generateTotp(config: TotpConfig, now = Date.now()): TotpCode {
  const key = decodeBase32(config.secret)
  const period = parsePeriod(config.period)
  const digits = parseDigits(config.digits)
  const algo = ALGORITHMS[parseAlgorithm(config.algorithm)]

  const step = Math.max(0, Math.floor(now / 1000 / period))
  const counter = Buffer.alloc(8)
  counter.writeUInt32BE(Math.floor(step / 0x100000000), 0)
  counter.writeUInt32BE(step >>> 0, 4)

  const hmac = crypto.createHmac(algo, key).update(counter).digest()
  const offset = hmac[hmac.length - 1] & 0x0f
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff)

  const mod = 10 ** digits
  const code = String(binary % mod).padStart(digits, '0')
  const expiresAt = (step + 1) * period * 1000
  const remaining = Math.max(1, Math.ceil((expiresAt - now) / 1000))

  return { code, remaining, period, expiresAt }
}
