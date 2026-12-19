/**
 * Simulator of the maps, on a virtual clock: the real engine (app.js, providers.js) drives fake
 * sites that behave like the real ones, including what made synchronization fail in the past:
 *  - pages that load slowly, publish an intermediate position first, or lose an order
 *  - Google: rounds its URL, publishes it at the end of a move, writes a distance in Satellite,
 *    displays integer zooms only in Satellite, depends on the pane height, and never answers again
 *    for an address whose request was cancelled
 *  - Yandex: reports a point 210 px east of the displayed center
 *  - Bing: the order can be given to a page that is about to disappear
 *  - Apple: the URL does not follow the map, only its map object does
 *
 * Each fake site knows what it really displays (map.shown), which the engine never sees directly.
 */

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { fakeElement, SCRIPTS, ROOT } = require('./app-harness');
const Geo = require('../src/geo.js');

// Reproducible random numbers (mulberry32)
function createRandom(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const INTEGER_ZOOM = { google: (layer) => layer === 'satellite', osm: () => true };
const RELOADING = ['google', 'yandex'];          // a new page for each order
const WEB_PAGES = ['google', 'bing', 'apple', 'yandex']; // a new page for a layer change
const GOOGLE_K_PER_PX = 150000; // real distance constant, 4 % away from the default of the engine

function createSimulation({ visible: initiallyVisible, seed = 1, layer = 'map', lossRate = 0, maxLatency = 1500, maps: maps8 = null, coldStart = false }) {
  const random = createRandom(seed);
  const visible = [...initiallyVisible]; // changes with the layout
  let now = 100000;
  let order = 0;
  let queue = [];
  const schedule = (fn, delay, every = 0) => {
    const id = ++order;
    queue.push({ id, at: now + Math.max(0, delay || 0), fn, every });
    return id;
  };
  const cancel = (id) => { queue = queue.filter((t) => t.id !== id); };

  const ctx = vm.createContext({
    console: { error() {}, log() {} }, URL,
    setTimeout: (fn, ms) => schedule(fn, ms), clearTimeout: cancel,
    setInterval: (fn, ms) => schedule(fn, ms, ms), clearInterval: cancel,
    requestAnimationFrame: () => 0, cancelAnimationFrame() {},
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    document: {
      getElementById: fakeElement, querySelector: fakeElement, querySelectorAll: () => [],
      createElement: fakeElement, addEventListener() {}, body: fakeElement()
    },
    navigator: {}, addEventListener() {}, ResizeObserver: function () { return { observe() {} }; },
    __visible: visible, __now: () => now
  });
  ctx.window = ctx;
  vm.runInContext(SCRIPTS.map((f) => fs.readFileSync(path.join(ROOT, f), 'utf8')).join('\n;\n'), ctx);
  const run = (code) => vm.runInContext(code, ctx);
  run(`
    isPaneVisible = (id) => __visible.includes(id);
    Date.now = __now;
    state.layer = '${layer}';
    const __panes = PROVIDERS.map((p) => ({
      dataset: { providerId: p.id }, style: {},
      classList: {
        contains: (c) => c === 'hidden-pane' && !__visible.includes(p.id),
        toggle(c, hidden) {
          if (c !== 'hidden-pane') return;
          const i = __visible.indexOf(p.id);
          if (hidden && i >= 0) __visible.splice(i, 1);
          if (!hidden && i < 0) __visible.push(p.id);
        }
      }
    }));
    document.querySelectorAll = (s) => (s === '.map-pane' ? __panes : []);
  `);
  const providers = run('PROVIDERS');
  const maps = {};

  function createMap(provider) {
    const { id } = provider;
    const listeners = {};
    const checkReady = () => {
      if (!map.ready) throw new Error('The WebView must be attached to the DOM and the dom-ready event emitted before this method can be called.');
    };
    const map = {
      id, provider, url: '', shown: null, loading: null, generation: 0, orders: 0, clientHeight: 356, stuck: new Set(),
      addEventListener: (type, fn) => { (listeners[type] = listeners[type] || []).push(fn); },
      ready: !coldStart,
      getURL: () => { checkReady(); return map.url; },
      getWebContentsId: () => 0,
      insertCSS: () => Promise.resolve(''),
      removeInsertedCSS: () => Promise.resolve()
    };
    const emit = (type, event = {}) => (listeners[type] || []).forEach((fn) => fn(event));
    map.emit = emit;
    const integer = INTEGER_ZOOM[id];
    const settleView = (v) => ({ ...v, zoom: integer && integer(v.layer) ? Math.round(v.zoom) : v.zoom });

    // What the site writes in its URL for what it displays
    map.publish = () => {
      let { lat, lng, zoom } = map.shown;
      const l = map.shown.layer;
      if (id === 'yandex') lng = Geo.shiftLngByPixels(lng, 210, zoom);
      let url = provider.getUrl(lat, lng, zoom, l);
      // getUrl stays between 2 and 20, the sites do not
      const written = String(Math.round(zoom * 10) / 10);
      if (zoom > 20) url = url.replace(/,20z|lvl=20|z=20|map=20/, (part) => part.replace('20', written));
      if (zoom < 2) url = url.replace(/,2z|lvl=2(?!\d)|z=2(?!\d)|map=2(?!\d)/, (part) => part.replace('2', written));
      if (id === 'google' && l === 'satellite') {
        const distance = Math.round(GOOGLE_K_PER_PX * (map.clientHeight || 356) * Math.max(0.08, Math.cos(lat * Math.PI / 180)) / 2 ** zoom);
        url = `https://www.google.com/maps/@${Number(lat.toFixed(7))},${Number(lng.toFixed(7))},${distance}m/data=!3m1!1e3`;
      }
      if (url === map.url) return;
      map.url = url;
      emit('did-navigate-in-page', { url, isMainFrame: true });
    };

    map.show = (view) => { map.shown = settleView(view); };

    // Loads a page on the view carried by the URL
    map.load = (url) => {
      const target = provider.parseUrl(url);
      const generation = ++map.generation;
      if (id === 'google' && map.loading) map.stuck.add(map.loading);
      map.loading = url;
      if (map.stuck.has(url)) return;
      schedule(() => {
        if (map.generation !== generation) return; // replaced by a later navigation
        const previous = map.shown;
        map.loading = null;
        map.url = url;
        map.show({ lat: target.lat, lng: target.lng, zoom: target.zoom, layer: target.layerExplicit ? target.layer : previous.layer });
        map.ready = true;
        emit('did-navigate', { url });
        emit('dom-ready');
        schedule(() => { if (map.generation === generation) map.publish(); }, random() * 800);
      }, 50 + random() * maxLatency);
    };

    map.send = (channel, url, force) => {
      checkReady();
      if (channel !== 'update-url') return;
      map.orders++;
      if (map.url === url && !force) return; // same check as webview-preload.js
      if (random() < lossRate) return; // order sent while the page is being replaced
      const sameDocument = !RELOADING.includes(id) && !(WEB_PAGES.includes(id));
      if (!sameDocument) return map.load(url);
      const v = provider.parseUrl(url);
      map.show({ lat: v.lat, lng: v.lng, zoom: v.zoom, layer: provider.supportsSatellite === false ? 'map' : v.layer });
      map.publish();
    };

    Object.defineProperty(map, 'src', { set: (url) => map.load(url) });
    map.loadURL = (url) => { checkReady(); map.load(url); return Promise.resolve(); };
    map.reload = () => map.load(map.url);

    map.executeJavaScript = (code) => {
      checkReady();
      if (code === provider.readViewScript) {
        return Promise.resolve(map.loading ? null : { ...map.shown });
      }
      // Apple loads an integer zoom, then asks for the exact view once its map is ready
      if (id === 'apple' && code === provider.guestScript) {
        const generation = map.generation;
        return new Promise((resolve) => schedule(() => {
          if (map.generation === generation) resolve({ realign: true });
        }, 200 + random() * 600));
      }
      if (map.expectedScript && code === map.expectedScript.code) {
        map.orders++;
        if (id === 'yandex' || id === 'osm') return Promise.resolve(false); // no map object in the page
        map.show({ ...map.expectedScript.view, layer: map.shown.layer });
        if (id !== 'apple') schedule(map.publish, random() * 200);
        return Promise.resolve(true);
      }
      return Promise.resolve(null); // page scripts not simulated (consent, map only...)
    };

    // The engine only sees the script text: remember the view each one stands for
    if (provider.applyViewScript) {
      const original = provider.applyViewScript;
      provider.applyViewScript = (view) => {
        const code = original(view);
        map.expectedScript = { code, view: { ...view } };
        return code;
      };
    }

    map.show({ lat: 48.8584, lng: 2.2945, zoom: 16, layer: provider.supportsSatellite === false ? 'map' : layer });
    if (coldStart) map.load(provider.getUrl(48.8584, 2.2945, 16, layer));
    else map.publish();
    return map;
  }

  for (const id of maps8 || visible) {
    const provider = providers.find((p) => p.id === id);
    const map = createMap(provider);
    maps[id] = map;
    ctx.__map = map;
    run(`(() => {
      const p = PROVIDERS.find((x) => x.id === '${id}');
      webviews.set('${id}', __map);
      lastAppliedView.set('${id}', snapshotView());
      untouched.add('${id}');
      attachWebviewEvents(__map, p);
    })()`);
    map.move = (pressed) => map.emit('ipc-message', { channel: 'pointer-pos', args: [10, 10, 700, 356, pressed] });
    map.interact = (phase) => {
      map.emit('ipc-message', { channel: 'user-interaction', args: [phase] });
    };
  }
  // Same polling as init(), without the rest of the interface
  if (coldStart) {
    // Same order as init(): the interface is updated while no page is ready yet
    run(`
      webviews.forEach((wv, id) => lastSentUrl.set(id, PROVIDERS.find((p) => p.id === id).getUrl(state.lat, state.lng, state.zoom, state.layer)));
      updatePanesVisibility();
      setTimeout(() => { isStartupGracePeriod = false; }, 2500);
      setInterval(pollMaps, 250)`);
  } else {
    run('isStartupGracePeriod = false; setInterval(pollMaps, 250)');
  }

  async function advance(ms) {
    const end = now + ms;
    for (;;) {
      queue.sort((a, b) => a.at - b.at || a.id - b.id);
      const next = queue[0];
      if (!next || next.at > end) break;
      queue.shift();
      now = Math.max(now, next.at);
      if (next.every) queue.push({ ...next, at: now + next.every, id: ++order });
      next.fn();
      for (let i = 0; i < 4; i++) await Promise.resolve(); // pending promises of the engine
    }
    now = end;
  }

  return {
    run, maps, random, advance,
    state: () => JSON.parse(run('JSON.stringify({ lat: state.lat, lng: state.lng, zoom: state.zoom, layer: state.layer })')),
    orders: () => Object.values(maps).reduce((n, m) => n + m.orders, 0),

    // Drag or zoom made by the user in a map, in several steps
    async gesture(id, { dx = 0, dy = 0, dz = 0, steps = 5, stepMs = 60, waitForSite = true, minZoom = 3, maxZoom = 19 }) {
      const map = maps[id];
      map.interact(dz ? 'wheel' : 'down');
      const publishLive = id !== 'google'; // Google publishes its position at the end only
      for (let i = 0; i < steps; i++) {
        const v = map.shown;
        const moved = Geo.shiftByPixels(v, dx / steps, dy / steps, v.zoom);
        map.shown = { ...v, ...moved, zoom: Math.max(minZoom, Math.min(maxZoom, v.zoom + dz / steps)) };
        if (publishLive && id !== 'apple') map.publish();
        await advance(stepMs);
      }
      if (INTEGER_ZOOM[id] && INTEGER_ZOOM[id](map.shown.layer)) map.shown.zoom = Math.round(map.shown.zoom);
      else map.shown.zoom = Math.round(map.shown.zoom * 10) / 10;
      if (!dz) map.interact('up');
      if (!waitForSite) { // the next action comes before the site publishes its position
        const { generation } = map;
        schedule(() => { if (map.generation === generation) map.publish(); }, 400);
        return;
      }
      await advance(200);
      if (id !== 'apple') map.publish();
    },

    // Layout change: same center and zoom, another size
    resize(height) {
      for (const map of Object.values(maps)) {
        map.clientHeight = height;
        run(`onPaneResized('${map.id}')`);
        schedule(map.publish, 300);
      }
    },

    // Layout chosen by the user: the other maps are hidden, the sizes change
    layout(name, ids) {
      if (name === 'single') run(`state.activeTabId = '${ids[0]}'`);
      else run(`state.${name === 'grid-4' ? 'gridPanes' : 'duoPanes'} = ${JSON.stringify(ids)}`);
      const height = name === 'grid-4' ? 356 : 780;
      // As in the page, the new height is in effect as soon as the panes are shown
      for (const map of Object.values(maps)) {
        Object.defineProperty(map, 'clientHeight', {
          configurable: true, get: () => (visible.includes(map.id) ? height : 0), set(h) { Object.defineProperty(map, 'clientHeight', { configurable: true, writable: true, value: h }); }
        });
      }
      run(`setLayout('${name}')`);
      for (const id of visible) {
        run(`onPaneResized('${id}')`);
        schedule(maps[id].publish, 300);
      }
    },

    visible: () => [...visible],

    // Layer chosen in the site's own interface
    siteLayer(id, newLayer) {
      const map = maps[id];
      map.interact('down');
      map.interact('up');
      map.show({ ...map.shown, layer: newLayer });
      map.publish();
    },

    // Distance in pixels and zoom between what each map displays and the state of the app
    errors() {
      const s = JSON.parse(run('JSON.stringify({ lat: state.lat, lng: state.lng, zoom: state.zoom, layer: state.layer })'));
      const world = 256 * 2 ** s.zoom;
      const y = (lat) => Math.asinh(Math.tan(lat * Math.PI / 180)) / (2 * Math.PI) * world;
      const result = {};
      for (const id of visible) {
        const { shown, provider } = maps[id];
        let dLng = shown.lng - s.lng;
        dLng -= 360 * Math.round(dLng / 360);
        result[id] = {
          px: Math.hypot(dLng / 360 * world, y(shown.lat) - y(s.lat)),
          zoom: Math.abs(shown.zoom - s.zoom),
          layer: provider.supportsSatellite === false || provider.imageryOnly || shown.layer === s.layer
        };
      }
      return result;
    }
  };
}

module.exports = { createSimulation, createRandom };
