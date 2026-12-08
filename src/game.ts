import { applySoundOption, playImpact, prepareEngine, startAudio, suspendAudio } from './audio';
import { shakeCamera, snapCamera } from './camera';
import { byId } from './dom';
import { skids } from './effects';
import { flashChainLost, formatTime, showToast } from './hud';
import { others } from './players';
import { viewCanvas } from './stage';
import { app, car, type Car, game, options, recordKey, store } from './state';
import { lapHeading, nearestOnTrack, track } from './track';
import { LAP_DIRECTION } from './track-data';

/**
 * The grid behind the start line: two abreast, the second of each row a little further back, so everyone on the front
 * row sees the other from the start. In metres: from the line to the front row, between rows, the stagger, and either
 * side of the centreline.
 */
const GRID = { front: 15, row: 8, stagger: 1.5, side: 2.1, places: 16 };

/** How close two cars may stand: each is two discs along its length, DISC either side of its middle, whose centres
 *  stay APART from any other car's. */
const DISC = 1.4;
const APART = 2.3;

/** Where a car is put: a station, a point and a heading. */
interface Spot {
  i: number;
  x: number;
  z: number;
  th: number;
}

/** The station `metres` before station i, the way the lap runs. */
function before(i: number, metres: number): number {
  const n = track.N;
  return (((i - Math.round(metres / track.step) * LAP_DIRECTION) % n) + n) % n;
}

/** A spot at station i, `lateral` metres to one side of the centreline but on the asphalt, facing the way the lap runs. */
function spotAt(i: number, lateral: number): Spot {
  const off = Math.sign(lateral) * Math.min(Math.abs(lateral), Math.max(0, track.HW[i] - 1.2));
  return { i, x: track.X[i] + track.NX[i] * off, z: track.Z[i] + track.NZ[i] * off, th: lapHeading(i) };
}

/** Place k on the grid, from 0 on the front row. */
function gridSpot(k: number): Spot {
  const second = k % 2;
  const metres = GRID.front + Math.floor(k / 2) * GRID.row + second * GRID.stagger;
  return spotAt(before(game.startIdx, metres), second ? -GRID.side : GRID.side);
}

/** Every car on the track but `body`: this screen's own and the other players' that are placed. */
function carsBut(body: Car): Car[] {
  const cars = body === car ? [] : [car];
  for (const other of others.values()) if (other.placed && other.body !== body) cars.push(other.body);
  return cars;
}

/** Whether a car at the spot would stand clear of all of these. */
function clearOf(spot: Spot, cars: readonly Car[]): boolean {
  const sx = Math.sin(spot.th) * DISC;
  const sz = Math.cos(spot.th) * DISC;
  for (const other of cars) {
    const ox = Math.sin(other.th) * DISC;
    const oz = Math.cos(other.th) * DISC;
    for (const a of [-1, 1]) {
      for (const b of [-1, 1]) {
        if (Math.hypot(spot.x + a * sx - other.x - b * ox, spot.z + a * sz - other.z - b * oz) < APART) return false;
      }
    }
  }
  return true;
}

/**
 * Puts a car on the track, stopped, where no other car stands: on the grid before the start line, in the place of the
 * player driving it (P1 on pole, P2 beside it, and so on) or the first free one from the front; or back on the track
 * where it is, on the centreline or beside it, or further back. Returns the station. Every screen shows a player's car
 * in the same place: the screen that runs the game puts it there from the cars it has, and sends it to the others.
 */
export function placeCar(body: Car, toGrid: boolean, player: number): number {
  const cars = carsBut(body);
  let spot: Spot | undefined;
  if (toGrid) {
    const own = gridSpot((((player - 1) % GRID.places) + GRID.places) % GRID.places);
    if (clearOf(own, cars)) spot = own;
    for (let k = 0; k < GRID.places && !spot; k++) {
      const place = gridSpot(k);
      if (clearOf(place, cars)) spot = place;
    }
    spot ??= own;
  } else {
    const at = nearestOnTrack(body.x, body.z).i;
    for (let back = 0; back <= 42 && !spot; back += 6) {
      for (const lateral of [0, GRID.side, -GRID.side]) {
        const place = spotAt(before(at, back), lateral);
        if (clearOf(place, cars)) {
          spot = place;
          break;
        }
      }
    }
    spot ??= spotAt(at, 0);
  }
  body.x = spot.x;
  body.z = spot.z;
  body.th = spot.th;
  body.vx = body.vz = body.r = body.delta = 0;
  body.gear = 1;
  body.spin = 0;
  body.boost = body.spool = 0;
  body.omega.fill(0);
  body.axb = 0;
  body.ayb = 0;
  return spot.i;
}

/** Puts the driven car back on the track, clear of the other cars: near where it is, or on the grid before the start line. */
export function respawn(toGrid = false): void {
  game.idx = placeCar(car, toGrid, app.player);
  car.spawn = ++game.spawns;
  game.toGrid = toGrid;
  if (game.chain) dropChain('Chain lost');
  if (!toGrid) {
    game.lapValid = false;
    showToast('Back on track', true);
  }
  for (let w = 0; w < 4; w++) skids.lift(w);
  snapCamera();
}

/** Tracks progress round the lap. A lap only counts if both sectors were passed on the way. */
export function updateLap(): void {
  const n = track.N;
  const prevIdx = game.idx;
  const nearest = nearestOnTrack(car.x, car.z, prevIdx, 70);
  game.idx = nearest.i;
  game.lat = nearest.lat;

  // Stations past the start line, counted the way the lap runs.
  const fromStart = (i: number) => ((i - game.startIdx) * LAP_DIRECTION + n) % n;
  const before = fromStart(prevIdx);
  const after = fromStart(nearest.i);
  if (after > n * 0.3 && after < n * 0.45) game.sec[0] = true;
  if (after > n * 0.62 && after < n * 0.8 && game.sec[0]) game.sec[1] = true;

  if (before > n * 0.9 && after < n * 0.1) {
    if (game.lapStart === null) {
      game.lapStart = game.now;
      game.sec = [false, false];
      game.lapScore = 0;
      game.lapValid = true;
      showToast('Timing started');
    } else if (game.sec[0] && game.sec[1]) {
      if (game.chain) bankChain();
      const time = game.now - game.lapStart;
      game.last = time;
      const valid = game.lapValid;
      if (valid && (game.best === null || time < game.best)) {
        game.best = time;
        store.set(recordKey('lap', options.car), time);
      }
      if (game.bestScore === null || game.lapScore > game.bestScore) {
        game.bestScore = Math.round(game.lapScore);
        store.set(recordKey('score', options.car), game.bestScore);
      }
      showToast(`Lap ${game.lap}  ${formatTime(time)}  ·  ${Math.round(game.lapScore)} pts${valid ? '' : '  (reset used)'}`);
      game.lap++;
      game.lapStart = game.now;
      game.sec = [false, false];
      game.lapScore = 0;
      game.lapValid = true;
    }
  }
}

/** Runs the drift chain: points grow with angle and speed, and the multiplier with time held. */
export function updateScoring(dt: number): void {
  const sinH = Math.sin(car.th);
  const cosH = Math.cos(car.th);
  const vForward = car.vx * sinH + car.vz * cosH;
  const vRight = car.vx * cosH - car.vz * sinH;
  const speed = Math.hypot(car.vx, car.vz);
  const angle = speed > 2 ? (Math.abs(Math.atan2(vRight, vForward)) * 180) / Math.PI : 0;
  game.angle = angle;

  const pavedWheels = car.surf.filter((surface) => surface === 'tarmac' || surface === 'kerb').length;
  const drifting = speed > 7 && angle > 9 && angle < 115 && vForward > 0 && pavedWheels >= 2;

  if (car.impact > 3.2) {
    if (game.chain) dropChain('Wall. Chain lost');
    shakeCamera(Math.min(1, car.impact / 10));
    playImpact(car.impact, car.hitKind);
  }
  car.impact = 0;

  game.offT = pavedWheels === 0 ? game.offT + dt : 0;
  if (game.chain && game.offT > 0.45) dropChain('Off the asphalt. Chain lost');

  if (drifting) {
    game.chain ??= { pts: 0, t: 0, idle: 0, mult: 1 };
    const chain = game.chain;
    chain.t += dt;
    chain.idle = 0;
    chain.mult = Math.min(5, 1 + Math.floor(chain.t / 1.6));
    chain.pts += (angle - 6) * speed * dt * 0.9 * chain.mult;
  } else if (game.chain) {
    game.chain.idle += dt;
    if (game.chain.idle > 0.85) bankChain();
  }
}

function bankChain(): void {
  const points = Math.round(game.chain!.pts);
  game.chain = null;
  if (points > 0) {
    game.lapScore += points;
    showToast(`+${points}`);
  }
}

function dropChain(message: string): void {
  game.chain = null;
  flashChainLost();
  showToast(message, true);
}

/** A new car starts a new session: back to the grid, timing cleared, and that car's own records. */
export function resetSession(): void {
  game.lap = 1;
  game.lapStart = null;
  game.last = null;
  game.lapScore = 0;
  game.chain = null;
  game.lapValid = true;
  game.sec = [false, false];
  game.best = store.get<number | null>(recordKey('lap', options.car), null);
  game.bestScore = store.get<number | null>(recordKey('score', options.car), null);
  app.started = false;
  prepareEngine(options.car);
  respawn(true);
}

export function startOrResume(): void {
  startAudio();
  applySoundOption();
  if (app.mode === 'menu' && !app.started) {
    respawn(true);
    app.started = true;
  }
  app.mode = 'play';
  document.body.classList.add('playing');
  byId('menu').hidden = true;
  byId('hud').hidden = false;
  byId('btnStart').textContent = 'Resume';
  viewCanvas.focus();
}

export function togglePause(): void {
  if (app.mode === 'play') {
    app.mode = 'menu';
    document.body.classList.remove('playing');
    byId('menu').hidden = false;
    byId('hud').hidden = true;
    suspendAudio();
  } else if (app.started) {
    startOrResume();
  }
}
