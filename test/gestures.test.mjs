// Run: node test/gestures.test.mjs
// Tests: index-finger-only tracking, stillness, press / hold / drag / release.
import { GestureEngine } from '../renderer/gestures.mjs';

// pinch: false (open), 'near' (slightly close, ~0.25 palm lengths), true (touching properly, ~0.11)
function hand({ cx = 0.5, cy = 0.6, index = 'ext', middle = 'ext', ring = 'ext', pinky = 'ext', pinch = false }) {
  const lm = new Array(21);
  const P = (x, y) => ({ x, y });
  lm[0] = P(cx, cy);
  const mcp = { 5: P(cx - 0.03, cy - 0.09), 9: P(cx, cy - 0.10), 13: P(cx + 0.025, cy - 0.095), 17: P(cx + 0.05, cy - 0.085) };
  const finger = (m, state, lens) => {
    const b = mcp[m];
    if (state === 'ext') {
      lm[m] = b; lm[m + 1] = P(b.x, b.y - lens[0]); lm[m + 2] = P(b.x, b.y - lens[1]); lm[m + 3] = P(b.x, b.y - lens[2]);
    } else {
      lm[m] = b; lm[m + 1] = P(b.x, b.y - 0.03); lm[m + 2] = P(b.x, b.y - 0.01); lm[m + 3] = P(b.x, cy - 0.04);
    }
  };
  finger(5, index, [0.04, 0.065, 0.085]);
  finger(9, middle, [0.045, 0.072, 0.095]);
  finger(13, ring, [0.04, 0.065, 0.085]);
  finger(17, pinky, [0.03, 0.045, 0.06]);
  lm[1] = P(cx - 0.04, cy - 0.02); lm[2] = P(cx - 0.06, cy - 0.04); lm[3] = P(cx - 0.075, cy - 0.06);
  if (pinch === true) {
    lm[4] = P(lm[8].x + 0.008, lm[8].y + 0.008);      // ~0.113 palm lengths (touching)
  } else if (pinch === 'near') {
    lm[4] = P(lm[8].x - 0.025, lm[8].y);              // ~0.25 palm lengths (slightly close, NOT touching)
  } else {
    lm[4] = P(cx - 0.11, cy - 0.08);                  // open
  }
  return lm;
}

const SCREEN = { w: 1920, h: 1080 };
const FRAME = 16;
let failures = 0;
const ok = (cond, msg) => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${msg}`); if (!cond) failures++; };

function run() {
  const events = [];
  const eng = new GestureEngine(e => events.push(e), SCREEN);
  let t = 1000;
  let lastInfo = null;
  const step = (lm) => { lastInfo = eng.update(lm, t, 1); t += FRAME; return lastInfo; };
  return { eng, events, step, info: () => lastInfo, wait: (ms, lm) => { for (let i = 0; i < ms / FRAME; i++) step(lm); } };
}
const count = (ev, type) => ev.filter(e => e.type === type).length;
const last = (ev, type) => [...ev].reverse().find(e => e.type === type);

// Index anchor (0.5*PIP + 0.3*DIP + 0.2*tip) of hand({cx,cy}) with extended index is (cx-0.03, cy-0.1465).
// This pose lands it at screen centre.
const C = { cx: 0.53, cy: 0.6465 };
const jitter = (lm, k) => lm.map(p => ({ x: p.x + Math.sin(k * 12.9) * 0.0015, y: p.y + Math.cos(k * 7.7) * 0.0015 }));
const types = (ev) => ev.filter(e => e.type !== 'move').map(e => e.type).join(',');

// 1. Index finger lands at centre
{
  const r = run();
  r.wait(400, hand(C));
  const m = last(r.events, 'move');
  ok(m && Math.abs(m.x - 960) < 3 && Math.abs(m.y - 540) < 3, `index finger lands at screen centre (${m && m.x},${m && m.y})`);
  ok(r.info().anchor === 'index', 'always reports anchor=index');
}

// 2. Mirroring
{
  const r = run();
  r.wait(300, hand(C));
  const before = last(r.events, 'move').x;
  r.wait(500, hand({ ...C, cx: C.cx - 0.08 }));
  ok(last(r.events, 'move').x > before + 100, 'mirrored: hand left in image -> cursor right on screen');
}

// 3. Still finger with landmark noise -> pointer stays still
{
  const r = run();
  r.wait(400, hand(C));
  const n = count(r.events, 'move');
  for (let k = 0; k < 120; k++) r.step(jitter(hand(C), k));
  ok(count(r.events, 'move') - n === 0, 'noisy but still finger => zero cursor movement');
}

// 4. Smooth following
{
  const r = run();
  r.wait(300, hand(C));
  const start = r.events.length;
  for (let k = 0; k < 60; k++) r.step(hand({ ...C, cx: C.cx - k * 0.002 }));
  const mv = r.events.slice(start).filter(e => e.type === 'move');
  let maxStep = 0;
  for (let i = 1; i < mv.length; i++) maxStep = Math.max(maxStep, Math.hypot(mv[i].x - mv[i - 1].x, mv[i].y - mv[i - 1].y));
  ok(mv.length > 20 && mv[mv.length - 1].x > 960 + 150, 'slow deliberate movement is followed');
  ok(maxStep < 60, `movement is smooth (max step ${maxStep.toFixed(1)}px)`);
}

// 5. Fingertip / DIP covered by other fingers (noisy landmarks) -> pointer stays near-still
{
  const r = run();
  r.wait(400, hand(C));
  let maxDev = 0;
  for (let k = 0; k < 150; k++) {
    const lm = hand(C);
    const n = Math.sin(k * 3.1) * 0.02, m = Math.cos(k * 5.3) * 0.02;
    lm[8] = { x: lm[8].x + n, y: lm[8].y + m };
    lm[7] = { x: lm[7].x + m * 0.6, y: lm[7].y + n * 0.6 };
    r.step(lm);
    const c = r.info().cursor; maxDev = Math.max(maxDev, Math.hypot(c.x - 960, c.y - 540));
  }
  ok(maxDev < 25, `covered/noisy fingertip barely moves the pointer (max dev ${maxDev.toFixed(1)}px)`);
}

// 6. One-frame tracking glitch (teleport) is ignored
{
  const r = run();
  r.wait(400, hand(C));
  const bad = hand({ ...C, cx: C.cx - 0.25, cy: C.cy + 0.15 });
  r.step(bad); r.step(bad);
  const c = r.info().cursor;
  r.wait(100, hand(C));
  ok(Math.hypot(c.x - 960, c.y - 540) < 15, 'brief tracking teleport does not move the pointer');
}

// 7. Slightly close thumb + index does NOT press
{
  const r = run();
  r.wait(300, hand(C));
  r.wait(200, hand({ ...C, pinch: 'near' }));
  r.wait(200, hand(C));
  ok(types(r.events) === '', 'slightly close thumb+index does NOT press');
}

// 8. Pinch = down, release = up (a click)
{
  const r = run();
  r.wait(300, hand(C));
  r.wait(150, hand({ ...C, pinch: true }));
  ok(types(r.events) === 'down', 'pinch presses the button');
  r.wait(150, hand(C));
  ok(types(r.events) === 'down,up', 'opening fingers releases it => normal click');
}

// 9. Hold = button stays down, no extra events
{
  const r = run();
  r.wait(300, hand(C));
  r.wait(1500, hand({ ...C, pinch: true }));
  ok(types(r.events) === 'down', 'holding pinch keeps button down (no spam, no early up)');
  ok(r.info().mode === 'hold', 'mode reports hold');
  r.wait(150, hand(C));
  ok(types(r.events) === 'down,up', 'release after hold => up');
}

// 10. Cursor frozen while pressing (small drift), no jump after release
{
  const r = run();
  r.wait(400, hand(C));
  const before = last(r.events, 'move');
  const n = count(r.events, 'move');
  r.wait(100, hand({ ...C, cx: C.cx - 0.004, pinch: true }));
  r.wait(200, hand({ ...C, cx: C.cx - 0.006, cy: C.cy + 0.003, pinch: true }));
  ok(count(r.events, 'move') === n, 'cursor does not move while pinching with small hand drift');
  r.wait(300, hand({ ...C, cx: C.cx - 0.006, cy: C.cy + 0.003 }));
  const after = last(r.events, 'move');
  ok(Math.hypot(after.x - before.x, after.y - before.y) < 15, 'no cursor jump after release');
}

// 11. Drag: pinch, hold, move hand, release
{
  const r = run();
  r.wait(400, hand(C));
  r.wait(150, hand({ ...C, pinch: true }));
  const iDown = r.events.length;
  const startPos = last(r.events, 'move');
  for (let k = 1; k <= 50; k++) r.step(hand({ ...C, cx: C.cx - k * 0.004, pinch: true }));
  const drag = r.events.slice(iDown).filter(e => e.type === 'move');
  ok(drag.length > 10 && drag[drag.length - 1].x > startPos.x + 200, 'holding pinch and moving drags the cursor');
  ok(Math.hypot(drag[0].x - startPos.x, drag[0].y - startPos.y) < 60, 'drag starts without a jump');
  ok(types(r.events) === 'down', 'no up while dragging');
  const endX = last(r.events, 'move').x;
  r.wait(150, hand({ ...C, cx: C.cx - 0.2 }));
  ok(types(r.events) === 'down,up' && Math.abs(last(r.events, 'move').x - endX) < 20, 'release ends drag where it is');
}

// 12. One-frame release glitch mid-drag does not drop the button
{
  const r = run();
  r.wait(300, hand(C));
  r.wait(150, hand({ ...C, pinch: true }));
  r.step(hand(C));
  r.wait(150, hand({ ...C, pinch: true }));
  ok(types(r.events) === 'down', 'single open frame does not release the button');
}

// 13. Two taps => two down/up pairs
{
  const r = run();
  r.wait(300, hand(C));
  r.wait(120, hand({ ...C, pinch: true }));
  r.wait(150, hand(C));
  r.wait(120, hand({ ...C, pinch: true }));
  r.wait(150, hand(C));
  ok(types(r.events) === 'down,up,down,up', 'two pinch-release cycles => two clicks');
}

// 14. 2-frame noise does not press
{
  const r = run();
  r.wait(300, hand(C));
  r.step(hand({ ...C, pinch: true }));
  r.step(hand({ ...C, pinch: true }));
  r.wait(200, hand(C));
  ok(types(r.events) === '', '2-frame pinch noise does not press');
}

// 15. Hand lost while button down -> button released (never stuck)
{
  const r = run();
  r.wait(300, hand(C));
  r.wait(200, hand({ ...C, pinch: true }));
  r.wait(500, null);
  ok(types(r.events) === 'down,up', 'losing the hand while pressed releases the button');
}

// 16. Hand lost and reacquired cleanly
{
  const r = run();
  r.wait(300, hand(C));
  r.wait(400, null);
  r.wait(300, hand({ cx: 0.45, cy: 0.60 }));
  ok(types(r.events) === '' && count(r.events, 'move') > 0, 'hand lost and reacquired cleanly with no phantom press');
}

console.log(failures ? `\n${failures} FAILED` : '\nall passed');
process.exit(failures ? 1 : 0);