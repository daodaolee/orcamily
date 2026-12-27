import * as THREE from 'three';
import type { BotConfig, ResidentState, WestiePropKind } from '../../protocol.ts';
import {
  hydrateWestieSculptedMaterial,
  type IslandGlbAssets,
  type SharedMaterialLibrary,
} from './assets.ts';

export const WESTIE_SCALE = 1.38;

// Shared immutable primitive geometries across all 10 Westies (saves 18 duplicate GPU geometries)
const SHARED_WESTIE_SHADOW_GEO = new THREE.PlaneGeometry(0.68, 0.78);
SHARED_WESTIE_SHADOW_GEO.rotateX(-Math.PI / 2);
const SHARED_WESTIE_HIT_GEO = new THREE.SphereGeometry(0.68, 7, 6);
const SHARED_WESTIE_HIT_MAT = new THREE.MeshBasicMaterial({ visible: false });

export interface WestieResidentRig {
  botId: string;
  root: THREE.Group;
  hitMesh: THREE.Mesh;
  usedGlb: boolean;
  isUsingLod: () => boolean;
  visibleMeshCount: number;
  homePosition: THREE.Vector3;
  homeRotationY: number;
  getHeadWorldPosition: () => [number, number, number];
  update: (params: {
    timeSec: number;
    dt: number;
    state: ResidentState;
    dimmed: boolean;
    hovered: boolean;
    selected: boolean;
    reducedMotion?: boolean;
    cameraWorldPos: THREE.Vector3;
  }) => void;
  dispose: () => void;
}

const PROP_NODE_BINDINGS: Record<
  WestiePropKind,
  Array<{ nodeName: string; target: 'head' | 'body'; materialKind?: 'matte' | 'metal' | 'glass' }>
> = {
  glasses: [
    { nodeName: 'prop_glasses_head', target: 'head' },
    { nodeName: 'prop_glasses_metal_head', target: 'head', materialKind: 'metal' },
    { nodeName: 'prop_glasses_lens_head', target: 'head', materialKind: 'glass' },
  ],
  'collar-ring': [
    { nodeName: 'prop_collar_body', target: 'body' },
    { nodeName: 'prop_collar_metal_body', target: 'body', materialKind: 'metal' },
  ],
  'narrow-shades': [
    { nodeName: 'prop_narrow_shades_head', target: 'head' },
    { nodeName: 'prop_narrow_shades_metal_head', target: 'head', materialKind: 'metal' },
    { nodeName: 'prop_narrow_shades_lens_head', target: 'head', materialKind: 'glass' },
  ],
  'wechat-ball': [{ nodeName: 'prop_wechat_ball_head', target: 'head' }],
  'black-pen': [
    { nodeName: 'prop_black_pen_head', target: 'head' },
    { nodeName: 'prop_black_pen_brass_head', target: 'head', materialKind: 'metal' },
  ],
  'orange-headphones': [
    { nodeName: 'prop_orange_headphones_head', target: 'head' },
    { nodeName: 'prop_orange_headphones_metal_head', target: 'head', materialKind: 'metal' },
  ],
  'bowlcut-chain': [
    { nodeName: 'prop_bowlcut_head', target: 'head' },
    { nodeName: 'prop_vest_body', target: 'body' },
    { nodeName: 'prop_gold_chain_body', target: 'body', materialKind: 'metal' },
  ],
  'yellow-hardhat': [
    { nodeName: 'prop_yellow_hardhat_head', target: 'head' },
    { nodeName: 'prop_yellow_hardhat_lens_head', target: 'head', materialKind: 'glass' },
  ],
  'blue-beanie': [{ nodeName: 'prop_blue_beanie_head', target: 'head' }],
  baguette: [{ nodeName: 'prop_baguette_head', target: 'head' }],
};

function applyWestieBaseMaterials(
  obj: THREE.Object3D,
  materials: SharedMaterialLibrary
): number {
  hydrateWestieSculptedMaterial(obj, materials);
  let meshes = 0;
  obj.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (mesh.isMesh) {
      const isGloss = mesh.name.includes('gloss');
      mesh.material = isGloss ? materials.westieGloss : materials.westieFur;
      mesh.castShadow = !isGloss;
      mesh.receiveShadow = true;
      meshes++;
    }
  });
  return meshes;
}

function applySharedMaterialToClone(
  obj: THREE.Object3D,
  mat: THREE.MeshStandardMaterial,
  castShadow = true
): number {
  let meshes = 0;
  obj.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (mesh.isMesh) {
      mesh.material = mat;
      mesh.castShadow = castShadow;
      mesh.receiveShadow = true;
      meshes++;
    }
  });
  return meshes;
}

/**
 * Builds a rounded procedural fallback Westie only if GLB loading is unavailable.
 */
function buildProceduralFallbackWestie(materials: SharedMaterialLibrary): {
  bodyPivot: THREE.Group;
  headPivot: THREE.Object3D;
  tailPivot: THREE.Object3D;
  earL: THREE.Object3D | null;
  earR: THREE.Object3D | null;
  meshCount: number;
} {
  const furMat = new THREE.MeshStandardMaterial({
    color: 0xf7f4ec,
    roughness: 0.82,
    flatShading: false,
  });
  const coalMat = new THREE.MeshStandardMaterial({
    color: 0x17181b,
    roughness: 0.14,
    flatShading: false,
  });

  const bodyPivot = new THREE.Group();
  const torso = new THREE.Mesh(new THREE.IcosahedronGeometry(0.19, 1), furMat);
  torso.scale.set(0.88, 0.78, 1.18);
  torso.position.set(0, 0.23, 0);
  torso.castShadow = true;
  bodyPivot.add(torso);

  const tailPivot = new THREE.Group();
  tailPivot.position.set(0, 0.3, -0.2);
  const tail = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.22, 6), furMat);
  tail.position.set(0, 0.1, -0.02);
  tail.rotation.x = -0.3;
  tailPivot.add(tail);
  bodyPivot.add(tailPivot);

  const headPivot = new THREE.Group();
  headPivot.position.set(0, 0.385, 0.14);
  const head = new THREE.Mesh(new THREE.IcosahedronGeometry(0.175, 1), furMat);
  head.scale.set(1.12, 0.96, 0.95);
  head.position.set(0, 0.09, 0.01);
  head.castShadow = true;
  const nose = new THREE.Mesh(new THREE.IcosahedronGeometry(0.036, 1), coalMat);
  nose.position.set(0, 0.075, 0.2);
  headPivot.add(head, nose);

  const earL = new THREE.Mesh(new THREE.ConeGeometry(0.055, 0.15, 5), furMat);
  earL.position.set(0.1, 0.22, 0);
  earL.rotation.z = -0.2;
  const earR = new THREE.Mesh(new THREE.ConeGeometry(0.055, 0.15, 5), furMat);
  earR.position.set(-0.1, 0.22, 0);
  earR.rotation.z = 0.2;
  headPivot.add(earL, earR);
  bodyPivot.add(headPivot);

  void materials;
  return { bodyPivot, headPivot, tailPivot, earL, earR, meshCount: 6 };
}

/**
 * Creates one of the 10 West Highland White Terrier island residents using the shared
 * Blender 5.3.1 `westie-base.glb` chrysanthemum-face model + calibrated `westie-props.glb` V3 props,
 * scaled to `1.38x` with soft dynamic paw contact shadows and responsive micro-interactions.
 */
export function createWestieResident(
  bot: BotConfig,
  sampleGroundY: (x: number, z: number) => number,
  materials: SharedMaterialLibrary,
  glbAssets?: IslandGlbAssets | null
): WestieResidentRig {
  const isCentralPlaza = bot.district === 'central' || bot.building === 'beacon-plaza';
  const gateDist = isCentralPlaza ? 2.18 : 1.78;
  const wx = bot.position[0] + Math.sin(bot.facingAngle) * gateDist;
  const wz = bot.position[2] + Math.cos(bot.facingAngle) * gateDist;
  const wy = Math.max(0.36, sampleGroundY(wx, wz));

  const root = new THREE.Group();
  root.position.set(wx, wy, wz);
  root.rotation.y = bot.facingAngle;
  root.userData = { pickKind: 'bot', botId: bot.id };

  const homePosition = new THREE.Vector3(wx, wy, wz);
  const homeRotationY = bot.facingAngle;

  const scaleGroup = new THREE.Group();
  scaleGroup.scale.setScalar(WESTIE_SCALE);
  root.add(scaleGroup);

  let bodyPivot: THREE.Object3D;
  let headPivot: THREE.Object3D;
  let tailPivot: THREE.Object3D;
  let earL: THREE.Object3D | null = null;
  let earR: THREE.Object3D | null = null;
  let bodyMesh: THREE.Mesh | null = null;
  let highBodyGeo: THREE.BufferGeometry | null = null;
  let lodBodyGeo: THREE.BufferGeometry | null = null;
  let usingLod = false;
  let usedGlb = false;
  let visibleMeshCount = 0;

  if (glbAssets?.loaded && glbAssets.westieBase) {
    usedGlb = true;
    const cloned = glbAssets.westieBase.clone(true);
    visibleMeshCount += applyWestieBaseMaterials(cloned, materials);

    bodyPivot = cloned.getObjectByName('body') ?? cloned;
    headPivot = cloned.getObjectByName('head') ?? bodyPivot;
    tailPivot = cloned.getObjectByName('tail') ?? bodyPivot;
    earL = cloned.getObjectByName('ear_L') ?? null;
    earR = cloned.getObjectByName('ear_R') ?? null;

    if ((bodyPivot as THREE.Mesh).isMesh) {
      bodyMesh = bodyPivot as THREE.Mesh;
      highBodyGeo = bodyMesh.geometry;
      const lodBodyObj = glbAssets.westieLod?.getObjectByName('body') as THREE.Mesh | undefined;
      if (lodBodyObj?.isMesh && lodBodyObj.geometry) {
        lodBodyGeo = lodBodyObj.geometry;
      }
    }

    // Attach calibrated V3 signature prop(s) onto head/body nodes
    const bindings = PROP_NODE_BINDINGS[bot.prop] ?? [];
    for (const b of bindings) {
      const template = glbAssets.westieProps.get(b.nodeName);
      if (!template) continue;
      const propClone = template.clone(true);
      // Reset local offset because prop nodes were exported relative to head/body pivot in westie-props.glb
      propClone.position.set(0, 0, 0);
      propClone.rotation.set(0, 0, 0);
      propClone.scale.setScalar(1);
      const targetMat =
        b.materialKind === 'metal'
          ? materials.westiePropMetal
          : b.materialKind === 'glass'
            ? materials.westiePropGlass
            : materials.westiePropMatte;
      visibleMeshCount += applySharedMaterialToClone(
        propClone,
        targetMat,
        b.materialKind !== 'glass'
      );

      if (b.target === 'head') {
        headPivot.add(propClone);
      } else {
        bodyPivot.add(propClone);
      }
    }

    // Tilted knit beanie covers ear_L (+X) while leaving ear_R (-X) perkily exposed!
    if (bot.prop === 'blue-beanie' && earL) {
      earL.visible = false;
      visibleMeshCount = Math.max(1, visibleMeshCount - 1);
    }

    scaleGroup.add(cloned);
  } else {
    const fb = buildProceduralFallbackWestie(materials);
    bodyPivot = fb.bodyPivot;
    headPivot = fb.headPivot;
    tailPivot = fb.tailPivot;
    earL = fb.earL;
    earR = fb.earR;
    visibleMeshCount = fb.meshCount;
    scaleGroup.add(fb.bodyPivot);
  }

  // Soft elliptical paw contact shadow hugging the ground (scales & fades as Westie hops!)
  const shadowMat = new THREE.MeshBasicMaterial({
    map: materials.contactShadowMap,
    transparent: true,
    opacity: 0.22,
    depthWrite: false,
  });
  const contactShadow = new THREE.Mesh(SHARED_WESTIE_SHADOW_GEO, shadowMat);
  contactShadow.position.set(0, 0.022, 0.03);
  root.add(contactShadow);

  // Generous invisible click/hover pick sphere scaled for the 1.38x resident
  const hitMesh = new THREE.Mesh(SHARED_WESTIE_HIT_GEO, SHARED_WESTIE_HIT_MAT);
  hitMesh.position.y = 0.48;
  hitMesh.userData = { pickKind: 'bot', botId: bot.id };
  root.add(hitMesh);

  // Capture base rest transforms from Blender GLB
  const baseBodyY = bodyPivot.position.y;
  const baseBodyRot = bodyPivot.rotation.clone();
  const baseHeadRot = headPivot.rotation.clone();
  const baseTailRot = tailPivot.rotation.clone();
  const baseEarLZ = earL ? earL.rotation.z : 0;
  const baseEarRZ = earR ? earR.rotation.z : 0;
  // Unified v0.3 Hunyuan3D-2.1 sculpt keeps head + body in one seamless mesh (`head` is an Empty anchor):
  // lock headPivot rotation to bodyPivot so glasses/hats/mouth props stay 100% flush with zero neck seam!
  const isUnifiedSculpt = headPivot === bodyPivot || !(headPivot as THREE.Mesh).isMesh;
  const hasSeparateTail = tailPivot !== bodyPivot && (tailPivot as THREE.Mesh).isMesh;

  // Signature personality rest pose tweaks matching V3 avatars
  const personalityPitch =
    bot.prop === 'narrow-shades' ? -0.05 : bot.prop === 'glasses' ? -0.025 : 0.0;
  const personalityRoll =
    bot.prop === 'glasses' ? 0.045 : bot.prop === 'blue-beanie' ? -0.035 : 0.0;

  const phaseOffset = bot.position[0] * 0.7 + bot.position[2] * 0.5;
  let hoverBlend = 0;
  let selectBlend = 0;
  let greetTimer = 0;
  let wasSelected = false;

  const headWorldTmp = new THREE.Vector3();

  const getHeadWorldPosition = (): [number, number, number] => {
    root.updateMatrixWorld(true);
    headPivot.getWorldPosition(headWorldTmp);
    // Offset slightly from head anchor (y=0.45) to exact center of cranium/eyes (y~0.54)
    return [headWorldTmp.x, headWorldTmp.y + 0.09 * WESTIE_SCALE, headWorldTmp.z];
  };

  const update: WestieResidentRig['update'] = ({
    timeSec,
    dt,
    state,
    dimmed,
    hovered,
    selected,
    reducedMotion,
    cameraWorldPos,
  }) => {
    if (reducedMotion) timeSec = 0;
    const t = timeSec + phaseOffset;
    const smoothAlpha = dt <= 0 ? 1 : Math.min(1, dt * 11.0);
    hoverBlend = THREE.MathUtils.lerp(hoverBlend, hovered ? 1 : 0, smoothAlpha);
    selectBlend = THREE.MathUtils.lerp(selectBlend, selected ? 1 : 0, smoothAlpha * 0.8);

    if (!reducedMotion && selected && !wasSelected) {
      greetTimer = 0.85; // brief joyful greeting bounce on selection!
    }
    wasSelected = selected;
    if (greetTimer > 0 && dt > 0) {
      greetTimer = Math.max(0, greetTimer - dt);
    }

    let hop = 0;
    let breath = 0;
    let targetBodyYaw = 0;
    let targetPitch = personalityPitch;
    let targetRoll = personalityRoll;
    let targetHeadYaw = baseHeadRot.y;
    let tailWag = 0;
    let earPerk = 0;

    if (state === 'working') {
      // Faces slightly toward workbench/courtyard activity with rhythmic playful terrier hop!
      hop = Math.abs(Math.sin(t * 4.5)) * 0.088;
      breath = Math.sin(t * 4.5) * 0.012;
      targetBodyYaw = -0.3 + Math.sin(t * 2.2) * 0.22;
      targetPitch -= 0.045;
      targetRoll += Math.sin(t * 4.5) * 0.068;
      tailWag = Math.sin(t * 11.5) * 0.42;
      earPerk = 0.06 + Math.sin(t * 9.0) * 0.05;
    } else if (state === 'attention') {
      // Sits attentively at doorway looking up with inquisitive terrier tilt waiting for owner!
      hop = Math.max(0, Math.sin(t * 2.5)) * 0.022;
      breath = Math.sin(t * 2.5) * 0.011;
      targetBodyYaw = 0.0;
      targetPitch -= 0.095;
      targetRoll += Math.sin(t * 2.5) * 0.105;
      tailWag = Math.sin(t * 5.2) * 0.24;
      earPerk = 0.12 + Math.sin(t * 5.0) * 0.06;
    } else if (state === 'scheduled') {
      // Calm watchfulness + unhurried gentle sway
      hop = Math.max(0, Math.sin(t * 1.8)) * 0.014;
      breath = Math.sin(t * 1.8) * 0.009;
      targetBodyYaw = Math.sin(t * 0.6) * 0.085;
      targetRoll += Math.sin(t * 0.95) * 0.036;
      tailWag = Math.sin(t * 3.8) * 0.22;
    } else {
      // Peaceful seamless plush breathing & subtle warm sway (zero neck-seam tearing!)
      breath = Math.sin(t * 1.55) * 0.011;
      targetBodyYaw = Math.sin(t * 0.72) * 0.042;
      targetPitch += Math.sin(t * 1.55) * 0.014;
      targetRoll += Math.sin(t * 1.05) * 0.018;
      tailWag = Math.sin(t * 1.6) * 0.1;
    }

    // Hover micro-interaction (80-150ms): perks posture & joyful micro-wiggle
    if (hoverBlend > 0.01) {
      hop += 0.022 * hoverBlend;
      targetPitch -= 0.075 * hoverBlend;
      targetRoll += Math.sin(timeSec * 9.5) * 0.048 * hoverBlend;
      earPerk += (0.14 + Math.sin(timeSec * 12.0) * 0.08) * hoverBlend;
      tailWag += Math.sin(timeSec * 10.0) * 0.22 * hoverBlend;
    }

    // Selected greeting: smoothly turns toward camera & gives a warm welcome bounce
    if (selectBlend > 0.01) {
      const worldToCamYaw = Math.atan2(
        cameraWorldPos.x - root.position.x,
        cameraWorldPos.z - root.position.z
      );
      let relYaw = worldToCamYaw - root.rotation.y;
      relYaw = Math.atan2(Math.sin(relYaw), Math.cos(relYaw));
      const maxBodyTurn = isUnifiedSculpt ? 1.28 : 1.05;
      const clampedBodyTurn = THREE.MathUtils.clamp(relYaw, -maxBodyTurn, maxBodyTurn);
      targetBodyYaw = THREE.MathUtils.lerp(targetBodyYaw, clampedBodyTurn, selectBlend);
      if (!isUnifiedSculpt) {
        targetHeadYaw += THREE.MathUtils.clamp(relYaw - clampedBodyTurn, -0.45, 0.45) * selectBlend;
      }
      targetPitch = THREE.MathUtils.lerp(targetPitch, -0.075, selectBlend);
      earPerk += 0.12 * selectBlend;

      if (greetTimer > 0) {
        hop = Math.max(hop, Math.sin((greetTimer / 0.85) * Math.PI * 2) * 0.075 * selectBlend);
      }
    }

    bodyPivot.position.y = baseBodyY + hop;
    bodyPivot.scale.set(1 - breath * 0.35, 1 + breath, 1 - breath * 0.35);

    if (isUnifiedSculpt) {
      bodyPivot.rotation.set(
        baseBodyRot.x + targetPitch,
        baseBodyRot.y + targetBodyYaw,
        baseBodyRot.z + targetRoll
      );
      headPivot.rotation.copy(baseHeadRot);
    } else {
      bodyPivot.rotation.set(baseBodyRot.x, baseBodyRot.y + targetBodyYaw, baseBodyRot.z);
      headPivot.rotation.set(
        baseHeadRot.x + targetPitch,
        targetHeadYaw,
        baseHeadRot.z + targetRoll
      );
    }

    if (hasSeparateTail) {
      tailPivot.rotation.z = baseTailRot.z + tailWag;
    }
    if (earL) earL.rotation.z = baseEarLZ - earPerk;
    if (earR) earR.rotation.z = baseEarRZ + earPerk;

    // Distance-based overview LOD switching (keeping full 17.2k westie-base.glb for < 7.5m close-ups & selection,
    // and UV-identical 6.0k westie-lod.glb for overview distances > 8.2m with hysteresis preventing flicker!)
    if (bodyMesh && highBodyGeo && lodBodyGeo) {
      const dist = cameraWorldPos.distanceTo(root.position);
      const nextUseLod = selected ? false : usingLod ? dist >= 7.5 : dist > 8.2;
      if (nextUseLod !== usingLod) {
        usingLod = nextUseLod;
        bodyMesh.geometry = usingLod ? lodBodyGeo : highBodyGeo;
      }
    }

    // Contact shadow shrinks & softens dynamically as the Westie hops off the ground
    const hopLift = THREE.MathUtils.clamp(hop / 0.14, 0, 1);
    const dimScale = dimmed ? 0.93 : 1.0;
    scaleGroup.scale.setScalar(WESTIE_SCALE * dimScale);
    contactShadow.scale.setScalar((1.0 - hopLift * 0.28) * dimScale);
    shadowMat.opacity = (dimmed ? 0.13 : 0.23) * (1.0 - hopLift * 0.48);
  };

  const dispose = () => {
    manualWestieRegistry?.delete(bot.id);
    shadowMat.dispose();
    if (!usedGlb) {
      scaleGroup.traverse((obj) => {
        const m = obj as THREE.Mesh;
        if (m.geometry) m.geometry.dispose();
      });
    }
  };

  const rig: WestieResidentRig = {
    botId: bot.id,
    root,
    hitMesh,
    usedGlb,
    isUsingLod: () => usingLod,
    visibleMeshCount,
    homePosition,
    homeRotationY,
    getHeadWorldPosition,
    update,
    dispose,
  };

  if (manualWestieRegistry) {
    manualWestieRegistry.set(bot.id, rig);
  }

  return rig;
}

const manualWestieRegistry: Map<string, WestieResidentRig> | null =
  typeof window !== 'undefined' && window.location?.search?.includes('manual')
    ? (() => {
        const reg = new Map<string, WestieResidentRig>();
        (
          window as unknown as {
            __orcamilyWestieRigs?: Map<string, WestieResidentRig>;
          }
        ).__orcamilyWestieRigs = reg;
        return reg;
      })()
    : null;
