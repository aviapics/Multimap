# MultiMap Desktop audit (2026-11-15)

> Context: personal project, not distributed, private repository at the time. Security findings are weighted accordingly: only those that really expose *your* machine or *your* accounts rank high.
>
> Scope: `src/` (about 2,960 lines: main, preloads, providers, renderer), `package.json`, `README.md`, `SPECIFICATIONS.md`.
> Method: full reading of the code, without running the app. Points marked **(to verify)** are strong assumptions that need to be confirmed by running it.
>
> Line numbers refer to the code as it was on the day of the audit.

---

## Progress

| Date | Items | Commit |
|---|---|---|
| 2026-11-15 | Q1 (git), S1, B1, B2 (+ bookmark deletion), B3, B5 partly (single timer) | `4a32a02` |
| 2026-11-15 | B4, Q4 (36 `node:test` tests), Q7 | `6832f4c` |
| 2026-11-15 | Electron 44.11.3 (GHSA-jr5w-w6x2-84p9) | `9406a11` |
| 2026-11-15 | P2 (host-side detection only), B5 (per-map lock on the expected value), B6 (leader = real interaction), Q5 partly (geolocation preload, minimap click), native layer switch in Bing/Apple/Yandex | `eb9aaf3` |
| 2026-11-15 | S2, S3, S4, S5, S6, B7, B8, B9 (French coordinates, Yandex selectors), Q5 (window IPC, F12), Q8 (CSS), P4 (webRequest filter) | `c7c002c` |
| 2026-11-15 | F2 (choice of maps in Duo), P1 steps 1-2 (sync at the end of the gesture, applyViewScript per provider, Bing through MapLibre and Apple through MapKit without reload) | `3d30ba4` |
| 2026-11-15 | Q2 (geo.js), Q3 (provider logic in providers.js: consent, CSS, storage cleanup; global layer through synchronizeViews), P3 (start:gpu option), D1 (README, status of the spec), Yandex sidebar collapsed automatically | `59216a2` |
| 2026-11-15 | F1 (session restored), F5 (rename, GeoJSON export/import), F6 (keyboard in suggestions, Nominatim through the main process at 1 req/s), F7 (copy formats), F10 (desktop shortcut), F3 (per-pane lock), F4 (OpenStreetMap, configurable grid), F8 (mirror cursor), F9 (decimal zoom); fixes: no implicit leading map any more (drift), Yandex/Apple coordinates starting with 2, position reported by Yandex corrected for the sidebar, Bing (largest MapLibre instance), quieter Chromium log, interface loading test | `3b3d5a2` |
| 2026-11-15 | P3: hardware acceleration on by default (validated), npm run start:cpu as a fallback; Bing aligned on the center of the pane (search bar); .gitattributes (LF) | `4d41d29` |
| 2026-11-15 | F4 (continued): IGN Géoplateforme (Plan IGN v2, aerial photos) and Esri (Street Map, World Imagery) through a local Leaflet page | `c8fa249` |
| 2026-11-15 | Sentinel-2 cloudless (EOX, 2025 edition) as worldwide satellite imagery; Google Satellite: distance to zoom calibration, and all maps aligned on an integer zoom when a visible map does not support decimals | `3414783` |
| 2026-12-19 | Coordinate search: DMS, decimal minutes, hemisphere letters, `geo:` URIs, Google Maps / OpenStreetMap links; recognized position shown as a suggestion | `7ae8fb9` |
| 2026-12-19 | "Map only" mode, on by default: hides each site's own interface, keeps the map and its copyright notices | `ea4d4a6` |
| 2026-12-19 | "Map only" mode on Yandex: the CSS targets the container shared by the canvas (Map) and the image tiles (Satellite) | `6958a2a` |
| 2026-12-19 | OSM, IGN, Esri and Sentinel-2 can be dragged in "map only" mode | `56d1259` |
| 2026-12-19 | Apple Maps aligned with the other maps: padding removed, view read from the MapKit object | `50d81cd` |
| 2026-12-19 | Orders lost by a page being replaced are sent again | `1448cde` |
| 2026-12-19 | Whole interface in English, with a test | `a9d4633` |
| 2026-12-19 | Self-correcting synchronization engine, simulator and random sessions | `2007bcb` |
| 2026-12-19 | NASA FIRMS active fires overlay, 24 hours and 7 days | `23046cb` |
| 2026-12-19 | Header controls kept inside the window | `beb1e02` |
| 2026-12-19 | Tests on the real map sites (`npm run test:sites`) and screenshot generator | `ea12cbd` |
| 2026-12-19 | Code comments, test names and documents in English | `c153419` |
| 2026-12-19 | README in English with screenshots | `c116e3b` |
| 2026-12-19 | Development loop: developer, reviewer and validator agents | `0564382` |
| 2026-12-19 | Full screen (F11): only the chosen maps, each with the name of its service | `a784e35` |
| 2026-12-19 | Launcher `MultiMap.cmd`, and desktop shortcut fixed on a fresh copy | `51de219` |
| 2026-12-19 | Help page (F1) | `8776285` |
| 2026-12-19 | Ready-to-use Windows version (`npm run build`) | `80edfd4` |

Still open:
- Yandex without reload (its page has to be inspected).
- Street View opened in Google during a burst of quick actions can stay open on an older place or layer (11 of 3,982 random simulated sessions). The next move or layer change brings Google back.
- Google overlays: an ordinary map address carrying `!5m1!1e3` (probably the bicycling layer) would be read as Satellite. Not verified on the real site.
- The FIRMS tile address used by the fires overlay is not documented by NASA and may change.

---

## Summary

The app basically works, and the code is readable, well commented and consistent (one central state, providers isolated in `providers.js`). Main weaknesses:

1. **Synchronization = full page reload.** Each move reloads the 3 other maps through `location.replace()`. This is the likely cause of the slowness and of the "bounces". The README announces "60 FPS", which is not the case.
2. **Several visible features are broken or wrong**: the crosshair is not centered on the maps, adding a bookmark uses `prompt()` (not supported by Electron), and panes that become visible after a layout change show an outdated position.
3. **One really dangerous security setting**: `ignore-certificate-errors` is enabled for the whole app, in which you can sign in to your Google account.
4. **No version control**: the folder is not a git repository (no `.git`, no `.gitignore`).
5. **Redundant movement detection**: 4 mechanisms in parallel (guest polling every 200 ms, host polling every 250 ms, IPC, `did-navigate*` events), plus many overlapping 400 ms timers.

---

## Priorities (suggested order)

| # | Action | Effort | Benefit |
|---|---|---|---|
| 1 | `git init` + `.gitignore` + first commit | 5 min | Safety net before any change |
| 2 | Remove `ignore-certificate-errors` (S1) | 2 min | Real security |
| 3 | Fix the crosshair (B1), bookmarks (B2), resync on layout change (B3) | 1–2 h | Visible features |
| 4 | Unit tests for `parseUrl`/`getUrl` (Q4) | 1–2 h | Detect URL changes made by the providers |
| 5 | Simplify movement detection (P2) and the mutex (B5) | ½ day | Stable sync |
| 6 | Sync without reload, provider by provider (P1) | 1–3 days | Smoothness (the big one) |
| 7 | XSS/innerHTML cleanup (S3), dead code, docs | ½ day | Hygiene |
| 8 | Features (F*) | as you like | Comfort |

---

## 1. Functional bugs

### B1. The crosshair is not at the center of the maps · **High**
[styles.css:740](src/renderer/styles.css#L740), [index.html:158](src/renderer/index.html#L158)

A single `.crosshair-overlay` is placed at `top:50%; left:50%` of **the whole window**, header included.
- In a 2×2 grid, it falls on the intersection of the 4 maps, so on none of them.
- In single view, it is shifted up by about 52 px (half of the 104 px header), while the providers center the map on the webview area.

Since the crosshair is meant to compare alignment to the pixel, it is unusable as it is.

**Suggestion**: add one crosshair per `.pane-webview-wrapper` (already `position: relative`), and toggle a class on `#viewsContainer` to show or hide them. Note that Google and Yandex have side panels that shift the visual center. Check that Google's `@lat,lng` point is really the center of the webview.

### B2. "+ Add" a bookmark does not work · **High** (to verify)
[app.js:810](src/renderer/app.js#L810)

`window.prompt()` is not implemented in Electron: it returns `null`/`undefined` or throws, so the function exits immediately.

**Suggestion**: a small inline field in the bookmarks dropdown (input + OK button). Also add deleting and renaming a bookmark, which do not exist today.

### B3. Panes shown again display an old position · **High**
[app.js:637](src/renderer/app.js#L637), [app.js:471](src/renderer/app.js#L471)

`synchronizeViews` only updates the **visible** panes. Example: browse in single Google view, then switch to the grid. Bing, Apple and Yandex stay where they were, and nothing resynchronizes them when the layout or the tab changes.

Side effect: `setGlobalLayer` acts on **all** panes, hidden ones included, so the two behave inconsistently.

**Suggestion**: in `updatePanesVisibility()`, for each pane that goes from hidden to visible, send `getUrl(state…)` if its position differs from the current state (keep the last position applied per pane).

### B4. The layer is not applied to Bing when the sync goes through `setView` · **Medium**
[app.js:480](src/renderer/app.js#L480)

If the layer is changed from a map's own interface (`LAYER_DETECT`, then `setGlobalLayer(…, false)`, then `synchronizeViews`), Bing only receives `setView({center, zoom})`. Its style (road or aerial) does not change.

**Suggestion**: also pass `mapTypeId` to `setView`, or force the URL path when the layer has changed.

### B5. The global mutex is a race between timers · **Medium**
[app.js:531-534](src/renderer/app.js#L531-L534), [app.js:595-598](src/renderer/app.js#L595-L598), [webview-preload.js:353](src/webview-preload.js#L353)

Each call to `synchronizeViews` / `setGlobalLayer` schedules its own `setTimeout(() => isApplyingSync = false, 400|600)`. If two syncs follow each other within 400 ms, the timer of the first releases the lock during the second. The fixed 400 ms do not match anything real either, since pages often take longer to reload.

On the guest side, the preload's `isApplyingSync` is reset by the page reload that `location.replace()` causes, so it protects nothing.

**Suggestion**: drop the time-based lock for a **per-target lock based on the expected value**. Store the view `{lat,lng,zoom,layer}` sent to each webview. Any URL reported by that webview that matches this view (within the tolerance) is an echo and is ignored. If the time-based lock is kept, use a single `clearTimeout` per timer.

### B6. Hovering a map is enough to make it the leader · **Medium** (to verify)
[app.js:346](src/renderer/app.js#L346)

`mouseenter` on a pane sets `lastInteractedProvider`. If the mouse crosses a map that is finishing its reload after a sync, its URL corrections (rounded zoom, URL rewritten by the site) become the new leading position, which causes drift and back-and-forth moves.

Also, mouse events over a `<webview>` normally do not reach the host DOM. These host listeners are therefore mostly useless, and the reliable signal is the `user-interaction` IPC sent by the guest preload.

**Suggestion**: choose the leader only on `pointerdown` / `wheel` / `keydown` coming from the guest, never on hover.

### B7. Log entries pile up in the DOM without limit · **Medium**
[app.js:144](src/renderer/app.js#L144), [app.js:158](src/renderer/app.js#L158)

`state.logs` is limited to 500 entries, but `appendLogToDom` adds lines to the DOM and never removes any, even when the console is closed. Each sync produces 3 to 5 logs, so memory grows over a long session.

**Suggestion**: remove `logsBody.firstChild` beyond 500 lines, and write nothing to the DOM while the drawer is closed (rebuild on opening with `refreshLogsView`).

### B8. Keyboard shortcuts · **Low**
[app.js:935-951](src/renderer/app.js#L935-L951)

- `F11` maximizes the window instead of going full screen (the spec plans full screen with the bars hidden).
- `Ctrl+1..4` (planned in the spec) are not implemented.
- Shortcuts stop working as soon as a map has the focus, because `keydown` goes to the guest webview.

**Suggestion**: declare the shortcuts in the main process through `before-input-event` on each `webContents` (host and guests), or through a hidden menu with accelerators.

### B9. Various small defects · **Low**
- The startup message says "Google & Bing tandem by default", while the 4-map grid is the default ([app.js:124](src/renderer/app.js#L124)).
- Clicking a tab in grid mode forces the "Tabs" mode. This is debatable: the pane could be highlighted instead.
- The Duo modes always show Google + Bing (`idx < 2`), without any choice ([app.js:646](src/renderer/app.js#L646)).
- Coordinate input does not accept the French decimal comma (`48,8584 2,2945`), and an out-of-range latitude is silently corrected instead of being reported.
- Google's `load` handler ([webview-preload.js:303](src/webview-preload.js#L303)) compares the URL with `lastUrl`, which already holds the initial URL: its condition is almost always false (dead code in practice).
- The Yandex consent selector `button[class*="cookie"]` can click any button whose class contains "cookie".

---

## 2. Performance

### P1. Each sync fully reloads the other maps · **High** (the big one)
[webview-preload.js:347](src/webview-preload.js#L347)

For Google, Apple and Yandex, `update-url` does `window.location.replace(newUrl)`, a full navigation: HTML, JS, tiles, WebGL. With 4 maps and `disableHardwareAcceleration()`, this is heavy. It is also what requires a 120 ms debounce and a time-based mutex.

**Suggestion**, most worthwhile first:
1. **Synchronize at the end of the gesture** rather than during it: wait for `pointerup` + inertia, or about 300 ms without a URL change. There is then a single reload per gesture.
2. **In-page JS API per provider**, keeping the reload as a fallback. Move these strategies to `providers.js` as `applyView(wv, view)`:
   - Bing: already done, but by scanning `for (k in window)` at each sync. Cache the map object once found (`window.__mmMap`).
   - Yandex: `ymaps` / map instance if exposed (to explore).
   - Apple: MapKit JS (`mapkit.maps[0].setCenterAnimated` / `region`), to explore.
   - Google: no public API on maps.google.com. Keep the URL, or simulate wheel/drag as a last resort (fragile).
3. Radical option: replace Google, Bing and Apple with their **official SDKs** in a local page (Maps JS API, MapKit JS, Yandex JS API). Sync would be perfect and without reload, but API keys and free quotas are needed. For personal use, the free quotas are more than enough. **This is the clean solution if smoothness comes first**, at the cost of the sites' own interface (Street View, reviews, etc.).

### P2. Four detection mechanisms in parallel · **Medium**
- Guest polling every 200 ms in each webview ([webview-preload.js:125](src/webview-preload.js#L125)).
- Host `getURL()` polling every 250 ms ([app.js:104](src/renderer/app.js#L104)).
- `url-changed` IPC, `history` hook (twice: main world and preload world).
- `did-navigate-in-page` + `did-navigate`.

The same change is therefore handled up to 4 times. In addition, injecting an inline `<script>` into the main world ([webview-preload.js:44](src/webview-preload.js#L44)) is **probably blocked by Google Maps' CSP** (script-src with a nonce) (to verify in the webview console).

**Suggestion**: Electron natively emits `did-navigate-in-page` on `pushState`/`replaceState`/`hash`. Test whether this event is enough on its own. If so, remove the `history` hooks, both pollings and the script injection. Otherwise keep **one** polling, on the host side, and one hook through `contextBridge.executeInMainWorld` (not subject to the page's CSP).

### P3. Hardware acceleration disabled · **Medium**
[main.js:19](src/main.js#L19)

The 4 WebGL maps are rendered by the CPU (SwiftShader). This is probably a workaround for a graphics bug, and the reason is not documented.

**Suggestion**: test again without this line, with the current Electron version and drivers. If a problem remains, try `--disable-gpu-compositing` or `--use-angle=d3d11` instead, or make the option configurable (environment variable or configuration file).

### P4. Miscellaneous · **Low**
- Hidden panes (`display:none`) keep running. Pause the timers and rendering of hidden webviews with `backgroundThrottling`, or unload them (`about:blank`) after some time.
- A 400 ms interval clicks the consent buttons for 6 s at each page load, so at each sync as long as P1 is not solved.
- `onBeforeSendHeaders` runs on **all** requests of all maps. Use the `{ urls: ['*://*.google.com/*', …] }` filter of the `webRequest` API.

---

## 3. Security (weighted for personal use)

### S1. Global `ignore-certificate-errors` · **High**
[main.js:22](src/main.js#L22)

This setting disables **all** TLS verification for the whole app: webviews, Nominatim fetch, persistent session. On a public Wi-Fi, anyone can intercept the session (including the Google cookies of the `persist:multimap` partition, if you sign in). The comment mentions "minor warnings". Those warnings are noise in the console and do not justify this setting.

**Suggestion**: remove the line. If a specific error comes back, handle it with `app.on('certificate-error')` and a filter on the host.

### S2. Anti-frame headers removed for nothing · **Medium**
[main.js:93-107](src/main.js#L93-L107)

Removing `X-Frame-Options` and `frame-ancestors` is useless with `<webview>`, which is not an iframe. It does weaken the anti-clickjacking protection of every loaded site. Only lowercase headers are handled anyway.

**Suggestion**: remove the whole `onHeadersReceived` block, then check that the 4 maps still show.

### S3. `innerHTML` fed with external data · **Medium**
[app.js:168](src/renderer/app.js#L168), [app.js:746](src/renderer/app.js#L746), [app.js:795](src/renderer/app.js#L795)

Several values reach `innerHTML` without escaping:
- `display_name` from Nominatim (OSM data, which anyone can edit);
- bookmark names;
- the search query and the webview URLs, through `logEvent`.

The main window exposes `multimap.openExternal(url)` without a protocol filter and has `webviewTag: true`. An injection could therefore start an arbitrary protocol on the machine. The risk is low in practice, but the fix is simple.

**Suggestion**:
- use `textContent` everywhere. For logs, pass a structured message (`{text, highlights}`) rather than HTML;
- in `preload.js`, only allow `https:` in `openExternal`;
- add a strict CSP to `index.html` (`default-src 'self'; connect-src https://nominatim.openstreetmap.org; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com`).

### S4. Electron hardening · **Low**
- The main window runs with `sandbox: false` ([main.js:124](src/main.js#L124)), only to be able to call `require('path')` in the preload. Compute the path of the guest preload in `main.js`, pass it through `additionalArguments` or an `ipcRenderer.sendSync`, then enable the sandbox again.
- No `will-attach-webview`: nothing prevents a webview from being created with other `webPreferences`. Add this handler to enforce the preload and the isolation.
- `allowpopups` without `setWindowOpenHandler`: popups opened by the sites create uncontrolled `BrowserWindow`s. Redirect them to `shell.openExternal` (https only) or deny them.

### S5. Hard-coded Google consent cookie · **Info**
[main.js:55-77](src/main.js#L55-L77)

The `SOCS` value is dated 2024-07-09 (`gws_20240709`). Google can invalidate it at any time, and the consent page would come back. The cookie is also injected twice (through `cookies.set` and in each header). The `url.includes('.google.')` test also catches unrelated URLs that contain this string.

**Suggestion**: keep only `cookies.set`, and rely on the `consent.google.com → continue` redirection as a fallback. Isolate the value in a commented constant.

### S6. User-Agent frozen on Chrome 126 · **Low**
[main.js:26](src/main.js#L26)

Electron 44 embeds a much more recent Chromium. Announcing a UA that does not match the real capabilities (Client Hints, features) is a classic bot signal for Google and Yandex, and can cause captchas or an "unsupported browser" page.

**Suggestion**: build the UA from `process.versions.chrome`, or simply remove the `Electron/x.y` token from the default UA.

---

## 4. Code quality and architecture

### Q1. No git · **High**
The folder is not a repository (`git status` → *not a git repository*), although you mention a private repository: either the `.git` is elsewhere, or it was never initialized. Before any rework:
```
git init
echo node_modules/ > .gitignore
git add . && git commit -m "Initial state before audit"
```

### Q2. Duplicated normalization code · **Medium**
The latitude clamp `Math.max(-85.0511, …)`, the longitude wrap `((lng+180)%360+360)%360-180` and the zoom clamp are copied about ten times in `providers.js` and `app.js`.

**Suggestion**: create a `geo.js` module with `clampLat`, `wrapLng`, `clampZoom` and `normalizeView(view)`, used everywhere.

### Q3. Provider-specific logic scattered in `app.js` · **Medium**
`synchronizeViews` and `setGlobalLayer` contain `if (p.id === 'bing')` / `if (p.id === 'google')` branches ([app.js:478](src/renderer/app.js#L478), [app.js:562](src/renderer/app.js#L562)). Likewise, the Google and Yandex DOM selectors are hard-coded in the guest preload.

**Suggestion**: extend each provider with `applyView(wv, view)`, `applyLayer(wv, layer)` and possibly `guestCss`/`consentSelectors`. `app.js` then only loops over the providers. This is exactly the "modular provider profiles" idea of the spec (§8), and adding OSM, Cartes.app or IGN becomes trivial.

### Q4. No tests, although the core is perfectly suited to them · **Medium**
`parseUrl` / `getUrl` are pure functions, and they are the first that will break when a provider changes its URL format.

**Suggestion**: write `test/providers.test.js` with `node:test` (no dependency to add):
- `parseUrl(getUrl(v)) ≈ v` round trips for each provider;
- a set of **real URLs** copied from each site (`@lat,lng,850a,35y`, `1500m`, `!3d…!4d…`, Bing `cp=…%7E…`, reversed Yandex, Apple `center=`…);
- `"test": "node --test"` in `package.json`.

### Q5. Dead code / unused APIs · **Low**
- `window-minimize/maximize/close` IPC: the window has a native frame and no button of the interface calls these APIs.
- `toggle-devtools` is exposed but cannot be called from anywhere. With `Menu.setApplicationMenu(null)`, there is no `Ctrl+Shift+I` either. Suggestion: an `F12` shortcut to `toggleDevTools`, for the host and for the hovered webview (`wv.openDevTools()`).
- Neutralizing geolocation in the preload world ([webview-preload.js:21-33](src/webview-preload.js#L21-L33)) has no effect, since this world is isolated from the page. `setPermissionRequestHandler` already denies it. This block and its injected copy can be removed.
- The `.pane-provider-select` CSS class is not used.
- The DOM click on the Google minimap (`tryToggleGoogleLayerDom`) is followed 120 ms later by a `loadURL` that does the work anyway. This click can even switch the layer the wrong way.

### Q6. `localStorage.clear()` on Google at each switch to Map · **Low**
[webview-preload.js:324](src/webview-preload.js#L324), [main.js:50](src/main.js#L50)

google.com's localStorage and sessionStorage are cleared at each start and at each switch to Map, which loses the site's preferences. This works around Google remembering the satellite mode. Once the URL carries the layer (`!1e3` present or absent), it is probably no longer needed (to verify).

### Q7. `package.json` · **Low**
- Add `"private": true` (prevents an accidental `npm publish`).
- Fill in `description`, and replace the dummy `test` script (see Q4).
- Optional: `"lint": "eslint src"` with a minimal configuration.

### Q8. CSS · **Low**
- `* { user-select: none }` prevents selecting the text of the logs and the coordinates. Enable it again on `.logs-body`.
- `height: calc(100% - 104px)` hard-codes the height of the bars ([styles.css:616](src/renderer/styles.css#L616)). `.app-container` is already a flex column, so `flex: 1; min-height: 0` is enough.
- Google Fonts is loaded from the network. Offline, the fallback font applies (not a problem). The fonts can be bundled locally.

---

## 5. Documentation

### D1. README and SPECIFICATIONS no longer match the code · **Low**
- The spec lists **Cartes.app** and OSM as providers, the **React + TypeScript** stack and **WebContentsView**. The code uses **Bing**, plain JS and `<webview>`.
- The README promises "60 FPS smoothing", "automatic suggestions" (true) and "custom" bookmarks (broken, see B2).
- The README uses `cd f:\GitHub\Multimap` (hard-coded local path).

**Suggestion**:
- mark the spec as "vision / backlog";
- keep an "Actual state" and a "Known limitations" section in the README (reload at each sync, Google without an API, etc.);
- document **why** hardware acceleration is off (P3).

### D2. `<webview>` vs `WebContentsView` · **Info**
Electron officially advises against `<webview>` (architecture bugs, uncertain future) and recommends `WebContentsView`. Migrating would be expensive, since the main process would have to handle the layout. It is not urgent for a personal project, but keep it in mind if `<webview>` breaks after an Electron update.

---

## 6. Feature ideas

Sorted by usefulness / effort, most worthwhile first:

| ID | Idea | Effort |
|---|---|---|
| F1 | **Remember the last session** (position, zoom, layer, layout, sync on/off) in `localStorage` and restore it at launch | S |
| F2 | **Choose the provider of each pane** (dropdown in `.pane-toolbar`; the `.pane-provider-select` CSS class already exists) | M |
| F3 | **Per-pane sync lock** (§3.1 of the spec mentions "temporarily unsyncing a tab") | S |
| F4 | Add **OpenStreetMap, IGN Géoportail/Cartes.app, Esri World Imagery** (hash URLs, easy to synchronize, without reload) | S per provider (after Q3) |
| F5 | Bookmark management: delete, rename, reorder, **GeoJSON export/import** (spec §7.3) | M |
| F6 | Keyboard navigation in the search suggestions (↑ ↓ Enter Esc), and compliance with the Nominatim policy (≤ 1 request/s, User-Agent identifying the app: generic name, no email) | S |
| F7 | Copy the coordinates in several formats (DD, DMS, Google/OSM link) | S |
| F8 | Mirror cursor: a dot showing the hovered position on the other maps (spec §3.1). Needs a pixel ↔ lat/lng conversion per provider | L |
| F9 | Fractional zoom: Google accepts `16.5z`, but `getUrl` rounds to an integer. Keep the decimal where the provider accepts it | S |
| F10 | Windows launch shortcut / minimal packaging (`electron-builder --dir`) to avoid `npm start` | S |

---

## Appendix: inventory on the day of the audit

| File | Lines | Role |
|---|---|---|
| [src/main.js](src/main.js) | 185 | Window, session, cookies, headers, window IPC |
| [src/preload.js](src/preload.js) | 18 | `window.multimap` bridge |
| [src/webview-preload.js](src/webview-preload.js) | 356 | URL detection, consent, Yandex CSS, host orders |
| [src/providers.js](src/providers.js) | 209 | `getUrl` / `parseUrl` × 4 |
| [src/renderer/app.js](src/renderer/app.js) | 954 | State, sync, layouts, search, bookmarks, logs |
| [src/renderer/index.html](src/renderer/index.html) | 203 | UI |
| [src/renderer/styles.css](src/renderer/styles.css) | 1,037 | Theme |
| `src/icon.png` | 577 KB | Icon. A multi-resolution `.ico` would suit Windows better and be much lighter |

Dependencies: only `electron@44.8.0` (dev). No other third-party dependency, so a minimal supply chain surface.
