// Tests for cursor-driver.js (glide + physical mouse/trackpad sharing). Run: node test/cursor-driver.test.mjs
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { CursorDriver } = require('../cursor-driver.js');

let failed = 0;
const ok = (cond, name) => { if (cond) console.log('PASS ', name); else { failed++; console.log('FAIL ', name); } };

// ---- fakes: a pointer that only moves when written to (or when the "trackpad" moves it), a clock, a timer queue ----
function rig(opts = {}) {
  const os = { x: 500, y: 400 };
  const writes = [];
  const libnut = {
    moveMouse(x, y) { os.x = x; os.y = y; writes.push([x, y]); },
    dragMouse(x, y) { os.x = x; os.y = y; writes.push([x, y, 'drag']); },
    getMousePos() { return { x: os.x, y: os.y }; },
  };
  let t = 1000; const timers = [];
  const resyncs = [];
  const d = new CursorDriver({
    libnut, platform: opts.platform || 'win32', glide: opts.glide !== false, tauMs: 20, extHoldMs: 600,
    now: () => t,
    setTimer: (fn, ms) => { const h = { fn, at: t + ms }; timers.push(h); return h; },
    clearTimer: (h) => { const i = timers.indexOf(h); if (i >= 0) timers.splice(i, 1); },
    isDown: () => !!opts.down,
    onResync: (x, y) => resyncs.push([x, y]),
  });
  const advance = (ms, stepEvery = 8) => {
    const end = t + ms;
    while (t < end) {
      t = Math.min(end, t + stepEvery);
      for (const h of timers.filter((x) => x.at <= t)) { timers.splice(timers.indexOf(h), 1); h.fn(); }
    }
  };
  return { d, os, writes, resyncs, advance, now: () => t, setNow: (v) => { t = v; } };
}

// 1. glide: a 30 fps hand (one jump every 33 ms) produces many small OS moves, not a few big steps
{
  const r = rig();
  r.d.moveTo(500, 400);                    // first move snaps (no glide from nowhere)
  r.advance(40);
  r.writes.length = 0;
  for (let i = 1; i <= 10; i++) { r.d.moveTo(500 + i * 30, 400); r.advance(33); }   // 30 px per camera frame
  const xs = r.writes.map((w) => w[0]);
  ok(r.writes.length > 30, `glide turns 10 camera frames into many OS moves (${r.writes.length})`);
  const steps = xs.slice(1).map((x, i) => x - xs[i]);
  ok(Math.max(...steps) <= 15, `largest single OS step is small (${Math.max(...steps)} px, was 30 without glide)`);
  ok(xs.every((x, i) => i === 0 || x >= xs[i - 1]), 'moves are monotonic (no overshoot / wobble)');
  r.advance(200);
  ok(r.os.x === 800, `ends exactly on the target (${r.os.x})`);
}

// 2. glide stops its timer when idle (no CPU burn while the hand is still)
{
  const r = rig();
  r.d.moveTo(100, 100); r.d.moveTo(200, 200); r.advance(300);
  ok(r.d.timer === null, 'no timer left running after arrival');
}

// 3. flush(): a click lands exactly on the target, not mid-glide
{
  const r = rig();
  r.d.moveTo(100, 100); r.advance(30);
  r.d.moveTo(900, 700);                    // far jump, glide just started
  r.advance(10);
  ok(!(r.os.x === 900), 'mid-glide the pointer has not arrived yet');
  r.d.flush();
  ok(r.os.x === 900 && r.os.y === 700, 'flush() puts the pointer on the target before a click');
}

// 4. trackpad takes over: hand moves are dropped while the physical device moves, then the engine is re-synced
{
  const r = rig();
  r.d.moveTo(300, 300); r.advance(50);
  r.d.moveTo(320, 300); r.advance(40);
  r.os.x = 900; r.os.y = 650;              // user touches the trackpad
  r.writes.length = 0;
  r.d.moveTo(330, 300); r.advance(40);     // hand frame arrives while trackpad owns the pointer
  ok(r.writes.length === 0, 'hand does not fight the trackpad (no writes)');
  ok(r.os.x === 900 && r.os.y === 650, 'trackpad position is left alone');
  r.os.x = 910; r.advance(100); r.d.moveTo(335, 300);   // trackpad still moving
  ok(r.writes.length === 0, 'still no writes while the trackpad keeps moving');
  r.advance(700);                          // trackpad quiet for longer than the hold
  r.d.moveTo(340, 300);
  ok(r.resyncs.length === 1 && r.resyncs[0][0] === 910 && r.resyncs[0][1] === 650, `engine re-synced to the real pointer (${JSON.stringify(r.resyncs)})`);
  r.d.moveTo(913, 652); r.advance(30);      // stale frame inside the settle window is ignored
  ok(r.writes.length === 0, 'moves computed before the engine re-synced are ignored (no snap-back blip)');
  r.advance(150);
  r.d.moveTo(930, 655); r.advance(200);     // engine now emits positions relative to the adopted pointer
  ok(r.writes.length > 0, 'hand control resumes after the trackpad goes quiet');
  const first = r.writes[0];
  ok(Math.abs(first[0] - 910) < 40 && Math.abs(first[1] - 650) < 40, `resumes from the trackpad position, no snap-back (${first})`);
}

// 5. hand was away for a while: trackpad movement is adopted silently, hand is NOT blocked
{
  const r = rig();
  r.d.moveTo(300, 300); r.advance(50);
  r.advance(2000);                         // hand absent
  r.os.x = 1200; r.os.y = 500;             // trackpad moved meanwhile
  r.d.moveTo(310, 305);
  ok(r.resyncs.length === 1, 'idle rebase adopts the OS pointer');
  r.advance(100);
  ok(r.writes.length > 0 && r.d.extUntil === 0, 'hand is not locked out after an idle rebase');
}

// 6. small OS rounding / DPI differences (<= 4 px) are not mistaken for a trackpad
{
  const r = rig();
  r.d.moveTo(300, 300); r.advance(50);
  r.os.x += 2; r.os.y -= 3;
  r.d.moveTo(340, 300); r.advance(100);
  ok(r.resyncs.length === 0 && r.d.extUntil === 0, 'tiny pointer drift is ignored');
}

// 7. macOS: dragged events while the button is held
{
  const r = rig({ platform: 'darwin', down: true, glide: false });
  r.d.moveTo(400, 400);
  ok(r.writes.length === 1 && r.writes[0][2] === 'drag', 'darwin + button held uses dragMouse');
}

// 8. glide off (e.g. macOS default): behaves like a straight pass-through
{
  const r = rig({ glide: false });
  r.d.moveTo(100, 100); r.d.moveTo(200, 150);
  ok(r.writes.length === 2 && r.os.x === 200 && r.os.y === 150, 'glide off writes every target directly');
}

// 9. a libnut without getMousePos must not break anything
{
  const writes = [];
  const d = new CursorDriver({ libnut: { moveMouse: (x, y) => writes.push([x, y]), getMousePos() { throw new Error('nope'); } }, platform: 'win32', glide: false });
  d.moveTo(10, 10); d.moveTo(20, 20);
  ok(writes.length === 2, 'works even if getMousePos throws (sharing check just turns itself off)');
}

// 10. win32 async SendInput: GetCursorPos still returning the pre-move position briefly does not lock out hand moves
{
  const os = { x: 100, y: 100 };
  let t = 1000, resyncs = 0;
  const writes = [];
  const d = new CursorDriver({
    libnut: {
      moveMouse(x, y) { writes.push([x, y]); }, // simulates SendInput queuing async while os stays stale for a few ms
      getMousePos() { return { x: os.x, y: os.y }; },
    },
    platform: 'win32', glide: false, now: () => t, onResync: () => { resyncs++; },
  });
  d.moveTo(100, 100);
  t += 10; d.moveTo(140, 100);             // os is still (100,100) right after SendInput
  t += 10; os.x = 140; d.moveTo(180, 100);  // SendInput caught up; hand moves again
  ok(resyncs === 0 && d.extUntil === 0 && writes.length === 3, 'win32 async SendInput lag does not trigger false trackpad lockout');
}

console.log(failed ? `\n${failed} FAILED` : '\nall passed');
process.exit(failed ? 1 : 0);
