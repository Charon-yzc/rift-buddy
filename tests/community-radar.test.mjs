import assert from 'node:assert/strict';
import test from 'node:test';
import { prepareCuratedCommunityCandidates } from '../scripts/collect-server-community-radar.mjs';
import {
  buildCommunityRadar,
  describeRadarEvidenceScope,
  generateStatisticalHexPlays,
  getRadarEvidenceAugmentIds,
  getRadarGameplayNote,
  isAllowedCommunityUrl,
  validateCommunityRadar,
  verifyCommunityCandidate,
} from '../src/core/community-radar.mjs';

const patch = '16.23';
const publishedAt = '2026-11-28T12:00:00.000Z';
const now = Date.parse('2026-12-01T12:00:00.000Z');
const videoUrl = 'https://www.bilibili.com/video/BV12vWG6gEY9';
const guideUrl = 'https://expcarry.com/lol-aram-mayhem-builds';
const invalidUrl = 'https://example.com/guide';
const coreItems = [6653, 3116, 3089];

const mayhemUrl = hero => `https://mayhemmeta.com/champions/${hero.toLowerCase()}?patch=${patch}`;

function augmentStats(hero, combos) {
  return {
    schema: 1,
    champion: hero,
    patch,
    source: 'Mayhem:Meta',
    sourceUrl: mayhemUrl(hero),
    fetchedAt: publishedAt,
    rows: [{ id: 1045, rarity: 'Gold', games: 120, withheld: false, winRate: 53.75, baselineWinRate: 51.5, pickRate: 12 }],
    combos,
  };
}

const data = {
  patch,
  sources: { augmentDescriptions: `https://raw.communitydragon.org/${patch}/game/maps/modespecificdata/kiwi.bin.json` },
  champions: [{ id: 'Ahri' }, { id: 'Amumu' }],
  augments: [1004, 1011, 1045, 1048, 1088, 3018].map(id => ({
    id, key: `Augment${id}`, name: `Augment ${id}`, catalogEnabled: id !== 3018,
  })),
  items: Object.fromEntries(coreItems.map(id => [id, { maps: { 12: true }, inStore: true, gold: { purchasable: true } }])),
  hexBuilds: {
    Ahri: {
      augmentStats: augmentStats('Ahri', [
        { a: 1045, b: 1048, winRate: 57, delta: 5, pickRate: 4 },
        { a: 1011, b: 1048, winRate: 54, delta: 3, pickRate: 2 },
        { a: 1004, b: 1011, winRate: 60, delta: 8, pickRate: 5 },
        { a: 1045, b: 1088, winRate: 55, delta: 1.49, pickRate: 6 },
        { a: 1048, b: 1088, winRate: 50, delta: 2.5, pickRate: 5 },
      ]),
    },
    Amumu: { augmentStats: augmentStats('Amumu', [{ a: 1045, b: 1048, winRate: 53, delta: 2, pickRate: 3 }]) },
  },
  hexItemStats: {
    patch,
    champions: { Ahri: { coreBuilds: [{ items: coreItems }] } },
  },
};

function candidate(overrides = {}) {
  return {
    mode: 'hex', source: 'bilibili', hero: 'Ahri', title: 'Hex build', url: videoUrl,
    publishedAt, patchMention: { normalized: patch }, augmentIds: [1045, 1048],
    ...overrides,
  };
}

test('accepts the supported community URLs', () => {
  for (const url of [
    videoUrl,
    `${videoUrl}/`,
    'https://www.youtube.com/watch?v=AbCdEf123_-',
    guideUrl,
    'https://deeparam.com/kitchen',
    'https://deeparam.com/embed/fun/cook-builds/#chefs-special-2026-11-28',
    mayhemUrl('Ahri'),
    'https://www.douyin.com/video/1234567890',
    'https://v.douyin.com/abc123/',
  ]) {
    assert.equal(isAllowedCommunityUrl(url), true, url);
  }
});

test('rejects HTTP, arbitrary hosts, credentials and whitespace', () => {
  for (const url of [
    videoUrl.replace('https:', 'http:'),
    invalidUrl,
    videoUrl.replace('https://', 'https://user:pass@'),
    `${videoUrl} `,
    'https://deeparam.com/test guide',
  ]) {
    assert.equal(isAllowedCommunityUrl(url), false, url);
  }
});

test('verifies a same-patch combo as stat-backed with exact stats', () => {
  const play = verifyCommunityCandidate(candidate(), data, { now });
  assert.equal(play?.evidenceTier, 'stat-backed');
  assert.equal(play.summary, '本版本有此强化组合的统计。');
  assert.deepEqual(play.stats, {
    source: 'Mayhem:Meta', kind: 'combo', winRate: 57, delta: 5, pickRate: 4, games: null,
  });
});

test('verifies a positive-delta augment as stat-backed with exact stats', () => {
  const play = verifyCommunityCandidate(candidate({ augmentIds: [1045] }), data, { now });
  assert.equal(play?.evidenceTier, 'stat-backed');
  assert.equal(play.summary, '本版本有其中一项强化的统计。');
  assert.deepEqual(play.stats, {
    source: 'Mayhem:Meta', kind: 'augment', augmentId: 1045, winRate: 53.75, delta: 2.25, pickRate: 12, games: 120,
  });
});

test('warns about an ultimate augment conflict even with positive combo stats', () => {
  const play = verifyCommunityCandidate(candidate({ augmentIds: [1004, 1011], summary: '用大招进场。' }), data, { now });
  assert.equal(play?.evidenceTier, 'conflict-warning');
  assert.equal(play.summary, '回归基本功会禁用终极技能，与所列终极强化冲突。');
  assert.deepEqual(play.stats, {
    source: 'Mayhem:Meta', kind: 'combo', winRate: 60, delta: 8, pickRate: 5, games: null,
  });
});

test('marks a recent post without matching stats as community-trending', () => {
  const play = verifyCommunityCandidate(candidate({ augmentIds: [1088] }), data, { now });
  assert.equal(play?.evidenceTier, 'community-trending');
  assert.equal(play.summary, '社区分享，尚无符合当前统计标准的支持。');
  assert.equal(play.stats, null);
});

test('attributes a multi-augment play to the exact backed augment', () => {
  const displayData = { ...data, augments: [...data.augments, { id: 1152, name: '钢化你心' }] };
  const play = {
    hero: 'Sett', augmentIds: [1045, 1048, 1088, 1152, 3018], evidenceTier: 'stat-backed',
    stats: { source: 'Mayhem:Meta', kind: 'augment', augmentId: 1152, winRate: 60.61, delta: 5, pickRate: 9, games: 2041 },
  };
  assert.deepEqual(getRadarEvidenceAugmentIds(play, displayData), [1152]);
  assert.equal(describeRadarEvidenceScope(play, displayData), '仅「钢化你心」有当版统计（2,041 局），其余搭配为社区思路');
  assert.equal(describeRadarEvidenceScope({ ...play, augmentIds: [1152] }, displayData), '单卡当版统计（2,041 局）');
  assert.equal(describeRadarEvidenceScope({ ...play, evidenceTier: 'conflict-warning' }, displayData), '机制冲突警告');
  assert.equal(describeRadarEvidenceScope({ ...play, stats: null }, displayData), '社区思路，暂缺当版统计');
});

test('names a signed combo pair only when its exact identity can be recovered', () => {
  const play = verifyCommunityCandidate(candidate({ augmentIds: [1088, 1048, 1045] }), data, { now });
  const exactScope = '当版双卡组合统计 · 「Augment 1045 + Augment 1048」 · 组合局数未提供';
  assert.deepEqual(getRadarEvidenceAugmentIds(play, data), [1045, 1048]);
  assert.equal(describeRadarEvidenceScope(play, data), exactScope);
  assert.equal(describeRadarEvidenceScope({ ...play, augmentIds: [1045, 1048] }, { ...data, hexBuilds: {} }), exactScope);

  const [combo] = data.hexBuilds.Ahri.augmentStats.combos;
  const ambiguous = { ...data, hexBuilds: { Ahri: { augmentStats: augmentStats('Ahri', [combo, { ...combo, b: 1088 }]) } } };
  for (const unavailable of [ambiguous, { ...data, patch: '16.22' }, { ...data, hexBuilds: {} }]) {
    assert.deepEqual(getRadarEvidenceAugmentIds(play, unavailable), []);
    assert.equal(describeRadarEvidenceScope(play, unavailable), '当版双卡组合统计 · 具体组合未标明 · 组合局数未提供');
  }
});

test('keeps the verification label and only clean gameplay sentences', () => {
  const note = '先用控制技能留人，再接队友的伤害。';
  const base = '本版本有此强化组合的统计。';
  for (const claim of ['90%胜率。', '这套能打到90.5％！', 'The pick-rate is high. ', '胜率90%\n', '胜率90%.']) {
    const { summary } = verifyCommunityCandidate(candidate({ summary: claim + note }), data, { now });
    assert.equal(summary, base + ' ' + note);
  }
  for (const summary of [' ', '90%胜率。', candidate().title]) {
    assert.equal(verifyCommunityCandidate(candidate({ summary }), data, { now }).summary, base);
  }
  const longNote = '留住控制技能'.repeat(30);
  const bounded = verifyCommunityCandidate(candidate({ summary: longNote }), data, { now }).summary;
  assert.equal(bounded, base + ' ' + longNote.slice(0, 140));
  assert.ok(bounded.length <= 240);
});

test('extracts only the gameplay note from a radar summary', () => {
  const note = '先用控制技能留人，再接队友的伤害。';
  const play = verifyCommunityCandidate(candidate({ summary: note }), data, { now });
  assert.equal(getRadarGameplayNote(play), note);
  assert.equal(getRadarGameplayNote({ ...play, evidenceTier: 'conflict-warning' }), '');
  assert.equal(getRadarGameplayNote(generateStatisticalHexPlays(data)[0]), '');
  const noNote = verifyCommunityCandidate(candidate({ augmentIds: [1088] }), data, { now });
  assert.equal(getRadarGameplayNote(noNote), '');
});

for (const [reason, overrides] of [
  ['older than 35 days', { publishedAt: '2026-10-26T12:00:00.000Z' }],
  ['for another patch', { patchMention: { normalized: '16.22' } }],
  ['using only disabled augments', { augmentIds: [3018] }],
  ['in a non-Hex mode', { mode: 'aram' }],
  ['from a disallowed URL', { url: invalidUrl }],
]) {
  test(`rejects a candidate ${reason}`, () => {
    assert.equal(verifyCommunityCandidate(candidate(overrides), data, { now }), null);
  });
}

test('generates eligible high-win-rate combos with the item stats core build', () => {
  const plays = generateStatisticalHexPlays(data, { maxPerHero: 10, maxTotal: 10 });
  assert.deepEqual(plays.map(({ hero, augmentIds }) => [hero, augmentIds]), [
    ['Ahri', [1045, 1048]], ['Ahri', [1011, 1048]], ['Amumu', [1045, 1048]],
  ]);
  assert.deepEqual(plays[0].itemIds, coreItems);
  assert.deepEqual(plays[1].itemIds, coreItems);
  assert.equal(plays[0].evidenceTier, 'stat-backed');
});

test('applies separate per-hero and total statistical play limits', () => {
  assert.deepEqual(generateStatisticalHexPlays(data, { maxPerHero: 1 }).map(({ hero }) => hero), ['Ahri', 'Amumu']);
  assert.deepEqual(generateStatisticalHexPlays(data, { maxTotal: 2 }).map(({ hero }) => hero), ['Ahri', 'Ahri']);
});

function buildRadar() {
  const guide = { source: 'expcarry', url: guideUrl, augmentIds: [1088, 1011] };
  return buildCommunityRadar({
    data, publishedAt, now,
    candidates: [
      candidate({ ...guide, id: 'guide-ahri' }),
      candidate({ ...guide, id: 'guide-amumu', hero: 'Amumu' }),
      candidate({ ...guide, id: 'guide-ahri-alt', augmentIds: [1048] }),
      candidate({ ...guide, id: 'guide-duplicate', augmentIds: [1011, 1088] }),
      candidate({ id: 'video-scrape', url: `${videoUrl}/` }),
      candidate({ id: 'video', itemIds: coreItems }),
    ],
  });
}

test('keeps distinct guide builds and the richer same-hero video entry', () => {
  const radar = buildRadar();
  assert.deepEqual(radar.plays.filter(({ source }) => source === 'expcarry').map(({ id }) => id), [
    'guide-ahri', 'guide-amumu', 'guide-ahri-alt',
  ]);
  const videos = radar.plays.filter(({ source }) => source === 'bilibili');
  assert.deepEqual(videos.map(({ id }) => id), ['video']);
  assert.deepEqual(videos[0].itemIds, coreItems);
  assert.deepEqual(radar.sourceCounts, { bilibili: 1, 'mayhem-meta': 3, expcarry: 3 });
  assert.equal(validateCommunityRadar(radar, data), radar);
});

test('prefers current-patch evidence when duplicate video builds have equally many entities', () => {
  const backed = candidate({ id: 'backed', augmentIds: [1045] });
  const trending = candidate({ id: 'trending', augmentIds: [1088] });
  for (const candidates of [[backed, trending], [trending, backed]]) {
    const radar = buildCommunityRadar({ data, publishedAt, now, candidates });
    assert.deepEqual(radar.plays.filter(play => play.source === 'bilibili').map(play => play.id), ['backed']);
  }
});

test('keeps each curated champion build and its note from a multi-build video', () => {
  const title = '盘点海斗超模海克斯组合';
  const posts = [
    candidate({ hero: 'Ahri', title, transcriptSource: 'local-asr', augmentIds: [1045], itemIds: [3089], summary: '留好魅惑。' }),
    candidate({ hero: 'Amumu', title, transcriptSource: 'local-asr', augmentIds: [1088], itemIds: [3116], summary: '等队友跟上再进场。90%胜率。' }),
  ];
  const curated = prepareCuratedCommunityCandidates(posts, data, { now });
  const scrape = candidate({ title, url: `${videoUrl}/`, augmentIds: [1045, 1088], itemIds: [3089, 3116] });
  const radar = buildCommunityRadar({ data, publishedAt, now, candidates: [...curated, scrape] });
  assert.deepEqual(radar.plays.filter(play => play.source === 'bilibili')
    .map(({ hero, augmentIds, itemIds, summary }) => [hero, augmentIds, itemIds, summary]), [
    ['Ahri', [1045], [3089], '本版本有其中一项强化的统计。 留好魅惑。'],
    ['Amumu', [1088], [3116], '社区分享，尚无符合当前统计标准的支持。 等队友跟上再进场。'],
  ]);
  assert.equal(radar.sourceCounts.bilibili, 2);
  assert.equal(validateCommunityRadar(radar, data), radar);
});

test('applies the same deduplication rules to the other guide and video sources', () => {
  for (const [source, url, secondUrl] of [
    ['deeparam', 'https://deeparam.com/kitchen', 'https://deeparam.com/kitchen/'],
    ['manual', guideUrl, guideUrl],
    ['youtube', 'https://www.youtube.com/watch?v=AbCdEf123_-', 'https://www.youtube.com/watch?v=AbCdEf123_-'],
    ['douyin', 'https://v.douyin.com/abc123', 'https://v.douyin.com/abc123/'],
  ]) {
    const radar = buildCommunityRadar({
      data, publishedAt, now,
      candidates: [
        candidate({ source, url }),
        candidate({ source, url: secondUrl, hero: 'Amumu' }),
        candidate({ source, url: secondUrl }),
      ],
    });
    assert.deepEqual(radar.plays.filter(play => play.source === source).map(play => play.hero), ['Ahri', 'Amumu'], source);
  }
});

test('rejects tampered source counts', () => {
  const radar = buildRadar();
  radar.sourceCounts.bilibili += 1;
  assert.throws(() => validateCommunityRadar(radar, data), /Invalid community radar source counts/u);
});

test('rejects a play with a mismatched evidence tier', () => {
  const radar = buildRadar();
  radar.plays.find(({ id }) => id === 'video').evidenceTier = 'community-trending';
  assert.throws(() => validateCommunityRadar(radar, data), /Invalid community radar play/u);
});

test('rejects a play with an invalid URL', () => {
  const radar = buildRadar();
  radar.plays.find(({ id }) => id === 'video').url = invalidUrl;
  assert.throws(() => validateCommunityRadar(radar, data), /Invalid community radar play/u);
});
