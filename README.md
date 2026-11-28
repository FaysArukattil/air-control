<p align="center">
  <img src="build/icon.png" alt="Air Control logo" width="120" height="120">
</p>

<h1 align="center">Air Control</h1>

<p align="center">
  Control your Mac or Windows PC with hand gestures, using only your webcam.
</p>

<p align="center">
  <a href="https://github.com/FaysArukattil/air-control/releases/latest"><img src="https://img.shields.io/github/v/release/FaysArukattil/air-control?style=flat-square&color=0a84ff" alt="Latest Release"></a>
  <a href="https://github.com/FaysArukattil/air-control/releases"><img src="https://img.shields.io/github/downloads/FaysArukattil/air-control/total?style=flat-square&color=30d158" alt="Downloads"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue?style=flat-square" alt="MIT License"></a>
  <img src="https://img.shields.io/badge/platforms-Windows%20%7C%20macOS-lightgrey?style=flat-square" alt="Platforms: Windows and macOS">
  <img src="https://img.shields.io/badge/Open%20Source-100%25-brightgreen?style=flat-square" alt="Open Source">
  <img src="https://img.shields.io/badge/processing-100%25%20on--device-0a84ff?style=flat-square" alt="100% on-device">
  <a href="https://github.com/FaysArukattil/air-control/stargazers"><img src="https://img.shields.io/github/stars/FaysArukattil/air-control?style=flat-square" alt="GitHub Stars"></a>
  <a href="https://www.buymeachai.in/faysarukattil"><img src="https://img.shields.io/badge/Buy%20Me%20a%20Chai-%E2%98%95-ff9f0a?style=flat-square" alt="Buy Me a Chai"></a>
</p>

<p align="center">
  <a href="#download">Download</a> ·
  <a href="#-easiest-install-10-seconds-no-security-warnings">One-line install</a> ·
  <a href="#manual-install">Manual install</a> ·
  <a href="#gestures">Gestures</a> ·
  <a href="#privacy">Privacy</a> ·
  <a href="#troubleshooting--faq">FAQ</a> ·
  <a href="#support-the-project">Support</a> ·
  <a href="#run-from-source-developers">Developers</a>
</p>

---

## Demo

<!-- TODO: Record a short GIF or WebP of Air Control in action and save it at docs/demo.gif, then uncomment the line below: -->
<!-- <p align="center"><img src="docs/demo.gif" alt="Air Control hand gesture demo" width="640"></p> -->

*Demo GIF coming soon — place your recording at `docs/demo.gif`.*

---

## Download

<p align="center">
  <a href="https://github.com/FaysArukattil/air-control/releases/latest/download/Air-Control-Setup.exe">
    <img src="https://img.shields.io/badge/Download%20for%20Windows-0078D6?style=for-the-badge&logo=windows&logoColor=white" alt="Download for Windows">
  </a>
  &nbsp;&nbsp;
  <a href="https://github.com/FaysArukattil/air-control/releases/latest/download/Air-Control-mac-arm64.dmg">
    <img src="https://img.shields.io/badge/Download%20for%20Mac-111216?style=for-the-badge&logo=apple&logoColor=white" alt="Download for Mac">
  </a>
</p>

<p align="center">
  <sub>
    <strong>Windows:</strong> Windows 10/11 · 64-bit · Intel &amp; AMD
    &nbsp;&nbsp;|&nbsp;&nbsp;
    <strong>Mac:</strong> macOS · Apple Silicon M1 or newer
  </sub>
  <br>
  <sub>
    <a href="https://github.com/FaysArukattil/air-control/releases">All releases &amp; changelog</a>
    &nbsp;·&nbsp;
    Which Mac do you have? Open <strong>Apple menu () → About This Mac</strong> — look for <strong>Apple M...</strong>
  </sub>
</p>

---

## ⚡ Easiest install (10 seconds, no security warnings)

### macOS (Apple Silicon)
Press **⌘ + Space**, type **Terminal**, press **Enter**, paste this command, and press **Enter**:

```bash
curl -fsSL https://raw.githubusercontent.com/FaysArukattil/air-control/main/install-mac.sh | bash
```

### Windows (64-bit)
Press the **Windows** key, type **PowerShell**, press **Enter**, paste this command, and press **Enter**:

```powershell
irm https://raw.githubusercontent.com/FaysArukattil/air-control/main/install-windows.ps1 | iex
```

Both scripts are short and readable in this repo ([install-mac.sh](install-mac.sh), [install-windows.ps1](install-windows.ps1)) so you can check exactly what they do before running them.

---

## Free & 100% Open Source

Air Control is **free forever** — no ads, no accounts, no tracking, and no telemetry. The source is public under the **MIT license**: free to use, copy, modify and share, including commercially — just keep the copyright notice (provided as-is, with no warranty). Anyone can read, audit, fork, or modify the code.

The hand-tracking model (`hand_landmarker.task`) is bundled inside the installer and everything runs locally on-device with no background runtime network requests. *(Only `npm install` during developer setup fetches the model if missing, and the optional Chai link opens in your browser only if you click it.)*

---

## Manual install

If you downloaded the `.exe` or `.dmg` directly from the buttons above:

<details>
<summary><strong>Windows (Air-Control-Setup.exe)</strong></summary>

1. Download and run **`Air-Control-Setup.exe`** (installs per-user with no administrator prompt and adds desktop & Start Menu shortcuts).
2. If **Windows SmartScreen** shows *"Windows protected your PC"*:
   - Click **More info** → **Run anyway**.
   - *Why does this appear?* Paid Windows code-signing certificates cost hundreds of dollars per year. Air Control's code is public and release installers are built directly from this source by GitHub Actions.
3. Launch **Air Control** and allow webcam access if prompted.

</details>

<details>
<summary><strong>macOS Apple Silicon (Air-Control-mac-arm64.dmg)</strong></summary>

1. Open **`Air-Control-mac-arm64.dmg`** and drag **Air Control** into your **Applications** folder. Always open it from **Applications**, not from the mounted `.dmg`.
2. On first launch, because the build is unsigned (no paid Apple Developer account):
   - If macOS says *"“Air Control” Not Opened — Apple could not verify..."*, click **Done**, then open **System Settings → Privacy & Security**, scroll down, and click **Open Anyway** *(available for about an hour after you try opening it; right-click → Open no longer works on macOS Sequoia and later)*.
   - If macOS says *"Air Control is damaged and can't be opened"*, clear the browser download attribute in Terminal:
     ```bash
     xattr -cr "/Applications/Air Control.app"
     ```
     Then open **Air Control** again from **Applications**.
3. Grant **Camera** and **Accessibility** (**System Settings → Privacy & Security → Accessibility**) when prompted, then restart **Air Control**.

</details>

---

## Features

- **Hands-free cursor & clicks** — steer smoothly with your open palm, pinch thumb + index to left-click or drag, and tap thumb + pinky to right-click.
- **Clutch / pause** — close your hand into a fist to "lift the mouse" and reposition your arm without moving the pointer.
- **Built-in interactive practice simulator** — learn all gestures step by step right inside the app without moving your real OS cursor.
- **System volume & brightness** — adjust sound and screen brightness with thumb tilts (each can be toggled off independently in Settings).
- **Reels & page scrolling** — step through Instagram Reels, YouTube Shorts, TikTok, or Snapchat Spotlight with V-sign / Rock-sign, or scroll continuously on regular web pages.
- **Tunable sensitivity & always-on-top** — adjust cursor sensitivity (`0.3×–2.5×`) with a one-click **Reset to Defaults**.

---

## Gestures

| Gesture | Action |
|---|---|
| 🖐️ Open palm | Move cursor (tracks palm center to avoid finger jitter) |
| ✊ Closed fist (thumb tucked) | Pause cursor ("lift the mouse" to reposition your hand) |
| 🤏 Thumb + Index pinch (quick tap) | Left click (presses on pinch, releases on open) |
| 🤏 Thumb + Index pinch (hold ≥ 300 ms & move) | Drag — resize windows, select text, move items |
| 🤙 Thumb + Pinky pinch (quick tap) | Right click (context menu) |
| 👍 / 👎 Fist + straight thumb up/down | Volume up / down *(toggleable in Settings)* |
| 🤙 Shaka (thumb + pinky out), tilt up/down | Brightness up / down *(toggleable in Settings)* |
| ✌️ V-sign (index + middle up), hold ~0.2 s | Next reel / scroll down |
| 🤘 Rock-sign (index + pinky up), hold ~0.2 s | Previous reel / scroll up |
| Hand leaves camera view | Safely releases any held mouse button |

*(Thumb + middle or ring finger pinches are intentionally ignored so relaxed fingers don't misfire clicks.)*

### Gesture priority

1. **Active Click / Drag / Right Click** — an active pinch locks out thumb poses and reels; a tight fist blocks accidental pinches.
2. **Volume / Brightness** — active thumb tilt poses freeze the cursor and block reels, clutch, and pinches.
3. **Reels / Scroll** — V-sign / Rock-sign freezes the cursor briefly and blocks new pinches.
4. **Pause (Clutch)** — closed fist freezes the cursor so you can reposition your hand freely.
5. **Move Cursor** — open palm steers the pointer.

### Using reels

1. Click the reel or short video once so the browser or app window has focus.
2. Hold a **V-sign** (index + middle up, ring + pinky folded) for ~0.2 s → **Next reel**.
3. Hold a **Rock-sign** (index + pinky up, middle + ring folded) for ~0.2 s → **Previous reel**.
4. Relax your hand or change pose before triggering the next step. On normal web pages (detected automatically from the active window title), holding the pose scrolls continuously.

### Tips for best results

- Sit **40–70 cm** from the webcam with front lighting on your hand.
- Keep your palm roughly facing the camera at a comfortable, neutral angle.
- Use a **closed fist** anytime your arm reaches the edge of the camera frame to pause and recenter.

---

## How it works

- **Electron** hosts the desktop window and a local `127.0.0.1` loopback server for renderer assets and WASM files.
- **MediaPipe Hand Landmarker** runs 100% on-device in the renderer (`GPU` with automatic `CPU` fallback) to track 21 3D hand landmarks per frame.
- **`@nut-tree-fork/libnut`** translates pure JS gesture events from [`renderer/gestures.mjs`](renderer/gestures.mjs) into real OS mouse and keyboard input on Windows and macOS.

---

## Performance

Measured locally on Apple Silicon (`macOS`, `640×480` webcam, GPU delegate):

- **Fast startup:** app window appears in `~0.4 s`, MediaPipe loads and warms up while the camera opens (`~0.9–1.2 s`), and first-frame detection finishes in `~21 ms`.
- **Smooth tracking:** steady-state tracking runs at `~14.5 ms` per frame (`~0.1 ms` JS/overlay overhead) and automatically falls back to `CPU` if a system lacks WebGL/GPU support.
- **Lightweight footprint:** ~92 MiB macOS `.dmg` download (originals compressed with lazy-loaded animations and bundled on-device model).

For best responsiveness: sit **40–70 cm** from the webcam with soft front lighting, close heavy GPU apps if tracking stutters, and disable Sound/Brightness gestures in Settings if you don't use them. See [docs/PERFORMANCE.md](docs/PERFORMANCE.md) for the full benchmark breakdown.

---

## Privacy

- **100% local processing:** webcam frames are processed in memory on your device and are never recorded, stored, or uploaded.
- **Zero runtime network calls:** `hand_landmarker.task` is bundled inside the app; only developer setup (`npm install`) fetches the model from MediaPipe if missing, and external links open only when clicked.
- **No accounts, analytics, or telemetry:** settings stay locally in Electron's `localStorage`.

---

## Troubleshooting / FAQ

- **macOS says *"“Air Control” Not Opened — Apple could not verify..."*:** Click **Done** (not Move to Bin), open **System Settings → Privacy & Security → Security → Open Anyway**, or use the [one-line Mac installer](#-easiest-install-10-seconds-no-security-warnings).
- **macOS says *"Air Control is damaged and can't be opened"*:** Open **Terminal** and run `xattr -cr "/Applications/Air Control.app"`, then reopen from **Applications**.
- **Cursor doesn't move on Mac:** Open **System Settings → Privacy & Security → Accessibility** and enable **Air Control**, then restart the app. *If you updated Air Control, select the old entry, click `-` to remove it, click `+` to re-add `/Applications/Air Control.app`, and restart.*
- **Camera not working / black preview:** Ensure no other app exclusively holds the webcam, and enable Camera access for **Air Control** in OS privacy settings.
- **Must run from `/Applications` (Mac):** Drag **Air Control.app** into `/Applications` before opening; launching from inside the read-only `.dmg` triggers Gatekeeper and permission issues.
- **Can't control admin windows on Windows:** Windows UIPI blocks non-elevated apps from controlling elevated (*Run as Administrator*) windows.
- **Laggy or jittery tracking:** Add soft front lighting, sit 40–70 cm from the lens, avoid strong backlighting, and adjust **Sensitivity** (or turn off Sound/Brightness gestures in Settings if unused).
- **Antivirus / SmartScreen false positives:** Unsigned open-source binaries commonly trigger reputation warnings until signed with expensive commercial certificates. Releases are compiled transparently via GitHub Actions, and you can build from source locally.
- **How to collect Mac diagnostics:** See [docs/MAC-DEBUG.md](docs/MAC-DEBUG.md) for the exact diagnostic commands to attach to a bug report.

---

## Support the project

Air Control is free and open source. If it's useful to you, you can support its development:

<p align="center">
  <a href="https://www.buymeachai.in/faysarukattil">
    <img src="https://img.shields.io/badge/☕_Buy_me_a_chai-FF9F0A?style=for-the-badge" alt="☕ Buy Me a Chai">
  </a>
</p>

Starring and sharing the repository also helps a lot!

---

## Run from source (developers)

```bash
git clone https://github.com/FaysArukattil/air-control.git
cd air-control
npm install        # ensures models/hand_landmarker.task is present
npm start          # launch Electron app
npm test           # run gesture-engine unit tests (no camera required)
```

### Build installers locally

```bash
npm run dist:win   # builds dist/Air-Control-Setup.exe (Windows x64 NSIS)
npm run dist:mac   # builds dist/Air-Control-mac-arm64.dmg (macOS Apple Silicon)
```

See [docs/RELEASING.md](docs/RELEASING.md) for the GitHub Actions release workflow.

---

## Contributing

Contributions are welcome! See [CONTRIBUTING.md](CONTRIBUTING.md) for setup instructions, PR guidelines, and bug reports.

## License

[MIT License](LICENSE) — free to use, copy, modify and share, including commercially. Just keep the copyright notice. Provided as-is, with no warranty. See also [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Acknowledgements

- [Google MediaPipe](https://developers.google.com/mediapipe) — Hand Landmarker on-device ML model
- [Electron](https://www.electronjs.org/) — Cross-platform desktop runtime
- [nut.js / libnut](https://nutjs.dev/) (`@nut-tree-fork/libnut`) — Native mouse and keyboard automation
