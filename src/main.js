/**
 * MultiMap Desktop — Main Process (Electron)
 * Gestion du cycle de vie de l'application, des sessions WebViews persistantes,
 * des permissions, du verrouillage d'instance unique et de la désactivation de l'accélération matérielle.
 */

const { app, BrowserWindow, session, ipcMain, Menu } = require('electron');
const path = require('path');

// Nom de l'application et dossier de données dédié
app.setName('MultiMap');

// Verrou d'instance unique
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
}

app.disableHardwareAcceleration();

// NB : ne jamais réactiver 'ignore-certificate-errors' (désactive toute vérification TLS, y compris
// pour la session Google persistante). Traiter un éventuel cas précis via app.on('certificate-error').

let mainWindow = null;

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

function configureSession(sess) {
  sess.setUserAgent(USER_AGENT);

  // Interdire strictement la géolocalisation pour empêcher Google Maps de dériver vers l'IP du FAI (Lyon)
  sess.setPermissionRequestHandler((webContents, permission, callback) => {
    if (permission === 'geolocation') {
      return callback(false);
    }
    if (permission === 'fullscreen') {
      return callback(true);
    }
    return callback(false);
  });

  sess.setPermissionCheckHandler((webContents, permission) => {
    if (permission === 'geolocation') {
      return false;
    }
    return false;
  });

  // Réinitialiser le stockage local de Google Maps pour éviter la persistance du mode Satellite
  sess.clearStorageData({
    origin: 'https://www.google.com',
    storages: ['localstorage', 'websql', 'indexdb']
  }).catch(() => {});

  // Injection du cookie de consentement Google SOCS pour contourner la page consent.google.com
  sess.cookies.set({
    url: 'https://www.google.com',
    name: 'SOCS',
    value: 'CAISHAgBEhJnd3NfMjAyNDA3MDktMF9SQzIaAmZyIAEaBgiA_5qwBg',
    domain: '.google.com',
    path: '/',
    secure: true,
    httpOnly: false,
    expirationDate: Math.floor(Date.now() / 1000) + 315360000
  }).catch(() => {});

  // Forcer le cookie de consentement dans les en-têtes HTTP de chaque requête
  sess.webRequest.onBeforeSendHeaders((details, callback) => {
    const requestHeaders = { ...details.requestHeaders };
    if (details.url.includes('.google.')) {
      const cookieStr = requestHeaders['Cookie'] || requestHeaders['cookie'] || '';
      if (!cookieStr.includes('SOCS=')) {
        requestHeaders['Cookie'] = (cookieStr ? cookieStr + '; ' : '') + 'SOCS=CAISHAgBEhJnd3NfMjAyNDA3MDktMF9SQzIaAmZyIAEaBgiA_5qwBg';
      }
    }
    callback({ cancel: false, requestHeaders });
  });

  // Si Google tente quand même de rediriger vers consent.google.com, rediriger automatiquement vers l'URL continue
  sess.webRequest.onBeforeRequest((details, callback) => {
    if (details.url.includes('consent.google.com') && details.url.includes('continue=')) {
      try {
        const urlObj = new URL(details.url);
        const continueUrl = urlObj.searchParams.get('continue');
        if (continueUrl) {
          return callback({ redirectURL: continueUrl });
        }
      } catch (e) {}
    }
    callback({ cancel: false });
  });

  // Suppression des en-têtes anti-intégration pour autoriser l'affichage
  sess.webRequest.onHeadersReceived((details, callback) => {
    const responseHeaders = { ...details.responseHeaders };

    delete responseHeaders['x-frame-options'];
    delete responseHeaders['X-Frame-Options'];

    if (responseHeaders['content-security-policy']) {
      responseHeaders['content-security-policy'] = responseHeaders['content-security-policy'].map((csp) =>
        csp.replace(/frame-ancestors[^;]+;?/gi, '')
      );
    }

    callback({ cancel: false, responseHeaders });
  });
}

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
      webviewTag: true,
      preload: path.join(__dirname, 'preload.js'),
      sandbox: false
    }
  });

  Menu.setApplicationMenu(null);

  // Configurer la session par défaut et la session persistante
  configureSession(session.defaultSession);
  configureSession(session.fromPartition('persist:multimap'));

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

// IPC Window Controls
ipcMain.on('window-minimize', () => {
  if (mainWindow) mainWindow.minimize();
});

ipcMain.on('window-maximize', () => {
  if (!mainWindow) return;
  if (mainWindow.isMaximized()) {
    mainWindow.unmaximize();
  } else {
    mainWindow.maximize();
  }
});

ipcMain.on('window-close', () => {
  if (mainWindow) mainWindow.close();
});

ipcMain.on('toggle-devtools', () => {
  if (mainWindow) mainWindow.webContents.toggleDevTools();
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
