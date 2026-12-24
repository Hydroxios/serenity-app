import React from 'react'

type MasterPromptProps = {
  masterPassword: string
  masterConfirm: string
  masterError: string | null
  masterVerified: boolean
  masterLoading: boolean
  requireConfirm: boolean
  onPasswordChange: (value: string) => void
  onConfirmChange: (value: string) => void
  onSubmit: () => void
}

export default function MasterPrompt({
  masterPassword,
  masterConfirm,
  masterError,
  masterVerified,
  masterLoading,
  requireConfirm,
  onPasswordChange,
  onConfirmChange,
  onSubmit,
}: MasterPromptProps) {

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault()
    onSubmit()
  }

  return <form onSubmit={handleSubmit} className={masterError ? 'master-error-shake' : undefined}>
    <label>Mot de passe maître
      <input type="password" autoFocus autoComplete="off" value={masterPassword}
        onChange={event => onPasswordChange(event.target.value)} placeholder="Saisir le mot de passe" />
    </label>
    {requireConfirm && <label>Confirmation
      <input type="password" autoComplete="off" value={masterConfirm}
        onChange={event => onConfirmChange(event.target.value)} placeholder="Confirmer le mot de passe" />
    </label>}
    {masterError && <p role="alert">{masterError}</p>}
    <button className="primary" disabled={masterLoading || !masterPassword || (requireConfirm && !masterConfirm)}>
      {masterLoading ? 'Vérification…' : requireConfirm ? 'Initialiser le coffre' : 'Déverrouiller'}
    </button>
  </form>
}
