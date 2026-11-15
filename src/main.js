/**
 * MultiMap Desktop — Main Process (Electron)
 * Gestion du cycle de vie de l'application, des sessions WebViews persistantes,
 * des permissions, du verrouillage d'instance unique, du durcissement des webviews
 * et des raccourcis clavier globaux (actifs même quand le focus est dans une carte).
 */

const { app, BrowserWindow, session, ipcMain, Menu, shell, clipboard, net } = require('electron');
const path = require('path');
const { fileURLToPath } = require('url');

// Nom de l'application et dossier de données dédié
app.setName('MultiMap');

// Verrou d'instance unique
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
}

// Accélération matérielle (GPU) ACTIVE par défaut depuis le 15/11/2026 : testée et validée sur les
// 4 cartes WebGL (P3). Elle était coupée auparavant pour contourner un bug graphique jamais documenté.
// En cas de souci d'affichage : « npm run start:cpu » (argument --mm-no-gpu) rend tout par le CPU
// (SwiftShader), plus lent mais sans dépendre du pilote graphique.
const USE_GPU = !process.argv.includes('--mm-no-gpu');
if (!USE_GPU) {
  app.disableHardwareAcceleration();
}

// Journal interne de Chromium limité aux erreurs graves : les « handshake failed ... net_error -100 »
// (connexions fermées par des traceurs / télémétrie des sites, ou bloquées par un filtrage DNS)
// encombraient le terminal sans rien signaler d'utile. Lancer avec --mm-verbose pour tout afficher.
if (!process.argv.includes('--mm-verbose')) {
  app.commandLine.appendSwitch('log-level', '3');
}

// NB : ne jamais réactiver 'ignore-certificate-errors' (désactive toute vérification TLS, y compris
// pour la session Google persistante). Traiter un éventuel cas précis via app.on('certificate-error').

let mainWindow = null;

const WEBVIEW_PRELOAD = path.join(__dirname, 'webview-preload.js');
// Seule page locale autorisée dans une carte : les fonds IGN / Esri (src/tiles/index.html)
const TILE_PAGE = path.join(__dirname, 'tiles', 'index.html');

// User-Agent Chrome cohérent avec le Chromium réellement embarqué (sans le jeton « Electron/x.y »).
// Un UA figé sur une ancienne version est un signal de bot classique (captchas, « navigateur non supporté »).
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

// Cookie de consentement Google « SOCS » (refus/acceptation enregistré), daté du 09/07/2024
// (gws_20240709). Google peut l'invalider : la redirection consent.google.com → continue sert de repli.
const GOOGLE_SOCS_COOKIE = 'CAISHAgBEhJnd3NfMjAyNDA3MDktMF9SQzIaAmZyIAEaBgiA_5qwBg';

// Adresse autorisée pour une carte : https, ou exactement notre page de fonds de carte locale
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

  // Interdire strictement la géolocalisation pour empêcher Google Maps de dériver vers l'IP du FAI
  sess.setPermissionRequestHandler((webContents, permission, callback) => {
    callback(permission === 'fullscreen');
  });
  sess.setPermissionCheckHandler(() => false);

  // Réinitialiser le stockage local de Google Maps pour éviter la persistance du mode Satellite
  sess.clearStorageData({
    origin: 'https://www.google.com',
    storages: ['localstorage', 'websql', 'indexdb']
  }).catch(() => {});

  // Cookie de consentement Google pour éviter la page consent.google.com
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

  // Repli : si Google redirige quand même vers consent.google.com, suivre directement l'URL « continue »
  // (filtre webRequest : seules les requêtes vers consent.google.com passent par ce handler)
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
   Interceptés via before-input-event sur chaque webContents (hôte ET cartes) :
   ils fonctionnent même quand le focus clavier est dans une carte.
   ========================================================================== */
function matchShortcut(input) {
  if (input.type !== 'keyDown') return null;
  const ctrl = input.control || input.meta;
  const key = String(input.key || '');

  if (key === 'F11') return 'toggle-fullscreen';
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
    case 'toggle-fullscreen':
      setFullScreen(!mainWindow.isFullScreen());
      break;
    case 'exit-fullscreen':
      setFullScreen(false);
      break;
    case 'toggle-devtools':
      // DevTools de la carte qui a le focus, ou de l'interface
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

app.on('web-contents-created', (event, contents) => {
  contents.on('before-input-event', (e, input) => {
    const shortcut = matchShortcut(input);
    if (!shortcut) return;
    e.preventDefault();
    handleShortcut(shortcut, contents);
  });

  if (contents.getType() === 'webview') {
    // Popups des sites : ouvertes dans le navigateur externe (https uniquement), jamais dans une
    // BrowserWindow non contrôlée.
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
    title: 'MultiMap Desktop — Multi-Cartes (Google, Bing, Apple, Yandex)',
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

  // Configurer la session par défaut et la session persistante
  configureSession(session.defaultSession);
  configureSession(session.fromPartition('persist:multimap'));

  // Toute webview est créée avec les réglages imposés ici, quels que soient ses attributs HTML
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

  // L'interface elle-même ne doit jamais naviguer ni ouvrir de fenêtre
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isHttpsUrl(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event) => event.preventDefault());

  mainWindow.on('leave-full-screen', () => {
    if (mainWindow) mainWindow.webContents.send('fullscreen-changed', false);
  });

  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

// Si une deuxième instance est lancée, restaurer et mettre au premier plan la fenêtre existante
app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

/* ==========================================================================
   IPC (l'interface tourne en sandbox : shell et clipboard passent par ici)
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
   Géocodage Nominatim (F6), depuis le processus principal pour respecter la politique d'usage :
   - au plus 1 requête par seconde (file d'attente sérialisée) ;
   - User-Agent identifiant l'application (nom générique, aucune donnée personnelle).
   -------------------------------------------------------------------------- */
const NOMINATIM_UA = 'MultiMap-Desktop/1.0 (application personnelle de comparaison de cartes)';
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
    const res = await net.fetch(url, { headers: { 'User-Agent': NOMINATIM_UA, 'Accept-Language': 'fr,en' } });
    if (!res.ok) throw new Error(`Nominatim HTTP ${res.status}`);
    const data = await res.json();
    // On ne renvoie que les champs utiles, typés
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
