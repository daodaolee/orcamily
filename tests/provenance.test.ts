import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import demoExampleConfig from '../config/orcamily.example.json' with { type: 'json' };
import {
  computeFocusFraming,
  computeOverviewDistance,
  computeResponsiveFov,
} from '../src/panel/scene/palette.ts';
import {
  isTransfer,
  type BotConfig,
  type IslandSnapshot,
  type RetiredPredecessorConfig,
} from '../src/protocol.ts';
import {
  buildOrReuseDiskDigest,
  clearCliLiveCache,
  clearGitProbeCache,
  collectIslandSnapshot,
  deriveResidentState,
  formatScheduleLabel,
  matchWorkspaceToBotId,
  validateOrcamilyConfig,
} from '../src/worker/collector.ts';
import {
  buildLineageAndBridges,
  extractSoulTagline,
  isPermissionReleaseOnlyHandoff,
  parseArchiveMarkdown,
  parseMemoryMarkdown,
  parseMilestonesMarkdown,
  readBoundedSafeFile,
  redactSecrets,
  resolveAllowedReadRoots,
  sanitizeSnapshot,
  toStrictJson,
  verifyEvidenceExcerpts,
  type RawLineageHandoff,
} from '../src/worker/provenance.ts';

const SYNTHETIC_BOTS: BotConfig[] = [
  {
    id: 'bot',
    orcaBotId: 'uuid-hub',
    name: 'Atlas',
    courtyardName: 'Beacon Plaza',
    district: 'central',
    districtLabel: 'Central Plaza',
    position: [0.0, 1.62, 0.4],
    facingAngle: 0.25,
    tags: ['General & Hub · 综合协同'],
    archetype: 'general',
    avatar: '',
    prop: 'glasses',
    propLabel: 'Round Glasses',
    building: 'beacon-plaza',
    botDir: '/tmp/synthetic-home/.orca/bots/bot',
    boundRepos: [],
    aliases: ['Atlas', 'Hub'],
  },
  {
    id: 'bot-media',
    orcaBotId: 'uuid-media',
    name: 'Reel',
    courtyardName: 'Harbor Soundstage',
    district: 'harbor',
    districtLabel: 'Creator Harbor',
    position: [8.5, 0.62, 1.2],
    facingAngle: 0.92,
    tags: ['Media · 音画工坊'],
    archetype: 'media',
    avatar: '',
    prop: 'orange-headphones',
    propLabel: 'Studio Headphones',
    building: 'soundstage',
    botDir: '/tmp/synthetic-home/.orca/bots/bot-media',
    boundRepos: ['/tmp/synthetic-home/project/media-kit'],
    aliases: ['Reel', 'media-kit'],
  },
  {
    id: 'bot-eng',
    orcaBotId: 'uuid-eng',
    name: 'Forge',
    courtyardName: 'Observatory Spire',
    district: 'ridge',
    districtLabel: 'North Ridge',
    position: [-2.9, 2.82, -6.7],
    facingAngle: -0.18,
    tags: ['Engineering · 工程研发'],
    archetype: 'engineering',
    avatar: '',
    prop: 'yellow-hardhat',
    propLabel: 'Safety Hardhat',
    building: 'observatory-spire',
    botDir: '/tmp/synthetic-home/.orca/bots/bot-eng',
    boundRepos: [
      '/tmp/synthetic-home/orca/workspaces/alpha/feat-mvp',
      '/tmp/synthetic-home/project/alpha',
    ],
    aliases: ['Forge', 'alpha'],
  },
  {
    id: 'bot-ops',
    orcaBotId: 'uuid-ops',
    name: 'Beacon',
    courtyardName: 'Twin Lighthouse',
    district: 'bay',
    districtLabel: 'Supply Bay',
    position: [-8.3, 0.9, -1.7],
    facingAngle: 0.78,
    tags: ['Ops & Infra · 运维基建'],
    archetype: 'ops',
    avatar: '',
    prop: 'blue-beanie',
    propLabel: 'Watch Beanie',
    building: 'twin-lighthouse',
    botDir: '/tmp/synthetic-home/.orca/bots/bot-ops',
    boundRepos: ['/tmp/synthetic-home/project/ops-gateway'],
    aliases: ['Beacon', 'ops-gateway'],
  },
  {
    id: 'bot-12',
    orcaBotId: 'uuid-writer',
    name: 'Quill',
    courtyardName: 'Letter Pavilion',
    district: 'harbor',
    districtLabel: 'Creator Harbor',
    position: [5.2, 0.72, 4.7],
    facingAngle: 0.55,
    tags: ['Content · 内容创作'],
    archetype: 'content',
    avatar: '',
    prop: 'black-pen',
    propLabel: 'Ink Pen',
    building: 'letter-pavilion',
    botDir: '/tmp/synthetic-home/.orca/bots/bot-12',
    boundRepos: [],
    aliases: ['Quill', 'editorial'],
  },
];

const SYNTHETIC_RETIRED: RetiredPredecessorConfig[] = [
  {
    id: 'ai',
    label: 'ai (Legacy Digest)',
    anchorBotId: 'bot-ops',
    aliases: ['Legacy Digest'],
  },
  {
    id: 'legacy-editor',
    label: 'legacy-editor (Former Media Bot)',
    anchorBotId: 'bot-media',
    aliases: ['legacy-editor', 'Former Media Bot'],
  },
];

test('config/orcamily.example.json validates cleanly, covers all 5 archetypes, and keeps collision-free layout', () => {
  const validation = validateOrcamilyConfig(demoExampleConfig);
  assert.equal(validation.ok, true, `Example config invalid: ${validation.errors.join(', ')}`);

  const demoBots = demoExampleConfig.bots;
  assert.equal(demoBots.length, 5);

  const archetypes = new Set(demoBots.map((b) => b.archetype));
  assert.deepEqual(
    archetypes,
    new Set(['engineering', 'content', 'media', 'ops', 'general'])
  );

  for (let i = 0; i < demoBots.length; i++) {
    for (let j = i + 1; j < demoBots.length; j++) {
      const dist = Math.hypot(
        demoBots[i]!.position[0] - demoBots[j]!.position[0],
        demoBots[i]!.position[2] - demoBots[j]!.position[2]
      );
      assert.ok(
        dist >= 3.4,
        `Demo courtyards ${demoBots[i]!.name} and ${demoBots[j]!.name} are too close (${dist.toFixed(2)})`
      );
    }
  }
});

test('parseMilestonesMarkdown avoids path-induced predecessor false positives, keeps unknown scopes unassigned, and supports EN + ZH sections', () => {
  const sampleMd = [
    '# Milestones',
    '### 2026-12-20 · [alpha / Forge] Shipped modular compiler',
    '- **Outcome**: Output stored under `/home/user/ai-sandbox/alpha/dist/index.js`.',
    '- **Decision / Boundary**: Separate scene IR from export pipeline.',
    '',
    '### 2026-12-21 · [media-kit / Reel] Consolidated video pipeline',
    '- **核心成果**：合并原 `legacy-editor` 的转写脚本并入 Reel。',
    '- **关键决策 / 边界**：单一媒体影棚维护上下游脚本。',
    '',
    '### 2026-12-22 · [mystery-sandbox / Unmapped] Experimental prototype',
    '- **Outcome**: Artifacts written to `/home/user/ai-sandbox/mystery/index.ts`.',
    '- **Decision / Boundary**: None.',
  ].join('\n');

  const nodes = parseMilestonesMarkdown(
    sampleMd,
    '/home/user/ai-sandbox/MILESTONES.md',
    SYNTHETIC_BOTS,
    SYNTHETIC_RETIRED
  );
  assert.equal(nodes.length, 3);

  // 1. `/home/user/ai-sandbox` path must NEVER trigger retired predecessor `ai`
  assert.equal(nodes[0]!.supersedes, undefined);
  assert.deepEqual(nodes[0]!.botIds, ['bot-eng']);

  // 2. Explicit predecessor migration attaches `legacy-editor` to `bot-media`
  assert.equal(nodes[1]!.historicalPredecessor?.id, 'legacy-editor');
  assert.equal(nodes[1]!.historicalPredecessor?.anchorBotId, 'bot-media');

  // 3. Unknown scope remains unassigned with honest unknown causality (no boilerplate)
  assert.deepEqual(nodes[2]!.botIds, []);
  assert.equal(nodes[2]!.supersedes, undefined);
  assert.equal(nodes[2]!.before, '');
  assert.equal(nodes[2]!.beforeMeta?.source, 'unknown');
  assert.equal(nodes[2]!.why, '');
  assert.equal(nodes[2]!.whyMeta?.source, 'unknown');
});

test('bots/bot-12 never prefix-matches bot, negated mentions build zero bridges, and 原型已经定版 never fabricates 旧约/前态', () => {
  const memMd = [
    '# Memory',
    '- 2026-12-01 原型已经定版：完成首版交互与原则拍板。',
    '- 2026-12-25 暂不与 Beacon 联动；do not contact Forge, 仅同步 `bots/bot-12/MEMORY.md` 索引。',
    '- 2026-12-26 跨 Bot 协作放行：主人明确放行「如需素材，直接去问 Beacon（`bot:Beacon`）」，已解除原暂不联动限制；同时保留完整 Markdown 细节供溯源核对（超过九十字符后半段关键原文：`skills/precision-ingest` 与完整索引路径不可截断）。',
  ].join('\n');

  const { decisionNodes, mentions } = parseMemoryMarkdown(
    memMd,
    '/tmp/synthetic-home/.orca/bots/bot-media/MEMORY.md',
    'bot-media',
    SYNTHETIC_BOTS
  );

  // 1. `原型已经定版` must NOT trigger single-char `原` old-state extraction
  const protoNode = decisionNodes.find((n) => n.date === '2026-12-01');
  assert.ok(protoNode, 'Expected 2026-12-01 decision node');
  assert.equal(protoNode.before, '');
  assert.equal(protoNode.beforeMeta?.source, 'unknown');

  // 2. `bots/bot-12/MEMORY.md` matches `bot-12` and NEVER prefix-matches `bot`
  assert.ok(!mentions.some((m) => m.targetBotId === 'bot'), 'bots/bot-12 must never match bot');
  assert.ok(
    mentions.some((m) => m.targetBotId === 'bot-12' && m.lineNo === 3),
    'Expected exact segment match for bot-12'
  );

  // 3. Negated mentions on line 3 must NEVER produce mention edges
  assert.ok(
    !mentions.some((m) => m.targetBotId === 'bot-ops' && m.lineNo === 3),
    'Negated Chinese mention must not produce a bridge'
  );
  assert.ok(
    !mentions.some((m) => m.targetBotId === 'bot-eng' && m.lineNo === 3),
    'Negated English mention must not produce a bridge'
  );

  // 4. Positive release on line 4 produces a collab bridge with full >110 char rawRef
  const releasedMention = mentions.find((m) => m.targetBotId === 'bot-ops' && m.lineNo === 4);
  assert.ok(releasedMention, 'Expected positive collab mention on line 4');
  assert.ok(releasedMention.rawLine.length > 110, 'rawLine must not be pre-truncated');
  assert.match(releasedMention.rawLine, /`skills\/precision-ingest`/);

  const botsById = new Map(SYNTHETIC_BOTS.map((b) => [b.id, b]));
  const { bridges } = buildLineageAndBridges(
    [],
    [
      {
        fromBotId: 'bot-media',
        toBotId: releasedMention.targetBotId,
        date: releasedMention.date,
        filePath: '/tmp/synthetic-home/.orca/bots/bot-media/MEMORY.md',
        lineNo: releasedMention.lineNo,
        snippet: releasedMention.snippet,
        rawLine: releasedMention.rawLine,
        relation: releasedMention.relation,
      },
    ],
    botsById
  );
  assert.equal(bridges.length, 1);
  assert.match(bridges[0]!.rawRef, /`skills\/precision-ingest`/);
  assert.equal(bridges[0]!.before, '');
  assert.equal(bridges[0]!.why, '');
});

test('parseArchiveMarkdown skips intermediate transitional rules, flags same-day ambiguity, and avoids fabricated replacements', () => {
  const memMd = [
    '# Memory',
    '- 2026-02-01 路由规则：正式定版走节点 C（生产主路由）。',
    '- 2026-01-03 路由规则：临时过渡走节点 B（灰度测试）。',
    '- 2026-03-10 并发阈值：上限调为 8 路。',
    '- 2026-03-10 并发阈值：上限调为 16 路。',
  ].join('\n');

  const { facts } = parseMemoryMarkdown(
    memMd,
    '/tmp/synthetic-home/.orca/bots/bot-ops/MEMORY.md',
    'bot-ops',
    SYNTHETIC_BOTS
  );

  const archiveMd = [
    '# Archive',
    '- 2026-01-01 ~~路由规则：早期走旧节点 A。~~ · replaced 2026-02-01',
    '- 2026-03-01 ~~并发阈值：固定单路串行。~~ · replaced 2026-03-10',
    '- 2026-01-05 ~~废弃实验开关：已彻底移除无替代项。~~ · replaced 2026-01-20',
  ].join('\n');

  const arcNodes = parseArchiveMarkdown(
    archiveMd,
    '/tmp/synthetic-home/.orca/bots/bot-ops/memory/archive.md',
    'bot-ops',
    facts
  );

  assert.equal(arcNodes.length, 3);
  assert.match(arcNodes[0]!.after, /正式定版走节点 C/);
  assert.doesNotMatch(arcNodes[0]!.after, /节点 B/);
  assert.equal(arcNodes[0]!.afterMeta?.source, 'quoted');

  assert.equal(arcNodes[1]!.afterMeta?.source, 'unknown');
  assert.match(arcNodes[1]!.after, /候选现行规则待复核/);
  assert.match(arcNodes[1]!.after, /8 路/);
  assert.match(arcNodes[1]!.after, /16 路/);

  assert.equal(arcNodes[2]!.after, '');
  assert.equal(arcNodes[2]!.afterMeta?.source, 'unknown');
});

test('redactSecrets & sanitizeSnapshot scrub key=, token=, password=, JSON "password", vendor *_API_KEY=, configWarnings, and milestone titles', () => {
  const dirty = [
    'key=plainKeySecret987654',
    'token=rawTokenSecret123456',
    'password=myPlainPassword98765',
    'secret=rawHmacSecretValue123',
    '{"password": "jsonDoubleQuotedPass123", "token": "jsonTok987654321", "apiKey": "jsonApiKey987654"}',
    'OPENAI_API_KEY=openaiEnvVal987654321',
    'GEMINI_API_KEY="geminiEnvVal987654321"',
    'ANTHROPIC_API_KEY=anthropicEnvVal98765',
    'GOOGLE_API_KEY=googleEnvVal987654321',
    'OpenAI sk-proj-9876543210abcdefghij',
    'GCP AQ.Ab8RN6Lxyz1234567890qtuQ and AIzaSyD1234567890abcdefghijklmno',
    'GitHub ghp_1234567890abcdefghijklmnop',
    'Slack xoxb-123456-789012-abcdefghi',
    'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9',
  ].join(' | ');

  const cleaned = redactSecrets(dirty);
  const forbiddenLeaks = [
    'plainKeySecret987654',
    'rawTokenSecret123456',
    'myPlainPassword98765',
    'rawHmacSecretValue123',
    'jsonDoubleQuotedPass123',
    'jsonTok987654321',
    'jsonApiKey987654',
    'openaiEnvVal987654321',
    'geminiEnvVal987654321',
    'anthropicEnvVal98765',
    'googleEnvVal987654321',
    '9876543210abcdefghij',
    'Ab8RN6Lxyz1234567890qtuQ',
    'AIzaSyD1234567890',
    'ghp_1234567890',
    'xoxb-123456',
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9',
  ];

  for (const leak of forbiddenLeaks) {
    assert.ok(!cleaned.includes(leak), `Expected "${leak}" to be redacted in: ${cleaned}`);
  }

  const milestoneWithTitleSecret = [
    '### 2026-12-25 · [Beacon / bot-ops] Fix key=titleSecretKey998877 and sk-titleToken1234567890ab leak',
    '- **Outcome**: Isolated gateway credentials.',
  ].join('\n');
  const msNodes = parseMilestonesMarkdown(
    milestoneWithTitleSecret,
    '/tmp/synthetic-home/MILESTONES.md',
    SYNTHETIC_BOTS
  );
  assert.doesNotMatch(msNodes[0]!.title, /titleSecretKey998877|titleToken1234567890ab/);
  assert.doesNotMatch(msNodes[0]!.rawRef, /titleSecretKey998877|titleToken1234567890ab/);

  const sampleSnap: IslandSnapshot = {
    generatedAt: 1,
    sourceMode: 'custom',
    probeMode: 'host-api+disk',
    configWarnings: ['Bad config token=cfgWarnSecret112233'],
    activeBotCount: 1,
    workingBotCount: 1,
    attentionBotCount: 0,
    scheduledBotCount: 0,
    totalMilestones: 1,
    tags: [],
    boundaryCards: [],
    timelineDates: [],
    activeWorkspaces: [
      {
        path: '/tmp/synthetic-home/project/demo',
        branch: 'fix/token=branchSecret999111',
        label: 'ws-password=wsSecret888222',
      },
    ],
    bridges: [
      {
        id: 'b1',
        kind: 'verified-handoff',
        date: '2026-12-25',
        fromBotId: 'bot',
        toBotId: 'bot-media',
        title: 'Handoff OPENAI_API_KEY=bridgeSecret777333',
        summary: 'Summary',
        before: '',
        why: '',
        after: 'Finalized key=afterSecret666444',
        evidence: [{ label: 'token=evLabel555666', kind: 'file', copyText: 'token=evCopy555666' }],
        rawRef: '{"password":"rawJsonPassword444555"}',
      },
    ],
    bots: [
      {
        config: SYNTHETIC_BOTS[0]!,
        soulTagline: 'OPENAI_API_KEY=soulSecret111222',
        state: 'working',
        stateLabel: '手头忙活中',
        paused: false,
        chatCount: 1,
        activeItems: [],
        runningWorkers: [
          {
            title: 'worker key=workerSecret333444',
            agent: 'codex',
            workspaceName: 'ws token=wsNameSecret222333',
            state: 'working',
          },
        ],
        automations: [
          {
            id: 'a1',
            name: 'Check password=autoSecret999000',
            scheduleLabel: '每日 10:00',
            enabled: true,
            lastRunAt: null,
            nextRunAt: null,
          },
        ],
        repos: [
          {
            repoName: 'demo',
            repoPath: '/tmp/synthetic-home/project/demo',
            branch: 'feat/key=repoBranchSecret123123',
            dirtyCount: 0,
            commits: [],
          },
        ],
        recentNotes: [],
        provenance: [],
      },
    ],
  };

  const dumped = JSON.stringify(sanitizeSnapshot(sampleSnap));
  for (const s of [
    'cfgWarnSecret112233',
    'branchSecret999111',
    'wsSecret888222',
    'bridgeSecret777333',
    'afterSecret666444',
    'evLabel555666',
    'evCopy555666',
    'rawJsonPassword444555',
    'soulSecret111222',
    'workerSecret333444',
    'wsNameSecret222333',
    'autoSecret999000',
    'repoBranchSecret123123',
  ]) {
    assert.ok(!dumped.includes(s), `sanitizeSnapshot leaked ${s}`);
  }
});

test('verifyEvidenceExcerpts verifies matched, moved, and missing disk citations dynamically inside allowed roots', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'orcamily-excerpt-'));
  try {
    const fileA = path.join(tmpDir, 'notes.md');
    const fileB = path.join(tmpDir, 'shifted.md');
    await fs.writeFile(
      fileA,
      [
        '# Notes',
        '- 2026-12-20 Handed off media pipeline to Reel (Item #42)',
      ].join('\n'),
      'utf8'
    );
    await fs.writeFile(
      fileB,
      [
        '# Shifted Notes',
        '- 2026-12-19 Earlier entry',
        '- 2026-12-22 Moved anchor line for shift verification',
      ].join('\n'),
      'utf8'
    );

    const roots = await resolveAllowedReadRoots([], [tmpDir], tmpDir);
    const handoff: RawLineageHandoff = {
      id: 'lineage-synthetic-1',
      kind: 'merge',
      bridgeType: 'verified-handoff',
      date: '2026-12-20',
      fromBotId: 'legacy-editor',
      toBotId: 'bot-media',
      fromHistoricalLabel: 'legacy-editor (Former Media Bot)',
      historicalPredecessor: {
        id: 'legacy-editor',
        label: 'legacy-editor (Former Media Bot)',
        anchorBotId: 'bot-media',
      },
      title: 'Merge media scripts',
      summary: 'Consolidated media tooling into Reel',
      before: 'Scripts split across two bots.',
      why: 'Single entry point simplifies maintenance.',
      after: 'All media pipelines live under Reel.',
      evidence: [
        {
          label: 'notes.md:2',
          kind: 'file',
          copyText: `${fileA}:2`,
          anchorText: 'Handed off media pipeline to Reel',
        },
        {
          label: 'shifted.md:1',
          kind: 'file',
          copyText: `${fileB}:1`,
          anchorText: 'Moved anchor line for shift verification',
        },
        {
          label: 'missing.md:5',
          kind: 'file',
          copyText: `${path.join(tmpDir, 'missing.md')}:5`,
        },
      ],
      rawRef: '- 2026-12-20 Handed off media pipeline to Reel (Item #42)',
    };

    const excerpts = await verifyEvidenceExcerpts(handoff.evidence, handoff.rawRef, roots);
    assert.equal(excerpts.length, 3);
    assert.equal(excerpts[0]!.verification, 'matched');
    assert.equal(excerpts[1]!.verification, 'moved');
    assert.equal(excerpts[1]!.startLine, 3);
    assert.equal(excerpts[1]!.citedLine, 1);
    assert.equal(excerpts[2]!.verification, 'missing');

    // The quote is one line later. Never include the unrelated title above
    // it, or certify a second file merely because its line number exists.
    const files = [fileA, fileB].map(copyText => ({
      label: 'first', kind: 'file' as const, copyText: copyText + ':1',
    }));
    const shifted = await verifyEvidenceExcerpts(files, handoff.rawRef, roots);
    assert.deepEqual(shifted.map(e => [e.verification, e.citedLine, e.startLine]),
      [['moved', 1, 2], ['lineOnly', 1, 1]]);
    assert.equal(shifted[0].excerpt, handoff.rawRef);
    const other = await verifyEvidenceExcerpts(files, 'Missing quote in both sources', roots);
    assert.ok(other.every(e => e.verification === 'lineOnly'));
    await fs.appendFile(fileA, '\n' + handoff.rawRef);
    assert.equal((await verifyEvidenceExcerpts(files, handoff.rawRef, roots))[0].verification, 'lineOnly');
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('readBoundedSafeFile rejects symlink escapes outside allowed roots and truncates >192 KiB cleanly on full lines', async () => {
  const tmpAllowed = await fs.mkdtemp(path.join(os.tmpdir(), 'orcamily-safe-root-'));
  const tmpOutside = await fs.mkdtemp(path.join(os.tmpdir(), 'orcamily-outside-'));
  try {
    const outsideSecretFile = path.join(tmpOutside, 'secret.md');
    await fs.writeFile(outsideSecretFile, 'TOP_SECRET_OUTSIDE_ROOT\n', 'utf8');

    const symlinkInside = path.join(tmpAllowed, 'escape-link.md');
    await fs.symlink(outsideSecretFile, symlinkInside);

    const roots = await resolveAllowedReadRoots([], [tmpAllowed], tmpAllowed);
    const escapedRead = await readBoundedSafeFile(symlinkInside, roots);
    assert.equal(escapedRead, null, 'Symlink pointing outside allowed roots must be rejected');

    const lineUnit = `- 2026-12-26 完整结构化测试行记录编号与校验锚点 END_MARKER\n`;
    const repeatCount = Math.ceil((210 * 1024) / Buffer.byteLength(lineUnit));
    const bigFile = path.join(tmpAllowed, 'oversized.md');
    await fs.writeFile(bigFile, lineUnit.repeat(repeatCount), 'utf8');

    const bounded = await readBoundedSafeFile(bigFile, roots);
    assert.ok(bounded, 'Expected oversized file inside allowed root to be readable');
    assert.equal(bounded.truncated, true);
    assert.ok(
      bounded.content.endsWith('END_MARKER'),
      `Expected clean full-line boundary cut, got tail: ${bounded.content.slice(-40)}`
    );
  } finally {
    await fs.rm(tmpAllowed, { recursive: true, force: true });
    await fs.rm(tmpOutside, { recursive: true, force: true });
  }
});

test('collector workspace boundary, prompt-mention rejection, workspace-only status, failure preservation, forceRefresh CLI penetration, and parserVersion cache invalidation', async () => {
  // 1. `alpha-notes` must NOT match `bot-eng` (`alpha`)
  assert.equal(
    matchWorkspaceToBotId({ path: '/tmp/synthetic-home/project/alpha-notes' }, SYNTHETIC_BOTS),
    null
  );
  assert.equal(
    matchWorkspaceToBotId(
      { path: '/tmp/synthetic-home/orca/workspaces/alpha-notes/main' },
      SYNTHETIC_BOTS
    ),
    null
  );
  assert.equal(
    matchWorkspaceToBotId(
      { path: '/tmp/synthetic-home/orca/workspaces/alpha/feat-v2' },
      SYNTHETIC_BOTS
    ),
    'bot-eng'
  );

  // 2. Prompt-only mention & workspace-only running agent (no Item)
  const liveSnap = await collectIslandSnapshot({
    enableCliProbe: false,
    enableGitProbe: false,
    digestOptions: { botsOverride: SYNTHETIC_BOTS },
    hostInputs: {
      workspaces: [
        {
          id: 'ws-alpha-notes',
          name: 'alpha-notes',
          path: '/tmp/synthetic-home/project/alpha-notes',
          branch: 'main',
          status: { state: 'working', terminalCount: 1, lastActivityAt: 100 },
        },
        {
          id: 'ws-ops',
          name: 'ops-gateway',
          path: '/tmp/synthetic-home/project/ops-gateway',
          branch: 'feat/guard',
          status: { state: 'working', terminalCount: 1, lastActivityAt: 200 },
        },
      ],
      focusedWorkspaceId: 'ws-ops',
      focusedAgents: [
        {
          terminalId: 'term-1',
          title: 'Gateway policy audit',
          agent: 'codex',
          state: 'working',
          task: { title: 'Verify allowlist' },
        },
      ],
      automations: [
        {
          id: 'auto-unassigned',
          name: 'Temp dir cleanup',
          prompt: 'Do not contact Reel or Quill, only clean local temp files',
          workspaceId: null,
          schedule: '0 9 * * *',
          enabled: true,
          nextRunAt: 300,
          lastRunAt: null,
        },
      ],
    },
  });

  const engBot = liveSnap.bots.find((b) => b.config.id === 'bot-eng')!;
  assert.equal(engBot.state, 'idle', 'alpha-notes workspace must not mark bot-eng as working');

  const mediaBot = liveSnap.bots.find((b) => b.config.id === 'bot-media')!;
  const writerBot = liveSnap.bots.find((b) => b.config.id === 'bot-12')!;
  assert.equal(mediaBot.automations.length, 0);
  assert.equal(writerBot.automations.length, 0);

  const opsBot = liveSnap.bots.find((b) => b.config.id === 'bot-ops')!;
  assert.equal(opsBot.state, 'working');
  assert.equal(opsBot.activeItems.length, 0);
  assert.equal(opsBot.runningWorkers.length, 1);
  assert.equal(opsBot.runningWorkers[0]!.agent, 'codex');
  assert.equal(opsBot.activeWorkspaces?.length, 1);
  assert.equal(liveSnap.signalQuality, 'confirmed');

  // 3. Probe failure returns `unavailable` when cold, and `partial` preserving previous valid live state when warm
  const coldFailedSnap = await collectIslandSnapshot({
    enableCliProbe: false,
    enableGitProbe: false,
    digestOptions: { botsOverride: SYNTHETIC_BOTS },
  });
  assert.equal(coldFailedSnap.signalQuality, 'unavailable');
  assert.equal(coldFailedSnap.bots[0]!.stateLabel, '实时信号暂不可用');

  const warmPreservedSnap = await collectIslandSnapshot({
    enableCliProbe: false,
    enableGitProbe: false,
    digestOptions: { botsOverride: SYNTHETIC_BOTS },
    previousSnapshot: liveSnap,
  });
  assert.equal(warmPreservedSnap.signalQuality, 'partial');
  assert.equal(
    warmPreservedSnap.bots.find((b) => b.config.id === 'bot-ops')?.state,
    'working',
    'Warm probe failure must preserve previous working state'
  );

  // 4. `forceRefresh` penetrates CLI cache & >6 items waiting/paused states are respected
  clearCliLiveCache();
  const origOrcaCmd = process.env.ORCA_CLI_COMMAND;
  const tmpBinDir = await fs.mkdtemp(path.join(os.tmpdir(), 'orcamily-fake-cli-'));
  const fakeOrcaScript = path.join(tmpBinDir, 'fake-orca.mjs');
  const counterFile = path.join(tmpBinDir, 'epoch.txt');
  await fs.writeFile(counterFile, '0', 'utf8');
  await fs.writeFile(
    fakeOrcaScript,
    `#!/usr/bin/env node
import fs from 'node:fs';
const args = process.argv.slice(2);
const counterPath = ${JSON.stringify(counterFile)};
if (args[0] === 'bot' && args[1] === 'list') {
  const n = Number(fs.readFileSync(counterPath, 'utf8')) + 1;
  fs.writeFileSync(counterPath, String(n));
  process.stdout.write(JSON.stringify({
    ok: true,
    result: {
      bots: [
        { id: 'uuid-media', paused: true, chats: { count: 2 } }
      ]
    }
  }));
} else if (args[0] === 'automations') {
  process.stdout.write(JSON.stringify({
    ok: true,
    result: {
      automations: [
        { id: 'au-media', name: 'Sync clips', bot: { botId: 'uuid-media' }, rrule: '0 2 * * *', enabled: true }
      ]
    }
  }));
} else if (args[0] === 'bot' && args[1] === 'item') {
  const epoch = Number(fs.readFileSync(counterPath, 'utf8'));
  const botName = args[args.indexOf('--bot') + 1];
  const items = botName === 'uuid-hub' && epoch >= 2
    ? Array.from({ length: 8 }, (_, i) => ({
        number: i + 1,
        title: 'Task ' + (i + 1),
        status: i === 7 ? 'waiting' : 'open',
        updatedAt: 1000,
        links: i === 7 ? [{ state: 'waiting', title: 'Wait owner', agent: 'claude' }] : []
      }))
    : [];
  process.stdout.write(JSON.stringify({ ok: true, result: { items } }));
}
`,
    { mode: 0o755 }
  );

  try {
    process.env.ORCA_CLI_COMMAND = fakeOrcaScript;
    clearCliLiveCache();

    const snap1 = await collectIslandSnapshot({
      enableCliProbe: true,
      enableGitProbe: false,
      digestOptions: { botsOverride: SYNTHETIC_BOTS },
    });
    assert.equal(Number(await fs.readFile(counterFile, 'utf8')), 1);

    const pausedMedia = snap1.bots.find((b) => b.config.id === 'bot-media')!;
    assert.equal(pausedMedia.paused, true);
    assert.equal(pausedMedia.state, 'idle');
    assert.equal(pausedMedia.stateLabel, '已暂停接活');

    await collectIslandSnapshot({
      enableCliProbe: true,
      enableGitProbe: false,
      forceRefresh: false,
      digestOptions: { botsOverride: SYNTHETIC_BOTS },
    });
    assert.equal(Number(await fs.readFile(counterFile, 'utf8')), 1);

    const snapForced = await collectIslandSnapshot({
      enableCliProbe: true,
      enableGitProbe: false,
      forceRefresh: true,
      digestOptions: { botsOverride: SYNTHETIC_BOTS },
    });
    assert.equal(Number(await fs.readFile(counterFile, 'utf8')), 2);
    const hub = snapForced.bots.find((b) => b.config.id === 'bot')!;
    assert.equal(hub.state, 'attention', 'Item #8 waiting must not be truncated before state calc');
    assert.equal(hub.runningWorkers[0]?.agent, 'claude');
  } finally {
    if (origOrcaCmd === undefined) delete process.env.ORCA_CLI_COMMAND;
    else process.env.ORCA_CLI_COMMAND = origOrcaCmd;
    clearCliLiveCache();
    await fs.rm(tmpBinDir, { recursive: true, force: true });
  }

  // 5. `parserVersion` change invalidates cached disk digest immediately
  const firstDigest = await buildOrReuseDiskDigest(SYNTHETIC_BOTS, null, {
    parserVersion: 'v2.0.0-test',
  });
  assert.equal(firstDigest.changed, true);
  const reusedDigest = await buildOrReuseDiskDigest(SYNTHETIC_BOTS, firstDigest.digest, {
    parserVersion: 'v2.0.0-test',
  });
  assert.equal(reusedDigest.changed, false);
  const bumpedDigest = await buildOrReuseDiskDigest(SYNTHETIC_BOTS, firstDigest.digest, {
    parserVersion: 'v2.2.0-bumped',
  });
  assert.equal(bumpedDigest.changed, true);
  assert.notEqual(bumpedDigest.digest.fingerprint, firstDigest.digest.fingerprint);
});

test('honest state grammar, cron labels, and responsive camera framing math hold invariants', () => {
  assert.equal(formatScheduleLabel('15 10 * * *'), '每日 10:15');
  assert.equal(formatScheduleLabel('0 22 * * 0'), '每周日 22:00');
  assert.equal(formatScheduleLabel('FREQ=HOURLY;BYMINUTE=0'), '每小时 :00');

  assert.equal(deriveResidentState([], [], []).state, 'idle');
  assert.equal(
    deriveResidentState([], [], [], { signalQuality: 'unavailable' }).stateLabel,
    '实时信号暂不可用'
  );
  assert.equal(
    deriveResidentState(
      [],
      [],
      [
        {
          id: 'a1',
          name: 'Check',
          scheduleLabel: '每日 10:15',
          enabled: true,
          lastRunAt: null,
          nextRunAt: null,
        },
      ],
      { paused: true }
    ).stateLabel,
    '已暂停接活'
  );
  assert.equal(
    deriveResidentState(
      [],
      [],
      [
        {
          id: 'a1',
          name: 'Check',
          scheduleLabel: '每日 10:15',
          enabled: true,
          lastRunAt: null,
          nextRunAt: null,
        },
      ]
    ).state,
    'scheduled'
  );
  assert.equal(
    deriveResidentState([{ number: 247, title: 'Task', status: 'in_progress', updatedAt: 1 }], [], [])
      .state,
    'working'
  );
  assert.equal(
    deriveResidentState([{ number: 99, title: 'Confirm', status: 'waiting', updatedAt: 1 }], [], [])
      .state,
    'attention'
  );

  const wideDist = computeOverviewDistance(1280, 800);
  const narrowDist = computeOverviewDistance(420, 820);
  assert.ok(narrowDist > wideDist + 6);
  assert.ok(computeResponsiveFov(420, 820) > computeResponsiveFov(1280, 800) + 12);

  const narrowFocus = computeFocusFraming([5.2, 0.72, 4.7], 420, 820, true);
  assert.ok(narrowFocus.targetPos[1] < 0.72);
});

test('toStrictJson & collectIslandSnapshot emit strictly JSON-roundtrippable payloads (zero undefined/NaN/Date/Map/Set/BigInt/non-plain/circular refs)', async () => {
  class CustomBox {
    value: string;
    absent: undefined;
    constructor(v: string) {
      this.value = v;
      this.absent = undefined;
    }
  }

  const circular: Record<string, unknown> = {
    ok: 'yes',
    undefProp: undefined,
    nanVal: Number.NaN,
    infVal: Number.POSITIVE_INFINITY,
    negInfVal: Number.NEGATIVE_INFINITY,
    big: BigInt('9007199254740993'),
    when: new Date('2026-12-26T00:00:00.000Z'),
    badDate: new Date('invalid'),
    mapVal: new Map<string, unknown>([
      ['a', 1],
      ['b', undefined],
    ]),
    setVal: new Set<unknown>(['x', undefined, 2]),
    box: new CustomBox('hello'),
    arr: [1, undefined, Number.NaN],
    fn: () => 'drop',
  };
  circular.self = circular;

  const normalized = toStrictJson(circular) as Record<string, unknown>;
  assert.equal('undefProp' in normalized, false);
  assert.equal('fn' in normalized, false);
  assert.equal(normalized.nanVal, null);
  assert.equal(normalized.infVal, null);
  assert.equal(normalized.negInfVal, null);
  assert.equal(normalized.big, '9007199254740993');
  assert.equal(normalized.when, '2026-12-26T00:00:00.000Z');
  assert.equal(normalized.badDate, null);
  assert.deepEqual(normalized.mapVal, { a: 1 });
  assert.deepEqual(normalized.setVal, ['x', null, 2]);
  assert.deepEqual(normalized.box, { value: 'hello' });
  assert.equal(Object.getPrototypeOf(normalized.box), Object.prototype);
  assert.deepEqual(normalized.arr, [1, null, null]);
  assert.equal(normalized.self, null);
  assert.deepEqual(normalized, JSON.parse(JSON.stringify(normalized)));

  clearCliLiveCache();
  clearGitProbeCache();
  const snap = await collectIslandSnapshot({
    mode: 'demo',
  });

  const nonJsonPaths: string[] = [];
  const seen = new WeakSet<object>();
  const walk = (v: unknown, p: string) => {
    if (v === null) return;
    const t = typeof v;
    if (t === 'string' || t === 'boolean') return;
    if (t === 'number') {
      if (!Number.isFinite(v)) nonJsonPaths.push(`${p}: non-finite ${v}`);
      return;
    }
    if (t !== 'object') {
      nonJsonPaths.push(`${p}: ${t}`);
      return;
    }
    const obj = v as object;
    if (seen.has(obj)) {
      nonJsonPaths.push(`${p}: circular`);
      return;
    }
    seen.add(obj);
    if (Array.isArray(obj)) {
      for (let i = 0; i < obj.length; i++) walk(obj[i], `${p}[${i}]`);
    } else {
      const proto = Object.getPrototypeOf(obj);
      if (proto !== Object.prototype && proto !== null) {
        nonJsonPaths.push(`${p}: proto ${proto?.constructor?.name}`);
      }
      for (const k of Object.keys(obj as Record<string, unknown>)) {
        walk((obj as Record<string, unknown>)[k], `${p}.${k}`);
      }
    }
    seen.delete(obj);
  };
  walk(snap, '$');
  assert.deepEqual(nonJsonPaths, []);
  assert.deepEqual(snap, JSON.parse(JSON.stringify(snap)));
});

test('rosters do not become relationships, distinct mentions retain their original lines', () => {
  const long = 'readable '.repeat(72) + 'tail password=not_a_real_value';
  const lines = [
    '- 2026-01-01 活跃 Bot 共 3 个（与 orca bot list 同步）：Atlas(bot)、Forge(bot-eng)、Beacon(bot-ops)',
    '- 2026-01-02 Roster: bot:Atlas, bot:Forge, bot:Beacon',
    '- 2026-01-03 Roster: bot:Atlas, bot:Beacon; ask bot:Forge for notes',
    '- 2026-01-04 ask bot:Forge ' + long,
    '- 2026-01-04 more on bot:Forge',
    '- 2026-01-05 ask bot:ForgeExtra for notes',
    '- 2026-01-06 I mentioned Forge in a letter.',
    '- 2026-01-07 只提到 Beacon 的名字',
    '- 2026-01-08 do not mention Forge',
    '- 2026-01-09 roster: mentioned Atlas, Forge, Beacon',
  ];
  const filePath = 'media/MEMORY.md';
  const { mentions } = parseMemoryMarkdown(lines.join('\n'), filePath, 'bot-media', SYNTHETIC_BOTS);
  assert.deepEqual(mentions.map(m => [m.targetBotId, m.lineNo]), [['bot-eng', 3], ['bot-eng', 4], ['bot-eng', 5], ['bot-eng', 7], ['bot-ops', 8]]);
  const refs = mentions.map(m => ({ ...m, fromBotId: 'bot-media', toBotId: m.targetBotId, filePath }));
  const { bridges } = buildLineageAndBridges([], [...refs, refs[0]], new Map(SYNTHETIC_BOTS.map(b => [b.id, b])));
  assert.equal(new Set(bridges.map(b => b.id)).size, 5);
  assert.equal(bridges.length, 5);
  assert.ok(bridges.every(b => b.kind === 'mention' && b.relation === 'mention' && !/→|协作/.test(b.title)));
  assert.match(bridges[1].after, /tail/);
  assert.match(bridges[1].excerpts![0].excerpt, /tail/);
  assert.doesNotMatch(JSON.stringify(bridges), /not_a_real_value/);
});

test('the doorplate can read the redacted first description without exposing the next line', () => {
  const intro = '# About\n' + 'Caretaker of the island garden. '.repeat(5) +
    'Last phrase password=privateTestValue9876\nFollowing line';
  assert.equal(Array.from(extractSoulTagline(intro)).length, 56);
  const description = extractSoulTagline(intro, 8192);
  assert.match(description, /Last phrase/);
  assert.doesNotMatch(description, /privateTestValue9876|Following line/);
});

test('permission-release rules downgrade from fake handoff transfers to decisions while genuine handoffs stay transfers', () => {
  const botsById = new Map(SYNTHETIC_BOTS.map((b) => [b.id, b]));

  const zhPolicyRelease: RawLineageHandoff = {
    id: 'lineage-recall-policy-release',
    kind: 'handoff',
    bridgeType: 'verified-handoff',
    date: '2026-12-26',
    fromBotId: 'bot-ops',
    toBotId: 'bot-media',
    causalSource: 'curated',
    title: 'Beacon 跨岛素材与资产召回放行',
    summary: '解除原暂不联动限制，放行音画影棚及创作岛民直接向 Beacon 调取结构化卡片。',
    before: '2026-12-25 刚完成合并时曾暂定「暂不与 Beacon 联动」，各岛民各自零散检索。',
    why: 'Beacon 已完成统一卡片索引升级，具备跨岛供料能力。',
    after: '2026-12-26 明确拍板放行跨 Bot 召回：Reel 与 Forge 需灵感参考时直接问 bot:Beacon。',
    evidence: [
      {
        label: 'bot-media/MEMORY.md:11',
        kind: 'file',
        copyText: '/tmp/synthetic-home/.orca/bots/bot-media/MEMORY.md:11',
      },
    ],
    rawRef:
      '- 2026-12-26 跨 Bot 协作更新：明确放行「如需灵感和素材，直接去问 Beacon（`bot:Beacon`）」，已解除原暂不联动限制；与 2026-12-25 反向合并收口承接一并生效。',
  };

  const enPolicyRelease: RawLineageHandoff = {
    ...zhPolicyRelease,
    id: 'lineage-en-policy-release',
    title: 'Cross-bot recall policy release for Beacon',
    summary: 'Lifted collaboration restriction and allowed Reel to ask bot:Beacon for visual notes.',
    before: 'Temporary freeze during prior merge.',
    why: 'Card index is now complete.',
    after: 'Authorized Reel and Forge to consult bot:Beacon whenever needed.',
  };

  const realExecutedHandoff: RawLineageHandoff = {
    ...zhPolicyRelease,
    id: 'lineage-real-transfer', toBotId: 'bot-eng',
    title: '放行并正式移交独立组件仓由 Forge 接管',
    summary: '完成构建流水线验证后正式移交独立仓库给 Forge 维护。',
    after: 'Forge 接管全部代码仓与自动化测试（Item #88）。',
    evidence: [
      ...zhPolicyRelease.evidence,
      { label: 'Item #88', kind: 'item', copyText: 'Item #88' },
    ],
  };

  assert.equal(isPermissionReleaseOnlyHandoff(zhPolicyRelease), true);
  assert.equal(isPermissionReleaseOnlyHandoff(enPolicyRelease), true);
  assert.equal(isPermissionReleaseOnlyHandoff(realExecutedHandoff), false);

  const { lineageNodes, bridges } = buildLineageAndBridges(
    [zhPolicyRelease, enPolicyRelease, realExecutedHandoff],
    [],
    botsById
  );

  assert.equal(lineageNodes[0]!.kind, 'decision');
  assert.equal(bridges[0]!.storyKind, 'decision');
  assert.equal(bridges[0]!.relation, 'collab');
  assert.equal(isTransfer(bridges[0]!), false);

  assert.equal(lineageNodes[1]!.kind, 'decision');
  assert.equal(bridges[1]!.storyKind, 'decision');
  assert.equal(isTransfer(bridges[1]!), false);

  assert.equal(lineageNodes[2]!.kind, 'handoff');
  assert.equal(bridges[2]!.storyKind, 'handoff');
  assert.equal(bridges[2]!.relation, 'handoff');
  assert.equal(isTransfer(bridges[2]!), true);

  // Memory parser also keeps permission-release lines as `decision` even when a secondary clause cites an earlier merge
  const { decisionNodes } = parseMemoryMarkdown(
    zhPolicyRelease.rawRef,
    '/tmp/synthetic-home/.orca/bots/bot-media/MEMORY.md',
    'bot-media',
    SYNTHETIC_BOTS
  );
  assert.equal(decisionNodes.length, 1);
  assert.equal(decisionNodes[0]!.kind, 'decision');

  // Real non-commit handoffs containing sign-off "放行" + transfer verbs must NOT downgrade to decision
  const signoffTransfer: RawLineageHandoff = {
    ...zhPolicyRelease, id: 'lineage-editorial-signoff',
    title: '初稿审校放行并转交发布工坊', summary: '审校通过后已转交目标岛民正式排期发布。', after: '由目标岛民交付终版推送。',
  };
  assert.equal(isPermissionReleaseOnlyHandoff(signoffTransfer), false);
  const { decisionNodes: memTransferNodes } = parseMemoryMarkdown(
    '- 2026-12-27 | 架构评审放行；核心部署流水线正式移交 Forge 负责',
    '/tmp/synthetic-home/.orca/bots/bot-media/MEMORY.md', 'bot-media', SYNTHETIC_BOTS
  );
  assert.equal(memTransferNodes[0]!.kind, 'handoff');
});
