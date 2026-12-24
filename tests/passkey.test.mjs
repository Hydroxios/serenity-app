import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import {
  isValidRpIdForOrigin,
  createPasskeyCredential,
  signPasskeyAssertion,
  verifyPasskeyAssertion,
} from '../main/services/passkey.ts'
import {
  ensureVaultFile,
  verifyOrInitializeMasterPassword,
  addPasskeyRecord,
  listPasskeys,
  findPasskeysForRp,
  recordPasskeyUse,
  removePasskey,
  exportVaultExtras,
  importVaultExtras,
} from '../main/services/vault.ts'
import {
  createEncryptedBackup,
  decryptEncryptedBackupBundle,
} from '../main/services/portability.ts'

test('isValidRpIdForOrigin validates W3C WebAuthn origin/RP rules strictly', () => {
  assert.equal(isValidRpIdForOrigin('github.com', 'https://github.com'), true)
  assert.equal(isValidRpIdForOrigin('github.com', 'https://gist.github.com'), true)
  assert.equal(isValidRpIdForOrigin('localhost', 'http://localhost:3000'), true)
  assert.equal(isValidRpIdForOrigin('127.0.0.1', 'http://127.0.0.1:8080'), true)

  // Rejects public suffixes, HTTP public origins, and cross-domain RPs
  assert.equal(isValidRpIdForOrigin('com', 'https://github.com'), false)
  assert.equal(isValidRpIdForOrigin('co.uk', 'https://bbc.co.uk'), false)
  assert.equal(isValidRpIdForOrigin('github.com', 'http://github.com'), false)
  assert.equal(isValidRpIdForOrigin('github.com', 'https://evil-github.com'), false)
  assert.equal(isValidRpIdForOrigin('google.com', 'https://github.com'), false)
})

test('createPasskeyCredential + signPasskeyAssertion produce cryptographically valid ES256 WebAuthn proofs', () => {
  const challenge1 = crypto.randomBytes(32).toString('base64url')
  const userId = crypto.randomBytes(16).toString('base64url')

  const { record, credential } = createPasskeyCredential({
    origin: 'https://login.example.com',
    rpId: 'example.com',
    rpName: 'Example Corp',
    challenge_b64: challenge1,
    userId_b64: userId,
    userName: 'alice@example.com',
    userDisplayName: 'Alice',
  })

  assert.equal(record.rpId, 'example.com')
  assert.equal(record.signCount, 0)
  assert.equal(credential.type, 'public-key')
  assert.equal(credential.response.publicKeyAlgorithm, -7)

  const decodedClientData = JSON.parse(Buffer.from(credential.response.clientDataJSON, 'base64url').toString('utf8'))
  assert.equal(decodedClientData.type, 'webauthn.create')
  assert.equal(decodedClientData.challenge, challenge1)
  assert.equal(decodedClientData.origin, 'https://login.example.com')

  // Sign an assertion and cryptographically verify with the stored public key
  const challenge2 = crypto.randomBytes(32).toString('base64url')
  const { nextSignCount, assertion } = signPasskeyAssertion(record, {
    origin: 'https://app.example.com',
    rpId: 'example.com',
    challenge_b64: challenge2,
  })
  assert.equal(nextSignCount, 1)
  assert.equal(verifyPasskeyAssertion(record.publicKeyPem, assertion), true)

  // Tampering with clientDataJSON invalidates signature
  const tampered = {
    ...assertion,
    response: {
      ...assertion.response,
      clientDataJSON: Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge: 'tampered', origin: 'https://evil.test' })).toString('base64url'),
    },
  }
  assert.equal(verifyPasskeyAssertion(record.publicKeyPem, tampered), false)

  // Refuses signing for mismatched origin
  assert.throws(() => signPasskeyAssertion(record, {
    origin: 'https://evil.com',
    rpId: 'example.com',
    challenge_b64: challenge2,
  }))
})

test('passkeys are encrypted at rest, never leak private keys in listPasskeys, and survive .sbk backup/restore', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'serenity-passkey-'))
  try {
    const file = path.join(dir, 'vault.sv')
    const key = 'master-passkey-test'
    await ensureVaultFile(file)
    await verifyOrInitializeMasterPassword(key, file)

    const { record } = createPasskeyCredential({
      origin: 'https://github.com',
      rpId: 'github.com',
      rpName: 'GitHub',
      challenge_b64: crypto.randomBytes(32).toString('base64url'),
      userId_b64: crypto.randomBytes(16).toString('base64url'),
      userName: 'kiki',
    })

    await addPasskeyRecord(record, key, file)

    // Verify private key and username are NOT stored in plaintext on disk
    const rawDisk = await readFile(file, 'utf8')
    assert.ok(!rawDisk.includes('BEGIN PRIVATE KEY'))
    assert.ok(!rawDisk.includes(record.id))
    assert.ok(!rawDisk.includes('github.com'))

    // listPasskeys must NEVER expose privateKeyPem
    const listed = await listPasskeys(key, file)
    assert.equal(listed.length, 1)
    assert.equal(listed[0].rpId, 'github.com')
    assert.equal(listed[0].userName, 'kiki')
    assert.equal('privateKeyPem' in listed[0], false)

    // findPasskeysForRp & recordPasskeyUse
    const found = await findPasskeysForRp('github.com', [record.id], key, file)
    assert.equal(found.length, 1)
    await recordPasskeyUse(record.id, 1, key, file)
    const afterUse = await listPasskeys(key, file)
    assert.equal(afterUse[0].signCount, 1)
    assert.ok(typeof afterUse[0].lastUsedAt === 'number')

    // Encrypted .sbk backup & restore into fresh vault
    const extras = await exportVaultExtras(key, file)
    const sbk = createEncryptedBackup([], 'backup-secret-123', extras)
    const bundle = decryptEncryptedBackupBundle(sbk, 'backup-secret-123')
    const file2 = path.join(dir, 'restored.sv')
    await ensureVaultFile(file2)
    await verifyOrInitializeMasterPassword(key, file2)
    const importedCount = await importVaultExtras(bundle.extras, key, file2)
    assert.equal(importedCount, 1)
    const restored = await findPasskeysForRp('github.com', undefined, key, file2)
    assert.equal(restored.length, 1)
    assert.equal(restored[0].id, record.id)

    // Verify restored private key still signs validly
    const { assertion } = signPasskeyAssertion(restored[0], {
      origin: 'https://github.com',
      rpId: 'github.com',
      challenge_b64: crypto.randomBytes(32).toString('base64url'),
    })
    assert.equal(verifyPasskeyAssertion(restored[0].publicKeyPem, assertion), true)

    // Remove passkey
    assert.equal(await removePasskey(record.id, key, file), true)
    assert.equal((await listPasskeys(key, file)).length, 0)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
