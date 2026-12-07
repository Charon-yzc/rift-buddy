// Isolated loopback-only service: no room restart, public reads or accounts.
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import {isIP} from 'node:net';
import {randomUUID,createHash,createHmac,randomBytes} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {FEEDBACK_LIMITS as L,feedbackText} from '../src/core/feedback.mjs';
import {validateFeedbackPng} from '../services/feedback-images.mjs';

const DAY=86400000,TTL=7*DAY;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const validKey=key=>typeof key==='string'&&key.length===36&&uuid.test(key);
const recordName=name=>name.endsWith('.json')&&validKey(name.slice(0,-5));
const stagingName=name=>name.startsWith('.')&&name.endsWith('.tmp')&&recordName(name.slice(1,-4));
const saveValidated=Symbol('saveValidated');
const initialCleanup=()=>({lastCleanupAt:null,cleanupErrors:0,oldestExpiredAgeSec:0});
const fault=(message,status=400)=>Object.assign(Error(message),{status});
export function validateFeedback(input){
 const text=feedbackText(input?.text);
 if(input?.version!==1||typeof input.appVersion!=='string'||!/^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(input.appVersion)||!Array.isArray(input.images)||input.images.length>L.images)throw fault('invalid feedback');
 let total=0;const images=input.images.map(image=>{
  if(image?.type!=='image/png'||typeof image.data!=='string'||image.data.length>Math.ceil(L.imageBytes/3)*4||!image.data.length||image.data.length%4||!/^[A-Za-z0-9+/]+={0,2}$/.test(image.data))throw fault('invalid image');
  const bytes=Buffer.from(image.data,'base64');total+=bytes.length;if(total>L.imageBytes)throw fault('too large',413);validateFeedbackPng(bytes);
  return {type:'image/png',data:bytes.toString('base64')};
 });
 if(!text&&!images.length)throw fault('empty feedback');return {version:1,appVersion:input.appVersion,text,images};
}

export async function createFeedbackStore(directory,{now=Date.now,maxCount=200,maxBytes=256*1024*1024}={}){
 const root=path.resolve(directory);await fs.mkdir(root,{recursive:true,mode:0o700});const info=await fs.lstat(root);if(!info.isDirectory()||info.isSymbolicLink())throw Error('Invalid feedback directory');
 let chain=Promise.resolve();const serialize=fn=>{const task=chain.then(fn);chain=task.catch(()=>{});return task;};
 const cleanup=initialCleanup();
 async function inventory({startup=false,report=false}={}){
  const time=now(),rows=new Set();let bytes=0,uncertain=false,oldestExpiredAgeSec=0;
  try{
   for(const name of await fs.readdir(root)){
    const staged=stagingName(name);
    if(!staged&&!recordName(name))continue;
    const file=path.join(root,name);
    let stat;
    try{stat=await fs.lstat(file);}catch(error){
     if(error.code!=='ENOENT'){cleanup.cleanupErrors++;uncertain=true;}
     continue;
    }
    if(!stat.isFile()||stat.isSymbolicLink()){
     if(!staged)cleanup.cleanupErrors++;
     continue;
    }
    const age=time-stat.mtimeMs;
    if(age>TTL||staged&&startup){
     try{await fs.unlink(file);continue;}catch(error){
      if(error.code==='ENOENT')continue;
      cleanup.cleanupErrors++;
      if(age>TTL)oldestExpiredAgeSec=Math.max(oldestExpiredAgeSec,Math.floor(age/1000));
     }
    }
    if(!staged)rows.add(name);
    bytes+=stat.size;
   }
   cleanup.oldestExpiredAgeSec=oldestExpiredAgeSec;
   return {rows,bytes,uncertain,time};
  }catch(error){cleanup.cleanupErrors++;throw error;}
  finally{if(report)cleanup.lastCleanupAt=new Date(time).toISOString();}
 }
 async function hasReceipt(key){
  if(!validKey(key))return false;
  const stat=await fs.lstat(path.join(root,`${key}.json`)).catch(()=>null);
  return Boolean(stat?.isFile()&&now()-stat.mtimeMs<=TTL);
 }
 const save=(value,{key,admit}={})=>serialize(async()=>{
  if(key!==undefined&&!validKey(key))throw fault('invalid idempotency key');
  const live=await inventory(),id=key??randomUUID(),name=`${id}.json`,file=path.join(root,name);
  const contentHash=key?createHash('sha256').update(JSON.stringify(value)).digest('hex'):undefined;
  if(key&&live.rows.has(name)){
   const stat=await fs.lstat(file);
   if(!stat.isFile()||stat.size>L.bodyBytes+1024||live.time-stat.mtimeMs>TTL)throw fault('feedback unavailable',503);
   const prior=JSON.parse(await fs.readFile(file,'utf8'));
   if(prior.id!==id||prior.contentHash!==contentHash){
    if(admit&&!admit())throw fault('rate limited',429);
    throw fault('idempotency key conflict',409);
   }
   return {id};
  }
  if(admit&&!admit())throw fault('rate limited',429);
  const body=Buffer.from(JSON.stringify({id,receivedAt:new Date(live.time).toISOString(),...value,contentHash}));
  if(live.uncertain||live.rows.has(name)||live.rows.size>=maxCount||live.bytes+body.length>maxBytes)throw fault('feedback full',503);
  const target=await fs.lstat(file).catch(error=>{if(error.code==='ENOENT')return null;throw error;});
  if(target)throw fault('feedback unavailable',503);
  const temporary=path.join(root,`.${name}.tmp`),handle=await fs.open(temporary,'wx',0o600);
  try{
   try{await handle.writeFile(body);await handle.sync();}finally{await handle.close();}
   await fs.rename(temporary,file);
  }catch(error){await fs.unlink(temporary).catch(()=>{});throw error;}
  if(process.platform!=='win32'){
   const directory=await fs.open(root,'r').catch(()=>null);
   if(directory)try{await directory.sync();}catch{}finally{await directory.close().catch(()=>{});}
  }
  return {id};
 });
 // Health timestamps describe scheduled retention passes. Startup also sweeps
 // crashed writes before the service starts accepting requests.
 await inventory({startup:true});
 return {prune:()=>serialize(()=>inventory({report:true})),cleanupStatus:()=>({...cleanup}),hasReceipt,[saveValidated]:save,
  save:async(input,options)=>save(validateFeedback(input),options)};
}

export async function createFeedbackServer({directory,now=Date.now,storeOptions={},storeFactory=createFeedbackStore,receiveTimeout=20000}){
 const store=await storeFactory(directory,{...storeOptions,now}),budgets=new Map(),salt=randomBytes(32);let globalDay={day:-1,count:0},globalBurst=[],inflight=0;
 function admit(address,{checkOnly=false}={}){
  const time=now(),day=Math.floor(time/DAY);if(globalDay.day!==day)globalDay={day,count:0};globalBurst=globalBurst.filter(t=>time-t<60000);
  for(const [k,entry] of budgets){if(time-entry.last>=DAY)budgets.delete(k);else if(entry.last<=time)break;}
  const key=createHmac('sha256',salt).update(address).digest('hex'),old=budgets.get(key)||{day,count:0,last:time,times:[]},v={day,count:old.day===day?old.count:0,last:time,times:old.times.filter(t=>time-t<600000)};
  if(v.count>=10||v.times.length>=3||globalDay.count>=100||globalBurst.length>=10||!budgets.has(key)&&budgets.size>=1024)return false;
  if(checkOnly)return true;
  v.count++;v.times.push(time);budgets.delete(key);budgets.set(key,v);globalDay.count++;globalBurst.push(time);return true;
 }
 const respond=(res,status,value)=>{if(res.writableEnded||res.destroyed)return;res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Connection':'close',...(status===429?{'Retry-After':'600'}:{})});res.end(JSON.stringify(value));};
 const handler=async(req,res)=>{
  if(req.url==='/healthz'&&req.method==='GET'){respond(res,200,{ok:true,service:'rift-buddy-feedback',...(store.cleanupStatus?.()??initialCleanup())});return;}
  if(req.url!=='/v1/feedback'){respond(res,404,{error:'not found'});return;}
  if(req.method!=='POST'){respond(res,405,{error:'POST required'});return;}
  const loopback=['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress),address=String(req.headers['x-feedback-client-ip']||'');
  if(!loopback||!isIP(address)){respond(res,403,{error:'proxy required'});return;}
  if(req.headers['content-type']!=='application/json'||req.headers['content-encoding']){respond(res,415,{error:'JSON required'});return;}
  const declared=req.headers['content-length'];if(declared!==undefined&&(!/^\d+$/.test(declared)||Number(declared)>L.bodyBytes)){respond(res,413,{error:'too large'});return;}
  const key=req.headers['x-feedback-idempotency-key'];
  if(key!==undefined&&!validKey(key)){respond(res,400,{error:'invalid idempotency key'});return;}
  if(inflight>=2||!key&&!admit(address)){respond(res,429,{error:'rate limited'});return;}
  inflight++;let done=false,saving=false,total=0,chunks=[];const finish=()=>{if(done)return;done=true;inflight--;clearTimeout(timer);chunks=[];};
  const rejectBody=(status,error)=>{if(key)admit(address);respond(res,status,{error});finish();};
  const timer=setTimeout(()=>{if(saving){respond(res,503,{error:'feedback unavailable',...(key?{uncertain:true}:{})});return;}rejectBody(408,'timeout');req.destroy();},receiveTimeout);timer.unref();
  const disconnected=()=>{if(!done&&!saving){if(key)admit(address);finish();}};
  req.on('error',disconnected);req.on('aborted',disconnected);res.once('close',disconnected);
  if(key&&!admit(address,{checkOnly:true})){
   const existing=await store.hasReceipt?.(key).catch(()=>false);
   if(done)return;
   if(!existing){respond(res,429,{error:'rate limited'});finish();return;}
  }
  req.on('data',chunk=>{if(done)return;total+=chunk.length;if(total>L.bodyBytes){rejectBody(413,'too large');req.destroy();}else chunks.push(chunk);});
  req.on('end',async()=>{
   if(done)return;saving=true;
   let value;
   try{value=validateFeedback(JSON.parse(Buffer.concat(chunks)));}catch(error){
    rejectBody(error.status||400,'invalid feedback');return;
   }
   chunks=[];
   try{const result=await (store[saveValidated]??store.save).call(store,value,{key,admit:key?()=>admit(address):undefined});respond(res,201,result);}
   catch(error){
    const status=error.status||503;
    respond(res,status,{error:status===409?'idempotency key conflict':status===429?'rate limited':'feedback unavailable'});
   }finally{finish();}
  });
 };
 const server=http.createServer({maxHeaderSize:4096},handler);server.headersTimeout=5000;server.requestTimeout=20000;server.keepAliveTimeout=1000;server.maxConnections=16;server.maxRequestsPerSocket=1;
 server.on('clientError',(_error,socket)=>socket.destroy());server.on('checkContinue',handler);
 const timer=setInterval(()=>store.prune().catch(()=>{}),3600000);timer.unref();
 return {server,store,stop:()=>new Promise(resolve=>{clearInterval(timer);server.close(resolve);server.closeAllConnections();})};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(await fs.realpath(process.argv[1])).href){
 const directory=process.argv[2];if(!directory||!path.isAbsolute(directory))throw Error('Absolute feedback directory required');
 const service=await createFeedbackServer({directory});service.server.listen(8790,'127.0.0.1');for(const signal of ['SIGTERM','SIGINT'])process.on(signal,()=>service.stop());
}
