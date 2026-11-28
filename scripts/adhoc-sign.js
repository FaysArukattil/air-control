const { execFileSync } = require('node:child_process');
const path = require('node:path');

/**
 * Ad-hoc signs the macOS .app bundle on Apple Silicon and strictly verifies the signature.
 * Prevents "app is damaged" / launch failures on unsigned darwin-arm64 builds.
 */
module.exports = async function adhocSign(context) {
  if (context.electronPlatformName !== 'darwin') return;

  const appName = context.packager.appInfo.productFilename;
  const appPath = path.join(context.appOutDir, `${appName}.app`);

  console.log(`[adhoc-sign] Signing ${appPath}`);
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', appPath], { stdio: 'inherit' });

  console.log(`[adhoc-sign] Verifying ${appPath}`);
  execFileSync('codesign', ['--verify', '--deep', '--strict', '--verbose=2', appPath], { stdio: 'inherit' });
};
