import React from 'react'

type MasterPromptProps = {
  masterPassword: string
  masterConfirm: string
  masterError: string | null
  masterVerified: boolean
  masterLoading: boolean
  requireConfirm: boolean
  onPasswordChange: (value: string) => void
  onConfirmChange: (value: string) => void
  onSubmit: () => void
}

export default function MasterPrompt({
  masterPassword,
  masterConfirm,
  masterError,
  masterVerified,
  masterLoading,
  requireConfirm,
  onPasswordChange,
  onConfirmChange,
  onSubmit,
}: MasterPromptProps) {

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault()
    onSubmit()
  }

  return (
    <form onSubmit={handleSubmit} className="w-full max-w-md">
      <div className="flex flex-col items-center animate-fade-in gap-4">
        <div className="flex items-center gap-2 self-start ml-1">
          <label className="text-gray-500 text-[10px] font-bold tracking-[0.2em] uppercase">
            Master Password
          </label>
          <div className="relative group cursor-help">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-gray-600 group-hover:text-gray-300 transition-colors">
              <circle cx="12" cy="12" r="10"></circle>
              <line x1="12" y1="16" x2="12" y2="12"></line>
              <line x1="12" y1="8" x2="12.01" y2="8"></line>
            </svg>

            <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-3 w-48 p-3 bg-zinc-900 border border-white/10 rounded-md shadow-[0_0_15px_rgba(0,0,0,0.5)] opacity-0 translate-y-1 group-hover:opacity-100 group-hover:translate-y-0 transition-all duration-200 pointer-events-none z-50">
              <p className="text-[10px] text-gray-300 text-left leading-relaxed">
                This password will unlock and decrypt your vault.
              </p>
              <div className="absolute top-full left-1/2 -translate-x-1/2 w-2 h-2 bg-zinc-900 border-r border-b border-white/10 rotate-45 -mt-1"></div>
            </div>
          </div>
        </div>
        <div className="relative w-full">
          <input
            type="password"
            value={masterPassword}
            onChange={(event) => onPasswordChange(event.target.value)}
            placeholder="Enter your master password..."
            className="w-full bg-white/5 border border-white/10 rounded-md px-4 py-3 pr-12 text-sm text-gray-300 placeholder-gray-600 focus:outline-none focus:border-white/20 transition-colors font-mono tracking-wide"
          />
          {!requireConfirm && (
            <button
              type="submit"
              disabled={masterLoading}
              className="absolute right-2 top-1/2 -translate-y-1/2 p-2 text-gray-400 hover:text-white transition-colors"
              title="Validate"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <line x1="5" y1="12" x2="19" y2="12"></line>
                <polyline points="12 5 19 12 12 19"></polyline>
              </svg>
            </button>
          )}
        </div>
        {requireConfirm && (
          <div className="relative w-full">
            <input
              type="password"
              value={masterConfirm}
              onChange={(event) => onConfirmChange(event.target.value)}
              placeholder="Confirm your master password..."
              className="w-full bg-white/5 border border-white/10 rounded-md px-4 py-3 text-sm text-gray-300 placeholder-gray-600 focus:outline-none focus:border-white/20 transition-colors font-mono tracking-wide"
            />
            <button
              type="submit"
              disabled={masterLoading}
              className="absolute right-2 top-1/2 -translate-y-1/2 p-2 text-gray-400 hover:text-white transition-colors"
              title="Validate"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <line x1="5" y1="12" x2="19" y2="12"></line>
                <polyline points="12 5 19 12 12 19"></polyline>
              </svg>
            </button>
          </div>
        )}
        {masterError && (
          <div className="text-[11px] text-red-400 tracking-wide">
            {masterError}
          </div>
        )}
      </div>
    </form>
  )
}
