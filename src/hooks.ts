// The game's hooks, on globalThis.gameHooks: plain functions over plain data, for anything that drives the game from
// outside it, such as a save, a replay, a test or a second car. The game itself never calls them. Alone and left to
// itself it runs exactly as it always has.
//
//   me(id)                       which player this screen drives (1 alone)
//   join(id), leave(id)          another car on the track, or off it
//   snapshot(), restore(state)   every car as an entity: { p1: [...], p2: [...] }, its whole physics state in numbers
//   input(), control(id, input)  a driver's wheel, pedals and switches, and the car, paint and respawns they asked for
//   step(dt)                     every car on by dt seconds, each with its own input; the game's loop then only draws
//   predict(input, dt)           only this screen's car on by dt, with that input
//   simulate(on)                 false: step nothing, only show the state given
//   blend(a, b, t)               a car between two of its states, for smooth drawing
//   view()                       every car as this screen draws it, for a test: its model, look, place and whether
//                                the camera has it in view

import { CAR_COLOURS, carOnScreen, carStyle } from './car-model';
import { CARS } from './cars';
import { placeCar, respawn } from './game';
import { readControls } from './input';
import { clamp } from './math';
import { CAR, physicsStep, PHYSICS_STEP } from './physics';
import { addPlayer, choose, followGround, others, parked, removePlayer, stepOthers } from './players';
import { app, car, type Car, type Controls, controls, game, options } from './state';

/** How the game is run right now: by its own loop, or stepped from outside, or only showing what it's given. */
export const sim = {
  /** The world is built and the driven car loaded. */
  ready: false,
  simulating: true,
  /** Something outside calls step(): the game's own loop stops stepping. */
  driven: false,
  /** Something outside reads the input each tick: the game's own loop stops reading the keys. */
  sampling: false,
  /** The last state restored had this screen's car in it. */
  restoredOwn: false,
};

/** Every car one physics step on: the driven one with `input`, the others with their own. */
export function stepWorld(dt: number, input: Controls): void {
  physicsStep(dt, input);
  stepOthers(dt);
}

/** For a screen that only shows the game: the driven car's wheels turn and its tyres find the ground. */
export function followDriven(dt: number): void {
  if (!sim.simulating) followGround(car, CAR, dt);
}

// An entity: [x, z, heading, vx, vz, yaw rate, steer, gear, rpm, throttle, boost, spool, spin, three wheel speeds,
// two accelerations, shift time, fuel cut, launch cap, rear slip], then for drawing it [front and rear slip angle,
// respawns, car, paint, look, pedals].
const ENTITY = 29;
/** The fields blended between two states; the rest are taken from the later one. */
const SMOOTH = [0, 1, 2, 3, 4, 5, 6, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 20, 21, 22, 23];

const isNumbers = (value: unknown, length: number): value is number[] =>
  Array.isArray(value) && value.length === length && value.every((n) => typeof n === 'number' && Number.isFinite(n));

const carIndex = (id: string) => CARS.findIndex((spec) => spec.id === id);
const pedalsOf = (input: Controls) => (input.gas > 0.5 ? 1 : 0) | (input.brake > 0.1 ? 2 : 0) | (input.hand ? 4 : 0);

function entityOf(body: Car, carId: string, colour: number, drift: boolean, input: Controls): number[] {
  const { omega } = body;
  return [
    body.x, body.z, body.th, body.vx, body.vz, body.r, body.delta, body.gear, body.rpm, body.throttle, body.boost, body.spool, body.spin,
    omega[0], omega[1], omega[2], body.axb, body.ayb, body.shiftT, body.cut ? 1 : 0, body.launchCap, body.rearSlip,
    body.slipF, body.slipR, body.spawn, carIndex(carId), colour, drift ? 1 : 0, pedalsOf(input),
  ];
}

function intoBody(body: Car, e: number[]): void {
  const { omega } = body;
  [body.x, body.z, body.th, body.vx, body.vz, body.r, body.delta, body.gear, body.rpm, body.throttle, body.boost, body.spool, body.spin] = e;
  [omega[0], omega[1], omega[2], body.axb, body.ayb, body.shiftT] = e.slice(13, 19);
  body.cut = e[19] === 1;
  [body.launchCap, body.rearSlip, body.slipF, body.slipR, body.spawn] = e.slice(20, 25);
}

// An input: [steer, gas, brake, switches, car, paint, respawns]. Switches: 1 handbrake, 2 analog steering, 4 assist,
// 8 drift look, 16 the last respawn was to the grid.
const INPUT = 7;

function inputOf(): number[] {
  const at = app.mode === 'play' ? controls : parked(idle);
  const switches = (at.hand ? 1 : 0) | (at.analog ? 2 : 0) | (options.assist ? 4 : 0) | (carStyle() === 'drift' ? 8 : 0) | (game.toGrid ? 16 : 0);
  return [at.steer, at.gas, at.brake, switches, carIndex(options.car), options.color, game.spawns];
}

function intoControls(input: unknown, into: Controls): Controls {
  if (!isNumbers(input, INPUT)) return parked(into);
  into.steer = clamp(input[0], -1, 1);
  into.gas = clamp(input[1], 0, 1);
  into.brake = clamp(input[2], 0, 1);
  into.hand = (input[3] & 1) !== 0;
  into.analog = (input[3] & 2) !== 0;
  into.assist = (input[3] & 4) !== 0;
  return into;
}

const idle = parked();
/** The driven car's input from outside, and the one it's predicted with. */
const steered = parked();
const predicted = parked();
const heldWheels = [0, 0, 0, 0];
let lastRead = 0;

/** Physics steps in dt: the game's own step, so a tick moves a car exactly as the game's loop would. */
const stepsIn = (dt: number) => Math.max(1, Math.round(dt / PHYSICS_STEP));

const hooks = {
  me(id: number): void {
    const was = app.player;
    app.player = id;
    removePlayer(id);
    // Still in the menu before the first drive: to this player's own place on the grid.
    if (id !== was && sim.ready && !app.started) respawn(true);
  },

  join(id: number): void {
    if (id !== app.player) addPlayer(id);
  },

  leave(id: number): void {
    if (id !== app.player) removePlayer(id);
  },

  simulate(on: boolean): void {
    sim.simulating = on;
  },

  snapshot(): Record<string, number[]> {
    if (!sim.ready) return {};
    const state: Record<string, number[]> = {};
    state['p' + app.player] = entityOf(car, options.car, options.color, carStyle() === 'drift', sim.driven ? steered : controls);
    for (const [id, player] of others) {
      if (player.placed) state['p' + id] = entityOf(player.body, player.car, player.colour, player.drift, player.input);
    }
    return state;
  },

  restore(state: unknown): void {
    if (!state || typeof state !== 'object') return;
    sim.restoredOwn = false;
    const seen = new Set<number>();
    for (const [key, e] of Object.entries(state as Record<string, unknown>)) {
      const id = Number(key.slice(1));
      if (key[0] !== 'p' || !Number.isInteger(id) || !isNumbers(e, ENTITY)) continue;
      if (id === app.player) {
        // This screen's own car keeps the car, paint and look its driver picked here.
        intoBody(car, e);
        sim.restoredOwn = true;
        continue;
      }
      seen.add(id);
      const player = addPlayer(id);
      intoBody(player.body, e);
      player.placed = true;
      const spec = CARS[e[25]];
      if (spec) choose(player, spec.id, clamp(Math.round(e[26]), 0, CAR_COLOURS.length - 1), e[27] === 1);
      Object.assign(player.input, { gas: e[28] & 1 ? 1 : 0, brake: e[28] & 2 ? 1 : 0, hand: (e[28] & 4) !== 0 });
    }
    for (const id of [...others.keys()]) if (!seen.has(id)) removePlayer(id);
  },

  blend(a: unknown, b: unknown, t: number): unknown {
    // Across a respawn or a change of car there is nothing in between.
    if (!isNumbers(a, ENTITY) || !isNumbers(b, ENTITY) || a[24] !== b[24] || a[25] !== b[25]) return b;
    const out = b.slice();
    for (const i of SMOOTH) out[i] = a[i] + (b[i] - a[i]) * t;
    return out;
  },

  input(): number[] {
    sim.sampling = true;
    const now = performance.now();
    if (app.mode === 'play') readControls(Math.min(0.05, (now - lastRead) / 1e3));
    lastRead = now;
    return inputOf();
  },

  control(id: number, input: unknown): void {
    if (id === app.player) {
      intoControls(input, steered);
      return;
    }
    // A driver the game hasn't been told has joined (one in the space before this screen came to run the game) gets
    // a car of its own with its first input: whoever steers is on the track.
    const player = others.get(id) ?? (isNumbers(input, INPUT) ? addPlayer(id) : undefined);
    if (!player) return;
    intoControls(input, player.input);
    if (!isNumbers(input, INPUT)) return;
    const spec = CARS[input[4]];
    if (spec) choose(player, spec.id, clamp(Math.round(input[5]), 0, CAR_COLOURS.length - 1), (input[3] & 8) !== 0);
    if (sim.ready && input[6] !== player.body.spawn) {
      placeCar(player.body, (input[3] & 16) !== 0 || !player.placed, id);
      player.body.spawn = input[6];
      player.placed = true;
    }
  },

  step(dt: number): void {
    sim.driven = true;
    if (!sim.ready) return;
    for (const [id, player] of others) {
      if (!player.placed) placeCar(player.body, true, id);
      player.placed = true;
    }
    // Alone, the menu pauses the drive, as it does when the game runs itself.
    if (!others.size && app.mode !== 'play') return;
    for (let n = stepsIn(dt); n > 0; n--) stepWorld(PHYSICS_STEP, steered);
  },

  view(): { id: number; own: boolean; model: string; drift: boolean; shown: boolean; inView: boolean; x: number; z: number }[] {
    const drawn = [{ id: app.player, own: true, ...carOnScreen(), x: car.x, z: car.z }];
    for (const [id, player] of others) {
      const shown = player.rig ? carOnScreen(player.rig) : { model: '', drift: false, shown: false, inView: false };
      drawn.push({ id, own: false, ...shown, x: player.body.x, z: player.body.z });
    }
    return drawn;
  },

  predict(input: unknown, dt: number): void {
    if (!sim.ready || !sim.restoredOwn) return;
    intoControls(input, predicted);
    if (isNumbers(input, INPUT) && input[6] !== car.spawn) {
      placeCar(car, (input[3] & 16) !== 0, app.player);
      car.spawn = input[6];
    }
    // Only the newest tick's knock counts, and the wheels turn with the frames, not with every tick played again.
    car.impact = 0;
    for (let w = 0; w < 4; w++) heldWheels[w] = car.wheelRot[w];
    for (let n = stepsIn(dt); n > 0; n--) physicsStep(PHYSICS_STEP, predicted);
    for (let w = 0; w < 4; w++) car.wheelRot[w] = heldWheels[w];
  },
};

(globalThis as { gameHooks?: typeof hooks }).gameHooks = hooks;
