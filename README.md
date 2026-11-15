# 🧭 MultiMap Desktop — Windows

Application de bureau Windows permettant d'afficher et de synchroniser simultanément les 4 grands services cartographiques mondiaux (**Google Maps**, **Bing Maps**, **Apple Plans**, **Yandex Maps**).

![MultiMap Icon](./src/icon.png)

---

## 🚀 Fonctionnalités Clés

- **Synchronisation Bidirectionnelle Temps Réel** :
  - **Déplacement (Pan)** : Déplacez n'importe quelle carte, les autres suivent instantanément.
  - **Échelle (Zoom)** : Zoomez / dézoomez sur une carte, l'échelle s'adapte sur tous les autres services.
  - **Gestion Anti-Boucle (Mutex)** : Évite les rebonds et les boucles de synchronisation infinies grâce à un verrouillage de propagation dynamique et un lissage à 60 FPS.
- **Bascule Globale Plan / Satellite** :
  - Un clic sur le bouton **[ 🛰️ Satellite ]** ou **[ 🗺️ Plan ]** de la barre d'outils bascule instantanément l'ensemble des cartes compatibles en imagerie aérienne ou en carte routière vectorielle.
- **Modes d'Affichage Flexibles** :
  - 📑 **Onglets** : Navigation rapide entre les différents services sans perdre l'état en tâche de fond.
  - ▥ **Duo Vertical** : 2 cartes côte-à-côte pour comparaison directe.
  - ▤ **Duo Horizontal** : 2 cartes superposées.
  - ⊞ **Grille 2x2** : 4 services cartographiques affichés et synchronisés en simultané.
- **Recherche Universelle & Géocodage** :
  - Recherche instantanée d'adresses, villes, monuments via l'API OpenStreetMap Nominatim avec suggestions automatiques.
  - Support de saisie directe des coordonnées GPS (ex: `48.8584, 2.2945`).
- **Réticule Central (Crosshair)** :
  - Permet d'aligner au pixel près un bâtiment ou une intersection pour repérer les différences de précision entre fournisseurs.
- **Signets & Favoris** :
  - Raccourcis vers des lieux célèbres (Tour Eiffel, Times Square, Shibuya, Pyramides de Gizeh, Mont-Saint-Michel, Grand Canyon).
  - Ajout de vos propres repères personnalisés sauvegardés localement.
- **Copie Rapide WGS84** :
  - Clic sur le badge de coordonnées pour copier immédiatement `lat, lng` dans le presse-papier.

---

## 🛠️ Installation et Démarrage

### Prérequis
- Windows 10 ou Windows 11
- [Node.js](https://nodejs.org/) (v18 ou supérieur)

### Démarrage Rapide

1. Cloner ou ouvrir le dossier du projet :
   ```bash
   cd f:\GitHub\Multimap
   ```

2. Installer les dépendances :
   ```bash
   npm install
   ```

3. Lancer l'application :
   ```bash
   npm start
   ```

---

## 📁 Architecture du Code

```
Multimap/
├── src/
│   ├── main.js             # Processus principal Electron (gestion des fenêtres, contournement CSP/X-Frame-Options)
│   ├── preload.js          # API sécurisée contextBridge pour le renderer
│   ├── webview-preload.js  # Script injecté dans chaque carte (écoute des URL, pushState/replaceState)
│   ├── providers.js        # Définition modulaire des fournisseurs (Google, Bing, Apple, Yandex)
│   ├── icon.png            # Icône de l'application
│   └── renderer/
│       ├── index.html      # Interface utilisateur moderne
│       ├── styles.css      # Design system Cyber-Dark, Glassmorphism & layout multi-vues
│       └── app.js          # Moteur central de synchronisation, géocodage et état
├── package.json            # Configuration npm et scripts
├── SPECIFICATIONS.md       # Cahier des charges et spécifications techniques détaillées
└── README.md               # Documentation générale
```

---

## 🗺️ Services Cartographiques Intégrés

| Fournisseur | Mode Plan | Mode Satellite | Format des coordonnées |
| :--- | :--- | :--- | :--- |
| **Google Maps** | Oui | Oui (`/data=!3m2!1e3!4b1`) | `@lat,lng,zoomz` |
| **Bing Maps** | Oui | Oui (`style=h`) | `cp=lat~lng&lvl=zoom` |
| **Apple Plans** | Oui | Oui (`&t=k`) | `ll=lat,lng&z=zoom` |
| **Yandex Maps** | Oui | Oui (`&l=sat%2Cskl`) | `ll=lng,lat` *(inversé)* |
