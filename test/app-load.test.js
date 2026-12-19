/**
 * Smoke test: app.js must load without error (order of the declarations, missing
 * references at global level). An error at this stage leaves the interface empty.
 * The DOM is simulated by objects that accept any property or method.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Dummy element: any property read returns another callable dummy element
function fakeElement() {
  const target = function () { return fakeElement(); };
  return new Proxy(target, {
    get(t, prop) {
      if (prop === Symbol.toPrimitive) return () => '';
      if (prop === 'then') return undefined; // must not look like a promise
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
  // Classic scripts share the same global scope, as in index.html
  const code = files.map((f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8')).join('\n;\n');
  vm.runInContext(code, ctx, { filename: 'renderer-bundle.js' });
  return { ctx, listeners };
}

test('geo.js + providers.js + app.js load without error (order of index.html)', () => {
  const { listeners } = loadScripts(['src/geo.js', 'src/fires.js', 'src/providers.js', 'src/renderer/app.js']);
  assert.equal(typeof listeners.DOMContentLoaded, 'function', 'init must be attached to DOMContentLoaded');
});

test('index.html loads the scripts in this order', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'src/renderer/index.html'), 'utf8');
  const order = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(order, ['../geo.js', '../fires.js', '../providers.js', 'app.js']);
});

test('init() runs without error on a simulated DOM', () => {
  const { listeners } = loadScripts(['src/geo.js', 'src/fires.js', 'src/providers.js', 'src/renderer/app.js']);
  assert.doesNotThrow(() => listeners.DOMContentLoaded());
});
