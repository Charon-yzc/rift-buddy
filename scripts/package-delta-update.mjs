import fs from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {spawn} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {installerScript} from './installer-script.mjs';
import {deltaPayload,validateInstallManifest,installManifestText,INSTALL_MANIFEST,manifestHash,payloadManifest,appendDeltaPackage,pruneDeltaFiles,listRecentBaseVersions,MAX_DELTA_PACKAGES} from './installer-payload.mjs';
import {deltaFileName,deltaManifestName,checksumFileName,setupFileName,parseDeltaManifest,parseChecksumFile} from '../src/core/app-update.mjs';
import {signReleaseManifest} from '../services/app-update-signature.mjs';
import {releaseSigningKey} from './release-manifest-signing.mjs';
import {binaryPatches} from './binary-patch.mjs';

const digest=value=>crypto.createHash('sha256').update(value).digest('hex');
const optional=promise=>promise.catch(error=>{if(error.code==='ENOENT')return null;throw error;});

async function inspectInstaller(file){
 const stat=await optional(fs.lstat(file));
 if(!stat)return null;
 if(!stat.isFile()||stat.isSymbolicLink())throw Error('增量安装包位置不是普通文件');
 if(stat.size<64||stat.size>90*1024*1024)return null;
 const bytes=await fs.readFile(file);
 if(bytes.length!==stat.size||bytes.toString('ascii',0,2)!=='MZ')return null;
 const peOffset=bytes.readUInt32LE(0x3c);
 if(peOffset<64||!bytes.subarray(peOffset,peOffset+4).equals(Buffer.from([0x50,0x45,0,0])))return null;
 return {bytes:bytes.length,sha256:digest(bytes)};
}

async function compileInstaller(script){
 await new Promise((resolve,reject)=>{
  const child=spawn(process.env.RIFT_BUDDY_MAKENSIS||'makensis.exe',['/NOCONFIG','/INPUTCHARSET','UTF8',script],{stdio:'inherit',windowsHide:true});
  child.once('error',reject);
  child.once('exit',code=>code===0?resolve():reject(Error('增量安装包生成失败')));
 });
}

async function replaceAssets(assets,work){
 const replaced=[];
 try{
  for(const {staged,final} of assets){
   const backup=path.join(work,`backup-${replaced.length}`),stat=await optional(fs.lstat(final));
   if(stat){
    if(!stat.isFile()||stat.isSymbolicLink())throw Error('发布资产位置不是普通文件');
    await fs.copyFile(final,backup);
   }
   await fs.rename(staged,final);
   replaced.push({final,backup:stat?backup:null});
  }
 }catch(error){
  const rollbackErrors=[];
  for(const {final,backup} of replaced.reverse()){
   try{if(backup)await fs.rename(backup,final);else await fs.unlink(final);}catch(failure){rollbackErrors.push(failure);}
  }
  if(rollbackErrors.length)throw Object.assign(new AggregateError([error,...rollbackErrors],`发布资产恢复失败，请保留暂存目录 ${work}`),{keepStaging:true});
  throw error;
 }
}

export async function buildSingleDelta({baseFile,baseDirectory,bundle,latest,target,checksumFile,signingKey=null,compile=compileInstaller}){
 const base=validateInstallManifest(JSON.parse(await fs.readFile(baseFile,'utf8')));
 if(base.version===target.version)throw Error('来源版本不能与当前版本相同');
 const delta=deltaPayload(base,target),targetHash=manifestHash(target);
 const directory=path.resolve(path.dirname(latest.output)),file=deltaFileName(base.version,target.version);
 const output=path.join(directory,file),manifestFile=path.join(directory,deltaManifestName(target.version));
 const previous=await optional(fs.readFile(manifestFile,'utf8'));
 let oldManifest=null;
 if(previous){try{oldManifest=parseDeltaManifest(previous,target);}catch{}}
 const oldSums=await optional(fs.readFile(checksumFile,'utf8')),fullName=setupFileName(target.version);
 if(!/^[0-9a-f]{64}$/.test(latest.sha256||''))throw Error('完整安装包记录格式不正确');
 let fullSum;
 try{fullSum=parseChecksumFile(oldSums,fullName);}catch{}
 if(fullSum!==latest.sha256){
  const stat=await fs.lstat(latest.output);
  if(!stat.isFile()||stat.isSymbolicLink()||stat.size!==latest.bytes)throw Error('完整安装包与发布记录不一致');
  const hash=crypto.createHash('sha256');
  for await(const chunk of createReadStream(latest.output))hash.update(chunk);
  if(hash.digest('hex')!==latest.sha256)throw Error('完整安装包与发布记录不一致');
 }

 const packages=[];
 if(oldManifest&&(!oldManifest.targetManifestSha256||oldManifest.targetManifestSha256===targetHash)){
  for(const item of oldManifest.packages){
   const artifact=await inspectInstaller(path.join(directory,item.file));
   if(artifact?.sha256===item.sha256&&artifact.bytes===item.bytes)packages.push(item);
  }
 }
 const existing=packages.find(item=>item.from===base.version&&item.baseManifestSha256===delta.baseManifestSha256);
 const work=await fs.mkdtemp(path.join(directory,'.delta-stage-'));
 let keepStaging=false;
 try{
  let entry=existing,blocks={descriptor:{schema:1,files:[]},patched:new Set(),reusedBytes:0};
  const stagedInstaller=path.join(work,file);
  if(!entry){
   if(baseDirectory)blocks=await binaryPatches(path.resolve(baseDirectory),bundle.directory,base,target,delta.changed);
   if(!(delta.reusedBytes+blocks.reusedBytes)||delta.changed.reduce((sum,row)=>sum+row.bytes,0)-blocks.reusedBytes>target.files.reduce((sum,row)=>sum+row.bytes,0)*.9)throw Error('本轮变化过大，完整安装包更适合');
   const script=path.join(work,'delta.nsi'),lifecycle=path.join(work,'installer-lifecycle.ps1'),stagedBase=path.join(work,'base-install.json');
   const blockPatch=blocks.patched.size?path.join(work,'blocks.json'):'';
   if(blockPatch)await fs.writeFile(blockPatch,JSON.stringify(blocks.descriptor));
   await fs.writeFile(lifecycle,Buffer.concat([Buffer.from([0xef,0xbb,0xbf]),await fs.readFile(new URL('./installer-lifecycle.ps1',import.meta.url))]));
   await fs.writeFile(stagedBase,installManifestText(base));
   await fs.writeFile(script,installerScript({version:target.version,directory:bundle.directory,output:stagedInstaller,icon:path.resolve('assets/icon.ico'),files:target.files.map(row=>row.name).concat(INSTALL_MANIFEST),payloadFiles:delta.changed.filter(row=>!blocks.patched.has(row.name)).map(row=>row.name).concat(INSTALL_MANIFEST),baseManifest:stagedBase,blockPatch,lifecycle}));
   await compile(script,stagedInstaller);
   const artifact=await inspectInstaller(stagedInstaller);
   if(!artifact)throw Error('生成的增量包不完整或超过镜像单文件限制');
   entry={from:base.version,baseManifestSha256:delta.baseManifestSha256,file,...artifact};
  }
  const retained=packages.filter(item=>item.from!==base.version);
  const payload=retained.length?JSON.stringify({schema:1,version:target.version,packages:retained}):null;
  const next=existing?{schema:1,version:target.version,packages}:appendDeltaPackage(payload,entry,target.version);
  if(!next.packages.some(item=>item.from===base.version))throw Error('来源版本早于当前保留的增量基线');

  // Keep an existing signed manifest byte-for-byte when the assets still match.
  const reuseManifest=existing&&oldManifest.packages.length===packages.length&&
   (!signingKey||signReleaseManifest('delta',oldManifest,signingKey).signature===oldManifest.signature);
  if(!reuseManifest&&oldManifest?.signature&&!signingKey)throw Error('更新已有签名的增量清单需要配置发布签名私钥');
  next.targetManifestSha256=targetHash;
  const manifestText=reuseManifest?previous:JSON.stringify(signingKey?signReleaseManifest('delta',next,signingKey):next,null,2)+'\n';
  const manifest=parseDeltaManifest(manifestText,target);
  const name=path.basename(manifestFile),prefix=`RiftBuddy-${target.version}-From-`;
  const keptSums=(oldSums||'').split(/\r?\n/).filter(line=>{
   const asset=/^[0-9a-f]{64}\s{1,2}(\S+)$/.exec(line.trim())?.[1];
   if(!asset)return line.startsWith('#');
   return ![name,fullName].includes(asset)&&!(asset.startsWith(prefix)&&asset.endsWith('-Update.exe'));
  });
  const sums=[`${latest.sha256}  ${fullName}`,...keptSums,...manifest.packages.map(item=>`${item.sha256}  ${item.file}`),`${digest(manifestText)}  ${name}`,''].join('\n');
  const stagedManifest=path.join(work,name),stagedSums=path.join(work,path.basename(checksumFile));
  await fs.writeFile(stagedManifest,manifestText);
  await fs.writeFile(stagedSums,sums);
  const verifiedManifest=await fs.readFile(stagedManifest),verifiedSums=await fs.readFile(stagedSums,'utf8');
  if(parseChecksumFile(verifiedSums,name)!==digest(verifiedManifest))throw Error('暂存的增量清单校验不一致');
  for(const item of parseDeltaManifest(verifiedManifest.toString('utf8'),target).packages){
   const artifact=await inspectInstaller(!existing&&item.file===file?stagedInstaller:path.join(directory,item.file));
   if(artifact?.sha256!==item.sha256||artifact.bytes!==item.bytes||parseChecksumFile(verifiedSums,item.file)!==item.sha256)throw Error('暂存的增量包与清单不一致');
  }

  const assets=[];
  if(!existing)assets.push({staged:stagedInstaller,final:output});
  if(verifiedSums!==oldSums)assets.push({staged:stagedSums,final:checksumFile});
  if(manifestText!==previous)assets.push({staged:stagedManifest,final:manifestFile});
  // Rename complete assets on the same volume. The manifest is the last publication step.
  await replaceAssets(assets,work);
  const pruned=await pruneDeltaFiles(directory,manifest);
  return {output,manifestFile,...entry,reused:!!existing,prunedPatches:pruned,reusedBytes:delta.reusedBytes+blocks.reusedBytes,blockPatchedFiles:blocks.patched.size,changedFiles:delta.changed.length,removedFiles:delta.removed};
 }catch(error){keepStaging=!!error.keepStaging;throw error;}
 finally{if(!keepStaging&&path.dirname(work)===directory)await fs.rm(work,{recursive:true,force:true});}
}

async function main(){
 const baseArg=process.argv.find(arg=>arg.startsWith('--base='));
 const basesDirArg=process.argv.find(arg=>arg.startsWith('--bases-dir='));
 const recentMode=process.argv.includes('--recent')||!!basesDirArg;
 if(!baseArg&&!recentMode)throw Error('指定 --base=上一版本安装清单路径，或使用 --recent 自动为最近 10 个旧版本批量生成补丁');

 const latest=JSON.parse(await fs.readFile('release/installer-latest.json','utf8')),bundle=JSON.parse(await fs.readFile('release/latest.json','utf8'));
 const target=validateInstallManifest(JSON.parse(await fs.readFile(path.join(bundle.directory,INSTALL_MANIFEST),'utf8')));
 if(latest.version!==target.version||bundle.archiveSha256!==latest.archiveSha256)throw Error('先生成并核验完整新版安装包');
 if(manifestHash(await payloadManifest(bundle.directory,target.version))!==manifestHash(target))throw Error('完整新版文件与安装清单不符，请重新打包');
 const common={latest,bundle,target,checksumFile:path.resolve('release',checksumFileName(target.version)),signingKey:await releaseSigningKey()};
 if(recentMode){
  const basesRoot=path.resolve(basesDirArg?basesDirArg.slice(12):'release/bases');
  const bases=await listRecentBaseVersions(basesRoot,target.version,{maxBases:MAX_DELTA_PACKAGES});
  const built=[],skipped=[];
  for(const item of bases){
   try{built.push(await buildSingleDelta({...common,baseFile:item.manifestFile,baseDirectory:item.directory}));}
   catch(error){skipped.push({from:item.version,reason:error.message});}
  }
  console.log(JSON.stringify({mode:'recent',targetVersion:target.version,basesRoot,considered:bases.map(b=>b.version),builtCount:built.length,built,skipped},null,2));
 }else{
  const baseFile=path.resolve(baseArg.slice(7));
  const baseDirectory=process.argv.find(arg=>arg.startsWith('--base-dir='))?.slice(11)||'';
  console.log(JSON.stringify(await buildSingleDelta({...common,baseFile,baseDirectory}),null,2));
 }
}

if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)await main();
