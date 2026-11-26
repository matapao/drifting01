// What the track's tools share: the map frame the game works in, the projection into it, and plain readers and
// writers for the rasters they use. No outside packages.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync, gunzipSync } from 'node:zlib';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// ---------------------------------------------------------------------------------------------------------------
// FRAME
//
// The map frame the game works in: pixels of 0.1695 m, x across the map and y down it, as src/track-data.ts and
// src/terrain-data.ts use it, 1170 by 1743 pixels. Its top left corner is at EPSG:25832 (ETRS89 / UTM zone 32N)
// E 403554.92, N 6786715.42; its x axis is turned 1.7166° anticlockwise from grid east, and one frame metre is
// 0.99969 grid metres (the UTM scale factor here). That placement is the least-squares fit of the 2,501 heights in
// terrain-data.ts to Kartverket's DTM1, which they match to 8 cm RMS; `ground-from-osm.mjs --check-frame` redoes it.

export const FRAME = { E0: 403554.92, N0: 6786715.42, thetaDeg: 1.7166, k: 0.99969, zone: 32 };
export const METRES_PER_PX = 0.1695;
export const MAP_PX_W = 1170;
export const MAP_PX_H = 1743;
export const MAP_W = MAP_PX_W * METRES_PER_PX;
export const MAP_D = MAP_PX_H * METRES_PER_PX;
/** Metres above sea level that height 0 stands for in src/terrain-data.ts. */
export const TERRAIN_BASE = 169;

// ---------------------------------------------------------------------------------------------------------------
// Projection: geographic to UTM by Krüger's series (GRS80), then into the frame.

const GRS80 = { a: 6378137, f: 1 / 298.257222101 };
const tm = (() => {
  const { a, f } = GRS80;
  const n = f / (2 - f);
  const A = (a / (1 + n)) * (1 + (n * n) / 4 + n ** 4 / 64);
  const alpha = [n / 2 - (2 / 3) * n * n + (5 / 16) * n ** 3, (13 / 48) * n * n - (3 / 5) * n ** 3, (61 / 240) * n ** 3];
  return { n, A, alpha, e: Math.sqrt(f * (2 - f)) };
})();

export function toUtm(lat, lon, zone = FRAME.zone) {
  const lon0 = (((zone - 1) * 6 - 180 + 3) * Math.PI) / 180;
  const phi = (lat * Math.PI) / 180;
  const lam = (lon * Math.PI) / 180 - lon0;
  const t = Math.sinh(Math.atanh(Math.sin(phi)) - tm.e * Math.atanh(tm.e * Math.sin(phi)));
  const xi = Math.atan(t / Math.cos(lam));
  const eta = Math.atanh(Math.sin(lam) / Math.sqrt(1 + t * t));
  let E = eta;
  let N = xi;
  for (let j = 1; j <= 3; j++) {
    E += tm.alpha[j - 1] * Math.cos(2 * j * xi) * Math.sinh(2 * j * eta);
    N += tm.alpha[j - 1] * Math.sin(2 * j * xi) * Math.cosh(2 * j * eta);
  }
  return [500000 + 0.9996 * tm.A * E, 0.9996 * tm.A * N];
}

/** Frame metres (x across, y down) from a frame placement, and back. */
export function frameToUtm(x, y, frame = FRAME) {
  const th = (frame.thetaDeg * Math.PI) / 180;
  return [frame.E0 + frame.k * (x * Math.cos(th) + y * Math.sin(th)), frame.N0 + frame.k * (x * Math.sin(th) - y * Math.cos(th))];
}
export function utmToFrame(E, N) {
  const th = (FRAME.thetaDeg * Math.PI) / 180;
  const dE = E - FRAME.E0;
  const dN = N - FRAME.N0;
  return [(dE * Math.cos(th) + dN * Math.sin(th)) / FRAME.k, (dE * Math.sin(th) - dN * Math.cos(th)) / FRAME.k];
}
export function toFrame(lat, lon) {
  return utmToFrame(...toUtm(lat, lon));
}

// ---------------------------------------------------------------------------------------------------------------
// GeoTIFF, as Kartverket's WCS sends it

/** An uncompressed single-band float32 GeoTIFF, in strips or tiles, as Kartverket's WCS sends it. */
export function readTiff(buf) {
  const le = buf.toString('latin1', 0, 2) === 'II';
  const u16 = (o) => (le ? buf.readUInt16LE(o) : buf.readUInt16BE(o));
  const u32 = (o) => (le ? buf.readUInt32LE(o) : buf.readUInt32BE(o));
  const f32 = (o) => (le ? buf.readFloatLE(o) : buf.readFloatBE(o));
  const f64 = (o) => (le ? buf.readDoubleLE(o) : buf.readDoubleBE(o));
  const ifd = u32(4);
  const size = { 1: 1, 2: 1, 3: 2, 4: 4, 12: 8 };
  const tags = {};
  for (let i = 0; i < u16(ifd); i++) {
    const e = ifd + 2 + i * 12;
    const type = u16(e + 2);
    const count = u32(e + 4);
    const at = size[type] * count <= 4 ? e + 8 : u32(e + 8);
    tags[u16(e)] = Array.from({ length: count }, (_, k) => {
      const o = at + k * size[type];
      return type === 3 ? u16(o) : type === 4 ? u32(o) : type === 12 ? f64(o) : buf[o];
    });
  }
  const W = tags[256][0];
  const H = tags[257][0];
  if (tags[259][0] !== 1 || tags[258][0] !== 32) throw new Error('Expected an uncompressed float32 GeoTIFF');
  // A strip or tile with no bytes is one the server left out as all no-data (over the sea, say): NaN there.
  const data = new Float32Array(W * H).fill(NaN);
  if (tags[273]) {
    const rows = tags[278]?.[0] ?? H;
    tags[273].forEach((offset, s) => {
      if (!offset || !tags[279]?.[s]) return;
      for (let r = 0; r < rows && s * rows + r < H; r++) for (let c = 0; c < W; c++) data[(s * rows + r) * W + c] = f32(offset + (r * W + c) * 4);
    });
  } else {
    const [tw, th] = [tags[322][0], tags[323][0]];
    const across = Math.ceil(W / tw);
    tags[324].forEach((offset, t) => {
      if (!offset || !tags[325]?.[t]) return;
      const [tx, ty] = [(t % across) * tw, Math.floor(t / across) * th];
      for (let r = 0; r < th; r++) for (let c = 0; c < tw; c++) if (ty + r < H && tx + c < W) data[(ty + r) * W + tx + c] = f32(offset + (r * tw + c) * 4);
    });
  }
  const [sx, sy] = tags[33550];
  const tie = tags[33922];
  return { W, H, data, sx, sy, x0: tie[3] - tie[0] * sx, y0: tie[4] + tie[1] * sy };
}

/** A GeoTIFF saved gzipped, as the tools keep Kartverket's rasters in the repository. */
export const readTiffGz = (file) => readTiff(gunzipSync(fs.readFileSync(file)));

/** Bilinear lookup in a raster at UTM E, N; NaN outside it. Pixel centres sit half a pixel in from the edges. */
export function rasterAt(r, E, N) {
  const fx = (E - r.x0) / r.sx - 0.5;
  const fy = (r.y0 - N) / r.sy - 0.5;
  const c = Math.floor(fx);
  const w = Math.floor(fy);
  if (c < 0 || w < 0 || c >= r.W - 1 || w >= r.H - 1) return NaN;
  const u = fx - c;
  const v = fy - w;
  const g = (cc, rr) => r.data[rr * r.W + cc];
  return (g(c, w) * (1 - u) + g(c + 1, w) * u) * (1 - v) + (g(c, w + 1) * (1 - u) + g(c + 1, w + 1) * u) * v;
}

// ---------------------------------------------------------------------------------------------------------------
// The laser scan round the track (see tools/surroundings-from-kartverket.mjs, which fetches it)

export const KARTVERKET_DIR = path.join(ROOT, 'tools/kartverket');
export const NEAR_DTM = path.join(KARTVERKET_DIR, 'near-dtm.tif.gz');
export const NEAR_DOM = path.join(KARTVERKET_DIR, 'near-dom.tif.gz');

/**
 * Kartverket's 1 m terrain (DTM) and surface (DOM) models round the map, with lookups in frame metres. The surface
 * model is the top of whatever the laser hit first: treetops, roofs, or the ground where nothing stands.
 */
export function loadNearScan() {
  if (!fs.existsSync(NEAR_DTM) || !fs.existsSync(NEAR_DOM)) {
    throw new Error('No laser scan in tools/kartverket/: run node tools/surroundings-from-kartverket.mjs --fetch');
  }
  const dtm = readTiffGz(NEAR_DTM);
  const dom = readTiffGz(NEAR_DOM);
  const ground = (x, y) => rasterAt(dtm, ...frameToUtm(x, y));
  const surface = (x, y) => rasterAt(dom, ...frameToUtm(x, y));
  /** Height of whatever stands on the ground, metres; 0 on open ground, NaN off the scan. */
  const canopy = (x, y) => Math.max(0, surface(x, y) - ground(x, y));
  return { dtm, dom, ground, surface, canopy };
}

// ---------------------------------------------------------------------------------------------------------------
// PNG, by hand: an RGB image, filter 0 on every row, deflated with node's zlib.

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(bytes) {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'latin1');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}
export function encodePng(width, height, rgb) {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) Buffer.from(rgb.buffer, rgb.byteOffset + y * width * 3, width * 3).copy(raw, y * (width * 3 + 1) + 1);
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---------------------------------------------------------------------------------------------------------------
// Value noise, seeded, so every choice made with it comes out the same each run.

export function valueNoise(seed) {
  const hash = (i, j) => {
    let h = Math.imul(i, 374761393) + Math.imul(j, 668265263) + Math.imul(seed, 2246822519);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  const fade = (t) => t * t * (3 - 2 * t);
  const noise = (x, y) => {
    const i = Math.floor(x);
    const j = Math.floor(y);
    const u = fade(x - i);
    const v = fade(y - j);
    const top = hash(i, j) + (hash(i + 1, j) - hash(i, j)) * u;
    const bottom = hash(i, j + 1) + (hash(i + 1, j + 1) - hash(i, j + 1)) * u;
    return top + (bottom - top) * v;
  };
  return (x, y) => (noise(x, y) + 0.5 * noise(x * 2 + 17.3, y * 2 - 8.1) + 0.25 * noise(x * 4 - 3.7, y * 4 + 29.9)) / 1.75;
}
