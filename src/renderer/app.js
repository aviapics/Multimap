/**
 * MultiMap Desktop — Client Application Controller
 * Gère l'orchestration des WebViews cartographiques, la détection des mouvements,
 * l'anti-boucle infinie (Mutex), le géocodage, la synchronisation des couches
 * et le journal des événements en temps réel (Event Log).
 */

// État Global de l'Application
const state = {
  lat: 48.8584,
  lng: 2.2945,
  zoom: 16,
  layer: 'map', // 'map' | 'satellite'
  isSyncActive: true,
  currentLayout: 'grid-4', // 'single' | 'split-v' | 'split-h' | 'grid-4'
  activeTabId: 'google',
  lastInteractedProvider: null,
  crosshairVisible: false,
  duoPanes: loadDuoPanes(), // cartes affichées dans les modes Duo (F2), dans l'ordre des emplacements
  logs: [],
  logFilter: 'all',
  autoScrollLogs: true,
  isLogsOpen: false
};

// Références DOM
const elements = {
  viewsContainer: document.getElementById('viewsContainer'),
  tabsNav: document.getElementById('tabsNav'),
  coordsDisplay: document.getElementById('coordsDisplay'),
  zoomDisplay: document.getElementById('zoomDisplay'),
  coordsPill: document.getElementById('coordsPill'),
  copyTooltip: document.getElementById('copyTooltip'),
  btnLayerMap: document.getElementById('btnLayerMap'),
  btnLayerSatellite: document.getElementById('btnLayerSatellite'),
  btnToggleSync: document.getElementById('btnToggleSync'),
  syncStatusText: document.getElementById('syncStatusText'),
  btnToggleCrosshair: document.getElementById('btnToggleCrosshair'),
  globalSearchInput: document.getElementById('globalSearchInput'),
  searchResultsDropdown: document.getElementById('searchResultsDropdown'),
  searchSpinner: document.getElementById('searchSpinner'),
  btnBookmarksMenu: document.getElementById('btnBookmarksMenu'),
  bookmarksDropdown: document.getElementById('bookmarksDropdown'),
  bookmarksList: document.getElementById('bookmarksList'),
  btnAddBookmark: document.getElementById('btnAddBookmark'),
  bookmarkAddForm: document.getElementById('bookmarkAddForm'),
  bookmarkNameInput: document.getElementById('bookmarkNameInput'),
  btnReloadAll: document.getElementById('btnReloadAll'),
  btnToggleLogs: document.getElementById('btnToggleLogs'),
  logsDrawer: document.getElementById('logsDrawer'),
  logsBody: document.getElementById('logsBody'),
  logCounter: document.getElementById('logCounter'),
  logBadge: document.getElementById('logBadge'),
  logFilterSelect: document.getElementById('logFilterSelect'),
  btnClearLogs: document.getElementById('btnClearLogs'),
  btnCopyLogs: document.getElementById('btnCopyLogs'),
  btnToggleAutoScroll: document.getElementById('btnToggleAutoScroll'),
  btnCloseLogs: document.getElementById('btnCloseLogs'),
  syncToast: document.getElementById('syncToast'),
  toastMessage: document.getElementById('toastMessage')
};

/* --------------------------------------------------------------------------
   Choix des cartes en mode Duo (F2), mémorisé entre les sessions
   -------------------------------------------------------------------------- */
function loadDuoPanes() {
  const fallback = ['google', 'bing'];
  try {
    const saved = JSON.parse(localStorage.getItem('multimap_duo_panes'));
    const ids = PROVIDERS.map((p) => p.id);
    if (Array.isArray(saved) && saved.length === 2 && saved[0] !== saved[1] && saved.every((id) => ids.includes(id))) {
      return saved;
    }
  } catch (e) {}
  return fallback;
}

function saveDuoPanes() {
  try {
    localStorage.setItem('multimap_duo_panes', JSON.stringify(state.duoPanes));
  } catch (e) {}
}

// Affiche la carte newId à l'emplacement Duo occupé jusqu'ici par currentId (échange si déjà affichée)
function assignDuoSlot(currentId, newId) {
  if (currentId === newId) return;
  const slot = state.duoPanes.indexOf(currentId);
  if (slot < 0) return;
  const otherSlot = state.duoPanes.indexOf(newId);
  if (otherSlot >= 0) state.duoPanes[otherSlot] = currentId;
  state.duoPanes[slot] = newId;
  saveDuoPanes();
  logEvent('system', 'DUO_SELECT', `Mode Duo : <strong>${state.duoPanes.join(' + ')}</strong>`);
  updatePanesVisibility();
}

// Registre des WebViews créées : id -> DOMElement
const webviews = new Map();

// Dernière vue connue de chaque panneau : id -> { lat, lng, zoom, layer }
// Sert à resynchroniser un panneau qui redevient visible (B3).
const lastAppliedView = new Map();

function snapshotView() {
  return { lat: state.lat, lng: state.lng, zoom: state.zoom, layer: state.layer };
}

function viewDiffersFromState(view) {
  if (!view) return true;
  return Math.abs(view.lat - state.lat) > 1e-7
    || Math.abs(view.lng - state.lng) > 1e-7
    || Math.abs(view.zoom - state.zoom) > 0.01
    || view.layer !== state.layer;
}

/* --------------------------------------------------------------------------
   Verrou anti-écho par carte, basé sur la valeur attendue (B5)
   Quand on envoie une vue à une carte, elle passe « en attente » : tant que l'URL
   qu'elle remonte ne correspond pas à la vue envoyée, on l'ignore (URL intermédiaires
   pendant le rechargement). L'attente se termine dès que l'écho attendu arrive,
   dès que l'utilisateur interagit avec cette carte, ou au bout de PENDING_TIMEOUT_MS.
   -------------------------------------------------------------------------- */
const PENDING_TIMEOUT_MS = 4000;
const pendingSync = new Map(); // id -> { view, until }

function markPending(providerId) {
  const view = snapshotView();
  view.zoom = Math.round(view.zoom); // getUrl arrondit le zoom : c'est ce que la carte affichera
  pendingSync.set(providerId, { view, until: Date.now() + PENDING_TIMEOUT_MS });
}

// Une vue remontée correspond-elle (à quelques pixels près) à la vue attendue ?
// La couche n'est pas comparée : certains sites réécrivent ou retirent ce paramètre.
function matchesExpectedView(parsed, expected) {
  const zoom = Math.min(parsed.zoom || expected.zoom, expected.zoom);
  const coordTol = Math.max(0.0002, 360 / Math.pow(2, zoom + 6));
  const lngDiff = MultiMapGeo.lngDistance(parsed.lng, expected.lng);
  return Math.abs(parsed.lat - expected.lat) <= coordTol
    && lngDiff <= coordTol
    && (!parsed.zoom || Math.abs(parsed.zoom - expected.zoom) <= 0.6);
}

// Signets préconfigurés
const DEFAULT_BOOKMARKS = [
  { name: 'Tour Eiffel, Paris', lat: 48.8584, lng: 2.2945, zoom: 16 },
  { name: 'Mont-Saint-Michel, France', lat: 48.6360, lng: -1.5115, zoom: 16 },
  { name: 'Times Square, New York', lat: 40.7580, lng: -73.9855, zoom: 16 },
  { name: 'Shibuya Crossing, Tokyo', lat: 35.6595, lng: 139.7005, zoom: 17 },
  { name: 'Pyramides de Gizeh, Égypte', lat: 29.9792, lng: 31.1342, zoom: 16 },
  { name: 'Grand Canyon, États-Unis', lat: 36.0544, lng: -112.1401, zoom: 14 }
];

let bookmarks = [];
let isStartupGracePeriod = true;

/* ==========================================================================
   INITIALISATION
   ========================================================================== */
function isPaneVisible(providerId) {
  const pane = document.getElementById(`pane-${providerId}`);
  if (!pane) return false;
  return !pane.classList.contains('hidden-pane');
}

function init() {
  loadBookmarks();
  buildTabs();
  buildPanes();
  setupEventListeners();
  updateCoordsUI();
  updateLayoutUI();

  // Fin de la période de stabilisation initiale après 2,5s
  setTimeout(() => {
    isStartupGracePeriod = false;
    logEvent('system', 'STARTUP_READY', 'Période de stabilisation initiale terminée. Synchronisation active.');
  }, 2500);

  // Filet de sécurité unique : polling hôte via getURL() (reflète aussi pushState/replaceState).
  // Les événements did-navigate* restent la source principale (voir attachWebviewEvents).
  setInterval(() => {
    if (isStartupGracePeriod || !state.isSyncActive) return;

    PROVIDERS.forEach((p) => {
      if (!isPaneVisible(p.id)) return;
      const wv = webviews.get(p.id);
      if (!wv || typeof wv.getURL !== 'function') return;
      try {
        onGuestUrl(p, wv.getURL());
      } catch (err) {}
    });
  }, 250);

  logEvent('system', 'INIT', `MultiMap Desktop initialisé — grille 4 cartes à Paris [${state.lat}, ${state.lng}].`);
}

/* ==========================================================================
   CONSOLE / JOURNAL DES ÉVÉNEMENTS (LOG SYSTEM)
   ========================================================================== */
const MAX_LOGS = 500;

/**
 * Ajoute une entrée au journal. `message` est du HTML : toute donnée externe
 * (recherche, Nominatim, URL, nom de favori) doit y être passée par escapeHtml().
 */
function logEvent(source, action, message) {
  const now = new Date();
  const timeStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}.${String(now.getMilliseconds()).padStart(3, '0')}`;

  const entry = {
    id: Date.now() + Math.random(),
    time: timeStr,
    source,
    action,
    message
  };

  state.logs.push(entry);
  if (state.logs.length > MAX_LOGS) {
    state.logs.shift();
  }

  // Mettre à jour les badges compteurs
  const count = state.logs.length;
  if (elements.logCounter) elements.logCounter.textContent = count;
  if (elements.logBadge) elements.logBadge.textContent = `${count} événement${count > 1 ? 's' : ''}`;

  // Affichage immédiat seulement si la console est ouverte (sinon reconstruite à l'ouverture, B7)
  if (state.isLogsOpen && (state.logFilter === 'all' || state.logFilter === source)) {
    appendLogToDom(entry);
  }
}

function appendLogToDom(entry) {
  if (!elements.logsBody) return;
  const emptyState = elements.logsBody.querySelector('.log-empty-state');
  if (emptyState) {
    emptyState.remove();
  }

  const row = document.createElement('div');
  row.className = 'log-entry';
  row.dataset.source = entry.source;
  row.innerHTML = `
    <span class="log-time">${entry.time}</span>
    <span class="log-tag ${entry.source}">${entry.source}</span>
    <span class="log-action">[${entry.action}]</span>
    <span class="log-msg">${entry.message}</span>
  `;

  elements.logsBody.appendChild(row);

  // Le DOM ne garde jamais plus de MAX_LOGS lignes (B7)
  while (elements.logsBody.childElementCount > MAX_LOGS) {
    elements.logsBody.firstElementChild.remove();
  }

  if (state.autoScrollLogs) {
    elements.logsBody.scrollTop = elements.logsBody.scrollHeight;
  }
}

function refreshLogsView() {
  if (!elements.logsBody) return;
  elements.logsBody.innerHTML = '';
  const filtered = state.logFilter === 'all'
    ? state.logs
    : state.logs.filter((l) => l.source === state.logFilter);

  if (filtered.length === 0) {
    elements.logsBody.innerHTML = '<div class="log-empty-state">Aucun événement enregistré pour ce filtre.</div>';
    return;
  }

  filtered.forEach(appendLogToDom);
}

function toggleLogsDrawer() {
  state.isLogsOpen = !state.isLogsOpen;
  elements.logsDrawer.classList.toggle('collapsed', !state.isLogsOpen);
  elements.btnToggleLogs.classList.toggle('active', state.isLogsOpen);
  if (state.isLogsOpen) refreshLogsView();
  if (state.isLogsOpen && state.autoScrollLogs && elements.logsBody) {
    elements.logsBody.scrollTop = elements.logsBody.scrollHeight;
  }
}

function clearAllLogs() {
  state.logs = [];
  if (elements.logCounter) elements.logCounter.textContent = '0';
  if (elements.logBadge) elements.logBadge.textContent = '0 événements';
  if (elements.logsBody) {
    elements.logsBody.innerHTML = '<div class="log-empty-state">Console vidée. En attente des prochains événements...</div>';
  }
  showToast('Journal des logs effacé');
}

function copyTextSafely(text, successMessage = 'Copié dans le presse-papier !') {
  if (window.multimap && typeof window.multimap.writeClipboard === 'function') {
    window.multimap.writeClipboard(text).then(() => {
      if (successMessage) showToast(successMessage);
    }).catch(() => fallbackCopyText(text, successMessage));
    return true;
  }

  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    navigator.clipboard.writeText(text).then(() => {
      if (successMessage) showToast(successMessage);
    }).catch(() => {
      fallbackCopyText(text, successMessage);
    });
    return true;
  }

  fallbackCopyText(text, successMessage);
  return true;
}

function fallbackCopyText(text, successMessage) {
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    ta.style.top = '-9999px';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const successful = document.execCommand('copy');
    document.body.removeChild(ta);
    if (successful && successMessage) {
      showToast(successMessage);
    }
  } catch (err) {
    showToast('Erreur lors de la copie');
  }
}

// DOMParser produit un document inerte : aucun script ni chargement d'image n'est déclenché
function htmlToText(html) {
  return new DOMParser().parseFromString(String(html), 'text/html').body.textContent || '';
}

function copyAllLogsToClipboard() {
  if (state.logs.length === 0) {
    showToast('Aucun log à copier');
    return;
  }

  const text = state.logs
    .map((l) => `[${l.time}] [${l.source.toUpperCase()}] [${l.action}] ${htmlToText(l.message)}`)
    .join('\n');

  copyTextSafely(text, `${state.logs.length} logs copiés dans le presse-papier !`);
}

/* ==========================================================================
   CONSTRUCTION DE L'INTERFACE
   ========================================================================== */
function buildTabs() {
  elements.tabsNav.innerHTML = '';
  PROVIDERS.forEach((p) => {
    const btn = document.createElement('button');
    btn.className = `tab-btn ${p.id === state.activeTabId ? 'active' : ''}`;
    btn.dataset.id = p.id;
    btn.innerHTML = `
      <span class="tab-indicator"></span>
      <span class="tab-icon">${p.icon}</span>
      <span class="tab-name">${p.name}</span>
    `;
    btn.addEventListener('click', () => switchActiveTab(p.id));
    elements.tabsNav.appendChild(btn);
  });
}

function buildPanes() {
  elements.viewsContainer.innerHTML = '';
  webviews.clear();

  PROVIDERS.forEach((p, index) => {
    const pane = document.createElement('div');
    pane.className = `map-pane ${index !== 0 ? 'hidden-pane' : ''}`;
    pane.id = `pane-${p.id}`;
    pane.dataset.providerId = p.id;

    // Barre d'outils individuelle pour chaque panneau en mode grille
    const toolbar = document.createElement('div');
    toolbar.className = 'pane-toolbar';
    toolbar.innerHTML = `
      <div class="pane-title-group">
        <span>${p.icon}</span>
        <strong class="pane-title-name">${p.name}</strong>
        <select class="pane-provider-select" title="Choisir la carte affichée dans ce panneau">
          ${PROVIDERS.map((o) => `<option value="${o.id}"${o.id === p.id ? ' selected' : ''}>${o.icon} ${o.name}</option>`).join('')}
        </select>
      </div>
      <div class="pane-actions">
        <button class="pane-btn btn-pane-reload" title="Recharger cette carte">🔄</button>
        <button class="pane-btn btn-pane-external" title="Ouvrir dans le navigateur externe">↗</button>
      </div>
    `;

    // Conteneur de la WebView
    const webviewWrapper = document.createElement('div');
    webviewWrapper.className = 'pane-webview-wrapper';

    const wv = document.createElement('webview');
    wv.id = `wv-${p.id}`;
    wv.setAttribute('allowpopups', 'true');
    wv.setAttribute('partition', 'persist:multimap');

    // URL initiale générée
    const initialUrl = p.getUrl(state.lat, state.lng, state.zoom, state.layer);
    wv.src = initialUrl;
    lastAppliedView.set(p.id, snapshotView());

    // Écoute des événements de la WebView
    attachWebviewEvents(wv, p);

    // Réticule propre au panneau, centré sur la webview (affiché via .show-crosshair sur le conteneur)
    const crosshair = document.createElement('div');
    crosshair.className = 'crosshair-overlay';
    crosshair.innerHTML = '<div class="crosshair-circle"></div><div class="crosshair-line h"></div><div class="crosshair-line v"></div>';

    webviewWrapper.appendChild(wv);
    webviewWrapper.appendChild(crosshair);
    pane.appendChild(toolbar);
    pane.appendChild(webviewWrapper);
    elements.viewsContainer.appendChild(pane);

    webviews.set(p.id, wv);

    // Le panneau maître est désigné uniquement par l'IPC 'user-interaction' du preload invité
    // (pointerdown / wheel / keydown dans la carte). Un simple survol ne suffit plus (B6) ;
    // les événements souris au-dessus d'une <webview> ne remontent de toute façon pas au DOM hôte.

    // Choix de la carte de ce panneau en mode Duo (le select revient sur ce panneau : c'est
    // l'autre panneau qui prend sa place)
    const providerSelect = toolbar.querySelector('.pane-provider-select');
    providerSelect.addEventListener('change', () => {
      const newId = providerSelect.value;
      providerSelect.value = p.id;
      assignDuoSlot(p.id, newId);
    });

    // Boutons de toolbar du pane
    toolbar.querySelector('.btn-pane-reload').addEventListener('click', () => {
      wv.reload();
      logEvent(p.id, 'RELOAD', `Rechargement manuel demandé pour ${p.name}.`);
    });

    toolbar.querySelector('.btn-pane-external').addEventListener('click', () => {
      const currentUrl = wv.getURL ? wv.getURL() : p.getUrl(state.lat, state.lng, state.zoom, state.layer);
      logEvent(p.id, 'EXTERNAL_OPEN', `Ouverture externe de ${p.name} : ${escapeHtml(currentUrl)}`);
      if (window.multimap && window.multimap.openExternal) {
        window.multimap.openExternal(currentUrl);
      }
    });
  });
}

/* ==========================================================================
   GESTION DES ÉVÉNEMENTS DES WEBVIEWS (SYNCHRONISATION)
   ========================================================================== */
function attachWebviewEvents(wv, provider) {
  // 1. Interaction réelle de l'utilisateur dans la carte : elle devient maître,
  //    et une éventuelle attente d'écho sur cette carte est levée.
  wv.addEventListener('ipc-message', (event) => {
    if (event.channel === 'user-interaction') {
      state.lastInteractedProvider = provider.id;
      pendingSync.delete(provider.id);
      onGesturePhase(provider.id, event.args[0]);
    }
  });

  // 2. Navigations internes (pushState / replaceState / hash) et navigations complètes.
  //    Électron les émet nativement : plus besoin de hooker history dans la page.
  wv.addEventListener('did-navigate-in-page', (event) => {
    if (event.isMainFrame === false) return;
    onGuestUrl(provider, event.url);
  });
  wv.addEventListener('did-navigate', (event) => {
    onGuestUrl(provider, event.url);
  });

  // À chaque chargement de page : CSS, script et bannières de consentement propres au fournisseur
  wv.addEventListener('dom-ready', () => applyGuestCustomizations(wv, provider));

  wv.addEventListener('did-finish-load', () => {
    logEvent(provider.id, 'LOAD_COMPLETE', `Service <strong>${provider.name}</strong> chargé et opérationnel.`);
  });
}

function applyGuestCustomizations(wv, provider) {
  if (provider.guestCss) {
    wv.insertCSS(provider.guestCss).catch(() => {});
  }
  if (provider.guestScript) {
    wv.executeJavaScript(provider.guestScript).catch(() => {});
  }
  if (Array.isArray(provider.consentSelectors) && provider.consentSelectors.length > 0) {
    // Clique le premier bouton trouvé, toutes les 400 ms pendant 6 s au plus
    wv.executeJavaScript(`
      (function() {
        const selectors = ${JSON.stringify(provider.consentSelectors)};
        let tries = 0;
        const timer = setInterval(() => {
          if (++tries > 15) return clearInterval(timer);
          for (const sel of selectors) {
            try {
              const btn = document.querySelector(sel);
              if (btn && typeof btn.click === 'function') { btn.click(); clearInterval(timer); return; }
            } catch (e) {}
          }
        }, 400);
      })()`).catch(() => {});
  }
}

/**
 * Point d'entrée unique des URL remontées par les webviews (événements + polling).
 * Déduplique : une même URL n'est traitée qu'une fois par fournisseur.
 */
const lastSeenUrl = new Map();
function onGuestUrl(provider, url) {
  if (!url || url === lastSeenUrl.get(provider.id)) return;
  lastSeenUrl.set(provider.id, url);
  handleUrlChange(provider, url);
}

/* --------------------------------------------------------------------------
   Cadence de synchronisation (P1)
   - Cartes « directes » (applyViewScript qui a fonctionné, ex. Bing) : suivies en direct,
     au plus toutes les LIVE_SYNC_MS, sans rechargement.
   - Autres cartes (rechargement complet) : une seule fois par geste, quand la source est
     stable depuis SETTLE_MS et que le bouton est relâché. Si le relâchement n'arrive pas
     (souris relâchée hors de la carte), repli après HELD_FALLBACK_MS de stabilité.
   -------------------------------------------------------------------------- */
const SETTLE_MS = 300;
const HELD_FALLBACK_MS = 1500;
const LIVE_SYNC_MS = 100;

const gestureActive = new Map(); // id -> bouton enfoncé dans cette carte
const fastPathOk = new Map();    // id -> dernier résultat du chemin sans rechargement
let syncDebounceTimer = null;
let scheduledSyncSource = null;
let liveSyncTimer = null;

function onGesturePhase(providerId, phase) {
  if (phase === 'down') {
    gestureActive.set(providerId, true);
  } else if (phase === 'up') {
    gestureActive.set(providerId, false);
    // Fin du glisser : la sync complète n'attend plus que la stabilisation (inertie)
    if (scheduledSyncSource === providerId) scheduleSync(providerId);
  }
}

function scheduleSync(sourceId) {
  clearTimeout(syncDebounceTimer);
  scheduledSyncSource = sourceId;
  const delay = gestureActive.get(sourceId) ? HELD_FALLBACK_MS : SETTLE_MS;
  syncDebounceTimer = setTimeout(() => {
    scheduledSyncSource = null;
    synchronizeViews(sourceId);
  }, delay);
  scheduleLiveSync(sourceId);
}

function scheduleLiveSync(sourceId) {
  if (liveSyncTimer) return; // limitation de cadence
  liveSyncTimer = setTimeout(() => {
    liveSyncTimer = null;
    const liveIds = PROVIDERS
      .filter((p) => p.id !== sourceId && typeof p.applyViewScript === 'function' && fastPathOk.get(p.id) === true)
      .map((p) => p.id);
    if (liveIds.length > 0) synchronizeViews(sourceId, liveIds, { live: true });
  }, LIVE_SYNC_MS);
}

function reportFastPath(provider, ok) {
  if (fastPathOk.get(provider.id) === ok) return;
  fastPathOk.set(provider.id, ok);
  logEvent(provider.id, ok ? 'FAST_PATH_OK' : 'FAST_PATH_FAIL', ok
    ? `<strong>${provider.name}</strong> : synchronisation sans rechargement active (suivi en direct).`
    : `<strong>${provider.name}</strong> : objet carte introuvable dans la page, repli sur le rechargement.`);
}

/**
 * Traite le changement d'URL d'un fournisseur
 */
function handleUrlChange(sourceProvider, newUrl) {
  // 1. Ignorer pendant la phase de démarrage ou si la sync est désactivée
  if (isStartupGracePeriod || !state.isSyncActive) return;

  // 2. Ignorer formellement tout changement venant d'un panneau masqué / en arrière-plan
  if (!isPaneVisible(sourceProvider.id)) return;

  const parsed = sourceProvider.parseUrl(newUrl);
  if (!parsed || isNaN(parsed.lat) || isNaN(parsed.lng)) return;

  // 3. Carte en attente d'écho après une sync : l'écho attendu lève l'attente,
  //    tout le reste (URL intermédiaires du rechargement) est ignoré jusqu'à expiration.
  const pending = pendingSync.get(sourceProvider.id);
  if (pending) {
    if (matchesExpectedView(parsed, pending.view)) {
      pendingSync.delete(sourceProvider.id);
      return;
    }
    if (Date.now() < pending.until) return;
    pendingSync.delete(sourceProvider.id);
  }

  // 4. Seule la carte avec laquelle l'utilisateur a interagi en dernier pilote les autres
  if (state.lastInteractedProvider && sourceProvider.id !== state.lastInteractedProvider) {
    return;
  }

  // Calculer l'écart avec les coordonnées courantes
  const latDiff = Math.abs(state.lat - parsed.lat);
  const lngDiff = MultiMapGeo.lngDistance(state.lng, parsed.lng); // franchissement du méridien 180° compris
  const zoomDiff = parsed.zoom ? Math.abs(state.zoom - parsed.zoom) : 0;

  // Seuil adaptatif selon le niveau de zoom : à zoom élevé (16), ~0.00005° (~5m).
  // À faible zoom (2-5), le seuil s'adapte à la résolution des pixels pour éviter les micro-oscillations entre projections.
  const coordThreshold = Math.max(0.00005, 360 / Math.pow(2, state.zoom + 8));
  const zoomThreshold = 0.25;

  const moved = latDiff > coordThreshold || lngDiff > coordThreshold || zoomDiff > zoomThreshold;

  // Bascule de couche depuis l'interface native d'une carte (ex : Satellite dans Bing, Apple, Yandex).
  // Traitée même sans déplacement, mais seulement si l'URL porte explicitement le paramètre de couche.
  const layerChanged = Boolean(parsed.layer) && parsed.layerExplicit !== false && parsed.layer !== state.layer;

  if (moved || layerChanged) {
    if (moved) {
      Object.assign(state, MultiMapGeo.normalizeView(parsed, state.zoom));

      logEvent(sourceProvider.id, 'MOUVEMENT', `Déplacement vers <span class="highlight">[${state.lat.toFixed(6)}, ${state.lng.toFixed(6)}]</span> (Zoom ${state.zoom}) | Couche: <span class="badge-param">${parsed.layer || state.layer}</span>`);
    }

    if (layerChanged) {
      logEvent(sourceProvider.id, 'LAYER_DETECT', `Bascule de couche détectée depuis l'interface native : ${parsed.layer}`);
      setGlobalLayer(parsed.layer, false);
    }

    updateCoordsUI();

    // Synchronisation des autres cartes : en direct pour les cartes directes, en fin de geste sinon
    scheduleSync(sourceProvider.id);
  }
}

/**
 * Propage la position courante vers toutes les autres vues visibles.
 * Si onlyIds est fourni, ne cible que ces panneaux (resync au changement de disposition,
 * suivi en direct). options.live : sync intermédiaire pendant un geste (ni log ni toast).
 * options.force : appliquer même si la sync est en pause (bouton de couche global).
 */
function synchronizeViews(sourceProviderId = null, onlyIds = null, options = {}) {
  if (!state.isSyncActive && !options.force) return;

  const targetProviders = PROVIDERS.filter((p) =>
    p.id !== sourceProviderId // Ne pas ré-impacter la carte source
    && isPaneVisible(p.id) // Ne synchroniser QUE les panneaux actuellement visibles
    && (!onlyIds || onlyIds.includes(p.id))
    && webviews.has(p.id)
  );

  // La carte source est, par définition, déjà à la position courante
  if (sourceProviderId) lastAppliedView.set(sourceProviderId, snapshotView());
  if (targetProviders.length === 0) return;

  const targets = targetProviders.map((p) => p.name).join(', ');
  if (!options.live) logEvent('sync', 'SYNC_DISPATCH', `Source <strong>${sourceProviderId || 'Globale'}</strong> → <span class="highlight">${targets}</span> aux coordonnées [${state.lat.toFixed(6)}, ${state.lng.toFixed(6)}] (Zoom ${Math.round(state.zoom)})`);

  targetProviders.forEach((p) => {
    const wv = webviews.get(p.id);
    const targetUrl = p.getUrl(state.lat, state.lng, state.zoom, state.layer);
    const previousView = lastAppliedView.get(p.id);
    lastAppliedView.set(p.id, snapshotView());
    markPending(p.id); // les URL de cette carte sont ignorées jusqu'à l'écho attendu

    // Un changement de couche passe toujours par l'URL (les API in-page ne gèrent que centre/zoom, B4)
    const layerChanged = !previousView || previousView.layer !== state.layer;

    // Site qui mémorise la couche dans son stockage (Google) : le preload le purge avant un retour
    // en Plan (les messages IPC sont traités dans l'ordre, donc avant la navigation ci-dessous).
    if (p.resetStorageOnLayerChange && layerChanged) {
      try { wv.send('set-layer', state.layer); } catch (e) {}
    }

    // P1 : chemin sans rechargement si le fournisseur en propose un, repli sur l'URL sinon
    const script = !layerChanged && typeof p.applyViewScript === 'function'
      ? p.applyViewScript({ lat: state.lat, lng: state.lng, zoom: Math.round(state.zoom) })
      : null;

    if (!script) {
      navigateWebview(wv, targetUrl);
    } else {
      wv.executeJavaScript(script).then((handled) => {
        reportFastPath(p, Boolean(handled));
        if (!handled) navigateWebview(wv, targetUrl);
      }).catch(() => {
        reportFastPath(p, false);
        navigateWebview(wv, targetUrl);
      });
    }
  });

  if (!onlyIds && !options.live) {
    showToast(`Synchronisé sur ${state.lat.toFixed(4)}, ${state.lng.toFixed(4)} (Zoom ${Math.round(state.zoom)})`);
  }
}

// Navigation d'une webview vers une URL : via le preload invité, avec repli sur loadURL
function navigateWebview(wv, url) {
  try {
    wv.send('update-url', url);
  } catch (e) {
    if (wv.loadURL) {
      wv.loadURL(url).catch(() => {});
    } else {
      wv.src = url;
    }
  }
}

/* ==========================================================================
   CONTRÔLE DES COUCHES (PLAN / SATELLITE)
   ========================================================================== */
function setGlobalLayer(newLayer, triggerSync = true) {
  if (state.layer === newLayer && !triggerSync) return;
  state.layer = newLayer;

  if (newLayer === 'satellite') {
    elements.btnLayerSatellite.classList.add('active');
    elements.btnLayerMap.classList.remove('active');
  } else {
    elements.btnLayerMap.classList.add('active');
    elements.btnLayerSatellite.classList.remove('active');
  }

  logEvent('sync', 'LAYER_SWITCH', `Bascule globale vers le mode <span class="highlight">${newLayer === 'satellite' ? 'IMAGERIE SATELLITE' : 'PLAN VECTORIEL'}</span>`);

  if (triggerSync) {
    // Même chemin qu'une sync de position : synchronizeViews voit que la couche diffère de la
    // dernière vue appliquée et passe par l'URL. Les panneaux masqués seront mis à jour quand ils
    // redeviendront visibles (B3).
    synchronizeViews(null, null, { force: true });
    showToast(`Mode ${newLayer === 'satellite' ? 'Imagerie Satellite' : 'Plan Vectoriel'} activé`);
  }
}

/* ==========================================================================
   NAVIGATION & GESTION DES ONGLETS / LAYOUTS
   ========================================================================== */
function switchActiveTab(tabId) {
  state.activeTabId = tabId;
  logEvent('system', 'TAB_SELECT', `Affichage de l'onglet <strong>${tabId.toUpperCase()}</strong>`);

  // Mise à jour de la barre d'onglets
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.id === tabId);
  });

  // Si l'utilisateur clique sur un onglet précis, on bascule en mode vue unique pour afficher ce service
  if (state.currentLayout !== 'single') {
    setLayout('single');
  } else {
    updatePanesVisibility();
  }
}

function setLayout(layoutMode) {
  state.currentLayout = layoutMode;
  logEvent('system', 'LAYOUT_CHANGE', `Changement de disposition : <strong>${layoutMode.toUpperCase()}</strong>`);

  // Mise à jour de la classe CSS du conteneur (en conservant l'état du réticule)
  elements.viewsContainer.className = `views-container layout-${layoutMode}${state.crosshairVisible ? ' show-crosshair' : ''}`;

  // Mise à jour des boutons de layout
  document.querySelectorAll('.layout-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.layout === layoutMode);
  });

  updatePanesVisibility();
}

function updatePanesVisibility() {
  const allPanes = Array.from(document.querySelectorAll('.map-pane'));
  const wasHidden = new Set(allPanes.filter((p) => p.classList.contains('hidden-pane')).map((p) => p.dataset.providerId));

  if (state.currentLayout === 'single') {
    allPanes.forEach((pane) => {
      pane.classList.toggle('hidden-pane', pane.dataset.providerId !== state.activeTabId);
    });
  } else if (state.currentLayout === 'split-v' || state.currentLayout === 'split-h') {
    // Affiche les deux cartes choisies, dans l'ordre de leurs emplacements (F2)
    allPanes.forEach((pane) => {
      const slot = state.duoPanes.indexOf(pane.dataset.providerId);
      pane.classList.toggle('hidden-pane', slot < 0);
      pane.style.order = slot < 0 ? '' : String(slot);
    });
  } else if (state.currentLayout === 'grid-4') {
    // Affiche les 4 cartes majeures (Google, Bing, Apple, Yandex)
    allPanes.forEach((pane, idx) => {
      pane.classList.toggle('hidden-pane', idx >= 4);
    });
  }
  if (state.currentLayout !== 'split-v' && state.currentLayout !== 'split-h') {
    allPanes.forEach((pane) => { pane.style.order = ''; });
  }

  // B3 : les panneaux qui redeviennent visibles peuvent afficher une position périmée
  const stale = allPanes
    .map((p) => p.dataset.providerId)
    .filter((id) => wasHidden.has(id) && isPaneVisible(id) && viewDiffersFromState(lastAppliedView.get(id)));
  if (stale.length > 0) {
    logEvent('sync', 'RESYNC_VISIBLE', `Panneaux redevenus visibles à resynchroniser : <strong>${stale.join(', ')}</strong>`);
    synchronizeViews(null, stale);
  }
}

function updateLayoutUI() {
  setLayout(state.currentLayout);
}

/* ==========================================================================
   RECHERCHE UNIVERSELLE & GÉOCODAGE (NOMINATIM OSM)
   ========================================================================== */
let searchDebounce = null;
function handleSearchInput(e) {
  const query = e.target.value.trim();

  // Détection directe de coordonnées "lat, lng" (ou "48,8584 2,2945" / "48,8584; 2,2945")
  const coords = parseCoordinates(query);
  if (coords && e.key === 'Enter') {
    elements.searchResultsDropdown.classList.add('hidden');
    if (Math.abs(coords.lat) > 90 || Math.abs(coords.lng) > 180) {
      showToast('Coordonnées hors plage : latitude entre -90 et 90, longitude entre -180 et 180');
      return;
    }
    logEvent('system', 'COORD_INPUT', `Saisie directe de coordonnées: [${coords.lat}, ${coords.lng}]`);
    jumpToCoordinates(coords.lat, coords.lng, 16);
    return;
  }

  if (e.key === 'Enter' && query.length > 1) {
    executeGeocoding(query);
    return;
  }

  // Suggestions avec debounce
  clearTimeout(searchDebounce);
  if (query.length < 3) {
    elements.searchResultsDropdown.classList.add('hidden');
    return;
  }

  searchDebounce = setTimeout(() => {
    fetchSuggestions(query);
  }, 350);
}

/**
 * Reconnaît une saisie de coordonnées décimales, au format international ou français :
 *   "48.8584, 2.2945"  "48.8584 2.2945"  "48,8584 2,2945"  "48,8584; 2,2945"
 */
function parseCoordinates(text) {
  const dotted = text.match(/^(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)$/);
  const french = text.match(/^(-?\d+(?:,\d+)?)\s*[;\s]\s*(-?\d+(?:,\d+)?)$/);
  const m = dotted || french;
  if (!m) return null;
  const lat = parseFloat(m[1].replace(',', '.'));
  const lng = parseFloat(m[2].replace(',', '.'));
  return isNaN(lat) || isNaN(lng) ? null : { lat, lng };
}

async function fetchSuggestions(query) {
  elements.searchSpinner.classList.remove('hidden');
  try {
    const url = `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(query)}&limit=5&addressdetails=1`;
    const res = await fetch(url, {
      headers: { 'Accept-Language': 'fr,en' }
    });
    const data = await res.json();
    renderSearchResults(data);
  } catch (err) {
    console.error('[MultiMap] Erreur de recherche :', err);
  } finally {
    elements.searchSpinner.classList.add('hidden');
  }
}

async function executeGeocoding(query) {
  elements.searchSpinner.classList.remove('hidden');
  logEvent('system', 'GEOCODE_QUERY', `Recherche géocodée pour "${escapeHtml(query)}"`);
  try {
    const url = `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(query)}&limit=1`;
    const res = await fetch(url);
    const data = await res.json();
    if (data && data.length > 0) {
      const lat = parseFloat(data[0].lat);
      const lng = parseFloat(data[0].lon);
      logEvent('system', 'GEOCODE_RESULT', `Résultat trouvé pour "${escapeHtml(query)}" : [${lat.toFixed(6)}, ${lng.toFixed(6)}] (${escapeHtml(data[0].display_name)})`);
      jumpToCoordinates(lat, lng, 15);
      elements.searchResultsDropdown.classList.add('hidden');
    } else {
      logEvent('system', 'GEOCODE_EMPTY', `Aucun résultat pour "${escapeHtml(query)}"`);
      showToast('Aucun résultat trouvé pour cette recherche.');
    }
  } catch (err) {
    console.error('[MultiMap] Erreur géocodage :', err);
  } finally {
    elements.searchSpinner.classList.add('hidden');
  }
}

function renderSearchResults(results) {
  if (!results || results.length === 0) {
    elements.searchResultsDropdown.classList.add('hidden');
    return;
  }

  elements.searchResultsDropdown.innerHTML = '';
  results.forEach((item) => {
    const div = document.createElement('div');
    div.className = 'search-result-item';
    const icon = document.createElement('span');
    icon.className = 'result-icon';
    icon.textContent = '📍';
    const name = document.createElement('span');
    name.className = 'result-name';
    name.textContent = item.display_name;
    name.title = item.display_name;
    div.append(icon, name);
    div.addEventListener('click', () => {
      const lat = parseFloat(item.lat);
      const lng = parseFloat(item.lon);
      logEvent('system', 'SUGGESTION_PICK', `Sélection du lieu : ${escapeHtml(item.display_name.split(',')[0])} -> [${lat.toFixed(6)}, ${lng.toFixed(6)}]`);
      jumpToCoordinates(lat, lng, 15);
      elements.globalSearchInput.value = item.display_name.split(',')[0];
      elements.searchResultsDropdown.classList.add('hidden');
    });
    elements.searchResultsDropdown.appendChild(div);
  });

  elements.searchResultsDropdown.classList.remove('hidden');
}

function jumpToCoordinates(lat, lng, zoom = 16) {
  Object.assign(state, MultiMapGeo.normalizeView({ lat, lng, zoom }));
  state.lastInteractedProvider = null; // Réinitialise la carte maîtresse lors d'un saut global
  updateCoordsUI();
  synchronizeViews(null);
}

/* ==========================================================================
   FAVORIS / SIGNETS
   ========================================================================== */
function loadBookmarks() {
  const saved = localStorage.getItem('multimap_bookmarks');
  if (saved) {
    try {
      bookmarks = JSON.parse(saved);
    } catch (e) {
      bookmarks = DEFAULT_BOOKMARKS.map((b) => ({ ...b }));
    }
  } else {
    bookmarks = DEFAULT_BOOKMARKS.map((b) => ({ ...b }));
  }
  renderBookmarksList();
}

function saveBookmarks() {
  try {
    localStorage.setItem('multimap_bookmarks', JSON.stringify(bookmarks));
  } catch (e) {
    showToast('Impossible d\'enregistrer les repères');
  }
}

function renderBookmarksList() {
  elements.bookmarksList.innerHTML = '';
  bookmarks.forEach((b, index) => {
    const item = document.createElement('div');
    item.className = 'bookmark-item';

    // textContent uniquement : les noms sont saisis par l'utilisateur
    const icon = document.createElement('span');
    icon.textContent = '📌';
    const name = document.createElement('span');
    name.className = 'bookmark-name';
    name.textContent = b.name;
    name.title = b.name;
    const zoom = document.createElement('span');
    zoom.className = 'bookmark-zoom';
    zoom.textContent = `z${Math.round(b.zoom)}`;
    const del = document.createElement('button');
    del.className = 'bookmark-delete';
    del.title = 'Supprimer ce repère';
    del.textContent = '✕';
    del.addEventListener('click', (e) => {
      e.stopPropagation();
      bookmarks.splice(index, 1);
      saveBookmarks();
      renderBookmarksList();
      logEvent('system', 'BOOKMARK_DELETE', `Repère supprimé : "${escapeHtml(b.name)}"`);
    });

    item.append(icon, name, zoom, del);
    item.addEventListener('click', () => {
      logEvent('system', 'BOOKMARK_CLICK', `Chargement du favori : "${escapeHtml(b.name)}" -> [${b.lat}, ${b.lng}] (Zoom ${b.zoom})`);
      jumpToCoordinates(b.lat, b.lng, b.zoom);
      elements.bookmarksDropdown.classList.add('hidden');
    });
    elements.bookmarksList.appendChild(item);
  });
}

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// window.prompt() n'existe pas dans Electron : saisie inline dans le dropdown (B2)
function showBookmarkForm() {
  elements.bookmarkAddForm.classList.remove('hidden');
  elements.bookmarkNameInput.value = `Position ${state.lat.toFixed(3)}, ${state.lng.toFixed(3)}`;
  elements.bookmarkNameInput.focus();
  elements.bookmarkNameInput.select();
}

function hideBookmarkForm() {
  elements.bookmarkAddForm.classList.add('hidden');
}

function addCurrentAsBookmark(rawName) {
  const name = String(rawName || '').trim();
  if (!name) return;

  bookmarks.push({
    name,
    lat: state.lat,
    lng: state.lng,
    zoom: state.zoom
  });

  saveBookmarks();
  renderBookmarksList();
  hideBookmarkForm();
  logEvent('system', 'BOOKMARK_ADD', `Nouveau repère sauvegardé : "${escapeHtml(name)}" [${state.lat.toFixed(4)}, ${state.lng.toFixed(4)}]`);
  showToast(`Repère "${name}" enregistré !`);
}

/* ==========================================================================
   AFFICHAGE ET FEEDBACKS UI
   ========================================================================== */
function updateCoordsUI() {
  elements.coordsDisplay.textContent = `${state.lat.toFixed(6)}, ${state.lng.toFixed(6)}`;
  elements.zoomDisplay.textContent = Math.round(state.zoom);
}

function copyCoordsToClipboard() {
  const text = `${state.lat.toFixed(6)}, ${state.lng.toFixed(6)}`;
  copyTextSafely(text, 'Coordonnées copiées !');
  elements.copyTooltip.classList.add('visible');
  logEvent('system', 'CLIPBOARD_COPY', `Coordonnées copiées : ${text}`);
  setTimeout(() => {
    elements.copyTooltip.classList.remove('visible');
  }, 1500);
}

let toastTimer = null;
function showToast(message) {
  elements.toastMessage.textContent = message;
  elements.syncToast.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    elements.syncToast.classList.add('hidden');
  }, 2200);
}

/* ==========================================================================
   ÉCOUTEURS D'ÉVÉNEMENTS GÉNÉRAUX
   ========================================================================== */
function setupEventListeners() {
  // Changement de calque (Plan / Satellite)
  elements.btnLayerMap.addEventListener('click', () => setGlobalLayer('map', true));
  elements.btnLayerSatellite.addEventListener('click', () => setGlobalLayer('satellite', true));

  // Bascule du statut de synchronisation
  elements.btnToggleSync.addEventListener('click', () => {
    state.isSyncActive = !state.isSyncActive;
    elements.btnToggleSync.classList.toggle('active', state.isSyncActive);
    elements.btnToggleSync.classList.toggle('paused', !state.isSyncActive);
    elements.syncStatusText.textContent = state.isSyncActive ? 'Sync Activée' : 'Sync en Pause';
    logEvent('sync', 'SYNC_TOGGLE', `Synchronisation automatique ${state.isSyncActive ? 'ACTIVÉE' : 'MISE EN PAUSE'}`);
    showToast(state.isSyncActive ? 'Synchronisation activée' : 'Synchronisation mise en pause');
  });

  // Réticule central
  elements.btnToggleCrosshair.addEventListener('click', () => {
    state.crosshairVisible = !state.crosshairVisible;
    elements.viewsContainer.classList.toggle('show-crosshair', state.crosshairVisible);
    elements.btnToggleCrosshair.classList.toggle('active', state.crosshairVisible);
    logEvent('system', 'CROSSHAIR', `Réticule central d'alignement : ${state.crosshairVisible ? 'AFFICHÉ' : 'MASQUÉ'}`);
  });

  // Copie des coordonnées
  elements.coordsPill.addEventListener('click', copyCoordsToClipboard);

  // Recherche
  elements.globalSearchInput.addEventListener('keyup', handleSearchInput);

  // Fermer la recherche et les favoris lors d'un clic en dehors
  document.addEventListener('click', (e) => {
    if (!elements.searchResultsDropdown.contains(e.target) && e.target !== elements.globalSearchInput) {
      elements.searchResultsDropdown.classList.add('hidden');
    }
    if (!elements.bookmarksDropdown.contains(e.target) && !elements.btnBookmarksMenu.contains(e.target)) {
      elements.bookmarksDropdown.classList.add('hidden');
    }
  });

  // Favoris
  elements.btnBookmarksMenu.addEventListener('click', (e) => {
    e.stopPropagation();
    hideBookmarkForm();
    elements.bookmarksDropdown.classList.toggle('hidden');
  });
  elements.btnAddBookmark.addEventListener('click', (e) => {
    e.stopPropagation();
    if (elements.bookmarkAddForm.classList.contains('hidden')) {
      showBookmarkForm();
    } else {
      hideBookmarkForm();
    }
  });
  elements.bookmarkAddForm.addEventListener('submit', (e) => {
    e.preventDefault();
    addCurrentAsBookmark(elements.bookmarkNameInput.value);
  });
  elements.bookmarkNameInput.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') hideBookmarkForm();
  });

  // Recharger tout
  elements.btnReloadAll.addEventListener('click', () => {
    webviews.forEach((wv) => wv.reload());
    logEvent('system', 'RELOAD_ALL', 'Rafraîchissement global de toutes les cartes.');
    showToast('Toutes les cartes sont en cours de rafraîchissement');
  });

  // Console de logs
  elements.btnToggleLogs.addEventListener('click', toggleLogsDrawer);
  elements.btnCloseLogs.addEventListener('click', toggleLogsDrawer);
  elements.btnClearLogs.addEventListener('click', clearAllLogs);
  elements.btnCopyLogs.addEventListener('click', copyAllLogsToClipboard);

  elements.btnToggleAutoScroll.addEventListener('click', () => {
    state.autoScrollLogs = !state.autoScrollLogs;
    elements.btnToggleAutoScroll.classList.toggle('active', state.autoScrollLogs);
    showToast(state.autoScrollLogs ? 'Défilement auto activé' : 'Défilement auto en pause');
  });

  elements.logFilterSelect.addEventListener('change', (e) => {
    state.logFilter = e.target.value;
    refreshLogsView();
  });

  // Sélecteurs de layout
  document.querySelectorAll('.layout-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      setLayout(btn.dataset.layout);
    });
  });

  // Raccourcis clavier : interceptés par le processus principal (before-input-event) pour
  // fonctionner aussi quand le focus est dans une carte (B8).
  //   Ctrl+K recherche · Ctrl+L logs · Ctrl+1..4 carte n · F11 plein écran · Échap quitte · F12 DevTools
  if (window.multimap && window.multimap.onShortcut) {
    window.multimap.onShortcut(handleShortcut);
    window.multimap.onFullScreenChanged((isFullScreen) => {
      document.getElementById('app').classList.toggle('is-fullscreen', isFullScreen);
    });
  }
}

function handleShortcut(name) {
  if (name === 'focus-search') {
    elements.globalSearchInput.focus();
    elements.globalSearchInput.select();
  } else if (name === 'toggle-logs') {
    toggleLogsDrawer();
  } else if (name.startsWith('tab-')) {
    const provider = PROVIDERS[Number(name.slice(4)) - 1];
    if (provider) switchActiveTab(provider.id);
  }
}

// Lancement au chargement du DOM
document.addEventListener('DOMContentLoaded', init);
