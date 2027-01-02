import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const previewModuleUrl = new URL('../scripts/preview.mjs', import.meta.url).href;

interface PreviewModule {
  resolveConfinedPreviewFile: (
    rawPathname: string,
    projectRoot?: string
  ) => Promise<{ status: 200; realPath: string } | { status: 403 | 404 }>;
  createPreviewServer: (options?: {
    projectRoot?: string;
    enableCliProbe?: boolean;
    enableGitProbe?: boolean;
  }) => http.Server;
}

function httpRequest(
  port: number,
  rawPath: string,
  method: 'GET' | 'HEAD' | 'POST' = 'GET'
): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: rawPath, method }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
      res.on('end', () => {
        resolve({
          status: res.statusCode ?? 0,
          headers: res.headers,
          body: Buffer.concat(chunks).toString('utf8'),
        });
      });
    });
    req.on('error', reject);
    req.end();
  });
}

async function getFreePort(): Promise<number> {
  const srv = http.createServer();
  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const port = (srv.address() as AddressInfo).port;
  await new Promise<void>((resolve) => srv.close(() => resolve()));
  return port;
}

async function stopChild(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = once(child, 'exit');
  child.kill('SIGTERM');
  const killTimer = setTimeout(() => child.kill('SIGKILL'), 1500);
  try {
    await exited;
  } finally {
    clearTimeout(killTimer);
  }
}

async function buildPreviewFixture() {
  const parentDir = await fs.mkdtemp(path.join(os.tmpdir(), 'orcamily-preview-suite-'));
  const projectRoot = path.join(parentDir, 'orcamily');
  const siblingRoot = path.join(parentDir, 'orcamily-secret');
  const panelSibling = path.join(projectRoot, 'dist', 'panel-secret');
  const panelDir = path.join(projectRoot, 'dist', 'panel');
  const modelsDir = path.join(projectRoot, 'assets', 'models');

  await Promise.all([
    fs.mkdir(path.join(panelDir, 'sub'), { recursive: true }),
    fs.mkdir(modelsDir, { recursive: true }),
    fs.mkdir(siblingRoot, { recursive: true }),
    fs.mkdir(panelSibling, { recursive: true }),
  ]);
  await Promise.all([
    fs.writeFile(path.join(projectRoot, 'package.json'), '{"name":"private-pkg"}\n', 'utf8'),
    fs.writeFile(path.join(siblingRoot, 'leak.txt'), 'SIBLING_SECRET', 'utf8'),
    fs.writeFile(path.join(panelSibling, 'leak.js'), 'PANEL_SIBLING_SECRET', 'utf8'),
    fs.writeFile(path.join(panelDir, 'index.html'), '<!doctype html><title>Island</title>', 'utf8'),
    fs.writeFile(path.join(panelDir, 'app.js'), 'export const ready = true;\n', 'utf8'),
    fs.writeFile(path.join(modelsDir, 'sample.glb'), 'glTF-binary-stub', 'utf8'),
  ]);
  await fs.symlink(path.join(siblingRoot, 'leak.txt'), path.join(panelDir, 'escape-outside.txt'));
  await fs.symlink(path.join(projectRoot, 'package.json'), path.join(panelDir, 'escape-repo.json'));
  await fs.symlink(siblingRoot, path.join(panelDir, 'symdir'));
  await fs.symlink(path.join(siblingRoot, 'missing.txt'), path.join(panelDir, 'dangling.txt'));
  await fs.symlink(path.join(siblingRoot, 'missing-dir'), path.join(panelDir, 'dangling-dir'));
  return { parentDir, projectRoot, siblingRoot, modelsDir };
}

async function withTestPreviewServer(
  projectRoot: string,
  fn: (port: number) => Promise<void>
): Promise<void> {
  const previewMod = (await import(previewModuleUrl)) as PreviewModule;
  const server = previewMod.createPreviewServer({
    projectRoot,
    enableCliProbe: false,
    enableGitProbe: false,
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    await fn((server.address() as AddressInfo).port);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test('CLI preview.mjs entry serves dist/panel/index.html and rejects /package.json with 403', async () => {
  const port = await getFreePort();
  const child = spawn(process.execPath, [path.join(repoRoot, 'scripts', 'preview.mjs')], {
    cwd: repoRoot,
    env: { ...process.env, PORT: String(port), ORCAMILY_DISABLE_CLI: '1', ORCAMILY_DISABLE_GIT: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('preview.mjs startup timed out')), 4000);
      child.stdout.on('data', (chunk) => {
        if (String(chunk).includes('listening at')) {
          clearTimeout(timer);
          resolve();
        }
      });
      child.once('exit', (code) => {
        clearTimeout(timer);
        reject(new Error(`preview.mjs exited early (${String(code)})`));
      });
    });
    assert.equal((await httpRequest(port, '/')).status, 200);
    assert.equal((await httpRequest(port, '/package.json')).status, 403);
  } finally {
    await stopChild(child);
  }
});

test('preview server serves confined dist/panel/, assets/models/, HEAD, and demo snapshot', async () => {
  const { parentDir, projectRoot } = await buildPreviewFixture();
  try {
    await withTestPreviewServer(projectRoot, async (port) => {
      const okRoot = await httpRequest(port, '/');
      assert.equal(okRoot.status, 200);
      assert.match(String(okRoot.headers['content-type']), /text\/html/);
      assert.ok(okRoot.body.includes('<title>Island</title>'));

      const headRes = await httpRequest(port, '/dist/panel/app.js', 'HEAD');
      assert.equal(headRes.status, 200);
      assert.equal(headRes.body, '');

      const glbRes = await httpRequest(port, '/assets/models/sample.glb');
      assert.equal(glbRes.status, 200);
      assert.equal(glbRes.headers['content-type'], 'model/gltf-binary');

      const demoSnap = await httpRequest(port, '/api/snapshot?mode=demo');
      assert.equal(demoSnap.status, 200);
      assert.equal(JSON.parse(demoSnap.body).sourceMode, 'demo');

      assert.equal((await httpRequest(port, '/dist/panel/app.js', 'POST')).status, 405);
    });
  } finally {
    await fs.rm(parentDir, { recursive: true, force: true });
  }
});

const FORBIDDEN_PREVIEW_PATHS = [
  '/..%2Forcamily-secret/leak.txt',
  '/dist/panel/..%2Fpanel-secret/leak.js',
  '/dist/panel/..%2F..%2Fpackage.json',
  '/dist/panel/..%5C..%5Cpackage.json',
  '/dist/panel\\app.js',
  '//%E0%A4%A',
  '//example.org/dist/panel/app.js',
  '/package.json',
  '/dist/panel',
  '/dist/panel/sub',
  '/dist/panel/escape-outside.txt',
  '/dist/panel/escape-repo.json',
  '/dist/panel/symdir/leak.txt',
  '/dist/panel/symdir/does-not-exist.txt',
  '/dist/panel/dangling.txt',
  '/dist/panel/dangling-dir/app.js',
  '/%E0%A4%A',
  '/dist/panel/index.html%00.png',
];

test('preview server blocks sibling-prefix traversal, intermediate/root symlinks, and backslashes', async () => {
  const { parentDir, projectRoot, siblingRoot, modelsDir } = await buildPreviewFixture();
  try {
    await withTestPreviewServer(projectRoot, async (port) => {
      for (const badPath of FORBIDDEN_PREVIEW_PATHS) {
        const res = await httpRequest(port, badPath);
        assert.equal(res.status, 403, `Expected 403 for ${badPath}, got ${res.status}`);
        assert.ok(!res.body.includes('SECRET') && !res.body.includes('private-pkg'));
      }
      const missingRes = await httpRequest(port, '/dist/panel/missing-asset.js');
      assert.equal(missingRes.status, 404);
      assert.ok(!missingRes.body.includes(projectRoot), '404 body must not leak host path');

      await fs.rm(modelsDir, { recursive: true, force: true });
      await fs.symlink(siblingRoot, modelsDir);
      const rootSymRes = await httpRequest(port, '/assets/models/leak.txt');
      assert.equal(rootSymRes.status, 403, 'Symlinked assets/models escaping projectRoot must return 403');
    });
  } finally {
    await fs.rm(parentDir, { recursive: true, force: true });
  }
});
