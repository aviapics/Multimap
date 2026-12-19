/**
 * MultiMap Desktop — Normalisation géographique commune (Q2)
 * Utilisé par providers.js et app.js (navigateur : global MultiMapGeo ; Node : require).
 */

const MultiMapGeo = (() => {
  const MAX_LAT = 85.0511; // limite de la projection Web Mercator
  const MIN_ZOOM = 2;
  const MAX_ZOOM = 20;

  const clampLat = (lat) => Math.max(-MAX_LAT, Math.min(MAX_LAT, lat));

  // Ramène une longitude dans [-180, 180). Une valeur déjà dans l'intervalle est renvoyée telle
  // quelle : la formule modulo introduit sinon des erreurs d'arrondi (2.2945 → 2.294499999999971).
  const wrapLng = (lng) => (lng >= -180 && lng < 180 ? lng : ((lng + 180) % 360 + 360) % 360 - 180);

  // Zoom borné, arrondi au dixième (précision conservée dans l'état)
  const clampZoom = (zoom) => Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.round(zoom * 10) / 10));

  // Zoom entier borné, pour les URL des fournisseurs qui n'acceptent que des entiers
  const urlZoom = (zoom) => Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.round(zoom)));

  // Zoom au dixième pour les fournisseurs qui acceptent un zoom décimal (F9) : 16 → 16, 16.54 → 16.5
  const urlZoomFine = (zoom) => Number(clampZoom(zoom).toFixed(1));

  // Normalise { lat, lng, zoom } ; un zoom absent ou invalide prend la valeur par défaut
  const normalizeView = ({ lat, lng, zoom }, defaultZoom = 16) => ({
    lat: clampLat(lat),
    lng: wrapLng(lng),
    zoom: clampZoom(Number.isFinite(zoom) && zoom > 0 ? zoom : defaultZoom)
  });

  // Same for a view displayed by a site, which can go beyond the common limits: clamping it here would
  // hide the difference. Never 0, which means "unknown zoom" in comparisons.
  const MIN_READ_ZOOM = 0.01;
  const MAX_READ_ZOOM = 24;
  const normalizeReading = (view) => ({
    ...normalizeView(view),
    zoom: Number.isFinite(view.zoom) ? Math.max(MIN_READ_ZOOM, Math.min(MAX_READ_ZOOM, view.zoom)) : 16
  });

  // Écart de longitude le plus court (franchissement du méridien 180° compris)
  const lngDistance = (a, b) => {
    const d = Math.abs(a - b) % 360;
    return d > 180 ? 360 - d : d;
  };

  /* ---------- Conversion pixels ↔ degrés de longitude (Web Mercator, tuiles de 256 px) ---------- */

  const degreesPerPixel = (zoom) => 360 / (256 * Math.pow(2, zoom));

  // Longitude décalée de px pixels vers l'est (px négatif : vers l'ouest)
  const shiftLngByPixels = (lng, px, zoom) => wrapLng(lng + px * degreesPerPixel(zoom));

  // Écart de longitude (b − a) exprimé en pixels au zoom donné
  const lngDeltaInPixels = (a, b, zoom) => {
    let d = b - a;
    if (d > 180) d -= 360;
    if (d < -180) d += 360;
    return d / degreesPerPixel(zoom);
  };

  // Ordonnée Web Mercator normalisée (0 = nord, 1 = sud) et réciproque
  const latToWorldY = (lat) => {
    const s = Math.sin(clampLat(lat) * Math.PI / 180);
    return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI);
  };
  const worldYToLat = (y) => 180 / Math.PI * Math.atan(Math.sinh(Math.PI - 2 * Math.PI * y));

  // Point situé (dx, dy) pixels plus loin à l'écran (dx > 0 : est, dy > 0 : sud), au zoom donné
  const shiftByPixels = ({ lat, lng }, dx, dy, zoom) => {
    const world = 256 * Math.pow(2, zoom);
    return {
      lat: clampLat(worldYToLat(latToWorldY(lat) + dy / world)),
      lng: wrapLng(lng + dx * 360 / world)
    };
  };

  /* ---------- Formats de copie des coordonnées (F7) ---------- */

  // Une coordonnée en degrés/minutes/secondes : 48°51'30.2"N
  const toDMS = (value, positive, negative) => {
    const abs = Math.abs(value);
    let deg = Math.floor(abs);
    let min = Math.floor((abs - deg) * 60);
    let sec = Math.round(((abs - deg) * 60 - min) * 60 * 10) / 10;
    if (sec >= 60) { sec = 0; min += 1; }
    if (min >= 60) { min = 0; deg += 1; }
    return `${deg}°${String(min).padStart(2, '0')}'${sec.toFixed(1).padStart(4, '0')}"${value < 0 ? negative : positive}`;
  };

  const formatDMS = (lat, lng) => `${toDMS(lat, 'N', 'S')} ${toDMS(lng, 'E', 'W')}`;

  const COPY_FORMATS = [
    { id: 'dd', label: 'Decimal (lat, lng)', format: (v) => `${v.lat.toFixed(6)}, ${v.lng.toFixed(6)}` },
    { id: 'dms', label: 'Degrees, minutes, seconds', format: (v) => formatDMS(v.lat, v.lng) },
    { id: 'google', label: 'Google Maps link', format: (v) => `https://www.google.com/maps/@${v.lat.toFixed(6)},${v.lng.toFixed(6)},${urlZoom(v.zoom)}z` },
    { id: 'osm', label: 'OpenStreetMap link', format: (v) => `https://www.openstreetmap.org/#map=${urlZoom(v.zoom)}/${v.lat.toFixed(6)}/${v.lng.toFixed(6)}` },
    { id: 'geo', label: 'geo: URI (mobile apps)', format: (v) => `geo:${v.lat.toFixed(6)},${v.lng.toFixed(6)}` }
  ];

  /* ---------- Coordinate parsing (search bar) ---------- */

  const NUM = '(\\d+(?:[.,]\\d+)?)';
  // Degrees, then optional minutes and seconds; symbols may be replaced by spaces
  const ANGLE = NUM + '(?:(?:\\s*°\\s*|\\s+)' + NUM + "(?:(?:\\s*'\\s*|\\s+)" + NUM + ')?)?\\s*[°\'"]?';
  // Same, but the degree sign is mandatory (no hemisphere letter to remove the ambiguity)
  const SIGNED_ANGLE = '([+-]?)' + NUM + '\\s*°(?:\\s*' + NUM + "(?:(?:\\s*'\\s*|\\s+)" + NUM + ')?\\s*[\'"]?)?';
  const HEMI = '([NSEWO])';
  const SEP = '\\s*[,;]?\\s*';
  const SUFFIX_RE = new RegExp('^' + ANGLE + '\\s*' + HEMI + SEP + ANGLE + '\\s*' + HEMI + '$');
  const PREFIX_RE = new RegExp('^' + HEMI + '\\s*' + ANGLE + SEP + HEMI + '\\s*' + ANGLE + '$');
  const SIGNED_RE = new RegExp('^' + SIGNED_ANGLE + '[,;\\s]+' + SIGNED_ANGLE + '$');

  const toNumber = (s) => parseFloat(s.replace(',', '.'));

  // Degrees/minutes/seconds strings to decimal degrees; NaN when inconsistent (60 min or more, 48.5°30'...)
  const angleToDecimal = (d, m, s) => {
    const isInteger = (v) => /^\d+$/.test(v);
    if (m !== undefined && !isInteger(d)) return NaN;
    if (s !== undefined && !isInteger(m)) return NaN;
    const min = m === undefined ? 0 : toNumber(m);
    const sec = s === undefined ? 0 : toNumber(s);
    if (min >= 60 || sec >= 60) return NaN;
    return toNumber(d) + min / 60 + sec / 3600;
  };

  // Two angles with hemisphere letters, in either order; O is the French "Ouest"
  const fromHemispheres = (a, hemiA, b, hemiB) => {
    const isLat = (h) => h === 'N' || h === 'S';
    if (isLat(hemiA) === isLat(hemiB)) return null;
    const signed = (v, h) => (h === 'N' || h === 'E' ? v : -v);
    const first = signed(a, hemiA);
    const second = signed(b, hemiB);
    return isLat(hemiA) ? { lat: first, lng: second } : { lat: second, lng: first };
  };

  // Links and URIs, including those produced by COPY_FORMATS
  const parseCoordinateLink = (text) => {
    const n = '(-?\\d+(?:\\.\\d+)?)';
    const result = (lat, lng, zoom) => {
      const view = { lat: Number(lat), lng: Number(lng) };
      if (Number(zoom) > 0) view.zoom = Number(zoom);
      return view;
    };
    let m = text.match(new RegExp('^geo:' + n + ',' + n + '(?:[,;?].*)?$', 'i'));
    if (m) return result(m[1], m[2], (text.match(/[?&]z=(\d+(?:\.\d+)?)/) || [])[1]);
    if (!/^https?:\/\//i.test(text)) return null;
    m = text.match(new RegExp('#map=(\\d+(?:\\.\\d+)?)/' + n + '/' + n));
    if (m) return result(m[2], m[3], m[1]);
    const view = text.match(new RegExp('/@' + n + ',' + n + '(?:,(\\d+(?:\\.\\d+)?)z)?'));
    // Google place links: !3d/!4d is the place itself, @ only the center of the view
    const pin = text.match(new RegExp('!3d' + n + '!4d' + n));
    if (pin) return result(pin[1], pin[2], view && view[3]);
    return view ? result(view[1], view[2], view[3]) : null;
  };

  /**
   * Parses coordinates typed or pasted by the user; returns { lat, lng[, zoom] } or null.
   * Ranges are not checked, so that the caller can report out-of-range values.
   *   Decimal:     48.8584, 2.2945 | 48,8584 2,2945 | 48,8584; 2,2945 | 48,8584, 2,2945
   *   Hemispheres: 48.8584 N, 2.2945 E | N48.8584 E2.2945
   *   DMS / DDM:   48°51'30.2"N 2°17'40.2"E | 48 51 30.2 N 2 17 40.2 E | 48°51.504'N 2°17.67'E
   *   Links:       geo: URI, Google Maps and OpenStreetMap URLs
   */
  const parseCoordinates = (input) => {
    const raw = String(input).trim();
    const link = parseCoordinateLink(raw);
    if (link) return link;

    const text = raw
      .replace(/[−–]/g, '-')
      .replace(/º/g, '°')
      .replace(/[′’‘´]/g, "'")
      .replace(/[″“”]|''/g, '"')
      .replace(/^[([]\s*(.*?)\s*[)\]]$/, '$1')
      .toUpperCase();

    let m = text.match(/^([+-]?\d+(?:\.\d+)?)\s*[,;\s]\s*([+-]?\d+(?:\.\d+)?)$/)
      || text.match(/^([+-]?\d+(?:,\d+)?)(?:\s*[;\s]\s*|\s*,\s+)([+-]?\d+(?:,\d+)?)$/);
    if (m) return { lat: toNumber(m[1]), lng: toNumber(m[2]) };

    let coords = null;
    if ((m = text.match(SUFFIX_RE))) {
      coords = fromHemispheres(angleToDecimal(m[1], m[2], m[3]), m[4], angleToDecimal(m[5], m[6], m[7]), m[8]);
    } else if ((m = text.match(PREFIX_RE))) {
      coords = fromHemispheres(angleToDecimal(m[2], m[3], m[4]), m[1], angleToDecimal(m[6], m[7], m[8]), m[5]);
    } else if ((m = text.match(SIGNED_RE))) {
      const signed = (sign, v) => (sign === '-' ? -v : v);
      coords = {
        lat: signed(m[1], angleToDecimal(m[2], m[3], m[4])),
        lng: signed(m[5], angleToDecimal(m[6], m[7], m[8]))
      };
    }
    return coords && Number.isFinite(coords.lat) && Number.isFinite(coords.lng) ? coords : null;
  };

  /* ---------- Favoris ↔ GeoJSON (F5) ---------- */

  // Repères → FeatureCollection de points (GeoJSON : coordonnées [lng, lat])
  const bookmarksToGeoJSON = (bookmarks) => ({
    type: 'FeatureCollection',
    features: bookmarks.map((b) => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [b.lng, b.lat] },
      properties: { name: b.name, zoom: b.zoom }
    }))
  });

  // GeoJSON (FeatureCollection, Feature isolée ou tableau de Features) → repères valides.
  // Seuls les points sont retenus ; nom via properties.name / title, zoom via properties.zoom.
  const geoJSONToBookmarks = (data) => {
    const features = Array.isArray(data) ? data
      : data && data.type === 'FeatureCollection' && Array.isArray(data.features) ? data.features
        : data && data.type === 'Feature' ? [data]
          : [];
    const result = [];
    for (const f of features) {
      const g = f && f.geometry;
      if (!g || g.type !== 'Point' || !Array.isArray(g.coordinates)) continue;
      const [lng, lat] = g.coordinates.map(Number);
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) continue;
      const props = f.properties || {};
      const rawName = typeof props.name === 'string' ? props.name : typeof props.title === 'string' ? props.title : '';
      const zoom = Number(props.zoom);
      result.push({
        name: rawName.trim().slice(0, 80) || `Bookmark ${lat.toFixed(3)}, ${lng.toFixed(3)}`,
        lat: clampLat(lat),
        lng: wrapLng(lng),
        zoom: clampZoom(Number.isFinite(zoom) && zoom > 0 ? zoom : 16)
      });
    }
    return result;
  };

  return {
    MAX_LAT, MIN_ZOOM, MAX_ZOOM, clampLat, wrapLng, clampZoom, urlZoom, urlZoomFine, normalizeView, normalizeReading, MIN_READ_ZOOM, MAX_READ_ZOOM, lngDistance,
    degreesPerPixel, shiftLngByPixels, lngDeltaInPixels, shiftByPixels,
    formatDMS, COPY_FORMATS, parseCoordinates, bookmarksToGeoJSON, geoJSONToBookmarks
  };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = MultiMapGeo;
}
