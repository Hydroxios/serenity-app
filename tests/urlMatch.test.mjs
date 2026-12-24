import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { getBaseDomain, matchesUrl, matchesEntryUrls } from '../main/services/urlMatch.ts'
import {
  ensureVaultFile,
  verifyOrInitializeMasterPassword,
  savePasswordForUrl,
  getEntriesForUrl,
  isEntryAuthorizedForUrl,
  updateEntryById,
  listVaultUrls,
  exportVaultEntries,
  importEntriesIntoVault,
} from '../main/services/vault.ts'

test('getBaseDomain handles standard domains and multi-part TLDs', () => {
  assert.equal(getBaseDomain('github.com'), 'github.com')
  assert.equal(getBaseDomain('gist.github.com'), 'github.com')
  assert.equal(getBaseDomain('a.b.c.github.com'), 'github.com')
  assert.equal(getBaseDomain('shop.bbc.co.uk'), 'bbc.co.uk')
  assert.equal(getBaseDomain('impots.gouv.fr'), 'impots.gouv.fr')
  assert.equal(getBaseDomain('cfspart.impots.gouv.fr'), 'impots.gouv.fr')
})

test('matchesUrl enforces base-domain, host, exact, never, and downgrade protection', () => {
  // base-domain (default)
  assert.equal(matchesUrl('https://github.com', 'https://gist.github.com', 'base-domain'), true)
  assert.equal(matchesUrl('https://login.example.co.uk', 'https://app.example.co.uk', 'base-domain'), true)
  assert.equal(matchesUrl('https://github.com', 'https://evil-github.com', 'base-domain'), false)
  assert.equal(matchesUrl('https://github.com', 'https://github.com.evil.com', 'base-domain'), false)

  // HTTPS -> HTTP downgrade on public domains MUST be rejected
  assert.equal(matchesUrl('https://bank.example.com', 'http://bank.example.com', 'base-domain'), false)
  assert.equal(matchesUrl('https://bank.example.com', 'http://bank.example.com', 'host'), false)
  // HTTP -> HTTPS upgrade is safe
  assert.equal(matchesUrl('http://example.com', 'https://example.com', 'base-domain'), true)

  // Localhost / IP port isolation
  assert.equal(matchesUrl('http://localhost:3000', 'http://localhost:3000/login', 'base-domain'), true)
  assert.equal(matchesUrl('http://localhost:3000', 'http://localhost:8080', 'base-domain'), false)
  assert.equal(matchesUrl('http://127.0.0.1:5000', 'http://127.0.0.1:5001', 'base-domain'), false)

  // host rule blocks sibling subdomains
  assert.equal(matchesUrl('https://admin.example.com', 'https://admin.example.com/panel', 'host'), true)
  assert.equal(matchesUrl('https://admin.example.com', 'https://app.example.com', 'host'), false)

  // exact rule requires identical origin + path
  assert.equal(matchesUrl('https://example.com/login', 'https://example.com/login/', 'exact'), true)
  assert.equal(matchesUrl('https://example.com/login', 'https://example.com/admin', 'exact'), false)

  // never disables automatic matching
  assert.equal(matchesUrl('https://example.com', 'https://example.com', 'never'), false)

  // multi-URL aggregation
  assert.equal(
    matchesEntryUrls('https://google.com', ['https://youtube.com'], 'https://studio.youtube.com', 'base-domain'),
    true
  )
})

test('vault multi-URL and subdomain matching end-to-end with authorization and backup restore', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'serenity-urlmatch-'))
  try {
    const file = path.join(dir, 'vault.sv')
    const key = 'master-1.6-test'
    await ensureVaultFile(file)
    await verifyOrInitializeMasterPassword(key, file)

    const id1 = await savePasswordForUrl(
      'https://accounts.google.com',
      'pw-google',
      key,
      file,
      'alice@gmail.com',
      { urls: ['https://youtube.com', 'https://mail.google.com'], matchRule: 'base-domain' }
    )
    const idHost = await savePasswordForUrl(
      'https://admin.corp.example',
      'pw-admin',
      key,
      file,
      'root',
      { matchRule: 'host' }
    )
    const idNever = await savePasswordForUrl(
      'https://secret.example',
      'pw-never',
      key,
      file,
      'manual',
      { matchRule: 'never' }
    )

    // Subdomain & secondary URL match
    const ytEntries = await getEntriesForUrl('https://studio.youtube.com', key, file)
    assert.equal(ytEntries.length, 1)
    assert.equal(ytEntries[0].id, id1)
    assert.equal(await isEntryAuthorizedForUrl(id1, 'https://studio.youtube.com', key, file), true)
    assert.equal(await isEntryAuthorizedForUrl(id1, 'https://evil-youtube.com', key, file), false)

    // Host rule rejects sibling subdomain
    assert.equal((await getEntriesForUrl('https://app.corp.example', key, file)).length, 0)
    assert.equal((await getEntriesForUrl('https://admin.corp.example', key, file)).length, 1)
    assert.equal(await isEntryAuthorizedForUrl(idHost, 'https://app.corp.example', key, file), false)

    // Never rule never matches automatically
    assert.equal((await getEntriesForUrl('https://secret.example', key, file)).length, 0)
    assert.equal(await isEntryAuthorizedForUrl(idNever, 'https://secret.example', key, file), false)

    // Updating extra URLs persists cleanly
    await updateEntryById(
      id1,
      { url: 'https://accounts.google.com', urls: ['https://drive.google.com'], matchRule: 'base-domain', username: 'alice@gmail.com', password: 'pw-google-2' },
      key,
      file
    )
    assert.equal((await getEntriesForUrl('https://youtube.com', key, file)).length, 0)
    assert.equal((await getEntriesForUrl('https://drive.google.com', key, file)).length, 1)

    const listed = await listVaultUrls(key, file)
    const item = listed.find((e) => e.id === id1)
    assert.deepEqual(item?.urls, ['https://drive.google.com'])

    // Export & import into a fresh vault preserves urls and matchRule
    const exported = await exportVaultEntries(key, file)
    const file2 = path.join(dir, 'restored.sv')
    await ensureVaultFile(file2)
    await verifyOrInitializeMasterPassword(key, file2)
    await importEntriesIntoVault(exported, key, file2)
    const restoredHost = await getEntriesForUrl('https://app.corp.example', key, file2)
    assert.equal(restoredHost.length, 0)
    const restoredDrive = await getEntriesForUrl('https://drive.google.com', key, file2)
    assert.equal(restoredDrive.length, 1)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
