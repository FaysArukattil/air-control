// Gesture engine: turns MediaPipe hand landmarks into mouse intents.
// Pure JS, no DOM, no Electron, so it runs in the renderer AND in Node tests.
//
//   MOVE   index finger only (PIP/DIP/tip blend; the base of the finger is weighted most, so it
//          stays steady when the tip is covered by other fingers). Never switches to the palm.
//   PRESS  thumb + index touch -> mouse DOWN (cursor is frozen so it lands where you aimed)
//   HOLD   keep touching -> button stays held; move your hand past a small threshold to DRAG
//   RELEASE thumb + index separate -> mouse UP. A quick pinch + release is a normal click.
//
// Landmarks are MediaPipe's 21 points, normalized 0..1 in the camera image:
//   0 wrist | 4 thumb tip | 5 index MCP | 6 PIP | 7 DIP | 8 index tip | 9 middle MCP

const dist = (a, b, asp) => Math.hypot((a.x - b.x) * asp, a.y - b.y);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export const DEFAULTS = {
  // cursor mapping: camera active zone -> full screen
  sensitivity: 1.0,        // >1 = smaller hand movement covers the screen
  zoneHalfW: 0.24,         // half-width of active zone at sensitivity 1
  zoneHalfH: 0.18,
  // One Euro smoothing. Lower minCutoff = steadier when slow.
  minCutoff: 0.8,
  beta: 0.015,
  // Stillness: the cursor ignores target changes smaller than this (screen px).
  deadzonePx: 9,
  // Re-sync speed of the click-freeze offset (0..1 per moving frame)
  resync: 0.03,
  // pinch = thumb tip <-> index tip distance divided by palm length
  pinchClose: 0.18,        // must touch properly (not just slightly close)
  pinchOpen: 0.36,         // must separate past this to complete click & re-arm
  pinchFreeze: 0.30,       // cursor freezes once fingers are closer than this
  pinchConfirmFrames: 3,   // consecutive touching frames before the button goes down
  releaseConfirmFrames: 2, // consecutive open frames before the button goes up (stops accidental drops mid-drag)
  dragStartPx: 35,         // while held, hand must move this far before the cursor starts dragging
  glitchJump: 0.10,        // single-frame anchor jump (normalized) treated as a tracking glitch
  glitchMaxFrames: 3,      // ...but only ignored for this many frames in a row
  freezeMs: 120,           // cursor stays frozen briefly after releasing
  lostGraceMs: 200,        // tolerate brief detection dropouts
};

// Index-finger anchor. PIP (6) is weighted most: it stays reliable when the fingertip is
// partly hidden behind other fingers and barely moves when you pinch with the thumb.
const ANCHOR_POINTS = [[6, 0.5], [7, 0.3], [8, 0.2]];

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
    this._reset();
    this.lost = true;
    this.lastSeen = -1e9;
  }

  configure(opts) {
    Object.assign(this.o, opts);
    for (const f of [this.fx, this.fy]) { f.minCutoff = this.o.minCutoff; f.beta = this.o.beta; }
  }

  _reset() {
    this.fx = new OneEuro(this.o.minCutoff, this.o.beta);
    this.fy = new OneEuro(this.o.minCutoff, this.o.beta);
    this.pos = null;                 // smoothed absolute target (screen px)
    this.cf = null;                  // float cursor position
    this.cursor = null;              // last emitted (rounded) cursor
    this.off = { x: 0, y: 0 };       // offset that keeps the cursor seamless across click freezes
    this.pinched = false;            // mouse button is held down
    this.dragging = false;
    this.pressPos = null;
    this.pinchFrames = 0;
    this.openFrames = 0;
    this.freezeUntil = 0;
    this.lastAnchor = null;
    this.glitchFrames = 0;
  }

  _lostHand() {
    if (this.lost) return;
    if (this.pinched) this.emit({ type: 'up' });   // never leave the button stuck down
    this._reset();
    this.lost = true;
  }

  _emitCursor() {
    const x = Math.round(clamp(this.cf.x, 0, this.screen.w - 1));
    const y = Math.round(clamp(this.cf.y, 0, this.screen.h - 1));
    if (this.cursor && this.cursor.x === x && this.cursor.y === y) return;
    this.cursor = { x, y };
    this.emit({ type: 'move', x, y });
  }

  // Move the cursor toward the target, but only once it leaves the dead zone.
  // Inside the dead zone the cursor does not move at all (hand still => pointer still).
  _follow(target) {
    if (!this.cf) { this.cf = { x: target.x, y: target.y }; this._emitCursor(); return; }
    const dx = target.x - this.cf.x, dy = target.y - this.cf.y;
    const d = Math.hypot(dx, dy);
    const dz = this.o.deadzonePx;
    if (d <= dz) return;
    const k = (d - dz) / d;          // stop at the edge of the dead zone: no jump, no lag spike
    this.cf.x += dx * k;
    this.cf.y += dy * k;
    // while genuinely moving, slowly blend back to the true absolute mapping
    this.off.x *= 1 - this.o.resync;
    this.off.y *= 1 - this.o.resync;
    this._emitCursor();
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
    const hs = Math.max(d(0, 9), 1e-4);       // palm length (wrist to middle MCP)
    const pinchD = d(4, 8) / hs;              // thumb tip <-> index tip normalized by palm length

    // Index-finger anchor (always the same finger, no switching).
    let ax = 0, ay = 0;
    for (const [i, w] of ANCHOR_POINTS) { ax += lm[i].x * w; ay += lm[i].y * w; }
    // Glitch guard: a partly covered finger can make the model teleport for a frame or two.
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
    const nx = clamp(((1 - ax) - 0.5) / (2 * hw) + 0.5, 0, 1);
    const ny = clamp((ay - 0.5) / (2 * hh) + 0.5, 0, 1);
    const ts = t / 1000;
    this.pos = {
      x: this.fx.filter(nx * this.screen.w, ts),
      y: this.fy.filter(ny * this.screen.h, ts),
    };

    // --- Press / hold / release ---
    const closeThr = o.pinchClose;
    const openThr = Math.max(o.pinchOpen, closeThr * 1.6);
    const freezeThr = Math.min(Math.max(o.pinchFreeze, closeThr * 1.3), openThr * 0.95);

    if (this.pinched) {
      this.openFrames = pinchD > openThr ? this.openFrames + 1 : 0;
      if (this.openFrames >= o.releaseConfirmFrames) {
        this.pinched = false;
        this.dragging = false;
        this.pressPos = null;
        this.pinchFrames = 0;
        this.openFrames = 0;
        this.freezeUntil = t + o.freezeMs;
        this.emit({ type: 'up' });
      }
    } else {
      this.pinchFrames = pinchD < closeThr ? this.pinchFrames + 1 : 0;
      if (this.pinchFrames >= o.pinchConfirmFrames) {
        this.pinched = true;
        this.dragging = false;
        this.openFrames = 0;
        this.pressPos = { x: this.pos.x, y: this.pos.y };
        if (!this.cf) this._follow(this.pos);
        this.emit({ type: 'down' });
      }
    }

    // Held long enough + moved far enough -> start dragging (cursor continues from where it is)
    if (this.pinched && !this.dragging && this.pressPos &&
      Math.hypot(this.pos.x - this.pressPos.x, this.pos.y - this.pressPos.y) > o.dragStartPx) {
      this.dragging = true;
      if (this.cf) { this.off.x = this.cf.x - this.pos.x; this.off.y = this.cf.y - this.pos.y; }
    }

    // --- Move ---
    // Frozen while the fingers close / touch / just released (until a drag starts), so pressing
    // can never nudge the pointer. Frozen frames keep re-basing the offset => no jump afterwards.
    const frozen = !this.dragging && (this.pinched || pinchD < freezeThr || t < this.freezeUntil);
    if (frozen) {
      if (this.cf) { this.off.x = this.cf.x - this.pos.x; this.off.y = this.cf.y - this.pos.y; }
    } else {
      this._follow({ x: this.pos.x + this.off.x, y: this.pos.y + this.off.y });
    }

    const mode = this.dragging ? 'drag' : this.pinched ? 'hold' : frozen ? 'pinch' : 'point';
    return this._info(mode, { present: true, pinchD, anchor: 'index', anchorPt });
  }
}