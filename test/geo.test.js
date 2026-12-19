const { test } = require('node:test');
const assert = require('node:assert/strict');
const Geo = require('../src/geo.js');

test('clampLat borne à ±85.0511', () => {
  assert.equal(Geo.clampLat(89), 85.0511);
  assert.equal(Geo.clampLat(-90), -85.0511);
  assert.equal(Geo.clampLat(48.8584), 48.8584);
});

test('wrapLng ramène dans [-180, 180)', () => {
  assert.equal(Geo.wrapLng(190), -170);
  assert.equal(Geo.wrapLng(-190), 170);
  assert.equal(Geo.wrapLng(180), -180);
  assert.equal(Geo.wrapLng(2.2945), 2.2945);
});

test('clampZoom : bornes [2, 20] et arrondi au dixième', () => {
  assert.equal(Geo.clampZoom(25), 20);
  assert.equal(Geo.clampZoom(0.5), 2);
  assert.equal(Geo.clampZoom(16.54), 16.5);
});

test('urlZoom : entier borné', () => {
  assert.equal(Geo.urlZoom(16.5), 17);
  assert.equal(Geo.urlZoom(1), 2);
  assert.equal(Geo.urlZoom(22), 20);
});

test('normalizeView : zoom absent ou invalide → défaut', () => {
  assert.deepEqual(Geo.normalizeView({ lat: 10, lng: 370, zoom: undefined }, 12), { lat: 10, lng: 10, zoom: 12 });
  assert.deepEqual(Geo.normalizeView({ lat: 10, lng: 0, zoom: NaN }), { lat: 10, lng: 0, zoom: 16 });
});

test('lngDistance : plus court chemin, méridien 180° compris', () => {
  assert.equal(Geo.lngDistance(179, -179), 2);
  assert.equal(Geo.lngDistance(10, 20), 10);
  assert.equal(Geo.lngDistance(-170, 170), 20);
});

test('formatDMS : Tour Eiffel, hémisphères et arrondis', () => {
  assert.equal(Geo.formatDMS(48.8584, 2.2945), `48°51'30.2"N 2°17'40.2"E`);
  assert.equal(Geo.formatDMS(-33.856784, -73.9855), `33°51'24.4"S 73°59'07.8"W`);
  // 59,99 s doit basculer sur la minute suivante, pas afficher 60.0"
  assert.equal(Geo.formatDMS(10.9999999, 0), `11°00'00.0"N 0°00'00.0"E`);
});

test('COPY_FORMATS : décimal, liens et URI geo', () => {
  const v = { lat: 48.8584, lng: 2.2945, zoom: 16.4 };
  const out = Object.fromEntries(Geo.COPY_FORMATS.map((f) => [f.id, f.format(v)]));
  assert.equal(out.dd, '48.858400, 2.294500');
  assert.equal(out.google, 'https://www.google.com/maps/@48.858400,2.294500,16z');
  assert.equal(out.osm, 'https://www.openstreetmap.org/#map=16/48.858400/2.294500');
  assert.equal(out.geo, 'geo:48.858400,2.294500');
});

test('GeoJSON : aller-retour des repères', () => {
  const bookmarks = [
    { name: 'Tour Eiffel', lat: 48.8584, lng: 2.2945, zoom: 16 },
    { name: 'Sydney', lat: -33.856784, lng: 151.215297, zoom: 12 }
  ];
  const geojson = Geo.bookmarksToGeoJSON(bookmarks);
  assert.equal(geojson.type, 'FeatureCollection');
  assert.deepEqual(geojson.features[0].geometry.coordinates, [2.2945, 48.8584]); // [lng, lat]
  assert.deepEqual(Geo.geoJSONToBookmarks(JSON.parse(JSON.stringify(geojson))), bookmarks);
});

test('GeoJSON : import tolérant (Feature isolée, title, zoom absent) et filtrage', () => {
  const single = { type: 'Feature', geometry: { type: 'Point', coordinates: [2.35, 48.85] }, properties: { title: '  Paris  ' } };
  assert.deepEqual(Geo.geoJSONToBookmarks(single), [{ name: 'Paris', lat: 48.85, lng: 2.35, zoom: 16 }]);

  const mixed = {
    type: 'FeatureCollection',
    features: [
      { type: 'Feature', geometry: { type: 'LineString', coordinates: [[0, 0], [1, 1]] }, properties: { name: 'ligne' } },
      { type: 'Feature', geometry: { type: 'Point', coordinates: [200, 10] }, properties: { name: 'hors plage' } },
      { type: 'Feature', geometry: { type: 'Point', coordinates: ['x', 10] }, properties: { name: 'invalide' } },
      { type: 'Feature', geometry: { type: 'Point', coordinates: [10, 20] }, properties: {} },
      null
    ]
  };
  const out = Geo.geoJSONToBookmarks(mixed);
  assert.equal(out.length, 1);
  assert.equal(out[0].name, 'Bookmark 20.000, 10.000');

  assert.deepEqual(Geo.geoJSONToBookmarks({ foo: 'bar' }), []);
  assert.deepEqual(Geo.geoJSONToBookmarks(null), []);
});

test('pixels ↔ degrés : mesures réelles du décalage du volet Yandex (210 px)', () => {
  // Valeurs relevées dans le journal de l'app (URL avant / après repli du volet)
  assert.equal(Math.round(Geo.lngDeltaInPixels(2.279717, 2.288729, 15)), 210);
  assert.equal(Math.round(Geo.lngDeltaInPixels(31.1342, 31.138706, 16)), 210);
});

test('shiftLngByPixels : compensation puis décalage du site = position demandée', () => {
  const sent = Geo.shiftLngByPixels(2.279717, -210, 15); // envoyé à Yandex
  const shown = Geo.shiftLngByPixels(sent, 210, 15);     // après repli du volet
  assert.ok(Math.abs(shown - 2.279717) < 1e-9);
  // franchissement du méridien 180°
  // 1000 px à zoom 10 = 1,373° : 179,999° + 1,373° = 181,372° → −178,628°
  assert.ok(Math.abs(Geo.shiftLngByPixels(179.999, 1000, 10) - (-178.627709)) < 1e-5);
});

test('shiftByPixels : Mercator réversible, vers le haut = vers le nord', () => {
  const start = { lat: 36.006407, lng: -112.297904 };
  const up = Geo.shiftByPixels(start, 0, -40, 16);
  assert.ok(up.lat > start.lat);
  const back = Geo.shiftByPixels(up, 0, 40, 16);
  assert.ok(Math.abs(back.lat - start.lat) < 1e-9);
  assert.ok(Math.abs(back.lng - start.lng) < 1e-9);
  // Horizontal : identique à shiftLngByPixels
  assert.ok(Math.abs(Geo.shiftByPixels(start, -210, 0, 15).lng - Geo.shiftLngByPixels(start.lng, -210, 15)) < 1e-12);
});

test('parseCoordinates: typed formats', () => {
  const cases = [
    // Decimal
    ['48.8584, 2.2945', 48.8584, 2.2945],
    ['48.8584,2.2945', 48.8584, 2.2945],
    ['48.8584 2.2945', 48.8584, 2.2945],
    ['48,8584 2,2945', 48.8584, 2.2945],
    ['48,8584; 2,2945', 48.8584, 2.2945],
    ['48,8584, 2,2945', 48.8584, 2.2945],
    ['(−33.8568, +151.2153)', -33.8568, 151.2153],
    ['29.9792, 31.1342', 29.9792, 31.1342],
    ['48,2', 48, 2],
    // Hemisphere letters
    ['48.8584 N, 2.2945 E', 48.8584, 2.2945],
    ['48.8584°N 2.2945°E', 48.8584, 2.2945],
    ['N48.8584 E2.2945', 48.8584, 2.2945],
    ['2,2945 e 48,8584 n', 48.8584, 2.2945],
    ['40.5 N 73.5 O', 40.5, -73.5],
    // Degrees, minutes, seconds
    ['48°51\'30"N 2°17\'42"E', 48.858333, 2.295],
    ['48°51\'30"N2°17\'42"E', 48.858333, 2.295],
    ['48° 51′ 30″ N, 2° 17′ 42″ E', 48.858333, 2.295],
    ["48°51'30''N 2°17'42''E", 48.858333, 2.295],
    ['48 51 30 N 2 17 42 E', 48.858333, 2.295],
    ['N 48°51.5\' E 2°17.7\'', 48.858333, 2.295],
    ['48°51\'30" 2°17\'42"', 48.858333, 2.295],
    ['-33°30\', 151°15\'', -33.5, 151.25],
    ['-0°30\', 10°', -0.5, 10],
    ['48.8584°, 2.2945°', 48.8584, 2.2945]
  ];
  for (const [text, lat, lng] of cases) {
    const c = Geo.parseCoordinates(text);
    assert.ok(c, text);
    assert.ok(Math.abs(c.lat - lat) < 1e-6 && Math.abs(c.lng - lng) < 1e-6, text + ' -> ' + JSON.stringify(c));
  }
});

test('parseCoordinates: every copy format can be pasted back', () => {
  const v = { lat: -33.856784, lng: -73.9855, zoom: 14 };
  for (const f of Geo.COPY_FORMATS) {
    const c = Geo.parseCoordinates(f.format(v));
    assert.ok(c, f.id);
    assert.ok(Math.abs(c.lat - v.lat) < 2e-5 && Math.abs(c.lng - v.lng) < 2e-5, f.id);
  }
  assert.equal(Geo.parseCoordinates('https://www.openstreetmap.org/#map=14/48.85/2.29').zoom, 14);
  assert.deepEqual(Geo.parseCoordinates('geo:48.85,2.29?z=12'), { lat: 48.85, lng: 2.29, zoom: 12 });
  assert.deepEqual(
    Geo.parseCoordinates('https://www.google.com/maps/place/X/@48.85,2.29,17z/data=!3m1!8m2!3d48.8584!4d2.2945'),
    { lat: 48.8584, lng: 2.2945, zoom: 17 });
});

test('parseCoordinates: addresses and inconsistent angles are rejected', () => {
  for (const text of ['', '48', 'Paris', '10 rue de Rivoli', '10 rue de Rivoli, 75001 Paris', '75001 Paris',
    '48°75\'N 2°E', '48.5°30\'N 2°E', '48 N 2 N', '1 2 3 4', '48°51°', 'https://example.com/48.85,2.29']) {
    assert.equal(Geo.parseCoordinates(text), null, text);
  }
});
