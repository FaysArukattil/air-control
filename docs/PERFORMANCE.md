# Air Control Performance & Size Report

Measured on macOS Apple Silicon (`macOS 27.2.1`, `arm64`, local `electron-builder --mac --arm64` + `AIR_PERF=1` / `AIR_PERF_LIVE=1` with real webcam).

---

## 1. Before / After Summary

### Startup & Tracking Latency (`AIR_PERF=1 AIR_PERF_LIVE=1`, GPU Delegate)

| Milestone | Before (Live GPU) | Before (Live CPU) | After (Live GPU) | Delta (GPU) |
|---|---:|---:|---:|---:|
| App ready | 105 ms | 67 ms | **81 ms** | -24 ms (-23%) |
| Local server listening | 110 ms | 70 ms | **86 ms** | -24 ms (-22%) |
| Native input loaded (`libnut`) | 573 ms | 387 ms | **111 ms** | **-462 ms (-81%)** |
| Window created | 552 ms | 384 ms | **214 ms** | **-338 ms (-61%)** |
| Window shown (`ready-to-show`) | 803 ms | 513 ms | **412 ms** | **-391 ms (-49%)** |
| Renderer DOM ready | 876 ms | 473 ms | **517 ms** | **-359 ms (-41%)** |
| WASM fileset resolved | 930 ms (dt=16 ms) | 557 ms (dt=9 ms) | **647 ms** (dt=43 ms) | -283 ms (-30%) |
| HandLandmarker created | 1718 ms (dt=788 ms) | 805 ms (dt=287 ms) | **923 ms** (dt=358 ms) | **-795 ms (-46%)** |
| Model GPU shader warm-up (64×64) | — | — | **1196 ms** (dt=274 ms, overlapped with camera open) | hidden inside cam init |
| Camera stream started | 2579 ms (dt=1667 ms) | 2102 ms (dt=1593 ms) | **2234 ms** (dt=1687 ms) | -345 ms (-13%) |
| First video frame (`640×480`) | 2579 ms | 2102 ms | **2234 ms** | -345 ms (-13%) |
| **First landmark result** (`detectDt`) | 2874 ms (**295 ms**) | 2205 ms (103 ms) | **2255 ms** (**21 ms**) | **-619 ms total / -93% detectDt** |
| **Steady-state inference (30 frames)** | `23.06 ms` / frame | `32.24 ms` / frame | **`14.54 ms` / frame** | **-8.52 ms (-37%)** |
| **Total per-frame loop (`avgFrame`)** | `23.20 ms` / frame | `32.34 ms` / frame | **`14.64 ms` / frame** | **~68 FPS budget; JS/DOM = `0.10 ms`** |

> **Note on cold onboarding & first cursor move:** In baseline cold onboarding, eager 12x decoding of the `move` WebP sequence delayed `wasm fileset resolved` to `4793 ms` and `model created` to `5433 ms`. With lazy frame-0-first loading + `ensureLandmarker()` kicked off immediately at script start, model creation finishes in `~923 ms` (`~4.5 s` faster). First cursor move timestamp matches `first landmark result` (`~2255 ms`) when a hand is present in front of the camera (not directly automated in headless desk runs without a hand in frame).

---

### Disk, App Bundle & Installer Size

| Target | Before | After | Savings |
|---|---:|---:|---:|
| `node_modules/` (dev + prod) | 606 MB | **575 MB** | -31 MB (-108 pkgs) |
| `@mediapipe/tasks-vision/wasm/` bundled in ASAR | 32 MB (3 WASM sets) | **~11 MB** (SIMD only) | **-21 MB (-66%)** |
| `renderer/assets/frames/` | 5.6 MB (`1,164` WebPs) | **2.3 MB** (`582` WebPs) | **-3.3 MB (-59%)** |
| `renderer/assets/icon.png` | 306 KB (`504×504`) | **36 KB** (`160×160`) | **-270 KB (-88%)** |
| `renderer/` total | 7.8 MB | **4.2 MB** | **-3.6 MB (-46%)** |
| `Contents/Resources/app.asar` | 55 MB | **17 MB** | **-38 MB (-69%)** |
| `Contents/Resources/app.asar.unpacked` | 9.3 MB | **8.9 MB** | -0.4 MB |
| `Electron Framework.framework` | 231 MB | **191 MB** | **-40 MB (-17%)** |
| **Installed `dist/mac-arm64/Air Control.app`** | **298 MB** | **220 MB** | **-78 MB (-26%)** |
| **macOS `dist/Air-Control-mac-arm64.dmg`** | **129,192,454 B (123.2 MiB)** | **96,489,125 B (92.0 MiB)** | **-32.7 MB (-25.3%)** |
| Windows `dist/Air-Control-Setup.exe` | *(built on GitHub Actions)* | *(pending `v1.0.2` CI run)* | Expected ~25–35 MB smaller (locale `.pak`s + WASM + assets + `nut-js` removal + LZMA max) |

---

## 2. Installed App Breakdown ("After" — `220 MB` `.app`)

| Component | Size | Share of `.app` | Notes |
|---|---:|---:|---|
| Electron 33 Runtime (`Frameworks/` — Chromium + V8 + Node.js + `en.lproj` only) | ~192 MB | **~87.3%** | Fixed baseline cost of Electron (cannot be removed) |
| MediaPipe WASM (`vision_wasm_internal.wasm` + JS) | ~11.3 MB | ~5.1% | Packed in `app.asar` |
| Bundled AI Model (`models/hand_landmarker.task`, float16) | 7.5 MB | ~3.4% | Unpacked in `app.asar.unpacked` |
| Renderer code & assets (`frames/`, `reels/`, `icon.png`, UI) | 4.2 MB | ~1.9% | Packed in `app.asar` |
| Native input bindings (`@nut-tree-fork/libnut-darwin` + icons) | ~1.4 MB | ~0.6% | Unpacked `.node` + `build/icon.icns` |

---

## 3. Changes That Helped

### Startup & Tracking Latency (`Stage 1`)
1. **Unblocked `BrowserWindow` creation from `ensureCameraAccess()` (`main.js`):** Camera permission check/prompt now runs in parallel with window creation and HTML load (`window shown` dropped `803 ms → 412 ms`).
2. **Eliminated frame-preloading storm (`renderer/handAnim.js`):** Replaced eager 12-concurrent WebP preloading with frame-0-first lazy loading (`maxConc = 2–3` inside `requestIdleCallback` only after `firstResultReady`), and paused the animation `requestAnimationFrame` loop when `document.hidden` or when zero `[data-hand-gesture]` canvases are visible (such as Live mode).
3. **Early `ensureLandmarker()` + GPU delegate cache + shader warm-up (`renderer/app.js`):** Kicks off MediaPipe initialization immediately on script load, caches the working delegate (`GPU`/`CPU`) in `localStorage` with a `3.5 s` GPU timeout fallback, and runs a single `64×64` warm-up inference right after model creation while the camera finishes opening (`first landmark result` inference dropped `295 ms → 21 ms`).
4. **Loading state & `powerSaveBlocker` (`main.js`, `renderer/app.js`):** Shows `"Starting camera and model…"` → `"Warming up hand tracking…"` → `"Ready…"`, and engages `powerSaveBlocker.start('prevent-app-suspension')` only while tracking is active.
5. **Per-frame render & DOM memoization (`renderer/app.js`):** Cached `DrawingUtils` in a `WeakMap` instead of allocating every frame, skipped canvas/DOM updates when `document.hidden`, batched fingertip path draws, and memoized mode pill text/color/progress bar DOM writes (`JS + Canvas` frame cost `0.10 ms`).

### Packaging & Size (`Stage 2`)
1. **Direct `@nut-tree-fork/libnut` instead of `@nut-tree-fork/nut-js` (`package.json`, `main.js`):** Removed 108 transitive packages (`jimp`, `gifwrap`, `@jimp/*`, `pixelmatch`, `pngjs`, `clipboardy`, etc.) — `libnut` handles mouse, drag, clicks, scrolling, arrow keys, screen dimensions, and active window title directly (`nut/libnut loaded` dropped `573 ms → 111 ms`, `-31 MB` in `node_modules`).
2. **Trimmed unused MediaPipe WASM variants (`package.json`):** Kept SIMD non-module `vision_wasm_internal.{js,wasm}` (`11 MB`), excluded `vision_wasm_module_internal.*` and `vision_wasm_nosimd_internal.*` (`-21 MB` in `app.asar`).
3. **Locale pruning (`scripts/trim-locales.js` + `package.json`):** `afterPack` strips 54 non-English `.lproj` directories on macOS (`-40 MB` inside `Electron Framework.framework`), all non-`en-US.pak` locales on Windows/Linux, and opposite-OS `libnut-*` native folders.
4. **Asset optimization (`renderer/assets/`):** Downsampled hand animation sequences `60 fps → 30 fps` (`1,164 → 582` WebPs, since WebGL2 already dual-texture interpolates at `60Hz+`) with `cwebp -q 68` (`5.6 MB → 2.3 MB`) and resized `renderer/assets/icon.png` (`504×504 → 160×160`, `306 KB → 36 KB`).
5. **Builder compression & exclusions (`package.json`):** Enabled `compression: "maximum"`, `asar: true`, `nsis.differentialPackage: false`, and excluded maps/d.ts/docs/scripts/tests.

---

## 4. Tried, Decided & Untouched

- **`mac.electronLanguages: ["en-US"]` alone:** Verified it left all 55 `.lproj` directories (`40 MB`) inside `Electron Framework.framework/Versions/A/Resources/` on Electron 33 / `electron-builder` 25, so we kept `trim-locales.js` to explicitly prune non-`en` `.lproj` folders before `adhoc-sign.js` signs the bundle.
- **CPU vs GPU delegate:** Tested `delegate=CPU` (`287 ms` init, `32.24 ms` steady-state inference) vs `delegate=GPU` (`358 ms` init + `274 ms` warm-up, `14.54 ms` steady-state inference). Kept `GPU` primary because steady-state tracking is `2.2×` faster and warm-up overlaps with camera startup, while caching fallback to `CPU` if `GPU` fails.
- **Untouched assets/model:** Kept `models/hand_landmarker.task` (`7.5 MB` official Google float16 model) and `renderer/assets/reels/*.mp4` (`1.7 MB`, no `ffmpeg` installed locally). Original 60 fps animation frames remain recoverable from git history (`d6321e5`).
