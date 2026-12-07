import { hexCatalogDisabled } from './hex-catalog.mjs';
import { ULTIMATE_AUGMENT_IDS } from './hex-mechanics.mjs';
import { validHexAugmentStats } from './hex-pool-evidence.mjs';

export const COMMUNITY_RADAR_SOURCES = Object.freeze(['mayhem-meta', 'bilibili', 'youtube', 'expcarry', 'deeparam', 'douyin', 'manual']);

const GUIDE_SOURCES = new Set(['expcarry', 'deeparam', 'manual']);
const VIDEO_SOURCES = new Set(['bilibili', 'youtube', 'douyin']);
const TRANSCRIPT_SOURCES = new Set(['local-asr', 'subtitle', 'local-transcript']);
const COMMUNITY_LIMIT = 120;
const STATISTICAL_LIMIT = 160;
const ENTITY_LIMIT = 6;
const DAY_MS = 86_400_000;
const STAT_SOURCE = 'Mayhem:Meta';
const STATISTICAL_SUMMARY = '基于本版本的强化组合统计。';
const STAT_CLAIM = /[%％]|百分之|胜率|登场率|选取率|禁用率|样本量|\b(?:win|pick|play|ban)[\s-]*rate\b/iu;
const VERIFICATION_SUMMARIES = {
  'conflict-warning': '回归基本功会禁用终极技能，与所列终极强化冲突。',
  combo: '本版本有此强化组合的统计。',
  augment: '本版本有其中一项强化的统计。',
  'community-trending': '社区分享，尚无符合当前统计标准的支持。',
};
const VERIFICATION_LABELS = new Set(Object.values(VERIFICATION_SUMMARIES));
const URL_PATTERNS = [
  /^https:\/\/www\.bilibili\.com\/video\/BV1[A-Za-z0-9]{9}\/?$/u,
  /^https:\/\/www\.youtube\.com\/watch\?v=[A-Za-z0-9_-]{11}$/u,
  /^https:\/\/expcarry\.com\/lol-aram-mayhem-builds$/u,
  /^https:\/\/deeparam\.com\/(?:(?!\.{1,2}(?:\/|$))[A-Za-z0-9._~-]+\/)*(?:(?!\.{1,2}$)[A-Za-z0-9._~-]+)?$/u,
  /^https:\/\/deeparam\.com\/embed\/fun\/cook-builds\/#chefs-special-\d{4}-\d{2}-\d{2}$/u,
  /^https:\/\/mayhemmeta\.com\/champions\/[a-z0-9-]{1,50}\?patch=\d{2}\.\d{1,2}$/u,
  /^https:\/\/www\.douyin\.com\/video\/\d+$/u,
  /^https:\/\/v\.douyin\.com\/[A-Za-z0-9_-]+\/?$/u,
];

export function isAllowedCommunityUrl(url) {
  return typeof url === 'string' && !/\s/u.test(url) && URL_PATTERNS.some(pattern => pattern.test(url));
}

const list = value => Array.isArray(value) ? value : [];
const trimmed = value => typeof value === 'string' ? value.trim() : '';
const isId = value => Number.isSafeInteger(value) && value > 0;
const isCount = value => Number.isSafeInteger(value) && value >= 0;
const dateMillis = value => typeof value === 'string' ? Date.parse(value) : NaN;
const timestamp = ms => Number.isFinite(ms) ? new Date(ms).toISOString() : null;
const round2 = value => Math.round(value * 100) / 100 || 0;
const hasConflict = ids => ids.includes(1004) && ids.some(id => ULTIMATE_AUGMENT_IDS.includes(id));
const evidenceTier = (ids, stats) => hasConflict(ids) ? 'conflict-warning'
  : stats && stats.delta >= 0 ? 'stat-backed' : 'community-trending';
const compareStats = (a, b) => b.delta - a.delta || b.winRate - a.winRate || b.pickRate - a.pickRate;
const comboStats = ({ a, b, winRate, delta, pickRate }, includeComboIds) => ({
  source: STAT_SOURCE, kind: 'combo', winRate, delta, pickRate, games: null,
  ...(includeComboIds ? { augmentIds: [a, b] } : {}),
});

function enabledAugments(data) {
  return new Map(list(data.augments).filter(augment => isId(augment?.id) && !hexCatalogDisabled(data, augment))
    .map(augment => [augment.id, augment]));
}

function purchasableItems(data, ids, limit = ENTITY_LIMIT) {
  return [...new Set(list(ids))].filter(id => {
    if (!isId(id)) return false;
    const item = data.items?.[id];
    return item?.maps?.['12'] && item.inStore && item.gold?.purchasable !== false;
  }).slice(0, limit);
}

function matchedStats(record, augmentIds, includeComboIds) {
  if (!record || !augmentIds.length) return null;
  const combo = (record.combos ?? []).filter(({ a, b }) => augmentIds.includes(a) && augmentIds.includes(b))
    .sort(compareStats)[0];
  if (combo) return comboStats(combo, includeComboIds);

  const best = record.rows.filter(row => !row.withheld && row.games >= 40 && augmentIds.includes(row.id))
    .map(({ id, winRate, baselineWinRate, pickRate, games }) => ({ augmentId: id, winRate, delta: winRate - baselineWinRate, pickRate, games }))
    .sort(compareStats)[0];
  return best ? { source: STAT_SOURCE, kind: 'augment', ...best, delta: round2(best.delta) } : null;
}

export function getRadarEvidenceAugmentIds(play, data) {
  if (play?.evidenceTier === 'conflict-warning') return [];
  const stats = play?.stats;
  const augmentIds = list(play?.augmentIds);
  if (stats?.kind === 'augment' && augmentIds.includes(stats.augmentId)) return [stats.augmentId];
  if (stats?.kind !== 'combo' || augmentIds.length < 2) return [];
  if (Array.isArray(stats.augmentIds) && stats.augmentIds.length === 2 && stats.augmentIds.every(id => augmentIds.includes(id))) {
    return [...stats.augmentIds];
  }
  if (augmentIds.length === 2) return augmentIds.slice();

  // Legacy signed combo stats omit their pair IDs. Recover them only from an exact, unique match.
  const record = validHexAugmentStats(data?.hexBuilds?.[play.hero]?.augmentStats, play.hero, data?.patch);
  const matches = list(record?.combos).filter(({ a, b, winRate, delta, pickRate }) =>
    augmentIds.includes(a) && augmentIds.includes(b) &&
    winRate === stats.winRate && delta === stats.delta && pickRate === stats.pickRate);
  return matches.length === 1 ? [matches[0].a, matches[0].b] : [];
}

const augmentNameMaps = new WeakMap();
function augmentNameLookup(augments) {
  if (!Array.isArray(augments)) return () => '';
  const cached = augmentNameMaps.get(augments);
  if (cached && cached.refs.length === augments.length && cached.refs.every((ref, i) => ref === augments[i] && cached.names[i] === augments[i]?.name && cached.ids[i] === augments[i]?.id)) {
    return id => cached.map.get(id) || '';
  }
  const map = new Map();
  const refs = augments.slice();
  const ids = augments.map(a => a?.id);
  const names = augments.map(a => a?.name);
  for (const a of augments) if (isId(a?.id) && !map.has(a.id)) map.set(a.id, trimmed(a.name));
  augmentNameMaps.set(augments, { map, refs, ids, names });
  return id => map.get(id) || '';
}

export function describeRadarEvidenceScope(play, data) {
  if (play?.evidenceTier === 'conflict-warning') return '机制冲突警告';
  const stats = play?.stats;
  const lookupName = augmentNameLookup(data?.augments);
  const augmentName = id => lookupName(id) || `强化 #${id}`;
  if (stats?.kind === 'combo') {
    const pair = getRadarEvidenceAugmentIds(play, data);
    const pairLabel = pair.length ? `「${pair.map(augmentName).join(' + ')}」` : '具体组合未标明';
    const sample = stats.games == null ? '组合局数未提供' : `${stats.games.toLocaleString('zh-CN')} 局`;
    return `当版双卡组合统计 · ${pairLabel} · ${sample}`;
  }
  if (stats?.kind === 'augment') {
    const augmentIds = list(play.augmentIds);
    const sample = stats.games == null ? '局数未提供' : `${stats.games.toLocaleString('zh-CN')} 局`;
    if (augmentIds.length > 1) {
      return `仅「${augmentName(stats.augmentId)}」有当版统计（${sample}），其余搭配为社区思路`;
    }
    if (augmentIds.length === 1) return `单卡当版统计（${sample}）`;
  }
  return '社区思路，暂缺当版统计';
}

function gameplayNote(value, title) {
  const note = trimmed(value);
  if (!note || note === title) return '';
  // Keep decimal points inside sentences, so a claim like 90.5% is removed in full.
  const clean = note.split(/(?<=[。！？!?；;\r\n])(?=[^。！？!?；;\r\n])|(?<=\.)(?=\s|\p{Script=Han})/u)
    .filter(sentence => !STAT_CLAIM.test(sentence) && !VERIFICATION_LABELS.has(sentence.trim()))
    .join('').trim();
  if (clean === title || STAT_CLAIM.test(clean)) return '';
  return clean.slice(0, 140).replace(/[\uD800-\uDBFF]$/u, '').trimEnd();
}

export function getRadarGameplayNote(play) {
  const summary = trimmed(play?.summary);
  if (play?.evidenceTier === 'conflict-warning' || summary === STATISTICAL_SUMMARY) return '';
  for (const label of VERIFICATION_LABELS) {
    if (summary.startsWith(label)) return gameplayNote(summary.slice(label.length), play?.title);
  }
  return gameplayNote(summary, play?.title);
}

function verifyCandidate(candidate, data, cutoff, roster, catalog, { includeComboIds = false } = {}) {
  if (candidate?.mode !== 'hex' || !COMMUNITY_RADAR_SOURCES.includes(candidate.source) ||
      !isAllowedCommunityUrl(candidate.url) || !roster.has(candidate.hero)) return null;
  const { source, hero, url, patchMention } = candidate;
  const title = trimmed(candidate.title);
  const publishedMs = dateMillis(candidate.publishedAt);
  if (!title || (patchMention?.normalized && patchMention.normalized !== data.patch) || publishedMs < cutoff) return null;

  const kind = trimmed(candidate.kind) || 'guide';
  const requestedAugments = list(candidate.augmentIds);
  const augmentIds = [...new Set(requestedAugments)].filter(id => isId(id) && catalog.has(id)).slice(0, ENTITY_LIMIT);
  const itemIds = purchasableItems(data, candidate.itemIds);
  if ((requestedAugments.length && !augmentIds.length) || (!augmentIds.length && !itemIds.length && kind !== 'tier-list')) return null;

  const stats = matchedStats(validHexAugmentStats(data.hexBuilds?.[hero]?.augmentStats, hero, data.patch), augmentIds, includeComboIds);
  const tier = evidenceTier(augmentIds, stats);
  const baseSummary = VERIFICATION_SUMMARIES[tier === 'stat-backed' ? stats.kind : tier];
  const note = tier === 'conflict-warning' ? '' : gameplayNote(candidate.summary, title);
  const summary = note ? `${baseSummary} ${note}` : baseSummary;

  return {
    id: trimmed(candidate.id) || (isId(candidate.id) ? String(candidate.id) : url),
    source, hero, title, author: trimmed(candidate.author) || null, url,
    publishedAt: timestamp(publishedMs), views: isCount(candidate.views) ? candidate.views : null,
    augmentIds, itemIds, kind, evidenceTier: tier, stats, summary,
  };
}

const championIds = data => new Set(list(data.champions).map(champion => champion?.id)
  .filter(id => typeof id === 'string' && id.length > 0));

export function verifyCommunityCandidate(candidate, data, { maxAgeDays = 35, now = Date.now() } = {}) {
  return verifyCandidate(candidate, data, now - maxAgeDays * DAY_MS, championIds(data), enabledAugments(data));
}

const statisticalPlaysCache = new WeakMap();

function cloneStatisticalPlays(plays) {
  return plays.map(play => ({
    ...play,
    augmentIds: play.augmentIds.slice(),
    itemIds: play.itemIds.slice(),
    stats: { ...play.stats, ...(play.stats.augmentIds ? { augmentIds: play.stats.augmentIds.slice() } : {}) },
  }));
}

export function generateStatisticalHexPlays(data, { hexItemStats = null, maxPerHero = 2, maxTotal = STATISTICAL_LIMIT, includeComboIds = false } = {}) {
  const hexBuilds = data?.hexBuilds;
  const itemStats = hexItemStats ?? data?.hexItemStats ?? null;
  const currentItemStats = !itemStats?.patch || itemStats.patch === data?.patch ? itemStats : null;
  const canCache = hexBuilds && typeof hexBuilds === 'object' && Array.isArray(data?.champions) && Array.isArray(data?.augments) && maxPerHero === 2 && maxTotal === STATISTICAL_LIMIT;
  if (canCache) {
    const bucket = statisticalPlaysCache.get(hexBuilds);
    const cached = bucket?.[includeComboIds ? 1 : 0];
    if (
      cached &&
      cached.patch === data.patch &&
      cached.itemsRef === data.items &&
      cached.itemStatsRef === currentItemStats &&
      cached.champLen === data.champions.length &&
      cached.augLen === data.augments.length &&
      data.augments.every((a, i) => a?.id === cached.augIds[i] && a?.name === cached.augNames[i] && (a?.catalogEnabled !== false) === cached.augEnabled[i]) &&
      data.champions.every((c, i) => {
        const id = c?.id;
        if (id !== cached.champIds[i]) return false;
        const b = hexBuilds[id] ?? null;
        return b === cached.buildRefs[i] && (b?.augmentStats ?? null) === cached.statsRefs[i] && (b?.augmentStats?.combos ?? null) === cached.combosRefs[i] && (b?.augmentStats?.combos?.length ?? 0) === cached.combosLens[i];
      })
    ) {
      return cloneStatisticalPlays(cached.result);
    }
  }

  const catalog = enabledAugments(data);
  const plays = [];

  for (const hero of championIds(data)) {
    const build = hexBuilds?.[hero];
    const record = validHexAugmentStats(build?.augmentStats, hero, data.patch);
    if (!record || !isAllowedCommunityUrl(record.sourceUrl)) continue;
    const preferred = purchasableItems(data, currentItemStats?.champions?.[hero]?.coreBuilds?.[0]?.items, 3);
    const fallback = purchasableItems(data, !build.patch || build.patch === data.patch ? build.core?.[0]?.items : null, 3);
    const core = preferred.length >= fallback.length ? preferred : fallback;
    const published = timestamp(dateMillis(record.fetchedAt));

    const combos = (record.combos ?? []).filter(({ a, b, delta, winRate }) =>
      catalog.has(a) && catalog.has(b) && delta >= 1.5 && winRate >= 51 && !hasConflict([a, b]));
    for (const combo of combos.sort(compareStats).slice(0, Math.max(0, maxPerHero))) {
      const { a, b } = combo;
      plays.push({
        id: `mayhem-meta:${data.patch}:${hero}:${a}:${b}`, source: 'mayhem-meta', hero,
        title: `${trimmed(catalog.get(a).name) || a} + ${trimmed(catalog.get(b).name) || b}`,
        author: STAT_SOURCE, url: record.sourceUrl, publishedAt: published, views: null,
        augmentIds: [a, b], itemIds: core.slice(), kind: 'combo', evidenceTier: 'stat-backed',
        stats: comboStats(combo, includeComboIds), summary: STATISTICAL_SUMMARY,
      });
    }
  }

  const result = plays.sort((a, b) => compareStats(a.stats, b.stats)).slice(0, Math.max(0, maxTotal));
  if (canCache) {
    let bucket = statisticalPlaysCache.get(hexBuilds);
    if (!bucket) {
      bucket = [null, null];
      statisticalPlaysCache.set(hexBuilds, bucket);
    }
    const champIds = data.champions.map(c => c?.id);
    const buildRefs = champIds.map(id => hexBuilds[id] ?? null);
    bucket[includeComboIds ? 1 : 0] = {
      patch: data.patch,
      itemsRef: data.items,
      itemStatsRef: currentItemStats,
      champLen: champIds.length,
      champIds,
      buildRefs,
      statsRefs: buildRefs.map(b => b?.augmentStats ?? null),
      combosRefs: buildRefs.map(b => b?.augmentStats?.combos ?? null),
      combosLens: buildRefs.map(b => b?.augmentStats?.combos?.length ?? 0),
      augLen: data.augments.length,
      augIds: data.augments.map(a => a?.id),
      augNames: data.augments.map(a => a?.name),
      augEnabled: data.augments.map(a => a?.catalogEnabled !== false),
      result,
    };
  }
  return canCache ? cloneStatisticalPlays(result) : result;
}

function countSources(plays) {
  const counts = {};
  for (const { source } of plays) counts[source] = (counts[source] ?? 0) + 1;
  return counts;
}

function compareVideoEvidence(a, b) {
  const entityCount = ({ play }) => play.augmentIds.length + play.itemIds.length;
  return Number(a.fromTranscript) - Number(b.fromTranscript)
    || entityCount(a) - entityCount(b)
    || Number(a.play.evidenceTier === 'stat-backed') - Number(b.play.evidenceTier === 'stat-backed');
}

export function buildCommunityRadar({ data, hexItemStats = null, candidates = [], publishedAt, sequence = 1, maxAgeDays = 35, now = Date.now(), schema: requestedSchema = 1 }, { schema = requestedSchema } = {}) {
  if (schema !== 1 && schema !== 2) throw Error('Invalid community radar schema');
  const includeComboIds = schema === 2;
  const roster = championIds(data), catalog = enabledAugments(data);
  const cutoff = now - maxAgeDays * DAY_MS;
  const playsByKey = new Map();

  for (const candidate of list(candidates)) {
    const play = verifyCandidate(candidate, data, cutoff, roster, catalog, { includeComboIds });
    if (!play) continue;
    const url = play.url.replace(/\/$/u, '');
    const isVideo = VIDEO_SOURCES.has(play.source);
    const heroKey = `${url}#${play.hero}`;
    const key = isVideo ? heroKey : GUIDE_SOURCES.has(play.source)
      ? `${heroKey}:${[...play.augmentIds].sort((a, b) => a - b).join(',')}` : url;
    const previous = playsByKey.get(key);
    const entry = { play, fromTranscript: TRANSCRIPT_SOURCES.has(candidate.transcriptSource) };
    if (!previous || (isVideo && compareVideoEvidence(entry, previous) > 0)) playsByKey.set(key, entry);
  }

  const backed = [], trending = [], warnings = [];
  for (const { play } of playsByKey.values()) {
    if (play.evidenceTier === 'stat-backed') backed.push(play);
    else if (play.evidenceTier === 'conflict-warning') warnings.push(play);
    else trending.push(play);
  }

  const community = [...backed, ...trending, ...warnings].slice(0, COMMUNITY_LIMIT);
  const split = Math.min(backed.length, community.length);
  const statistical = generateStatisticalHexPlays(data, { hexItemStats, includeComboIds });
  const plays = [...community.slice(0, split), ...statistical, ...community.slice(split)];
  return { schema, kind: 'community-radar', patch: data.patch, publishedAt, sequence, sourceCounts: countSources(plays), plays };
}

const object = value => value && typeof value === 'object' && !Array.isArray(value);
const exact = (value, keys) => object(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const text = value => typeof value === 'string' && !!value.trim();
const validTimestamp = value => typeof value === 'string' &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/u.test(value) && Number.isFinite(dateMillis(value));
const validRate = (value, min = 0) => Number.isFinite(value) && value >= min && value <= 100;
const validIds = ids => Array.isArray(ids) && ids.length <= ENTITY_LIMIT && [...ids].every(isId) && new Set(ids).size === ids.length;

function validPlayStats({ stats, augmentIds, hero }, schema, patch, data, heroCombosCache = null) {
  if (stats === null) return true;
  const combo = stats?.kind === 'combo';
  const keys = ['source', 'kind', 'winRate', 'delta', 'pickRate', 'games'];
  if (combo && Object.hasOwn(stats, 'augmentIds')) {
    const pair = stats.augmentIds;
    if (schema !== 2 || !validIds(pair) || pair.length !== 2 || pair[0] >= pair[1] || !pair.every(id => augmentIds.includes(id))) return false;
    const record = data?.hexBuilds?.[hero]?.augmentStats;
    if (record?.patch === patch) {
      let combos;
      if (heroCombosCache?.has(hero)) combos = heroCombosCache.get(hero);
      else {
        combos = validHexAugmentStats(record, hero, patch)?.combos;
        heroCombosCache?.set(hero, combos);
      }
      if (!combos?.some(({ a, b, winRate, delta, pickRate }) => a === pair[0] && b === pair[1] &&
          winRate === stats.winRate && delta === stats.delta && pickRate === stats.pickRate)) return false;
    }
    keys.push('augmentIds');
  }
  if (!combo) keys.push('augmentId');
  return exact(stats, keys) && stats.source === STAT_SOURCE && validRate(stats.winRate) &&
    validRate(stats.delta, -100) && validRate(stats.pickRate) && (combo
      ? augmentIds.length >= 2 && stats.games === null
      : stats.kind === 'augment' && augmentIds.includes(stats.augmentId) && isCount(stats.games) && stats.games >= 40);
}

export function validateCommunityRadar(payload, data) {
  const keys = ['schema', 'kind', 'patch', 'publishedAt', 'sequence', 'sourceCounts', 'plays'];
  if (!exact(payload, keys) || (payload.schema !== 1 && payload.schema !== 2) || payload.kind !== 'community-radar' ||
      typeof payload.patch !== 'string' || !/^[1-9]\d{0,2}\.[1-9]\d{0,2}$/u.test(payload.patch) ||
      !validTimestamp(payload.publishedAt) || !isId(payload.sequence) || (data && payload.patch !== data.patch) ||
      !Array.isArray(payload.plays) || payload.plays.length > COMMUNITY_LIMIT + STATISTICAL_LIMIT) {
    throw Error('Invalid community radar metadata');
  }

  const roster = data && championIds(data), heroCombosCache = new Map();
  const playKeys = ['id', 'source', 'hero', 'title', 'author', 'url', 'publishedAt', 'views',
    'augmentIds', 'itemIds', 'kind', 'evidenceTier', 'stats', 'summary'];
  for (const play of payload.plays) {
    if (!exact(play, playKeys) || !COMMUNITY_RADAR_SOURCES.includes(play.source) ||
        !text(play.id) || !text(play.title) || !text(play.kind) || !text(play.summary) ||
        typeof play.hero !== 'string' || !/^[A-Za-z][A-Za-z0-9]{0,49}$/u.test(play.hero) || (roster && !roster.has(play.hero)) ||
        !isAllowedCommunityUrl(play.url) || (play.author !== null && !text(play.author)) ||
        (play.publishedAt !== null && !validTimestamp(play.publishedAt)) || (play.views !== null && !isCount(play.views)) ||
        !validIds(play.augmentIds) || !validIds(play.itemIds) || (play.kind !== 'tier-list' && !play.augmentIds.length && !play.itemIds.length) ||
        !validPlayStats(play, payload.schema, payload.patch, data, heroCombosCache) || play.evidenceTier !== evidenceTier(play.augmentIds, play.stats)) {
      throw Error('Invalid community radar play');
    }
  }

  const counts = countSources(payload.plays);
  if (!exact(payload.sourceCounts, Object.keys(counts)) || Object.entries(counts).some(([source, count]) => payload.sourceCounts[source] !== count)) {
    throw Error('Invalid community radar source counts');
  }
  return payload;
}
