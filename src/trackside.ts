// What stands round the track besides its barriers, after Sogn Motorsportklubb's photos of the track without people
// in them (looked at only; nothing from them is in the game): the chain-link fence round the outside, and street lamps
// on tall poles just inside it. Where they stand is a choice for the game, by the rules below.

import {
  BoxGeometry,
  BufferGeometry,
  CanvasTexture,
  CylinderGeometry,
  DoubleSide,
  Float32BufferAttribute,
  InstancedMesh,
  type Material,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  RepeatWrapping,
  SRGBColorSpace,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { shadeLine, shadeSpot } from './ground-shade';
import { lerp } from './math';
import { scene } from './stage';
import { heightAt } from './terrain';
import { edgePoint, outerEdgePoint, stationAt, stationRange, type Vec2 } from './track';
import { PERIMETER_FENCES } from './track-data';

/** How far past the asphalt (and its widening) the fence runs, as tools/ground-from-osm.mjs routed it. */
const FENCE_OFF = 4.5;
/** Lamp posts stand this far apart along the fence, just inside it. */
const LAMP_SPACING = 64;

/** A chain-link mesh, tiling every half metre: galvanised wire in diamonds, open between. */
function chainLinkTexture(): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  ctx.strokeStyle = '#c4c9cc';
  ctx.lineWidth = 3;
  ctx.beginPath();
  for (const [x0, y0, x1, y1] of [[0, 0, 64, 64], [64, 0, 0, 64], [-32, 32, 32, 96], [32, -32, 96, 32], [32, -32, -32, 32], [96, 32, 32, 96]]) {
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
  }
  ctx.stroke();
  const texture = new CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

/** A box from `min` to `max` in a part's own frame, for merging. */
const part = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): BufferGeometry =>
  new BoxGeometry(x1 - x0, y1 - y0, z1 - z0).translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2).toNonIndexed();

/** Builds the fence and the lamps. */
export function addTrackside(): void {
  const steel = new MeshStandardMaterial({ color: 0x9aa1a5, roughness: 0.55, metalness: 0.25 });

  // The fence, and lamp posts just inside it.
  const wire = new MeshStandardMaterial({ map: chainLinkTexture(), alphaTest: 0.4, alphaToCoverage: true, roughness: 0.5, metalness: 0.2, side: DoubleSide });
  const posts: Vec2[] = [];
  const lamps: { at: Vec2; angle: number }[] = [];
  let sinceLamp = LAMP_SPACING / 2;
  for (const [a, b] of PERIMETER_FENCES) {
    const stations = stationRange(stationAt(a), stationAt(b)).filter((_, i) => i % 4 === 0);
    const line = stations.map((station) => outerEdgePoint(station, -1, FENCE_OFF));
    addFence(line, wire);
    shadeLine(line, 0.35, 0.16);
    spaced(line, 2.5, posts);
    for (let i = 1; i < stations.length; i++) {
      sinceLamp += Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]);
      if (sinceLamp < LAMP_SPACING) continue;
      sinceLamp = 0;
      const at = outerEdgePoint(stations[i], -1, FENCE_OFF - 0.4);
      lamps.push({ at, angle: facing(stations[i], at) });
      shadeSpot(at[0], at[1], 0.3, 0.3, 0, 0.35);
    }
  }
  const dummy = new Object3D();
  const instanced = (geometry: BufferGeometry, material: Material, count: number, place: (i: number) => void) => {
    const mesh = new InstancedMesh(geometry, material, count);
    for (let i = 0; i < count; i++) {
      dummy.rotation.set(0, 0, 0);
      place(i);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }
    scene.add(mesh);
  };
  instanced(new CylinderGeometry(0.03, 0.03, 1.9, 6).translate(0, 0.95, 0), steel, posts.length, (i) => dummy.position.set(posts[i][0], heightAt(...posts[i]), posts[i][1]));
  // A lamp: a tapered pole 8 m tall, an arm reaching out over the fence towards the track, and its head.
  const lamp = mergeGeometries([
    new CylinderGeometry(0.06, 0.1, 8, 8).translate(0, 4, 0).toNonIndexed(),
    part(-0.03, 7.85, -0.03, 0.03, 7.92, 1.4),
    part(-0.12, 7.78, 1.1, 0.12, 7.9, 1.65),
  ]);
  instanced(lamp, steel, lamps.length, (i) => {
    const { at, angle } = lamps[i];
    dummy.position.set(at[0], heightAt(...at) - 0.1, at[1]);
    dummy.rotation.y = angle;
  });
}

/** The turn about y that points a thing's +z from `at` towards the track's edge at `station`. */
function facing(station: number, at: Vec2): number {
  const [ex, ez] = edgePoint(station, -1);
  return Math.atan2(ex - at[0], ez - at[1]);
}

/** Points every `spacing` metres along a line. */
function spaced(line: Vec2[], spacing: number, out: Vec2[]): void {
  let carry = 0;
  for (let i = 1; i < line.length; i++) {
    const [ax, az] = line[i - 1];
    const [bx, bz] = line[i];
    const length = Math.hypot(bx - ax, bz - az);
    let at = carry;
    for (; at < length; at += spacing) out.push([lerp(ax, bx, at / length), lerp(az, bz, at / length)]);
    carry = at - length;
  }
}

/** A chain-link fence 1.8 m high along a line, its mesh tiling every half metre along and up. */
function addFence(line: Vec2[], material: Material): void {
  const positions: number[] = [];
  const uvs: number[] = [];
  let run = 0;
  for (let i = 0; i < line.length - 1; i++) {
    const [ax, az] = line[i];
    const [bx, bz] = line[i + 1];
    const ha = heightAt(ax, az);
    const hb = heightAt(bx, bz);
    const next = run + Math.hypot(bx - ax, bz - az);
    positions.push(ax, ha + 0.05, az, bx, hb + 0.05, bz, bx, hb + 1.85, bz, ax, ha + 0.05, az, bx, hb + 1.85, bz, ax, ha + 1.85, az);
    const [u0, u1, v1] = [run / 0.5, next / 0.5, 1.8 / 0.5];
    uvs.push(u0, 0, u1, 0, u1, v1, u0, 0, u1, v1, u0, v1);
    run = next;
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geometry.computeVertexNormals();
  const fence = new Mesh(geometry, material);
  scene.add(fence);
}
