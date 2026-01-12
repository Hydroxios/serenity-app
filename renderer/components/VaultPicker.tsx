import React from 'react'

type VaultPickerProps = {
  vaultPath: string
  vaultError: string | null
  isExiting: boolean
  onBrowse: () => void
  onContinue: () => void
}

export default function VaultPicker({
  vaultPath,
  vaultError,
  isExiting,
  onBrowse,
  onContinue,
}: VaultPickerProps) {
  return (
    <div
      className={`flex flex-col items-center gap-3 w-full max-w-md ${isExiting ? 'animate-fade-out' : 'animate-fade-in'
        }`}
    >
      <div className="flex items-center gap-2 self-start ml-1">
        <label className="text-gray-500 text-[10px] font-bold tracking-[0.2em] uppercase">
          Vault Save Location
        </label>
        <div className="relative group cursor-help">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-gray-600 group-hover:text-gray-300 transition-colors">
            <circle cx="12" cy="12" r="10"></circle>
            <line x1="12" y1="16" x2="12" y2="12"></line>
            <line x1="12" y1="8" x2="12.01" y2="8"></line>
          </svg>

          <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-3 w-48 p-3 bg-zinc-900 border border-white/10 rounded-md shadow-[0_0_15px_rgba(0,0,0,0.5)] opacity-0 translate-y-1 group-hover:opacity-100 group-hover:translate-y-0 transition-all duration-200 pointer-events-none z-50">
            <p className="text-[10px] text-gray-300 text-left leading-relaxed">
              This file will securely store all your encrypted passwords and keys.
            </p>
            <div className="absolute top-full left-1/2 -translate-x-1/2 w-2 h-2 bg-zinc-900 border-r border-b border-white/10 rotate-45 -mt-1"></div>
          </div>
        </div>
      </div>
      <div className="flex w-full gap-3">
        <input
          type="text"
          readOnly
          value={vaultPath}
          placeholder="Select destination..."
          className="flex-1 bg-white/5 border border-white/10 rounded-md px-4 py-3 text-sm text-gray-300 placeholder-gray-600 focus:outline-none focus:border-white/20 transition-colors font-mono tracking-wide"
        />
        <button
          onClick={onBrowse}
          className="bg-white/5 hover:bg-white/10 border border-white/10 hover:border-white/30 text-gray-300 hover:text-white rounded-md p-3 transition-all duration-200"
          title="Browse..."
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
            <path d="M20 6h-8l-2-2H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2z"></path>
            <path d="M2 10a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2z" className="opacity-0"></path>
          </svg>
        </button>
      </div>

      {vaultError && (
        <div className="text-[11px] text-red-400 tracking-wide">
          {vaultError}
        </div>
      )}

      {vaultPath && (
        <div
          onClick={onContinue}
          className="group relative px-10 py-3 bg-transparent overflow-hidden border border-white/20 rounded-full transition-all duration-300 hover:border-white/50 hover:bg-white/5 cursor-pointer animate-slide-up mt-6"
        >
          <span className="relative text-xs font-medium tracking-[0.3em] uppercase text-gray-300 group-hover:text-white transition-colors">
            Continuer
          </span>
        </div>
      )}
    </div>
  )
}
