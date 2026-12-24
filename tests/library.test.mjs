import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  changeLibrary, changeMasterPassword, ensureVaultFile, verifyOrInitializeMasterPassword,
  savePasswordForUrl, updateEntryById, listVaultUrls, getEntriesForUrl, getEntryById,
  saveRemoteSnapshot, removePasswordEntry, removePasswordForUrl, verifiedKey,
} from '../main/services/vault.ts'
import { defaults, generate } from '../renderer/components/generator.ts'

const site = 'https://test.example'
async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'serenity-library-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const file = join(dir, 'test.sv')
  await ensureVaultFile(file)
  await verifyOrInitializeMasterPassword('test-master', file)
  const key = await verifiedKey('test-master', file)
  const id = await savePasswordForUrl(site, 'first-secret', key, file, 'camille')
  const list = () => listVaultUrls(key, file)
  const change = (action, versionId) => changeLibrary(id, action, key, versionId, file)
  return { file, key, id, list, change }
}

test('migration and rotation retain encrypted organization, without exposing history to the extension', async t => {
  const { file, key, id, list, change } = await fixture(t)
  const before = await readFile(file)
  assert.equal(JSON.parse(before).version, 1)
  await change('favorite')
  await assert.rejects(saveRemoteSnapshot(file, before, false), /Serenity 1.2/)
  assert.equal((await list())[0].history.length, 0)
  const url = 'https://new.example'
  await updateEntryById(id, { url, username: 'other', password: 'next-secret', folder: 'Projets', tags: [' alpha ', 'alpha', 'beta'] }, key, file)
  const [record] = await list()
  assert.equal(record.favorite, true)
  assert.deepEqual(record.tags, ['alpha', 'beta'])
  assert.equal(record.history.length, 1)
  assert.equal(record.history[0].url, site)
  assert.ok(!JSON.stringify(record).includes('secret'))
  assert.deepEqual(await getEntriesForUrl(url, key, file), [{ id, username: 'other', password: 'next-secret' }])
  const text = await readFile(file, 'utf8')
  assert.equal(JSON.parse(text).version, 2)
  for (const fragment of ['camille', 'Projets', 'alpha', 'first-secret', 'next-secret']) assert.ok(!text.includes(fragment))
  await change('restore-password', record.history[0].versionId)
  const restored = await getEntryById(id, key, file)
  assert.equal(restored.password, 'first-secret')
  assert.equal(restored.url, url)
  await change('restore-version', record.history[0].versionId)
  assert.equal((await getEntryById(id, key, file)).username, 'camille')
  assert.equal((await getEntryById(id, key, file)).url, site)
  await changeMasterPassword('test-master', 'new-test-master', file)
  assert.equal((await listVaultUrls('new-test-master', file))[0].folder, 'Projets')
})

test('deleted records stay out of lookups, restore by ID, and expire after 30 days', async t => {
  const { file, key, id, list, change } = await fixture(t)
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  await change('favorite')
  await removePasswordEntry(id, key, file)
  assert.equal(await getEntryById(id, key, file), null)
  assert.deepEqual(await getEntriesForUrl(site, key, file), [])
  assert.ok((await list())[0].deletedAt)
  t.mock.timers.tick(30 * 86400000 - 1)
  await change('restore')
  assert.equal((await list())[0].favorite, true)
  await removePasswordForUrl(site, key, file)
  t.mock.timers.tick(30 * 86400000)
  await assert.rejects(change('restore'))
  await verifyOrInitializeMasterPassword('test-master', file)
  assert.deepEqual(await list(), [])
})

test('purge removes just the selected record, concurrent changes are serialized', async t => {
  const { file, key, id, list, change } = await fixture(t)
  await Promise.all([change('favorite'), savePasswordForUrl(site, 'another', key, file)])
  assert.equal((await list()).length, 2)
  await removePasswordEntry(id, key, file)
  await change('purge')
  assert.equal((await list()).length, 1)
  await assert.rejects(change('restore'))
})

test('history is capped at 20 previous versions', async t => {
  const { file, key, id, list } = await fixture(t)
  for (let i = 0; i < 22; i++) await updateEntryById(id, {url:site, password:'secret-' + i}, key, file)
  assert.equal((await list())[0].history.length, 20)
})

test('generator honors lengths, exclusions, symbols and separators', () => {
  const chars = generate({ ...defaults, length: 64, exclude: '0OIl', special: false })
  assert.match(chars, /^[a-zA-Z0-9]{64}$/)
  assert.doesNotMatch(chars, /[0OIl]/)
  assert.match(generate(defaults), /[^a-zA-Z0-9]/)
  const phrase = generate({ ...defaults, phrase:true, separator:'.', exclude:'z' })
  assert.equal(phrase.split('.').length, 10)
  assert.ok(!phrase.includes('z'))
  assert.throws(() => generate({ ...defaults, length: 0 }))
  assert.throws(() => generate({ ...defaults, exclude:'!@#$%&*+-_=?' }))
})
