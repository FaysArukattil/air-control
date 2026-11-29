// Gesture engine: turns MediaPipe hand landmarks into mouse intents.
// Pure JS, no DOM, no Electron, so it runs in the renderer AND in Node tests.
//
//   MOVE      the PALM (wrist + 4 knuckles).
//   CLUTCH    make a FIST (thumb tucked) = "lift the mouse".
//   LEFT      thumb + INDEX pinch  -> mouse DOWN, release -> UP
//   RIGHT     thumb + PINKY pinch, quick tap -> right click
//   REELS     V sign held = next; rock sign held = previous. One step in reels, keeps scrolling in normal pages (decided in main.js).
//   (Thumb + middle / ring pinch does nothing on purpose; it is also blocked from becoming a left click.)
//   VOLUME    FIST with thumb out, thumb up = louder, thumb down = quieter.
//   BRIGHT    SHAKA (thumb + pinky out), thumb up = brighter, thumb down = dimmer.
//
// Landmarks are MediaPipe's 21 points, normalized 0..1 in the camera image:
//   0 wrist | 2 thumb mcp | 4 thumb tip | 5/9/13/17 knuckles | 8/12/16/20 index/middle/ring/pinky tips

// Depth (z) counts, but less than x/y because MediaPipe's z is noisy. It is what makes pinches and curls
// readable when the hand is turned or pointing toward the camera (the 2D picture alone then lies).
const Z_WEIGHT = 0.6;
const dist = (a, b, asp, zw = Z_WEIGHT) => Math.hypot((a.x - b.x) * asp, a.y - b.y, ((a.z || 0) - (b.z || 0)) * asp * zw);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export const DEFAULTS = {
  // cursor mapping: camera active zone -> full screen (smaller zone = less arm travel)
  sensitivity: 1.0,
  zoneHalfW: 0.18,
  zoneHalfH: 0.13,
  // One Euro smoothing. Lower minCutoff = steadier when slow.
  minCutoff: 0.8,
  beta: 0.015,
  // Stillness: the cursor ignores target changes smaller than this (screen px).
  deadzonePx: 9,
  resync: 0,               // 0 = pure relative/clutch behaviour (offset is kept)
  edgePull: 1,             // hand past the zone edge and still moving outward: spend the leftover offset (1 = cursor moves 2x there, 0 = off)
  // pinch = thumb tip <-> fingertip distance divided by palm length
  pinchClose: 0.30,        // was 0.22: fingertips no longer have to touch perfectly
  pinchOpen: 0.45,         // was 0.52: fingers parting a little ends the press, so taps never get 'stuck' into a drag
  pinchFreeze: 0.46,
  pinchMargin: 0.05,
  pinchConfirmFrames: 2,
  releaseConfirmFrames: 2,
  dragReleaseFrames: 3,    // while dragging, parting needs 3 frames, so one noisy frame can't drop the item
  dragHoldMs: 300,         // drag needs the pinch held at least this long ...
  dragMovePx: 45,          // ... AND the hand to actually move this far while held. Just staying (even long) never drags.
  rightClickMaxMs: 900,
  // reels
  reelExtend: 1.45,
  reelExtendStay: 1.10,
  reelCurl: 1.25,
  reelCurlStay: 1.45,
  reelThumbMin: 0.30,
  reelThumbStay: 0.15,
  reelHoldMs: 220,
  reelCooldownMs: 500,
  reelRepeatMs: 45,        // after firing, while the pose stays held, send a 'reelHold' tick this often (continuous page scroll)
  reelDropMs: 150,
  reelFreezeMs: 120,
  // fist (clutch)
  fistEnter: 1.30,         // was 1.10: a loose fist counts, no need to clench
  fistExit: 1.55,
  fistTight: 1.10,         // strict curl, only used to stop a fist from turning into a click
  fistFrames: 3,
  glitchJump: 0.10,
  glitchMaxFrames: 3,
  freezeMs: 120,
  lostGraceMs: 200,
  // thumb gestures: FIST + thumb = volume, SHAKA + thumb = brightness. Thumb up = raise, down = lower.
  volumeEnabled: true,
  brightnessEnabled: true,
  thumbExtend: 0.48,       // thumb tip <-> index knuckle (palm lengths) to START ...
  thumbExtendStay: 0.36,   // ... and to KEEP the pose
  thumbStraight: 0.88,     // thumb straightness (tip-to-base / bone length sum) to start ...
  thumbStraightStay: 0.78, // ... and to keep
  thumbTilt: 0.42,         // thumb direction: sin of its angle above/below horizontal to start ...
  thumbTiltStay: 0.22,     // ... and to keep (so it holds while your hand wobbles)
  shakaCurl: 1.50,         // index/middle/ring must be curled below this (relative to knuckle distance) ...
  shakaCurlStay: 1.70,     // ... and below this once active
  shakaExtend: 1.28,       // pinky must be above this ...
  shakaExtendStay: 1.12,   // ... and above this once active
  // VOLUME (fist + thumb) accepts ONLY a proper thumbs-up / thumbs-down: thumb straight, clear of the fist and
  // pointing nearly straight up or down on screen (within ~30 deg of vertical). Sideways, diagonal and
  // "weird" thumbs are ignored.
  thumbFistExtend: 0.53,   // thumb tip clear of the index knuckle (palm lengths)
  thumbFistExtendStay: 0.45,
  thumbFistStraight: 0.948, // straight thumb (not bent at the joint)
  thumbFistLen: 0.35,      // thumb long enough on screen (not a short noisy stub)
  thumbFistTilt: 0.86,     // sin of angle above/below horizontal to START (0.86 = within ~31 deg of vertical)
  thumbFistTiltStay: 0.68, // ... and to KEEP (within ~47 deg), so it holds while the hand wobbles
  // Thumbs-DOWN is awkward to hold straight down, so it accepts a much wider angle than thumbs-up.
  thumbFistDownTilt: 0.45,     // START: thumb more than ~27 deg below horizontal
  thumbFistDownTiltStay: 0.30, // KEEP: more than ~17 deg below horizontal
  thumbFistHoldMs: 500,    // held steadily this long; any break before it starts cancels it
  volFistMs: 250,          // a fist must already be formed this long before a thumbs-up/down can start volume
  volDisarmMs: 400,        // opening the hand for this long resets that
  thumbHoldMs: 120,        // brightness (shaka): hold this long before it starts changing
  thumbDropMs: 260,        // pose may flicker this long
  thumbRate: 8,            // steps per second while held (1 step ~ 2 %)
  // Noise handling for the thumb gestures (volume / brightness). The defaults below keep the original, crisp-camera
  // behaviour (MacBook). WIN_TUNING (bottom of this block) switches on the noise-tolerant variant for typical webcams.
  thumbZWeight: Z_WEIGHT,  // depth weight used ONLY for thumb measurements (MediaPipe's z is the noisiest axis)
  thumbSmoothMs: 0,        // time constant of the low-pass applied to the thumb measurements (0 = off)
  thumbConfirmGraceMs: 0,  // a break shorter than this does not cancel a thumb pose that is still in its hold-to-confirm window
  // Noise handling for SHAPE measurements (finger ratios used by fist/shaka/reels). Mac defaults leave these off (0).
  // WIN_TUNING sets shapeZWeight and shapeSmoothMs to stabilise the ratios on jittery webcam z.
  shapeZWeight: Z_WEIGHT,  // z weight for ratio distances (0 = ignore z in ratios; default = same as cursor)
  shapeSmoothMs: 0,        // EMA time constant for the finger ratios used by fist/shaka shape tests (0 = off)
  // Reel grace window: a pose dropout shorter than this (ms) does not cancel the confirmation hold.
  // 0 = off (Mac); WIN_TUNING sets ~180ms so one noisy frame can't reset a reel that's nearly confirmed.
  reelConfirmGraceMs: 0,
  // Separate fist threshold for the volume pose (fistShape), so we can loosen volume detection on Windows
  // without touching the clutch fistEnter/fistExit that protect pinch/drag.
  // 0 = use fistEnter / fistExit (Mac behaviour).
  volFistEnter: 0,
  volFistExit: 0,
};

// Noise-tolerant profile for ordinary webcams (Windows laptops, USB cameras): per-frame landmark jitter there is several
// times larger than on a MacBook camera, which made the strict thumbs-up/down + shaka checks flicker and never confirm.
// Instead of loosening the pose shape a lot, this averages measurements over ~70-75 ms, trusts depth less,
// forgives short dropouts while a pose is being confirmed, and relaxes the thresholds a little.
export const WIN_TUNING = {
  // Thumb smoothing (volume + brightness)
  thumbZWeight: 0.2,
  thumbSmoothMs: 70,
  thumbConfirmGraceMs: 130,
  thumbFistExtend: 0.47,
  thumbFistExtendStay: 0.38,
  thumbStraight: 0.84,
  thumbStraightStay: 0.72,
  thumbFistLen: 0.30,
  thumbFistHoldMs: 380,
  thumbHoldMs: 100,
  thumbDropMs: 320,
  volFistMs: 200,
  // Shape smoothing: stabilises the finger ratios used by fistShape, shakaShape and reel pose checks.
  // On webcams the z axis is the noisiest; reducing zw to 0.2 and smoothing over ~75 ms prevents single
  // bad frames from resetting a pose that is otherwise being held correctly.
  shapeZWeight: 0.2,
  shapeSmoothMs: 50,
  // Reel grace: a pose dropout shorter than this does not cancel the reel hold-to-confirm window.
  reelConfirmGraceMs: 180,
  // Reel thresholds — loosened for webcam jitter while keeping reelExtend strictly > reelCurl
  // so closing fingers together into a fist can never satisfy both extended and curled at once.
  reelExtend: 1.38,       // was 1.45: index+middle/pinky must be extended to start (more tolerant)
  reelCurl: 1.28,         // was 1.25: ring/middle curled at or below this (keeps +0.10 gap below reelExtend)
  reelExtendStay: 1.05,   // was 1.10: once active, keeps the pose at this level
  reelCurlStay: 1.50,     // was 1.45: once active, the curl may relax a little
  reelThumbMin: 0.22,     // was 0.30: thumb check is lighter (webcam thumb ratios are noisy too)
  reelDropMs: 220,        // was 150: forgive dropouts up to 220ms
  reelHoldMs: 260,        // was 220: hold slightly longer to avoid accidental triggers
  // Separate fist threshold for the volume pose (not for clutch): loosened so a less-clenched fist
  // on a noisy webcam still counts. Clutch stays gated on fistEnter: 1.30 / fistExit: 1.55.
  volFistEnter: 1.42,     // was 0 → uses fistEnter (1.30); 1.42 = loose fist accepted for volume
  volFistExit: 1.65,      // was 0 → uses fistExit  (1.55); 1.65 = stays active through wobble
  // Thumbs-up / thumbs-down angle: slightly wider than Mac while still rejecting 35 deg diagonal and 108 deg sideways
  thumbFistDownTilt: 0.38,     // was 0.45: ~22 deg below horizontal (rejects 108 deg = 0.31)
  thumbFistTilt: 0.84,         // was 0.86: ~33 deg from vertical (rejects 35 deg = 0.82)
};

// Palm-centre anchor: none of these points move when fingers curl, hide, or pinch.
const ANCHOR_POINTS = [[0, 0.2], [5, 0.2], [9, 0.25], [13, 0.2], [17, 0.15]];
const FINGERS = [[8, 5], [12, 9], [16, 13], [20, 17]];   // [tip, mcp]

// ---------- One Euro filter (Casiez et al.) ----------
class LowPass {
  constructor() { this.y = null; }
  filter(x, a) { this.y = this.y === null ? x : a * x + (1 - a) * this.y; return this.y; }
}
const alphaFn = (cutoff, dt) => 1 / (1 + (1 / (2 * Math.PI * cutoff)) / dt);

class OneEuro {
  constructor(minCutoff, beta, dCutoff = 1.0) {
    this.minCutoff = minCutoff; this.beta = beta; this.dCutoff = dCutoff;
    this.x = new LowPass(); this.dx = new LowPass(); this.tPrev = null; this.xPrev = null;
  }
  filter(value, tSec) {
    if (this.tPrev === null) {
      this.tPrev = tSec; this.xPrev = value; this.x.filter(value, 1); this.dx.filter(0, 1);
      return value;
    }
    const dt = Math.max(tSec - this.tPrev, 1e-3);
    const rawDx = (value - this.xPrev) / dt;
    const edx = this.dx.filter(rawDx, alphaFn(this.dCutoff, dt));
    const cutoff = this.minCutoff + this.beta * Math.abs(edx);
    const out = this.x.filter(value, alphaFn(cutoff, dt));
    this.tPrev = tSec; this.xPrev = value;
    return out;
  }
}

// ---------- Engine ----------
export class GestureEngine {
  constructor(emit, screen, opts = {}) {
    this.emit = emit;
    this.screen = screen;            // {w, h} in OS screen coordinates
    this.o = { ...DEFAULTS, ...opts };
    this.debug = false;
    this.reacquireCf = null;
    this._reset();
    this.lost = true;
    this.lastSeen = -1e9;
  }

  configure(opts) {
    Object.assign(this.o, opts);
    for (const f of [this.fx, this.fy]) { f.minCutoff = this.o.minCutoff; f.beta = this.o.beta; }
    if (!this.o.volumeEnabled) {
      this.volArmed = false; this.volTuckSince = 0; this.volFistLast = 0;
      if (this.tpTarget === 'volume') {
        this.tpKey = false; this.tpTarget = null; this.tpDir = 0; this.tpAcc = 0;
      }
    }
    if (!this.o.brightnessEnabled && this.tpTarget === 'brightness') {
      this.tpKey = false; this.tpTarget = null; this.tpDir = 0; this.tpAcc = 0;
    }
  }

  _reset() {
    this.fx = new OneEuro(this.o.minCutoff, this.o.beta);
    this.fy = new OneEuro(this.o.minCutoff, this.o.beta);
    this.pos = null;
    this.lastPos = null;
    this.cf = null;
    this.cursor = null;
    this.off = { x: 0, y: 0 };
    this.kind = null;                // active pinch: 'left' | 'right' | null
    this.pinched = false;
    this.dragging = false;
    this.pressPos = null;
    this.pressT = 0;
    this.reelKind = null;
    this.reelSince = 0;
    this.reelLastSeen = 0;
    this.reelFired = false;
    this.reelLastFire = -1e9;
    this.reelLastTick = 0;
    this.volArmed = false; this.volTuckSince = 0; this.volFistLast = 0;
    this.tpKey = false; this.tpTarget = null; this.tpDir = 0;
    this.tpSince = 0; this.tpHold = 0; this.tpLast = 0; this.tpT = 0; this.tpAcc = 0;
    this.thumbF = null;              // smoothed thumb measurements (see thumbSmoothMs)
    this.thumbDbg = null;
    this.shapeF = null;              // smoothed shape (finger ratio) measurements (see shapeSmoothMs)
    this.reelDbg = null;
    this.candKind = null;
    this.pinchFrames = 0;
    this.openFrames = 0;
    this.fist = false;
    this.fistFrames = 0;
    this.freezeUntil = 0;
    this.lastAnchor = null;
    this.glitchFrames = 0;
  }

  _lostHand() {
    if (this.lost) return;
    if (this.kind === 'left') this.emit({ type: 'up' });   // never leave the button stuck down
    if (this.cf) this.reacquireCf = { x: this.cf.x, y: this.cf.y };
    this._reset();
    this.lost = true;
  }

  _emitCursor() {
    const x = Math.round(this.cf.x), y = Math.round(this.cf.y);
    if (this.cursor && this.cursor.x === x && this.cursor.y === y) return;
    this.cursor = { x, y };
    this.emit({ type: 'move', x, y });
  }

  // Move toward the target only once it leaves the dead zone (hand still => pointer still).
  // If the target lies off-screen, the cursor stops at the edge AND the overshoot is absorbed into the
  // offset, exactly like a real mouse pushed against the screen edge. Without this the offset could
  // grow so large that part of the screen became unreachable (the "invisible wall").
  _follow(target) {
    const W = this.screen.w - 1, H = this.screen.h - 1;
    const tx = clamp(target.x, 0, W), ty = clamp(target.y, 0, H);
    this.off.x += tx - target.x;
    this.off.y += ty - target.y;
    if (!this.cf) { this.cf = { x: tx, y: ty }; this._emitCursor(); return; }
    const dx = tx - this.cf.x, dy = ty - this.cf.y;
    const d = Math.hypot(dx, dy);
    const dz = this.o.deadzonePx;
    if (d <= dz) return;
    const k = (d - dz) / d;
    this.cf.x = clamp(this.cf.x + dx * k, 0, W);
    this.cf.y = clamp(this.cf.y + dy * k, 0, H);
    if (this.o.resync) { this.off.x *= 1 - this.o.resync; this.off.y *= 1 - this.o.resync; }
    this._emitCursor();
  }

  // The offset (cursor minus hand) is kept while you reposition with a fist / pinch, like lifting a mouse.
  // If the hand is already past the edge of the active zone and still moving outward while the offset
  // points the other way, spend that offset so "hand at the zone edge" means "cursor at the screen edge"
  // again. This guarantees the whole screen stays reachable without leaving the camera view.
  _edgePull(dx, dy) {
    const k = this.o.edgePull;
    if (!k || !this.pos) return;
    const W = this.screen.w - 1, H = this.screen.h - 1, p = this.pos, off = this.off;
    if (p.x < 0 && dx < 0 && off.x > 0) off.x = Math.max(0, off.x + dx * k);
    else if (p.x > W && dx > 0 && off.x < 0) off.x = Math.min(0, off.x + dx * k);
    if (p.y < 0 && dy < 0 && off.y > 0) off.y = Math.max(0, off.y + dy * k);
    else if (p.y > H && dy > 0 && off.y < 0) off.y = Math.min(0, off.y + dy * k);
  }

  _rebase() {
    if (this.cf) { this.off.x = this.cf.x - this.pos.x; this.off.y = this.cf.y - this.pos.y; }
  }

  _info(mode, extra = {}) {
    return { mode, enabled: true, palmProgress: 0, cursor: this.cursor, ...extra };
  }

  /**
   * @param hands  array of landmark arrays (each 21 {x,y}), single landmark array, or null/empty
   * @param t      timestamp in ms (monotonic)
   * @param aspect video width / height
   */
  update(hands, t, aspect = 4 / 3) {
    if (hands === null || hands === undefined) hands = [];
    if (hands.length && !Array.isArray(hands[0]) && hands[0] && typeof hands[0].x === 'number') {
      hands = [hands];
    }

    const o = this.o;
    if (hands.length === 0) {
      if (t - this.lastSeen > o.lostGraceMs) this._lostHand();
      return this._info('no hand', { present: false, anchor: 'none' });
    }
    this.lastSeen = t;
    this.lost = false;

    const lm = hands[0];
    const d = (i, j) => dist(lm[i], lm[j], aspect);
    // Palm size, robust to hand rotation: wrist->middle knuckle shrinks when the fingers point at the camera,
    // knuckle width shrinks when the hand is edge-on. Take whichever is currently larger.
    const hs = Math.max(d(0, 9), d(5, 17) * 1.2, 1e-4);
    const dI = d(4, 8) / hs, dM = d(4, 12) / hs, dR = d(4, 16) / hs, dP = d(4, 20) / hs;
    const ratios = FINGERS.map(([tip, mcp]) => d(0, tip) / Math.max(d(0, mcp), 1e-4));
    const curledAll = ratios.every((r) => r < o.fistEnter);
    const curledTight = ratios.every((r) => r < o.fistTight);

    // ---- Optional shape smoothing (Windows profile) ----
    // On noisy webcams the z axis makes per-frame ratios jump around thresholds.
    // shapeSmoothMs > 0 applies a low-pass EMA to the four finger ratios so a single bad frame
    // can't break a pose. The smoothed values are used ONLY for fistShape, shakaShape, and reel
    // pose checks. Clutch (curledAll/curledTight) and pinch distances keep the raw values.
    let ri, rm, rr, rp;
    if (o.shapeSmoothMs > 0) {
      const dS = (i, j) => dist(lm[i], lm[j], aspect, o.shapeZWeight);
      const rawRi = dS(0, 8) / Math.max(dS(0, 5), 1e-4);
      const rawRm = dS(0, 12) / Math.max(dS(0, 9), 1e-4);
      const rawRr = dS(0, 16) / Math.max(dS(0, 13), 1e-4);
      const rawRp = dS(0, 20) / Math.max(dS(0, 17), 1e-4);
      const f = this.shapeF;
      const a = f ? 1 - Math.exp(-Math.max(t - f.t, 1) / o.shapeSmoothMs) : 1;
      this.shapeF = {
        t,
        ri: f ? f.ri + a * (rawRi - f.ri) : rawRi,
        rm: f ? f.rm + a * (rawRm - f.rm) : rawRm,
        rr: f ? f.rr + a * (rawRr - f.rr) : rawRr,
        rp: f ? f.rp + a * (rawRp - f.rp) : rawRp,
      };
      ri = this.shapeF.ri; rm = this.shapeF.rm; rr = this.shapeF.rr; rp = this.shapeF.rp;
    } else {
      [ri, rm, rr, rp] = ratios;
    }

    // ---- palm anchor + glitch guard ----
    let ax = 0, ay = 0;
    for (const [i, w] of ANCHOR_POINTS) { ax += lm[i].x * w; ay += lm[i].y * w; }
    if (this.lastAnchor) {
      const jump = Math.hypot((ax - this.lastAnchor.x) * aspect, ay - this.lastAnchor.y);
      if (jump > o.glitchJump && this.glitchFrames < o.glitchMaxFrames) {
        this.glitchFrames++;
        ax = this.lastAnchor.x; ay = this.lastAnchor.y;
      } else this.glitchFrames = 0;
    }
    this.lastAnchor = { x: ax, y: ay };
    const anchorPt = { x: ax, y: ay };

    const hw = o.zoneHalfW / o.sensitivity;
    const hh = o.zoneHalfH / o.sensitivity;
    // NOT clamped to 0..1: the hand may travel past the active zone (up to the camera edge). Capping it here
    // is what created the invisible wall once the offset (see _rebase) was non-zero. _follow() clamps the
    // final cursor to the screen; the wide bound below is only a numeric safety net.
    const nx = clamp(((1 - ax) - 0.5) / (2 * hw) + 0.5, -2, 3);
    const ny = clamp((ay - 0.5) / (2 * hh) + 0.5, -2, 3);
    const ts = t / 1000;
    this.pos = {
      x: this.fx.filter(nx * this.screen.w, ts),
      y: this.fy.filter(ny * this.screen.h, ts),
    };
    if (this.reacquireCf && !this.cf) {
      this.cf = this.reacquireCf;
      this.reacquireCf = null;
      this._rebase();
    }

    const dpx = this.lastPos ? this.pos.x - this.lastPos.x : 0;
    const dpy = this.lastPos ? this.pos.y - this.lastPos.y : 0;
    this.lastPos = { x: this.pos.x, y: this.pos.y };

    // ---- thumb gestures: fist+thumb = volume, shaka+thumb = brightness ----
    const volOn = !!o.volumeEnabled, briOn = !!o.brightnessEnabled;
    let dbgThumb = null;
    if (volOn || briOn) {
      const tStay = this.tpKey;
      // Thumb "out" is judged on shape, not on exact screen angle: it must be away from the index knuckle and
      // reasonably straight (works however the hand is turned or tilted toward the camera). Direction is then
      // simply whether it points above or below horizontal on screen.
      const dz = (i, j) => dist(lm[i], lm[j], aspect, o.thumbZWeight);
      const rawExt = dz(4, 5) / hs;
      const boneSum = dz(2, 3) + dz(3, 4);
      const rawStraight = boneSum > 1e-6 ? Math.min(1, dz(2, 4) / boneSum) : 0;
      const rawTvx = (lm[4].x - lm[2].x) * aspect, rawTvy = lm[2].y - lm[4].y;   // tvy > 0: thumb points up on screen
      // Optional low-pass over the thumb measurements: averages out per-frame landmark jitter on noisy webcams.
      let thumbExt = rawExt, thumbStraight = rawStraight, tvx = rawTvx, tvy = rawTvy;
      if (o.thumbSmoothMs > 0) {
        const f = this.thumbF;
        const a = f ? 1 - Math.exp(-Math.max(t - f.t, 1) / o.thumbSmoothMs) : 1;
        this.thumbF = {
          t, ext: f ? f.ext + a * (rawExt - f.ext) : rawExt, st: f ? f.st + a * (rawStraight - f.st) : rawStraight,
          vx: f ? f.vx + a * (rawTvx - f.vx) : rawTvx, vy: f ? f.vy + a * (rawTvy - f.vy) : rawTvy,
        };
        thumbExt = this.thumbF.ext; thumbStraight = this.thumbF.st; tvx = this.thumbF.vx; tvy = this.thumbF.vy;
      }
      const tlen = Math.hypot(tvx, tvy);
      const tilt = tlen > 1e-6 ? tvy / tlen : 0;
      // fistShape for VOLUME: uses volFistEnter/volFistExit when set (WIN_TUNING loosens these independently of clutch).
      // Falls back to fistEnter/fistExit (Mac default) when volFistEnter is 0.
      const vfe = o.volFistEnter || o.fistEnter, vfx = o.volFistExit || o.fistExit;
      const fistShape = [ri, rm, rr, rp].every((r) => r < (tStay && this.tpTarget === 'volume' ? vfx : vfe));
      const sCurl = tStay ? o.shakaCurlStay : o.shakaCurl, sExt = tStay ? o.shakaExtendStay : o.shakaExtend;
      const shakaShape = ri < sCurl && rm < sCurl && rr < sCurl && rp > sExt && rp > rr + 0.3;
      const tlenR = tlen / hs, atilt = Math.abs(tilt);
      const keepVol = tStay && this.tpTarget === 'volume', keepBri = tStay && this.tpTarget === 'brightness';
      // Starting a pose must also pass on the CURRENT frame's direction (not only the smoothed one): smoothing lags a few
      // frames, and without this a thumb sliding out of the tucked fist could start a pose it never really made.
      const rawTilt = Math.hypot(rawTvx, rawTvy) > 1e-6 ? rawTvy / Math.hypot(rawTvx, rawTvy) : 0;
      const rawOk = (thr) => o.thumbSmoothMs <= 0 || Math.abs(rawTilt) > thr;
      // brightness (shaka): the original, fairly forgiving thumb test
      const thumbOutShaka = briOn && thumbExt > (keepBri ? o.thumbExtendStay : o.thumbExtend) &&
        thumbStraight > (keepBri ? o.thumbStraightStay : o.thumbStraight) &&
        tlenR > 0.22 && atilt > (keepBri ? o.thumbTiltStay : o.thumbTilt) &&
        (keepBri || rawOk(o.thumbTilt));
      // volume (fist): ALWAYS strict (not only while paused) so a closing/resting hand with a half-extended or
      // sideways thumb can't trip it. Needs a long, straight, near-vertical thumb.
      const volTiltThr = tilt < 0
        ? (keepVol ? o.thumbFistDownTiltStay : o.thumbFistDownTilt)
        : (keepVol ? o.thumbFistTiltStay : o.thumbFistTilt);
      const thumbOutVolume = volOn && thumbExt > (keepVol ? o.thumbFistExtendStay : o.thumbFistExtend) &&
        thumbStraight > (keepVol ? o.thumbStraightStay : o.thumbFistStraight) &&
        tlenR > (keepVol ? o.thumbFistLen * 0.75 : o.thumbFistLen) &&
        atilt > volTiltThr && (keepVol || (rawOk(volTiltThr) && (rawTilt < 0) === (tilt < 0)));
      // Volume needs a formed fist first (held ~0.25 s), so a hand passing through poses can't trip it.
      if (volOn) {
        const fistLoose = [ri, rm, rr, rp].every((r) => r < vfx);
        if (fistLoose && !this.pinched) {
          if (!this.volTuckSince) this.volTuckSince = t;
          if (t - this.volTuckSince >= o.volFistMs) this.volArmed = true;
          this.volFistLast = t;
        } else {
          this.volTuckSince = 0;
          if (t - this.volFistLast > o.volDisarmMs) this.volArmed = false;
        }
      } else {
        this.volArmed = false; this.volTuckSince = 0;
      }
      this.thumbDbg = {
        ext: +thumbExt.toFixed(2), straight: +thumbStraight.toFixed(2), tilt: +tilt.toFixed(2), len: +tlenR.toFixed(2),
        fist: fistShape, shaka: shakaShape, armed: this.volArmed, volOk: thumbOutVolume, briOk: thumbOutShaka,
      };
      const rawT = this.pinched ? null
        : (briOn && shakaShape && thumbOutShaka) ? 'brightness'
          : (volOn && !shakaShape && fistShape && this.volArmed && thumbOutVolume) ? 'volume' : null;
      if (this.debug) {
        const vfThr = (tStay && this.tpTarget === 'volume') ? vfx : vfe;
        const volExtThr = keepVol ? o.thumbFistExtendStay : o.thumbFistExtend;
        const volStThr = keepVol ? o.thumbStraightStay : o.thumbFistStraight;
        const volLenThr = keepVol ? o.thumbFistLen * 0.75 : o.thumbFistLen;
        const shExtThr = keepBri ? o.thumbExtendStay : o.thumbExtend;
        const shStThr = keepBri ? o.thumbStraightStay : o.thumbStraight;
        const shTiltThr = keepBri ? o.thumbTiltStay : o.thumbTilt;
        dbgThumb = {
          thumbExt, thumbStraight, tilt, rawTilt, tlenR, atilt,
          fistShape, shakaShape, vfThr, sCurl, sExt,
          volExtThr, volStThr, volLenThr, volTiltThr,
          volExtOk: thumbExt > volExtThr,
          volStOk: thumbStraight > volStThr,
          volLenOk: tlenR > volLenThr,
          volTiltOk: atilt > volTiltThr && (keepVol || (rawOk(volTiltThr) && (rawTilt < 0) === (tilt < 0))),
          shExtThr, shStThr, shTiltThr,
          shExtOk: thumbExt > shExtThr,
          shStOk: thumbStraight > shStThr,
          shLenOk: tlenR > 0.22,
          shTiltOk: atilt > shTiltThr && (keepBri || rawOk(o.thumbTilt)),
          shRiOk: ri < sCurl, shRmOk: rm < sCurl, shRrOk: rr < sCurl, shRpOk: rp > sExt && rp > rr + 0.3,
          thumbOutVolume, thumbOutShaka, rawT,
        };
      }
      if (rawT) {
        const dir = tilt > 0 ? 1 : -1;
        if (!this.tpKey || rawT !== this.tpTarget || dir !== this.tpDir) {
          this.tpKey = true; this.tpTarget = rawT; this.tpDir = dir;
          this.tpSince = t; this.tpT = t; this.tpAcc = 0;
          this.tpHold = rawT === 'volume' ? o.thumbFistHoldMs : o.thumbHoldMs;
        }
        this.tpLast = t;
        const dt = Math.min((t - this.tpT) / 1000, 0.1); this.tpT = t;
        if (t - this.tpSince >= this.tpHold) {
          this.tpAcc += dir * o.thumbRate * dt;
          const steps = Math.trunc(this.tpAcc);
          if (steps !== 0) { this.tpAcc -= steps; this.emit({ type: 'knob', target: rawT, amount: steps }); }
        }
      } else if (this.tpKey) {
        const armed = t - this.tpSince >= this.tpHold;
        // Not yet started changing (still in the hold-to-confirm window): ANY break cancels it, so random
        // flickers can't add up to an activation. Once active, tolerate short flicker.
        if (armed ? t - this.tpLast > o.thumbDropMs : t - this.tpLast > o.thumbConfirmGraceMs) {
          this.tpKey = false; this.tpTarget = null; this.tpDir = 0; this.tpAcc = 0;
          if (armed) this.freezeUntil = t + o.freezeMs;
        }
      }
    } else {
      this.volArmed = false; this.volTuckSince = 0;
      this.tpKey = false; this.tpTarget = null; this.tpDir = 0; this.tpAcc = 0;
    }
    const thumbPose = this.tpKey;

    // ---- reels: V sign = next, rock sign = previous. Hold briefly; fires once; change shape to re-arm. ----
    const poseOf = (kind) => {
      const stay = this.reelKind === kind;
      const ext = stay ? o.reelExtendStay : o.reelExtend, curl = stay ? o.reelCurlStay : o.reelCurl;
      const th = stay ? o.reelThumbStay : o.reelThumbMin;
      return kind === 'next'
        ? ri > ext && rm > ext && rr < curl && rp < curl && Math.min(dI, dM) > th
        : ri > ext && rp > ext && rm < curl && rr < curl && Math.min(dI, dP) > th;
    };
    const rawKind = (this.pinched || thumbPose) ? null : poseOf('next') ? 'next' : poseOf('prev') ? 'prev' : null;
    this.reelDbg = {
      ri: +ri.toFixed(2), rm: +rm.toFixed(2), rr: +rr.toFixed(2), rp: +rp.toFixed(2),
      nextOk: poseOf('next'), prevOk: poseOf('prev'), kind: this.reelKind,
    };
    if (rawKind) {
      if (rawKind !== this.reelKind) { this.reelKind = rawKind; this.reelSince = t; this.reelFired = false; }
      this.reelLastSeen = t;
    } else if (this.reelKind) {
      // While in the hold-to-confirm window, tolerate a dropout up to reelConfirmGraceMs before resetting.
      // Once fired (reelFired) fall back to plain reelDropMs so the repeat scrolling reacts quickly.
      const grace = (!this.reelFired && t - this.reelSince < o.reelHoldMs) ? o.reelConfirmGraceMs : 0;
      if (t - this.reelLastSeen > Math.max(o.reelDropMs, grace)) {
        this.reelKind = null; this.reelSince = 0; this.reelFired = false;
      }
    }
    const reelPose = !!this.reelKind;
    let reelProgress = 0;
    if (reelPose) {
      reelProgress = this.reelFired ? 1 : Math.min(1, (t - this.reelSince) / o.reelHoldMs);
      if (!this.reelFired && rawKind && reelProgress >= 1 && t - this.reelLastFire >= o.reelCooldownMs) {
        this.reelFired = true; this.reelLastFire = t; this.reelLastTick = t;
        this.emit({ type: 'reel', dir: this.reelKind });
      } else if (this.reelFired && rawKind && t - this.reelLastTick >= o.reelRepeatMs) {
        this.reelLastTick = t;
        this.emit({ type: 'reelHold', dir: this.reelKind });   // main.js scrolls on these only in normal pages
      }
    }

    // ---- clutch (fist). A fist with the thumb out is volume, not clutch. ----
    if (thumbPose) { this.fist = false; this.fistFrames = 0; }
    else if (!this.fist) {
      this.fistFrames = (!this.pinched && curledAll && !(dI < o.pinchClose && this.candKind)) ? this.fistFrames + 1 : 0;
      if (this.fistFrames >= o.fistFrames) this.fist = true;
    } else if (ratios[0] > o.fistExit || ratios[1] > o.fistExit) {
      this.fist = false;
      this.fistFrames = 0;
      this.freezeUntil = t + o.freezeMs;
    }

    // ---- pinch: left (thumb+index) / right (thumb+pinky) ----
    const closeThr = o.pinchClose;
    const openThr = Math.max(o.pinchOpen, closeThr * 1.6);
    const freezeThr = Math.min(Math.max(o.pinchFreeze, closeThr * 1.3), openThr * 0.95);
    const distOf = { left: dI, right: dP };

    let dbgPinch = null;
    if (this.pinched) {
      this.openFrames = distOf[this.kind] > openThr ? this.openFrames + 1 : 0;
      if (this.openFrames >= (this.dragging ? o.dragReleaseFrames : o.releaseConfirmFrames)) {
        const kind = this.kind;
        this.pinched = false; this.kind = null; this.dragging = false; this.pressPos = null;
        this.pinchFrames = 0; this.openFrames = 0; this.candKind = null;
        this.freezeUntil = t + o.freezeMs;
        if (kind === 'left') this.emit({ type: 'up' });
        else if (kind === 'right' && t - this.pressT <= o.rightClickMaxMs) this.emit({ type: 'rclick' });
      }
      if (this.debug) dbgPinch = { blocked: false, otherWins: false, curledTight, closeThr, openThr, best: distOf[this.kind] };
    } else {
      let kind = 'left', best = dI;                       // index wins unless the pinky clearly beats it
      if (dP + o.pinchMargin < best) { kind = 'right'; best = dP; }
      // thumb resting on the middle / ring finger is not a click (it must not fall through to left click)
      const otherWins = kind === 'left' && (dM + o.pinchMargin < dI || dR + o.pinchMargin < dI);
      const blocked = this.fist || curledTight || reelPose || !!rawKind || thumbPose || otherWins;
      if (this.debug) dbgPinch = { blocked, otherWins, curledTight, closeThr, openThr, best, cand: kind };
      if (!blocked && best < closeThr) {
        this.pinchFrames = kind === this.candKind ? this.pinchFrames + 1 : 1;
        this.candKind = kind;
      } else { this.pinchFrames = 0; this.candKind = null; }

      if (this.pinchFrames >= o.pinchConfirmFrames) {
        this.pinched = true; this.kind = kind; this.dragging = false; this.openFrames = 0;
        this.pressPos = { x: this.pos.x, y: this.pos.y };
        this.pressT = t;
        if (!this.cf) this._follow(this.pos);
        if (kind === 'left') this.emit({ type: 'down' });   // pressed instantly, exactly like a mouse button
      }
    }

    // Left pinch works like a real mouse button: DOWN the instant you pinch, UP when you release.
    //  - stay still / release => click (cursor frozen the whole time, lands exactly where aimed)
    //  - hold >= dragHoldMs AND move the hand => drag (cursor follows from where it is)
    //  - moving before dragHoldMs, or holding without moving, is never a drag.
    if (this.kind === 'left' && !this.dragging && this.pressPos && t - this.pressT >= o.dragHoldMs &&
      Math.hypot(this.pos.x - this.pressPos.x, this.pos.y - this.pressPos.y) > o.dragMovePx) {
      this.dragging = true;
      this._rebase();
    }

    // ---- move ----
    const approaching = Math.min(dI, dP) < freezeThr;
    const reelFreeze = reelPose && t - this.reelSince >= o.reelFreezeMs;
    if (reelFreeze) this.freezeUntil = t + o.freezeMs;
    const frozen = this.fist || thumbPose || reelFreeze || (!this.dragging && (this.pinched || approaching || t < this.freezeUntil));
    if (frozen) this._rebase();
    else { this._edgePull(dpx, dpy); this._follow({ x: this.pos.x + this.off.x, y: this.pos.y + this.off.y }); }

    let dbgReel = null;
    if (this.debug) {
      const extN = (this.reelKind === 'next') ? o.reelExtendStay : o.reelExtend;
      const curlN = (this.reelKind === 'next') ? o.reelCurlStay : o.reelCurl;
      const thN = (this.reelKind === 'next') ? o.reelThumbStay : o.reelThumbMin;
      const extP = (this.reelKind === 'prev') ? o.reelExtendStay : o.reelExtend;
      const curlP = (this.reelKind === 'prev') ? o.reelCurlStay : o.reelCurl;
      const thP = (this.reelKind === 'prev') ? o.reelThumbStay : o.reelThumbMin;
      dbgReel = {
        rawKind,
        extN, curlN, thN,
        vRi: ri > extN, vRm: rm > extN, vRr: rr < curlN, vRp: rp < curlN,
        vThumbMin: Math.min(dI, dM), vThumbOk: Math.min(dI, dM) > thN,
        extP, curlP, thP,
        rRi: ri > extP, rRp: rp > extP, rRm: rm < curlP, rRr: rr < curlP,
        rThumbMin: Math.min(dI, dP), rThumbOk: Math.min(dI, dP) > thP,
      };
    }
    const mode = thumbPose ? this.tpTarget
      : reelPose ? (this.reelFired ? 'reelDone' : 'reel')
        : this.fist ? 'clutch'
          : this.dragging ? 'drag'
            : this.kind === 'left' ? 'hold'
              : this.kind === 'right' ? 'rhold'
                : frozen ? 'pinch' : 'point';
    const out = this._info(mode, {
      present: true, pinchD: dI, anchor: 'palm', anchorPt, knob: { target: this.tpTarget, dir: this.tpDir }, thumbDbg: this.thumbDbg,
      reel: { pose: reelPose, kind: this.reelKind, state: this.reelFired ? 'done' : 'holding', progress: +reelProgress.toFixed(2) },
      reelDbg: this.reelDbg,
    });
    if (this.debug) {
      out.dbg = {
        hs, aspect,
        ri, rm, rr, rp,
        rawRatios: ratios,
        dI, dM, dR, dP,
        pinched: this.pinched, kind: this.kind, candKind: this.candKind,
        fist: this.fist, fistFrames: this.fistFrames,
        thumbPose, tpKey: this.tpKey, tpTarget: this.tpTarget, tpDir: this.tpDir,
        reelKind: this.reelKind, reelFired: this.reelFired,
        volArmed: this.volArmed,
        thumb: dbgThumb,
        reel: dbgReel,
        pinch: dbgPinch,
      };
    }
    return out;
  }
}