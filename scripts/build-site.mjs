import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { ensureOutOfTreeToolchain, rootDir } from './toolchain.mjs';

const siteSrcDir = path.join(rootDir, 'site');
const outDir = path.join(siteSrcDir, 'dist');
const outModelsDir = path.join(outDir, 'models');
const outAssetsDir = path.join(outDir, 'assets');

const SITE_GLB_MODELS = [
  'westie-lod.glb',
  'westie-props.glb',
  'studio-av.glb',
  'buildings-mid.glb',
  'buildings-north.glb',
  'buildings-south.glb',
];

const SITE_ASSETS = [
  { src: path.join('docs', 'logo.svg'), name: 'logo.svg' },
  { src: path.join('docs', 'screenshots', 'demo-day-overview.png'), name: 'demo-day-overview.png' },
  { src: path.join('docs', 'screenshots', 'demo-night-overview.png'), name: 'demo-night-overview.png' },
];

function resolveToolchain() {
  const localNm = path.join(rootDir, 'node_modules');
  const localEsbuild = path.join(localNm, 'esbuild', 'package.json');
  const localThree = path.join(localNm, 'three', 'package.json');
  if (fsSync.existsSync(localEsbuild) && fsSync.existsSync(localThree)) {
    return { nmDir: localNm, req: createRequire(path.join(rootDir, 'package.json')) };
  }
  const { nmDir, req } = ensureOutOfTreeToolchain();
  return { nmDir, req };
}

/**
 * Extracts lightweight JPEG albedo + ORM textures from westie-base.glb so the site
 * ships westie-lod.glb (147 KiB) with full painted eyes/nose/fur while skipping westie-base.glb (729 KiB).
 */
async function extractWestieLodTextures() {
  const buf = await fs.readFile(path.join(rootDir, 'assets', 'models', 'westie-base.glb'));
  const jsonLen = buf.readUInt32LE(12);
  const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));
  const binChunkOffset = 20 + jsonLen + 8;
  const targets = [
    { imageName: 'westie_albedo', outName: 'westie-albedo.jpg' },
    { imageName: 'westie_orm', outName: 'westie-orm.jpg' },
  ];
  for (const target of targets) {
    const img = (gltf.images ?? []).find((im) => im.name === target.imageName);
    if (!img || typeof img.bufferView !== 'number') {
      throw new Error(`Missing embedded texture ${target.imageName} in westie-base.glb`);
    }
    const bv = gltf.bufferViews[img.bufferView];
    const start = binChunkOffset + (bv.byteOffset ?? 0);
    const slice = buf.subarray(start, start + bv.byteLength);
    await fs.writeFile(path.join(outModelsDir, target.outName), slice);
  }
}

async function copyModelsAndAssets() {
  await fs.mkdir(outModelsDir, { recursive: true });
  await fs.mkdir(outAssetsDir, { recursive: true });
  for (const name of SITE_GLB_MODELS) {
    const src = path.join(rootDir, 'assets', 'models', name);
    await fs.copyFile(src, path.join(outModelsDir, name));
  }
  await extractWestieLodTextures();
  for (const asset of SITE_ASSETS) {
    await fs.copyFile(path.join(rootDir, asset.src), path.join(outAssetsDir, asset.name));
  }
}

async function bundleSite(esbuild, nmDir) {
  const threeEntry = `
    export * from 'three';
    export { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
    export { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
  `;
  const common = {
    nodePaths: [nmDir],
    bundle: true,
    format: 'esm',
    minify: true,
    target: ['es2022'],
    tsconfigRaw: '{}',
  };

  await esbuild.build({
    ...common,
    stdin: { contents: threeEntry, resolveDir: nmDir, sourcefile: 'vendor-three.ts', loader: 'ts' },
    outfile: path.join(outDir, 'vendor-three.js'),
  });

  await esbuild.build({
    ...common,
    entryPoints: [path.join(siteSrcDir, 'main.ts')],
    external: [
      'three',
      'three/examples/jsm/controls/OrbitControls.js',
      'three/examples/jsm/loaders/GLTFLoader.js',
    ],
    outfile: path.join(outDir, 'app.js'),
  });

  const rawCss = await fs.readFile(path.join(siteSrcDir, 'styles.css'), 'utf8');
  const minCss = await esbuild.transform(rawCss, { loader: 'css', minify: true });
  await fs.writeFile(path.join(outDir, 'styles.css'), minCss.code, 'utf8');
  await fs.copyFile(path.join(siteSrcDir, 'index.html'), path.join(outDir, 'index.html'));
}

async function walkFiles(dir) {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await walkFiles(full)));
    else if (entry.isFile()) files.push(full);
  }
  return files.sort();
}

async function reportBundleSizes() {
  const files = await walkFiles(outDir);
  let totalRaw = 0;
  let totalGzip = 0;
  console.log('\nOrcamily landing site build (site/dist/):');
  for (const full of files) {
    const data = await fs.readFile(full);
    const gz = gzipSync(data, { level: 9 }).length;
    totalRaw += data.length;
    totalGzip += gz;
    const rel = path.relative(outDir, full);
    const rawKb = (data.length / 1024).toFixed(1).padStart(7);
    const gzKb = (gz / 1024).toFixed(1).padStart(7);
    console.log(`  ${rel.padEnd(36)} ${rawKb} KiB raw | ${gzKb} KiB gzip`);
  }
  console.log(
    `  TOTAL (${files.length} files): ${(totalRaw / 1024).toFixed(1)} KiB raw | ${(totalGzip / 1024).toFixed(1)} KiB gzip\n`
  );
}

async function main() {
  const { nmDir, req } = resolveToolchain();
  const esbuild = req('esbuild');
  await fs.rm(outDir, { recursive: true, force: true });
  await fs.mkdir(outDir, { recursive: true });
  await Promise.all([copyModelsAndAssets(), bundleSite(esbuild, nmDir)]);
  await reportBundleSizes();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
