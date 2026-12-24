import React, { useEffect, useState } from 'react'

type UpdaterState = {
  currentVersion: string
  autoUpdateEnabled: boolean
  feedUrl: string
  hasPublicKey: boolean
  status: 'idle' | 'checking' | 'available' | 'up-to-date' | 'downloading' | 'ready' | 'error'
  progress?: number
  latestVersion?: string
  notes?: string
  signatureMethod?: string
  error?: string
}

const SOURCE_LABELS: Record<string, string> = {
  bitwarden: 'Bitwarden',
  chrome: 'Chrome / Edge',
  firefox: 'Firefox',
  keepass: 'KeePass',
  serenity: 'Sauvegarde Serenity',
}

export default function DistributionPanel({ unlocked }: { unlocked: boolean }) {
  const [importSource, setImportSource] = useState('auto')
  const [importStatus, setImportStatus] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)
  const [pendingBackupName, setPendingBackupName] = useState<string | null>(null)
  const [importBackupPassword, setImportBackupPassword] = useState('')
  const [importing, setImporting] = useState(false)

  const [showExportForm, setShowExportForm] = useState(false)
  const [exportPassword, setExportPassword] = useState('')
  const [exportConfirm, setExportConfirm] = useState('')
  const [exporting, setExporting] = useState(false)
  const [exportStatus, setExportStatus] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)

  const [updater, setUpdater] = useState<UpdaterState | null>(null)
  const [showUpdateConfig, setShowUpdateConfig] = useState(false)
  const [feedDraft, setFeedDraft] = useState('')
  const [pubKeyDraft, setPubKeyDraft] = useState('')

  const [hasRecovery, setHasRecovery] = useState(false)
  const [generatedRecoveryKey, setGeneratedRecoveryKey] = useState<string | null>(null)
  const [recoveryError, setRecoveryError] = useState<string | null>(null)
  const [recoveryCopied, setRecoveryCopied] = useState(false)

  useEffect(() => {
    window.ipc.send('updater-status', null)
    window.ipc.send('recovery-status', null)
    const offRecoveryState = window.ipc.on('recovery-state', (payload: unknown) => {
      const data = payload as { hasRecovery?: unknown }
      setHasRecovery(Boolean(data?.hasRecovery))
    })
    const offRecoveryGen = window.ipc.on('recovery-generated', (payload: unknown) => {
      const key = (payload as { key?: unknown })?.key
      if (typeof key === 'string') {
        setGeneratedRecoveryKey(key)
        setRecoveryError(null)
        setRecoveryCopied(false)
      }
    })
    const offRecoveryRevoked = window.ipc.on('recovery-revoked', () => {
      setGeneratedRecoveryKey(null)
      setRecoveryError(null)
    })
    const offRecoveryErr = window.ipc.on('recovery-error', (msg: unknown) => {
      setRecoveryError(typeof msg === 'string' ? msg : 'Opération impossible.')
    })
    const offNeedPw = window.ipc.on('vault-import-need-password', (payload: unknown) => {
      const name = typeof (payload as { fileName?: unknown })?.fileName === 'string'
        ? (payload as { fileName: string }).fileName
        : 'sauvegarde.sbk'
      setPendingBackupName(name)
      setImportBackupPassword('')
      setImportStatus(null)
      setImporting(false)
    })
    const offImport = window.ipc.on('vault-import-result', (payload: unknown) => {
      setImporting(false)
      if (!payload || typeof payload !== 'object') return
      const res = payload as { ok?: boolean; detected?: string; imported?: number; skipped?: number; error?: string }
      if (res.ok) {
        setPendingBackupName(null)
        setImportBackupPassword('')
        const label = SOURCE_LABELS[res.detected || ''] || 'Import'
        const parts = [`${res.imported ?? 0} importé${(res.imported ?? 0) > 1 ? 's' : ''}`]
        if (res.skipped) parts.push(`${res.skipped} doublon${res.skipped > 1 ? 's' : ''} ignoré${res.skipped > 1 ? 's' : ''}`)
        setImportStatus({ kind: 'ok', text: `${label} : ${parts.join(' · ')}.` })
      } else if (res.error) {
        setImportStatus({ kind: 'err', text: res.error })
      }
    })
    const offExport = window.ipc.on('vault-export-result', (payload: unknown) => {
      setExporting(false)
      if (!payload || typeof payload !== 'object') return
      const res = payload as { ok?: boolean; count?: number; canceled?: boolean; error?: string }
      if (res.canceled) return
      if (res.ok) {
        setExportPassword('')
        setExportConfirm('')
        setShowExportForm(false)
        setExportStatus({
          kind: 'ok',
          text: `Sauvegarde chiffrée créée (${res.count ?? 0} identifiant${(res.count ?? 0) > 1 ? 's' : ''}).`,
        })
      } else if (res.error) {
        setExportStatus({ kind: 'err', text: res.error })
      }
    })
    const offUpdater = window.ipc.on('updater-state', (payload: unknown) => {
      if (!payload || typeof payload !== 'object') return
      const next = payload as UpdaterState
      setUpdater(next)
      setFeedDraft((prev) => (prev === '' && next.feedUrl ? next.feedUrl : prev))
    })
    return () => {
      offRecoveryState()
      offRecoveryGen()
      offRecoveryRevoked()
      offRecoveryErr()
      offNeedPw()
      offImport()
      offExport()
      offUpdater()
    }
  }, [])

  return <>
    {unlocked && <>
      <h2>Clé de récupération</h2>
      <div className="settings-group">
        <div className="setting">
          <div>
            Clé de secours du coffre {hasRecovery && <em className="vault-badge">Active</em>}
            <small>Permet de réinitialiser le mot de passe maître sans perdre vos données. Conservez-la hors ligne (papier ou support sécurisé).</small>
          </div>
          <div className="vault-row-actions">
            <button className="primary" onClick={() => { setRecoveryError(null); window.ipc.send('recovery-generate', null) }}>
              {hasRecovery ? 'Régénérer' : 'Générer une clé'}
            </button>
            {hasRecovery && (
              <button className="secondary" onClick={() => window.ipc.send('recovery-revoke', null)}>Révoquer</button>
            )}
          </div>
        </div>
        {generatedRecoveryKey && (
          <div className="setting recovery-key-box">
            <div>
              <small>Copiez ou imprimez cette clé maintenant — elle ne sera plus réaffichée ensuite.</small>
              <p className="secret recovery-key-code">{generatedRecoveryKey}</p>
            </div>
            <div className="vault-row-actions">
              <button
                className="secondary"
                onClick={() => {
                  window.ipc.send('clipboard-write', generatedRecoveryKey)
                  setRecoveryCopied(true)
                  window.setTimeout(() => setRecoveryCopied(false), 1600)
                }}
              >
                {recoveryCopied ? 'Copiée' : 'Copier'}
              </button>
              <button className="secondary" onClick={() => window.print()}>Imprimer</button>
            </div>
          </div>
        )}
        {recoveryError && <div className="setting"><p role="alert">{recoveryError}</p></div>}
      </div>

      <h2>Import et export</h2>
      <div className="settings-group">
        <div className="setting">
          <div>
            Importer des identifiants
            <small>Migrer depuis Bitwarden (JSON/CSV), Chrome/Edge, Firefox, KeePass (CSV/XML) ou une sauvegarde chiffrée Serenity (.sbk).</small>
          </div>
          <div className="vault-row-actions">
            <select aria-label="Source d’import" value={importSource} onChange={(e) => setImportSource(e.target.value)}>
              <option value="auto">Automatique</option>
              <option value="bitwarden">Bitwarden</option>
              <option value="chrome">Chrome / Edge</option>
              <option value="firefox">Firefox</option>
              <option value="keepass">KeePass</option>
              <option value="serenity">Sauvegarde Serenity</option>
            </select>
            <button
              className="secondary"
              disabled={importing}
              onClick={() => {
                setImportStatus(null)
                window.ipc.send('vault-import-pick', { source: importSource })
              }}
            >
              {importing ? 'Import…' : 'Choisir un fichier'}
            </button>
          </div>
        </div>

        {pendingBackupName && (
          <form
            className="setting distribution-subform"
            onSubmit={(e) => {
              e.preventDefault()
              if (!importBackupPassword || importing) return
              setImporting(true)
              setImportStatus(null)
              window.ipc.send('vault-import-backup', { password: importBackupPassword })
            }}
          >
            <div>
              Déchiffrer {pendingBackupName}
              <small>Saisissez le mot de passe défini lors de la création de cette sauvegarde.</small>
            </div>
            <div className="vault-row-actions">
              <input
                type="password"
                autoFocus
                autoComplete="off"
                placeholder="Mot de passe de sauvegarde"
                value={importBackupPassword}
                onChange={(e) => setImportBackupPassword(e.target.value)}
              />
              <button type="submit" className="primary" disabled={importing || !importBackupPassword}>Importer</button>
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  setPendingBackupName(null)
                  setImportBackupPassword('')
                  window.ipc.send('vault-import-cancel', null)
                }}
              >Annuler</button>
            </div>
          </form>
        )}

        {importStatus && (
          <div className="setting">
            <p role={importStatus.kind === 'err' ? 'alert' : 'status'} className={importStatus.kind === 'err' ? '' : 'status-ok'}>
              {importStatus.text}
            </p>
          </div>
        )}

        <div className="setting">
          <div>
            Exporter une sauvegarde chiffrée
            <small>Crée un fichier .sbk chiffré en AES-256-GCM contenant vos identifiants, dossiers, tags, codes 2FA et historique.</small>
          </div>
          <button
            className="secondary"
            onClick={() => {
              setShowExportForm((prev) => !prev)
              setExportStatus(null)
            }}
          >
            {showExportForm ? 'Fermer' : 'Exporter…'}
          </button>
        </div>

        {showExportForm && (
          <form
            className="password-form distribution-export-form"
            onSubmit={(e) => {
              e.preventDefault()
              if (exporting) return
              if (exportPassword.length < 8) {
                setExportStatus({ kind: 'err', text: 'Le mot de passe de sauvegarde doit contenir au moins 8 caractères.' })
                return
              }
              if (exportPassword !== exportConfirm) {
                setExportStatus({ kind: 'err', text: 'La confirmation ne correspond pas.' })
                return
              }
              setExporting(true)
              setExportStatus(null)
              window.ipc.send('vault-export-backup', { password: exportPassword })
            }}
          >
            <label>Mot de passe de sauvegarde (8 caractères min.)
              <input type="password" autoComplete="off" required value={exportPassword} onChange={(e) => setExportPassword(e.target.value)} />
            </label>
            <label>Confirmation
              <input type="password" autoComplete="off" required value={exportConfirm} onChange={(e) => setExportConfirm(e.target.value)} />
            </label>
            <button type="submit" className="primary" disabled={exporting}>
              {exporting ? 'Chiffrement…' : 'Enregistrer la sauvegarde (.sbk)'}
            </button>
          </form>
        )}

        {exportStatus && (
          <div className="setting">
            <p role={exportStatus.kind === 'err' ? 'alert' : 'status'} className={exportStatus.kind === 'err' ? '' : 'status-ok'}>
              {exportStatus.text}
            </p>
          </div>
        )}
      </div>
    </>}

    <h2>Mises à jour</h2>
    <div className="settings-group">
      <div className="setting">
        <div>
          Serenity v{updater?.currentVersion || '1.4.0-beta.1'}
          <small>
            {updater?.status === 'checking' && 'Recherche de nouvelles versions…'}
            {updater?.status === 'up-to-date' && `Vous utilisez la dernière version (${updater.latestVersion}).`}
            {updater?.status === 'available' && `Version ${updater.latestVersion} disponible.${updater.notes ? ` ${updater.notes}` : ''}`}
            {updater?.status === 'downloading' && `Téléchargement et vérification… ${updater.progress ?? 0} %`}
            {updater?.status === 'ready' && `Version ${updater.latestVersion} vérifiée (${updater.signatureMethod}) · prête à installer.`}
            {(!updater || updater.status === 'idle') && (updater?.feedUrl ? `Flux configuré : ${updater.feedUrl}` : 'Configurez une URL HTTPS de publication pour activer les mises à jour.')}
            {updater?.status === 'error' && ''}
          </small>
        </div>
        <div className="vault-row-actions">
          {updater?.status === 'available' && (
            <button className="primary" onClick={() => window.ipc.send('updater-download', null)}>Télécharger</button>
          )}
          {updater?.status === 'ready' && (
            <button className="primary" onClick={() => window.ipc.send('updater-install', null)}>Installer et redémarrer</button>
          )}
          <button
            className="secondary"
            disabled={updater?.status === 'checking' || updater?.status === 'downloading'}
            onClick={() => window.ipc.send('updater-check', null)}
          >
            Vérifier
          </button>
          <button className="secondary" onClick={() => setShowUpdateConfig((prev) => !prev)}>
            {showUpdateConfig ? 'Masquer' : 'Configurer'}
          </button>
        </div>
      </div>

      {updater?.status === 'error' && updater.error && (
        <div className="setting"><p role="alert">{updater.error}</p></div>
      )}

      <label className="setting">
        <div>
          Vérifier automatiquement au démarrage
          <small>Contrôle le flux HTTPS au lancement et vérifie l’empreinte SHA-256 et la signature avant toute installation.</small>
        </div>
        <input
          type="checkbox"
          checked={updater?.autoUpdateEnabled ?? true}
          onChange={(e) => window.ipc.send('updater-config', { autoUpdateEnabled: e.target.checked })}
        />
      </label>

      {showUpdateConfig && (
        <form
          className="password-form distribution-export-form"
          onSubmit={(e) => {
            e.preventDefault()
            window.ipc.send('updater-config', {
              feedUrl: feedDraft,
              ...(pubKeyDraft.trim() ? { publicKey: pubKeyDraft } : {}),
            })
            setPubKeyDraft('')
            setShowUpdateConfig(false)
          }}
        >
          <label>URL du manifeste de mise à jour (HTTPS)
            <input
              type="url"
              placeholder="https://releases.exemple.fr/serenity/latest.json"
              value={feedDraft}
              onChange={(e) => setFeedDraft(e.target.value)}
            />
          </label>
          <label>Clé publique Ed25519 (PEM, {updater?.hasPublicKey ? 'déjà configurée' : 'facultatif si binaire signé Windows'})
            <textarea
              rows={3}
              className="updater-pubkey"
              placeholder="-----BEGIN PUBLIC KEY-----"
              value={pubKeyDraft}
              onChange={(e) => setPubKeyDraft(e.target.value)}
            />
          </label>
          <button type="submit" className="primary">Enregistrer la configuration</button>
        </form>
      )}
    </div>
  </>
}
