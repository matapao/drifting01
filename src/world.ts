import {
  BoxGeometry,
  BufferGeometry,
  CanvasTexture,
  Color,
  DoubleSide,
  Float32BufferAttribute,
  InstancedMesh,
  LinearMipmapLinearFilter,
  type Material,
  Mesh,
  MeshLambertMaterial,
  MeshStandardMaterial,
  Object3D,
  PlaneGeometry,
  SRGBColorSpace,
  TorusGeometry,
} from 'three';
import { addAsphaltDetail } from './asphalt';
import { paintShade, shadeLine, shadeSpot } from './ground-shade';
import { lerp, seededRandom } from './math';
import { colliders } from './physics';
import { farScene, maxAnisotropy, scene } from './stage';
import type { HitKind } from './state';
import { heightAt } from './terrain';
import { edgePoint, forEachKerb, outerEdgePoint, stationAt, stationRange, type Vec2 } from './track';
import { addTrackside } from './trackside';
import { addTrees } from './trees';
import { BARRIERS, MAP_D, MAP_W, mapX, mapZ, ORIGIN_X, ORIGIN_Z, WALLS } from './track-data';
import { buildValleyMesh, type Valley } from './valley';

export function buildWorld(groundCanvas: HTMLCanvasElement, valley: Valley): void {
  const texture = new CanvasTexture(groundCanvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = maxAnisotropy;
  texture.minFilter = LinearMipmapLinearFilter;
  // The ground follows the terrain, with a vertex every 2.5 m. Its asphalt gets fine stones on top of the paint.
  const groundMaterial = new MeshStandardMaterial({ map: texture, roughness: 0.95, metalness: 0 });
  addAsphaltDetail(groundMaterial);
  const ground = new Mesh(
    shapeToTerrain(new PlaneGeometry(MAP_W, MAP_D, Math.round(MAP_W / 2.5), Math.round(MAP_D / 2.5)), MAP_W / 2 - ORIGIN_X, MAP_D / 2 - ORIGIN_Z, () => 0),
    groundMaterial,
  );
  ground.position.set(MAP_W / 2 - ORIGIN_X, 0, MAP_D / 2 - ORIGIN_Z);
  scene.add(ground);

  // Beyond the map, the valley as Kartverket measured it, out to the mountains on the horizon.
  farScene.add(buildValleyMesh(valley));

  addKerbs();
  addBarriers();
  addTrackside();
  addTrees(valley);
  // What those gathered of the shade at their feet goes into the ground before it is first drawn.
  paintShade(groundCanvas);
  texture.needsUpdate = true;
}

/** Lays a flat plane on the terrain, `lift` above it: `cx`, `cz` is where the plane's middle sits in the world. */
function shapeToTerrain(plane: PlaneGeometry, cx: number, cz: number, lift: (x: number, z: number) => number): PlaneGeometry {
  plane.rotateX(-Math.PI / 2);
  const pos = plane.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i) + cx;
    const z = pos.getZ(i) + cz;
    pos.setY(i, heightAt(x, z) + lift(x, z));
  }
  plane.computeVertexNormals();
  return plane;
}

function addKerbs(): void {
  const positions: number[] = [];
  const colours: number[] = [];
  const red = new Color(0xc8312b);
  const white = new Color(0xeeede8);

  forEachKerb((_inner, _outer, stations, kerb) => {
    for (let i = 0; i < stations.length - 1; i++) {
      const colour = Math.floor(i / 2) % 2 ? white : red;
      const profile = (at: number) => {
        const station = stations[at];
        const inner = edgePoint(station, kerb.side, -0.35);
        const crown = edgePoint(station, kerb.side, 0.2);
        const outer = edgePoint(station, kerb.side, 0.85);
        return [
          [inner[0], heightAt(...inner) + 0.012, inner[1]],
          [crown[0], heightAt(...crown) + 0.075, crown[1]],
          [outer[0], heightAt(...outer) + 0.06, outer[1]],
        ];
      };
      const near = profile(i);
      const far = profile(i + 1);
      for (let strip = 0; strip < 2; strip++) {
        const a = near[strip];
        const b = near[strip + 1];
        const c = far[strip + 1];
        const d = far[strip];
        positions.push(...a, ...b, ...c, ...a, ...c, ...d);
        for (let v = 0; v < 6; v++) colours.push(colour.r, colour.g, colour.b);
      }
    }
  });

  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new Float32BufferAttribute(colours, 3));
  geometry.computeVertexNormals();
  const material = new MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.7,
    side: DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });
  const kerbs = new Mesh(geometry, material);
  scene.add(kerbs);
}

/**
 * The barriers as the club's photos show them: galvanised W-beam guardrail on posts, rows of loose concrete blocks,
 * and stacks of tyres with belting strapped round their top.
 */
function addBarriers(): void {
  const railMaterial = new MeshStandardMaterial({ color: 0xb4bbbf, roughness: 0.45, metalness: 0.3, side: DoubleSide });
  const postMaterial = new MeshStandardMaterial({ color: 0x8f979b, roughness: 0.55, metalness: 0.25 });
  // Rubber, concrete and belting are matte: Lambert shades them for less than PBR.
  const tyreMaterial = new MeshLambertMaterial({ color: 0x18191b });
  const blockMaterial = new MeshLambertMaterial({ color: 0xffffff });
  const coverMaterial = new MeshLambertMaterial({ vertexColors: true, side: DoubleSide });
  const posts: Vec2[] = [];
  const tyres: Vec2[] = [];
  const blocks: { x: number; z: number; angle: number; shade: number }[] = [];
  const random = seededRandom(31);

  /** A vertical strip along a line, `bottom` to `top` above the ground. With `stripes`, red and white every metre. */
  const addRibbon = (line: Vec2[], bottom: number, top: number, material: Material, stripes = false) => {
    const positions: number[] = [];
    const colours: number[] = [];
    let run = 0;
    for (let i = 0; i < line.length - 1; i++) {
      const [ax, az] = line[i];
      const [bx, bz] = line[i + 1];
      const ha = heightAt(ax, az);
      const hb = heightAt(bx, bz);
      positions.push(ax, ha + bottom, az, bx, hb + bottom, bz, bx, hb + top, bz, ax, ha + bottom, az, bx, hb + top, bz, ax, ha + top, az);
      run += Math.hypot(bx - ax, bz - az);
      const red = Math.floor(run) % 2 === 0;
      for (let v = 0; v < 6; v++) colours.push(red ? 0.62 : 0.86, red ? 0.07 : 0.85, red ? 0.06 : 0.82);
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
    if (stripes) geometry.setAttribute('color', new Float32BufferAttribute(colours, 3));
    geometry.computeVertexNormals();
    const ribbon = new Mesh(geometry, material);
    scene.add(ribbon);
  };
  const addWall = (line: Vec2[], r: number, kind: HitKind) => {
    for (let i = 0; i < line.length - 1; i++) {
      colliders.segs.push({ ax: line[i][0], az: line[i][1], bx: line[i + 1][0], bz: line[i + 1][1], r, kind });
    }
  };
  /** Points every `spacing` metres along a line, between its corners as well as at them. */
  const spaced = (line: Vec2[], spacing: number, out: Vec2[]) => {
    let carry = 0;
    for (let i = 1; i < line.length; i++) {
      const [ax, az] = line[i - 1];
      const [bx, bz] = line[i];
      const length = Math.hypot(bx - ax, bz - az);
      let at = carry;
      for (; at < length; at += spacing) out.push([ax + ((bx - ax) * at) / length, az + ((bz - az) * at) / length]);
      carry = at - length;
    }
  };

  /** A line moved sideways by `d` metres, to its right for positive `d`. */
  const offsetLine = (line: Vec2[], d: number): Vec2[] =>
    line.map(([x, z], i) => {
      const [ax, az] = line[Math.max(0, i - 1)];
      const [bx, bz] = line[Math.min(line.length - 1, i + 1)];
      const length = Math.hypot(bx - ax, bz - az) || 1;
      return [x + ((bz - az) / length) * d, z - ((bx - ax) / length) * d];
    });

  /**
   * A W-beam guardrail: two ridges 31 cm tall in all, its top 0.78 m up, facing the track along `toward` (a unit
   * vector at each point of the line), on posts 2 m apart just behind it.
   */
  const addGuardrail = (line: Vec2[], toward: Vec2[]) => {
    const profile: [number, number][] = [
      [0, 0.47], [0.035, 0.5], [0.06, 0.55], [0.035, 0.6], [0.015, 0.625],
      [0.035, 0.65], [0.06, 0.7], [0.035, 0.75], [0, 0.78],
    ];
    const positions: number[] = [];
    const index: number[] = [];
    line.forEach(([x, z], i) => {
      const [tx, tz] = toward[i];
      const ground = heightAt(x, z);
      for (const [u, y] of profile) positions.push(x + tx * u, ground + y, z + tz * u);
      if (i) {
        const a = (i - 1) * profile.length;
        const b = i * profile.length;
        for (let k = 0; k < profile.length - 1; k++) index.push(a + k, b + k, a + k + 1, a + k + 1, b + k, b + k + 1);
      }
    });
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
    geometry.setIndex(index);
    geometry.computeVertexNormals();
    const rail = new Mesh(geometry, railMaterial);
    scene.add(rail);
    // The ground under the beam sees less of the sky.
    shadeLine(line, 0.7, 0.3);
    const behind = line.map(([x, z], i): Vec2 => [x - toward[i][0] * 0.12, z - toward[i][1] * 0.12]);
    spaced(behind, 2, posts);
  };

  /**
   * Loose concrete blocks, 1.8 m long, 0.8 m high and 0.6 m deep, end to end along a line with a hand's width between
   * them, each set a little askew and a shade off its neighbours, old and new mixed.
   */
  const addBlocks = (line: Vec2[]) => {
    let carry = 0.9;
    for (let i = 1; i < line.length; i++) {
      const [ax, az] = line[i - 1];
      const [bx, bz] = line[i];
      const length = Math.hypot(bx - ax, bz - az);
      let at = carry;
      for (; at < length; at += 1.86) {
        const t = at / length;
        blocks.push({
          x: ax + (bx - ax) * t + (random() - 0.5) * 0.06,
          z: az + (bz - az) * t + (random() - 0.5) * 0.06,
          angle: Math.atan2(bx - ax, bz - az) + (random() - 0.5) * 0.05,
          shade: random() < 0.25 ? lerp(0.36, 0.44, random()) : lerp(0.47, 0.6, random()),
        });
      }
      carry = at - length;
    }
  };

  for (const barrier of BARRIERS) {
    const stations = stationRange(stationAt(barrier.from), stationAt(barrier.to)).filter((_, i) => i % 2 === 0);
    const line = stations.map((station) => outerEdgePoint(station, barrier.side, barrier.off));
    if (barrier.kind === 'rail') {
      const toward = stations.map((station, i): Vec2 => {
        const [ex, ez] = edgePoint(station, barrier.side);
        const length = Math.hypot(ex - line[i][0], ez - line[i][1]) || 1;
        return [(ex - line[i][0]) / length, (ez - line[i][1]) / length];
      });
      addGuardrail(line, toward);
      addWall(line, 0.18, 'rail');
    } else if (barrier.kind === 'concrete') {
      const middle = stations.map((station) => outerEdgePoint(station, barrier.side, barrier.off + 0.3));
      addBlocks(middle);
      addWall(middle, 0.32, 'concrete');
    } else {
      spaced(line, 0.62, tyres);
      // Belting strapped round the top of the stack, as on the real walls.
      addRibbon(stations.map((station) => outerEdgePoint(station, barrier.side, barrier.off - 0.42)), 0.36, 0.7, coverMaterial, true);
      addWall(line, 0.42, 'tyres');
    }
  }

  for (const wall of WALLS) {
    const line = wall.points.map(([x, y]): Vec2 => [mapX(x), mapZ(y)]);
    if (wall.kind === 'tyres') {
      spaced(line, 0.62, tyres);
      // Belted on both faces: there's track either side.
      addRibbon(offsetLine(line, 0.42), 0.36, 0.7, coverMaterial, true);
      addRibbon(offsetLine(line, -0.42), 0.36, 0.7, coverMaterial, true);
      addWall(line, 0.42, 'tyres');
    } else {
      addBlocks(line);
      addWall(line, 0.32, 'concrete');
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
    return mesh;
  };
  // Shade round the foot of each post, block and stack of tyres, a little past its edge.
  for (const [x, z] of posts) shadeSpot(x, z, 0.22, 0.22, 0, 0.4);
  for (const { x, z, angle } of blocks) shadeSpot(x, z, 1.2, 0.62, angle, 0.5);
  for (const [x, z] of tyres) shadeSpot(x, z, 0.62, 0.62, 0, 0.5);
  if (posts.length) {
    instanced(new BoxGeometry(0.1, 0.82, 0.12).translate(0, 0.41, 0), postMaterial, posts.length, (i) => dummy.position.set(posts[i][0], heightAt(...posts[i]), posts[i][1]));
  }
  if (blocks.length) {
    const colour = new Color();
    const mesh = instanced(new BoxGeometry(0.6, 0.8, 1.8).translate(0, 0.4, 0), blockMaterial, blocks.length, (i) => {
      const { x, z, angle } = blocks[i];
      // Set on the ground at its middle, a few centimetres in so a slope doesn't lift a corner clear.
      dummy.position.set(x, heightAt(x, z) - 0.04, z);
      dummy.rotation.y = angle;
    });
    blocks.forEach(({ shade }, i) => mesh.setColorAt(i, colour.setRGB(shade, shade * 0.99, shade * 0.95)));
  }
  if (tyres.length) {
    instanced(new TorusGeometry(0.3, 0.11, 6, 12).rotateX(Math.PI / 2), tyreMaterial, tyres.length * 3, (i) => {
      const [x, z] = tyres[Math.floor(i / 3)];
      dummy.position.set(x, heightAt(x, z) + 0.11 + (i % 3) * 0.22, z);
    });
  }
}
