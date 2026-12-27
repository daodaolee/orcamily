import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MAX_FILE_LINES = 300;
const MAX_FN_LINES = 40;
const MAX_NESTING = 3;
const CODE_PATH_RE = /^(?:src|scripts|tests)\/.*\.(?:ts|mjs|css)$/;
const COMMENT_DEBT_RE =
  /(?:\/\/|\/\*).*?\b(?:TODO|FIXME)\b(?!\s*\((?:#\d+|EX-[A-Z0-9-]+|CHG-[A-Za-z0-9-]+)\))/;

function parseArgs(argv) {
  let baseRef = null;
  let scanAll = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--all') scanAll = true;
    if (argv[i] === '--base' && argv[i + 1]) baseRef = argv[++i];
  }
  return { baseRef, scanAll };
}

function tryGitLines(args) {
  try {
    const out = execFileSync('git', args, { cwd: rootDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  } catch {
    return null;
  }
}

function collectTargetFiles({ baseRef, scanAll }) {
  if (scanAll) {
    const all = tryGitLines(['ls-files', '--cached', '--others', '--exclude-standard']) ?? [];
    return all.filter((f) => CODE_PATH_RE.test(f));
  }
  const changed = new Set([
    ...(tryGitLines(['diff', '--name-only', '--diff-filter=ACMR', 'HEAD']) ?? []),
    ...(tryGitLines(['ls-files', '--others', '--exclude-standard']) ?? []),
  ]);
  if (baseRef) {
    const mergeBase = tryGitLines(['merge-base', 'HEAD', baseRef])?.[0];
    const diffLines = mergeBase
      ? tryGitLines(['diff', '--name-only', '--diff-filter=ACMR', `${mergeBase}...HEAD`])
      : null;
    for (const f of diffLines ?? []) changed.add(f);
  }
  return [...changed].filter((f) => CODE_PATH_RE.test(f)).sort();
}

function loadExceptionMap() {
  const ledgerPath = path.join(rootDir, 'governance', 'exceptions.json');
  if (!fs.existsSync(ledgerPath)) return new Map();
  const parsed = JSON.parse(fs.readFileSync(ledgerPath, 'utf8'));
  const map = new Map();
  for (const ex of parsed.exceptions ?? []) {
    if (ex.rule === 'C6.file-max-300-lines' && ex.status !== 'resolved') {
      map.set(ex.scope, ex);
    }
  }
  return map;
}

function canStartRegex(prevTokenChar) {
  return !prevTokenChar || /[=([{,;:!&|?~+\-*^%<>]/.test(prevTokenChar);
}

function skipRegexLiteral(line, startIdx) {
  let inClass = false;
  for (let i = startIdx + 1; i < line.length; i++) {
    const ch = line[i];
    if (ch === '\\') { i++; continue; }
    if (ch === '[') { inClass = true; continue; }
    if (ch === ']') { inClass = false; continue; }
    if (ch === '/' && !inClass) return i;
  }
  return startIdx;
}

function stripStringsAndComments(line, state) {
  let out = '';
  let lastSig = '';
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    const next = line[i + 1];
    if (state.inBlockComment) {
      if (ch === '*' && next === '/') { state.inBlockComment = false; i++; }
      continue;
    }
    if (state.quote) {
      if (ch === '\\') { i++; continue; }
      if (ch === state.quote) state.quote = null;
      continue;
    }
    if (ch === '/' && next === '/') break;
    if (ch === '/' && next === '*') { state.inBlockComment = true; i++; continue; }
    if (ch === '/' && canStartRegex(lastSig)) { i = skipRegexLiteral(line, i); lastSig = '/'; continue; }
    if (ch === "'" || ch === '"' || ch === '`') { state.quote = ch; continue; }
    if (!/\s/.test(ch)) lastSig = ch;
    out += ch;
  }
  if (state.quote === "'" || state.quote === '"') state.quote = null;
  return out;
}

function onOpenBrace(ctx, lineNo, errors) {
  ctx.braceDepth++;
  if (ctx.pendingFnLine !== null) {
    ctx.fnStack.push({ startLine: ctx.pendingFnLine, depth: ctx.braceDepth });
    ctx.pendingFnLine = null;
    return;
  }
  if (!ctx.pendingControl) return;
  ctx.controlDepths.push(ctx.braceDepth);
  ctx.pendingControl = false;
  if (ctx.controlDepths.length > MAX_NESTING) {
    errors.push(`${ctx.relPath}:${lineNo} block nesting ${ctx.controlDepths.length} > ${MAX_NESTING} (C6)`);
  }
}

function onCloseBrace(ctx, lineNo, errors) {
  const topFn = ctx.fnStack.at(-1);
  if (topFn && topFn.depth === ctx.braceDepth) {
    ctx.fnStack.pop();
    const span = lineNo - topFn.startLine + 1;
    if (span > MAX_FN_LINES) {
      errors.push(`${ctx.relPath}:${topFn.startLine} function length ${span} > ${MAX_FN_LINES} lines (C6)`);
    }
  }
  if (ctx.controlDepths.at(-1) === ctx.braceDepth) ctx.controlDepths.pop();
  ctx.braceDepth = Math.max(0, ctx.braceDepth - 1);
}

function scanCleanLineBraces(clean, lineNo, ctx, errors) {
  for (const ch of clean) {
    if (ch === '{') onOpenBrace(ctx, lineNo, errors);
    if (ch === '}') onCloseBrace(ctx, lineNo, errors);
  }
}

function auditFunctionsAndNesting(relPath, lines, errors) {
  const lexState = { inBlockComment: false, quote: null };
  const ctx = {
    relPath,
    fnStack: [],
    controlDepths: [],
    braceDepth: 0,
    pendingFnLine: null,
    pendingControl: false,
  };

  for (let idx = 0; idx < lines.length; idx++) {
    const clean = stripStringsAndComments(lines[idx], lexState);
    if (/\b(?:function\b|=>)/.test(clean)) ctx.pendingFnLine = idx + 1;
    if (/\b(?:if|for|while|switch|try)\s*\(/.test(clean) || /\btry\s*\{/.test(clean)) {
      ctx.pendingControl = true;
    }
    scanCleanLineBraces(clean, idx + 1, ctx, errors);
  }
}

function auditSingleFile(relPath, exceptions, today, errors, warnings) {
  const fullPath = path.join(rootDir, relPath);
  if (!fs.existsSync(fullPath)) return;
  const raw = fs.readFileSync(fullPath, 'utf8');
  const lines = raw.endsWith('\n') ? raw.slice(0, -1).split(/\r?\n/) : raw.split(/\r?\n/);
  const ex = exceptions.get(relPath);

  lines.forEach((line, idx) => {
    if (COMMENT_DEBT_RE.test(line)) {
      errors.push(`${relPath}:${idx + 1} untagged debt marker; add (#issue) or (EX-id) per C9`);
    }
  });

  if (ex) {
    const expiry = ex.status === 'extended' ? ex.extendedExpiresAt : ex.expiresAt;
    if (!expiry || expiry < today) {
      errors.push(`${relPath} M5 exception ${ex.id} expired on ${expiry} (M5)`);
      return;
    }
    if (ex.baselineLines && lines.length > ex.baselineLines) {
      errors.push(`${relPath} grew to ${lines.length} lines (> M5 baseline ${ex.baselineLines})`);
      return;
    }
    warnings.push(`${relPath} (${lines.length} lines) covered by M5 ${ex.id} until ${expiry}`);
    return;
  }

  if (lines.length > MAX_FILE_LINES) {
    errors.push(`${relPath} has ${lines.length} lines (> ${MAX_FILE_LINES} C6 limit; split or register M5)`);
  }
  if (/\.(?:ts|mjs)$/.test(relPath)) {
    auditFunctionsAndNesting(relPath, lines, errors);
  }
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const files = collectTargetFiles(opts);
  const exceptions = loadExceptionMap();
  const today = new Date().toISOString().slice(0, 10);
  const errors = [];
  const warnings = [];

  for (const rel of files) {
    auditSingleFile(rel, exceptions, today, errors, warnings);
  }
  for (const w of warnings) console.log(`  [M5-GRANDFATHERED] ${w}`);
  if (errors.length > 0) {
    console.error(`READABILITY_ERRORS=${errors.length}`);
    for (const err of errors) console.error(`  - ${err}`);
    process.exit(1);
  }
  console.log(`READABILITY_OK (checked ${files.length} target file(s), warnings=${warnings.length})`);
}

main();
