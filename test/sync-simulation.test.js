/**
 * Synchronization is the core of the app: the real engine is tested here against simulated maps
 * (test-support/sync-simulator.js) with slow pages, intermediate URLs, lost orders and random user
 * gestures. Random runs are reproducible: the failing seed is in the message.
 */

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { createSimulation, createRandom } = require('../test-support/sync-simulator');

const ALL = ['google', 'bing', 'apple', 'yandex', 'osm', 'ign', 'esri', 'sentinel2'];
const SETTLE_MS = 15000; // longest load + retry delay
const RUNS = Number(process.env.SYNC_RUNS) || 150;
const ONLY_SEED = Number(process.env.SYNC_SEED) || null; // replays one random session, with the log of the app

// Known limitation: next to a map limited to integer zooms, Google and Yandex keep the decimal zoom the
// user has just chosen in them, because correcting it would reload the map under the mouse.
function keepsOwnZoom(sim, id) {
  return ['google', 'yandex'].includes(id)
    && sim.run('state.lastInteractedProvider') === id
    && sim.run(`PROVIDERS.some((p) => isPaneVisible(p.id) && !supportsFractionalZoom(p))`);
}

function assertAligned(sim, label, maxPx = 1.5) {
  for (const [id, e] of Object.entries(sim.errors())) {
    const where = `${label}: ${id} ${JSON.stringify(e)} shown=${JSON.stringify(sim.maps[id].shown)} state=${JSON.stringify(sim.state())}`;
    assert.ok(e.px <= maxPx, `position, ${where}`);
    assert.ok(e.zoom <= (keepsOwnZoom(sim, id) ? 0.51 : 0.11), `zoom, ${where}`);
    assert.ok(e.layer, `layer, ${where}`);
  }
}

// Once settled, nothing may move nor be sent any more: no loop, no drift
async function assertStable(sim, label) {
  const before = { state: sim.state(), orders: sim.orders() };
  await sim.advance(20000);
  assert.deepEqual({ state: sim.state(), orders: sim.orders() }, before, `${label}: still active after settling`);
}

const PLACES = [
  ['Paris', 48.8584, 2.2945, 16], ['Giza', 29.9792, 31.1342, 15], ['Sydney', -33.8568, 151.2153, 13],
  ['New York', 40.758, -73.9855, 18], ['Tromso', 69.6492, 18.9553, 12], ['Ushuaia', -54.8019, -68.303, 11],
  ['Equator and Greenwich', 0, 0, 10], ['Fiji, near 180°', -16.8, 179.99, 12], ['Taveuni, past 180°', -16.8, -179.99, 12],
  ['World view', 20, 10, 3], ['Closest zoom', 48.8584, 2.2945, 19]
];

describe('Every map to every other', () => {
  for (const layer of ['map', 'satellite']) {
    for (const source of ALL) {
      test(`${source} dragged and zoomed, ${layer}: the seven others follow`, async () => {
        const sim = createSimulation({ visible: ALL, layer, seed: 7 });
        await sim.advance(5000);
        for (const gesture of [{ dx: 180, dy: -90 }, { dx: -250, dy: 120 }, { dz: -2 }, { dz: 1 }]) {
          const before = sim.state();
          await sim.gesture(source, gesture);
          await sim.advance(SETTLE_MS);
          assert.notDeepEqual(sim.state(), before, `${source} ${JSON.stringify(gesture)} was not seen`);
          assertAligned(sim, `${source} ${JSON.stringify(gesture)}`);
        }
        await assertStable(sim, source);
      });
    }
  }
});

describe('Jumps (search, bookmarks)', () => {
  for (const layer of ['map', 'satellite']) {
    test(`every map reaches each place, ${layer}`, async () => {
      const sim = createSimulation({ visible: ALL, layer });
      await sim.advance(5000);
      for (const [name, lat, lng, zoom] of PLACES) {
        sim.run(`jumpToCoordinates(${lat}, ${lng}, ${zoom})`);
        await sim.advance(SETTLE_MS);
        assert.equal(sim.state().zoom, zoom);
        assertAligned(sim, name);
      }
      await assertStable(sim, 'jumps');
    });
  }

  test('rapid succession: every map ends on the last one', async () => {
    const sim = createSimulation({ visible: ALL });
    await sim.advance(5000);
    for (const [, lat, lng, zoom] of PLACES) {
      sim.run(`jumpToCoordinates(${lat}, ${lng}, ${zoom})`);
      await sim.advance(120);
    }
    await sim.advance(SETTLE_MS);
    assertAligned(sim, 'last jump');
  });
});

describe('Layer changes', () => {
  test('layer change and move at the same time', async () => {
    for (let seed = 1; seed <= 30; seed++) {
      const sim = createSimulation({ visible: ALL, seed });
      await sim.advance(5000);
      sim.run('setGlobalLayer("satellite"); jumpToCoordinates(29.9792, 31.1342, 14)');
      await sim.advance(SETTLE_MS);
      assertAligned(sim, `seed ${seed}`);
      sim.run('jumpToCoordinates(48.87, 2.33, 15); setGlobalLayer("map")');
      await sim.advance(SETTLE_MS);
      assertAligned(sim, `seed ${seed}, back to map`);
    }
  });
});

describe('Degraded conditions', () => {
  test('lost orders: every map still gets there', async () => {
    // One retry per order: losing the same order twice is out of reach, hence the moderate rate
    for (let seed = 1; seed <= 40; seed++) {
      const sim = createSimulation({ visible: ['google', 'bing', 'apple', 'yandex'], seed });
      await sim.advance(5000);
      const target = sim.maps.google;
      const send = target.send;
      let lost = 0;
      target.send = (...args) => { if (args[0] === 'update-url' && lost++ === 0) return; send(...args); };
      sim.run('jumpToCoordinates(29.9792, 31.1342, 14)');
      await sim.advance(SETTLE_MS);
      assert.ok(lost >= 2, 'the order was sent again');
      assertAligned(sim, `seed ${seed}`);
    }
  });

  test('very slow pages (8 s): no map drags the others back', async () => {
    for (let seed = 1; seed <= 20; seed++) {
      const sim = createSimulation({ visible: ['google', 'bing', 'apple', 'yandex'], seed, maxLatency: 8000 });
      await sim.advance(10000);
      await sim.gesture('bing', { dx: 200, dy: 100 });
      const expected = sim.state();
      await sim.advance(40000);
      assert.deepEqual(sim.state(), expected, `seed ${seed}`);
      assertAligned(sim, `seed ${seed}`);
    }
  });
});

describe('Unsynced pane', () => {
  test('lives on its own, then comes back', async () => {
    const sim = createSimulation({ visible: ['google', 'bing', 'apple', 'yandex'] });
    await sim.advance(5000);
    sim.run('togglePaneLock("bing")');
    const start = sim.state();
    await sim.gesture('bing', { dx: 300 });
    await sim.advance(5000);
    assert.deepEqual(sim.state(), start);
    sim.run('jumpToCoordinates(40.758, -73.9855, 15)');
    await sim.advance(SETTLE_MS);
    assert.ok(sim.errors().bing.px > 1000);
    sim.run('togglePaneLock("bing")');
    await sim.advance(SETTLE_MS);
    assertAligned(sim, 'locked back');
  });
});

describe('Back in sync', () => {
  test('a map moved alone comes back, even when the others did not move meanwhile', async () => {
    for (const id of ALL) {
      const sim = createSimulation({ visible: ALL });
      await sim.advance(5000);
      sim.run(`togglePaneLock('${id}')`);
      await sim.gesture(id, { dx: 300 });
      await sim.advance(3000);
      sim.run(`togglePaneLock('${id}')`);
      await sim.advance(SETTLE_MS);
      assertAligned(sim, id);
    }
  });

  test('a map left on a decimal zoom is corrected once another map is used', async () => {
    const sim = createSimulation({ visible: ['google', 'yandex', 'osm', 'esri'] });
    await sim.advance(5000);
    await sim.gesture('yandex', { dz: -0.7 });
    await sim.advance(SETTLE_MS);
    assertAligned(sim, 'yandex leads');
    sim.maps.osm.interact('down');
    sim.maps.osm.interact('up');
    await sim.advance(SETTLE_MS);
    assert.ok(sim.errors().yandex.zoom < 0.01);
  });
});

describe('Google', () => {
  test('two orders at the same instant do not leave the map stuck later', async () => {
    const sim = createSimulation({ visible: ['google', 'bing', 'apple', 'yandex'] });
    await sim.advance(5000);
    sim.run('jumpToCoordinates(29.9792, 31.1342, 14); jumpToCoordinates(48.87, 2.33, 15)');
    await sim.advance(SETTLE_MS);
    assert.equal(sim.maps.google.stuck.size, 0);
  });

  test('an address that stays unanswered is asked for differently', async () => {
    const sim = createSimulation({ visible: ['google', 'bing', 'apple', 'yandex'] });
    await sim.advance(5000);
    sim.run('jumpToCoordinates(29.9792, 31.1342, 14)');
    await sim.advance(60); // request sent, page not there yet
    sim.run('jumpToCoordinates(48.87, 2.33, 15)');
    await sim.advance(SETTLE_MS);
    sim.run('jumpToCoordinates(29.9792, 31.1342, 14)');
    await sim.advance(SETTLE_MS);
    assertAligned(sim, 'back to a cancelled address');
  });

  test('Satellite: zoom read correctly after a change of pane size', async () => {
    const sim = createSimulation({ visible: ALL, layer: 'satellite' });
    await sim.advance(5000);
    for (const height of [780, 250, 1300]) {
      await sim.gesture('google', { dx: 100 });
      sim.resize(height);
      await sim.advance(3000);
      await sim.gesture('google', { dx: 60, dy: 40 });
      await sim.advance(SETTLE_MS);
      assert.equal(sim.state().zoom, 16, `height ${height}`);
      assertAligned(sim, `height ${height}`);
    }
  });
});

const FOUR = ['google', 'bing', 'apple', 'yandex'];
const RECOVERY_MS = 45000; // every attempt to send a view again

describe('Pause, layouts and interrupted actions', () => {
  test('resuming synchronization realigns every map', async () => {
    for (const action of ['drag', 'jump']) {
      const sim = createSimulation({ visible: FOUR });
      await sim.advance(5000);
      sim.run('toggleSync()');
      if (action === 'drag') await sim.gesture('bing', { dx: 300 });
      else sim.run('jumpToCoordinates(40.758, -73.9855, 15)');
      await sim.advance(3000);
      sim.run('toggleSync()');
      await sim.advance(SETTLE_MS);
      assertAligned(sim, action);
    }
  });

  test('Satellite then Map in quick succession', async () => {
    for (const delay of [20, 100, 300, 700, 1500]) {
      for (let seed = 1; seed <= 10; seed++) {
        const sim = createSimulation({ visible: FOUR, seed });
        await sim.advance(5000);
        sim.run('setGlobalLayer("satellite")');
        await sim.advance(delay);
        sim.run('setGlobalLayer("map")');
        await sim.advance(SETTLE_MS);
        assertAligned(sim, `${delay} ms, seed ${seed}`);
      }
    }
  });

  test('a layer chosen in a site is followed by the others', async () => {
    for (const id of FOUR) {
      const sim = createSimulation({ visible: FOUR });
      await sim.advance(5000);
      sim.siteLayer(id, 'satellite');
      await sim.advance(SETTLE_MS);
      assert.equal(sim.state().layer, 'satellite', id);
      assertAligned(sim, id);
    }
  });

  test('a layer chosen in an unsynced map is undone when it is synced again', async () => {
    for (const id of FOUR) {
      const sim = createSimulation({ visible: FOUR });
      await sim.advance(5000);
      sim.run(`togglePaneLock('${id}')`);
      sim.siteLayer(id, 'satellite');
      await sim.advance(3000);
      sim.run(`togglePaneLock('${id}')`);
      await sim.advance(SETTLE_MS);
      assertAligned(sim, id);
    }
  });

  test('a layer chosen in a site, then another map dragged at once', async () => {
    for (const id of ['google', 'bing', 'yandex']) {
      const sim = createSimulation({ visible: FOUR });
      await sim.advance(5000);
      sim.siteLayer(id, 'satellite');
      await sim.advance(50);
      await sim.gesture('apple', { dx: 100 });
      await sim.advance(SETTLE_MS);
      assertAligned(sim, id);
    }
  });

  test('a map left before it has published its move', async () => {
    for (const id of ['google', 'apple']) {
      for (const next of ['click', 'tab']) {
        const sim = createSimulation({ visible: FOUR, maps: ALL });
        await sim.advance(5000);
        await sim.gesture(id, { dx: 200, waitForSite: false });
        if (next === 'click') {
          sim.maps.bing.interact('down');
          sim.maps.bing.interact('up');
        } else {
          sim.layout('single', ['osm']);
          await sim.advance(3000);
          sim.layout('grid-4', FOUR);
        }
        await sim.advance(SETTLE_MS);
        assertAligned(sim, `${id}, ${next}`);
      }
    }
  });

  test('a map hidden while its page loads', async () => {
    for (let seed = 1; seed <= 20; seed++) {
      const sim = createSimulation({ visible: FOUR, maps: ALL, seed });
      await sim.advance(5000);
      await sim.gesture('bing', { dz: 0.5 });
      await sim.advance(200);
      await sim.gesture('yandex', { dx: 150 });
      sim.layout('single', ['google']);
      await sim.advance(3000);
      sim.layout('grid-4', FOUR);
      await sim.advance(SETTLE_MS);
      assertAligned(sim, `seed ${seed}`);
    }
  });

  test('a decimal zoom is corrected when the integer map that justified it is gone', async () => {
    const sim = createSimulation({ visible: ['google', 'yandex', 'osm', 'ign'], maps: ALL });
    await sim.advance(5000);
    await sim.gesture('yandex', { dz: -0.5 });
    await sim.advance(SETTLE_MS);
    sim.layout('grid-4', ['google', 'yandex', 'esri', 'ign']);
    await sim.advance(SETTLE_MS);
    assertAligned(sim, 'osm replaced');
  });

  test('two orders lost in a row', async () => {
    for (const id of FOUR) {
      for (const order of ['jumpToCoordinates(29.9792, 31.1342, 14)', 'setGlobalLayer("satellite")']) {
        const sim = createSimulation({ visible: FOUR });
        await sim.advance(5000);
        const { send } = sim.maps[id];
        let lost = 0;
        sim.maps[id].send = (...args) => { if (args[0] === 'update-url' && lost++ < 2) return; send(...args); };
        sim.run(order);
        await sim.advance(RECOVERY_MS);
        assertAligned(sim, `${id}, ${order}`);
      }
    }
  });

  test('a site that never obeys is not reloaded forever', async () => {
    const sim = createSimulation({ visible: FOUR });
    await sim.advance(5000);
    let orders = 0;
    sim.maps.google.send = (channel) => { if (channel === 'update-url') orders++; };
    sim.run('jumpToCoordinates(29.9792, 31.1342, 14)');
    await sim.advance(300000);
    assert.ok(orders >= 2 && orders <= 5, `${orders} orders`);
  });

  test('a site that opens another place than requested is not reloaded forever', async () => {
    for (const id of FOUR) {
      const sim = createSimulation({ visible: FOUR });
      await sim.advance(5000);
      const map = sim.maps[id];
      const { load } = map;
      let loads = 0;
      map.send = (channel) => {
        if (channel !== 'update-url') return;
        loads++;
        load(map.provider.getUrl(10, 10, 5, 'map'));
      };
      sim.run('setGlobalLayer("satellite"); jumpToCoordinates(29.9792, 31.1342, 14)');
      await sim.advance(300000);
      assert.ok(loads >= 1 && loads <= 5, `${id}: ${loads} loads`);
    }
  });

  test('reloading a map keeps the view', async () => {
    for (const id of FOUR) {
      for (const what of [`reloadMap(PROVIDERS.find((p) => p.id === '${id}'))`, 'PROVIDERS.filter((p) => webviews.has(p.id)).forEach(reloadMap)']) {
        const sim = createSimulation({ visible: FOUR });
        await sim.advance(5000);
        await sim.gesture(id, { dx: 300 });
        await sim.advance(5000);
        const before = sim.state();
        sim.run(what);
        await sim.advance(SETTLE_MS);
        assert.deepEqual(sim.state(), before, id);
        assertAligned(sim, id);
      }
    }
  });

  test('the zoom is not rounded under a held button', async () => {
    for (const id of ['ign', 'bing', 'apple']) {
      const sim = createSimulation({ visible: [id, 'osm', 'esri', 'yandex'] });
      await sim.advance(5000);
      await sim.gesture(id, { dz: 0.4 });
      sim.maps[id].interact('down');
      const { orders } = sim.maps[id];
      await sim.advance(4000);
      assert.equal(sim.maps[id].orders, orders, `${id} received an order`);
      sim.maps[id].interact('up');
      await sim.advance(SETTLE_MS);
      assertAligned(sim, id);
    }
  });

  test('a long drag is never disturbed, and a release outside the map is noticed', async () => {
    for (const id of ['ign', 'bing', 'apple']) {
      const sim = createSimulation({ visible: [id, 'osm', 'esri', 'yandex'] });
      await sim.advance(5000);
      await sim.gesture(id, { dz: 0.4 });
      const map = sim.maps[id];
      map.interact('down');
      const { orders } = map;
      for (let t = 0; t < 60000; t += 200) {
        map.move(true);
        await sim.advance(200);
      }
      assert.equal(map.orders, orders, `${id} received an order`);
      map.move(false); // no 'up' was received
      await sim.advance(SETTLE_MS);
      assertAligned(sim, id);
    }
  });

  test('a map is still aligned after many reloads', async () => {
    for (const delay of [700, 1200, 5000]) {
      for (let seed = 1; seed <= 15; seed++) {
        for (const id of ['google', 'apple']) {
          const sim = createSimulation({ visible: FOUR, seed });
          await sim.advance(5000);
          await sim.gesture('bing', { dz: 0.4 });
          await sim.advance(3000);
          sim.run('setGlobalLayer("satellite")');
          await sim.advance(300);
          sim.run('setGlobalLayer("map")');
          for (let i = 0; i < 5; i++) {
            sim.run(`reloadMap(PROVIDERS.find((p) => p.id === '${id}'))`);
            await sim.advance(delay);
          }
          await sim.advance(RECOVERY_MS);
          assertAligned(sim, `${id}, ${delay} ms, seed ${seed}`);
        }
      }
    }
  });

  test('a map shown again at another size is not reloaded', async () => {
    const sim = createSimulation({ visible: FOUR, maps: ALL, layer: 'satellite' });
    await sim.advance(5000);
    sim.layout('single', ['google']);
    await sim.advance(5000);
    sim.layout('single', ['bing']);
    await sim.advance(5000);
    const { orders } = sim.maps.google;
    sim.layout('grid-4', FOUR);
    await sim.advance(SETTLE_MS);
    assert.equal(sim.maps.google.orders, orders);
    assertAligned(sim, 'grid again');
  });

  test('a slow wheel zoom goes on next to an integer map', async () => {
    const sim = createSimulation({ visible: FOUR, layer: 'satellite' });
    await sim.advance(5000);
    for (let i = 0; i < 6; i++) {
      await sim.gesture('bing', { dz: 0.3, steps: 1 });
      await sim.advance(340);
    }
    await sim.advance(SETTLE_MS);
    assert.equal(sim.state().zoom, 18);
    assertAligned(sim, 'wheel');
  });

  test('no useless reload', async () => {
    const count = async (options, action) => {
      const sim = createSimulation({ visible: FOUR, ...options });
      await sim.advance(5000);
      const before = { google: sim.maps.google.orders, yandex: sim.maps.yandex.generation };
      await action(sim);
      await sim.advance(RECOVERY_MS);
      assertAligned(sim, 'useless reload');
      return [sim.maps.google.orders - before.google, sim.maps.yandex.generation - before.yandex];
    };
    for (let seed = 1; seed <= 10; seed++) {
      assert.deepEqual(await count({ seed }, (s) => s.gesture('bing', { dx: 100 })), [1, 1], 'drag');
      assert.deepEqual(await count({ seed, layer: 'satellite' }, (s) => s.gesture('bing', { dz: 0.7 })), [1, 1], 'decimal zoom');
      assert.deepEqual(await count({ seed }, async (s) => {
        s.run('jumpToCoordinates(29.9792, 31.1342, 14)');
        await s.advance(300);
        s.maps.google.interact('down');
        s.maps.google.interact('up');
      }), [1, 1], 'click while loading');
    }
  });

  test('Yandex: large zoom, then a drag close to its address offset', async () => {
    for (const levels of [0, 2, 4, 5, 6]) {
      for (const dx of [-230, -210, -200, 0, 200, 210]) {
        const sim = createSimulation({ visible: FOUR });
        await sim.advance(5000);
        sim.run('jumpToCoordinates(48.8584, 2.2945, 12)');
        await sim.advance(5000);
        if (levels) await sim.gesture('yandex', { dz: levels });
        await sim.advance(3000);
        if (dx) await sim.gesture('yandex', { dx });
        await sim.advance(SETTLE_MS);
        assertAligned(sim, `+${levels}, ${dx} px`);
      }
    }
  });

  test('a site zoomed in further than the common maximum is brought back', async () => {
    for (const id of FOUR) {
      const sim = createSimulation({ visible: FOUR });
      await sim.advance(5000);
      sim.run('jumpToCoordinates(48.8584, 2.2945, 19)');
      await sim.advance(5000);
      await sim.gesture(id, { dz: 2, maxZoom: 21 });
      await sim.advance(RECOVERY_MS);
      assert.equal(sim.state().zoom, 20);
      assertAligned(sim, id);
      await assertStable(sim, id);
    }
  });

  test('a site zoomed out further than the common minimum is brought back', async () => {
    for (const id of ALL) {
      for (const levels of [1, 2, 3]) {
        const sim = createSimulation({ visible: ALL });
        await sim.advance(5000);
        sim.run('jumpToCoordinates(20, 10, 3)');
        await sim.advance(5000);
        await sim.gesture(id, { dz: -levels, minZoom: 0 });
        await sim.advance(RECOVERY_MS);
        assert.equal(sim.state().zoom, 2, `${id}, ${levels} levels`);
        assertAligned(sim, `${id}, ${levels} levels`);
        await assertStable(sim, id);
      }
    }
  });

  test('a zoom limit met somewhere is forgotten elsewhere', async () => {
    const sim = createSimulation({ visible: FOUR });
    await sim.advance(5000);
    const { google } = sim.maps;
    const { send } = google;
    google.send = () => {}; // the site does not answer
    await sim.gesture('bing', { dz: 2 });
    await sim.advance(150000);
    assert.equal(sim.run('zoomLimit.size'), 1);
    google.send = send;
    sim.run('jumpToCoordinates(40.758, -73.9855, 16)');
    await sim.advance(SETTLE_MS);
    let lost = 0;
    google.send = (...args) => { if (args[0] === 'update-url' && lost++ === 0) return; send(...args); };
    await sim.gesture('bing', { dz: 2 });
    await sim.advance(RECOVERY_MS);
    assert.ok(lost >= 2);
    assertAligned(sim, 'elsewhere');
  });

  test('Street View stays open, and does not move the other maps', async () => {
    for (const layer of ['map', 'satellite']) {
      const sim = createSimulation({ visible: FOUR, layer });
      await sim.advance(5000);
      const { google } = sim.maps;
      const before = sim.state();
      const { orders } = google;
      google.interact('down');
      google.interact('up');
      google.url = 'https://www.google.com/maps/@48.8583736,2.2922926,3a,75y,30.5h,90t/data=!3m7!1e1!3m5!1sAbC!2e0!7i16384!8i8192';
      google.emit('did-navigate-in-page', { url: google.url, isMainFrame: true });
      await sim.advance(60000);
      assert.equal(google.orders, orders, layer);
      assert.deepEqual(sim.state(), before);
      sim.run('jumpToCoordinates(40.758, -73.9855, 15)'); // leaves Street View
      await sim.advance(SETTLE_MS);
      assertAligned(sim, layer);
    }
  });

  test('startup, while no page is ready yet', async () => {
    for (let seed = 1; seed <= 40; seed++) {
      const layer = seed % 2 ? 'map' : 'satellite';
      const sim = createSimulation({ visible: FOUR, seed, layer, coldStart: true, maxLatency: 6000 });
      if (seed % 4 > 1) sim.run('jumpToCoordinates(40.758, -73.9855, 15)'); // even before the first page
      await sim.advance(40000);
      assertAligned(sim, `seed ${seed}, ${layer}`);
      const before = sim.state();
      await sim.gesture('bing', { dx: 200 });
      await sim.advance(SETTLE_MS);
      assert.notEqual(sim.state().lng, before.lng, 'the move must be followed');
      assertAligned(sim, `seed ${seed}, after a move`);
    }
  });

  test('orders lost while Street View is open are sent again', async () => {
    const jumps = ['40.758, -73.9855, 15', '-33.8568, 151.2153, 14', '40.758, -73.9855, 15'].map((v) => `jumpToCoordinates(${v})`);
    const layers = ['satellite', 'map', 'satellite'].map((l) => `setGlobalLayer("${l}")`);
    for (let seed = 1; seed <= 40; seed++) {
      for (const actions of [jumps, layers]) {
        for (const gap of [100, 300, 1000]) {
          const sim = createSimulation({ visible: FOUR, seed });
          await sim.advance(6000);
          const { google } = sim.maps;
          google.interact('down');
          google.interact('up');
          google.url = 'https://www.google.com/maps/@48.8583736,2.2922926,3a,75y,30.5h,90t/data=!3m7!1e1!3m5!1sAbC!2e0!7i16384!8i8192';
          google.emit('did-navigate-in-page', { url: google.url, isMainFrame: true });
          await sim.advance(5000);
          for (const action of actions) { sim.run(action); await sim.advance(gap); }
          await sim.advance(RECOVERY_MS);
          assert.ok(!google.url.includes('3a,75y'), `seed ${seed}, ${gap} ms: Street View still open after ${actions[0]}`);
          assertAligned(sim, `seed ${seed}, ${gap} ms`);
        }
      }
    }
  });

  test('clicking a map does not reload another one that does not obey', async () => {
    const sim = createSimulation({ visible: FOUR });
    await sim.advance(5000);
    const { google, bing } = sim.maps;
    const show = google.show.bind(google);
    google.show = (view) => show({ ...view, lat: view.lat + 1 });
    sim.run('jumpToCoordinates(40.758, -73.9855, 15)');
    await sim.advance(60000);
    const { orders } = google;
    for (let i = 0; i < 10; i++) {
      bing.interact('down');
      bing.interact('up');
      await sim.advance(10000);
    }
    assert.ok(google.orders - orders <= 1, `${google.orders - orders} orders sent again`);
  });

  test('series of quick Map / Satellite clicks', async () => {
    for (let seed = 1; seed <= 400; seed++) {
      const draw = createRandom(seed * 31);
      const sim = createSimulation({ visible: FOUR, seed, maxLatency: seed % 2 ? 1500 : 3000 });
      await sim.advance(6000);
      const clicks = 3 + Math.floor(draw() * 5);
      for (let i = 0; i < clicks; i++) {
        sim.run('setGlobalLayer(state.layer === "map" ? "satellite" : "map")');
        await sim.advance(seed % 5 ? 200 + draw() * 2300 : 1000);
      }
      await sim.advance(RECOVERY_MS);
      assertAligned(sim, `seed ${seed}, ${clicks} clicks`);
    }
  });

  test('small moves are followed at any latitude and zoom', async () => {
    for (const [name, lat, lng, zoom] of PLACES) {
      const sim = createSimulation({ visible: FOUR });
      await sim.advance(5000);
      sim.run(`jumpToCoordinates(${lat}, ${lng}, ${zoom})`);
      await sim.advance(SETTLE_MS);
      await sim.gesture('bing', { dy: 2.4 });
      await sim.advance(SETTLE_MS);
      assertAligned(sim, name);
    }
  });
});

describe('Random use', () => {
  test(`${RUNS} sessions of random actions on unreliable sites converge and stay still`, async () => {
    for (let seed = ONLY_SEED || 1; seed <= (ONLY_SEED || RUNS); seed++) {
      const draw = createRandom(seed * 7919);
      const pick = (list) => list[Math.floor(draw() * list.length)];
      const some = (n) => [...ALL].sort(() => draw() - 0.5).slice(0, n);
      const sim = createSimulation({
        visible: some(4), maps: ALL, seed, layer: pick(['map', 'satellite']), lossRate: seed % 2 ? 0 : 0.05
      });
      await sim.advance(4000);
      const done = [];
      for (let i = 0; i < 7; i++) {
        const id = pick(sim.visible());
        const action = draw();
        const waitForSite = draw() < 0.7;
        if (action < 0.4) {
          const g = { dx: Math.round((draw() - 0.5) * 600), dy: Math.round((draw() - 0.5) * 400), waitForSite };
          done.push(`drag ${id} ${g.dx},${g.dy}${waitForSite ? '' : ' (unpublished)'}`);
          await sim.gesture(id, g);
        } else if (action < 0.58) {
          const dz = Math.round((draw() - 0.5) * (draw() < 0.2 ? 160 : 40)) / 10; // sometimes very far
          done.push(`zoom ${id} ${dz}${waitForSite ? '' : ' (unpublished)'}`);
          await sim.gesture(id, { dz, waitForSite, minZoom: 0, maxZoom: 22 });
        } else if (action < 0.66) {
          const [name, lat, lng, zoom] = pick(PLACES);
          done.push(`jump ${name}`);
          sim.run(`jumpToCoordinates(${lat}, ${lng}, ${zoom})`);
        } else if (action < 0.73) {
          done.push('layer');
          sim.run('setGlobalLayer(state.layer === "map" ? "satellite" : "map")');
        } else if (action < 0.78) {
          if (!FOUR.includes(id)) continue;
          done.push(`site layer ${id}`);
          sim.siteLayer(id, pick(['map', 'satellite']));
        } else if (action < 0.84) {
          done.push(`lock/unlock ${id}`);
          sim.run(`togglePaneLock('${id}')`);
        } else if (action < 0.87) {
          done.push(`reload ${id}`);
          sim.run(`reloadMap(PROVIDERS.find((p) => p.id === '${id}'))`);
        } else if (action < 0.91) {
          done.push('pause/resume');
          sim.run('toggleSync()');
        } else {
          const name = pick(['single', 'split-v', 'grid-4']);
          const ids = some({ single: 1, 'split-v': 2, 'grid-4': 4 }[name]);
          done.push(`${name} ${ids}`);
          sim.layout(name, ids);
        }
        const wait = Math.round(draw() * 3000); // often shorter than a page load
        done.push(`wait ${wait}`);
        await sim.advance(wait);
      }
      sim.run('[...state.lockedPanes].forEach(togglePaneLock); if (!state.isSyncActive) toggleSync()');
      await sim.advance(RECOVERY_MS);
      const label = `seed ${seed} [${sim.visible()}] ${done.join(' / ')}`;
      if (ONLY_SEED) console.log(sim.run("state.logs.map((l) => `${l.source} ${l.action} ${l.message.replace(/<[^>]*>/g, '')}`).join('\\n')"));
      assertAligned(sim, label);
      await assertStable(sim, label);
    }
  });
});
