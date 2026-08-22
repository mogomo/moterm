'use strict'

const { execFileSync } = require('node:child_process')
const { join } = require('node:path')

/**
 * No Developer ID certificate is available, so electron-builder leaves the app
 * unsigned. macOS then refuses to launch an unsigned arm64 bundle outright, so
 * we apply an ad-hoc signature here — enough to run locally and to hand to
 * someone who right-click → Opens it.
 *
 * When a real certificate exists, set `identity` in electron-builder.yml and
 * this step becomes a no-op (electron-builder signs before afterPack runs).
 */
module.exports = async function afterPack(context) {
  if (context.electronPlatformName !== 'darwin') return

  // A universal build is assembled from two per-arch staging directories. Those
  // must stay unsigned: @electron/universal requires identical non-binary files
  // across both, and a signature makes CodeResources differ. Sign the merged
  // app only.
  if (context.appOutDir.includes('-temp')) {
    console.log('  • skipping signature for universal staging build')
    return
  }

  const appPath = join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`)

  try {
    execFileSync('codesign', ['--verify', appPath], { stdio: 'ignore' })
    console.log('  • already signed, skipping ad-hoc signature')
    return
  } catch {
    // not signed yet — fall through
  }

  console.log('  • ad-hoc signing', appPath)
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', appPath], { stdio: 'inherit' })
  execFileSync('codesign', ['--verify', '--verbose=2', appPath], { stdio: 'inherit' })
}
