import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const BINARY_EXTENSIONS = new Set([
  '.glb', '.gltf', '.bin', '.png', '.jpg', '.jpeg', '.webp', '.gif', '.ico', '.woff', '.woff2',
]);

// Build macOS home prefix and retired private project slug dynamically so this script stays free of literals.
const MAC_HOME_RE = new RegExp('(?:^|[^A-Za-z0-9_/])/' + 'Users/[A-Za-z0-9_][A-Za-z0-9._-]*');
const LINUX_HOME_RE = /(?:^|[^A-Za-z0-9_/])\/home\/(?!user(?:\/|\b)|runner(?:\/|\b))[A-Za-z0-9_][A-Za-z0-9._-]*/;
const WIN_HOME_RE = /[A-Za-z]:(?:\\\\|\/)Users(?:\\\\|\/)(?!Public\b|Default\b)[A-Za-z0-9_][A-Za-z0-9._-]*/;
const PRIVATE_KEY_RE = /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP |ENCRYPTED )?PRIVATE KEY-----/;
const LEGACY_SPIRE_SLUG_RE = new RegExp('\\ban' + 'am[-_]spire\\b', 'i');

const SECRET_RULES = [
  { id: 'openai-style-key', re: /\bsk-(?:proj-|live-|test-)?[A-Za-z0-9_-]{16,}\b/ },
  { id: 'aws-access-key-id', re: /\bAKIA[0-9A-Z]{16}\b/ },
  { id: 'google-api-key', re: /\bAIza[0-9A-Za-z_-]{20,}\b/ },
  { id: 'github-classic-token', re: /\bgh[pousr]_[A-Za-z0-9_]{20,}\b/ },
  { id: 'github-fine-pat', re: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/ },
  { id: 'slack-token', re: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/ },
  { id: 'gitlab-pat', re: /\bglpat-[A-Za-z0-9_-]{16,}\b/ },
  { id: 'hf-token', re: /\bhf_[A-Za-z0-9]{20,}\b/ },
  { id: 'gcp-oauth-token', re: /\bAQ\.Ab8R[A-Za-z0-9_-]{16,}\b/ },
  { id: 'jwt-token', re: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{8,}\b/ },
];

const OUTBOUND_URL_LITERAL_RE = /(?:https?|wss?):\/\/[A-Za-z0-9][^\s"'`<>)\\]*/gi;
const ALLOWED_NON_NETWORK_XMLNS = new Set([
  'http://www.w3.org/2000/svg',
  'http://www.w3.org/1999/xhtml',
]);

function isZeroNetworkRuntimeFile(relPath) {
  return (
    /^dist\/panel\/.+\.(?:html|css|js|mjs)$/.test(relPath) ||
    (/^src\/.+\.ts$/.test(relPath) && !isTestFile(relPath))
  );
}

function listCandidateFiles() {
  const out = execFileSync(
    'git',
    ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
    { cwd: rootDir, encoding: 'utf8' }
  );
  return [...new Set(out.split('\0').filter(Boolean))].sort();
}

function isTestFile(relPath) {
  return /^(?:tests\/.*\.test\.ts|src\/.*\.test\.ts)$/.test(relPath);
}

function isSyntheticTestFixtureToken(line) {
  return /(?:1234567890|9876543210|123456-789012|EXAMPLE)/.test(line);
}

function scanZeroNetworkLiterals(relPath, lineNo, line, hits) {
  if (!isZeroNetworkRuntimeFile(relPath)) return;
  for (const match of line.matchAll(OUTBOUND_URL_LITERAL_RE)) {
    const rawUrl = match[0].replace(/[.,;:%]+$/, '');
    if (ALLOWED_NON_NETWORK_XMLNS.has(rawUrl)) continue;
    hits.push(`${relPath}:${lineNo} [outbound-network-url:${rawUrl}]`);
  }
}

function scanLine(relPath, lineNo, line, extraRe, hits) {
  if (MAC_HOME_RE.test(line) || LINUX_HOME_RE.test(line) || WIN_HOME_RE.test(line)) {
    hits.push(`${relPath}:${lineNo} [hardcoded-home-path]`);
  }
  if (PRIVATE_KEY_RE.test(line)) {
    hits.push(`${relPath}:${lineNo} [private-key-header]`);
  }
  if (LEGACY_SPIRE_SLUG_RE.test(line)) {
    hits.push(`${relPath}:${lineNo} [retired-private-project-slug]`);
  }
  for (const rule of SECRET_RULES) {
    if (!rule.re.test(line)) continue;
    if (isTestFile(relPath) && isSyntheticTestFixtureToken(line)) continue;
    hits.push(`${relPath}:${lineNo} [${rule.id}]`);
  }
  if (extraRe && extraRe.test(line)) {
    hits.push(`${relPath}:${lineNo} [custom-privacy-pattern]`);
  }
  scanZeroNetworkLiterals(relPath, lineNo, line, hits);
}

function scanFile(relPath, extraRe, hits) {
  const ext = path.extname(relPath).toLowerCase();
  if (BINARY_EXTENSIONS.has(ext)) return false;
  const fullPath = path.join(rootDir, relPath);
  if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) return false;

  const buf = fs.readFileSync(fullPath);
  if (buf.includes(0)) return false;

  const lines = buf.toString('utf8').split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    scanLine(relPath, i + 1, lines[i], extraRe, hits);
  }
  return true;
}

function main() {
  const extraPattern = process.env.ORCAMILY_PRIVACY_EXTRA_REGEX;
  const extraRe = extraPattern ? new RegExp(extraPattern, 'i') : null;
  const files = listCandidateFiles();
  const hits = [];
  let scannedCount = 0;

  for (const rel of files) {
    if (scanFile(rel, extraRe, hits)) scannedCount++;
  }

  if (hits.length > 0) {
    console.error(`PRIVACY_HITS=${hits.length}`);
    for (const hit of hits) console.error(`  - ${hit}`);
    process.exit(1);
  }
  console.log(`PRIVACY_HITS=0 (scanned ${scannedCount} text files, zero-network src/ & dist/ verified)`);
}

main();
