import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { loadHexBuilds } from '../services/build-cache.mjs';
import {
  collectCommunityCandidates, fetchBilibiliHexVideos, fetchYouTubeHexVideos,
  MAX_COMMUNITY_INTAKE_BYTES, parseBilibiliSearchHtml, parseYouTubeSearchHtml, readCommunityIntake,
} from '../services/community-collectors.mjs';
import { atomicJSON, loadSnapshot } from '../services/data.mjs';
import { loadPairStatisticsCache } from '../services/pair-statistics-cache.mjs';
import { extractPlaystylesWithLlm } from '../services/subtitle-llm-extractor.mjs';
import { extractCommunityEntities } from '../src/core/community-extractor.mjs';
import { isAllowedCommunityUrl } from '../src/core/community-radar.mjs';
import {
  buildTranscriptIndexes, extractPlaystylesFromTranscript, revalidateHexPlays, revalidateRiftCombos,
} from '../src/core/transcript-playstyles.mjs';

const HEX_LIMIT = 100;
const RIFT_LIMIT = 200;
const VIDEO_SOURCES = ['bilibili', 'youtube'];
const MAX_SEARCH_RESPONSE_BYTES = 4_000_000;
const USAGE = [
  'Usage: pnpm community:video [--url <url>]... [--file <path>]... [--from-discover]',
  '       pnpm community:video [--revalidate-rift <file>] [--revalidate-hex <file>] [--data-dir <dir>] [--json]',
  '',
  '  --mode auto|hex|rift         Track selection (default auto)',
  '  --limit <n>                  Maximum discovered videos (default 5)',
  '  --no-asr                     Use existing subtitles or transcript text only',
  '  --asr-model <name>           Local ASR model (default small)',
  '  --cache-dir <dir>            Transcript cache (default .local/subtitle-cache)',
  '  --data-dir <dir>             Snapshot and evidence directory (default data)',
  '  --out-hex-intake <file>      Merge verified Hex candidates into community intake',
  '  --out-rift-store <file>      Merge Rift combos into a local playbook',
  '  --llm openai|codex           Enable optional LLM refinement',
  '  --json                       Emit a JSON summary',
].join('\n');

const text = value => typeof value === 'string' ? value : '';
const urlKey = value => text(value).replace(/\/$/u, '');
const sortedIds = ids => [...ids].sort();
const sameIds = (a, b) => JSON.stringify(sortedIds(a)) === JSON.stringify(sortedIds(b));
const isHexCandidate = value => value?.mode === 'hex' && Array.isArray(value.augmentIds) && Array.isArray(value.itemIds);
const isRiftCombo = value => Array.isArray(value?.heroes);
const pathKey = file => process.platform === 'win32' ? path.resolve(file).toLowerCase() : path.resolve(file);

class CliError extends Error {}

function parseOptions() {
  let values;
  try {
    ({ values } = parseArgs({ options: {
      url: { type: 'string', multiple: true, default: [] },
      file: { type: 'string', multiple: true, default: [] },
      'from-discover': { type: 'boolean' },
      limit: { type: 'string', default: '5' },
      mode: { type: 'string', default: 'auto' },
      'no-asr': { type: 'boolean' },
      'asr-model': { type: 'string', default: 'small' },
      'cache-dir': { type: 'string', default: '.local/subtitle-cache' },
      'data-dir': { type: 'string', default: 'data' },
      'out-hex-intake': { type: 'string' },
      'out-rift-store': { type: 'string' },
      'revalidate-hex': { type: 'string' },
      'revalidate-rift': { type: 'string' },
      llm: { type: 'string' },
      json: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    } }));
  } catch {
    throw new CliError('invalid-arguments');
  }
  if (values.help) return values;
  const hasInputs = values.url.length || values.file.length || values['from-discover'];
  const hasRevalidation = values['revalidate-hex'] !== undefined || values['revalidate-rift'] !== undefined;
  const targets = [values['out-hex-intake'], values['out-rift-store']].filter(file => file !== undefined);
  if ((!hasInputs && !hasRevalidation) ||
      (hasRevalidation && (hasInputs || targets.length || values.llm !== undefined)) ||
      !['auto', 'hex', 'rift'].includes(values.mode) ||
      (values.llm !== undefined && !['openai', 'codex'].includes(values.llm)) ||
      !/^\d+$/u.test(values.limit) || !Number.isSafeInteger(Number(values.limit)) || Number(values.limit) < 1 ||
      Object.values(values).some(value => typeof value === 'string' && !value.trim()) ||
      [...values.url, ...values.file].some(value => !value.trim())) {
    throw new CliError('invalid-arguments');
  }
  const targetPaths = targets.map(pathKey);
  if (new Set(targetPaths).size !== targets.length || values.file.some(file => targetPaths.includes(pathKey(file)))) {
    throw new CliError('conflicting-output-paths');
  }
  return values;
}

async function snapshot(directory) {
  try {
    const data = await loadSnapshot(directory);
    const [hexBuilds, pairStatistics] = await Promise.all([
      loadHexBuilds([directory], data),
      loadPairStatisticsCache([path.join(directory, 'pair-statistics.json')], data),
    ]);
    return { ...data, hexBuilds, pairStatistics };
  } catch {
    throw new CliError('snapshot-unavailable');
  }
}

function discoveryStatus(result) {
  return {
    fetched: result.fetched ?? result.posts.length,
    status: result.blocked ? 'blocked' : result.error ? 'failed' : 'ok',
  };
}

function captureHexSearchPosts(posts) {
  return async (url, options) => {
    const response = await fetch(url, options);
    if (!response.ok || !response.body?.pipeThrough) return response;
    const parse = new URL(url).hostname === 'search.bilibili.com' ? parseBilibiliSearchHtml : parseYouTubeSearchHtml;
    const chunks = [];
    let bytes = 0;
    // Reuse the collector's bounded HTTP stream so videos with neutral titles reach transcript extraction.
    const stream = response.body.pipeThrough(new TransformStream({
      transform(chunk, controller) {
        bytes += chunk.byteLength;
        if (bytes <= MAX_SEARCH_RESPONSE_BYTES) chunks.push(chunk);
        controller.enqueue(chunk);
      },
      flush() {
        if (bytes > MAX_SEARCH_RESPONSE_BYTES) return;
        const hits = parse(Buffer.concat(chunks, bytes).toString('utf8'));
        posts.push(...hits.slice(0, 25));
      },
    }));
    return new Response(stream, { status: response.status, headers: response.headers });
  };
}

async function discoverVideos({ data, mode, limit }) {
  const posts = [];
  const summary = { hex: null, rift: null, selected: 0 };
  if (mode !== 'rift') {
    const rawPosts = [];
    const { candidates, stats } = await collectCommunityCandidates({
      data, sources: VIDEO_SOURCES, fetcher: captureHexSearchPosts(rawPosts),
    });
    posts.push(...candidates, ...rawPosts);
    summary.hex = Object.fromEntries(Object.entries(stats.bySource).map(([source, result]) => [source, discoveryStatus(result)]));
  }
  if (mode !== 'hex') {
    const [bilibili, youtube] = await Promise.all([
      fetchBilibiliHexVideos({ keywords: ['英雄联盟 召唤师峡谷 双排 组合'] }),
      fetchYouTubeHexVideos({ keywords: ['League of Legends ranked duo combo synergy'] }),
    ]);
    posts.push(...bilibili.posts, ...youtube.posts);
    summary.rift = { bilibili: discoveryStatus(bilibili), youtube: discoveryStatus(youtube) };
  }
  const unique = new Map();
  const cutoff = Date.now() - 35 * 86_400_000;
  for (const post of posts) {
    if (!isAllowedCommunityUrl(post.url) || Date.parse(post.publishedAt) < cutoff) continue;
    const key = urlKey(post.url);
    if (!unique.has(key)) unique.set(key, post);
  }
  const published = post => Date.parse(post.publishedAt) || 0;
  const selected = [...unique.values()].sort((a, b) =>
    published(b) - published(a) || (b.views ?? 0) - (a.views ?? 0)).slice(0, limit);
  summary.selected = selected.length;
  return { selected, summary };
}

async function readStore(file, keys, isEntry, { optional = false } = {}) {
  try {
    const stat = await fs.lstat(file);
    if (!stat.isFile() || stat.size > MAX_COMMUNITY_INTAKE_BYTES) throw new Error();
    const bytes = await fs.readFile(file);
    if (bytes.length > MAX_COMMUNITY_INTAKE_BYTES) throw new Error();
    const root = JSON.parse(bytes);
    const entries = Array.isArray(root) ? root : keys.map(key => root?.[key]).find(Array.isArray);
    if (!entries || !entries.every(isEntry)) throw new Error();
    return entries;
  } catch (error) {
    if (optional && error.code === 'ENOENT') return [];
    throw new CliError('invalid-or-unreadable-store');
  }
}

function mergeEntries(incoming, existing, key, limit) {
  const entries = new Map();
  for (const entry of [...incoming, ...existing]) {
    const identity = key(entry);
    if (!entries.has(identity)) entries.set(identity, entry);
    if (entries.size === limit) break;
  }
  return [...entries.values()];
}

function withHexEntities(entry, index, data) {
  return isHexCandidate(entry) ? entry : { ...entry, ...extractCommunityEntities(entry, index, data) };
}

function hexKey(entry) {
  if (entry.url && entry.hero && Array.isArray(entry.augmentIds)) {
    return JSON.stringify([urlKey(entry.url), entry.hero, sortedIds(entry.augmentIds)]);
  }
  return JSON.stringify([entry.source, entry.id ?? urlKey(entry.url), entry.title]);
}

function riftKey(entry) {
  return JSON.stringify([sortedIds(entry.heroes), urlKey(entry.url)]);
}

function termById(index, kind) {
  const terms = new Map();
  for (const [term, row] of index.terms) {
    const match = row[kind];
    if (!match) continue;
    const [id] = match.ids;
    if (!terms.has(id) || (match.exact && !terms.get(id).exact)) terms.set(id, { term, exact: match.exact });
  }
  return terms;
}

function toHexIntake(candidate, play, index, names, data) {
  const { hero, augmentIds, itemIds, kind } = play;
  const patch = candidate.patchMention?.normalized ?? candidate.discoveredPatch ?? data.patch;
  const label = kind === 'tier-list' ? '强度榜' : kind === 'combo' ? '组合' : '攻略';
  const tags = ['海克斯大乱斗', `v${patch}`];
  const description = [
    ...augmentIds.map(id => names.augment.get(id)?.term),
    ...itemIds.map(id => names.item.get(id)?.term),
  ].filter(Boolean).join('\n');
  const { title: videoTitle } = candidate;
  for (const title of [videoTitle, `${hero} ${label} | ${videoTitle}`, `${hero} · 海克斯${label}`]) {
    const entry = { ...candidate, hero, augmentIds, itemIds, kind, title, videoTitle, description, tags };
    const parsed = extractCommunityEntities(entry, index, data);
    if (parsed?.mode === 'hex' && parsed.hero === hero && parsed.kind === kind &&
        parsed.patchMention?.normalized === patch &&
        sameIds(parsed.augmentIds, augmentIds) && sameIds(parsed.itemIds, itemIds)) return entry;
  }
  return null;
}

async function saveEntries(file, entries) {
  const document = { entries };
  if (Buffer.byteLength(JSON.stringify(document, null, 2)) > MAX_COMMUNITY_INTAKE_BYTES) {
    throw new CliError('output-store-too-large');
  }
  try {
    await atomicJSON(file, document, { space: 2 });
  } catch {
    throw new CliError('output-store-write-failed');
  }
  return { entries: entries.length };
}

// atomicJSON replaces one file atomically. Hold a local IPC name during the
// entire read/merge/write so overlapping video jobs cannot lose each other's entries.
async function mergeStore(file, save) {
  const key = 'rift-buddy-video-' + createHash('sha256').update(pathKey(file)).digest('hex').slice(0, 32);
  const endpoint = process.platform === 'win32' ? '\\\\.\\pipe\\' + key
    : process.platform === 'linux' ? '\0' + key : path.join(tmpdir(), key);
  const lock = createServer(connection => connection.destroy());
  await new Promise((resolve, reject) => {
    lock.once('error', error => reject(new CliError(error.code === 'EADDRINUSE' ? 'output-store-busy' : 'output-store-lock-failed')));
    lock.listen(endpoint, resolve);
  });
  try {
    return await save();
  } finally {
    await new Promise(resolve => lock.close(resolve));
  }
}

async function saveHex(file, result, index, data) {
  if (!result.hexPlays.length) return { written: false, skipped: 0 };
  const existing = await readCommunityIntake(file).catch(() => { throw new CliError('invalid-or-unreadable-store'); });
  const previous = new Map(existing.map(entry => [hexKey(withHexEntities(entry, index, data)), entry]));
  const names = { augment: termById(index, 'augment'), item: termById(index, 'item') };
  const candidates = new Map(result.hexCandidates.map(candidate => [candidate.id, candidate]));
  const priority = { 'stat-backed': 0, 'community-trending': 1, 'conflict-warning': 2 };
  const incoming = result.hexPlays.toSorted((a, b) => priority[a.evidenceTier] - priority[b.evidenceTier])
    .map(play => {
      const candidate = candidates.get(play.id);
      if (!candidate) return null;
      const prior = previous.get(hexKey(play));
      // An undated video must keep the patch and age assigned when it was first stored.
      if (isHexCandidate(prior) && prior.discoveredPatch) return prior;
      const binding = prior ? {
        ingestedAt: prior.ingestedAt ?? candidate.ingestedAt,
        publishedAt: prior.publishedAt ?? candidate.publishedAt,
      } : {};
      return toHexIntake({ ...candidate, ...binding }, play, index, names, data);
    }).filter(Boolean);
  const skipped = result.hexPlays.length - incoming.length;
  if (!incoming.length) return { written: false, skipped };
  const entries = mergeEntries(incoming, existing, entry => hexKey(withHexEntities(entry, index, data)), HEX_LIMIT);
  return { written: true, ...await saveEntries(file, entries), skipped };
}

async function saveRift(file, combos) {
  if (!combos.length) return { written: false };
  const existing = await readStore(file, ['entries', 'riftCombos', 'combos'], isRiftCombo, { optional: true });
  const byKey = new Map(existing.map(combo => [riftKey(combo), combo]));
  // Re-ingesting the same video must preserve the mechanic baseline captured the first time.
  const incoming = combos.map(combo => {
    const prior = byKey.get(riftKey(combo));
    return prior ? {
      ...combo, discoveredPatch: prior.discoveredPatch, mechanicBaseline: prior.mechanicBaseline,
      itemIds: prior.itemIds ?? combo.itemIds,
    } : combo;
  });
  const entries = mergeEntries(incoming, existing, riftKey, RIFT_LIMIT);
  return { written: true, ...await saveEntries(file, entries) };
}

async function revalidate(values, index, data) {
  const result = { patch: data.patch, hex: null, rift: null };
  if (values['revalidate-hex']) {
    const entries = await readStore(values['revalidate-hex'], ['hexCandidates', 'entries', 'candidates'],
      entry => entry && typeof entry.title === 'string');
    result.hex = revalidateHexPlays(entries.map(entry => withHexEntities(entry, index, data)), data);
  }
  if (values['revalidate-rift']) {
    const entries = await readStore(values['revalidate-rift'], ['riftCombos', 'entries', 'combos'], isRiftCombo);
    result.rift = revalidateRiftCombos(entries, data);
  }
  return result;
}

async function processVideo(input, discovered, fetchVideoTranscript, values, data, index) {
  const options = {
    allowAsr: !values['no-asr'], asrModel: values['asr-model'], cacheDir: values['cache-dir'], data,
  };
  let video = await fetchVideoTranscript(input, options);
  if (!options.allowAsr && video.cached && video.transcriptSource === 'local-asr') {
    video = await fetchVideoTranscript(input, { ...options, cacheDir: null });
  }
  const { id, url, author, publishedAt, views, transcriptSource } = video;
  const source = ['bilibili', 'youtube', 'douyin'].includes(video.source) ? video.source : discovered?.source ?? 'manual';
  const post = {
    source, id: id ?? discovered?.id ?? null, url: isAllowedCommunityUrl(url) ? url : discovered?.url ?? null,
    title: text(video.title) || discovered?.title || (input.localPath ? path.basename(input.localPath) : ''),
    description: text(video.description) || discovered?.description || '',
    tags: [...new Set([...(video.tags ?? []), ...(discovered?.tags ?? [])])],
    author: author ?? discovered?.author ?? null, publishedAt: publishedAt ?? discovered?.publishedAt ?? null,
    views: views ?? discovered?.views ?? null, likes: discovered?.likes ?? null, transcriptSource,
  };
  const request = { post, transcript: video.text, segments: video.segments, data, index, mode: values.mode };
  const extracted = values.llm ? await extractPlaystylesWithLlm({ ...request, runner: values.llm }) : extractPlaystylesFromTranscript(request);
  return {
    ...extracted,
    video: {
      source, id: post.id, url: post.url, title: post.title, transcriptSource, cached: video.cached === true, mode: extracted.mode,
      hexPlays: extracted.hexPlays.length, rejectedHex: extracted.rejectedHex.length, riftCombos: extracted.riftCombos.length,
    },
  };
}

async function extract(values, index, data) {
  const { fetchVideoTranscript } = await import('../services/video-transcript.mjs')
    .catch(() => { throw new CliError('video-transcript-service-unavailable'); });
  const jobs = [
    ...values.url.map(url => ({ input: { url }, type: 'url' })),
    ...values.file.map(localPath => ({ input: { localPath }, type: 'file' })),
  ];
  const result = {
    patch: data.patch, discovery: null, attempted: 0, videos: [],
    hexCandidates: [], hexPlays: [], rejectedHex: [], riftCombos: [], saved: {}, errors: [],
  };
  if (values['from-discover']) {
    const { selected, summary } = await discoverVideos({ data, mode: values.mode, limit: Number(values.limit) });
    result.discovery = summary;
    const sources = [...Object.values(summary.hex ?? {}), ...Object.values(summary.rift ?? {})];
    if (!selected.length && sources.every(source => source.status !== 'ok')) {
      result.errors.push({ type: 'discovery', reason: 'video-discovery-unavailable' });
    }
    const explicitUrls = new Set(values.url.map(urlKey));
    jobs.push(...selected.filter(post => !explicitUrls.has(urlKey(post.url)))
      .map(post => ({ input: { url: post.url }, discovered: post, type: 'discovered' })));
  }
  result.attempted = jobs.length;
  for (const [offset, { input, discovered, type }] of jobs.entries()) {
    try {
      const extracted = await processVideo(input, discovered, fetchVideoTranscript, values, data, index);
      result.videos.push(extracted.video);
      for (const key of ['hexCandidates', 'hexPlays', 'rejectedHex', 'riftCombos']) result[key].push(...extracted[key]);
    } catch {
      result.errors.push({ type, input: offset + 1, reason: 'video-processing-failed' });
    }
  }
  for (const [track, file, save] of [
    ['hex', values['out-hex-intake'], () => saveHex(values['out-hex-intake'], result, index.hex, data)],
    ['rift', values['out-rift-store'], () => saveRift(values['out-rift-store'], result.riftCombos)],
  ]) {
    if (!file) continue;
    try {
      result.saved[track] = await mergeStore(file, save);
    } catch (error) {
      result.errors.push({ type: `output-${track}`, reason: error instanceof CliError ? error.message : 'output-store-write-failed' });
    }
  }
  return result;
}

function printSummary(result) {
  console.log(`Patch ${result.patch}`);
  if (result.videos) {
    console.log(`Videos processed ${result.videos.length}/${result.attempted} · Hex verified ${result.hexPlays.length} · Hex rejected ${result.rejectedHex.length} · Rift combos ${result.riftCombos.length}`);
    if (result.discovery) console.log(`Discovery selected ${result.discovery.selected} videos`);
    for (const [track, saved] of Object.entries(result.saved)) {
      console.log(`${track} store ${saved.written ? `${saved.entries} entries` : 'no eligible entries'}${saved.skipped ? ` · skipped ${saved.skipped}` : ''}`);
    }
    for (const error of result.errors) console.log(`${error.type}${error.input ? ` ${error.input}` : ''} · ${error.reason}`);
    return;
  }
  if (result.hex) {
    const { valid, downgraded, rejected } = result.hex;
    console.log(`Hex valid ${valid.length} · downgraded ${downgraded.length} · rejected ${rejected.length}`);
  }
  if (result.rift) {
    const { total, validCount, needsReviewCount } = result.rift.summary;
    console.log(`Rift valid ${validCount}/${total} · needs review ${needsReviewCount}`);
  }
}

try {
  const values = parseOptions();
  if (values.help) console.log(USAGE);
  else {
    const data = await snapshot(values['data-dir']);
    const index = buildTranscriptIndexes(data);
    const result = values['revalidate-hex'] || values['revalidate-rift']
      ? await revalidate(values, index.hex, data) : await extract(values, index, data);
    if (values.json) console.log(JSON.stringify(result, null, 2));
    else printSummary(result);
    if (result.errors?.length) process.exitCode = 1;
  }
} catch (error) {
  const reason = error instanceof CliError ? error.message : 'community-video-failed';
  if (process.argv.includes('--json')) console.log(JSON.stringify({ error: reason }));
  else console.error(`${reason}\nRun pnpm community:video --help for usage.`);
  process.exitCode = 1;
}
