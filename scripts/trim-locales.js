const fs = require('node:fs');
const path = require('node:path');

/**
 * Electron-builder afterPack hook:
 * 1. Keeps only en-US.pak on Windows/Linux (macOS uses mac.electronLanguages).
 * 2. Strips opposite-platform native libnut bindings from app.asar.unpacked.
 */
module.exports = async function trimLocales(context) {
  const platform = context.electronPlatformName;

  if (platform === 'win32' || platform === 'linux') {
    const localesDir = path.join(context.appOutDir, 'locales');
    if (fs.existsSync(localesDir)) {
      let removed = 0;
      for (const file of fs.readdirSync(localesDir)) {
        if (file.endsWith('.pak') && file !== 'en-US.pak') {
          fs.rmSync(path.join(localesDir, file), { force: true });
          removed++;
        }
      }
      console.log(`[trim-locales] Removed ${removed} non-en-US locale .pak files`);
    }
  }

  const resourcesDir = platform === 'darwin'
    ? path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`, 'Contents', 'Resources')
    : path.join(context.appOutDir, 'resources');
  const nutForkDir = path.join(resourcesDir, 'app.asar.unpacked', 'node_modules', '@nut-tree-fork');

  if (fs.existsSync(nutForkDir)) {
    const unwanted = platform === 'darwin'
      ? ['libnut-win32', 'libnut-linux']
      : platform === 'win32'
        ? ['libnut-darwin', 'libnut-linux', 'node-mac-permissions']
        : ['libnut-darwin', 'libnut-win32', 'node-mac-permissions'];
    for (const pkg of unwanted) {
      const target = path.join(nutForkDir, pkg);
      if (fs.existsSync(target)) {
        fs.rmSync(target, { recursive: true, force: true });
        console.log(`[trim-locales] Pruned non-target native package: ${pkg}`);
      }
    }
  }
};
