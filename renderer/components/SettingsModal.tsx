import React, { useEffect, useState } from 'react'

type SettingsModalProps = {
  open: boolean
  vaultPath: string
  minimizeOnClose: boolean
  onClose: () => void
  onChangeVault: () => void
  onToggleMinimize: (value: boolean) => void
}

export default function SettingsModal({
  open,
  vaultPath,
  minimizeOnClose,
  onClose,
  onChangeVault,
  onToggleMinimize,
}: SettingsModalProps) {
  const [animateIn, setAnimateIn] = useState(false)
  const [isVisible, setIsVisible] = useState(false)

  useEffect(() => {
    if (open) {
      setIsVisible(true)
      const timer = setTimeout(() => setAnimateIn(true), 40)
      return () => clearTimeout(timer)
    }
    setAnimateIn(false)
    const timer = setTimeout(() => setIsVisible(false), 300)
    return () => clearTimeout(timer)
  }, [open])

  if (!isVisible) return null

  return (
    <div className="fixed inset-0 z-[96] overflow-hidden">
      <div className="absolute inset-0 bg-black">
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_top,_var(--tw-gradient-stops))] from-gray-900/60 via-black to-black" />
      </div>

      <div
        className={`relative h-full w-full px-6 pt-20 pb-10 transition-all duration-300 ${animateIn ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-4'
          }`}
      >
        <div className="mx-auto flex h-full w-full max-w-4xl flex-col gap-8">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-xl font-light tracking-[0.3em] uppercase text-white">
                Settings
              </h2>
              <p className="text-[11px] text-gray-500 tracking-[0.25em] uppercase mt-2">
                Personnaliser Serenity
              </p>
            </div>
            <button
              type="button"
              className="rounded-full border border-white/15 px-4 py-2 text-xs uppercase tracking-[0.25em] text-gray-300 hover:text-white hover:border-white/40 transition-colors"
              onClick={onClose}
            >
              Retour
            </button>
          </div>

          <div className="flex-1 space-y-6">
            <div className="rounded-2xl border border-white/10 bg-white/5 p-6 text-gray-300">
              <h3 className="text-xs uppercase tracking-[0.3em] text-gray-500">
                Vault Location
              </h3>
              <div className="flex items-center justify-between">
                <p className={`mt-3 text-sm text-gray-300 break-all ${vaultPath ? 'font-bold' : 'font-normal'}`}>
                  {vaultPath || 'Aucun vault sélectionné.'}
                </p>
                <div className="mt-4">
                  <button
                    type="button"
                    className="rounded-full border border-white/15 px-4 py-2 text-xs uppercase tracking-[0.25em] text-gray-300 hover:text-white hover:border-white/40 transition-colors"
                    onClick={onChangeVault}
                  >
                    Changer l’emplacement
                  </button>
                </div>
              </div>
            </div>

            <div className="rounded-2xl border border-white/10 bg-white/5 p-6 text-gray-300">
              <h3 className="text-xs uppercase tracking-[0.3em] text-gray-500">
                Fermeture
              </h3>
              <div className="mt-4 flex items-center justify-between gap-6">
                <p className="text-sm text-gray-300">
                  Fermer = réduire dans le tray
                </p>
                <button
                  type="button"
                  aria-pressed={minimizeOnClose}
                  onClick={() => onToggleMinimize(!minimizeOnClose)}
                  className={`relative inline-flex h-7 w-12 items-center rounded-full border transition-colors ${minimizeOnClose ? 'bg-white/30 border-white/40' : 'bg-white/5 border-white/15'
                    }`}
                >
                  <span
                    className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${minimizeOnClose ? 'translate-x-6' : 'translate-x-1'
                      }`}
                  />
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
