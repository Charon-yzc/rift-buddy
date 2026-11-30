import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {gzipSync} from 'node:zlib';
import {syncBaselines} from '../scripts/sync-baselines.mjs';
import {ABILITIES_FEED_PATH,abilitiesFeedRelease} from '../services/abilities-feed.mjs';
import {feedHash} from '../services/data-feed.mjs';
import {createGenerationCoverage,createGenerationRecipe,generationRelease,packGenerationBundle,projectGenerationBundle} from '../services/data-generation.mjs';
import {NATIONAL_FEED_PATH} from '../services/national-feed.mjs';
import {PAIRS_FEED_PATH,pairsFeedRelease} from '../services/pairs-feed.mjs';
import {loadServerSeed,serverBuildJobs} from '../services/server-data-collector.mjs';
import {DEFAULT_BUILD_SOURCE} from '../src/core/build-source.mjs';
import {defaultBuildJobs} from '../src/core/default-build-jobs.mjs';
import {deriveChampionProfile} from '../src/core/dynamic-profile.mjs';
import {mechanicCarryForward,mechanicReview} from '../src/core/mechanic-review.mjs';
import {characterSourceURL,dataDragonMechanicURL} from '../src/core/mechanic-source.mjs';
import {NATIONAL_TIERS,parseNationalRankings} from '../src/core/national-reference.mjs';
import {pairApiUrl,pairSourceUrl} from '../src/core/pair-statistics.mjs';
import {rankingKey} from '../src/core/rankings.mjs';
import {profile} from '../src/core/rules.mjs';

const futurePatch='16.99';
const futureMage={
 id:'FuturePatchMage',tags:['Mage'],partype:'Mana',
 info:{attack:2,magic:9,difficulty:7},stats:{attackrange:550},
};
const rankingsFor=(champion,...roles)=>({
 [rankingKey(futurePatch,DEFAULT_BUILD_SOURCE)]:{
  boards:Object.fromEntries(roles.map(role=>[role,[{champion:champion.id}]])),
 },
});
const readFixture=async name=>JSON.parse(await fs.readFile(new URL('./fixtures/'+name,import.meta.url),'utf8'));

test('default build jobs prefer live ranking roles for an unreviewed champion',()=>{
 const unranked={...futureMage,id:'UnrankedFutureMage'};
 const game={patch:futurePatch,champions:[futureMage,unranked]};
 assert.deepEqual(defaultBuildJobs(game,rankingsFor(futureMage,'jungle','support'),{}),[
  {champion:futureMage,role:'jungle'},
  {champion:futureMage,role:'support'},
  {champion:unranked,role:'mid'},
 ]);
});

test('dynamic profiles preserve reviewed rules and label inferred fields for future champions',()=>{
 const reviewed={id:'Seraphine',tags:['Mage','Support']};
 const authored=profile(reviewed,'support');
 assert.equal(authored.reviewed,true);
 assert.deepEqual(deriveChampionProfile(reviewed,{
  role:'support',patch:futurePatch,rankings:rankingsFor(reviewed,'jungle'),
 }),{...authored,activeRoles:['jungle'],profileSource:'reviewed'});

 assert.deepEqual(deriveChampionProfile(futureMage,{
  patch:futurePatch,rankings:rankingsFor(futureMage,'jungle','support'),
 }),{
  ...profile(futureMage),reviewed:false,profileSource:'auto-derived',
  roles:['jungle','support'],activeRoles:['jungle','support'],manaFree:false,
  damage:'ap',damageWeights:{ad:0,ap:1},build:'mage',
  frontline:null,sustain:null,poke:true,peel:null,engage:null,aoe:null,
 });

 const futureTank={
  id:'FuturePatchTank',tags:['Tank'],partype:'Energy',
  info:{attack:6,magic:5},stats:{attackrange:175},
 };
 assert.deepEqual(deriveChampionProfile(futureTank,{patch:futurePatch,rankings:{}}),{
  ...profile(futureTank),reviewed:false,profileSource:'auto-derived',
  roles:['top'],activeRoles:[],manaFree:true,
  damage:'mixed',damageWeights:{ad:0.55,ap:0.45},build:'tank',
  frontline:true,sustain:null,poke:null,peel:null,engage:null,aoe:null,
 });
});

test('mechanic compatibility carries forward only while reviewed content is unchanged',async()=>{
 const game=await readFixture('snapshot-16.20/game.json');
 const reviewed=game.champions.find(hero=>hero.id==='Sejuani');
 assert.equal(mechanicCarryForward(reviewed,game.patch),'current');

 const future=structuredClone(reviewed);
 const characterURL=characterSourceURL(futurePatch,future.id);
 future.combatStatsSource={patch:futurePatch,url:characterURL};
 Object.assign(future.mechanicSource,{
  patch:futurePatch,version:futurePatch+'.1',
  dataDragonURL:dataDragonMechanicURL(futurePatch+'.1'),
 });
 future.mechanicSource.character.url=characterURL;
 assert.equal(mechanicReview(future,futurePatch),'pending-review');
 assert.equal(mechanicCarryForward(future,futurePatch),'carried-forward');

 const changes={
  'skill text':hero=>{hero.mechanicSource.spells[0].description+=' Changed.';},
  'skill range':hero=>{hero.mechanicSource.spells[0].range[0]++;},
  'combat stat':hero=>{hero.stats.hp++;},
 };
 for(const [label,change] of Object.entries(changes)){
  const changed=structuredClone(future);
  change(changed);
  assert.equal(mechanicCarryForward(changed,futurePatch),'pending-review',label);
 }
});

async function signedBaselineFixture(){
 const seed=await loadServerSeed(fileURLToPath(new URL('./fixtures/snapshot-16.20/',import.meta.url)));
 const {game}=seed,{patch,version,champions}=game;
 const publishedAt='2026-10-20T10:30:00.000Z',sequence=1;
 game.patchNotes={schema:1,scope:'summoners-rift',patches:[]};
 const recipe=createGenerationRecipe(seed,serverBuildJobs(seed));
 const coverage=createGenerationCoverage(recipe);
 const bundle=projectGenerationBundle(seed,recipe,{coverage});
 const {files,assets}=packGenerationBundle(bundle,recipe,{coverage});
 const generation={schema:3,patch,version,sequence,publishedAt,checkedAt:publishedAt,files,recipe,coverage};
 generation.release=generationRelease(generation);

 const {publicKey,privateKey}=generateKeyPairSync('ed25519');
 const keys={test:publicKey.export({type:'spki',format:'pem'})};
 const responses=new Map(),envelopes=new Map();
 const serveManifest=(endpoint,manifest)=>{
  const bytes=Buffer.from(JSON.stringify(manifest));
  const envelope={keyId:'test',payload:bytes.toString('base64'),signature:sign(null,bytes,privateKey).toString('base64')};
  envelopes.set(endpoint,envelope);
  responses.set(endpoint,JSON.stringify(envelope));
  return envelope;
 };
 const serveAsset=(endpoint,value)=>{
  const raw=Buffer.from(JSON.stringify(value)),packed=gzipSync(raw),sha256=feedHash(packed);
  const file={file:sha256+'.json.gz',sha256,bytes:packed.length,rawSha256:feedHash(raw),rawBytes:raw.length};
  responses.set(endpoint.replace('latest.json','assets/'+file.file),packed);
  return file;
 };
 serveManifest('/v3/latest.json',generation);
 for(const file of Object.values(files))responses.set('/v3/assets/'+file.file,assets[file.sha256]);

 const nationalFixture=await readFixture('national-reference-16.20.json');
 const nationalEntries=NATIONAL_TIERS.map(({id:tier})=>parseNationalRankings(nationalFixture.rankings,{
  data:game,tier,fetchedAt:publishedAt,
 }));
 const national=serveManifest(NATIONAL_FEED_PATH,{
  schema:1,kind:'national-rankings',provider:'tencent101',patch,sequence,publishedAt,
  entries:Object.fromEntries(nationalEntries.map(entry=>[entry.key,entry])),
 });

 const [first,second]=champions;
 const pairs={
  schema:1,source:'OP.GG',patch,...DEFAULT_BUILD_SOURCE,
  entries:[{
   champion:first.id,role:'mid',fetchedAt:publishedAt,rawSha256:'a'.repeat(64),
   url:pairApiUrl(first.key,'mid',DEFAULT_BUILD_SOURCE,patch),
   sourceUrl:pairSourceUrl(first.id,'mid',DEFAULT_BUILD_SOURCE,patch),
   pairs:[{champion:second.id,role:'jungle',games:100,wins:52}],
  }],
 };
 const pairsManifest={
  schema:1,kind:'pair-statistics',provider:'OP.GG',patch,sequence,publishedAt,...DEFAULT_BUILD_SOURCE,
  coverage:{expected:1,collected:1,missingCount:0},file:serveAsset(PAIRS_FEED_PATH,pairs),
 };
 pairsManifest.release=pairsFeedRelease(pairsManifest);
 serveManifest(PAIRS_FEED_PATH,pairsManifest);

 const source={url:'https://game.gtimg.cn/images/lol/act/img/js/hero/'+first.key+'.js',sha256:'b'.repeat(64)};
 const abilities={
  schema:1,patch,version,fetchedAt:publishedAt,sources:[source],
  champions:champions.map(({id,key})=>({
   id,resource:'Mana',source:{...source,url:'https://game.gtimg.cn/images/lol/act/img/js/hero/'+key+'.js'},
   abilities:['P','Q','W','E','R'].map(key=>({
    key,name:key,description:'Fixture ability description',icon:'https://game.gtimg.cn/'+key+'.png',
    maxRank:key==='P'?null:3,metrics:[],notes:[],variants:[],
   })),
  })),
 };
 const abilitiesManifest={
  schema:1,kind:'abilities',patch,version,sequence,publishedAt,champions:champions.length,
  file:serveAsset(ABILITIES_FEED_PATH,abilities),
 };
 abilitiesManifest.release=abilitiesFeedRelease(abilitiesManifest);
 serveManifest(ABILITIES_FEED_PATH,abilitiesManifest);

 return {
  keys,clock:()=>Date.parse(publishedAt),responses,envelopes,
  expected:{
   'game.json':bundle.game,'rankings.json':bundle.rankings,'builds.json':bundle.builds,
   'hex-builds.json':bundle['hex-builds'],'patch-notes.json':game.patchNotes,
   'national-feed.json':national,'pair-statistics.json':pairs,'abilities.json':abilities,
  },
 };
}

test('baseline sync validates all signed feeds before atomically replacing local JSON',async t=>{
 const {keys,clock,responses,envelopes,expected}=await signedBaselineFixture();
 const dataDir=await fs.mkdtemp(path.join(os.tmpdir(),'phase3-baselines-'));
 t.after(()=>fs.rm(dataDir,{recursive:true,force:true}));
 const names=Object.keys(expected).sort();
 const previous='{"previous":true}';
 for(const name of names)await fs.writeFile(path.join(dataDir,name),previous);

 const origin='https://baselines.example.test';
 const fetcher=async url=>{
  const request=new URL(url);
  assert.equal(request.origin,origin);
  assert.ok(responses.has(request.pathname),'Unexpected feed request '+url);
  return new Response(responses.get(request.pathname));
 };
 const sync=options=>syncBaselines({dataDir,origin,fetcher,keys,clock,...options});
 const assertUnchanged=async()=>{
  assert.deepEqual(await fs.readdir(dataDir),names);
  for(const name of names)assert.equal(await fs.readFile(path.join(dataDir,name),'utf8'),previous,name);
 };
 const assertSummary=(result,dryRun)=>{
  assert.deepEqual({...result,updated:[...result.updated].sort()},{
   dryRun,protocol:3,version:expected['game.json'].version,patch:expected['game.json'].patch,
   updated:names,skipped:[],
  });
 };
 const rename=fs.rename;
 const writes=t.mock.method(fs,'writeFile');
 const renames=t.mock.method(fs,'rename',async (from,to)=>{
  const name=path.basename(to);
  assert.ok(Object.hasOwn(expected,name));
  assert.equal(path.dirname(from),path.dirname(to));
  assert.notEqual(from,to);
  assert.equal(await fs.readFile(to,'utf8'),previous);
  assert.deepEqual(JSON.parse(await fs.readFile(from,'utf8')),expected[name]);
  await rename(from,to);
 });

 assertSummary(await sync({dryRun:true}),true);
 await assertUnchanged();

 for(const [endpoint,envelope] of envelopes){
  const signature=Buffer.from(envelope.signature,'base64');
  signature[0]^=1;
  responses.set(endpoint,JSON.stringify({...envelope,signature:signature.toString('base64')}));
  await assert.rejects(sync(),/签名校验失败|Invalid (?:pair statistics|abilities) signature$/);
  responses.set(endpoint,JSON.stringify(envelope));
  await assertUnchanged();
 }
 assert.equal(writes.mock.callCount(),0);
 assert.equal(renames.mock.callCount(),0);

 assertSummary(await sync(),false);
 assert.deepEqual(renames.mock.calls.map(call=>path.basename(call.arguments[1])).sort(),names);
 assert.deepEqual(await fs.readdir(dataDir),names);
 for(const name of names){
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(dataDir,name),'utf8')),expected[name],name);
 }
});
