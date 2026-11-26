// Live instruments for the cabins made in code: dial faces drawn here, with no maker's marks, and needles that
// follow the engine's revs and the road speed.

import {
  CanvasTexture,
  CircleGeometry,
  Group,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Shape,
  ShapeGeometry,
  SRGBColorSpace,
  Vector3,
} from 'three';
import type { Gauge } from './car-cabin';
import { carEnv } from './car-finish';

/** Needles sweep three quarters of a turn, clockwise from down on the left. */
const START = (225 * Math.PI) / 180;
const SWEEP = (270 * Math.PI) / 180;
const TOP_SPEED = 260;
const FONT = '"Saira Semi Condensed", "Arial Narrow", Arial, sans-serif';

/** A dial's face: ticks, numbers and, on a rev counter, the red zone from the redline up. */
function dialFace(reads: Gauge['reads'], redline: number): CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const c = size / 2;
  ctx.fillStyle = '#0c0d0f';
  ctx.beginPath();
  ctx.arc(c, c, c, 0, Math.PI * 2);
  ctx.fill();
  const top = reads === 'rpm' ? Math.ceil((redline + 500) / 1000) : TOP_SPEED;
  const at = (f: number, r: number): [number, number] => [c + r * Math.cos(START - f * SWEEP), c - r * Math.sin(START - f * SWEEP)];
  if (reads === 'rpm') {
    ctx.strokeStyle = '#d9271c';
    ctx.lineWidth = 14;
    ctx.beginPath();
    ctx.arc(c, c, c - 22, -(START - (redline / 1000 / top) * SWEEP), -(START - SWEEP));
    ctx.stroke();
  }
  const majors = reads === 'rpm' ? top : top / 20;
  ctx.fillStyle = ctx.strokeStyle = '#eceae4';
  ctx.font = `600 ${reads === 'rpm' ? 34 : 26}px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let k = 0; k <= majors * 2; k++) {
    const f = k / (majors * 2);
    const major = k % 2 === 0;
    const [x0, y0] = at(f, c - 12);
    const [x1, y1] = at(f, c - (major ? 34 : 24));
    ctx.lineWidth = major ? 5 : 3;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
    if (major && (reads === 'rpm' || k % 4 === 0)) {
      const [tx, ty] = at(f, c - 58);
      ctx.fillText(String(reads === 'rpm' ? k / 2 : (k / 2) * 20), tx, ty);
    }
  }
  ctx.font = `600 18px ${FONT}`;
  ctx.fillText(reads === 'rpm' ? 'x1000 r/min' : 'km/h', c, c + 34);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

export interface Dials {
  group: Group;
  update(rpm: number, kmh: number): void;
  dispose(): void;
}

/** Faces and needles for the gauges a cabin asks for, lit from behind so they read in the shade of the roof. */
export function makeDials(gauges: Gauge[], redline: number): Dials {
  const group = new Group();
  const faces = new Map<Gauge['reads'], CanvasTexture>();
  const owned: { dispose(): void }[] = [];
  const needleShape = new Shape();
  needleShape.moveTo(-0.0035, -0.012);
  needleShape.lineTo(0.0035, -0.012);
  needleShape.lineTo(0.0008, 0.84);
  needleShape.lineTo(-0.0008, 0.84);
  needleShape.closePath();
  const needleGeometry = new ShapeGeometry(needleShape);
  const capGeometry = new CircleGeometry(0.09, 16);
  const faceGeometry = new CircleGeometry(1, 40);
  const needleMaterial = new MeshStandardMaterial({ color: 0xff5a1f, emissive: 0xff4a10, emissiveIntensity: 0.9, roughness: 0.4 });
  const capMaterial = new MeshStandardMaterial({ color: 0x1a1b1d, roughness: 0.3, metalness: 0.6, envMap: carEnv });
  owned.push(needleGeometry, capGeometry, faceGeometry, needleMaterial, capMaterial);
  const needles: { needle: Mesh; reads: Gauge['reads'] }[] = [];
  for (const gauge of gauges) {
    let texture = faces.get(gauge.reads);
    if (!texture) {
      texture = dialFace(gauge.reads, redline);
      faces.set(gauge.reads, texture);
      owned.push(texture);
    }
    const faceMaterial = new MeshStandardMaterial({ map: texture, emissiveMap: texture, emissive: 0xffffff, emissiveIntensity: 0.5, roughness: 0.35 });
    owned.push(faceMaterial);
    // The dial's own frame: z out of its face, y up it.
    const z = new Vector3(...gauge.face).normalize();
    const x = new Vector3(...gauge.up).cross(z).normalize();
    const y = z.clone().cross(x);
    const dial = new Group();
    dial.matrixAutoUpdate = false;
    dial.matrix.copy(new Matrix4().makeBasis(x, y, z).setPosition(...gauge.centre).scale(new Vector3(gauge.radius, gauge.radius, gauge.radius)));
    const face = new Mesh(faceGeometry, faceMaterial);
    const needle = new Mesh(needleGeometry, needleMaterial);
    needle.position.z = 0.04;
    const cap = new Mesh(capGeometry, capMaterial);
    cap.position.z = 0.06;
    dial.add(face, needle, cap);
    group.add(dial);
    needles.push({ needle, reads: gauge.reads });
  }
  const tachTop = Math.ceil((redline + 500) / 1000) * 1000;
  return {
    group,
    update(rpm, kmh) {
      for (const { needle, reads } of needles) {
        const f = reads === 'rpm' ? rpm / tachTop : kmh / TOP_SPEED;
        needle.rotation.z = START - Math.PI / 2 - Math.min(1, Math.max(0, f)) * SWEEP;
      }
    },
    dispose: () => owned.forEach((thing) => thing.dispose()),
  };
}
