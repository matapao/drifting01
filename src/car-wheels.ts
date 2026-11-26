// Drift wheels, made in code to each car's tyre size: a low tyre stretched a little onto a deep-dish rim with a
// lip, a spoke pattern for each car, lug nuts and a centre cap, and a big brake behind. Plain generic designs, not
// any maker's wheel. Wheel space as the packed wheels use it: centred on the hub, the axle along x.

import type { Finish, PackedMesh } from './car-pack';
import { type Flat, type P, Part } from './car-parts';

export type WheelStyle = 'spoke5' | 'spoke6' | 'spoke8' | 'split10' | 'mesh';

export interface DriftWheel {
  /** Tyre, rim and nuts: everything that spins. */
  wheel: PackedMesh;
  /** Disc and caliper: they steer with the wheel but don't spin. */
  brake: PackedMesh;
}

/** How deep each pattern's face sits inside the lip, and how wide the lip is, in metres. */
const DISH: Record<WheelStyle, [depth: number, lip: number]> = {
  spoke5: [0.03, 0.018],
  spoke6: [0.045, 0.022],
  spoke8: [0.05, 0.026],
  split10: [0.065, 0.03],
  mesh: [0.07, 0.034],
};

/** A point at a radius and angle round the axle (from straight up, towards the front), a distance along it. */
const around = (r: number, a: number, x: number): P => [x, r * Math.cos(a), r * Math.sin(a)];

/**
 * A spoke between two points on the face, from radius `r0` at angle `a0` to `r1` at `a1`: `w0` and `w1` wide and
 * `t` thick, its two ends at `x0` and `x1` along the axle, so it can dish in towards the middle.
 */
function spoke(part: Part, kind: Finish, [r0, a0, x0, w0]: number[], [r1, a1, x1, w1]: number[], t: number): void {
  const corner = (r: number, a: number, x: number, off: number, depth: number): P => {
    const [c, s] = [Math.cos(a), Math.sin(a)];
    return [x + depth, r * c - off * s, r * s + off * c];
  };
  const ends = (depth: number): P[] => [
    corner(r0, a0, x0, -w0 / 2, depth),
    corner(r0, a0, x0, w0 / 2, depth),
    corner(r1, a1, x1, w1 / 2, depth),
    corner(r1, a1, x1, -w1 / 2, depth),
  ];
  part.hexa(kind, [...ends(-t / 2), ...ends(t / 2)]);
}

/**
 * A wheel and its brake for one corner. `radius` and `width` are the tyre's; `side` is +1 on the car's left and
 * -1 on its right, so the face looks out from the car.
 */
export function driftWheel(radius: number, width: number, style: WheelStyle, side: number): DriftWheel {
  const wheel = new Part();
  const half = width / 2;
  const wall = Math.min(0.105, Math.max(0.075, width * 0.4));
  const rim = radius - wall;
  // A touch of stretch: the rim is a little wider than the tread.
  const rimHalf = half * 1.04;
  const [depth, lipWidth] = DISH[style];
  const face = rimHalf - depth;
  const lipIn = rim - lipWidth;
  const lipFinish: Finish = style === 'split10' || style === 'mesh' ? 'chrome' : 'rim';

  wheel.lathe(
    'tyre',
    [
      [rim + 0.008, -rimHalf + 0.006],
      [rim + wall * 0.35, -half - 0.003],
      [rim + wall * 0.7, -half + 0.001],
      [radius - 0.014, -half + 0.008],
      [radius - 0.004, -half + 0.02],
      [radius, -half + 0.035],
      [radius, half - 0.035],
      [radius - 0.004, half - 0.02],
      [radius - 0.014, half - 0.008],
      [rim + wall * 0.7, half - 0.001],
      [rim + wall * 0.35, half + 0.003],
      [rim + 0.008, rimHalf - 0.006],
    ],
    [rim + wall * 0.5, 0],
    56,
  );
  // The barrel, from the inner flange round to the back of the face.
  const barrel: Flat[] = [
    [rim + 0.012, -rimHalf],
    [rim + 0.012, -rimHalf + 0.006],
    [rim - 0.002, -rimHalf + 0.01],
    [rim - 0.006, -rimHalf + 0.03],
    [rim - 0.006, face - 0.012],
    [lipIn, face - 0.012],
  ];
  wheel.lathe('metal', barrel, [rim + 0.03, -rimHalf + 0.02], 48);
  // The outer flange, the lip and the dish down to the face.
  const lip: Flat[] = [
    [rim - 0.006, rimHalf - 0.014],
    [rim + 0.002, rimHalf - 0.004],
    [rim + 0.012, rimHalf],
    [rim + 0.012, rimHalf + 0.004],
    [rim + 0.004, rimHalf + 0.008],
    [lipIn, rimHalf + 0.008],
    [lipIn - 0.003, rimHalf + 0.004],
    [lipIn - 0.005, face],
  ];
  wheel.lathe(lipFinish, lip, [rim - 0.03, rimHalf - 0.04], 48);

  // Hub: a raised boss, a centre cap and five nuts.
  const boss = 0.082;
  wheel.lathe('rim', [[boss, face - 0.02], [boss, face + 0.008], [boss - 0.012, face + 0.016], [0.034, face + 0.018]], [0, face - 0.01], 32);
  wheel.lathe('trim', [[0.034, face + 0.018], [0.03, face + 0.026], [0.012, face + 0.03], [0.0005, face + 0.03]], [0, face], 24);
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * Math.PI * 2 + 0.3;
    wheel.tube('chrome', around(0.057, a, face + 0.014), around(0.057, a, face + 0.03), 0.0095, 6);
  }

  // The spokes, from the boss out to the lip, dished in towards the middle.
  const inner = boss - 0.01;
  const outer = lipIn + 0.003;
  const xIn = face + 0.006;
  const xMid = face - 0.004;
  const xOut = face - 0.002;
  const mid = (inner + outer) / 2;
  const bar = (a0: number, a1: number, w0: number, w1: number, t: number) => {
    const am = (a0 + a1) / 2;
    spoke(wheel, 'rim', [inner, a0, xIn, w0], [mid, am, xMid, (w0 + w1) / 2], t);
    spoke(wheel, 'rim', [mid, am, xMid, (w0 + w1) / 2], [outer, a1, xOut, w1], t);
  };
  const turn = Math.PI * 2;
  if (style === 'spoke5' || style === 'spoke6' || style === 'spoke8') {
    const n = Number(style.slice(5));
    const [w0, w1] = n === 5 ? [0.05, 0.034] : n === 6 ? [0.04, 0.03] : [0.03, 0.024];
    for (let k = 0; k < n; k++) bar((k / n) * turn, (k / n) * turn, w0, w1, 0.022);
  } else if (style === 'split10') {
    for (let k = 0; k < 5; k++) {
      const a = (k / 5) * turn;
      bar(a, a - 0.13, 0.022, 0.016, 0.018);
      bar(a, a + 0.13, 0.022, 0.016, 0.018);
    }
  } else {
    // Mesh: two sets of thin spokes crossing each other, and a ring where they meet the boss.
    for (let k = 0; k < 10; k++) {
      const a = (k / 10) * turn;
      bar(a, a + 0.42, 0.012, 0.01, 0.014);
      bar(a, a - 0.42, 0.012, 0.01, 0.014);
    }
    wheel.lathe('rim', [[inner + 0.012, xIn + 0.004], [inner + 0.012, xIn - 0.01], [inner - 0.004, xIn - 0.01], [inner - 0.004, xIn + 0.004]], [inner + 0.004, xIn], 40);
  }

  // A big disc behind the face, its hat, and a caliper over the back of it.
  const brake = new Part();
  const disc = Math.min(rim - 0.03, 0.172);
  const [d0, d1] = [face - 0.07, face - 0.042];
  brake.lathe('disc', [[disc * 0.56, d0], [disc, d0], [disc, d1], [disc * 0.56, d1]], [disc * 0.8, (d0 + d1) / 2], 40);
  brake.lathe('metal', [[disc * 0.56, d1], [disc * 0.56, face - 0.026], [0.07, face - 0.022], [0.07, face - 0.03]], [disc * 0.4, face - 0.04], 32);
  const steps = 6;
  for (let k = 0; k < steps; k++) {
    const [a0, a1] = [Math.PI * (-0.65 + (k / steps) * 0.35), Math.PI * (-0.65 + ((k + 1) / steps) * 0.35)];
    const ring = (a: number, r: number, x: number) => around(r, a, x);
    const [r0, r1, x0, x1] = [disc - 0.05, disc + 0.012, d0 - 0.022, d1 + 0.018];
    brake.hexa('caliper', [ring(a0, r0, x0), ring(a1, r0, x0), ring(a1, r1, x0), ring(a0, r1, x0), ring(a0, r0, x1), ring(a1, r0, x1), ring(a1, r1, x1), ring(a0, r1, x1)]);
  }

  return side > 0
    ? { wheel: wheel.pack(), brake: brake.pack() }
    : { wheel: wheel.mirrored().pack(), brake: brake.mirrored().pack() };
}
