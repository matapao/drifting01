// The cars' materials: what each finish the packer sorts triangles into looks like, and the sky they reflect.
// Every build shares these; the paint is made per build, in its colour and livery (car-style.ts).

import {
  BackSide,
  BufferAttribute,
  Color,
  DoubleSide,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  type MeshStandardMaterialParameters,
  PMREMGenerator,
  Scene,
  SphereGeometry,
  type Texture,
  Vector3,
} from 'three';
import type { Finish } from './car-pack';
import { renderer } from './stage';

/** The sun's direction, as the stage lights it. */
const SUN = new Vector3(-0.45, 0.78, 0.42).normalize();

/**
 * What the cars reflect: a pale sky that deepens overhead and brightens round the sun, over a ragged band of
 * dark trees and the grey of the road. Only the cars use it, so the rest of the world keeps its own light.
 */
function carEnvironment(): Texture {
  const room = new Scene();
  const dome = new SphereGeometry(10, 64, 32);
  const position = dome.attributes.position;
  const colours = new Float32Array(position.count * 3);
  const [ground, trees, horizon, zenith] = [0x3e423d, 0x18211a, 0xc4ced6, 0x5a88b8].map((hex) => new Color(hex));
  const c = new Color();
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i) / 10;
    const y = position.getY(i) / 10;
    const z = position.getZ(i) / 10;
    const around = Math.atan2(z, x);
    const treeline = 0.07 + 0.035 * Math.sin(around * 5) + 0.02 * Math.sin(around * 13 + 1);
    if (y < -0.01) c.copy(ground);
    else if (y < treeline) c.copy(trees);
    else c.lerpColors(horizon, zenith, Math.pow((y - treeline) / (1 - treeline), 0.6));
    // Brighter towards the sun.
    const glow = Math.max(0, x * SUN.x + y * SUN.y + z * SUN.z);
    if (y > treeline) c.multiplyScalar(1 + 0.6 * glow ** 6);
    colours.set([c.r, c.g, c.b], i * 3);
  }
  dome.setAttribute('color', new BufferAttribute(colours, 3));
  room.add(new Mesh(dome, new MeshBasicMaterial({ vertexColors: true, side: BackSide })));
  const sun = new Mesh(new SphereGeometry(0.45, 16, 8), new MeshBasicMaterial({ color: new Color(1, 0.95, 0.85).multiplyScalar(40) }));
  sun.position.copy(SUN).multiplyScalar(9);
  room.add(sun);
  const pmrem = new PMREMGenerator(renderer);
  const env = pmrem.fromScene(room, 0.025).texture;
  pmrem.dispose();
  return env;
}

export const carEnv = carEnvironment();

const finish = (parameters: MeshStandardMaterialParameters) => new MeshStandardMaterial({ envMap: carEnv, ...parameters });

/**
 * Rubber with a tread: two grooves round the middle and sipes across the shoulders, darker and duller than
 * the rubber. Worked out from where each point sits on the wheel, whose mesh is centred on its axle (along x).
 */
function tyreFinish(): MeshStandardMaterial {
  const material = finish({ color: 0x151515, roughness: 0.86, envMapIntensity: 0.35, side: DoubleSide });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vTyrePos;\nvarying vec3 vTyreNormal;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvTyrePos = position;\nvTyreNormal = normal;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vTyrePos;\nvarying vec3 vTyreNormal;')
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
  vec3 tn = normalize(vTyreNormal);
  float tread = 1.0 - smoothstep(0.3, 0.55, abs(tn.x));
  float across = abs(vTyrePos.x);
  float grooves = max(1.0 - smoothstep(0.004, 0.007, abs(across - 0.028)), 1.0 - smoothstep(0.004, 0.007, abs(across - 0.068)));
  float around = atan(vTyrePos.y, vTyrePos.z) * 28.6479;
  float sipes = step(0.082, across) * (1.0 - smoothstep(0.08, 0.2, abs(fract(around) - 0.5)));
  float cut = max(grooves, sipes) * tread;
  // The sidewall's face is smoother than the tread, with a dull band towards the rim.
  float side = smoothstep(0.55, 0.85, abs(tn.x));
  diffuseColor.rgb *= 1.0 - 0.6 * cut;
  roughnessFactor = mix(roughnessFactor, 1.0, cut);
  roughnessFactor = mix(roughnessFactor, 0.72, side);`,
      );
  };
  material.customProgramCacheKey = () => 'car-tyre';
  return material;
}

const glass = finish({ color: 0x0b1116, transparent: true, opacity: 0.5, roughness: 0.03, metalness: 0.6, envMapIntensity: 1.4, depthWrite: false, side: DoubleSide });

/**
 * Finishes for the packed cars, shared by every build. Paint is made per build, in the chosen colour. Lamps, plates
 * and brightwork show both faces, as the models' own materials do: some models have a lamp drawn inside out.
 */
export const FINISHES: Record<Exclude<Finish, 'paint' | 'paint2'>, MeshStandardMaterial> = {
  glass,
  // A lamp's clear cover: a faint tint and the sky in it, so the colours under it keep their depth.
  lamp: finish({ color: 0x0b0e10, transparent: true, opacity: 0.22, roughness: 0.02, metalness: 0.6, envMapIntensity: 1.5, depthWrite: false }),
  tyre: tyreFinish(),
  rim: finish({ color: 0xc4c8cc, roughness: 0.22, metalness: 0.92 }),
  chrome: finish({ color: 0xe8e9ea, roughness: 0.06, metalness: 1, side: DoubleSide }),
  trim: finish({ color: 0x0b0c0d, roughness: 0.18, envMapIntensity: 0.9, side: DoubleSide }),
  plastic: finish({ color: 0x1a1b1d, roughness: 0.72, envMapIntensity: 0.5, side: DoubleSide }),
  metal: finish({ color: 0x777b80, roughness: 0.4, metalness: 0.75, side: DoubleSide }),
  carbon: finish({ color: 0x1b1d20, roughness: 0.22, metalness: 0.3, side: DoubleSide }),
  light: finish({ color: 0xe9ecee, emissive: 0xfff6e0, emissiveIntensity: 0.25, roughness: 0.16, metalness: 0.35, side: DoubleSide }),
  tail: finish({ color: 0x9a130f, emissive: 0xff2a1a, emissiveIntensity: 0.35, roughness: 0.12, metalness: 0.2, side: DoubleSide }),
  signal: finish({ color: 0xd9861f, emissive: 0xff8a1a, emissiveIntensity: 0.18, roughness: 0.12, metalness: 0.2, side: DoubleSide }),
  disc: finish({ color: 0x7a7d82, roughness: 0.38, metalness: 0.85 }),
  caliper: finish({ color: 0xb8291e, roughness: 0.32 }),
  interior: finish({ color: 0x3a3c41, roughness: 0.82, envMapIntensity: 0.7, side: DoubleSide }),
  // Wine red velour, as the eighties' Japanese saloons had their seats and door cards.
  velour: finish({ color: 0x4d1828, roughness: 0.92, envMapIntensity: 0.35, side: DoubleSide }),
  cage: finish({ color: 0x8e9296, roughness: 0.35, metalness: 0.6, side: DoubleSide }),
  plate: finish({ color: 0xe9e7df, roughness: 0.45, side: DoubleSide }),
  red: finish({ color: 0xc0261d, roughness: 0.35, side: DoubleSide }),
  bronze: finish({ color: 0x8a6034, roughness: 0.28, metalness: 0.85 }),
};
