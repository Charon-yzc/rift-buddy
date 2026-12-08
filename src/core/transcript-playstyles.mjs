import {
  buildEntityIndex, extractCommunityEntities, extractPatchMention, isTftOrNoise,
} from './community-extractor.mjs';
import { COMMUNITY_RADAR_SOURCES, isAllowedCommunityUrl, verifyCommunityCandidate } from './community-radar.mjs';
import { fingerprint, reuseUnchangedData } from './content-fingerprint.mjs';
import { hexCatalogDisabled } from './hex-catalog.mjs';

const ASR_REPAIRS = {
  猪光护手: '珠光护手', 珠光护守: '珠光护手', 大面积: '大面具',
  炼狱岛管: '炼狱导管', 炼狱道管: '炼狱导管', 练狱导管: '炼狱导管',
  秘术重拳: '秘术冲拳', 秘术冲全: '秘术冲拳', 秘书冲拳: '秘术冲拳', 虚幻五器: '虚幻武器', 虚环武器: '虚幻武器',
  回归基木功: '回归基本功', 回归记本功: '回归基本功', 回归机本宫: '回归基本功', 心之刚: '心之钢',
  冰账: '冰杖', 冰仗: '冰杖', 无尽之认: '无尽之刃',
  海克斯大乱鬥: '海克斯大乱斗', 海克斯大乱豆: '海克斯大乱斗', 大乱豆: '大乱斗', 海豆: '海斗',
  小火隆: '小火龙', 尖端发明佳: '尖端发明家', 全心未你: '全心为你', 会心智疗: '会心治疗',
  尤里咔: '尤里卡', 坦克引勤: '坦克引擎', 单曲红仁: '单曲红人',
  影炎: '影焰', 影颜: '影焰', 物转罚: '物转法', 法转五: '法转物',
  无限循环网铺: '无限循环往复', 旋转之圣: '旋转至胜', 武生暴起: '鼓声暴起', 鼓声爆起: '鼓声暴起',
  最后快感: '罪恶快感', 大万: '大腕', 弹跳密封: '弹跳蜜蜂', 异力不倒: '屹立不倒',
  暗影集奔: '暗影疾奔', 灵魂月流: '灵魂乐流', 围块不破: '唯快不破', 命运武器: '命运之武器',
  升级无尽之刃: '升级：无尽之刃', 升级无尽之认: '升级：无尽之刃', 升级无尽: '升级：无尽之刃', 爆击律动: '暴击律动',
};
const ASR_PATTERN = new RegExp(Object.keys(ASR_REPAIRS).join('|'), 'gu');
const HEX_SIGNAL = /海克斯|海斗|强化符文|棱彩强化|\baram[\s-]+mayhem\b/iu;
const RIFT_SIGNAL = /峡谷|双排|三排|下路组合|中野联动|野辅联动|上单|打野|中单|下路|辅助|对线|排位|上分组合|开黑组合|\b(?:bot\s+lane|duo\s+combo|synergy)\b/iu;
const RIFT_SYNERGY = /双排|三排|组合|联动|配合|下路|中野|野辅|上辅|控制链|击飞|\b(?:duo|trio|synergy|knock[ -]?up)\b/iu;
const RIFT_COUNTERPLAY = /反制|打断|逼出|克制|拆掉|针对.{0,12}(?:联动|组合|大招)|怎么打.{0,12}(?:组合|联动)|\bcounter(?:play)?\b/iu;
const RIFT_TACTIC_ACTION = /技能|大招|击飞|控制|命中|先手|开团|护盾|保护|\b(?:ability|ultimate|knock[ -]?up|engage|peel)\b/iu;
const RIFT_TACTIC_LINK = /联动|衔接|控制链|命中后|击飞后|跟上|接大|先.{1,20}再|\b(?:combo|follow[ -]?up)\b/iu;
const SECTION_MARKER = /第[一二三四五六七八九十\d]+[套个组期位]|下一[套个组]|另外一[套个]|接下来[是看讲]|^[\t ]*(?:No\.?[\t ]*\d+|\d+(?:[、)]|\.(?!\d)))[\t ]*|\bcombo\s*#?\d+\b/gimu;
const STARTS_WITH_MARKER = new RegExp(`^(?:${SECTION_MARKER.source})`, 'iu');
const ROLES = [
  ['top', /上单|上辅|\btop(?:\s+lane)?\b/iu],
  ['jungle', /打野|中野|野辅|\bjungl(?:e|er)\b/iu],
  ['mid', /中单|中野|\bmid(?:\s+lane)?\b/iu],
  ['bottom', /下路|射手|\b(?:adc|bot\s+lane|bottom)\b/iu],
  ['support', /辅助|野辅|上辅|\bsupport\b/iu],
];
const SYNERGY_TAGS = [
  ['击飞联动', /击飞|\bknock[ -]?up\b/iu],
  ['控制链', /控制链|控制衔接|连控|\b(?:chain\s+cc|cc\s+chain)\b/iu],
  ['中野联动', /中野/u],
  ['野辅联动', /野辅/u],
  ['下路压制', /下路压制|压线|\blane\s+pressure\b/iu],
  ['保护反手', /保护|反手|\bpeel\b/iu],
  ['强开团', /开团|先手|\bhard\s+engage\b/iu],
];
const MAX_SECTIONS = 12;
const DAY_MS = 86_400_000;
const ROLE_NAMES = new Set(ROLES.map(([role]) => role));

const asText = value => typeof value === 'string' ? value : '';
const list = value => Array.isArray(value) ? value : [];
const unique = values => [...new Set(list(values))];
const finiteTime = time => Number.isFinite(time) && time >= 0 ? time : null;
const positiveId = id => Number.isSafeInteger(id) && id > 0;
const compact = (value, limit) => asText(value).replace(/\s+/gu, ' ').trim().slice(0, limit);
const postText = ({ title, description, tags }) => [title, description, ...list(tags)].join('\n');
const championIndex = data => new Map(list(data.champions).map(champion => [champion.id, champion]));
const purchasable = (item, map) => Boolean(item?.maps?.[map] && item.inStore && item.gold?.purchasable !== false);

export function normalizeTranscriptText(text) {
  return asText(text).normalize('NFKC').replace(/\r\n?/gu, '\n').replace(ASR_PATTERN, match => ASR_REPAIRS[match]);
}

export function detectTranscriptMode({ title, description, tags, text } = {}) {
  const combined = normalizeTranscriptText(`${postText({ title, description, tags })}\n${asText(text)}`);
  const hex = HEX_SIGNAL.test(combined);
  const rift = RIFT_SIGNAL.test(combined);
  if (hex && rift) return 'mixed';
  if (hex) return 'hex';
  return rift ? 'rift' : 'unknown';
}

// A patch in a spoken introduction applies to later builds. In a mixed video,
// a patch mentioned only in the Rift section belongs to that section.
export function transcriptHexPatch(post, spoken, sections, detectedMode) {
  const metadataPatch = detectTranscriptMode(post) === 'rift' && detectedMode === 'mixed'
    ? null : extractPatchMention(postText(post));
  if (metadataPatch) return metadataPatch;
  if (detectedMode !== 'mixed') return extractPatchMention(spoken);
  const intro = sections[0]?.text;
  return intro && detectTranscriptMode({ text: intro }) === 'unknown' && !STARTS_WITH_MARKER.test(intro)
    ? extractPatchMention(intro) : null;
}

export function splitTranscriptSections({ segments, text } = {}) {
  const sections = [];
  let chunks = [];
  let startSec = null;
  let endSec = null;

  function finishSection() {
    if (chunks.length) sections.push({ index: sections.length, startSec, endSec, text: chunks.join('\n') });
    chunks = [];
    startSec = null;
    endSec = null;
  }

  function append(value, start, end) {
    const chunk = value.trim();
    if (!chunk) return;
    chunks.push(chunk);
    startSec ??= start;
    if (end !== null) endSec = Math.max(endSec ?? end, end);
  }

  function addSegment(value, start, end) {
    if (!value.trim()) return;
    if (start !== null && endSec !== null && start - endSec >= 6) finishSection();
    if (sections.length >= MAX_SECTIONS) return;
    let offset = 0;
    for (const marker of value.matchAll(SECTION_MARKER)) {
      append(value.slice(offset, marker.index), start, end);
      finishSection();
      if (sections.length >= MAX_SECTIONS) return;
      offset = marker.index;
    }
    append(value.slice(offset), start, end);
  }

  for (const segment of list(segments)) {
    if (sections.length >= MAX_SECTIONS) break;
    const start = finiteTime(segment?.start);
    const end = finiteTime(segment?.end);
    addSegment(normalizeTranscriptText(segment?.text), start, end !== null && (start === null || end >= start) ? end : null);
  }
  if (!sections.length && !chunks.length) addSegment(normalizeTranscriptText(text), null, null);
  if (sections.length < MAX_SECTIONS) finishSection();
  return sections;
}

const transcriptIndexCache = new WeakMap();
function transcriptIndexSignature(data) {
  const champs = list(data.champions).map(c => [c?.id, c?.name, c?.title]);
  const augs = list(data.augments).map(a => [a?.id, a?.name, a?.key, hexCatalogDisabled(data, a)]);
  const items = [];
  for (const [id, item] of Object.entries(data.items ?? {})) {
    const m11 = purchasable(item, '11');
    const m12 = purchasable(item, '12');
    if (m11 || m12) items.push([id, item.id, item.name, m11, m12]);
  }
  return [champs, augs, items];
}

function compileTranscriptIndexes(data, index = null) {
  const items = Object.fromEntries(Object.entries(data.items ?? {}).filter(([, item]) => purchasable(item, '11'))
    .map(([id, item]) => [id, { ...item, maps: { '12': true } }]));
  // The community matcher supplies canonical names and aliases. Projecting the
  // item pool makes the same matcher apply those aliases to map 11.
  const hex = index ?? buildEntityIndex(data);
  // Include disabled names only in the speech matcher so verification can give a reason.
  const hasDisabled = list(data.augments).some(augment => hexCatalogDisabled(data, augment));
  const hexSpeech = hasDisabled ? buildEntityIndex({ ...data, augmentError: true }) : hex;
  return { hex, hexSpeech, rift: buildEntityIndex({ ...data, items }) };
}

export function buildTranscriptIndexes(data, index = null) {
  if (index?.hex && index?.rift) return index;
  if (index || !data || typeof data !== 'object') return compileTranscriptIndexes(data, index);
  return reuseUnchangedData(transcriptIndexCache, data, transcriptIndexSignature(data), () => compileTranscriptIndexes(data, null));
}

function timings(start, end) {
  const startSec = finiteTime(start);
  const endSec = finiteTime(end);
  return { startSec, endSec: endSec !== null && (startSec === null || endSec >= startSec) ? endSec : null };
}

export function makeTranscriptHexCandidate({
  post, hero, augmentIds, itemIds, patchMention = null, kind = 'combo', summary, excerpt, startSec, endSec, ingestedAt,
}, data) {
  const videoId = post.id ?? null;
  const ids = unique(augmentIds);
  const key = [...ids].sort((a, b) => a - b).join(',');
  const excerptText = compact(excerpt, 500);
  return {
    id: `${videoId ?? post.url ?? 'manual'}:${hero ?? 'unknown'}:${key}`,
    videoId, source: post.source ?? 'manual', url: post.url ?? null,
    title: normalizeTranscriptText(post.title).trim(), description: normalizeTranscriptText(post.description),
    tags: list(post.tags).map(normalizeTranscriptText).filter(Boolean), author: post.author ?? null,
    publishedAt: post.publishedAt ?? null, views: post.views ?? null, likes: post.likes ?? null,
    ingestedAt: ingestedAt ?? post.ingestedAt ?? new Date().toISOString(),
    mode: 'hex', hero, augmentIds: ids, itemIds: unique(itemIds), patchMention, kind,
    discoveredPatch: data.patch, excerpt: excerptText, summary: compact(summary, 240) || compact(excerptText, 240),
    ...timings(startSec, endSec), transcriptSource: post.transcriptSource ?? 'none',
  };
}

function checkTranscriptHexCandidates(candidates, data, { maxAgeDays = 35, now = Date.now() } = {}) {
  const roster = championIndex(data);
  const augments = new Map(list(data.augments).map(augment => [augment.id, augment]));
  const cutoff = now - maxAgeDays * DAY_MS;
  const accepted = [];
  const rejectedHex = [];

  for (const candidate of list(candidates)) {
    let reason;
    if (!roster.has(candidate?.hero) || candidate.mode !== 'hex') reason = 'invalid-entity';
    else if (list(candidate.augmentIds).some(id => hexCatalogDisabled(data, augments.get(id)))) reason = 'disabled-augment';
    else if ([candidate.patchMention?.normalized, candidate.discoveredPatch].some(patch => patch && patch !== data.patch)) reason = 'patch-mismatch';
    else if (Date.parse(candidate.publishedAt || candidate.ingestedAt) < cutoff) reason = 'stale';
    else if (list(candidate.augmentIds).some(id => !positiveId(id) || !augments.has(id)) ||
        list(candidate.itemIds).some(id => !positiveId(id) || !purchasable(data.items?.[id], '12'))) reason = 'invalid-entity';
    else if (!COMMUNITY_RADAR_SOURCES.includes(candidate.source) || !isAllowedCommunityUrl(candidate.url)) reason = 'unsupported-source';

    const play = reason ? null : verifyCommunityCandidate(candidate, data, { maxAgeDays, now });
    if (play) accepted.push({ candidate, play });
    else rejectedHex.push({ ...candidate, reason: reason ?? 'invalid-entity' });
  }
  return { accepted, rejectedHex };
}

export function verifyTranscriptHexCandidates(candidates, data, options = {}) {
  const { accepted, rejectedHex } = checkTranscriptHexCandidates(candidates, data, options);
  return { hexPlays: accepted.map(({ play }) => play), rejectedHex };
}

export function revalidateHexPlays(candidates, data, options = {}) {
  const { accepted, rejectedHex } = checkTranscriptHexCandidates(candidates, data, options);
  const valid = [];
  const downgraded = [];
  for (const { candidate, play } of accepted) {
    const reason = play.evidenceTier === 'conflict-warning' ? 'conflict-warning'
      : play.stats?.delta < 0 ? 'negative-delta' : null;
    if (reason) downgraded.push({ ...candidate, ...play, reason });
    else valid.push({ ...candidate, ...play });
  }
  return { patch: data.patch, valid, downgraded, rejected: rejectedHex };
}

export function captureRiftMechanicBaseline(heroes, data) {
  const roster = championIndex(data);
  return Object.fromEntries(unique(heroes).filter(id => roster.has(id)).sort()
    .map(id => [id, fingerprint(roster.get(id).mechanics ?? null)]));
}

function buildCurrentPairMap(data, filterHeroes = null) {
  const statistics = data.pairStatistics;
  const snapshots = statistics?.snapshots ?? (Array.isArray(statistics) ? [{ entries: statistics }] : [statistics]);
  const matching = new Map();
  let ordinal = 0;

  function collect(row, members, snapshot, entry = row) {
    const [left, right] = members;
    const patch = row.patch ?? snapshot.patch ?? data.patch;
    const { games, wins } = row;
    if (patch !== data.patch || !left || !right || left.champion === right.champion ||
        (filterHeroes && (!filterHeroes.has(left.champion) || !filterHeroes.has(right.champion))) || !positiveId(games)) return;
    const winRate = Number.isSafeInteger(wins) && wins >= 0 && wins <= games ? 100 * wins / games : row.winRate;
    if (!Number.isFinite(winRate) || winRate < 0 || winRate > 100) return;

    const pair = members.map(({ champion, role }) => ({ champion, role: ROLE_NAMES.has(role) ? role : null }));
    const a = left.champion, b = right.champion;
    const key = a < b ? `${a}:${b}` : `${b}:${a}`;
    const fetchedAt = entry.fetchedAt ?? null;
    const previous = matching.get(key);
    // Directional observations can overlap. Use a single current observation per champion pair.
    if (previous && (previous.row.games > games || (previous.row.games === games && (previous.row.fetchedAt ?? '') >= (fetchedAt ?? '')))) return;
    matching.set(key, {
      order: previous ? previous.order : ordinal++,
      row: {
        members: pair, games, winRate, patch, current: true,
        wins: Number.isSafeInteger(wins) && wins >= 0 && wins <= games ? wins : null,
        source: snapshot.source ?? null, region: snapshot.region ?? null, tier: snapshot.tier ?? null,
        sourceUrl: entry.sourceUrl ?? null, fetchedAt,
      },
    });
  }

  for (const snapshot of list(snapshots)) {
    if (!snapshot || (snapshot.patch && snapshot.patch !== data.patch)) continue;
    for (const entry of list(snapshot.entries ?? snapshot.pairs)) {
      if (!entry) continue;
      if (Array.isArray(entry.pairs)) {
        for (const pair of entry.pairs) {
          if (pair) collect(pair, [entry, pair], snapshot, entry);
        }
      } else {
        const members = entry.members ?? [entry.a, entry.b].map(champion => ({ champion }));
        collect(entry, list(members), snapshot);
      }
    }
  }
  return matching;
}

function clonePairStat(row) {
  return { ...row, members: row.members.map(m => ({ ...m })) };
}

function currentPairStats(heroes, data, preindexed = null) {
  if (heroes.length < 2) return null;
  if (preindexed) {
    const hits = [];
    for (let i = 0; i < heroes.length; i++) {
      for (let j = i + 1; j < heroes.length; j++) {
        const a = heroes[i], b = heroes[j];
        if (!a || !b || a === b) continue;
        const hit = preindexed.get(a < b ? `${a}:${b}` : `${b}:${a}`);
        if (hit) hits.push(hit);
      }
    }
    if (!hits.length) return null;
    if (hits.length > 1) hits.sort((a, b) => a.order - b.order);
    return hits.map(hit => clonePairStat(hit.row));
  }
  const matching = buildCurrentPairMap(data, new Set(heroes));
  return matching.size ? [...matching.values()].map(hit => hit.row) : null;
}

const pairWarning = stats => list(stats).some(pair => pair.games >= 100 && pair.winRate < 47);

function riftStance(stance, excerpt, summary) {
  if (stance === 'ally-combo' || stance === 'counterplay') return stance;
  return RIFT_COUNTERPLAY.test(normalizeTranscriptText(`${asText(excerpt)}\n${asText(summary)}`)) ? 'counterplay' : 'ally-combo';
}

function riftEvidenceBasis(record, { legacy = false } = {}) {
  if (record.transcriptSource === 'none' || record.evidenceBasis === 'title-only') return 'title-only';
  if (record.evidenceBasis === 'transcript' || finiteTime(record.startSec) !== null || finiteTime(record.endSec) !== null) {
    return 'transcript';
  }
  const excerpt = compact(normalizeTranscriptText(record.excerpt), 500);
  if (!excerpt) return 'title-only';
  const metadata = compact(normalizeTranscriptText(postText(record)), Infinity);
  if (metadata.includes(excerpt)) return 'title-only';
  // Legacy extractors either concatenated metadata or copied an ungrounded model summary into the excerpt.
  const title = compact(normalizeTranscriptText(record.title), Infinity);
  if (legacy && title && excerpt.startsWith(title + ' ')) return 'title-only';
  if (legacy && !record.transcriptSource && RIFT_SYNERGY.test(title) && !hasRiftTactic(excerpt) &&
      excerpt === compact(normalizeTranscriptText(record.summary), 500)) return 'title-only';
  return 'transcript';
}

export function makeTranscriptRiftCombo({
  post, heroes, roles, itemIds, tags, summary, excerpt, startSec, endSec, stance, evidenceBasis,
}, data) {
  const roster = championIndex(data);
  const distinctHeroes = unique(heroes);
  if (distinctHeroes.length < 2 || distinctHeroes.length > 3 || distinctHeroes.some(hero => !roster.has(hero))) return null;
  const pairStats = currentPairStats(distinctHeroes, data);
  const excerptText = compact(excerpt, 500);
  const evidenceTimes = timings(startSec, endSec);
  return {
    kind: distinctHeroes.length === 2 ? 'duo' : 'trio', heroes: distinctHeroes,
    stance: riftStance(stance, excerpt, summary),
    evidenceBasis: riftEvidenceBasis({ ...post, ...evidenceTimes, excerpt: excerptText, evidenceBasis }),
    roles: unique(roles).filter(role => ROLE_NAMES.has(role)),
    itemIds: unique(itemIds).filter(id => positiveId(id) && purchasable(data.items?.[id], '11')).slice(0, 6),
    tags: unique(list(tags).map(tag => compact(tag, 40)).filter(Boolean)).slice(0, 8),
    summary: compact(summary, 240) || compact(excerptText || post.title, 240), excerpt: excerptText,
    ...evidenceTimes, source: post.source ?? 'manual', url: post.url ?? null,
    title: normalizeTranscriptText(post.title).trim(), author: post.author ?? null, publishedAt: post.publishedAt ?? null,
    discoveredPatch: data.patch, mechanicBaseline: captureRiftMechanicBaseline(distinctHeroes, data),
    pairStats, pairWarning: pairWarning(pairStats),
  };
}

export function revalidateRiftCombos(combos, data) {
  const rows = list(combos);
  const roster = championIndex(data);
  const mechanicHashes = new Map();
  const mechanicHashFor = hero => {
    if (mechanicHashes.has(hero)) return mechanicHashes.get(hero);
    const digest = fingerprint(roster.get(hero).mechanics ?? null);
    mechanicHashes.set(hero, digest);
    return digest;
  };
  let neededHeroes = null;
  if (rows.length > 1) {
    neededHeroes = new Set();
    for (const combo of rows) for (const hero of list(combo?.heroes)) if (typeof hero === 'string') neededHeroes.add(hero);
  }
  const preindexedPairs = rows.length > 1 ? buildCurrentPairMap(data, neededHeroes) : null;
  const valid = [];
  const needsReview = [];
  for (const combo of rows) {
    const heroes = unique(combo?.heroes);
    const missingChampions = heroes.filter(hero => !roster.has(hero));
    const changedChampions = heroes.filter(hero => roster.has(hero) &&
      combo.mechanicBaseline?.[hero] !== mechanicHashFor(hero));
    const removedItems = unique(combo?.itemIds).filter(id => !positiveId(id) || !purchasable(data.items?.[id], '11'));
    const evidenceBasis = riftEvidenceBasis(combo ?? {}, { legacy: true });
    const reasons = [];
    if (evidenceBasis === 'title-only') reasons.push('title-only-cooccurrence');
    if (missingChampions.length) reasons.push('missing-champion');
    if (changedChampions.length) reasons.push('mechanics-changed');
    if (removedItems.length) reasons.push('removed-item');
    if (heroes.length < 2 || heroes.length > 3) reasons.push('invalid-combo');
    const pairStats = currentPairStats(heroes, data, preindexedPairs);
    const evidence = { ...combo, stance: riftStance(combo?.stance, combo?.excerpt, combo?.summary),
      evidenceBasis, pairStats, pairWarning: pairWarning(pairStats) };
    if (reasons.length) needsReview.push({ ...evidence, status: 'needs-review', changedChampions, missingChampions, removedItems, reasons });
    else valid.push({ ...evidence, status: 'valid', changedChampions, missingChampions, removedItems, reasons });
  }
  return {
    patch: data.patch, valid, needsReview,
    summary: { total: valid.length + needsReview.length, validCount: valid.length, needsReviewCount: needsReview.length },
  };
}

function matchingLabels(text, rules) {
  return rules.flatMap(([label, pattern]) => pattern.test(text) ? [label] : []);
}

function analysisFor(text, index, data) {
  const entities = extractCommunityEntities({ title: text }, index, data);
  // Shared search aliases such as "tm" match several heroes in the search UI.
  // A single ambiguous mention cannot supply both members of a spoken duo.
  const heroes = new Set();
  for (const term of entities.matchedTerms) {
    const ids = index.terms.get(term)?.hero?.ids;
    if (ids?.length === 1) heroes.add(ids[0]);
  }
  return { text, ...entities, heroes: [...heroes], hero: heroes.values().next().value ?? null,
    detectedMode: detectTranscriptMode({ text }) };
}

function hexContent(candidate) {
  return candidate.augmentIds.length || candidate.itemIds.length || candidate.kind === 'tier-list';
}

function isRiftSection(section) {
  return section.detectedMode === 'rift' ||
    (!section.augmentIds.length && section.heroes.length >= 2 && RIFT_SYNERGY.test(section.text));
}

function hasRiftTactic(text) {
  return RIFT_TACTIC_ACTION.test(text) && (RIFT_TACTIC_LINK.test(text) || RIFT_COUNTERPLAY.test(text));
}

export function findRiftEvidenceSection(sections, heroes, post, data, index, preferred) {
  const metadataHeroes = analysisFor(postText(post), index, data).heroes;
  const supports = section => {
    const local = analysisFor(section.text, index, data);
    if (local.detectedMode === 'hex' || local.augmentIds.length) return false;
    if (heroes.every(hero => local.heroes.includes(hero))) return true;
    return hasRiftTactic(local.text) && local.heroes.every(hero => heroes.includes(hero)) &&
      heroes.every(hero => local.heroes.includes(hero) || metadataHeroes.includes(hero));
  };
  if (preferred && supports(preferred)) return preferred;
  const matches = sections.filter(section => section !== preferred && supports(section));
  return matches.length === 1 ? matches[0] : null;
}

export function extractPlaystylesFromTranscript({
  post = {}, transcript = '', segments = [], data, index = null, mode = 'auto', clock = () => new Date().toISOString(),
}) {
  const normalizedPost = {
    ...post, title: normalizeTranscriptText(post.title), description: normalizeTranscriptText(post.description),
    tags: list(post.tags).map(normalizeTranscriptText).filter(Boolean),
  };
  const metadata = postText(normalizedPost);
  const timedSpeech = list(segments).map(segment => normalizeTranscriptText(segment?.text)).join('\n').trim();
  const plainSpeech = normalizeTranscriptText(transcript).trim();
  const spoken = timedSpeech && plainSpeech && plainSpeech !== timedSpeech
    ? `${plainSpeech}\n${timedSpeech}` : plainSpeech || timedSpeech;
  const combined = `${metadata}\n${spoken}`;
  const detectedMode = detectTranscriptMode({ ...normalizedPost, text: spoken });
  const result = { mode: detectedMode, hexCandidates: [], hexPlays: [], rejectedHex: [], riftCombos: [] };
  if (isTftOrNoise(combined)) return result;

  const sections = splitTranscriptSections({ segments, text: spoken });
  const indexes = buildTranscriptIndexes(data, index);
  if (mode !== 'rift') {
    const hexIndex = indexes.hexSpeech ?? indexes.hex;
    const full = analysisFor(combined, hexIndex, data);
    const trackEligible = mode === 'hex' || detectedMode === 'hex' || detectedMode === 'mixed' || full.mode === 'hex';
    if (trackEligible) {
      const ingestedAt = clock();
      const now = Date.parse(ingestedAt);
      const seen = new Set();
      const title = analysisFor(normalizedPost.title, hexIndex, data);
      const titleHero = title.heroes.length === 1 ? title.hero : null;
      const singleHero = titleHero ?? (full.heroes.length === 1 ? full.hero : null);
      const explicitPlaylist = sections.slice(1).some(section => STARTS_WITH_MARKER.test(section.text));
      const analyzed = sections.length > 1 || detectedMode === 'mixed' ? sections.map(section => ({
        section, entities: analysisFor(section.text, hexIndex, data),
      })) : [];
      const distinctRiftSection = detectedMode === 'mixed' && analyzed.some(({ entities }) =>
        isRiftSection(entities) && !entities.augmentIds.length);
      const localSections = analyzed.filter(({ entities }) => hexContent(entities) &&
        (mode === 'hex' && !distinctRiftSection || !isRiftSection(entities) || entities.augmentIds.length));
      const sectionHeroes = new Set(localSections.filter(({ entities }) => entities.heroes.length === 1)
        .map(({ entities }) => entities.hero));
      const focusedTitleHero = sectionHeroes.size <= 1 ? titleHero : null;
      const scoped = sections.length > 1 && (explicitPlaylist || distinctRiftSection || !singleHero || sectionHeroes.size > 1);
      const riftTitle = detectedMode === 'mixed' && title.detectedMode === 'rift';
      const videoPatch = transcriptHexPatch(normalizedPost, spoken, sections, detectedMode);
      const addHex = (entities, section, hero) => {
        if (!hero || !hexContent(entities)) return;
        const candidate = makeTranscriptHexCandidate({
          ...entities, ...section, post: normalizedPost, hero, excerpt: section.text || spoken || metadata,
          patchMention: entities.patchMention ?? videoPatch, ingestedAt,
        }, data);
        if (seen.has(candidate.id)) return;
        seen.add(candidate.id);
        result.hexCandidates.push(candidate);
      };

      if (scoped || riftTitle) for (const { section, entities } of localSections) {
        const inheritedHero = riftTitle || sectionHeroes.size > 1 ? null : singleHero;
        let hero = entities.hero ?? inheritedHero;
        if (entities.heroes.length > 1) hero = entities.heroes.includes(focusedTitleHero) ? focusedTitleHero : null;
        addHex(entities, section, hero);
      }
      if (!result.hexCandidates.length && (!explicitPlaylist || focusedTitleHero) && !riftTitle && !(scoped && distinctRiftSection) &&
          (mode === 'hex' || full.augmentIds.length || !isRiftSection(full))) {
        addHex(full, { startSec: sections[0]?.startSec, endSec: sections.at(-1)?.endSec }, singleHero);
      }
      Object.assign(result, verifyTranscriptHexCandidates(result.hexCandidates, data, { now }));
    }
  }

  if (mode !== 'hex') {
    const seen = new Set();
    const addRift = (local, section, evidenceBasis) => {
      if (local.heroes.length < 2 || local.heroes.length > 3) return;
      const eligible = mode === 'rift' || (local.detectedMode !== 'hex' && !local.augmentIds.length &&
        (detectedMode === 'rift' || detectedMode === 'mixed' || local.detectedMode === 'rift' ||
         RIFT_SYNERGY.test(local.text) || RIFT_COUNTERPLAY.test(local.text) ||
         (evidenceBasis === 'transcript' && hasRiftTactic(section.text))));
      if (!eligible) return;
      const key = [...local.heroes].sort().join(':');
      if (seen.has(key)) return;
      seen.add(key);
      const combo = makeTranscriptRiftCombo({
        post: normalizedPost, heroes: local.heroes, itemIds: local.itemIds,
        roles: matchingLabels(local.text, ROLES), tags: matchingLabels(local.text, SYNERGY_TAGS),
        excerpt: section.text || local.text, startSec: section.startSec, endSec: section.endSec, evidenceBasis,
      }, data);
      if (combo) result.riftCombos.push(combo);
    };

    const analyzed = sections.map(section => ({ section, local: analysisFor(section.text, indexes.rift, data) }));
    for (const { section, local } of analyzed) addRift(local, section, 'transcript');
    if (!result.riftCombos.length && analyzed.length) {
      const titleHeroes = analysisFor(normalizedPost.title, indexes.rift, data).heroes;
      if (titleHeroes.length >= 2 && titleHeroes.length <= 3) {
        const teaching = analyzed.filter(({ local }) => local.detectedMode !== 'hex' && !local.augmentIds.length &&
          local.heroes.every(hero => titleHeroes.includes(hero)) && hasRiftTactic(local.text));
        if (teaching.length === 1) {
          const { section } = teaching[0];
          const local = analysisFor(`${normalizedPost.title}\n${section.text}`, indexes.rift, data);
          addRift(local, section, 'transcript');
        }
      }
    }
    if (!result.riftCombos.length) {
      const fallback = sections.length <= 1 ? combined : metadata;
      addRift(analysisFor(fallback, indexes.rift, data), {}, 'title-only');
    }
  }
  return result;
}
