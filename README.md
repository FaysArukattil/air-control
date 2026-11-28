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
  <img src="https://img.shields.io/badge/platforms-Windows%20%7C%20macOS-lightgrey?style=flat-square" alt="Platforms: Windows | macOS">
  <img src="https://img.shields.io/badge/Open%20Source-100%25-brightgreen?style=flat-square" alt="Open Source">
  <img src="https://img.shields.io/badge/processing-100%25%20on--device-0a84ff?style=flat-square" alt="100% on-device">
  <a href="https://github.com/FaysArukattil/air-control/stargazers"><img src="https://img.shields.io/github/stars/FaysArukattil/air-control?style=flat-square" alt="GitHub Stars"></a>
  <a href="https://www.buymeachai.in/faysarukattil"><img src="https://img.shields.io/badge/Buy%20Me%20a%20Chai-%E2%98%95-ff9f0a?style=flat-square" alt="Buy Me a Chai"></a>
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
    <strong>Mac:</strong> macOS · Apple Silicon M1/M2/M3/M4
  </sub>
  <br>
  <sub>
    <a href="https://github.com/FaysArukattil/air-control/releases">All releases &amp; changelog</a>
    &nbsp;·&nbsp;
    Not sure which Mac you have? Open <strong>Apple menu () → About This Mac</strong> — look for <strong>Chip: Apple M...</strong>
  </sub>
</p>

---

## Free & 100% Open Source

Air Control is **free forever**—no ads, no accounts, no tracking, and no telemetry. The full source code is public under the [MIT License](LICENSE), so anyone can read, audit, fork, and modify it. The model is bundled with the app and all hand tracking runs locally on your machine with zero runtime network requests.

---

## Install

<details>
<summary><strong>Windows (Air-Control-Setup.exe)</strong></summary>

1. Download **`Air-Control-Setup.exe`** from the button above.
2. Double-click the installer (it installs per-user with no administrator prompt needed and creates desktop & Start Menu shortcuts).
3. If **Windows SmartScreen** shows *"Windows protected your PC"*:
   - Click **More info**
   - Click **Run anyway**
   - *Why does this appear?* Paid Windows code-signing certificates cost hundreds of dollars per year. Air Control's code is completely public and every release installer is built directly from this repository by GitHub Actions.
4. Launch **Air Control** and allow webcam access if prompted.

</details>

<details>
<summary><strong>macOS Apple Silicon (Air-Control-mac-arm64.dmg)</strong></summary>

1. Download **`Air-Control-mac-arm64.dmg`** from the button above (requires an Apple Silicon M1/M2/M3/M4 Mac).
2. Open the `.dmg` and drag **Air Control** into your **Applications** folder.
3. On first launch, because the app is unsigned (no paid Apple Developer certificate):
   - If macOS says *"“Air Control” Not Opened — Apple could not verify “Air Control” is free of malware..."*, click **Done**, open **System Settings → Privacy & Security**, scroll down to **Security**, and click **Open Anyway** (then **Open Anyway** again and enter your password / Touch ID).
   - Alternatively (or if macOS says *"Air Control is damaged and can't be opened"*), open **Terminal** and clear the download quarantine attribute:
     ```bash
     xattr -cr "/Applications/Air Control.app"
     ```
     Then open **Air Control** again.
4. Grant **Camera** and **Accessibility** permissions (**System Settings → Privacy & Security → Accessibility**) when prompted, then restart the app so cursor and keyboard control can take effect.

</details>

---

## Features

- **Hands-free cursor & clicks** — steer smoothly with your open palm, pinch thumb + index to left-click or drag, and tap thumb + pinky to right-click.
- **Clutch / pause** — close your hand into a fist to "lift the mouse" and reposition your arm without moving the pointer.
- **Built-in interactive practice simulator** — learn all 7 gestures step by step right inside the app without moving your real OS cursor.
- **System volume & brightness** — adjust sound and screen brightness with thumb tilts (each can be toggled off independently in Settings).
- **Reels & page scrolling** — step through Instagram Reels, YouTube Shorts, TikTok, or Snapchat Spotlight with V-sign / Rock-sign, or scroll continuously on regular pages.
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

1. Click the reel or short video once so the browser/app window has focus.
2. Hold a **V-sign** (index + middle up, ring + pinky folded) for ~0.2 s → **Next reel**.
3. Hold a **Rock-sign** (index + pinky up, middle + ring folded) for ~0.2 s → **Previous reel**.
4. Relax your hand or change shape to re-arm before triggering the next step. On normal web pages (detected automatically from the active window title), holding the pose continues scrolling smoothly.

### Tips for best results

- Sit **40–70 cm** from the webcam with front lighting on your hand.
- Keep your palm roughly facing the camera at a comfortable, neutral angle.
- Use a **closed fist** anytime your arm reaches the edge of the camera frame to pause and recenter.

---

## How it works

- **Electron** hosts the desktop window and a local `127.0.0.1` loopback server for renderer assets and WASM files.
- **MediaPipe Hand Landmarker** runs 100% on-device in the renderer (`GPU` with automatic `CPU` fallback) to extract 21 3D hand landmarks per frame.
- **`@nut-tree-fork/nut-js`** translates pure JS gesture events from `renderer/gestures.mjs` into native OS mouse and keyboard input on Windows and macOS.

---

## Privacy

- **100% local processing:** webcam frames are analyzed in memory on your device and are never saved, recorded, or uploaded anywhere.
- **No external runtime network requests:** the `hand_landmarker.task` model is bundled inside the installer (external download only occurs during developer `npm install` if the model file is missing).
- **No accounts, analytics, or telemetry:** settings are stored only locally in the app's `localStorage`.

---

## Troubleshooting / FAQ

- **Camera not detected / black preview:** Ensure no other app is exclusively locking the webcam, and grant Camera access to Air Control in OS privacy settings.
- **Cursor doesn't move on macOS:** Open **System Settings → Privacy & Security → Accessibility**, enable **Air Control**, and restart the app.
- **Can't control admin windows on Windows:** Windows UIPI blocks non-elevated apps from sending input to elevated (Run as Administrator) windows.
- **Laggy or jittery tracking:** Improve front lighting, keep your hand 40–70 cm from the lens, and avoid bright backlighting behind you. You can also adjust **Sensitivity** or disable **Sound / Brightness gestures** in Settings if you don't use them.
- **Antivirus / SmartScreen / Gatekeeper warning:** Releases are unsigned open-source builds compiled directly by GitHub Actions; follow the [Install](#install) steps above or inspect/build from source yourself.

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
npm install        # runs postinstall to ensure models/hand_landmarker.task is present
npm start          # launch Electron app
npm test           # run gesture-engine unit tests (no camera required)
```

If the model download during `npm install` is blocked, run `npm run model` later or download `hand_landmarker.task` manually from Google's MediaPipe storage into `models/hand_landmarker.task`.

### Build installers locally

```bash
npm run dist:win   # builds dist/Air-Control-Setup.exe (Windows x64 NSIS)
npm run dist:mac   # builds dist/Air-Control-mac-arm64.dmg (macOS Apple Silicon)
```

See [docs/RELEASING.md](docs/RELEASING.md) for the GitHub Actions tag-and-release workflow.

---

## Contributing

Contributions are welcome! See [CONTRIBUTING.md](CONTRIBUTING.md) for setup, PR guidelines, and bug report instructions.

## License

MIT — see [LICENSE](LICENSE).

## Acknowledgements

- [Google MediaPipe](https://developers.google.com/mediapipe) — Hand Landmarker on-device ML model
- [Electron](https://www.electronjs.org/) — Cross-platform desktop runtime
- [nut.js](https://nutjs.dev/) (`@nut-tree-fork/nut-js`) — Native mouse and keyboard automation
