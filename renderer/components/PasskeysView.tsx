import React, { useEffect, useRef, useState } from 'react'
import Icon from './Icon'
import SiteMark from './SiteMark'

export type PasskeySummary = {
  id: string
  rpId: string
  rpName: string
  userName: string
  userDisplayName?: string
  signCount: number
  createdAt: number
  lastUsedAt?: number
}

type PasskeysViewProps = {
  entries: PasskeySummary[]
  faviconsEnabled: boolean
  openPalette: () => void
  notify: (message: string, variant?: 'info' | 'success' | 'error') => void
}

export default function PasskeysView({ entries, faviconsEnabled, openPalette, notify }: PasskeysViewProps) {
  const [query, setQuery] = useState('')
  const [desc, setDesc] = useState(false)
  const [selectedId, setSelectedId] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [copiedKey, setCopiedKey] = useState<string | null>(null)
  const copyTimer = useRef<number | null>(null)
  const searchInput = useRef<HTMLInputElement>(null)

  const rows = entries
    .filter((item) => {
      const q = query.trim().toLowerCase()
      if (!q) return true
      return [item.rpName, item.rpId, item.userName, item.userDisplayName]
        .some((field) => field?.toLowerCase().includes(q))
    })
    .sort((a, b) => (a.rpName || a.rpId).localeCompare(b.rpName || b.rpId, 'fr') * (desc ? -1 : 1))

  const active = rows.find((item) => item.id === selectedId) || rows[0] || null

  useEffect(() => {
    setConfirmDelete(false)
    setCopiedKey(null)
  }, [active?.id])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f' && !document.querySelector('[role="dialog"]')) {
        event.preventDefault()
        searchInput.current?.select()
      }
      if (event.key === 'Escape') setConfirmDelete(false)
    }
    const offRemoved = window.ipc.on('passkey-remove-result', () => {
      notify('Passkey supprimée', 'info')
    })
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      offRemoved()
      if (copyTimer.current) window.clearTimeout(copyTimer.current)
    }
  }, [notify])

  const copy = (value: string, key: string) => {
    window.ipc.send('clipboard-write', value)
    setCopiedKey(key)
    if (copyTimer.current) window.clearTimeout(copyTimer.current)
    copyTimer.current = window.setTimeout(() => setCopiedKey(null), 1400)
    notify('Copié dans le presse-papiers')
  }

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
            aria-label="Rechercher une Passkey"
            placeholder="Rechercher un domaine ou un compte"
          />
          {!query && <kbd>Ctrl F</kbd>}
        </label>
        <button className="secondary palette-toggle" title="Recherche universelle" onClick={openPalette}>
          Actions <kbd>Ctrl K</kbd>
        </button>
      </div>

      <div className="split">
        <section className="records">
          <header>
            <h1>Passkeys <span>{rows.length}</span></h1>
            <button
              className="tool"
              aria-label="Inverser le tri"
              title="Inverser le tri"
              onClick={() => setDesc((d) => !d)}
            >
              {desc ? 'Z–A' : 'A–Z'}<Icon name="sort" size={14} />
            </button>
          </header>
          <div className="record-scroll">
            {rows.map((item, idx) => (
              <button
                key={item.id}
                className="record"
                style={{ animationDelay: `${Math.min(idx, 10) * 18}ms` }}
                aria-current={active?.id === item.id}
                onClick={() => setSelectedId(item.id)}
              >
                <SiteMark url={`https://${item.rpId}`} enabled={faviconsEnabled} fallback="fingerprint" />
                <span>
                  <b>{item.rpName || item.rpId}</b>
                  <small>{item.userName}</small>
                </span>
              </button>
            ))}
            {!rows.length && (
              <p className="empty-list">{query ? 'Aucun résultat' : 'Aucune Passkey enregistrée'}</p>
            )}
          </div>
        </section>

        {active ? (
          <article className="detail" key={active.id}>
            <div className="detail-heading">
              <SiteMark url={`https://${active.rpId}`} enabled={faviconsEnabled} fallback="fingerprint" />
              <div>
                <small>Passkey · WebAuthn ES256</small>
                <h2>{active.rpName || active.rpId}</h2>
              </div>
            </div>

            <div className="fields">
              <div>
                <Icon name="globe" />
                <div>
                  <small>Domaine (RP ID)</small>
                  <p>{active.rpId}</p>
                </div>
                <button
                  className={copiedKey === 'rpId' ? 'tool copied' : 'tool'}
                  title="Copier le domaine"
                  onClick={() => copy(active.rpId, 'rpId')}
                >
                  <Icon name={copiedKey === 'rpId' ? 'tick' : 'copy'} />
                </button>
              </div>
              <div>
                <Icon name="user" />
                <div>
                  <small>Compte</small>
                  <p>{active.userName}{active.userDisplayName && active.userDisplayName !== active.userName ? ` (${active.userDisplayName})` : ''}</p>
                </div>
                <button
                  className={copiedKey === 'user' ? 'tool copied' : 'tool'}
                  title="Copier le nom d’utilisateur"
                  onClick={() => copy(active.userName, 'user')}
                >
                  <Icon name={copiedKey === 'user' ? 'tick' : 'copy'} />
                </button>
              </div>
              <div>
                <Icon name="fingerprint" />
                <div>
                  <small>Identifiant de clé</small>
                  <p style={{ fontFamily: 'ui-monospace, Consolas, monospace', fontSize: 12 }}>{active.id}</p>
                </div>
                <button
                  className={copiedKey === 'id' ? 'tool copied' : 'tool'}
                  title="Copier l’identifiant"
                  onClick={() => copy(active.id, 'id')}
                >
                  <Icon name={copiedKey === 'id' ? 'tick' : 'copy'} />
                </button>
              </div>
              <div>
                <Icon name="shield" />
                <div>
                  <small>Algorithme & signatures</small>
                  <p>ECDSA P-256 (ES256) · {active.signCount} signature{active.signCount > 1 ? 's' : ''}</p>
                </div>
              </div>
              <div>
                <Icon name="clock" />
                <div>
                  <small>Créée le</small>
                  <p>{new Date(active.createdAt).toLocaleString('fr-FR')}</p>
                </div>
              </div>
              {active.lastUsedAt && (
                <div>
                  <Icon name="history" />
                  <div>
                    <small>Dernière utilisation</small>
                    <p>{new Date(active.lastUsedAt).toLocaleString('fr-FR')}</p>
                  </div>
                </div>
              )}
            </div>

            {confirmDelete ? (
              <div className="confirm-row">
                <span>Supprimer définitivement cette Passkey ? Vous ne pourrez plus vous connecter avec sur {active.rpId}.</span>
                <button className="secondary" onClick={() => setConfirmDelete(false)}>Annuler</button>
                <button
                  className="danger"
                  onClick={() => {
                    setConfirmDelete(false)
                    window.ipc.send('passkey-remove', active.id)
                  }}
                >
                  Confirmer
                </button>
              </div>
            ) : (
              <button className="delete-action" onClick={() => setConfirmDelete(true)}>
                <Icon name="trash" size={15} />Supprimer cette Passkey
              </button>
            )}
          </article>
        ) : (
          <div className="empty">
            <Icon name="fingerprint" size={42} />
            {query ? (
              <>
                <h2>Aucun résultat</h2>
                <button className="secondary" onClick={() => setQuery('')}>Effacer la recherche</button>
              </>
            ) : (
              <>
                <h2>Aucune Passkey</h2>
                <p>Créez une Passkey sur un site compatible avec l’extension navigateur Serenity associée : elle sera chiffrée et synchronisée automatiquement dans ce coffre.</p>
              </>
            )}
          </div>
        )}
      </div>
    </main>
  )
}
