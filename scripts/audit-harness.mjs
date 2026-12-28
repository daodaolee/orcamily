import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ALLOWED_CAPABILITIES = ['storage:own', 'workspace:read', 'agent:read', 'automation:read'];
const MAX_SINGLE_FILE_BYTES = 1024 * 1024;
const MAX_TOTAL_DIST_BYTES = 50 * 1024 * 1024;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const SEMVER_RE = /^\d+\.\d+\.\d+$/;
const PITON_ACTION_USES_RE = /^\s*(?:-\s*)?uses:\s*daodaolee\/piton@([^\n]*)$/gm;
const PITON_PINNED_SPEC_RE = /^([0-9a-f]{40})\s+#\s*v(\d+\.\d+\.\d+)\s*$/;
const HISTORICAL_LOG_RE = /^(?:CHANGELOG\.md|governance\/EVOLUTION\.md|piton\/tasks\/)/;
const DUE_SOON_DAYS = 14;

function readJson(relPath, errors) {
  const full = path.join(rootDir, relPath);
  if (!fs.existsSync(full)) {
    errors.push(`Missing required governance JSON: ${relPath}`);
    return null;
  }
  return JSON.parse(fs.readFileSync(full, 'utf8'));
}

function countFileLines(fullPath) {
  const raw = fs.readFileSync(fullPath, 'utf8');
  return (raw.endsWith('\n') ? raw.slice(0, -1) : raw).split(/\r?\n/).length;
}

function checkSkillCadence(entry, todayMs, errors, warnings) {
  if (typeof entry.reviewEveryDays !== 'number' || entry.reviewEveryDays <= 0) {
    errors.push(`skills-manifest ${entry.id} reviewEveryDays must be a positive number`);
    return;
  }
  if (!ISO_DATE_RE.test(entry.lastReviewed ?? '')) {
    errors.push(`skills-manifest ${entry.id} lastReviewed must be YYYY-MM-DD`);
    return;
  }
  if (/^(?:\.agents|scripts|governance|piton|openspec)\//.test(entry.source)) {
    if (!fs.existsSync(path.join(rootDir, entry.source))) {
      errors.push(`skills-manifest ${entry.id} source path missing: ${entry.source}`);
    }
  }
  const ageDays = (todayMs - Date.parse(`${entry.lastReviewed}T00:00:00Z`)) / 86_400_000;
  const remaining = entry.reviewEveryDays - ageDays;
  if (remaining < 0) {
    errors.push(`skills-manifest ${entry.id} review OVERDUE by ${Math.ceil(-remaining)} day(s)`);
  } else if (remaining <= DUE_SOON_DAYS) {
    warnings.push(`skills-manifest ${entry.id} review due in ${Math.ceil(remaining)} day(s)`);
  }
}

function auditSkillsManifest(todayMs, errors, warnings) {
  const data = readJson('governance/skills-manifest.json', errors);
  if (!data || !Array.isArray(data.entries) || data.entries.length === 0) {
    errors.push('governance/skills-manifest.json must contain a non-empty entries array');
    return;
  }
  const seenIds = new Set();
  const requiredFields = [
    'id', 'kind', 'source', 'purpose', 'lastReviewed', 'status', 'notes', 'refreshCriteria',
  ];

  for (const entry of data.entries) {
    for (const key of requiredFields) {
      if (typeof entry[key] !== 'string' || !entry[key].trim()) {
        errors.push(`skills-manifest entry ${entry.id ?? '<unnamed>'} missing string field '${key}'`);
      }
    }
    if (seenIds.has(entry.id)) errors.push(`Duplicate skills-manifest id: ${entry.id}`);
    seenIds.add(entry.id);
    if (!Array.isArray(entry.appliesTo) || entry.appliesTo.length === 0) {
      errors.push(`skills-manifest ${entry.id} must declare non-empty appliesTo array`);
    }
    checkSkillCadence(entry, todayMs, errors, warnings);
  }
}

function checkSingleException(ex, today, errors, warnings) {
  const required = ['id', 'rule', 'scope', 'reason', 'createdAt', 'expiresAt', 'approvedBy', 'status'];
  for (const key of required) {
    if (typeof ex[key] !== 'string' || !ex[key].trim()) {
      errors.push(`exceptions.json ${ex.id ?? '<unnamed>'} missing '${key}'`);
    }
  }
  const targetFull = path.join(rootDir, ex.scope ?? '');
  if (ex.scope && !fs.existsSync(targetFull)) {
    errors.push(`exceptions.json ${ex.id} references non-existent file: ${ex.scope}`);
  }
  if (ex.status === 'active' && ex.expiresAt < today) {
    errors.push(`M5 exception ${ex.id} (${ex.scope}) EXPIRED on ${ex.expiresAt}`);
  }
  if (ex.status === 'extended') {
    if (!ex.extendedExpiresAt || ex.extendedExpiresAt <= ex.expiresAt || !ex.extendedBy) {
      errors.push(`Extended M5 exception ${ex.id} requires extendedExpiresAt > expiresAt and extendedBy`);
    }
    if (ex.extendedExpiresAt < today) {
      errors.push(`Extended M5 exception ${ex.id} EXPIRED on ${ex.extendedExpiresAt}`);
    }
  }
  if (ex.rule === 'C6.file-max-300-lines' && fs.existsSync(targetFull) && ex.status === 'active') {
    const count = countFileLines(targetFull);
    if (typeof ex.baselineLines === 'number' && count > ex.baselineLines) {
      errors.push(`${ex.scope} (${count} lines) exceeds M5 ${ex.id} baselineLines (${ex.baselineLines})`);
    }
    if (count <= 300) warnings.push(`${ex.scope} is now <=300 lines (${count}); retire ${ex.id}`);
  }
}

function auditExceptionsLedger(today, errors, warnings) {
  const data = readJson('governance/exceptions.json', errors);
  if (!data || !Array.isArray(data.exceptions)) {
    errors.push('governance/exceptions.json must contain an exceptions array');
    return;
  }
  for (const ex of data.exceptions) checkSingleException(ex, today, errors, warnings);
}

function auditPitonWorkflowPin(kitVersion, errors) {
  const ciFull = path.join(rootDir, '.github', 'workflows', 'ci.yml');
  if (!fs.existsSync(ciFull)) {
    errors.push('Missing .github/workflows/ci.yml');
    return;
  }
  const matches = [...fs.readFileSync(ciFull, 'utf8').matchAll(PITON_ACTION_USES_RE)];
  if (matches.length === 0) {
    errors.push('.github/workflows/ci.yml must invoke uses: daodaolee/piton@<40-hex-sha> # v<kit_version>');
    return;
  }
  for (const m of matches) {
    const pin = PITON_PINNED_SPEC_RE.exec(m[1].trim());
    if (!pin) {
      errors.push(`ci.yml daodaolee/piton must pin 40-hex SHA + '# vX.Y.Z': ${m[0].trim()}`);
    } else if (SEMVER_RE.test(kitVersion) && pin[2] !== kitVersion) {
      errors.push(`ci.yml piton version comment (v${pin[2]}) !== manifest kit_version (${kitVersion})`);
    }
  }
}

function auditPitonExternalPin(errors) {
  if (fs.existsSync(path.join(rootDir, 'piton', 'scripts'))) {
    errors.push('piton/scripts/ must not exist in external engine mode (re-vendoring drift)');
  }
  const manifest = readJson('piton/.piton-manifest.json', errors);
  if (!manifest) return;
  if (manifest.engine_mode !== 'external') {
    errors.push(`piton/.piton-manifest.json engine_mode must be 'external' (got ${String(manifest.engine_mode)})`);
  }
  const kitVersion = String(manifest.kit_version ?? '');
  if (!SEMVER_RE.test(kitVersion)) {
    errors.push(`piton/.piton-manifest.json kit_version must be semver X.Y.Z (got ${kitVersion})`);
  }
  const globs = manifest.diff_gate?.code_globs;
  if (!Array.isArray(globs) || globs.length === 0 || !globs.every((g) => typeof g === 'string' && g.trim())) {
    errors.push('piton/.piton-manifest.json diff_gate.code_globs must be a non-empty string array');
  }
  if ('managed_files' in manifest) {
    errors.push('piton/.piton-manifest.json must not declare managed_files in external engine mode');
  }
  auditPitonWorkflowPin(kitVersion, errors);
}

function auditZeroBytecode(relDir, errors) {
  const fullDir = path.join(rootDir, relDir);
  for (const ent of fs.readdirSync(fullDir, { withFileTypes: true })) {
    if (ent.name === '.git' || ent.name === 'node_modules') continue;
    const rel = relDir ? path.posix.join(relDir, ent.name) : ent.name;
    if (ent.isDirectory()) {
      if (ent.name === '__pycache__') errors.push(`Forbidden Python bytecode dir: ${rel}`);
      else auditZeroBytecode(rel, errors);
    } else if (/\.py[cod]$/.test(ent.name)) {
      errors.push(`Forbidden Python bytecode file: ${rel}`);
    }
  }
}

function walkMarkdownFiles(relDir, acc) {
  const fullDir = path.join(rootDir, relDir);
  if (!fs.existsSync(fullDir)) return;
  for (const ent of fs.readdirSync(fullDir, { withFileTypes: true })) {
    const rel = path.posix.join(relDir, ent.name);
    if (ent.isDirectory()) walkMarkdownFiles(rel, acc);
    else if (ent.isFile() && ent.name.endsWith('.md')) acc.push(rel);
  }
}

function auditDocPathDrift(errors) {
  const mdFiles = [
    'AGENTS.md', 'README.md', 'README.zh-CN.md', 'DESIGN.md', 'GUIDE.md', 'GUIDE.zh-CN.md',
    'CONTRIBUTING.md', 'SECURITY.md', 'ASSETS-LICENSE.md', 'CHANGELOG.md', 'CODE_OF_CONDUCT.md',
  ];
  for (const dir of ['piton', 'openspec', 'governance', 'docs', '.agents/rules']) {
    walkMarkdownFiles(dir, mdFiles);
  }
  const linkRe = /\[[^\]]+\]\(([^)]+)\)/g;
  const codePathRe =
    /`((?:src|scripts|tests|piton|openspec|governance|docs|config|\.github|\.agents)\/[A-Za-z0-9._/-]+|orca-plugin\.json|package\.json|tsconfig\.json|DESIGN\.md|README\.md|GUIDE\.md|SECURITY\.md|ASSETS-LICENSE\.md|CONTRIBUTING\.md|CHANGELOG\.md|CODE_OF_CONDUCT\.md)`/g;

  for (const mdRel of mdFiles) {
    const fullMd = path.join(rootDir, mdRel);
    if (!fs.existsSync(fullMd)) {
      errors.push(`Missing governance doc: ${mdRel}`);
      continue;
    }
    const text = fs.readFileSync(fullMd, 'utf8');
    const mdDir = path.dirname(fullMd);
    for (const m of text.matchAll(linkRe)) {
      const target = m[1].split('#')[0].trim();
      if (!target || /^(?:https?:|mailto:|conversation:|file:)/.test(target) || /[*<>]/.test(target)) continue;
      if (!fs.existsSync(path.resolve(mdDir, target))) errors.push(`Broken Markdown link in ${mdRel}: ${m[1]}`);
    }
    if (HISTORICAL_LOG_RE.test(mdRel)) continue;
    for (const m of text.matchAll(codePathRe)) {
      const candidate = m[1].replace(/\/$/, '');
      if (!/[*<>{}]/.test(candidate) && !fs.existsSync(path.join(rootDir, candidate))) {
        errors.push(`Drifted repo path reference in ${mdRel}: \`${m[1]}\``);
      }
    }
  }
}

function auditVersionParity(errors) {
  const pkg = readJson('package.json', errors);
  const lock = readJson('package-lock.json', errors);
  const manifest = readJson('orca-plugin.json', errors);
  const changelogFull = path.join(rootDir, 'CHANGELOG.md');
  if (!pkg || !manifest || !fs.existsSync(changelogFull)) return;

  const changelog = fs.readFileSync(changelogFull, 'utf8');
  const topRelease = /^## \[(\d+\.\d+\.\d+)\]/m.exec(changelog)?.[1] ?? null;
  if (!topRelease) {
    errors.push('CHANGELOG.md must declare at least one ## [X.Y.Z] release heading');
    return;
  }
  if (pkg.version !== topRelease) errors.push(`Version drift: package.json (${pkg.version}) !== CHANGELOG.md (${topRelease})`);
  if (manifest.version !== pkg.version) errors.push(`Version drift: orca-plugin.json (${manifest.version}) !== package.json (${pkg.version})`);
  if (lock && (lock.version !== pkg.version || lock.packages?.['']?.version !== pkg.version)) {
    errors.push(`Version drift: package-lock.json (${lock.version}) !== package.json (${pkg.version})`);
  }
}

function auditCapabilitiesAndDist(errors) {
  const manifest = readJson('orca-plugin.json', errors);
  if (manifest) {
    const kinds = (manifest.capabilities ?? []).map((c) => c.kind).sort();
    const expected = [...ALLOWED_CAPABILITIES].sort();
    if (JSON.stringify(kinds) !== JSON.stringify(expected)) {
      errors.push(`orca-plugin.json capabilities drift: got [${kinds.join(', ')}], expected [${expected.join(', ')}]`);
    }
    for (const docRel of ['SECURITY.md', 'README.md']) {
      const docText = fs.readFileSync(path.join(rootDir, docRel), 'utf8');
      for (const cap of ALLOWED_CAPABILITIES) {
        if (!docText.includes(cap)) errors.push(`${docRel} must document capability '${cap}'`);
      }
    }
  }
  const distDir = path.join(rootDir, 'dist');
  if (!fs.existsSync(distDir)) return;
  const stack = [distDir];
  let totalBytes = 0;
  while (stack.length > 0) {
    const cur = stack.pop();
    for (const ent of fs.readdirSync(cur, { withFileTypes: true })) {
      const full = path.join(cur, ent.name);
      if (ent.isDirectory()) stack.push(full);
      else if (ent.isFile()) {
        const size = fs.statSync(full).size;
        totalBytes += size;
        if (size >= MAX_SINGLE_FILE_BYTES) errors.push(`${path.relative(rootDir, full)} (${size} B) exceeds 1 MiB limit`);
      }
    }
  }
  if (totalBytes >= MAX_TOTAL_DIST_BYTES) errors.push(`dist/ total (${totalBytes} B) exceeds 50 MiB package budget`);
}

function main() {
  const now = new Date();
  const today = now.toISOString().slice(0, 10);
  const errors = [];
  const warnings = [];

  auditSkillsManifest(now.getTime(), errors, warnings);
  auditExceptionsLedger(today, errors, warnings);
  auditPitonExternalPin(errors);
  auditZeroBytecode('', errors);
  auditVersionParity(errors);
  auditDocPathDrift(errors);
  auditCapabilitiesAndDist(errors);

  for (const w of warnings) console.log(`  [HARNESS-WARN] ${w}`);
  if (errors.length > 0) {
    console.error(`HARNESS_AUDIT_ERRORS=${errors.length}`);
    for (const err of errors) console.error(`  - ${err}`);
    process.exit(1);
  }
  console.log(`HARNESS_AUDIT_OK (skills, M5 ledger, external piton pin, zero bytecode, version parity, doc paths & capabilities verified)`);
}

main();
