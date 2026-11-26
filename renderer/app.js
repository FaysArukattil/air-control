import { GestureEngine, DEFAULTS } from './gestures.mjs';

const $ = (id) => document.getElementById(id);
const video = $('video'), canvas = $('overlay'), ctx = canvas.getContext('2d');
const msg = (text, err = false) => { $('msg').textContent = text; $('msg').className = err ? 'err' : ''; };

const bridge = window.air || { send() { }, setPinned() { }, setReelMode() { }, saveLog: async () => null, onInit() { } };
let screenSize = { w: screen.width, h: screen.height };
let engine = null, landmarker = null, nutOk = true;

// ---------- settings (persisted) ----------
const KEY = 'air-control-settings-v5';
const SETTINGS = { sensitivity: 1, smooth: 1.2, pinch: DEFAULTS.pinchClose, dist: DEFAULTS.reelHoldMs, reelMode: 'keys', pin: true };
try { Object.assign(SETTINGS, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch { }

function applySettings() {
  const s = SETTINGS;
  if (engine) engine.configure({ sensitivity: s.sensitivity, minCutoff: 0.96 / s.smooth, pinchClose: s.pinch, pinchOpen: Math.max(DEFAULTS.pinchOpen, s.pinch * 1.6), reelHoldMs: s.dist });
  bridge.setPinned(s.pin);
  bridge.setReelMode(s.reelMode);
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { }
}
for (const [id, key] of [['sensitivity', 'sensitivity'], ['smooth', 'smooth'], ['pinch', 'pinch'], ['dist', 'dist']]) {
  const el = $(id); el.value = SETTINGS[key]; el.nextElementSibling.textContent = SETTINGS[key];
  el.addEventListener('input', () => { SETTINGS[key] = +el.value; el.nextElementSibling.textContent = el.value; applySettings(); });
}
$('reelMode').value = SETTINGS.reelMode; $('reelMode').onchange = (e) => { SETTINGS.reelMode = e.target.value; applySettings(); };
$('pin').checked = SETTINGS.pin; $('pin').onchange = (e) => { SETTINGS.pin = e.target.checked; applySettings(); };
$('reset').onclick = () => {
  Object.assign(SETTINGS, { sensitivity: DEFAULTS.sensitivity, smooth: 1.2, pinch: DEFAULTS.pinchClose, dist: DEFAULTS.reelHoldMs, reelMode: 'keys', pin: true });
  $('reelMode').value = 'keys';
  for (const [id, key] of [['sensitivity', 'sensitivity'], ['smooth', 'smooth'], ['pinch', 'pinch'], ['dist', 'dist']]) { $(id).value = SETTINGS[key]; $(id).nextElementSibling.textContent = SETTINGS[key]; }
  $('pin').checked = true; applySettings();
};

// ---------- recorder ----------
// Always keeps the last 2 minutes (landmark numbers only, no camera images) so that when something
// misfires you can press "Save last 2 min" right away. "Record" keeps everything (up to ~15 min).
const ROLL_MS = 120000, MAX_ROWS = 40000;
let rows = [], recording = false, frameEvents = [], lastReelText = '';
const recMeta = () => JSON.stringify({ meta: 1, v: 2, when: new Date().toISOString(), screen: screenSize, settings: SETTINGS });
function record(lm, now, aspect, info) {
  const row = { t: +now.toFixed(1), a: +aspect.toFixed(4), m: info.mode };
  if (lm) row.lm = lm.flatMap((p) => [+p.x.toFixed(4), +p.y.toFixed(4)]);
  if (info.reel && info.reel.pose) row.r = info.reel;
  if (frameEvents.length) row.ev = frameEvents;
  rows.push(row);
  if (!recording) { while (rows.length && now - rows[0].t > ROLL_MS) rows.shift(); }
  else if (rows.length > MAX_ROWS) rows.shift();
}
$('rec').onclick = () => {
  recording = !recording;
  if (recording) rows = [];
  $('rec').textContent = recording ? '■ Stop recording' : '● Record';
};
$('savelog').onclick = async () => {
  if (!rows.length) return msg('Nothing recorded yet.');
  const name = 'air-control-' + new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19) + '.jsonl';
  const p = await bridge.saveLog(name, recMeta() + '\n' + rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
  if (p) msg('Saved ' + rows.length + ' frames to ' + p);
};

// ---------- engine wiring ----------
function makeEngine() {
  engine = new GestureEngine((ev) => { bridge.send(ev); if (ev.type !== 'move') frameEvents.push(ev); }, screenSize);
  applySettings();
}
function setBadge(on) {
  const b = $('state');
  b.textContent = on ? 'Control ON' : 'Paused';
  b.className = 'badge ' + (on ? 'on' : 'off');
}

bridge.onInit((d) => {
  screenSize = d.screen; nutOk = d.nutOk;
  if (engine) engine.screen = screenSize; else makeEngine();
  if (!nutOk) msg('Could not load the native input module (nut.js). Run "npm install" again; gestures are visible but will not move the cursor.', true);
  if (d.platform === 'darwin') msg('macOS: if the cursor does not move, allow Air Control under System Settings > Privacy & Security > Accessibility and restart.');
});

// ---------- camera + model ----------
async function start() {
  if (!engine) makeEngine();
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480, frameRate: { ideal: 60, min: 30 } }, audio: false });
    video.srcObject = stream; await video.play();
  } catch (e) { return msg('Camera unavailable: ' + e.message, true); }

  try {
    const vision = await import('/node_modules/@mediapipe/tasks-vision/vision_bundle.mjs');
    const fileset = await vision.FilesetResolver.forVisionTasks('/node_modules/@mediapipe/tasks-vision/wasm');
    const make = (delegate) => vision.HandLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: '/models/hand_landmarker.task', delegate },
      runningMode: 'VIDEO', numHands: 1,
      minHandDetectionConfidence: 0.6, minHandPresenceConfidence: 0.6, minTrackingConfidence: 0.6,
    });
    try { landmarker = await make('GPU'); } catch { landmarker = await make('CPU'); }
    window.DrawingUtils = vision.DrawingUtils; window.HandLandmarkerClass = vision.HandLandmarker;
  } catch (e) {
    return msg('Hand model failed to load: ' + e.message + '. Run "npm run model" to download models/hand_landmarker.task.', true);
  }
  setBadge(true);
  if (nutOk) msg('Ready. Move your hand to steer. Thumb+index = click (hold to drag), thumb+middle = right click, thumb+pinky = scroll, fist = pause to reposition. Reels: ✌️ V sign = next reel, 🤘 rock sign (index + pinky) = previous; hold ~0.2 s.');
  loop();
}

const MODE_LABEL = { 'no hand': 'No hand', point: 'Moving (Palm)', pinch: 'Aiming…', hold: 'Left DOWN', drag: 'Dragging', rhold: 'Right click', scroll: 'Scrolling', reel: 'Reels', reelDone: 'Reel ✓', clutch: 'Paused (Fist)', knob: 'Knob' };
const MODE_COLOR = { pinch: '#fbbf24', hold: '#f87171', drag: '#f87171', rhold: '#c084fc', scroll: '#38bdf8', knob: '#facc15', reel: '#f472b6', reelDone: '#f472b6', clutch: '#8a95a5', point: '#4ade80', 'no hand': '#8a95a5' };
let lastVideoTime = -1;

function loop() {
  if (video.readyState >= 2 && video.currentTime !== lastVideoTime) {
    lastVideoTime = video.currentTime;
    const now = performance.now();
    const res = landmarker.detectForVideo(video, now);
    const lm = res.landmarks && res.landmarks[0] && res.landmarks[0].length === 21 ? res.landmarks[0] : null;
    const aspect = video.videoWidth / video.videoHeight;
    frameEvents = [];
    const info = engine.update(lm, now, aspect);
    const rv = frameEvents.find((e) => e.type === 'reel');
    if (rv) { lastReelText = (rv.dir === 'next' ? '✌️ NEXT' : '🤘 PREV') + ' @' + new Date().toLocaleTimeString(); $('last').textContent = 'Last reel: ' + lastReelText; }
    const kt = frameEvents.find((e) => e.type === 'knobTarget');
    if (kt) $('last').textContent = 'Knob now controls: ' + kt.target;
    record(lm, now, aspect, info);
    draw(lm, info);
  }
  (video.requestVideoFrameCallback ? video.requestVideoFrameCallback.bind(video) : requestAnimationFrame)(loop);
}

function draw(lm, info) {
  if (canvas.width !== video.videoWidth) { canvas.width = video.videoWidth; canvas.height = video.videoHeight; }
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const color = MODE_COLOR[info.mode] || '#4ade80';

  if (lm && window.DrawingUtils) {
    const du = new window.DrawingUtils(ctx);
    du.drawConnectors(lm, window.HandLandmarkerClass.HAND_CONNECTIONS, { color: color + 'aa', lineWidth: 2 });
    du.drawLandmarks(lm, { color, lineWidth: 1, radius: 2 });
    // Tracking ring: the palm-centre anchor that steers the cursor
    const anchor = info.anchorPt || lm[12];
    ctx.beginPath();
    ctx.arc(anchor.x * canvas.width, anchor.y * canvas.height, 9, 0, 7);
    ctx.strokeStyle = color;
    ctx.lineWidth = 3;
    ctx.stroke();
    // Thumb + index / middle / pinky fingertips for click feedback
    for (const idx of [4, 8, 12, 16, 20]) {
      const p = lm[idx];
      ctx.beginPath();
      ctx.arc(p.x * canvas.width, p.y * canvas.height, 5, 0, 7);
      ctx.fillStyle = ['pinch', 'hold', 'drag', 'rhold', 'scroll', 'knob', 'reel', 'reelDone'].includes(info.mode) ? color : '#ffffffaa';
      ctx.fill();
    }
  }

  const pb = $('prog-bar'), rv = info.reel;
  const reeling = info.mode === 'reel' || info.mode === 'reelDone';
  pb.parentElement.style.display = reeling ? 'block' : 'none';
  pb.style.width = reeling && rv ? Math.round((info.mode === 'reelDone' ? 1 : rv.progress) * 100) + '%' : '0';
  let label = MODE_LABEL[info.mode] || info.mode;
  const rn = rv && rv.kind === 'prev' ? ['🤘', 'PREVIOUS'] : ['✌️', 'NEXT'];
  if (info.mode === 'reel' && rv) label = rn[0] + ' ' + rn[1] + '…';
  else if (info.mode === 'reelDone') label = rn[1] + ' ✓ — change hand shape to re-arm';
  if (info.mode === 'knob' && info.knob) label = (info.knob.target === 'volume' ? '🔊 Volume' : '🔆 Brightness') + (info.knob.dir > 0 ? ' ▲ raising…' : info.knob.dir < 0 ? ' ▼ lowering…' : ': move hand ◀ lower / raise ▶');
  $('mode').textContent = label;
  $('mode').style.color = color;
}

start();