// Sogn Motorsportklubb's drift track at Kaupangerskogen, Sogndal: a 1988 kart track turned drift track.
//
// The track and the ground round it come from open data only, rebuilt by tools/ground-from-osm.mjs:
// - The centreline, kerbs, barriers, walls, fences, the widening and the public road are in track-geometry.ts, which
//   that script writes from OpenStreetMap (© OpenStreetMap contributors, ODbL 1.0; way 516158930 is the track) and
//   the choices it states where OpenStreetMap says nothing, such as the track's width.
// - What the ground is (forest, grass, paved or gravel) is in assets/ground-map.png, which the same script paints
//   from OpenStreetMap's fields, roads and tracks and Kartverket's laser scan for the forest, with seeded noise for the
//   gravel patches neither maps.
// - Heights come from Kartverket's terrain model (© Kartverket, CC BY 4.0), in terrain-data.ts; the trees and the
//   valley beyond the map from its laser scan and height model, in surroundings-data.ts and assets/valley.bin.
// Both generated files are a Derivative Database of OpenStreetMap and are under the ODbL: see tools/osm/NOTICE.txt.
// Nothing here is derived from aerial or satellite imagery any more. An earlier version was traced from an aerial
// photo; only its coordinate frame is kept (pixel size, extent and origin, below), and that is now placed on the
// ground by Kartverket's heights alone.
//
// Positions are in map pixels unless noted: a frame of 0.1695 m pixels, x across the map (roughly east) and y down
// it (roughly south). The frame's top left corner is at EPSG:25832 E 403554.92, N 6786715.42, with x turned 1.7166°
// anticlockwise from grid east: the placement at which terrain-data.ts matches Kartverket's DTM1 (8 cm RMS).

/** Metres per map pixel. */
export const METRES_PER_PX = 0.1695;
/** Track widths in CENTRELINE are in map pixels too. */
export const WIDTH_PER_PX = METRES_PER_PX;
const MAP_PX_W = 1170;
const MAP_PX_H = 1743;

/** Ground map size in metres. */
export const MAP_W = MAP_PX_W * METRES_PER_PX;
export const MAP_D = MAP_PX_H * METRES_PER_PX;

/** World origin, measured from the map's top left corner, in metres: a fixed point by the track, a choice of frame. */
export const ORIGIN_X = 430 * METRES_PER_PX;
export const ORIGIN_Z = 720 * METRES_PER_PX;

/** World x and z, in metres, of a position in map pixels. */
export const mapX = (px: number): number => px * METRES_PER_PX - ORIGIN_X;
export const mapZ = (py: number): number => py * METRES_PER_PX - ORIGIN_Z;

export type MapPoint = readonly [x: number, y: number];

export interface Barrier {
  /** Start and end, in metres from the start line the way the centreline was traced. */
  from: number;
  to: number;
  /** -1 is the right, 1 the left, looking the way the centreline was traced: anticlockwise, so -1 is mostly the outside. */
  side: number;
  /** Distance outside the track edge, in metres. */
  off: number;
  kind: 'rail' | 'tyres' | 'concrete';
}

/** Fresh asphalt beyond the edge on `side`: its extra width in metres every `step` metres from `from` along the trace. */
export interface Widening {
  side: number;
  from: number;
  step: number;
  extra: readonly number[];
}

/**
 * CENTRELINE: control points round the lap from the start line, [x, y, track width]. KERB_STROKES: short strokes
 * along the inside of corners; the side and exact range are worked out against the centreline. BARRIERS: along the
 * track edge. WALLS: between stretches of track that run side by side, as polylines. SIDE_ROAD: the public road
 * crossing the map. WIDENINGS: the fresh asphalt on the outside of the tightest corners, as Widening.
 * PERIMETER_FENCES: [from, to] metres along the trace, on its right, for the chain-link fence round the circuit.
 */
export {
  BARRIERS,
  CENTRELINE,
  KERB_STROKES,
  PERIMETER_FENCES,
  SIDE_ROAD,
  WALLS,
  WIDENINGS,
} from './track-geometry';

/**
 * Where the start line sits along the centreline, in control points. The generator puts it half way along the longest
 * straight, a choice for the game, and starts the centreline there.
 */
export const START_LINE_CP = 0;
/** Which way the lap runs: 1 the way the centreline was traced (anticlockwise on the map), -1 against it (clockwise). */
export const LAP_DIRECTION: 1 | -1 = -1;

/** `track` is the track's weathered asphalt, light grey in the club's photos; `fresh` the black of the 2021 widening. */
export const GROUND_COLOURS = { lot: '#7c7f83', road: '#5b5e62', track: '#74777a', fresh: '#3e4043', pave: '#9c9b96', grass: '#5d8a3a' };
export const EDGE_LINE_COLOUR = '#c9c7c0';

/** Canvas pixels per metre for the painted ground texture and the collision mask. */
export const PAINT_SCALE = 9;
export const MASK_SCALE = 4;
