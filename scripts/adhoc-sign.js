const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const MACHO_MAGICS = new Set([
  0xfeedface, // MH_MAGIC
  0xfeedfacf, // MH_MAGIC_64
  0xcefaedfe, // MH_CIGAM
  0xcffaedfe, // MH_CIGAM_64
  0xcafebabe, // FAT_MAGIC
  0xbebafeca, // FAT_CIGAM
]);

function isMachO(filePath) {
  let fd;
  try {
    fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(4);
    const bytesRead = fs.readSync(fd, buf, 0, 4, 0);
    if (bytesRead < 4) return false;
    const magicBE = buf.readUInt32BE(0);
    if (!MACHO_MAGICS.has(magicBE)) return false;
  } catch {
    return false;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
  try {
    const out = execFileSync('file', ['-b', filePath], { encoding: 'utf8' });
    return out.includes('Mach-O');
  } catch {
    return false;
  }
}

function collectBundleEntries(rootDir) {
  const machos = [];
  const nestedBundles = [];

  function walk(dir, isRoot) {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!isRoot && (entry.name.endsWith('.framework') || entry.name.endsWith('.app'))) {
          nestedBundles.push(fullPath);
        }
        walk(fullPath, false);
      } else if (entry.isFile() && isMachO(fullPath)) {
        machos.push(fullPath);
      }
    }
  }

  walk(rootDir, true);
  // Deepest paths first ensures strict inside-out ordering.
  const byDepthDesc = (a, b) => b.split(path.sep).length - a.split(path.sep).length || a.localeCompare(b);
  machos.sort(byDepthDesc);
  nestedBundles.sort(byDepthDesc);
  return { machos, nestedBundles };
}

function signTarget(targetPath) {
  execFileSync('codesign', ['--force', '--sign', '-', '--timestamp=none', targetPath], { stdio: 'inherit' });
}

function verifyBundle(appPath) {
  const { machos } = collectBundleEntries(appPath);
  const failures = [];
  console.log(`[adhoc-sign] Verifying ${machos.length} Mach-O binaries inside ${appPath}`);
  for (const macho of machos) {
    try {
      execFileSync('codesign', ['--verify', '--strict', macho], { stdio: 'pipe' });
    } catch (err) {
      failures.push({ path: macho, error: (err.stderr || err.message).toString().trim() });
    }
  }
  if (failures.length > 0) {
    for (const f of failures) {
      console.error(`[adhoc-sign] FAILED Mach-O verification: ${f.path}\n${f.error}`);
    }
    throw new Error(`Signature verification failed for ${failures.length} Mach-O binary(ies).`);
  }

  console.log(`[adhoc-sign] Verifying bundle with --deep --strict: ${appPath}`);
  execFileSync('codesign', ['--verify', '--deep', '--strict', '--verbose=2', appPath], { stdio: 'inherit' });
}

/**
 * Inside-out ad-hoc signs all nested Mach-O binaries (.node, .dylib, .so, helpers),
 * nested frameworks/helper apps, and the outer .app bundle without relying on --deep.
 */
async function adhocSign(context) {
  if (context.electronPlatformName !== 'darwin') return;

  const appName = context.packager.appInfo.productFilename;
  const appPath = path.join(context.appOutDir, `${appName}.app`);
  const mainExecutable = path.join(appPath, 'Contents', 'MacOS', appName);

  const { machos, nestedBundles } = collectBundleEntries(appPath);
  console.log(`[adhoc-sign] Inside-out signing ${machos.length} Mach-O files and ${nestedBundles.length} nested bundles in ${appPath}`);

  for (const macho of machos) {
    if (macho === mainExecutable) continue;
    signTarget(macho);
  }
  for (const bundle of nestedBundles) {
    signTarget(bundle);
  }
  signTarget(appPath);

  verifyBundle(appPath);
}

module.exports = adhocSign;
module.exports.verifyBundle = verifyBundle;
module.exports.collectBundleEntries = collectBundleEntries;

if (require.main === module) {
  const args = process.argv.slice(2);
  if (args[0] === '--verify' && args[1]) {
    verifyBundle(path.resolve(args[1]));
  } else {
    console.error('Usage: node scripts/adhoc-sign.js --verify <path-to-.app>');
    process.exit(1);
  }
}
