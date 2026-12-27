import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { registerHooks } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

import exampleConfig from '../config/orcamily.example.json' with { type: 'json' };
import {
  buildCameraBasis,
  computeDefaultOverviewSafeRect,
  computeFocusFraming,
  fitCameraToSafeRect,
  projectWorldPoint,
} from '../src/panel/scene/palette.ts';
import type {
  BotArchetype,
  BotConfig,
  BuildingArchetype,
  ProvenanceNode,
  WestiePropKind,
} from '../src/protocol.ts';
import {
  buildDemoIslandSnapshot,
  computeCourtyardSlots,
  DEFAULT_ARCHETYPE_TAGS,
} from '../src/worker/collector.ts';
import { buildLineageAndBridges, type RawLineageHandoff } from '../src/worker/provenance.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const vendorThreeUrl = pathToFileURL(path.join(rootDir, 'dist', 'panel', 'vendor-three.js')).href;

// Resolve Three.js & bundled JSM addons straight to dist/panel/vendor-three.js (zero repo node_modules!)
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'three' || specifier.startsWith('three/examples/')) {
      return {
        shortCircuit: true,
        url: vendorThreeUrl,
      };
    }
    return nextResolve(specifier, context);
  },
});

/**
 * Neutral 10-bot fixture exercising all 10 sculpted Blender GLB buildings & all 10 V3 props
 * on the 10 terraced island pads without any personal identifiers.
 */
const NEUTRAL_10_BOTS: BotConfig[] = [
  {
    id: 'hub-central',
    orcaBotId: 'fixture-hub-central',
    name: 'Atlas',
    courtyardName: 'Beacon Plaza',
    district: 'central',
    districtLabel: 'Central Plaza',
    position: [0.0, 1.62, 0.4],
    facingAngle: 0.25,
    tags: ['General & Hub · 综合协同'],
    archetype: 'general',
    avatar: '',
    avatarDataUri: null,
    prop: 'glasses',
    propLabel: 'Round Glasses',
    building: 'beacon-plaza',
    botDir: '',
    boundRepos: [],
    aliases: ['Atlas'],
  },
  {
    id: 'harbor-cabin',
    orcaBotId: 'fixture-harbor-cabin',
    name: 'Timber',
    courtyardName: 'Warm Timber Cabin',
    district: 'harbor',
    districtLabel: 'Creator Harbor',
    position: [5.2, 0.72, 4.7],
    facingAngle: 0.55,
    tags: ['Content · 内容创作'],
    archetype: 'content',
    avatar: '',
    avatarDataUri: null,
    prop: 'collar-ring',
    propLabel: 'Companion Collar',
    building: 'warm-paw-cabin',
    botDir: '',
    boundRepos: [],
    aliases: ['Timber'],
  },
  {
    id: 'harbor-gallery',
    orcaBotId: 'fixture-harbor-gallery',
    name: 'Prism',
    courtyardName: 'Fluted Glass Pavilion',
    district: 'harbor',
    districtLabel: 'Creator Harbor',
    position: [8.5, 0.62, 1.2],
    facingAngle: 0.92,
    tags: ['Content · 内容创作'],
    archetype: 'content',
    avatar: '',
    avatarDataUri: null,
    prop: 'narrow-shades',
    propLabel: 'Studio Shades',
    building: 'glass-pavilion',
    botDir: '',
    boundRepos: [],
    aliases: ['Prism'],
  },
  {
    id: 'harbor-press',
    orcaBotId: 'fixture-harbor-press',
    name: 'Gazette',
    courtyardName: 'Editorial Printshop',
    district: 'harbor',
    districtLabel: 'Creator Harbor',
    position: [7.3, 0.68, -3.3],
    facingAngle: 1.18,
    tags: ['Content · 内容创作'],
    archetype: 'content',
    avatar: '',
    avatarDataUri: null,
    prop: 'wechat-ball',
    propLabel: 'Editorial Orb',
    building: 'printshop',
    botDir: '',
    boundRepos: [],
    aliases: ['Gazette'],
  },
  {
    id: 'harbor-letters',
    orcaBotId: 'fixture-harbor-letters',
    name: 'Quill',
    courtyardName: 'Letter Pavilion',
    district: 'harbor',
    districtLabel: 'Creator Harbor',
    position: [3.4, 0.84, 7.6],
    facingAngle: 0.12,
    tags: ['Content · 内容创作'],
    archetype: 'content',
    avatar: '',
    avatarDataUri: null,
    prop: 'black-pen',
    propLabel: 'Ink Pen',
    building: 'letter-pavilion',
    botDir: '',
    boundRepos: [],
    aliases: ['Quill'],
  },
  {
    id: 'studio-reel',
    orcaBotId: 'fixture-studio-reel',
    name: 'Reel',
    courtyardName: 'Harbor Soundstage',
    district: 'harbor',
    districtLabel: 'Creator Harbor',
    position: [10.0, 0.52, 5.4],
    facingAngle: 0.45,
    tags: ['Media · 音画工坊'],
    archetype: 'media',
    avatar: '',
    avatarDataUri: null,
    prop: 'orange-headphones',
    propLabel: 'Studio Headphones',
    building: 'soundstage',
    botDir: '',
    boundRepos: [],
    aliases: ['Reel'],
  },
  {
    id: 'ridge-spire',
    orcaBotId: 'fixture-ridge-spire',
    name: 'Spire',
    courtyardName: 'Observatory Spire',
    district: 'ridge',
    districtLabel: 'North Ridge',
    position: [-2.9, 2.82, -6.7],
    facingAngle: -0.18,
    tags: ['Engineering · 工程研发'],
    archetype: 'engineering',
    avatar: '',
    avatarDataUri: null,
    prop: 'bowlcut-chain',
    propLabel: 'Builder Emblem',
    building: 'observatory-spire',
    botDir: '',
    boundRepos: [],
    aliases: ['Spire'],
  },
  {
    id: 'ridge-workshop',
    orcaBotId: 'fixture-ridge-workshop',
    name: 'Forge',
    courtyardName: 'Precision Workshop',
    district: 'ridge',
    districtLabel: 'North Ridge',
    position: [3.3, 2.38, -6.1],
    facingAngle: -0.28,
    tags: ['Engineering · 工程研发'],
    archetype: 'engineering',
    avatar: '',
    avatarDataUri: null,
    prop: 'yellow-hardhat',
    propLabel: 'Safety Hardhat',
    building: 'precision-workshop',
    botDir: '',
    boundRepos: [],
    aliases: ['Forge'],
  },
  {
    id: 'bay-lighthouse',
    orcaBotId: 'fixture-bay-lighthouse',
    name: 'Beacon',
    courtyardName: 'Twin Lighthouse Keep',
    district: 'bay',
    districtLabel: 'Supply Bay',
    position: [-8.3, 0.9, -1.7],
    facingAngle: 0.78,
    tags: ['Ops & Infra · 运维基建'],
    archetype: 'ops',
    avatar: '',
    avatarDataUri: null,
    prop: 'blue-beanie',
    propLabel: 'Watch Beanie',
    building: 'twin-lighthouse',
    botDir: '',
    boundRepos: [],
    aliases: ['Beacon'],
  },
  {
    id: 'bay-library',
    orcaBotId: 'fixture-bay-library',
    name: 'Granary',
    courtyardName: 'Granary Library',
    district: 'bay',
    districtLabel: 'Supply Bay',
    position: [-6.7, 0.78, 4.6],
    facingAngle: 0.62,
    tags: ['General & Hub · 综合协同'],
    archetype: 'general',
    avatar: '',
    avatarDataUri: null,
    prop: 'baguette',
    propLabel: 'Field Bread',
    building: 'granary-library',
    botDir: '',
    boundRepos: [],
    aliases: ['Granary'],
  },
];

function buildNeutralDynamicBots(count: number): BotConfig[] {
  const slots = computeCourtyardSlots(count);
  const archetypes: BotArchetype[] = ['general', 'engineering', 'content', 'media', 'ops'];
  const buildings: BuildingArchetype[] = [
    'beacon-plaza',
    'precision-workshop',
    'letter-pavilion',
    'soundstage',
    'twin-lighthouse',
    'observatory-spire',
    'printshop',
    'glass-pavilion',
    'granary-library',
    'warm-paw-cabin',
  ];
  const props: WestiePropKind[] = [
    'glasses',
    'yellow-hardhat',
    'black-pen',
    'orange-headphones',
    'blue-beanie',
    'bowlcut-chain',
    'wechat-ball',
    'narrow-shades',
    'baguette',
    'collar-ring',
  ];

  return slots.map((slot, idx) => ({
    id: `resident-${idx + 1}`,
    orcaBotId: `fixture-dyn-${idx + 1}`,
    name: `Resident ${idx + 1}`,
    courtyardName: `Courtyard ${idx + 1}`,
    district: slot.district,
    districtLabel: slot.districtLabel,
    position: slot.position,
    facingAngle: slot.facingAngle,
    tags: [DEFAULT_ARCHETYPE_TAGS[idx % DEFAULT_ARCHETYPE_TAGS.length]!.id],
    archetype: archetypes[idx % archetypes.length]!,
    isBareStarter: count === 3 && idx === 2,
    avatar: '',
    avatarDataUri: null,
    prop: props[idx % props.length]!,
    propLabel: `Prop ${idx + 1}`,
    building: count === 3 && idx === 2 ? 'warm-paw-cabin' : buildings[idx % buildings.length]!,
    botDir: '',
    boundRepos: [],
    aliases: [`Resident ${idx + 1}`],
  }));
}

async function loadTestSceneModules() {
  const [THREE, assetsMod, envMod, buildingsMod, westiesMod, bridgesMod] = await Promise.all([
    import('three'),
    import('../src/panel/scene/assets.ts'),
    import('../src/panel/scene/environment.ts'),
    import('../src/panel/scene/buildings.ts'),
    import('../src/panel/scene/westies.ts'),
    import('../src/panel/scene/bridges.ts'),
  ]);

  const toAb = (buf: Buffer): ArrayBuffer =>
    buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;

  const [wbBuf, wlBuf, wpBuf, saBuf, bnBuf, bmBuf, bsBuf] = await Promise.all([
    fs.readFile(path.join(rootDir, 'assets', 'models', 'westie-base.glb')),
    fs.readFile(path.join(rootDir, 'assets', 'models', 'westie-lod.glb')),
    fs.readFile(path.join(rootDir, 'assets', 'models', 'westie-props.glb')),
    fs.readFile(path.join(rootDir, 'assets', 'models', 'studio-av.glb')),
    fs.readFile(path.join(rootDir, 'assets', 'models', 'buildings-north.glb')),
    fs.readFile(path.join(rootDir, 'assets', 'models', 'buildings-mid.glb')),
    fs.readFile(path.join(rootDir, 'assets', 'models', 'buildings-south.glb')),
  ]);

  const glbAssets = await assetsMod.loadIslandGlbAssetsFromBuffers({
    westieBase: toAb(wbBuf),
    westieLod: toAb(wlBuf),
    westieProps: toAb(wpBuf),
    studioAv: toAb(saBuf),
    buildingsNorth: toAb(bnBuf),
    buildingsMid: toAb(bmBuf),
    buildingsSouth: toAb(bsBuf),
  });

  return {
    THREE,
    assetsMod,
    envMod,
    buildingsMod,
    westiesMod,
    bridgesMod,
    glbAssets,
    glbSizes: {
      westieBase: wbBuf.byteLength,
      westieLod: wlBuf.byteLength,
      westieProps: wpBuf.byteLength,
      studioAv: saBuf.byteLength,
      buildingsNorth: bnBuf.byteLength,
      buildingsMid: bmBuf.byteLength,
      buildingsSouth: bsBuf.byteLength,
    },
  };
}

test('sculpted island terrain features >= 150 cliff triangles, concave SE & West bays, North promontory, staircase ramp, and >= 45 flagstones', async () => {
  const { envMod } = await loadTestSceneModules();
  const env = envMod.createEnvironmentRig(NEUTRAL_10_BOTS);
  const st = env.terrainStats;

  assert.ok(
    st.cliffTriangles >= 150,
    `Expected >= 150 steep basalt cliff triangles, got ${st.cliffTriangles}/${st.aboveWaterTriangles}`
  );
  assert.ok(
    st.flagstoneCount >= 45,
    `Expected >= 45 continuous road flagstones, got ${st.flagstoneCount}`
  );

  // Verify concave Southeast Crescent Sandy Bay & West Rocky Supply Cove indentations + North Promontory
  const rSoundstagePeninsula = envMod.coastRadiusAtAngle(0.52);
  const rSeCrescentCove = envMod.coastRadiusAtAngle(0.91);
  const rWestSupplyCove = envMod.coastRadiusAtAngle(2.95);
  const rSwHeadland = envMod.coastRadiusAtAngle(2.44);
  const rNorthPromontory = envMod.coastRadiusAtAngle(-1.6);

  assert.ok(
    rSeCrescentCove < rSoundstagePeninsula - 2.0,
    `Southeast crescent bay must carve inward (${rSeCrescentCove.toFixed(2)} vs ${rSoundstagePeninsula.toFixed(2)})`
  );
  assert.ok(
    rWestSupplyCove < rSwHeadland - 1.8,
    `West supply cove must carve inward (${rWestSupplyCove.toFixed(2)} vs ${rSwHeadland.toFixed(2)})`
  );
  assert.ok(
    rNorthPromontory > 12.8,
    `North basalt promontory must project boldly (${rNorthPromontory.toFixed(2)})`
  );

  // Verify North Plaza staircase embankment rises monotonically from central plaza to North Ridge plateau
  const stairSamples = [-2.8, -3.2, -3.6, -4.0, -4.4, -4.8].map((z) => ({
    z,
    y: env.sampleGroundY(0, z),
  }));
  for (let i = 1; i < stairSamples.length; i++) {
    assert.ok(
      stairSamples[i].y >= stairSamples[i - 1].y - 0.05,
      `North staircase embankment must ascend smoothly without cliff dip (z=${stairSamples[i].z}: ${stairSamples[i].y.toFixed(3)} vs prev ${stairSamples[i - 1].y.toFixed(3)})`
    );
  }
  assert.ok(
    stairSamples[0].y >= 1.5 && stairSamples[stairSamples.length - 1].y >= 2.45,
    `North staircase must bridge central plaza (~1.6) cleanly to north ridge (~2.6), got ${stairSamples[0].y.toFixed(2)}..${stairSamples[stairSamples.length - 1].y.toFixed(2)}`
  );

  env.dispose();
});

test('East pier 9/9 planks, floating skiff, and West stone quay all clear terrain/water without burial', async () => {
  const { envMod } = await loadTestSceneModules();
  const env = envMod.createEnvironmentRig(NEUTRAL_10_BOTS);
  const { pierPlanks, skiff, westQuay } = env.terrainStats;

  assert.equal(pierPlanks.length, 9, 'East harbor pier must have 9 wooden planks');
  pierPlanks.forEach((p, idx) => {
    assert.ok(
      p.centerY > p.groundY + 0.08,
      `Pier plank #${idx} center (${p.centerY.toFixed(2)}) must sit strictly above ground (${p.groundY.toFixed(2)})`
    );
    if (idx > 0) {
      const gap = p.x - pierPlanks[idx - 1].x;
      assert.ok(gap > 0.38 && gap < 0.5, `Pier planks must form a continuous walkway (gap=${gap})`);
    }
  });

  assert.ok(skiff.y > 0.05, `Moored skiff must float at/above sea surface (y=${skiff.y})`);
  assert.ok(
    skiff.groundY < -0.35,
    `Moored skiff must sit over open water seabed (groundY=${skiff.groundY.toFixed(2)})`
  );
  assert.ok(
    westQuay.topY > westQuay.groundY + 0.3,
    `West stone loading quay top (${westQuay.topY.toFixed(2)}) must rise clearly above ground (${westQuay.groundY.toFixed(2)})`
  );

  env.dispose();
});

test('Blender 5.3.1 GLB assets meet < 950 KiB budget, map all 10 building archetypes cleanly for arbitrary bot IDs, hydrate Westie PBR + LOD, and spin reels stably', async () => {
  const { THREE, assetsMod, envMod, buildingsMod, westiesMod, glbAssets, glbSizes } =
    await loadTestSceneModules();

  assert.equal(glbAssets.loaded, true);
  assert.ok(glbSizes.westieBase < 950 * 1024, `westie-base.glb too large: ${glbSizes.westieBase}`);
  assert.ok(glbSizes.westieLod < 300 * 1024, `westie-lod.glb too large: ${glbSizes.westieLod}`);
  assert.ok(glbSizes.westieProps < 800 * 1024, `westie-props.glb too large: ${glbSizes.westieProps}`);
  assert.ok(glbSizes.studioAv < 800 * 1024, `studio-av.glb too large: ${glbSizes.studioAv}`);
  assert.ok(glbSizes.buildingsNorth < 1024 * 1024, `buildings-north.glb exceeds 1 MiB`);
  assert.ok(glbSizes.buildingsMid < 1024 * 1024, `buildings-mid.glb exceeds 1 MiB`);
  assert.ok(glbSizes.buildingsSouth < 1024 * 1024, `buildings-south.glb exceeds 1 MiB`);
  assert.ok(
    glbSizes.westieBase +
      glbSizes.westieLod +
      glbSizes.westieProps +
      glbSizes.studioAv +
      glbSizes.buildingsNorth +
      glbSizes.buildingsMid +
      glbSizes.buildingsSouth <=
      4.5 * 1024 * 1024,
    'Total GLB size must stay <= 4.5 MiB'
  );

  // Verify all 10 building archetypes exist in buildingsByArchetype
  const allTenArchetypes: BuildingArchetype[] = [
    'beacon-plaza',
    'warm-paw-cabin',
    'glass-pavilion',
    'printshop',
    'letter-pavilion',
    'soundstage',
    'observatory-spire',
    'precision-workshop',
    'twin-lighthouse',
    'granary-library',
  ];
  for (const arch of allTenArchetypes) {
    assert.ok(
      glbAssets.buildingsByArchetype.has(arch),
      `Missing sculpted GLB mapping for BuildingArchetype: ${arch}`
    );
  }

  // Verify triangle budgets & MeshStandardMaterial invariants
  assert.ok(
    glbAssets.triangleCounts.westieBase >= 16000 && glbAssets.triangleCounts.westieBase <= 22000
  );
  assert.ok(
    (glbAssets.triangleCounts.westieLod ?? 0) >= 5500 &&
      (glbAssets.triangleCounts.westieLod ?? 0) <= 7000
  );
  assert.ok(
    glbAssets.triangleCounts.westieProps >= 6000 && glbAssets.triangleCounts.westieProps <= 15000
  );

  const materials = assetsMod.createSharedMaterialLibrary();
  assert.equal(materials.westieFur.type, 'MeshStandardMaterial');
  assert.equal(materials.westiePropMatte.type, 'MeshStandardMaterial');
  assert.equal(materials.westiePropGlass.type, 'MeshStandardMaterial');
  assert.equal(materials.westieFur.flatShading, false);

  const env = envMod.createEnvironmentRig(NEUTRAL_10_BOTS, materials.contactShadowMap);

  let totalVisibleMeshes = 0;
  for (const bot of NEUTRAL_10_BOTS) {
    const wRig = westiesMod.createWestieResident(bot, env.sampleGroundY, materials, glbAssets);
    assert.equal(wRig.usedGlb, true, `${bot.name} must use Blender shared Westie GLB`);
    totalVisibleMeshes += wRig.visibleMeshCount;

    assert.ok(materials.westieFur.map, 'westieFur must bind baked sRGB Albedo map');
    assert.ok(materials.westieFur.normalMap, 'westieFur must bind baked tangent-space Normal map');
    assert.ok(materials.westieFur.roughnessMap, 'westieFur must bind baked ORM Roughness map');
    assert.equal(materials.westieFur.map!.flipY, false);
    assert.equal(materials.westieFur.map!.colorSpace, THREE.SRGBColorSpace);

    // Distance LOD switching (overview > 8.2 uses 6k LOD; close-up < 7.5 or selected uses 17.2k full)
    const headNode = wRig.root.getObjectByName('head')!;
    wRig.update({
      timeSec: 1.0,
      dt: 0.033,
      state: 'idle',
      dimmed: false,
      hovered: false,
      selected: false,
      cameraWorldPos: new THREE.Vector3(16, 22, 26),
    });
    assert.equal(wRig.isUsingLod(), true);

    wRig.update({
      timeSec: 1.2,
      dt: 0.033,
      state: 'idle',
      dimmed: false,
      hovered: false,
      selected: false,
      cameraWorldPos: new THREE.Vector3(
        wRig.homePosition.x + 1.5,
        wRig.homePosition.y + 1.2,
        wRig.homePosition.z + 2.5
      ),
    });
    assert.equal(wRig.isUsingLod(), false);

    wRig.update({
      timeSec: 1.35,
      dt: 0.033,
      state: 'working',
      dimmed: false,
      hovered: true,
      selected: true,
      cameraWorldPos: new THREE.Vector3(12, 16, 22),
    });
    assert.equal(wRig.isUsingLod(), false);
    assert.ok(
      Math.abs(headNode.rotation.x) < 1e-6 &&
        Math.abs(headNode.rotation.y) < 1e-6 &&
        Math.abs(headNode.rotation.z) < 1e-6
    );
    wRig.dispose();
  }
  assert.ok(totalVisibleMeshes < 55);

  // Verify all 10 neutral bots mount their exact sculpted GLB buildings by BuildingArchetype
  for (const bot of NEUTRAL_10_BOTS) {
    const gy = Math.max(0.42, env.sampleGroundY(bot.position[0], bot.position[2]));
    const bRig = buildingsMod.createCourtyardBuilding(
      bot,
      gy,
      materials,
      env.sampleGroundY,
      glbAssets
    );
    assert.equal(
      bRig.usedGlb,
      true,
      `${bot.name} (${bot.building}) must mount sculpted GLB building`
    );
    assert.ok(bRig.emissiveWindows.length >= 1);

    // Measure plinth grounding against perimeter terrain
    bRig.group.updateMatrixWorld(true);
    const glbChild = bRig.group.children.find(
      (c) =>
        c.name.startsWith('bldg_') ||
        c.name === 'Scene' ||
        Boolean(c.getObjectByName('studio_av_root'))
    );
    assert.ok(glbChild, `${bot.name} must attach GLB scene/root under courtyard group`);
    const worldBox = new THREE.Box3().setFromObject(glbChild);
    const rad = bot.building === 'beacon-plaza' ? 1.98 : 1.44;
    let lowestPerimeterGroundY = Infinity;
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      const py = env.sampleGroundY(
        bot.position[0] + Math.cos(a) * rad,
        bot.position[2] + Math.sin(a) * rad
      );
      lowestPerimeterGroundY = Math.min(lowestPerimeterGroundY, py);
    }
    assert.ok(
      worldBox.min.y <= lowestPerimeterGroundY - 0.04,
      `${bot.name} plinth minY (${worldBox.min.y.toFixed(3)}) floats above perimeter ground (${lowestPerimeterGroundY.toFixed(3)})!`
    );

    if (bot.building !== 'soundstage') {
      materials.setNightMix(0);
      bRig.update(1.0, 0.016, 'idle', 0, false, false);
      const dayIntensity = bRig.emissiveWindows[0].emissiveIntensity;
      assert.ok(dayIntensity >= 0.04 && dayIntensity <= 0.2);

      materials.setNightMix(1);
      bRig.update(1.0, 0.016, 'working', 1, false, false);
      const nightIntensity = bRig.emissiveWindows[0].emissiveIntensity;
      assert.ok(nightIntensity >= 0.9 && nightIntensity <= 1.35);
    } else {
      const reelA = bRig.group.getObjectByName('reel_A')!;
      assert.ok(reelA, 'studio-av.glb must expose independent reel_A child node');
      const axisBefore = new THREE.Vector3(0, 0, 1).applyQuaternion(
        reelA.getWorldQuaternion(new THREE.Quaternion())
      );
      bRig.update(1.0, 0.5, 'working', 0, false, false);
      bRig.update(2.0, 0.5, 'working', 0, false, false);
      const axisAfter = new THREE.Vector3(0, 0, 1).applyQuaternion(
        reelA.getWorldQuaternion(new THREE.Quaternion())
      );
      assert.ok(axisBefore.distanceTo(axisAfter) < 1e-4);
    }

    bRig.dispose();
  }
  materials.setNightMix(0);

  env.dispose();
  materials.dispose();
});

test('dynamic neutral layouts (0, 3, 5 demo, 10, 18 bots) keep 0% buried rings, dry terrain pads, GLB mounting, and MilestoneRig 0..7 scaling', async () => {
  const { assetsMod, envMod, buildingsMod, westiesMod, glbAssets } = await loadTestSceneModules();
  const materials = assetsMod.createSharedMaterialLibrary();

  const demoSnap = buildDemoIslandSnapshot();
  const scenarios: Array<{ label: string; bots: BotConfig[] }> = [
    { label: '0-bot empty island', bots: [] },
    { label: '3-bot auto starter', bots: buildNeutralDynamicBots(3) },
    { label: '5-bot demo island', bots: demoSnap.bots.map((b) => b.config) },
    { label: '10-bot dynamic ring', bots: buildNeutralDynamicBots(10) },
    { label: '18-bot dual rings', bots: buildNeutralDynamicBots(18) },
  ];

  for (const sc of scenarios) {
    const env = envMod.createEnvironmentRig(sc.bots, materials.contactShadowMap);
    assert.ok(env.worldBoundsPoints.length >= 10, `${sc.label} must produce valid world bounds`);

    for (const bot of sc.bots) {
      const gy = env.sampleGroundY(bot.position[0], bot.position[2]);
      assert.ok(
        gy >= 0.42,
        `${sc.label}: bot ${bot.id} at (${bot.position[0]}, ${bot.position[2]}) fell into water (y=${gy.toFixed(2)})`
      );

      const bRig = buildingsMod.createCourtyardBuilding(
        bot,
        gy,
        materials,
        env.sampleGroundY,
        glbAssets
      );
      assert.equal(bRig.usedGlb, true, `${sc.label}: ${bot.id} must mount sculpted GLB`);

      let buriedCount = 0;
      for (const [rx, ry, rz] of bRig.ringSamplePointsWorld) {
        const surfaceY = env.sampleGroundY(rx, rz);
        if (ry < surfaceY + 0.015) buriedCount++;
      }
      assert.equal(
        buriedCount,
        0,
        `${sc.label}: selection ring for ${bot.id} has ${buriedCount} buried samples!`
      );

      if (bot.district === 'central' && bRig.syncMilestones) {
        bRig.syncMilestones([]);
        const countSteles = () =>
          bRig.group.getObjectByName('milestone_steles')?.children.length ?? 0;
        assert.equal(countSteles(), 0);
        const mockNodes: ProvenanceNode[] = Array.from({ length: 10 }, (_, idx) => ({
          id: `ms-${idx}`,
          kind: 'milestone',
          date: '2026-12-26',
          botIds: [bot.id],
          title: `Milestone ${idx}`,
          summary: 'Summary',
          before: 'Before',
          why: 'Why',
          after: 'After',
          evidence: [],
          rawRef: '',
        }));
        bRig.syncMilestones(mockNodes.slice(0, 3));
        assert.equal(countSteles(), 3);
        bRig.syncMilestones(mockNodes);
        assert.equal(countSteles(), 7);
      }

      const wRig = westiesMod.createWestieResident(bot, env.sampleGroundY, materials, glbAssets);
      assert.equal(wRig.usedGlb, true);
      wRig.dispose();
      bRig.dispose();
    }

    env.dispose();
  }

  materials.dispose();
});

test('1280x800 wide & 420x820 narrow framing keep 100% of island/skiff in viewport, 0/10 Westies occluded, and Observatory Spire clear of top bar', async () => {
  const { THREE, assetsMod, envMod, buildingsMod, westiesMod, glbAssets } =
    await loadTestSceneModules();
  const materials = assetsMod.createSharedMaterialLibrary();
  const env = envMod.createEnvironmentRig(NEUTRAL_10_BOTS, materials.contactShadowMap);

  const sceneRoot = new THREE.Group();
  sceneRoot.add(env.root);

  const buildingRigs = NEUTRAL_10_BOTS.map((bot) => {
    const gy = Math.max(0.42, env.sampleGroundY(bot.position[0], bot.position[2]));
    const bRig = buildingsMod.createCourtyardBuilding(
      bot,
      gy,
      materials,
      env.sampleGroundY,
      glbAssets
    );
    sceneRoot.add(bRig.group);
    return bRig;
  });

  const westieRigs = NEUTRAL_10_BOTS.map((bot) => {
    const wRig = westiesMod.createWestieResident(bot, env.sampleGroundY, materials, glbAssets);
    sceneRoot.add(wRig.root);
    return wRig;
  });
  sceneRoot.updateMatrixWorld(true);

  const worldBoundsPoints: Array<[number, number, number]> = [
    ...env.worldBoundsPoints,
    ...buildingRigs.map(
      (b) =>
        [b.group.position.x, b.group.position.y + b.roofHeight + 0.15, b.group.position.z] as [
          number,
          number,
          number,
        ]
    ),
    ...westieRigs.map((w) => w.getHeadWorldPosition()),
  ];

  const westieHeads = westieRigs.map((w) => ({
    botId: w.botId,
    headPos: w.getHeadWorldPosition(),
  }));

  const occluders = [
    ...env.treeOccluders,
    ...buildingRigs.map((b) => ({
      x: b.group.position.x,
      y: b.group.position.y + Math.min(1.5, b.roofHeight * 0.5),
      z: b.group.position.z,
      r: 1.05,
      ownerBotId: b.botId,
    })),
  ];

  const treeMeshes: Array<InstanceType<typeof THREE.Object3D>> = [];
  env.root.traverse((obj) => {
    if ((obj as InstanceType<typeof THREE.InstancedMesh>).isInstancedMesh) {
      const geo = (obj as InstanceType<typeof THREE.Mesh>).geometry;
      geo.computeBoundingBox();
      const h = geo.boundingBox!.max.y - geo.boundingBox!.min.y;
      if (h > 0.35) treeMeshes.push(obj);
    }
  });

  const raycaster = new THREE.Raycaster();

  for (const [vw, vh] of [
    [1280, 800],
    [420, 820],
  ] as const) {
    const safeRect = computeDefaultOverviewSafeRect(vw, vh, false);
    const pose = fitCameraToSafeRect({
      viewportWidth: vw,
      viewportHeight: vh,
      safeRect,
      worldBoundsPoints,
      westieHeads,
      occluders,
    });

    assert.deepEqual(
      pose.occludedWestieIds,
      [],
      `Expected 0 occluded Westies on ${vw}x${vh}, got ${pose.occludedWestieIds.join(',')}`
    );

    const basis = buildCameraBasis(pose.cameraPos, pose.targetPos, pose.fovDeg, vw / vh);
    for (const pt of worldBoundsPoints) {
      const [px, py] = projectWorldPoint(pt, basis, vw, vh);
      assert.ok(
        px >= 0 && px <= vw && py >= 0 && py <= vh,
        `World bound point ${JSON.stringify(pt)} projected outside ${vw}x${vh}: (${px.toFixed(1)}, ${py.toFixed(1)})`
      );
    }

    if (vw === 420) {
      const xs = env.worldBoundsPoints.map((pt) => projectWorldPoint(pt, basis, vw, vh)[0]);
      const minX = Math.min(...xs);
      const maxX = Math.max(...xs);
      assert.ok(minX >= 10 && maxX <= vw - 10);
    }

    const camOrigin = new THREE.Vector3(...pose.cameraPos);
    for (const wh of westieHeads) {
      const headVec = new THREE.Vector3(...wh.headPos);
      const dir = headVec.clone().sub(camOrigin);
      const dist = dir.length();
      dir.normalize();
      raycaster.set(camOrigin, dir);
      raycaster.near = 0.2;
      raycaster.far = dist - 0.25;

      const treeHits = raycaster.intersectObjects(treeMeshes, true);
      assert.equal(treeHits.length, 0, `Westie ${wh.botId} occluded by tree on ${vw}x${vh}`);

      const otherBuildingGroups = buildingRigs
        .filter((b) => b.botId !== wh.botId)
        .map((b) => b.group);
      const bHits = raycaster
        .intersectObjects(otherBuildingGroups, true)
        .filter(
          (h) =>
            (h.object as InstanceType<typeof THREE.Mesh>).material &&
            ((h.object as InstanceType<typeof THREE.Mesh>).material as InstanceType<
              typeof THREE.Material
            >).visible !== false
        );
      assert.equal(bHits.length, 0, `Westie ${wh.botId} occluded by building on ${vw}x${vh}`);
    }
  }

  // Verify 420x820 narrow focus on central plaza keeps Observatory Spire crown clear of top-bar pills
  const centralBot = NEUTRAL_10_BOTS.find((b) => b.district === 'central')!;
  const spireRig = buildingRigs.find((b) => b.buildingArchetype === 'observatory-spire')!;
  const spireCrown: [number, number, number] = [
    spireRig.group.position.x,
    spireRig.group.position.y + spireRig.roofHeight,
    spireRig.group.position.z,
  ];
  const focusPose = computeFocusFraming(
    [centralBot.position[0], env.sampleGroundY(0, 0.4), centralBot.position[2]],
    420,
    820,
    true,
    { facingAngle: centralBot.facingAngle, observatorySpireCrown: spireCrown }
  );
  const focusBasis = buildCameraBasis(focusPose.cameraPos, focusPose.targetPos, 55.6, 420 / 820);
  const [spirePx, spirePy, spirePz] = projectWorldPoint(spireCrown, focusBasis, 420, 820);
  const collidesTopLeftBrand =
    spirePz >= -1 && spirePz <= 1 && spirePy >= 0 && spirePy <= 58 && spirePx >= 0 && spirePx <= 248;
  assert.equal(collidesTopLeftBrand, false);

  buildingRigs.forEach((b) => b.dispose());
  westieRigs.forEach((w) => w.dispose());
  env.dispose();
  materials.dispose();
});

test('single-event lineage bridges highlight 1 default event, disable background picking, and spawn local historical stele for retired predecessor', async () => {
  const { envMod, bridgesMod } = await loadTestSceneModules();
  const env = envMod.createEnvironmentRig(NEUTRAL_10_BOTS);
  const botsById = new Map(NEUTRAL_10_BOTS.map((b) => [b.id, b]));

  const neutralHandoffs: RawLineageHandoff[] = [
    {
      id: 'handoff-hub-to-workshop',
      kind: 'handoff',
      bridgeType: 'verified-handoff',
      date: '2026-12-24',
      fromBotId: 'hub-central',
      toBotId: 'ridge-workshop',
      causalSource: 'curated',
      title: 'Architecture Spec to Workshop',
      summary: 'Atlas handed off the spec to Forge.',
      before: 'Notes lived in triage.',
      why: 'Dedicated engineering repo keeps builds repeatable.',
      after: 'Forge owns the repository and CI suite.',
      evidence: [],
      rawRef: 'Neutral spec handoff fixture.',
    },
    {
      id: 'handoff-retired-media-merge',
      kind: 'merge',
      bridgeType: 'verified-handoff',
      date: '2026-12-18',
      fromBotId: 'legacy-media-bot',
      toBotId: 'studio-reel',
      fromHistoricalLabel: 'legacy-media-bot (Retired Editor)',
      historicalPredecessor: {
        id: 'legacy-media-bot',
        label: 'legacy-media-bot (Retired Editor)',
        anchorBotId: 'studio-reel',
      },
      causalSource: 'curated',
      title: 'Retired Media Bot Merged into Studio Reel',
      summary: 'Consolidated legacy video scripts into Harbor Soundstage.',
      before: 'Separate retired bot handled raw clips.',
      why: 'Single unified media pipeline reduces duplication.',
      after: 'Studio Reel owns all audio/video workflows.',
      evidence: [
        {
          label: 'Predecessor: legacy-media-bot',
          kind: 'predecessor',
          copyText: 'legacy-media-bot (Retired Editor)',
        },
      ],
      rawRef: 'Neutral retired predecessor fixture.',
    },
  ];

  const { bridges } = buildLineageAndBridges(neutralHandoffs, [], botsById);
  const bridgesRig = bridgesMod.createBridgesSystem();
  bridgesRig.rebuild(
    NEUTRAL_10_BOTS,
    exampleConfig.tags as never,
    exampleConfig.boundaryCards as never,
    bridges,
    env.sampleGroundY
  );

  // Default entry into lineage mode: ONLY 1 bridge visible!
  bridgesRig.update({
    timeSec: 1.0,
    mode: 'lineage',
    activeLensTag: null,
    selectedDate: null,
    focusBotId: null,
    selectedBridgeId: null,
    nightMix: 1.0,
    hoveredPickId: null,
  });

  const visibleDefault = bridgesRig.root.children.filter((c) => c.visible);
  assert.equal(visibleDefault.length, 1);
  assert.ok(bridgesRig.getActivePickableMeshes().length <= 3);

  // Select retired-predecessor merge handoff: verify arc originates from local Historical Stele near `studio-reel`!
  bridgesRig.update({
    timeSec: 1.5,
    mode: 'lineage',
    activeLensTag: null,
    selectedDate: null,
    focusBotId: null,
    selectedBridgeId: 'handoff-retired-media-merge',
    nightMix: 1.0,
    hoveredPickId: null,
  });

  const visibleSelected = bridgesRig.root.children.filter((c) => c.visible);
  assert.equal(visibleSelected.length, 1);
  const activeGroup = visibleSelected[0];
  const steleSubgroup = activeGroup.children.find((ch) => ch.type === 'Group');
  assert.ok(steleSubgroup, 'Retired predecessor handoff must spawn a Historical Predecessor Stele');

  const studioBot = botsById.get('studio-reel')!;
  const distToStudio = Math.hypot(
    steleSubgroup.position.x - studioBot.position[0],
    steleSubgroup.position.z - studioBot.position[2]
  );
  const distToCentral = Math.hypot(steleSubgroup.position.x, steleSubgroup.position.z - 0.4);
  assert.ok(
    distToStudio < 3.5 && distToCentral > 7.5,
    `Historical stele must stand beside studio-reel (distToStudio=${distToStudio.toFixed(2)}, distToCentral=${distToCentral.toFixed(2)})`
  );

  bridgesRig.dispose();
  env.dispose();
});

test('explicit empty lineage or unmappable ID clears highlighting and picking', async () => {
  const { bridgesMod } = await loadTestSceneModules();
  const rig = bridgesMod.createBridgesSystem();
  const s = buildDemoIslandSnapshot();
  rig.rebuild(s.bots.map(b => b.config), s.tags, s.boundaryCards, s.bridges, () => 1);
  const base = { timeSec: 0, mode: 'lineage' as const, activeLensTag: null, selectedDate: null,
    focusBotId: s.bridges[0].toBotId, selectedBridgeId: null, nightMix: 0, hoveredPickId: null };
  rig.update(base);
  assert.ok(rig.getActivePickableMeshes().length);
  for (const change of [{ suppressLineage: true }, { selectedBridgeId: 'unmapped' }]) {
    rig.update({ ...base, ...change });
    assert.equal(rig.getPrimaryActiveBridgeId(), null);
    assert.equal(rig.getActiveConnectedBotIds().size, 0);
    assert.equal(rig.getActivePickableMeshes().length, 0);
    assert.ok(rig.root.children.every(c => !c.visible));
  }
  rig.dispose();
});
test('no route or pick target for text and individual history, one glider on explicit transfer replay', async () => {
  const { bridgesMod } = await loadTestSceneModules();
  const rig = bridgesMod.createBridgesSystem();
  const snap = buildDemoIslandSnapshot();
  const transfer = snap.bridges[0];
  const items = [
    { ...transfer, kind: 'mention' as const, id: 'read' },
    { ...transfer, storyKind: 'decision' as const, id: 'record' },
    transfer,
  ];
  rig.rebuild(snap.bots.map(b => b.config), snap.tags, [], items, () => 0);
  const state = { timeSec: 0, mode: 'lineage' as const, activeLensTag: null, selectedDate: null,
    focusBotId: null, nightMix: 0, hoveredPickId: null };
  for (const selectedBridgeId of ['read', 'record']) {
    rig.update({ ...state, selectedBridgeId });
    assert.equal(rig.getPrimaryActiveBridgeId(), null);
    assert.equal(rig.getActivePickableMeshes().length, 0);
  }
  const replay = { ...state, selectedBridgeId: transfer.id };
  rig.update(replay);
  const paper = rig.root.children.find(g => g.visible)!.children.at(-1)!;
  assert.equal(paper.visible, false);
  rig.update({ ...replay, flight: .1 });
  assert.equal(paper.visible, true);
  const start = paper.position.clone();
  rig.update({ ...replay, flight: .8 });
  assert.ok(paper.position.distanceTo(start) > .2);
  rig.update({ ...replay, flight: .8, reducedMotion: true });
  assert.equal(paper.visible, false);
  rig.update({ ...replay, flight: 1 });
  assert.equal(paper.visible, false);
  rig.dispose();
});
