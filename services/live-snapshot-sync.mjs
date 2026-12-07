import fs from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { gunzip } from 'node:zlib';
import { loadHexBuilds } from './build-cache.mjs';
import { atomicJSON, loadSnapshot } from './data.mjs';
import { DATA_FEED_KEYS, feedHash } from './data-feed.mjs';
import {
  compareGenerationVersions, decodeGenerationAssets, GENERATION_MAX_MANIFEST, GENERATION_NAMES, verifyGenerationEnvelope,
} from './data-generation.mjs';
import {
  decodeHexItemsAsset, HEX_ITEMS_FEED_PATH, HEX_ITEMS_MAX_MANIFEST, verifyHexItemsEnvelope,
} from './hex-items-feed.mjs';
import { loadPairStatisticsCache } from './pair-statistics-cache.mjs';
import { decodePairsAsset, PAIRS_FEED_PATH, PAIRS_FEED_MAX_MANIFEST, verifyPairsEnvelope } from './pairs-feed.mjs';
import { downloadSignedFeed } from './signed-feed-download.mjs';

const META_LIMIT = GENERATION_MAX_MANIFEST + PAIRS_FEED_MAX_MANIFEST + HEX_ITEMS_MAX_MANIFEST + 1024;
const CACHE_DIRECTORY = /^snapshot-[A-Za-z0-9]{6}$/u;
const CACHE_FILES = ['game.json', 'hex-builds.json', 'pair-statistics.json', 'hex-items.json'];
const unzip = promisify(gunzip);

// Share the IPC names used by the manual community:video writer.
export async function withCommunityFileLock(file, operation) {
  const absolute = path.resolve(file);
  const key = process.platform === 'win32' ? absolute.toLowerCase() : absolute;
  const name = 'rift-buddy-video-' + feedHash(key).slice(0, 32);
  const endpoint = process.platform === 'win32' ? '\\\\.\\pipe\\' + name
    : process.platform === 'linux' ? '\0' + name : path.join(tmpdir(), name);
  const lock = createServer(connection => connection.destroy());
  await new Promise((resolve, reject) => lock.once('error', reject).listen(endpoint, resolve));
  try {
    return await operation();
  } finally {
    await new Promise(resolve => lock.close(resolve));
  }
}

function verifyV3Envelope(envelope, keys) {
  const manifest = verifyGenerationEnvelope(envelope, { keys });
  if (manifest.schema !== 3) throw Error('Live snapshot requires a v3 data generation');
  const maxTime = Date.now() + 5 * 60_000;
  if (Date.parse(manifest.publishedAt) > maxTime || Date.parse(manifest.checkedAt) > maxTime) {
    throw Error('Live snapshot is dated in the future');
  }
  return manifest;
}

function follows(next, prior) {
  return compareGenerationVersions(next.version, prior.version) >= 0 &&
    next.sequence >= prior.sequence &&
    Date.parse(next.checkedAt) >= Date.parse(prior.checkedAt) &&
    (next.sequence !== prior.sequence || JSON.stringify(next) === JSON.stringify(prior));
}

async function readBounded(filename, limit) {
  const stat = await fs.lstat(filename);
  if (!stat.isFile() || stat.size > limit) throw Error('Invalid live snapshot cache file');
  const bytes = await fs.readFile(filename);
  if (bytes.length > limit) throw Error('Invalid live snapshot cache file size');
  return bytes;
}

function verifyRaw(bytes, file) {
  if (bytes.length !== file.rawBytes || feedHash(bytes) !== file.rawSha256) {
    throw Error('Live snapshot cache content does not match its signed manifest');
  }
}

async function readAsset(directory, name, file) {
  const bytes = await readBounded(path.join(directory, name), file.rawBytes);
  verifyRaw(bytes, file);
  return JSON.parse(bytes);
}

async function readOptionalAsset(directory, name, envelope, verify, patch, keys) {
  if (!envelope) return null;
  try {
    const manifest = verify(envelope, { keys });
    return manifest.patch === patch ? await readAsset(directory, name, manifest.file) : null;
  } catch {
    return null;
  }
}

async function fetchOptionalFeed(game, { fetcher, keys }, { latest, limit, verify, decode }) {
  try {
    const envelope = JSON.parse(await downloadSignedFeed(latest, { fetcher, limit }));
    const manifest = verify(envelope, { keys });
    const age = Date.now() - Date.parse(manifest.publishedAt);
    if (manifest.patch !== game.patch || age < -5 * 60_000 || age > 36 * 3_600_000) return null;
    const { file } = manifest;
    const packed = await downloadSignedFeed(path.posix.dirname(latest) + '/assets/' + file.file, {
      fetcher, limit: file.bytes,
    });
    const data = await decode(packed, manifest, game);
    const raw = await unzip(packed, { maxOutputLength: file.rawBytes });
    return { envelope, file, data, raw };
  } catch {
    return null;
  }
}

const optionalSources = [
  { key: 'pairs', field: 'pairStatistics', name: 'pair-statistics.json', latest: PAIRS_FEED_PATH,
    limit: PAIRS_FEED_MAX_MANIFEST, verify: verifyPairsEnvelope, decode: decodePairsAsset },
  { key: 'hexItems', field: 'hexItemStats', name: 'hex-items.json', latest: HEX_ITEMS_FEED_PATH,
    limit: HEX_ITEMS_MAX_MANIFEST, verify: verifyHexItemsEnvelope, decode: decodeHexItemsAsset },
];

function result(game, hexBuilds, pairStatistics, hexItemStats, source, release) {
  return {
    data: { ...game, hexBuilds, pairStatistics, hexItemStats },
    source, patch: game.patch, version: game.version, release,
  };
}

async function readCache(cacheDir, keys) {
  try {
    const meta = JSON.parse(await readBounded(path.join(cacheDir, 'meta.json'), META_LIMIT));
    const manifest = verifyV3Envelope(meta.envelope, keys);
    if (meta.schema !== 1 || meta.release !== manifest.release || !CACHE_DIRECTORY.test(meta.directory)) return null;
    const directory = path.join(cacheDir, meta.directory);
    if (!(await fs.lstat(directory)).isDirectory()) return null;
    const [game, hexBuilds, pairStatistics, hexItemStats] = await Promise.all([
      readAsset(directory, 'game.json', manifest.files.game),
      readAsset(directory, 'hex-builds.json', manifest.files['hex-builds']),
      readOptionalAsset(directory, 'pair-statistics.json', meta.pairs, verifyPairsEnvelope, manifest.patch, keys),
      readOptionalAsset(directory, 'hex-items.json', meta.hexItems, verifyHexItemsEnvelope, manifest.patch, keys),
    ]);
    if (game.patch !== manifest.patch || game.version !== manifest.version || !hexBuilds.entries) return null;
    return {
      directory, manifest, meta,
      snapshot: result(game, hexBuilds.entries, pairStatistics, hexItemStats, 'live-cache', manifest.release),
    };
  } catch {
    return null;
  }
}

async function writeAsset(directory, name, bytes, file) {
  verifyRaw(bytes, file);
  await fs.writeFile(path.join(directory, name), bytes, { flag: 'wx' });
}

async function removeCacheDirectory(directory) {
  const stat = await fs.lstat(directory).catch(() => null);
  if (!stat?.isDirectory() || stat.isSymbolicLink()) return;
  await Promise.all(CACHE_FILES.map(name => fs.unlink(path.join(directory, name)).catch(() => {})));
  await fs.rmdir(directory).catch(() => {});
}

async function writeCache(cacheDir, { envelope, manifest, assets, pairs, hexItems }) {
  await fs.mkdir(cacheDir, { recursive: true });
  const directory = await fs.mkdtemp(path.join(cacheDir, 'snapshot-'));
  try {
    await Promise.all([
      ...['game', 'hex-builds'].map(async name => {
        const file = manifest.files[name];
        const raw = await unzip(assets[file.sha256], { maxOutputLength: file.rawBytes });
        await writeAsset(directory, name + '.json', raw, file);
      }),
      ...(pairs ? [writeAsset(directory, 'pair-statistics.json', pairs.raw, pairs.file)] : []),
      ...(hexItems ? [writeAsset(directory, 'hex-items.json', hexItems.raw, hexItems.file)] : []),
    ]);
    // Publishing this pointer commits the complete snapshot in one rename.
    await atomicJSON(path.join(cacheDir, 'meta.json'), {
      schema: 1, directory: path.basename(directory), release: manifest.release, envelope,
      pairs: pairs?.envelope ?? null, hexItems: hexItems?.envelope ?? null,
    });
  } catch (error) {
    await removeCacheDirectory(directory);
    throw error;
  }
}

async function syncCachedSnapshot(cacheDir, fetcher, keys) {
  const cached = await readCache(cacheDir, keys);
  try {
    const envelope = JSON.parse(await downloadSignedFeed('/v3/latest.json', { fetcher, limit: GENERATION_MAX_MANIFEST }));
    const manifest = verifyV3Envelope(envelope, keys);
    if (cached && !follows(manifest, cached.manifest)) return cached.snapshot;
    if (cached?.manifest.release === manifest.release) {
      const meta = { ...cached.meta, envelope }, data = { ...cached.snapshot.data };
      const missing = optionalSources.filter(source => data[source.field] == null);
      const restored = await Promise.all(missing.map(source => fetchOptionalFeed(data, { fetcher, keys }, source)));
      for (const [index, asset] of restored.entries()) {
        if (!asset) continue;
        const source = missing[index], target = path.join(cached.directory, source.name);
        const stage = target + '.' + randomUUID() + '.stage';
        try {
          await writeAsset(cached.directory, path.basename(stage), asset.raw, asset.file);
          await fs.rename(stage, target);
        } finally {
          await fs.unlink(stage).catch(() => {});
        }
        meta[source.key] = asset.envelope;
        data[source.field] = asset.data;
      }
      if (restored.some(Boolean) || manifest.sequence !== cached.manifest.sequence) {
        await atomicJSON(path.join(cacheDir, 'meta.json'), meta);
      }
      return { ...cached.snapshot, data };
    }
    const assets = Object.fromEntries(await Promise.all(GENERATION_NAMES.map(async name => {
      const file = manifest.files[name];
      const bytes = await downloadSignedFeed('/v3/assets/' + file.file, { fetcher, limit: file.bytes });
      return [file.sha256, bytes];
    })));
    const bundle = await decodeGenerationAssets(manifest, assets, { allowInvalidEquipment: true });
    const [pairs, hexItems] = await Promise.all(optionalSources.map(source => fetchOptionalFeed(bundle.game, { fetcher, keys }, source)));
    await writeCache(cacheDir, { envelope, manifest, assets, pairs, hexItems });
    if (cached) await removeCacheDirectory(cached.directory);
    return result(bundle.game, bundle['hex-builds'].entries, pairs?.data ?? null, hexItems?.data ?? null,
      'live-server', manifest.release);
  } catch {
    return cached?.snapshot;
  }
}

export async function syncLiveServerSnapshot({
  cacheDir = '.local/live-server-snapshot', fallbackDir = 'data', fetcher = fetch, keys = DATA_FEED_KEYS,
} = {}) {
  const current = await withCommunityFileLock(path.join(cacheDir, 'meta.json'), () =>
    syncCachedSnapshot(cacheDir, fetcher, keys)).catch(async () => (await readCache(cacheDir, keys))?.snapshot);
  if (current) return current;
  const game = await loadSnapshot(fallbackDir);
  const [hexBuilds, pairStatistics] = await Promise.all([
    loadHexBuilds([fallbackDir], game),
    loadPairStatisticsCache([path.join(fallbackDir, 'pair-statistics.json')], game),
  ]);
  return result(game, hexBuilds, pairStatistics, null, 'bundled-fallback', null);
}
