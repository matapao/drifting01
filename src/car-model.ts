import {
  Box3,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CircleGeometry,
  Color,
  DoubleSide,
  Group,
  LoadingManager,
  type Material,
  Mesh,
  MeshStandardMaterial,
  Quaternion,
  RingGeometry,
  SRGBColorSpace,
  type Texture,
  TextureLoader,
  Vector3,
} from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import carEmissiveUrl from './assets/car/car-emissive.png';
import carPaintBaseUrl from './assets/car/car-paint-base.jpg';
import carPaintMaskUrl from './assets/car/car-paint-mask.png';
import carModelUrl from './assets/car/retro-car.fbx?url';
import { CAGE_HOOP, columnTach, fittedCabin, type Gauge, type Glasshouse, glasshouseOf, rollCage } from './car-cabin';
import { carEnv, FINISHES } from './car-finish';
import { type CarFit, type FitWish, fitCar, profileOf, type WheelProfile, type WheelSize } from './car-fit';
import { type Dials, makeDials } from './car-gauges';
import { lampFinishes, setBrakeLamps } from './car-lamps';
import { type Finish, loadPackedCar, type PackedCar, type PackedMesh } from './car-pack';
import {
  aeroParts,
  bannerGlass,
  type BodyPoints,
  bodyPaint,
  CABIN_SIDE,
  camberOf,
  type CarBox,
  type CarStyle,
  driftFinishes,
  driftLookOf,
  type Livery,
  LIVERY_PARS,
  LIVERY_VERTEX,
  liveryUniforms,
  paintLivery,
} from './car-style';
import { driftWheel } from './car-wheels';
import { carById, type CarShape, type CarSpec, RETRO_SHAPE } from './cars';
import { clamp, lerp } from './math';
import { CAR, type CarSetup, useCar } from './physics';
import { carShadow } from './car-shadow';
import { scene } from './stage';
import { car, type Car, controls, store } from './state';
import { heightAt, slopeAt } from './terrain';

/** Real length of the car in metres; the model is scaled to it. */
const CAR_LENGTH = 4.73;

/** Steering wheel turns per front wheel turn: a quick rack, about one and a half turns to full lock. */
const STEERING_RATIO = 9;

/** The front wheels turn this share of the physics' steer angle, at most. */
const STEER_SHOWN = 0.85;

/** The drift look's tyres are this much smaller in radius than the model's: low tyres on bigger rims. */
const DRIFT_TYRE = 0.01;

/**
 * What each look asks of the car, before the fit cuts it back to what clears the bodywork: the drift look sits
 * lower on spacers with the fronts cambered in hard, and both lean in corners and pitch under the pedals.
 */
const STOCK_WISH: FitWish = { drop: 0, spacer: [0, 0], camber: [0, 0], roll: 0.045, pitch: 0.03, steer: CAR.maxLock * STEER_SHOWN };
const driftWish = (id: string): FitWish => ({
  drop: 0.035,
  spacer: [0.025, 0.035],
  camber: [camberOf(id, 0, 1), camberOf(id, 2, 1)],
  roll: 0.035,
  pitch: 0.025,
  steer: CAR.maxLock * STEER_SHOWN,
});
const NO_FIT: CarFit = { drop: 0, spacer: [0, 0], roll: 0.045, pitch: 0.03, shake: 0.012, steer: [STOCK_WISH.steer, STOCK_WISH.steer] };

/** Stands in for every texture the FBX refers to: the paint material supplies its own. */
const BLANK_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

/** The paints on offer; the metallic ones have flake in them. */
export const CAR_COLOURS: readonly (readonly [name: string, colour: number, metallic: boolean])[] = [
  ['Signal white', 0xf1efe8, false],
  ['Kerb red', 0xd23a2f, false],
  ['Racing yellow', 0xf2c230, false],
  ['Pine green', 0x2f6b4a, true],
  ['Fjord blue', 0x2f5f9e, true],
  ['Gunmetal', 0x4b5257, true],
  ['Orange', 0xe8762c, false],
  ['Silver', 0xa9adb1, true],
];
const isMetallic = (colour: number) => CAR_COLOURS.find(([, c]) => c === colour)?.[2] ?? false;

/** The lower body of the two-tone cars in their stock look, in the colours they're modelled in. */
const TWO_TONE: Record<string, { colour: number; metallic: boolean }> = {
  s13: { colour: 0xa09a8f, metallic: true },
  laurel: { colour: 0x7d655f, metallic: false },
};

let style: CarStyle = store.get<CarStyle>('style', 'stock') === 'drift' ? 'drift' : 'stock';
export const carStyle = (): CarStyle => style;

/** Picks stock or drift for every car; `buildCar` then shows it. */
export function setCarStyle(next: CarStyle): void {
  style = next;
  store.set('style', next);
}

interface Part {
  geo: BufferGeometry;
  /** One flag per material slot: is it window glass? */
  glass: boolean[];
  pos: Vector3;
}

interface CarAsset {
  tex: { base: Texture; mask: Texture; emissive: Texture };
  wheels: Part[];
  steering: Part | null;
  body: Part[];
}

async function loadCarAsset(): Promise<CarAsset> {
  const buffer = await (await fetch(carModelUrl)).arrayBuffer();
  const manager = new LoadingManager();
  manager.setURLModifier(() => BLANK_PNG);
  const model = new FBXLoader(manager).parse(buffer, '');

  const textures = new TextureLoader();
  const [base, mask, emissive] = await Promise.all([
    textures.loadAsync(carPaintBaseUrl),
    textures.loadAsync(carPaintMaskUrl),
    textures.loadAsync(carEmissiveUrl),
  ]);
  base.colorSpace = SRGBColorSpace;
  emissive.colorSpace = SRGBColorSpace;
  model.updateMatrixWorld(true);

  const parts: Record<string, { geo: BufferGeometry; glass: boolean[] }> = {};
  const bounds = new Box3();
  model.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    const geo = (object.geometry as BufferGeometry).clone();
    geo.applyMatrix4(object.matrixWorld);
    geo.computeBoundingBox();
    bounds.union(geo.boundingBox!);
    const materials: Material[] = Array.isArray(object.material) ? object.material : [object.material];
    parts[object.name.toLowerCase()] = { geo, glass: materials.map((m) => /window|glass/i.test(m.name)) };
  });

  // Sit the car on the ground at its real length, centred.
  const size = bounds.getSize(new Vector3());
  const scale = CAR_LENGTH / Math.max(size.z, 1e-6);
  const centre = bounds.getCenter(new Vector3());
  for (const part of Object.values(parts)) {
    part.geo.translate(-centre.x, -bounds.min.y, -centre.z);
    part.geo.scale(scale, scale, scale);
    part.geo.computeBoundingBox();
  }

  /** Takes a moving part out of the body, re-centred so it can spin about its own middle. */
  const take = (name: string): Part | null => {
    const part = parts[name.toLowerCase()];
    if (!part) return null;
    delete parts[name.toLowerCase()];
    const pos = part.geo.boundingBox!.getCenter(new Vector3());
    part.geo.translate(-pos.x, -pos.y, -pos.z);
    return { geo: part.geo, glass: part.glass, pos };
  };
  const wheels = ['L_Tire_front', 'R_Tire_Front', 'L_Tire_Back', 'R_Tire_Back'].map((name) => take(name)!);
  const steering = take('Steering_wheel');
  return { tex: { base, mask, emissive }, wheels, steering, body: [mergeBody(Object.values(parts))] };
}

/** The body's eighty-odd meshes as one, its paint first and its glass after, so it draws in two calls. */
function mergeBody(parts: { geo: BufferGeometry; glass: boolean[] }[]): Part {
  const sets: BufferGeometry[][] = [[], []];
  for (const { geo, glass } of parts) {
    const flat = geo.index ? geo.toNonIndexed() : geo;
    const count = flat.attributes.position.count;
    const groups = flat.groups.length ? flat.groups : [{ start: 0, count, materialIndex: 0 }];
    for (const g of groups) {
      const piece = new BufferGeometry();
      for (const [name, size] of [['position', 3], ['normal', 3], ['uv', 2]] as const) {
        const attribute = flat.attributes[name];
        const array = attribute ? attribute.array.slice(g.start * size, (g.start + g.count) * size) : new Float32Array(g.count * size);
        piece.setAttribute(name, new BufferAttribute(array, size));
      }
      sets[glass[g.materialIndex ?? 0] ? 1 : 0].push(piece);
    }
  }
  const kept = sets.filter((set) => set.length);
  const geo = mergeGeometries(kept.map((set) => mergeGeometries(set)), true);
  geo.computeBoundingBox();
  return { geo, glass: kept.map((set) => set === sets[1]), pos: new Vector3() };
}

/** The car's texture, tinted through a paint mask (and the livery), with brake lights that brighten via `lightsR`. */
function createPaintMaterial(asset: CarAsset, colour: number, livery: Livery | null, box: CarBox): MeshStandardMaterial {
  const uniforms = {
    paintColor: { value: new Color(colour) },
    paintMask: { value: asset.tex.mask },
    lightsR: { value: 1 },
    ...liveryUniforms(livery, box),
  };
  const material = new MeshStandardMaterial({
    map: asset.tex.base,
    emissiveMap: asset.tex.emissive,
    emissive: 0xffffff,
    emissiveIntensity: 1.1,
    roughness: 0.42,
    metalness: 0.15,
    envMap: carEnv,
    side: DoubleSide,
  });
  material.userData.u = uniforms;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader =
      `varying vec3 vObjPos;
varying vec3 vCarPos;
varying vec3 vCarNormal;
` +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
  vObjPos = position;
  ${LIVERY_VERTEX}`,
      );
    shader.fragmentShader =
      `uniform vec3 paintColor;
uniform sampler2D paintMask;
uniform float lightsR;
varying vec3 vObjPos;
` +
      shader.fragmentShader
        .replace('#include <common>', `#include <common>\n${LIVERY_PARS}`)
        .replace(
          '#include <map_fragment>',
          `
        #ifdef USE_MAP
          vec4 sampledDiffuseColor = texture2D( map, vMapUv );
          float pm = texture2D( paintMask, vMapUv ).r;
          vec4 livery = liveryAt();
          vec3 tint = mix( paintColor, livery.rgb, livery.a );
          sampledDiffuseColor.rgb = mix( sampledDiffuseColor.rgb, sampledDiffuseColor.rgb * tint, pm );
          diffuseColor *= sampledDiffuseColor;
        #endif
        ${CABIN_SIDE}`,
        )
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
  totalEmissiveRadiance *= vObjPos.z > 0.0 ? 1.0 : lightsR;
  if (!gl_FrontFacing) totalEmissiveRadiance *= 0.0;`,
        );
  };
  material.customProgramCacheKey = () => 'drift-car-paint';
  return material;
}

const glassMaterial = FINISHES.glass;

/**
 * The back of every wheel, closed: several models leave the inside of the rim open, so a wheel turned
 * towards the camera showed its bare metal barrel. A rubber sidewall and, inside it, a dark plate where the
 * brake would be, flush so no metal shows between them; unit sized and scaled to each wheel, and only seen
 * where the model has nothing of its own.
 */
const WHEEL_BACK = {
  sidewall: new RingGeometry(0.68, 0.985, 40).rotateY(Math.PI / 2),
  plate: new CircleGeometry(0.685, 40).rotateY(Math.PI / 2),
  rubber: FINISHES.tyre,
  steel: new MeshStandardMaterial({ color: 0x232427, roughness: 0.7, metalness: 0.3, side: DoubleSide, envMap: carEnv }),
};

function closeWheel(wheel: Mesh, side: number): void {
  if (!wheel.geometry.boundingBox) wheel.geometry.computeBoundingBox();
  const box = wheel.geometry.boundingBox as Box3;
  const radius = Math.max(box.max.y - box.min.y, box.max.z - box.min.z) / 2;
  const cy = (box.min.y + box.max.y) / 2,
    cz = (box.min.z + box.max.z) / 2;
  // The inner face is the one towards the middle of the car; a centimetre in, behind any sidewall it has.
  const inward = side > 0 ? -1 : 1;
  const face = (inward < 0 ? box.min.x : box.max.x) - inward * 0.012;
  const sidewall = new Mesh(WHEEL_BACK.sidewall, WHEEL_BACK.rubber);
  sidewall.position.set(face, cy, cz);
  sidewall.scale.setScalar(radius);
  const plate = new Mesh(WHEEL_BACK.plate, WHEEL_BACK.steel);
  plate.position.set(face - inward * 0.001, cy, cz);
  plate.scale.setScalar(radius);
  wheel.add(sidewall, plate);
}

/** A car's model, and what's measured from it once: its glasshouse, and its wheels and the skin round them. */
type CarVisual =
  | { kind: 'retro'; asset: CarAsset; wheels: WheelSize[]; skin: Float32Array }
  | { kind: 'packed'; car: PackedCar; house: Glasshouse | null; roofed: boolean; wheels: WheelSize[]; skin: Float32Array }
  | { kind: 'box' };

/** Each car's model is fetched the first time it's picked, then kept. */
const visuals = new Map<string, Promise<CarVisual>>();
let visual: CarVisual = { kind: 'box' };
let visualId = 'retro';

/** A car in the scene: the driven car's, or another player's. */
const newRig = () => ({
  root: new Group(),
  /** Holds the model so its centre of mass sits on the physics origin. */
  body: new Group(),
  chassis: new Group(),
  wheels: [] as Mesh[],
  steerGroups: [] as (Group | null)[],
  paint: null as MeshStandardMaterial | null,
  /** Turns about `steerAxis`, which points from the hub to the driver. */
  steerWheel: null as Group | null,
  steerAxis: new Vector3(0, 0.3, -0.95).normalize(),
  /** Driver's eyes, in chassis space; null when the car has no cabin to sit in. */
  eye: null as Vector3 | null,
  /** How the wheels fit the arches in this look: drop, spacers, and how far the body leans and the fronts turn. */
  fit: NO_FIT,
  dials: null as Dials | null,
  glass: [glassMaterial] as MeshStandardMaterial[],
  /** Everything made for this build that the next one throws away. */
  owned: [] as { dispose(): void }[],
  /** Another player's car has tail lamps of its own, lit when that player brakes. */
  tail: null as MeshStandardMaterial | null,
});
export type CarRig = ReturnType<typeof newRig>;

const rig = newRig();
scene.add(rig.root);

let cabinView = false;

/** The points of the skin round the wheel arches: the paint, bumpers, trim and chrome a tyre could show through. */
function skinOf(packed: PackedCar): Float32Array {
  const { geometry, groups } = packed.body;
  const position = geometry.attributes.position.array;
  const index = geometry.index!.array;
  const out: number[] = [];
  for (const g of groups) {
    if (g.kind !== 'paint' && g.kind !== 'paint2' && g.kind !== 'plastic' && g.kind !== 'trim' && g.kind !== 'chrome') continue;
    for (let i = g.start; i < g.start + g.count; i++) out.push(position[index[i] * 3], position[index[i] * 3 + 1], position[index[i] * 3 + 2]);
  }
  return new Float32Array(out);
}

/** A roof over the cabin: skin up at the roof's height between the screens. An open car's cage is a roll bar. */
function hasRoof(skin: Float32Array, house: Glasshouse): boolean {
  for (let i = 0; i < skin.length; i += 3) {
    const [x, y, z] = [skin[i], skin[i + 1], skin[i + 2]];
    if (Math.abs(x) < 0.25 && y > house.roof - 0.04 && z < house.screenTop - 0.15 && z > house.backTop + 0.15) return true;
  }
  return false;
}

/** Each wheel's hub, radius and tread faces, from its tyre: the points out near the tread, not the hub's. */
function wheelSize(mesh: PackedMesh, radius: number): WheelSize {
  const [x, y, z] = mesh.origin;
  const position = mesh.geometry.attributes.position.array;
  let [lo, hi] = [Infinity, -Infinity];
  for (let i = 0; i < position.length; i += 3) {
    if (Math.hypot(position[i + 1], position[i + 2]) < radius * 0.9) continue;
    lo = Math.min(lo, position[i]);
    hi = Math.max(hi, position[i]);
  }
  const [a, b] = [Math.abs(x + lo), Math.abs(x + hi)];
  return { x, y, z, radius, inner: Math.min(a, b), outer: Math.max(a, b), profile: profileOf(position, Math.sign(x) || 1) };
}

async function loadVisual(spec: CarSpec): Promise<CarVisual> {
  if (spec.model) {
    const packed = await loadPackedCar(spec.model, spec.id);
    const house = glasshouseOf(glassPoints(packed));
    const skin = skinOf(packed);
    return {
      kind: 'packed',
      car: packed,
      house: house.halfWidth ? house : null,
      roofed: hasRoof(skin, house),
      wheels: packed.wheelMeshes.map((mesh, i) => wheelSize(mesh, packed.wheels[i].radius)),
      skin,
    };
  }
  try {
    const asset = await loadCarAsset();
    const skin: number[] = [];
    for (const part of asset.body) {
      const position = part.geo.attributes.position.array;
      for (let i = 0; i < position.length; i++) skin.push(position[i]);
    }
    const wheels = asset.wheels.map(({ geo, pos }) => {
      const box = geo.boundingBox!;
      const radius = (box.max.y - box.min.y) / 2;
      const [a, b] = [Math.abs(pos.x + box.min.x), Math.abs(pos.x + box.max.x)];
      const profile = profileOf(geo.attributes.position.array, Math.sign(pos.x) || 1);
      return { x: pos.x, y: pos.y, z: pos.z, radius, inner: Math.min(a, b), outer: Math.max(a, b), profile };
    });
    return { kind: 'retro', asset, wheels, skin: new Float32Array(skin) };
  } catch (err) {
    // The game still runs without the model, with a box for a car.
    console.warn('Car model failed, using a stand-in', err);
    return { kind: 'box' };
  }
}

function shapeOf(v: CarVisual): CarShape {
  if (v.kind !== 'packed') return RETRO_SHAPE;
  const { wheels, width, front, rear, length } = v.car;
  return {
    frontAxle: wheels[0].z,
    rearAxle: wheels[2].z,
    halfTrack: (wheels[0].x - wheels[1].x) / 2,
    RW: wheels[0].radius,
    width,
    nose: front,
    tail: rear,
    length,
  };
}

/** A car's spec, its model and the measurements the physics takes from it. */
export interface CarParts {
  spec: CarSpec;
  shape: CarShape;
  visual: CarVisual;
}

/** Fetches a car's model if needed. Rejects if a packed model won't load. */
export async function carParts(id: string): Promise<CarParts> {
  const spec = carById(id);
  if (!visuals.has(spec.id)) visuals.set(spec.id, loadVisual(spec));
  let model: CarVisual;
  try {
    model = await visuals.get(spec.id)!;
  } catch (err) {
    visuals.delete(spec.id);
    throw err;
  }
  return { spec, shape: shapeOf(model), visual: model };
}

/** Fetches a car's model if needed and switches the physics to it. Rejects if a packed model won't load. */
export async function loadCar(id: string): Promise<{ spec: CarSpec; shape: CarShape }> {
  const parts = await carParts(id);
  visual = parts.visual;
  visualId = parts.spec.id;
  useCar(parts.spec, parts.shape);
  return { spec: parts.spec, shape: parts.shape };
}

/** The axis a steering wheel turns about: the normal of its rim, the direction its points spread least. */
function steeringAxis(positions: ArrayLike<number>): Vector3 {
  const n = positions.length / 3;
  const mean = [0, 0, 0];
  for (let i = 0; i < positions.length; i++) mean[i % 3] += positions[i] / n;
  const c = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  for (let i = 0; i < n; i++) {
    for (let a = 0; a < 3; a++) {
      for (let b = 0; b < 3; b++) c[a][b] += ((positions[i * 3 + a] - mean[a]) * (positions[i * 3 + b] - mean[b])) / n;
    }
  }
  // Jacobi rotations until the covariance is diagonal; the columns of `v` are then its axes.
  const v = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ];
  for (let sweep = 0; sweep < 24; sweep++) {
    for (const [a, b] of [
      [0, 1],
      [0, 2],
      [1, 2],
    ]) {
      if (Math.abs(c[a][b]) < 1e-12) continue;
      const theta = 0.5 * Math.atan2(2 * c[a][b], c[b][b] - c[a][a]);
      const cs = Math.cos(theta);
      const sn = Math.sin(theta);
      for (let k = 0; k < 3; k++) {
        const x = c[k][a];
        const y = c[k][b];
        c[k][a] = cs * x - sn * y;
        c[k][b] = sn * x + cs * y;
      }
      for (let k = 0; k < 3; k++) {
        const x = c[a][k];
        const y = c[b][k];
        c[a][k] = cs * x - sn * y;
        c[b][k] = sn * x + cs * y;
      }
      for (let k = 0; k < 3; k++) {
        const x = v[k][a];
        const y = v[k][b];
        v[k][a] = cs * x - sn * y;
        v[k][b] = sn * x + cs * y;
      }
    }
  }
  let least = 0;
  for (let k = 1; k < 3; k++) if (c[k][k] < c[least][least]) least = k;
  const axis = new Vector3(v[0][least], v[1][least], v[2][least]).normalize();
  // Towards the driver, who sits behind it.
  return axis.z > 0 ? axis.negate() : axis;
}

/** Where the driver's eyes are, from the steering wheel: back along the floor and up, under the roof. */
function eyeFrom(hub: Vector3, axis: Vector3, roof: number): Vector3 {
  const back = new Vector3(axis.x, 0, axis.z).normalize();
  const eye = hub.clone().addScaledVector(back, 0.5);
  eye.y = Math.min(hub.y + 0.29, roof - 0.14);
  return eye;
}

function boxOfRetro(asset: CarAsset): CarBox {
  const bounds = new Box3();
  for (const part of asset.body) bounds.union(part.geo.boundingBox!);
  const [frontLeft, , rearLeft] = asset.wheels;
  const radius = frontLeft.geo.boundingBox!.max.y;
  return {
    rear: bounds.min.z,
    front: bounds.max.z,
    halfWidth: (bounds.max.x - bounds.min.x) / 2,
    height: bounds.max.y,
    beltline: bounds.max.y * 0.66,
    frontAxle: frontLeft.pos.z,
    rearAxle: rearLeft.pos.z,
    wheelRadius: radius,
  };
}

/** The packed car's glass points, for the beltline and the windscreen. */
function glassPoints(packed: PackedCar): number[] {
  const { geometry, groups } = packed.body;
  const position = geometry.attributes.position.array;
  const index = geometry.index!.array;
  const out: number[] = [];
  for (const g of groups) {
    if (g.kind !== 'glass') continue;
    for (let i = g.start; i < g.start + g.count; i++) {
      const v = index[i] * 3;
      out.push(position[v], position[v + 1], position[v + 2]);
    }
  }
  return out;
}

function boxOfPacked(packed: PackedCar, glass: number[]): CarBox {
  let beltline = packed.height * 0.66;
  for (let i = 1; i < glass.length; i += 3) beltline = Math.min(beltline, glass[i]);
  return {
    rear: packed.rear,
    front: packed.front,
    halfWidth: packed.width / 2,
    height: packed.height,
    beltline,
    frontAxle: packed.wheels[0].z,
    rearAxle: packed.wheels[2].z,
    wheelRadius: packed.wheels[0].radius,
  };
}

/** Top edge of the windscreen and half its width there. */
function windscreenOf(glass: number[]): [halfWidth: number, top: number] {
  let front = -Infinity;
  for (let i = 2; i < glass.length; i += 3) front = Math.max(front, glass[i]);
  let top = -Infinity;
  for (let i = 0; i < glass.length; i += 3) if (glass[i + 2] > front - 0.9) top = Math.max(top, glass[i + 1]);
  let halfWidth = 0.4;
  for (let i = 0; i < glass.length; i += 3) {
    if (glass[i + 2] > front - 0.9 && glass[i + 1] > top - 0.12) halfWidth = Math.max(halfWidth, Math.abs(glass[i]));
  }
  return [halfWidth, top];
}

/**
 * Puts a wheel on the car: a steering group at the hub, out on its spacer, and in it the wheel and brake leaning
 * in at the top by `camber`.
 */
function mountWheel(rig: CarRig, i: number, at: Vector3, wheel: Mesh, hub: Mesh | null, camber: number): void {
  const group = new Group();
  group.position.copy(at);
  group.position.x += Math.sign(at.x) * rig.fit.spacer[i < 2 ? 0 : 1];
  const tilt = new Group();
  tilt.rotation.z = camber * Math.sign(at.x);
  group.add(tilt);
  closeWheel(wheel, at.x);
  tilt.add(wheel);
  if (hub) tilt.add(hub);
  rig.body.add(group);
  rig.steerGroups.push(i < 2 ? group : null);
  rig.wheels.push(wheel);
}

/** (Re)builds the current car in a colour, in the stock or drift look. */
export function buildCar(colour: number): void {
  buildRig(rig, visual, visualId, colour, style === 'drift', CAR, true);
}

/** Another player's car in the scene, empty until `buildOtherCar` builds it. */
export function otherCarRig(): CarRig {
  const other = newRig();
  scene.add(other.root);
  return other;
}

/** (Re)builds another player's car: as the driven car is, without the dials and lamp faces only a driver sees. */
export function buildOtherCar(other: CarRig, parts: CarParts, colour: number, drift: boolean, setup: CarSetup): void {
  buildRig(other, parts.visual, parts.spec.id, colour, drift, setup, false);
}

/** Takes another player's car out of the scene. */
export function dropOtherCar(other: CarRig): void {
  scene.remove(other.root);
  other.paint?.dispose();
  other.owned.forEach((thing) => thing.dispose());
}

/** Builds a car's rig from its model, in a colour and a look. The driven car also gets its dials and lamp faces. */
function buildRig(rig: CarRig, visual: CarVisual, visualId: string, colour: number, look: boolean, setup: CarSetup, driven: boolean): void {
  const { root } = rig;
  while (root.children.length) root.remove(root.children[0]);
  rig.body = new Group();
  rig.body.position.z = -setup.modelOffset;
  root.add(rig.body);
  rig.chassis = new Group();
  rig.body.add(rig.chassis);
  root.add(carShadow(setup));
  rig.wheels = [];
  rig.steerGroups = [];
  rig.steerWheel = null;
  rig.eye = null;
  rig.paint?.dispose();
  rig.owned.forEach((thing) => thing.dispose());
  rig.owned = [];
  rig.glass = [glassMaterial];
  rig.dials = null;
  rig.tail = driven ? null : FINISHES.tail.clone();
  if (rig.tail) rig.owned.push(rig.tail);
  const drift = look && visual.kind !== 'box';
  rig.fit = fitFor(visual, visualId, drift);

  if (visual.kind === 'packed') {
    const { car: packed, house, wheels } = visual;
    const glass = glassPoints(packed);
    const box = boxOfPacked(packed, glass);
    const livery = drift ? paintLivery(visualId, colour, box) : null;
    const paint = bodyPaint(colour, isMetallic(colour), livery, box);
    rig.paint = paint;
    const finishes: Partial<Record<Finish, Material>> = rig.tail ? { tail: rig.tail } : {};
    if (drift && livery) {
      rig.owned.push(livery);
      const { rim, cage } = driftFinishes(visualId);
      const [screenHalf, screenTop] = windscreenOf(glass);
      const banner = bannerGlass(glassMaterial, livery.banner, screenHalf, screenTop);
      Object.assign(finishes, { rim, cage, bronze: rim, glass: banner });
      rig.glass.push(banner);
      rig.owned.push(rim, cage, banner);
    }
    // A two-tone car's lower body keeps its own colour in the stock look; a drift build is resprayed in one.
    const lower = TWO_TONE[visualId];
    if (lower && !drift) {
      const paint2 = bodyPaint(lower.colour, lower.metallic, null, box);
      rig.owned.push(paint2);
      finishes.paint2 = paint2;
    }
    const finishOf = (kind: Finish): Material =>
      kind === 'paint' ? paint : kind === 'paint2' ? (finishes.paint2 ?? paint) : (finishes[kind] ?? FINISHES[kind]);
    const materials = (groups: PackedCar['body']['groups'], own: Partial<Record<Finish, Material>> = {}) =>
      groups.map((g) => own[g.kind] ?? finishOf(g.kind));
    const add = (mesh: PackedMesh, parent: Group = rig.chassis) => {
      const made = new Mesh(mesh.geometry, materials(mesh.groups));
      parent.add(made);
      return made;
    };
    const { body, wheelMeshes, hubs } = packed;
    // The body's lamps wear faces drawn for this car.
    const shell = new Mesh(body.geometry, materials(body.groups, driven ? lampFinishes(visualId, body) : {}));
    rig.chassis.add(shell);
    // A cabin made to fit if the model has none, a roll cage in the drift look, and the dials to read.
    let { interior, steer } = packed;
    const gauges: Gauge[] = [];
    if (!interior && !steer && house) {
      const cabin = fittedCabin(house, Boolean(packed.rightHand), drift);
      ({ interior, steer } = cabin);
      gauges.push(...cabin.gauges);
      rig.owned.push(cabin.interior.geometry, cabin.steer.geometry);
    }
    if (interior) add(interior);
    if (drift && house && !interior?.groups.some((g) => g.kind === 'cage')) {
      const cage = rollCage(house, house.screen + CAGE_HOOP, visual.roofed);
      rig.owned.push(cage.geometry);
      add(cage);
    }
    if (steer) {
      const hub = new Vector3(...steer.origin);
      rig.steerAxis = steeringAxis(steer.geometry.attributes.position.array);
      rig.steerWheel = new Group();
      rig.steerWheel.position.copy(hub);
      add(steer, rig.steerWheel);
      rig.chassis.add(rig.steerWheel);
      rig.eye = eyeFrom(hub, rig.steerAxis, box.height);
      // A cabin of the model's own has no live dials; a drift build carries its tachometer on the column.
      if (drift && packed.interior) {
        const { pod, gauge } = columnTach(hub.toArray(), rig.steerAxis.toArray());
        rig.owned.push(pod.geometry);
        add(pod);
        gauges.push(gauge);
      }
    }
    if (gauges.length && driven) addDials(rig, gauges, setup.redline);
    if (drift) addAero(rig, visualId, body.geometry.attributes.position.array, box);
    wheelMeshes.forEach((wheel, i) => {
      const at = new Vector3(...wheel.origin);
      const made = drift ? driftWheelFor(rig, visualId, wheels[i], materials) : null;
      if (made) return mountWheel(rig, i, at.setY(at.y - DRIFT_TYRE), made.wheel, made.brake, driftCamber(visualId, i));
      const mesh = add(wheel, new Group());
      const hub = hubs[i];
      mountWheel(rig, i, at, mesh, hub ? add(hub, new Group()) : null, packed.wheels[i].camber ?? 0);
    });
    applyCabinView(rig);
    return;
  }

  const asset = visual.kind === 'retro' ? visual.asset : null;
  if (asset) {
    const box = boxOfRetro(asset);
    const livery = drift ? paintLivery(visualId, colour, box) : null;
    if (livery) rig.owned.push(livery);
    const paint = createPaintMaterial(asset, colour, livery, box);
    rig.paint = paint;
    const materialsFor = (glass: boolean[]) =>
      glass.length > 1 ? glass.map((isGlass) => (isGlass ? glassMaterial : paint)) : glass[0] ? glassMaterial : paint;
    const points: number[] = [];
    for (const part of asset.body) {
      const mesh = new Mesh(part.geo, materialsFor(part.glass));
      rig.chassis.add(mesh);
      if (drift) {
        const position = part.geo.attributes.position.array;
        for (let i = 0; i < position.length; i++) points.push(position[i]);
      }
    }
    if (asset.steering) {
      rig.steerAxis = steeringAxis(asset.steering.geo.attributes.position.array);
      rig.steerWheel = new Group();
      rig.steerWheel.position.copy(asset.steering.pos);
      rig.steerWheel.add(new Mesh(asset.steering.geo, materialsFor(asset.steering.glass)));
      rig.chassis.add(rig.steerWheel);
      rig.eye = eyeFrom(asset.steering.pos, rig.steerAxis, box.height);
    }
    if (drift) addAero(rig, visualId, points, box);
    const { rim, cage } = driftFinishes(visualId);
    rig.owned.push(rim, cage);
    const kinds = (groups: PackedMesh['groups']) =>
      groups.map((g) => (g.kind === 'rim' ? rim : g.kind === 'paint' || g.kind === 'paint2' ? paint : FINISHES[g.kind]));
    asset.wheels.forEach((wheel, i) => {
      const made = drift && visual.kind === 'retro' ? driftWheelFor(rig, visualId, visual.wheels[i], kinds) : null;
      if (made) return mountWheel(rig, i, wheel.pos.clone().setY(wheel.pos.y - DRIFT_TYRE), made.wheel, made.brake, driftCamber(visualId, i));
      const mesh = new Mesh(wheel.geo, materialsFor(wheel.glass));
      mountWheel(rig, i, wheel.pos, mesh, null, 0);
    });
  } else {
    const paint = new MeshStandardMaterial({ color: colour });
    rig.paint = paint;
    const box = new Mesh(new BoxGeometry(1.7, 0.6, 4.6), paint);
    box.position.y = 0.6;
    rig.chassis.add(box);
  }
  applyCabinView(rig);
}

/** The fit of a car in a look, worked out the first time it's asked for. */
const fits = new Map<string, CarFit>();
function fitFor(visual: CarVisual, visualId: string, drift: boolean): CarFit {
  if (visual.kind === 'box') return NO_FIT;
  const key = `${visualId}:${drift ? 'drift' : 'stock'}`;
  let fit = fits.get(key);
  if (!fit) {
    // The drift look's wheels are its own, so it's their outline that has to clear the arches.
    const wheels = drift ? visual.wheels.map((w) => ({ ...w, y: w.y - DRIFT_TYRE, radius: w.radius - DRIFT_TYRE, profile: driftProfile(visualId, w) })) : visual.wheels;
    const stock = visual.kind === 'packed' ? visual.car.wheels.map((w) => w.camber ?? 0) : [0, 0, 0, 0];
    const wish = drift ? driftWish(visualId) : { ...STOCK_WISH, camber: [(stock[0] + stock[1]) / 2, (stock[2] + stock[3]) / 2] as [number, number] };
    fits.set(key, (fit = fitCar(visual.skin, wheels, wish)));
  }
  return fit;
}

/** The drift look's camber for a wheel, top in. */
const driftCamber = (visualId: string, i: number) => camberOf(visualId, i, 1);

function driftProfile(visualId: string, size: WheelSize): WheelProfile {
  const side = Math.sign(size.x) || 1;
  const made = driftWheel(size.radius - DRIFT_TYRE, size.outer - size.inner, driftLookOf(visualId).wheel, side);
  const profile = profileOf(made.wheel.geometry.attributes.position.array, side);
  made.wheel.geometry.dispose();
  made.brake.geometry.dispose();
  return profile;
}

/** The drift look's own wheel for a corner, made to the size of the model's tyre there. */
function driftWheelFor(
  rig: CarRig,
  visualId: string,
  size: WheelSize,
  materials: (groups: PackedMesh['groups']) => Material[],
): { wheel: Mesh; brake: Mesh } {
  const made = driftWheel(size.radius - DRIFT_TYRE, size.outer - size.inner, driftLookOf(visualId).wheel, Math.sign(size.x) || 1);
  rig.owned.push(made.wheel.geometry, made.brake.geometry);
  const wheel = new Mesh(made.wheel.geometry, materials(made.wheel.groups));
  return { wheel, brake: new Mesh(made.brake.geometry, materials(made.brake.groups)) };
}

/** Dials for the cabin, lit and live. */
function addDials(rig: CarRig, gauges: Gauge[], redline: number): void {
  rig.dials = makeDials(gauges, redline);
  rig.owned.push(rig.dials);
  rig.chassis.add(rig.dials.group);
}

/** Drift parts fitted to the body, on the chassis so they roll with it. */
function addAero(rig: CarRig, visualId: string, points: BodyPoints, box: CarBox): void {
  const parts = aeroParts(visualId, points, box, { carbon: FINISHES.carbon, red: FINISHES.red });
  parts.traverse((object) => {
    if (object instanceof Mesh) rig.owned.push(object.geometry);
  });
  rig.chassis.add(parts);
}

/** Clearer glass from inside, as the windows look from the driver's seat. */
export function setCabinView(inside: boolean): void {
  cabinView = inside;
  applyCabinView(rig);
}

function applyCabinView(rig: CarRig): void {
  for (const glass of rig.glass) glass.opacity = cabinView ? 0.13 : 0.5;
}

const eyeWorld = new Vector3();

/**
 * The driver's head for the inside camera: where it is and how it's turned, leaning back a little under
 * acceleration and out of a corner. False when the car has nowhere to sit.
 */
export function driverView(pos: Vector3, quat: Quaternion): boolean {
  if (!rig.eye) return false;
  rig.chassis.updateWorldMatrix(true, false);
  eyeWorld.copy(rig.eye);
  eyeWorld.x -= clamp(car.ayb * 0.004, -0.04, 0.04);
  eyeWorld.z -= clamp(car.axb * 0.003, -0.03, 0.03);
  pos.copy(rig.chassis.localToWorld(eyeWorld));
  rig.chassis.getWorldQuaternion(quat);
  return true;
}

const UP = new Vector3(0, 1, 0);
const groundUp = new Vector3();
const tilt = new Quaternion();
const heading = new Quaternion();

/** Moves the visual car to the physics state, with body roll, pitch and wheel motion. */
export function syncCar(dt: number): void {
  const braking = controls.brake > 0.1 || controls.hand;
  syncCarRig(rig, car, braking, dt);
  setBrakeLamps(braking);
}

/** Moves a car in the scene to a car's state; `braking` lights its brake lamps. */
export function syncCarRig(rig: CarRig, car: Car, braking: boolean, dt: number): void {
  // Stand on the ground and lean with it: turn to the heading, then tip onto the slope.
  rig.root.position.set(car.x, heightAt(car.x, car.z), car.z);
  const [riseX, riseZ] = slopeAt(car.x, car.z);
  groundUp.set(-riseX, 1, -riseZ).normalize();
  tilt.setFromUnitVectors(UP, groundUp);
  heading.setFromAxisAngle(UP, car.th);
  rig.root.quaternion.multiplyQuaternions(tilt, heading);
  // The body leans out of a corner, squats under power and dives under brakes, only as far as its arches allow.
  const { fit } = rig;
  const roll = clamp(car.ayb * 0.011, -fit.roll, fit.roll);
  const pitch = clamp(-car.axb * 0.009, -fit.pitch, fit.pitch);
  rig.chassis.rotation.z = lerp(rig.chassis.rotation.z, roll, 1 - Math.exp(-dt * 8));
  rig.chassis.rotation.x = lerp(rig.chassis.rotation.x, pitch, 1 - Math.exp(-dt * 8));
  const speed = Math.hypot(car.vx, car.vz);
  rig.chassis.position.y = -fit.drop + (car.onKerb ? Math.sin(performance.now() * 0.09) * fit.shake * clamp(speed / 10, 0, 1) : 0);
  rig.wheels.forEach((wheel, i) => {
    wheel.rotation.x = car.wheelRot[i];
  });
  const turn = clamp(car.delta * STEER_SHOWN, -fit.steer[1], fit.steer[0]);
  rig.steerGroups.forEach((group) => {
    if (group) group.rotation.y = turn;
  });
  rig.dials?.update(car.rpm, speed * 3.6);
  rig.steerWheel?.quaternion.setFromAxisAngle(rig.steerAxis, car.delta * STEERING_RATIO);
  if (rig.paint?.userData?.u) rig.paint.userData.u.lightsR.value = braking ? 2.2 : 1;
  if (rig.tail) rig.tail.emissiveIntensity = braking ? 2.4 : 0.4;
}
