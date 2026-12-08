import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {parseDeltaManifest,compareVersions,deltaFileName} from '../src/core/app-update.mjs';
import {INSTALL_MANIFEST,payloadPath,validateInstallManifest,installManifestText} from '../src/core/install-manifest.mjs';
export {INSTALL_MANIFEST,payloadPath,validateInstallManifest,installManifestText};
export const MAX_DELTA_PACKAGES=10;
export const manifestHash=value=>crypto.createHash('sha256').update(installManifestText(value)).digest('hex');
export function appendDeltaPackage(previous,entry,version,{maxPackages=MAX_DELTA_PACKAGES}={}){
 const release={version},packages=previous?parseDeltaManifest(previous,release).packages:[];
 // Validate the incoming entry first (rejects malformed paths, invalid hashes, or from >= version).
 parseDeltaManifest(JSON.stringify({schema:1,version,packages:[entry]}),release);
 if(packages.some(item=>item.from===entry.from))throw Error('增量更新来源版本重复');
 const cap=Math.max(1,Math.min(MAX_DELTA_PACKAGES,maxPackages));
 const combined=[...packages,entry];
 let kept=combined;
 if(combined.length>cap){
  const drop=new Set([...combined].sort((a,b)=>compareVersions(a.from,b.from)).slice(0,combined.length-cap).map(item=>item.from));
  kept=combined.filter(item=>!drop.has(item.from));
 }
 return parseDeltaManifest(JSON.stringify({schema:1,version,packages:kept}),release);
}
export async function pruneDeltaFiles(directory,manifest){
 const keep=new Set((manifest?.packages||[]).map(item=>item.file));
 const prefix=`RiftBuddy-${manifest?.version}-From-`,removed=[];
 for(const entry of await fs.readdir(directory,{withFileTypes:true}).catch(e=>{if(e.code==='ENOENT')return [];throw e;})){
  if(!entry.isFile()||entry.isSymbolicLink())continue;
  if(!entry.name.startsWith(prefix)||!entry.name.endsWith('-Update.exe'))continue;
  const from=entry.name.slice(prefix.length,-'-Update.exe'.length);
  if(!/^\d+\.\d+\.\d+$/.test(from)||entry.name!==deltaFileName(from,manifest.version)||keep.has(entry.name))continue;
  await fs.unlink(path.join(directory,entry.name));
  removed.push(entry.name);
 }
 return removed;
}
export async function payloadManifest(directory,currentVersion){
 const entries=[];
 async function walk(root){for(const entry of await fs.readdir(root,{withFileTypes:true})){
  if(entry.isSymbolicLink())throw Error('安装文件不能是符号链接');const file=path.join(root,entry.name);
  if(entry.isDirectory())await walk(file);else{const name=path.relative(directory,file).split(path.sep).join('/');if(name===INSTALL_MANIFEST||name==='卸载开黑搭子.exe')continue;entries.push({name:payloadPath(name),file});}
 }}
 await walk(directory);
 entries.sort((a,b)=>a.name.localeCompare(b.name,'en'));
 const files=new Array(entries.length);let next=0,firstError=null;
 await Promise.all(Array.from({length:Math.min(4,entries.length)},async()=>{
  while(!firstError&&next<entries.length){
   const idx=next++,{name,file}=entries[idx];
   let handle=null;
   try{
    const hash=crypto.createHash('sha256');handle=await fs.open(file,'r');let bytes=0;
    for await(const chunk of handle.createReadStream({highWaterMark:1024*1024})){if(firstError)break;bytes+=chunk.length;hash.update(chunk);}
    if(!firstError)files[idx]={name,bytes,sha256:hash.digest('hex')};
   }catch(error){
    firstError??=error;
    break;
   }finally{if(handle)await handle.close().catch(()=>{});}
  }
 }));
 if(firstError)throw firstError;
 return validateInstallManifest({schema:1,appId:'rift-buddy',version:currentVersion,files});
}
const BASE_DIR_PATTERN=/^v(\d+\.\d+\.\d+)$/;
export async function listRecentBaseVersions(basesRoot,targetVersion,{maxBases=MAX_DELTA_PACKAGES}={}){
 const cap=Math.max(1,Math.min(MAX_DELTA_PACKAGES,maxBases));
 const entries=await fs.readdir(basesRoot,{withFileTypes:true}).catch(e=>{if(e.code==='ENOENT')return [];throw e;});
 const found=[];
 for(const entry of entries){
  if(!entry.isDirectory()||entry.isSymbolicLink())continue;
  const match=entry.name.match(BASE_DIR_PATTERN);
  if(!match)continue;
  const version=match[1];
  if(targetVersion&&compareVersions(version,targetVersion)>=0)continue;
  const directory=path.join(basesRoot,entry.name),manifestFile=path.join(directory,INSTALL_MANIFEST);
  try{
   const stat=await fs.lstat(manifestFile);
   if(!stat.isFile()||stat.isSymbolicLink())continue;
   const parsed=validateInstallManifest(JSON.parse(await fs.readFile(manifestFile,'utf8')));
   if(parsed.version!==version)continue;
   found.push({version,directory,manifestFile,manifest:parsed});
  }catch{}
 }
 return found.sort((a,b)=>compareVersions(b.version,a.version)).slice(0,cap);
}
export async function archiveReleaseBase(sourceDir,version,{basesRoot,maxBases=MAX_DELTA_PACKAGES+1}={}){
 if(!/^\d+\.\d+\.\d+$/.test(version||''))throw Error('存档版本号无效');
 const manifestFile=path.join(sourceDir,INSTALL_MANIFEST);
 const manifest=validateInstallManifest(JSON.parse(await fs.readFile(manifestFile,'utf8')));
 if(manifest.version!==version)throw Error('存档目录清单版本不匹配');
 const computed=await payloadManifest(sourceDir,version);
 if(manifestHash(computed)!==manifestHash(manifest))throw Error('存档目录文件与清单不一致');
 await fs.mkdir(basesRoot,{recursive:true});
 const targetDir=path.join(basesRoot,'v'+version);
 const existing=await fs.readFile(path.join(targetDir,INSTALL_MANIFEST),'utf8').catch(e=>{if(e.code==='ENOENT')return null;throw e;});
 if(!existing||manifestHash(validateInstallManifest(JSON.parse(existing)))!==manifestHash(manifest)){
  const stageDir=path.join(basesRoot,`.staging-v${version}-${crypto.randomBytes(4).toString('hex')}`);
  try{
   await fs.cp(sourceDir,stageDir,{recursive:true,verbatimSymlinks:false});
   await fs.rm(targetDir,{recursive:true,force:true});
   await fs.rename(stageDir,targetDir);
  }catch(error){
   await fs.rm(stageDir,{recursive:true,force:true}).catch(()=>{});
   throw error;
  }
 }
 // Retain current version + up to 10 most recent older versions (11 total) so batch delta generation covers 10 prior versions.
 const cap=Math.max(1,Math.min(MAX_DELTA_PACKAGES+1,maxBases));
 const allDirs=[];
 for(const entry of await fs.readdir(basesRoot,{withFileTypes:true})){
  if(!entry.isDirectory()||entry.isSymbolicLink())continue;
  const match=entry.name.match(BASE_DIR_PATTERN);
  if(match)allDirs.push({name:entry.name,version:match[1]});
 }
 allDirs.sort((a,b)=>compareVersions(b.version,a.version));
 const kept=allDirs.slice(0,cap),removed=[];
 for(const old of allDirs.slice(cap)){
  await fs.rm(path.join(basesRoot,old.name),{recursive:true,force:true});
  removed.push(old.version);
 }
 return {version,directory:targetDir,keptVersions:kept.map(x=>x.version),removedVersions:removed};
}
export function deltaPayload(base,target){
 validateInstallManifest(base);validateInstallManifest(target);
 const old=new Map(base.files.map(row=>[row.name,row]));
 const unchanged=target.files.filter(row=>old.get(row.name)?.sha256===row.sha256&&old.get(row.name)?.bytes===row.bytes);
 const reused=new Set(unchanged.map(row=>row.name));
 return {baseVersion:base.version,baseManifestSha256:manifestHash(base),changed:target.files.filter(row=>!reused.has(row.name)),unchanged,removed:base.files.filter(row=>!target.files.some(next=>next.name===row.name)).map(row=>row.name),reusedBytes:unchanged.reduce((sum,row)=>sum+row.bytes,0)};
}
