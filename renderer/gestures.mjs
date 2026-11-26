// Gesture engine: turns MediaPipe hand landmarks into mouse intents.
// Pure JS, no DOM, no Electron, so it runs in the renderer AND in Node tests.
//
// Design (based on what other hand-mouse projects and mid-air research converge on):
//
//   MOVE      the PALM (wrist + 4 knuckles). It does not depend on telling fingers apart, so it
//             can't get confused by curled / hidden / overlapping fingers.
//   CLUTCH    make a FIST = "lift the mouse". The cursor stops; move your hand back to a relaxed
//             spot, open it, and the cursor continues from where it was (relative, trackpad style).
//             This is what lets you work with a low, resting arm instead of holding it up.
//   LEFT      thumb + INDEX pinch  -> mouse DOWN, release -> UP (quick = click, hold + move = drag)
//   RIGHT     thumb + MIDDLE pinch, quick tap -> right click
//   SCROLL    thumb + PINKY pinch, hold, move hand up/down -> scroll
//   REELS     index + middle up, ring + pinky folded; hold STILL, then move both UP = next reel / DOWN = previous.
//             After a reel the hand must come to rest again, so the move back never counts as a second reel.
//
// The cursor freezes as your fingers close, so a pinch never nudges the pointer.
//
// Landmarks are MediaPipe's 21 points, normalized 0..1 in the camera image:
//   0 wrist | 4 thumb tip | 5/9/13/17 knuckles | 8/12/16/20 index/middle/ring/pinky tips

const dist = (a, b, asp) => Math.hypot((a.x - b.x) * asp, a.y - b.y);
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
  // pinch = thumb tip <-> fingertip distance divided by palm length
  pinchClose: 0.18,        // must touch properly
  pinchOpen: 0.36,         // must separate past this to release
  pinchFreeze: 0.30,       // cursor freezes once thumb is closer than this to index/middle
  pinchMargin: 0.05,       // a finger must beat the index by this much to win (index = default)
  pinchConfirmFrames: 3,
  releaseConfirmFrames: 2,
  dragStartPx: 35,         // while held, hand must move this far before the cursor starts dragging
  rightClickMaxMs: 900,    // thumb+middle held longer than this cancels (no right click)
  scrollStepPx: 45,        // hand travel (screen px) per scroll notch
  // reels: index + middle extended, ring + pinky folded; from stillness, move up = next, down = previous
  reelExtend: 1.45,        // index/middle tip distance / knuckle distance from wrist must exceed this to START the pose ...
  reelExtendStay: 1.10,    // ... and only this to KEEP it
  reelCurl: 1.25,          // ring/pinky must be below this to start ...
  reelCurlStay: 1.45,      // ... and below this to keep
  reelThumbMin: 0.30,      // thumb must be this far from index/middle tips (palm lengths) to start (never a pinch) ...
  reelThumbStay: 0.15,     // ... and this far to keep
  reelArmMs: 300,          // pose must be held this long before it can arm
  reelStillMs: 200,        // ... and the fingertips must be still this long (this is the "from stationary" part)
  reelStillThr: 0.18,      // "still" = fingertips moved less than this (in palm lengths) over the last 150 ms
  reelDist: 0.55,          // a reel needs the fingertips to travel this far (palm lengths, ~5 cm) ...
  reelWindowMs: 600,       // ... within this time of starting to move (slow drifting never fires)
  reelVert: 1.5,           // and the move must be this much more vertical than horizontal
  reelSettleMs: 300,       // after a reel (or a failed move) the hand must rest this long to re-arm: the way back never counts
  reelCooldownMs: 700,     // minimum gap between reels
  reelDropMs: 150,         // pose may flicker this long without resetting
  reelFreezeMs: 120,       // cursor is locked once the pose has been held this long
  reelSmooth: 0.5,         // smoothing of the fingertip position (1 = none)
  // fist (clutch): finger tip distance / knuckle distance from the wrist
  fistEnter: 1.10,         // all four fingers below this = fist
  fistExit: 1.30,          // index or middle above this = hand open again
  fistFrames: 3,
  glitchJump: 0.10,        // single-frame anchor jump (normalized) treated as a tracking glitch
  glitchMaxFrames: 3,
  freezeMs: 120,           // cursor stays frozen briefly after release / un-clutch
  lostGraceMs: 200,        // tolerate brief detection dropouts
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
    this.off = { x: 0, y: 0 };       // relative offset (kept across clutch / click freezes)
    this.kind = null;                // active pinch: 'left' | 'right' | 'scroll' | null
    this.pinched = false;
    this.dragging = false;
    this.pressPos = null;
    this.pressT = 0;
    this.scrollRef = 0;
    this.reelSince = 0;              // when the reel pose started (0 = not posing)
    this.reelLastSeen = 0;
    this.reelState = 'arming';       // arming -> ready -> latched | cooling -> ready ...
    this.reelSm = null;              // smoothed fingertip midpoint (palm lengths)
    this.reelSamples = [];           // last ~150 ms of it, to judge stillness
    this.reelAnchor = null;          // where the fingertips rested before the move
    this.reelStillSince = 0;
    this.reelMoveStart = 0;
    this.reelDx = 0; this.reelDy = 0;
    this.reelLastFire = -1e9;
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
  _follow(target) {
    const W = this.screen.w - 1, H = this.screen.h - 1;
    if (!this.cf) { this.cf = { x: clamp(target.x, 0, W), y: clamp(target.y, 0, H) }; this._emitCursor(); return; }
    const dx = target.x - this.cf.x, dy = target.y - this.cf.y;
    const d = Math.hypot(dx, dy);
    const dz = this.o.deadzonePx;
    if (d <= dz) return;
    const k = (d - dz) / d;
    this.cf.x = clamp(this.cf.x + dx * k, 0, W);
    this.cf.y = clamp(this.cf.y + dy * k, 0, H);
    if (this.o.resync) { this.off.x *= 1 - this.o.resync; this.off.y *= 1 - this.o.resync; }
    this._emitCursor();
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
    const hs = Math.max(d(0, 9), 1e-4);                 // palm length
    const dI = d(4, 8) / hs, dM = d(4, 12) / hs, dP = d(4, 20) / hs;
    const ratios = FINGERS.map(([tip, mcp]) => d(0, tip) / Math.max(d(0, mcp), 1e-4));
    const curledAll = ratios.every((r) => r < o.fistEnter);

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
    const nx = clamp(((1 - ax) - 0.5) / (2 * hw) + 0.5, 0, 1);
    const ny = clamp((ay - 0.5) / (2 * hh) + 0.5, 0, 1);
    const ts = t / 1000;
    this.pos = {
      x: this.fx.filter(nx * this.screen.w, ts),
      y: this.fy.filter(ny * this.screen.h, ts),
    };

    // ---- reels: index + middle up, everything else folded. Rest, then move up (next) / down (previous). ----
    const inPose = this.reelSince > 0;                    // already holding the pose: use the looser "stay" limits
    const ext = inPose ? o.reelExtendStay : o.reelExtend, curl = inPose ? o.reelCurlStay : o.reelCurl;
    const reelPoseRaw = !this.pinched && ratios[0] > ext && ratios[1] > ext && ratios[2] < curl && ratios[3] < curl &&
      Math.min(dI, dM) > (inPose ? o.reelThumbStay : o.reelThumbMin);    // thumb may rest anywhere except pinching
    if (reelPoseRaw) {
      if (!this.reelSince) {
        this.reelSince = t; this.reelState = 'arming'; this.reelSm = null; this.reelSamples = [];
        this.reelAnchor = null; this.reelStillSince = 0; this.reelMoveStart = 0;
      }
      this.reelLastSeen = t;
    } else if (this.reelSince && t - this.reelLastSeen > o.reelDropMs) {
      this.reelSince = 0; this.reelState = 'arming'; this.reelAnchor = null; this.reelSamples = [];
    }
    const reelPose = this.reelSince > 0;
    this.reelDx = 0; this.reelDy = 0;
    let reelStill = false;
    if (reelPose && reelPoseRaw) {
      // fingertip midpoint in palm lengths (scale-free: same feel near or far from the camera)
      const mx = ((lm[8].x + lm[12].x) / 2) * aspect / hs, my = ((lm[8].y + lm[12].y) / 2) / hs;
      this.reelSm = this.reelSm ? { x: this.reelSm.x + (mx - this.reelSm.x) * o.reelSmooth, y: this.reelSm.y + (my - this.reelSm.y) * o.reelSmooth } : { x: mx, y: my };
      const S = this.reelSamples;
      S.push({ t, x: this.reelSm.x, y: this.reelSm.y });
      while (S.length && t - S[0].t > 150) S.shift();
      const xs = S.map((q) => q.x), ys = S.map((q) => q.y);
      const range = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
      reelStill = S.length >= 3 && t - S[0].t >= 100 && range <= o.reelStillThr;
      const mean = { x: xs.reduce((a, b) => a + b, 0) / xs.length, y: ys.reduce((a, b) => a + b, 0) / ys.length };

      if (this.reelState === 'ready') {
        if (reelStill) {
          this.reelAnchor.x += (mean.x - this.reelAnchor.x) * 0.3;      // follow slow drift while resting
          this.reelAnchor.y += (mean.y - this.reelAnchor.y) * 0.3;
          this.reelMoveStart = 0;
        } else {
          if (!this.reelMoveStart) this.reelMoveStart = t;
          this.reelDx = this.reelSm.x - this.reelAnchor.x; this.reelDy = this.reelSm.y - this.reelAnchor.y;
          const el = t - this.reelMoveStart;
          if (Math.abs(this.reelDy) >= o.reelDist && Math.abs(this.reelDy) >= o.reelVert * Math.abs(this.reelDx) &&
            el <= o.reelWindowMs && t - this.reelLastFire >= o.reelCooldownMs) {
            this.reelState = 'latched'; this.reelStillSince = 0; this.reelLastFire = t;
            this.emit({ type: 'reel', dir: this.reelDy < 0 ? 'next' : 'prev', dy: +this.reelDy.toFixed(2) });   // up = next, down = previous
          } else if (el > o.reelWindowMs) { this.reelState = 'cooling'; this.reelStillSince = 0; }   // too slow / wrong way: rest to retry
        }
      } else {
        // arming / latched / cooling: wait for the hand to rest. The movement BACK after a reel happens here and is ignored.
        if (reelStill) {
          if (!this.reelStillSince) this.reelStillSince = t;
          const need = this.reelState === 'arming' ? o.reelStillMs : o.reelSettleMs;
          const held = this.reelState !== 'arming' || t - this.reelSince >= o.reelArmMs;
          if (held && t - this.reelStillSince >= need) {
            this.reelState = 'ready'; this.reelAnchor = { ...mean }; this.reelMoveStart = 0; this.reelStillSince = 0;
          }
        } else this.reelStillSince = 0;
      }
    }

    // ---- clutch (fist) ----
    if (!this.fist) {
      this.fistFrames = (!this.pinched && curledAll) ? this.fistFrames + 1 : 0;
      if (this.fistFrames >= o.fistFrames) this.fist = true;
    } else if (ratios[0] > o.fistExit || ratios[1] > o.fistExit) {
      this.fist = false;
      this.fistFrames = 0;
      this.freezeUntil = t + o.freezeMs;
    }

    // ---- pinch: left / right / scroll ----
    const closeThr = o.pinchClose;
    const openThr = Math.max(o.pinchOpen, closeThr * 1.6);
    const freezeThr = Math.min(Math.max(o.pinchFreeze, closeThr * 1.3), openThr * 0.95);
    const distOf = { left: dI, right: dM, scroll: dP };

    if (this.pinched) {
      this.openFrames = distOf[this.kind] > openThr ? this.openFrames + 1 : 0;
      if (this.openFrames >= o.releaseConfirmFrames) {
        const kind = this.kind;
        this.pinched = false; this.kind = null; this.dragging = false; this.pressPos = null;
        this.pinchFrames = 0; this.openFrames = 0; this.candKind = null;
        this.freezeUntil = t + o.freezeMs;
        if (kind === 'left') this.emit({ type: 'up' });
        else if (kind === 'right' && t - this.pressT <= o.rightClickMaxMs) this.emit({ type: 'rclick' });
      }
    } else {
      let kind = 'left', best = dI;                       // index wins unless another clearly beats it
      if (dM + o.pinchMargin < best) { kind = 'right'; best = dM; }
      if (dP + o.pinchMargin < best) { kind = 'scroll'; best = dP; }
      const blocked = this.fist || curledAll || reelPose || reelPoseRaw;   // a fist / the reel pose (thumb resting on folded fingers) is not a pinch
      if (!blocked && best < closeThr) {
        this.pinchFrames = kind === this.candKind ? this.pinchFrames + 1 : 1;
        this.candKind = kind;
      } else { this.pinchFrames = 0; this.candKind = null; }

      if (this.pinchFrames >= o.pinchConfirmFrames) {
        this.pinched = true; this.kind = kind; this.dragging = false; this.openFrames = 0;
        this.pressPos = { x: this.pos.x, y: this.pos.y };
        this.pressT = t;
        this.scrollRef = this.pos.y;
        if (!this.cf) this._follow(this.pos);
        if (kind === 'left') this.emit({ type: 'down' });
      }
    }

    // left-hold + enough hand travel -> drag (cursor continues from where it is)
    if (this.kind === 'left' && !this.dragging && this.pressPos &&
      Math.hypot(this.pos.x - this.pressPos.x, this.pos.y - this.pressPos.y) > o.dragStartPx) {
      this.dragging = true;
      this._rebase();
    }

    // scroll: hand travel -> wheel notches (cursor stays put)
    if (this.kind === 'scroll') {
      const steps = Math.trunc((this.pos.y - this.scrollRef) / o.scrollStepPx);
      if (steps !== 0) {
        this.scrollRef += steps * o.scrollStepPx;
        this.emit({ type: 'scroll', amount: steps });     // + = down, - = up
      }
    }

    // ---- move ----
    const approaching = Math.min(dI, dM) < freezeThr;
    const reelFreeze = reelPose && t - this.reelSince >= o.reelFreezeMs;     // pointer locked while posing, so moving the hand can't drag it
    if (reelFreeze) this.freezeUntil = t + o.freezeMs;
    const frozen = this.fist || reelFreeze || (!this.dragging && (this.pinched || approaching || t < this.freezeUntil));
    if (frozen) this._rebase();
    else this._follow({ x: this.pos.x + this.off.x, y: this.pos.y + this.off.y });

    const mode = reelPose ? (this.reelState === 'latched' ? 'reelDone' : 'reel')
      : this.fist ? 'clutch'
      : this.dragging ? 'drag'
        : this.kind === 'left' ? 'hold'
          : this.kind === 'right' ? 'rhold'
            : this.kind === 'scroll' ? 'scroll'
              : frozen ? 'pinch' : 'point';
    return this._info(mode, { present: true, pinchD: dI, anchor: 'palm', anchorPt,
      reel: { pose: reelPose, state: this.reelState, still: reelStill, dx: +this.reelDx.toFixed(2), dy: +this.reelDy.toFixed(2), progress: +Math.min(1, Math.abs(this.reelDy) / o.reelDist).toFixed(2) } });
  }
}