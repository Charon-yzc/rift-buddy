import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {gzip,gunzip} from 'node:zlib';
import {promisify} from 'node:util';
import {atomicJSON,validSnapshot} from './data.mjs';
import {hasCurrentCombatStats} from './champion-stats.mjs';
import {validRankingReference} from '../src/core/rankings.mjs';
import {validReference,validHexReference,compareBuildPatches} from '../src/core/builds.mjs';
import {buildSourceKey,BUILD_REGIONS,BUILD_TIERS} from '../src/core/build-source.mjs';
import {rankingKey} from '../src/core/rankings.mjs';
import {validPatchNotes} from '../src/core/patch-notes.mjs';
import {projectGenerationBundle,validateGenerationBundle} from './data-generation.mjs';

export const SERVER_DATA_FILES=Object.freeze(['game','rankings','builds','hex-builds']);
const zip=promisify(gzip),unzip=promisify(gunzip),hashPattern=/^[a-f0-9]{64}$/;
const releasePattern=/^\d+\.\d+\.\d+-[a-f0-9]{16}$/;
const manifestLimit=64*1024,packedLimit=16*1024*1024,rawLimit=32*1024*1024;
const json=value=>Buffer.from(JSON.stringify(value));
export const dataHash=bytes=>createHash('sha256').update(bytes).digest('hex');

const propIsEnum=Object.prototype.propertyIsEnumerable;
const isJsonOmitted=v=>v===undefined||typeof v==='function'||typeof v==='symbol';
const isJsonNullScalar=v=>v===null||typeof v==='number'&&!Number.isFinite(v);
const isStoreIgnoredKey=k=>k==='fetchedAt'||k==='checkedAt'||k==='contentCheckedAt';

// A successful recheck is recorded separately. It must not create new copies
// merely because a local fetch timestamp changed.
export function contentEqual(left,right){
 if(typeof left==='bigint'||typeof right==='bigint'){JSON.stringify(left);JSON.stringify(right);}
 const leftOmitted=isJsonOmitted(left),rightOmitted=isJsonOmitted(right);
 if(leftOmitted||rightOmitted)return leftOmitted&&rightOmitted;
 let protoClean=true;
 for(const _ in Object.prototype){protoClean=false;break;}
 function equalNode(a,b,pathState){
  if(typeof a==='bigint'||typeof b==='bigint'){JSON.stringify(a);JSON.stringify(b);}
  if(a===b)return true;
  if(a===null||typeof a!=='object'||b===null||typeof b!=='object'){
   return isJsonNullScalar(a)&&isJsonNullScalar(b);
  }
  const arrA=Array.isArray(a);
  if(arrA!==Array.isArray(b))return false;
  if(arrA){
   const len=a.length;
   if(len!==b.length)return false;
   const nextState=pathState===1?2:0;
   for(let i=0;i<len;i++){
    const ia=a[i],ib=b[i];
    if(!equalNode(isJsonOmitted(ia)?null:ia,isJsonOmitted(ib)?null:ib,nextState))return false;
   }
   return true;
  }
  const skipObsA=pathState===3&&a.schema===1&&a.normalizer===1;
  const skipObsB=pathState===3&&b.schema===1&&b.normalizer===1;
  const plainA=protoClean&&Object.getPrototypeOf(a)===Object.prototype;
  const plainB=protoClean&&Object.getPrototypeOf(b)===Object.prototype;
  let countB=0;
  for(const k in b){
   if(!plainB&&!Object.hasOwn(b,k))continue;
   if(isStoreIgnoredKey(k)||skipObsB&&k==='observedAt'||isJsonOmitted(b[k]))continue;
   countB++;
  }
  let countA=0;
  for(const k in a){
   if(!plainA&&!Object.hasOwn(a,k))continue;
   if(isStoreIgnoredKey(k)||skipObsA&&k==='observedAt')continue;
   const va=a[k];
   if(isJsonOmitted(va))continue;
   if(++countA>countB||skipObsB&&k==='observedAt'||!propIsEnum.call(b,k))return false;
   const vb=b[k];
   if(isJsonOmitted(vb))return false;
   const nextState=k==='champions'?1:pathState===2&&k==='mechanicSource'?3:0;
   if(!equalNode(va,vb,nextState))return false;
  }
  return countA===countB;
 }
 return equalNode(left,right,0);
}
export function validateServerGame(game){
 if(game?.patchNotes!==undefined&&!validPatchNotes(game.patchNotes,game))throw Error('版本改动资料无效');
 if(!validSnapshot(game)||game.contentRevision<7||game.augmentError||!game.augments.length||!game.sources.augmentDescriptions||!game.champions.every(c=>hasCurrentCombatStats(c,game.patch)))throw Error('基础资料不完整');
 return true;
}
export function validateServerData(bundle,{generation}={}){
 const game=bundle?.game;validateServerGame(game);
 const heroes=new Map(game.champions.map(c=>[c.id,c]));
 for(const name of SERVER_DATA_FILES.slice(1)){
  const entries=bundle[name]?.entries;
  if(bundle[name]?.schema!==(name==='builds'?2:1)||!entries||typeof entries!=='object'||Array.isArray(entries)||!Object.keys(entries).length)throw Error(name+' 缺少有效资料');
  for(const [key,ref] of Object.entries(entries)){
   let valid=false;
   if(name==='rankings')valid=key===ref?.key&&validRankingReference(ref,game);
   if(name==='builds'){
    const hero=heroes.get(ref?.champion);
    valid=hero&&validReference(ref,hero,ref.role,game,{allowOlder:true})&&key===buildSourceKey(hero.id,ref.role,ref,ref.patch)&&ref.scope===undefined&&ref.opponent===undefined;
   }
   if(name==='hex-builds')valid=heroes.has(key)&&validHexReference(ref,heroes.get(key),game,{allowOlder:true});
   if(!valid)throw Error(name+' 含有不匹配或无效的资料');
  }
 }
 if(generation!==undefined){
  const {recipe,coverage}=generation;
  if(!coverage)throw Error('候选资料缺少覆盖率');
  validateGenerationBundle(projectGenerationBundle(bundle,recipe,{coverage}),recipe,{coverage});
 }else for(const region of BUILD_REGIONS)for(const tier of BUILD_TIERS)if(!bundle.rankings.entries[rankingKey(game.patch,{region:region.id,tier:tier.id})])throw Error('排行榜尚未覆盖全部来源筛选');
 return true;
}
async function readBounded(file,limit){
 const entry=await fs.lstat(file);
 if(!entry.isFile())throw Error('资料路径必须是普通文件');
 const flags=process.platform==='win32'?'r':fs.constants.O_RDONLY|(fs.constants.O_NONBLOCK||0)|(fs.constants.O_NOFOLLOW||0);
 const handle=await fs.open(file,flags);
 try{
  const stat=await handle.stat();
  if(!stat.isFile()||stat.size>limit)throw Error('资料文件超限');
  if(stat.dev!==entry.dev||stat.ino!==entry.ino)throw Error('资料文件在读取时发生变化');
  // Read the same inode we sized. One extra byte detects growth during the read.
  const bytes=Buffer.allocUnsafe(stat.size+1);
  let length=0;
  while(length<bytes.length){
   const {bytesRead}=await handle.read(bytes,length,bytes.length-length,length);
   if(!bytesRead)break;
   length+=bytesRead;
  }
  if(length!==stat.size)throw Error('资料文件在读取时发生变化');
  return bytes.subarray(0,length);
 }finally{await handle.close();}
}
async function readCurrentPointer(root){
 let pointer;try{pointer=JSON.parse(await readBounded(path.join(root,'current.json'),manifestLimit));}
 catch(error){if(error.code==='ENOENT')return null;throw error;}
 if(pointer?.schema!==1||typeof pointer.release!=='string'||!releasePattern.test(pointer.release)||typeof pointer.manifestSha256!=='string'||!hashPattern.test(pointer.manifestSha256))throw Error('资料指针无效');
 return pointer;
}
const samePointer=(left,right)=>left?.release===right?.release&&left?.manifestSha256===right?.manifestSha256;
async function readReleaseManifest(dir,pointer){
 const bytes=await readBounded(path.join(dir,'manifest.json'),manifestLimit);
 if(dataHash(bytes)!==pointer.manifestSha256)throw Error('资料清单校验失败');
 const manifest=JSON.parse(bytes);
 if(manifest.schema!==1||manifest.release!==pointer.release||!manifest.files||Object.keys(manifest.files).length!==4)throw Error('资料清单格式无效');
 return manifest;
}
async function readReleaseFile(dir,name,file){
 if(file?.file!==name+'.json.gz'||!hashPattern.test(file.sha256||'')||!hashPattern.test(file.rawSha256||'')||!Number.isSafeInteger(file.bytes)||file.bytes<=0||file.bytes>packedLimit||!Number.isSafeInteger(file.rawBytes)||file.rawBytes<=0||file.rawBytes>rawLimit)throw Error('资料文件清单无效');
 const packed=await readBounded(path.join(dir,file.file),packedLimit);
 if(packed.length!==file.bytes||dataHash(packed)!==file.sha256)throw Error('资料压缩文件校验失败');
 return packed;
}
function validateReleaseBundle(manifest,bundle){
 validateServerData(bundle,{generation:manifest.generation});
 if(manifest.version!==bundle.game.version||manifest.patch!==bundle.game.patch)throw Error('资料版本不匹配');
}
async function loadRelease(root,pointer){
 const dir=path.join(root,'releases',pointer.release),manifest=await readReleaseManifest(dir,pointer);
 const loaded=await Promise.all(SERVER_DATA_FILES.map(async name=>{
  const file=manifest.files[name],packed=await readReleaseFile(dir,name,file);
  const raw=await unzip(packed,{maxOutputLength:rawLimit});
  if(raw.length!==file.rawBytes||dataHash(raw)!==file.rawSha256)throw Error('资料内容校验失败');
  return JSON.parse(raw);
 }));
 const bundle={};
 for(let i=0;i<SERVER_DATA_FILES.length;i++)bundle[SERVER_DATA_FILES[i]]=loaded[i];
 validateReleaseBundle(manifest,bundle);
 return {pointer,manifest,bundle};
}
export async function loadServerData(root){
 const pointer=await readCurrentPointer(root);
 return pointer?loadRelease(root,pointer):null;
}
async function storageBytes(root){
 let total=0;for(const entry of await fs.readdir(root,{withFileTypes:true}).catch(error=>{if(error.code==='ENOENT')return [];throw error;})){
  const file=path.join(root,entry.name);if(entry.isDirectory())total+=await storageBytes(file);else if(entry.isFile())total+=(await fs.stat(file)).size;
 }return total;
}
// Collection and pruning share the service's flock. Only generated directories
// are removable; symlinks and unrecognized maintenance files are left alone.
export async function pruneServerData(root,{expectedRelease,current}={}){
 const validated=current??await loadServerData(root);if(!validated)return null;
 const active=current?await readCurrentPointer(root):validated.pointer;
 if(!samePointer(active,validated.pointer)||expectedRelease!==undefined&&active.release!==expectedRelease)throw Error('已有另一轮资料更新完成，本轮不清理');
 const folder=path.join(await fs.realpath(root),'releases'),stat=await fs.lstat(folder);
 if(!stat.isDirectory()||stat.isSymbolicLink())throw Error('候选资料目录无效');
 const entries=await fs.readdir(folder,{withFileTypes:true});
 if(!entries.some(entry=>entry.name===active.release&&entry.isDirectory()&&!entry.isSymbolicLink()))throw Error('当前资料目录无效');
 // A cached bundle proves what was validated earlier. Bind it to the files
 // still on disk before removing a fallback, without inflating them again.
 if(current){
  const dir=path.join(folder,active.release),manifest=await readReleaseManifest(dir,active);
  for(const name of SERVER_DATA_FILES)await readReleaseFile(dir,name,manifest.files[name]);
 }
 const latest=await readCurrentPointer(root);
 if(!samePointer(latest,active))throw Error('已有另一轮资料更新完成，本轮不清理');
 const pointer={schema:1,release:active.release,manifestSha256:active.manifestSha256};
 if(Object.hasOwn(latest,'previousRelease'))await atomicJSON(path.join(root,'current.json'),pointer);
 const removed=[];
 for(const entry of entries){
  if(entry.name===pointer.release||!entry.isDirectory()||entry.isSymbolicLink()||!releasePattern.test(entry.name)&&!/^\.staging-[A-Za-z0-9]{6}$/.test(entry.name))continue;
  await fs.rm(path.join(folder,entry.name),{recursive:true});removed.push(entry.name);
 }
 return {...validated,pointer,removed};
}
export async function stageServerData(root,bundle,{expectedRelease,maxBytes=512*1024*1024,clock=()=>new Date().toISOString(),generation}={}){
 validateServerData(bundle,{generation});
 let current=await loadServerData(root);
 if(expectedRelease!==undefined&&(current?.pointer.release||null)!==expectedRelease)throw Error('已有另一轮资料更新完成，本轮不覆盖');
 if(current){
  const next=bundle.game.version.split('.').map(Number),prior=current.bundle.game.version.split('.').map(Number);
  const order=next[0]-prior[0]||next[1]-prior[1]||next[2]-prior[2];
  if(order<0||compareBuildPatches(bundle.game.patch,current.bundle.game.patch)<0)throw Error('拒绝资料版本回退');
  current=await pruneServerData(root,{expectedRelease:current.pointer.release,current});
  if(contentEqual(bundle,current.bundle)&&contentEqual(generation,current.manifest.generation))return {...current,changed:false};
 }
 const rawByName={};
 for(const name of SERVER_DATA_FILES){
  const raw=json(bundle[name]);if(raw.length>rawLimit)throw Error('资料内容超限');
  rawByName[name]=raw;
 }
 const zipped=await Promise.all(SERVER_DATA_FILES.map(async name=>{
  const raw=rawByName[name],packed=await zip(raw);
  if(packed.length>packedLimit)throw Error('压缩资料超限');
  return {
   name,
   packed,
   entry:{file:name+'.json.gz',bytes:packed.length,sha256:dataHash(packed),rawBytes:raw.length,rawSha256:dataHash(raw)},
   stored:JSON.parse(raw),
  };
 }));
 const files={},packedFiles={},storedBundle={};
 for(let i=0;i<zipped.length;i++){
  const item=zipped[i];
  files[item.name]=item.entry;
  packedFiles[item.name]=item.packed;
  storedBundle[item.name]=item.stored;
 }
 const release=bundle.game.version+'-'+dataHash(json(generation?{files,generation}:files)).slice(0,16);
 const manifest={schema:1,release,version:bundle.game.version,patch:bundle.game.patch,createdAt:clock(),status:'candidate-needs-release-review',files,...(generation?{generation}:{})};
 const manifestBytes=json(manifest),pointer={schema:1,release,manifestSha256:dataHash(manifestBytes)};
 const folder=path.join(root,'releases');await fs.mkdir(folder,{recursive:true});
 const existing=await readBounded(path.join(folder,release,'manifest.json'),manifestLimit).catch(error=>{if(error.code==='ENOENT')return null;throw error;});
 let saved;
 if(existing){
  pointer.manifestSha256=dataHash(existing);saved=await loadRelease(root,pointer);
  if(!contentEqual(saved.bundle,bundle)||!contentEqual(saved.manifest.generation,generation))throw Error('既有资料版本不匹配');
 }else{
  const extra=Object.values(packedFiles).reduce((sum,bytes)=>sum+bytes.length,0)+manifestBytes.length+manifestLimit;
  if(await storageBytes(root)+extra>maxBytes)throw Error('资料存储达到上限，保留当前有效资料');
  const temporary=await fs.mkdtemp(path.join(folder,'.staging-'));
  try{
   for(const name of SERVER_DATA_FILES)await fs.writeFile(path.join(temporary,files[name].file),packedFiles[name],{flag:'wx'});
   await fs.writeFile(path.join(temporary,'manifest.json'),manifestBytes,{flag:'wx'});
   // The packed hashes bind the saved files to the serialized bundle above.
   const storedManifest=await readReleaseManifest(temporary,pointer);
   for(const name of SERVER_DATA_FILES)await readReleaseFile(temporary,name,storedManifest.files[name]);
   validateReleaseBundle(storedManifest,storedBundle);
   await fs.rename(temporary,path.join(folder,release));
   saved={pointer,manifest:storedManifest,bundle:storedBundle};
  }catch(error){await fs.rm(temporary,{recursive:true,force:true});throw error;}
 }
 // Recheck the pointer after the slow compression / file writes.
 const latest=await readCurrentPointer(root);
 if(!samePointer(latest,current?.pointer))throw Error('已有另一轮资料更新完成，本轮不覆盖');
 await atomicJSON(path.join(root,'current.json'),pointer);
 return {...await pruneServerData(root,{expectedRelease:release,current:saved}),changed:true};
}
