import Icon from './Icon'
import React, { useEffect, useState } from 'react'
import type { Finding } from '../../main/services/audit'

type State = {
  seconds: number
  devices: { id: string; name: string }[]
  code?: string
  method: 'Touch ID' | 'Windows Hello'
  available: boolean
  embedded?: boolean
  enrolled: boolean
}

export function useSecurity() {
  const [state, setState] = useState<State>()
  useEffect(() => {
    const off = window.ipc.on('security-state', data => setState(data as State))
    window.ipc.send('security-status', null)
    return off
  }, [])
  return state
}

const button = 'secondary'
const input = 'compact'

export default function SecurityPanel({ section }: { section: 'audit' | 'devices' | 'settings' }) {
  const state = useSecurity()
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [report, setReport] = useState<Finding[]>()
  useEffect(() => {
    const offReport = window.ipc.on('security-report', data => {
      setBusy(false)
      setReport(data as Finding[])
    })
    const offError = window.ipc.on('security-error', message => {
      setBusy(false)
      setError(String(message))
    })
    return () => {
      offReport()
      offError()
      window.ipc.send('security-action', { action: 'cancel' })
    }
  }, [])
  function run(action: string, value?: unknown) {
    setError('')
    if (action === 'audit') {
      setBusy(true)
      setReport(undefined)
    }
    window.ipc.send('security-action', { action, value })
  }
  if (!state) return null
  const issues = report?.filter(item => item.weak || item.reused || item.breached)
  return (
    <section className="security-panel">
      {error && <p role="alert" className="text-rose-300">{error}</p>}
      {section === 'settings' && <div className="settings-group">
      <label className="setting">
        Effacer le presse-papiers après
        <select className="rounded-lg border border-white/10 bg-black px-3 py-2"
          value={state.seconds} onChange={event => run('clipboard', Number(event.target.value))}>
          {[10, 30, 60, 120].map(value => <option key={value} value={value}>{value} s</option>)}
        </select>
      </label></div>}
      {section === 'devices' && <div className="settings-group feature">
        <Icon name="browser" size={30} />
        <h2>Extension Serenity</h2>
        <p>Associez chaque profil séparément. Pour terminer, ouvrez l’extension dans votre navigateur et collez le code temporaire.</p>
        {state.devices.map(device => (
          <div className="setting" key={device.id}>
            <span className="truncate">{device.name} · {device.id.slice(-6)}</span>
            <button className={button} onClick={() => run('revoke', device.id)}>Révoquer</button>
          </div>
        ))}
        {state.code ? <>
          <p>Collez ce code dans la fenêtre de l’extension Serenity sous deux minutes. Gardez-le secret.</p>
          <div className="flex gap-2 items-center">
            <input className={input} aria-label="Code d’appairage" readOnly value={state.code} onFocus={e => e.target.select()} />
            <button className={button} onClick={() => window.ipc.send('clipboard-write', state.code)}>Copier</button>
            <button className={button} onClick={() => run('cancel')}>Annuler</button>
          </div>
        </> : <div className="flex flex-wrap gap-2">
          <input className={input} aria-label="Nom du navigateur" value={name} maxLength={48}
            onChange={e => setName(e.target.value)} placeholder="Chrome personnel" />
          <button className={button} onClick={() => run('invite', name)}>Associer un navigateur</button>
        </div>}
      </div>}
      {section === 'settings' && <><h2>{state.method}</h2><div className="settings-group feature">
        {state.enrolled ? <button className={button} onClick={() => run('disable')}>Désactiver {state.method}</button>
          : state.available ? <>
            <p className="text-gray-400">Serenity conservera une clé dérivée chiffrée par le système sur ce poste.</p>
            <form className="flex gap-2" onSubmit={event => {
              event.preventDefault()
              run('enroll', password)
              setPassword('')
            }}>
              <input className={input} type="password" autoComplete="off" required placeholder="Mot de passe maître"
                value={password} onChange={e => setPassword(e.target.value)} />
              <button className={button}>Activer {state.method}</button>
            </form>
          </> : <p className="text-gray-400">Indisponible sur ce poste. Utilisez le mot de passe maître.</p>}
      </div></>}
      {section === 'audit' && <div className="settings-group feature">
        <Icon name="shield" size={32} />
        <h2>Vérifier les mots de passe</h2>
        <p className="text-gray-400 leading-relaxed">L’audit local repère les mots de passe courts, prévisibles ou réutilisés.
          La recherche de fuites envoie à Have I Been Pwned les cinq premiers caractères de chaque empreinte SHA-1.</p>
        <div className="flex flex-wrap gap-2">
          <button className="primary" disabled={busy} onClick={() => run('audit', false)}>Audit local</button>
          <button className={button} disabled={busy} onClick={() => run('audit', true)}>Inclure les fuites en ligne</button>
        </div>
        <p role="status">{busy ? 'Analyse en cours…' : report && issues ? report.length + ' identifiant(s) analysé(s), ' + issues.length + ' à revoir.' : ''}</p>
        {issues?.map(item => <div key={item.id} className="finding">
          <p>{item.url} {item.username}</p>
          <p className="text-amber-200">{[item.weak && 'Faible', item.reused && 'Réutilisé', item.breached && 'Présent dans une fuite'].filter(Boolean).join(' · ')}</p>
        </div>)}
      </div>}
    </section>
  )
}
