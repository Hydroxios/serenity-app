import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  addAttachment,
  addIdentity,
  addPaymentCard,
  addSecureNote,
  addStandaloneTotp,
  detectCardBrand,
  ensureVaultFile,
  exportVaultEntries,
  exportVaultExtras,
  generateRecoveryKey,
  getAttachmentById,
  getEntryById,
  getIdentityById,
  getPaymentCardById,
  getSecureNoteById,
  getVaultStatus,
  importEntriesIntoVault,
  importVaultExtras,
  listAttachments,
  listIdentities,
  listPaymentCards,
  listSecureNotes,
  listStandaloneTotps,
  listVaultUrls,
  recoverVaultWithKey,
  removeAttachment,
  removeIdentity,
  removePaymentCard,
  removeSecureNote,
  revokeRecoveryKey,
  savePasswordForUrl,
  updateEntryById,
  updateIdentity,
  updatePaymentCard,
  updateSecureNote,
  verifiedKey,
  verifyOrInitializeMasterPassword,
} from '../main/services/vault.ts'
import { parseTotp } from '../main/services/totp.ts'
import { createEncryptedBackup, decryptEncryptedBackupBundle } from '../main/services/portability.ts'

async function makeVault(t, master = 'initial-master-2026') {
  const dir = await mkdtemp(join(tmpdir(), 'serenity-15-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const file = join(dir, 'vault.sv')
  await ensureVaultFile(file)
  await verifyOrInitializeMasterPassword(master, file)
  const key = await verifiedKey(master, file)
  return { dir, file, key, master }
}

test('stores custom fields, notes, cards, identities, and attachments encrypted without leaking secrets in list APIs', async (t) => {
  const { file, key } = await makeVault(t)

  // Password entry with notes + custom fields
  const entryId = await savePasswordForUrl('https://api.example', 'pw-1', key, file, 'dev', {
    notes: 'recovery-code-xyz',
    fields: [{ id: 'f1', label: 'API Key', value: 'sk-live-secret-999', hidden: true }],
  })
  const [listedEntry] = await listVaultUrls(key, file)
  assert.equal(listedEntry.hasNotes, true)
  assert.equal(listedEntry.fieldCount, 1)
  assert.ok(!JSON.stringify(listedEntry).includes('recovery-code-xyz'))
  assert.ok(!JSON.stringify(listedEntry).includes('sk-live-secret-999'))
  const fullEntry = await getEntryById(entryId, key, file)
  assert.equal(fullEntry.notes, 'recovery-code-xyz')
  assert.equal(fullEntry.fields[0].value, 'sk-live-secret-999')
  await updateEntryById(entryId, { url: 'https://api.example', username: 'dev', password: 'pw-2' }, key, file)
  assert.equal((await getEntryById(entryId, key, file)).notes, 'recovery-code-xyz')

  // Secure Notes
  const noteId = await addSecureNote({
    title: 'Codes secours',
    content: 'BACKUP-CODE-7788',
    folder: 'Secours',
    tags: ['urgent'],
    fields: [{ id: 'nf1', label: 'PIN', value: '8421', hidden: true }],
  }, key, file)
  const [noteSummary] = await listSecureNotes(key, file)
  assert.equal(noteSummary.title, 'Codes secours')
  assert.equal(noteSummary.fieldCount, 1)
  assert.ok(!JSON.stringify(noteSummary).includes('BACKUP-CODE-7788'))
  assert.ok(!JSON.stringify(noteSummary).includes('8421'))
  assert.equal((await getSecureNoteById(noteId, key, file)).content, 'BACKUP-CODE-7788')
  await updateSecureNote(noteId, { title: 'Codes secours v2', content: 'NEW-CODE-9900' }, key, file)
  assert.equal((await getSecureNoteById(noteId, key, file)).title, 'Codes secours v2')

  // Payment Cards
  assert.equal(detectCardBrand('4111111111111111'), 'Visa')
  assert.equal(detectCardBrand('5500000000000004'), 'Mastercard')
  assert.equal(detectCardBrand('378282246310005'), 'Amex')
  const cardId = await addPaymentCard({
    label: 'Visa Perso',
    holder: 'Alice Martin',
    number: '4111 1111 1111 4242',
    expMonth: '09',
    expYear: '2029',
    cvv: '731',
  }, key, file)
  const [cardSummary] = await listPaymentCards(key, file)
  assert.equal(cardSummary.last4, '4242')
  assert.equal(cardSummary.brand, 'Visa')
  assert.ok(!JSON.stringify(cardSummary).includes('4111111111114242'))
  assert.ok(!JSON.stringify(cardSummary).includes('731'))
  assert.equal((await getPaymentCardById(cardId, key, file)).cvv, '731')
  await updatePaymentCard(cardId, { label: 'Visa Pro', number: '4111111111114242', cvv: '888' }, key, file)
  assert.equal((await getPaymentCardById(cardId, key, file)).label, 'Visa Pro')

  // Identities
  const identityId = await addIdentity({
    label: 'Perso',
    firstName: 'Alice',
    lastName: 'Martin',
    email: 'alice@example.com',
    idNumber: 'CNI-987654321',
  }, key, file)
  const [idSummary] = await listIdentities(key, file)
  assert.equal(idSummary.hasIdNumber, true)
  assert.ok(!JSON.stringify(idSummary).includes('CNI-987654321'))
  assert.equal((await getIdentityById(identityId, key, file)).idNumber, 'CNI-987654321')
  await updateIdentity(identityId, { label: 'Pro', company: 'Serenity Labs', idNumber: 'CNI-987654321' }, key, file)
  assert.equal((await getIdentityById(identityId, key, file)).company, 'Serenity Labs')

  // Encrypted Attachments + 2 MB limit
  const sshBuf = Buffer.from('-----BEGIN OPENSSH PRIVATE KEY-----\nTOPSECRETKEY\n-----END OPENSSH PRIVATE KEY-----', 'utf8')
  const attId = await addAttachment({ name: 'id_ed25519', mimeType: 'text/plain', buffer: sshBuf }, key, file)
  const [attSummary] = await listAttachments(key, file)
  assert.equal(attSummary.name, 'id_ed25519')
  assert.equal(attSummary.size, sshBuf.length)
  assert.ok(!JSON.stringify(attSummary).includes('TOPSECRETKEY'))
  assert.equal(Buffer.from((await getAttachmentById(attId, key, file)).data_b64, 'base64').toString('utf8'), sshBuf.toString('utf8'))
  await assert.rejects(
    addAttachment({ name: 'huge.bin', buffer: Buffer.alloc(2 * 1024 * 1024 + 1) }, key, file),
    /2 Mo/
  )

  // Raw file on disk never exposes any secret in plaintext
  const raw = await readFile(file, 'utf8')
  for (const secret of ['sk-live-secret-999', 'NEW-CODE-9900', '4111111111114242', 'CNI-987654321', 'TOPSECRETKEY']) {
    assert.ok(!raw.includes(secret), `Vault file should not leak ${secret}`)
  }

  // Cleanup / remove checks
  assert.equal(await removeSecureNote(noteId, key, file), true)
  assert.equal(await removePaymentCard(cardId, key, file), true)
  assert.equal(await removeIdentity(identityId, key, file), true)
  assert.equal(await removeAttachment(attId, key, file), true)
})

test('recovery key resets forgotten master password while keeping all encrypted data and is single-use', async (t) => {
  const { file, key, master } = await makeVault(t)
  await savePasswordForUrl('https://github.com', 'gh-pass', key, file, 'octocat')
  await addStandaloneTotp({ issuer: 'GitHub', account: 'octocat', totp: parseTotp('JBSWY3DPEHPK3PXP') }, key, file)
  await addSecureNote({ title: 'Secret', content: 'keep-me-safe' }, key, file)

  assert.equal((await getVaultStatus(file)).hasRecovery, false)
  const recoveryKey = await generateRecoveryKey(master, file)
  assert.match(recoveryKey, /^[0-9A-F]{4}(?:-[0-9A-F]{4}){7}$/)
  assert.equal((await getVaultStatus(file)).hasRecovery, true)

  // Wrong recovery key fails
  await assert.rejects(
    recoverVaultWithKey('0000-0000-0000-0000-0000-0000-0000-0000', 'brand-new-master', file),
    /invalide/
  )

  // Valid recovery key resets master password and clears recovery_key_wrap
  await recoverVaultWithKey(recoveryKey, 'brand-new-master', file)
  assert.equal((await getVaultStatus(file)).hasRecovery, false)
  await assert.rejects(verifiedKey(master, file))

  const newKey = await verifiedKey('brand-new-master', file)
  assert.equal((await listVaultUrls(newKey, file)).length, 1)
  assert.equal((await listStandaloneTotps(newKey, file)).length, 1)
  assert.equal((await listSecureNotes(newKey, file))[0].title, 'Secret')

  // Regenerate and revoke recovery key
  await generateRecoveryKey('brand-new-master', file)
  assert.equal((await getVaultStatus(file)).hasRecovery, true)
  await revokeRecoveryKey('brand-new-master', file)
  assert.equal((await getVaultStatus(file)).hasRecovery, false)
})

test('encrypted .sbk backup bundle preserves passwords, standalone TOTPs, notes, cards, identities, and attachments', async (t) => {
  const src = await makeVault(t, 'src-master-1')
  const dst = await makeVault(t, 'dst-master-2')

  await savePasswordForUrl('https://site.example', 'p1', src.key, src.file, 'user1')
  await addStandaloneTotp({ issuer: 'Discord', totp: parseTotp('JBSWY3DPEHPK3PXP') }, src.key, src.file)
  await addSecureNote({ title: 'Note 1', content: 'hello' }, src.key, src.file)
  await addPaymentCard({ label: 'Card 1', number: '4111111111111111', cvv: '123' }, src.key, src.file)
  await addIdentity({ label: 'Id 1', email: 'a@b.c' }, src.key, src.file)
  await addAttachment({ name: 'cert.pem', buffer: Buffer.from('CERT-DATA') }, src.key, src.file)

  const entries = await exportVaultEntries(src.key, src.file)
  const extras = await exportVaultExtras(src.key, src.file)
  const sbk = createEncryptedBackup(entries, 'backup-key-1234', extras)
  const decoded = decryptEncryptedBackupBundle(sbk, 'backup-key-1234')

  await importEntriesIntoVault(decoded.entries, dst.key, dst.file)
  const restoredExtras = await importVaultExtras(decoded.extras, dst.key, dst.file)
  assert.equal(restoredExtras, 5)
  assert.equal((await listStandaloneTotps(dst.key, dst.file)).length, 1)
  assert.equal((await listSecureNotes(dst.key, dst.file)).length, 1)
  assert.equal((await listPaymentCards(dst.key, dst.file)).length, 1)
  assert.equal((await listIdentities(dst.key, dst.file)).length, 1)
  assert.equal((await listAttachments(dst.key, dst.file)).length, 1)
})
