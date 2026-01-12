import { useCallback, useEffect, useMemo, useState } from 'react'

type Mode = 'add' | 'edit'

type EntryDraft = {
  id?: string
  url: string
  username?: string
  password: string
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
      setDraft({
        id,
        url,
        username: typeof username === 'string' ? username : undefined,
        password,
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
    setDraft({ url: '', username: '', password: '' })
    setIsLoading(false)
    setIsOpen(true)
  }, [])

  const openEdit = useCallback((entry: { id: string; url: string; username?: string }) => {
    setMode('edit')
    setError(null)
    setIsLoading(true)
    setDraft({ id: entry.id, url: entry.url, username: entry.username, password: '' })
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

  const submit = useCallback((payload: { url: string; username?: string; password: string }) => {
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
    return { url: draft.url, username: draft.username, password: draft.password }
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
