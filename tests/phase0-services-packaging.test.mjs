import assert from 'node:assert/strict';
import {createHash,generateKeyPairSync,randomBytes,sign} from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {spawnSync} from 'node:child_process';
import {EventEmitter} from 'node:events';
import https from 'node:https';
import {createRequire} from 'node:module';
import net from 'node:net';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {runInNewContext} from 'node:vm';
import {createCatalogStore} from '../services/catalog-store.mjs';
import {startHelper, requestHelper} from '../services/client-helper.mjs';
import {defaultState, readState, saveState} from '../services/storage.mjs';
import {lcuRequest} from '../services/lcu.mjs';
import {liveRequest} from '../services/live-client.mjs';
import {parseHexAugmentStats} from '../services/hex-pool-sources.mjs';
import {enrichItemDescriptions} from '../services/item-descriptions.mjs';
import {createAcceptedGameReader} from '../services/active-game.mjs';
import {generationBaseIdentity} from '../services/data-generation.mjs';
import {createPostGameLifecycle} from '../services/post-game-lifecycle.mjs';
import {createFeedbackClient} from '../services/feedback.mjs';
import {assertBundledScript, excludedServicePattern, isExcludedServiceFile} from '../scripts/inspect-package.mjs';
import {pruneRelayDownloads} from '../scripts/prune-relay-downloads.mjs';
import {deltaFileName, deltaManifestName, setupFileName} from '../src/core/app-update.mjs';
import {atomicJSON} from '../services/data.mjs';
import {createHexRankingsCache} from '../services/hex-rankings-feed.mjs';
import {publishHexRankingsFeed} from '../services/hex-rankings-publish.mjs';
import {createHexItemsFeedSync} from '../services/hex-items-feed.mjs';
import {publishHexItemsFeed} from '../services/hex-items-publish.mjs';
import {createCommunityRadarFeedSync} from '../services/community-radar-feed.mjs';
import {publishCommunityRadarFeed} from '../services/community-radar-publish.mjs';
import {createPairsFeedSync} from '../services/pairs-feed.mjs';
import {publishPairsFeed} from '../services/pairs-feed-publish.mjs';
import {createExtraBuildsFeedSync} from '../services/extra-builds-feed.mjs';
import {publishExtraBuildsFeed} from '../services/extra-builds-publish.mjs';
import {createAbilitiesFeedSync} from '../services/abilities-feed.mjs';
import {publishAbilitiesFeed} from '../services/abilities-feed-publish.mjs';
import {fetchNationalFeed,verifyNationalEnvelope} from '../services/national-feed.mjs';
import {publishCommunityData} from '../services/community-data-publish.mjs';
import {verifyCommunityEnvelope} from '../services/community-data.mjs';
import {buildCommunityRadar} from '../src/core/community-radar.mjs';
import {buildSourceKey,DEFAULT_BUILD_SOURCE} from '../src/core/build-source.mjs';
import {NATIONAL_TIERS,parseNationalRankings} from '../src/core/national-reference.mjs';
import {pairApiUrl,pairSourceUrl} from '../src/core/pair-statistics.mjs';

const feedPublishedAt='2026-11-30T16:00:00.000Z';
const feedNow=Date.parse(feedPublishedAt);
const feedClock=()=>feedPublishedAt;

async function feedSigningFixture(t){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'phase0-signed-feeds-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const {privateKey,publicKey}=generateKeyPairSync('ed25519');
 const keyId='test',keyFile=path.join(root,'key.pem'),publicRoot=path.join(root,'public');
 const keys={[keyId]:publicKey.export({type:'spki',format:'pem'})};
 await fs.writeFile(keyFile,privateKey.export({type:'pkcs8',format:'pem'}),{mode:0o600});
 const fetcher=async url=>{
  try{return new Response(await fs.readFile(path.join(publicRoot,new URL(url).pathname.slice(1))));}
  catch(error){if(error.code!=='ENOENT')throw error;return new Response(null,{status:404});}
 };
 return {root,publicRoot,keyFile,keyId,keys,privateKey,fetcher};
}

function optionalFeedFixtures(){
 const patch='16.23',version=patch+'.1';
 const champion={id:'Ahri',key:103};
 const coreItems=[6655,4645,3089];
 const runeTree=(id,perks)=>({id,slots:perks.map(id=>({runes:[{id}]}))});
 const data={
  patch,version,champions:[champion],augments:[{id:1045,name:'强化',rarity:'Gold'}],
  items:Object.fromEntries(coreItems.map(id=>[id,{maps:{11:true,12:true}}])),
  runes:[runeTree(8200,[8229,8226,8210,8237]),runeTree(8300,[8351,8345,8347])],
 };
 const sourceUrl='https://mayhemmeta.com/champions/ahri?patch='+patch;
 const statistics={champion:'Ahri',patch,source:'Mayhem:Meta',sourceUrl,fetchedAt:feedPublishedAt};
 const rates={games:1000,winRate:54,pickRate:10,baselineWinRate:52};
 const hexBuilds={Ahri:{augmentStats:{...statistics,schema:1,
  rows:[{...rates,id:1045,rarity:'Gold',withheld:false}],combos:[],
 }}};
 const hexItems={Ahri:{...statistics,firstItems:[{...rates,id:6655}],coreBuilds:[]}};
 const radar=buildCommunityRadar({data,publishedAt:feedPublishedAt,now:feedNow,candidates:[{
  mode:'hex',source:'bilibili',hero:'Ahri',title:'Hex build',url:'https://www.bilibili.com/video/BV12vWG6gEY9',
  publishedAt:feedPublishedAt,patchMention:{normalized:patch},augmentIds:[1045],
 }]});
 const role='mid',coverage={expected:1,collected:1,missingCount:0},pairScope=DEFAULT_BUILD_SOURCE;
 const snapshot={schema:1,source:'OP.GG',...pairScope,patch,entries:[{
  champion:'Ahri',role,pairs:[],fetchedAt:feedPublishedAt,rawSha256:'a'.repeat(64),
  url:pairApiUrl(champion.key,role,pairScope,patch),
  sourceUrl:pairSourceUrl(champion.id,role,pairScope,patch),
 }]};
 const buildScope={region:'kr',tier:'emerald_plus'};
 const build={schema:1,champion:'Ahri',role,patch,...buildScope,source:'OP.GG',
  sourceUrl:'https://op.gg/lol/champions/ahri/build/mid?region=kr&type=ranked&tier=emerald_plus&patch='+patch,
  fetchedAt:feedPublishedAt,summoners:null,priority:null,core:[{items:coreItems,samples:100}],
  boots:[],start:[],later:[],runePage:{primaryStyleId:8200,subStyleId:8300,
   selectedPerkIds:[8229,8226,8210,8237,8345,8347,5008,5008,5001]},
 };
 const entries={[buildSourceKey(build.champion,role,buildScope,patch)]:build};
 const abilitySource={url:'https://game.gtimg.cn/images/lol/act/img/js/hero/103.js',sha256:'a'.repeat(64)};
 const reference={schema:1,version,patch,fetchedAt:feedPublishedAt,sources:[abilitySource],champions:[{
  id:'Ahri',source:abilitySource,resource:'Mana',abilities:['P','Q','W','E','R'].map(key=>({
   key,name:key,description:'Ability description',icon:'https://game.gtimg.cn/'+key+'.png',
   maxRank:key==='P'?null:3,metrics:[],notes:[],variants:[],
  })),
 }]};
 const feeds=[
  {field:'hexRankings',file:'hex-rankings-feed.json',create:createHexRankingsCache,
   publish:options=>publishHexRankingsFeed({...options,hexBuilds})},
  {field:'hexItemStats',file:'hex-items-feed.json',create:createHexItemsFeedSync,checkCooldown:true,
   publish:options=>publishHexItemsFeed({...options,champions:hexItems})},
  {field:'communityRadar',file:'community-radar-feed.json',create:createCommunityRadarFeedSync,
   publish:options=>publishCommunityRadarFeed({...options,radar})},
  {field:'pairStatistics',file:'pair-statistics-cache.json',create:createPairsFeedSync,checkCooldown:true,
   publish:options=>publishPairsFeed({...options,snapshot,coverage})},
  {field:'buildSources',file:'builds.json',create:createExtraBuildsFeedSync,checkCooldown:true,
   publish:options=>publishExtraBuildsFeed({...options,entries,scopes:[{...buildScope,...coverage,checkedAt:feedPublishedAt}]})},
  {field:'abilityReference',file:'abilities-feed.json',create:createAbilitiesFeedSync,checkCooldown:true,
   publish:options=>publishAbilitiesFeed({...options,reference})},
 ];
 return {data,feeds};
}

test('optional signed feeds defer activation at download and at disk promotion',async t=>{
 const signing=await feedSigningFixture(t);
 const {data,feeds}=optionalFeedFixtures();
 for(const feed of feeds){
  await feed.publish({...signing,data,clock:feedClock});
  await t.test(feed.field,async()=>{
   const game=structuredClone(data),root=await fs.mkdtemp(path.join(signing.root,'client-'));
   let idle=false,closeGateDuringWrite=true,requests=0,writes=0,updates=0;
   const sync=feed.create({root,getData:()=>game,keys:signing.keys,clock:feedClock,canActivate:()=>idle,
    fetcher:url=>{requests++;return signing.fetcher(url);},onUpdate:()=>updates++,
    write:async(file,value)=>{
     writes++;
     await atomicJSON(file,value);
     if(closeGateDuringWrite)idle=false;
    },
   });
   assert.equal(await sync.check(),null);
   assert.ok(requests>0);
   const requestsForCandidate=requests;
   assert.equal(await sync.flushPending(),null);
   assert.equal(writes,0);
   assert.equal(game[feed.field],undefined);
   assert.deepEqual(await fs.readdir(root),[]);

   idle=true;
   assert.equal(await sync.flushPending(),null);
   assert.equal(writes,1);
   assert.equal(updates,0);
   assert.equal(game[feed.field],undefined);
   assert.deepEqual(await fs.readdir(root),[]);

   idle=true;
   closeGateDuringWrite=false;
   const [activated,joined]=await Promise.all([sync.check(),sync.flushPending()]);
   assert.ok(activated);
   assert.equal(game[feed.field],activated);
   assert.equal(joined,activated);
   assert.equal(await sync.flushPending(),null);
   assert.equal(requests,requestsForCandidate);
   assert.equal(writes,2);
   assert.equal(updates,1);
   assert.deepEqual(await fs.readdir(root),[feed.file]);
   assert.ok(JSON.parse(await fs.readFile(path.join(root,feed.file),'utf8')));
  });
 }
});

test('deferred signed candidates still require a valid publication time through final promotion',async t=>{
 const signing=await feedSigningFixture(t),{data,feeds}=optionalFeedFixtures();
 for(const feed of feeds){
  await feed.publish({...signing,data,clock:feedClock});
  await t.test(feed.field,async()=>{
   const futureOnly=feed.field==='abilityReference';
   const boundary=feedNow+(futureOnly?-5*60_000:(feed.field==='hexRankings'?26:36)*3600_000);
   const expired=boundary+(futureOnly?-1:1);
   for(const duringWrite of [false,true]){
    const root=await fs.mkdtemp(path.join(signing.root,'freshness-')),game=structuredClone(data);
    let now=boundary,idle=false,requests=0,writes=0,updates=0;
    const sync=feed.create({root,getData:()=>game,clock:()=>new Date(now).toISOString(),keys:signing.keys,
     fetcher:url=>{requests++;return signing.fetcher(url);},canActivate:()=>idle,onUpdate:()=>updates++,
     write:async(file,value)=>{writes++;await atomicJSON(file,value);now=expired;},
    });
    assert.equal(await sync.check(),null);
    const downloads=requests;
    idle=true;
    if(!duringWrite)now=expired;
    assert.equal(await sync.flushPending(),null);
    assert.equal(writes,duringWrite?1:0);
    assert.equal(updates,0);
    assert.equal(game[feed.field],undefined);
    assert.deepEqual(await fs.readdir(root),[]);
    assert.equal(await sync.flushPending(),null);
    assert.equal(requests,downloads);
    now=feedNow;
    await sync.check();
    assert.ok(requests>downloads,'expiry must allow an immediate fetch for a fresh candidate');
   }
  });
 }
});

test('optional signed feeds retry failed commits after 15 minutes and start the success cooldown at commit',async t=>{
 const signing=await feedSigningFixture(t);
 const {data,feeds}=optionalFeedFixtures();
 for(const feed of feeds.filter(feed=>feed.checkCooldown)){
  await feed.publish({...signing,data,clock:feedClock});
  await t.test(feed.field,async()=>{
   const game=structuredClone(data),root=await fs.mkdtemp(path.join(signing.root,'client-'));
   const retry=15*60_000,success=12*3600_000,commitDelay=60_000;
   let now=feedNow,fail=true,requests=0,updates=0;
   const sync=feed.create({root,getData:()=>game,keys:signing.keys,clock:()=>new Date(now).toISOString(),
    fetcher:url=>{requests++;return signing.fetcher(url);},onUpdate:()=>updates++,
    write:async(file,value)=>{
     if(fail)throw Error('simulated disk failure');
     await atomicJSON(file,value);
     now+=commitDelay;
    },
   });
   await assert.rejects(sync.check(),/simulated disk failure/);
   const failedRequests=requests;
   assert.equal(game[feed.field],undefined);
   assert.equal(updates,0);
   assert.deepEqual(await fs.readdir(root),[]);
   now=feedNow+retry-1;
   assert.equal(await sync.check(),null);
   assert.equal(requests,failedRequests);

   now++;
   fail=false;
   assert.ok(await sync.check());
   assert.equal(updates,1);
   assert.ok(requests>failedRequests);
   const successfulRequests=requests;
   const committedAt=now;
   // The abilities sync otherwise returns before consulting its cooldown.
   if(feed.field==='abilityReference')delete game.abilityReference;
   now=committedAt+success-1;
   assert.equal(await sync.check(),null);
   assert.equal(requests,successfulRequests);
   now++;
   assert.ok(await sync.check());
   assert.equal(updates,2);
  });
 }
});

test('national feed accepts five minutes of negative clock skew and requires Ed25519',async t=>{
 const {keyId,keys,privateKey}=await feedSigningFixture(t);
 const data=JSON.parse(await fs.readFile(new URL('./fixtures/snapshot-16.20/game.json',import.meta.url)));
 const {rankings}=JSON.parse(await fs.readFile(new URL('./fixtures/national-reference-16.20.json',import.meta.url)));
 const publishedAt='2026-10-20T10:30:00.000Z';
 const entries=Object.fromEntries(NATIONAL_TIERS.map(tier=>{
  const reference=parseNationalRankings(rankings,{data,tier:tier.id,fetchedAt:publishedAt});
  return [reference.key,reference];
 }));
 const payload={schema:1,kind:'national-rankings',provider:'tencent101',patch:data.patch,publishedAt,sequence:1,entries};
 const bytes=Buffer.from(JSON.stringify(payload));
 const envelope={keyId,payload:bytes.toString('base64'),signature:sign(null,bytes,privateKey).toString('base64')};
 const fetcher=async()=>Response.json(envelope);
 const clock=()=>new Date(Date.parse(publishedAt)-5*60_000).toISOString();
 assert.deepEqual(await fetchNationalFeed(data,{fetcher,keys,clock}),{payload,envelope});
 const skewedClock=()=>new Date(Date.parse(clock())-1).toISOString();
 await assert.rejects(fetchNationalFeed(data,{fetcher,keys,clock:skewedClock}),/更新周期/);
 const {publicKey}=generateKeyPairSync('x25519');
 const wrongKeys={[keyId]:publicKey.export({type:'spki',format:'pem'})};
 assert.throws(()=>verifyNationalEnvelope(envelope,data,{keys:wrongKeys}),{message:'国服资料签名校验失败'});
});

test('community publication retains the active asset on failure and prunes superseded regular assets after promotion',async t=>{
 const signing=await feedSigningFixture(t);
 const readFixture=async name=>JSON.parse(await fs.readFile(new URL('./fixtures/'+name,import.meta.url)));
 const game=await readFixture('snapshot-16.21/game.json');
 const catalog=await readFixture('community-2026.10.26/catalog-data.json');
 const hexRoutes=await readFixture('community-2026.10.26/hex-community-routes.json');
 const options={...signing,game,catalog,hexRoutes,clock:()=>feedNow};
 const first=await publishCommunityData(options);
 const folder=path.join(signing.publicRoot,'community','v1'),assets=path.join(folder,'assets');
 const activeFile=path.join(folder,'latest.json'),firstEnvelope=await fs.readFile(activeFile);
 const foreignFile=path.join(assets,'foreign.json.gz');
 await fs.writeFile(foreignFile,'unrelated data');
 const orphanFile=path.join(assets,'1'.repeat(64)+'.json.gz');
 await fs.writeFile(orphanFile,'old data');
 const link=path.join(assets,'2'.repeat(64)+'.json.gz');
 let linked=false;
 try{await fs.symlink(foreignFile,link,'file');linked=true;}
 catch(error){if(process.platform!=='win32'||!['EPERM','EACCES'].includes(error.code))throw error;}

 const revised={...options,catalog:{...catalog,notes:catalog.notes+' 更新说明。'}};
 await assert.rejects(publishCommunityData({...revised,write:async()=>{throw Error('simulated promotion failure');}}),/promotion failure/);
 assert.deepEqual(await fs.readFile(activeFile),firstEnvelope);
 await fs.access(path.join(assets,first.file));
 await fs.access(orphanFile);

 const second=await publishCommunityData(revised);
 assert.notEqual(second.file,first.file);
 assert.deepEqual(verifyCommunityEnvelope(JSON.parse(await fs.readFile(activeFile)),{keys:signing.keys}),second);
 const files=(await fs.readdir(assets,{withFileTypes:true})).filter(entry=>entry.isFile()).map(entry=>entry.name).sort();
 assert.deepEqual(files,[second.file,path.basename(foreignFile)].sort());
 assert.equal(await fs.readFile(foreignFile,'utf8'),'unrelated data');
 if(linked)assert.ok((await fs.lstat(link)).isSymbolicLink());

 await t.test('cleanup continues after an unlink failure and reports the live publication',async t=>{
  await fs.writeFile(orphanFile,'old data');
  const priorAssets=[path.join(assets,second.file),orphanFile];
  const unlink=fs.unlink.bind(fs),attempts=[];
  t.mock.method(fs,'unlink',async file=>{
   if(priorAssets.includes(file)){
    attempts.push(file);
    if(attempts.length===1)throw Object.assign(Error('simulated busy asset'),{code:'EBUSY'});
   }
   return unlink(file);
  });
  const published=await publishCommunityData({...options,catalog:{...catalog,notes:catalog.notes+' 最新说明。'}});
  assert.equal(attempts.length,2);
  assert.deepEqual(published.cleanupErrors,[{operation:'unlink',file:path.basename(attempts[0]),code:'EBUSY'}]);
  const {cleanupErrors,...manifest}=published;
  assert.deepEqual(verifyCommunityEnvelope(JSON.parse(await fs.readFile(activeFile)),{keys:signing.keys}),manifest);
  await fs.access(path.join(assets,manifest.file));
  await fs.access(attempts[0]);
  await assert.rejects(fs.stat(attempts[1]),{code:'ENOENT'});
 });
});

async function localFixture(t){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'rift-phase0-local-'));
 t.after(()=>fs.rm(root,{force:true,recursive:true}));
 return root;
}
const sourceText=name=>fs.readFile(new URL('../'+name,import.meta.url),'utf8');

test('a failed exclusive catalog backup blocks every personal-store mutation',async t=>{
 const root=await localFixture(t),filename=path.join(root,'combinations.json');
 const original='{"personal":"unfinished';
 await fs.writeFile(filename,original);
 const attempts=[];
 t.mock.method(fs,'copyFile',async(from,to,flags)=>{
  attempts.push({from,to,flags});
  throw Object.assign(Error('simulated disk failure'),{code:'ENOSPC'});
 });
 let writes=0;
 const store=await createCatalogStore({root,getData:()=>({}),write:async()=>{writes++;}});
 for(const attempt of [()=>store.setSource(''),()=>store.savePersonal({id:'local-test'}),()=>store.rollback()]){
  await assert.rejects(attempt(),/无法备份.*停止覆盖原文件/);
 }
 assert.equal(attempts.length,1);
 assert.equal(attempts[0].from,filename);
 assert.equal(path.dirname(attempts[0].to),root);
 assert.match(path.basename(attempts[0].to),/^combinations\.json\.recovery-\d+/);
 assert.equal(attempts[0].flags,fs.constants.COPYFILE_EXCL);
 assert.equal(writes,0);
 assert.equal(await fs.readFile(filename,'utf8'),original);
});

test('readonly settings reads neither create a recovery copy nor change write protection',async t=>{
 const root=await localFixture(t),file=path.join(root,'settings.json');
 await fs.writeFile(file,'invalid');
 const copy=t.mock.method(fs,'copyFile',async()=>{throw Error('simulated disk failure');});
 assert.equal((await readState(root,{readonly:true})).recovery.backedUp,false);
 assert.equal(copy.mock.callCount(),0);
 // A readonly failed read must not install a block for the normal writer.
 await saveState(root,defaultState());
 await fs.writeFile(file,'invalid');
 assert.equal((await readState(root)).recovery.backedUp,false);
 assert.equal(copy.mock.callCount(),1);
 await fs.writeFile(file,JSON.stringify(defaultState()));
 await readState(root,{readonly:true});
 await assert.rejects(saveState(root,defaultState()),/停止覆盖原文件/);
 await fs.unlink(file);
 await readState(root,{readonly:true});
 await assert.rejects(saveState(root,defaultState()),/停止覆盖原文件/);
 assert.equal(copy.mock.callCount(),1);
 assert.deepEqual(await fs.readdir(root),[]);
 await readState(root);
 await saveState(root,defaultState());
});

test('helper closes non-object JSON connections, stays available, and reads corrupt settings without backup',
 {skip:process.platform!=='win32',timeout:12000},async t=>{
 const root=await localFixture(t),id=randomBytes(16).toString('hex');
 const config={pipe:'\\\\.\\pipe\\rift-buddy-'+id,secret:randomBytes(32).toString('hex'),parentPid:process.pid,createdAt:Date.now()};
 const file=path.join(root,'client-session-'+id+'.json');
 await fs.writeFile(file,JSON.stringify(config));
 await fs.writeFile(path.join(root,'settings.json'),'broken');
 let reads=0;
 const server=await startHelper(file,{userData:root,bundleRoot:root,quit(){},readGame:async()=>{reads++;return {};}});
 t.after(()=>new Promise(resolve=>server.close(resolve)));
 assert.equal(server.maxConnections,16);
 for(const raw of ['null','false','42','"text"','[]']){
  await new Promise((resolve,reject)=>{
   const socket=net.createConnection(config.pipe,()=>socket.write(raw+'\n'));
   socket.setTimeout(1500,()=>{socket.destroy();reject(Error('malformed frame was not closed'));});
   socket.on('error',error=>{if(error.code!=='ECONNRESET')reject(error);});
   socket.on('data',()=>reject(Error('unauthenticated response')));
   socket.on('close',resolve);
  });
 }
 assert.deepEqual(await requestHelper(config,'ping'),{ready:true});
 // An invalid selection reaches readState and fails validation before any game operation.
 await assert.rejects(requestHelper(config,'prepareSelection',{}));
 assert.equal(reads,1);
 assert.deepEqual(await fs.readdir(root),['settings.json']);
 assert.equal(await fs.readFile(path.join(root,'settings.json'),'utf8'),'broken');
});

for(const [name,method,read,limit] of [
 ['LCU','request',()=>lcuRequest({port:12345,password:'isolated'},'/lol-summoner/v1/current-summoner'),2_000_000],
 ['LiveClient','get',()=>liveRequest('/liveclientdata/activeplayer'),1_000_000],
]){
 test(name+' joins bounded bytes before decoding a split Chinese name',async t=>{
  const value={summonerName:'测试玩家'},body=Buffer.from(JSON.stringify(value)),offset=body.indexOf(Buffer.from('试'));
  let bytes=[body.subarray(0,offset+1),body.subarray(offset+1,offset+2),body.subarray(offset+2)],destroyed;
  t.mock.method(https,method,(options,callback)=>{
   assert.equal(options.hostname,'127.0.0.1');
   const req=new EventEmitter();
   req.end=()=>{};
   req.destroy=error=>{destroyed=error||true;if(error)req.emit('error',error);};
   queueMicrotask(()=>{
    const res=new EventEmitter();
    res.statusCode=200;
    callback(res);
    for(const chunk of bytes)res.emit('data',chunk);
    if(!destroyed)res.emit('end');
   });
   return req;
  });
  assert.deepEqual(await read(),value);
  assert.equal(destroyed,undefined);
  bytes=[Buffer.alloc(limit+1,0x20)];
  await assert.rejects(read(),name==='LCU'?/客户端响应过大/:/局内接口暂不可用/);
  assert.ok(destroyed);
 });
}

test('missing or nonnumeric percentages are discarded while reported zero is retained',()=>{
 const invalid=[null,undefined,false,true,'',' \t',[]];
 const values=[...invalid,0,'0','52.25'];
 const rows=values.map((win_rate,i)=>({id:1000+i,games:10,win_rate,baseline_win_rate:50,pick_rate:2,rarity:'Gold'}));
 const table={title:'All Augments',rows,extraFilter:{rows:[]}};
 const flight='<script>self.__next_f.push([1,'+JSON.stringify('1:'+JSON.stringify(table)+'\n')+'])</script>';
 const html='<title>Ahri ARAM: Mayhem Build 16.23 — Test</title><link rel="canonical" href="https://mayhemmeta.com/champions/ahri">'+flight;
 const result=parseHexAugmentStats(html,{champion:'Ahri',slug:'ahri',patch:'16.23'});
 assert.deepEqual(result.rows.map(r=>r.winRate),[0,0,52.25]);
});

test('item scalar placeholders mark malformed and overflowing multipliers as unresolved',()=>{
 const bin={'Items/123':{itemID:123,mItemDataClient:{mDescription:'description'},mDataValues:[
  {mName:'Value',mValue:20},{mName:'Huge',mValue:Number.MAX_VALUE},
 ]}};
 const render=expression=>enrichItemDescriptions({123:{}},bin,{entries:{description:'@'+expression+'@'}},'16.23')[123].tooltip;
 for(const expression of ['Value*1.2.3','Value*.','Value*'+'9'.repeat(400),'Huge*2']){
  const tip=render(expression);
  assert.equal(tip.status,'partial');
  assert.equal(tip.description,'〔数值未解析〕');
 }
 for(const [expression,result] of [['Value*-.5','-10'],['Value*+2.5','50'],['Value*0','0']]){
  const tip=render(expression);
  assert.equal(tip.status,'complete');
  assert.equal(tip.description,result);
 }
});

test('identity-free game reads reuse disk data until the manual base or accepted record changes',async t=>{
 const root=await localFixture(t);
 const fallbackRoot=fileURLToPath(new URL('../data/',import.meta.url));
 const read=createAcceptedGameReader({root,fallbackRoot}),first=await read(),oldIdentity=generationBaseIdentity(first);
 const readFile=t.mock.method(fs,'readFile');
 assert.equal(await read(null),first);
 assert.equal(await read(oldIdentity),first);
 assert.equal(readFile.mock.callCount(),0,'cache hits need only file metadata');
 await assert.rejects(read('0'.repeat(64)),/基础资料已变化/);
 const manual=structuredClone(first);
 manual.runes[0].name+=' (fixture)';
 await fs.writeFile(path.join(root,'game.json'),JSON.stringify(manual));
 await assert.rejects(read(oldIdentity),/基础资料已变化/);
 const next=await read();
 assert.equal(next.runes[0].name,manual.runes[0].name);
 assert.notEqual(next,first);
 const reads=readFile.mock.callCount();
 await fs.writeFile(path.join(root,'data-generation.json'),'{}');
 const afterRecord=await read();
 assert.ok(readFile.mock.callCount()>reads,'changed accepted-file metadata triggers a fresh read');
 assert.equal(afterRecord.runes[0].name,manual.runes[0].name);
 await fs.unlink(path.join(root,'data-generation.json'));
 const restored=await read();
 assert.equal(await read(),restored);
});

test('an identity-free game read retries one transient manual read failure without a metadata change',async t=>{
 const root=await localFixture(t),file=path.join(root,'game.json');
 const fallbackRoot=fileURLToPath(new URL('../data/',import.meta.url));
 const manual=JSON.parse(await fs.readFile(path.join(fallbackRoot,'game.json')));
 manual.runes[0].name+=' (manual fixture)';
 await fs.writeFile(file,JSON.stringify(manual));
 const readFile=fs.readFile.bind(fs);
 let manualReads=0;
 t.mock.method(fs,'readFile',async(name,...args)=>{
  if(name===file&&++manualReads===1)throw Object.assign(Error('temporary read failure'),{code:'EBUSY'});
  return readFile(name,...args);
 });
 const read=createAcceptedGameReader({root,fallbackRoot});
 assert.notEqual((await read()).runes[0].name,manual.runes[0].name);
 const restored=await read(null);
 assert.equal(restored.runes[0].name,manual.runes[0].name);
 assert.equal(await read(generationBaseIdentity(manual)),restored);
 assert.equal(manualReads,2,'base data and cache completeness use one manual read per refresh');
});

test('the helper selects a newer bundled version or content revision after an upgrade',async t=>{
 const root=await localFixture(t),file=path.join(root,'game.json');
 const fallbackRoot=fileURLToPath(new URL('../data/',import.meta.url));
 const bundled=JSON.parse(await fs.readFile(path.join(fallbackRoot,'game.json')));
 const olderVersion=JSON.parse(await fs.readFile(new URL('./fixtures/snapshot-16.20/game.json',import.meta.url)));
 const olderRevision={...bundled,contentRevision:bundled.contentRevision-1};
 const read=createAcceptedGameReader({root,fallbackRoot}),expected=generationBaseIdentity(bundled);
 const readFile=t.mock.method(fs,'readFile');
 for(const [index,manual] of [olderVersion,olderRevision].entries()){
  await fs.writeFile(file,JSON.stringify(manual));
  const selected=await read(expected);
  assert.equal(generationBaseIdentity(selected),expected);
  assert.equal(readFile.mock.calls.filter(call=>call.arguments[0]===file).length,index+1);
  assert.equal(await read(),selected);
 }
});

test('an identity-free game read retries a transient bundled read failure without a metadata change',async t=>{
 const root=await localFixture(t),manualFile=path.join(root,'game.json');
 const fallbackRoot=fileURLToPath(new URL('../data/',import.meta.url)),bundleFile=path.join(fallbackRoot,'game.json');
 const olderVersion=new URL('./fixtures/snapshot-16.20/game.json',import.meta.url);
 await fs.copyFile(olderVersion,manualFile);
 const readFile=fs.readFile.bind(fs),manual=JSON.parse(await readFile(manualFile)),bundled=JSON.parse(await readFile(bundleFile));
 let manualReads=0,bundleReads=0;
 t.mock.method(fs,'readFile',async(file,...args)=>{
  if(file===manualFile)manualReads++;
  if(file===bundleFile&&++bundleReads===1)throw Object.assign(Error('temporary read failure'),{code:'EBUSY'});
  return readFile(file,...args);
 });
 const read=createAcceptedGameReader({root,fallbackRoot});
 assert.equal((await read()).version,manual.version);
 const restored=await read();
 assert.equal(restored.version,bundled.version);
 assert.equal(await read(generationBaseIdentity(bundled)),restored);
 assert.deepEqual([manualReads,bundleReads],[2,2],'each candidate is read once per refresh');
});

test('a shared manual and fallback path is read only once on a cache miss',async t=>{
 const root=await localFixture(t),file=path.join(root,'game.json');
 await fs.copyFile(new URL('../data/game.json',import.meta.url),file);
 const request=createAcceptedGameReader({root,fallbackRoot:root}),readFile=fs.readFile.bind(fs);
 let reads=0;
 t.mock.method(fs,'readFile',async(name,...args)=>{
  if(name===file&&++reads===1)throw Object.assign(Error('temporary read failure'),{code:'EBUSY'});
  return readFile(name,...args);
 });
 await assert.rejects(request(),/资料文件缺失/);
 assert.equal(reads,1);
 const data=await request();
 assert.equal(await request(),data);
 assert.equal(reads,2);
});

test('idle postgame polls do not emit resets and leaving a real game emits one',async()=>{
 let current=null,hides=0;
 const shown=[];
 const lifecycle=createPostGameLifecycle({current:()=>current,hide:()=>{hides++;},show:r=>shown.push(r),read:async()=>({gameId:'77'})});
 await lifecycle.observe();await lifecycle.observe();
 assert.equal(hides,0);
 current={connected:true,phase:'EndOfGame',transport:{},gameId:77,account:'fixture'};
 await lifecycle.observe();
 assert.deepEqual(shown,[{gameId:'77'}]);
 const previous=hides;
 current=null;
 await lifecycle.observe();await lifecycle.observe();
 assert.equal(hides,previous+1);
});

test('feedback cooldown starts at HTTP 201, 429 or 503 and allows retry after other responses',async()=>{
 let clock=100000,respond,calls=0;
 const request=(_url,_options,callback)=>{
  const req=new EventEmitter();
  req.end=()=>{calls++;respond=(statusCode,body,afterHeaders)=>{
   const res=new EventEmitter();
   res.statusCode=statusCode;
   callback(res);afterHeaders?.();res.emit('data',Buffer.from(JSON.stringify(body)));res.emit('end');
  };};
  return req;
 };
 const client=createFeedbackClient({version:'1.2.3',request,now:()=>clock});
 const input={text:'fixture',consent:true,images:[]};
 for(const status of [400,413,502]){
  const sending=client.send(input);
  assert.equal(client.status().retryAfterMs,0);
  await assert.rejects(client.send(input),/等待/);
  respond(status,{});await assert.rejects(sending,/未完成/);
  assert.equal(client.status().retryAfterMs,0);
 }
 for(const [status,reason] of [[429,/太频繁/],[503,/暂满/]]){
  const sending=client.send(input),sent=calls;clock+=12000;
  respond(status,{},()=>assert.equal(client.status().retryAfterMs,30000));await assert.rejects(sending,reason);
  assert.equal(client.status().retryAfterMs,30000);
  client.clear();clock+=29999;
  await assert.rejects(client.send(input),/稍后/);assert.equal(calls,sent);
  clock++;
 }
 const accepted=client.send(input);clock+=15000;
 const id='d99c020c-949a-49c1-a66e-b8cf1331a251';
 respond(201,{id},()=>assert.equal(client.status().retryAfterMs,30000));assert.deepEqual(await accepted,{id});
 assert.equal(client.status().retryAfterMs,30000);
 clock-=60000;assert.equal(client.status().retryAfterMs,30000);
 clock+=90000;
 const damagedReceipt=client.send(input);
 respond(201,{});await assert.rejects(damagedReceipt,/响应无效/);
 assert.equal(client.status().retryAfterMs,30000,'a saved submission cannot be immediately duplicated');
});

test('package filters and inspection agree on server and creator modules for both runtimes',async()=>{
 const excluded=[
  'abilities-feed-publish.mjs','hex-items-publish.mjs','community-data-publish.mjs',
  'server-abilities-collector.mjs','server-pairs-collector.mjs','server-data-health.mjs',
  'video-transcript.mjs','subtitle-llm-extractor.mjs','community-collectors.mjs','live-snapshot-sync.mjs',
 ];
 for(const file of excluded){
  assert.ok(excludedServicePattern.test('/services/'+file),file);
  assert.ok(isExcludedServiceFile(path.join('services',file)),file);
 }
 for(const file of ['abilities-feed.mjs','client-helper.mjs','community-radar-feed.mjs','live-client.mjs']){
  assert.equal(isExcludedServiceFile('services/'+file),false);
 }
 const packaging=await sourceText('scripts/package.mjs');
 assert.match(packaging,/ignore:\[[^\]]*excludedServicePattern/);
 assert.match(packaging,/filter:source=>!isExcludedServiceFile\(path.relative\(root,source\)\)/);
 assert.match(packaging,/const record=\{version:manifest\.version,/);

 const offline=await sourceText('services/video-transcript.mjs');
 assert.doesNotMatch(offline,/[a-z]:[\\/]+users[\\/]+/i);
 assert.throws(()=>assertBundledScript('fixture.mjs',"const tool='C:\\\\Users\\\\Example\\\\tool.exe'"),/path/i);
 for(const reference of ["import '../scripts/test.mjs'","require('../../scripts/test.cjs')","new URL('../scripts/tool.py', import.meta.url)"]){
  assert.throws(()=>assertBundledScript('fixture.mjs',reference),/scripts/i);
 }
 assert.doesNotThrow(()=>assertBundledScript('fixture.mjs',"import './client-helper.mjs'"));

 const project=fileURLToPath(new URL('../',import.meta.url));
 for(const folder of ['services','electron','src']){
  const root=path.join(project,folder);
  for(const entry of await fs.readdir(root,{withFileTypes:true,recursive:true})){
   if(!entry.isFile()||!/\.(?:mjs|cjs)$/.test(entry.name))continue;
   const file=path.join(entry.parentPath,entry.name),name=folder+'/'+path.relative(root,file);
   if(isExcludedServiceFile(name))continue;
   const source=await fs.readFile(file,'utf8');
   assertBundledScript(name,source);
   // Also catch runtime dependencies on excluded services via relative imports or require().
   for(const match of source.matchAll(/(?:\bfrom\s*|\bimport\s*(?:\(\s*)?|\brequire\(\s*)['"](\.\.?\/[^'"]+)['"]/g)){
    const target=path.resolve(path.dirname(file),match[1]);
    assert.equal(isExcludedServiceFile(path.relative(project,target)),false,name+' imports '+match[1]);
   }
  }
 }
});

test('package inspection rejects excluded files and leaking scripts in a real ASAR and elevated copy',async t=>{
 const root=await localFixture(t),appRoot=path.join(root,'archive-source');
 const release=path.join(root,'release'),build=path.join(release,'fixture'),resources=path.join(build,'resources');
 const helper=path.join(resources,'connection'),archive=path.join(resources,'app.asar');
 const packagerRequire=createRequire(createRequire(import.meta.url).resolve('@electron/packager'));
 const asar=await import(pathToFileURL(packagerRequire.resolve('@electron/asar')));
 const run=()=>spawnSync(process.execPath,[fileURLToPath(new URL('../scripts/inspect-package.mjs',import.meta.url))],{
  cwd:root,encoding:'utf8',windowsHide:true,
 });
 for(const dir of ['electron','src/core','services','assets','data'])await fs.mkdir(path.join(root,dir),{recursive:true});
 for(const dir of ['services','data'])await fs.mkdir(path.join(appRoot,dir),{recursive:true});
 await fs.mkdir(path.join(helper,'services'),{recursive:true});
 await fs.writeFile(path.join(release,'latest.json'),JSON.stringify({directory:build}));
 await fs.writeFile(path.join(root,'package.json'),'{}');
 await fs.writeFile(path.join(appRoot,'package.json'),'{}');
 for(const [name,value] of [['game',{champions:[]}],['builds',{entries:{}}],['hex-builds',{entries:{}}]]){
  await fs.writeFile(path.join(appRoot,'data',name+'.json'),JSON.stringify(value));
 }
 const excluded=path.join(appRoot,'services','server-fixture-collector.mjs');
 await fs.writeFile(excluded,'export {};');
 await asar.createPackage(appRoot,archive);
 let result=run();
 assert.equal(result.status,1);assert.match(result.stderr,/Unexpected package contents: services\/server-fixture-collector\.mjs/);

 await fs.unlink(excluded);
 const service=path.join(appRoot,'services','example.mjs');
 await fs.writeFile(service,"export * from '../scripts/unshipped.mjs';");
 await asar.createPackage(appRoot,archive);
 result=run();assert.equal(result.status,1);assert.match(result.stderr,/excluded scripts directory in packaged script: services\/example\.mjs/);

 await fs.writeFile(service,'export {};');
 await asar.createPackage(appRoot,archive);
 const extraFile=path.join(helper,'services','community-collectors.mjs');
 await fs.writeFile(extraFile,'export {};');
 result=run();assert.equal(result.status,1,result.stderr);
 assert.deepEqual(JSON.parse(result.stdout).privateOrDevelopmentFiles.map(name=>name.replaceAll('\\','/')),['services/community-collectors.mjs']);
 await fs.writeFile(extraFile,"const personal='C:\\\\Users\\\\Example\\\\tool';");
 result=run();assert.equal(result.status,1);assert.match(result.stderr,/Personal Windows path in packaged script/);
});

test('installer requires an exact recorded build version before reading or writing a payload',async t=>{
 const root=await localFixture(t),directory=path.join(root,'release','build');
 await fs.mkdir(path.join(root,'release'));
 await fs.writeFile(path.join(root,'package.json'),JSON.stringify({version:'1.2.3'}));
 const script=fileURLToPath(new URL('../scripts/installer.mjs',import.meta.url));
 for(const version of ['1.2.2',null,123,'1.2.3',undefined]){
  await fs.writeFile(path.join(root,'release','latest.json'),JSON.stringify({directory,version}));
  const run=spawnSync(process.execPath,[script],{cwd:root,encoding:'utf8',windowsHide:true});
  assert.equal(run.status,1,run.stderr);
  if(version==='1.2.3')assert.match(run.stderr,/ENOENT.*app\.asar/);
  else assert.match(run.stderr,/打包版本与当前应用版本不一致或缺少版本记录/);
 }
 assert.deepEqual(await fs.readdir(path.join(root,'release')),['latest.json']);
});

async function relayFixture(t,{outside=false}={}){
 const fixture=await localFixture(t),root=path.join(fixture,'downloads'),version='1.2.3';
 const active=path.join(root,'v'+version),retired=path.join(root,'v1.2.1');
 await fs.mkdir(retired,{recursive:true});
 await fs.writeFile(path.join(retired,'retired'),'keep until commit');
 if(outside){
  const target=path.join(fixture,'outside');
  await fs.mkdir(target);
  await fs.symlink(target,active,process.platform==='win32'?'junction':'dir');
 }else await fs.mkdir(active);
 const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
 const file=setupFileName(version),installer='fixture installer';
 await fs.writeFile(path.join(active,file),installer);
 const packages=[];
 for(const from of ['1.2.1','1.2.2']){
  const name=deltaFileName(from,version),bytes=Buffer.from('patch from '+from);
  await fs.writeFile(path.join(active,name),bytes);
  packages.push({from,file:name,sha256:hash(bytes),baseManifestSha256:'a'.repeat(64),bytes:bytes.length});
 }
 const latest=path.join(root,'latest.json'),delta=path.join(active,deltaManifestName(version));
 await fs.writeFile(latest,JSON.stringify({schema:1,version,file,bytes:Buffer.byteLength(installer),sha256:hash(installer),
  incremental:packages.at(-1),incrementalPackages:packages}));
 await fs.writeFile(delta,JSON.stringify({schema:1,version,packages}));
 return {root,active,retired,latest,delta,packages,setup:path.join(active,file)};
}

test('prune respects a cross-process download lock and releases its own lock',async t=>{
 const f=await relayFixture(t),lock=path.join(f.root,'.relay-downloads.lock'),before=await fs.readFile(f.latest);
 await fs.writeFile(lock,'held by publisher',{flag:'wx'});
 const script=fileURLToPath(new URL('../scripts/prune-relay-downloads.mjs',import.meta.url));
 const run=spawnSync(process.execPath,[script,'--root='+f.root],{cwd:f.root,encoding:'utf8',windowsHide:true});
 assert.equal(run.status,1,run.stderr);
 assert.match(run.stderr,/下载站清理锁已被占用/);
 assert.equal(await fs.readFile(lock,'utf8'),'held by publisher');
 assert.deepEqual(await fs.readFile(f.latest),before);
 await fs.access(f.retired);
 await fs.unlink(lock);
 await pruneRelayDownloads(f.root);
 await assert.rejects(fs.stat(lock),{code:'ENOENT'});
});

test('prune removes strictly older releases and preserves staged newer releases',async t=>{
 const f=await relayFixture(t),newer=path.join(f.root,'v1.2.10');
 await fs.mkdir(newer);
 await fs.writeFile(path.join(newer,'staged'),'newer release');
 assert.deepEqual((await pruneRelayDownloads(f.root,{dryRun:true})).removedDirs,['v1.2.1']);
 await fs.access(f.retired);
 assert.deepEqual((await pruneRelayDownloads(f.root)).removedDirs,['v1.2.1']);
 assert.equal(await fs.readFile(path.join(newer,'staged'),'utf8'),'newer release');
 await fs.access(f.active);
 await assert.rejects(fs.stat(f.retired),{code:'ENOENT'});
});

for(const stage of ['while staging manifests','after committing manifests']){
 test(`prune stops on release activation ${stage}`,async t=>{
  const f=await relayFixture(t),nextVersion='1.2.10',nextDir=path.join(f.root,'v'+nextVersion);
  const content='newer installer',file=setupFileName(nextVersion);
  await fs.mkdir(nextDir);
  await fs.writeFile(path.join(nextDir,file),content);
  const next=JSON.stringify({version:nextVersion,file,bytes:Buffer.byteLength(content),sha256:createHash('sha256').update(content).digest('hex')});
  const originalDelta=await fs.readFile(f.delta);
  if(stage==='while staging manifests'){
   const open=fs.open.bind(fs);
   t.mock.method(fs,'open',async(name,...args)=>{
    if(name.startsWith(f.delta+'.')&&name.endsWith('.tmp'))await fs.writeFile(f.latest,next);
    return open(name,...args);
   });
  }else{
   const rename=fs.rename.bind(fs);
   t.mock.method(fs,'rename',async(from,to)=>{
    await rename(from,to);
    if(to===f.delta)await fs.writeFile(f.latest,next);
   });
  }
  await assert.rejects(pruneRelayDownloads(f.root,{maxPatches:1}),/latest\.json 在清理期间已变化/);
  assert.equal(await fs.readFile(f.latest,'utf8'),next);
  if(stage==='while staging manifests')assert.deepEqual(await fs.readFile(f.delta),originalDelta);
  assert.equal(await fs.readFile(path.join(nextDir,file),'utf8'),content);
  await fs.access(f.retired);
  for(const patch of f.packages)await fs.access(path.join(f.active,patch.file));
  await assert.rejects(fs.stat(path.join(f.root,'.relay-downloads.lock')),{code:'ENOENT'});
  assert.ok((await fs.readdir(f.root)).every(name=>!name.endsWith('.tmp')));
  assert.ok((await fs.readdir(f.active)).every(name=>!name.endsWith('.tmp')));
 });
}

test('prune validates the active realpath and leaves an external directory untouched',async t=>{
 const f=await relayFixture(t,{outside:true}),before=await fs.readFile(f.latest);
 await assert.rejects(pruneRelayDownloads(f.root,{maxPatches:0}),/目录/);
 assert.deepEqual(await fs.readFile(f.latest),before);
 assert.equal((await fs.readdir(f.active)).length,4);
 await fs.access(f.retired);
});

test('prune validates and stages both manifests before deleting any patch',async t=>{
 const f=await relayFixture(t),latest=await fs.readFile(f.latest),delta=await fs.readFile(f.delta);
 await fs.writeFile(f.delta,'not JSON');
 await assert.rejects(pruneRelayDownloads(f.root,{maxPatches:1}),SyntaxError);
 assert.deepEqual(await fs.readFile(f.latest),latest);
 await fs.access(f.retired);
 await fs.writeFile(f.delta,delta);
 const rename=fs.rename.bind(fs);
 t.mock.method(fs,'rename',async(from,to)=>{
  if(to===f.delta)throw Error('simulated delta rename failure');
  return rename(from,to);
 });
 await assert.rejects(pruneRelayDownloads(f.root,{maxPatches:1}),/simulated delta rename failure/);
 assert.deepEqual(await fs.readFile(f.delta),delta);
 for(const patch of f.packages)await fs.access(path.join(f.active,patch.file));
 await fs.access(f.retired);
 assert.ok((await fs.readdir(f.active)).every(name=>!name.endsWith('.tmp')));
});

test('prune with zero retained patches retires Delta.json and clears both latest pointers before unlinking',async t=>{
 const f=await relayFixture(t);
 const before=await fs.readFile(f.latest);
 const dry=await pruneRelayDownloads(f.root,{maxPatches:0,dryRun:true});
 assert.equal(dry.keptPatches,0);
 assert.deepEqual(await fs.readFile(f.latest),before);
 await fs.access(f.delta);
 const unlink=fs.unlink.bind(fs),deleted=[];
 t.mock.method(fs,'unlink',async file=>{
  if(f.packages.some(p=>file===path.join(f.active,p.file))){
   const latest=JSON.parse(await fs.readFile(f.latest,'utf8'));
   assert.equal(latest.incremental,null);assert.deepEqual(latest.incrementalPackages,[]);
   await assert.rejects(fs.stat(f.delta),{code:'ENOENT'});
   deleted.push(path.basename(file));
  }
  return unlink(file);
 });
 const report=await pruneRelayDownloads(f.root,{maxPatches:0});
 assert.deepEqual(deleted.sort(),f.packages.map(p=>p.file).sort());
 assert.deepEqual(report.removedPatches.sort(),deleted);
 assert.deepEqual(await fs.readdir(f.active),[path.basename(f.setup)]);
 assert.equal(await fs.readFile(f.setup,'utf8'),'fixture installer');
 assert.deepEqual((await pruneRelayDownloads(f.root,{maxPatches:0})).removedPatches,[]);
});

test('prune preserves the two public manifests’ read permissions under a restrictive umask',async t=>{
 const f=await relayFixture(t),files=[f.latest,f.delta];
 for(const file of files)await fs.chmod(file,0o644);
 const modes=()=>Promise.all(files.map(async file=>(await fs.stat(file)).mode&0o777));
 const before=await modes(),mask=process.umask(0o077);
 try{await pruneRelayDownloads(f.root,{maxPatches:1});}
 finally{process.umask(mask);}
 assert.deepEqual(await modes(),before);
});

test('prune can retire an empty Delta.json left by an earlier prune of disjoint patch lists',async t=>{
 const f=await relayFixture(t);
 await fs.writeFile(f.delta,JSON.stringify({schema:1,version:'1.2.3',packages:[]}));
 await pruneRelayDownloads(f.root,{maxPatches:0});
 assert.deepEqual(await fs.readdir(f.active),[path.basename(f.setup)]);
 assert.deepEqual(JSON.parse(await fs.readFile(f.latest)).incrementalPackages,[]);
});

test('Electron smoke listeners handle error detail objects and Hex smoke expects the economy-only HUD',async()=>{
 for(const script of ['smoke-compact-ingame.cjs','smoke-hex-current.cjs']){
  const source=await sourceText('scripts/'+script),app=new EventEmitter(),errors=[];
  const registration=source.slice(source.indexOf("app.on('browser-window-created'"),source.indexOf('\nconst delay='));
  runInNewContext(registration,{app,windows:[],console:{error:message=>errors.push(message)}});
  const window=Object.assign(new EventEmitter(),{webContents:new EventEmitter(),isFocusable:()=>false,setIgnoreMouseEvents(){},setFocusable(){}});
  window.webContents.setBackgroundThrottling=()=>{};
  app.emit('browser-window-created',{},window);
  for(const level of ['info','warning','error'])window.webContents.emit('console-message',{level,message:level+' message'});
  assert.deepEqual(errors,['error message']);
 }
 assert.notEqual(defaultState().preferences.guideHexRoutes,true,'the ordinary smoke does not opt in to Hex routes');
 for(const script of ['smoke-compact-ingame.cjs','smoke-game-transition.cjs']){
  const source=await sourceText('scripts/'+script);
  assert.match(source,/assert\.equal\(hexWindows\(\)\.length,\s*1\b/);
  assert.match(source,/assert\.equal\(\w+\.kind,\s*'economy'\)/);
  assert.doesNotMatch(source,/hexWindows\(\)\.(?:length|filter\(.*?\)\.length)\s*===?\s*2|found\.length\s*===?\s*2/);
 }
});

test('Mayhem transition smoke accepts absent and hidden routes and still requires visible economy',async()=>{
 const source=await sourceText('scripts/smoke-game-transition.cjs');
 const start=source.indexOf("   assert.equal(report.guideMode,'hex');"),end=source.indexOf('\n  }else{',start);
 assert.ok(start>=0&&end>start);
 const checks=source.slice(start,end);
 const {windowInfo}=await import('../services/window-info.mjs');
 const bounds={x:0,y:0,width:300,height:200};
 const verify=(routes,economyVisible)=>runInNewContext(checks,{
  assert,report:windowInfo({guide:{mode:'hex',routes,economy:{bounds,visible:economyVisible}}}),
 });
 verify({requested:true},true);
 verify({bounds,visible:false},true);
 assert.throws(()=>verify({bounds,visible:true},true),{code:'ERR_ASSERTION'});
 assert.throws(()=>verify({requested:true},false),{code:'ERR_ASSERTION'});
});
