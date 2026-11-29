// Electron main process: window, local static server, and the OS input bridge (nut.js).
const { app, BrowserWindow, ipcMain, session, systemPreferences, dialog, screen: eScreen, shell, powerSaveBlocker } = require('electron');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { CursorDriver } = require('./cursor-driver');

const PERF = process.env.AIR_PERF === '1';
const PERF_T0 = PERF ? Date.now() : 0;
function perfMark(label, extra = '') {
  if (!PERF) return;
  const ms = Date.now() - PERF_T0;
  console.log(`[perf] +${String(ms).padStart(5)}ms main: ${label}${extra ? ' (' + extra + ')' : ''}`);
}

let libnut = null;                // direct native OS input bridge (@nut-tree-fork/libnut)
let driver = null;               // smooth pointer glide + real mouse/trackpad sharing (cursor-driver.js)
let isDown = false;
// Glide smooths the 30 fps webcam steps on Windows. macOS already feels right, so it stays a straight pass-through
// there unless forced on (AIR_GLIDE=1). AIR_GLIDE=0 forces it off. AIR_EXTERNAL=0 turns off trackpad sharing.
const GLIDE = process.env.AIR_GLIDE ? process.env.AIR_GLIDE === '1' : process.platform === 'win32';
const SHARE_WITH_MOUSE = process.env.AIR_EXTERNAL !== '0';
let reelMode = 'keys';               // 'keys' | 'wheel' (auto-detect reels, use that method there) | 'reels' (always one step) | 'page' (always continuous)
const REEL_TITLES = /reels?\b|shorts|tiktok|instagram|snapchat|spotlight|youtube/i;   // active window titles treated as "reels" (edit to taste)
const REEL_WHEEL_SCROLL = 45;        // wheel notches to scroll a full video completely in reel apps
const PAGE_SCROLL = 10;              // wheel notches per tick while the gesture is held in a normal page
const SCROLL_MULT = 4;               // multiplier for pinky-pinch scroll intensity in normal pages
let reelCtxPage = false, warnedTitle = false;
// loaded lazily so the UI still opens if the native module is missing
let win = null;
let screenSize = { w: 1920, h: 1080 };

// ---------- tiny static server (MediaPipe's WASM + camera need http(s) or localhost, not file://) ----------
const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.wasm': 'application/wasm', '.task': 'application/octet-stream', '.json': 'application/json',
  '.mp4': 'video/mp4', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml',
};
const ALLOWED = ['renderer', 'models', path.join('node_modules', '@mediapipe', 'tasks-vision')];

function resolveStaticAsset(rel) {
  const roots = app.isPackaged
    ? [path.join(process.resourcesPath, 'app.asar.unpacked'), __dirname]
    : [__dirname];
  for (const root of roots) {
    const candidate = path.normalize(path.join(root, rel));
    const okRoot = ALLOWED.some((d) => candidate.startsWith(path.join(root, d) + path.sep));
    if (!okRoot) return null;
    if (fs.existsSync(candidate)) return candidate;
  }
  const fallback = path.normalize(path.join(__dirname, rel));
  const okFallback = ALLOWED.some((d) => fallback.startsWith(path.join(__dirname, d) + path.sep));
  return okFallback ? fallback : null;
}

function startServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const rel = decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, '') || 'renderer/index.html';
      const file = resolveStaticAsset(rel);
      if (!file) { res.writeHead(403); return res.end(); }
      fs.stat(file, (err, st) => {
        if (err || !st.isFile()) { res.writeHead(404); return res.end('not found'); }
        const type = MIME[path.extname(file)] || 'application/octet-stream';
        const range = req.headers.range;
        if (range) {
          const m = /bytes=(\d+)-(\d*)/.exec(range);
          const start = m ? parseInt(m[1], 10) : 0;
          const end = m && m[2] ? Math.min(parseInt(m[2], 10), st.size - 1) : st.size - 1;
          res.writeHead(206, {
            'Content-Range': `bytes ${start}-${end}/${st.size}`,
            'Accept-Ranges': 'bytes',
            'Content-Length': end - start + 1,
            'Content-Type': type,
          });
          return fs.createReadStream(file, { start, end }).pipe(res);
        }
        res.writeHead(200, {
          'Content-Type': type,
          'Content-Length': st.size,
          'Accept-Ranges': 'bytes',
        });
        fs.createReadStream(file).pipe(res);
      });
    });
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));   // loopback only
  });
}

// ---------- OS input ----------
function requireNativePkg(pkg) {
  if (app.isPackaged) {
    const unpackedRoot = path.join(process.resourcesPath, 'app.asar.unpacked');
    const resolved = require.resolve(pkg, { paths: [unpackedRoot, __dirname] });
    return require(resolved);
  }
  return require(pkg);
}

async function loadNut() {
  try {
    libnut = requireNativePkg('@nut-tree-fork/libnut/dist/import_libnut').libnut;
    libnut.setMouseDelay(0);
    libnut.setKeyboardDelay(0);
    const sz = libnut.getScreenSize();
    screenSize = { w: sz.width, h: sz.height };
    driver = new CursorDriver({
      libnut, platform: process.platform, glide: GLIDE, detectExternal: SHARE_WITH_MOUSE,
      isDown: () => isDown,
      // a real mouse/trackpad moved the pointer: tell the gesture engine to carry on from there
      onResync: (x, y) => { if (win && !win.isDestroyed()) win.webContents.send('cursor-sync', { x, y }); },
    });
    perfMark('nut/libnut loaded', `libnut=${!!libnut} glide=${GLIDE}`);
    return true;
  } catch (e) {
    console.error('libnut failed to load:', e);
    if (process.env.AIR_CONTROL_SMOKE !== '1') {
      dialog.showMessageBox({
        type: 'error',
        title: 'Air Control — Input Driver Error',
        message: 'Could not load native mouse/keyboard control.',
        detail: `${e.message || e}\n\nTry reinstalling Air Control in /Applications and restarting the app.`,
      });
    }
    return false;
  }
}

// Injection stays in order (move before click), but consecutive moves are coalesced:
// only the newest position matters, so the pointer never lags behind a backlog.
const queue = [];
let busy = false;
function inject(ev) {
  const lastQ = queue[queue.length - 1];
  if (ev.type === 'move' && lastQ && lastQ.type === 'move') queue[queue.length - 1] = ev;
  else queue.push(ev);
  if (!busy) drain();
}
async function drain() {
  busy = true;
  while (queue.length) {
    const ev = queue.shift();
    try {
      const r = perform(ev);
      if (r && typeof r.then === 'function') await r;
    } catch (e) {
      console.error('inject error', ev.type, e.message);
    }
  }
  busy = false;
}

const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));
async function winClick(btn) {
  libnut.mouseToggle('down', btn);
  await sleepMs(18);
  libnut.mouseToggle('up', btn);
}

async function perform(ev) {
  if (!libnut) return;
  const isWin = process.platform === 'win32';
  switch (ev.type) {
    // the driver glides toward the hand (and dragMouse-on-macOS / trackpad sharing live there)
    case 'move': return driver ? driver.moveTo(ev.x, ev.y) : libnut.moveMouse(Math.round(ev.x), Math.round(ev.y));
    // libnut is synchronous (no async/promise overhead) => the click lands the instant the gesture fires.
    // flush() first so the pointer is exactly on the aimed spot, never somewhere along the glide.
    case 'down':
      if (driver?.flush() && isWin) await sleepMs(8);
      isDown = true;
      return libnut.mouseToggle('down', 'left');
    case 'up':
      if (driver?.flush() && isWin) await sleepMs(8);
      isDown = false;
      return libnut.mouseToggle('up', 'left');
    case 'click':
      if (driver?.flush() && isWin) await sleepMs(8);
      return isWin ? winClick('left') : libnut.mouseClick('left');
    case 'rclick':
      if (driver?.flush() && isWin) await sleepMs(8);
      return isWin ? winClick('right') : libnut.mouseClick('right');
    case 'reel': {
      const next = ev.dir === 'next';
      return isPageContext().then((pageCtx) => {
        reelCtxPage = pageCtx;
        if (reelCtxPage) return libnut.scrollMouse(0, next ? -PAGE_SCROLL : PAGE_SCROLL);
        if (reelMode === 'wheel') return libnut.scrollMouse(0, next ? -REEL_WHEEL_SCROLL : REEL_WHEEL_SCROLL);
        const key = next ? 'down' : 'up';
        libnut.keyToggle(key, 'down', []);
        return libnut.keyToggle(key, 'up', []);
      });
    }
    case 'reelHold': {                                   // pose still held after firing
      if (!reelCtxPage) return;                          // reels: one step per gesture, as before
      return libnut.scrollMouse(0, ev.dir === 'next' ? -PAGE_SCROLL : PAGE_SCROLL);
    }
    case 'knob': if (knobPending[ev.target] !== undefined) { knobPending[ev.target] += ev.amount; drainKnob(); } return;
    case 'scroll': return libnut.scrollMouse(0, -ev.amount * SCROLL_MULT);
  }
}

// ---------- reels vs normal page (decided by the active window title) ----------
async function isPageContext() {
  if (reelMode === 'page') return true;
  if (reelMode === 'reels') return false;
  try {
    const winHandle = libnut.getActiveWindow();
    const title = (libnut.getWindowTitle(winHandle) || '').trim();
    if (!title) return false;                            // empty/blocked title (e.g. macOS permissions) => treat as reels
    return !REEL_TITLES.test(title);
  } catch (e) {
    if (!warnedTitle) { warnedTitle = true; console.error('active window title unavailable, treating as reels:', e.message); }
    return false;                                        // can't tell => old behaviour
  }
}

// ---------- volume / brightness (separate path, never blocks mouse events) ----------
const { execFile } = require('node:child_process');
const knobPending = { volume: 0, brightness: 0 };   // signed steps, ~2 % each
let knobBusy = false, brightFrac = 0;
const levels = { volume: 50, brightness: 50 };       // fallback estimates when the OS gives no number
const sh = (cmd, args) => new Promise((r) => execFile(cmd, args, { windowsHide: true }, (err, so, se) => {
  if (err) console.error('knob cmd failed:', cmd, (se || err.message).toString().slice(0, 200));
  r(err ? '' : String(so));
}));
const parseLevel = (s) => {
  const m = /\((\d{1,3})%\)|\[(\d{1,3})%\]|^\s*(\d{1,3})\s*$/.exec(s || '');
  return m ? +(m[1] || m[2] || m[3]) : null;
};

// returns { level, native }. native = the OS already showed its own popup
async function applyKnob(target, n) {
  const P = process.platform, up = n > 0, abs = Math.abs(n), pct = abs * 2;
  let out = '', native = false;
  if (target === 'volume') {
    if (P === 'win32') {            // native SendInput media keys (<1ms) => Windows shows its own volume flyout
      if (libnut) {
        const key = up ? 'audio_vol_up' : 'audio_vol_down';
        for (let i = 0; i < abs; i++) libnut.keyTap(key);
      } else {
        await sh('powershell', ['-NoProfile', '-Command', `$w=New-Object -ComObject WScript.Shell;1..${abs}|%{$w.SendKeys([char]${up ? 175 : 174})}`]);
      }
      native = true;
    } else if (P === 'darwin') {
      out = await sh('osascript', ['-e', `set v to (output volume of (get volume settings)) ${up ? '+' : '-'} ${pct}`,
        '-e', 'if v > 100 then set v to 100', '-e', 'if v < 0 then set v to 0', '-e', 'set volume output volume v', '-e', 'return v']);
    } else out = await sh('amixer', ['-M', 'set', 'Master', `${pct}%${up ? '+' : '-'}`]);
  } else if (P === 'win32') {
    const ps = `$b=(Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightness).CurrentBrightness;` +
      `$n=[Math]::Min(100,[Math]::Max(0,$b${up ? '+' : '-'}${pct}));` +
      `Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightnessMethods | Invoke-CimMethod -MethodName WmiSetBrightness -Arguments @{Timeout=1;Brightness=[byte]$n} | Out-Null;` +
      `Write-Output ([int]$n)`;
    out = await sh('powershell', ['-NoProfile', '-Command', ps]);
  } else if (P === 'darwin') {                            // brightness keys (code 144/145), ~6 % per press = 3 steps
    brightFrac += n;
    const presses = Math.trunc(brightFrac / 3); brightFrac -= presses * 3;
    if (presses) await sh('osascript', ['-e', 'tell application "System Events"', '-e', `repeat ${Math.abs(presses)} times`,
      '-e', `key code ${presses > 0 ? 144 : 145}`, '-e', 'end repeat', '-e', 'end tell']);
  } else out = await sh('brightnessctl', ['set', `${pct}%${up ? '+' : '-'}`]);

  const parsed = parseLevel(out);
  levels[target] = parsed ?? Math.min(100, Math.max(0, levels[target] + (up ? pct : -pct)));
  return { level: levels[target], native };
}

async function drainKnob() {
  if (knobBusy) return;
  knobBusy = true;
  try {
    for (const t of ['volume', 'brightness']) {
      const n = knobPending[t]; if (!n) continue;
      knobPending[t] = 0;
      const r = await applyKnob(t, n);
      if (!r.native) showOsd(t, r.level);
    }
  } catch (e) { console.error('knob error', e.message); }
  knobBusy = false;
  if (knobPending.volume || knobPending.brightness) drainKnob();
}

// ---------- on-screen popup (volume / brightness) ----------
const OSD_HTML = `<body style="margin:0;font:600 15px system-ui;color:#fff">
<div style="margin:6px;height:52px;border-radius:26px;background:rgba(24,28,36,.92);display:flex;align-items:center;gap:12px;padding:0 18px;box-shadow:0 4px 18px #0008">
<span id=i style="font-size:22px"></span>
<div style="flex:1;height:8px;border-radius:4px;background:#ffffff33;overflow:hidden"><i id=b style="display:block;height:100%;width:0;background:#fff"></i></div>
<span id=v style="min-width:36px;text-align:right"></span></div>
<script>window.set=(t,l)=>{i.textContent=t==='volume'?(l==0?'🔇':'🔊'):'🔆';b.style.width=l+'%';v.textContent=l}</script></body>`;
let osd = null, osdReady = null, osdTimer = null;

async function showOsd(target, level) {
  if (!osd) {
    osd = new BrowserWindow({
      width: 280, height: 64, frame: false, transparent: true, alwaysOnTop: true, focusable: false,
      skipTaskbar: true, resizable: false, hasShadow: false, show: false,
      ...(process.platform === 'darwin' ? { type: 'panel' } : {}),
      webPreferences: { contextIsolation: true },
    });
    osd.setIgnoreMouseEvents(true, { forward: true });
    osd.setAlwaysOnTop(true, 'screen-saver', 1);
    if (osd.setVisibleOnAllWorkspaces) {
      osd.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    }
    osd.on('closed', () => { osd = null; });
    osdReady = osd.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(OSD_HTML));
  }
  await osdReady;
  if (!osd) return;
  const wa = eScreen.getDisplayNearestPoint(eScreen.getCursorScreenPoint()).workArea;
  osd.setPosition(Math.round(wa.x + (wa.width - 280) / 2), Math.round(wa.y + wa.height - 120));
  await osd.webContents.executeJavaScript(`window.set(${JSON.stringify(target)},${Math.round(level)})`);
  osd.setAlwaysOnTop(true, 'screen-saver', 1);
  osd.showInactive();
  osd.moveTop();
  clearTimeout(osdTimer);
  osdTimer = setTimeout(() => osd && osd.hide(), 1200);
}

// Never leave the OS mouse button stuck down when the app closes.
async function releaseIfDown() {
  if (isDown && libnut) { isDown = false; try { libnut.mouseToggle('up', 'left'); } catch { } }
}

// ---------- permissions ----------
const isSmokeTest = process.env.AIR_CONTROL_SMOKE === '1';

function getBinaryTag() {
  try {
    return `${app.getVersion()}:${Math.trunc(fs.statSync(process.execPath).mtimeMs)}`;
  } catch {
    return app.getVersion();
  }
}

function consumeOnceFlag(name) {
  try {
    const flagPath = path.join(app.getPath('userData'), name);
    const tag = getBinaryTag();
    if (fs.existsSync(flagPath) && fs.readFileSync(flagPath, 'utf8').trim() === tag) return false;
    fs.mkdirSync(path.dirname(flagPath), { recursive: true });
    fs.writeFileSync(flagPath, tag);
    return true;
  } catch {
    return true;
  }
}

async function ensureCameraAccess() {
  if (process.platform !== 'darwin') return true;
  const status = systemPreferences.getMediaAccessStatus('camera');
  if (isSmokeTest) {
    console.log('[smoke] camera status:', status);
    return status === 'granted';
  }
  if (status === 'granted') return true;
  const granted = await systemPreferences.askForMediaAccess('camera');
  if (!granted && consumeOnceFlag('.camera-prompted')) {
    const res = await dialog.showMessageBox(win || undefined, {
      type: 'warning',
      title: 'Camera Permission Needed',
      message: 'Allow Air Control in System Settings > Privacy & Security > Camera, then restart the app.',
      buttons: ['Open Camera Settings', 'OK'],
      defaultId: 0,
    });
    if (res.response === 0) {
      shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_Camera');
    }
  }
  return granted;
}

function ensureAccessibilityAccess() {
  if (process.platform !== 'darwin') return true;
  const trustedQuiet = systemPreferences.isTrustedAccessibilityClient(false);
  if (isSmokeTest) {
    console.log('[smoke] accessibility trusted:', trustedQuiet);
    return trustedQuiet;
  }
  if (trustedQuiet) return true;

  // Trigger the native macOS Accessibility prompt & show guidance only once per build
  if (!consumeOnceFlag('.a11y-prompted')) return false;

  const trusted = systemPreferences.isTrustedAccessibilityClient(true);
  if (!trusted) {
    dialog.showMessageBox(win || undefined, {
      type: 'info',
      title: 'Accessibility Permission Needed',
      message: 'Allow Air Control in System Settings > Privacy & Security > Accessibility, then restart the app.',
      detail: 'If Air Control is already listed from an earlier version, select it, click minus (-) to remove it, click (+) to add Air Control again, and restart.',
      buttons: ['Open Accessibility Settings', 'OK'],
      defaultId: 0,
    }).then((res) => {
      if (res.response === 0) {
        shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility');
      }
    }).catch(() => { });
  }
  return trusted;
}

// ---------- keep Air Control at full speed while ANOTHER app has focus ----------
// The whole point of the app is that you work in other windows, so Air Control is almost never the foreground
// window. Windows (and Chromium) can lower the priority of background processes, which can make hand tracking
// choppy or stall once you click another app. Raise our processes a notch so that cannot happen.
function boostPriority() {
  if (process.platform !== 'win32') return;
  try {
    const level = os.constants.priority.PRIORITY_ABOVE_NORMAL;
    for (const m of app.getAppMetrics()) {
      if (m.type === 'Browser' || m.type === 'Tab' || m.type === 'GPU') {
        try { os.setPriority(m.pid, level); } catch { }
      }
    }
  } catch { }
}

// ---------- window ----------
let powerBlockerId = null;

async function createWindow() {
  perfMark('app ready');
  const port = await startServer();
  perfMark('local server listening', `port=${port}`);
  const nutPromise = loadNut();
  // Request camera permission in parallel with window creation instead of blocking BrowserWindow
  const camPermPromise = ensureCameraAccess();

  session.defaultSession.setPermissionRequestHandler(async (_wc, perm, cb) => {
    if (perm !== 'media') return cb(false);
    try { await camPermPromise; } catch { }
    cb(true);
  });

  const winIcon = path.join(__dirname, 'build', process.platform === 'win32' ? 'icon.ico' : 'icon.png');

  win = new BrowserWindow({
    width: 520, height: 740, minWidth: 440, minHeight: 620,
    title: 'Air Control',
    icon: winIcon,
    show: false,
    alwaysOnTop: true,
    backgroundColor: '#07090f',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, backgroundThrottling: false,
    },
  });
  win.setAlwaysOnTop(true, process.platform === 'darwin' ? 'floating' : 'normal');
  win.webContents.setBackgroundThrottling(false);
  win.setMenuBarVisibility(false);
  if (process.platform === 'win32') win.removeMenu();
  perfMark('window created');
  win.once('ready-to-show', () => {
    perfMark('window shown');
    win.show();
    ensureAccessibilityAccess();
  });
  win.on('minimize', () => { releaseIfDown(); });
  win.on('close', () => { releaseIfDown(); });
  win.on('closed', () => {
    win = null;
    if (osd && !osd.isDestroyed()) osd.close();
  });
  win.webContents.on('did-finish-load', async () => {
    const nutOk = await nutPromise;
    const accessibilityOk = process.platform !== 'darwin' || systemPreferences.isTrustedAccessibilityClient(false);
    if (isSmokeTest) console.log(`[smoke] loaded nutOk=${nutOk} screen=${screenSize.w}x${screenSize.h}`);
    if (win && !win.isDestroyed()) {
      let gl = '';
      try { const f = app.getGPUFeatureStatus(); gl = `${f.webgl}/${f.gpu_compositing}`; } catch { }
      win.webContents.send('init', { screen: screenSize, nutOk, accessibilityOk, platform: process.platform, gl });
    }
    boostPriority();
    setTimeout(boostPriority, 3000);      // renderer / GPU processes may spawn a little later
    setTimeout(boostPriority, 12000);
  });
  const urlParams = [];
  if (PERF) urlParams.push(`perf=${PERF_T0}`);
  if (process.env.AIR_PERF_LIVE === '1') urlParams.push('live=1');
  if (process.env.AIR_PERF_DELEGATE) urlParams.push(`delegate=${encodeURIComponent(process.env.AIR_PERF_DELEGATE)}`);
  const urlQuery = urlParams.length ? `?${urlParams.join('&')}` : '';
  await win.loadURL(`http://127.0.0.1:${port}/renderer/index.html${urlQuery}`);

  if (!app.isPackaged && process.platform === 'darwin' && app.dock) {
    const dockIcon = path.join(__dirname, 'build', 'icon.png');
    if (fs.existsSync(dockIcon)) app.dock.setIcon(dockIcon);
  }
}

ipcMain.on('input', (_e, ev) => inject(ev));
ipcMain.on('reel-mode', (_e, m) => { reelMode = ['keys', 'wheel', 'reels', 'page'].includes(m) ? m : 'keys'; });
// Called when the renderer transitions from practice/simulation back to live.
// Clears the cursor driver's stale position state so the first real hand move is
// never mistaken for a physical trackpad/mouse move (avoids the cursor-stuck bug on macOS).
ipcMain.on('reset-driver', () => {
  if (driver) {
    driver.osAfter = null;
    driver.osBefore = null;
    driver.extUntil = 0;
    driver.extPos = null;
    driver.settleUntil = 0;
    driver.lastMoveAt = -1e9;
    driver.writeGraceUntil = 0;
    driver.cur = null;
    driver.target = null;
    driver.lastInt = null;
    driver._stopTimer();
  }
});
// Save a gesture log (landmark numbers only, never camera images) wherever the user chooses.
ipcMain.handle('save-log', async (_e, name, text) => {
  const r = await dialog.showSaveDialog(win, { defaultPath: path.join(app.getPath('documents'), name), filters: [{ name: 'Gesture log', extensions: ['jsonl'] }] });
  if (r.canceled || !r.filePath) return null;
  fs.writeFileSync(r.filePath, text);
  return r.filePath;
});
ipcMain.on('pin', (_e, v) => win && win.setAlwaysOnTop(!!v, process.platform === 'darwin' ? 'floating' : 'normal'));
ipcMain.on('open-external', (_e, url) => { if (typeof url === 'string' && /^https:\/\//.test(url)) shell.openExternal(url); });
ipcMain.on('tracking-active', (_e, active) => {
  if (active && powerBlockerId === null) powerBlockerId = powerSaveBlocker.start('prevent-app-suspension');
  else if (!active && powerBlockerId !== null) { powerSaveBlocker.stop(powerBlockerId); powerBlockerId = null; }
});
ipcMain.on('perf', (_e, label, extra) => perfMark(`renderer: ${label}`, extra));

app.commandLine.appendSwitch('log-level', '3');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
if (process.platform === 'win32') {
  app.commandLine.appendSwitch('enable-gpu-rasterization');
  app.commandLine.appendSwitch('ignore-gpu-blocklist');
  // Prevent GPU vsync from throttling the frame pump to 60fps or lower
  app.commandLine.appendSwitch('disable-gpu-vsync');
  // NOTE: appendSwitch('disable-features', ...) REPLACES any earlier value, so every feature goes in ONE list.
  //  CalculateNativeWinOcclusion      stops Windows from deciding the window is "hidden" and pausing video frames
  //  UseEcoQoSForBackgroundProcess    stops Chromium putting the renderer on slow efficiency cores when unfocused
  //  IntensiveWakeUpThrottling        no timer throttling for a page that is not in front
  app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion,UseEcoQoSForBackgroundProcess,IntensiveWakeUpThrottling');
}
process.on('SIGTERM', () => { releaseIfDown(); app.exit(0); });
app.whenReady().then(createWindow);
app.on('before-quit', () => {
  releaseIfDown();
  driver?.dispose();
  if (powerBlockerId !== null) { powerSaveBlocker.stop(powerBlockerId); powerBlockerId = null; }
});
app.on('window-all-closed', () => app.quit());