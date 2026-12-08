// The trees round the track: every one Kartverket's laser scan found (surroundings-data.ts), as tall as it stood and
// as wide as its crown, but none on the asphalt or its margin.
//
// Drawn for older laptops as much as new ones. Each kind has a plain shape for most of the trees and two detailed ones
// for those within NEAR metres of the camera, each an instanced mesh, and only the trees in or near the view are put
// into them: sorted again only once the camera has moved or turned a little. Under the cloud they throw no shadow;
// the ground under each is darkened once instead, as it is round the barriers (ground-shade.ts).

import {
  BufferAttribute,
  type BufferGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  Frustum,
  IcosahedronGeometry,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  MeshLambertMaterial,
  Object3D,
  PerspectiveCamera,
  ShaderChunk,
  Sphere,
  Vector3,
} from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { groundAt, isRoadside } from './ground';
import { shadeSpot } from './ground-shade';
import { clamp, lerp, seededRandom, TAU } from './math';
import { detail as quality, scene, THIN_FROM, TIERS, view } from './stage';
import { TREES } from './surroundings-data';
import { MAP_D, MAP_W, ORIGIN_X, ORIGIN_Z } from './track-data';
import { surroundHeightAt, type Valley } from './valley';

/**
 * Trees nearer the camera than NEAR metres are drawn in detail, and go back to plain once they're NEAR_LEAVE off, so a
 * tree on the line doesn't flick between the two as the camera sways. In a pane of a split screen, nearer by its size:
 * a quarter of the screen shows a tree at half the size the whole screen does. A lower tier (stage.ts) draws them in
 * detail nearer still, none past its reach and only some of those further off than THIN_FROM, and sorts them again
 * less often.
 */
const NEAR = 45;
const NEAR_LEAVE = 50;
/**
 * The trees in view are sorted again once the camera has moved this many metres, turned this many radians, or widened
 * or narrowed its view this many degrees (the chase camera eases its view a little every frame).
 */
const RESORT_MOVE = 2;
const RESORT_TURN = 0.1;
const RESORT_ZOOM = 1;
/** How many degrees wider than the camera's own view trees are taken from, so a turn never shows the edge. */
const VIEW_MARGIN = 28;

const PINE = 0;
const SPRUCE = 1;
const BIRCH = 2;
/** Height over crown radius, the middle of what the scan found for each kind. */
const ASPECT = [3.8, 4.8, 4];

/**
 * A tree one metre tall with a crown one metre in radius, for instances to scale by the tree's height and crown:
 * trunk and crown merged and welded where they can be, the trunk coloured `trunk`, and a `crown` attribute so the
 * instance's colour tints the crown alone. The crown is lit from darker underneath to its top, each of its parts a
 * shade off the others, and shaded as one soft mass rather than a heap of facets: its normals lean out from the
 * crown's middle, worked out at the kind's usual proportions, `aspect` (height over crown radius).
 */
function treeShape(
  trunkParts: BufferGeometry[],
  crownParts: BufferGeometry[],
  trunk: readonly [number, number, number],
  trunkFoot: readonly [number, number, number],
  aspect: number,
  seed: number,
): BufferGeometry {
  // Trunks flat shaded, crowns smooth: the parts are welded, given normals, then unwelded to merge.
  const prepare = (geometry: BufferGeometry, weld: boolean) => {
    geometry.deleteAttribute('uv');
    geometry.deleteAttribute('normal');
    const shaped = weld ? mergeVertices(geometry, 1e-4) : geometry;
    shaped.computeVertexNormals();
    return shaped.index ? shaped.toNonIndexed() : shaped;
  };
  const trunks = trunkParts.map((g) => prepare(g, false));
  const crowns = crownParts.map((g) => prepare(g, true));
  const merged = mergeGeometries([...trunks, ...crowns]);
  const position = merged.getAttribute('position');
  const normal = merged.getAttribute('normal');
  const trunkVertices = trunks.reduce((sum, g) => sum + g.getAttribute('position').count, 0);
  let low = Infinity;
  let high = -Infinity;
  const middle = new Vector3();
  for (let v = trunkVertices; v < position.count; v++) {
    [low, high] = [Math.min(low, position.getY(v)), Math.max(high, position.getY(v))];
    middle.x += position.getX(v);
    middle.z += position.getZ(v);
  }
  middle.set(middle.x / (position.count - trunkVertices), (low + high) / 2, middle.z / (position.count - trunkVertices));
  const colours = new Float32Array(position.count * 3);
  const crown = new Float32Array(position.count);
  for (let v = 0; v < trunkVertices; v++) {
    const t = clamp(position.getY(v) / 0.35, 0, 1);
    colours.set([lerp(trunkFoot[0], trunk[0], t), lerp(trunkFoot[1], trunk[1], t), lerp(trunkFoot[2], trunk[2], t)], v * 3);
  }
  const random = seededRandom(seed);
  const out = new Vector3();
  const own = new Vector3();
  let v = trunkVertices;
  for (const part of crowns) {
    const tone = lerp(0.88, 1.12, random());
    for (let end = v + part.getAttribute('position').count; v < end; v++) {
      // Darker inside and underneath, lit towards the top.
      const shade = lerp(0.62, 1.1, (position.getY(v) - low) / (high - low || 1)) * tone;
      colours.set([shade, shade, shade], v * 3);
      crown[v] = 1;
      // Out from the middle as it is on the full-size tree; instances scale normals back by the tree's own shape.
      out.set(position.getX(v) - middle.x, (position.getY(v) - middle.y) * aspect * aspect, position.getZ(v) - middle.z).normalize();
      own.fromBufferAttribute(normal, v).lerp(out, 0.6).normalize();
      normal.setXYZ(v, own.x, own.y, own.z);
    }
  }
  merged.setAttribute('color', new BufferAttribute(colours, 3));
  merged.setAttribute('crown', new BufferAttribute(crown, 1));
  // Welded where every attribute agrees, so the GPU shades each shared corner once.
  return mergeVertices(merged, 1e-5);
}

/**
 * A crown clump: a rounded lump `radius` wide (in crown radii) and `tall` high (in tree heights), centred at `x, y, z`,
 * its surface pushed in and out by up to `lumps` of its size so no two clumps are the same ball.
 */
function clump(radius: number, tall: number, x: number, y: number, z: number, seed: number, detail = 1, lumps = 0.22): BufferGeometry {
  const base = new IcosahedronGeometry(1, detail);
  // Welded first: the ball's corners are doubled along the seam its texture runs to, and pushed apart they'd crack open.
  base.deleteAttribute('uv');
  base.deleteAttribute('normal');
  const ball = mergeVertices(base);
  const position = ball.getAttribute('position');
  const random = seededRandom(seed);
  for (let v = 0; v < position.count; v++) {
    const push = 1 + (random() - 0.5) * 2 * lumps;
    position.setXYZ(v, position.getX(v) * push * radius + x, position.getY(v) * push * tall + y, position.getZ(v) * push * radius + z);
  }
  return ball;
}

/**
 * An open cone, its base `y0` up and `tall` high: a tier of spruce, its rim ragged by up to `ragged` of its radius and
 * drooping by up to a tenth of its height. The base is never seen from below.
 */
function tier(radius: number, tall: number, y0: number, segments: number, seed: number, ragged = 0.16): BufferGeometry {
  const cone = new ConeGeometry(radius, tall, segments, 1, true).translate(0, y0 + tall / 2, 0);
  cone.deleteAttribute('uv');
  cone.deleteAttribute('normal');
  const welded = mergeVertices(cone);
  const position = welded.getAttribute('position');
  const random = seededRandom(seed);
  for (let v = 0; v < position.count; v++) {
    if (position.getY(v) > y0 + 1e-6) continue;
    const reach = 1 + (random() - 0.5) * 2 * ragged;
    position.setXYZ(v, position.getX(v) * reach, y0 - random() * tall * 0.1, position.getZ(v) * reach);
  }
  return welded;
}

const PINE_TRUNK = [0.5, 0.3, 0.2] as const;
const PINE_FOOT = [0.3, 0.26, 0.22] as const;
const SPRUCE_TRUNK = [0.25, 0.2, 0.16] as const;
const BIRCH_TRUNK = [0.82, 0.81, 0.76] as const;
const BIRCH_FOOT = [0.2, 0.19, 0.18] as const;

/** How a shape is built: in detail for the trees near the camera, plainly for the rest. Both from the same layout. */
type Detail = 0 | 1;

/**
 * A Scots pine: a long bare trunk, rusty higher up, under a flat, ragged crown of needle clumps round its top. The
 * layout comes from `seed` alone, so the plain shape is the detailed one with coarser clumps, and a tree passing the
 * NEAR line doesn't change.
 */
function pine(seed: number, clumps: number, detail: Detail): BufferGeometry {
  const random = seededRandom(seed);
  const crown = [clump(0.52, 0.1, (random() - 0.5) * 0.2, 0.92, (random() - 0.5) * 0.2, seed * 16, detail)];
  for (let i = 0; i < clumps; i++) {
    const angle = (i / clumps) * TAU + random() * 0.7;
    const out = lerp(0.34, 0.6, random());
    crown.push(clump(lerp(0.32, 0.46, random()), lerp(0.06, 0.09, random()), Math.cos(angle) * out, lerp(0.7, 0.9, random()), Math.sin(angle) * out, seed * 16 + i + 1, detail, 0.26));
  }
  const trunk = new CylinderGeometry(0.03, 0.065, 0.86, detail ? 7 : 4).translate(0, 0.43, 0);
  return treeShape([trunk], crown, PINE_TRUNK, PINE_FOOT, ASPECT[PINE], seed);
}

/** A Norway spruce: ragged dark tiers from near the ground to a narrow top. Cheap enough to be the same at any distance. */
function spruce(seed: number, tiers: number, detail: Detail): BufferGeometry {
  const random = seededRandom(seed);
  const crown: BufferGeometry[] = [];
  for (let i = 0; i < tiers; i++) {
    const t = i / (tiers - 1);
    crown.push(tier(lerp(1, 0.2, t) * lerp(0.92, 1.05, random()), lerp(0.24, 0.26, t), lerp(0.05, 0.74, t), Math.round(lerp(12, 7, t)), seed * 16 + i));
  }
  const trunk = new CylinderGeometry(0.035, 0.06, 0.3, detail ? 6 : 4).translate(0, 0.15, 0);
  return treeShape([trunk], crown, SPRUCE_TRUNK, SPRUCE_TRUNK, ASPECT[SPRUCE], seed);
}

/** A birch: a white trunk with a dark foot, under a loose crown of light leaf with gaps between its clumps. */
function birch(seed: number, clumps: number, detail: Detail): BufferGeometry {
  const random = seededRandom(seed);
  const crown: BufferGeometry[] = [];
  for (let i = 0; i < clumps; i++) {
    const angle = random() * TAU;
    const y = lerp(0.5, 0.86, random());
    // Narrower towards the top of the crown.
    const out = Math.sqrt(random()) * lerp(0.48, 0.26, (y - 0.5) / 0.36);
    crown.push(clump(lerp(0.36, 0.52, random()), lerp(0.13, 0.18, random()), Math.cos(angle) * out, y, Math.sin(angle) * out, seed * 16 + i, detail, 0.26));
  }
  const trunk = new CylinderGeometry(0.026, 0.05, 0.8, detail ? 7 : 4).translate(0, 0.4, 0);
  return treeShape([trunk], crown, BIRCH_TRUNK, BIRCH_FOOT, ASPECT[BIRCH], seed);
}

/** Each kind's two layouts, so neighbours differ: Scots pine, Norway spruce, birch. */
const LAYOUTS: readonly (readonly ((detail: Detail) => BufferGeometry)[])[] = [
  [(d) => pine(1, 5, d), (d) => pine(2, 4, d)],
  [(d) => spruce(3, 7, d), (d) => spruce(4, 6, d)],
  [(d) => birch(5, 6, d), (d) => birch(6, 5, d)],
];
/** Each layout up close, and further off, where a crown is a few pixels: the same lumps in a quarter of the triangles. */
const NEAR_SHAPES = LAYOUTS.map((kind) => kind.map((build) => build(1)));
const FAR_SHAPES = LAYOUTS.map((kind) => kind.map((build) => build(0)));

/** Crown colours for each kind, in early summer: the pines and spruces dark, the birches in new, light leaf. */
const TREE_PALETTES: readonly (readonly number[])[] = [
  [0x34502e, 0x2f4a2b, 0x3a5732, 0x2b4429],
  [0x213727, 0x1d3224, 0x273f2c, 0x1f3a2a],
  [0x6a8f40, 0x76974a, 0x5f8538, 0x82a052, 0x587d36],
];

/**
 * Lambert lighting, cheaper than the PBR the rest of the scene uses and all a crown needs, with the instance's colour
 * tinting the crown alone, by the `crown` attribute treeShape sets.
 */
function treeMaterial(): MeshLambertMaterial {
  const material = new MeshLambertMaterial({ vertexColors: true });
  material.onBeforeCompile = (shader) => {
    // The chunks are only spliced in after this hook, so the colour chunk goes in here, changed.
    shader.vertexShader = shader.vertexShader
      .replace('#include <color_pars_vertex>', '#include <color_pars_vertex>\nattribute float crown;')
      .replace(
        '#include <color_vertex>',
        ShaderChunk.color_vertex.replace('vColor.rgb *= instanceColor.rgb;', 'vColor.rgb *= mix( vec3( 1.0 ), instanceColor.rgb, crown );'),
      );
  };
  material.customProgramCacheKey = () => 'crown-tint';
  return material;
}

interface Tree {
  x: number;
  z: number;
  h: number;
  r: number;
  kind: number;
  /** From the tree's position, so it keeps its colour, turn and shape from load to load. */
  seed: number;
}

let drawn: Tree[] | null = null;

/** The trees that are drawn: off the asphalt, its margin and anything paved. */
function drawnTrees(): Tree[] {
  if (drawn) return drawn;
  const inMap = (x: number, z: number) => x > -ORIGIN_X && x < MAP_W - ORIGIN_X && z > -ORIGIN_Z && z < MAP_D - ORIGIN_Z;
  drawn = [];
  for (let k = 0; k < TREES.length; k += 5) {
    const x = TREES[k] / 10 - ORIGIN_X;
    const z = TREES[k + 1] / 10 - ORIGIN_Z;
    if (inMap(x, z) && (isRoadside(x, z) || groundAt(x, z)[2] > 0.6)) continue;
    const seed = (Math.abs(Math.sin(TREES[k] * 12.9898 + TREES[k + 1] * 78.233)) * 43758.5453) % 1;
    drawn.push({ x, z, h: TREES[k + 2] / 10, r: TREES[k + 3] / 10, kind: TREES[k + 4], seed });
  }
  return drawn;
}

/** One kind of tree: each one's placing, colour and bounds, and the meshes the ones in view are copied into. */
interface Stand {
  trees: Tree[];
  matrices: Float32Array;
  colours: Float32Array;
  /** Each tree's bounds: x, y, z of its middle and the radius round it. */
  bounds: Float32Array;
  /** Which of the kind's two layouts each tree has, near or far. */
  variant: Uint8Array;
  /** Whether each tree is drawn in detail now. */
  isNear: Uint8Array;
  /** Each tree's place in the thinning, 0 to 1: a tier drawing a share of the trees far off draws those under it. */
  rank: Float32Array;
  /** The plain meshes then the detailed ones, a layout each. */
  meshes: InstancedMesh[];
}

const stands: Stand[] = [];

export function addTrees(valley: Valley): void {
  const material = treeMaterial();
  const dummy = new Object3D();
  const colour = new Color();
  const matrix = new Matrix4();
  for (const kind of [PINE, SPRUCE, BIRCH]) {
    const trees = drawnTrees().filter((t) => t.kind === kind);
    const count = Math.max(1, trees.length);
    const matrices = new Float32Array(trees.length * 16);
    const colours = new Float32Array(trees.length * 3);
    const bounds = new Float32Array(trees.length * 4);
    const variant = new Uint8Array(trees.length);
    const palette = TREE_PALETTES[kind];
    trees.forEach(({ x, z, h, r, seed }, i) => {
      // Sunk a little, so a tree on a slope doesn't show daylight under its trunk.
      const ground = surroundHeightAt(valley, x, z) - 0.15;
      dummy.position.set(x, ground, z);
      dummy.rotation.y = seed * TAU * 7;
      dummy.scale.set(r, h, r);
      dummy.updateMatrix();
      matrix.copy(dummy.matrix).toArray(matrices, i * 16);
      colour.set(palette[Math.floor(((seed * 9.31) % 1) * palette.length)]).multiplyScalar(lerp(0.88, 1.1, (seed * 3.7) % 1));
      colour.toArray(colours, i * 3);
      // Round the whole tree: a crown's lumps reach a little past its scanned radius.
      bounds.set([x, ground + h / 2, z, Math.hypot(h / 2, r * 1.25)], i * 4);
      variant[i] = (seed * 5.3) % 1 < 0.5 ? 0 : 1;
    });
    const instanced = (shape: BufferGeometry) => {
      const mesh = new InstancedMesh(shape, material, count);
      mesh.instanceColor = new InstancedBufferAttribute(new Float32Array(count * 3), 3);
      mesh.count = 0;
      // Only the trees in view are put in, so there's nothing for three to cull.
      mesh.frustumCulled = false;
      scene.add(mesh);
      return mesh;
    };
    const meshes = [...FAR_SHAPES[kind], ...NEAR_SHAPES[kind]].map(instanced);
    const rank = Float32Array.from(trees, ({ seed }) => (seed * 13.37) % 1);
    stands.push({ trees, matrices, colours, bounds, variant, isNear: new Uint8Array(trees.length), rank, meshes });
  }

  // Under the cloud a tree throws no shadow, but the ground under it sees less of the sky: a pool the size of its
  // crown, deepest under the dense spruces and lightest under the birches.
  const depth = [0.3, 0.4, 0.24];
  for (const { x, z, r, kind } of drawnTrees()) {
    if (x < -ORIGIN_X - 10 || z < -ORIGIN_Z - 10 || x > MAP_W - ORIGIN_X + 10 || z > MAP_D - ORIGIN_Z + 10) continue;
    shadeSpot(x, z, r * 0.95, r * 0.95, 0, depth[kind]);
  }
}

const viewedFrom = { x: Infinity, z: Infinity, look: new Vector3(), fov: 0, aspect: 0, tier: -1 };
const wide = new PerspectiveCamera();
const frustum = new Frustum();
const viewMatrix = new Matrix4();
const bound = new Sphere();
const look = new Vector3();

/**
 * Puts the trees in or near `camera`'s view into the meshes, the ones within NEAR metres in their detailed shape, once
 * the camera has moved or turned enough since the last time.
 */
export function cullScenery(camera: PerspectiveCamera): void {
  camera.updateMatrixWorld();
  camera.getWorldDirection(look);
  const { x, z } = camera.position;
  // Against the view the wide one was last made for, so a slow zoom adds up to a change.
  const reshaped = Math.abs(camera.fov - viewedFrom.fov) > RESORT_ZOOM || Math.abs(camera.aspect - viewedFrom.aspect) > 0.01;
  const tier = TIERS[quality.tier];
  const moved = Math.hypot(x - viewedFrom.x, z - viewedFrom.z) > RESORT_MOVE * tier.resort || quality.tier !== viewedFrom.tier;
  if (!reshaped && !moved && look.dot(viewedFrom.look) > Math.cos(RESORT_TURN)) return;
  Object.assign(viewedFrom, { x, z, tier: quality.tier });
  viewedFrom.look.copy(look);
  if (reshaped) {
    Object.assign(viewedFrom, { fov: camera.fov, aspect: camera.aspect });
    Object.assign(wide, { fov: Math.min(170, camera.fov + VIEW_MARGIN), aspect: camera.aspect, near: camera.near, far: camera.far });
    wide.updateProjectionMatrix();
  }
  frustum.setFromProjectionMatrix(viewMatrix.multiplyMatrices(wide.projectionMatrix, camera.matrixWorldInverse));
  const near = (view.pane ? Math.max(0.5, Math.sqrt(view.share)) : 1) * tier.near;
  const reach = tier.reach ** 2;
  const thinFrom = THIN_FROM ** 2;
  for (const stand of stands) {
    const { bounds, matrices, colours, meshes, isNear, variant, rank } = stand;
    const filled = meshes.map(() => 0);
    const layouts = meshes.length / 2;
    for (let i = 0; i < stand.trees.length; i++) {
      bound.center.fromArray(bounds, i * 4);
      bound.radius = bounds[i * 4 + 3];
      const away = (bound.center.x - x) ** 2 + (bound.center.z - z) ** 2;
      isNear[i] = away < ((isNear[i] ? NEAR_LEAVE : NEAR) * near) ** 2 ? 1 : 0;
      if (away > reach || (away > thinFrom && rank[i] >= tier.thin) || !frustum.intersectsSphere(bound)) continue;
      const which = variant[i] + (isNear[i] ? layouts : 0);
      const n = filled[which]++;
      (meshes[which].instanceMatrix.array as Float32Array).set(matrices.subarray(i * 16, i * 16 + 16), n * 16);
      (meshes[which].instanceColor!.array as Float32Array).set(colours.subarray(i * 3, i * 3 + 3), n * 3);
    }
    meshes.forEach((mesh, which) => {
      mesh.count = filled[which];
      if (!mesh.count) return;
      // Only as much as is drawn goes over to the GPU.
      for (const [attribute, size] of [[mesh.instanceMatrix, 16], [mesh.instanceColor!, 3]] as const) {
        attribute.clearUpdateRanges();
        attribute.addUpdateRange(0, mesh.count * size);
        attribute.needsUpdate = true;
      }
    });
  }
}
