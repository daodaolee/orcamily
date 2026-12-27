import * as THREE from 'three';
import type { BotConfig } from '../../protocol.ts';
import { createOceanAndSkyRig, type OceanAndSkyRig } from './oceanShader.ts';
import type { OccluderSphere } from './palette.ts';

export interface TerrainStats {
  totalTriangles: number;
  aboveWaterTriangles: number;
  cliffTriangles: number;
  pierPlanks: Array<{ x: number; deckY: number; centerY: number; groundY: number }>;
  westQuay: { x: number; z: number; topY: number; groundY: number };
  skiff: { x: number; y: number; z: number; groundY: number };
  flagstoneCount: number;
  treeCount: number;
}

export interface EnvironmentRig {
  root: THREE.Group;
  terrainGroup: THREE.Group;
  oceanSky: OceanAndSkyRig;
  cloudMaterials: THREE.MeshLambertMaterial[];
  cloudsGroup: THREE.Group;
  seagulls: THREE.Group[];
  skiff: THREE.Group;
  buoyBeacons: THREE.MeshStandardMaterial[];
  fireflies: THREE.Points;
  fireflyMaterial: THREE.PointsMaterial;
  sampleGroundY: (x: number, z: number) => number;
  treeOccluders: OccluderSphere[];
  worldBoundsPoints: Array<[number, number, number]>;
  terrainStats: TerrainStats;
  update: (
    timeSec: number,
    nightMix: number,
    themeColors: {
      shallowColor: THREE.Color;
      deepColor: THREE.Color;
      foamColor: THREE.Color;
      horizonColor: THREE.Color;
      zenithColor: THREE.Color;
      sunDir: THREE.Vector3;
    }
  ) => void;
  dispose: () => void;
}

function angDiff(a: number, b: number): number {
  return Math.atan2(Math.sin(a - b), Math.cos(a - b));
}

function angularLobe(theta: number, center: number, width: number, amp: number): number {
  const d = angDiff(theta, center) / width;
  return amp * Math.exp(-0.5 * d * d);
}

/**
 * Hand-sculpted coastline profile r(theta) creating genuine geographic variety:
 * 1. Concave Southeast Crescent Sandy Bay (theta ~ 0.90 rad / 51 deg)
 * 2. Concave West Rocky Supply Cove (theta ~ 2.94 rad / 168 deg)
 * 3. Bold North Basalt Cliff Promontory (theta ~ -1.60 rad / -92 deg)
 * 4. Soundstage Harbor Peninsula (theta ~ 0.52 rad) & South Letter-Pavilion Cape (theta ~ 1.28 rad)
 */
export function coastRadiusAtAngle(theta: number): number {
  return (
    12.15 +
    angularLobe(theta, 0.52, 0.23, 2.35) + // Harbor Soundstage Peninsula
    angularLobe(theta, 0.91, 0.145, -2.05) + // Concave Southeast Crescent Sandy Bay
    angularLobe(theta, 1.26, 0.22, 0.92) + // South Letter Pavilion Cape
    angularLobe(theta, 0.25, 0.11, -0.55) + // East Jetty Cove bite
    angularLobe(theta, -0.28, 0.24, 0.68) + // Northeast Printshop headland
    angularLobe(theta, -1.60, 0.34, 1.02) + // Bold North Basalt Cliff Promontory
    angularLobe(theta, 2.95, 0.18, -2.15) + // Concave West Rocky Supply Cove
    angularLobe(theta, 2.44, 0.24, 0.68) + // Southwest Granary headland
    angularLobe(theta, -2.82, 0.22, 0.55) // Northwest Twin-Lighthouse bluff
  );
}

/**
 * Returns true along the Southeast Crescent Sandy Beach & Harbor Cove sector
 * so warm white sand is a directional landmark rather than a 360-degree ring.
 */
export function isSandyBeachSector(theta: number): number {
  const seCrescent = Math.exp(-0.5 * (angDiff(theta, 0.86) / 0.42) ** 2);
  const eastCove = Math.exp(-0.5 * (angDiff(theta, 0.32) / 0.22) ** 2) * 0.75;
  return THREE.MathUtils.clamp(Math.max(seCrescent, eastCove), 0, 1);
}

interface CourtyardPadSpec {
  x: number;
  z: number;
  y: number;
  rFlat: number;
  rCliff: number;
}

// Flat courtyard plateau pads ensuring 100% level building foundations & zero buried selection rings!
const COURTYARD_PADS: CourtyardPadSpec[] = [
  { x: 0.0, z: 0.4, y: 1.62, rFlat: 2.95, rCliff: 3.48 }, // Central Bluestone Plaza (beacon-plaza)
  { x: -2.9, z: -6.7, y: 2.84, rFlat: 2.45, rCliff: 3.02 }, // Upper North Basalt Cliff (observatory-spire)
  { x: 3.3, z: -6.1, y: 2.38, rFlat: 2.45, rCliff: 3.02 }, // East North Basalt Bench (precision-workshop)
  { x: 5.2, z: 4.7, y: 0.74, rFlat: 2.1, rCliff: 2.85 }, // SE Harbor Timber Cabin (warm-paw-cabin)
  { x: 8.5, z: 1.2, y: 0.64, rFlat: 2.1, rCliff: 2.8 }, // East Monochrome Gallery (glass-pavilion)
  { x: 7.3, z: -3.3, y: 0.70, rFlat: 2.1, rCliff: 2.8 }, // NE Editorial Printshop (printshop)
  { x: 3.4, z: 7.6, y: 0.84, rFlat: 2.1, rCliff: 2.85 }, // South Writing Cape (letter-pavilion)
  { x: 10.0, z: 5.4, y: 0.56, rFlat: 2.25, rCliff: 2.95 }, // Harbor Soundstage Peninsula (soundstage)
  { x: -8.3, z: -1.7, y: 0.92, rFlat: 2.2, rCliff: 2.9 }, // NW Supply Bluff (twin-lighthouse)
  { x: -6.7, z: 4.6, y: 0.80, rFlat: 2.15, rCliff: 2.85 }, // SW Granary Headland (granary-library)
];

function terrainHeightWithConfig(
  x: number,
  z: number,
  coastScale = 1.0,
  pads: CourtyardPadSpec[] = COURTYARD_PADS
): number {
  const r = Math.hypot(x, z);
  const theta = Math.atan2(z, x);
  const coastR = coastRadiusAtAngle(theta) * coastScale;
  const normR = r / Math.max(1e-4, coastR);

  // Two distinct underwater shallow shelves outside exact shoreline (normR > 1.0):
  // Shelf 1: -0.18..-0.44 (inner turquoise shoal), Shelf 2: -0.82..-1.56 (outer basalt reef)
  if (normR > 1.0) {
    if (normR <= 1.09) {
      const u = (normR - 1.0) / 0.09;
      return THREE.MathUtils.lerp(-0.04, -0.42, u);
    }
    if (normR <= 1.22) {
      const u = (normR - 1.09) / 0.13;
      return THREE.MathUtils.lerp(-0.82, -1.55, u);
    }
    return -1.55 - (normR - 1.22) * 5.2;
  }

  const sandyMix = isSandyBeachSector(theta);

  // Base coastal tableland height
  let h = 0.62 + (1.0 - THREE.MathUtils.smoothstep(normR, 0.55, 0.96)) * 0.24;

  // West Supply Bay rocky terrace bench
  const dWest = Math.hypot((x + 7.4) * 0.72, (z - 1.4) * 0.48);
  const westBench = 1.0 - THREE.MathUtils.smoothstep(dWest, 2.8, 3.5);
  h = Math.max(h, THREE.MathUtils.lerp(h, 0.86, westBench));

  // East Creator Harbor gentle terrace table
  const dHarbor = Math.hypot((x - 7.0) * 0.56, (z - 2.6) * 0.42);
  const harborTable = 1.0 - THREE.MathUtils.smoothstep(dHarbor, 3.4, 5.2);
  h = THREE.MathUtils.lerp(h, 0.64, harborTable * 0.68);

  // North Engineering Highland broad basalt massif (steep 0.48-unit cliff band -> ~68 deg rock wall!)
  const dNorthMassif = Math.max(
    Math.abs(x - 0.15) / 6.25,
    Math.abs(z + 6.45) / 2.95
  );
  const northCliff = 1.0 - THREE.MathUtils.smoothstep(dNorthMassif, 0.86, 0.97);
  const northTop = x < -0.35 ? 2.84 : x > 0.85 ? 2.38 : THREE.MathUtils.lerp(2.84, 2.38, (x + 0.35) / 1.2);
  h = Math.max(h, THREE.MathUtils.lerp(0.92, northTop, northCliff));

  // Central Bluestone Highland plateau (steep 0.44-unit escarpment -> ~63 deg wall!)
  const dCentral = Math.hypot(x - 0.0, z - 0.4);
  const centralCliff = 1.0 - THREE.MathUtils.smoothstep(dCentral, 2.92, 3.38);
  h = Math.max(h, THREE.MathUtils.lerp(0.82, 1.62, centralCliff));

  // Stamp flat buildable courtyard pads so no courtyard or ring sits on a tilted hillside
  for (const pad of pads) {
    const dp = Math.hypot(x - pad.x, z - pad.z);
    if (dp < pad.rCliff) {
      const w = 1.0 - THREE.MathUtils.smoothstep(dp, pad.rFlat, pad.rCliff);
      h = THREE.MathUtils.lerp(h, pad.y, w);
    }
  }

  // Smooth graded embankment under the Central-to-North Stone Staircase so terrain rises
  // evenly beneath the treads and levels out at the upper landing (zero diagonal cliff sliver!)
  if (Math.abs(x) < 1.28 && z < -2.35 && z > -5.1) {
    const xMask = 1.0 - THREE.MathUtils.smoothstep(Math.abs(x), 0.76, 1.24);
    const zEnter = THREE.MathUtils.smoothstep(z, -5.1, -4.55);
    const zExit = 1.0 - THREE.MathUtils.smoothstep(z, -2.75, -2.35);
    const rampMask = xMask * zEnter * zExit;
    const tRamp = THREE.MathUtils.clamp((-z - 2.65) / (4.28 - 2.65), 0, 1);
    const rampY = THREE.MathUtils.lerp(1.56, 2.58, tRamp);
    h = THREE.MathUtils.lerp(h, rampY, rampMask);
  }

  // Shoreline edge profile:
  // - Along Southeast Crescent Sandy Beach: wide gentle 0.7..1.4 unit beach slope into water
  // - Along North Promontory & Rocky Bluffs: steep coastal basalt cliff edge dropping sharply near normR 0.92..1.0!
  const beachStartNorm = THREE.MathUtils.lerp(0.935, 0.855, sandyMix);
  if (normR > beachStartNorm) {
    const edgeT = THREE.MathUtils.clamp((normR - beachStartNorm) / (1.0 - beachStartNorm), 0, 1);
    const shapedT = sandyMix > 0.45 ? Math.pow(edgeT, 0.85) : Math.pow(edgeT, 1.65);
    h = THREE.MathUtils.lerp(h, 0.0, shapedT);
  }

  return h;
}

/**
 * Analytical base heightfield featuring flat buildable terraces, steep 58-76 deg basalt escarpments,
 * Southeast crescent sandy beach, and two underwater shallow reef shelves.
 */
export function terrainHeightAt(x: number, z: number): number {
  return terrainHeightWithConfig(x, z, 1.0, COURTYARD_PADS);
}

interface Tri2D {
  ax: number;
  ay: number;
  az: number;
  bx: number;
  by: number;
  bz: number;
  cx: number;
  cy: number;
  cz: number;
}

/**
 * Builds a fast 36x36 spatial grid barycentric sampler directly over the final generated terrain triangles,
 * guaranteeing 100% single-source height agreement between terrain mesh, buildings, Westies, pier, and rings.
 */
function createMeshHeightSampler(
  positions: Float32Array,
  fallbackFn: (x: number, z: number) => number,
  halfExtent = 19.0
): (x: number, z: number) => number {
  const GRID = 36;
  const HALF = halfExtent;
  const buckets: Tri2D[][] = Array.from({ length: GRID * GRID }, () => []);

  const toCell = (coord: number) =>
    THREE.MathUtils.clamp(Math.floor(((coord + HALF) / (HALF * 2)) * GRID), 0, GRID - 1);

  for (let i = 0; i < positions.length; i += 9) {
    const ax = positions[i];
    const ay = positions[i + 1];
    const az = positions[i + 2];
    const bx = positions[i + 3];
    const by = positions[i + 4];
    const bz = positions[i + 5];
    const cx = positions[i + 6];
    const cy = positions[i + 7];
    const cz = positions[i + 8];

    // Skip vertical or overturned faces so top surface wins
    const ux = bx - ax;
    const uz = bz - az;
    const vx = cx - ax;
    const vz = cz - az;
    const det = ux * vz - uz * vx;
    if (Math.abs(det) < 1e-6) continue;

    const tri: Tri2D = { ax, ay, az, bx, by, bz, cx, cy, cz };
    const x0 = toCell(Math.min(ax, bx, cx));
    const x1 = toCell(Math.max(ax, bx, cx));
    const z0 = toCell(Math.min(az, bz, cz));
    const z1 = toCell(Math.max(az, bz, cz));

    for (let gz = z0; gz <= z1; gz++) {
      for (let gx = x0; gx <= x1; gx++) {
        buckets[gz * GRID + gx].push(tri);
      }
    }
  }

  return (x: number, z: number): number => {
    if (Math.abs(x) >= HALF || Math.abs(z) >= HALF) {
      return fallbackFn(x, z);
    }
    const cell = buckets[toCell(z) * GRID + toCell(x)];
    let bestY = -Infinity;

    for (let i = 0; i < cell.length; i++) {
      const t = cell[i];
      const v0x = t.cx - t.ax;
      const v0z = t.cz - t.az;
      const v1x = t.bx - t.ax;
      const v1z = t.bz - t.az;
      const v2x = x - t.ax;
      const v2z = z - t.az;

      const denom = v0x * v1z - v1x * v0z;
      if (Math.abs(denom) < 1e-7) continue;
      const inv = 1.0 / denom;
      const u = (v2x * v1z - v1x * v2z) * inv;
      const v = (v0x * v2z - v2x * v0z) * inv;
      if (u >= -1e-4 && v >= -1e-4 && u + v <= 1.0002) {
        const y = t.ay + u * (t.cy - t.ay) + v * (t.by - t.ay);
        if (y > bestY) bestY = y;
      }
    }

    return bestY > -Infinity ? bestY : fallbackFn(x, z);
  };
}

function buildIslandTerrainAndEscarpments(
  bots: BotConfig[] = [],
  coastScale = 1.0
): {
  group: THREE.Group;
  sampleGroundY: (x: number, z: number) => number;
  totalTriangles: number;
  aboveWaterTriangles: number;
  cliffTriangles: number;
  landBoundPoints: Array<[number, number, number]>;
} {
  const group = new THREE.Group();

  // Merge built-in sculpted pads with any dynamic auto/outer-ring courtyard pads
  // (for the 10-bot custom island & 5-bot demo island, dynamicPads is empty -> 100% identical terrain!)
  const activePads: CourtyardPadSpec[] = [...COURTYARD_PADS];
  for (const bot of bots) {
    const [bx, by, bz] = bot.position;
    const nearExisting = activePads.some((p) => Math.hypot(bx - p.x, bz - p.z) < 1.25);
    if (!nearExisting) {
      const baseY = terrainHeightWithConfig(bx, bz, coastScale, COURTYARD_PADS);
      const padY = Math.max(0.58, Number.isFinite(by) && by >= 0.5 && by <= 3.0 ? Math.max(baseY, Math.min(by, baseY + 0.35)) : baseY);
      const isWide = bot.building === 'beacon-plaza';
      activePads.push({
        x: bx,
        z: bz,
        y: padY,
        rFlat: isWide ? 2.65 : 2.15,
        rCliff: isWide ? 3.3 : 2.85,
      });
    }
  }
  const heightAt = (x: number, z: number) => terrainHeightWithConfig(x, z, coastScale, activePads);

  // High-definition radial low-poly grid (42 rings x 104 sectors) capturing sharp basalt cliff faces!
  const radialFracs: number[] = [];
  const innerSteps = 34;
  for (let i = 0; i <= innerSteps; i++) {
    radialFracs.push((i / innerSteps) * 1.0);
  }
  // Two underwater shallow reef shelves (1.03..1.09 inner shoal, 1.11..1.22 outer reef)
  radialFracs.push(1.03, 1.09, 1.11, 1.22);

  const rings = radialFracs.length - 1;
  const sectors = 104;
  const ringVerts: Array<Array<[number, number, number]>> = [];
  const landBoundPoints: Array<[number, number, number]> = [];

  for (let rIdx = 0; rIdx <= rings; rIdx++) {
    const row: Array<[number, number, number]> = [];
    const frac = radialFracs[rIdx];

    for (let sIdx = 0; sIdx < sectors; sIdx++) {
      const theta = (sIdx / sectors) * Math.PI * 2;
      const coastR = coastRadiusAtAngle(theta) * coastScale;
      let rad = coastR * frac;
      let ang = theta;

      // Subtle organic facet variation away from flat courtyard pads & exact shoreline
      if (frac > 0.08 && frac < 0.94) {
        const vx0 = rad * Math.cos(ang);
        const vz0 = rad * Math.sin(ang);
        const nearPad = activePads.some((p) => Math.hypot(vx0 - p.x, vz0 - p.z) < p.rFlat + 0.15);
        if (!nearPad) {
          rad += Math.sin(rIdx * 2.9 + sIdx * 2.1) * 0.08;
          ang += Math.cos(rIdx * 2.3 - sIdx * 1.7) * 0.007;
        }
      }

      const vx = rad * Math.cos(ang);
      const vz = rad * Math.sin(ang);
      let vy = heightAt(vx, vz);
      if (Math.abs(frac - 1.0) < 1e-4) {
        vy = 0.02; // crisp shoreline lip
        if (sIdx % 3 === 0) {
          landBoundPoints.push([vx, 0.05, vz]);
        }
      }

      row.push([vx, vy, vz]);
    }
    ringVerts.push(row);
  }

  const positions: number[] = [];
  const pushTri = (
    a: [number, number, number],
    b: [number, number, number],
    c: [number, number, number]
  ) => {
    positions.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  };

  for (let sIdx = 0; sIdx < sectors; sIdx++) {
    const nextS = (sIdx + 1) % sectors;
    pushTri(ringVerts[0][0], ringVerts[1][nextS], ringVerts[1][sIdx]);

    for (let rIdx = 1; rIdx < rings; rIdx++) {
      const p00 = ringVerts[rIdx][sIdx];
      const p10 = ringVerts[rIdx][nextS];
      const p01 = ringVerts[rIdx + 1][sIdx];
      const p11 = ringVerts[rIdx + 1][nextS];
      pushTri(p00, p10, p11);
      pushTri(p00, p11, p01);
    }
  }

  // Append dedicated vertical/angled Basalt Escarpment Cliff Strips (slope 62-76 deg, 0.9-1.4 units exposed rock!)
  // around the North Engineering Highland and Central Highland so cliff faces read unmistakably as stone walls!
  const addEscarpmentArc = (
    cx: number,
    cz: number,
    rx: number,
    rz: number,
    aStart: number,
    aEnd: number,
    segs: number,
    topYFn: (x: number, z: number) => number,
    drop: number,
    outwardRun: number
  ) => {
    for (let i = 0; i < segs; i++) {
      const u0 = i / segs;
      const u1 = (i + 1) / segs;
      const a0 = THREE.MathUtils.lerp(aStart, aEnd, u0);
      const a1 = THREE.MathUtils.lerp(aStart, aEnd, u1);

      const jitter0 = 1.0 + 0.035 * Math.sin(i * 3.7);
      const jitter1 = 1.0 + 0.035 * Math.sin((i + 1) * 3.7);

      const tx0 = cx + Math.cos(a0) * rx * jitter0;
      const tz0 = cz + Math.sin(a0) * rz * jitter0;
      const tx1 = cx + Math.cos(a1) * rx * jitter1;
      const tz1 = cz + Math.sin(a1) * rz * jitter1;

      const bx0 = cx + Math.cos(a0) * (rx + outwardRun) * jitter0;
      const bz0 = cz + Math.sin(a0) * (rz + outwardRun) * jitter0;
      const bx1 = cx + Math.cos(a1) * (rx + outwardRun) * jitter1;
      const bz1 = cz + Math.sin(a1) * (rz + outwardRun) * jitter1;

      const ty0 = topYFn(tx0, tz0);
      const ty1 = topYFn(tx1, tz1);
      const by0 = Math.max(0.05, ty0 - drop);
      const by1 = Math.max(0.05, ty1 - drop);

      // Mid-stratum basalt ledge fracture for authentic columnar rock character
      const mx0 = (tx0 + bx0) * 0.5 + Math.cos(a0) * 0.06;
      const mz0 = (tz0 + bz0) * 0.5 + Math.sin(a0) * 0.06;
      const mx1 = (tx1 + bx1) * 0.5 + Math.cos(a1) * 0.06;
      const mz1 = (tz1 + bz1) * 0.5 + Math.sin(a1) * 0.06;
      const my0 = (ty0 + by0) * 0.52;
      const my1 = (ty1 + by1) * 0.52;

      // Upper cliff face (outward normal)
      pushTri([tx0, ty0, tz0], [mx0, my0, mz0], [mx1, my1, mz1]);
      pushTri([tx0, ty0, tz0], [mx1, my1, mz1], [tx1, ty1, tz1]);
      // Lower cliff face
      pushTri([mx0, my0, mz0], [bx0, by0, bz0], [bx1, by1, bz1]);
      pushTri([mx0, my0, mz0], [bx1, by1, bz1], [mx1, my1, mz1]);
    }
  };

  // North Highland front & flank basalt cliff wall split cleanly around the North Staircase pass
  // (x in [-0.76 .. +0.76]) so basalt cliff polygons frame the stairs without slicing through upper treads!
  const northEscarpTopY = (x: number) =>
    x < -0.35 ? 2.83 : x > 0.85 ? 2.37 : THREE.MathUtils.lerp(2.83, 2.37, (x + 0.35) / 1.2);
  addEscarpmentArc(
    0.15,
    -6.45,
    5.65,
    2.55,
    0.06 * Math.PI,
    0.456 * Math.PI,
    12,
    northEscarpTopY,
    1.28,
    0.48
  );
  addEscarpmentArc(
    0.15,
    -6.45,
    5.65,
    2.55,
    0.564 * Math.PI,
    0.94 * Math.PI,
    12,
    northEscarpTopY,
    1.28,
    0.48
  );
  // North Highland rear seaward basalt cliff wall
  addEscarpmentArc(
    0.15,
    -6.55,
    5.8,
    2.7,
    1.08 * Math.PI,
    1.92 * Math.PI,
    24,
    (x) => (x < -0.35 ? 2.81 : 2.36),
    1.42,
    0.52
  );

  const posArray = new Float32Array(positions);
  const topGeo = new THREE.BufferGeometry();
  topGeo.setAttribute('position', new THREE.BufferAttribute(posArray, 3));
  topGeo.computeVertexNormals();

  const nonIdxPos = topGeo.attributes.position;
  const normals = topGeo.attributes.normal;
  const colors = new Float32Array(nonIdxPos.count * 3);

  const cShallowShoal = new THREE.Color(0x5b8680);
  const cDeepReef = new THREE.Color(0x3e5c5b);
  const cWarmSand = new THREE.Color(0xeadfc3);
  const cCoastalShingle = new THREE.Color(0x7c8882);
  const cHarborGrass = new THREE.Color(0x7ea678);
  const cHighlandMoss = new THREE.Color(0x678e67);
  const cBasaltCliff = new THREE.Color(0x576763);
  const cBasaltDeep = new THREE.Color(0x43524f);
  const cRidgeGrass = new THREE.Color(0x5c8370);
  const tmp = new THREE.Color();
  const cShore = new THREE.Color();

  let totalTriangles = 0;
  let aboveWaterTriangles = 0;
  let cliffTriangles = 0;

  for (let i = 0; i < nonIdxPos.count; i += 3) {
    totalTriangles++;
    const cx = (nonIdxPos.getX(i) + nonIdxPos.getX(i + 1) + nonIdxPos.getX(i + 2)) / 3;
    const cy = (nonIdxPos.getY(i) + nonIdxPos.getY(i + 1) + nonIdxPos.getY(i + 2)) / 3;
    const cz = (nonIdxPos.getZ(i) + nonIdxPos.getZ(i + 1) + nonIdxPos.getZ(i + 2)) / 3;
    const normalY = Math.abs(normals.getY(i));
    const theta = Math.atan2(cz, cx);
    const sandy = isSandyBeachSector(theta);

    if (cy > 0.02) {
      aboveWaterTriangles++;
      if (normalY < 0.68) {
        cliffTriangles++;
      }
    }

    if (cy < -0.55) {
      tmp.copy(cDeepReef);
    } else if (cy < 0.02) {
      tmp.copy(cShallowShoal);
    } else if (normalY < 0.68) {
      // Genuine steep basalt escarpment & coastal cliff walls!
      tmp.lerpColors(cBasaltDeep, cBasaltCliff, THREE.MathUtils.clamp(normalY / 0.68, 0, 1));
    } else if (cy < 0.50) {
      // Smooth beach-to-meadow blend eliminating hard triangle zigzags along the sandy cove!
      cShore.lerpColors(cCoastalShingle, cWarmSand, sandy);
      const grassBlend = THREE.MathUtils.smoothstep(cy, 0.34, 0.50);
      tmp.lerpColors(cShore, cHarborGrass, grassBlend);
    } else if (cy > 2.15) {
      tmp.copy(cRidgeGrass);
    } else if (cy > 1.25) {
      tmp.copy(cHighlandMoss);
    } else {
      tmp.copy(cHarborGrass);
    }

    const shade = 0.96 + 0.05 * Math.sin(cx * 1.7 + cz * 2.3);
    tmp.multiplyScalar(shade);

    for (let k = 0; k < 3; k++) {
      colors[(i + k) * 3] = tmp.r;
      colors[(i + k) * 3 + 1] = tmp.g;
      colors[(i + k) * 3 + 2] = tmp.b;
    }
  }

  topGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  const terrainMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.88,
    metalness: 0.03,
    flatShading: true,
  });
  const topMesh = new THREE.Mesh(topGeo, terrainMat);
  topMesh.receiveShadow = true;
  topMesh.castShadow = true;
  group.add(topMesh);

  // === Central Bluestone Courtyard (青石台院) + 3 Flights of Dressed Steps + Low Parapet Curbs ===
  // Eliminates the old jagged white terrain triangles around Central Beacon Plaza!
  const plazaGroup = new THREE.Group();
  plazaGroup.position.set(0.0, 1.62, 0.4);
  const bluestoneMat = new THREE.MeshStandardMaterial({
    color: 0xc2cac2,
    roughness: 0.88,
    metalness: 0.03,
    flatShading: true,
  });
  const curbStoneMat = new THREE.MeshStandardMaterial({
    color: 0x9aa49e,
    roughness: 0.91,
    metalness: 0.03,
    flatShading: true,
  });

  // Crisp 12-sided dressed bluestone courtyard terrace slab + masonry retaining skirt
  const plazaRadius = 2.92;
  const plazaSlab = new THREE.Mesh(
    new THREE.CylinderGeometry(plazaRadius, plazaRadius * 1.06, 0.86, 12),
    bluestoneMat
  );
  plazaSlab.position.y = -0.41; // top surface sits flush at local +0.02 (world y = 1.64)!
  plazaSlab.receiveShadow = true;
  plazaSlab.castShadow = true;
  plazaGroup.add(plazaSlab);

  // 3 Stairway Angles: SE Harbor (+0.78 rad), SW Supply Bay (-0.84 rad), North Ridge (Math.PI rad)
  const stairAngles = [0.76, -0.84, Math.PI];

  // Collect all dressed-stone curb/stair/cheek/newel boxes into ONE InstancedMesh (34 draw calls -> 1!)
  const curbBoxes: Array<{
    pos: [number, number, number];
    rot: [number, number, number];
    scale: [number, number, number];
    tint: number;
  }> = [];

  // Low dressed-stone border parapet walls on all non-stair segments
  const wallSegs = 12;
  for (let s = 0; s < wallSegs; s++) {
    const aMid = ((s + 0.5) / wallSegs) * Math.PI * 2;
    const nearStair = stairAngles.some((sa) => Math.abs(angDiff(aMid, sa)) < 0.34);
    const nearFrontGate = Math.abs(angDiff(aMid, 0.25)) < 0.26;
    if (nearStair || nearFrontGate) continue;

    curbBoxes.push({
      pos: [Math.sin(aMid) * (plazaRadius - 0.14), 0.1, Math.cos(aMid) * (plazaRadius - 0.14)],
      rot: [0, aMid, 0],
      scale: [1.22, 0.16, 0.18],
      tint: 0.98 + (s % 3) * 0.015,
    });
  }

  // Build 3 crisp stone stairways connecting Central Plaza to Harbor, Supply Bay, and North Ridge!
  for (const sa of stairAngles) {
    const isNorthAscent = Math.abs(angDiff(sa, Math.PI)) < 0.2;
    if (isNorthAscent) {
      const stepCount = 6;
      for (let st = 0; st < stepCount; st++) {
        const dist = plazaRadius + 0.16 + st * 0.28;
        const localTopY = 0.16 + st * 0.14;
        curbBoxes.push({
          pos: [0, localTopY - 0.13, -dist],
          rot: [0, 0, 0],
          scale: [1.2, 0.26, 0.34],
          tint: 0.97 + (st % 2) * 0.025,
        });
      }

      // Solid upper stone landing slab bridging top step cleanly onto the North Ridge plateau (world y = 2.62)
      const landingSlab = new THREE.Mesh(new THREE.BoxGeometry(1.26, 0.36, 0.56), bluestoneMat);
      landingSlab.position.set(0, 1.0 - 0.18, -(plazaRadius + 1.92));
      landingSlab.castShadow = true;
      landingSlab.receiveShadow = true;
      plazaGroup.add(landingSlab);

      // Raked solid masonry cheek parapets + squared terminal newel blocks flanking the ascent
      const slopeAngle = Math.atan2(0.84, 1.68);
      for (const side of [-1, 1]) {
        curbBoxes.push({
          pos: [side * 0.69, 0.41, -3.96],
          rot: [slopeAngle, 0, 0],
          scale: [0.18, 0.62, 2.24],
          tint: 0.96,
        });
        curbBoxes.push({
          pos: [side * 0.69, 0.04, -2.96],
          rot: [0, 0, 0],
          scale: [0.22, 0.42, 0.24],
          tint: 1.0,
        });
        curbBoxes.push({
          pos: [side * 0.69, 0.96, -4.92],
          rot: [0, 0, 0],
          scale: [0.22, 0.48, 0.26],
          tint: 1.0,
        });
      }
      continue;
    }

    const stepCount = 5;
    for (let st = 0; st < stepCount; st++) {
      const dist = plazaRadius + 0.18 + st * 0.32;
      const stepY = -0.08 - st * 0.15;
      curbBoxes.push({
        pos: [Math.sin(sa) * dist, stepY, Math.cos(sa) * dist],
        rot: [0, sa, 0],
        scale: [1.18, 0.16, 0.36],
        tint: 0.97 + (st % 2) * 0.025,
      });
    }
    for (const side of [-1, 1]) {
      const midDist = plazaRadius + 0.82;
      const perpX = Math.cos(sa) * side * 0.66;
      const perpZ = -Math.sin(sa) * side * 0.66;
      curbBoxes.push({
        pos: [Math.sin(sa) * midDist + perpX, -0.36, Math.cos(sa) * midDist + perpZ],
        rot: [0, sa, 0],
        scale: [0.16, 0.32, 1.68],
        tint: 0.96,
      });
    }
  }

  if (curbBoxes.length > 0) {
    const curbInst = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1, 1, 1),
      curbStoneMat,
      curbBoxes.length
    );
    curbInst.castShadow = true;
    curbInst.receiveShadow = true;
    const pDummy = new THREE.Object3D();
    const pColor = new THREE.Color();
    curbBoxes.forEach((b, idx) => {
      pDummy.position.set(...b.pos);
      pDummy.rotation.set(...b.rot);
      pDummy.scale.set(...b.scale);
      pDummy.updateMatrix();
      curbInst.setMatrixAt(idx, pDummy.matrix);
      pColor.setScalar(b.tint);
      curbInst.setColorAt(idx, pColor);
    });
    curbInst.instanceMatrix.needsUpdate = true;
    if (curbInst.instanceColor) curbInst.instanceColor.needsUpdate = true;
    plazaGroup.add(curbInst);
  }
  group.add(plazaGroup);

  // Underwater inverted faceted reef cone grounding the island in deep water
  const reefGeo = new THREE.ConeGeometry(13.8, 5.8, 20, 2);
  reefGeo.rotateX(Math.PI);
  const reefPos = reefGeo.attributes.position;
  for (let i = 0; i < reefPos.count; i++) {
    const rx = reefPos.getX(i);
    const ry = reefPos.getY(i);
    const rz = reefPos.getZ(i);
    const ang = Math.atan2(rz, rx);
    const scale = (coastRadiusAtAngle(ang) * coastScale * 1.15) / 13.8;
    reefPos.setXYZ(i, rx * scale, ry - 3.9, rz * scale);
  }
  reefGeo.computeVertexNormals();
  const reefMat = new THREE.MeshStandardMaterial({
    color: 0x3b5050,
    roughness: 0.95,
    flatShading: true,
  });
  group.add(new THREE.Mesh(reefGeo, reefMat));

  // Build single-source exact height sampler over generated terrain triangles + Central Plaza terrace!
  const halfExtent = Math.max(19.0, Math.ceil(16.0 * coastScale + 5.0));
  const rawSampler = createMeshHeightSampler(posArray, heightAt, halfExtent);
  const sampleGroundY = (x: number, z: number): number => {
    const meshY = rawSampler(x, z);
    // Account for Central Bluestone Courtyard slab top (1.64 within r <= 2.90 around (0, 0.4))
    const dPlaza = Math.hypot(x - 0.0, z - 0.4);
    if (dPlaza <= 2.88) {
      return Math.max(meshY, 1.64);
    }
    return meshY;
  };

  return {
    group,
    sampleGroundY,
    totalTriangles,
    aboveWaterTriangles,
    cliffTriangles,
    landBoundPoints,
  };
}

function buildHarborPierQuayAndSkiff(
  sampleGroundY: (x: number, z: number) => number,
  coastScale = 1.0
): {
  pierGroup: THREE.Group;
  skiff: THREE.Group;
  pierPlanks: TerrainStats['pierPlanks'];
  westQuay: TerrainStats['westQuay'];
  skiffInfo: TerrainStats['skiff'];
  pierBoundPoints: Array<[number, number, number]>;
} {
  const pierGroup = new THREE.Group();
  const pierBoundPoints: Array<[number, number, number]> = [];
  const shoreShiftX = (coastScale - 1.0) * 11.4;

  const woodMat = new THREE.MeshStandardMaterial({
    color: 0x9e754c,
    roughness: 0.82,
    flatShading: true,
  });
  const darkWoodMat = new THREE.MeshStandardMaterial({
    color: 0x5c4129,
    roughness: 0.88,
    flatShading: true,
  });
  const stoneQuayMat = new THREE.MeshStandardMaterial({
    color: 0x899490,
    roughness: 0.89,
    flatShading: true,
  });

  // 1. East Harbor Wooden Jetty: 9 planks extending cleanly from shore edge out over shallow sea!
  // Sampled across the full plank Z-span so 9/9 planks + shore threshold sit strictly ABOVE the adjacent
  // beach/courtyard bank with a clean shore-aligned stone sill & timber transition (zero diagonal terrain clip!).
  const pierZ = 3.25;
  const pierDeckTopY = 0.66;
  const plankThickness = 0.1;
  const pierPlanks: TerrainStats['pierPlanks'] = [];

  const maxSpanGroundY = (px: number, halfSpan = 0.82) =>
    Math.max(
      sampleGroundY(px, pierZ - halfSpan),
      sampleGroundY(px, pierZ),
      sampleGroundY(px, pierZ + halfSpan)
    );

  // Collect repeated static pier & quay boxes/pilings into 4 InstancedMeshes (28 draw calls -> 4!)
  type BoxSpec = {
    pos: [number, number, number];
    rot: [number, number, number];
    scale: [number, number, number];
    tint?: number;
  };
  const woodBoxes: BoxSpec[] = [];
  const darkWoodBoxes: BoxSpec[] = [];
  const darkWoodCyls: BoxSpec[] = [];
  const stoneBoxes: BoxSpec[] = [];

  // Low shore-angled dressed-stone pierhead sill bridging the diagonal beach slope & incoming harbor footpath
  const abutmentX = 10.92 + shoreShiftX;
  const abutmentZ = 3.21;
  const abutmentGroundY = maxSpanGroundY(abutmentX, 0.78);
  const abutmentTopY = Math.max(0.585, abutmentGroundY + 0.045);
  stoneBoxes.push({
    pos: [abutmentX, abutmentTopY - 0.14, abutmentZ],
    rot: [0, -0.18, 0],
    scale: [0.52, 0.28, 1.62],
  });

  // Two gently fanned cedar threshold planks smoothly turning & ramping from shore sill onto the main jetty deck
  for (let s = 0; s < 2; s++) {
    const sx = 11.12 + shoreShiftX + s * 0.31;
    const sz = 3.23 + s * 0.012;
    const sg = maxSpanGroundY(sx, 0.78);
    const targetTopY = abutmentTopY + 0.025 + s * 0.026;
    woodBoxes.push({
      pos: [sx, Math.max(sg + 0.065, targetTopY - 0.045), sz],
      rot: [0, -0.12 + s * 0.07, 0],
      scale: [0.32, 0.09, 1.56 + s * 0.04],
      tint: 0.96 + s * 0.04,
    });
  }

  // Full-length longitudinal stringer beams extending cleanly under threshold & all 9 jetty planks
  for (const sz of [pierZ - 0.56, pierZ + 0.56]) {
    darkWoodBoxes.push({
      pos: [13.26 + shoreShiftX, pierDeckTopY - 0.14, sz],
      rot: [0, 0, 0],
      scale: [4.36, 0.11, 0.12],
    });
  }

  for (let i = 0; i < 9; i++) {
    const px = 11.72 + shoreShiftX + i * 0.44;
    const gY = sampleGroundY(px, pierZ);
    const spanGY = maxSpanGroundY(px, 0.81);
    const centerY = Math.max(pierDeckTopY - plankThickness * 0.5, spanGY + 0.08, gY + 0.16);
    woodBoxes.push({
      pos: [px, centerY, pierZ],
      rot: [0, 0, 0],
      scale: [0.38, plankThickness, 1.62],
      tint: 0.96 + ((i * 3) % 4) * 0.024,
    });

    pierPlanks.push({
      x: px,
      deckY: centerY + plankThickness * 0.5,
      centerY,
      groundY: gY,
    });
  }
  pierBoundPoints.push([15.45 + shoreShiftX, pierDeckTopY + 0.2, pierZ - 0.85]);
  pierBoundPoints.push([15.45 + shoreShiftX, pierDeckTopY + 0.2, pierZ + 0.85]);

  // Timber pilings supporting shore threshold & jetty out into shallow harbor water
  const postXs = [11.28, 12.15, 13.6, 15.05].map((x) => x + shoreShiftX);
  for (const px of postXs) {
    for (const pz of [pierZ - 0.72, pierZ + 0.72]) {
      darkWoodCyls.push({
        pos: [px, 0.12, pz],
        rot: [0, 0, 0],
        scale: [1.0, 1.48, 1.0],
      });
    }
  }

  // 2. West Supply Bay Stone Loading Quay & Timber Cargo Crane embedded into West Rocky Cove!
  const quayX = -10.35 - shoreShiftX;
  const quayZ = 1.55;
  const quayGroundY = sampleGroundY(quayX, quayZ);
  const quayTopY = Math.max(0.94, quayGroundY + 0.36);
  const quayHeight = 1.42;

  stoneBoxes.push({
    pos: [quayX, quayTopY - quayHeight * 0.5, quayZ],
    rot: [0, 0, 0],
    scale: [2.35, quayHeight, 3.35],
    tint: 0.98,
  });
  stoneBoxes.push({
    pos: [quayX, quayTopY - 0.03, quayZ],
    rot: [0, 0, 0],
    scale: [2.46, 0.1, 3.46],
    tint: 1.03,
  });

  woodBoxes.push({
    pos: [quayX + 0.45, quayTopY + 0.18, quayZ + 0.85],
    rot: [0, 0.28, 0],
    scale: [0.42, 0.36, 0.42],
    tint: 0.98,
  });
  darkWoodCyls.push({
    pos: [quayX - 0.55, quayTopY + 0.9, quayZ - 0.75],
    rot: [0, 0, 0],
    scale: [1.08, 1.85, 1.08],
  });
  woodBoxes.push({
    pos: [quayX - 1.08, quayTopY + 1.62, quayZ - 0.75],
    rot: [0, 0, 0.34],
    scale: [1.55, 0.11, 0.11],
    tint: 1.0,
  });
  darkWoodBoxes.push({
    pos: [quayX - 0.85, quayTopY + 1.22, quayZ - 0.75],
    rot: [0, 0, 0.82],
    scale: [0.88, 0.08, 0.08],
  });

  const addInstancedGroup = (
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    specs: BoxSpec[],
    castShadow: boolean,
    receiveShadow: boolean
  ) => {
    if (specs.length === 0) return;
    const inst = new THREE.InstancedMesh(geo, mat, specs.length);
    inst.castShadow = castShadow;
    inst.receiveShadow = receiveShadow;
    const d = new THREE.Object3D();
    const col = new THREE.Color();
    let hasTint = false;
    specs.forEach((sp, idx) => {
      d.position.set(...sp.pos);
      d.rotation.set(...sp.rot);
      d.scale.set(...sp.scale);
      d.updateMatrix();
      inst.setMatrixAt(idx, d.matrix);
      if (sp.tint !== undefined) {
        hasTint = true;
        col.setScalar(sp.tint);
        inst.setColorAt(idx, col);
      }
    });
    inst.instanceMatrix.needsUpdate = true;
    if (hasTint && inst.instanceColor) inst.instanceColor.needsUpdate = true;
    pierGroup.add(inst);
  };

  addInstancedGroup(new THREE.BoxGeometry(1, 1, 1), woodMat, woodBoxes, true, true);
  addInstancedGroup(new THREE.BoxGeometry(1, 1, 1), darkWoodMat, darkWoodBoxes, true, false);
  addInstancedGroup(new THREE.CylinderGeometry(0.1, 0.118, 1.0, 6), darkWoodMat, darkWoodCyls, true, false);
  addInstancedGroup(new THREE.BoxGeometry(1, 1, 1), stoneQuayMat, stoneBoxes, true, true);

  pierBoundPoints.push([quayX - 1.55, quayTopY + 1.8, quayZ - 0.75]);
  pierBoundPoints.push([quayX - 1.2, quayTopY, quayZ + 1.7]);

  // 3. Moored Low-Poly Wooden Skiff floating in open East Harbor water (keel well above seabed!)
  const skiffX = 14.35 + shoreShiftX;
  const skiffZ = 4.95;
  const skiffSeabedY = sampleGroundY(skiffX, skiffZ);
  const skiffBaseY = 0.11;

  const skiff = new THREE.Group();
  skiff.position.set(skiffX, skiffBaseY, skiffZ);
  skiff.rotation.y = 0.42;

  const hullMat = new THREE.MeshStandardMaterial({
    color: 0xbc6440,
    roughness: 0.76,
    flatShading: true,
  });
  const hull = new THREE.Mesh(new THREE.CylinderGeometry(0.54, 0.34, 1.68, 7), hullMat);
  hull.rotation.z = Math.PI / 2;
  hull.scale.set(0.46, 1, 0.84);
  hull.castShadow = true;
  skiff.add(hull);

  const gunwale = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.06, 0.72), darkWoodMat);
  gunwale.position.y = 0.16;
  skiff.add(gunwale);

  const seat = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.07, 0.68), woodMat);
  seat.position.y = 0.19;
  skiff.add(seat);

  pierBoundPoints.push([skiffX + 0.85, 0.35, skiffZ + 0.65]);

  return {
    pierGroup,
    skiff,
    pierPlanks,
    westQuay: { x: quayX, z: quayZ, topY: quayTopY, groundY: quayGroundY },
    skiffInfo: { x: skiffX, y: skiffBaseY, z: skiffZ, groundY: skiffSeabedY },
    pierBoundPoints,
  };
}

/**
 * Builds 3 continuous warm dirt trunk roads (Central Plaza -> East Harbor, West Supply Bay, North Ridge)
 * with branch paths to every courtyard gate + ~64 stepping flagstones, PLUS 3-5 tree pine/broadleaf
 * clusters strictly excluded from courtyard entrances, roads, AND default camera-to-Westie sightlines!
 */
function buildRoadsFlagstonesAndClusteredFlora(
  bots: BotConfig[],
  sampleGroundY: (x: number, z: number) => number,
  contactShadowTex?: THREE.Texture,
  coastScale = 1.0
): {
  group: THREE.Group;
  treeOccluders: OccluderSphere[];
  flagstoneCount: number;
  treeCount: number;
} {
  const group = new THREE.Group();
  const dummy = new THREE.Object3D();

  const gatePosOf = (b: BotConfig, dist = 1.72): [number, number] => [
    b.position[0] + Math.sin(b.facingAngle) * dist,
    b.position[2] + Math.cos(b.facingAngle) * dist,
  ];

  // === 1. Three Trunk Dirt Roads (width 0.52-0.76) + Dynamic Courtyard Gate Branches ===
  const roadCurves: Array<{ curve: THREE.CatmullRomCurve3; width: number }> = [];
  const makeCurve = (pts2d: Array<[number, number]>, width: number) => {
    const pts3d = pts2d.map(([px, pz]) => new THREE.Vector3(px, sampleGroundY(px, pz) + 0.022, pz));
    roadCurves.push({ curve: new THREE.CatmullRomCurve3(pts3d), width });
  };

  // Trunk A: Central SE Stairway -> East Creator Harbor Spine -> Pier Abutment
  const eastTrunkPts: Array<[number, number]> = [
    [2.5, 2.8],
    [4.4, 2.8],
    [6.8, 2.5],
    [9.4, 2.9],
    [11.0 + (coastScale - 1.0) * 11.4, 3.25],
  ];
  makeCurve(eastTrunkPts, 0.72);
  // Trunk B: Central SW Stairway -> West Supply Bay Spine -> West Stone Quay
  const westTrunkPts: Array<[number, number]> = [
    [-2.5, 2.5],
    [-4.8, 2.2],
    [-7.2, 1.5],
    [-9.3 - (coastScale - 1.0) * 11.4, 1.55],
  ];
  makeCurve(westTrunkPts, 0.68);
  // Trunk C: Top of North Stairway Landing -> Ridge Trail -> North Engineering Highland
  const northTrunkPts: Array<[number, number]> = [
    [0.0, -4.64],
    [0.18, -5.18],
    [0.15, -5.72],
  ];
  makeCurve(northTrunkPts, 0.64);

  // Scenic junction hints for the classic courtyard pads (purely geometric, zero hardcoded bot IDs!)
  const scenicJunctionByPad: Array<{ padX: number; padZ: number; trunkPt: [number, number] }> = [
    { padX: 5.2, padZ: 4.7, trunkPt: [5.1, 3.0] },
    { padX: 3.4, padZ: 7.6, trunkPt: [4.2, 4.5] },
    { padX: 8.5, padZ: 1.2, trunkPt: [7.8, 2.5] },
    { padX: 7.3, padZ: -3.3, trunkPt: [6.8, 0.8] },
    { padX: 10.0, padZ: 5.4, trunkPt: [9.8, 3.6] },
    { padX: -6.7, padZ: 4.6, trunkPt: [-5.3, 2.6] },
    { padX: -8.3, padZ: -1.7, trunkPt: [-7.1, 0.9] },
    { padX: -2.9, padZ: -6.7, trunkPt: [-0.3, -5.6] },
    { padX: 3.3, padZ: -6.1, trunkPt: [0.8, -5.6] },
  ];

  // Dense anchor samples along all 3 trunk roads for dynamic courtyard layouts (1..24+ bots)
  const trunkAnchorSamples: Array<[number, number]> = [];
  for (const rc of roadCurves) {
    for (let i = 0; i <= 10; i++) {
      const pt = rc.curve.getPoint(i / 10);
      trunkAnchorSamples.push([pt.x, pt.z]);
    }
  }

  for (const b of bots) {
    // Skip central plaza (already connected directly to the 3 stone stairways)
    if (Math.hypot(b.position[0], b.position[2] - 0.4) < 3.2) continue;
    const gate = gatePosOf(b, 1.65);

    const scenic = scenicJunctionByPad.find(
      (j) => Math.hypot(b.position[0] - j.padX, b.position[2] - j.padZ) < 0.8
    );

    let trunkPt: [number, number];
    if (scenic) {
      trunkPt = scenic.trunkPt;
    } else {
      let bestDist = Infinity;
      let bestAnchor: [number, number] = trunkAnchorSamples[0] ?? [0, 0];
      for (const anchor of trunkAnchorSamples) {
        const d = Math.hypot(gate[0] - anchor[0], gate[1] - anchor[1]);
        if (d < bestDist) {
          bestDist = d;
          bestAnchor = anchor;
        }
      }
      // For outer-ring bots far from trunks, draw a short scenic garden approach spur instead of crossing inner pads
      if (bestDist > 6.8) {
        const dx = bestAnchor[0] - gate[0];
        const dz = bestAnchor[1] - gate[1];
        const norm = Math.max(1e-4, Math.hypot(dx, dz));
        trunkPt = [gate[0] + (dx / norm) * 2.8, gate[1] + (dz / norm) * 2.8];
      } else {
        trunkPt = bestAnchor;
      }
    }

    const mid: [number, number] = [
      (trunkPt[0] + gate[0]) * 0.5 + (gate[1] - trunkPt[1]) * 0.1,
      (trunkPt[1] + gate[1]) * 0.5 - (gate[0] - trunkPt[0]) * 0.1,
    ];
    makeCurve([trunkPt, mid, gate], 0.5);
  }

  // Build continuous ground-hugging dirt road ribbon geometry
  const roadPositions: number[] = [];
  const roadSamples2D: Array<[number, number]> = [];

  for (const { curve, width } of roadCurves) {
    const len = curve.getLength();
    const divs = Math.max(8, Math.ceil(len * 4.5));
    const leftPts: Array<[number, number, number]> = [];
    const rightPts: Array<[number, number, number]> = [];

    for (let i = 0; i <= divs; i++) {
      const u = i / divs;
      const pt = curve.getPoint(u);
      const tan = curve.getTangent(u);
      const nx = -tan.z;
      const nz = tan.x;
      const nLen = Math.max(1e-4, Math.hypot(nx, nz));
      const taper = 1.0 - 0.18 * Math.pow(Math.abs(u - 0.5) * 2, 2);
      const hw = width * 0.5 * taper;

      const lx = pt.x + (nx / nLen) * hw;
      const lz = pt.z + (nz / nLen) * hw;
      const rx = pt.x - (nx / nLen) * hw;
      const rz = pt.z - (nz / nLen) * hw;

      leftPts.push([lx, sampleGroundY(lx, lz) + 0.024, lz]);
      rightPts.push([rx, sampleGroundY(rx, rz) + 0.024, rz]);
      roadSamples2D.push([pt.x, pt.z]);
    }

    for (let i = 0; i < divs; i++) {
      const l0 = leftPts[i];
      const r0 = rightPts[i];
      const l1 = leftPts[i + 1];
      const r1 = rightPts[i + 1];
      roadPositions.push(l0[0], l0[1], l0[2], r0[0], r0[1], r0[2], r1[0], r1[1], r1[2]);
      roadPositions.push(l0[0], l0[1], l0[2], r1[0], r1[1], r1[2], l1[0], l1[1], l1[2]);
    }
  }

  const roadGeo = new THREE.BufferGeometry();
  roadGeo.setAttribute('position', new THREE.Float32BufferAttribute(roadPositions, 3));
  roadGeo.computeVertexNormals();
  const roadMat = new THREE.MeshStandardMaterial({
    color: 0xdccbb0,
    roughness: 0.93,
    metalness: 0.01,
    flatShading: true,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const roadMesh = new THREE.Mesh(roadGeo, roadMat);
  roadMesh.receiveShadow = true;
  group.add(roadMesh);

  // === 2. ~64 Stepping Bluestone Flagstones Providing Crisp Tactile Rhythm Along Roads ===
  const stones: Array<{ x: number; y: number; z: number; rot: number; sx: number; sz: number }> = [];
  for (let cIdx = 0; cIdx < roadCurves.length; cIdx++) {
    const { curve } = roadCurves[cIdx];
    const len = curve.getLength();
    const stepSpacing = 0.44;
    const count = Math.max(2, Math.floor(len / stepSpacing));
    for (let i = 1; i <= count; i++) {
      const u = (i - 0.35) / count;
      if (u <= 0.04 || u >= 0.96) continue;
      const pt = curve.getPoint(u);
      const tan = curve.getTangent(u);
      const lateral = ((i + cIdx) % 2 === 0 ? 1 : -1) * 0.065;
      const sx = pt.x - tan.z * lateral;
      const sz = pt.z + tan.x * lateral;
      const sy = sampleGroundY(sx, sz);
      if (sy < 0.25) continue;
      // Avoid overlapping building centers
      if (bots.some((b) => Math.hypot(sx - b.position[0], sz - b.position[2]) < 1.55)) continue;
      stones.push({
        x: sx,
        y: sy + 0.036,
        z: sz,
        rot: Math.atan2(tan.x, tan.z),
        sx: 0.95 + ((i * 7) % 3) * 0.14,
        sz: 0.78 + ((i * 5) % 3) * 0.12,
      });
    }
  }

  if (stones.length > 0) {
    const stoneInst = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.21, 0.23, 0.055, 6),
      new THREE.MeshStandardMaterial({ color: 0xbec7be, roughness: 0.9, flatShading: true }),
      stones.length
    );
    stoneInst.receiveShadow = true;
    const stoneTint = new THREE.Color();
    stones.forEach((st, idx) => {
      dummy.position.set(st.x, st.y, st.z);
      dummy.scale.set(st.sx, 1, st.sz);
      dummy.rotation.set(0, st.rot + (idx % 3) * 0.18, 0);
      dummy.updateMatrix();
      stoneInst.setMatrixAt(idx, dummy.matrix);
      stoneTint.setScalar(0.95 + ((idx * 5) % 4) * 0.03);
      stoneInst.setColorAt(idx, stoneTint);
    });
    stoneInst.instanceMatrix.needsUpdate = true;
    if (stoneInst.instanceColor) stoneInst.instanceColor.needsUpdate = true;
    group.add(stoneInst);
  }

  // === 3. Clustered Pine & Broadleaf Groves (3-5 trees/cluster) + HARD SIGHTLINE EXCLUSION ===
  const westieHeadTargets = bots.map((b) => {
    const isCentralPlaza = b.district === 'central' || b.building === 'beacon-plaza';
    const gateDist = isCentralPlaza ? 2.18 : 1.78;
    const wx = b.position[0] + Math.sin(b.facingAngle) * gateDist;
    const wz = b.position[2] + Math.cos(b.facingAngle) * gateDist;
    const wy = sampleGroundY(wx, wz);
    return { botId: b.id, wx, wz, headY: wy + 0.72 };
  });

  // Reference wide & narrow default overview camera corridors so NO tree ever blocks ANY Westie head!
  const overviewCams: Array<[number, number, number]> = [
    [15.5, 22.0, 26.0], // wide 1280x800 corridor
    [25.5, 28.5, 26.5], // narrow 420x820 corridor
    [11.0, 28.0, 34.0], // legacy narrow corridor
  ];

  const hash = (n: number) => {
    const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
    return s - Math.floor(s);
  };

  const blocksAnySightline = (tx: number, ty: number, tz: number, scale: number): boolean => {
    const canopyY = ty + 0.98 * scale;
    const canopyR = 0.64 * scale + 0.18; // generous clearance around every Westie head!

    for (const cam of overviewCams) {
      for (const wh of westieHeadTargets) {
        const dx = wh.wx - cam[0];
        const dy = wh.headY - cam[1];
        const dz = wh.wz - cam[2];
        const lenSq = dx * dx + dy * dy + dz * dz;
        const u = ((tx - cam[0]) * dx + (canopyY - cam[1]) * dy + (tz - cam[2]) * dz) / lenSq;
        if (u > 0.05 && u < 1.02) {
          const cx = cam[0] + dx * u - tx;
          const cy = cam[1] + dy * u - canopyY;
          const cz = cam[2] + dz * u - tz;
          if (cx * cx + cy * cy + cz * cz < canopyR * canopyR) {
            return true;
          }
        }
      }
    }
    return false;
  };

  const isValidTreeSpot = (
    x: number,
    z: number,
    scale: number,
    existing: Array<{ x: number; z: number }>
  ): boolean => {
    const r = Math.hypot(x, z);
    const maxR = coastRadiusAtAngle(Math.atan2(z, x)) * coastScale;
    if (r > maxR * 0.90) return false;

    const y = sampleGroundY(x, z);
    if (y < 0.48) return false;

    // Exclude Central Plaza
    if (Math.hypot(x, z - 0.4) < 3.55) return false;

    // Exclude all buildings & Westie entrance gates
    for (const b of bots) {
      if (Math.hypot(x - b.position[0], z - b.position[2]) < 2.55) return false;
    }
    for (const wh of westieHeadTargets) {
      if (Math.hypot(x - wh.wx, z - wh.wz) < 1.65) return false;
    }

    // Exclude road ribbons
    for (let i = 0; i < roadSamples2D.length; i += 2) {
      if (Math.hypot(x - roadSamples2D[i][0], z - roadSamples2D[i][1]) < 0.78) return false;
    }

    // Keep natural spacing inside cluster
    for (const e of existing) {
      if (Math.hypot(x - e.x, z - e.z) < 0.76) return false;
    }

    // Hard sightline exclusion (guarantees every Westie resident is 100% unobstructed!)
    if (blocksAnySightline(x, y, z, scale)) return false;

    return true;
  };

  // Curated scenic grove centers (cliff shoulders, north pine forest, ridge flanks, bay backdrop)
  const groveAnchors: Array<{ x: number; z: number; count: number; pineBias: number }> = [
    { x: -5.4, z: -6.8, count: 5, pineBias: 0.95 }, // NW cliff shoulder behind Observatory Spire
    { x: -0.2, z: -8.3, count: 4, pineBias: 0.95 }, // North promontory ridge crest
    { x: 6.1, z: -6.6, count: 4, pineBias: 0.9 }, // NE cliff flank behind Precision Workshop
    { x: -10.2, z: -4.2, count: 4, pineBias: 0.85 }, // NW coastal bluff behind Twin Lighthouse (safely behind, NOT in front!)
    { x: -4.6, z: -2.2, count: 3, pineBias: 0.75 }, // West-central cliff base
    { x: -9.6, z: 4.8, count: 4, pineBias: 0.65 }, // SW bluff behind Granary Library
    { x: -3.4, z: 6.9, count: 4, pineBias: 0.4 }, // South grove between Granary & Letter Pavilion
    { x: 9.8, z: -2.1, count: 3, pineBias: 0.5 }, // East bluff between Printshop & Glass Pavilion
    { x: 4.3, z: -2.5, count: 3, pineBias: 0.7 }, // East-North slope transition
    { x: 1.0, z: 5.2, count: 3, pineBias: 0.3 }, // South-central sunny slope
  ];

  const treeCoords: Array<{ x: number; y: number; z: number; scale: number; pine: boolean }> = [];
  let seed = 1;
  for (const grove of groveAnchors) {
    let placed = 0;
    for (let attempt = 0; attempt < 28 && placed < grove.count; attempt++) {
      seed += 1;
      const a = hash(seed * 3) * Math.PI * 2;
      const dist = placed === 0 ? 0.25 : 0.72 + hash(seed * 5) * 1.45;
      const tx = grove.x + Math.cos(a) * dist;
      const tz = grove.z + Math.sin(a) * dist;
      // Establish clear hero-to-sapling height hierarchy inside each cluster (1 tall anchor + medium + small)!
      const scale =
        placed === 0
          ? 1.16 + hash(seed * 7) * 0.18
          : placed === 1
            ? 0.92 + hash(seed * 11) * 0.16
            : 0.68 + hash(seed * 13) * 0.2;

      if (!isValidTreeSpot(tx, tz, scale, treeCoords)) continue;
      const ty = sampleGroundY(tx, tz);
      treeCoords.push({
        x: tx,
        y: ty,
        z: tz,
        scale,
        pine: hash(seed * 17) < grove.pineBias,
      });
      placed++;
    }
  }

  const treeOccluders: OccluderSphere[] = treeCoords.map((t) => ({
    x: t.x,
    y: t.y + 0.96 * t.scale,
    z: t.z,
    r: 0.48 * t.scale,
  }));

  const trunkMat = new THREE.MeshStandardMaterial({
    color: 0x624732,
    roughness: 0.9,
    flatShading: true,
  });
  // Distinct celadon-pine & moss-olive hues keeping clear value separation against night grass slopes!
  const pineMat = new THREE.MeshStandardMaterial({
    color: 0x386652,
    roughness: 0.82,
    flatShading: true,
  });
  const broadleafMat = new THREE.MeshStandardMaterial({
    color: 0x679468,
    roughness: 0.82,
    flatShading: true,
  });

  const pines = treeCoords.filter((t) => t.pine);
  const broads = treeCoords.filter((t) => !t.pine);

  if (treeCoords.length > 0) {
    const trunks = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.075, 0.115, 0.54, 5),
      trunkMat,
      treeCoords.length
    );
    trunks.castShadow = true;
    treeCoords.forEach((t, idx) => {
      dummy.position.set(t.x, t.y + 0.23 * t.scale, t.z);
      dummy.scale.setScalar(t.scale);
      dummy.rotation.set(0, idx * 0.7, 0);
      dummy.updateMatrix();
      trunks.setMatrixAt(idx, dummy.matrix);
    });
    group.add(trunks);

    // Soft elliptical ground contact shadows beneath every tree trunk!
    if (contactShadowTex) {
      const shadowGeo = new THREE.PlaneGeometry(1.15, 1.15);
      shadowGeo.rotateX(-Math.PI / 2);
      const shadowMat = new THREE.MeshBasicMaterial({
        map: contactShadowTex,
        transparent: true,
        opacity: 0.17,
        depthWrite: false,
      });
      const treeShadows = new THREE.InstancedMesh(shadowGeo, shadowMat, treeCoords.length);
      treeCoords.forEach((t, idx) => {
        dummy.position.set(t.x, t.y + 0.025, t.z);
        dummy.scale.set(t.scale, 1, t.scale);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        treeShadows.setMatrixAt(idx, dummy.matrix);
      });
      group.add(treeShadows);
    }
  }

  if (pines.length > 0) {
    // Merge lower & upper tiered pine cones into a single BufferGeometry so all pines draw in 1 InstancedMesh call!
    const lowGeo = new THREE.ConeGeometry(0.5, 0.92, 6).toNonIndexed();
    lowGeo.translate(0, 0.76, 0);
    const upGeo = new THREE.ConeGeometry(0.36, 0.76, 6).toNonIndexed();
    upGeo.translate(0, 1.22, 0);
    const lowPos = lowGeo.attributes.position.array as Float32Array;
    const upPos = upGeo.attributes.position.array as Float32Array;
    const mergedPos = new Float32Array(lowPos.length + upPos.length);
    mergedPos.set(lowPos, 0);
    mergedPos.set(upPos, lowPos.length);
    const pineCanopyGeo = new THREE.BufferGeometry();
    pineCanopyGeo.setAttribute('position', new THREE.BufferAttribute(mergedPos, 3));
    pineCanopyGeo.computeVertexNormals();
    lowGeo.dispose();
    upGeo.dispose();

    const pineInst = new THREE.InstancedMesh(pineCanopyGeo, pineMat, pines.length);
    pineInst.castShadow = true;
    pineInst.receiveShadow = true;
    const pineTint = new THREE.Color();
    pines.forEach((t, idx) => {
      dummy.position.set(t.x, t.y, t.z);
      dummy.scale.setScalar(t.scale);
      dummy.rotation.set(0, idx * 1.1, 0);
      dummy.updateMatrix();
      pineInst.setMatrixAt(idx, dummy.matrix);
      pineTint.setScalar(0.94 + ((idx * 7) % 5) * 0.03);
      pineInst.setColorAt(idx, pineTint);
    });
    pineInst.instanceMatrix.needsUpdate = true;
    if (pineInst.instanceColor) pineInst.instanceColor.needsUpdate = true;
    group.add(pineInst);
  }

  if (broads.length > 0) {
    const crowns = new THREE.InstancedMesh(
      new THREE.IcosahedronGeometry(0.52, 0),
      broadleafMat,
      broads.length
    );
    crowns.castShadow = true;
    crowns.receiveShadow = true;
    const crownTint = new THREE.Color();
    broads.forEach((t, idx) => {
      dummy.position.set(t.x, t.y + 0.84 * t.scale, t.z);
      dummy.scale.set(t.scale, t.scale * 0.86, t.scale);
      dummy.rotation.set(idx * 0.4, idx * 0.9, 0);
      dummy.updateMatrix();
      crowns.setMatrixAt(idx, dummy.matrix);
      crownTint.setScalar(0.95 + ((idx * 3) % 4) * 0.033);
      crowns.setColorAt(idx, crownTint);
    });
    crowns.instanceMatrix.needsUpdate = true;
    if (crowns.instanceColor) crowns.instanceColor.needsUpdate = true;
    group.add(crowns);
  }

  // === 4. Grouped Coastal & Cliff-Base Rock Clusters (never evenly ringed around the beach!) ===
  const rockClusterAngles = [-2.95, -2.55, -1.95, -1.35, -0.55, 0.08, 1.38, 1.85, 2.55, 3.05];
  const rockCoords: Array<{ x: number; y: number; z: number; s: number }> = [];
  let rSeed = 100;
  for (const baseAng of rockClusterAngles) {
    const clusterSize = 3 + Math.floor(hash(rSeed++) * 2);
    for (let k = 0; k < clusterSize; k++) {
      rSeed++;
      const ang = baseAng + (hash(rSeed * 3) - 0.5) * 0.16;
      const maxR = coastRadiusAtAngle(ang) * coastScale;
      // Extend rocks along underwater reef direction too!
      const rad = maxR * (0.91 + hash(rSeed * 7) * 0.16);
      const rx = Math.cos(ang) * rad;
      const rz = Math.sin(ang) * rad;
      if (bots.some((b) => Math.hypot(rx - b.position[0], rz - b.position[2]) < 2.2)) continue;
      const ry = sampleGroundY(rx, rz);
      rockCoords.push({
        x: rx,
        y: Math.max(-0.22, ry),
        z: rz,
        s: (k === 0 ? 0.36 : 0.18) + hash(rSeed * 11) * 0.22,
      });
    }
  }

  if (rockCoords.length > 0) {
    const rockMesh = new THREE.InstancedMesh(
      new THREE.DodecahedronGeometry(1, 0),
      new THREE.MeshStandardMaterial({ color: 0x73817c, roughness: 0.92, flatShading: true }),
      rockCoords.length
    );
    rockMesh.castShadow = true;
    rockMesh.receiveShadow = true;
    const rockTint = new THREE.Color();
    rockCoords.forEach((rk, idx) => {
      dummy.position.set(rk.x, rk.y + rk.s * 0.22, rk.z);
      dummy.scale.set(rk.s * 1.25, rk.s * 0.68, rk.s * 0.95);
      dummy.rotation.set(idx * 0.5, idx * 1.3, idx * 0.2);
      dummy.updateMatrix();
      rockMesh.setMatrixAt(idx, dummy.matrix);
      rockTint.setScalar(0.93 + ((idx * 5) % 5) * 0.035);
      rockMesh.setColorAt(idx, rockTint);
    });
    rockMesh.instanceMatrix.needsUpdate = true;
    if (rockMesh.instanceColor) rockMesh.instanceColor.needsUpdate = true;
    group.add(rockMesh);
  }

  return {
    group,
    treeOccluders,
    flagstoneCount: stones.length,
    treeCount: treeCoords.length,
  };
}

export function createEnvironmentRig(
  bots: BotConfig[],
  contactShadowTex?: THREE.Texture
): EnvironmentRig {
  const root = new THREE.Group();
  const maxBotRadius = bots.reduce(
    (m, b) => Math.max(m, Math.hypot(b.position[0], b.position[2])),
    0
  );
  const coastScale = maxBotRadius > 11.6 ? Math.max(1.0, (maxBotRadius + 3.4) / 11.8) : 1.0;

  // 1. Sculpted Terraced Cliff Island + Central Bluestone Courtyard + Exact Single-Source Sampler
  const {
    group: terrainGroup,
    sampleGroundY,
    totalTriangles,
    aboveWaterTriangles,
    cliffTriangles,
    landBoundPoints,
  } = buildIslandTerrainAndEscarpments(bots, coastScale);
  root.add(terrainGroup);

  // 2. GPU Shallow-to-Deep Ocean Shader + Broken Surf Foam + Seamless Sky Gradient Dome
  const oceanSky = createOceanAndSkyRig(sampleGroundY);
  root.add(oceanSky.skyDomeMesh, oceanSky.oceanMesh);

  // 3. East Harbor Jetty (9/9 planks above ground!), West Stone Quay, & Floating Wooden Skiff
  const {
    pierGroup,
    skiff,
    pierPlanks,
    westQuay,
    skiffInfo,
    pierBoundPoints,
  } = buildHarborPierQuayAndSkiff(sampleGroundY, coastScale);
  root.add(pierGroup, skiff);

  // 4. Three Trunk Dirt Roads, Stepping Flagstones, & Zero-Occlusion Clustered Pine Groves
  const {
    group: floraGroup,
    treeOccluders,
    flagstoneCount,
    treeCount,
  } = buildRoadsFlagstonesAndClusteredFlora(bots, sampleGroundY, contactShadowTex, coastScale);
  root.add(floraGroup);

  // 5. Outer Harbor Buoys — batched into 2 InstancedMeshes (10 draw calls -> 2!)
  const buoyBeacons: THREE.MeshStandardMaterial[] = [];
  const buoyCoords: Array<[number, number]> = (
    [
      [16.2, 1.4],
      [13.6, -7.8],
      [-14.4, -5.2],
      [-13.6, 6.8],
      [5.2, 14.2],
    ] as Array<[number, number]>
  ).map(([bx, bz]) => [bx * coastScale, bz * coastScale]);
  const buoyBodyMat = new THREE.MeshStandardMaterial({
    color: 0xc95f3c,
    roughness: 0.7,
    flatShading: true,
  });
  const buoyFloatInst = new THREE.InstancedMesh(
    new THREE.ConeGeometry(0.22, 0.44, 6),
    buoyBodyMat,
    buoyCoords.length
  );
  const buoyTipMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const buoyTipInst = new THREE.InstancedMesh(
    new THREE.SphereGeometry(0.075, 6, 5),
    buoyTipMat,
    buoyCoords.length
  );
  const envDummy = new THREE.Object3D();
  const buoyDayCol = new THREE.Color(0xd8c392);
  const buoyNightCol = new THREE.Color(0xffcf70);
  const buoyTmpCol = new THREE.Color();
  buoyCoords.forEach(([bx, bz], idx) => {
    envDummy.position.set(bx, 0.22, bz);
    envDummy.rotation.set(0, idx * 0.8, 0);
    envDummy.scale.setScalar(1);
    envDummy.updateMatrix();
    buoyFloatInst.setMatrixAt(idx, envDummy.matrix);

    envDummy.position.set(bx, 0.46, bz);
    envDummy.updateMatrix();
    buoyTipInst.setMatrixAt(idx, envDummy.matrix);
    buoyTipInst.setColorAt(idx, buoyDayCol);
  });
  buoyFloatInst.instanceMatrix.needsUpdate = true;
  buoyTipInst.instanceMatrix.needsUpdate = true;
  if (buoyTipInst.instanceColor) buoyTipInst.instanceColor.needsUpdate = true;
  root.add(buoyFloatInst, buoyTipInst);

  // 6. Low-contrast peripheral clouds batched into ONE InstancedMesh (12 draw calls & 4 mats -> 1!)
  const cloudsGroup = new THREE.Group();
  const cloudMat = new THREE.MeshLambertMaterial({
    color: 0xfafcf8,
    transparent: true,
    opacity: 0.72,
    flatShading: true,
  });
  const cloudMaterials: THREE.MeshLambertMaterial[] = [cloudMat];
  const rearCloudAngles = [-1.95, -1.15, -2.65, 2.55];
  const cloudInst = new THREE.InstancedMesh(
    new THREE.DodecahedronGeometry(1, 0),
    cloudMat,
    rearCloudAngles.length * 3
  );
  let cloudIdx = 0;
  for (let c = 0; c < rearCloudAngles.length; c++) {
    const ang = rearCloudAngles[c];
    const rad = 24.0 + (c % 2) * 3.2;
    const cx = Math.cos(ang) * rad;
    const cy = 10.6 + (c % 2) * 1.3;
    const cz = Math.sin(ang) * rad;
    for (let p = 0; p < 3; p++) {
      const r = 0.92 - p * 0.18;
      envDummy.position.set(cx + (p - 1) * 0.85, cy + (p % 2) * 0.2, cz + p * 0.18);
      envDummy.rotation.set(0, 0, 0);
      envDummy.scale.set(1.38 * r, 0.58 * r, 0.92 * r);
      envDummy.updateMatrix();
      cloudInst.setMatrixAt(cloudIdx++, envDummy.matrix);
    }
  }
  cloudInst.instanceMatrix.needsUpdate = true;
  cloudsGroup.add(cloudInst);
  root.add(cloudsGroup);

  // 7. Circling Harbor Seagulls — batched into ONE InstancedMesh of 6 wings (6 draw calls -> 1!)
  const seagulls: THREE.Group[] = [];
  const gullMat = new THREE.MeshStandardMaterial({
    color: 0xfafaf6,
    roughness: 0.6,
    flatShading: true,
    side: THREE.DoubleSide,
  });
  const gullWingInst = new THREE.InstancedMesh(new THREE.BoxGeometry(0.3, 0.028, 0.1), gullMat, 6);
  gullWingInst.frustumCulled = false;
  root.add(gullWingInst);
  const gullParentDummy = new THREE.Object3D();
  const gullWingDummy = new THREE.Object3D();
  const gullMat4 = new THREE.Matrix4();

  // 8. Night Firefly Particles
  const fireflyCount = 26;
  const ffPositions = new Float32Array(fireflyCount * 3);
  for (let i = 0; i < fireflyCount; i++) {
    const a = (i / fireflyCount) * Math.PI * 2;
    const r = 3.2 + (i % 7) * 1.35;
    const fx = Math.cos(a) * r;
    const fz = Math.sin(a) * r;
    ffPositions[i * 3] = fx;
    ffPositions[i * 3 + 1] = Math.max(0.8, sampleGroundY(fx, fz)) + 0.55 + (i % 4) * 0.4;
    ffPositions[i * 3 + 2] = fz;
  }
  const ffGeo = new THREE.BufferGeometry();
  ffGeo.setAttribute('position', new THREE.BufferAttribute(ffPositions, 3));
  const fireflyMaterial = new THREE.PointsMaterial({
    color: 0xf6ca75,
    size: 0.2,
    transparent: true,
    opacity: 0.0,
    depthWrite: false,
  });
  const fireflies = new THREE.Points(ffGeo, fireflyMaterial);
  root.add(fireflies);

  const worldBoundsPoints: Array<[number, number, number]> = [
    ...landBoundPoints,
    ...pierBoundPoints,
    [-2.9, 7.1, -6.7], // Observatory Spire armillary top
    [3.3, 4.7, -6.1], // Precision Workshop roof top
    [0.0, 4.9, 0.4], // Central Beacon finial top
  ];

  const terrainStats: TerrainStats = {
    totalTriangles,
    aboveWaterTriangles,
    cliffTriangles,
    pierPlanks,
    westQuay,
    skiff: skiffInfo,
    flagstoneCount,
    treeCount,
  };

  const update: EnvironmentRig['update'] = (timeSec, nightMix, themeColors) => {
    oceanSky.update({
      timeSec,
      nightMix,
      ...themeColors,
    });

    // Skiff gentle harbor bobbing (stays well above seabed!)
    skiff.position.y = skiffInfo.y + Math.sin(timeSec * 1.55) * 0.032;
    skiff.rotation.z = Math.sin(timeSec * 1.15) * 0.045;

    cloudsGroup.rotation.y = Math.sin(timeSec * 0.04) * 0.14;

    for (let idx = 0; idx < 3; idx++) {
      const phase = idx * 2.1;
      const t = timeSec * 0.36 + phase;
      const radius = 8.4 + idx * 2.0;
      gullParentDummy.position.set(
        Math.cos(t) * radius + 1.6,
        5.3 + idx * 0.6 + Math.sin(t * 2) * 0.22,
        Math.sin(t) * radius
      );
      gullParentDummy.rotation.set(0, -t, 0);
      gullParentDummy.scale.setScalar(1);
      gullParentDummy.updateMatrix();

      const flap = Math.sin(timeSec * 6.0 + phase) * 0.36;
      gullWingDummy.position.set(-0.14, 0, 0);
      gullWingDummy.rotation.set(0, 0, flap);
      gullWingDummy.scale.setScalar(1);
      gullWingDummy.updateMatrix();
      gullMat4.multiplyMatrices(gullParentDummy.matrix, gullWingDummy.matrix);
      gullWingInst.setMatrixAt(idx * 2, gullMat4);

      gullWingDummy.position.set(0.14, 0, 0);
      gullWingDummy.rotation.set(0, 0, -flap);
      gullWingDummy.updateMatrix();
      gullMat4.multiplyMatrices(gullParentDummy.matrix, gullWingDummy.matrix);
      gullWingInst.setMatrixAt(idx * 2 + 1, gullMat4);
    }
    gullWingInst.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < buoyCoords.length; i++) {
      const pulse = 0.68 + 0.32 * Math.sin(timeSec * 2.3 + i * 1.3);
      buoyTmpCol.copy(buoyDayCol).lerp(buoyNightCol, nightMix).multiplyScalar(THREE.MathUtils.lerp(0.92, 1.25 * pulse, nightMix));
      buoyTipInst.setColorAt(i, buoyTmpCol);
    }
    if (buoyTipInst.instanceColor) buoyTipInst.instanceColor.needsUpdate = true;

    const ffOpacity = nightMix * (0.56 + 0.2 * Math.sin(timeSec * 2.0));
    fireflyMaterial.opacity = ffOpacity;
    fireflies.visible = ffOpacity > 0.005;
    if (fireflies.visible) {
      fireflies.rotation.y = Math.sin(timeSec * 0.14) * 0.08;
    }
  };

  const dispose = () => {
    oceanSky.dispose();
    root.traverse((obj) => {
      if (obj === oceanSky.oceanMesh || obj === oceanSky.skyDomeMesh) return;
      const mesh = obj as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      const mat = mesh.material;
      if (Array.isArray(mat)) mat.forEach((m) => m?.dispose());
      else if (mat) mat.dispose();
    });
  };

  return {
    root,
    terrainGroup,
    oceanSky,
    cloudMaterials,
    cloudsGroup,
    seagulls,
    skiff,
    buoyBeacons,
    fireflies,
    fireflyMaterial,
    sampleGroundY,
    treeOccluders,
    worldBoundsPoints,
    terrainStats,
    update,
    dispose,
  };
}
