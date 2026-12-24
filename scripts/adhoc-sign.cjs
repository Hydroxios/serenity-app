// Apple Silicon refuses unsigned apps. Without an Apple certificate, apply an ad-hoc signature.
const { execFileSync } = require('node:child_process')
const path = require('node:path')

exports.default = async ({ electronPlatformName, appOutDir, packager }) => {
  if (electronPlatformName !== 'darwin') return
  const app = path.join(appOutDir, `${packager.appInfo.productFilename}.app`)
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'inherit' })
}
