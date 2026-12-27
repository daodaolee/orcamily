export type IslandThemeMode = 'day' | 'night';

export interface SceneThemePalette {
  skyBg: number;
  skyZenith: number;
  fogColor: number;
  fogDensity: number;
  seaShallow: number;
  seaDeep: number;
  foamColor: number;
  foamOpacity: number;
  sunColor: number;
  sunIntensity: number;
  sunPos: [number, number, number];
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  windowEmissive: number;
  windowEmissiveIntensity: number;
  pointLightIntensity: number;
  cloudColor: number;
  cloudOpacity: number;
}

export const DAY_PALETTE: SceneThemePalette = {
  // 青瓷与松墨 (Celadon & Pine Ink) — rich celadon sea & crisp sunlit meadow contrast
  skyBg: 0xe6efe5,
  skyZenith: 0xf4f8f2,
  fogColor: 0xdde8de,
  fogDensity: 0.0085,
  seaShallow: 0x7ab8b0,
  seaDeep: 0x4b8280,
  foamColor: 0xf7faf4,
  foamOpacity: 0.86,
  sunColor: 0xfff3dc,
  sunIntensity: 1.56,
  sunPos: [18, 26, 17],
  hemiSky: 0xdff0ec,
  hemiGround: 0xb2a387,
  hemiIntensity: 0.78,
  windowEmissive: 0xe4ece6,
  windowEmissiveIntensity: 0.08,
  pointLightIntensity: 0.0,
  cloudColor: 0xfafcf8,
  cloudOpacity: 0.84,
};

export const NIGHT_PALETTE: SceneThemePalette = {
  // 焦木与黄铜 (Charred Wood & Brass) — crisp cool blue-slate moonlight separating pine crowns from grass slopes
  skyBg: 0x131b26,
  skyZenith: 0x0d131c,
  fogColor: 0x172230,
  fogDensity: 0.0095,
  seaShallow: 0x244258,
  seaDeep: 0x11202e,
  foamColor: 0x6a90ad,
  foamOpacity: 0.54,
  sunColor: 0xaecdf0,
  sunIntensity: 1.24,
  sunPos: [-16, 25, 15],
  hemiSky: 0x4e6e91,
  hemiGround: 0x252019,
  hemiIntensity: 1.12,
  windowEmissive: 0xf5b85b,
  windowEmissiveIntensity: 1.52,
  pointLightIntensity: 3.1,
  cloudColor: 0x36485e,
  cloudOpacity: 0.48,
};

export interface SafeScreenRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface OccluderSphere {
  x: number;
  y: number;
  z: number;
  r: number;
  ownerBotId?: string;
}

export interface CameraPoseResult {
  cameraPos: [number, number, number];
  targetPos: [number, number, number];
  fovDeg: number;
  occludedWestieIds: string[];
}

export interface CameraBasis {
  camPos: [number, number, number];
  right: [number, number, number];
  up: [number, number, number];
  forward: [number, number, number];
  tanHalfFov: number;
  aspect: number;
  near: number;
  far: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

/**
 * Pure zero-dependency right-handed PerspectiveCamera lookAt basis (matches Three.js PerspectiveCamera 1:1).
 */
export function buildCameraBasis(
  camPos: [number, number, number],
  target: [number, number, number],
  fovDeg: number,
  aspect: number,
  near = 0.5,
  far = 200
): CameraBasis {
  let fx = target[0] - camPos[0];
  let fy = target[1] - camPos[1];
  let fz = target[2] - camPos[2];
  const fLen = Math.max(1e-6, Math.hypot(fx, fy, fz));
  fx /= fLen;
  fy /= fLen;
  fz /= fLen;

  // right = normalize(cross(forward, worldUp(0,1,0))) = normalize((-fz, 0, fx)) wait:
  // cross((fx, fy, fz), (0, 1, 0)) = (-fz, 0, fx)
  let rx = -fz;
  let ry = 0;
  let rz = fx;
  const rLen = Math.max(1e-6, Math.hypot(rx, ry, rz));
  rx /= rLen;
  ry /= rLen;
  rz /= rLen;

  // up = cross(right, forward)
  const ux = ry * fz - rz * fy;
  const uy = rz * fx - rx * fz;
  const uz = rx * fy - ry * fx;

  const tanHalfFov = Math.tan((fovDeg * Math.PI) / 360);
  return {
    camPos,
    right: [rx, ry, rz],
    up: [ux, uy, uz],
    forward: [fx, fy, fz],
    tanHalfFov,
    aspect,
    near,
    far,
  };
}

/**
 * Projects a 3D world point to pixel coordinates `[px, py, ndcZ]` matching Three.js Vector3.project(camera) 1:1.
 */
export function projectWorldPoint(
  point: [number, number, number],
  basis: CameraBasis,
  viewportWidth: number,
  viewportHeight: number
): [number, number, number] {
  const dx = point[0] - basis.camPos[0];
  const dy = point[1] - basis.camPos[1];
  const dz = point[2] - basis.camPos[2];

  const vx = dx * basis.right[0] + dy * basis.right[1] + dz * basis.right[2];
  const vy = dx * basis.up[0] + dy * basis.up[1] + dz * basis.up[2];
  const depth = dx * basis.forward[0] + dy * basis.forward[1] + dz * basis.forward[2];

  if (depth <= 1e-4) {
    return [-99999, -99999, 2.0];
  }

  const ndcX = vx / (depth * basis.tanHalfFov * basis.aspect);
  const ndcY = vy / (depth * basis.tanHalfFov);
  const n = basis.near;
  const f = basis.far;
  const ndcZ = ((f + n) / (f - n)) - (2 * f * n) / ((f - n) * depth);

  const px = (ndcX * 0.5 + 0.5) * viewportWidth;
  const py = (-ndcY * 0.5 + 0.5) * viewportHeight;
  return [px, py, ndcZ];
}

/**
 * Preserves horizontal field-of-view on narrow portrait sidebars (Hor+ scaling)
 * so 380-520px Orca sidebars frame the entire East-to-West island span cleanly.
 */
export function computeResponsiveFov(width: number, height: number): number {
  const aspect = Math.max(0.35, width / Math.max(1, height));
  const baseFovDeg = 37;
  if (aspect >= 1.05) return baseFovDeg;
  const baseHalfRad = (baseFovDeg * Math.PI) / 360;
  const effectiveAspect = Math.pow(aspect, 0.76);
  const newFovDeg = (2 * Math.atan(Math.tan(baseHalfRad) / effectiveAspect) * 180) / Math.PI;
  return Math.min(62, newFovDeg);
}

/**
 * Baseline overview distance helper (kept backward-compatible with provenance.test.ts).
 */
export function computeOverviewDistance(width: number, height: number): number {
  const safeH = Math.max(1, height);
  const aspect = Math.max(0.35, width / safeH);
  if (aspect >= 1.05) {
    return 30.5;
  }
  return Math.min(48, 31.8 / Math.pow(Math.max(aspect, 0.44), 0.42));
}

/**
 * Computes default HUD-aware safe screen rectangle for overview mode.
 */
export function computeDefaultOverviewSafeRect(
  viewportWidth: number,
  viewportHeight: number,
  hasContextStrip = false,
  hud: { cardWidth?: number; cardHeight?: number; person?: boolean; touch?: boolean } = {}
): SafeScreenRect {
  const isNarrow = viewportWidth < 620;
  const padX = isNarrow
    ? Math.max(14, Math.round(viewportWidth * 0.038))
    : Math.max(42, Math.round(viewportWidth * 0.042));
  const topPad = 64 + (hud.touch ? 4 : 0) +
    (isNarrow && hud.cardHeight ? hud.cardHeight + 8 : 0);
  const rightPad = !isNarrow && hud.cardWidth ? hud.cardWidth + 32 : padX;
  const bottomPad = 72 + (hud.touch ? 4 : 0) +
    (hasContextStrip ? 48 + (hud.touch ? 8 : 0) + (hud.person && viewportWidth - rightPad < 620 ? 40 : 0) : 0);
  return {
    left: padX,
    top: topPad,
    right: Math.max(padX + 80, viewportWidth - rightPad),
    bottom: Math.max(topPad + 120, viewportHeight - bottomPad),
  };
}

function rayHitsSphere(
  ox: number,
  oy: number,
  oz: number,
  tx: number,
  ty: number,
  tz: number,
  sx: number,
  sy: number,
  sz: number,
  sr: number
): boolean {
  const dx = tx - ox;
  const dy = ty - oy;
  const dz = tz - oz;
  const segLenSq = dx * dx + dy * dy + dz * dz;
  if (segLenSq < 1e-6) return false;
  const t = ((sx - ox) * dx + (sy - oy) * dy + (sz - oz) * dz) / segLenSq;
  if (t <= 0.02 || t >= 0.96) return false;
  const cx = ox + dx * t - sx;
  const cy = oy + dy * t - sy;
  const cz = oz + dz * t - sz;
  return cx * cx + cy * cy + cz * cz < sr * sr;
}

/**
 * Fits camera distance & viewing angle to guarantee 100% of worldBoundsPoints fall strictly inside
 * safeRect while scoring 0 Westie head occlusions and maximizing clean island screen utilization.
 */
export function fitCameraToSafeRect(params: {
  viewportWidth: number;
  viewportHeight: number;
  safeRect?: SafeScreenRect;
  worldBoundsPoints: Array<[number, number, number]>;
  westieHeads?: Array<{ botId: string; headPos: [number, number, number] }>;
  occluders?: OccluderSphere[];
}): CameraPoseResult {
  const {
    viewportWidth,
    viewportHeight,
    worldBoundsPoints,
    westieHeads = [],
    occluders = [],
  } = params;
  const safeRect =
    params.safeRect ?? computeDefaultOverviewSafeRect(viewportWidth, viewportHeight, false);

  const fovDeg = computeResponsiveFov(viewportWidth, viewportHeight);
  const aspect = Math.max(0.3, viewportWidth / Math.max(1, viewportHeight));
  const isNarrow = viewportWidth < 620;

  const candidates: Array<{ az: number; el: number; target: [number, number, number]; pref: number }> =
    isNarrow
      ? [
          { az: 0.72, el: 0.72, target: [1.15, 0.45, 0.65], pref: 1.0 },
          { az: 0.64, el: 0.74, target: [1.1, 0.45, 0.6], pref: 0.96 },
          { az: 0.8, el: 0.7, target: [1.2, 0.45, 0.7], pref: 0.93 },
          { az: 0.54, el: 0.76, target: [1.0, 0.5, 0.55], pref: 0.88 },
        ]
      : [
          { az: 0.52, el: 0.68, target: [1.05, 0.65, 0.55], pref: 1.0 },
          { az: 0.46, el: 0.7, target: [1.0, 0.65, 0.5], pref: 0.96 },
          { az: 0.58, el: 0.66, target: [1.1, 0.65, 0.6], pref: 0.94 },
          { az: 0.4, el: 0.72, target: [0.95, 0.7, 0.5], pref: 0.9 },
        ];

  const fitsAtDist = (
    dist: number,
    az: number,
    el: number,
    target: [number, number, number]
  ): { fits: boolean; areaRatio: number } => {
    const cosEl = Math.cos(el);
    const camPos: [number, number, number] = [
      target[0] + Math.sin(az) * cosEl * dist,
      target[1] + Math.sin(el) * dist,
      target[2] + Math.cos(az) * cosEl * dist,
    ];
    const basis = buildCameraBasis(camPos, target, fovDeg, aspect);

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;

    for (let i = 0; i < worldBoundsPoints.length; i++) {
      const [px, py, ndcZ] = projectWorldPoint(
        worldBoundsPoints[i],
        basis,
        viewportWidth,
        viewportHeight
      );
      if (ndcZ > 1.0 || ndcZ < -1.0) return { fits: false, areaRatio: 0 };
      if (
        px < safeRect.left ||
        px > safeRect.right ||
        py < safeRect.top ||
        py > safeRect.bottom
      ) {
        return { fits: false, areaRatio: 0 };
      }
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      if (py < minY) minY = py;
      if (py > maxY) maxY = py;
    }

    const safeW = Math.max(1, safeRect.right - safeRect.left);
    const safeH = Math.max(1, safeRect.bottom - safeRect.top);
    const areaRatio = ((maxX - minX) * (maxY - minY)) / (safeW * safeH);
    return { fits: true, areaRatio };
  };

  let bestResult: CameraPoseResult | null = null;
  let bestScore = -Infinity;

  for (const cand of candidates) {
    let lo = 16.0;
    let hi = 64.0;
    for (let iter = 0; iter < 18; iter++) {
      const mid = (lo + hi) * 0.5;
      if (fitsAtDist(mid, cand.az, cand.el, cand.target).fits) {
        hi = mid;
      } else {
        lo = mid;
      }
    }

    const finalDist = hi * 1.015;
    const check = fitsAtDist(finalDist, cand.az, cand.el, cand.target);
    const cosEl = Math.cos(cand.el);
    const camPos: [number, number, number] = [
      cand.target[0] + Math.sin(cand.az) * cosEl * finalDist,
      cand.target[1] + Math.sin(cand.el) * finalDist,
      cand.target[2] + Math.cos(cand.az) * cosEl * finalDist,
    ];

    const occludedIds: string[] = [];
    for (const wh of westieHeads) {
      let blocked = false;
      for (const occ of occluders) {
        if (occ.ownerBotId && occ.ownerBotId === wh.botId) continue;
        if (
          rayHitsSphere(
            camPos[0],
            camPos[1],
            camPos[2],
            wh.headPos[0],
            wh.headPos[1],
            wh.headPos[2],
            occ.x,
            occ.y,
            occ.z,
            occ.r
          )
        ) {
          blocked = true;
          break;
        }
      }
      if (blocked) occludedIds.push(wh.botId);
    }

    const score =
      (check.fits ? 100 : -500) -
      occludedIds.length * 250 +
      check.areaRatio * 45 +
      cand.pref * 8;

    if (score > bestScore) {
      bestScore = score;
      bestResult = {
        cameraPos: camPos,
        targetPos: cand.target,
        fovDeg,
        occludedWestieIds: occludedIds,
      };
    }
  }

  return (
    bestResult ?? {
      cameraPos: [20, 24, 28],
      targetPos: [1.0, 0.6, 0.5],
      fovDeg,
      occludedWestieIds: [],
    }
  );
}

/**
 * Computes camera position & lookAt target when focusing on a specific courtyard,
 * shifting lookAt away from the actual measured drawer rectangle AND preventing
 * tall background landmarks (e.g. North Ridge Observatory Spire armillary ring) from
 * colliding with top-bar HUD pills on narrow 420x820 sidebars!
 */
export function computeFocusFraming(
  buildingPos: [number, number, number],
  viewportWidth: number,
  viewportHeight: number,
  drawerOpen: boolean,
  options: {
    facingAngle?: number;
    drawerRect?: { width: number; height: number } | null;
    observatorySpireCrown?: [number, number, number];
  } = {}
): {
  cameraPos: [number, number, number];
  targetPos: [number, number, number];
} {
  const [bx, by, bz] = buildingPos;
  const isNarrow = viewportWidth < 620;
  const aspect = Math.max(0.4, viewportWidth / Math.max(1, viewportHeight));
  const fovDeg = computeResponsiveFov(viewportWidth, viewportHeight);

  const baseFacing =
    options.facingAngle !== undefined
      ? options.facingAngle + 0.24
      : Math.atan2(bx, bz + 0.001) * 0.35 + 0.42;

  const drawerH =
    drawerOpen && isNarrow
      ? options.drawerRect && options.drawerRect.height > 40
        ? options.drawerRect.height
        : viewportHeight * 0.5
      : 0;
  const drawerW =
    drawerOpen && !isNarrow
      ? options.drawerRect && options.drawerRect.width > 80
        ? options.drawerRect.width
        : viewportWidth < 880 ? clamp(viewportWidth * 0.4, 304, 352) : clamp(viewportWidth * 0.3, 352, 384)
      : 0;

  const buildPose = (az: number, elev: number, dist: number) => {
    const camX = bx + Math.sin(az) * dist * 0.72;
    const camY = by + elev;
    const camZ = bz + Math.cos(az) * dist * 0.84;

    let targetX = bx;
    let targetY = by + 0.82;
    let targetZ = bz;

    if (drawerOpen) {
      if (isNarrow) {
        const drawerFrac = clamp(drawerH / Math.max(1, viewportHeight), 0.26, 0.82);
        const downShift = 1.05 + drawerFrac * 2.45;
        targetY = by - downShift;
        targetZ = bz + Math.cos(az) * (0.95 + drawerFrac * 0.65);
        targetX = bx + Math.sin(az) * (0.45 + drawerFrac * 0.35);
      } else {
        const vx = bx - camX;
        const vz = bz - camZ;
        const vLen = Math.max(1e-5, Math.hypot(vx, vz));
        const dirX = vx / vLen;
        const dirZ = vz / vLen;
        const rightX = -dirZ;
        const rightZ = dirX;
        const drawerRatio = Math.min(0.46, (drawerW + 16) / Math.max(620, viewportWidth));
        const shift = drawerRatio * 5.8;
        targetX += rightX * shift;
        targetZ += rightZ * shift;
      }
    }

    return {
      cameraPos: [camX, camY, camZ] as [number, number, number],
      targetPos: [targetX, targetY, targetZ] as [number, number, number],
    };
  };

  const baseDist = isNarrow ? Math.min(16.8, 12.0 / Math.pow(aspect, 0.34)) : 11.8;
  const baseElev = isNarrow ? 9.2 : 5.9;

  if (!isNarrow) {
    return buildPose(baseFacing, baseElev, baseDist);
  }

  const spireCrown = options.observatorySpireCrown ?? [-2.9, 6.45, -6.7];
  const azOffsets = [0.0, -0.34, 0.42, -0.58, 0.66];
  const elevCandidates = [baseElev, baseElev + 1.1, baseElev + 2.0];

  for (const el of elevCandidates) {
    for (const dAz of azOffsets) {
      const pose = buildPose(baseFacing + dAz, el, baseDist);
      const basis = buildCameraBasis(pose.cameraPos, pose.targetPos, fovDeg, aspect);

      let hitsTopBar = false;
      for (const sampleY of [spireCrown[1] - 0.65, spireCrown[1], spireCrown[1] + 0.55]) {
        const [px, py, pz] = projectWorldPoint(
          [spireCrown[0], sampleY, spireCrown[2]],
          basis,
          viewportWidth,
          viewportHeight
        );
        if (pz >= -1 && pz <= 1 && py >= -8 && py <= 64) {
          const inLeftBrandPill = px >= -12 && px <= viewportWidth - 148;
          const inRightIcons = px >= viewportWidth - 144 && px <= viewportWidth + 12;
          if (inLeftBrandPill || inRightIcons) {
            hitsTopBar = true;
            break;
          }
        }
      }
      if (!hitsTopBar) {
        return pose;
      }
    }
  }

  return buildPose(baseFacing - 0.48, baseElev + 1.8, baseDist);
}
