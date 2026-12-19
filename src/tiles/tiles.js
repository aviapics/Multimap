/**
 * MultiMap Desktop — local map page for the IGN Géoplateforme and Esri base maps.
 *
 * Synchronization with the app, without reload:
 *  - position and layer in the URL fragment: #map=zoom/lat/lng&layer=map|satellite
 *    (the host changes the fragment → hashchange → setView; the page rewrites the fragment when
 *    it is moved, through replaceState, which the host detects as for OpenStreetMap);
 *  - window.__mmMap exposes the Leaflet map for direct moves (applyViewScript).
 *
 * Services checked on 2026-11-15: IGN Plan IGN v2 and aerial photos without a key up to zoom 19;
 * Esri World Imagery / World Street Map; Sentinel-2 cloudless (EOX) 2018 to 2025.
 */
(function () {
  'use strict';

  const IGN_WMTS = 'https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&STYLE=normal'
    + '&TILEMATRIXSET=PM&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}';
  const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services';
  const SENTINEL2_YEAR = 2025;
  const SENTINEL2 = {
    url: `https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-${SENTINEL2_YEAR}_3857/default/g/{z}/{y}/{x}.jpg`,
    attribution: `<a href="https://s2maps.eu" target="_blank" rel="noopener">Sentinel-2 cloudless</a> by EOX IT Services GmbH`
      + ` (contains modified Copernicus Sentinel data ${SENTINEL2_YEAR})`,
    maxNativeZoom: 16 // native resolution ~10 m: beyond it, plain enlargement
  };

  const SOURCES = {
    ign: {
      map: {
        url: IGN_WMTS + '&LAYER=GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2&FORMAT=image/png',
        attribution: '© IGN – Géoplateforme (Plan IGN)',
        maxNativeZoom: 19
      },
      satellite: {
        url: IGN_WMTS + '&LAYER=ORTHOIMAGERY.ORTHOPHOTOS&FORMAT=image/jpeg',
        attribution: '© IGN – Géoplateforme (orthophotos)',
        maxNativeZoom: 19
      }
    },
    esri: {
      map: {
        url: ESRI + '/World_Street_Map/MapServer/tile/{z}/{y}/{x}',
        attribution: 'Powered by Esri — Esri, HERE, Garmin, USGS, NGA, EPA, USDA, NPS',
        maxNativeZoom: 19
      },
      satellite: {
        url: ESRI + '/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        attribution: 'Powered by Esri — Esri, Maxar, Earthstar Geographics, and the GIS User Community',
        maxNativeZoom: 19
      }
    },
    // Sentinel-2 cloudless (EOX, Copernicus data): yearly cloud-free mosaic, ~10 m/pixel.
    // Imagery only: the same layer is used for Map and Satellite. 2025 edition (the latest
    // published, checked on 2026-11-15); CC BY-NC-SA 4.0 license, non-commercial use.
    s2: {
      map: SENTINEL2,
      satellite: SENTINEL2
    }
  };

  const requested = new URLSearchParams(location.search).get('source');
  const source = Object.prototype.hasOwnProperty.call(SOURCES, requested) ? requested : 'ign';

  function parseHash() {
    const m = String(location.hash).match(/#map=(\d+(?:\.\d+)?)\/(-?\d+(?:\.\d+)?)\/(-?\d+(?:\.\d+)?)(?:&layer=(map|satellite))?/);
    if (!m) return null;
    return { zoom: parseFloat(m[1]), lat: parseFloat(m[2]), lng: parseFloat(m[3]), layer: m[4] || 'map' };
  }

  const initial = parseHash() || { zoom: 16, lat: 48.8584, lng: 2.2945, layer: 'map' };

  const map = L.map('map', {
    center: [initial.lat, initial.lng],
    zoom: initial.zoom,
    zoomSnap: 0,            // decimal zoom, like the other maps (F9)
    zoomDelta: 0.5,
    wheelPxPerZoomLevel: 120,
    minZoom: 2,
    maxZoom: 20,
    worldCopyJump: true
  });
  // Attribution links opened in the external browser (never in the pane)
  map.attributionControl.setPrefix('<a href="https://leafletjs.com" target="_blank" rel="noopener">Leaflet</a>');
  window.__mmMap = map;

  let currentLayer = null;
  let tileLayer = null;
  function setLayer(name) {
    const layerName = name === 'satellite' ? 'satellite' : 'map';
    if (layerName === currentLayer) return;
    const def = SOURCES[source][layerName];
    const next = L.tileLayer(def.url, {
      attribution: def.attribution,
      maxNativeZoom: def.maxNativeZoom,
      maxZoom: 20,
      tileSize: 256,
      crossOrigin: false
    });
    next.addTo(map);
    if (tileLayer) map.removeLayer(tileLayer);
    tileLayer = next;
    currentLayer = layerName;
  }
  setLayer(initial.layer);

  // --- Fragment written when the map moves (at most every 150 ms, and at the end of the move)
  let applyingHash = false;
  function writeHash() {
    if (applyingHash) return;
    const c = map.getCenter();
    const z = Math.round(map.getZoom() * 100) / 100;
    const lng = ((c.lng + 180) % 360 + 360) % 360 - 180;
    const hash = `#map=${z}/${c.lat.toFixed(6)}/${lng.toFixed(6)}&layer=${currentLayer}`;
    if (hash !== location.hash) history.replaceState(null, '', hash);
  }
  let lastWrite = 0;
  map.on('move', () => {
    const now = Date.now();
    if (now - lastWrite < 150) return;
    lastWrite = now;
    writeHash();
  });
  map.on('moveend', writeHash);

  // --- Fragment written by the host read here (incoming synchronization)
  window.addEventListener('hashchange', () => {
    const v = parseHash();
    if (!v) return;
    applyingHash = true;
    try {
      setLayer(v.layer);
      map.setView([v.lat, v.lng], v.zoom, { animate: false });
    } finally {
      applyingHash = false;
    }
    writeHash();
  });

  writeHash();
})();
