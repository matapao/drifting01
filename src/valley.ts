// The valley round the track out to 20 km: the hillsides, the mountains on the horizon and the fjord arms between
// them. From Kartverket's terrain and surface models (© Kartverket, CC BY 4.0), packed by
// tools/surroundings-from-kartverket.mjs into assets/valley.bin: a 30 m grid over 12 km and a 120 m grid over 40 km,
// each with the ground's height, how much of it is forest and how tall its cover stands. What open land is (fields,
// heath, bare rock, snow) goes by height and slope, a choice for the game.

import { BufferGeometry, Color, Float32BufferAttribute, Mesh, MeshBasicMaterial } from 'three';
import { unzlibSync } from 'three/addons/libs/fflate.module.js';
import valleyUrl from './assets/valley.bin?url';
import { clamp, lerp, TAU } from './math';
import { sunDirection } from './stage';
import { heightAt } from './terrain';
import { MAP_D, MAP_W, ORIGIN_X, ORIGIN_Z } from './track-data';

interface Grid {
  n: number;
  step: number;
  /** Frame metres of the first sample: x across the map, y down it. */
  x0: number;
  y0: number;
  /** Ground above 169 m, quarter metres. */
  heights: Int16Array;
  /** Share of the cell under forest, of 255. */
  forest: Uint8Array;
  /** Mean height of the trees or buildings over the ground, quarter metres. */
  cover: Uint8Array;
}

type Layer = 'heights' | 'forest' | 'cover';
const SCALE: Record<Layer, number> = { heights: 1 / 4, forest: 1 / 255, cover: 1 / 4 };

export interface Valley {
  near: Grid;
  far: Grid;
}

/** Metres above sea level of height 0, as in terrain-data.ts. */
const BASE = 169;
/** The ground round the map blends from the map's own heights to the valley's over this many metres. */
const EDGE_BLEND = 60;

export async function loadValley(): Promise<Valley> {
  const response = await fetch(valleyUrl);
  if (!response.ok) throw new Error('valley.bin did not load');
  const file = new Uint8Array(await response.arrayBuffer());
  if (String.fromCharCode(...file.subarray(0, 4)) !== 'VALY' || file[4] !== 2) throw new Error('valley.bin is not a valley file');
  const body = unzlibSync(file.subarray(8));
  const jsonLength = new DataView(body.buffer, body.byteOffset, 4).getUint32(0, true);
  const header = JSON.parse(new TextDecoder().decode(body.subarray(4, 4 + jsonLength))) as {
    grids: { n: number; step: number; x0: number; y0: number }[];
  };
  let at = 4 + jsonLength + ((4 + jsonLength) % 2);
  const [near, far] = header.grids.map((g) => {
    const count = g.n * g.n;
    // Copied out, so the heights start on an even byte whatever the buffer's offset.
    const heights = new Int16Array(body.slice(at, at + count * 2).buffer);
    at += count * 2;
    const forest = body.slice(at, at + count);
    at += count;
    const cover = body.slice(at, at + count);
    at += count;
    return { ...g, heights, forest, cover };
  });
  return { near, far };
}

/** Bilinear lookup at frame metres, in metres (or a share for the forest); NaN off the grid. */
function sample(g: Grid, layer: Layer, fx: number, fy: number): number {
  const values = g[layer];
  const u = (fx - g.x0) / g.step;
  const v = (fy - g.y0) / g.step;
  const c = Math.floor(u);
  const r = Math.floor(v);
  if (c < 0 || r < 0 || c >= g.n - 1 || r >= g.n - 1) return NaN;
  const tx = u - c;
  const tz = v - r;
  const at = (cc: number, rr: number) => values[rr * g.n + cc];
  const top = at(c, r) + (at(c + 1, r) - at(c, r)) * tx;
  const bottom = at(c, r + 1) + (at(c + 1, r + 1) - at(c, r + 1)) * tx;
  return (top + (bottom - top) * tz) * SCALE[layer];
}

/** How far into the near grid a frame point lies, 0 at its edge and 1 a kilometre and more inside. */
function nearShare(g: Grid, fx: number, fy: number): number {
  const half = ((g.n - 1) * g.step) / 2;
  const cx = g.x0 + half;
  const cy = g.y0 + half;
  const inside = half - g.step - Math.max(Math.abs(fx - cx), Math.abs(fy - cy));
  return clamp(inside / 1000, 0, 1);
}

/** The valley's own value at a world position: the near grid where it reaches, the far one beyond. */
function valleyValue(valley: Valley, x: number, z: number, layer: Layer): number {
  const fx = x + ORIGIN_X;
  const fy = z + ORIGIN_Z;
  const t = nearShare(valley.near, fx, fy);
  const far = sample(valley.far, layer, fx, fy);
  if (t <= 0) return Number.isNaN(far) ? (layer === 'heights' ? -BASE : 0) : far;
  const near = sample(valley.near, layer, fx, fy);
  return t >= 1 || Number.isNaN(far) ? near : lerp(far, near, t);
}

/**
 * The valley's value averaged over about `size` metres round a point: the mesh's vertices lie further apart than
 * the grid's cells far out, and a single sample there would pick out one cell and streak.
 */
function valleyAverage(valley: Valley, x: number, z: number, layer: Layer, size: number): number {
  if (size < 20) return valleyValue(valley, x, z, layer);
  const d = size / 3;
  let sum = 0;
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) sum += valleyValue(valley, x + i * d, z + j * d, layer);
  return sum / 9;
}

/** Metres outside the map's edge, 0 on or inside it. */
function outsideMap(x: number, z: number): number {
  const dx = Math.max(-ORIGIN_X - x, x - (MAP_W - ORIGIN_X), 0);
  const dz = Math.max(-ORIGIN_Z - z, z - (MAP_D - ORIGIN_Z), 0);
  return Math.hypot(dx, dz);
}

/** Ground height anywhere: the map's own inside it, then blending to the valley's within EDGE_BLEND metres. */
export function surroundHeightAt(valley: Valley, x: number, z: number): number {
  const outside = outsideMap(x, z);
  if (outside <= 0) return heightAt(x, z);
  const t = clamp(outside / EDGE_BLEND, 0, 1);
  return lerp(heightAt(x, z), valleyValue(valley, x, z, 'heights'), t * t * (3 - 2 * t));
}

// ---------------------------------------------------------------------------------------------------------------
// The mesh

/** A little value noise, so fields and snow come in patches. Seeded by position only. */
function noise(x: number, z: number): number {
  const hash = (i: number, j: number) => {
    let h = Math.imul(i, 374761393) + Math.imul(j, 668265263);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  const i = Math.floor(x);
  const j = Math.floor(z);
  const u = x - i;
  const v = z - j;
  const fu = u * u * (3 - 2 * u);
  const fv = v * v * (3 - 2 * v);
  const top = hash(i, j) + (hash(i + 1, j) - hash(i, j)) * fu;
  const bottom = hash(i, j + 1) + (hash(i + 1, j + 1) - hash(i, j + 1)) * fu;
  return top + (bottom - top) * fv;
}

const smooth = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

// Early summer, as most of the pictures the track is modelled on show it: green fields, birch lighter among the pine
// and spruce, heath above the trees and the last of the winter's snow on the highest tops.
const PALETTE = {
  conifer: new Color(0x223823),
  birch: new Color(0x4f7a34),
  fieldGreen: new Color(0x45583a),
  fieldYellow: new Color(0x646847),
  heath: new Color(0x5f5a45),
  rock: new Color(0x77746d),
  snow: new Color(0xe9edf0),
  water: new Color(0x3f5667),
};

/**
 * Ring radii from the middle of the map outwards: a ring every 8 m close in, then each 4.5% further out than the last,
 * so a ring is about as far from the next as a segment is wide.
 */
function ringRadii(): number[] {
  const radii = [60];
  while (radii[radii.length - 1] < 20000) {
    const r = radii[radii.length - 1];
    radii.push(r + Math.max(8, r * 0.045));
  }
  return radii;
}

/**
 * The valley as one mesh round the map, for the far scene: lit once, as the light never changes, and coloured by its
 * cover, height and slope. Inside the map it sinks out of sight under the ground the near scene draws.
 */
export function buildValleyMesh(valley: Valley): Mesh {
  const cx = MAP_W / 2 - ORIGIN_X;
  const cz = MAP_D / 2 - ORIGIN_Z;
  const radii = ringRadii();
  const segments = 256;
  const positions: number[] = [];
  const colours: number[] = [];
  const colour = new Color();
  const open = new Color();
  const wood = new Color();
  // Lift by the cover, so the forest seen from afar is its canopy rather than a lawn.
  const surface = (x: number, z: number, r: number) => {
    const ground = surroundHeightAt(valley, x, z);
    const outside = outsideMap(x, z);
    if (outside <= 0) {
      // Under the map: just below its ground near the edge, so the two meet, and well below further in.
      const inside = Math.min(x + ORIGIN_X, MAP_W - ORIGIN_X - x, z + ORIGIN_Z, MAP_D - ORIGIN_Z - z);
      return ground - (inside > 10 ? 6 : 0.3);
    }
    // Only forest lifts it, and no higher than a tall tree: masts and power lines are cover to the laser too.
    const forest = smooth(0.25, 0.6, valleyValue(valley, x, z, 'forest'));
    const cover = Math.min(22, valleyValue(valley, x, z, 'cover')) * forest * smooth(0, EDGE_BLEND * 2, outside);
    const curvature = (r * r * 0.87) / (2 * 6371000);
    return Math.max(ground, -BASE) + cover * 0.85 - curvature;
  };
  for (const r of radii) {
    const step = Math.max(2, r * 0.02);
    for (let s = 0; s < segments; s++) {
      const a = (s / segments) * TAU;
      const x = cx + Math.cos(a) * r;
      const z = cz + Math.sin(a) * r;
      const y = surface(x, z, r);
      positions.push(x, y, z);

      const ground = surroundHeightAt(valley, x, z);
      const asl = ground + BASE;
      const gx = (surroundHeightAt(valley, x + step, z) - surroundHeightAt(valley, x - step, z)) / (2 * step);
      const gz = (surroundHeightAt(valley, x, z + step) - surroundHeightAt(valley, x, z - step)) / (2 * step);
      const slope = Math.hypot(gx, gz);
      if (asl < 0.6 && slope < 0.05) {
        // Fjord: flat, with a little of the sky in it.
        colour.copy(PALETTE.water).lerp(new Color(0xa9bccb), 0.18 + 0.1 * noise(x / 400, z / 400));
        colours.push(colour.r, colour.g, colour.b);
        positions[positions.length - 2] = -BASE - (r * r * 0.87) / (2 * 6371000);
        continue;
      }
      const patch = noise(x / 70, z / 70);
      const footprint = Math.max(r * 0.045, (r * TAU) / segments);
      const forest = smooth(0.2, 0.75, valleyAverage(valley, x, z, 'forest', footprint));
      // Open land: fields low down, heath above them, rock where it's steep or high, snow on the tops.
      open.copy(PALETTE.fieldGreen).lerp(PALETTE.fieldYellow, patch * 0.55);
      open.lerp(PALETTE.heath, smooth(380, 800, asl));
      open.lerp(PALETTE.rock, Math.max(smooth(0.75, 1.3, slope), smooth(1050, 1400, asl) * 0.8));
      const snowLine = 1330 + (noise(x / 300, z / 300) - 0.5) * 300;
      open.lerp(PALETTE.snow, smooth(snowLine, snowLine + 120, asl) * (1 - smooth(0.7, 1.1, slope)));
      // Forest: pine and spruce, with birch among them below about 700 m.
      wood.copy(PALETTE.conifer).lerp(PALETTE.birch, noise(x / 45 + 7, z / 45) ** 2 * 0.35 * (1 - smooth(500, 750, asl)));
      colour.copy(open).lerp(wood, forest * (1 - smooth(950, 1150, asl)));
      // Sky and the sun behind the cloud: a hillside facing the sun a little brighter, one facing away a little darker.
      const nx = -gx;
      const nz = -gz;
      const length = Math.hypot(nx, 1, nz);
      const lit = Math.max(0, (nx * sunDirection.x + sunDirection.y + nz * sunDirection.z) / length);
      colour.multiplyScalar(0.74 + 0.26 * lit);
      colours.push(colour.r, colour.g, colour.b);
    }
  }
  const index: number[] = [];
  for (let k = 0; k < radii.length - 1; k++) {
    for (let s = 0; s < segments; s++) {
      const a = k * segments + s;
      const b = k * segments + ((s + 1) % segments);
      const c = a + segments;
      const d = b + segments;
      // Anticlockwise seen from above, so the faces point up.
      index.push(a, b, c, b, d, c);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new Float32BufferAttribute(colours, 3));
  geometry.setIndex(index);
  geometry.computeBoundingSphere();
  return new Mesh(geometry, new MeshBasicMaterial({ vertexColors: true }));
}
