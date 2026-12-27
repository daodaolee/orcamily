import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type {
  BotConfig,
  BotRuntimeSnapshot,
  CapabilityTag,
  IslandSnapshot,
  ResidentState,
  TagMeta,
} from '../../protocol.ts';
import {
  createProceduralEnvMap,
  createSharedMaterialLibrary,
  type IslandGlbAssets,
  type SharedMaterialLibrary,
} from './assets.ts';
import { createBridgesSystem, type BridgesSystemRig } from './bridges.ts';
import { createCourtyardBuilding, type CourtyardBuildingRig } from './buildings.ts';
import { createEnvironmentRig, type EnvironmentRig } from './environment.ts';
import {
  buildCameraBasis,
  projectWorldPoint,
  computeDefaultOverviewSafeRect,
  computeFocusFraming,
  computeResponsiveFov,
  DAY_PALETTE,
  fitCameraToSafeRect,
  NIGHT_PALETTE,
  type IslandThemeMode,
  type OccluderSphere,
} from './palette.ts';
import { createWestieResident, type WestieResidentRig } from './westies.ts';

import type { IslandViewMode } from '../registry.ts';
import { mountScenePlugins, type IslandScenePlugin } from './plugins.ts';
export type { IslandViewMode } from '../registry.ts';

export interface HoverPayload {
  kind: 'bot' | 'boundary' | 'bridge';
  id: string;
  label: string;
  sublabel?: string;
  state?: ResidentState;
  clientX: number;
  clientY: number;
}

export interface IslandSceneCallbacks {
  onHoverChange: (payload: HoverPayload | null) => void;
  onSelectBot: (botId: string) => void;
  onSelectBoundary: (cardId: string) => void;
  onSelectBridge: (bridgeId: string) => void;
  onClearSelection: () => void;
  onUserInteract?: () => void;
}

type PinProjection = (points: { id: string; x: number; y: number }[]) => void;

export interface IslandSceneController {
  trackResidents: (ids: string[], place: PinProjection) => void;
  replayTransfer: () => void;
  applySnapshot: (snapshot: IslandSnapshot) => void;
  setGlbAssets: (assets: IslandGlbAssets) => void;
  setMode: (mode: IslandViewMode) => void;
  setTheme: (theme: IslandThemeMode, instant?: boolean) => void;
  getTheme: () => IslandThemeMode;
  setLensTag: (tag: CapabilityTag | null) => void;
  setSelectedDate: (date: string | null) => void;
  setLineageFocusBot: (botId: string | null) => void;
  setSelectedBridge: (bridgeId: string | null, filters?: { person: string | null; date: string | null; suppressLineage: boolean; residents?: string[] }) => void;
  setBoundary: (id: string | null) => void;
  setWestieLineup: (enabled: boolean) => void;
  focusBot: (botId: string | null, instant?: boolean) => void;
  resetOverview: (instant?: boolean) => void;
  setCameraPose: (pos: [number, number, number], target: [number, number, number]) => void;
  advance: (seconds: number) => void;
  resize: () => void;
  stats: () => Record<string, unknown>;
  dispose: () => void;
}

function isAncestorVisible(obj: THREE.Object3D | null): boolean {
  let cur: THREE.Object3D | null = obj;
  while (cur) {
    if (!cur.visible) return false;
    cur = cur.parent;
  }
  return true;
}

export function createIslandScene(
  container: HTMLElement,
  callbacks: IslandSceneCallbacks,
  options: {
    plugins?: readonly IslandScenePlugin[];
    manualMode?: boolean;
    initialTheme?: IslandThemeMode;
    glbAssets?: IslandGlbAssets | null;
  } = {}
): IslandSceneController {
  const manualMode = Boolean(options.manualMode);
  let glbAssets: IslandGlbAssets | null = options.glbAssets ?? null;
  let themeMode: IslandThemeMode = options.initialTheme ?? 'day';
  let nightMix = themeMode === 'night' ? 1 : 0;
  let targetNightMix = nightMix;

  let viewMode: IslandViewMode = 'overview';
  let activeLensTag: CapabilityTag | null = null;
  let selectedDate: string | null = null;
  let lineageFocusBotId: string | null = null;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let suppressLineage = false;
  let storyResidents = new Set<string>();
  let flight: { start: number; recipient: string } | undefined;
  let pins: { ids: string[]; place: PinProjection } | undefined;
  const lastProjection = new THREE.Matrix4();
  const projection = new THREE.Matrix4();
  const pinPoint = new THREE.Vector3();
  function projectPins(force = false) {
    if (!pins) return;
    projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    if (!force && projection.equals(lastProjection)) return;
    lastProjection.copy(projection);
    const w = container.clientWidth, h = container.clientHeight;
    pins.place(pins.ids.flatMap(id => {
      const rig = westiesByBot.get(id);
      if (!rig) return [];
      pinPoint.fromArray(rig.getHeadWorldPosition()).applyMatrix4(projection);
      if (Math.abs(pinPoint.z) > 1) return [];
      return [{ id, x: Math.round((1 + pinPoint.x) * w / 2), y: Math.round((1 - pinPoint.y) * h / 2) }];
    }));
  }
  let boundaryMembers = new Set<string>();
  let selectedBridgeId: string | null = null;
  let selectedBotId: string | null = null;
  let hoveredKey: string | null = null;
  let lineupActive = false;
  let simTimeSec = 0;

  let lastInteractionMs = performance.now();
  let isPointerDown = false;
  const markInteract = () => {
    lastInteractionMs = performance.now();
  };

  // Adaptive DPR cap: cap at 1.5x (44% fewer fill pixels vs 2x Retina) & gracefully step down to 1.25x if sustained active frame > 28ms
  const MAX_DPR_CAP = 1.5;
  const FALLBACK_DPR_CAP = 1.25;
  let activeDprCap = MAX_DPR_CAP;
  const getTargetPixelRatio = () => Math.min(window.devicePixelRatio || 1, activeDprCap);

  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    powerPreference: 'high-performance',
    preserveDrawingBuffer: manualMode,
  });
  renderer.setPixelRatio(getTargetPixelRatio());
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  // Static on-demand shadow map: eliminate full-scene shadow pass on steady frames!
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.04;

  let shadowUpdates = 0;
  let lastShadowThemeMix = nightMix;
  const markShadowDirty = () => {
    renderer.shadowMap.needsUpdate = true;
  };
  const renderScene = () => {
    if (renderer.shadowMap.needsUpdate) {
      shadowUpdates++;
    }
    renderer.render(scene, camera);
    projectPins();
  };

  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const bgColor = new THREE.Color(DAY_PALETTE.skyBg);
  const fogColor = new THREE.Color(DAY_PALETTE.fogColor);
  scene.background = bgColor;
  const fog = new THREE.FogExp2(DAY_PALETTE.fogColor, DAY_PALETTE.fogDensity);
  scene.fog = fog;

  // Procedural zero-network PMREM environment map giving brass, reels, & fluted glass crisp sheen
  const procEnvTexture = createProceduralEnvMap(renderer);
  scene.environment = procEnvTexture;

  const sharedMaterials: SharedMaterialLibrary = createSharedMaterialLibrary();

  const initW = Math.max(320, container.clientWidth || window.innerWidth || 800);
  const initH = Math.max(320, container.clientHeight || window.innerHeight || 600);

  const camera = new THREE.PerspectiveCamera(
    computeResponsiveFov(initW, initH),
    initW / initH,
    0.5,
    180
  );
  camera.position.set(16.5, 22.0, 26.5);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.065;
  controls.rotateSpeed = 0.62;
  controls.zoomSpeed = 0.78;
  controls.panSpeed = 0.52;
  controls.minPolarAngle = 0.34;
  controls.maxPolarAngle = 1.24;
  controls.minDistance = 2.2;
  controls.maxDistance = 58;
  controls.target.set(1.0, 0.65, 0.55);
  controls.update();
  controls.addEventListener('change', markInteract);

  // Lighting Setup: Hemisphere + Crisp On-Demand 1536 Directional Sun/Moon + 3 District Warm Night PointLights
  const hemiLight = new THREE.HemisphereLight(
    DAY_PALETTE.hemiSky,
    DAY_PALETTE.hemiGround,
    DAY_PALETTE.hemiIntensity
  );
  scene.add(hemiLight);

  const dirLight = new THREE.DirectionalLight(DAY_PALETTE.sunColor, DAY_PALETTE.sunIntensity);
  dirLight.position.set(...DAY_PALETTE.sunPos);
  dirLight.target.position.set(0.8, 0.5, 0.2);
  scene.add(dirLight.target);
  dirLight.castShadow = true;
  const shadowRes = 1536;
  dirLight.shadow.mapSize.set(shadowRes, shadowRes);
  dirLight.shadow.camera.near = 6;
  dirLight.shadow.camera.far = 58;
  const frustum = 15.8;
  dirLight.shadow.camera.left = -frustum;
  dirLight.shadow.camera.right = frustum;
  dirLight.shadow.camera.top = frustum;
  dirLight.shadow.camera.bottom = -frustum;
  dirLight.shadow.bias = -0.0004;
  dirLight.shadow.normalBias = 0.02;
  scene.add(dirLight);

  const nightPointLights: THREE.PointLight[] = [];
  const nightLightConfigs: Array<{ pos: [number, number, number]; color: number; range: number; mult: number }> = [
    { pos: [0.0, 3.8, 1.4], color: 0xf4ba62, range: 17, mult: 1.15 }, // Central Beacon Plaza & steps
    { pos: [8.8, 3.0, 4.2], color: 0xf2b158, range: 16, mult: 1.0 }, // East Creator Harbor & Studio
    { pos: [0.2, 4.6, -6.2], color: 0xdfb26c, range: 14, mult: 0.72 }, // North Ridge (restrained warm accent keeping cool blue pine separation)
  ];
  for (const cfg of nightLightConfigs) {
    const pl = new THREE.PointLight(cfg.color, 0.0, cfg.range, 1.55);
    pl.position.set(...cfg.pos);
    pl.userData.mult = cfg.mult;
    scene.add(pl);
    nightPointLights.push(pl);
  }

  let envRig: EnvironmentRig | null = null;
  let lastSnapshot: IslandSnapshot | null = null;
  const buildingsByBot = new Map<string, CourtyardBuildingRig>();
  const westiesByBot = new Map<string, WestieResidentRig>();
  const botSnapById = new Map<string, BotRuntimeSnapshot>();
  let tagsById = new Map<CapabilityTag, TagMeta>();
  const bridgesRig: BridgesSystemRig = createBridgesSystem();
  scene.add(bridgesRig.root);
  const plugins = mountScenePlugins(scene, options.plugins);

  const botPickMeshes: THREE.Mesh[] = [];
  let worldBuiltSignature = '';

  let camTween: {
    elapsed: number;
    duration: number;
    fromPos: THREE.Vector3;
    toPos: THREE.Vector3;
    fromTarget: THREE.Vector3;
    toTarget: THREE.Vector3;
  } | null = null;

  function startCameraTween(
    toPos: [number, number, number],
    toTarget: [number, number, number],
    instant = false
  ) {
    markInteract();
    if (instant || manualMode || reducedMotion.matches) {
      camTween = null;
      camera.position.set(...toPos);
      controls.target.set(...toTarget);
      controls.update();
      return;
    }
    camTween = {
      elapsed: 0,
      duration: 0.68,
      fromPos: camera.position.clone(),
      toPos: new THREE.Vector3(...toPos),
      fromTarget: controls.target.clone(),
      toTarget: new THREE.Vector3(...toTarget),
    };
  }

  function collectAllOverviewWorldPoints(): Array<[number, number, number]> {
    const pts: Array<[number, number, number]> = [];
    if (envRig) {
      pts.push(...envRig.worldBoundsPoints);
    }
    for (const [botId, bRig] of buildingsByBot) {
      const p = bRig.group.position;
      pts.push([p.x, p.y + bRig.roofHeight + 0.15, p.z]);
      pts.push([p.x + 1.3, p.y + 0.2, p.z + 1.3]);
      pts.push([p.x - 1.3, p.y + 0.2, p.z - 1.3]);
      const wRig = westiesByBot.get(botId);
      if (wRig) {
        pts.push(wRig.getHeadWorldPosition());
      }
    }
    return pts;
  }

  function collectOccluders(): OccluderSphere[] {
    const list: OccluderSphere[] = [];
    if (envRig) {
      list.push(...envRig.treeOccluders);
    }
    for (const [botId, bRig] of buildingsByBot) {
      const p = bRig.group.position;
      list.push({
        x: p.x,
        y: p.y + Math.min(1.5, bRig.roofHeight * 0.5),
        z: p.z,
        r: 1.05,
        ownerBotId: botId,
      });
    }
    return list;
  }

  function computeOverviewPose(): {
    pos: [number, number, number];
    target: [number, number, number];
  } {
    const w = Math.max(320, container.clientWidth || window.innerWidth || 800);
    const h = Math.max(320, container.clientHeight || window.innerHeight || 600);
    const worldPts = collectAllOverviewWorldPoints();

    if (worldPts.length === 0) {
      return { pos: [16.5, 22.0, 26.5], target: [1.0, 0.65, 0.55] };
    }

    const westieHeads = Array.from(westiesByBot.entries()).map(([botId, wRig]) => ({
      botId,
      headPos: wRig.getHeadWorldPosition(),
    }));
    const card = document.querySelector<HTMLElement>(':is(.floating-card,.roster-popover):not([hidden]):not([inert])');
    const room = computeDefaultOverviewSafeRect(w, h, viewMode !== 'overview', {
      cardWidth: card?.offsetWidth, cardHeight: card?.offsetHeight,
      person: !!lineageFocusBotId, touch: matchMedia('(pointer: coarse)').matches,
    });
    // Keep orbit and picking in the same projection. Fit the scene first, then
    // move its optical center into the space beside (or below) the event card.
    const safeRect = computeDefaultOverviewSafeRect(w, h, viewMode !== 'overview');
    const fitted = fitCameraToSafeRect({
      viewportWidth: w,
      viewportHeight: h,
      safeRect,
      worldBoundsPoints: worldPts,
      westieHeads,
      occluders: collectOccluders(),
    });
    if (card || viewMode !== 'overview') {
      // Fit the actual projected island, not the empty sky around it in a tall sidebar.
      const target = new THREE.Vector3(...fitted.targetPos);
      const eye = new THREE.Vector3(...fitted.cameraPos).sub(target)
        .clampLength(controls.minDistance, controls.maxDistance).add(target);
      const basis = buildCameraBasis(eye.toArray(), fitted.targetPos, fitted.fovDeg, w / h);
      let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
      for (const point of worldPts) {
        const [x, y] = projectWorldPoint(point, basis, w, h);
        left = Math.min(left, x);
        right = Math.max(right, x);
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
      }
      const dock = document.querySelector<HTMLElement>('.bottom-dock:not([hidden])');
      if (dock) room.bottom = getComputedStyle(dock).visibility === 'hidden'
        ? h - 24 : Math.min(room.bottom, dock.offsetTop - 12);
      // A deliberately expanded page can occupy the reading area, but must
      // never produce a negative viewport or send the scene off screen.
      if (room.bottom - room.top < 48) room.top = 64;
      const scale = Math.min(1, (room.right - room.left) / (right - left),
        Math.max(48, room.bottom - room.top) / (bottom - top));
      camera.setViewOffset(w * scale, h * scale,
        ((left + right) * scale - room.left - room.right) / 2,
        ((top + bottom) * scale - room.top - room.bottom) / 2, w, h);
    } else camera.clearViewOffset();
    return { pos: fitted.cameraPos, target: fitted.targetPos };
  }

  function syncLensDecorations() {
    const tagMeta = activeLensTag ? tagsById.get(activeLensTag) : undefined;
    const hexColor = new THREE.Color(
      nightMix > 0.5 ? tagMeta?.nightColor ?? '#8FA9C4' : tagMeta?.dayColor ?? '#235B4B'
    );

    for (const [botId, bRig] of buildingsByBot) {
      const snap = botSnapById.get(botId);
      const matchesLens =
        viewMode === 'lens' &&
        activeLensTag !== null &&
        Boolean(snap?.config.tags.includes(activeLensTag));

      bRig.lensHalo.visible = matchesLens;
      bRig.lensPennant.visible = matchesLens;
      if (matchesLens) {
        bRig.lensHaloMat.color.copy(hexColor);
        bRig.lensPennantMat.color.copy(hexColor);
      }
    }
  }

  const cTmpA = new THREE.Color();
  const cTmpB = new THREE.Color();
  const cShallow = new THREE.Color();
  const cDeep = new THREE.Color();
  const cFoam = new THREE.Color();
  const cHorizon = new THREE.Color();
  const cZenith = new THREE.Color();
  const sunDirVec = new THREE.Vector3();

  function updateThemeColorsForMix(mix: number) {
    cShallow.setHex(DAY_PALETTE.seaShallow).lerp(cTmpB.setHex(NIGHT_PALETTE.seaShallow), mix);
    cDeep.setHex(DAY_PALETTE.seaDeep).lerp(cTmpB.setHex(NIGHT_PALETTE.seaDeep), mix);
    cFoam.setHex(DAY_PALETTE.foamColor).lerp(cTmpB.setHex(NIGHT_PALETTE.foamColor), mix);
    cHorizon.setHex(DAY_PALETTE.fogColor).lerp(cTmpB.setHex(NIGHT_PALETTE.fogColor), mix);
    cZenith.setHex(DAY_PALETTE.skyZenith).lerp(cTmpB.setHex(NIGHT_PALETTE.skyZenith), mix);
    sunDirVec.copy(dirLight.position).normalize();
  }

  function applyAtmosphereMix(mix: number) {
    // Staggered natural day-to-night progression (Astra §5.3):
    // Phase 1 (0..0.75): Sky & sun shift; Phase 2 (0.15..0.85): Ambient cools & beacon lights;
    // Phase 3 (0.3..1.0): Harbor reflections & courtyard lights bloom.
    const skyShift = THREE.MathUtils.smoothstep(mix, 0.0, 0.85);
    const lightShift = THREE.MathUtils.smoothstep(mix, 0.12, 0.96);

    cTmpA.setHex(DAY_PALETTE.skyBg);
    cTmpB.setHex(NIGHT_PALETTE.skyBg);
    bgColor.lerpColors(cTmpA, cTmpB, skyShift);

    cTmpA.setHex(DAY_PALETTE.fogColor);
    cTmpB.setHex(NIGHT_PALETTE.fogColor);
    fogColor.lerpColors(cTmpA, cTmpB, skyShift);
    fog.color.copy(fogColor);
    fog.density = THREE.MathUtils.lerp(DAY_PALETTE.fogDensity, NIGHT_PALETTE.fogDensity, skyShift);

    cTmpA.setHex(DAY_PALETTE.sunColor);
    cTmpB.setHex(NIGHT_PALETTE.sunColor);
    dirLight.color.lerpColors(cTmpA, cTmpB, skyShift);
    dirLight.intensity = THREE.MathUtils.lerp(
      DAY_PALETTE.sunIntensity,
      NIGHT_PALETTE.sunIntensity,
      skyShift
    );
    dirLight.position.set(
      THREE.MathUtils.lerp(DAY_PALETTE.sunPos[0], NIGHT_PALETTE.sunPos[0], skyShift),
      THREE.MathUtils.lerp(DAY_PALETTE.sunPos[1], NIGHT_PALETTE.sunPos[1], skyShift),
      THREE.MathUtils.lerp(DAY_PALETTE.sunPos[2], NIGHT_PALETTE.sunPos[2], skyShift)
    );

    cTmpA.setHex(DAY_PALETTE.hemiSky);
    cTmpB.setHex(NIGHT_PALETTE.hemiSky);
    hemiLight.color.lerpColors(cTmpA, cTmpB, lightShift);

    cTmpA.setHex(DAY_PALETTE.hemiGround);
    cTmpB.setHex(NIGHT_PALETTE.hemiGround);
    hemiLight.groundColor.lerpColors(cTmpA, cTmpB, lightShift);
    hemiLight.intensity = THREE.MathUtils.lerp(
      DAY_PALETTE.hemiIntensity,
      NIGHT_PALETTE.hemiIntensity,
      lightShift
    );

    scene.environmentIntensity = THREE.MathUtils.lerp(0.92, 0.42, lightShift);
    sharedMaterials.setNightMix(lightShift);

    const ptInt = THREE.MathUtils.lerp(
      DAY_PALETTE.pointLightIntensity,
      NIGHT_PALETTE.pointLightIntensity,
      lightShift
    );
    for (const pl of nightPointLights) {
      pl.intensity = ptInt * ((pl.userData.mult as number) ?? 1.0);
    }

    updateThemeColorsForMix(skyShift);

    if (envRig) {
      cTmpA.setHex(DAY_PALETTE.cloudColor);
      cTmpB.setHex(NIGHT_PALETTE.cloudColor);
      const cloudOp = THREE.MathUtils.lerp(
        DAY_PALETTE.cloudOpacity,
        NIGHT_PALETTE.cloudOpacity,
        skyShift
      );
      for (const cm of envRig.cloudMaterials) {
        cm.color.lerpColors(cTmpA, cTmpB, skyShift);
        cm.opacity = cloudOp;
      }
      envRig.oceanSky.update({
        timeSec: simTimeSec,
        nightMix: mix,
        shallowColor: cShallow,
        deepColor: cDeep,
        foamColor: cFoam,
        horizonColor: cHorizon,
        zenithColor: cZenith,
        sunDir: sunDirVec,
      });
    }
  }

  function tearDownWorld() {
    if (envRig) {
      scene.remove(envRig.root);
      envRig.dispose();
      envRig = null;
    }
    for (const b of buildingsByBot.values()) {
      scene.remove(b.group);
      b.dispose();
    }
    for (const w of westiesByBot.values()) {
      scene.remove(w.root);
      w.dispose();
    }
    buildingsByBot.clear();
    westiesByBot.clear();
    botPickMeshes.length = 0;
  }

  function computeWorldSignature(bots: BotConfig[]): string {
    const glbFlag = Boolean(glbAssets?.loaded);
    const botsSig = bots
      .map(
        (b) =>
          `${b.id}:${b.building}:${b.prop}:${b.position[0].toFixed(2)},${b.position[1].toFixed(2)},${b.position[2].toFixed(2)}:${b.facingAngle.toFixed(2)}`
      )
      .join(';');
    return `${glbFlag}|${botsSig}`;
  }

  function buildWorldGeometry(bots: BotConfig[]) {
    tearDownWorld();

    envRig = createEnvironmentRig(bots, sharedMaterials.contactShadowMap);
    scene.add(envRig.root);

    const maxBotR = bots.reduce(
      (m, b) => Math.max(m, Math.hypot(b.position[0], b.position[2])),
      0
    );
    controls.maxDistance = maxBotR > 11.6 ? Math.max(58, maxBotR * 4.8) : 58;

    for (const bot of bots) {
      const groundY = Math.max(0.42, envRig.sampleGroundY(bot.position[0], bot.position[2]));
      const bRig = createCourtyardBuilding(
        bot,
        groundY,
        sharedMaterials,
        envRig.sampleGroundY,
        glbAssets
      );
      buildingsByBot.set(bot.id, bRig);
      scene.add(bRig.group);
      botPickMeshes.push(bRig.hitMesh);

      const wRig = createWestieResident(bot, envRig.sampleGroundY, sharedMaterials, glbAssets);
      westiesByBot.set(bot.id, wRig);
      scene.add(wRig.root);
      botPickMeshes.push(wRig.hitMesh);
    }

    worldBuiltSignature = computeWorldSignature(bots);

    // Immediate theme sync so booting directly in night mode applies ocean/cloud/building lights on frame 0!
    applyAtmosphereMix(nightMix);
    lastShadowThemeMix = nightMix;
    markShadowDirty();

    if (!selectedBotId && !camTween && !lineupActive) {
      const { pos, target } = computeOverviewPose();
      camera.position.set(...pos);
      controls.target.set(...target);
      controls.update();
    }
  }

  let lastMilestoneSig = '';
  function syncBeaconMilestones(snapshot: IslandSnapshot) {
    let beaconRig: CourtyardBuildingRig | undefined;
    for (const bRig of buildingsByBot.values()) {
      if (bRig.syncMilestones) {
        beaconRig = bRig;
        break;
      }
    }
    if (!beaconRig?.syncMilestones) return;
    // Collect unique milestone provenance nodes across the island sorted newest-first
    const seen = new Set<string>();
    const milestoneNodes = snapshot.bots
      .flatMap((b) => b.provenance)
      .filter((p) => {
        if (seen.has(p.id)) return false;
        seen.add(p.id);
        return p.kind === 'milestone' || p.kind === 'merge';
      })
      .sort((a, b) => b.date.localeCompare(a.date));
    const sig = milestoneNodes.slice(0, 7).map((n) => n.id).join('|');
    if (sig !== lastMilestoneSig) {
      lastMilestoneSig = sig;
      beaconRig.syncMilestones(milestoneNodes);
      markShadowDirty();
    }
  }

  function applySnapshot(snapshot: IslandSnapshot) {
    lastSnapshot = snapshot;
    tagsById = new Map(snapshot.tags.map((t) => [t.id, t]));
    botSnapById.clear();
    for (const bs of snapshot.bots) {
      botSnapById.set(bs.config.id, bs);
    }

    const botConfigs = snapshot.bots.map((b) => b.config);
    const wantedSig = computeWorldSignature(botConfigs);
    if (worldBuiltSignature !== wantedSig) {
      lastMilestoneSig = '';
      if (selectedBotId && !botSnapById.has(selectedBotId)) {
        selectedBotId = null;
      }
      buildWorldGeometry(botConfigs);
    }

    syncBeaconMilestones(snapshot);

    if (envRig) {
      bridgesRig.rebuild(
        botConfigs,
        snapshot.tags,
        snapshot.boundaryCards,
        snapshot.bridges,
        envRig.sampleGroundY
      );
    }
    syncLensDecorations();
    stepSimulation(0);

    if (manualMode) {
      renderScene();
    }
  }

  function stepSimulation(dt: number) {
    simTimeSec += dt;

    // Smooth ~1.35s natural theme transition
    if (Math.abs(targetNightMix - nightMix) > 0.0005) {
      markInteract();
      const alpha = dt <= 0 ? 1 : Math.min(1, dt * 2.2);
      nightMix = THREE.MathUtils.lerp(nightMix, targetNightMix, alpha);
      applyAtmosphereMix(nightMix);
      syncLensDecorations();
      if (Math.abs(nightMix - lastShadowThemeMix) >= 0.08 || Math.abs(targetNightMix - nightMix) <= 0.002) {
        lastShadowThemeMix = nightMix;
        markShadowDirty();
      }
    } else if (dt === 0) {
      applyAtmosphereMix(nightMix);
    } else {
      updateThemeColorsForMix(nightMix);
    }

    if (camTween) {
      markInteract();
      camTween.elapsed += dt;
      const u = Math.min(1, camTween.elapsed / camTween.duration);
      const ease = 1 - Math.pow(1 - u, 3);
      camera.position.lerpVectors(camTween.fromPos, camTween.toPos, ease);
      controls.target.lerpVectors(camTween.fromTarget, camTween.toTarget, ease);
      if (u >= 1) {
        camTween = null;
      }
    }

    const maxClamp = controls.maxDistance > 58 ? Math.max(18.5, controls.maxDistance * 0.35) : 13.5;
    controls.target.x = THREE.MathUtils.clamp(controls.target.x, -maxClamp, maxClamp);
    controls.target.z = THREE.MathUtils.clamp(controls.target.z, -maxClamp, maxClamp);
    controls.target.y = THREE.MathUtils.clamp(controls.target.y, -1.2, 4.5);
    controls.update();

    plugins?.update(dt, { mode: viewMode, nightMix, reducedMotion: reducedMotion.matches });
    envRig?.update(simTimeSec, nightMix, {
      shallowColor: cShallow,
      deepColor: cDeep,
      foamColor: cFoam,
      horizonColor: cHorizon,
      zenithColor: cZenith,
      sunDir: sunDirVec,
    });

    if (flight && (reducedMotion.matches || simTimeSec - flight.start > 1.85)) flight = undefined;
    const progress = flight ? (simTimeSec - flight.start) / 1.2 : undefined;
    // Update bridges FIRST so activeConnectedBotIds is up-to-date for courtyard dimming!
    bridgesRig.update({
      timeSec: simTimeSec,
      mode: viewMode,
      activeLensTag,
      selectedDate,
      focusBotId: lineageFocusBotId,
      selectedBridgeId,
      suppressLineage,
      flight: progress,
      reducedMotion: reducedMotion.matches,
      nightMix,
      hoveredPickId: hoveredKey,
    });

    const connectedLineageBots = bridgesRig.getActiveConnectedBotIds();

    for (const [botId, bRig] of buildingsByBot) {
      const snap = botSnapById.get(botId);
      const state: ResidentState = snap?.state ?? 'idle';

      let dimmed = false;
      if (viewMode === 'lens' && activeLensTag) {
        dimmed = !snap?.config.tags.includes(activeLensTag);
      } else if (viewMode === 'lineage' && connectedLineageBots.size > 0) {
        dimmed = !connectedLineageBots.has(botId);
      }

      const inStory = viewMode === 'lineage' && storyResidents.has(botId);
      if (storyResidents.size && viewMode === 'lineage') dimmed = !inStory;
      const arrived = flight?.recipient === botId && progress !== undefined && progress >= 1;
      const isHovered = hoveredKey === botId;
      const isSelected = selectedBotId === botId;
      bRig.hoverRingMat.color.setHex(nightMix > 0.5 ? 0xd8b374 : 0x235b4b);
      const emphasis = inStory || (viewMode === 'lens' && !!activeLensTag && !dimmed);
      bRig.update(simTimeSec, dt, state, nightMix, dimmed && !isSelected,
        isHovered || isSelected || arrived || (inStory && suppressLineage) || boundaryMembers.has(botId));

      westiesByBot.get(botId)?.update({
        timeSec: simTimeSec,
        dt,
        state: lineupActive ? 'idle' : state,
        dimmed: !lineupActive && dimmed && !isSelected,
        hovered: isHovered || emphasis,
        selected: isSelected || arrived,
        reducedMotion: reducedMotion.matches,
        cameraWorldPos: camera.position,
      });
    }
  }

  // === Raycasting & Pointer Interactions ===
  const raycaster = new THREE.Raycaster();
  const pointerNdc = new THREE.Vector2();
  let pointerDownPos: { x: number; y: number } | null = null;

  function pickAtClient(clientX: number, clientY: number): HoverPayload | null {
    const rect = renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;

    pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointerNdc, camera);

    // 1. Check ONLY active visible Lens Overlap Arcs / Active Single-Event Lineage Bridge!
    if (viewMode === 'lens' || viewMode === 'lineage') {
      const activeArcMeshes = bridgesRig
        .getActivePickableMeshes()
        .filter((m) => isAncestorVisible(m));
      const arcHits = raycaster.intersectObjects(activeArcMeshes, false);
      if (arcHits.length > 0) {
        const ud = arcHits[0].object.userData;
        if (ud.pickKind === 'boundary') {
          return {
            kind: 'boundary',
            id: String(ud.cardId),
            label: String(ud.title),
            clientX,
            clientY,
          };
        }
        if (ud.pickKind === 'bridge') {
          return {
            kind: 'bridge',
            id: String(ud.bridgeId),
            label: String(ud.title),
            clientX,
            clientY,
          };
        }
      }
    }

    // 2. Check Courtyard & Westie hit volumes
    const visibleBotMeshes = botPickMeshes.filter((m) => isAncestorVisible(m));
    const botHits = raycaster.intersectObjects(visibleBotMeshes, false);
    if (botHits.length > 0) {
      const botId = String(botHits[0].object.userData.botId);
      const snap = botSnapById.get(botId);
      if (snap) {
        return {
          kind: 'bot',
          id: botId,
          label: snap.config.name,
          sublabel: snap.stateLabel,
          state: snap.state,
          clientX,
          clientY,
        };
      }
    }

    return null;
  }

  const onPointerMove = (ev: PointerEvent) => {
    markInteract();
    const hit = pickAtClient(ev.clientX, ev.clientY);
    hoveredKey = hit ? hit.id : null;
    renderer.domElement.style.cursor = hit ? 'pointer' : 'grab';
    callbacks.onHoverChange(hit);
  };

  const onPointerDown = (ev: PointerEvent) => {
    isPointerDown = true;
    markInteract();
    pointerDownPos = { x: ev.clientX, y: ev.clientY };
    camTween = null;
    callbacks.onUserInteract?.();
  };

  const onPointerUp = (ev: PointerEvent) => {
    isPointerDown = false;
    markInteract();
    if (!pointerDownPos) return;
    const moved = Math.hypot(ev.clientX - pointerDownPos.x, ev.clientY - pointerDownPos.y);
    pointerDownPos = null;
    if (moved > 5.5) return;

    const hit = pickAtClient(ev.clientX, ev.clientY);
    if (!hit) {
      callbacks.onClearSelection();
      return;
    }
    if (hit.kind === 'bot') {
      callbacks.onSelectBot(hit.id);
    } else if (hit.kind === 'boundary') {
      callbacks.onSelectBoundary(hit.id);
    } else if (hit.kind === 'bridge') {
      selectedBridgeId = hit.id;
      markShadowDirty();
      callbacks.onSelectBridge(hit.id);
    }
  };

  const onPointerLeave = () => {
    isPointerDown = false;
    hoveredKey = null;
    callbacks.onHoverChange(null);
  };

  const onWheel = () => {
    markInteract();
  };

  renderer.domElement.addEventListener('pointermove', onPointerMove);
  renderer.domElement.addEventListener('pointerdown', onPointerDown);
  renderer.domElement.addEventListener('pointerup', onPointerUp);
  renderer.domElement.addEventListener('pointerleave', onPointerLeave);
  renderer.domElement.addEventListener('wheel', onWheel, { passive: true });

  function measureDrawerRect(): { width: number; height: number } | null {
    const drawerEl = document.getElementById('courtyard-drawer');
    if (!drawerEl || drawerEl.getAttribute('data-open') !== 'true') return null;
    const r = drawerEl.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return null;
    return { width: drawerEl.offsetWidth, height: drawerEl.offsetHeight };
  }

  function resize() {
    const w = Math.max(240, container.clientWidth || window.innerWidth || 800);
    const h = Math.max(240, container.clientHeight || window.innerHeight || 600);
    camera.fov = computeResponsiveFov(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(getTargetPixelRatio());
    renderer.setSize(w, h, false);

    if (selectedBotId) {
      focusBot(selectedBotId, true);
    } else if (!camTween && !lineupActive) {
      const { pos, target } = computeOverviewPose();
      camera.position.set(...pos);
      controls.target.set(...target);
      controls.update();
    }

    if (manualMode) {
      renderScene();
    }
  }

  function focusBot(botId: string | null, instant = false) {
    selectedBotId = botId;
    // A route is meaningful on the map. In close-up it can cut across the
    // resident's face, so hide its parent (also checked by the raycaster).
    bridgesRig.root.visible = !botId;
    if (botId) flight = undefined;
    if (!botId) {
      const { pos, target } = computeOverviewPose();
      startCameraTween(pos, target, instant);
      if (manualMode) renderScene();
      return;
    }
    const snap = botSnapById.get(botId);
    if (!snap) return;

    const w = Math.max(320, container.clientWidth || window.innerWidth || 800);
    const h = Math.max(320, container.clientHeight || window.innerHeight || 600);
    const groundY = envRig
      ? Math.max(0.42, envRig.sampleGroundY(snap.config.position[0], snap.config.position[2]))
      : snap.config.position[1];

    let spireRig: CourtyardBuildingRig | undefined;
    for (const bRig of buildingsByBot.values()) {
      if (bRig.buildingArchetype === 'observatory-spire') {
        spireRig = bRig;
        break;
      }
    }
    const spireCrown: [number, number, number] = spireRig
      ? [
          spireRig.group.position.x,
          spireRig.group.position.y + spireRig.roofHeight,
          spireRig.group.position.z,
        ]
      : [-2.9, 7.1, -6.7];

    // HUD commits drawer dimensions before focusing.
    const drawerRect = measureDrawerRect();
    camera.clearViewOffset();
    // Keep the orbit centered on the courtyard even when the drawer takes half the width.
    if (w >= 620 && drawerRect) {
      const usable = w - drawerRect.width - 16;
      const scale = Math.min(1, usable * 1.55 / h, h / (h + 56));
      const centerY = h / 2 + Math.min(40, h * .07);
      camera.setViewOffset(w * scale, h * scale, (w * scale - usable) / 2,
        h * scale / 2 - centerY, w, h);
    }
    const { cameraPos, targetPos } = computeFocusFraming(
      [snap.config.position[0], groundY, snap.config.position[2]],
      w,
      h,
      w < 620,
      {
        facingAngle: snap.config.facingAngle,
        drawerRect,
        observatorySpireCrown: spireCrown,
      }
    );
    if (w < 620 && drawerRect) {
      // OrbitControls clamps the actual target. Frame the visible Westie and
      // roof in the space between the buttons and the measured page.
      targetPos[1] = THREE.MathUtils.clamp(targetPos[1], -1.2, 4.5);
      const basis = buildCameraBasis(cameraPos, targetPos, camera.fov, w / h);
      const head = westiesByBot.get(botId)?.getHeadWorldPosition();
      const roof = buildingsByBot.get(botId)?.roofHeight ?? 3;
      const [x, , z] = snap.config.position;
      const top = projectWorldPoint([x, groundY + roof, z], basis, w, h)[1];
      const foot = projectWorldPoint(head ? [head[0], groundY - .22, head[2]] : [x, groundY, z], basis, w, h)[1];
      const free = Math.max(68, h - drawerRect.height - 93);
      const scale = Math.min(1, free / Math.max(1, foot - top));
      camera.setViewOffset(w * scale, h * scale, w * (scale - 1) / 2,
        (foot + top) * scale / 2 - (68 + free / 2), w, h);
    }
    startCameraTween(cameraPos, targetPos, instant);
    markShadowDirty();
    if (manualMode) renderScene();
  }

  /**
   * Stages all active live Blender Westie residents + props into a sunny plaza gallery lineup
   * for close-up visual inspection, restoring exact gate stations when false.
   */
  function setWestieLineup(enabled: boolean) {
    lineupActive = enabled;
    const orderedIds = Array.from(westiesByBot.keys());

    for (const bRig of buildingsByBot.values()) {
      bRig.group.visible = !enabled;
    }

    if (enabled) {
      const basePlazaY = envRig ? envRig.sampleGroundY(0, 0.4) : 1.64;
      const perRow = Math.min(5, Math.max(1, orderedIds.length));
      orderedIds.forEach((id, idx) => {
        const wRig = westiesByBot.get(id);
        if (!wRig) return;
        const row = Math.floor(idx / perRow);
        const col = idx % perRow;
        const rowCount = Math.min(perRow, orderedIds.length - row * perRow);
        const lx = (col - (rowCount - 1) * 0.5) * 0.96;
        const lz = 0.4 + (row - 0.5) * 1.15;
        const ly = row === 0 ? basePlazaY + 0.46 : basePlazaY;
        wRig.root.position.set(lx, ly, lz);
        wRig.root.rotation.y = 0.0;
      });
      camTween = null;
      camera.fov = 30;
      camera.updateProjectionMatrix();
      camera.position.set(0.0, basePlazaY + 2.22, 6.95);
      controls.target.set(0.0, basePlazaY + 0.72, 0.35);
      controls.update();
    } else {
      for (const wRig of westiesByBot.values()) {
        wRig.root.position.copy(wRig.homePosition);
        wRig.root.rotation.y = wRig.homeRotationY;
      }
      resize();
    }

    stepSimulation(0);
    markShadowDirty();
    if (manualMode) renderScene();
  }

  resize();
  applyAtmosphereMix(nightMix);

  const resizeObserver = new ResizeObserver(() => resize());
  resizeObserver.observe(container);

  // Observe drawer height changes dynamically (Astra §4.2)
  let drawerObserver: ResizeObserver | null = null;
  const attachDrawerObserver = () => {
    const drawerEl = document.getElementById('courtyard-drawer');
    if (drawerEl && !drawerObserver) {
      drawerObserver = new ResizeObserver(() => {
        if (selectedBotId && drawerEl.getAttribute('data-open') === 'true') {
          focusBot(selectedBotId, manualMode);
        }
      });
      drawerObserver.observe(drawerEl);
    }
  };
  queueMicrotask(attachDrawerObserver);

  // Adaptive RAF Loop: 60fps active interaction/hover/transitions -> 30fps smooth idle (~1.5s) -> 0fps completely paused when hidden!
  let rafId = 0;
  let lastRenderMs = performance.now();
  let wasPrevFrameActive = false;
  let warmupFramesRemaining = 12;
  let slowActiveFrames = 0;
  let activeFrameEmaMs = 16.6;
  let disposed = false;

  function loop(nowMs: number) {
    if (disposed || manualMode) {
      rafId = 0;
      return;
    }
    if (document.hidden) {
      rafId = 0;
      wasPrevFrameActive = false;
      return;
    }

    rafId = requestAnimationFrame(loop);

    const idleMs = nowMs - lastInteractionMs;
    const isTransitioning =
      camTween !== null || Math.abs(targetNightMix - nightMix) > 0.001;
    const isActive = isTransitioning || isPointerDown || hoveredKey !== null || idleMs < 1500;
    const minIntervalMs = isActive ? 0 : 32; // 60fps active, ~30fps smooth idle

    const elapsedMs = nowMs - lastRenderMs;
    if (elapsedMs < minIntervalMs) return;

    // Monitor sustained active frame time (> 28ms) after initial shader/GLB warmup to gracefully step DPR cap 1.5 -> 1.25
    if (warmupFramesRemaining > 0) {
      warmupFramesRemaining--;
    } else if (isActive && wasPrevFrameActive) {
      const clampedMs = Math.min(60, elapsedMs);
      activeFrameEmaMs = activeFrameEmaMs * 0.88 + clampedMs * 0.12;
      if (clampedMs > 28) {
        slowActiveFrames++;
      } else {
        slowActiveFrames = Math.max(0, slowActiveFrames - 1);
      }
      if (
        activeDprCap > FALLBACK_DPR_CAP &&
        (window.devicePixelRatio || 1) > FALLBACK_DPR_CAP &&
        slowActiveFrames >= 18 &&
        activeFrameEmaMs > 28
      ) {
        activeDprCap = FALLBACK_DPR_CAP;
        renderer.setPixelRatio(getTargetPixelRatio());
        slowActiveFrames = 0;
      }
    } else if (!isActive) {
      slowActiveFrames = 0;
    }
    wasPrevFrameActive = isActive;

    const dt = Math.min(0.08, Math.max(0.001, elapsedMs / 1000));
    lastRenderMs = nowMs;
    stepSimulation(dt);
    renderScene();
  }

  const onVisibilityChange = () => {
    if (disposed || manualMode) return;
    if (document.hidden) {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      wasPrevFrameActive = false;
    } else if (!rafId) {
      lastRenderMs = performance.now();
      slowActiveFrames = 0;
      markInteract();
      rafId = requestAnimationFrame(loop);
    }
  };
  document.addEventListener('visibilitychange', onVisibilityChange);

  if (!manualMode && !document.hidden) {
    rafId = requestAnimationFrame(loop);
  }

  return {
    applySnapshot,
    setGlbAssets(assets: IslandGlbAssets) {
      glbAssets = assets;
      warmupFramesRemaining = 12;
      slowActiveFrames = 0;
      activeFrameEmaMs = 16.6;
      if (lastSnapshot) {
        applySnapshot(lastSnapshot);
      }
      markShadowDirty();
    },
    trackResidents(ids, place) {
      pins = ids.length ? { ids, place } : undefined;
      projectPins(true);
    },
    replayTransfer() {
      const active = bridgesRig.getPrimaryActiveBridgeId();
      const story = lastSnapshot?.bridges.find(b => b.id === active);
      if (!story || reducedMotion.matches) return;
      flight = { start: simTimeSec, recipient: story.toBotId };
      markInteract();
    },
    setMode(mode) {
      flight = undefined;
      storyResidents.clear();
      markInteract();
      viewMode = mode;
      if (mode !== 'lens') {
        activeLensTag = null;
        boundaryMembers.clear();
      }
      suppressLineage = false;
      if (mode !== 'lineage') {
        selectedDate = null;
        lineageFocusBotId = null;
        selectedBridgeId = null;
      }
      syncLensDecorations();
      markShadowDirty();
      stepSimulation(0);
      if (manualMode) renderScene();
    },
    setTheme(nextTheme, instant = false) {
      markInteract();
      themeMode = nextTheme;
      targetNightMix = nextTheme === 'night' ? 1 : 0;
      if (instant || manualMode || reducedMotion.matches) {
        nightMix = targetNightMix;
        applyAtmosphereMix(nightMix);
        syncLensDecorations();
        lastShadowThemeMix = nightMix;
        markShadowDirty();
        stepSimulation(0);
        if (manualMode) renderScene();
      }
    },
    getTheme() {
      return themeMode;
    },
    setLensTag(tag) {
      markInteract();
      activeLensTag = tag;
      syncLensDecorations();
      markShadowDirty();
      stepSimulation(0);
      if (manualMode) renderScene();
    },
    setSelectedDate(date) {
      markInteract();
      selectedDate = date;
      selectedBridgeId = null;
      markShadowDirty();
      stepSimulation(0);
      if (manualMode) renderScene();
    },
    setLineageFocusBot(botId) {
      markInteract();
      lineageFocusBotId = botId;
      selectedBridgeId = null;
      markShadowDirty();
      stepSimulation(0);
      if (manualMode) renderScene();
    },
    setBoundary(id) {
      boundaryMembers = new Set(lastSnapshot?.boundaryCards.find(c => c.id === id)?.botIds);
    },
    setSelectedBridge(bridgeId, filters) {
      if (bridgeId !== selectedBridgeId || !bridgeId) flight = undefined;
      storyResidents = new Set(filters?.residents);
      suppressLineage = filters?.suppressLineage ?? false;
      if (filters) {
        lineageFocusBotId = filters.person;
        selectedDate = filters.date;
      }
      markInteract();
      selectedBridgeId = bridgeId;
      markShadowDirty();
      stepSimulation(0);
      if (manualMode) renderScene();
    },
    setWestieLineup,
    focusBot,
    resetOverview(instant = false) {
      selectedBotId = null;
      bridgesRig.root.visible = true;
      lineageFocusBotId = null;
      selectedBridgeId = null;
      if (lineupActive) {
        setWestieLineup(false);
      }
      const { pos, target } = computeOverviewPose();
      startCameraTween(pos, target, instant);
      markShadowDirty();
      stepSimulation(0);
      if (manualMode) renderScene();
    },
    setCameraPose(pos, target) {
      camera.clearViewOffset();
      markInteract();
      camTween = null;
      camera.position.set(...pos);
      controls.target.set(...target);
      controls.update();
      stepSimulation(0);
      if (manualMode) renderScene();
    },
    advance(seconds: number) {
      const steps = Math.max(1, Math.ceil(Math.abs(seconds) / (1 / 30)));
      const stepDt = seconds / steps;
      for (let i = 0; i < steps; i++) {
        stepSimulation(stepDt);
      }
      renderScene();
    },
    resize,
    stats() {
      const buildingsGlbCount = Array.from(buildingsByBot.values()).filter((b) => b.usedGlb).length;
      const westieGlbCount = Array.from(westiesByBot.values()).filter((w) => w.usedGlb).length;
      const westieLodCount = Array.from(westiesByBot.values()).filter((w) => w.isUsingLod()).length;
      const westieMeshTotal = Array.from(westiesByBot.values()).reduce(
        (acc, w) => acc + w.visibleMeshCount,
        0
      );
      return {
        mode: viewMode,
        theme: themeMode,
        nightMix: Number(nightMix.toFixed(3)),
        selectedBotId,
        selectedBridgeId,
        primaryActiveBridgeId: bridgesRig.getPrimaryActiveBridgeId(),
        replayProgress: flight ? Math.min(1, (simTimeSec - flight.start) / 1.2) : null,
        storyResidents: Array.from(storyResidents),
        activePickableBridgeMeshes: bridgesRig.root.visible ? bridgesRig.getActivePickableMeshes().length : 0,
        activeLensTag,
        selectedDate,
        botCount: buildingsByBot.size,
        glbLoaded: Boolean(glbAssets?.loaded),
        glbError: glbAssets?.error ?? null,
        glbTriangles: glbAssets?.triangleCounts ?? null,
        buildingsUsingGlb: buildingsGlbCount,
        studioAvUsingGlb: Array.from(buildingsByBot.values()).some(
          (b) => b.buildingArchetype === 'soundstage' && b.usedGlb
        ),
        westiesUsingGlb: westieGlbCount,
        westieLodCount,
        westieTotalVisibleMeshes: westieMeshTotal,
        terrain: envRig?.terrainStats ?? null,
        drawCalls: renderer.info.render.calls,
        triangles: renderer.info.render.triangles,
        memoryGeometries: renderer.info.memory.geometries,
        memoryTextures: renderer.info.memory.textures,
        pixelRatio: Number(renderer.getPixelRatio().toFixed(2)),
        shadowMapRes: shadowRes,
        shadowAutoUpdate: renderer.shadowMap.autoUpdate,
        shadowUpdates,
        cameraFov: Number(camera.fov.toFixed(2)),
        cameraPos: camera.position.toArray().map((n) => Number(n.toFixed(2))),
        targetPos: controls.target.toArray().map((n) => Number(n.toFixed(2))),
      };
    },
    dispose() {
      disposed = true;
      if (rafId) cancelAnimationFrame(rafId);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      resizeObserver.disconnect();
      drawerObserver?.disconnect();
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('pointerleave', onPointerLeave);
      renderer.domElement.removeEventListener('wheel', onWheel);
      tearDownWorld();
      plugins?.dispose();
      bridgesRig.dispose();
      sharedMaterials.dispose();
      procEnvTexture.dispose();
      controls.dispose();
      renderer.dispose();
    },
  };
}
