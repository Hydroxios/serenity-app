import React, { useEffect, useState } from 'react'

type SyncSetupModalProps = {
  open: boolean
  mode: 'setup' | 'enable'
  loading: boolean
  error: string | null
  onCancel: () => void
  onConfirm: (password: string) => void
  onSkip?: () => void
}

export default function SyncSetupModal({
  open,
  mode,
  loading,
  error,
  onCancel,
  onConfirm,
  onSkip,
}: SyncSetupModalProps) {
  const [password, setPassword] = useState('')
  const [localError, setLocalError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) {
      setPassword('')
      setLocalError(null)
    }
  }, [open])

  if (!open) return null

  const handleConfirm = () => {
    if (!password.trim()) {
      setLocalError('Mot de passe requis.')
      return
    }
    setLocalError(null)
    onConfirm(password.trim())
  }

  const title = mode === 'setup' ? 'Synchronisation locale' : 'Activer la synchronisation'
  const subtitle = mode === 'setup' ? 'Appareils du réseau local' : 'Validation requise'
  const description =
    'Synchronisez votre coffre avec les appareils connectés au même réseau local.'

  return (
    <div className="fixed inset-0 z-[115] flex items-center justify-center px-6">
      <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={onCancel} />
      <div role="dialog" aria-modal="true" className="dialog-surface relative w-full max-w-md border border-white/10 rounded-2xl bg-black/90 px-6 py-5 shadow-[0_30px_80px_-20px_rgba(0,0,0,0.9)]">
        <div className="flex items-start justify-between">
          <div>
            <h3 className="text-lg font-light tracking-[0.28em] uppercase text-white">
              {title}
            </h3>
            <p className="text-[11px] text-gray-500 tracking-[0.25em] uppercase mt-2">
              {subtitle}
            </p>
          </div>
          <button
            type="button"
            className="text-gray-500 hover:text-white transition-colors"
            onClick={onCancel}
            aria-label="Fermer"
          >
            ✕
          </button>
        </div>

        <p className="mt-5 text-sm text-gray-300 leading-relaxed">
          {description}
        </p>

        <div className="mt-5">
          <label className="text-[10px] uppercase tracking-[0.25em] text-gray-500">
            Mot de passe maître
          </label>
          <input
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            className="mt-2 w-full rounded-xl border border-white/10 bg-black/60 px-4 py-2 text-sm text-white placeholder:text-gray-500 focus:border-white/30 focus:outline-none"
            placeholder="Confirmer pour activer"
          />
        </div>

        {(localError || error) && (
          <div className="mt-4 rounded-xl border border-red-500/20 bg-red-500/5 px-3 py-2 text-[11px] text-red-400 tracking-wide">
            {localError || error}
          </div>
        )}

        <div className="mt-6 flex items-center justify-end gap-3">
          {mode === 'setup' && onSkip ? (
            <button
              type="button"
              className="rounded-full border border-white/15 px-4 py-2 text-xs uppercase tracking-[0.25em] text-gray-300 hover:text-white hover:border-white/40 transition-colors"
              onClick={onSkip}
              disabled={loading}
            >
              Plus tard
            </button>
          ) : (
            <button
              type="button"
              className="rounded-full border border-white/15 px-4 py-2 text-xs uppercase tracking-[0.25em] text-gray-300 hover:text-white hover:border-white/40 transition-colors"
              onClick={onCancel}
              disabled={loading}
            >
              Annuler
            </button>
          )}
          <button
            type="button"
            className="rounded-full bg-white px-4 py-2 text-xs uppercase tracking-[0.25em] text-black hover:bg-gray-200 transition-colors"
            onClick={handleConfirm}
            disabled={loading}
          >
            {loading ? 'Validation...' : 'Activer'}
          </button>
        </div>
      </div>
    </div>
  )
}
