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
 * Integrated graphics of the kind laptops had from about 2015 (Intel HD, UHD and Iris, before Iris Xe), and software
 * renderers. They start at one pixel per CSS pixel, and `adaptResolution` takes them up from there while the menu is
 * up if frames come fast enough; everything else starts at the top and comes down if they don't.
 */
const modestGpu = (() => {
  const gl = renderer.getContext();
  const debug = gl.getExtension('WEBGL_debug_renderer_info');
  const name = String(gl.getParameter(debug ? debug.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
  return /Intel(?!.*(Iris\(R\) Xe|Iris Xe|Arc))|SwiftShader|llvmpipe|Software/i.test(name);
})();

/**
 * Anisotropic filtering keeps the ground sharp towards the horizon; past 8 samples it costs more than it shows, and an
 * older laptop's memory can't spare more than 4.
 */
export const maxAnisotropy = Math.min(modestGpu ? 4 : 8, renderer.capabilities.getMaxAnisotropy());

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
 * scene again, and a pane is seen from as far off as the whole screen. `adaptResolution` comes down from here when
 * frames run slow.
 */
function sharpest(): number {
  const top = Math.min(devicePixelRatio || 1, isTouchDevice ? 1.5 : 1.75);
  return view.pane ? Math.max(Math.min(1, top), top * Math.sqrt(view.share)) : top;
}
let maxPixelRatio = sharpest();
renderer.setPixelRatio(modestGpu ? Math.min(1, maxPixelRatio) : maxPixelRatio);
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

/** The last second of frames, gathered by `adaptResolution`. */
const quality = {
  frames: 0,
  time: 0,
  cpu: 0,
  /** Seconds in a row that were slow, and that were comfortably fast. */
  slow: 0,
  fast: 0,
  /** Seconds to wait before judging again: at the start, while everything loads, and after a change. */
  settle: 2,
  /** The time between frames before the last step down, to see whether it helped. */
  loweredFrom: 0,
  /** A step down didn't bring frames sooner: something else holds them back, so it isn't tried again for now. */
  futile: false,
};

/** With ?fps in the address, a corner readout of frames a second, the render scale and the main thread's work. */
const fpsReadout = new URLSearchParams(location.search).has('fps') ? document.body.appendChild(document.createElement('div')) : null;
if (fpsReadout) fpsReadout.style.cssText = 'position:fixed;left:8px;bottom:8px;z-index:99;font:12px monospace;color:#fff;background:#0008;padding:2px 6px;pointer-events:none';

/**
 * Keeps frames coming on time on slower or busy machines. It goes by what the player sees, the time between frames,
 * which counts everything: the GPU, the browser putting the page on screen, and whatever else the machine is doing.
 * Once a second: after two slow seconds (under 50 fps) it renders at a lower resolution, never below half the screen's
 * pixels, and after three comfortably fast ones it goes back up. If a step down doesn't bring frames sooner, something
 * else holds them back (a browser held to 30 fps on battery, say), and it stops lowering until frames are fast again.
 * `elapsed` is real time since the last frame, in seconds; `cpuMs` the main thread's work on it, for the readout.
 */
export function adaptResolution(elapsed: number, cpuMs: number): void {
  if (elapsed <= 0 || elapsed > 1) return;
  quality.frames++;
  quality.time += elapsed;
  quality.cpu += cpuMs;
  if (quality.time < 1) return;
  const interval = (quality.time / quality.frames) * 1000;
  const cpu = quality.cpu / quality.frames;
  const ratio = renderer.getPixelRatio();
  Object.assign(quality, { frames: 0, time: 0, cpu: 0 });
  if (fpsReadout) fpsReadout.textContent = `${Math.round(1000 / interval)} fps · ${ratio.toFixed(2)}× · cpu ${cpu.toFixed(1)} ms${quality.futile ? ' · held' : ''}`;
  if (quality.settle > 0) {
    quality.settle--;
    return;
  }
  if (quality.loweredFrom) {
    if (interval > quality.loweredFrom * 0.9) quality.futile = true;
    quality.loweredFrom = 0;
  }
  quality.slow = interval > 20 ? quality.slow + 1 : 0;
  quality.fast = interval < 17.5 ? quality.fast + 1 : 0;
  if (quality.fast) quality.futile = false;
  let next = ratio;
  if (quality.slow >= 2 && !quality.futile) next = ratio * (interval > 40 ? 0.7 : 0.85);
  else if (quality.fast >= 3) next = ratio * 1.1;
  next = Math.min(maxPixelRatio, Math.max(0.5, Math.round(next * 20) / 20));
  if (Math.abs(next - ratio) < 0.04) return;
  renderer.setPixelRatio(next);
  if (next < ratio) quality.loweredFrom = interval;
  quality.slow = quality.fast = 0;
  // Give the new size a moment before judging it.
  quality.settle = 1;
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
