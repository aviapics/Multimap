/**
 * MultiMap Desktop — Guest WebView Preload Script
 * Ce script est injecté dans chaque instance cartographique (Google, Bing, Apple, Yandex).
 * Il signale les interactions utilisateur à l'hôte (désignation de la carte maître), applique les navigations
 * demandées par l'hôte. La logique propre à chaque site est dans providers.js, sauf ce qui doit
 * s'exécuter avant les scripts de la page (capture MapLibre de Bing).
 */

const { ipcRenderer } = require('electron');

// URL au chargement : sert à détecter une restauration non désirée du mode satellite par Google
const initialUrl = window.location.href;

/* ==========================================================================
   CAPTURE DE L'INSTANCE MAPLIBRE (Bing Maps, P1)
   bing.com/maps rend sa carte avec MapLibre GL : la bibliothèque est globale
   (window.maplibregl) mais pas l'instance de carte. Ce preload s'exécute avant
   les scripts du site : on intercepte l'arrivée de maplibregl et on enveloppe
   quelques méthodes de Map.prototype appelées dès la construction et à chaque
   rendu, pour mémoriser l'instance dans window.__mmMap (monde principal).
   L'hôte s'en sert ensuite pour déplacer la carte sans rechargement (jumpTo).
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
          // Bing a plusieurs cartes MapLibre (la carte principale et la vignette du sélecteur de
          // couche) : on garde toujours la plus grande.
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

// Exécution dans le monde principal de la page (le preload est isolé). executeInMainWorld
// n'est pas soumis à la CSP du site ; webFrame.executeJavaScript sert de repli.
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
   La détection des changements d'URL est faite côté hôte (événements did-navigate*
   + polling getURL()). Le preload signale seulement les interactions réelles, qui
   désignent la carte « maître » et lèvent l'attente d'écho sur cette carte.
   (Plus de hook history / script injecté / polling : redondants, et le script inline
   était probablement bloqué par la CSP de Google Maps.)
   ========================================================================== */
// phase : 'down' (début de glisser), 'up' (fin de glisser), 'wheel', 'key'
// L'hôte s'en sert pour synchroniser les cartes à recharger en fin de geste (P1).
function signalUserInteraction(phase) {
  ipcRenderer.sendToHost('user-interaction', phase);
}

window.addEventListener('pointerdown', () => signalUserInteraction('down'), { capture: true, passive: true });
window.addEventListener('pointerup', () => signalUserInteraction('up'), { capture: true, passive: true });
window.addEventListener('pointercancel', () => signalUserInteraction('up'), { capture: true, passive: true });
window.addEventListener('wheel', () => signalUserInteraction('wheel'), { capture: true, passive: true });
window.addEventListener('keydown', (e) => {
  // Seules les touches qui déplacent la carte (flèches, +/-, PageUp/Down) comptent
  if (/^(Arrow|Page)|^[+=-]$/.test(e.key)) signalUserInteraction('key');
}, { capture: true, passive: true });

// F8 (curseur miroir) : position du pointeur dans la carte, au plus toutes les 40 ms.
// L'hôte en déduit l'écart au centre et l'affiche sur les autres cartes.
let lastPointerSent = 0;
window.addEventListener('pointermove', (e) => {
  const now = Date.now();
  if (now - lastPointerSent < 40) return;
  lastPointerSent = now;
  ipcRenderer.sendToHost('pointer-pos', e.clientX, e.clientY, window.innerWidth, window.innerHeight, e.buttons > 0);
}, { capture: true, passive: true });
document.addEventListener('mouseleave', () => ipcRenderer.sendToHost('pointer-leave'), { passive: true });
window.addEventListener('blur', () => ipcRenderer.sendToHost('pointer-leave'));

/* Bannières de consentement et CSS propre à un site : appliquées par l'hôte à chaque chargement
   (consentSelectors / guestCss dans providers.js). */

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

// Sécurité au chargement : si Google Maps tente de restaurer la vue satellite alors que le mode Plan est actif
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
  // Google mémorise le mode satellite dans son stockage local : on le purge avant le retour en Plan.
  // (Le clic DOM sur la minimap a été retiré : le rechargement par URL fait le travail, et le clic
  // pouvait inverser la couche à tort.)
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
