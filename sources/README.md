# Car sources

The car models the game's packed cars (`src/assets/cars/*.car`) are made from, by `tools/pack-cars.mjs`. Each
folder holds a model as Sketchfab hands it out in glTF form, `scene.gltf` and `scene.bin`, with its
`license.txt`. The textures that came with them aren't used by the game and are left out: most are photos of
real lamps, number plates and lettering. The game draws its own lamp faces instead (`src/car-lamps.ts`).

Every model here is CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/), by the author its `license.txt`
names, and none carries Sketchfab's NoAI flag. The packed cars are changed from these: see the `.txt` beside
each one in `src/assets/cars`.

To rebuild the packed cars: `node tools/pack-cars.mjs`, or `node tools/pack-cars.mjs <id>` for one.
