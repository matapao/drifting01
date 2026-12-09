import groundMapUrl from './assets/ground-map.png';
import { updateAudio } from './audio';
import { updateCamera } from './camera';
import { buildCar, CAR_COLOURS, syncCar } from './car-model';
import { DEFAULT_CAR } from './cars';
import { byId } from './dom';
import { updateEffects, updateSmoke } from './effects';
import { resetSession, respawn, togglePause, updateLap, updateScoring } from './game';
import { buildMask, paintGround, solidAt, surfaceAt } from './ground';
import { buildMinimap, updateHud } from './hud';
import { followDriven, sim, stepWorld } from './hooks';
import { bindKeyboard, bindTouch, readControls } from './input';
import { initMenu, selectCar } from './menu';
import { physicsStep, PHYSICS_STEP } from './physics';
import { showOthers } from './players';
import { adaptQuality, camera, detail, farScene, renderer, renderFrame, scene } from './stage';
import { app, car, controls, game, options } from './state';
import { track } from './track';
import { heightAt } from './terrain';
import { START_LINE_CP } from './track-data';
import { loadValley } from './valley';
import { cullScenery } from './trees';
import { buildWorld } from './world';

declare global {
  interface Window {
    /** Debug handle, for poking at a running game from the console. */
    __drift: {
      st: typeof car;
      game: typeof game;
      TRK: typeof track;
      input: typeof controls;
      physicsStep: typeof physicsStep;
      respawn: typeof respawn;
      surfaceAt: typeof surfaceAt;
      solidAt: typeof solidAt;
      view: {
        renderer: typeof renderer;
        scene: typeof scene;
        camera: typeof camera;
        farScene: typeof farScene;
        render: typeof renderFrame;
        cullScenery: typeof cullScenery;
        selectCar: typeof selectCar;
        /** The quality tier drawn now (stage.ts). */
        detail: typeof detail;
      };
    };
  }
}

const MAX_STEPS_PER_FRAME = 14;

const loadMsg = byId('loadMsg');
let lastFrame = performance.now();
let accumulator = 0;

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    // Its pixels are read back. A page served from another origin than the game's files, such as a sandboxed frame,
    // can only read them when the image comes with CORS.
    image.crossOrigin = 'anonymous';
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('ground-map.png did not load'));
    image.src = url;
  });
}

function frame(now: number): void {
  const workStart = performance.now();
  const elapsed = (now - lastFrame) / 1e3;
  const dt = Math.min(0.05, elapsed);
  lastFrame = now;

  if (app.mode === 'play') {
    // Unless something outside the game reads the keys and steps the cars (its hooks), the game does.
    if (!sim.sampling) readControls(dt);
    if (sim.simulating && !sim.driven) {
      accumulator += dt;
      let steps = 0;
      while (accumulator >= PHYSICS_STEP && steps < MAX_STEPS_PER_FRAME) {
        stepWorld(PHYSICS_STEP, controls);
        accumulator -= PHYSICS_STEP;
        steps++;
      }
      if (steps === MAX_STEPS_PER_FRAME) accumulator = 0;
    }
    game.now += dt;
    updateLap();
    updateScoring(dt);
    showOthers(dt, sim.simulating);
    followDriven(dt);
    syncCar(dt);
    updateEffects(dt);
    updateCamera(dt);
    updateHud(dt);
  } else {
    // Slow orbit behind the menu.
    const orbit = now * 12e-5;
    showOthers(dt, sim.simulating);
    followDriven(dt);
    syncCar(dt);
    updateSmoke(dt);
    const ground = heightAt(car.x, car.z);
    camera.position.set(car.x + Math.cos(orbit) * 9, ground + 3.2, car.z + Math.sin(orbit) * 9);
    camera.lookAt(car.x, ground + 0.8, car.z);
    updateAudio(dt);
  }

  cullScenery(camera);
  renderFrame();
  adaptQuality(elapsed, performance.now() - workStart);
  requestAnimationFrame(frame);
}

async function boot(): Promise<void> {
  initMenu();
  bindTouch();
  loadMsg.textContent = 'Painting the track…';

  const [groundMap, valley] = await Promise.all([loadImage(groundMapUrl), loadValley()]);
  buildMask(groundMap);
  game.startIdx = track.idxOfCP(START_LINE_CP);
  buildWorld(paintGround(groundMap), valley);
  buildMinimap();

  loadMsg.textContent = 'Loading the car…';
  // If the saved car won't load, the default one may. If neither does, the menu says so, and a box with the default
  // car's physics stands in until a car that loads is picked.
  if (!(await selectCar(options.car)) && !(await selectCar(DEFAULT_CAR.id))) {
    buildCar((CAR_COLOURS[options.color] ?? CAR_COLOURS[0])[1]);
    resetSession();
  }
  loadMsg.textContent = `Lap ${Math.round(track.length)} m.`;

  window.__drift = {
    st: car,
    game,
    TRK: track,
    input: controls,
    physicsStep,
    respawn,
    surfaceAt,
    solidAt,
    view: { renderer, scene, camera, farScene, render: renderFrame, cullScenery, selectCar, detail },
  };
  sim.ready = true;
  // The first frame's time counts from here, not from the page starting to load.
  lastFrame = performance.now();
  requestAnimationFrame(frame);
}

bindKeyboard();

document.addEventListener('visibilitychange', () => {
  if (document.hidden && app.mode === 'play') togglePause();
});

boot().catch((err: Error) => {
  console.error(err);
  loadMsg.textContent = 'Loading failed: ' + err.message;
});
