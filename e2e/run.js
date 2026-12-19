/**
 * End-to-end checks on the real map sites: npm run test:sites
 *
 * Runs the actual application with a hidden window and a throwaway profile, then checks for each
 * map, in Plan and Satellite, in the 2x2 grid and in full-size panes:
 *  - clean     : in "map only" mode, nothing of the site's interface is left visible
 *  - notice    : the copyright notice is still visible
 *  - aligned   : the point displayed at the center of the pane and the zoom are the requested ones
 *  - followed  : when a map is dragged, the app and the other maps follow
 * and the main controls of the interface (search, bookmarks, layouts, toggles).
 *
 * Needs the network and depends on third-party sites, hence not part of `npm test`.
 * Options: --only=apple,yandex (map ids, or app for the interface checks).
 *  Screenshots and report: e2e/output/
 */
const { webContents } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { start, host, guest, sleep, until, getWindow } = require('./harness');

const OUTPUT = path.join(__dirname, 'output');
fs.rmSync(OUTPUT, { recursive: true, force: true });
fs.mkdirSync(OUTPUT, { recursive: true });

const onlyArg = process.argv.find((a) => a.startsWith('--only='));
const only = onlyArg ? onlyArg.slice('--only='.length).split(',') : null;

const GRIDS = [['google', 'bing', 'apple', 'yandex'], ['osm', 'ign', 'esri', 'sentinel2']];
const ALL = GRIDS.flat();
const DRAGGED = ['google', 'bing', 'apple', 'yandex', 'osm', 'esri'];
const MAX_OFFSET_PX = 4;
const MAX_ZOOM_DIFF = 0.1;
const DRAG_PX = 120;

const selected = (ids) => ids.filter((id) => !only || only.includes(id));

/* ---------- Measures ---------- */

// View displayed at the center of the pane, read from the map object when the site exposes one
const READERS = {
  apple: `(() => {
    const m = mapkit.maps[0];
    const c = m.convertPointOnPageToCoordinate(new DOMPoint(innerWidth / 2, innerHeight / 2));
    return { lat: c.latitude, lng: c.longitude, zoom: Math.log2(360 * innerWidth / (256 * m.region.span.longitudeDelta)) };
  })()`,
  bing: `(() => {
    const m = window.__mmMap, r = m.getContainer().getBoundingClientRect();
    const c = m.unproject([innerWidth / 2 - r.left, innerHeight / 2 - r.top]);
    return { lat: c.lat, lng: c.lng, zoom: m.getZoom() + 1 };
  })()`,
  leaflet: `(() => {
    const m = window.__mmMap, r = m.getContainer().getBoundingClientRect();
    const c = m.containerPointToLatLng([innerWidth / 2 - r.left, innerHeight / 2 - r.top]);
    return { lat: c.lat, lng: c.lng, zoom: m.getZoom() };
  })()`
};

// Google, Yandex and OpenStreetMap expose no map object: position taken from their URL
async function displayedView(id) {
  const reader = READERS[id] || (['ign', 'esri', 'sentinel2'].includes(id) ? READERS.leaflet : null);
  if (reader) return (await guest(id)).executeJavaScript(reader).catch(() => null);
  return host(`(() => {
    const p = PROVIDERS.find((x) => x.id === '${id}');
    const v = p.parseUrl(webviews.get('${id}').getURL(), { altitudeK: currentAltitudeK(PROVIDERS.find((x) => x.id === '${id}')) });
    return v && correctReportedView(p, v);
  })()`);
}

// Distance in screen pixels between a displayed view and the requested one
function compare(view, expected) {
  if (!view) return { ok: false, text: 'view not readable' };
  const world = 256 * 2 ** expected.zoom;
  const y = (lat) => Math.asinh(Math.tan(lat * Math.PI / 180)) / (2 * Math.PI) * world;
  const dx = (view.lng - expected.lng) / 360 * world;
  const dy = y(expected.lat) - y(view.lat);
  const dz = view.zoom - expected.zoom;
  return {
    ok: Math.hypot(dx, dy) <= MAX_OFFSET_PX && Math.abs(dz) <= MAX_ZOOM_DIFF,
    text: `offset ${dx.toFixed(1)}, ${dy.toFixed(1)} px, zoom ${dz >= 0 ? '+' : ''}${dz.toFixed(2)}`
  };
}

// Visible controls (links, buttons, fields, dialogs) outside of the copyright notices, and whether
// a notice is visible. Deliberately independent of the mapOnly selectors of providers.js.
const INSPECT = `(() => {
  const NOTICE = /©|copyright|terms|privacy|conditions|confidentialité|mentions légales|images|leaflet|contribut|ign|esri|eox|s2maps|monde|world|commentaires|feedback|faire un don|donat/i;
  const shown = (e) => {
    if (!e.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
    const r = e.getBoundingClientRect();
    return r.width > 3 && r.height > 3 && r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight;
  };
  const controls = [...document.querySelectorAll('a, button, input, select, textarea, [role=button], [role=dialog], [role=search], nav, aside, header')]
    .filter(shown)
    .filter((e) => !NOTICE.test(e.textContent + ' ' + (e.href || '')) && !/logo/i.test(e.className))
    .map((e) => e.cloneNode(false).outerHTML.slice(0, 110));
  const notice = [...document.querySelectorAll('body *')]
    .some((e) => shown(e) && /©|terms|mentions légales|conditions|legal|copernicus|esri|ign/i.test(
      [...e.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.data).join(' ')));
  return { controls, notice };
})()`;

/* ---------- Report ---------- */

const results = [];
function record(scenario, id, check, ok, detail = '') {
  results.push({ scenario, id, check, ok, detail });
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${scenario.padEnd(16)} ${id.padEnd(10)} ${check.padEnd(9)} ${detail}`);
}

async function screenshot(name, id) {
  const image = await Promise.race([(await guest(id)).capturePage(), sleep(5000)]);
  if (image && !image.isEmpty()) fs.writeFileSync(path.join(OUTPUT, `${name}-${id}.png`), image.toPNG());
}

/* ---------- Scenarios ---------- */

const expectedView = () => host('({ lat: state.lat, lng: state.lng, zoom: state.zoom })');

async function checkAligned(scenario, id, timeoutMs = 15000) {
  let last = null;
  await until(async () => {
    last = compare(await displayedView(id).catch(() => null), await expectedView());
    return last.ok;
  }, timeoutMs);
  record(scenario, id, 'aligned', last.ok, last.text);
  if (!last.ok) {
    // What the app knows about this map, to understand the failure
    const context = await host(`JSON.stringify({
      state: { lat: state.lat, lng: state.lng, zoom: state.zoom, layer: state.layer, leader: state.lastInteractedProvider },
      url: webviews.get('${id}').getURL(), pending: pendingSync.get('${id}'), offset: reportedOffset.get('${id}'),
      log: state.logs.filter((l) => ['${id}', 'sync'].includes(l.source)).slice(-12).map((l) => l.time + ' ' + l.source + ' ' + l.action + ' ' + htmlToText(l.message))
    }, null, 2)`);
    results[results.length - 1].context = JSON.parse(context);
    console.log(context);
  }
}

async function checkPane(scenario, id) {
  await checkAligned(scenario, id);
  const contents = await guest(id);
  let seen = { controls: ['page not readable'], notice: false };
  await until(async () => {
    seen = await contents.executeJavaScript(INSPECT).catch(() => seen);
    return seen.controls.length === 0 && seen.notice;
  }, 8000);
  record(scenario, id, 'clean', seen.controls.length === 0, seen.controls.slice(0, 3).join(' | '));
  record(scenario, id, 'notice', seen.notice);
  await screenshot(scenario, id);
}

async function drag(id) {
  const contents = await guest(id);
  const { w, h } = await contents.executeJavaScript('({ w: innerWidth, h: innerHeight })');
  const x = Math.round(w * 0.6);
  const y = Math.round(h * 0.4);
  const send = (type, px, extra = {}) => contents.sendInputEvent({ type, x: px, y, button: 'left', clickCount: 1, ...extra });
  send('mouseMove', x);
  await sleep(200);
  send('mouseDown', x);
  await sleep(80);
  // Slow enough for a hidden page, which merges most mouse moves and renders few frames
  for (let i = 1; i <= 12; i++) {
    send('mouseMove', x - Math.round(i * DRAG_PX / 12), { modifiers: ['leftButtonDown'] });
    await sleep(120);
  }
  await sleep(400); // no inertia
  send('mouseUp', x - DRAG_PX);
}

async function checkFollowed(scenario, id, followers) {
  // Simulated input is sometimes lost while a page settles: three attempts are allowed
  let moved = false;
  for (let attempt = 0; attempt < 3 && !moved; attempt++) {
    const before = await expectedView();
    await drag(id);
    moved = Boolean(await until(async () => {
      const now = await expectedView();
      return Math.abs(now.lng - before.lng) / 360 * 256 * 2 ** before.zoom > DRAG_PX / 3;
    }, 5000));
  }
  record(scenario, id, 'followed', moved, moved ? '' : 'the app did not see the map move');
  if (!moved) return;
  await sleep(1500);
  for (const other of [id, ...followers]) await checkAligned(`${scenario}>${id}`, other, 12000);

  // Reloading the map just moved must not change the view
  const before = await expectedView();
  await host(`document.querySelector('#pane-${id} .btn-pane-reload').click()`);
  await sleep(7000);
  const after = await expectedView();
  const kept = compare(after, before);
  record('reload', id, 'kept', kept.ok, kept.text);
  await checkAligned('reload', id, 12000);
}

async function showGrid(ids) {
  await host(`state.gridPanes = ${JSON.stringify(ids)}; setLayout('grid-4')`);
}

// Types in the search bar with real keyboard events
async function search(text) {
  await host("elements.globalSearchInput.value = ''; elements.globalSearchInput.focus()");
  const contents = getWindow().webContents;
  await contents.insertText(text);
  await sleep(300);
  for (const type of ['keyDown', 'keyUp']) contents.sendInputEvent({ type, keyCode: 'Enter' });
  await sleep(500);
}

async function checkApp() {
  const near = (v, lat, lng) => Math.abs(v.lat - lat) < 1e-4 && Math.abs(v.lng - lng) < 1e-4;
  const formats = { decimal: '29.9792, 31.1342', dms: '29°58\'45.1"N 31°08\'03.1"E', url: 'https://www.openstreetmap.org/#map=14/29.9792/31.1342' };
  for (const [name, text] of Object.entries(formats)) {
    await host('jumpToCoordinates(0, 0, 5)');
    await search(text);
    const v = await expectedView();
    record('app', 'search', name, near(v, 29.9792, 31.1342), `${v.lat}, ${v.lng}`);
  }
  await search('Mont Saint-Michel');
  const found = await until(async () => {
    const v = await expectedView();
    return Math.abs(v.lat - 48.636) < 0.05 && Math.abs(v.lng + 1.511) < 0.05;
  }, 10000);
  record('app', 'search', 'place', Boolean(found));

  for (const [layout, count] of [['single', 1], ['split-v', 2], ['split-h', 2], ['grid-4', 4]]) {
    await host(`document.querySelector('.layout-btn[data-layout="${layout}"]').click()`);
    const shown = await host("document.querySelectorAll('.map-pane:not(.hidden-pane)').length");
    record('app', 'layout', layout, shown === count, `${shown} pane(s)`);
  }
  for (const [button, key] of [['btnToggleCrosshair', 'crosshairVisible'], ['btnToggleMirror', 'mirrorCursor'], ['btnToggleSync', 'isSyncActive']]) {
    const [before, after, back] = await host(`(() => { const r = [state.${key}]; for (let i = 0; i < 2; i++) { elements.${button}.click(); r.push(state.${key}); } return r; })()`);
    record('app', 'toggle', key, before !== after && before === back);
  }
  await host("elements.btnBookmarksMenu.click(); document.querySelector('#bookmarksList > *').click()");
  record('app', 'bookmark', 'open', near(await expectedView(), 48.8584, 2.2945));
}

// Every control stays inside the window, down to its minimum width
async function checkHeader() {
  const [width, height] = getWindow().getContentSize();
  for (const w of [1008, 1280, 1440, 1920]) {
    getWindow().setContentSize(w, 800);
    await sleep(700);
    const out = await host(`[...document.querySelectorAll('.app-header button, .app-header .coords-pill, .layout-btn')]
      .filter((e) => { const r = e.getBoundingClientRect(); return r.right > innerWidth + 0.5 || r.left < 0 || r.height > 46; })
      .map((e) => e.id || e.dataset.layout || e.className)`);
    const overlap = await host(`(() => {
      const right = (s) => document.querySelector(s).getBoundingClientRect().right;
      const left = (s) => document.querySelector(s).getBoundingClientRect().left;
      return right('.search-container') > left('.coords-pill') + 0.5 || right('.coords-pill') > left('.header-right') + 0.5;
    })()`);
    record('app', 'header', `${w}px`, out.length === 0 && !overlap, out.join(', ') + (overlap ? ' overlap' : ''));
  }
  getWindow().setContentSize(width, height);
  await sleep(700);
}

// Fires are drawn on the four maps, and only where the app knows the position
// The event of the main process, without really going full screen: the test window must stay hidden
async function checkFullScreen() {
  const look = () => host(`(() => {
    const shown = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight; };
    const panes = [...document.querySelectorAll('.map-pane')].filter(shown);
    const area = panes.map((p) => p.querySelector('webview').getBoundingClientRect()).reduce((n, r) => n + r.width * r.height, 0);
    return {
      names: panes.map((p) => [...p.querySelectorAll('.pane-name')].filter(shown).map((e) => e.textContent).join()),
      expected: panes.map((p) => PROVIDERS.filter((x) => x.id === p.dataset.providerId).map((x) => x.icon + ' ' + x.name).join()),
      bars: [...document.querySelectorAll('.app-header, .sub-bar, .pane-toolbar, .logs-drawer')].filter(shown).map((e) => e.className),
      covered: area / (innerWidth * innerHeight)
    };
  })()`);
  const toggle = (value) => getWindow().webContents.send('fullscreen-changed', value);
  await host("setLayout('grid-4'); toggleLogsDrawer()");
  const view = await expectedView();
  for (const [layout, count] of [['grid-4', 4], ['split-v', 2], ['split-h', 2], ['single', 1]]) {
    await host(`setLayout('${layout}')`);
    toggle(true);
    await sleep(1500);
    const seen = await look();
    record('fullscreen', layout, 'names', seen.names.length === count && seen.names.every((n, i) => n && n === seen.expected[i]), seen.names.join(' | '));
    record('fullscreen', layout, 'maps only', seen.bars.length === 0 && seen.covered > 0.98, `${seen.bars.join(', ')} ${(seen.covered * 100).toFixed(1)}% of the window`);
    if (layout === 'grid-4') {
      fs.writeFileSync(path.join(OUTPUT, 'fullscreen.png'), (await getWindow().webContents.capturePage()).toPNG());
      for (const id of await host('state.gridPanes')) {
        await checkAligned('fullscreen', id, 12000);
        const label = await host(`(() => {
          const r = document.querySelector('#pane-${id} .pane-name').getBoundingClientRect();
          const w = document.querySelector('#pane-${id} webview').getBoundingClientRect();
          return { left: r.left - w.left, top: r.top - w.top, right: r.right - w.left, bottom: r.bottom - w.top };
        })()`);
        const covered = await (await guest(id)).executeJavaScript(`[...document.querySelectorAll('a, button, span, div')]
          .filter((e) => e.children.length === 0 && /©|terms|privacy|legal|conditions|confidentialit|mentions l/i.test(e.textContent)
            && e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }))
          .filter((e) => { const r = e.getBoundingClientRect();
            // Apple moves its links up and down with its panel: only the horizontal position is stable
            return r.width && r.left < ${label.right} && r.right > ${label.left}
              && (${id === 'apple'} || (r.top < ${label.bottom} && r.bottom > ${label.top})); })
          .map((e) => e.textContent.trim().slice(0, 30))`);
        record('fullscreen', id, 'notice not covered', covered.length === 0, covered.join(' | '));
      }
    }
    toggle(false);
    await sleep(500);
    const back = await look();
    record('fullscreen', layout, 'left', back.bars.length > 0 && back.names.every((n) => !n));
  }
  await host("setLayout('grid-4'); toggleLogsDrawer()");
  for (const id of await host('state.gridPanes')) await checkAligned('fullscreen>left', id, 12000);
  record('fullscreen', 'app', 'view kept', compare(await expectedView(), view).ok);
}

// F1 pressed for real: in the interface, inside a map, then in the help window itself
async function checkHelp() {
  const helpPage = () => webContents.getAllWebContents().find((c) => c.getURL().endsWith('/help/index.html'));
  const press = (contents, keyCode) => {
    contents.sendInputEvent({ type: 'keyDown', keyCode });
    contents.sendInputEvent({ type: 'keyUp', keyCode });
  };
  for (const [from, contents] of [['interface', getWindow().webContents], ['map', await guest('google')]]) {
    for (const closing of ['F1', 'Escape']) {
      press(contents, 'F1');
      const opened = await until(() => Boolean(helpPage()) && !helpPage().isLoading(), 5000);
      record('help', from, 'F1 opens', Boolean(opened));
      if (!opened) continue;
      const help = helpPage();
      const page = await help.executeJavaScript(`({ title: document.title, sections: document.querySelectorAll('section').length,
        styled: getComputedStyle(document.body).display === 'flex', icon: document.images[0].naturalWidth > 0,
        overflow: document.documentElement.scrollWidth - innerWidth })`);
      record('help', from, 'page', page.title === 'MultiMap help' && page.sections > 0 && page.styled && page.icon && page.overflow <= 0, JSON.stringify(page));
      if (from === 'interface') fs.writeFileSync(path.join(OUTPUT, `help-${closing}.png`), (await help.capturePage()).toPNG());
      press(help, closing);
      record('help', from, `${closing} closes`, Boolean(await until(() => !helpPage(), 5000)));
    }
  }
}

async function checkFires() {
  const drawn = () => host(`state.gridPanes.map((id) => {
    const overlay = document.querySelector('#pane-' + id + ' .fires-overlay');
    if (overlay.classList.contains('hidden')) return 'hidden';
    const c = overlay.querySelector('canvas');
    const copy = document.createElement('canvas');
    copy.width = c.width; copy.height = c.height;
    try {
      copy.getContext('2d').drawImage(c, 0, 0);
      return copy.getContext('2d').getImageData(0, 0, c.width, c.height).data.some((v) => v > 0) ? 'fires' : 'empty';
    } catch (e) { return 'fires'; } // tainted canvas: remote tiles were drawn
  })`);
  await host("jumpToCoordinates(0, 20, 4)"); // central Africa burns all year round
  for (const period of ['24hrs', '7days']) {
    await host(`setFires('${period}')`);
    const ok = await until(async () => (await drawn()).every((x) => x === 'fires'), 30000);
    record('app', 'fires', period, Boolean(ok), (await drawn()).join(', '));
  }
  const locked = await host('state.gridPanes[1]');
  await host(`togglePaneLock('${locked}')`);
  record('app', 'fires', 'unsynced', Boolean(await until(async () => (await drawn())[1] === 'hidden', 5000)), `hidden on ${locked}`);
  await host(`togglePaneLock('${locked}')`);
  await host("setFires('off')");
  record('app', 'fires', 'off', Boolean(await until(async () => (await drawn()).every((x) => x === 'hidden'), 5000)));
}

// The sites' interfaces must come back when the mode is turned off
async function checkMapOnlyOff() {
  await host('elements.btnToggleMapOnly.click()');
  await sleep(4000);
  for (const id of selected(GRIDS[0])) {
    const seen = await (await guest(id)).executeJavaScript(INSPECT);
    record('map-only-off', id, 'restored', seen.controls.length > 0, `${seen.controls.length} controls`);
    await checkAligned('map-only-off', id);
  }
  await host('elements.btnToggleMapOnly.click()');
}

// Street View must stay open: it is not a map position to correct
async function checkStreetView() {
  await host("if (state.mapOnly) elements.btnToggleMapOnly.click(); jumpToCoordinates(48.8578, 2.2952, 17)");
  await sleep(5000);
  const contents = await guest('google');
  const before = await expectedView();
  await contents.loadURL('https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=48.857832,2.295226').catch(() => {});
  const isOpen = () => /@[-\d.]+,[-\d.]+,[\d.]+a,[\d.]+y/.test(contents.getURL()) && !contents.getURL().includes('!1e3');
  const opened = Boolean(await until(isOpen, 15000));
  await sleep(10000);
  record('street', 'google', 'open', opened && isOpen(), contents.getURL().slice(0, 110));
  record('street', 'google', 'ignored', compare(await expectedView(), before).ok);
  await host('elements.btnToggleMapOnly.click()');
}

async function run() {
  record('startup', 'app', 'mapOnly', await host('state.mapOnly'), 'on by default');
  await sleep(12000);
  if (!only || only.includes('app')) {
    await checkApp();
    await checkHeader();
    await showGrid(GRIDS[0]);
    await checkFires();
    await checkFullScreen();
    await checkHelp();
  }
  await showGrid(GRIDS[0]);
  await host("jumpToCoordinates(48.8584, 2.2945, 16)");
  await sleep(5000);
  if (selected(GRIDS[0]).length > 0) await checkMapOnlyOff();
  if (selected(['google']).length > 0) await checkStreetView();

  for (const layer of ['map', 'satellite']) {
    const name = layer === 'map' ? 'plan' : 'satellite';
    await host(`setGlobalLayer('${layer}')`);
    for (const grid of GRIDS) {
      if (selected(grid).length === 0) continue;
      await showGrid(grid);
      await host("jumpToCoordinates(48.8700, 2.3300, 15)");
      await sleep(6000);
      for (const id of selected(grid)) await checkPane(`grid-${name}`, id);
      if (layer === 'map') {
        for (const id of selected(grid).filter((x) => DRAGGED.includes(x))) {
          await checkFollowed('drag', id, selected(grid).filter((x) => x !== id));
        }
      }
    }
    for (const id of selected(ALL)) {
      await host(`state.activeTabId = '${id}'; setLayout('single'); jumpToCoordinates(29.9792, 31.1342, 14)`);
      await sleep(2500);
      await checkPane(`single-${name}`, id);
    }
  }
}

start(async () => {
  let crashed = null;
  try {
    await run();
  } catch (e) {
    crashed = e;
    console.log('FAIL run aborted:', e);
  }
  // Not a failure, but orders that had to be sent again tell that a site is getting harder to drive
  const retries = await host("state.logs.filter((l) => l.action === 'SYNC_RETRY').map((l) => l.source + ': ' + htmlToText(l.message))").catch(() => []);
  console.log(`Orders sent again: ${retries.length}${retries.length ? ` (${retries.join(' | ')})` : ''}`);
  const failed = results.filter((r) => !r.ok);
  fs.writeFileSync(path.join(OUTPUT, 'report.json'), JSON.stringify(results, null, 2));
  console.log(`\n${results.length - failed.length}/${results.length} checks passed. Screenshots: ${OUTPUT}`);
  return failed.length > 0 || crashed ? 1 : 0;
});
