import React, { useEffect, useMemo, useState } from 'react'

type NewEntryModalProps = {
  open: boolean
  isSaving: boolean
  isLoading?: boolean
  error?: string | null
  mode?: 'add' | 'edit'
  initial?: { url?: string; username?: string; password?: string }
  onClose: () => void
  onSubmit: (payload: { url: string; username?: string; password: string }) => void
}

const PASSWORD_LENGTH = 24
const PASSWORD_CHARS =
  'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@$%*-_+='

export default function NewEntryModal({
  open,
  isSaving,
  isLoading,
  error,
  mode = 'add',
  initial,
  onClose,
  onSubmit,
}: NewEntryModalProps) {
  const [url, setUrl] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')

  useEffect(() => {
    if (open) {
      setUrl(initial?.url ?? '')
      setUsername(initial?.username ?? '')
      setPassword(initial?.password ?? '')
    }
  }, [open, initial?.url, initial?.username, initial?.password])

  const canSave = useMemo(() => url.trim().length > 0 && password.trim().length > 0, [
    url,
    password,
  ])

  const handleGenerate = () => {
    const bytes = new Uint32Array(PASSWORD_LENGTH)
    window.crypto.getRandomValues(bytes)
    const generated = Array.from(bytes, (byte) => PASSWORD_CHARS[byte % PASSWORD_CHARS.length]).join('')
    setPassword(generated)
  }

  const handleSubmit = () => {
    if (!canSave || isSaving || isLoading) return
    onSubmit({ url: url.trim(), username: username.trim() || undefined, password })
  }

  if (!open) return null

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center px-6">
      <div
        className="absolute inset-0 bg-black/70 backdrop-blur-sm"
        onClick={onClose}
      />
      <div className="relative w-full max-w-lg border border-white/10 rounded-2xl bg-black/90 px-6 py-5 shadow-[0_30px_80px_-20px_rgba(0,0,0,0.9)]">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-lg font-light tracking-[0.3em] uppercase text-white">
              {mode === 'edit' ? 'Edit Entry' : 'New Entry'}
            </h3>
            <p className="text-[11px] text-gray-500 tracking-[0.25em] uppercase mt-2">
              {mode === 'edit' ? 'Update the stored credential' : 'Add a manual credential'}
            </p>
          </div>
          <button
            type="button"
            className="text-gray-500 hover:text-white transition-colors"
            onClick={onClose}
            aria-label="Close"
          >
            ✕
          </button>
        </div>

        <div className="mt-6 space-y-4">
          <div>
            <label className="text-[11px] uppercase tracking-[0.25em] text-gray-500">
              URL
            </label>
            <input
              value={url}
              onChange={(event) => setUrl(event.target.value)}
              placeholder="https://example.com"
              disabled={isLoading}
              className="mt-2 w-full rounded-xl border border-white/10 bg-black/60 px-4 py-3 text-sm text-white placeholder:text-gray-600 focus:border-white/40 focus:outline-none"
            />
          </div>
          <div>
            <label className="text-[11px] uppercase tracking-[0.25em] text-gray-500">
              Username
            </label>
            <input
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              placeholder="optional"
              disabled={isLoading}
              className="mt-2 w-full rounded-xl border border-white/10 bg-black/60 px-4 py-3 text-sm text-white placeholder:text-gray-600 focus:border-white/40 focus:outline-none"
            />
          </div>
          <div>
            <label className="text-[11px] uppercase tracking-[0.25em] text-gray-500">
              Password
            </label>
            <div className="mt-2 flex gap-2">
              <input
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder={isLoading ? 'Loading…' : '••••••••'}
                type="password"
                disabled={isLoading}
                className="flex-1 rounded-xl border border-white/10 bg-black/60 px-4 py-3 text-sm text-white placeholder:text-gray-600 focus:border-white/40 focus:outline-none"
              />
              <button
                type="button"
                onClick={handleGenerate}
                disabled={isLoading}
                className="px-4 py-3 text-[11px] uppercase tracking-[0.2em] border border-white/20 rounded-xl text-gray-300 hover:text-white hover:border-white/40 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
              >
                Generate
              </button>
            </div>
          </div>
        </div>

        {error && (
          <div className="mt-4 text-xs text-red-300 border border-red-400/30 bg-red-500/10 rounded-xl px-4 py-3">
            {error}
          </div>
        )}

        <div className="mt-6 flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-[11px] uppercase tracking-[0.2em] text-gray-500 hover:text-white transition-colors"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSubmit}
            disabled={!canSave || isSaving || isLoading}
            className={`px-6 py-2 text-[11px] uppercase tracking-[0.3em] rounded-full border transition-all ${canSave && !isSaving && !isLoading
                ? 'border-white/40 text-white hover:border-white hover:bg-white/10'
                : 'border-white/10 text-gray-600 cursor-not-allowed'
              }`}
          >
            {isSaving ? 'Saving...' : mode === 'edit' ? 'Update Entry' : 'Save Entry'}
          </button>
        </div>
      </div>
    </div>
  )
}
