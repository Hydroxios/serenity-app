import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { monitorLock, invalidateSession, sessionGeneration } from '../main/services/autoLock.ts'
import {
  verifiedKey, changeMasterPassword, ensureVaultFile, verifyOrInitializeMasterPassword, savePasswordForUrl, getEntriesForUrl,
} from '../main/services/vault.ts'

function setup() {
  const power = new EventEmitter()
  const state = { minutes: 5, idle: 0, active: true, locks: 0, power }
  power.getSystemIdleTime = () => state.idle
  state.check = monitorLock(power, () => state.minutes, () => state.active, () => {
    state.active = false
    state.locks++
    invalidateSession()
  })
  return state
}

test('idle timeout resets on activity and locks once at the threshold', () => {
  const s = setup()
  for (const idle of [299, 0, 1, 299]) {
    s.idle = idle
    s.check()
  }
  assert.equal(s.locks, 0)
  s.idle = 300
  s.check()
  s.check()
  assert.equal(s.locks, 1)
})

test('settings take effect immediately and invalid delays fall back to five minutes', () => {
  const s = setup()
  s.idle = 300
  s.minutes = 15
  s.check()
  assert.equal(s.locks, 0)
  s.minutes = -1
  s.check()
  assert.equal(s.locks, 1)
})

for (const event of ['suspend', 'lock-screen']) {
  test(event + ' invalidates pending work even with idle lock disabled', () => {
    const s = setup()
    s.minutes = 0
    s.idle = 3600
    s.check()
    assert.equal(s.locks, 0)
    const started = sessionGeneration()
    s.power.emit(event)
    assert.notEqual(started, sessionGeneration())
    assert.equal(s.locks, 1)
  })
}

test('temporary vault encrypts entries and rejects an incorrect master password', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'serenity-test-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const file = join(dir, 'test.sv')
  const url = 'https://example.test'
  await ensureVaultFile(file)
  await verifyOrInitializeMasterPassword('test-master', file)
  await savePasswordForUrl(url, 'test-secret', 'test-master', file, 'example')
  assert.equal((await readFile(file)).includes('test-secret'), false)
  await assert.rejects(getEntriesForUrl(url, 'wrong', file))
  const entries = await getEntriesForUrl(url, 'test-master', file)
  assert.equal(entries[0].password, 'test-secret')
  const key = await verifiedKey('test-master', file)
  assert.deepEqual(await getEntriesForUrl(url, key, file), entries)
  await changeMasterPassword('test-master', 'new-test-master', file)
  await assert.rejects(verifiedKey(key, file))
})
