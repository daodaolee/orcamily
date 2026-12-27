import type { IslandViewMode } from '../registry.ts';
import * as THREE from 'three';
import { isTransfer } from '../../protocol.ts';
import type {
  BotConfig,
  BoundaryCardConfig,
  CapabilityTag,
  LineageBridge,
  TagMeta,
} from '../../protocol.ts';
import { disposeObjectHierarchy } from './assets.ts';

export interface LensOverlapArcItem {
  cardId: string;
  tag: CapabilityTag;
  botIds: string[];
  group: THREE.Group;
  hitMeshes: THREE.Mesh[];
  emblem: THREE.Mesh;
  emblemMat: THREE.MeshStandardMaterial;
}

export interface LineageBridgeArcItem {
  bridge: LineageBridge;
  historicalLabel: string | null;
  involvedBotIds: string[];
  group: THREE.Group;
  curve: THREE.QuadraticBezierCurve3;
  hitMeshes: THREE.Mesh[];
  emblem: THREE.Mesh;
  messenger: THREE.Mesh;
  historicalStele: THREE.Group | null;
  tubeMat: THREE.MeshStandardMaterial;
  emblemMat: THREE.MeshStandardMaterial;
  steleGlowMat?: THREE.MeshStandardMaterial;
  phase: number;
}

export interface BridgesSystemRig {
  root: THREE.Group;
  getActivePickableMeshes: () => THREE.Mesh[];
  getActiveConnectedBotIds: () => Set<string>;
  getPrimaryActiveBridgeId: () => string | null;
  rebuild: (
    bots: BotConfig[],
    tags: TagMeta[],
    boundaryCards: BoundaryCardConfig[],
    bridges: LineageBridge[],
    sampleGroundY: (x: number, z: number) => number
  ) => void;
  update: (params: {
    timeSec: number;
    mode: IslandViewMode;
    activeLensTag: CapabilityTag | null;
    selectedDate: string | null;
    focusBotId: string | null;
    selectedBridgeId: string | null;
    suppressLineage?: boolean;
    flight?: number;
    reducedMotion?: boolean;
    nightMix: number;
    hoveredPickId: string | null;
  }) => void;
  dispose: () => void;
}

/**
 * Extracts historical predecessor label cleanly whether provided via `historicalPredecessor`,
 * `fromHistoricalLabel`, predecessor evidence ref, or a retired `fromBotId` absent from active bots.
 */
export function resolveHistoricalPredecessorLabel(
  bridge: LineageBridge,
  activeBotIds?: Set<string>
): string | null {
  const ext = bridge as LineageBridge & {
    historicalPredecessor?: string | { id?: string; label?: string; name?: string };
  };
  if (typeof ext.historicalPredecessor === 'string' && ext.historicalPredecessor.trim()) {
    return ext.historicalPredecessor.trim();
  }
  if (ext.historicalPredecessor && typeof ext.historicalPredecessor === 'object') {
    const lbl = ext.historicalPredecessor.label ?? ext.historicalPredecessor.name ?? ext.historicalPredecessor.id;
    if (lbl) return String(lbl);
  }
  if (bridge.fromHistoricalLabel && bridge.fromHistoricalLabel.trim()) {
    return bridge.fromHistoricalLabel.trim();
  }
  const predEv = bridge.evidence?.find((e) => e.kind === 'predecessor');
  if (predEv && (predEv.copyText || predEv.label)) {
    return predEv.copyText || predEv.label;
  }
  if (activeBotIds && bridge.fromBotId && !activeBotIds.has(bridge.fromBotId)) {
    return bridge.fromBotId;
  }
  return null;
}

/**
 * Computes a scenic, collision-free coastal/terrace position beside `toBot` for a Historical Predecessor Stele
 * so retired predecessor handoffs originate locally beside the receiving courtyard rather than the central plaza.
 */
function computeHistoricalSteleAnchor(
  toBot: BotConfig,
  variantIdx: number,
  allBots: BotConfig[],
  sampleGroundY: (x: number, z: number) => number
): [number, number, number] {
  // Prefer flanking lateral angles beside the courtyard so both stele and receiving courtyard stay clearly visible!
  const candidateAngles = [
    toBot.facingAngle - 1.12 - variantIdx * 0.42,
    toBot.facingAngle + 1.12 + variantIdx * 0.42,
    toBot.facingAngle - 1.65,
    toBot.facingAngle + 1.65,
  ];
  const dist = 2.65;

  for (const ang of candidateAngles) {
    const sx = toBot.position[0] + Math.sin(ang) * dist;
    const sz = toBot.position[2] + Math.cos(ang) * dist;
    const sy = sampleGroundY(sx, sz);
    if (sy < 0.28) continue; // keep stele on dry terrace/shore
    const tooClose = allBots.some(
      (other) => other.id !== toBot.id && Math.hypot(sx - other.position[0], sz - other.position[2]) < 2.2
    );
    if (!tooClose) {
      return [sx, sy, sz];
    }
  }

  const fallbackX = toBot.position[0] * 0.76;
  const fallbackZ = toBot.position[2] * 0.76;
  return [fallbackX, Math.max(0.4, sampleGroundY(fallbackX, fallbackZ)), fallbackZ];
}

function buildHistoricalPredecessorStele(
  anchor: [number, number, number],
  toBotPos: [number, number, number],
  pickData: Record<string, unknown>
): { group: THREE.Group; glowMat: THREE.MeshStandardMaterial; hitMesh: THREE.Mesh } {
  const group = new THREE.Group();
  group.position.set(anchor[0], anchor[1], anchor[2]);
  group.rotation.y = Math.atan2(toBotPos[0] - anchor[0], toBotPos[2] - anchor[2]);

  const stoneMat = new THREE.MeshStandardMaterial({
    color: 0x8a9993,
    roughness: 0.86,
    flatShading: true,
  });
  const glowMat = new THREE.MeshStandardMaterial({
    color: 0xf4cf82,
    emissive: 0xebb14d,
    emissiveIntensity: 0.95,
    roughness: 0.32,
    flatShading: true,
  });

  // Stepped bluestone pedestal
  const base1 = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.48, 0.12, 6), stoneMat);
  base1.position.y = 0.06;
  base1.castShadow = true;
  const base2 = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.1, 0.32), stoneMat);
  base2.position.y = 0.16;

  // Weathered historical tablet + glowing brass memory rune inlay & lantern crown
  const tablet = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.68, 0.15), stoneMat);
  tablet.position.y = 0.54;
  tablet.castShadow = true;

  const runeStrip = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.42, 0.17), glowMat);
  runeStrip.position.y = 0.56;

  const crown = new THREE.Mesh(new THREE.OctahedronGeometry(0.14, 0), glowMat);
  crown.position.y = 1.02;

  // Warm ground ring highlighting the historical predecessor origin
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(0.48, 0.62, 18),
    new THREE.MeshBasicMaterial({
      color: 0xefc268,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.04;

  const hitMesh = new THREE.Mesh(
    new THREE.CylinderGeometry(0.65, 0.65, 1.35, 8),
    new THREE.MeshBasicMaterial({ visible: false })
  );
  hitMesh.position.y = 0.65;
  hitMesh.userData = pickData;

  group.add(base1, base2, tablet, runeStrip, crown, ring, hitMesh);
  return { group, glowMat, hitMesh };
}

function makeArcCurve(
  a: [number, number, number],
  b: [number, number, number],
  sampleGroundY: (x: number, z: number) => number,
  startHeightOffset = 1.35,
  endHeightOffset = 1.35,
  liftExtra = 0
): THREE.QuadraticBezierCurve3 {
  const ay = Math.max(a[1], sampleGroundY(a[0], a[2])) + startHeightOffset;
  const by = Math.max(b[1], sampleGroundY(b[0], b[2])) + endHeightOffset;
  const dist = Math.hypot(b[0] - a[0], b[2] - a[2]);
  const midX = (a[0] + b[0]) * 0.5;
  const midZ = (a[2] + b[2]) * 0.5;
  const midGround = Math.max(ay, by, sampleGroundY(midX, midZ) + 1.15);
  const apexY = midGround + Math.min(3.4, 0.85 + dist * 0.22) + liftExtra;

  return new THREE.QuadraticBezierCurve3(
    new THREE.Vector3(a[0], ay, a[2]),
    new THREE.Vector3(midX, apexY, midZ),
    new THREE.Vector3(b[0], by, b[2])
  );
}

export function createBridgesSystem(): BridgesSystemRig {
  const root = new THREE.Group();
  let activePickableMeshes: THREE.Mesh[] = [];
  const activeConnectedBotIds = new Set<string>();
  let primaryActiveBridgeId: string | null = null;

  let lensItems: LensOverlapArcItem[] = [];
  let lineageItems: LineageBridgeArcItem[] = [];
  let tagMetaById = new Map<CapabilityTag, TagMeta>();
  let lastStructureFingerprint = '';

  const clearAndDisposeChildren = () => {
    while (root.children.length > 0) {
      const child = root.children[0];
      root.remove(child);
      disposeObjectHierarchy(child);
    }
    activePickableMeshes = [];
    activeConnectedBotIds.clear();
    primaryActiveBridgeId = null;
    lensItems = [];
    lineageItems = [];
  };

  const rebuild: BridgesSystemRig['rebuild'] = (
    bots,
    tags,
    boundaryCards,
    bridges,
    sampleGroundY
  ) => {
    tagMetaById = new Map(tags.map((t) => [t.id, t]));
    bridges = bridges.filter(isTransfer);

    const activeBotIds = new Set(bots.map((b) => b.id));

    // Structure fingerprint check: skip expensive geometry rebuild when only live status changed!
    const nextFp = [
      bots.map((b) => `${b.id}:${b.position[0]},${b.position[2]}`).join(';'),
      boundaryCards.map((c) => `${c.id}:${c.tag}:${c.botIds.join(',')}`).join(';'),
      bridges
        .map(
          (br) =>
            `${br.id}:${br.kind}:${br.date}:${br.fromBotId}->${br.toBotId}:${resolveHistoricalPredecessorLabel(br, activeBotIds) ?? ''}`
        )
        .join(';'),
    ].join('||');

    if (nextFp === lastStructureFingerprint && (lensItems.length > 0 || lineageItems.length > 0)) {
      const byId = new Map(bridges.map(b => [b.id, b]));
      for (const item of lineageItems) {
        item.bridge = byId.get(item.bridge.id)!;
        for (const mesh of item.hitMeshes) mesh.userData.title = item.bridge.title;
      }
      for (const item of lensItems) {
        const card = boundaryCards.find(c => c.id === item.cardId)!;
        for (const mesh of item.hitMeshes) mesh.userData.title = card.title;
      }
      return;
    }
    lastStructureFingerprint = nextFp;

    clearAndDisposeChildren();
    const botById = new Map(bots.map((b) => [b.id, b]));

    // 1. Lens Overlap Arcs (slender dashed segments + apex diamond pick node)
    for (const card of boundaryCards) {
      const validBots = card.botIds
        .map((id) => botById.get(id))
        .filter((b): b is BotConfig => Boolean(b));
      if (validBots.length < 2) continue;

      const tagMeta = tagMetaById.get(card.tag);
      const baseHex = new THREE.Color(tagMeta?.dayColor ?? '#235B4B');

      const group = new THREE.Group();
      group.visible = false;

      const emblemMat = new THREE.MeshStandardMaterial({
        color: baseHex,
        emissive: baseHex,
        emissiveIntensity: 0.36,
        roughness: 0.35,
        flatShading: true,
      });

      const hitMeshes: THREE.Mesh[] = [];
      let primaryApex = new THREE.Vector3();

      for (let i = 0; i < validBots.length - 1; i++) {
        const bA = validBots[i];
        const bB = validBots[i + 1];
        const curve = makeArcCurve(bA.position, bB.position, sampleGroundY, 1.35, 1.35, i * 0.32);

        const dashCount = 16;
        for (let d = 1; d < dashCount; d++) {
          const u = d / dashCount;
          const pt = curve.getPoint(u);
          const nextPt = curve.getPoint(Math.min(1, u + 0.032));
          const dashMesh = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.055, 0.26), emblemMat);
          dashMesh.position.copy(pt);
          dashMesh.lookAt(nextPt);
          group.add(dashMesh);
        }

        if (i === 0) {
          primaryApex = curve.getPoint(0.5);
        }

        const hitTube = new THREE.Mesh(
          new THREE.TubeGeometry(curve, 18, 0.32, 6, false),
          new THREE.MeshBasicMaterial({ visible: false })
        );
        hitTube.userData = {
          pickKind: 'boundary',
          pickId: card.id,
          cardId: card.id,
          title: `对照：${card.title}`,
        };
        group.add(hitTube);
        hitMeshes.push(hitTube);
      }

      const emblem = new THREE.Mesh(new THREE.OctahedronGeometry(0.22, 0), emblemMat);
      emblem.position.copy(primaryApex);
      emblem.userData = {
        pickKind: 'boundary',
        pickId: card.id,
        cardId: card.id,
        title: `对照：${card.title}`,
      };
      group.add(emblem);
      hitMeshes.push(emblem);

      root.add(group);
      lensItems.push({
        cardId: card.id,
        tag: card.tag,
        botIds: card.botIds,
        group,
        hitMeshes,
        emblem,
        emblemMat,
      });
    }

    // 2. Lineage Causal Bridges (Refined 0.032 slender radius + Historical Predecessor Steles!)
    const histCountByTarget = new Map<string, number>();

    bridges.forEach((bridge, idx) => {
      const bTo = botById.get(bridge.toBotId);
      if (!bTo) return;

      const historicalLabel = resolveHistoricalPredecessorLabel(bridge, activeBotIds);
      const bFrom = historicalLabel ? null : botById.get(bridge.fromBotId);
      if (!historicalLabel && (!bFrom || bFrom.id === bTo.id)) return;

      const group = new THREE.Group();
      group.visible = false;

      const hitMeshes: THREE.Mesh[] = [];
      const pickData = {
        pickKind: 'bridge',
        pickId: bridge.id,
        bridgeId: bridge.id,
        title: bridge.title,
      };

      let startPos: [number, number, number];
      let startLift = 1.32;
      let historicalStele: THREE.Group | null = null;
      let steleGlowMat: THREE.MeshStandardMaterial | undefined;
      const involvedBotIds: string[] = [bTo.id];

      if (historicalLabel) {
        const vIdx = histCountByTarget.get(bTo.id) ?? 0;
        histCountByTarget.set(bTo.id, vIdx + 1);
        startPos = computeHistoricalSteleAnchor(bTo, vIdx, bots, sampleGroundY);
        startLift = 1.04; // launches right from the glowing crown of the Historical Stele!
        const steleBuilt = buildHistoricalPredecessorStele(startPos, bTo.position, pickData);
        historicalStele = steleBuilt.group;
        steleGlowMat = steleBuilt.glowMat;
        group.add(historicalStele);
        hitMeshes.push(steleBuilt.hitMesh);
      } else if (bFrom) {
        startPos = bFrom.position;
        involvedBotIds.push(bFrom.id);
      } else {
        return;
      }

      const curve = makeArcCurve(
        startPos,
        bTo.position,
        sampleGroundY,
        startLift,
        1.32,
        historicalLabel ? 0.0 : (idx % 2) * 0.2
      );

      const tubeMat = new THREE.MeshStandardMaterial({
        color: 0xe2b154, emissive: 0xefb954, emissiveIntensity: 0.75,
        roughness: 0.32, transparent: true, opacity: 0.94, flatShading: true,
      });
      group.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 32, 0.044, 6, false), tubeMat));

      // Generous invisible 0.34 pick tube (ONLY registered in activePickableMeshes when this arc is active!)
      const hitTube = new THREE.Mesh(
        new THREE.TubeGeometry(curve, 18, 0.34, 6, false),
        new THREE.MeshBasicMaterial({ visible: false })
      );
      hitTube.userData = pickData;
      group.add(hitTube);
      hitMeshes.push(hitTube);

      const emblemMat = new THREE.MeshStandardMaterial({
        color: 0xf5cf7a,
        emissive: 0xeca944,
        emissiveIntensity: 0.8,
        roughness: 0.32,
        flatShading: true,
      });
      const emblem = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.17, 0),
        emblemMat
      );
      emblem.position.copy(curve.getPoint(0.5));
      emblem.userData = pickData;
      group.add(emblem);
      hitMeshes.push(emblem);

      // A folded paper glider points along +Z. It flies only on an explicit replay.
      const paper = new THREE.BufferGeometry();
      paper.setAttribute('position', new THREE.Float32BufferAttribute([
        0, 0, .72,  -.54, .16, -.48,  -.10, .03, -.24,
        0, 0, .72,   .54, .16, -.48,   .10, .03, -.24,
        0, 0, .72,  -.10, .03, -.24,  0, -.20, -.39,
        0, 0, .72,   .10, .03, -.24,  0, -.20, -.39,
      ], 3));
      // The folds share the HUD glider's amber wings and deep green keel.
      const colors = [0xffdb74, 0xea8626, 0x246858, 0x173f38]
        .flatMap(hex => Array(3).fill(new THREE.Color(hex).toArray()).flat());
      paper.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
      const messenger = new THREE.Mesh(paper, new THREE.MeshBasicMaterial({
        vertexColors: true, side: THREE.DoubleSide, toneMapped: false,
      }));
      messenger.visible = false;
      group.add(messenger);

      root.add(group);
      lineageItems.push({
        bridge,
        historicalLabel,
        involvedBotIds,
        group,
        curve,
        hitMeshes,
        emblem,
        messenger,
        historicalStele,
        tubeMat,
        emblemMat,
        steleGlowMat,
        phase: idx * 0.23,
      });
    });
  };

  const ahead = new THREE.Vector3();
  const update: BridgesSystemRig['update'] = ({
    timeSec,
    mode,
    activeLensTag,
    selectedDate,
    focusBotId,
    selectedBridgeId,
    suppressLineage = false,
    flight,
    reducedMotion = false,
    nightMix,
    hoveredPickId,
  }) => {
    activePickableMeshes = [];
    activeConnectedBotIds.clear();
    primaryActiveBridgeId = null;

    // === 1. Lens Mode Overlap Arcs ===
    for (const item of lensItems) {
      const active = mode === 'lens' && activeLensTag === item.tag;
      item.group.visible = active;
      if (!active) continue;

      activePickableMeshes.push(...item.hitMeshes);
      for (const bid of item.botIds) activeConnectedBotIds.add(bid);

      const meta = tagMetaById.get(item.tag);
      const col = new THREE.Color(
        nightMix > 0.5 ? meta?.nightColor ?? '#8FA9C4' : meta?.dayColor ?? '#235B4B'
      );
      item.emblemMat.color.copy(col);
      item.emblemMat.emissive.copy(col);

      const isHovered = hoveredPickId === item.cardId;
      item.emblem.rotation.y = reducedMotion ? 0 : timeSec * 1.4;
      item.emblem.scale.setScalar(isHovered ? 1.35 : reducedMotion ? 1 : 1.0 + 0.08 * Math.sin(timeSec * 3.0));
      item.emblemMat.emissiveIntensity = isHovered ? 0.95 : 0.42;
    }

    // === 2. Single-Event Lineage Mode (Astra §4.4: "默认只讲一件事") ===
    if (mode !== 'lineage' || suppressLineage) {
      for (const item of lineageItems) {
        item.group.visible = false;
      }
      return;
    }

    // An explicit ID is authoritative, even if its endpoints cannot be drawn.
    // Only legacy calls with no selection may fall back to a handoff.
    if (selectedBridgeId) {
      const match = lineageItems.find(({ bridge }) => bridge.id === selectedBridgeId ||
        bridge.provenanceNodeId === selectedBridgeId);
      primaryActiveBridgeId = match?.bridge.id ?? null;
    } else {
      let latest = '';
      for (const { bridge, involvedBotIds } of lineageItems) {
        if (bridge.kind !== 'verified-handoff' || (selectedDate && bridge.date !== selectedDate)) continue;
        if (focusBotId && !involvedBotIds.includes(focusBotId) &&
            ![bridge.fromBotId, bridge.toBotId, bridge.historicalPredecessor?.anchorBotId].includes(focusBotId)) continue;
        if (!primaryActiveBridgeId || bridge.date > latest) {
          primaryActiveBridgeId = bridge.id;
          latest = bridge.date;
        }
      }
    }

    for (const item of lineageItems) {
      const isActive = primaryActiveBridgeId === item.bridge.id;
      // Strictly hide & disable raycast picking on all non-selected background arcs!
      item.group.visible = isActive;
      if (!isActive) continue;

      activePickableMeshes.push(...item.hitMeshes);
      for (const bid of item.involvedBotIds) {
        activeConnectedBotIds.add(bid);
      }

      const isHovered = hoveredPickId === item.bridge.id;
      item.tubeMat.opacity = isHovered ? 1 : .94;
      item.tubeMat.emissiveIntensity = isHovered ? 1.4 : THREE.MathUtils.lerp(.65, 1.25, nightMix);
      if (item.steleGlowMat) item.steleGlowMat.emissiveIntensity = THREE.MathUtils.lerp(.65, 1.35, nightMix);
      item.emblem.rotation.y = item.phase;
      item.emblem.scale.setScalar(isHovered ? 1.38 : 1.05);
      item.messenger.visible = !reducedMotion && flight !== undefined && flight < 1;
      item.emblem.visible = !item.messenger.visible;
      if (item.messenger.visible && flight !== undefined) {
        item.curve.getPoint(flight, item.messenger.position);
        item.messenger.lookAt(item.curve.getPoint(flight + .001, ahead));
        item.messenger.scale.setScalar(.75 + 1.05 * Math.sin(flight * Math.PI));
      }
    }
  };

  return {
    root,
    getActivePickableMeshes: () => activePickableMeshes,
    getActiveConnectedBotIds: () => activeConnectedBotIds,
    getPrimaryActiveBridgeId: () => primaryActiveBridgeId,
    rebuild,
    update,
    dispose: clearAndDisposeChildren,
  };
}
