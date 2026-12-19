# Audit MultiMap Desktop — 15/11/2026

> Contexte : projet perso, sans distribution, dépôt privé. Les points de sécurité sont donc pondérés en conséquence : seuls ceux qui exposent réellement *ta* machine ou *tes* comptes sont classés haut.
>
> Périmètre : `src/` (≈ 2 960 lignes : main, preloads, providers, renderer), `package.json`, `README.md`, `SPECIFICATIONS.md`.
> Méthode : lecture complète du code, sans exécution de l'app. Les points marqués **(à vérifier)** sont des hypothèses fortes qu'il faut confirmer en lançant l'app.

---

## Suivi des corrections

| Date | Points traités | Commit |
|---|---|---|
| 15/11/2026 | Q1 (git), S1, B1, B2 (+ suppression de favori), B3, B5 partiel (timer unique) | `4a32a02` |
| 15/11/2026 | B4, Q4 (36 tests `node:test`), Q7 | `6832f4c` |
| 15/11/2026 | Electron 44.11.3 (GHSA-jr5w-w6x2-84p9) | `9406a11` |
| 15/11/2026 | P2 (détection côté hôte uniquement), B5 (verrou par carte sur valeur attendue), B6 (maître = interaction réelle), Q5 partiel (géoloc preload, clic minimap), couche native Bing/Apple/Yandex | `eb9aaf3` |
| 15/11/2026 | S2, S3, S4, S5, S6, B7, B8, B9 (coordonnées FR, sélecteurs Yandex), Q5 (IPC fenêtre, F12), Q8 (CSS), P4 (filtre webRequest) | `c7c002c` |
| 15/11/2026 | F2 (choix des cartes en Duo), P1 étapes 1-2 (sync en fin de geste, applyViewScript par fournisseur, Bing via MapLibre, Apple via MapKit sans rechargement) | `3d30ba4` |
| 15/11/2026 | Q2 (geo.js), Q3 (logique fournisseur dans providers.js : consentement, CSS, purge stockage ; couche globale via synchronizeViews), P3 (option start:gpu), D1 (README, statut de la spec), volet Yandex replié automatiquement | `59216a2` |
| 15/11/2026 | F1 (session restaurée), F5 (renommage, export/import GeoJSON), F6 (clavier dans les suggestions, Nominatim via le processus principal à 1 req/s), F7 (formats de copie), F10 (raccourci Bureau), F3 (verrou par panneau), F4 (OpenStreetMap, grille au choix), F8 (curseur miroir), F9 (zoom décimal) ; correctifs : plus de carte maître implicite (dérive), lecture des coordonnées Yandex/Apple commençant par 2, position rapportée par Yandex corrigée du volet, Bing (plus grande instance MapLibre), journal Chromium réduit, test de chargement de l'interface | `3b3d5a2` |
| 15/11/2026 | P3 : accélération matérielle active par défaut (validée), npm run start:cpu en secours ; Bing aligné sur le centre du panneau (barre de recherche) ; .gitattributes (LF) | `4d41d29` |
| 15/11/2026 | F4 (suite) : fonds IGN Géoplateforme (Plan IGN v2, orthophotos) et Esri (Street Map, World Imagery) via une page de carte locale Leaflet | `c8fa249` |
| 15/11/2026 | Sentinel-2 cloudless (EOX, millésime 2025) en fond satellite mondial ; Google Satellite : calibrage distance → zoom et alignement de toutes les cartes sur un zoom entier quand une carte visible ne gère pas le décimal | `3414783` |
| 19/12/2026 | Coordinate search: DMS, decimal minutes, hemisphere letters, `geo:` URIs, Google Maps / OpenStreetMap links; recognized position shown as a suggestion | `7ae8fb9` |
| 19/12/2026 | "Map only" mode, on by default: hides each site's own interface, keeps the map and its copyright notices | _pending_ |

Reste en suspens : Yandex sans rechargement (besoin d'inspecter la page).

---

## Synthèse

L'application est fonctionnelle dans son principe et le code est lisible, bien commenté et cohérent (un seul état central, des providers isolés dans `providers.js`). Les faiblesses principales :

1. **Synchronisation = rechargement complet des pages.** Chaque déplacement recharge les 3 autres cartes via `location.replace()`. C'est la cause probable de la lenteur et des « rebonds ». Le README annonce « 60 FPS », ce qui n'est pas le cas.
2. **Plusieurs fonctionnalités visibles sont cassées ou faussées** : le réticule n'est pas centré sur les cartes, l'ajout de favori utilise `prompt()` (non supporté par Electron), et les panneaux qui deviennent visibles après un changement de disposition affichent une position périmée.
3. **Un réglage de sécurité vraiment dangereux** : `ignore-certificate-errors` est activé pour toute l'application, alors qu'on peut s'y connecter à son compte Google.
4. **Pas de gestion de version** : le dossier n'est pas un dépôt git (pas de `.git`, pas de `.gitignore`).
5. **Détection des mouvements redondante** : 4 mécanismes en parallèle (polling invité à 200 ms, polling hôte à 250 ms, IPC, événements `did-navigate*`), plus de nombreux timers de 400 ms qui se chevauchent.

---

## Priorités (proposition d'ordre de traitement)

| # | Action | Effort | Gain |
|---|---|---|---|
| 1 | `git init` + `.gitignore` + premier commit | 5 min | Filet de sécurité avant toute modif |
| 2 | Supprimer `ignore-certificate-errors` (S1) | 2 min | Sécurité réelle |
| 3 | Corriger réticule (B1), favoris (B2), resync au changement de layout (B3) | 1–2 h | Fonctionnalités visibles |
| 4 | Tests unitaires `parseUrl`/`getUrl` (Q4) | 1–2 h | Détecter les changements d'URL des fournisseurs |
| 5 | Simplifier la détection des mouvements (P2) et le mutex (B5) | ½ j | Stabilité de la sync |
| 6 | Sync sans rechargement, fournisseur par fournisseur (P1) | 1–3 j | Fluidité (le gros chantier) |
| 7 | Nettoyage XSS/innerHTML (S3), code mort, docs | ½ j | Hygiène |
| 8 | Fonctionnalités (F*) | au choix | Confort |

---

## 1. Bugs fonctionnels

### B1 — Le réticule n'est pas au centre des cartes · **Haute**
[styles.css:740](src/renderer/styles.css#L740), [index.html:158](src/renderer/index.html#L158)

Un seul overlay `.crosshair-overlay` est positionné à `top:50%; left:50%` de **toute la fenêtre**, en-tête compris.
- En grille 2×2 : il tombe à l'intersection des 4 cartes, c'est-à-dire sur aucune d'elles.
- En vue unique : il est décalé vers le haut d'environ 52 px (la moitié des 104 px d'en-tête), alors que les fournisseurs centrent la carte sur la zone de la webview.

Comme le réticule sert justement à comparer l'alignement au pixel, il est inutilisable en l'état.

**Proposition** : ajouter un réticule par `.pane-webview-wrapper` (déjà en `position: relative`), et basculer une classe sur `#viewsContainer` pour les afficher ou les masquer. Attention : Google et Yandex ont des panneaux latéraux qui décalent le centre visuel. Il faudra vérifier que le point `@lat,lng` de Google correspond bien au centre de la webview.

### B2 — « + Ajouter » un favori ne fonctionne pas · **Haute** (à vérifier)
[app.js:810](src/renderer/app.js#L810)

`window.prompt()` n'est pas implémenté dans Electron : il renvoie `null`/`undefined` ou lève une erreur, donc la fonction sort immédiatement.

**Proposition** : un petit champ inline dans le dropdown des favoris (input + bouton OK). Ajouter au passage la suppression et le renommage d'un favori, qui n'existent pas aujourd'hui.

### B3 — Les panneaux redevenus visibles affichent une ancienne position · **Haute**
[app.js:637](src/renderer/app.js#L637), [app.js:471](src/renderer/app.js#L471)

`synchronizeViews` ne met à jour que les panneaux **visibles**. Exemple : je navigue en vue unique Google, puis je passe en grille. Bing, Apple et Yandex restent là où ils étaient, et rien ne les resynchronise au changement de disposition ou d'onglet.

Effet secondaire : `setGlobalLayer` agit lui sur **tous** les panneaux, y compris cachés. Le comportement est donc incohérent entre les deux.

**Proposition** : dans `updatePanesVisibility()`, pour chaque panneau qui passe de caché à visible, envoyer `getUrl(state…)` si sa position diffère de l'état courant (garder la dernière position appliquée par panneau).

### B4 — La couche n'est pas appliquée à Bing quand la sync passe par `setView` · **Moyenne**
[app.js:480](src/renderer/app.js#L480)

Si la couche change depuis l'interface native d'une carte (détection `LAYER_DETECT`, puis `setGlobalLayer(…, false)`, puis `synchronizeViews`), Bing reçoit seulement `setView({center, zoom})`. Son style (route ou aérien) ne change pas.

**Proposition** : passer aussi `mapTypeId` dans `setView`, ou forcer le chemin URL quand la couche a changé.

### B5 — Le mutex global est une course de timers · **Moyenne**
[app.js:531-534](src/renderer/app.js#L531-L534), [app.js:595-598](src/renderer/app.js#L595-L598), [webview-preload.js:353](src/webview-preload.js#L353)

Chaque appel à `synchronizeViews` / `setGlobalLayer` programme son propre `setTimeout(() => isApplyingSync = false, 400|600)`. Si deux syncs se suivent à moins de 400 ms, le timer du premier libère le verrou pendant le second. Par ailleurs, la durée fixe de 400 ms ne correspond à rien de réel, car les pages mettent souvent plus de temps à recharger.

Côté invité, le `isApplyingSync` du preload est remis à zéro par le rechargement de page provoqué par `location.replace()` : il ne protège donc rien.

**Proposition** : abandonner le verrou temporel au profit d'un **verrou par cible basé sur la valeur attendue**. On mémorise pour chaque webview la vue envoyée `{lat,lng,zoom,layer}`. Toute URL remontée par cette webview qui correspond à cette vue (à la tolérance près) est un écho et on l'ignore. Une seule `clearTimeout` par timer si on garde le temporel.

### B6 — Un simple survol suffit à désigner une carte comme maître · **Moyenne** (à vérifier)
[app.js:346](src/renderer/app.js#L346)

`mouseenter` sur un panneau fixe `lastInteractedProvider`. Si la souris traverse une carte qui finit de recharger après une sync, ses corrections d'URL (zoom arrondi, URL réécrite par le site) deviennent la nouvelle position maîtresse, ce qui crée de la dérive et des allers-retours.

À noter aussi : les événements souris au-dessus d'une `<webview>` ne remontent normalement pas au DOM hôte. Ces écouteurs hôte sont donc en grande partie inutiles, et le signal fiable est l'IPC `user-interaction` envoyé par le preload invité.

**Proposition** : désigner le maître seulement sur `pointerdown` / `wheel` / `keydown` venant de l'invité, jamais sur un survol.

### B7 — Les entrées de log s'accumulent sans limite dans le DOM · **Moyenne**
[app.js:144](src/renderer/app.js#L144), [app.js:158](src/renderer/app.js#L158)

`state.logs` est limité à 500 entrées, mais `appendLogToDom` ajoute des lignes au DOM sans jamais en retirer, même quand la console est fermée. Chaque sync produit 3 à 5 logs, donc la mémoire grossit sur une longue session.

**Proposition** : retirer `logsBody.firstChild` au-delà de 500 lignes, et ne rien écrire dans le DOM tant que le tiroir est fermé (on reconstruit à l'ouverture avec `refreshLogsView`).

### B8 — Raccourcis clavier · **Basse**
[app.js:935-951](src/renderer/app.js#L935-L951)

- `F11` maximise la fenêtre au lieu de passer en plein écran (la spec prévoit le plein écran avec les barres masquées).
- `Ctrl+1..4` (prévus dans la spec) ne sont pas implémentés.
- Les raccourcis ne marchent plus dès que le focus est dans une carte, car le `keydown` part dans la webview invitée.

**Proposition** : déclarer les raccourcis dans le processus principal via `before-input-event` sur chaque `webContents` (hôte et invités), ou via un menu caché avec accélérateurs.

### B9 — Petits défauts divers · **Basse**
- Le message d'init dit « Tandem par défaut Google & Bing », alors que la grille 4 est le défaut ([app.js:124](src/renderer/app.js#L124)).
- Cliquer un onglet en mode grille force le mode « Onglets ». C'est discutable : on pourrait plutôt mettre ce panneau en avant.
- Les modes Duo affichent toujours Google + Bing (`idx < 2`), sans possibilité de choisir ([app.js:646](src/renderer/app.js#L646)).
- La saisie de coordonnées n'accepte pas la virgule décimale française (`48,8584 2,2945`), et une latitude hors plage est corrigée en silence au lieu d'être signalée.
- Le gestionnaire `load` de Google ([webview-preload.js:303](src/webview-preload.js#L303)) compare l'URL à `lastUrl`, qui vaut déjà l'URL initiale : sa condition est presque toujours fausse (code mort de fait).
- Le sélecteur de consentement Yandex `button[class*="cookie"]` peut cliquer n'importe quel bouton qui contient « cookie » dans sa classe.

---

## 2. Performance

### P1 — Chaque sync recharge entièrement les autres cartes · **Haute** (le gros chantier)
[webview-preload.js:347](src/webview-preload.js#L347)

Pour Google, Apple et Yandex, `update-url` fait `window.location.replace(newUrl)`, c'est-à-dire une navigation complète : HTML, JS, tuiles, WebGL. Avec 4 cartes et `disableHardwareAcceleration()`, c'est lourd. C'est aussi ce qui oblige à utiliser un debounce de 120 ms et un mutex temporel.

**Proposition**, par ordre de rentabilité :
1. **Synchroniser en fin de geste** plutôt que pendant : attendre `pointerup` + inertie, ou ~300 ms sans changement d'URL. On recharge alors une seule fois par geste.
2. **API JS in-page par fournisseur**, en gardant le rechargement comme repli. Déplacer ces stratégies dans `providers.js` sous la forme `applyView(wv, view)` :
   - Bing : déjà fait, mais via un balayage `for (k in window)` à chaque sync. Mettre en cache l'objet carte trouvé (`window.__mmMap`).
   - Yandex : instance `ymaps` / map si elle est exposée (à explorer).
   - Apple : MapKit JS (`mapkit.maps[0].setCenterAnimated` / `region`), à explorer.
   - Google : pas d'API publique sur maps.google.com. On garde l'URL, ou à défaut on simule molette/drag (fragile).
3. Option radicale : remplacer Google, Bing et Apple par leurs **SDK officiels** dans une page locale (Maps JS API, MapKit JS, Yandex JS API). On obtient une sync parfaite et sans rechargement, mais il faut des clés d'API et les quotas gratuits. Pour un usage perso, les quotas gratuits suffisent largement. **C'est la solution propre si la fluidité est prioritaire**, mais on perd l'interface native des sites (Street View, avis, etc.).

### P2 — Quatre mécanismes de détection en parallèle · **Moyenne**
- Polling invité toutes les 200 ms dans chaque webview ([webview-preload.js:125](src/webview-preload.js#L125)).
- Polling hôte `getURL()` toutes les 250 ms ([app.js:104](src/renderer/app.js#L104)).
- IPC `url-changed`, hook `history` (deux fois : monde principal et monde preload).
- `did-navigate-in-page` + `did-navigate`.

Le même changement est donc traité jusqu'à 4 fois. De plus, l'injection d'un `<script>` inline dans le monde principal ([webview-preload.js:44](src/webview-preload.js#L44)) est **probablement bloquée par la CSP de Google Maps** (script-src avec nonce) (à vérifier dans la console de la webview).

**Proposition** : Electron émet nativement `did-navigate-in-page` sur `pushState`/`replaceState`/`hash`. Tester si cet événement suffit à lui seul. Si oui, supprimer les hooks `history`, les deux pollings et l'injection de script. Sinon, garder **un** seul polling, côté hôte, et un seul hook via `contextBridge.executeInMainWorld` (qui n'est pas soumis à la CSP de la page).

### P3 — Accélération matérielle désactivée · **Moyenne**
[main.js:19](src/main.js#L19)

Les 4 cartes WebGL sont rendues par le CPU (SwiftShader). C'est sans doute un contournement d'un bug graphique, dont la raison n'est pas documentée.

**Proposition** : retester sans la ligne, sur la version actuelle d'Electron et des pilotes. Si un souci persiste, essayer plutôt `--disable-gpu-compositing` ou `--use-angle=d3d11`, ou rendre l'option configurable (variable d'env ou fichier de config).

### P4 — Divers · **Basse**
- Les panneaux cachés (`display:none`) continuent de tourner. Mettre en pause les timers et le rendu des webviews cachées via `backgroundThrottling`, ou les décharger (`about:blank`) au-delà d'un certain temps.
- Une petite interval de 400 ms clique les boutons de consentement pendant 6 s, dans chaque chargement de page, donc à chaque sync tant que P1 n'est pas réglé.
- `onBeforeSendHeaders` s'exécute sur **toutes** les requêtes de toutes les cartes. Utiliser le filtre `{ urls: ['*://*.google.com/*', …] }` de l'API `webRequest`.

---

## 3. Sécurité (pondérée « usage perso »)

### S1 — `ignore-certificate-errors` global · **Haute**
[main.js:22](src/main.js#L22)

Ce réglage désactive **toute** vérification TLS pour l'app entière : webviews, fetch Nominatim, session persistante. Sur un Wi-Fi public, n'importe qui peut intercepter la session (y compris les cookies Google de la partition `persist:multimap`, si tu t'y connectes). Le commentaire parle d'« avertissements mineurs ». Ces avertissements sont du bruit dans la console et ne justifient pas ce réglage.

**Proposition** : supprimer la ligne. Si une erreur précise réapparaît, la traiter au cas par cas avec `app.on('certificate-error')` et un filtre sur l'hôte.

### S2 — En-têtes anti-frame supprimés inutilement · **Moyenne**
[main.js:93-107](src/main.js#L93-L107)

Supprimer `X-Frame-Options` et `frame-ancestors` ne sert à rien avec `<webview>`, qui n'est pas une iframe. En revanche, cela affaiblit la protection anti-clickjacking de tous les sites chargés. Seuls les en-têtes en minuscules sont traités de toute façon.

**Proposition** : supprimer tout le bloc `onHeadersReceived`, puis vérifier que les 4 cartes s'affichent toujours.

### S3 — `innerHTML` alimenté par des données externes · **Moyenne**
[app.js:168](src/renderer/app.js#L168), [app.js:746](src/renderer/app.js#L746), [app.js:795](src/renderer/app.js#L795)

Plusieurs données arrivent dans `innerHTML` sans échappement :
- `display_name` venant de Nominatim (données OSM, éditables par n'importe qui) ;
- les noms de favoris ;
- la requête de recherche et les URL des webviews, via `logEvent`.

La fenêtre principale expose `multimap.openExternal(url)` sans filtre de protocole et a `webviewTag: true`. Une injection pourrait donc lancer un protocole arbitraire sur la machine. Le risque est faible en pratique, mais la correction est simple.

**Proposition** :
- utiliser `textContent` partout. Pour les logs, passer un message structuré (`{text, highlights}`) plutôt que du HTML ;
- dans `preload.js`, n'autoriser que `https:` dans `openExternal` ;
- ajouter une CSP stricte au `index.html` (`default-src 'self'; connect-src https://nominatim.openstreetmap.org; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com`).

### S4 — Durcissement Electron · **Basse**
- La fenêtre principale tourne avec `sandbox: false` ([main.js:124](src/main.js#L124)), uniquement pour pouvoir faire `require('path')` dans le preload. Calculer le chemin du preload invité dans `main.js` et le passer via `additionalArguments` ou un `ipcRenderer.sendSync`, puis réactiver le sandbox.
- Pas de `will-attach-webview` : rien n'empêche une webview d'être créée avec d'autres `webPreferences`. Ajouter ce handler pour imposer le preload et l'isolation.
- `allowpopups` sans `setWindowOpenHandler` : les popups des sites ouvrent des `BrowserWindow` non contrôlées. Les rediriger vers `shell.openExternal` (https uniquement) ou les refuser.

### S5 — Cookie de consentement Google figé · **Info**
[main.js:55-77](src/main.js#L55-L77)

La valeur `SOCS` est datée du 09/07/2024 (`gws_20240709`). Google peut l'invalider à tout moment, et la page de consentement reviendrait. Le cookie est aussi injecté deux fois (via `cookies.set` et dans chaque en-tête). La correspondance `url.includes('.google.')` attrape aussi des URL sans rapport qui contiennent cette chaîne.

**Proposition** : garder seulement `cookies.set`, et compter sur la redirection `consent.google.com → continue` comme repli. Isoler la valeur dans une constante commentée.

### S6 — User-Agent figé sur Chrome 126 · **Basse**
[main.js:26](src/main.js#L26)

Electron 44 embarque un Chromium bien plus récent. Annoncer un UA qui ne correspond pas aux capacités réelles (Client Hints, fonctionnalités) est un signal classique de bot pour Google et Yandex, et peut provoquer des captchas ou une page « navigateur non supporté ».

**Proposition** : construire l'UA à partir de `process.versions.chrome`, ou simplement retirer le jeton `Electron/x.y` de l'UA par défaut.

---

## 4. Qualité de code & architecture

### Q1 — Pas de git · **Haute**
Le dossier n'est pas un dépôt (`git status` → *not a git repository*), alors que tu parles d'un dépôt privé : soit le `.git` est ailleurs, soit il n'a jamais été initialisé. Avant toute refonte :
```
git init
echo node_modules/ > .gitignore
git add . && git commit -m "État initial avant audit"
```

### Q2 — Code dupliqué de normalisation · **Moyenne**
Le clamp latitude `Math.max(-85.0511, …)`, le wrap longitude `((lng+180)%360+360)%360-180` et le clamp zoom sont copiés une dizaine de fois dans `providers.js` et `app.js`.

**Proposition** : créer un module `geo.js` avec `clampLat`, `wrapLng`, `clampZoom` et `normalizeView(view)`, utilisé partout.

### Q3 — Logique spécifique aux fournisseurs dispersée dans `app.js` · **Moyenne**
Des branches `if (p.id === 'bing')` / `if (p.id === 'google')` se trouvent dans `synchronizeViews` et `setGlobalLayer` ([app.js:478](src/renderer/app.js#L478), [app.js:562](src/renderer/app.js#L562)). De même, les sélecteurs DOM de Google et Yandex sont codés en dur dans le preload invité.

**Proposition** : enrichir chaque provider avec `applyView(wv, view)`, `applyLayer(wv, layer)` et éventuellement `guestCss`/`consentSelectors`. `app.js` ne fait plus que boucler sur les providers. C'est exactement l'idée de « profils fournisseurs modulaires » de la spec (§8), et ajouter OSM, Cartes.app ou IGN devient trivial.

### Q4 — Aucun test, alors que le cœur s'y prête parfaitement · **Moyenne**
`parseUrl` / `getUrl` sont des fonctions pures, et ce sont elles qui casseront en premier quand un fournisseur changera son format d'URL.

**Proposition** : écrire `test/providers.test.js` avec `node:test` (aucune dépendance à ajouter) :
- des aller-retours `parseUrl(getUrl(v)) ≈ v` pour chaque provider ;
- un jeu d'**URL réelles** copiées depuis chaque site (formats `@lat,lng,850a,35y`, `1500m`, `!3d…!4d…`, Bing `cp=…%7E…`, Yandex inversé, Apple `center=`…) ;
- `"test": "node --test"` dans `package.json`.

### Q5 — Code mort / API inutilisées · **Basse**
- IPC `window-minimize/maximize/close` : la fenêtre a un cadre natif et aucun bouton de l'UI n'appelle ces API.
- `toggle-devtools` est exposé mais n'est appelable depuis nulle part. Avec `Menu.setApplicationMenu(null)`, il n'y a plus non plus de `Ctrl+Shift+I`. Proposition : un raccourci `F12` vers `toggleDevTools`, pour l'hôte et pour la webview survolée (`wv.openDevTools()`).
- La neutralisation de la géolocalisation dans le monde preload ([webview-preload.js:21-33](src/webview-preload.js#L21-L33)) est sans effet, car ce monde est isolé de la page. Le refus est déjà assuré par `setPermissionRequestHandler`. On peut supprimer ce bloc et sa copie injectée.
- La classe CSS `.pane-provider-select` n'est pas utilisée.
- Le clic DOM sur la minimap Google (`tryToggleGoogleLayerDom`) est suivi 120 ms plus tard d'un `loadURL` qui fait le travail de toute façon. Ce clic peut même inverser la couche à tort.

### Q6 — `localStorage.clear()` sur Google à chaque passage en Plan · **Basse**
[webview-preload.js:324](src/webview-preload.js#L324), [main.js:50](src/main.js#L50)

Le localStorage et le sessionStorage de google.com sont effacés à chaque démarrage et à chaque bascule vers Plan, ce qui fait perdre les préférences du site. C'est un contournement de la mémorisation du mode satellite par Google. Une fois la couche portée par l'URL (`!1e3` présent ou absent), ce n'est probablement plus nécessaire (à vérifier).

### Q7 — `package.json` · **Basse**
- Ajouter `"private": true` (empêche un `npm publish` accidentel).
- Remplir `description`, et remplacer le script `test` factice (voir Q4).
- Optionnel : `"lint": "eslint src"` avec une config minimale.

### Q8 — CSS · **Basse**
- `* { user-select: none }` empêche de sélectionner le texte des logs et des coordonnées. Le réactiver sur `.logs-body`.
- `height: calc(100% - 104px)` code en dur la hauteur des barres ([styles.css:616](src/renderer/styles.css#L616)). `.app-container` est déjà en flex column, donc `flex: 1; min-height: 0` suffit.
- Google Fonts est chargé depuis le réseau. Hors ligne, la police de repli s'applique (pas grave). On peut embarquer les polices en local.

---

## 5. Documentation

### D1 — README et SPECIFICATIONS ne correspondent plus au code · **Basse**
- La spec cite **Cartes.app** et OSM comme fournisseurs, la stack **React + TypeScript** et **WebContentsView**. Le code utilise **Bing**, du JS pur et `<webview>`.
- Le README promet « lissage à 60 FPS », « suggestions automatiques » (c'est vrai) et des favoris « personnalisés » (cassé, voir B2).
- Le README fait `cd f:\GitHub\Multimap` (chemin local en dur).

**Proposition** :
- marquer la spec comme « vision / backlog » ;
- tenir dans le README une section « État réel » et une section « Limitations connues » (rechargement à chaque sync, Google sans API, etc.) ;
- documenter **pourquoi** l'accélération matérielle est coupée (P3).

### D2 — `<webview>` vs `WebContentsView` · **Info**
Electron déconseille officiellement `<webview>` (bugs d'architecture, évolution incertaine) et recommande `WebContentsView`. Migrer coûterait cher, car il faudrait gérer le layout côté processus principal. Ce n'est pas urgent pour un projet perso, mais c'est à garder en tête si `<webview>` casse lors d'une mise à jour d'Electron.

---

## 6. Idées de fonctionnalités

Classées par ratio utilité / effort, de la plus rentable à la moins rentable :

| ID | Idée | Effort |
|---|---|---|
| F1 | **Mémoriser la dernière session** (position, zoom, couche, disposition, sync on/off) dans `localStorage` et la restaurer au lancement | S |
| F2 | **Choisir les fournisseurs de chaque panneau** (menu déroulant dans `.pane-toolbar` ; la classe CSS `.pane-provider-select` existe déjà) | M |
| F3 | **Verrou de sync par panneau** (la spec §3.1 parle de « désynchroniser temporairement un onglet ») | S |
| F4 | Ajouter **OpenStreetMap, IGN Géoportail/Cartes.app, Esri World Imagery** (URL avec hash, faciles à synchroniser, sans rechargement) | S par provider (après Q3) |
| F5 | Gestion des favoris : supprimer, renommer, réordonner, **export/import GeoJSON** (spec §7.3) | M |
| F6 | Navigation clavier dans les suggestions de recherche (↑ ↓ Entrée Échap), et respect de la politique Nominatim (≤ 1 requête/s, User-Agent identifiant l'app : nom générique, sans email) | S |
| F7 | Copier les coordonnées en plusieurs formats (DD, DMS, lien Google/OSM) | S |
| F8 | Curseur miroir : un point indiquant sur les autres cartes la position survolée (spec §3.1). Nécessite une conversion pixel ↔ lat/lng par fournisseur | L |
| F9 | Zoom fractionnaire : Google accepte `16.5z`, mais `getUrl` arrondit à l'entier. Garder la décimale là où le fournisseur l'accepte | S |
| F10 | Raccourci de lancement Windows / packaging minimal (`electron-builder --dir`) pour éviter `npm start` | S |

---

## Annexe — Inventaire

| Fichier | Lignes | Rôle |
|---|---|---|
| [src/main.js](src/main.js) | 185 | Fenêtre, session, cookies, en-têtes, IPC fenêtre |
| [src/preload.js](src/preload.js) | 18 | Pont `window.multimap` |
| [src/webview-preload.js](src/webview-preload.js) | 356 | Détection d'URL, consentement, CSS Yandex, ordres de l'hôte |
| [src/providers.js](src/providers.js) | 209 | `getUrl` / `parseUrl` × 4 |
| [src/renderer/app.js](src/renderer/app.js) | 954 | État, sync, layouts, recherche, favoris, logs |
| [src/renderer/index.html](src/renderer/index.html) | 203 | UI |
| [src/renderer/styles.css](src/renderer/styles.css) | 1 037 | Thème |
| `src/icon.png` | 577 Ko | Icône. Un `.ico` multi-résolution serait plus adapté à Windows et bien plus léger |

Dépendances : uniquement `electron@44.8.0` (dev). Pas d'autre dépendance tierce, donc surface de chaîne d'approvisionnement minimale.
