const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('camtubeDesktop', {
  isElectron: true,
  platform: process.platform,
});
