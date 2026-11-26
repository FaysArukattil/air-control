// Replay a saved gesture log through the engine, offline. No camera needed.
//   node scripts/replay.mjs path/to/air-control-*.jsonl                 -> what fired, and when
//   node scripts/replay.mjs log.jsonl --reelDist=0.45 --reelStillThr=0.22   -> try other settings
//   node scripts/replay.mjs log.jsonl --trace                           -> per-frame numbers (CSV) while the reel pose is held
import fs from 'node:fs';
import { GestureEngine, DEFAULTS } from '../renderer/gestures.mjs';

const [file, ...flags] = process.argv.slice(2);
if (!file) { console.error('usage: node scripts/replay.mjs <log.jsonl> [--trace] [--option=value ...]'); process.exit(1); }
const lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const meta = lines.find((l) => l.meta) || { settings: {}, screen: { w: 1920, h: 1080 } };
const frames = lines.filter((l) => !l.meta);
const S = meta.settings || {};
const opts = {};
if (S.sensitivity) opts.sensitivity = S.sensitivity;
if (S.smooth) opts.minCutoff = 0.96 / S.smooth;
if (S.pinch) { opts.pinchClose = S.pinch; opts.pinchOpen = Math.max(DEFAULTS.pinchOpen, S.pinch * 1.6); }
if (S.dist) opts.reelDist = S.dist;
let trace = false;
for (const f of flags) {
  if (f === '--trace') { trace = true; continue; }
  const m = /^--(\w+)=(.+)$/.exec(f); if (m) opts[m[1]] = +m[2];
}

const events = [];
let now = 0;
const eng = new GestureEngine((e) => { if (e.type !== 'move') events.push({ ...e, t: now }); }, meta.screen, opts);
const t0 = frames.length ? frames[0].t : 0;
const logged = [];
if (trace) console.log('t_s,mode,state,still,dx,dy(neg=up),progress');
for (const fr of frames) {
  now = fr.t;
  const lm = fr.lm ? Array.from({ length: 21 }, (_, i) => ({ x: fr.lm[2 * i], y: fr.lm[2 * i + 1] })) : null;
  const info = eng.update(lm, fr.t, fr.a);
  for (const e of fr.ev || []) if (e.type === 'reel') logged.push({ ...e, t: fr.t });
  if (trace && info.reel && info.reel.pose) console.log([((fr.t - t0) / 1000).toFixed(2), info.mode, info.reel.state, info.reel.still ? 1 : 0, info.reel.dx, info.reel.dy, info.reel.progress].join(','));
}
if (trace) process.exit(0);

const secs = (t) => ((t - t0) / 1000).toFixed(2).padStart(7) + 's';
console.log(`${frames.length} frames, ${((frames.at(-1).t - t0) / 1000).toFixed(1)} s, options: ${JSON.stringify(opts)}`);
console.log('\nReels fired in this replay:');
for (const e of events.filter((e) => e.type === 'reel')) console.log(' ', secs(e.t), e.dir.toUpperCase().padEnd(4), '');
const rep = events.filter((e) => e.type === 'reel').length;
console.log(`\nreplay: ${rep} reels | during recording: ${logged.length} reels`);
const other = events.filter((e) => e.type !== 'reel');
const tally = {}; for (const e of other) tally[e.type] = (tally[e.type] || 0) + 1;
console.log('other events:', JSON.stringify(tally));
