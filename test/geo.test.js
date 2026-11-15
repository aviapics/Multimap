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
