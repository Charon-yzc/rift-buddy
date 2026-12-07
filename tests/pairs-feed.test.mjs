import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {DEFAULT_BUILD_SOURCE} from '../src/core/build-source.mjs';
import {pairApiUrl,pairSourceUrl} from '../src/core/pair-statistics.mjs';
import {fetchPairStatistics,loadPairStatisticsCache} from '../services/pair-statistics-cache.mjs';
import {createPairsFeedSync,fetchPairsFeed,PAIRS_FEED_PATH,verifyPairsEnvelope} from '../services/pairs-feed.mjs';
import {publishPairsFeed} from '../services/pairs-feed-publish.mjs';
import {createServerDataFetch} from '../services/server-data-fetch.mjs';
import {buildServerDataHealth} from '../services/server-data-health.mjs';
import {collectServerPairs} from '../services/server-pairs-collector.mjs';

const publishedAt='2026-10-18T12:00:00.000Z';
const clock=()=>publishedAt;
const source=DEFAULT_BUILD_SOURCE;

function pairEntry(champion,role,game,scope,pairs=[]){
 return {champion:champion.id,role,pairs,fetchedAt:publishedAt,rawSha256:'a'.repeat(64),
  url:pairApiUrl(champion.key,role,scope,game.patch),
  sourceUrl:pairSourceUrl(champion.id,role,scope,game.patch)};
}

function collectorFixture(){
 const champions=[{id:'Ahri',key:103},{id:'Ashe',key:22},{id:'Lux',key:99},{id:'Garen',key:86}];
 const game={patch:'16.20',champions};
 const entries=Object.fromEntries(champions.flatMap(({id})=>['top','jungle','mid','bottom','support'].map(role=>
  [id+':'+role,{champion:id,role,patch:game.patch,...source}])));
 return {game,builds:{entries},clock};
}

for(const {missing,publishable} of [{missing:1,publishable:true},{missing:2,publishable:false}]){
 test(`pairs collector ${publishable?'accepts 95%':'rejects 90%'} coverage`,async()=>{
  let attempted=0;
  const result=await collectServerPairs({...collectorFixture(),network:{},fetchEntry:async(champion,role,game,scope)=>{
   if(++attempted<=missing)throw Error('Missing upstream row');
   return pairEntry(champion,role,game,scope);
  }});
  assert.equal(attempted,20);
  assert.deepEqual(result.coverage,{expected:20,collected:20-missing,missingCount:missing});
  assert.equal(result.failed,missing);
  assert.equal(result.skipped,0);
  assert.equal(result.publishable,publishable);
  if(publishable)assert.equal(result.snapshot.entries.length,19);
  else assert.equal(result.snapshot,null);
 });
}

test('pairs collector stops immediately when an upstream 403 pauses the source',async()=>{
 const network=createServerDataFetch({intervalMs:0,transport:async()=>new Response(null,{status:403})});
 let attempted=0;
 const result=await collectServerPairs({...collectorFixture(),network,fetchEntry:(...args)=>{
  attempted++;
  return fetchPairStatistics(...args);
 }});
 assert.equal(attempted,1);
 assert.equal(result.network.requests,1);
 assert.deepEqual(result.network.blocked,{'OP.GG':'HTTP 403'});
 assert.equal(result.interruption,'SOURCE_PAUSED');
 assert.equal(result.blocked,true);
 assert.equal(result.failed,1);
 assert.equal(result.skipped,19);
 assert.deepEqual(result.coverage,{expected:20,collected:0,missingCount:20});
 assert.equal(result.publishable,false);
 assert.equal(result.snapshot,null);
});

function feedFixture(patch='16.20',scope=source,wins=60){
 const champions=[{id:'Ahri',key:103},{id:'Lux',key:99}];
 const game={patch,champions};
 const snapshot={schema:1,source:'OP.GG',...scope,patch,entries:[
  pairEntry(champions[0],'mid',game,scope,[{champion:'Lux',role:'support',games:100,wins}]),
 ]};
 return {game,snapshot,coverage:{expected:1,collected:1,missingCount:0}};
}

async function signingFixture(t){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'pairs-feed-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const publicRoot=path.join(root,'public');
 const {privateKey,publicKey}=generateKeyPairSync('ed25519');
 const keyFile=path.join(root,'private.pem'),keyId='test';
 await fs.writeFile(keyFile,privateKey.export({type:'pkcs8',format:'pem'}),{mode:0o600});
 const keys={[keyId]:publicKey.export({type:'spki',format:'pem'})};
 const filename=path.join(publicRoot,PAIRS_FEED_PATH.slice(1));
 const assets=path.join(path.dirname(filename),'assets');
 const publish=({game,snapshot,coverage})=>publishPairsFeed({data:game,snapshot,coverage,publicRoot,keyFile,keyId,keys,clock});
 const fetcher=async url=>{
  const relative=new URL(url).pathname;
  if(relative===PAIRS_FEED_PATH)return new Response(await fs.readFile(filename));
  assert.match(relative,/^\/pairs\/v1\/assets\/[a-f0-9]{64}\.json\.gz$/);
  return new Response(await fs.readFile(path.join(assets,path.basename(relative))));
 };
 return {root,publicRoot,filename,assets,keys,publish,fetcher};
}

test('signed pairs feed round-trips, prunes obsolete assets and rejects tampering and downgrades',async t=>{
 const {filename,assets,keys,publish,fetcher}=await signingFixture(t);
 const prior=await publish(feedFixture('16.19'));
 await fs.access(path.join(assets,prior.file.file));
 const input=feedFixture(),manifest=await publish(input);
 const envelope=JSON.parse(await fs.readFile(filename,'utf8'));
 assert.deepEqual(verifyPairsEnvelope(envelope,{keys}),manifest);
 assert.deepEqual(await fs.readdir(assets),[manifest.file.file]);
 assert.deepEqual(await fetchPairsFeed(input.game,{fetcher,clock,keys}),{manifest,envelope,snapshot:input.snapshot});

 const signature=Buffer.from(envelope.signature,'base64');
 signature[0]^=1;
 const tampered={...envelope,signature:signature.toString('base64')};
 assert.throws(()=>verifyPairsEnvelope(tampered,{keys}),/Invalid pair statistics signature/);
 await assert.rejects(fetchPairsFeed(input.game,{clock,keys,fetcher:async url=>{
  assert.equal(new URL(url).pathname,PAIRS_FEED_PATH);
  return Response.json(tampered);
 }}),/Invalid pair statistics signature/);
 await assert.rejects(publish(feedFixture('16.19')),/patch downgrade/);
 assert.deepEqual(JSON.parse(await fs.readFile(filename,'utf8')),envelope);
 assert.deepEqual(await fs.readdir(assets),[manifest.file.file]);
});

test('pairs feed returns null when the manifest or asset is missing',async t=>{
 const {keys,publish,fetcher}=await signingFixture(t);
 const input=feedFixture();
 assert.equal(await fetchPairsFeed(input.game,{clock,keys,fetcher:async url=>{
  assert.equal(new URL(url).pathname,PAIRS_FEED_PATH);
  return new Response(null,{status:404});
 }}),null);
 const manifest=await publish(input);
 assert.equal(await fetchPairsFeed(input.game,{clock,keys,fetcher:async url=>{
  const relative=new URL(url).pathname;
  if(relative===PAIRS_FEED_PATH)return fetcher(url);
  assert.equal(relative,'/pairs/v1/assets/'+manifest.file.file);
  return new Response(null,{status:404});
 }}),null);
});

test('pairs feed sync updates the cache while preserving existing scopes',async t=>{
 const {root,keys,publish,fetcher}=await signingFixture(t);
 const input=feedFixture(),{game,snapshot}=input;
 const prior=feedFixture(game.patch,source,50).snapshot;
 const other=feedFixture(game.patch,{...source,region:'kr'}).snapshot;
 const older=feedFixture('16.19').snapshot;
 const filename=path.join(root,'pair-statistics-cache.json');
 await fs.writeFile(filename,JSON.stringify({schema:1,snapshots:[prior,other,older]}));
 game.pairStatistics=await loadPairStatisticsCache([filename],game);
 await publish(input);
 let updates=0;
 const sync=createPairsFeedSync({root,getData:()=>game,fetcher,keys,clock,onUpdate:()=>updates++});
 const result=await sync.check();
 assert.equal(game.pairStatistics,result);
 assert.equal(updates,1);
 const persisted=JSON.parse(await fs.readFile(filename,'utf8'));
 assert.deepEqual(persisted,{schema:1,snapshots:result.snapshots});
 assert.deepEqual(persisted.snapshots,[older,snapshot,other]);
});

test('server health shows the published pairs channel and its coverage',async t=>{
 const {publicRoot,keys,publish}=await signingFixture(t);
 const input=feedFixture();
 const readHealth=()=>buildServerDataHealth({status:{state:'ok',patch:input.game.patch},publicRoot,keys,clock});
 assert.equal((await readHealth()).channels.pairs,undefined);
 await publish(input);
 assert.deepEqual((await readHealth()).channels.pairs,{present:true,version:null,patch:input.game.patch,
  publishedAt,checkedAt:null,coverage:input.coverage});
});
