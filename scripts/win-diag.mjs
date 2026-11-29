/**
 * scripts/win-diag.mjs  — Phase 5 Stage 1 Windows Diagnostic Runner
 *
 * Runs as a standalone Electron main-process script (not the full Air Control app).
 * Launched by the GitHub Actions `windows-diag` workflow on `windows-latest`.
 *
 * What it collects (written to diag-output.json):
 *   - All video input devices (label, deviceId kind)
 *   - For the first usable camera: getUserMedia capabilities + settings
 *   - WebGL2 renderer string (UNMASKED_RENDERER_WEBGL) — tells us GPU / ANGLE backend
 *   - Chromium flags active (passed via argv from the workflow)
 *   - navigator.userAgent, platform
 *   - Whether MediaFoundation or DirectShow is used (inferred from --disable-features argv)
 *
 * Usage (called by the workflow, not directly):
 *   AIR_WIN_DSHOW=1  electron scripts/win-diag.mjs   (DirectShow path)
 *   electron scripts/win-diag.mjs                     (default MF path)
 *
 * Output: diag-output.json in the cwd (project root).
 */

import { app, BrowserWindow, ipcMain, session } from 'electron';
import { writeFileSync } from 'fs';
import { fileURLToPath } from 'url';
import path from 'path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_FILE = path.join(process.cwd(), 'diag-output.json');
const TIMEOUT_MS = 30_000; // give up after 30 s if camera never responds

// ── Chromium flags (mirror the ones in main.js for the same conditions) ──────
app.commandLine.appendSwitch('log-level', '3');
if (process.platform === 'win32') {
  app.commandLine.appendSwitch('disable-features',
    'CalculateNativeWinOcclusion,UseEcoQoSForBackgroundProcess,IntensiveWakeUpThrottling,MediaFoundationD3D11VideoCapture,ZeroCopyVideoCapture');
  app.commandLine.appendSwitch('disable-background-timer-throttling');
  app.commandLine.appendSwitch('use-angle', 'd3d11');
  app.commandLine.appendSwitch('ignore-gpu-blocklist');
  app.commandLine.appendSwitch('disable-gpu-vsync');
  if (process.env.AIR_WIN_DSHOW === '1') {
    // Also disable MediaFoundationVideoCapture → Chromium falls back to DirectShow
    app.commandLine.appendSwitch('disable-features',
      'CalculateNativeWinOcclusion,UseEcoQoSForBackgroundProcess,IntensiveWakeUpThrottling,MediaFoundationD3D11VideoCapture,ZeroCopyVideoCapture,MediaFoundationVideoCapture');
  }
}

let diagDone = false;

function finish(result) {
  if (diagDone) return;
  diagDone = true;
  const output = {
    timestamp: new Date().toISOString(),
    captureBackend: process.env.AIR_WIN_DSHOW === '1' ? 'DirectShow' : 'MediaFoundation',
    platform: process.platform,
    electronVersion: process.versions.electron,
    chromiumVersion: process.versions.chrome,
    nodeVersion: process.versions.node,
    ...result,
  };
  writeFileSync(OUT_FILE, JSON.stringify(output, null, 2), 'utf8');
  console.log('[win-diag] Done →', OUT_FILE);
  console.log(JSON.stringify(output, null, 2));
  app.exit(result.error ? 1 : 0);
}

app.whenReady().then(async () => {
  // Grant camera permission automatically (no user prompt in headless CI)
  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    callback(permission === 'media' || permission === 'camera');
  });
  session.defaultSession.setPermissionCheckHandler((_webContents, permission) =>
    permission === 'media' || permission === 'camera');

  const win = new BrowserWindow({
    width: 320, height: 240,
    show: false,  // headless
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      offscreen: false,
    },
  });

  // Safety timeout — if renderer never replies, record whatever we can
  const timer = setTimeout(() => {
    finish({ error: 'timeout', cameras: [], winCaps: null, winSettings: null, glRenderer: null });
  }, TIMEOUT_MS);

  ipcMain.once('diag-result', (_e, data) => {
    clearTimeout(timer);
    finish(data);
  });

  // Inline renderer HTML: enumerates devices, opens camera, reads caps/settings, probes WebGL
  const html = `<!DOCTYPE html><html><body><script>
    (async () => {
      const result = { cameras: [], winCaps: null, winSettings: null, glRenderer: null, userAgent: navigator.userAgent, platform: navigator.platform };
      try {
        // WebGL2 renderer probe
        const c = document.createElement('canvas');
        const gl = c.getContext('webgl2');
        if (gl) {
          const ext = gl.getExtension('WEBGL_debug_renderer_info');
          result.glRenderer = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'unknown (no ext)';
          result.glVendor   = ext ? gl.getParameter(ext.UNMASKED_VENDOR_WEBGL)   : 'unknown';
        } else { result.glRenderer = 'no-webgl2'; }
      } catch(e) { result.glRenderer = 'error: ' + e.message; }

      try {
        // List all video input devices (labels require a getUserMedia call first on some browsers)
        // First open a stream to unlock labels, then enumerate
        let stream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        } catch(e) { result.getUserMediaError = e.name + ': ' + e.message; }

        const devs = await navigator.mediaDevices.enumerateDevices();
        result.cameras = devs.filter(d => d.kind === 'videoinput').map(d => ({ label: d.label, deviceId: d.deviceId }));

        if (stream) {
          const track = stream.getVideoTracks()[0];
          result.winCaps     = track.getCapabilities?.() ?? null;
          result.winSettings = track.getSettings?.()     ?? null;
          result.camLabel    = track.label;
          result.readyState  = track.readyState;
          track.stop();
        }
      } catch(e) { result.camError = e.name + ': ' + e.message; }

      // Send back to main process via IPC bridge
      window.__diagResult = result;
      // Use electron's ipcRenderer — but we have contextIsolation=true and no preload.
      // Work around: use window.location to pass data via a custom protocol or just
      // expose via console then read from main via executeJavaScript.
      // We'll signal completion via the title.
      document.title = 'DIAG_DONE';
    })();
  <\/script></body></html>`;

  win.webContents.on('page-title-updated', async (e, title) => {
    if (title === 'DIAG_DONE') {
      clearTimeout(timer);
      try {
        const data = await win.webContents.executeJavaScript('window.__diagResult');
        finish(data);
      } catch (err) {
        finish({ error: 'executeJavaScript failed: ' + err.message });
      }
    }
  });

  await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
});

app.on('window-all-closed', () => {
  if (!diagDone) finish({ error: 'window closed before diag complete' });
});
