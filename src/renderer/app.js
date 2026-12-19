/**
 * MultiMap Desktop — Client Application Controller
 * Gère l'orchestration des WebViews cartographiques, la détection des mouvements,
 * l'anti-boucle infinie (Mutex), le géocodage, la synchronisation des couches
 * et le journal des événements en temps réel (Event Log).
 */

// Cartes affichées dans chaque emplacement, mémorisées entre les sessions (F2, F4).
// Déclaré AVANT `state`, qui l'utilise dès son initialisation (via loadPaneSlots).
const SLOT_LAYOUTS = {
  duo: { key: 'multimap_duo_panes', count: 2, fallback: ['google', 'bing'] },
  grid: { key: 'multimap_grid_panes', count: 4, fallback: ['google', 'bing', 'apple', 'yandex'] }
};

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
  mirrorCursor: false, // F8
  fires: 'off', // NASA FIRMS overlay: 'off' | '24hrs' | '7days'
  mapOnly: true, // hide the sites' own interface (on by default)
  duoPanes: loadPaneSlots('duo'),   // cartes des modes Duo (F2), dans l'ordre des emplacements
  gridPanes: loadPaneSlots('grid'), // cartes de la grille 2×2 (F4 : 5 fournisseurs pour 4 places)
  lockedPanes: new Set(), // cartes temporairement sorties de la synchronisation (F3)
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
  btnToggleMirror: document.getElementById('btnToggleMirror'),
  btnToggleMapOnly: document.getElementById('btnToggleMapOnly'),
  btnFires: document.getElementById('btnFires'),
  firesLabel: document.getElementById('firesLabel'),
  globalSearchInput: document.getElementById('globalSearchInput'),
  searchResultsDropdown: document.getElementById('searchResultsDropdown'),
  searchSpinner: document.getElementById('searchSpinner'),
  btnBookmarksMenu: document.getElementById('btnBookmarksMenu'),
  bookmarksDropdown: document.getElementById('bookmarksDropdown'),
  bookmarksList: document.getElementById('bookmarksList'),
  btnAddBookmark: document.getElementById('btnAddBookmark'),
  bookmarkAddForm: document.getElementById('bookmarkAddForm'),
  bookmarkNameInput: document.getElementById('bookmarkNameInput'),
  btnExportBookmarks: document.getElementById('btnExportBookmarks'),
  btnImportBookmarks: document.getElementById('btnImportBookmarks'),
  bookmarksFileInput: document.getElementById('bookmarksFileInput'),
  coordsMenu: document.getElementById('coordsMenu'),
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
   Active fires overlay (NASA FIRMS)
   Drawn by the app itself above each pane, since the sites offer no way to add a layer: all maps
   share center, zoom and projection. Not shown on a map whose position is unknown to the app
   (unsynced pane, sync paused) nor while it is being moved.
   -------------------------------------------------------------------------- */
const FIRE_REFRESH_MS = 15 * 60 * 1000;
const FIRE_SETTLE_MS = 600;
const FIRE_RETRY_MS = 60 * 1000;
const FIRE_CACHE_SIZE = 300;
const fireTiles = new Map();    // url -> <img>, least recently used first
const fireSettling = new Map(); // id -> timer while the map is being moved
let fireFrame = null;
let fireErrorShown = false;

function fireTile(url) {
  let img = fireTiles.get(url);
  if (img) {
    fireTiles.delete(url);
  } else {
    img = new Image();
    img.onload = scheduleFires;
    img.onerror = () => {
      img.failed = true;
      setTimeout(() => {
        if (fireTiles.get(url) === img) fireTiles.delete(url); // try again
        scheduleFires();
      }, FIRE_RETRY_MS);
      if (!fireErrorShown) {
        fireErrorShown = true;
        logEvent('system', 'FIRES_ERROR', 'Some NASA FIRMS tiles could not be loaded: fires may be missing.');
        showToast('NASA FIRMS: some fire tiles could not be loaded');
      }
    };
    img.src = url;
  }
  fireTiles.set(url, img);
  if (fireTiles.size > FIRE_CACHE_SIZE) fireTiles.delete(fireTiles.keys().next().value);
  return img;
}

function scheduleFires() {
  if (fireFrame) return;
  fireFrame = requestAnimationFrame(() => {
    fireFrame = null;
    PROVIDERS.forEach((p) => drawFires(p.id));
  });
}

function drawFires(providerId) {
  const pane = document.getElementById(`pane-${providerId}`);
  const overlay = pane && pane.querySelector('.fires-overlay');
  if (!overlay) return;
  const shown = state.fires !== 'off' && state.isSyncActive && isPaneVisible(providerId)
    && !state.lockedPanes.has(providerId) && !fireSettling.has(providerId)
    && !keptOwnZoom.has(providerId); // not at the common zoom
  overlay.classList.toggle('hidden', !shown);
  if (!shown) return;

  const canvas = overlay.querySelector('canvas');
  const { clientWidth: width, clientHeight: height } = overlay;
  const ratio = window.devicePixelRatio || 1;
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  const ctx = canvas.getContext('2d');
  ctx.scale(ratio, ratio);
  ctx.imageSmoothingEnabled = false;
  MultiMapFires.tilesForView({ lat: state.lat, lng: state.lng, zoom: state.zoom, width, height }).forEach((tile) => {
    const img = fireTile(MultiMapFires.tileUrl(state.fires, tile));
    if (!img.complete || img.failed || !img.naturalWidth) return;
    tile.strips.forEach((s) => ctx.drawImage(img, 0, s.sy, MultiMapFires.TILE_SIZE, s.sh, tile.x, s.y, tile.width, s.height));
  });
}

// Hides the fires of a map being moved, until its new position is known
function suspendFires(providerId, stillMoving) {
  if (state.fires === 'off') return;
  clearTimeout(fireSettling.get(providerId));
  // The release of the button is not always reported: never wait for it indefinitely
  fireSettling.set(providerId, setTimeout(() => {
    fireSettling.delete(providerId);
    scheduleFires();
  }, stillMoving ? HELD_MAX_MS : FIRE_SETTLE_MS));
  scheduleFires();
}

function updateFiresButton() {
  elements.btnFires.classList.toggle('active', state.fires !== 'off');
  elements.firesLabel.textContent = MultiMapFires.PERIODS.find((p) => p.id === state.fires).label;
}

function setFires(period) {
  state.fires = period;
  fireErrorShown = false;
  fireSettling.forEach((timer) => clearTimeout(timer));
  fireSettling.clear();
  updateFiresButton();
  scheduleFires();
}

// Off → 24 h → 7 days → Off
function cycleFires() {
  const { PERIODS } = MultiMapFires;
  const next = PERIODS[(PERIODS.findIndex((p) => p.id === state.fires) + 1) % PERIODS.length];
  setFires(next.id);
  logEvent('system', 'FIRES', `Active fires (NASA FIRMS): ${next.label}`);
  showToast(next.id === 'off' ? 'Active fires hidden' : `Active fires, last ${next.label} (NASA FIRMS)`);
}

function initFires() {
  // Panes are resized by the layout, the window and the log drawer
  const observer = new ResizeObserver(scheduleFires);
  document.querySelectorAll('.fires-overlay').forEach((overlay) => observer.observe(overlay.parentElement));
  setInterval(() => {
    fireTiles.clear();
    scheduleFires();
  }, FIRE_REFRESH_MS);
  updateFiresButton();
  scheduleFires();
}

/* --------------------------------------------------------------------------
   Curseur miroir (F8)
   Toutes les cartes synchronisées partagent centre, zoom et projection (Web Mercator) :
   un point à (dx, dy) pixels du centre de la carte survolée est à (dx, dy) pixels du centre
   de chacune des autres. Masqué pendant un glisser (les autres cartes ne suivent qu'en fin
   de geste) et sur les cartes désynchronisées (F3).
   -------------------------------------------------------------------------- */
let mirrorFrame = null;
function showMirrorCursor(sourceId, dx, dy) {
  if (!state.mirrorCursor || !state.isSyncActive || state.lockedPanes.has(sourceId) || gestureActive.get(sourceId)) {
    hideMirrorCursors();
    return;
  }
  if (mirrorFrame) cancelAnimationFrame(mirrorFrame);
  mirrorFrame = requestAnimationFrame(() => {
    mirrorFrame = null;
    PROVIDERS.forEach((p) => {
      const pane = document.getElementById(`pane-${p.id}`);
      const dot = pane && pane.querySelector('.mirror-cursor');
      if (!dot) return;
      const wrapper = dot.parentElement;
      const x = wrapper.clientWidth / 2 + dx;
      const y = wrapper.clientHeight / 2 + dy;
      const visible = p.id !== sourceId && isPaneVisible(p.id) && !state.lockedPanes.has(p.id)
        && x >= 0 && y >= 0 && x <= wrapper.clientWidth && y <= wrapper.clientHeight;
      dot.classList.toggle('hidden', !visible);
      if (visible) {
        dot.style.left = `${x}px`;
        dot.style.top = `${y}px`;
      }
    });
  });
}

function hideMirrorCursors() {
  if (mirrorFrame) {
    cancelAnimationFrame(mirrorFrame);
    mirrorFrame = null;
  }
  document.querySelectorAll('.mirror-cursor').forEach((dot) => dot.classList.add('hidden'));
}

function setMirrorCursor(enabled) {
  state.mirrorCursor = enabled;
  elements.btnToggleMirror.classList.toggle('active', enabled);
  if (!enabled) hideMirrorCursors();
}

/* --------------------------------------------------------------------------
   Verrou de synchronisation par panneau (F3)
   Une carte verrouillée ne pilote plus les autres et ne les suit plus (position et couche).
   Au déverrouillage, elle est recalée sur la vue courante.
   -------------------------------------------------------------------------- */
function togglePaneLock(providerId) {
  const provider = PROVIDERS.find((p) => p.id === providerId);
  const locked = !state.lockedPanes.has(providerId);
  if (locked) {
    state.lockedPanes.add(providerId);
    pendingSync.delete(providerId);
  } else {
    state.lockedPanes.delete(providerId);
  }

  const pane = document.getElementById(`pane-${providerId}`);
  if (pane) {
    pane.classList.toggle('pane-locked', locked);
    const btn = pane.querySelector('.btn-pane-lock');
    btn.textContent = locked ? '🔒' : '🔓';
    btn.title = locked ? 'Sync this map again' : 'Temporarily unsync this map';
  }
  scheduleFires();

  logEvent(providerId, locked ? 'PANE_LOCK' : 'PANE_UNLOCK', locked
    ? `<strong>${provider.name}</strong> unsynced: it no longer follows nor drives the other maps.`
    : `<strong>${provider.name}</strong> synced again.`);
  showToast(locked ? `${provider.name} unsynced` : `${provider.name} synced again`);

  // The map may have moved on its own meanwhile, which lastAppliedView does not tell
  if (!locked) realignNow([providerId]);
}

/* --------------------------------------------------------------------------
   Choix des cartes en mode Duo (F2), mémorisé entre les sessions
   -------------------------------------------------------------------------- */
function loadPaneSlots(kind) {
  const { key, count, fallback } = SLOT_LAYOUTS[kind];
  try {
    const saved = JSON.parse(localStorage.getItem(key));
    const ids = PROVIDERS.map((p) => p.id);
    if (Array.isArray(saved) && saved.length === count && new Set(saved).size === count && saved.every((id) => ids.includes(id))) {
      return saved;
    }
  } catch (e) {}
  return fallback.slice();
}

function savePaneSlots(kind) {
  try {
    localStorage.setItem(SLOT_LAYOUTS[kind].key, JSON.stringify(kind === 'duo' ? state.duoPanes : state.gridPanes));
  } catch (e) {}
}

// Emplacements de la disposition courante (null en vue Onglets)
function currentSlotKind() {
  if (state.currentLayout === 'split-v' || state.currentLayout === 'split-h') return 'duo';
  if (state.currentLayout === 'grid-4') return 'grid';
  return null;
}

// Affiche la carte newId à l'emplacement occupé jusqu'ici par currentId (échange si déjà affichée)
function assignPaneSlot(currentId, newId) {
  const kind = currentSlotKind();
  if (!kind || currentId === newId) return;
  const slots = kind === 'duo' ? state.duoPanes : state.gridPanes;
  const slot = slots.indexOf(currentId);
  if (slot < 0) return;
  const otherSlot = slots.indexOf(newId);
  if (otherSlot >= 0) slots[otherSlot] = currentId;
  slots[slot] = newId;
  savePaneSlots(kind);
  logEvent('system', 'PANE_SELECT', `${kind === 'duo' ? 'Duo mode' : 'Grid'}: <strong>${slots.join(' + ')}</strong>`);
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
    || Math.abs(view.zoom - commonZoom()) > 0.06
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
const navigating = new Set(); // ids of the maps loading a new page on our request
const pendingSync = new Map(); // id -> { view, until }

// sentZoom : zoom réellement envoyé à cette carte (entier ou décimal selon le fournisseur, F9)
function markPending(providerId, sentZoom, attempt = 0) {
  const view = snapshotView();
  view.zoom = Number.isFinite(sentZoom) ? sentZoom : Math.round(view.zoom);
  // More time after each attempt, for pages that are slow rather than lost
  pendingSync.set(providerId, { view, until: Date.now() + PENDING_TIMEOUT_MS * 2 ** attempt });
}

// Une vue remontée correspond-elle (à quelques pixels près) à la vue attendue ?
// The layer counts only when the URL states it: some sites remove this parameter.
function matchesExpectedView(parsed, expected, tolerancePx = 4) {
  if (parsed.layerExplicit && parsed.layer !== expected.layer) return false;
  const zoom = Math.min(parsed.zoom || expected.zoom, expected.zoom);
  const coordTol = Math.max(0.000002, tolerancePx * MultiMapGeo.degreesPerPixel(zoom)); // at least the rounding of the URLs
  const lngDiff = MultiMapGeo.lngDistance(parsed.lng, expected.lng);
  // A degree of latitude covers more pixels away from the equator
  const latTol = Math.max(0.000002, coordTol * Math.cos(expected.lat * Math.PI / 180));
  return Math.abs(parsed.lat - expected.lat) <= latTol
    && lngDiff <= coordTol
    && (!parsed.zoom || Math.abs(parsed.zoom - expected.zoom) <= 0.15); // rounding of the sites: 0.1
}

// Signets préconfigurés
const DEFAULT_BOOKMARKS = [
  { name: 'Eiffel Tower, Paris', lat: 48.8584, lng: 2.2945, zoom: 16 },
  { name: 'Mont-Saint-Michel, France', lat: 48.6360, lng: -1.5115, zoom: 16 },
  { name: 'Times Square, New York', lat: 40.7580, lng: -73.9855, zoom: 16 },
  { name: 'Shibuya Crossing, Tokyo', lat: 35.6595, lng: 139.7005, zoom: 17 },
  { name: 'Pyramids of Giza, Egypt', lat: 29.9792, lng: 31.1342, zoom: 16 },
  { name: 'Grand Canyon, USA', lat: 36.0544, lng: -112.1401, zoom: 14 }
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

function pollMaps() {
  if (isStartupGracePeriod) return;
  PROVIDERS.forEach((p) => {
    if (!isPaneVisible(p.id)) return;
    const wv = webviews.get(p.id);
    if (!wv || typeof wv.getURL !== 'function') return;
    try {
      if (p.readViewScript) pollDirectView(p, wv);
      if (!state.isSyncActive) return;
      onGuestUrl(p, wv.getURL());
      realignIfNeeded(p, wv);
    } catch (err) {} // webview not ready yet
  });
}

function init() {
  loadSession(); // F1 : avant buildPanes, pour que les cartes s'ouvrent sur la dernière position
  loadBookmarks();
  buildTabs();
  buildPanes();
  setupEventListeners();
  applyRestoredStateToUI();
  updateCoordsUI();
  updateLayoutUI();
  initFires();
  watchPaneSizes();

  // F1 : sauvegarde de la session (toutes les 2 s si elle a changé, et à la fermeture)
  setInterval(saveSession, 2000);
  window.addEventListener('beforeunload', saveSession);

  // Fin de la période de stabilisation initiale après 2,5s
  setTimeout(() => {
    isStartupGracePeriod = false;
    // A move made meanwhile has been seen but not handled
    lastSeenUrl.delete(state.lastInteractedProvider);
    lastDirectView.delete(state.lastInteractedProvider);
    logEvent('system', 'STARTUP_READY', 'Startup stabilization period over. Synchronization is active.');
  }, 2500);

  // Filet de sécurité unique : polling hôte via getURL() (reflète aussi pushState/replaceState).
  // Les événements did-navigate* restent la source principale (voir attachWebviewEvents).
  setInterval(pollMaps, 250);

  logEvent('system', 'INIT', `MultiMap Desktop initialized at [${state.lat}, ${state.lng}].`);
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
  if (elements.logBadge) elements.logBadge.textContent = `${count} event${count === 1 ? '' : 's'}`;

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
    elements.logsBody.innerHTML = '<div class="log-empty-state">No event recorded for this filter.</div>';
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
  if (elements.logBadge) elements.logBadge.textContent = '0 events';
  if (elements.logsBody) {
    elements.logsBody.innerHTML = '<div class="log-empty-state">Console cleared. Waiting for the next events...</div>';
  }
  showToast('Event log cleared');
}

function copyTextSafely(text, successMessage = 'Copied to the clipboard') {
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
    showToast('Copy failed');
  }
}

// DOMParser produit un document inerte : aucun script ni chargement d'image n'est déclenché
function htmlToText(html) {
  return new DOMParser().parseFromString(String(html), 'text/html').body.textContent || '';
}

function copyAllLogsToClipboard() {
  if (state.logs.length === 0) {
    showToast('No log to copy');
    return;
  }

  const text = state.logs
    .map((l) => `[${l.time}] [${l.source.toUpperCase()}] [${l.action}] ${htmlToText(l.message)}`)
    .join('\n');

  copyTextSafely(text, `${state.logs.length} log entries copied to the clipboard`);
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
        <select class="pane-provider-select" title="Choose the map shown in this pane">
          ${PROVIDERS.map((o) => `<option value="${o.id}"${o.id === p.id ? ' selected' : ''}>${o.icon} ${o.name}</option>`).join('')}
        </select>
      </div>
      <div class="pane-actions">
        <button class="pane-btn btn-pane-lock" title="Temporarily unsync this map">🔓</button>
        <button class="pane-btn btn-pane-reload" title="Reload this map">🔄</button>
        <button class="pane-btn btn-pane-external" title="Open in the external browser">↗</button>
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
    const initialUrl = providerUrl(p);
    wv.src = initialUrl;
    lastSentUrl.set(p.id, initialUrl);
    lastAppliedView.set(p.id, snapshotView());
    untouched.add(p.id);

    // Écoute des événements de la WebView
    attachWebviewEvents(wv, p);

    // Réticule propre au panneau, centré sur la webview (affiché via .show-crosshair sur le conteneur)
    const crosshair = document.createElement('div');
    crosshair.className = 'crosshair-overlay';
    crosshair.innerHTML = '<div class="crosshair-circle"></div><div class="crosshair-line h"></div><div class="crosshair-line v"></div>';

    webviewWrapper.appendChild(wv);

    const fires = document.createElement('div');
    fires.className = 'fires-overlay hidden';
    fires.innerHTML = '<canvas></canvas><span class="fires-credit">Fires: NASA FIRMS</span>';
    webviewWrapper.appendChild(fires);
    webviewWrapper.appendChild(crosshair);

    // Point du curseur miroir (F8), positionné par showMirrorCursor
    const mirror = document.createElement('div');
    mirror.className = 'mirror-cursor hidden';
    webviewWrapper.appendChild(mirror);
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
      assignPaneSlot(p.id, newId);
    });

    // F3 : verrou de synchronisation propre à ce panneau
    toolbar.querySelector('.btn-pane-lock').addEventListener('click', () => togglePaneLock(p.id));

    // Boutons de toolbar du pane
    toolbar.querySelector('.btn-pane-reload').addEventListener('click', () => {
      reloadMap(p);
      logEvent(p.id, 'RELOAD', `Manual reload of ${p.name}.`);
    });

    toolbar.querySelector('.btn-pane-external').addEventListener('click', () => {
      const currentUrl = wv.getURL ? wv.getURL() : p.getUrl(state.lat, state.lng, state.zoom, state.layer);
      logEvent(p.id, 'EXTERNAL_OPEN', `${p.name} opened externally: ${escapeHtml(currentUrl)}`);
      if (window.multimap && window.multimap.openExternal) {
        window.multimap.openExternal(currentUrl);
      }
    });
  });
}

/* ==========================================================================
   GESTION DES ÉVÉNEMENTS DES WEBVIEWS (SYNCHRONISATION)
   ========================================================================== */
// Maps that kept a decimal zoom while the others were rounded (see snapZoomIfNeeded): correcting them
// means a reload, which waits until the user has moved on to another map.
const keptOwnZoom = new Set();

// Maps the user has not touched since the last view sent to them: what they display is known
const untouched = new Set();

function setLeader(providerId) {
  state.lastInteractedProvider = providerId;
  const toCorrect = [...keptOwnZoom].filter((id) => id !== providerId);
  if (toCorrect.length > 0) synchronizeViews(null, toCorrect);
}

// Reloading the current address would lose the view of the sites whose URL does not tell the displayed
// center (Apple, Yandex): open the address of the view instead.
function reloadMap(provider) {
  const { id } = provider;
  const wv = webviews.get(id);
  const followed = state.isSyncActive && !state.lockedPanes.has(id);
  const shown = shownView(provider);
  realignments.delete(id); // asked by the user: every attempt is available again
  if (followed) {
    markPending(id, commonZoom());
    untouched.add(id);
    keptOwnZoom.delete(id);
    lastAppliedView.set(id, { ...snapshotView(), zoom: commonZoom() });
  }
  const target = followed ? freshUrl(provider) : null;
  if (providerUrl(provider).includes('#') || (!followed && !shown)) return wv.reload(); // position in the fragment
  const layer = shown && shown.layerExplicit ? shown.layer : state.layer;
  const url = target || provider.getUrl(shown.lat, shown.lng, shown.zoom, layer);
  lastSentUrl.set(id, url);
  sentPageLoaded.delete(id);
  wv.loadURL(url).catch(() => {}); // rejected when another navigation replaces this one
}

function attachWebviewEvents(wv, provider) {
  // 1. Interaction réelle de l'utilisateur dans la carte : elle devient maître,
  //    et une éventuelle attente d'écho sur cette carte est levée.
  wv.addEventListener('ipc-message', (event) => {
    if (event.channel === 'user-interaction') {
      untouched.delete(provider.id);
      setLeader(provider.id);
      // A view on its way to this map is not forgotten: sent again unless the gesture moves the map
      if (pendingSync.delete(provider.id)) deferOrder(provider.id);
      onGesturePhase(provider.id, event.args[0]);
    }
    if (event.channel === 'pointer-pos') {
      const [x, y, w, h, pressed] = event.args;
      if (gestureActive.get(provider.id)) {
        if (pressed) lastTouchAt.set(provider.id, Date.now());
        else onGesturePhase(provider.id, 'up'); // released outside the map
      }
      showMirrorCursor(provider.id, x - w / 2, y - h / 2);
    }
    if (event.channel === 'pointer-leave') {
      hideMirrorCursors();
    }
  });

  // 2. Navigations internes (pushState / replaceState / hash) et navigations complètes.
  //    Électron les émet nativement : plus besoin de hooker history dans la page.
  wv.addEventListener('did-navigate-in-page', (event) => {
    if (event.isMainFrame === false) return;
    requested.delete(wv);
    onGuestUrl(provider, event.url);
  });
  wv.addEventListener('did-navigate', (event) => {
    requested.delete(wv);
    onGuestUrl(provider, event.url);
  });

  // À chaque chargement de page : CSS, script et bannières de consentement propres au fournisseur
  wv.addEventListener('dom-ready', () => {
    navigating.delete(provider.id);
    applyGuestCustomizations(wv, provider);
    checkLoadedView(provider, wv);
  });

  wv.addEventListener('did-finish-load', () => {
    logEvent(provider.id, 'LOAD_COMPLETE', `<strong>${provider.name}</strong> loaded.`);
  });
}

/* --------------------------------------------------------------------------
   Compensation du décalage propre à un site (urlCenterShiftPx, Yandex)
   -------------------------------------------------------------------------- */
/*
 * Écart entre la position RAPPORTÉE par une carte (son URL) et ce qui est réellement affiché au
 * centre du panneau, en pixels écran : visible = rapportée + (x, y) ; x > 0 vers l'est, y > 0 vers
 * le sud. Cas connus :
 *  - Yandex : après repli du volet, l'URL indique un point 210 px à l'est du centre → x = −210 ;
 *  - Bing : MapLibre centre sur son conteneur, qui commence sous la barre de recherche → y ≈ −40.
 * Mesuré à chaque chargement (guestScript) et, pour Bing, à chaque déplacement (applyViewScript).
 */
const reportedOffset = new Map(); // id -> { x, y } mesuré, prioritaire sur la valeur déclarée

function currentReportedOffset(provider) {
  if (reportedOffset.has(provider.id)) return reportedOffset.get(provider.id);
  return { x: provider.urlCenterShiftPx ? -provider.urlCenterShiftPx : 0, y: 0 };
}

function setReportedOffset(provider, x, y, reason) {
  const next = { x: Math.round(x), y: Math.round(y) };
  const prev = currentReportedOffset(provider);
  reportedOffset.set(provider.id, next);
  if (Math.abs(prev.x - next.x) > 2 || Math.abs(prev.y - next.y) > 2) {
    logEvent(provider.id, 'OFFSET_CALIBRATION', `Offset between displayed center and reported position: x=${next.x} px, y=${next.y} px (${escapeHtml(reason)}).`);
  }
}

// A resized pane keeps its center only if the site handles it well, and its center offset changes:
// send the view again, once the size is stable. Reloading maps (no script) keep their center.
const RESIZE_SETTLE_MS = 500;
const resizeTimers = new Map();
function onPaneResized(providerId) {
  clearTimeout(resizeTimers.get(providerId));
  resizeTimers.set(providerId, setTimeout(() => {
    resizeTimers.delete(providerId);
    if (isStartupGracePeriod || gestureActive.get(providerId)) return;
    if (fastPathOk.get(providerId) === true) synchronizeViews(null, [providerId], { live: true });
  }, RESIZE_SETTLE_MS));
}

function watchPaneSizes() {
  const observer = new ResizeObserver((entries) => entries.forEach((entry) => {
    if (entry.contentRect.width > 0) onPaneResized(entry.target.dataset.providerId);
  }));
  document.querySelectorAll('.map-pane').forEach((pane) => observer.observe(pane));
}

// What a map shows, as far as its page tells: position, zoom, and layer when it is stated
function shownView(provider) {
  if (directReadOk.has(provider.id)) return lastDirectRead.get(provider.id) || null;
  try {
    const url = webviews.get(provider.id).getURL();
    const raw = provider.parseUrl(url, { altitudeK: currentAltitudeK(provider, url) });
    return raw && correctReportedView(provider, raw, url);
  } catch (e) { return null; } // webview not ready yet
}

function isAligned(provider) {
  const shown = shownView(provider);
  // Nothing to compare (Street View, consent page, startup...): left alone, unless an order got no answer
  if (!shown) return !unansweredOrders.has(provider.id);
  const fine = supportsFractionalZoom(provider);
  // A decimal zoom must be rounded for every map as soon as this one takes part (see snapZoomIfNeeded)
  if (!fine && !snapTimer && Math.abs(state.zoom - MultiMapGeo.urlZoom(state.zoom)) > 0.01) return false;
  const expected = { ...snapshotView(), zoom: commonZoom() };
  if (snapTimer && state.lastInteractedProvider === provider.id) expected.zoom = state.zoom; // rounded later
  const limit = currentZoomLimit(provider.id);
  if (limit && Math.sign(expected.zoom - limit.zoom) === limit.direction && Math.abs(shown.zoom - limit.zoom) < 0.15) expected.zoom = limit.zoom;
  // The only accepted difference, see keptOwnZoom
  if (keptOwnZoom.has(provider.id) && state.lastInteractedProvider === provider.id && Math.abs(shown.zoom - expected.zoom) <= 0.51
    && PROVIDERS.some((p) => isPaneVisible(p.id) && !state.lockedPanes.has(p.id) && !supportsFractionalZoom(p))) expected.zoom = shown.zoom;
  return matchesExpectedView(shown, expected, 1.5);
}

// Last line of defence: whatever went wrong (order lost, page arriving late, move made while the
// synchronization was paused...), a map at rest that does not show the common view receives it again.
// The number of attempts is limited for each view: a site that does not obey must not reload forever.
const MAX_REALIGNMENTS = 3;
const ALIGNED_MS = 10000;
const MISALIGNED_MS = 1500; // a page that settles is not an error
const realignments = new Map(); // id -> { key, since, attempts }

function realignmentOf(id) {
  const key = JSON.stringify(snapshotView());
  let entry = realignments.get(id);
  if (!entry || entry.key !== key) {
    entry = { key, since: null, alignedSince: null, attempts: 0 };
    realignments.set(id, entry);
  }
  return entry;
}

// Zoom that a site did not go past, here and in this layer: imagery is not as detailed everywhere.
// Without it, every move would make the app insist again. Forgotten as soon as the user goes elsewhere.
const ZOOM_LIMIT_AREA_PX = 2000;
const zoomLimit = new Map(); // id -> { lat, lng, layer, zoom, direction: 1 (cannot zoom in) or -1 (out) }

function currentZoomLimit(id) {
  const limit = zoomLimit.get(id);
  if (!limit) return null;
  const perPixel = MultiMapGeo.degreesPerPixel(limit.zoom);
  const px = Math.hypot(MultiMapGeo.lngDistance(state.lng, limit.lng), state.lat - limit.lat) / perPixel;
  if (limit.layer === state.layer && px < ZOOM_LIMIT_AREA_PX) return limit;
  zoomLimit.delete(id);
  return null;
}

function realignIfNeeded(provider, wv) {
  const { id } = provider;
  if (!canReportView(provider) || isBeingHandled(id) || isPageComing(wv)) return;
  if (deferredOrders.has(id) || scheduledSyncSource) return; // an order is about to leave
  const pending = pendingSync.get(id);
  if (pending && Date.now() < pending.until) return;
  pendingSync.delete(id);

  const entry = realignmentOf(id);
  if (isAligned(provider)) {
    entry.since = null;
    // Really there, and not a page about to move again: a later incident gets every attempt
    if (entry.alignedSince === null) entry.alignedSince = Date.now();
    else if (Date.now() - entry.alignedSince > ALIGNED_MS) entry.attempts = 0;
    return;
  }
  entry.alignedSince = null;
  if (entry.since === null) entry.since = Date.now();
  if (entry.attempts >= MAX_REALIGNMENTS) {
    const shown = shownView(provider);
    if (shown && matchesExpectedView({ ...shown, zoom: 0 }, snapshotView())) {
      zoomLimit.set(id, { ...snapshotView(), zoom: shown.zoom, direction: Math.sign(commonZoom() - shown.zoom) });
    }
    return;
  }
  if (!pending && Date.now() - entry.since < MISALIGNED_MS) return;

  entry.attempts++;
  entry.since = null;
  const shown = shownView(provider);
  const found = shown
    ? `${MultiMapGeo.lngDeltaInPixels(state.lng, shown.lng, state.zoom).toFixed(1)} px, zoom ${formatZoom(shown.zoom)}, ${escapeHtml(String(shown.layer))}`
    : 'no map shown';
  logEvent(id, 'SYNC_RETRY', `Expected view not reached (${found}): sent again (${entry.attempts}/${MAX_REALIGNMENTS}).`);
  requested.delete(wv);
  navigating.delete(id); // the awaited page never came
  synchronizeViews(null, [id], { attempt: entry.attempts });
}

function needsRealignment(provider) {
  if (viewDiffersFromState(lastAppliedView.get(provider.id))) return true;
  const pending = pendingSync.get(provider.id);
  return !(pending && Date.now() < pending.until) && !isAligned(provider); // else already on its way
}

// Realigns at once the given maps that do not show the common view
function realignNow(ids) {
  const stale = followedMaps().filter((p) => ids.includes(p.id) && needsRealignment(p)).map((p) => p.id);
  if (stale.length > 0) synchronizeViews(null, stale);
  return stale;
}

// A page that has just loaded may have been requested for an earlier view: no need to wait for
// realignIfNeeded. The position comes from the address asked for, not rewritten by the site yet.
function checkLoadedView(provider, wv) {
  sentPageLoaded.add(provider.id);
  unansweredOrders.delete(provider.id);
  requested.delete(wv);
  directReadOk.delete(provider.id);
  lastDirectView.delete(provider.id);
  if (isStartupGracePeriod || !state.isSyncActive || state.lockedPanes.has(provider.id)) return;
  const loaded = provider.parseUrl(wv.getURL(), { altitudeK: currentAltitudeK(provider) });
  if (!loaded) return;
  const zoomOk = Math.abs(loaded.zoom - MultiMapGeo.urlZoom(state.zoom)) <= 1; // rounded in some addresses
  if (zoomOk && matchesExpectedView({ ...loaded, zoom: state.zoom }, snapshotView())) return;
  // A site that opens another view than the one requested must not be reloaded forever
  const entry = realignmentOf(provider.id);
  if (entry.attempts >= MAX_REALIGNMENTS) return;
  if (pendingSync.has(provider.id)) {
    entry.attempts++;
    navigateWebview(wv, freshUrl(provider));
  } else if (provider.id !== state.lastInteractedProvider) {
    entry.attempts++;
    synchronizeViews(null, [provider.id]);
  }
}

// URL de la vue courante pour ce fournisseur. Pas de compensation à l'envoi par URL : la carte
// centre la position demandée sur sa zone de carte ; seul ce qu'elle RAPPORTE est corrigé.
// Same view under an address never requested, for the sites that may ignore one already used
function freshUrl(provider) {
  const url = providerUrl(provider);
  return provider.retryUrl ? provider.retryUrl(url) : url;
}

function providerUrl(provider) {
  return provider.getUrl(state.lat, state.lng, commonZoom(), state.layer);
}

function showsSentAddress(provider, parsed) {
  if (!lastSentUrl.has(provider.id)) return false;
  const sent = provider.parseUrl(lastSentUrl.get(provider.id));
  return Boolean(sent) && Math.abs(sent.zoom - parsed.zoom) < 0.05
    && matchesExpectedView({ ...parsed, layerExplicit: false }, sent, 1);
}

// Once the loaded page has shown another address, the one we sent has no special meaning any more
function forgetSentAddress(provider, url) {
  if (!sentPageLoaded.has(provider.id)) return;
  const parsed = provider.parseUrl(url);
  if (parsed && !showsSentAddress(provider, parsed)) lastSentUrl.delete(provider.id);
}

// Position réellement affichée au centre du panneau, à partir de celle que la carte rapporte
function correctReportedView(provider, parsed, url) {
  // Yandex shifts its address only once its sidebar is collapsed: until then, it is the one we asked for
  if (provider.urlCenterShiftPx && showsSentAddress(provider, parsed)) return parsed;
  const { x, y } = currentReportedOffset(provider);
  if (!x && !y) return parsed;
  return { ...parsed, ...MultiMapGeo.shiftByPixels(parsed, x, y, parsed.zoom || state.zoom) };
}

// Calibrage à partir de ce que renvoie le script invité d'une carte
function calibrateFromGuest(provider, info) {
  // Mesure directe de l'écart (Bing : conteneur MapLibre vs panneau)
  if (Number.isFinite(info.offsetX) && Number.isFinite(info.offsetY)) {
    setReportedOffset(provider, info.offsetX, info.offsetY, 'map area measured');
    return;
  }
  // Yandex : décalage de l'URL au repli du volet (URL avant / après)
  if (!provider.urlCenterShiftPx) return;
  if (info.clicked === false && info.reason === 'already collapsed') {
    setReportedOffset(provider, 0, 0, 'sidebar already collapsed');
    return;
  }
  if (!info.clicked || !info.before || !info.after) return;
  const before = provider.parseUrl(info.before);
  const after = provider.parseUrl(info.after);
  if (!before || !after) return;
  const measured = MultiMapGeo.lngDeltaInPixels(before.lng, after.lng, before.zoom);
  if (measured > 50 && measured < 800) setReportedOffset(provider, -measured, 0, 'sidebar collapsed');
}

/* --------------------------------------------------------------------------
   "Map only" mode: hides the sites' own interface (mapOnly in providers.js)
   -------------------------------------------------------------------------- */
// The stylesheet is inserted at each page load; this only toggles the attribute it depends on.
// The resize event lets the map fill the space released by collapsed bars.
function applyMapOnlyAttribute(wv) {
  return wv.executeJavaScript(`
    document.documentElement.toggleAttribute('${MAP_ONLY_ATTRIBUTE}', ${state.mapOnly});
    window.dispatchEvent(new Event('resize'));
    true`);
}

function setMapOnly(enabled) {
  state.mapOnly = enabled;
  elements.btnToggleMapOnly.classList.toggle('active', enabled);
  PROVIDERS.forEach((p) => {
    const wv = webviews.get(p.id);
    if (!wv || !p.mapOnly) return;
    // executeJavaScript throws while the webview is not ready: dom-ready will apply the state
    try {
      applyMapOnlyAttribute(wv).then(async () => {
        if (!p.mapOnly.collapse) return;
        // The map area was resized: measure its center again (Bing), then realign the map
        if (p.guestScript) calibrateFromGuest(p, (await wv.executeJavaScript(p.guestScript)) || {});
        synchronizeViews(null, [p.id]);
      }).catch(() => {});
    } catch (e) {}
  });
}

function applyGuestCustomizations(wv, provider) {
  if (provider.mapOnly) {
    wv.insertCSS(buildMapOnlyCss(provider.mapOnly)).catch(() => {});
    applyMapOnlyAttribute(wv).catch(() => {});
  }
  if (provider.guestCss) {
    wv.insertCSS(provider.guestCss).catch(() => {});
  }
  if (provider.guestScript) {
    wv.executeJavaScript(provider.guestScript).then((info) => {
      if (info && typeof info === 'object') {
        const text = Object.entries(info).map(([k, v]) => `${k}=${escapeHtml(String(v))}`).join(' · ');
        logEvent(provider.id, 'GUEST_SCRIPT', text);
        calibrateFromGuest(provider, info);
        // Map area changed by the script: send the current view again
        const entry = realignmentOf(provider.id);
        // Part of a normal load, unless the page came with the wrong layer: it is then loaded again
        const shown = shownView(provider);
        const wrongLayer = Boolean(shown && shown.layerExplicit && shown.layer !== state.layer);
        if (info.realign && (!wrongLayer || entry.attempts < MAX_REALIGNMENTS)) {
          if (wrongLayer) entry.attempts++;
          synchronizeViews(null, [provider.id]);
        }
      }
    }).catch(() => {});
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

/* --------------------------------------------------------------------------
   Zoom décimal (F9) : seulement si TOUTES les cartes visibles savent l'afficher
   -------------------------------------------------------------------------- */
// fractionalZoom peut dépendre de la couche (Google : décimal en Plan, entier en Satellite)
function supportsFractionalZoom(provider) {
  return typeof provider.fractionalZoom === 'function'
    ? Boolean(provider.fractionalZoom(state.layer))
    : Boolean(provider.fractionalZoom);
}

// Si une carte visible n'affiche que des zooms entiers (Google en Satellite, OSM), toutes les cartes
// s'alignent sur le zoom entier le plus proche, y compris la carte manipulée quand elle peut être
// recalée sans rechargement : sinon elles montreraient des échelles différentes (rapport 2^0,3…).
// Returns true when the common zoom has been rounded. The map in use is corrected only once it is left
// alone: rounding it between two wheel notches or under a held button would undo the gesture.
const SNAP_IDLE_MS = 1000;
let snapTimer = null;

function followedMaps() {
  return PROVIDERS.filter((p) => isPaneVisible(p.id) && webviews.has(p.id) && !state.lockedPanes.has(p.id));
}

// Zoom to show on every map. While the rounding of state.zoom waits, the other maps already get it.
function commonZoom() {
  return followedMaps().some((p) => !supportsFractionalZoom(p))
    ? MultiMapGeo.urlZoom(state.zoom) : MultiMapGeo.urlZoomFine(state.zoom);
}

function snapZoomIfNeeded(sourceProviderId = null) {
  const integerOnly = followedMaps().filter((p) => !supportsFractionalZoom(p));
  const rounded = MultiMapGeo.urlZoom(state.zoom);
  if (integerOnly.length === 0 || Math.abs(state.zoom - rounded) < 0.01) return false;

  const leader = state.lastInteractedProvider || sourceProviderId;
  if (leader && isBeingHandled(leader, SNAP_IDLE_MS)) {
    clearTimeout(snapTimer);
    snapTimer = setTimeout(() => {
      snapTimer = null;
      if (state.isSyncActive && snapZoomIfNeeded()) realignNow(PROVIDERS.map((p) => p.id).filter((id) => id !== state.lastInteractedProvider));
    }, SNAP_IDLE_MS);
    return false;
  }

  logEvent('sync', 'ZOOM_SNAP', `Zoom ${formatZoom(state.zoom)} → ${rounded}: <strong>${integerOnly.map((p) => p.name).join(', ')}</strong> only supports integer zooms.`);
  state.zoom = rounded;
  updateCoordsUI();

  // Recaler la carte manipulée, sans rechargement (chemin direct seulement)
  const source = followedMaps().find((p) => p.id === leader);
  if (!source || !supportsFractionalZoom(source)) return true;
  const keepOwnZoom = () => {
    keptOwnZoom.add(source.id);
    scheduleFires();
  };
  if (typeof source.applyViewScript === 'function') {
    webviews.get(source.id).executeJavaScript(source.applyViewScript({ lat: state.lat, lng: state.lng, zoom: rounded }))
      .then((result) => { if (!result) keepOwnZoom(); })
      .catch(() => {});
  } else {
    keepOwnZoom();
  }
  return true;
}

/* --------------------------------------------------------------------------
   Calibrage distance → zoom (Google Satellite)
   En Satellite, Google écrit une distance en mètres (« 691m », « 850a ») au lieu du zoom ; sa
   conversion dépend de la taille du panneau. Sur l'écho d'une sync, le zoom affiché est connu
   (celui qu'on a envoyé) : on en déduit la constante K pour cette unité et cette taille de panneau.
   -------------------------------------------------------------------------- */
// Measured: the constant is proportional to the pane height (356 px and 780 px give the same ratio),
// so it is stored per pixel and survives a change of layout.
const altitudeK = new Map(); // id -> { a, m }, per pixel of height
const DEFAULT_K_PER_PX = GOOGLE_ALTITUDE_K / 543;

const lastHeight = new Map();  // id -> last height while visible (0 when hidden)
const heightOfUrl = new Map(); // id -> { url, height } when the site wrote its last address
function paneHeight(provider) {
  const wv = webviews.get(provider.id);
  if (wv && wv.clientHeight) lastHeight.set(provider.id, wv.clientHeight);
  return lastHeight.get(provider.id) || 543;
}

function currentAltitudeK(provider, url) {
  const { a = DEFAULT_K_PER_PX, m = DEFAULT_K_PER_PX } = altitudeK.get(provider.id) || {};
  const written = heightOfUrl.get(provider.id);
  const height = written && written.url === url ? written.height : paneHeight(provider);
  return { a: a * height, m: m * height };
}

function calibrateAltitude(provider, rawParsed, expected) {
  // Seulement si l'écho est bien à la position envoyée (sinon ce n'est pas notre vue)
  const coordTol = Math.max(0.0005, 360 / Math.pow(2, expected.zoom + 5));
  if (Math.abs(rawParsed.lat - expected.lat) > coordTol
    || MultiMapGeo.lngDistance(rawParsed.lng, expected.lng) > coordTol) return null;

  const K = googleAltitudeK(rawParsed.altitude, expected.zoom, rawParsed.lat);
  if (!(K > GOOGLE_ALTITUDE_K / 8 && K < GOOGLE_ALTITUDE_K * 8)) return null; // valeur aberrante

  const unit = rawParsed.altitudeUnit;
  const current = altitudeK.get(provider.id) || {};
  const previous = currentAltitudeK(provider)[unit];
  // The constant is known from the pane height: a large correction means another zoom is displayed
  if (unit === 'm' && Math.abs(Math.log2(previous / K)) > 0.5) return null;
  altitudeK.set(provider.id, { ...current, [unit]: K / paneHeight(provider) });
  const before = Math.log2(previous / K); // écart de zoom corrigé
  if (Math.abs(before) > 0.05) {
    logEvent(provider.id, 'ZOOM_CALIBRATION', `Distance → zoom conversion recalibrated ("${unit}"): corrected by ${before > 0 ? '+' : ''}${before.toFixed(2)} zoom.`);
  }
  // Relecture avec la nouvelle constante : l'écho retombe exactement sur le zoom envoyé
  return { ...rawParsed, zoom: MultiMapGeo.clampZoom(Math.log2(K * Math.max(0.08, Math.cos(rawParsed.lat * Math.PI / 180)) / rawParsed.altitude)) };
}

/**
 * Point d'entrée unique des URL remontées par les webviews (événements + polling).
 * Déduplique : une même URL n'est traitée qu'une fois par fournisseur.
 */
const lastSeenUrl = new Map();
function onGuestUrl(provider, url) {
  if (directReadOk.has(provider.id)) return; // position read from the map itself, see pollDirectView
  if (!url || url === lastSeenUrl.get(provider.id)) return;
  lastSeenUrl.set(provider.id, url);
  heightOfUrl.set(provider.id, { url, height: paneHeight(provider) });
  forgetSentAddress(provider, url);
  handleUrlChange(provider, url);
}

// Providers with readViewScript: the view is read from the map object instead of the URL.
// The URL stays the fallback as long as the script returns nothing.
const directReadOk = new Set(); // ids whose last direct read succeeded
const lastDirectView = new Map(); // id -> key of the last view handled
const lastDirectRead = new Map(); // id -> last view read
function pollDirectView(provider, wv) {
  wv.executeJavaScript(provider.readViewScript).then((view) => {
    if (!view || ![view.lat, view.lng, view.zoom].every(Number.isFinite)) {
      directReadOk.delete(provider.id);
      return;
    }
    directReadOk.add(provider.id);
    const read = { ...MultiMapGeo.normalizeReading(view), layer: view.layer, layerExplicit: Boolean(view.layer) };
    lastDirectRead.set(provider.id, read);
    const key = `${view.lat.toFixed(6)},${view.lng.toFixed(6)},${view.zoom.toFixed(2)},${view.layer}`;
    if (lastDirectView.get(provider.id) === key) return;
    lastDirectView.set(provider.id, key);
    if (canReportView(provider)) handleReportedView(provider, read);
  }).catch(() => directReadOk.delete(provider.id));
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

// A map being handled receives no order: it would move under the mouse, and the gesture would be taken
// for the effect of the order. The order waits, and is dropped if the gesture moves the map.
const HANDLED_MS = 400;
const HELD_MAX_MS = 30000; // without any movement; a release outside the map is seen at the next one
const lastTouchAt = new Map();
const deferredOrders = new Set();

function isBeingHandled(providerId, idleMs = HANDLED_MS) {
  const elapsed = Date.now() - (lastTouchAt.has(providerId) ? lastTouchAt.get(providerId) : -Infinity);
  return elapsed < (gestureActive.get(providerId) ? HELD_MAX_MS : idleMs);
}

function deferOrder(providerId) {
  if (deferredOrders.has(providerId)) return;
  deferredOrders.add(providerId);
  const check = () => {
    if (!deferredOrders.has(providerId)) return;
    const wv = webviews.get(providerId);
    if (isBeingHandled(providerId) || (wv && isPageComing(wv))) return void setTimeout(check, HANDLED_MS);
    deferredOrders.delete(providerId);
    realignNow([providerId]); // nothing to send if the awaited page has arrived meanwhile
  };
  setTimeout(check, HANDLED_MS);
}

function onGesturePhase(providerId, phase) {
  lastTouchAt.set(providerId, Date.now());
  suspendFires(providerId, phase === 'down');
  if (phase === 'down') {
    gestureActive.set(providerId, true);
    hideMirrorCursors();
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
    ? `<strong>${provider.name}</strong>: reload-free synchronization active (live tracking).`
    : `<strong>${provider.name}</strong>: map object not found in the page, falling back to reloads.`);
}

// 1. Ignorer pendant la phase de démarrage ou si la sync est désactivée
// 2. Ignorer formellement tout changement venant d'un panneau masqué / en arrière-plan,
//    ou d'un panneau désynchronisé par l'utilisateur (F3)
function canReportView(provider) {
  return !isStartupGracePeriod && state.isSyncActive
    && isPaneVisible(provider.id) && !state.lockedPanes.has(provider.id);
}

/**
 * Traite le changement d'URL d'un fournisseur
 */
function handleUrlChange(sourceProvider, newUrl) {
  if (!canReportView(sourceProvider)) return;

  const pending = pendingSync.get(sourceProvider.id);
  let rawParsed = sourceProvider.parseUrl(newUrl, { altitudeK: currentAltitudeK(sourceProvider) });
  if (!rawParsed || isNaN(rawParsed.lat) || isNaN(rawParsed.lng)) return;
  // Google Satellite: distance to zoom calibration, while the displayed zoom is known. Google may
  // write the distance after the expected URL was already seen, hence the last view sent.
  const known = pending ? pending.view
    : untouched.has(sourceProvider.id) ? lastAppliedView.get(sourceProvider.id) : null;
  if (known && rawParsed.altitude) {
    rawParsed = calibrateAltitude(sourceProvider, rawParsed, { ...known, zoom: MultiMapGeo.urlZoom(known.zoom) }) || rawParsed;
  }
  // Position réellement affichée au centre (URL décalée chez certains sites, voir urlCenterShiftPx)
  handleReportedView(sourceProvider, correctReportedView(sourceProvider, rawParsed, newUrl));
}

// Handles the view displayed by a map, whether it comes from its URL or from a direct read
function handleReportedView(sourceProvider, parsed) {
  const pending = pendingSync.get(sourceProvider.id);

  // 3. Carte en attente d'écho après une sync : l'écho attendu lève l'attente,
  //    tout le reste (URL intermédiaires du rechargement) est ignoré.
  if (pending) {
    if (matchesExpectedView(parsed, pending.view)) {
      pendingSync.delete(sourceProvider.id);
      return;
    }
    return; // after the delay, realignIfNeeded sends the view again
  }

  // 4. Seule la carte avec laquelle l'utilisateur a interagi en dernier pilote les autres.
  //    Sans carte maître (démarrage, après une recherche ou un favori), AUCUNE carte ne pilote :
  //    sinon les réajustements spontanés d'un site (volet replié, URL réécrite avec moins de
  //    décimales) étaient pris pour des déplacements et propagés en boucle.
  if (!state.lastInteractedProvider || sourceProvider.id !== state.lastInteractedProvider) {
    return;
  }

  // Calculer l'écart avec les coordonnées courantes
  // in pixels: a degree of latitude covers more of them away from the equator
  const perPixel = MultiMapGeo.degreesPerPixel(state.zoom);
  const movedPx = Math.hypot(MultiMapGeo.lngDistance(state.lng, parsed.lng) / perPixel, // 180° meridian included
    (state.lat - parsed.lat) / perPixel / Math.max(0.05, Math.cos(state.lat * Math.PI / 180)));
  // Beyond the common maximum, the map is brought back to it by realignIfNeeded
  const zoomDiff = parsed.zoom ? Math.abs(state.zoom - MultiMapGeo.clampZoom(parsed.zoom)) : 0;

  // Just above the rounding of the sites (0.1): a larger threshold lost the end of smooth zooms
  const zoomThreshold = 0.06;

  const moved = movedPx > 1 || zoomDiff > zoomThreshold;

  // Bascule de couche depuis l'interface native d'une carte (ex : Satellite dans Bing, Apple, Yandex).
  // Traitée même sans déplacement, mais seulement si l'URL porte explicitement le paramètre de couche.
  const layerChanged = Boolean(parsed.layer) && parsed.layerExplicit !== false && parsed.layer !== state.layer;

  if (moved || layerChanged) {
    deferredOrders.delete(sourceProvider.id);
    if (moved) {
      Object.assign(state, MultiMapGeo.normalizeView(parsed, state.zoom));

      logEvent(sourceProvider.id, 'MOVE', `Moved to <span class="highlight">[${state.lat.toFixed(6)}, ${state.lng.toFixed(6)}]</span> (Zoom ${state.zoom}) | Layer: <span class="badge-param">${parsed.layer || state.layer}</span>`);
    }

    if (layerChanged) {
      logEvent(sourceProvider.id, 'LAYER_DETECT', `Layer switched from the site's own interface: ${parsed.layer}`);
      setGlobalLayer(parsed.layer, false);
      lastAppliedView.set(sourceProvider.id, snapshotView());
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
const lastOrder = new Map(); // id -> number of the last view sent to this map
let orderCount = 0;
function synchronizeViews(sourceProviderId = null, onlyIds = null, options = {}) {
  if (!state.isSyncActive && !options.force) return;

  // Zoom commun entier si une carte visible ne sait pas afficher de zoom décimal (fin de geste).
  // The common zoom has then changed: every map is concerned, even if the order was for some of them.
  if (!options.live && snapZoomIfNeeded(sourceProviderId) && onlyIds) {
    const wanted = onlyIds;
    onlyIds = followedMaps()
      .filter((p) => wanted.includes(p.id) || (p.id !== state.lastInteractedProvider && needsRealignment(p)))
      .map((p) => p.id);
  }

  const targetProviders = PROVIDERS.filter((p) =>
    p.id !== sourceProviderId // Ne pas ré-impacter la carte source
    && isPaneVisible(p.id) // Ne synchroniser QUE les panneaux actuellement visibles
    && (!onlyIds || onlyIds.includes(p.id))
    && webviews.has(p.id)
    && !state.lockedPanes.has(p.id) // F3 : panneau désynchronisé
  );

  // La carte source est, par définition, déjà à la position courante
  // (its layer stays the one it shows: a layer change may be waiting for the end of its gesture)
  if (sourceProviderId) {
    const previous = lastAppliedView.get(sourceProviderId);
    lastAppliedView.set(sourceProviderId, { ...snapshotView(), layer: previous ? previous.layer : state.layer });
    if (previous && previous.layer !== state.layer) deferOrder(sourceProviderId);
  }
  if (targetProviders.length === 0) return;

  targetProviders.filter((p) => isBeingHandled(p.id)).forEach((p) => deferOrder(p.id));
  const targets = targetProviders.filter((p) => !isBeingHandled(p.id)).map((p) => p.name).join(', ');
  if (!options.live) logEvent('sync', 'SYNC_DISPATCH', `Source <strong>${sourceProviderId || 'Global'}</strong> → <span class="highlight">${targets}</span> at [${state.lat.toFixed(6)}, ${state.lng.toFixed(6)}] (Zoom ${formatZoom(state.zoom)})`);

  targetProviders.filter((p) => !isBeingHandled(p.id)).forEach((p) => {
    const wv = webviews.get(p.id);
    const targetUrl = options.attempt ? freshUrl(p) : providerUrl(p);
    const previousView = lastAppliedView.get(p.id);
    // F9 : zoom décimal conservé pour les cartes qui l'acceptent, entier sinon. During a gesture, the
    // maps that can follow it live do so without rounding.
    const sentZoom = options.live && supportsFractionalZoom(p) ? MultiMapGeo.urlZoomFine(state.zoom) : commonZoom();
    lastAppliedView.set(p.id, { ...snapshotView(), zoom: sentZoom });
    if (keptOwnZoom.delete(p.id)) scheduleFires();
    untouched.add(p.id);
    const order = ++orderCount;
    lastOrder.set(p.id, order);
    markPending(p.id, sentZoom, options.attempt); // les URL de cette carte sont ignorées jusqu'à l'écho attendu

    // Un changement de couche passe toujours par l'URL (les API in-page ne gèrent que centre/zoom, B4)
    // The layer may also have been changed on the site itself while the map was not followed
    const shown = shownView(p);
    const layerChanged = !previousView || previousView.layer !== state.layer
      || Boolean(shown && shown.layerExplicit && shown.layer !== state.layer);

    // Site qui mémorise la couche dans son stockage (Google) : le preload le purge avant un retour
    // en Plan (les messages IPC sont traités dans l'ordre, donc avant la navigation ci-dessous).
    if (p.resetStorageOnLayerChange && layerChanged) {
      try { wv.send('set-layer', state.layer); } catch (e) {}
    }

    // P1 : chemin sans rechargement si le fournisseur en propose un, repli sur l'URL sinon
    // A page being replaced would run the script and then disappear: use the URL
    const script = !layerChanged && !navigating.has(p.id) && !isPageComing(wv) && typeof p.applyViewScript === 'function'
      ? p.applyViewScript({ lat: state.lat, lng: state.lng, zoom: sentZoom })
      : null;

    if (!script) {
      // Fragment-only changes do not load a page
      if (layerChanged && !p.localPage && p.supportsSatellite !== false) navigating.add(p.id);
      navigateWebview(wv, targetUrl);
    } else {
      // executeJavaScript throws, instead of rejecting, while the webview is not ready
      new Promise((resolve) => resolve(wv.executeJavaScript(script))).then((result) => {
        // Le script renvoie true / false, ou { ok, offsetX, offsetY } quand il mesure l'écart entre
        // le centre de sa zone de carte et celui du panneau (Bing)
        const handled = result === true || Boolean(result && result.ok);
        if (handled && result && Number.isFinite(result.offsetX) && Number.isFinite(result.offsetY)) {
          setReportedOffset(p, result.offsetX, result.offsetY, 'map area measured');
        }
        reportFastPath(p, handled);
        // The answer comes later: a newer order must not be overwritten by this one
        if (!handled && lastOrder.get(p.id) === order) navigateWebview(wv, targetUrl);
      }).catch(() => {
        reportFastPath(p, false);
        if (lastOrder.get(p.id) === order) navigateWebview(wv, targetUrl);
      });
    }
  });

  if (!onlyIds && !options.live) {
    showToast(`Synced to ${state.lat.toFixed(4)}, ${state.lng.toFixed(4)} (Zoom ${formatZoom(state.zoom)})`);
  }
}

// Navigation d'une webview vers une URL : via le preload invité, avec repli sur loadURL
// Orders sent in quick succession are merged, the last one wins: a request cancelled by the next one
// can leave its URL unanswered for a long time, and the map stuck when it is asked for again (Google).
const NAVIGATION_MERGE_MS = 40;
const queuedNavigations = new Map(); // webview -> url
function navigateWebview(wv, url) {
  const queued = queuedNavigations.has(wv);
  queuedNavigations.set(wv, url);
  if (queued) return;
  setTimeout(() => {
    const last = queuedNavigations.get(wv);
    queuedNavigations.delete(wv);
    // The user may have taken the map meanwhile: its page must not disappear under the mouse
    const provider = PROVIDERS.find((p) => webviews.get(p.id) === wv);
    if (provider && isBeingHandled(provider.id)) {
      pendingSync.delete(provider.id);
      deferOrder(provider.id);
      return;
    }
    navigateNow(wv, last);
  }, NAVIGATION_MERGE_MS);
}

const lastSentUrl = new Map(); // id -> last address asked for
const sentPageLoaded = new Set(); // ids whose page has loaded since then
const unansweredOrders = new Set(); // ids with an order sent since their page last loaded
const requested = new Map(); // webview -> { url, at }, until the page answers
function isPageComing(wv) {
  const last = requested.get(wv);
  return queuedNavigations.has(wv) || Boolean(last && Date.now() - last.at < PENDING_TIMEOUT_MS);
}

function navigateNow(wv, url) {
  // Asking again for a page that is already on its way would only cancel and restart it
  const last = requested.get(wv);
  const coming = Boolean(last && Date.now() - last.at < PENDING_TIMEOUT_MS);
  if (coming && last.url === url) return;
  const replacing = coming;
  requested.set(wv, { url, at: Date.now() });
  for (const [id, w] of webviews) {
    if (w !== wv) continue;
    lastSentUrl.set(id, url);
    sentPageLoaded.delete(id);
    unansweredOrders.add(id);
  }
  try {
    wv.send('update-url', url, replacing);
  } catch (e) {
    try {
      wv.loadURL(url).catch(() => {});
    } catch (notReady) {
      wv.src = url; // works before the first page is ready
    }
  }
}

/* ==========================================================================
   CONTRÔLE DES COUCHES (PLAN / SATELLITE)
   ========================================================================== */
function setGlobalLayer(newLayer, triggerSync = true) {
  if (state.layer === newLayer && !triggerSync) return;
  state.layer = newLayer;
  realignments.clear(); // every user action gets all the attempts

  if (newLayer === 'satellite') {
    elements.btnLayerSatellite.classList.add('active');
    elements.btnLayerMap.classList.remove('active');
  } else {
    elements.btnLayerMap.classList.add('active');
    elements.btnLayerSatellite.classList.remove('active');
  }

  logEvent('sync', 'LAYER_SWITCH', `All maps switched to <span class="highlight">${newLayer === 'satellite' ? 'SATELLITE' : 'MAP'}</span>`);

  if (triggerSync) {
    // Même chemin qu'une sync de position : synchronizeViews voit que la couche diffère de la
    // dernière vue appliquée et passe par l'URL. Les panneaux masqués seront mis à jour quand ils
    // redeviendront visibles (B3).
    synchronizeViews(null, null, { force: true });
    showToast(`${newLayer === 'satellite' ? 'Satellite' : 'Map'} mode on`);
  }
}

/* ==========================================================================
   NAVIGATION & GESTION DES ONGLETS / LAYOUTS
   ========================================================================== */
function switchActiveTab(tabId) {
  state.activeTabId = tabId;
  logEvent('system', 'TAB_SELECT', `Showing tab <strong>${tabId.toUpperCase()}</strong>`);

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
  logEvent('system', 'LAYOUT_CHANGE', `Layout changed: <strong>${layoutMode.toUpperCase()}</strong>`);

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
  } else {
    // Duo ou grille : les cartes choisies, dans l'ordre de leurs emplacements (F2, F4)
    const slots = currentSlotKind() === 'duo' ? state.duoPanes : state.gridPanes;
    allPanes.forEach((pane) => {
      const slot = slots.indexOf(pane.dataset.providerId);
      pane.classList.toggle('hidden-pane', slot < 0);
      pane.style.order = slot < 0 ? '' : String(slot);
    });
  }
  if (state.currentLayout === 'single') {
    allPanes.forEach((pane) => { pane.style.order = ''; });
  }

  // B3 : les panneaux qui redeviennent visibles peuvent afficher une position périmée
  const stale = allPanes
    .map((p) => p.dataset.providerId)
    .filter((id) => wasHidden.has(id) && isPaneVisible(id) && webviews.has(id));
  const realigned = realignNow(stale);
  if (realigned.length > 0) {
    logEvent('sync', 'RESYNC_VISIBLE', `Panes visible again, to be synced: <strong>${realigned.join(', ')}</strong>`);
  }
}

function updateLayoutUI() {
  setLayout(state.currentLayout);
}

/* ==========================================================================
   RECHERCHE UNIVERSELLE & GÉOCODAGE (NOMINATIM OSM)
   ========================================================================== */
let searchDebounce = null;
let searchResults = [];        // suggestions affichées
let searchHighlight = -1;      // suggestion sélectionnée au clavier (F6)
let skipNextEnterKeyup = false;

const NAV_KEYS = ['ArrowDown', 'ArrowUp', 'Escape', 'Tab'];

function isSearchDropdownOpen() {
  return !elements.searchResultsDropdown.classList.contains('hidden') && searchResults.length > 0;
}

function closeSearchDropdown() {
  elements.searchResultsDropdown.classList.add('hidden');
  searchHighlight = -1;
}

// Navigation clavier dans les suggestions : ↑ ↓ pour choisir, Entrée pour valider, Échap pour fermer
function handleSearchKeydown(e) {
  if (!isSearchDropdownOpen()) return;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    const n = searchResults.length;
    searchHighlight = e.key === 'ArrowDown'
      ? (searchHighlight + 1) % n
      : (searchHighlight <= 0 ? n - 1 : searchHighlight - 1);
    updateSearchHighlight();
  } else if (e.key === 'Enter' && searchHighlight >= 0) {
    e.preventDefault();
    skipNextEnterKeyup = true;
    pickSearchResult(searchResults[searchHighlight]);
  } else if (e.key === 'Escape') {
    closeSearchDropdown();
  }
}

function updateSearchHighlight() {
  Array.from(elements.searchResultsDropdown.children).forEach((el, i) => {
    el.classList.toggle('highlighted', i === searchHighlight);
    if (i === searchHighlight) el.scrollIntoView({ block: 'nearest' });
  });
}

function handleSearchInput(e) {
  if (NAV_KEYS.includes(e.key)) return;
  if (e.key === 'Enter' && skipNextEnterKeyup) {
    skipNextEnterKeyup = false;
    return;
  }
  const query = e.target.value.trim();

  // Direct coordinate input: every supported format is listed in MultiMapGeo.parseCoordinates
  const coords = MultiMapGeo.parseCoordinates(query);
  if (coords && e.key === 'Enter') {
    closeSearchDropdown();
    if (!isInRange(coords)) {
      showToast('Coordinates out of range: latitude must be within ±90, longitude within ±180');
      return;
    }
    goToCoordinates(coords);
    return;
  }

  if (e.key === 'Enter' && query.length > 1) {
    clearTimeout(searchDebounce);
    executeGeocoding(query);
    return;
  }

  // Debounced place suggestions; coordinates are handled by handleCoordinateInput
  clearTimeout(searchDebounce);
  if (coords && isInRange(coords)) return;
  if (query.length < 3 || coords) {
    closeSearchDropdown();
    return;
  }

  searchDebounce = setTimeout(() => {
    requestSuggestions(query);
  }, 400);
}

const isInRange = ({ lat, lng }) => Math.abs(lat) <= 90 && Math.abs(lng) <= 180;

// Shows recognized coordinates as a suggestion. Bound to "input" so that mouse pastes are covered too.
function handleCoordinateInput(e) {
  const coords = MultiMapGeo.parseCoordinates(e.target.value);
  if (coords && isInRange(coords)) {
    clearTimeout(searchDebounce);
    const { lat, lng, zoom } = coords;
    renderSearchResults([{
      lat,
      lon: lng,
      zoom,
      isCoordinates: true,
      display_name: `Go to ${lat.toFixed(6)}, ${lng.toFixed(6)} (${MultiMapGeo.formatDMS(lat, lng)})`
    }]);
  } else if (searchResults.some((item) => item.isCoordinates)) {
    searchResults = [];
    closeSearchDropdown();
  }
}

function goToCoordinates({ lat, lng, zoom }) {
  logEvent('system', 'COORD_INPUT', `Coordinates entered: [${lat}, ${lng}]`);
  jumpToCoordinates(lat, lng, zoom || 16);
  closeSearchDropdown();
}

async function geocode(query, limit) {
  if (!window.multimap || typeof window.multimap.geocode !== 'function') return [];
  return window.multimap.geocode(query, limit);
}

// Une seule requête de suggestions à la fois : Nominatim est limité à 1 requête/s (file côté
// processus principal) ; pendant l'attente, seule la dernière saisie est conservée.
let suggestInFlight = false;
let suggestPendingQuery = null;
async function requestSuggestions(query) {
  if (suggestInFlight) {
    suggestPendingQuery = query;
    return;
  }
  suggestInFlight = true;
  elements.searchSpinner.classList.remove('hidden');
  try {
    const results = await geocode(query, 5);
    // Ignorer une réponse devenue obsolète (le champ a changé entre-temps)
    if (elements.globalSearchInput.value.trim() === query) renderSearchResults(results);
  } catch (err) {
    console.error('[MultiMap] Search error:', err);
  } finally {
    suggestInFlight = false;
    elements.searchSpinner.classList.add('hidden');
    if (suggestPendingQuery) {
      const next = suggestPendingQuery;
      suggestPendingQuery = null;
      if (elements.globalSearchInput.value.trim() === next) requestSuggestions(next);
    }
  }
}

async function executeGeocoding(query) {
  elements.searchSpinner.classList.remove('hidden');
  logEvent('system', 'GEOCODE_QUERY', `Searching for "${escapeHtml(query)}"`);
  try {
    const data = await geocode(query, 1);
    if (data.length > 0) {
      const { lat, lon: lng, display_name: name } = data[0];
      logEvent('system', 'GEOCODE_RESULT', `Found "${escapeHtml(query)}": [${lat.toFixed(6)}, ${lng.toFixed(6)}] (${escapeHtml(name)})`);
      jumpToCoordinates(lat, lng, 15);
      closeSearchDropdown();
    } else {
      logEvent('system', 'GEOCODE_EMPTY', `No result for "${escapeHtml(query)}"`);
      showToast('No result for this search.');
    }
  } catch (err) {
    console.error('[MultiMap] Geocoding error:', err);
    showToast('Search unavailable (network or Nominatim service).');
  } finally {
    elements.searchSpinner.classList.add('hidden');
  }
}

function pickSearchResult(item) {
  if (item.isCoordinates) {
    goToCoordinates({ lat: item.lat, lng: item.lon, zoom: item.zoom });
    return;
  }
  const shortName = item.display_name.split(',')[0];
  logEvent('system', 'SUGGESTION_PICK', `Place selected: ${escapeHtml(shortName)} -> [${item.lat.toFixed(6)}, ${item.lon.toFixed(6)}]`);
  jumpToCoordinates(item.lat, item.lon, 15);
  elements.globalSearchInput.value = shortName;
  closeSearchDropdown();
}

function renderSearchResults(results) {
  searchResults = Array.isArray(results) ? results : [];
  searchHighlight = -1;
  if (searchResults.length === 0) {
    closeSearchDropdown();
    return;
  }

  elements.searchResultsDropdown.innerHTML = '';
  searchResults.forEach((item, index) => {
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
    div.addEventListener('click', () => pickSearchResult(item));
    div.addEventListener('mouseenter', () => {
      searchHighlight = index;
      updateSearchHighlight();
    });
    elements.searchResultsDropdown.appendChild(div);
  });

  elements.searchResultsDropdown.classList.remove('hidden');
}

function jumpToCoordinates(lat, lng, zoom = 16) {
  Object.assign(state, MultiMapGeo.normalizeView({ lat, lng, zoom }));
  realignments.clear();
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
    showToast('Bookmarks could not be saved');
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
    const rename = document.createElement('button');
    rename.className = 'bookmark-rename';
    rename.title = 'Rename this bookmark';
    rename.textContent = '✎';
    rename.addEventListener('click', (e) => {
      e.stopPropagation();
      startBookmarkRename(item, name, index);
    });

    const del = document.createElement('button');
    del.className = 'bookmark-delete';
    del.title = 'Delete this bookmark';
    del.textContent = '✕';
    del.addEventListener('click', (e) => {
      e.stopPropagation();
      bookmarks.splice(index, 1);
      saveBookmarks();
      renderBookmarksList();
      logEvent('system', 'BOOKMARK_DELETE', `Bookmark deleted: "${escapeHtml(b.name)}"`);
    });

    item.append(icon, name, zoom, rename, del);
    item.addEventListener('click', () => {
      logEvent('system', 'BOOKMARK_CLICK', `Bookmark opened: "${escapeHtml(b.name)}" -> [${b.lat}, ${b.lng}] (Zoom ${b.zoom})`);
      jumpToCoordinates(b.lat, b.lng, b.zoom);
      elements.bookmarksDropdown.classList.add('hidden');
    });
    elements.bookmarksList.appendChild(item);
  });
}

// Renommage inline : Entrée ou perte du focus valide, Échap annule
function startBookmarkRename(item, nameSpan, index) {
  const input = document.createElement('input');
  input.className = 'bookmark-name-input';
  input.value = bookmarks[index].name;
  input.maxLength = 80;
  let done = false;
  const finish = (commit) => {
    if (done) return;
    done = true;
    const newName = input.value.trim();
    if (commit && newName && newName !== bookmarks[index].name) {
      logEvent('system', 'BOOKMARK_RENAME', `Bookmark renamed: "${escapeHtml(bookmarks[index].name)}" → "${escapeHtml(newName)}"`);
      bookmarks[index].name = newName;
      saveBookmarks();
    }
    renderBookmarksList();
  };
  input.addEventListener('click', (e) => e.stopPropagation());
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') finish(true);
    if (e.key === 'Escape') finish(false);
  });
  input.addEventListener('blur', () => finish(true));
  nameSpan.replaceWith(input);
  input.focus();
  input.select();
}

/* ---------- F5 : export / import GeoJSON ---------- */
function exportBookmarks() {
  const geojson = MultiMapGeo.bookmarksToGeoJSON(bookmarks);
  const blob = new Blob([JSON.stringify(geojson, null, 2)], { type: 'application/geo+json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'multimap-reperes.geojson';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  logEvent('system', 'BOOKMARK_EXPORT', `${bookmarks.length} bookmark(s) exported as GeoJSON`);
}

function importBookmarksFromFile(file) {
  if (!file) return;
  if (file.size > 5 * 1024 * 1024) {
    showToast('File too large (5 MB maximum)');
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    let imported = [];
    try {
      imported = MultiMapGeo.geoJSONToBookmarks(JSON.parse(String(reader.result)));
    } catch (e) {
      showToast('Unreadable file: GeoJSON expected');
      return;
    }
    // Pas de doublon (même nom au même endroit)
    const isDuplicate = (n) => bookmarks.some((b) => b.name === n.name
      && Math.abs(b.lat - n.lat) < 1e-6 && Math.abs(b.lng - n.lng) < 1e-6);
    const added = imported.filter((n) => !isDuplicate(n));
    bookmarks.push(...added);
    saveBookmarks();
    renderBookmarksList();
    const ignored = imported.length - added.length;
    showToast(added.length > 0
      ? `${added.length} bookmark(s) imported${ignored ? ` (${ignored} duplicate(s) skipped)` : ''}`
      : 'No new bookmark in this file');
    logEvent('system', 'BOOKMARK_IMPORT', `GeoJSON import: ${added.length} added, ${ignored} duplicate(s)`);
  };
  reader.readAsText(file);
}

/* ---------- F7 : formats de copie des coordonnées ---------- */
function toggleCoordsMenu() {
  const menu = elements.coordsMenu;
  if (!menu.classList.contains('hidden')) {
    menu.classList.add('hidden');
    return;
  }
  menu.innerHTML = '';
  const view = snapshotView();
  MultiMapGeo.COPY_FORMATS.forEach((fmt) => {
    const value = fmt.format(view);
    const item = document.createElement('div');
    item.className = 'coords-menu-item';
    const label = document.createElement('span');
    label.className = 'coords-menu-label';
    label.textContent = fmt.label;
    const val = document.createElement('span');
    val.className = 'coords-menu-value';
    val.textContent = value;
    val.title = value;
    item.append(label, val);
    item.addEventListener('click', (e) => {
      e.stopPropagation();
      copyTextSafely(value, `Copied: ${fmt.label}`);
      logEvent('system', 'CLIPBOARD_COPY', `Copied (${escapeHtml(fmt.label)}): ${escapeHtml(value)}`);
      menu.classList.add('hidden');
    });
    menu.appendChild(item);
  });
  menu.classList.remove('hidden');
}

/* ---------- F1 : mémorisation de la session ---------- */
const SESSION_KEY = 'multimap_session';
const LAYOUTS = ['single', 'split-v', 'split-h', 'grid-4'];

function loadSession() {
  try {
    const saved = JSON.parse(localStorage.getItem(SESSION_KEY));
    if (!saved || typeof saved !== 'object') return;
    if (Number.isFinite(saved.lat) && Number.isFinite(saved.lng)) {
      Object.assign(state, MultiMapGeo.normalizeView(saved, state.zoom));
    }
    if (saved.layer === 'map' || saved.layer === 'satellite') state.layer = saved.layer;
    if (LAYOUTS.includes(saved.currentLayout)) state.currentLayout = saved.currentLayout;
    if (PROVIDERS.some((p) => p.id === saved.activeTabId)) state.activeTabId = saved.activeTabId;
    if (typeof saved.isSyncActive === 'boolean') state.isSyncActive = saved.isSyncActive;
    if (typeof saved.crosshairVisible === 'boolean') state.crosshairVisible = saved.crosshairVisible;
    if (typeof saved.mirrorCursor === 'boolean') state.mirrorCursor = saved.mirrorCursor;
    if (typeof saved.mapOnly === 'boolean') state.mapOnly = saved.mapOnly;
    if (MultiMapFires.PERIODS.some((p) => p.id === saved.fires)) state.fires = saved.fires;
  } catch (e) {}
}

let lastSavedSession = '';
function saveSession() {
  const json = JSON.stringify({
    lat: state.lat, lng: state.lng, zoom: state.zoom, layer: state.layer,
    currentLayout: state.currentLayout, activeTabId: state.activeTabId,
    isSyncActive: state.isSyncActive, crosshairVisible: state.crosshairVisible, mirrorCursor: state.mirrorCursor,
    mapOnly: state.mapOnly, fires: state.fires
  });
  if (json === lastSavedSession) return;
  try {
    localStorage.setItem(SESSION_KEY, json);
    lastSavedSession = json;
  } catch (e) {}
}

// Reporte dans l'interface l'état restauré (couche, sync, réticule)
function applyRestoredStateToUI() {
  elements.btnLayerSatellite.classList.toggle('active', state.layer === 'satellite');
  elements.btnLayerMap.classList.toggle('active', state.layer !== 'satellite');
  updateSyncButton();
  elements.btnToggleCrosshair.classList.toggle('active', state.crosshairVisible);
  elements.btnToggleMirror.classList.toggle('active', state.mirrorCursor);
  elements.btnToggleMapOnly.classList.toggle('active', state.mapOnly);
  document.querySelectorAll('.tab-btn').forEach((btn) => btn.classList.toggle('active', btn.dataset.id === state.activeTabId));
}

function updateSyncButton() {
  elements.btnToggleSync.classList.toggle('active', state.isSyncActive);
  elements.btnToggleSync.classList.toggle('paused', !state.isSyncActive);
  elements.syncStatusText.textContent = state.isSyncActive ? 'Sync on' : 'Sync paused';
  scheduleFires();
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
  logEvent('system', 'BOOKMARK_ADD', `Bookmark saved: "${escapeHtml(name)}" [${state.lat.toFixed(4)}, ${state.lng.toFixed(4)}]`);
  showToast(`Bookmark "${name}" saved`);
}

/* ==========================================================================
   AFFICHAGE ET FEEDBACKS UI
   ========================================================================== */
function updateCoordsUI() {
  elements.coordsDisplay.textContent = `${state.lat.toFixed(6)}, ${state.lng.toFixed(6)}`;
  elements.zoomDisplay.textContent = formatZoom(state.zoom);
  scheduleFires();
}

// Zoom affiché : entier si possible, sinon au dixième (16 / 16.5)
function formatZoom(zoom) {
  return String(MultiMapGeo.urlZoomFine(zoom));
}

function copyCoordsToClipboard() {
  const text = `${state.lat.toFixed(6)}, ${state.lng.toFixed(6)}`;
  copyTextSafely(text, 'Coordinates copied');
  elements.copyTooltip.classList.add('visible');
  logEvent('system', 'CLIPBOARD_COPY', `Coordinates copied: ${text}`);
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
function toggleSync() {
  state.isSyncActive = !state.isSyncActive;
  updateSyncButton();
  logEvent('sync', 'SYNC_TOGGLE', `Automatic synchronization ${state.isSyncActive ? 'ON' : 'PAUSED'}`);
  showToast(state.isSyncActive ? 'Synchronization on' : 'Synchronization paused');
  if (state.isSyncActive) {
    realignNow(PROVIDERS.map((p) => p.id));
  }
}

function setupEventListeners() {
  // Changement de calque (Plan / Satellite)
  elements.btnLayerMap.addEventListener('click', () => setGlobalLayer('map', true));
  elements.btnLayerSatellite.addEventListener('click', () => setGlobalLayer('satellite', true));

  // Bascule du statut de synchronisation
  elements.btnToggleSync.addEventListener('click', toggleSync);

  // Curseur miroir (F8)
  elements.btnToggleMirror.addEventListener('click', () => {
    setMirrorCursor(!state.mirrorCursor);
    logEvent('system', 'MIRROR_CURSOR', `Mirror cursor: ${state.mirrorCursor ? 'ON' : 'OFF'}`);
    showToast(state.mirrorCursor ? 'Mirror cursor on' : 'Mirror cursor off');
  });

  elements.btnFires.addEventListener('click', cycleFires);

  // "Map only" mode
  elements.btnToggleMapOnly.addEventListener('click', () => {
    setMapOnly(!state.mapOnly);
    logEvent('system', 'MAP_ONLY', `Map only: ${state.mapOnly ? 'ON' : 'OFF'}`);
    showToast(state.mapOnly ? 'Map only: site interfaces hidden' : 'Site interfaces shown');
  });

  // Réticule central
  elements.btnToggleCrosshair.addEventListener('click', () => {
    state.crosshairVisible = !state.crosshairVisible;
    elements.viewsContainer.classList.toggle('show-crosshair', state.crosshairVisible);
    elements.btnToggleCrosshair.classList.toggle('active', state.crosshairVisible);
    logEvent('system', 'CROSSHAIR', `Crosshair: ${state.crosshairVisible ? 'ON' : 'OFF'}`);
  });

  // Copie des coordonnées
  elements.coordsPill.addEventListener('click', copyCoordsToClipboard);
  elements.coordsPill.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    e.stopPropagation();
    toggleCoordsMenu();
  });

  // Favoris : export / import GeoJSON
  elements.btnExportBookmarks.addEventListener('click', (e) => {
    e.stopPropagation();
    exportBookmarks();
  });
  elements.btnImportBookmarks.addEventListener('click', (e) => {
    e.stopPropagation();
    elements.bookmarksFileInput.value = '';
    elements.bookmarksFileInput.click();
  });
  elements.bookmarksFileInput.addEventListener('change', () => {
    importBookmarksFromFile(elements.bookmarksFileInput.files[0]);
  });

  // Recherche
  elements.globalSearchInput.addEventListener('input', handleCoordinateInput);
  elements.globalSearchInput.addEventListener('keyup', handleSearchInput);
  elements.globalSearchInput.addEventListener('keydown', handleSearchKeydown);

  // Fermer la recherche et les favoris lors d'un clic en dehors
  document.addEventListener('click', (e) => {
    if (!elements.searchResultsDropdown.contains(e.target) && e.target !== elements.globalSearchInput) {
      elements.searchResultsDropdown.classList.add('hidden');
    }
    if (!elements.bookmarksDropdown.contains(e.target) && !elements.btnBookmarksMenu.contains(e.target)) {
      elements.bookmarksDropdown.classList.add('hidden');
    }
    if (!elements.coordsMenu.contains(e.target)) {
      elements.coordsMenu.classList.add('hidden');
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
    PROVIDERS.filter((p) => webviews.has(p.id)).forEach(reloadMap);
    logEvent('system', 'RELOAD_ALL', 'All maps reloaded.');
    showToast('Reloading all maps');
  });

  // Console de logs
  elements.btnToggleLogs.addEventListener('click', toggleLogsDrawer);
  elements.btnCloseLogs.addEventListener('click', toggleLogsDrawer);
  elements.btnClearLogs.addEventListener('click', clearAllLogs);
  elements.btnCopyLogs.addEventListener('click', copyAllLogsToClipboard);

  elements.btnToggleAutoScroll.addEventListener('click', () => {
    state.autoScrollLogs = !state.autoScrollLogs;
    elements.btnToggleAutoScroll.classList.toggle('active', state.autoScrollLogs);
    showToast(state.autoScrollLogs ? 'Auto-scroll on' : 'Auto-scroll paused');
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
