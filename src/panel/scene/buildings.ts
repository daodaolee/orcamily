import * as THREE from 'three';
import type {
  BotArchetype,
  BotConfig,
  BuildingArchetype,
  ProvenanceNode,
  ResidentState,
} from '../../protocol.ts';
import {
  BUILDING_GLB_NODE_BY_ARCHETYPE,
  hydrateSculptedBuildingGlb,
  type IslandGlbAssets,
  type SharedMaterialLibrary,
} from './assets.ts';

const ARCHETYPE_FALLBACK_BUILDING: Record<BotArchetype, BuildingArchetype> = {
  engineering: 'precision-workshop',
  content: 'letter-pavilion',
  media: 'soundstage',
  ops: 'twin-lighthouse',
  general: 'beacon-plaza',
};

const SCULPTED_BUILDING_META: Record<
  Exclude<BuildingArchetype, 'soundstage'>,
  { roofHeight: number; chimneyTop: [number, number, number]; lanternPos: [number, number, number] }
> = {
  'beacon-plaza': { roofHeight: 3.53, chimneyTop: [0, 3.48, 0], lanternPos: [0, 2.25, 0] },
  printshop: { roofHeight: 2.31, chimneyTop: [-0.58, 2.16, -0.36], lanternPos: [0.1, 0.96, 0.92] },
  'precision-workshop': { roofHeight: 2.51, chimneyTop: [-0.68, 2.48, -0.66], lanternPos: [0.0, 0.98, 0.94] },
  'observatory-spire': { roofHeight: 4.13, chimneyTop: [0, 4.05, 0], lanternPos: [0, 2.86, 0] },
  'letter-pavilion': { roofHeight: 2.69, chimneyTop: [0, 2.62, 0], lanternPos: [0, 1.05, 0.72] },
  'granary-library': { roofHeight: 2.47, chimneyTop: [-0.58, 2.44, -0.5], lanternPos: [0, 0.88, 0.96] },
  'twin-lighthouse': { roofHeight: 3.25, chimneyTop: [-0.56, 3.18, -0.1], lanternPos: [0, 1.24, 0.88] },
  'glass-pavilion': { roofHeight: 1.89, chimneyTop: [-0.54, 1.85, -0.06], lanternPos: [0.08, 0.92, 0.86] },
  'warm-paw-cabin': { roofHeight: 2.21, chimneyTop: [-0.84, 2.18, -0.22], lanternPos: [0.08, 0.92, 0.92] },
};

function resolveEffectiveBuilding(bot: BotConfig): BuildingArchetype {
  if (
    bot.building === 'soundstage' ||
    (bot.building && bot.building in SCULPTED_BUILDING_META)
  ) {
    return bot.building;
  }
  if (bot.isBareStarter) {
    return 'warm-paw-cabin';
  }
  return ARCHETYPE_FALLBACK_BUILDING[bot.archetype ?? 'general'] ?? 'beacon-plaza';
}

// Shared immutable primitive geometries reused across all 10 courtyards (slashes GPU geometry count!)
const SHARED_UNIT_GROUND_PLANE = new THREE.PlaneGeometry(1, 1);
SHARED_UNIT_GROUND_PLANE.rotateX(-Math.PI / 2);
const SHARED_HIT_CYLINDER = new THREE.CylinderGeometry(1.68, 1.78, 1.0, 8);
const SHARED_PENNANT_POLE_GEO = new THREE.CylinderGeometry(0.024, 0.024, 0.62, 5);
const SHARED_PENNANT_FLAG_GEO = new THREE.ConeGeometry(0.17, 0.44, 3);
SHARED_PENNANT_FLAG_GEO.rotateZ(-Math.PI / 2);
const SHARED_SMOKE_PUFF_GEO = new THREE.DodecahedronGeometry(0.15, 0);
const SHARED_STELE_UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);
const SHARED_BUILDING_GEOS = new Set<THREE.BufferGeometry>([
  SHARED_UNIT_GROUND_PLANE,
  SHARED_HIT_CYLINDER,
  SHARED_PENNANT_POLE_GEO,
  SHARED_PENNANT_FLAG_GEO,
  SHARED_SMOKE_PUFF_GEO,
  SHARED_STELE_UNIT_BOX,
]);

export interface CourtyardBuildingRig {
  botId: string;
  buildingArchetype: BuildingArchetype;
  group: THREE.Group;
  hitMesh: THREE.Mesh;
  usedGlb: boolean;
  emissiveWindows: THREE.MeshStandardMaterial[];
  dimmableMaterials: THREE.MeshStandardMaterial[];
  lensHalo: THREE.Mesh;
  lensHaloMat: THREE.MeshBasicMaterial;
  lensPennant: THREE.Group;
  lensPennantMat: THREE.MeshStandardMaterial;
  attentionRing: THREE.Mesh;
  attentionRingMat: THREE.MeshBasicMaterial;
  hoverRing: THREE.Mesh;
  hoverRingMat: THREE.MeshBasicMaterial;
  smokePuffs: THREE.Mesh[];
  roofHeight: number;
  ringSamplePointsWorld: Array<[number, number, number]>;
  syncMilestones?: (nodes: ProvenanceNode[]) => void;
  update: (
    timeSec: number,
    dt: number,
    state: ResidentState,
    nightMix: number,
    dimmed: boolean,
    hoveredOrSelected: boolean
  ) => void;
  dispose: () => void;
}

/**
 * Builds a ground-conforming annular ribbon geometry in the building's local frame (rotated by `facingAngle`),
 * sampling `sampleGroundY(worldX, worldZ)` at every angle so 0% of the ring ever sinks into sloped ground!
 */
function buildTerrainHuggingRingGeometry(
  bx: number,
  bz: number,
  groundY: number,
  facingAngle: number,
  innerR: number,
  outerR: number,
  segments: number,
  liftY: number,
  sampleGroundY: (x: number, z: number) => number
): { geometry: THREE.BufferGeometry; worldMidPoints: Array<[number, number, number]> } {
  const positions: number[] = [];
  const indices: number[] = [];
  const worldMidPoints: Array<[number, number, number]> = [];

  const cosF = Math.cos(facingAngle);
  const sinF = Math.sin(facingAngle);
  const toWorld = (lx: number, lz: number): [number, number] => [
    bx + lx * cosF + lz * sinF,
    bz - lx * sinF + lz * cosF,
  ];

  for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    const ca = Math.cos(a);
    const sa = Math.sin(a);

    const lxIn = ca * innerR;
    const lzIn = sa * innerR;
    const [wxIn, wzIn] = toWorld(lxIn, lzIn);

    const lxOut = ca * outerR;
    const lzOut = sa * outerR;
    const [wxOut, wzOut] = toWorld(lxOut, lzOut);

    const rMid = (innerR + outerR) * 0.5;
    const [wxM, wzM] = toWorld(ca * rMid, sa * rMid);
    const midSurfY = sampleGroundY(wxM, wzM);

    const lyIn = Math.max(sampleGroundY(wxIn, wzIn), midSurfY) - groundY + liftY;
    const lyOut = Math.max(sampleGroundY(wxOut, wzOut), midSurfY) - groundY + liftY;

    positions.push(lxIn, lyIn, lzIn, lxOut, lyOut, lzOut);

    if (i < segments) {
      const wyM = (lyIn + lyOut) * 0.5 + groundY;
      worldMidPoints.push([wxM, wyM, wzM]);
    }
  }

  for (let i = 0; i < segments; i++) {
    const a = i * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    indices.push(a, c, b, b, c, d);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return { geometry, worldMidPoints };
}

export function createCourtyardBuilding(
  bot: BotConfig,
  groundY: number,
  materials: SharedMaterialLibrary,
  sampleGroundY: (x: number, z: number) => number,
  glbAssets?: IslandGlbAssets | null
): CourtyardBuildingRig {
  const group = new THREE.Group();
  group.position.set(bot.position[0], groundY, bot.position[2]);
  // CRITICAL ORIENTATION UNIFICATION: Building entrance, steps, Westie gate, and branch path align 1:1!
  group.rotation.y = bot.facingAngle;
  group.userData = { pickKind: 'bot', botId: bot.id };

  const emissiveWindows: THREE.MeshStandardMaterial[] = [];
  const dimmableMaterials: THREE.MeshStandardMaterial[] = [];
  const exclusiveMaterials: THREE.Material[] = [];
  const cleanupCallbacks: Array<() => void> = [];
  // Local integrated phase callbacks: (integratedPhase, timeSec) => void (eliminates state-change phase jumps!)
  const kineticCallbacks: Array<(phase: number, rawTimeSec: number) => void> = [];

  const trackMat = <T extends THREE.MeshStandardMaterial>(mat: T): T => {
    dimmableMaterials.push(mat);
    exclusiveMaterials.push(mat);
    return mat;
  };

  const makeCustomMat = (
    color: number,
    roughness = 0.78,
    metalness = 0.05,
    extra: Partial<THREE.MeshStandardMaterialParameters> = {}
  ): THREE.MeshStandardMaterial => {
    const m = new THREE.MeshStandardMaterial({
      color,
      roughness,
      metalness,
      flatShading: true,
      ...extra,
    });
    m.userData.baseColor = new THREE.Color(color);
    return trackMat(m);
  };

  const makeWindowMat = (tint = 0xf6dea8, emissiveHex = 0xf4b658) => {
    const m = new THREE.MeshStandardMaterial({
      color: tint,
      emissive: emissiveHex,
      emissiveIntensity: 0.1,
      roughness: 0.3,
      flatShading: true,
    });
    m.userData.baseColor = new THREE.Color(tint);
    emissiveWindows.push(m);
    exclusiveMaterials.push(m);
    return m;
  };

  // Helper: Recessed entrance portal + 2 entrance steps facing +Z toward the resident Westie!
  const addRecessedEntranceAndSteps = (opts: {
    doorX?: number;
    wallFrontZ: number;
    doorWidth?: number;
    doorHeight?: number;
    stepWidth?: number;
    frameMat: THREE.MeshStandardMaterial;
    doorMat: THREE.MeshStandardMaterial;
    stepMat: THREE.MeshStandardMaterial;
  }) => {
    const dx = opts.doorX ?? 0;
    const wz = opts.wallFrontZ;
    const dw = opts.doorWidth ?? 0.44;
    const dh = opts.doorHeight ?? 0.74;
    const sw = opts.stepWidth ?? 0.74;

    // Jamb posts & lintel projecting +0.05 forward while door panel recesses -0.09 inward!
    const jambL = new THREE.Mesh(new THREE.BoxGeometry(0.075, dh + 0.06, 0.14), opts.frameMat);
    jambL.position.set(dx - dw * 0.5 - 0.03, 0.12 + dh * 0.5, wz + 0.01);
    jambL.castShadow = true;
    const jambR = jambL.clone();
    jambR.position.x = dx + dw * 0.5 + 0.03;

    const lintel = new THREE.Mesh(new THREE.BoxGeometry(dw + 0.22, 0.08, 0.17), opts.frameMat);
    lintel.position.set(dx, 0.12 + dh + 0.04, wz + 0.025);
    lintel.castShadow = true;

    const doorLeaf = new THREE.Mesh(new THREE.BoxGeometry(dw, dh, 0.05), opts.doorMat);
    doorLeaf.position.set(dx, 0.12 + dh * 0.5, wz - 0.065);

    // 2 Tactile Entrance Steps bridging terrace plinth down to road level
    const step1 = new THREE.Mesh(new THREE.BoxGeometry(sw, 0.085, 0.24), opts.stepMat);
    step1.position.set(dx, 0.085, wz + 0.22);
    step1.castShadow = true;
    step1.receiveShadow = true;

    const step2 = new THREE.Mesh(new THREE.BoxGeometry(sw + 0.08, 0.085, 0.24), opts.stepMat);
    step2.position.set(dx, 0.02, wz + 0.42);
    step2.castShadow = true;
    step2.receiveShadow = true;

    group.add(jambL, jambR, lintel, doorLeaf, step1, step2);
  };

  // Helper: Recessed framed window (0.08 window casing depth, never a flat yellow sticker!)
  const addFramedWindow = (
    pos: [number, number, number],
    size: [number, number],
    rotY: number,
    frameMat: THREE.MeshStandardMaterial,
    glassMat: THREE.MeshStandardMaterial
  ) => {
    const wGroup = new THREE.Group();
    wGroup.position.set(...pos);
    wGroup.rotation.y = rotY;
    const [ww, wh] = size;

    const sill = new THREE.Mesh(new THREE.BoxGeometry(ww + 0.12, 0.055, 0.11), frameMat);
    sill.position.set(0, -wh * 0.5 - 0.02, 0.03);
    const head = new THREE.Mesh(new THREE.BoxGeometry(ww + 0.12, 0.055, 0.11), frameMat);
    head.position.set(0, wh * 0.5 + 0.02, 0.03);
    const mullion = new THREE.Mesh(new THREE.BoxGeometry(0.04, wh, 0.07), frameMat);
    mullion.position.set(0, 0, 0.02);

    const pane = new THREE.Mesh(new THREE.BoxGeometry(ww, wh, 0.04), glassMat);
    pane.position.set(0, 0, -0.015);
    wGroup.add(sill, head, mullion, pane);
    group.add(wGroup);
  };

  const effectiveBuilding = resolveEffectiveBuilding(bot);
  const isCentralPlaza =
    bot.district === 'central' ||
    (effectiveBuilding === 'beacon-plaza' && Math.hypot(bot.position[0], bot.position[2] - 0.4) < 2.2);
  const plinthRadius = effectiveBuilding === 'beacon-plaza' ? 2.25 : 1.48;
  let usedGlb = false;
  let usedSculptedBuildingGlb = false;
  let roofHeight = 2.2;
  const chimneyTop = new THREE.Vector3(0.45, 2.05, -0.25);
  let lanternPos: [number, number, number] = [0, isCentralPlaza ? 1.92 : 0.96, isCentralPlaza ? 0 : 0.88];
  let syncMilestones: ((nodes: ProvenanceNode[]) => void) | undefined;

  const sculptedTemplate =
    effectiveBuilding !== 'soundstage' && glbAssets?.loaded
      ? glbAssets.buildingsByArchetype?.get(effectiveBuilding) ??
        glbAssets.buildings.get(BUILDING_GLB_NODE_BY_ARCHETYPE[effectiveBuilding]) ??
        null
      : null;

  // All 10 Blender GLB buildings (`studio-av.glb` + 9 sculpted meshes) ship with their own
  // custom chamfered stone/timber plinth skirts seated cleanly into sloped terrain (`y = -0.22..-0.24`).
  const useStudioGlb =
    effectiveBuilding === 'soundstage' && Boolean(glbAssets?.loaded && glbAssets.studioAv);
  const useAnyGlb = useStudioGlb || Boolean(sculptedTemplate);

  if (!useAnyGlb) {
    const stoneMat = trackMat(materials.makeBluestone(isCentralPlaza ? 0xbec6be : 0xb2bab2));
    const curbMat = trackMat(materials.makeBluestone(0x959f99));
    const sides = isCentralPlaza ? 12 : effectiveBuilding === 'letter-pavilion' ? 6 : 8;
    const plinth = new THREE.Mesh(
      new THREE.CylinderGeometry(plinthRadius, plinthRadius * 1.07, 0.54, sides),
      stoneMat
    );
    plinth.position.y = -0.15; // top sits cleanly at +0.12
    plinth.receiveShadow = true;
    plinth.castShadow = true;
    group.add(plinth);

    // Subtle dressed stone coping rim
    const rim = new THREE.Mesh(
      new THREE.CylinderGeometry(plinthRadius + 0.03, plinthRadius + 0.03, 0.05, sides),
      curbMat
    );
    rim.position.y = 0.105;
    rim.receiveShadow = true;
    group.add(rim);
  }

  // Incremental Data-Driven MilestoneRig for the central Beacon Plaza (works identically with GLB & fallback!)
  const createMilestoneRig = (stoneTrimMat: THREE.MeshStandardMaterial) => {
    const steleGroup = new THREE.Group();
    steleGroup.name = 'milestone_steles';
    group.add(steleGroup);
    const steleMat = trackMat(materials.makeBluestone(0x768882));
    const steleCapMat = trackMat(materials.makeWarmBrass(0xcfa660));
    let lastMilestoneKey = '';

    return (nodes: ProvenanceNode[]) => {
      const visibleNodes = nodes.slice(0, 7); // Max 7 distinct steles; 0 nodes => 0 steles!
      const nextKey = visibleNodes.map((n) => n.id).join('|');
      if (nextKey === lastMilestoneKey) return;
      lastMilestoneKey = nextKey;

      while (steleGroup.children.length > 0) {
        const ch = steleGroup.children[0];
        steleGroup.remove(ch);
      }

      if (visibleNodes.length === 0) return;

      // Group steles cleanly around the back & flanks of the plaza (leaving +Z front steps wide open!)
      const arcSpan = Math.PI * 1.38;
      const startAng = Math.PI - arcSpan * 0.5;
      visibleNodes.forEach((node, idx) => {
        const u = visibleNodes.length === 1 ? 0.5 : idx / (visibleNodes.length - 1);
        const ang = startAng + u * arcSpan;
        const h = 0.42 + ((node.id.charCodeAt(0) + idx) % 3) * 0.11;
        const stUnit = new THREE.Group();
        stUnit.position.set(Math.sin(ang) * 1.86, 0.12, Math.cos(ang) * 1.86);
        stUnit.rotation.y = ang;

        const plinthBase = new THREE.Mesh(SHARED_STELE_UNIT_BOX, stoneTrimMat);
        plinthBase.scale.set(0.26, 0.07, 0.16);
        plinthBase.position.y = 0.035;
        const tablet = new THREE.Mesh(SHARED_STELE_UNIT_BOX, steleMat);
        tablet.scale.set(0.2, h, 0.095);
        tablet.position.y = 0.07 + h * 0.5;
        tablet.castShadow = true;
        const brassInlay = new THREE.Mesh(SHARED_STELE_UNIT_BOX, steleCapMat);
        brassInlay.scale.set(0.12, 0.045, 0.105);
        brassInlay.position.y = 0.07 + h * 0.72;

        stUnit.add(plinthBase, tablet, brassInlay);
        steleGroup.add(stUnit);
      });
    };
  };

  if (sculptedTemplate) {
    // === SCULPTED COURTYARD GLB (`buildings-north.glb` / `buildings-mid.glb` / `buildings-south.glb`) ===
    usedGlb = true;
    usedSculptedBuildingGlb = true;
    const bldgClone = sculptedTemplate.clone(true);
    const { shellMat, windowMat, unregisterWindow } = hydrateSculptedBuildingGlb(
      bldgClone,
      materials
    );
    trackMat(shellMat);
    emissiveWindows.push(windowMat);
    exclusiveMaterials.push(windowMat);
    cleanupCallbacks.push(unregisterWindow);
    group.add(bldgClone);

    const meta =
      effectiveBuilding !== 'soundstage' ? SCULPTED_BUILDING_META[effectiveBuilding] : undefined;
    if (meta) {
      roofHeight = meta.roofHeight;
      chimneyTop.set(...meta.chimneyTop);
      lanternPos = meta.lanternPos;
    }

    if (isCentralPlaza) {
      const stoneTrim = trackMat(materials.makeBluestone(0x98a49e));
      syncMilestones = createMilestoneRig(stoneTrim);
    }
  } else switch (effectiveBuilding) {
    case 'soundstage': {
      // === HERO COURTYARD (`soundstage`): Blender 5.3.1 `studio-av.glb` ===
      if (useStudioGlb && glbAssets?.studioAv) {
        usedGlb = true;
        const studioClone = glbAssets.studioAv.clone(true);

        const shellMat = makeCustomMat(0xffffff, 0.8, 0.04, { vertexColors: true });
        const reelMat = makeCustomMat(0xffffff, 0.34, 0.58, {
          vertexColors: true,
          envMapIntensity: 1.15,
        });
        const winMat = makeWindowMat(0xffffff, 0xf5b354);
        winMat.vertexColors = true;

        studioClone.traverse((obj) => {
          const mesh = obj as THREE.Mesh;
          if (!mesh.isMesh) return;
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          if (mesh.name.includes('studio_windows') || mesh.name.includes('studio_lamp_lens')) {
            mesh.material = winMat;
          } else if (mesh.name.includes('reel_')) {
            mesh.material = reelMat;
          } else {
            mesh.material = shellMat;
          }
        });

        const reelCradle = studioClone.getObjectByName('reel_cradle');
        const reelA = studioClone.getObjectByName('reel_A');
        const reelB = studioClone.getObjectByName('reel_B');

        // Parent node holds fixed yaw toward harbor viewer; children spin ONLY around own local Z axle!
        if (reelCradle) {
          reelCradle.rotation.set(0, 0.18, 0);
        }
        kineticCallbacks.push((phase) => {
          if (reelA) reelA.rotation.z = phase * 1.35;
          if (reelB) reelB.rotation.z = -phase * 1.68;
        });

        group.add(studioClone);
        roofHeight = 2.46;
        chimneyTop.set(-0.72, 2.08, -0.44);
        break;
      }

      // Procedural fallback if GLB failed to load
      const stageMat = makeCustomMat(0x37444e, 0.8);
      const timberMat = trackMat(materials.makeCharredWood(0x523a28));
      const roofMat = makeCustomMat(0xd6552e, 0.62);
      const brassMat = trackMat(materials.makeWarmBrass());
      const winMat = makeWindowMat();

      const body = new THREE.Mesh(new THREE.BoxGeometry(1.68, 1.22, 1.38), stageMat);
      body.position.y = 0.72;
      body.castShadow = true;
      group.add(body);

      addRecessedEntranceAndSteps({
        wallFrontZ: 0.69,
        frameMat: timberMat,
        doorMat: makeCustomMat(0x222a30, 0.85),
        stepMat: trackMat(materials.makeCharredWood(0x9a714b)),
      });
      addFramedWindow([0.52, 0.72, 0.69], [0.36, 0.36], 0, timberMat, winMat);

      for (const s of [-0.42, 0.42]) {
        const bay = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.08, 1.82), roofMat);
        bay.position.set(s, 1.48, 0);
        bay.rotation.z = 0.28;
        bay.castShadow = true;
        group.add(bay);
      }

      const cradle = new THREE.Group();
      cradle.position.set(0, 1.88, 0.12);
      const rA = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.05, 6, 12), brassMat);
      rA.position.x = -0.32;
      const rB = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.045, 6, 12), brassMat);
      rB.position.x = 0.28;
      cradle.add(rA, rB);
      group.add(cradle);
      kineticCallbacks.push((phase) => {
        rA.rotation.z = phase * 1.35;
        rB.rotation.z = -phase * 1.65;
      });
      roofHeight = 2.35;
      break;
    }

    case 'beacon-plaza': {
      // Beacon Plaza: octagonal bluestone lookout tower + cantilevered brass gallery + celadon spire + MilestoneRig
      const wallMat = makeCustomMat(0xf0ede4, 0.78);
      const stoneTrim = trackMat(materials.makeBluestone(0x98a49e));
      const roofMat = trackMat(materials.makeCeladonTile(0x2b6654));
      const brassMat = trackMat(materials.makeWarmBrass(0xd9b166));
      const timberMat = trackMat(materials.makeCharredWood(0x4a3525));
      const winMat = makeWindowMat(0xf8e2ae);

      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.84, 1.0, 1.38, 8), wallMat);
      base.position.y = 0.8;
      base.castShadow = true;
      base.receiveShadow = true;
      group.add(base);

      addRecessedEntranceAndSteps({
        wallFrontZ: 0.92,
        doorWidth: 0.48,
        doorHeight: 0.8,
        stepWidth: 0.92,
        frameMat: stoneTrim,
        doorMat: timberMat,
        stepMat: stoneTrim,
      });

      // Cantilevered brass observation gallery + 8 balustrade posts
      const galleryDeck = new THREE.Mesh(new THREE.CylinderGeometry(1.06, 0.96, 0.11, 8), timberMat);
      galleryDeck.position.y = 1.52;
      galleryDeck.castShadow = true;
      const galleryRail = new THREE.Mesh(
        new THREE.TorusGeometry(1.02, 0.032, 6, 8),
        brassMat
      );
      galleryRail.rotation.x = Math.PI / 2;
      galleryRail.position.y = 1.72;
      group.add(galleryDeck, galleryRail);

      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.22, 5), brassMat);
        post.position.set(Math.cos(a) * 1.0, 1.62, Math.sin(a) * 1.0);
        group.add(post);
      }

      // Mullioned lantern room
      const lantern = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.62, 0.68, 8), winMat);
      lantern.position.y = 1.92;
      group.add(lantern);
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
        const bar = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.68, 0.045), brassMat);
        bar.position.set(Math.cos(a) * 0.62, 1.92, Math.sin(a) * 0.62);
        group.add(bar);
      }

      // Projecting celadon-tile octagonal spire roof with thick eave collar (overhang 0.24, thickness 0.08)
      const eaveBrim = new THREE.Mesh(new THREE.CylinderGeometry(1.04, 1.08, 0.085, 8), roofMat);
      eaveBrim.position.y = 2.3;
      eaveBrim.castShadow = true;
      const spire = new THREE.Mesh(new THREE.ConeGeometry(1.02, 0.88, 8), roofMat);
      spire.position.y = 2.76;
      spire.castShadow = true;
      const finial = new THREE.Mesh(new THREE.OctahedronGeometry(0.18, 0), brassMat);
      finial.position.y = 3.32;
      group.add(eaveBrim, spire, finial);

      syncMilestones = createMilestoneRig(stoneTrim);

      kineticCallbacks.push((phase) => {
        finial.rotation.y = phase * 0.9;
      });
      roofHeight = 3.42;
      chimneyTop.set(0, 3.35, 0);
      break;
    }

    case 'warm-paw-cabin': {
      // Warm Timber Cabin: asymmetric gable pine roof + porch posts + wood steps + fenced rail + silver windchime
      const pineWall = makeCustomMat(0xdcb88b, 0.84);
      const timberDark = trackMat(materials.makeCharredWood(0x5a3e2b));
      const roofMat = makeCustomMat(0xa95436, 0.68);
      const fenceMat = makeCustomMat(0xe8dec8, 0.86);
      const silverMat = makeCustomMat(0xe5edf3, 0.24, 0.76, { envMapIntensity: 1.25 });
      const winMat = makeWindowMat();

      const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.52, 1.1, 1.32), pineWall);
      cabin.position.y = 0.67;
      cabin.castShadow = true;
      cabin.receiveShadow = true;
      group.add(cabin);

      // Corner timber beams
      for (const sx of [-0.75, 0.75]) {
        for (const sz of [-0.65, 0.65]) {
          const post = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.12, 0.08), timberDark);
          post.position.set(sx, 0.67, sz);
          group.add(post);
        }
      }

      addRecessedEntranceAndSteps({
        doorX: 0.22,
        wallFrontZ: 0.66,
        frameMat: timberDark,
        doorMat: timberDark,
        stepMat: timberDark,
      });
      addFramedWindow([-0.36, 0.72, 0.66], [0.38, 0.34], 0, timberDark, winMat);

      // Asymmetric overhanging gable roof slabs (overhang 0.24, thickness 0.08!) + ridge beam
      const roofLeft = new THREE.Mesh(new THREE.BoxGeometry(1.16, 0.085, 1.76), roofMat);
      roofLeft.position.set(-0.44, 1.48, 0.02);
      roofLeft.rotation.z = 0.46;
      roofLeft.castShadow = true;

      const roofRight = new THREE.Mesh(new THREE.BoxGeometry(1.28, 0.085, 1.76), roofMat);
      roofRight.position.set(0.46, 1.44, 0.02);
      roofRight.rotation.z = -0.42;
      roofRight.castShadow = true;

      const ridge = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.11, 1.82), timberDark);
      ridge.position.set(-0.01, 1.73, 0.02);
      group.add(roofLeft, roofRight, ridge);

      // Projecting front porch canopy + 2 timber posts over doorway
      const porchRoof = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.065, 0.44), roofMat);
      porchRoof.position.set(0.22, 1.08, 0.86);
      porchRoof.rotation.x = 0.18;
      porchRoof.castShadow = true;
      group.add(porchRoof);
      for (const px of [-0.14, 0.58]) {
        const pPost = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.94, 0.065), timberDark);
        pPost.position.set(px, 0.58, 1.02);
        pPost.castShadow = true;
        group.add(pPost);
      }

      // Connected low wooden rail fence flanking the front garden
      for (const side of [-1, 1]) {
        const rail = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.055, 0.05), fenceMat);
        rail.position.set(side * 0.78, 0.34, 0.98);
        group.add(rail);
        for (const off of [-0.22, 0.02, 0.24]) {
          const picket = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.34, 0.065), fenceMat);
          picket.position.set(side * 0.78 + off, 0.28, 0.98);
          picket.castShadow = true;
          group.add(picket);
        }
      }

      // Signature Silver Pull-Tab Wind Chime hanging clearly under front porch eave
      const chimePivot = new THREE.Group();
      chimePivot.position.set(0.62, 1.04, 1.02);
      const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.16, 4), timberDark);
      cord.position.y = -0.08;
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.14, 0.036, 6, 14), silverMat);
      ring.position.y = -0.22;
      chimePivot.add(cord, ring);
      group.add(chimePivot);

      kineticCallbacks.push((phase, rawT) => {
        chimePivot.rotation.z = Math.sin(phase * 2.1) * 0.18;
        chimePivot.rotation.y = Math.cos(rawT * 1.3) * 0.26;
      });
      roofHeight = 2.15;
      chimneyTop.set(-0.44, 1.88, -0.32);
      break;
    }

    case 'glass-pavilion': {
      // Monochrome Gallery Pavilion: split-level geometric volumes + charred eaves + fluted glass + warm inner core
      const stoneBase = trackMat(materials.makeBluestone(0xe5e2d8));
      const charredFrame = trackMat(materials.makeCharredWood(0x232629));
      const flutedGlass = trackMat(materials.makeFlutedGlass(0xb5ddd7));
      const coreGlow = makeWindowMat(0xf8ebd0);

      const podium = new THREE.Mesh(new THREE.BoxGeometry(1.88, 0.18, 1.54), stoneBase);
      podium.position.y = 0.2;
      podium.castShadow = true;
      podium.receiveShadow = true;
      group.add(podium);

      // Secondary solid stone-and-charred-wood architectural wing (-X) creating staggered composition
      const solidWing = new THREE.Mesh(new THREE.BoxGeometry(0.68, 1.32, 1.18), charredFrame);
      solidWing.position.set(-0.56, 0.88, -0.08);
      solidWing.castShadow = true;
      group.add(solidWing);

      // Warm glowing inner gallery core visible behind vertical-ribbed Changhong fluted glass
      const innerCore = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.94, 0.82), coreGlow);
      innerCore.position.set(0.18, 0.78, 0.04);
      group.add(innerCore);

      const glassVolume = new THREE.Mesh(new THREE.BoxGeometry(1.22, 1.08, 1.14), flutedGlass);
      glassVolume.position.set(0.18, 0.83, 0.06);
      glassVolume.castShadow = true;
      group.add(glassVolume);

      // Crisp vertical charred-wood architectural mullions across the fluted glass facade
      for (const mx of [-0.22, 0.18, 0.58]) {
        const mullion = new THREE.Mesh(new THREE.BoxGeometry(0.055, 1.1, 0.065), charredFrame);
        mullion.position.set(mx, 0.83, 0.64);
        group.add(mullion);
      }

      addRecessedEntranceAndSteps({
        doorX: -0.52,
        wallFrontZ: 0.52,
        doorWidth: 0.38,
        doorHeight: 0.76,
        stepWidth: 0.68,
        frameMat: stoneBase,
        doorMat: charredFrame,
        stepMat: stoneBase,
      });

      // Cantilevered thin architectural roof slab (overhang 0.24, thickness 0.085) + upper clerestory cap
      const mainSlab = new THREE.Mesh(new THREE.BoxGeometry(2.08, 0.085, 1.66), charredFrame);
      mainSlab.position.set(0.06, 1.42, 0.06);
      mainSlab.castShadow = true;
      const upperCap = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.075, 1.38), stoneBase);
      upperCap.position.set(-0.54, 1.56, -0.06);
      upperCap.castShadow = true;
      group.add(mainSlab, upperCap);

      // Monolith brand stele at entrance forecourt
      const monolith = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.76, 0.09), charredFrame);
      monolith.position.set(0.86, 0.54, 0.78);
      monolith.castShadow = true;
      group.add(monolith);

      roofHeight = 1.82;
      chimneyTop.set(-0.54, 1.66, -0.06);
      break;
    }

    case 'printshop': {
      // Editorial Printshop: celadon double-pitched roof + exposed movable-type gallery + workbench + ridge windmill
      const wallMat = makeCustomMat(0xeee8db, 0.84);
      const celadonRoof = trackMat(materials.makeCeladonTile(0x235a48));
      const woodTrim = trackMat(materials.makeCharredWood(0x6e4b31));
      const wechatGreen = makeCustomMat(0x28ac63, 0.46);
      const winMat = makeWindowMat();

      const hall = new THREE.Mesh(new THREE.BoxGeometry(1.56, 1.12, 1.28), wallMat);
      hall.position.y = 0.68;
      hall.castShadow = true;
      hall.receiveShadow = true;
      group.add(hall);

      addRecessedEntranceAndSteps({
        doorX: -0.26,
        wallFrontZ: 0.64,
        frameMat: woodTrim,
        doorMat: woodTrim,
        stepMat: woodTrim,
      });
      addFramedWindow([0.36, 0.72, 0.64], [0.44, 0.34], 0, woodTrim, winMat);

      // Cantilevered workbench shelf under front window
      const counter = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.06, 0.22), woodTrim);
      counter.position.set(0.36, 0.48, 0.74);
      counter.castShadow = true;
      group.add(counter);

      // Overhanging celadon-tile gable roof slabs (overhang 0.22, thickness 0.08!)
      for (const side of [-1, 1]) {
        const slope = new THREE.Mesh(new THREE.BoxGeometry(1.16, 0.082, 1.72), celadonRoof);
        slope.position.set(side * 0.44, 1.46, 0);
        slope.rotation.z = -side * 0.42;
        slope.castShadow = true;
        group.add(slope);
      }
      const ridgeBeam = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.1, 1.78), woodTrim);
      ridgeBeam.position.set(0, 1.7, 0);
      group.add(ridgeBeam);

      // Open movable-type side gallery with 3 distinct horizontal type-tray shelves!
      const galleryRoof = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.06, 1.14), celadonRoof);
      galleryRoof.position.set(-0.96, 1.06, 0);
      galleryRoof.rotation.z = 0.22;
      galleryRoof.castShadow = true;
      group.add(galleryRoof);
      for (let row = 0; row < 3; row++) {
        const shelf = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.05, 0.96), woodTrim);
        shelf.position.set(-0.86, 0.38 + row * 0.24, 0);
        shelf.castShadow = true;
        group.add(shelf);
      }

      // Small WeChat green sphere emblem over door lintel
      const greenOrb = new THREE.Mesh(new THREE.IcosahedronGeometry(0.16, 1), wechatGreen);
      greenOrb.position.set(-0.26, 1.12, 0.74);
      greenOrb.castShadow = true;
      group.add(greenOrb);

      // Ridge pinwheel rotating around clean single local Z axle
      const wheel = new THREE.Group();
      wheel.position.set(0.52, 1.88, 0.56);
      for (let b = 0; b < 4; b++) {
        const blade = new THREE.Mesh(
          new THREE.BoxGeometry(0.38, 0.09, 0.035),
          b % 2 === 0 ? wechatGreen : woodTrim
        );
        blade.rotation.z = (b * Math.PI) / 2;
        wheel.add(blade);
      }
      group.add(wheel);

      kineticCallbacks.push((phase) => {
        wheel.rotation.z = -phase * 1.8;
      });
      roofHeight = 2.18;
      chimneyTop.set(-0.5, 1.9, -0.32);
      break;
    }

    case 'letter-pavilion': {
      // Scholarly Letter Pavilion: hexagonal upturned eaves + beam columns + open scroll desk + warm paper lantern
      const pillarMat = trackMat(materials.makeCharredWood(0x7c3e2d));
      const eaveMat = trackMat(materials.makeCeladonTile(0x334b46));
      const stoneMat = trackMat(materials.makeBluestone(0xd0cec4));
      const paperMat = makeCustomMat(0xf7f4ea, 0.85);
      const lanternMat = makeWindowMat(0xfae09a);

      // 2 front stone steps facing +Z
      const st1 = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.08, 0.24), stoneMat);
      st1.position.set(0, 0.08, 1.24);
      const st2 = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.08, 0.24), stoneMat);
      st2.position.set(0, 0.02, 1.44);
      group.add(st1, st2);

      // 6 columns with carved stone column bases + perimeter tie-beams
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
        const cx = Math.cos(a) * 0.88;
        const cz = Math.sin(a) * 0.88;
        const base = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 0.1, 6), stoneMat);
        base.position.set(cx, 0.17, cz);
        const col = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.078, 1.18, 6), pillarMat);
        col.position.set(cx, 0.78, cz);
        col.castShadow = true;
        group.add(base, col);

        const nextA = ((i + 1) / 6) * Math.PI * 2 + Math.PI / 6;
        const nx = Math.cos(nextA) * 0.88;
        const nz = Math.sin(nextA) * 0.88;
        const beam = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.085, 0.075), pillarMat);
        beam.position.set((cx + nx) * 0.5, 1.32, (cz + nz) * 0.5);
        beam.rotation.y = -a - Math.PI / 3;
        group.add(beam);
      }

      // Stone writing table + unrolled white paper scroll & brass paperweight!
      const table = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.34, 0.44, 6), stoneMat);
      table.position.y = 0.34;
      table.castShadow = true;
      const scrollPaper = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.022, 0.28), paperMat);
      scrollPaper.position.set(0, 0.575, 0.02);
      scrollPaper.rotation.y = 0.18;
      const scrollRoll = new THREE.Mesh(
        new THREE.CylinderGeometry(0.032, 0.032, 0.31, 7),
        pillarMat
      );
      scrollRoll.rotation.x = Math.PI / 2;
      scrollRoll.rotation.z = -0.18;
      scrollRoll.position.set(-0.23, 0.59, 0.06);
      group.add(table, scrollPaper, scrollRoll);

      // Double-tiered hexagonal flying eaves (wide flared lower brim + upper pagoda tier)
      const eaveSkirt = new THREE.Mesh(new THREE.CylinderGeometry(1.06, 1.34, 0.14, 6), eaveMat);
      eaveSkirt.position.y = 1.44;
      eaveSkirt.castShadow = true;
      const lowerCone = new THREE.Mesh(new THREE.ConeGeometry(1.12, 0.42, 6), eaveMat);
      lowerCone.position.y = 1.7;
      lowerCone.castShadow = true;
      const upperEave = new THREE.Mesh(new THREE.ConeGeometry(0.82, 0.54, 6), eaveMat);
      upperEave.position.y = 2.04;
      upperEave.castShadow = true;
      group.add(eaveSkirt, lowerCone, upperEave);

      // Single warm paper lantern hanging from front-right eave corner
      const lanternPivot = new THREE.Group();
      lanternPivot.position.set(0.96, 1.34, 0.56);
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.15, 8, 6), lanternMat);
      bulb.scale.set(0.86, 1.22, 0.86);
      bulb.position.y = -0.18;
      lanternPivot.add(bulb);
      group.add(lanternPivot);

      kineticCallbacks.push((phase) => {
        lanternPivot.rotation.z = Math.sin(phase * 1.6) * 0.12;
      });
      roofHeight = 2.38;
      chimneyTop.set(0, 2.32, 0);
      break;
    }

    case 'observatory-spire': {
      // Observatory Spire: basalt base tower + cantilevered brass ring gallery + vertical slits + dual armillary rings
      const basaltMat = makeCustomMat(0x364349, 0.84);
      const celadonStone = trackMat(materials.makeBluestone(0xd4dbd4));
      const timberGallery = trackMat(materials.makeCharredWood(0x4e3726));
      const goldMat = trackMat(materials.makeWarmBrass(0xe4b85c));
      const coreMat = makeWindowMat(0xffe092);

      // Stepped octagonal basalt rock foundation + recessed observatory portal
      const rockBase = new THREE.Mesh(new THREE.CylinderGeometry(1.12, 1.24, 0.34, 8), basaltMat);
      rockBase.position.y = 0.28;
      rockBase.castShadow = true;
      group.add(rockBase);

      const tier1 = new THREE.Mesh(new THREE.CylinderGeometry(0.84, 1.02, 1.16, 8), basaltMat);
      tier1.position.y = 0.96;
      tier1.castShadow = true;
      group.add(tier1);

      addRecessedEntranceAndSteps({
        wallFrontZ: 0.96,
        doorWidth: 0.42,
        doorHeight: 0.72,
        frameMat: celadonStone,
        doorMat: timberGallery,
        stepMat: celadonStone,
      });

      // Cantilevered mid-tower observation ring gallery breaking up the traffic-cone striping!
      const obsDeck = new THREE.Mesh(new THREE.CylinderGeometry(1.02, 0.86, 0.12, 8), timberGallery);
      obsDeck.position.y = 1.56;
      obsDeck.castShadow = true;
      const obsRail = new THREE.Mesh(new THREE.TorusGeometry(0.98, 0.028, 5, 8), goldMat);
      obsRail.rotation.x = Math.PI / 2;
      obsRail.position.y = 1.72;
      group.add(obsDeck, obsRail);

      const tier2 = new THREE.Mesh(new THREE.CylinderGeometry(0.66, 0.8, 1.04, 8), celadonStone);
      tier2.position.y = 2.12;
      tier2.castShadow = true;
      group.add(tier2);

      // Vertical glowing astronomical slit windows on 4 cardinal faces
      for (let i = 0; i < 4; i++) {
        const a = (i * Math.PI) / 2;
        const slit = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.56, 0.08), coreMat);
        slit.position.set(Math.sin(a) * 0.73, 2.14, Math.cos(a) * 0.73);
        slit.rotation.y = a;
        group.add(slit);
      }

      const tier3 = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.64, 0.78, 8), basaltMat);
      tier3.position.y = 2.98;
      tier3.castShadow = true;
      group.add(tier3);

      // Structural brass Y-cradle arms supporting the floating Observatory armillary sphere!
      const cradleYoke = new THREE.Mesh(
        new THREE.TorusGeometry(0.62, 0.036, 6, 16, Math.PI),
        goldMat
      );
      cradleYoke.rotation.z = Math.PI;
      cradleYoke.position.y = 3.74;
      const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.07, 0.28, 6), goldMat);
      stem.position.y = 3.44;
      group.add(stem, cradleYoke);

      const orbCluster = new THREE.Group();
      orbCluster.position.y = 3.74;

      const coreSphere = new THREE.Mesh(new THREE.IcosahedronGeometry(0.24, 1), coreMat);
      orbCluster.add(coreSphere);

      const ringOuter = new THREE.Mesh(new THREE.TorusGeometry(0.54, 0.036, 6, 24), goldMat);
      ringOuter.rotation.x = 0.65;
      orbCluster.add(ringOuter);

      const ringInner = new THREE.Mesh(new THREE.TorusGeometry(0.39, 0.03, 6, 20), goldMat);
      ringInner.rotation.y = 0.85;
      orbCluster.add(ringInner);
      group.add(orbCluster);

      kineticCallbacks.push((phase, rawT) => {
        ringOuter.rotation.z = phase * 0.72;
        ringOuter.rotation.y = phase * 0.38;
        ringInner.rotation.x = -phase * 0.95;
        coreSphere.position.y = Math.sin(rawT * 1.8) * 0.045;
      });
      roofHeight = 4.35;
      chimneyTop.set(0.32, 3.3, -0.25);
      break;
    }

    case 'precision-workshop': {
      // Precision Workshop: split-level celadon pitched roof + side gantry + meshing brass gears + copper pipes
      const plasterWall = makeCustomMat(0xECEFE6, 0.8);
      const celadonRoof = trackMat(materials.makeCeladonTile(0x275f4e));
      const brassMat = trackMat(materials.makeWarmBrass(0xdcb46e));
      const charredWood = trackMat(materials.makeCharredWood(0x3a2a1e));
      const winMat = makeWindowMat();

      const hall = new THREE.Mesh(new THREE.BoxGeometry(1.58, 1.12, 1.32), plasterWall);
      hall.position.y = 0.68;
      hall.castShadow = true;
      hall.receiveShadow = true;
      group.add(hall);

      addRecessedEntranceAndSteps({
        doorX: -0.28,
        wallFrontZ: 0.66,
        frameMat: charredWood,
        doorMat: charredWood,
        stepMat: charredWood,
      });
      addFramedWindow([0.38, 0.74, 0.66], [0.42, 0.34], 0, charredWood, winMat);

      // Split-level overhanging celadon-tile roofs (high upper pitch + lower front-right pitch + clerestory light!)
      const upperRoof = new THREE.Mesh(new THREE.BoxGeometry(1.14, 0.085, 1.76), celadonRoof);
      upperRoof.position.set(-0.36, 1.56, 0);
      upperRoof.rotation.z = 0.36;
      upperRoof.castShadow = true;

      const lowerRoof = new THREE.Mesh(new THREE.BoxGeometry(1.06, 0.085, 1.76), celadonRoof);
      lowerRoof.position.set(0.46, 1.36, 0);
      lowerRoof.rotation.z = -0.34;
      lowerRoof.castShadow = true;

      const clerestory = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.24, 1.18), winMat);
      clerestory.position.set(0.08, 1.52, 0);
      group.add(upperRoof, lowerRoof, clerestory);

      // Charred chimney + brass steam conduit pipe
      const chimney = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.15, 0.86, 6), charredWood);
      chimney.position.set(-0.48, 1.82, -0.36);
      chimney.castShadow = true;
      const brassPipe = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.95, 6), brassMat);
      brassPipe.position.set(0.84, 1.12, -0.44);
      group.add(chimney, brassPipe);

      // Timber mechanical mounting frame on +X gable + genuinely TOOTHED interlocking brass cogwheels!
      const mechFrame = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.86, 0.96), charredWood);
      mechFrame.position.set(0.82, 0.82, 0.02);
      group.add(mechFrame);

      const makeToothedGear = (radius: number, teeth: number) => {
        const g = new THREE.Group();
        const disc = new THREE.Mesh(
          new THREE.CylinderGeometry(radius, radius, 0.075, teeth),
          brassMat
        );
        disc.rotation.z = Math.PI / 2;
        const hub = new THREE.Mesh(
          new THREE.CylinderGeometry(radius * 0.34, radius * 0.34, 0.12, 8),
          charredWood
        );
        hub.rotation.z = Math.PI / 2;
        g.add(disc, hub);
        for (let tIdx = 0; tIdx < teeth; tIdx++) {
          const a = (tIdx / teeth) * Math.PI * 2;
          const tooth = new THREE.Mesh(
            new THREE.BoxGeometry(0.07, radius * 0.28, radius * 0.26),
            brassMat
          );
          tooth.position.set(0, Math.cos(a) * (radius + 0.03), Math.sin(a) * (radius + 0.03));
          tooth.rotation.x = -a;
          g.add(tooth);
        }
        return g;
      };

      const gearBig = makeToothedGear(0.28, 10);
      gearBig.position.set(0.9, 0.74, 0.22);
      const gearSmall = makeToothedGear(0.19, 8);
      gearSmall.position.set(0.9, 1.08, -0.14);
      group.add(gearBig, gearSmall);

      kineticCallbacks.push((phase) => {
        gearBig.rotation.x = phase * 0.88;
        gearSmall.rotation.x = -phase * 1.1 + 0.2;
      });
      roofHeight = 2.28;
      chimneyTop.set(-0.48, 2.24, -0.36);
      break;
    }

    case 'twin-lighthouse': {
      // Twin Lighthouse Keep: spaced dual towers + skybridge catwalk + entrance arch + glowing energy core
      const towerMatSG = makeCustomMat(0xdce5e8, 0.76);
      const towerMatBJ = makeCustomMat(0x4f697b, 0.78);
      const slateRoof = trackMat(materials.makeCeladonTile(0x2d4454));
      const brassMat = trackMat(materials.makeWarmBrass(0xd8b374));
      const energyMat = makeWindowMat(0x8be8e0, 0x5fd8ce);
      const warmWin = makeWindowMat();

      // Widened tower spacing (-0.64 vs +0.66) so skybridge & open air gap read unmistakably!
      const sgTower = new THREE.Mesh(new THREE.BoxGeometry(0.68, 2.12, 0.68), towerMatSG);
      sgTower.position.set(-0.64, 1.18, -0.06);
      sgTower.castShadow = true;
      group.add(sgTower);

      // Overhanging pyramidal cap on SG Tower
      const sgBrim = new THREE.Mesh(new THREE.BoxGeometry(0.88, 0.075, 0.88), slateRoof);
      sgBrim.position.set(-0.64, 2.26, -0.06);
      const sgCap = new THREE.Mesh(new THREE.ConeGeometry(0.62, 0.52, 4), slateRoof);
      sgCap.rotation.y = Math.PI / 4;
      sgCap.position.set(-0.64, 2.55, -0.06);
      sgCap.castShadow = true;
      group.add(sgBrim, sgCap);

      // BJ Edge Relay Tower + horizontal maintenance deck
      const bjTower = new THREE.Mesh(new THREE.BoxGeometry(0.62, 1.58, 0.62), towerMatBJ);
      bjTower.position.set(0.66, 0.91, 0.1);
      bjTower.castShadow = true;
      const bjDeck = new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.08, 0.82), slateRoof);
      bjDeck.position.set(0.66, 1.74, 0.1);
      bjDeck.castShadow = true;
      group.add(bjTower, bjDeck);

      // Base podium archway & entrance steps connecting the twin towers at ground level
      const basePodium = new THREE.Mesh(new THREE.BoxGeometry(1.12, 0.56, 0.54), slateRoof);
      basePodium.position.set(0.0, 0.4, 0.18);
      group.add(basePodium);
      addRecessedEntranceAndSteps({
        doorX: 0.0,
        wallFrontZ: 0.45,
        doorWidth: 0.36,
        doorHeight: 0.46,
        stepWidth: 0.66,
        frameMat: towerMatSG,
        doorMat: slateRoof,
        stepMat: towerMatSG,
      });

      // Elevated Tailscale Skybridge + horizontal maintenance catwalk rail
      const skyBridge = new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.2, 0.3), slateRoof);
      skyBridge.position.set(0.01, 1.38, 0.02);
      skyBridge.castShadow = true;
      const catwalk = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.045, 0.44), brassMat);
      catwalk.position.set(0.01, 1.27, 0.02);
      group.add(skyBridge, catwalk);

      // Vertical narrow server slit windows on both towers
      for (const [wx, wy, wz] of [
        [-0.64, 1.45, 0.29],
        [-0.64, 0.82, 0.29],
        [0.66, 1.08, 0.42],
      ]) {
        const slit = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.42, 0.05), warmWin);
        slit.position.set(wx, wy, wz);
        group.add(slit);
      }

      // Quota-pool crystal energy column on forecourt pedestal
      const ped = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.25, 0.12, 6), slateRoof);
      ped.position.set(0.58, 0.18, 0.78);
      const prism = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.82, 6), energyMat);
      prism.position.set(0.58, 0.64, 0.78);
      group.add(ped, prism);

      kineticCallbacks.push((phase) => {
        prism.scale.y = 0.92 + 0.08 * Math.sin(phase * 2.0);
      });
      roofHeight = 2.86;
      chimneyTop.set(-0.64, 2.82, -0.06);
      break;
    }

    case 'granary-library': {
      // Granary Library: charred-timber hooped dome + recessed loading arch + stacked crates + golden emblem plaque
      const wallMat = makeCustomMat(0xf1e7d3, 0.84);
      const crustDome = makeCustomMat(0xc78038, 0.7);
      const timberHoop = trackMat(materials.makeCharredWood(0x5a3e29));
      const crateMat = makeCustomMat(0x96693f, 0.86);
      const brassWheat = trackMat(materials.makeWarmBrass(0xe2b764));
      const winMat = makeWindowMat();

      const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.96, 0.9, 1.18, 8), wallMat);
      drum.position.y = 0.7;
      drum.castShadow = true;
      drum.receiveShadow = true;
      group.add(drum);

      // 2 Charred-wood structural barrel hoops + overhanging dome eave ring
      for (const hy of [0.46, 0.96, 1.26]) {
        const hoop = new THREE.Mesh(
          new THREE.CylinderGeometry(0.99, 0.99, 0.075, 8),
          timberHoop
        );
        hoop.position.y = hy;
        hoop.castShadow = true;
        group.add(hoop);
      }

      // Recessed arched library doorway + projecting timber loading canopy + 2 steps!
      addRecessedEntranceAndSteps({
        doorX: 0,
        wallFrontZ: 0.86,
        doorWidth: 0.46,
        doorHeight: 0.76,
        stepWidth: 0.78,
        frameMat: timberHoop,
        doorMat: timberHoop,
        stepMat: timberHoop,
      });
      const canopy = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.07, 0.42), crustDome);
      canopy.position.set(0, 1.06, 1.02);
      canopy.rotation.x = 0.22;
      canopy.castShadow = true;
      group.add(canopy);

      // Wheat-ear brass emblem signboard mounted on loading canopy fascia
      const signBoard = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.14, 0.05), timberHoop);
      signBoard.position.set(0, 1.14, 1.2);
      const wheatEmblem = new THREE.Mesh(new THREE.OctahedronGeometry(0.075, 0), brassWheat);
      wheatEmblem.scale.set(1.5, 0.8, 0.5);
      wheatEmblem.position.set(0, 1.14, 1.23);
      group.add(signBoard, wheatEmblem);

      addFramedWindow([-0.78, 0.74, 0.42], [0.3, 0.3], -1.05, timberHoop, winMat);

      const dome = new THREE.Mesh(
        new THREE.SphereGeometry(1.06, 8, 6, 0, Math.PI * 2, 0, Math.PI * 0.54),
        crustDome
      );
      dome.position.y = 1.24;
      dome.castShadow = true;
      group.add(dome);

      const cupola = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.32, 0.3, 8), winMat);
      cupola.position.y = 2.22;
      const cupolaCap = new THREE.Mesh(new THREE.ConeGeometry(0.38, 0.26, 8), timberHoop);
      cupolaCap.position.y = 2.48;
      group.add(cupola, cupolaCap);

      // Stacked book crates beside front steps
      const crate1 = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.28, 0.36), crateMat);
      crate1.position.set(0.76, 0.26, 0.72);
      crate1.castShadow = true;
      const crate2 = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.22, 0.26), crustDome);
      crate2.position.set(0.74, 0.51, 0.7);
      crate2.rotation.y = 0.35;
      crate2.castShadow = true;
      group.add(crate1, crate2);

      roofHeight = 2.6;
      chimneyTop.set(0, 2.55, 0);
      break;
    }
  }

  // === Soft Elliptical Ground Contact Shadow Anchoring the Courtyard Terrace ===
  const courtyardShadowMat = new THREE.MeshBasicMaterial({
    map: materials.contactShadowMap,
    transparent: true,
    opacity: 0.2,
    depthWrite: false,
  });
  exclusiveMaterials.push(courtyardShadowMat);
  const courtyardShadow = new THREE.Mesh(SHARED_UNIT_GROUND_PLANE, courtyardShadowMat);
  const csSpan = plinthRadius * 2.55;
  courtyardShadow.scale.set(csSpan, 1, csSpan);
  courtyardShadow.position.y = 0.018;
  group.add(courtyardShadow);

  // === Night Warm Window Ground Light-Spill Pools + Soft Door Lantern Halo Sprite ===
  // Gives nights authentic lived-in warmth around active courtyards & beacon plaza steps!
  const spillDiameter = isCentralPlaza ? 3.8 : 2.1;
  const spillMat = new THREE.MeshBasicMaterial({
    map: materials.softGlowMap,
    color: 0xf7bd62,
    transparent: true,
    opacity: 0.0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  exclusiveMaterials.push(spillMat);

  // Primary front window/entrance warm ground light pool (culled when daytime opacity ~ 0!)
  const frontSpill = new THREE.Mesh(SHARED_UNIT_GROUND_PLANE, spillMat);
  frontSpill.scale.set(spillDiameter, 1, spillDiameter);
  frontSpill.visible = false;
  const frontLocalZ = isCentralPlaza ? 1.55 : 1.05;
  const frontWorldX =
    bot.position[0] + Math.sin(bot.facingAngle) * frontLocalZ;
  const frontWorldZ =
    bot.position[2] + Math.cos(bot.facingAngle) * frontLocalZ;
  frontSpill.position.set(
    0,
    sampleGroundY(frontWorldX, frontWorldZ) - groundY + 0.036,
    frontLocalZ
  );
  group.add(frontSpill);

  // Soft door/lantern glow sprite (culled when daytime opacity ~ 0!)
  const haloSpriteMat = new THREE.SpriteMaterial({
    map: materials.softGlowMap,
    color: 0xffcb78,
    transparent: true,
    opacity: 0.0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  exclusiveMaterials.push(haloSpriteMat);
  const haloSprite = new THREE.Sprite(haloSpriteMat);
  haloSprite.visible = false;
  haloSprite.raycast = () => {};
  const spriteScale = isCentralPlaza ? 2.4 : 1.35;
  haloSprite.scale.set(spriteScale, spriteScale, 1);
  haloSprite.position.set(...lanternPos);
  group.add(haloSprite);

  // === Generous Invisible Hit Cylinder for Effortless 420px Sidebar Clicking ===
  const hitMesh = new THREE.Mesh(
    SHARED_HIT_CYLINDER,
    new THREE.MeshBasicMaterial({ visible: false })
  );
  hitMesh.scale.y = Math.max(2.5, roofHeight + 0.45);
  exclusiveMaterials.push(hitMesh.material as THREE.Material);
  hitMesh.position.y = roofHeight * 0.5;
  hitMesh.userData = { pickKind: 'bot', botId: bot.id };
  group.add(hitMesh);

  // === Terrain-Hugging Sampled Selection / Hover / Lens / Attention Rings (0% Buried!) ===
  const ringInner = plinthRadius + 0.1;
  const ringOuter = plinthRadius + 0.27;
  const { geometry: hoverRingGeo, worldMidPoints: ringSamplePointsWorld } =
    buildTerrainHuggingRingGeometry(
      bot.position[0],
      bot.position[2],
      groundY,
      bot.facingAngle,
      ringInner,
      ringOuter,
      36,
      0.048,
      sampleGroundY
    );

  const hoverRingMat = new THREE.MeshBasicMaterial({
    color: 0x235b4b,
    transparent: true,
    opacity: 0.0,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  exclusiveMaterials.push(hoverRingMat);
  const hoverRing = new THREE.Mesh(hoverRingGeo, hoverRingMat);
  hoverRing.visible = false;
  group.add(hoverRing);

  const { geometry: lensHaloGeo } = buildTerrainHuggingRingGeometry(
    bot.position[0],
    bot.position[2],
    groundY,
    bot.facingAngle,
    plinthRadius + 0.14,
    plinthRadius + 0.42,
    36,
    0.054,
    sampleGroundY
  );
  const lensHaloMat = new THREE.MeshBasicMaterial({
    color: 0x235b4b,
    transparent: true,
    opacity: 0.0,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  exclusiveMaterials.push(lensHaloMat);
  const lensHalo = new THREE.Mesh(lensHaloGeo, lensHaloMat);
  lensHalo.visible = false;
  group.add(lensHalo);

  const lensPennant = new THREE.Group();
  lensPennant.position.set(0, roofHeight + 0.05, 0);
  lensPennant.visible = false;
  const pole = new THREE.Mesh(
    SHARED_PENNANT_POLE_GEO,
    makeCustomMat(0xd8b374, 0.36, 0.55)
  );
  pole.position.y = 0.31;
  const lensPennantMat = makeCustomMat(0x235b4b, 0.55);
  const flag = new THREE.Mesh(SHARED_PENNANT_FLAG_GEO, lensPennantMat);
  flag.position.set(0.22, 0.5, 0);
  lensPennant.add(pole, flag);
  group.add(lensPennant);

  const { geometry: attRingGeo } = buildTerrainHuggingRingGeometry(
    bot.position[0],
    bot.position[2],
    groundY,
    bot.facingAngle,
    plinthRadius + 0.12,
    plinthRadius + 0.32,
    36,
    0.06,
    sampleGroundY
  );
  const attentionRingMat = new THREE.MeshBasicMaterial({
    color: 0xebb05b,
    transparent: true,
    opacity: 0.0,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  exclusiveMaterials.push(attentionRingMat);
  const attentionRing = new THREE.Mesh(attRingGeo, attentionRingMat);
  attentionRing.visible = false;
  group.add(attentionRing);

  // === Working Chimney Smoke Puffs (Strictly OFF when idle/scheduled!) ===
  const smokePuffs: THREE.Mesh[] = [];
  const smokeMat = new THREE.MeshLambertMaterial({
    color: 0xf4f6f1,
    transparent: true,
    opacity: 0.72,
    flatShading: true,
  });
  exclusiveMaterials.push(smokeMat);
  for (let s = 0; s < 3; s++) {
    const puff = new THREE.Mesh(SHARED_SMOKE_PUFF_GEO, smokeMat);
    puff.visible = false;
    group.add(puff);
    smokePuffs.push(puff);
  }

  // Smooth local phase accumulator preventing phase jumps on state changes!
  let integratedPhase = (bot.position[0] * 0.37 + bot.position[2] * 0.51) % 6.28;
  let currentSpeedMult = 0.25;
  const dimmedColorTmp = new THREE.Color();
  const targetScaleVec = new THREE.Vector3(1, 1, 1);

  const update: CourtyardBuildingRig['update'] = (
    timeSec,
    dt,
    state,
    nightMix,
    dimmed,
    hoveredOrSelected
  ) => {
    const targetSpeed =
      state === 'working'
        ? 1.85
        : state === 'scheduled'
          ? 0.92
          : state === 'attention'
            ? 1.15
            : 0.24;
    const speedLerp = dt <= 0 ? 1 : Math.min(1, dt * 3.5);
    currentSpeedMult = THREE.MathUtils.lerp(currentSpeedMult, targetSpeed, speedLerp);
    integratedPhase += Math.max(0, dt) * currentSpeedMult;

    for (const fn of kineticCallbacks) {
      fn(integratedPhase, timeSec);
    }

    // Staggered natural night warm-up: central beacon lights first, active workshops glow brightly, idle hearths stay gentle
    const staggerMix =
      isCentralPlaza
        ? THREE.MathUtils.smoothstep(nightMix, 0.18, 0.72)
        : THREE.MathUtils.smoothstep(nightMix, 0.32, 0.95);

    let dayGlow: number;
    let nightGlow: number;
    if (usedSculptedBuildingGlb) {
      // Sculpted GLB WindowGlass: soft celadon daylight hint (~0.08) -> cozy warm amber lantern glow (~1.15) at night without blowing out white
      dayGlow = state === 'working' || state === 'attention' ? 0.12 : 0.08;
      nightGlow =
        state === 'working'
          ? 1.18 + 0.07 * Math.sin(timeSec * 3.0)
          : state === 'attention'
            ? 1.24 + 0.09 * Math.sin(timeSec * 4.5)
            : state === 'scheduled'
              ? 1.12
              : 1.04;
    } else {
      const baseDayGlow = effectiveBuilding === 'soundstage' ? 0.62 : 0.06;
      dayGlow =
        state === 'working'
          ? Math.max(baseDayGlow, 0.36)
          : state === 'attention'
            ? Math.max(baseDayGlow, 0.45)
            : baseDayGlow;
      nightGlow =
        state === 'working'
          ? 1.62 + 0.22 * Math.sin(timeSec * 3.2)
          : state === 'attention'
            ? 1.72 + 0.34 * Math.sin(timeSec * 4.8)
            : state === 'scheduled'
              ? 1.24
              : 0.54;
    }
    const dimMult = dimmed ? 0.32 : 1.0;
    const targetEmissive = THREE.MathUtils.lerp(dayGlow, nightGlow, staggerMix) * dimMult;
    for (const wm of emissiveWindows) {
      wm.emissiveIntensity = targetEmissive;
    }

    // Ground warm light-spill & door lantern halo respond honestly to state & nightMix!
    const stateLightFactor =
      isCentralPlaza
        ? 0.52
        : state === 'working' || state === 'attention'
          ? 0.46
          : state === 'scheduled'
            ? 0.32
            : 0.16;
    spillMat.opacity = staggerMix * stateLightFactor * dimMult;
    frontSpill.visible = spillMat.opacity > 0.005;
    haloSpriteMat.opacity =
      staggerMix * (stateLightFactor * 0.78 + (hoveredOrSelected ? 0.18 : 0)) * dimMult;
    haloSprite.visible = haloSpriteMat.opacity > 0.005;

    // Non-matching lens/lineage courtyards dim softly to 0.48 luminance
    const dimFactor = dimmed ? 0.48 : 1.0;
    const colAlpha = dt <= 0 ? 1 : 0.22;
    for (const dm of dimmableMaterials) {
      const base = dm.userData.baseColor as THREE.Color | undefined;
      if (base) {
        dimmedColorTmp.copy(base).multiplyScalar(dimFactor);
        dm.color.lerp(dimmedColorTmp, colAlpha);
      }
    }

    // Subtle tactile lift on hover/selection (keeping ring flush with ground)
    const sTarget = hoveredOrSelected ? 1.032 : 1.0;
    targetScaleVec.set(sTarget, sTarget, sTarget);
    group.scale.lerp(targetScaleVec, dt <= 0 ? 1 : 0.22);
    hoverRingMat.opacity = THREE.MathUtils.lerp(
      hoverRingMat.opacity,
      hoveredOrSelected ? 0.84 : 0.0,
      dt <= 0 ? 1 : 0.25
    );
    hoverRing.visible = hoverRingMat.opacity > 0.005;

    if (lensPennant.visible) {
      lensPennant.rotation.y = Math.sin(timeSec * 2.4 + bot.position[0]) * 0.22;
      lensHaloMat.opacity = 0.62 + 0.16 * Math.sin(timeSec * 2.7);
    }

    if (state === 'attention') {
      attentionRing.visible = true;
      const wave = (timeSec * 0.85) % 1;
      attentionRingMat.opacity = (1.0 - wave) * 0.85;
    } else {
      attentionRing.visible = false;
    }

    const showSmoke = state === 'working' && !dimmed;
    smokePuffs.forEach((puff, idx) => {
      puff.visible = showSmoke;
      if (!showSmoke) return;
      const cycle = (timeSec * 0.55 + idx / smokePuffs.length) % 1;
      puff.position.set(
        chimneyTop.x + Math.sin(cycle * 5 + idx) * 0.11,
        chimneyTop.y + 0.14 + cycle * 1.12,
        chimneyTop.z + Math.cos(cycle * 4 + idx) * 0.09
      );
      const sc = Math.sin(cycle * Math.PI) * 1.12;
      puff.scale.setScalar(Math.max(0.01, sc));
      puff.rotation.set(cycle * 2, cycle * 3, 0);
    });
  };

  const dispose = () => {
    for (const fn of cleanupCallbacks) fn();
    cleanupCallbacks.length = 0;
    group.traverse((obj) => {
      const m = obj as THREE.Mesh;
      if (m.geometry && !usedGlb && !SHARED_BUILDING_GEOS.has(m.geometry)) {
        m.geometry.dispose();
      }
    });
    hoverRingGeo.dispose();
    lensHaloGeo.dispose();
    attRingGeo.dispose();
    for (const em of exclusiveMaterials) {
      em.dispose();
    }
  };

  return {
    botId: bot.id,
    buildingArchetype: effectiveBuilding,
    group,
    hitMesh,
    usedGlb,
    emissiveWindows,
    dimmableMaterials,
    lensHalo,
    lensHaloMat,
    lensPennant,
    lensPennantMat,
    attentionRing,
    attentionRingMat,
    hoverRing,
    hoverRingMat,
    smokePuffs,
    roofHeight,
    ringSamplePointsWorld,
    syncMilestones,
    update,
    dispose,
  };
}
