'use strict';

const { contextBridge, ipcRenderer, webUtils } = require('electron');

const piDesktop = {
  isElectron: true,

  minimize: () => ipcRenderer.invoke('window:minimize'),
  maximize: () => ipcRenderer.invoke('window:maximize'),
  close: () => ipcRenderer.invoke('window:close'),
  togglePin: () => ipcRenderer.invoke('window:toggle-pin'),
  isMaximized: () => ipcRenderer.invoke('window:is-maximized'),

  revealInExplorer: (filePath) => ipcRenderer.invoke('shell:reveal-in-explorer', filePath),
  openPath: (filePath) => ipcRenderer.invoke('shell:open-path', filePath),
  openExternal: (url) => ipcRenderer.invoke('shell:open-external', url),

  pickFiles: (options = {}) => ipcRenderer.invoke('dialog:pick-files', options),
  pickKey: () => ipcRenderer.invoke('dialog:pick-key'),

  getFilePath: (file) => {
    if (!file) return '';
    if (typeof file === 'string') return file;
    try {
      if (webUtils && typeof webUtils.getPathForFile === 'function') {
        const resolved = webUtils.getPathForFile(file);
        if (resolved) return resolved;
      }
    } catch (_) {
      // Fallback to legacy file.path property
    }
    return file.path || '';
  },

  startNativeDrag: (localFilePath) => {
    if (!localFilePath) return;
    ipcRenderer.send('drag:start-native', localFilePath);
  }
};

contextBridge.exposeInMainWorld('piDesktop', piDesktop);
