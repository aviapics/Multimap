/**
 * MultiMap Desktop — Main Window Preload Script
 * Expose les utilitaires sécurisés et le chemin absolu du preload des webviews
 */

const { contextBridge, ipcRenderer, shell, clipboard } = require('electron');
const path = require('path');

contextBridge.exposeInMainWorld('multimap', {
  platform: process.platform,
  webviewPreloadPath: path.join(__dirname, 'webview-preload.js'),
  openExternal: (url) => shell.openExternal(url),
  writeClipboard: (text) => clipboard.writeText(text),
  minimizeWindow: () => ipcRenderer.send('window-minimize'),
  maximizeWindow: () => ipcRenderer.send('window-maximize'),
  closeWindow: () => ipcRenderer.send('window-close'),
  toggleDevTools: () => ipcRenderer.send('toggle-devtools')
});
