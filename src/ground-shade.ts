// What darkens the ground under the cloud: no shadow thrown to one side, only the dark where part of the sky is hidden
// from it, in pools under the trees and along the foot of everything that stands by the track. Gathered while the
// world is built, then painted into the ground's texture once, so it costs nothing per frame.

import type { Vec2 } from './track';
import { ORIGIN_X, ORIGIN_Z, PAINT_SCALE } from './track-data';

interface Spot {
  x: number;
  z: number;
  /** Half its length along `heading`, and half its width across, in metres. */
  along: number;
  across: number;
  /** The way its length points, as a heading: 0 along +z, π/2 along +x. */
  heading: number;
  /** How much of the light it takes away at its middle, 0 to 1. */
  depth: number;
}

const spots: Spot[] = [];

/** A soft oval of shade, `along` by `across` metres from its middle, its length pointing along `heading`. */
export function shadeSpot(x: number, z: number, along: number, across: number, heading: number, depth: number): void {
  spots.push({ x, z, along, across, heading, depth });
}

/** Shade `width` metres wide along a line, as overlapping spots. */
export function shadeLine(line: readonly Vec2[], width: number, depth: number): void {
  const step = width * 0.6;
  let carry = 0;
  for (let i = 1; i < line.length; i++) {
    const [ax, az] = line[i - 1];
    const [bx, bz] = line[i];
    const length = Math.hypot(bx - ax, bz - az);
    let at = carry;
    for (; at < length; at += step) {
      const t = at / length;
      shadeSpot(ax + (bx - ax) * t, az + (bz - az) * t, width / 2, width / 2, 0, depth);
    }
    carry = at - length;
  }
}

/** A white-to-black soft dot for each depth in 32 steps, drawn once and stamped wherever that depth is wanted. */
const dots = new Map<number, HTMLCanvasElement>();
function dot(depth: number): HTMLCanvasElement {
  const level = Math.round(Math.min(1, Math.max(0, depth)) * 32);
  let canvas = dots.get(level);
  if (!canvas) {
    canvas = document.createElement('canvas');
    canvas.width = canvas.height = 64;
    const ctx = canvas.getContext('2d')!;
    const grey = (share: number) => {
      const v = Math.round((level / 32) * share * 255);
      return `rgb(${v},${v},${v})`;
    };
    const soft = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    soft.addColorStop(0, grey(1));
    soft.addColorStop(0.5, grey(0.7));
    soft.addColorStop(1, '#000');
    ctx.fillStyle = soft;
    ctx.fillRect(0, 0, 64, 64);
    dots.set(level, canvas);
  }
  return canvas;
}

/**
 * Darkens the ground's canvas by all the shade gathered so far, then forgets it. The spots are gathered on a layer of
 * their own first, keeping the deepest where they overlap, so a row of them along a rail reads as one even band and
 * two trees' pools don't darken the ground twice.
 */
export function paintShade(canvas: HTMLCanvasElement): void {
  const layer = document.createElement('canvas');
  layer.width = canvas.width;
  layer.height = canvas.height;
  const ctx = layer.getContext('2d')!;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, layer.width, layer.height);
  ctx.globalCompositeOperation = 'lighten';
  const scale = PAINT_SCALE;
  for (const { x, z, along, across, heading, depth } of spots) {
    // The canvas runs x right and z down, so a heading turns its length from the canvas's +y.
    ctx.setTransform(1, 0, 0, 1, (x + ORIGIN_X) * scale, (z + ORIGIN_Z) * scale);
    ctx.rotate(Math.PI / 2 - heading);
    ctx.scale(along * scale, across * scale);
    ctx.drawImage(dot(depth), -1, -1, 2, 2);
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  // Turn the gathered shade into a multiplier, white where the whole sky reaches, and darken the ground by it.
  ctx.globalCompositeOperation = 'difference';
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, layer.width, layer.height);
  const ground = canvas.getContext('2d')!;
  ground.save();
  ground.globalCompositeOperation = 'multiply';
  ground.drawImage(layer, 0, 0);
  ground.restore();
  layer.width = layer.height = 0;
  spots.length = 0;
}
