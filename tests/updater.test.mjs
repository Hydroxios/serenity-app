import test from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import http from 'node:http'
import { access, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  canonicalManifestMessage,
  checkForUpdate,
  compareVersions,
  downloadAndVerifyUpdate,
  validateUpdateUrl,
} from '../main/services/updater.ts'

test('compares semver versions including prereleases and enforces HTTPS', () => {
  assert.equal(compareVersions('1.4.0', '1.3.0'), 1)
  assert.equal(compareVersions('1.4.0', '1.4.0-beta.2'), 1)
  assert.equal(compareVersions('1.4.0-beta.2', '1.4.0-beta.1'), 1)
  assert.equal(compareVersions('v1.4.0-beta.1', '1.4.0-beta.1'), 0)
  assert.equal(compareVersions('1.3.9', '1.4.0-beta.1'), -1)

  assert.doesNotThrow(() => validateUpdateUrl('https://releases.example.com/latest.json'))
  assert.throws(() => validateUpdateUrl('http://releases.example.com/latest.json'), /HTTPS/)
  assert.throws(() => validateUpdateUrl('file:///C:/Windows/System32/calc.exe'), /HTTPS/)
})

test('detects, downloads, verifies SHA-256 + Ed25519 signature, and blocks tampered or unsigned binaries', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'serenity-updater-'))
  t.after(() => rm(dir, { recursive: true, force: true }))

  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519')
  const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' }).toString()

  const binary = Buffer.from('MZ-fake-serenity-installer-payload-1.5.0', 'utf8')
  const sha256 = crypto.createHash('sha256').update(binary).digest('hex')
  let serveTampered = false
  let manifestOverride = null

  const server = http.createServer((req, res) => {
    const base = `http://127.0.0.1:${server.address().port}`
    if (req.url === '/latest.json') {
      const manifest = manifestOverride ?? (() => {
        const baseManifest = {
          version: '1.5.0',
          url: `${base}/Serenity-1.5.0.exe`,
          sha256,
          size: binary.length,
          notes: 'Version stable 1.5.0',
        }
        const sig = crypto.sign(null, Buffer.from(canonicalManifestMessage(baseManifest), 'utf8'), privateKey)
        return { ...baseManifest, signature: sig.toString('base64') }
      })()
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(manifest))
      return
    }
    if (req.url === '/Serenity-1.5.0.exe') {
      const payload = serveTampered ? Buffer.from('MZ-TAMPERED-PAYLOAD-DO-NOT-TRUST', 'utf8') : binary
      res.writeHead(200, { 'Content-Length': String(payload.length) })
      res.end(payload)
      return
    }
    res.writeHead(404)
    res.end()
  })

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise((resolve) => server.close(resolve)))
  const base = `http://127.0.0.1:${server.address().port}`

  // 1. Valid signed update check + download
  const check = await checkForUpdate(`${base}/latest.json`, '1.4.0-beta.1', {
    publicKeyPem,
    allowLocalHttp: true,
  })
  assert.equal(check.updateAvailable, true)
  assert.equal(check.latestVersion, '1.5.0')
  assert.equal(check.signatureVerified, true)

  const progressEvents = []
  const verified = await downloadAndVerifyUpdate(check.manifest, dir, {
    publicKeyPem,
    allowLocalHttp: true,
    verifyAuthenticode: async () => 'NotSigned',
    onProgress: (p) => progressEvents.push(p),
  })
  assert.equal(verified.sha256, sha256)
  assert.equal(verified.signatureMethod, 'ed25519')
  assert.equal(progressEvents[progressEvents.length - 1], 100)
  await access(verified.filePath)

  // 2. Rejects tampered Authenticode signature even with valid Ed25519
  await assert.rejects(
    downloadAndVerifyUpdate(check.manifest, dir, {
      publicKeyPem,
      allowLocalHttp: true,
      verifyAuthenticode: async () => 'HashMismatch',
    }),
    /Signature système invalide/
  )

  // 3. Rejects unsigned binary when no Ed25519 key is configured
  await assert.rejects(
    downloadAndVerifyUpdate(check.manifest, dir, {
      allowLocalHttp: true,
      verifyAuthenticode: async () => 'NotSigned',
    }),
    /Signature non vérifiée/
  )

  // 4. Accepts Valid Authenticode when no Ed25519 key is configured
  const authOnly = await downloadAndVerifyUpdate(check.manifest, dir, {
    allowLocalHttp: true,
    verifyAuthenticode: async () => 'Valid',
  })
  assert.equal(authOnly.signatureMethod, 'authenticode')

  // 5. Rejects tampered download binary (SHA-256 mismatch) and deletes temp file
  serveTampered = true
  await assert.rejects(
    downloadAndVerifyUpdate({ ...check.manifest, size: undefined }, dir, {
      publicKeyPem,
      allowLocalHttp: true,
      verifyAuthenticode: async () => 'Valid',
    }),
    /SHA-256|Signature/
  )
  serveTampered = false

  // 6. Rejects manifest with forged Ed25519 signature
  manifestOverride = {
    version: '1.5.0',
    url: `${base}/Serenity-1.5.0.exe`,
    sha256,
    signature: Buffer.from('forged-signature').toString('base64'),
  }
  await assert.rejects(
    checkForUpdate(`${base}/latest.json`, '1.4.0-beta.1', {
      publicKeyPem,
      allowLocalHttp: true,
    }),
    /Signature Ed25519/
  )
})
