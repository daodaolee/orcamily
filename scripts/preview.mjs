import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectIslandSnapshot } from '../src/worker/collector.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const port = Number(process.env.PORT || 20950);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.glb': 'model/gltf-binary',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

const cachedByMode = { live: null, demo: null };
const cachedAtByMode = { live: 0, demo: 0 };

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', `http://127.0.0.1:${port}`);
    if (url.pathname === '/api/snapshot') {
      const force = url.searchParams.get('force') === '1';
      const mode = url.searchParams.get('mode') === 'demo' ? 'demo' : 'live';
      if (force || !cachedByMode[mode] || Date.now() - cachedAtByMode[mode] > 8000) {
        cachedByMode[mode] = await collectIslandSnapshot({
          mode,
          enableCliProbe: process.env.ORCAMILY_DISABLE_CLI !== '1',
          enableGitProbe: process.env.ORCAMILY_DISABLE_GIT !== '1',
        });
        cachedAtByMode[mode] = Date.now();
      }
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(JSON.stringify(cachedByMode[mode]));
      return;
    }

    const reqPath = url.pathname === '/' ? '/dist/panel/index.html' : decodeURIComponent(url.pathname);
    const fullPath = path.resolve(rootDir, `.${reqPath}`);
    if (!fullPath.startsWith(rootDir)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }

    const data = await fs.readFile(fullPath);
    const ext = path.extname(fullPath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
    res.end(data);
  } catch (err) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(`Not found: ${String(err)}`);
  }
});

server.listen(port, '127.0.0.1', () => {
  console.log(`Orcamily local preview listening at http://127.0.0.1:${port}/dist/panel/index.html`);
});
