const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('air', {
	send: (ev) => ipcRenderer.send('input', ev),
	setReelMode: (m) => ipcRenderer.send('reel-mode', m),
	saveLog: (name, text) => ipcRenderer.invoke('save-log', name, text),
	setPinned: (v) => ipcRenderer.send('pin', v),
	openExternal: (url) => ipcRenderer.send('open-external', url),
	onInit: (cb) => ipcRenderer.on('init', (_e, data) => cb(data)),
});
