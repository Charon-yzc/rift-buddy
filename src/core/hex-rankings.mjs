import {validHexAugmentStats} from './hex-pool-evidence.mjs';
import {reuseUnchangedData} from './content-fingerprint.mjs';

export const HEX_RANKINGS_RARITIES = Object.freeze(['Prismatic', 'Gold', 'Silver']);

const MAX_HEROES = 1000;
const MAX_AUGMENT_ID = 100000;
const MAX_ROW_GAMES = 1e9;
const MAX_COMBOS = 60;
const provider = 'Mayhem:Meta';
const PAYLOAD_KEYS = ['schema', 'kind', 'provider', 'patch', 'publishedAt', 'sequence', 'coverage', 'champions', 'augments', 'combos'];
const COVERAGE_KEYS = ['heroesWithStats', 'totalHeroes'];
const COMBO_KEYS = ['a', 'b', 'winRate', 'delta', 'pickRate'];
const GLOBAL_COMBO_KEYS = ['champion', ...COMBO_KEYS];
const CHAMPION_ROW_KEYS = ['champion', 'sampleGames', 'winRate', 'confidence', 'tier', 'topAugments', 'topCombos'];
const TOP_AUGMENT_KEYS = ['id', 'rarity', 'winRate', 'delta', 'pickRate', 'games'];
const AUGMENT_ROW_KEYS = ['id', 'totalGames', 'heroCount', 'winRate', 'avgDelta', 'avgPickRate', 'confidence', 'topChampions'];
const TOP_CHAMPION_KEYS = ['champion', 'winRate', 'delta', 'games'];
const signedRankingCache = new WeakMap();
const derivedRankingCache = new WeakMap();

const round = value => Math.round(value * 100) / 100 || 0;
const percent = value => round(Math.max(0, Math.min(100, value)));
const byName = (a, b) => (a > b) - (a < b);
const lowLast = (a, b) => Number(a.confidence === 'low') - Number(b.confidence === 'low');
const compareChampions = (a, b) => lowLast(a, b) || b.winRate - a.winRate ||
  b.sampleGames - a.sampleGames || byName(a.champion, b.champion);
const compareAugments = (a, b) => lowLast(a, b) || b.winRate - a.winRate ||
  b.avgDelta - a.avgDelta || b.totalGames - a.totalGames || a.id - b.id;
const compareCombos = (a, b) => b.winRate - a.winRate || b.delta - a.delta ||
  b.pickRate - a.pickRate || byName(a.champion, b.champion) || a.a - b.a || a.b - b.b;
const compareTopAugments = (a, b) => b.delta - a.delta || b.games - a.games || a.id - b.id;
const compareTopChampions = (a, b) => b.winRate - a.winRate || b.delta - a.delta ||
  b.games - a.games || byName(a.champion, b.champion);
const championConfidence = games => games >= 50000 ? 'high' : games >= 10000 ? 'medium' : 'low';
const augmentConfidence = games => games >= 20000 ? 'high' : games >= 4000 ? 'medium' : 'low';
const tierFor = (index, count) => index < Math.ceil(count * 0.15) ? 'T1' :
  index < Math.ceil(count * 0.40) ? 'T2' : index < Math.ceil(count * 0.75) ? 'T3' : 'T4';
const catalogRarity = ({rarity}) => typeof rarity === 'string' ? rarity.replace(/^k/, '') : null;

function withSamplePreference(compare, tieBreak) {
  return (a, b) => {
    const preferred = Number(b.games >= 50) - Number(a.games >= 50);
    return preferred || (a.games >= 50 ? compare(a, b) : b.games - a.games || tieBreak(a, b));
  };
}

const topAugmentOrder = withSamplePreference(compareTopAugments, (a, b) => a.id - b.id);
const topChampionOrder = withSamplePreference(compareTopChampions, (a, b) => byName(a.champion, b.champion));

export function buildHexRankings({game, hexBuilds, publishedAt, sequence = 1}) {
  const catalog = new Map(game.augments.map(augment => [augment.id, augment]));
  const champions = [], combos = [], augmentRows = new Map();
  let heroesWithStats = 0;
  for (const {id: champion} of game.champions) {
    const stats = validHexAugmentStats(hexBuilds?.[champion]?.augmentStats, champion, game.patch);
    if (!stats) continue;
    heroesWithStats++;

    const heroCombos = (stats.combos ?? []).filter(({a, b}) => catalog.has(a) && catalog.has(b))
      .sort(compareCombos);
    for (const combo of heroCombos) combos.push({champion, ...combo});

    let sampleGames = 0, weightedBaseline = 0;
    const topAugments = [];
    for (const {id, rarity, withheld, games, winRate, baselineWinRate, pickRate} of stats.rows) {
      if (withheld || games <= 0 || winRate === null || baselineWinRate === null) continue;
      sampleGames += games;
      weightedBaseline += baselineWinRate * games;
      if (!catalog.has(id)) continue;

      const delta = winRate - baselineWinRate;
      topAugments.push({id, rarity, winRate, delta: round(delta), pickRate, games});
      if (!augmentRows.has(id)) augmentRows.set(id, []);
      augmentRows.get(id).push({champion, rarity, winRate, delta, pickRate, games});
    }
    if (!sampleGames) continue;
    champions.push({champion, sampleGames, winRate: percent(weightedBaseline / sampleGames),
      confidence: championConfidence(sampleGames), tier: null,
      topAugments: topAugments.sort(topAugmentOrder).slice(0, 3), topCombos: heroCombos.slice(0, 2)});
  }
  if (!heroesWithStats) return null;

  champions.sort(compareChampions);
  let rankedCount = 0;
  for (let i = 0; i < champions.length; i++) if (champions[i].confidence !== 'low') rankedCount++;
  for (let i = 0; i < rankedCount; i++) champions[i].tier = tierFor(i, rankedCount);

  const augments = {Prismatic: [], Gold: [], Silver: []};
  for (const [id, rows] of augmentRows) {
    let totalGames = 0, weightedWins = 0, weightedDelta = 0, pickRates = 0;
    const topChampions = new Array(rows.length);
    for (let i = 0; i < rows.length; i++) {
      const {champion, games, winRate, delta, pickRate} = rows[i];
      totalGames += games;
      weightedWins += games * winRate;
      weightedDelta += games * delta;
      pickRates += pickRate;
      topChampions[i] = {champion, winRate, delta: round(delta), games};
    }
    topChampions.sort(topChampionOrder);
    if (topChampions.length > 5) topChampions.length = 5;
    const rarity = catalogRarity(catalog.get(id));
    const group = HEX_RANKINGS_RARITIES.includes(rarity) ? rarity : rows[0].rarity;
    augments[group].push({id, totalGames, heroCount: rows.length, winRate: percent(weightedWins / totalGames),
      avgDelta: round(weightedDelta / totalGames), avgPickRate: percent(pickRates / rows.length),
      confidence: augmentConfidence(totalGames), topChampions});
  }
  for (const rows of Object.values(augments)) rows.sort(compareAugments);
  return {schema: 1, kind: 'hex-rankings', provider, patch: game.patch, publishedAt, sequence,
    coverage: {heroesWithStats, totalHeroes: game.champions.length}, champions, augments,
    combos: combos.sort(compareCombos).slice(0, MAX_COMBOS)};
}

function exact(value, keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  for (let i = 0; i < keys.length; i++) if (!Object.hasOwn(value, keys[i])) return false;
  return Object.keys(value).length === keys.length;
}
const integer = (value, min, max) => Number.isSafeInteger(value) && value >= min && value <= max;
const rate = (value, min = 0) => Number.isFinite(value) && value >= min && value <= 100;
const validTimestamp = value => typeof value === 'string' &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value) &&
  Number.isFinite(Date.parse(value));
const invalid = field => Error(`Invalid Hex rankings ${field}`);

function checkList(rows, {max, valid, compare, key, seen = new Set(), field}) {
  if (!Array.isArray(rows) || rows.length > max) throw invalid(`${field} size`);
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (!valid(row)) throw invalid(`${field} row`);
    const identity = key(row);
    if (seen.has(identity)) throw invalid(`${field} duplicate`);
    if (i > 0 && compare(rows[i - 1], row) > 0) throw invalid(`${field} order`);
    seen.add(identity);
  }
}

export function validateHexRankings(payload, game) {
  if (!exact(payload, PAYLOAD_KEYS) || payload.schema !== 1 || payload.kind !== 'hex-rankings' ||
    payload.provider !== provider || typeof payload.patch !== 'string' || !/^[1-9]\d{0,2}\.[1-9]\d{0,2}$/.test(payload.patch) ||
    !validTimestamp(payload.publishedAt) || !integer(payload.sequence, 1, Number.MAX_SAFE_INTEGER)) {
    throw invalid('metadata');
  }
  if (game && payload.patch !== game.patch) throw invalid('patch mismatch');

  const {coverage, champions, augments, combos} = payload;
  if (!exact(coverage, COVERAGE_KEYS) || !integer(coverage.totalHeroes, 1, MAX_HEROES) ||
    !integer(coverage.heroesWithStats, 1, coverage.totalHeroes) ||
    (game && coverage.totalHeroes !== game.champions.length)) throw invalid('coverage');

  const roster = game && new Set(game.champions.map(({id}) => id));
  const catalog = game && new Map(game.augments.map(augment => [augment.id, augment]));
  const validChampion = id => typeof id === 'string' && /^[A-Za-z][A-Za-z0-9]{0,49}$/.test(id) && (!roster || roster.has(id));
  const validAugment = id => integer(id, 1, MAX_AUGMENT_ID) && (!catalog || catalog.has(id));
  const validCombo = row => validAugment(row.a) && validAugment(row.b) && row.a < row.b &&
    rate(row.winRate) && rate(row.delta, -100) && rate(row.pickRate);
  const comboKey = row => `${row.a}:${row.b}`;
  const rankedChampions = new Set();
  checkList(champions, {max: coverage.heroesWithStats, compare: compareChampions, key: row => row.champion,
    seen: rankedChampions, field: 'champions', valid: row =>
      exact(row, CHAMPION_ROW_KEYS) &&
      validChampion(row.champion) && integer(row.sampleGames, 1, 400 * MAX_ROW_GAMES) && rate(row.winRate) &&
      row.confidence === championConfidence(row.sampleGames)});
  let rankedCount = 0;
  for (let i = 0; i < champions.length; i++) if (champions[i].confidence !== 'low') rankedCount++;
  for (let index = 0; index < champions.length; index++) {
    const row = champions[index];
    if (row.tier !== (index < rankedCount ? tierFor(index, rankedCount) : null)) throw invalid('champion tier');
    checkList(row.topAugments, {max: 3, compare: topAugmentOrder, key: item => item.id, field: 'top augments',
      valid: item => exact(item, TOP_AUGMENT_KEYS) &&
        validAugment(item.id) && HEX_RANKINGS_RARITIES.includes(item.rarity) && rate(item.winRate) &&
        rate(item.delta, -100) && rate(item.pickRate) && integer(item.games, 1, Math.min(row.sampleGames, MAX_ROW_GAMES))});
    checkList(row.topCombos, {max: 2, compare: compareCombos, key: comboKey, field: 'champion combos',
      valid: item => exact(item, COMBO_KEYS) && validCombo(item)});
  }

  if (!exact(augments, HEX_RANKINGS_RARITIES)) throw invalid('augment groups');
  const seenAugments = new Set();
  for (const rarity of HEX_RANKINGS_RARITIES) {
    const rows = augments[rarity];
    checkList(rows, {max: catalog?.size ?? MAX_AUGMENT_ID, compare: compareAugments, key: row => row.id,
      seen: seenAugments, field: `${rarity} augments`, valid: row => {
        if (!exact(row, AUGMENT_ROW_KEYS) || !validAugment(row.id)) return false;
        const expectedRarity = catalog && catalogRarity(catalog.get(row.id));
        return (!HEX_RANKINGS_RARITIES.includes(expectedRarity) || rarity === expectedRarity) &&
          integer(row.heroCount, 1, champions.length) && integer(row.totalGames, row.heroCount, row.heroCount * MAX_ROW_GAMES) &&
          rate(row.winRate) && rate(row.avgDelta, -100) && rate(row.avgPickRate) && row.confidence === augmentConfidence(row.totalGames);
      }});
    for (const row of rows) {
      const count = Math.min(5, row.heroCount);
      checkList(row.topChampions, {max: count, compare: topChampionOrder, key: item => item.champion,
        field: 'top champions', valid: item => exact(item, TOP_CHAMPION_KEYS) &&
          rankedChampions.has(item.champion) && rate(item.winRate) && rate(item.delta, -100) &&
          integer(item.games, 1, Math.min(row.totalGames, MAX_ROW_GAMES))});
      if (row.topChampions.length !== count) throw invalid('top champions size');
    }
  }

  checkList(combos, {max: Math.min(MAX_COMBOS, coverage.heroesWithStats * 64), compare: compareCombos,
    key: row => `${row.champion}:${comboKey(row)}`, field: 'global combos',
    valid: row => exact(row, GLOBAL_COMBO_KEYS) && validChampion(row.champion) && validCombo(row)});
  return payload;
}

function sameCatalogMeta(entry, data) {
  const champs = data.champions, augs = data.augments;
  if (!Array.isArray(champs) || !Array.isArray(augs)) return false;
  if (entry.champIds.length !== champs.length || entry.augIds.length !== augs.length) return false;
  for (let i = 0; i < champs.length; i++) if (entry.champIds[i] !== champs[i]?.id) return false;
  for (let i = 0; i < augs.length; i++) if (entry.augIds[i] !== augs[i]?.id || entry.augRarities[i] !== augs[i]?.rarity) return false;
  return true;
}

export function deriveLocalHexRankings(data) {
  if (!data) return null;
  if (data.hexRankings?.patch === data.patch) {
    const rankings = data.hexRankings;
    const cached = signedRankingCache.get(rankings);
    if (
      cached &&
      cached.patch === data.patch &&
      cached.sequence === rankings.sequence &&
      cached.publishedAt === rankings.publishedAt &&
      cached.champions === rankings.champions &&
      cached.champLen === rankings.champions?.length &&
      cached.augments === rankings.augments &&
      cached.combos === rankings.combos &&
      cached.comboLen === rankings.combos?.length &&
      sameCatalogMeta(cached, data)
    ) {
      return cached.result;
    }
    const result = validateHexRankings(rankings, data);
    if (Array.isArray(data.champions) && Array.isArray(data.augments)) {
      signedRankingCache.set(rankings, {
        patch: data.patch,
        sequence: rankings.sequence,
        publishedAt: rankings.publishedAt,
        champions: rankings.champions,
        champLen: rankings.champions?.length,
        augments: rankings.augments,
        combos: rankings.combos,
        comboLen: rankings.combos?.length,
        champIds: data.champions.map(c => c?.id),
        augIds: data.augments.map(a => a?.id),
        augRarities: data.augments.map(a => a?.rarity),
        result,
      });
    }
    return result;
  }
  const publishedAt = data.checkedAt || data.fetchedAt;
  if (!data.hexBuilds || !validTimestamp(publishedAt)) return null;
  const hexBuilds = data.hexBuilds;
  const cached = derivedRankingCache.get(hexBuilds);
  if (
    cached &&
    cached.patch === data.patch &&
    cached.publishedAt === publishedAt &&
    sameCatalogMeta(cached, data) &&
    cached.statsRefs.every((ref, i) => {
      const heroId = cached.champIds[i];
      const cur = hexBuilds[heroId]?.augmentStats ?? null;
      return cur === ref && (cur === null || (cur.patch === cached.statsPatches[i] && cur.rows === cached.rowsRefs[i] && cur.rows?.length === cached.rowsLens[i] && cur.combos === cached.combosRefs[i] && (cur.combos?.length ?? 0) === cached.combosLens[i]));
    })
  ) {
    return cached.result;
  }
  const payload = buildHexRankings({game: data, hexBuilds, publishedAt});
  const result = payload && {...validateHexRankings(payload, data), localDerived: true};
  if (Array.isArray(data.champions) && Array.isArray(data.augments)) {
    const champIds = data.champions.map(c => c?.id);
    const statsRefs = champIds.map(id => hexBuilds[id]?.augmentStats ?? null);
    derivedRankingCache.set(hexBuilds, {
      patch: data.patch,
      publishedAt,
      champIds,
      augIds: data.augments.map(a => a?.id),
      augRarities: data.augments.map(a => a?.rarity),
      statsRefs,
      statsPatches: statsRefs.map(s => s?.patch),
      rowsRefs: statsRefs.map(s => s?.rows),
      rowsLens: statsRefs.map(s => s?.rows?.length),
      combosRefs: statsRefs.map(s => s?.combos),
      combosLens: statsRefs.map(s => s?.combos?.length ?? 0),
      result,
    });
  }
  return result;
}
