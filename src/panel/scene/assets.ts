import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { BuildingArchetype } from '../../protocol.ts';

export const BUILDING_GLB_NODE_BY_ARCHETYPE: Record<
  Exclude<BuildingArchetype, 'soundstage'>,
  string
> = {
  'beacon-plaza': 'bldg_bot',
  printshop: 'bldg_bot-3',
  'precision-workshop': 'bldg_bot-5',
  'observatory-spire': 'bldg_bot-6',
  'letter-pavilion': 'bldg_bot-7',
  'granary-library': 'bldg_bot-8',
  'twin-lighthouse': 'bldg_bot-10',
  'glass-pavilion': 'bldg_bot-11',
  'warm-paw-cabin': 'bldg_bot-12',
};

export interface IslandGlbAssets {
  loaded: boolean;
  error: string | null;
  westieBase: THREE.Group | null;
  westieLod?: THREE.Group | null;
  westieProps: Map<string, THREE.Object3D>;
  studioAv: THREE.Group | null;
  buildings: Map<string, THREE.Object3D>;
  buildingsByArchetype: Map<BuildingArchetype, THREE.Object3D>;
  triangleCounts: {
    westieBase: number;
    westieLod?: number;
    westieProps: number;
    studioAv: number;
    buildingsNorth: number;
    buildingsMid: number;
    buildingsSouth: number;
  };
}

export interface SharedMaterialLibrary {
  flutedNormalMap: THREE.DataTexture;
  contactShadowMap: THREE.DataTexture;
  softGlowMap: THREE.DataTexture;
  westieFur: THREE.MeshStandardMaterial;
  westieGloss: THREE.MeshStandardMaterial;
  westiePropMatte: THREE.MeshStandardMaterial;
  westiePropMetal: THREE.MeshStandardMaterial;
  westiePropGlass: THREE.MeshStandardMaterial;
  buildingShell: THREE.MeshStandardMaterial;
  windowGlass: THREE.MeshStandardMaterial;
  registerWindowGlass: (mat: THREE.MeshStandardMaterial) => () => void;
  setNightMix: (nightMix: number) => void;
  makeCeladonTile: (colorHex?: number) => THREE.MeshStandardMaterial;
  makeCharredWood: (colorHex?: number) => THREE.MeshStandardMaterial;
  makeBluestone: (colorHex?: number) => THREE.MeshStandardMaterial;
  makeWarmBrass: (colorHex?: number) => THREE.MeshStandardMaterial;
  makeFlutedGlass: (colorHex?: number) => THREE.MeshStandardMaterial;
  dispose: () => void;
}

function countObjectTriangles(root: THREE.Object3D): number {
  let tris = 0;
  root.traverse((child) => {
    if ((child as THREE.Mesh).isMesh) {
      const geo = (child as THREE.Mesh).geometry;
      if (geo.index) {
        tris += geo.index.count / 3;
      } else if (geo.attributes.position) {
        tris += geo.attributes.position.count / 3;
      }
    }
  });
  return Math.round(tris);
}

async function loadGlbWithFallback(
  loader: GLTFLoader,
  filename: string
): Promise<THREE.Group> {
  const candidates = [`./models/${filename}`, `../../assets/models/${filename}`];
  let lastErr: unknown = null;
  for (const url of candidates) {
    try {
      const gltf = await loader.loadAsync(url);
      return gltf.scene;
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(`Failed to load GLB ${filename}`);
}

export function parseGlbBufferAsync(
  loader: GLTFLoader,
  buffer: ArrayBuffer
): Promise<THREE.Group> {
  return new Promise((resolve, reject) => {
    loader.parse(
      buffer,
      '',
      (gltf) => resolve(gltf.scene),
      (err) => reject(err)
    );
  });
}

function extractPropsMap(propsScene: THREE.Group): Map<string, THREE.Object3D> {
  const map = new Map<string, THREE.Object3D>();
  propsScene.traverse((obj) => {
    if (obj.name && obj.name.startsWith('prop_')) {
      map.set(obj.name, obj);
    }
  });
  return map;
}

const BLDG_ROOT_RE = /^bldg_bot(?:-\d+)?$/;

function extractBuildingsMap(
  scenes: Array<THREE.Group | null | undefined>
): Map<string, THREE.Object3D> {
  const map = new Map<string, THREE.Object3D>();
  for (const sc of scenes) {
    if (!sc) continue;
    sc.traverse((obj) => {
      if (obj.name && BLDG_ROOT_RE.test(obj.name) && !(obj as THREE.Mesh).isMesh) {
        map.set(obj.name, obj);
      }
    });
  }
  return map;
}

function buildBuildingsByArchetypeMap(
  buildings: Map<string, THREE.Object3D>,
  studioAv: THREE.Group | null
): Map<BuildingArchetype, THREE.Object3D> {
  const byArch = new Map<BuildingArchetype, THREE.Object3D>();
  for (const [arch, nodeName] of Object.entries(BUILDING_GLB_NODE_BY_ARCHETYPE) as Array<
    [Exclude<BuildingArchetype, 'soundstage'>, string]
  >) {
    const found = buildings.get(nodeName);
    if (found) byArch.set(arch, found);
  }
  if (studioAv) {
    byArch.set('soundstage', studioAv);
  }
  return byArch;
}

let cachedAssetsPromise: Promise<IslandGlbAssets> | null = null;

/**
 * Loads Blender 5.3.1 low-poly GLB assets (`westie-base.glb`, `westie-props.glb`, `studio-av.glb`,
 * `buildings-north.glb`, `buildings-mid.glb`, `buildings-south.glb`) with graceful fallback so any
 * missing/corrupt file logs clearly without crashing the panel.
 */
export function loadIslandGlbAssets(): Promise<IslandGlbAssets> {
  if (cachedAssetsPromise) return cachedAssetsPromise;

  cachedAssetsPromise = (async () => {
    const loader = new GLTFLoader();
    try {
      const [westieBase, westieLod, propsScene, studioAv, bldgNorth, bldgMid, bldgSouth] = await Promise.all([
        loadGlbWithFallback(loader, 'westie-base.glb'),
        loadGlbWithFallback(loader, 'westie-lod.glb').catch(() => null),
        loadGlbWithFallback(loader, 'westie-props.glb'),
        loadGlbWithFallback(loader, 'studio-av.glb'),
        loadGlbWithFallback(loader, 'buildings-north.glb'),
        loadGlbWithFallback(loader, 'buildings-mid.glb'),
        loadGlbWithFallback(loader, 'buildings-south.glb'),
      ]);

      const westieProps = extractPropsMap(propsScene);
      const buildings = extractBuildingsMap([bldgNorth, bldgMid, bldgSouth]);
      const buildingsByArchetype = buildBuildingsByArchetypeMap(buildings, studioAv);
      return {
        loaded: true,
        error: null,
        westieBase,
        westieLod,
        westieProps,
        studioAv,
        buildings,
        buildingsByArchetype,
        triangleCounts: {
          westieBase: countObjectTriangles(westieBase),
          westieLod: westieLod ? countObjectTriangles(westieLod) : 0,
          westieProps: countObjectTriangles(propsScene),
          studioAv: countObjectTriangles(studioAv),
          buildingsNorth: countObjectTriangles(bldgNorth),
          buildingsMid: countObjectTriangles(bldgMid),
          buildingsSouth: countObjectTriangles(bldgSouth),
        },
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error('[Orcamily] GLB asset load failed, falling back to procedural geometry:', msg);
      return {
        loaded: false,
        error: msg,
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
      };
    }
  })();

  return cachedAssetsPromise;
}

/**
 * Builds IslandGlbAssets directly from raw ArrayBuffers (used by Node.js headless geometry tests).
 */
export async function loadIslandGlbAssetsFromBuffers(buffers: {
  westieBase: ArrayBuffer;
  westieLod?: ArrayBuffer;
  westieProps: ArrayBuffer;
  studioAv: ArrayBuffer;
  buildingsNorth?: ArrayBuffer;
  buildingsMid?: ArrayBuffer;
  buildingsSouth?: ArrayBuffer;
}): Promise<IslandGlbAssets> {
  const loader = new GLTFLoader();
  if (typeof document === 'undefined') {
    loader.register((parser) => ({
      name: 'orcamily-node-headless-textures',
      loadTexture(textureIndex: number) {
        const texDef = parser.json.textures?.[textureIndex] ?? {};
        const imgDef = parser.json.images?.[texDef.source] ?? {};
        const tex = new THREE.DataTexture(
          new Uint8Array([255, 255, 255, 255]),
          1,
          1,
          THREE.RGBAFormat
        );
        tex.flipY = false;
        tex.name = texDef.name || imgDef.name || `gltf_tex_${textureIndex}`;
        tex.userData.mimeType = imgDef.mimeType || 'image/jpeg';
        tex.needsUpdate = true;
        parser.associations.set(tex, { textures: textureIndex });
        return Promise.resolve(tex);
      },
    }));
  }
  const [westieBase, westieLod, propsScene, studioAv, bldgNorth, bldgMid, bldgSouth] = await Promise.all([
    parseGlbBufferAsync(loader, buffers.westieBase),
    buffers.westieLod ? parseGlbBufferAsync(loader, buffers.westieLod) : Promise.resolve(null),
    parseGlbBufferAsync(loader, buffers.westieProps),
    parseGlbBufferAsync(loader, buffers.studioAv),
    buffers.buildingsNorth ? parseGlbBufferAsync(loader, buffers.buildingsNorth) : Promise.resolve(null),
    buffers.buildingsMid ? parseGlbBufferAsync(loader, buffers.buildingsMid) : Promise.resolve(null),
    buffers.buildingsSouth ? parseGlbBufferAsync(loader, buffers.buildingsSouth) : Promise.resolve(null),
  ]);
  const buildings = extractBuildingsMap([bldgNorth, bldgMid, bldgSouth]);
  return {
    loaded: true,
    error: null,
    westieBase,
    westieLod,
    westieProps: extractPropsMap(propsScene),
    studioAv,
    buildings,
    buildingsByArchetype: buildBuildingsByArchetypeMap(buildings, studioAv),
    triangleCounts: {
      westieBase: countObjectTriangles(westieBase),
      westieLod: westieLod ? countObjectTriangles(westieLod) : 0,
      westieProps: countObjectTriangles(propsScene),
      studioAv: countObjectTriangles(studioAv),
      buildingsNorth: bldgNorth ? countObjectTriangles(bldgNorth) : 0,
      buildingsMid: bldgMid ? countObjectTriangles(bldgMid) : 0,
      buildingsSouth: bldgSouth ? countObjectTriangles(bldgSouth) : 0,
    },
  };
}

/**
 * Generates a lightweight zero-network procedural studio/sky environment map via PMREMGenerator
 * so brass, silver rings, film reels, and fluted glass show crisp warm reflections without external HDRI.
 */
export function createProceduralEnvMap(renderer: THREE.WebGLRenderer): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();

  const domeGeo = new THREE.SphereGeometry(20, 16, 12);
  const pos = domeGeo.attributes.position;
  const cols = new Float32Array(pos.count * 3);
  const cTop = new THREE.Color(0xedf4ef);
  const cMid = new THREE.Color(0xd5e4df);
  const cBot = new THREE.Color(0x6b5c49);
  const tmp = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const ny = THREE.MathUtils.clamp(pos.getY(i) / 20, -1, 1);
    if (ny >= 0) {
      tmp.lerpColors(cMid, cTop, Math.sqrt(ny));
    } else {
      tmp.lerpColors(cMid, cBot, Math.sqrt(-ny));
    }
    cols[i * 3] = tmp.r;
    cols[i * 3 + 1] = tmp.g;
    cols[i * 3 + 2] = tmp.b;
  }
  domeGeo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  const domeMat = new THREE.MeshBasicMaterial({
    vertexColors: true,
    side: THREE.BackSide,
  });
  envScene.add(new THREE.Mesh(domeGeo, domeMat));

  // Two soft warm studio highlight cards for crisp brass & glass specular accents
  const cardGeo = new THREE.PlaneGeometry(9, 6);
  const warmCard = new THREE.Mesh(
    cardGeo,
    new THREE.MeshBasicMaterial({ color: 0xfff0d4, side: THREE.DoubleSide })
  );
  warmCard.position.set(10, 9, 8);
  warmCard.lookAt(0, 0, 0);
  envScene.add(warmCard);

  const coolCard = new THREE.Mesh(
    cardGeo,
    new THREE.MeshBasicMaterial({ color: 0xcbe4e0, side: THREE.DoubleSide })
  );
  coolCard.position.set(-11, 7, -8);
  coolCard.lookAt(0, 0, 0);
  envScene.add(coolCard);

  const rt = pmrem.fromScene(envScene, 0.04);
  domeGeo.dispose();
  domeMat.dispose();
  cardGeo.dispose();
  (warmCard.material as THREE.Material).dispose();
  (coolCard.material as THREE.Material).dispose();
  pmrem.dispose();

  return rt.texture;
}

/**
 * Pure DataTexture soft radial contact shadow (works identically in WebGL & Node.js tests).
 */
export function createRadialShadowDataTexture(size = 64): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  const half = (size - 1) * 0.5;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x - half) / half;
      const dy = (y - half) / half;
      const r = Math.min(1, Math.hypot(dx, dy));
      const falloff = Math.pow(1 - r * r, 1.85);
      const idx = (y * size + x) * 4;
      data[idx] = 24;
      data[idx + 1] = 34;
      data[idx + 2] = 30;
      data[idx + 3] = Math.round(falloff * 255);
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Pure DataTexture soft warm radial light glow for night window ground spill & lantern sprites.
 */
export function createWarmGlowDataTexture(size = 64): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  const half = (size - 1) * 0.5;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x - half) / half;
      const dy = (y - half) / half;
      const r = Math.min(1, Math.hypot(dx, dy));
      const alpha = Math.pow(1 - r, 2.2);
      const idx = (y * size + x) * 4;
      data[idx] = 255;
      data[idx + 1] = 204;
      data[idx + 2] = 122;
      data[idx + 3] = Math.round(alpha * 255);
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Vertical sine-ribbed normal map DataTexture giving Changhong (长虹) fluted glass authentic vertical refraction ribs.
 */
export function createFlutedGlassNormalTexture(width = 64, height = 16): THREE.DataTexture {
  const data = new Uint8Array(width * height * 4);
  const ribs = 10;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const u = x / width;
      const nx = Math.cos(u * Math.PI * 2 * ribs) * 0.58;
      const nz = Math.sqrt(Math.max(0.1, 1 - nx * nx));
      const idx = (y * width + x) * 4;
      data[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      data[idx + 1] = 128;
      data[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      data[idx + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, width, height, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 1);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Wires the Cycles-baked glTF PBR texture set (`map` in sRGB, `normalMap` + `roughnessMap` + `aoMap`
 * in linear Non-Color with `flipY = false`) from `westie-base.glb` onto the shared `westieFur` material.
 */
export function hydrateWestieSculptedMaterial(
  sourceRoot: THREE.Object3D,
  materials: SharedMaterialLibrary
): void {
  const furMat = materials.westieFur;
  if (furMat.userData.hydratedFromGlb) return;

  let gltfMat: THREE.MeshStandardMaterial | null = null;
  sourceRoot.traverse((child) => {
    if (gltfMat) return;
    const mesh = child as THREE.Mesh;
    if (!mesh.isMesh || !mesh.material) return;
    const candidate = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.MeshStandardMaterial;
    if (candidate && candidate !== furMat && (candidate.map || candidate.normalMap || candidate.roughnessMap)) {
      gltfMat = candidate;
    }
  });

  if (!gltfMat) return;
  const src = gltfMat as THREE.MeshStandardMaterial;

  if (src.map) {
    src.map.flipY = false;
    src.map.colorSpace = THREE.SRGBColorSpace;
    src.map.anisotropy = 4;
    furMat.map = src.map;
    furMat.emissiveMap = src.map;
  }
  if (src.normalMap) {
    src.normalMap.flipY = false;
    src.normalMap.colorSpace = THREE.NoColorSpace;
    src.normalMap.anisotropy = 4;
    furMat.normalMap = src.normalMap;
    furMat.normalScale.set(1.06, 1.06);
  }
  if (src.roughnessMap) {
    src.roughnessMap.flipY = false;
    src.roughnessMap.colorSpace = THREE.NoColorSpace;
    furMat.roughnessMap = src.roughnessMap;
    furMat.roughness = 1.0;
  }
  if (src.aoMap) {
    src.aoMap.flipY = false;
    src.aoMap.colorSpace = THREE.NoColorSpace;
    src.aoMap.channel = 0;
    furMat.aoMap = src.aoMap;
    furMat.aoMapIntensity = 0.58;
  }

  furMat.metalness = 0.0;
  furMat.vertexColors = !furMat.map;
  furMat.userData.hydratedFromGlb = true;
  furMat.needsUpdate = true;
}

const WINDOW_DAY_COLOR = new THREE.Color(0x90c4b8);
const WINDOW_NIGHT_COLOR = new THREE.Color(0xc99248);
const WINDOW_DAY_EMISSIVE = new THREE.Color(0xffd599);
const WINDOW_NIGHT_EMISSIVE = new THREE.Color(0xffaa36);

/**
 * Hydrates a cloned sculpted building GLB root (`bldg_<botId>`) by binding unified `BuildingMat`
 * (matte vertex-color shell with baked hemisphere AO) and `WindowGlass` (soft celadon daytime base
 * + warm amber `#ffd599` night lantern glow) and returning per-building material instances so
 * Lens/Lineage dimming and `setNightMix` work cleanly together.
 */
export function hydrateSculptedBuildingGlb(
  buildingRoot: THREE.Object3D,
  materials: SharedMaterialLibrary
): {
  shellMat: THREE.MeshStandardMaterial;
  windowMat: THREE.MeshStandardMaterial;
  unregisterWindow: () => void;
} {
  const shellMat = materials.buildingShell.clone();
  shellMat.userData.baseColor = new THREE.Color(0xffffff);

  const windowMat = materials.windowGlass.clone();
  windowMat.userData.baseColor = WINDOW_DAY_COLOR.clone();
  const unregisterWindow = materials.registerWindowGlass(windowMat);

  buildingRoot.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    const origMat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
    const origName = origMat?.name ?? '';
    const isWindow =
      origName === 'WindowGlass' ||
      mesh.name.includes('_windows') ||
      !mesh.geometry.attributes.color;

    mesh.castShadow = !isWindow;
    mesh.receiveShadow = true;
    mesh.material = isWindow ? windowMat : shellMat;
  });

  return { shellMat, windowMat, unregisterWindow };
}

/**
 * Creates the 6 distinct shared architectural/character material archetypes specified by Astra §3.4:
 * 1. 青瓷瓦 (Celadon Tile, roughness 0.44)
 * 2. 焦木 (Charred Wood, roughness 0.83)
 * 3. 青石 (Bluestone, roughness 0.90)
 * 4. 黄铜 (Warm Brass, metalness 0.65, roughness 0.35)
 * 5. 长虹玻璃 (Fluted Glass with vertical rib normal map & Fresnel edge sheen)
 * 6. 西高地雕塑奶白绒毛 (Sculpted Creamy-Ivory Westie Fur, normalMap + roughnessMap + warm plush sheen)
 */
export function createSharedMaterialLibrary(): SharedMaterialLibrary {
  const flutedNormalMap = createFlutedGlassNormalTexture();
  const contactShadowMap = createRadialShadowDataTexture();
  const softGlowMap = createWarmGlowDataTexture();
  const tracked: THREE.Material[] = [];
  const registeredWindowMaterials = new Set<THREE.MeshStandardMaterial>();
  let currentNightMix = 0;

  const register = <T extends THREE.Material>(m: T, baseHex?: number): T => {
    if (baseHex !== undefined) {
      m.userData.baseColor = new THREE.Color(baseHex);
    }
    tracked.push(m);
    return m;
  };

  // Warm unclipped milk-ivory multiplier (0xf8f3ea prevents #FFFFFF sun blow-out in day;
  // emissiveMap warm lantern-bounce lift prevents muddy grey shadows at night).
  // Tuned MeshStandardMaterial + lightweight 1-pass Fresnel velvet rim (zero MeshPhysical sheen LUT overhead!).
  const westieFur = new THREE.MeshStandardMaterial({
    color: 0xf8f3ea,
    vertexColors: false,
    roughness: 0.86,
    metalness: 0.0,
    flatShading: false,
    normalScale: new THREE.Vector2(1.06, 1.06),
    emissive: new THREE.Color(0xffe8c6),
    emissiveIntensity: 0.02,
    envMapIntensity: 0.68,
  });
  westieFur.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <dithering_fragment>',
      `
      vec3 furView = normalize(vViewPosition + vec3(0.0, 0.0, 1e-5));
      float furRim = 1.0 - clamp(dot(normal, furView), 0.0, 1.0);
      float furLuma = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
      gl_FragColor.rgb += vec3(0.11, 0.10, 0.088) * (furRim * furRim * furRim) * smoothstep(0.25, 0.65, furLuma);
      #include <dithering_fragment>
      `
    );
  };
  westieFur.customProgramCacheKey = () => 'orcamily-westie-fur-v1';
  register(westieFur, 0xf8f3ea);

  const westieGloss = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.11,
    metalness: 0.04,
    flatShading: false,
    envMapIntensity: 1.55,
  });
  // Keep baked dual milk-white corneal catchlights crisp and luminous in both day and night lighting
  westieGloss.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <dithering_fragment>',
      `
      float catchlightMask = smoothstep(0.55, 0.82, dot(vColor.rgb, vec3(0.3333)));
      gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(0.99, 0.985, 0.96), catchlightMask * 0.94);
      #include <dithering_fragment>
      `
    );
  };
  register(westieGloss, 0xffffff);

  const westiePropMatte = register(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.38,
      metalness: 0.06,
      flatShading: false,
      envMapIntensity: 1.02,
    }),
    0xffffff
  );

  const westiePropMetal = register(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.22,
      metalness: 0.78,
      flatShading: false,
      envMapIntensity: 1.38,
    }),
    0xffffff
  );

  const westiePropGlass = register(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.07,
      metalness: 0.12,
      flatShading: false,
      transparent: true,
      opacity: 1.0,
      depthWrite: false,
      envMapIntensity: 1.75,
    }),
    0xffffff
  );

  const buildingShell = register(
    new THREE.MeshStandardMaterial({
      name: 'BuildingMat',
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.78,
      metalness: 0.04,
      flatShading: true,
      side: THREE.DoubleSide,
      envMapIntensity: 0.62,
    }),
    0xffffff
  );

  // Soft celadon daytime glass (#90c4b8) + cozy warm amber (#ffd599 -> #ffaa36) lantern glow at night
  const windowGlass = register(
    new THREE.MeshStandardMaterial({
      name: 'WindowGlass',
      color: 0x90c4b8,
      vertexColors: false,
      roughness: 0.24,
      metalness: 0.08,
      flatShading: true,
      side: THREE.DoubleSide,
      emissive: new THREE.Color(0xffd599),
      emissiveIntensity: 0.08,
      envMapIntensity: 1.15,
    }),
    0x90c4b8
  );

  const applyWindowNightMix = (mat: THREE.MeshStandardMaterial, m: number) => {
    mat.color.lerpColors(WINDOW_DAY_COLOR, WINDOW_NIGHT_COLOR, m);
    mat.emissive.lerpColors(WINDOW_DAY_EMISSIVE, WINDOW_NIGHT_EMISSIVE, m);
    mat.emissiveIntensity = THREE.MathUtils.lerp(0.08, 1.15, m);
  };

  const registerWindowGlass = (mat: THREE.MeshStandardMaterial) => {
    registeredWindowMaterials.add(mat);
    applyWindowNightMix(mat, currentNightMix);
    return () => {
      registeredWindowMaterials.delete(mat);
    };
  };

  return {
    flutedNormalMap,
    contactShadowMap,
    softGlowMap,
    westieFur,
    westieGloss,
    westiePropMatte,
    westiePropMetal,
    westiePropGlass,
    buildingShell,
    windowGlass,
    registerWindowGlass,
    setNightMix(nightMix: number) {
      const m = THREE.MathUtils.clamp(nightMix, 0, 1);
      currentNightMix = m;
      // Day: subtle 0.02 warm subsurface scatter; Night: 0.16 warm lantern bounce via emissiveMap
      // (keeps dark obsidian eyes/nose at 0 emission while lifting white fur out of muddy grey!)
      westieFur.emissiveIntensity = THREE.MathUtils.lerp(0.02, 0.16, m);
      westieFur.envMapIntensity = THREE.MathUtils.lerp(0.66, 0.82, m);

      // Sculpted building windows: soft celadon day hint (0.08) -> cozy amber lantern glow (1.15) at night
      applyWindowNightMix(windowGlass, m);
      for (const wm of registeredWindowMaterials) {
        applyWindowNightMix(wm, m);
      }
    },
    makeCeladonTile: (colorHex = 0x2b6352) =>
      register(
        new THREE.MeshStandardMaterial({
          color: colorHex,
          roughness: 0.44,
          metalness: 0.08,
          flatShading: true,
        }),
        colorHex
      ),
    makeCharredWood: (colorHex = 0x4b3626) =>
      register(
        new THREE.MeshStandardMaterial({
          color: colorHex,
          roughness: 0.83,
          metalness: 0.04,
          flatShading: true,
        }),
        colorHex
      ),
    makeBluestone: (colorHex = 0xb5bdb5) =>
      register(
        new THREE.MeshStandardMaterial({
          color: colorHex,
          roughness: 0.9,
          metalness: 0.03,
          flatShading: true,
        }),
        colorHex
      ),
    makeWarmBrass: (colorHex = 0xd8b374) =>
      register(
        new THREE.MeshStandardMaterial({
          color: colorHex,
          roughness: 0.35,
          metalness: 0.65,
          envMapIntensity: 1.15,
          flatShading: true,
        }),
        colorHex
      ),
    makeFlutedGlass: (colorHex = 0xb4dad4) => {
      const mat = new THREE.MeshStandardMaterial({
        color: colorHex,
        roughness: 0.2,
        metalness: 0.14,
        normalMap: flutedNormalMap,
        normalScale: new THREE.Vector2(0.85, 0.15),
        transparent: true,
        opacity: 0.72,
        envMapIntensity: 1.35,
      });
      // Inject lightweight NaN-safe Fresnel edge highlight + subtle vertical flute shimmer
      mat.onBeforeCompile = (shader) => {
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <dithering_fragment>',
          `
          vec3 safeView = normalize(vViewPosition + vec3(0.0, 0.0, 1e-5));
          float ndv = clamp(abs(dot(normal, safeView)), 0.0, 1.0);
          float fres = (1.0 - ndv) * (1.0 - ndv);
          gl_FragColor.rgb += vec3(0.18, 0.24, 0.23) * fres;
          gl_FragColor.a = clamp(gl_FragColor.a + fres * 0.22, 0.0, 0.94);
          #include <dithering_fragment>
          `
        );
      };
      return register(mat, colorHex);
    },
    dispose() {
      flutedNormalMap.dispose();
      contactShadowMap.dispose();
      softGlowMap.dispose();
      registeredWindowMaterials.clear();
      for (const m of tracked) {
        m.dispose();
      }
      tracked.length = 0;
    },
  };
}

/**
 * Recursively disposes exclusive geometries and non-shared materials when tearing down a dynamic group.
 */
export function disposeObjectHierarchy(
  root: THREE.Object3D,
  keepMaterials?: Set<THREE.Material>
): void {
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry) {
      mesh.geometry.dispose();
    }
    const mat = mesh.material;
    if (Array.isArray(mat)) {
      for (const m of mat) {
        if (m && !keepMaterials?.has(m)) m.dispose();
      }
    } else if (mat && !keepMaterials?.has(mat)) {
      mat.dispose();
    }
  });
}
