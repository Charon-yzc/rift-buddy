import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';

import {projectBuildSources, DEFAULT_BUILD_SOURCE} from '../src/core/build-source.mjs';
import {hexChampionStatistics} from '../src/core/hex-champion-statistics.mjs';
import {hexAugmentStatistics} from '../src/core/hex-augment-statistics.mjs';
import {currentHexChampionStatistics, currentHexAugmentStatistics} from '../src/core/hex-current-statistics.mjs';
import {hexDraft} from '../src/core/hex-draft.mjs';
import {hexPartyDraft} from '../src/core/hex-party-draft.mjs';
import {hexHeroPool} from '../src/core/hex-pool.mjs';
import {validHexAugmentStats} from '../src/core/hex-pool-evidence.mjs';
import {generateStatisticalHexPlays, isAllowedCommunityUrl} from '../src/core/community-radar.mjs';
import {safeSourceURL} from '../src/core/catalog.mjs';
import {hexCommunitySourceURLs} from '../src/core/hex-routes.mjs';
import {hexDraftView, hexAugmentRankingView} from '../src/hex-draft-view.mjs';
import {preserveHistoryCard} from '../src/vue/history-card-state.mjs';
import {sanitizeLive} from '../services/live-client.mjs';

const require = createRequire(import.meta.url);
const {resolveAllowedExternalLink} = require('../electron/kernel/open-link-policy.cjs');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const game = JSON.parse(fs.readFileSync(path.join(repoRoot, 'data/game.json'), 'utf8'));
const buildsRaw = JSON.parse(fs.readFileSync(path.join(repoRoot, 'data/builds.json'), 'utf8')).entries;
const hexBuilds = JSON.parse(fs.readFileSync(path.join(repoRoot, 'data/hex-builds.json'), 'utf8')).entries;

function createLiveHexData() {
  return {
    ...game,
    buildSources: buildsRaw,
    builds: projectBuildSources(buildsRaw, DEFAULT_BUILD_SOURCE, game.patch),
    hexBuilds,
    buildSource: DEFAULT_BUILD_SOURCE,
  };
}

function linkPolicyOptions(data) {
  return {
    data,
    safeSourceURL,
    hexCommunitySourceURLs,
    isAllowedCommunityUrl,
    hexChampionSource: 'https://101.qq.com/#/hero-rank-5v5',
    hexHeroPool,
    validHexAugmentStats,
    isReleaseNotesUrl: url => typeof url === 'string' && url.startsWith('https://github.com/Legender134/rift-buddy/releases'),
  };
}

test('Wave 5: smoke-hex-shared-bench live 16.23 Mayhem:Meta bench win-rate order & rate basis label', () => {
  const data = createLiveHexData();
  const championStats = hexChampionStatistics(data);
  const augmentStats = hexAugmentStatistics(data);
  assert.equal(championStats?.source, 'Mayhem:Meta');
  assert.equal(augmentStats?.source, 'Mayhem:Meta');
  assert.equal(augmentStats?.shareBasis, 'augment-pick-share');

  const keyOf = id => data.champions.find(c => c.id === id).key;
  const benchHeroIds = ['Malphite', 'Xerath', 'Teemo', 'Karma', 'Trundle', 'Brand', 'Morgana', 'Garen', 'Nami', 'Lulu', 'Kennen', 'Braum'];
  const client = {
    connected: true,
    phase: 'ChampSelect',
    mode: {id: 'hex'},
    party: {status: 'known', members: [{cellId: 0}]},
    session: {
      gameId: '777',
      localPlayerCellId: 0,
      allowDuplicatePicks: false,
      myTeam: ['Lux', 'Ashe', 'Veigar', 'Sona', 'Jinx'].map((id, cellId) => ({cellId, championId: keyOf(id), assignedPosition: ''})),
      theirTeam: [],
      bans: [],
      bench: {championIds: benchHeroIds.map(keyOf)},
      actions: [],
    },
  };

  const partyDraft = hexPartyDraft({data, client});
  const winRateByHero = new Map(championStats.rows.map(r => [r.hero, r.winRate]));
  const expectedOrder = [...benchHeroIds].sort((a, b) => {
    const ar = winRateByHero.get(a) ?? -1;
    const br = winRateByHero.get(b) ?? -1;
    return br - ar || keyOf(a) - keyOf(b);
  });
  assert.deepEqual(
    partyDraft.board.map(item => item.hero.id),
    expectedOrder,
    'Shared bench board must retain descending live Mayhem:Meta win-rate order'
  );

  const html = hexDraftView({data, client});
  assert.ok(html.includes('选取样本胜率'), 'Live Mayhem:Meta augment-pick-share basis must render 选取样本胜率');
  assert.ok(html.includes('data-url="https://mayhemmeta.com"'), 'Attribution button must point to Mayhem:Meta root URL');

  const benchSection = html.split('class="hex-party-lineup')[0];
  const renderedQuickPickIds = [...benchSection.matchAll(/data-action="hex-quick-pick"[^>]*data-id="([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(renderedQuickPickIds, expectedOrder, 'Rendered hexDraftView quick-pick buttons must match expectedOrder');

  const rankingHtml1 = hexAugmentRankingView(data);
  const rankingHtml2 = hexAugmentRankingView(data);
  assert.equal(rankingHtml1, rankingHtml2, 'Memoized hexAugmentRankingView must produce identical HTML');
  assert.equal((rankingHtml1.match(/hex-augment-ranking-entry/g) || []).length, augmentStats.rows.length);
});

test('Wave 5: open-link-policy allows exact Mayhem:Meta root attribution URL and blocks query/hash/path tampering', () => {
  const data = createLiveHexData();
  const opts = linkPolicyOptions(data);
  assert.equal(resolveAllowedExternalLink('https://mayhemmeta.com', opts), 'https://mayhemmeta.com/');
  assert.equal(resolveAllowedExternalLink('https://mayhemmeta.com/', opts), 'https://mayhemmeta.com/');
  assert.equal(
    resolveAllowedExternalLink(`https://mayhemmeta.com/champions/ahri?patch=${data.patch}`, opts),
    `https://mayhemmeta.com/champions/ahri?patch=${data.patch}`
  );

  assert.throws(() => resolveAllowedExternalLink('https://mayhemmeta.com/?redirect=bad', opts), /不支持的链接/);
  assert.throws(() => resolveAllowedExternalLink('https://mayhemmeta.com/#fragment', opts), /不支持的链接/);
  assert.throws(() => resolveAllowedExternalLink('https://mayhemmeta.com/admin', opts), /不支持的链接/);
  assert.throws(() => resolveAllowedExternalLink('https://mayhemmeta.com', linkPolicyOptions({})), /不支持的链接/);
});

test('Wave 5: hex statistics & statistical plays caches preserve mutation isolation and auto-invalidate on data updates', () => {
  const data = createLiveHexData();
  const heroStats1 = currentHexChampionStatistics(data);
  const origFirstHero = heroStats1.rows[0].hero;
  heroStats1.rows.pop();
  const heroStats2 = currentHexChampionStatistics(data);
  assert.equal(heroStats2.rows.length, 173, 'Mutating returned rows array must not corrupt cached hero statistics');
  assert.equal(heroStats2.rows[0].hero, origFirstHero);

  const augStats1 = currentHexAugmentStatistics(data);
  const origCount = augStats1.rows.length;
  augStats1.rows.splice(0, 10);
  const augStats2 = currentHexAugmentStatistics(data);
  assert.equal(augStats2.rows.length, origCount, 'Mutating returned rows array must not corrupt cached augment statistics');

  const plays1 = generateStatisticalHexPlays(data);
  assert.ok(plays1.length > 0);
  const origTitle = plays1[0].title;
  const origAugLen = plays1[0].augmentIds.length;
  plays1[0].title = 'mutated';
  plays1[0].augmentIds.pop();
  const plays2 = generateStatisticalHexPlays(data);
  assert.equal(plays2[0].title, origTitle);
  assert.equal(plays2[0].augmentIds.length, origAugLen);

  const origAhriStats = data.hexBuilds.Ahri.augmentStats;
  const modifiedRows = origAhriStats.rows.map(r => ({...r, baselineWinRate: 61.25}));
  const invalidated = {
    ...data,
    hexBuilds: {
      ...data.hexBuilds,
      Ahri: {
        ...data.hexBuilds.Ahri,
        augmentStats: {...origAhriStats, rows: modifiedRows},
      },
    },
  };
  const updatedHeroStats = currentHexChampionStatistics(invalidated);
  const ahriRow = updatedHeroStats.rows.find(r => r.hero === 'Ahri');
  assert.equal(ahriRow.winRate, 0.6125);
});

test('Wave 5: hexPartyDraft 5-member beam search, hexDraft & hexHeroPool retain deterministic lineup order and pool counts', () => {
  const data = createLiveHexData();
  const keyOf = id => data.champions.find(c => c.id === id).key;
  const benchIds = ['Malphite', 'Xerath', 'Teemo', 'Karma', 'Trundle', 'Brand', 'Morgana', 'Garen', 'Nami', 'Lulu', 'Kennen', 'Braum', 'Ahri', 'Yasuo', 'Lux', 'Ezreal'].map(keyOf);
  const teamIds = ['Jinx', 'Ashe', 'Veigar', 'Sona', 'Hecarim'];
  const client = {
    connected: true,
    phase: 'ChampSelect',
    mode: {id: 'hex'},
    party: {status: 'known', members: [0, 1, 2, 3, 4].map(cellId => ({cellId}))},
    session: {
      gameId: '777',
      localPlayerCellId: 0,
      allowDuplicatePicks: false,
      myTeam: teamIds.map((id, cellId) => ({cellId, championId: keyOf(id), assignedPosition: ''})),
      theirTeam: [],
      bans: [],
      bench: {championIds: benchIds},
      actions: [],
    },
  };

  const soloModel = hexDraft({data, client});
  assert.equal(soloModel.active, true);
  assert.equal(soloModel.candidates.length, 16);

  const partyModel = hexPartyDraft({data, client});
  assert.equal(partyModel.active, true);
  assert.equal(partyModel.lineups.length, 6);
  assert.deepEqual(
    partyModel.lineups[0].members.map(m => `${m.cellId}:${m.hero.id}`),
    ['0:Ahri', '1:Yasuo', '2:Teemo', '3:Sona', '4:Trundle']
  );
  for (const lineup of partyModel.lineups) {
    const heroSet = new Set(lineup.members.map(m => m.hero.id));
    assert.equal(heroSet.size, 5, 'No duplicate picks allowed across 5-member lineup');
  }

  const pool1 = hexHeroPool({data, hero: 'Ahri'});
  const pool2 = hexHeroPool({data, hero: 'Ahri'});
  assert.ok(pool1.rows.length > 0);
  assert.deepEqual(pool1.summary, pool2.summary);
  assert.equal(pool1.rows.length, pool2.rows.length);
});

test('Wave 5: preserveHistoryCard directive restores disclosure open state and unique control focus across updates', () => {
  const detailNode = {
    tagName: 'DETAILS',
    id: 'detail-damage',
    open: true,
    parentElement: null,
    firstElementChild: {tagName: 'SUMMARY', textContent: '伤害构成', nextElementSibling: null},
    closest: () => null,
    getAttribute: name => (name === 'id' ? 'detail-damage' : null),
  };
  let focused = false;
  let selection = null;
  const inputNode = {
    tagName: 'INPUT',
    disabled: false,
    selectionStart: 2,
    selectionEnd: 5,
    matches: () => true,
    getAttribute: name => (name === 'id' ? 'note-input' : ''),
    focus: () => {
      focused = true;
    },
    setSelectionRange: (s, e) => {
      selection = [s, e];
    },
  };
  const root = {
    ownerDocument: {activeElement: inputNode},
    contains: node => node === inputNode,
    querySelectorAll: selector => (selector === 'details' ? [detailNode] : [inputNode]),
  };
  detailNode.parentElement = root;

  preserveHistoryCard.beforeUpdate(root, {value: 'v2', oldValue: 'v1'});
  detailNode.open = false;
  preserveHistoryCard.updated(root);

  assert.equal(detailNode.open, true, 'Disclosure open state must be restored');
  assert.equal(focused, true, 'Unique control focus must be restored');
  assert.deepEqual(selection, [2, 5]);
});

test('Wave 5: ChampionLibrary computed tiles reuse frozen descriptors without imageOverrides and respect imageOverrides when present', async () => {
  const ChampionLibrary = (await import('../src/generated/ChampionLibrary.mjs')).default;
  const data = createLiveHexData();
  const makeCtx = (extraData, role = 'all', query = '') => ({
    data: extraData,
    role,
    query,
    get champions() {
      return ChampionLibrary.computed.champions.call(this);
    },
    get supportedByRole() {
      return ChampionLibrary.computed.supportedByRole.call(this);
    },
  });

  const tilesA = ChampionLibrary.computed.tiles.call(makeCtx(data, 'mid', '阿狸'));
  const tilesB = ChampionLibrary.computed.tiles.call(makeCtx(data, 'mid', 'ahri'));
  assert.ok(tilesA.some(t => t.id === 'Ahri'));
  const ahriA = tilesA.find(t => t.id === 'Ahri');
  const ahriB = tilesB.find(t => t.id === 'Ahri');
  assert.equal(ahriA, ahriB, 'Tile descriptor without imageOverrides should be reused across renders');

  const overridden = {...data, imageOverrides: {'champion/Ahri': 'custom://ahri.png'}};
  const tilesC = ChampionLibrary.computed.tiles.call(makeCtx(overridden, 'mid', 'ahri'));
  assert.equal(tilesC.find(t => t.id === 'Ahri')?.src, 'custom://ahri.png');
});

test('Wave 5: sanitizeLive normalizes 10-player live game ticks accurately', () => {
  const data = createLiveHexData();
  const active = {
    riotId: 'Player0#TAG',
    currentGold: 1520.6,
    level: 9,
    abilities: {Q: {abilityLevel: 5, id: 'AhriQ'}, W: {abilityLevel: 2}, E: {abilityLevel: 1}, R: {abilityLevel: 1}},
    championStats: {attackDamage: 78, abilityPower: 190, armor: 55, magicResist: 42, moveSpeed: 380, currentHealth: 1100, maxHealth: 1400},
  };
  const players = [
    {
      riotId: 'Player0#TAG',
      rawChampionName: 'game_character_displayname_Ahri',
      team: 'ORDER',
      position: 'MIDDLE',
      level: 9,
      scores: {kills: 4, deaths: 1, assists: 3, creepScore: 88},
      items: [{itemID: 6655, count: 1, slot: 0}],
    },
    {
      riotId: 'Enemy0#TAG',
      rawChampionName: 'game_character_displayname_Zed',
      team: 'CHAOS',
      position: 'MIDDLE',
      level: 9,
      scores: {kills: 2, deaths: 3, assists: 1, creepScore: 81},
      items: [{itemID: 6692, count: 1, slot: 0}],
    },
  ];
  const snap = sanitizeLive(active, players, {mapNumber: 11, gameMode: 'CLASSIC', gameTime: 615}, data.champions);
  assert.equal(snap.available, true);
  assert.equal(snap.champion, 'Ahri');
  assert.equal(snap.position, 'mid');
  assert.equal(snap.gold, 1520);
  assert.equal(snap.allies.length, 0);
  assert.equal(snap.enemies.length, 1);
  assert.equal(snap.enemies[0].id, 'Zed');
  assert.equal(snap.roster.length, 2);
});
