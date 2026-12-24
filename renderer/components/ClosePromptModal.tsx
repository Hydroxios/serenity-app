import React from 'react'

type ClosePromptModalProps = {
  open: boolean
  onCancel: () => void
  onMinimize: () => void
  onQuit: () => void
}

export default function ClosePromptModal({
  open,
  onCancel,
  onMinimize,
  onQuit,
}: ClosePromptModalProps) {
  if (!open) return null

  return (
    <div className="fixed inset-0 z-[95] flex items-center justify-center px-6">
      <div
        className="absolute inset-0 bg-black/70 backdrop-blur-sm"
        onClick={onCancel}
      />
      <div role="dialog" aria-modal="true" className="dialog-surface relative w-full max-w-md border border-white/10 rounded-2xl bg-black/90 px-6 py-5 shadow-[0_30px_80px_-20px_rgba(0,0,0,0.9)]">
        <div className="flex items-start justify-between">
          <div>
            <h3 className="text-lg font-light tracking-[0.28em] uppercase text-white">
              Fermer Serenity
            </h3>
            <p className="text-[11px] text-gray-500 tracking-[0.25em] uppercase mt-2">
              Ce choix sera mémorisé.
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
          Voulez-vous vraiment fermer Serenity ou simplement la réduire dans la zone de notification ?
        </p>

        <div className="mt-6 flex items-center justify-end gap-3">
          <button
            type="button"
            className="rounded-full border border-white/15 px-4 py-2 text-xs uppercase tracking-[0.25em] text-gray-300 hover:text-white hover:border-white/40 transition-colors"
            onClick={onCancel}
          >
            Annuler
          </button>
          <button
            type="button"
            className="rounded-full border border-white/15 px-4 py-2 text-xs uppercase tracking-[0.25em] text-gray-300 hover:text-white hover:border-white/40 transition-colors"
            onClick={onMinimize}
          >
            Réduire
          </button>
          <button
            type="button"
            className="rounded-full bg-white px-4 py-2 text-xs uppercase tracking-[0.25em] text-black hover:bg-gray-200 transition-colors"
            onClick={onQuit}
          >
            Quitter
          </button>
        </div>
      </div>
    </div>
  )
}
