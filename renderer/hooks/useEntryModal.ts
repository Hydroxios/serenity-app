import { useCallback, useEffect, useMemo, useState } from 'react'

import type { UrlMatchRule } from './useVaultEntries'

type Mode = 'add' | 'edit'

export type EntryDraft = {
  folder?: string
  tags?: string[]
  favorite?: boolean
  id?: string
  url: string
  urls?: string[]
  matchRule?: UrlMatchRule
  username?: string
  password: string
  totp?: string
  notes?: string
  fields?: { id: string; label: string; value: string; hidden?: boolean }[]
}

export function useEntryModal() {
  const [isOpen, setIsOpen] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [mode, setMode] = useState<Mode>('add')
  const [draft, setDraft] = useState<EntryDraft | null>(null)

  useEffect(() => {
    const cleanupEntryResult = window.ipc.on('vault-entry-result', (payload: unknown) => {
      if (!payload || typeof payload !== 'object') return
      const { id, url, username, password } = payload as {
        id?: unknown
        url?: unknown
        username?: unknown
        password?: unknown
      }
      if (typeof id !== 'string' || typeof url !== 'string' || typeof password !== 'string') {
        return
      }
      const { folder, tags, favorite, urls, matchRule, totp, notes, fields } = payload as EntryDraft
      setDraft({
        folder, tags, favorite,
        id,
        url,
        urls: Array.isArray(urls) ? urls : [],
        matchRule: matchRule || 'base-domain',
        username: typeof username === 'string' ? username : undefined,
        password,
        totp: typeof totp === 'string' ? totp : '',
        notes: typeof notes === 'string' ? notes : '',
        fields: Array.isArray(fields) ? fields : [],
      })
      setIsLoading(false)
    })
    const cleanupEntryError = window.ipc.on('vault-entry-error', (message: unknown) => {
      setIsLoading(false)
      setError(typeof message === 'string' ? message : 'Failed to load entry.')
    })
    const cleanupAddResult = window.ipc.on('vault-add-result', () => {
      setIsSaving(false)
      setError(null)
      setIsOpen(false)
      setDraft(null)
    })
    const cleanupAddError = window.ipc.on('vault-add-error', (message: unknown) => {
      setIsSaving(false)
      setError(typeof message === 'string' ? message : 'Failed to add entry.')
    })
    const cleanupUpdateResult = window.ipc.on('vault-update-result', () => {
      setIsSaving(false)
      setError(null)
      setIsOpen(false)
      setDraft(null)
    })
    const cleanupUpdateError = window.ipc.on('vault-update-error', (message: unknown) => {
      setIsSaving(false)
      setError(typeof message === 'string' ? message : 'Failed to update entry.')
    })
    return () => {
      cleanupEntryResult()
      cleanupEntryError()
      cleanupAddResult()
      cleanupAddError()
      cleanupUpdateResult()
      cleanupUpdateError()
    }
  }, [])

  const openAdd = useCallback(() => {
    setMode('add')
    setError(null)
    setDraft({ url: '', urls: [], matchRule: 'base-domain', username: '', password: '', totp: '', notes: '', fields: [] })
    setIsLoading(false)
    setIsOpen(true)
  }, [])

  const openEdit = useCallback((entry: { id: string; url: string; username?: string }) => {
    setMode('edit')
    setError(null)
    setIsLoading(true)
    setDraft({ id: entry.id, url: entry.url, urls: [], matchRule: 'base-domain', username: entry.username, password: '', totp: '', notes: '', fields: [] })
    setIsOpen(true)
    window.ipc.send('vault-get-entry', entry.id)
  }, [])

  const close = useCallback(() => {
    setIsSaving(false)
    setIsLoading(false)
    setError(null)
    setIsOpen(false)
    setDraft(null)
  }, [])

  const submit = useCallback((payload: EntryDraft) => {
    if (mode === 'edit' && draft?.id) {
      setIsSaving(true)
      setError(null)
      window.ipc.send('vault-update', { id: draft.id, ...payload })
      return
    }
    setIsSaving(true)
    setError(null)
    window.ipc.send('vault-add', payload)
  }, [mode, draft?.id])

  const initial = useMemo(() => {
    if (!draft) return undefined
    return draft
  }, [draft])

  return {
    isOpen,
    isSaving,
    isLoading,
    error,
    mode,
    initial,
    openAdd,
    openEdit,
    close,
    submit,
  }
}
