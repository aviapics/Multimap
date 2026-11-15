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

  // Zoom entier borné, pour les URL des fournisseurs
  const urlZoom = (zoom) => Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.round(zoom)));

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

  return { MAX_LAT, MIN_ZOOM, MAX_ZOOM, clampLat, wrapLng, clampZoom, urlZoom, normalizeView, lngDistance };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = MultiMapGeo;
}
