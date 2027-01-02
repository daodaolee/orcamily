import assert from 'node:assert/strict';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const toolchainModuleUrl = new URL('../scripts/toolchain.mjs', import.meta.url).href;

interface ToolchainModule {
  computeToolchainHash: (projectRoot?: string) => string;
  ensureOutOfTreeToolchain: (options?: {
    projectRoot?: string;
    tmpRoot?: string;
    installer?: (cacheDir: string) => void;
  }) => { cacheDir: string; nmDir: string; req: NodeRequire; hash: string };
}

function writeStubNodeModules(cacheDir: string) {
  const pkg = JSON.parse(fsSync.readFileSync(path.join(cacheDir, 'package.json'), 'utf8')) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
  const names = [...Object.keys(pkg.dependencies ?? {}), ...Object.keys(pkg.devDependencies ?? {})];
  for (const name of names) {
    const dir = path.join(cacheDir, 'node_modules', ...name.split('/'));
    fsSync.mkdirSync(dir, { recursive: true });
    fsSync.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name, version: '1.0.0' }));
  }
}

async function createToolchainSandbox() {
  const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), 'orcamily-toolchain-suite-'));
  const projectRoot = path.join(sandbox, 'proj');
  const tmpRoot = path.join(sandbox, 'tmp');
  await fs.mkdir(projectRoot, { recursive: true });
  const pkgPath = path.join(projectRoot, 'package.json');
  const lockPath = path.join(projectRoot, 'package-lock.json');
  await fs.writeFile(
    pkgPath,
    JSON.stringify({
      name: 't',
      dependencies: { three: '0.174.0' },
      devDependencies: { '@types/node': '22.13.0', esbuild: '0.25.0' },
    }),
    'utf8'
  );
  await fs.writeFile(lockPath, JSON.stringify({ lockfileVersion: 3, integrity: 'sha512-v1' }), 'utf8');
  return { sandbox, projectRoot, tmpRoot, pkgPath, lockPath };
}

test('toolchain.mjs keys cache by package.json + package-lock.json hash and invalidates on drift', async () => {
  const toolchainMod = (await import(toolchainModuleUrl)) as ToolchainModule;
  const { sandbox, projectRoot, tmpRoot, pkgPath, lockPath } = await createToolchainSandbox();
  let installs = 0;
  const runEnsure = () =>
    toolchainMod.ensureOutOfTreeToolchain({
      projectRoot,
      tmpRoot,
      installer: (dir) => { installs += 1; writeStubNodeModules(dir); },
    });

  try {
    const first = runEnsure();
    assert.equal(installs, 1);
    assert.equal(runEnsure().cacheDir, first.cacheDir);
    assert.equal(installs, 1, 'Unchanged package.json + package-lock.json must hit cache');

    await fs.writeFile(lockPath, JSON.stringify({ lockfileVersion: 3, integrity: 'sha512-v2' }), 'utf8');
    const afterLock = runEnsure();
    assert.equal(installs, 2);
    assert.notEqual(afterLock.cacheDir, first.cacheDir);

    await fs.writeFile(pkgPath, JSON.stringify({ name: 't', dependencies: { three: '0.175.0' } }), 'utf8');
    const afterPkg = runEnsure();
    assert.equal(installs, 3);
    assert.notEqual(afterPkg.cacheDir, afterLock.cacheDir);

    await fs.rm(lockPath);
    const afterLockRm = runEnsure();
    assert.equal(installs, 4);
    assert.notEqual(afterLockRm.cacheDir, afterPkg.cacheDir);
  } finally {
    await fs.rm(sandbox, { recursive: true, force: true });
  }
});

test('toolchain.mjs recovers cleanly after an interrupted install or missing scoped package', async () => {
  const toolchainMod = (await import(toolchainModuleUrl)) as ToolchainModule;
  const { sandbox, projectRoot, tmpRoot } = await createToolchainSandbox();
  let attempts = 0;

  try {
    assert.throws(() =>
      toolchainMod.ensureOutOfTreeToolchain({
        projectRoot,
        tmpRoot,
        installer: (dir) => {
          attempts += 1;
          writeStubNodeModules(dir);
          throw new Error('simulated interrupted npm install');
        },
      })
    );
    assert.equal(attempts, 1);

    const recovered = toolchainMod.ensureOutOfTreeToolchain({
      projectRoot,
      tmpRoot,
      installer: (dir) => { attempts += 1; writeStubNodeModules(dir); },
    });
    assert.equal(attempts, 2, 'Failed install without .toolchain-hash stamp must re-run installer');

    await fs.rm(path.join(recovered.nmDir, '@types', 'node', 'package.json'));
    toolchainMod.ensureOutOfTreeToolchain({
      projectRoot,
      tmpRoot,
      installer: (dir) => { attempts += 1; writeStubNodeModules(dir); },
    });
    assert.equal(attempts, 3, 'Missing scoped package inside cached node_modules must self-heal');
  } finally {
    await fs.rm(sandbox, { recursive: true, force: true });
  }
});
