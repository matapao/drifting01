// How each car sounds: its engine and exhaust as the synth builds them, and the turbo, gearbox and tune on top.
// Pipe lengths are typical of each engine's usual drift build, not measured from a particular car.

import type { EngineSpec } from './engine-synth';

export interface CarSound {
  engine: EngineSpec;
  turbo: null | {
    /** Compressor whistle from no boost to full boost, Hz; twin turbos whistle as a pair, slightly apart. */
    whistle: [low: number, high: number];
    twin: boolean;
    /** What the boost does when the throttle shuts: vents through a blow-off valve, or surges back and flutters. */
    lift: 'vent' | 'flutter';
    /** An external wastegate with its own screamer pipe. */
    screamer: boolean;
  };
  /** Straight-cut gears, which whine. */
  dogBox: boolean;
  /** Pops and bangs on the overrun and the limiter, 0 to 1: how rich and retarded the tune runs off throttle. */
  pops: number;
}

export const CAR_SOUNDS: Record<string, CarSound> = {
  // SR20DET-style turbo four on a big single turbo: equal-length tubular manifold into a 3-inch straight-through
  // exhaust, a blow-off valve vented to air and a wastegate screamer pipe; a tune that pops and bangs.
  retro: {
    engine: {
      firing: [1, 3, 4, 2],
      idle: 950,
      redline: 7500,
      evo: 118,
      ivc: 612,
      overlap: 52,
      primaries: [0.55, 0.57, 0.56, 0.55],
      groups: [[1, 2, 3, 4]],
      secondary: 0,
      turbo: { perGroup: false, keep: 0.5 },
      downpipe: 0.8,
      pipe: 2.1,
      muffler: { length: 0.45, ratio: 1.7, packing: 0.45 },
      tail: 0.35,
      intake: { runner: 0.22, itb: false, level: 0.35 },
      jitter: [0.12, 0.04],
      lope: 0.45,
      tick: 0.55,
    },
    turbo: { whistle: [1150, 4600], twin: false, lift: 'vent', screamer: true },
    dogBox: true,
    pops: 0.9,
  },
  // RB26DETT: six throttle bodies behind the plenum, front and rear three cylinders each on their own turbo, into a
  // big single exhaust. Smooth and high-pitched; the turbos soften the exhaust and flutter when the throttle shuts.
  r32: {
    engine: {
      firing: [1, 5, 3, 6, 2, 4],
      idle: 950,
      redline: 8000,
      evo: 120,
      ivc: 610,
      overlap: 46,
      primaries: [0.36, 0.31, 0.38, 0.37, 0.3, 0.36],
      groups: [
        [1, 2, 3],
        [4, 5, 6],
      ],
      secondary: 0,
      turbo: { perGroup: true, keep: 0.55 },
      downpipe: 0.7,
      pipe: 2.4,
      muffler: { length: 0.5, ratio: 1.6, packing: 0.5 },
      tail: 0.4,
      intake: { runner: 0.2, itb: false, level: 0.25 },
      jitter: [0.08, 0.03],
      lope: 0.15,
      tick: 0.5,
    },
    turbo: { whistle: [2100, 7400], twin: true, lift: 'flutter', screamer: false },
    dogBox: false,
    pops: 0.5,
  },
  // S54: six individual throttle bodies in a carbon airbox, 6-into-2-into-1 headers, a straight-through exhaust.
  // A hard metallic howl at the top, intake honk in the cabin, crackles on the overrun.
  e30: {
    engine: {
      firing: [1, 5, 3, 6, 2, 4],
      idle: 900,
      redline: 8000,
      evo: 122,
      ivc: 606,
      overlap: 60,
      primaries: [0.52, 0.5, 0.53, 0.51, 0.49, 0.52],
      groups: [
        [1, 2, 3],
        [4, 5, 6],
      ],
      secondary: 0.55,
      downpipe: 0,
      pipe: 1.6,
      muffler: { length: 0.45, ratio: 2, packing: 0.4 },
      tail: 0.4,
      intake: { runner: 0.28, itb: true, level: 0.9 },
      jitter: [0.09, 0.03],
      lope: 0.25,
      tick: 0.6,
    },
    turbo: null,
    dogBox: false,
    pops: 0.6,
  },
  // SR20DET on a slightly bigger turbo: a tubular top-mount manifold, a 3-inch cat-back and a blow-off valve.
  // Smoother and quieter than the Pro-am's, with a sharp whistle.
  s13: {
    engine: {
      firing: [1, 3, 4, 2],
      idle: 900,
      redline: 7500,
      evo: 116,
      ivc: 608,
      overlap: 44,
      primaries: [0.38, 0.4, 0.4, 0.38],
      groups: [[1, 2, 3, 4]],
      secondary: 0,
      turbo: { perGroup: false, keep: 0.5 },
      downpipe: 0.8,
      pipe: 2.3,
      muffler: { length: 0.5, ratio: 1.7, packing: 0.5 },
      tail: 0.35,
      intake: { runner: 0.22, itb: false, level: 0.3 },
      jitter: [0.1, 0.035],
      lope: 0.25,
      tick: 0.5,
    },
    turbo: { whistle: [1300, 5200], twin: false, lift: 'vent', screamer: false },
    dogBox: false,
    pops: 0.55,
  },
  // RB25DET swapped in on one big turbo: a tubular manifold, an external wastegate with a screamer pipe, and a
  // blow-off valve. The straight-six's smooth rasp, loud.
  '180sx': {
    engine: {
      firing: [1, 5, 3, 6, 2, 4],
      idle: 900,
      redline: 7800,
      evo: 118,
      ivc: 610,
      overlap: 48,
      primaries: [0.4, 0.38, 0.37, 0.37, 0.38, 0.4],
      groups: [[1, 2, 3, 4, 5, 6]],
      secondary: 0,
      turbo: { perGroup: false, keep: 0.5 },
      downpipe: 0.8,
      pipe: 2.3,
      muffler: { length: 0.45, ratio: 1.7, packing: 0.45 },
      tail: 0.35,
      intake: { runner: 0.22, itb: false, level: 0.3 },
      jitter: [0.09, 0.03],
      lope: 0.3,
      tick: 0.45,
    },
    turbo: { whistle: [1500, 5600], twin: false, lift: 'vent', screamer: true },
    dogBox: false,
    pops: 0.75,
  },
  // M50 straight-six on a big single turbo: a cast-style manifold, a screamer pipe, a long 3-inch exhaust.
  e36: {
    engine: {
      firing: [1, 5, 3, 6, 2, 4],
      idle: 850,
      redline: 7200,
      evo: 116,
      ivc: 604,
      overlap: 42,
      primaries: [0.42, 0.4, 0.41, 0.41, 0.4, 0.42],
      groups: [[1, 2, 3, 4, 5, 6]],
      secondary: 0,
      turbo: { perGroup: false, keep: 0.5 },
      downpipe: 0.9,
      pipe: 2.4,
      muffler: { length: 0.5, ratio: 1.8, packing: 0.5 },
      tail: 0.4,
      intake: { runner: 0.3, itb: false, level: 0.3 },
      jitter: [0.08, 0.03],
      lope: 0.2,
      tick: 0.4,
    },
    turbo: { whistle: [1300, 5000], twin: false, lift: 'vent', screamer: true },
    dogBox: false,
    pops: 0.65,
  },
  // B230 redblock: an eight-valve four on a big single turbo, a cast log manifold, and a 3-inch exhaust the length of
  // the saloon. Deep and blunt rather than revvy, and with no blow-off valve the boost flutters off throttle.
  v240: {
    engine: {
      firing: [1, 3, 4, 2],
      idle: 850,
      redline: 6800,
      evo: 116,
      ivc: 600,
      overlap: 40,
      primaries: [0.3, 0.24, 0.24, 0.3],
      groups: [[1, 2, 3, 4]],
      secondary: 0,
      turbo: { perGroup: false, keep: 0.45 },
      downpipe: 0.8,
      pipe: 2.4,
      muffler: { length: 0.45, ratio: 1.8, packing: 0.45 },
      tail: 0.4,
      intake: { runner: 0.3, itb: false, level: 0.3 },
      jitter: [0.12, 0.04],
      lope: 0.4,
      tick: 0.5,
    },
    turbo: { whistle: [1000, 4200], twin: false, lift: 'flutter', screamer: false },
    dogBox: false,
    pops: 0.55,
  },
  // Mazda's 1.8 four on a small turbo: a tubular manifold, a short exhaust under a short car. Buzzy and quick.
  mx5: {
    engine: {
      firing: [1, 3, 4, 2],
      idle: 900,
      redline: 7400,
      evo: 118,
      ivc: 606,
      overlap: 46,
      primaries: [0.5, 0.52, 0.52, 0.5],
      groups: [[1, 2, 3, 4]],
      secondary: 0,
      turbo: { perGroup: false, keep: 0.55 },
      downpipe: 0.6,
      pipe: 1.9,
      muffler: { length: 0.4, ratio: 1.8, packing: 0.4 },
      tail: 0.35,
      intake: { runner: 0.24, itb: false, level: 0.35 },
      jitter: [0.11, 0.04],
      lope: 0.3,
      tick: 0.55,
    },
    turbo: { whistle: [1500, 5800], twin: false, lift: 'vent', screamer: false },
    dogBox: false,
    pops: 0.6,
  },
  // L28 single-cam six with an old turbo on its cast log manifold: low and torquey, a clatter from the valvetrain,
  // and the boost fluttering back when the throttle shuts.
  laurel: {
    engine: {
      firing: [1, 5, 3, 6, 2, 4],
      idle: 800,
      redline: 6600,
      evo: 114,
      ivc: 600,
      overlap: 36,
      primaries: [0.3, 0.26, 0.24, 0.24, 0.26, 0.3],
      groups: [[1, 2, 3, 4, 5, 6]],
      secondary: 0,
      turbo: { perGroup: false, keep: 0.45 },
      downpipe: 0.9,
      pipe: 2.6,
      muffler: { length: 0.55, ratio: 1.8, packing: 0.55 },
      tail: 0.4,
      intake: { runner: 0.32, itb: false, level: 0.28 },
      jitter: [0.1, 0.04],
      lope: 0.3,
      tick: 0.65,
    },
    turbo: { whistle: [950, 3900], twin: false, lift: 'flutter', screamer: false },
    dogBox: false,
    pops: 0.5,
  },
  // 13B twin-rotor on one big turbo, ported. Two rotors fire every half turn, like a four's cylinders, so it's set
  // up as four that pair off: each rotor's exhaust port is a pair. No valves to tick, a lumpy idle, and a lot of
  // fire on the overrun.
  fd: {
    engine: {
      firing: [1, 2, 3, 4],
      idle: 1000,
      redline: 9000,
      evo: 100,
      ivc: 620,
      overlap: 30,
      primaries: [0.45, 0.48, 0.45, 0.48],
      groups: [[1, 2, 3, 4]],
      secondary: 0,
      turbo: { perGroup: false, keep: 0.55 },
      downpipe: 0.7,
      pipe: 2.1,
      muffler: { length: 0.4, ratio: 1.6, packing: 0.35 },
      tail: 0.35,
      intake: { runner: 0.25, itb: false, level: 0.4 },
      jitter: [0.16, 0.05],
      lope: 0.8,
      tick: 0,
    },
    turbo: { whistle: [1600, 6200], twin: false, lift: 'vent', screamer: true },
    dogBox: false,
    pops: 1,
  },
  // VQ35 V6 without a turbo: a header on each bank, joined by a Y-pipe into one exhaust. Deep and hoarse.
  '350z': {
    engine: {
      firing: [1, 2, 3, 4, 5, 6],
      idle: 700,
      redline: 7500,
      evo: 120,
      ivc: 604,
      overlap: 44,
      primaries: [0.42, 0.4, 0.43, 0.41, 0.44, 0.42],
      groups: [
        [1, 3, 5],
        [2, 4, 6],
      ],
      secondary: 0.7,
      downpipe: 0,
      pipe: 2.2,
      muffler: { length: 0.5, ratio: 1.9, packing: 0.45 },
      tail: 0.4,
      intake: { runner: 0.32, itb: false, level: 0.4 },
      jitter: [0.08, 0.03],
      lope: 0.2,
      tick: 0.4,
    },
    turbo: null,
    dogBox: false,
    pops: 0.45,
  },
  // L28 stroker on three twin-choke carburettors with open trumpets, a long six-into-one header and a short
  // exhaust: an old-school howl, as loud from the intake as the tail.
  '240z': {
    engine: {
      firing: [1, 5, 3, 6, 2, 4],
      idle: 950,
      redline: 7500,
      evo: 124,
      ivc: 612,
      overlap: 64,
      primaries: [0.62, 0.6, 0.58, 0.58, 0.6, 0.62],
      groups: [[1, 2, 3, 4, 5, 6]],
      secondary: 0,
      downpipe: 0,
      pipe: 1.7,
      muffler: { length: 0.35, ratio: 2, packing: 0.3 },
      tail: 0.4,
      intake: { runner: 0.26, itb: true, level: 1 },
      jitter: [0.14, 0.04],
      lope: 0.55,
      tick: 0.7,
    },
    turbo: null,
    dogBox: false,
    pops: 0.7,
  },
};

export const carSound = (id: string): CarSound => CAR_SOUNDS[id] ?? CAR_SOUNDS.retro;
