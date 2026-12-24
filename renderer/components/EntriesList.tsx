import type { VaultEntry } from '../hooks/useVaultEntries'
import { matches, type Page } from './CommandPalette'
import Icon from './Icon'
import SiteMark from './SiteMark'
import TotpField from './TotpField'
import React, { useEffect, useRef, useState } from 'react'

type EntriesListProps = {
  onHide: () => void
  notify: (message: string) => void
  entries: VaultEntry[]
  section: Page
  focus: { id: string }
  openPalette: () => void
  faviconsEnabled?: boolean
  error?: string | null
  visibleId?: string | null
  visiblePassword?: string | null
  autoHideSeconds?: number | null
  entryError?: string | null
  entryLoading?: boolean
  onNew?: () => void
  onView?: (id: string) => void
  onEdit?: (entry: { id: string; url: string; username?: string }) => void
  onRemove?: (id: string) => void
}

function domain(url: string) {
  try { return new URL(url).hostname.replace(/^www\./, '') || url }
  catch { return url }
}

const MATCH_RULE_LABELS: Record<string, string> = {
  'base-domain': 'Domaine & sous-domaines',
  host: 'Hôte exact',
  exact: 'URL exacte',
  never: 'Manuel uniquement',
}

export default function EntriesList({ section, focus, openPalette, faviconsEnabled = true, entries, error, visibleId, visiblePassword, autoHideSeconds,
  entryError, entryLoading, onNew, onView, onEdit, onRemove, onHide, notify }: EntriesListProps) {
  const [query, search] = useState('')
  const [desc, reverse] = useState(false)
  const [selected, select] = useState(focus.id)
  const [folder, setFolder] = useState('')
  const [tag, setTag] = useState('')
  const [restore, setRestore] = useState<{ action: string; version: string } | null>(null)
  const trash = section === 'trash'
  const favorites = section === 'favorites'
  const scope = entries.filter(item => trash ? !!item.deletedAt : !item.deletedAt && (!favorites || item.favorite))
  const folders = Array.from(new Set(scope.map(item => item.folder).filter(Boolean) as string[])).sort()
  const tags = Array.from(new Set(scope.flatMap(item => item.tags ?? []))).sort()
  const folderFilter = folders.includes(folder) ? folder : ''
  const tagFilter = tags.includes(tag) ? tag : ''
  useEffect(() => {
    search('')
    setFolder('')
    setTag('')
    select(focus.id)
  }, [focus])
  useEffect(() => {
    if (focus.id && selected === focus.id) {
      document.querySelector('.record[aria-current="true"]')?.scrollIntoView({ block: 'nearest' })
    }
  }, [focus, selected, entries])
  function action(action: string, versionId?: string) {
    if (!active) return
    onHide()
    ask(false)
    setRestore(null)
    window.ipc.send('vault-action', { id: active.id, action, versionId })
  }
  const [confirm, ask] = useState(false)
  const [copiedKey, setCopiedKey] = useState<string | null>(null)
  const [extras, setExtras] = useState<{ notes?: string; fields?: { id: string; label: string; value: string; hidden?: boolean }[] } | null>(null)
  const [revealedFields, setRevealedFields] = useState<Record<string, boolean>>({})
  const copyTimer = useRef<number | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const rows = scope.filter(item => matches(item, query)
    && (!folderFilter || item.folder === folderFilter)
    && (!tagFilter || item.tags?.includes(tagFilter)))
    .sort((a, b) => domain(a.url).localeCompare(domain(b.url), 'fr') * (desc ? -1 : 1))
  const active = rows.find(row => row.id === selected) || rows[0]
  const revealed = active && visibleId === active.id
  useEffect(() => {
    ask(false)
    setRestore(null)
    setCopiedKey(null)
    setRevealedFields({})
    setExtras(null)
    onHide()
    if (!trash && active && (active.hasNotes || (active.fieldCount ?? 0) > 0)) {
      let alive = true
      window.ipc.entryExtras(active.id).then((res) => { if (alive) setExtras(res) }).catch(() => {})
      return () => { alive = false }
    }
  }, [active?.id, active?.hasNotes, active?.fieldCount, trash, onHide])
  useEffect(() => () => { if (copyTimer.current) window.clearTimeout(copyTimer.current) }, [])
  function flashCopied(field: string) {
    setCopiedKey(field)
    if (copyTimer.current) window.clearTimeout(copyTimer.current)
    copyTimer.current = window.setTimeout(() => setCopiedKey(null), 1400)
  }
  useEffect(() => {
    const focusSearch = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f' && !document.querySelector('[role="dialog"]')) {
        event.preventDefault()
        input.current?.select()
      }
      if (event.key === 'Escape') { ask(false); setRestore(null) }
    }
    window.addEventListener('keydown', focusSearch)
    const off = window.ipc.on('clipboard-result', message => notify(String(message)))
    return () => { window.removeEventListener('keydown', focusSearch); off() }
  }, [notify])
  function copy(text: string, field: string) {
    window.ipc.send('clipboard-write', text)
    flashCopied(field)
    notify('Copié dans le presse-papiers')
  }
  return <main className="workspace">
    <div className="toolbar">
      <label className="searchbox"><Icon name="search" />
        <input type="search" ref={input} value={query} onChange={event => search(event.target.value)}
          aria-label="Rechercher un identifiant" placeholder="Rechercher un site ou un compte" />
        {!query && <kbd>Ctrl F</kbd>}
      </label>
      <button className="secondary palette-toggle" title="Recherche universelle" onClick={openPalette}>Actions <kbd>Ctrl K</kbd></button>
      <button className="primary" onClick={onNew} title="Nouvel identifiant (Ctrl + N)"><Icon name="plus" />Ajouter</button>
    </div>
    {error && <p role="alert" className="notice">{error}</p>}
    <div className="split">
      <section className="records">
        <header><h1>{trash ? 'Corbeille' : favorites ? 'Favoris' : 'Identifiants'} <span>{rows.length}</span></h1>
          <button className="tool" aria-label="Inverser le tri" title="Inverser le tri" onClick={() => reverse(!desc)}>{desc ? 'Z–A' : 'A–Z'}<Icon name="sort" size={14} /></button>
        </header>
        {(folders.length > 0 || tags.length > 0) && <div className="filters">
          {!!folders.length && <select aria-label="Filtrer par dossier" value={folderFilter} onChange={e => setFolder(e.target.value)}>
            <option value="">Dossiers</option>{folders.map(name => <option key={name}>{name}</option>)}
          </select>}
          {!!tags.length && <select aria-label="Filtrer par tag" value={tagFilter} onChange={e => setTag(e.target.value)}>
            <option value="">Tags</option>{tags.map(name => <option key={name}>{name}</option>)}
          </select>}
        </div>}
        <div className="record-scroll" onKeyDown={event => {
          if (!['ArrowDown','ArrowUp'].includes(event.key)) return
          event.preventDefault()
          const target = rows[rows.indexOf(active) + (event.key === 'ArrowDown' ? 1 : -1)]
          if (target) {
            select(target.id)
            event.currentTarget.querySelectorAll('button')[rows.indexOf(target)]?.focus()
          }
        }}>
          {rows.map((item, idx) => <button key={item.id} className="record" style={{ animationDelay: `${Math.min(idx, 10) * 18}ms` }} aria-current={active === item} onClick={() => select(item.id)}>
            <SiteMark url={item.url} enabled={faviconsEnabled} />
            <span><b>{item.favorite && <span className="fav-mark">★ </span>}{domain(item.url)}</b><small>{item.username || 'Sans nom d’utilisateur'}</small></span>
          </button>)}
          {!rows.length && <p className="empty-list">{query ? 'Aucun résultat' : 'Aucun identifiant enregistré'}</p>}
        </div>
      </section>
      {active ? <article className="detail" key={active.id}>
        <div className="detail-heading">
          <SiteMark url={active.url} enabled={faviconsEnabled} />
          <div><small>Identifiant</small><h2>{domain(active.url)}</h2></div>
          {trash ? <button className="primary" onClick={() => action('restore')}>Restaurer</button> : <>
            <button className="tool star" aria-pressed={!!active.favorite} onClick={() => action('favorite')}
              title={active.favorite ? 'Retirer des favoris' : 'Ajouter aux favoris'}><Icon name="star" size={19} /></button>
            <button className="secondary" onClick={() => { onHide(); onEdit?.(active) }}><Icon name="edit" size={15} />Modifier</button>
          </>}
        </div>
        {(active.folder || active.tags?.length) ? <div className="chips">
          {active.folder && <button onClick={() => setFolder(active.folder!)}><Icon name="folder" size={14} />{active.folder}</button>}
          {active.tags?.map(value => <button key={value} onClick={() => setTag(value)}>#{value}</button>)}
        </div> : null}
        {trash && <p className="retention">Suppression définitive le {new Date(active.deletedAt! + 30 * 86400000).toLocaleString('fr-FR')}.</p>}
        <div className="fields">
          <div><Icon name="user" /><div><small>Nom d’utilisateur</small><p>{active.username || 'Non renseigné'}</p></div>
            {active.username && <button className={copiedKey === 'user' ? 'tool copied' : 'tool'} title="Copier le nom d’utilisateur" onClick={() => copy(active.username!, 'user')}><Icon name={copiedKey === 'user' ? 'tick' : 'copy'} /></button>}</div>
          {!trash && <div><Icon name="key" /><div><small>Mot de passe {revealed && autoHideSeconds ? '· ' + autoHideSeconds + ' s' : ''}</small>
            <p className={revealed && !entryLoading ? 'secret revealed' : 'secret'}>{revealed ? entryLoading ? 'Chargement…' : entryError || visiblePassword : '••••••••••••'}</p></div>
            <button className="tool" title={revealed ? 'Masquer' : 'Afficher'} onClick={() => onView?.(active.id)}><Icon name={revealed ? 'hide' : 'eye'} /></button>
            <button className={copiedKey === 'pass' ? 'tool copied' : 'tool'} title="Copier le mot de passe" onClick={() => { flashCopied('pass'); window.ipc.send('copy-password', active.id) }}><Icon name={copiedKey === 'pass' ? 'tick' : 'copy'} /></button></div>}
          {!trash && active.hasTotp && <TotpField entryId={active.id} />}
          <div><Icon name="globe" /><div><small>Site web{active.matchRule && active.matchRule !== 'base-domain' ? ` · ${MATCH_RULE_LABELS[active.matchRule] || active.matchRule}` : ''}</small><p>{active.url}</p></div>
            <button className={copiedKey === 'url' ? 'tool copied' : 'tool'} title="Copier l’adresse" onClick={() => copy(active.url, 'url')}><Icon name={copiedKey === 'url' ? 'tick' : 'copy'} /></button></div>
          {!trash && active.urls?.map((extraUrl, idx) => (
            <div key={`${extraUrl}-${idx}`}>
              <Icon name="globe" />
              <div><small>URL associée {idx + 1}</small><p>{extraUrl}</p></div>
              <button className={copiedKey === `extra-url-${idx}` ? 'tool copied' : 'tool'} title="Copier l’adresse" onClick={() => copy(extraUrl, `extra-url-${idx}`)}>
                <Icon name={copiedKey === `extra-url-${idx}` ? 'tick' : 'copy'} />
              </button>
            </div>
          ))}
          {!trash && extras?.notes && (
            <div className="note-body-row">
              <Icon name="note" />
              <div><small>Notes</small><pre className="note-content">{extras.notes}</pre></div>
              <button className={copiedKey === 'notes' ? 'tool copied' : 'tool'} title="Copier les notes" onClick={() => copy(extras.notes!, 'notes')}><Icon name={copiedKey === 'notes' ? 'tick' : 'copy'} /></button>
            </div>
          )}
          {!trash && extras?.fields?.map((field) => {
            const shown = !field.hidden || revealedFields[field.id]
            return (
              <div key={field.id}>
                <Icon name={field.hidden ? 'key' : 'note'} />
                <div>
                  <small>{field.label}</small>
                  <p className={field.hidden ? (shown ? 'secret revealed' : 'secret') : ''}>{shown ? field.value : '••••••••••••'}</p>
                </div>
                {field.hidden && (
                  <button className="tool" title={shown ? 'Masquer' : 'Afficher'} onClick={() => setRevealedFields((p) => ({ ...p, [field.id]: !p[field.id] }))}>
                    <Icon name={shown ? 'hide' : 'eye'} />
                  </button>
                )}
                {field.value && (
                  <button className={copiedKey === field.id ? 'tool copied' : 'tool'} title="Copier" onClick={() => copy(field.value, field.id)}>
                    <Icon name={copiedKey === field.id ? 'tick' : 'copy'} />
                  </button>
                )}
              </div>
            )
          })}
        </div>
        {!trash && !!active.history?.length && <details className="history">
          <summary>Historique · {active.history.length}</summary>
          {active.history.map(version => <div key={version.versionId}>
            <small>{new Date(version.savedAt).toLocaleString('fr-FR')}</small>
            <p>{version.username} · {version.url}</p>
            {restore?.version === version.versionId ?
              <div className="confirm-row">
                <span>{restore.action === 'restore-version' ? 'Rétablir le site, le compte et le mot de passe ?' : 'Remplacer uniquement le mot de passe ?'}</span>
                <button className="secondary" onClick={() => setRestore(null)}>Annuler</button>
                <button className="primary" onClick={() => action(restore.action, version.versionId)}>Confirmer</button>
              </div> : <div className="history-actions">
                <button className="secondary" onClick={() => setRestore({ action: 'restore-password', version: version.versionId })}>Rétablir le mot de passe</button>
                <button className="secondary" onClick={() => setRestore({ action: 'restore-version', version: version.versionId })}>Rétablir la version</button>
              </div>}
          </div>)}
        </details>}
        {confirm ? <div className="confirm-row"><span>{trash ? 'Supprimer définitivement cet identifiant et son historique ?' : 'Déplacer dans la corbeille pour 30 jours ?'}</span>
          <button className="secondary" onClick={() => ask(false)}>Annuler</button>
          <button className="danger" onClick={() => { ask(false); if (trash) action('purge'); else onRemove?.(active.id) }}>Confirmer</button></div> :
          <button className="delete-action" onClick={() => ask(true)}><Icon name="trash" size={15} />{trash ? 'Supprimer définitivement' : 'Mettre à la corbeille'}</button>}
      </article> : <div className="empty">
        <Icon name={query ? 'search' : 'vault'} size={42} />
        {query || folderFilter || tagFilter ? <>
          <h2>Aucun résultat</h2>
          <button className="secondary" onClick={() => { search(''); setFolder(''); setTag('') }}>Effacer les filtres</button>
        </> : trash ? <><h2>Corbeille vide</h2><p>Les identifiants supprimés restent ici pendant 30 jours.</p></> :
          favorites ? <><h2>Aucun favori</h2><p>Utilisez l’étoile d’une fiche pour la retrouver ici.</p></> :
          <><h2>Votre coffre est prêt</h2><button className="secondary" onClick={onNew}>Ajouter un identifiant</button></>}
      </div>}
    </div>
  </main>
}
