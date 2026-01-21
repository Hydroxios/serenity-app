import React, { useEffect, useState } from 'react'
import type { ToastItem, ToastTone } from '../hooks/useToasts'

type ToastProps = {
  toast: ToastItem
  onDismiss: (id: string) => void
}

const toneStyles: Record<ToastTone, { border: string; bg: string; iconColor: string; icon: React.ReactNode }> = {
  info: {
    border: 'border-white/10',
    bg: 'bg-zinc-900/90',
    iconColor: 'text-zinc-500',
    icon: (
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10" /><line x1="12" y1="16" x2="12" y2="12" /><line x1="12" y1="8" x2="12.01" y2="8" /></svg>
    )
  },
  success: {
    border: 'border-emerald-500/20',
    bg: 'bg-emerald-950/20',
    iconColor: 'text-emerald-500',
    icon: (
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" /><polyline points="22 4 12 14.01 9 11.01" /></svg>
    )
  },
  error: {
    border: 'border-red-500/20',
    bg: 'bg-red-950/20',
    iconColor: 'text-red-500',
    icon: (
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10" /><line x1="15" y1="9" x2="9" y2="15" /><line x1="9" y1="9" x2="15" y2="15" /></svg>
    )
  }
}

function Toast({ toast, onDismiss }: ToastProps) {
  const [progress, setProgress] = useState(100)
  const style = toneStyles[toast.tone]

  useEffect(() => {
    const startTime = Date.now()
    const duration = 3500
    const interval = setInterval(() => {
      const elapsed = Date.now() - startTime
      const remaining = Math.max(0, 100 - (elapsed / duration) * 100)
      setProgress(remaining)
      if (remaining === 0) clearInterval(interval)
    }, 16)
    return () => clearInterval(interval)
  }, [])

  return (
    <div
      className={`relative min-w-[280px] max-w-[380px] rounded-xl border backdrop-blur-xl shadow-[0_20px_60px_-15px_rgba(0,0,0,0.7)] overflow-hidden animate-slide-in-right ${style.border} ${style.bg}`}
    >
      <div className="flex items-center gap-4 px-4 py-3.5">
        <div className={style.iconColor}>
          {style.icon}
        </div>
        <div className="flex-1">
          <p className="text-[10px] sm:text-[11px] uppercase tracking-[0.25em] leading-relaxed font-medium text-gray-200">
            {toast.message}
          </p>
        </div>
        <button
          type="button"
          className="p-1 -mr-1 text-gray-600 hover:text-white transition-colors"
          onClick={() => onDismiss(toast.id)}
          aria-label="Close"
        >
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
        </button>
      </div>
      {/* Progress bar */}
      <div className="absolute bottom-0 left-0 h-[1.5px] bg-white/10 w-full overflow-hidden">
        <div
          className={`h-full transition-all duration-[16ms] linear ${toast.tone === 'success' ? 'bg-emerald-500/40' : toast.tone === 'error' ? 'bg-red-500/40' : 'bg-white/20'}`}
          style={{ width: `${progress}%` }}
        />
      </div>
    </div>
  )
}

type ToastHostProps = {
  toasts: ToastItem[]
  onDismiss: (id: string) => void
}

export default function ToastHost({ toasts, onDismiss }: ToastHostProps) {
  if (!toasts.length) return null

  return (
    <div className="fixed bottom-8 right-8 z-[150] flex flex-col items-end gap-3 pointer-events-none">
      <div className="flex flex-col gap-3 pointer-events-auto">
        {toasts.map((toast) => (
          <Toast key={toast.id} toast={toast} onDismiss={onDismiss} />
        ))}
      </div>
    </div>
  )
}

