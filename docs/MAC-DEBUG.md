# macOS Troubleshooting & Debug Guide

## Why macOS blocks unsigned builds by default

On macOS Sequoia (15+) and newer, **every** `.dmg` downloaded through a web browser receives the `com.apple.quarantine` extended attribute. Because **Air Control** is free and open-source with **no paid Apple Developer ID certificate or notarization**, macOS Gatekeeper blocks browser-downloaded launches *before* the app runs any code:

> *“Air Control” Not Opened — Apple could not verify “Air Control” is free of malware that may harm your Mac or compromise your privacy.*

Additionally, on Apple Silicon (`arm64`), any unsigned or inconsistently sealed nested Mach-O binary (such as `libnut.node` or `permissions.node` inside `Contents/Resources/app.asar.unpacked`) can be killed by macOS at load time.

## Diagnosis & Verified Evidence

Checks run on Apple Silicon (`macOS 27.2.1`, `uname -m` = `arm64`):

1. **Nested Mach-O architectures (`file` / `lipo -info`):**
   - Audited all `17` Mach-O files in `dist/mac-arm64/Air Control.app`.
   - Framework binaries, helper apps, `.dylib` libraries, and the main executable are `arm64`.
   - `libnut.node` and `permissions.node` under `Contents/Resources/app.asar.unpacked` are universal `x86_64 arm64` fat binaries.
2. **Built-in `mac.identity: "-"` vs inside-out hook:**
   - Testing `electron-builder` with `mac.identity: "-"` skipped signing (`0 valid identities found` in keychain) and left `11` Mach-O binaries failing strict verification.
   - Using `mac.identity: null` with our inside-out `scripts/adhoc-sign.js` hook signed all `17` Mach-O files deepest-first, then nested `.framework` / `.app` bundles, then `Air Control.app` last, and passed both per-Mach-O `codesign --verify --strict` and `codesign --verify --deep --strict --verbose=2` (`valid on disk`, `satisfies its Designated Requirement`).
3. **DMG layout & launch smoke check:**
   - Verified `dist/Air-Control-mac-arm64.dmg` contains `Air Control.app` and an `Applications -> /Applications` symlink.
   - Verified the packaged binary runs cleanly when launched directly (`ELECTRON_ENABLE_LOGGING=1`, with `ELECTRON_RUN_AS_NODE` unset).

## Changes Implemented

- **`scripts/adhoc-sign.js`**: Replaced `--deep` signing with explicit inside-out Mach-O -> nested bundle -> `.app` ad-hoc signing (`--force --sign - --timestamp=none`), plus strict per-Mach-O and `--deep --strict` verification (`--verify` CLI mode).
- **`main.js`**: Explicitly resolves `@nut-tree-fork/nut-js` and `@nut-tree-fork/libnut` from `app.asar.unpacked` when packaged with a clear `dialog.showMessageBox` error if loading fails; awaits `systemPreferences.askForMediaAccess('camera')` before loading the renderer and triggers `systemPreferences.isTrustedAccessibilityClient(true)` with restart + remove/re-add guidance.
- **`.github/workflows/release.yml`**: Added CI Mach-O `arm64` + signature verification, DMG mount, `/Applications` copy, simulated quarantine + `xattr -cr`, 10s headless launch check, and `mac-smoke-log` artifact upload.
- **`install-mac.sh`**: Added one-line Terminal installer (`curl` downloads without browser quarantine, installs into `/Applications/Air Control.app`, clears quarantine, and opens the app).

## Collecting Diagnostics on Your Mac

If Air Control still fails to open or move the cursor on your Apple Silicon Mac, run these commands in **Terminal** and paste the output into a [GitHub Issue](https://github.com/FaysArukattil/air-control/issues/new/choose):

```bash
sw_vers
uname -m
codesign --verify --deep --strict --verbose=2 "/Applications/Air Control.app"
"/Applications/Air Control.app/Contents/MacOS/Air Control"
log show --last 2m --predicate 'process == "Air Control"' | tail -50
```

> **Note:** Make sure you launch from `/Applications/Air Control.app` (not directly from inside the mounted `.dmg`). If you replaced an older version of Air Control, remove it from **System Settings → Privacy & Security → Accessibility** (`-`) and add the new `/Applications/Air Control.app` (`+`), then restart.
