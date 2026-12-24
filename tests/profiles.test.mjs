import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  addOrUpdateProfile,
  defaultProfileName,
  ensureProfiles,
  removeProfile,
  renameProfile,
} from '../main/services/profiles.ts'
import {
  ensureVaultFile,
  listVaultUrls,
  savePasswordForUrl,
  verifiedKey,
  verifyOrInitializeMasterPassword,
} from '../main/services/vault.ts'

test('migrates legacy vaultPath and manages profile add, rename, dedupe, and removal', () => {
  assert.equal(defaultProfileName('C:\\Vaults\\serenity.sv'), 'Personnel')
  assert.equal(defaultProfileName('C:\\Vaults\\travail.sv'), 'Travail')
  assert.equal(defaultProfileName('/home/user/.pro.sv'), 'Pro')

  const migrated = ensureProfiles(undefined, undefined, 'C:\\Vaults\\serenity.sv')
  assert.equal(migrated.profiles.length, 1)
  assert.equal(migrated.profiles[0].name, 'Personnel')
  assert.equal(migrated.activeId, migrated.profiles[0].id)

  const added = addOrUpdateProfile(migrated.profiles, 'C:\\Vaults\\pro.sv', 'Travail')
  assert.equal(added.profiles.length, 2)
  assert.equal(added.profile.name, 'Travail')

  // Adding the same path updates instead of duplicating
  const deduped = addOrUpdateProfile(added.profiles, 'C:\\Vaults\\pro.sv', 'Entreprise')
  assert.equal(deduped.profiles.length, 2)
  assert.equal(deduped.profile.id, added.profile.id)
  assert.equal(deduped.profile.name, 'Entreprise')

  const renamed = renameProfile(deduped.profiles, migrated.profiles[0].id, 'Perso')
  assert.equal(renamed[0].name, 'Perso')
  assert.throws(() => renameProfile(renamed, migrated.profiles[0].id, '   '))
  assert.throws(() => renameProfile(renamed, 'missing', 'Nom'))

  // Removing active profile switches cleanly to remaining profile
  const afterRemove = removeProfile(renamed, added.profile.id, added.profile.id)
  assert.equal(afterRemove.profiles.length, 1)
  assert.equal(afterRemove.activeChanged, true)
  assert.equal(afterRemove.activeId, migrated.profiles[0].id)

  // Cannot remove last remaining profile
  assert.throws(() => removeProfile(afterRemove.profiles, afterRemove.activeId, afterRemove.profiles[0].id))
})

test('separate vault files keep independent master passwords and entries', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'serenity-multivault-'))
  t.after(() => rm(dir, { recursive: true, force: true }))

  const personalFile = join(dir, 'perso.sv')
  const workFile = join(dir, 'pro.sv')
  await ensureVaultFile(personalFile)
  await ensureVaultFile(workFile)
  await verifyOrInitializeMasterPassword('perso-master', personalFile)
  await verifyOrInitializeMasterPassword('pro-master', workFile)

  const persoKey = await verifiedKey('perso-master', personalFile)
  const proKey = await verifiedKey('pro-master', workFile)

  await savePasswordForUrl('https://mail.perso.example', 'perso-secret', persoKey, personalFile, 'moi')
  await savePasswordForUrl('https://sso.work.example', 'work-secret', proKey, workFile, 'pro@corp')

  const persoList = await listVaultUrls(persoKey, personalFile)
  const proList = await listVaultUrls(proKey, workFile)
  assert.equal(persoList.length, 1)
  assert.equal(persoList[0].url, 'https://mail.perso.example')
  assert.equal(proList.length, 1)
  assert.equal(proList[0].url, 'https://sso.work.example')

  await assert.rejects(verifiedKey('perso-master', workFile))
  await assert.rejects(verifiedKey('pro-master', personalFile))
})
