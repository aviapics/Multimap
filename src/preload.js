/**
 * MultiMap Desktop — Main Window Preload Script (sandboxé)
 * Expose un pont minimal et filtré vers le processus principal.
 */

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('multimap', {
  platform: process.platform,
  // https uniquement (vérifié aussi côté processus principal)
  openExternal: (url) => ipcRenderer.invoke('open-external', String(url)),
  writeClipboard: (text) => ipcRenderer.invoke('write-clipboard', String(text)),
  // Géocodage Nominatim via le processus principal (1 requête/s, User-Agent identifiant l'app)
  geocode: (query, limit) => ipcRenderer.invoke('geocode', String(query), Number(limit)),
  // Raccourcis globaux interceptés par le processus principal (actifs même si le focus est dans une carte)
  onShortcut: (callback) => ipcRenderer.on('shortcut', (event, name) => callback(name)),
  onFullScreenChanged: (callback) => ipcRenderer.on('fullscreen-changed', (event, value) => callback(Boolean(value)))
});
