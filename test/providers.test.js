/**
 * Tests des fournisseurs : getUrl / parseUrl.
 * Objectif : détecter au plus tôt un changement de format d'URL chez un fournisseur.
 * Lancer avec : npm test
 */

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { PROVIDERS, MAP_ONLY_ATTRIBUTE, buildMapOnlyCss } = require('../src/providers.js');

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
    { lat: 0, lng: 0, zoom: 3 },                    // Origine
    // Régression : un 2nd nombre commençant par « 2 » perdait ce chiffre (séparateur [,%2C\s])
    { lat: 29.9792, lng: 31.1342, zoom: 16 },       // Gizeh (Yandex : ll=31.13,29.97)
    { lat: -26.2041, lng: 28.0473, zoom: 13 },      // Johannesburg (Apple : ll=-26.20,28.04)
    { lat: 22.3193, lng: 114.1694, zoom: 14 }       // Hong Kong
  ];

  for (const p of PROVIDERS) {
    const layers = p.supportsSatellite === false ? ['map'] : ['map', 'satellite'];
    for (const layer of layers) {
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

test('Google: Street View and photos are not read as a map', () => {
  const at = 'https://www.google.com/maps/@48.8583736,2.2922926';
  for (const end of ['3a,75y,30.5h,90t/data=!3m7!1e1!3m5!1sAbC!2e0', '3a,75y,90t/data=!3m8!1e2!3m6!1sAbC', '3a,75y,90t/data=!3m7!1e1!3m5!1sAbC!2e0!5m1!1e3']) {
    assert.equal(byId.google.parseUrl(`${at},${end}`), null, end);
  }
  const tilted = byId.google.parseUrl(`${at},850a,35y,12.3h,60.5t/data=!3m1!1e3`);
  assert.equal(tilted.layer, 'satellite');
  assert.ok(Math.abs(tilted.zoom - 16) < 0.1);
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
  test('getUrl porte toujours la couche, quel que soit le fournisseur (avec imagerie satellite)', () => {
    for (const p of PROVIDERS.filter((x) => x.supportsSatellite !== false)) {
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
    assert.equal(ok.ok, true);
    assert.equal(calls[0].center[0], -73); // MapLibre : [lng, lat]
    assert.equal(calls[0].center[1], 40);
    assert.equal(calls[0].zoom, 11);
  });

  test('Bing / MapLibre : cible placée au centre du PANNEAU, pas du conteneur sous la barre de recherche', () => {
    const calls = [];
    // Panneau 960×440 ; conteneur de carte sous une barre de 80 px : top 80, hauteur 360
    const ml = {
      easeTo: (o) => calls.push(o),
      jumpTo: () => { throw new Error('easeTo attendu'); },
      getZoom: () => 15,
      getContainer: () => ({ getBoundingClientRect: () => ({ left: 0, top: 80, width: 960, height: 360 }) })
    };
    const result = runInFakePage(byId.bing.applyViewScript({ lat: 40, lng: -73, zoom: 16 }), {
      __mmMap: ml,
      innerWidth: 960,
      innerHeight: 440,
      location: { href: 'https://www.bing.com/maps?cp=40~-73&lvl=16' }
    });
    // Centre du panneau y=220, centre du conteneur y=80+180=260 → offset de −40 px (vers le haut)
    assert.equal(calls[0].offset[0], 0);
    assert.equal(calls[0].offset[1], -40);
    assert.equal(calls[0].duration, 0);
    // Écart renvoyé à l'hôte pour corriger la position que Bing rapporte
    assert.equal(result.ok, true);
    assert.equal(result.offsetX, 0);
    assert.equal(result.offsetY, -40);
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

  const LOADED_URL = 'https://yandex.com/maps/?ll=2.330466%2C48.858400&z=16&l=map';
  const SHIFTED_URL = 'https://yandex.com/maps/?ll=2.334966%2C48.858400&z=16&l=map';

  // Exécute le script avec un faux document, une fausse page et des timers synchrones contrôlés.
  // Un clic sur le bouton simule le comportement de Yandex : l'URL se décale (centre recalculé).
  function runGuestScript(script, buttonLeft) {
    const intervals = [];
    const pushed = [];
    const events = [];
    const location = { href: LOADED_URL };
    let clicks = 0;
    const button = buttonLeft === null ? null : {
      getBoundingClientRect: () => ({ left: buttonLeft }),
      click: () => { clicks++; location.href = SHIFTED_URL; }
    };
    const ctx = vm.createContext({
      document: { querySelector: (sel) => (sel === '.sidebar-toggle-button' ? button : null) },
      location,
      history: { state: null, pushState: (st, title, url) => { pushed.push(url); location.href = url; } },
      PopStateEvent: function (type) { this.type = type; },
      dispatchEvent: (e) => events.push(e.type),
      setInterval: (fn) => { intervals.push(fn); return intervals.length; },
      clearInterval: (id) => { intervals[id - 1] = null; },
      setTimeout: (fn) => fn()
    });
    const result = vm.runInContext(script, ctx); // promesse du diagnostic renvoyé à l'hôte
    for (let i = 0; i < 40; i++) intervals.forEach((fn) => fn && fn());
    return { clicks, pushed, events, finalUrl: location.href, result };
  }

  test('Yandex : replie le volet ouvert une seule fois et rapporte les URL avant / après', async () => {
    const r = runGuestScript(byId.yandex.guestScript, 428);
    const info = await r.result;
    assert.equal(info.clicked, true);
    assert.equal(info.before, LOADED_URL);
    assert.equal(info.after, SHIFTED_URL);
    assert.equal(r.clicks, 1);
    // Plus de « retour arrière » simulé : le décalage est compensé à l'envoi par l'hôte
    assert.deepEqual(r.pushed, []);
    assert.deepEqual(r.events, []);
  });

  test('Yandex : le décalage mesuré sur ces URL vaut 210 px (valeur déclarée)', async () => {
    const Geo = require('../src/geo.js');
    const info = await runGuestScript(byId.yandex.guestScript, 428).result;
    const before = byId.yandex.parseUrl(info.before);
    const after = byId.yandex.parseUrl(info.after);
    assert.equal(Math.round(Geo.lngDeltaInPixels(before.lng, after.lng, before.zoom)), byId.yandex.urlCenterShiftPx);
  });

  test('Yandex : ne touche pas un volet déjà replié (le bouton le rouvrirait)', async () => {
    const r = runGuestScript(byId.yandex.guestScript, 8);
    assert.equal((await r.result).clicked, false);
    assert.equal(r.clicks, 0);
    assert.deepEqual(r.pushed, []);
  });

  test('Yandex : bouton absent → aucun clic, abandon après la fenêtre d\'essai', () => {
    const r = runGuestScript(byId.yandex.guestScript, null);
    assert.equal(r.clicks, 0);
  });
});

describe('Zoom décimal (F9)', () => {
  test('Google, Bing, Yandex : zoom au dixième conservé dans l\'URL et relu', () => {
    for (const id of ['google', 'bing', 'yandex']) {
      const p = byId[id];
      const url = p.getUrl(48.8584, 2.2945, 16.54, 'map');
      assert.equal(p.parseUrl(url).zoom, 16.5, `${id} : ${url}`);
    }
    assert.match(byId.google.getUrl(48.8584, 2.2945, 16.5, 'map'), /,16\.5z/);
    assert.match(byId.google.getUrl(48.8584, 2.2945, 16, 'map'), /,16z/); // pas de « 16.0z »
  });

  test('Apple : zoom entier dans l\'URL (le décimal passe par MapKit)', () => {
    assert.match(byId.apple.getUrl(48.8584, 2.2945, 16.5, 'map'), /&z=17&/);
  });
});

describe('OpenStreetMap (F4)', () => {
  const o = byId.osm;

  test('fragment #map=zoom/lat/lng', () => {
    assertView(o.parseUrl('https://www.openstreetmap.org/#map=17/48.85837/2.29448'),
      { lat: 48.85837, lng: 2.29448, zoom: 17, layer: 'map' });
  });

  test('fragment avec calques et longitude négative', () => {
    assertView(o.parseUrl('https://www.openstreetmap.org/#map=12/40.7580/-73.9855&layers=C'),
      { lat: 40.758, lng: -73.9855, zoom: 12 });
  });

  test('jamais de couche explicite : OSM ne fait pas basculer les autres cartes', () => {
    assert.equal(o.parseUrl(o.getUrl(48.8584, 2.2945, 16, 'satellite')).layerExplicit, false);
  });

  test("zoom entier dans l'URL", () => {
    assert.match(o.getUrl(48.8584, 2.2945, 16.5, 'map'), /#map=17\//);
  });

  test("même base d'URL d'une vue à l'autre : seul le fragment change (pas de rechargement)", () => {
    const a = o.getUrl(48.8584, 2.2945, 16, 'map');
    const b = o.getUrl(40.758, -73.9855, 12, 'map');
    assert.equal(a.split('#')[0], b.split('#')[0]);
  });
});

describe('Google Satellite : conversion distance → zoom calibrée (dépend de la taille du panneau)', () => {
  const { googleAltitudeK, GOOGLE_ALTITUDE_K } = require('../src/providers.js');
  const g = byId.google;
  // Panneau de grille (~440 px de haut) à Paris au zoom 16 : Google écrit environ 691 m
  const url = 'https://www.google.com/maps/@48.8584,2.2945,691m/data=!3m1!1e3?entry=ttu';

  test('sans calibrage, la constante par défaut donne ~16.3 (écart observé dans le journal)', () => {
    const p = g.parseUrl(url);
    assert.equal(p.altitude, 691);
    assert.equal(p.altitudeUnit, 'm');
    assert.ok(Math.abs(p.zoom - 16.3) < 0.05, `zoom = ${p.zoom}`);
  });

  test('après calibrage sur un écho connu (zoom 16 envoyé), la même URL redonne 16', () => {
    const K = googleAltitudeK(691, 16, 48.8584);
    assert.equal(g.parseUrl(url, { altitudeK: { m: K } }).zoom, 16);
    // un zoom ultérieur est lu avec la même constante : distance divisée par 2 = un cran de plus
    const closer = 'https://www.google.com/maps/@48.8584,2.2945,345.5m/data=!3m1!1e3';
    assert.equal(g.parseUrl(closer, { altitudeK: { m: K } }).zoom, 17);
  });

  test('chaque unité a sa propre constante (« a » non affectée par le calibrage de « m »)', () => {
    const K = googleAltitudeK(691, 16, 48.8584);
    const alt = 'https://www.google.com/maps/@48.8584,2.2945,850a,35y/data=!3m1!1e3';
    assert.equal(g.parseUrl(alt, { altitudeK: { m: K } }).zoom, g.parseUrl(alt).zoom);
    assert.ok(K < GOOGLE_ALTITUDE_K); // panneau plus petit que la fenêtre de calibrage d'origine
  });
});

describe('Google : zoom décimal en Plan, entier en Satellite', () => {
  const g = byId.google;
  test('capacité déclarée selon la couche', () => {
    assert.equal(g.fractionalZoom('map'), true);
    assert.equal(g.fractionalZoom('satellite'), false);
  });
  test("l'URL Satellite porte un zoom entier, l'URL Plan garde le décimal", () => {
    assert.match(g.getUrl(44.684569, 33.553176, 17.3, 'satellite'), /,17z\/data=/);
    assert.match(g.getUrl(44.684569, 33.553176, 17.3, 'map'), /,17\.3z\?/);
  });
});

test('mapOnly: every provider declares a map surface and keeps its attribution', () => {
  for (const p of PROVIDERS) {
    assert.ok(p.mapOnly && p.mapOnly.map, p.id);
    assert.ok(p.mapOnly.keep.length > 0, p.id);
  }
});

test('buildMapOnlyCss: rules depend on the attribute and on the presence of the map', () => {
  const css = buildMapOnlyCss({ map: '#m canvas', keep: ['.legal'], hitArea: '#m', collapse: ['header'], reveal: ['.legal'] });
  const rules = css.split('\n');
  assert.equal(rules.length, 4);
  for (const rule of rules) assert.ok(rule.startsWith(`html[${MAP_ONLY_ATTRIBUTE}]:has(#m canvas) `), rule);
  assert.match(rules[0], /:not\(:is\(#m canvas, \.legal, #m, #m canvas \*, \.legal \*\)\) \{ visibility: hidden !important; \}/);
  assert.match(rules[2], /:is\(header\) \{ display: none !important; \}/);
  assert.equal(buildMapOnlyCss({ map: 'canvas' }).split('\n').length, 2);
});

describe('Apple: panel margin and direct read', () => {
  const vm = require('node:vm');

  function createMap() {
    const map = {
      margin: { top: 0, right: 0, bottom: 276, left: 0 },
      element: { clientWidth: 1024 },
      center: { latitude: 48.8584, longitude: 2.2945 },
      region: { span: { longitudeDelta: 360 * 1024 / (256 * 2 ** 15) } },
      setPadding(p) { this.margin = p; return this; }
    };
    Object.defineProperty(Object.setPrototypeOf(map, {}), 'padding', { configurable: true, get() { return this.margin; }, set(p) { this.margin = p; } });
    return map;
  }
  const page = (map) => withWindow({
    mapkit: { maps: map ? [map] : [], Padding: function (top, right, bottom, left) { Object.assign(this, { top, right, bottom, left }); } },
    setInterval: (fn) => { for (let i = 0; i < 60; i++) setImmediate(fn); return 1; },
    clearInterval() {}
  });
  const withWindow = (globals) => {
    const ctx = vm.createContext(globals);
    ctx.window = ctx;
    return ctx;
  };

  test('the margin is removed and the site cannot set it again, by property or method', async () => {
    const map = createMap();
    const info = await vm.runInContext(byId.apple.guestScript, page(map));
    assert.equal(info.realign, true);
    assert.equal(map.margin.bottom, 0);
    map.padding = { bottom: 90 };
    map.setPadding({ bottom: 90 });
    assert.equal(map.margin.bottom, 0);
  });

  test('map never found: gives up without realigning', async () => {
    const info = await vm.runInContext(byId.apple.guestScript, page(null));
    assert.equal(info.realign, false);
  });

  test('readViewScript: center and zoom, null when there is no map', () => {
    const read = vm.runInContext(byId.apple.readViewScript, page(createMap()));
    assert.equal(read.lat, 48.8584);
    assert.ok(Math.abs(read.zoom - 15) < 1e-9);
    assert.equal(vm.runInContext(byId.apple.readViewScript, page(null)), null);
  });
});

test('mapOnly: Yandex targets the container shared by Plan and Satellite, Leaflet maps stay draggable', () => {
  assert.equal(byId.yandex.mapOnly.map, '.ymaps3x0--map');
  for (const id of ['osm', 'ign', 'esri', 'sentinel2']) assert.equal(byId[id].mapOnly.hitArea, '.leaflet-container', id);
});
