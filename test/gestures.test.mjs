// Run: node test/gestures.test.mjs
// Tests: palm tracking, fist clutch, thumb+index click/drag, thumb+middle right click, thumb+pinky scroll.
import { GestureEngine } from '../renderer/gestures.mjs';

// pinch (thumb <-> INDEX tip): false (open), 'near' (~0.25 palm lengths), true (touching, ~0.11)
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
    lm[4] = P(lm[8].x - 0.025, lm[8].y);              // ~0.25 palm lengths (slightly close, NOT touching)
  } else if (pinch === 'middle') {
    lm[4] = P(lm[12].x + 0.008, lm[12].y + 0.008);
  } else if (pinch === 'ring') {
    lm[4] = P(lm[16].x + 0.008, lm[16].y + 0.008);
  } else if (pinch === 'pinky') {
    lm[4] = P(lm[20].x + 0.008, lm[20].y + 0.008);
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
  ok(types(r.events) === 'down', 'thumb+index pinch presses the button');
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
  ok(types(r.events) === 'down' && r.info().mode === 'hold', 'holding pinch keeps button down');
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
  r.step(hand({ ...C, pinch: true }));
  r.wait(200, hand(C));
  ok(types(r.events) === '', '2-frame pinch noise does not press');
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

// 17. Right click: thumb + middle tap
{
  const r = run();
  r.wait(400, hand(C));
  const n = count(r.events, 'move');
  r.wait(150, hand({ ...C, pinch: 'middle' }));
  ok(types(r.events) === '', 'thumb+middle does not press the left button');
  r.wait(150, hand(C));
  ok(types(r.events) === 'rclick' && count(r.events, 'move') === n, 'thumb+middle tap => one right click, pointer still');
}

// 17b. Long thumb+middle hold cancels (no right click)
{
  const r = run();
  r.wait(300, hand(C));
  r.wait(1500, hand({ ...C, pinch: 'middle' }));
  r.wait(150, hand(C));
  ok(types(r.events) === '', 'long thumb+middle hold does not right click');
}

// 18. Scroll: thumb + pinky hold, move hand down
{
  const r = run();
  r.wait(400, hand(C));
  const n = count(r.events, 'move');
  r.wait(150, hand({ ...C, pinch: 'pinky' }));
  for (let k = 1; k <= 30; k++) r.step(hand({ ...C, cy: C.cy + k * 0.004, pinch: 'pinky' }));
  const down = r.events.filter(e => e.type === 'scroll').reduce((s, e) => s + e.amount, 0);
  ok(down > 5, `hand down while pinky-pinch scrolls down (${down} notches)`);
  for (let k = 30; k >= 0; k--) r.step(hand({ ...C, cy: C.cy + k * 0.004, pinch: 'pinky' }));
  const total = r.events.filter(e => e.type === 'scroll').reduce((s, e) => s + e.amount, 0);
  ok(total < down, 'moving back up scrolls back up');
  ok(count(r.events, 'move') === n && count(r.events, 'down') === 0, 'scroll does not move the cursor or press');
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

// 20. Fist with thumb resting on curled index does not press
{
  const r = run();
  r.wait(300, hand(C));
  r.wait(300, hand({ ...C, fist: true, pinch: true }));
  ok(types(r.events) === '', 'fist (thumb on fingers) is not a click');
}

// ---- Reels: index + middle up, ring + pinky curled, tilt index vs middle ----
// idxLift: raises the INDEX fingertip relative to the middle (palm lengths ~0.10 here)
const posed = (o = {}) => {
  const { idxLift = 0, ...rest } = o;
  const lm = hand({ ...C, ring: 'curl', pinky: 'curl', ...rest });
  for (const i of [6, 7, 8]) lm[i] = { x: lm[i].x, y: lm[i].y - idxLift * (i === 8 ? 1 : (i - 5) / 3) };
  return lm;
};
const reels = (ev) => ev.filter(e => e.type === 'reel');

// 18b. Hold the pose: no reel; tilt index UP => previous; back to neutral; tilt DOWN => next
{
  const r = run();
  r.wait(400, hand(C));
  const n = count(r.events, 'move');
  r.wait(600, posed());
  ok(r.info().mode === 'reel', 'index+middle up with ring+pinky curled enters reel mode');
  ok(reels(r.events).length === 0, 'holding the pose steady fires nothing');
  r.wait(400, posed({ idxLift: 0.02 }));                     // 0.2 palm lengths: well past threshold
  ok(reels(r.events).length === 1 && reels(r.events)[0].dir === 'prev', 'index tilted up => one PREVIOUS reel');
  r.wait(600, posed({ idxLift: 0.02 }));
  ok(reels(r.events).length === 1, 'holding the tilt does not repeat');
  r.wait(300, posed());                                      // neutral again
  r.wait(300, posed({ idxLift: -0.02 }));                    // index tilted down
  const all = reels(r.events);
  ok(all.length === 2 && all[1].dir === 'next', 'index tilted down => one NEXT reel');
  ok(count(r.events, 'move') === n && count(r.events, 'down') === 0 && count(r.events, 'scroll') === 0 && count(r.events, 'rclick') === 0,
    'reel gesture never moves the cursor, clicks or scrolls');
}

// 18c. Cooldown: rapid back-and-forth wiggle gives at most one reel per cooldown
{
  const r = run();
  r.wait(400, hand(C));
  r.wait(600, posed());
  for (let k = 0; k < 20; k++) r.wait(80, posed({ idxLift: k % 2 ? -0.02 : 0.02 }));
  ok(reels(r.events).length <= 3, `rapid wiggle is rate-limited (${reels(r.events).length} reels in ~1.6 s)`);
}

// 18d. Moving the hand while posed keeps the cursor still; a small natural wobble never fires
{
  const r = run();
  r.wait(400, hand(C));
  r.wait(600, posed());
  const n = count(r.events, 'move');
  for (let k = 1; k <= 40; k++) r.step(posed({ cx: C.cx - k * 0.003 }));
  ok(count(r.events, 'move') === n, 'moving the hand in reel pose does not move the pointer');
  for (let k = 0; k < 120; k++) r.step(posed({ idxLift: Math.sin(k * 0.9) * 0.004 }));   // 0.04 palm lengths wobble
  ok(reels(r.events).length === 0, 'small finger wobble does not fire a reel');
}

// 18e. Other gestures never produce reels
{
  const r = run();
  r.wait(400, hand(C));
  const poses = [
    hand(C), hand({ ...C, index: 'ext', middle: 'curl', ring: 'curl', pinky: 'curl' }),      // open hand, pointing
    hand({ ...C, fist: true }), hand({ ...C, pinch: true }), hand({ ...C, pinch: 'middle' }), hand({ ...C, pinch: 'pinky' }),
  ];
  for (const p of poses) { r.wait(500, p); for (let k = 1; k <= 20; k++) r.step(p.map(q => ({ x: q.x, y: q.y - k * 0.004 }))); r.wait(150, hand(C)); }
  ok(reels(r.events).length === 0, 'open hand / pointing / fist / index, middle, pinky pinches never trigger reels');
}

// 18f. Thumb tucked on ring/pinky (classic peace sign) is NOT mistaken for a pinch/scroll
{
  const r = run();
  r.wait(400, hand(C));
  r.wait(800, posed({ pinch: 'ring' }));
  for (let k = 1; k <= 30; k++) r.step(posed({ cy: C.cy + k * 0.004, pinch: 'ring' }));
  ok(count(r.events, 'scroll') === 0 && count(r.events, 'down') === 0 && count(r.events, 'rclick') === 0, 'peace sign with thumb on ring/pinky does not scroll or click');
}

// 18g. Entering the pose with the index already tilted does not fire (baseline is learned first)
{
  const r = run();
  r.wait(400, hand(C));
  r.wait(800, posed({ idxLift: 0.02 }));
  ok(reels(r.events).length === 0, 'forming the pose already tilted fires nothing');
}

console.log(failures ? `\n${failures} FAILED` : '\nall passed');
process.exit(failures ? 1 : 0);