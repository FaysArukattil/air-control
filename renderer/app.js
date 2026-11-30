import { GestureEngine, DEFAULTS, WIN_TUNING } from './gestures.mjs';
import { GESTURES, GESTURE_BY_ID, startHandAnimationLoop, preloadClip, scheduleIdlePreload, wakeHandAnimations } from './handAnim.js';
import { WinLowLightEnhancer } from './winEnhance.js';

const $ = (id) => document.getElementById(id);
const video = $('video'), canvas = $('overlay'), ctx = canvas.getContext('2d');
const winPreview = $('win-preview');
const pipCanvas = $('pip-canvas'), pipCtx = pipCanvas.getContext('2d');
const msg = (text, err = false) => { $('msg').textContent = text; $('msg').className = err ? 'err' : ''; };

const bridge = window.air || { send() { }, setPinned() { }, setReelMode() { }, openExternal() { }, perf() { }, saveLog: async () => null, onInit() { } };
const urlSearch = new URLSearchParams(location.search);
const APP_VERSION = '1.0.50';
const isMacPlatform = /mac/i.test(navigator.platform || navigator.userAgent || '');
const WIN_QUALITY_MODE = !isMacPlatform && urlSearch.get('quality') === '1'; // opt-in; default=false → old pipeline runs
const WIN_LOW_CONF = !isMacPlatform && urlSearch.get('conf') === 'low'; // low-conf mode (only relevant when ?quality=1)
const PERF = urlSearch.has('perf');
const PERF_LIVE = urlSearch.get('live') === '1';
const PERF_DELEGATE = urlSearch.get('delegate');
const rPerf = (label, extra = '') => { if (PERF) bridge.perf?.(label, extra); };
rPerf('DOM ready');
let screenSize = { w: screen.width, h: screen.height };
let engine = null, landmarker = null, nutOk = true;
let trackingPaused = false;                 // master stop: no camera, no detection, no mouse control
let frameSkip = 1, frameSkipCtr = 0;        // adaptive load governor: 1 = every camera frame, 2 = every other frame
let perfLite = false;                       // adaptive light UI (no blur / animated background) on slow machines
let activeView = 'live'; // 'onboarding' | 'live' | 'practice' | 'gestures'

// ---------- settings (persisted) ----------
const KEY = 'air-control-settings-v7';
const ONBOARD_KEY = 'air-control-onboarded-v2';
async function isOnboarded() {
  try { if (bridge.getOnboarded && await bridge.getOnboarded()) return true; } catch { }
  try { return !!localStorage.getItem(ONBOARD_KEY); } catch { return false; }
}
function markOnboarded() {
  try { bridge.setOnboarded?.(); } catch { }
  try { localStorage.setItem(ONBOARD_KEY, '1'); } catch { }
}
// Makes Practice behave exactly like it does for a first-time user
function resetOnboarding() {
  clearAutoAdvance();
  pracIdx = 0;
  pracDone.fill(false);
  resetSimState();
} const DEFAULT_SETTINGS = { sensitivity: 0.75, pin: true, soundGesture: true, brightnessGesture: true, lowLight: false };
const SETTINGS = { ...DEFAULT_SETTINGS };
try {
  const saved = JSON.parse(localStorage.getItem(KEY) || '{}');
  Object.assign(SETTINGS, saved);
  if (typeof saved.soundBrightness === 'boolean') {
    if (saved.soundGesture === undefined) SETTINGS.soundGesture = saved.soundBrightness;
    if (saved.brightnessGesture === undefined) SETTINGS.brightnessGesture = saved.soundBrightness;
    delete SETTINGS.soundBrightness;
  }
} catch { }
SETTINGS.soundGesture = SETTINGS.soundGesture !== false;
SETTINGS.brightnessGesture = SETTINGS.brightnessGesture !== false;
delete SETTINGS.goodCamera;                 // old inverted key: ignored so everyone starts with low-light OFF
SETTINGS.lowLight = !!SETTINGS.lowLight;    // Windows only; default OFF = plain 30 fps camera, no enhancement
const lowLightOn = () => !isMacPlatform && !!SETTINGS.lowLight;

const sensEl = $('sensitivity');
const sensValEl = $('sensitivity-val');
const formatSens = (v) => Number(v).toFixed(2).replace(/\.?0+$/, '') + '×';

function isDefaultSettings() {
  return Math.abs(SETTINGS.sensitivity - DEFAULT_SETTINGS.sensitivity) < 0.001 &&
    SETTINGS.pin === DEFAULT_SETTINGS.pin &&
    SETTINGS.soundGesture === DEFAULT_SETTINGS.soundGesture &&
    SETTINGS.brightnessGesture === DEFAULT_SETTINGS.brightnessGesture &&
    SETTINGS.lowLight === DEFAULT_SETTINGS.lowLight;
}

let resetFlashTimer = null;
function syncSettingsUI() {
  sensEl.value = SETTINGS.sensitivity;
  if (sensValEl) sensValEl.textContent = formatSens(SETTINGS.sensitivity);
  $('pin').checked = SETTINGS.pin;
  $('sound-gesture').checked = SETTINGS.soundGesture;
  $('brightness-gesture').checked = SETTINGS.brightnessGesture;
  const gcRow = $('good-camera-row');
  if (gcRow) gcRow.style.display = isMacPlatform ? 'none' : '';
  const gcEl = $('good-camera');
  if (gcEl) gcEl.checked = !!SETTINGS.lowLight;
  const llBtn = $('lowlight-corner');
  if (llBtn) {
    llBtn.hidden = isMacPlatform;
    llBtn.classList.toggle('on', !!SETTINGS.lowLight);
    llBtn.setAttribute('aria-pressed', SETTINGS.lowLight ? 'true' : 'false');
    const llSt = $('lowlight-state'); if (llSt) llSt.textContent = SETTINGS.lowLight ? 'ON' : 'OFF';
  }
  const resetBtn = $('reset-settings');
  const resetHint = $('reset-hint');
  if (resetBtn && resetHint) {
    const mod = !isDefaultSettings();
    resetBtn.classList.toggle('is-modified', mod);
    if (!resetFlashTimer) resetHint.textContent = mod ? 'Restore' : 'Default';
  }
  window.glassSyncSlider?.();
}

let lowFpsMode = false;

function applySettings() {
  const soundOn = SETTINGS.soundGesture !== false;
  const brightnessOn = SETTINGS.brightnessGesture !== false;
  if (engine) {
    engine.configure({
      sensitivity: SETTINGS.sensitivity,
      minCutoff: 0.96 / 1.2,
      pinchClose: DEFAULTS.pinchClose,
      pinchOpen: Math.max(DEFAULTS.pinchOpen, DEFAULTS.pinchClose * 1.6),
      pinchConfirmFrames: lowFpsMode ? 1 : DEFAULTS.pinchConfirmFrames,
      releaseConfirmFrames: lowFpsMode ? 1 : DEFAULTS.releaseConfirmFrames,
      // NOTE: reelHoldMs is intentionally NOT reset here so WIN_TUNING's reelHoldMs stays in effect.
      volumeEnabled: soundOn,
      brightnessEnabled: brightnessOn,
    });
  }
  bridge.setPinned(SETTINGS.pin);
  bridge.setReelMode('keys');
  syncSettingsUI();
  try { localStorage.setItem(KEY, JSON.stringify(SETTINGS)); } catch { }
}

function setSensitivity(next) {
  const clamped = Math.min(+sensEl.max, Math.max(+sensEl.min, Math.round(next * 20) / 20));
  SETTINGS.sensitivity = clamped;
  applySettings();
}

sensEl.addEventListener('input', () => setSensitivity(+sensEl.value));
$('sens-dec')?.addEventListener('click', () => setSensitivity(SETTINGS.sensitivity - 0.05));
$('sens-inc')?.addEventListener('click', () => setSensitivity(SETTINGS.sensitivity + 0.05));

$('pin').onchange = (e) => {
  SETTINGS.pin = e.target.checked;
  applySettings();
};

$('sound-gesture').onchange = (e) => {
  SETTINGS.soundGesture = e.target.checked;
  applySettings();
};

$('brightness-gesture').onchange = (e) => {
  SETTINGS.brightnessGesture = e.target.checked;
  applySettings();
};

function setLowLight(on) {
  on = !!on && !isMacPlatform;
  if (SETTINGS.lowLight === on) { syncSettingsUI(); return; }
  SETTINGS.lowLight = on;
  applySettings();
  applyLowLightChange();
}
$('good-camera')?.addEventListener('change', (e) => setLowLight(e.target.checked));
$('lowlight-corner')?.addEventListener('click', () => setLowLight(!SETTINGS.lowLight));

$('reset-settings')?.addEventListener('click', () => {
  const wasLowLight = SETTINGS.lowLight;
  Object.assign(SETTINGS, DEFAULT_SETTINGS);
  if (wasLowLight) setTimeout(applyLowLightChange, 0);
  const resetBtn = $('reset-settings');
  const resetHint = $('reset-hint');
  clearTimeout(resetFlashTimer);
  if (resetBtn && resetHint) {
    resetBtn.classList.add('is-restored');
    resetHint.textContent = 'Restored ✓';
    resetFlashTimer = setTimeout(() => {
      resetFlashTimer = null;
      resetBtn.classList.remove('is-restored');
      syncSettingsUI();
    }, 1200);
  }
  applySettings();
});

$('support-chai')?.addEventListener('click', () => {
  bridge.openExternal('https://www.buymeachai.in/faysarukattil');
});

syncSettingsUI();

let frameEvents = [], lastReelText = '';

// ---------- navigation ----------
let autoAdvanceTimer = null;
function clearAutoAdvance() {
  if (autoAdvanceTimer) {
    clearTimeout(autoAdvanceTimer);
    autoAdvanceTimer = null;
  }
}

let handCursorActive = false;
const vCursorPath = $('v-cursor-path');
if (vCursorPath) {
  vCursorPath.setAttribute('fill', isMacPlatform ? '#111216' : '#ffffff');
  vCursorPath.setAttribute('stroke', isMacPlatform ? '#ffffff' : '#111216');
}

function syncVirtualCursor() {
  const show = activeView === 'practice' && handCursorActive;
  const vc = $('v-cursor');
  vc.classList.toggle('visible', show);
  if (!show) {
    vc.classList.remove('paused');
    window.glassPointer?.(-9999, -9999, false);
  }
  $('view-practice').classList.toggle('hand-active', show);
}

function setView(view) {
  clearAutoAdvance();
  const isRealControl = (v) => v === 'live' || v === 'gestures';
  if (isRealControl(activeView) && !isRealControl(view)) {
    bridge.send({ type: 'up' });
  }
  if (activeView === 'practice' && view !== 'practice') {
    pressedPracticeEl = null;
    $('arena-stage').innerHTML = '';
  }
  activeView = view;
  handCursorActive = false;
  $('topbar').classList.toggle('hidden', view === 'onboarding' || view === 'practice');
  syncVirtualCursor();
  document.querySelectorAll('.view').forEach((el) => el.classList.remove('active'));
  const viewEl = $('view-' + view);
  if (view === 'onboarding') void viewEl.offsetWidth;
  viewEl.classList.add('active');
  if (view === 'practice') {
    ensureTracker();
    if (engine) engine.configure({ volumeEnabled: true, brightnessEnabled: true });
    renderChallenge();
  } else {
    if (view === 'gestures' && !$('gallery-grid').children.length) buildGestureGallery();
    applySettings();
    if (isRealControl(view) && !trackerPromise) ensureTracker();
  }
  wakeHandAnimations();
}
$('goto-practice').onclick = () => { resetOnboarding(); setView('practice'); };
$('goto-gestures').onclick = () => setView('gestures');
$('gallery-practice').onclick = () => { resetOnboarding(); setView('practice'); };

// ---------- onboarding ----------
$('onboard-hero-btn')?.addEventListener('click', () => openSpotlight('move'));
$('onboard-title')?.addEventListener('click', () => openSpotlight('move'));
$('onboard-subtitle')?.addEventListener('click', () => openSpotlight('move'));

$('onboard-start').onclick = () => {
  resetOnboarding();
  setView('practice');
};
// ---------- gesture gallery & spotlight modal ----------
const CHALLENGE_INDEX_BY_GESTURE = { move: 0, clutch: 1, click: 2, rclick: 3, volume: 4, brightness: 5, reels: 6 };
let spotlightGestureId = 'move';

function openSpotlight(id) {
  const g = GESTURE_BY_ID[id];
  if (!g) return;
  preloadClip(g.id);
  spotlightGestureId = id;
  $('spot-badge').textContent = g.badge;
  $('spot-title').textContent = g.name;
  $('spot-canvas').dataset.handGesture = g.id;
  $('spot-detail').textContent = g.detail;
  $('spot-tip').textContent = 'Tip: ' + g.tip;
  $('spotlight-modal').classList.add('open');
  wakeHandAnimations();
}

const GALLERY_ACCENT = {
  move: 'rgba(48, 209, 88, 0.36)',
  clutch: 'rgba(255, 214, 10, 0.34)',
  click: 'rgba(10, 132, 255, 0.42)',
  rclick: 'rgba(56, 189, 248, 0.38)',
  volume: 'rgba(94, 92, 230, 0.42)',
  brightness: 'rgba(245, 158, 11, 0.40)',
  reels: 'rgba(255, 55, 95, 0.38)',
};

function buildGestureGallery() {
  const gallery = $('gallery-grid');
  gallery.innerHTML = '';
  for (const g of GESTURES) {
    const gc = document.createElement('div');
    gc.className = 'gallery-card glass glass-interactive magnify';
    gc.style.setProperty('--card-accent', GALLERY_ACCENT[g.id] || 'rgba(10, 132, 255, 0.36)');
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
  window.glassRefresh?.();
}

$('spot-close').onclick = () => $('spotlight-modal').classList.remove('open');
$('spotlight-modal').onclick = (e) => { if (e.target === $('spotlight-modal')) $('spotlight-modal').classList.remove('open'); };
$('spot-practice').onclick = () => {
  $('spotlight-modal').classList.remove('open');
  pracIdx = CHALLENGE_INDEX_BY_GESTURE[spotlightGestureId] ?? 0;
  resetSimState();
  setView('practice');
};

// ---------- unified single-screen interactive simulation ----------
const CHALLENGES = [
  {
    id: 'move',
    gestureId: 'move',
    title: 'Move the Cursor',
    desc: 'Steer onto each button to pop it — no tapping needed.',
  },
  {
    id: 'clutch',
    gestureId: 'clutch',
    title: 'Pause & Reposition',
    desc: 'Make a fist to freeze the cursor, then open palm to resume.',
  },
  {
    id: 'click',
    gestureId: 'click',
    title: 'Tap a Button',
    desc: 'Pinch thumb and index fingertips together cleanly to click.',
  },
  {
    id: 'rclick',
    gestureId: 'rclick',
    title: 'Right Click Menu',
    desc: 'Tap thumb and pinky together over the card to open its menu.',
  },
  {
    id: 'volume',
    gestureId: 'volume',
    title: 'Volume Up & Down',
    desc: 'Fist with thumb out — tilt up to raise or down to lower.',
  },
  {
    id: 'brightness',
    gestureId: 'brightness',
    title: 'Brightness Up & Down',
    desc: 'Extend thumb and pinky — tilt up to brighten or down to dim.',
  },
  {
    id: 'reels',
    gestureId: 'reels',
    title: 'Skip Reels & Scroll',
    desc: 'Hold a V-sign for Next, or a Rock-sign for Previous.',
  },
];

let pracIdx = 0;
let moveReadyAt = 0;
const pracDone = new Array(CHALLENGES.length).fill(false);

function makeRandomTargets() {
  const zones = [
    { xMin: 16, xMax: 28, yMin: 24, yMax: 72 },
    { xMin: 42, xMax: 56, yMin: 22, yMax: 72 },
    { xMin: 68, xMax: 80, yMin: 22, yMax: 50 }, // stays cleanly above bottom-right PiP
  ];
  return zones.map((z, i) => ({
    label: `Touch ${i + 1}`,
    x: Math.round(z.xMin + Math.random() * (z.xMax - z.xMin)),
    y: Math.round(z.yMin + Math.random() * (z.yMax - z.yMin)),
    hit: false,
  }));
}

const simState = {
  vx: window.innerWidth / 2,
  vy: window.innerHeight / 2,
  targets: makeRandomTargets(),
  clutchPaused: false, clutchSeenPause: false, clutchSeenResume: false,
  menuOpen: false,
  vol: 50, volUp: false, volDn: false,
  bri: 55, briUp: false, briDn: false,
  reelIdx: 0, reelNext: false, reelPrev: false,
};

function resetSimState() {
  Object.assign(simState, {
    targets: makeRandomTargets(),
    clutchPaused: false, clutchSeenPause: false, clutchSeenResume: false,
    menuOpen: false,
    vol: 50, volUp: false, volDn: false,
    bri: 55, briUp: false, briDn: false,
    reelIdx: 0, reelNext: false, reelPrev: false,
  });
}

const REEL_ITEMS = [
  { src: '/renderer/assets/reels/mkbhd1.mp4', user: '@mkbhd', color: '#38bdf8', caption: 'The most unnecessary Easter egg. Well played.', likes: '15.2K', comments: '234', shares: '45' },
  { src: '/renderer/assets/reels/reelsample15.mp4', user: '@_gopeesh_007', color: '#34d399', caption: 'Minimal setup goals', likes: '22.3K', comments: '412', shares: '89' },
  { src: '/renderer/assets/reels/reelsample23.mp4', user: '@10th_katta_chunkz', color: '#fb7185', caption: 'Just vibes. No worries', likes: '25.5K', comments: '530', shares: '145' },
].sort(() => Math.random() - 0.5);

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
      renderChallenge();
    } else {
      finishPractice();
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
    dot.className = 'step-dot magnify' + (i === pracIdx ? ' active' : pracDone[i] ? ' done' : '');
    dot.title = c.title;
    dot.onclick = () => { clearAutoAdvance(); pracIdx = i; renderChallenge(); };
    wrap.appendChild(dot);
  });
  window.glassRefresh?.();
}

function spawnTargetBurst(btnEl) {
  const arena = $('arena');
  const ar = arena.getBoundingClientRect();
  const br = btnEl.getBoundingClientRect();
  const burst = document.createElement('div');
  burst.className = 'target-burst';
  burst.style.left = (br.left + br.width / 2 - ar.left) + 'px';
  burst.style.top = (br.top + br.height / 2 - ar.top) + 'px';
  arena.appendChild(burst);
  setTimeout(() => burst.remove(), 550);
}

function renderChallenge() {
  const ch = CHALLENGES[pracIdx];
  const g = GESTURE_BY_ID[ch.gestureId];
  preloadClip(g.id);
  if (CHALLENGES[pracIdx + 1]) preloadClip(CHALLENGES[pracIdx + 1].gestureId);
  $('practice-step-label').textContent = `${pracIdx + 1} of ${CHALLENGES.length}`;
  $('coach-canvas').dataset.handGesture = g.id;
  $('coach-title').textContent = ch.title;
  $('coach-desc').textContent = ch.desc;
  $('prac-prev').disabled = pracIdx === 0;
  const isLast = pracIdx === CHALLENGES.length - 1;
  $('prac-next').textContent = isLast ? 'Finish' : 'Next';
  $('prac-next').classList.toggle('is-finish', isLast);
  renderStepDots();

  $('arena').classList.toggle('is-reels', ch.id === 'reels');
  if (ch.id !== 'clutch') $('v-cursor').classList.remove('paused');
  const stage = $('arena-stage');
  stage.innerHTML = '';

  if (ch.id === 'move') {
    if (!pracDone[0] && simState.targets.every((t) => t.hit)) {
      simState.targets = makeRandomTargets();
    }
    moveReadyAt = performance.now() + 280;
    simState.targets.forEach((t, i) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sim-touch-btn glass glass-interactive magnify' + (t.hit ? ' popped' : '');
      btn.dataset.targetIdx = String(i);
      btn.innerHTML = `<span class="sim-touch-dot" aria-hidden="true"></span><span>${t.label}</span>`;
      btn.style.left = t.x + '%';
      btn.style.top = t.y + '%';
      stage.appendChild(btn);
    });
    const hits = simState.targets.filter((t) => t.hit).length;
    if (pracDone[0] && !autoAdvanceTimer) setFeedback('Cursor control complete.', true);
    else if (!pracDone[0]) setFeedback(`Move over ${3 - hits} remaining ${3 - hits === 1 ? 'button' : 'buttons'} — no tapping needed.`);
  } else if (ch.id === 'clutch') {
    const paused = simState.clutchPaused;
    $('v-cursor').classList.toggle('paused', paused);
    stage.innerHTML = `
      <div class="pause-stage" id="pause-stage">
        <div class="pause-pill glass ${paused ? 'is-paused' : ''}" id="pause-pill">
          <span class="pause-dot"></span>
          <span id="pause-state-text">${paused ? 'Paused — Move Hand Freely' : 'Cursor Active'}</span>
        </div>
        <p class="pause-sub">Make a fist to freeze the cursor on screen, reposition your hand, then open your palm to resume.</p>
        <div class="check-chips">
          <span class="check-chip ${simState.clutchSeenPause ? 'done' : ''}" id="chip-pause-fist">Fist to Pause ${simState.clutchSeenPause ? '✓' : ''}</span>
          <span class="check-chip ${simState.clutchSeenResume ? 'done' : ''}" id="chip-pause-open">Palm to Resume ${simState.clutchSeenResume ? '✓' : ''}</span>
        </div>
      </div>
    `;
    if (pracDone[1] && !autoAdvanceTimer) setFeedback('Pause & resume complete.', true);
    else if (!pracDone[1]) setFeedback('Move the cursor, close into a fist to pause it, then open your palm.');
  } else if (ch.id === 'click') {
    stage.innerHTML = `
      <button type="button" class="sim-tap-btn glass glass-interactive magnify ${pracDone[2] ? 'hit' : ''}" id="sim-tap-btn">
        ${pracDone[2] ? 'Button Tapped ✓' : 'Pinch Thumb + Index Here'}
      </button>
    `;
    $('sim-tap-btn').onclick = () => completeChallenge(2);
    if (pracDone[2] && !autoAdvanceTimer) setFeedback('Left tap complete. Pinch Next to continue.', true);
    else if (!pracDone[2]) setFeedback('Aim over the pill button and pinch thumb + index.');
  } else if (ch.id === 'rclick') {
    stage.innerHTML = `
      <div class="sim-rclick-zone glass glass-interactive magnify" id="sim-rclick-zone">
        <div style="font-weight:600;margin-bottom:4px;">Options Card</div>
        <div style="font-size:12px;color:var(--text-sec);">Pinch Thumb + Pinky here</div>
        <div class="sim-ctx-menu glass-strong ${simState.menuOpen ? 'open' : ''}" id="sim-ctx-menu">
          <div class="sim-ctx-item selected">More Options</div>
          <div class="sim-ctx-item">Share</div>
          <div class="sim-ctx-item">Duplicate</div>
        </div>
      </div>
    `;
    $('sim-rclick-zone').oncontextmenu = (e) => { e.preventDefault(); simState.menuOpen = true; completeChallenge(3); };
    if (pracDone[3] && !autoAdvanceTimer) setFeedback('Context menu opened. Pinch Next to continue.', true);
    else if (!pracDone[3]) setFeedback('Aim over the card and tap thumb + pinky.');
  } else if (ch.id === 'volume') {
    stage.innerHTML = renderMeterCard('volume', simState.vol, simState.volUp, simState.volDn);
    if (pracDone[4] && !autoAdvanceTimer) setFeedback('Volume control complete. Pinch Next to continue.', true);
    else if (!pracDone[4]) setFeedback(simState.volUp ? 'Great! Now tilt thumb down to lower.' : simState.volDn ? 'Great! Now tilt thumb up to raise.' : 'Fist + thumb out: tilt up, then down.');
  } else if (ch.id === 'brightness') {
    stage.innerHTML = renderMeterCard('brightness', simState.bri, simState.briUp, simState.briDn);
    if (pracDone[5] && !autoAdvanceTimer) setFeedback('Brightness control complete. Pinch Next to continue.', true);
    else if (!pracDone[5]) setFeedback(simState.briUp ? 'Great! Now tilt thumb down to dim.' : simState.briDn ? 'Great! Now tilt thumb up to brighten.' : 'Shaka pose: tilt thumb up, then down.');
  } else if (ch.id === 'reels') {
    const N = REEL_ITEMS.length;
    const at = (off) => REEL_ITEMS[((simState.reelIdx + off) % N + N) % N];
    const slideHtml = (item) => `
      <div class="reel-slide">
        <video class="reel-video" src="${item.src}" autoplay muted loop playsinline preload="auto"></video>
        <div class="reel-overlay">
          <div class="reel-meta">
            <div class="reel-user">
              <span class="reel-avatar" style="background:${item.color}"></span>
              <span>${item.user}</span>
            </div>
            <div class="reel-caption">${item.caption}</div>
          </div>
          <div class="reel-actions">
            <div class="reel-act">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="#ff375f"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg>
              <span>${item.likes}</span>
            </div>
            <div class="reel-act">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg>
              <span>${item.comments}</span>
            </div>
            <div class="reel-act">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>
              <span>${item.shares}</span>
            </div>
          </div>
        </div>
      </div>
    `;
    const reelPill = (id, label, done, isNext) => `
      <div class="cc-step-pill ${done ? 'done' : ''}" id="${id}">
        <svg class="cc-step-arrow ${isNext ? 'is-down' : 'is-up'}" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="${isNext ? 'M12 5v14' : 'M12 19V5'}" />
          <path d="${isNext ? 'm6 13 6 6 6-6' : 'm6 11 6-6 6 6'}" />
        </svg>
        <span class="cc-step-text">${label}</span>
        <span class="cc-step-check" aria-hidden="true">
          <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round">
            <polyline points="20 6 9 17 4 12" />
          </svg>
        </span>
      </div>
    `;
    stage.innerHTML = `
      <div class="reel-pod glass">
        <div class="reel-phone" id="reel-phone">
          <div class="reel-chrome-top">
            <span>Reels</span>
            <span class="reel-counter" id="sim-reel-counter">${simState.reelIdx + 1}/${N}</span>
          </div>
          <div class="reel-track" id="reel-track">
            ${slideHtml(at(-1))}
            ${slideHtml(at(0))}
            ${slideHtml(at(1))}
          </div>
        </div>
        <div class="reel-panel">
          <div class="cc-head">
            <span class="cc-label">Reels Feed</span>
            <span class="cc-sub">Hold pose briefly</span>
          </div>
          <div class="cc-steps">
            ${reelPill('chip-reel-next', 'V-Sign Next', simState.reelNext, true)}
            ${reelPill('chip-reel-prev', 'Rock Prev', simState.reelPrev, false)}
          </div>
          <div class="reel-hold-track" aria-hidden="true">
            <div class="reel-hold-fill" id="sim-reel-hold"></div>
          </div>
          <div class="reel-quick-nav">
            <button type="button" class="reel-qbtn glass glass-interactive" id="btn-reel-prev" aria-label="Previous reel">↑ Prev</button>
            <button type="button" class="reel-qbtn glass glass-interactive" id="btn-reel-next" aria-label="Next reel">↓ Next</button>
          </div>
        </div>
      </div>
    `;
    $('btn-reel-prev').onclick = () => swipeReel('prev');
    $('btn-reel-next').onclick = () => swipeReel('next');
    let wheelLock = 0;
    $('reel-phone').addEventListener('wheel', (e) => {
      e.preventDefault();
      const now = performance.now();
      if (now < wheelLock || Math.abs(e.deltaY) < 12) return;
      wheelLock = now + 420;
      swipeReel(e.deltaY > 0 ? 'next' : 'prev');
    }, { passive: false });
    if (pracDone[6]) setFeedback('Infinite Reels active — keep scrolling or click Finish.', true);
    else setFeedback('Hold V-sign for Next, then Rock-sign for Previous.');
  }
  pressedPracticeEl = null;
  updatePracticeHovers();
}

let reelBusy = false;
function syncReelTrackDOM() {
  const track = $('reel-track');
  if (!track) return;
  const N = REEL_ITEMS.length;
  const slides = track.querySelectorAll('.reel-slide');
  [-1, 0, 1].forEach((off, idx) => {
    const item = REEL_ITEMS[((simState.reelIdx + off) % N + N) % N];
    const s = slides[idx];
    if (!s) return;
    const vid = s.querySelector('video');
    if (vid && vid.getAttribute('src') !== item.src) {
      vid.setAttribute('src', item.src);
      vid.load();
      vid.play().catch(() => { });
    }
    const av = s.querySelector('.reel-avatar');
    if (av) av.style.background = item.color;
    const userSpan = s.querySelector('.reel-user span:last-child');
    if (userSpan) userSpan.textContent = item.user;
    const cap = s.querySelector('.reel-caption');
    if (cap) cap.textContent = item.caption;
    const nums = s.querySelectorAll('.reel-act span');
    if (nums[0]) nums[0].textContent = item.likes;
    if (nums[1]) nums[1].textContent = item.comments;
    if (nums[2]) nums[2].textContent = item.shares;
  });
}

function swipeReel(dir) {
  if (reelBusy) return;
  const track = $('reel-track');
  if (!track) return;
  reelBusy = true;
  if (dir === 'next') simState.reelNext = true;
  else simState.reelPrev = true;

  const cn = $('chip-reel-next'), cp = $('chip-reel-prev');
  if (cn) cn.classList.toggle('done', simState.reelNext);
  if (cp) cp.classList.toggle('done', simState.reelPrev);

  track.classList.add('animating');
  track.style.transform = dir === 'next' ? 'translate3d(0, -66.6667%, 0)' : 'translate3d(0, 0%, 0)';

  setTimeout(() => {
    const N = REEL_ITEMS.length;
    simState.reelIdx = ((simState.reelIdx + (dir === 'next' ? 1 : -1)) % N + N) % N;
    const ctr = $('sim-reel-counter');
    if (ctr) ctr.textContent = `${simState.reelIdx + 1}/${N}`;
    track.classList.remove('animating');
    track.style.transform = 'translate3d(0, -33.3333%, 0)';
    if (N === 3 && track.children.length === 3) {
      if (dir === 'next') track.appendChild(track.firstElementChild);
      else track.prepend(track.lastElementChild);
      const activeVid = track.children[1]?.querySelector('video');
      if (activeVid && activeVid.paused) activeVid.play().catch(() => { });
    } else {
      syncReelTrackDOM();
    }
    reelBusy = false;

    if (simState.reelNext && simState.reelPrev && !pracDone[6]) {
      pracDone[6] = true;
      renderStepDots();
      setFeedback('Infinite Reels active — keep scrolling or click Finish.', true);
    }
  }, 375);
}

let pressedPracticeEl = null;
let lastMousePos = { x: -1, y: -1 };

function isCursorAt(el, pad = 12) {
  if (!el || el.disabled || el.offsetParent === null) return false;
  const r = el.getBoundingClientRect();
  if (r.width === 0 || r.height === 0) return false;
  return simState.vx >= r.left - pad && simState.vx <= r.right + pad && simState.vy >= r.top - pad && simState.vy <= r.bottom + pad;
}

function renderMeterCard(target, val, up, dn) {
  const isVol = target === 'volume';
  const ratio = Math.max(0, Math.min(1, val / 100));
  const capsuleGlow = isVol
    ? `0 12px 32px rgba(0, 0, 0, 0.45), 0 0 ${(12 + ratio * 26).toFixed(0)}px rgba(56, 189, 248, ${(0.10 + ratio * 0.34).toFixed(2)})`
    : `0 12px 32px rgba(0, 0, 0, 0.45), 0 0 ${(14 + ratio * 34).toFixed(0)}px rgba(250, 204, 21, ${(0.12 + ratio * 0.48).toFixed(2)})`;
  const sunTransform = `scale(${(0.86 + ratio * 0.24).toFixed(2)}) rotate(${(ratio * 45).toFixed(0)}deg)`;
  const iconHtml = isVol
    ? `<svg class="cc-vol-svg" id="sim-vol-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor"></polygon>
        <path class="vol-wave" data-wave="1" d="M15.2 8.8a4.6 4.6 0 0 1 0 6.4" style="opacity:${val > 0 ? 1 : 0.16}"></path>
        <path class="vol-wave" data-wave="2" d="M18.4 6a8.6 8.6 0 0 1 0 12" style="opacity:${val >= 45 ? 1 : 0.16}"></path>
        <line data-mute="1" x1="21" y1="9" x2="15" y2="15" style="opacity:${val === 0 ? 1 : 0}"></line>
      </svg>`
    : `<svg class="cc-sun-svg" id="sim-sun-orb" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" style="transform:${sunTransform}" aria-hidden="true">
        <circle cx="12" cy="12" r="4.2" fill="currentColor"></circle>
        <path d="M12 2v2.2M12 19.8V22M4.93 4.93l1.55 1.55M17.52 17.52l1.55 1.55M2 12h2.2M19.8 12H22M6.48 17.52l-1.55 1.55M19.07 4.93l-1.55 1.55"></path>
      </svg>`;

  const stepPill = (id, label, done, isUp) => `
    <div class="cc-step-pill ${done ? 'done' : ''}" id="${id}">
      <svg class="cc-step-arrow ${isUp ? 'is-up' : 'is-down'}" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="${isUp ? 'M12 19V5' : 'M12 5v14'}" />
        <path d="${isUp ? 'm6 11 6-6 6 6' : 'm6 13 6 6 6-6'}" />
      </svg>
      <span class="cc-step-text">${label}</span>
      <span class="cc-step-check" aria-hidden="true">
        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round">
          <polyline points="20 6 9 17 4 12" />
        </svg>
      </span>
    </div>
  `;

  return `
    <div class="cc-meter-pod glass ${isVol ? 'cc-volume' : 'cc-brightness'}" id="${isVol ? 'sim-vol-box' : 'sim-bri-box'}">
      <div class="cc-capsule" id="sim-cc-capsule" style="box-shadow:${capsuleGlow}">
        <div class="cc-capsule-fill" id="sim-meter-fill" style="height:${val}%"></div>
        <div class="cc-capsule-icon ${val >= 22 ? 'is-dark' : ''}" id="sim-meter-icon">${iconHtml}</div>
      </div>
      <div class="cc-info">
        <div class="cc-head">
          <span class="cc-label">${isVol ? 'Volume' : 'Brightness'}</span>
          <span class="cc-sub">${isVol ? 'Fist + thumb tilt' : 'Shaka + thumb tilt'}</span>
        </div>
        <div class="cc-val" id="sim-meter-val">${val}%</div>
        <div class="cc-steps">
          ${stepPill('chip-knob-up', 'Tilt Up', up, true)}
          ${stepPill('chip-knob-dn', 'Tilt Down', dn, false)}
        </div>
      </div>
    </div>
  `;
}

function updateKnobMeterDOM(target) {
  const isVol = target === 'volume';
  const val = isVol ? simState.vol : simState.bri;
  const ratio = Math.max(0, Math.min(1, val / 100));
  const up = isVol ? simState.volUp : simState.briUp;
  const dn = isVol ? simState.volDn : simState.briDn;
  const valEl = $('sim-meter-val'), fillEl = $('sim-meter-fill'), capEl = $('sim-cc-capsule'), iconEl = $('sim-meter-icon');
  if (valEl) valEl.textContent = val + '%';
  if (fillEl) fillEl.style.height = val + '%';
  if (iconEl) iconEl.classList.toggle('is-dark', val >= 22);
  if (capEl) {
    capEl.style.boxShadow = isVol
      ? `0 12px 32px rgba(0, 0, 0, 0.45), 0 0 ${(12 + ratio * 26).toFixed(0)}px rgba(56, 189, 248, ${(0.10 + ratio * 0.34).toFixed(2)})`
      : `0 12px 32px rgba(0, 0, 0, 0.45), 0 0 ${(14 + ratio * 34).toFixed(0)}px rgba(250, 204, 21, ${(0.12 + ratio * 0.48).toFixed(2)})`;
  }
  if (isVol) {
    const svg = $('sim-vol-svg');
    if (svg) {
      const w1 = svg.querySelector('[data-wave="1"]');
      const w2 = svg.querySelector('[data-wave="2"]');
      const mute = svg.querySelector('[data-mute="1"]');
      if (w1) w1.style.opacity = val > 0 ? '1' : '0.16';
      if (w2) w2.style.opacity = val >= 45 ? '1' : '0.16';
      if (mute) mute.style.opacity = val === 0 ? '1' : '0';
    }
  } else {
    const orb = $('sim-sun-orb');
    if (orb) {
      orb.style.transform = `scale(${(0.86 + ratio * 0.24).toFixed(2)}) rotate(${(ratio * 45).toFixed(0)}deg)`;
    }
  }
  const cUp = $('chip-knob-up'), cDn = $('chip-knob-dn');
  if (cUp) cUp.classList.toggle('done', up);
  if (cDn) cDn.classList.toggle('done', dn);
  const idx = isVol ? 4 : 5;
  if (!pracDone[idx]) {
    if (up && !dn) setFeedback(isVol ? 'Great! Now tilt thumb down to lower.' : 'Great! Now tilt thumb down to dim.');
    else if (dn && !up) setFeedback(isVol ? 'Great! Now tilt thumb up to raise.' : 'Great! Now tilt thumb up to brighten.');
  }
}

function updateKnobPoseLive(info, chId) {
  const cUp = $('chip-knob-up'), cDn = $('chip-knob-dn'), cap = $('sim-cc-capsule');
  if (!cUp || !cDn) return;
  const active = info && info.knob && info.knob.target === chId ? info.knob.dir : 0;
  cUp.classList.toggle('is-active', active > 0);
  cDn.classList.toggle('is-active', active < 0);
  if (cap) cap.classList.toggle('is-active', active !== 0);
}

function updateReelPoseLive(info) {
  const cn = $('chip-reel-next'), cp = $('chip-reel-prev'), bar = $('sim-reel-hold');
  const rv = info && info.reel;
  const active = (info.mode === 'reel' || info.mode === 'reelDone') && rv && rv.pose;
  if (cn) cn.classList.toggle('is-active', !!(active && rv.kind === 'next'));
  if (cp) cp.classList.toggle('is-active', !!(active && rv.kind === 'prev'));
  if (bar) {
    const pct = active ? Math.round((info.mode === 'reelDone' ? 1 : rv.progress || 0) * 100) : 0;
    bar.style.width = pct + '%';
  }
}

function checkTouchTargets(allowCheck) {
  if (!allowCheck || CHALLENGES[pracIdx].id !== 'move' || pracDone[0]) return;
  const els = [...document.querySelectorAll('#arena-stage .sim-touch-btn:not(.popped)')];
  for (const el of els) {
    if (isCursorAt(el)) {
      const idx = +el.dataset.targetIdx;
      const t = simState.targets[idx];
      if (!t || t.hit) continue;
      t.hit = true;
      el.classList.add('popped');
      spawnTargetBurst(el);
      const hits = simState.targets.filter((item) => item.hit).length;
      if (hits >= simState.targets.length) {
        completeChallenge(0);
      } else {
        setFeedback(`Move over ${3 - hits} remaining ${3 - hits === 1 ? 'button' : 'buttons'} — no tapping needed.`);
      }
      break;
    }
  }
}

function updatePracticeHovers() {
  const arena = $('arena');
  if (arena) {
    const ar = arena.getBoundingClientRect();
    if (ar.width > 0 && ar.height > 0) {
      arena.style.setProperty('--mx', (simState.vx - ar.left).toFixed(1) + 'px');
      arena.style.setProperty('--my', (simState.vy - ar.top).toFixed(1) + 'px');
    }
  }

  let anyHover = false;
  const candidates = [
    $('prac-skip-btn'),
    $('sim-tap-btn'),
    $('sim-rclick-zone'),
    $('prac-next'),
    $('prac-prev'),
    ...document.querySelectorAll('#arena-stage .sim-touch-btn:not(.popped)'),
  ].filter(Boolean);
  for (const el of candidates) {
    const pad = el.classList.contains('prac-nav-btn') || el === $('prac-skip-btn') ? 16 : 12;
    const h = isCursorAt(el, pad);
    el.classList.toggle('sim-hover', h);
    el.classList.toggle('is-hovered', h);
    if (h) anyHover = true;
  }
  $('v-cursor').classList.toggle('hovering', anyHover);
}

function syncCursorFromEngine() {
  if (!engine || !engine.cursor) return;
  simState.vx = (engine.cursor.x / Math.max(1, screenSize.w)) * window.innerWidth;
  simState.vy = (engine.cursor.y / Math.max(1, screenSize.h)) * window.innerHeight;
  const vc = $('v-cursor');
  vc.style.left = simState.vx.toFixed(1) + 'px';
  vc.style.top = simState.vy.toFixed(1) + 'px';
  window.glassPointer?.(simState.vx, simState.vy, true);
  if (!handCursorActive) {
    handCursorActive = true;
    syncVirtualCursor();
  }
}

function handlePracticeEvent(ev) {
  const vc = $('v-cursor');
  const ch = CHALLENGES[pracIdx];

  if (ev.type === 'move') {
    if (!handCursorActive) {
      handCursorActive = true;
      syncVirtualCursor();
    }
    simState.vx = (ev.x / Math.max(1, screenSize.w)) * window.innerWidth;
    simState.vy = (ev.y / Math.max(1, screenSize.h)) * window.innerHeight;
    vc.style.left = simState.vx.toFixed(1) + 'px';
    vc.style.top = simState.vy.toFixed(1) + 'px';
    window.glassPointer?.(simState.vx, simState.vy, true);
    updatePracticeHovers();
    checkTouchTargets(true);
  } else if (ev.type === 'down') {
    if (!handCursorActive && engine && engine.cursor) syncCursorFromEngine();
    vc.classList.add('down');
    window.glassRipple?.();
    updatePracticeHovers();
    const clickables = [
      $('sim-tap-btn'),
      $('prac-skip-btn'),
      $('prac-next'),
      $('prac-prev'),
      ...document.querySelectorAll('.step-dot'),
    ].filter(Boolean);
    if (pressedPracticeEl) {
      pressedPracticeEl.classList.remove('sim-pressed', 'is-pressed');
    }
    pressedPracticeEl = clickables.find((el) => isCursorAt(el, el.classList.contains('prac-nav-btn') ? 18 : 14)) || null;
    if (pressedPracticeEl) {
      pressedPracticeEl.classList.add('sim-pressed', 'is-pressed');
    } else if (ch.id === 'click' && !pracDone[2]) {
      setFeedback('Pinch detected — move the cursor onto the button first!');
    }
  } else if (ev.type === 'up') {
    vc.classList.remove('down');
    const target = pressedPracticeEl;
    pressedPracticeEl = null;
    if (target) {
      target.classList.remove('sim-pressed', 'is-pressed');
      if (isCursorAt(target, 34)) target.click();
    }
  } else if (ev.type === 'rclick') {
    if (!handCursorActive && engine && engine.cursor) syncCursorFromEngine();
    vc.classList.add('rclick');
    window.glassRipple?.();
    setTimeout(() => vc.classList.remove('rclick'), 220);
    if (ch.id === 'rclick' && isCursorAt($('sim-rclick-zone'), 16)) {
      simState.menuOpen = true;
      completeChallenge(3);
    }
  } else if (ev.type === 'knob') {
    if (ev.target === 'volume' && ch.id === 'volume') {
      simState.vol = Math.min(100, Math.max(0, simState.vol + ev.amount * 4));
      if (ev.amount > 0) simState.volUp = true;
      if (ev.amount < 0) simState.volDn = true;
      updateKnobMeterDOM('volume');
      if (simState.volUp && simState.volDn && !pracDone[4]) completeChallenge(4);
    } else if (ev.target === 'brightness' && ch.id === 'brightness') {
      simState.bri = Math.min(100, Math.max(10, simState.bri + ev.amount * 4));
      if (ev.amount > 0) simState.briUp = true;
      if (ev.amount < 0) simState.briDn = true;
      updateKnobMeterDOM('brightness');
      if (simState.briUp && simState.briDn && !pracDone[5]) completeChallenge(5);
    }
  } else if (ev.type === 'reel') {
    if (ch.id === 'reels') {
      swipeReel(ev.dir === 'next' ? 'next' : 'prev');
    }
  }
}

// Mouse fallback inside Practice: ignore synthetic 0-delta mousemove events so #v-cursor isn't hidden unintentionally
window.addEventListener('mousemove', (e) => {
  if (activeView !== 'practice') return;
  const distMoved = lastMousePos.x < 0 ? 99 : Math.hypot(e.clientX - lastMousePos.x, e.clientY - lastMousePos.y);
  lastMousePos = { x: e.clientX, y: e.clientY };
  if (handCursorActive && distMoved < 4) return;
  if (handCursorActive) {
    handCursorActive = false;
    syncVirtualCursor();
  }
  simState.vx = e.clientX;
  simState.vy = e.clientY;
  window.glassPointer?.(e.clientX, e.clientY, false);
  updatePracticeHovers();
  checkTouchTargets(performance.now() >= moveReadyAt);
});

function finishPractice() {
  markOnboarded();
  clearAutoAdvance();
  setView('live');
  ensureTracker();
}

$('prac-skip-btn').onclick = finishPractice;
$('prac-prev').onclick = () => {
  clearAutoAdvance();
  if (pracIdx > 0) { pracIdx--; renderChallenge(); }
};
$('prac-next').onclick = () => {
  clearAutoAdvance();
  if (pracIdx < CHALLENGES.length - 1) {
    pracIdx++;
    renderChallenge();
  } else {
    finishPractice();
  }
};
$('gestures-back').onclick = () => setView('live');

// ---------- engine wiring ----------
// main.js reports when the OS refuses a volume / brightness change (e.g. external monitors have no software brightness).
bridge.onKnobFailed?.((d) => {
  const what = d && d.target === 'volume' ? 'Volume' : 'Brightness';
  const el = $('last');
  if (el) el.textContent = `${what} gesture detected, but this PC/display does not allow changing it from software.`;
  pushTimeline(`knob-failed: ${d && d.target}`);
});

function getActiveProfileName() {
  if (abState.profile) return abState.profile;
  return isMacPlatform ? 'mac' : 'win';
}

function getProfileOpts(prof) {
  return prof === 'win' ? WIN_TUNING : {};
}

function makeEngine() {
  const prof = getActiveProfileName();
  const profOpts = getProfileOpts(prof);
  engine = new GestureEngine((ev) => {
    if (PERF && ev.type === 'move' && !perfMoved) { perfMoved = true; rPerf('first cursor move'); }
    if (ev.type !== 'move') frameEvents.push(ev);
    if (typeof selfTest !== 'undefined' && selfTest.active && selfTest.phase === 'capture') {
      selfTest.events.push(ev);
    }
    if (activeView === 'practice') {
      handlePracticeEvent(ev);
    } else if (activeView === 'live' || activeView === 'gestures') {
      if (ev.type === 'knob' && ((ev.target === 'volume' && !SETTINGS.soundGesture) || (ev.target === 'brightness' && !SETTINGS.brightnessGesture))) return;
      bridge.send(ev);
    }
  }, screenSize, profOpts);   // webcams on Windows are noisier: thumb gestures use the tolerant profile
  engine.debug = !!(debugOverlay || (typeof selfTest !== 'undefined' && selfTest.active));
  applySettings();
  if (activeView === 'practice') engine.configure({ volumeEnabled: true, brightnessEnabled: true });
  const proof = `profile-proof: isMacPlatform=${isMacPlatform} | platform=${navigator.platform} | WIN_TUNING=${prof === 'win' ? 'YES' : 'NO'} | reelExtend=${engine.o.reelExtend} reelCurl=${engine.o.reelCurl} shapeSmoothMs=${engine.o.shapeSmoothMs} thumbSmoothMs=${engine.o.thumbSmoothMs} volFistEnter=${engine.o.volFistEnter}`;
  pushTimeline(proof);
  console.info('[air-control]', proof, { userAgent: navigator.userAgent, effectiveOpts: { ...engine.o } });
}

bridge.onInit((d) => {
  screenSize = d.screen; nutOk = d.nutOk;
  if (engine) engine.screen = screenSize; else makeEngine();
  if (!nutOk) msg('Could not load the native input module (libnut). Run "npm install" again; gestures are visible but will not move the cursor.', true);
  else if (d.platform === 'darwin' && d.accessibilityOk === false) msg('Allow Air Control in System Settings > Privacy & Security > Accessibility if the cursor does not move.');
});

// ---------- camera + model ----------
const DELEGATE_KEY = isMacPlatform
  ? 'air-control-delegate-v1'
  : WIN_QUALITY_MODE ? 'air-control-delegate-win-quality-v1' : 'air-control-delegate-win-v9'; // v9: bust v1.0.46 quality-mode cache
const GPU_TIMEOUT_MS = isMacPlatform ? 3500 : 6000;
let perfVideoFrame = false, perfLandmark = false, perfMoved = false;
let perfFrameCount = 0, perfDetectSum = 0, perfTotalSum = 0;
let lastDetectTs = 0;
let landmarkerPromise = null;
let activeDelegate = 'GPU';
let makeLandmarkerFn = null;
let gpuWatchCount = 0, gpuWatchSum = 0, gpuSwapStarted = false;
let detectErrors = 0, recovering = false;
let camInfo = '';
let debugOverlay = urlSearch.get('hud') === '1';
const abState = {
  delegate: PERF_DELEGATE || null,                          // 'GPU' | 'CPU' | null
  detect: urlSearch.get('detect') || null,                  // 'raw' | '640' | '480' | null
  enh: urlSearch.get('enh') || null,                        // 'on' | 'off' | null
  cam: urlSearch.get('cam') || null,                        // '640x480' | '960x720' | '1280x720' | null
  mpconf: urlSearch.get('mpconf') || null,                  // '0.5' | 'low' | null
  profile: urlSearch.get('profile') || null,                // 'win' | 'mac' | null
};
const noHandWindow = [];
const hudFrameRing = [];
let hudFrameSeq = 0;
let lastHudSnapshotText = '';
let lastDetectDtMs = 0;
let lastSanityAnomalies = [];
let prevSanityLm = null;
let abBusy = false;
const APP_T0 = performance.now();
const timelineLogs = [];
function pushTimeline(line) {
  const sec = ((performance.now() - APP_T0) / 1000).toFixed(1).padStart(5, ' ');
  timelineLogs.push(`[${sec}s] ${line}`);
  if (timelineLogs.length > 300) timelineLogs.shift();
  const panel = $('log-panel'), stream = $('log-stream');
  if (panel && !panel.hidden && stream) {
    stream.textContent = timelineLogs.join('\n');
    stream.scrollTop = stream.scrollHeight;
  }
}

/** Copy full diagnostic snapshot (HUD + 5s per-frame ring + engine.o + camera/perf JSON) to clipboard. */
async function copyDiagnostics(btnEl = null) {
  try {
    const prof = getActiveProfileName();
    const diag = {
      timestamp: new Date().toISOString(),
      version: APP_VERSION,
      profileProof: {
        isMacPlatform,
        platform: navigator.platform,
        userAgent: navigator.userAgent,
        activeProfile: prof,
        winTuningApplied: prof === 'win',
      },
      abSwitchboard: { ...abState, effectiveDelegate: activeDelegate },
      effectiveEngineOpts: engine ? { ...engine.o } : null,
      ...(window.__air || { note: 'Tracking not started yet' }),
      hudSnapshot: lastHudSnapshotText || null,
      selfTestSummary: typeof formatSelfTestSummary === 'function' ? formatSelfTestSummary() : null,
      last5sFramesEvery3rd: hudFrameRing.slice(),
      timeline: timelineLogs.slice(),
    };
    const json = JSON.stringify(diag, null, 2);
    let copied = false;
    if (bridge.copyText) {
      try { copied = !!(await bridge.copyText(json)); } catch { }
    }
    if (!copied && navigator.clipboard?.writeText) {
      try { await navigator.clipboard.writeText(json); copied = true; } catch { }
    }
    if (!copied) {
      try {
        const ta = document.createElement('textarea');
        ta.value = json;
        ta.style.cssText = 'position:fixed;left:-9999px;top:0';
        document.body.appendChild(ta);
        ta.select();
        copied = document.execCommand('copy');
        ta.remove();
      } catch { }
    }
    if (copied) {
      const el = $('last');
      if (el) { const prev = el.textContent; el.textContent = 'Logs + HUD snapshot copied!'; setTimeout(() => { if (el.textContent === 'Logs + HUD snapshot copied!') el.textContent = prev; }, 3000); }
      if (btnEl) { const orig = btnEl.textContent; btnEl.textContent = 'Copied!'; setTimeout(() => { btnEl.textContent = orig; }, 2000); }
    } else {
      console.log('[air-control diagnostics]', json);
      const el = $('last'); if (el) el.textContent = 'Logs printed to DevTools console (F12).';
    }
  } catch { }
}
$('copy-logs')?.addEventListener('click', () => copyDiagnostics($('copy-logs')));
$('copy-logs-panel')?.addEventListener('click', () => copyDiagnostics($('copy-logs-panel')));
const toggleLogPanel = (force) => {
  const panel = $('log-panel'), stream = $('log-stream');
  if (!panel) return;
  panel.hidden = force !== undefined ? !force : !panel.hidden;
  if (!panel.hidden && stream) { stream.textContent = timelineLogs.join('\n'); stream.scrollTop = stream.scrollHeight; }
};
$('toggle-logs')?.addEventListener('click', () => toggleLogPanel());
$('hide-logs')?.addEventListener('click', () => toggleLogPanel(false));

function syncDebugUiVisibility() {
  const hudEl = $('debug-hud');
  const sanEl = $('sanity-overlay');
  if (hudEl) hudEl.hidden = !debugOverlay;
  if (sanEl) sanEl.hidden = !debugOverlay;
  if (engine) engine.debug = !!(debugOverlay || (typeof selfTest !== 'undefined' && selfTest.active));
  if (!debugOverlay) {
    prevSanityLm = null;
    if ($('last')) $('last').textContent = '';
  }
}

async function rebuildLandmarkerWithAb() {
  if (abBusy || !makeLandmarkerFn) return;
  abBusy = true;
  try {
    const targetDel = abState.delegate || activeDelegate;
    const prev = landmarker;
    const lm = await makeLandmarkerFn(targetDel);
    warmupLandmarker(lm);
    landmarker = lm;
    activeDelegate = targetDel;
    try { prev?.close?.(); } catch { }
    pushTimeline(`ab-switch: delegate=${activeDelegate} mpconf=${abState.mpconf || 'default'}`);
  } catch (e) {
    pushTimeline(`ab-switch-err: ${e.message}`);
  }
  abBusy = false;
}

async function switchCameraResolution(w, h) {
  if (abBusy || !video.srcObject) return;
  abBusy = true;
  try {
    const curTrack = video.srcObject.getVideoTracks()[0];
    const devId = curTrack?.getSettings?.().deviceId;
    const constraints = devId
      ? { deviceId: { exact: devId }, width: { ideal: w }, height: { ideal: h }, frameRate: { ideal: 30 } }
      : { width: { ideal: w }, height: { ideal: h }, frameRate: { ideal: 30 } };
    const s2 = await navigator.mediaDevices.getUserMedia({ video: constraints, audio: false });
    video.srcObject.getTracks().forEach((t) => t.stop());
    video.srcObject = s2;
    await video.play();
    winTrack = s2.getVideoTracks()[0];
    const st = winTrack.getSettings?.() || {};
    camInfo = `${st.width || 0}x${st.height || 0}@${Math.round(st.frameRate || 0)}`;
    if (!isMacPlatform) winCaps = winTrack.getCapabilities?.() || {};
    pushTimeline(`ab-cam: requested ${w}x${h} -> got ${camInfo}`);
  } catch (e) {
    pushTimeline(`ab-cam-err: ${e.message}`);
  }
  abBusy = false;
}

function applyAbProfileLive() {
  if (!engine) return;
  const prof = getActiveProfileName();
  const base = { ...DEFAULTS, ...getProfileOpts(prof) };
  Object.assign(engine.o, base);
  applySettings();
  pushTimeline(`ab-profile: ${prof} (WIN_TUNING=${prof === 'win' ? 'YES' : 'NO'})`);
}

window.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'd') {
    e.preventDefault();
    debugOverlay = !debugOverlay;
    syncDebugUiVisibility();
  } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 't') {
    e.preventDefault();
    if (typeof toggleSelfTest === 'function') toggleSelfTest();
  } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'c') {
    e.preventDefault();
    copyDiagnostics();
  } else if (debugOverlay && !e.ctrlKey && !e.metaKey && !e.altKey) {
    if (e.key === '1') {
      abState.delegate = (abState.delegate || activeDelegate) === 'GPU' ? 'CPU' : 'GPU';
      rebuildLandmarkerWithAb();
    } else if (e.key === '2') {
      const order = ['raw', '640', '480'];
      const cur = abState.detect || 'raw';
      abState.detect = order[(order.indexOf(cur) + 1) % order.length];
      pushTimeline(`ab-detect: ${abState.detect}`);
    } else if (e.key === '3') {
      const cur = abState.enh || (winEnhancer?.active ? 'on' : 'off');
      abState.enh = cur === 'on' ? 'off' : 'on';
      pushTimeline(`ab-enh: ${abState.enh}`);
    } else if (e.key === '4') {
      const order = ['640x480', '960x720', '1280x720'];
      const cur = abState.cam || '640x480';
      const next = order[(order.indexOf(cur) + 1) % order.length];
      abState.cam = next;
      const [w, h] = next.split('x').map(Number);
      switchCameraResolution(w, h);
    } else if (e.key === '5') {
      abState.mpconf = abState.mpconf === '0.5' ? 'low' : '0.5';
      rebuildLandmarkerWithAb();
    } else if (e.key === '6') {
      const cur = getActiveProfileName();
      abState.profile = cur === 'win' ? 'mac' : 'win';
      applyAbProfileLive();
    }
  }
});

// Detect software-rendered WebGL2 (e.g. SwiftShader / Microsoft Basic Render) so MediaPipe doesn't run "GPU" on CPU.
function probeGL() {
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2');
    if (!gl) return { ok: false, renderer: 'no-webgl2' };
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : 'unknown';
    try { gl.getExtension('WEBGL_lose_context')?.loseContext(); } catch { }
    return { ok: !/swiftshader|software|llvmpipe|basic render|microsoft basic/i.test(renderer), renderer };
  } catch { return { ok: false, renderer: 'error' }; }
}

function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((_, rej) => setTimeout(() => rej(new Error(`Delegate timeout (${ms}ms)`)), ms)),
  ]);
}

function warmupLandmarker(lmInstance) {
  try {
    const c = document.createElement('canvas');
    c.width = 64; c.height = 64;
    const t0 = PERF ? performance.now() : 0;
    const ts = Math.max(1, Math.floor(performance.now()));
    lmInstance.detectForVideo(c, ts);
    lastDetectTs = Math.max(lastDetectTs, ts);
    if (PERF) rPerf('model warmup done', `dt=${Math.round(performance.now() - t0)}ms`);
  } catch { }
}

function ensureLandmarker() {
  if (landmarkerPromise) return landmarkerPromise;
  landmarkerPromise = (async () => {
    const tW0 = PERF ? performance.now() : 0;
    const vision = await import('/node_modules/@mediapipe/tasks-vision/vision_bundle.mjs');
    const fileset = await vision.FilesetResolver.forVisionTasks('/node_modules/@mediapipe/tasks-vision/wasm');
    if (PERF) rPerf('wasm fileset resolved', `dt=${Math.round(performance.now() - tW0)}ms`);
    const getMpConf = () => {
      if (abState.mpconf === '0.5') return { det: 0.5, pres: 0.5, track: 0.5 };
      if (abState.mpconf === 'low') return { det: 0.30, pres: 0.22, track: 0.22 };
      return isMacPlatform
        ? { det: 0.6, pres: 0.6, track: 0.6 }
        : (WIN_QUALITY_MODE && !WIN_LOW_CONF)
          ? { det: 0.5, pres: 0.5, track: 0.5 }
          : { det: 0.30, pres: 0.22, track: 0.22 };
    };
    makeLandmarkerFn = (delegate) => {
      const mpConf = getMpConf();
      return vision.HandLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: '/models/hand_landmarker.task', delegate },
        runningMode: 'VIDEO', numHands: 1,
        minHandDetectionConfidence: mpConf.det, minHandPresenceConfidence: mpConf.pres, minTrackingConfidence: mpConf.track,
      });
    };

    const glOk = isMacPlatform ? true : probeGL().ok;
    let cachedDelegate = null;
    try { cachedDelegate = localStorage.getItem(DELEGATE_KEY); } catch { }
    let chosen = PERF_DELEGATE || (!glOk || cachedDelegate === 'CPU' ? 'CPU' : 'GPU');
    const tM0 = PERF ? performance.now() : 0;
    if (chosen === 'GPU') {
      const gpuP = makeLandmarkerFn('GPU');
      try {
        landmarker = await withTimeout(gpuP, GPU_TIMEOUT_MS);
        try { localStorage.setItem(DELEGATE_KEY, 'GPU'); } catch { }
      } catch {
        gpuP.then((lm) => { try { lm.close(); } catch { } }, () => { });
        chosen = 'CPU';
        landmarker = await makeLandmarkerFn('CPU');
        if (!PERF_DELEGATE) try { localStorage.setItem(DELEGATE_KEY, 'CPU'); } catch { }
      }
    } else {
      landmarker = await makeLandmarkerFn('CPU');
    }
    activeDelegate = chosen;
    if (PERF) rPerf('model created', `delegate=${chosen}, dt=${Math.round(performance.now() - tM0)}ms`);
    warmupLandmarker(landmarker);
    window.DrawingUtils = vision.DrawingUtils; window.HandLandmarkerClass = vision.HandLandmarker;
    return landmarker;
  })();
  return landmarkerPromise;
}

async function maybeSwitchSlowGpuToCpu(avgMs) {
  if (WIN_QUALITY_MODE || gpuSwapStarted || !makeLandmarkerFn || PERF_DELEGATE) return;
  gpuSwapStarted = true;
  try {
    const prev = landmarker;
    const cpuLm = await makeLandmarkerFn('CPU');
    warmupLandmarker(cpuLm);
    landmarker = cpuLm;
    activeDelegate = 'CPU';
    try { localStorage.setItem(DELEGATE_KEY, 'CPU'); } catch { }
    try { prev?.close?.(); } catch { }
    if (PERF) rPerf('switched slow GPU -> CPU', `gpuAvg=${avgMs.toFixed(1)}ms`);
  } catch { }
}

async function recoverLandmarker() {
  if (recovering || !makeLandmarkerFn) return;
  recovering = true;
  try {
    const prev = landmarker;
    const lm = await makeLandmarkerFn('CPU');
    warmupLandmarker(lm);
    landmarker = lm;
    activeDelegate = 'CPU';
    try { localStorage.setItem(DELEGATE_KEY, 'CPU'); } catch { }
    try { prev?.close?.(); } catch { }
    detectErrors = 0;
  } catch { }
  recovering = false;
}

// Kick off MediaPipe import/WASM/model init immediately while UI + camera spin up
ensureLandmarker().catch(() => { });

let trackerPromise = null;
function ensureTracker() {
  if (trackerPromise) return trackerPromise;
  trackerPromise = (async () => {
    if (!engine) makeEngine();
    msg('Starting camera and model…');
    const camTask = (async () => {
      const tC0 = PERF ? performance.now() : 0;
      let stream;
      if (isMacPlatform) {
        // Same 4:3 framing as before, but captured at 960x720 instead of 640x480 so the live preview is sharp on Retina
        // screens (the card is shown ~850 device-px wide). Hand tracking is unaffected: MediaPipe rescales internally.
        const macConstraints = [
          { width: { ideal: 960 }, height: { ideal: 720 }, frameRate: { ideal: 60 } },
          { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 60 } },   // previous behaviour
          true,
        ];
        let lastMacErr;
        for (const v of macConstraints) {
          try { stream = await navigator.mediaDevices.getUserMedia({ video: v, audio: false }); break; }
          catch (e) { lastMacErr = e; }
        }
        if (!stream) throw lastMacErr;
        try {
          const st = stream.getVideoTracks()[0].getSettings?.() || {};
          camInfo = `${st.width || 0}x${st.height || 0}@${Math.round(st.frameRate || 0)}`;
          pushTimeline(`cam-init (mac): ${stream.getVideoTracks()[0].label || 'unknown'} | ${camInfo}`);
        } catch { }
      } else {
        // Quality mode mirrors macOS: request highest resolution first with NO min frame rate cap.
        const abCamParts = abState.cam ? abState.cam.split('x').map(Number) : null;
        const winConstraints = (abCamParts && abCamParts.length === 2 && abCamParts[0] > 0)
          ? [{ width: { ideal: abCamParts[0] }, height: { ideal: abCamParts[1] }, frameRate: { ideal: 30 } }, true]
          : WIN_QUALITY_MODE
            ? [
              { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
              { width: { ideal: 960 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
              { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } },
              true,
            ]
            : [
              // Normal camera: plain 640x480 @ 30 fps (asking for 60 pushes many webcams into heavy modes).
              { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30, max: 30 } },
              { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } },
              { width: { ideal: 640 }, height: { ideal: 480 } },
            ];
        let lastCamErr;
        for (const v of winConstraints) {
          try { stream = await navigator.mediaDevices.getUserMedia({ video: v, audio: false }); break; }
          catch (e) { lastCamErr = e; }
        }
        if (!stream) throw lastCamErr;
        // Avoid IR / depth / virtual cameras if a real RGB webcam is available (labels unlock after first open).
        try {
          const BAD_CAM = /\b(ir|infrared|depth)\b|virtual|\bobs\b|snap camera|manycam|droidcam|epoccam|iriun|nvidia broadcast|xsplit|streamlabs|\bcamo\b|\bndi\b|screen/i;
          const curTrack = stream.getVideoTracks()[0];
          if (curTrack && BAD_CAM.test(curTrack.label || '')) {
            const devs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
            const rgb = devs.find((d) => d.label && !BAD_CAM.test(d.label));
            if (rgb) {
              const rgbConstraints = WIN_QUALITY_MODE
                ? [
                  { deviceId: { exact: rgb.deviceId }, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
                  { deviceId: { exact: rgb.deviceId }, width: { ideal: 960 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
                  { deviceId: { exact: rgb.deviceId }, width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } },
                  { deviceId: { exact: rgb.deviceId } },
                ]
                : [
                  { deviceId: { exact: rgb.deviceId }, width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } },
                ];
              let s2 = null;
              for (const v of rgbConstraints) {
                try { s2 = await navigator.mediaDevices.getUserMedia({ video: v, audio: false }); break; }
                catch { }
              }
              if (s2) {
                stream.getTracks().forEach((t) => t.stop());
                stream = s2;
              }
            }
          }
        } catch { }
      }
      video.srcObject = stream;
      await video.play();
      // Windows webcams keep the LAST exposure / white-balance state they were given: the driver owns it, not the app.
      // The old code forced manual exposure with a short shutter at every start (and never undid it), which leaves many
      // cameras near-black because they do not raise gain in manual mode, and it can stay that way across restarts.
      // So always start from the camera's own AUTO exposure. Anything stronger only happens later, and only if the
      // measured camera frame rate proves auto exposure is the thing slowing it down (see tuneWinCamera).
      if (!isMacPlatform) {
        try {
          winTrack = stream.getVideoTracks()[0];
          const st = winTrack.getSettings?.() || {};
          camInfo = `${st.width || 0}x${st.height || 0}@${Math.round(st.frameRate || 0)}`;
          winCaps = winTrack.getCapabilities?.() || {};
          winCam.settledAt = performance.now();
          if (winCaps.exposureMode?.includes('continuous')) await tryWinConstraint({ exposureMode: 'continuous' });
          if (winCaps.whiteBalanceMode?.includes('continuous')) await tryWinConstraint({ whiteBalanceMode: 'continuous' });
          await restoreBrightnessBase();               // undo a brightness boost a previous run left in the driver
          // If an earlier run left brightness pinned at max (e.g. +64, adding a washed-out grey pedestal), reset to midpoint (0).
          if (winCaps.brightness) {
            const bc = winCaps.brightness;
            const curBri = winTrack.getSettings?.().brightness;
            const midBri = Math.round(((bc.min ?? -64) + (bc.max ?? 64)) / 2);
            if (typeof curBri === 'number' && curBri >= (bc.max ?? 64) - 2 && midBri < curBri) {
              await tryWinConstraint({ brightness: midBri });
            }
          }
          winCam.mode = 'auto';
          startCamFpsCounter();
          pushTimeline(`cam-init: ${winTrack.label || 'unknown'} | ${camInfo} | Q=${WIN_QUALITY_MODE ? 'on' : 'off'} | conf=${WIN_QUALITY_MODE && !WIN_LOW_CONF ? '0.5' : '0.3/0.22'} | GL=${probeGL().renderer} | enhOk=${!!winEnhancer?.ok}`);
        } catch { /* Driver doesn't expose these controls: nothing to reset */ }
      }
      if (PERF) rPerf('camera stream started', `dt=${Math.round(performance.now() - tC0)}ms`);
    })();
    const modelTask = ensureLandmarker();

    try { await camTask; } catch (e) { return msg('Camera unavailable: ' + e.message, true); }
    try { await modelTask; } catch (e) {
      return msg('Hand model failed to load: ' + e.message + '. Run "npm run model" to download models/hand_landmarker.task.', true);
    }
    msg('Warming up hand tracking…');
    bridge.setTrackingActive?.(true);
    loop();
  })();
  return trackerPromise;
}

// ---------- master tracking switch (Stop / Start tracking) ----------
function syncTrackingUI() {
  const b = $('track-corner');
  if (!b) return;
  b.classList.toggle('stopped', trackingPaused);
  b.setAttribute('aria-pressed', trackingPaused ? 'true' : 'false');
  const t = $('track-label'); if (t) t.textContent = trackingPaused ? 'Start tracking' : 'Stop tracking';
}
function setTrackingPaused(pause) {
  pause = !!pause;
  if (pause === trackingPaused) return;
  trackingPaused = pause;
  if (pause) {
    try { bridge.send({ type: 'up' }); } catch { }            // release any held mouse button
    try { bridge.setTrackingActive?.(false); } catch { }
    try { video.srcObject?.getTracks().forEach((t) => t.stop()); video.srcObject = null; } catch { }   // camera off
    winTrack = null; winCaps = null;
    handCursorActive = false; syncVirtualCursor();
    try { ctx.clearRect(0, 0, canvas.width, canvas.height); pipCtx.clearRect(0, 0, pipCanvas.width, pipCanvas.height); } catch { }
    try { video.style.filter = ''; winEnhancer?.reset(); if (winPreview) winPreview.hidden = true; } catch { }
    msg('Tracking stopped. Camera is off and the mouse is no longer controlled.');
  } else {
    lastVideoTime = -1; frameSkipCtr = 0;
    trackerPromise = null;       // re-open the camera; the model stays loaded
    ensureTracker();
  }
  syncTrackingUI();
}
$('track-corner')?.addEventListener('click', () => setTrackingPaused(!trackingPaused));
window.air?.onToggleTracking?.(() => setTrackingPaused(!trackingPaused));   // global hotkey Ctrl+Alt+X
syncTrackingUI();

async function start() {
  let onboarded = PERF_LIVE;
  if (!onboarded) onboarded = await isOnboarded();
  setView(onboarded ? 'live' : 'onboarding');

  if (!onboarded) {
    startHandAnimationLoop();
  } else {
    startHandAnimationLoop();
    ensureTracker();
  }
}

const MODE_LABEL = { 'no hand': 'No hand', point: 'Moving', pinch: 'Aiming', hold: 'Left Down', drag: 'Dragging', rhold: 'Right Click', scroll: 'Scrolling', reel: 'Reels', reelDone: 'Reel Done', clutch: 'Paused (Fist)', knob: 'Knob', volume: 'Volume', brightness: 'Brightness' };
const MODE_COLOR = { pinch: '#ffd60a', hold: '#ff453a', drag: '#ff453a', rhold: '#0a84ff', scroll: '#0a84ff', knob: '#0a84ff', volume: '#0a84ff', brightness: '#ffd60a', reel: '#0a84ff', reelDone: '#30d158', clutch: '#9ca3af', point: '#30d158', 'no hand': '#6b7280' };
let lastVideoTime = -1, lastThumbLog = 0, lastReelLog = 0;

let firstResultReady = false;
let realFrameSeq = 0;
let lastLoopAt = 0;
let loopStarted = false;

const detectCanvas = document.createElement('canvas');
const detectCtx = detectCanvas.getContext('2d', { willReadFrequently: true, alpha: false });
const lumaCanvas = document.createElement('canvas');
lumaCanvas.width = 16; lumaCanvas.height = 12;
const lumaCtx = lumaCanvas.getContext('2d', { willReadFrequently: true, alpha: false });
const lumaSamples = new Uint8Array(16 * 12);
let winTrack = null, winCaps = null;
const winEnhancer = (!isMacPlatform && !WIN_QUALITY_MODE && winPreview) ? new WinLowLightEnhancer(winPreview) : null;
const winCam = {
  rawLuma: 128, p5: 10, p95: 200,
  scale: 1.0, black: 0, appliedScale: 1.0, appliedBlack: 0, liftActive: false,
  lut: null, mode: 'auto', expTarget: null, lowAutoSecs: 0,
  tunedAt: 0, settledAt: 0, tunerBusy: false, tunedFinal: false,
  tried720: false, switched720: false, lumaSeq: 0,
  camFps: 0, trial720: '', triedUvcUnlock: false, uvcUnlockWorked: false, lowLightFallback: false, darkRawSecs: 0, tried320: false, trial320: '', manualAt: 0, baseCamFps: 0, verified: false, giveUp: false, briSteps: 0, gainEma: null, darkSecs: 0, expStepped: false, flatSecs: 0,
  cpuCapW: 960, detectInput: '',
  // Stage-1 diagnostic: each decision tuneWinCamera() makes is appended here (capped at 30 entries).
  tuneLog: [],
};
// True camera delivery rate, counted from the video element itself, so it is not confused with a slow model.
let camFrameCount = 0, camCounterOn = false;
function startCamFpsCounter() {
  if (camCounterOn || !video.requestVideoFrameCallback) return;
  camCounterOn = true;
  const cb = () => { camFrameCount++; video.requestVideoFrameCallback(cb); };
  video.requestVideoFrameCallback(cb);
}
const winStats = { t0: performance.now(), frames: 0, detSum: 0, lowSecs: 0, shownHint: false };

function snapCap(cap, v) {
  const min = cap.min ?? 0, max = cap.max ?? 10000, step = cap.step || 1;
  const c = Math.min(max, Math.max(min, v));
  return Math.round((c - min) / step) * step + min;
}

async function tryWinConstraint(obj) {
  if (!winTrack) return false;
  try {
    await winTrack.applyConstraints({ advanced: [obj] });
    return true;
  } catch {
    return false;
  }
}

// Software brightening for a dark webcam picture (display + what the hand model sees). Continuous instead of three
// fixed jumps: shadows are lifted with a gentle curve first, then a smoothed gain brings the average to a target.
const LIFT_TARGET = 115;
const liftCurve = (i) => 255 * Math.pow(i / 255, 0.8);
function updateWinLift(mean) {
  const lifted = Math.max(liftCurve(Math.max(mean, 4)), 1);
  const want = mean >= 150 ? 1 : Math.min(5, Math.max(1, LIFT_TARGET / lifted));
  winCam.gainEma = winCam.gainEma == null ? want : winCam.gainEma * 0.75 + want * 0.25;   // smoothed: no pumping
  const g = Math.round(winCam.gainEma * 4) / 4;                                           // quantised: LUT rebuilt only on real change
  const enable = g > 1.1;
  const filter = enable ? `brightness(${g.toFixed(2)}) contrast(1.08)` : '';
  if (video.style.filter !== filter) video.style.filter = filter;
  if (enable !== winCam.liftActive || Math.abs(winCam.scale - g) > 0.2) {
    winCam.liftActive = enable;
    winCam.scale = g;
    winCam.appliedScale = g;
    if (enable) {
      const lut = winCam.lut || (winCam.lut = new Uint8Array(256));
      for (let i = 0; i < 256; i++) lut[i] = Math.min(255, Math.round(liftCurve(i) * g));
    } else {
      winCam.lut = null;
    }
  }
}

function measureWinLuma() {
  if (!video.videoWidth || !video.videoHeight) return;
  lumaCtx.drawImage(video, 0, 0, 16, 12);
  const d = lumaCtx.getImageData(0, 0, 16, 12).data;
  const n = lumaSamples.length;
  let sum = 0;
  for (let i = 0, j = 0; j < n; i += 4, j++) {
    const y = Math.round(d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114);
    lumaSamples[j] = y;
    sum += y;
  }
  lumaSamples.sort();
  winCam.rawLuma = Math.round(sum / n);
  winCam.p5 = lumaSamples[Math.floor(n * 0.05)];
  winCam.p95 = lumaSamples[Math.floor(n * 0.95)];
  // In WIN_QUALITY_MODE, luma runs purely for diagnostics and must not drive CSS filter or CPU LUT changes.
  if (!WIN_QUALITY_MODE && lowLightOn()) updateWinLift(winCam.rawLuma);
}

// The camera driver (not this app) remembers brightness / contrast / exposure between runs, so anything we change must be undone.
const BRI_KEY = 'air-control-cam-bri-v1';
const CON_KEY = 'air-control-cam-con-v1';
function rememberBrightnessBase(v) {
  try { if (!localStorage.getItem(BRI_KEY)) localStorage.setItem(BRI_KEY, JSON.stringify({ id: winTrack?.getSettings?.().deviceId || '', base: v })); } catch { }
}
function rememberContrastBase(v) {
  try { if (!localStorage.getItem(CON_KEY)) localStorage.setItem(CON_KEY, JSON.stringify({ id: winTrack?.getSettings?.().deviceId || '', base: v })); } catch { }
}
async function restoreBrightnessBase() {
  try {
    const raw = localStorage.getItem(BRI_KEY);
    if (raw) {
      const { id, base } = JSON.parse(raw);
      localStorage.removeItem(BRI_KEY);
      if (winCaps?.brightness && typeof base === 'number' && (!id || id === winTrack?.getSettings?.().deviceId)) await tryWinConstraint({ brightness: base });
    }
  } catch { }
  try {
    const rawC = localStorage.getItem(CON_KEY);
    if (rawC) {
      const { id, base } = JSON.parse(rawC);
      localStorage.removeItem(CON_KEY);
      if (winCaps?.contrast && typeof base === 'number' && (!id || id === winTrack?.getSettings?.().deviceId)) await tryWinConstraint({ contrast: base });
    }
  } catch { }
}
async function revertWinToAuto(giveUp) {
  await tryWinConstraint({ exposureMode: 'continuous' });
  await restoreBrightnessBase();
  winCam.mode = 'auto'; winCam.expTarget = null; winCam.briSteps = 0; winCam.verified = false; winCam.expStepped = false; winCam.flatSecs = 0; winCam.gainEma = 1.0; winCam.giveUp = giveUp;
}
// leaving the app must not leave the camera dark for other apps (Zoom, Teams, ...)
window.addEventListener('pagehide', () => { try { if (winTrack && winCam.mode === 'manual') { winTrack.applyConstraints({ advanced: [{ exposureMode: 'continuous' }] }); } } catch { } });

async function tuneWinCamera(fps, now) {
  if (WIN_QUALITY_MODE) return;
  if (!lowLightOn()) return;  // low-light OFF (default): leave the camera alone, no tuning
  if (!winTrack || !winCaps || winCam.tunerBusy) return;
  if (now - winCam.settledAt < 1500 || now - winCam.tunedAt < 2200) return;
  const camFps = winCam.camFps;
  if (!(camFps > 0)) return;                                     // camera rate unknown: change nothing
  const canManual = !!(winCaps.exposureMode?.includes('manual') && winCaps.exposureTime);
  const camSizeInfo = () => { const st = winTrack.getSettings?.() || {}; camInfo = `${st.width || 0}x${st.height || 0}@${Math.round(st.frameRate || 0)}`; };
  const busy = async (fn) => { winCam.tunerBusy = true; try { await fn(); } catch { } finally { winCam.tunedAt = performance.now(); winCam.tunerBusy = false; } };
  /** Append a tuner decision to the diagnostic log (capped at 30 entries). */
  const tlog = (action, detail = {}) => {
    const entry = { t: Math.round(now), action, camFps, fps, ...detail };
    winCam.tuneLog.push(entry);
    if (winCam.tuneLog.length > 30) winCam.tuneLog.splice(0, winCam.tuneLog.length - 30);
    pushTimeline(`tune: ${action} ${JSON.stringify(detail)}`);
  };

  if (winCam.mode === 'auto') {
    // Judge the 720p trial from the previous round.
    if (winCam.trial720 === 'pending') {
      winCam.trial720 = 'done';
      if (camFps >= 24) { winCam.lowAutoSecs = 0; tlog('720p-ok'); return; }       // 720p fixed the frame rate: keep it
      tlog('720p-failed-revert');
      await busy(async () => {
        try { await winTrack.applyConstraints({ width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30, min: 15, max: 30 } }); } catch { }
        winCam.switched720 = false; camSizeInfo();
      });
      return;
    }
    // Judge the 320x240 trial from the previous round.
    if (winCam.trial320 === 'pending') {
      winCam.trial320 = 'done';
      if (camFps >= 18) { winCam.lowAutoSecs = 0; tlog('320p-ok', { camFps }); return; }
      tlog('320p-failed-revert', { camFps });
      await busy(async () => {
        try { await winTrack.applyConstraints({ width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30, min: 15, max: 30 } }); } catch { }
        camSizeInfo();
      });
      return;
    }
    // In very dim rooms (rawLuma < 22), probe/apply DirectShow IAMVideoProcAmp Gain & BacklightCompensation
    // while keeping AutoExposurePriority=0 (30fps) — never drop back to 7fps.
    if (!winCam.lowLightFallback && winCam.rawLuma > 0 && winCam.rawLuma < 22 && bridge.winUnlockCamFps) {
      if (++winCam.darkRawSecs >= 3) {
        winCam.darkRawSecs = 0;
        winCam.lowLightFallback = true;
        await busy(async () => {
          const res = await bridge.winUnlockCamFps({ priority: 0 });
          tlog('uvc-amp-boost-prio0', { rawLuma: winCam.rawLuma, ...(res || {}) });
        });
        return;
      }
    } else {
      winCam.darkRawSecs = 0;
    }
    if (camFps >= 24 || winCam.giveUp) { winCam.lowAutoSecs = 0; return; }   // camera delivers in auto: leave exposure alone
    if (++winCam.lowAutoSecs < 3) return;                                      // wait for 3 slow seconds, not a blip
    winCam.lowAutoSecs = 0;

    // Step 0: Disable UVC AutoExposurePriority (Low-Light Compensation) via DirectShow IAMCameraControl.
    // This keeps Auto Exposure + Auto Analog Gain active (bright picture) while locking FPS near 30!
    if (!winCam.triedUvcUnlock && bridge.winUnlockCamFps) {
      winCam.triedUvcUnlock = true;
      let uvcWorked = false;
      await busy(async () => {
        const res = await bridge.winUnlockCamFps();
        tlog('uvc-unlock', res || {});
        // If DirectShow reported at least one camera success (hrSet=0), mark uvc as working.
        // After the next tick, if camFps jumps ≥20, we skip manual shutter forever (giveUp stays false).
        // If not, the normal fallback chain (720p, 320p, manual) runs as before.
        const detail = res?.detail ?? '';
        uvcWorked = /,set=0/.test(detail) || /,exp=0/.test(detail);
      });
      // Give the driver 2 extra seconds to ramp up before judging. Meanwhile mark that unlock ran.
      if (uvcWorked) {
        winCam.uvcUnlockWorked = true;
        winCam.settledAt = performance.now(); // reset the settle timer so tuner waits before checking fps again
      }
      return;
    }
    // UVC unlock already ran and succeeded — if camera is still slow it's not from AutoExposurePriority.
    // In that case skip the step-by-step fallback chain: manual shutter on this camera only crushes the image.
    if (winCam.uvcUnlockWorked) {
      tlog('uvc-worked-but-still-slow', { camFps });
      winCam.giveUp = true; // don't keep trying; stay on auto, let the WebGL enhancer handle visibility
      return;
    }

    // Step 1: some laptop cameras only deliver 30 fps at 720p (MJPEG) and 7-15 fps at 480p (YUY2).
    if (!winCam.tried720 && winCaps.width?.max >= 1280) {
      winCam.tried720 = true; winCam.trial720 = 'pending';
      tlog('try-720p');
      await busy(async () => {
        await winTrack.applyConstraints({ width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } });
        winCam.switched720 = true; camSizeInfo();
      });
      return;
    }

    // Step 1b: try 320x240@30 (MediaPipe only needs 224x224; lower resolution can unlock higher USB/UVC FPS).
    if (!winCam.tried320) {
      winCam.tried320 = true; winCam.trial320 = 'pending';
      tlog('try-320p');
      await busy(async () => {
        await winTrack.applyConstraints({ width: { ideal: 320 }, height: { ideal: 240 }, frameRate: { ideal: 30 } });
        camSizeInfo();
      });
      return;
    }

    // Step 2: auto exposure is stretching the shutter past the frame time, which halves the frame rate in dim light.
    // Cap the shutter just under one frame (29 ms at 30 fps). Brightness is then recovered below, not by a longer shutter.
    if (!canManual) {
      tlog('no-manual-support', { canManual, expModes: winCaps.exposureMode, hasExpTime: !!winCaps.exposureTime });
      return;
    }
    winCam.baseCamFps = camFps;
    winCam.expStepped = false;
    winCam.flatSecs = 0;
    tlog('try-manual-shutter', { baseCamFps: camFps, canManual, expCaps: winCaps.exposureTime, capKeys: Object.keys(winCaps) });
    await busy(async () => {
      await tryWinConstraint({ exposureMode: 'manual' });
      const exp = snapCap(winCaps.exposureTime, 312);
      await tryWinConstraint({ exposureTime: exp });
      // If camera exposes ISO / gain, raise it immediately so manual shutter doesn't crush shadows
      if (winCaps.iso) {
        const isoTarget = snapCap(winCaps.iso, winCaps.iso.max ?? 1600);
        const isoOk = await tryWinConstraint({ iso: isoTarget });
        tlog('try-iso', { isoTarget, isoOk });
      }
      const after = winTrack.getSettings?.() || {};
      if (after.exposureMode === 'manual') {
        winCam.mode = 'manual'; winCam.expTarget = after.exposureTime ?? exp;
        winCam.manualAt = performance.now(); winCam.verified = false;
        tlog('manual-active', { expTarget: winCam.expTarget, rawLuma: winCam.rawLuma, p5: winCam.p5, p95: winCam.p95 });
        // Note: do NOT set brightness=max here. On UVC cameras like this one, `brightness` is a
        // post-processing offset (adds a grey pedestal) rather than analog gain — it desaturates
        // the image and confuses subsequent runs. If brightness is needed, the incremental
        // bri-step loop below raises it only when rawLuma actually stays below 95.
        tlog('bri-caps', { hasBri: !!(winCaps.brightness), briMin: winCaps.brightness?.min, briMax: winCaps.brightness?.max, hasIso: !!winCaps.iso, hasExpComp: !!winCaps.exposureCompensation });
      } else {
        tlog('manual-rejected-by-driver', { afterMode: after.exposureMode });
      }
    });
    return;
  }

  // ---- manual shutter is active ----
  // Did locking the shutter actually buy frame rate AND keep a usable image?
  const rawSpan = winCam.p95 - winCam.p5;
  if (!winCam.verified && now - winCam.manualAt > 2500) {
    if (rawSpan < 18) {
      const maxExp = winCaps.exposureTime?.max ?? 0;
      const curExp = winCam.expTarget ?? 312;
      if (!winCam.expStepped && maxExp > curExp * 1.15) {
        const nextExp = snapCap(winCaps.exposureTime, Math.min(maxExp, 781.25, curExp * 2));
        winCam.expStepped = true;
        await busy(async () => {
          await tryWinConstraint({ exposureTime: nextExp });
          const after = winTrack.getSettings?.() || {};
          winCam.expTarget = after.exposureTime ?? nextExp;
          winCam.manualAt = performance.now();
          tlog('step-up-exposure', { curExp, nextExp: winCam.expTarget, rawSpan, rawLuma: winCam.rawLuma });
        });
        return;
      }
      winCam.verified = true;
      tlog('giveup-flat-image', { rawSpan, p5: winCam.p5, p95: winCam.p95, expTarget: winCam.expTarget });
      await busy(() => revertWinToAuto(true));
      return;
    }
    winCam.verified = true;
    if (camFps < winCam.baseCamFps + 4) {
      tlog('giveup', { baseCamFps: winCam.baseCamFps, camFps });
      await busy(() => revertWinToAuto(true));
      return;
    }
    tlog('manual-verified-fps-gained', { baseCamFps: winCam.baseCamFps, camFps, rawSpan });
  }
  // If image collapses to flat noise even after verification, revert to auto so camera stays usable.
  if (winCam.verified && rawSpan < 14) {
    if (++winCam.flatSecs >= 2) {
      tlog('revert-flat-image', { rawSpan, p5: winCam.p5, p95: winCam.p95 });
      await busy(() => revertWinToAuto(false));
      return;
    }
  } else {
    winCam.flatSecs = 0;
  }
  // Room got brighter: a shutter locked for a dim room would now over-expose. Auto exposure is fast again, so go back to it.
  if (winCam.verified && winCam.rawLuma > 185) {
    tlog('revert-bright-room', { rawLuma: winCam.rawLuma });
    await busy(() => revertWinToAuto(false));
    return;
  }
  // The short shutter made the picture dark: win brightness back with the camera's own brightness control
  // (no frame-rate cost) immediately without waiting 3.5s; the WebGL2 enhancer covers whatever is left.
  if (winCaps.brightness && winCam.rawLuma < 95 && winCam.briSteps < 6) {
    const c = winCaps.brightness, cur = winTrack.getSettings?.().brightness ?? (((c.min ?? 0) + (c.max ?? 255)) / 2);
    const step = c.step || 1, span = (c.max ?? 255) - (c.min ?? 0);
    if (cur < (c.max ?? 255) - step) {
      rememberBrightnessBase(cur);
      await busy(async () => {
        if (await tryWinConstraint({ brightness: snapCap(c, Math.min(c.max ?? 255, cur + span * 0.12)) })) {
          winCam.briSteps++;
          tlog('bri-step', { briSteps: winCam.briSteps, rawLuma: winCam.rawLuma });
        } else {
          winCam.briSteps = 99;                                                 // control not adjustable: stop trying
          tlog('bri-not-adjustable');
        }
      });
    }
  }
}

// Called when the user flips the low-light toggle (corner button / settings) while the app is running.
function applyLowLightChange() {
  if (isMacPlatform) return;
  const now = performance.now();
  if (lowLightOn()) {
    // Fresh start for the auto-tuner (UVC priority unlock, 720p/320p trials, enhancer).
    Object.assign(winCam, {
      giveUp: false, triedUvcUnlock: false, uvcUnlockWorked: false, lowLightFallback: false,
      tried720: false, tried320: false, trial720: '', trial320: '', lowAutoSecs: 0, darkRawSecs: 0,
      darkSecs: 0, briSteps: 0, gainEma: null, lumaSeq: 0, tunedAt: 0, settledAt: now,
    });
    return;
  }
  // OFF: undo everything so the plain 30 fps camera path is used again.
  try { video.style.filter = ''; } catch { }
  try { winEnhancer?.reset(); } catch { }
  if (winPreview) winPreview.hidden = true;
  winCam.liftActive = false; winCam.lut = null; winCam.scale = 1; winCam.appliedScale = 1; winCam.gainEma = null;
  winCam.darkSecs = 0; winCam.lowAutoSecs = 0;
  (async () => {
    try {
      if (winTrack) {
        if (winCam.mode === 'manual') await revertWinToAuto(false);
        const st = winTrack.getSettings?.() || {};
        if (st.width !== 640 || (st.frameRate && st.frameRate > 31)) {
          await winTrack.applyConstraints({ width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30, max: 30 } });
        }
        camInfo = `${winTrack.getSettings?.().width || 0}x${winTrack.getSettings?.().height || 0}@${Math.round(winTrack.getSettings?.().frameRate || 0)}`;
      }
    } catch { }
  })();
}

function getDetectInput() {
  if (abState.detect || abState.enh) {
    const vw = video.videoWidth, vh = video.videoHeight;
    if (!vw || !vh) return video;
    let src = video;
    if (abState.enh === 'on' && winEnhancer?.ok) {
      const enh = winEnhancer.process(video, winCam.p5, winCam.p95, winCam.rawLuma);
      if (enh) { src = enh; if (winPreview) winPreview.hidden = false; }
    } else if (abState.enh === 'off' && winEnhancer?.active) {
      winEnhancer.reset();
      if (winPreview && !winPreview.hidden) winPreview.hidden = true;
    }
    const targetW = abState.detect === '640' ? 640 : abState.detect === '480' ? 480 : 0;
    if (targetW && vw > targetW) {
      const w = targetW, h = Math.max(1, Math.round(w * (vh / vw)));
      if (detectCanvas.width !== w || detectCanvas.height !== h) { detectCanvas.width = w; detectCanvas.height = h; }
      detectCtx.drawImage(src, 0, 0, w, h);
      winCam.detectInput = `${w}x${h}`;
      return activeDelegate === 'CPU' ? detectCtx.getImageData(0, 0, w, h) : detectCanvas;
    }
    winCam.detectInput = `${vw}x${vh}`;
    if (activeDelegate === 'CPU' && src !== video) {
      if (detectCanvas.width !== vw || detectCanvas.height !== vh) { detectCanvas.width = vw; detectCanvas.height = vh; }
      detectCtx.drawImage(src, 0, 0, vw, vh);
      return detectCtx.getImageData(0, 0, vw, vh);
    }
    return src;
  }
  if (isMacPlatform) {
    // GPU delegate: hand the video element straight to MediaPipe (zero copy). The CPU fallback would have to read back
    // every pixel of the now larger frame, so shrink it first.
    if (activeDelegate === 'CPU' && video.videoWidth > 640) {
      const w = 480, h = Math.max(1, Math.round(w * (video.videoHeight / video.videoWidth)));
      if (detectCanvas.width !== w || detectCanvas.height !== h) { detectCanvas.width = w; detectCanvas.height = h; }
      detectCtx.drawImage(video, 0, 0, w, h);
      return detectCtx.getImageData(0, 0, w, h);
    }
    return video;
  }
  const vw = video.videoWidth, vh = video.videoHeight;
  if (!vw || !vh) return video;

  if (WIN_QUALITY_MODE || !SETTINGS.lowLight) {
    // Quality mode (or Good Camera toggle): zero WebGL enhancer, zero CPU LUT, zero CSS filter, zero-copy <video> on GPU at full camera resolution.
    if (video.style.filter) video.style.filter = '';
    if (winPreview && !winPreview.hidden) winPreview.hidden = true;
    if (activeDelegate === 'CPU' && vw > winCam.cpuCapW) {
      const w = winCam.cpuCapW, h = Math.max(1, Math.round(w * (vh / vw)));
      if (detectCanvas.width !== w || detectCanvas.height !== h) { detectCanvas.width = w; detectCanvas.height = h; }
      detectCtx.drawImage(video, 0, 0, w, h);
      winCam.detectInput = `${w}x${h}`;
      return detectCtx.getImageData(0, 0, w, h);
    }
    winCam.detectInput = `${vw}x${vh}`;
    return video;
  }

  // Prefer the zero-readback WebGL2 computational low-light pipeline whenever the image is dim OR low-contrast
  // (e.g. compressed pedestal L65/67/69 in manual-shutter mode).
  const needEnhance = winCam.p95 < 150 || winCam.rawLuma < 115 || (winCam.p95 - winCam.p5) < 45;
  if (needEnhance && winEnhancer?.ok) {
    const enh = winEnhancer.process(video, winCam.p5, winCam.p95, winCam.rawLuma);
    if (enh) {
      if (winPreview && winPreview.hidden) winPreview.hidden = false;
      if (video.style.filter) video.style.filter = '';
      if (activeDelegate === 'CPU') {
        const w = Math.min(enh.width, 384), h = Math.max(1, Math.round(w * (enh.height / enh.width)));
        if (detectCanvas.width !== w || detectCanvas.height !== h) { detectCanvas.width = w; detectCanvas.height = h; }
        detectCtx.drawImage(enh, 0, 0, w, h);
        winCam.detectInput = `${w}x${h}`;
        return detectCtx.getImageData(0, 0, w, h);
      }
      winCam.detectInput = `${enh.width}x${enh.height}`;
      return enh;
    }
  } else if (winEnhancer?.active) {
    winEnhancer.reset();
    if (winPreview && !winPreview.hidden) winPreview.hidden = true;
  }

  // Fallback CPU LUT path if WebGL2 enhancer is unavailable or disabled
  const needLift = winCam.liftActive && winCam.lut;
  if (activeDelegate === 'CPU' || needLift) {
    const maxW = activeDelegate === 'CPU' ? 384 : 480;
    const w = Math.min(vw, maxW), h = Math.max(1, Math.round(w * (vh / vw)));
    if (detectCanvas.width !== w || detectCanvas.height !== h) { detectCanvas.width = w; detectCanvas.height = h; }
    detectCtx.drawImage(video, 0, 0, w, h);
    const img = detectCtx.getImageData(0, 0, w, h);
    if (needLift) {
      const d = img.data, lut = winCam.lut;
      for (let i = 0; i < d.length; i += 4) {
        d[i] = lut[d[i]];
        d[i + 1] = lut[d[i + 1]];
        d[i + 2] = lut[d[i + 2]];
      }
    }
    winCam.detectInput = `${w}x${h}`;
    if (activeDelegate === 'CPU') return img;
    detectCtx.putImageData(img, 0, 0);
    return detectCanvas;
  }
  if (vw > 640) {
    const w = 640, h = Math.max(1, Math.round(w * (vh / vw)));
    if (detectCanvas.width !== w || detectCanvas.height !== h) { detectCanvas.width = w; detectCanvas.height = h; }
    detectCtx.drawImage(video, 0, 0, w, h);
    winCam.detectInput = `${w}x${h}`;
    return detectCanvas;
  }
  winCam.detectInput = `${vw}x${vh}`;
  return video;
}

function updateWinStats(detectDt, now) {
  winStats.frames++;
  winStats.detSum += detectDt;
  if (now - winStats.t0 < 1000) return;
  const dtSec = (now - winStats.t0) / 1000;
  const fps = Math.round(winStats.frames / dtSec);
  const avg = winStats.frames ? winStats.detSum / winStats.frames : 0;
  winCam.camFps = Math.round(camFrameCount / dtSec); camFrameCount = 0;
  // Build a compact but complete diagnostic snapshot. Stringify winCaps/winSettings safely
  // so they survive being read from the console or copied to clipboard.
  const _caps = winCaps ? Object.fromEntries(Object.entries(winCaps).map(([k, v]) => [k, v])) : null;
  const _settings = winTrack?.getSettings?.() ?? null;
  window.__air = {
    version: APP_VERSION, winQualityMode: WIN_QUALITY_MODE,
    fps, camFps: winCam.camFps, detectAvgMs: +avg.toFixed(1), delegate: activeDelegate, cam: camInfo,
    detectInput: winCam.detectInput, lowFpsMode, briSteps: winCam.briSteps,
    expMode: winCam.mode, expTarget: winCam.expTarget, rawLuma: winCam.rawLuma,
    p5: winCam.p5, p95: winCam.p95, scale: +winCam.scale.toFixed(2),
    enhActive: !!winEnhancer?.active,
    enhMs: winEnhancer?.active ? +winEnhancer.lastMs.toFixed(2) : 0,
    enhBlack: winEnhancer?.active ? Math.round(winEnhancer.blackEma * 255) : 0,
    enhSpan: winEnhancer?.active ? Math.round(winEnhancer.spanEma * 255) : 0,
    // Stage-1 diagnostic fields — not shown in the small overlay but available via Copy Logs / Ctrl+Shift+C
    giveUp: winCam.giveUp,
    camLabel: winTrack?.label ?? null,
    glRenderer: probeGL().renderer,
    winCaps: _caps,
    winSettings: _settings,
    tuneLog: winCam.tuneLog.slice(),
  };

  tuneWinCamera(fps, now);

  // Detect WebGL context loss on MediaPipe's GPU delegate: when GPU inference suddenly reports <2ms
  // (should be ~12ms) after at least 5 frames of normal operation, the context was silently dropped.
  // Fall back to CPU landmarker and log it so the timeline shows what happened.
  if (!isMacPlatform && activeDelegate === 'GPU' && !gpuSwapStarted && avg < 2 && winStats.frames >= 1 && winStats.detSum > 0) {
    pushTimeline('gpu-ctx-lost: detectAvg=' + avg.toFixed(1) + 'ms — recovering landmarker on CPU');
    recoverLandmarker();
  }

  // Quality mode: NEVER switch GPU -> CPU on slow timing; only CPU step-down from 960 -> 640 if avg > 60ms.
  if (WIN_QUALITY_MODE) {
    if (activeDelegate === 'CPU' && winStats.frames >= 5 && avg > 60 && winCam.cpuCapW > 640) {
      winCam.cpuCapW = 640;
      pushTimeline(`cpu-scale-step-down: 960->640 (detectAvg=${avg.toFixed(1)}ms)`);
    }
  } else if (activeDelegate === 'GPU' && !gpuSwapStarted && winStats.frames >= 5 && fps < 18 && avg > 42) {
    maybeSwitchSlowGpuToCpu(avg);
  }
  // Adaptive governor: keeps the UI responsive on any laptop (iGPU, old CPU, hybrid GPU).
  if (avg >= 27 && frameSkip < 2) { frameSkip = 2; pushTimeline(`governor: detect ${avg.toFixed(0)}ms -> track every 2nd frame`); }
  else if (avg > 0 && avg <= 17 && frameSkip > 1) { frameSkip = 1; pushTimeline('governor: back to every frame'); }
  if (!perfLite && winStats.frames > 5 && (avg >= 16 || (fps > 0 && fps < 24))) {
    perfLite = true;
    document.documentElement.classList.add('perf-lite');
    pushTimeline(`governor: light UI on (detect ${avg.toFixed(0)}ms, ${fps}fps)`);
  }
  const lowFpsThr = WIN_QUALITY_MODE ? 10 : 18;
  winStats.lowSecs = (fps > 0 && fps < lowFpsThr) ? winStats.lowSecs + 1 : 0;
  if (winStats.lowSecs >= 2 && !lowFpsMode) {
    lowFpsMode = true;
    applySettings();
  } else if (fps >= lowFpsThr && lowFpsMode) {
    lowFpsMode = false;
    applySettings();
  }
  const camActual = video.videoWidth ? `${video.videoWidth}x${video.videoHeight}@${winCam.camFps}` : camInfo;
  const expStr = winCam.mode === 'manual' ? `manual(${winCam.expTarget})` : 'auto';
  const enhState = winEnhancer?.active ? 'on' : 'off';
  const diagSummary = `v${APP_VERSION} · Q:${WIN_QUALITY_MODE ? 'on' : 'off'} · cam:${camActual} · ${activeDelegate} · in:${winCam.detectInput || '-'} · ${avg.toFixed(0)}ms · exp:${expStr} · enh:${enhState}`;
  const enhStr = winEnhancer?.active ? `enh B${Math.round(winEnhancer.blackEma * 255)}/S${Math.round(winEnhancer.spanEma * 255)}` : `lift x${winCam.scale.toFixed(2)}`;
  pushTimeline(`${fps}fps (cam ${winCam.camFps}) | Q=${WIN_QUALITY_MODE ? 'on' : 'off'} | ${activeDelegate} ${avg.toFixed(0)}ms | in=${winCam.detectInput || '-'} | ${expStr} | enh=${enhState} | ${enhStr} | L${winCam.p5}/${winCam.rawLuma}/${winCam.p95}`);
  if ($('win-diag')) $('win-diag').textContent = diagSummary;

  if (winCam.p95 >= 70 || winEnhancer?.active) winCam.darkSecs = 0;
  if (debugOverlay && activeView === 'live' && $('last')) {
    $('last').textContent = `${diagSummary} · L${winCam.p5}/${winCam.rawLuma}/${winCam.p95}`;
  } else if (!WIN_QUALITY_MODE && winCam.p95 < 70 && (!winEnhancer?.active || (winCam.p95 - winCam.p5) < 2) && ++winCam.darkSecs >= 4 && activeView === 'live' && $('last')) {
    $('last').textContent = 'Camera image is very dark. Turn on a light or face a window.';
  } else if (winStats.lowSecs >= 4 && activeView === 'live' && $('last')) {
    winStats.shownHint = true;
    $('last').textContent = avg < 35
      ? `Low webcam FPS (${fps} fps) · Ctrl+Shift+D`
      : `${fps} fps (${activeDelegate} ${avg.toFixed(0)}ms) · Ctrl+Shift+D`;
  } else if (winStats.shownHint && fps >= lowFpsThr && activeView === 'live' && $('last')) {
    winStats.shownHint = false;
    $('last').textContent = '';
  }
  winStats.frames = 0; winStats.detSum = 0; winStats.t0 = now;
}

function processFrame() {
  if (trackingPaused) return;
  lastLoopAt = performance.now();
  if (video.readyState >= 2 && video.currentTime !== lastVideoTime) {
    lastVideoTime = video.currentTime;
    if (frameSkip > 1 && (++frameSkipCtr % frameSkip) !== 0) return;   // governor: leave the main thread some air
    const now = Math.max(lastDetectTs + 1, performance.now());
    lastDetectTs = now;
    if (PERF && !perfVideoFrame) { perfVideoFrame = true; rPerf('first video frame', `${video.videoWidth}x${video.videoHeight}`); }
    if (!isMacPlatform && lowLightOn()) {   // luma sampling only matters for the low-light pipeline
      const freq = (now - winCam.tunedAt < 1500 || winCam.lumaSeq < 10) ? 3 : 8;
      if ((winCam.lumaSeq++ % freq) === 0) measureWinLuma();
    }
    const needTiming = !isMacPlatform || PERF || debugOverlay || (activeDelegate === 'GPU' && !gpuSwapStarted && realFrameSeq < 10);
    const tD0 = needTiming ? performance.now() : 0;
    let res;
    try {
      res = landmarker.detectForVideo(getDetectInput(), now);
      detectErrors = 0;
    } catch {
      if (++detectErrors === 3) recoverLandmarker();
      return;
    }
    const tD1 = needTiming ? performance.now() : 0;
    const detectDt = needTiming ? (tD1 - tD0) : 0;
    if (debugOverlay) lastDetectDtMs = detectDt;

    if (!WIN_QUALITY_MODE && activeDelegate === 'GPU' && !gpuSwapStarted) {
      if (realFrameSeq >= 2 && realFrameSeq < 10) {
        gpuWatchCount++;
        gpuWatchSum += detectDt;
        const avg = gpuWatchSum / gpuWatchCount;
        if ((gpuWatchCount >= 3 && avg > 55) || (gpuWatchCount >= 8 && avg > 36)) {
          maybeSwitchSlowGpuToCpu(avg);
        }
      }
      realFrameSeq++;
    }

    const lm = res.landmarks && res.landmarks[0] && res.landmarks[0].length === 21 ? res.landmarks[0] : null;
    if (!firstResultReady) {
      firstResultReady = true;
      if (nutOk) msg('Ready. Open palm steers cursor, fist pauses, pinch clicks, V/Rock scrolls, thumb poses adjust volume & brightness.');
      scheduleIdlePreload();
    }
    if (PERF && !perfLandmark) { perfLandmark = true; rPerf('first landmark result', `detectDt=${Math.round(tD1 - tD0)}ms, hand=${!!lm}`); }
    const aspect = video.videoWidth / video.videoHeight;
    frameEvents = [];
    const info = engine.update(lm, now, aspect);
    const rv = frameEvents.find((e) => e.type === 'reel');
    if (rv) { lastReelText = (rv.dir === 'next' ? 'Next' : 'Prev') + ' · ' + new Date().toLocaleTimeString(); $('last').textContent = 'Reel: ' + lastReelText; }
    if (info.thumbDbg && (info.thumbDbg.fist || info.thumbDbg.shaka) && now - lastThumbLog > 500) {
      lastThumbLog = now;
      const td = info.thumbDbg;
      pushTimeline(`thumb: mode=${info.mode} ext=${td.ext} straight=${td.straight} tilt=${td.tilt} len=${td.len} fist=${+td.fist} shaka=${+td.shaka} armed=${+td.armed} volOk=${+td.volOk} briOk=${+td.briOk}`);
    }
    // Log reel diagnostic every 500ms when a hand is present and the pose is "close" (ri or rm > 1.0).
    // This helps diagnose why reels aren't firing on Windows without cluttering the timeline constantly.
    if (!isMacPlatform && info.reelDbg && now - lastReelLog > 500) {
      const rd = info.reelDbg;
      if (rd.ri > 1.0 || rd.rm > 1.0 || rd.rp > 1.0 || rd.kind) {
        lastReelLog = now;
        pushTimeline(`reel: mode=${info.mode} ri=${rd.ri} rm=${rd.rm} rr=${rd.rr} rp=${rd.rp} next=${+rd.nextOk} prev=${+rd.prevOk} kind=${rd.kind || '-'}`);
      }
    }
    const kt = frameEvents.find((e) => e.type === 'knobTarget');
    if (kt) $('last').textContent = 'Active: ' + kt.target;
    draw(lm, info);
    if (selfTest.active) stepSelfTest(lm, info, now);
    if (!isMacPlatform) updateWinStats(detectDt, performance.now());
    if (PERF) {
      const tEnd = performance.now();
      perfFrameCount++;
      perfDetectSum += (tD1 - tD0);
      perfTotalSum += (tEnd - tD0);
      if (perfFrameCount === 30) {
        rPerf('steady-state 30 frames', `avgDetect=${(perfDetectSum / 30).toFixed(2)}ms, avgFrame=${(perfTotalSum / 30).toFixed(2)}ms`);
      }
    }
  }
}

function loop() {
  if (loopStarted) return;
  loopStarted = true;
  processFrame();
  const scheduleNext = video.requestVideoFrameCallback
    ? (cb) => video.requestVideoFrameCallback(cb)
    : (cb) => requestAnimationFrame(cb);
  const onFrame = () => {
    processFrame();
    scheduleNext(onFrame);
  };
  scheduleNext(onFrame);
  // Windows: rVFC throttles when Air Control is behind other windows or occluded.
  // One guarded watchdog polls processFrame() only if >40 ms passed since last tick (never duplicates rVFC).
  if (!isMacPlatform) {
    setInterval(() => { if (performance.now() - lastLoopAt > 40) processFrame(); }, 33);
  }
}

const FINGER_TIPS = [4, 8, 12, 16, 20];
const ACTIVE_TIP_MODES = new Set(['pinch', 'hold', 'drag', 'rhold', 'scroll', 'knob', 'volume', 'brightness', 'reel', 'reelDone']);
const HAND_BONES = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [0, 17], [17, 18], [18, 19], [19, 20],
];

function drawLandmarksOn(targetCanvas, targetCtx, lm, color, info, drawVideoBg = false) {
  const vw = video.videoWidth, vh = video.videoHeight;
  if (!vw || !vh) return;
  // The overlay is drawn at the camera's resolution (capped), and every stroke / dot is scaled relative to a 640 px wide
  // picture, so the skeleton looks identical whether the camera runs at 640x480, 960x720 or 1280x720.
  const cap = drawVideoBg ? 640 : 1280;
  const sc = Math.min(1, cap / vw);
  const cw = Math.round(vw * sc), ch = Math.round(vh * sc);
  const k = cw / 640;
  if (targetCanvas.width !== cw || targetCanvas.height !== ch) { targetCanvas.width = cw; targetCanvas.height = ch; }
  targetCtx.clearRect(0, 0, cw, ch);
  if (drawVideoBg) {
    const src = (!isMacPlatform && winEnhancer?.active) ? winEnhancer.canvas : video;
    targetCtx.drawImage(src, 0, 0, cw, ch);
  }
  if (!lm) return;

  // Batched skeleton connectors (1 stroke instead of 21 separate Canvas calls)
  const conns = window.HandLandmarkerClass?.HAND_CONNECTIONS || HAND_BONES;
  targetCtx.beginPath();
  for (let i = 0; i < conns.length; i++) {
    const c = conns[i];
    const a = lm[c.start ?? c[0]], b = lm[c.end ?? c[1]];
    if (!a || !b) continue;
    targetCtx.moveTo(a.x * cw, a.y * ch);
    targetCtx.lineTo(b.x * cw, b.y * ch);
  }
  targetCtx.strokeStyle = 'rgba(255,255,255,0.45)';
  targetCtx.lineWidth = 1.8 * k;
  targetCtx.stroke();

  // Batched joint dots (1 fill instead of 21)
  const jr = 2 * k;
  targetCtx.beginPath();
  for (let i = 0; i < lm.length; i++) {
    const px = lm[i].x * cw, py = lm[i].y * ch;
    targetCtx.moveTo(px + jr, py);
    targetCtx.arc(px, py, jr, 0, 7);
  }
  targetCtx.fillStyle = color;
  targetCtx.fill();

  const anchor = info.anchorPt || lm[12];
  targetCtx.beginPath();
  targetCtx.arc(anchor.x * cw, anchor.y * ch, 8 * k, 0, 7);
  targetCtx.strokeStyle = color;
  targetCtx.lineWidth = 2.5 * k;
  targetCtx.stroke();

  targetCtx.fillStyle = ACTIVE_TIP_MODES.has(info.mode) ? color : 'rgba(255,255,255,0.72)';
  const tr = 4.5 * k;
  targetCtx.beginPath();
  for (let i = 0; i < FINGER_TIPS.length; i++) {
    const p = lm[FINGER_TIPS[i]];
    const px = p.x * cw, py = p.y * ch;
    targetCtx.moveTo(px + tr, py);
    targetCtx.arc(px, py, tr, 0, 7);
  }
  targetCtx.fill();
}

function updateClutchDemo(info) {
  const pill = $('pause-pill');
  if (!pill) return;
  const textEl = $('pause-state-text');
  const fistChip = $('chip-pause-fist');
  const openChip = $('chip-pause-open');
  const vc = $('v-cursor');

  if (info.mode === 'clutch') {
    simState.clutchPaused = true;
    simState.clutchSeenPause = true;
    pill.classList.add('is-paused');
    vc.classList.add('paused');
    if (textEl) textEl.textContent = 'Paused — Move Hand Freely';
    if (fistChip) { fistChip.classList.add('done'); fistChip.textContent = 'Fist to Pause ✓'; }
    if (!pracDone[1]) setFeedback('Cursor paused! Move your fist around, then open your palm to resume.');
  } else if (info.mode !== 'no hand') {
    vc.classList.remove('paused');
    if (simState.clutchPaused) {
      simState.clutchPaused = false;
      simState.clutchSeenResume = true;
      pill.classList.remove('is-paused');
      if (textEl) textEl.textContent = 'Cursor Active';
      if (openChip) { openChip.classList.add('done'); openChip.textContent = 'Palm to Resume ✓'; }
      if (simState.clutchSeenPause && !pracDone[1]) completeChallenge(1);
    }
  }
}

let lastReeling = null, lastProgWidth = '', lastModeLabel = '', lastModeColor = '', lastPipMode = '', lastPipColor = '';

function draw(lm, info) {
  if (document.hidden) return;
  const color = MODE_COLOR[info.mode] || '#30d158';
  const pb = $('prog-bar'), rv = info.reel;
  const reeling = info.mode === 'reel' || info.mode === 'reelDone';
  if (reeling !== lastReeling) {
    lastReeling = reeling;
    pb.parentElement.style.display = reeling ? 'block' : 'none';
  }
  const progW = reeling && rv ? Math.round((info.mode === 'reelDone' ? 1 : rv.progress) * 100) + '%' : '0';
  if (progW !== lastProgWidth) {
    lastProgWidth = progW;
    pb.style.width = progW;
  }

  let label = MODE_LABEL[info.mode] || info.mode;
  const rn = rv && rv.kind === 'prev' ? 'Previous' : 'Next';
  if (info.mode === 'reel' && rv) label = rn + '…';
  else if (info.mode === 'reelDone') label = rn + ' · Relax pose';
  if ((info.mode === 'volume' || info.mode === 'brightness' || info.mode === 'knob') && info.knob && info.knob.target) {
    label = (info.knob.target === 'volume' ? 'Volume' : 'Brightness') + (info.knob.dir > 0 ? ' Up' : info.knob.dir < 0 ? ' Down' : ' Ready');
  }

  if (activeView === 'practice') {
    drawLandmarksOn(pipCanvas, pipCtx, lm, color, info, true);
    if (label !== lastPipMode) { lastPipMode = label; $('pip-mode').textContent = label; }
    if (color !== lastPipColor) { lastPipColor = color; $('pip-mode').style.color = color; }
    const chId = CHALLENGES[pracIdx].id;
    if (chId === 'clutch') updateClutchDemo(info);
    else if (chId === 'volume' || chId === 'brightness') updateKnobPoseLive(info, chId);
    else if (chId === 'reels') updateReelPoseLive(info);
  } else if (activeView === 'live') {
    drawLandmarksOn(canvas, ctx, lm, color, info, false);
    if (debugOverlay) {
      drawSanityOverlay(lm, info);
      updateDebugHud(lm, info);
    }
    if (label !== lastModeLabel) { lastModeLabel = label; $('mode').textContent = label; }
    if (color !== lastModeColor) {
      lastModeColor = color;
      $('mode-dot').style.background = color;
      $('hud')?.style.setProperty('--mode-color', color);
    }
  }
}

start();

// ---------- Live Debug HUD, Landmark Sanity Check & Self-Test (Ctrl+Shift+D / Ctrl+Shift+T / Ctrl+Shift+C) ----------
const escHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const chkHtml = (label, ok, val, thr) =>
  `<span class="${ok ? 'ok' : 'bad'}">${ok ? '✓' : '✗'} ${escHtml(label)}(${val}${thr !== undefined ? '/' + thr : ''})</span>`;

function checkLandmarkSanity(lm, dbg) {
  const anomalies = [];
  const badIndices = new Set();
  if (!lm) { prevSanityLm = null; return { anomalies, badIndices }; }
  const hs = dbg?.hs || Math.max(Math.hypot(lm[0].x - lm[9].x, lm[0].y - lm[9].y), 1e-4);
  const asp = dbg?.aspect || (video.videoWidth && video.videoHeight ? video.videoWidth / video.videoHeight : 4 / 3);
  const d2 = (a, b) => Math.hypot((a.x - b.x) * asp, a.y - b.y);
  const palm = {
    x: lm[0].x * 0.2 + lm[5].x * 0.2 + lm[9].x * 0.25 + lm[13].x * 0.2 + lm[17].x * 0.15,
    y: lm[0].y * 0.2 + lm[5].y * 0.2 + lm[9].y * 0.25 + lm[13].y * 0.2 + lm[17].y * 0.15,
  };
  if (d2(lm[4], palm) < 0.25 * hs || d2(lm[4], lm[0]) < 0.35 * hs) {
    anomalies.push('THUMB_IN_PALM(4)');
    badIndices.add(4);
  }
  const tips = [[8, dbg?.ri], [12, dbg?.rm], [16, dbg?.rr], [20, dbg?.rp]];
  for (const [idx, ratio] of tips) {
    if (ratio && ratio > 1.3 && d2(lm[idx], palm) < 0.5 * hs) {
      anomalies.push(`TIP_IN_PALM(${idx})`);
      badIndices.add(idx);
    }
  }
  if (prevSanityLm) {
    let maxJump = 0, jumpIdx = -1;
    for (let i = 0; i < 21; i++) {
      const j = Math.hypot(lm[i].x - prevSanityLm[i].x, lm[i].y - prevSanityLm[i].y);
      if (j > 0.1) { badIndices.add(i); if (j > maxJump) { maxJump = j; jumpIdx = i; } }
    }
    if (jumpIdx >= 0) anomalies.push(`JUMP>0.1(#${jumpIdx}:${maxJump.toFixed(2)})`);
  }
  let minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < 21; i++) {
    const z = lm[i].z || 0;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  if (maxZ - minZ > 0.6) anomalies.push(`Z_RANGE_LARGE(${(maxZ - minZ).toFixed(2)})`);
  prevSanityLm = lm.map((p) => ({ x: p.x, y: p.y, z: p.z || 0 }));
  return { anomalies, badIndices };
}

function drawSanityOverlay(lm, info) {
  const sanCanvas = $('sanity-overlay');
  if (!sanCanvas) return;
  sanCanvas.hidden = !debugOverlay;
  if (!debugOverlay) return;
  const vw = video.videoWidth, vh = video.videoHeight;
  if (!vw || !vh) return;
  const sc = Math.min(1, 1280 / vw);
  const cw = Math.round(vw * sc), ch = Math.round(vh * sc);
  if (sanCanvas.width !== cw || sanCanvas.height !== ch) { sanCanvas.width = cw; sanCanvas.height = ch; }
  const sctx = sanCanvas.getContext('2d');
  sctx.clearRect(0, 0, cw, ch);
  const { anomalies, badIndices } = checkLandmarkSanity(lm, info?.dbg);
  lastSanityAnomalies = anomalies;
  if (!lm) return;

  const k = cw / 640;
  sctx.font = `bold ${Math.round(11 * k)}px ui-monospace, monospace`;
  sctx.textAlign = 'center';
  sctx.textBaseline = 'middle';
  for (let i = 0; i < 21; i++) {
    const px = lm[i].x * cw, py = lm[i].y * ch;
    const isBad = badIndices.has(i);
    sctx.beginPath();
    sctx.arc(px, py, (isBad ? 8 : 5) * k, 0, 7);
    sctx.fillStyle = isBad ? 'rgba(239,68,68,0.85)' : 'rgba(17,24,39,0.75)';
    sctx.fill();
    // Un-mirror text horizontally because #sanity-overlay has transform: scaleX(-1)
    sctx.save();
    sctx.translate(px, py);
    sctx.scale(-1, 1);
    sctx.fillStyle = isBad ? '#fff' : '#fde047';
    sctx.fillText(String(i), 0, 0);
    sctx.restore();
  }
}

function computeBlockedBy(d) {
  if (!d) return { v: 'no hand', rock: 'no hand', vol: 'no hand', shaka: 'no hand' };
  const pinStr = d.pinched ? `pinched=true(kind=${d.kind})` : null;
  const tpStr = d.thumbPose ? `thumbPose=true(${d.tpTarget})` : null;

  const vFail = [];
  if (pinStr) vFail.push(pinStr);
  if (tpStr) vFail.push(tpStr);
  if (d.reel) {
    if (!d.reel.vRi) vFail.push(`ri=${d.ri.toFixed(2)}<=${d.reel.extN}`);
    if (!d.reel.vRm) vFail.push(`rm=${d.rm.toFixed(2)}<=${d.reel.extN}`);
    if (!d.reel.vRr) vFail.push(`rr=${d.rr.toFixed(2)}>=${d.reel.curlN}`);
    if (!d.reel.vRp) vFail.push(`rp=${d.rp.toFixed(2)}>=${d.reel.curlN}`);
    if (!d.reel.vThumbOk) vFail.push(`min(dI,dM)=${d.reel.vThumbMin.toFixed(2)}<=${d.reel.thN}`);
  }

  const rFail = [];
  if (pinStr) rFail.push(pinStr);
  if (tpStr) rFail.push(tpStr);
  if (d.reel) {
    if (!d.reel.rRi) rFail.push(`ri=${d.ri.toFixed(2)}<=${d.reel.extP}`);
    if (!d.reel.rRp) rFail.push(`rp=${d.rp.toFixed(2)}<=${d.reel.extP}`);
    if (!d.reel.rRm) rFail.push(`rm=${d.rm.toFixed(2)}>=${d.reel.curlP}`);
    if (!d.reel.rRr) rFail.push(`rr=${d.rr.toFixed(2)}>=${d.reel.curlP}`);
    if (!d.reel.rThumbOk) rFail.push(`min(dI,dP)=${d.reel.rThumbMin.toFixed(2)}<=${d.reel.thP}`);
  }

  const volFail = [];
  if (pinStr) volFail.push(pinStr);
  if (d.thumb) {
    const t = d.thumb;
    if (t.shakaShape) volFail.push('shakaShape=true');
    if (!t.fistShape) volFail.push(`fistShape=false(r=${d.ri.toFixed(2)},${d.rm.toFixed(2)},${d.rr.toFixed(2)},${d.rp.toFixed(2)} vs ${t.vfThr})`);
    if (!d.volArmed) volFail.push('volArmed=false');
    if (!t.volExtOk) volFail.push(`ext=${t.thumbExt.toFixed(2)}<=${t.volExtThr}`);
    if (!t.volStOk) volFail.push(`straight=${t.thumbStraight.toFixed(2)}<=${t.volStThr}`);
    if (!t.volLenOk) volFail.push(`len=${t.tlenR.toFixed(2)}<=${t.volLenThr}`);
    if (!t.volTiltOk) volFail.push(`tilt=${t.tilt.toFixed(2)}(raw=${t.rawTilt.toFixed(2)}) vs ${t.volTiltThr}`);
  }

  const shFail = [];
  if (pinStr) shFail.push(pinStr);
  if (d.thumb) {
    const t = d.thumb;
    if (!t.shRiOk) shFail.push(`ri=${d.ri.toFixed(2)}>=${t.sCurl}`);
    if (!t.shRmOk) shFail.push(`rm=${d.rm.toFixed(2)}>=${t.sCurl}`);
    if (!t.shRrOk) shFail.push(`rr=${d.rr.toFixed(2)}>=${t.sCurl}`);
    if (!t.shRpOk) shFail.push(`rp=${d.rp.toFixed(2)}<=${t.sExt}`);
    if (!t.shExtOk) shFail.push(`ext=${t.thumbExt.toFixed(2)}<=${t.shExtThr}`);
    if (!t.shStOk) shFail.push(`straight=${t.thumbStraight.toFixed(2)}<=${t.shStThr}`);
    if (!t.shLenOk) shFail.push(`len=${t.tlenR.toFixed(2)}<=0.22`);
    if (!t.shTiltOk) shFail.push(`tilt=${t.tilt.toFixed(2)} vs ${t.shTiltThr}`);
  }

  return {
    v: vFail.length ? vFail.join(', ') : 'NONE (PASS)',
    rock: rFail.length ? rFail.join(', ') : 'NONE (PASS)',
    vol: volFail.length ? volFail.join(', ') : 'NONE (PASS)',
    shaka: shFail.length ? shFail.join(', ') : 'NONE (PASS)',
  };
}

function updateDebugHud(lm, info) {
  const hudEl = $('debug-hud');
  if (!hudEl) return;
  hudEl.hidden = !debugOverlay;
  if (!debugOverlay) return;

  noHandWindow.push(!lm);
  if (noHandWindow.length > 60) noHandWindow.shift();
  const noHandPct = Math.round((noHandWindow.filter(Boolean).length / noHandWindow.length) * 100);

  const d = info?.dbg || null;
  const o = engine?.o || {};
  const prof = getActiveProfileName();
  const camActual = video.videoWidth ? `${video.videoWidth}x${video.videoHeight}@${winCam.camFps || '?'}` : (camInfo || '-');
  const detectIn = winCam.detectInput || (video.videoWidth ? `${video.videoWidth}x${video.videoHeight}` : '-');
  const asp = video.videoWidth && video.videoHeight ? (video.videoWidth / video.videoHeight).toFixed(3) : '-';

  // Record every 3rd frame for last 5 seconds (for Ctrl+Shift+C)
  if ((hudFrameSeq++ % 3) === 0) {
    const nowMs = performance.now();
    hudFrameRing.push({
      t: Math.round(nowMs - APP_T0),
      present: !!lm,
      mode: info.mode,
      hs: d ? +d.hs.toFixed(3) : null,
      r: d ? [+d.ri.toFixed(2), +d.rm.toFixed(2), +d.rr.toFixed(2), +d.rp.toFixed(2)] : null,
      d: d ? [+d.dI.toFixed(2), +d.dM.toFixed(2), +d.dR.toFixed(2), +d.dP.toFixed(2)] : null,
      th: d?.thumb ? { ext: +d.thumb.thumbExt.toFixed(2), st: +d.thumb.thumbStraight.toFixed(2), tilt: +d.thumb.tilt.toFixed(2), len: +d.thumb.tlenR.toFixed(2), fist: d.thumb.fistShape, shaka: d.thumb.shakaShape, armed: d.volArmed } : null,
      pinched: d ? d.pinched : null,
      kind: d ? d.kind : null,
      anomalies: lastSanityAnomalies.length ? lastSanityAnomalies.slice() : undefined,
    });
    const cutoff = nowMs - APP_T0 - 5000;
    while (hudFrameRing.length && hudFrameRing[0].t < cutoff) hudFrameRing.shift();
  }

  const blk = computeBlockedBy(d);
  const f = (n, p = 2) => (typeof n === 'number' ? n.toFixed(p) : '-');
  const abLine = `[1]del:${abState.delegate || activeDelegate} [2]in:${abState.detect || 'default'} [3]enh:${abState.enh || (winEnhancer?.active ? 'on' : 'off')} [4]cam:${abState.cam || 'default'} [5]conf:${abState.mpconf || 'default'} [6]prof:${prof}`;

  const lines = [];
  lines.push(`<span class="hd">AIR CONTROL HUD v${APP_VERSION}</span>  (Ctrl+Shift+D:hide · Ctrl+Shift+T:self-test · Ctrl+Shift+C:copy)`);
  lines.push(`<span class="dim">A/B [1-6]:</span> ${escHtml(abLine)}`);
  lines.push(`<span class="dim">PROFILE:</span> isMac=${isMacPlatform} | plat=${escHtml(navigator.platform)} | WIN_TUNING=${prof === 'win' ? 'YES' : 'NO'} | mode=${escHtml(info.mode)}`);
  lines.push(`<span class="dim">HAND:</span> ${lm ? '<span class="ok">PRESENT(21)</span>' : '<span class="bad">NULL</span>'} (noHand60=${noHandPct}%) | hs=${d ? f(d.hs, 3) : '-'} asp=${asp} | cam=${camActual} | ${activeDelegate} in=${detectIn} ${lastDetectDtMs.toFixed(1)}ms`);

  if (d) {
    lines.push(`<span class="dim">RATIOS:</span> ri=${f(d.ri)} rm=${f(d.rm)} rr=${f(d.rr)} rp=${f(d.rp)} | <span class="dim">PINCH:</span> dI=${f(d.dI)} dM=${f(d.dM)} dR=${f(d.dR)} dP=${f(d.dP)}`);
    if (d.thumb) {
      lines.push(`<span class="dim">THUMB:</span> ext=${f(d.thumb.thumbExt)} st=${f(d.thumb.thumbStraight)} tilt=${f(d.thumb.tilt)}(raw=${f(d.thumb.rawTilt)}) len=${f(d.thumb.tlenR)}`);
    }
    lines.push(`<span class="dim">FLAGS:</span> pinched=<span class="${d.pinched ? 'warn' : 'ok'}">${d.pinched}</span> kind=${d.kind || '-'} cand=${d.candKind || '-'} | fist=${d.fist}(${d.fistFrames}) | tp=${d.tpKey}(${d.tpTarget || '-'}/${d.tpDir}) | reel=${d.reelKind || '-'} | volArmed=${d.volArmed}`);

    if (d.reel) {
      const rl = d.reel;
      lines.push(`<span class="hd">V(next):</span>  ${chkHtml('ri>e', rl.vRi, f(d.ri), rl.extN)} ${chkHtml('rm>e', rl.vRm, f(d.rm), rl.extN)} ${chkHtml('rr<c', rl.vRr, f(d.rr), rl.curlN)} ${chkHtml('rp<c', rl.vRp, f(d.rp), rl.curlN)} ${chkHtml('th>m', rl.vThumbOk, f(rl.vThumbMin), rl.thN)} ${chkHtml('!pin', !d.pinched, !d.pinched)} ${chkHtml('!tp', !d.thumbPose, !d.thumbPose)}`);
      lines.push(`<span class="hd">ROCK(prv):</span> ${chkHtml('ri>e', rl.rRi, f(d.ri), rl.extP)} ${chkHtml('rp>e', rl.rRp, f(d.rp), rl.extP)} ${chkHtml('rm<c', rl.rRm, f(d.rm), rl.curlP)} ${chkHtml('rr<c', rl.rRr, f(d.rr), rl.curlP)} ${chkHtml('th>m', rl.rThumbOk, f(rl.rThumbMin), rl.thP)} ${chkHtml('!pin', !d.pinched, !d.pinched)} ${chkHtml('!tp', !d.thumbPose, !d.thumbPose)}`);
    }
    if (d.thumb) {
      const t = d.thumb;
      lines.push(`<span class="hd">VOLUME:</span>   ${chkHtml('fist', t.fistShape, t.fistShape, t.vfThr)} ${chkHtml('arm', d.volArmed, d.volArmed)} ${chkHtml('ext', t.volExtOk, f(t.thumbExt), t.volExtThr)} ${chkHtml('str', t.volStOk, f(t.thumbStraight), t.volStThr)} ${chkHtml('len', t.volLenOk, f(t.tlenR), t.volLenThr)} ${chkHtml('tilt', t.volTiltOk, f(t.tilt), t.volTiltThr)} ${chkHtml('!sha', !t.shakaShape, !t.shakaShape)} ${chkHtml('!pin', !d.pinched, !d.pinched)}`);
      lines.push(`<span class="hd">SHAKA:</span>    ${chkHtml('ri<c', t.shRiOk, f(d.ri), t.sCurl)} ${chkHtml('rm<c', t.shRmOk, f(d.rm), t.sCurl)} ${chkHtml('rr<c', t.shRrOk, f(d.rr), t.sCurl)} ${chkHtml('rp>e', t.shRpOk, f(d.rp), t.sExt)} ${chkHtml('ext', t.shExtOk, f(t.thumbExt), t.shExtThr)} ${chkHtml('str', t.shStOk, f(t.thumbStraight), t.shStThr)} ${chkHtml('len', t.shLenOk, f(t.tlenR), 0.22)} ${chkHtml('tilt', t.shTiltOk, f(t.tilt), t.shTiltThr)}`);
    }
  }
  lines.push(`<span class="warn">BLOCKED BY:</span> V:[${escHtml(blk.v)}] | ROCK:[${escHtml(blk.rock)}] | VOL:[${escHtml(blk.vol)}] | SHAKA:[${escHtml(blk.shaka)}]`);
  lines.push(`<span class="dim">SANITY:</span> ${lastSanityAnomalies.length ? `<span class="bad">${escHtml(lastSanityAnomalies.join(', '))}</span>` : '<span class="ok">OK</span>'}`);
  lines.push(`<span class="dim">OPTS(this.o):</span> reelExt=${o.reelExtend} reelCurl=${o.reelCurl} thMin=${o.reelThumbMin} shZ=${o.shapeZWeight} shSm=${o.shapeSmoothMs} thZ=${o.thumbZWeight} thSm=${o.thumbSmoothMs} volFist=${o.volFistEnter || o.fistEnter} pinchClose=${o.pinchClose}`);

  hudEl.innerHTML = lines.join('\n');
  lastHudSnapshotText = hudEl.textContent;
}

// ---------- Self-Test Mode (Ctrl+Shift+T) ----------
const SELF_TEST_STAGES = [
  { id: 'thumbs-up', label: 'THUMBS-UP (Volume Up)', target: 'volume', checkPose: (d) => !!(d?.thumb && !d.pinched && !d.thumb.shakaShape && d.thumb.fistShape && d.volArmed && d.thumb.volExtOk && d.thumb.volStOk && d.thumb.volLenOk && d.thumb.volTiltOk && d.thumb.tilt > 0), didFire: (evs, info) => evs.some((e) => e.type === 'knob' && e.target === 'volume' && e.amount > 0) || (info.mode === 'volume' && info.knob?.dir > 0) },
  { id: 'v-sign', label: 'V SIGN (Reel Next)', target: 'v', checkPose: (d) => !!(d?.reel && !d.pinched && !d.thumbPose && d.reel.vRi && d.reel.vRm && d.reel.vRr && d.reel.vRp && d.reel.vThumbOk), didFire: (evs, info) => evs.some((e) => e.type === 'reel' && e.dir === 'next') || (info.reel?.kind === 'next' && info.reel?.state === 'done') },
  { id: 'rock-sign', label: 'ROCK SIGN (Reel Prev)', target: 'rock', checkPose: (d) => !!(d?.reel && !d.pinched && !d.thumbPose && d.reel.rRi && d.reel.rRp && d.reel.rRm && d.reel.rRr && d.reel.rThumbOk), didFire: (evs, info) => evs.some((e) => e.type === 'reel' && e.dir === 'prev') || (info.reel?.kind === 'prev' && info.reel?.state === 'done') },
  { id: 'shaka-up', label: 'SHAKA-UP (Brightness Up)', target: 'shaka', checkPose: (d) => !!(d?.thumb && !d.pinched && d.thumb.shakaShape && d.thumb.shExtOk && d.thumb.shStOk && d.thumb.shLenOk && d.thumb.shTiltOk && d.thumb.tilt > 0), didFire: (evs, info) => evs.some((e) => e.type === 'knob' && e.target === 'brightness' && e.amount > 0) || (info.mode === 'brightness' && info.knob?.dir > 0) },
  { id: 'shaka-down', label: 'SHAKA-DOWN (Brightness Down)', target: 'shaka', checkPose: (d) => !!(d?.thumb && !d.pinched && d.thumb.shakaShape && d.thumb.shExtOk && d.thumb.shStOk && d.thumb.shLenOk && d.thumb.shTiltOk && d.thumb.tilt < 0), didFire: (evs, info) => evs.some((e) => e.type === 'knob' && e.target === 'brightness' && e.amount < 0) || (info.mode === 'brightness' && info.knob?.dir < 0) },
  { id: 'thumbs-down', label: 'THUMBS-DOWN (Volume Down)', target: 'volume', checkPose: (d) => !!(d?.thumb && !d.pinched && !d.thumb.shakaShape && d.thumb.fistShape && d.volArmed && d.thumb.volExtOk && d.thumb.volStOk && d.thumb.volLenOk && d.thumb.volTiltOk && d.thumb.tilt < 0), didFire: (evs, info) => evs.some((e) => e.type === 'knob' && e.target === 'volume' && e.amount < 0) || (info.mode === 'volume' && info.knob?.dir < 0) },
  { id: 'open-palm', label: 'OPEN PALM (No False Trigger)', target: 'palm', checkPose: (d) => !!(d && d.ri > 1.4 && d.rm > 1.4 && d.rr > 1.4 && d.rp > 1.4 && !d.pinched && !d.fist && !d.thumbPose && !d.reelKind), didFire: (evs, info) => evs.length === 0 && info.mode === 'point' },
];

const selfTest = {
  active: false,
  phase: 'idle', // 'prep' | 'capture' | 'done'
  stageIdx: 0,
  phaseStart: 0,
  frames: 0,
  noHand: 0,
  posePass: 0,
  fired: false,
  failCounts: {},
  events: [],
  results: [],
  sweepQueue: [],
  sweepResults: [],
};

function startSelfTest(sweepQueue = []) {
  selfTest.active = true;
  selfTest.phase = 'prep';
  selfTest.stageIdx = 0;
  selfTest.phaseStart = performance.now();
  selfTest.frames = 0; selfTest.noHand = 0; selfTest.posePass = 0; selfTest.fired = false;
  selfTest.failCounts = {}; selfTest.events = []; selfTest.results = [];
  selfTest.sweepQueue = sweepQueue;
  if (!sweepQueue.length) selfTest.sweepResults = [];
  if (engine) engine.debug = true;
  const p = $('self-test-panel');
  if (p) p.hidden = false;
  renderSelfTestPanel(0);
}

function stopSelfTest() {
  selfTest.active = false;
  selfTest.phase = 'idle';
  if (engine) engine.debug = !!debugOverlay;
  const p = $('self-test-panel');
  if (p) p.hidden = true;
}

function toggleSelfTest() {
  if (selfTest.active) stopSelfTest();
  else startSelfTest();
}

function recordFailReason(stage, d) {
  const blk = computeBlockedBy(d);
  let reason = 'no hand';
  if (d) {
    if (stage.target === 'volume') reason = blk.vol;
    else if (stage.target === 'v') reason = blk.v;
    else if (stage.target === 'rock') reason = blk.rock;
    else if (stage.target === 'shaka') reason = blk.shaka;
    else reason = `mode=${d.pinched ? 'pinched' : d.fist ? 'fist' : 'curled'}`;
  }
  const first = reason.split(',')[0].trim();
  selfTest.failCounts[first] = (selfTest.failCounts[first] || 0) + 1;
}

function stepSelfTest(lm, info, now) {
  if (!selfTest.active || selfTest.phase === 'done') return;
  const elapsed = now - selfTest.phaseStart;
  if (selfTest.phase === 'prep') {
    if (elapsed >= 1500) {
      selfTest.phase = 'capture';
      selfTest.phaseStart = now;
      selfTest.frames = 0; selfTest.noHand = 0; selfTest.posePass = 0; selfTest.fired = false;
      selfTest.failCounts = {}; selfTest.events = [];
    }
    renderSelfTestPanel(elapsed);
    return;
  }
  const stage = SELF_TEST_STAGES[selfTest.stageIdx];
  selfTest.frames++;
  if (!lm) {
    selfTest.noHand++;
    recordFailReason(stage, null);
  } else {
    const ok = stage.checkPose(info.dbg);
    if (ok) selfTest.posePass++;
    else recordFailReason(stage, info.dbg);
    if (stage.didFire(selfTest.events, info)) selfTest.fired = true;
  }

  if (elapsed >= 4000) {
    const topFail = Object.entries(selfTest.failCounts).sort((a, b) => b[1] - a[1])[0]?.[0] || '-';
    const n = Math.max(1, selfTest.frames);
    selfTest.results.push({
      gesture: stage.label,
      noHandPct: Math.round((selfTest.noHand / n) * 100),
      posePassPct: Math.round((selfTest.posePass / n) * 100),
      fired: selfTest.fired,
      topFail: selfTest.posePass === selfTest.frames ? 'NONE' : topFail,
    });
    selfTest.stageIdx++;
    if (selfTest.stageIdx >= SELF_TEST_STAGES.length) {
      const comboLabel = `del=${abState.delegate || activeDelegate}, in=${abState.detect || 'default'}, enh=${abState.enh || (winEnhancer?.active ? 'on' : 'off')}, conf=${abState.mpconf || 'default'}`;
      selfTest.sweepResults.push({ combo: comboLabel, results: selfTest.results.slice() });
      if (selfTest.sweepQueue.length > 0) {
        const nextCombo = selfTest.sweepQueue.shift();
        applyAbCombo(nextCombo).then(() => startSelfTest(selfTest.sweepQueue));
        return;
      }
      selfTest.phase = 'done';
    } else {
      selfTest.phase = 'prep';
      selfTest.phaseStart = now;
    }
  }
  renderSelfTestPanel(elapsed);
}

async function applyAbCombo(combo) {
  if (combo.delegate) abState.delegate = combo.delegate;
  if (combo.detect) abState.detect = combo.detect;
  if (combo.enh) abState.enh = combo.enh;
  if (combo.mpconf) abState.mpconf = combo.mpconf;
  await rebuildLandmarkerWithAb();
}

function formatSelfTestSummary() {
  if (!selfTest.sweepResults.length && !selfTest.results.length) return null;
  const sets = selfTest.sweepResults.length ? selfTest.sweepResults : [{ combo: `del=${activeDelegate}, in=${abState.detect || 'default'}, enh=${abState.enh || (winEnhancer?.active ? 'on' : 'off')}`, results: selfTest.results }];
  return sets.map((s) =>
    `[${s.combo}]\n` + s.results.map((r) => `  ${r.gesture}: noHand=${r.noHandPct}% posePass=${r.posePassPct}% fired=${r.fired ? 'YES' : 'NO'} topFail=${r.topFail}`).join('\n')
  ).join('\n\n');
}

function renderSelfTestPanel(elapsed) {
  const p = $('self-test-panel');
  if (!p) return;
  const st = SELF_TEST_STAGES[selfTest.stageIdx];
  let html = '';
  if (selfTest.phase === 'prep' && st) {
    const rem = Math.max(0, (1500 - elapsed) / 1000).toFixed(1);
    html += `<div style="font-size:15px;font-weight:700;color:#fbbf24">GET READY (${rem}s): ${escHtml(st.label)}</div>`;
  } else if (selfTest.phase === 'capture' && st) {
    const rem = Math.max(0, (4000 - elapsed) / 1000).toFixed(1);
    html += `<div style="font-size:16px;font-weight:700;color:#34d399">HOLD: ${escHtml(st.label)} — ${rem}s</div>`;
  } else {
    html += `<div style="font-size:15px;font-weight:700;color:#93c5fd">SELF-TEST COMPLETE</div>`;
  }
  html += `<div style="margin-top:6px"><button id="st-copy">Copy Summary</button><button id="st-sweep" class="sec">Run A/B Sweep</button><button id="st-close" class="sec">Close (Ctrl+Shift+T)</button></div>`;
  if (selfTest.results.length) {
    html += `<table><thead><tr><th>Gesture</th><th>No Hand %</th><th>Pose Pass %</th><th>Fired?</th><th>Top Failing Condition</th></tr></thead><tbody>`;
    for (const r of selfTest.results) {
      html += `<tr><td>${escHtml(r.gesture)}</td><td>${r.noHandPct}%</td><td>${r.posePassPct}%</td><td style="color:${r.fired ? '#34d399' : '#f87171'}">${r.fired ? 'YES' : 'NO'}</td><td>${escHtml(r.topFail)}</td></tr>`;
    }
    html += `</tbody></table>`;
  }
  p.innerHTML = html;
  $('st-copy')?.addEventListener('click', () => copyDiagnostics($('st-copy')));
  $('st-close')?.addEventListener('click', () => stopSelfTest());
  $('st-sweep')?.addEventListener('click', () => {
    const queue = [
      { delegate: 'GPU', detect: 'raw', enh: 'off' },
      { delegate: 'CPU', detect: 'raw', enh: 'off' },
      { delegate: 'GPU', detect: '640', enh: 'on' },
      { delegate: 'CPU', detect: '480', enh: 'on' },
    ];
    const first = queue.shift();
    applyAbCombo(first).then(() => startSelfTest(queue));
  });
}