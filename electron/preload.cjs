const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('desktop', {
  pick: tool => ipcRenderer.invoke('pick', tool),
  run: request => ipcRenderer.invoke('convert', request),
  compressionInfo: () => ipcRenderer.invoke('compression-info'),
  compressionPreview: options => ipcRenderer.invoke('compression-preview', options),
  compressionSave: () => ipcRenderer.invoke('compression-save'),
  watermarkPreview: request => ipcRenderer.invoke('watermark-preview', request),
  watermarkSave: settings => ipcRenderer.invoke('watermark-save', settings),
});
