# Roadmap

Ideas for the next versions. Nothing here is available yet, and there are no dates.

## Control MultiMap from an AI or another program

Let an AI assistant or a script drive the app, through a small server built into MultiMap. It would offer the same commands in two forms: [MCP](https://modelcontextprotocol.io) for AI assistants, and plain HTTP/JSON for other programs.

### Commands

- [ ] Go to an address or coordinates, with a zoom level
- [ ] Read the current state: position, zoom, maps on screen
- [ ] Choose the maps, the layout, Map or Satellite, and the fire overlay
- [ ] List, open and add bookmarks
- [ ] Capture the maps as an image

### Requirements

- [ ] The server is off by default and only reachable from the same computer
- [ ] Every request needs a secret key, and requests coming from web pages are refused
- [ ] No command deletes bookmarks or runs code
- [ ] Captures have their own setting, off by default: the terms of the map providers may restrict sending their images to an AI
- [ ] A command answers once the maps are ready, because Google and Yandex reload at each move
- [ ] Check which assistants can connect directly, and which ones need a relay program
- [ ] Automatic tests, and a section in the README and in the help page (F1)

## Show the date of the imagery

Show on each map, in Satellite view, when the image at the center was taken. Feasibility checked on 2026-12-19, at a few places only:

| Map | Available | Source |
|---|---|---|
| Esri | Day of capture, resolution, satellite | Public metadata of World Imagery |
| IGN | Day of the flight, resolution (France) | Public flight index of the Géoplateforme |
| Bing | Range of dates, sometimes several years wide | Headers of the image tiles, not documented |
| Sentinel-2 | Year of the mosaic | Already known by the app |
| Google, Apple | Nothing usable: only a copyright year | |
| Yandex | Nothing reliable: a copyright year that depends on the place, which is not a capture date | |

- [ ] Show the date next to the map name, full screen included, and "date unknown" when there is none
- [ ] Never present a copyright year as a capture date
- [ ] Check that the Bing dates match the images shown by its site
- [ ] Ask for the date only once the maps have stopped moving
- [ ] Tell in the README and the help page that these services receive the position

## Add other maps, including your own WMS and WMTS services

IGN, Esri and Sentinel-2 already share a local Leaflet page, which can display other tile services and follows the other maps without reloading.

### Built-in maps

- [ ] Choose which services to add next, after checking their terms of use

### Maps added by the user

- [ ] Add a map from a WMS, WMTS or XYZ (`{z}/{x}/{y}`) address
- [ ] Read the capabilities of a WMS or WMTS service and choose a layer in a list
- [ ] Choose one layer for Map and, optionally, another for Satellite
- [ ] Test the service before saving it, with a clear message when it fails
- [ ] Rename, edit and remove these maps, export and import them
- [ ] Use them like the others: panes, tabs, full screen, synchronization, saved session

### Requirements

- [ ] Only services in Web Mercator (EPSG:3857) at first: other projections would not line up with the other maps
- [ ] HTTPS addresses only, and the local page may only load images from the services the user has added
- [ ] Always show the attribution of the service
- [ ] Keys contained in an address stay on the computer, and are left out of exports unless the user asks for them
- [ ] The interface must stay usable with more than eight maps (tabs, shortcuts)
- [ ] Add these maps to the synchronization simulator
