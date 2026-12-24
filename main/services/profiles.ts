import crypto from 'crypto'
import path from 'path'

export type VaultProfile = {
  id: string
  name: string
  path: string
}

export function normalizeProfilePath(filePath: string): string {
  const trimmed = filePath.trim()
  return process.platform === 'win32' ? trimmed.toLowerCase() : trimmed
}

export function defaultProfileName(filePath: string): string {
  // win32 parsing accepts both separators on every platform.
  const base = path.win32.basename(filePath).replace(/\.sv$/i, '').replace(/^\.+/, '').trim()
  if (!base || base.toLowerCase() === 'serenity') return 'Personnel'
  return base.charAt(0).toUpperCase() + base.slice(1)
}

export function ensureProfiles(
  rawProfiles: unknown,
  activeVaultId?: unknown,
  legacyVaultPath?: unknown
): { profiles: VaultProfile[]; activeId: string | null } {
  const seen = new Set<string>()
  const profiles: VaultProfile[] = []

  if (Array.isArray(rawProfiles)) {
    for (const item of rawProfiles) {
      if (!item || typeof item !== 'object') continue
      const candidate = item as Partial<VaultProfile>
      if (typeof candidate.path !== 'string' || !candidate.path.trim()) continue
      const key = normalizeProfilePath(candidate.path)
      if (seen.has(key)) continue
      seen.add(key)
      profiles.push({
        id: typeof candidate.id === 'string' && candidate.id.trim() ? candidate.id.trim() : crypto.randomUUID(),
        name: typeof candidate.name === 'string' && candidate.name.trim()
          ? candidate.name.trim()
          : defaultProfileName(candidate.path),
        path: candidate.path.trim(),
      })
    }
  }

  if (typeof legacyVaultPath === 'string' && legacyVaultPath.trim()) {
    const key = normalizeProfilePath(legacyVaultPath)
    if (!seen.has(key)) {
      seen.add(key)
      profiles.unshift({
        id: crypto.randomUUID(),
        name: defaultProfileName(legacyVaultPath),
        path: legacyVaultPath.trim(),
      })
    }
  }

  let activeId: string | null = null
  if (typeof activeVaultId === 'string' && profiles.some((p) => p.id === activeVaultId)) {
    activeId = activeVaultId
  } else if (typeof legacyVaultPath === 'string' && legacyVaultPath.trim()) {
    const key = normalizeProfilePath(legacyVaultPath)
    activeId = profiles.find((p) => normalizeProfilePath(p.path) === key)?.id ?? profiles[0]?.id ?? null
  } else {
    activeId = profiles[0]?.id ?? null
  }

  return { profiles, activeId }
}

export function addOrUpdateProfile(
  profiles: VaultProfile[],
  filePath: string,
  name?: string
): { profiles: VaultProfile[]; profile: VaultProfile } {
  const trimmedPath = filePath.trim()
  if (!trimmedPath) {
    throw new Error('Chemin du coffre requis.')
  }
  const key = normalizeProfilePath(trimmedPath)
  const existing = profiles.find((p) => normalizeProfilePath(p.path) === key)
  if (existing) {
    const nextName = typeof name === 'string' && name.trim() ? name.trim() : existing.name
    const updated: VaultProfile = { ...existing, path: trimmedPath, name: nextName }
    return {
      profiles: profiles.map((p) => (p.id === existing.id ? updated : p)),
      profile: updated,
    }
  }

  const profile: VaultProfile = {
    id: crypto.randomUUID(),
    name: typeof name === 'string' && name.trim() ? name.trim() : defaultProfileName(trimmedPath),
    path: trimmedPath,
  }
  return { profiles: [...profiles, profile], profile }
}

export function renameProfile(
  profiles: VaultProfile[],
  id: string,
  name: string
): VaultProfile[] {
  const trimmed = name.trim()
  if (!trimmed) {
    throw new Error('Le nom du coffre ne peut pas être vide.')
  }
  if (!profiles.some((p) => p.id === id)) {
    throw new Error('Coffre introuvable.')
  }
  return profiles.map((p) => (p.id === id ? { ...p, name: trimmed } : p))
}

export function removeProfile(
  profiles: VaultProfile[],
  activeId: string | null,
  id: string
): { profiles: VaultProfile[]; activeId: string | null; activeChanged: boolean } {
  if (!profiles.some((p) => p.id === id)) {
    throw new Error('Coffre introuvable.')
  }
  if (profiles.length <= 1) {
    throw new Error('Impossible de retirer le dernier coffre configuré.')
  }
  const next = profiles.filter((p) => p.id !== id)
  const activeChanged = activeId === id
  const nextActiveId = activeChanged ? (next[0]?.id ?? null) : activeId
  return { profiles: next, activeId: nextActiveId, activeChanged }
}
