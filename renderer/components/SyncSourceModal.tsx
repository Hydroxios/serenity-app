import React, { useEffect, useState } from 'react'

type SyncSourceModalProps = {
  open: boolean
  peerName?: string | null
  peerAddress?: string | null
  loading: boolean
  error: string | null
  onUseRemote: (password: string) => void
  onKeepLocal: () => void
}

export default function SyncSourceModal({
  open,
  peerName,
  peerAddress,
  loading,
  error,
  onUseRemote,
  onKeepLocal,
}: SyncSourceModalProps) {
  const [password, setPassword] = useState('')
  const [localError, setLocalError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) {
      setPassword('')
      setLocalError(null)
    }
  }, [open])

  if (!open) return null

  const handleUseRemote = () => {
    if (!password.trim()) {
      setLocalError('Mot de passe requis.')
      return
    }
    setLocalError(null)
    onUseRemote(password.trim())
  }

  const label = peerName || peerAddress || 'un autre appareil'

  return (
    <div className="fixed inset-0 z-[116] flex items-center justify-center px-6">
      <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" />
      <div role="dialog" aria-modal="true" className="dialog-surface relative w-full max-w-md border border-white/10 rounded-2xl bg-black/90 px-6 py-5 shadow-[0_30px_80px_-20px_rgba(0,0,0,0.9)]">
        <div className="flex items-start justify-between">
          <div>
            <h3 className="text-lg font-light tracking-[0.28em] uppercase text-white">
              Source de synchronisation
            </h3>
            <p className="text-[11px] text-gray-500 tracking-[0.25em] uppercase mt-2">
              {label}
            </p>
          </div>
        </div>

        <p className="mt-5 text-sm text-gray-300 leading-relaxed">
          Voulez-vous utiliser le coffre de {label} comme source et remplacer votre coffre local ?
        </p>

        <div className="mt-5">
          <label className="text-[10px] uppercase tracking-[0.25em] text-gray-500">
            Mot de passe maître de la source
          </label>
          <input
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            className="mt-2 w-full rounded-xl border border-white/10 bg-black/60 px-4 py-2 text-sm text-white placeholder:text-gray-500 focus:border-white/30 focus:outline-none"
            placeholder="Mot de passe du coffre source"
          />
        </div>

        {(localError || error) && (
          <div className="mt-4 rounded-xl border border-red-500/20 bg-red-500/5 px-3 py-2 text-[11px] text-red-400 tracking-wide">
            {localError || error}
          </div>
        )}

        <div className="mt-6 flex items-center justify-end gap-3">
          <button
            type="button"
            className="rounded-full border border-white/15 px-4 py-2 text-xs uppercase tracking-[0.25em] text-gray-300 hover:text-white hover:border-white/40 transition-colors"
            onClick={onKeepLocal}
            disabled={loading}
          >
            Garder le coffre local
          </button>
          <button
            type="button"
            className="rounded-full bg-white px-4 py-2 text-xs uppercase tracking-[0.25em] text-black hover:bg-gray-200 transition-colors"
            onClick={handleUseRemote}
            disabled={loading}
          >
            {loading ? 'Validation...' : 'Utiliser cette source'}
          </button>
        </div>
      </div>
    </div>
  )
}
