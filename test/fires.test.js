/** Geometry of the NASA FIRMS overlay: geographic tiles drawn on Web Mercator maps. */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const Geo = require('../src/geo.js');
const Fires = require('../src/fires.js');

const view = { lat: 44.81, lng: 37.79, zoom: 9.4, width: 1000, height: 700 };

// Screen position of a point according to the tiles, as the overlay draws it
function drawnPosition(tiles, lat, lng) {
  for (const t of tiles) {
    const rows = 2 ** t.z;
    const px = ((lng + 180) / 360 * rows * 2 - t.col) * Fires.TILE_SIZE;
    const py = ((90 - lat) / 180 * rows - t.row) * Fires.TILE_SIZE;
    if (px < 0 || px >= Fires.TILE_SIZE) continue;
    const strip = t.strips.find((s) => py >= s.sy && py < s.sy + s.sh);
    if (strip) return { x: t.x + px / Fires.TILE_SIZE * t.width, y: strip.y + (py - strip.sy) / strip.sh * strip.height };
  }
  return null;
}

test('a fire is drawn where the maps show that point, at every zoom', () => {
  for (const zoom of [2, 4, 6.5, 9.4, 12, 16, 20]) {
    for (const center of [{ lat: 44.81, lng: 37.79 }, { lat: -33.85, lng: 151.2 }, { lat: 66, lng: -150 }, { lat: 0, lng: 0 }]) {
      const tiles = Fires.tilesForView({ ...center, zoom, width: 1000, height: 700 });
      for (const [dx, dy] of [[0, 0], [300, -200], [-400, 250], [450, 330]]) {
        const p = Geo.shiftByPixels(center, dx, dy, zoom);
        if (Math.abs(p.lat) > 80) continue;
        const drawn = drawnPosition(tiles, p.lat, p.lng);
        assert.ok(drawn, `no tile at zoom ${zoom} for ${JSON.stringify(p)}`);
        const world = 256 * 2 ** zoom;
        const errorX = Math.abs(((drawn.x - 500 - dx) % world + world * 1.5) % world - world / 2);
        assert.ok(errorX < 1, `x error ${errorX} at zoom ${zoom}`);
        assert.ok(Math.abs(drawn.y - 350 - dy) < 1, `y error ${drawn.y - 350 - dy} at zoom ${zoom}`);
      }
    }
  }
});

test('the pane is fully covered, with a reasonable number of tiles', () => {
  for (let zoom = 2; zoom <= 20; zoom += 0.5) {
    const tiles = Fires.tilesForView({ ...view, zoom });
    assert.ok(tiles.length > 0 && tiles.length <= 40, `${tiles.length} tiles at zoom ${zoom}`);
    assert.ok(Math.min(...tiles.map((t) => t.x)) <= 0);
    assert.ok(Math.max(...tiles.map((t) => t.x + t.width)) >= view.width);
  }
});

test('tile indexes stay within the service limits, across the 180° meridian too', () => {
  for (const zoom of [2, 5, 10, 20]) {
    for (const t of Fires.tilesForView({ lat: 0, lng: 179.99, zoom, width: 1200, height: 800 })) {
      assert.ok(t.z >= 0 && t.z <= Fires.MAX_TILE_ZOOM);
      assert.ok(t.col >= 0 && t.col < 2 ** (t.z + 1));
      assert.ok(t.row >= 0 && t.row < 2 ** t.z);
    }
  }
});

test('tile URL: period / zoom / row / column', () => {
  assert.equal(Fires.tileUrl('7days', { z: 8, row: 63, col: 309 }),
    'https://firms.modaps.eosdis.nasa.gov/mapserver/wmts/fires/7days/8/63/309');
  assert.deepEqual(Fires.PERIODS.map((p) => p.id), ['off', '24hrs', '7days']);
});

test('a pane without size has no tile', () => {
  assert.deepEqual(Fires.tilesForView({ ...view, width: 0 }), []);
});
