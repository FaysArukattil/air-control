import { GestureEngine, DEFAULTS } from './gestures.mjs';
import { GESTURES, GESTURE_BY_ID, startHandAnimationLoop, preloadClip } from './handAnim.js';

const $ = (id) => document.getElementById(id);
const video = $('video'), canvas = $('overlay'), ctx = canvas.getContext('2d');
const pipCanvas = $('pip-canvas'), pipCtx = pipCanvas.getContext('2d');
const msg = (text, err = false) => { $('msg').textContent = text; $('msg').className = err ? 'err' : ''; };

const bridge = window.air || { send() { }, setPinned() { }, setReelMode() { }, openExternal() { }, saveLog: async () => null, onInit() { } };
let screenSize = { w: screen.width, h: screen.height };
let engine = null, landmarker = null, nutOk = true;
let activeView = 'live'; // 'onboarding' | 'live' | 'practice' | 'gestures'

// ---------- settings (persisted) ----------
const KEY = 'air-control-settings-v5';
const ONBOARD_KEY = 'air-control-onboarded-v2';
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
  $('rec').textContent = recording ? 'Stop Recording' : 'Record';
};
$('savelog').onclick = async () => {
  if (!rows.length) return msg('Nothing recorded yet.');
  const name = 'air-control-' + new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19) + '.jsonl';
  const p = await bridge.saveLog(name, recMeta() + '\n' + rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
  if (p) msg('Saved ' + rows.length + ' frames to ' + p);
};

// ---------- navigation ----------
let autoAdvanceTimer = null;
function clearAutoAdvance() {
  if (autoAdvanceTimer) {
    clearTimeout(autoAdvanceTimer);
    autoAdvanceTimer = null;
  }
}

let handCursorActive = false;
const isMacPlatform = /mac/i.test(navigator.platform || navigator.userAgent || '');
const vCursorPath = $('v-cursor-path');
if (vCursorPath) {
  vCursorPath.setAttribute('fill', isMacPlatform ? '#111216' : '#ffffff');
  vCursorPath.setAttribute('stroke', isMacPlatform ? '#ffffff' : '#111216');
}

function syncVirtualCursor() {
  const show = activeView === 'practice' && pracPhase === 'try' && handCursorActive;
  $('v-cursor').classList.toggle('visible', show);
  $('view-practice').classList.toggle('hand-active', show);
}

function setView(view) {
  clearAutoAdvance();
  if (typeof clearDemoPrompt === 'function') clearDemoPrompt();
  if (activeView === 'live' && view !== 'live') {
    bridge.send({ type: 'up' });
  }
  activeView = view;
  handCursorActive = false;
  $('topbar').classList.toggle('hidden', view === 'onboarding' || view === 'practice');
  syncVirtualCursor();
  document.querySelectorAll('.view').forEach((el) => el.classList.remove('active'));
  const viewEl = $('view-' + view);
  if (view === 'onboarding') void viewEl.offsetWidth;
  viewEl.classList.add('active');
  if (view === 'practice') renderChallenge();
}

$('goto-practice').onclick = () => { pracIdx = 0; pracPhase = 'demo'; setView('practice'); };
$('goto-gestures').onclick = () => setView('gestures');
$('gallery-practice').onclick = () => { pracIdx = 0; pracPhase = 'demo'; setView('practice'); };

// ---------- onboarding ----------
$('onboard-start').onclick = () => {
  try { localStorage.setItem(ONBOARD_KEY, '1'); } catch { }
  pracIdx = 0;
  pracPhase = 'demo';
  pracDone.fill(false);
  Object.assign(simState, { targetIdx: 0, menuOpen: false, vol: 50, volUp: false, volDn: false, bri: 55, briUp: false, briDn: false, reelIdx: 0, reelNext: false, reelPrev: false });
  setView('practice');
};

// ---------- gesture gallery & spotlight modal ----------
const CHALLENGE_INDEX_BY_GESTURE = { move: 0, clutch: 0, click: 1, rclick: 2, volume: 3, brightness: 4, reels: 5 };
let spotlightGestureId = 'move';

function openSpotlight(id) {
  const g = GESTURE_BY_ID[id];
  if (!g) return;
  spotlightGestureId = id;
  $('spot-badge').textContent = g.badge;
  $('spot-title').textContent = g.name;
  $('spot-canvas').dataset.handGesture = g.id;
  $('spot-detail').textContent = g.detail;
  $('spot-tip').textContent = 'Tip: ' + g.tip;
  $('spotlight-modal').classList.add('open');
}

function buildGestureGallery() {
  const gallery = $('gallery-grid');
  gallery.innerHTML = '';
  for (const g of GESTURES) {
    const gc = document.createElement('div');
    gc.className = 'gallery-card';
    gc.innerHTML = `
      <div class="gallery-stage"><canvas data-hand-gesture="${g.id}"></canvas></div>
      <div class="gallery-top">
        <strong>${g.name}</strong>
        <span class="gallery-pill">${g.badge}</span>
      </div>
      <p>${g.short}</p>
    `;
    gc.onclick = () => openSpotlight(g.id);
    gallery.appendChild(gc);
  }
}

$('spot-close').onclick = () => $('spotlight-modal').classList.remove('open');
$('spotlight-modal').onclick = (e) => { if (e.target === $('spotlight-modal')) $('spotlight-modal').classList.remove('open'); };
$('spot-practice').onclick = () => {
  $('spotlight-modal').classList.remove('open');
  pracIdx = CHALLENGE_INDEX_BY_GESTURE[spotlightGestureId] ?? 0;
  pracPhase = 'demo';
  setView('practice');
};

// ---------- interactive simulation ----------
const CHALLENGES = [
  {
    id: 'move',
    gestureId: 'move',
    badge: 'Open Palm',
    title: 'Move the Cursor',
    desc: 'Move your open palm in mid-air to steer the cursor.',
  },
  {
    id: 'click',
    gestureId: 'click',
    badge: 'Thumb + Index',
    title: 'Tap a Button',
    desc: 'Pinch thumb and index fingertips together cleanly to click.',
  },
  {
    id: 'rclick',
    gestureId: 'rclick',
    badge: 'Thumb + Pinky',
    title: 'Right Click Menu',
    desc: 'Tap thumb and pinky together to open context options.',
  },
  {
    id: 'volume',
    gestureId: 'volume',
    badge: 'Fist + Thumb',
    title: 'Volume Up & Down',
    desc: 'Fist with thumb out — tilt up to raise or down to lower.',
  },
  {
    id: 'brightness',
    gestureId: 'brightness',
    badge: 'Shaka Pose',
    title: 'Brightness Up & Down',
    desc: 'Extend thumb and pinky — tilt up to brighten or down to dim.',
  },
  {
    id: 'reels',
    gestureId: 'reels',
    badge: 'V-Sign · Rock-Sign',
    title: 'Skip Reels & Scroll',
    desc: 'Hold a V-sign for Next, or a Rock-sign for Previous.',
  },
];

let pracIdx = 0;
let pracPhase = 'demo'; // 'demo' | 'try'
let demoPromptTimer = null;
const pracDone = new Array(CHALLENGES.length).fill(false);
const simState = {
  vx: window.innerWidth / 2,
  vy: window.innerHeight / 2,
  targetIdx: 0,
  menuOpen: false,
  vol: 50, volUp: false, volDn: false,
  bri: 55, briUp: false, briDn: false,
  reelIdx: 0, reelNext: false, reelPrev: false,
};

const MOVE_TARGETS = [
  { x: 24, y: 34 },
  { x: 64, y: 28 },
  { x: 42, y: 72 },
];
const REEL_ITEMS = [
  { title: 'Reel 1 · Spatial Audio', sub: 'V-sign for Next' },
  { title: 'Reel 2 · Air Control', sub: 'Rock-sign for Previous' },
  { title: 'Reel 3 · On-Device AI', sub: 'V-sign or Rock-sign' },
];

function clearDemoPrompt() {
  if (demoPromptTimer) { clearTimeout(demoPromptTimer); demoPromptTimer = null; }
}

function setPracticePhase(phase) {
  pracPhase = phase;
  clearDemoPrompt();
  if (phase === 'demo') handCursorActive = false;
  syncVirtualCursor();
  const root = $('view-practice');
  root.classList.toggle('phase-demo', phase === 'demo');
  root.classList.toggle('phase-try', phase === 'try');
  const ask = $('demo-ask');
  if (phase === 'demo') {
    ask.classList.remove('prompt-ready');
    demoPromptTimer = setTimeout(() => {
      demoPromptTimer = null;
      if (activeView === 'practice' && pracPhase === 'demo') {
        ask.classList.add('prompt-ready');
      }
    }, 1250);
  }
}

function setFeedback(text, ok = false) {
  const el = $('practice-feedback');
  el.textContent = text;
  el.className = 'practice-feedback' + (ok ? ' ok' : '');
}

function scheduleAdvance() {
  clearAutoAdvance();
  const isLast = pracIdx === CHALLENGES.length - 1;
  setFeedback(isLast ? 'All complete — switching to Live…' : 'Nice! Moving to next gesture…', true);
  autoAdvanceTimer = setTimeout(() => {
    autoAdvanceTimer = null;
    if (activeView !== 'practice') return;
    if (pracIdx < CHALLENGES.length - 1) {
      pracIdx++;
      pracPhase = 'demo';
      renderChallenge();
    } else {
      setView('live');
      ensureTracker();
    }
  }, 1150);
}

function completeChallenge(idx) {
  const wasDone = pracDone[idx];
  pracDone[idx] = true;
  renderChallenge();
  if (!wasDone) scheduleAdvance();
}

function renderStepDots() {
  const wrap = $('step-dots');
  wrap.innerHTML = '';
  CHALLENGES.forEach((c, i) => {
    const dot = document.createElement('button');
    dot.className = 'step-dot' + (i === pracIdx ? ' active' : pracDone[i] ? ' done' : '');
    dot.title = c.title;
    dot.onclick = () => { clearAutoAdvance(); pracIdx = i; pracPhase = 'demo'; renderChallenge(); };
    wrap.appendChild(dot);
  });
}

function spawnTargetBurst(xPct, yPct) {
  const arena = $('arena');
  const burst = document.createElement('div');
  burst.className = 'target-burst';
  burst.style.left = xPct + '%';
  burst.style.top = yPct + '%';
  arena.appendChild(burst);
  setTimeout(() => burst.remove(), 580);
}

function renderChallenge() {
  const ch = CHALLENGES[pracIdx];
  const g = GESTURE_BY_ID[ch.gestureId];
  preloadClip(g.id);
  if (CHALLENGES[pracIdx + 1]) preloadClip(CHALLENGES[pracIdx + 1].gestureId);
  $('practice-step-label').textContent = `${pracIdx + 1} of ${CHALLENGES.length}`;
  $('coach-canvas').dataset.handGesture = g.id;
  $('coach-badge').textContent = ch.badge;
  $('coach-title').textContent = ch.title;
  $('coach-desc').textContent = ch.desc;
  $('prac-prev').disabled = pracIdx === 0;
  $('prac-next').textContent = pracIdx === CHALLENGES.length - 1 ? 'Finish' : 'Next';
  renderStepDots();
  setPracticePhase(pracPhase);

  const stage = $('arena-stage');
  stage.innerHTML = '';

  if (ch.id === 'move') {
    const t = MOVE_TARGETS[simState.targetIdx % MOVE_TARGETS.length];
    stage.innerHTML = `
      <div class="target-orb" id="sim-target" style="left:${t.x}%;top:${t.y}%">
        <div class="target-orb-halo"></div>
        <div class="target-orb-core">${simState.targetIdx + 1}/3</div>
      </div>
      <div class="check-chips" style="margin-top:auto">
        <span class="check-chip ${simState.targetIdx > 0 || pracDone[0] ? 'done' : ''}">Target 1</span>
        <span class="check-chip ${simState.targetIdx > 1 || pracDone[0] ? 'done' : ''}">Target 2</span>
        <span class="check-chip ${pracDone[0] ? 'done' : ''}">Target 3</span>
      </div>
    `;
    if (pracDone[0] && !autoAdvanceTimer) setFeedback('Cursor tracking complete. Pinch Next to continue.', true);
    else if (!pracDone[0]) setFeedback(`Move pointer into Target ${simState.targetIdx + 1} of 3.`);
  } else if (ch.id === 'click') {
    stage.innerHTML = `
      <button type="button" class="sim-tap-btn ${pracDone[1] ? 'hit' : ''}" id="sim-tap-btn">
        ${pracDone[1] ? 'Button Tapped ✓' : 'Pinch Thumb + Index Here'}
      </button>
    `;
    $('sim-tap-btn').onclick = () => completeChallenge(1);
    if (pracDone[1] && !autoAdvanceTimer) setFeedback('Left tap complete. Pinch Next to continue.', true);
    else if (!pracDone[1]) setFeedback('Aim over the pill button and pinch thumb + index.');
  } else if (ch.id === 'rclick') {
    stage.innerHTML = `
      <div class="sim-rclick-zone" id="sim-rclick-zone">
        <div style="font-weight:600;margin-bottom:4px;">Options Card</div>
        <div style="font-size:12px;color:var(--text-sec);">Pinch Thumb + Pinky here</div>
        <div class="sim-ctx-menu ${simState.menuOpen ? 'open' : ''}" id="sim-ctx-menu">
          <div class="sim-ctx-item selected">More Options</div>
          <div class="sim-ctx-item">Share</div>
          <div class="sim-ctx-item">Duplicate</div>
        </div>
      </div>
    `;
    $('sim-rclick-zone').oncontextmenu = (e) => { e.preventDefault(); simState.menuOpen = true; completeChallenge(2); };
    if (pracDone[2] && !autoAdvanceTimer) setFeedback('Context menu opened. Pinch Next to continue.', true);
    else if (!pracDone[2]) setFeedback('Aim over the card and tap thumb + pinky.');
  } else if (ch.id === 'volume') {
    stage.innerHTML = `
      <div class="meter-box">
        <div class="meter-head"><span>Volume</span><span>${simState.vol}%</span></div>
        <div class="meter-track"><div class="meter-fill" style="width:${simState.vol}%"></div></div>
        <div class="check-chips">
          <span class="check-chip ${simState.volUp ? 'done' : ''}">Tilt Up ${simState.volUp ? '✓' : ''}</span>
          <span class="check-chip ${simState.volDn ? 'done' : ''}">Tilt Down ${simState.volDn ? '✓' : ''}</span>
        </div>
      </div>
    `;
    if (pracDone[3] && !autoAdvanceTimer) setFeedback('Volume control complete. Pinch Next to continue.', true);
    else if (!pracDone[3]) setFeedback('Fist + thumb out: tilt up, then down.');
  } else if (ch.id === 'brightness') {
    const glow = 0.45 + (simState.bri / 100) * 0.55;
    const scale = 0.8 + (simState.bri / 100) * 0.35;
    stage.innerHTML = `
      <div class="meter-box" style="filter:brightness(${glow.toFixed(2)})">
        <div class="sun-orb" style="transform:scale(${scale.toFixed(2)})"></div>
        <div class="meter-head"><span>Brightness</span><span>${simState.bri}%</span></div>
        <div class="meter-track"><div class="meter-fill" style="width:${simState.bri}%"></div></div>
        <div class="check-chips">
          <span class="check-chip ${simState.briUp ? 'done' : ''}">Tilt Up ${simState.briUp ? '✓' : ''}</span>
          <span class="check-chip ${simState.briDn ? 'done' : ''}">Tilt Down ${simState.briDn ? '✓' : ''}</span>
        </div>
      </div>
    `;
    if (pracDone[4] && !autoAdvanceTimer) setFeedback('Brightness control complete. Pinch Next to continue.', true);
    else if (!pracDone[4]) setFeedback('Shaka pose: tilt thumb up, then down.');
  } else if (ch.id === 'reels') {
    const item = REEL_ITEMS[simState.reelIdx];
    stage.innerHTML = `
      <div class="sim-reel-deck" key="${simState.reelIdx}">
        <strong style="font-size:15px;">${item.title}</strong>
        <span style="font-size:12px;color:var(--text-sec);">${item.sub}</span>
      </div>
      <div class="check-chips">
        <span class="check-chip ${simState.reelNext ? 'done' : ''}">V-Sign Next ${simState.reelNext ? '✓' : ''}</span>
        <span class="check-chip ${simState.reelPrev ? 'done' : ''}">Rock-Sign Prev ${simState.reelPrev ? '✓' : ''}</span>
      </div>
    `;
    if (pracDone[5] && !autoAdvanceTimer) setFeedback('All simulations complete. Pinch Finish to start Live control.', true);
    else if (!pracDone[5]) setFeedback('Hold V-sign for Next, then Rock-sign for Previous.');
  }
}

function isCursorAt(el) {
  if (!el || el.disabled || el.offsetParent === null) return false;
  const r = el.getBoundingClientRect();
  if (r.width === 0 || r.height === 0) return false;
  return simState.vx >= r.left - 8 && simState.vx <= r.right + 8 && simState.vy >= r.top - 8 && simState.vy <= r.bottom + 8;
}

function updatePracticeHovers() {
  const arena = $('arena');
  if (arena && pracPhase === 'try') {
    const ar = arena.getBoundingClientRect();
    if (ar.width > 0 && ar.height > 0) {
      arena.style.setProperty('--mx', (simState.vx - ar.left).toFixed(1) + 'px');
      arena.style.setProperty('--my', (simState.vy - ar.top).toFixed(1) + 'px');
    }
  }

  let anyHover = false;
  const target = $('sim-target');
  if (target && pracPhase === 'try') {
    const tr = target.getBoundingClientRect();
    const d = Math.hypot(simState.vx - (tr.left + tr.width / 2), simState.vy - (tr.top + tr.height / 2));
    const prox = Math.max(0, Math.min(1, 1 - (d - 28) / 140));
    target.style.setProperty('--prox', prox.toFixed(3));
    if (prox > 0.35) anyHover = true;
  }

  const candidates = [
    $('prac-try-btn'),
    $('prac-watch-btn'),
    $('prac-skip-btn'),
    $('sim-tap-btn'),
    $('sim-rclick-zone'),
    $('prac-next'),
    $('prac-prev'),
  ].filter(Boolean);
  for (const el of candidates) {
    const h = isCursorAt(el);
    el.classList.toggle('sim-hover', h);
    if (h) anyHover = true;
  }
  $('v-cursor').classList.toggle('hovering', anyHover);
}

function handlePracticeEvent(ev) {
  const vc = $('v-cursor');
  const ch = CHALLENGES[pracIdx];

  if (ev.type === 'move') {
    if (pracPhase === 'try' && !handCursorActive) {
      handCursorActive = true;
      syncVirtualCursor();
    }
    simState.vx = (ev.x / Math.max(1, screenSize.w)) * window.innerWidth;
    simState.vy = (ev.y / Math.max(1, screenSize.h)) * window.innerHeight;
    vc.style.left = simState.vx.toFixed(1) + 'px';
    vc.style.top = simState.vy.toFixed(1) + 'px';
    updatePracticeHovers();

    if (pracPhase === 'try' && ch.id === 'move' && !pracDone[0]) {
      const target = $('sim-target');
      if (target) {
        const tr = target.getBoundingClientRect();
        const tx = tr.left + tr.width / 2, ty = tr.top + tr.height / 2;
        if (Math.hypot(simState.vx - tx, simState.vy - ty) < 38) {
          const hit = MOVE_TARGETS[simState.targetIdx % MOVE_TARGETS.length];
          spawnTargetBurst(hit.x, hit.y);
          simState.targetIdx++;
          if (simState.targetIdx >= MOVE_TARGETS.length) completeChallenge(0);
          else renderChallenge();
        }
      }
    }
  } else if (ev.type === 'down') {
    vc.classList.add('down');
    const clickables = [
      $('prac-try-btn'),
      $('prac-watch-btn'),
      $('prac-skip-btn'),
      $('sim-tap-btn'),
      $('prac-next'),
      $('prac-prev'),
      ...document.querySelectorAll('.step-dot'),
    ].filter(Boolean);
    for (const el of clickables) {
      if (isCursorAt(el)) {
        el.click();
        break;
      }
    }
  } else if (ev.type === 'up') {
    vc.classList.remove('down');
  } else if (ev.type === 'rclick') {
    vc.classList.add('rclick');
    setTimeout(() => vc.classList.remove('rclick'), 220);
    if (pracPhase === 'try' && ch.id === 'rclick' && isCursorAt($('sim-rclick-zone'))) {
      simState.menuOpen = true;
      completeChallenge(2);
    }
  } else if (ev.type === 'knob' && pracPhase === 'try') {
    if (ev.target === 'volume' && ch.id === 'volume') {
      simState.vol = Math.min(100, Math.max(0, simState.vol + ev.amount * 4));
      if (ev.amount > 0) simState.volUp = true;
      if (ev.amount < 0) simState.volDn = true;
      if (simState.volUp && simState.volDn) completeChallenge(3);
      else renderChallenge();
    } else if (ev.target === 'brightness' && ch.id === 'brightness') {
      simState.bri = Math.min(100, Math.max(10, simState.bri + ev.amount * 4));
      if (ev.amount > 0) simState.briUp = true;
      if (ev.amount < 0) simState.briDn = true;
      if (simState.briUp && simState.briDn) completeChallenge(4);
      else renderChallenge();
    }
  } else if (ev.type === 'reel' && pracPhase === 'try') {
    if (ch.id === 'reels') {
      if (ev.dir === 'next') {
        simState.reelIdx = (simState.reelIdx + 1) % REEL_ITEMS.length;
        simState.reelNext = true;
      } else {
        simState.reelIdx = (simState.reelIdx - 1 + REEL_ITEMS.length) % REEL_ITEMS.length;
        simState.reelPrev = true;
      }
      if (simState.reelNext && simState.reelPrev) completeChallenge(5);
      else renderChallenge();
    }
  }
}

// Mouse fallback inside Practice: hide #v-cursor so only the device's single native pointer is shown
window.addEventListener('mousemove', (e) => {
  if (activeView !== 'practice') return;
  if (handCursorActive) {
    handCursorActive = false;
    syncVirtualCursor();
  }
  simState.vx = e.clientX;
  simState.vy = e.clientY;
  updatePracticeHovers();
});

$('prac-try-btn').onclick = () => {
  setPracticePhase('try');
  ensureTracker();
};
$('prac-watch-btn').onclick = () => {
  clearAutoAdvance();
  setPracticePhase('demo');
};
$('prac-skip-btn').onclick = () => {
  try { localStorage.setItem(ONBOARD_KEY, '1'); } catch { }
  clearAutoAdvance();
  setView('live');
  ensureTracker();
};
$('prac-prev').onclick = () => {
  clearAutoAdvance();
  if (pracIdx > 0) { pracIdx--; pracPhase = 'demo'; renderChallenge(); }
};
$('prac-next').onclick = () => {
  clearAutoAdvance();
  if (pracIdx < CHALLENGES.length - 1) {
    pracIdx++;
    pracPhase = 'demo';
    renderChallenge();
  } else {
    setView('live');
    ensureTracker();
  }
};
$('gestures-back').onclick = () => setView('live');

// ---------- engine wiring ----------
function makeEngine() {
  engine = new GestureEngine((ev) => {
    if (ev.type !== 'move') frameEvents.push(ev);
    if (activeView === 'practice') {
      handlePracticeEvent(ev);
    } else if (activeView === 'live') {
      bridge.send(ev);
    }
  }, screenSize);
  applySettings();
}

bridge.onInit((d) => {
  screenSize = d.screen; nutOk = d.nutOk;
  if (engine) engine.screen = screenSize; else makeEngine();
  if (!nutOk) msg('Could not load the native input module (nut.js). Run "npm install" again; gestures are visible but will not move the cursor.', true);
  if (d.platform === 'darwin') msg('Allow Air Control in System Settings > Privacy & Security > Accessibility if the cursor does not move.');
});

// ---------- camera + model ----------
let trackerPromise = null;
function ensureTracker() {
  if (trackerPromise) return trackerPromise;
  trackerPromise = (async () => {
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
    if (nutOk) msg('Ready. Open palm steers cursor, fist pauses, pinch clicks, V/Rock scrolls, thumb poses adjust volume & brightness.');
    loop();
  })();
  return trackerPromise;
}

async function start() {
  buildGestureGallery();
  let onboarded = false;
  try { onboarded = !!localStorage.getItem(ONBOARD_KEY); } catch { }
  setView(onboarded ? 'live' : 'onboarding');

  // Pre-decode Move animation frames cleanly after onboarding reveal finishes so Demo 1 starts at locked 60fps
  if (!onboarded) {
    await new Promise((r) => setTimeout(r, 750));
    await preloadClip('move');
    startHandAnimationLoop();
  } else {
    startHandAnimationLoop();
    ensureTracker();
  }
}

const MODE_LABEL = { 'no hand': 'No hand', point: 'Moving', pinch: 'Aiming', hold: 'Left Down', drag: 'Dragging', rhold: 'Right Click', scroll: 'Scrolling', reel: 'Reels', reelDone: 'Reel Done', clutch: 'Paused (Fist)', knob: 'Knob' };
const MODE_COLOR = { pinch: '#ffd60a', hold: '#ff453a', drag: '#ff453a', rhold: '#0a84ff', scroll: '#0a84ff', knob: '#0a84ff', reel: '#0a84ff', reelDone: '#30d158', clutch: '#9ca3af', point: '#30d158', 'no hand': '#6b7280' };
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
    if (rv) { lastReelText = (rv.dir === 'next' ? 'Next' : 'Prev') + ' · ' + new Date().toLocaleTimeString(); $('last').textContent = 'Reel: ' + lastReelText; }
    const kt = frameEvents.find((e) => e.type === 'knobTarget');
    if (kt) $('last').textContent = 'Active: ' + kt.target;
    record(lm, now, aspect, info);
    draw(lm, info);
  }
  (video.requestVideoFrameCallback ? video.requestVideoFrameCallback.bind(video) : requestAnimationFrame)(loop);
}

function drawLandmarksOn(targetCanvas, targetCtx, lm, color, info, drawVideoBg = false) {
  if (targetCanvas.width !== video.videoWidth) { targetCanvas.width = video.videoWidth; targetCanvas.height = video.videoHeight; }
  targetCtx.clearRect(0, 0, targetCanvas.width, targetCanvas.height);
  if (drawVideoBg) targetCtx.drawImage(video, 0, 0, targetCanvas.width, targetCanvas.height);
  if (lm && window.DrawingUtils) {
    const du = new window.DrawingUtils(targetCtx);
    du.drawConnectors(lm, window.HandLandmarkerClass.HAND_CONNECTIONS, { color: 'rgba(255,255,255,0.45)', lineWidth: 1.8 });
    du.drawLandmarks(lm, { color, lineWidth: 1, radius: 2 });
    const anchor = info.anchorPt || lm[12];
    targetCtx.beginPath();
    targetCtx.arc(anchor.x * targetCanvas.width, anchor.y * targetCanvas.height, 8, 0, 7);
    targetCtx.strokeStyle = color;
    targetCtx.lineWidth = 2.5;
    targetCtx.stroke();
    for (const idx of [4, 8, 12, 16, 20]) {
      const p = lm[idx];
      targetCtx.beginPath();
      targetCtx.arc(p.x * targetCanvas.width, p.y * targetCanvas.height, 4.5, 0, 7);
      targetCtx.fillStyle = ['pinch', 'hold', 'drag', 'rhold', 'scroll', 'knob', 'reel', 'reelDone'].includes(info.mode) ? color : 'rgba(255,255,255,0.72)';
      targetCtx.fill();
    }
  }
}

function draw(lm, info) {
  const color = MODE_COLOR[info.mode] || '#30d158';
  const pb = $('prog-bar'), rv = info.reel;
  const reeling = info.mode === 'reel' || info.mode === 'reelDone';
  pb.parentElement.style.display = reeling ? 'block' : 'none';
  pb.style.width = reeling && rv ? Math.round((info.mode === 'reelDone' ? 1 : rv.progress) * 100) + '%' : '0';

  let label = MODE_LABEL[info.mode] || info.mode;
  const rn = rv && rv.kind === 'prev' ? 'Previous' : 'Next';
  if (info.mode === 'reel' && rv) label = rn + '…';
  else if (info.mode === 'reelDone') label = rn + ' · Relax pose';
  if (info.mode === 'knob' && info.knob) label = (info.knob.target === 'volume' ? 'Volume' : 'Brightness') + (info.knob.dir > 0 ? ' Up' : info.knob.dir < 0 ? ' Down' : ' Ready');

  if (activeView === 'practice') {
    drawLandmarksOn(pipCanvas, pipCtx, lm, color, info, true);
    $('pip-mode').textContent = label;
    $('pip-mode').style.color = color;
  } else if (activeView === 'live') {
    drawLandmarksOn(canvas, ctx, lm, color, info, false);
    $('mode').textContent = label;
    $('mode-dot').style.background = color;
  }
}

start();
