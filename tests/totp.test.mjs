import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  decodeBase32,
  extractOtpAuthMeta,
  formatTotpInput,
  generateTotp,
  parseTotp,
} from '../main/services/totp.ts'
import {
  addStandaloneTotp,
  changeMasterPassword,
  ensureVaultFile,
  getAllStandaloneTotpConfigs,
  getEntriesForUrl,
  getEntryById,
  getStandaloneTotpById,
  getTotpConfigForEntry,
  listStandaloneTotps,
  listVaultUrls,
  removeStandaloneTotp,
  savePasswordForUrl,
  updateEntryById,
  updateStandaloneTotp,
  verifiedKey,
  verifyOrInitializeMasterPassword,
} from '../main/services/vault.ts'

function encodeBase32(buf) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  let bits = 0
  let value = 0
  let out = ''
  for (const byte of buf) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) {
      bits -= 5
      out += alphabet[(value >>> bits) & 31]
    }
  }
  if (bits > 0) {
    out += alphabet[(value << (5 - bits)) & 31]
  }
  return out
}

test('matches RFC 6238 Appendix B test vectors for SHA1, SHA256, and SHA512', () => {
  const sha1Secret = encodeBase32(Buffer.from('12345678901234567890', 'ascii'))
  const sha256Secret = encodeBase32(Buffer.from('12345678901234567890123456789012', 'ascii'))
  const sha512Secret = encodeBase32(Buffer.from('1234567890123456789012345678901234567890123456789012345678901234', 'ascii'))

  const vectors = [
    [59, '94287082', '46119246', '90693936'],
    [1111111109, '07081804', '68084774', '25091201'],
    [1111111111, '14050471', '67062674', '99943326'],
    [1234567890, '89005924', '91819424', '93441116'],
    [2000000000, '69279037', '90698825', '38618901'],
    [20000000000, '65353130', '77737706', '47863826'],
  ]

  for (const [seconds, expectedSha1, expectedSha256, expectedSha512] of vectors) {
    const now = seconds * 1000
    assert.equal(generateTotp({ secret: sha1Secret, algorithm: 'SHA1', digits: 8, period: 30 }, now).code, expectedSha1)
    assert.equal(generateTotp({ secret: sha256Secret, algorithm: 'SHA256', digits: 8, period: 30 }, now).code, expectedSha256)
    assert.equal(generateTotp({ secret: sha512Secret, algorithm: 'SHA512', digits: 8, period: 30 }, now).code, expectedSha512)
  }
})

test('parses Base32 keys and otpauth://totp URIs, rejecting invalid or HOTP inputs', () => {
  const fromBase32 = parseTotp('  jbsw-y3dp ehpk 3pxp=== ')
  assert.deepEqual(fromBase32, {
    secret: 'JBSWY3DPEHPK3PXP',
    algorithm: 'SHA1',
    digits: 6,
    period: 30,
  })
  assert.equal(decodeBase32(fromBase32.secret).toString('hex'), '48656c6c6f21deadbeef')
  assert.equal(formatTotpInput(fromBase32), 'JBSWY3DPEHPK3PXP')

  const fromUri = parseTotp('otpauth://totp/GitHub:alice@example.com?secret=JBSWY3DPEHPK3PXP&issuer=GitHub&algorithm=SHA256&digits=8&period=60')
  assert.deepEqual(fromUri, {
    secret: 'JBSWY3DPEHPK3PXP',
    algorithm: 'SHA256',
    digits: 8,
    period: 60,
  })
  const formatted = formatTotpInput(fromUri)
  assert.match(formatted, /^otpauth:\/\/totp\//)
  assert.deepEqual(parseTotp(formatted), fromUri)

  assert.throws(() => parseTotp('otpauth://hotp/Test?secret=JBSWY3DPEHPK3PXP&counter=1'), /TOTP/)
  assert.throws(() => parseTotp('otpauth://totp/Test?issuer=NoSecret'), /secret/)
  assert.throws(() => parseTotp('NOT-VALID-0189'), /Base32/)
  assert.throws(() => parseTotp('JBSWY3DP'), /courte/)
  assert.throws(() => parseTotp('otpauth://totp/Test?secret=JBSWY3DPEHPK3PXP&algorithm=MD5'), /Algorithme/)
  assert.throws(() => parseTotp('otpauth://totp/Test?secret=JBSWY3DPEHPK3PXP&digits=4'), /chiffres/)
  assert.throws(() => parseTotp('otpauth://totp/Test?secret=JBSWY3DPEHPK3PXP&period=5'), /Période/)
})

test('computes remaining validity and rolls over cleanly on step boundaries', () => {
  const config = parseTotp('JBSWY3DPEHPK3PXP')
  const start = generateTotp(config, 30_000)
  assert.equal(start.remaining, 30)
  assert.equal(start.expiresAt, 60_000)
  const end = generateTotp(config, 59_500)
  assert.equal(end.code, start.code)
  assert.equal(end.remaining, 1)
  assert.equal(end.expiresAt, 60_000)
  const next = generateTotp(config, 60_000)
  assert.equal(next.remaining, 30)
  assert.equal(next.expiresAt, 90_000)
  assert.notEqual(next.code, start.code)
})

test('vault stores TOTP encrypted in v2 without exposing secrets in list or extension lookups', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'serenity-totp-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const file = join(dir, 'totp.sv')
  await ensureVaultFile(file)
  await verifyOrInitializeMasterPassword('master-pass', file)
  const key = await verifiedKey('master-pass', file)

  const totp = parseTotp('otpauth://totp/App:user?secret=JBSWY3DPEHPK3PXP&algorithm=SHA256&digits=6&period=30')
  const url = 'https://2fa.example'
  const id = await savePasswordForUrl(url, 's3cur3-passw0rd!', key, file, 'alice', {}, totp)

  // Raw file is v2 and never leaks secret in plaintext
  const raw = await readFile(file, 'utf8')
  assert.equal(JSON.parse(raw).version, 2)
  assert.ok(!raw.includes('JBSWY3DPEHPK3PXP'))

  // listVaultUrls exposes only hasTotp boolean, never secret
  const [listed] = await listVaultUrls(key, file)
  assert.equal(listed.hasTotp, true)
  assert.ok(!JSON.stringify(listed).includes('JBSWY3DPEHPK3PXP'))

  // getEntriesForUrl exposes hasTotp: true, never secret
  const [extEntry] = await getEntriesForUrl(url, key, file)
  assert.equal(extEntry.hasTotp, true)
  assert.ok(!JSON.stringify(extEntry).includes('JBSWY3DPEHPK3PXP'))

  // getTotpConfigForEntry retrieves config for code generation
  const loaded = await getTotpConfigForEntry(id, key, file)
  assert.equal(loaded.url, url)
  assert.deepEqual(loaded.totp, totp)
  assert.match(generateTotp(loaded.totp, 1234567890000).code, /^\d{6}$/)

  // Omitting totp in updateEntryById preserves existing TOTP
  await updateEntryById(id, { url, username: 'alice2', password: 'new-password!' }, key, file)
  assert.deepEqual((await getEntryById(id, key, file)).totp, totp)

  // Master password rotation preserves TOTP
  await changeMasterPassword('master-pass', 'rotated-pass', file)
  assert.deepEqual((await getTotpConfigForEntry(id, 'rotated-pass', file)).totp, totp)

  // Passing totp: null clears TOTP
  await updateEntryById(id, { url, username: 'alice2', password: 'new-password!', totp: null }, 'rotated-pass', file)
  assert.equal(await getTotpConfigForEntry(id, 'rotated-pass', file), null)
  assert.equal((await listVaultUrls('rotated-pass', file))[0].hasTotp, false)
})

test('standalone TOTP entries work without any password entry and stay encrypted', async (t) => {
  assert.deepEqual(
    extractOtpAuthMeta('otpauth://totp/GitHub:alice@example.com?secret=JBSWY3DPEHPK3PXP&issuer=GitHub'),
    { issuer: 'GitHub', account: 'alice@example.com' }
  )

  const dir = await mkdtemp(join(tmpdir(), 'serenity-standalone-totp-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const file = join(dir, 'standalone.sv')
  await ensureVaultFile(file)
  await verifyOrInitializeMasterPassword('master-pass', file)
  const key = await verifiedKey('master-pass', file)

  const totp = parseTotp('JBSWY3DPEHPK3PXP')
  const id = await addStandaloneTotp({ issuer: 'GitHub', account: 'alice', url: 'https://github.com', totp }, key, file)

  // Vault has 0 passwords, 1 standalone TOTP, encrypted v2
  assert.equal((await listVaultUrls(key, file)).length, 0)
  const raw = await readFile(file, 'utf8')
  assert.equal(JSON.parse(raw).version, 2)
  assert.ok(!raw.includes('JBSWY3DPEHPK3PXP'))

  // listStandaloneTotps never exposes secret
  const listed = await listStandaloneTotps(key, file)
  assert.equal(listed.length, 1)
  assert.equal(listed[0].issuer, 'GitHub')
  assert.ok(!JSON.stringify(listed).includes('JBSWY3DPEHPK3PXP'))

  // getAllStandaloneTotpConfigs & getStandaloneTotpById retrieve secret for code generation
  assert.equal((await getAllStandaloneTotpConfigs(key, file)).length, 1)
  assert.deepEqual((await getStandaloneTotpById(id, key, file)).totp, totp)

  // Update metadata without changing secret preserves existing secret
  await updateStandaloneTotp(id, { issuer: 'GitHub Pro', account: 'alice@corp' }, key, file)
  const updated = await getStandaloneTotpById(id, key, file)
  assert.equal(updated.issuer, 'GitHub Pro')
  assert.deepEqual(updated.totp, totp)

  // Remove deletes cleanly
  assert.equal(await removeStandaloneTotp(id, key, file), true)
  assert.equal((await listStandaloneTotps(key, file)).length, 0)
})
