/**
 * MultiMap Desktop — Guest WebView Preload Script
 * Ce script est injecté dans chaque instance cartographique (Google, Bing, Apple, Yandex).
 * Il signale les interactions utilisateur à l'hôte (désignation de la carte maître), applique les navigations
 * demandées par l'hôte et supprime automatiquement les bannières de cookies (RGPD).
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
          window.__mmMap = this;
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
    console.error('[MultiMap Guest] Capture MapLibre impossible :', e);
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

/* ==========================================================================
   AUTO-ACCEPTATION / FERMETURE DES BANNIÈRES COOKIES & RGPD
   ========================================================================== */
function autoDismissConsentBanners() {
  const googleConsentButtons = [
    'button[aria-label="Tout accepter"]',
    'button[aria-label="Accept all"]',
    'form[action*="consent.google"] button',
    'button[jsname="b3VHJd"]'
  ];

  const bingConsentButtons = [
    '#bnp_btn_accept',
    '#bnp_btn_reject',
    'button[id*="bnp_btn"]',
    '.bnp_btn_accept'
  ];

  const yandexConsentButtons = [
    'button[data-testid="gdpr-close"]',
    '.cookie-banner__button',
    '.gdpr-popup__button'
    // Pas de sélecteurs génériques du type button[class*="cookie"] : ils pouvaient cliquer
    // n'importe quel bouton de la page.
  ];

  const allSelectors = [...googleConsentButtons, ...bingConsentButtons, ...yandexConsentButtons];

  for (const selector of allSelectors) {
    try {
      const btn = document.querySelector(selector);
      if (btn && typeof btn.click === 'function') {
        btn.click();
        break;
      }
    } catch (e) {}
  }
}

const consentInterval = setInterval(autoDismissConsentBanners, 400);
setTimeout(() => clearInterval(consentInterval), 6000);

/* ==========================================================================
   NEUTRALISATION DU PANNEAU LATÉRAL YANDEX MAPS (CSS PUR NON INTRUSIF)
   ========================================================================== */
if (window.location.hostname.includes('yandex')) {
  function injectYandexSidebarStyle() {
    if (document.getElementById('multimap-yandex-style')) return;
    try {
      const style = document.createElement('style');
      style.id = 'multimap-yandex-style';
      style.textContent = `
        /* Masquer complètement le grand volet blanc de découverte pour dégager la carte */
        .home-panel-content-view,
        [class*="home-panel"],
        .sidebar-view__panel,
        .sidebar-panel-view,
        [class*="sidebar-view__panel"] {
          display: none !important;
          visibility: hidden !important;
          opacity: 0 !important;
          pointer-events: none !important;
          height: 0 !important;
          max-height: 0 !important;
          overflow: hidden !important;
        }

        /* Permettre aux clics et glissements de traverser le conteneur vide vers la carte */
        .sidebar-view {
          background: transparent !important;
          box-shadow: none !important;
          pointer-events: none !important;
          width: 0 !important;
          max-width: 0 !important;
        }

        /* Conserver les contrôles supérieurs opérationnels */
        .sidebar-view > * {
          pointer-events: auto !important;
        }
      `;
      (document.head || document.documentElement).appendChild(style);
    } catch (e) {}
  }

  injectYandexSidebarStyle();
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', injectYandexSidebarStyle);
  }
}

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

ipcRenderer.on('update-url', (event, newUrl) => {
  if (window.location.href === newUrl) return;

  try {
    const currentBase = window.location.href.split('#')[0];
    const newBase = newUrl.split('#')[0];

    if (currentBase === newBase && newUrl.includes('#')) {
      window.location.hash = newUrl.substring(newUrl.indexOf('#'));
    } else {
      window.location.replace(newUrl);
    }
  } catch (err) {
    console.error('[MultiMap Guest] Erreur lors de la navigation:', err);
  }
});
