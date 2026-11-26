// Builds what stands round the track, and the valley it lies in, from Kartverket's open height data.
//
//   node tools/surroundings-from-kartverket.mjs          rebuild from the rasters saved in tools/kartverket/
//   node tools/surroundings-from-kartverket.mjs --fetch  download them again from Kartverket's WCS first
//
// It writes:
// - src/surroundings-data.ts: every tree round the track, where the laser scan found its top, as tall as it stood.
// - src/assets/valley.bin: the valley round the track out to 20 km, its heights and how tall its cover stands (forest
//   or open land), for the hills and mountains on the horizon.
//
// It uses these sources and nothing else:
// - Kartverket's terrain model (DTM, bare ground) and surface model (DOM, the first thing the laser hit: treetops,
//   roofs, or the ground), © Kartverket, CC BY 4.0, from the national height model (NHM). Round the track they come
//   from the laser scan "Delområder Indre Sogn 10pkt 2019", flown in May 2019 at 10 points per square metre.
// - The choices under CHOICES, where the scan says nothing, such as which kind of tree a crown is. They are game
//   design, not measurements.
//
// Nothing here comes from aerial or satellite photos.
//
// Run it before tools/ground-from-osm.mjs, which reads the scan round the track for the forest.

import fs from 'node:fs';
import path from 'node:path';
import { deflateSync, gzipSync } from 'node:zlib';
import {
  frameToUtm,
  KARTVERKET_DIR,
  loadNearScan,
  MAP_D,
  MAP_W,
  NEAR_DOM,
  NEAR_DTM,
  rasterAt,
  readTiff,
  ROOT,
  TERRAIN_BASE,
  valueNoise,
} from './geo.mjs';

const OUT_TS = path.join(ROOT, 'src/surroundings-data.ts');
const OUT_BIN = path.join(ROOT, 'src/assets/valley.bin');
const WCS = (model) => `https://wcs.geonorge.no/skwms1/wcs.hoyde-${model}-nhm-25832`;

// ---------------------------------------------------------------------------------------------------------------
// CHOICES

const CHOICES = {
  /** The scan round the track reaches this far past the map's edges, metres: trees out here are still seen. */
  scanMargin: 100,
  /**
   * Valley grids: half their side, their spacing and the spacing of the samples each cell averages, metres. The near
   * one is laid over the far one. Kartverket's WCS only picks the nearest point when asked for a coarse grid, so each
   * cell is the mean of 3 × 3 samples, and its forest the share of them where the cover stands over `forestCover` m.
   */
  valley: { half: 6000, step: 30, sample: 10 },
  far: { half: 20040, step: 120, sample: 40 },
  forestCover: 2.5,
  /** A treetop is the highest point of the canopy within 1 m + this share of its height, and at least this tall. */
  topReach: 0.08,
  minTree: 3,
  /** A crown reaches out to where the canopy falls below this share of the top, and no further than `maxCrown` m. */
  crownEdge: 0.55,
  maxCrown: 5.5,
  /**
   * The scan can't tell a pine from a spruce or a birch, so its crowns are sorted by shape: one that falls away
   * steeply from its top (more than `spruceDrop` m within 1.5 m) is a spruce, a tall one with a flatter top (at least
   * `pineHeight` m) a pine, the rest birch. A third of what would be a birch at the forest's edge, and some noise,
   * keeps it mixed, as the woods round the track are: Scots pine, Norway spruce and birch.
   */
  spruceDrop: 1.7,
  pineHeight: 12,
  noiseSeed: 23,
  /** Canopy left uncovered by the crowns found, at least this tall, gets smaller trees, no closer than `fillSpacing`. */
  fillHeight: 2.5,
  fillSpacing: 2.6,
  /** A roof: the surface a plane to within this many metres over 3 × 3 m, over at least `roofArea` m². */
  roofFit: 0.12,
  roofArea: 8,
};

// ---------------------------------------------------------------------------------------------------------------
// --fetch

/** The UTM box round a frame rectangle, grown by `margin` metres. */
function utmBox(x0, y0, x1, y1, margin) {
  const corners = [[x0, y0], [x1, y0], [x0, y1], [x1, y1]].map(([x, y]) => frameToUtm(x, y));
  return [
    Math.floor(Math.min(...corners.map((c) => c[0])) - margin),
    Math.floor(Math.min(...corners.map((c) => c[1])) - margin),
    Math.ceil(Math.max(...corners.map((c) => c[0])) + margin),
    Math.ceil(Math.max(...corners.map((c) => c[1])) + margin),
  ];
}

/** Downloads one model over a UTM box, `step` metres a pixel, as a float32 GeoTIFF. */
async function getCoverage(model, box, step) {
  const url =
    `${WCS(model)}?service=WCS&request=GetCoverage&version=1.0.0&coverage=nhm_${model}_topo_25832&crs=EPSG:25832` +
    `&response_crs=EPSG:25832&bbox=${box.join(',')}&width=${Math.round((box[2] - box[0]) / step)}&height=${Math.round((box[3] - box[1]) / step)}&format=GeoTIFF`;
  const response = await fetch(url, { headers: { 'User-Agent': 'drifting01 tools/surroundings-from-kartverket.mjs' } });
  if (!response.ok) throw new Error(`Kartverket answered ${response.status} for ${model} ${box.join(',')}`);
  return Buffer.from(await response.arrayBuffer());
}

/** The 1 m models round the map, saved to tools/kartverket/ as sent, gzipped. */
async function fetchNear() {
  fs.mkdirSync(KARTVERKET_DIR, { recursive: true });
  const box = utmBox(0, 0, MAP_W, MAP_D, CHOICES.scanMargin + 20);
  for (const [file, model] of [[NEAR_DTM, 'dtm'], [NEAR_DOM, 'dom']]) {
    console.log(`Fetching ${path.basename(file)}…`);
    fs.writeFileSync(file, gzipSync(await getCoverage(model, box, 1), { level: 9 }));
  }
  const today = new Date().toISOString().slice(0, 10);
  fs.writeFileSync(
    path.join(KARTVERKET_DIR, 'NOTICE.txt'),
    `near-dtm.tif.gz and near-dom.tif.gz are Kartverket's national height model (NHM) round the track, as its WCS at
wcs.geonorge.no sent them on ${today}: the terrain model (DTM, bare ground) and the surface model (DOM, the first
surface the laser hit), 1 m a pixel over EPSG:25832 (ETRS89 / UTM 32N) E ${box[0]}–${box[2]}, N ${box[1]}–${box[3]},
float32 GeoTIFF, gzipped and otherwise unchanged. Here they come from the laser scan "Delområder Indre Sogn 10pkt
2019" (Terratec AS, flown in May 2019, 10 points per square metre).

src/assets/valley.bin is made from the same two models further out: 10 m samples over 12 km and 40 m samples over
40 km round the track, fetched by tools/surroundings-from-kartverket.mjs --fetch and averaged there, cell by cell,
without being kept here.

© Kartverket. Available under the Creative Commons Attribution 4.0 International licence (CC BY 4.0):
https://creativecommons.org/licenses/by/4.0/ — see https://www.kartverket.no/api-og-data/vilkar-for-bruk.

What is made from them: src/surroundings-data.ts and src/assets/valley.bin (by tools/surroundings-from-kartverket.mjs),
and the forest in src/assets/ground-map.png (by tools/ground-from-osm.mjs). The game credits "© Kartverket" with its other sources.
`,
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Trees

/** The canopy round the map on a 1 m grid in frame metres, lightly smoothed for finding tops. */
function canopyGrid(scan) {
  const m = CHOICES.scanMargin;
  const x0 = -m;
  const y0 = -m;
  const W = Math.ceil(MAP_W + 2 * m) + 1;
  const H = Math.ceil(MAP_D + 2 * m) + 1;
  const raw = new Float32Array(W * H);
  const surface = new Float32Array(W * H);
  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W; i++) {
      raw[j * W + i] = scan.canopy(x0 + i, y0 + j) || 0;
      surface[j * W + i] = scan.surface(x0 + i, y0 + j) || 0;
    }
  }
  // Roofs aren't trees: where the surface is a plane (within `roofFit` m over 3 × 3 m) for at least `roofArea` m²
  // and stands clear of the ground, it's taken off the canopy, with two metres round it for the eaves.
  const flat = new Uint8Array(W * H);
  for (let j = 1; j < H - 1; j++) {
    for (let i = 1; i < W - 1; i++) {
      if (raw[j * W + i] < 2) continue;
      const v = (di, dj) => surface[(j + dj) * W + i + di];
      let mean = 0;
      let gx = 0;
      let gy = 0;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) [mean, gx, gy] = [mean + v(di, dj) / 9, gx + (v(di, dj) * di) / 6, gy + (v(di, dj) * dj) / 6];
      let misfit = 0;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) misfit += (v(di, dj) - mean - gx * di - gy * dj) ** 2 / 9;
      if (Math.sqrt(misfit) < CHOICES.roofFit) flat[j * W + i] = 1;
    }
  }
  const roof = new Uint8Array(W * H);
  const seen = new Uint8Array(W * H);
  for (let start = 0; start < W * H; start++) {
    if (!flat[start] || seen[start]) continue;
    const cells = [start];
    seen[start] = 1;
    for (let k = 0; k < cells.length; k++) {
      const c = cells[k];
      for (const n of [c - 1, c + 1, c - W, c + W]) if (n >= 0 && n < W * H && flat[n] && !seen[n]) (seen[n] = 1), cells.push(n);
    }
    if (cells.length < CHOICES.roofArea) continue;
    for (const c of cells) for (let dj = -2; dj <= 2; dj++) for (let di = -2; di <= 2; di++) roof[Math.min(W * H - 1, Math.max(0, c + dj * W + di))] = 1;
  }
  for (let c = 0; c < W * H; c++) if (roof[c]) raw[c] = 0;
  const smooth = new Float32Array(W * H);
  for (let j = 1; j < H - 1; j++) {
    for (let i = 1; i < W - 1; i++) {
      let sum = 0;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) sum += raw[(j + dj) * W + i + di] * (di || dj ? (di && dj ? 1 : 2) : 4);
      smooth[j * W + i] = sum / 16;
    }
  }
  return { x0, y0, W, H, raw, smooth };
}

/** How far the canopy round a top stays a crown, averaged over eight directions, metres. */
function crownRadius(grid, i, j, top) {
  const { W, H, smooth } = grid;
  let total = 0;
  for (let d = 0; d < 8; d++) {
    const a = (d * Math.PI) / 4;
    let r = 0.5;
    for (; r < CHOICES.maxCrown; r += 0.5) {
      const ii = Math.round(i + Math.cos(a) * r);
      const jj = Math.round(j + Math.sin(a) * r);
      if (ii < 0 || jj < 0 || ii >= W || jj >= H) break;
      const v = smooth[jj * W + ii];
      if (v < top * CHOICES.crownEdge || v > top * 1.02) break;
    }
    total += r;
  }
  return Math.max(0.8, total / 8);
}

function findTrees(scan) {
  const grid = canopyGrid(scan);
  const { x0, y0, W, H, raw, smooth } = grid;
  const kindNoise = valueNoise(CHOICES.noiseSeed);
  const trees = [];
  const ringDrop = (i, j, top) => {
    let sum = 0;
    for (let d = 0; d < 12; d++) {
      const a = (d * Math.PI) / 6;
      sum += smooth[Math.round(j + Math.sin(a) * 1.5) * W + Math.round(i + Math.cos(a) * 1.5)];
    }
    return top - sum / 12;
  };
  const kindOf = (x, y, h, drop) => {
    const n = kindNoise(x / 9, y / 9);
    if (drop > CHOICES.spruceDrop + (n - 0.5) * 0.8) return 1;
    if (h >= CHOICES.pineHeight + (n - 0.5) * 4) return 0;
    return n > 0.68 ? 1 : 2;
  };
  for (let j = 3; j < H - 3; j++) {
    for (let i = 3; i < W - 3; i++) {
      const h = smooth[j * W + i];
      if (h < CHOICES.minTree) continue;
      const reach = Math.max(1, Math.round(1 + h * CHOICES.topReach));
      let top = true;
      for (let dj = -reach; dj <= reach && top; dj++) {
        for (let di = -reach; di <= reach && top; di++) {
          if ((!di && !dj) || di * di + dj * dj > reach * reach) continue;
          const ii = i + di;
          const jj = j + dj;
          if (ii < 0 || jj < 0 || ii >= W || jj >= H) continue;
          const v = smooth[jj * W + ii];
          // Ties go to the first in reading order, so a flat top is one tree.
          if (v > h || (v === h && (dj < 0 || (dj === 0 && di < 0)))) top = false;
        }
      }
      if (!top) continue;
      // The tallest return near the top is the tree's height; the smoothing only finds where it is.
      let tall = 0;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) tall = Math.max(tall, raw[(j + dj) * W + i + di]);
      const x = x0 + i;
      const y = y0 + j;
      trees.push({ x, y, h: tall, r: crownRadius(grid, i, j, h), kind: kindOf(x, y, tall, ringDrop(i, j, h)) });
    }
  }
  const found = trees.length;

  // Fill the canopy the crowns don't cover: undergrowth and the trees too close to a taller one to show a top.
  const covered = new Uint8Array(W * H);
  const cover = (t) => {
    const r = Math.ceil(t.r * 0.9);
    for (let dj = -r; dj <= r; dj++) {
      for (let di = -r; di <= r; di++) {
        const ii = Math.round(t.x - x0) + di;
        const jj = Math.round(t.y - y0) + dj;
        if (ii >= 0 && jj >= 0 && ii < W && jj < H && di * di + dj * dj <= r * r) covered[jj * W + ii] = 1;
      }
    }
  };
  trees.forEach(cover);
  const candidates = [];
  for (let j = 3; j < H - 3; j++) for (let i = 3; i < W - 3; i++) if (!covered[j * W + i] && smooth[j * W + i] >= CHOICES.fillHeight) candidates.push(j * W + i);
  candidates.sort((a, b) => smooth[b] - smooth[a]);
  const spacing = Math.ceil(CHOICES.fillSpacing);
  for (const c of candidates) {
    if (covered[c]) continue;
    const i = c % W;
    const j = (c - i) / W;
    let clear = true;
    for (let dj = -spacing; dj <= spacing && clear; dj++) for (let di = -spacing; di <= spacing && clear; di++) if (covered[(j + dj) * W + i + di] === 2) clear = false;
    if (!clear) continue;
    const h = raw[c];
    const x = x0 + i;
    const y = y0 + j;
    // Its crown in proportion to its height, and a conifer if it stands in tall forest, as the crowns round it do.
    const n = kindNoise(x / 9 + 40, y / 9);
    const kind = h >= CHOICES.pineHeight ? (n > 0.45 ? 1 : 0) : n > 0.55 ? 1 : 2;
    const tree = { x, y, h: Math.max(h, CHOICES.fillHeight), r: Math.min(3.2, Math.max(0.9, h * 0.2)), kind };
    trees.push(tree);
    cover(tree);
    covered[c] = 2;
  }
  return { trees, found, filled: trees.length - found };
}

// ---------------------------------------------------------------------------------------------------------------
// The valley

/**
 * A grid in frame metres, centred on the map: the ground's mean height above TERRAIN_BASE in quarter metres, the
 * share of it under forest (0 to 255), and the cover's mean height in quarter metres (up to 63.75 m), each the mean
 * of 3 × 3 samples fetched from Kartverket for the purpose.
 */
async function valleyGrid({ half, step, sample }) {
  const n = Math.round((half * 2) / step) + 1;
  const cx = MAP_W / 2;
  const cy = MAP_D / 2;
  // The frame is turned 1.7° from the grid, so the box reaches a little further than the square.
  const box = utmBox(cx - half - step, cy - half - step, cx + half + step, cy + half + step, sample * 2);
  console.log(`Fetching the valley, ${(half * 2) / 1000} km at ${sample} m…`);
  const [dtm, dom] = [readTiff(await getCoverage('dtm', box, sample)), readTiff(await getCoverage('dom', box, sample))];
  const heights = new Int16Array(n * n);
  const forest = new Uint8Array(n * n);
  const cover = new Uint8Array(n * n);
  const reach = Math.round(step / sample / 2);
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      let ground = 0;
      let wooded = 0;
      let tall = 0;
      let count = 0;
      for (let dr = -reach; dr <= reach; dr++) {
        for (let dc = -reach; dc <= reach; dc++) {
          const [E, N] = frameToUtm(cx - half + c * step + dc * sample, cy - half + r * step + dr * sample);
          // Off the land (the fjord) the models hold a no-data value, a vast number rather than NaN: skip it.
          const valid = (v) => v > -50 && v < 3000;
          const g = rasterAt(dtm, E, N);
          const top = rasterAt(dom, E, N);
          if (!valid(g)) continue;
          const standing = valid(top) ? Math.max(0, top - g) : 0;
          ground += g;
          wooded += standing > CHOICES.forestCover ? 1 : 0;
          tall += standing;
          count++;
        }
      }
      const i = r * n + c;
      heights[i] = count ? Math.round((ground / count - TERRAIN_BASE) * 4) : Math.round(-TERRAIN_BASE * 4);
      forest[i] = count ? Math.round((wooded / count) * 255) : 0;
      cover[i] = count ? Math.round(Math.min(63.75, tall / count) * 4) : 0;
    }
  }
  return { n, step, x0: cx - half, y0: cy - half, heights, forest, cover };
}

function writeValley(near, far) {
  const header = {
    format: 'drifting01 valley 2',
    note: 'Per grid, row by row from the frame top left: Int16 ground above 169 m and Uint8 cover height, both in quarter metres, between them Uint8 forest share of 255.',
    grids: [near, far].map((g, k) => ({ name: k ? 'far' : 'near', n: g.n, step: g.step, x0: g.x0, y0: g.y0 })),
  };
  const json = Buffer.from(JSON.stringify(header));
  const parts = [Buffer.alloc(4)];
  parts[0].writeUInt32LE(json.length, 0);
  parts.push(json);
  // Pad to two bytes so the heights can be read as they lie.
  if ((4 + json.length) % 2) parts.push(Buffer.alloc(1));
  for (const g of [near, far]) parts.push(Buffer.from(g.heights.buffer), Buffer.from(g.forest), Buffer.from(g.cover));
  const body = Buffer.concat(parts);
  const out = Buffer.concat([Buffer.from('VALY'), Buffer.from([2, 0, 0, 0]), deflateSync(body, { level: 9 })]);
  fs.writeFileSync(OUT_BIN, out);
  return out.length;
}

// ---------------------------------------------------------------------------------------------------------------

function writeTrees({ trees, found, filled }) {
  const kinds = ['pine', 'spruce', 'birch'];
  const counts = kinds.map((_, k) => trees.filter((t) => t.kind === k).length);
  const rows = [];
  const d = (v) => Math.round(v * 10);
  for (let k = 0; k < trees.length; k += 8) {
    rows.push('  ' + trees.slice(k, k + 8).map((t) => `${d(t.x)},${d(t.y)},${d(t.h)},${d(t.r)},${t.kind}`).join(', ') + ',');
  }
  const ts = `// Generated by tools/surroundings-from-kartverket.mjs: change that script and run it, rather than editing this file.
// From Kartverket's laser scan of the ground round the track (© Kartverket, CC BY 4.0): see tools/kartverket/NOTICE.txt.
//
// ${trees.length} trees: ${found} whose tops the scan shows, ${filled} more where its canopy has no top of its own.
// ${kinds.map((name, k) => `${counts[k]} ${name}`).join(', ')}, sorted by the shape of their crowns (a choice: see the script).

/** Kinds of tree, as TREES numbers them. */
export const TREE_KINDS = ['pine', 'spruce', 'birch'] as const;

/**
 * Every tree, five numbers each: x and y in frame decimetres (the map's top left corner, x across and y down), its
 * height in decimetres as the scan found it, the radius of its crown in decimetres, and its kind.
 */
export const TREES = new Int16Array([
${rows.join('\n')}
]);
`;
  fs.writeFileSync(OUT_TS, ts);
}

async function main() {
  const fetching = process.argv.includes('--fetch');
  if (fetching || !fs.existsSync(NEAR_DTM)) await fetchNear();
  const scan = loadNearScan();
  const trees = findTrees(scan);
  writeTrees(trees);
  const heights = trees.trees.map((t) => t.h).sort((a, b) => a - b);
  const q = (p) => heights[Math.floor(p * (heights.length - 1))].toFixed(1);
  console.log(`${trees.trees.length} trees (${trees.found} tops found, ${trees.filled} filling the canopy); heights ${q(0.1)}, ${q(0.5)}, ${q(0.9)} m at 10, 50, 90%.`);
  if (fetching || !fs.existsSync(OUT_BIN)) {
    const near = await valleyGrid(CHOICES.valley);
    const far = await valleyGrid(CHOICES.far);
    const bytes = writeValley(near, far);
    const wooded = (g) => `${Math.round((g.forest.reduce((s, v) => s + v, 0) / 255 / g.forest.length) * 100)}% forest`;
    console.log(`Valley: ${near.n}² at ${near.step} m (${wooded(near)}) and ${far.n}² at ${far.step} m (${wooded(far)}), ${(bytes / 1024).toFixed(0)} kB.`);
  } else console.log(`Kept ${path.relative(ROOT, OUT_BIN)}: --fetch remakes it from Kartverket's models.`);
  console.log(`Wrote ${path.relative(ROOT, OUT_TS)}.`);
}

await main();
