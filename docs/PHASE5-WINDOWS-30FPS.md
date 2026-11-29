# Phase 5: Fixing Windows ~8 FPS & Computational Low-Light Pipeline

> **Purpose:** Single source of truth for Phase 5 so any agent (or developer) resuming after a rate/context limit can see exact verified facts, what has been tried (`v1.0.11`–`v1.0.19`), what the real bottlenecks are, and what step to execute next without repeating failed experiments.

---

## 1. Current Status & Agent Handoff State

- **Active Phase:** Phase 5 — Stage 0 **Complete**, Stage 1 **Complete** (commit `91bed59`), Stage 2 **Next**
- **Baseline Repo State:** `v1.0.19` (`4ef0472`, baseline), Stage 1 commit `91bed59` on `main`
- **Hard Constraint:** **Do NOT regress macOS behavior.** Keep macOS (`isMacPlatform` / `process.platform === 'darwin'`) untouched unless explicitly tested and verified.
- **Next Immediate Action for the Next Agent:**
  1. **Ask the user to run the app on Windows**, press `Ctrl+Shift+C`, and paste the JSON blob — OR have them open DevTools (F12) and type `JSON.stringify(window.__air, null, 2)`.
  2. From the JSON, determine: (a) `camFps` (true webcam delivery rate), (b) `winCaps.exposureMode` / `winCaps.exposureTime` presence, (c) `glRenderer` for GPU path, (d) `tuneLog` sequence to see what `tuneWinCamera()` tried and whether it gave up.
  3. Choose **Stage 2 architecture path** (A, B, or C — see Section 6) based on telemetry and proceed.
  4. If `AIR_WIN_DSHOW=1 npm start` gives higher `camFps`, note it — it means MediaFoundation FrameServer is the problem and Option C (`@kybarg/camera` / native MF bypass) is the right Stage 2 path.

---

## 2. Problem Statement & Observed Symptoms

- **Symptom:** On a much more powerful Windows laptop (same room, same lighting), Air Control sees and tracks the hand clearly, **but runs at ~8 FPS** instead of the **30 FPS** achieved on a MacBook.
- **Why raw CPU/GPU power does not fix it automatically:**
  - If the webcam driver itself only delivers 8 frames per second (`camFps = 8`, 125 ms shutter integration), a faster CPU/GPU simply sits idle between frames.
  - Conversely, if `camFps = 30` and `fps = 8`, the bottleneck is in `getDetectInput()` CPU<->GPU readbacks, Chromium D3D11/ANGLE GPU scheduling, or MediaPipe inference.

---

## 3. Root-Cause Comparison: MacBook vs. Windows Laptop

| Layer | MacBook (Apple Silicon) | Typical Windows Laptop (even high-spec CPU/dGPU) |
|---|---|---|
| **Camera Hardware & ISP** | Tightly integrated FaceTime sensor + **Apple Silicon dedicated ISP** on unified memory. Performs hardware **3D temporal/spatial denoising (3DNR)**, local tone mapping, and face-aware auto-exposure while keeping **shutter ≤ 33.3 ms (30 fps)** and boosting analog gain internally. | Tiny USB UVC or MIPI webcam module (Realtek, Chicony, SunplusIT, Sonix, Quanta) with minimal on-sensor ISP and no multi-frame temporal 3DNR. |
| **Low-Light Behavior** | Keeps 30 FPS cadence; trades grain for real-time ISP temporal denoising + high analog gain. | Enables UVC **Auto-Exposure Priority / Low-Light Compensation (`KSPROPERTY_CAMERACONTROL_AUTO_EXPOSURE_PRIORITY = 1`)** by default: refuses high ISO/gain and instead stretches shutter to **66 ms (15 fps) or 125 ms (7.5–8 fps)** to stay bright. |
| **OS Media Stack** | `AVFoundation` receives clean, bright 30 FPS frames directly from Apple's ISP. | **Windows Media Foundation + FrameServer** mediates capture (`IAMCameraControl`, `IAMVideoProcAmp`, WinRT `ExposurePriorityVideoControl`). |
| **Chromium / Electron `getUserMedia` Gap** | `AVFoundation` already solved the problem upstream, so `getUserMedia` "just works" at 30 FPS. | Chromium's Windows backend (`video_capture_device_mf_win.cc`): **(1)** has **no Web API** to set `AutoExposurePriority = 0` (`ExposurePriorityVideoControl.Enabled = false`), **(2)** rarely exposes `iso` or `gain` (`VideoProcAmp_Gain` doesn't map cleanly to W3C units), and **(3)** when JS forces `exposureMode: 'manual'`, many UVC cameras turn **off** auto-gain (AGC), making the image pitch dark! |
| **Why `v1.0.19` Can Still Stick at 8 FPS** | N/A (`isMacPlatform` fast path). | Look at `renderer/app.js` lines `1184`, `1338–1392`: `v1.0.19` starts in `continuous` (8 fps). If `winCaps.exposureTime` is missing (`canManual === false`), OR `applyConstraints({ exposureTime: 290 })` fails/stays slow, OR `camFps` doesn't gain `+4` within `3.5 s` (`line 1388`), `tuneWinCamera()` calls `revertWinToAuto(true)` (`giveUp = true`) and permanently falls back to 8 FPS. Meanwhile, when software lift IS active, `getDetectInput()` (`lines 1418–1435`) does `drawImage` → `getImageData` (GPU→CPU stall) → JS LUT loop → `putImageData` (CPU→GPU stall) every frame. |

---

## 4. Computational Videography Evaluation ("Running 2 Things at Once")

The user asked whether we can run two things at once / use computational videography (like Google Night Sight / Video Boost or Vivo's V-chip super-night video) to keep **30+ FPS** while **preserving brightness**.

### Option X (Does NOT work for low-latency cursor control): Capture 8 FPS Bright + AI Frame Interpolation (RIFE / Optical Flow)
- **Why it fails:** Frame interpolation cannot invent future hand motion (e.g. a finger pinch starting at `t = 40 ms` does not exist in sensor data until the `125 ms` exposure finishes). It still has **125+ ms input latency** + **shutter motion blur** on fast hand movement.

### Option Y (WORKS — this is how Apple ISP / Vivo V-chip / Google HDR+ work): Lock Sensor to ≥30 FPS + Hardware Gain + GPU Multi-Frame Computational Pipeline
1. **Physics check:** Four consecutive `33 ms` frames (`30 fps × 4 = 133 ms`) capture the **exact same total photons** as one `125 ms` (`8 fps`) frame!
2. **Stage A — Unlock 30 FPS + Analog Gain at the Driver Layer (Bypassing Chromium's Web API limitation):**
   - Instead of Chromium `exposureMode: 'manual'` (which kills camera Auto-Gain / AGC and leaves sensors black), use **Windows native APIs** in Electron's Node/main process (or a native C++ N-API addon):
     - **Disable `AutoExposurePriority` (`ExposurePriorityVideoControl.Enabled = false` / `KSPROPERTY_CAMERACONTROL_AUTO_EXPOSURE_PRIORITY = 0`)**: Keeps hardware **Auto-Exposure + Auto-Gain (AGC) ON** while commanding the UVC/MIPI firmware **never to drop below 30 FPS**!
     - If driver ignores `AutoExposurePriority`, set manual exposure ≤ `33 ms` **paired with `IAMVideoProcAmp::Set(VideoProcAmp_Gain, ...)`** (true analog sensor gain, NOT digital `VideoProcAmp_Brightness` which just washes blacks to grey!).
     - Negotiate native **MJPEG 30fps** (or NV12) via Windows Media Foundation (`@kybarg/camera` or custom N-API) or test Chromium `--disable-features=MediaFoundationVideoCapture` (DirectShow fallback) if MediaFoundation FrameServer interferes.
3. **Stage B — Real-Time GPU Computational Videography (WebGL2 / WebGPU):**
   - Run a **zero-copy GPU shader pipeline** (`<video>` / native frame → WebGL2 texture → offscreen ping-pong FBO → enhanced texture → MediaPipe + preview):
     1. **Motion-Adaptive Temporal Accumulation (3DNR):** Blend each incoming `30 fps` frame `I_t` with the motion-compensated/difference-gated history buffer `H_{t-1}` (`alpha` high when hand pixels move fast to prevent ghosting, `alpha` low `~0.2–0.35` on static/slow regions so 3–5 frames fuse together, cutting shot noise by `~2×` and eliminating 8-bit shadow banding!).
     2. **Spatial Bilateral / Edge-Preserving Denoise:** Smooth flat shadow noise on moving edges without blurring fingertips.
     3. **Adaptive Curve / Tone Mapping (or Zero-DCE++ ONNX):** Lift shadows smoothly without grey wash (black-level anchor + Filmic/Retinex/Zero-DCE curve) entirely on GPU (`< 1 ms` in WebGL2).
   - **Bonus:** Completely eliminates the slow CPU `getImageData()` / `putImageData()` roundtrip in `getDetectInput()`.

### Physical Limit to Respect
- Software/AI computational fusion **cannot recover signal from pure zeros** (`0, 0, 0` crushed black frames if hardware analog gain is stuck at `1×` and shutter is forced short). Therefore, **Stage A (native `AutoExposurePriority = 0` + `VideoProcAmp_Gain` / native format negotiation) MUST be paired with Stage B (GPU temporal 3DNR + tone curve)**.

---

## 5. Relevant Open-Source Repos & Technologies Researched

### Camera Control & Native Windows Capture
1. **[`kybarg/camera`](https://github.com/kybarg/camera)** (`@kybarg/camera`): Native Windows Media Foundation Node.js addon. Supports format enumeration/locking (`MJPEG`, `NV12`, `YUY2`, resolution, `frameRate`) and emits raw frame buffers (`Buffer`). *Limitation:* Does not expose `IAMCameraControl` / `ExposurePriorityVideoControl` / `VideoProcAmp_Gain` natively yet — would need pairing with a small WinRT/DirectShow C++ N-API control module.
2. **[`yushulx/nodejs-lite-camera`](https://github.com/yushulx/nodejs-lite-camera)**: Cross-platform Node-API RGB frame capture addon.
3. **[`microsoft/Windows-universal-samples` (`CameraManualControls`)](https://github.com/microsoft/Windows-universal-samples/tree/master/Samples/CameraManualControls)** & **[`PatBQc/SeriousWebcamSettings`](https://github.com/PatBQc/SeriousWebcamSettings)**: Reference Windows implementations showing `Windows.Media.Devices.VideoDeviceController.ExposurePriorityVideoControl`, `IAMCameraControl`, and `IAMVideoProcAmp` (`Gain`, `Exposure`, `Brightness`).
4. **[`makenai/node-uvc-control`](https://github.com/makenai/node-uvc-control)**: Direct USB UVC via `libusb` (**not recommended for end users** because Windows requires swapping the webcam driver via Zadig/WinUSB).

### Real-Time Low-Light Computational Enhancement
5. **[`Li-Chongyi/Zero-DCE`](https://github.com/Li-Chongyi/Zero-DCE)** (`Zero-DCE++`): ~10K-parameter curve-estimation CNN; predicts smooth pixel curve maps (`A_t`) that can be temporally EMA-smoothed across frames and applied at 30+ FPS via WebGPU/ONNX Runtime or WebGL shaders.
6. **Custom WebGL2 Ping-Pong 3DNR + Curve Shader**: Zero external model weight, `<1 ms` per frame on integrated/discrete GPUs, immediate win over `getImageData`/`putImageData` LUTs.

### Cross-Device 30+ FPS Hand Tracking Alternatives (If MediaPipe WebGL/WASM Is Ever Bottlenecked)
7. **[`mahdidigitalx-oss/mausely`](https://github.com/mahdidigitalx-oss/mausely)**: C++ + MediaPipe + ONNX Runtime Windows virtual mouse.
8. **[`freemocap/skellytracker`](https://github.com/freemocap/skellytracker)** / **[`microsoft/onnxruntime`](https://github.com/microsoft/onnxruntime)** (`DmlExecutionProvider`): Running exported MediaPipe palm/landmark models through **DirectML** (hardware-accelerated on Intel, AMD, and NVIDIA GPUs on Windows without requiring CUDA).

---

## 6. Systematic Fix Plan (Stages 1–5)

### Stage 1: Windows Diagnostic Telemetry & Quick Hypothesis Isolation
- **Goal:** Know with 100% certainty *which* bottleneck occurs on the target Windows laptop (and across Windows drivers) before writing complex C++ or shaders.
- **Tasks:**
  1. Expand `window.__air` and `Ctrl+Shift+D` (plus a "Copy Diagnostics" shortcut/button) to record:
     - `camFps` vs `fps` (true webcam delivery rate vs MediaPipe loop rate)
     - `detectAvgMs`, `delegate`, `probeGL().renderer`
     - `winTrack.label`, full `winTrack.getCapabilities()`, full `winTrack.getSettings()`
     - `tuneLog` (every step `tuneWinCamera()` tried: 720p trial result, `manual` switch result, `briSteps`, `giveUp`)
  2. Add an optional env/CLI diagnostic toggle in `main.js` (e.g. `AIR_WIN_DSHOW=1` → `--disable-features=MediaFoundationVideoCapture`) to test whether Chromium's DirectShow backend unlocks 30fps / `exposureTime` / `MJPEG` where MediaFoundation FrameServer fails.
- **Done criteria:** Real telemetry collected from the target Windows laptop showing exact `camFps`, `fps`, `winCaps`, `settings`, and `glRenderer`.

### Stage 2: Native Windows Camera Control & High-FPS Capture
- **Goal:** Guarantee the Windows webcam hardware delivers **≥30 FPS** in dim rooms while keeping hardware Auto-Gain active.
- **Tasks:**
  1. Build/integrate a tiny Windows-only N-API / WinRT / DirectShow native helper (only built/loaded on `win32`; zero impact on macOS or Linux):
     - Set `ExposurePriorityVideoControl.Enabled = false` (WinRT) / `KSPROPERTY_CAMERACONTROL_AUTO_EXPOSURE_PRIORITY = 0` (`IAMCameraControl` / `IKsControl`).
     - If hardware still stretches shutter, cap exposure ≤ `33 ms` AND raise `VideoProcAmp_Gain` (`IAMVideoProcAmp`) dynamically instead of leaving gain at 1×.
  2. Check if setting properties via native handle works alongside Chromium `getUserMedia` (or via FrameServer) vs switching Windows capture directly to Media Foundation (`@kybarg/camera` / custom N-API shared-memory/frame feed into WebGL texture) so format (`MJPEG`/`NV12` 30fps) is 100% deterministic.
- **Done criteria:** `camFps >= 28` consistently in the same dim room where macOS gets 30 FPS.

### Stage 3: Computational Videography Pipeline (WebGL2 / WebGPU)
- **Goal:** Keep the 30 FPS stream bright, clean, and reliably trackable by MediaPipe without grey wash or CPU readback lag.
- **Tasks:**
  1. Replace `getDetectInput()` CPU `getImageData` + `putImageData` LUT loop (`renderer/app.js` lines `1418–1435`) with a **WebGL2 offscreen FBO pipeline**:
     - Pass 1: **Motion-adaptive temporal 3DNR** (accumulate static/slow regions across `3–4` frames using pixel-difference motion gate; keep fast-moving hand crisp).
     - Pass 2: **Edge-preserving spatial denoise + adaptive shadow/tone curve** (optionally upgrading to Zero-DCE++ ONNX curve map if needed).
  2. Render the enhanced WebGL2 canvas both for MediaPipe (`detectForVideo(enhancedCanvas, now)` — zero CPU readback!) and for Practice PiP / Live preview.
- **Done criteria:** Clean, low-noise bright hand image at 30+ FPS with `getDetectInput` overhead `< 1 ms`.

### Stage 4: Inference Backend Optimization (Only If `detectAvgMs > 25 ms`)
- **Goal:** Ensure ML hand-landmark inference itself sustains 30–60 FPS on any Windows GPU/CPU.
- **Tasks:**
  - If Stage 1 telemetry shows MediaPipe WebGL/WASM `detectAvgMs` is the bottleneck on certain GPUs/drivers, evaluate `onnxruntime-node` (DirectML `DmlExecutionProvider`) or WebGPU/MediaPipe task worker decoupling (`OffscreenCanvas` / WebWorker so UI + camera frame pump never block ML inference).

### Stage 5: Cross-Device Verification & Release
- **Tasks:**
  - Verify `npm test` (gesture engine suite).
  - Verify macOS arm64 build + smoke test (`nutOk=true`, unchanged 30+ FPS behavior).
  - Verify Windows x64 GitHub Actions build (`npm run dist:win` with any native N-API prebuild/MSVC build step verified in `.github/workflows/release.yml`).
  - Verify on target Windows hardware in dim room: `camFps >= 28`, `fps >= 28`, bright preview, clean hand landmarks, accurate pinch/drag/scroll.

---

## 7. Multi-Agent Continuity Protocol

If an agent approaches context or rate limits:
1. **Update this file (`docs/PHASE5-WINDOWS-30FPS.md`) and `docs/PROGRESS.md` BEFORE stopping**, moving completed items, pasting observed test/telemetry numbers, and recording exact file/line edits made.
2. **Never delete or weaken macOS paths** (`isMacPlatform`, `process.platform === 'darwin'`). Gate Windows capture/shader/native modules cleanly.
3. **Run `npm test` after every code change** and never mark a stage complete without observed verification output.
4. **Commit small, testable stages** (Stage 1 diagnostics → Stage 2 native camera control → Stage 3 GPU 3DNR shader) rather than bundling unverified rewrites.
