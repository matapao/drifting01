// How each car's wheels fit its arches, measured from its own model, so that nothing the game does to it puts a
// tyre through the bodywork: how far the drift look lowers it and pushes its wheels out, how far the body may
// roll and pitch, and how far the front wheels may turn before they touch the paint.
//
// A wheel here is its outline turned about the axle, measured from the very wheel that's drawn, and the bodywork
// is the visible skin near each arch: the paint, bumpers and trim out where the wheel is, not liners and
// suspension tucked in behind it.

/** A wheel's outline: its largest radius in bins along the axle, outer face towards +x, from its hub. */
export interface WheelProfile {
  from: number;
  step: number;
  radii: Float32Array;
}

/** One wheel as the fit sees it, in car space: its hub, its radius and tread faces across the car, and outline. */
export interface WheelSize {
  x: number;
  y: number;
  z: number;
  radius: number;
  /** Distance from the car's middle of the tread's inner and outer faces. */
  inner: number;
  outer: number;
  profile: WheelProfile;
}

export interface CarFit {
  /** How far the body sits below where it was modelled. */
  drop: number;
  /** How far each wheel is moved out from where it was modelled, front pair and rear pair. */
  spacer: [front: number, rear: number];
  /** Most the body may lean, in radians, and how far a kerb may shake it, in metres. */
  roll: number;
  pitch: number;
  shake: number;
  /** Most the front wheels may turn to the left (positive) and to the right, in radians. */
  steer: [left: number, right: number];
}

/** What a look asks of the car: lower, wider, and wheels leaning in at the top. */
export interface FitWish {
  drop: number;
  spacer: [front: number, rear: number];
  /** Camber of each axle, radians, with the top of the wheel leaning in. */
  camber: [front: number, rear: number];
  roll: number;
  pitch: number;
  steer: number;
}

/** Clearance kept between a tyre and the paint, and the angle steps the steering is tried at. */
const MARGIN = 0.004;
const STEER_STEP = Math.PI / 180;

/** A wheel's outline from its points, in wheel space (centred on the hub), its outer face on the `side` of x. */
export function profileOf(positions: ArrayLike<number>, side: number): WheelProfile {
  const step = 0.005;
  let [lo, hi] = [Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    lo = Math.min(lo, positions[i] * side);
    hi = Math.max(hi, positions[i] * side);
  }
  const radii = new Float32Array(Math.max(1, Math.ceil((hi - lo) / step)));
  for (let i = 0; i < positions.length; i += 3) {
    const bin = Math.min(radii.length - 1, Math.floor((positions[i] * side - lo) / step));
    radii[bin] = Math.max(radii[bin], Math.hypot(positions[i + 1], positions[i + 2]));
  }
  return { from: lo, step, radii };
}

/**
 * Smallest gap between a wheel and the skin points near it: positive when clear, negative where they cross. The
 * points are in car space; the wheel stays on the road while the body comes down by `drop` (and `lean` more on
 * this side), and it's turned and cambered about its hub.
 */
function gapOf(points: Float32Array, wheel: WheelSize, spacer: number, drop: number, steer: number, camber: number, lean = 0): number {
  const side = Math.sign(wheel.x) || 1;
  const hubX = Math.abs(wheel.x) + spacer;
  const { from, step, radii } = wheel.profile;
  // Turning the left wheel's nose out is the same as turning the right wheel's nose in.
  const turn = steer * side;
  const [cs, sn] = [Math.cos(turn), Math.sin(turn)];
  const [cc, sc] = [Math.cos(camber), Math.sin(camber)];
  let gap = Infinity;
  for (let i = 0; i < points.length; i += 3) {
    const x = points[i] * side - hubX;
    const y = points[i + 1] - drop - lean - wheel.y;
    const z = points[i + 2] - wheel.z;
    // Into the wheel's frame: undo the steering about the upright, then the camber about the hub.
    const sx = x * cs - z * sn;
    const sz = x * sn + z * cs;
    const across = sx * cc + y * sc;
    const up = y * cc - sx * sc;
    const bin = Math.floor((across - from) / step);
    if (bin < 0 || bin >= radii.length) continue;
    gap = Math.min(gap, Math.hypot(up, sz) - radii[bin]);
  }
  return gap;
}

/** The skin points that could meet a wheel: near its arch, and out where the fender is rather than tucked inboard. */
function nearArch(skin: ArrayLike<number>, wheel: WheelSize, reach: number): Float32Array {
  const side = Math.sign(wheel.x) || 1;
  const out: number[] = [];
  for (let i = 0; i < skin.length; i += 3) {
    const x = skin[i] * side;
    if (x < wheel.outer - 0.06) continue;
    const d = Math.hypot(skin[i + 1] - wheel.y, skin[i + 2] - wheel.z);
    if (d > wheel.radius + reach || d < wheel.radius * 0.55) continue;
    out.push(skin[i], skin[i + 1], skin[i + 2]);
  }
  return new Float32Array(out);
}

/** Outermost reach of the fender over a wheel: where a flush wheel's outer face goes. */
function fenderOf(skin: ArrayLike<number>, wheel: WheelSize): number {
  const side = Math.sign(wheel.x) || 1;
  let fender = 0;
  for (let i = 0; i < skin.length; i += 3) {
    const up = skin[i + 1] - wheel.y;
    if (up > wheel.radius * 0.55 && up < wheel.radius + 0.2 && Math.abs(skin[i + 2] - wheel.z) < wheel.radius * 0.8) {
      fender = Math.max(fender, skin[i] * side);
    }
  }
  return fender;
}

/** How far a tyre tucked under its arch as modelled may turn in under the fender's lip, where it stays hidden. */
const TUCK = 0.008;

/**
 * Fits a look to a car: the drop, spacers, roll, pitch and steering it asks for, cut back wherever they would put
 * a wheel into the bodywork. Steering comes first: the car is lowered only as far as costs it little lock, and
 * the body leans only as far as costs it little more.
 */
export function fitCar(skin: ArrayLike<number>, wheels: WheelSize[], wish: FitWish): CarFit {
  const near = wheels.map((w) => nearArch(skin, w, 0.4));
  const camber = (i: number) => wish.camber[i < 2 ? 0 : 1];
  // A wheel may go out as far as the fender over it, and no further than asked.
  const spacer = [0, 1].map((axle) => {
    const pair = wheels.slice(axle * 2, axle * 2 + 2);
    const room = Math.min(...pair.map((w) => fenderOf(skin, w) - w.outer - 0.004));
    return Math.max(0, Math.min(wish.spacer[axle], room));
  }) as [number, number];
  const spacerOf = (i: number) => spacer[i < 2 ? 0 : 1];
  const gap = (i: number, drop: number, steer = 0, lean = 0) => gapOf(near[i], wheels[i], spacerOf(i), drop, steer, camber(i), lean);
  const rest = wheels.map((_, i) => gap(i, 0));
  // Never deeper than as modelled; a tucked front tyre may turn a little further in under its lip.
  const floor = rest.map((g) => Math.min(g, MARGIN));
  const allow = floor.map((f, i) => (i < 2 && rest[i] < MARGIN ? f - TUCK : f));

  // The furthest the fronts turn one way, by halves down to half a degree.
  const turn = (sign: number, drop: number, lean: number) => {
    const clear = (angle: number) => [0, 1].every((i) => gap(i, drop, sign * angle, lean) >= allow[i]);
    if (clear(wish.steer)) return wish.steer;
    let [lo, hi] = [0, wish.steer];
    while (hi - lo > STEER_STEP / 2) {
      const mid = (lo + hi) / 2;
      if (clear(mid)) lo = mid;
      else hi = mid;
    }
    return lo;
  };
  const lock = (drop: number, lean: number) => Math.min(turn(1, drop, lean), turn(-1, drop, lean));
  const full = lock(0, 0);

  // As low as asked, while every wheel keeps some room over it and the fronts keep most of their lock.
  let drop = 0;
  for (let d = 0.005; d <= wish.drop + 1e-9; d += 0.005) {
    const roomy = wheels.every((_, i) => gap(i, d) >= floor[i] + 0.015);
    if (!roomy || lock(d, 0) < full * 0.85) break;
    drop = d;
  }
  // How far the body may come down onto the wheels when it leans: the rears keep clear, the fronts keep their lock.
  const room = Math.max(0, Math.min(...wheels.map((_, i) => gap(i, drop) - floor[i])));
  const steer = lock(drop, 0);
  let lean = 0;
  for (let l = 0.002; l <= room + 1e-9; l += 0.002) {
    const rearsClear = [2, 3].every((i) => gap(i, drop, 0, l) >= floor[i]);
    if (!rearsClear || lock(drop, l) < steer * 0.9) break;
    lean = l;
  }
  const shake = Math.min(0.012, lean * 0.3);
  const spare = lean - shake;
  const across = Math.max(...wheels.map((w) => Math.abs(w.x)));
  const along = Math.max(...wheels.map((w) => Math.abs(w.z)));
  const roll = Math.min(wish.roll, (spare * 0.65) / across);
  const pitch = Math.min(wish.pitch, (spare * 0.35) / along);
  return { drop, spacer, roll, pitch, shake, steer: [turn(1, drop, lean), turn(-1, drop, lean)] };
}
