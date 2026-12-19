# MultiMap Desktop: functional and technical specifications

> **Status: initial vision / backlog.** This document describes the original ambition and does not match the current code (plain JavaScript without a framework, `<webview>` and not `WebContentsView`, other providers). For the actual state, see the [README](README.md). For the history of the fixes, see [AUDIT.md](AUDIT.md).

## 1. Project overview

### 1.1 Context and goal
**MultiMap Desktop** is a desktop app for **Windows (10 and 11)** to view, compare and use several online map services at the same time in a single interface.

The app shows the major web map services in **independent tabs** or in **split view**:
- **Google Maps**
- **Apple Maps**
- **Yandex Maps**
- **Cartes.app** (French-speaking and international OpenStreetMap ecosystem)
- *(Can be extended to: OpenStreetMap, Bing Maps, IGN Cartes/Géoportail, SwissTopo)*

### 1.2 The key challenge: real-time synchronization of several maps
Unlike a plain web browser, which isolates each tab, **MultiMap Desktop** links the navigation state both ways:
1. **Pan synchronization**: when the user moves a map, all the others move to the same geographic coordinates (WGS84 latitude / longitude).
2. **Zoom synchronization**: zooming in or out in one view is immediately applied to all the others.
3. **Layer synchronization**: switching to **standard map**, **satellite / aerial** or **hybrid / terrain** immediately applies to all the services that support it.

---

## 2. Use cases and target audience

| User profile | Need addressed by MultiMap |
| :--- | :--- |
| **OSINT analysts and investigators** | Instant cross-checking of satellite images (Google vs Yandex vs Bing) to spot different capture dates or blurred areas. |
| **Urban planners** | Comparison between collaborative vector layers (Cartes.app / OSM) and commercial networks (Google Maps, Apple Maps). |
| **Logistics professionals and drivers** | Checking place names and street numbers against the algorithms of different countries (for example Yandex's exceptional coverage of Eastern Europe and Central Asia). |
| **Geography enthusiasts and hikers** | Quick access to the best base maps without reopening and recentering 5 websites by hand. |

---

## 3. Functional architecture

```
+---------------------------------------------------------------------------------------+
|  GLOBAL TOOLBAR (Universal search, Lat/Lng, Zoom, Map/Satellite, Lock)                |
+---------------------------------------------------------------------------------------+
|  [ Tab 1: Google Maps ]  [ Tab 2: Apple Maps ]  [ Tab 3: Yandex ]  [ Cartes ]  (+)    |
+---------------------------------------------------------------------------------------+
|                                                                                       |
|                                                                                       |
|                           ACTIVE VIEW (isolated webview)                              |
|               E.g. Google Maps centered on [48.8584, 2.2945] Zoom 16                  |
|                                                                                       |
|                                                                                       |
+---------------------------------------------------------------------------------------+
|  SPLIT VIEW (optional): 2x1, 1x2 or 2x2 at the same time, with a synchronized cursor  |
+---------------------------------------------------------------------------------------+
```

### 3.1 Ergonomics and navigation

1. **Smart tabs**:
   - Each tab embeds an isolated instance of the web engine (WebView).
   - Background tabs stay synchronized without a full page reload, for instant and smooth switching.
2. **Split view (side by side)**:
   - The screen can be split into 2 views (for example Google Satellite on the left, Apple vector map on the right) or 4 views (2x2).
   - Crosshair / mirror cursor (optional): a pointer shows on the secondary maps the exact place under the mouse on the active map.
3. **Universal command bar**:
   - **Unified search (geocoding)**: search for addresses, cities or GPS coordinates, which centers all the maps.
   - **Global Map / Satellite button**: switches all compatible maps to aerial imagery or to the vector road map.
   - **Lock button (Sync Lock)**: temporarily unsyncs a tab so that the user can explore an area without disturbing the others.
   - **Live coordinates**: real-time display of `Lat, Lng, Zoom`.

---

## 4. Technical analysis of the map providers

Each web service uses its own URL structure and its own JavaScript engine. Analysis of the URLs and of the synchronization method:

| Provider | Navigation URL format | Satellite parameter | Movement detection |
| :--- | :--- | :--- | :--- |
| **Google Maps** | `https://www.google.com/maps/@{lat},{lng},{zoom}z` | `/data=!3m1!1e3` (satellite) | URL changed through `history.replaceState` + DOM events |
| **Apple Maps** | `https://maps.apple.com/?ll={lat},{lng}&z={zoom}` | `&t=k` (satellite/photo), `&t=m` (standard map) | Interception of the URL state + injection into MapKit Web |
| **Yandex Maps** | `https://yandex.com/maps/?ll={lng}%2C{lat}&z={zoom}` *(beware: lng,lat order)* | `&l=sat` (satellite), `&l=sat%2Cskl` (hybrid), `&l=map` (map) | Listening to the URL, or global `ymaps` API |
| **Cartes.app** | `https://cartes.app/#/{zoom}/{lat}/{lng}` | Layer selector in the UI, or localStorage / hash | Synchronous hash change (`#/15/48.8584/2.2945`) |
| **OpenStreetMap** | `https://www.openstreetmap.org/#map={zoom}/{lat}/{lng}` | Secondary layers through the `&layers=...` parameter | Listening to the URL hash |

---

## 5. Synchronization mechanism (core engine)

### 5.1 The infinite echo problem
If map A notifies the central manager of a move, the manager sends the new position to maps B, C and D. If map B updates and sends an event back to the manager, an infinite refresh loop is created.

### 5.2 The solution: dynamic leader/follower architecture with mutex and throttling
1. **Choosing the leader (originating view)**:
   - The map the user interacts with (click, drag, wheel) temporarily becomes the **leader**.
   - It emits events such as:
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
2. **Synchronization lock (sync mutex)**:
   - While the view is propagated to the followers, an `isApplyingSync = true` flag is set on the receivers to prevent them from emitting events again.
3. **Rate control (throttling / debounce)**:
   - During a mouse drag, updates are sent every 16 ms (60 FPS) or 30 ms, to stay smooth without overloading the WebViews.
4. **Projection and normalization of the coordinates**:
   - Most services use the **Spherical Web Mercator (EPSG:3857)** projection.
   - Zoom levels (0 to 21) are converted and interpolated to keep an equivalent scale from one service to another.

---

## 6. Technology stack

For a Windows app that has to run several heavy web map services at once (WebGL, vector tiles, WebAssembly) while injecting custom scripts, two architectures stand out:

### Recommended option: Electron + TypeScript + React (or Svelte)
- **Why this choice?**
  1. **Full control of the WebViews**: Electron provides `WebContentsView` (successor of BrowserView), which shows several native web pages without the CORS restrictions of classic browser `<iframe>`s.
  2. **Preload scripts and fast IPC**: JavaScript can be injected before the site even runs (to intercept `history.replaceState` or AJAX calls, or to manipulate the DOM of the satellite selector).
  3. **Native multi-process**: each tab runs in its own Chromium process, so that a WebGL crash in Yandex does not block Google Maps or Apple Maps.
  4. **Modern interface**: a very responsive interface for the tab bar, the split view and the settings.

### Alternative option: C# .NET 8 / 9 + WPF + WebView2 (Microsoft Edge Chromium)
- **Pros**: slightly lower memory footprint on Windows, native integration with the Windows 11 Fluent Design API.
- **Cons**: less agile than the web ecosystem for injecting complex JavaScript and debugging several views interactively.

---

## 7. Detailed feature specifications

### 7.1 Display and layout
- **Tabbed mode**: quick navigation with keyboard shortcuts (`Ctrl+1`, `Ctrl+2`, etc.).
- **Dual split (side by side)**: horizontal or vertical split of the window.
- **Quad split (2x2 grid)**: the 4 major services at the same time.
- **Full screen (`F11`)**: toolbars hidden to leave all the room to the maps.

### 7.2 View synchronization
- **Global "Satellite / Map" switch**:
  - A click on the "Satellite" icon of the toolbar enables:
    - Satellite mode in Google Maps (`data=!3m1!1e3`)
    - Imagery mode in Apple Maps (`&t=k`)
    - Satellite mode in Yandex (`&l=sat`)
    - The matching aerial layer in Cartes.app / OSM.
- **Central crosshair synchronization**:
  - Option to show a discreet crosshair at the center of each map, to compare precisely the alignment of a building or a crossroads.

### 7.3 Bookmarks and history
- Saved places (bookmarks): name, latitude, longitude, zoom level.
- Export / import in the standard **GeoJSON** or **GPX** format.

---

## 8. Technical risks and solutions

| Risk | Potential impact | Solution |
| :--- | :--- | :--- |
| **DOM or URL structure changed by the publishers** (for example Google changes its URL scheme) | Synchronization temporarily broken | Architecture based on **modular provider profiles** (independent JSON files/scripts that can be updated without rebuilding the app). |
| **High memory usage** (3 or 4 Chromium WebViews active at once) | Slowdowns on modest PCs | Smart suspension (throttled background timers) of hidden tabs in single-tab mode, with instant reactivation when selected. |
| **Captcha / bot detection** | Blocked by Google or Yandex | Real local sessions and cookies kept (no headless scraping; the user interacts with a real standard Chromium WebView). |
| **Orientation differences (pitch, bearing, 3D)** | Offset when the 3D view is tilted | Optional north-up lock by default, with the possibility to synchronize the angle for the engines that support it. |

---

## 9. Suggested development roadmap

1. **Sprint 1: technical base and synchronization proof of concept**
   - Set up the Electron + React + TypeScript project.
   - Integrate 2 WebViews (Google Maps and Cartes.app).
   - Validate smooth two-way synchronization of coordinates and zoom.

2. **Sprint 2: additional services**
   - Add Apple Maps and Yandex Maps.
   - Support layer switching (Map / Satellite).
   - Anti-loop system (mutex and debounce).

3. **Sprint 3: ergonomics and advanced interface**
   - Customizable tabs and modern menu bar.
   - Split screen (2x1 and 2x2).
   - Unified search bar (geocoding API / Nominatim).

4. **Sprint 4: finishing touches, tests and Windows packaging**
   - Save user preferences and bookmarks.
   - Windows installer (`.exe` through Electron Forge / NSIS).
   - Memory and GPU optimization.
