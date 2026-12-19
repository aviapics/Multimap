/**
 * Test de fumée : app.js doit se charger sans erreur (ordre des déclarations, références
 * manquantes au niveau global). Une erreur à ce stade laisse l'interface vide.
 * Le DOM est simulé par des objets qui acceptent n'importe quelle propriété ou méthode.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Élément factice : toute propriété lue renvoie un autre élément factice appelable
function fakeElement() {
  const target = function () { return fakeElement(); };
  return new Proxy(target, {
    get(t, prop) {
      if (prop === Symbol.toPrimitive) return () => '';
      if (prop === 'then') return undefined; // ne pas passer pour une promesse
      if (prop === 'children' || prop === 'classList') return prop === 'children' ? [] : { add() {}, remove() {}, toggle() {}, contains: () => false };
      return fakeElement();
    },
    set() { return true; },
    apply() { return fakeElement(); }
  });
}

function loadScripts(files) {
  const listeners = {};
  const storage = new Map();
  const ctx = {
    console,
    setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {},
    requestAnimationFrame: () => 0, cancelAnimationFrame() {},
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k)
    },
    document: {
      getElementById: () => fakeElement(),
      querySelector: () => fakeElement(),
      querySelectorAll: () => [],
      createElement: () => fakeElement(),
      addEventListener: (type, fn) => { listeners[type] = fn; },
      body: fakeElement()
    },
    navigator: {},
    ResizeObserver: function () { return { observe() {} }; },
    addEventListener() {},
    DOMParser: function () { return { parseFromString: () => ({ body: { textContent: '' } }) }; }
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  // Les scripts classiques partagent la même portée globale, comme dans index.html
  const code = files.map((f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8')).join('\n;\n');
  vm.runInContext(code, ctx, { filename: 'renderer-bundle.js' });
  return { ctx, listeners };
}

test('geo.js + providers.js + app.js se chargent sans erreur (ordre de index.html)', () => {
  const { listeners } = loadScripts(['src/geo.js', 'src/fires.js', 'src/providers.js', 'src/renderer/app.js']);
  assert.equal(typeof listeners.DOMContentLoaded, 'function', 'init doit être branché sur DOMContentLoaded');
});

test('index.html charge bien les scripts dans cet ordre', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'src/renderer/index.html'), 'utf8');
  const order = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(order, ['../geo.js', '../fires.js', '../providers.js', 'app.js']);
});

test('init() s\'exécute sans erreur sur un DOM simulé', () => {
  const { listeners } = loadScripts(['src/geo.js', 'src/fires.js', 'src/providers.js', 'src/renderer/app.js']);
  assert.doesNotThrow(() => listeners.DOMContentLoaded());
});
