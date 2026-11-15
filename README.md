# 🧭 MultiMap Desktop — Windows

Application de bureau (Electron) qui affiche et synchronise simultanément **Google Maps**, **Bing Maps**, **Apple Plans** et **Yandex Maps**, pour comparer les fournisseurs au même endroit, à la même échelle.

![MultiMap Icon](./src/icon.png)

---

## 🚀 Fonctionnalités

- **Synchronisation position + zoom** : déplacez ou zoomez sur n'importe quelle carte, les autres suivent.
  - Bing et Apple sont déplacés **sans rechargement** (API de la page : MapLibre GL pour Bing, MapKit JS pour Apple).
  - Google et Yandex sont rechargés **une seule fois par geste**, au relâchement de la souris.
- **Bascule Plan / Satellite** globale, depuis la barre d'outils ou depuis l'interface native de n'importe quelle carte.
- **Dispositions** :
  - 📑 **Onglets** (une carte à la fois) — cliquer un onglet en mode grille bascule sur cette carte
  - ▥ / ▤ **Duo vertical / horizontal** — choix des deux cartes affichées via le menu de chaque panneau (mémorisé)
  - ⊞ **Grille 2×2** — les 4 cartes
  - Une carte qui redevient visible est automatiquement recalée sur la position courante.
- **Recherche** d'adresses et de lieux via OpenStreetMap Nominatim (suggestions automatiques).
- **Saisie directe de coordonnées** : `48.8584, 2.2945`, `48.8584 2.2945`, ou au format français `48,8584 2,2945` / `48,8584; 2,2945`.
- **Réticule** au centre de chaque carte, pour comparer l'alignement au pixel près.
- **Favoris** : lieux préconfigurés, ajout de la position courante (champ inline), suppression (✕ au survol).
- **Copie des coordonnées** en un clic sur le badge `lat, lng`.
- **Console d'événements** (Ctrl+L) : mouvements, synchronisations, chargements — utile pour diagnostiquer.

### ⌨️ Raccourcis

Actifs même quand le focus est dans une carte.

| Raccourci | Action |
|---|---|
| Ctrl+K | Recherche |
| Ctrl+L | Console d'événements |
| Ctrl+1 … Ctrl+4 | Afficher Google / Bing / Apple / Yandex |
| F11 / Échap | Plein écran (barres masquées) / quitter |
| F12 | DevTools de la carte qui a le focus (ou de l'interface) |

---

## 🛠️ Installation et démarrage

Prérequis : Windows 10/11, [Node.js](https://nodejs.org/) 18 ou plus.

```bash
npm install
npm start          # lancement normal (accélération matérielle désactivée)
npm run start:gpu  # lancement AVEC accélération matérielle (voir « Limitations »)
npm test           # tests unitaires (node:test, sans dépendance)
```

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
- Les formats d'URL des fournisseurs peuvent changer sans préavis : `npm test` contient des URL de référence par fournisseur ; ajoutez-y une URL réelle quand un format évolue.
- **Accélération matérielle désactivée par défaut** (contournement d'un ancien bug graphique non documenté) : les 4 cartes WebGL sont rendues par le CPU. `npm run start:gpu` permet de vérifier si le GPU fonctionne désormais correctement.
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

Ajouter un objet dans `PROVIDERS` (`src/providers.js`) avec au minimum `id`, `name`, `icon`, `getUrl(lat, lng, zoom, layer)` et `parseUrl(url)` (qui renvoie `{ lat, lng, zoom, layer, layerExplicit }`), puis des tests dans `test/providers.test.js`. `applyViewScript`, `consentSelectors`, `guestCss` et `guestScript` sont optionnels.

---

## 🗺️ Formats d'URL

| Fournisseur | Satellite | Coordonnées | Sans rechargement |
| :--- | :--- | :--- | :--- |
| **Google Maps** | `/data=!3m2!1e3!4b1` | `@lat,lng,zoomz` (ou altitude `850a`, `1500m`) | — |
| **Bing Maps** | `style=h` (a, h, b) | `cp=lat~lng&lvl=zoom` | MapLibre `jumpTo` |
| **Apple Plans** | `t=k` (ou h) | `ll=lat,lng&z=zoom` | MapKit `setRegionAnimated` |
| **Yandex Maps** | `l=sat,skl` | `ll=lng,lat` *(inversé)* `&z=zoom` | — |
