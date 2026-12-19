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
