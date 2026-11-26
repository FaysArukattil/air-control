// Electron main process: window, local static server, and the OS input bridge (nut.js).
const { app, BrowserWindow, ipcMain, session, systemPreferences, dialog } = require('electron');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

let nut = null;                       // loaded lazily so the UI still opens if the native module is missing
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
    nut.mouse.config.autoDelayMs = 0;
    nut.keyboard.config.autoDelayMs = 0;
    screenSize = { w: await nut.screen.width(), h: await nut.screen.height() };
    return true;
  } catch (e) {
    console.error('nut.js failed to load:', e);
    return false;
  }
}

// Injection must stay in order (move before click), so chain everything.
let chain = Promise.resolve();
function inject(ev) {
  chain = chain.then(() => perform(ev)).catch((e) => console.error('inject error', ev.type, e.message));
}

async function perform(ev) {
  if (!nut) return;
  const { mouse, Button, Point } = nut;
  switch (ev.type) {
    case 'move':  return mouse.setPosition(new Point(Math.round(ev.x), Math.round(ev.y)));
    case 'click': return mouse.click(Button.LEFT);
  }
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
ipcMain.on('pin', (_e, v) => win && win.setAlwaysOnTop(!!v, 'floating'));

app.whenReady().then(createWindow);
app.on('window-all-closed', () => app.quit());
