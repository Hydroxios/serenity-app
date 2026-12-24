import React, { useEffect, useRef, useState } from 'react'
import Icon from './Icon'

// On a Mac, macOS draws its Touch ID symbol over the empty square below while the
// window is focused: a finger is enough. Otherwise, a button opens the system prompt.
export default function BiometricUnlock({ method, embedded, paused }: { method: string; embedded: boolean; paused: boolean }) {
  const target = useRef<HTMLDivElement>(null)
  const [failed, setFailed] = useState(false)
  const symbol = embedded && !failed

  useEffect(() => window.ipc.on('touchid-state', active => { if (active === false) setFailed(true) }), [])

  // Coming back to the window offers Touch ID again after a failure.
  useEffect(() => {
    const retry = () => setFailed(false)
    window.addEventListener('blur', retry)
    return () => window.removeEventListener('blur', retry)
  }, [])

  useEffect(() => {
    if (!symbol || paused) return
    const place = () => {
      if (!target.current || !document.hasFocus()) return
      const { x, y, width, height } = target.current.getBoundingClientRect()
      window.ipc.send('touchid-embed', { x, y, width, height })
    }
    const hide = () => window.ipc.send('touchid-embed', null)
    // Wait for the entrance animation before measuring.
    const timers = [setTimeout(place, 320), setTimeout(place, 900)]
    window.addEventListener('focus', place)
    window.addEventListener('blur', hide)
    window.addEventListener('resize', place)
    return () => {
      timers.forEach(clearTimeout)
      window.removeEventListener('focus', place)
      window.removeEventListener('blur', hide)
      window.removeEventListener('resize', place)
      hide()
    }
  }, [symbol, paused])

  if (symbol) return <div className="touch-id"><div ref={target} aria-hidden="true" />Posez votre doigt pour déverrouiller</div>
  return <button type="button" className="gate-hello" onClick={() => window.ipc.send('security-action', { action: 'unlock' })}>
    <Icon name="fingerprint" size={15} />{method}
  </button>
}
