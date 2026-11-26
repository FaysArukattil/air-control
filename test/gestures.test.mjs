// Run: node test/gestures.test.mjs
// Tests for index-first cursor tracking with seamless hand fallback + tight touch-and-release click.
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

// 1. Index fingertip at centre (lm[8] = (0.50, 0.50)) -> cursor lands at screen centre
{
  const r = run();
  r.wait(400, hand({ cx: 0.53, cy: 0.675 }));
  const m = last(r.events, 'move');
  ok(m && Math.abs(m.x - 960) < 3 && Math.abs(m.y - 540) < 3, `index fingertip lands at screen centre (${m && m.x.toFixed(0)},${m && m.y.toFixed(0)})`);
  ok(r.info().anchor === 'index', 'reports anchor=index when index finger is visible');
}

// 2. Mirroring: hand left in image -> cursor right on screen
{
  const r = run();
  r.wait(300, hand({ cx: 0.53, cy: 0.675 }));
  const before = last(r.events, 'move').x;
  r.wait(500, hand({ cx: 0.43, cy: 0.675 }));
  ok(last(r.events, 'move').x > before + 100, 'mirrored: hand left in image -> cursor right on screen');
}

// 3. Index lost/curled mid-way -> seamlessly falls back to hand with NO jump, and keeps moving
{
  const r = run();
  r.wait(400, hand({ cx: 0.53, cy: 0.675 }));
  const beforeCurl = last(r.events, 'move');
  // Curl index finger without moving hand
  r.step(hand({ cx: 0.53, cy: 0.675, index: 'curl' }));
  const afterCurl = last(r.events, 'move');
  ok(r.info().anchor === 'hand', 'reports anchor=hand when index is not visible');
  ok(Math.hypot(afterCurl.x - beforeCurl.x, afterCurl.y - beforeCurl.y) < 10, 'no cursor jump when switching from index to hand');
  // Now move hand left -> cursor continues moving right
  r.wait(400, hand({ cx: 0.43, cy: 0.675, index: 'curl' }));
  ok(last(r.events, 'move').x > afterCurl.x + 150, 'hand movement continues steering cursor when index is curled');
  // Re-extend index -> switches back to index smoothly
  r.wait(200, hand({ cx: 0.43, cy: 0.675, index: 'ext' }));
  ok(r.info().anchor === 'index', 'switches back to anchor=index when index reappears');
}

// 4. Slightly close thumb + index (~0.25) does NOT click
{
  const r = run();
  const base = { cx: 0.53, cy: 0.675 };
  r.wait(300, hand(base));
  r.wait(200, hand({ ...base, pinch: 'near' }));
  r.wait(200, hand(base));
  ok(count(r.events, 'click') === 0, 'slightly close thumb+index does NOT trigger click');
}

// 5. Proper touch + back out => exactly 1 click
{
  const r = run();
  const base = { cx: 0.53, cy: 0.675 };
  r.wait(300, hand(base));
  r.wait(100, hand({ ...base, pinch: true }));
  ok(count(r.events, 'click') === 0, 'touching waits for back-out before clicking');
  r.wait(100, hand(base));
  ok(count(r.events, 'click') === 1, 'proper touch + back-out => exactly 1 click');
}

// 6. Holding pinch does not spam clicks or drag
{
  const r = run();
  const base = { cx: 0.53, cy: 0.675 };
  r.wait(300, hand(base));
  r.wait(1000, hand({ ...base, pinch: true }));
  ok(count(r.events, 'click') === 0 && count(r.events, 'down') === 0 && count(r.events, 'up') === 0, 'holding pinch neither spams clicks nor drags');
  r.wait(150, hand(base));
  ok(count(r.events, 'click') === 1, 'backing out after hold => 1 click');
}

// 7. Cursor stays steady during touch + back-out
{
  const r = run();
  const base = { cx: 0.53, cy: 0.675 };
  r.wait(400, hand(base));
  const posBefore = last(r.events, 'move');
  r.wait(80, hand({ cx: 0.535, cy: 0.68, pinch: true }));
  r.wait(80, hand({ ...base, pinch: true }));
  r.wait(100, hand(base));
  const posAfter = last(r.events, 'move');
  ok(Math.hypot(posAfter.x - posBefore.x, posAfter.y - posBefore.y) < 15, 'cursor stays steady during touch and back-out');
}

// 8. Two separate touch-and-back-out cycles => 2 clicks
{
  const r = run();
  const base = { cx: 0.53, cy: 0.675 };
  r.wait(300, hand(base));
  r.wait(100, hand({ ...base, pinch: true }));
  r.wait(250, hand(base));
  r.wait(100, hand({ ...base, pinch: true }));
  r.wait(250, hand(base));
  ok(count(r.events, 'click') === 2, 'two touch-and-release cycles => 2 clicks');
}

// 9. 2-frame noise does not false-click (requires 3 frames)
{
  const r = run();
  const base = { cx: 0.53, cy: 0.675 };
  r.wait(300, hand(base));
  r.step(hand({ ...base, pinch: true }));
  r.step(hand({ ...base, pinch: true }));
  r.wait(200, hand(base));
  ok(count(r.events, 'click') === 0, '2-frame pinch noise does not trigger a click');
}

// 10. Hand lost and reacquired cleanly
{
  const r = run();
  r.wait(300, hand({ cx: 0.53, cy: 0.675 }));
  r.wait(400, null);
  r.wait(300, hand({ cx: 0.45, cy: 0.60 }));
  ok(count(r.events, 'click') === 0 && count(r.events, 'move') > 0, 'hand lost and reacquired cleanly with no phantom click');
}

console.log(failures ? `\n${failures} FAILED` : '\nall passed');
process.exit(failures ? 1 : 0);
