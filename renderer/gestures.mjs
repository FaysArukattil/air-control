// Gesture engine: turns MediaPipe hand landmarks into mouse intents.
// Pure JS, no DOM, no Electron, so it runs in the renderer AND in Node tests.
//
// Two controls only:
//   1. MOVE   index fingertip when visible, seamlessly falling back to palm movement
//             (with zero jump) if the index finger isn't visible/extended
//   2. CLICK  thumb + index must touch properly, then back out -> single left click
//
// Landmarks are MediaPipe's 21 points, normalized 0..1 in the camera image:
//   0 wrist | 4 thumb tip | 5/8 index mcp/tip | 9 middle MCP (palm center)

const dist = (a, b, asp) => Math.hypot((a.x - b.x) * asp, a.y - b.y);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export const DEFAULTS = {
  // cursor mapping: camera active zone -> full screen
  sensitivity: 1.0,        // >1 = smaller hand movement covers the screen
  zoneHalfW: 0.28,         // half-width of active zone at sensitivity 1
  zoneHalfH: 0.22,
  // One Euro smoothing. Lower minCutoff = steadier when slow.
  minCutoff: 1.2,
  beta: 0.025,
  // index visibility threshold: |wrist->tip| / |wrist->mcp|
  indexUp: 1.35,           // above this = index finger is visible & steering
  // pinch = thumb tip <-> index tip distance divided by palm length
  pinchClose: 0.18,        // must touch properly (not just slightly close)
  pinchOpen: 0.36,         // must separate past this to complete click & re-arm
  pinchConfirmFrames: 3,   // consecutive touching frames to filter noise
  clickCooldownMs: 200,    // minimum time between clicks
  freezeMs: 100,           // brief cursor freeze after releasing a click
  rollbackMs: 90,          // rewind cursor slightly when fingers start pinching
  lostGraceMs: 200,        // tolerate brief detection dropouts
};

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
    this.pos = null;
    this.cursor = null;
    this.hist = [];
    this.tipOffset = { x: 0, y: 0 };   // smoothed (lm[8] - lm[9]) for seamless hand fallback
    this.hasOffset = false;
    this.pinched = false;
    this.pinchFrames = 0;
    this.lastClickAt = -1e9;
    this.freezeUntil = 0;
  }

  _lostHand() {
    if (this.lost) return;
    this._reset();
    this.lost = true;
  }

  _moveTo(p) {
    const x = clamp(p.x, 0, this.screen.w - 1);
    const y = clamp(p.y, 0, this.screen.h - 1);
    if (this.cursor && Math.abs(this.cursor.x - x) < 0.5 && Math.abs(this.cursor.y - y) < 0.5) return;
    this.cursor = { x, y };
    this.emit({ type: 'move', x, y });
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
    const rI = d(0, 8) / Math.max(d(0, 5), 1e-4);
    const indexVisible = rI > o.indexUp;
    const pinchD = d(4, 8) / hs;              // thumb tip <-> index tip normalized by palm length

    // Anchor: index fingertip when visible; if not visible, seamlessly continue with palm (lm[9]) + saved offset
    const palm = lm[9];
    const tip = lm[8];
    let anchor;
    if (indexVisible && !this.pinched) {
      const rawOx = tip.x - palm.x;
      const rawOy = tip.y - palm.y;
      if (!this.hasOffset) {
        this.tipOffset = { x: rawOx, y: rawOy };
        this.hasOffset = true;
      } else {
        // Blend offset smoothly so re-acquiring the index finger never snaps
        this.tipOffset.x += (rawOx - this.tipOffset.x) * 0.35;
        this.tipOffset.y += (rawOy - this.tipOffset.y) * 0.35;
      }
      anchor = { x: palm.x + this.tipOffset.x, y: palm.y + this.tipOffset.y };
    } else {
      // Index not visible (or currently pinching): continue tracking smoothly via palm + last offset
      anchor = this.hasOffset
        ? { x: palm.x + this.tipOffset.x, y: palm.y + this.tipOffset.y }
        : palm;
    }

    const hw = o.zoneHalfW / o.sensitivity;
    const hh = o.zoneHalfH / o.sensitivity;
    const nx = clamp(((1 - anchor.x) - 0.5) / (2 * hw) + 0.5, 0, 1);
    const ny = clamp((anchor.y - 0.5) / (2 * hh) + 0.5, 0, 1);
    const ts = t / 1000;
    this.pos = {
      x: this.fx.filter(nx * this.screen.w, ts),
      y: this.fy.filter(ny * this.screen.h, ts),
    };
    this.hist.push({ t, x: this.pos.x, y: this.pos.y });
    while (this.hist.length && t - this.hist[0].t > 500) this.hist.shift();

    // --- Click: thumb + index must touch properly, then back out -> single left click ---
    const closeThr = o.pinchClose;
    const openThr = Math.max(o.pinchOpen, closeThr * 1.6);

    if (this.pinched) {
      // Cursor stays frozen while pinched; fire click the moment fingers back out
      if (pinchD > openThr) {
        this.pinched = false;
        this.pinchFrames = 0;
        this.freezeUntil = t + o.freezeMs;
        if (t - this.lastClickAt >= o.clickCooldownMs) {
          if (!this.cursor) this._moveTo(this.pos);
          this.emit({ type: 'click' });
          this.lastClickAt = t;
        }
      }
    } else {
      const touching = pinchD < closeThr;
      this.pinchFrames = touching ? this.pinchFrames + 1 : 0;
      if (this.pinchFrames >= o.pinchConfirmFrames) {
        this.pinched = true;
        // Rewind cursor slightly to where it was right before the pinch started
        if (this.cursor && this.hist.length > 0) {
          let back = this.hist[0];
          for (let i = this.hist.length - 1; i >= 0; i--) {
            if (this.hist[i].t <= t - o.rollbackMs) { back = this.hist[i]; break; }
          }
          this._moveTo(back);
        } else if (!this.cursor) {
          this._moveTo(this.pos);
        }
      }
    }

    // --- Move: follow index (or hand fallback) whenever not pinched ---
    if (!this.pinched && t >= this.freezeUntil) {
      this._moveTo(this.pos);
    }

    const mode = this.pinched ? 'pinch' : indexVisible ? 'point' : 'hand';
    return this._info(mode, { present: true, pinchD, anchor: indexVisible ? 'index' : 'hand' });
  }
}
