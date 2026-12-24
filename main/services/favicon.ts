import crypto from 'crypto'
import { promises as fs } from 'fs'
import path from 'path'

const maxBytes = 256 * 1024
const maxHtmlBytes = 128 * 1024
const maxRedirects = 3
const cacheLimit = 128
const cacheTtlMs = 300_000
const diskCacheTtlMs = 7 * 24 * 60 * 60 * 1000
const diskCacheLimit = 250
const requestTimeoutMs = 6000
const redirectStatuses = new Set([301, 302, 303, 307, 308])
const allowedInlineMimes = new Set([
  'image/png',
  'image/x-icon',
  'image/vnd.microsoft.icon',
  'image/svg+xml',
  'image/webp',
  'image/gif',
  'image/jpeg',
  'image/avif',
])

const cache = new Map<string, { expires: number; result: Promise<string | null> }>()
let session = new AbortController()
let diskCacheDir: string | null = null

export function setFaviconCacheDir(dir: string | null) {
  diskCacheDir = dir
}

export function clearFavicons() {
  session.abort()
  session = new AbortController()
  cache.clear()
}

export async function purgeFaviconDiskCache() {
  clearFavicons()
  if (!diskCacheDir) return
  try {
    await fs.rm(diskCacheDir, { recursive: true, force: true })
  } catch {
    // Ignore cleanup errors.
  }
}

function diskPathForOrigin(origin: string): string | null {
  if (!diskCacheDir) return null
  const hash = crypto.createHash('sha256').update(origin, 'utf8').digest('hex')
  return path.join(diskCacheDir, `${hash}.json`)
}

async function readDiskFavicon(origin: string): Promise<string | null> {
  const target = diskPathForOrigin(origin)
  if (!target) return null
  try {
    const raw = await fs.readFile(target, 'utf8')
    const parsed = JSON.parse(raw) as { dataUrl?: unknown; savedAt?: unknown }
    if (
      typeof parsed?.dataUrl === 'string'
      && parsed.dataUrl.startsWith('data:image/')
      && typeof parsed.savedAt === 'number'
      && Date.now() - parsed.savedAt < diskCacheTtlMs
    ) {
      return parsed.dataUrl
    }
    await fs.unlink(target).catch(() => {})
  } catch {
    // Cache miss or unreadable file.
  }
  return null
}

async function writeDiskFavicon(origin: string, dataUrl: string): Promise<void> {
  const target = diskPathForOrigin(origin)
  if (!target || !diskCacheDir) return
  try {
    await fs.mkdir(diskCacheDir, { recursive: true })
    const tmp = `${target}.tmp`
    await fs.writeFile(tmp, JSON.stringify({ dataUrl, savedAt: Date.now() }), 'utf8')
    await fs.rename(tmp, target)
    // Best-effort cap disk cache size
    const files = await fs.readdir(diskCacheDir)
    if (files.length > diskCacheLimit) {
      const stats = await Promise.all(
        files.map(async (name) => {
          const full = path.join(diskCacheDir!, name)
          try {
            const st = await fs.stat(full)
            return { full, mtime: st.mtimeMs }
          } catch {
            return null
          }
        })
      )
      const sorted = stats.filter((s): s is { full: string; mtime: number } => Boolean(s))
        .sort((a, b) => a.mtime - b.mtime)
      const excess = sorted.slice(0, sorted.length - diskCacheLimit)
      await Promise.all(excess.map((item) => fs.unlink(item.full).catch(() => {})))
    }
  } catch {
    // Disk cache is best-effort only.
  }
}

function siteOrigin(value: string) {
  const raw = value.trim()
  if (!raw || /[\s\\]/.test(raw)) return null
  const site = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(raw) ? raw : 'https://' + raw)
  if (!['https:', 'http:'].includes(site.protocol) || site.username || site.password) return null
  return site.origin
}

function isPrivateIpv4(host: string) {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host)
  if (!match) return false
  const parts = match.slice(1).map(Number)
  if (parts.some(n => n > 255)) return false
  const [a, b] = parts
  return a === 0 || a === 10 || a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127)
}

function isLocalOrPrivateHost(hostname: string) {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase().replace(/\.$/, '')
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return true
  if (isPrivateIpv4(host)) return true
  if (host === '::' || host === '::1') return true
  if (host.startsWith('::ffff:')) {
    const mapped = host.slice(7)
    if (isPrivateIpv4(mapped)) return true
    const hex = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(mapped)
    if (hex) {
      const hi = parseInt(hex[1], 16)
      const lo = parseInt(hex[2], 16)
      return isPrivateIpv4(`${hi >> 8}.${hi & 0xff}.${lo >> 8}.${lo & 0xff}`)
    }
  }
  if (/^(fc|fd|fe[89ab])[0-9a-f]{0,2}:/i.test(host)) return true
  return false
}

function isSafeTarget(target: URL, initialOrigin: URL) {
  if (!['https:', 'http:'].includes(target.protocol) || target.username || target.password) return false
  if (initialOrigin.protocol === 'https:' && target.protocol !== 'https:') return false
  if (!isLocalOrPrivateHost(initialOrigin.hostname) && isLocalOrPrivateHost(target.hostname)) return false
  return true
}

function looksLikeHtml(bytes: Uint8Array) {
  const start = Buffer.from(bytes.subarray(0, 128)).toString('utf8').replace(/^\uFEFF/, '').trimStart().toLowerCase()
  return start.startsWith('<!doctype html') || start.startsWith('<html') || start.startsWith('<head') || start.startsWith('<body')
}

function sniffImageMime(bytes: Uint8Array): string | null {
  if (bytes.length >= 8 &&
      bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
      bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) {
    return 'image/png'
  }
  if (bytes.length >= 4 && bytes[0] === 0x00 && bytes[1] === 0x00 &&
      (bytes[2] === 0x01 || bytes[2] === 0x02) && bytes[3] === 0x00) {
    return 'image/x-icon'
  }
  if (bytes.length >= 6) {
    const head6 = Buffer.from(bytes.subarray(0, 6)).toString('ascii')
    if (head6 === 'GIF87a' || head6 === 'GIF89a') return 'image/gif'
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg'
  }
  if (bytes.length >= 12 &&
      Buffer.from(bytes.subarray(0, 4)).toString('ascii') === 'RIFF' &&
      Buffer.from(bytes.subarray(8, 12)).toString('ascii') === 'WEBP') {
    return 'image/webp'
  }
  if (bytes.length >= 2 && bytes[0] === 0x42 && bytes[1] === 0x4d) {
    return 'image/bmp'
  }
  if (bytes.length >= 12 && Buffer.from(bytes.subarray(4, 8)).toString('ascii') === 'ftyp') {
    const brand = Buffer.from(bytes.subarray(8, 12)).toString('ascii')
    if (brand === 'avif' || brand === 'avis') return 'image/avif'
  }
  const text = Buffer.from(bytes.subarray(0, 512)).toString('utf8')
    .replace(/^\uFEFF/, '')
    .replace(/^(\s*(<\?xml[\s\S]*?\?>|<!--[\s\S]*?-->|<!doctype\s+svg[^>]*>))+/i, '')
    .trimStart()
  if (/^<svg[\s>]/i.test(text)) return 'image/svg+xml'
  return null
}

function resolveImageMime(bytes: Uint8Array, headerMime?: string) {
  if (headerMime && !headerMime.startsWith('image/') && headerMime !== 'application/octet-stream') return null
  if (looksLikeHtml(bytes)) return null
  if (headerMime?.startsWith('image/')) return headerMime
  return sniffImageMime(bytes)
}

async function safeFetch(url: string, initialOrigin: URL, signal: AbortSignal, accept: string) {
  let current = new URL(url)
  for (let hop = 0; hop <= maxRedirects; hop++) {
    if (!isSafeTarget(current, initialOrigin)) return null
    const response = await fetch(current.href, {
      credentials: 'omit',
      redirect: 'manual',
      signal,
      headers: { Accept: accept },
    })
    if (redirectStatuses.has(response.status)) {
      const location = response.headers.get('location')
      await response.body?.cancel()
      if (!location || hop === maxRedirects) return null
      try {
        current = new URL(location, current)
      } catch {
        return null
      }
      continue
    }
    return { response, url: current }
  }
  return null
}

async function readStream(response: Response, limit: number, truncate: boolean) {
  if (!response.body) return null
  const declared = Number(response.headers.get('content-length'))
  if (!truncate && Number.isFinite(declared) && declared > limit) {
    await response.body.cancel()
    return null
  }
  const reader = response.body.getReader()
  const parts: Uint8Array[] = []
  let size = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    if (size + value.byteLength > limit) {
      if (truncate) {
        parts.push(value.subarray(0, limit - size))
        size = limit
        await reader.cancel()
        break
      }
      await reader.cancel()
      return null
    }
    size += value.byteLength
    parts.push(value)
    if (truncate) {
      const chunk = Buffer.from(value).toString('utf8')
      if (/<\/head>/i.test(chunk)) {
        await reader.cancel()
        break
      }
    }
  }
  return size ? Buffer.concat(parts) : null
}

function validateInlineIcon(href: string): string | null {
  if (href.length > maxBytes * 1.4) return null
  const match = /^data:([a-z0-9.+-]+\/[a-z0-9.+-]+)(;[^,]*)?,([\s\S]*)$/i.exec(href)
  if (!match) return null
  const mime = match[1].toLowerCase()
  if (!allowedInlineMimes.has(mime)) return null
  const params = (match[2] ?? '').toLowerCase()
  const payload = match[3]
  try {
    const bytes = params.includes(';base64')
      ? Buffer.from(payload, 'base64')
      : Buffer.from(decodeURIComponent(payload), 'utf8')
    if (!bytes.length || bytes.length > maxBytes || looksLikeHtml(bytes)) return null
    if (mime === 'image/svg+xml' && sniffImageMime(bytes) !== 'image/svg+xml') return null
    return 'data:' + mime + ';base64,' + bytes.toString('base64')
  } catch {
    return null
  }
}

function parseLinkAttributes(tag: string) {
  const attrs: Record<string, string> = {}
  const pattern = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g
  let match: RegExpExecArray | null
  while ((match = pattern.exec(tag))) {
    const key = match[1].toLowerCase()
    const raw = match[2] ?? match[3] ?? match[4] ?? ''
    attrs[key] = raw.replace(/&amp;/gi, '&').trim()
  }
  return attrs
}

function parseMaxSize(sizes?: string) {
  if (!sizes) return 0
  if (/\bany\b/i.test(sizes)) return 96
  let best = 0
  for (const part of sizes.split(/\s+/)) {
    const match = /^(\d+)x(\d+)$/i.exec(part)
    if (match) best = Math.max(best, Math.min(Number(match[1]), Number(match[2])))
  }
  return best
}

export function extractIconLinks(html: string, baseUrl: string, initialOrigin = new URL(baseUrl)): string[] {
  const headEnd = html.search(/<\/head>/i)
  const slice = headEnd >= 0 ? html.slice(0, headEnd) : html
  const candidates: { href: string; score: number }[] = []
  const seen = new Set<string>()
  const base = new URL(baseUrl)

  const linkPattern = /<link\b[^>]*>/gi
  let linkMatch: RegExpExecArray | null
  while ((linkMatch = linkPattern.exec(slice))) {
    const attrs = parseLinkAttributes(linkMatch[0])
    if (!attrs.rel || !attrs.href) continue
    const rels = attrs.rel.toLowerCase().split(/\s+/)
    const isIcon = rels.includes('icon')
    const isApple = rels.includes('apple-touch-icon') || rels.includes('apple-touch-icon-precomposed')
    if (!isIcon && !isApple) continue

    let resolved: string
    if (attrs.href.toLowerCase().startsWith('data:')) {
      const inline = validateInlineIcon(attrs.href)
      if (!inline) continue
      resolved = inline
    } else {
      let target: URL
      try {
        target = new URL(attrs.href, base)
      } catch {
        continue
      }
      if (!isSafeTarget(target, initialOrigin)) continue
      resolved = target.href
    }

    if (seen.has(resolved)) continue
    seen.add(resolved)

    const type = (attrs.type ?? '').toLowerCase()
    const lowerHref = resolved.toLowerCase()
    const isSvg = type.includes('svg') || lowerHref.endsWith('.svg') || lowerHref.startsWith('data:image/svg+xml')
    const size = parseMaxSize(attrs.sizes)

    let score = isIcon ? 60 : 40
    if (isSvg) score += 40
    else if (size >= 32 && size <= 192) score += 30
    else if (size > 192) score += 20
    else if (size > 0) score += 10
    if (type.includes('png') || lowerHref.endsWith('.png')) score += 8
    else if (type.includes('webp') || lowerHref.endsWith('.webp')) score += 6
    candidates.push({ href: resolved, score })
  }

  candidates.sort((a, b) => b.score - a.score)
  return candidates.slice(0, 4).map(c => c.href)
}

async function fetchImage(url: string, initialOrigin: URL, signal: AbortSignal) {
  if (url.startsWith('data:')) return validateInlineIcon(url)
  const fetched = await safeFetch(url, initialOrigin, signal, 'image/avif,image/webp,image/png,image/svg+xml,image/*,*/*;q=0.5')
  if (!fetched) return null
  const { response } = fetched
  const mime = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
  if (!response.ok || !response.body ||
      (mime && !mime.startsWith('image/') && mime !== 'application/octet-stream')) {
    await response.body?.cancel()
    return null
  }
  const bytes = await readStream(response, maxBytes, false)
  if (!bytes) return null
  const type = resolveImageMime(bytes, mime)
  if (!type) return null
  return 'data:' + type + ';base64,' + bytes.toString('base64')
}

async function discoverFromHtml(origin: string, initialOrigin: URL, signal: AbortSignal) {
  const fetched = await safeFetch(origin + '/', initialOrigin, signal, 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1')
  if (!fetched) return { links: [] as string[], finalOrigin: null as string | null }
  const { response, url } = fetched
  const mime = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
  if (!response.ok || !response.body || (mime && !mime.includes('html') && !mime.includes('xml'))) {
    await response.body?.cancel()
    return { links: [] as string[], finalOrigin: url.origin }
  }
  const bytes = await readStream(response, maxHtmlBytes, true)
  if (!bytes) return { links: [] as string[], finalOrigin: url.origin }
  return { links: extractIconLinks(bytes.toString('utf8'), url.href, initialOrigin), finalOrigin: url.origin }
}

async function download(origin: string, signal: AbortSignal) {
  // Request only the site's origin, never the saved login path, cookies or query.
  const initialOrigin = new URL(origin)
  const tried = new Set<string>()
  const attempt = async (target: string) => {
    if (tried.has(target)) return null
    tried.add(target)
    try {
      return await fetchImage(target, initialOrigin, signal)
    } catch {
      return null
    }
  }

  const direct = await attempt(origin + '/favicon.ico')
  if (direct) return direct

  let baseOrigin = origin
  try {
    const { links, finalOrigin } = await discoverFromHtml(origin, initialOrigin, signal)
    if (finalOrigin) baseOrigin = finalOrigin
    for (const candidate of links) {
      const icon = await attempt(candidate)
      if (icon) return icon
    }
  } catch {
    // Fall through to common static root icons.
  }

  if (baseOrigin !== origin) {
    const redirectedIco = await attempt(baseOrigin + '/favicon.ico')
    if (redirectedIco) return redirectedIco
  }

  for (const fallback of ['/favicon.svg', '/favicon.png', '/apple-touch-icon.png']) {
    const icon = await attempt(baseOrigin + fallback)
    if (icon) return icon
  }
  return null
}

export async function favicon(value: string) {
  try {
    const origin = siteOrigin(value)
    if (!origin) return null
    const cached = cache.get(origin)
    if (cached && cached.expires > Date.now()) return cached.result
    if (cache.size >= cacheLimit) cache.delete(cache.keys().next().value!)
    const signal = AbortSignal.any([session.signal, AbortSignal.timeout(requestTimeoutMs)])
    const result = (async () => {
      const fromDisk = await readDiskFavicon(origin)
      if (fromDisk) return fromDisk
      const fetched = await download(origin, signal).catch(() => null)
      if (fetched) void writeDiskFavicon(origin, fetched)
      return fetched
    })()
    cache.set(origin, { result, expires: Date.now() + cacheTtlMs })
    return result
  } catch {
    return null
  }
}
