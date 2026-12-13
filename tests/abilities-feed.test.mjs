import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import fs from 'node:fs/promises';
import {registerHooks} from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {ABILITIES_FEED_PATH,createAbilitiesFeedSync,fetchAbilitiesFeed,loadCachedAbilitiesFeed,verifyAbilitiesEnvelope} from '../services/abilities-feed.mjs';
import {publishAbilitiesFeed} from '../services/abilities-feed-publish.mjs';
import {buildServerDataHealth} from '../services/server-data-health.mjs';

const publishedAt='2026-10-18T12:00:00.000Z';
const clock=()=>publishedAt;
const slots=['P','Q','W','E','R'];
const assetsPath='/abilities/v1/assets/';

function feedFixture(version='16.22.2'){
 const patch=version.split('.').slice(0,2).join('.');
 const data={version,patch,champions:[{id:'Ashe',key:22}]};
 const source={url:'https://game.gtimg.cn/images/lol/act/img/js/hero/22.js',sha256:'a'.repeat(64)};
 const reference={schema:1,version,patch,fetchedAt:publishedAt,sources:[source],champions:[
  {id:'Ashe',source,resource:'Mana',abilities:slots.map(key=>({
   key,name:key,description:'Ability description',icon:'https://game.gtimg.cn/'+key+'.png',
   maxRank:key==='P'?null:3,metrics:[],notes:[],variants:[],
  }))},
 ]};
 return {data,reference};
}

async function importCollector(){
 // Isolate collection from the patch-specific full-roster normalization rules.
 const normalizer=new URL('../scripts/ability-reference-normalize.mjs',import.meta.url).href;
 const replacement=`export function normalizeAbilityReference(game,records,{sources,fetchedAt}){
  return {schema:1,version:game.version,patch:game.patch,sources,fetchedAt,
   champions:game.champions.map(({id})=>{
    const {raw,source}=records.get(id);
    return {id,source,resource:'Mana',abilities:raw.spells.map(({key,spellKey,abilityIconPath})=>{
     const slot=key||(spellKey==='passive'?'P':String(spellKey||'').toUpperCase());
     return {key:slot,name:slot,description:'Ability description',icon:abilityIconPath,
      maxRank:slot==='P'?null:3,metrics:[],notes:[],variants:[]};
    })};
   })};
 }`;
 const hooks=registerHooks({resolve(specifier,context,nextResolve){
  const resolved=nextResolve(specifier,context);
  return resolved.url===normalizer
   ?{url:'data:text/javascript,'+encodeURIComponent(replacement),shortCircuit:true}
   :resolved;
 }});
 try{return (await import('../services/server-abilities-collector.mjs')).collectAbilityReference;}
 finally{hooks.deregister();}
}

test('collector repairs missing and JPEG icons across champions and warns on missing Aphelios binding',async()=>{
 const collectAbilityReference=await importCollector();
 const game={...feedFixture().data,champions:[
  {id:'FixtureChampion',key:9901},{id:'FixtureChampionTwo',key:9902},{id:'Aphelios',key:523},
 ]};
 const cdn='https://ddragon.leagueoflegends.com/cdn/'+game.version;
 const cdragon='https://raw.communitydragon.org/'+game.patch+'/game';
 const tencent='https://game.gtimg.cn/images/lol/act/img/js/hero/';
 const dictionary={};
 const responses=new Map([
  [cdn+'/data/zh_CN/champion.json',{version:game.version}],
  [cdragon+'/zh_cn/data/menu/en_us/lol.stringtable.json',{entries:dictionary}],
 ]);
 for(const {id,key} of game.champions){
  const alias=id.toLowerCase();
  responses.set(cdragon+'/data/characters/'+alias+'/'+alias+'.bin.json',{});
  responses.set(tencent+key+'.js',{spells:slots.map((slot,index)=>({
   key:slot,abilityIconPath:id!=='Aphelios'&&index===0?undefined:
    'https://game.gtimg.cn/'+id+'-'+slot+(id!=='Aphelios'&&index===1?'.jpg':'.png'),
  }))});
  if(id!=='Aphelios'){
   responses.set(cdn+'/data/zh_CN/champion/'+id+'.json',{version:game.version,data:{
    [id]:{passive:{image:{full:id+'-P.png'}},spells:slots.slice(1).map(slot=>({image:{full:id+'-'+slot+'.png'}}))},
   }});
  }
 }
 const collect=()=>collectAbilityReference({game,clock,fetcher:async url=>{
  assert.ok(responses.has(url),'Unexpected source request '+url);
  return Response.json(responses.get(url));
 }});
 const {reference,warnings,autoFixedIcons}=await collect();
 assert.equal(autoFixedIcons,4);
 for(const {id,abilities} of reference.champions){
  assert.deepEqual(abilities.map(({key,icon})=>icon),slots.map((slot,index)=>
   id!=='Aphelios'&&index<2
    ?cdn+'/img/'+(index===0?'passive':'spell')+'/'+id+'-'+slot+'.png'
    :'https://game.gtimg.cn/'+id+'-'+slot+'.png'));
 }
 assert.deepEqual(warnings,[{code:'SEVERUM_TOOLTIP_BINDING',champion:'Aphelios',key:'Q',
  tooltipKey:'spell_apheliosq_tooltip_2',expectedBinding:'ApheliosSeverumQ:TotalDamage'}]);
 dictionary.spell_apheliosq_tooltip_2='@ApheliosSeverumQ:TotalDamage@';
 assert.deepEqual((await collect()).warnings,[]);
});

test('collector falls back to same-patch Riot Data Dragon records when Tencent hero files lag behind',async()=>{
 const collectAbilityReference=await importCollector();
 const game={...feedFixture('16.24.1').data,champions:[
  {id:'Ahri',key:103},{id:'Annie',key:1},{id:'Ashe',key:22},{id:'Lux',key:99},{id:'Garen',key:86},{id:'Zed',key:238},
 ]};
 const cdn='https://ddragon.leagueoflegends.com/cdn/'+game.version;
 const cdragon='https://raw.communitydragon.org/'+game.patch+'/game';
 const tencent='https://game.gtimg.cn/images/lol/act/img/js/hero/';
 const requested=[];
 const responses=new Map([
  [cdn+'/data/zh_CN/champion.json',{version:game.version}],
  [cdragon+'/zh_cn/data/menu/en_us/lol.stringtable.json',{entries:{spell_apheliosq_tooltip_2:'@ApheliosSeverumQ:TotalDamage@'}}],
 ]);
 for(const {id,key} of game.champions){
  const alias=id.toLowerCase();
  responses.set(cdragon+'/data/characters/'+alias+'/'+alias+'.bin.json',{});
  responses.set(tencent+key+'.js',{version:'16.23',hero:{heroId:String(key),alias:id},spells:[]});
  responses.set(cdn+'/data/zh_CN/champion/'+id+'.json',{version:game.version,data:{
   [id]:{
    id,key:String(key),
    passive:{name:id+'P',description:'Passive text',image:{full:id+'P.png'}},
    spells:['Q','W','E','R'].map(slot=>({name:id+slot,description:slot+' text',range:[700],cost:[50],image:{full:id+slot+'.png'}})),
   },
  }});
 }
 // Normalize mock checks `spellKey` from Data Dragon fallback; wrap real normalizer key mapping.
 const {reference,warnings,autoFixedIcons}=await collectAbilityReference({game,clock,fetcher:async url=>{
  requested.push(url);
  assert.ok(responses.has(url),'Unexpected source request '+url);
  return Response.json(responses.get(url));
 }});
 assert.equal(autoFixedIcons,0);
 assert.equal(reference.version,'16.24.1');
 assert.equal(reference.champions.length,6);
 for(const hero of reference.champions){
  assert.equal(hero.source.url,`${cdn}/data/zh_CN/champion/${hero.id}.json`);
 }
 assert.equal(reference.sources.some(s=>s.url.startsWith(tencent)),false,'Stale Tencent sources must not be attributed');
 assert.ok(requested.filter(u=>u.startsWith(tencent)).length<=4,'Stops probing Tencent once lagging streak is confirmed');
 assert.deepEqual(warnings,[{code:'TENCENT_VERSION_LAG',expected:'16.24',actual:['16.23'],fallback:'ddragon',count:6}]);
});

async function signingFixture(t){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'abilities-feed-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const publicRoot=path.join(root,'public'),keyFile=path.join(root,'private.pem'),keyId='test';
 const {privateKey,publicKey}=generateKeyPairSync('ed25519');
 await fs.writeFile(keyFile,privateKey.export({type:'pkcs8',format:'pem'}),{mode:0o600});
 const keys={[keyId]:publicKey.export({type:'spki',format:'pem'})};
 const filename=path.join(publicRoot,ABILITIES_FEED_PATH.slice(1));
 const assets=path.join(publicRoot,assetsPath.slice(1));
 const publish=input=>publishAbilitiesFeed({...input,publicRoot,keyFile,keyId,keys,clock});
 const fetcher=async url=>{
  const relative=new URL(url).pathname;
  if(relative===ABILITIES_FEED_PATH)return new Response(await fs.readFile(filename));
  assert.match(relative,/^\/abilities\/v1\/assets\/[a-f0-9]{64}\.json\.gz$/);
  return new Response(await fs.readFile(path.join(assets,path.basename(relative))));
 };
 return {root,publicRoot,filename,assets,keys,publish,fetcher};
}

test('signed abilities round-trip, prune obsolete assets and reject tampering and version downgrades',async t=>{
 const {filename,assets,keys,publish,fetcher}=await signingFixture(t);
 const older=feedFixture('16.22.1'),prior=await publish(older);
 await fs.access(path.join(assets,prior.file.file));
 const {data,reference}=feedFixture(),manifest=await publish({data,reference});
 const envelope=JSON.parse(await fs.readFile(filename,'utf8'));
 assert.deepEqual(verifyAbilitiesEnvelope(envelope,{keys}),manifest);
 assert.notEqual(prior.file.file,manifest.file.file);
 assert.deepEqual(await fs.readdir(assets),[manifest.file.file]);
 const asset=await fs.readFile(path.join(assets,manifest.file.file));
 assert.deepEqual(await fetchAbilitiesFeed(data,{fetcher,clock,keys}),{manifest,envelope,asset,reference});

 const signature=Buffer.from(envelope.signature,'base64');
 signature[0]^=1;
 const tampered={...envelope,signature:signature.toString('base64')};
 assert.throws(()=>verifyAbilitiesEnvelope(tampered,{keys}),/Invalid abilities signature$/);
 await assert.rejects(fetchAbilitiesFeed(data,{keys,clock,fetcher:async url=>{
  assert.equal(new URL(url).pathname,ABILITIES_FEED_PATH);
  return Response.json(tampered);
 }}),/Invalid abilities signature$/);

 const corruptAsset=Buffer.from(asset);
 corruptAsset[0]^=1;
 await assert.rejects(fetchAbilitiesFeed(data,{keys,clock,fetcher:async url=>{
  const relative=new URL(url).pathname;
  if(relative===ABILITIES_FEED_PATH)return fetcher(url);
  assert.equal(relative,assetsPath+manifest.file.file);
  return new Response(corruptAsset);
 }}),/校验/);

 await assert.rejects(publish(older),/version downgrade/);
 assert.deepEqual(JSON.parse(await fs.readFile(filename,'utf8')),envelope);
 assert.deepEqual(await fs.readdir(assets),[manifest.file.file]);
});

test('abilities fetch returns null on manifest or asset HTTP 404',async t=>{
 const {keys,publish,fetcher}=await signingFixture(t);
 const input=feedFixture(),{data}=input;
 assert.equal(await fetchAbilitiesFeed(data,{keys,clock,fetcher:async url=>{
  assert.equal(new URL(url).pathname,ABILITIES_FEED_PATH);
  return new Response(null,{status:404});
 }}),null);

 const manifest=await publish(input);
 assert.equal(await fetchAbilitiesFeed(data,{keys,clock,fetcher:async url=>{
  const relative=new URL(url).pathname;
  if(relative===ABILITIES_FEED_PATH)return fetcher(url);
  assert.equal(relative,assetsPath+manifest.file.file);
  return new Response(null,{status:404});
 }}),null);
});

test('abilities sync populates and caches exact-version data and ignores stale feeds',async t=>{
 const {root,keys,publish,fetcher}=await signingFixture(t);
 const input=feedFixture(),{data,reference}=input;
 await publish(input);
 let activeData=data,updates=0;
 const sync=createAbilitiesFeedSync({root,getData:()=>activeData,fetcher,keys,clock,onUpdate:()=>updates++});
 assert.deepEqual(await sync.check(),reference);
 assert.deepEqual(data.abilityReference,reference);
 assert.deepEqual(await loadCachedAbilitiesFeed(root,feedFixture().data,{keys}),reference);
 assert.equal(updates,1);

 activeData=feedFixture('16.22.3').data;
 assert.equal(await loadCachedAbilitiesFeed(root,activeData,{keys}),null);
 assert.equal(await sync.check(),null);
 assert.equal(activeData.abilityReference,undefined);
 assert.equal(updates,1);
 assert.deepEqual(await loadCachedAbilitiesFeed(root,data,{keys}),reference);
});

test('server health exposes the published abilities channel',async t=>{
 const {publicRoot,keys,publish}=await signingFixture(t);
 const input=feedFixture(),{version,patch}=input.data;
 const readHealth=()=>buildServerDataHealth({status:{state:'ok',patch},publicRoot,keys,clock});
 assert.equal((await readHealth()).channels.abilities,undefined);
 await publish(input);
 assert.deepEqual((await readHealth()).channels.abilities,{
  present:true,version,patch,publishedAt,checkedAt:null,coverage:null,
 });
});
