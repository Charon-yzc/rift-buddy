import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {buildHexRankings,deriveLocalHexRankings,validateHexRankings} from '../src/core/hex-rankings.mjs';
import {fetchHexRankingsFeed,HEX_RANKINGS_FEED_PATH,verifyHexRankingsEnvelope} from '../services/hex-rankings-feed.mjs';
import {publishHexRankingsFeed} from '../services/hex-rankings-publish.mjs';
import {buildServerDataHealth} from '../services/server-data-health.mjs';
import {renderHexRankingsTabs,renderHexChampionsRanking,renderHexAugmentsRanking} from '../src/hex-rankings-view.mjs';

const publishedAt='2026-10-18T12:00:00.000Z';
const clock=()=>publishedAt;

function fixture(patch='16.20'){
 const game={patch,champions:[{id:'Ahri'},{id:'Lux'},{id:'Ashe'}],
  augments:[{id:1,rarity:'kGold'},{id:2,rarity:'Silver'},{id:3,rarity:'Prismatic'}]};
 const row=(id,rarity,games,winRate,baselineWinRate,withheld=false)=>({id,rarity,games,winRate,baselineWinRate,withheld,pickRate:10});
 const stats=(champion,rows,combos=[])=>({augmentStats:{schema:1,source:'Mayhem:Meta',champion,patch,
  fetchedAt:publishedAt,sourceUrl:`https://mayhemmeta.com/champions/${champion.toLowerCase()}?patch=${patch}`,rows,combos}});
 const combo={a:1,b:2,winRate:64,delta:10,pickRate:2};
 const hexBuilds={
  Ahri:stats('Ahri',[row(1,'Gold',30000,60,52),row(2,'Silver',10000,65,56),row(3,'Prismatic',90000,99,90,true)],[combo,{...combo,b:99}]),
  Lux:stats('Lux',[row(1,'Gold',100,40,48),row(3,'Prismatic',50,49,48)]),
 };
 return {game,hexBuilds,combo};
}

test('Hex rankings weight games, exclude withheld rows and rank known augments and combos',()=>{
 const {game,hexBuilds,combo}=fixture();
 const payload=buildHexRankings({game,hexBuilds,publishedAt});
 assert.equal(validateHexRankings(payload,game),payload);
 assert.equal(validateHexRankings(payload),payload);
 assert.deepEqual(payload.coverage,{heroesWithStats:2,totalHeroes:3});
 const [ahri,lux]=payload.champions;
 assert.deepEqual([ahri.champion,ahri.sampleGames,ahri.winRate,ahri.tier],['Ahri',40000,53,'T1']);
 assert.deepEqual([lux.champion,lux.confidence,lux.tier],['Lux','low',null]);
 assert.deepEqual(ahri.topAugments.map(row=>row.id),[2,1]);
 assert.deepEqual(ahri.topCombos,[combo]);
 assert.deepEqual(payload.combos,[{champion:'Ahri',...combo}]);
 const [gold]=payload.augments.Gold;
 assert.deepEqual([gold.id,gold.totalGames,gold.winRate,gold.avgDelta],[1,30100,59.93,7.95]);
 assert.deepEqual(gold.topChampions.map(row=>row.champion),['Ahri','Lux']);
 assert.deepEqual(payload.augments.Silver.map(row=>row.id),[2]);
 assert.deepEqual(payload.augments.Prismatic.map(row=>[row.id,row.totalGames]),[[3,50]]);
 assert.throws(()=>validateHexRankings({...payload,patch:'16.19'},game),/patch mismatch/);
 assert.throws(()=>validateHexRankings({...payload,champions:[ahri,{...lux,tier:'T4'}]}),/tier/);
 assert.deepEqual(deriveLocalHexRankings({...game,hexBuilds,checkedAt:publishedAt}),{...payload,localDerived:true});
 assert.equal(deriveLocalHexRankings({...game,hexRankings:payload}),payload);
 assert.equal(deriveLocalHexRankings({...game,checkedAt:publishedAt}),null);
});

test('Hex ranking views render tabs, rankings and combos with source provenance',()=>{
 const {game,hexBuilds}=fixture();
 const data={...game,champions:game.champions.map(hero=>({...hero,name:hero.id})),
  augments:game.augments.map(augment=>({...augment,name:'Augment & '+augment.id})),
  hexRankings:buildHexRankings({game,hexBuilds,publishedAt})};
 const tabs=renderHexRankingsTabs('champions',data.hexRankings);
 const champions=renderHexChampionsRanking({data});
 const augments=renderHexAugmentsRanking({data,showCombos:true});
 assert.match(tabs,/^<nav\b[^>]*16\.20[^>]*>.*<\/nav>$/s);
 assert.deepEqual([...tabs.matchAll(/data-tab="([^"]+)" aria-pressed="([^"]+)"/g)].map(([,tab,pressed])=>[tab,pressed]),
  [['handbook','false'],['champions','true'],['augments','false'],['radar','false']]);
 assert.match(champions,/<ul class="hex-rank-list hex-rank-champions"[^>]*>\s*<li\b[^>]*>[\s\S]*?<b>Ahri<\/b>[\s\S]*?<\/li>[\s\S]*?<\/ul>/);
 assert.match(augments,/<ul class="hex-rank-list hex-rank-augments"[^>]*>\s*<li\b[^>]*>[\s\S]*?Augment &amp; \d[\s\S]*?<\/li>[\s\S]*?<\/ul>/);
 assert.match(augments,/<section><h3>热门组合<\/h3>[\s\S]*?<article class="hex-combo-card">[\s\S]*?Augment &amp; 1[\s\S]*?Augment &amp; 2[\s\S]*?64\.00%[\s\S]*?<\/article>[\s\S]*?<\/section>/);
 for(const html of [champions,augments]){
  assert.match(html,/<p class="hex-rank-source">来源：Mayhem:Meta · 补丁 16\.20 · 样本统计（非国服官榜）· 已覆盖 2\/3 位英雄<\/p>/);
 }
});

async function signingFixture(t){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'hex-rankings-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const publicRoot=path.join(root,'public');
 const {privateKey,publicKey}=generateKeyPairSync('ed25519');
 const keyFile=path.join(root,'private.pem'),keyId='test';
 await fs.writeFile(keyFile,privateKey.export({type:'pkcs8',format:'pem'}),{mode:0o600});
 const keys={[keyId]:publicKey.export({type:'spki',format:'pem'})};
 const filename=path.join(publicRoot,HEX_RANKINGS_FEED_PATH.slice(1));
 const publish=({game,hexBuilds})=>publishHexRankingsFeed({data:game,hexBuilds,publicRoot,keyFile,keyId,keys,clock});
 return {publicRoot,filename,keys,publish};
}

test('signed Hex rankings round-trip and preserve the previous feed on skip or downgrade',async t=>{
 const {filename,keys,publish}=await signingFixture(t);
 const input=fixture();
 const result=await publish(input);
 const envelope=JSON.parse(await fs.readFile(filename,'utf8'));
 const payload=verifyHexRankingsEnvelope(envelope,input.game,{keys});
 assert.deepEqual(result,{patch:input.game.patch,publishedAt,sequence:Date.parse(publishedAt),
  coverage:{heroesWithStats:2,totalHeroes:3},champions:2,combos:1});
 const tampered=Buffer.from(JSON.stringify({...payload,sequence:payload.sequence+1})).toString('base64');
 assert.throws(()=>verifyHexRankingsEnvelope({...envelope,payload:tampered},input.game,{keys}),/签名/);
 assert.throws(()=>verifyHexRankingsEnvelope({...envelope,payload:envelope.payload+'\n'},input.game,{keys}),/签名/);
 const fetcher=async url=>{
  assert.equal(new URL(url).pathname,HEX_RANKINGS_FEED_PATH);
  return Response.json(envelope);
 };
 assert.deepEqual(await fetchHexRankingsFeed(input.game,{fetcher,clock,keys}),{payload,envelope});
 const slightlySlowClock=()=>new Date(Date.parse(publishedAt)-2*60000).toISOString();
 assert.deepEqual(await fetchHexRankingsFeed(input.game,{fetcher,clock:slightlySlowClock,keys}),{payload,envelope});
 assert.equal(await fetchHexRankingsFeed(fixture('16.19').game,{fetcher,clock,keys}),null);
 for(const hours of [-1,27]){
  const shiftedClock=()=>new Date(Date.parse(publishedAt)+hours*3600000).toISOString();
  await assert.rejects(fetchHexRankingsFeed(input.game,{fetcher,clock:shiftedClock,keys}),/时间|更新周期/);
 }
 assert.equal(await fetchHexRankingsFeed(input.game,{fetcher:async()=>new Response(null,{status:404}),clock,keys}),null);
 assert.deepEqual(await publish({...input,hexBuilds:{}}),{skipped:true,reason:'no-stats'});
 await assert.rejects(publish(fixture('16.19')),/补丁回退/);
 assert.deepEqual(JSON.parse(await fs.readFile(filename,'utf8')),envelope);
});

test('server health shows a published Hex rankings channel when its signature verifies',async t=>{
 const {publicRoot,keys,publish}=await signingFixture(t);
 const input=fixture();
 const readHealth=()=>buildServerDataHealth({status:{state:'ok',patch:input.game.patch},publicRoot,keys,clock});
 assert.equal((await readHealth()).channels.hexRankings,undefined);
 await publish(input);
 assert.deepEqual((await readHealth()).channels.hexRankings,{present:true,version:null,patch:input.game.patch,
  publishedAt,checkedAt:null,coverage:null});
});

test('deriveLocalHexRankings ignores stale-patch hexRankings and falls back to current hexBuilds',()=>{
 const {game,hexBuilds}=fixture('16.20');
 const stale=buildHexRankings({...fixture('16.19'),publishedAt});
 const current={...game,hexBuilds,hexRankings:stale,fetchedAt:publishedAt};
 const derived=deriveLocalHexRankings(current);
 assert.equal(derived.patch,'16.20');
 assert.equal(derived.localDerived,true);
 assert.equal(derived.champions.length,2);
});
