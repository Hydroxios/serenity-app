export type UrlMatchRule = 'base-domain' | 'host' | 'exact' | 'never'

const MULTI_PART_TLDS = new Set([
  'co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'me.uk',
  'com.au', 'net.au', 'org.au', 'gov.au',
  'co.jp', 'ne.jp', 'or.jp', 'go.jp',
  'com.br', 'net.br', 'org.br', 'gov.br',
  'co.nz', 'org.nz', 'govt.nz',
  'co.za', 'org.za', 'gov.za',
  'co.in', 'org.in', 'gov.in',
  'com.mx', 'org.mx', 'gob.mx',
  'com.cn', 'net.cn', 'org.cn',
  'com.tw', 'org.tw',
  'com.sg', 'com.hk', 'co.kr', 'co.il',
  'gouv.fr', 'asso.fr', 'nom.fr',
  'com.es', 'org.es', 'gob.es',
  'com.tr', 'org.tr', 'gov.tr',
  'com.ar', 'com.co', 'com.pe', 'com.pl',
])

export function isIpHost(host: string): boolean {
  const clean = host.replace(/^\[|\]$/g, '')
  return /^(\d{1,3}\.){3}\d{1,3}$/.test(clean) || clean.includes(':')
}

export function isLocalHost(host: string): boolean {
  const lower = host.toLowerCase()
  return lower === 'localhost' || lower === '127.0.0.1' || lower === '::1' || lower === '[::1]'
}

export function parseSafeUrl(raw: string): URL | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  try {
    return new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`)
  } catch {
    return null
  }
}

export function getBaseDomain(hostname: string): string {
  const host = hostname.toLowerCase().replace(/\.+$/, '')
  if (!host || isLocalHost(host) || isIpHost(host)) return host
  const parts = host.split('.').filter(Boolean)
  if (parts.length <= 2) return host
  const lastTwo = `${parts[parts.length - 2]}.${parts[parts.length - 1]}`
  if (MULTI_PART_TLDS.has(lastTwo) && parts.length >= 3) {
    return `${parts[parts.length - 3]}.${lastTwo}`
  }
  return lastTwo
}

export function sanitizeMatchRule(raw: unknown): UrlMatchRule {
  if (raw === 'host' || raw === 'exact' || raw === 'never' || raw === 'base-domain') {
    return raw
  }
  return 'base-domain'
}

export function sanitizeExtraUrls(raw: unknown, primaryUrl?: string): string[] {
  if (!Array.isArray(raw)) return []
  const primaryNorm = (primaryUrl || '').trim().toLowerCase()
  const seen = new Set<string>(primaryNorm ? [primaryNorm] : [])
  const out: string[] = []
  for (const item of raw) {
    if (typeof item !== 'string') continue
    const trimmed = item.trim()
    if (!trimmed) continue
    const key = trimmed.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(trimmed)
  }
  return out
}

export function matchesUrl(
  storedUrl: string,
  targetUrl: string,
  rule: UrlMatchRule = 'base-domain'
): boolean {
  if (rule === 'never') return false
  const stored = parseSafeUrl(storedUrl)
  const target = parseSafeUrl(targetUrl)
  if (!stored || !target) {
    return storedUrl.trim().toLowerCase() === targetUrl.trim().toLowerCase()
  }

  // Never downgrade an HTTPS stored credential onto an unencrypted HTTP public page.
  if (stored.protocol === 'https:' && target.protocol === 'http:' && !isLocalHost(target.hostname)) {
    return false
  }

  if (rule === 'exact') {
    if (stored.origin !== target.origin) return false
    const sp = stored.pathname.replace(/\/+$/, '')
    const tp = target.pathname.replace(/\/+$/, '')
    return !sp || tp === sp || tp.startsWith(`${sp}/`)
  }

  const storedHost = stored.hostname.toLowerCase()
  const targetHost = target.hostname.toLowerCase()

  // Localhost and IP addresses require exact host + port match.
  if (isLocalHost(storedHost) || isIpHost(storedHost) || isLocalHost(targetHost) || isIpHost(targetHost)) {
    return storedHost === targetHost && stored.port === target.port
  }

  if (rule === 'host') {
    return storedHost === targetHost
  }

  // base-domain: matches registrable domain and its subdomains (e.g. github.com <-> gist.github.com)
  return getBaseDomain(storedHost) === getBaseDomain(targetHost)
}

export function matchesEntryUrls(
  primaryUrl: string,
  extraUrls: string[] | undefined,
  targetUrl: string,
  rule: UrlMatchRule = 'base-domain'
): boolean {
  if (rule === 'never') return false
  if (matchesUrl(primaryUrl, targetUrl, rule)) return true
  if (Array.isArray(extraUrls)) {
    for (const alt of extraUrls) {
      if (matchesUrl(alt, targetUrl, rule)) return true
    }
  }
  return false
}
