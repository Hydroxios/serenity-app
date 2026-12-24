import React from 'react'
import type { Options } from './generator'

export function GeneratorOptions({ options, change }: { options: Options; change: (value: Options) => void }) {
  const { phrase, length, count, special, exclude, separator } = options
  return <div className="generator-options">
    <select aria-label="Mode de génération" value={phrase ? 'words' : 'chars'}
      onChange={e => change({ ...options, phrase: e.currentTarget.value === 'words' })}>
      <option value="chars">Mot de passe</option>
      <option value="words">Phrase de passe</option>
    </select>
    <label>{phrase ? 'Mots' : 'Longueur'}
      <input type="number" min={phrase ? 8 : 12} max={phrase ? 16 : 128} value={phrase ? count : length}
        onInput={e => change({ ...options, [phrase ? 'count' : 'length']: Number(e.currentTarget.value) })} />
    </label>
    {phrase ? <label>Séparateur
      <select value={separator} onChange={e => change({ ...options, separator: e.currentTarget.value })}>
        {['-', '.', '_', ' '].map(value => <option key={value} value={value}>{value === ' ' ? 'Espace' : value}</option>)}
      </select>
    </label> : <label><input type="checkbox" checked={special}
      onChange={e => change({ ...options, special: e.currentTarget.checked })} /> Symboles</label>}
    <label>Exclure<input type="text" value={exclude} placeholder="0OIl" autoComplete="off"
      onInput={e => change({ ...options, exclude: e.currentTarget.value })} /></label>
  </div>
}
