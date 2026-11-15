/**
 * MultiMap Desktop — Définition des Fournisseurs Cartographiques
 * Chaque fournisseur définit ses templates d'URL, ses expressions régulières de parsing
 * et ses paramètres pour les vues Plan et Satellite.
 *
 * parseUrl renvoie { lat, lng, zoom, layer, layerExplicit } ; layerExplicit vaut false quand
 * l'URL ne porte pas le paramètre de couche (la couche renvoyée n'est alors qu'une valeur par défaut).
 */

/*
 * applyViewScript(view) (optionnel) : renvoie un script exécuté dans la page de la carte
 * (webview.executeJavaScript) pour la déplacer SANS rechargement. Le script renvoie true en cas
 * de succès, false sinon ; l'hôte retombe alors sur la navigation par URL (rechargement).
 * view = { lat, lng, zoom } (zoom entier). La couche n'est jamais appliquée par ce chemin :
 * un changement de couche passe toujours par l'URL.
 */

// Recherche (et mise en cache dans window.__mmMap) d'un objet carte exposé dans la page,
// reconnu par ses méthodes. Chaque propriété de window est lue sous try (getters piégés).
function findMapObjectSnippet(predicate) {
  return `
    const isMap = ${predicate};
    let map = window.__mmMap;
    if (!isMap(map)) {
      map = null;
      for (const k in window) {
        try { if (isMap(window[k])) { map = window[k]; break; } } catch (e) {}
      }
      window.__mmMap = map;
    }`;
}

const PROVIDERS = [
  {
    id: 'google',
    name: 'Google Maps',
    icon: '🗺️',
    color: '#4285F4',
    badge: 'Google',
    defaultUrl: 'https://www.google.com/maps/@48.8584,2.2945,16z?entry=ttu',
    getUrl: (lat, lng, zoom, layer) => {
      const z = Math.round(zoom);
      if (layer === 'satellite') {
        // Force explicitement l'imagerie satellite orthophoto 2D
        return `https://www.google.com/maps/@${lat.toFixed(6)},${lng.toFixed(6)},${z}z/data=!3m2!1e3!4b1?entry=ttu`;
      } else {
        // Vue Plan vectoriel standard
        return `https://www.google.com/maps/@${lat.toFixed(6)},${lng.toFixed(6)},${z}z?entry=ttu`;
      }
    },
    parseUrl: (url) => {
      // Détection de la couche Satellite
      const isSat = url.includes('!1e3') || url.includes('t=k') || url.includes('t=h');

      // Extraction des coordonnées après le symbole @
      // Couvre:
      // - Mode Plan: @48.8584,2.2945,16z
      // - Mode Satellite Altitude: @48.8584,2.2945,850a,35y,0h,0t/data=!3m2!1e3!4b1
      // - Mode Satellite Mètres: @48.8584,2.2945,1500m/data=!3m2!1e3!4b1
      // - Sans zoom explicite: @48.8584,2.2945/data=...
      const atMatch = url.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)(?:,([^\s?#/]+))?/);
      if (atMatch) {
        const lat = parseFloat(atMatch[1]);
        const lng = parseFloat(atMatch[2]);
        let zoom = 16;

        if (atMatch[3]) {
          const param = atMatch[3];

          // 1. Zoom classique avec 'z' (ex: 16z ou 16.5z)
          const zMatch = param.match(/^(\d+(?:\.\d+)?)z/);
          if (zMatch) {
            zoom = parseFloat(zMatch[1]);
          } else {
            // 2. Altitude en mètres avec 'a' ou 'm' (ex: 850a ou 1500m)
            const altMatch = param.match(/^(\d+(?:\.\d+)?)[am]/);
            if (altMatch) {
              const alt = parseFloat(altMatch[1]);
              if (alt > 0) {
                const safeLat = Math.max(-85, Math.min(85, lat));
                const latRad = safeLat * (Math.PI / 180);
                const cosLat = Math.max(0.08, Math.cos(latRad));
                // Constante calibrée avec précision pour la caméra Google Maps (850m = zoom 16.0 à 48.85°)
                const C = 84670000;
                zoom = Math.log2((C * cosLat) / alt);
                zoom = Math.max(2, Math.min(20, Math.round(zoom * 10) / 10));
              }
            } else {
              // 3. Simple nombre de zoom sans suffixe
              const numMatch = param.match(/^(\d+(?:\.\d+)?)/);
              if (numMatch) {
                const val = parseFloat(numMatch[1]);
                if (val >= 1 && val <= 23) {
                  zoom = val;
                }
              }
            }
          }
        }

        const clampedLat = Math.max(-85.0511, Math.min(85.0511, lat));
        const clampedLng = ((lng + 180) % 360 + 360) % 360 - 180;
        const clampedZoom = Math.max(2, Math.min(20, Math.round(zoom * 10) / 10));

        return {
          lat: clampedLat,
          lng: clampedLng,
          zoom: clampedZoom,
          layer: isSat ? 'satellite' : 'map',
          layerExplicit: true
        };
      }

      // Repli: Coordonnées dans les paramètres protobuf (!3d<lat>!4d<lng>)
      const dMatch = url.match(/!3d(-?\d+(?:\.\d+)?)[^!]*!4d(-?\d+(?:\.\d+)?)/);
      if (dMatch) {
        const rawLat = parseFloat(dMatch[1]);
        const rawLng = parseFloat(dMatch[2]);
        return {
          lat: Math.max(-85.0511, Math.min(85.0511, rawLat)),
          lng: ((rawLng + 180) % 360 + 360) % 360 - 180,
          zoom: 16,
          layer: isSat ? 'satellite' : 'map',
          layerExplicit: true
        };
      }

      return null;
    }
  },
  {
    id: 'bing',
    name: 'Bing Maps',
    icon: '🟦',
    color: '#008272',
    badge: 'Bing',
    defaultUrl: 'https://www.bing.com/maps?cp=48.8584~2.2945&lvl=16&style=r',
    getUrl: (lat, lng, zoom, layer) => {
      const z = Math.max(2, Math.min(20, Math.round(zoom)));
      const style = layer === 'satellite' ? 'h' : 'r'; // h = aerial hybrid, r = road
      return `https://www.bing.com/maps?cp=${lat.toFixed(6)}~${lng.toFixed(6)}&lvl=${z}&style=${style}`;
    },
    // bing.com/maps rend avec MapLibre GL : instance capturée par le preload invité dans
    // window.__mmMap, déplacée avec jumpTo (sans animation). Le zoom MapLibre (tuiles 512 px)
    // est en général décalé d'un cran par rapport au lvl de l'URL (tuiles 256 px) : le décalage
    // est mesuré sur la carte (lvl courant de l'URL − getZoom()), borné à 0 ou 1.
    // Repli historique : API Bing Maps V8 (Microsoft.Maps, setView), puis URL.
    applyViewScript: ({ lat, lng, zoom }) => `
      (function() {
        try {
          const ml = window.__mmMap;
          if (ml && typeof ml.jumpTo === 'function' && typeof ml.getZoom === 'function') {
            const m = String(location.href).match(/[?&]lvl=([0-9.]+)/);
            let offset = m ? Math.round(parseFloat(m[1]) - ml.getZoom()) : 1;
            if (!(offset === 0 || offset === 1)) offset = 1;
            ml.jumpTo({ center: [${Number(lng)}, ${Number(lat)}], zoom: ${Number(zoom)} - offset });
            return true;
          }
          if (!(window.Microsoft && window.Microsoft.Maps)) return false;
          ${findMapObjectSnippet("(o) => !!o && typeof o.setView === 'function' && typeof o.getCenter === 'function'")}
          if (!map) return false;
          map.setView({ center: new Microsoft.Maps.Location(${Number(lat)}, ${Number(lng)}), zoom: ${Number(zoom)}, animate: false });
          return true;
        } catch (e) { return false; }
      })()`,
    parseUrl: (url) => {
      // Ex: https://www.bing.com/maps?cp=48.8584~2.2945&lvl=16&style=h ou cp=48.8584%7E2.2945
      const decodedUrl = decodeURIComponent(url);
      const cpMatch = decodedUrl.match(/[?&#]cp=(-?\d+\.\d+)[~,](-?\d+\.\d+)/);
      if (!cpMatch) return null;
      const lvlMatch = decodedUrl.match(/[?&#]lvl=(\d+(?:\.\d+)?)/);
      const styleMatch = decodedUrl.match(/[?&#]style=([ahrb])/);
      const rawLat = parseFloat(cpMatch[1]);
      const rawLng = parseFloat(cpMatch[2]);
      const rawZoom = lvlMatch ? parseFloat(lvlMatch[1]) : 16;
      return {
        lat: Math.max(-85.0511, Math.min(85.0511, rawLat)),
        lng: ((rawLng + 180) % 360 + 360) % 360 - 180,
        zoom: Math.max(2, Math.min(20, Math.round(rawZoom * 10) / 10)),
        layer: styleMatch && (styleMatch[1] === 'a' || styleMatch[1] === 'h' || styleMatch[1] === 'b') ? 'satellite' : 'map',
        layerExplicit: Boolean(styleMatch)
      };
    }
  },
  {
    id: 'apple',
    name: 'Apple Plans',
    icon: '🍏',
    color: '#A2AAAD',
    badge: 'Apple',
    defaultUrl: 'https://maps.apple.com/?ll=48.858400,2.294500&z=16&t=m',
    getUrl: (lat, lng, zoom, layer) => {
      const z = Math.max(2, Math.min(20, Math.round(zoom)));
      const t = layer === 'satellite' ? 'k' : 'm';
      return `https://maps.apple.com/?ll=${lat.toFixed(6)},${lng.toFixed(6)}&z=${z}&t=${t}`;
    },
    // MapKit JS (API publique) : mapkit.maps[0].setRegionAnimated. L'emprise est calculée en
    // Web Mercator (256 px × 2^zoom pour 360°) à partir de la taille réelle de la carte.
    // Non vérifié sur maps.apple.com : si mapkit n'est pas exposé, repli sur l'URL.
    applyViewScript: ({ lat, lng, zoom }) => `
      (function() {
        try {
          const mk = window.mapkit;
          if (!mk || !mk.maps || !mk.maps.length) return false;
          const map = mk.maps[0];
          const el = map.element || {};
          const w = el.clientWidth || 800, h = el.clientHeight || 600;
          const lngDelta = 360 * w / (256 * Math.pow(2, ${Number(zoom)}));
          const latDelta = lngDelta * (h / w) * Math.cos(${Number(lat)} * Math.PI / 180);
          map.setRegionAnimated(new mk.CoordinateRegion(
            new mk.Coordinate(${Number(lat)}, ${Number(lng)}),
            new mk.CoordinateSpan(latDelta, lngDelta)
          ), false);
          return true;
        } catch (e) { return false; }
      })()`,
    parseUrl: (url) => {
      const decodedUrl = decodeURIComponent(url);
      let lat = null, lng = null;

      // Recherche de coordonnées dans ll, center, coordinate ou q
      const coordMatch = decodedUrl.match(/[?&](?:ll|center|coordinate|q)=(-?\d+(?:\.\d+)?)[,\s%2C]+(-?\d+(?:\.\d+)?)/);
      if (coordMatch) {
        lat = parseFloat(coordMatch[1]);
        lng = parseFloat(coordMatch[2]);
      } else {
        const pathMatch = decodedUrl.match(/(-?\d+\.\d+)[,%2C\s]+(-?\d+\.\d+)/);
        if (pathMatch) {
          lat = parseFloat(pathMatch[1]);
          lng = parseFloat(pathMatch[2]);
        }
      }

      if (lat === null || isNaN(lat) || lng === null || isNaN(lng)) return null;

      const zMatch = decodedUrl.match(/[?&]z=(\d+(?:\.\d+)?)/);
      const tMatch = decodedUrl.match(/[?&]t=([kmh])/);
      return {
        lat: Math.max(-85.0511, Math.min(85.0511, lat)),
        lng: ((lng + 180) % 360 + 360) % 360 - 180,
        zoom: zMatch ? parseFloat(zMatch[1]) : 16,
        layer: tMatch && (tMatch[1] === 'k' || tMatch[1] === 'h') ? 'satellite' : 'map',
        layerExplicit: Boolean(tMatch)
      };
    }
  },
  {
    id: 'yandex',
    name: 'Yandex Maps',
    icon: '🔴',
    color: '#FC3F1D',
    badge: 'Yandex',
    defaultUrl: 'https://yandex.com/maps/?ll=2.294500%2C48.858400&z=16&l=map',
    getUrl: (lat, lng, zoom, layer) => {
      const z = Math.max(2, Math.min(20, Math.round(zoom)));
      const l = layer === 'satellite' ? 'sat%2Cskl' : 'map';
      return `https://yandex.com/maps/?ll=${lng.toFixed(6)}%2C${lat.toFixed(6)}&z=${z}&l=${l}`;
    },
    // Objet carte de type API Yandex 2.1 (setCenter([lat, lng], zoom) / getZoom / getCenter).
    // Non vérifié sur yandex.com/maps : si aucun objet n'est exposé, repli sur l'URL.
    applyViewScript: ({ lat, lng, zoom }) => `
      (function() {
        try {
          ${findMapObjectSnippet("(o) => !!o && typeof o.setCenter === 'function' && typeof o.getZoom === 'function' && typeof o.getCenter === 'function'")}
          if (!map) return false;
          map.setCenter([${Number(lat)}, ${Number(lng)}], ${Number(zoom)}, { duration: 0 });
          return true;
        } catch (e) { return false; }
      })()`,
    parseUrl: (url) => {
      const decodedUrl = decodeURIComponent(url);
      // Format Yandex : ll=longitude,latitude (ou ll=longitude%2Clatitude)
      const llMatch = decodedUrl.match(/[?&]ll=(-?\d+(?:\.\d+)?)[,%2C\s]+(-?\d+(?:\.\d+)?)/);
      if (!llMatch) return null;
      const rawLng = parseFloat(llMatch[1]);
      const rawLat = parseFloat(llMatch[2]);
      if (isNaN(rawLng) || isNaN(rawLat)) return null;

      const zMatch = decodedUrl.match(/[?&]z=(\d+(?:\.\d+)?)/);
      const lMatch = decodedUrl.match(/[?&]l=([a-z,]+)/);
      const isSat = Boolean(lMatch && lMatch[1].split(',').includes('sat'));
      return {
        lat: Math.max(-85.0511, Math.min(85.0511, rawLat)),
        lng: ((rawLng + 180) % 360 + 360) % 360 - 180,
        zoom: zMatch ? parseFloat(zMatch[1]) : 16,
        layer: isSat ? 'satellite' : 'map',
        layerExplicit: Boolean(lMatch)
      };
    }
  }
];

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { PROVIDERS };
}
