/**
 * MultiMap Desktop — Définition des Fournisseurs Cartographiques
 * Chaque fournisseur définit ses templates d'URL, ses expressions régulières de parsing
 * et ses paramètres pour les vues Plan et Satellite.
 *
 * parseUrl renvoie { lat, lng, zoom, layer, layerExplicit } ; layerExplicit vaut false quand
 * l'URL ne porte pas le paramètre de couche (la couche renvoyée n'est alors qu'une valeur par défaut).
 */

// Normalisation commune (geo.js) : global MultiMapGeo dans l'interface, require() sous Node (tests)
const Geo = (typeof module !== 'undefined' && typeof require === 'function') ? require('./geo.js') : MultiMapGeo;

/*
 * Propriétés optionnelles propres à chaque fournisseur (Q3 : app.js et le preload restent génériques) :
 *  - consentSelectors : boutons de bannière cookies/RGPD à cliquer après chargement (sélecteurs précis
 *    uniquement : un sélecteur générique peut cliquer n'importe quel bouton de la page)
 *  - guestCss : CSS injectée dans la page de la carte (webview.insertCSS) à chaque chargement
 *  - guestScript : script exécuté dans la page à chaque chargement (ex. replier un volet) ; s'il renvoie
 *    un objet, l'hôte l'écrit dans le journal
 *  - urlCenterShiftPx : décalage (px, vers l'est) entre la position écrite dans l'URL du site et ce qui
 *    est réellement au centre ; l'hôte corrige les positions rapportées par cette carte (Yandex)
 *  - supportsSatellite : false si le site n'a pas d'imagerie satellite (la carte reste en Plan)
 *  - fractionalZoom : la carte accepte un zoom décimal (URL ou applyViewScript) ; sinon zoom entier (F9)
 *  - resetStorageOnLayerChange : purger le stockage du site avant un changement de couche
 *    (Google mémorise le mode satellite et le restaure sinon)
 *  - readViewScript: script returning the view actually displayed at the center of the pane,
 *    { lat, lng, zoom }, or null. Polled by the host and preferred to the URL (Apple)
 *  - mapOnly: "map only" mode, see buildMapOnlyCss. { map, keep, hitArea, collapse, reveal }:
 *      map      : selector of the map surface; nothing is hidden while it is absent from the page
 *                 (consent page, captcha, loading)
 *      keep     : selectors left visible: attribution (required by the terms of use), cookie banners
 *      hitArea  : element left visible itself, but not its children: it receives the mouse events
 *                 when the map surface does not (Leaflet tiles ignore the mouse)
 *      collapse : selectors removed from the layout, for bars that reserve space above the map
 *      reveal   : kept elements that the site itself fades out in small panes (Apple legal links)
 */

/*
 * applyViewScript(view) (optionnel) : renvoie un script exécuté dans la page de la carte
 * (webview.executeJavaScript) pour la déplacer SANS rechargement. Le script renvoie true en cas
 * de succès, false sinon ; l'hôte retombe alors sur la navigation par URL (rechargement).
 * view = { lat, lng, zoom } (zoom entier). La couche n'est jamais appliquée par ce chemin :
 * un changement de couche passe toujours par l'URL.
 */

// Recherche (et mise en cache dans window.__mmMap) d'un objet carte exposé dans la page,
// reconnu par ses méthodes. Chaque propriété de window est lue sous try (getters piégés).
function findMapObjectSnippet(predicate) {
  return `
    const isMap = ${predicate};
    let map = window.__mmMap;
    if (!isMap(map)) {
      map = null;
      for (const k in window) {
        try { if (isMap(window[k])) { map = window[k]; break; } } catch (e) {}
      }
      window.__mmMap = map;
    }`;
}

/* --------------------------------------------------------------------------
   Fonds de carte affichés par notre propre page locale (src/tiles/index.html, Leaflet) :
   IGN Géoplateforme et Esri. Position dans le fragment : #map=zoom/lat/lng&layer=map|satellite
   -------------------------------------------------------------------------- */
// Adresse absolue de la page locale, résolue depuis l'interface (src/renderer/index.html).
// Hors navigateur (tests), une adresse fictive suffit : seul le fragment est lu.
const TILE_PAGE_URL = (typeof location !== 'undefined' && location.protocol === 'file:')
  ? new URL('../tiles/index.html', location.href).href
  : 'file:///multimap/src/tiles/index.html';

function tilePageUrl(source, lat, lng, zoom, layer) {
  const z = Geo.urlZoomFine(zoom);
  return `${TILE_PAGE_URL}?source=${source}#map=${z}/${lat.toFixed(6)}/${lng.toFixed(6)}&layer=${layer === 'satellite' ? 'satellite' : 'map'}`;
}

function parseTilePageUrl(url) {
  const m = String(url).match(/#map=(\d+(?:\.\d+)?)\/(-?\d+(?:\.\d+)?)\/(-?\d+(?:\.\d+)?)(?:&layer=(map|satellite))?/);
  if (!m) return null;
  return {
    ...Geo.normalizeReading({ lat: parseFloat(m[2]), lng: parseFloat(m[3]), zoom: parseFloat(m[1]) }),
    layer: m[4] === 'satellite' ? 'satellite' : 'map',
    layerExplicit: Boolean(m[4])
  };
}

// Déplacement direct de la carte Leaflet de la page locale (sans animation)
const tilePageApplyView = ({ lat, lng, zoom }) => `
  (function() {
    try {
      const m = window.__mmMap;
      if (!m || typeof m.setView !== 'function') return false;
      m.setView([${Number(lat)}, ${Number(lng)}], ${Number(zoom)}, { animate: false });
      return true;
    } catch (e) { return false; }
  })()`;

// Google Satellite : constante de conversion distance (m) → zoom par défaut, en attendant le
// calibrage par l'hôte (850 m = zoom 16 à 48,85° pour la taille de fenêtre d'origine).
const GOOGLE_ALTITUDE_K = 84670000;
const googleCosLat = (lat) => Math.max(0.08, Math.cos(Math.max(-85, Math.min(85, lat)) * Math.PI / 180));

// Constante K qui fait correspondre une distance Google au zoom réellement affiché
function googleAltitudeK(distance, zoom, lat) {
  return distance * Math.pow(2, zoom) / googleCosLat(lat);
}

const MAP_ONLY_ATTRIBUTE = 'data-mm-map-only';

// Local Leaflet page (IGN, Esri, Sentinel-2) and openstreetmap.org
const LEAFLET_MAP_ONLY = { map: '.leaflet-map-pane', hitArea: '.leaflet-container', keep: ['.leaflet-control-attribution'] };

/**
 * CSS of the "map only" mode, active while <html> carries MAP_ONLY_ATTRIBUTE.
 * Everything but the map is hidden, instead of listing each site's buttons (they change too often).
 * visibility keeps the page layout unchanged, hence the calibrated center offsets, and hidden
 * elements no longer catch clicks.
 */
function buildMapOnlyCss({ map, keep = [], hitArea = null, collapse = [], reveal = [] }) {
  const root = `html[${MAP_ONLY_ATTRIBUTE}]:has(${map})`;
  const trees = [map, ...keep];
  const visible = hitArea ? [...trees, hitArea] : trees;
  const spared = [...visible, ...trees.map((s) => `${s} *`)].join(', ');
  const rules = [
    `${root} body *:not(:is(${spared})) { visibility: hidden !important; }`,
    `${root} :is(${visible.join(', ')}) { visibility: visible !important; }`
  ];
  if (collapse.length > 0) rules.push(`${root} :is(${collapse.join(', ')}) { display: none !important; }`);
  if (reveal.length > 0) rules.push(`${root} :is(${reveal.join(', ')}) { opacity: 1 !important; }`);
  return rules.join('\n');
}

const PROVIDERS = [
  {
    id: 'google',
    name: 'Google Maps',
    icon: '🗺️',
    color: '#4285F4',
    badge: 'Google',
    defaultUrl: 'https://www.google.com/maps/@48.8584,2.2945,16z?entry=ttu',
    // Plan : zoom décimal (16.5z). Satellite : Google affiche le zoom ENTIER même si on lui envoie
    // 17.3z (constaté le 15/11/2026 : rapport d'échelle 2^0,3 avec Esri au même zoom).
    fractionalZoom: (layer) => layer !== 'satellite',
    resetStorageOnLayerChange: true,
    mapOnly: { map: 'canvas', keep: ['[role="contentinfo"]', 'img[src*="mapslogo"]'] },
    consentSelectors: [
      'button[aria-label="Tout accepter"]',
      'button[aria-label="Accept all"]',
      'form[action*="consent.google"] button',
      'button[jsname="b3VHJd"]'
    ],
    getUrl: (lat, lng, zoom, layer) => {
      // Zoom entier en Satellite (Google n'y affiche pas de zoom décimal), décimal en Plan
      const z = layer === 'satellite' ? Geo.urlZoom(zoom) : Geo.urlZoomFine(zoom);
      if (layer === 'satellite') {
        // Force explicitement l'imagerie satellite orthophoto 2D
        return `https://www.google.com/maps/@${lat.toFixed(6)},${lng.toFixed(6)},${z}z/data=!3m2!1e3!4b1?entry=ttu`;
      } else {
        // Vue Plan vectoriel standard
        return `https://www.google.com/maps/@${lat.toFixed(6)},${lng.toFixed(6)},${z}z?entry=ttu`;
      }
    },
    // Same view under another address, when the first request stayed unanswered
    retryUrl: (url) => `${url}&retry=${Date.now()}`,
    // opts.altitudeK : constantes calibrées par l'hôte, par unité ({ a, m }) — voir plus bas
    parseUrl: (url, opts) => {
      // Street View and photos ("@lat,lng,3a,75y,30h,90t/data=!3m7!1e1...") are not a map: no view to read
      // there. The first !1e is the kind of view, later ones can be overlays.
      const kind = url.match(/!1e(\d+)/);
      if (!(kind && kind[1] === '3') && /@-?[\d.]+,-?[\d.]+,[\d.]+a,[\d.]+y/.test(url)) return null;

      // Détection de la couche Satellite
      const isSat = url.includes('!1e3') || url.includes('t=k') || url.includes('t=h');
      let altitude = null;
      let altitudeUnit = null;

      // Extraction des coordonnées après le symbole @
      // Couvre:
      // - Mode Plan: @48.8584,2.2945,16z
      // - Mode Satellite Altitude: @48.8584,2.2945,850a,35y,0h,0t/data=!3m2!1e3!4b1
      // - Mode Satellite Mètres: @48.8584,2.2945,1500m/data=!3m2!1e3!4b1
      // - Sans zoom explicite: @48.8584,2.2945/data=...
      const atMatch = url.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)(?:,([^\s?#/]+))?/);
      if (atMatch) {
        const lat = parseFloat(atMatch[1]);
        const lng = parseFloat(atMatch[2]);
        let zoom = 16;

        if (atMatch[3]) {
          const param = atMatch[3];

          // 1. Zoom classique avec 'z' (ex: 16z ou 16.5z)
          const zMatch = param.match(/^(\d+(?:\.\d+)?)z/);
          if (zMatch) {
            zoom = parseFloat(zMatch[1]);
          } else {
            // 2. Distance en mètres avec 'a' (altitude caméra) ou 'm' (ex: 850a ou 1500m).
            //    zoom = log2(K × cos(lat) / distance). K dépend de la TAILLE DU PANNEAU (la distance
            //    affichée couvre la hauteur de la vue) : l'hôte la calibre à chaque synchronisation
            //    (zoom envoyé connu ↔ distance réécrite par Google) et la passe dans opts.altitudeK.
            const altMatch = param.match(/^(\d+(?:\.\d+)?)([am])/);
            if (altMatch) {
              const alt = parseFloat(altMatch[1]);
              if (alt > 0) {
                altitude = alt;
                altitudeUnit = altMatch[2];
                const K = (opts && opts.altitudeK && opts.altitudeK[altitudeUnit]) || GOOGLE_ALTITUDE_K;
                zoom = Math.max(Geo.MIN_READ_ZOOM, Math.min(Geo.MAX_READ_ZOOM, Math.log2((K * googleCosLat(lat)) / alt)));
              }
            } else {
              // 3. Simple nombre de zoom sans suffixe
              const numMatch = param.match(/^(\d+(?:\.\d+)?)/);
              if (numMatch) {
                const val = parseFloat(numMatch[1]);
                if (val >= 0 && val <= 23) {
                  zoom = val;
                }
              }
            }
          }
        }

        const result = {
          ...Geo.normalizeReading({ lat, lng, zoom }),
          layer: isSat ? 'satellite' : 'map',
          layerExplicit: true
        };
        if (altitude !== null) {
          result.altitude = altitude;       // distance brute, pour le calibrage par l'hôte
          result.altitudeUnit = altitudeUnit;
        }
        return result;
      }

      // Repli: Coordonnées dans les paramètres protobuf (!3d<lat>!4d<lng>)
      const dMatch = url.match(/!3d(-?\d+(?:\.\d+)?)[^!]*!4d(-?\d+(?:\.\d+)?)/);
      if (dMatch) {
        const rawLat = parseFloat(dMatch[1]);
        const rawLng = parseFloat(dMatch[2]);
        return {
          ...Geo.normalizeReading({ lat: rawLat, lng: rawLng, zoom: 16 }),
          layer: isSat ? 'satellite' : 'map',
          layerExplicit: true
        };
      }

      return null;
    }
  },
  {
    id: 'bing',
    name: 'Bing Maps',
    icon: '🟦',
    color: '#008272',
    badge: 'Bing',
    defaultUrl: 'https://www.bing.com/maps?cp=48.8584~2.2945&lvl=16&style=r',
    fractionalZoom: true, // lvl=16.5 et MapLibre jumpTo
    mapOnly: { map: '#mapContainer .maplibregl-canvas', keep: ['.copyright-widget', '#bnp_container'], collapse: ['#pageHeader'] },
    // Mesure, à chaque chargement, l'écart entre le centre de la zone de carte (sous la barre de
    // recherche) et le centre du panneau : sert à corriger la position rapportée par Bing.
    guestScript: `
      new Promise((resolve) => {
        let tries = 0;
        const timer = setInterval(() => {
          const ml = window.__mmMap;
          // Right after loading the map has no size yet: its center cannot be measured
          const c = ml && typeof ml.getContainer === 'function' && ml.getContainer().getBoundingClientRect();
          if (c && c.width && c.height) {
            clearInterval(timer);
            return resolve({
              offsetX: Math.round(innerWidth / 2 - (c.left + c.width / 2)),
              offsetY: Math.round(innerHeight / 2 - (c.top + c.height / 2))
            });
          }
          if (++tries > 25) { clearInterval(timer); resolve({ offset: 'map not found' }); }
        }, 400);
      })`,
    consentSelectors: ['#bnp_btn_accept', '#bnp_btn_reject', 'button[id*="bnp_btn"]', '.bnp_btn_accept'],
    getUrl: (lat, lng, zoom, layer) => {
      const z = Geo.urlZoomFine(zoom);
      const style = layer === 'satellite' ? 'h' : 'r'; // h = aerial hybrid, r = road
      return `https://www.bing.com/maps?cp=${lat.toFixed(6)}~${lng.toFixed(6)}&lvl=${z}&style=${style}`;
    },
    // bing.com/maps rend avec MapLibre GL : instance capturée par le preload invité dans
    // window.__mmMap, déplacée avec jumpTo (sans animation). Le zoom MapLibre (tuiles 512 px)
    // est en général décalé d'un cran par rapport au lvl de l'URL (tuiles 256 px) : le décalage
    // est mesuré sur la carte (lvl courant de l'URL − getZoom()), borné à 0 ou 1.
    // Repli historique : API Bing Maps V8 (Microsoft.Maps, setView), puis URL.
    applyViewScript: ({ lat, lng, zoom }) => `
      (function() {
        try {
          const ml = window.__mmMap;
          if (ml && typeof ml.jumpTo === 'function' && typeof ml.getZoom === 'function') {
            const m = String(location.href).match(/[?&]lvl=([0-9.]+)/);
            let offset = m ? Math.round(parseFloat(m[1]) - ml.getZoom()) : 1;
            if (!(offset === 0 || offset === 1)) offset = 1;
            // Remet la surface de dessin à la taille du panneau (sinon carte tronquée si le panneau
            // a changé de taille sans que MapLibre le voie)
            if (typeof ml.resize === 'function') ml.resize();
            const target = { center: [${Number(lng)}, ${Number(lat)}], zoom: ${Number(zoom)} - offset };
            // MapLibre centre sur SON conteneur, qui commence sous la barre de recherche de Bing :
            // on place la cible au centre du PANNEAU (là où est le réticule) grâce à l'option offset.
            let dx = 0, dy = 0;
            if (typeof ml.getContainer === 'function' && typeof ml.easeTo === 'function') {
              const c = ml.getContainer().getBoundingClientRect();
              // Not laid out yet, or still at the size of the previous layout: use the URL
              if (!c.width || !c.height || c.width > innerWidth + 2 || c.height > innerHeight + 2) return false;
              dx = Math.round(innerWidth / 2 - (c.left + c.width / 2));
              dy = Math.round(innerHeight / 2 - (c.top + c.height / 2));
              ml.easeTo({ ...target, offset: [dx, dy], duration: 0 });
            } else {
              ml.jumpTo(target);
            }
            return { ok: true, offsetX: dx, offsetY: dy };
          }
          if (!(window.Microsoft && window.Microsoft.Maps)) return false;
          ${findMapObjectSnippet("(o) => !!o && typeof o.setView === 'function' && typeof o.getCenter === 'function'")}
          if (!map) return false;
          map.setView({ center: new Microsoft.Maps.Location(${Number(lat)}, ${Number(lng)}), zoom: ${Number(zoom)}, animate: false });
          return true;
        } catch (e) { return false; }
      })()`,
    parseUrl: (url) => {
      // Ex: https://www.bing.com/maps?cp=48.8584~2.2945&lvl=16&style=h ou cp=48.8584%7E2.2945
      const decodedUrl = decodeURIComponent(url);
      const cpMatch = decodedUrl.match(/[?&#]cp=(-?\d+\.\d+)[~,](-?\d+\.\d+)/);
      if (!cpMatch) return null;
      const lvlMatch = decodedUrl.match(/[?&#]lvl=(\d+(?:\.\d+)?)/);
      const styleMatch = decodedUrl.match(/[?&#]style=([ahrb])/);
      const rawLat = parseFloat(cpMatch[1]);
      const rawLng = parseFloat(cpMatch[2]);
      const rawZoom = lvlMatch ? parseFloat(lvlMatch[1]) : 16;
      return {
        ...Geo.normalizeReading({ lat: rawLat, lng: rawLng, zoom: rawZoom }),
        layer: styleMatch && (styleMatch[1] === 'a' || styleMatch[1] === 'h' || styleMatch[1] === 'b') ? 'satellite' : 'map',
        layerExplicit: Boolean(styleMatch)
      };
    }
  },
  {
    id: 'apple',
    name: 'Apple Maps',
    icon: '🍏',
    color: '#A2AAAD',
    badge: 'Apple',
    defaultUrl: 'https://maps.apple.com/?ll=48.858400,2.294500&z=16&t=m',
    fractionalZoom: true, // via MapKit (setRegionAnimated) ; l'URL reste en zoom entier
    mapOnly: { map: '.mk-map-view > canvas', keep: ['.mk-map-node-element', '.mw-legal-links'], reveal: ['.mw-legal-links'] },
    getUrl: (lat, lng, zoom, layer) => {
      const z = Geo.urlZoom(zoom);
      const t = layer === 'satellite' ? 'k' : 'm';
      return `https://maps.apple.com/?ll=${lat.toFixed(6)},${lng.toFixed(6)}&z=${z}&t=${t}`;
    },
    // The URL does not follow the map: the same address may be needed again for another position
    retryUrl: (url) => `${url}&retry=${Date.now()}`,
    // Apple reserves room for its search panel through map.padding (up to 276 px, even when the panel
    // is hidden): the requested center is shifted and the region is fitted in the remaining area, so
    // the scale is wrong too. The site sets it again on every layout change, through the property or
    // through setPadding(): lock both to zero.
    guestScript: `
      new Promise((resolve) => {
        let tries = 0;
        const timer = setInterval(() => {
          const mk = window.mapkit;
          const map = mk && mk.maps && mk.maps[0];
          if (!map && ++tries <= 50) return;
          clearInterval(timer);
          if (!map) return resolve({ realign: false, reason: 'map not found' });
          try {
            const zero = new mk.Padding(0, 0, 0, 0);
            map.padding = zero;
            Object.defineProperty(map, 'padding', { configurable: true, get: () => zero, set() {} });
            map.setPadding = () => map;
            resolve({ realign: true });
          } catch (e) { resolve({ realign: false, reason: String(e) }); }
        }, 200);
      })`,
    // The URL is not reliable: on place pages it keeps the place coordinates while the map moves
    readViewScript: `
      (function() {
        try {
          const map = window.mapkit.maps[0];
          const w = map.element.clientWidth;
          if (!w) return null;
          return {
            lat: map.center.latitude,
            lng: map.center.longitude,
            zoom: Math.log2(360 * w / (256 * map.region.span.longitudeDelta)),
            layer: /satellite|hybrid/i.test(map.mapType) ? 'satellite' : 'map'
          };
        } catch (e) { return null; }
      })()`,
    // MapKit JS (API publique) : mapkit.maps[0].setRegionAnimated. L'emprise est calculée en
    // Web Mercator (256 px × 2^zoom pour 360°) à partir de la taille réelle de la carte.
    // Non vérifié sur maps.apple.com : si mapkit n'est pas exposé, repli sur l'URL.
    applyViewScript: ({ lat, lng, zoom }) => `
      (function() {
        try {
          const mk = window.mapkit;
          if (!mk || !mk.maps || !mk.maps.length) return false;
          const map = mk.maps[0];
          const el = map.element || {};
          const w = el.clientWidth || 800, h = el.clientHeight || 600;
          const lngDelta = 360 * w / (256 * Math.pow(2, ${Number(zoom)}));
          const latDelta = lngDelta * (h / w) * Math.cos(${Number(lat)} * Math.PI / 180);
          map.setRegionAnimated(new mk.CoordinateRegion(
            new mk.Coordinate(${Number(lat)}, ${Number(lng)}),
            new mk.CoordinateSpan(latDelta, lngDelta)
          ), false);
          return true;
        } catch (e) { return false; }
      })()`,
    parseUrl: (url) => {
      const decodedUrl = decodeURIComponent(url);
      let lat = null, lng = null;

      // Recherche de coordonnées dans ll, center, coordinate ou q. Séparateur en alternative
      // (,|%2C|espace) et NON en classe [,\s%2C] : la classe acceptait le chiffre « 2 » comme
      // séparateur et avalait le premier chiffre d'une longitude commençant par 2 (25.5 lu 5.5).
      const coordMatch = decodedUrl.match(/[?&](?:ll|center|coordinate|q)=(-?\d+(?:\.\d+)?)(?:,|%2C|\s)+(-?\d+(?:\.\d+)?)/i);
      if (coordMatch) {
        lat = parseFloat(coordMatch[1]);
        lng = parseFloat(coordMatch[2]);
      } else {
        const pathMatch = decodedUrl.match(/(-?\d+\.\d+)(?:,|%2C|\s)+(-?\d+\.\d+)/i);
        if (pathMatch) {
          lat = parseFloat(pathMatch[1]);
          lng = parseFloat(pathMatch[2]);
        }
      }

      if (lat === null || isNaN(lat) || lng === null || isNaN(lng)) return null;

      const zMatch = decodedUrl.match(/[?&]z=(\d+(?:\.\d+)?)/);
      const tMatch = decodedUrl.match(/[?&]t=([kmh])/);
      return {
        ...Geo.normalizeReading({ lat, lng, zoom: zMatch ? parseFloat(zMatch[1]) : 16 }),
        layer: tMatch && (tMatch[1] === 'k' || tMatch[1] === 'h') ? 'satellite' : 'map',
        layerExplicit: Boolean(tMatch)
      };
    }
  },
  {
    id: 'yandex',
    name: 'Yandex Maps',
    icon: '🔴',
    color: '#FC3F1D',
    badge: 'Yandex',
    defaultUrl: 'https://yandex.com/maps/?ll=2.294500%2C48.858400&z=16&l=map',
    fractionalZoom: true, // z=16.5
    // Map drawn on a canvas in Plan, with <img> tiles in Satellite: target their common container
    mapOnly: { map: '.ymaps3x0--map', keep: ['.app > footer', '.cookie-banner', '.gdpr-popup'] },
    consentSelectors: ['button[data-testid="gdpr-close"]', '.cookie-banner__button', '.gdpr-popup__button'],
    // Replie le volet latéral gauche (recherche) en cliquant sa flèche « ◂ » : un simple masquage CSS
    // laissait la place réservée (~420 px) et décalait le centre de la carte. Le bouton BASCULE le
    // volet : on ne clique que s'il est loin du bord gauche (volet ouvert). Yandex ne mémorise pas
    // ce choix : rejoué à chaque chargement, pendant 10 s au plus.
    // Après le repli du volet, la carte ne bouge pas à l'écran (le centre affiche bien la position
    // demandée), mais l'URL de Yandex indique un point situé une demi-largeur de volet plus à l'est
    // (mesuré : 210 px, quel que soit le zoom). L'hôte corrige donc les positions RAPPORTÉES par
    // Yandex (pas celles qu'il envoie). Valeur de départ ci-dessous, recalibrée à chaque chargement
    // à partir de la mesure renvoyée par guestScript.
    urlCenterShiftPx: 210,
    // Le script renvoie (promesse) { clicked, before, after } : l'hôte en déduit le décalage réel.
    guestScript: `
      new Promise((resolve) => {
        let tries = 0;
        const timer = setInterval(() => {
          if (++tries > 25) { clearInterval(timer); return resolve({ clicked: false, reason: 'button not found' }); }
          const btn = document.querySelector('.sidebar-toggle-button');
          if (!btn) return;
          clearInterval(timer);
          if (btn.getBoundingClientRect().left <= 150) return resolve({ clicked: false, reason: 'already collapsed' });
          const before = location.href;
          btn.click();
          let waits = 0;
          const watch = setInterval(() => {
            if (location.href === before && ++waits <= 20) return;
            clearInterval(watch);
            resolve({ clicked: true, before, after: location.href });
          }, 100);
        }, 400);
      })`,
    getUrl: (lat, lng, zoom, layer) => {
      const z = Geo.urlZoomFine(zoom);
      const l = layer === 'satellite' ? 'sat%2Cskl' : 'map';
      return `https://yandex.com/maps/?ll=${lng.toFixed(6)}%2C${lat.toFixed(6)}&z=${z}&l=${l}`;
    },
    // Objet carte de type API Yandex 2.1 (setCenter([lat, lng], zoom) / getZoom / getCenter).
    // Non vérifié sur yandex.com/maps : si aucun objet n'est exposé, repli sur l'URL.
    applyViewScript: ({ lat, lng, zoom }) => `
      (function() {
        try {
          ${findMapObjectSnippet("(o) => !!o && typeof o.setCenter === 'function' && typeof o.getZoom === 'function' && typeof o.getCenter === 'function'")}
          if (!map) return false;
          map.setCenter([${Number(lat)}, ${Number(lng)}], ${Number(zoom)}, { duration: 0 });
          return true;
        } catch (e) { return false; }
      })()`,
    parseUrl: (url) => {
      const decodedUrl = decodeURIComponent(url);
      // Format Yandex : ll=longitude,latitude (ou ll=longitude%2Clatitude). Séparateur en alternative
      // (,|%2C|espace) et NON en classe [,%2C\s] : la classe acceptait le chiffre « 2 » comme
      // séparateur et avalait le premier chiffre d'une latitude commençant par 2 (29.97 lu 9.97).
      const llMatch = decodedUrl.match(/[?&]ll=(-?\d+(?:\.\d+)?)(?:,|%2C|\s)+(-?\d+(?:\.\d+)?)/i);
      if (!llMatch) return null;
      const rawLng = parseFloat(llMatch[1]);
      const rawLat = parseFloat(llMatch[2]);
      if (isNaN(rawLng) || isNaN(rawLat)) return null;

      const zMatch = decodedUrl.match(/[?&]z=(\d+(?:\.\d+)?)/);
      const lMatch = decodedUrl.match(/[?&]l=([a-z,]+)/);
      const isSat = Boolean(lMatch && lMatch[1].split(',').includes('sat'));
      return {
        ...Geo.normalizeReading({ lat: rawLat, lng: rawLng, zoom: zMatch ? parseFloat(zMatch[1]) : 16 }),
        layer: isSat ? 'satellite' : 'map',
        layerExplicit: Boolean(lMatch)
      };
    }
  },
  {
    // F4 : OpenStreetMap. Position dans le fragment de l'URL (#map=zoom/lat/lng) : la navigation
    // de l'hôte ne change que le fragment, donc la carte se déplace SANS rechargement.
    // Pas d'imagerie satellite sur openstreetmap.org : la carte reste en Plan, et la couche
    // n'est jamais considérée comme explicite (OSM ne fait jamais basculer les autres cartes).
    id: 'osm',
    name: 'OpenStreetMap',
    icon: '🌍',
    color: '#7EBC6F',
    badge: 'OSM',
    defaultUrl: 'https://www.openstreetmap.org/#map=16/48.8584/2.2945',
    supportsSatellite: false,
    mapOnly: { ...LEAFLET_MAP_ONLY, collapse: ['body > header'] },
    getUrl: (lat, lng, zoom) => {
      const z = Geo.urlZoom(zoom); // OSM n'utilise que des zooms entiers
      return `https://www.openstreetmap.org/#map=${z}/${lat.toFixed(6)}/${lng.toFixed(6)}`;
    },
    parseUrl: (url) => {
      const m = String(url).match(/#map=(\d+(?:\.\d+)?)\/(-?\d+(?:\.\d+)?)\/(-?\d+(?:\.\d+)?)/);
      if (!m) return null;
      return {
        ...Geo.normalizeReading({ lat: parseFloat(m[2]), lng: parseFloat(m[3]), zoom: parseFloat(m[1]) }),
        layer: 'map',
        layerExplicit: false
      };
    }
  },
  {
    // IGN Géoplateforme (données ouvertes, sans clé) : Plan IGN v2 ; Satellite = orthophotographies.
    // Le Géoportail ne met pas son URL à jour : on affiche directement les tuiles (page locale).
    id: 'ign',
    name: 'IGN',
    icon: '📐',
    color: '#2E7D32',
    badge: 'IGN',
    localPage: true,
    mapOnly: LEAFLET_MAP_ONLY,
    fractionalZoom: true,
    defaultUrl: tilePageUrl('ign', 48.8584, 2.2945, 16, 'map'),
    getUrl: (lat, lng, zoom, layer) => tilePageUrl('ign', lat, lng, zoom, layer),
    parseUrl: parseTilePageUrl,
    applyViewScript: tilePageApplyView
  },
  {
    // Esri : World Street Map ; Satellite = World Imagery (« Powered by Esri », attribution affichée).
    id: 'esri',
    name: 'Esri',
    icon: '🌐',
    color: '#0079C1',
    badge: 'Esri',
    localPage: true,
    mapOnly: LEAFLET_MAP_ONLY,
    fractionalZoom: true,
    defaultUrl: tilePageUrl('esri', 48.8584, 2.2945, 16, 'map'),
    getUrl: (lat, lng, zoom, layer) => tilePageUrl('esri', lat, lng, zoom, layer),
    parseUrl: parseTilePageUrl,
    applyViewScript: tilePageApplyView
  },
  {
    // Sentinel-2 cloudless (EOX, Copernicus) : mosaïque satellite annuelle sans nuages (~10 m),
    // mondiale. Imagerie uniquement (même rendu en Plan et en Satellite).
    id: 'sentinel2',
    name: 'Sentinel-2',
    icon: '🛰️',
    color: '#1B5E9E',
    badge: 'S2',
    localPage: true,
    mapOnly: LEAFLET_MAP_ONLY,
    imageryOnly: true,
    fractionalZoom: true,
    defaultUrl: tilePageUrl('s2', 48.8584, 2.2945, 13, 'satellite'),
    getUrl: (lat, lng, zoom, layer) => tilePageUrl('s2', lat, lng, zoom, layer),
    parseUrl: parseTilePageUrl,
    applyViewScript: tilePageApplyView
  }
];

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { PROVIDERS, MAP_ONLY_ATTRIBUTE, buildMapOnlyCss, googleAltitudeK, GOOGLE_ALTITUDE_K };
}
