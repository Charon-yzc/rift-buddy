import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {spawn} from 'node:child_process';
import {installerScript} from './installer-script.mjs';
import {deltaPayload,validateInstallManifest,INSTALL_MANIFEST,manifestHash,payloadManifest,appendDeltaPackage,pruneDeltaFiles,listRecentBaseVersions,MAX_DELTA_PACKAGES} from './installer-payload.mjs';
import {deltaFileName,deltaManifestName,checksumFileName} from '../src/core/app-update.mjs';
import {binaryPatches} from './binary-patch.mjs';

const baseArg=process.argv.find(arg=>arg.startsWith('--base='));
const basesDirArg=process.argv.find(arg=>arg.startsWith('--bases-dir='));
const recentMode=process.argv.includes('--recent')||!!basesDirArg;
if(!baseArg&&!recentMode)throw Error('指定 --base=上一版本安装清单路径，或使用 --recent 自动为最近 10 个旧版本批量生成补丁');

const latest=JSON.parse(await fs.readFile('release/installer-latest.json','utf8')),bundle=JSON.parse(await fs.readFile('release/latest.json','utf8'));
const target=validateInstallManifest(JSON.parse(await fs.readFile(path.join(bundle.directory,INSTALL_MANIFEST),'utf8')));
if(latest.version!==target.version||bundle.archiveSha256!==latest.archiveSha256)throw Error('先生成并核验完整新版安装包');
if(manifestHash(await payloadManifest(bundle.directory,target.version))!==manifestHash(target))throw Error('完整新版文件与安装清单不符，请重新打包');

async function buildSingleDelta({baseFile,baseDirectory}){
 const base=validateInstallManifest(JSON.parse(await fs.readFile(baseFile,'utf8')));
 if(base.version===target.version)throw Error('来源版本不能与当前版本相同');
 const delta=deltaPayload(base,target);
 const blocks=baseDirectory?await binaryPatches(path.resolve(baseDirectory),bundle.directory,base,target,delta.changed):{descriptor:{schema:1,files:[]},patched:new Set(),reusedBytes:0};
 if(!(delta.reusedBytes+blocks.reusedBytes)||delta.changed.reduce((sum,row)=>sum+row.bytes,0)-blocks.reusedBytes>target.files.reduce((sum,row)=>sum+row.bytes,0)*.9)throw Error('本轮变化过大，完整安装包更适合');
 const output=path.join(path.dirname(latest.output),deltaFileName(base.version,target.version));
 if(await fs.stat(output).then(()=>true,()=>false))throw Error('增量安装包已存在');
 const script=path.resolve('.local',`installer-delta-${base.version}-${target.version}.nsi`),lifecycle=path.resolve('.local',`installer-lifecycle-${target.version}.ps1`);
 const blockPatch=blocks.patched.size?path.resolve('.local',`installer-blocks-${base.version}-${target.version}.json`):'';
 if(blockPatch)await fs.writeFile(blockPatch,JSON.stringify(blocks.descriptor));
 await fs.writeFile(script,installerScript({version:target.version,directory:bundle.directory,output,icon:path.resolve('assets/icon.ico'),files:target.files.map(row=>row.name).concat(INSTALL_MANIFEST),payloadFiles:delta.changed.filter(row=>!blocks.patched.has(row.name)).map(row=>row.name).concat(INSTALL_MANIFEST),baseManifest:baseFile,blockPatch,lifecycle}));
 await new Promise((resolve,reject)=>{const child=spawn(process.env.RIFT_BUDDY_MAKENSIS||'makensis.exe',['/NOCONFIG','/INPUTCHARSET','UTF8',script],{stdio:'inherit',windowsHide:true});child.once('error',reject);child.once('exit',code=>code===0?resolve():reject(Error('增量安装包生成失败')));});
 const bytes=await fs.readFile(output);if(bytes.length>90*1024*1024)throw Error('增量包超过国内镜像单文件限制，请使用完整包');
 const entry={from:base.version,baseManifestSha256:delta.baseManifestSha256,file:path.basename(output),bytes:bytes.length,sha256:crypto.createHash('sha256').update(bytes).digest('hex')};
 const manifestFile=path.join(path.dirname(output),deltaManifestName(target.version));
 const previous=await fs.readFile(manifestFile,'utf8').catch(error=>{if(error.code==='ENOENT')return null;throw error;});
 const manifest=appendDeltaPackage(previous,entry,target.version);
 for(const retained of manifest.packages){
  const retainedBytes=await fs.readFile(path.join(path.dirname(output),retained.file));
  if(retainedBytes.length!==retained.bytes||crypto.createHash('sha256').update(retainedBytes).digest('hex')!==retained.sha256)throw Error('已有增量包与清单不符，拒绝覆盖发布清单');
 }
 // This manifest is the final asset: publication must upload it after the package.
 await fs.writeFile(manifestFile,JSON.stringify(manifest,null,2)+'\n');
 const pruned=await pruneDeltaFiles(path.dirname(output),manifest);
 const manifestSha=crypto.createHash('sha256').update(await fs.readFile(manifestFile)).digest('hex');
 const checksumFile=path.resolve('release',checksumFileName(target.version)),lines=(await fs.readFile(checksumFile,'utf8')).split('\n').filter(line=>line&&!line.endsWith(entry.file)&&!line.endsWith(path.basename(manifestFile))&&!pruned.some(name=>line.endsWith('  '+name)));
 await fs.writeFile(checksumFile,[...lines,`${entry.sha256}  ${entry.file}`,`${manifestSha}  ${path.basename(manifestFile)}`,''].join('\n'));
 return {output,manifestFile,...entry,prunedPatches:pruned,reusedBytes:delta.reusedBytes+blocks.reusedBytes,blockPatchedFiles:blocks.patched.size,changedFiles:delta.changed.length,removedFiles:delta.removed};
}

if(recentMode){
 const basesRoot=path.resolve(basesDirArg?basesDirArg.slice(12):'release/bases');
 const bases=await listRecentBaseVersions(basesRoot,target.version,{maxBases:MAX_DELTA_PACKAGES});
 const built=[],skipped=[];
 for(const item of bases){
  try{
   built.push(await buildSingleDelta({baseFile:item.manifestFile,baseDirectory:item.directory}));
  }catch(error){
   skipped.push({from:item.version,reason:error.message});
  }
 }
 console.log(JSON.stringify({mode:'recent',targetVersion:target.version,basesRoot,considered:bases.map(b=>b.version),builtCount:built.length,built,skipped},null,2));
}else{
 const baseFile=path.resolve(baseArg.slice(7));
 const baseDirectory=process.argv.find(arg=>arg.startsWith('--base-dir='))?.slice(11)||'';
 const result=await buildSingleDelta({baseFile,baseDirectory});
 console.log(JSON.stringify(result,null,2));
}
