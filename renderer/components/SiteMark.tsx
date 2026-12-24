import React, { useEffect, useRef, useState } from 'react'
import Icon, { type SymbolName } from './Icon'

const clientCache = new Map<string, string | null>()

function cacheKey(url: string) {
  const raw = url.trim()
  if (!raw) return ''
  try {
    return new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(raw) ? raw : 'https://' + raw).origin
  } catch {
    return raw
  }
}

export function clearClientFaviconCache() {
  clientCache.clear()
}

export default function SiteMark({ url, enabled = true, fallback = 'globe', compact = false }: {
  url: string
  enabled?: boolean
  fallback?: SymbolName
  compact?: boolean
}) {
  const holder = useRef<HTMLSpanElement>(null)
  const key = cacheKey(url)
  const [icon, setIcon] = useState<string | null>(() => (enabled && key ? clientCache.get(key) ?? null : null))

  useEffect(() => {
    if (!enabled || !key) {
      setIcon(null)
      return
    }
    if (clientCache.has(key)) {
      setIcon(clientCache.get(key) ?? null)
      return
    }
    let active = true
    setIcon(null)
    const load = () => {
      window.ipc.favicon(url).then(src => {
        const value = src || null
        if (clientCache.size >= 128) clientCache.delete(clientCache.keys().next().value!)
        clientCache.set(key, value)
        if (active) setIcon(value)
      }).catch(() => {})
    }
    if (typeof IntersectionObserver === 'undefined') {
      load()
      return () => { active = false }
    }
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting || !active) return
      observer.disconnect()
      load()
    })
    if (holder.current) observer.observe(holder.current)
    return () => { active = false; observer.disconnect() }
  }, [url, key, enabled])

  return <span className={compact ? 'site-mark compact' : 'site-mark'} ref={holder} aria-hidden="true">
    {icon ? <img src={icon} alt="" onError={() => { if (key) clientCache.set(key, null); setIcon(null) }} />
      : <Icon name={fallback} size={compact ? 17 : 20} />}
  </span>
}
