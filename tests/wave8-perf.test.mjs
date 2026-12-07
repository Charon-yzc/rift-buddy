import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {generateKeyPairSync, sign} from 'node:crypto';

import {contentEqual, stageServerData, loadServerData, SERVER_DATA_FILES} from '../services/server-data-store.mjs';
import {DATA_FEED_KEYS, resolveFeedPublicKey, applyFeedBundle, verifyFeedEnvelope, feedHash} from '../services/data-feed.mjs';
import {
  GENERATION_NAMES,
  pureGameSnapshot,
  generationBaseIdentity,
  createGenerationRecipe,
  projectGenerationBundle,
  validateGenerationBundle,
  packGenerationBundle,
  generationRelease,
  verifyGenerationEnvelope,
  decodeGenerationAssets,
} from '../services/data-generation.mjs';
import {preserveGameContext} from '../services/data-generation-cache.mjs';
import {loadServerSeed, serverBuildJobs} from '../services/server-data-collector.mjs';
import {validHexPoolRecord, validHexAugmentStats} from '../src/core/hex-pool-evidence.mjs';
import {ITEM_FAMILIES, itemConflicts, itemPairConflicts} from '../src/core/mechanics.mjs';
import {validReference, validReferenceForUse, validHexReference, compareBuildPatches} from '../src/core/builds.mjs';
import {loadBuildSources, loadHexBuilds} from '../services/build-cache.mjs';
import {BUNDLED_CATALOG, mergePersonal} from '../src/core/catalog.mjs';
import {createCatalogStore} from '../services/catalog-store.mjs';
import { canonicalKeys } from '../src/core/content-fingerprint.mjs';
import {defaultState, validateState, STATE_MAX_BYTES} from '../services/storage.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DATA_DIR = path.join(ROOT, 'data');

const seed = await loadServerSeed(DATA_DIR);
delete seed.game.patchNotes;

test('Wave 8: contentEqual zero-allocation 4-state comparator preserves exact JSON and path-scoped timestamp rules', () => {
  const left = {
    fetchedAt: '2026-12-01T00:00:00Z',
    checkedAt: '2026-12-01T01:00:00Z',
    contentCheckedAt: '2026-12-01T02:00:00Z',
    zero: -0,
    omitted: undefined,
    fn: () => 1,
    sym: Symbol('skip'),
    arr: [1, undefined, () => {}, Symbol('s'), NaN, Infinity, -Infinity],
    champions: [
      {
        id: 'Ahri',
        mechanicSource: {
          schema: 1,
          normalizer: 1,
          observedAt: '2026-12-01T00:00:00Z',
          version: '16.23.1',
        },
      },
    ],
  };
  const right = {
    champions: [
      {
        mechanicSource: {
          version: '16.23.1',
          normalizer: 1,
          schema: 1,
          observedAt: '2099-05-05T00:00:00Z',
        },
        id: 'Ahri',
      },
    ],
    arr: [1, null, null, null, null, null, null],
    zero: +0,
    fetchedAt: '2099-01-01T00:00:00Z',
  };
  assert.equal(contentEqual(left, right), true);
  assert.equal(contentEqual(undefined, () => {}), true);
  assert.equal(contentEqual(undefined, null), false);

  // schema !== 1 or normalizer !== 1 must NOT ignore mechanicSource.observedAt
  const schema2Left = structuredClone({
    champions: [{id: 'Ahri', mechanicSource: {schema: 2, normalizer: 1, observedAt: '2026-01-01T00:00:00Z'}}],
  });
  const schema2Right = structuredClone({
    champions: [{id: 'Ahri', mechanicSource: {schema: 2, normalizer: 1, observedAt: '2026-02-02T00:00:00Z'}}],
  });
  assert.equal(contentEqual(schema2Left, schema2Right), false);

  // Non-array 'champions' object with string key '0' must NOT trigger Number.isInteger array index transition
  const objChampLeft = {
    champions: {'0': {mechanicSource: {schema: 1, normalizer: 1, observedAt: '2026-01-01T00:00:00Z'}}},
  };
  const objChampRight = {
    champions: {'0': {mechanicSource: {schema: 1, normalizer: 1, observedAt: '2026-02-02T00:00:00Z'}}},
  };
  assert.equal(contentEqual(objChampLeft, objChampRight), false);

  // Non-enumerable own property on right must not match enumerable property on left
  const enumLeft = {a: 1, b: 2};
  const nonEnumRight = {a: 1, c: 3};
  Object.defineProperty(nonEnumRight, 'b', {value: 2, enumerable: false});
  assert.equal(contentEqual(enumLeft, nonEnumRight), false);
});

test('Wave 8: applyFeedBundle promotes serverCheckedAt on identical content and rejects mutated payloads; resolveFeedPublicKey caches PEM keys', () => {
  const defaultPem = DATA_FEED_KEYS['data-20261014'];
  const k1 = resolveFeedPublicKey(defaultPem);
  const k2 = resolveFeedPublicKey(defaultPem);
  assert.equal(k1, k2);
  assert.equal(k1.asymmetricKeyType, 'ed25519');
  assert.throws(() => resolveFeedPublicKey('not-a-valid-pem'));

  const recipe = createGenerationRecipe(seed, serverBuildJobs(seed));
  const bundle = projectGenerationBundle(seed, recipe);
  const target = {
    ...pureGameSnapshot(bundle.game),
    rankings: structuredClone(bundle.rankings.entries),
    buildSources: structuredClone(bundle.builds.entries),
    builds: {},
    hexBuilds: structuredClone(bundle['hex-builds'].entries),
    buildSource: {region: 'global', tier: 'emerald_plus'},
  };

  // Mutate one local hex build so it differs from feed bundle while keeping newer local fetchedAt
  const futureLocalTime = '2098-01-01T00:00:00Z';
  target.hexBuilds.Yasuo.fetchedAt = futureLocalTime;
  target.hexBuilds.Yasuo.core[0].samples += 77;

  const checkedAt = '2099-06-01T00:00:00Z';
  applyFeedBundle(target, bundle, {schema: 2, patch: bundle.game.patch, checkedAt});

  // Unchanged Ashe entry receives serverCheckedAt promotion; mutated local Yasuo entry does not
  assert.equal(target.hexBuilds.Ashe.serverCheckedAt, checkedAt);
  assert.equal(target.hexBuilds.Yasuo.serverCheckedAt, undefined);
  assert.equal(target.hexBuilds.Yasuo.fetchedAt, futureLocalTime);
});

test('Wave 8: pureGameSnapshot, generationBaseIdentity, preserveGameContext and packGenerationBundle preserve isolation and mutation sensitivity', async t => {
  const dirty = {
    ...seed.game,
    catalog: {private: true},
    builds: {fake: 1},
  };
  const snap = pureGameSnapshot(dirty);
  assert.equal(Object.hasOwn(snap, 'catalog'), false);
  assert.equal(Object.hasOwn(snap, 'builds'), false);
  assert.notEqual(snap.champions, seed.game.champions);
  assert.notEqual(snap.items, seed.game.items);

  const baseId = generationBaseIdentity(snap);
  assert.equal(baseId, generationBaseIdentity(seed.game));

  // Non-identity mutations keep generationBaseIdentity invariant
  snap.checkedAt = '2099-01-01T00:00:00Z';
  snap.champions[0].mechanicSource.observedAt = '2099-01-01T00:00:00Z';
  assert.equal(generationBaseIdentity(snap), baseId);

  // preserveGameContext tolerates optional feed updates and mechanicSource.observedAt, but catches catalog & base mutations
  const ctxData = {...pureGameSnapshot(seed.game), catalog: {schema: 1, anchors: ['a']}};
  const stillValid = preserveGameContext(() => ctxData, ctxData);
  assert.equal(stillValid(), true);
  ctxData.communityRadar = {plays: []};
  ctxData.champions[0].mechanicSource.observedAt = '2099-02-02T00:00:00Z';
  assert.equal(stillValid(), true);

  ctxData.catalog.anchors.push('mutated-in-place');
  assert.equal(stillValid(), false);

  const ctxData2 = {...pureGameSnapshot(seed.game), catalog: {schema: 1, anchors: ['a']}};
  const stillValid2 = preserveGameContext(() => ctxData2, ctxData2);
  const firstItemKey = Object.keys(ctxData2.items)[0];
  ctxData2.items[firstItemKey].name += ' (tampered)';
  assert.equal(stillValid2(), false);
  assert.notEqual(generationBaseIdentity(ctxData2), baseId);

  // canonicalKeys handles pure numeric maps, sorted maps, and mixed numeric/string maps identically
  assert.deepEqual(canonicalKeys({'3031': 1, '1001': 2, '223001': 3}), ['1001', '3031', '223001']);
  assert.deepEqual(canonicalKeys({z: 1, '10': 2, a: 3, '2': 4, '01': 5}), ['2', '10', '01', 'a', 'z']);

  // packGenerationBundle + decodeGenerationAssets + stageServerData parallel round-trip
  const recipe = createGenerationRecipe(seed, serverBuildJobs(seed));
  const bundle = projectGenerationBundle(seed, recipe);
  const packed = packGenerationBundle(bundle, recipe);
  const pair = generateKeyPairSync('ed25519');
  const keys = {w8: pair.publicKey.export({type: 'spki', format: 'pem'})};
  const manifestObj = {
    schema: 2,
    version: bundle.game.version,
    patch: bundle.game.patch,
    sequence: 1,
    publishedAt: '2026-12-03T00:00:00Z',
    checkedAt: '2026-12-02T22:00:00Z',
    files: packed.files,
    recipe,
  };
  manifestObj.release = generationRelease(manifestObj);
  const payload = Buffer.from(JSON.stringify(manifestObj));
  const env = {
    keyId: 'w8',
    payload: payload.toString('base64'),
    signature: sign(null, payload, pair.privateKey).toString('base64'),
  };
  const verifiedManifest = verifyGenerationEnvelope(env, {keys});
  const decoded = await decodeGenerationAssets(verifiedManifest, packed.assets);
  assert.deepEqual(Object.keys(decoded), [...GENERATION_NAMES]);

  // Verify old-patch build inside validateGenerationBundle is rejected even though validateFeedBundle allows older
  const tamperedOldBuild = structuredClone(bundle);
  const sampleBuildKey = Object.keys(tamperedOldBuild.builds.entries)[0];
  tamperedOldBuild.builds.entries[sampleBuildKey].patch = '16.22';
  assert.throws(() => validateGenerationBundle(tamperedOldBuild, recipe));

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'wave8-store-'));
  t.after(() => fs.rm(tmpDir, {recursive: true, force: true}));
  const staged1 = await stageServerData(tmpDir, seed);
  assert.equal(staged1.changed, true);
  const loaded = await loadServerData(tmpDir);
  assert.deepEqual(Object.keys(loaded.bundle), [...SERVER_DATA_FILES]);
  const staged2 = await stageServerData(tmpDir, seed);
  assert.equal(staged2.changed, false);
});

test('Wave 8: hex-pool-evidence, itemConflicts bitmask, builds validation, catalog summary and storage 64MB ceiling', async t => {
  const hexEntries = Object.entries(seed['hex-builds'].entries);
  const [, sampleHex] = hexEntries.find(([, ref]) => ref.poolEvidence && ref.augmentStats);
  assert.ok(sampleHex);

  assert.equal(validHexPoolRecord(sampleHex.poolEvidence, sampleHex.champion, sampleHex.patch), sampleHex.poolEvidence);
  assert.equal(validHexAugmentStats(sampleHex.augmentStats, sampleHex.champion, sampleHex.patch), sampleHex.augmentStats);

  // Duplicate augment ID rejected by Int32Array epoch stamp table
  const dupStats = structuredClone(sampleHex.augmentStats);
  dupStats.rows.push({...dupStats.rows[0]});
  assert.equal(validHexAugmentStats(dupStats, sampleHex.champion, sampleHex.patch), null);

  // Extra enumerable key or missing enumerable key rejected by hasExactKeys
  const extraKeyPool = structuredClone(sampleHex.poolEvidence);
  extraKeyPool.rows[0].extra = 1;
  assert.equal(validHexPoolRecord(extraKeyPool, sampleHex.champion, sampleHex.patch), null);

  const nonEnumPool = structuredClone(sampleHex.poolEvidence);
  delete nonEnumPool.rows[0].withheld;
  Object.defineProperty(nonEnumPool.rows[0], 'withheld', {value: false, enumerable: false});
  nonEnumPool.rows[0].extra = true;
  assert.equal(validHexPoolRecord(nonEnumPool, sampleHex.champion, sampleHex.patch), null);

  // itemPairConflicts & itemConflicts bitmask parity across all ITEM_FAMILIES (including dual-family 3302)
  assert.equal(itemPairConflicts(3302, 3036), true);
  assert.equal(itemPairConflicts(3302, 3135), true);
  assert.equal(itemPairConflicts(3036, 3135), false);
  for (const family of ITEM_FAMILIES) {
    for (let i = 0; i < family.length; i++) {
      for (let j = 0; j < family.length; j++) {
        assert.equal(itemConflicts(family[i], [family[j]]), true);
      }
    }
  }

  // compareBuildPatches fast path parity
  assert.equal(compareBuildPatches('16.23', '16.23'), 0);
  assert.equal(compareBuildPatches('16.23', '16.9'), 1);
  assert.equal(compareBuildPatches('16.09', '16.23'), null);

  // validReference & validReferenceForUse obsolete-item tolerance
  const sampleBuild = Object.values(seed.builds.entries)[0];
  const hero = seed.game.champions.find(c => c.id === sampleBuild.champion);
  assert.equal(validReference(sampleBuild, hero, sampleBuild.role, seed.game), true);
  assert.equal(validHexReference(sampleHex, seed.game.champions.find(c => c.id === sampleHex.champion), seed.game), true);

  const obsoleteBuild = structuredClone(sampleBuild);
  obsoleteBuild.core[0].items[0] = 999999;
  assert.equal(validReference(obsoleteBuild, hero, sampleBuild.role, seed.game), false);
  assert.equal(validReferenceForUse(obsoleteBuild, hero, sampleBuild.role, seed.game), true);
  obsoleteBuild.sourceUrl = 'https://evil.example/build';
  assert.equal(validReferenceForUse(obsoleteBuild, hero, sampleBuild.role, seed.game), false);

  // loadBuildSources + loadHexBuilds + mergePersonal + catalogStore.summary parity
  const [bs, hb] = await Promise.all([
    loadBuildSources([DATA_DIR], seed.game),
    loadHexBuilds([DATA_DIR], seed.game),
  ]);
  assert.equal(Object.keys(bs).length, 273);
  assert.equal(Object.keys(hb).length, 173);

  const baseWithoutSkills = structuredClone(BUNDLED_CATALOG);
  delete baseWithoutSkills.skillPlans;
  const normalizedCatalog = mergePersonal(baseWithoutSkills);
  assert.deepEqual(normalizedCatalog.skillPlans, []);

  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'wave8-cat-'));
  t.after(() => fs.rm(tmpRoot, {recursive: true, force: true}));
  const store = await createCatalogStore({root: tmpRoot, getData: () => seed.game});
  const sum = store.summary(seed.game);
  assert.equal(sum.catalog.duos.length, BUNDLED_CATALOG.duos.length);
  assert.ok(Object.keys(sum.info.combinationOrigins).length > 300);

  // storage validateState fast-path vs >64 MB ceiling enforcement
  const normal = validateState(defaultState());
  assert.equal(normal.schema, 1);
  const oversized = {...defaultState(), extraHugePayload: 'x'.repeat(STATE_MAX_BYTES + 32)};
  assert.throws(() => validateState(oversized), /超过保存空间/);
});
