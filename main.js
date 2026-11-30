// Electron main process: window, local static server, and the OS input bridge (nut.js).
const { app, BrowserWindow, ipcMain, session, systemPreferences, dialog, screen: eScreen, shell, powerSaveBlocker, clipboard, globalShortcut } = require('electron');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const PERF = process.env.AIR_PERF === '1';
const PERF_T0 = PERF ? Date.now() : 0;
function perfMark(label, extra = '') {
  if (!PERF) return;
  const ms = Date.now() - PERF_T0;
  console.log(`[perf] +${String(ms).padStart(5)}ms main: ${label}${extra ? ' (' + extra + ')' : ''}`);
}

let libnut = null;                // direct native OS input bridge (@nut-tree-fork/libnut)
let isDown = false;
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
    perfMark('nut/libnut loaded', `libnut=${!!libnut}`);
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

const winClick = (btn) => new Promise((resolve) => {
  libnut.mouseToggle('down', btn);
  setTimeout(() => { libnut.mouseToggle('up', btn); resolve(); }, 15);
});

function perform(ev) {
  if (!libnut) return;
  switch (ev.type) {
    case 'move': {
      const x = Math.round(ev.x), y = Math.round(ev.y);
      // macOS needs CGEventLeftMouseDragged while button is held; Windows SendInput move works natively while down
      return process.platform === 'darwin' && isDown && libnut.dragMouse
        ? libnut.dragMouse(x, y)
        : libnut.moveMouse(x, y);
    }
    // libnut is synchronous (no async/promise overhead) => the click lands the instant the gesture fires
    case 'down': isDown = true; return libnut.mouseToggle('down', 'left');
    case 'up': isDown = false; return libnut.mouseToggle('up', 'left');
    case 'click': return process.platform === 'win32' ? winClick('left') : libnut.mouseClick('left');
    case 'rclick': return process.platform === 'win32' ? winClick('right') : libnut.mouseClick('right');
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
const knobWarned = { volume: false, brightness: false };
const levels = { volume: 50, brightness: 50 };       // fallback estimates when the OS gives no number
const sh = (cmd, args) => new Promise((r) => execFile(cmd, args, { windowsHide: true }, (err, so, se) => {
  if (err) console.error('knob cmd failed:', cmd, (se || err.message).toString().slice(0, 200));
  r(err ? '' : String(so));
}));
// Absolute path: Electron's PATH on Windows does not always include the PowerShell folder.
const PS_EXE = (() => {
  if (process.platform !== 'win32') return 'powershell';
  const p = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  try { return fs.existsSync(p) ? p : 'powershell'; } catch { return 'powershell'; }
})();
const PS_ARGS = ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command'];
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
      let sent = false;
      if (libnut) {
        try {
          const key = up ? 'audio_vol_up' : 'audio_vol_down';
          for (let i = 0; i < abs; i++) libnut.keyTap(key);
          sent = true;
        } catch (e) { console.error('libnut media key failed, using PowerShell fallback:', e.message); }
      }
      if (!sent) {
        await sh(PS_EXE, [...PS_ARGS, `$w=New-Object -ComObject WScript.Shell;1..${abs}|%{$w.SendKeys([char]${up ? 175 : 174})}`]);
      }
      native = true;
    } else if (P === 'darwin') {
      out = await sh('osascript', ['-e', `set v to (output volume of (get volume settings)) ${up ? '+' : '-'} ${pct}`,
        '-e', 'if v > 100 then set v to 100', '-e', 'if v < 0 then set v to 0', '-e', 'set volume output volume v', '-e', 'return v']);
    } else out = await sh('amixer', ['-M', 'set', 'Master', `${pct}%${up ? '+' : '-'}`]);
  } else if (P === 'win32') {
    // Built-in laptop panels expose brightness through WMI. External monitors / desktops do not, so a failure here is
    // reported back (failed = true) instead of pretending the level changed.
    const delta = `${up ? '+' : '-'}${pct}`;
    const ps = `$ErrorActionPreference='Stop';` +
      `try{` +
      `$b=(Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightness | Select-Object -First 1).CurrentBrightness;` +
      `$n=[Math]::Min(100,[Math]::Max(0,[int]$b${delta}));` +
      `Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightnessMethods | Invoke-CimMethod -MethodName WmiSetBrightness -Arguments @{Timeout=1;Brightness=[byte]$n} | Out-Null;` +
      `Write-Output ([int]$n)` +
      `}catch{` +
      `$b=(Get-WmiObject -Namespace root/WMI -Class WmiMonitorBrightness | Select-Object -First 1).CurrentBrightness;` +
      `$n=[Math]::Min(100,[Math]::Max(0,[int]$b${delta}));` +
      `(Get-WmiObject -Namespace root/WMI -Class WmiMonitorBrightnessMethods).WmiSetBrightness(1,[byte]$n) | Out-Null;` +
      `Write-Output ([int]$n)}`;
    out = await sh(PS_EXE, [...PS_ARGS, ps]);
    if (parseLevel(out) === null) return { level: levels[target], native: false, failed: true };
  } else if (P === 'darwin') {                            // brightness keys (code 144/145), ~6 % per press = 3 steps
    brightFrac += n;
    const presses = Math.trunc(brightFrac / 3); brightFrac -= presses * 3;
    if (presses) await sh('osascript', ['-e', 'tell application "System Events"', '-e', `repeat ${Math.abs(presses)} times`,
      '-e', `key code ${presses > 0 ? 144 : 145}`, '-e', 'end repeat', '-e', 'end tell']);
  } else out = await sh('brightnessctl', ['set', `${pct}%${up ? '+' : '-'}`]);

  const parsed = parseLevel(out);
  levels[target] = parsed ?? Math.min(100, Math.max(0, levels[target] + (up ? pct : -pct)));
  return { level: levels[target], native, failed: false };
}

async function drainKnob() {
  if (knobBusy) return;
  knobBusy = true;
  try {
    for (const t of ['volume', 'brightness']) {
      const n = knobPending[t]; if (!n) continue;
      knobPending[t] = 0;
      const r = await applyKnob(t, n);
      if (r.failed) {
        // Tell the user once why nothing happened (typically an external monitor that has no software brightness control).
        if (!knobWarned[t]) {
          knobWarned[t] = true;
          console.error(`${t} control is not supported on this display/device`);
          if (win && !win.isDestroyed()) win.webContents.send('knob-failed', { target: t });
          showOsd(t, r.level, 'Not supported on this display');
        }
        continue;
      }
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
<script>window.set=(t,l,n)=>{i.textContent=t==='volume'?(l==0?'🔇':'🔊'):'🔆';b.style.width=n?'0':l+'%';v.style.fontSize=n?'11px':'';v.style.minWidth=n?'120px':'36px';v.textContent=n||l}</script></body>`;
let osd = null, osdReady = null, osdTimer = null;

async function showOsd(target, level, note = '') {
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
  await osd.webContents.executeJavaScript(`window.set(${JSON.stringify(target)},${Math.round(level)},${JSON.stringify(note)})`);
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
  win.setMenuBarVisibility(false);
  if (process.platform === 'win32') {
    win.removeMenu();
    // Explicitly disable background throttling via webContents API in addition to webPreferences.
    win.webContents.setBackgroundThrottling(false);
  }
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
      win.webContents.send('init', { screen: screenSize, nutOk, accessibilityOk, platform: process.platform });
    }
  });
  const urlParams = [];
  if (PERF) urlParams.push(`perf=${PERF_T0}`);
  if (process.env.AIR_PERF_LIVE === '1') urlParams.push('live=1');
  if (process.env.AIR_PERF_DELEGATE) urlParams.push(`delegate=${encodeURIComponent(process.env.AIR_PERF_DELEGATE)}`);
  const hasArg = (re) => process.argv.some((a) => re.test(a));
  if (process.env.AIR_FAST === '1' || hasArg(/^(?:\?fast=1|--fast(?:=1)?)$/i) || hasArg(/^\?.*(?:^|&)fast=1(?:&|$)/i)) urlParams.push('fast=1');
  if (process.env.AIR_CONF === 'low' || hasArg(/^(?:\?conf=low|--conf=low)$/i) || hasArg(/^\?.*(?:^|&)conf=low(?:&|$)/i)) urlParams.push('conf=low');
  if (process.env.AIR_HUD === '1' || hasArg(/^(?:\?hud=1|--hud(?:=1)?)$/i)) urlParams.push('hud=1');
  for (const k of ['detect', 'enh', 'cam', 'mpconf', 'profile']) {
    const envVal = process.env[`AIR_${k.toUpperCase()}`];
    const argMatch = process.argv.find((a) => a.startsWith(`--${k}=`));
    const val = envVal || (argMatch ? argMatch.slice(k.length + 3) : '');
    if (val) urlParams.push(`${k}=${encodeURIComponent(val)}`);
  }
  const urlQuery = urlParams.length ? `?${urlParams.join('&')}` : '';
  await win.loadURL(`http://127.0.0.1:${port}/renderer/index.html${urlQuery}`);

  if (!app.isPackaged && process.platform === 'darwin' && app.dock) {
    const dockIcon = path.join(__dirname, 'build', 'icon.png');
    if (fs.existsSync(dockIcon)) app.dock.setIcon(dockIcon);
  }
}

ipcMain.on('input', (_e, ev) => inject(ev));
ipcMain.on('reel-mode', (_e, m) => { reelMode = ['keys', 'wheel', 'reels', 'page'].includes(m) ? m : 'keys'; });
// Save a gesture log (landmark numbers only, never camera images) wherever the user chooses.
ipcMain.handle('save-log', async (_e, name, text) => {
  const r = await dialog.showSaveDialog(win, { defaultPath: path.join(app.getPath('documents'), name), filters: [{ name: 'Gesture log', extensions: ['jsonl'] }] });
  if (r.canceled || !r.filePath) return null;
  fs.writeFileSync(r.filePath, text);
  return r.filePath;
});
ipcMain.handle('copy-text', (_e, text) => {
  clipboard.writeText(String(text ?? ''));
  return true;
});

// Windows UVC webcams default AutoExposurePriority=1 (Low-Light Compensation), which drops FPS to ~7.5
// in dim rooms while keeping auto-gain ON. Setting property 19 (AutoExposurePriority) = 0 via DirectShow
// IAMCameraControl keeps Auto Exposure + Auto Analog Gain active while locking FPS near 30, matching
// the native Windows Camera app without crushing shadows like manual shutter does.
ipcMain.handle('win-unlock-cam-fps', async (_e, opts) => {
  if (process.platform !== 'win32') return { skipped: true };
  const prio = opts?.priority === 1 ? 1 : 0;
  const ps = `
Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;

public class WinCamFix {
  [ComImport, Guid("62BE5D10-60EB-11d0-BD3B-00A0C911CE86")]
  class SystemDeviceEnum {}

  [ComImport, Guid("29840822-5B84-11D0-BD3B-00A0C911CE86"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface ICreateDevEnum {
    [PreserveSig] int CreateClassEnumerator([In] ref Guid pType, [Out] out IEnumMoniker ppEnum, [In] int dwFlags);
  }

  [ComImport, Guid("C6E13370-30AC-11d0-A18C-00A0C9118956"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAMCameraControl {
    [PreserveSig] int GetRange(int Property, out int pMin, out int pMax, out int pDelta, out int pDefault, out int pCapsFlags);
    [PreserveSig] int Set(int Property, int lValue, int Flags);
    [PreserveSig] int Get(int Property, out int lValue, out int pFlags);
  }

  [ComImport, Guid("C6E13360-30AC-11d0-A18C-00A0C9118956"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAMVideoProcAmp {
    [PreserveSig] int GetRange(int Property, out int pMin, out int pMax, out int pDelta, out int pDefault, out int pCapsFlags);
    [PreserveSig] int Set(int Property, int lValue, int Flags);
    [PreserveSig] int Get(int Property, out int lValue, out int pFlags);
  }

  public static string UnlockAll() {
    var cat = new Guid("860BB310-5D01-11d0-BD3B-00A0C911CE86");
    var iidFilter = new Guid("56a86895-0ad4-11ce-b03a-0020af0ba770");
    var devEnum = (ICreateDevEnum)(new SystemDeviceEnum());
    IEnumMoniker enumMon;
    int hr = devEnum.CreateClassEnumerator(ref cat, out enumMon, 0);
    if (hr != 0 || enumMon == null) return "no-devices:" + hr;
    var mons = new IMoniker[1];
    var results = new List<string>();
    int idx = 0;
    while (enumMon.Next(1, mons, IntPtr.Zero) == 0 && mons[0] != null) {
      object filterObj = null;
      try {
        mons[0].BindToObject(null, null, ref iidFilter, out filterObj);
        var cam = filterObj as IAMCameraControl;
        if (cam != null) {
          int curVal = -1, curFlags = 0;
          int hrGet = cam.Get(19, out curVal, out curFlags);
          int hrExp = cam.Set(4, 0, 1);   // Exposure = Auto (1)
          int hrSet = cam.Set(19, ${prio}, 2);  // AutoExposurePriority = ${prio}, Manual flag (2)
          if (hrSet != 0) hrSet = cam.Set(19, ${prio}, 1);
          string ampInfo = "";
          var amp = filterObj as IAMVideoProcAmp;
          if (amp != null) {
            int mn, mx, dl, df, fl;
            int hrGainR = amp.GetRange(9, out mn, out mx, out dl, out df, out fl); // VideoProcAmp_Gain = 9
            int hrGainS = (hrGainR == 0) ? amp.Set(9, mx, 2) : -1;
            int hrBlcR = amp.GetRange(8, out mn, out mx, out dl, out df, out fl);  // VideoProcAmp_BacklightCompensation = 8
            int hrBlcS = (hrBlcR == 0) ? amp.Set(8, mx, 2) : -1;
            ampInfo = ",gain=" + hrGainR + "/" + hrGainS + ",blc=" + hrBlcR + "/" + hrBlcS;
          }
          results.Add("cam" + idx + ":prio=${prio},get=" + hrGet + "(" + curVal + "),exp=" + hrExp + ",set=" + hrSet + ampInfo);
        } else {
          results.Add("cam" + idx + ":no-camctrl");
        }
      } catch (Exception ex) {
        results.Add("cam" + idx + ":err=" + ex.Message);
      } finally {
        if (filterObj != null) Marshal.ReleaseComObject(filterObj);
        Marshal.ReleaseComObject(mons[0]);
      }
      idx++;
    }
    Marshal.ReleaseComObject(enumMon);
    return string.Join(";", results.ToArray());
  }
}
"@
[WinCamFix]::UnlockAll()
`.trim();
  const out = await sh(PS_EXE, ['-NoLogo', '-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass', '-Command', ps]);
  return { ok: true, detail: (out || '').trim() };
});
ipcMain.on('pin', (_e, v) => win && win.setAlwaysOnTop(!!v, process.platform === 'darwin' ? 'floating' : 'normal'));
ipcMain.on('open-external', (_e, url) => { if (typeof url === 'string' && /^https:\/\//.test(url)) shell.openExternal(url); });
ipcMain.on('tracking-active', (_e, active) => {
  if (active && powerBlockerId === null) powerBlockerId = powerSaveBlocker.start('prevent-app-suspension');
  else if (!active && powerBlockerId !== null) { powerSaveBlocker.stop(powerBlockerId); powerBlockerId = null; }
});
// Fixed port = stable origin, so localStorage (settings, GPU/CPU choice, camera state) survives restarts.
// If the port is already taken, fall back to a random one (the app still works, but settings won't carry over that session).
server.on('listening', () => resolve(server.address().port));
server.once('error', () => server.listen(0, '127.0.0.1'));
server.listen(47615, '127.0.0.1');   // loopback only
// Onboarding flag lives in userData (survives restarts; localStorage doesn't because the server port changes every launch)
const onboardFile = () => path.join(app.getPath('userData'), 'onboarded-v2.flag');
ipcMain.handle('onboard-get', () => { try { return fs.existsSync(onboardFile()); } catch { return false; } });
ipcMain.handle('onboard-set', () => {
  try { fs.mkdirSync(path.dirname(onboardFile()), { recursive: true }); fs.writeFileSync(onboardFile(), '1'); return true; } catch { return false; }
});
app.commandLine.appendSwitch('log-level', '3');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
if (process.platform === 'win32') {
  // Disable Windows occlusion/power throttling AND D3D11 zero-copy camera capture (which stalls
  // to ~7 fps on hybrid-graphics Intel/AMD + NVIDIA laptops when sharing frames across GPUs).
  app.commandLine.appendSwitch('disable-features',
    'CalculateNativeWinOcclusion,UseEcoQoSForBackgroundProcess,IntensiveWakeUpThrottling,MediaFoundationD3D11VideoCapture,ZeroCopyVideoCapture');
  // Keep timer resolution high (prevents Chrome capping JS timers to ~1 fps when occluded)
  app.commandLine.appendSwitch('disable-background-timer-throttling');
  // Force D3D11 ANGLE backend — more stable than D3D12 on hybrid-graphics (Optimus) laptops
  app.commandLine.appendSwitch('use-angle', 'd3d11');
  // Allow GPU even if on the blocklist; MediaPipe GPU delegate benefits from this
  app.commandLine.appendSwitch('ignore-gpu-blocklist');
  // Disable VSync throttling so the render loop isn't capped to monitor refresh
  app.commandLine.appendSwitch('disable-gpu-vsync');

  // Diagnostic A/B test: set AIR_WIN_DSHOW=1 in env to fall back from Media Foundation to
  // DirectShow for camera capture. DirectShow bypasses the Windows Camera Frame Server,
  // exposes more UVC exposure/gain controls to getUserMedia, and sometimes unlocks 30 fps on
  // cameras where MF FrameServer holds AutoExposurePriority=1 without exposing a web API override.
  // Usage: AIR_WIN_DSHOW=1 npm start   (Windows PowerShell: $env:AIR_WIN_DSHOW=1; npm start)
  // Report camFps before/after via Ctrl+Shift+D or Ctrl+Shift+C when testing.
  if (process.env.AIR_WIN_DSHOW === '1') {
    app.commandLine.appendSwitch('disable-features',
      'CalculateNativeWinOcclusion,UseEcoQoSForBackgroundProcess,IntensiveWakeUpThrottling,MediaFoundationD3D11VideoCapture,ZeroCopyVideoCapture,MediaFoundationVideoCapture');
  }
}
process.on('SIGTERM', () => { releaseIfDown(); app.exit(0); });
app.whenReady().then(async () => {
  await createWindow();
  // Global panic switch: works even when the hand is steering the real cursor and you cannot click the app.
  try { globalShortcut.register('CommandOrControl+Alt+X', () => { if (win && !win.isDestroyed()) win.webContents.send('toggle-tracking'); }); } catch { }
});
app.on('will-quit', () => { try { globalShortcut.unregisterAll(); } catch { } });
app.on('before-quit', () => {
  releaseIfDown();
  if (powerBlockerId !== null) { powerSaveBlocker.stop(powerBlockerId); powerBlockerId = null; }
});
app.on('window-all-closed', () => app.quit());