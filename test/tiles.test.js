/**
 * Local map page (src/tiles/tiles.js) and IGN / Esri providers.
 * The page runs with a fake Leaflet to check the synchronization through the URL fragment.
 */
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { PROVIDERS } = require('../src/providers.js');

const byId = Object.fromEntries(PROVIDERS.map((p) => [p.id, p]));
const TILES_JS = fs.readFileSync(path.join(__dirname, '..', 'src', 'tiles', 'tiles.js'), 'utf8');

// Fake Leaflet: a map that remembers its view, layers that remember their URL
function runTilePage(href) {
  const listeners = {};
  const added = [];
  const view = { lat: 0, lng: 0, zoom: 0 };
  const fakeMap = {
    on: (ev, fn) => { (listeners[ev] = listeners[ev] || []).push(fn); },
    setView: ([lat, lng], zoom) => {
      Object.assign(view, { lat, lng, zoom });
      (listeners.move || []).forEach((fn) => fn());
      (listeners.moveend || []).forEach((fn) => fn());
    },
    getCenter: () => ({ lat: view.lat, lng: view.lng }),
    getZoom: () => view.zoom,
    removeLayer: () => {},
    attributionControl: { setPrefix: () => {} }
  };
  const L = {
    map: (id, opts) => { Object.assign(view, { lat: opts.center[0], lng: opts.center[1], zoom: opts.zoom }); return fakeMap; },
    tileLayer: (url, opts) => ({ url, opts, addTo: () => added.push(url) })
  };
  const u = new URL(href);
  const location = { href, search: u.search, hash: u.hash };
  const winListeners = {};
  const ctx = vm.createContext({
    L,
    location,
    URLSearchParams,
    Date,
    history: { replaceState: (s, t, h) => { location.hash = h; } },
    addEventListener: (ev, fn) => { winListeners[ev] = fn; }
  });
  ctx.window = ctx;
  vm.runInContext(TILES_JS, ctx);
  return {
    ctx, view, added, location,
    // the host changes the fragment (like the preload with location.hash = …)
    hostSetsHash: (hash) => { location.hash = hash; winListeners.hashchange(); }
  };
}

describe('Local map page (tiles.js)', () => {
  test('IGN: initial view read from the fragment, Plan IGN loaded, map exposed', () => {
    const page = runTilePage(byId.ign.getUrl(48.8584, 2.2945, 16, 'map'));
    assert.equal(page.view.lat, 48.8584);
    assert.equal(page.view.zoom, 16);
    assert.match(page.added[0], /data\.geopf\.fr\/wmts.*LAYER=GEOGRAPHICALGRIDSYSTEMS\.PLANIGNV2/);
    assert.ok(page.ctx.__mmMap, 'window.__mmMap must expose the map (direct path)');
  });

  test('Esri satellite : World Imagery', () => {
    const page = runTilePage(byId.esri.getUrl(40.758, -73.9855, 15, 'satellite'));
    assert.match(page.added[0], /World_Imagery\/MapServer\/tile\/\{z\}\/\{y\}\/\{x\}/);
  });

  test('Sentinel-2 : mosaïque EOX en Plan comme en Satellite', () => {
    const plan = runTilePage(byId.sentinel2.getUrl(48.8584, 2.2945, 13, 'map'));
    const sat = runTilePage(byId.sentinel2.getUrl(48.8584, 2.2945, 13, 'satellite'));
    assert.match(plan.added[0], /tiles\.maps\.eox\.at\/wmts\/1\.0\.0\/s2cloudless-\d{4}_3857\//);
    assert.equal(plan.added[0], sat.added[0]);
  });

  test('unknown source → IGN by default', () => {
    const page = runTilePage('file:///x/tiles/index.html?source=pirate#map=10/1/2&layer=map');
    assert.match(page.added[0], /data\.geopf\.fr/);
  });

  test('incoming sync: the host changes the fragment → map moved, layer changed', () => {
    const page = runTilePage(byId.ign.getUrl(48.8584, 2.2945, 16, 'map'));
    page.hostSetsHash('#map=12.5/29.9792/31.1342&layer=satellite');
    assert.equal(page.view.lat, 29.9792);
    assert.equal(page.view.lng, 31.1342);
    assert.equal(page.view.zoom, 12.5);
    assert.match(page.added[page.added.length - 1], /ORTHOIMAGERY\.ORTHOPHOTOS/);
  });

  test('outgoing sync: the page rewrites the fragment, which the provider reads back', () => {
    const page = runTilePage(byId.ign.getUrl(48.8584, 2.2945, 16, 'map'));
    page.hostSetsHash('#map=14/-26.2041/28.0473&layer=satellite');
    const parsed = byId.ign.parseUrl('file:///x/tiles/index.html?source=ign' + page.location.hash);
    assert.equal(parsed.lat, -26.2041);
    assert.equal(parsed.lng, 28.0473);
    assert.equal(parsed.zoom, 14);
    assert.equal(parsed.layer, 'satellite');
    assert.equal(parsed.layerExplicit, true);
  });
});

describe('Fournisseurs IGN / Esri', () => {
  test('URL of the local page with the source and the view', () => {
    const url = byId.esri.getUrl(48.8584, 2.2945, 16.5, 'satellite');
    assert.match(url, /tiles\/index\.html\?source=esri#map=16\.5\/48\.858400\/2\.294500&layer=satellite$/);
  });

  test('from one view to another, only the fragment changes (no reload)', () => {
    const a = byId.ign.getUrl(48.8584, 2.2945, 16, 'map');
    const b = byId.ign.getUrl(40.758, -73.9855, 12, 'satellite');
    assert.equal(a.split('#')[0], b.split('#')[0]);
  });

  test('direct path: setView without animation on the Leaflet map', () => {
    const calls = [];
    const ctx = vm.createContext({ __mmMap: { setView: (...a) => calls.push(a) } });
    ctx.window = ctx;
    assert.equal(vm.runInContext(byId.ign.applyViewScript({ lat: 45.1, lng: 5.7, zoom: 13.5 }), ctx), true);
    assert.equal(calls[0][0][0], 45.1);
    assert.equal(calls[0][0][1], 5.7);
    assert.equal(calls[0][1], 13.5);
    assert.equal(calls[0][2].animate, false);
  });
});
