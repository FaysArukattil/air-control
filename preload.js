const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('air', {
	send: (ev) => ipcRenderer.send('input', ev),
	setReelMode: (m) => ipcRenderer.send('reel-mode', m),
	setPinned: (v) => ipcRenderer.send('pin', v),
	onInit: (cb) => ipcRenderer.on('init', (_e, data) => cb(data)),
});
