import {
  type Box3,
  BoxGeometry,
  CircleGeometry,
  DoubleSide,
  Frustum,
  Group,
  type Material,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Quaternion,
  RingGeometry,
  Sphere,
  Vector3,
} from 'three';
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
  camberOf,
  type CarBox,
  type CarStyle,
  driftFinishes,
  driftLookOf,
  paintLivery,
} from './car-style';
import { driftWheel } from './car-wheels';
import { carById, type CarShape, type CarSpec, DEFAULT_CAR, DEFAULT_SHAPE } from './cars';
import { clamp, lerp } from './math';
import { CAR, type CarSetup, useCar } from './physics';
import { carShadow } from './car-shadow';
import { camera, scene } from './stage';
import { car, type Car, controls, store } from './state';
import { heightAt, slopeAt } from './terrain';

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

let style: CarStyle = store.get<CarStyle>('style', 'stock') === 'drift' ? 'drift' : 'stock';
export const carStyle = (): CarStyle => style;

/** Picks stock or drift for every car; `buildCar` then shows it. */
export function setCarStyle(next: CarStyle): void {
  style = next;
  store.set('style', next);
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
  | { kind: 'packed'; car: PackedCar; house: Glasshouse | null; roofed: boolean; wheels: WheelSize[]; skin: Float32Array }
  | { kind: 'box' };

/** Each car's model is fetched the first time it's picked, then kept. */
const visuals = new Map<string, Promise<CarVisual>>();
let visual: CarVisual = { kind: 'box' };
let visualId = DEFAULT_CAR.id;
// Until a car's model has loaded, the driven car has the default car's physics, and a box for a body.
useCar(DEFAULT_CAR, DEFAULT_SHAPE);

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
  /** What it shows: the model of a car by its id, or 'box' for the stand-in; and whether in the drift look. */
  shows: 'box',
  drift: false,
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
  if (!spec.model) throw new Error(`The ${spec.name} has no model in this build`);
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

function shapeOf(v: CarVisual): CarShape {
  if (v.kind !== 'packed') return DEFAULT_SHAPE;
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

/** Another player's car as a box, while its model loads (or if it won't), so it's never missing from the track. */
export function buildStandInCar(other: CarRig, colour: number, setup: CarSetup): void {
  buildRig(other, { kind: 'box' }, DEFAULT_CAR.id, colour, false, setup, false);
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
  rig.shows = visual.kind === 'box' ? 'box' : visualId;
  rig.drift = drift;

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
    const finishOf = (kind: Finish): Material => (kind === 'paint' || kind === 'paint2' ? paint : (finishes[kind] ?? FINISHES[kind]));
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

  // No model loaded yet: a box stands in.
  const paint = new MeshStandardMaterial({ color: colour });
  rig.paint = paint;
  const box = new Mesh(new BoxGeometry(1.7, 0.6, 4.6), paint);
  box.position.y = 0.6;
  rig.chassis.add(box);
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
    const stock = visual.car.wheels.map((w) => w.camber ?? 0);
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

const viewed = { frustum: new Frustum(), matrix: new Matrix4(), sphere: new Sphere() };

/**
 * A car as this screen draws it, for anything outside checking what a player sees: its model ('box' while the stand-in
 * shows), its look, whether it's in the scene and shown, and whether the camera has it in view. The driven car's by
 * default.
 */
export function carOnScreen(of: CarRig = rig): { model: string; drift: boolean; shown: boolean; inView: boolean } {
  const shown = of.root.parent === scene && of.root.visible && of.root.children.length > 0;
  camera.updateMatrixWorld();
  viewed.frustum.setFromProjectionMatrix(viewed.matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  viewed.sphere.center.copy(of.root.position).y += 0.7;
  viewed.sphere.radius = 2.2;
  return { model: of.shows, drift: of.drift, shown, inView: shown && viewed.frustum.intersectsSphere(viewed.sphere) };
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
  if (rig.tail) rig.tail.emissiveIntensity = braking ? 2.4 : 0.4;
}
