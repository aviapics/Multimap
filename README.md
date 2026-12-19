# MultiMap Desktop

Compare eight online maps side by side, always on the same place and at the same scale.

MultiMap is a Windows desktop app (Electron) that shows **Google Maps**, **Bing Maps**, **Apple Maps**, **Yandex Maps**, **OpenStreetMap**, **IGN**, **Esri** and **Sentinel-2** together. Move one map and the others follow.

![Google, Bing, Apple and Yandex on the Eiffel Tower](docs/screenshots/grid-map.jpg)

## Contents

- [Features](#features)
- [Screenshots](#screenshots)
- [Installation](#installation)
- [Usage](#usage)
- [How synchronization works](#how-synchronization-works)
- [Maps and data sources](#maps-and-data-sources)
- [Tests](#tests)
- [Project structure](#project-structure)
- [Known limitations](#known-limitations)
- [Security and privacy](#security-and-privacy)
- [License](#license)

## Features

### Maps

- **Synchronized position and zoom.** Drag or zoom any map, the others follow. Decimal zoom levels are kept when every visible map supports them.
- **Map / Satellite switch** for all maps at once.
- **Four layouts**: one map at a time, two side by side, two stacked, or a 2×2 grid. Each pane has a menu to choose its map.
- **Map only mode** (🖼️, on by default): hides the search boxes, buttons and panels of each site. The map and its copyright notices stay. Turn it off to reach place cards, Street View, directions or sign-in.
- **Active fires** (🔥): fires detected by satellite over the last 24 hours or 7 days, from NASA FIRMS, drawn on top of every map.
- **Unsync a pane** (🔓) to look elsewhere with one map, then lock it back.

### Tools

- **Search** for an address or a place (OpenStreetMap Nominatim), with keyboard navigation.
- **Coordinate search** in the same field. Accepted formats:

  | Format | Example |
  |---|---|
  | Decimal | `48.8584, 2.2945` or `48,8584 2,2945` |
  | Hemisphere letters | `48.8584 N, 2.2945 E` (`O` is accepted for west) |
  | Degrees, minutes, seconds | `48°51'30.2"N 2°17'40.2"E` or `48 51 30.2 N 2 17 40.2 E` |
  | Decimal minutes | `48°51.504'N 2°17.67'E` |
  | Links | `geo:` URIs, full Google Maps and OpenStreetMap URLs |

- **Copy coordinates**: click the coordinates to copy them, right-click for DMS, Google Maps link, OpenStreetMap link or `geo:` URI.
- **Crosshair** (🎯) at the center of each map, to compare alignment.
- **Mirror cursor** (🖱️): the point under the mouse is shown on the other maps.
- **Bookmarks** (⭐): add, rename, delete, import and export as GeoJSON.
- **Event console** (📜): moves, synchronizations and page loads, useful for troubleshooting.
- **Saved session**: position, layer, layout, pane choices and toggles come back at the next launch.

## Screenshots

**Satellite view.** The Giza pyramids in Google, Bing, Apple and Yandex imagery.

![Satellite imagery of the Giza pyramids in four maps](docs/screenshots/grid-satellite.jpg)

**Open maps.** OpenStreetMap, IGN, Esri and Sentinel-2 over Annecy.

![OpenStreetMap, IGN, Esri and Sentinel-2 over Annecy](docs/screenshots/grid-open-maps.jpg)

**Active fires.** NASA FIRMS detections of the last 7 days over central Africa.

![NASA FIRMS fire detections drawn on four maps](docs/screenshots/fires.jpg)

**Coordinate search** in a two-map layout.

![Coordinates typed in degrees, minutes and seconds](docs/screenshots/search.jpg)

**Map only mode turned off**, with the interface of each site.

![The four sites with their own search boxes and buttons](docs/screenshots/site-interfaces.jpg)

## Installation

MultiMap runs on Windows 10 and 11 (64-bit).

### Ready-to-use version

Nothing else to install.

1. Download `MultiMap-<version>-windows-x64.zip` (about 150 MB) from the [Releases](https://github.com/aviapics/Multimap/releases) page.
2. Extract the whole ZIP file: the app does not start from inside it.
3. In the extracted `MultiMap` folder, double-click **`MultiMap.exe`**.

The folder takes about 370 MB and can be placed anywhere. For a shortcut, right-click `MultiMap.exe`, then **Send to → Desktop (create shortcut)**.

Windows may show a security warning, because the app is not signed. Choose **More info → Run anyway**.

**Update**: close MultiMap and replace the folder with the new version. Bookmarks and settings are kept.

**Uninstall**: delete the folder and the shortcut. Bookmarks and settings are in `%APPDATA%\MultiMap`, delete that folder too if you do not want to keep them.

### From the source code

1. Install [Node.js](https://nodejs.org/en/download) 22.12 or later (the LTS version is fine).
2. On the GitHub page, choose **Code → Download ZIP** and extract the file.
3. In the extracted folder, double-click **`MultiMap.cmd`**.

The first start downloads what the app needs, which takes a few minutes and about 400 MB of disk space. It then offers to create a desktop shortcut. The next starts are immediate.

To update, close MultiMap, then replace the folder with a new download, or run `git pull`. `MultiMap.cmd` installs new dependencies when needed. Start it once this way after an update, because the desktop shortcut does not check them.

### From a terminal

```bash
git clone https://github.com/aviapics/Multimap.git
cd Multimap
npm install
npm start
```

| Command | Purpose |
|---|---|
| `npm start` | Start the app |
| `npm run start:cpu` | Start without GPU acceleration, if the display is wrong |
| `npm run shortcut` | Create a desktop shortcut |
| `npm run build` | Build the ready-to-use version, as a ZIP file in `dist/` |
| `npm test` | Unit tests |
| `npm run test:sites` | End-to-end tests on the real map sites |
| `npm run screenshots` | Regenerate the screenshots of this page |

For a desktop shortcut without GPU acceleration:

```bash
powershell -ExecutionPolicy Bypass -File scripts/create-shortcut.ps1 -Cpu
```

## Usage

1. Type an address, a place or coordinates in the search bar and press `Enter`.
2. Choose a layout at the top right, then the map of each pane in the menu above it.
3. Drag or zoom any map, the others follow. Use the **Map / Satellite** switch to change them all.
4. Press `F11` to see only the maps.

**Press `F1` at any time for help**: every button, the layouts, the shortcuts and what to do when a map misbehaves.

### Shortcuts

Shortcuts work even when a map has the focus.

| Shortcut | Action |
|---|---|
| `F1` | Open or close the help |
| `Ctrl+K` | Search |
| `Ctrl+L` | Event console |
| `Ctrl+1` … `Ctrl+8` | Show Google, Bing, Apple, Yandex, OpenStreetMap, IGN, Esri or Sentinel-2 alone |
| `F11` | Full screen on / off: only the chosen maps, each with the name of its service (`Esc` also leaves it) |
| `F12` | Developer tools of the focused map, or of the interface |

In the search results, use `↑` `↓` `Enter` `Esc`.

## How synchronization works

Each map runs in its own `<webview>`. The app reads the position of the map you are using and sends it to the others.

1. **Read.** The position comes from the page URL, or from the map object when the URL cannot be trusted (Apple).
2. **Choose the leader.** Only the map you last touched drives the others. After a search or a bookmark, no map does.
3. **Send.** Maps that expose their map object are moved without reloading. The others receive a new URL at the end of the gesture.
4. **Ignore echoes.** A synchronized map is not listened to until it shows the view it was sent. A map at rest that does not show the common view receives it again, three times at most.
5. **Correct offsets.** Some sites report a point that is not the center of the pane, for instance when a sidebar was collapsed. These offsets are measured and corrected.

| Map | Position format | Moved without reloading |
|---|---|---|
| Google Maps | `@lat,lng,16z`, or a distance such as `850m` in Satellite | No |
| Bing Maps | `cp=lat~lng&lvl=16&style=r` | Yes, MapLibre GL |
| Apple Maps | MapKit JS map object | Yes, MapKit JS |
| Yandex Maps | `ll=lng,lat&z=16` (longitude first) | No |
| OpenStreetMap | `#map=16/lat/lng` | Yes, URL fragment |
| IGN, Esri, Sentinel-2 | `#map=16/lat/lng&layer=map` (local page) | Yes, Leaflet |

Switching between Map and Satellite reloads Google, Bing, Apple and Yandex.

### Adding a map

Add an object to `PROVIDERS` in [`src/providers.js`](src/providers.js) with at least `id`, `name`, `icon`, `color`, `badge`, `defaultUrl`, `getUrl(lat, lng, zoom, layer)`, `parseUrl(url)` and `mapOnly`. The optional properties are described at the top of the file. The unit tests check every declared map automatically.

## Maps and data sources

IGN, Esri and Sentinel-2 are displayed by a local [Leaflet](https://leafletjs.com) page ([`src/tiles/`](src/tiles/)) that loads their tiles directly.

| Source | Map | Satellite | Terms |
|---|---|---|---|
| IGN Géoplateforme | Plan IGN v2 | Aerial photos of France | Open data (Licence Ouverte) |
| Esri | World Street Map | World Imagery | Esri terms of use, attribution displayed |
| Sentinel-2 cloudless by EOX | Same imagery | Yearly cloudless mosaic, about 10 m per pixel | CC BY-NC-SA 4.0, non-commercial use |
| NASA FIRMS | Active fire overlay | Active fire overlay | NASA open data, credit displayed |

Google, Bing, Apple, Yandex and OpenStreetMap are their public websites, subject to their own terms. MultiMap is not affiliated with any of these services.

### About the fire overlay

Each point is a thermal anomaly seen by a satellite (MODIS, VIIRS). It can be a wildfire, but also agricultural burning, a gas flare or a volcano, and fires hidden by clouds are missed. **Do not use it for safety decisions.** Tiles are refreshed every 15 minutes.

The overlay is hidden on an unsynced map, while synchronization is paused and while a map is being moved. The official FIRMS WMS service requires a key, so the app uses the tiles of the public FIRMS map. They need no key but are not a documented API and could change.

## Tests

### Unit tests

```bash
npm test
```

They need neither network nor display, and run in a few seconds.

| File | Covers |
|---|---|
| `geo.test.js` | Coordinate parsing, normalization, projection, copy formats, GeoJSON |
| `providers.test.js` | URL formats of each map, scripts run inside the pages, map only mode |
| `sync-simulation.test.js` | The synchronization engine against simulated maps, see below |
| `app-sync.test.js` | Synchronization rules, lost orders, saved session, search bar |
| `fires.test.js` | Position of the fire tiles at every zoom level |
| `tiles.test.js` | Local page for IGN, Esri and Sentinel-2 |
| `main.test.js` | Allowed pages, permissions, shortcuts, geocoding |
| `help.test.js` | The help page lists every map, shortcut and button of the app |
| `launcher.test.js` | `MultiMap.cmd`: line endings, required Node.js version |
| `app-load.test.js` | The interface loads without error |
| `ui-language.test.js` | No French text left in the interface |

### Synchronization simulation

Synchronization is what the app is for, so its engine is tested against simulated maps on a virtual clock ([`test-support/sync-simulator.js`](test-support/sync-simulator.js)). They reproduce the behavior observed on the real sites: slow pages, rounded or shifted positions, distances instead of zoom levels, requests that never answer.

The tests move each of the eight maps in Map and Satellite and check that the seven others show the same place, zoom and layer. They then play random sessions of drags, zooms, jumps and layer changes. At the end of each session every map must be within 1.5 pixels of the others, and nothing may move any more.

`npm test` plays 150 sessions. To play more:

```bash
SYNC_RUNS=20000 node --test test/sync-simulation.test.js
```

A failure prints its seed and the list of actions, and can be replayed exactly. When a site starts to behave differently, teach it to the simulator first, then fix the engine.

### End-to-end tests

```bash
npm run test:sites                        # everything, about 8 minutes
npm run test:sites -- --only=apple,yandex # some maps only
npm run test:sites -- --only=app          # interface checks only
```

They run the real app, in a hidden window with a temporary profile, on the real sites. For each map, in Map and Satellite, in the grid and full size, they check that:

- the center of the pane is within 4 pixels of the requested point, at the right scale;
- no button, field or panel of the site is visible in map only mode, and the copyright notice is;
- dragging the map moves the others to the same place.

They also cover search, layouts, toggles, the toolbar at several window widths, the fire overlay, full screen and the help window. A report and screenshots are written to `e2e/output/`.

These tests depend on third-party sites. A failure can mean that a site has changed, which is precisely what they are meant to detect.

## Project structure

```
MultiMap.cmd           Windows launcher: installs on first start, then runs the app
src/
  main.js              Main process: window, permissions, shortcuts, geocoding
  preload.js           Bridge between the interface and the main process
  webview-preload.js   Runs in each map page: reports user interactions
  geo.js               Coordinates, projection, formats
  providers.js         One object per map: URLs, page scripts, map only selectors
  fires.js             NASA FIRMS tile geometry
  help/                Help page (F1)
  tiles/               Local Leaflet page for IGN, Esri and Sentinel-2
  renderer/            Interface: HTML, CSS and synchronization engine (app.js)
test/                  Unit tests
test-support/          Fake DOM and map simulator used by the unit tests
e2e/                   Tests on the real sites, README screenshots
scripts/               Desktop shortcut, icon, ready-to-use version
.claude/               Claude Code agents and development loop
```

### Development loop

With [Claude Code](https://claude.com/claude-code), `/dev-loop <task>` runs a developer agent, then an independent reviewer, then a validator that runs all the tests. Their findings go back to the developer until both report no error, and only then is the change committed.

[`ROADMAP.md`](ROADMAP.md) lists the ideas for the next versions. `AUDIT.md` is the code review with the list of fixes. `SPECIFICATIONS.md` is the initial vision, not the current state.

## Known limitations

- **Google and Yandex reload** at each synchronization, so they cannot follow a drag live.
- **Place names and shops drawn inside a map** remain in map only mode.
- **OpenStreetMap has no satellite imagery** and stays in Map view.
- **Google Satellite and OpenStreetMap only display integer zoom levels.** All maps are aligned to an integer zoom while one of them is visible. If you zoom inside Google or Yandex, that map keeps its decimal zoom until you use another one, because correcting it would reload it under your mouse.
- **Sites change without notice.** Run `npm run test:sites` when a map stops following or shows its buttons again.
- **Zoom levels go from 2 to 20.** A map zoomed beyond is brought back to the limit.
- **A move made while a map is still loading can be undone.** All maps stay on the same place.
- Shortened Google Maps links (`maps.app.goo.gl`) are not recognized by the search bar.

## Security and privacy

- Map pages are isolated: no Node.js access, and all permissions except full screen are denied, including geolocation.
- Links open in your browser, and only over HTTPS.
- Searches are sent to OpenStreetMap Nominatim, at most one per second. Each map site receives the displayed position, as it would in a browser.
- Bookmarks and session are stored on your computer only.

## License

The code of MultiMap is under the [MIT license](LICENSE). It does not cover the maps, imagery and fire data, which stay subject to the terms of their providers (see [Maps and data sources](#maps-and-data-sources)). Sentinel-2 cloudless imagery is for non-commercial use only.
