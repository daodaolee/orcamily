import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectIslandSnapshot } from '../src/worker/collector.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const defaultRootDir = path.resolve(__dirname, '..');

const ALLOWED_STATIC_SUBDIRS = [
  path.join('dist', 'panel'),
  path.join('assets', 'models'),
];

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

function tryDecodePathname(rawPathname) {
  if (!rawPathname.startsWith('/') || rawPathname.startsWith('//') || rawPathname.includes('\\')) {
    return null;
  }
  try {
    const decoded = decodeURIComponent(rawPathname);
    if (!decoded.startsWith('/') || decoded.includes('\0') || decoded.includes('\\')) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}

function isStrictlyWithinDir(targetPath, dirPath) {
  const cleanDir = dirPath.replace(/[\\/]+$/, '');
  if (!targetPath.startsWith(`${cleanDir}${path.sep}`)) return false;
  const rel = path.relative(cleanDir, targetPath);
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

function isWithinAnyDir(targetPath, dirs) {
  return dirs.some((dir) => isStrictlyWithinDir(targetPath, dir));
}

function isWithinOrEqualAnyDir(targetPath, dirs) {
  return dirs.some((dir) => targetPath === dir.replace(/[\\/]+$/, '') || isStrictlyWithinDir(targetPath, dir));
}

async function resolveCanonicalStaticRoots(projectRoot) {
  const realProject = await fs.realpath(projectRoot).catch(() => null);
  if (!realProject) return [];
  const roots = await Promise.all(
    ALLOWED_STATIC_SUBDIRS.map((sub) => fs.realpath(path.resolve(projectRoot, sub)).catch(() => null))
  );
  return roots.filter((dir) => Boolean(dir) && isStrictlyWithinDir(dir, realProject));
}

async function hasEscapingComponent(projectRoot, candidatePath, canonicalRoots) {
  let cur = projectRoot;
  for (const seg of path.relative(projectRoot, candidatePath).split(path.sep)) {
    cur = path.join(cur, seg);
    let lst;
    try {
      lst = await fs.lstat(cur);
    } catch (err) {
      return err?.code !== 'ENOENT' && err?.code !== 'ENOTDIR';
    }
    if (lst.isSymbolicLink()) {
      const target = await fs.realpath(cur).catch(() => null);
      if (!target || !isWithinOrEqualAnyDir(target, canonicalRoots)) return true;
    }
  }
  return false;
}

export async function resolveConfinedPreviewFile(rawPathname, projectRoot = defaultRootDir) {
  const mapped = rawPathname === '/' ? '/dist/panel/index.html' : rawPathname;
  const decoded = tryDecodePathname(mapped);
  if (!decoded) return { status: 403 };

  const candidatePath = path.resolve(projectRoot, decoded.replace(/^\/+/, ''));
  const allowedRoots = ALLOWED_STATIC_SUBDIRS.map((sub) => path.resolve(projectRoot, sub));
  if (!isWithinAnyDir(candidatePath, allowedRoots)) return { status: 403 };

  const canonicalRoots = await resolveCanonicalStaticRoots(projectRoot);
  if (canonicalRoots.length === 0) return { status: 403 };

  let realTarget;
  try {
    realTarget = await fs.realpath(candidatePath);
  } catch {
    const escaped = await hasEscapingComponent(projectRoot, candidatePath, canonicalRoots);
    return { status: escaped ? 403 : 404 };
  }

  if (!isWithinAnyDir(realTarget, canonicalRoots)) return { status: 403 };
  const st = await fs.stat(realTarget).catch(() => null);
  if (!st?.isFile()) return { status: 403 };
  return { status: 200, realPath: realTarget };
}

async function readRegularFileOnce(realPath, isHead) {
  const flags = fsSync.constants.O_RDONLY | (fsSync.constants.O_NOFOLLOW ?? 0);
  const fh = await fs.open(realPath, flags);
  try {
    const st = await fh.stat();
    if (!st.isFile()) return null;
    return isHead ? Buffer.alloc(0) : await fh.readFile();
  } finally {
    await fh.close();
  }
}

function sendText(res, status, body, isHead = false) {
  res.writeHead(status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(isHead ? undefined : body);
}

async function serveSnapshot(url, res, state, opts, isHead) {
  const force = url.searchParams.get('force') === '1';
  const mode = url.searchParams.get('mode') === 'demo' ? 'demo' : 'live';
  if (force || !state.byMode[mode] || Date.now() - state.atByMode[mode] > 8000) {
    state.byMode[mode] = await collectIslandSnapshot({
      mode,
      enableCliProbe: opts.enableCliProbe ?? process.env.ORCAMILY_DISABLE_CLI !== '1',
      enableGitProbe: opts.enableGitProbe ?? process.env.ORCAMILY_DISABLE_GIT !== '1',
    });
    state.atByMode[mode] = Date.now();
  }
  res.writeHead(200, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(isHead ? undefined : JSON.stringify(state.byMode[mode]));
}

async function handleStaticRequest(rawPathname, projectRoot, res, isHead) {
  const resolved = await resolveConfinedPreviewFile(rawPathname, projectRoot);
  if (resolved.status !== 200) {
    sendText(res, resolved.status, resolved.status === 403 ? 'Forbidden' : 'Not Found', isHead);
    return;
  }
  const data = await readRegularFileOnce(resolved.realPath, isHead);
  if (!data) {
    sendText(res, 403, 'Forbidden', isHead);
    return;
  }
  const ext = path.extname(resolved.realPath).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    'Cache-Control': 'no-store',
  });
  res.end(isHead ? undefined : data);
}

export function createPreviewServer(options = {}) {
  const projectRoot = path.resolve(options.projectRoot || defaultRootDir);
  const state = { byMode: { live: null, demo: null }, atByMode: { live: 0, demo: 0 } };

  return http.createServer(async (req, res) => {
    const method = req.method || 'GET';
    if (method !== 'GET' && method !== 'HEAD') {
      sendText(res, 405, 'Method Not Allowed');
      return;
    }
    const isHead = method === 'HEAD';
    const rawUrl = req.url || '/';
    if (!rawUrl.startsWith('/') || rawUrl.startsWith('//') || rawUrl.includes('\\')) {
      sendText(res, 403, 'Forbidden', isHead);
      return;
    }
    try {
      const rawPathname = rawUrl.split(/[?#]/, 1)[0] || '/';
      if (rawPathname === '/api/snapshot') {
        await serveSnapshot(new URL(rawUrl, 'http://127.0.0.1'), res, state, options, isHead);
        return;
      }
      await handleStaticRequest(rawPathname, projectRoot, res, isHead);
    } catch {
      if (!res.headersSent) sendText(res, 404, 'Not Found', isHead);
    }
  });
}

function isDirectExecution() {
  if (!process.argv[1]) return false;
  try {
    return fsSync.realpathSync(process.argv[1]) === fsSync.realpathSync(__filename);
  } catch {
    return path.resolve(process.argv[1]) === __filename;
  }
}

if (isDirectExecution()) {
  const port = Number(process.env.PORT || 20950);
  const server = createPreviewServer();
  server.listen(port, '127.0.0.1', () => {
    console.log(`Orcamily local preview listening at http://127.0.0.1:${port}/dist/panel/index.html`);
  });
}
