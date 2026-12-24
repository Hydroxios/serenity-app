import React, { useEffect, useRef, useState } from 'react'
import Icon from './Icon'

export type VaultProfileItem = {
  id: string
  name: string
  path: string
}

type VaultSwitcherProps = {
  profiles: VaultProfileItem[]
  activeId: string | null
  fallbackLabel: string
  fallbackPath: string
  onSwitch: (id: string) => void
  onAdd: (mode: 'create' | 'open') => void
}

export default function VaultSwitcher({
  profiles,
  activeId,
  fallbackLabel,
  fallbackPath,
  onSwitch,
  onAdd,
}: VaultSwitcherProps) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const active = profiles.find((p) => p.id === activeId)

  useEffect(() => {
    if (!open) return
    const onDown = (event: MouseEvent) => {
      if (root.current && !root.current.contains(event.target as Node)) {
        setOpen(false)
      }
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  const label = active?.name || fallbackLabel
  const pathTitle = active?.path || fallbackPath

  return (
    <div className="vault-switcher" ref={root}>
      <button
        type="button"
        className="rail-file"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-haspopup="menu"
        title={pathTitle}
      >
        <Icon name="vault" size={23} />
        <div>
          <small>Coffre actif</small>
          <b>{label}</b>
        </div>
        <span className="vault-caret" aria-hidden="true">▾</span>
      </button>
      {open && (
        <div className="vault-menu" role="menu" aria-label="Changer de coffre">
          {profiles.map((profile) => {
            const isCurrent = profile.id === activeId
            return (
              <button
                key={profile.id}
                type="button"
                role="menuitemradio"
                aria-checked={isCurrent}
                className={isCurrent ? 'vault-option current' : 'vault-option'}
                onClick={() => {
                  setOpen(false)
                  if (!isCurrent) onSwitch(profile.id)
                }}
              >
                <span className="vault-option-name">{profile.name}</span>
                {isCurrent && <Icon name="tick" size={14} />}
              </button>
            )
          })}
          <div className="vault-menu-sep" />
          <button
            type="button"
            role="menuitem"
            className="vault-option"
            onClick={() => { setOpen(false); onAdd('create') }}
          >
            <Icon name="plus" size={14} />
            <span>Nouveau coffre…</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="vault-option"
            onClick={() => { setOpen(false); onAdd('open') }}
          >
            <Icon name="folder" size={14} />
            <span>Ouvrir un coffre…</span>
          </button>
        </div>
      )}
    </div>
  )
}
