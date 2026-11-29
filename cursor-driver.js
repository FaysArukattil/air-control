'use strict';
// Cursor driver (main process). Sits between the gesture engine's 'move' events and libnut.
//
// 1. GLIDE   The camera delivers a hand position 30-60 times a second. Writing each one straight to the OS
//            makes the pointer step visibly (that is the "choppy / jittery" look on Windows, where webcams
//            are mostly 30 fps). With glide on, the pointer is eased toward the newest target on a ~8 ms
//            timer using real elapsed time, so it moves smoothly at any camera frame rate.
//
// 2. SHARING Before every write we check that the OS pointer is still where WE last put it. If it is not,
//            a real mouse / trackpad moved it. The hand then steps aside while the physical device is in use
//            and, a moment after it stops, the gesture engine is re-synced to the real pointer position
//            (onResync) so control continues from there instead of snapping back or "dying".
//
// Pure Node, no Electron: unit-tested with a fake libnut (test/cursor-driver.test.mjs).

const EXT_PX = 4;            // OS pointer further than this from where we left it => someone else moved it
const IDLE_REBASE_MS = 1000; // hand idle this long: just adopt the OS pointer silently

class CursorDriver {
  constructor(o) {
    this.libnut = o.libnut;
    this.platform = o.platform || process.platform;
    this.glide = o.glide !== false;
    this.tau = o.tauMs ?? 20;                       // glide time constant (ms); lower = snappier, higher = smoother
    this.extHold = o.extHoldMs ?? 500;              // hand stays out of the way this long after the last physical movement
    this.extPx = o.extPx ?? (this.platform === 'darwin' ? 2 : EXT_PX);
    this.detectExternal = o.detectExternal !== false;
    this.stepMs = o.stepMs ?? 6;
    this.now = o.now || (() => Number(process.hrtime.bigint() / 1000n) / 1000);
    this.setTimer = o.setTimer || ((fn, ms) => setTimeout(fn, ms));
    this.clearTimer = o.clearTimer || ((t) => clearTimeout(t));
    this.isDown = o.isDown || (() => false);
    this.onResync = o.onResync || (() => { });

    this.cur = null;        // where the glide currently is (float)
    this.target = null;     // newest position requested by the hand
    this.lastInt = null;    // last integer position written to the OS
    this.osAfter = null;    // OS-reported pointer position right after our last write
    this.osBefore = null;   // previous OS position before an async win32 SendInput completes
    this.timer = null;
    this.lastT = 0;
    this.lastMoveAt = -1e9;
    this.extUntil = 0;      // > 0: a physical device is in control until this time
    this.extPos = null;
    this.settleUntil = 0;   // right after a re-sync, ignore hand moves that were computed before the engine heard about it
    this.settleMs = o.settleMs ?? 120;
    this.writeGraceUntil = 0; // win32 SendInput is async: p may still equal osBefore briefly
  }

  _os() {
    try { return this.libnut.getMousePos(); } catch { this.detectExternal = false; return null; }
  }

  _write(x, y) {
    const ix = Math.round(x), iy = Math.round(y);
    if (this.lastInt && this.lastInt.x === ix && this.lastInt.y === iy) return false;
    this.lastInt = { x: ix, y: iy };
    // macOS needs a *dragged* event while the button is held; Windows SendInput handles that natively.
    if (this.platform === 'darwin' && this.isDown() && this.libnut.dragMouse) this.libnut.dragMouse(ix, iy);
    else this.libnut.moveMouse(ix, iy);
    if (this.detectExternal) {
      if (this.platform === 'win32') {
        // SendInput on Windows queues asynchronously: store both previous and target positions so
        // GetCursorPos() still reading the pre-SendInput spot briefly isn't mistaken for a physical mouse.
        this.osBefore = this.osAfter ? { x: this.osAfter.x, y: this.osAfter.y } : null;
        this.osAfter = { x: ix, y: iy };
        this.writeGraceUntil = this.now() + 80;
      } else {
        const p = this._os();
        if (p) this.osAfter = { x: p.x, y: p.y };
      }
    }
    return true;
  }

  _adopt(p) {
    this.cur = { x: p.x, y: p.y };
    this.target = null;
    this.lastInt = { x: p.x, y: p.y };
    this.osAfter = { x: p.x, y: p.y };
    this.settleUntil = this.now() + this.settleMs;
    this.onResync(p.x, p.y);
  }

  _stopTimer() { if (this.timer) { this.clearTimer(this.timer); this.timer = null; } }

  // true => a physical mouse/trackpad is in control right now: do not write.
  _externalActive(now) {
    if (!this.detectExternal) return false;
    if (this.extUntil) {
      const p = this._os();
      if (p && this.extPos && (Math.abs(p.x - this.extPos.x) > 1 || Math.abs(p.y - this.extPos.y) > 1)) {
        this.extPos = p; this.extUntil = now + this.extHold;   // still moving
        return true;
      }
      if (now < this.extUntil) return true;
      this.extUntil = 0; this.extPos = null;                   // device went quiet: continue from where it stopped
      if (p) this._adopt(p);
      return false;
    }
    if (!this.osAfter) return false;
    const p = this._os();
    if (!p) return false;
    if (Math.abs(p.x - this.osAfter.x) <= this.extPx && Math.abs(p.y - this.osAfter.y) <= this.extPx) return false;
    if (now < this.writeGraceUntil && this.osBefore &&
      Math.abs(p.x - this.osBefore.x) <= this.extPx && Math.abs(p.y - this.osBefore.y) <= this.extPx) return false;
    if (now - this.lastMoveAt > IDLE_REBASE_MS) { this._adopt(p); return false; }   // hand was away: nothing to fight
    this.extUntil = now + this.extHold; this.extPos = p;
    this.target = null; this._stopTimer();
    return true;
  }

  moveTo(x, y) {
    const now = this.now();
    const blocked = this._externalActive(now);
    this.lastMoveAt = now;
    if (blocked || now < this.settleUntil) return;
    this.target = { x, y };
    if (!this.glide || !this.cur) { this.cur = { x, y }; this._write(x, y); return; }
    if (!this.timer) { this.lastT = now; this.timer = this.setTimer(() => this._step(), this.stepMs); }
  }

  _step() {
    this.timer = null;
    const now = this.now();
    const dt = Math.min(50, Math.max(0, now - this.lastT));
    this.lastT = now;
    if (!this.target) return;
    if (this._externalActive(now)) return;
    if (!this.target) return;
    const dx = this.target.x - this.cur.x, dy = this.target.y - this.cur.y;
    if (Math.hypot(dx, dy) < 0.4) {                            // arrived: snap and idle (no timer while still)
      this.cur = { x: this.target.x, y: this.target.y };
      this._write(this.cur.x, this.cur.y);
      return;
    }
    const a = 1 - Math.exp(-dt / this.tau);
    this.cur.x += dx * a; this.cur.y += dy * a;
    this._write(this.cur.x, this.cur.y);
    this.timer = this.setTimer(() => this._step(), this.stepMs);
  }

  // Put the pointer exactly on the latest target. Called right before every click / press / release so
  // the click lands where the hand aimed, never somewhere along the glide.
  flush() {
    if (!this.target) return false;
    if (this._externalActive(this.now())) return false;
    if (!this.target) return false;
    this._stopTimer();
    this.cur = { x: this.target.x, y: this.target.y };
    return this._write(this.cur.x, this.cur.y);
  }

  dispose() { this._stopTimer(); }
}

module.exports = { CursorDriver, EXT_PX };
