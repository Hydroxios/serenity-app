import SecurityPanel from './SecurityPanel'
import DistributionPanel from './DistributionPanel'
import type { VaultProfileItem } from './VaultSwitcher'
import React, { useEffect, useState } from 'react'

type SettingsModalProps = {
  section: import('./CommandPalette').Page
  unlocked: boolean
  open: boolean
  vaultPath: string
  profiles: VaultProfileItem[]
  activeVaultId: string | null
  minimizeOnClose: boolean
  autoLockMinutes: number
  onChangeAutoLock: (value: number) => void
  autoHidePasswordEnabled: boolean
  autoHidePasswordSeconds: number
  faviconsEnabled: boolean
  syncEnabled: boolean
  onClose: () => void
  onChangeVault: () => void
  onSwitchVault: (id: string) => void
  onAddVault: (mode: 'create' | 'open', name?: string) => void
  onRenameVault: (id: string, name: string) => void
  onRemoveVault: (id: string) => void
  onToggleMinimize: (value: boolean) => void
  onToggleAutoHidePassword: (value: boolean) => void
  onChangeAutoHidePasswordSeconds: (value: number) => void
  onToggleFavicons: (value: boolean) => void
  onToggleSync: (value: boolean) => void
}

export default function SettingsModal({
  section,
  unlocked,
  open,
  vaultPath,
  profiles,
  activeVaultId,
  minimizeOnClose,
  autoLockMinutes,
  onChangeAutoLock,
  autoHidePasswordEnabled,
  autoHidePasswordSeconds,
  faviconsEnabled,
  syncEnabled,
  onClose,
  onChangeVault,
  onSwitchVault,
  onAddVault,
  onRenameVault,
  onRemoveVault,
  onToggleMinimize,
  onToggleAutoHidePassword,
  onChangeAutoHidePasswordSeconds,
  onToggleFavicons,
  onToggleSync,
}: SettingsModalProps) {
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [changeError, setChangeError] = useState<string | null>(null)
  const [changeSuccess, setChangeSuccess] = useState<string | null>(null)
  const [isSaving, setIsSaving] = useState(false)
  const [editingProfileId, setEditingProfileId] = useState<string | null>(null)
  const [editingProfileName, setEditingProfileName] = useState('')


  useEffect(() => {
    if (!open || section !== 'settings') {
      setCurrentPassword('')
      setNewPassword('')
      setConfirmPassword('')
      setChangeError(null)
      setChangeSuccess(null)
      setIsSaving(false)
    }
  }, [open, section])

  useEffect(() => {
    const cleanupSuccess = window.ipc.on('master-password-changed', () => {
      setIsSaving(false)
      setChangeError(null)
      setChangeSuccess('Mot de passe maître modifié.')
      setCurrentPassword('')
      setNewPassword('')
      setConfirmPassword('')
    })
    const cleanupError = window.ipc.on('master-password-change-error', (message: unknown) => {
      setIsSaving(false)
      setChangeSuccess(null)
      setChangeError(typeof message === 'string' ? message : 'Failed to change master password.')
    })
    return () => {
      cleanupSuccess()
      cleanupError()
    }
  }, [])

  if (!open) return null
  const title = section === 'audit' ? 'Audit du coffre' : section === 'devices' ? 'Navigateurs associés' : 'Paramètres'
  return <main className="preferences" key={section}>
    <header className="toolbar">
      <h1>{title}</h1>
      <button className="secondary" onClick={onClose}>Retour au coffre</button>
    </header>
    <div className="preferences-scroll"><div className="preferences-inner">
      {section === 'settings' && <>
        <h2>Coffres</h2>
        <div className="settings-group">
          {profiles.map((profile) => {
            const isCurrent = profile.id === activeVaultId
            const isEditing = editingProfileId === profile.id
            return (
              <div className="setting vault-profile-row" key={profile.id}>
                <div>
                  {isEditing ? (
                    <form
                      className="vault-rename-form"
                      onSubmit={(e) => {
                        e.preventDefault()
                        if (editingProfileName.trim()) {
                          onRenameVault(profile.id, editingProfileName.trim())
                        }
                        setEditingProfileId(null)
                      }}
                    >
                      <input
                        autoFocus
                        value={editingProfileName}
                        onChange={(e) => setEditingProfileName(e.target.value)}
                        onKeyDown={(e) => { if (e.key === 'Escape') setEditingProfileId(null) }}
                        aria-label="Nom du coffre"
                      />
                      <button type="submit" className="primary">OK</button>
                      <button type="button" className="secondary" onClick={() => setEditingProfileId(null)}>Annuler</button>
                    </form>
                  ) : (
                    <>
                      <span>{profile.name} {isCurrent && <em className="vault-badge">Actif</em>}</span>
                      <small title={profile.path}>{profile.path}</small>
                    </>
                  )}
                </div>
                {!isEditing && (
                  <div className="vault-row-actions">
                    {!isCurrent && <button className="primary" onClick={() => onSwitchVault(profile.id)}>Ouvrir</button>}
                    <button
                      className="secondary"
                      onClick={() => {
                        setEditingProfileId(profile.id)
                        setEditingProfileName(profile.name)
                      }}
                    >Renommer</button>
                    {profiles.length > 1 && (
                      <button className="secondary" onClick={() => onRemoveVault(profile.id)}>Retirer</button>
                    )}
                  </div>
                )}
              </div>
            )
          })}
          <div className="setting">
            <div>Ajouter un profil<small>Séparez vos comptes personnels et professionnels dans des coffres chiffrés distincts.</small></div>
            <div className="vault-row-actions">
              <button className="secondary" onClick={() => onAddVault('create')}>Nouveau coffre</button>
              <button className="secondary" onClick={() => onAddVault('open')}>Ouvrir existant</button>
            </div>
          </div>
        </div>
        <h2>Coffre actif</h2>
        <div className="settings-group">
          <div className="setting"><div>Fichier local<small title={vaultPath}>{vaultPath}</small></div>
            <button className="secondary" onClick={onChangeVault}>Changer</button></div>
          <label className="setting"><div>Synchronisation locale<small>Utilisez Serenity 1.2 sur tous les appareils du réseau.</small></div>
            <input type="checkbox" checked={syncEnabled} onChange={e => onToggleSync(e.target.checked)} /></label>
          <label className="setting"><div>Réduire à la fermeture<small>Garder Serenity dans la zone de notification.</small></div>
            <input type="checkbox" checked={minimizeOnClose} onChange={e => onToggleMinimize(e.target.checked)} /></label>
        </div>
        <h2>Confidentialité</h2>
        <div className="settings-group">
          <label className="setting"><div>Verrouillage après inactivité<small>Le coffre se verrouille aussi à la mise en veille et au verrouillage de l’écran.</small></div>
            <select value={autoLockMinutes} onChange={e => onChangeAutoLock(Number(e.target.value))}>
              {[1,5,15,30,60,0].map(n => <option key={n} value={n}>{n ? n + ' min' : 'Désactivé'}</option>)}
            </select></label>
          <label className="setting">Masquer le mot de passe affiché
            <select value={autoHidePasswordEnabled ? autoHidePasswordSeconds : 0} onChange={e => {
              const seconds = Number(e.target.value)
              onToggleAutoHidePassword(!!seconds)
              if (seconds) onChangeAutoHidePasswordSeconds(seconds)
            }}>
              {[5,10,30,0].map(n => <option key={n} value={n}>{n ? n + ' s' : 'Désactivé'}</option>)}
            </select></label>
          <label className="setting"><div>Icônes des sites<small>Télécharge l’icône du domaine uniquement, sans chemin ni cookies.</small></div>
            <input type="checkbox" checked={faviconsEnabled} onChange={e => onToggleFavicons(e.target.checked)} /></label>
        </div>
      </>}
      {unlocked && (section === 'audit' || section === 'devices' || section === 'settings') && <SecurityPanel section={section} />}
      {section === 'settings' && <DistributionPanel unlocked={unlocked} />}
      {section === 'settings' && unlocked && <>
        <h2>Mot de passe maître</h2>
        <form className="settings-group password-form" onSubmit={event => {
          event.preventDefault()
          if (isSaving || !currentPassword || !newPassword) return
          if (newPassword !== confirmPassword) {
            setChangeError('La confirmation ne correspond pas au nouveau mot de passe.')
            setChangeSuccess(null)
            return
          }
          setIsSaving(true)
          setChangeError(null)
          setChangeSuccess(null)
          window.ipc.send('change-master-password', { currentPassword, newPassword })
        }}>
          <label>Mot de passe actuel<input type="password" autoComplete="off" required value={currentPassword} onChange={e => setCurrentPassword(e.target.value)} /></label>
          <label>Nouveau mot de passe<input type="password" autoComplete="off" required value={newPassword} onChange={e => setNewPassword(e.target.value)} /></label>
          <label>Confirmation<input type="password" autoComplete="off" required value={confirmPassword} onChange={e => setConfirmPassword(e.target.value)} /></label>
          {changeError && <p role="alert">{changeError}</p>}
          {changeSuccess && <p role="status">{changeSuccess}</p>}
          <button className="primary" disabled={isSaving}>{isSaving ? 'Mise à jour…' : 'Modifier le mot de passe'}</button>
        </form>
      </>}
    </div></div>
  </main>
}
