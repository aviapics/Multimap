# 🧭 MultiMap Desktop — Windows

Application de bureau (Electron) qui affiche et synchronise simultanément **Google Maps**, **Bing Maps**, **Apple Plans**, **Yandex Maps**, **OpenStreetMap**, ainsi que les fonds **IGN** (Géoplateforme), **Esri** et **Sentinel-2**, pour comparer les fournisseurs au même endroit, à la même échelle.

![MultiMap Icon](./src/icon.png)

---

## 🚀 Fonctionnalités

- **Synchronisation position + zoom** : déplacez ou zoomez sur n'importe quelle carte, les autres suivent.
  - Bing et Apple sont déplacés **sans rechargement** (API de la page : MapLibre GL pour Bing, MapKit JS pour Apple), OpenStreetMap aussi (position dans le fragment `#map=` de l'URL), ainsi que IGN et Esri (affichés par une page de carte locale, voir ci-dessous).
  - Zoom décimal conservé (16.5) pour les cartes qui l'acceptent.
  - 🔓 / 🔒 dans la barre d'un panneau : **désynchroniser temporairement** une carte ; elle se recale au déverrouillage.
  - Google et Yandex sont rechargés **une seule fois par geste**, au relâchement de la souris.
- **Bascule Plan / Satellite** globale, depuis la barre d'outils ou depuis l'interface native de n'importe quelle carte.
- **Dispositions** :
  - 📑 **Onglets** (une carte à la fois) — cliquer un onglet en mode grille bascule sur cette carte
  - ▥ / ▤ **Duo vertical / horizontal** — choix des deux cartes affichées via le menu de chaque panneau (mémorisé)
  - ⊞ **Grille 2×2** — 4 cartes au choix parmi 8, via le menu de chaque panneau (mémorisé)
  - Une carte qui redevient visible est automatiquement recalée sur la position courante.
- **Recherche** d'adresses et de lieux via OpenStreetMap Nominatim : suggestions automatiques, navigation au clavier (↑ ↓ Entrée Échap), au plus 1 requête/s conformément à la politique d'usage de Nominatim.
- **Coordinate search**, in the same search bar; recognized coordinates appear as a suggestion (Enter or click):
  - decimal: `48.8584, 2.2945`, `48,8584 2,2945`, `48,8584; 2,2945`, `48.8584 N, 2.2945 E` (`O` is accepted for west)
  - degrees-minutes-seconds or decimal minutes: `48°51'30.2"N 2°17'40.2"E`, `48 51 30.2 N 2 17 40.2 E`, `48°51.504'N 2°17.67'E`
  - `geo:` URIs, full Google Maps and OpenStreetMap links (shortened links are not supported)
- **Réticule** au centre de chaque carte, pour comparer l'alignement au pixel près.
- **Curseur miroir** (🖱️) : un point indique sur les autres cartes l'endroit survolé.
- **Map only** (🖼️): hides each site's own interface (search box, buttons, panels) and keeps the map and its copyright notices. Place names and shops drawn inside the map itself remain. Place cards, Street View, directions and sign-in are not reachable while it is on.
- **Favoris** : lieux préconfigurés, ajout de la position courante, renommage (✎) et suppression (✕) au survol, **export / import GeoJSON**.
- **Copie des coordonnées** : clic sur le badge `lat, lng` ; **clic droit** pour les autres formats (degrés-minutes-secondes, lien Google Maps, lien OpenStreetMap, URI `geo:`).
- **Session mémorisée** : position, zoom, couche, disposition, carte affichée, sync, réticule et mode carte seule sont restaurés au lancement.
- **Volet latéral de Yandex** replié automatiquement pour que la carte occupe tout son panneau.
- **Console d'événements** (Ctrl+L) : mouvements, synchronisations, chargements — utile pour diagnostiquer.

### ⌨️ Raccourcis

Actifs même quand le focus est dans une carte.

| Raccourci | Action |
|---|---|
| Ctrl+K | Recherche |
| Ctrl+L | Console d'événements |
| Ctrl+1 … Ctrl+8 | Afficher Google / Bing / Apple / Yandex / OpenStreetMap / IGN / Esri / Sentinel-2 |
| F11 / Échap | Plein écran (barres masquées) / quitter |
| F12 | DevTools de la carte qui a le focus (ou de l'interface) |

---

## 🛠️ Installation et démarrage

Prérequis : Windows 10/11, [Node.js](https://nodejs.org/) 18 ou plus.

```bash
npm install
npm start          # lancement normal (accélération matérielle / GPU active)
npm run start:cpu  # secours : rendu sans GPU, si l'affichage pose problème
npm test           # tests unitaires (node:test, sans dépendance)
npm run shortcut   # crée un raccourci « MultiMap » sur le Bureau (lancement sans terminal)
```

Raccourci de secours sans GPU : `powershell -ExecutionPolicy Bypass -File scripts/create-shortcut.ps1 -Cpu`.

---

## ⚙️ Fonctionnement de la synchronisation

1. **Détection** : l'hôte lit l'URL de chaque carte (événements `did-navigate*` d'Electron + un polling `getURL()` de secours) et la décode avec `parseUrl` du fournisseur.
2. **Carte maître** : seule la carte avec laquelle vous avez réellement interagi (clic, molette, touches de navigation) pilote les autres.
3. **Propagation** : chaque autre carte visible reçoit la vue, via son API in-page si elle existe (`applyViewScript`), sinon via son URL (`getUrl`).
4. **Anti-écho** : une carte synchronisée est « en attente » ; ses URL sont ignorées jusqu'à ce qu'elle affiche la vue envoyée (ou interaction de votre part, ou 4 s).

---

## ⚠️ Limitations connues

- **Google n'a pas d'API publique** sur maps.google.com : il est rechargé à chaque synchronisation, et ne publie sa position qu'à la fin d'un mouvement. Il ne peut donc pas être suivi « en direct ».
- **Yandex** est encore rechargé (objet carte de la page non identifié).
- **OpenStreetMap** n'a pas d'imagerie satellite : il reste en Plan quand les autres passent en Satellite.
- Le **curseur miroir** suppose des cartes centrées sur leur panneau : il est décalé sur une carte dont un volet latéral est ouvert (volet « Rechercher » d'Apple).
- Les formats d'URL des fournisseurs peuvent changer sans préavis : `npm test` contient des URL de référence par fournisseur ; ajoutez-y une URL réelle quand un format évolue.
- **Accélération matérielle** : active par défaut (validée le 15/11/2026). Si l'affichage devient incorrect après une mise à jour du pilote graphique ou d'Electron, `npm run start:cpu` rend tout par le CPU.
- Le cookie de consentement Google (`SOCS`) est daté : si la page de consentement réapparaît, la redirection automatique sert de repli.

---

## 📁 Architecture

```
Multimap/
├── src/
│   ├── main.js             # Processus principal : fenêtre, sessions, permissions, durcissement des webviews,
│   │                       # raccourcis globaux, IPC (ouverture externe https, presse-papier)
│   ├── preload.js          # Pont sandboxé window.multimap pour l'interface
│   ├── webview-preload.js  # Preload des cartes : signalement des interactions, navigations demandées
│   │                       # par l'hôte, capture de l'instance MapLibre (Bing)
│   ├── geo.js              # Normalisation commune (latitude, longitude, zoom)
│   ├── tiles/              # Page de carte locale (Leaflet) pour les fonds IGN et Esri
│   ├── providers.js        # Un objet par fournisseur : getUrl / parseUrl / applyViewScript,
│   │                       # sélecteurs de consentement, CSS injectée
│   └── renderer/
│       ├── index.html      # Interface (CSP stricte)
│       ├── styles.css      # Thème et dispositions
│       └── app.js          # État, synchronisation, dispositions, recherche, favoris, journal
├── test/                   # Tests node:test (fournisseurs, géo, scripts in-page sur cartes simulées)
├── AUDIT.md                # Audit du 15/11/2026 et suivi des corrections
└── SPECIFICATIONS.md       # Vision initiale / backlog (ne décrit pas l'état actuel)
```

### Ajouter un fournisseur

Ajouter un objet dans `PROVIDERS` (`src/providers.js`) avec au minimum `id`, `name`, `icon`, `getUrl(lat, lng, zoom, layer)` et `parseUrl(url)` (qui renvoie `{ lat, lng, zoom, layer, layerExplicit }`), puis des tests dans `test/providers.test.js`. `applyViewScript`, `consentSelectors`, `guestCss`, `guestScript`, `fractionalZoom` et `supportsSatellite` sont optionnels.

---

## 🗺️ Formats d'URL

| Fournisseur | Satellite | Coordonnées | Sans rechargement |
| :--- | :--- | :--- | :--- |
| **Google Maps** | `/data=!3m2!1e3!4b1` | `@lat,lng,zoomz` (ou altitude `850a`, `1500m`) | — |
| **Bing Maps** | `style=h` (a, h, b) | `cp=lat~lng&lvl=zoom` | MapLibre `jumpTo` |
| **Apple Plans** | `t=k` (ou h) | `ll=lat,lng&z=zoom` | MapKit `setRegionAnimated` |
| **Yandex Maps** | `l=sat,skl` | `ll=lng,lat` *(inversé)* `&z=zoom` | — |
| **OpenStreetMap** | — | `#map=zoom/lat/lng` | Fragment d'URL |
| **IGN** | Orthophotographies | page locale `#map=zoom/lat/lng&layer=` | Leaflet `setView` |
| **Esri** | World Imagery | page locale `#map=zoom/lat/lng&layer=` | Leaflet `setView` |
| **Sentinel-2** | Imagerie seule | page locale `#map=zoom/lat/lng&layer=` | Leaflet `setView` |

### Fonds IGN et Esri (page de carte locale)

Le Géoportail ne met pas son URL à jour pendant la navigation : plutôt que d'afficher les sites, l'app affiche directement leurs **tuiles** dans sa propre page ([src/tiles/](src/tiles/), avec [Leaflet](https://leafletjs.com)). Synchronisation parfaite et sans rechargement, sans bandeau ni volet, mais sans l'interface des sites.

| Fond | Plan | Satellite | Conditions |
| :--- | :--- | :--- | :--- |
| IGN Géoplateforme | Plan IGN v2 | Orthophotographies | Données ouvertes (Licence Ouverte), sans clé, zoom natif jusqu'à 19 |
| Esri | World Street Map | World Imagery | Conditions d'utilisation Esri (Master License Agreement), attribution « Powered by Esri » affichée |
| Sentinel-2 cloudless (EOX) | — (imagerie seule) | Mosaïque annuelle sans nuages, ~10 m, millésime 2025 | CC BY-NC-SA 4.0 (usage non commercial), données Copernicus |
