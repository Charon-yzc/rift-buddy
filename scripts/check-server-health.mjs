import fs from 'node:fs/promises';
import {parseArgs} from 'node:util';
import {DATA_FEED_ORIGIN} from '../services/data-feed.mjs';
import {HEALTH_FEED_PATH,HEALTH_MAX_AGE_HOURS,HEALTH_MAX_BYTES,validateServerDataHealth} from '../services/server-data-health.mjs';

async function readRemote(input){
 const url=new URL(input);
 if(!['http:','https:'].includes(url.protocol)||url.username||url.password)throw Error('Invalid health URL');
 const response=await fetch(url,{signal:AbortSignal.timeout(10000),redirect:'error',credentials:'omit'});
 if(!response.ok){await response.body?.cancel();throw Error('Health endpoint returned HTTP '+response.status);}
 const chunks=[];let size=0;
 for await(const chunk of response.body){
  size+=chunk.length;if(size>HEALTH_MAX_BYTES)throw Error('Health response exceeds size limit');
  chunks.push(chunk);
 }
 return Buffer.concat(chunks);
}

let json=false;
try{
 const {values}=parseArgs({options:{url:{type:'string'},file:{type:'string'},'max-age-hours':{type:'string'},json:{type:'boolean'}}});
 json=values.json;
 const maxAge=Number(values['max-age-hours']??HEALTH_MAX_AGE_HOURS)*3_600_000;
 if(!Number.isFinite(maxAge)||maxAge<=0||values.url&&values.file)throw Error('Invalid health check options');
 let bytes;
 if(values.file){
  const stat=await fs.stat(values.file);
  if(!stat.isFile()||stat.size>HEALTH_MAX_BYTES)throw Error('Invalid health file');
  bytes=await fs.readFile(values.file);
 }else bytes=await readRemote(values.url??DATA_FEED_ORIGIN+HEALTH_FEED_PATH);
 if(bytes.length>HEALTH_MAX_BYTES)throw Error('Health document exceeds size limit');
 const doc=validateServerDataHealth(JSON.parse(bytes)),age=Date.now()-Date.parse(doc.generatedAt);
 if(age < -300000)throw Error('Health timestamp is in the future');
 const overall=age>maxAge?'stale':doc.overall;
 if(json)console.log(JSON.stringify({...doc,overall}));
 else console.log(`${overall} | patch ${doc.patch??'unknown'} | round ${doc.round.state} | generated ${doc.generatedAt}`);
 process.exitCode=overall==='ok'?0:overall==='degraded'?2:1;
}catch{
 const error='Server health is invalid or unreachable';
 if(json)console.log(JSON.stringify({overall:'invalid',error}));else console.error(error);
 process.exitCode=1;
}
