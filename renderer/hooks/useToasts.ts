import { useCallback, useMemo, useRef, useState } from 'react'

export type ToastTone = 'info' | 'success' | 'error'

export type ToastItem = {
  id: string
  message: string
  tone: ToastTone
}

const TOAST_DURATION_MS = 3500

export function useToasts() {
  const [toasts, setToasts] = useState<ToastItem[]>([])
  const timers = useRef<Record<string, number>>({})

  const removeToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((toast) => toast.id !== id))
    const timer = timers.current[id]
    if (timer) {
      window.clearTimeout(timer)
      delete timers.current[id]
    }
  }, [])

  const pushToast = useCallback((message: string, tone: ToastTone = 'info') => {
    const id = crypto.randomUUID()
    const toast: ToastItem = { id, message, tone }
    setToasts((prev) => [...prev, toast].slice(-4))
    timers.current[id] = window.setTimeout(() => {
      removeToast(id)
    }, TOAST_DURATION_MS)
  }, [removeToast])

  return useMemo(() => ({ toasts, pushToast, removeToast }), [toasts, pushToast, removeToast])
}
