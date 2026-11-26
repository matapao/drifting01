// Rebuilds the track and the ground round it from open data, so anyone can see where every number comes from.
//
//   node tools/ground-from-osm.mjs                    rebuild from the saved extract in tools/osm/
//   node tools/ground-from-osm.mjs --fetch            download a fresh extract from the Overpass API first
//   node tools/ground-from-osm.mjs --check-frame      re-fit the map frame to Kartverket's terrain model and compare
//   node tools/ground-from-osm.mjs --preview out.png  also draw the result, with kerbs, barriers and walls, to a PNG
//
// It writes src/track-geometry.ts (centreline, kerbs, barriers, walls, fences, widenings, side road) and
// src/assets/ground-map.png (what the ground is: red forest, green grass, blue paved or gravel). Both are a Derivative
// Database of OpenStreetMap, under the ODbL, with Kartverket's data in them under CC BY 4.0.
//
// It uses these sources and nothing else:
// - OpenStreetMap, © OpenStreetMap contributors, ODbL 1.0: way 516158930 (the track: leisure=track, sport=motor,
//   surface=asphalt) and everything round it, saved as fetched in tools/osm/kaupangerskogen.json. What this script
//   writes from it is a Derivative Database of OpenStreetMap, and is under the ODbL too.
// - Kartverket's terrain model DTM1, © Kartverket, CC BY 4.0: to place the map frame on the ground (see FRAME), and
//   through src/terrain-data.ts for the climb it reports.
// - Kartverket's laser scan round the track (terrain and surface models, 1 m), © Kartverket, CC BY 4.0, saved in
//   tools/kartverket/ by tools/surroundings-from-kartverket.mjs (run that first): where the forest is, and where roofs
//   are, so they don't count as forest.
// - The choices under CHOICES, where the open data says nothing. They are game design, not measurements.
//
// Nothing here comes from aerial or satellite imagery, nor from the ground map or track this replaced.

import fs from 'node:fs';
import path from 'node:path';
import {
  encodePng,
  FRAME,
  frameToUtm,
  loadNearScan,
  MAP_D,
  MAP_W,
  METRES_PER_PX,
  readTiff,
  ROOT,
  toFrame,
  valueNoise,
} from './geo.mjs';

const EXTRACT = path.join(ROOT, 'tools/osm/kaupangerskogen.json');
const OUT_TS = path.join(ROOT, 'src/track-geometry.ts');
const OUT_PNG = path.join(ROOT, 'src/assets/ground-map.png');
const TERRAIN_TS = path.join(ROOT, 'src/terrain-data.ts');

const TRACK_WAY = 516158930;
const OVERPASS = 'https://overpass-api.de/api/interpreter';
/** Everything in and round the map: tagged nodes, all ways, and the multipolygons that reach into it. */
const OVERPASS_QUERY =
  '[out:json][timeout:90][bbox:61.1997,7.2040,61.2036,7.2104];' +
  '(node(if:count_tags()>0);way;relation[type=multipolygon];);out meta geom;';

// ---------------------------------------------------------------------------------------------------------------
// FRAME
//
// The map frame the game works in: pixels of 0.1695 m, x across the map and y down it, as src/track-data.ts and
// src/terrain-data.ts use it, 1170 by 1743 pixels. Its top left corner is at EPSG:25832 (ETRS89 / UTM zone 32N)
// E 403554.92, N 6786715.42; its x axis is turned 1.7166° anticlockwise from grid east, and one frame metre is
// 0.99969 grid metres (the UTM scale factor here). That placement is the least-squares fit of the 2,501 heights in
// terrain-data.ts to Kartverket's DTM1, which they match to 8 cm RMS; --check-frame downloads DTM1 and redoes it.

// FRAME and the projection are in tools/geo.mjs, shared with tools/surroundings-from-kartverket.mjs.
/** The ground map keeps the size the game has always loaded: 346 × 516, about 57 cm a pixel. */
const GROUND_W = 346;
const GROUND_H = 516;

// ---------------------------------------------------------------------------------------------------------------
// CHOICES
//
// Where OpenStreetMap has nothing to say, these numbers decide. Each is a stated choice for the game.

const CHOICES = {
  /** The track's width in metres all round: OSM has no width for it. 9 m is in the usual range for a kart circuit. */
  trackWidth: 9,
  /**
   * Where another stretch of track runs close by, the track narrows to leave at least this much between the two
   * asphalt edges, tapering in and out at 1 m of width per `taperLength` metres.
   */
  minGap: 3,
  taperLength: 10,
  /** The OSM way has a node every 2 to 25 m; it's smoothed with a Gaussian this wide (σ, metres) along its length. */
  smoothing: 2.5,
  /** Spacing of the centreline's control points, in metres. */
  controlSpacing: 5,
  /** A straight is where the radius stays above this, in metres; the start line goes mid-way along the longest. */
  straightRadius: 100,
  /**
   * A corner is a peak in the curvature (averaged over 12 m) tighter than this radius in metres, with no tighter bend
   * the same way within `cornerSpan` m of it. The club counts 11 corners in its knapt 500 m; at 50 m this finds 10.
   */
  cornerRadius: 50,
  cornerSpan: 16,
  /** Kerbs: on the inside of every corner, where the curvature is at least half its peak, up to 12 m either side. */
  kerbReach: 12,
  kerbMin: 6,
  /** Stretches of track this close, centre to centre (metres), get a wall down the middle between them. */
  wallReach: 20,
  /** Such a wall is a tyre stack where the asphalt edges come within this many metres, concrete otherwise. */
  tyreGap: 5,
  /**
   * A barrier runs round the outside of the circuit, `railOff` m off the asphalt: concrete round the outside of
   * corners tighter than `concreteRadius` m, guardrail elsewhere. It stops where another stretch of track comes
   * within `barrierClear` m of it, as the wall between them takes over there.
   */
  railOff: 1.2,
  concreteOff: 1,
  concreteRadius: 15,
  /**
   * The club dug out several corners in 2021 and laid fresh asphalt to widen them. OSM has the line, not the width, so
   * the outside of every corner tighter than `widenRadius` m gets up to `widenBy` m more asphalt where its curvature
   * holds a third of its peak, tapering over `widenTaper` m either side, and only as far as leaves a barrier and
   * `barrierClear` m before any other stretch of track.
   */
  widenRadius: 20,
  widenBy: 2,
  widenTaper: 8,
  barrierClear: 3,
  /**
   * The chain-link fence round the outside of the circuit, as in the club's photos: `fenceOff` m past the asphalt (and
   * its widening), wherever that stays `fenceClear` m off every other stretch, in runs of at least `fenceMin` m.
   */
  fenceOff: 4.5,
  fenceClear: 2.5,
  fenceMin: 15,
  /** Widths in metres of roads and paths as painted on the ground map, by OSM highway=*. */
  roadWidths: { trunk: 7, primary: 7, secondary: 6, tertiary: 6, unclassified: 4.5, service: 4, track: 3, cycleway: 2.5, footway: 1.5, path: 1.2, bridleway: 2 },
  /** Gravel beyond the asphalt edge, metres. */
  apron: 1.5,
  /** The motocross track (leisure=track, sport=motocross) is a line in OSM; painted as dirt this wide. */
  motocrossWidth: 5,
  /**
   * The off-track ground OSM leaves unmapped is grass, with gravel patches from seeded value noise covering this
   * share of the map, in blobs about `patchSize` m across.
   */
  gravelShare: 0.12,
  patchSize: 8,
  noiseSeed: 11,
  /** Forest is wherever Kartverket's laser scan shows cover at least this tall, metres, other than a roof. */
  forestCanopy: 2.5,
  /**
   * The game draws no buildings, but their roofs mustn't count as forest: a roof is an OSM building's footprint, or
   * where the scan's surface is a plane (to within `roofFit` m over 3 × 3 m) over at least `roofArea` m², 2 to 12 m up.
   */
  roofFit: 0.12,
  roofArea: 6,
};

// ---------------------------------------------------------------------------------------------------------------
// Small geometry helpers. Points are [x, y] in frame metres unless named px.

const TAU = Math.PI * 2;
const dist = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const wrapAngle = (a) => ((((a + Math.PI) % TAU) + TAU) % TAU) - Math.PI;
const round1 = (v) => Math.round(v * 10) / 10;
const px = (m) => round1(m / METRES_PER_PX);

/** A closed polyline resampled at an even spacing along its length. */
function resampleClosed(points, spacing) {
  const n = points.length;
  const cumulative = [0];
  for (let i = 1; i <= n; i++) cumulative.push(cumulative[i - 1] + dist(points[i - 1], points[i % n]));
  const length = cumulative[n];
  const count = Math.round(length / spacing);
  const out = [];
  let seg = 0;
  for (let k = 0; k < count; k++) {
    const s = (k * length) / count;
    while (cumulative[seg + 1] < s) seg++;
    const t = (s - cumulative[seg]) / (cumulative[seg + 1] - cumulative[seg] || 1);
    const a = points[seg];
    const b = points[(seg + 1) % n];
    out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
  }
  return { points: out, length };
}

/** Gaussian smoothing of an evenly spaced closed polyline, `sigma` in metres. */
function smoothClosed(points, spacing, sigma) {
  const n = points.length;
  const span = Math.ceil((3 * sigma) / spacing);
  const weights = Array.from({ length: span * 2 + 1 }, (_, k) => Math.exp(-0.5 * (((k - span) * spacing) / sigma) ** 2));
  const total = weights.reduce((s, w) => s + w, 0);
  return points.map((_, i) => {
    let x = 0;
    let y = 0;
    for (let k = -span; k <= span; k++) {
      const p = points[(i + k + n) % n];
      x += p[0] * weights[k + span];
      y += p[1] * weights[k + span];
    }
    return [x / total, y / total];
  });
}

/** Signed curvature of an evenly spaced closed polyline, over `reach` points either side; positive turns left. */
function curvatureClosed(points, spacing, reach) {
  const n = points.length;
  return points.map((_, i) => {
    const a = points[(i - reach + n) % n];
    const b = points[i];
    const c = points[(i + reach) % n];
    // y runs down the map, so a turn to the driver's left is a negative change in atan2(dy, dx).
    return -wrapAngle(Math.atan2(c[1] - b[1], c[0] - b[0]) - Math.atan2(b[1] - a[1], b[0] - a[0])) / (reach * spacing);
  });
}

/** The part of a polyline inside a rectangle grown by `margin`, assuming it crosses it once. */
function clipPolyline(points, margin) {
  const [x0, y0, x1, y1] = [-margin, -margin, MAP_W + margin, MAP_D + margin];
  const out = [];
  for (let i = 1; i < points.length; i++) {
    const [ax, ay] = points[i - 1];
    const [bx, by] = points[i];
    let t0 = 0;
    let t1 = 1;
    const dx = bx - ax;
    const dy = by - ay;
    let ok = true;
    for (const [p, q] of [[-dx, ax - x0], [dx, x1 - ax], [-dy, ay - y0], [dy, y1 - ay]]) {
      if (p === 0) {
        if (q < 0) ok = false;
      } else if (p < 0) t0 = Math.max(t0, q / p);
      else t1 = Math.min(t1, q / p);
    }
    if (!ok || t0 > t1) continue;
    const a = [ax + dx * t0, ay + dy * t0];
    const b = [ax + dx * t1, ay + dy * t1];
    if (!out.length || dist(out[out.length - 1], a) > 1e-6) out.push(a);
    out.push(b);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// OpenStreetMap

async function fetchExtract() {
  console.log('Fetching from the Overpass API…');
  const response = await fetch(OVERPASS, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'drifting01 tools/ground-from-osm.mjs' },
    body: 'data=' + encodeURIComponent(OVERPASS_QUERY),
  });
  if (!response.ok) throw new Error(`Overpass answered ${response.status}`);
  const data = await response.json();
  // Contributors' user names and ids are left out, as in Geofabrik's public extracts; the rest is as sent.
  const elements = data.elements.map(({ user, uid, ...element }) => JSON.stringify(element));
  const text = JSON.stringify({ ...data, elements: [] }).replace('"elements":[]', `"elements":[\n${elements.join(',\n')}\n]`) + '\n';
  fs.mkdirSync(path.dirname(EXTRACT), { recursive: true });
  fs.writeFileSync(EXTRACT, text);
  console.log(`Saved ${path.relative(ROOT, EXTRACT)} (${(text.length / 1024).toFixed(0)} kB).`);
}

function loadOsm() {
  const data = JSON.parse(fs.readFileSync(EXTRACT, 'utf8'));
  const ways = data.elements.filter((e) => e.type === 'way');
  const relations = data.elements.filter((e) => e.type === 'relation');
  const line = (geometry) => geometry.map(({ lat, lon }) => toFrame(lat, lon));
  /** A multipolygon's member ways joined into closed rings, inner and outer alike (filled even-odd). */
  const rings = (relation) => {
    const parts = relation.members.filter((m) => m.type === 'way' && m.geometry).map((m) => line(m.geometry));
    const same = (a, b) => dist(a, b) < 1e-6;
    const out = [];
    while (parts.length) {
      let ring = parts.shift();
      while (!same(ring[0], ring[ring.length - 1])) {
        const end = ring[ring.length - 1];
        const next = parts.findIndex((p) => same(p[0], end) || same(p[p.length - 1], end));
        if (next < 0) break;
        const part = parts.splice(next, 1)[0];
        ring = ring.concat((same(part[0], end) ? part : part.reverse()).slice(1));
      }
      out.push(ring);
    }
    return out;
  };
  return { data, ways, relations, line, rings };
}

// ---------------------------------------------------------------------------------------------------------------
// The centreline

function buildCentreline(osm) {
  const way = osm.ways.find((w) => w.id === TRACK_WAY);
  if (!way) throw new Error(`Way ${TRACK_WAY} is not in the extract`);
  if (way.nodes[0] !== way.nodes[way.nodes.length - 1]) throw new Error(`Way ${TRACK_WAY} is no longer a closed loop`);
  const nodes = osm.line(way.geometry).slice(0, -1);
  // The centreline runs anticlockwise on the map, as the way does now; should the way be turned round, so is this.
  let area = 0;
  for (let i = 0; i < nodes.length; i++) area += nodes[i][0] * nodes[(i + 1) % nodes.length][1] - nodes[(i + 1) % nodes.length][0] * nodes[i][1];
  if (area > 0) nodes.reverse();

  // Smooth the way, then resample it every half metre.
  const fine = 0.25;
  const dense = resampleClosed(nodes, fine);
  const smooth = resampleClosed(smoothClosed(dense.points, dense.length / dense.points.length, CHOICES.smoothing), 0.5);
  const loop = smooth.points;
  const n = loop.length;
  const step = smooth.length / n;
  let deviation = 0;
  for (const p of loop) {
    let best = Infinity;
    for (let i = 0; i < nodes.length; i++) best = Math.min(best, distToSegment(p, nodes[i], nodes[(i + 1) % nodes.length]));
    deviation = Math.max(deviation, best);
  }

  // The start line: half way along the longest straight.
  const bend = averageClosed(curvatureClosed(loop, step, 4), Math.round(6 / step));
  const straight = bend.map((k) => Math.abs(k) < 1 / CHOICES.straightRadius);
  const run = longestRun(straight);
  const start = (run.from + Math.floor(run.length / 2)) % n;

  // Width: as chosen, narrowed where another stretch comes close, with a taper.
  const apart = Math.round(40 / step);
  const width = loop.map((p, i) => {
    let near = Infinity;
    for (let j = 0; j < n; j++) {
      const along = Math.min(Math.abs(i - j), n - Math.abs(i - j));
      if (along > apart) near = Math.min(near, dist(p, loop[j]));
    }
    return Math.min(CHOICES.trackWidth, near - CHOICES.minGap);
  });
  const reach = Math.round(((CHOICES.trackWidth - Math.min(...width)) * CHOICES.taperLength) / step) + 1;
  const tapered = width.map((_, i) => {
    let w = CHOICES.trackWidth;
    for (let o = -reach; o <= reach; o++) w = Math.min(w, width[(i + o + n) % n] + (Math.abs(o) * step) / CHOICES.taperLength);
    return w;
  });

  // Control points every few metres from the start line, in frame pixels; the width in pixels too.
  const count = Math.round(smooth.length / CHOICES.controlSpacing);
  const controls = Array.from({ length: count }, (_, c) => {
    const i = (start + Math.round((c * n) / count)) % n;
    return [px(loop[i][0]), px(loop[i][1]), px(tapered[i])];
  });
  return { controls, deviation, osmLength: polylineLength(nodes, true), narrowest: Math.min(...tapered) };
}

function distToSegment(p, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}
function polylineLength(points, closed) {
  let length = 0;
  for (let i = 1; i < points.length + (closed ? 1 : 0); i++) length += dist(points[i - 1], points[i % points.length]);
  return length;
}
function averageClosed(values, reach) {
  const n = values.length;
  return values.map((_, i) => {
    let sum = 0;
    for (let o = -reach; o <= reach; o++) sum += values[(i + o + n) % n];
    return sum / (reach * 2 + 1);
  });
}
/** The longest run of true in a closed list: its first index and length. */
function longestRun(flags) {
  const n = flags.length;
  let best = { from: 0, length: 0 };
  const first = flags.indexOf(false);
  if (first < 0) return { from: 0, length: n };
  let length = 0;
  for (let k = 1; k <= n; k++) {
    const i = (first + k) % n;
    if (flags[i]) {
      length++;
      if (length > best.length) best = { from: (i - length + 1 + n) % n, length };
    } else length = 0;
  }
  return best;
}

// ---------------------------------------------------------------------------------------------------------------
// The track as the game builds it from the control points: a copy of buildTrack in src/track.ts, so that kerbs,
// barriers and walls are placed against exactly the stations the game will have.

function buildTrack(controlsPx) {
  const controls = controlsPx.map(([x, y, w]) => ({ x: x * METRES_PER_PX, z: y * METRES_PER_PX, w: w * METRES_PER_PX }));
  const nCP = controls.length;
  const SAMPLES_PER_SPAN = 24;
  const fine = [];
  const weighted = (a, b, wa, wb) => ({ x: a.x * wa + b.x * wb, z: a.z * wa + b.z * wb });
  for (let i = 0; i < nCP; i++) {
    const p0 = controls[(i - 1 + nCP) % nCP];
    const p1 = controls[i];
    const p2 = controls[(i + 1) % nCP];
    const p3 = controls[(i + 2) % nCP];
    const knot = (a, b) => Math.pow(Math.hypot(b.x - a.x, b.z - a.z), 0.5) || 1e-4;
    const t0 = 0;
    const t1 = t0 + knot(p0, p1);
    const t2 = t1 + knot(p1, p2);
    const t3 = t2 + knot(p2, p3);
    for (let s = 0; s < SAMPLES_PER_SPAN; s++) {
      const t = t1 + ((t2 - t1) * s) / SAMPLES_PER_SPAN;
      const a1 = weighted(p0, p1, (t1 - t) / (t1 - t0), (t - t0) / (t1 - t0));
      const a2 = weighted(p1, p2, (t2 - t) / (t2 - t1), (t - t1) / (t2 - t1));
      const a3 = weighted(p2, p3, (t3 - t) / (t3 - t2), (t - t2) / (t3 - t2));
      const b1 = weighted(a1, a2, (t2 - t) / (t2 - t0), (t - t0) / (t2 - t0));
      const b2 = weighted(a2, a3, (t3 - t) / (t3 - t1), (t - t1) / (t3 - t1));
      const c = weighted(b1, b2, (t2 - t) / (t2 - t1), (t - t1) / (t2 - t1));
      fine.push({ x: c.x, z: c.z, w: p1.w + (p2.w - p1.w) * (s / SAMPLES_PER_SPAN) });
    }
  }
  const cumulative = [0];
  for (let i = 1; i <= fine.length; i++) {
    const a = fine[i - 1];
    const b = fine[i % fine.length];
    cumulative.push(cumulative[i - 1] + Math.hypot(b.x - a.x, b.z - a.z));
  }
  const length = cumulative[cumulative.length - 1];
  const N = Math.floor(length / 0.5);
  const X = new Float64Array(N);
  const Z = new Float64Array(N);
  const raw = new Float64Array(N);
  let seg = 0;
  for (let i = 0; i < N; i++) {
    const s = (i * length) / N;
    while (cumulative[seg + 1] < s) seg++;
    const a = fine[seg];
    const b = fine[(seg + 1) % fine.length];
    const t = (s - cumulative[seg]) / (cumulative[seg + 1] - cumulative[seg] || 1);
    X[i] = a.x + (b.x - a.x) * t;
    Z[i] = a.z + (b.z - a.z) * t;
    raw[i] = (a.w + (b.w - a.w) * t) / 2;
  }
  const HW = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    let sum = 0;
    for (let o = -8; o <= 8; o++) sum += raw[(i + o + N) % N];
    HW[i] = sum / 17;
  }
  const TX = new Float64Array(N);
  const TZ = new Float64Array(N);
  const NX = new Float64Array(N);
  const NZ = new Float64Array(N);
  const K = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    let tx = X[(i + 1) % N] - X[(i - 1 + N) % N];
    let tz = Z[(i + 1) % N] - Z[(i - 1 + N) % N];
    const len = Math.hypot(tx, tz) || 1;
    tx /= len;
    tz /= len;
    TX[i] = tx;
    TZ[i] = tz;
    NX[i] = tz;
    NZ[i] = -tx;
  }
  const step = length / N;
  for (let i = 0; i < N; i++) {
    const back = (i - 4 + N) % N;
    const ahead = (i + 4) % N;
    K[i] = wrapAngle(Math.atan2(TX[ahead], TZ[ahead]) - Math.atan2(TX[back], TZ[back])) / (8 * 0.5);
  }
  const edge = (i, side, extra = 0) => [X[i] + NX[i] * (HW[i] + extra) * side, Z[i] + NZ[i] * (HW[i] + extra) * side];
  return { N, X, Z, HW, NX, NZ, K, length, step, edge };
}

// ---------------------------------------------------------------------------------------------------------------
// Kerbs, walls, barriers and fences, by the rules in CHOICES. Side 1 is the left looking along the centreline,
// -1 the right; the centreline runs anticlockwise, so -1 is the outside of the circuit.

function furnish(track) {
  const { N, X, Z, HW, K, step, edge } = track;
  const at = (i) => [X[i], Z[i]];
  const wrap = (i) => ((i % N) + N) % N;
  const along = (i, j) => Math.min(Math.abs(i - j), N - Math.abs(i - j)) * step;
  const metres = (i) => Math.round(i * step);
  const bend = averageClosed(Array.from(K), 12);

  // Corners and their kerbs.
  const span = Math.round(CHOICES.cornerSpan / step);
  const corners = [];
  for (let i = 0; i < N; i++) {
    const k = Math.abs(bend[i]);
    if (k < 1 / CHOICES.cornerRadius) continue;
    let peak = true;
    // Only a tighter bend the same way hides it: the two halves of an S are two corners.
    for (let o = -span; o <= span && peak; o++) {
      const other = bend[wrap(i + o)] * Math.sign(bend[i]);
      if (o && (other > k || (other === k && o < 0))) peak = false;
    }
    if (peak) corners.push(i);
  }
  const kerbs = corners.map((apex) => {
    const side = Math.sign(bend[apex]);
    const reach = Math.round(CHOICES.kerbReach / step);
    const holds = (i) => Math.sign(bend[wrap(i)]) === side && Math.abs(bend[wrap(i)]) >= Math.abs(bend[apex]) / 2;
    let i0 = apex;
    let i1 = apex;
    while (apex - i0 < reach && holds(i0 - 1)) i0--;
    while (i1 - apex < reach && holds(i1 + 1)) i1++;
    const grow = Math.max(0, Math.round(CHOICES.kerbMin / step) - (i1 - i0));
    i0 -= Math.ceil(grow / 2);
    i1 += Math.floor(grow / 2);
    // src/track.ts stretches a stroke by three stations at each end, so the stroke starts and stops inside them.
    const points = [];
    const count = Math.max(3, Math.round(((i1 - i0 - 6) * step) / 4) + 1);
    for (let c = 0; c < count; c++) {
      const i = wrap(Math.round(i0 + 3 + ((i1 - i0 - 6) * c) / (count - 1)));
      points.push(edge(i, side, -0.8));
    }
    return { side, points };
  });

  // Walls down the middle between stretches that run side by side.
  const apart = Math.round(40 / step);
  const nearest = Array.from({ length: N }, (_, i) => {
    let best = Infinity;
    let j = -1;
    for (let c = 0; c < N; c++) {
      if (along(i, c) <= apart * step) continue;
      const d = dist(at(i), at(c));
      if (d < best) [best, j] = [d, c];
    }
    return { d: best, j };
  });
  const runs = [];
  let current = null;
  for (let i = 0; i < N; i++) {
    const { d, j } = nearest[i];
    if (d < CHOICES.wallReach && i < j) {
      const toward = Math.sign((X[j] - X[i]) * track.NX[i] + (Z[j] - Z[i]) * track.NZ[i]);
      const back = Math.sign((X[i] - X[j]) * track.NX[j] + (Z[i] - Z[j]) * track.NZ[j]);
      const a = edge(i, toward);
      const b = edge(j, back);
      const point = { mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], gap: dist(a, b), i, j };
      if (current && i - current[current.length - 1].i <= 2 && Math.abs(j - current[current.length - 1].j) <= 10) current.push(point);
      else runs.push((current = [point]));
    } else current = null;
  }
  // A wall that crosses the start line comes out as two runs, one either side of it: join runs that meet.
  for (let a = 0; a < runs.length; a++) {
    for (let b = 0; b < runs.length; b++) {
      if (a === b || !runs[a] || !runs[b]) continue;
      const [end, last] = [runs[a][runs[a].length - 1], runs[b][runs[b].length - 1]];
      const meet = (p, q) => dist(p.mid, q.mid) < 3;
      if (meet(runs[a][0], runs[b][0])) runs[a] = [...runs[b]].reverse().concat(runs[a]);
      else if (meet(runs[a][0], last)) runs[a] = runs[b].concat(runs[a]);
      else if (meet(end, runs[b][0])) runs[a] = runs[a].concat(runs[b]);
      else if (meet(end, last)) runs[a] = runs[a].concat([...runs[b]].reverse());
      else continue;
      runs[b] = null;
      a = -1;
      break;
    }
  }
  const walls = runs
    .filter((run) => run && run.length * step >= 6)
    .map((run) => {
      const points = run.filter((_, c) => c % 4 === 0).map((p) => p.mid);
      if (dist(points[points.length - 1], run[run.length - 1].mid) > 1) points.push(run[run.length - 1].mid);
      const gap = Math.min(...run.map((p) => p.gap));
      return { kind: gap < CHOICES.tyreGap ? 'tyres' : 'concrete', points };
    });

  // The widening, side by side: -1 the outside of the circuit, 1 the inside.
  const wider = { [-1]: new Float64Array(N), [1]: new Float64Array(N) };
  for (const apex of corners) {
    const peak = Math.abs(bend[apex]);
    if (peak < 1 / CHOICES.widenRadius) continue;
    const side = -Math.sign(bend[apex]);
    const holds = (i) => Math.sign(bend[wrap(i)]) === -side && Math.abs(bend[wrap(i)]) >= peak / 3;
    let i0 = apex;
    let i1 = apex;
    while (apex - i0 < N / 8 && holds(i0 - 1)) i0--;
    while (i1 - apex < N / 8 && holds(i1 + 1)) i1++;
    const taper = Math.round(CHOICES.widenTaper / step);
    for (let o = i0 - taper; o <= i1 + taper; o++) {
      const t = o < i0 ? 1 - (i0 - o) / taper : o > i1 ? 1 - (o - i1) / taper : 1;
      const i = wrap(o);
      let room = CHOICES.widenBy * t * t * (3 - 2 * t);
      const foot = edge(i, side);
      for (let j = 0; j < N; j++) {
        if (along(i, j) > apart * step) room = Math.min(room, dist(foot, at(j)) - HW[j] - CHOICES.railOff - CHOICES.barrierClear);
      }
      wider[side][i] = Math.max(wider[side][i], room);
    }
  }
  // Smoothed over 4 m either side, so where the room runs out the edge eases in rather than stepping.
  const widenings = [];
  for (const side of [-1, 1]) {
    const reach = Math.round(4 / step);
    const smooth = Array.from({ length: N }, (_, i) => {
      let low = Infinity;
      for (let o = -reach; o <= reach; o++) low = Math.min(low, Math.max(0, wider[side][wrap(i + o)]));
      return low;
    });
    wider[side] = Float64Array.from(averageClosed(smooth, reach));
    // Runs of it, sampled every 2 m from a start line inside the run.
    for (let i = 0; i < N; i++) {
      if (wider[side][i] < 0.05 || wider[side][wrap(i - 1)] >= 0.05) continue;
      const extra = [];
      for (let k = 0; wider[side][wrap(i + k)] >= 0.05 || k % 4; k++) if (k % 4 === 0) extra.push(round1(wider[side][wrap(i + k)]));
      extra.push(0);
      widenings.push({ side, from: round1(i * step - 2), step: 2, extra: [0, ...extra] });
    }
  }
  const widerAt = (i, side) => wider[side][wrap(i)];

  // The barrier round the outside.
  const blocked = Array.from({ length: N }, (_, i) => {
    const b = edge(i, -1, CHOICES.railOff + widerAt(i, -1));
    for (let j = 0; j < N; j++) {
      if (along(i, j) > apart * step && dist(b, at(j)) < HW[j] + CHOICES.barrierClear) return true;
    }
    return false;
  });
  const concrete = Array.from({ length: N }, (_, i) => {
    const reach = Math.round(4 / step);
    for (let o = -reach; o <= reach; o++) if (bend[wrap(i + o)] > 1 / CHOICES.concreteRadius) return true;
    return false;
  });
  const kindAt = (i) => (blocked[i] ? null : concrete[i] ? 'concrete' : 'rail');
  const barriers = [];
  // Walk from a station where the kind changes, so no run is split at the start line.
  let origin = 0;
  while (origin < N && kindAt(origin) === kindAt(wrap(origin - 1))) origin++;
  origin = wrap(origin);
  let runStart = origin;
  for (let k = 1; k <= N; k++) {
    const i = wrap(origin + k);
    if (k === N || kindAt(i) !== kindAt(wrap(i - 1))) {
      const kind = kindAt(runStart);
      const last = wrap(i - 1);
      const length = wrap(last - runStart) * step;
      if (kind && length >= 4) {
        barriers.push({ from: metres(runStart), to: metres(last), side: -1, off: kind === 'rail' ? CHOICES.railOff : CHOICES.concreteOff, kind });
      }
      runStart = i;
    }
  }


  // The perimeter fence.
  const fenceAt = Array.from({ length: N }, (_, i) => {
    const f = edge(i, -1, CHOICES.fenceOff + widerAt(i, -1));
    for (let j = 0; j < N; j++) if (along(i, j) > apart * step && dist(f, at(j)) < HW[j] + CHOICES.fenceClear) return false;
    return true;
  });
  const perimeter = [];
  let fenceOrigin = 0;
  while (fenceOrigin < N && fenceAt[fenceOrigin] === fenceAt[wrap(fenceOrigin - 1)]) fenceOrigin++;
  for (let k = 0, run = null; k <= N; k++) {
    const i = wrap(fenceOrigin + k);
    if (fenceAt[i] && k < N) run = run ?? i;
    else if (run !== null) {
      const last = wrap(i - 1);
      if (wrap(last - run) * step >= CHOICES.fenceMin) perimeter.push([metres(run), metres(last)]);
      run = null;
    }
  }

  return { corners, kerbs, walls, barriers, perimeter, bend, widenings, widerAt };
}

// ---------------------------------------------------------------------------------------------------------------
// Roofs and the public road

/** The smallest rectangle round some points, trying every half degree: its middle, sides and turn. */
function boundingRectangle(points) {
  let best = null;
  for (let deg = 0; deg < 90; deg += 0.5) {
    const a = (deg * Math.PI) / 180;
    const u = [Math.cos(a), Math.sin(a)];
    const v = [-Math.sin(a), Math.cos(a)];
    const us = points.map((p) => p[0] * u[0] + p[1] * u[1]);
    const vs = points.map((p) => p[0] * v[0] + p[1] * v[1]);
    const w = Math.max(...us) - Math.min(...us);
    const d = Math.max(...vs) - Math.min(...vs);
    if (!best || w * d < best.area) {
      const cu = (Math.max(...us) + Math.min(...us)) / 2;
      const cv = (Math.max(...vs) + Math.min(...vs)) / 2;
      best = { area: w * d, w, d, deg, cx: cu * u[0] + cv * v[0], cy: cu * u[1] + cv * v[1] };
    }
  }
  return best;
}

/** Whether a frame point lies within a rectangle from boundingRectangle, grown by `margin` metres. */
function inRectangle(rect, [x, y], margin = 0) {
  const a = (rect.deg * Math.PI) / 180;
  const dx = x - rect.cx;
  const dy = y - rect.cy;
  return Math.abs(dx * Math.cos(a) + dy * Math.sin(a)) <= rect.w / 2 + margin && Math.abs(-dx * Math.sin(a) + dy * Math.cos(a)) <= rect.d / 2 + margin;
}

/** The roofs on the map, as rectangles: OSM's buildings, and the flat roofs the scan shows that OSM doesn't have. */
function roofs(osm, scan) {
  const out = [];
  for (const way of osm.ways) {
    if (!way.tags?.building) continue;
    const ring = osm.line(way.geometry).slice(0, -1);
    const centre = ring.reduce((s, p) => [s[0] + p[0] / ring.length, s[1] + p[1] / ring.length], [0, 0]);
    if (centre[0] < 0 || centre[1] < 0 || centre[0] > MAP_W || centre[1] > MAP_D) continue;
    out.push({ rect: boundingRectangle(ring) });
  }

  // Roofs the scan shows that OSM has no building for.
  const W = Math.ceil(MAP_W);
  const H = Math.ceil(MAP_D);
  const flat = new Uint8Array(W * H);
  for (let j = 1; j < H - 1; j++) {
    for (let i = 1; i < W - 1; i++) {
      const tall = scan.canopy(i, j);
      if (!(tall > 2 && tall < 12)) continue;
      const v = (di, dj) => scan.surface(i + di, j + dj);
      let [mean, gx, gy] = [0, 0, 0];
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) [mean, gx, gy] = [mean + v(di, dj) / 9, gx + (v(di, dj) * di) / 6, gy + (v(di, dj) * dj) / 6];
      let misfit = 0;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) misfit += (v(di, dj) - mean - gx * di - gy * dj) ** 2 / 9;
      if (Math.sqrt(misfit) < CHOICES.roofFit) flat[j * W + i] = 1;
    }
  }
  const seen = new Uint8Array(W * H);
  for (let start = 0; start < W * H; start++) {
    if (!flat[start] || seen[start]) continue;
    const cells = [start];
    seen[start] = 1;
    // Cells within two metres of each other are one roof: a ridge or a skylight breaks the plane.
    for (let k = 0; k < cells.length; k++) {
      const c = cells[k];
      for (let dj = -2; dj <= 2; dj++) {
        for (let di = -2; di <= 2; di++) {
          const n = c + dj * W + di;
          if (n >= 0 && n < W * H && flat[n] && !seen[n]) (seen[n] = 1), cells.push(n);
        }
      }
    }
    if (cells.length < CHOICES.roofArea) continue;
    const points = cells.flatMap((c) => {
      const [x, y] = [c % W, Math.floor(c / W)];
      return [[x - 0.5, y - 0.5], [x + 0.5, y - 0.5], [x - 0.5, y + 0.5], [x + 0.5, y + 0.5]];
    });
    const rect = boundingRectangle(points);
    if (!out.some((b) => inRectangle(b.rect, [rect.cx, rect.cy], 2))) out.push({ rect });
  }
  return out;
}

function sideRoad(osm) {
  // The public road across the map: the longest stretch of trunk road inside it.
  let best = null;
  for (const way of osm.ways) {
    if (way.tags?.highway !== 'trunk') continue;
    const clipped = clipPolyline(osm.line(way.geometry), 30);
    const length = polylineLength(clipped, false);
    if (clipped.length > 1 && (!best || length > best.length)) best = { way, clipped, length };
  }
  if (!best) throw new Error('No public road crosses the map');
  return best;
}

// ---------------------------------------------------------------------------------------------------------------
// The ground map. Classes are painted at four times the map's resolution, in order (later wins), then each map
// pixel takes the share of each class in its 4 × 4 samples: red forest, green grass, blue paved or gravel.

const GRASS = 0;
const FOREST = 1;
const PAVED = 2;

function paintGround(osm, track, furniture, scan, roof) {
  const SS = 4;
  const W = GROUND_W * SS;
  const H = GROUND_H * SS;
  const cellX = MAP_W / W;
  const cellY = MAP_D / H;
  const cls = new Uint8Array(W * H).fill(GRASS);
  const centre = (c, r) => [(c + 0.5) * cellX, (r + 0.5) * cellY];

  const fillRings = (target, rings, value) => {
    for (let r = 0; r < H; r++) {
      const y = (r + 0.5) * cellY;
      const xs = [];
      for (const ring of rings) {
        for (let i = 0; i < ring.length; i++) {
          const a = ring[i];
          const b = ring[(i + 1) % ring.length];
          if (a[1] <= y !== b[1] <= y) xs.push(a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0]));
        }
      }
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        for (let c = Math.max(0, Math.ceil(xs[k] / cellX - 0.5)); c < Math.min(W, xs[k + 1] / cellX - 0.5); c++) target[r * W + c] = value;
      }
    }
  };
  const stroke = (points, halfWidth, value, closed = false) => {
    for (let i = 1; i < points.length + (closed ? 1 : 0); i++) {
      const a = points[i - 1];
      const b = points[i % points.length];
      const hw = typeof halfWidth === 'function' ? Math.max(halfWidth(i - 1), halfWidth(i % points.length)) : halfWidth;
      const c0 = Math.max(0, Math.floor((Math.min(a[0], b[0]) - hw) / cellX));
      const c1 = Math.min(W - 1, Math.ceil((Math.max(a[0], b[0]) + hw) / cellX));
      const r0 = Math.max(0, Math.floor((Math.min(a[1], b[1]) - hw) / cellY));
      const r1 = Math.min(H - 1, Math.ceil((Math.max(a[1], b[1]) + hw) / cellY));
      for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) if (distToSegment(centre(c, r), a, b) <= hw) cls[r * W + c] = value;
    }
  };

  // Unmapped ground: grass with gravel patches. The threshold is set so the patches cover the chosen share.
  const noise = valueNoise(CHOICES.noiseSeed);
  const field = new Float32Array(W * H);
  for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) field[r * W + c] = noise(...centre(c, r).map((v) => v / CHOICES.patchSize));
  const threshold = [...field].sort((a, b) => a - b)[Math.floor(field.length * (1 - CHOICES.gravelShare))];
  for (let i = 0; i < W * H; i++) if (field[i] >= threshold) cls[i] = PAVED;

  const tagged = (match) => [
    ...osm.ways.filter((w) => match(w.tags ?? {}) && w.nodes[0] === w.nodes[w.nodes.length - 1]).map((w) => [osm.line(w.geometry)]),
    ...osm.relations.filter((r) => match(r.tags ?? {})).map((r) => osm.rings(r)),
  ];
  const isGrass = (t) => ['farmland', 'meadow', 'grass', 'recreation_ground'].includes(t.landuse) || ['grassland', 'heath'].includes(t.natural);
  const isPavedArea = (t) =>
    (t.leisure === 'track' && t.area !== 'no') || t.amenity === 'parking' || t.landuse === 'construction' || (t.area === 'yes' && !!t.highway);

  for (const rings of tagged(isGrass)) fillRings(cls, rings, GRASS);

  // Forest wherever the laser scan shows trees: OSM's woods are drawn far more loosely than the scan sees them.
  for (let r = 0; r < H; r++) {
    for (let c = 0; c < W; c++) {
      const point = centre(c, r);
      if (scan.canopy(...point) >= CHOICES.forestCanopy && !roof.some((b) => inRectangle(b.rect, point, 0.5))) cls[r * W + c] = FOREST;
    }
  }

  for (const rings of tagged(isPavedArea)) fillRings(cls, rings, PAVED);
  for (const way of osm.ways) {
    const t = way.tags ?? {};
    if (way.id === TRACK_WAY || t.tunnel === 'yes' || t.highway === 'proposed') continue;
    if (t.leisure === 'track' && t.sport === 'motocross') stroke(osm.line(way.geometry), CHOICES.motocrossWidth / 2, PAVED);
    else if (CHOICES.roadWidths[t.highway] && t.area !== 'yes') stroke(osm.line(way.geometry), CHOICES.roadWidths[t.highway] / 2, PAVED);
  }
  // The track's asphalt and the gravel beside it, with the widening's asphalt and its own gravel beyond.
  const stations = Array.from({ length: track.N }, (_, i) => [track.X[i], track.Z[i]]);
  stroke(stations, (i) => track.HW[i] + CHOICES.apron, PAVED, true);
  for (const side of [-1, 1]) {
    const middle = Array.from({ length: track.N }, (_, i) => track.edge(i, side, furniture.widerAt(i, side) / 2));
    stroke(middle, (i) => (furniture.widerAt(i, side) > 0.05 ? furniture.widerAt(i, side) / 2 + CHOICES.apron : 0), PAVED, true);
  }

  const rgb = new Uint8Array(GROUND_W * GROUND_H * 3);
  const share = { forest: 0, grass: 0, paved: 0 };
  for (let y = 0; y < GROUND_H; y++) {
    for (let x = 0; x < GROUND_W; x++) {
      const count = [0, 0, 0];
      for (let r = 0; r < SS; r++) for (let c = 0; c < SS; c++) count[cls[(y * SS + r) * W + x * SS + c]]++;
      // Shares of 255, rounded so the three always add up to 255.
      const red = Math.round((count[FOREST] * 255) / (SS * SS));
      const green = Math.min(255 - red, Math.round((count[GRASS] * 255) / (SS * SS)));
      const o = (y * GROUND_W + x) * 3;
      rgb[o] = red;
      rgb[o + 1] = green;
      rgb[o + 2] = 255 - red - green;
      share.forest += count[FOREST];
      share.grass += count[GRASS];
      share.paved += count[PAVED];
    }
  }
  for (const k in share) share[k] /= W * H;
  return { rgb, share };
}

// ---------------------------------------------------------------------------------------------------------------
// The climb, with the profile src/terrain.ts grades the track to.

function readTerrain() {
  const source = fs.readFileSync(TERRAIN_TS, 'utf8');
  const num = (name) => Number(source.match(new RegExp(`${name} = ([\\d.]+)`))[1]);
  const body = source.slice(source.indexOf('new Int16Array([') + 16, source.indexOf(']);'));
  const values = body.split(/[\s,]+/).filter(Boolean).map(Number);
  const terrain = { step: num('TERRAIN_STEP_PX') * METRES_PER_PX, cols: num('TERRAIN_COLS'), rows: num('TERRAIN_ROWS'), base: num('TERRAIN_BASE'), values };
  if (values.length !== terrain.cols * terrain.rows) throw new Error('terrain-data.ts did not parse');
  return terrain;
}

function climb(track, terrain) {
  const sample = (c, r) => terrain.values[r * terrain.cols + c] / 10;
  const hillside = (x, y) => {
    const fx = Math.min(Math.max(x / terrain.step, 0), terrain.cols - 1.0001);
    const fy = Math.min(Math.max(y / terrain.step, 0), terrain.rows - 1.0001);
    const c = Math.floor(fx);
    const r = Math.floor(fy);
    const tx = fx - c;
    const ty = fy - r;
    const top = sample(c, r) + (sample(c + 1, r) - sample(c, r)) * tx;
    const bottom = sample(c, r + 1) + (sample(c + 1, r + 1) - sample(c, r + 1)) * tx;
    return top + (bottom - top) * ty;
  };
  const { N, X, Z, step } = track;
  const raw = Array.from({ length: N }, (_, i) => hillside(X[i], Z[i]));
  const span = Math.round(8 / step);
  const profile = raw.map((_, i) => {
    let sum = 0;
    let weights = 0;
    for (let k = -span; k <= span; k++) {
      const w = Math.exp(-((k / span) ** 2) * 2);
      sum += raw[(i + k + N) % N] * w;
      weights += w;
    }
    return sum / weights;
  });
  let ascent = 0;
  for (let i = 0; i < N; i++) ascent += Math.max(0, profile[(i - 1 + N) % N] - profile[i]);
  return { low: Math.min(...profile) + terrain.base, high: Math.max(...profile) + terrain.base, ascent };
}

// ---------------------------------------------------------------------------------------------------------------
// --check-frame: download Kartverket's DTM1 round the map and fit the frame to terrain-data.ts again.

async function checkFrame() {
  const terrain = readTerrain();
  const [E, N] = frameToUtm(MAP_W / 2, MAP_D / 2);
  const box = [Math.round(E - 300), Math.round(N - 350), Math.round(E + 300), Math.round(N + 350)];
  const url =
    'https://wcs.geonorge.no/skwms1/wcs.hoyde-dtm-nhm-25832?service=WCS&request=GetCoverage&version=1.0.0' +
    `&coverage=nhm_dtm_topo_25832&crs=EPSG:25832&response_crs=EPSG:25832&bbox=${box.join(',')}` +
    `&width=${box[2] - box[0]}&height=${box[3] - box[1]}&format=GeoTIFF`;
  console.log('Fetching Kartverket DTM1…');
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Kartverket answered ${response.status}`);
  const dtm = readTiff(Buffer.from(await response.arrayBuffer()));
  const height = (e, n) => {
    const fx = (e - dtm.x0) / dtm.sx - 0.5;
    const fy = (dtm.y0 - n) / dtm.sy - 0.5;
    const c = Math.floor(fx);
    const r = Math.floor(fy);
    if (c < 0 || r < 0 || c >= dtm.W - 1 || r >= dtm.H - 1) return NaN;
    const u = fx - c;
    const v = fy - r;
    const g = (cc, rr) => dtm.data[rr * dtm.W + cc];
    return (g(c, r) * (1 - u) + g(c + 1, r) * u) * (1 - v) + (g(c, r + 1) * (1 - u) + g(c + 1, r + 1) * u) * v;
  };
  const rms = ([E0, N0, thetaDeg, k, dz]) => {
    let sum = 0;
    for (let r = 0; r < terrain.rows; r++) {
      for (let c = 0; c < terrain.cols; c++) {
        const h = height(...frameToUtm(c * terrain.step, r * terrain.step, { E0, N0, thetaDeg, k }));
        if (Number.isNaN(h)) return Infinity;
        sum += (h + dz - terrain.base - terrain.values[r * terrain.cols + c] / 10) ** 2;
      }
    }
    return Math.sqrt(sum / terrain.values.length);
  };
  const start = [FRAME.E0, FRAME.N0, FRAME.thetaDeg, FRAME.k, 0];
  let fit = nelderMead(rms, start, [3, 3, 0.5, 0.005, 0.3]);
  fit = nelderMead(rms, fit.x, [0.3, 0.3, 0.05, 0.001, 0.05]);
  const [E0, N0, thetaDeg, k, dz] = fit.x;
  console.log(`Frame as used: RMS ${(rms(start) * 100).toFixed(1)} cm`);
  console.log(`Best fit:      RMS ${(fit.f * 100).toFixed(1)} cm at E ${E0.toFixed(2)}, N ${N0.toFixed(2)}, ${thetaDeg.toFixed(4)}°, scale ${k.toFixed(5)}, heights ${dz >= 0 ? '+' : ''}${dz.toFixed(2)} m`);
  const [ex, ny] = frameToUtm(MAP_W / 2, MAP_D / 2, { E0, N0, thetaDeg, k });
  console.log(`The map's middle moves ${Math.hypot(ex - E, ny - N).toFixed(2)} m between the two.`);
}

function nelderMead(f, x0, steps, iterations = 1500) {
  let simplex = [x0, ...steps.map((s, i) => x0.map((v, j) => (j === i ? v + s : v)))].map((x) => ({ x, f: f(x) }));
  const n = x0.length;
  for (let it = 0; it < iterations; it++) {
    simplex.sort((a, b) => a.f - b.f);
    const centroid = x0.map((_, j) => simplex.slice(0, n).reduce((s, p) => s + p.x[j], 0) / n);
    const worst = simplex[n];
    const towards = (t) => {
      const x = centroid.map((c, j) => c + t * (c - worst.x[j]));
      return { x, f: f(x) };
    };
    const reflected = towards(1);
    if (reflected.f < simplex[0].f) {
      const expanded = towards(2);
      simplex[n] = expanded.f < reflected.f ? expanded : reflected;
    } else if (reflected.f < simplex[n - 1].f) simplex[n] = reflected;
    else {
      const contracted = towards(-0.5);
      if (contracted.f < worst.f) simplex[n] = contracted;
      else simplex = simplex.map((p, i) => (i ? ((x) => ({ x, f: f(x) }))(p.x.map((v, j) => simplex[0].x[j] + (v - simplex[0].x[j]) / 2)) : p));
    }
  }
  simplex.sort((a, b) => a.f - b.f);
  return simplex[0];
}

// ---------------------------------------------------------------------------------------------------------------
// --preview: the ground map with the track's furniture drawn over it, two pixels a metre.

function preview(file, ground, track, furniture, road) {
  const S = 2;
  const W = Math.round(MAP_W * S);
  const H = Math.round(MAP_D * S);
  const img = new Uint8Array(W * H * 3);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const o = (Math.min(GROUND_H - 1, Math.floor((y / H) * GROUND_H)) * GROUND_W + Math.min(GROUND_W - 1, Math.floor((x / W) * GROUND_W))) * 3;
      const [r, g, b] = [ground[o] / 255, ground[o + 1] / 255, ground[o + 2] / 255];
      img.set([46 * r + 93 * g + 156 * b, 64 * r + 138 * g + 155 * b, 38 * r + 58 * g + 150 * b].map(Math.round), (y * W + x) * 3);
    }
  }
  const dot = (p, colour, radius = 0.6) => {
    for (let dy = -radius; dy <= radius; dy += 0.5) {
      for (let dx = -radius; dx <= radius; dx += 0.5) {
        const x = Math.round((p[0] + dx) * S);
        const y = Math.round((p[1] + dy) * S);
        if (x >= 0 && y >= 0 && x < W && y < H && dx * dx + dy * dy <= radius * radius) img.set(colour, (y * W + x) * 3);
      }
    }
  };
  const line = (points, colour, radius) => {
    for (let i = 1; i < points.length; i++) {
      const steps = Math.max(1, Math.ceil(dist(points[i - 1], points[i]) * 4));
      for (let k = 0; k <= steps; k++) dot([points[i - 1][0] + ((points[i][0] - points[i - 1][0]) * k) / steps, points[i - 1][1] + ((points[i][1] - points[i - 1][1]) * k) / steps], colour, radius);
    }
  };
  const stations = (from, to) => {
    const out = [];
    for (let i = Math.round(from / track.step); ; i++) {
      out.push(((i % track.N) + track.N) % track.N);
      if (out[out.length - 1] === Math.round(to / track.step) % track.N || out.length > track.N) break;
    }
    return out;
  };
  for (let i = 0; i < track.N; i++) dot([track.X[i], track.Z[i]], [96, 99, 103], track.HW[i]);
  line(road.clipped, [96, 99, 103], 3.5);
  for (const side of [-1, 1]) {
    for (let i = 0; i < track.N; i++) if (furniture.widerAt(i, side) > 0.05) line([track.edge(i, side), track.edge(i, side, furniture.widerAt(i, side))], [40, 42, 46], 0.3);
    line(Array.from({ length: track.N + 1 }, (_, i) => track.edge(i % track.N, side)), [201, 199, 192], 0.3);
  }
  for (const kerb of furniture.kerbs) line(kerb.points, [200, 49, 43], 0.8);
  for (const b of furniture.barriers) line(stations(b.from, b.to).map((i) => track.edge(i, b.side, b.off + furniture.widerAt(i, b.side))), b.kind === 'rail' ? [220, 225, 230] : [150, 150, 150], 0.4);
  for (const [from, to] of furniture.perimeter) line(stations(from, to).map((i) => track.edge(i, -1, CHOICES.fenceOff + furniture.widerAt(i, -1))), [240, 240, 120], 0.25);
  for (const wall of furniture.walls) line(wall.points, wall.kind === 'tyres' ? [20, 20, 22] : [180, 180, 180], 0.5);
  line([track.edge(0, -1), track.edge(0, 1)], [255, 255, 255], 0.4);
  fs.writeFileSync(file, encodePng(W, H, img));
  console.log(`Preview in ${file}`);
}

// ---------------------------------------------------------------------------------------------------------------

function writeGeometry(centre, track, furniture, road, stats) {
  const list = (rows, indent = '  ') => rows.map((r) => `${indent}${r},`).join('\n');
  const point = ([x, y]) => `[${px(x)}, ${px(y)}]`;
  const hex = (v) => '0x' + v.toString(16).padStart(6, '0');
  const ts = `// Generated by tools/ground-from-osm.mjs: change that script and run it, rather than editing this file.
// The track and what stands round it, from OpenStreetMap (© OpenStreetMap contributors, ODbL 1.0) and the choices
// stated in the script. This file is a Derivative Database of OpenStreetMap and is under the ODbL: see
// tools/osm/NOTICE.txt. Positions are in map pixels (${METRES_PER_PX} m), as in track-data.ts.
//
// Lap ${stats.length.toFixed(1)} m along the centreline, ${stats.corners} corners, ${stats.climb.toFixed(1)} m from its lowest point to its highest.

import type { Barrier, MapPoint, Widening } from './track-data';

/**
 * OpenStreetMap way ${TRACK_WAY} (leisure=track, sport=motor), smoothed with a ${CHOICES.smoothing} m Gaussian (it moves
 * no more than ${centre.deviation.toFixed(1)} m off the way), a control point every ${CHOICES.controlSpacing} m from the start line, the way's
 * own direction (anticlockwise): [x, y, track width]. The width is ${CHOICES.trackWidth} m, narrowed to as little as
 * ${centre.narrowest.toFixed(1)} m where another stretch passes within ${CHOICES.trackWidth + CHOICES.minGap} m.
 */
export const CENTRELINE: readonly (readonly [x: number, y: number, width: number])[] = [
${list(centre.controls.map((c) => `[${c.join(', ')}]`))}
];

/** Kerbs on the inside of each corner tighter than ${CHOICES.cornerRadius} m, from the centreline's curvature. */
export const KERB_STROKES: readonly (readonly MapPoint[])[] = [
${list(furniture.kerbs.map((k) => `[${k.points.map(point).join(', ')}]`))}
];

/**
 * Round the outside of the circuit: concrete round corners tighter than ${CHOICES.concreteRadius} m, guardrail
 * elsewhere, stopping where another stretch of track is close. A layout for the game, not a survey.
 */
export const BARRIERS: readonly Barrier[] = [
${list(furniture.barriers.map((b) => `{ from: ${b.from}, to: ${b.to}, side: ${b.side}, off: ${b.off}, kind: '${b.kind}' }`))}
];

/**
 * Down the middle between stretches of track that run within ${CHOICES.wallReach} m of each other: tyres where the
 * asphalt edges come within ${CHOICES.tyreGap} m, concrete elsewhere.
 */
export const WALLS: readonly { kind: 'concrete' | 'tyres'; points: readonly MapPoint[] }[] = [
${list(furniture.walls.map((w) => `{ kind: '${w.kind}', points: [${w.points.map(point).join(', ')}] }`))}
];

/**
 * The 2021 widening: fresh asphalt beyond the edge on the outside of the tightest corners, by the rule in the script
 * (the club says several corners were widened, not by how much). Each run starts \`from\` metres along the trace on
 * \`side\`, with the extra width in metres every \`step\` metres.
 */
export const WIDENINGS: readonly Widening[] = [
${list(furniture.widenings.map((w) => `{ side: ${w.side}, from: ${w.from}, step: ${w.step}, extra: [${w.extra.join(', ')}] }`))}
];

/**
 * The chain-link fence round the outside of the circuit: [from, to] metres along the trace, ${CHOICES.fenceOff} m past the
 * asphalt on its right, wherever that leaves ${CHOICES.fenceClear} m to any other stretch.
 */
export const PERIMETER_FENCES: readonly (readonly [from: number, to: number])[] = [${furniture.perimeter.map(([a, b]) => `[${a}, ${b}]`).join(', ')}];

/** OpenStreetMap way ${road.way.id}, ${road.way.tags.name ?? 'the public road'}${road.way.tags.ref ? ` (road ${road.way.tags.ref})` : ''}, cut ${30} m past the map's edges. */
export const SIDE_ROAD: readonly MapPoint[] = [
${list(road.clipped.map(point))}
];
`;
  fs.writeFileSync(OUT_TS, ts);
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes('--check-frame')) return checkFrame();
  if (args.includes('--fetch') || !fs.existsSync(EXTRACT)) await fetchExtract();

  const osm = loadOsm();
  const centre = buildCentreline(osm);
  const track = buildTrack(centre.controls);
  const furniture = furnish(track);
  const scan = loadNearScan();
  const roof = roofs(osm, scan);
  const road = sideRoad(osm);
  const ground = paintGround(osm, track, furniture, scan, roof);
  const lift = climb(track, readTerrain());
  const stats = { length: track.length, corners: furniture.corners.length, climb: lift.high - lift.low };

  writeGeometry(centre, track, furniture, road, stats);
  fs.writeFileSync(OUT_PNG, encodePng(GROUND_W, GROUND_H, ground.rgb));
  const previewAt = args.indexOf('--preview');
  if (previewAt >= 0) preview(path.resolve(args[previewAt + 1] ?? 'ground-preview.png'), ground.rgb, track, furniture, road);

  const pct = (v) => `${Math.round(v * 100)}%`;
  console.log(`OSM way ${TRACK_WAY}: ${centre.osmLength.toFixed(1)} m as drawn; smoothed, it moves at most ${centre.deviation.toFixed(2)} m off it.`);
  console.log(`Lap ${track.length.toFixed(1)} m, ${centre.controls.length} control points, width ${CHOICES.trackWidth} m (${centre.narrowest.toFixed(1)} m at the narrowest).`);
  console.log(`${stats.corners} corners (radius under ${CHOICES.cornerRadius} m): ${furniture.corners.map((i) => `${Math.round(i * track.step)} m (r ${(1 / Math.abs(furniture.bend[i])).toFixed(0)})`).join(', ')}.`);
  console.log(`Heights along the lap ${lift.low.toFixed(1)} to ${lift.high.toFixed(1)} m: ${stats.climb.toFixed(1)} m from lowest to highest, ${lift.ascent.toFixed(1)} m of ascent per clockwise lap.`);
  console.log(`${furniture.kerbs.length} kerbs, ${furniture.barriers.length} barrier runs, ${furniture.walls.length} walls, ${furniture.widenings.length} widened corners (up to ${Math.max(...furniture.widenings.flatMap((w) => w.extra)).toFixed(1)} m).`);
  console.log(`Ground: ${pct(ground.share.forest)} forest, ${pct(ground.share.grass)} grass, ${pct(ground.share.paved)} paved or gravel.`);
  console.log(`Wrote ${path.relative(ROOT, OUT_TS)} and ${path.relative(ROOT, OUT_PNG)}.`);
}

await main();
