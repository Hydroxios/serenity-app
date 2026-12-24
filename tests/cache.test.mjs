import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {
  clearVaultCryptoCache,
  ensureVaultFile,
  getVaultCryptoCacheSize,
  listVaultUrls,
  savePasswordForUrl,
  verifyOrInitializeMasterPassword,
} from '../main/services/vault.ts'
import {
  clearFavicons,
  favicon,
  purgeFaviconDiskCache,
  setFaviconCacheDir,
} from '../main/services/favicon.ts'

test('vault scrypt key cache accelerates repeated reads, resists wrong passwords, and clears on lock', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'serenity-kdfcache-'))
  try {
    clearVaultCryptoCache()
    assert.equal(getVaultCryptoCacheSize(), 0)

    const file = path.join(dir, 'vault.sv')
    const key = 'master-cache-1.8'
    await ensureVaultFile(file)
    await verifyOrInitializeMasterPassword(key, file)
    assert.equal(getVaultCryptoCacheSize(), 1)

    await savePasswordForUrl('https://github.com', 'secret-1', key, file, 'kiki')
    const list = await listVaultUrls(key, file)
    assert.equal(list.length, 1)

    // Wrong password must fail and NOT evict or corrupt the valid cached key
    await assert.rejects(() => listVaultUrls('wrong-password', file))
    assert.equal(getVaultCryptoCacheSize(), 1)
    assert.equal((await listVaultUrls(key, file)).length, 1)

    // Locking clears and zeroes the cache
    clearVaultCryptoCache()
    assert.equal(getVaultCryptoCacheSize(), 0)
  } finally {
    clearVaultCryptoCache()
    await rm(dir, { recursive: true, force: true })
  }
})

test('favicon persistent disk cache serves icons across RAM clears and purges cleanly', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'serenity-favcache-'))
  const originalFetch = globalThis.fetch
  let networkCalls = 0
  const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d])
  try {
    setFaviconCacheDir(dir)
    clearFavicons()
    globalThis.fetch = async () => {
      networkCalls++
      return new Response(pngBytes, {
        status: 200,
        headers: { 'content-type': 'image/png' },
      })
    }

    const first = await favicon('https://cache-demo.example/login')
    assert.ok(first?.startsWith('data:image/png;base64,'))
    assert.equal(networkCalls, 1)

    // Wait briefly for async disk write
    await new Promise((r) => setTimeout(r, 40))
    const files = await readdir(dir)
    assert.equal(files.length, 1)
    assert.ok(!files[0].includes('cache-demo'))

    // Clear RAM cache (simulating lock/re-unlock) -> must hit disk cache with ZERO network calls
    clearFavicons()
    const second = await favicon('https://cache-demo.example/settings')
    assert.equal(second, first)
    assert.equal(networkCalls, 1)

    // Purging disk cache removes stored files
    await purgeFaviconDiskCache()
    await assert.rejects(() => readdir(dir))
  } finally {
    globalThis.fetch = originalFetch
    setFaviconCacheDir(null)
    clearFavicons()
    await rm(dir, { recursive: true, force: true })
  }
})
