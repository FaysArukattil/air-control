// Electron main process: window, local static server, and the OS input bridge (nut.js).
const { app, BrowserWindow, ipcMain, session, systemPreferences, dialog } = require('electron');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

let nut = null;
let libnut = null;                   // raw native lib, used for real drag events while the button is held
let isDown = false;
let reelMode = 'keys';               // 'keys' (Up/Down arrow) | 'wheel' (mouse wheel)
// loaded lazily so the UI still opens if the native module is missing
let win = null;
let screenSize = { w: 1920, h: 1080 };

// ---------- tiny static server (MediaPipe's WASM + camera need http(s) or localhost, not file://) ----------
const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.wasm': 'application/wasm', '.task': 'application/octet-stream', '.json': 'application/json',
};
const ALLOWED = ['renderer', 'models', path.join('node_modules', '@mediapipe', 'tasks-vision')];

function startServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const rel = decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, '') || 'renderer/index.html';
      const file = path.normalize(path.join(__dirname, rel));
      const okRoot = ALLOWED.some((d) => file.startsWith(path.join(__dirname, d) + path.sep));
      if (!okRoot) { res.writeHead(403); return res.end(); }
      fs.readFile(file, (err, data) => {
        if (err) { res.writeHead(404); return res.end('not found'); }
        res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
        res.end(data);
      });
    });
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));   // loopback only
  });
}

// ---------- OS input ----------
async function loadNut() {
  try {
    nut = require('@nut-tree-fork/nut-js');
    try { libnut = require('@nut-tree-fork/libnut/dist/import_libnut').libnut; } catch { libnut = null; }
    nut.mouse.config.autoDelayMs = 0;
    nut.keyboard.config.autoDelayMs = 0;
    screenSize = { w: await nut.screen.width(), h: await nut.screen.height() };
    return true;
  } catch (e) {
    console.error('nut.js failed to load:', e);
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
    try { await perform(ev); } catch (e) { console.error('inject error', ev.type, e.message); }
  }
  busy = false;
}

async function perform(ev) {
  if (!nut) return;
  const { mouse, Button, Point } = nut;
  switch (ev.type) {
    case 'move': {
      const x = Math.round(ev.x), y = Math.round(ev.y);
      // With the button held, emit real "drag" events (plain moves don't drag on macOS / some apps).
      if (libnut) { try { return isDown && libnut.dragMouse ? libnut.dragMouse(x, y) : libnut.moveMouse(x, y); } catch { } }
      return mouse.setPosition(new Point(x, y));
    }
    // libnut is synchronous (no async/promise overhead) => the click lands the instant the gesture fires
    case 'down': isDown = true; if (libnut) { try { return libnut.mouseToggle('down', 'left'); } catch { } } return mouse.pressButton(Button.LEFT);
    case 'up': isDown = false; if (libnut) { try { return libnut.mouseToggle('up', 'left'); } catch { } } return mouse.releaseButton(Button.LEFT);
    case 'click': return mouse.click(Button.LEFT);
    case 'rclick': return mouse.click(Button.RIGHT);
    case 'reel': {
      const next = ev.dir === 'next';
      if (reelMode === 'wheel') return next ? mouse.scrollDown(15) : mouse.scrollUp(15);
      const { keyboard, Key } = nut;
      const key = next ? Key.Down : Key.Up;
      await keyboard.pressKey(key);
      return keyboard.releaseKey(key);
    }
    case 'scroll': return ev.amount > 0 ? mouse.scrollDown(ev.amount) : mouse.scrollUp(-ev.amount);
  }
}

// Never leave the OS mouse button stuck down when the app closes.
async function releaseIfDown() {
  if (isDown && nut) { isDown = false; try { await nut.mouse.releaseButton(nut.Button.LEFT); } catch { } }
}

// ---------- permissions ----------
async function ensurePermissions() {
  if (process.platform !== 'darwin') return;
  if (!systemPreferences.isTrustedAccessibilityClient(true)) {
    dialog.showMessageBox({
      type: 'info',
      message: 'Allow Air Control in System Settings > Privacy & Security > Accessibility, then restart the app.',
    });
  }
  await systemPreferences.askForMediaAccess('camera');
}

// ---------- window ----------
async function createWindow() {
  const port = await startServer();
  const nutOk = await loadNut();
  await ensurePermissions();

  session.defaultSession.setPermissionRequestHandler((_wc, perm, cb) => cb(perm === 'media'));

  win = new BrowserWindow({
    width: 460, height: 600, minWidth: 380, minHeight: 480,
    title: 'Air Control',
    alwaysOnTop: true,
    backgroundColor: '#0e1116',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, backgroundThrottling: false,
    },
  });
  win.setAlwaysOnTop(true, 'floating');
  win.setMenuBarVisibility(false);
  await win.loadURL(`http://127.0.0.1:${port}/renderer/index.html`);
  win.webContents.on('did-finish-load', () => win.webContents.send('init', { screen: screenSize, nutOk, platform: process.platform }));
}

ipcMain.on('input', (_e, ev) => inject(ev));
ipcMain.on('reel-mode', (_e, m) => { reelMode = m === 'wheel' ? 'wheel' : 'keys'; });
// Save a gesture log (landmark numbers only, never camera images) wherever the user chooses.
ipcMain.handle('save-log', async (_e, name, text) => {
  const r = await dialog.showSaveDialog(win, { defaultPath: path.join(app.getPath('documents'), name), filters: [{ name: 'Gesture log', extensions: ['jsonl'] }] });
  if (r.canceled || !r.filePath) return null;
  fs.writeFileSync(r.filePath, text);
  return r.filePath;
});
ipcMain.on('pin', (_e, v) => win && win.setAlwaysOnTop(!!v, 'floating'));

app.whenReady().then(createWindow);
app.on('before-quit', () => { releaseIfDown(); });
app.on('window-all-closed', () => app.quit());