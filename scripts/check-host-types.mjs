import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { ensureOutOfTreeToolchain, rootDir } from './toolchain.mjs';

/**
 * Orca host-generated `.orca/types/tsconfig.json` compiles with `["ES2022", "DOM"]`
 * and omits `DOM.Iterable`. This sensor enforces that exact library boundary on every
 * machine (even when `.orca/types` is present or absent) so TS2488 never regresses.
 */
function assertNoDomIterableInConfigs() {
  for (const rel of ['tsconfig.json', path.join('scripts', 'typecheck.mjs')]) {
    const raw = fs.readFileSync(path.join(rootDir, rel), 'utf8');
    if (raw.includes('DOM.Iterable')) {
      throw new Error(`${rel} must not enable DOM.Iterable (violates Orca host TS2488 gate)`);
    }
  }
}

function buildStrictHostTsconfig(nmDir) {
  return {
    compilerOptions: {
      target: 'ES2022',
      module: 'ESNext',
      moduleResolution: 'bundler',
      lib: ['ES2022', 'DOM'],
      allowImportingTsExtensions: true,
      resolveJsonModule: true,
      isolatedModules: true,
      strict: true,
      noEmit: true,
      skipLibCheck: true,
      baseUrl: '..',
      typeRoots: [path.join(nmDir, '@types')],
      types: ['node', 'three'],
      paths: {
        three: [path.join(nmDir, '@types/three/index.d.ts')],
        'three/*': [path.join(nmDir, '@types/three/*')],
      },
    },
    include: ['../src', '../tests', '../scripts/orca-ci-stubs.d.ts'],
  };
}

function main() {
  assertNoDomIterableInConfigs();
  const { nmDir } = ensureOutOfTreeToolchain();
  const tscJs = path.join(nmDir, 'typescript', 'bin', 'tsc');
  const tmpTsconfig = path.join(rootDir, '.orca', 'tsconfig.host-types.json');

  fs.mkdirSync(path.dirname(tmpTsconfig), { recursive: true });
  fs.writeFileSync(tmpTsconfig, JSON.stringify(buildStrictHostTsconfig(nmDir), null, 2));

  execFileSync(process.execPath, [tscJs, '--noEmit', '-p', tmpTsconfig], {
    cwd: rootDir,
    stdio: 'inherit',
  });
  console.log('HOST_TYPES_OK (strict lib=["ES2022","DOM"], zero DOM.Iterable)');
}

main();
