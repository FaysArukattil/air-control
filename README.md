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
| ✌️ Index + middle up (ring + pinky curled), hold ~¼ s, then tilt index finger **down** | Next reel (Down arrow key) |
| ✌️ Same pose, tilt index finger **up** past the middle | Previous reel (Up arrow key) |
| 🤏 Thumb + pinky, move hand up/down | Smooth scroll (mouse wheel) |
| 🖐️ Open palm held ~1 s | Pause / resume control (so reaching for coffee does nothing) |
| ✊ Fist / curled index | Cursor parked (idle, nothing happens) |
| Hand leaves the camera | Any held button is released (safety) |

### Gesture priority (higher wins, lower ones are locked out)

1. **Resize** — two hands, both pinching
2. **Pause/Resume** — open palm held ~1 second
3. **Scroll / Reels** — thumb + pinky (scroll) or the index+middle reel pose; scroll and reels are mutually exclusive
4. **Drag** — pinch held long (>320 ms) or moved far
5. **Click** — quick pinch tap (released before drag threshold)
6. **Point** — index finger extended, cursor follows
7. **Idle** — anything else

This strict priority order means gestures **never interfere with each other**: you can't accidentally click while scrolling, can't scroll while pausing, etc.

Tips: sit 40-70 cm from the camera, light your hand from the front, keep the camera at a roughly neutral angle.
Reels: click the reel video once so it has focus. The pink marker on the camera view shows your tilt: it must reach either end to fire, then return to the middle before the next reel (0.7 s minimum gap). The cursor stays still while you hold the pose. In Settings you can switch from arrow keys to mouse wheel if a site ignores arrows, and tune "Reel tilt" (lower = more sensitive).

## How it works

```
camera -> MediaPipe (21 landmarks × 2 hands) -> GestureEngine -> IPC -> nut.js -> OS cursor / keys
           renderer/app.js                      renderer/gestures.mjs   main.js
```

`renderer/gestures.mjs` is pure JavaScript with no dependencies, which is where the feel lives:

- **One Euro filter** smoothing: steady when slow, no lag when fast.
- **Active zone**: a small box in front of the camera maps to the whole screen, mirrored, so you don't need big arm movements.
- **Pinch hysteresis** (close at 0.28, open at 0.45 of palm length): no flicker, works at any distance.
- **Click rollback**: the fingertip drifts while you pinch, so the click lands where the cursor was ~130 ms earlier.
- **Tap vs hold**: released before 320 ms and without moving = click; hold or move = drag (mouse down) until release.
- **Two-hand resize**: both hands pinching, tracks distance between index fingertips and emits resize deltas.
- **Palm toggle**: all five fingers extended for ~1 s toggles pause/resume — blocked from all other gestures.
- **Swipe detection**: needs the two-finger pose held 150 ms, then fast mostly-vertical travel. After a swipe the hand must come to rest before the next one counts, so the return stroke is ignored.
- **Strict priority chain**: each gesture level completely blocks everything below it, so no cross-talk between gestures.

## Known limits

- Two hands, one camera. Fine work (small buttons) is harder than with a mouse; raise "Smoothing" if shaky.
- Electron needs the window open to track (it can sit in a corner, always on top). It runs unthrottled in the background.
- Wayland (Linux) blocks synthetic input; not supported.
- Not yet: right click, double click, zoom, multi-monitor, a tray icon. These are easy next additions in `gestures.mjs` and `main.js`.

## Reference projects looked at

- murfidya/HandGesture-Mouse (One Euro filter, pinch thresholds, mouse-up on hand loss)
- ignuicould/Python-Mouse-Controller and yunwoong7/virtual-mouse (pinch/point basics)
- adi-kernelx/Virtual-Mouse (click cooldown, scroll deadzone ideas)

Those are Python + PyAutoGUI; this one reuses their gesture ideas in a desktop app you can package for both OSes (`npm run dist`).
