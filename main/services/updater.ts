import crypto from 'crypto'
import { execFile } from 'child_process'
import { createWriteStream, promises as fs } from 'fs'
import path from 'path'
import { promisify } from 'util'

const execFileAsync = promisify(execFile)

export type UpdateManifest = {
  version: string
  url: string
  sha256: string
  size?: number
  notes?: string
  publishedAt?: string
  signature?: string
}

export type UpdateCheckResult = {
  updateAvailable: boolean
  currentVersion: string
  latestVersion: string
  manifest: UpdateManifest
  signatureVerified: boolean
}

export type AuthenticodeStatus = 'Valid' | 'NotSigned' | 'HashMismatch' | 'NotTrusted' | 'UnknownError' | string

export type VerifiedDownload = {
  filePath: string
  sha256: string
  version: string
  signatureMethod: 'ed25519' | 'authenticode' | 'ed25519+authenticode'
}

const MAX_MANIFEST_BYTES = 256 * 1024
const MAX_INSTALLER_BYTES = 250 * 1024 * 1024
const MAX_REDIRECTS = 3

function parseSemver(raw: string): { major: number; minor: number; patch: number; pre: (string | number)[] } {
  const cleaned = raw.trim().replace(/^v/i, '')
  const match = cleaned.match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/)
  if (!match) {
    throw new Error(`Version invalide : ${raw}`)
  }
  const pre = match[4]
    ? match[4].split('.').map((part) => (/^\d+$/.test(part) ? Number(part) : part.toLowerCase()))
    : []
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    pre,
  }
}

export function compareVersions(a: string, b: string): number {
  const va = parseSemver(a)
  const vb = parseSemver(b)
  for (const key of ['major', 'minor', 'patch'] as const) {
    if (va[key] !== vb[key]) return va[key] > vb[key] ? 1 : -1
  }
  if (va.pre.length === 0 && vb.pre.length === 0) return 0
  if (va.pre.length === 0) return 1
  if (vb.pre.length === 0) return -1

  const len = Math.max(va.pre.length, vb.pre.length)
  for (let i = 0; i < len; i++) {
    const pa = va.pre[i]
    const pb = vb.pre[i]
    if (pa === undefined) return -1
    if (pb === undefined) return 1
    if (pa === pb) continue
    if (typeof pa === 'number' && typeof pb === 'number') return pa > pb ? 1 : -1
    if (typeof pa === 'number') return -1
    if (typeof pb === 'number') return 1
    return pa > pb ? 1 : -1
  }
  return 0
}

export function validateUpdateUrl(rawUrl: string, allowLocalHttp = false): URL {
  let parsed: URL
  try {
    parsed = new URL(rawUrl.trim())
  } catch {
    throw new Error('URL de mise à jour invalide.')
  }
  if (parsed.protocol === 'https:') return parsed
  if (
    allowLocalHttp &&
    parsed.protocol === 'http:' &&
    (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost')
  ) {
    return parsed
  }
  throw new Error('Seules les URL HTTPS sont autorisées pour les mises à jour.')
}

export function canonicalManifestMessage(manifest: Pick<UpdateManifest, 'version' | 'sha256' | 'url'>): string {
  return `${manifest.version.trim()}\n${manifest.sha256.trim().toLowerCase()}\n${manifest.url.trim()}`
}

export function verifyManifestSignature(
  manifest: UpdateManifest,
  publicKeyPem: string
): boolean {
  if (!manifest.signature || typeof manifest.signature !== 'string') {
    return false
  }
  try {
    const message = Buffer.from(canonicalManifestMessage(manifest), 'utf8')
    const sig = Buffer.from(manifest.signature.trim(), 'base64')
    if (sig.length === 0) return false
    return crypto.verify(null, message, publicKeyPem.trim(), sig)
  } catch {
    return false
  }
}

export function parseUpdateManifest(raw: unknown, allowLocalHttp = false): UpdateManifest {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Manifeste de mise à jour invalide.')
  }
  const m = raw as Partial<UpdateManifest>
  if (typeof m.version !== 'string' || !m.version.trim()) {
    throw new Error('Version manquante dans le manifeste.')
  }
  parseSemver(m.version)

  if (typeof m.url !== 'string' || !m.url.trim()) {
    throw new Error('URL de téléchargement manquante dans le manifeste.')
  }
  validateUpdateUrl(m.url, allowLocalHttp)

  if (typeof m.sha256 !== 'string' || !/^[0-9a-fA-F]{64}$/.test(m.sha256.trim())) {
    throw new Error('Empreinte SHA-256 invalide dans le manifeste.')
  }

  return {
    version: m.version.trim(),
    url: m.url.trim(),
    sha256: m.sha256.trim().toLowerCase(),
    size: typeof m.size === 'number' && Number.isFinite(m.size) && m.size > 0 ? m.size : undefined,
    notes: typeof m.notes === 'string' ? m.notes.trim() : undefined,
    publishedAt: typeof m.publishedAt === 'string' ? m.publishedAt.trim() : undefined,
    signature: typeof m.signature === 'string' && m.signature.trim() ? m.signature.trim() : undefined,
  }
}

async function fetchSafe(
  rawUrl: string,
  options: { allowLocalHttp?: boolean; signal?: AbortSignal; timeoutMs?: number }
): Promise<Response> {
  let current = validateUpdateUrl(rawUrl, options.allowLocalHttp)
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const timeout = AbortSignal.timeout(options.timeoutMs ?? 15000)
    const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout
    const response = await fetch(current.toString(), {
      redirect: 'manual',
      headers: { 'User-Agent': 'Serenity-Updater/1.4' },
      signal,
    })
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location')
      if (!location || hop === MAX_REDIRECTS) {
        throw new Error('Redirection de mise à jour invalide.')
      }
      const next = new URL(location, current)
      current = validateUpdateUrl(next.toString(), options.allowLocalHttp)
      continue
    }
    if (!response.ok) {
      throw new Error(`Serveur de mise à jour indisponible (HTTP ${response.status}).`)
    }
    return response
  }
  throw new Error('Trop de redirections lors de la mise à jour.')
}

export async function checkForUpdate(
  feedUrl: string,
  currentVersion: string,
  options: { publicKeyPem?: string; allowLocalHttp?: boolean; signal?: AbortSignal } = {}
): Promise<UpdateCheckResult> {
  const response = await fetchSafe(feedUrl, {
    allowLocalHttp: options.allowLocalHttp,
    signal: options.signal,
    timeoutMs: 12000,
  })
  const text = await response.text()
  if (Buffer.byteLength(text, 'utf8') > MAX_MANIFEST_BYTES) {
    throw new Error('Manifeste de mise à jour trop volumineux.')
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new Error('Manifeste de mise à jour JSON invalide.')
  }
  const manifest = parseUpdateManifest(parsed, options.allowLocalHttp)
  const publicKey = options.publicKeyPem?.trim()
  let signatureVerified = false
  if (publicKey) {
    signatureVerified = verifyManifestSignature(manifest, publicKey)
    if (!signatureVerified) {
      throw new Error('Signature Ed25519 du manifeste invalide.')
    }
  }
  const updateAvailable = compareVersions(manifest.version, currentVersion) > 0
  return {
    updateAvailable,
    currentVersion,
    latestVersion: manifest.version,
    manifest,
    signatureVerified,
  }
}

export async function verifyWindowsAuthenticode(filePath: string): Promise<AuthenticodeStatus> {
  if (process.platform !== 'win32') return 'NotSigned'
  try {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        'param($p) (Get-AuthenticodeSignature -LiteralPath $p).Status',
        filePath,
      ],
      { timeout: 15000 }
    )
    return stdout.trim() || 'UnknownError'
  } catch {
    return 'UnknownError'
  }
}

export async function downloadAndVerifyUpdate(
  manifest: UpdateManifest,
  targetDir: string,
  options: {
    publicKeyPem?: string
    allowLocalHttp?: boolean
    verifyAuthenticode?: (filePath: string) => Promise<AuthenticodeStatus>
    onProgress?: (percent: number) => void
    signal?: AbortSignal
  } = {}
): Promise<VerifiedDownload> {
  const validated = parseUpdateManifest(manifest, options.allowLocalHttp)
  const publicKey = options.publicKeyPem?.trim()
  let ed25519Ok = false

  if (publicKey) {
    ed25519Ok = verifyManifestSignature(validated, publicKey)
    if (!ed25519Ok) {
      throw new Error('Signature Ed25519 invalide : téléchargement annulé.')
    }
  }

  await fs.mkdir(targetDir, { recursive: true })
  const safeVersion = validated.version.replace(/[^0-9A-Za-z._-]/g, '_')
  const ext = path.extname(new URL(validated.url).pathname) || '.exe'
  const safeExt = /^\.[0-9A-Za-z]{1,8}$/.test(ext) ? ext : '.exe'
  const filePath = path.join(targetDir, `Serenity-Update-${safeVersion}${safeExt}`)
  const tempPath = `${filePath}.part`

  const removeTemp = async (p: string) => {
    try { await fs.unlink(p) } catch { /* ignore */ }
  }

  try {
    const response = await fetchSafe(validated.url, {
      allowLocalHttp: options.allowLocalHttp,
      signal: options.signal,
      timeoutMs: 120000,
    })

    const declaredLen = Number(response.headers.get('content-length') || validated.size || 0)
    if (declaredLen > MAX_INSTALLER_BYTES) {
      throw new Error('Fichier de mise à jour trop volumineux.')
    }

    const hash = crypto.createHash('sha256')
    const out = createWriteStream(tempPath)
    let downloaded = 0

    try {
      if (!response.body) {
        const buf = Buffer.from(await response.arrayBuffer())
        if (buf.length > MAX_INSTALLER_BYTES) throw new Error('Fichier de mise à jour trop volumineux.')
        hash.update(buf)
        downloaded = buf.length
        out.write(buf)
      } else {
        const reader = response.body.getReader()
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          if (!value) continue
          downloaded += value.byteLength
          if (downloaded > MAX_INSTALLER_BYTES) {
            throw new Error('Fichier de mise à jour trop volumineux.')
          }
          hash.update(value)
          if (!out.write(value)) {
            await new Promise<void>((resolve, reject) => {
              out.once('drain', resolve)
              out.once('error', reject)
            })
          }
          if (declaredLen > 0 && options.onProgress) {
            options.onProgress(Math.min(99, Math.round((downloaded / declaredLen) * 100)))
          }
        }
      }
      await new Promise<void>((resolve, reject) => {
        out.end(() => resolve())
        out.once('error', reject)
      })
    } catch (err) {
      out.destroy()
      throw err
    }

    if (validated.size && downloaded !== validated.size) {
      throw new Error('Taille du fichier téléchargé non conforme au manifeste.')
    }

    const actualSha = hash.digest('hex').toLowerCase()
    const expectedBuf = Buffer.from(validated.sha256, 'hex')
    const actualBuf = Buffer.from(actualSha, 'hex')
    if (expectedBuf.length !== actualBuf.length || !crypto.timingSafeEqual(expectedBuf, actualBuf)) {
      throw new Error('Empreinte SHA-256 invalide : le fichier a peut-être été altéré.')
    }

    await fs.rename(tempPath, filePath)

    const authChecker = options.verifyAuthenticode
      ?? (process.platform === 'win32' ? verifyWindowsAuthenticode : undefined)

    let authenticodeOk = false
    if (authChecker) {
      const status = await authChecker(filePath)
      if (status === 'Valid') {
        authenticodeOk = true
      } else if (status !== 'NotSigned') {
        throw new Error(`Signature système invalide (${status}) : installation bloquée.`)
      }
    }

    if (!ed25519Ok && !authenticodeOk) {
      throw new Error('Signature non vérifiée : clé publique Ed25519 ou signature Windows requise.')
    }

    options.onProgress?.(100)
    const signatureMethod = ed25519Ok && authenticodeOk
      ? 'ed25519+authenticode'
      : ed25519Ok
        ? 'ed25519'
        : 'authenticode'

    return {
      filePath,
      sha256: actualSha,
      version: validated.version,
      signatureMethod,
    }
  } catch (error) {
    await removeTemp(tempPath)
    await removeTemp(filePath)
    throw error
  }
}
