import React, { useEffect, useMemo, useState } from 'react'

import type { EntryDraft } from '../hooks/useEntryModal'
import type { UrlMatchRule } from '../hooks/useVaultEntries'
import { defaults, generate } from './generator'
import { GeneratorOptions } from './GeneratorOptions'

type NewEntryModalProps = {
  folders: string[]
  open: boolean
  isSaving: boolean
  isLoading?: boolean
  error?: string | null
  mode?: 'add' | 'edit'
  initial?: EntryDraft
  onClose: () => void
  onSubmit: (payload: EntryDraft) => void
}

export default function NewEntryModal({
  folders,
  open,
  isSaving,
  isLoading,
  error,
  mode = 'add',
  initial,
  onClose,
  onSubmit,
}: NewEntryModalProps) {
  const [options, change] = useState(defaults)
  const [expanded, expand] = useState(false)
  const [problem, warn] = useState('')
  const [folder, setFolder] = useState('')
  const [tags, setTags] = useState('')
  const [favorite, setFavorite] = useState(false)
  const [url, setUrl] = useState('')
  const [extraUrls, setExtraUrls] = useState('')
  const [matchRule, setMatchRule] = useState<UrlMatchRule>('base-domain')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [notes, setNotes] = useState('')
  const [fields, setFields] = useState<{ id: string; label: string; value: string; hidden?: boolean }[]>([])

  useEffect(() => {
    expand(false)
    warn('')
    if (!open) { setPassword(''); setExtraUrls(''); setMatchRule('base-domain'); setNotes(''); setFields([]); return }
    if (open) {
      setFolder(initial?.folder ?? '')
      setTags(initial?.tags?.join(', ') ?? '')
      setFavorite(!!initial?.favorite)
      setUrl(initial?.url ?? '')
      setExtraUrls(initial?.urls?.join('\n') ?? '')
      setMatchRule(initial?.matchRule ?? 'base-domain')
      setUsername(initial?.username ?? '')
      setPassword(initial?.password ?? '')
      setNotes(initial?.notes ?? '')
      setFields(initial?.fields ?? [])
    }
  }, [open, initial])

  const canSave = useMemo(() => url.trim().length > 0 && password.trim().length > 0, [
    url,
    password,
  ])

  const handleGenerate = () => {
    try {
      setPassword(generate(options))
      warn('')
    } catch (e) { warn((e as Error).message) }
  }

  const handleSubmit = () => {
    if (!canSave || isSaving || isLoading) return
    const parsedExtraUrls = extraUrls
      .split(/[\r\n,]+/)
      .map((u) => u.trim())
      .filter(Boolean)
    onSubmit({
      folder,
      tags: tags.split(','),
      favorite,
      url: url.trim(),
      urls: parsedExtraUrls,
      matchRule,
      username: username.trim() || undefined,
      password,
      notes,
      fields,
    })
  }

  if (!open) return null

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center px-6">
      <div
        className="absolute inset-0 bg-black/70 backdrop-blur-sm"
        onClick={onClose}
      />
      <form onSubmit={event => { event.preventDefault(); handleSubmit() }} role="dialog" aria-modal="true" className="dialog-surface relative w-full max-w-lg border border-white/10 rounded-2xl bg-black/90 px-6 py-5 shadow-[0_30px_80px_-20px_rgba(0,0,0,0.9)]">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-lg font-light tracking-[0.3em] uppercase text-white">
              {mode === 'edit' ? 'Modifier l’identifiant' : 'Nouvel identifiant'}
            </h3>
            <p className="text-[11px] text-gray-500 tracking-[0.25em] uppercase mt-2">
              {mode === 'edit' ? 'Mettre à jour les accès de ce compte.' : 'Enregistrer un compte dans ce coffre.'}
            </p>
          </div>
          <button
            type="button"
            className="text-gray-500 hover:text-white transition-colors"
            onClick={onClose}
            aria-label="Fermer"
          >
            ✕
          </button>
        </div>

        <div className="mt-6 space-y-4">
          <div>
            <label className="text-[11px] uppercase tracking-[0.25em] text-gray-500">
              URL principale
            </label>
            <input
              autoFocus aria-label="Site web" value={url}
              onChange={(event) => setUrl(event.target.value)}
              placeholder="https://example.com"
              disabled={isLoading}
              className="mt-2 w-full rounded-xl border border-white/10 bg-black/60 px-4 py-3 text-sm text-white placeholder:text-gray-600 focus:border-white/40 focus:outline-none"
            />
          </div>
          <div className="organize">
            <label>Correspondance
              <select
                aria-label="Règle de correspondance"
                value={matchRule}
                disabled={isLoading}
                onChange={(event) => setMatchRule(event.target.value as UrlMatchRule)}
              >
                <option value="base-domain">Domaine et sous-domaines</option>
                <option value="host">Hôte exact uniquement</option>
                <option value="exact">URL exacte</option>
                <option value="never">Jamais (manuel)</option>
              </select>
            </label>
            <label>URLs supplémentaires
              <textarea
                rows={2}
                className="updater-pubkey"
                value={extraUrls}
                placeholder="https://auth.example.com&#10;https://app.example.com"
                disabled={isLoading}
                onChange={(event) => setExtraUrls(event.target.value)}
              />
            </label>
          </div>
          <div>
            <label className="text-[11px] uppercase tracking-[0.25em] text-gray-500">
              Nom d’utilisateur
            </label>
            <input
              aria-label="Nom d’utilisateur" value={username}
              onChange={(event) => setUsername(event.target.value)}
              placeholder="Facultatif"
              disabled={isLoading}
              className="mt-2 w-full rounded-xl border border-white/10 bg-black/60 px-4 py-3 text-sm text-white placeholder:text-gray-600 focus:border-white/40 focus:outline-none"
            />
          </div>
          <div>
            <label className="text-[11px] uppercase tracking-[0.25em] text-gray-500">
              Mot de passe
            </label>
            <div className="mt-2 flex gap-2">
              <input
                aria-label="Mot de passe" value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder={isLoading ? 'Chargement…' : '••••••••'}
                type="password"
                disabled={isLoading}
                className="flex-1 rounded-xl border border-white/10 bg-black/60 px-4 py-3 text-sm text-white placeholder:text-gray-600 focus:border-white/40 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => expand(!expanded)}
                aria-expanded={expanded}
                disabled={isLoading}
                className="px-4 py-3 text-[11px] uppercase tracking-[0.2em] border border-white/20 rounded-xl text-gray-300 hover:text-white hover:border-white/40 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
              >
                Générateur
              </button>
            </div>
          </div>
          {expanded && <div className="generator-box">
            <GeneratorOptions options={options} change={change} />
            {problem && <p role="alert">{problem}</p>}
            <button type="button" className="secondary" onClick={handleGenerate}>Générer et utiliser</button>
          </div>}
          <div className="organize">
            <label>Dossier<input list="folders" value={folder} placeholder="Sans dossier"
              onChange={event => setFolder(event.target.value)} /></label>
            <datalist id="folders">{folders.map(name => <option key={name} value={name} />)}</datalist>
            <label>Tags<input value={tags} placeholder="Travail, perso"
              onChange={event => setTags(event.target.value)} /></label>
          </div>
          <label className="rich-field">Notes (facultatif)
            <textarea rows={2} className="updater-pubkey" value={notes} placeholder="Codes de secours, remarques…"
              onChange={event => setNotes(event.target.value)} disabled={isLoading} />
          </label>
          <div className="custom-fields-box">
            <div className="custom-fields-head">
              <span>Champs personnalisés</span>
              <button
                type="button"
                className="secondary"
                disabled={isLoading}
                onClick={() => setFields((prev) => [...prev, { id: String(Date.now() + Math.random()), label: '', value: '', hidden: false }])}
              >+ Champ</button>
            </div>
            {fields.map((field, idx) => (
              <div className="custom-field-row" key={field.id}>
                <input
                  placeholder="Nom"
                  value={field.label}
                  onChange={(e) => setFields((p) => p.map((x, i) => i === idx ? { ...x, label: e.target.value } : x))}
                />
                <input
                  type={field.hidden ? 'password' : 'text'}
                  placeholder="Valeur"
                  value={field.value}
                  onChange={(e) => setFields((p) => p.map((x, i) => i === idx ? { ...x, value: e.target.value } : x))}
                />
                <label className="custom-field-hide">
                  <input
                    type="checkbox"
                    checked={Boolean(field.hidden)}
                    onChange={(e) => setFields((p) => p.map((x, i) => i === idx ? { ...x, hidden: e.target.checked } : x))}
                  />Masqué
                </label>
                <button type="button" className="tool" onClick={() => setFields((p) => p.filter((_, i) => i !== idx))}>×</button>
              </div>
            ))}
          </div>
          <label className="star-check"><input type="checkbox" checked={favorite}
            onChange={event => setFavorite(event.target.checked)} /> Ajouter aux favoris</label>
        </div>

        {error && (
          <div role="alert" className="mt-4 text-xs text-red-300 border border-red-400/30 bg-red-500/10 rounded-xl px-4 py-3">
            {error}
          </div>
        )}

        <div className="mt-6 flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-[11px] uppercase tracking-[0.2em] text-gray-500 hover:text-white transition-colors"
          >
            Annuler
          </button>
          <button
            type="submit"
            disabled={!canSave || isSaving || isLoading}
            className={`px-6 py-2 text-[11px] uppercase tracking-[0.3em] rounded-full border transition-all ${canSave && !isSaving && !isLoading
                ? 'border-white/40 text-white hover:border-white hover:bg-white/10'
                : 'border-white/10 text-gray-600 cursor-not-allowed'
              }`}
          >
            {isSaving ? 'Enregistrement…' : mode === 'edit' ? 'Mettre à jour' : 'Enregistrer'}
          </button>
        </div>
      </form>
    </div>
  )
}
