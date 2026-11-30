import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildCommunityRadar,
  generateStatisticalHexPlays,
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
  assert.deepEqual(play.stats, {
    source: 'Mayhem:Meta', kind: 'combo', winRate: 57, delta: 5, pickRate: 4, games: null,
  });
});

test('verifies a positive-delta augment as stat-backed with exact stats', () => {
  const play = verifyCommunityCandidate(candidate({ augmentIds: [1045] }), data, { now });
  assert.equal(play?.evidenceTier, 'stat-backed');
  assert.deepEqual(play.stats, {
    source: 'Mayhem:Meta', kind: 'augment', augmentId: 1045, winRate: 53.75, delta: 2.25, pickRate: 12, games: 120,
  });
});

test('warns about an ultimate augment conflict even with positive combo stats', () => {
  const play = verifyCommunityCandidate(candidate({ augmentIds: [1004, 1011] }), data, { now });
  assert.equal(play?.evidenceTier, 'conflict-warning');
  assert.deepEqual(play.stats, {
    source: 'Mayhem:Meta', kind: 'combo', winRate: 60, delta: 8, pickRate: 5, games: null,
  });
});

test('marks a recent post without matching stats as community-trending', () => {
  const play = verifyCommunityCandidate(candidate({ augmentIds: [1088] }), data, { now });
  assert.equal(play?.evidenceTier, 'community-trending');
  assert.equal(play.stats, null);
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
  const guide = { source: 'expcarry', url: guideUrl, augmentIds: [1088] };
  return buildCommunityRadar({
    data, publishedAt, now,
    candidates: [
      candidate({ ...guide, id: 'guide-ahri' }),
      candidate({ ...guide, id: 'guide-amumu', hero: 'Amumu' }),
      candidate({ ...guide, id: 'guide-ahri-alt', augmentIds: [1048] }),
      candidate({ ...guide, id: 'guide-duplicate' }),
      candidate({ id: 'video' }),
      candidate({ id: 'video-duplicate', url: `${videoUrl}/`, hero: 'Amumu', augmentIds: [1088] }),
    ],
  });
}

test('keeps distinct builds from one guide and deduplicates canonical video URLs', () => {
  const radar = buildRadar();
  assert.deepEqual(radar.plays.filter(({ source }) => source === 'expcarry').map(({ id }) => id), [
    'guide-ahri', 'guide-amumu', 'guide-ahri-alt',
  ]);
  assert.deepEqual(radar.plays.filter(({ source }) => source === 'bilibili').map(({ id }) => id), ['video']);
  assert.deepEqual(radar.sourceCounts, { bilibili: 1, 'mayhem-meta': 3, expcarry: 3 });
  assert.equal(validateCommunityRadar(radar, data), radar);
});

test('applies the same deduplication rules to the other guide and video sources', () => {
  for (const [source, url, secondUrl, expectedCount] of [
    ['deeparam', 'https://deeparam.com/kitchen', 'https://deeparam.com/kitchen/', 2],
    ['manual', guideUrl, guideUrl, 2],
    ['youtube', 'https://www.youtube.com/watch?v=AbCdEf123_-', 'https://www.youtube.com/watch?v=AbCdEf123_-', 1],
    ['douyin', 'https://v.douyin.com/abc123', 'https://v.douyin.com/abc123/', 1],
  ]) {
    const radar = buildCommunityRadar({
      data, publishedAt, now,
      candidates: [
        candidate({ source, url }),
        candidate({ source, url: secondUrl, hero: 'Amumu' }),
        candidate({ source, url: secondUrl }),
      ],
    });
    assert.equal(radar.sourceCounts[source], expectedCount, source);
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
