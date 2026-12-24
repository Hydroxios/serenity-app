import React, { useEffect, useState } from 'react'
import type { SyncState } from '../../main/services/syncNode'

export function useSync() {
  const [state, setState] = useState<SyncState>()
  useEffect(() => {
    const off = window.ipc.on('sync-state', value => setState(value as SyncState))
    window.ipc.send('sync-get', null)
    return off
  }, [])
  return state
}

export function NetworkImport({ onCancel }: { onCancel?: () => void }) {
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => window.ipc.on('sync-import-result', value => {
    const result = value as { ok: boolean; profileId?: string; error?: string }
    setBusy(false)
    if (!result.ok) return setError(result.error || 'Import impossible.')
    setCode('')
    onCancel?.()
    window.ipc.send('vault-profile-switch', result.profileId)
  }), [onCancel])
  return <form className="network-import" onSubmit={event => {
    event.preventDefault()
    setError('')
    setBusy(true)
    window.ipc.send('sync-import', code)
  }}>
    <p>Sur l’autre appareil, ouvrez Paramètres puis « Partager ce coffre », et saisissez le code affiché. Un nouveau coffre sera créé ici : aucun coffre existant n’est modifié.</p>
    <div className="flex gap-2 items-center">
      <input className="compact" autoFocus autoComplete="off" spellCheck={false} aria-label="Code de partage" placeholder="XXXX-XXXX-XXXX-XXXX"
        value={code} disabled={busy} onChange={event => setCode(event.target.value.toUpperCase())} />
      <button type="submit" className="primary" disabled={busy || code.replace(/[^A-Z0-9]/g, '').length !== 16}>{busy ? 'Recherche…' : 'Importer'}</button>
      {onCancel && <button type="button" className="secondary" disabled={busy} onClick={onCancel}>Annuler</button>}
    </div>
    {error && <p role="alert" className="text-rose-300">{error}</p>}
  </form>
}

export default function SyncPanel({ unlocked }: { unlocked: boolean }) {
  const state = useSync()
  const [importing, setImporting] = useState(false)
  const [now, setNow] = useState(Date.now())
  const sharing = Boolean(state?.share)
  useEffect(() => {
    if (!sharing) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [sharing])
  if (!state) return null
  const left = state.share ? Math.max(0, Math.ceil((state.share.expires - now) / 1000)) : 0
  const send = (channel: string, value: unknown = null) => window.ipc.send(channel, value)
  return <>
    <h2>Réseau local</h2>
    <div className="settings-group">
      <label className="setting"><div>Synchronisation locale<small>Met à jour les copies d’un coffre partagées entre vos appareils. Échanges chiffrés, sans envoi du mot de passe maître.</small></div>
        <input type="checkbox" checked={state.enabled} onChange={event => send('sync-enable', event.target.checked)} /></label>
      <div className="setting"><div>Partager ce coffre<small>{state.share
        ? `Saisissez ce code sur l’autre appareil. Il expire dans ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')} et ne sert qu’une fois.`
        : unlocked ? 'Affiche un code temporaire à saisir sur l’autre appareil.' : 'Déverrouillez le coffre pour le partager.'}</small></div>
        {state.share ? <div className="vault-row-actions">
          <code className="share-code" aria-label="Code de partage">{state.share.code}</code>
          <button className="secondary" onClick={() => send('sync-cancel-share')}>Annuler</button>
        </div> : <button className="secondary" disabled={!unlocked} onClick={() => send('sync-share')}>Générer un code</button>}
      </div>
      <div className="setting"><div>Importer depuis le réseau<small>Crée un nouveau coffre à partir de celui d’un autre appareil.</small></div>
        {!importing && <button className="secondary" onClick={() => setImporting(true)}>Importer</button>}</div>
      {importing && <NetworkImport onCancel={() => setImporting(false)} />}
      {state.links.map(link => <div className="setting" key={link.id}>
        <div>{link.device}<small title={link.path}>{link.pending ? 'En pause : votre choix est nécessaire'
          : !state.enabled ? 'Synchronisation désactivée' : !link.active ? 'Lié à un coffre qui n’est pas ouvert'
          : link.connected ? 'Connecté' : 'Hors ligne'} · {link.path.split(/[\\/]/).pop()}</small></div>
        <div className="vault-row-actions">
          {link.pending && <button className="primary" onClick={() => send('sync-review', link.id)}>Vérifier</button>}
          <button className="secondary" onClick={() => send('sync-unlink', link.id)}>Dissocier</button>
        </div>
      </div>)}
      <div className="setting"><div>Sauvegardes automatiques<small>Une copie chiffrée est gardée avant chaque mise à jour reçue. Pour en restaurer une, copiez-la ailleurs puis utilisez « Ouvrir existant ».</small></div>
        <button className="secondary" onClick={() => send('sync-open-backups')}>Ouvrir le dossier</button></div>
    </div>
  </>
}

const amount = (value: number | null) => value === null ? 'nombre d’entrées inconnu' : `${value} entrée${value > 1 ? 's' : ''}`

export function SyncPrompt({ name }: { name: string }) {
  const state = useSync()
  const prompt = state?.prompt
  if (!prompt) return null
  const reason = prompt.reason === 'shrink' ? `La version de ${prompt.device} contient beaucoup moins de données que la vôtre.`
    : prompt.reason === 'different' ? `${prompt.device} propose maintenant un coffre différent.`
    : 'Ce coffre a été modifié séparément sur les deux appareils.'
  return <div className="fixed inset-0 z-[116] flex items-center justify-center px-6">
    <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" />
    <div role="dialog" aria-modal="true" aria-labelledby="sync-prompt" className="dialog-surface relative w-full max-w-md">
      <h3 id="sync-prompt">Synchronisation en pause</h3>
      <p className="mt-3">{reason} Rien n’a été remplacé.</p>
      <p className="mt-3">Ici, {name} : {amount(prompt.localCount)}<br />{prompt.device} : {amount(prompt.remoteCount)}</p>
      <p className="mt-3">Si vous prenez la version de {prompt.device}, la vôtre sera d’abord sauvegardée.</p>
      <div className="mt-6 flex justify-end gap-3">
        <button type="button" className="px-4" onClick={() => window.ipc.send('sync-accept', prompt.linkId)}>Prendre celle de {prompt.device}</button>
        <button type="button" autoFocus className="bg-white px-4" onClick={() => window.ipc.send('sync-dismiss', prompt.linkId)}>Garder la mienne</button>
      </div>
    </div>
  </div>
}
