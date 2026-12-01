import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs, promisify } from 'node:util';
import {
  fetchBilibiliHexVideos, fetchYouTubeHexVideos, MAX_COMMUNITY_INTAKE_BYTES, readCommunityIntake,
} from '../services/community-collectors.mjs';
import { atomicJSON } from '../services/data.mjs';
import { syncLiveServerSnapshot, withCommunityFileLock } from '../services/live-snapshot-sync.mjs';
import { extractPlaystylesWithLlm } from '../services/subtitle-llm-extractor.mjs';
import { fetchVideoTranscript } from '../services/video-transcript.mjs';
import { compareBuildPatches } from '../src/core/builds.mjs';
import { isTftOrNoise } from '../src/core/community-extractor.mjs';
import { isAllowedCommunityUrl } from '../src/core/community-radar.mjs';
import {
  buildTranscriptIndexes, extractPlaystylesFromTranscript, revalidateHexPlays, revalidateRiftCombos,
} from '../src/core/transcript-playstyles.mjs';
import { prepareCuratedCommunityCandidates } from './collect-server-community-radar.mjs';

const defaults = {
  limit: 50, hexQuota: 45, maxAgeDays: 14, includeCached: false, llm: 'codex', asrModel: 'small',
  noAsr: false, noUpload: false, sshHost: 'rift-buddy-data', cacheDir: '.local/subtitle-cache',
  snapshotDir: '.local/live-server-snapshot', hexIntake: '.local/community-intake.json',
  riftStore: '.local/rift-combos.json', logDir: '.local/community-sync-logs',
};
const hexKeywords = {
  bilibili: ['海克斯大乱斗 套路', '海克斯大乱斗 玩法', '海克斯大乱斗 强化 搭配', '海克斯大乱斗 出装',
    '海斗4.0 套路', '海克斯大乱斗 符文 组合', '海克斯大乱斗 黑科技'],
  youtube: ['海克斯大乱斗 套路', '海克斯大乱斗 出装 玩法', 'ARAM Mayhem builds augments'],
};
const riftKeywords = {
  bilibili: ['英雄联盟 双排 套路 组合', '英雄联盟 下路组合 上分', 'LOL 中野联动 配合'],
  youtube: ['League of Legends duo combo synergy'],
};
const DAY = 86_400_000;
const guideSignal = /套路|玩法|攻略|教学|组合|联动|配合|强化|出装|上分|解析|测评|双排|三排|\b(?:guide|build|combo|synergy|augments?)\b/iu;
const riftEntertainment = /饭堂|切片|搞笑|整活|陪玩|红温|破防|互串|下饭|名场面/u;
const riftStrategy = /教学|攻略|上分|连招|出装|符文|思路|组合|联动/u;
const olderFallback = 'Bundled snapshot is older than the saved playstyles';
const executeFile = promisify(execFile);
const runLogName = /^run-\d{8}-\d{6}\.json$/u;
const hash = value => createHash('sha256').update(value).digest('hex');
const pathKey = file => process.platform === 'win32' ? path.resolve(file).toLowerCase() : path.resolve(file);

function canonicalVideoUrl(url) {
  if (!isAllowedCommunityUrl(url)) return null;
  if (url.startsWith('https://www.bilibili.com/video/')) return url.replace(/\/?$/u, '/');
  return url.startsWith('https://www.youtube.com/watch?') ? url : null;
}

function recent(timestamp, now, maxAgeDays) {
  return timestamp <= now && timestamp >= now - maxAgeDays * DAY;
}

export function selectRecentVideos({
  hexVideos = [], riftVideos = [], cachedUrls = new Set(), includeCached = false,
  limit = defaults.limit, hexQuota = defaults.hexQuota, maxAgeDays = defaults.maxAgeDays, now = Date.now(),
} = {}) {
  const cached = includeCached ? new Set() : new Set([...cachedUrls].map(canonicalVideoUrl));
  const rows = [];
  const excluded = new Set();
  for (const [track, posts] of [['hex', hexVideos], ['rift', riftVideos]]) {
    for (const post of posts) {
      const url = canonicalVideoUrl(post.url);
      const tags = Array.isArray(post.tags) ? post.tags.join(' ') : post.tags;
      if (!url || cached.has(url)) continue;
      const timestamp = Date.parse(post.publishedAt);
      const metadataText = [post.title, post.description, tags].join(' ');
      if (isTftOrNoise(metadataText) ||
          (Number.isFinite(timestamp) && !recent(timestamp, now, maxAgeDays))) {
        excluded.add(url);
        continue;
      }
      if (track === 'rift' && riftEntertainment.test(metadataText) && !riftStrategy.test(metadataText)) continue;
      rows.push({ ...post, url, track, timestamp, hasGuideSignal: guideSignal.test(metadataText) });
    }
  }
  const compareRank = (a, b) => (b.views ?? -1) - (a.views ?? -1)
    || Number(b.hasGuideSignal) - Number(a.hasGuideSignal)
    || (b.timestamp || 0) - (a.timestamp || 0)
    || (a.url < b.url ? -1 : a.url > b.url ? 1 : 0);
  const eligible = rows.filter(row => !excluded.has(row.url)).sort(compareRank);
  const dated = eligible.filter(row => Number.isFinite(row.timestamp));
  const pool = dated.length ? dated : eligible;
  const selected = new Map();
  function take(track, slots) {
    for (const row of pool) {
      if (slots <= 0) break;
      if ((!track || row.track === track) && !selected.has(row.url)) {
        selected.set(row.url, row);
        slots--;
      }
    }
    return slots;
  }
  const hexSlots = Math.min(hexQuota, limit);
  take('hex', hexSlots);
  let missingRift = take('rift', limit - hexSlots);
  // A video found by both searches can fill a scarce Rift slot before backfill.
  for (const row of pool) {
    if (!missingRift) break;
    if (row.track === 'rift' && selected.get(row.url)?.track === 'hex') {
      selected.set(row.url, row);
      missingRift--;
    }
  }
  take(null, limit - selected.size);
  return [...selected.values()].sort(compareRank).map(({ timestamp, hasGuideSignal, ...post }) => post);
}

async function cachedVideoUrls(cacheDir, posts) {
  // video-transcript.mjs keys successful transcripts by the canonical URL's SHA-256.
  const files = await fs.readdir(cacheDir, { withFileTypes: true }).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return [];
  });
  const names = new Set(files.filter(file => file.isFile()).map(file => file.name));
  return new Set(posts.map(post => canonicalVideoUrl(post.url)).filter(url => url && names.has(hash(url) + '.json')));
}

function validHost(host) {
  return typeof host === 'string' && /^[A-Za-z0-9._-]{1,64}$/u.test(host) && !host.startsWith('-');
}

export async function uploadIntakeToServer(hexIntakePath, sshHost = defaults.sshHost, execute = executeFile) {
  if (!validHost(sshHost)) return { uploaded: false, error: 'Invalid SSH host alias' };
  const options = ['-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes'];
  // Relative operands beginning with '-' or containing ':' have special meaning to scp.
  const local = /^-|:/u.test(hexIntakePath) ? path.resolve(hexIntakePath) : hexIntakePath;
  let stage = 'scp';
  try {
    const processOptions = { shell: false, windowsHide: true, timeout: 120_000 };
    await execute('scp', [...options, local, sshHost + ':/tmp/community-intake.json'], processOptions);
    stage = 'ssh';
    const install = 'sudo install -m 640 -o riftdata -g riftdata /tmp/community-intake.json /var/lib/rift-buddy-data/updates/community-intake.json && rm -f /tmp/community-intake.json && sudo systemctl start rift-buddy-community-radar.service';
    // systemctl waits for the radar oneshot, whose TimeoutStartSec is ten minutes.
    await execute('ssh', [...options, sshHost, install], { ...processOptions, timeout: 11 * 60_000 });
    return { uploaded: true, remoteTriggered: true };
  } catch (error) {
    return { uploaded: false, error: stage + ' failed' + (error.code ? ' (' + error.code + ')' : '') };
  }
}

async function discover(options, deps, now, report) {
  const searches = [
    ['hex', 'bilibili', deps.fetchBilibiliHexVideos, { keywords: hexKeywords.bilibili, maxPerKeyword: 40 }],
    ['hex', 'youtube', deps.fetchYouTubeHexVideos, { keywords: hexKeywords.youtube, now }],
    ['rift', 'bilibili', deps.fetchBilibiliHexVideos, { keywords: riftKeywords.bilibili, maxPerKeyword: 40 }],
    ['rift', 'youtube', deps.fetchYouTubeHexVideos, { keywords: riftKeywords.youtube, now }],
  ];
  const found = { hex: [], rift: [] };
  // Keep requests to the same platform sequential, including its per-keyword searches.
  for (const [track, source, search, args] of searches) {
    try {
      const { posts, blocked, error } = await search(args);
      found[track].push(...posts);
      report.discovery.push({ track, source, count: posts.length, blocked: blocked || null, error: error || null });
    } catch (error) {
      report.discovery.push({ track, source, count: 0, error: error.message });
    }
  }
  const cachedUrls = options.includeCached ? new Set() : await cachedVideoUrls(options.cacheDir, [...found.hex, ...found.rift]);
  return selectRecentVideos({ ...options, now, hexVideos: found.hex, riftVideos: found.rift, cachedUrls });
}

async function processVideo(post, options, deps, data, index, now) {
  const input = { url: post.url, title: post.title };
  const params = { data, allowAsr: !options.noAsr, asrModel: options.asrModel, cacheDir: options.cacheDir };
  let video = await deps.fetchVideoTranscript(input, params);
  if (!params.allowAsr && video.cached && video.transcriptSource === 'local-asr') {
    video = await deps.fetchVideoTranscript(input, { ...params, cacheDir: null });
  }
  const publishedAt = video.publishedAt ?? post.publishedAt;
  if (Number.isFinite(Date.parse(publishedAt)) && !recent(Date.parse(publishedAt), now, options.maxAgeDays)) {
    return { skipped: 'outside-age-window' };
  }
  const metadata = {
    ...post, id: video.id ?? post.id, title: video.title || post.title, description: video.description || post.description,
    publishedAt, author: video.author ?? post.author, views: video.views ?? post.views,
    tags: [...new Set([...(post.tags ?? []), ...(video.tags ?? [])])], transcriptSource: video.transcriptSource,
  };
  const request = { post: metadata, transcript: video.text, segments: video.segments, data, index, mode: 'auto',
    clock: () => new Date(now).toISOString() };
  const result = options.llm === 'none' ? await deps.extractPlaystylesFromTranscript(request)
    : await deps.extractPlaystylesWithLlm({ ...request, runner: options.llm });
  return { ...result, transcriptSource: video.transcriptSource };
}

async function readRiftStore(filename) {
  try {
    const stat = await fs.lstat(filename);
    if (!stat.isFile() || stat.size > MAX_COMMUNITY_INTAKE_BYTES) throw Error('Invalid Rift store');
    const bytes = await fs.readFile(filename);
    if (bytes.length > MAX_COMMUNITY_INTAKE_BYTES) throw Error('Oversized Rift store');
    const doc = JSON.parse(bytes);
    const entries = Array.isArray(doc) ? doc : doc?.entries ?? doc?.riftCombos ?? doc?.combos;
    if (!Array.isArray(entries) || entries.some(row => !Array.isArray(row?.heroes))) throw Error('Invalid Rift store entries');
    return entries;
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

const sourceUrl = row => typeof row.url === 'string' ? row.url.replace(/\/$/u, '') : row.id;
function hexKey(row) {
  if (!row.hero || !Array.isArray(row.augmentIds) && !Array.isArray(row.itemIds)) {
    // Manual intake may have several unparsed builds at a single source URL.
    return JSON.stringify([sourceUrl(row), row.id, row.title, row.description, row.tags]);
  }
  const augments = Array.isArray(row.augmentIds) ? [...row.augmentIds].sort() : [];
  const items = Array.isArray(row.itemIds) && !augments.length ? [...row.itemIds].sort() : [];
  return JSON.stringify([sourceUrl(row), row.hero, augments, items]);
}
const riftKey = row => JSON.stringify([sourceUrl(row), [...row.heroes].sort()]);

function mergeRows(existing, incoming, key, originalFields) {
  const previous = new Map(existing.map(row => [key(row), row]));
  const merged = new Map();
  for (const row of [...incoming, ...existing]) {
    const id = key(row);
    if (merged.has(id)) continue;
    const next = { ...row };
    // Reprocessing cannot reset first discovery or the mechanics/items originally evaluated.
    const prior = previous.get(id);
    if (prior) for (const field of originalFields) if (prior[field] != null) next[field] = prior[field];
    merged.set(id, next);
  }
  return [...merged.values()];
}

async function readStores(options) {
  const [hex, rift] = await Promise.all([readCommunityIntake(options.hexIntake), readRiftStore(options.riftStore)]);
  return { hex, rift };
}

function fallbackBehind(snapshot, stores) {
  return snapshot.source === 'bundled-fallback' && [...stores.hex, ...stores.rift].some(row =>
    compareBuildPatches(row.discoveredPatch ?? row.patchMention?.normalized, snapshot.patch) === 1);
}

async function updateStores(options, deps, snapshot, hex, rift, now, report) {
  const { data } = snapshot;
  const stores = await readStores(options);
  if (fallbackBehind(snapshot, stores)) {
    report.deferred = olderFallback;
    return;
  }
  // Preserve first-seen provenance even when a newly extracted candidate matches a now-invalid prior row.
  const hexRows = mergeRows(stores.hex, hex, hexKey, ['discoveredPatch', 'ingestedAt', 'publishedAt']);
  const curated = prepareCuratedCommunityCandidates(hexRows, data, { now });
  const checked = revalidateHexPlays(curated, data, { now });
  const summaries = new Map(curated.map(row => [hexKey(row), row.summary]));
  const verified = [...checked.valid.map(({ reason, ...row }) => row), ...checked.downgraded];
  const hexEntries = mergeRows([], verified, hexKey, []).slice(0, 100)
    .map(row => ({ ...row, summary: summaries.get(hexKey(row)) || row.summary }));
  const riftRows = mergeRows(stores.rift, rift, riftKey, ['discoveredPatch', 'mechanicBaseline', 'itemIds']);
  const combos = revalidateRiftCombos(riftRows, data);
  const riftEntries = [...combos.valid, ...combos.needsReview].slice(0, 200);
  for (const entries of [hexEntries, riftEntries]) {
    if (Buffer.byteLength(JSON.stringify({ entries })) > MAX_COMMUNITY_INTAKE_BYTES) throw Error('Output store exceeds 2 MiB');
  }
  await atomicJSON(options.hexIntake, { entries: hexEntries });
  await atomicJSON(options.riftStore, { entries: riftEntries });
  report.hex = { entries: hexEntries.length, rejected: hexRows.length - curated.length + checked.rejected.length };
  report.rift = { entries: riftEntries.length, needsReview: riftEntries.filter(row => row.status === 'needs-review').length };
  if (!options.noUpload) {
    report.upload = await uploadIntakeToServer(options.hexIntake, options.sshHost, deps.execFile);
    if (!report.upload.uploaded) report.errors.push({ stage: 'upload', error: report.upload.error });
  }
}

async function writeRunLog(dir, report) {
  const stamp = report.startedAt.replace(/[-:]/gu, '').replace('T', '-').slice(0, 15);
  await atomicJSON(path.join(dir, 'run-' + stamp + '.json'), report, { space: 2 });
  await atomicJSON(path.join(dir, 'latest.json'), report, { space: 2 });
  const logs = (await fs.readdir(dir, { withFileTypes: true })).filter(file => file.isFile() && runLogName.test(file.name))
    .map(file => file.name).sort().reverse();
  for (const file of logs.slice(14)) await fs.rm(path.join(dir, file), { force: true });
}

function validateOptions(options) {
  for (const [key, min] of [['limit', 1], ['hexQuota', 0], ['maxAgeDays', 1]]) {
    if (!Number.isSafeInteger(options[key]) || options[key] < min) throw Error('Invalid ' + key);
  }
  if (!['codex', 'openai', 'none'].includes(options.llm)) throw Error('Invalid LLM runner');
  if (!validHost(options.sshHost)) throw Error('Invalid SSH host alias');
  for (const key of ['asrModel', 'cacheDir', 'snapshotDir', 'hexIntake', 'riftStore', 'logDir']) {
    if (typeof options[key] !== 'string' || !options[key].trim()) throw Error('Invalid ' + key);
  }
  if (pathKey(options.hexIntake) === pathKey(options.riftStore)) throw Error('The Hex and Rift stores must be distinct');
  for (const file of [options.hexIntake, options.riftStore]) {
    if (pathKey(path.dirname(file)) === pathKey(options.logDir) &&
        (path.basename(file).toLowerCase() === 'latest.json' || runLogName.test(path.basename(file).toLowerCase()))) {
      throw Error('Output store conflicts with run logs');
    }
  }
}

export async function runCommunityVideoSync(settings = {}, overrides = {}) {
  const options = { ...defaults, ...settings };
  validateOptions(options);
  process.env.HF_ENDPOINT ||= 'https://hf-mirror.com';
  const deps = { fetchBilibiliHexVideos, fetchYouTubeHexVideos, syncLiveServerSnapshot, fetchVideoTranscript,
    extractPlaystylesWithLlm, extractPlaystylesFromTranscript, execFile: executeFile, now: Date.now, ...overrides };
  const now = deps.now();
  const report = { startedAt: new Date(now).toISOString(), discovery: [], videos: [], errors: [], upload: { uploaded: false } };
  try {
    const snapshot = await deps.syncLiveServerSnapshot({ cacheDir: options.snapshotDir });
    const { data, source, version, patch, release } = snapshot;
    Object.assign(report, { source, version, patch, release });
    if (source === 'bundled-fallback' && fallbackBehind(snapshot, await readStores(options))) {
      report.deferred = olderFallback;
      return report;
    }
    const selected = await discover(options, deps, now, report);
    if (!selected.length && report.discovery.every(row => row.blocked || row.error)) {
      report.errors.push({ stage: 'discovery', error: 'All discovery sources unavailable' });
    }
    const index = buildTranscriptIndexes(data);
    const hex = [], rift = [];
    for (const post of selected) {
      const entry = { track: post.track, url: post.url, title: post.title };
      try {
        const result = await processVideo(post, options, deps, data, index, now);
        if (result.skipped) entry.skipped = result.skipped;
        else {
          const verified = new Set(result.hexPlays.map(play => play.id));
          hex.push(...result.hexCandidates.filter(candidate => verified.has(candidate.id)));
          rift.push(...result.riftCombos);
          Object.assign(entry, { transcriptSource: result.transcriptSource, hex: verified.size, rift: result.riftCombos.length });
        }
      } catch (error) {
        entry.error = String(error?.message ?? error).split('\n')[0].slice(0, 240);
        report.errors.push({ stage: 'video', url: post.url, error: entry.error });
      }
      report.videos.push(entry);
    }
    await withCommunityFileLock(options.hexIntake, () => withCommunityFileLock(options.riftStore, () =>
      updateStores(options, deps, snapshot, hex, rift, now, report)));
  } catch (error) {
    report.errors.push({ stage: 'sync', error: String(error?.message ?? error) });
  } finally {
    report.finishedAt = new Date(deps.now()).toISOString();
    await writeRunLog(options.logDir, report);
  }
  return report;
}

function cliOptions() {
  const booleanFlags = ['include-cached', 'no-asr', 'no-upload', 'json'];
  const strings = ['limit', 'hex-quota', 'max-age-days', 'llm', 'asr-model', 'ssh-host', 'cache-dir',
    'snapshot-dir', 'hex-intake', 'rift-store', 'log-dir'];
  const { values } = parseArgs({ options: Object.fromEntries([
    ...booleanFlags.map(flag => [flag, { type: 'boolean' }]), ...strings.map(flag => [flag, { type: 'string' }]),
  ]) });
  return Object.fromEntries(Object.entries(values).map(([name, value]) => [
    name.replace(/-([a-z])/gu, (_, char) => char.toUpperCase()),
    ['limit', 'hex-quota', 'max-age-days'].includes(name) ? Number(value) : value,
  ]));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const options = cliOptions();
    const report = await runCommunityVideoSync(options);
    if (options.json) console.log(JSON.stringify(report, null, 2));
    else {
      console.log('Community video sync · ' + (report.patch ?? 'unknown patch') + ' · ' + report.videos.length +
        ' videos · Hex ' + (report.hex?.entries ?? 0) + ' · Rift ' + (report.rift?.entries ?? 0) +
        ' · ' + (report.upload.uploaded ? 'uploaded' : 'local only'));
      for (const row of report.errors) console.error(row.stage + ' · ' + row.error);
      if (report.deferred) console.log(report.deferred);
    }
    if (report.errors.length) process.exitCode = 1;
  } catch (error) {
    if (process.argv.includes('--json')) console.log(JSON.stringify({ error: error.message }));
    else console.error(error.message);
    process.exitCode = 1;
  }
}
