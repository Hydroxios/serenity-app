import React, { useEffect, useState } from 'react'
import Icon from './Icon'

type TotpState = {
  code: string
  remaining: number
  period: number
  expiresAt: number
}

function formatCode(code: string) {
  if (code.length === 6) return `${code.slice(0, 3)} ${code.slice(3)}`
  if (code.length === 8) return `${code.slice(0, 4)} ${code.slice(4)}`
  return code
}

const RADIUS = 8.5
const CIRCUMFERENCE = 2 * Math.PI * RADIUS

export default function TotpField({ entryId }: { entryId: string }) {
  const [totp, setTotp] = useState<TotpState | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    let cancelled = false
    let fetching = false
    let expiresAt = 0

    const load = () => {
      if (fetching || cancelled) return
      fetching = true
      window.ipc.totp(entryId).then((result) => {
        if (cancelled) return
        if (result) {
          expiresAt = result.expiresAt
          setTotp(result)
          setNow(Date.now())
        } else {
          setTotp(null)
        }
      }).catch(() => {
        if (!cancelled) setTotp(null)
      }).finally(() => {
        fetching = false
      })
    }

    load()
    const offUpdate = window.ipc.on('vault-update-result', () => load())
    const offRemote = window.ipc.on('vault-remote-updated', () => load())
    const timer = window.setInterval(() => {
      const current = Date.now()
      setNow(current)
      if (expiresAt && current >= expiresAt) {
        load()
      }
    }, 250)

    return () => {
      cancelled = true
      offUpdate()
      offRemote()
      window.clearInterval(timer)
    }
  }, [entryId])

  const remaining = totp ? Math.max(1, Math.ceil((totp.expiresAt - now) / 1000)) : 0
  const progress = totp ? Math.max(0, Math.min(1, (totp.expiresAt - now) / (totp.period * 1000))) : 0
  const expiring = totp !== null && remaining <= 5

  return (
    <div>
      <Icon name="clock" />
      <div>
        <small>Code 2FA {totp ? `· ${remaining} s` : ''}</small>
        <p className={`secret totp-code${expiring ? ' expiring' : ''}`}>
          {totp ? formatCode(totp.code) : 'Chargement…'}
        </p>
      </div>
      {totp && (
        <svg className={`totp-ring${expiring ? ' expiring' : ''}`} width="22" height="22" viewBox="0 0 22 22" aria-hidden="true">
          <circle className="totp-track" cx="11" cy="11" r={RADIUS} />
          <circle
            className="totp-progress"
            cx="11"
            cy="11"
            r={RADIUS}
            strokeDasharray={CIRCUMFERENCE}
            strokeDashoffset={CIRCUMFERENCE * (1 - progress)}
          />
        </svg>
      )}
      <button
        className={copied ? 'tool copied' : 'tool'}
        title="Copier le code 2FA"
        onClick={() => {
          setCopied(true)
          window.ipc.send('copy-totp', entryId)
          window.setTimeout(() => setCopied(false), 1400)
        }}
      >
        <Icon name={copied ? 'tick' : 'copy'} />
      </button>
    </div>
  )
}
