import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {fetchChampionBuild} from '../services/build-sources.mjs';
import {createExtraBuildsFeedSync,EXTRA_BUILDS_FEED_PATH,fetchExtraBuildsFeed,verifyExtraBuildsEnvelope} from '../services/extra-builds-feed.mjs';
import {publishExtraBuildsFeed} from '../services/extra-builds-publish.mjs';
import {createServerDataFetch} from '../services/server-data-fetch.mjs';
import {buildServerDataHealth} from '../services/server-data-health.mjs';
import {collectServerExtraBuilds} from '../services/server-extra-builds-collector.mjs';
import {buildSourceKey,DEFAULT_BUILD_SOURCE,selectBuildSource} from '../src/core/build-source.mjs';
import {rankingKey} from '../src/core/rankings.mjs';

const publishedAt='2026-10-18T12:00:00.000Z';
const clock=()=>publishedAt;
const korea={region:'kr',tier:'emerald_plus'};
const diamond={region:'global',tier:'diamond_plus'};
const roles=['top','jungle','mid','bottom','support'];
const coreItems=[6655,4645,3089];
const runeTree=(id,perks)=>({id,slots:perks.map(id=>({runes:[{id}]}))});

function gameFixture(patch='16.20'){
 return {patch,champions:[{id:'Ahri',key:103},{id:'Ashe',key:22},{id:'Garen',key:86},{id:'Lux',key:99}],
  items:Object.fromEntries(coreItems.map(id=>[id,{maps:{11:true}}])),
  runes:[runeTree(8200,[8229,8226,8210,8237]),runeTree(8300,[8351,8345,8347])]};
}

function reference(champion,role,{patch},scope,{samples=100}={}){
 const position=role==='bottom'?'adc':role;
 return {schema:1,champion:champion.id,role,patch,region:scope.region,tier:scope.tier,source:'OP.GG',
  sourceUrl:`https://op.gg/lol/champions/${champion.id.toLowerCase()}/build/${position}?region=${scope.region}&type=ranked&tier=${scope.tier}&patch=${patch}`,
  fetchedAt:publishedAt,summoners:null,priority:null,core:[{items:coreItems,samples}],
  boots:[],start:[],later:[],runePage:{primaryStyleId:8200,subStyleId:8300,
   selectedPerkIds:[8229,8226,8210,8237,8345,8347,5008,5008,5001]}};
}

const keyFor=ref=>buildSourceKey(ref.champion,ref.role,ref,ref.patch);
const coverage=(scope,expected,collected)=>({...scope,expected,collected,missingCount:expected-collected,checkedAt:publishedAt});

function collectorFixture(){
 const game=gameFixture();
 const boards=Object.fromEntries(roles.map(role=>[role,game.champions.map(({id})=>({champion:id}))]));
 const rankings=Object.fromEntries([korea,diamond].map(scope=>[rankingKey(game.patch,scope),{boards}]));
 return {game,rankings,clock,network:{}};
}

for(const [missing,publishable] of [[1,true],[2,false]]){
 test(`extra builds collector ${publishable?'accepts 95%':'rejects 90%'} coverage`,async()=>{
  let attempted=0;
  const result=await collectServerExtraBuilds({...collectorFixture(),scope:korea,
   fetchBuild:async(champion,role,game,options)=>{
    if(++attempted<=missing)throw Error('Missing upstream build');
    return reference(champion,role,game,options);
   }});
  assert.equal(attempted,20);
  assert.deepEqual(result.coverage,coverage(korea,20,20-missing));
  assert.equal(result.failed,missing);
  assert.equal(result.skipped,0);
  assert.equal(Object.keys(result.entries).length,20-missing);
  assert.equal(result.publishable,publishable);
 });
}

test('extra builds collector aborts immediately when HTTP 403 pauses OP.GG',async()=>{
 let attempted=0;
 const network=createServerDataFetch({intervalMs:0,transport:async()=>new Response(null,{status:403})});
 const result=await collectServerExtraBuilds({...collectorFixture(),scope:korea,network,fetchBuild:(...args)=>{
  attempted++;
  return fetchChampionBuild(...args);
 }});
 assert.equal(attempted,1);
 assert.equal(result.network.requests,1);
 assert.deepEqual(result.network.blocked,{'OP.GG':'HTTP 403'});
 assert.equal(result.interruption,'SOURCE_PAUSED');
 assert.equal(result.blocked,true);
 assert.equal(result.publishable,false);
 assert.equal(result.failed,1);
 assert.equal(result.skipped,19);
 assert.deepEqual(result.coverage,coverage(korea,20,0));
 assert.deepEqual(result.entries,{});
});

test('alternating extra builds scopes preserves valid same-patch entries from the other scope',async()=>{
 const fixture=collectorFixture();
 const collect=(scope,existingEntries,samples)=>collectServerExtraBuilds({...fixture,scope,existingEntries,
  fetchBuild:async(champion,role,game,options)=>reference(champion,role,game,options,{samples})});
 const first=await collect(korea,{},100);
 const stale=reference(fixture.game.champions[0],'mid',gameFixture('16.19'),korea);
 const second=await collect(diamond,{...first.entries,[keyFor(stale)]:stale},200);
 const third=await collect(korea,second.entries,300);
 for(const round of [first,second,third])assert.equal(round.publishable,true);
 assert.equal(Object.keys(first.entries).length,20);
 assert.equal(Object.keys(second.entries).length,40);
 assert.equal(Object.keys(third.entries).length,40);
 assert.equal(Object.hasOwn(second.entries,keyFor(stale)),false);
 for(const [key,ref] of Object.entries(first.entries)){
  assert.deepEqual(second.entries[key],ref);
  assert.deepEqual(third.entries[key],{...ref,core:[{items:coreItems,samples:300}]});
 }
 const diamondEntries=Object.entries(second.entries).filter(([,ref])=>ref.region===diamond.region&&ref.tier===diamond.tier);
 assert.equal(diamondEntries.length,20);
 for(const [key,ref] of diamondEntries)assert.deepEqual(third.entries[key],ref);
});

function feedFixture(patch){
 const data=gameFixture(patch);
 const refs=[korea,diamond].map(scope=>reference(data.champions[0],'mid',data,scope));
 return {data,entries:Object.fromEntries(refs.map(ref=>[keyFor(ref),ref])),
  scopes:[coverage(korea,1,1),coverage(diamond,1,1)]};
}

async function signingFixture(t){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'extra-builds-feed-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const publicRoot=path.join(root,'public'),keyFile=path.join(root,'private.pem'),keyId='test';
 const {privateKey,publicKey}=generateKeyPairSync('ed25519');
 await fs.writeFile(keyFile,privateKey.export({type:'pkcs8',format:'pem'}),{mode:0o600});
 const keys={[keyId]:publicKey.export({type:'spki',format:'pem'})};
 const filename=path.join(publicRoot,EXTRA_BUILDS_FEED_PATH.slice(1));
 const assets=path.join(path.dirname(filename),'assets');
 const publish=input=>publishExtraBuildsFeed({...input,publicRoot,keyFile,keyId,keys,clock});
 const fetcher=async url=>{
  const relative=new URL(url).pathname;
  const target=path.join(publicRoot,relative.slice(1));
  try{return new Response(await fs.readFile(target));}
  catch(error){if(error.code==='ENOENT')return new Response(null,{status:404});throw error;}
 };
 return {root,publicRoot,filename,assets,keyFile,keyId,keys,publish,fetcher};
}

test('signed extra builds round-trip, prune obsolete assets and reject tampering and patch downgrades',async t=>{
 const {filename,assets,keys,publish,fetcher}=await signingFixture(t);
 const older=feedFixture('16.19'),prior=await publish(older);
 await fs.access(path.join(assets,prior.file.file));
 const input=feedFixture(),manifest=await publish(input);
 const envelope=JSON.parse(await fs.readFile(filename,'utf8'));
 assert.deepEqual(verifyExtraBuildsEnvelope(envelope,{keys}),manifest);
 assert.notEqual(prior.file.file,manifest.file.file);
 assert.deepEqual(await fs.readdir(assets),[manifest.file.file]);
 assert.deepEqual(await fetchExtraBuildsFeed(input.data,{fetcher,clock,keys}),{manifest,envelope,entries:input.entries});

 const signature=Buffer.from(envelope.signature,'base64');
 signature[0]^=1;
 const tampered={...envelope,signature:signature.toString('base64')};
 assert.throws(()=>verifyExtraBuildsEnvelope(tampered,{keys}),/Invalid extra builds signature$/);
 await assert.rejects(fetchExtraBuildsFeed(input.data,{keys,clock,fetcher:async url=>{
  const p=new URL(url).pathname;
  if(p==='/builds-extra/v2/latest.json')return new Response(null,{status:404});
  assert.equal(p,EXTRA_BUILDS_FEED_PATH);
  return Response.json(tampered);
 }}),/Invalid extra builds signature$/);
 await assert.rejects(publish(older),/patch downgrade/);
 assert.deepEqual(JSON.parse(await fs.readFile(filename,'utf8')),envelope);
 assert.deepEqual(await fs.readdir(assets),[manifest.file.file]);
});

test('extra builds fetch returns null on manifest or asset HTTP 404',async t=>{
 const {keys,publish,fetcher}=await signingFixture(t);
 const input=feedFixture();
 assert.equal(await fetchExtraBuildsFeed(input.data,{keys,clock,fetcher:async url=>{
  assert.ok(['/builds-extra/v2/latest.json',EXTRA_BUILDS_FEED_PATH].includes(new URL(url).pathname));
  return new Response(null,{status:404});
 }}),null);
 const manifest=await publish(input);
 assert.equal(await fetchExtraBuildsFeed(input.data,{keys,clock,fetcher:async url=>{
  const relative=new URL(url).pathname;
  if(relative==='/builds-extra/v2/latest.json')return new Response(null,{status:404});
  if(relative===EXTRA_BUILDS_FEED_PATH)return fetcher(url);
  assert.equal(relative,'/builds-extra/v1/assets/'+manifest.file.file);
  return new Response(null,{status:404});
 }}),null);
});

test('extra builds sync merges into builds.json and projects cleanly across scope changes',async t=>{
 const {root,keys,publish,fetcher}=await signingFixture(t);
 const input=feedFixture(),{data,entries}=input;
 const defaultBuilds={};
 const cached={};
 for(const champion of data.champions.slice(0,2)){
  const ref=reference(champion,'mid',data,DEFAULT_BUILD_SOURCE);
  defaultBuilds[champion.id+':mid']=ref;
  cached[keyFor(ref)]=ref;
 }
 const olderKorea=reference(data.champions[0],'mid',data,korea,{samples:50});
 olderKorea.fetchedAt='2026-10-18T11:00:00.000Z';
 cached[keyFor(olderKorea)]=olderKorea;
 data.buildSources=cached;
 selectBuildSource(data,korea);
 assert.deepEqual(data.builds,{'Ahri:mid':olderKorea});
 const filename=path.join(root,'builds.json');
 await fs.writeFile(filename,JSON.stringify({schema:2,entries:cached}));
 await publish(input);

 const koreaBuild=reference(data.champions[0],'mid',data,korea);
 const merged={...cached,...entries};
 let updates=0;
 const sync=createExtraBuildsFeedSync({root,getData:()=>data,fetcher,keys,clock,onUpdate:()=>updates++});
 assert.deepEqual(await sync.check(),merged);
 assert.equal(updates,1);
 assert.deepEqual(data.buildSources,merged);
 assert.deepEqual(data.builds,{'Ahri:mid':koreaBuild});
 assert.deepEqual(JSON.parse(await fs.readFile(filename,'utf8')),{schema:2,entries:merged});
 selectBuildSource(data,diamond);
 assert.deepEqual(data.builds,{'Ahri:mid':reference(data.champions[0],'mid',data,diamond)});
 selectBuildSource(data,DEFAULT_BUILD_SOURCE);
 assert.deepEqual(data.builds,defaultBuilds);
});

test('server health exposes the published buildsExtra channel and scope coverage',async t=>{
 const {publicRoot,keys,publish}=await signingFixture(t);
 const input=feedFixture();
 const readHealth=()=>buildServerDataHealth({status:{state:'ok',patch:input.data.patch},publicRoot,keys,clock});
 assert.equal((await readHealth()).channels.buildsExtra,undefined);
 await publish(input);
 assert.deepEqual((await readHealth()).channels.buildsExtra,{present:true,version:null,patch:input.data.patch,
  publishedAt,checkedAt:null,coverage:input.scopes});
});

test('extra builds v2 supports all 5 non-default OP.GG scopes and client prefers v2 over v1',async t=>{
 const {publicRoot,keyFile,keyId,keys,fetcher}=await signingFixture(t);
 const data=gameFixture();
 const krDiamond={region:'kr',tier:'diamond_plus'};
 const globalGold={region:'global',tier:'gold_plus'};
 const krGold={region:'kr',tier:'gold_plus'};
 const allScopes=[korea,diamond,krDiamond,globalGold,krGold];
 const entries={};
 for(const scope of allScopes){
  const ref=reference(data.champions[0],'mid',data,scope);
  entries[keyFor(ref)]=ref;
 }
 const scopes=allScopes.map(s=>coverage(s,1,1));
 const v2=await publishExtraBuildsFeed({entries,scopes,data,publicRoot,keyFile,keyId,keys,clock,schema:2});
 assert.equal(v2.schema,2);
 assert.equal(v2.scopes.length,5);
 const fetched=await fetchExtraBuildsFeed(data,{fetcher,keys,clock});
 assert.equal(fetched.manifest.schema,2);
 assert.equal(Object.keys(fetched.entries).length,5);
 const health=await buildServerDataHealth({status:{state:'ok',patch:data.patch},publicRoot,keys,clock});
 assert.equal(health.channels.buildsExtraV2.coverage.length,5);
});
