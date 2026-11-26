// The car's shadow under a cloudy sky: no sharp outline thrown to one side, only the dark under the body where the sky
// can't reach, deepest in the middle and under the tyres, and a soft fringe round the body's footprint. A flat plane on
// the ground, painted to each car's size, that multiplies whatever is drawn under it, so the asphalt, the rubber and
// the kerbs all darken alike.

import { CanvasTexture, CustomBlending, LinearFilter, Mesh, MeshBasicMaterial, PlaneGeometry, SrcColorFactor, SRGBColorSpace, ZeroFactor } from 'three';
import { lerp } from './math';
import { CAR, type CarSetup } from './physics';

/** How far past the body the shade reaches, in metres. */
const SPILL = 0.42;
/** The light left on the ground at the body's edge, in the middle under it, and under a tyre. */
const AT_EDGE = 0.62;
const UNDER = 0.42;
const UNDER_TYRE = 0.6;
/** The footprint's rounded corners, in metres. */
const CORNER = 0.35;

const smooth = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

/** A shadow for a car, the driven one unless told, to add to its root: on the ground, its +z forward and +x to the right. */
export function carShadow(setup: CarSetup = CAR): Mesh<PlaneGeometry, MeshBasicMaterial> {
  const bodyHalfWidth = setup.hw / 0.95;
  const halfWidth = bodyHalfWidth + SPILL;
  const front = setup.nose + SPILL;
  const back = setup.tail + SPILL;
  const length = front + back;
  const middle = (setup.nose - setup.tail) / 2;
  const bodyHalfLength = (setup.nose + setup.tail) / 2;

  // Worked out for each pixel, in metres: x across the car, rows from the tail (the plane's far edge as laid down).
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = Math.round((128 * length) / (2 * halfWidth));
  const ctx = canvas.getContext('2d')!;
  const image = ctx.createImageData(canvas.width, canvas.height);
  for (let row = 0; row < canvas.height; row++) {
    const z = -back + ((row + 0.5) / canvas.height) * length;
    for (let column = 0; column < canvas.width; column++) {
      const x = -halfWidth + ((column + 0.5) / canvas.width) * 2 * halfWidth;
      // How far outside the footprint, a rectangle with rounded corners; negative inside it.
      const qx = Math.abs(x) - (bodyHalfWidth - CORNER);
      const qz = Math.abs(z - middle) - (bodyHalfLength - CORNER);
      const outside = Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qz), 0) - CORNER;
      let light = outside > 0 ? lerp(AT_EDGE, 1, smooth(outside / SPILL)) : lerp(AT_EDGE, UNDER, smooth(-outside / 0.6));
      for (const [right, forward] of setup.wheels) {
        light *= lerp(UNDER_TYRE, 1, smooth(Math.hypot((x - right) / 0.32, (z - forward) / 0.48)));
      }
      const o = (row * canvas.width + column) * 4;
      image.data[o] = image.data[o + 1] = image.data[o + 2] = Math.round(light * 255);
      image.data[o + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);

  const texture = new CanvasTexture(canvas);
  // Read back as painted, so the frame is multiplied by the grey on the canvas.
  texture.colorSpace = SRGBColorSpace;
  // No smaller copies: seen low across the ground they'd average the dark middle into the white edge, and the plane's
  // outline would show. A soft gradient doesn't shimmer without them.
  texture.generateMipmaps = false;
  texture.minFilter = LinearFilter;
  // Laid flat, the plane's top edge (the canvas's first row) points to -z: the tail.
  const geometry = new PlaneGeometry(2 * halfWidth, length).rotateX(-Math.PI / 2).translate(0, 0.03, (front - back) / 2);
  const material = new MeshBasicMaterial({
    map: texture,
    // The frame under it times the painted grey: white leaves it alone.
    blending: CustomBlending,
    blendSrc: ZeroFactor,
    blendDst: SrcColorFactor,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
    toneMapped: false,
    fog: false,
  });
  const shadow = new Mesh(geometry, material);
  // After the ground and the car, before the smoke and skid marks.
  shadow.renderOrder = 1;
  shadow.addEventListener('removed', () => {
    geometry.dispose();
    material.dispose();
    texture.dispose();
  });
  return shadow;
}
