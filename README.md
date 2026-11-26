# Air Control

Control your Mac or Windows PC with hand gestures, using only the webcam.
Electron + MediaPipe Hand Landmarker (on-device, nothing leaves your machine) + nut.js for real mouse/keyboard input.

## Run

```bash
npm install        # also downloads models/hand_landmarker.task (~7 MB)
npm start
npm test           # gesture-engine tests, no camera needed
```

If the model download is blocked, run `npm run model` later or save
https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task
as `models/hand_landmarker.task`.

**macOS:** grant Camera, and Accessibility (System Settings > Privacy & Security > Accessibility), then restart the app.
**Windows:** no extra permissions. Windows may not let you control an elevated (admin) window from a non-admin app.

## Gestures

| Gesture | Action |
|---|---|
| ☝️ Point with index finger | Cursor follows your fingertip |
| 🤏 Tap thumb + index quickly | Left click |
| ✊ Hold thumb + index pinched, then move | Drag — press-and-hold, resize windows, select text |
| 🤲 Pinch with BOTH hands, move apart/together | Resize — two-hand window scaling |
| ✌️ V sign (index + middle up), hold ~0.2 s | Next reel (Down arrow key) |
| 🤘 Rock sign (index + pinky up), hold ~0.2 s | Previous reel (Up arrow key) |
| 🤏 Thumb + pinky, move hand up/down | Smooth scroll (mouse wheel) |
| 🖐️ Open palm held ~1 s | Pause / resume control (so reaching for coffee does nothing) |
| ✊ Fist / curled index | Cursor parked (idle, nothing happens) |
| Hand leaves the camera | Any held button is released (safety) |

### Gesture priority (higher wins, lower ones are locked out)

1. **Resize** — two hands, both pinching
2. **Pause/Resume** — open palm held ~1 second
3. **Scroll / Reels** — thumb + pinky pinch (scroll) or the index+middle reel pose (reels); they are mutually exclusive
4. **Drag** — pinch held long (>320 ms) or moved far
5. **Click** — quick pinch tap (released before drag threshold)
6. **Point** — index finger extended, cursor follows
7. **Idle** — anything else

This strict priority order means gestures **never interfere with each other**: you can't accidentally click while scrolling, can't scroll while pausing, etc.

Tips: sit 40-70 cm from the camera, light your hand from the front, keep the camera at a roughly neutral angle.
Reels: click the reel video once so it has focus. See "Using reels" below. In Settings you can switch from arrow keys to mouse wheel if a site ignores arrows, and tune "Reel distance".

## Using reels

1. Click the reel video once so the browser has focus.
2. Hold a **V sign** (index + middle up, ring + pinky folded) for about 0.2 s = **next reel**. A progress bar fills, then it fires once.
3. Hold a **rock sign** 🤘 (index + pinky up, middle + ring folded) = **previous reel**.
4. Change your hand shape (relax, point, etc.) to re-arm, then repeat. No hand movement is needed, so there is no "way back" that can trigger the opposite reel, and it works at any hand angle.

Tune "Reel hold (ms)" in Settings (lower = faster, higher = fewer accidental triggers). The pointer is locked while a reel pose is held.