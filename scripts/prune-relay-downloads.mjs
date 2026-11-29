import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {compareVersions,deltaFileName,deltaManifestName,parseDeltaManifest,setupFileName} from '../src/core/app-update.mjs';
import {MAX_DELTA_PACKAGES} from './installer-payload.mjs';

const VERSION_DIR=/^v(\d+\.\d+\.\d+)$/;
const sha256=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');

// Retain ONLY the single active release directory on the download host and at most
// maxPatches (default 10) newest incremental update patches inside it.
// Verifies the active installer SHA-256 first before deleting anything.
export async function pruneRelayDownloads(downloadsRoot,{maxPatches=MAX_DELTA_PACKAGES,dryRun=false}={}){
 const root=await fs.realpath(downloadsRoot);
 const latestFile=path.join(root,'latest.json');
 const latest=JSON.parse(await fs.readFile(latestFile,'utf8'));
 const version=latest?.version;
 if(!/^\d+\.\d+\.\d+$/.test(version||'')||latest.file!==setupFileName(version)||!/^[a-f0-9]{64}$/.test(latest.sha256||'')){
  throw Error('下载站 latest.json 无效，停止清理');
 }
 const activeDirName='v'+version;
 const activeDir=path.join(root,activeDirName);
 const setupPath=path.join(activeDir,latest.file);
 const setupStat=await fs.lstat(setupPath);
 if(!setupStat.isFile()||setupStat.isSymbolicLink()||setupStat.size!==latest.bytes)throw Error('当前完整安装包大小不匹配，停止清理');
 const setupBytes=await fs.readFile(setupPath);
 if(sha256(setupBytes)!==latest.sha256)throw Error('当前完整安装包校验失败，停止清理');

 const cap=Math.max(1,Math.min(MAX_DELTA_PACKAGES,maxPatches));
 const rawPatches=Array.isArray(latest.incrementalPackages)?latest.incrementalPackages:(latest.incremental?[latest.incremental]:[]);
 const validPatches=rawPatches.filter(p=>p&&/^\d+\.\d+\.\d+$/.test(p.from)&&compareVersions(p.from,version)<0&&p.file===deltaFileName(p.from,version));
 const dedup=new Map();
 for(const p of validPatches)if(!dedup.has(p.from))dedup.set(p.from,p);
 const keptPatches=[...dedup.values()].sort((a,b)=>compareVersions(b.from,a.from)).slice(0,cap);
 const keptPatchFiles=new Set(keptPatches.map(p=>p.file));

 // Update latest.json and Delta.json if more than cap patches were listed
 const latestChanged=rawPatches.length!==keptPatches.length;
 if(latestChanged&&!dryRun){
  const nextLatest={...latest,incremental:keptPatches[0]||null,incrementalPackages:keptPatches};
  await fs.writeFile(latestFile,JSON.stringify(nextLatest,null,2)+'\n');
 }
 const deltaFile=path.join(activeDir,deltaManifestName(version));
 const deltaRaw=await fs.readFile(deltaFile,'utf8').catch(e=>{if(e.code==='ENOENT')return null;throw e;});
 if(deltaRaw&&keptPatches.length){
  const parsed=parseDeltaManifest(deltaRaw,{version});
  const trimmed=parsed.packages.filter(p=>keptPatchFiles.has(p.file)).sort((a,b)=>compareVersions(b.from,a.from)).slice(0,cap);
  if(trimmed.length!==parsed.packages.length&&!dryRun){
   await fs.writeFile(deltaFile,JSON.stringify({schema:1,version,packages:trimmed},null,2)+'\n');
  }
 }

 const removedDirs=[],removedPatches=[];
 // 1. Remove superseded old release version directories (vX.Y.Z !== v<active>)
 for(const entry of await fs.readdir(root,{withFileTypes:true})){
  if(!entry.isDirectory()||entry.isSymbolicLink()||entry.name===activeDirName||!VERSION_DIR.test(entry.name))continue;
  if(!dryRun)await fs.rm(path.join(root,entry.name),{recursive:true,force:true});
  removedDirs.push(entry.name);
 }
 // 2. Inside the active version directory, remove any incremental patch beyond the newest cap
 const patchPrefix=`RiftBuddy-${version}-From-`;
 for(const entry of await fs.readdir(activeDir,{withFileTypes:true})){
  if(!entry.isFile()||entry.isSymbolicLink())continue;
  if(!entry.name.startsWith(patchPrefix)||!entry.name.endsWith('-Update.exe'))continue;
  const from=entry.name.slice(patchPrefix.length,-'-Update.exe'.length);
  if(!/^\d+\.\d+\.\d+$/.test(from)||keptPatchFiles.has(entry.name))continue;
  if(!dryRun)await fs.unlink(path.join(activeDir,entry.name));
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
