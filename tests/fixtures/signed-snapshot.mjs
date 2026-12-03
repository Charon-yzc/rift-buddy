import { generateKeyPairSync, sign } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { feedHash } from '../../services/data-feed.mjs';
import { createGenerationCoverage, createGenerationRecipe, generationRelease, packGenerationBundle, projectGenerationBundle } from '../../services/data-generation.mjs';
import { HEX_ITEMS_FEED_PATH, hexItemsFeedRelease } from '../../services/hex-items-feed.mjs';
import { PAIRS_FEED_PATH, pairsFeedRelease } from '../../services/pairs-feed.mjs';
import { loadServerSeed, serverBuildJobs } from '../../services/server-data-collector.mjs';
import { DEFAULT_BUILD_SOURCE } from '../../src/core/build-source.mjs';
import { pairApiUrl, pairSourceUrl } from '../../src/core/pair-statistics.mjs';

export async function signedSnapshot({
  name = 'snapshot-16.21', sequence = 1, keyPair = generateKeyPairSync('ed25519'),
} = {}) {
  const seed = await loadServerSeed(fileURLToPath(new URL('./' + name + '/', import.meta.url)));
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
