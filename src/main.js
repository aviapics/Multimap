/**
 * MultiMap Desktop — Main Process (Electron)
 * Handles the life cycle of the app, the persistent webview sessions,
 * the permissions, the single instance lock, the hardening of the webviews
 * and the global keyboard shortcuts (active even when a map has the focus).
 */

const { app, BrowserWindow, session, ipcMain, Menu, shell, clipboard, net } = require('electron');
const path = require('path');
const { fileURLToPath } = require('url');

// App name and dedicated data folder
app.setName('MultiMap');

// Verrou d'instance unique
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
}

// Hardware acceleration (GPU) is ON by default since 2026-11-15: tested and validated on the
// 4 WebGL maps (P3). It used to be off to work around a graphics bug that was never documented.
// In case of display problems, "npm run start:cpu" (--mm-no-gpu argument) renders everything on the CPU
// (SwiftShader): slower, but independent of the graphics driver.
const USE_GPU = !process.argv.includes('--mm-no-gpu');
if (!USE_GPU) {
  app.disableHardwareAcceleration();
}

// Chromium's internal log limited to serious errors: the "handshake failed ... net_error -100" lines
// (connections closed by the sites' trackers / telemetry, or blocked by DNS filtering)
// flooded the terminal without reporting anything useful. Start with --mm-verbose to see everything.
if (!process.argv.includes('--mm-verbose')) {
  app.commandLine.appendSwitch('log-level', '3');
}

// NB: never enable 'ignore-certificate-errors' again (it disables all TLS verification, including
// for the persistent Google session). Handle a specific case through app.on('certificate-error').

let mainWindow = null;
let helpWindow = null;

const WEBVIEW_PRELOAD = path.join(__dirname, 'webview-preload.js');
// The only local page allowed in a map: the IGN / Esri base maps (src/tiles/index.html)
const TILE_PAGE = path.join(__dirname, 'tiles', 'index.html');

// Chrome User-Agent consistent with the Chromium really embedded (without the "Electron/x.y" token).
// A UA frozen on an old version is a classic bot signal (captchas, "unsupported browser").
function buildUserAgent() {
  const chromeMajor = String(process.versions.chrome || '').split('.')[0] || '140';
  const platform = {
    win32: 'Windows NT 10.0; Win64; x64',
    darwin: 'Macintosh; Intel Mac OS X 10_15_7',
    linux: 'X11; Linux x86_64'
  }[process.platform] || 'Windows NT 10.0; Win64; x64';
  return `Mozilla/5.0 (${platform}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeMajor}.0.0.0 Safari/537.36`;
}
const USER_AGENT = buildUserAgent();

// Google "SOCS" consent cookie (refusal/acceptance recorded), dated 2024-07-09
// (gws_20240709). Google can invalidate it: the consent.google.com → continue redirection is the fallback.
const GOOGLE_SOCS_COOKIE = 'CAISHAgBEhJnd3NfMjAyNDA3MDktMF9SQzIaAmZyIAEaBgiA_5qwBg';

// Address allowed for a map: https, or exactly our local base map page
function isAllowedWebviewSrc(src) {
  if (isHttpsUrl(src)) return true;
  try {
    const u = new URL(src);
    if (u.protocol !== 'file:') return false;
    const file = path.normalize(fileURLToPath(u));
    return file.toLowerCase() === path.normalize(TILE_PAGE).toLowerCase();
  } catch (e) {
    return false;
  }
}

function isHttpsUrl(url) {
  try {
    return new URL(url).protocol === 'https:';
  } catch (e) {
    return false;
  }
}

function configureSession(sess) {
  sess.setUserAgent(USER_AGENT);

  // Strictly deny geolocation, so that Google Maps does not drift to the ISP's IP location
  sess.setPermissionRequestHandler((webContents, permission, callback) => {
    callback(permission === 'fullscreen');
  });
  sess.setPermissionCheckHandler(() => false);

  // Clear the local storage of Google Maps, so that the Satellite mode does not persist
  sess.clearStorageData({
    origin: 'https://www.google.com',
    storages: ['localstorage', 'websql', 'indexdb']
  }).catch(() => {});

  // Google consent cookie, to avoid the consent.google.com page
  sess.cookies.set({
    url: 'https://www.google.com',
    name: 'SOCS',
    value: GOOGLE_SOCS_COOKIE,
    domain: '.google.com',
    path: '/',
    secure: true,
    httpOnly: false,
    expirationDate: Math.floor(Date.now() / 1000) + 315360000
  }).catch(() => {});

  // Fallback: if Google still redirects to consent.google.com, follow the "continue" URL directly
  // (webRequest filter: only requests to consent.google.com go through this handler)
  sess.webRequest.onBeforeRequest({ urls: ['*://consent.google.com/*'] }, (details, callback) => {
    try {
      const continueUrl = new URL(details.url).searchParams.get('continue');
      if (continueUrl && isHttpsUrl(continueUrl)) {
        return callback({ redirectURL: continueUrl });
      }
    } catch (e) {}
    callback({});
  });
}

/* ==========================================================================
   RACCOURCIS CLAVIER GLOBAUX
   Intercepted through before-input-event on each webContents (host AND maps):
   they work even when a map has the keyboard focus.
   ========================================================================== */
function matchShortcut(input) {
  if (input.type !== 'keyDown') return null;
  const ctrl = input.control || input.meta;
  const key = String(input.key || '');

  // Holding the key down must not switch back and forth
  if (key === 'F1') return input.isAutoRepeat ? null : 'toggle-help';
  if (key === 'F11') return input.isAutoRepeat ? null : 'toggle-fullscreen';
  if (key === 'F12') return 'toggle-devtools';
  if (key === 'Escape' && mainWindow && mainWindow.isFullScreen()) return 'exit-fullscreen';
  if (ctrl && !input.alt && !input.shift) {
    if (key.toLowerCase() === 'k') return 'focus-search';
    if (key.toLowerCase() === 'l') return 'toggle-logs';
    if (/^[1-9]$/.test(key)) return `tab-${key}`;
  }
  return null;
}

function handleShortcut(name, sourceContents) {
  if (!mainWindow) return;
  switch (name) {
    case 'toggle-help':
      toggleHelp();
      break;
    case 'toggle-fullscreen':
      setFullScreen(!mainWindow.isFullScreen());
      break;
    case 'exit-fullscreen':
      setFullScreen(false);
      break;
    case 'toggle-devtools':
      // DevTools of the map that has the focus, or of the interface
      sourceContents.toggleDevTools();
      break;
    default:
      mainWindow.webContents.send('shortcut', name);
  }
}

function setFullScreen(value) {
  if (!mainWindow) return;
  mainWindow.setFullScreen(value);
  mainWindow.webContents.send('fullscreen-changed', value);
}

// Help page (F1), in its own window: it stays above the maps, full screen included
function toggleHelp() {
  if (helpWindow) {
    helpWindow.close();
    return;
  }
  helpWindow = new BrowserWindow({
    parent: mainWindow,
    width: 960,
    height: 760,
    minWidth: 480,
    minHeight: 400,
    minimizable: false,
    fullscreenable: false,
    title: 'MultiMap help',
    backgroundColor: '#0a0e17',
    icon: path.join(__dirname, 'icon.png'),
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true }
  });
  lockNavigation(helpWindow.webContents);
  helpWindow.on('closed', () => { helpWindow = null; });
  helpWindow.loadFile(path.join(__dirname, 'help', 'index.html'));
}

// Our own pages must never navigate nor open a window: links go to the external browser
function lockNavigation(contents) {
  contents.setWindowOpenHandler(({ url }) => {
    if (isHttpsUrl(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  contents.on('will-navigate', (event) => event.preventDefault());
}

app.on('web-contents-created', (event, contents) => {
  contents.on('before-input-event', (e, input) => {
    // In the help window, F1 and Esc close it, and the shortcuts of the maps do nothing
    if (helpWindow && contents === helpWindow.webContents) {
      if (input.type === 'keyDown' && !input.isAutoRepeat && (input.key === 'F1' || input.key === 'Escape')) {
        e.preventDefault();
        helpWindow.close();
      }
      return;
    }
    const shortcut = matchShortcut(input);
    if (!shortcut) return;
    e.preventDefault();
    handleShortcut(shortcut, contents);
  });

  if (contents.getType() === 'webview') {
    // Popups of the sites: opened in the external browser (https only), never in an
    // uncontrolled BrowserWindow.
    contents.setWindowOpenHandler(({ url }) => {
      if (isHttpsUrl(url)) shell.openExternal(url);
      return { action: 'deny' };
    });
  }
});

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1024,
    minHeight: 680,
    title: 'MultiMap Desktop — synchronized maps',
    backgroundColor: '#0a0e17',
    icon: path.join(__dirname, 'icon.png'),
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webviewTag: true,
      preload: path.join(__dirname, 'preload.js')
    }
  });

  Menu.setApplicationMenu(null);

  // Configure the default session and the persistent session
  configureSession(session.defaultSession);
  configureSession(session.fromPartition('persist:multimap'));

  // Every webview is created with the settings enforced here, whatever its HTML attributes
  mainWindow.webContents.on('will-attach-webview', (event, webPreferences, params) => {
    delete webPreferences.preloadURL;
    webPreferences.preload = WEBVIEW_PRELOAD;
    webPreferences.nodeIntegration = false;
    webPreferences.nodeIntegrationInSubFrames = false;
    webPreferences.contextIsolation = true;

    if (!isAllowedWebviewSrc(params.src)) {
      event.preventDefault();
    }
  });

  lockNavigation(mainWindow.webContents);

  mainWindow.on('leave-full-screen', () => {
    if (mainWindow) mainWindow.webContents.send('fullscreen-changed', false);
  });

  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

// If a second instance is started, restore the existing window and bring it to the front
app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

/* ==========================================================================
   IPC (the interface is sandboxed: shell and clipboard go through here)
   ========================================================================== */
ipcMain.handle('open-external', (event, url) => {
  if (!isHttpsUrl(url)) return false;
  shell.openExternal(url);
  return true;
});

ipcMain.handle('write-clipboard', (event, text) => {
  clipboard.writeText(String(text));
  return true;
});

/* --------------------------------------------------------------------------
   Nominatim geocoding (F6), from the main process to comply with the usage policy:
   - at most 1 request per second (serialized queue);
   - User-Agent identifying the app (generic name, no personal data).
   -------------------------------------------------------------------------- */
const NOMINATIM_UA = 'MultiMap-Desktop/1.0 (personal map comparison app)';
const NOMINATIM_MIN_INTERVAL_MS = 1100;
let nominatimQueue = Promise.resolve();
let nominatimLastAt = 0;

ipcMain.handle('geocode', (event, query, limit) => {
  const q = String(query || '').trim().slice(0, 200);
  const n = Math.max(1, Math.min(10, Number(limit) || 5));
  if (q.length < 2) return [];

  const run = async () => {
    const wait = nominatimLastAt + NOMINATIM_MIN_INTERVAL_MS - Date.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    nominatimLastAt = Date.now();
    const url = `https://nominatim.openstreetmap.org/search?format=json&limit=${n}&q=${encodeURIComponent(q)}`;
    const res = await net.fetch(url, { headers: { 'User-Agent': NOMINATIM_UA, 'Accept-Language': 'en' } });
    if (!res.ok) throw new Error(`Nominatim HTTP ${res.status}`);
    const data = await res.json();
    // Only the useful fields are returned, with their types
    return (Array.isArray(data) ? data : []).map((item) => ({
      display_name: String(item.display_name || ''),
      lat: Number(item.lat),
      lon: Number(item.lon)
    })).filter((item) => Number.isFinite(item.lat) && Number.isFinite(item.lon));
  };

  const result = nominatimQueue.then(run, run);
  nominatimQueue = result.catch(() => {});
  return result;
});

app.whenReady().then(() => {
  if (gotTheLock) {
    createWindow();
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0 && gotTheLock) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
