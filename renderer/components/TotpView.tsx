import React, { useEffect, useRef, useState } from 'react'
import Icon from './Icon'
import SiteMark from './SiteMark'
import { decodeQrFromBlob } from '../lib/qr'

export type StandaloneTotpEntry = {
  id: string
  issuer: string
  account?: string
  url?: string
  digits: number
  period: number
  algorithm: string
  createdAt: number
}

type TotpLiveCode = {
  code: string
  remaining: number
  period: number
  expiresAt: number
}

type TotpViewProps = {
  entries: StandaloneTotpEntry[]
  faviconsEnabled: boolean
  openPalette: () => void
  notify: (message: string) => void
}

function formatCode(code: string) {
  if (code.length === 6) return `${code.slice(0, 3)} ${code.slice(3)}`
  if (code.length === 8) return `${code.slice(0, 4)} ${code.slice(4)}`
  return code
}

function parseUriClientMeta(raw: string): { issuer?: string; account?: string } {
  const trimmed = raw.trim()
  if (!/^otpauth:\/\/totp\//i.test(trimmed)) return {}
  try {
    const u = new URL(trimmed)
    const label = decodeURIComponent(u.pathname.replace(/^\/+/, ''))
    const paramIssuer = u.searchParams.get('issuer')?.trim() || ''
    let labelIssuer = ''
    let account = ''
    if (label.includes(':')) {
      const idx = label.indexOf(':')
      labelIssuer = label.slice(0, idx).trim()
      account = label.slice(idx + 1).trim()
    } else {
      account = label.trim()
    }
    return { issuer: paramIssuer || labelIssuer || undefined, account: account || undefined }
  } catch {
    return {}
  }
}

const RADIUS = 8.5
const CIRCUMFERENCE = 2 * Math.PI * RADIUS

export default function TotpView({ entries, faviconsEnabled, openPalette, notify }: TotpViewProps) {
  const [query, setQuery] = useState('')
  const [codes, setCodes] = useState<Record<string, TotpLiveCode>>({})
  const [now, setNow] = useState(() => Date.now())
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  const searchInput = useRef<HTMLInputElement>(null)
  const copyTimer = useRef<number | null>(null)

  // Modal state
  const [modalOpen, setModalOpen] = useState(false)
  const [modalMode, setModalMode] = useState<'add' | 'edit'>('add')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [issuer, setIssuer] = useState('')
  const [account, setAccount] = useState('')
  const [url, setUrl] = useState('')
  const [secret, setSecret] = useState('')
  const [showSecret, setShowSecret] = useState(false)
  const [saving, setSaving] = useState(false)
  const [loadingEntry, setLoadingEntry] = useState(false)
  const [modalError, setModalError] = useState<string | null>(null)
  const [qrStatus, setQrStatus] = useState<string | null>(null)
  const qrInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    let cancelled = false
    let fetching = false
    let nextRefreshAt = 0

    const fetchAll = () => {
      if (fetching || cancelled) return
      fetching = true
      window.ipc.totpCodes().then((map) => {
        if (cancelled) return
        setCodes(map || {})
        setNow(Date.now())
        const expiries = Object.values(map || {}).map((item) => item.expiresAt).filter(Boolean)
        nextRefreshAt = expiries.length ? Math.min(...expiries) : 0
      }).catch(() => {
        if (!cancelled) setCodes({})
      }).finally(() => {
        fetching = false
      })
    }

    fetchAll()
    const timer = window.setInterval(() => {
      const current = Date.now()
      setNow(current)
      if (nextRefreshAt && current >= nextRefreshAt) {
        fetchAll()
      }
    }, 250)

    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [entries])

  useEffect(() => {
    const offSave = window.ipc.on('totp-save-result', (payload: unknown) => {
      const mode = (payload as { mode?: string })?.mode
      setSaving(false)
      setModalError(null)
      setModalOpen(false)
      setSecret('')
      notify(mode === 'edit' ? 'Code 2FA mis à jour' : 'Code 2FA ajouté')
    })
    const offSaveError = window.ipc.on('totp-save-error', (msg: unknown) => {
      setSaving(false)
      setModalError(typeof msg === 'string' ? msg : 'Enregistrement impossible.')
    })
    const offEntry = window.ipc.on('totp-entry-result', (payload: unknown) => {
      if (!payload || typeof payload !== 'object') return
      const data = payload as { id?: string; issuer?: string; account?: string; url?: string; totp?: string }
      setIssuer(data.issuer || '')
      setAccount(data.account || '')
      setUrl(data.url || '')
      setSecret(data.totp || '')
      setLoadingEntry(false)
    })
    const offEntryErr = window.ipc.on('totp-entry-error', (msg: unknown) => {
      setLoadingEntry(false)
      setModalError(typeof msg === 'string' ? msg : 'Chargement impossible.')
    })
    const offRemove = window.ipc.on('totp-remove-result', () => {
      setConfirmDeleteId(null)
      notify('Code 2FA supprimé')
    })
    const offClip = window.ipc.on('clipboard-result', (msg: unknown) => notify(String(msg)))
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f' && !document.querySelector('[role="dialog"]')) {
        event.preventDefault()
        searchInput.current?.select()
      }
      if (event.key === 'Escape') {
        if (modalOpen) setModalOpen(false)
        else setConfirmDeleteId(null)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => {
      offSave()
      offSaveError()
      offEntry()
      offEntryErr()
      offRemove()
      offClip()
      window.removeEventListener('keydown', onKey)
    }
  }, [modalOpen, notify])

  useEffect(() => () => { if (copyTimer.current) window.clearTimeout(copyTimer.current) }, [])

  const openAdd = () => {
    setModalMode('add')
    setEditingId(null)
    setIssuer('')
    setAccount('')
    setUrl('')
    setSecret('')
    setShowSecret(false)
    setModalError(null)
    setQrStatus(null)
    setLoadingEntry(false)
    setSaving(false)
    setModalOpen(true)
  }

  const openEdit = (entry: StandaloneTotpEntry) => {
    setModalMode('edit')
    setEditingId(entry.id)
    setIssuer(entry.issuer)
    setAccount(entry.account || '')
    setUrl(entry.url || '')
    setSecret('')
    setShowSecret(false)
    setModalError(null)
    setQrStatus(null)
    setLoadingEntry(true)
    setSaving(false)
    setModalOpen(true)
    window.ipc.send('totp-get', entry.id)
  }

  const scanQrBlob = async (blob: Blob) => {
    setModalError(null)
    setQrStatus('Analyse du QR code en local…')
    try {
      const decoded = await decodeQrFromBlob(blob)
      if (!decoded) {
        setQrStatus(null)
        setModalError('Aucun QR code détecté dans cette image.')
        return
      }
      handleSecretChange(decoded)
      setQrStatus('QR code décodé localement.')
    } catch {
      setQrStatus(null)
      setModalError('Impossible de lire cette image.')
    }
  }

  const handleCopy = (id: string) => {
    setCopiedId(id)
    if (copyTimer.current) window.clearTimeout(copyTimer.current)
    copyTimer.current = window.setTimeout(() => setCopiedId(null), 1400)
    window.ipc.send('copy-totp', id)
  }

  const handleSecretChange = (value: string) => {
    setSecret(value)
    const meta = parseUriClientMeta(value)
    if (meta.issuer && !issuer.trim()) setIssuer(meta.issuer)
    if (meta.account && !account.trim()) setAccount(meta.account)
  }

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault()
    if (saving || loadingEntry) return
    if (!issuer.trim()) {
      setModalError('Le nom du service est requis.')
      return
    }
    if (modalMode === 'add' && !secret.trim()) {
      setModalError('La clé secrète TOTP est requise.')
      return
    }
    setSaving(true)
    setModalError(null)
    if (modalMode === 'edit' && editingId) {
      window.ipc.send('totp-update', {
        id: editingId,
        issuer: issuer.trim(),
        account: account.trim() || undefined,
        url: url.trim() || undefined,
        totp: secret.trim() || undefined,
      })
    } else {
      window.ipc.send('totp-add', {
        issuer: issuer.trim(),
        account: account.trim() || undefined,
        url: url.trim() || undefined,
        totp: secret.trim(),
      })
    }
  }

  const filtered = entries
    .filter((entry) => {
      const q = query.trim().toLowerCase()
      if (!q) return true
      return [entry.issuer, entry.account, entry.url].some((f) => f?.toLowerCase().includes(q))
    })
    .sort((a, b) => a.issuer.localeCompare(b.issuer, 'fr'))

  return (
    <main className="workspace">
      <div className="toolbar">
        <label className="searchbox">
          <Icon name="search" />
          <input
            type="search"
            ref={searchInput}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Rechercher un code 2FA"
            placeholder="Rechercher un service ou un compte 2FA"
          />
          {!query && <kbd>Ctrl F</kbd>}
        </label>
        <button className="secondary palette-toggle" title="Recherche universelle" onClick={openPalette}>
          Actions <kbd>Ctrl K</kbd>
        </button>
        <button className="primary" onClick={openAdd}>
          <Icon name="plus" />Ajouter un code
        </button>
      </div>

      <div className="totp-scroll">
        {filtered.length > 0 ? (
          <div className="totp-grid">
            {filtered.map((entry, idx) => {
              const live = codes[entry.id]
              const remaining = live ? Math.max(1, Math.ceil((live.expiresAt - now) / 1000)) : entry.period
              const progress = live ? Math.max(0, Math.min(1, (live.expiresAt - now) / (live.period * 1000))) : 0
              const expiring = Boolean(live && remaining <= 5)
              const isCopied = copiedId === entry.id
              const isConfirming = confirmDeleteId === entry.id

              return (
                <article
                  key={entry.id}
                  className="totp-card"
                  style={{ animationDelay: `${Math.min(idx, 10) * 20}ms` }}
                >
                  <div className="totp-card-head">
                    {entry.url ? (
                      <SiteMark url={entry.url} enabled={faviconsEnabled} fallback="clock" />
                    ) : (
                      <span className="site-mark" aria-hidden="true"><Icon name="clock" size={20} /></span>
                    )}
                    <div className="totp-card-meta">
                      <b>{entry.issuer}</b>
                      <small>{entry.account || 'Code à usage unique'}</small>
                    </div>
                    <div className="totp-card-actions">
                      <button className="tool" title="Modifier" onClick={() => openEdit(entry)}>
                        <Icon name="edit" size={14} />
                      </button>
                      <button className="tool" title="Supprimer" onClick={() => setConfirmDeleteId(isConfirming ? null : entry.id)}>
                        <Icon name="trash" size={14} />
                      </button>
                    </div>
                  </div>

                  <button
                    type="button"
                    className={isCopied ? 'totp-card-code copied' : 'totp-card-code'}
                    onClick={() => handleCopy(entry.id)}
                    title="Cliquer pour copier le code"
                  >
                    <span className={`secret totp-code${expiring ? ' expiring' : ''}`}>
                      {live ? formatCode(live.code) : '••• •••'}
                    </span>
                    <span className="totp-card-timer">
                      <small>{remaining} s</small>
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
                      <span className={isCopied ? 'totp-copy-badge copied' : 'totp-copy-badge'}>
                        <Icon name={isCopied ? 'tick' : 'copy'} size={15} />
                      </span>
                    </span>
                  </button>

                  {isConfirming && (
                    <div className="totp-card-confirm">
                      <span>Supprimer ce code 2FA ?</span>
                      <div>
                        <button className="secondary" onClick={() => setConfirmDeleteId(null)}>Annuler</button>
                        <button className="danger" onClick={() => window.ipc.send('totp-remove', entry.id)}>Supprimer</button>
                      </div>
                    </div>
                  )}
                </article>
              )
            })}
          </div>
        ) : (
          <div className="empty">
            <Icon name={query ? 'search' : 'clock'} size={42} />
            {query ? (
              <>
                <h2>Aucun code trouvé</h2>
                <button className="secondary" onClick={() => setQuery('')}>Effacer la recherche</button>
              </>
            ) : (
              <>
                <h2>Aucun code 2FA enregistré</h2>
                <p>Ajoutez une clé Base32 ou un lien otpauth:// sans avoir besoin de mot de passe.</p>
                <button className="primary" onClick={openAdd}>
                  <Icon name="plus" />Ajouter un code 2FA
                </button>
              </>
            )}
          </div>
        )}
      </div>

      {modalOpen && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center px-6">
          <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={() => setModalOpen(false)} />
          <form
            onSubmit={handleSubmit}
            onPaste={(e) => {
              const item = Array.from(e.clipboardData?.items || []).find((i) => i.type.startsWith('image/'))
              const file = item?.getAsFile()
              if (file) {
                e.preventDefault()
                void scanQrBlob(file)
              }
            }}
            role="dialog"
            aria-modal="true"
            className="dialog-surface relative w-full max-w-lg border border-white/10 rounded-2xl bg-black/90 px-6 py-5 shadow-[0_30px_80px_-20px_rgba(0,0,0,0.9)]"
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-lg font-light tracking-[0.3em] uppercase text-white">
                  {modalMode === 'edit' ? 'Modifier le code 2FA' : 'Nouveau code 2FA'}
                </h3>
                <p className="text-[11px] text-gray-500 tracking-[0.25em] uppercase mt-2">
                  Indépendant des mots de passe · stocké chiffré dans le coffre.
                </p>
              </div>
              <button type="button" className="text-gray-500 hover:text-white transition-colors" onClick={() => setModalOpen(false)} aria-label="Fermer">
                ✕
              </button>
            </div>

            <div className="mt-6 space-y-4">
              <div>
                <label className="text-[11px] uppercase tracking-[0.25em] text-gray-500">
                  Clé secrète (Base32 ou otpauth://)
                </label>
                <div className="mt-2 flex gap-2">
                  <input
                    autoFocus
                    aria-label="Clé secrète TOTP"
                    value={secret}
                    onChange={(e) => handleSecretChange(e.target.value)}
                    placeholder={loadingEntry ? 'Chargement…' : 'Clé Base32 ou lien otpauth://totp/...'}
                    type={showSecret ? 'text' : 'password'}
                    autoComplete="off"
                    spellCheck={false}
                    disabled={loadingEntry}
                    className="flex-1 rounded-xl border border-white/10 bg-black/60 px-4 py-3 text-sm text-white placeholder:text-gray-600 focus:border-white/40 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowSecret(!showSecret)}
                    disabled={loadingEntry}
                    className="px-4 py-3 text-[11px] uppercase tracking-[0.2em] border border-white/20 rounded-xl text-gray-300 hover:text-white hover:border-white/40 transition-colors"
                  >
                    {showSecret ? 'Masquer' : 'Afficher'}
                  </button>
                </div>
                <div className="qr-bar">
                  <input
                    ref={qrInputRef}
                    type="file"
                    accept="image/*"
                    hidden
                    onChange={(e) => {
                      const file = e.target.files?.[0]
                      e.target.value = ''
                      if (file) void scanQrBlob(file)
                    }}
                  />
                  <button
                    type="button"
                    className="secondary"
                    disabled={loadingEntry}
                    onClick={() => qrInputRef.current?.click()}
                  >
                    <Icon name="qr" size={14} />Importer un QR code
                  </button>
                  <small>ou collez une capture d’écran (Ctrl + V) — décodé 100 % hors ligne</small>
                </div>
                {qrStatus && <p className="status-ok" role="status">{qrStatus}</p>}
              </div>

              <div>
                <label className="text-[11px] uppercase tracking-[0.25em] text-gray-500">Service</label>
                <input
                  aria-label="Service"
                  value={issuer}
                  onChange={(e) => setIssuer(e.target.value)}
                  placeholder="GitHub, Discord, Google…"
                  disabled={loadingEntry}
                  className="mt-2 w-full rounded-xl border border-white/10 bg-black/60 px-4 py-3 text-sm text-white placeholder:text-gray-600 focus:border-white/40 focus:outline-none"
                />
              </div>

              <div className="organize">
                <label>Compte
                  <input
                    value={account}
                    onChange={(e) => setAccount(e.target.value)}
                    placeholder="Facultatif (e-mail ou pseudo)"
                    disabled={loadingEntry}
                  />
                </label>
                <label>Site web (favicon)
                  <input
                    value={url}
                    onChange={(e) => setUrl(e.target.value)}
                    placeholder="https://github.com"
                    disabled={loadingEntry}
                  />
                </label>
              </div>
            </div>

            {modalError && (
              <div role="alert" className="mt-4 text-xs text-red-300 border border-red-400/30 bg-red-500/10 rounded-xl px-4 py-3">
                {modalError}
              </div>
            )}

            <div className="mt-6 flex items-center justify-end gap-3">
              <button type="button" onClick={() => setModalOpen(false)} className="px-4 py-2 text-[11px] uppercase tracking-[0.2em] text-gray-500 hover:text-white transition-colors">
                Annuler
              </button>
              <button
                type="submit"
                disabled={saving || loadingEntry || !issuer.trim() || (modalMode === 'add' && !secret.trim())}
                className="px-6 py-2 text-[11px] uppercase tracking-[0.3em] rounded-full border border-white/40 text-white hover:border-white hover:bg-white/10 transition-all disabled:border-white/10 disabled:text-gray-600 disabled:cursor-not-allowed"
              >
                {saving ? 'Enregistrement…' : modalMode === 'edit' ? 'Mettre à jour' : 'Enregistrer'}
              </button>
            </div>
          </form>
        </div>
      )}
    </main>
  )
}
