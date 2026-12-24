import test from 'node:test'
import assert from 'node:assert/strict'
import net from 'node:net'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createSyncNode } from '../main/services/syncNode.ts'
import {
  ensureVaultFile, listVaultUrls, removePasswordEntry, removePasswordForUrl, saveRemoteSnapshot, savePasswordForUrl,
  verifiedKey, verifyOrInitializeMasterPassword, writeImportedVault, backupVault,
} from '../main/services/vault.ts'

const wait = ms => new Promise(done => setTimeout(done, ms))
async function until(check, label, ms = 6000) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await check()) return
    await wait(20)
  }
  assert.fail('timeout: ' + label)
}

async function freePort() {
  const probe = net.createServer()
  await new Promise(done => probe.listen(0, '0.0.0.0', done))
  const { port } = probe.address()
  await new Promise(done => probe.close(done))
  return port
}

async function device(t, name) {
  const port = await freePort()
  const dir = await mkdtemp(join(tmpdir(), 'serenity-sync-'))
  const box = { links: [], path: null, key: null, errors: [], applied: 0, dir, port, name, backups: join(dir, 'backups') }
  const node = createSyncNode({
    deviceId: name, deviceName: name, port, discoveryPort: null,
    readLinks: () => box.links, writeLinks: links => { box.links = links },
    seal: value => 'sealed:' + value, unseal: value => value.slice(7),
    activePath: () => box.path,
    readVault: path => readFile(path).catch(() => null),
    replaceVault: (path, data, expected) => saveRemoteSnapshot(path, data, { expected, backupDir: box.backups }),
    importVault: (title, data) => writeImportedVault(join(dir, 'imports'), title, data),
    vaultName: () => 'Perso',
    count: async () => box.key ? (await listVaultUrls(box.key, box.path)).length : null,
    onApplied: () => { box.applied++ }, onChange() {}, onError: message => box.errors.push(message),
  })
  await node.start()
  t.after(async () => { await node.stop(); await rm(dir, { recursive: true, force: true }) })
  return Object.assign(box, { node, bytes: () => readFile(box.path) })
}

async function vault(box, entries, password = 'jetable-' + box.name) {
  box.path = join(box.dir, 'local.sv')
  await ensureVaultFile(box.path)
  await verifyOrInitializeMasterPassword(password, box.path)
  box.key = await verifiedKey(password, box.path)
  for (let i = 0; i < entries; i++) await add(box, `https://site${i}.test`)
  box.password = password
}
const add = (box, url) => savePasswordForUrl(url, 'secret-' + url, box.key, box.path, 'camille')
const list = box => listVaultUrls(box.key, box.path)
const same = async (a, b) => (await a.bytes()).equals(await b.bytes())

async function pair(t, entries = 3) {
  const a = await device(t, 'pc')
  const b = await device(t, 'mac')
  await vault(a, entries)
  a.node.addPeer('mac', '127.0.0.1', b.port)
  b.node.addPeer('pc', '127.0.0.1', a.port, true)
  return { a, b }
}
async function linked(t, entries) {
  const { a, b } = await pair(t, entries)
  const result = await b.node.import(a.node.share())
  b.path = result.path
  b.key = await verifiedKey(a.password, b.path)
  await a.node.tick()
  await b.node.tick()
  await until(() => a.node.state().links[0]?.connected && b.node.state().links[0]?.connected, 'link')
  return { a, b, result }
}

test('network import creates a separate vault and never touches the open one', async t => {
  const { a, b } = await pair(t)
  await vault(b, 5)
  const own = b.path
  const before = await b.bytes()
  await writeFile(join(b.dir, 'keep'), '')
  const code = a.node.share()
  const result = await b.node.import(code.toLowerCase().replaceAll('-', ' '))
  assert.notEqual(result.path, own)
  assert.equal(result.count, 3)
  assert.equal(result.device, 'pc')
  assert.ok((await readFile(own)).equals(before))
  assert.ok((await readFile(result.path)).equals(await a.bytes()))
  // The unrelated vault stays open: nothing may flow into it.
  await a.node.tick(); await b.node.tick()
  await add(a, 'https://later.test')
  await a.node.refresh()
  await wait(300)
  assert.ok((await readFile(own)).equals(before))
  await assert.rejects(b.node.import(code, 300), /Code refusé|Aucun partage/)
  const again = await b.node.import(a.node.share())
  assert.notEqual(again.path, result.path)
})

test('wrong, expired and cancelled codes reveal nothing', async t => {
  const { a, b } = await pair(t)
  a.node.share()
  await assert.rejects(b.node.import('AAAA-BBBB-CCCC-DDDD', 300), /Code refusé/)
  await assert.rejects(b.node.import('court', 300), /16 caractères/)
  const code = a.node.share()
  a.node.cancelShare()
  await assert.rejects(b.node.import(code, 300), /Code refusé/)
  assert.equal(a.links.length + b.links.length, 0)
  await assert.rejects(readdir(join(b.dir, 'imports')))
})

test('additions, edits and removals propagate both ways, with backups', async t => {
  const { a, b } = await linked(t)
  await add(a, 'https://from-pc.test')
  await a.node.refresh()
  await until(() => same(a, b), 'pc to mac')
  await add(b, 'https://from-mac.test')
  await b.node.refresh()
  await until(() => same(a, b), 'mac to pc')
  const target = (await list(a)).find(entry => entry.url === 'https://site0.test')
  await removePasswordEntry(target.id, a.key, a.path)
  await a.node.refresh()
  await until(() => same(a, b), 'removal')
  assert.equal((await list(b)).filter(entry => !entry.deletedAt).length, 4)
  assert.equal((await readdir(a.backups)).length, 1)
  assert.equal((await readdir(b.backups)).length, 2)
  assert.deepEqual([...a.errors, ...b.errors], [])
})

test('rapid edits on one side are not mistaken for a conflict', async t => {
  const { a, b } = await linked(t)
  for (let i = 0; i < 8; i++) {
    await add(a, `https://burst${i}.test`)
    void a.node.refresh()
  }
  await a.node.refresh()
  await until(() => same(a, b), 'burst')
  assert.equal(a.node.state().prompt, null)
  assert.equal(b.node.state().prompt, null)
})

test('draining a vault bit by bit stops before the other copy is emptied', async t => {
  const { a, b } = await linked(t, 20)
  for (const entry of await list(b)) {
    await removePasswordForUrl(entry.url, b.key, b.path)
    const file = JSON.parse(await readFile(b.path, 'utf8'))
    assert.ok(file.data)
    // Purge the trash as well, so nothing remains in the file.
    const { changeLibrary } = await import('../main/services/vault.ts')
    await changeLibrary(entry.id, 'purge', b.key, undefined, b.path)
    await b.node.refresh()
    await wait(15)
  }
  await until(() => a.node.state().prompt?.reason === 'shrink', 'shrink prompt')
  await wait(200)
  assert.equal((await list(b)).length, 0)
  assert.ok((await list(a)).length >= 12, 'kept ' + (await list(a)).length)
  const copies = await readdir(a.backups)
  assert.ok(copies.length > 0)
  const first = JSON.parse(await readFile(join(a.backups, copies.sort()[0]), 'utf8'))
  assert.ok(first.data.ciphertext_b64.length > 2000)
  // Dismissing keeps the local copy; accepting applies it.
  a.node.dismiss(a.links[0].id)
  assert.equal(a.node.state().prompt, null)
  assert.equal(a.node.state().links[0].pending, true)
  a.node.accept(a.links[0].id)
  await until(() => same(a, b), 'accepted')
})

test('edits on both sides while offline wait for a choice', async t => {
  const { a, b } = await linked(t)
  await b.node.stop()
  await add(a, 'https://offline-pc.test')
  await add(b, 'https://offline-mac.test')
  const mine = await a.bytes()
  const theirs = await b.bytes()
  await b.node.start()
  b.node.addPeer('pc', '127.0.0.1', a.port)
  await until(() => !a.node.state().links[0].connected, 'closed')
  await a.node.tick(); await b.node.tick()
  await until(() => a.node.state().prompt?.reason === 'conflict' && b.node.state().prompt?.reason === 'conflict', 'conflict')
  assert.ok((await a.bytes()).equals(mine) && (await b.bytes()).equals(theirs))
  b.node.accept(b.links[0].id)
  await until(() => same(a, b), 'resolved')
  assert.ok((await a.bytes()).equals(mine))
  await until(() => !a.node.state().prompt && !b.node.state().prompt, 'cleared')
  await add(b, 'https://after.test')
  await b.node.refresh()
  await until(() => same(a, b), 'after conflict')
})

test('a different vault at the same path never replaces its counterpart silently', async t => {
  const { a, b } = await linked(t)
  const before = await b.bytes()
  const other = await device(t, 'autre')
  await vault(other, 9)
  await writeFile(a.path, await other.bytes())
  await a.node.refresh()
  await until(() => b.node.state().prompt?.reason === 'different', 'different')
  assert.ok((await b.bytes()).equals(before))
})

test('traffic never exposes the code, vault or password, and tampering is rejected', async t => {
  const { a, b } = await pair(t)
  const chunks = []
  let tamper = false
  const proxy = net.createServer(client => {
    const upstream = net.connect(a.port, '127.0.0.1')
    client.on('data', data => { chunks.push(data); upstream.write(data) })
    upstream.on('data', data => {
      chunks.push(data)
      if (tamper && data.length > 1000) data[data.length - 20] ^= 1
      client.write(data)
    })
    for (const socket of [client, upstream]) {
      socket.on('error', () => {})
      socket.on('close', () => { client.destroy(); upstream.destroy() })
    }
  })
  await new Promise(done => proxy.listen(0, '127.0.0.1', done))
  t.after(() => proxy.close())
  const c = await device(t, 'espion')
  c.node.addPeer('pc', '127.0.0.1', proxy.address().port, true)
  const code = a.node.share()
  await c.node.import(code)
  const wire = Buffer.concat(chunks).toString('latin1')
  assert.ok(wire.length > 1500)
  for (const secret of [code, code.replaceAll('-', ''), a.password, 'ciphertext_b64', (await a.bytes()).toString('base64').slice(40, 80), 'Perso']) {
    assert.ok(!wire.includes(secret), secret)
  }
  tamper = true
  await assert.rejects(c.node.import(a.node.share()), /interrompue/)
  assert.equal((await readdir(join(c.dir, 'imports'))).length, 1)
})

test('unlinking stops exchanges on both sides', async t => {
  const { a, b } = await linked(t)
  b.node.unlink(b.links[0].id)
  await until(() => a.links.length === 0, 'unlinked')
  const before = await b.bytes()
  await add(a, 'https://alone.test')
  await a.node.refresh()
  await wait(150)
  assert.ok((await b.bytes()).equals(before))
})

test('backup rotation keeps recent copies and one per day', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'serenity-backup-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const file = join(dir, 'x.sv')
  await backupVault(file, Buffer.from('a'), join(dir, 'b'))
  const [name] = await readdir(join(dir, 'b'))
  const prefix = name.match(/^x-[0-9a-f]{8}-/)[0]
  for (let day = 1; day <= 9; day++) for (let n = 0; n < 9; n++) await writeFile(join(dir, 'b', `${prefix}2025-01-0${day}T0${n}-00-00-000Z-aaaa.sv`), '')
  await backupVault(file, Buffer.from('b'), join(dir, 'b'))
  const kept = await readdir(join(dir, 'b'))
  for (let day = 1; day <= 9; day++) assert.ok(kept.some(item => item.startsWith(`${prefix}2025-01-0${day}T00`)))
  assert.ok(kept.includes(name))
  assert.ok(kept.length < 45)
})
