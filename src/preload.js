/**
 * MultiMap Desktop — Main Window Preload Script (sandboxed)
 * Exposes a minimal, filtered bridge to the main process.
 */

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('multimap', {
  platform: process.platform,
  // https only (also checked in the main process)
  openExternal: (url) => ipcRenderer.invoke('open-external', String(url)),
  writeClipboard: (text) => ipcRenderer.invoke('write-clipboard', String(text)),
  // Nominatim geocoding through the main process (1 request/s, User-Agent identifying the app)
  geocode: (query, limit) => ipcRenderer.invoke('geocode', String(query), Number(limit)),
  // Global shortcuts intercepted by the main process (active even when a map has the focus)
  onShortcut: (callback) => ipcRenderer.on('shortcut', (event, name) => callback(name)),
  onFullScreenChanged: (callback) => ipcRenderer.on('fullscreen-changed', (event, value) => callback(Boolean(value)))
});
