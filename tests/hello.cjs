// Run with Electron. No verification prompt or access to the user's vault.
const { app, safeStorage } = require('electron')
app.whenReady().then(async () => {
  try {
    console.log('Protected storage:', safeStorage.isEncryptionAvailable())
    const modulePath = process.argv.includes('--packaged')
      ? '../dist/win-unpacked/resources/app.asar/node_modules/@onekeyfe/electron-windows-hello'
      : '@onekeyfe/electron-windows-hello'
    console.log('Windows Hello:', await require(modulePath).checkAvailability())
  } catch (error) {
    console.log('Windows Hello unavailable:', error.message)
  } finally {
    app.quit()
  }
})
