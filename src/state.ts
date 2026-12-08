// Shared mutable state. Plain data only, so every other module can import it without cycles.
import { carById, DEFAULT_CAR } from './cars';
import { LAP_DIRECTION } from './track-data';

export type SurfaceKind = 'tarmac' | 'kerb' | 'gravel' | 'grass';
/** What the car can hit: the three kinds of barrier, a building, or the hillside and anything else solid. */
export type HitKind = 'rail' | 'concrete' | 'tyres' | 'building' | 'solid';

/** What the driver is asking for this frame, whatever the input device. */
export interface Controls {
  steer: number;
  gas: number;
  brake: number;
  hand: boolean;
  analog: boolean;
  assist: boolean;
}

export const controls: Controls = { steer: 0, gas: 0, brake: 0, hand: false, analog: false, assist: true };

/** A car's state: what the physics steps and the view draws. The driven car is `car`; others are made the same way. */
export const newCar = () => ({
  x: 0,
  z: 0,
  /** Heading; 0 faces +z. */
  th: 0,
  vx: 0,
  vz: 0,
  /** Yaw rate. */
  r: 0,
  /** Front wheel steer angle. */
  delta: 0,
  /** 1 up to the car's top gear, or -1 for reverse. */
  gear: 1,
  rpm: 900,
  /** Throttle opening, 0 to 1, after the driver's foot and any gear change. */
  throttle: 0,
  /** Turbo pressure, 0 to 1. */
  boost: 0,
  /** Turbo shaft speed, 0 to 1: it spins up with the exhaust and keeps spinning through a gear change. */
  spool: 0,
  /** Rear wheelspin, from 0 for none. */
  spin: 0,
  /** Wheel speeds in rad/s: front right, front left, and the locked rear axle. */
  omega: [0, 0, 0],
  /** Body-frame acceleration, smoothed. */
  axb: 0,
  ayb: 0,
  shiftT: 0,
  slipR: 0,
  slipF: 0,
  surf: ['tarmac', 'tarmac', 'tarmac', 'tarmac'] as SurfaceKind[],
  wheelRot: [0, 0, 0, 0],
  impact: 0,
  onKerb: 0,
  /** The rev limiter is cutting the fuel. */
  cut: false,
  /** How fast each contact patch slides over the ground, and its slip as a multiple of the slip of peak grip. */
  slide: [0, 0, 0, 0],
  slip: [0, 0, 0, 0],
  /** Load on each wheel. */
  load: [0, 0, 0, 0],
  /** Speed along a wall while rubbing it, easing to 0 after, and what the car last touched. */
  scrape: 0,
  hitKind: 'rail' as HitKind,
  /** How far the launch assist lets the throttle open, and the rears' slip ratio last step. */
  launchCap: 1,
  rearSlip: 0,
  /** The driver's respawns this car has been through, so a respawn asked for once happens once. */
  spawn: 0,
});
export type Car = ReturnType<typeof newCar>;

export const car = newCar();

export const store = {
  get<T>(key: string, fallback: T): T {
    try {
      const raw = localStorage.getItem('drifting01.' + key);
      return raw == null ? fallback : (JSON.parse(raw) as T);
    } catch {
      return fallback;
    }
  },
  set(key: string, value: unknown): void {
    try {
      localStorage.setItem('drifting01.' + key, JSON.stringify(value));
    } catch {
      // Storage can be unavailable; the game just forgets between visits.
    }
  },
};

/** Where a car's best lap or best score is kept: apart for each way round, as the times don't compare. */
export const recordKey = (kind: 'lap' | 'score', car: string): string =>
  `kaupanger.${LAP_DIRECTION < 0 ? 'clockwise.' : ''}${kind}.${car}`;

export const options = { assist: true, sound: true, color: 0, car: DEFAULT_CAR.id };
Object.assign(options, store.get('opt', {}));
// Settings saved while there was a shadows switch still carry it.
delete (options as Record<string, unknown>).shadows;
// A car saved by a build that offered it, and this one doesn't, gives way to the default car.
options.car = carById(options.car).id;

export const app = {
  mode: 'menu' as 'menu' | 'play',
  cam: store.get('cam', 0),
  started: false,
  /** The player this screen drives: 1 alone, or whichever the game was told. */
  player: 1,
};

export interface Chain {
  pts: number;
  t: number;
  idle: number;
  mult: number;
}

export const game = {
  idx: 0,
  startIdx: 0,
  lapStart: null as number | null,
  lap: 1,
  sec: [false, false],
  best: store.get<number | null>(recordKey('lap', options.car), null),
  last: null as number | null,
  lapScore: 0,
  bestScore: store.get<number | null>(recordKey('score', options.car), null),
  chain: null as Chain | null,
  offT: 0,
  now: 0,
  lapValid: true,
  lat: 0,
  angle: 0,
  /** Respawns this screen's driver has asked for, and whether the last one was to the grid. */
  spawns: 0,
  toGrid: false,
};
