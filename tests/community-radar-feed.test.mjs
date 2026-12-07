import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {COMMUNITY_RADAR_FEED_PATH,communityRadarFeedRelease,createCommunityRadarFeedSync,decodeCommunityRadarAsset,fetchCommunityRadarFeed,loadCachedCommunityRadarFeed,verifyCommunityRadarEnvelope} from '../services/community-radar-feed.mjs';
import {publishCommunityRadarFeed} from '../services/community-radar-publish.mjs';
import {buildCommunityRadar} from '../src/core/community-radar.mjs';

const publishedAt='2026-11-30T16:00:00.000Z';
const now=Date.parse(publishedAt);
const clock=()=>publishedAt;

function fixture(patch='16.23',title='Hex build'){
 const data={patch,version:patch+'.1',champions:[{id:'Ahri'}],augments:[{id:1045,name:'Augment 1045'}]};
 const radar=buildCommunityRadar({data,publishedAt,now,candidates:[{
  mode:'hex',source:'bilibili',hero:'Ahri',title,url:'https://www.bilibili.com/video/BV12vWG6gEY9',
  publishedAt,patchMention:{normalized:patch},augmentIds:[1045],
 }]});
 return {data,radar};
}

async function signingFixture(t){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'community-radar-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const publicRoot=path.join(root,'public'),localRoot=path.join(root,'local');
 await fs.mkdir(localRoot);
 const {privateKey,publicKey}=generateKeyPairSync('ed25519');
 const keyFile=path.join(root,'private.pem'),keyId='test';
 await fs.writeFile(keyFile,privateKey.export({type:'pkcs8',format:'pem'}),{mode:0o600});
 const keys={[keyId]:publicKey.export({type:'spki',format:'pem'})};
 const manifestPath=path.join(publicRoot,COMMUNITY_RADAR_FEED_PATH.slice(1));
 const assets=path.join(path.dirname(manifestPath),'assets');
 return {publicRoot,localRoot,keyFile,keyId,keys,manifestPath,assets};
}

test('publishes, verifies and downloads the community radar feed',async t=>{
 const {publicRoot,keyFile,keyId,keys,manifestPath,assets}=await signingFixture(t);
 const options={publicRoot,keyFile,keyId,keys,clock};
 const {data,radar}=fixture();
 const manifest=await publishCommunityRadarFeed({data,radar,...options});
 assert.equal(manifest.patch,data.patch);
 assert.equal(manifest.playsCount,1);
 assert.deepEqual(manifest.sourceCounts,{bilibili:1});

 const envelope=JSON.parse(await fs.readFile(manifestPath,'utf8'));
 const asset=await fs.readFile(path.join(assets,manifest.file.file));
 assert.deepEqual(verifyCommunityRadarEnvelope(envelope,{keys}),manifest);
 assert.deepEqual(await decodeCommunityRadarAsset(asset,manifest,data),radar);
 assert.throws(()=>verifyCommunityRadarEnvelope({...envelope,signature:Buffer.alloc(64).toString('base64')},{keys}),/signature/);
 assert.throws(()=>verifyCommunityRadarEnvelope({...envelope,payload:envelope.payload+'\n'},{keys}),/signature/);
 const tampered=Buffer.from(asset);
 tampered[0]^=1;
 await assert.rejects(decodeCommunityRadarAsset(tampered,manifest,data));
 const wrongCounts={...manifest,sourceCounts:{youtube:1}};
 wrongCounts.release=communityRadarFeedRelease(wrongCounts);
 await assert.rejects(decodeCommunityRadarAsset(asset,wrongCounts,data),/does not match manifest/);

 const fetcher=async url=>{
  const pathname=new URL(url).pathname;
  if(pathname===COMMUNITY_RADAR_FEED_PATH)return Response.json(envelope);
  if(pathname==='/community-radar/v1/assets/'+manifest.file.file)return new Response(asset);
  return new Response(null,{status:404});
 };
 const fetched=await fetchCommunityRadarFeed(data,{fetcher,clock,keys});
 assert.deepEqual(fetched.payload,radar);
 assert.deepEqual(fetched.manifest,manifest);
 assert.equal(await fetchCommunityRadarFeed(fixture('16.22').data,{fetcher,clock,keys}),null);
 await assert.rejects(fetchCommunityRadarFeed(data,{fetcher,clock:()=>new Date(now+37*3600000).toISOString(),keys}),/freshness/);
 const skewed=await fetchCommunityRadarFeed(data,{fetcher,clock:()=>new Date(now-2*60000).toISOString(),keys});
 assert.deepEqual(skewed.payload,radar);

 await assert.rejects(publishCommunityRadarFeed({...fixture('16.22'),...options}),/downgrade/);
 assert.deepEqual(JSON.parse(await fs.readFile(manifestPath,'utf8')),envelope);
 const next=await publishCommunityRadarFeed({...fixture('16.23','Updated Hex build'),...options});
 assert.equal(next.sequence,manifest.sequence+1);
 assert.notEqual(next.file.file,manifest.file.file);
 assert.deepEqual(await fs.readdir(assets),[next.file.file]);
});

test('restores the verified radar cache and retries transient misses after 15 minutes',async t=>{
 const {publicRoot,localRoot,keyFile,keyId,keys,manifestPath,assets}=await signingFixture(t);
 const {data,radar}=fixture();
 const manifest=await publishCommunityRadarFeed({radar,data,publicRoot,keyFile,keyId,keys,clock});
 const envelope=JSON.parse(await fs.readFile(manifestPath,'utf8'));
 const asset=await fs.readFile(path.join(assets,manifest.file.file));
 let available=false,requests=0,updates=0,time=now;
 const fetcher=async url=>{
  requests++;
  if(!available)return new Response(null,{status:404});
  const pathname=new URL(url).pathname;
  if(pathname===COMMUNITY_RADAR_FEED_PATH)return Response.json(envelope);
  if(pathname==='/community-radar/v1/assets/'+manifest.file.file)return new Response(asset);
  return new Response(null,{status:404});
 };
 assert.equal(await loadCachedCommunityRadarFeed(localRoot,data,{keys}),null);
 assert.equal(await fetchCommunityRadarFeed(data,{fetcher,clock,keys}),null);
 const sync=createCommunityRadarFeedSync({root:localRoot,getData:()=>data,fetcher,keys,
  clock:()=>new Date(time).toISOString(),onUpdate:payload=>{assert.deepEqual(payload,radar);updates++;},
 });
 assert.equal(await sync.check(),null);
 const failedRequests=requests;
 assert.equal(updates,0);
 available=true;
 time+=15*60000-1;
 assert.equal(await sync.check(),null);
 assert.equal(requests,failedRequests);
 time++;
 assert.deepEqual(await sync.check(),radar);
 assert.equal(requests,failedRequests+2);
 assert.equal(updates,1);
 assert.deepEqual(data.communityRadar,radar);

 assert.deepEqual(await loadCachedCommunityRadarFeed(localRoot,data,{keys}),radar);
 assert.equal(await loadCachedCommunityRadarFeed(localRoot,fixture('16.22').data,{keys}),null);
 await fs.writeFile(path.join(localRoot,'community-radar-feed.json'),'{corrupt');
 assert.equal(await loadCachedCommunityRadarFeed(localRoot,data,{keys}),null);

 time+=12*3600000-1;
 assert.equal(await sync.check(),null);
 assert.equal(requests,failedRequests+2);
 time++;
 assert.deepEqual(await sync.check(),radar);
 assert.equal(updates,2);
});
