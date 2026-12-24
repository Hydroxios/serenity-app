import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { pairingRegistry, deviceId, proof } from '../main/services/pairing.ts'
import { secureClipboard, clipboardDelay } from '../main/services/clipboard.ts'
import { audit } from '../main/services/audit.ts'

function setup() {
  let records = []
  return pairingRegistry(() => records, value => { records = value }, key => 'sealed-' + key, key => key.slice(7))
}
const challenge = 'a'.repeat(64)
const nonce = 'b'.repeat(32)
const sign = key => proof(key, 'client', challenge, nonce)
test('pairing code is single-use, challenge bound and revocable', () => {
  const registry = setup()
  const { code } = registry.create('Test')
  assert.equal(registry.authenticate(deviceId(code), challenge, nonce, '0'.repeat(64)), undefined)
  const result = registry.authenticate(deviceId(code), challenge, nonce, sign(code))
  const key = proof(code, 'device', challenge, nonce)
  assert.equal(result.proof, proof(code, 'server', challenge, nonce))
  assert.deepEqual(registry.list(), [{ id: deviceId(key), name: 'Test' }])
  assert.equal(registry.authenticate(deviceId(code), challenge, nonce, sign(code)), undefined)
  assert.equal(registry.authenticate(deviceId(key), 'c'.repeat(64), nonce, sign(key)), undefined)
  assert.ok(registry.authenticate(deviceId(key), challenge, nonce, sign(key)))
  registry.revoke(deviceId(key))
  assert.equal(registry.authenticate(deviceId(key), challenge, nonce, sign(key)), undefined)
})
test('cancelled and expired codes cannot register devices', () => {
  const registry = setup()
  const { code } = registry.create('Test')
  registry.cancel()
  assert.equal(registry.authenticate(deviceId(code), challenge, nonce, sign(code)), undefined)
  const next = registry.create('Test')
  next.expires = Date.now() - 1
  assert.equal(registry.authenticate(deviceId(next.code), challenge, nonce, sign(next.code)), undefined)
})
test('clipboard expiration respects subsequent copies', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let text = ''
  const board = secureClipboard({ readText: () => text, writeText: value => { text = value }, clear: () => { text = '' } })
  assert.equal(clipboardDelay(-1), 30)
  board.copy('first', 10)
  t.mock.timers.tick(5000)
  board.copy('second', 10)
  t.mock.timers.tick(5000)
  assert.equal(text, 'second')
  t.mock.timers.tick(5000)
  assert.equal(text, '')
  board.copy('secret', 10)
  text = 'copied elsewhere'
  board.clear()
  assert.equal(text, 'copied elsewhere')
})
const entries = { 'https://example.test': [{ id: 'a', password: 'small' }, { id: 'b', password: 'small' }] }
test('local report excludes secrets and does not send requests', async () => {
  const result = await audit(entries, false, new AbortController().signal, () => assert.fail())
  assert.ok(result.every(row => row.weak && row.reused && row.breached === null))
  assert.ok(!JSON.stringify(result).includes('small'))
})
test('online check deduplicates, sends only prefixes and ignores padding', async () => {
  const digest = createHash('sha1').update('small').digest('hex').toUpperCase()
  for (const count of [0, 3]) {
    const queries = []
    const result = await audit(entries, true, new AbortController().signal, async prefix => {
      queries.push(prefix)
      return digest.slice(5) + ':' + count
    })
    assert.deepEqual(queries, [digest.slice(0, 5)])
    assert.ok(result.every(row => row.breached === (count > 0)))
  }
})
