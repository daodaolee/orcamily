import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const rootDir = path.resolve(__dirname, '..');

const HASH_STAMP_FILE = '.toolchain-hash';

export function computeToolchainHash(projectRoot = rootDir) {
  const pkgBuf = fs.readFileSync(path.join(projectRoot, 'package.json'));
  const lockPath = path.join(projectRoot, 'package-lock.json');
  const hasLock = fs.existsSync(lockPath);
  const lockBuf = hasLock ? fs.readFileSync(lockPath) : Buffer.alloc(0);

  return crypto
    .createHash('sha256')
    .update(`pkg:${pkgBuf.length}\n`)
    .update(pkgBuf)
    .update(`\nlock:${hasLock ? lockBuf.length : 'absent'}\n`)
    .update(lockBuf)
    .digest('hex');
}

function listDeclaredPackages(pkgObj) {
  return [
    ...Object.keys(pkgObj.dependencies ?? {}),
    ...Object.keys(pkgObj.devDependencies ?? {}),
  ];
}

function isOwnedDirectory(dirPath) {
  try {
    const st = fs.lstatSync(dirPath);
    if (st.isSymbolicLink() || !st.isDirectory()) return false;
    if (typeof process.getuid === 'function' && st.uid !== process.getuid()) return false;
    return true;
  } catch {
    return false;
  }
}

function resolveSafeCacheBaseDir(tmpRoot) {
  const sharedCandidate = path.join(tmpRoot, 'orcamily-toolchain-v1');
  if (!fs.existsSync(sharedCandidate)) {
    fs.mkdirSync(sharedCandidate, { recursive: true, mode: 0o700 });
  }
  if (isOwnedDirectory(sharedCandidate)) return sharedCandidate;

  const uid = typeof process.getuid === 'function' ? process.getuid() : process.pid;
  const scoped = path.join(tmpRoot, `orcamily-toolchain-v1-${uid}`);
  fs.mkdirSync(scoped, { recursive: true, mode: 0o700 });
  if (!isOwnedDirectory(scoped)) {
    throw new Error(`Unsafe toolchain cache directory: ${scoped}`);
  }
  return scoped;
}

function isToolchainCacheValid(cacheDir, nmDir, pkgObj, expectedHash) {
  if (!isOwnedDirectory(cacheDir)) return false;
  if (!fs.existsSync(path.join(cacheDir, 'package.json'))) return false;
  const stampPath = path.join(cacheDir, HASH_STAMP_FILE);
  if (!fs.existsSync(stampPath)) return false;
  if (fs.readFileSync(stampPath, 'utf8').trim() !== expectedHash) return false;

  for (const pkgName of listDeclaredPackages(pkgObj)) {
    const pkgJsonPath = path.join(nmDir, ...pkgName.split('/'), 'package.json');
    if (!fs.existsSync(pkgJsonPath)) return false;
  }
  return true;
}

function defaultInstall(cacheDir) {
  execFileSync('npm', ['install', '--no-audit', '--no-fund'], {
    cwd: cacheDir,
    stdio: 'inherit',
  });
}

/**
 * Keeps heavy dev toolchain (70 MiB node_modules + .bin symlinks) in os.tmpdir()
 * keyed by package.json + package-lock.json SHA-256 so the plugin directory stays
 * < 1.3 MiB with zero symlinks while invalidating immediately on dependency drift.
 */
export function ensureOutOfTreeToolchain(options = {}) {
  const projectRoot = path.resolve(options.projectRoot || rootDir);
  const tmpRoot = path.resolve(options.tmpRoot || os.tmpdir());
  const installFn = options.installer || defaultInstall;

  const pkgRaw = fs.readFileSync(path.join(projectRoot, 'package.json'), 'utf8');
  const pkgObj = JSON.parse(pkgRaw);
  const hash = computeToolchainHash(projectRoot);
  const cacheBaseDir = resolveSafeCacheBaseDir(tmpRoot);
  const cacheDir = path.join(cacheBaseDir, hash.slice(0, 16));
  const nmDir = path.join(cacheDir, 'node_modules');

  if (!isToolchainCacheValid(cacheDir, nmDir, pkgObj, hash)) {
    fs.rmSync(cacheDir, { recursive: true, force: true });
    fs.mkdirSync(cacheDir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(cacheDir, 'package.json'), pkgRaw, 'utf8');
    const lockPath = path.join(projectRoot, 'package-lock.json');
    if (fs.existsSync(lockPath)) {
      fs.copyFileSync(lockPath, path.join(cacheDir, 'package-lock.json'));
    }
    installFn(cacheDir);
    fs.writeFileSync(path.join(cacheDir, HASH_STAMP_FILE), `${hash}\n`, 'utf8');
  }

  const req = createRequire(path.join(cacheDir, 'package.json'));
  return { cacheDir, nmDir, req, hash };
}
