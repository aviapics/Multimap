/**
 * Tests of the synchronization engine and session handling of app.js, with a fake DOM and fake
 * maps. The real sites are covered by `npm run test:sites`.
 */

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { createApp, settle } = require('../test-support/app-harness');

describe('Synchronization', () => {
  test('a jump reaches every visible map: script when available, URL otherwise', async () => {
    const app = createApp();
    app.run('jumpToCoordinates(29.9792, 31.1342, 14)');
    await settle();
    assert.equal(app.maps.google.navigations.length, 1);
    assert.match(app.maps.google.navigations[0], /@29\.979200,31\.134200,14z/);
    assert.match(app.maps.yandex.navigations[0], /ll=/);
    assert.equal(app.maps.bing.scripts.length, 1);
    assert.equal(app.maps.bing.navigations.length, 0);
    assert.equal(app.maps.apple.scripts.length, 1);
  });

  test('a map whose script fails falls back to its URL', async () => {
    const app = createApp();
    app.maps.bing.scriptResult = false;
    app.run('jumpToCoordinates(29.9792, 31.1342, 14)');
    await settle();
    assert.equal(app.maps.bing.navigations.length, 1);
  });

  test('the map the user interacts with drives the others, not itself', async () => {
    const app = createApp();
    app.interact('google');
    app.reportUrl('google', app.url('google', 40.758, -73.9855, 15));
    assert.deepEqual(app.state(), { lat: 40.758, lng: -73.9855, zoom: 15, layer: 'map' });
    app.flushTimers();
    await settle();
    assert.equal(app.maps.google.navigations.length, 0);
    assert.equal(app.maps.yandex.navigations.length, 1);
  });

  test('a map the user did not touch never drives the others', () => {
    const app = createApp();
    app.interact('bing');
    app.reportUrl('google', app.url('google', 40.758, -73.9855, 15));
    assert.equal(app.state().lat, 48.8584);
  });

  test('after a jump no map drives until the user interacts again', () => {
    const app = createApp();
    app.interact('google');
    app.run('jumpToCoordinates(10, 10, 10)');
    app.advance(10000);
    app.reportUrl('google', app.url('google', 11, 11, 10));
    assert.equal(app.state().lat, 10);
  });

  test('intermediate URLs of a synced map are ignored until the expected one', () => {
    const app = createApp();
    app.run('jumpToCoordinates(29.9792, 31.1342, 14); state.lastInteractedProvider = "google"');
    app.reportUrl('google', app.url('google', 0, 0, 3));
    assert.equal(app.state().lat, 29.9792);
    app.reportUrl('google', app.url('google', 29.9792, 31.1342, 14));
    assert.equal(app.run('pendingSync.has("google")'), false);
  });

  test('unsynced panes neither follow nor drive', () => {
    const app = createApp();
    app.run('state.lockedPanes.add("google")');
    app.run('jumpToCoordinates(10, 10, 10)');
    assert.equal(app.maps.google.navigations.length, 0);
    app.interact('google');
    app.reportUrl('google', app.url('google', 20, 20, 10));
    assert.equal(app.state().lat, 10);
  });

  test('paused sync: nothing is sent nor read', () => {
    const app = createApp();
    app.run('state.isSyncActive = false');
    app.run('jumpToCoordinates(10, 10, 10)');
    assert.equal(app.maps.google.navigations.length, 0);
    app.interact('google');
    app.reportUrl('google', app.url('google', 20, 20, 10));
    assert.equal(app.state().lat, 10);
  });

  test('hidden maps are left alone', () => {
    const app = createApp();
    app.ctx.__visible = ['google'];
    app.run('jumpToCoordinates(10, 10, 10)');
    assert.equal(app.maps.yandex.navigations.length, 0);
    assert.equal(app.maps.google.navigations.length, 1);
  });

  test('a layer change always goes through the URL', () => {
    const app = createApp();
    app.run('setGlobalLayer("satellite")');
    assert.match(app.maps.bing.navigations[0], /style=h/);
    assert.match(app.maps.apple.navigations[0], /t=k/);
    assert.match(app.maps.yandex.navigations[0], /l=sat/);
    assert.match(app.maps.google.navigations[0], /!1e3/);
  });

  test('decimal zoom is rounded as soon as an integer-only map is visible', () => {
    const app = createApp({ visible: ['bing', 'osm'] });
    app.run('jumpToCoordinates(10, 10, 12.4)');
    assert.equal(app.state().zoom, 12);
    const decimal = createApp({ visible: ['bing', 'yandex'] });
    decimal.run('jumpToCoordinates(10, 10, 12.4)');
    assert.equal(decimal.state().zoom, 12.4);
  });

  test('Yandex: the reported position is corrected for the collapsed sidebar', () => {
    const app = createApp();
    app.interact('yandex');
    app.reportUrl('yandex', app.url('yandex', 10, 20, 15));
    const shift = app.run('MultiMapGeo.shiftLngByPixels(20, -210, 15)');
    assert.ok(Math.abs(app.state().lng - shift) < 1e-9);
  });
});

describe('Lost navigation orders', () => {
  test('the view is sent again when the map stayed elsewhere, three times at most', () => {
    const app = createApp();
    app.run('jumpToCoordinates(29.9792, 31.1342, 14)');
    app.retry('google');
    assert.equal(app.maps.google.navigations.length, 1, 'not before the delay');
    app.advance(4500);
    app.retry('google');
    assert.equal(app.maps.google.navigations.length, 2);
    app.advance(4500);
    app.retry('google');
    assert.equal(app.maps.google.navigations.length, 2, 'more time is left after each attempt');
    for (let i = 0; i < 10; i++) {
      app.advance(60000);
      app.retry('google');
    }
    assert.equal(app.maps.google.navigations.length, 4);
  });

  test('a late intermediate URL does not cancel the retry', () => {
    const app = createApp();
    app.run('jumpToCoordinates(29.9792, 31.1342, 14)');
    app.advance(4500);
    app.reportUrl('google', app.url('google', 48.87, 2.33, 14));
    app.retry('google');
    assert.equal(app.maps.google.navigations.length, 2);
  });

  test('a page loaded on an outdated position is redirected at once', () => {
    const app = createApp();
    app.run('jumpToCoordinates(29.9792, 31.1342, 14)');
    app.maps.google.url = app.url('google', 48.87, 2.33, 14);
    app.run("checkLoadedView(PROVIDERS[0], webviews.get('google'))");
    assert.equal(app.maps.google.navigations.length, 2);
    app.maps.google.url = app.url('google', 29.9792, 31.1342, 14);
    app.run("checkLoadedView(PROVIDERS[0], webviews.get('google'))");
    assert.equal(app.maps.google.navigations.length, 2);
  });

  test('a move sent while a layer change is loading uses the URL, not the disappearing page', () => {
    const app = createApp();
    app.run('setGlobalLayer("satellite"); jumpToCoordinates(29.9792, 31.1342, 14)');
    assert.equal(app.maps.bing.scripts.length, 0);
    assert.match(app.maps.bing.navigations[1], /cp=29\.979200~31\.134200.*style=h/);
  });

  test('nothing is sent when the map shows the expected view, or when the user took over', async () => {
    const app = createApp();
    app.run('jumpToCoordinates(29.9792, 31.1342, 14)');
    await settle();
    app.maps.google.url = app.url('google', 29.9792, 31.1342, 14);
    app.interact('yandex');
    app.advance(4500);
    app.retry('google');
    app.retry('yandex');
    assert.equal(app.maps.google.navigations.length, 1);
    assert.equal(app.maps.yandex.navigations.length, 1);
  });
});

describe('Position read from the map object (Apple)', () => {
  test('a move is followed even though the URL does not change', async () => {
    const app = createApp();
    app.interact('apple');
    app.maps.apple.scriptResult = { lat: 48.86, lng: 2.31, zoom: 15 };
    await app.poll('apple');
    assert.deepEqual(app.state(), { lat: 48.86, lng: 2.31, zoom: 15, layer: 'map' });
  });

  test('the URL is ignored once the map can be read, and used again otherwise', async () => {
    const app = createApp();
    app.interact('apple');
    app.maps.apple.scriptResult = { lat: 48.8584, lng: 2.2945, zoom: 16 };
    await app.poll('apple');
    app.reportUrl('apple', 'https://maps.apple.com/place?coordinate=10.5,20.5&z=16');
    assert.equal(app.state().lat, 48.8584);
    app.maps.apple.scriptResult = null;
    await app.poll('apple');
    app.reportUrl('apple', 'https://maps.apple.com/?ll=11.5,21.5&z=16');
    assert.equal(app.state().lat, 11.5);
  });
});

describe('Session', () => {
  const session = (value) => ({ multimap_session: JSON.stringify(value) });

  test('"map only" is on by default, and a saved choice is kept', () => {
    assert.equal(createApp().run('loadSession(); state.mapOnly'), true);
    assert.equal(createApp({ storage: session({ mapOnly: false }) }).run('loadSession(); state.mapOnly'), false);
  });

  test('position, layer and layout are restored after a save', () => {
    const app = createApp();
    app.run('Object.assign(state, { lat: 10, lng: 20, zoom: 9, layer: "satellite", currentLayout: "split-v" }); saveSession()');
    const next = createApp({ storage: Object.fromEntries(app.store) });
    next.run('loadSession()');
    assert.deepEqual(next.state(), { lat: 10, lng: 20, zoom: 9, layer: 'satellite' });
    assert.equal(next.run('state.currentLayout'), 'split-v');
  });

  test('corrupted or invalid values are ignored', () => {
    assert.equal(createApp({ storage: { multimap_session: '{oops' } }).run('loadSession(); state.lat'), 48.8584);
    const app = createApp({ storage: session({ lat: 'x', lng: 1, layer: 'bogus', currentLayout: 'bogus', activeTabId: 'bogus' }) });
    app.run('loadSession()');
    assert.deepEqual(app.state(), { lat: 48.8584, lng: 2.2945, zoom: 16, layer: 'map' });
    assert.equal(app.run('state.activeTabId'), 'google');
  });

  test('pane choices: valid lists only, swap when the map is already shown', () => {
    const grid = (v) => createApp({ storage: { multimap_grid_panes: JSON.stringify(v) } }).run('state.gridPanes.join()');
    assert.equal(grid(['osm', 'ign', 'esri', 'bing']), 'osm,ign,esri,bing');
    assert.equal(grid(['osm', 'osm', 'esri', 'bing']), 'google,bing,apple,yandex');
    assert.equal(grid(['bogus', 'osm', 'esri', 'bing']), 'google,bing,apple,yandex');
    const app = createApp();
    app.run('updatePanesVisibility = () => {}; assignPaneSlot("google", "apple")');
    assert.equal(app.run('state.gridPanes.join()'), 'apple,bing,google,yandex');
  });
});

describe('Search bar', () => {
  function type(app, value, key = 'Enter') {
    app.ctx.__event = { key, target: { value } };
    app.run('handleSearchInput(__event)');
  }

  test('coordinates are opened on Enter, with the zoom of a pasted link', () => {
    const app = createApp();
    type(app, `48°51'30"N 2°17'42"E`);
    assert.ok(Math.abs(app.state().lng - 2.295) < 1e-6);
    type(app, 'https://www.openstreetmap.org/#map=9/10.5/20.5');
    assert.deepEqual(app.state(), { lat: 10.5, lng: 20.5, zoom: 9, layer: 'map' });
  });

  test('out-of-range coordinates are refused with a message', () => {
    const app = createApp();
    type(app, '95, 10');
    assert.equal(app.state().lat, 48.8584);
    assert.match(app.toasts.join(), /out of range/);
  });

  test('anything else is sent to the geocoder', async () => {
    const app = createApp();
    const queries = [];
    app.ctx.multimap = { geocode: async (q) => { queries.push(q); return [{ lat: 43.3, lon: 5.4, display_name: 'Marseille' }]; } };
    type(app, 'Marseille');
    await settle();
    assert.deepEqual(queries, ['Marseille']);
    assert.equal(app.state().lat, 43.3);
  });

  test('geocoder failure and empty result are reported', async () => {
    const app = createApp();
    app.ctx.multimap = { geocode: async () => [] };
    type(app, 'nowhere');
    await settle();
    app.ctx.multimap = { geocode: async () => { throw new Error('offline'); } };
    type(app, 'nowhere');
    await settle();
    assert.match(app.toasts[0], /No result/);
    assert.match(app.toasts[1], /unavailable/);
  });
});

test('escapeHtml neutralizes markup', () => {
  const out = createApp().run(`escapeHtml('<img src=x onerror="a()">&')`);
  assert.ok(!/[<>"]/.test(out), out);
});

describe('Full screen', () => {
  test('only the maps are left: the hidden console cannot be toggled', () => {
    const app = createApp();
    const { run, toasts } = app;
    run(`
      __classes = {}; __logs = 0;
      document.getElementById = () => ({ classList: { toggle: (c, on) => { __classes[c] = on; } } });
      toggleLogsDrawer = () => { __logs++; };
      switchActiveTab = (id) => { __tab = id; };
    `);
    run('setFullScreenView(true)');
    assert.equal(run("__classes['is-fullscreen']"), true);
    assert.match(toasts.at(-1), /F11 or Esc/);
    run("handleShortcut('toggle-logs'); handleShortcut('tab-2')");
    assert.equal(run('__logs'), 0);
    assert.equal(run('__tab'), 'bing', 'the map can still be changed');
    run('setFullScreenView(false)');
    assert.equal(run("__classes['is-fullscreen']"), false);
    run("handleShortcut('toggle-logs')");
    assert.equal(run('__logs'), 1);
  });
});
