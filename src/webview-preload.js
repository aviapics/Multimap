/**
 * MultiMap Desktop — Guest WebView Preload Script
 * Ce script est injecté dans chaque instance cartographique (Google, Bing, Cartes.app, Apple, etc.).
 * Il surveille les modifications d'URL provoquées par les interactions utilisateur (glisser, zoomer),
 * supprime automatiquement les bannières de cookies (RGPD) et applique la synchronisation.
 */

const { ipcRenderer } = require('electron');

let lastUrl = window.location.href;
let isApplyingSync = false;

function notifyHostOfUrl(newUrl) {
  if (isApplyingSync) return;
  if (!newUrl || newUrl === lastUrl) return;
  lastUrl = newUrl;
  ipcRenderer.sendToHost('url-changed', newUrl);
}

// Neutralisation de la géolocalisation au niveau du contexte Preload
try {
  if (navigator.geolocation) {
    const denied = { code: 1, message: 'User denied Geolocation', PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 };
    navigator.geolocation.getCurrentPosition = function(s, e) {
      if (typeof e === 'function') setTimeout(() => e(denied), 0);
    };
    navigator.geolocation.watchPosition = function(s, e) {
      if (typeof e === 'function') setTimeout(() => e(denied), 0);
      return 0;
    };
    navigator.geolocation.clearWatch = function() {};
  }
} catch (e) {}

// ============================================================================
// INJECTION DU HOOK DANS LE MONDE PRINCIPAL DU SITE (MAIN WORLD)
// Essentiel : sous Electron contextIsolation, monkey-patcher history dans le
// preload ne capte pas les appels faits par les scripts internes de Google Maps.
// Injecter une balise <script> permet d'intercepter les appels du site lui-même !
// ============================================================================
function injectHistoryHookIntoMainWorld() {
  try {
    const script = document.createElement('script');
    script.textContent = `
      (function() {
        if (window.__multimap_hook_installed) return;
        window.__multimap_hook_installed = true;

        // Neutralisation de la géolocalisation dans le monde principal
        try {
          if (navigator.geolocation) {
            const denied = { code: 1, message: 'User denied Geolocation', PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 };
            navigator.geolocation.getCurrentPosition = function(s, e) {
              if (typeof e === 'function') setTimeout(() => e(denied), 0);
            };
            navigator.geolocation.watchPosition = function(s, e) {
              if (typeof e === 'function') setTimeout(() => e(denied), 0);
              return 0;
            };
            navigator.geolocation.clearWatch = function() {};
          }
        } catch(e) {}

        function emitUrl() {
          window.postMessage({ type: 'multimap-url-change', url: window.location.href }, '*');
        }

        const origReplace = history.replaceState;
        history.replaceState = function(...args) {
          const res = origReplace.apply(this, args);
          emitUrl();
          return res;
        };

        const origPush = history.pushState;
        history.pushState = function(...args) {
          const res = origPush.apply(this, args);
          emitUrl();
          return res;
        };

        window.addEventListener('hashchange', emitUrl);
        window.addEventListener('popstate', emitUrl);
      })();
    `;
    (document.head || document.documentElement).appendChild(script);
    script.remove();
  } catch (e) {
    console.error('[MultiMap Guest] Erreur injection hook:', e);
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', injectHistoryHookIntoMainWorld);
} else {
  injectHistoryHookIntoMainWorld();
}

// Écoute des messages émis par le hook injecté dans le monde principal
window.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'multimap-url-change') {
    notifyHostOfUrl(event.data.url);
  }
});

// Hook de secours dans le contexte preload
const originalReplaceState = history.replaceState;
history.replaceState = function (...args) {
  const result = originalReplaceState.apply(this, args);
  notifyHostOfUrl(window.location.href);
  return result;
};

const originalPushState = history.pushState;
history.pushState = function (...args) {
  const result = originalPushState.apply(this, args);
  notifyHostOfUrl(window.location.href);
  return result;
};

window.addEventListener('hashchange', () => notifyHostOfUrl(window.location.href));
window.addEventListener('popstate', () => notifyHostOfUrl(window.location.href));

// Polling régulier de sécurité (garantit la capture même si aucun événement n'est déclenché)
setInterval(() => {
  if (window.location.href !== lastUrl && !isApplyingSync) {
    notifyHostOfUrl(window.location.href);
  }
}, 200);

// Écoute des fins d'interactions souris et clavier
function scheduleUrlCheck(delay = 100) {
  setTimeout(() => {
    notifyHostOfUrl(window.location.href);
  }, delay);
}

window.addEventListener('mousedown', () => {
  ipcRenderer.sendToHost('user-interaction');
});

window.addEventListener('pointerdown', () => {
  ipcRenderer.sendToHost('user-interaction');
});

window.addEventListener('mouseup', () => {
  scheduleUrlCheck(100);
  scheduleUrlCheck(350);
  scheduleUrlCheck(700);
});

window.addEventListener('pointerup', () => {
  scheduleUrlCheck(100);
  scheduleUrlCheck(350);
  scheduleUrlCheck(700);
});

window.addEventListener('wheel', () => {
  ipcRenderer.sendToHost('user-interaction');
  scheduleUrlCheck(150);
  scheduleUrlCheck(450);
}, { passive: true });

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
    '.gdpr-popup__button',
    'button[class*="cookie"]',
    'button[class*="gdpr"]'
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
      if (isSatellite && !lastUrl.includes('!1e3') && !lastUrl.includes('t=k')) {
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
  if (targetLayer === 'map') {
    try {
      localStorage.clear();
      sessionStorage.clear();
    } catch(e) {}
  }
  tryToggleGoogleLayerDom(targetLayer);
});

ipcRenderer.on('set-applying-sync', (event, value) => {
  isApplyingSync = Boolean(value);
});

ipcRenderer.on('update-url', (event, newUrl) => {
  if (window.location.href === newUrl) return;
  isApplyingSync = true;
  lastUrl = newUrl;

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

  setTimeout(() => {
    isApplyingSync = false;
  }, 400);
});
