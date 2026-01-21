import React, { useEffect, useState } from 'react'

type SettingsModalProps = {
  open: boolean
  vaultPath: string
  minimizeOnClose: boolean
  autoHidePasswordEnabled: boolean
  autoHidePasswordSeconds: number
  syncEnabled: boolean
  onClose: () => void
  onChangeVault: () => void
  onToggleMinimize: (value: boolean) => void
  onToggleAutoHidePassword: (value: boolean) => void
  onChangeAutoHidePasswordSeconds: (value: number) => void
  onToggleSync: (value: boolean) => void
}

export default function SettingsModal({
  open,
  vaultPath,
  minimizeOnClose,
  autoHidePasswordEnabled,
  autoHidePasswordSeconds,
  syncEnabled,
  onClose,
  onChangeVault,
  onToggleMinimize,
  onToggleAutoHidePassword,
  onChangeAutoHidePasswordSeconds,
  onToggleSync,
}: SettingsModalProps) {
  const [animateIn, setAnimateIn] = useState(false)
  const [isVisible, setIsVisible] = useState(false)
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [changeError, setChangeError] = useState<string | null>(null)
  const [changeSuccess, setChangeSuccess] = useState<string | null>(null)
  const [isSaving, setIsSaving] = useState(false)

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

  useEffect(() => {
    if (!open) {
      setCurrentPassword('')
      setNewPassword('')
      setConfirmPassword('')
      setChangeError(null)
      setChangeSuccess(null)
      setIsSaving(false)
    }
  }, [open])

  useEffect(() => {
    const cleanupSuccess = window.ipc.on('master-password-changed', () => {
      setIsSaving(false)
      setChangeError(null)
      setChangeSuccess('Master password updated.')
      setCurrentPassword('')
      setNewPassword('')
      setConfirmPassword('')
    })
    const cleanupError = window.ipc.on('master-password-change-error', (message: unknown) => {
      setIsSaving(false)
      setChangeSuccess(null)
      setChangeError(typeof message === 'string' ? message : 'Failed to change master password.')
    })
    return () => {
      cleanupSuccess()
      cleanupError()
    }
  }, [])

  if (!isVisible) return null

  return (
    <div className="fixed inset-0 z-[110] overflow-hidden">
      <div className="absolute inset-0 bg-black">
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_center,_var(--tw-gradient-stops))] from-gray-900/40 via-black to-black opacity-80" />
      </div>

      <div
        className={`relative h-full w-full transition-all cubic-bezier(0.22, 1, 0.36, 1) duration-700 ${animateIn ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-12'
          }`}
      >
        <div className="h-full overflow-y-auto px-6 pb-20">
          <div className="mx-auto w-full max-w-xl">

            {/* Sticky Header */}
            <div className="sticky top-0 z-20 -mx-6 px-6 pt-10 pb-6 bg-black/60 backdrop-blur-xl border-b border-white/5 mb-6">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-3xl font-extralight tracking-[0.4em] uppercase text-transparent bg-clip-text bg-gradient-to-b from-white to-white/40">
                    Settings
                  </h2>
                  <p className="text-[9px] text-gray-600 tracking-[0.3em] uppercase mt-2">
                    Personnaliser Serenity
                  </p>
                </div>
                <button
                  type="button"
                  className="group flex items-center justify-center w-10 h-10 rounded-full border border-white/5 text-gray-500 hover:text-white hover:border-white/20 hover:bg-white/5 transition-all duration-500"
                  onClick={onClose}
                  aria-label="Back"
                >
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1" strokeLinecap="round" strokeLinejoin="round">
                    <line x1="18" y1="6" x2="6" y2="18"></line>
                    <line x1="6" y1="6" x2="18" y2="18"></line>
                  </svg>
                </button>
              </div>
            </div>

            <div className="space-y-4">
              {/* Vault Section */}
              <div className="group rounded-2xl border border-white/10 bg-white/5 p-6 hover:bg-white/[0.07] hover:border-white/20 transition-all duration-300 shadow-2xl">
                <div className="flex items-center gap-3 mb-5">
                  <div className="p-1.5 rounded-lg bg-white/5 border border-white/10 text-gray-400 group-hover:text-white transition-colors">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path>
                    </svg>
                  </div>
                  <h3 className="text-[10px] uppercase tracking-[0.4em] text-gray-500 font-bold">
                    Vault
                  </h3>
                </div>

                <div className="flex items-center justify-between gap-6">
                  <p className={`text-xs font-mono truncate text-gray-400 flex-1 ${vaultPath ? 'opacity-100' : 'opacity-40 italic'}`}>
                    {vaultPath || 'Aucun vault sélectionné.'}
                  </p>
                  <button
                    type="button"
                    className="shrink-0 rounded-full border border-white/10 px-5 py-2 text-[9px] uppercase tracking-[0.25em] text-gray-400 hover:text-white hover:border-white/40 hover:bg-white/5 transition-all duration-300"
                    onClick={onChangeVault}
                  >
                    Changer
                  </button>
                </div>
              </div>

              {/* Preferences Section */}
              <div className="group rounded-2xl border border-white/10 bg-white/5 p-6 hover:bg-white/[0.07] hover:border-white/20 transition-all duration-300 shadow-2xl">
                <div className="flex items-center gap-3 mb-5">
                  <div className="p-1.5 rounded-lg bg-white/5 border border-white/10 text-gray-400 group-hover:text-white transition-colors">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <circle cx="12" cy="12" r="3"></circle>
                      <path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1 1.5V21a2 2 0 0 1-4 0v-.09a1.7 1.7 0 0 0-1-1.5 1.7 1.7 0 0 0-1.87.34l-.06.06A2 2 0 0 1 3.3 17l.06-.06a1.7 1.7 0 0 0 .34-1.87 1.7 1.7 0 0 0-1.5-1H2a2 2 0 0 1 0-4h.09a1.7 1.7 0 0 0 1.5-1 1.7 1.7 0 0 0-.34-1.87l-.06-.06A2 2 0 0 1 6 3.3l.06.06a1.7 1.7 0 0 0 1.87.34H8a1.7 1.7 0 0 0 1-1.5V2a2 2 0 0 1 4 0v.09a1.7 1.7 0 0 0 1 1.5h.07a1.7 1.7 0 0 0 1.87-.34l.06-.06A2 2 0 0 1 20.7 6l-.06.06a1.7 1.7 0 0 0-.34 1.87V8a1.7 1.7 0 0 0 1.5 1H22a2 2 0 0 1 0 4h-.09a1.7 1.7 0 0 0-1.5 1z"></path>
                    </svg>
                  </div>
                  <h3 className="text-[10px] uppercase tracking-[0.4em] text-gray-500 font-bold">
                    Options
                  </h3>
                </div>

                <div className="flex items-center justify-between gap-6">
                  <div>
                    <h4 className="text-xs text-gray-300 mb-0.5">Fermeture silencieuse</h4>
                    <p className="text-[9px] text-gray-600 uppercase tracking-widest">
                      Réduire dans le tray
                    </p>
                  </div>
                  <button
                    type="button"
                    aria-pressed={minimizeOnClose}
                    onClick={() => onToggleMinimize(!minimizeOnClose)}
                    className={`relative inline-flex h-5 w-9 items-center rounded-full transition-all duration-300 border ${minimizeOnClose ? 'bg-white border-white' : 'bg-transparent border-white/20'
                      }`}
                  >
                    <span
                      className={`inline-block h-3 w-3 transform rounded-full transition-all duration-300 ${minimizeOnClose ? 'translate-x-[1.25rem] bg-black' : 'translate-x-1 bg-gray-600'
                        }`}
                    />
                  </button>
                </div>

                <div className="mt-4 pt-4 border-t border-white/5 flex items-center justify-between gap-6">
                  <div>
                    <h4 className="text-xs text-gray-300 mb-0.5">Masquage auto du mot de passe</h4>
                    <p className="text-[9px] text-gray-600 uppercase tracking-widest">
                      Cache après {autoHidePasswordSeconds}s
                    </p>
                  </div>
                  <button
                    type="button"
                    aria-pressed={autoHidePasswordEnabled}
                    onClick={() => onToggleAutoHidePassword(!autoHidePasswordEnabled)}
                    className={`relative inline-flex h-5 w-9 items-center rounded-full transition-all duration-300 border ${autoHidePasswordEnabled ? 'bg-white border-white' : 'bg-transparent border-white/20'
                      }`}
                  >
                    <span
                      className={`inline-block h-3 w-3 transform rounded-full transition-all duration-300 ${autoHidePasswordEnabled ? 'translate-x-[1.25rem] bg-black' : 'translate-x-1 bg-gray-600'
                        }`}
                    />
                  </button>
                </div>

                <div className={`mt-3 flex items-center gap-3 ${autoHidePasswordEnabled ? 'opacity-100' : 'opacity-60'}`}>
                  {[5, 10, 30].map((value) => (
                    <button
                      key={value}
                      type="button"
                      onClick={() => onChangeAutoHidePasswordSeconds(value)}
                      aria-pressed={autoHidePasswordSeconds === value}
                      className={`rounded-full border px-4 py-1 text-[9px] uppercase tracking-[0.25em] transition-all duration-300 ${
                        autoHidePasswordSeconds === value
                          ? 'border-white/40 text-white bg-white/5'
                          : 'border-white/10 text-gray-500 hover:text-white hover:border-white/30'
                      }`}
                    >
                      {value}s
                    </button>
                  ))}
                </div>
              </div>

              {/* Sync Section */}
              <div className="group rounded-2xl border border-white/10 bg-white/5 p-6 hover:bg-white/[0.07] hover:border-white/20 transition-all duration-300 shadow-2xl">
                <div className="flex items-center gap-3 mb-5">
                  <div className="p-1.5 rounded-lg bg-white/5 border border-white/10 text-gray-400 group-hover:text-white transition-colors">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M23 4v6h-6"></path>
                      <path d="M1 20v-6h6"></path>
                      <path d="M3.51 9a9 9 0 0 1 14.13-3.36L23 10"></path>
                      <path d="M20.49 15a9 9 0 0 1-14.13 3.36L1 14"></path>
                    </svg>
                  </div>
                  <h3 className="text-[10px] uppercase tracking-[0.4em] text-gray-500 font-bold">
                    Synchronisation
                  </h3>
                </div>

                <div className="flex items-center justify-between gap-6">
                  <div>
                    <h4 className="text-xs text-gray-300 mb-0.5">Sync LAN (P2P)</h4>
                    <p className="text-[9px] text-gray-600 uppercase tracking-widest">
                      Mirroring automatique sur reseau local
                    </p>
                  </div>
                  <button
                    type="button"
                    aria-pressed={syncEnabled}
                    onClick={() => onToggleSync(!syncEnabled)}
                    className={`relative inline-flex h-5 w-9 items-center rounded-full transition-all duration-300 border ${syncEnabled ? 'bg-white border-white' : 'bg-transparent border-white/20'
                      }`}
                  >
                    <span
                      className={`inline-block h-3 w-3 transform rounded-full transition-all duration-300 ${syncEnabled ? 'translate-x-[1.25rem] bg-black' : 'translate-x-1 bg-gray-600'
                        }`}
                    />
                  </button>
                </div>
              </div>

              {/* Security Section */}
              <div className="group rounded-2xl border border-white/10 bg-white/5 p-6 hover:bg-white/[0.07] hover:border-white/20 transition-all duration-300 shadow-2xl">
                <div className="flex items-center gap-3 mb-6">
                  <div className="p-1.5 rounded-lg bg-white/5 border border-white/10 text-gray-400 group-hover:text-white transition-colors">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect>
                      <path d="M7 11V7a5 5 0 0 1 10 0v4"></path>
                    </svg>
                  </div>
                  <h3 className="text-[10px] uppercase tracking-[0.4em] text-gray-500 font-bold">
                    Sécurité
                  </h3>
                </div>

                <div className="space-y-6">
                  {changeError && (
                    <div className="p-3 rounded-xl bg-red-500/5 border border-red-500/20 text-[10px] text-red-400 tracking-wide animate-fade-in">
                      {changeError}
                    </div>
                  )}
                  {changeSuccess && (
                    <div className="p-3 rounded-xl bg-emerald-500/5 border border-emerald-500/20 text-[10px] text-emerald-400 tracking-wide animate-fade-in">
                      {changeSuccess}
                    </div>
                  )}

                  <div className="space-y-4">
                    <div className="space-y-1.5">
                      <label className="text-[8px] uppercase tracking-[0.3em] text-gray-600 ml-1">
                        Ancien password
                      </label>
                      <input
                        value={currentPassword}
                        onChange={(event) => setCurrentPassword(event.target.value)}
                        type="password"
                        autoComplete="off"
                        className="w-full rounded-xl border border-white/5 bg-black/40 px-4 py-2.5 text-xs text-white placeholder:text-gray-800 focus:border-white/20 focus:bg-black/60 focus:outline-none transition-all"
                        placeholder="••••••••"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label className="text-[8px] uppercase tracking-[0.3em] text-gray-600 ml-1">
                        Nouveau password
                      </label>
                      <input
                        value={newPassword}
                        onChange={(event) => setNewPassword(event.target.value)}
                        type="password"
                        autoComplete="off"
                        className="w-full rounded-xl border border-white/5 bg-black/40 px-4 py-2.5 text-xs text-white placeholder:text-gray-800 focus:border-white/20 focus:bg-black/60 focus:outline-none transition-all"
                        placeholder="••••••••"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label className="text-[8px] uppercase tracking-[0.3em] text-gray-600 ml-1">
                        Confirmer
                      </label>
                      <input
                        value={confirmPassword}
                        onChange={(event) => setConfirmPassword(event.target.value)}
                        type="password"
                        autoComplete="off"
                        className="w-full rounded-xl border border-white/5 bg-black/40 px-4 py-2.5 text-xs text-white placeholder:text-gray-800 focus:border-white/20 focus:bg-black/60 focus:outline-none transition-all"
                        placeholder="••••••••"
                      />
                    </div>

                    <button
                      type="button"
                      disabled={isSaving || !newPassword || !currentPassword}
                      className="w-full rounded-full bg-white py-2.5 text-[9px] font-bold uppercase tracking-[0.4em] text-black hover:bg-gray-200 transition-all duration-300 disabled:opacity-10 disabled:cursor-not-allowed"
                      onClick={() => {
                        if (isSaving) return
                        if (!currentPassword || !newPassword) {
                          setChangeError('Passwords are required.')
                          setChangeSuccess(null)
                          return
                        }
                        if (newPassword !== confirmPassword) {
                          setChangeError('Passwords do not match.')
                          setChangeSuccess(null)
                          return
                        }
                        setIsSaving(true)
                        setChangeError(null)
                        setChangeSuccess(null)
                        window.ipc.send('change-master-password', {
                          currentPassword,
                          newPassword,
                        })
                      }}
                    >
                      {isSaving ? 'Mise à jour...' : 'Mettre à jour'}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
