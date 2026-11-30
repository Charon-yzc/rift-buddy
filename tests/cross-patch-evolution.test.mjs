import test, {after, before} from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {createHash, generateKeyPairSync} from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {applyFeedBundle} from '../services/data-feed.mjs';
import {createDataGenerationCache, downloadDataGeneration} from '../services/data-generation-cache.mjs';
import {decodeGenerationAssets, verifyGenerationEnvelope} from '../services/data-generation.mjs';
import {collectServerData, loadServerSeed} from '../services/server-data-collector.mjs';
import {createServerDataFetch} from '../services/server-data-fetch.mjs';
import {buildServerDataHealth, HEALTH_FEED_PATH, HEALTH_MAX_AGE_HOURS, validateServerDataHealth, writeServerDataHealth} from '../services/server-data-health.mjs';
import {publishServerData} from '../services/server-data-publish.mjs';
import {buildSourceKey, DEFAULT_BUILD_SOURCE} from '../src/core/build-source.mjs';
import {hexRecommendations} from '../src/core/hex-recommendations.mjs';
import {characterSourceURL} from '../src/core/mechanic-source.mjs';
import {rankingKey} from '../src/core/rankings.mjs';
import {profile} from '../src/core/rules.mjs';

const seedRoot = fileURLToPath(new URL('./fixtures/snapshot-16.20/', import.meta.url));
const checker = fileURLToPath(new URL('../scripts/check-server-health.mjs', import.meta.url));
const run = promisify(execFile);
const oldPatch = '16.20', futurePatch = '16.99', futureVersion = '16.99.1';
const futureID = 'FutureHero', augmentID = 99901;
const priorTime = Date.parse('2026-10-18T00:00:00Z'), futureTime = priorTime + 3_600_000;
const roundClock = time => () => new Date(time).toISOString();
const portToFuture = value => JSON.parse(JSON.stringify(value).replaceAll(oldPatch, futurePatch));
const buildKey = (hero, role, patch) => buildSourceKey(hero, role, DEFAULT_BUILD_SOURCE, patch);
const krDiamond = {region:'kr', tier:'diamond_plus'};
const opgg = 'https://lol-api-champion.op.gg';

let sandbox, seed, futureGame, oldStatus, privatePEM, keys, keyFile, baselineRoot, baselinePublic;

function nextGame(game) {
 const next = portToFuture(game);
 const template = next.champions[0];
 const hero = JSON.parse(JSON.stringify(template).replaceAll(template.id, futureID));
 const url = characterSourceURL(futurePatch, futureID);
 Object.assign(hero, {key:99901, name:'Future Hero', combatStatsSource:{patch:futurePatch, url}});
 Object.assign(hero.mechanicSource.character, {
  url, sha256:createHash('sha256').update('Synthetic FutureHero character record').digest('hex'),
 });
 next.champions.push(hero);
 next.augments.push({
  ...next.augments[0], id:augmentID, key:'ARAM_FutureAugment', sourceKey:'Cherry_FutureAugment_Summary',
  name:'Future Augment', description:'Synthetic augment for the future patch fixture.',
 });
 return next;
}

function patchNotes({patch}, time) {
 const officialPatch = '26.' + patch.split('.')[1];
 return {schema:1, scope:'summoners-rift', patches:[{
  patch, officialPatch, mode:'rift', publishedAt:roundClock(time)(),
  sourceURL:`https://www.leagueoflegends.com/en-us/news/game-updates/league-of-legends-patch-${officialPatch.replace('.', '-')}-notes/`,
  champions:[], items:[], systems:[],
 }]};
}

async function collect(root, {future = true, failure} = {}) {
 const time = future ? futureTime : priorTime;
 const copy = future ? portToFuture : structuredClone;
 const network = createServerDataFetch({
  intervalMs:0,
  transport:async url => {
   if (failure === '403' && url === opgg + '/fixture/builds') return new Response(null, {status:403});
   if (failure === 'rollout' && url === opgg + '/fixture/builds/FutureHero') return new Response(null, {status:404});
   throw Error('Unexpected upstream request: ' + url);
  },
 });
 let buildsChecked = 0;
 async function requestBuild(url) {
  const response = await network.fetcher(url);
  if (!response.ok) throw Error('OP.GG returned HTTP ' + response.status);
 }
 return collectServerData({
  root, seedRoot, network, clock:roundClock(time),
  providers:{
   game:async () => structuredClone(future ? futureGame : seed.game),
   patchNotes:async game => patchNotes(game, time),
   rankings:async (game, source) => {
    const key = rankingKey(game.patch, source);
    if ((failure === 'rollout' && key === rankingKey(game.patch, krDiamond)) ||
        (failure === 'global' && key === rankingKey(game.patch, DEFAULT_BUILD_SOURCE))) throw Error('Ranking unavailable');
    const ref = copy(seed.rankings.entries[rankingKey(oldPatch, source)]);
    return {...ref, championCount:game.champions.length};
   },
   builds:async (hero, role) => {
    if (failure === '403') await requestBuild(opgg + '/fixture/builds');
    if (failure === 'threshold' && buildsChecked++ < 16) throw Error('No build sample');
    if (hero.id === futureID) {
     if (failure === 'rollout') await requestBuild(opgg + '/fixture/builds/FutureHero');
     const template = seed.game.champions[0];
     const ref = copy(seed.builds.entries[buildKey(template.id, 'top', oldPatch)]);
     return {...ref, champion:hero.id, role, sourceUrl:ref.sourceUrl.replace('/aatrox/', '/futurehero/'), skillOptions:undefined};
    }
    return copy(seed.builds.entries[buildKey(hero.id, role, oldPatch)]);
   },
   hex:async hero => {
    if (hero.id !== futureID) return copy(seed['hex-builds'].entries[hero.id]);
    if (failure === 'rollout') throw Error('OP.GG returned no Hex sample');
    const ref = copy(seed['hex-builds'].entries[seed.game.champions[0].id]);
    return {...ref, champion:hero.id, sourceUrl:ref.sourceUrl.replace('/aatrox/', '/futurehero/')};
   },
  },
 });
}

const publish = (root, publicRoot, time) =>
 publishServerData({root, publicRoot, keyFile, clock:() => time, generations:true});
const readManifest = (root, schema) => fs.readFile(path.join(root, 'v' + schema, 'latest.json'));

async function readAssets(root, manifest) {
 return Object.fromEntries(await Promise.all(Object.values(manifest.files).map(async file =>
  [file.sha256, await fs.readFile(path.join(root, 'v' + manifest.schema, 'assets', file.file))])));
}

before(async () => {
 sandbox = await fs.mkdtemp(path.join(os.tmpdir(), 'rift-cross-patch-'));
 baselineRoot = path.join(sandbox, 'baseline');
 baselinePublic = path.join(sandbox, 'baseline-public');
 keyFile = path.join(sandbox, 'test-key.pem');
 const {privateKey, publicKey} = generateKeyPairSync('ed25519');
 privatePEM = privateKey.export({type:'pkcs8', format:'pem'});
 keys = {'data-20261014':publicKey.export({type:'spki', format:'pem'})};
 await fs.writeFile(keyFile, privatePEM, {mode:0o600});
 seed = await loadServerSeed(seedRoot);
 futureGame = nextGame(seed.game);
 oldStatus = await collect(baselineRoot, {future:false});
 assert.equal(oldStatus.state, 'ok');
 const baseline = await publish(baselineRoot, baselinePublic, priorTime);
 assert.equal(baseline.generation.manifest.version, '16.20.1');
 assert.equal(baseline.generationV3.manifest.version, '16.20.1');
});

after(async () => {
 if (sandbox) await fs.rm(sandbox, {recursive:true, force:true});
});

test('Next-Patch Evolution: Future Patch Graceful Rollout', async () => {
 const root = path.join(sandbox, 'rollout'), publicRoot = path.join(sandbox, 'rollout-public');
 await Promise.all([fs.cp(baselineRoot, root, {recursive:true}), fs.cp(baselinePublic, publicRoot, {recursive:true})]);
 const priorV2 = await readManifest(publicRoot, 2);
 const legacy = verifyGenerationEnvelope(JSON.parse(priorV2), {keys});
 const priorV2Assets = await readAssets(publicRoot, legacy);
 const status = await collect(root, {failure:'rollout'});
 assert.equal(status.state, 'partial', status.error ?? status.generationError);
 assert.equal(status.publishableV3, true);
 assert.deepEqual(status.network.blocked, {});
 assert.deepEqual(status.datasets.rankings.missingKeys, [rankingKey(futurePatch, krDiamond)]);
 const futureRole = profile(futureGame.champions.at(-1)).roles[0];
 assert.deepEqual(status.datasets.builds.missingKeys, [buildKey(futureID, futureRole, futurePatch)]);
 assert.deepEqual(status.datasets['hex-builds'].missingKeys, [futureID]);
 for (const {collected, expected} of [status.generationCoverage.builds, status.generationCoverage.hex]) {
  assert.ok(collected / expected > 0.97);
 }

 await publish(root, publicRoot, futureTime);
 const manifest = verifyGenerationEnvelope(JSON.parse(await readManifest(publicRoot, 3)), {keys});
 assert.equal(manifest.schema, 3);
 assert.equal(manifest.version, futureVersion);
 assert.deepEqual(manifest.coverage, status.generationCoverage);
 assert.deepEqual(await readManifest(publicRoot, 2), priorV2);
 const v2Assets = await readAssets(publicRoot, legacy);
 assert.deepEqual(v2Assets, priorV2Assets);
 assert.equal((await decodeGenerationAssets(legacy, v2Assets)).game.version, '16.20.1');

 const health = await writeServerDataHealth({status, publicRoot, keys, clock:() => futureTime});
 const json = await fs.readFile(path.join(publicRoot, HEALTH_FEED_PATH.slice(1)), 'utf8');
 assert.deepEqual(validateServerDataHealth(JSON.parse(json)), health);
 assert.equal(health.overall, 'degraded');
 assert.equal(health.channels.coreV3.patch, futurePatch);
 assert.equal(health.channels.coreV2.patch, oldPatch);
 for (const directory of [root, publicRoot]) {
  assert.ok(!json.includes(directory) && !json.includes(JSON.stringify(directory).slice(1, -1)), 'Health leaked a local directory');
 }
 for (const line of privatePEM.trim().split(/\r?\n/)) assert.ok(!json.includes(line), 'Health leaked signing material');

 let data = structuredClone(seed.game);
 const requests = [];
 const fetcher = async url => {
  const relative = new URL(url).pathname;
  requests.push(relative);
  assert.match(relative, /^\/v3\/(?:latest\.json|assets\/[a-f0-9]{64}\.json\.gz)$/);
  return new Response(await fs.readFile(path.join(publicRoot, relative.slice(1))));
 };
 const cache = await createDataGenerationCache({
  root:path.join(sandbox, 'client'), getData:() => data, replace:next => { data = next; },
  prepare:async (bundle, signed) => {
   const next = structuredClone(bundle.game);
   applyFeedBundle(next, bundle, signed);
   return next;
  },
  canActivate:() => true, keys, clock:() => futureTime,
  download:(relative, options) => downloadDataGeneration(relative, {...options, fetcher}),
 });
 const summary = await cache.check();
 assert.equal(summary.phase, 'ready');
 assert.ok(cache.isActive());
 assert.deepEqual(requests, ['/v3/latest.json', ...Object.values(manifest.files).map(file => '/v3/assets/' + file.file)]);
 assert.equal(summary.protocol, 3);
 assert.deepEqual(summary.coverage, manifest.coverage);
 assert.equal(data.version, futureVersion);
 assert.ok(data.augments.some(augment => augment.id === augmentID));
 const futureHero = data.champions.find(hero => hero.id === futureID);
 const futureProfile = profile(futureHero);
 assert.equal(futureProfile.reviewed, false);
 assert.equal(futureProfile.build, null);
 assert.ok(!Object.values(data.buildSources).some(ref => ref.champion === futureID));
 assert.ok(!Object.hasOwn(data.hexBuilds, futureID));
 const recommendations = hexRecommendations({data, hero:futureID, owned:[]});
 assert.deepEqual(recommendations.rows, []);
 assert.equal(recommendations.bestChoice, null);
 assert.equal(recommendations.source, null);
});

test('Next-Patch Evolution: Threshold & Circuit-Breaker Guard', async t => {
 const previous = await readManifest(baselinePublic, 3);
 for (const [failure, overall] of [['threshold', 'degraded'], ['global', 'degraded'], ['403', 'blocked']]) {
  await t.test(failure, async () => {
   const status = await collect(baselineRoot, {failure});
   assert.equal(status.publishableV3, false);
   if (failure === 'threshold') {
    const {collected, expected} = status.generationCoverage.builds;
    assert.ok(collected / expected < 0.97);
    assert.equal(status.datasets.rankings.failed, 0);
    assert.equal(status.datasets['hex-builds'].failed, 0);
   }
   if (failure === 'global') {
    assert.deepEqual(status.generationCoverage.rankings.missing, [rankingKey(futurePatch, DEFAULT_BUILD_SOURCE)]);
    assert.equal(status.datasets.builds.failed, 0);
    assert.equal(status.datasets['hex-builds'].failed, 0);
   }
   if (failure === '403') {
    assert.equal(status.interruption, 'SOURCE_PAUSED');
    assert.deepEqual(status.network.blocked, {'OP.GG':'HTTP 403'});
    assert.equal(status.network.requests, 1);
   }
   await assert.rejects(publish(baselineRoot, baselinePublic, futureTime), /本轮采集未完整完成/);
   assert.deepEqual(await readManifest(baselinePublic, 3), previous);
   const health = await buildServerDataHealth({status, publicRoot:baselinePublic, keys, clock:() => futureTime});
   assert.equal(health.overall, overall);
   assert.equal(health.channels.coreV3.patch, oldPatch);
  });
 }
});

test('Next-Patch Evolution: CLI Health Checker', async () => {
 const now = Date.now();
 const healthy = await buildServerDataHealth({status:oldStatus, publicRoot:baselinePublic, keys, clock:() => priorTime});
 assert.equal(healthy.overall, 'ok');
 for (const [overall, expected] of [['ok', 0], ['degraded', 2], ['blocked', 1], ['stale', 1]]) {
  const stale = overall === 'stale';
  const doc = {
   ...healthy, overall:stale ? 'ok' : overall,
   generatedAt:new Date(now - (stale ? (HEALTH_MAX_AGE_HOURS + 1) * 3_600_000 : 0)).toISOString(),
  };
  const file = path.join(sandbox, overall + '.json');
  await fs.writeFile(file, JSON.stringify(doc));
  const result = await run(process.execPath, [checker, '--file', file, '--json']).then(
   ({stdout}) => ({code:0, stdout}),
   error => ({code:error.code, stdout:error.stdout}),
  );
  assert.equal(result.code, expected, overall);
  assert.equal(JSON.parse(result.stdout).overall, overall);
 }
});
