/**
 * MultiMap Desktop — Guest WebView Preload Script
 * This script is injected into each map instance (Google, Bing, Apple, Yandex).
 * It reports user interactions to the host (choice of the leading map) and applies the navigations
 * requested by the host. Site-specific logic is in providers.js, except what has to
 * run before the scripts of the page (capture of Bing's MapLibre).
 */

const { ipcRenderer } = require('electron');

// URL at load time: used to detect an unwanted restoration of the satellite mode by Google
const initialUrl = window.location.href;

/* ==========================================================================
   CAPTURE DE L'INSTANCE MAPLIBRE (Bing Maps, P1)
   bing.com/maps renders its map with MapLibre GL: the library is global
   (window.maplibregl) but the map instance is not. This preload runs before
   the scripts of the site: the arrival of maplibregl is intercepted, and a few
   Map.prototype methods, called from construction on and at each render,
   are wrapped to store the instance in window.__mmMap (main world).
   The host then uses it to move the map without reload (jumpTo).
   ========================================================================== */
function installMapLibreCapture() {
  function patch(lib) {
    try {
      const proto = lib && lib.Map && lib.Map.prototype;
      if (!proto || proto.__mmPatched) return;
      proto.__mmPatched = true;
      ['_render', 'triggerRepaint', 'resize', 'jumpTo', 'easeTo', 'getCenter'].forEach((name) => {
        const original = proto[name];
        if (typeof original !== 'function') return;
        proto[name] = function (...args) {
          // Bing has several MapLibre maps (the main map and the thumbnail of the layer
          // selector): the largest one is always kept.
          try {
            const current = window.__mmMap;
            if (current !== this) {
              const area = (m) => {
                try { const c = m.getContainer(); return c.clientWidth * c.clientHeight; } catch (e) { return 0; }
              };
              if (!current || area(this) >= area(current)) window.__mmMap = this;
            }
          } catch (e) {}
          return original.apply(this, args);
        };
      });
    } catch (e) {}
  }

  let current = window.maplibregl;
  if (current) patch(current);
  try {
    Object.defineProperty(window, 'maplibregl', {
      configurable: true,
      enumerable: true,
      get() { return current; },
      set(value) { current = value; patch(value); }
    });
  } catch (e) {}
}

// Execution in the main world of the page (the preload is isolated). executeInMainWorld
// is not subject to the site's CSP; webFrame.executeJavaScript is the fallback.
if (window.location.hostname.endsWith('bing.com')) {
  try {
    const { contextBridge, webFrame } = require('electron');
    if (contextBridge && typeof contextBridge.executeInMainWorld === 'function') {
      contextBridge.executeInMainWorld({ func: installMapLibreCapture });
    } else if (webFrame) {
      webFrame.executeJavaScript(`(${installMapLibreCapture.toString()})()`);
    }
  } catch (e) {
    console.error('[MultiMap Guest] MapLibre capture failed:', e);
  }
}

/* ==========================================================================
   SIGNALEMENT DES INTERACTIONS UTILISATEUR
   URL changes are detected on the host side (did-navigate* events
   + getURL() polling). The preload only reports real interactions, which
   choose the leading map and clear the echo wait on that map.
   (No history hook / injected script / polling any more: redundant, and the inline
   script was probably blocked by Google Maps' CSP.)
   ========================================================================== */
// phase: 'down' (start of a drag), 'up' (end of a drag), 'wheel', 'key'
// The host uses it to synchronize the maps that need a reload at the end of the gesture (P1).
function signalUserInteraction(phase) {
  ipcRenderer.sendToHost('user-interaction', phase);
}

window.addEventListener('pointerdown', () => signalUserInteraction('down'), { capture: true, passive: true });
window.addEventListener('pointerup', () => signalUserInteraction('up'), { capture: true, passive: true });
window.addEventListener('pointercancel', () => signalUserInteraction('up'), { capture: true, passive: true });
window.addEventListener('wheel', () => signalUserInteraction('wheel'), { capture: true, passive: true });
window.addEventListener('keydown', (e) => {
  // Only the keys that move the map (arrows, +/-, PageUp/Down) count
  if (/^(Arrow|Page)|^[+=-]$/.test(e.key)) signalUserInteraction('key');
}, { capture: true, passive: true });

// F8 (mirror cursor): position of the pointer in the map, at most every 40 ms.
// The host deduces the offset from the center and shows it on the other maps.
let lastPointerSent = 0;
window.addEventListener('pointermove', (e) => {
  const now = Date.now();
  if (now - lastPointerSent < 40) return;
  lastPointerSent = now;
  ipcRenderer.sendToHost('pointer-pos', e.clientX, e.clientY, window.innerWidth, window.innerHeight, e.buttons > 0);
}, { capture: true, passive: true });
document.addEventListener('mouseleave', () => ipcRenderer.sendToHost('pointer-leave'), { passive: true });
window.addEventListener('blur', () => ipcRenderer.sendToHost('pointer-leave'));

/* Consent banners and site-specific CSS: applied by the host at each load
   (consentSelectors / guestCss in providers.js). */

/* ==========================================================================
   BASCULE DE COUCHE NATIVE
   ========================================================================== */
function tryToggleGoogleLayerDom(targetLayer) {
  if (!window.location.hostname.includes('google')) return false;

  const isCurrentSatellite = window.location.href.includes('!1e3') || window.location.href.includes('t=k') || window.location.href.includes('t=h');
  if (targetLayer === 'satellite' && isCurrentSatellite) return true;
  if (targetLayer === 'map' && !isCurrentSatellite) return true;

  const layerSelectors = targetLayer === 'satellite'
    ? [
        'button[aria-label*="Satellite"]',
        'button[aria-label*="satellite"]',
        'button[data-tooltip*="Satellite"]',
        '.widget-minimap-shim',
        '.widget-minimap',
        'button.widget-minimap-button',
        'button[jsaction*="layer"]',
        'button[jsaction*="minimap"]'
      ]
    : [
        'button[aria-label*="Plan"]',
        'button[aria-label*="plan"]',
        'button[aria-label*="Map"]',
        'button[data-tooltip*="Plan"]',
        'button[aria-label*="Calque"]',
        'button[aria-label*="calque"]',
        '.widget-minimap-shim',
        '.widget-minimap',
        'button.widget-minimap-button',
        'button[jsaction*="layer"]',
        'button[jsaction*="minimap"]'
      ];

  for (const sel of layerSelectors) {
    try {
      const el = document.querySelector(sel);
      if (el && typeof el.click === 'function') {
        el.click();
        return true;
      }
    } catch (err) {}
  }
  return false;
}

// Safety at load time: if Google Maps tries to restore the satellite view while the Map mode is active
if (window.location.hostname.includes('google')) {
  window.addEventListener('load', () => {
    setTimeout(() => {
      const isSatellite = window.location.href.includes('!1e3') || window.location.href.includes('t=k');
      if (isSatellite && !initialUrl.includes('!1e3') && !initialUrl.includes('t=k')) {
        try {
          localStorage.clear();
          sessionStorage.clear();
        } catch(e) {}
        tryToggleGoogleLayerDom('map');
      }
    }, 800);
  });
}

/* ==========================================================================
   GESTION DES COMMANDES HÔTE
   ========================================================================== */
ipcRenderer.on('set-layer', (event, targetLayer) => {
  // Google remembers the satellite mode in its local storage: clear it before going back to Map.
  // (The DOM click on the minimap was removed: the URL reload does the work, and the click
  // could switch the layer the wrong way.)
  if (targetLayer === 'map') {
    try {
      localStorage.clear();
      sessionStorage.clear();
    } catch(e) {}
  }
});

// force: another page is on its way, which must be replaced even if the current address is the right one
ipcRenderer.on('update-url', (event, newUrl, force) => {
  if (window.location.href === newUrl && !force) return;

  try {
    const currentBase = window.location.href.split('#')[0];
    const newBase = newUrl.split('#')[0];

    if (currentBase === newBase && newUrl.includes('#')) {
      window.location.hash = newUrl.substring(newUrl.indexOf('#'));
    } else {
      window.location.replace(newUrl);
    }
  } catch (err) {
    console.error('[MultiMap Guest] Navigation error:', err);
  }
});
