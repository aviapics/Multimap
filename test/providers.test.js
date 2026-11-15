/**
 * Tests des fournisseurs : getUrl / parseUrl.
 * Objectif : détecter au plus tôt un changement de format d'URL chez un fournisseur.
 * Lancer avec : npm test
 */

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { PROVIDERS } = require('../src/providers.js');

const byId = Object.fromEntries(PROVIDERS.map((p) => [p.id, p]));

// getUrl arrondit à 6 décimales (~0,1 m) et le zoom à l'entier
const COORD_EPS = 1e-6;

function assertView(actual, expected, label = '') {
  assert.ok(actual, `${label} : parseUrl a renvoyé null`);
  assert.ok(Math.abs(actual.lat - expected.lat) <= COORD_EPS, `${label} : lat ${actual.lat} ≠ ${expected.lat}`);
  assert.ok(Math.abs(actual.lng - expected.lng) <= COORD_EPS, `${label} : lng ${actual.lng} ≠ ${expected.lng}`);
  if (expected.zoom !== undefined) {
    const tol = expected.zoomTol ?? 0;
    assert.ok(Math.abs(actual.zoom - expected.zoom) <= tol, `${label} : zoom ${actual.zoom} ≠ ${expected.zoom}`);
  }
  if (expected.layer !== undefined) {
    assert.equal(actual.layer, expected.layer, `${label} : couche`);
  }
}

describe('Aller-retour parseUrl(getUrl(v)) ≈ v', () => {
  const views = [
    { lat: 48.8584, lng: 2.2945, zoom: 16 },        // Paris
    { lat: -33.856784, lng: 151.215297, zoom: 12 }, // Sydney (hémisphère sud, longitude est)
    { lat: 40.758, lng: -73.9855, zoom: 18 },       // New York (longitude ouest)
    { lat: 64.1466, lng: -21.9426, zoom: 5 },       // Reykjavik (faible zoom)
    { lat: 0, lng: 0, zoom: 3 }                     // Origine
  ];

  for (const p of PROVIDERS) {
    for (const layer of ['map', 'satellite']) {
      test(`${p.id} / ${layer}`, () => {
        for (const v of views) {
          const url = p.getUrl(v.lat, v.lng, v.zoom, layer);
          assertView(p.parseUrl(url), { ...v, layer }, `${p.id} ${url}`);
        }
      });
    }
  }
});

describe('Normalisation', () => {
  for (const p of PROVIDERS) {
    test(`${p.id} : longitude hors plage ramenée dans [-180, 180)`, () => {
      const parsed = p.parseUrl(p.getUrl(10, 190, 10, 'map'));
      assert.ok(parsed);
      assert.ok(Math.abs(parsed.lng - -170) <= COORD_EPS, `lng = ${parsed.lng}`);
    });

    test(`${p.id} : latitude bornée à ±85.0511 (Web Mercator)`, () => {
      const parsed = p.parseUrl(p.getUrl(89, 0, 10, 'map'));
      assert.ok(parsed);
      assert.ok(parsed.lat <= 85.0511, `lat = ${parsed.lat}`);
    });

    test(`${p.id} : URL sans coordonnées → null`, () => {
      assert.equal(p.parseUrl('https://example.com/'), null);
    });
  }
});

describe('Google : formats d\'URL réels', () => {
  const g = byId.google;

  test('plan avec zoom en z', () => {
    assertView(g.parseUrl('https://www.google.com/maps/@48.8583701,2.2944813,17z?entry=ttu'),
      { lat: 48.8583701, lng: 2.2944813, zoom: 17, layer: 'map' });
  });

  test('zoom fractionnaire', () => {
    assertView(g.parseUrl('https://www.google.com/maps/@48.8583701,2.2944813,16.5z?entry=ttu'),
      { lat: 48.8583701, lng: 2.2944813, zoom: 16.5 });
  });

  test('satellite avec altitude en a (850a ≈ zoom 16 à Paris)', () => {
    assertView(g.parseUrl('https://www.google.com/maps/@48.8584,2.2945,850a,35y,0h,0t/data=!3m1!1e3?entry=ttu'),
      { lat: 48.8584, lng: 2.2945, zoom: 16, zoomTol: 0.15, layer: 'satellite' });
  });

  test('satellite avec altitude en m', () => {
    const parsed = g.parseUrl('https://www.google.com/maps/@48.8584,2.2945,1500m/data=!3m1!1e3?entry=ttu');
    assertView(parsed, { lat: 48.8584, lng: 2.2945, layer: 'satellite' });
    assert.ok(parsed.zoom > 14 && parsed.zoom < 16, `zoom = ${parsed.zoom}`);
  });

  test('sans zoom explicite → zoom par défaut', () => {
    assertView(g.parseUrl('https://www.google.com/maps/@48.8584,2.2945/data=!3m1!1e3'),
      { lat: 48.8584, lng: 2.2945, zoom: 16, layer: 'satellite' });
  });

  test('fiche lieu : les coordonnées @ priment sur !3d/!4d', () => {
    const url = 'https://www.google.com/maps/place/Tour+Eiffel/@48.8583701,2.2919064,17z/data=!3m1!4b1!4m6!3m5!1s0x47e66e2964e34e2d:0x8ddca9ee380ef7e0!8m2!3d48.8583701!4d2.2944813';
    assertView(g.parseUrl(url), { lat: 48.8583701, lng: 2.2919064, zoom: 17 });
  });

  test('repli !3d/!4d quand il n\'y a pas de @', () => {
    const url = 'https://www.google.com/maps/place/Tour+Eiffel/data=!4m6!3m5!1s0x0:0x0!8m2!3d48.8583701!4d2.2944813';
    assertView(g.parseUrl(url), { lat: 48.8583701, lng: 2.2944813 });
  });
});

describe('Bing : formats d\'URL réels', () => {
  const b = byId.bing;

  test('cp avec ~ encodé (%7E)', () => {
    assertView(b.parseUrl('https://www.bing.com/maps?cp=48.858400%7E2.294500&lvl=16.0&style=r'),
      { lat: 48.8584, lng: 2.2945, zoom: 16, layer: 'map' });
  });

  test('styles aériens a, h, b → satellite', () => {
    for (const s of ['a', 'h', 'b']) {
      assert.equal(b.parseUrl(`https://www.bing.com/maps?cp=48.8584~2.2945&lvl=15&style=${s}`).layer, 'satellite', s);
    }
  });

  test('zoom fractionnaire', () => {
    assertView(b.parseUrl('https://www.bing.com/maps?cp=48.8584~2.2945&lvl=15.4'),
      { lat: 48.8584, lng: 2.2945, zoom: 15.4 });
  });
});

describe('Apple : formats d\'URL réels', () => {
  const a = byId.apple;

  test('ll + z + t=k', () => {
    assertView(a.parseUrl('https://maps.apple.com/?ll=48.858400,2.294500&z=16&t=k'),
      { lat: 48.8584, lng: 2.2945, zoom: 16, layer: 'satellite' });
  });

  test('center encodé (%2C)', () => {
    assertView(a.parseUrl('https://maps.apple.com/?center=48.8584%2C2.2945&z=15'),
      { lat: 48.8584, lng: 2.2945, zoom: 15, layer: 'map' });
  });

  test('t=h (hybride) → satellite', () => {
    assert.equal(a.parseUrl('https://maps.apple.com/?ll=48.8584,2.2945&z=16&t=h').layer, 'satellite');
  });
});

describe('Yandex : formats d\'URL réels', () => {
  const y = byId.yandex;

  test('ll inversé (longitude, latitude)', () => {
    assertView(y.parseUrl('https://yandex.com/maps/?ll=2.294500%2C48.858400&z=16&l=map'),
      { lat: 48.8584, lng: 2.2945, zoom: 16, layer: 'map' });
  });

  test('chemin avec ville + satellite hybride', () => {
    assertView(y.parseUrl('https://yandex.com/maps/10502/paris/?l=sat%2Cskl&ll=2.294500%2C48.858400&z=17'),
      { lat: 48.8584, lng: 2.2945, zoom: 17, layer: 'satellite' });
  });

  test('zoom fractionnaire', () => {
    assertView(y.parseUrl('https://yandex.ru/maps/?ll=37.617635%2C55.755814&z=12.5'),
      { lat: 55.755814, lng: 37.617635, zoom: 12.5 });
  });
});

describe('Couche explicite ou par défaut (layerExplicit)', () => {
  test('getUrl porte toujours la couche, quel que soit le fournisseur', () => {
    for (const p of PROVIDERS) {
      for (const layer of ['map', 'satellite']) {
        const parsed = p.parseUrl(p.getUrl(48.8584, 2.2945, 16, layer));
        assert.equal(parsed.layerExplicit, true, `${p.id} / ${layer}`);
        assert.equal(parsed.layer, layer, `${p.id} / ${layer}`);
      }
    }
  });

  test('Bing sans style= → couche non explicite', () => {
    assert.equal(byId.bing.parseUrl('https://www.bing.com/maps?cp=48.8584~2.2945&lvl=16').layerExplicit, false);
  });

  test('Apple sans t= → couche non explicite', () => {
    assert.equal(byId.apple.parseUrl('https://maps.apple.com/?ll=48.8584,2.2945&z=16').layerExplicit, false);
  });

  test('Yandex sans l= → couche non explicite', () => {
    assert.equal(byId.yandex.parseUrl('https://yandex.com/maps/?ll=2.2945%2C48.8584&z=16').layerExplicit, false);
  });

  test('Yandex : satellite reconnu quel que soit l\'ordre des calques (skl,sat)', () => {
    const parsed = byId.yandex.parseUrl('https://yandex.com/maps/?ll=2.2945%2C48.8584&z=16&l=skl%2Csat');
    assert.equal(parsed.layer, 'satellite');
    assert.equal(parsed.layerExplicit, true);
  });

  test('Google : absence de !1e3 = Plan, considéré comme explicite', () => {
    const parsed = byId.google.parseUrl('https://www.google.com/maps/@48.8584,2.2945,16z');
    assert.equal(parsed.layer, 'map');
    assert.equal(parsed.layerExplicit, true);
  });
});

describe('applyViewScript (sync sans rechargement, P1)', () => {
  const vm = require('node:vm');
  const view = { lat: 48.8584, lng: 2.2945, zoom: 16 };

  // Exécute le script dans un contexte isolé où `window` est l'objet global
  function runInFakePage(script, globals, setup) {
    const ctx = vm.createContext({ ...globals });
    ctx.window = ctx;
    if (setup) setup(ctx);
    return vm.runInContext(script, ctx);
  }

  test('Google n\'a pas de chemin sans rechargement', () => {
    assert.equal(byId.google.applyViewScript, undefined);
  });

  test('Bing : trouve l\'objet carte exposé et appelle setView', () => {
    const calls = [];
    const fakeMap = { setView: (o) => calls.push(o), getCenter: () => ({}) };
    function Location(lat, lng) { this.latitude = lat; this.longitude = lng; }
    const ok = runInFakePage(byId.bing.applyViewScript(view), {
      Microsoft: { Maps: { Location } },
      someGlobal: 42,
      bingMap: fakeMap
    });
    assert.equal(ok, true);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].center.latitude, view.lat);
    assert.equal(calls[0].center.longitude, view.lng);
    assert.equal(calls[0].zoom, 16);
    assert.equal(calls[0].animate, false);
  });

  test('Bing / MapLibre : jumpTo avec le décalage de zoom mesuré (lvl 16 ↔ zoom MapLibre 15)', () => {
    const calls = [];
    const ml = { jumpTo: (o) => calls.push(o), getZoom: () => 15 };
    const ok = runInFakePage(byId.bing.applyViewScript({ lat: 40, lng: -73, zoom: 12 }), {
      __mmMap: ml,
      location: { href: 'https://www.bing.com/maps?cp=48.8584~2.2945&lvl=16.0&style=r' }
    });
    assert.equal(ok, true);
    assert.equal(calls[0].center[0], -73); // MapLibre : [lng, lat]
    assert.equal(calls[0].center[1], 40);
    assert.equal(calls[0].zoom, 11);
  });

  test('Bing / MapLibre : pas de décalage si lvl et zoom MapLibre coïncident', () => {
    const calls = [];
    const ml = { jumpTo: (o) => calls.push(o), getZoom: () => 16 };
    runInFakePage(byId.bing.applyViewScript({ lat: 40, lng: -73, zoom: 12 }), {
      __mmMap: ml,
      location: { href: 'https://www.bing.com/maps?cp=48.8584~2.2945&lvl=16&style=r' }
    });
    assert.equal(calls[0].zoom, 12);
  });

  test('Bing / MapLibre : décalage aberrant ou URL sans lvl → décalage par défaut de 1', () => {
    const calls = [];
    const ml = { jumpTo: (o) => calls.push(o), getZoom: () => 3 };
    runInFakePage(byId.bing.applyViewScript({ lat: 40, lng: -73, zoom: 12 }), {
      __mmMap: ml,
      location: { href: 'https://www.bing.com/maps?cp=48.8584~2.2945&lvl=16' }
    });
    runInFakePage(byId.bing.applyViewScript({ lat: 40, lng: -73, zoom: 12 }), {
      __mmMap: ml,
      location: { href: 'https://www.bing.com/maps' }
    });
    assert.equal(calls[0].zoom, 11);
    assert.equal(calls[1].zoom, 11);
  });

  test('Bing : renvoie false sans Microsoft.Maps (repli URL)', () => {
    assert.equal(runInFakePage(byId.bing.applyViewScript(view), {}), false);
  });

  test('Bing : une propriété de window qui lève une exception est ignorée', () => {
    const ok = runInFakePage(byId.bing.applyViewScript(view), { Microsoft: { Maps: { Location: function () {} } } }, (ctx) => {
      // Getter piégé placé AVANT l'objet carte dans l'ordre d'énumération
      Object.defineProperty(ctx, 'trap', { enumerable: true, get() { throw new Error('piège'); } });
      ctx.map = { setView() {}, getCenter() {} };
    });
    assert.equal(ok, true);
  });

  test('Apple : appelle setRegionAnimated avec une emprise cohérente avec le zoom', () => {
    let region = null;
    function Coordinate(lat, lng) { this.latitude = lat; this.longitude = lng; }
    function CoordinateSpan(latDelta, lngDelta) { this.latitudeDelta = latDelta; this.longitudeDelta = lngDelta; }
    function CoordinateRegion(center, span) { this.center = center; this.span = span; }
    const map = { element: { clientWidth: 1024, clientHeight: 512 }, setRegionAnimated: (r, animate) => { region = r; region.animate = animate; } };
    const ok = runInFakePage(byId.apple.applyViewScript(view), {
      mapkit: { maps: [map], Coordinate, CoordinateSpan, CoordinateRegion }
    });
    assert.equal(ok, true);
    assert.equal(region.center.latitude, view.lat);
    assert.equal(region.animate, false);
    // 1024 px à zoom 16 : 360 * 1024 / (256 * 65536) ≈ 0.02197°
    assert.ok(Math.abs(region.span.longitudeDelta - 360 * 1024 / (256 * 65536)) < 1e-9);
  });

  test('Apple : renvoie false sans mapkit (repli URL)', () => {
    assert.equal(runInFakePage(byId.apple.applyViewScript(view), {}), false);
  });

  test('Yandex : appelle setCenter([lat, lng], zoom) sans animation', () => {
    const calls = [];
    const fakeMap = { setCenter: (...a) => calls.push(a), getZoom: () => 10, getCenter: () => [0, 0] };
    const ok = runInFakePage(byId.yandex.applyViewScript(view), { ymapInstance: fakeMap });
    assert.equal(ok, true);
    assert.equal(calls[0][0][0], view.lat);
    assert.equal(calls[0][0][1], view.lng);
    assert.equal(calls[0][1], 16);
    assert.equal(calls[0][2].duration, 0);
  });

  test('Yandex : renvoie false sans objet carte (repli URL)', () => {
    assert.equal(runInFakePage(byId.yandex.applyViewScript(view), { foo: {} }), false);
  });
});

describe('guestScript (scripts exécutés à chaque chargement)', () => {
  const vm = require('node:vm');

  // Exécute le script avec un faux document et des timers synchrones contrôlés
  function runGuestScript(script, button) {
    const intervals = [];
    const ctx = vm.createContext({
      document: { querySelector: (sel) => (sel === '.sidebar-toggle-button' ? button : null) },
      setInterval: (fn) => { intervals.push(fn); return intervals.length; },
      clearInterval: (id) => { intervals[id - 1] = null; }
    });
    vm.runInContext(script, ctx);
    for (let i = 0; i < 30; i++) intervals.forEach((fn) => fn && fn());
  }

  test('Yandex : replie le volet ouvert (bouton loin du bord gauche), une seule fois', () => {
    let clicks = 0;
    runGuestScript(byId.yandex.guestScript, { getBoundingClientRect: () => ({ left: 428 }), click: () => clicks++ });
    assert.equal(clicks, 1);
  });

  test('Yandex : ne touche pas un volet déjà replié (le bouton le rouvrirait)', () => {
    let clicks = 0;
    runGuestScript(byId.yandex.guestScript, { getBoundingClientRect: () => ({ left: 8 }), click: () => clicks++ });
    assert.equal(clicks, 0);
  });

  test('Yandex : bouton absent → aucun clic, abandon après la fenêtre d\'essai', () => {
    assert.doesNotThrow(() => runGuestScript(byId.yandex.guestScript, null));
  });
});
