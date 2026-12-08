// The other cars on the track: each driven by its own player's input, with a car, paint and look of its own,
// and drawn as the driven car is, a box standing in until its model is here. Alone there are none, and the game is as
// it always was.

import {
  buildOtherCar,
  buildStandInCar,
  CAR_COLOURS,
  carParts,
  type CarParts,
  type CarRig,
  dropOtherCar,
  otherCarRig,
  syncCarRig,
} from './car-model';
import { DEFAULT_CAR, DEFAULT_SHAPE } from './cars';
import { skidStrips, type SkidStrips, tyreEffects } from './effects';
import { surfaceAt } from './ground';
import { carSetup, type CarSetup, physicsStep } from './physics';
import { type Car, type Controls, newCar } from './state';

export interface Player {
  body: Car;
  /** What its driver is doing with the wheel and pedals. */
  input: Controls;
  /** The car it drives ('' until known), and that car's physics; its paint, an index into CAR_COLOURS, and look. */
  car: string;
  setup: CarSetup;
  colour: number;
  drift: boolean;
  /** The car asked for, while its model loads, and the model of the one it drives. */
  wanted: string;
  parts: CarParts | null;
  /** Whether it has been put on the track yet. */
  placed: boolean;
  rig: CarRig | null;
  /** The car, paint and look its rig shows. */
  shown: string;
  strips: SkidStrips;
}

/** The other players' cars, by player. */
export const others = new Map<number, Player>();

/** A car nobody has said anything about yet drives as the default car does, until its own is known. */
const STAND_IN = carSetup(DEFAULT_CAR, DEFAULT_SHAPE);

/** No driver at the wheel: the handbrake on and the pedals up. */
export const parked = (into: Controls = { steer: 0, gas: 0, brake: 0, hand: true, analog: false, assist: true }): Controls =>
  Object.assign(into, { steer: 0, gas: 0, brake: 0, hand: true, analog: false });

/** The player's car, added if it isn't there yet. */
export function addPlayer(id: number): Player {
  let player = others.get(id);
  if (!player) {
    player = {
      body: newCar(),
      input: parked(),
      car: '',
      setup: STAND_IN,
      colour: 0,
      drift: false,
      wanted: '',
      parts: null,
      placed: false,
      rig: null,
      shown: '',
      strips: skidStrips(),
    };
    others.set(id, player);
  }
  return player;
}

export function removePlayer(id: number): void {
  const player = others.get(id);
  if (!player) return;
  if (player.rig) dropOtherCar(player.rig);
  others.delete(id);
}

/** Sets a player's car, paint and look. A car whose model isn't here yet is fetched; until then it drives the one it had. */
export function choose(player: Player, id: string, colour: number, drift: boolean): void {
  player.colour = colour;
  player.drift = drift;
  if (id === player.car || id === player.wanted) return;
  player.wanted = id;
  carParts(id).then(
    (parts) => {
      if (player.wanted !== id) return;
      player.parts = parts;
      player.setup = carSetup(parts.spec, parts.shape);
      player.car = parts.spec.id;
    },
    (err: unknown) => {
      console.warn(err);
      if (player.wanted === id) player.wanted = player.car;
    },
  );
}

/** One physics step of every other car, each with its own driver's input. */
export function stepOthers(dt: number): void {
  for (const player of others.values()) if (player.placed) physicsStep(dt, player.input, player.body, player.setup);
}

/** For a car this screen only shows: its wheels turn and its tyres find the ground, as the physics would do. */
export function followGround(body: Car, setup: CarSetup, dt: number): void {
  const sinH = Math.sin(body.th);
  const cosH = Math.cos(body.th);
  for (let w = 0; w < 4; w++) {
    body.wheelRot[w] += body.omega[Math.min(w, 2)] * dt;
    const [right, forward] = setup.wheels[w];
    body.surf[w] = surfaceAt(body.x + cosH * right + sinH * forward, body.z - sinH * right + cosH * forward).kind;
  }
}

/**
 * Draws the other cars where they are now, building each one's car the first time and whenever it changes: a box in
 * its paint until its model is here. A car not on the track yet isn't drawn.
 */
export function showOthers(dt: number, stepped: boolean): void {
  for (const player of others.values()) {
    const colour = (CAR_COLOURS[player.colour] ?? CAR_COLOURS[0])[1];
    const look = `${player.parts ? player.car : 'box'}:${player.colour}:${player.drift}`;
    const rig = (player.rig ??= otherCarRig());
    if (player.shown !== look) {
      if (player.parts) buildOtherCar(rig, player.parts, colour, player.drift, player.setup);
      else buildStandInCar(rig, colour, player.setup);
      player.shown = look;
    }
    rig.root.visible = player.placed;
    if (!player.placed) continue;
    const { body, input } = player;
    if (!stepped) followGround(body, player.setup, dt);
    syncCarRig(rig, body, input.brake > 0.1 || input.hand, dt);
    tyreEffects(body, player.setup, input.gas, input.hand, player.strips, dt);
  }
}
