import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { prepareCuratedCommunityCandidates } from '../scripts/collect-server-community-radar.mjs';
import { runCommunityVideoSync, selectRecentVideos, uploadIntakeToServer } from '../scripts/sync-community-videos.mjs';
import { atomicJSON } from '../services/data.mjs';
import { feedHash } from '../services/data-feed.mjs';
import {
  createGenerationCoverage, createGenerationRecipe, generationRelease, packGenerationBundle, projectGenerationBundle,
} from '../services/data-generation.mjs';
import { HEX_ITEMS_FEED_PATH, hexItemsFeedRelease } from '../services/hex-items-feed.mjs';
import { syncLiveServerSnapshot } from '../services/live-snapshot-sync.mjs';
import { PAIRS_FEED_PATH, pairsFeedRelease } from '../services/pairs-feed.mjs';
import { loadServerSeed, serverBuildJobs } from '../services/server-data-collector.mjs';
import { runCodex, validateLlmExtractionOutput } from '../services/subtitle-llm-extractor.mjs';
import { DEFAULT_BUILD_SOURCE } from '../src/core/build-source.mjs';
import { buildCommunityRadar } from '../src/core/community-radar.mjs';
import { pairApiUrl, pairSourceUrl } from '../src/core/pair-statistics.mjs';
import { extractPlaystylesFromTranscript, makeTranscriptRiftCombo } from '../src/core/transcript-playstyles.mjs';

const day = 86_400_000;
const now = Date.parse('2026-12-01T12:00:00.000Z');
const date = (age = 0) => new Date(now - age * day).toISOString();
const patch = '16.23';
const fixture = name => fileURLToPath(new URL('./fixtures/' + name + '/', import.meta.url));
const readJSON = async file => JSON.parse(await fs.readFile(file, 'utf8'));
const noNetwork = async () => { throw new TypeError('mock offline'); };

async function tempDir(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'rift-community-sync-test-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}

function video(number, overrides = {}) {
  const id = 'BV1' + String(number).padStart(9, '0');
  return {
    source: 'bilibili', id, url: 'https://www.bilibili.com/video/' + id + '/',
    title: '玩法演示', description: '', tags: [], publishedAt: date(1), views: 100,
    ...overrides,
  };
}

function playstyleSnapshot() {
  const champions = [
    ['Sett', '腕豪'], ['Yasuo', '亚索'], ['Malphite', '墨菲特'], ['Lucian', '卢锡安'], ['Nami', '娜美'], ['Diana', '黛安娜'],
  ].map(([id, name]) => ({ id, name, mechanics: { engage: { knockup: id === 'Malphite' } } }));
  const augments = [[1048, '珠光护手'], [1045, '炼狱导管'], [3018, '停用强化']].map(([id, name]) => ({
    id, name, key: 'ARAM_Augment' + id, catalogEnabled: id !== 3018,
  }));
  const items = {
    3084: { id: 3084, name: '心之钢', maps: { 12: true }, inStore: true },
    6653: { id: 6653, name: '兰德里的苦楚', maps: { 12: true }, inStore: true },
    3031: { id: 3031, name: '无尽之刃', maps: { 11: true }, inStore: true },
  };
  const hexBuilds = { Sett: { augmentStats: {
    schema: 1, patch, champion: 'Sett', source: 'Mayhem:Meta', fetchedAt: date(),
    sourceUrl: 'https://mayhemmeta.com/champions/sett?patch=' + patch,
    rows: [{ id: 1048, rarity: 'Gold', games: 150, withheld: false, winRate: 55, baselineWinRate: 51, pickRate: 9 }],
  } } };
  return {
    patch, version: patch + '.1', champions, augments, items, hexBuilds,
    sources: { augmentDescriptions: 'https://raw.communitydragon.org/' + patch + '/game/maps/modespecificdata/kiwi.bin.json' },
  };
}

function hexPost(number, overrides = {}) {
  return {
    ...video(number), transcriptSource: 'local-asr', mode: 'hex', hero: 'Sett',
    augmentIds: [1048], itemIds: [3084], kind: 'combo', discoveredPatch: patch, ingestedAt: date(),
    ...overrides,
  };
}

test('B radar preserves speech-only entities and recomputes patch, catalog, source and statistics evidence', () => {
  const data = playstyleSnapshot();
  const posts = [
    hexPost(1, { stats: { winRate: 100 } }),
    hexPost(2, { title: '亚索 玩法演示', description: '炼狱导管', tags: ['兰德里的苦楚'] }),
    hexPost(3, { augmentIds: [1048, 3018] }),
    hexPost(4, { discoveredPatch: '16.22' }),
    hexPost(5, { title: '26.22 玩法演示', patchMention: { normalized: patch } }),
    hexPost(6, { title: '26.23 玩法演示', patchMention: { normalized: '16.22' } }),
    hexPost(7, { publishedAt: date(40) }),
    hexPost(8, { publishedAt: null, ingestedAt: date(40) }),
    hexPost(9, { url: 'https://example.invalid/video' }),
    hexPost(10, { tags: ['云顶之弈'] }),
    video(11, { title: '海克斯大乱斗 腕豪 珠光护手' }),
  ];
  const candidates = prepareCuratedCommunityCandidates(posts, data, { now });
  const radar = buildCommunityRadar({ data, candidates, now, publishedAt: date() });
  assert.deepEqual(radar.plays.map(play => play.id), [posts[0].id, posts[1].id, posts[10].id]);
  assert.equal(radar.plays[0].hero, 'Sett');
  assert.deepEqual(radar.plays[0].augmentIds, [1048]);
  assert.deepEqual(radar.plays[0].itemIds, [3084]);
  assert.equal(radar.plays[0].stats.winRate, 55);
  assert.equal(radar.plays[1].hero, 'Sett');
  assert.deepEqual(radar.plays[1].augmentIds, [1048, 1045]);
  assert.deepEqual(radar.plays[1].itemIds, [3084, 6653]);
});

async function signedSnapshot({
  name = 'snapshot-16.21', sequence = 1, keyPair = generateKeyPairSync('ed25519'),
} = {}) {
  const seed = await loadServerSeed(fixture(name));
  const { game } = seed;
  const publishedAt = new Date().toISOString();
  const recipe = createGenerationRecipe(seed, serverBuildJobs(seed));
  const coverage = createGenerationCoverage(recipe);
  const bundle = projectGenerationBundle(seed, recipe, { coverage });
  const { files, assets } = packGenerationBundle(bundle, recipe, { coverage });
  const manifest = {
    schema: 3, patch: game.patch, version: game.version, sequence,
    publishedAt, checkedAt: publishedAt, files, recipe, coverage,
  };
  manifest.release = generationRelease(manifest);
  const { privateKey, publicKey } = keyPair;
  const keys = { test: publicKey.export({ type: 'spki', format: 'pem' }) };
  const responses = new Map();
  const serveManifest = (endpoint, value) => {
    const payload = Buffer.from(JSON.stringify(value));
    responses.set(endpoint, JSON.stringify({
      keyId: 'test', payload: payload.toString('base64'), signature: sign(null, payload, privateKey).toString('base64'),
    }));
  };
  const serveAsset = (endpoint, value) => {
    // The digest covers the publisher's actual JSON bytes, including whitespace.
    const raw = Buffer.from(JSON.stringify(value, null, 2));
    const packed = gzipSync(raw);
    const sha256 = feedHash(packed);
    const file = sha256 + '.json.gz';
    responses.set(endpoint.replace('latest.json', 'assets/' + file), packed);
    return { file, sha256, bytes: packed.length, rawSha256: feedHash(raw), rawBytes: raw.length };
  };
  serveManifest('/v3/latest.json', manifest);
  for (const file of Object.values(files)) responses.set('/v3/assets/' + file.file, assets[file.sha256]);

  const [first, second] = game.champions;
  const pairs = {
    schema: 1, source: 'OP.GG', patch: game.patch, ...DEFAULT_BUILD_SOURCE,
    entries: [{
      champion: first.id, role: 'mid', fetchedAt: publishedAt, rawSha256: 'a'.repeat(64),
      url: pairApiUrl(first.key, 'mid', DEFAULT_BUILD_SOURCE, game.patch),
      sourceUrl: pairSourceUrl(first.id, 'mid', DEFAULT_BUILD_SOURCE, game.patch),
      pairs: [{ champion: second.id, role: 'jungle', games: 100, wins: 52 }],
    }],
  };
  const pairsManifest = {
    schema: 1, kind: 'pair-statistics', provider: 'OP.GG', patch: game.patch, ...DEFAULT_BUILD_SOURCE,
    sequence: 1, publishedAt, coverage: { expected: 1, collected: 1, missingCount: 0 },
    file: serveAsset(PAIRS_FEED_PATH, pairs),
  };
  pairsManifest.release = pairsFeedRelease(pairsManifest);
  serveManifest(PAIRS_FEED_PATH, pairsManifest);

  const hexItems = {
    schema: 1, kind: 'hex-items', provider: 'Mayhem:Meta', patch: game.patch, publishedAt,
    champions: { Ahri: {
      champion: 'Ahri', patch: game.patch, source: 'Mayhem:Meta', fetchedAt: publishedAt,
      sourceUrl: 'https://mayhemmeta.com/champions/ahri?patch=' + game.patch,
      firstItems: [{ id: 6655, games: 180, winRate: 52, pickRate: 10, baselineWinRate: 50 }], coreBuilds: [],
    } },
  };
  const itemsManifest = {
    schema: 1, kind: 'hex-items', provider: 'Mayhem:Meta', patch: game.patch, publishedAt, sequence: 1,
    heroesWithStats: 1, totalHeroes: game.champions.length, file: serveAsset(HEX_ITEMS_FEED_PATH, hexItems),
  };
  itemsManifest.release = hexItemsFeedRelease(itemsManifest);
  serveManifest(HEX_ITEMS_FEED_PATH, itemsManifest);
  return { bundle, manifest, keyPair, keys, responses, pairs, hexItems };
}

test('live snapshot verifies all feeds, reuses a signed release and falls back when offline or tampered', async t => {
  const root = await tempDir(t);
  const { bundle, manifest, keys, responses, pairs, hexItems } = await signedSnapshot();
  const cacheDir = path.join(root, 'live');
  const fallbackDir = fixture('snapshot-16.20');
  const requests = [];
  const fetcher = async (url, options) => {
    assert.equal(options.redirect, 'error');
    assert.equal(options.credentials, 'omit');
    const endpoint = new URL(url).pathname;
    requests.push(endpoint);
    const bytes = responses.get(endpoint);
    return bytes ? new Response(bytes) : new Response(null, { status: 404 });
  };
  const options = { cacheDir, fallbackDir, fetcher, keys };
  const fresh = await syncLiveServerSnapshot(options);
  assert.equal(fresh.source, 'live-server');
  assert.equal(fresh.release, manifest.release);
  assert.equal(fresh.patch, manifest.patch);
  assert.equal(fresh.version, manifest.version);
  assert.deepEqual(fresh.data.hexBuilds, bundle['hex-builds'].entries);
  assert.deepEqual(fresh.data.pairStatistics, pairs);
  assert.deepEqual(fresh.data.hexItemStats, hexItems);
  assert.equal(requests.filter(endpoint => endpoint.startsWith('/v3/assets/')).length, Object.keys(manifest.files).length);
  assert.ok(requests.includes(PAIRS_FEED_PATH));
  assert.ok(requests.includes(HEX_ITEMS_FEED_PATH));

  requests.length = 0;
  assert.deepEqual(await syncLiveServerSnapshot(options), { ...fresh, source: 'live-cache' });
  assert.deepEqual(requests, ['/v3/latest.json']);
  assert.deepEqual(await syncLiveServerSnapshot({ ...options, fetcher: noNetwork }), { ...fresh, source: 'live-cache' });

  // A second CLI can read the committed release while the first is checking B.
  const started = Promise.withResolvers(), resume = Promise.withResolvers();
  const checking = syncLiveServerSnapshot({ ...options, fetcher: async (...args) => {
    started.resolve();
    await resume.promise;
    return fetcher(...args);
  } });
  await started.promise;
  let concurrentRequests = 0;
  try {
    const second = await syncLiveServerSnapshot({ ...options, fetcher: async () => {
      concurrentRequests++;
      throw Error('unexpected concurrent refresh');
    } });
    assert.equal(second.source, 'live-cache');
    assert.equal(second.release, fresh.release);
    assert.equal(concurrentRequests, 0);
  } finally {
    resume.resolve();
    await checking;
  }

  const meta = await readJSON(path.join(cacheDir, 'meta.json'));
  assert.equal(meta.release, manifest.release);
  const gamePath = path.join(cacheDir, meta.directory, 'game.json');
  const bytes = await fs.readFile(gamePath);
  bytes[0] ^= 1;
  await fs.writeFile(gamePath, bytes);
  const bundled = await syncLiveServerSnapshot({ ...options, fetcher: noNetwork });
  assert.equal(bundled.source, 'bundled-fallback');
  assert.equal(bundled.release, null);
  assert.equal(bundled.patch, '16.20');
  assert.ok(Object.keys(bundled.data.hexBuilds).length > 0);

  const envelope = JSON.parse(responses.get('/v3/latest.json'));
  envelope.signature = Buffer.alloc(64).toString('base64');
  responses.set('/v3/latest.json', JSON.stringify(envelope));
  requests.length = 0;
  assert.equal((await syncLiveServerSnapshot(options)).source, 'bundled-fallback');
  assert.deepEqual(requests, ['/v3/latest.json']);
});

test('an authenticated live cache survives a signed older game generation', async t => {
  const root = await tempDir(t);
  const newest = await signedSnapshot({ sequence: 101 });
  const older = await signedSnapshot({ name: 'snapshot-16.20', sequence: 102, keyPair: newest.keyPair });
  const cacheDir = path.join(root, 'live');
  const fallbackDir = fixture('snapshot-16.20');
  const requests = [];
  let served = newest;
  const fetcher = async url => {
    const endpoint = new URL(url).pathname;
    requests.push(endpoint);
    const bytes = served.responses.get(endpoint);
    return bytes ? new Response(bytes) : new Response(null, { status: 404 });
  };
  const options = { cacheDir, fallbackDir, fetcher, keys: newest.keys };
  const fresh = await syncLiveServerSnapshot(options);
  assert.equal(fresh.source, 'live-server');
  assert.equal(fresh.patch, '16.21');

  requests.length = 0;
  served = older;
  assert.deepEqual(await syncLiveServerSnapshot(options), { ...fresh, source: 'live-cache' });
  assert.deepEqual(requests, ['/v3/latest.json']);
  assert.equal((await readJSON(path.join(cacheDir, 'meta.json'))).release, fresh.release);
});

test('selection filters old, noisy, cached and duplicate videos before filling both quotas', () => {
  const cached = video(1, { publishedAt: date(0.1) });
  const newest = video(2, { publishedAt: date(0.2), views: 200 });
  const tied = video(3, { publishedAt: date(0.2), views: 50 });
  const overflow = video(4, { publishedAt: date(2), views: tied.views });
  const old = video(5, { publishedAt: date(15) });
  const undated = video(6, { publishedAt: null });
  const hexVideos = [
    video(7, { title: '云顶之弈海克斯玩法', publishedAt: date(0.05) }),
    video(8, { tags: ['Wild Rift'], publishedAt: date(0.05) }),
    video(9, { description: '皮肤特效展示', publishedAt: date(0.05) }),
    old, undated, tied, { ...newest, url: newest.url.slice(0, -1), views: 10 }, cached, newest, overflow,
  ];
  const riftVideos = [video(10, { publishedAt: date(3) }), video(11, { publishedAt: date(1) })];
  const options = { hexVideos, riftVideos, cachedUrls: new Set([cached.url]), now, maxAgeDays: 14, limit: 4, hexQuota: 2 };
  const selected = selectRecentVideos(options);
  assert.deepEqual(selected.filter(post => post.track === 'hex').map(post => post.url), [newest.url, tied.url]);
  assert.deepEqual(selected.filter(post => post.track === 'rift').map(post => post.url), [riftVideos[1].url, riftVideos[0].url]);
  assert.equal(selected.length, 4);

  const backfill = selectRecentVideos({ ...options, riftVideos: [newest, riftVideos[1]] });
  assert.equal(backfill.length, 4);
  assert.equal(backfill.filter(post => post.url === newest.url).length, 1);
  assert.ok(backfill.some(post => post.url === overflow.url));
  assert.ok(selectRecentVideos({ ...options, includeCached: true }).some(post => post.url === cached.url));
  assert.deepEqual(selectRecentVideos({ ...options, hexVideos: [undated], riftVideos: [] }).map(post => post.url), [undated.url]);
});

test('an undated copy cannot hide the date of a known stale video', () => {
  const old = video(12, { publishedAt: date(15) });
  const undatedCopy = { ...old, url: old.url.slice(0, -1), publishedAt: null };
  const undated = video(13, { publishedAt: null });
  const posts = selectRecentVideos({ hexVideos: [old], riftVideos: [undatedCopy, undated], now, maxAgeDays: 14 });
  assert.deepEqual(posts.map(post => post.url), [undated.url]);
});

test('filters Rift entertainment unless metadata includes a strategy signal and keeps playful Hex videos', () => {
  const playfulHex = video(22, { title: '海斗整活老牛' });
  const teaching = video(23, { title: '下路双排组合上分教学' });
  const taggedTeaching = video(24, { title: '双排饭堂', tags: ['连招'] });
  const riftVideos = [
    video(25, { title: '双排饭堂🤡' }),
    video(26, { title: '369红温切片' }),
    video(27, { description: '主播搞笑名场面' }),
    playfulHex, teaching, taggedTeaching,
  ];
  const selected = selectRecentVideos({ hexVideos: [playfulHex], riftVideos, now });
  assert.deepEqual(selected.filter(post => post.track === 'hex').map(post => post.url), [playfulHex.url]);
  assert.deepEqual(selected.filter(post => post.track === 'rift').map(post => post.url), [teaching.url, taggedTeaching.url]);
});

test('ranks recent videos by views, guide signal, publication time and canonical URL', () => {
  const rawVod = video(14, { title: '海克斯大乱斗7', publishedAt: date(1 / 24), views: 0 });
  const guide = video(15, { title: '海斗4.0人马套路教学', publishedAt: date(3), views: 18_000 });
  const stale = video(16, { title: '海斗攻略', publishedAt: date(15), views: 500_000 });
  const popularVod = video(17, { title: '海克斯大乱斗8', views: 80_000 });
  const taggedGuide = video(18, { title: '海斗4.0人马', tags: ['Build'], publishedAt: date(14), views: 18_000 });
  const describedGuide = video(19, { title: '海斗4.0薇恩', description: '讲解薇恩强化与出装', publishedAt: date(3), views: 18_000 });
  const tiedVod = video(20, { title: '海克斯大乱斗9', publishedAt: date(0.5), views: 18_000 });
  const unknownViews = video(21, { title: '海斗攻略', views: undefined });
  const hexVideos = [rawVod, stale, popularVod, taggedGuide, describedGuide, tiedVod, unknownViews, guide];
  const options = { hexVideos, now, maxAgeDays: 14 };

  assert.deepEqual(selectRecentVideos({ ...options, limit: 1 }).map(post => post.url), [popularVod.url]);
  assert.deepEqual(selectRecentVideos(options).map(post => post.url), [
    popularVod.url, guide.url, describedGuide.url, taggedGuide.url, tiedVod.url, rawVod.url, unknownViews.url,
  ]);
});

test('defaults to 50 videos with 45 Hex slots and fills unused slots from either track', () => {
  const hexVideos = Array.from({ length: 50 }, (_, index) => video(100 + index));
  const riftVideos = Array.from({ length: 50 }, (_, index) => video(200 + index));
  const counts = options => {
    const selected = selectRecentVideos({ now, ...options });
    return ['hex', 'rift'].map(track => selected.filter(post => post.track === track).length);
  };

  assert.deepEqual(counts({ hexVideos, riftVideos }), [45, 5]);
  assert.deepEqual(counts({ hexVideos: hexVideos.slice(0, 10), riftVideos }), [10, 40]);
  assert.deepEqual(counts({ hexVideos, riftVideos: riftVideos.slice(0, 2) }), [48, 2]);
});

const sshHost = 'rift-buddy-data';
const sshOptions = ['-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes'];
const remoteCommand = 'sudo install -m 640 -o riftdata -g riftdata /tmp/community-intake.json /var/lib/rift-buddy-data/updates/community-intake.json && rm -f /tmp/community-intake.json && sudo systemctl start rift-buddy-community-radar.service';

function runPaths(root) {
  return {
    cacheDir: path.join(root, 'subtitle-cache'),
    snapshotDir: path.join(root, 'live-server-snapshot'),
    hexIntake: path.join(root, 'community-intake.json'),
    riftStore: path.join(root, 'rift-combos.json'),
    logDir: path.join(root, 'community-sync-logs'),
  };
}

function mockDiscovery({ hex = [], rift = [] } = {}, calls = []) {
  const search = (site, keywords) => {
    calls.push([site, keywords]);
    const posts = keywords?.[0] === '海克斯大乱斗 套路' ? hex : rift;
    return { posts: posts.filter(post => post.source === site), blocked: null };
  };
  return {
    fetchBilibiliHexVideos: async ({ keywords } = {}) => search('bilibili', keywords),
    fetchYouTubeHexVideos: async ({ keywords } = {}) => search('youtube', keywords),
  };
}

function transcript(post, speech, transcriptSource = 'local-asr') {
  return { ...post, transcriptSource, text: speech, segments: [{ start: 0, end: 15, text: speech }], cached: false };
}

function liveResult(data) {
  return { data, source: 'live-server', patch: data.patch, version: data.version, release: 'a'.repeat(64) };
}

test('sync discovers both tracks, refines transcribed plays, revalidates stores, publishes and rotates logs', async t => {
  const options = runPaths(await tempDir(t));
  const data = playstyleSnapshot();
  const previousData = structuredClone(data);
  previousData.patch = '16.22';
  previousData.champions.find(hero => hero.id === 'Diana').mechanics.engage.knockup = true;
  const existingHex = hexPost(21);
  const previousCombo = (number, heroes, excerpt) => makeTranscriptRiftCombo({
    post: video(number), heroes, itemIds: [3031], tags: ['控制链'], excerpt, startSec: 5, endSec: 12,
  }, previousData);
  const stable = previousCombo(31, ['Lucian', 'Nami'], '娜美的水泡命中后，卢锡安接输出。');
  const changed = previousCombo(32, ['Diana', 'Malphite'], '石头人击飞后，皎月跟进接控制。');
  await atomicJSON(options.hexIntake, { entries: [
    existingHex, existingHex, hexPost(22, { augmentIds: [3018] }),
    hexPost(23, { publishedAt: date(40) }), hexPost(24, { discoveredPatch: previousData.patch }),
  ] });
  await atomicJSON(options.riftStore, { entries: [stable, stable, changed] });

  const unrelatedLog = 'keep.txt';
  await fs.mkdir(options.logDir);
  await fs.writeFile(path.join(options.logDir, unrelatedLog), 'keep');
  await Promise.all(Array.from({ length: 16 }, (_, offset) => {
    const name = 'run-202611' + String(offset + 1).padStart(2, '0') + '-123456.json';
    return fs.writeFile(path.join(options.logDir, name), '{}');
  }));
  const hex = video(41, { publishedAt: date(0.1) });
  const unavailable = video(42, { publishedAt: date(0.2) });
  const cached = video(43, { publishedAt: date(0.01) });
  const rift = video(44, {
    source: 'youtube', id: 'YouTubeTest', url: 'https://www.youtube.com/watch?v=YouTubeTest', publishedAt: date(0.4),
  });
  const hash = createHash('sha256').update(cached.url).digest('hex');
  await atomicJSON(path.join(options.cacheDir, hash + '.json'), {
    ...transcript(cached, '已经处理过了'), author: null, durationSec: 15, language: 'zh',
  });
  const postByUrl = new Map([hex, unavailable, rift].map(post => [post.url, post]));
  const discoverCalls = [];
  const transcriptCalls = [];
  const modelCalls = [];
  const subprocesses = [];
  const result = await runCommunityVideoSync({ ...options, limit: 3, hexQuota: 2, llm: 'codex', asrModel: 'medium' }, {
    ...mockDiscovery({ hex: [cached, hex, unavailable], rift: [rift] }, discoverCalls),
    now: () => now,
    syncLiveServerSnapshot: async request => {
      assert.equal(request.cacheDir, options.snapshotDir);
      return liveResult(data);
    },
    fetchVideoTranscript: async (input, request) => {
      transcriptCalls.push(input.url);
      assert.equal(request.data, data);
      assert.equal(request.cacheDir, options.cacheDir);
      assert.equal(request.allowAsr, true);
      assert.equal(request.asrModel, 'medium');
      if (input.url === unavailable.url) throw Error('mock ASR failure');
      const text = input.url === hex.url ? '腕豪这里选择珠光护手与心之钢。' : '亚索加墨菲特，击飞接大招。';
      return transcript(postByUrl.get(input.url), text);
    },
    extractPlaystylesWithLlm: async request => {
      modelCalls.push(request.post.url);
      assert.equal(request.runner, 'codex');
      assert.equal(request.post.transcriptSource, 'local-asr');
      assert.equal(request.transcript, request.segments[0].text);
      const value = request.post.url === hex.url ? {
        mode: 'hex', hexPlays: [{ hero: 'Sett', augments: [1048], items: [3084], summary: '靠护盾续航' }], riftCombos: [],
      } : {
        mode: 'rift', hexPlays: [], riftCombos: [{
          heroes: ['Yasuo', 'Malphite'], roles: ['mid', 'top'], items: [3031], synergy: ['击飞联动'], summary: '击飞接大招',
        }],
      };
      return validateLlmExtractionOutput(value, { ...request, clock: () => date() });
    },
    extractPlaystylesFromTranscript: () => assert.fail('expected the model-assisted branch'),
    execFile: async (bin, args, processOptions) => {
      assert.equal(processOptions.shell, false);
      subprocesses.push([bin, args]);
      if (bin === 'scp') {
        const { entries } = await readJSON(options.hexIntake);
        assert.deepEqual(new Set(entries.map(post => post.url)), new Set([hex.url, existingHex.url]));
      }
      return { stdout: '', stderr: '' };
    },
  });
  assert.deepEqual(discoverCalls.filter(([site]) => site === 'bilibili').map(([, keywords]) => keywords), [
    ['海克斯大乱斗 套路', '海克斯大乱斗 玩法', '海克斯大乱斗 强化 搭配', '海克斯大乱斗 出装',
      '海斗4.0 套路', '海克斯大乱斗 符文 组合', '海克斯大乱斗 黑科技'],
    ['英雄联盟 双排 套路 组合', '英雄联盟 下路组合 上分', 'LOL 中野联动 配合'],
  ]);
  assert.deepEqual(discoverCalls.filter(([site]) => site === 'youtube').map(([, keywords]) => keywords), [
    ['海克斯大乱斗 套路', '海克斯大乱斗 出装 玩法', 'ARAM Mayhem builds augments'],
    ['League of Legends duo combo synergy'],
  ]);
  assert.deepEqual(transcriptCalls, [hex.url, unavailable.url, rift.url]);
  assert.deepEqual(modelCalls, [hex.url, rift.url]);
  assert.deepEqual(result.errors, [{ stage: 'video', url: unavailable.url, error: 'mock ASR failure' }]);
  assert.deepEqual(result.videos.filter(row => !row.error).map(row => row.url), [hex.url, rift.url]);
  assert.equal(result.patch, patch);
  assert.equal(result.source, 'live-server');
  assert.deepEqual(result.upload, { uploaded: true, remoteTriggered: true });
  assert.deepEqual(subprocesses, [
    ['scp', [...sshOptions, options.hexIntake, sshHost + ':/tmp/community-intake.json']],
    ['ssh', [...sshOptions, sshHost, remoteCommand]],
  ]);

  const hexEntries = (await readJSON(options.hexIntake)).entries;
  assert.equal(hexEntries.length, 2);
  const newPlay = hexEntries.find(post => post.url === hex.url);
  assert.deepEqual([newPlay.hero, newPlay.augmentIds, newPlay.itemIds], ['Sett', [1048], [3084]]);
  assert.equal(newPlay.stats.winRate, 55);
  const riftEntries = (await readJSON(options.riftStore)).entries;
  assert.equal(riftEntries.length, 3);
  assert.deepEqual(riftEntries.find(combo => combo.url === rift.url).heroes, ['Yasuo', 'Malphite']);
  const retained = riftEntries.find(combo => combo.url === stable.url);
  assert.equal(retained.discoveredPatch, '16.22');
  assert.equal(retained.status, 'valid');
  const review = riftEntries.find(combo => combo.url === changed.url);
  assert.equal(review.status, 'needs-review');
  assert.deepEqual(review.changedChampions, ['Diana']);
  assert.deepEqual(review.reasons, ['mechanics-changed']);

  const logs = await fs.readdir(options.logDir);
  const timestamped = logs.filter(name => /^run-\d{8}-\d{6}\.json$/u.test(name)).sort();
  assert.equal(timestamped.length, 14);
  assert.ok(!logs.includes('run-20261101-123456.json'));
  assert.ok(logs.includes(unrelatedLog));
  assert.deepEqual(await readJSON(path.join(options.logDir, 'latest.json')), result);
  assert.deepEqual(await readJSON(path.join(options.logDir, timestamped.at(-1))), result);
});

test('subtitle-only deterministic run skips subprocess upload and caps both revalidated stores', async t => {
  const options = runPaths(await tempDir(t));
  const data = playstyleSnapshot();
  const post = video(51);
  const existingCombo = makeTranscriptRiftCombo({ post: video(52), heroes: ['Lucian', 'Nami'], itemIds: [3031] }, data);
  const previousHex = Array.from({ length: 105 }, (_, index) => hexPost(100 + index));
  const previousRift = Array.from({ length: 205 }, (_, index) => ({
    ...existingCombo, ...video(300 + index),
  }));
  await atomicJSON(options.hexIntake, { entries: previousHex });
  await atomicJSON(options.riftStore, { entries: previousRift });

  let transcriptions = 0, extractions = 0, remoteCalls = 0;
  const result = await runCommunityVideoSync({ ...options, noAsr: true, noUpload: true, llm: 'none' }, {
    ...mockDiscovery({ hex: [post] }),
    now: () => now,
    syncLiveServerSnapshot: async () => liveResult(data),
    fetchVideoTranscript: async (input, request) => {
      transcriptions++;
      assert.equal(input.url, post.url);
      assert.equal(request.allowAsr, false);
      assert.equal(request.asrModel, 'small');
      return transcript(post, '海斗腕豪选珠光护手，出心之钢。', 'subtitle');
    },
    extractPlaystylesFromTranscript: request => {
      extractions++;
      return extractPlaystylesFromTranscript({ ...request, clock: () => date() });
    },
    extractPlaystylesWithLlm: async () => assert.fail('expected deterministic extraction'),
    execFile: async () => { remoteCalls++; },
  });
  assert.deepEqual(result.errors, []);
  assert.equal(transcriptions, 1);
  assert.equal(extractions, 1);
  assert.equal(remoteCalls, 0);
  const hex = (await readJSON(options.hexIntake)).entries;
  assert.equal(hex.length, 100);
  assert.ok(hex.some(entry => entry.url === post.url));
  assert.equal((await readJSON(options.riftStore)).entries.length, 200);
});

test('sync defers when the bundled patch is older than the stored Hex observations', async t => {
  const options = runPaths(await tempDir(t));
  const data = { ...playstyleSnapshot(), patch: '16.9', version: '16.9.1' };
  const existingHex = Buffer.from(JSON.stringify({ entries: [hexPost(71)] }, null, 2) + '\n');
  const existingRift = Buffer.from('{\n  "entries": []\n}\n');
  await fs.writeFile(options.hexIntake, existingHex);
  await fs.writeFile(options.riftStore, existingRift);
  const calls = [];
  const unexpected = operation => async () => {
    calls.push(operation);
    throw Error('unexpected ' + operation);
  };
  const result = await runCommunityVideoSync(options, {
    now: () => now,
    syncLiveServerSnapshot: async () => ({ ...liveResult(data), source: 'bundled-fallback', release: null }),
    fetchBilibiliHexVideos: unexpected('Bilibili discovery'),
    fetchYouTubeHexVideos: unexpected('YouTube discovery'),
    fetchVideoTranscript: unexpected('transcription'),
    extractPlaystylesWithLlm: unexpected('model'),
    execFile: unexpected('upload'),
  });
  assert.equal(result.source, 'bundled-fallback');
  assert.ok(typeof result.deferred === 'string' && result.deferred.length > 0);
  assert.deepEqual(calls, []);
  assert.deepEqual(result.discovery, []);
  assert.deepEqual(result.videos, []);
  assert.equal(result.upload.uploaded, false);
  assert.deepEqual(await fs.readFile(options.hexIntake), existingHex);
  assert.deepEqual(await fs.readFile(options.riftStore), existingRift);
  assert.deepEqual(await readJSON(path.join(options.logDir, 'latest.json')), result);
});

test('existing raw posts sharing a URL retain their distinct Hex matches', async t => {
  const options = runPaths(await tempDir(t));
  const data = playstyleSnapshot();
  const post = video(72);
  await atomicJSON(options.hexIntake, { entries: [
    { ...post, id: 'legacy-a', title: '海克斯大乱斗 腕豪 珠光护手' },
    { ...post, id: 'legacy-b', title: '海克斯大乱斗 亚索 炼狱导管' },
  ] });
  const result = await runCommunityVideoSync({ ...options, noUpload: true }, {
    ...mockDiscovery(),
    now: () => now,
    syncLiveServerSnapshot: async () => liveResult(data),
    execFile: async () => assert.fail('expected a local-only run'),
  });
  assert.deepEqual(result.errors, []);
  assert.deepEqual((await readJSON(options.hexIntake)).entries.map(row => [row.id, row.hero]).sort(), [
    ['legacy-a', 'Sett'], ['legacy-b', 'Yasuo'],
  ]);
});

test('upload validates the host and records either subprocess failure', async t => {
  const file = path.join(await tempDir(t), 'intake with spaces.json');
  const calls = [];
  const execute = async bin => {
    calls.push(bin);
    throw Error('mock scp failure');
  };
  for (const host of ['data;injected', '-F']) {
    const invalid = await uploadIntakeToServer(file, host, execute);
    assert.equal(invalid.uploaded, false);
    assert.equal(typeof invalid.error, 'string');
  }
  assert.deepEqual(calls, []);

  const failedCopy = await uploadIntakeToServer(file, sshHost, execute);
  assert.equal(failedCopy.uploaded, false);
  assert.equal(typeof failedCopy.error, 'string');
  assert.deepEqual(calls, ['scp']);

  calls.length = 0;
  const failedRemote = await uploadIntakeToServer(file, sshHost, async (bin, args) => {
    calls.push(bin);
    if (bin === 'ssh') throw Error('mock service start failure');
    assert.equal(args.at(-2), file);
    return { stdout: '' };
  });
  assert.equal(failedRemote.uploaded, false);
  assert.equal(typeof failedRemote.error, 'string');
  assert.deepEqual(calls, ['scp', 'ssh']);
});

test('Codex uses a bounded last-message file, falls back to stdout and removes its temp directory', async () => {
  const prompt = 'Extract this subtitle as JSON';
  const modelOutput = JSON.stringify({
    mode: 'hex', hexPlays: [{ hero: 'Sett', augments: [1048], items: [3084] }], riftCombos: [],
  });
  const executable = 'codex.exe';
  let directory;
  const fromFile = await runCodex(prompt, {
    executable, env: { RIFT_BUDDY_LLM_MODEL: 'override', RIFT_BUDDY_LLM_EFFORT: 'low' },
    execute: async (bin, args, options, input) => {
      assert.equal(bin, executable);
      assert.equal(input, prompt);
      assert.equal(options.timeout, 120_000);
      assert.equal(args[args.indexOf('-m') + 1], 'override');
      assert.ok(args.includes('model_reasoning_effort="low"'));
      const outFile = args[args.indexOf('--output-last-message') + 1];
      directory = path.dirname(outFile);
      assert.ok(path.basename(directory).startsWith('rift-codex-llm-'));
      await fs.writeFile(outFile, modelOutput);
      return { stdout: 'CLI progress' };
    },
  });
  assert.equal(fromFile, modelOutput);
  assert.deepEqual(validateLlmExtractionOutput(fromFile, {
    post: video(61), transcript: '腕豪珠光护手心之钢', data: playstyleSnapshot(), clock: () => date(),
  }).hexPlays.map(play => play.hero), ['Sett']);
  await assert.rejects(fs.access(directory), { code: 'ENOENT' });

  const fromStdout = await runCodex(prompt, {
    executable, env: {},
    execute: async (bin, args) => {
      assert.equal(args[args.indexOf('-m') + 1], 'gpt-6.2-sol');
      assert.ok(args.includes('model_reasoning_effort="medium"'));
      directory = path.dirname(args[args.indexOf('--output-last-message') + 1]);
      return { stdout: modelOutput };
    },
  });
  assert.equal(fromStdout, modelOutput);
  await assert.rejects(fs.access(directory), { code: 'ENOENT' });

  await assert.rejects(runCodex(prompt, {
    executable,
    execute: async (bin, args) => {
      const outFile = args[args.indexOf('--output-last-message') + 1];
      directory = path.dirname(outFile);
      await fs.writeFile(outFile, 'partial response');
      throw Error('mock timeout');
    },
  }), /mock timeout/);
  await assert.rejects(fs.access(directory), { code: 'ENOENT' });
});
