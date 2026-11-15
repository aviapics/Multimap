# MultiMap Desktop — Document de Spécifications Fonctionnelles et Techniques

> **Statut : vision initiale / backlog.** Ce document décrit l'ambition de départ et ne correspond pas à l'état actuel du code (fournisseurs : Google, Bing, Apple, Yandex ; JavaScript sans framework ; `<webview>` et non `WebContentsView`). Pour l'état réel, voir le [README](README.md) ; pour l'historique des corrections, [AUDIT.md](AUDIT.md).

## 1. Présentation du Projet

### 1.1 Contexte et Objectif
**MultiMap Desktop** est une application de bureau conçue pour l'environnement **Windows (10 et 11)** permettant de visualiser, comparer et exploiter simultanément plusieurs services de cartographie en ligne au sein d'une interface unifiée.

L'application permet d'afficher dans des **onglets indépendants** ou en **mode mosaïque (split-view)** les services cartographiques majeurs du web :
- **Google Maps**
- **Apple Plans (Apple Maps)**
- **Yandex Maps**
- **Cartes.app** (écosystème OpenStreetMap francophone & international)
- *(Extensible à : OpenStreetMap, Bing Maps, IGN Cartes/Géoportail, SwissTopo)*

### 1.2 Le Défi Clé : Synchronisation Multi-Cartes Temps Réel
Contrairement à un simple navigateur web qui isole chaque onglet, **MultiMap Desktop** lie bidirectionnellement l'état de navigation :
1. **Synchronisation du déplacement (Pan)** : Si l'utilisateur translate une carte, toutes les autres cartes se déplacent vers les mêmes coordonnées géographiques (Latitude / Longitude WGS84).
2. **Synchronisation de l'échelle (Zoom)** : Un zoom avant ou arrière sur une vue est instantanément répercuté sur toutes les autres.
3. **Synchronisation du mode de rendu (Layer Switcher)** : Basculer l'affichage en mode **Plan standard**, **Satellite / Aérien**, ou **Hybride/Relief** applique immédiatement le changement à l'ensemble des services supportés.

---

## 2. Cas d'Usage et Public Cible

| Profil utilisateur | Besoin spécifique résolu par MultiMap |
| :--- | :--- |
| **Analystes OSINT & Enquêteurs** | Recoupement instantané d'images satellites (Google vs Yandex vs Bing) pour détecter des dates de prises de vue différentes ou des zones floutées. |
| **Urbanistes & Aménageurs** | Comparaison entre les couches vectorielles collaboratives (Cartes.app / OSM) et les réseaux commerciaux (Google Maps, Apple Plans). |
| **Professionnels de la Logistique & Chauffeurs** | Vérification de la toponymie et de la numérotation des voies selon les algorithmes de différents pays (ex: couverture exceptionnelle de Yandex en Europe de l'Est / Asie centrale). |
| **Passionnés de Géographie & Randonneurs** | Accès rapide aux meilleurs fonds de cartes sans devoir rouvrir et recentrer manuellement 5 sites web. |

---

## 3. Architecture Fonctionnelle

```
+---------------------------------------------------------------------------------------+
|  BARRE D'OUTILS GLOBALE (Recherche universelle, Lat/Lng, Zoom, Vue Plan/Satellite, Lock) |
+---------------------------------------------------------------------------------------+
|  [ Onglet 1: Google Maps ]  [ Onglet 2: Apple Plans ]  [ Onglet 3: Yandex ] [ Cartes ] (+) |
+---------------------------------------------------------------------------------------+
|                                                                                       |
|                                                                                       |
|                           VUE ACTIVE (Webview isolée)                                 |
|               Ex: Google Maps centré sur [48.8584, 2.2945] Zoom 16                    |
|                                                                                       |
|                                                                                       |
+---------------------------------------------------------------------------------------+
|  MODE MOSAÏQUE (Optionnel) : Affichage simultané 2x1, 1x2 ou 2x2 avec curseur synchronisé|
+---------------------------------------------------------------------------------------+
```

### 3.1 Ergonomie & Navigation

1. **Système d'onglets intelligents** :
   - Chaque onglet embarque une instance isolée du moteur web (WebView).
   - Les onglets en arrière-plan restent synchronisés sans rechargement complet de la page pour une commutation instantanée et fluide.
2. **Mode Split-View (Mosaïque côte-à-côte)** :
   - Possibilité de détacher ou de scinder l'écran en 2 vues (ex: Google Satellite à gauche, Apple Plans vectoriel à droite) ou en 4 vues (2x2).
   - Réticule de visée / Curseur miroir (optionnel) : un pointeur visuel indique sur les cartes secondaires l'emplacement exact survolé par la souris sur la carte active.
3. **Barre de commande universelle** :
   - **Moteur de recherche unifié (Géocodage)** : Recherche d'adresses, villes ou coordonnées GPS qui centre automatiquement toutes les cartes.
   - **Bouton de bascule global Plan / Satellite** : Passe toutes les cartes compatibles en imagerie aérienne ou en carte routière vectorielle.
   - **Bouton de verrouillage (Sync Lock)** : Permet de désynchroniser temporairement un onglet si l'utilisateur souhaite explorer un secteur particulier sans perturber les autres.
   - **Affichage des coordonnées en direct** : Affichage temps réel de `Lat, Lng, Zoom`.

---

## 4. Analyse Technique des Fournisseurs Cartographiques

Chaque service web utilise sa propre structure d'URL et son propre moteur JavaScript. Voici l'analyse des URL et du mode de synchronisation :

| Fournisseur | Format d'URL de Navigation | Paramètre Satellite | Détection du Mouvement |
| :--- | :--- | :--- | :--- |
| **Google Maps** | `https://www.google.com/maps/@{lat},{lng},{zoom}z` | `/data=!3m1!1e3` (satellite) | Modification de l'URL via `history.replaceState` + DOM events |
| **Apple Plans** | `https://maps.apple.com/?ll={lat},{lng}&z={zoom}` | `&t=k` (satellite/photo), `&t=m` (plan standard) | Interception de l'état URL + injection dans MapKit Web |
| **Yandex Maps** | `https://yandex.com/maps/?ll={lng}%2C{lat}&z={zoom}` *(Attention: ordre lng,lat)* | `&l=sat` (satellite), `&l=sat%2Cskl` (hybride), `&l=map` (plan) | Écoute de l'URL ou API globale `ymaps` |
| **Cartes.app** | `https://cartes.app/#/{zoom}/{lat}/{lng}` | Sélecteur de couche dans l'UI ou localStorage / hash | Hash change synchrone (`#/15/48.8584/2.2945`) |
| **OpenStreetMap** | `https://www.openstreetmap.org/#map={zoom}/{lat}/{lng}` | Couches secondaires via paramètre `&layers=...` | Écoute du hash URL |

---

## 5. Mécanisme de Synchronisation (Core Engine)

### 5.1 Le Problème de l'Écho Infini (Infinite Loop)
Si la Carte A notifie le gestionnaire central d'un mouvement, le gestionnaire envoie la nouvelle position aux cartes B, C et D. Si la carte B se met à jour et renvoie un événement vers le gestionnaire, une boucle infinie de rafraîchissement est créée.

### 5.2 La Solution : Architecture Maître-Esclave Dynamique avec Mutex & Throttling
1. **Élection du Maître (Originating View)** :
   - La carte sur laquelle l'utilisateur interagit (clic, drag, molette) devient temporairement le **Maître**.
   - Elle émet des événements de type :
     ```json
     {
       "source": "google-maps",
       "lat": 48.8584,
       "lng": 2.2945,
       "zoom": 16.5,
       "layer": "satellite",
       "timestamp": 1718000000000
     }
     ```
2. **Verrou de Synchronisation (Sync Mutex)** :
   - Pendant la propagation vers les vues esclaves, un drapeau `isApplyingSync = true` est positionné sur les récepteurs pour bloquer la réémission d'événements.
3. **Régulation (Throttling / Debounce)** :
   - Pendant le glissement de la souris (drag), les mises à jour sont envoyées toutes les 16 ms (60 FPS) ou 30 ms pour garantir la fluidité sans saturer les WebViews.
4. **Projection & Normalisation des Coordonnées** :
   - La majorité des services utilisent la projection **Spherical Web Mercator (EPSG:3857)**.
   - Les niveaux de zoom (0 à 21) sont convertis et interpolés pour maintenir une échelle d'échelle équivalente d'un service à l'autre.

---

## 6. Choix de la Stack Technologique

Pour une application Windows devant exécuter simultanément plusieurs services web cartographiques lourds (WebGL, tuiles vectorielles, WebAssembly) tout en injectant des scripts personnalisés, deux architectures se distinguent :

### Option Recommandée : Electron + TypeScript + React (ou Svelte)
- **Pourquoi ce choix ?**
  1. **Contrôle total des WebViews** : Electron met à disposition `WebContentsView` (successeur de BrowserView), qui permet d'afficher plusieurs pages web natives sans les contraintes de sécurité CORS des `<iframe>` classiques de navigateur.
  2. **Scripts Preload & IPC haute performance** : Possibilité d'injecter du code JavaScript avant même l'exécution du site (pour intercepter `history.replaceState`, les appels AJAX, ou manipuler le DOM du sélecteur satellite).
  3. **Multi-processus natif** : Chaque onglet tourne dans un processus Chromium dédié, garantissant qu'un plantage WebGL sur Yandex ne bloque pas Google Maps ou Apple Plans.
  4. **Interface moderne** : Création d'une interface ultra-réactive pour la barre d'onglets, le mode split-view et les paramètres.

### Option Alternative : C# .NET 8 / 9 + WPF + WebView2 (Microsoft Edge Chromium)
- **Avantages** : Empreinte mémoire légèrement plus légère sur Windows, intégration native avec l'API Windows 11 Fluent Design.
- **Inconvénients** : Moins d'agilité pour l'injection de scripts JavaScript complexes et le débogage interactif multi-vues par rapport à l'écosystème web.

---

## 7. Spécifications Détaillées des Fonctionnalités

### 7.1 Module d'Affichage & Disposition (Layout)
- **Mode Tabbed (Onglets)** : Navigation rapide par raccourcis clavier (`Ctrl+1`, `Ctrl+2`, etc.).
- **Mode Dual Split (Côte à côte)** : Découpage horizontal ou vertical de la fenêtre.
- **Mode Quad Split (Grille 2x2)** : Visualisation simultanée des 4 services majeurs.
- **Plein écran (`F11`)** : Masquage des barres d'outils pour une immersion cartographique maximale.

### 7.2 Module de Synchronisation des Vues
- **Interrupteur Global "Satellite / Plan"** :
  - Un clic sur l'icône "Satellite" de la barre d'outils active :
    - Mode Satellite sur Google Maps (`data=!3m1!1e3`)
    - Mode Imagerie sur Apple Plans (`&t=k`)
    - Mode Satellite sur Yandex (`&l=sat`)
    - Couche aérienne correspondante sur Cartes.app / OSM.
- **Synchronisation du réticule central** :
  - Option d'affichage d'un réticule discret au centre de chaque carte pour comparer avec précision l'alignement d'un bâtiment ou d'un carrefour.

### 7.3 Module Favoris & Historique
- Enregistrement de repères (Bookmarks) : Nom, Latitude, Longitude, Niveau de zoom.
- Export / Import au format standard **GeoJSON** ou **GPX**.

---

## 8. Risques Techniques et Solutions

| Risque identifié | Impact potentiel | Solution mise en place |
| :--- | :--- | :--- |
| **Changement de structure DOM ou d'URL par les éditeurs** (ex: Google modifie son schéma d'URL) | Rupture temporaire de la synchronisation | Architecture basée sur des **Profils Fournisseurs modulaires** (fichiers JSON/scripts indépendants pouvant être mis à jour sans recompiler l'application). |
| **Consommation mémoire élevée** (3 ou 4 WebViews Chromium actives simultanément) | Ralentissement sur des PC à configuration modeste | Mise en veille intelligente (Throttle background timers) des onglets non visibles quand on est en mode onglet unique ; réactivation instantanée à la sélection. |
| **Captcha / Détection de bot** | Blocage par Google ou Yandex | Conservation des sessions et cookies locaux réels (pas de scraping headless ; l'utilisateur interagit avec une vraie WebView Chromium standard). |
| **Différences d'orientation (Pitch & Bearing / 3D)** | Décalage lors de l'inclinaison 3D | Verrouillage optionnel de l'orientation au Nord (North-Up) par défaut, avec possibilité de synchroniser l'angle pour les moteurs qui le supportent. |

---

## 9. Roadmap de Développement Proposée

1. **Sprint 1 : Socle Technique & PoC de Synchronisation**
   - Initialisation du projet Electron + React + TypeScript.
   - Intégration de 2 WebViews (Google Maps & Cartes.app).
   - Validation de la synchronisation bidirectionnelle fluide des coordonnées et du zoom.

2. **Sprint 2 : Intégration des Services Complémentaires**
   - Ajout d'Apple Plans et Yandex Maps.
   - Prise en charge des bascules de couches (Plan / Satellite).
   - Gestion du système anti-boucle (Mutex & Debounce).

3. **Sprint 3 : Ergonomie & Interface Avancée**
   - Système d'onglets personnalisables et barre de menu moderne.
   - Mode Mosaïque (Split-Screen 2x1 et 2x2).
   - Barre de recherche unifiée (Geocoding API / Nominatim).

4. **Sprint 4 : Finitions, Tests & Packaging Windows**
   - Sauvegarde des préférences utilisateur et favoris.
   - Création de l'installateur Windows (`.exe` via Electron Forge / NSIS).
   - Optimisation des performances mémoire et GPU.
