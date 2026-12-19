/**
 * Tests of the main process (main.js) with a fake Electron: webview hardening, permissions,
 * shortcuts and geocoding.
 */

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const vm = require('node:vm');

const SRC = path.join(__dirname, '..', 'src');

class FakeWindow {
  constructor(options) {
    this.options = options;
    this.events = {};
    this.webContents = { setWindowOpenHandler() {}, on() {}, send() {} };
    FakeWindow.opened.push(this);
  }
  on(name, fn) { this.events[name] = fn; }
  loadFile(file) { this.file = file; }
  close() { this.events.closed(); this.closed = true; }
}

function loadMain() {
  FakeWindow.opened = [];
  const appEvents = {};
  const handlers = {};
  const opened = [];
  const requests = [];
  const copied = [];
  const response = { ok: true, status: 200, json: async () => [] };
  const electron = {
    app: { setName() {}, requestSingleInstanceLock: () => true, quit() {}, on: (name, fn) => { appEvents[name] = fn; }, disableHardwareAcceleration() {}, commandLine: { appendSwitch() {} }, whenReady: () => new Promise(() => {}) },
    BrowserWindow: FakeWindow, Menu: {}, session: {},
    ipcMain: { handle: (name, fn) => { handlers[name] = fn; } },
    shell: { openExternal: (url) => opened.push(url) },
    clipboard: { writeText: (text) => copied.push(text) },
    net: { fetch: async (url, options) => { requests.push({ url, options }); return response; } }
  };
  const ctx = vm.createContext({
    require: (name) => (name === 'electron' ? electron : require(name)),
    process: { argv: [], platform: 'win32', versions: { chrome: '140.0.0.0' }, on() {} },
    console, __dirname: SRC, URL, Buffer, setTimeout: (fn) => setImmediate(fn), clearTimeout
  });
  vm.runInContext(fs.readFileSync(path.join(SRC, 'main.js'), 'utf8'), ctx);
  return { ctx, appEvents, handlers, opened, requests, copied, response, run: (code) => vm.runInContext(code, ctx) };
}

describe('Webview hardening', () => {
  const { ctx } = loadMain();

  test('only https pages and the local base map page are allowed', () => {
    const tiles = pathToFileURL(path.join(SRC, 'tiles', 'index.html')).href;
    assert.equal(ctx.isAllowedWebviewSrc('https://www.google.com/maps'), true);
    assert.equal(ctx.isAllowedWebviewSrc(`${tiles}?source=ign#map=16/48/2`), true);
    for (const src of ['http://example.com', 'javascript:alert(1)', 'data:text/html,x', 'not a url', '',
      pathToFileURL(path.join(SRC, 'main.js')).href, pathToFileURL(path.join(SRC, 'tiles', '..', 'renderer', 'index.html')).href]) {
      assert.equal(ctx.isAllowedWebviewSrc(src), false, src);
    }
  });

  test('every map permission except fullscreen is denied, geolocation included', () => {
    let onRequest; let onCheck;
    ctx.configureSession({
      setUserAgent() {}, setPermissionRequestHandler: (fn) => { onRequest = fn; }, setPermissionCheckHandler: (fn) => { onCheck = fn; },
      clearStorageData: async () => {}, cookies: { set: async () => {} },
      webRequest: new Proxy({}, { get: () => () => {} })
    });
    const granted = (permission) => { let result; onRequest(null, permission, (ok) => { result = ok; }); return result; };
    assert.equal(granted('fullscreen'), true);
    for (const p of ['geolocation', 'media', 'notifications', 'clipboard-read']) assert.equal(granted(p), false, p);
    assert.equal(onCheck(null, 'geolocation'), false);
  });

  test('the user agent does not reveal Electron', () => {
    assert.match(ctx.buildUserAgent(), /Chrome\/140\.0\.0\.0/);
    assert.doesNotMatch(ctx.buildUserAgent(), /Electron/);
  });
});

describe('Shortcuts', () => {
  const { ctx } = loadMain();
  const press = (key, modifiers = {}) => ctx.matchShortcut({ type: 'keyDown', key, ...modifiers });

  test('known shortcuts', () => {
    assert.equal(press('k', { control: true }), 'focus-search');
    assert.equal(press('L', { control: true }), 'toggle-logs');
    assert.equal(press('8', { control: true }), 'tab-8');
    assert.equal(press('F11'), 'toggle-fullscreen');
    assert.equal(press('F12'), 'toggle-devtools');
    assert.equal(press('F11', { isAutoRepeat: true }), null, 'key held down');
  });

  test('plain typing and other combinations are left to the maps', () => {
    assert.equal(press('k'), null);
    assert.equal(press('k', { control: true, shift: true }), null);
    assert.equal(press('Escape'), null);
    assert.equal(ctx.matchShortcut({ type: 'keyUp', key: 'F11' }), null);
  });
});

describe('Full screen', () => {
  test('F11 switches on and off, Esc only leaves', () => {
    const { ctx, run } = loadMain();
    const sent = [];
    let full = false;
    ctx.__window = {
      isFullScreen: () => full, setFullScreen: (value) => { full = value; },
      webContents: { send: (channel, value) => sent.push([channel, value]) }
    };
    run('mainWindow = __window');
    const press = (key) => {
      const name = ctx.matchShortcut({ type: 'keyDown', key });
      if (name) ctx.handleShortcut(name, null);
    };
    press('Escape');
    assert.deepEqual(sent, []);
    press('F11');
    assert.equal(full, true);
    press('F11');
    assert.equal(full, false);
    press('F11');
    press('Escape');
    assert.equal(full, false);
    assert.deepEqual(sent, [true, false, true, false].map((value) => ['fullscreen-changed', value]));
  });
});

describe('Help (F1)', () => {
  // Presses a key in a page, as Electron reports it
  function keyboard(appEvents, contents) {
    let listener;
    contents.on = (name, fn) => { if (name === 'before-input-event') listener = fn; };
    contents.getType = () => 'window';
    appEvents['web-contents-created'](null, contents);
    return (key, more = {}) => {
      let prevented = false;
      listener({ preventDefault: () => { prevented = true; } }, { type: 'keyDown', key, ...more });
      return prevented;
    };
  }

  test('F1 opens the help and closes it, from the maps or from the help itself', () => {
    const { appEvents, run, ctx } = loadMain();
    const sent = [];
    ctx.__window = { isFullScreen: () => true, setFullScreen: () => sent.push('fullscreen'), webContents: { send: (...args) => sent.push(args) } };
    run('mainWindow = __window');
    const map = keyboard(appEvents, {});

    assert.equal(map('F1'), true);
    assert.equal(FakeWindow.opened.length, 1);
    const help = FakeWindow.opened[0];
    assert.ok(fs.existsSync(help.file), help.file);
    assert.equal(help.options.parent, ctx.__window);
    const inHelp = keyboard(appEvents, help.webContents);

    // Key still held down when the window opens, and shortcuts of the maps
    assert.equal(inHelp('F1', { isAutoRepeat: true }), false);
    assert.equal(inHelp('F11'), false);
    assert.equal(inHelp('k', { control: true }), false);
    assert.equal(help.closed, undefined);

    // Esc closes the help, not the full screen behind it
    assert.equal(inHelp('Escape'), true);
    assert.equal(help.closed, true);
    assert.deepEqual(sent, []);

    map('F1');
    assert.equal(FakeWindow.opened.length, 2);
    map('F1');
    assert.equal(FakeWindow.opened[1].closed, true);
  });
});

describe('IPC', () => {
  test('only https links are opened externally', () => {
    const { handlers, opened } = loadMain();
    assert.equal(handlers['open-external'](null, 'https://example.com'), true);
    assert.equal(handlers['open-external'](null, 'file:///C:/Windows/system32/calc.exe'), false);
    assert.deepEqual(opened, ['https://example.com']);
  });

  test('geocoding: encoded query, bounded limit, identified app, cleaned results', async () => {
    const { handlers, requests, response } = loadMain();
    response.json = async () => [{ display_name: 'A', lat: '1.5', lon: '2.5', extra: 'x' }, { display_name: 'B', lat: 'nope', lon: '1' }];
    const out = await handlers.geocode(null, '  rue & café ', 99);
    assert.deepEqual(JSON.parse(JSON.stringify(out)), [{ display_name: 'A', lat: 1.5, lon: 2.5 }]);
    assert.match(requests[0].url, /limit=10&q=rue%20%26%20caf%C3%A9$/);
    assert.match(requests[0].options.headers['User-Agent'], /MultiMap/);
    assert.doesNotMatch(requests[0].options.headers['User-Agent'], /@/);
  });

  test('geocoding: too short queries are not sent, and an error does not block the queue', async () => {
    const { handlers, requests, response } = loadMain();
    assert.equal((await handlers.geocode(null, 'a', 5)).length, 0);
    assert.equal(requests.length, 0);
    response.ok = false;
    await assert.rejects(handlers.geocode(null, 'Paris', 1), /Nominatim/);
    response.ok = true;
    await handlers.geocode(null, 'Paris', 1);
    assert.equal(requests.length, 2);
  });
});
