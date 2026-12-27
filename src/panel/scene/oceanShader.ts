import * as THREE from 'three';

export interface OceanAndSkyRig {
  oceanMesh: THREE.Mesh;
  oceanMaterial: THREE.ShaderMaterial;
  skyDomeMesh: THREE.Mesh;
  skyDomeMaterial: THREE.ShaderMaterial;
  shoreFieldTexture: THREE.DataTexture;
  update: (params: {
    timeSec: number;
    nightMix: number;
    shallowColor: THREE.Color;
    deepColor: THREE.Color;
    foamColor: THREE.Color;
    horizonColor: THREE.Color;
    zenithColor: THREE.Color;
    sunDir: THREE.Vector3;
  }) => void;
  dispose: () => void;
}

const SHORE_TEX_SIZE = 128;
const SHORE_DOMAIN_HALF = 26.0; // covers [-26, +26] world XZ around the island

/**
 * Precomputes a 128x128 shoreline distance, windward surf exposure, and harbor reflection mask texture.
 * Zero external image assets; runs once in ~2ms at startup.
 */
export function buildShoreFieldTexture(
  sampleHeightFn: (x: number, z: number) => number
): THREE.DataTexture {
  const N = SHORE_TEX_SIZE;
  const isLand = new Uint8Array(N * N);
  const landPts: Array<[number, number]> = [];

  const toWorld = (idx: number) => ((idx + 0.5) / N * 2 - 1) * SHORE_DOMAIN_HALF;

  for (let iz = 0; iz < N; iz++) {
    const wz = toWorld(iz);
    for (let ix = 0; ix < N; ix++) {
      const wx = toWorld(ix);
      const h = sampleHeightFn(wx, wz);
      if (h >= 0.0) {
        isLand[iz * N + ix] = 1;
      }
    }
  }

  // Extract boundary shoreline cells for fast exact Euclidean shore-distance query
  for (let iz = 1; iz < N - 1; iz++) {
    for (let ix = 1; ix < N - 1; ix++) {
      const cur = isLand[iz * N + ix];
      if (!cur) continue;
      if (
        !isLand[iz * N + ix - 1] ||
        !isLand[iz * N + ix + 1] ||
        !isLand[(iz - 1) * N + ix] ||
        !isLand[(iz + 1) * N + ix]
      ) {
        landPts.push([toWorld(ix), toWorld(iz)]);
      }
    }
  }

  const data = new Uint8Array(N * N * 4);
  const maxDist = 7.5;

  for (let iz = 0; iz < N; iz++) {
    const wz = toWorld(iz);
    for (let ix = 0; ix < N; ix++) {
      const wx = toWorld(ix);
      let minDistSq = maxDist * maxDist;
      for (let k = 0; k < landPts.length; k++) {
        const dx = wx - landPts[k][0];
        const dz = wz - landPts[k][1];
        const d2 = dx * dx + dz * dz;
        if (d2 < minDistSq) minDistSq = d2;
      }
      const dist = isLand[iz * N + ix] ? 0 : Math.sqrt(minDistSq);
      const normDist = THREE.MathUtils.clamp(dist / maxDist, 0, 1);

      // Channel G: Broken windward surf exposure so foam NEVER creates a closed white outline ring!
      // Stronger on exposed SE cape, NE bluff, and West rocky point; quiet in sheltered coves & broken segments.
      const theta = Math.atan2(wz, wx);
      const windward =
        0.52 +
        0.34 * Math.cos(theta - 0.55) +
        0.28 * Math.sin(theta * 3.0 + 0.9) +
        0.24 * Math.cos(theta * 5.0 - 1.2);
      const exposure = THREE.MathUtils.clamp(windward, 0, 1);

      // Channel B: Tight, focused East Harbor Pier & Studio lantern reflection zone (no wide corner stripes!)
      const dEastHarbor = Math.hypot((wx - 11.8) * 0.85, (wz - 4.2) * 0.95);
      const eastReflect = 1.0 - THREE.MathUtils.smoothstep(dEastHarbor, 0.5, 4.4);
      const dWestQuay = Math.hypot(wx + 10.6, wz - 1.5);
      const westReflect = (1.0 - THREE.MathUtils.smoothstep(dWestQuay, 0.4, 2.8)) * 0.35;
      const harborMask = THREE.MathUtils.clamp(eastReflect + westReflect, 0, 1);

      const base = (iz * N + ix) * 4;
      data[base] = Math.round(normDist * 255);
      data[base + 1] = Math.round(exposure * 255);
      data[base + 2] = Math.round(harborMask * 255);
      data[base + 3] = 255;
    }
  }

  const tex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

const OCEAN_VERTEX_SHADER = /* glsl */ `
  uniform float uTime;
  uniform sampler2D uShoreField;
  uniform float uDomainHalf;

  varying vec3 vWorldPos;
  varying vec2 vShoreUv;

  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vec2 suv = clamp(wp.xz / (uDomainHalf * 2.0) + 0.5, 0.0, 1.0);
    float shoreDist = texture2D(uShoreField, suv).r * 7.5;

    // Gentle analytical 3-wave non-orthogonal low-frequency GPU swell, damped smoothly near beach lip
    float shoreDamp = smoothstep(0.18, 2.20, shoreDist);
    float w1 = sin(dot(wp.xz, vec2(0.31, 0.19)) + uTime * 1.05);
    float w2 = cos(dot(wp.xz, vec2(-0.14, 0.34)) - uTime * 0.82);
    float w3 = sin(dot(wp.xz, vec2(0.23, -0.27)) + uTime * 0.67);
    wp.y += (w1 * 0.042 + w2 * 0.036 + w3 * 0.024) * shoreDamp;

    vWorldPos = wp.xyz;
    vShoreUv = suv;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const OCEAN_FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uNightMix;
  uniform float uDomainHalf;
  uniform sampler2D uShoreField;
  uniform vec3 uShallowColor;
  uniform vec3 uDeepColor;
  uniform vec3 uFoamColor;
  uniform vec3 uHorizonColor;
  uniform vec3 uSunDir;

  varying vec3 vWorldPos;
  varying vec2 vShoreUv;

  // Sin-free 2D hash + quintic value noise (zero periodicity, zero mobile precision banding, zero NaN risk)
  float oceanHash21(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  float oceanVNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    float a = oceanHash21(i);
    float b = oceanHash21(i + vec2(1.0, 0.0));
    float c = oceanHash21(i + vec2(0.0, 1.0));
    float d = oceanHash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  // Low-frequency non-periodic multi-directional anisotropic wave bands (eliminates circular polka-dot lattice!)
  float sampleOceanWaveBands(vec2 xz, float t) {
    float warp = oceanVNoise(xz * 0.085 + vec2(t * 0.035, -t * 0.028)) - 0.5;
    vec2 q1 = mat2(0.86, 0.51, -0.51, 0.86) * xz + warp * 2.2;
    float n1 = oceanVNoise(vec2(q1.x * 0.20 + t * 0.09, q1.y * 0.64 - t * 0.16));

    vec2 q2 = mat2(0.58, -0.81, 0.81, 0.58) * xz - warp * 1.5;
    float n2 = oceanVNoise(vec2(q2.x * 0.29 - t * 0.08, q2.y * 0.88 + t * 0.14));

    vec2 q3 = mat2(-0.92, 0.39, -0.39, -0.92) * xz;
    float n3 = oceanVNoise(vec2(q3.x * 0.44 + t * 0.11, q3.y * 1.24 - t * 0.18));

    return n1 * 0.52 + n2 * 0.32 + n3 * 0.16;
  }

  // Lightweight 2-band gradient sampler used only on bright near-island wave crests for sun/moon glints
  float sampleOceanCrestFast(vec2 xz, float t) {
    vec2 q1 = mat2(0.86, 0.51, -0.51, 0.86) * xz;
    float n1 = oceanVNoise(vec2(q1.x * 0.20 + t * 0.09, q1.y * 0.64 - t * 0.16));
    vec2 q2 = mat2(0.58, -0.81, 0.81, 0.58) * xz;
    float n2 = oceanVNoise(vec2(q2.x * 0.29 - t * 0.08, q2.y * 0.88 + t * 0.14));
    return n1 * 0.62 + n2 * 0.38;
  }

  void main() {
    float radial = length(vWorldPos.xz);
    float horizonMix = smoothstep(25.0, 68.0, radial);
    if (horizonMix >= 0.999) {
      gl_FragColor = vec4(uHorizonColor, 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      return;
    }

    bool insideDomain = abs(vWorldPos.x) < uDomainHalf && abs(vWorldPos.z) < uDomainHalf;
    vec4 field = insideDomain ? texture2D(uShoreField, vShoreUv) : vec4(1.0, 0.2, 0.0, 1.0);
    float shoreDistance = insideDomain ? field.r * 7.5 : 12.0;
    float exposureMask = field.g;
    float harborMask = insideDomain ? field.b : 0.0;

    // 1. Shore-distance shallow-to-deep celadon/indigo gradient (Astra §3.5 exact curve)
    float deepMix = smoothstep(0.30, 4.80, shoreDistance);
    vec3 water = mix(uShallowColor, uDeepColor, deepMix);

    // Subtle translucent reef-turquoise shoal glow right along shallow sandy/rocky shelf
    float innerShoal = 1.0 - smoothstep(0.05, 0.95, shoreDistance);
    vec3 shoalTint = mix(uShallowColor * 1.14, uShallowColor * 1.24, 1.0 - uNightMix);
    water = mix(water, shoalTint, innerShoal * 0.36 * (1.0 - uNightMix * 0.55));

    // 2. Non-periodic multi-directional anisotropic wave bands (velvety calm deep sea at night, zero circular blobs!)
    float waveCombo = sampleOceanWaveBands(vWorldPos.xz, uTime);
    float facetAmp = mix(0.072, 0.022, uNightMix);
    water *= (1.0 - facetAmp * 0.5) + facetAmp * waveCombo;

    // 3. Fine directional sun / moonlight wave-crest micro-glints — skip finite-difference noise outside crests/range!
    float crestMask = smoothstep(0.64, 0.86, waveCombo);
    float glintRange = 1.0 - smoothstep(10.0, 24.0, radial);
    if (crestMask * glintRange > 0.002) {
      float c0 = sampleOceanCrestFast(vWorldPos.xz, uTime);
      float waveDx = sampleOceanCrestFast(vWorldPos.xz + vec2(0.42, 0.0), uTime) - c0;
      float waveDz = sampleOceanCrestFast(vWorldPos.xz + vec2(0.0, 0.42), uTime) - c0;

      vec3 toCam = cameraPosition - vWorldPos;
      vec3 viewDir = toCam / max(0.001, length(toCam));
      vec3 waveNormal = normalize(vec3(-waveDx * 0.28, 1.0, -waveDz * 0.28));
      vec3 halfVec = viewDir + uSunDir;
      vec3 halfDir = halfVec / max(0.001, length(halfVec));
      float specBase = clamp(dot(waveNormal, halfDir), 0.0, 1.0);
      // Safe integer power via multiplication (s64 tight specular corridor, zero pow(neg) risk)
      float s2 = specBase * specBase;
      float s4 = s2 * s2;
      float s16 = s4 * s4;
      float s64 = s16 * s16 * s16 * s16;
      float brokenGlint = s64 * crestMask * glintRange;
      vec3 glintColor = mix(vec3(0.96, 0.98, 0.95), vec3(0.56, 0.72, 0.88), uNightMix);
      water += glintColor * brokenGlint * mix(0.24, 0.09, uNightMix);
    }

    // 4. Local windward broken surf foam — strictly severs the old closed white ring!
    float foamMask = (1.0 - smoothstep(0.04, 0.46, shoreDistance)) * smoothstep(0.36, 0.76, exposureMask);
    if (foamMask > 0.001) {
      float shoreWavePhase = sin(shoreDistance * 7.2 - uTime * 1.85 + (waveCombo - 0.5) * 3.2) * 0.5 + 0.5;
      float waveNoise = clamp(waveCombo * 0.58 + shoreWavePhase * 0.42, 0.0, 1.0);
      float foam = foamMask * smoothstep(0.46, 0.76, waveNoise);
      water = mix(water, uFoamColor, foam * mix(0.84, 0.52, uNightMix));
    }

    // 5. Night East Harbor warm lantern reflection — skip 2 noise evals in daytime and outside harbor!
    if (uNightMix > 0.001 && harborMask > 0.001) {
      vec2 hUv1 = vec2(vWorldPos.x * 0.58 + (waveCombo - 0.5) * 0.95, vWorldPos.z * 2.35 - uTime * 0.36);
      vec2 hUv2 = vec2(vWorldPos.x * 0.96 - (waveCombo - 0.5) * 0.70, vWorldPos.z * 3.85 + uTime * 0.28);
      float harborRipple = oceanVNoise(hUv1) * 0.62 + oceanVNoise(hUv2) * 0.38;
      float shimmer = smoothstep(0.30, 0.76, harborRipple);
      float harborFalloff = harborMask * harborMask * (0.85 + 0.15 * waveCombo);
      float goldenReflect = uNightMix * harborFalloff * (0.20 + 0.65 * shimmer);
      water += vec3(0.96, 0.68, 0.28) * goldenReflect * 0.36;
    }

    // 6. Smooth radial horizon blend eliminating hard top sea-sky line on narrow 420x820 sidebars
    vec3 finalRgb = mix(water, uHorizonColor, horizonMix);
    float alpha = mix(0.94, 1.0, clamp(deepMix * 0.65 + horizonMix, 0.0, 1.0));

    gl_FragColor = vec4(finalRgb, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const SKY_VERTEX_SHADER = /* glsl */ `
  varying vec3 vWorldDir;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldDir = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const SKY_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uHorizonColor;
  uniform vec3 uZenithColor;
  varying vec3 vWorldDir;

  void main() {
    float len = max(0.001, length(vWorldDir));
    float elev = clamp(vWorldDir.y / len, 0.0, 1.0);
    float t = smoothstep(0.0, 0.58, elev);
    vec3 sky = mix(uHorizonColor, uZenithColor, t);
    gl_FragColor = vec4(sky, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export function createOceanAndSkyRig(
  sampleHeightFn: (x: number, z: number) => number
): OceanAndSkyRig {
  const shoreFieldTexture = buildShoreFieldTexture(sampleHeightFn);

  const oceanGeo = new THREE.PlaneGeometry(148, 148, 48, 48);
  oceanGeo.rotateX(-Math.PI / 2);

  const oceanMaterial = new THREE.ShaderMaterial({
    vertexShader: OCEAN_VERTEX_SHADER,
    fragmentShader: OCEAN_FRAGMENT_SHADER,
    transparent: true,
    depthWrite: true,
    uniforms: {
      uTime: { value: 0 },
      uNightMix: { value: 0 },
      uDomainHalf: { value: SHORE_DOMAIN_HALF },
      uShoreField: { value: shoreFieldTexture },
      uShallowColor: { value: new THREE.Color(0x76b2aa) },
      uDeepColor: { value: new THREE.Color(0x497d7c) },
      uFoamColor: { value: new THREE.Color(0xf5f8f2) },
      uHorizonColor: { value: new THREE.Color(0xe3ece1) },
      uSunDir: { value: new THREE.Vector3(0.52, 0.74, 0.42).normalize() },
    },
  });

  const oceanMesh = new THREE.Mesh(oceanGeo, oceanMaterial);
  oceanMesh.position.y = 0.0;
  oceanMesh.renderOrder = -1;

  const skyGeo = new THREE.SphereGeometry(96, 24, 16);
  const skyDomeMaterial = new THREE.ShaderMaterial({
    vertexShader: SKY_VERTEX_SHADER,
    fragmentShader: SKY_FRAGMENT_SHADER,
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uHorizonColor: { value: new THREE.Color(0xe3ece1) },
      uZenithColor: { value: new THREE.Color(0xf2f6ef) },
    },
  });
  const skyDomeMesh = new THREE.Mesh(skyGeo, skyDomeMaterial);
  skyDomeMesh.renderOrder = -10;

  return {
    oceanMesh,
    oceanMaterial,
    skyDomeMesh,
    skyDomeMaterial,
    shoreFieldTexture,
    update({
      timeSec,
      nightMix,
      shallowColor,
      deepColor,
      foamColor,
      horizonColor,
      zenithColor,
      sunDir,
    }) {
      oceanMaterial.uniforms.uTime.value = timeSec;
      oceanMaterial.uniforms.uNightMix.value = nightMix;
      (oceanMaterial.uniforms.uShallowColor.value as THREE.Color).copy(shallowColor);
      (oceanMaterial.uniforms.uDeepColor.value as THREE.Color).copy(deepColor);
      (oceanMaterial.uniforms.uFoamColor.value as THREE.Color).copy(foamColor);
      (oceanMaterial.uniforms.uHorizonColor.value as THREE.Color).copy(horizonColor);
      const sd = oceanMaterial.uniforms.uSunDir.value as THREE.Vector3;
      sd.copy(sunDir);
      if (sd.lengthSq() > 1e-6) sd.normalize();
      else sd.set(0, 1, 0);

      (skyDomeMaterial.uniforms.uHorizonColor.value as THREE.Color).copy(horizonColor);
      (skyDomeMaterial.uniforms.uZenithColor.value as THREE.Color).copy(zenithColor);
    },
    dispose() {
      oceanGeo.dispose();
      oceanMaterial.dispose();
      skyGeo.dispose();
      skyDomeMaterial.dispose();
      shoreFieldTexture.dispose();
    },
  };
}
