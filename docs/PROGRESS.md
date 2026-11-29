# Air Control Release & Packaging Progress

## 1. Goal
Package **Air Control** for one-click unsigned distribution via GitHub Actions:
- Windows x64 NSIS installer (`Air-Control-Setup.exe`)
- macOS Apple Silicon (arm64) DMG (`Air-Control-mac-arm64.dmg`) with ad-hoc code signing
- Professional open-source README, MIT license, issue templates, Buy Me a Chai funding/support, and release docs.

## 2. Placeholders still to replace
- None — all placeholders replaced (`FaysArukattil`, `air-control`, `https://www.buymeachai.in/faysarukattil`).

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
- [x] Create `LICENSE` (MIT, Copyright 2026 `FaysArukattil`)
- [x] Create `CONTRIBUTING.md`
- [x] Create `.github/ISSUE_TEMPLATE/bug_report.md` and `feature_request.md`
- [x] Create `.github/FUNDING.yml` (`custom: ["https://www.buymeachai.in/faysarukattil"]`)
- [x] Create `docs/RELEASING.md`
- [x] Review/update `.gitignore` (`dist/`, `node_modules/`, `.DS_Store`, `*.log`; `models/hand_landmarker.task` kept committed)

### Section 5: Optional in-app support link
- [x] Add unobtrusive `☕ Buy me a chai` link in Settings opening `https://www.buymeachai.in/faysarukattil` via `shell.openExternal` (`renderer/index.html`, `renderer/styles.css`, `renderer/app.js`)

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
- Add `docs/demo.gif` for the README Demo section (optional before first release).
- Make the GitHub repository public and test final `.exe` and `.dmg` installers on real Windows x64 and Apple Silicon hardware.

## 8. Next steps
- Push `main` and tag `v1.0.0` to trigger `.github/workflows/release.yml` on GitHub Actions.
- Test the generated `Air-Control-Setup.exe` and `Air-Control-mac-arm64.dmg` installers on real Windows x64 and Apple Silicon hardware, and record `docs/demo.gif`.

- `macos-14` retired on Nov 2, 2026; updated `.github/workflows/release.yml` `build-mac` runner to `macos-15`.

## 9. Last updated
- 2026-11-28 21:25 IST — Updated `build-mac` runner from retired `macos-14` to `macos-15`.

## Completion summary
All packaging, CI/CD release automation, open-source documentation, supporting GitHub files, and optional in-app support link tasks are complete and committed across stages (a)–(f). Local verification passed `npm test`, syntax checks, YAML parsing, and a macOS arm64 `--dir` build with strict ad-hoc signature verification; Windows NSIS building, `.dmg` packaging, and live installer execution remain to be verified on GitHub Actions and real target hardware.

---

# Phase 2: Mac install fix, one-line installers, README restructure

## Phase 2 Checklist
- [x] Step 1: Diagnose nested Mach-O signing/arch & fix inside-out ad-hoc signing (`scripts/adhoc-sign.js`)
- [x] Step 2: Audit & harden `main.js` native load error handling, macOS permissions flow, and Info.plist / launch diagnostics
- [x] Step 3: Add CI Mach-O, DMG mount, quarantine clear, and headless launch verification in `.github/workflows/release.yml`
- [x] Step 4: Create & syntax-check `install-mac.sh` and `install-windows.ps1`
- [x] Step 5: Audit dependency licenses & create `THIRD_PARTY_NOTICES.md`
- [x] Step 6: Verify zero runtime network calls & rewrite `README.md` with full Phase 2 structure
- [x] Step 7: Create `docs/MAC-DEBUG.md` and finalize documentation

## Phase 2 Findings & Notes
- **Stage 1 (Signing & Arch Diagnosis)**:
  - Host checked: `macOS 27.2.1`, `arm64`.
  - Audited all **17** Mach-O binaries inside `dist/mac-arm64/Air Control.app`: all frameworks, helpers, libraries, and main executable are `arm64`; `libnut.node` and `permissions.node` in `app.asar.unpacked` are universal `x86_64 arm64` fat binaries.
  - Tested `mac.identity: "-"` in `electron-builder`: failed (`0 valid identities found` in keychain) and left 11 nested Mach-O binaries failing strict verification. Kept `mac.identity: null` with custom `afterSign` hook.
  - Rewrote `scripts/adhoc-sign.js` to perform explicit **inside-out** signing (`--force --sign - --timestamp=none`) from deepest Mach-O binaries (`*.node`, `*.dylib`, `*.so`, helper executables) -> nested `.framework` / `.app` bundles -> outer `Air Control.app`, followed by per-Mach-O `--strict` + bundle `--deep --strict --verbose=2` verification.
  - Verified `npm run dist:mac` produces `dist/Air-Control-mac-arm64.dmg` containing `Air Control.app` and `Applications -> /Applications` symlink; verified packaged binary stays running cleanly (`ELECTRON_ENABLE_LOGGING=1`, with `ELECTRON_RUN_AS_NODE` unset).
- **Network audit (pre-Stage 6)**: `main.js`, `preload.js`, `renderer/` make zero background network calls at runtime (`main.js` uses `127.0.0.1` loopback only; `renderer/app.js` only opens `https://www.buymeachai.in/faysarukattil` on user click; `scripts/fetch-model.mjs` only fetches the model during `postinstall`).
- **Stage 2 (Native load & macOS Permissions)**:
  - Verified `Info.plist` contains `NSCameraUsageDescription` and `NSAccessibilityUsageDescription`.
  - Updated `main.js` (`requireNativePkg` + `loadNut`) to resolve `@nut-tree-fork/nut-js` and `@nut-tree-fork/libnut` from `process.resourcesPath/app.asar.unpacked` when packaged and display a clear `dialog.showMessageBox` error dialog if native loading fails.
  - Split `ensurePermissions()` into `ensureCameraAccess()` (awaited before loading the renderer / camera) and `ensureAccessibilityAccess()` (shown on `ready-to-show` with clear System Settings + remove/re-add guidance if untrusted).
  - Verified `node -c main.js`, `npm test`, `electron-builder --mac --arm64 --dir`, and 5s packaged binary launch (`STAGE2_LAUNCH_OK`).
- **Stage 3 (CI Verification)**:
  - Updated `.github/workflows/release.yml` `build-mac` (`macos-15`) to run `node scripts/adhoc-sign.js --verify`, confirm every Mach-O is `arm64` + strictly signed, mount the produced DMG and verify `Air Control.app` + `Applications` symlink, copy to `/Applications`, simulate browser quarantine (`xattr -w com.apple.quarantine ...`) + clear (`xattr -cr`), launch headless 10s checking for `dlopen`/missing module/signature/crash errors, upload `mac-smoke-log`, and updated release notes with one-line installers.
- **Stage 4 (One-line Installers)**:
  - Created `install-mac.sh` (Apple Silicon check, curl DMG download, hdiutil attach, install to `/Applications/Air Control.app`, `xattr -cr`, launch) and marked executable; verified `bash -n install-mac.sh` (`shellcheck` not installed).
  - Created `install-windows.ps1` (64-bit check, `Invoke-WebRequest`, `Unblock-File`, NSIS install, launch); verified exact per-user install path (`$LocalAppData\Programs\Air Control\Air Control.exe`) in `node_modules/app-builder-lib/templates/nsis/multiUser.nsh` and manually verified PS1 syntax (`pwsh` not installed).

- **Stage 5 (License & Third-Party Notices)**:
  - Kept MIT `LICENSE` (`Copyright (c) 2026 FaysArukattil`) and `package.json` `"license": "MIT"`.
  - Scanned all 468 package versions in `node_modules`: zero copyleft dependencies; runtime dependencies (`electron` MIT, `@mediapipe/tasks-vision` Apache-2.0, `@nut-tree-fork/*` Apache-2.0 / MIT) all allow MIT-licensed redistribution.
  - Created `THIRD_PARTY_NOTICES.md`.
- **Stage 6 (`README.md` Restructure)**:
  - Rewrote `README.md` with clickable TOC under badges, Demo placeholder, Windows/Mac Download badges, `⚡ Easiest install` one-line `curl`/`irm` installers, Open Source/MIT plain-English block, collapsible Windows/Mac Manual install instructions, complete gesture tables/priority/reels/tips from `renderer/gestures.mjs`, verified Privacy section, expanded FAQ linking `docs/MAC-DEBUG.md`, Buy Me a Chai button, Developer/Release links, and Acknowledgements.
- **Stage 7 (`docs/MAC-DEBUG.md` & Final Verification)**:
  - Created `docs/MAC-DEBUG.md` documenting root cause, inside-out Mach-O evidence, changes made, and user diagnostic commands.
  - Verified `npm test` (`all passed`), syntax checks (`main.js`, `scripts/adhoc-sign.js`, `install-mac.sh`), `.github/workflows/release.yml` YAML validity, and zero leftover `<GITHUB_USER>` / `<REPO>` / `<CHAI_URL>` placeholders.
- **Stage 8 (CI Hang + `nutOk=true` Packaging Fix)**:
  - Diagnosed 21-minute hang in `build-mac` smoke step (`askForMediaAccess` / modal `dialog.showMessageBox` blocking headless Electron exit on `SIGTERM`); added `AIR_CONTROL_SMOKE=1` headless mode + `SIGTERM` `app.exit(0)` in `main.js` and `TERM`→`KILL` timeout loop in `.github/workflows/release.yml`.
  - Caught `Cannot find module 'jimp'` (`nutOk=false`) during local packaged smoke test: changed `package.json` `"files"` from `node_modules/@mediapipe/tasks-vision/**` to `node_modules/**`, narrowed `asarUnpack` to native `.node`/`.dll` packages + `models/**`, and loaded `@nut-tree-fork/nut-js` from `app.asar` so `jimp` resolves while `.node` bindings load from `app.asar.unpacked`.
  - Verified `[smoke] loaded nutOk=true screen=1440x900` locally and enforced `grep -q "[smoke] loaded nutOk=true"` in CI.

## Phase 2 Next Steps
1. Cancel the stuck `v1.0.1` GitHub Actions run, commit + push `main`, and move/re-push tag `v1.0.1`.
2. Verify CI `build-mac` (`macos-15`) Mach-O/DMG/headless launch smoke test and `mac-smoke-log` artifact.
3. On real Apple Silicon Mac and real Windows x64 PC, test both one-line installers (`install-mac.sh` / `install-windows.ps1`) and manual downloads (SmartScreen, Gatekeeper **Done → Open Anyway**, Camera + Accessibility prompts, live cursor/gesture control).

---

# Phase 3: Performance and size optimization

## Phase 3 Checklist
- [x] Stage 0: Baseline startup timing (`AIR_PERF=1`) and disk/app/DMG sizes (`docs/PERFORMANCE.md` Before table)
- [x] Stage 1: Startup delay / lag fixes (`handAnim.js` lazy preload, `app.js` early model/delegate cache + warmup + loading UI, `main.js` startup/throttling, per-frame smoothness & budget)
- [x] Stage 2: Installer and app size reduction (compression/locales/files pruning, MediaPipe WASM trimming, nut.js/libnut investigation, dependency & asset optimization, rebuild + verify)
- [x] Stage 3: Final `docs/PERFORMANCE.md` report, `README.md` Performance section, and final verification

## Phase 3 Findings (Stage 1)
- **Stage 1.1 (`renderer/handAnim.js`)**: Replaced 12x eager frame decoding with frame-0-first lazy loading + `requestIdleCallback` queue (`maxConc = 2–3`) triggered after `firstResultReady`; paused animation rAF when `document.hidden` or zero visible `[data-hand-gesture]` canvases exist (zero rAF churn in Live view).
- **Stage 1.2–1.6 (`renderer/app.js`, `main.js`, `preload.js`)**:
  - Kicked off `ensureLandmarker()` immediately at script start, cached working delegate (`GPU`/`CPU`) in `localStorage` with `3500ms` GPU timeout fallback, and added `64x64` dummy canvas warmup right after model creation (moved `295ms` cold shader compile into camera open time → first real webcam frame down to **`20ms`**).
  - Unblocked `BrowserWindow` creation from `ensureCameraAccess()` (`window shown` `803ms → 456ms`), added `powerSaveBlocker` (`prevent-app-suspension`) while tracking is active, cached `DrawingUtils` in a `WeakMap`, skipped canvas/DOM updates when `document.hidden`, and memoized HUD DOM writes (`avgFrame` `23.20ms → 14.77ms`, non-ML frame overhead `0.08ms`).

- **Stage 2.1–2.4 (Packaging, WASM, Locales, `nut-js` → `libnut`)**:
  - Added `compression: "maximum"`, `mac.electronLanguages: ["en-US"]`, `nsis.differentialPackage: false`, `scripts/trim-locales.js` (`afterPack` strips non-`en-US.pak` locales on Windows/Linux and prunes opposite-OS `libnut-*` bindings).
  - Pruned dev/map/dts/doc files, unused `@mediapipe/tasks-vision` WASMs (`vision_wasm_module_internal.*`, `vision_wasm_nosimd_internal.*`, keeping SIMD `vision_wasm_internal.{js,wasm}`), and `libnut-linux`.
  - Replaced `@nut-tree-fork/nut-js` with direct `@nut-tree-fork/libnut` (`main.js`), removing **108** transitive packages (`jimp`, `gifwrap`, `@jimp/*`, `pixelmatch`, `pngjs`, `clipboardy`, etc.); `node_modules` dropped `606 MB → 575 MB`.
  - Measured `dist/mac-arm64/Air Control.app` `298 MB → 263 MB` (`app.asar` `55 MB → 20 MB`), `dist/Air-Control-mac-arm64.dmg` `129.2 MB → 108.9 MB` (`103.8 MiB`, **-20.3 MB**), `nut/libnut loaded` `+573 ms → +76 ms`, and verified `[smoke] loaded nutOk=true`.
- **Stage 2.5–2.7 & Stage 3 (Assets, `.lproj` Locales, Final Report)**:
  - Downsampled `renderer/assets/frames/` 60 fps → 30 fps (`1,164 → 582` WebPs, `handAnim.js` WebGL2 interpolates at 60Hz+; scaled `CURSOR_TRACK` via `framePos: u * 180`) + `cwebp -q 68` (`5.6 MB → 2.3 MB`) and resized `renderer/assets/icon.png` (`504×504 → 160×160`, `306 KB → 36 KB`).
  - Added non-`en` `.lproj` stripping inside `Electron Framework.framework` in `scripts/trim-locales.js` (removed 54 directories, `-40 MB` `.app`).
  - Final local build: `Air Control.app` `298 MB → 220 MB`, `app.asar` `55 MB → 17 MB`, `Air-Control-mac-arm64.dmg` `129.2 MB → 96.5 MB` (`92.0 MiB`, **-25.3%**); verified inside-out Mach-O signing + `FINAL_PACKAGED_SMOKE_OK` + live `14.54 ms` steady-state detection + `npm test` (`all passed`).
  - Wrote full report in `docs/PERFORMANCE.md` and added concise `Performance` section in `README.md`.
- **Follow-up (macOS Accessibility & Camera Prompt Polish)**:
  - Fixed `main.js` & `renderer/app.js` so Accessibility/Camera popups never repeat after permission is granted or repeat every launch per build (`consumeOnceFlag`, quiet `isTrustedAccessibilityClient(false)` check first, direct **Open Accessibility Settings** / **Open Camera Settings** deep-link buttons, and `accessibilityOk` gated status hint).
- **Follow-up (macOS Terminal-only install docs)**:
  - Removed the Mac `.dmg` download button and manual `.dmg` install steps from `README.md` and `.github/workflows/release.yml` release notes so macOS directs users exclusively to the `install-mac.sh` Terminal one-liner (`Air-Control-mac-arm64.dmg` stays in GitHub Releases as the payload fetched by `curl` inside `install-mac.sh`).
  - Updated `install-mac.sh` post-install guidance to mention removing stale Accessibility entries on upgrade.
- **Follow-up (Windows lag, stuck input & click optimization)**:
  - Diagnosed Windows lag/freeze/click-miss causes: (1) Windows ANGLE/D3D11 GPU delegate stalling `detectForVideo` on laptop integrated GPUs (`createFromOptions` succeeds without throwing, stalling frame rate below gesture tap thresholds), (2) `min: 30` fps camera constraint failing/converting on Windows 30 fps webcams, (3) Windows `CalculateNativeWinOcclusion` throttling background `requestVideoFrameCallback`, (4) `main.js` spawning `powershell.exe` (~1 s) for volume keys + calling `dragMouse` on `win32` + awaiting sync `libnut` calls, and (5) 42 unbatched Canvas `DrawingUtils` calls per frame.
  - Fixed in `main.js` & `renderer/app.js`: added adaptive live GPU → CPU XNNPACK auto-switch when `detectDt > 36–55 ms`, relaxed webcam constraints (`ideal: 30` on Windows, no `min: 30`), added `CalculateNativeWinOcclusion` / `disable-renderer-backgrounding` switches + `win.removeMenu()`, native `libnut.keyTap` for Windows volume keys (`< 1 ms`), `moveMouse` only on Windows drag, synchronous `drain()`, and 2-call batched Canvas 2D skeleton/joint rendering.

## Phase 3 Next Steps
1. Bump `"version"` to `"1.0.2"` in `package.json`, commit, push `main`, and tag `v1.0.2`.
2. Verify CI `build-windows` (`Air-Control-Setup.exe` size), `build-mac` (`Air-Control-mac-arm64.dmg` + `mac-smoke-log`), and `release` jobs on GitHub Actions.
3. Test on real Apple Silicon Mac and real Windows x64 PC (cold start time, first-click delay, minimizing window while tracking, and GitHub Releases installer sizes).

---

# Phase 4: Windows FPS, Click Registration & Dark Camera Fixes (`v1.0.11` – `v1.0.14`)

## Phase 4 Checklist
- [x] Preserve macOS behavior identically to `v1.0.11` (`fc0ab46` revert + `!isMacPlatform` / `process.platform === 'win32'` gates)
- [x] Fix Windows 3–7 FPS hybrid-GPU camera capture & background throttling (`main.js`, `renderer/app.js`)
- [x] Add adaptive Windows low-FPS tap handling (`lowFpsMode`) and `Ctrl+Shift+D` debug overlay (`renderer/app.js`)
- [x] Fix Windows title-bar/close-button click timing (`winClick`) and window z-order (`normal` always-on-top level) (`main.js`)
- [x] Fix macOS cursor release bug (remove `blur` handler; keep `minimize`/`close` `releaseIfDown()`) (`main.js`)
- [x] Replace fixed `exposureTime: 333` / `continuous` trade-off with closed-loop Windows auto-exposure tuner + real-time gamma lift (`renderer/index.html`, `renderer/app.js`)
- [x] Verify `npm test` (`148/148` gesture tests), `#win-cam-lift` SVG filter test, syntax checks, and macOS smoke test (`nutOk=true`), and push tag `v1.0.14`

## Phase 4 Findings & Fixes
- **Windows 3–7 FPS on hybrid-GPU laptops (`main.js`)**: `MediaFoundationD3D11VideoCapture` and `ZeroCopyVideoCapture` stall when sharing D3D11 frames across integrated/discrete GPUs; disabled both alongside `UseEcoQoSForBackgroundProcess` and `IntensiveWakeUpThrottling`, added `disable-background-timer-throttling`, `use-angle=d3d11`, `ignore-gpu-blocklist`, `disable-gpu-vsync`, and `win.webContents.setBackgroundThrottling(false)`.
- **Windows capture, inference & watchdog (`renderer/app.js`)**:
  - Separated Windows delegate cache (`air-control-delegate-win-v2`), added `getDetectInput()` (384 px `ImageData` for CPU delegate to avoid `gl.readPixels`, 640 px cap for GPU), `updateWinStats()` (auto GPU → CPU switch when `< 18 fps` and `avg > 34 ms`), and a single-chain `loop()` with a `!isMacPlatform` 33 ms watchdog firing `processFrame()` only when `> 40 ms` elapsed.
  - Added `lowFpsMode` in `applySettings()` (drops `pinchConfirmFrames` / `releaseConfirmFrames` to `1` when `< 15 fps` for 2+ seconds while keeping smooth `minCutoff: 0.96 / 1.2`) and `Ctrl+Shift+D` / `Cmd+Shift+D` debug overlay (`window.__air`).
- **Windows clicks & macOS drag regression (`main.js`)**: Added `winClick(btn)` (15 ms `mouseToggle('down')` → `mouseToggle('up')`) on `win32` so title-bar close/minimize clicks register, set `alwaysOnTop` level to `'normal'` on Windows (`'floating'` on macOS), and kept `releaseIfDown()` on `minimize`/`close` without `blur`.
- **Bright + Fast Camera on Windows (`renderer/index.html`, `renderer/app.js`, `v1.0.14`)**:
  - Confirmed via `v1.0.12` vs `v1.0.13`: `exposureMode: 'continuous'` lets UVC Low-Light Compensation stretch shutter to ~125 ms (`7–8 fps`), whereas jumping directly to `exposureMode: 'manual'` (`exposureTime: 333`) cuts light 4× without gain compensation.
  - Implemented closed-loop `tuneWinCamera()` + `measureWinLuma()` + `updateWinLift()`: starts in `'continuous'` (leaves bright/fast rooms untouched), switches to `'manual'` (`333` + `iso`/`exposureCompensation`/`brightness` boost, stepping cautiously to `500`/`625` only if raw photons stay `< 26` and FPS stays `>= 14`), and applies synchronized real-time gamma lift via `#win-cam-lift` SVG `feComponentTransfer` (for `<video>` / Practice PiP) and 256-byte `gamma` LUT in `getDetectInput()` (for MediaPipe).

## Phase 4 Next Steps
1. Monitor GitHub Actions `Release` workflow run for `v1.0.14` (`Air-Control-Setup.exe` & `Air-Control-mac-arm64.dmg`).
2. Verify on Windows x64 hardware: auto-transitions from 7–8 fps to 20–30 fps while keeping bright camera preview, smooth cursor tracking, reliable pinch clicks, and working title-bar buttons.

---

# Phase 4.5: Iterative Windows Camera Attempts (`v1.0.15` – `v1.0.19`)

Recorded retroactively from git history so the baseline before Phase 5 is exact:
- **`v1.0.15` (`9a05a75`)**: Replaced SVG gamma transfer with `type="table"` auto-levels LUT, added 720p trial before manual `exposureTime`, and reset high inherited `brightness`.
- **`v1.0.16` (`fc680ae`)**: Forced `exposureMode: 'manual'` immediately at init without explicit `exposureTime`, switched video preview lift to CSS `brightness()/contrast()`, and fixed the `fps >= 16` tuner dead-zone.
- **`v1.0.17` (`cb05c78`)**: Forced `exposureTime: 333` + max `exposureCompensation` at init, added `probeGL()` software-WebGL2 guard, added `BAD_CAM` IR/virtual camera exclusion, and added `recoverLandmarker()`.
- **`v1.0.18` (`7f4b166`)**: Version bump.
- **Installers (`230f6d2`, `98045f0`)**: Forced IPv4 + HTTP/1.1 with stall retries in `install-mac.sh` and `install-windows.ps1`, plus mount/copy progress on macOS.
- **`v1.0.19` (`3fde4c8`)**: Reverted init to `exposureMode: 'continuous'` + `restoreBrightnessBase()` (because forcing `manual` + short shutter without analog gain left cameras near-black across sessions), added `startCamFpsCounter()` (`camFps`), continuous `liftCurve` (`(i/255)^0.8`, `LIFT_TARGET = 115`), and `tuneWinCamera()` (`720p` trial → `manual` `290` → revert with `giveUp=true` if `camFps < baseCamFps + 4` → `briSteps` increments).
- **Observed gap on Windows (`v1.0.19` feedback)**: Windows laptop still recognizes the hand cleanly in the same room where MacBook hits `30 fps`, yet runs at **`~8 fps`** despite much stronger CPU/GPU hardware.

---

# Phase 5: Windows 30+ FPS & Computational Low-Light Pipeline (Active)

> **Multi-agent handoff file:** Read [docs/PHASE5-WINDOWS-30FPS.md](PHASE5-WINDOWS-30FPS.md) first before making any edits. It holds the complete research, root-cause matrix, architectural options, open questions, and current step state so any agent can resume cleanly.

## Phase 5 Checklist
- [x] **Stage 0**: Research macOS vs Windows camera/ISP/Chromium differences, computational videography feasibility, and existing repos; create `docs/PHASE5-WINDOWS-30FPS.md`
- [x] **Stage 1**: Instrument Windows diagnostics — **COMPLETE** (commit `91bed59`)
  - Added `tuneLog[]` to `winCam`: every `tuneWinCamera()` decision branch appends a timestamped entry (`action`, `camFps`, `fps`, detail) — capped at 30 entries.
  - Expanded `window.__air` with: `giveUp`, `camLabel` (track label), `glRenderer` (WebGL2 `UNMASKED_RENDERER_WEBGL`), `winCaps` (full `getCapabilities()` snapshot), `winSettings` (full `getSettings()` snapshot), `tuneLog` (copy of decision history).
  - Added `Ctrl+Shift+C` hotkey (Windows only): copies a full diagnostic JSON (all `window.__air` + `navigator.platform` + `userAgent`) to clipboard with a 3-second toast. Falls back to DevTools console if clipboard is blocked.
  - Added `AIR_WIN_DSHOW=1` env flag in `main.js` (Windows only): appends `MediaFoundationVideoCapture` to the disabled-features list forcing DirectShow fallback. A/B test: `AIR_WIN_DSHOW=1 npm start` (PowerShell: `$env:AIR_WIN_DSHOW='1'; & "$env:LOCALAPPDATA\Programs\Air Control\Air Control.exe"`).
  - Removed extra `windows-diag.yml` workflow and shipped Stage 1 diagnostics in `v1.0.20` via standard `.github/workflows/release.yml` so Windows can install directly via `install-windows.ps1` without GitHub login.
  - `npm test` → **148/148 gesture tests pass**. macOS path unchanged.
- [x] **Stage 2 / 3 (`v1.0.21`)**: Hardware telemetry + WebGL2 Computational Low-Light Pipeline + `Copy Logs` button
  - **Observed Windows `v1.0.20` telemetry:** `29 fps (cam 29) · GPU 14ms · exp:312.5 · bri+0 · lift x1.25 · L65/67/69`. Manual shutter unlocked **29 fps** and **GPU 14 ms**, proving Stage 4 (ONNX/DirectML) is not needed, but the sensor output was crushed into a flat `65..69` pedestal so the old `1.25×` multiplier left the hand invisible.
  - Created `renderer/winEnhance.js` (`WinLowLightEnhancer`): zero-readback WebGL2 ping-pong FBO **motion-adaptive temporal 3DNR** + 5-tap edge-preserving spatial micro-denoise + **adaptive black-level pedestal subtraction & contrast stretch + gamma lift**.
  - Added `<canvas id="win-preview">` in `renderer/index.html` and wired `WinLowLightEnhancer` into `getDetectInput()` and `drawLandmarksOn()` (Practice PiP) on `!isMacPlatform`.
  - Updated `tuneWinCamera()` to try `winCaps.iso` when entering manual shutter and allow `briSteps` immediately without waiting 3.5 s.
  - Added **Copy Logs** button (`#copy-logs`) in the Live footer (shared `copyDiagnostics()` helper with `Ctrl+Shift+C`).
- [ ] **Stage 4**: Inference pipeline check / upgrade if ML inference bottlenecks on any device (not needed on tested hardware — `GPU 14ms`)
- [ ] **Stage 5**: End-to-end verification (`npm test`, macOS regression smoke test, Windows 30+ FPS & low-light hand-tracking verification)

## Last updated
- 2026-11-29 15:58 IST — Completed Stage 0 research & established Phase 5 systematic tracking and multi-agent handoff (`docs/PHASE5-WINDOWS-30FPS.md`).
- 2026-11-29 16:05 IST — Completed Stage 1 Windows diagnostic instrumentation (commit `91bed59`). Awaiting Ctrl+Shift+C output from Windows laptop before Stage 2.
- 2026-11-29 16:19 IST — Removed extra `windows-diag.yml` workflow, bumped to `v1.0.20`, and tagged `v1.0.20` so `release.yml` publishes Stage 1 publicly for `install-windows.ps1` (no GitHub login needed on Windows).
- 2026-11-29 16:32 IST — Observed Windows `29 fps (cam 29) · GPU 14ms · exp:312.5 · L65/67/69`; implemented `WinLowLightEnhancer` (WebGL2 temporal 3DNR + black-level/contrast stretch), `Copy Logs` button, and `iso`/immediate `briSteps` in `v1.0.21`.
- 2026-11-29 16:41 IST — Fixed blue-channel pedestal clipping in `winEnhance.js` (luma-preserving stretch + low-light chroma suppression) and added live start-to-end scrolling `Logs` panel + `timeline[]` export in `v1.0.22`.
