/**
 * MultiMap Desktop — NASA FIRMS active fires overlay: tile geometry.
 * Used by app.js (browser: global MultiMapFires; Node: require).
 *
 * The FIRMS tiles need no key but use the geographic projection (EPSG:4326, 512 px tiles,
 * 2^(z+1) columns by 2^z rows), whereas every map of the app is in Web Mercator. Longitudes match
 * linearly; latitudes do not, so each tile is drawn in horizontal strips, thin enough for the
 * error to stay below a pixel.
 */

const MultiMapFires = (() => {
  const BASE_URL = 'https://firms.modaps.eosdis.nasa.gov/mapserver/wmts/fires';
  const TILE_SIZE = 512;
  const MAX_TILE_ZOOM = 12; // deeper levels do not exist: tiles are enlarged
  const MAX_ERROR_PX = 0.5;

  // Period ids, as they appear in the tile URLs
  const PERIODS = [
    { id: 'off', label: 'Off' },
    { id: '24hrs', label: '24 h' },
    { id: '7days', label: '7 days' }
  ];

  // Same horizontal resolution as the map: 512 * 2^(z+1) px = 256 * 2^zoom px for 360°
  const tileZoom = (zoom) => Math.max(0, Math.min(MAX_TILE_ZOOM, Math.round(zoom) - 2));

  // Number of strips of a tile whose farthest latitude from the equator is maxLat. The error of a
  // linear interpolation grows with the square of the strip height and with sec(lat) * tan(lat).
  const stripCount = (z, zoom, maxLat) => {
    const phi = Math.min(84, maxLat) * Math.PI / 180;
    const tileRad = Math.PI / Math.pow(2, z);
    const worldPx = 256 * Math.pow(2, zoom);
    const errorPx = (tileRad * tileRad / 8) * (Math.tan(phi) / Math.cos(phi)) * worldPx / (2 * Math.PI);
    return Math.max(1, Math.min(128, Math.ceil(Math.sqrt(errorPx / MAX_ERROR_PX))));
  };

  const worldY = (lat) => {
    const s = Math.sin(Math.max(-85.0511, Math.min(85.0511, lat)) * Math.PI / 180);
    return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI);
  };

  const tileUrl = (period, { z, row, col }) => `${BASE_URL}/${period}/${z}/${row}/${col}`;

  /**
   * Tiles covering a pane centered on { lat, lng } at the given zoom, with their screen position:
   * [{ z, row, col, x, width, strips: [{ sy, sh, y, height }] }], sy / sh being source pixels.
   */
  function tilesForView({ lat, lng, zoom, width, height }) {
    if (!(width > 0 && height > 0)) return [];
    const world = 256 * Math.pow(2, zoom);
    const z = tileZoom(zoom);
    const cols = Math.pow(2, z + 1);
    const rows = Math.pow(2, z);
    const tileWidth = world / cols;
    const left = (lng + 180) / 360 * world - width / 2;
    const top = worldY(lat) * world - height / 2;
    const screenY = (latitude) => worldY(latitude) * world - top;

    const tiles = [];
    for (let row = 0; row < rows; row++) {
      const north = 90 - row * 180 / rows;
      const south = north - 180 / rows;
      if (screenY(south) <= 0) continue;
      if (screenY(north) >= height) break;

      const strips = stripCount(z, zoom, Math.max(Math.abs(north), Math.abs(south)));
      const parts = [];
      for (let i = 0; i < strips; i++) {
        const y = screenY(north - i * 180 / rows / strips);
        const bottom = screenY(north - (i + 1) * 180 / rows / strips);
        if (bottom <= 0 || y >= height || bottom <= y) continue;
        parts.push({ sy: i * TILE_SIZE / strips, sh: TILE_SIZE / strips, y, height: bottom - y });
      }
      if (parts.length === 0) continue;

      for (let c = Math.floor(left / tileWidth); c * tileWidth < left + width; c++) {
        // Beyond the 180° meridian, the same columns are repeated
        const col = ((c % cols) + cols) % cols;
        tiles.push({ z, row, col, x: c * tileWidth - left, width: tileWidth, strips: parts });
      }
    }
    return tiles;
  }

  return { PERIODS, TILE_SIZE, MAX_TILE_ZOOM, tileZoom, stripCount, tileUrl, tilesForView };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = MultiMapFires;
}
