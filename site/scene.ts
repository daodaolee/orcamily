import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { BuildingArchetype } from '../src/protocol.ts';
import {
  BUILDING_GLB_NODE_BY_ARCHETYPE,
  createProceduralEnvMap,
  createSharedMaterialLibrary,
  type IslandGlbAssets,
  type SharedMaterialLibrary,
} from '../src/panel/scene/assets.ts';
import { createCourtyardBuilding, type CourtyardBuildingRig } from '../src/panel/scene/buildings.ts';
import { createEnvironmentRig, type EnvironmentRig } from '../src/panel/scene/environment.ts';
import {
  computeResponsiveFov,
  DAY_PALETTE,
  fitCameraToSafeRect,
  NIGHT_PALETTE,
  type IslandThemeMode,
} from '../src/panel/scene/palette.ts';
import { createWestieResident, type WestieResidentRig } from '../src/panel/scene/westies.ts';
import {
  DEMO_BOT_CONFIGS,
  DEMO_HANDOFFS,
  DEMO_RESIDENTS,
  type SiteTool,
} from './copy.ts';

export interface ProjectedStamp {
  id: string;
  kind: 'resident' | 'handoff';
  x: number;
  y: number;
  visible: boolean;
}

export interface SceneCallbacks {
  onFirstFrameReady: () => void;
  onDropImpact: (index: number) => void;
  onPetWestie: (ev: { botId: string; combo: number; isSpin: boolean; screenX: number; screenY: number }) => void;
  onSelectCourtyard: (ev: { botId: string; screenX: number; screenY: number } | null) => void;
  onBuoyToggleTheme: () => void;
  onPassOriginChange: (botId: string | null) => void;
  onGliderLaunch: (fromId: string, toId: string) => void;
  onGliderLand: (ev: { fromId: string; toId: string; screenX: number; screenY: number }) => void;
  onLensProjections: (stamps: ProjectedStamp[], lens: { cx: number; cy: number; r: number }) => void;
  onCourtyardAnchorUpdate: (ev: { botId: string; screenX: number; screenY: number } | null) => void;
  onContextLost: () => void;
}

export interface LandingSceneController {
  setTheme: (theme: IslandThemeMode, instant?: boolean) => void;
  getTheme: () => IslandThemeMode;
  setTool: (tool: SiteTool) => void;
  getTool: () => SiteTool;
  launchDemoGlider: () => void;
  launchGliderBetween: (fromId: string, toId: string) => void;
  clearSelectedCourtyard: () => void;
  getLensGeometry: () => { cx: number; cy: number; r: number };
  getCourtyardScreenPoint: (botId: string) => { x: number; y: number } | null;
  getWestieScreenPoint: (botId: string) => { x: number; y: number } | null;
  getBuoyScreenPoint: () => { x: number; y: number } | null;
  getDebugMetrics: () => Record<string, unknown>;
  resize: () => void;
  dispose: () => void;
}

interface DropAnimState {
  botId: string;
  index: number;
  delay: number;
  elapsed: number;
  landed: boolean;
  ripple: THREE.Mesh;
  rippleMat: THREE.MeshBasicMaterial;
  baseY: number;
  westieBaseY: number;
}

interface ActiveGliderFlight {
  fromId: string;
  toId: string;
  curve: THREE.QuadraticBezierCurve3;
  progress: number;
  duration: number;
  mesh: THREE.Mesh;
  trail: THREE.Mesh;
  trailMat: THREE.MeshBasicMaterial;
  group: THREE.Group;
}

interface PetAnimState {
  hopTimer: number;
  spinTimer: number;
  combo: number;
  lastTapSec: number;
}

interface LandingFlashState {
  botId: string;
  timer: number;
  ring: THREE.Mesh;
  ringMat: THREE.MeshBasicMaterial;
}

const STENCIL_EQUAL_PARAMS = {
  stencilWrite: true,
  stencilFunc: THREE.EqualStencilFunc,
  stencilRef: 1,
  stencilFail: THREE.KeepStencilOp,
  stencilZFail: THREE.KeepStencilOp,
  stencilZPass: THREE.KeepStencilOp,
};

function createOrigamiGliderMesh(): THREE.Mesh {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(
      [
        0, 0, 0.78, -0.58, 0.17, -0.5, -0.11, 0.03, -0.25,
        0, 0, 0.78, 0.58, 0.17, -0.5, 0.11, 0.03, -0.25,
        0, 0, 0.78, -0.11, 0.03, -0.25, 0, -0.22, -0.42,
        0, 0, 0.78, 0.11, 0.03, -0.25, 0, -0.22, -0.42,
      ],
      3
    )
  );
  const cols = [0xffe07d, 0xee9232, 0x266c5b, 0x17423a].flatMap((hex) =>
    Array(3).fill(new THREE.Color(hex).toArray()).flat()
  );
  geo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  geo.computeVertexNormals();
  return new THREE.Mesh(
    geo,
    new THREE.MeshBasicMaterial({
      vertexColors: true,
      side: THREE.DoubleSide,
      toneMapped: false,
    })
  );
}

function makeArcCurve(
  a: [number, number, number],
  b: [number, number, number],
  sampleGroundY: (x: number, z: number) => number,
  lift = 1.6
): THREE.QuadraticBezierCurve3 {
  const ay = Math.max(a[1], sampleGroundY(a[0], a[2])) + 1.45;
  const by = Math.max(b[1], sampleGroundY(b[0], b[2])) + 1.45;
  const dist = Math.hypot(b[0] - a[0], b[2] - a[2]);
  const midX = (a[0] + b[0]) * 0.5;
  const midZ = (a[2] + b[2]) * 0.5;
  const apexY = Math.max(ay, by, sampleGroundY(midX, midZ) + 1.3) + Math.min(4.0, lift + dist * 0.24);
  return new THREE.QuadraticBezierCurve3(
    new THREE.Vector3(a[0], ay, a[2]),
    new THREE.Vector3(midX, apexY, midZ),
    new THREE.Vector3(b[0], by, b[2])
  );
}

async function loadLandingGlbAssets(materials: SharedMaterialLibrary): Promise<IslandGlbAssets> {
  const loader = new GLTFLoader();
  const texLoader = new THREE.TextureLoader();

  const loadGlb = async (name: string) => (await loader.loadAsync(`./models/${name}`)).scene;
  const loadTex = (name: string, srgb: boolean) =>
    new Promise<THREE.Texture | null>((resolve) => {
      texLoader.load(
        `./models/${name}`,
        (t) => {
          t.flipY = false;
          t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
          t.anisotropy = 4;
          t.needsUpdate = true;
          resolve(t);
        },
        undefined,
        () => resolve(null)
      );
    });

  const [westieLod, propsScene, studioAv, bldgNorth, bldgMid, bldgSouth, albedoTex, ormTex] =
    await Promise.all([
      loadGlb('westie-lod.glb'),
      loadGlb('westie-props.glb'),
      loadGlb('studio-av.glb'),
      loadGlb('buildings-north.glb'),
      loadGlb('buildings-mid.glb'),
      loadGlb('buildings-south.glb'),
      loadTex('westie-albedo.jpg', true),
      loadTex('westie-orm.jpg', false),
    ]);

  if (albedoTex) {
    materials.westieFur.map = albedoTex;
    materials.westieFur.emissiveMap = albedoTex;
    materials.westieFur.vertexColors = false;
    materials.westieFur.userData.hydratedFromGlb = true;
  }
  if (ormTex) {
    materials.westieFur.roughnessMap = ormTex;
    materials.westieFur.roughness = 1.0;
    ormTex.channel = 0;
    materials.westieFur.aoMap = ormTex;
    materials.westieFur.aoMapIntensity = 0.56;
  }
  materials.westieFur.needsUpdate = true;

  const westieProps = new Map<string, THREE.Object3D>();
  propsScene.traverse((o) => {
    if (o.name && o.name.startsWith('prop_')) westieProps.set(o.name, o);
  });

  const buildings = new Map<string, THREE.Object3D>();
  const bldgRe = /^bldg_bot(?:-\d+)?$/;
  for (const sc of [bldgNorth, bldgMid, bldgSouth]) {
    sc.traverse((o) => {
      if (o.name && bldgRe.test(o.name) && !(o as THREE.Mesh).isMesh) {
        buildings.set(o.name, o);
      }
    });
  }

  const buildingsByArchetype = new Map<BuildingArchetype, THREE.Object3D>();
  for (const [arch, nodeName] of Object.entries(BUILDING_GLB_NODE_BY_ARCHETYPE) as Array<
    [Exclude<BuildingArchetype, 'soundstage'>, string]
  >) {
    const found = buildings.get(nodeName);
    if (found) buildingsByArchetype.set(arch, found);
  }
  buildingsByArchetype.set('soundstage', studioAv);

  return {
    loaded: true,
    error: null,
    westieBase: westieLod,
    westieLod,
    westieProps,
    studioAv,
    buildings,
    buildingsByArchetype,
    triangleCounts: {
      westieBase: 0,
      westieLod: 0,
      westieProps: 0,
      studioAv: 0,
      buildingsNorth: 0,
      buildingsMid: 0,
      buildingsSouth: 0,
    },
  };
}

function createLighthouseBeamCone(length: number, radius: number): {
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
} {
  const geo = new THREE.ConeGeometry(radius, length, 24, 1, true);
  // Tip at origin, cone opens along +Z
  geo.translate(0, -length * 0.5, 0);
  geo.rotateX(-Math.PI * 0.5);

  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uOpacity: { value: 0 },
      uColor: { value: new THREE.Color(0xffd786) },
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vNormalV;
      varying vec3 vViewPos;
      void main() {
        vUv = uv;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vViewPos = -mv.xyz;
        vNormalV = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: `
      uniform float uOpacity;
      uniform vec3 uColor;
      varying vec2 vUv;
      varying vec3 vNormalV;
      varying vec3 vViewPos;
      void main() {
        float along = smoothstep(0.0, 0.14, 1.0 - vUv.y) * pow(vUv.y, 1.45);
        float edge = pow(abs(dot(normalize(vNormalV), normalize(vViewPos))), 1.35);
        float a = along * edge * uOpacity;
        gl_FragColor = vec4(uColor, a);
      }
    `,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = 8;
  return { mesh, mat };
}

function createInteractiveBuoy(): {
  group: THREE.Group;
  hitMesh: THREE.Mesh;
  beaconMat: THREE.MeshStandardMaterial;
  haloMat: THREE.MeshBasicMaterial;
  splashRing: THREE.Mesh;
  splashMat: THREE.MeshBasicMaterial;
} {
  const group = new THREE.Group();
  group.position.set(-6.8, 0.04, 11.6);

  const redMat = new THREE.MeshStandardMaterial({ color: 0xd05737, roughness: 0.62, flatShading: true });
  const creamMat = new THREE.MeshStandardMaterial({ color: 0xf7eed8, roughness: 0.72, flatShading: true });
  const brassMat = new THREE.MeshStandardMaterial({
    color: 0xd8b168,
    roughness: 0.35,
    metalness: 0.68,
    flatShading: true,
  });
  const beaconMat = new THREE.MeshStandardMaterial({
    color: 0xffdf90,
    emissive: 0xffb848,
    emissiveIntensity: 0.45,
    roughness: 0.25,
    flatShading: true,
  });

  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.52, 0.36, 7), redMat);
  base.position.y = 0.16;
  base.castShadow = true;

  const stripe = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.4, 0.24, 7), creamMat);
  stripe.position.y = 0.44;
  stripe.castShadow = true;

  const cone = new THREE.Mesh(new THREE.ConeGeometry(0.3, 0.4, 7), redMat);
  cone.position.y = 0.75;
  cone.castShadow = true;

  const cage = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 0.26, 6), brassMat);
  cage.position.y = 1.04;

  const lantern = new THREE.Mesh(new THREE.OctahedronGeometry(0.16, 0), beaconMat);
  lantern.position.y = 1.24;

  const haloMat = new THREE.MeshBasicMaterial({
    color: 0xf8faf4,
    transparent: true,
    opacity: 0.55,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const halo = new THREE.Mesh(new THREE.RingGeometry(0.56, 0.72, 20), haloMat);
  halo.rotation.x = -Math.PI / 2;
  halo.position.y = 0.04;

  const splashMat = new THREE.MeshBasicMaterial({
    color: 0xfff8e6,
    transparent: true,
    opacity: 0,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const splashRing = new THREE.Mesh(new THREE.RingGeometry(0.58, 0.84, 24), splashMat);
  splashRing.rotation.x = -Math.PI / 2;
  splashRing.position.y = 0.05;

  const hitMesh = new THREE.Mesh(
    new THREE.SphereGeometry(1.15, 8, 6),
    new THREE.MeshBasicMaterial({ visible: false })
  );
  hitMesh.position.y = 0.65;
  hitMesh.userData = { pickKind: 'buoy' };

  group.add(base, stripe, cone, cage, lantern, halo, splashRing, hitMesh);
  return { group, hitMesh, beaconMat, haloMat, splashRing, splashMat };
}

export function createLandingScene(
  container: HTMLElement,
  callbacks: SceneCallbacks
): LandingSceneController {
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let themeMode: IslandThemeMode = 'day';
  let nightMix = 0;
  let targetNightMix = 0;
  let activeTool: SiteTool = 'explore';
  let lensBlend = 0;
  let selectedCourtyardId: string | null = null;
  let passOriginId: string | null = null;
  let demoFlightIdx = 0;
  let disposed = false;
  let assetsLoaded = false;
  let firstFrameNotified = false;
  let simTime = 0;

  // Frame-rate tracking for QA metrics
  let frameCount = 0;
  let fpsEstimate = 60;
  let lastFpsSampleMs = performance.now();

  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    stencil: true,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  renderer.autoClear = false;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  container.appendChild(renderer.domElement);

  const onContextLostHandler = (ev: Event) => {
    ev.preventDefault();
    callbacks.onContextLost();
  };
  renderer.domElement.addEventListener('webglcontextlost', onContextLostHandler);

  const scene = new THREE.Scene();
  const bgColor = new THREE.Color(DAY_PALETTE.skyBg);
  const fogColor = new THREE.Color(DAY_PALETTE.fogColor);
  scene.background = bgColor;
  const fog = new THREE.FogExp2(DAY_PALETTE.fogColor, DAY_PALETTE.fogDensity);
  scene.fog = fog;
  scene.environment = createProceduralEnvMap(renderer);
  scene.environmentIntensity = 0.92;

  const sharedMaterials = createSharedMaterialLibrary();

  const initW = Math.max(320, container.clientWidth || window.innerWidth);
  const initH = Math.max(320, container.clientHeight || window.innerHeight);
  const camera = new THREE.PerspectiveCamera(computeResponsiveFov(initW, initH), initW / initH, 0.5, 180);
  camera.position.set(16.5, 22.0, 26.5);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.068;
  controls.rotateSpeed = 0.64;
  controls.zoomSpeed = 0.78;
  controls.enablePan = true;
  controls.panSpeed = 0.5;
  controls.minPolarAngle = 0.36;
  controls.maxPolarAngle = 1.2;
  controls.minDistance = 8.5;
  controls.maxDistance = 48;
  controls.target.set(0.8, 0.7, 0.4);
  controls.update();

  // Lights
  const hemiLight = new THREE.HemisphereLight(DAY_PALETTE.hemiSky, DAY_PALETTE.hemiGround, DAY_PALETTE.hemiIntensity);
  scene.add(hemiLight);

  const dirLight = new THREE.DirectionalLight(DAY_PALETTE.sunColor, DAY_PALETTE.sunIntensity);
  dirLight.position.set(...DAY_PALETTE.sunPos);
  dirLight.target.position.set(0.6, 0.4, 0.2);
  scene.add(dirLight.target);
  dirLight.castShadow = true;
  dirLight.shadow.mapSize.set(1536, 1536);
  dirLight.shadow.camera.near = 6;
  dirLight.shadow.camera.far = 58;
  dirLight.shadow.camera.left = -15.8;
  dirLight.shadow.camera.right = 15.8;
  dirLight.shadow.camera.top = 15.8;
  dirLight.shadow.camera.bottom = -15.8;
  dirLight.shadow.bias = -0.0004;
  dirLight.shadow.normalBias = 0.02;
  scene.add(dirLight);

  const nightLights: Array<{ light: THREE.PointLight; mult: number }> = [
    { pos: [0.0, 3.8, 1.4] as [number, number, number], color: 0xf4ba62, range: 17, mult: 1.15 },
    { pos: [8.4, 3.0, 3.2] as [number, number, number], color: 0xf2b158, range: 16, mult: 1.0 },
    { pos: [-2.4, 4.6, -6.2] as [number, number, number], color: 0xe6ba70, range: 15, mult: 0.82 },
  ].map((cfg) => {
    const light = new THREE.PointLight(cfg.color, 0, cfg.range, 1.6);
    light.position.set(...cfg.pos);
    scene.add(light);
    return { light, mult: cfg.mult };
  });

  // Authentic sculpted archipelago terrain + ocean shader + jetty + seagulls + buoys + fireflies
  const bots = [...DEMO_BOT_CONFIGS];
  const envRig: EnvironmentRig = createEnvironmentRig(bots, sharedMaterials.contactShadowMap);
  scene.add(envRig.root);

  // Interactive Harbor Buoy (clicking flips Day <-> Night!)
  const buoy = createInteractiveBuoy();
  scene.add(buoy.group);
  let buoySplashTimer = 0;

  // Volumetric Night Lighthouse Sweep Beams (Observatory Spire + Central Beacon Plaza)
  const spireBeamPivot = new THREE.Group();
  spireBeamPivot.position.set(-2.9, 6.72, -6.7);
  const spireBeamA = createLighthouseBeamCone(21, 3.1);
  spireBeamA.mesh.rotation.x = 0.24;
  const spireBeamB = createLighthouseBeamCone(18, 2.5);
  spireBeamB.mesh.rotation.y = Math.PI;
  spireBeamB.mesh.rotation.x = 0.24;
  spireBeamPivot.add(spireBeamA.mesh, spireBeamB.mesh);
  scene.add(spireBeamPivot);

  const plazaBeamPivot = new THREE.Group();
  plazaBeamPivot.position.set(0.0, 4.82, 0.4);
  const plazaBeam = createLighthouseBeamCone(14, 2.2);
  plazaBeam.mesh.rotation.x = 0.26;
  plazaBeamPivot.add(plazaBeam.mesh);
  scene.add(plazaBeamPivot);

  // Dynamic entity containers
  const buildingsByBot = new Map<string, CourtyardBuildingRig>();
  const westiesByBot = new Map<string, WestieResidentRig>();
  const dropAnims: DropAnimState[] = [];
  const petAnims = new Map<string, PetAnimState>();
  const landingFlashes = new Map<string, LandingFlashState>();
  const activeFlights: ActiveGliderFlight[] = [];
  const gliderRoot = new THREE.Group();
  scene.add(gliderRoot);

  // Pass mode drag/aim preview arc
  const passPreviewGroup = new THREE.Group();
  passPreviewGroup.visible = false;
  scene.add(passPreviewGroup);
  const previewBeads: THREE.Mesh[] = [];
  const previewBeadGeo = new THREE.SphereGeometry(0.11, 8, 6);
  const previewBeadMat = new THREE.MeshBasicMaterial({ color: 0xffd570, toneMapped: false });
  for (let i = 0; i < 18; i++) {
    const bead = new THREE.Mesh(previewBeadGeo, previewBeadMat);
    passPreviewGroup.add(bead);
    previewBeads.push(bead);
  }
  const previewTargetRing = new THREE.Mesh(
    new THREE.RingGeometry(1.75, 2.15, 28),
    new THREE.MeshBasicMaterial({
      color: 0xffd878,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
  );
  previewTargetRing.rotation.x = -Math.PI / 2;
  passPreviewGroup.add(previewTargetRing);

  // =========================================================================
  // TRUE WEBGL STENCIL-MASKED BRASS SPYGLASS BLUEPRINT PASS
  // =========================================================================
  const stencilScene = new THREE.Scene();
  const stencilCamera = new THREE.OrthographicCamera(0, 1, 1, 0, -10, 10);
  const stencilCircleMat = new THREE.MeshBasicMaterial({
    colorWrite: false,
    depthWrite: false,
    side: THREE.DoubleSide,
    stencilWrite: true,
    stencilRef: 1,
    stencilFunc: THREE.AlwaysStencilFunc,
    stencilZPass: THREE.ReplaceStencilOp,
  });
  const stencilMaskMesh = new THREE.Mesh(new THREE.CircleGeometry(1, 64), stencilCircleMat);
  stencilMaskMesh.position.z = -1;
  stencilScene.add(stencilMaskMesh);

  const blueprintScene = new THREE.Scene();
  // Fullscreen blueprint backdrop quad drawn at far depth inside stencil circle
  const bpBackdropMat = new THREE.ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    ...STENCIL_EQUAL_PARAMS,
    uniforms: {
      uNightMix: { value: 0 },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = vec4(position.xy, 0.9999, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uNightMix;
      varying vec2 vUv;
      void main() {
        vec3 centerCol = mix(vec3(0.055, 0.215, 0.245), vec3(0.035, 0.125, 0.19), uNightMix);
        vec3 edgeCol = mix(vec3(0.025, 0.12, 0.155), vec3(0.015, 0.065, 0.12), uNightMix);
        float d = length(vUv - 0.5) * 1.45;
        gl_FragColor = vec4(mix(centerCol, edgeCol, clamp(d, 0.0, 1.0)), 1.0);
      }
    `,
  });
  const bpBackdrop = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), bpBackdropMat);
  bpBackdrop.frustumCulled = false;
  bpBackdrop.renderOrder = -100;
  blueprintScene.add(bpBackdrop);

  // Subtle architectural drafting grid on the sea plane inside blueprint view
  const bpGrid = new THREE.GridHelper(36, 24, 0x3b8e84, 0x1d4f52);
  bpGrid.position.y = 0.04;
  const bpGridMats = Array.isArray(bpGrid.material) ? bpGrid.material : [bpGrid.material];
  for (const gm of bpGridMats) {
    Object.assign(gm, STENCIL_EQUAL_PARAMS, { transparent: true, opacity: 0.42 });
  }
  blueprintScene.add(bpGrid);

  const bpDynamicRoot = new THREE.Group();
  blueprintScene.add(bpDynamicRoot);
  const bpArcBeads: Array<{ curve: THREE.QuadraticBezierCurve3; mesh: THREE.Mesh; phase: number }> = [];
  const bpHaloRings: Array<{ ring: THREE.Mesh; mat: THREE.MeshBasicMaterial; phase: number }> = [];

  function buildBlueprintOverlay() {
    // 1. Terrain blueprint wireframe shell + contour lines
    envRig.terrainGroup.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh || !mesh.geometry) return;
      mesh.updateWorldMatrix(true, false);
      const solidMat = new THREE.MeshBasicMaterial({
        color: 0x103338,
        transparent: true,
        opacity: 0.84,
        polygonOffset: true,
        polygonOffsetFactor: 1,
        polygonOffsetUnits: 1,
        ...STENCIL_EQUAL_PARAMS,
      });
      const solid = new THREE.Mesh(mesh.geometry, solidMat);
      solid.applyMatrix4(mesh.matrixWorld);
      bpDynamicRoot.add(solid);

      const edgesGeo = new THREE.EdgesGeometry(mesh.geometry, 18);
      const edgeMat = new THREE.LineBasicMaterial({
        color: 0x56c8b6,
        transparent: true,
        opacity: 0.48,
        ...STENCIL_EQUAL_PARAMS,
      });
      const lines = new THREE.LineSegments(edgesGeo, edgeMat);
      lines.applyMatrix4(mesh.matrixWorld);
      bpDynamicRoot.add(lines);
    });

    // 2. Crisp architectural wireframes + glowing role boundary halos for all 5 courtyards
    const resMap = new Map(DEMO_RESIDENTS.map((r) => [r.id, r]));
    for (const bot of bots) {
      const rig = buildingsByBot.get(bot.id);
      const meta = resMap.get(bot.id);
      const roleHex = new THREE.Color(meta?.roleColorNight ?? '#79d4a6');
      if (rig) {
        rig.group.updateWorldMatrix(true, true);
        rig.group.traverse((obj) => {
          const mesh = obj as THREE.Mesh;
          if (!mesh.isMesh || !mesh.geometry || !mesh.visible) return;
          if (mesh === rig.hitMesh || mesh === rig.hoverRing || mesh === rig.lensHalo || mesh === rig.attentionRing) {
            return;
          }
          if (rig.smokePuffs.includes(mesh)) return;
          // Skip flat ground contact shadow quads
          if (mesh.geometry.type === 'PlaneGeometry') return;

          const fillMat = new THREE.MeshBasicMaterial({
            color: 0x153e42,
            transparent: true,
            opacity: 0.86,
            polygonOffset: true,
            polygonOffsetFactor: 1,
            polygonOffsetUnits: 1,
            ...STENCIL_EQUAL_PARAMS,
          });
          const fillMesh = new THREE.Mesh(mesh.geometry, fillMat);
          fillMesh.applyMatrix4(mesh.matrixWorld);
          bpDynamicRoot.add(fillMesh);

          const eGeo = new THREE.EdgesGeometry(mesh.geometry, 24);
          const eMat = new THREE.LineBasicMaterial({
            color: 0xffdc88,
            transparent: true,
            opacity: 0.92,
            ...STENCIL_EQUAL_PARAMS,
          });
          const eLines = new THREE.LineSegments(eGeo, eMat);
          eLines.applyMatrix4(mesh.matrixWorld);
          bpDynamicRoot.add(eLines);
        });
      }

      // Concentric glowing role boundary halos
      const gy = envRig.sampleGroundY(bot.position[0], bot.position[2]) + 0.09;
      for (let k = 0; k < 2; k++) {
        const innerR = k === 0 ? 2.15 : 2.75;
        const outerR = k === 0 ? 2.38 : 2.86;
        const mat = new THREE.MeshBasicMaterial({
          color: k === 0 ? roleHex : 0xffd584,
          transparent: true,
          opacity: k === 0 ? 0.88 : 0.45,
          side: THREE.DoubleSide,
          depthWrite: false,
          ...STENCIL_EQUAL_PARAMS,
        });
        const ring = new THREE.Mesh(new THREE.RingGeometry(innerR, outerR, 36), mat);
        ring.rotation.x = -Math.PI / 2;
        ring.position.set(bot.position[0], gy + k * 0.02, bot.position[2]);
        bpDynamicRoot.add(ring);
        bpHaloRings.push({ ring, mat, phase: bot.position[0] * 0.4 + k * 1.4 });
      }
    }

    // 3. Animated dashed lineage handoff arcs inside the blueprint spyglass
    const botById = new Map(bots.map((b) => [b.id, b]));
    DEMO_HANDOFFS.forEach((handoff, idx) => {
      const from = botById.get(handoff.fromId);
      const to = botById.get(handoff.toId);
      if (!from || !to) return;
      const curve = makeArcCurve(from.position, to.position, envRig.sampleGroundY, 1.9);
      const pts = curve.getPoints(48);
      const lineGeo = new THREE.BufferGeometry().setFromPoints(pts);
      const lineMat = new THREE.LineDashedMaterial({
        color: idx === 1 ? 0x86f0d8 : 0xffd57a,
        dashSize: 0.46,
        gapSize: 0.24,
        transparent: true,
        opacity: 0.94,
        ...STENCIL_EQUAL_PARAMS,
      });
      const dashedLine = new THREE.Line(lineGeo, lineMat);
      dashedLine.computeLineDistances();
      bpDynamicRoot.add(dashedLine);

      // 2 glowing traveling pulse diamonds per handoff arc
      for (let b = 0; b < 2; b++) {
        const beadMat = new THREE.MeshBasicMaterial({
          color: idx === 1 ? 0xaafae6 : 0xffe49c,
          ...STENCIL_EQUAL_PARAMS,
        });
        const bead = new THREE.Mesh(new THREE.OctahedronGeometry(0.18, 0), beadMat);
        bpDynamicRoot.add(bead);
        bpArcBeads.push({ curve, mesh: bead, phase: idx * 0.31 + b * 0.5 });
      }
    });
  }

  function computeLensGeometry(): { cx: number; cy: number; r: number } {
    const w = container.clientWidth || window.innerWidth;
    const h = container.clientHeight || window.innerHeight;
    const isMobile = w <= 680;
    const r = isMobile
      ? Math.round(Math.min(w * 0.39, h * 0.24, 152))
      : Math.round(Math.min(w * 0.23, h * 0.33, 215));
    const cx = Math.round(w * 0.5);
    const cy = Math.round(h * (isMobile ? 0.44 : 0.48));
    return { cx, cy, r };
  }

  function frameOverviewCamera() {
    const w = Math.max(320, container.clientWidth || window.innerWidth);
    const h = Math.max(320, container.clientHeight || window.innerHeight);
    const isMobile = w <= 680;
    const safeRect = {
      left: isMobile ? 12 : Math.round(w * 0.08),
      right: w - (isMobile ? 12 : Math.round(w * 0.08)),
      top: isMobile ? 68 : 74,
      bottom: h - (isMobile ? 168 : 112),
    };
    const pose = fitCameraToSafeRect({
      viewportWidth: w,
      viewportHeight: h,
      safeRect,
      worldBoundsPoints: envRig.worldBoundsPoints,
    });
    camera.fov = pose.fovDeg;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    camera.position.set(...pose.cameraPos);
    controls.target.set(...pose.targetPos);
    controls.update();
  }

  function projectToScreen(worldPos: THREE.Vector3): { x: number; y: number; visible: boolean } {
    const w = container.clientWidth || window.innerWidth;
    const h = container.clientHeight || window.innerHeight;
    const p = worldPos.clone().project(camera);
    const visible = p.z >= -1 && p.z <= 1;
    return {
      x: (p.x * 0.5 + 0.5) * w,
      y: (-p.y * 0.5 + 0.5) * h,
      visible,
    };
  }

  function mountEntities(glb: IslandGlbAssets) {
    const resById = new Map(DEMO_RESIDENTS.map((r) => [r.id, r]));
    bots.forEach((bot, idx) => {
      const gy = envRig.sampleGroundY(bot.position[0], bot.position[2]);
      const bldg = createCourtyardBuilding(bot, gy, sharedMaterials, envRig.sampleGroundY, glb);
      const westie = createWestieResident(bot, envRig.sampleGroundY, sharedMaterials, glb);

      // Townscaper drop-in ripple ring
      const rippleMat = new THREE.MeshBasicMaterial({
        color: 0xeffaf4,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const ripple = new THREE.Mesh(new THREE.RingGeometry(1.4, 1.9, 28), rippleMat);
      ripple.rotation.x = -Math.PI / 2;
      ripple.position.set(bot.position[0], gy + 0.08, bot.position[2]);
      ripple.visible = false;
      ripple.userData.dropRippleBotId = bot.id;
      scene.add(ripple);

      // Landing lantern celebration ring
      const flashMat = new THREE.MeshBasicMaterial({
        color: 0xffd578,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const flashRing = new THREE.Mesh(new THREE.RingGeometry(1.85, 2.38, 32), flashMat);
      flashRing.rotation.x = -Math.PI / 2;
      flashRing.position.set(bot.position[0], gy + 0.1, bot.position[2]);
      flashRing.visible = false;
      scene.add(flashRing);
      landingFlashes.set(bot.id, { botId: bot.id, timer: 0, ring: flashRing, ringMat: flashMat });

      scene.add(bldg.group, westie.root);
      buildingsByBot.set(bot.id, bldg);
      westiesByBot.set(bot.id, westie);
      petAnims.set(bot.id, { hopTimer: 0, spinTimer: 0, combo: 0, lastTapSec: -10 });

      const meta = resById.get(bot.id);
      bldg.update(0, 0, meta?.state ?? 'idle', nightMix, false, false);
    });

    // Bake blueprint overlay while all buildings sit at exact rest transforms (y = gy, scale = 1)
    buildBlueprintOverlay();

    // Now start Townscaper drop-in entrance from above!
    if (!reducedMotion.matches) {
      bots.forEach((bot, idx) => {
        const gy = envRig.sampleGroundY(bot.position[0], bot.position[2]);
        const bldg = buildingsByBot.get(bot.id);
        const westie = westiesByBot.get(bot.id);
        const ripple = scene.children.find(
          (c) => c.userData?.dropRippleBotId === bot.id
        ) as THREE.Mesh | undefined;
        if (!bldg || !westie || !ripple) return;
        bldg.group.position.y = gy + 3.4;
        bldg.group.scale.set(0.86, 1.14, 0.86);
        westie.root.position.y = westie.homePosition.y + 3.4;
        westie.root.scale.set(0.85, 1.15, 0.85);
        dropAnims.push({
          botId: bot.id,
          index: idx,
          delay: 0.08 + idx * 0.095,
          elapsed: 0,
          landed: false,
          ripple,
          rippleMat: ripple.material as THREE.MeshBasicMaterial,
          baseY: gy,
          westieBaseY: westie.homePosition.y,
        });
      });
    }

    assetsLoaded = true;
    renderer.shadowMap.needsUpdate = true;
  }

  function launchGliderBetween(fromId: string, toId: string) {
    if (fromId === toId) return;
    const fromBot = bots.find((b) => b.id === fromId);
    const toBot = bots.find((b) => b.id === toId);
    if (!fromBot || !toBot) return;

    const curve = makeArcCurve(fromBot.position, toBot.position, envRig.sampleGroundY, 2.2);
    const group = new THREE.Group();
    const trailMat = new THREE.MeshBasicMaterial({
      color: themeMode === 'night' ? 0xffd584 : 0xffe28a,
      transparent: true,
      opacity: 0.86,
      toneMapped: false,
    });
    const trail = new THREE.Mesh(new THREE.TubeGeometry(curve, 36, 0.068, 6, false), trailMat);
    const mesh = createOrigamiGliderMesh();
    mesh.scale.setScalar(1.48);
    group.add(trail, mesh);
    gliderRoot.add(group);

    activeFlights.push({
      fromId,
      toId,
      curve,
      progress: 0,
      duration: reducedMotion.matches ? 0.35 : 1.22,
      mesh,
      trail,
      trailMat,
      group,
    });
    callbacks.onGliderLaunch(fromId, toId);
  }

  function launchDemoGlider() {
    const link = DEMO_HANDOFFS[demoFlightIdx % DEMO_HANDOFFS.length];
    demoFlightIdx++;
    launchGliderBetween(link.fromId, link.toId);
  }

  // Pointer & raycasting interaction (Explore / Pass / Buoy)
  const raycaster = new THREE.Raycaster();
  const pointerNdc = new THREE.Vector2();
  const dragPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -1.1);
  const dragHitPt = new THREE.Vector3();
  let pointerDownPos = { x: 0, y: 0 };
  let isDraggingPass = false;
  let dragFromId: string | null = null;
  let dragSnapToId: string | null = null;

  function updateNdc(clientX: number, clientY: number) {
    const rect = renderer.domElement.getBoundingClientRect();
    pointerNdc.x = ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
    pointerNdc.y = -((clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1;
  }

  function pickAtClient(clientX: number, clientY: number): { kind: 'westie' | 'building' | 'buoy'; botId?: string } | null {
    updateNdc(clientX, clientY);
    raycaster.setFromCamera(pointerNdc, camera);

    // 1. Check Westies first (highest priority so petting is effortless!)
    const westieMeshes = [...westiesByBot.values()].map((w) => w.hitMesh);
    const wHits = raycaster.intersectObjects(westieMeshes, false);
    if (wHits.length > 0) {
      const botId = String(wHits[0].object.userData.botId ?? '');
      if (botId) return { kind: 'westie', botId };
    }

    // 2. Check Interactive Harbor Buoy
    const buoyHits = raycaster.intersectObject(buoy.hitMesh, false);
    if (buoyHits.length > 0) {
      return { kind: 'buoy' };
    }

    // 3. Check Courtyard Buildings
    const bldgMeshes = [...buildingsByBot.values()].map((b) => b.hitMesh);
    const bHits = raycaster.intersectObjects(bldgMeshes, false);
    if (bHits.length > 0) {
      const botId = String(bHits[0].object.userData.botId ?? '');
      if (botId) return { kind: 'building', botId };
    }
    return null;
  }

  function findNearestBotToXZ(x: number, z: number, excludeId: string | null): string | null {
    let bestId: string | null = null;
    let bestDist = 3.6;
    for (const b of bots) {
      if (b.id === excludeId) continue;
      const d = Math.hypot(b.position[0] - x, b.position[2] - z);
      if (d < bestDist) {
        bestDist = d;
        bestId = b.id;
      }
    }
    return bestId;
  }

  function updatePassPreviewArc(fromId: string, toPoint: [number, number, number]) {
    const fromBot = bots.find((b) => b.id === fromId);
    if (!fromBot) return;
    const curve = makeArcCurve(fromBot.position, toPoint, envRig.sampleGroundY, 1.9);
    previewBeads.forEach((bead, i) => {
      const t = (i + 0.5) / previewBeads.length;
      curve.getPoint(t, bead.position);
      bead.scale.setScalar(0.85 + 0.35 * Math.sin(simTime * 5 + i * 0.4));
    });
    previewTargetRing.position.set(toPoint[0], envRig.sampleGroundY(toPoint[0], toPoint[2]) + 0.14, toPoint[2]);
    passPreviewGroup.visible = true;
  }

  function triggerPetWestie(botId: string) {
    const rig = westiesByBot.get(botId);
    const st = petAnims.get(botId);
    if (!rig || !st) return;
    const withinWindow = simTime - st.lastTapSec < 2.6;
    st.combo = withinWindow ? (st.combo >= 5 ? 1 : st.combo + 1) : 1;
    st.lastTapSec = simTime;
    st.hopTimer = 0.62;
    const isSpin = st.combo === 5;
    if (isSpin) st.spinTimer = 0.78;
    const head = rig.getHeadWorldPosition();
    const screen = projectToScreen(new THREE.Vector3(head[0], head[1] + 0.45, head[2]));
    callbacks.onPetWestie({
      botId,
      combo: st.combo,
      isSpin,
      screenX: screen.x,
      screenY: screen.y,
    });
  }

  const onPointerDown = (ev: PointerEvent) => {
    if (ev.button !== 0) return;
    pointerDownPos = { x: ev.clientX, y: ev.clientY };
    if (activeTool === 'pass') {
      const hit = pickAtClient(ev.clientX, ev.clientY);
      if (hit && (hit.kind === 'building' || hit.kind === 'westie') && hit.botId) {
        dragFromId = hit.botId;
        isDraggingPass = true;
        dragSnapToId = null;
      }
    }
  };

  const onPointerMove = (ev: PointerEvent) => {
    if (isDraggingPass && dragFromId && activeTool === 'pass') {
      updateNdc(ev.clientX, ev.clientY);
      raycaster.setFromCamera(pointerNdc, camera);
      if (raycaster.ray.intersectPlane(dragPlane, dragHitPt)) {
        const snapId = findNearestBotToXZ(dragHitPt.x, dragHitPt.z, dragFromId);
        dragSnapToId = snapId;
        if (snapId) {
          const targetBot = bots.find((b) => b.id === snapId)!;
          updatePassPreviewArc(dragFromId, targetBot.position);
        } else {
          updatePassPreviewArc(dragFromId, [dragHitPt.x, envRig.sampleGroundY(dragHitPt.x, dragHitPt.z), dragHitPt.z]);
        }
      }
      return;
    }

    // Subtle pointer cursor affordance on interactive targets
    const hit = pickAtClient(ev.clientX, ev.clientY);
    renderer.domElement.style.cursor = hit ? 'pointer' : activeTool === 'pass' ? 'crosshair' : 'grab';
  };

  const onPointerUp = (ev: PointerEvent) => {
    const moved = Math.hypot(ev.clientX - pointerDownPos.x, ev.clientY - pointerDownPos.y);

    if (activeTool === 'pass') {
      const wasDragging = isDraggingPass;
      const fromId = dragFromId;
      const snapId = dragSnapToId;
      isDraggingPass = false;
      dragFromId = null;
      dragSnapToId = null;
      passPreviewGroup.visible = false;

      if (wasDragging && fromId && moved > 14) {
        if (snapId && snapId !== fromId) {
          passOriginId = null;
          callbacks.onPassOriginChange(null);
          launchGliderBetween(fromId, snapId);
        }
        return;
      }

      if (moved <= 10) {
        const hit = pickAtClient(ev.clientX, ev.clientY);
        if (hit?.kind === 'buoy') {
          buoySplashTimer = 0.85;
          callbacks.onBuoyToggleTheme();
          return;
        }
        if (hit && (hit.kind === 'building' || hit.kind === 'westie') && hit.botId) {
          if (!passOriginId) {
            passOriginId = hit.botId;
            callbacks.onPassOriginChange(passOriginId);
          } else if (passOriginId === hit.botId) {
            passOriginId = null;
            callbacks.onPassOriginChange(null);
          } else {
            const origin = passOriginId;
            passOriginId = null;
            callbacks.onPassOriginChange(null);
            launchGliderBetween(origin, hit.botId);
          }
          return;
        }
        // Single quick tap on open water in Pass mode fires a joyful demo flight immediately!
        passOriginId = null;
        callbacks.onPassOriginChange(null);
        launchDemoGlider();
      }
      return;
    }

    if (moved > 8) return;
    const hit = pickAtClient(ev.clientX, ev.clientY);
    if (!hit) {
      if (selectedCourtyardId) {
        selectedCourtyardId = null;
        callbacks.onSelectCourtyard(null);
      }
      return;
    }

    if (hit.kind === 'buoy') {
      buoySplashTimer = 0.85;
      callbacks.onBuoyToggleTheme();
      return;
    }

    if (hit.kind === 'westie' && hit.botId) {
      triggerPetWestie(hit.botId);
      return;
    }

    if (hit.kind === 'building' && hit.botId) {
      selectedCourtyardId = selectedCourtyardId === hit.botId ? null : hit.botId;
      if (selectedCourtyardId) {
        const bot = bots.find((b) => b.id === selectedCourtyardId)!;
        const bldg = buildingsByBot.get(selectedCourtyardId);
        const topY = envRig.sampleGroundY(bot.position[0], bot.position[2]) + (bldg?.roofHeight ?? 2.6) + 0.55;
        const pt = projectToScreen(new THREE.Vector3(bot.position[0], topY, bot.position[2]));
        callbacks.onSelectCourtyard({ botId: selectedCourtyardId, screenX: pt.x, screenY: pt.y });
      } else {
        callbacks.onSelectCourtyard(null);
      }
    }
  };

  renderer.domElement.addEventListener('pointerdown', onPointerDown);
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);

  // Reusable theme color lerp objects
  const shallowCol = new THREE.Color();
  const deepCol = new THREE.Color();
  const foamCol = new THREE.Color();
  const horizonCol = new THREE.Color();
  const zenithCol = new THREE.Color();
  const sunColor = new THREE.Color();
  const hemiSkyCol = new THREE.Color();
  const hemiGroundCol = new THREE.Color();
  const cloudCol = new THREE.Color();
  const sunDir = new THREE.Vector3();
  const daySunPos = new THREE.Vector3(...DAY_PALETTE.sunPos);
  const nightSunPos = new THREE.Vector3(...NIGHT_PALETTE.sunPos);
  const gliderAhead = new THREE.Vector3();
  const resStateById = new Map(DEMO_RESIDENTS.map((r) => [r.id, r.state]));
  let lastShadowNightMix = 0;

  function applyThemeColors(m: number) {
    bgColor.setHex(DAY_PALETTE.skyBg).lerp(new THREE.Color(NIGHT_PALETTE.skyBg), m);
    fogColor.setHex(DAY_PALETTE.fogColor).lerp(new THREE.Color(NIGHT_PALETTE.fogColor), m);
    fog.color.copy(fogColor);
    fog.density = THREE.MathUtils.lerp(DAY_PALETTE.fogDensity, NIGHT_PALETTE.fogDensity, m);

    shallowCol.setHex(DAY_PALETTE.seaShallow).lerp(new THREE.Color(NIGHT_PALETTE.seaShallow), m);
    deepCol.setHex(DAY_PALETTE.seaDeep).lerp(new THREE.Color(NIGHT_PALETTE.seaDeep), m);
    foamCol.setHex(DAY_PALETTE.foamColor).lerp(new THREE.Color(NIGHT_PALETTE.foamColor), m);
    horizonCol.copy(fogColor);
    zenithCol.setHex(DAY_PALETTE.skyZenith).lerp(new THREE.Color(NIGHT_PALETTE.skyZenith), m);

    sunColor.setHex(DAY_PALETTE.sunColor).lerp(new THREE.Color(NIGHT_PALETTE.sunColor), m);
    dirLight.color.copy(sunColor);
    dirLight.intensity = THREE.MathUtils.lerp(DAY_PALETTE.sunIntensity, NIGHT_PALETTE.sunIntensity, m);
    dirLight.position.lerpVectors(daySunPos, nightSunPos, m);
    sunDir.copy(dirLight.position).normalize();

    hemiSkyCol.setHex(DAY_PALETTE.hemiSky).lerp(new THREE.Color(NIGHT_PALETTE.hemiSky), m);
    hemiGroundCol.setHex(DAY_PALETTE.hemiGround).lerp(new THREE.Color(NIGHT_PALETTE.hemiGround), m);
    hemiLight.color.copy(hemiSkyCol);
    hemiLight.groundColor.copy(hemiGroundCol);
    hemiLight.intensity = THREE.MathUtils.lerp(DAY_PALETTE.hemiIntensity, NIGHT_PALETTE.hemiIntensity, m);
    scene.environmentIntensity = THREE.MathUtils.lerp(0.92, 0.36, m);

    cloudCol.setHex(DAY_PALETTE.cloudColor).lerp(new THREE.Color(NIGHT_PALETTE.cloudColor), m);
    const cloudOpacity = THREE.MathUtils.lerp(DAY_PALETTE.cloudOpacity, NIGHT_PALETTE.cloudOpacity, m);
    for (const cm of envRig.cloudMaterials) {
      cm.color.copy(cloudCol);
      cm.opacity = cloudOpacity;
    }

    for (const nl of nightLights) {
      nl.light.intensity = NIGHT_PALETTE.pointLightIntensity * nl.mult * m;
    }
    sharedMaterials.setNightMix(m);
    bpBackdropMat.uniforms.uNightMix.value = m;

    if (Math.abs(m - lastShadowNightMix) > 0.22) {
      lastShadowNightMix = m;
      renderer.shadowMap.needsUpdate = true;
    }
  }

  function stepDropAnims(dt: number) {
    for (let i = dropAnims.length - 1; i >= 0; i--) {
      const anim = dropAnims[i];
      anim.elapsed += dt;
      if (anim.elapsed < anim.delay) continue;
      const t = Math.min(1, (anim.elapsed - anim.delay) / 0.56);
      const bldg = buildingsByBot.get(anim.botId);
      const westie = westiesByBot.get(anim.botId);
      if (!bldg || !westie) {
        dropAnims.splice(i, 1);
        continue;
      }

      if (t < 0.48) {
        const fallT = t / 0.48;
        const ease = fallT * fallT;
        const lift = (1 - ease) * 3.4;
        bldg.group.position.y = anim.baseY + lift;
        westie.root.position.y = anim.westieBaseY + lift;
        bldg.group.scale.set(0.92, 1.09, 0.92);
        westie.root.scale.set(0.92, 1.09, 0.92);
      } else {
        if (!anim.landed) {
          anim.landed = true;
          anim.ripple.visible = true;
          callbacks.onDropImpact(anim.index);
        }
        const bounceT = (t - 0.48) / 0.52;
        const damp = Math.exp(-bounceT * 5.2) * Math.sin(bounceT * Math.PI * 2.5);
        const sy = 1 - damp * 0.24;
        const sxz = 1 + damp * 0.14;
        bldg.group.position.y = anim.baseY;
        westie.root.position.y = anim.westieBaseY;
        bldg.group.scale.set(sxz, sy, sxz);
        westie.root.scale.set(sxz, sy, sxz);

        // Expanding Townscaper impact dust/water ring
        anim.ripple.scale.setScalar(1 + bounceT * 1.45);
        anim.rippleMat.opacity = (1 - bounceT) * 0.68;
      }

      if (t >= 1) {
        bldg.group.position.y = anim.baseY;
        bldg.group.scale.set(1, 1, 1);
        westie.root.position.y = anim.westieBaseY;
        westie.root.scale.set(1, 1, 1);
        anim.ripple.visible = false;
        dropAnims.splice(i, 1);
        renderer.shadowMap.needsUpdate = true;
      }
    }
  }

  function stepFlights(dt: number) {
    for (let i = activeFlights.length - 1; i >= 0; i--) {
      const f = activeFlights[i];
      f.progress += dt / f.duration;
      const t = Math.min(1, f.progress);
      f.curve.getPoint(t, f.mesh.position);
      f.curve.getPoint(Math.min(1, t + 0.015), gliderAhead);
      f.mesh.lookAt(gliderAhead);
      f.mesh.rotateZ(Math.sin(t * Math.PI * 2) * 0.22);
      f.mesh.scale.setScalar(1.0 + 0.58 * Math.sin(t * Math.PI));
      f.trailMat.opacity = 0.78 * (1 - t * 0.45);

      if (t >= 1) {
        gliderRoot.remove(f.group);
        f.mesh.geometry.dispose();
        (f.mesh.material as THREE.Material).dispose();
        f.trail.geometry.dispose();
        f.trailMat.dispose();
        activeFlights.splice(i, 1);

        // Trigger landing lantern celebration + Westie greeting hop!
        const flash = landingFlashes.get(f.toId);
        if (flash) {
          flash.timer = 1.25;
          flash.ring.visible = true;
        }
        const pet = petAnims.get(f.toId);
        if (pet) pet.hopTimer = 0.85;

        const targetBot = bots.find((b) => b.id === f.toId);
        if (targetBot) {
          const gy = envRig.sampleGroundY(targetBot.position[0], targetBot.position[2]);
          const pt = projectToScreen(new THREE.Vector3(targetBot.position[0], gy + 1.6, targetBot.position[2]));
          callbacks.onGliderLand({ fromId: f.fromId, toId: f.toId, screenX: pt.x, screenY: pt.y });
        }
      }
    }
  }

  function renderFrame(dt: number) {
    const isReduced = reducedMotion.matches;
    if (!isReduced) simTime += dt;

    // Smooth day/night transition
    nightMix = THREE.MathUtils.lerp(nightMix, targetNightMix, dt <= 0 ? 1 : Math.min(1, dt * 4.5));
    if (Math.abs(nightMix - targetNightMix) < 0.002) nightMix = targetNightMix;
    applyThemeColors(nightMix);

    // Smooth Spyglass Lens aperture opening/closing
    const targetLens = activeTool === 'lens' ? 1 : 0;
    lensBlend = THREE.MathUtils.lerp(lensBlend, targetLens, isReduced ? 1 : Math.min(1, dt * 10));
    if (Math.abs(lensBlend - targetLens) < 0.005) lensBlend = targetLens;

    controls.update();

    envRig.update(simTime, nightMix, {
      shallowColor: shallowCol,
      deepColor: deepCol,
      foamColor: foamCol,
      horizonColor: horizonCol,
      zenithColor: zenithCol,
      sunDir,
    });

    // Interactive Harbor Buoy animation
    if (buoySplashTimer > 0) buoySplashTimer = Math.max(0, buoySplashTimer - dt);
    const splashWave = buoySplashTimer > 0 ? Math.sin(buoySplashTimer * 18) * 0.24 * buoySplashTimer : 0;
    buoy.group.position.y = 0.04 + (isReduced ? 0 : Math.sin(simTime * 1.9) * 0.07) - splashWave;
    buoy.group.rotation.z = isReduced ? 0 : Math.sin(simTime * 1.35) * 0.1 + splashWave * 0.4;
    buoy.beaconMat.emissiveIntensity = THREE.MathUtils.lerp(0.35, 1.7 + 0.35 * Math.sin(simTime * 3.5), nightMix);
    buoy.haloMat.opacity = 0.38 + 0.18 * Math.sin(simTime * 2.2);
    if (buoySplashTimer > 0) {
      const p = 1 - buoySplashTimer / 0.85;
      buoy.splashRing.visible = true;
      buoy.splashRing.scale.setScalar(1 + p * 2.4);
      buoy.splashMat.opacity = (1 - p) * 0.8;
    } else {
      buoy.splashRing.visible = false;
    }

    // Volumetric Night Lighthouse Sweep Beams
    const beamAlpha = THREE.MathUtils.smoothstep(nightMix, 0.18, 0.92);
    spireBeamPivot.visible = beamAlpha > 0.01;
    plazaBeamPivot.visible = beamAlpha > 0.01;
    if (beamAlpha > 0.01) {
      spireBeamPivot.rotation.y = isReduced ? 0.6 : simTime * 0.44;
      plazaBeamPivot.rotation.y = isReduced ? -0.9 : -simTime * 0.32 + 1.4;
      spireBeamA.mat.uniforms.uOpacity.value = beamAlpha * 0.36;
      spireBeamB.mat.uniforms.uOpacity.value = beamAlpha * 0.24;
      plazaBeam.mat.uniforms.uOpacity.value = beamAlpha * 0.28;
    }

    // Update buildings & Westies
    const dropIds = new Set(dropAnims.map((a) => a.botId));
    for (const bot of bots) {
      const bldg = buildingsByBot.get(bot.id);
      const westie = westiesByBot.get(bot.id);
      const state = resStateById.get(bot.id) ?? 'idle';
      const isHighlighted =
        selectedCourtyardId === bot.id ||
        passOriginId === bot.id ||
        dragSnapToId === bot.id;

      if (bldg && !dropIds.has(bot.id)) {
        bldg.update(simTime, dt, state, nightMix, false, isHighlighted);
      }

      if (westie && !dropIds.has(bot.id)) {
        const pet = petAnims.get(bot.id)!;
        if (pet.hopTimer > 0) pet.hopTimer = Math.max(0, pet.hopTimer - dt);
        if (pet.spinTimer > 0) pet.spinTimer = Math.max(0, pet.spinTimer - dt);
        westie.update({
          timeSec: simTime,
          dt,
          state,
          dimmed: false,
          hovered: isHighlighted || pet.hopTimer > 0,
          selected: selectedCourtyardId === bot.id || pet.hopTimer > 0,
          reducedMotion: isReduced,
          cameraWorldPos: camera.position,
        });
        // Add playful squash-stretch hop + celebratory 360 spin on top of base Westie motion
        if (pet.hopTimer > 0) {
          const p = 1 - pet.hopTimer / 0.62;
          const jumpY = Math.sin(p * Math.PI) * 0.42;
          const squash = p < 0.2 ? 0.84 + p * 0.8 : 1 + Math.sin(p * Math.PI) * 0.14;
          westie.root.position.y = westie.homePosition.y + jumpY;
          westie.root.scale.set(1 / Math.sqrt(squash), squash, 1 / Math.sqrt(squash));
        } else {
          westie.root.position.y = westie.homePosition.y;
          westie.root.scale.set(1, 1, 1);
        }
        if (pet.spinTimer > 0) {
          const sp = 1 - pet.spinTimer / 0.78;
          westie.root.rotation.y = westie.homeRotationY + sp * Math.PI * 2;
        } else {
          westie.root.rotation.y = westie.homeRotationY;
        }
      }

      const flash = landingFlashes.get(bot.id);
      if (flash && flash.timer > 0) {
        flash.timer = Math.max(0, flash.timer - dt);
        const p = 1 - flash.timer / 1.25;
        flash.ring.scale.setScalar(1 + p * 0.55);
        flash.ringMat.opacity = Math.sin(p * Math.PI) * 0.92;
        if (flash.timer <= 0) flash.ring.visible = false;
      }
    }

    stepDropAnims(dt);
    stepFlights(dt);

    // =========================================================================
    // RENDER PASS 1: Full sunlit/moonlit cozy archipelago
    // =========================================================================
    const w = container.clientWidth || window.innerWidth;
    const h = container.clientHeight || window.innerHeight;
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, w, h);
    renderer.clear(true, true, true);
    renderer.render(scene, camera);

    // =========================================================================
    // RENDER PASS 2: Real WebGL Stencil-Masked Brass Spyglass Blueprint Portal!
    // =========================================================================
    if (lensBlend > 0.01 && assetsLoaded) {
      const geom = computeLensGeometry();
      const radiusPx = Math.max(4, geom.r * lensBlend);

      // Animate blueprint halos & traveling handoff beads
      for (const hRing of bpHaloRings) {
        const pulse = isReduced ? 1 : 0.96 + 0.06 * Math.sin(simTime * 2.6 + hRing.phase);
        hRing.ring.scale.setScalar(pulse);
      }
      for (const b of bpArcBeads) {
        const u = isReduced ? (0.35 + b.phase) % 1 : (simTime * 0.34 + b.phase) % 1;
        b.curve.getPoint(u, b.mesh.position);
        b.mesh.rotation.y = simTime * 2.2;
      }

      // Position circular stencil mask in pixel-exact right-handed orthographic space (Y up)
      stencilCamera.left = 0;
      stencilCamera.right = w;
      stencilCamera.top = h;
      stencilCamera.bottom = 0;
      stencilCamera.updateProjectionMatrix();
      stencilMaskMesh.position.set(geom.cx, h - geom.cy, -1);
      stencilMaskMesh.scale.set(radiusPx, radiusPx, 1);

      // Tight scissor rect around the spyglass circle for maximum GPU efficiency
      const scX = Math.max(0, Math.floor(geom.cx - radiusPx - 2));
      const scYTop = Math.max(0, Math.floor(geom.cy - radiusPx - 2));
      const scW = Math.min(w - scX, Math.ceil(radiusPx * 2 + 4));
      const scH = Math.min(h - scYTop, Math.ceil(radiusPx * 2 + 4));
      const scYBottom = Math.max(0, h - (scYTop + scH));

      renderer.setScissorTest(true);
      renderer.setScissor(scX, scYBottom, scW, scH);
      renderer.clearStencil();
      renderer.render(stencilScene, stencilCamera);
      renderer.clearDepth();
      renderer.render(blueprintScene, camera);
      renderer.setScissorTest(false);

      // Project blueprint diegetic stamps inside the circular lens
      const stamps: ProjectedStamp[] = [];
      for (const bot of bots) {
        const bldg = buildingsByBot.get(bot.id);
        const topY = envRig.sampleGroundY(bot.position[0], bot.position[2]) + (bldg?.roofHeight ?? 2.5) + 0.4;
        const p = projectToScreen(new THREE.Vector3(bot.position[0], topY, bot.position[2]));
        stamps.push({ id: bot.id, kind: 'resident', x: p.x, y: p.y, visible: p.visible });
      }
      for (const hLink of DEMO_HANDOFFS) {
        const from = bots.find((b) => b.id === hLink.fromId);
        const to = bots.find((b) => b.id === hLink.toId);
        if (!from || !to) continue;
        const curve = makeArcCurve(from.position, to.position, envRig.sampleGroundY, 1.9);
        const mid = curve.getPoint(0.5);
        const p = projectToScreen(mid);
        stamps.push({ id: hLink.id, kind: 'handoff', x: p.x, y: p.y, visible: p.visible });
      }
      callbacks.onLensProjections(stamps, { cx: geom.cx, cy: geom.cy, r: radiusPx });
    }

    // Keep open courtyard role tag cleanly anchored while orbiting
    if (selectedCourtyardId) {
      const bot = bots.find((b) => b.id === selectedCourtyardId);
      const bldg = buildingsByBot.get(selectedCourtyardId);
      if (bot) {
        const topY = envRig.sampleGroundY(bot.position[0], bot.position[2]) + (bldg?.roofHeight ?? 2.6) + 0.55;
        const pt = projectToScreen(new THREE.Vector3(bot.position[0], topY, bot.position[2]));
        callbacks.onCourtyardAnchorUpdate(
          pt.visible ? { botId: selectedCourtyardId, screenX: pt.x, screenY: pt.y } : null
        );
      }
    }

    if (assetsLoaded && !firstFrameNotified) {
      firstFrameNotified = true;
      callbacks.onFirstFrameReady();
    }
  }

  let rafId = 0;
  let lastFrameMs = performance.now();

  function tick(nowMs: number) {
    if (disposed) return;
    rafId = requestAnimationFrame(tick);
    if (document.hidden) {
      lastFrameMs = nowMs;
      return;
    }
    const dt = Math.min(0.05, Math.max(0.001, (nowMs - lastFrameMs) / 1000));
    lastFrameMs = nowMs;
    renderFrame(dt);

    frameCount++;
    if (nowMs - lastFpsSampleMs >= 1000) {
      fpsEstimate = Math.round((frameCount * 1000) / (nowMs - lastFpsSampleMs));
      frameCount = 0;
      lastFpsSampleMs = nowMs;
    }
  }

  function resize() {
    const w = Math.max(320, container.clientWidth || window.innerWidth);
    const h = Math.max(320, container.clientHeight || window.innerHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.setSize(w, h, false);
    frameOverviewCamera();
  }

  resize();
  rafId = requestAnimationFrame(tick);

  // Async load the 6 GLBs + extracted Westie LOD textures
  loadLandingGlbAssets(sharedMaterials)
    .then((glb) => {
      if (!disposed) mountEntities(glb);
    })
    .catch((err) => {
      console.error('[Orcamily] Failed to load landing GLB assets:', err);
      if (!disposed) {
        mountEntities({
          loaded: false,
          error: String(err),
          westieBase: null,
          westieLod: null,
          westieProps: new Map(),
          studioAv: null,
          buildings: new Map(),
          buildingsByArchetype: new Map(),
          triangleCounts: {
            westieBase: 0,
            westieLod: 0,
            westieProps: 0,
            studioAv: 0,
            buildingsNorth: 0,
            buildingsMid: 0,
            buildingsSouth: 0,
          },
        });
      }
    });

  return {
    setTheme(next, instant = false) {
      themeMode = next;
      targetNightMix = next === 'night' ? 1 : 0;
      if (instant) {
        nightMix = targetNightMix;
        applyThemeColors(nightMix);
      }
    },
    getTheme: () => themeMode,
    setTool(next) {
      activeTool = next;
      controls.enableRotate = next !== 'pass';
      passOriginId = null;
      isDraggingPass = false;
      passPreviewGroup.visible = false;
      callbacks.onPassOriginChange(null);
      if (next !== 'explore' && selectedCourtyardId) {
        selectedCourtyardId = null;
        callbacks.onSelectCourtyard(null);
      }
    },
    getTool: () => activeTool,
    launchDemoGlider,
    launchGliderBetween,
    clearSelectedCourtyard() {
      selectedCourtyardId = null;
      callbacks.onSelectCourtyard(null);
    },
    getLensGeometry: computeLensGeometry,
    getCourtyardScreenPoint(botId: string) {
      const bot = bots.find((b) => b.id === botId);
      if (!bot) return null;
      const gy = envRig.sampleGroundY(bot.position[0], bot.position[2]);
      const p = projectToScreen(new THREE.Vector3(bot.position[0], gy + 1.1, bot.position[2]));
      return p.visible ? { x: p.x, y: p.y } : null;
    },
    getWestieScreenPoint(botId: string) {
      const rig = westiesByBot.get(botId);
      if (!rig) return null;
      const head = rig.getHeadWorldPosition();
      const p = projectToScreen(new THREE.Vector3(head[0], head[1], head[2]));
      return p.visible ? { x: p.x, y: p.y } : null;
    },
    getBuoyScreenPoint() {
      const p = projectToScreen(new THREE.Vector3(buoy.group.position.x, buoy.group.position.y + 0.65, buoy.group.position.z));
      return p.visible ? { x: p.x, y: p.y } : null;
    },
    getDebugMetrics: () => ({
      assetsLoaded,
      themeMode,
      nightMix: Number(nightMix.toFixed(2)),
      activeTool,
      lensBlend: Number(lensBlend.toFixed(2)),
      activeFlights: activeFlights.length,
      fpsEstimate,
      drawCalls: renderer.info.render.calls,
      triangles: renderer.info.render.triangles,
      dropAnimsRemaining: dropAnims.length,
    }),
    resize,
    dispose() {
      disposed = true;
      cancelAnimationFrame(rafId);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLostHandler);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      controls.dispose();
      envRig.dispose();
      for (const b of buildingsByBot.values()) b.dispose();
      for (const w of westiesByBot.values()) w.dispose();
      sharedMaterials.dispose();
      renderer.dispose();
    },
  };
}
