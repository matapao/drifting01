import {
  ACESFilmicToneMapping,
  BackSide,
  CanvasTexture,
  Color,
  DirectionalLight,
  Fog,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  RepeatWrapping,
  Scene,
  ShaderChunk,
  SphereGeometry,
  SRGBColorSpace,
  Vector3,
  WebGLRenderer,
} from 'three';
import { byId } from './dom';
import { clamp } from './math';

export const viewCanvas = byId<HTMLCanvasElement>('view');
export const isTouchDevice = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;

function createRenderer(): WebGLRenderer {
  try {
    return new WebGLRenderer({ canvas: viewCanvas, antialias: true, powerPreference: 'high-performance' });
  } catch (err) {
    byId('loadMsg').textContent = 'This browser could not start WebGL, which the game needs.';
    throw err;
  }
}

export const renderer = createRenderer();

/**
 * How much of the scene is drawn, from all of it (0) down to what an old phone, a TV's browser or a software renderer
 * keeps up with (3). `adaptQuality` steps between them by the time between frames, in each pane on its own:
 *   near   how far off trees are drawn in detail, as a share of the full distance (trees.ts)
 *   reach  how far off a tree is drawn at all, in metres
 *   thin   the share of the trees past THIN_FROM metres that are drawn: the forest further off gets sparser
 *   resort how much further than at the top the camera moves before the trees in view are sorted again
 *   smoke  the share of the tyre smoke that is made (effects.ts)
 */
export const TIERS = [
  { near: 1, reach: Infinity, thin: 1, resort: 1, smoke: 1 },
  { near: 0.6, reach: 900, thin: 1, resort: 1.5, smoke: 1 },
  { near: 0.3, reach: 600, thin: 0.5, resort: 2, smoke: 0.5 },
  { near: 0, reach: 350, thin: 0.3, resort: 3, smoke: 0.25 },
] as const;
export const THIN_FROM = 150;
/**
 * The tier drawn now. Every screen starts in the middle, at tier 1 and one pixel per CSS pixel, whatever it is: the game
 * never asks what device or graphics it runs on, and the first seconds of frames take it down or up from there.
 */
export const detail = { tier: 1 };
/** From tier 2 the HUD's panels are plain too, as in a pane: blurring the view behind them is a pass of its own. */
function setTier(tier: number): void {
  detail.tier = tier;
  document.body.classList.toggle('lean', tier >= 2);
}
setTier(detail.tier);

/** Anisotropic filtering keeps the ground sharp towards the horizon; past 8 samples it costs more than it shows. */
export const maxAnisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());

/**
 * How much of the screen the game's view has: all of it, or near enough, played on its own; a half or less in a pane
 * of a split screen, each pane its own frame (inside which innerWidth and innerHeight are the pane's, screen and
 * devicePixelRatio the whole screen's).
 */
export const view = { share: 1, pane: false };
function measureView(): void {
  view.share = Math.min(1, (innerWidth * innerHeight) / Math.max(1, screen.width * screen.height));
  view.pane = view.share <= 0.6;
  document.body.classList.toggle('pane', view.pane);
}
measureView();

/**
 * The sharpest the game renders: at most 1.75 pixels to a CSS pixel (1.5 on touch), and in a pane, fewer by the pane's
 * share of the screen, though not under one a CSS pixel where the screen has that many. Every pane draws the whole
 * scene again, and a pane is seen from as far off as the whole screen. `adaptQuality` comes down from here when
 * frames run slow.
 */
function sharpest(): number {
  const top = Math.min(devicePixelRatio || 1, isTouchDevice ? 1.5 : 1.75);
  return view.pane ? Math.max(Math.min(1, top), top * Math.sqrt(view.share)) : top;
}
let maxPixelRatio = sharpest();
renderer.setPixelRatio(Math.min(1, maxPixelRatio));
renderer.outputColorSpace = SRGBColorSpace;
renderer.toneMapping = ACESFilmicToneMapping;
renderer.toneMappingExposure = 1;

// Haze, as over a Norwegian valley on a clear autumn day: nothing in the first `near` metres, then the sky's colour
// takes over exponentially, a share of 1 - 1/e every `far` metres. Every material in the game uses it, so the track,
// the trees and the mountains 20 km off all sit in the same air. three's own fog is a ramp by depth; this is by
// distance, so the edges of a wide view aren't clearer than the middle.
ShaderChunk.fog_vertex = ShaderChunk.fog_vertex.replace('vFogDepth = - mvPosition.z;', 'vFogDepth = length( mvPosition.xyz );');
ShaderChunk.fog_fragment = ShaderChunk.fog_fragment.replace(
  'float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );',
  'float fogFactor = 1.0 - exp( - max( vFogDepth - fogNear, 0.0 ) / fogFar );',
);
// The setting is the one the pictures the track is modelled on share most: an early-summer day under high, bright
// cloud, the sun behind it, the light soft and the far hills a little hazy (see tools/reference/). Nothing casts a
// sharp shadow in that light, so there is no shadow map: the ground is darkened once, where the sky is hidden from it
// (under the trees, at the foot of the barriers: ground-shade.ts), and under the car (car-shadow.ts).

/** The sky at the horizon, which the haze fades to, and overhead where the cloud breaks. */
export const HORIZON = new Color(0xcbd4db);
const ZENITH = new Color(0x9fb3c6);
const haze = new Fog(HORIZON, 60, 7500);

/** The track, the cars and everything near them. */
export const scene = new Scene();
scene.fog = haze;
/**
 * The sky and the valley out to 20 km, drawn first with a camera of its own, so the near scene keeps all of the
 * depth buffer's precision.
 */
export const farScene = new Scene();
farScene.fog = haze;
farScene.background = HORIZON;

export const camera = new PerspectiveCamera(62, 1, 0.1, 1500);
const farCamera = new PerspectiveCamera(62, 1, 30, 45000);

/** Smooth value noise in two dimensions, a few octaves of it, for the clouds. */
function cloudNoise(x: number, y: number): number {
  const hash = (i: number, j: number) => {
    let h = Math.imul(i, 374761393) + Math.imul(j, 668265263) + 1442695041;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  const smooth = (px: number, py: number) => {
    const i = Math.floor(px);
    const j = Math.floor(py);
    const u = px - i;
    const v = py - j;
    const fu = u * u * (3 - 2 * u);
    const fv = v * v * (3 - 2 * v);
    const top = hash(i, j) + (hash(i + 1, j) - hash(i, j)) * fu;
    const bottom = hash(i, j + 1) + (hash(i + 1, j + 1) - hash(i, j + 1)) * fu;
    return top + (bottom - top) * fv;
  };
  let sum = 0;
  let weight = 0;
  for (let octave = 0, scale = 1, amp = 1; octave < 5; octave++, scale *= 2.03, amp *= 0.5) {
    sum += smooth(x * scale + octave * 17.1, y * scale - octave * 9.7) * amp;
    weight += amp;
  }
  return sum / weight;
}

/**
 * The sky, painted once onto a dome: a high layer of cloud over nearly all of it, bright where the sun is behind it
 * and greyer where it's thick, with a few pale breaks, sinking into the haze towards the horizon.
 */
function addSky(): void {
  const width = 768;
  const height = 384;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  const image = ctx.createImageData(width, height);
  const colour = new Color();
  const cloud = new Color();
  const lit = new Color(0xeceeef);
  const shade = new Color(0xaab3bb);
  const glow = new Color(0xfbf8f1);
  const look = new Vector3();
  for (let row = 0; row < height; row++) {
    // Rows run from overhead (the top of the canvas) to straight down, as the dome's texture is laid on.
    const theta = (row / (height - 1)) * Math.PI;
    for (let col = 0; col < width; col++) {
      const phi = (col / width) * Math.PI * 2;
      look.set(-Math.cos(phi) * Math.sin(theta), Math.cos(theta), Math.sin(phi) * Math.sin(theta));
      const up = Math.max(0, look.y);
      colour.copy(HORIZON).lerp(ZENITH, Math.pow(up, 0.6));
      const sunward = Math.max(0, look.dot(sunDirection));
      colour.lerp(glow, Math.pow(sunward, 8) * 0.15);
      if (up > 0.02) {
        // The cloud layer as a ceiling 2 km up, seen in perspective.
        const cx = (look.x / up) * 0.55;
        const cz = (look.z / up) * 0.55;
        const density = cloudNoise(cx, cz);
        const cover = clamp((density - 0.3) / 0.14, 0, 1);
        if (cover > 0) {
          const thick = clamp((density - 0.46) / 0.3, 0, 1);
          // Brightest round the hidden sun, where the layer is thin.
          cloud.copy(lit).lerp(shade, thick * 0.75).lerp(glow, Math.pow(sunward, 3) * 0.4 * (1 - thick * 0.6));
          // Far off, the clouds sink into the haze.
          colour.lerp(cloud, cover * Math.min(1, up * 5));
        }
      }
      colour.convertLinearToSRGB();
      const o = (row * width + col) * 4;
      image.data[o] = Math.round(Math.min(1, colour.r) * 255);
      image.data[o + 1] = Math.round(Math.min(1, colour.g) * 255);
      image.data[o + 2] = Math.round(Math.min(1, colour.b) * 255);
      image.data[o + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.wrapS = RepeatWrapping;
  const sky = new Mesh(new SphereGeometry(40000, 64, 32), new MeshBasicMaterial({ map: texture, side: BackSide, fog: false, depthWrite: false }));
  sky.renderOrder = -2;
  sky.frustumCulled = false;
  sky.onBeforeRender = () => sky.position.copy(camera.position);
  farScene.add(sky);
}

/** Towards the sun, from the ground: high in the south-west, behind the cloud. */
export const sunDirection = new Vector3(-0.45, 0.78, 0.42).normalize();

// Soft light: most of it from the whole bright sky, a little more from where the sun is behind the cloud, so shapes
// still read. Neither casts a shadow.
scene.add(new HemisphereLight(0xe9e8e3, 0x56604a, 2.15));
const sun = new DirectionalLight(0xfff4e6, 0.95);
sun.position.copy(sunDirection);
scene.add(sun, sun.target);
addSky();

/** Draws a frame: the far scene, then the near one over it with a fresh depth buffer. */
export function renderFrame(): void {
  farCamera.position.copy(camera.position);
  farCamera.quaternion.copy(camera.quaternion);
  if (farCamera.fov !== camera.fov || farCamera.aspect !== camera.aspect) {
    farCamera.fov = camera.fov;
    farCamera.aspect = camera.aspect;
    farCamera.updateProjectionMatrix();
  }
  renderer.autoClear = false;
  renderer.clear();
  renderer.render(farScene, farCamera);
  renderer.clearDepth();
  renderer.render(scene, camera);
}

/** What a step down took. */
type Lowered = '' | 'pixels' | 'detail' | 'both';
/** A frame's time at 60 fps, in milliseconds, and how far over it a second has to be to step down by more than one. */
const BUDGET = 1000 / 60;
const FAR_OVER = 2.5;

/** The last second of frames, gathered by `adaptQuality`. */
const quality = {
  frames: 0,
  time: 0,
  cpu: 0,
  /** The second's times between frames, for its median: one hitch (a shader compiled, a car's model in) doesn't make
   *  a second look far over budget when its other frames were on time. */
  gaps: new Float32Array(256),
  /** Seconds judged so far. */
  seconds: 0,
  /** Seconds in a row that were slow, and that were comfortably fast. */
  slow: 0,
  fast: 0,
  /** Seconds to wait before judging again: one after a change. The first second is judged as it comes, and its median
   *  shrugs off a frame held up while shaders compile. */
  settle: 0,
  /** The time between frames before the last step down, and what it took, to see whether it helped. */
  loweredFrom: 0,
  lowered: '' as Lowered,
  /** A step down of pixels, or of detail, didn't bring frames sooner: that isn't what holds them back, so it isn't
   *  tried again until frames are fast. With neither left, something else holds them back (a browser held to 30 fps
   *  on battery, say), and nothing is lowered. */
  held: { pixels: false, detail: false },
  /** Fast seconds in a row before a step up, and when the last step up was: a step up that frames can't keep up with
   *  makes the next one wait twice as long, so the game settles rather than going up and down for ever. */
  patience: 2,
  raisedAt: -Infinity,
};
/** For the first seconds a step up waits only one fast second, is bolder, and is judged by the very next one, so a
 *  screen that can do more gets there soon (a pane that came down while the others loaded, say), until a step up
 *  proves one too many. */
const EAGER_FOR = 12;
let eager = true;

/** With ?fps in the address, a corner readout of frames a second, the render scale, the tier and the main thread's work. */
const fpsReadout = new URLSearchParams(location.search).has('fps') ? document.body.appendChild(document.createElement('div')) : null;
if (fpsReadout) fpsReadout.style.cssText = 'position:fixed;left:8px;bottom:8px;z-index:99;font:12px monospace;color:#fff;background:#0008;padding:2px 6px;pointer-events:none';

/** One pixel per CSS pixel, or the screen's own where it has fewer: the sharpness kept while detail can still go. */
const comfortable = () => Math.min(1, maxPixelRatio);
const scaled = (ratio: number) => Math.round(ratio * 20) / 20;

/**
 * One step down: fewer pixels while there are more than one a CSS pixel, then less detail, then fewer pixels again,
 * to half the screen's at the least. When the main thread's own work is most of a frame, fewer pixels won't help
 * much, and detail goes first; and what didn't help last time (held) isn't tried. Frames far over their budget (a
 * software renderer, a slow phone) take both at once: the lowest tier, and pixels cut by as much as the frames are
 * over, so the floor is reached in a step or two rather than a staircase. What it took, or '' when there is nothing
 * left to take.
 */
function stepDown(interval: number, cpu: number, far: boolean): Lowered {
  const ratio = renderer.getPixelRatio();
  const keep = comfortable();
  const last = TIERS.length - 1;
  if (far && !quality.held.pixels && !quality.held.detail) {
    const next = Math.max(0.5, scaled(ratio * Math.sqrt((BUDGET * 1.2) / interval)));
    if (detail.tier === last && ratio - next < 0.04) return '';
    setTier(last);
    renderer.setPixelRatio(next);
    return 'both';
  }
  const busy = cpu > interval * 0.5;
  const canDetail = detail.tier < last && !quality.held.detail;
  const next = Math.max(ratio > keep + 0.01 && canDetail ? keep : 0.5, scaled(ratio * (interval > 40 ? 0.7 : 0.85)));
  const canPixels = ratio - next >= 0.04 && !quality.held.pixels;
  if (canDetail && (busy || !canPixels || ratio <= keep + 0.01)) {
    setTier(detail.tier + 1);
    return 'detail';
  }
  if (!canPixels) return '';
  renderer.setPixelRatio(next);
  return 'pixels';
}

/**
 * One step up, the way down taken back: pixels up to one a CSS pixel, then detail, then the sharpest; bolder in the
 * first seconds, while the screen is still finding its level.
 */
function stepUp(bold: boolean): boolean {
  const ratio = renderer.getPixelRatio();
  const keep = comfortable();
  const more = bold ? 1.4 : 1.1;
  if (ratio < keep - 0.01) renderer.setPixelRatio(Math.min(keep, scaled(ratio * more)));
  else if (detail.tier > 0) setTier(detail.tier - 1);
  else if (ratio < maxPixelRatio - 0.01) renderer.setPixelRatio(Math.min(maxPixelRatio, scaled(ratio * more)));
  else return false;
  return true;
}

/**
 * Keeps frames coming on time on whatever runs the game, from an old phone or a TV's browser to a desktop drawing four
 * panes. It goes by what the player sees, the time between frames, which counts everything: the GPU, the browser
 * putting the page on screen, and whatever else the machine is doing. Once a second: after two slow seconds (under 50
 * fps), or one far over budget, it takes a step down (stepDown), and after `patience` comfortably fast ones (one, in
 * the first seconds) a step back up. A step down that doesn't bring frames sooner isn't taken again until frames are
 * fast (held). `elapsed` is real time since the last frame, in seconds; `cpuMs` the main thread's work on it.
 * "A second" is at least three frames, so a screen drawing under one frame a second still adapts.
 */
export function adaptQuality(elapsed: number, cpuMs: number): void {
  // A gap of seconds is the page coming back from the background, not a frame.
  if (elapsed <= 0 || elapsed > 5) return;
  if (quality.frames < quality.gaps.length) quality.gaps[quality.frames] = elapsed * 1000;
  quality.frames++;
  quality.time += elapsed;
  quality.cpu += cpuMs;
  // A second, and at least three frames: a screen managing one frame a second is judged too, by more than one.
  if (quality.time < 1 || quality.frames < 3) return;
  const interval = (quality.time / quality.frames) * 1000;
  const kept = Math.min(quality.frames, quality.gaps.length);
  const median = quality.gaps.subarray(0, kept).sort()[kept >> 1];
  const cpu = quality.cpu / quality.frames;
  Object.assign(quality, { frames: 0, time: 0, cpu: 0 });
  quality.seconds++;
  const { held } = quality;
  if (fpsReadout)
    fpsReadout.textContent = `${Math.round(1000 / interval)} fps · ${renderer.getPixelRatio().toFixed(2)}× · tier ${detail.tier} · cpu ${cpu.toFixed(1)} ms${held.pixels && held.detail ? ' · held' : ''}`;
  if (quality.settle > 0) {
    quality.settle--;
    return;
  }
  if (quality.lowered) {
    if (interval > quality.loweredFrom * 0.9) {
      if (quality.lowered === 'both') held.pixels = held.detail = true;
      else held[quality.lowered] = true;
    }
    quality.lowered = '';
  }
  quality.slow = interval > 20 ? quality.slow + 1 : 0;
  quality.fast = interval < 17.5 ? quality.fast + 1 : 0;
  if (quality.fast) held.pixels = held.detail = false;
  let stepped = false;
  const early = eager && quality.seconds <= EAGER_FOR;
  // Two slow seconds make a step down; one far over budget, frame after frame, is enough.
  const far = median > BUDGET * FAR_OVER;
  if (quality.slow >= 2 || (quality.slow && far)) {
    quality.lowered = stepDown(interval, cpu, far);
    quality.loweredFrom = interval;
    stepped = quality.lowered !== '';
    // Down again soon after a step up: frames couldn't keep up with it, and the next one waits twice as long.
    if (stepped && quality.seconds - quality.raisedAt < 8) {
      quality.patience = Math.min(quality.patience * 2, 48);
      quality.raisedAt = -Infinity;
      eager = false;
    }
  } else if (quality.fast >= (early ? 1 : quality.patience)) {
    stepped = stepUp(early);
    if (stepped) quality.raisedAt = quality.seconds;
  }
  if (!stepped) return;
  quality.slow = quality.fast = 0;
  // Give a change a moment before judging it; in the first seconds a step up is judged by the next second, so a
  // screen that came down while the game (or the other panes) loaded is back up in a few seconds.
  quality.settle = early && !quality.lowered ? 0 : 1;
}

function resize(): void {
  const width = innerWidth;
  const height = innerHeight;
  // A pane that changes size changes how sharp it may be.
  measureView();
  maxPixelRatio = sharpest();
  if (renderer.getPixelRatio() > maxPixelRatio) renderer.setPixelRatio(maxPixelRatio);
  renderer.setSize(width, height, false);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();
