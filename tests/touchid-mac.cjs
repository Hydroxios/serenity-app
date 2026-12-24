// Run with Electron on macOS: the module must load, show its view, move, stop and answer without crashing.
const { app, BrowserWindow } = require('electron')
const { execFileSync } = require('node:child_process')
const path = require('node:path')
const fail = message => { console.error(message); app.exit(1) }
setTimeout(() => fail('timeout'), 30000)
app.whenReady().then(async () => {
  const touchid = require(path.resolve(process.argv[2]))
  const window = new BrowserWindow({ width: 500, height: 400, backgroundColor: '#101011' })
  await window.loadURL('data:text/html,<body style="background:%23101011">')
  console.log('available', touchid.available(), 'sizes', touchid.sizes())
  const wait = ms => new Promise(done => setTimeout(done, ms))
  for (let round = 0; round < 3; round++) {
    let code
    if (!touchid.start(window.getNativeWindowHandle(), 218, 168, 64, 64, value => { code = value })) return fail('not started')
    touchid.move(200, 150, 64, 64)
    await wait(400)
    if (round === 0 && process.argv[3]) try { execFileSync('screencapture', ['-x', process.argv[3]]) } catch {}
    touchid.stop()
    await wait(600)
    if (typeof code !== 'number' || code === 0) return fail('unexpected result ' + code)
    console.log('round', round, 'code', code)
  }
  if (touchid.start(Buffer.alloc(3), 0, 0, 1, 1, () => {})) return fail('bad handle accepted')
  window.destroy()
  await wait(200)
  console.log('ok')
  app.exit(0)
})
