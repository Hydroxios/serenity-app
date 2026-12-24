import crypto from 'crypto'

type Account = { id: string; username?: string; password: string }
export type Finding = { id: string; url: string; username?: string; weak: boolean; reused: boolean; breached: boolean | null }

async function lookup(prefix: string, signal: AbortSignal) {
  const response = await fetch('https://api.pwnedpasswords.com/range/' + prefix, {
    headers: { 'Add-Padding': 'true', 'User-Agent': 'Serenity-Audit/1.1' },
    redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
  })
  if (!response.ok) throw new Error('Lookup unavailable')
  return response.text()
}

export async function audit(entries: Record<string, Account[]>, online: boolean, signal: AbortSignal, query = lookup) {
  const accounts = Object.entries(entries).flatMap(([url, list]) => list.map(({ id, username, password }) => ({
    id, username, url,
    weak: password.length < 12 || /^(.)\1+$|^(password|motdepasse|azerty|qwerty|123456)[\d!@#$]*$/i.test(password),
    digest: crypto.createHash('sha1').update(password).digest('hex').toUpperCase(),
  })))
  const counts = new Map<string, number>()
  for (const { digest } of accounts) counts.set(digest, (counts.get(digest) || 0) + 1)
  const breaches = new Map<string, boolean>()
  if (online) {
    for (const digest of Array.from(counts.keys())) {
      signal.throwIfAborted()
      const data = await query(digest.slice(0, 5), signal)
      const lines = data.trim().split(/\r?\n/)
      if (!lines.every(line => /^[0-9A-F]{35}:\d+$/i.test(line))) throw new Error('Invalid response')
      breaches.set(digest, lines.some(line => line.slice(0, 35).toUpperCase() === digest.slice(5) && Number(line.slice(36)) > 0))
    }
  }
  return accounts.map(({ digest, ...account }): Finding => ({
    ...account, reused: counts.get(digest)! > 1, breached: breaches.get(digest) ?? null,
  }))
}
