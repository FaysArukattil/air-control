# Air Control Release & Packaging Progress

## 1. Goal
Package **Air Control** for one-click unsigned distribution via GitHub Actions:
- Windows x64 NSIS installer (`Air-Control-Setup.exe`)
- macOS Apple Silicon (arm64) DMG (`Air-Control-mac-arm64.dmg`) with ad-hoc code signing
- Professional open-source README, MIT license, issue templates, Buy Me a Chai funding/support, and release docs.

## 2. Placeholders still to replace
- `<GITHUB_USER>` — appears in: `package.json`, `README.md`, `LICENSE`
- `<REPO>` — appears in: `package.json`, `README.md`, `CONTRIBUTING.md`
- `<CHAI_URL>` — appears in: `README.md`, `.github/FUNDING.yml`, `renderer/index.html` / `renderer/app.js` (if in-app link added)

## 3. Task checklist

### Section 1: package.json & packaging paths
- [x] Configure `package.json` metadata, version `1.0.0`, license `MIT`, `dist:win` / `dist:mac` scripts, and `electron-builder` `build` config (`package.json`)
- [x] Add `scripts/adhoc-sign.js` for macOS ad-hoc signing + strict verification (`scripts/adhoc-sign.js`)
- [x] Audit & fix `main.js` / `preload.js` paths for packaged `app.asar` / `app.asar.unpacked` resolution (`main.js` `resolveStaticAsset`, `app.dock.setIcon` guard)
- [x] Verify `build/icon.png` (1024x1024), `build/icon.ico` (includes 256x256), `build/icon.icns` (valid)

### Section 2: GitHub Actions (`.github/workflows/release.yml`)
- [x] Create `test`, `build-windows`, `build-mac`, and `release` jobs with tag/version match check and `workflow_dispatch` support (`.github/workflows/release.yml`)

### Section 3: `README.md`
- [x] Audit codebase for runtime network requests (confirmed local-only at runtime; GCS download only in `scripts/fetch-model.mjs` during install)
- [x] Rewrite `README.md` following the 12-part structure (`README.md`)

### Section 4: Supporting files
- [x] Create `LICENSE` (MIT, Copyright 2026 `<GITHUB_USER>`)
- [x] Create `CONTRIBUTING.md`
- [x] Create `.github/ISSUE_TEMPLATE/bug_report.md` and `feature_request.md`
- [x] Create `.github/FUNDING.yml` (`custom: ["<CHAI_URL>"]`)
- [x] Create `docs/RELEASING.md`
- [x] Review/update `.gitignore` (`dist/`, `node_modules/`, `.DS_Store`, `*.log`; `models/hand_landmarker.task` kept committed)

### Section 5: Optional in-app support link
- [x] Add unobtrusive `☕ Buy me a chai` link in Settings opening `<CHAI_URL>` via `shell.openExternal` (`renderer/index.html`, `renderer/styles.css`, `renderer/app.js`)

### Section 6: Verification
- [x] Run `npm test` (`all passed`)
- [x] Validate `.github/workflows/release.yml` YAML (`YAML valid` via Ruby Psych)
- [x] Run local `--dir` electron-builder sanity check (`dist/mac-arm64/Air Control.app`) and verify ad-hoc signature (`codesign --verify --deep --strict` OK)

## 4. Decisions made
- **Model file (`models/hand_landmarker.task`)**: Keeping committed in git (already tracked at 7.5 MB; `scripts/fetch-model.mjs` skips cleanly if present and downloads if absent; ensures offline clones and deterministic CI builds without GCS flakiness).
- **Icons**: Verified `build/icon.png` (1024x1024), `build/icon.ico` (7 sizes including 256x256), and `build/icon.icns` (valid `icns` container, 1,333,426 bytes).

## 5. Findings / problems
- **Network audit**: `main.js`, `preload.js`, and `renderer/` make zero external network requests at runtime (`main.js` only runs a `127.0.0.1` loopback server; `handAnim.js` fetches `/renderer/assets/frames/manifest.json` from loopback). Only `scripts/fetch-model.mjs` fetches from `storage.googleapis.com` at `npm install` (`postinstall`) time.
- **Packaged paths**: `main.js` resolves `renderer/`, `models/`, and `node_modules/@mediapipe/tasks-vision` via `__dirname` (inside `app.asar`). Adding `app.asar.unpacked` lookup + unpacking `models/**`, `**/*.dll`, and `@nut-tree-fork/**` ensures native `.node`/`.dll` binaries and large assets load cleanly when packaged.
- **Local `--dir` macOS arm64 sanity build**: Passed (`dist/mac-arm64/Air Control.app`); `scripts/adhoc-sign.js` signed and verified `--deep --strict`, `libnut.node` and `permissions.node` were unpacked under `app.asar.unpacked`, and `Info.plist` kept Camera + Accessibility usage descriptions.

## 6. Files changed/added
- `docs/PROGRESS.md` (created, updated)
- `package.json` (updated metadata, version `1.0.0`, MIT license, `dist:win`/`dist:mac` scripts, `build` config)
- `scripts/adhoc-sign.js` (created)
- `main.js` (updated `resolveStaticAsset` for `app.asar.unpacked` and packaged dock icon guard)
- `.github/workflows/release.yml` (created)
- `LICENSE`, `CONTRIBUTING.md`, `.github/ISSUE_TEMPLATE/bug_report.md`, `.github/ISSUE_TEMPLATE/feature_request.md`, `.github/FUNDING.yml`, `docs/RELEASING.md` (created)
- `README.md` (rewritten)
- `renderer/index.html`, `renderer/styles.css`, `renderer/app.js` (added unobtrusive `☕ Buy me a chai` support footer in Live view)

## 7. Blocked / needs user
- Replace `<GITHUB_USER>`, `<REPO>`, and `<CHAI_URL>` placeholders before tagging `v1.0.0`.
- Add `docs/demo.gif` for the README Demo section.
- Make the GitHub repository public and test final `.exe` and `.dmg` installers on real Windows x64 and Apple Silicon hardware.

## 8. Next steps
- Replace `<GITHUB_USER>`, `<REPO>`, and `<CHAI_URL>` placeholders across `package.json`, `README.md`, `LICENSE`, `CONTRIBUTING.md`, `.github/FUNDING.yml`, and `renderer/app.js`.
- Push `main` and tag `v1.0.0` to trigger `.github/workflows/release.yml` on GitHub Actions.
- Test the generated `Air-Control-Setup.exe` and `Air-Control-mac-arm64.dmg` installers on real Windows x64 and Apple Silicon hardware, and record `docs/demo.gif`.

## 9. Last updated
- 2026-11-28 20:57 IST — Stage (f) complete; all checklist items finished and verified.

## Completion summary
All packaging, CI/CD release automation, open-source documentation, supporting GitHub files, and optional in-app support link tasks are complete and committed across stages (a)–(f). Local verification passed `npm test`, syntax checks, YAML parsing, and a macOS arm64 `--dir` build with strict ad-hoc signature verification; Windows NSIS building, `.dmg` packaging, and live installer execution remain to be verified on GitHub Actions and real target hardware.
