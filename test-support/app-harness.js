/** Loads the interface scripts with a fake DOM and fake maps, for the unit tests. */

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');

const SCRIPTS = ['src/geo.js', 'src/fires.js', 'src/providers.js', 'src/renderer/app.js']
  .filter((f) => fs.existsSync(path.join(ROOT, f)));

function fakeElement() {
  return new Proxy(function () {}, {
    get(t, prop) {
      if (prop === Symbol.toPrimitive) return () => '';
      if (prop === 'then') return undefined;
      if (prop === 'children') return [];
      if (prop === 'classList') return { add() {}, remove() {}, toggle() {}, contains: () => false };
      return fakeElement();
    },
    set: () => true,
    apply: () => fakeElement()
  });
}

// Loads the interface scripts; the startup phase is over and the given maps are visible
function createApp({ visible = ['google', 'bing', 'apple', 'yandex'], storage = {} } = {}) {
  const timers = [];
  const store = new Map(Object.entries(storage));
  const ctx = vm.createContext({
    console: { error() {}, log() {} },
    URL,
    // Merged navigations (NAVIGATION_MERGE_MS) leave at once; other timers never fire
    setTimeout: (fn, ms) => (ms === 40 ? fn() || 0 : timers.push(fn)), clearTimeout: (id) => { timers[id - 1] = null; },
    setInterval: () => 0, clearInterval() {},
    requestAnimationFrame: () => 0, cancelAnimationFrame() {},
    localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
    document: {
      getElementById: fakeElement, querySelector: fakeElement, querySelectorAll: () => [],
      createElement: fakeElement, addEventListener() {}, body: fakeElement()
    },
    navigator: {}, addEventListener() {}, ResizeObserver: function () { return { observe() {} }; }, __visible: visible, __toasts: [], __clock: 1000
  });
  ctx.window = ctx;
  vm.runInContext(SCRIPTS.map((f) => fs.readFileSync(path.join(ROOT, f), 'utf8')).join('\n;\n'), ctx);
  const run = (code) => vm.runInContext(code, ctx);
  run(`
    isStartupGracePeriod = false;
    isPaneVisible = (id) => __visible.includes(id);
    showToast = (m) => __toasts.push(m);
    Date.now = () => __clock;
  `);

  const maps = {};
  for (const id of visible) {
    const map = {
      url: run(`PROVIDERS.find((p) => p.id === '${id}').getUrl(48.8584, 2.2945, 16, 'map')`),
      navigations: [], layers: [], scripts: [], scriptResult: id !== 'yandex', // no map object on the Yandex page
      getURL() { return map.url; },
      send(channel, value) { (channel === 'update-url' ? map.navigations : map.layers).push(value); },
      executeJavaScript(code) { map.scripts.push(code); return Promise.resolve(map.scriptResult); }
    };
    maps[id] = map;
    ctx.__map = map;
    run(`webviews.set('${id}', __map); lastAppliedView.set('${id}', snapshotView())`);
  }
  const providerRef = (id) => `PROVIDERS.find((p) => p.id === '${id}')`;
  return {
    ctx, run, maps, store,
    toasts: ctx.__toasts,
    state: () => JSON.parse(run('JSON.stringify({ lat: state.lat, lng: state.lng, zoom: state.zoom, layer: state.layer })')),
    advance(ms) { ctx.__clock += ms; },
    flushTimers() { timers.splice(0).forEach((fn) => fn && fn()); },
    interact(id) { run(`state.lastInteractedProvider = '${id}'; pendingSync.delete('${id}')`); },
    reportUrl(id, url) { maps[id].url = url; run(`onGuestUrl(${providerRef(id)}, ${JSON.stringify(url)})`); },
    url: (id, lat, lng, zoom, layer = 'map') => run(`${providerRef(id)}.getUrl(${lat}, ${lng}, ${zoom}, '${layer}')`),
    retry(id) { run(`realignIfNeeded(${providerRef(id)}, webviews.get('${id}'))`); },
    poll: async (id) => { run(`pollDirectView(${providerRef(id)}, webviews.get('${id}'))`); await settle(); }
  };
}
const settle = () => new Promise((resolve) => setImmediate(resolve));

module.exports = { createApp, settle, fakeElement, SCRIPTS, ROOT };
