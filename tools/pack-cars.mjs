// Packs downloaded car models into the game's own .car format, in src/assets/cars.
//
// Each car keeps what can be seen, at nearly its full detail, scaled to the real car, with the
// wheels split out so they can spin and steer. The result is compressed, and nothing more: every car here is
// CC BY, which lets the packed cars ship with the source, credited, and doesn't allow locking them up.
//
//   node tools/pack-cars.mjs            pack every car
//   node tools/pack-cars.mjs s13        pack one
//   node tools/pack-cars.mjs --list s13 list a car's objects and materials, to write its entry by
//
// The source models stay in sources/, as Sketchfab hands them out, and are never served: only the .car files ship.

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = process.env.PACK_OUT ?? path.join(ROOT, 'src/assets/cars');

// three's loaders expect a browser; these stand-ins are enough for parsing geometry in Node.
globalThis.window ??= globalThis;
globalThis.self ??= globalThis;
globalThis.document ??= { createElementNS: () => ({ addEventListener() {}, removeEventListener() {}, set src(v) {}, style: {} }) };
const THREE = await import('three');
const { mergeVertices, toCreasedNormals } = await import('three/addons/utils/BufferGeometryUtils.js');
const { MeshoptSimplifier } = await import('meshoptimizer');
await MeshoptSimplifier.ready;

/**
 * Most triangles each part keeps. Every car fits within these whole or nearly so: about a hundred thousand
 * triangles in all, which a laptop's integrated graphics draws without effort, as only one car is on the road.
 */
const BUDGET = { body: 90000, interior: 30000, steer: 4000, wheel: 6000, hub: 1500 };

/** Material names to the handful of finishes the game draws. Anything unmatched is dark plastic. */
const KIND_RULES = [
  [/paint/i, 'paint'],
  [/headlightglass/i, 'lamp'],
  [/window|widnow|glass|windshield/i, 'glass'],
  [/tyre|tire/i, 'tyre'],
  [/brake ?caliper|brakecaliper|caliper/i, 'caliper'],
  [/brakedisc|^brake$|disc/i, 'disc'],
  [/rims?$|silver|wheelcolou?r/i, 'rim'],
  [/chrome|exhaust/i, 'chrome'],
  [/taillight|brakelight|rear lights/i, 'tail'],
  [/signal|orange|foglight|indicator/i, 'signal'],
  [/headlights?(\.00[01])?$|reverse|glow|rear light$/i, 'light'],
  [/carbon/i, 'carbon'],
  [/blackgloss|gloss black|sunstrip/i, 'trim'],
  [/seat|leather|carpet|interior|steer|cupholder/i, 'interior'],
  [/rollcage/i, 'cage'],
  [/licenseplate|^white$|material\.001/i, 'plate'],
  [/^red$|towing/i, 'red'],
  [/brown/i, 'bronze'],
  [/gray|grey|engine|purple|metal|nut/i, 'metal'],
];
/** A material's finish: the car's own rules first, then the common ones. */
const kindOf = (name, car) => [...(car?.kinds ?? []), ...KIND_RULES].find(([re]) => re.test(name))?.[1] ?? 'plastic';

/**
 * Each car: its file, how to size it (metres already, or by its real wheelbase), which objects are its wheels,
 * steering wheel and cabin, what to leave out, and what its materials are where their names don't say. Patterns
 * match an object's path through the scene. Cars without a cabin get one made in the game, on the side given.
 */
const CARS = [
  {
    id: 'r32',
    file: 'sources/r32/scene.gltf',
    // Small, so sized by the 2.615 m wheelbase. No cabin, right-hand drive. The black block filling the empty cabin
    // goes, as on the 350Z by the same modeller.
    wheelbase: 2.615,
    wheel: /\/Circle0(14|17|20|23)_\d+\//,
    rightHand: true,
    skip: (material, c) => material === 'dummy' && c.y > 0.45,
    // The emblems on both front wings, on the grille and on the tail.
    remove: [
      [[0.47, 0.27, 0.44], [0.51, 0.33, 0.51]],
      [[-0.51, 0.27, 0.44], [-0.47, 0.33, 0.51]],
      [[-0.06, 0.38, 1.16], [0.05, 0.44, 1.23]],
      [[-0.21, 0.4, -1.28], [-0.1, 0.48, -1.22]],
      [[-0.02, 0.46, -1.26], [0.02, 0.5, -1.22]],
      [[0.25, 0.46, -1.25], [0.37, 0.5, -1.19]],
    ],
    // The name pressed into the tail panel between the lamps.
    flatten: [[[-0.18, 0.36, -1.27], [0.18, 0.45, -1.248], 2, -1.251]],
    kinds: [
      [/^black_windows$/, 'trim'],
      [/^widnows$/, 'glass'],
      [/^headlights$/, 'lamp'],
      [/^headlights\.001$/, 'light'],
      [/^headlights\.002$/, 'metal'],
      [/^headlights_orange$/, 'signal'],
      [/^rear_lights2?$/, 'tail'],
      [/^rear_light$/, 'light'],
      [/^brake$/, 'disc'],
    ],
  },
  {
    id: 'e30',
    file: 'sources/e30/scene.gltf',
    // In metres, sized by the M3's 2.565 m wheelbase. Left-hand drive. The emblems and the brake-maker logos stay off.
    wheelbase: 2.565,
    wheel: /\/(BMW_E30_M3_RIM|BMW_E30_M3_TIRE|Brake_disc|Brembo_Calipers)\d*_\d+\//,
    skip: (material) => material === 'BMW_E30_M3_EMBLEMS' || material === 'Logo_Plane',
    // No cabin, only a black shell filling the glasshouse with a crude wheel and headrests: those go, for the
    // cabin the game fits.
    remove: [[[-0.7, 0.64, -1.76], [0.7, 1.31, 0.91], /\/Object_8$/]],
    // Its 'chrome' is mostly the wheel arches and underbody, which are black; only the tailpipes shine.
    finish: (material, c) =>
      material === 'BMW_E30_M3_TAILLIGHT_REFLECTOR' ? (c.z < 0 ? 'tail' : 'light') : material === 'BMW_E30_M3_CHROME' ? (c.z < -2 ? 'chrome' : 'plastic') : null,
    kinds: [
      [/_PAINT$/, 'paint'],
      [/_BLACKOUT$/, 'trim'],
      [/_SIDE_MIRROR$/, 'chrome'],
      [/_HEADLIGHT_REFLECTOR$/, 'light'],
      [/_LENS$/, 'lamp'],
      [/^Brake_Disc$/, 'disc'],
      [/^Brembo_Calipers$/, 'caliper'],
    ],
  },
  {
    id: 's13',
    file: 'sources/s13/scene.gltf',
    // In metres, nose to +z. Its cabin isn't modelled; right-hand drive, as in Japan. The badge and the name on the
    // tail stay off. Two-tone, the lower body in its own grey.
    wheel: /\/(FL|FR|RL|RR)_\d+\//,
    rightHand: true,
    drop: /\/(LogoBack_8\/|Misc_0\/Object_8$)/,
    kinds: [
      [/^CarPaint2$/, 'paint2'],
      [/^CarPaint$/, 'paint'],
      [/^Rims(\.001)?$/, 'rim'],
      [/^(RimsDark|Lugs)/, 'trim'],
      [/^(DOut|Dblack|DBlackIn)$/, 'disc'],
      [/^Taillight$/, 'tail'],
      [/^FrontIndi2$/, 'signal'],
      [/^(HeadAlpha|TailAlpha)/, 'lamp'],
      [/^(HeadInsi|HeadIns2)$/, 'light'],
      [/^Mirror$/, 'chrome'],
      [/^material$/, 'metal'],
      [/^Plateb?$/, 'plate'],
    ],
  },
  {
    id: 'laurel',
    file: 'sources/laurel/scene.gltf',
    // Sized by its 2.67 m wheelbase; each axle's wheels are one mesh. Its own cabin in wine red velour, right-hand
    // drive, with the steering wheel on its own. Two-tone, the lower body brown. The engine under the bonnet stays out.
    wheelbase: 2.67,
    wheel: /\/wheels(001)?\//,
    steer: /\/Circle\//,
    cabinMaterials: /^(interior|velur)$/,
    rightHand: true,
    drop: /\/(Cube00[4-79]|GP_Layer)\//,
    skip: (material) => material === 'chrome_green',
    finish: (material, c, name) =>
      material === 'light' && /stop_lights/.test(name) ? 'tail' : material === 'chrome' && /\/wheels/.test(name) ? 'rim' : null,
    kinds: [
      [/^material_2$/, 'paint2'],
      [/^material$/, 'paint'],
      [/^(interior|velur)$/, 'velour'],
      [/^chrome_red$/, 'red'],
      [/^Material\.002$/, 'lamp'],
      // The rear plate and the panel it's mounted on lie in one plane, so they share a finish rather than flicker.
      [/^Material(\.001)?$/, 'plate'],
      [/^Material\.008$/, 'metal'],
      [/^light$/, 'light'],
    ],
  },
  {
    id: '350z',
    file: 'sources/350z/scene.gltf',
    // Sized by its 2.65 m wheelbase. No cabin, and left-hand drive. The black box filling the empty cabin goes.
    // Its wheels are modelled a size too big for the car, so they're brought down to 18-inch tyres.
    wheelbase: 2.65,
    tyreRadius: 0.335,
    wheel: /\/Cube00[1-4]_2[1-4]\//,
    drop: /\/(dummy_13|wing_20)\//,
    // The maker's emblems on the nose and the tail, and the name beside the tail one.
    remove: [
      [[-0.1, 0.56, 1.74], [0.1, 0.7, 1.88]],
      [[-0.1, 0.84, -2.4], [0.1, 0.98, -2.26]],
      [[0.1, 0.82, -2.4], [0.5, 0.94, -2.26]],
    ],
    kinds: [
      [/^black_paint$/, 'paint'],
      [/^white_blinkers$/, 'light'],
      [/^(red_blinker|rear_lights)$/, 'tail'],
      [/^lights_front$/, 'light'],
      [/^orange_lights$/, 'signal'],
      [/^brakes$/, 'disc'],
      [/^mirror$/, 'chrome'],
      [/^lights$/, 'lamp'],
    ],
  },
  {
    id: 'fd',
    file: 'sources/fd/scene.gltf',
    // Modelled nose to -z, so turned round, and sized by its 2.425 m wheelbase. Right-hand drive.
    yaw: Math.PI,
    wheelbase: 2.425,
    wheel: /GROUPCircle0(08|09|10|12)\//,
    rightHand: true,
    // The flat floor just off the ground, and the model's own rough dashboard and seats, which share the trim's
    // black and would hide the cabin the game fits.
    skip: (material, c, name) =>
      (!/GROUPwheels/.test(name) && c.y < 0.085) ||
      (/Black$/.test(material) && Math.abs(c.x - 3.43) < 0.63 && c.y > 0.17 && c.y < 0.81 && c.z > -1.03 && c.z < 1.02),
    // The maker's emblem on the nose, and its emblem and both names on the tail.
    remove: [
      [[3.3, 0.42, 2.25], [3.58, 0.56, 2.4]],
      [[2.95, 0.55, -1.9], [3.9, 0.7, -1.8]],
    ],
    finish: (material, c, name) => (/GROUPwheels/.test(name) && /(Black|Glass)$/.test(material) ? 'rim' : null),
    kinds: [
      [/Car_paint$/, 'paint'],
      [/(rear_lights|rear_mid)$/, 'tail'],
      [/(white_light|FrontLights)$/, 'light'],
      [/Side_lights$/, 'signal'],
      [/transglass$/, 'lamp'],
      [/Mirror$/, 'chrome'],
    ],
  },
  {
    id: 'v240',
    file: 'sources/v240/scene.gltf',
    // Two cars side by side, in centimetres: only the Turbo, on the right, sized by the 240's 2.64 m wheelbase.
    // Its tyres share the trim's black. No cabin; left-hand drive.
    wheelbase: 2.64,
    wheel: /\/(Circle|Cylinder)00[4-7]\//,
    // Its chrome belt trims are plates right across the car at window height, a floor through the cabin: only their
    // edges, the trim seen from outside, are kept.
    skip: (material, c) => c.x < 160 || material === 'plate_letters' || (material === 'metal' && Math.abs(c.x - 319.54) < 82 && c.y > 74 && c.y < 86),
    // The diagonal bar and emblem across the grille, the name on the boot lid, and a black box filling the windows
    // to stand in for a cabin.
    drop: /\/Cube0(39|42|45)\//,
    finish: (material, c, name) => (/\/Cylinder00[4-7]\//.test(name) ? 'tyre' : null),
    kinds: [
      [/^body2$/, 'paint'],
      [/^unpolished_metal$/, 'rim'],
      [/^headlights_texture$/, 'light'],
      [/^tail_lights$/, 'tail'],
      [/^(yellow|number_plate)$/, 'plate'],
      [/^metal$/, 'chrome'],
    ],
  },
  {
    id: 'mx5',
    file: 'sources/mx5/scene.gltf',
    // Sized by the 2.265 m wheelbase. Its materials are only numbered, so they're named here by what they're on.
    // A full cabin with its own steering wheel, left-hand drive as in America; the engine under the bonnet, and
    // the European tail panel modelled over the Japanese one, stay out.
    wheelbase: 2.265,
    wheel: /\/(tire|rim|spokes)(00\d)?\//,
    steer: /\/steeringwheel\//,
    cabinMaterials: /^Material_(8[0-7]|6[69]|68|1(3\d|4\d|5\d|6[0-5]|69|7[0-3]|99)|233)$/,
    drop: /\/(eng_block|enginebed|octp|skrplug\w*|intrcooler_cap\d*|intrcolr_fan|flaps|Cylinder00[12]|Cylinder017|pipe1|eng|gears\d*|timing_belt\d*|gearmch\d*|Box00[2-6]|screws?|blkprt|Line001|headlightwist|capheadlighttwist|brace\d*|sprklpug_cable\d+|cblwire|oilcap|coolndbox|europeanrearpanel|trunkinside)\//,
    finish: (material, c, name) =>
      material !== 'glass' ? null : /\/rearlight\//.test(name) ? 'tail' : /\/fcheeck\//.test(name) ? 'signal' : /\/flight\//.test(name) ? 'lamp' : null,
    kinds: [
      [/^Material_7[01]$/, 'paint'],
      [/^Material_113$/, 'tyre'],
      [/^Material_230$/, 'rim'],
      [/^Material_(76|168)$/, 'chrome'],
      [/^Material_(77|118|122|123|121)$/, 'trim'],
      [/^Material_23[12]$/, 'light'],
      [/^Material_(62|63|90)$/, 'signal'],
      [/^Material_(42|47|228)$/, 'tail'],
      [/^Material_107$/, 'plate'],
    ],
  },
  {
    id: '240z',
    file: 'sources/240z/scene.gltf',
    // In centimetres with the nose along -x: turned to face +z and sized by the 2.305 m wheelbase. Right-hand drive.
    yaw: Math.PI / 2,
    wheelbase: 2.305,
    wheel: /\/Cylinder0(03|04|05|11|14|15|16)\//,
    steer: /\/Plane_018004\//,
    rightHand: true,
    cabinMaterials: /^Material\.(130|008|040|005|012|003)$/,
    kinds: [
      [/^Material\.(024|019|018|032)$/, 'paint'],
      [/^Material\.030$/, 'tyre'],
      [/^Material\.004$/, 'rim'],
      [/^Material\.(123|037)$/, 'chrome'],
      [/^Material\.023$/, 'light'],
      [/^Material\.0(26|35)$/, 'tail'],
      [/^Material\.0(41|42)$/, 'lamp'],
      [/^Material\.017$/, 'signal'],
      [/^Material\.016$/, 'plate'],
      [/^Material\.(033|039|009)$/, 'glass'],
      [/^Material\.013$/, 'cage'],
      [/^Material\.001$/, 'metal'],
    ],
  },
  {
    id: 'e36',
    file: 'sources/e36/scene.gltf',
    // Merged by material, so the wheels are whole materials: tyres, the two-tone rims and their centres. Sized by
    // the 2.71 m wheelbase. No cabin of its own; left-hand drive. The invisible ground plane goes.
    wheelbase: 2.71,
    wheel: /\/Object_(6|7|8|13|14)$/,
    drop: /\/Object_18$/,
    // The maker's roundels on the bonnet and the boot lid, which share the plates' material, and a rough black
    // dashboard, steering wheel and shell in the cabin, which would show through the cabin the game fits.
    remove: [
      [[-0.25, 4.35, 10.2], [0.25, 4.65, 10.62]],
      [[-0.25, 5.3, -11.2], [0.25, 5.8, -11.0]],
      [[-3.5, 3.16, -9.0], [3.5, 7.16, 4.48], /\/Object_(10|15|16)$/],
    ],
    kinds: [
      [/^CarPaint$/, 'paint'],
      [/^MainColor/, 'rim'],
      [/^SeconadryColor/, 'bronze'],
      [/^Textures/, 'rim'],
      [/^HeadLights$/, 'lamp'],
      [/^Light$/, 'light'],
      [/^RearLights$/, 'tail'],
      [/^LicencePlate$/, 'plate'],
      [/^(Mirror|Exhaust)$/, 'chrome'],
      [/^Cover$/, 'trim'],
    ],
  },
];

async function loadModel(file) {
  const full = path.join(ROOT, file);
  if (file.endsWith('.gltf')) return loadGltf(full);
  if (file.endsWith('.fbx')) {
    const { FBXLoader } = await import('three/addons/loaders/FBXLoader.js');
    const buf = fs.readFileSync(full);
    const manager = new THREE.LoadingManager();
    manager.setURLModifier(() => 'data:image/png;base64,');
    return new FBXLoader(manager).parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), '');
  }
  const { OBJLoader } = await import('three/addons/loaders/OBJLoader.js');
  // OBJLoader turns any object that also has line elements into lines and drops its faces, so strip them.
  const text = fs.readFileSync(full, 'utf8').replace(/^l .*$/gm, '');
  return new OBJLoader().parse(text);
}

/**
 * A glTF model as Sketchfab hands it out: scene.gltf beside scene.bin. Only the geometry is wanted, so the
 * images are dropped and the one buffer goes inline, as a GLB, for the loader to parse without fetching.
 * Each mesh is renamed to its path through the scene, since the objects' own names are on their parents.
 */
async function loadGltf(full) {
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
  const json = JSON.parse(fs.readFileSync(full, 'utf8'));
  if (json.buffers.length !== 1) throw new Error(`${full}: expected one buffer, found ${json.buffers.length}`);
  const bin = fs.readFileSync(path.join(path.dirname(full), decodeURIComponent(json.buffers[0].uri)));
  delete json.buffers[0].uri;
  for (const key of ['images', 'textures', 'samplers', 'extensionsRequired']) delete json[key];
  const dropTextures = (o) => {
    for (const [k, v] of Object.entries(o)) {
      if (/Texture$/.test(k)) delete o[k];
      else if (v && typeof v === 'object') dropTextures(v);
    }
  };
  (json.materials ?? []).forEach(dropTextures);
  const pad = (bytes, fill) => Buffer.concat([bytes, Buffer.alloc((4 - (bytes.length % 4)) % 4, fill)]);
  const text = pad(Buffer.from(JSON.stringify(json)), 0x20);
  const data = pad(bin, 0);
  const chunk = (bytes, type) => {
    const head = Buffer.alloc(8);
    head.writeUInt32LE(bytes.length, 0);
    head.writeUInt32LE(type, 4);
    return Buffer.concat([head, bytes]);
  };
  const body = Buffer.concat([chunk(text, 0x4e4f534a), chunk(data, 0x004e4942)]);
  const head = Buffer.alloc(12);
  head.writeUInt32LE(0x46546c67, 0);
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(12 + body.length, 8);
  const glb = Buffer.concat([head, body]);
  const gltf = await new GLTFLoader().parseAsync(glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength), '');
  const model = gltf.scene;
  model.traverse((o) => {
    if (!o.isMesh) return;
    const names = [];
    for (let p = o; p && p !== model; p = p.parent) if (p.name) names.unshift(p.name);
    o.name = names.join('/');
  });
  return model;
}

/**
 * Every visible triangle, in world space, sorted into buckets by part and finish. Objects are matched by their
 * path through the scene, so a pattern can pick out a group. A wheel is whatever matches `wheel`: four separate
 * wheels, an axle's pair in one mesh, or all four together. Its triangles go to the four corners by where they
 * are, and calipers (or whatever matches `hub`) steer with their wheel but don't spin.
 */
function collect(model, car) {
  if (car.yaw) model.rotation.y = car.yaw;
  model.updateMatrixWorld(true);
  const keep = (mesh) => mesh.isMesh && !car.drop?.test(mesh.name);
  const wheelBox = new THREE.Box3();
  model.traverse((mesh) => keep(mesh) && car.wheel.test(mesh.name) && wheelBox.expandByObject(mesh));
  if (wheelBox.isEmpty()) throw new Error(`${car.id}: nothing matches its wheel pattern`);
  const middle = wheelBox.getCenter(new THREE.Vector3());
  const cornerOf = (c) => (c.z > middle.z ? 'F' : 'B') + (c.x > middle.x ? 'L' : 'R');

  const buckets = new Map();
  const add = (part, kind, a, b, c) => {
    const key = part + '|' + kind;
    if (!buckets.has(key)) buckets.set(key, { part, kind, positions: [] });
    buckets.get(key).positions.push(...a, ...b, ...c);
  };
  model.traverse((mesh) => {
    if (!keep(mesh)) return;
    const geometry = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry;
    const pos = geometry.attributes.position;
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const groups = geometry.groups.length ? geometry.groups : [{ start: 0, count: pos.count, materialIndex: 0 }];
    const removed = car.remove ? piecesInside(mesh, pos, car.remove) : null;
    const isWheel = car.wheel.test(mesh.name);
    const isHub = car.hub?.test(mesh.name);
    const isCabin = car.cabin?.test(mesh.name);
    const isSteer = car.steer?.test(mesh.name);
    // A mirrored object (scaled by a negative amount) would come out inside out once its matrix is baked in, so
    // its triangles are turned back round.
    const mirrored = mesh.matrixWorld.determinant() < 0;
    const v = new THREE.Vector3();
    // Lettering pressed into a panel can't be cut out without a hole, so it's pressed flat instead: corners in a
    // flatten box are moved onto the plane given by an axis and a value.
    const corner = (i) => {
      const p = v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld).toArray();
      for (const [min, max, axis, value] of car.flatten ?? []) {
        if (p.every((x, k) => x >= min[k] && x <= max[k])) p[axis] = value;
      }
      return p;
    };
    for (const group of groups) {
      const material = materials[group.materialIndex ?? 0]?.name ?? '';
      const named = kindOf(material, car);
      for (let i = group.start; i < group.start + group.count; i += 3) {
        if (removed?.has(i / 3)) continue;
        const a = corner(i);
        const [b, c] = mirrored ? [corner(i + 2), corner(i + 1)] : [corner(i + 1), corner(i + 2)];
        const centre = { x: (a[0] + b[0] + c[0]) / 3, y: (a[1] + b[1] + c[1]) / 3, z: (a[2] + b[2] + c[2]) / 3 };
        // How level the triangle lies: 1 for a floor or a roof, 0 for a wall.
        const n = new THREE.Vector3(...b).sub(new THREE.Vector3(...a)).cross(new THREE.Vector3(...c).sub(new THREE.Vector3(...a)));
        centre.level = n.lengthSq() ? Math.abs(n.normalize().y) : 0;
        if (car.skip?.(material, centre, mesh.name)) continue;
        const kind = car.finish?.(material, centre, mesh.name) ?? named;
        const part = isSteer
          ? 'steer'
          : isCabin || car.cabinMaterials?.test(material)
            ? 'interior'
            : isWheel || isHub
              ? (isHub || kind === 'caliper' ? 'hub:' : 'wheel:') + cornerOf(centre)
              : 'body';
        add(part, kind, a, b, c);
      }
    }
  });
  return [...buckets.values()];
}

/**
 * The triangles of a mesh to take off, such as badges and lettering: each separate piece of it (triangles joined
 * by shared corners) that lies wholly inside one of the car's `remove` boxes, given as [min, max] in model space,
 * with a pattern after them when a box is only for the objects it matches.
 */
function piecesInside(mesh, pos, boxes) {
  boxes = boxes.filter(([, , only]) => !only || only.test(mesh.name));
  if (!boxes.length) return null;
  const v = new THREE.Vector3();
  const points = [];
  for (let i = 0; i < pos.count; i++) points.push(v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld).clone());
  const count = pos.count / 3;
  const parent = Array.from({ length: count }, (_, i) => i);
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const seen = new Map();
  points.forEach((p, i) => {
    const key = `${p.x.toFixed(4)},${p.y.toFixed(4)},${p.z.toFixed(4)}`;
    const tri = Math.floor(i / 3);
    if (seen.has(key)) parent[find(tri)] = find(seen.get(key));
    else seen.set(key, tri);
  });
  const pieces = new Map();
  for (let tri = 0; tri < count; tri++) {
    const root = find(tri);
    if (!pieces.has(root)) pieces.set(root, { tris: [], box: new THREE.Box3() });
    const piece = pieces.get(root);
    piece.tris.push(tri);
    for (let k = 0; k < 3; k++) piece.box.expandByPoint(points[tri * 3 + k]);
  }
  const inside = boxes.map(([min, max]) => new THREE.Box3(new THREE.Vector3(...min), new THREE.Vector3(...max)));
  const out = new Set();
  for (const piece of pieces.values()) if (inside.some((box) => box.containsBox(piece.box))) piece.tris.forEach((tri) => out.add(tri));
  return out;
}

/** Welds, simplifies to about `ratio` of the triangles, then rebuilds normals with sharp creases kept. */
function simplify(positions, ratio) {
  let geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry = mergeVertices(geometry, 1e-5);
  const index = new Uint32Array(geometry.index.array);
  const vertices = new Float32Array(geometry.attributes.position.array);
  const target = Math.max(3, Math.floor((index.length * ratio) / 3) * 3);
  let [kept] = ratio < 1 ? MeshoptSimplifier.simplify(index, vertices, 3, target, 0.01, ['LockBorder']) : [index];
  // Some finishes are a mess of tiny separate pieces that won't simplify; go rougher there.
  if (ratio < 1 && kept.length > target * 1.6) [kept] = MeshoptSimplifier.simplify(index, vertices, 3, target, 0.03, ['Prune']);
  geometry.setIndex(new THREE.BufferAttribute(kept, 1));
  const flat = toCreasedNormals(geometry.toNonIndexed(), Math.PI / 5);
  return mergeVertices(flat, 1e-5);
}

function pack(car, parts, info) {
  // Binary: per geometry, quantised positions, normals as bytes, and 16 or 32 bit indices.
  const chunks = [];
  let offset = 0;
  const push = (array) => {
    const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
    const start = offset;
    chunks.push(bytes);
    offset += bytes.length;
    const pad = (4 - (offset % 4)) % 4;
    if (pad) {
      chunks.push(new Uint8Array(pad));
      offset += pad;
    }
    return start;
  };
  const meshes = parts.map(({ name, groups, geometry, origin }) => {
    const pos = geometry.attributes.position;
    const nrm = geometry.attributes.normal;
    geometry.computeBoundingBox();
    const { min, max } = geometry.boundingBox;
    const size = max.clone().sub(min);
    const q = new Uint16Array(pos.count * 3);
    const n = new Int8Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      for (let a = 0; a < 3; a++) {
        const lo = min.getComponent(a);
        const span = size.getComponent(a) || 1;
        q[i * 3 + a] = Math.round(((pos.array[i * 3 + a] - lo) / span) * 65535);
        n[i * 3 + a] = Math.round(nrm.array[i * 3 + a] * 127);
      }
    }
    const index = geometry.index.array;
    const wide = pos.count > 65535;
    return {
      name,
      origin,
      min: min.toArray(),
      size: size.toArray(),
      vertices: pos.count,
      positions: push(q),
      normals: push(n),
      indices: push(wide ? new Uint32Array(index) : new Uint16Array(index)),
      indexCount: index.length,
      wide,
      groups,
    };
  });
  const json = new TextEncoder().encode(JSON.stringify({ ...info, meshes }));
  const head = new Uint8Array(4);
  new DataView(head.buffer).setUint32(0, json.length, true);
  const body = Buffer.concat([head, json, new Uint8Array((4 - (json.length % 4)) % 4), ...chunks]);
  return Buffer.concat([Buffer.from('DRFT'), Buffer.from([2, 0, 0, 0]), zlib.deflateSync(body, { level: 9 })]);
}

/** The direction a set of points spreads least along, a tyre's axle: the covariance's axis of least variance. */
function leastSpread(points) {
  const n = points.length / 3;
  const mean = [0, 0, 0];
  for (let i = 0; i < points.length; i++) mean[i % 3] += points[i] / n;
  const c = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let i = 0; i < n; i++) {
    for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) c[a][b] += ((points[i * 3 + a] - mean[a]) * (points[i * 3 + b] - mean[b])) / n;
  }
  // Jacobi rotations until the covariance is diagonal; the columns of `v` are then its axes.
  const v = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let sweep = 0; sweep < 30; sweep++) {
    for (const [a, b] of [[0, 1], [0, 2], [1, 2]]) {
      if (Math.abs(c[a][b]) < 1e-14) continue;
      const theta = 0.5 * Math.atan2(2 * c[a][b], c[b][b] - c[a][a]);
      const [cs, sn] = [Math.cos(theta), Math.sin(theta)];
      for (let k = 0; k < 3; k++) [c[k][a], c[k][b]] = [cs * c[k][a] - sn * c[k][b], sn * c[k][a] + cs * c[k][b]];
      for (let k = 0; k < 3; k++) [c[a][k], c[b][k]] = [cs * c[a][k] - sn * c[b][k], sn * c[a][k] + cs * c[b][k]];
      for (let k = 0; k < 3; k++) [v[k][a], v[k][b]] = [cs * v[k][a] - sn * v[k][b], sn * v[k][a] + cs * v[k][b]];
    }
  }
  let least = 0;
  for (let k = 1; k < 3; k++) if (c[k][k] < c[least][least]) least = k;
  const axis = new THREE.Vector3(v[0][least], v[1][least], v[2][least]);
  return axis.x < 0 ? axis.negate() : axis;
}

/**
 * Some models come with their front wheels turned, as if parked on full lock, and some with their wheels leaning
 * in. Each wheel is turned back about its upright and stood up until its axle runs straight across the car,
 * calipers with it; the lean is kept as a number, for the game to put back. Returns each corner's lean, with the
 * top of the wheel in.
 */
function straighten(buckets) {
  const camber = {};
  for (const corner of ['FL', 'FR', 'BL', 'BR']) {
    const mine = buckets.filter((b) => b.part === 'wheel:' + corner || b.part === 'hub:' + corner);
    const tyre = mine.filter((b) => b.kind === 'tyre' && b.part.startsWith('wheel'));
    if (!tyre.length) continue;
    const points = tyre.flatMap((b) => Array.from(b.positions));
    const box = new THREE.Box3().setFromArray(points);
    const centre = box.getCenter(new THREE.Vector3());
    const axle = leastSpread(points);
    const yaw = Math.atan2(axle.z, axle.x);
    const lean = Math.atan2(axle.y, Math.hypot(axle.x, axle.z));
    if (Math.abs(yaw) < 0.005 && Math.abs(lean) < 0.005) continue;
    // The axle points up on the outside when the top of the wheel leans in.
    camber[corner] = Math.abs(lean) < 0.005 ? 0 : lean * (corner[1] === 'L' ? 1 : -1);
    const turn = new THREE.Matrix4()
      .makeTranslation(centre)
      .multiply(new THREE.Matrix4().makeRotationZ(-lean))
      .multiply(new THREE.Matrix4().makeRotationY(yaw))
      .multiply(new THREE.Matrix4().makeTranslation(centre.clone().negate()));
    const v = new THREE.Vector3();
    for (const b of mine) {
      for (let i = 0; i < b.positions.length; i += 3) {
        v.fromArray(b.positions, i).applyMatrix4(turn);
        b.positions[i] = v.x;
        b.positions[i + 1] = v.y;
        b.positions[i + 2] = v.z;
      }
    }
    console.log(`  ${corner} wheel turned back ${((yaw * 180) / Math.PI).toFixed(1)}°, stood up ${((lean * 180) / Math.PI).toFixed(1)}°`);
  }
  // The same lean on both wheels of an axle: what's left over from a turned wheel isn't camber, and cancels out.
  for (const [a, b] of [['FL', 'FR'], ['BL', 'BR']]) camber[a] = camber[b] = ((camber[a] ?? 0) + (camber[b] ?? 0)) / 2;
  return camber;
}

/** Loads a car and puts every bucket into the car's own space: metres, on the ground, centred between the axles. */
async function prepare(car) {
  const model = await loadModel(car.file);
  const buckets = collect(model, car);
  const camber = straighten(buckets);
  const boxOf = (list) => {
    const box = new THREE.Box3();
    for (const b of list) for (let i = 0; i < b.positions.length; i += 3) box.expandByPoint(new THREE.Vector3(b.positions[i], b.positions[i + 1], b.positions[i + 2]));
    return box;
  };

  // Each wheel by its tyre, or by all of it if nothing in it is tyre: front pair then rear pair, +x side first.
  const wheels = ['FL', 'FR', 'BL', 'BR'].map((corner) => {
    const mine = buckets.filter((b) => b.part === 'wheel:' + corner);
    const tyre = mine.filter((b) => b.kind === 'tyre');
    if (!mine.length) throw new Error(`${car.id}: no wheel at ${corner}`);
    const box = boxOf(tyre.length ? tyre : mine);
    return { uuid: corner, centre: box.getCenter(new THREE.Vector3()), radius: (box.max.y - box.min.y) / 2 };
  });
  const all = boxOf(buckets);
  const front = (wheels[0].centre.z + wheels[1].centre.z) / 2;
  const rear = (wheels[2].centre.z + wheels[3].centre.z) / 2;
  const scale = car.length ? car.length / (all.max.z - all.min.z) : car.wheelbase ? car.wheelbase / (front - rear) : 1;
  const origin = new THREE.Vector3((all.min.x + all.max.x) / 2, all.min.y, (front + rear) / 2);
  const toCar = (x, y, z) => [(x - origin.x) * scale, (y - origin.y) * scale, (z - origin.z) * scale];
  for (const b of buckets) {
    const p = new Float32Array(b.positions.length);
    for (let i = 0; i < p.length; i += 3) p.set(toCar(b.positions[i], b.positions[i + 1], b.positions[i + 2]), i);
    b.positions = p;
  }
  const wheelInfo = wheels.map((w) => ({ uuid: w.uuid, centre: toCar(w.centre.x, w.centre.y, w.centre.z), radius: w.radius * scale, camber: camber[w.uuid] ?? 0 }));
  // A model with wheels too big for the real car gets them at the real size, each still on the road, and the body
  // comes down by as much as their hubs do, so it keeps its gap over them.
  if (car.tyreRadius) {
    let lowered = 0;
    for (const w of wheelInfo) {
      const [k, down] = [car.tyreRadius / w.radius, w.radius - car.tyreRadius];
      for (const b of buckets.filter((b) => b.part === 'wheel:' + w.uuid || b.part === 'hub:' + w.uuid)) {
        for (let i = 0; i < b.positions.length; i += 3) {
          for (let a = 0; a < 3; a++) b.positions[i + a] = w.centre[a] + (b.positions[i + a] - w.centre[a]) * k;
          b.positions[i + 1] -= down;
        }
      }
      w.centre[1] -= down;
      w.radius = car.tyreRadius;
      lowered += down / wheelInfo.length;
    }
    for (const b of buckets) {
      if (b.part.startsWith('wheel:') || b.part.startsWith('hub:')) continue;
      for (let i = 1; i < b.positions.length; i += 3) b.positions[i] -= lowered;
    }
  }
  return { buckets, wheelInfo };
}

/** Middle of the steering wheel: its points' centroid, which the rim and spokes keep on the hub. */
function steeringCentre(buckets) {
  const sum = [0, 0, 0];
  let count = 0;
  for (const b of buckets) {
    if (b.part !== 'steer') continue;
    for (let i = 0; i < b.positions.length; i += 3) {
      sum[0] += b.positions[i];
      sum[1] += b.positions[i + 1];
      sum[2] += b.positions[i + 2];
      count++;
    }
  }
  return count ? sum.map((s) => s / count) : null;
}

async function packCar(car) {
  const { buckets, wheelInfo } = await prepare(car);

  const parts = [];
  const build = (name, filter, triangles, centre) => {
    const mine = buckets.filter(filter);
    const total = mine.reduce((sum, b) => sum + b.positions.length / 9, 0);
    if (!total) return;
    const ratio = Math.min(1, triangles / total);
    const pieces = mine.map((b) => {
      const p = new Float32Array(b.positions.length);
      for (let i = 0; i < p.length; i += 3) {
        p[i] = b.positions[i] - centre[0];
        p[i + 1] = b.positions[i + 1] - centre[1];
        p[i + 2] = b.positions[i + 2] - centre[2];
      }
      return { kind: b.kind, geometry: simplify(p, ratio) };
    });
    // One geometry per part, one group per finish.
    const positions = [];
    const normals = [];
    const indices = [];
    const groups = [];
    for (const { kind, geometry } of pieces.sort((a, b) => a.kind.localeCompare(b.kind))) {
      const base = positions.length / 3;
      for (const v of geometry.attributes.position.array) positions.push(v);
      for (const v of geometry.attributes.normal.array) normals.push(v);
      groups.push({ kind, start: indices.length, count: geometry.index.count });
      for (const i of geometry.index.array) indices.push(i + base);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geometry.setIndex(indices);
    parts.push({ name, groups, geometry, origin: centre, before: total, after: indices.length / 3 });
  };
  build('body', (b) => b.part === 'body', BUDGET.body, [0, 0, 0]);
  build('interior', (b) => b.part === 'interior', BUDGET.interior, [0, 0, 0]);
  const steer = steeringCentre(buckets);
  if (steer) build('steer', (b) => b.part === 'steer', BUDGET.steer, steer);
  wheelInfo.forEach((w, i) => {
    build('wheel' + i, (b) => b.part === 'wheel:' + w.uuid, BUDGET.wheel, w.centre);
    build('hub' + i, (b) => b.part === 'hub:' + w.uuid, BUDGET.hub, w.centre);
  });

  const box = new THREE.Box3();
  for (const p of parts) {
    p.geometry.computeBoundingBox();
    box.union(p.geometry.boundingBox.clone().translate(new THREE.Vector3(...p.origin)));
  }
  const size = box.getSize(new THREE.Vector3());
  const info = {
    id: car.id,
    length: +size.z.toFixed(3),
    width: +size.x.toFixed(3),
    height: +size.y.toFixed(3),
    front: +box.max.z.toFixed(3),
    rear: +box.min.z.toFixed(3),
    wheels: wheelInfo.map((w) => ({
      x: +w.centre[0].toFixed(4),
      y: +w.centre[1].toFixed(4),
      z: +w.centre[2].toFixed(4),
      radius: +w.radius.toFixed(4),
      ...(w.camber ? { camber: +w.camber.toFixed(4) } : {}),
    })),
    ...(car.rightHand ? { rightHand: true } : {}),
  };
  const file = pack(car, parts, info);
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, car.id + '.car'), file);
  // The source's own licence notice, and what was changed, beside the packed car.
  const notice = fs.readFileSync(path.join(ROOT, path.dirname(car.file), 'license.txt'), 'utf8').trim();
  fs.writeFileSync(
    path.join(OUT, car.id + '.txt'),
    `${notice}\n\nChanges made for drifting01, by tools/pack-cars.mjs from ${car.file}: only the geometry is kept, simplified ` +
      `where it's very dense, sized to the real car and set on the ground; textures are left out and each material becomes ` +
      `one of the game's own finishes, with the lamps' faces drawn by the game itself; wheels, steering wheel and cabin are ` +
      `split out so they can move, and the wheels are ` +
      `stood straight${car.tyreRadius ? ' and brought down to the real car\'s tyre size' : ''}; badges, lettering and parts ` +
      `hidden inside the body are taken off.\n`,
  );
  const triangles = parts.reduce((sum, p) => sum + p.after, 0);
  console.log(
    `${car.id}: ${parts.map((p) => `${p.name} ${Math.round(p.before)}→${p.after}`).join(', ')}\n` +
      `  ${triangles} triangles, ${(file.length / 1024).toFixed(0)} KB, ${info.length} × ${info.width} × ${info.height} m, ` +
      `wheelbase ${(info.wheels[0].z - info.wheels[2].z).toFixed(3)} m, track ${(info.wheels[0].x - info.wheels[1].x).toFixed(3)} m, tyre radius ${info.wheels[0].radius} m`,
  );
}

/** Prints a model's objects with their materials, triangle counts and middles, in its own units and axes. */
async function listCar(car) {
  const model = await loadModel(car.file);
  if (car.yaw) model.rotation.y = car.yaw;
  model.updateMatrixWorld(true);
  const all = new THREE.Box3().setFromObject(model);
  console.log(`${car.id}: ${all.min.toArray().map((v) => v.toFixed(2))} to ${all.max.toArray().map((v) => v.toFixed(2))}`);
  model.traverse((mesh) => {
    if (!mesh.isMesh) return;
    const box = new THREE.Box3().setFromObject(mesh);
    const c = box.getCenter(new THREE.Vector3()).toArray().map((v) => v.toFixed(2));
    const s = box.getSize(new THREE.Vector3()).toArray().map((v) => v.toFixed(2));
    const materials = (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).map((m) => `${m.name}→${kindOf(m.name, car)}`);
    const triangles = (mesh.geometry.index ?? mesh.geometry.attributes.position).count / 3;
    console.log(`  ${mesh.name.replace(/^Sketchfab_model\/([^/]*\/)*?(RootNode|GLTF_SceneRootNode)\//, '')}  [${triangles}]  at ${c} size ${s}  ${materials.join(', ')}`);
  });
}

export { CARS, loadModel, kindOf };

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const list = process.argv[2] === '--list';
  const only = process.argv[list ? 3 : 2];
  for (const car of CARS) if (!only || car.id === only) await (list ? listCar(car) : packCar(car));
}
