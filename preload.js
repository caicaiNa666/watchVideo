const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('winctl', {
  minimize: () => ipcRenderer.send('win:minimize'),
  maximize: () => ipcRenderer.send('win:maximize'),
  close: () => ipcRenderer.send('win:close')
});

contextBridge.exposeInMainWorld('seriesApi', {
  scrape: (url) => ipcRenderer.invoke('series:scrape', url)
});
