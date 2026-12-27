import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { ensureOutOfTreeToolchain, rootDir } from './toolchain.mjs';

const { nmDir, req } = ensureOutOfTreeToolchain();
const esbuild = req('esbuild');
const outDir = path.join(rootDir, 'dist', 'panel');
const srcModelsDir = path.join(rootDir, 'assets', 'models');
const outModelsDir = path.join(outDir, 'models');

const MAX_SINGLE_FILE_BYTES = 1024 * 1024; // 1 MiB Orca plugin hard limit
const MAX_TOTAL_PACKAGE_BYTES = 50 * 1024 * 1024; // 50 MiB total package budget

const IGNORED_DIRS = new Set(['.git', '.orca', 'node_modules']);

const REQUIRED_GLB_MODELS = [
  'westie-base.glb',
  'westie-lod.glb',
  'westie-props.glb',
  'studio-av.glb',
  'buildings-north.glb',
  'buildings-mid.glb',
  'buildings-south.glb',
];

async function walkFilesRecursive(dir) {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const results = [];
  for (const entry of entries) {
    if (IGNORED_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...(await walkFilesRecursive(full)));
    } else if (entry.isFile()) {
      results.push(full);
    }
  }
  return results.sort();
}

async function copyGlbModels() {
  await fs.rm(outModelsDir, { recursive: true, force: true });
  await fs.mkdir(outModelsDir, { recursive: true });
  const entries = await fs.readdir(srcModelsDir, { withFileTypes: true });
  const copied = new Set();
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.glb')) continue;
    await fs.copyFile(
      path.join(srcModelsDir, entry.name),
      path.join(outModelsDir, entry.name)
    );
    copied.add(entry.name);
  }
  for (const required of REQUIRED_GLB_MODELS) {
    if (!copied.has(required)) {
      throw new Error(`Missing required GLB asset in assets/models/: ${required}`);
    }
  }
}

async function bundleVendorAndApp() {
  const threeEntryCode = `
    export * from 'three';
    export { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
    export { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
  `;
  const hasHostTsconfig = fsSync.existsSync(path.join(rootDir, '.orca', 'types', 'tsconfig.json'));
  const esbuildTsconfigOpt = hasHostTsconfig ? {} : { tsconfigRaw: '{}' };

  await esbuild.build({
    stdin: { contents: threeEntryCode, resolveDir: nmDir, sourcefile: 'vendor-three-entry.ts', loader: 'ts' },
    nodePaths: [nmDir],
    bundle: true,
    format: 'esm',
    minify: true,
    target: ['es2022'],
    ...esbuildTsconfigOpt,
    outfile: path.join(outDir, 'vendor-three.js'),
  });

  await esbuild.build({
    entryPoints: [path.join(rootDir, 'src', 'panel', 'main.ts')],
    nodePaths: [nmDir],
    bundle: true,
    format: 'esm',
    minify: true,
    target: ['es2022'],
    ...esbuildTsconfigOpt,
    external: [
      'three',
      'three/examples/jsm/controls/OrbitControls.js',
      'three/examples/jsm/loaders/GLTFLoader.js',
    ],
    outfile: path.join(outDir, 'app.js'),
  });
}

async function writeStylesAndHtml() {
  const rawCss = await fs.readFile(path.join(rootDir, 'src', 'panel', 'styles.css'), 'utf8');
  const minCss = await esbuild.transform(rawCss, { loader: 'css', minify: true });
  await fs.writeFile(path.join(outDir, 'styles.css'), minCss.code, 'utf8');

  const html = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Orcamily</title>
  <link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Ccircle cx='8' cy='8' r='7' fill='%23235b4b'/%3E%3C/svg%3E" />
  <link rel="stylesheet" href="./styles.css" />
  <script type="importmap">
    {
      "imports": {
        "three": "./vendor-three.js",
        "three/examples/jsm/controls/OrbitControls.js": "./vendor-three.js",
        "three/examples/jsm/loaders/GLTFLoader.js": "./vendor-three.js"
      }
    }
  </script>
</head>
<body>
  <div id="app">
    <div id="canvas-stage"></div>
  </div>
  <script type="module" src="./app.js"></script>
</body>
</html>
`;
  await fs.writeFile(path.join(outDir, 'index.html'), html, 'utf8');
}

async function verifyPackageBudgets() {
  const panelFiles = await walkFilesRecursive(outDir);
  let panelBytes = 0;
  for (const full of panelFiles) {
    const st = await fs.stat(full);
    panelBytes += st.size;
    const rel = path.relative(rootDir, full);
    console.log(`  ${rel.padEnd(36)} ${(st.size / 1024).toFixed(1).padStart(7)} KiB`);
    if (st.size >= MAX_SINGLE_FILE_BYTES) {
      throw new Error(`${rel} (${st.size} bytes) exceeds Orca 1 MiB single-file limit!`);
    }
  }

  const allPluginFiles = await walkFilesRecursive(rootDir);
  let totalBytes = 0;
  for (const full of allPluginFiles) {
    const st = await fs.stat(full);
    totalBytes += st.size;
    if (st.size >= MAX_SINGLE_FILE_BYTES) {
      throw new Error(`Plugin file ${path.relative(rootDir, full)} (${st.size} bytes) exceeds Orca 1 MiB limit!`);
    }
  }
  if (totalBytes >= MAX_TOTAL_PACKAGE_BYTES) {
    throw new Error(`Total plugin package (${totalBytes} bytes) exceeds 50 MiB limit!`);
  }
  console.log(
    `  Panel bundle: ${(panelBytes / 1024).toFixed(1)} KiB | Full package (${allPluginFiles.length} files): ${(totalBytes / (1024 * 1024)).toFixed(2)} MiB (all files < 1 MiB, total < 50 MiB)`
  );
}

async function main() {
  await fs.mkdir(outDir, { recursive: true });
  await bundleVendorAndApp();
  await copyGlbModels();
  await writeStylesAndHtml();
  await verifyPackageBudgets();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
