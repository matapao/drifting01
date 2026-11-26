# DRIFTING01

A drifting game in the browser. Pick a car in stock trim or drift styling, get it sideways, hold the slide
and chain the points as the multiplier climbs. Keys or touch; on a phone, hold it sideways.

Play it on [zirbel.app](https://zirbel.app).

## Run, build and bundle

Node 22 or newer.

```
npm ci
npm run dev       # a dev server on port 5180
npm run build     # type-checks, then builds dist/
npm run bundle    # dist/ as a zirbel bundle, drifting01-<version>.tgz
```

Add `?fps` to the address (`http://localhost:5180/?fps`) for a readout of frames a second, the render scale and the
main thread's work on a frame. The game starts integrated graphics of about 2015 (Intel HD, UHD and Iris) at one pixel
per screen pixel. It goes by the time between frames: after two slow seconds it lowers the render scale, after three
fast ones it raises it again. "Held" in the readout means a step down didn't bring frames sooner (a browser held to
30 fps, or a busy machine), so it stopped lowering.

The light is a bright overcast day, so nothing casts a live shadow: the ground is darkened once where the sky is
hidden from it (under the trees, at the foot of the barriers), and the car carries a soft shadow of its own.

## Controls

- Keyboard: W or ↑ gas, S or ↓ brake and reverse, A D or ← → steer, Space e-brake, C camera, R back on
  track, P pause, M sound.
- Touch: put the left thumb down anywhere on the left and drag sideways to steer; gas, brake and e-brake
  are on the right. The menu in the top right corner has the camera, back on track and pause.

## Cars

Every car is openly licensed, and everything it's made from is in this repository:

- The Pro-am's model and textures are in `src/assets/car`, with their licence in `LICENSE.txt` there.
- The others are CC BY 4.0 models from Sketchfab, none with its NoAI flag. Their sources are in `sources/`.
  `tools/pack-cars.mjs` packs them into `src/assets/cars/*.car`, at nearly their full detail and in the game's
  own finishes, with their badges and lettering taken off and their wheels stood straight. Their textures aren't
  used: most are photos of real lamps, plates and lettering. Beside each packed car is a `.txt` with its source,
  author, licence and the changes made.

Made in this game's code, and MIT like it:

- Each car's lamp faces, drawn cell by cell as the real car's lamps are laid out (`src/car-lamps.ts`).
- A cabin for each car modelled without one, with live dials (`src/car-cabin.ts`, `src/car-gauges.ts`).
- The drift look: wheels, brakes, roll cage, bucket seats, harnesses, wing and livery (`src/car-wheels.ts`,
  `src/car-cabin.ts`, `src/car-style.ts`).
- How far each car may sit lower, lean and steer before a tyre would touch its bodywork, measured from its
  model (`src/car-fit.ts`).

## Licence and credits

The code is MIT (see `LICENSE`). Everything else is open too:

- Pro-am car: “Retro Car With Interior (PSX asset)” by [Bricchi Games](https://bricchi-games.itch.io/retro-car-with-interior), CC BY 4.0.
- S13: “1992 Nissan Silvia S13” by [bagged_ls](https://sketchfab.com/3d-models/1992-nissan-silvia-s13-6fa8f1948f954e3b980b5e96f203815a), CC BY 4.0.
- Laurel: “Nissan laurel c32” by [Okopchi](https://sketchfab.com/3d-models/nissan-laurel-c32-ae7e2f7f60d3489a94ce7a9ebb1f958a), CC BY 4.0.
- R32: “Nissan Skyline R32 GTR” by [Blue3D](https://sketchfab.com/3d-models/nissan-skyline-r32-gtr-e2a16f567a7e4d0ab99c0bd6460ba396), CC BY 4.0.
- 240Z: “Nissan 240z Rocket Bunny” by [danok98](https://sketchfab.com/3d-models/nissan-240z-rocket-bunny-2e8630e7c085464cb332cec0f5faaef0), CC BY 4.0.
- 350Z: “Nissan 350Z” by [Blue3D](https://sketchfab.com/3d-models/nissan-350z-0b6b898a28364c389b0ac82e9b476f1a), CC BY 4.0.
- MX-5: “1990 Mazda Miata NA” by [Ricy](https://sketchfab.com/3d-models/1990-mazda-miata-na-7acee5044310499f85df631b203227b5), CC BY 4.0.
- FD: “Mazda RX-7” by [Jiaxing](https://sketchfab.com/3d-models/mazda-rx-7-600f981cd5974bf5be71b488c3cacc43), CC BY 4.0.
- E30: “[FREE] BMW M3 E30” by [Martin Trafas](https://sketchfab.com/3d-models/free-bmw-m3-e30-ac3c7013434e403e8faff87948caf422), CC BY 4.0.
- E36: “BMW E36 M3” by [Martin Trafas](https://sketchfab.com/3d-models/bmw-e36-m3-762b90efd3dc413cb61c3e3c8097b8ac), CC BY 4.0.
- 240: “Volvo 240 styled sedan car downloadable” by [Libau Media](https://sketchfab.com/3d-models/volvo-240-styled-sedan-car-downloadable-66697669831b47cea7874fc8c4544e74), CC BY 4.0.
- The car models are changed for the game: see the notes beside each one. CC BY 4.0:
  https://creativecommons.org/licenses/by/4.0/
- Track and ground: Sogn Motorsportklubb's drift track at Kaupangerskogen, Sogndal, and its surroundings, from
  OpenStreetMap ([way 516158930](https://www.openstreetmap.org/way/516158930) and the map round it),
  [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright), ODbL 1.0. `tools/ground-from-osm.mjs`
  makes `src/track-geometry.ts` and `src/assets/ground-map.png` from the extract in `tools/osm/`; those two files
  are a Derivative Database of OpenStreetMap and are under the ODbL 1.0, not MIT (see `tools/osm/NOTICE.txt`).
  Nothing in the game is traced from aerial or satellite imagery.
- Heights, trees and valley: Kartverket's terrain and surface models (the national height model, and round the
  track the laser scan "Delområder Indre Sogn 10pkt 2019"), © Kartverket, CC BY 4.0. `tools/surroundings-from-kartverket.mjs`
  finds every tree round the track in the scan (`src/surroundings-data.ts`) and packs the valley out to 20 km
  (`src/assets/valley.bin`); the scan round the track is in `tools/kartverket/`, and `tools/ground-from-osm.mjs`
  takes the forest from it too.
- The look of the track: after Sogn Motorsportklubb's photos of it, © Sogn Motorsportklubb, and Statens vegvesen's
  road photos of road 5 beside it (NLOD 2.0, "Inneholder data under norsk lisens for offentlige data (NLOD)
  tilgjengeliggjort av Statens vegvesen"). They were looked at only: none of them is in the game or the repository,
  nothing is traced from them, and none with people in them was used. `tools/reference/README.md` lists each one
  and what was taken from it.
- Fonts: Teko and Saira Semi Condensed, SIL OFL 1.1, served with the game from the `@fontsource` packages.
- 3D engine: [three.js](https://threejs.org), MIT.
