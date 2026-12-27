import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const rootDir = path.resolve(__dirname, '..');

/**
 * Keeps heavy dev toolchain (70 MiB node_modules + .bin symlinks) in os.tmpdir()
 * so the Orca plugin directory itself stays < 1.3 MiB with zero symlinks for
 * `orca plugin inspect` and `orca plugin dev load`.
 */
export function ensureOutOfTreeToolchain() {
  const cacheDir = path.join(os.tmpdir(), 'orcamily-toolchain-v1');
  const nmDir = path.join(cacheDir, 'node_modules');
  const esbuildPkg = path.join(nmDir, 'esbuild', 'package.json');
  const threePkg = path.join(nmDir, 'three', 'package.json');
  const tsPkg = path.join(nmDir, 'typescript', 'package.json');

  if (!fs.existsSync(esbuildPkg) || !fs.existsSync(threePkg) || !fs.existsSync(tsPkg)) {
    fs.mkdirSync(cacheDir, { recursive: true });
    const pkgJson = fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8');
    fs.writeFileSync(path.join(cacheDir, 'package.json'), pkgJson, 'utf8');
    const lockPath = path.join(rootDir, 'package-lock.json');
    if (fs.existsSync(lockPath)) {
      fs.copyFileSync(lockPath, path.join(cacheDir, 'package-lock.json'));
    }
    execFileSync('npm', ['install', '--no-audit', '--no-fund'], {
      cwd: cacheDir,
      stdio: 'inherit',
    });
  }

  const req = createRequire(path.join(cacheDir, 'package.json'));
  return { cacheDir, nmDir, req };
}
