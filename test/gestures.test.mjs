// Run: node test/gestures.test.mjs
// Tests: palm tracking, fist clutch, thumb+index click/drag, thumb+pinky right click, middle/ring pinch ignored.
import { GestureEngine, WIN_TUNING } from '../renderer/gestures.mjs';

// `node test/gestures.test.mjs --win` runs every test with the noise-tolerant webcam profile used on Windows.
const WIN = process.argv.includes('--win');
console.log(`# profile: ${WIN ? 'windows (WIN_TUNING)' : 'default (macOS)'}`);

// pinch (thumb <-> INDEX tip): false (open), 'near' (~0.5 palm lengths), true (touching, ~0.11)
// pinch: 'middle' puts the thumb on the MIDDLE tip instead (must NOT press)
function hand({ cx = 0.5, cy = 0.6, index = 'ext', middle = 'ext', ring = 'ext', pinky = 'ext', pinch = false, fist = false }) {
  if (fist) { index = middle = ring = pinky = 'curl'; }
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
    lm[4] = P(lm[8].x - 0.05, lm[8].y);               // ~0.5 palm lengths (clearly apart, NOT touching)
  } else if (pinch === 'middle') {
    lm[4] = P(lm[12].x + 0.008, lm[12].y + 0.008);
  } else if (pinch === 'ring') {
    lm[4] = P(lm[16].x + 0.008, lm[16].y + 0.008);
  } else if (pinch === 'pinky') {
    lm[4] = P(lm[20].x + 0.008, lm[20].y + 0.008);
  } else if (fist) {
    lm[4] = P(cx - 0.03, cy - 0.10);                  // thumb tucked across the fingers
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
  const eng = new GestureEngine(e => events.push(e), SCREEN, WIN ? WIN_TUNING : {});
  let t = 1000;
  let lastInfo = null;
  const step = (lm) => { lastInfo = eng.update(lm, t, 1); t += FRAME; return lastInfo; };
  return { eng, events, step, info: () => lastInfo, wait: (ms, lm) => { for (let i = 0; i < ms / FRAME; i++) step(lm); } };
}
const count = (ev, type) => ev.filter(e => e.type === type).length;
const last = (ev, type) => [...ev].reverse().find(e => e.type === type);

// Palm anchor of hand({cx,cy}) is (cx+0.0065, cy-0.07475). This pose lands it at screen centre.
const C = { cx: 0.4935, cy: 0.57475 };
const jitter = (lm, k) => lm.map(p => ({ x: p.x + Math.sin(k * 12.9) * 0.0015, y: p.y + Math.cos(k * 7.7) * 0.0015 }));
const types = (ev) => ev.filter(e => e.type !== 'move').map(e => e.type).join(',');

// 1. Palm centre lands at screen centre
{
  const r = run();
  r.wait(400, hand(C));
  const m = last(r.events, 'move');
  ok(m && Math.abs(m.x - 960) < 3 && Math.abs(m.y - 540) < 3, `palm centre lands at screen centre (${m && m.x},${m && m.y})`);
  ok(r.info().anchor === 'palm', 'tracks the palm');
}

// 2. Mirroring
{
  const r = run();
  r.wait(300, hand(C));
  const before = last(r.events, 'move').x;
  r.wait(500, hand({ ...C, cx: C.cx - 0.08 }));
  ok(last(r.events, 'move').x > before + 100, 'mirrored: hand left in image -> cursor right on screen');
}

// 3. Still hand with noise -> pointer still
{
  const r = run();
  r.wait(400, hand(C));
  const n = count(r.events, 'move');
  for (let k = 0; k < 120; k++) r.step(jitter(hand(C), k));
  ok(count(r.events, 'move') - n === 0, 'noisy but still hand => zero cursor movement');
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

// 5. Any single finger curling / hiding never moves the pointer (no finger identity needed)
{
  const r = run();
  r.wait(400, hand(C));
  const n = count(r.events, 'move');
  r.wait(250, hand({ ...C, index: 'curl' }));
  r.wait(250, hand({ ...C, middle: 'curl' }));
  r.wait(250, hand({ ...C, index: 'curl', middle: 'curl' }));
  r.wait(250, hand(C));
  ok(count(r.events, 'move') === n && types(r.events) === '', 'curling index / middle never moves or presses');
}

// 6. One-frame tracking teleport ignored
{
  const r = run();
  r.wait(400, hand(C));
  const bad = hand({ ...C, cx: C.cx - 0.25, cy: C.cy + 0.15 });
  r.step(bad); r.step(bad);
  const c = r.info().cursor;
  r.wait(100, hand(C));
  ok(Math.hypot(c.x - 960, c.y - 540) < 15, 'brief tracking teleport does not move the pointer');
}

// 7. Slightly close thumb+index does NOT press
{
  const r = run();
  r.wait(300, hand(C));
  r.wait(200, hand({ ...C, pinch: 'near' }));
  r.wait(200, hand(C));
  ok(types(r.events) === '', 'slightly close thumb+index does NOT press');
}

// 8. Pinch = down, release = up
{
  const r = run();
  r.wait(300, hand(C));
  r.wait(150, hand({ ...C, pinch: true }));
  ok(types(r.events) === 'down', 'thumb+index pinch presses the button instantly');
  r.wait(150, hand(C));
  ok(types(r.events) === 'down,up', 'opening releases it => normal click');
}

// 8b. Pinch works even with the other fingers relaxed/curled
{
  const r = run();
  r.wait(300, hand({ ...C, middle: 'curl', ring: 'curl', pinky: 'curl' }));
  r.wait(150, hand({ ...C, middle: 'curl', ring: 'curl', pinky: 'curl', pinch: true }));
  r.wait(150, hand({ ...C, middle: 'curl', ring: 'curl', pinky: 'curl' }));
  ok(types(r.events) === 'down,up', 'pinch works with other fingers curled');
}

// 9. Hold = button stays down
{
  const r = run();
  r.wait(300, hand(C));
  r.wait(1500, hand({ ...C, pinch: true }));
  ok(types(r.events) === 'down' && r.info().mode === 'hold', 'holding pinch still keeps button down (press, no drag)');
  r.wait(150, hand(C));
  ok(types(r.events) === 'down,up', 'release after hold => up');
}

// 10. Cursor frozen while pressing, no jump after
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

// 11. Drag
{
  const r = run();
  r.wait(400, hand(C));
  r.wait(150, hand({ ...C, pinch: true }));
  r.wait(300, hand({ ...C, pinch: true }));   // hold -> drag begins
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

// 12. One-frame release glitch mid-hold does not drop the button
{
  const r = run();
  r.wait(300, hand(C));
  r.wait(150, hand({ ...C, pinch: true }));
  r.step(hand(C));
  r.wait(150, hand({ ...C, pinch: true }));
  ok(types(r.events) === 'down', 'single open frame does not release the button');
}

// 13. Two taps
{
  const r = run();
  r.wait(300, hand(C));
  r.wait(120, hand({ ...C, pinch: true }));
  r.wait(150, hand(C));
  r.wait(120, hand({ ...C, pinch: true }));
  r.wait(150, hand(C));
  ok(types(r.events) === 'down,up,down,up', 'two pinch-release cycles => two clicks');
}

// 14. 2-frame noise
{
  const r = run();
  r.wait(300, hand(C));
  r.step(hand({ ...C, pinch: true }));
  r.wait(200, hand(C));
  ok(types(r.events) === '', '1-frame pinch noise does not press');
}

// 15. Hand lost while pressed -> released
{
  const r = run();
  r.wait(300, hand(C));
  r.wait(200, hand({ ...C, pinch: true }));
  r.wait(500, null);
  ok(types(r.events) === 'down,up', 'losing the hand while pressed releases the button');
}

// 16. Reacquire
{
  const r = run();
  r.wait(300, hand(C));
  r.wait(400, null);
  r.wait(300, hand({ cx: 0.45, cy: 0.60 }));
  ok(types(r.events) === '' && count(r.events, 'move') > 0, 'hand lost and reacquired cleanly');
}

// 17. Right click: thumb + pinky tap
{
  const r = run();
  r.wait(400, hand(C));
  const n = count(r.events, 'move');
  r.wait(150, hand({ ...C, pinch: 'pinky' }));
  ok(types(r.events) === '', 'thumb+pinky does not press the left button');
  r.wait(150, hand(C));
  ok(types(r.events) === 'rclick' && count(r.events, 'move') === n, 'thumb+pinky tap => one right click, pointer still');
}

// 17b. Long thumb+pinky hold cancels (no right click)
{
  const r = run();
  r.wait(300, hand(C));
  r.wait(1500, hand({ ...C, pinch: 'pinky' }));
  r.wait(150, hand(C));
  ok(types(r.events) === '', 'long thumb+pinky hold does not right click');
}

// 18. Thumb + middle / ring does nothing at all (no click, no scroll, no right click)
for (const f of ['middle', 'ring']) {
  const r = run();
  r.wait(400, hand(C));
  r.wait(300, hand({ ...C, pinch: f }));
  r.wait(150, hand(C));
  ok(types(r.events) === '', `thumb+${f} does nothing`);
}

// 19. Fist = clutch: pointer pauses, hand can be repositioned, cursor continues from where it was
{
  const r = run();
  r.wait(400, hand(C));
  const hold = last(r.events, 'move');
  r.wait(150, hand({ ...C, fist: true }));
  ok(r.info().mode === 'clutch', 'fist enters clutch (paused)');
  const n = count(r.events, 'move');
  for (let k = 1; k <= 40; k++) r.step(hand({ ...C, cx: C.cx - k * 0.003, cy: C.cy + k * 0.002, fist: true }));
  ok(count(r.events, 'move') === n, 'moving the fist does not move the pointer');
  const moved = { cx: C.cx - 0.12, cy: C.cy + 0.08 };
  r.wait(300, hand(moved));
  const after = last(r.events, 'move');
  ok(Math.hypot(after.x - hold.x, after.y - hold.y) < 15, 'opening the hand elsewhere: no jump, cursor stays where it was');
  r.wait(500, hand({ ...moved, cx: moved.cx - 0.05 }));
  ok(last(r.events, 'move').x > hold.x + 100, 'then moving the hand moves the cursor relatively');
  ok(types(r.events) === '', 'clutch never presses anything');
}

// 19b. Fist clutch -> reposition lower with brief hand loss (>200ms) -> cursor stays where it was, does not jump to bottom
{
  const r = run();
  r.wait(400, hand({ cx: 0.5, cy: 0.58 }));
  const hold = last(r.events, 'move');
  r.wait(150, hand({ cx: 0.5, cy: 0.58, fist: true }));
  r.wait(350, null); // hand drops tracking while lowering to a comfortable position
  const lowPos = { cx: 0.5, cy: 0.72 };
  r.wait(250, hand(lowPos));
  const after = last(r.events, 'move');
  ok(Math.hypot(after.x - hold.x, after.y - hold.y) < 15, 'clutch + hand loss while lowering: cursor stays where it was (no jump to bottom)');
  r.wait(400, hand({ cx: 0.5, cy: 0.65 })); // move up slightly from the lower comfortable position
  ok(last(r.events, 'move').y < hold.y - 80, 'moving up from lower position continues upward from previous cursor position');
}

// 20. Fist with thumb resting on curled index does not press
{
  const r = run();
  r.wait(300, hand(C));
  r.wait(300, hand({ ...C, fist: true, pinch: true }));
  ok(types(r.events) === '', 'fist (thumb on fingers) is not a click');
}


// ---- Reels: V sign = NEXT, rock sign (index + pinky) = PREVIOUS. Held ~0.2 s, fires once, no motion needed ----
const V = (o = {}) => hand({ ...C, ring: 'curl', pinky: 'curl', ...o });
const ROCK = (o = {}) => hand({ ...C, middle: 'curl', ring: 'curl', ...o });
const reels = (ev) => ev.filter(e => e.type === 'reel');
const dirs = (r) => reels(r.events).map(e => e.dir).join(',');
const rot = (lm, deg) => { const a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), o = lm[0]; return lm.map(p => ({ x: o.x + (p.x - o.x) * c - (p.y - o.y) * s, y: o.y + (p.x - o.x) * s + (p.y - o.y) * c })); };

{ // V held => one NEXT, only after the short hold
  const r = run(); r.wait(300, hand(C));
  r.wait(100, V()); ok(reels(r.events).length === 0, 'V not held long enough: nothing yet');
  r.wait(300, V()); ok(dirs(r) === 'next', `V held => NEXT (${dirs(r)})`);
  r.wait(2000, V()); ok(dirs(r) === 'next', 'keeps holding V: still just one reel');
  ok(r.info().mode === 'reelDone', 'shows done');
}
{ // rock held => PREVIOUS
  const r = run(); r.wait(300, hand(C)); r.wait(400, ROCK());
  ok(dirs(r) === 'prev', `rock sign => PREVIOUS (${dirs(r)})`);
}
{ // re-arm by changing shape; alternating works every time, and moving the hand around never fires anything
  const r = run(); r.wait(300, hand(C)); const want = [];
  for (let i = 0; i < 4; i++) { r.wait(400, V()); want.push('next'); r.wait(300, hand(C)); r.wait(400, ROCK()); want.push('prev'); r.wait(300, hand(C)); }
  ok(dirs(r) === want.join(','), `8 alternating reels all correct (${dirs(r)})`);
}
{ // hand moving up/down/sideways while holding the pose: still exactly one reel, no opposite one
  const r = run(); r.wait(300, hand(C));
  for (let k = 0; k < 40; k++) r.step(V({ cy: C.cy - k * 0.004 }));
  for (let k = 0; k < 40; k++) r.step(V({ cy: C.cy - 0.16 + k * 0.006 }));
  ok(dirs(r) === 'next', `moving the hand while posing never causes the opposite reel (${dirs(r)})`);
}
{ // works at any angle
  for (const deg of [-70, -35, 35, 70, 120]) {
    const r = run(); r.wait(300, hand(C)); r.wait(400, rot(V(), deg));
    const r2 = run(); r2.wait(300, hand(C)); r2.wait(400, rot(ROCK(), deg));
    ok(dirs(r) === 'next' && dirs(r2) === 'prev', `rotated ${deg}°: V=next, rock=prev`);
  }
}
{ // brief flicker (2 frames) of the pose does not reset the hold
  const r = run(); r.wait(300, hand(C)); r.wait(100, V()); r.wait(32, hand(C)); r.wait(200, V());
  ok(dirs(r) === 'next', 'tiny dropout inside the hold still fires');
}
{ // passing through the pose briefly, other shapes, pinches never fire
  const r = run(); r.wait(300, hand(C));
  r.wait(100, V()); r.wait(300, hand(C)); r.wait(100, ROCK()); r.wait(300, hand(C));
  r.wait(300, hand({ ...C, ring: 'curl', pinky: 'curl', middle: 'curl' }));      // pointing
  r.wait(300, hand({ ...C, pinky: 'curl' }));                                    // three fingers
  r.wait(300, hand({ ...C, fist: true }));
  r.wait(300, hand({ ...C, pinch: true })); r.wait(300, hand(C));
  ok(reels(r.events).length === 0, 'quick passes, pointing, 3 fingers, fist, pinch never fire reels');
}
{ // thumb resting on folded fingers is fine
  const r = run(); r.wait(300, hand(C)); r.wait(400, V({ pinch: 'ring' }));
  ok(dirs(r) === 'next' && count(r.events, 'down') === 0, 'V with thumb on ring: reel, no click');
}
{ // rock with thumb touching pinky must not be a reel (that is scroll)
  const r = run(); r.wait(300, hand(C)); r.wait(400, ROCK({ pinch: 'pinky' }));
  ok(reels(r.events).length === 0, 'thumb+pinky pinch is not a reel');
}

// 17. No invisible wall: after ANY gesture that freezes/rebases the pointer, the whole screen stays reachable.
{
  // hand whose palm anchor maps to screen x = sx (zone is 0.36 wide, mirrored) / y = sy
  const at = (sx, sy = 540, extra = {}) => {
    const ax = 1 - ((sx / SCREEN.w - 0.5) * 0.36 + 0.5);
    const ay = (sy / SCREEN.h - 0.5) * 0.26 + 0.5;
    return hand({ cx: ax - 0.0065, cy: ay + 0.07475, ...extra });
  };
  const sweepX = (r, from, to, extra) => {
    const n = r.events.length, dir = to > from ? 1 : -1;
    for (let x = from; dir > 0 ? x <= to : x >= to; x += 20 * dir) r.wait(32, at(x, 540, extra));
    const xs = r.events.slice(n).filter(e => e.type === 'move').map(e => e.x);
    return xs.length ? { min: Math.min(...xs), max: Math.max(...xs) } : { min: NaN, max: NaN };
  };
  const reachesBoth = (r) => {
    const a = sweepX(r, 2300, -400), b = sweepX(r, -400, 2300);
    return Math.min(a.min, b.min) < 40 && Math.max(a.max, b.max) > SCREEN.w - 40;
  };

  { // fist clutch, repositioned to the right edge of the zone
    const r = run(); r.wait(400, at(960));
    r.wait(300, at(960, 540, { fist: true })); r.wait(300, at(1900, 540, { fist: true })); r.wait(300, at(1900));
    ok(reachesBoth(r), 'after fist clutch at the zone edge, cursor still reaches both screen edges');
  }
  { // fist clutch, repositioned to the left edge of the zone
    const r = run(); r.wait(400, at(960));
    r.wait(300, at(960, 540, { fist: true })); r.wait(300, at(20, 540, { fist: true })); r.wait(300, at(20));
    ok(reachesBoth(r), 'after fist clutch at the OTHER zone edge, cursor still reaches both screen edges');
  }
  { // pinch-drag far to the right, release, then sweep
    const r = run(); r.wait(400, at(300));
    r.wait(200, at(300, 540, { pinch: true })); r.wait(300, at(1700, 540, { pinch: true })); r.wait(300, at(1700));
    ok(reachesBoth(r), 'after a pinch-drag, cursor still reaches both screen edges');
  }
  { // click (quick pinch) while the hand is at the zone edge
    const r = run(); r.wait(400, at(1900));
    r.wait(150, at(1900, 540, { pinch: true })); r.wait(300, at(1900));
    ok(reachesBoth(r), 'after a click at the zone edge, cursor still reaches both screen edges');
  }
  { // vertical: clutch at the bottom of the zone, then sweep the full height
    const r = run(); r.wait(400, at(960, 540));
    r.wait(300, at(960, 540, { fist: true })); r.wait(300, at(960, 1070, { fist: true })); r.wait(300, at(960, 1070));
    const n = r.events.length;
    for (let y = 1300; y >= -250; y -= 15) r.wait(32, at(960, y));
    for (let y = -250; y <= 1300; y += 15) r.wait(32, at(960, y));
    const ys = r.events.slice(n).filter(e => e.type === 'move').map(e => e.y);
    ok(Math.min(...ys) < 40 && Math.max(...ys) > SCREEN.h - 40, 'after a clutch at the bottom of the zone, cursor still reaches top and bottom');
  }
  { // stress: many random clutch / pinch / reposition cycles, then a full sweep must still reach both edges
    let seed = 12345; const rnd = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
    const r = run(); r.wait(400, at(960));
    for (let i = 0; i < 40; i++) {
      const x = Math.round(rnd() * 1900), kind = Math.floor(rnd() * 3);
      if (kind === 0) { r.wait(150, at(x, 540, { fist: true })); r.wait(150, at(x)); }
      else if (kind === 1) { r.wait(120, at(x, 540, { pinch: true })); r.wait(150, at(x)); }
      else r.wait(200, at(x));
    }
    ok(reachesBoth(r), 'stress: 40 random clutch/pinch/move cycles never create a wall');
  }
  { // the cursor never leaves the screen
    const r = run(); r.wait(300, at(960));
    for (let x = 0; x <= 1900; x += 50) r.wait(32, at(x, 0));
    const mv = r.events.filter(e => e.type === 'move');
    ok(mv.every(e => e.x >= 0 && e.x <= SCREEN.w - 1 && e.y >= 0 && e.y <= SCREEN.h - 1), 'cursor always stays inside the screen');
  }
}

// ---------- thumb gestures (volume / brightness) + click, at many hand angles ----------
{
  const knobs = (ev, target) => ev.filter(e => e.type === 'knob' && e.target === target);
  const net = (ev, target) => knobs(ev, target).reduce((a, e) => a + e.amount, 0);
  // rotate a hand about the wrist (screen angle, radians; aspect 1)
  const rot = (lm, a) => lm.map(p => {
    const w = lm[0], dx = p.x - w.x, dy = p.y - w.y;
    return { x: w.x + dx * Math.cos(a) - dy * Math.sin(a), y: w.y + dx * Math.sin(a) + dy * Math.cos(a), z: p.z };
  });
  // thumb straight out of the fist, pointing `deg` degrees from straight-up (positive = toward screen right)
  const withThumb = (lm, deg, len = 0.045) => {
    const a = deg * Math.PI / 180; lm[2] = { x: lm[2].x - 0.015, y: lm[2].y }; const b = lm[2];
    const q = (k) => ({ x: b.x + Math.sin(a) * len * k, y: b.y - Math.cos(a) * len * k });
    lm[3] = q(1); lm[4] = q(2); return lm;
  };
  const volHand = (deg, loose = false) => {
    const lm = hand({ ...C, fist: true });
    if (loose) for (const m of [8, 12, 16, 20]) lm[m] = { x: lm[m].x, y: lm[m].y - 0.035 };   // loosely curled, not clenched
    return withThumb(lm, deg);
  };
  const shakaHand = (deg) => withThumb(hand({ ...C, index: 'curl', middle: 'curl', ring: 'curl', pinky: 'ext' }), deg);

  for (const deg of [0, -15, -20, -25]) {
    const r = run(); r.wait(300, hand(C)); r.wait(400, hand({ ...C, fist: true })); r.wait(1500, volHand(deg));
    ok(net(r.events, 'volume') > 0, `thumbs-up ${deg} deg from vertical raises volume`);
  }
  for (const deg of [180, 165, -165, 155, 140, -140, -130, 125, -125, 120, -120]) {
    const r = run(); r.wait(300, hand(C)); r.wait(400, hand({ ...C, fist: true })); r.wait(1500, volHand(deg));
    ok(net(r.events, 'volume') < 0, `thumbs-down ${deg} deg lowers volume`);
  }
  {
    const r = run(); r.wait(300, hand(C)); r.wait(400, hand({ ...C, fist: true })); r.wait(1500, volHand(0, true));
    ok(net(r.events, 'volume') > 0, 'loose (un-clenched) fist + thumb up still raises volume');
  }
  { // thumb only half straight (bent at the joint) while pausing must NOT change volume
    const bent = (deg, ang) => {
      const lm = volHand(deg), b = lm[2], a = ang * Math.PI / 180;
      lm[3] = { x: b.x, y: b.y - 0.045 }; lm[4] = { x: b.x + Math.sin(a) * 0.045, y: b.y - 0.045 - Math.cos(a) * 0.045 }; return lm;
    };
    for (const ang of [60, -60, 90]) {
      const r = run(); r.wait(300, hand(C)); r.wait(700, bent(0, ang));
      ok(net(r.events, 'volume') === 0 && net(r.events, 'brightness') === 0, `thumb bent ${ang} deg at the joint does not change volume`);
    }
    const r = run(); r.wait(300, hand(C)); r.wait(500, hand({ ...C, fist: true })); r.wait(100, volHand(0)); r.wait(100, hand({ ...C, fist: true }));
    ok(net(r.events, 'volume') === 0, 'thumb flicking out briefly while pausing does not change volume');
  }
  { // relaxed paused fist with a half-out, slightly bent thumb must stay paused, never change volume
    const relaxed = (ang) => {
      const lm = volHand(0), b = lm[2], a = ang * Math.PI / 180;
      lm[3] = { x: b.x, y: b.y - 0.04 }; lm[4] = { x: b.x + Math.sin(a) * 0.04, y: b.y - 0.04 - Math.cos(a) * 0.04 }; return lm;
    };
    for (const ang of [-50, -40, 45]) {
      const r = run(); r.wait(300, hand(C)); r.wait(500, hand({ ...C, fist: true })); r.wait(1200, relaxed(ang));
      ok(net(r.events, 'volume') === 0 && r.info().mode === 'clutch', `paused fist + natural thumb (${ang} deg bend) stays paused`);
    }
  }
  {
    const r = run(); r.wait(300, hand(C)); r.wait(400, hand({ ...C, fist: true })); r.wait(1500, volHand(90));
    ok(net(r.events, 'volume') === 0, 'thumb pointing sideways does nothing');
  }
  {
    const r = run(); r.wait(300, hand(C)); r.wait(400, hand({ ...C, fist: true })); r.wait(1500, volHand(0));
    const n = net(r.events, 'volume'); r.wait(300, volHand(10)); r.wait(300, volHand(-8));
    ok(net(r.events, 'volume') > n, 'volume keeps rising while the thumb wobbles slightly');
  }

  for (const deg of [0, -20, -30, -45]) {
    const r = run(); r.wait(300, hand(C)); r.wait(700, shakaHand(deg));
    ok(net(r.events, 'brightness') > 0, `shaka thumb-up ${deg} deg raises brightness`);
  }
  for (const deg of [180, 150, -150, 135, -135]) {
    const r = run(); r.wait(300, hand(C)); r.wait(700, shakaHand(deg));
    ok(net(r.events, 'brightness') < 0, `shaka thumb-down ${deg} deg lowers brightness`);
  }
  {
    const r = run(); r.wait(300, hand(C)); r.wait(700, shakaHand(0));
    ok(net(r.events, 'volume') === 0 && net(r.events, 'brightness') > 0, 'shaka controls brightness, not volume');
  }
  {
    const r = run(); r.wait(300, hand(C)); r.wait(300, volHand(90)); r.wait(300, hand({ ...C, fist: true }));
    ok(r.info().mode === 'clutch', 'a plain fist (thumb tucked) is still the clutch, not volume');
  }
  {
    const r = run();
    r.eng.configure({ volumeEnabled: false, brightnessEnabled: false });
    r.wait(300, hand(C)); r.wait(400, hand({ ...C, fist: true })); r.wait(1500, volHand(0));
    ok(net(r.events, 'volume') === 0 && r.info().mode === 'clutch', 'disabling volume gesture ignores thumbs-up and keeps clutch');
  }
  {
    const r = run();
    r.eng.configure({ volumeEnabled: false, brightnessEnabled: false });
    r.wait(300, hand(C)); r.wait(700, shakaHand(0));
    ok(net(r.events, 'brightness') === 0 && r.info().mode === 'point', 'disabling brightness gesture ignores shaka pose');
  }
  {
    const r = run();
    r.wait(300, hand(C)); r.wait(400, hand({ ...C, fist: true })); r.wait(1000, volHand(0));
    const before = knobs(r.events, 'volume').length;
    r.eng.configure({ volumeEnabled: false, brightnessEnabled: false });
    r.wait(600, volHand(0));
    ok(before > 0 && knobs(r.events, 'volume').length === before && r.info().knob.target === null, 'turning off volume mid-gesture stops immediately');
    r.eng.configure({ volumeEnabled: true, brightnessEnabled: true });
    r.wait(400, hand({ ...C, fist: true })); r.wait(1000, volHand(0));
    ok(knobs(r.events, 'volume').length > before, 're-enabling volume gesture allows volume control again');
  }
  {
    const r = run();
    r.wait(300, hand(C)); r.wait(500, shakaHand(0));
    const before = knobs(r.events, 'brightness').length;
    r.eng.configure({ volumeEnabled: false, brightnessEnabled: false });
    r.wait(500, shakaHand(0));
    ok(before > 0 && knobs(r.events, 'brightness').length === before && r.info().knob.target === null, 'turning off brightness mid-gesture stops immediately');
  }
  {
    const r = run();
    r.eng.configure({ volumeEnabled: false, brightnessEnabled: true });
    r.wait(300, hand(C)); r.wait(400, hand({ ...C, fist: true })); r.wait(1200, volHand(0));
    const volCount = knobs(r.events, 'volume').length;
    r.wait(700, shakaHand(0));
    ok(volCount === 0 && net(r.events, 'brightness') > 0, 'sound off + brightness on: volume ignored while brightness still works');
  }
  {
    const r = run();
    r.eng.configure({ volumeEnabled: true, brightnessEnabled: false });
    r.wait(300, hand(C)); r.wait(700, shakaHand(0));
    const briCount = knobs(r.events, 'brightness').length;
    r.wait(400, hand({ ...C, fist: true })); r.wait(1200, volHand(0));
    ok(briCount === 0 && net(r.events, 'volume') > 0, 'brightness off + sound on: brightness ignored while volume still works');
  }

  // pinch click works when the whole hand is rotated and when the thumb/index differ in depth only
  for (const deg of [0, 40, 90, -90, 150, 180]) {
    const r = run(); r.wait(300, hand(C));
    r.wait(200, rot(hand({ ...C, pinch: true }), deg * Math.PI / 180));
    r.wait(200, rot(hand(C), deg * Math.PI / 180));
    const down = count(r.events, 'down');
    ok(down === 1 && count(r.events, 'up') === 1, `pinch click works with the hand rotated ${deg} deg`);
  }
  { // slightly loose pinch (~0.27 palm lengths) still clicks
    const r = run(); r.wait(300, hand(C));
    const lm = hand({ ...C, pinch: true }); lm[4] = { x: lm[8].x - 0.027, y: lm[8].y };
    r.wait(200, lm); r.wait(200, hand(C));
    ok(count(r.events, 'down') === 1 && count(r.events, 'up') === 1, 'a slightly loose pinch still clicks');
  }
  { // fingertips overlapping in the picture but far apart in depth are NOT a click
    const r = run(); r.wait(300, hand(C));
    const lm = hand({ ...C, pinch: true }).map(p => ({ ...p, z: 0 })); lm[4] = { ...lm[4], z: -0.12 };
    r.wait(300, lm);
    ok(count(r.events, 'down') === 0, 'tips overlapping in 2D but far apart in depth do not click');
  }
}

// ---- NEW: click vs drag ----
{ // wobbling hand during a quick pinch is still a plain click, never a drag
  const r = run(); r.wait(400, hand(C));
  for (let k = 1; k <= 12; k++) r.step(hand({ ...C, cx: C.cx - k * 0.004, pinch: true }));   // moves ~300px in ~190ms
  const moved = count(r.events, 'move');
  ok(r.info().mode !== 'drag' && moved === count(r.events.slice(0, r.events.length), 'move') && last(r.events, 'move').x < 1000, 'moving during a quick pinch does not drag the cursor');
  r.wait(100, hand({ ...C, cx: C.cx - 0.05 }));
  ok(types(r.events) === 'down,up', 'quick pinch with movement is a single click');
}
{ // pinch and hold still -> drag mode at ~350ms, cursor then follows
  const r = run(); r.wait(400, hand(C));
  r.wait(200, hand({ ...C, pinch: true }));
  ok(r.info().mode === 'hold', 'held 200ms: still a click-in-progress (cursor frozen)');
  r.wait(300, hand({ ...C, pinch: true }));
  ok(types(r.events) === 'down' && r.info().mode === 'hold', 'held still past hold time: still just a press, not a drag');
}

{ // staying still while pinched (even 1.5 s) is never a drag: cursor does not move
  const r = run(); r.wait(400, hand(C)); const before = last(r.events, 'move');
  for (let k = 0; k < 90; k++) r.step(jitter(hand({ ...C, pinch: true }), k));
  ok(r.info().mode !== 'drag', 'holding still is not a drag');
  r.wait(120, hand(C));
  const after = last(r.events, 'move');
  ok(types(r.events) === 'down,up' && Math.hypot(after.x - before.x, after.y - before.y) < 15, 'long still press = down/up at the same spot');
}
{ // hold, then move => drag
  const r = run(); r.wait(400, hand(C)); const before = last(r.events, 'move');
  r.wait(400, hand({ ...C, pinch: true }));
  for (let k = 1; k <= 40; k++) r.step(hand({ ...C, cx: C.cx - k * 0.004, pinch: true }));
  const now = last(r.events, 'move');
  ok(r.info().mode === 'drag' && now.x > before.x + 150, 'hold then move => drag, cursor follows');
}

// ---- NEW: accidental volume ----
{
  const sidewaysFist = (deg, len) => {          // fist, thumb loosely out, pointing mostly sideways
    const lm = hand({ ...C, fist: true }); const a = deg * Math.PI / 180; lm[2] = { x: lm[2].x - 0.015, y: lm[2].y }; const b = lm[2];
    lm[3] = { x: b.x + Math.sin(a) * len, y: b.y - Math.cos(a) * len }; lm[4] = { x: b.x + Math.sin(a) * len * 2, y: b.y - Math.cos(a) * len * 2 }; return lm;
  };
  for (const deg of [60, 70, 80, 90, -60, -70, -80, -90, 100, 110, -100, -110]) {
    const r = run(); r.wait(300, hand(C)); r.wait(1500, sidewaysFist(deg, 0.045));
    const v = r.events.filter(e => e.type === 'knob').length;
    ok(v === 0, `fist + thumb slightly out ${deg} deg (sideways) never changes volume`);
  }
  { // short noisy thumb stub flickering up/down while the fist is held
    const r = run(); r.wait(300, hand(C));
    for (let k = 0; k < 120; k++) r.step(sidewaysFist(k % 2 ? 40 : -40, 0.012));
    ok(r.events.filter(e => e.type === 'knob').length === 0, 'tiny flickering thumb stub never changes volume');
  }
  { // weird / diagonal / sideways thumbs never change volume, even held for seconds
    for (const deg of [35, 45, 55, -35, -45, -55, 90, -90, 100, -100, 108, -108]) {
      const r = run(); r.wait(300, hand(C)); r.wait(400, hand({ ...C, fist: true })); r.wait(2500, sidewaysFist(deg, 0.045));
      ok(r.events.filter(e => e.type === 'knob').length === 0, `thumb at ${deg} deg (not a proper thumbs up/down): no volume`);
    }
    const rotFist = (a) => { const lm = sidewaysFist(0, 0.03); const w = lm[0]; return lm.map(p => ({ x: w.x + (p.x - w.x) * Math.cos(a) - (p.y - w.y) * Math.sin(a), y: w.y + (p.x - w.x) * Math.sin(a) + (p.y - w.y) * Math.cos(a) })); };
    for (const deg of [90, -90]) {
      const r = run(); r.wait(300, hand(C)); r.wait(400, hand({ ...C, fist: true })); r.wait(2500, rotFist(deg * Math.PI / 180));
      ok(r.events.filter(e => e.type === 'knob').length === 0, `fist turned ${deg} deg, thumb resting: no volume`);
    }
  }
  { // thumb briefly goes vertical (< hold time) then back: no change
    const r = run(); r.wait(300, hand(C)); r.wait(300, hand({ ...C, fist: true }));
    r.wait(250, sidewaysFist(0, 0.045)); r.wait(300, sidewaysFist(90, 0.045));
    ok(r.events.filter(e => e.type === 'knob').length === 0, 'brief thumbs-up flash (under hold time) does nothing');
  }
}

// ---- Golden-output regression check for macOS default profile ----
if (!WIN) {
  const runSeq = (fn) => {
    const events = [];
    const eng = new GestureEngine(e => events.push(e), SCREEN, {});
    let t = 1000;
    const wait = (ms, lm) => { for (let i = 0; i < ms / FRAME; i++) { eng.update(lm, t, 1); t += FRAME; } };
    fn(wait, eng);
    return events.filter(e => e.type !== 'move').map(e => `${e.type}:${e.target || e.dir || ''}:${e.amount || ''}`);
  };
  const seq = runSeq((wait) => {
    wait(300, hand(C));
    wait(100, hand({ ...C, pinch: true })); wait(100, hand(C));
    wait(400, hand({ ...C, ring: 'curl', pinky: 'curl' })); wait(300, hand(C));
    wait(400, hand({ ...C, middle: 'curl', ring: 'curl' })); wait(300, hand(C));
  });
  ok(seq.filter(s => s.startsWith('down')).length === 1 &&
     seq.filter(s => s.startsWith('up')).length === 1 &&
     seq.filter(s => s === 'reel:next:').length === 1 &&
     seq.filter(s => s === 'reel:prev:').length === 1,
     `macOS golden sequence matches (${seq.join(',')})`);
}

// ---- Webcam noise stress tests (run in --win profile) ----
if (WIN) {
  function mulberry32(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function gaussian(rng, sigma) {
    const u1 = Math.max(1e-12, rng()), u2 = rng();
    return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2) * sigma;
  }
  function addNoise(lm, rng, sigmaXY, sigmaZ) {
    return lm.map(p => ({
      x: p.x + gaussian(rng, sigmaXY),
      y: p.y + gaussian(rng, sigmaXY),
      z: (p.z || 0) + gaussian(rng, sigmaZ),
    }));
  }

  const withThumbNoise = (lm, deg, len = 0.045) => {
    const a = deg * Math.PI / 180;
    lm[2] = { x: lm[2].x - 0.015, y: lm[2].y };
    const b = lm[2];
    const q = (k) => ({ x: b.x + Math.sin(a) * len * k, y: b.y - Math.cos(a) * len * k });
    lm[3] = q(1); lm[4] = q(2);
    return lm;
  };
  const mkVolUp = () => withThumbNoise(hand({ ...C, fist: true }), 0);
  const mkVolDn = () => withThumbNoise(hand({ ...C, fist: true }), 165);
  const mkBriUp = () => withThumbNoise(hand({ ...C, index: 'curl', middle: 'curl', ring: 'curl', pinky: 'ext' }), 0);
  const mkBriDn = () => withThumbNoise(hand({ ...C, index: 'curl', middle: 'curl', ring: 'curl', pinky: 'ext' }), 165);

  function runNoisyTrial(seed, sigma, dtMs, stages) {
    const rng = mulberry32(seed);
    const events = [];
    const eng = new GestureEngine(e => events.push(e), SCREEN, WIN_TUNING);
    let t = 1000;
    for (const [ms, lmFn] of stages) {
      const steps = Math.round(ms / dtMs);
      for (let i = 0; i < steps; i++) {
        eng.update(addNoise(lmFn(), rng, sigma, sigma * 2.5), t, 1);
        t += dtMs;
      }
    }
    return events;
  }

  const TRIALS = 30;
  const poses = [
    {
      name: 'vol-up',
      stages: [[300, () => hand(C)], [350, () => hand({ ...C, fist: true })], [1200, mkVolUp]],
      check: (ev) => ev.some(e => e.type === 'knob' && e.target === 'volume' && e.amount > 0),
    },
    {
      name: 'vol-down',
      stages: [[300, () => hand(C)], [350, () => hand({ ...C, fist: true })], [1200, mkVolDn]],
      check: (ev) => ev.some(e => e.type === 'knob' && e.target === 'volume' && e.amount < 0),
    },
    {
      name: 'bri-up',
      stages: [[300, () => hand(C)], [800, mkBriUp]],
      check: (ev) => ev.some(e => e.type === 'knob' && e.target === 'brightness' && e.amount > 0),
    },
    {
      name: 'bri-down',
      stages: [[300, () => hand(C)], [800, mkBriDn]],
      check: (ev) => ev.some(e => e.type === 'knob' && e.target === 'brightness' && e.amount < 0),
    },
    {
      name: 'reel-next',
      stages: [[300, () => hand(C)], [600, () => V()]],
      check: (ev) => ev.some(e => e.type === 'reel' && e.dir === 'next'),
    },
    {
      name: 'reel-prev',
      stages: [[300, () => hand(C)], [600, () => ROCK()]],
      check: (ev) => ev.some(e => e.type === 'reel' && e.dir === 'prev'),
    },
  ];

  for (const sigma of [0.004, 0.008, 0.012]) {
    const enforce = sigma <= 0.008;
    for (const [fpsLabel, dtMs] of [['25fps', 40], ['60fps', 16]]) {
      for (const p of poses) {
        let hits = 0;
        for (let i = 0; i < TRIALS; i++) {
          const ev = runNoisyTrial(10000 + i * 37 + Math.round(sigma * 100000) + dtMs, sigma, dtMs, p.stages);
          if (p.check(ev)) hits++;
        }
        const pct = Math.round((hits / TRIALS) * 100);
        if (enforce) {
          ok(pct >= 90, `noise sigma=${sigma} (${fpsLabel}) ${p.name}: ${hits}/${TRIALS} (${pct}% >= 90%)`);
        } else {
          console.log(`INFO  noise sigma=${sigma} (${fpsLabel}) ${p.name}: ${hits}/${TRIALS} (${pct}%)`);
        }
      }
    }
  }

  // Noisy false-positive trials at sigma=0.008 (30 trials each): must emit 0 volume/brightness/reel events
  const fpCases = [
    { name: 'open-palm', stages: [[1500, () => hand(C)]] },
    { name: 'pointing', stages: [[300, () => hand(C)], [1200, () => hand({ ...C, middle: 'curl', ring: 'curl', pinky: 'curl' })]] },
    { name: 'resting-fist', stages: [[300, () => hand(C)], [1500, () => hand({ ...C, fist: true })]] },
    { name: 'thumb-sideways-90', stages: [[300, () => hand(C)], [350, () => hand({ ...C, fist: true })], [1500, () => withThumbNoise(hand({ ...C, fist: true }), 90)]] },
    { name: 'thumb-diagonal-45', stages: [[300, () => hand(C)], [350, () => hand({ ...C, fist: true })], [1500, () => withThumbNoise(hand({ ...C, fist: true }), 45)]] },
  ];
  for (const fp of fpCases) {
    let falsePos = 0;
    for (let i = 0; i < TRIALS; i++) {
      const ev = runNoisyTrial(90000 + i * 53, 0.008, 40, fp.stages);
      if (ev.some(e => e.type === 'knob' || e.type === 'reel')) falsePos++;
    }
    ok(falsePos === 0, `noise sigma=0.008 false-positive check (${fp.name}): ${falsePos}/${TRIALS} unwanted events`);
  }
}

console.log(failures ? `\n${failures} FAILED` : '\nall passed');
process.exit(failures ? 1 : 0);