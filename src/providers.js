/**
 * MultiMap Desktop — Definition of the map providers
 * Each provider defines its URL templates, its parsing regular expressions
 * and its parameters for the Map and Satellite views.
 *
 * parseUrl returns { lat, lng, zoom, layer, layerExplicit }; layerExplicit is false when
 * the URL does not carry the layer parameter (the returned layer is then only a default value).
 */

// Shared normalization (geo.js): MultiMapGeo global in the interface, require() in Node (tests)
const Geo = (typeof module !== 'undefined' && typeof require === 'function') ? require('./geo.js') : MultiMapGeo;

/*
 * Optional properties specific to each provider (Q3: app.js and the preload stay generic):
 *  - consentSelectors: cookie/GDPR banner buttons to click after loading (precise selectors
 *    only: a generic selector can click any button of the page)
 *  - guestCss: CSS injected into the map page (webview.insertCSS) at each load
 *  - guestScript: script run in the page at each load (e.g. collapse a sidebar); if it returns
 *    an object, the host writes it to the log
 *  - urlCenterShiftPx: offset (px, to the east) between the position written in the site's URL and what
 *    is really at the center; the host corrects the positions reported by this map (Yandex)
 *  - supportsSatellite: false if the site has no satellite imagery (the map stays in Map mode)
 *  - fractionalZoom: the map accepts a decimal zoom (URL or applyViewScript); otherwise integer zoom (F9)
 *  - resetStorageOnLayerChange: clear the site's storage before a layer change
 *    (otherwise Google remembers the satellite mode and restores it)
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
 * applyViewScript(view) (optional): returns a script run in the map page
 * (webview.executeJavaScript) to move it WITHOUT reload. The script returns true on
 * success, false otherwise; the host then falls back to URL navigation (reload).
 * view = { lat, lng, zoom } (integer zoom). The layer is never applied through this path:
 * a layer change always goes through the URL.
 */

// Searches for a map object exposed in the page (cached in window.__mmMap), recognized
// by its methods. Each window property is read inside a try (booby-trapped getters).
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
   Base maps shown by our own local page (src/tiles/index.html, Leaflet):
   IGN Géoplateforme and Esri. Position in the fragment: #map=zoom/lat/lng&layer=map|satellite
   -------------------------------------------------------------------------- */
// Absolute address of the local page, resolved from the interface (src/renderer/index.html).
// Outside a browser (tests), a dummy address is enough: only the fragment is read.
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

// Direct move of the Leaflet map of the local page (without animation)
const tilePageApplyView = ({ lat, lng, zoom }) => `
  (function() {
    try {
      const m = window.__mmMap;
      if (!m || typeof m.setView !== 'function') return false;
      m.setView([${Number(lat)}, ${Number(lng)}], ${Number(zoom)}, { animate: false });
      return true;
    } catch (e) { return false; }
  })()`;

// Google Satellite: default distance (m) → zoom conversion constant, until the host
// calibrates it (850 m = zoom 16 at 48.85° for the original window size).
const GOOGLE_ALTITUDE_K = 84670000;
const googleCosLat = (lat) => Math.max(0.08, Math.cos(Math.max(-85, Math.min(85, lat)) * Math.PI / 180));

// Constant K that makes a Google distance match the zoom really displayed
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
    // Map: decimal zoom (16.5z). Satellite: Google displays the INTEGER zoom even when it is sent
    // 17.3z (observed on 2026-11-15: scale ratio of 2^0.3 with Esri at the same zoom).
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
      // Integer zoom in Satellite (Google does not display decimal zooms there), decimal in Map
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
    // opts.altitudeK: constants calibrated by the host, per unit ({ a, m }), see below
    parseUrl: (url, opts) => {
      // Street View and photos ("@lat,lng,3a,75y,30h,90t/data=!3m7!1e1...") are not a map: no view to read
      // there. The first !1e is the kind of view, later ones can be overlays.
      const kind = url.match(/!1e(\d+)/);
      if (!(kind && kind[1] === '3') && /@-?[\d.]+,-?[\d.]+,[\d.]+a,[\d.]+y/.test(url)) return null;

      // Satellite layer detection
      const isSat = url.includes('!1e3') || url.includes('t=k') || url.includes('t=h');
      let altitude = null;
      let altitudeUnit = null;

      // Coordinates extracted after the @ sign
      // Couvre:
      // - Mode Plan: @48.8584,2.2945,16z
      // - Mode Satellite Altitude: @48.8584,2.2945,850a,35y,0h,0t/data=!3m2!1e3!4b1
      // - Satellite mode in meters: @48.8584,2.2945,1500m/data=!3m2!1e3!4b1
      // - Sans zoom explicite: @48.8584,2.2945/data=...
      const atMatch = url.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)(?:,([^\s?#/]+))?/);
      if (atMatch) {
        const lat = parseFloat(atMatch[1]);
        const lng = parseFloat(atMatch[2]);
        let zoom = 16;

        if (atMatch[3]) {
          const param = atMatch[3];

          // 1. Classic zoom with 'z' (e.g. 16z or 16.5z)
          const zMatch = param.match(/^(\d+(?:\.\d+)?)z/);
          if (zMatch) {
            zoom = parseFloat(zMatch[1]);
          } else {
            // 2. Distance in meters with 'a' (camera altitude) or 'm' (e.g. 850a or 1500m).
            //    zoom = log2(K × cos(lat) / distance). K depends on the PANE SIZE (the displayed
            //    distance covers the height of the view): the host calibrates it at each synchronization
            //    (known zoom sent ↔ distance rewritten by Google) and passes it in opts.altitudeK.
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
              // 3. Plain zoom number without suffix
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
          result.altitude = altitude;       // raw distance, for the calibration by the host
          result.altitudeUnit = altitudeUnit;
        }
        return result;
      }

      // Fallback: coordinates in the protobuf parameters (!3d<lat>!4d<lng>)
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
    // Measures, at each load, the offset between the center of the map area (under the search
    // bar) and the center of the pane: used to correct the position reported by Bing.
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
    // bing.com/maps renders with MapLibre GL: instance captured by the guest preload in
    // window.__mmMap, moved with jumpTo (without animation). The MapLibre zoom (512 px tiles)
    // is generally one level away from the lvl of the URL (256 px tiles): the offset
    // is measured on the map (current lvl of the URL − getZoom()), bounded to 0 or 1.
    // Older fallback: Bing Maps V8 API (Microsoft.Maps, setView), then URL.
    applyViewScript: ({ lat, lng, zoom }) => `
      (function() {
        try {
          const ml = window.__mmMap;
          if (ml && typeof ml.jumpTo === 'function' && typeof ml.getZoom === 'function') {
            const m = String(location.href).match(/[?&]lvl=([0-9.]+)/);
            let offset = m ? Math.round(parseFloat(m[1]) - ml.getZoom()) : 1;
            if (!(offset === 0 || offset === 1)) offset = 1;
            // Brings the drawing surface back to the size of the pane (the map is cut off if the pane
            // was resized without MapLibre noticing)
            if (typeof ml.resize === 'function') ml.resize();
            const target = { center: [${Number(lng)}, ${Number(lat)}], zoom: ${Number(zoom)} - offset };
            // MapLibre centers on ITS container, which starts under Bing's search bar:
            // the target is placed at the center of the PANE (where the crosshair is) with the offset option.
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
      // E.g. https://www.bing.com/maps?cp=48.8584~2.2945&lvl=16&style=h or cp=48.8584%7E2.2945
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
    // MapKit JS (public API): mapkit.maps[0].setRegionAnimated. The extent is computed in
    // Web Mercator (256 px × 2^zoom for 360°) from the real size of the map.
    // If mapkit is not exposed, fall back to the URL.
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

      // Coordinates searched in ll, center, coordinate or q. Separator as an alternation
      // (,|%2C|space) and NOT as a class [,\s%2C]: the class accepted the digit "2" as a
      // separator and swallowed the first digit of a longitude starting with 2 (25.5 read as 5.5).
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
    // Collapses the left sidebar (search) by clicking its "◂" arrow: simply hiding it with CSS
    // left its room reserved (~420 px) and shifted the center of the map. The button TOGGLES the
    // sidebar: it is only clicked when far from the left edge (sidebar open). Yandex does not remember
    // this choice: done again at each load, for 10 s at most.
    // Once the sidebar is collapsed, the map does not move on the screen (the center does show the
    // requested position), but the URL of Yandex gives a point half a sidebar further to the east
    // (measured: 210 px, whatever the zoom). The host therefore corrects the positions REPORTED by
    // Yandex. Initial value below, calibrated again at each load
    // from the measurement returned by guestScript.
    urlCenterShiftPx: 210,
    // The script returns (promise) { clicked, before, after }: the host deduces the real offset.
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
    // Map object of the Yandex API 2.1 kind (setCenter([lat, lng], zoom) / getZoom / getCenter).
    // Not verified on yandex.com/maps: if no object is exposed, fall back to the URL.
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
      // Yandex format: ll=longitude,latitude (or ll=longitude%2Clatitude). Separator as an alternation
      // (,|%2C|space) and NOT as a class [,%2C\s]: the class accepted the digit "2" as a
      // separator and swallowed the first digit of a latitude starting with 2 (29.97 read as 9.97).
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
    // F4: OpenStreetMap. Position in the URL fragment (#map=zoom/lat/lng): the navigation
    // of the host only changes the fragment, so the map moves WITHOUT reload.
    // No satellite imagery on openstreetmap.org: the map stays in Map mode, and the layer
    // is never considered explicit (OSM never switches the other maps).
    id: 'osm',
    name: 'OpenStreetMap',
    icon: '🌍',
    color: '#7EBC6F',
    badge: 'OSM',
    defaultUrl: 'https://www.openstreetmap.org/#map=16/48.8584/2.2945',
    supportsSatellite: false,
    mapOnly: { ...LEAFLET_MAP_ONLY, collapse: ['body > header'] },
    getUrl: (lat, lng, zoom) => {
      const z = Geo.urlZoom(zoom); // OSM only uses integer zooms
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
    // IGN Géoplateforme (open data, no key): Plan IGN v2; Satellite = aerial photos.
    // The Géoportail does not update its URL: the tiles are shown directly (local page).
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
    // Esri: World Street Map; Satellite = World Imagery ("Powered by Esri", attribution shown).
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
    // Sentinel-2 cloudless (EOX, Copernicus): yearly cloud-free satellite mosaic (~10 m),
    // worldwide. Imagery only (same rendering in Map and Satellite).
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
