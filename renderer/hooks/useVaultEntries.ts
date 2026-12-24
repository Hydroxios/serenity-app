import { useCallback, useEffect, useRef, useState } from 'react'

export type UrlMatchRule = 'base-domain' | 'host' | 'exact' | 'never'

export type VaultEntry = {
  deletedAt?: number
  favorite?: boolean
  folder?: string
  tags?: string[]
  urls?: string[]
  matchRule?: UrlMatchRule
  hasTotp?: boolean
  hasNotes?: boolean
  fieldCount?: number
  history?: { versionId: string; savedAt: number; url: string; username?: string }[]
  id: string
  url: string
  username?: string
}

export function useVaultEntries(
  masterVerified: boolean,
  options: { autoHideEnabled: boolean; autoHideSecondsSetting: number }
) {
  const [entries, setEntries] = useState<VaultEntry[]>([])
  const [error, setError] = useState<string | null>(null)
  const [visibleId, setVisibleId] = useState<string | null>(null)
  const [visiblePassword, setVisiblePassword] = useState<string | null>(null)
  const [entryError, setEntryError] = useState<string | null>(null)
  const [entryLoading, setEntryLoading] = useState(false)
  const requested = useRef<string | null>(null)
  const autoHideTimerRef = useRef<number | null>(null)
  const autoHideIntervalRef = useRef<number | null>(null)
  const [autoHideSeconds, setAutoHideSeconds] = useState<number | null>(null)

  const refresh = useCallback(() => {
    window.ipc.send('vault-list', null)
  }, [])

  useEffect(() => {
    const cleanupList = window.ipc.on('vault-list-result', (payload: unknown) => {
      if (!Array.isArray(payload)) return

      const legacy = payload.filter((value) => typeof value === 'string') as string[]
      if (legacy.length) {
        setEntries(legacy.map((url) => ({ id: url, url })))
        setError(null)
        return
      }

      const entries = payload
        .filter((value) => value && typeof value === 'object')
        .map((value) => {
          const entry = value as VaultEntry
          if (typeof entry.id !== 'string' || typeof entry.url !== 'string') return null
          return {
            ...entry,
            id: entry.id,
            url: entry.url,
            username: typeof entry.username === 'string' ? entry.username : undefined,
          }
        })
        .filter((entry) => Boolean(entry)) as VaultEntry[]
      setEntries(entries)
      requested.current = null
      setVisiblePassword(null)
      setVisibleId(null)
      setEntryLoading(false)
      setError(null)
    })
    const cleanupListError = window.ipc.on('vault-list-error', (message: unknown) => {
      setError(typeof message === 'string' ? message : 'Failed to load entries.')
    })
    const cleanupRemoveError = window.ipc.on('vault-remove-error', (message: unknown) => {
      setError(typeof message === 'string' ? message : 'Failed to remove entry.')
    })
    const cleanupRemoveResult = window.ipc.on('vault-remove-result', () => {
      setError(null)
    })
    const cleanupGetResult = window.ipc.on('vault-get-result', (payload: unknown) => {
      if (!payload || typeof payload !== 'object') return
      const { id, url, password } = payload as { id?: unknown; url?: unknown; password?: unknown }
      if (typeof id === 'string' && typeof url === 'string' && typeof password === 'string') {
        if (id !== requested.current) return
        setVisibleId(id)
        setVisiblePassword(password)
        setEntryError(null)
        setEntryLoading(false)
      }
    })
    const cleanupGetError = window.ipc.on('vault-get-error', (message: unknown) => {
      setEntryError(typeof message === 'string' ? message : 'Failed to load entry.')
      setEntryLoading(false)
    })
    const cleanupRemoteUpdate = window.ipc.on('vault-remote-updated', () => {
      refresh()
    })
    return () => {
      cleanupList()
      cleanupListError()
      cleanupRemoveError()
      cleanupRemoveResult()
      cleanupGetResult()
      cleanupGetError()
      cleanupRemoteUpdate()
    }
  }, [refresh])

  const removeEntry = useCallback((id: string) => {
    window.ipc.send('vault-remove', id)
  }, [])

  const viewEntry = useCallback((id: string) => {
    requested.current = visibleId === id ? null : id
    if (visibleId === id) {
      setVisibleId(null)
      setVisiblePassword(null)
      setEntryError(null)
      setEntryLoading(false)
      return
    }
    setEntryLoading(true)
    setEntryError(null)
    setVisibleId(id)
    setVisiblePassword(null)
    window.ipc.send('vault-get', id)
  }, [visibleId])

  const closeEntry = useCallback(() => {
    requested.current = null
    setVisibleId(null)
    setVisiblePassword(null)
    setEntryError(null)
    setEntryLoading(false)
  }, [])

  useEffect(() => {
    if (autoHideTimerRef.current) {
      window.clearTimeout(autoHideTimerRef.current)
      autoHideTimerRef.current = null
    }
    if (autoHideIntervalRef.current) {
      window.clearInterval(autoHideIntervalRef.current)
      autoHideIntervalRef.current = null
    }
    if (options.autoHideEnabled && visibleId && visiblePassword && !entryLoading && !entryError) {
      setAutoHideSeconds(options.autoHideSecondsSetting)
      autoHideIntervalRef.current = window.setInterval(() => {
        setAutoHideSeconds((prev) => (prev && prev > 1 ? prev - 1 : 1))
      }, 1000)
      autoHideTimerRef.current = window.setTimeout(() => {
        closeEntry()
      }, options.autoHideSecondsSetting * 1000)
    } else {
      setAutoHideSeconds(null)
    }
    return () => {
      if (autoHideTimerRef.current) {
        window.clearTimeout(autoHideTimerRef.current)
        autoHideTimerRef.current = null
      }
      if (autoHideIntervalRef.current) {
        window.clearInterval(autoHideIntervalRef.current)
        autoHideIntervalRef.current = null
      }
    }
  }, [visibleId, visiblePassword, entryLoading, entryError, closeEntry, options.autoHideEnabled, options.autoHideSecondsSetting])

  useEffect(() => {
    if (masterVerified) {
      refresh()
      return
    }
    requested.current = null
    setVisibleId(null)
    setVisiblePassword(null)
    setEntryError(null)
    setEntryLoading(false)
    setEntries([])
    setError(null)
  }, [masterVerified, refresh])

  return {
    entries,
    error,
    refresh,
    removeEntry,
    viewEntry,
    closeEntry,
    visibleId,
    visiblePassword,
    entryError,
    entryLoading,
    autoHideSeconds,
  }
}
