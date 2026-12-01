import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {compareVersions,deltaFileName,deltaManifestName,parseDeltaManifest,setupFileName} from '../src/core/app-update.mjs';
import {MAX_DELTA_PACKAGES} from './installer-payload.mjs';

const VERSION_DIR=/^v(\d+\.\d+\.\d+)$/;
const sha256=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const manifestBytes=value=>Buffer.from(JSON.stringify(value,null,2)+'\n');

async function manifestStat(filename){
 const stat=await fs.lstat(filename).catch(error=>{if(error.code==='ENOENT')return null;throw error;});
 if(stat&&!stat.isFile())throw Error('下载站清单不是普通文件，停止清理');
 return stat;
}

async function commitManifests(updates,removeDelta,checkLatest){
 const staged=[];
 try{
  for(const {filename,content,stat} of updates){
   const temporary=filename+'.'+crypto.randomUUID()+'.tmp';
   const handle=await fs.open(temporary,'wx',stat.mode&0o777);
   staged.push({filename,temporary});
   try{
    await handle.writeFile(content);
    await handle.chmod(stat.mode&0o777);
   }finally{await handle.close();}
  }
  await checkLatest();
  // A partial commit still leaves every installer and patch on disk.
  for(const {filename,temporary} of staged)await fs.rename(temporary,filename);
  if(removeDelta)await fs.unlink(removeDelta);
 }finally{
  for(const {temporary} of staged)await fs.unlink(temporary).catch(()=>{});
 }
}

// Prune superseded releases and retain at most maxPatches in the active release.
// Publishers can coordinate activation by acquiring the same exclusive lock.
export async function pruneRelayDownloads(downloadsRoot,{maxPatches=MAX_DELTA_PACKAGES,dryRun=false,lockFile}={}){
 if(!Number.isSafeInteger(maxPatches)||maxPatches<0)throw Error('保留增量包数量无效，停止清理');
 const root=await fs.realpath(downloadsRoot);
 const lockPath=lockFile??path.join(root,'.relay-downloads.lock');
 const lock=await fs.open(lockPath,'wx',0o600).catch(error=>{
  if(error.code==='EEXIST')throw Error('下载站清理锁已被占用，停止清理',{cause:error});
  throw error;
 });
 try{return await pruneLocked(root,{maxPatches,dryRun});}
 finally{try{await lock.close();}finally{await fs.unlink(lockPath);}}
}

async function pruneLocked(root,{maxPatches,dryRun}){
 const latestFile=path.join(root,'latest.json');
 const latestStat=await manifestStat(latestFile);
 let latestBytes=await fs.readFile(latestFile);
 const latest=JSON.parse(latestBytes);
 const version=latest?.version;
 if(!/^\d+\.\d+\.\d+$/.test(version||'')||latest.file!==setupFileName(version)||!/^[a-f0-9]{64}$/.test(latest.sha256||'')){
  throw Error('下载站 latest.json 无效，停止清理');
 }
 async function checkLatest(){
  const current=await manifestStat(latestFile).then(stat=>stat&&fs.readFile(latestFile)).catch(error=>{
   throw Error('无法重新验证下载站 latest.json，停止清理',{cause:error});
  });
  if(!current?.equals(latestBytes))throw Error('下载站 latest.json 在清理期间已变化，停止清理');
 }
 const activeDir=path.join(root,'v'+version);
 if(await fs.realpath(activeDir)!==activeDir||!(await fs.lstat(activeDir)).isDirectory())throw Error('当前版本目录不在下载根目录内，停止清理');
 const setupPath=path.join(activeDir,latest.file);
 const setupStat=await fs.lstat(setupPath);
 if(!setupStat.isFile()||setupStat.isSymbolicLink()||setupStat.size!==latest.bytes)throw Error('当前完整安装包大小不匹配，停止清理');
 const setupBytes=await fs.readFile(setupPath);
 if(sha256(setupBytes)!==latest.sha256)throw Error('当前完整安装包校验失败，停止清理');

 const cap=Math.min(MAX_DELTA_PACKAGES,maxPatches);
 const rawPatches=Array.isArray(latest.incrementalPackages)?latest.incrementalPackages:(latest.incremental?[latest.incremental]:[]);
 const validPatches=rawPatches.filter(p=>p&&/^\d+\.\d+\.\d+$/.test(p.from)&&compareVersions(p.from,version)<0&&p.file===deltaFileName(p.from,version));
 const dedup=new Map();
 for(const p of validPatches)if(!dedup.has(p.from))dedup.set(p.from,p);
 const keptPatches=[...dedup.values()].sort((a,b)=>compareVersions(b.from,a.from)).slice(0,cap);
 const keptPatchFiles=new Set(keptPatches.map(p=>p.file));

 const updates=[];
 if(rawPatches.length!==keptPatches.length||(latest.incremental&&latest.incremental.file!==keptPatches[0]?.file)){
  const content=manifestBytes({...latest,incremental:keptPatches[0]||null,incrementalPackages:keptPatches});
  updates.push({filename:latestFile,content,stat:latestStat});
 }
 const deltaFile=path.join(activeDir,deltaManifestName(version));
 const deltaStat=await manifestStat(deltaFile);
 let removeDelta;
 if(deltaStat){
  const raw=await fs.readFile(deltaFile,'utf8'),metadata=JSON.parse(raw);
  // Older prunes could write an empty list when the two manifests had no shared patch.
  const legacyEmpty=metadata?.schema===1&&metadata.version===version&&Array.isArray(metadata.packages)&&metadata.packages.length===0;
  const packages=legacyEmpty?[]:parseDeltaManifest(raw,{version}).packages;
  const trimmed=packages.filter(p=>keptPatchFiles.has(p.file)).sort((a,b)=>compareVersions(b.from,a.from));
  if(!trimmed.length)removeDelta=deltaFile;
  else if(trimmed.length!==packages.length)updates.push({filename:deltaFile,content:manifestBytes({schema:1,version,packages:trimmed}),stat:deltaStat});
 }

 if(!dryRun){
  await checkLatest();
  await commitManifests(updates,removeDelta,checkLatest);
  latestBytes=updates.find(update=>update.filename===latestFile)?.content??latestBytes;
  await checkLatest();
 }

 const removedDirs=[],removedPatches=[];
 for(const entry of await fs.readdir(root,{withFileTypes:true})){
  const entryVersion=VERSION_DIR.exec(entry.name)?.[1];
  if(!entry.isDirectory()||entry.isSymbolicLink()||!entryVersion||compareVersions(entryVersion,version)>=0)continue;
  const obsolete=path.join(root,entry.name);
  if(await fs.realpath(obsolete)!==obsolete)continue;
  if(!dryRun){await checkLatest();await fs.rm(obsolete,{recursive:true,force:true});}
  removedDirs.push(entry.name);
 }
 // 2. Inside the active version directory, remove any incremental patch beyond the newest cap
 const patchPrefix=`RiftBuddy-${version}-From-`;
 for(const entry of await fs.readdir(activeDir,{withFileTypes:true})){
  if(!entry.isFile()||entry.isSymbolicLink())continue;
  if(!entry.name.startsWith(patchPrefix)||!entry.name.endsWith('-Update.exe'))continue;
  const from=entry.name.slice(patchPrefix.length,-'-Update.exe'.length);
  if(!/^\d+\.\d+\.\d+$/.test(from)||keptPatchFiles.has(entry.name))continue;
  if(!dryRun){await checkLatest();await fs.unlink(path.join(activeDir,entry.name));}
  removedPatches.push(entry.name);
 }
 return {activeVersion:version,keptPatches:keptPatches.length,removedDirs,removedPatches,dryRun};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const rootArg=process.argv.find(a=>a.startsWith('--root='));
 const root=rootArg?rootArg.slice(7):'/srv/rift-buddy-downloads';
 const dryRun=process.argv.includes('--dry-run');
 const result=await pruneRelayDownloads(root,{dryRun});
 console.log(JSON.stringify(result,null,2));
}
