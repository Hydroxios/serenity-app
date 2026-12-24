import React from 'react'

type VaultPickerProps = {
  vaultPath: string
  vaultError: string | null
  isExiting: boolean
  onBrowse: () => void
  onContinue: () => void
}

export default function VaultPicker({
  vaultPath,
  vaultError,
  isExiting,
  onBrowse,
  onContinue,
}: VaultPickerProps) {
  return <>
    <p>Choisissez l’emplacement de votre fichier de coffre chiffré.</p>
    <div className="picker"><input readOnly title={vaultPath} aria-label="Fichier du coffre" value={vaultPath} placeholder="Aucun fichier sélectionné" />
      <button className="secondary" onClick={onBrowse}>Parcourir</button></div>
    {vaultError && <p role="alert">{vaultError}</p>}
    <button className="primary" disabled={!vaultPath || isExiting} onClick={onContinue}>Continuer</button>
  </>
}
