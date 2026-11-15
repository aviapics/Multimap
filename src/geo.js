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
    { id: 'dd', label: 'Décimal (lat, lng)', format: (v) => `${v.lat.toFixed(6)}, ${v.lng.toFixed(6)}` },
    { id: 'dms', label: 'Degrés, minutes, secondes', format: (v) => formatDMS(v.lat, v.lng) },
    { id: 'google', label: 'Lien Google Maps', format: (v) => `https://www.google.com/maps/@${v.lat.toFixed(6)},${v.lng.toFixed(6)},${urlZoom(v.zoom)}z` },
    { id: 'osm', label: 'Lien OpenStreetMap', format: (v) => `https://www.openstreetmap.org/#map=${urlZoom(v.zoom)}/${v.lat.toFixed(6)}/${v.lng.toFixed(6)}` },
    { id: 'geo', label: 'URI geo: (applications mobiles)', format: (v) => `geo:${v.lat.toFixed(6)},${v.lng.toFixed(6)}` }
  ];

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
        name: rawName.trim().slice(0, 80) || `Repère ${lat.toFixed(3)}, ${lng.toFixed(3)}`,
        lat: clampLat(lat),
        lng: wrapLng(lng),
        zoom: clampZoom(Number.isFinite(zoom) && zoom > 0 ? zoom : 16)
      });
    }
    return result;
  };

  return {
    MAX_LAT, MIN_ZOOM, MAX_ZOOM, clampLat, wrapLng, clampZoom, urlZoom, urlZoomFine, normalizeView, lngDistance,
    degreesPerPixel, shiftLngByPixels, lngDeltaInPixels, shiftByPixels,
    formatDMS, COPY_FORMATS, bookmarksToGeoJSON, geoJSONToBookmarks
  };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = MultiMapGeo;
}
