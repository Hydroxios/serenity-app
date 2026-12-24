import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  createEncryptedBackup,
  decryptEncryptedBackup,
  isEncryptedBackupContent,
  parseImportFile,
} from '../main/services/portability.ts'
import { parseTotp } from '../main/services/totp.ts'
import {
  ensureVaultFile,
  exportVaultEntries,
  getEntryById,
  importEntriesIntoVault,
  listVaultUrls,
  savePasswordForUrl,
  verifiedKey,
  verifyOrInitializeMasterPassword,
} from '../main/services/vault.ts'

test('imports Bitwarden JSON and CSV with folders, favorites, and TOTP', () => {
  const bwJson = JSON.stringify({
    folders: [{ id: 'f1', name: 'Travail' }],
    items: [
      {
        type: 1,
        name: 'GitHub',
        folderId: 'f1',
        favorite: true,
        login: {
          uris: [{ uri: 'https://github.com' }],
          username: 'dev@corp.example',
          password: 'bw-secret-password',
          totp: 'JBSWY3DPEHPK3PXP',
        },
      },
      { type: 2, name: 'Secure Note' },
    ],
  })
  const fromJson = parseImportFile(bwJson, 'auto')
  assert.equal(fromJson.detected, 'bitwarden')
  assert.equal(fromJson.entries.length, 1)
  assert.deepEqual(fromJson.entries[0], {
    url: 'https://github.com',
    username: 'dev@corp.example',
    password: 'bw-secret-password',
    folder: 'Travail',
    favorite: true,
    totpRaw: 'JBSWY3DPEHPK3PXP',
  })

  assert.throws(() => parseImportFile(JSON.stringify({ encrypted: true, items: [] })), /non chiffré/)

  const bwCsv = [
    'folder,favorite,type,name,notes,fields,reprompt,login_uri,login_username,login_password,login_totp',
    'Perso,1,login,Mail,"note, avec ""guillemets""",,,https://mail.example,alice@example.com,"p@ss,word",JBSWY3DPEHPK3PXP',
    ',0,note,Note,secret,,,,,,',
  ].join('\r\n')
  const fromCsv = parseImportFile(bwCsv, 'auto')
  assert.equal(fromCsv.detected, 'bitwarden')
  assert.equal(fromCsv.entries.length, 1)
  assert.equal(fromCsv.entries[0].password, 'p@ss,word')
  assert.equal(fromCsv.entries[0].favorite, true)
  assert.equal(fromCsv.entries[0].folder, 'Perso')
})

test('imports Chrome/Edge CSV, Firefox CSV, KeePass CSV, and KeePass XML', () => {
  const chromeCsv = '\uFEFFname,url,username,password,note\nGitLab,gitlab.com,camille,chrome-pass,hi\n'
  const chrome = parseImportFile(chromeCsv, 'auto')
  assert.equal(chrome.detected, 'chrome')
  assert.equal(chrome.entries[0].url, 'https://gitlab.com')
  assert.equal(chrome.entries[0].password, 'chrome-pass')

  const ffCsv = [
    'url,username,password,httpRealm,formActionOrigin,guid,timeCreated,timeLastUsed,timePasswordChanged',
    'chrome://FirefoxAccounts,skip,skip,,,,,,',
    'https://bank.example,bob,ff-secret,,,,,,',
  ].join('\n')
  const ff = parseImportFile(ffCsv, 'auto')
  assert.equal(ff.detected, 'firefox')
  assert.equal(ff.entries.length, 1)
  assert.equal(ff.entries[0].url, 'https://bank.example')

  const kpCsv = [
    'Group,Title,Username,Password,URL,Notes,TOTP',
    'Root/Travail,Portal,jdoe,kp-pass,https://portal.example,,otpauth://totp/Portal:jdoe?secret=JBSWY3DPEHPK3PXP',
    'Root/Recycle Bin,Deleted,old,old-pass,https://old.example,,',
  ].join('\n')
  const kp = parseImportFile(kpCsv, 'auto')
  assert.equal(kp.detected, 'keepass')
  assert.equal(kp.entries.length, 1)
  assert.equal(kp.entries[0].folder, 'Travail')
  assert.match(kp.entries[0].totpRaw, /^otpauth:\/\//)

  const kpXml = `<?xml version="1.0" encoding="utf-8"?>
<KeePassFile><Root><Group><Name>Root</Name>
  <Group><Name>Finance</Name>
    <Entry>
      <Tags>banque;prioritaire</Tags>
      <String><Key>Title</Key><Value>Banque &amp; Co</Value></String>
      <String><Key>URL</Key><Value>https://banque.example</Value></String>
      <String><Key>UserName</Key><Value>alice</Value></String>
      <String><Key>Password</Key><Value>xml-secret&lt;1&gt;</Value></String>
      <String><Key>otp</Key><Value>otpauth://totp/Banque?secret=JBSWY3DPEHPK3PXP</Value></String>
      <History><Entry><String><Key>Password</Key><Value>old-history-pass</Value></String></Entry></History>
    </Entry>
  </Group>
  <Group><Name>Recycle Bin</Name>
    <Entry><String><Key>URL</Key><Value>https://trash.example</Value></String><String><Key>Password</Key><Value>nope</Value></String></Entry>
  </Group>
</Group></Root></KeePassFile>`
  const xml = parseImportFile(kpXml, 'auto')
  assert.equal(xml.detected, 'keepass')
  assert.equal(xml.entries.length, 1)
  assert.equal(xml.entries[0].folder, 'Finance')
  assert.equal(xml.entries[0].password, 'xml-secret<1>')
  assert.deepEqual(xml.entries[0].tags, ['banque', 'prioritaire'])
})

test('exports encrypted Serenity backup and restores into a fresh vault with deduplication', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'serenity-portability-'))
  t.after(() => rm(dir, { recursive: true, force: true }))

  const srcVault = join(dir, 'src.sv')
  await ensureVaultFile(srcVault)
  await verifyOrInitializeMasterPassword('src-master', srcVault)
  const srcKey = await verifiedKey('src-master', srcVault)

  const totp = parseTotp('JBSWY3DPEHPK3PXP')
  await savePasswordForUrl('https://cloud.example', 'super-secret-1', srcKey, srcVault, 'alice', {
    folder: 'Pro',
    tags: ['cloud', 'admin'],
    favorite: true,
  }, totp)

  const exported = await exportVaultEntries(srcKey, srcVault)
  const encrypted = createEncryptedBackup(exported, 'backup-passphrase-2026')
  assert.equal(isEncryptedBackupContent(encrypted), true)
  assert.ok(!encrypted.includes('super-secret-1'))
  assert.ok(!encrypted.includes('JBSWY3DPEHPK3PXP'))

  // Wrong passphrase & tampered ciphertext must fail
  assert.throws(() => decryptEncryptedBackup(encrypted, 'wrong-passphrase'), /incorrect|altéré/)
  const tampered = JSON.parse(encrypted)
  tampered.data.ciphertext_b64 = tampered.data.ciphertext_b64.slice(0, -2) + 'AA'
  assert.throws(() => decryptEncryptedBackup(JSON.stringify(tampered), 'backup-passphrase-2026'), /incorrect|altéré/)

  // Restore into brand-new vault
  const dstVault = join(dir, 'dst.sv')
  await ensureVaultFile(dstVault)
  await verifyOrInitializeMasterPassword('dst-master', dstVault)
  const dstKey = await verifiedKey('dst-master', dstVault)

  const parsed = parseImportFile(encrypted, 'auto', 'backup-passphrase-2026')
  assert.equal(parsed.detected, 'serenity')
  const firstImport = await importEntriesIntoVault(parsed.entries, dstKey, dstVault)
  assert.equal(firstImport.imported, 1)
  assert.equal(firstImport.skipped, 0)

  const [listed] = await listVaultUrls(dstKey, dstVault)
  assert.equal(listed.folder, 'Pro')
  assert.equal(listed.favorite, true)
  assert.equal(listed.hasTotp, true)
  assert.deepEqual(listed.tags, ['cloud', 'admin'])
  assert.deepEqual((await getEntryById(listed.id, dstKey, dstVault)).totp, totp)

  // Re-importing the exact same backup skips duplicates cleanly
  const secondImport = await importEntriesIntoVault(parsed.entries, dstKey, dstVault)
  assert.equal(secondImport.imported, 0)
  assert.equal(secondImport.skipped, 1)
})
