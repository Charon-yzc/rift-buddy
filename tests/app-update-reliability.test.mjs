import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import vm from 'node:vm';
import {EventEmitter,once} from 'node:events';
import {fileURLToPath} from 'node:url';
import {createAppUpdateService} from '../services/app-update.mjs';
import {installedPayload} from '../services/incremental-update.mjs';
import {filePatch} from '../scripts/binary-patch.mjs';
import {payloadManifest,installManifestText,INSTALL_MANIFEST} from '../scripts/installer-payload.mjs';
import {appUpdatePanel,patchAppUpdateProgress} from '../src/app-update-view.mjs';
import {GITEE_REPOSITORY_URL,GITEE_RELEASE_FEED_URL,RELEASE_FEED_URL,compareVersions,releasePageUrl,mirrorManifestName,mirrorPartName,setupFileName,deltaManifestName,deltaFileName} from '../src/core/app-update.mjs';

const ROOT=path.resolve(fileURLToPath(new URL('..',import.meta.url)));
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');

test('check handles >64KB GitHub Atom feeds and surfaces preferred Gitee errors when both feeds fail',async()=>{
 const entries=['<entry><title>v99.0.0</title><link href="https://github.com/Legender134/rift-buddy/releases/tag/v99.0.0"/><updated>2026-10-12T00:00:00Z</updated><content type="html">'+'x'.repeat(120*1024)+'</content></entry>'].join('');
 const atom=`<?xml version="1.0" encoding="UTF-8"?><feed xmlns="http://www.w3.org/2005/Atom">${entries}</feed>`;
 const fakeReq=map=>(url,options,cb)=>{
  const u=new URL(url.href||url),entry=map[u.hostname+u.pathname];
  const req=new EventEmitter();req.destroy=()=>{};
  req.end=()=>queueMicrotask(()=>{
   if(entry?.throwError){req.emit('error',Error(entry.throwError));return;}
   const res=new EventEmitter();res.resume=()=>{};res.statusCode=entry?.status||404;res.headers={};
   cb(res);if(entry?.body)res.emit('data',Buffer.from(entry.body));res.emit('end');req.emit('close');
  });return req;
 };
 const s1=createAppUpdateService({currentVersion:'1.0.0',lookup:async()=>[{address:'8.8.8.8',family:4}],request:fakeReq({'github.com/Legender134/rift-buddy/releases.atom':{status:200,body:atom}})});
 const r1=await s1.check();assert.equal(r1.status,'available');assert.equal(r1.release.version,'99.0.0');

 const s2=createAppUpdateService({currentVersion:'1.0.0',mirrorBase:GITEE_REPOSITORY_URL,lookup:async()=>[{address:'8.8.8.8',family:4}],request:fakeReq({
  'github.com/Legender134/rift-buddy/releases.atom':{throwError:'github offline'},
  'gitee.com/api/v5/repos/legender134/rift-buddy/releases':{throwError:'gitee offline'},
 })});
 await assert.rejects(s2.check(),/gitee offline/);
});

test('streaming inactivity timer resets on flowing data and fails over a hung proxy in 30s',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'rb-idle-timer-'));
 t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const bin=crypto.randomBytes(32768),binSha=sha(bin);
 t.mock.timers.enable({apis:['setTimeout']});
 let activeReq,hungHits=0,directHits=0;
 const mirrorReady=Promise.withResolvers(),directReady=Promise.withResolvers();
 let waitNextProgress=null;
 const nextProgress=()=>new Promise(resolve=>{waitNextProgress=resolve;});
 const request=(url,options,cb)=>{
  const u=new URL(url.href||url);
  const req=new EventEmitter();req.destroy=()=>{req.destroyed=true;};
  if(u.hostname==='mirror.smoke'){
   hungHits++;
   req.end=()=>queueMicrotask(()=>{const res=new EventEmitter();res.resume=()=>{};res.destroy=()=>{req.destroyed=true;};res.statusCode=200;res.headers={'content-length':String(bin.length)};cb(res);mirrorReady.resolve();});
   return req;
  }
  req.end=()=>queueMicrotask(()=>{
   const res=new EventEmitter();res.resume=()=>{};res.destroy=()=>{};res.statusCode=200;
   if(u.pathname.endsWith('.txt')){res.headers={};cb(res);res.emit('data',Buffer.from(`${binSha}  ${setupFileName('99.0.0')}\n`));res.emit('end');req.emit('close');return;}
   directHits++;activeReq=res;res.headers={'content-length':String(bin.length)};cb(res);directReady.resolve();
  });
  return req;
 };
 const s=createAppUpdateService({currentVersion:'1.0.0',tempDir:dir,storeFile:path.join(dir,'app-update.json'),mirrorBase:'https://mirror.smoke',lookup:async()=>[{address:'8.8.8.8',family:4}],request});
 const events=[];
 const promise=s.download({version:'99.0.0',tag:'v99.0.0'},{onProgress:e=>{events.push(e);if(e.stage==='downloading'&&e.via==='direct'&&e.received>0){const fn=waitNextProgress;waitNextProgress=null;fn?.();}}});
 await mirrorReady.promise;
 await Promise.resolve();
 assert.equal(hungHits,1);
 // Mirror hangs for 31s -> fails over in ~30s instead of waiting 600s!
 t.mock.timers.tick(30001);
 await directReady.promise;
 await Promise.resolve();
 assert.equal(directHits,1);
 assert.ok(events.some(e=>e.note==='mirror-fallback'));
 // Direct drips slowly every 20s past 40s (>30s single timer) and completes cleanly!
 const p1=nextProgress();
 t.mock.timers.tick(20000);activeReq.emit('data',bin.subarray(0,16384));await p1;
 const p2=nextProgress();
 t.mock.timers.tick(20000);activeReq.emit('data',bin.subarray(16384));await p2;
 activeReq.emit('end');
 const record=await promise;t.mock.timers.reset();
 assert.equal(record.sha256,binSha);assert.equal(record.fallback,true);
});

test('download resumes mid-stream socket drops automatically and preserves partial bytes across transient errors',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'rb-drop-'));
 const bin=crypto.randomBytes(65536),binSha=sha(bin),ranges=[];
 let dropMode='auto-heal',hit=0;
 const server=http.createServer((req,res)=>{
  const name=req.url.split('/').at(-1);
  if(name.endsWith('.txt')){res.end(`${binSha}  ${setupFileName('99.0.0')}\n`);return;}
  hit++;
  const start=Number(/^bytes=(\d+)-$/.exec(req.headers.range||'')?.[1]||0);
  ranges.push(start);
  if(dropMode==='hard-503'&&hit>=3){res.writeHead(503);res.end('upstream 503');return;}
  res.writeHead(start?206:200,{...(start?{'Content-Range':`bytes ${start}-${bin.length-1}/${bin.length}`}:{}),'Content-Length':bin.length-start});
  if(hit===1){
   res.write(bin.subarray(start,start+16384));
   setTimeout(()=>res.destroy(),10);return;
  }
  if(dropMode==='hard-503'&&hit===2){
   res.write(bin.subarray(start,start+16384));
   setTimeout(()=>res.destroy(),10);return;
  }
  res.end(bin.subarray(start));
 });
 server.listen(0,'127.0.0.1');await once(server,'listening');
 t.after(async()=>{server.closeAllConnections();await new Promise(r=>server.close(r));await fs.rm(dir,{recursive:true,force:true});});
 const options={currentVersion:'1.0.0',tempDir:dir,storeFile:path.join(dir,'app-update.json'),insecureHosts:['github.com','gitee.com'],request:(url,opts,cb)=>http.request({...opts,hostname:'127.0.0.1',port:server.address().port,path:url.pathname},cb)};

 // 1. Single mid-stream socket reset heals via automatic Range continuation
 const s1=createAppUpdateService(options);
 const r1=await s1.download({version:'99.0.0',tag:'v99.0.0'});
 assert.equal(r1.sha256,binSha);assert.deepEqual(ranges,[0,16384]);

 // 2. When repeated drops exhaust retries / hit 503 after progress, partial bytes remain for user retry
 await s1.cleanup();ranges.length=0;hit=0;dropMode='hard-503';
 const s2=createAppUpdateService(options);
 await assert.rejects(s2.download({version:'99.0.0',tag:'v99.0.0'}),/503|中断/);
 const savedPartial=await s2.partial();
 assert.ok(savedPartial&&savedPartial.received===32768);
 dropMode='recover';
 const r2=await s2.download({version:'99.0.0',tag:'v99.0.0'});
 assert.equal(r2.sha256,binSha);assert.equal(ranges.at(-1),32768);
});

test('Gitee partial keeps verified parts across transient errors and full GitHub failover falls back to Gitee',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'rb-gitee-failover-'));
 const part1=crypto.randomBytes(16384),part2=crypto.randomBytes(16384),full=Buffer.concat([part1,part2]),fullSha=sha(full);
 const manifest={schema:1,version:'99.0.0',tag:'v99.0.0',file:setupFileName('99.0.0'),bytes:full.length,sha256:fullSha,parts:[{name:mirrorPartName('99.0.0',0),bytes:part1.length,sha256:sha(part1)},{name:mirrorPartName('99.0.0',1),bytes:part2.length,sha256:sha(part2)}]};
 const hits=[];let failPart2=true;
 const request=(url,opts,cb)=>{
  const u=new URL(url.href||url),name=u.pathname.split('/').at(-1);hits.push([u.hostname,name]);
  const req=new EventEmitter();req.destroy=()=>{};
  req.end=()=>queueMicrotask(()=>{
   const res=new EventEmitter();res.resume=()=>{};res.destroy=()=>{};
   if(u.hostname==='mirror.smoke'||u.hostname==='github.com'){res.statusCode=503;cb(res);res.emit('end');req.emit('close');return;}
   if(name===mirrorManifestName('99.0.0')){res.statusCode=200;res.headers={};cb(res);res.emit('data',Buffer.from(JSON.stringify(manifest)));res.emit('end');req.emit('close');return;}
   if(name===manifest.parts[0].name){res.statusCode=200;res.headers={'content-length':String(part1.length)};cb(res);res.emit('data',part1);res.emit('end');req.emit('close');return;}
   if(name===manifest.parts[1].name){
    if(failPart2){res.statusCode=503;cb(res);res.emit('end');req.emit('close');return;}
    res.statusCode=200;res.headers={'content-length':String(part2.length)};cb(res);res.emit('data',part2);res.emit('end');req.emit('close');return;
   }
   res.statusCode=404;cb(res);res.emit('end');req.emit('close');
  });return req;
 };
 t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 // Direct/mirror fail 503 -> falls back to Gitee; Gitee part 1 succeeds, part 2 fails 503 -> retry preserves part 1 and skips re-fetching it!
 const s=createAppUpdateService({currentVersion:'1.0.0',tempDir:dir,storeFile:path.join(dir,'app-update.json'),mirrorBase:'https://mirror.smoke',insecureHosts:['github.com','mirror.smoke','gitee.com'],request});
 await assert.rejects(s.download({version:'99.0.0',tag:'v99.0.0',githubAvailable:true,giteeAvailable:true}),/503/);
 const paused=await s.partial();assert.equal(paused.received,part1.length);
 failPart2=false;hits.length=0;
 const rec=await s.download({version:'99.0.0',tag:'v99.0.0',githubAvailable:true,giteeAvailable:true});
 assert.equal(rec.via,'gitee');assert.equal(rec.sha256,fullSha);
 assert.equal(hits.filter(([,n])=>n===manifest.parts[0].name).length,0,'Verified part01 must not be re-fetched');
});

test('mirror tampering clears unverified partial bytes before direct fallback and incremental fallback notifies UI',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'rb-mirror-clear-')),installDir=path.join(dir,'installed');
 await fs.mkdir(installDir);await fs.writeFile(path.join(installDir,'app.bin'),'unchanged runtime');
 const base=await payloadManifest(installDir,'1.0.0');await fs.writeFile(path.join(installDir,INSTALL_MANIFEST),installManifestText(base));
 const deltaBytes=Buffer.from('valid delta payload'),deltaName=deltaFileName('1.0.0','99.0.0'),metaName=deltaManifestName('99.0.0');
 const meta=Buffer.from(JSON.stringify({schema:1,version:'99.0.0',packages:[{from:'1.0.0',baseManifestSha256:sha(installManifestText(base)),file:deltaName,bytes:deltaBytes.length,sha256:sha(deltaBytes)}]}));
 const hits=[];
 const request=(url,opts,cb)=>{
  const u=new URL(url.href||url),name=u.pathname.split('/').at(-1);hits.push({host:u.hostname,name,range:opts.headers?.Range});
  const req=new EventEmitter();req.destroy=()=>{};
  req.end=()=>queueMicrotask(()=>{
   const res=new EventEmitter();res.resume=()=>{};res.destroy=()=>{};
   if(u.hostname==='mirror.smoke'){
    // Mirror sends bogus bytes then drops mid-stream
    res.statusCode=200;res.headers={'content-length':String(deltaBytes.length)};cb(res);
    res.emit('data',Buffer.from('CORRUPT'));res.emit('error',Error('mirror reset'));return;
   }
   const body=name===metaName?meta:name===deltaName?deltaBytes:name.endsWith('.txt')?Buffer.from(`${sha(meta)}  ${metaName}\n`):null;
   if(!body){res.statusCode=404;cb(res);res.emit('end');req.emit('close');return;}
   res.statusCode=200;res.headers={'content-length':String(body.length)};cb(res);res.emit('data',body);res.emit('end');req.emit('close');
  });return req;
 };
 t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const {createRequire}=await import('node:module');
 const {createAppUpdaterCoordinator}=createRequire(import.meta.url)('../electron/kernel/app-updater-coordinator.cjs');
 const service=createAppUpdateService({currentVersion:'1.0.0',installDir,tempDir:path.join(dir,'dl'),storeFile:path.join(dir,'app-update.json'),mirrorBase:'https://mirror.smoke',insecureHosts:['github.com','mirror.smoke','gitee.com'],request});
 const snapshots=[],handlers=new Map();
 const coordinator=createAppUpdaterCoordinator({guard:(k,fn)=>handlers.set(k,fn),shell:{openPath:async()=>''},app:{getVersion:()=>'1.0.0',quit:()=>{}},updater:()=>service,compareVersions,releasePageUrl,getState:()=>({preferences:{}}),isQuitting:()=>false,markQuitting:()=>{},publishProgress:s=>snapshots.push(s),startBackgroundSweeps:false});
 const release={version:'99.0.0',tag:'v99.0.0',url:releasePageUrl('v99.0.0')};
 coordinator.setStatus({phase:'available',release});
 const res=await handlers.get('app-update-download')();
 assert.equal(res.phase,'ready');assert.equal(res.record.kind,'incremental');assert.equal(res.record.fallback,true);
 assert.ok(snapshots.some(s=>s.fallbackNotice),'Incremental proxy fallback must surface fallbackNotice');
 const directReq=hits.find(h=>h.host==='github.com'&&h.name===deltaName);
 assert.equal(directReq.range,undefined,'Direct fallback must not resume unverified mirror bytes');
});

test('coordinator bootstrap recovers ready updates, guards phantom 0-byte pause, preserves release on deleted install failure and bounds install check',async()=>{
 const {createRequire}=await import('node:module');
 const {createAppUpdaterCoordinator}=createRequire(import.meta.url)('../electron/kernel/app-updater-coordinator.cjs');
 const release={version:'2.0.0',tag:'v2.0.0',url:releasePageUrl('v2.0.0')};
 const pendingRecord={version:'2.0.0',tag:'v2.0.0',file:'C:\\tmp\\pkg.exe',bytes:1024,sha256:'a'.repeat(64),kind:'full',via:'direct'};
 let pending=pendingRecord,partial=null,checkDelay=false,immediate,sweepGate=Promise.withResolvers();
 const handlers=new Map(),snapshots=[],timers=[];
 let updaterCalls=0;
 const service={
  sweep:()=>sweepGate.promise,pending:async()=>pending,verify:async()=>true,partial:async()=>partial,cleanup:async()=>{pending=null;partial=null;},
  check:({signal}={})=>{
   if(!checkDelay)return Promise.resolve({status:'current',release});
   return new Promise((_,rej)=>signal?.addEventListener('abort',()=>rej(Error('aborted')),{once:true}));
  },
  download:(_r,{signal})=>new Promise((_,rej)=>signal.addEventListener('abort',()=>rej(Error('下载已取消')),{once:true})),
  install:async()=>{pending=null;throw Error('本地程序已变化，增量包已清除');},
 };
 const c=createAppUpdaterCoordinator({guard:(k,fn)=>handlers.set(k,fn),shell:{openPath:async()=>''},app:{getVersion:()=>'1.0.0',quit:()=>{}},updater:()=>{updaterCalls++;return service;},initialUpdater:service,compareVersions,releasePageUrl,getState:()=>({preferences:{}}),isQuitting:()=>false,markQuitting:()=>{},publishProgress:s=>snapshots.push(s),scheduleImmediate:fn=>{immediate=fn;return {unref(){}};},scheduleTimeout:(fn,ms)=>{const t={fn,ms,unref(){}};timers.push(t);return t;},startBackgroundSweeps:true});
 immediate();await Promise.resolve();
 const boot=await c.readPausedForBootstrap();
 assert.equal(boot.phase,'ready');assert.equal(boot.record.version,'2.0.0');assert.equal(updaterCalls,1);

 // Deleting awaits active startupSweep instead of throwing busy error
 const delPromise=handlers.get('app-update-delete')();
 await new Promise(r=>setImmediate(r));
 sweepGate.resolve();
 assert.equal(await delPromise,true);assert.equal(snapshots.at(-1).phase,'idle');

 // Pause before any byte arrives reverts to available rather than 0-byte paused
 c.setStatus({phase:'available',release});
 const dl=handlers.get('app-update-download')();await Promise.resolve();
 assert.equal(await handlers.get('app-update-pause')(),true);assert.equal((await dl).phase,'available');

 // Hung check during install is bounded by 3500ms timeout and deleted binary retains release for retry UI
 pending=pendingRecord;checkDelay=true;c.setStatus({phase:'ready',release,record:pendingRecord});
 const inst=handlers.get('app-update-install')();
 await new Promise(r=>setTimeout(r,20));
 assert.ok(timers.some(t=>t.ms===3500));timers.find(t=>t.ms===3500).fn();
 await assert.rejects(inst,/本地程序已变化/);
 const errSnap=snapshots.at(-1);
 assert.equal(errSnap.phase,'error');assert.equal(errSnap.release?.version,'2.0.0');
 assert.match(appUpdatePanel({version:'1.0.0',preferences:{},update:errSnap}),/data-action="app-update-download"/);
});

test('silent background update check preserves active UI state on failure and binary patch coalesces literals',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'rb-inc-fast-'));
 t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 await fs.writeFile(path.join(dir,'a.bin'),Buffer.alloc(32768,1));
 await fs.writeFile(path.join(dir,'b.bin'),Buffer.alloc(32768,2));
 const manifest=await payloadManifest(dir,'1.0.0');
 await fs.writeFile(path.join(dir,INSTALL_MANIFEST),installManifestText(manifest));
 assert.ok(await installedPayload(dir,'1.0.0',{verifyFiles:true}));
 await fs.writeFile(path.join(dir,'b.bin'),Buffer.alloc(100,2));
 assert.equal(await installedPayload(dir,'1.0.0',{verifyFiles:true}),null);

 const base=crypto.randomBytes(256*1024),extra=Buffer.concat([base.subarray(0,32768),crypto.randomBytes(96*1024),base.subarray(32768)]);
 const patch=filePatch('app.bin',base,extra);
 const rebuilt=Buffer.concat(patch.operations.map(op=>op.copy===undefined?Buffer.from(op.data,'base64'):base.subarray(op.copy,op.copy+op.bytes)));
 assert.deepEqual(rebuilt,extra);
 const literalOps=patch.operations.filter(op=>op.data!==undefined);
 assert.ok(literalOps.length<=4,'Consecutive literal chunks should coalesce up to 64 KiB');
 assert.ok(literalOps.every(op=>op.bytes<=65536&&op.data.length<=87384));

 const ps1=await fs.readFile(path.join(ROOT,'scripts/installer-lifecycle.ps1'),'utf8');
 for(const anchor of ['$Backup=CheckedRoot ($Old+\'.rollback-\'+[Guid]::NewGuid().ToString(\'N\'))','function ClearBackup([string]$Root){','function StopInstalled([string]$Root){','$Readback=$Shell.CreateShortcut($File)','function WriteRegistration(']){
  assert.ok(ps1.includes(anchor),'Lifecycle smoke anchor missing: '+anchor);
 }
 assert.match(ps1,/WaitForExit\(3000\)/,'StopInstalled must await forced process termination');

 const source=await fs.readFile(path.join(ROOT,'src/app.mjs'),'utf8');
 const ctx=vm.createContext({appUpdate:{phase:'paused',release:{version:'2.0.0'},received:100,total:200,kind:'full'},saved:{preferences:{}},route:'settings',Date,render(){},toast(){},persist(){},api:{checkAppUpdate:async()=>{throw Error('offline');}}});
 vm.runInContext(source.slice(source.indexOf('async function checkAppUpdate('),source.indexOf('let updateMirrorSave=')),ctx);
 await ctx.checkAppUpdate(true);
 assert.equal(ctx.appUpdate.phase,'paused');assert.equal(ctx.appUpdate.received,100);
 assert.match(appUpdatePanel({version:'1.0.0',preferences:{},update:{phase:'downloading',release:{version:'2.0.0'},received:0,total:100}}),/0 KB/);
});
