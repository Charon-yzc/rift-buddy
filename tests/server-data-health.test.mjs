import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {COMMUNITY_RADAR_FEED_PATH} from '../services/community-radar-feed.mjs';
import {publishCommunityRadarFeed} from '../services/community-radar-publish.mjs';
import {buildServerDataHealth,validateServerDataHealth} from '../services/server-data-health.mjs';
import {buildCommunityRadar} from '../src/core/community-radar.mjs';

test('server health summarizes a verified community radar manifest and rejects bad coverage',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'community-radar-health-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const publicRoot=path.join(root,'public'),keyFile=path.join(root,'key.pem');
 const {privateKey,publicKey}=generateKeyPairSync('ed25519');
 const keyId='test',keys={[keyId]:publicKey.export({type:'spki',format:'pem'})};
 await fs.writeFile(keyFile,privateKey.export({type:'pkcs8',format:'pem'}));
 const patch='16.23',publishedAt='2026-11-30T16:00:00.000Z',now=Date.parse(publishedAt);
 const data={patch,champions:[{id:'Ahri'}],augments:[{id:1045,name:'Infernal Conduit'}]};
 const common={mode:'hex',hero:'Ahri',title:'Ahri Mayhem with Infernal Conduit',publishedAt,augmentIds:[1045]};
 const radar=buildCommunityRadar({data,publishedAt,now,candidates:[
  {...common,source:'bilibili',url:'https://www.bilibili.com/video/BV12vWG6gEY9/'},
  {...common,source:'youtube',url:'https://www.youtube.com/watch?v=AbCdEf123_0'},
 ]});
 const healthOptions={publicRoot,keys,status:{state:'ok',patch},clock:()=>now};
 assert.equal((await buildServerDataHealth(healthOptions)).channels.communityRadar,undefined);
 await publishCommunityRadarFeed({radar,data,publicRoot,keyFile,keyId,keys,clock:()=>publishedAt});

 const doc=await buildServerDataHealth(healthOptions);
 const channel=doc.channels.communityRadar;
 assert.deepEqual(channel,{
  present:true,version:null,patch,publishedAt,checkedAt:null,
  coverage:{playsCount:2,sourceCounts:{bilibili:1,youtube:1}},
 });
 assert.equal(validateServerDataHealth(doc),doc);
 for(const coverage of [
  null,{playsCount:0,sourceCounts:{}},{playsCount:281,sourceCounts:{bilibili:281}},
  {playsCount:2,sourceCounts:null},{playsCount:2,sourceCounts:[2]},
  {playsCount:2,sourceCounts:{unknown:2}},{playsCount:2,sourceCounts:{bilibili:1}},
  {playsCount:2,sourceCounts:{bilibili:2,youtube:0}},{playsCount:2,sourceCounts:{bilibili:3}},
  {playsCount:2,sourceCounts:{bilibili:1.5,youtube:0.5}},
  {playsCount:2,sourceCounts:{bilibili:2},extra:true},
 ]){
  const channels={...doc.channels,communityRadar:{...channel,coverage}};
  assert.throws(()=>validateServerDataHealth({...doc,channels}),/Invalid server health document/);
 }

 const filename=path.join(publicRoot,COMMUNITY_RADAR_FEED_PATH.slice(1));
 const envelope=JSON.parse(await fs.readFile(filename));
 await fs.writeFile(filename,JSON.stringify({...envelope,signature:Buffer.alloc(64).toString('base64')}));
 assert.equal((await buildServerDataHealth(healthOptions)).channels.communityRadar,undefined);
});
