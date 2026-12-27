import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { ensureOutOfTreeToolchain, rootDir } from './toolchain.mjs';

const { nmDir } = ensureOutOfTreeToolchain();
const tscJs = path.join(nmDir, 'typescript', 'bin', 'tsc');

const hostTypesDir = path.join(rootDir, '.orca', 'types');
const hostTsconfig = path.join(hostTypesDir, 'tsconfig.json');
const hasHostTypes = fs.existsSync(hostTsconfig);

const tmpTsconfig = path.join(rootDir, '.orca', 'tsconfig.check.json');
fs.mkdirSync(path.dirname(tmpTsconfig), { recursive: true });

if (hasHostTypes) {
  // Inside Orca host / after `orca plugin check`: extend real host-generated types
  fs.writeFileSync(
    tmpTsconfig,
    JSON.stringify(
      {
        extends: '../tsconfig.json',
        compilerOptions: {
          baseUrl: '..',
          typeRoots: ['../.orca/types', path.join(nmDir, '@types')],
          paths: {
            three: [path.join(nmDir, '@types/three/index.d.ts')],
            'three/*': [path.join(nmDir, '@types/three/*')],
          },
        },
        include: ['../src', '../tests'],
      },
      null,
      2
    )
  );
} else {
  // Fresh checkout / GitHub Actions CI without host-generated `.orca/types`:
  // use strict standalone compiler options + minimal ambient Orca CI stubs.
  fs.writeFileSync(
    tmpTsconfig,
    JSON.stringify(
      {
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
      },
      null,
      2
    )
  );
}

execFileSync(process.execPath, [tscJs, '--noEmit', '-p', tmpTsconfig], {
  cwd: rootDir,
  stdio: 'inherit',
});
console.log(
  `  TypeScript check passed (0 errors, mode=${hasHostTypes ? 'host-types' : 'ci-stubs'})`
);
