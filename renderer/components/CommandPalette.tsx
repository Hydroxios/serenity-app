import React, { useEffect, useRef, useState } from 'react'
import Icon, { type SymbolName } from './Icon'
import SiteMark from './SiteMark'
import type { VaultEntry } from '../hooks/useVaultEntries'
import type { VaultProfileItem } from './VaultSwitcher'

export type Page = 'vault' | 'totp' | 'passkeys' | 'notes' | 'cards' | 'identities' | 'attachments' | 'favorites' | 'trash' | 'audit' | 'devices' | 'settings'
export const pages: [Page, SymbolName, string][] = [
  ['vault', 'vault', 'Identifiants'],
  ['totp', 'clock', 'Codes 2FA'],
  ['passkeys', 'fingerprint', 'Passkeys'],
  ['notes', 'note', 'Notes'],
  ['cards', 'card', 'Cartes'],
  ['identities', 'idcard', 'Identités'],
  ['attachments', 'paperclip', 'Fichiers'],
  ['favorites', 'star', 'Favoris'],
  ['trash', 'trash', 'Corbeille'],
  ['audit', 'shield', 'Audit'],
  ['devices', 'browser', 'Navigateurs'],
  ['settings', 'settings', 'Paramètres'],
]

export function matches(item: VaultEntry, query: string) {
  return [item.url, ...(item.urls ?? []), item.username, item.folder, ...(item.tags ?? [])]
    .some(field => field?.toLowerCase().includes(query.trim().toLowerCase()))
}

type Command = { icon: SymbolName; url?: string; title: string; hint?: string; run: () => void }

export default function CommandPalette({ entries, faviconsEnabled = true, profiles = [], activeVaultId = null, onSwitchVault, go, add, lock, close }: {
  entries: VaultEntry[]
  faviconsEnabled?: boolean
  profiles?: VaultProfileItem[]
  activeVaultId?: string | null
  onSwitchVault?: (id: string) => void
  go: (section: Page, id?: string) => void
  add: () => void
  lock: () => void
  close: () => void
}) {
  const [query, setQuery] = useState('')
  const [index, highlight] = useState(0)
  const list = useRef<HTMLDivElement>(null)
  const switchActions: Command[] = onSwitchVault
    ? profiles
        .filter((profile) => profile.id !== activeVaultId)
        .map((profile) => ({
          icon: 'vault' as SymbolName,
          title: `Basculer vers ${profile.name}`,
          hint: 'Coffre',
          run: () => onSwitchVault(profile.id),
        }))
    : []
  const actions: Command[] = [
    { icon: 'plus', title: 'Ajouter un identifiant', hint: 'Ctrl N', run: add },
    ...pages.map(([section, icon, title]) => ({ title, icon, run: () => go(section) })),
    ...switchActions,
    { icon: 'lock', title: 'Verrouiller', hint: 'Ctrl L', run: lock },
  ]
  const results: Command[] = actions.filter(action => action.title.toLowerCase().includes(query.trim().toLowerCase()))
  for (const item of entries) {
    if (item.deletedAt || !matches(item, query)) continue
    results.push({ icon: item.favorite ? 'star' : 'key', url: item.url, title: item.url, hint: item.username, run: () => go('vault', item.id) })
  }
  useEffect(() => { list.current?.children[index]?.scrollIntoView({ block: 'nearest' }) }, [index, query])
  function choose(action?: Command) {
    if (!action) return
    close()
    action.run()
  }
  return <div className="palette-layer" onMouseDown={event => { if (event.target === event.currentTarget) close() }}>
    <div role="dialog" aria-modal="true" aria-label="Recherche universelle" className="palette">
      <label><Icon name="search" /><input autoFocus value={query} placeholder="Chercher un compte, un dossier, un tag ou une action…"
        onChange={event => { setQuery(event.target.value); highlight(0) }}
        onKeyDown={event => {
          if (event.key === 'Enter') choose(results[index])
          if (event.key === 'Tab') event.preventDefault()
          if (results.length && ['ArrowDown', 'ArrowUp'].includes(event.key)) {
            event.preventDefault()
            highlight((index + (event.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length)
          }
        }} /><kbd>Échap</kbd></label>
      <div ref={list} className="commands">
        {results.map((action, i) => <button key={i} tabIndex={-1} aria-current={index === i}
          onMouseDown={e => e.preventDefault()} onClick={() => choose(action)}>
          {action.url ? <SiteMark url={action.url} enabled={faviconsEnabled} fallback={action.icon} compact /> : <Icon name={action.icon} />}
          <span>{action.title}</span><small>{action.hint}</small>
        </button>)}
        {!results.length && <p className="empty-list">Aucun résultat</p>}
      </div>
    </div>
  </div>
}
