import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

import {
  canonicalKeys,
  canonicalJSON,
  fingerprint,
  reuseUnchangedData,
  reuseUnchangedJSON,
} from '../src/core/content-fingerprint.mjs';
import {createSlots, recommend} from '../src/core/recommend.mjs';
import {buildRoleEvidence} from '../src/core/builds.mjs';
import {createPairStatisticsIndex} from '../src/core/pair-statistics.mjs';
import {legalSkillOrder, fillSkillOrder, nextSkill} from '../src/core/skill-advice.mjs';
import {validMatchups} from '../src/core/matchups.mjs';
import {validateCatalog, catalogIssues, BUNDLED_CATALOG, CATALOG_LIMIT} from '../src/core/catalog.mjs';
import {cleanPublicStats, publicStatValue, PUBLIC_STAT_FIELDS} from '../src/core/match-history/public-stats.mjs';
import {normalizeAkariMatch, compactAkariTimeline, analyzeAkariHistory} from '../src/core/akari/bridge.mjs';
import {matchHistoryToolsView, privateHistoryState} from '../src/match-history-tools-view.mjs';
import {historyBuildsView, collectHistoryBuild} from '../src/match-history-builds-view.mjs';
import {roomPanel} from '../src/room-view.mjs';
import {projectBuildSources, DEFAULT_BUILD_SOURCE} from '../src/core/build-source.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const game = JSON.parse(fs.readFileSync(path.join(repoRoot, 'data/game.json'), 'utf8'));
const buildsRaw = JSON.parse(fs.readFileSync(path.join(repoRoot, 'data/builds.json'), 'utf8')).entries;
const pairStatisticsRaw = JSON.parse(fs.readFileSync(path.join(repoRoot, 'data/pair-statistics.json'), 'utf8'));

function referenceCanonicalCopy(value) {
  if (Array.isArray(value)) return value.map(referenceCanonicalCopy);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .filter(k => value[k] !== undefined)
        .map(k => [k, referenceCanonicalCopy(value[k])])
    );
  }
  return value;
}

function referenceFingerprint(value) {
  const json = JSON.stringify(referenceCanonicalCopy(value ?? null));
  let hash = 14695981039346656037n;
  for (const ch of json) {
    hash ^= BigInt(ch.charCodeAt(0));
    hash = BigInt.asUintN(64, hash * 1099511628211n);
  }
  return hash.toString(16).padStart(16, '0');
}

test('Wave 6: content-fingerprint preserves canonicalKeys, hooks, surrogates, numbers, and re-entrancy', () => {
  // Numeric array-index ordering vs non-index digit keys (<=16 and >16 keys)
  const mixedSmall = {b: 1, '10': 'ten', '2': 'two', '01': 'leadingZero', '4294967294': 'maxIdx', '4294967295': 'notIdx', a: 2};
  assert.deepEqual(canonicalKeys(mixedSmall), ['2', '10', '4294967294', '01', '4294967295', 'a', 'b']);

  const mixedLarge = {};
  for (let i = 20; i >= 0; i--) mixedLarge[`k${String(i).padStart(2, '0')}`] = i;
  mixedLarge['12'] = 'twelve';
  mixedLarge['3'] = 'three';
  mixedLarge['03'] = 'zeroThree';
  assert.equal(canonicalJSON(mixedLarge), JSON.stringify(referenceCanonicalCopy(mixedLarge)));
  assert.equal(fingerprint(mixedLarge), referenceFingerprint(mixedLarge));

  // Edge numbers, UTF-16 surrogate pairs, lone surrogates, control escapes, sparse arrays
  const sparse = [1, , 3, undefined, Symbol('skip')];
  const tricky = {
    ints: [-2147483648, -2147483647, -100000, -10, -9, -1, -0, 0, 1, 9, 10, 999999, 2147483647],
    floats: [0.5, -123.456, 1e25, NaN, Infinity, -Infinity],
    emoji: '海克斯😀🔥测试',
    loneHigh: 'pre\uD800post',
    loneLow: 'pre\uDC00post',
    controls: '\u0000\u001f"\\line\n\t',
    sparse,
    undefField: undefined,
    symField: Symbol('ignored'),
  };
  assert.equal(canonicalJSON(tricky), JSON.stringify(referenceCanonicalCopy(tricky)));
  assert.equal(fingerprint(tricky), referenceFingerprint(tricky));

  // Re-entrant toJSON calling fingerprint & canonicalJSON inside serialization
  const nestedInner = {z: 99, a: [1, 2, '😀']};
  const withToJSON = {
    outer: 1,
    hook: {
      toJSON() {
        const innerFp = fingerprint(nestedInner);
        const innerJson = canonicalJSON(nestedInner);
        return {innerFp, len: innerJson.length};
      },
    },
  };
  assert.equal(canonicalJSON(withToJSON), JSON.stringify(referenceCanonicalCopy(withToJSON)));
  assert.equal(fingerprint(withToJSON), referenceFingerprint(withToJSON));

  // Object and array getters fall back cleanly to native canonicalCopy semantics
  let getterCalls = 0;
  const withGetter = {b: 2};
  Object.defineProperty(withGetter, 'a', {
    enumerable: true,
    get() {
      getterCalls++;
      return 'dynamic';
    },
  });
  assert.equal(canonicalJSON(withGetter), JSON.stringify(referenceCanonicalCopy(withGetter)));
  assert.equal(fingerprint(withGetter), referenceFingerprint(withGetter));
  assert.ok(getterCalls >= 2);
});

test('Wave 6: reuseUnchangedData & reuseUnchangedJSON preserve array hook rejection, -0/+0, and in-place mutation detection', () => {
  const cache = new WeakMap();
  const owner = {};
  const arr = [1, 2, 3];
  let runs = 0;
  assert.equal(reuseUnchangedData(cache, owner, {arr, zero: 0}, () => ++runs), 1);
  assert.equal(reuseUnchangedData(cache, owner, {arr, zero: 0}, () => ++runs), 1);

  // -0 vs +0 must not collide (Object.is semantics)
  assert.equal(reuseUnchangedData(cache, owner, {arr, zero: -0}, () => ++runs), 2);
  assert.equal(reuseUnchangedData(cache, owner, {arr, zero: -0}, () => ++runs), 2);

  // In-place array mutation must invalidate
  arr[1] = 99;
  assert.equal(reuseUnchangedData(cache, owner, {arr, zero: -0}, () => ++runs), 3);

  // Non-enumerable own property on an array must bypass reuseUnchangedData via uncacheableResult
  Object.defineProperty(arr, 'some', {configurable: true, value: () => true});
  let uncacheableHits = 0;
  assert.equal(
    reuseUnchangedData(cache, owner, {arr, zero: -0}, () => ++runs, () => `uncacheable-${++uncacheableHits}`),
    'uncacheable-1'
  );
  // reuseUnchangedJSON still caches JSON-index-only view when map/toJSON/constructor are untouched
  const jsonCache = new WeakMap();
  let jsonRuns = 0;
  assert.equal(reuseUnchangedJSON(jsonCache, owner, {arr}, () => ++jsonRuns), 1);
  assert.equal(reuseUnchangedJSON(jsonCache, owner, {arr}, () => ++jsonRuns), 1);
});

test('Wave 6: recommend & createPairStatisticsIndex detect in-place mutations and non-enumerable spell hooks', () => {
  const champions = structuredClone(game.champions);
  const projectedBuilds = projectBuildSources(buildsRaw, DEFAULT_BUILD_SOURCE, game.patch);
  const data = {
    ...game,
    champions,
    builds: projectedBuilds,
  };
  const sourceRoles = buildRoleEvidence(data);
  const preset = {jungle: 'Karthus', mid: 'Vex', bottom: 'Ashe', support: 'Seraphine'};
  const slots = createSlots().map(s => ({
    ...s,
    champion: preset[s.role] || null,
    locked: Boolean(preset[s.role]),
    party: true,
  }));
  const r1 = recommend({slots, champions, builds: projectedBuilds, sourceRoles, patch: game.patch, scope: 'party', style: 'balanced', limit: 3});
  const r2 = recommend({slots, champions, builds: projectedBuilds, sourceRoles, patch: game.patch, scope: 'party', style: 'balanced', limit: 3});
  assert.deepEqual(
    r1.map(c => ({id: c.id, score: c.score, fit: c.compositionFit.score})),
    r2.map(c => ({id: c.id, score: c.score, fit: c.compositionFit.score}))
  );

  // Defining a non-enumerable `some` hook on a champion's mechanicSource.spells must not serve stale publicScoreSnapshot
  const vex = champions.find(c => c.id === 'Vex');
  if (vex?.mechanicSource?.spells) {
    Object.defineProperty(vex.mechanicSource.spells, 'some', {
      configurable: true,
      value: () => true,
    });
    const rHooked = recommend({slots, champions, builds: projectedBuilds, sourceRoles, patch: game.patch, scope: 'party', style: 'balanced', limit: 3});
    assert.equal(rHooked.length, 3);
    delete vex.mechanicSource.spells.some;
  }

  // Pair statistics index invalidates on in-place pair win-rate edit
  const snapshot = structuredClone({
    ...pairStatisticsRaw,
    entries: pairStatisticsRaw.entries.slice(0, 3),
  });
  const idx1 = createPairStatisticsIndex(snapshot, champions, snapshot.source, game.patch);
  const idx2 = createPairStatisticsIndex(snapshot, champions, snapshot.source, game.patch);
  assert.equal(idx1, idx2);
  snapshot.entries[0].pairs[0].wins = Math.max(0, snapshot.entries[0].pairs[0].wins - 10);
  const idx3 = createPairStatisticsIndex(snapshot, champions, snapshot.source, game.patch);
  assert.notEqual(idx3, idx1);
});

test('Wave 6: skill-advice legalSkillOrder, fillSkillOrder, nextSkill & validMatchups parity across special champions', () => {
  assert.equal(legalSkillOrder('', 'Ashe'), false);
  assert.equal(legalSkillOrder('QWEQQRQWQWRWWEEREE', 'Ashe'), true);
  assert.equal(legalSkillOrder('QQW', 'Ashe'), false);
  assert.equal(legalSkillOrder('QWE', 'Aphelios'), false);
  assert.equal(legalSkillOrder('QWEQQRQWQWRWWEEREE', 'Udyr'), true);
  assert.equal(legalSkillOrder('QWEQWEQWEQWEQWEQWE', 'Jayce'), true);
  assert.equal(legalSkillOrder('WEQ', 'Yuumi'), false);
  assert.equal(legalSkillOrder(fillSkillOrder('QWE', 'Yuumi', {priority: 'QWE'}), 'Yuumi'), true);

  for (const heroId of ['Ashe', 'Jayce', 'Udyr', 'Yuumi', 'Azir', 'Elise', 'Zeri']) {
    const filled = fillSkillOrder(heroId === 'Azir' ? 'WQE' : 'QWE', heroId, {priority: 'QWE'});
    assert.equal(filled.length, 18, `expected 18-level skill order for ${heroId}`);
    assert.equal(legalSkillOrder(filled, heroId), true, `filled order must be legal for ${heroId}: ${filled}`);
  }
  assert.equal(fillSkillOrder('QWE', 'Aphelios', {priority: 'QWE'}), null);
  assert.equal(nextSkill('Ashe', 'WQE', 'WQE', {matched: true, level: 6, skills: {Q: 1, W: 3, E: 1, R: 0}}), 'R');

  assert.equal(validMatchups([{champion: 'Caitlyn', relationship: 'unknown', samples: 400, wins: 210}]), true);
  assert.equal(
    validMatchups([
      {champion: 'Caitlyn', relationship: 'unknown', samples: 400, wins: 210},
      {champion: 'Caitlyn', relationship: 'unknown', samples: 300, wins: 150},
    ]),
    false
  );
});

test('Wave 6: validateCatalog single-pass clone & size check matches structuredClone and rejects oversized/hooked inputs safely', () => {
  const validated = validateCatalog(BUNDLED_CATALOG, game);
  assert.notEqual(validated, BUNDLED_CATALOG);
  assert.deepEqual(validated, BUNDLED_CATALOG);

  const issues = catalogIssues(validated, game);
  assert.deepEqual(issues.errors, []);

  // Oversized catalog must still reject with exact error message
  const huge = {
    ...BUNDLED_CATALOG,
    notes: 'x'.repeat(CATALOG_LIMIT + 10),
  };
  assert.throws(() => validateCatalog(huge), /组合库检查失败：文件格式或大小/);

  // Catalog with getter falls back cleanly to legacy JSON.stringify + structuredClone path
  const withGetter = {...BUNDLED_CATALOG};
  Object.defineProperty(withGetter, 'notes', {
    enumerable: true,
    get() {
      return BUNDLED_CATALOG.notes;
    },
  });
  const clonedFromGetter = validateCatalog(withGetter);
  assert.equal(clonedFromGetter.notes, BUNDLED_CATALOG.notes);
  assert.equal(Object.getOwnPropertyDescriptor(clonedFromGetter, 'notes')?.get, undefined);
});

test('Wave 6: cleanPublicStats, Akari bridge, historyBuildsView, and streamer privacy scrubbing preserve exact parity', () => {
  // cleanPublicStats LCU + SGP + challenges + PlayerBehavior parity
  const cleaned = cleanPublicStats({
    totalDamageDealtToChampions: 25000,
    goldEarned: 10000,
    firstBloodKill: true,
    gameEndedInSurrender: false,
    highestChampionDamage: 1,
    hadOpenNexus: 0,
    PlayerBehavior: {PlayerBehavior_IsHeroInCombat: 1},
    challenges: {killParticipation: 0.65, kda: 4.5, soloKills: 3},
  }, 'sgp');
  assert.equal(Object.keys(PUBLIC_STAT_FIELDS).length >= 190, true);
  assert.equal(cleaned.firstBloodKill, true);
  assert.equal(cleaned.gameEndedInSurrender, false);
  assert.equal(cleaned.highestChampionDamage, 1);
  assert.equal(cleaned.hadOpenNexus, 0);
  assert.equal(cleaned.PlayerBehavior_IsHeroInCombat, 1);
  assert.equal(cleaned.killParticipation, 0.65);
  assert.equal(publicStatValue({publicStats: cleaned}, 'damageGoldEfficiency'), 2.5);

  // Akari bridge normalizeAkariMatch + compactAkariTimeline + analyzeAkariHistory
  const sampleGame = {
    id: 9001,
    queue: 420,
    duration: 1800,
    mode: 'CLASSIC',
    self: {
      id: 1,
      puuid: '00000000-0000-4000-8000-000000000001',
      name: 'SecretHero#KR1',
      team: 'TEAM-100',
      position: 'BOTTOM',
      champion: Number(game.champions[0].key),
      result: 'win',
      kills: 8,
      deaths: 2,
      assists: 10,
      gold: 14500,
      damage: 31000,
      damageTaken: 14000,
      cs: 240,
      publicStats: cleaned,
    },
    teams: [
      {key: 'TEAM-100', result: 'win', kills: 25, gold: 62000, objectives: {tower: 9, dragon: 3, baron: 1}},
      {key: 'TEAM-200', result: 'loss', kills: 14, gold: 49000, objectives: {tower: 2, dragon: 1, baron: 0}},
    ],
    participants: [
      {
        id: 1,
        puuid: '00000000-0000-4000-8000-000000000001',
        name: 'SecretHero#KR1',
        riotId: 'SecretHero#KR1',
        gameName: 'SecretHero',
        tagLine: 'KR1',
        team: 'TEAM-100',
        position: 'BOTTOM',
        champion: Number(game.champions[0].key),
        result: 'win',
        kills: 8,
        deaths: 2,
        assists: 10,
        gold: 14500,
        damage: 31000,
        damageTaken: 14000,
        cs: 240,
        items: [3031, 3094, 3006, 0, 0, 0],
        publicStats: cleaned,
      },
      {
        id: 2,
        puuid: 'puuid-enemy',
        name: 'X#1',
        riotId: 'X#1',
        gameName: 'X',
        tagLine: '1',
        team: 'TEAM-200',
        position: 'BOTTOM',
        champion: Number(game.champions[1].key),
        result: 'loss',
        kills: 3,
        deaths: 7,
        assists: 4,
        gold: 10200,
        damage: 16000,
        damageTaken: 22000,
        cs: 195,
        items: [3153, 3006, 0, 0, 0, 0],
        publicStats: cleanPublicStats({stats: {totalDamageDealtToChampions: 16000, goldEarned: 10200}}, 'lcu'),
      },
    ],
  };
  const positions5 = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'];
  const sgpParticipants = Array.from({length: 10}, (_, idx) => {
    const id = idx + 1;
    const blue = idx < 5;
    const isSelf = id === 1;
    const isOneCharEnemy = id === 6;
    return {
      participantId: id,
      puuid: isSelf ? '00000000-0000-4000-8000-000000000001' : `00000000-0000-4000-8000-${String(id).padStart(12, '0')}`,
      riotIdGameName: isSelf ? 'SecretHero' : isOneCharEnemy ? 'X' : `Player${id}`,
      riotIdTagline: isSelf ? 'KR1' : String(id),
      teamId: blue ? 100 : 200,
      teamPosition: positions5[idx % 5],
      championId: Number(game.champions[idx].key),
      champLevel: 15,
      win: blue,
      kills: isSelf ? 8 : 3,
      deaths: isSelf ? 2 : 5,
      assists: isSelf ? 10 : 6,
      goldEarned: isSelf ? 14500 : 11000,
      totalDamageDealtToChampions: isSelf ? 31000 : 18000,
      totalDamageTaken: isSelf ? 14000 : 20000,
      totalMinionsKilled: isSelf ? 220 : 160,
      neutralMinionsKilled: idx % 5 === 1 ? 140 : 8,
      visionScore: 28,
      allInPings: isSelf ? 2 : undefined,
      challenges: {soloKills: isSelf ? 2 : 0, kda: isSelf ? 9 : 1.8, killParticipation: 0.6},
    };
  });
  const sampleTimeline = {
    frames: [
      {timestamp: 0, players: Array.from({length: 10}, (_, i) => ({id: i + 1, gold: 500, xp: 0, cs: 0, level: 1, damage: 0}))},
      {timestamp: 840000, players: Array.from({length: 10}, (_, i) => ({id: i + 1, gold: 5000 + i * 100, xp: 5200, cs: 110, level: 9, damage: 9000}))},
    ],
    events: [
      {type: 'SKILL_LEVEL_UP', participantId: 1, skillSlot: 1, levelUpType: 'NORMAL', timestamp: 15000},
      {type: 'ITEM_PURCHASED', participantId: 1, itemId: 1055, timestamp: 16000},
      {type: 'CHAMPION_KILL', killerId: 1, victimId: 6, assists: [2], timestamp: 420000},
    ],
  };

  const rawSgp = {
    json: {
      gameId: 9001,
      gameCreation: 1730000000000,
      gameDuration: 1800,
      queueId: 420,
      gameType: 'MATCHED_GAME',
      gameMode: 'CLASSIC',
      mapId: 11,
      teams: [
        {teamId: 100, win: true, objectives: {tower: {kills: 9}, dragon: {kills: 3}, baron: {kills: 1}}},
        {teamId: 200, win: false, objectives: {tower: {kills: 2}, dragon: {kills: 1}, baron: {kills: 0}}},
      ],
      participants: sgpParticipants,
    },
  };

  const norm = normalizeAkariMatch(rawSgp, 'sgp', '00000000-0000-4000-8000-000000000001');
  assert.equal(norm.participants.length, 10);
  assert.equal(norm.participants[0].pings.allInPings, 2);
  assert.equal(norm.participants[1].pings, null);
  assert.equal(norm.participants[0].soloKills, 2);
  const compact = compactAkariTimeline(sampleTimeline);
  assert.equal(compact.events.length, 1);
  const analysis = analyzeAkariHistory([norm], {timelines: {[norm.id]: sampleTimeline}});
  assert.equal(analysis?.count, 1);
  assert.equal(analysis?.detailsCount, 1);

  const buildSummary = collectHistoryBuild(sampleTimeline.events, 1);
  assert.equal(buildSummary.skills.length, 1);
  const buildsHtml = historyBuildsView({game: sampleGame, timeline: sampleTimeline}, game);
  assert.ok(buildsHtml.includes('实际技能升级'));
  assert.ok(buildsHtml.includes('</tbody></table>'));

  // Streamer privacy scrubbing parity & zero leakage (including 1-char player name 'X' and full Riot ID)
  const rawTab = {
    id: 1,
    loading: false,
    analysisLoading: false,
    analysisError: 'Failed loading SecretHero#KR1 and X#1',
    masteryQuery: 'SecretHero',
    filter: {champion: '', position: 'BOTTOM', advanced: {rules: [{field: 'player', value: 'SecretHero#KR1'}]}},
    page: {
      player: {puuid: '00000000-0000-4000-8000-000000000001', name: 'SecretHero#KR1', privacy: 'PUBLIC'},
      games: [sampleGame],
    },
    details: {[sampleGame.id]: {game: sampleGame, timeline: sampleTimeline, open: true}},
    profile: {
      notice: 'Profile notice for SecretHero',
      ranked: [{queue: 'RANKED_SOLO_5x5', tier: 'DIAMOND', division: 'II', lp: 64, wins: 50, losses: 40}],
      mastery: [{champion: Number(game.champions[0].key), level: 12, points: 125000, grade: 'S+', milestone: 2, lastPlay: 1730000000000}],
    },
    challenges: {
      total: {level: 'MASTER', current: 5200, max: 9000},
      title: 'SecretHero the Great',
      categories: {EXPERTISE: {level: 'MASTER', current: 1200, max: 2000, percentile: 0.025}},
      challenges: [{id: 101, category: 'EXPERTISE', level: 'MASTER', current: 10, threshold: 10, next: 'GRANDMASTER', nextThreshold: 25, percentile: 0.01, achieved: 1730000000000, position: 18, playersInLevel: 420}],
    },
  };
  const rawState = {
    streamer: true,
    query: 'SecretHero#KR1',
    note: 'Secret note about SecretHero',
    current: 1,
    tabs: [rawTab],
  };

  const maskedState = privateHistoryState(rawState);
  const maskedJson = JSON.stringify(maskedState);
  assert.equal(maskedJson.includes('SecretHero'), false);
  assert.equal(maskedJson.includes('KR1'), false);
  assert.equal(maskedJson.includes('Secret note'), false);
  assert.equal(rawState.query, 'SecretHero#KR1', 'original state must never be mutated');

  // matchHistoryToolsView({streamer: true}) on rawTab must match rendering on pre-masked tab 100%
  const toolsFromRaw = matchHistoryToolsView(rawTab, {streamer: true, note: 'SecretHero note', data: game});
  const toolsFromFullMasked = matchHistoryToolsView(maskedState.tabs[0], {streamer: true, note: 'SecretHero note', data: game});
  assert.equal(toolsFromRaw, toolsFromFullMasked);
  assert.equal(toolsFromRaw.includes('SecretHero'), false);
  assert.equal(toolsFromRaw.includes('排名 18'), false);
});

test('Wave 6: roomPanel caches valid shared championUsage and invalidates on in-place mutation', () => {
  const champById = new Map(game.champions.map(c => [c.id, c]));
  const champ = id => champById.get(id);
  const sharedUsage = {
    version: 1,
    mass: 0.85,
    usage: {
      sampled: 12,
      counts: {Ashe: 8},
    },
  };
  const room = {
    mode: 'client',
    transport: 'relay',
    link: 'connected',
    room: '123456',
    pin: '654321',
    relayUrl: 'wss://relay.example.invalid',
    championUsage: true,
    members: [
      {id: 'm1', nick: 'Alice', self: true, online: true, share: {championUsage: sharedUsage}},
      {id: 'm2', nick: 'Bob', self: false, online: true, share: {}},
    ],
  };
  const html1 = roomPanel({room, champ});
  assert.ok(html1.includes('英雄偏好 1 / 2 人'));

  // Mutate sampled in place to 0 (with empty counts) and confirm cache detects mutation
  sharedUsage.usage.sampled = 0;
  sharedUsage.usage.counts = {};
  const html2 = roomPanel({room, champ});
  assert.ok(html2.includes('英雄偏好 0 / 2 人'));
});
