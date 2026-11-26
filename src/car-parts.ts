// Building blocks for cars modelled in code: a few vector helpers, and Part, which gathers triangles by finish and
// packs them like the downloaded cars. Car space as everywhere: metres, x to the car's left, y up, z forward.

import { BufferGeometry, Float32BufferAttribute, ShapeUtils, Vector2 } from 'three';
import { mergeVertices, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Finish, PackedMesh } from './car-pack';

export type P = [number, number, number];
export type Flat = [number, number];

export const add = (a: P, b: P): P => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: P, b: P): P => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a: P, s: number): P => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a: P, b: P): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: P, b: P): P => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const unit = (a: P): P => scale(a, 1 / (Math.hypot(...a) || 1));
export const mix = (a: P, b: P, t: number): P => add(a, scale(sub(b, a), t));
export const centroid = (points: P[]): P => scale(points.reduce(add, [0, 0, 0]), 1 / points.length);
export const flipX = (p: P): P => [-p[0], p[1], p[2]];
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const smooth = (t: number): number => {
  const c = Math.min(1, Math.max(0, t));
  return c * c * (3 - 2 * c);
};

/** Normals are smoothed across edges gentler than this and kept sharp at steeper ones. */
export const CREASE_ANGLE = 0.6;

/** A plan-view path that bumpers and strips are swept along, with its outward normal at each point. */
export interface PathPoint {
  x: number;
  z: number;
  nx: number;
  nz: number;
}

/** Triangles for one part of the car, sorted by finish. Every builder turns its faces outwards. */
export class Part {
  readonly tris = new Map<Finish, number[]>();

  private list(kind: Finish): number[] {
    let list = this.tris.get(kind);
    if (!list) this.tris.set(kind, (list = []));
    return list;
  }

  /** One triangle, turned to face `face` if that's given; slivers left by repeated sections are dropped. */
  tri(kind: Finish, a: P, b: P, c: P, face?: P): void {
    const n = cross(sub(b, a), sub(c, a));
    if (dot(n, n) < 1e-14) return;
    if (face && dot(n, face) < 0) [b, c] = [c, b];
    this.list(kind).push(...a, ...b, ...c);
  }

  quad(kind: Finish, a: P, b: P, c: P, d: P, face?: P): void {
    this.tri(kind, a, b, c, face);
    this.tri(kind, a, c, d, face);
  }

  /** A convex polygon, as a fan. */
  poly(kind: Finish, points: P[], face?: P): void {
    for (let i = 1; i + 1 < points.length; i++) this.tri(kind, points[0], points[i], points[i + 1], face);
  }

  /** Any flat polygon, convex or not. */
  flat(kind: Finish, points: P[], face: P): void {
    const f = face.map(Math.abs);
    const drop = f.indexOf(Math.max(...f));
    const [i, j] = [0, 1, 2].filter((k) => k !== drop);
    const outline = points.map((p) => new Vector2(p[i], p[j]));
    for (const [a, b, c] of ShapeUtils.triangulateShape(outline, [])) this.tri(kind, points[a], points[b], points[c], face);
  }

  /** A flat outline with holes, laid onto the car through `at`. */
  shape(kind: Finish, outline: Flat[], holes: Flat[][], at: (u: number, v: number) => P, face: P): void {
    const all = [...outline, ...holes.flat()];
    const toVectors = (points: Flat[]) => points.map(([u, v]) => new Vector2(u, v));
    for (const [a, b, c] of ShapeUtils.triangulateShape(toVectors(outline), holes.map(toVectors))) {
      this.tri(kind, at(...all[a]), at(...all[b]), at(...all[c]), face);
    }
  }

  /** A convex solid from eight corners: four round the bottom, then the four above them. */
  hexa(kind: Finish, c: P[]): void {
    const inside = centroid(c);
    for (const face of [[0, 1, 2, 3], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]]) {
      const points = face.map((i) => c[i]);
      this.poly(kind, points, sub(centroid(points), inside));
    }
  }

  box(kind: Finish, [x0, y0, z0]: P, [x1, y1, z1]: P): void {
    this.hexa(kind, [
      [x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1],
      [x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1],
    ]);
  }

  /** A round bar from `a` to `b`, closed at both ends. */
  tube(kind: Finish, a: P, b: P, r: number, sides = 8): void {
    const axis = unit(sub(b, a));
    const u = unit(cross(axis, Math.abs(axis[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]));
    const v = cross(axis, u);
    const ring = (c: P) =>
      Array.from({ length: sides }, (_, i) => {
        const t = (i / sides) * Math.PI * 2;
        return add(c, add(scale(u, r * Math.cos(t)), scale(v, r * Math.sin(t))));
      });
    const [ra, rb] = [ring(a), ring(b)];
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      const q: P[] = [ra[i], ra[j], rb[j], rb[i]];
      const mid = centroid(q);
      this.quad(kind, q[0], q[1], q[2], q[3], sub(mid, add(a, scale(axis, dot(sub(mid, a), axis)))));
    }
    this.poly(kind, ra, scale(axis, -1));
    this.poly(kind, rb, axis);
  }

  /** A surface through rows of points; without `face`, rows run back along the car and columns from -x to +x. */
  grid(kind: Finish, rows: P[][], face?: P): void {
    for (let k = 0; k + 1 < rows.length; k++) {
      for (let i = 0; i + 1 < rows[k].length; i++) {
        this.quad(kind, rows[k][i], rows[k][i + 1], rows[k + 1][i + 1], rows[k + 1][i], face);
      }
    }
  }

  /** A [radius, x] profile turned about the x axis, facing away from the `from` point of the profile or in to the axis. */
  lathe(kind: Finish, profile: Flat[], from: Flat | 'axis', segments = 36): void {
    const at = ([r, x]: Flat, a: number): P => [x, r * Math.cos(a), r * Math.sin(a)];
    for (let s = 0; s < segments; s++) {
      const [a0, a1] = [(s / segments) * Math.PI * 2, ((s + 1) / segments) * Math.PI * 2];
      const am = (a0 + a1) / 2;
      for (let i = 0; i + 1 < profile.length; i++) {
        const q: P[] = [at(profile[i], a0), at(profile[i + 1], a0), at(profile[i + 1], a1), at(profile[i], a1)];
        const face: P = from === 'axis' ? [0, -Math.cos(am), -Math.sin(am)] : sub(centroid(q), at(from, am));
        this.quad(kind, q[0], q[1], q[2], q[3], face);
      }
    }
  }

  /** A convex [outward, height] section swept along a path, closed at its first end or at both. */
  sweep(kind: Finish, path: PathPoint[], section: Flat[], ends: 1 | 2 = 1): void {
    const at = (p: PathPoint, [o, y]: Flat): P => [p.x + p.nx * o, y, p.z + p.nz * o];
    const middle: Flat = [section.reduce((s, [o]) => s + o, 0) / section.length, section.reduce((s, [, y]) => s + y, 0) / section.length];
    for (let k = 0; k + 1 < path.length; k++) {
      const inside = mix(at(path[k], middle), at(path[k + 1], middle), 0.5);
      for (let i = 0; i < section.length; i++) {
        const j = (i + 1) % section.length;
        const q: P[] = [at(path[k], section[i]), at(path[k], section[j]), at(path[k + 1], section[j]), at(path[k + 1], section[i])];
        this.quad(kind, q[0], q[1], q[2], q[3], sub(centroid(q), inside));
      }
    }
    const close = (end: PathPoint, before: PathPoint) =>
      this.poly(kind, section.map((s) => at(end, s)), [end.x - before.x, 0, end.z - before.z]);
    close(path[0], path[1]);
    if (ends === 2) close(path[path.length - 1], path[path.length - 2]);
  }

  /** A thin strip along a path on the body, lifted just off it: shut lines, seals and edges. */
  line(kind: Finish, path: P[], face: P, width = 0.005): void {
    const f = unit(face);
    const lift = scale(f, 0.0015);
    for (let i = 0; i + 1 < path.length; i++) {
      const side = scale(unit(cross(sub(path[i + 1], path[i]), f)), width / 2);
      const [a, b] = [add(path[i], lift), add(path[i + 1], lift)];
      this.quad(kind, sub(a, side), add(a, side), add(b, side), sub(b, side), f);
    }
  }

  /** Builds half of something on the +x side and keeps it with its mirror image on the -x side. */
  sym(build: (half: Part) => void): void {
    const half = new Part();
    build(half);
    for (const [kind, list] of half.tris) {
      const mine = this.list(kind);
      for (let i = 0; i < list.length; i += 9) {
        mine.push(...list.slice(i, i + 9));
        mine.push(-list[i], list[i + 1], list[i + 2], -list[i + 6], list[i + 7], list[i + 8], -list[i + 3], list[i + 4], list[i + 5]);
      }
    }
  }

  /** This part reflected across the car, still facing outwards. */
  mirrored(): Part {
    const out = new Part();
    for (const [kind, list] of this.tris) {
      const mine = out.list(kind);
      for (let i = 0; i < list.length; i += 9) {
        mine.push(-list[i], list[i + 1], list[i + 2], -list[i + 6], list[i + 7], list[i + 8], -list[i + 3], list[i + 4], list[i + 5]);
      }
    }
    return out;
  }

  /** The finished mesh: one geometry, a group per finish, normals creased at the sharp edges. */
  pack(origin: P = [0, 0, 0]): PackedMesh {
    const positions: number[] = [];
    const normals: number[] = [];
    const indices: number[] = [];
    const groups: PackedMesh['groups'] = [];
    for (const kind of [...this.tris.keys()].sort()) {
      const raw = new BufferGeometry();
      raw.setAttribute('position', new Float32BufferAttribute(this.tris.get(kind)!, 3));
      const g = mergeVertices(toCreasedNormals(raw, CREASE_ANGLE), 1e-5);
      const base = positions.length / 3;
      const [pa, na, ia] = [g.attributes.position.array, g.attributes.normal.array, g.index!.array];
      for (let i = 0; i < pa.length; i++) {
        positions.push(pa[i]);
        normals.push(na[i]);
      }
      groups.push({ kind, start: indices.length, count: ia.length });
      for (let i = 0; i < ia.length; i++) indices.push(ia[i] + base);
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
    geometry.setAttribute('normal', new Float32BufferAttribute(normals, 3));
    geometry.setIndex(indices);
    groups.forEach((g, i) => geometry.addGroup(g.start, g.count, i));
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    return { geometry, groups, origin };
  }
}
