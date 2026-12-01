import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {createHexItemsFeedSync,fetchHexItemsFeed,HEX_ITEMS_FEED_PATH,loadCachedHexItemsFeed,verifyHexItemsEnvelope} from '../services/hex-items-feed.mjs';
import {publishHexItemsFeed} from '../services/hex-items-publish.mjs';
import {buildServerDataHealth} from '../services/server-data-health.mjs';
import {buildDataChannelsSummary} from '../src/core/data-channels-status.mjs';
import {HEX_DATA_PENDING,isCurrentHexData} from '../src/core/hex-data-current.mjs';
import {renderHexAdvice} from '../src/hex-view.mjs';

const publishedAt='2026-11-30T16:00:00.000Z';
const clock=()=>publishedAt;

function fixture(patch='16.23'){
 const game={
  patch,version:patch+'.1',
  champions:[{id:'Ahri',key:103,name:'阿狸'},{id:'Lux',key:99,name:'拉克丝'}],
  items:{
   6655:{name:'卢登的配枪',maps:{12:true},inStore:true,gold:{purchasable:true}},
   4646:{name:'风暴狂涌',maps:{12:true},inStore:true,gold:{purchasable:true}},
   4645:{name:'影焰',maps:{12:true},inStore:true,gold:{purchasable:true}},
  },
 };
 const champions={
  Ahri:{
   champion:'Ahri',patch,source:'Mayhem:Meta',
   sourceUrl:`https://mayhemmeta.com/champions/ahri?patch=${patch}`,
   fetchedAt:publishedAt,
   firstItems:[{id:6655,games:7677,winRate:53.51,pickRate:41.89,baselineWinRate:53.37}],
   coreBuilds:[{items:[6655,4646,4645],games:938,winRate:53.62,pickRate:5.12,baselineWinRate:53.71}],
  },
 };
 return {game,champions};
}

async function signingFixture(t){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'hex-items-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const publicRoot=path.join(root,'public'),localRoot=path.join(root,'local');
 await fs.mkdir(localRoot,{recursive:true});
 const {privateKey,publicKey}=generateKeyPairSync('ed25519');
 const keyFile=path.join(root,'private.pem'),keyId='test';
 await fs.writeFile(keyFile,privateKey.export({type:'pkcs8',format:'pem'}),{mode:0o600});
 const keys={[keyId]:publicKey.export({type:'spki',format:'pem'})};
 return {publicRoot,localRoot,keyFile,keyId,keys};
}

test('signed hex-items feed round-trips, caches offline, rejects tampering/downgrades, and reports in server health',async t=>{
 const {publicRoot,localRoot,keyFile,keyId,keys}=await signingFixture(t);
 const {game,champions}=fixture('16.23');
 const manifest=await publishHexItemsFeed({champions,data:game,publicRoot,keyFile,keyId,keys,clock});
 assert.equal(manifest.patch,'16.23');
 assert.equal(manifest.heroesWithStats,1);
 assert.equal(manifest.totalHeroes,2);

 const manifestPath=path.join(publicRoot,HEX_ITEMS_FEED_PATH.slice(1));
 const assetPath=path.join(path.dirname(manifestPath),'assets',manifest.file.file);
 const envelope=JSON.parse(await fs.readFile(manifestPath,'utf8'));
 const assetBytes=await fs.readFile(assetPath);
 assert.equal(verifyHexItemsEnvelope(envelope,{keys}).release,manifest.release);

 // Tampering fails closed
 const tampered={...envelope,signature:Buffer.alloc(64).toString('base64')};
 assert.throws(()=>verifyHexItemsEnvelope(tampered,{keys}),/signature/);

 // Patch downgrade refused
 await assert.rejects(publishHexItemsFeed({...fixture('16.22'),data:fixture('16.22').game,publicRoot,keyFile,keyId,keys,clock}),/downgrade/);

 // Client fetch + sync + offline cache restore
 const fetcher=async url=>{
  const pathname=new URL(url).pathname;
  if(pathname===HEX_ITEMS_FEED_PATH)return Response.json(envelope);
  if(pathname==='/hex-items/v1/assets/'+manifest.file.file)return new Response(assetBytes,{status:200});
  return new Response(null,{status:404});
 };
 const fetched=await fetchHexItemsFeed(game,{fetcher,clock,keys});
 assert.equal(fetched.payload.champions.Ahri.firstItems[0].id,6655);

 const data={...game};
 let updated=0;
 const sync=createHexItemsFeedSync({root:localRoot,getData:()=>data,fetcher,clock,keys,onUpdate:()=>{updated++;}});
 await sync.check({force:true});
 assert.equal(updated,1);
 assert.equal(data.hexItemStats.champions.Ahri.coreBuilds[0].items.join('-'),'6655-4646-4645');

 assert.equal(isCurrentHexData(data),false);
 const advice=renderHexAdvice({data,hero:'Ahri',round:{context:'test-round',revision:2}});
 assert.match(advice,/<section class="hex-player-advice"[^>]*data-hex-context="test-round" data-hex-revision="2"/u);
 assert.ok(advice.includes(HEX_DATA_PENDING));
 assert.match(advice,/热门出装胜率 · Mayhem:Meta 16\.23/u);
 assert.match(advice,/热门首件[\s\S]*卢登的配枪[\s\S]*53\.5%[\s\S]*7677 局/u);
 assert.match(advice,/核心出装组合[\s\S]*item\/6655\.png[\s\S]*item\/4646\.png[\s\S]*item\/4645\.png[\s\S]*53\.6%[\s\S]*938 局/u);

 const restored=await loadCachedHexItemsFeed(localRoot,game,{keys});
 assert.equal(restored.champions.Ahri.firstItems[0].games,7677);

 // Server health reports hexItems coverage
 const health=await buildServerDataHealth({status:{state:'ok',patch:'16.23'},publicRoot,keys,clock});
 assert.deepEqual(health.channels.hexItems.coverage,{heroesWithStats:1,totalHeroes:2});

 // Data channels status summary reflects live channels cleanly
 const rows=buildDataChannelsSummary({
  ...data,
  dataFeed:{protocol:3,coverage:{rankings:{collected:6,expected:6},builds:{collected:273,expected:273},hex:{collected:173,expected:173}}},
  hexRankings:{patch:'16.23',coverage:{heroesWithStats:173,totalHeroes:173}},
  hexRankingsSource:'signed',
  pairStatistics:{patch:'16.23',entries:[{a:'Ahri',b:'Lux'}]},
  buildSources:{
   'Ahri:mid:global:emerald_plus:16.23':{patch:'16.23',region:'global',tier:'emerald_plus'},
   'Ahri:mid:kr:emerald_plus:16.23':{patch:'16.23',region:'kr',tier:'emerald_plus'},
  },
  abilityReference:{version:'16.23.1',champions:[{id:'Ahri'},{id:'Lux'}]},
 });
 assert.equal(rows.length,7);
 assert.equal(rows.find(r=>r.id==='community-radar')?.state,'pending');
 assert.ok(rows.filter(r=>r.id!=='community-radar').every(r=>r.state==='ok'));
 assert.match(rows.find(r=>r.id==='hex-items').detail,/1 位英雄/);
 assert.match(rows.find(r=>r.id==='builds-scopes').detail,/韩国翡翠及以上/);
});

test('Hex advice keeps the pending notice when current item stats are unavailable',()=>{
 const {game,champions}=fixture();
 const pending=`<p class="bottom-note">${HEX_DATA_PENDING}</p>`;
 const hexItemStats={patch:game.patch,champions};
 assert.equal(renderHexAdvice({data:game,hero:'Ahri'}),pending);
 assert.equal(renderHexAdvice({data:{...game,hexItemStats:{...hexItemStats,patch:'16.22'}},hero:'Ahri'}),pending);
 assert.equal(renderHexAdvice({data:{...game,hexItemStats},hero:'Lux'}),pending);
 assert.equal(renderHexAdvice({data:{...game,hexItemStats}}),pending);

 const items={...game.items,4645:{...game.items[4645],inStore:false}};
 const advice=renderHexAdvice({data:{...game,items,hexItemStats},hero:'Ahri'});
 assert.match(advice,/热门首件[\s\S]*7677 局/u);
 assert.doesNotMatch(advice,/核心出装组合|938 局/u);
});
