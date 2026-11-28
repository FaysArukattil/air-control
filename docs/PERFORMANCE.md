# Air Control Performance & Size Report

## Baseline ("Before") Measurements

Captured before Phase 3 optimizations on macOS Apple Silicon (`macOS 27.2.1`, `arm64`, local build + `AIR_PERF=1`).

### Startup Timing Breakdown (Cold Onboarding vs Live GPU vs Live CPU)

| Milestone | Cold Start (Onboarding) | Live View (GPU) | Live View (CPU) | After | Delta |
|---|---:|---:|---:|---:|---:|
| App ready | 278 ms | 105 ms | 67 ms | — | — |
| Local static server listening | 283 ms | 110 ms | 70 ms | — | — |
| Window created | 997 ms | 552 ms | 384 ms | — | — |
| `nut.js` / `libnut` loaded | 1017 ms | 573 ms | 387 ms | — | — |
| Window shown (`ready-to-show`) | 1369 ms | 803 ms | 513 ms | — | — |
| Renderer DOM ready | 1500 ms | 876 ms | 473 ms | — | — |
| WASM fileset resolved | 4793 ms (dt=72 ms) | 930 ms (dt=16 ms) | 557 ms (dt=9 ms) | — | — |
| HandLandmarker created | 5433 ms (GPU, dt=639 ms) | 1718 ms (GPU, dt=788 ms) | 805 ms (CPU, dt=287 ms) | — | — |
| Camera stream started | — | 2579 ms (dt=1667 ms) | 2102 ms (dt=1593 ms) | — | — |
| First video frame (`640x480`) | — | 2579 ms | 2102 ms | — | — |
| First landmark result | — | 2874 ms (`detectDt=295 ms`) | 2205 ms (`detectDt=103 ms`) | — | — |
| Steady-state inference (30 frames) | — | `23.06 ms` / frame (`avgFrame=23.20 ms`) | `32.24 ms` / frame (`avgFrame=32.34 ms`) | — | — |

### Size Breakdown (Baseline)

| Artifact / Directory | Before Size | After Size | Savings |
|---|---:|---:|---:|
| `node_modules/` (all dev + prod) | 606 MB | — | — |
| `@mediapipe/tasks-vision/wasm/` | 32 MB (`33.23 MB` pkg) | — | — |
| `@nut-tree-fork/*` + `jimp` / `gifwrap` tree | ~17 MB (prod deps) | — | — |
| `renderer/` total (`frames` 5.6 MB / 1,164 WebP, `reels` 1.7 MB, `icon.png` 306 KB) | 7.8 MB | — | — |
| `models/hand_landmarker.task` | 7.5 MB | — | — |
| Built `dist/mac-arm64/Air Control.app` | 298 MB | — | — |
| `Contents/Resources/app.asar` | 55 MB | — | — |
| `Contents/Resources/app.asar.unpacked` | 9.3 MB | — | — |
| `dist/Air-Control-mac-arm64.dmg` | 128 MB (`129,192,454 B`) | — | — |
