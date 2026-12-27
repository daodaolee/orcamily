import crypto from 'node:crypto';
import type {
  BotArchetype,
  BoundaryCardConfig,
  BuildingArchetype,
  DistrictId,
  ResidentState,
  RetiredPredecessorConfig,
  TagMeta,
  WestiePropKind,
} from '../protocol.ts';

const VALID_ARCHETYPES = new Set<BotArchetype>(['engineering', 'content', 'media', 'ops', 'general']);
const VALID_DISTRICTS = new Set<DistrictId>(['central', 'harbor', 'ridge', 'bay']);
const VALID_PROPS = new Set<WestiePropKind>([
  'glasses', 'collar-ring', 'narrow-shades', 'wechat-ball', 'black-pen',
  'orange-headphones', 'bowlcut-chain', 'yellow-hardhat', 'blue-beanie', 'baguette',
]);
const VALID_BUILDINGS = new Set<BuildingArchetype>([
  'beacon-plaza', 'warm-paw-cabin', 'glass-pavilion', 'printshop', 'letter-pavilion',
  'soundstage', 'observatory-spire', 'precision-workshop', 'twin-lighthouse', 'granary-library',
]);
const ALLOWED_ROOT_CONFIG_KEYS = new Set([
  '$schema', 'schemaVersion', 'islandName', 'milestonesPath', 'indexPath', 'lineagePath',
  'allowedRoots', 'retiredPredecessors', 'tags', 'boundaryCards', 'bots', 'demoRuntime',
]);

// Neutralized SHA-256 of pre-v1.0 spire slug so legacy v0.9 configs upgrade without private literals in source.
const LEGACY_SPIRE_BUILDING_SHA256 =
  '2b58e611bf75f6a26c3e670f68ae56cdd2db2e475e21600b8250aae2f72eeef3';

export function isLegacySpireBuildingAlias(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length === 10 &&
    crypto.createHash('sha256').update(value).digest('hex') === LEGACY_SPIRE_BUILDING_SHA256
  );
}

export function normalizeBuildingArchetype(value: unknown): BuildingArchetype | undefined {
  if (typeof value !== 'string') return undefined;
  if (VALID_BUILDINGS.has(value as BuildingArchetype)) return value as BuildingArchetype;
  if (isLegacySpireBuildingAlias(value)) return 'observatory-spire';
  return undefined;
}

export interface OrcamilyBotEntryConfig {
  id: string;
  orcaBotId?: string;
  name: string;
  courtyardName?: string;
  district?: DistrictId;
  districtLabel?: string;
  position?: [number, number, number];
  facingAngle?: number;
  tags?: string[];
  archetype?: BotArchetype;
  isBareStarter?: boolean;
  avatar?: string | null;
  prop?: WestiePropKind;
  propLabel?: string;
  building?: BuildingArchetype;
  botDir?: string;
  boundRepos?: string[];
  aliases?: string[];
}

export interface DemoBotRuntimeFixture {
  soulTagline?: string;
  state?: ResidentState;
  stateLabel?: string;
  chatCount?: number;
  activeItemTitle?: string;
  automationName?: string;
  automationSchedule?: string;
}

export interface DemoHandoffFixture {
  id: string;
  date: string;
  fromBotId: string;
  toBotId: string;
  title: string;
  summary: string;
  before: string;
  why: string;
  after: string;
}

export interface OrcamilyFileConfig {
  $schema?: string;
  schemaVersion?: number;
  islandName?: string;
  milestonesPath?: string | null;
  indexPath?: string | null;
  lineagePath?: string | null;
  allowedRoots?: string[];
  retiredPredecessors?: RetiredPredecessorConfig[];
  tags?: TagMeta[];
  boundaryCards?: BoundaryCardConfig[];
  bots?: OrcamilyBotEntryConfig[];
  demoRuntime?: {
    botStates?: Record<string, DemoBotRuntimeFixture>;
    handoffs?: DemoHandoffFixture[];
  };
}

export interface ConfigValidationResult {
  ok: boolean;
  errors: string[];
  config?: OrcamilyFileConfig;
  migratedLegacyBuilding?: boolean;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function validateRootScalars(obj: Record<string, unknown>, errors: string[]): void {
  for (const key of Object.keys(obj)) {
    if (!ALLOWED_ROOT_CONFIG_KEYS.has(key)) errors.push(`Unknown root property "${key}"`);
  }
  if (obj.schemaVersion !== undefined && obj.schemaVersion !== 1) {
    errors.push(`Unsupported schemaVersion "${String(obj.schemaVersion)}" (expected 1)`);
  }
  if (obj.islandName !== undefined && (typeof obj.islandName !== 'string' || !obj.islandName.trim())) {
    errors.push('islandName must be a non-empty string');
  }
  for (const pathKey of ['milestonesPath', 'indexPath', 'lineagePath'] as const) {
    const val = obj[pathKey];
    if (val !== undefined && val !== null && typeof val !== 'string') {
      errors.push(`${pathKey} must be a string or null`);
    }
  }
  if (
    obj.allowedRoots !== undefined &&
    (!Array.isArray(obj.allowedRoots) || !obj.allowedRoots.every((x) => typeof x === 'string' && x.length > 0))
  ) {
    errors.push('allowedRoots must be an array of non-empty strings');
  }
}

function validateRetiredAndTags(obj: Record<string, unknown>, errors: string[]): void {
  if (obj.retiredPredecessors !== undefined) {
    if (!Array.isArray(obj.retiredPredecessors)) errors.push('retiredPredecessors must be an array');
    else obj.retiredPredecessors.forEach((entry, idx) => validateRetiredEntry(entry, idx, errors));
  }
  if (obj.tags !== undefined) {
    if (!Array.isArray(obj.tags)) errors.push('tags must be an array');
    else obj.tags.forEach((tag, idx) => validateTagEntry(tag, idx, errors));
  }
  if (obj.boundaryCards !== undefined) {
    if (!Array.isArray(obj.boundaryCards)) errors.push('boundaryCards must be an array');
    else obj.boundaryCards.forEach((card, idx) => validateBoundaryEntry(card, idx, errors));
  }
}

function validateRetiredEntry(entry: unknown, idx: number, errors: string[]): void {
  if (!isPlainRecord(entry)) {
    errors.push(`retiredPredecessors[${idx}] must be an object`);
    return;
  }
  for (const field of ['id', 'label', 'anchorBotId'] as const) {
    if (typeof entry[field] !== 'string' || !entry[field]) {
      errors.push(`retiredPredecessors[${idx}].${field} must be a non-empty string`);
    }
  }
}

function validateTagEntry(tag: unknown, idx: number, errors: string[]): void {
  if (!isPlainRecord(tag)) {
    errors.push(`tags[${idx}] must be an object`);
    return;
  }
  if (typeof tag.id !== 'string' || !tag.id) errors.push(`tags[${idx}].id must be a non-empty string`);
  if (typeof tag.label !== 'string' || !tag.label) errors.push(`tags[${idx}].label must be a non-empty string`);
  for (const colorKey of ['dayColor', 'nightColor'] as const) {
    if (typeof tag[colorKey] !== 'string' || !/^#[0-9A-Fa-f]{6}$/.test(tag[colorKey])) {
      errors.push(`tags[${idx}].${colorKey} must be a #RRGGBB hex color`);
    }
  }
}

function validateBoundaryEntry(card: unknown, idx: number, errors: string[]): void {
  if (!isPlainRecord(card)) {
    errors.push(`boundaryCards[${idx}] must be an object`);
    return;
  }
  if (typeof card.id !== 'string' || !card.id) errors.push(`boundaryCards[${idx}].id must be a non-empty string`);
  if (!Array.isArray(card.botIds) || card.botIds.length < 2) {
    errors.push(`boundaryCards[${idx}].botIds must contain at least 2 bot IDs`);
  }
  if (typeof card.title !== 'string' || !card.title) {
    errors.push(`boundaryCards[${idx}].title must be a non-empty string`);
  }
  if (!Array.isArray(card.splits)) errors.push(`boundaryCards[${idx}].splits must be an array`);
}

function validateBotEntry(bot: unknown, idx: number, seenIds: Set<string>, errors: string[]): void {
  if (!isPlainRecord(bot)) {
    errors.push(`bots[${idx}] must be an object`);
    return;
  }
  if (typeof bot.id !== 'string' || !bot.id.trim()) errors.push(`bots[${idx}].id must be a non-empty string`);
  else if (seenIds.has(bot.id)) errors.push(`Duplicate bot id "${bot.id}"`);
  else seenIds.add(bot.id);

  if (typeof bot.name !== 'string' || !bot.name.trim()) {
    errors.push(`bots[${idx}].name must be a non-empty string`);
  }
  const posOk =
    bot.position === undefined ||
    (Array.isArray(bot.position) &&
      bot.position.length === 3 &&
      bot.position.every((n) => typeof n === 'number' && Number.isFinite(n)));
  if (!posOk) errors.push(`bots[${idx}].position must be a 3-number tuple [x, y, z]`);
  if (bot.facingAngle !== undefined && (typeof bot.facingAngle !== 'number' || !Number.isFinite(bot.facingAngle))) {
    errors.push(`bots[${idx}].facingAngle must be a finite number`);
  }
  if (bot.district !== undefined && !VALID_DISTRICTS.has(bot.district as DistrictId)) {
    errors.push(`bots[${idx}].district "${String(bot.district)}" is invalid`);
  }
  if (bot.archetype !== undefined && !VALID_ARCHETYPES.has(bot.archetype as BotArchetype)) {
    errors.push(`bots[${idx}].archetype "${String(bot.archetype)}" is invalid`);
  }
  if (bot.prop !== undefined && !VALID_PROPS.has(bot.prop as WestiePropKind)) {
    errors.push(`bots[${idx}].prop "${String(bot.prop)}" is invalid`);
  }
  if (bot.building !== undefined && !normalizeBuildingArchetype(bot.building)) {
    errors.push(`bots[${idx}].building "${String(bot.building)}" is invalid`);
  }
  if (bot.avatar !== undefined && bot.avatar !== null && typeof bot.avatar !== 'string') {
    errors.push(`bots[${idx}].avatar must be a string or null`);
  }
}

/**
 * Validates `~/.orca/orcamily.json` against the `config/orcamily.schema.json` contract.
 * Never throws; returns clear human-readable errors so the collector can warn and fall back cleanly.
 */
export function validateOrcamilyConfig(raw: unknown): ConfigValidationResult {
  if (!isPlainRecord(raw)) {
    return { ok: false, errors: ['Config root must be a JSON object'] };
  }
  const errors: string[] = [];
  validateRootScalars(raw, errors);
  validateRetiredAndTags(raw, errors);
  if (raw.bots !== undefined) {
    if (!Array.isArray(raw.bots)) errors.push('bots must be an array');
    else {
      const seenIds = new Set<string>();
      raw.bots.forEach((bot, idx) => validateBotEntry(bot, idx, seenIds, errors));
    }
  }
  if (errors.length > 0) return { ok: false, errors };
  const rawConfig = raw as OrcamilyFileConfig;
  const migratedLegacyBuilding = Boolean(
    rawConfig.bots?.some((b) => isLegacySpireBuildingAlias(b.building))
  );
  if (!migratedLegacyBuilding) return { ok: true, errors: [], config: rawConfig };
  return {
    ok: true,
    errors: [],
    migratedLegacyBuilding: true,
    config: {
      ...rawConfig,
      bots: rawConfig.bots?.map((b) =>
        isLegacySpireBuildingAlias(b.building) ? { ...b, building: 'observatory-spire' } : b
      ),
    },
  };
}
