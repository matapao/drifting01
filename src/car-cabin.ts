// Cabins made in code, MIT like the rest of the game. A car whose model comes without one gets a dashboard with
// its instruments, a centre stack and console, door cards, pedals, seats and a steering wheel, all fitted to its
// glasshouse; the drift look strips it out for bucket seats with harnesses, a hydraulic handbrake and a deep-dish
// wheel. The roll cage goes into every car in the drift look, its own cabin or not.

import type { PackedMesh } from './car-pack';
import { add, cross, type Flat, type P, Part, scale, sub, unit } from './car-parts';

/** The windows' extent: how wide, the lowest and highest glass, and where the screens meet the body and the roof. */
export interface Glasshouse {
  halfWidth: number;
  /** Half the width at the top of the side windows, under the roof. */
  roofHalfWidth: number;
  sill: number;
  roof: number;
  /** Along the car: the foot of the windscreen, its top, and the top and the foot of the rear window. */
  screen: number;
  screenTop: number;
  backTop: number;
  back: number;
}

/**
 * Measures the glasshouse from the body's glass, leaving out any lamp lenses lower down. The window line is
 * the foot of the side windows: on some cars the windscreen runs on down into the scuttle, well below it.
 */
export function glasshouseOf(glass: ArrayLike<number>): Glasshouse {
  let roof = -Infinity;
  for (let i = 1; i < glass.length; i += 3) roof = Math.max(roof, glass[i]);
  const g: Glasshouse = { halfWidth: 0, roofHalfWidth: 0, sill: Infinity, roof, screen: -Infinity, screenTop: -Infinity, backTop: Infinity, back: Infinity };
  for (let i = 0; i < glass.length; i += 3) {
    const [x, y, z] = [glass[i], glass[i + 1], glass[i + 2]];
    if (y < roof - 0.5) continue;
    g.halfWidth = Math.max(g.halfWidth, Math.abs(x));
    g.screen = Math.max(g.screen, z);
    g.back = Math.min(g.back, z);
    if (y > roof - 0.07) {
      g.screenTop = Math.max(g.screenTop, z);
      g.backTop = Math.min(g.backTop, z);
    }
    if (y > roof - 0.15) g.roofHalfWidth = Math.max(g.roofHalfWidth, Math.abs(x));
  }
  let lowest = Infinity;
  for (let i = 0; i < glass.length; i += 3) {
    const [x, y] = [glass[i], glass[i + 1]];
    if (y < roof - 0.5) continue;
    lowest = Math.min(lowest, y);
    if (Math.abs(x) > g.halfWidth * 0.85) g.sill = Math.min(g.sill, y);
  }
  if (g.sill === Infinity) g.sill = lowest;
  return g;
}

/** A dial to turn a needle on: its middle, which way its face looks, which way is up on it, and what it reads. */
export interface Gauge {
  centre: P;
  face: P;
  up: P;
  radius: number;
  reads: 'rpm' | 'speed';
}

export interface Cabin {
  interior: PackedMesh;
  steer: PackedMesh;
  gauges: Gauge[];
}

/** Along the car from the windscreen's foot: the front of the seat cushions, and the cage's main hoop. */
const SEAT_FRONT = -0.78;
export const CAGE_HOOP = -1.66;

/** The steering wheel turns about this axis, pointing back at the driver. */
export const STEER_AXIS: P = [0, Math.sin(0.35), -Math.cos(0.35)];

/**
 * A steering wheel about its hub: a thick rim on three spokes and a padded middle; the drift one is a smaller
 * suede wheel dished out towards the driver on its spokes.
 */
export function steeringWheel(drift = false): Part {
  const wheel = new Part();
  const axis = STEER_AXIS;
  const u: P = [1, 0, 0];
  const v = cross(u, axis);
  const [radius, tube, dish] = drift ? [0.175, 0.018, 0.07] : [0.19, 0.016, 0.015];
  const around = 32;
  const centre = scale(axis, dish);
  const ring = (t: number): P => add(centre, add(scale(u, radius * Math.cos(t)), scale(v, radius * Math.sin(t))));
  for (let i = 0; i < around; i++) {
    const [t0, t1] = [(i / around) * Math.PI * 2, ((i + 1) / around) * Math.PI * 2];
    for (let j = 0; j < 6; j++) {
      const [f0, f1] = [(j / 6) * Math.PI * 2, ((j + 1) / 6) * Math.PI * 2];
      const at = (t: number, f: number): P => {
        const out = add(scale(u, Math.cos(t)), scale(v, Math.sin(t)));
        return add(ring(t), add(scale(out, tube * Math.cos(f)), scale(axis, tube * Math.sin(f))));
      };
      const q: P[] = [at(t0, f0), at(t1, f0), at(t1, f1), at(t0, f1)];
      wheel.quad('trim', q[0], q[1], q[2], q[3], sub(q[0], ring(t0)));
    }
  }
  // Spokes from the rim back to the hub; a drift wheel's are flat plates, a road car's padded bars.
  for (const t of [0, Math.PI, -Math.PI / 2]) {
    if (drift) wheel.tube('metal', ring(t), scale(ring(t), 0.2), 0.01, 4);
    else wheel.tube('interior', scale(ring(t), 0.25), ring(t), 0.013, 6);
  }
  if (drift) {
    // The top of the rim marked in red, and the boss with its quick release.
    wheel.tube('red', ring(Math.PI / 2 - 0.05), ring(Math.PI / 2 + 0.05), tube + 0.002, 6);
    wheel.tube('metal', scale(axis, -0.03), scale(axis, 0.02), 0.03, 10);
  } else {
    wheel.tube('interior', scale(axis, -0.02), scale(axis, 0.035), 0.065, 12);
  }
  return wheel;
}

/** A [along, height] section, turned to run across the car from `x0` to `x1`, closed at both ends. */
function across(part: Part, kind: Parameters<Part['quad']>[0], section: Flat[], x0: number, x1: number): void {
  const n = section.length;
  const mid: Flat = [section.reduce((s, [z]) => s + z, 0) / n, section.reduce((s, [, y]) => s + y, 0) / n];
  for (let i = 0; i < n; i++) {
    const [a, b] = [section[i], section[(i + 1) % n]];
    const q: P[] = [[x0, a[1], a[0]], [x1, a[1], a[0]], [x1, b[1], b[0]], [x0, b[1], b[0]]];
    const outward: P = [0, (a[1] + b[1]) / 2 - mid[1], (a[0] + b[0]) / 2 - mid[0]];
    part.quad(kind, q[0], q[1], q[2], q[3], outward);
  }
  part.flat(kind, section.map(([z, y]) => [x0, y, z] as P), [-1, 0, 0]);
  part.flat(kind, section.map(([z, y]) => [x1, y, z] as P), [1, 0, 0]);
}

/** A flat strap through points, `width` wide, its face towards `face`. */
function strap(part: Part, points: P[], width: number, face: P): void {
  for (let i = 0; i + 1 < points.length; i++) {
    const along = sub(points[i + 1], points[i]);
    const side = scale(unit(cross(along, face)), width / 2);
    const lift = scale(unit(face), 0.004);
    const [a, b] = [points[i], points[i + 1]];
    part.hexa('red', [sub(a, side), add(a, side), add(b, side), sub(b, side), add(sub(a, side), lift), add(add(a, side), lift), add(add(b, side), lift), add(sub(b, side), lift)]);
  }
}

/**
 * A seat on the floor, its middle across the car at `x` and its cushion's front edge at `front`. A road car's
 * has a cushion, a reclined back and a headrest on posts; a bucket is one deep shell with wings at the sides, a
 * fabric insert and slots for the harness.
 */
function seat(part: Part, x: number, floor: number, front: number, height: number, bucket: boolean): void {
  const [x0, x1] = [x - 0.26, x + 0.26];
  const back = front - 0.5;
  if (bucket) {
    // Shell: a tub for the cushion, raised bolsters, and a tall back with wings round the shoulders and head.
    part.hexa('carbon', [[x0, floor + 0.06, front], [x1, floor + 0.06, front], [x1, floor + 0.06, back], [x0, floor + 0.06, back], [x0, floor + 0.2, front], [x1, floor + 0.2, front], [x1, floor + 0.16, back], [x0, floor + 0.16, back]]);
    for (const s of [-1, 1]) {
      const edge = x + s * 0.26;
      const inner = x + s * 0.17;
      part.hexa('carbon', [[inner, floor + 0.16, front - 0.02], [edge, floor + 0.16, front - 0.02], [edge, floor + 0.16, back], [inner, floor + 0.16, back], [inner, floor + 0.24, front - 0.04], [edge, floor + 0.3, front - 0.04], [edge, floor + 0.26, back], [inner, floor + 0.22, back]]);
      part.hexa('carbon', [[inner, floor + 0.14, back + 0.02], [edge, floor + 0.14, back + 0.02], [edge, floor + 0.14, back - 0.12], [inner, floor + 0.14, back - 0.12], [inner + s * 0.02, height, back - 0.2], [edge, height, back - 0.14], [edge, height, back - 0.28], [inner + s * 0.02, height, back - 0.3]]);
    }
    part.hexa('carbon', [[x0 + 0.08, floor + 0.14, back + 0.02], [x1 - 0.08, floor + 0.14, back + 0.02], [x1 - 0.08, floor + 0.14, back - 0.1], [x0 + 0.08, floor + 0.14, back - 0.1], [x0 + 0.1, height, back - 0.22], [x1 - 0.1, height, back - 0.22], [x1 - 0.1, height, back - 0.31], [x0 + 0.1, height, back - 0.31]]);
    // Fabric insert down the middle, and the harness slots near the top.
    part.hexa('interior', [[x0 + 0.1, floor + 0.2, front - 0.04], [x1 - 0.1, floor + 0.2, front - 0.04], [x1 - 0.1, floor + 0.17, back + 0.03], [x0 + 0.1, floor + 0.17, back + 0.03], [x0 + 0.1, floor + 0.215, front - 0.04], [x1 - 0.1, floor + 0.215, front - 0.04], [x1 - 0.1, floor + 0.185, back + 0.03], [x0 + 0.1, floor + 0.185, back + 0.03]]);
    part.hexa('interior', [[x0 + 0.1, floor + 0.2, back + 0.015], [x1 - 0.1, floor + 0.2, back + 0.015], [x1 - 0.1, floor + 0.2, back + 0.0], [x0 + 0.1, floor + 0.2, back + 0.0], [x0 + 0.11, height - 0.12, back - 0.19], [x1 - 0.11, height - 0.12, back - 0.19], [x1 - 0.11, height - 0.12, back - 0.205], [x0 + 0.11, height - 0.12, back - 0.205]]);
    return;
  }
  part.hexa('interior', [[x0, floor + 0.05, front], [x1, floor + 0.05, front], [x1, floor + 0.05, back], [x0, floor + 0.05, back], [x0, floor + 0.24, front], [x1, floor + 0.24, front], [x1, floor + 0.19, back], [x0, floor + 0.19, back]]);
  part.hexa('interior', [[x0, floor + 0.16, back + 0.06], [x1, floor + 0.16, back + 0.06], [x1, floor + 0.16, back - 0.08], [x0, floor + 0.16, back - 0.08], [x0 + 0.03, height - 0.16, back - 0.18], [x1 - 0.03, height - 0.16, back - 0.18], [x1 - 0.03, height - 0.16, back - 0.29], [x0 + 0.03, height - 0.16, back - 0.29]]);
  for (const s of [-1, 1]) part.tube('metal', [x + s * 0.07, height - 0.17, back - 0.24], [x + s * 0.07, height - 0.1, back - 0.255], 0.007, 6);
  part.hexa('interior', [[x - 0.13, height - 0.11, back - 0.21], [x + 0.13, height - 0.11, back - 0.21], [x + 0.13, height - 0.11, back - 0.3], [x - 0.13, height - 0.11, back - 0.3], [x - 0.12, height, back - 0.235], [x + 0.12, height, back - 0.235], [x + 0.12, height, back - 0.31], [x - 0.12, height, back - 0.31]]);
}

/** A dial's bezel, set into a dashboard face that looks back along `face`, just behind where its face goes. */
function dialAt(part: Part, centre: P, face: P, radius: number): void {
  const f = unit(face);
  part.tube('trim', add(centre, scale(f, -0.016)), add(centre, scale(f, -0.003)), radius + 0.008, 24);
}

/**
 * The cabin for a glasshouse, built for left-hand drive and mirrored for right. Everything is placed from the
 * windscreen's foot backwards and from the window line up or down; a rear bench only goes in when the
 * glasshouse is long enough for one, and never in the drift look, which is stripped behind the front seats.
 */
export function fittedCabin(g: Glasshouse, rightHand: boolean, drift: boolean): Cabin {
  const { halfWidth: w, sill: b, screen: c } = g;
  const floor = b - 0.66;
  const seatX = w * 0.46;
  const top = (y: number) => Math.min(y, g.roof - 0.08);
  const inside = new Part();

  // Dashboard: its top meets the windscreen, a lip overhangs the face, and it rolls under to the firewall.
  const dash: Flat[] = [
    [c + 0.03, b - 0.03],
    [c - 0.2, b - 0.004],
    [c - 0.39, b - 0.018],
    [c - 0.43, b - 0.055],
    [c - 0.42, b - 0.3],
    [c - 0.36, b - 0.4],
    [c - 0.12, b - 0.43],
    [c + 0.06, b - 0.3],
  ];
  across(inside, 'plastic', dash, -w + 0.03, w - 0.03);
  // The instrument binnacle stands out from the face in front of the driver, its hood shading the dials.
  inside.box('trim', [seatX - 0.17, b - 0.16, c - 0.455], [seatX + 0.17, b + 0.004, c - 0.41]);
  across(inside, 'plastic', [[c - 0.4, b - 0.004], [c - 0.41, b + 0.056], [c - 0.5, b + 0.066], [c - 0.54, b + 0.042], [c - 0.53, b + 0.014], [c - 0.48, b + 0.002]], seatX - 0.19, seatX + 0.19);
  for (const s of [-1, 1]) inside.box('plastic', [seatX + s * 0.19 - 0.012, b - 0.15, c - 0.53], [seatX + s * 0.19 + 0.012, b + 0.02, c - 0.41]);
  const face: P = [0, 0.18, -1];
  const gauges: Gauge[] = [
    { centre: [seatX + 0.07, b - 0.07, c - 0.461], face, up: [0, 1, 0.18], radius: 0.055, reads: 'rpm' },
    { centre: [seatX - 0.07, b - 0.07, c - 0.461], face, up: [0, 1, 0.18], radius: 0.055, reads: 'speed' },
  ];
  for (const gauge of gauges) dialAt(inside, gauge.centre, face, gauge.radius);
  // Air vents at each end and in the middle, and the steering column down from under the binnacle.
  for (const x of [-w + 0.12, -0.07, 0.07, w - 0.12]) inside.box('trim', [x - 0.045, b - 0.12, c - 0.432], [x + 0.045, b - 0.07, c - 0.418]);
  inside.tube('plastic', [seatX, b - 0.21, c - 0.42], [seatX, b - 0.16, c - 0.6], 0.036, 10);

  // Centre stack with the radio and heater, the console back between the seats, the gear lever and handbrake.
  inside.box('plastic', [-0.13, b - 0.4, c - 0.45], [0.13, b - 0.09, c - 0.4]);
  inside.box('trim', [-0.09, b - 0.2, c - 0.455], [0.09, b - 0.15, c - 0.448]);
  for (const x of [-0.07, 0, 0.07]) inside.tube('chrome', [x, b - 0.29, c - 0.452], [x, b - 0.29, c - 0.47], 0.012, 10);
  inside.hexa('plastic', [[-0.11, floor, c - 0.4], [0.11, floor, c - 0.4], [0.11, floor, c - 1.18], [-0.11, floor, c - 1.18], [-0.11, b - 0.4, c - 0.4], [0.11, b - 0.4, c - 0.4], [0.1, floor + 0.24, c - 1.18], [-0.1, floor + 0.24, c - 1.18]]);
  inside.hexa('trim', [[-0.05, floor + 0.3, c - 0.66], [0.05, floor + 0.3, c - 0.66], [0.05, floor + 0.3, c - 0.76], [-0.05, floor + 0.3, c - 0.76], [-0.025, floor + 0.36, c - 0.69], [0.025, floor + 0.36, c - 0.69], [0.025, floor + 0.36, c - 0.73], [-0.025, floor + 0.36, c - 0.73]]);
  inside.tube('metal', [0, floor + 0.35, c - 0.71], [0, floor + 0.48, c - 0.74], 0.008, 6);
  inside.tube(drift ? 'red' : 'trim', [0, floor + 0.47, c - 0.738], [0, floor + 0.52, c - 0.75], 0.02, 10);
  if (drift) {
    // A hydraulic handbrake, standing tall beside the gear lever where the driver's hand falls.
    const hx = seatX * 0.42;
    inside.box('metal', [hx - 0.03, floor + 0.28, c - 0.9], [hx + 0.03, floor + 0.36, c - 0.8]);
    inside.tube('metal', [hx, floor + 0.34, c - 0.86], [hx, floor + 0.52, c - 0.8], 0.011, 8);
    inside.tube('red', [hx, floor + 0.5, c - 0.806], [hx, floor + 0.56, c - 0.79], 0.016, 10);
  } else {
    inside.tube('trim', [0, floor + 0.27, c - 1.02], [0, floor + 0.33, c - 0.86], 0.016, 8);
  }

  // Door cards with an armrest and a pull, and the pedals under the dash.
  inside.sym((h) => {
    const x = w - 0.025;
    h.box('interior', [x - 0.025, floor + 0.08, c - 1.42], [x, b - 0.02, c - 0.44]);
    h.box('plastic', [x - 0.075, b - 0.27, c - 1.15], [x - 0.02, b - 0.22, c - 0.82]);
    h.box('chrome', [x - 0.04, b - 0.13, c - 0.66], [x - 0.025, b - 0.11, c - 0.58]);
  });
  for (const [dx, wide] of [[-0.11, 0.05], [0, 0.05], [0.09, 0.035]]) {
    inside.box('metal', [seatX + dx - wide / 2, floor + 0.08, c - 0.12], [seatX + dx + wide / 2, floor + 0.17, c - 0.1]);
  }
  inside.box('plastic', [-w + 0.05, floor - 0.02, c - 0.2], [w - 0.05, floor, Math.max(g.back, c - 2.2)]);

  // The seats; a bench behind if there's room, or else the shelf behind the seats.
  const seatTop = top(b + 0.28);
  const front = c + SEAT_FRONT;
  inside.sym((h) => seat(h, seatX, floor, front, seatTop, drift));
  if (drift) {
    // Harnesses: shoulder straps from the bar on the cage, over the top of the seat and down to the buckle.
    inside.sym((h) => {
      for (const s of [-1, 1]) {
        const x = seatX + s * 0.06;
        strap(h, [[x, b + 0.07, c + CAGE_HOOP + 0.04], [x, seatTop - 0.08, front - 0.72], [x * 0.98 + seatX * 0.02, b - 0.12, front - 0.4], [seatX + s * 0.02, floor + 0.3, front - 0.22]], 0.042, [0, 0.4, 1]);
      }
      for (const s of [-1, 1]) strap(h, [[seatX + s * 0.24, floor + 0.2, front - 0.48], [seatX + s * 0.18, floor + 0.27, front - 0.3], [seatX, floor + 0.3, front - 0.22]], 0.042, [0, 1, 0.4]);
    });
  }
  const rear = !drift && c - g.back > 2.1;
  if (rear) {
    const bx = w - 0.25;
    const [r0, r1] = [front - 0.72, front - 1.2];
    inside.hexa('interior', [[-bx, floor + 0.04, r0], [bx, floor + 0.04, r0], [bx, floor + 0.04, r1], [-bx, floor + 0.04, r1], [-bx, floor + 0.22, r0], [bx, floor + 0.22, r0], [bx, floor + 0.18, r1], [-bx, floor + 0.18, r1]]);
    inside.hexa('interior', [[-bx, floor + 0.16, r1 + 0.08], [bx, floor + 0.16, r1 + 0.08], [bx, floor + 0.16, r1 - 0.04], [-bx, floor + 0.16, r1 - 0.04], [-bx, b + 0.01, r1 - 0.1], [bx, b + 0.01, r1 - 0.1], [bx, b + 0.01, r1 - 0.2], [-bx, b + 0.01, r1 - 0.2]]);
  }
  const shelf = rear ? front - 1.4 : front - 0.92;
  if (shelf > g.back) inside.poly(drift ? 'metal' : 'interior', [[-w, b, shelf], [w, b, shelf], [w, b, g.back], [-w, b, g.back]], [0, 1, 0]);

  const hub: P = [seatX, b - 0.14, c - 0.58];
  const wheel = steeringWheel(drift);
  const mirror = (gauge: Gauge): Gauge => ({ ...gauge, centre: [-gauge.centre[0], gauge.centre[1], gauge.centre[2]], face: [-gauge.face[0], gauge.face[1], gauge.face[2]], up: [-gauge.up[0], gauge.up[1], gauge.up[2]] });
  return rightHand
    ? { interior: inside.mirrored().pack(), steer: wheel.mirrored().pack([-hub[0], hub[1], hub[2]]), gauges: gauges.map(mirror) }
    : { interior: inside.pack(), steer: wheel.pack(hub), gauges };
}

/**
 * A roll cage fitted inside a glasshouse: a main hoop behind the front seats at `hoop` along the car, braced
 * across and to the back, and in a car with a roof, bars forward along it and down the screen pillars to the
 * dash with crossed bars in the doors. An open car gets the hoop and its braces, a roll bar.
 */
export function rollCage(g: Glasshouse, hoop: number, roofed: boolean): PackedMesh {
  const cage = new Part();
  const r = 0.019;
  const floor = g.sill - 0.62;
  const side = g.halfWidth - 0.05;
  const height = roofed ? g.roof - 0.06 : Math.min(g.roof, g.sill + 0.42);
  const upper = Math.min(side, (roofed ? g.roofHalfWidth : g.halfWidth) - 0.07);
  const bar = (a: P, b: P) => cage.tube('cage', a, b, r, 8);
  // The hoop, with its bends, and a diagonal and the harness bar across it.
  const knee: P = [side, g.sill, hoop];
  const shoulder: P = [upper, height - 0.07, hoop];
  const corner: P = [upper - 0.07, height, hoop];
  cage.sym((h) => {
    h.tube('cage', [side, floor + 0.04, hoop], knee, r, 8);
    h.tube('cage', knee, shoulder, r, 8);
    h.tube('cage', shoulder, corner, r, 8);
    h.tube('cage', corner, [0, height, hoop], r, 8);
    // Back to the rear arches.
    h.tube('cage', shoulder, [side - 0.1, floor + 0.28, hoop - 0.75], r, 8);
  });
  bar([-upper + 0.03, height - 0.04, hoop], [side - 0.02, floor + 0.12, hoop]);
  bar([-side + 0.01, g.sill + 0.07, hoop], [side - 0.01, g.sill + 0.07, hoop]);
  if (roofed) {
    const pillarTop: P = [upper - 0.02, height - 0.02, g.screenTop - 0.06];
    const pillarFoot: P = [g.halfWidth - 0.08, g.sill - 0.05, g.screen - 0.14];
    cage.sym((h) => {
      h.tube('cage', corner, pillarTop, r, 8);
      h.tube('cage', pillarTop, pillarFoot, r, 8);
      // Crossed door bars between the hoop and the pillar's foot.
      h.tube('cage', [side, floor + 0.14, hoop], [g.halfWidth - 0.08, g.sill - 0.08, g.screen - 0.22], r, 8);
      h.tube('cage', [side, g.sill - 0.04, hoop], [g.halfWidth - 0.08, floor + 0.16, g.screen - 0.2], r, 8);
    });
    bar([-pillarTop[0], pillarTop[1], pillarTop[2]], pillarTop);
  }
  return cage.pack();
}

/** A tachometer on the steering column, in a pod facing the driver over the wheel: the drift build's one dial. */
export function columnTach(hub: P, axis: P): { pod: PackedMesh; gauge: Gauge } {
  const pod = new Part();
  const up: P = unit(cross([1, 0, 0], axis));
  const centre = add(add(hub, scale(axis, -0.2)), scale(up, 0.11));
  pod.tube('trim', add(centre, scale(axis, -0.05)), add(centre, scale(axis, -0.004)), 0.058, 20);
  pod.tube('metal', add(centre, scale(axis, -0.004)), add(centre, scale(axis, 0.004)), 0.061, 24);
  pod.tube('metal', add(centre, scale(axis, -0.04)), add(add(hub, scale(axis, -0.16)), scale(up, 0.03)), 0.008, 6);
  // The shift light on top.
  pod.tube('red', add(centre, scale(up, 0.066)), add(add(centre, scale(up, 0.066)), scale(axis, 0.012)), 0.01, 8);
  return { pod: pod.pack(), gauge: { centre: add(centre, scale(axis, 0.009)), face: axis, up, radius: 0.05, reads: 'rpm' } };
}
