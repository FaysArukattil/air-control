const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('air', {
	send: (ev) => ipcRenderer.send('input', ev),
	setReelMode: (m) => ipcRenderer.send('reel-mode', m),
	saveLog: (name, text) => ipcRenderer.invoke('save-log', name, text),
	copyText: (text) => ipcRenderer.invoke('copy-text', text),
	winUnlockCamFps: (opts) => ipcRenderer.invoke('win-unlock-cam-fps', opts),
	setPinned: (v) => ipcRenderer.send('pin', v),
	openExternal: (url) => ipcRenderer.send('open-external', url),
	onToggleTracking: (cb) => ipcRenderer.on('toggle-tracking', () => cb()),
	setTrackingActive: (active) => ipcRenderer.send('tracking-active', !!active),
	perf: (label, extra) => ipcRenderer.send('perf', label, extra),
	getOnboarded: () => ipcRenderer.invoke('onboard-get'),
	setOnboarded: () => ipcRenderer.invoke('onboard-set'),
	onInit: (cb) => ipcRenderer.on('init', (_e, data) => cb(data)), onKnobFailed: (cb) => ipcRenderer.on('knob-failed', (_e, data) => cb(data)),
});