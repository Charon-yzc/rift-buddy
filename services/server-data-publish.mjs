import fs from 'node:fs/promises';
import {renameSync,unlinkSync} from 'node:fs';
import path from 'node:path';
import {createPrivateKey,createPublicKey,sign,randomUUID} from 'node:crypto';
import {contentEqual,loadServerData} from './server-data-store.mjs';
import {DATA_FEED_NAMES,feedHash,verifyFeedEnvelope,validateFeedBundle,validateFeedManifest,validFeedPatch,decodeFeedFile} from './data-feed.mjs';
import {GENERATION_COVERAGE_KEYS,compareGenerationVersions,createGenerationCoverage,projectGenerationBundle,packGenerationBundle,generationRelease,validateGenerationRecipe,validateGenerationManifest,verifyGenerationEnvelope,decodeGenerationAssets} from './data-generation.mjs';

const signManifest=(manifest,key,keyId)=>{const payload=Buffer.from(JSON.stringify(manifest));return {keyId,payload:payload.toString('base64'),signature:sign(null,payload,key).toString('base64')};};
async function publishedFolder(folder){await fs.mkdir(folder,{recursive:true});const stat=await fs.lstat(folder);if(!stat.isDirectory()||stat.isSymbolicLink())throw Error('公开资料目录无效');await fs.chmod(folder,0o755);}
async function putAsset(folder,file,bytes){
 if(bytes.length!==file.bytes||feedHash(bytes)!==file.sha256)throw Error('发布源文件校验失败');
 const output=path.join(folder,file.file),stat=await fs.lstat(output).catch(error=>{if(error.code==='ENOENT')return null;throw error;});
 if(stat){
  if(!stat.isFile()||stat.size!==file.bytes||feedHash(await fs.readFile(output))!==file.sha256)throw Error('既有公开文件校验失败');
  return;
 }
 const temporary=output+'.'+randomUUID()+'.tmp';
 try{
  await fs.writeFile(temporary,bytes,{flag:'wx',mode:0o644});await fs.chmod(temporary,0o644);
  await fs.rename(temporary,output);
 }finally{await fs.unlink(temporary).catch(()=>{});}
}
async function commitManifests(entries,promote){
 const prepared=[],keep=new Set();let committed=0;
 try{
  // Prepare every replacement and rollback before changing any pointer.
  for(const {destination,envelope} of entries){
   const id=randomUUID(),item={destination,temporary:destination+'.'+id+'.tmp',backup:destination+'.'+id+'.rollback',existed:false};prepared.push(item);
   try{const stat=await fs.lstat(destination);if(!stat.isFile()||stat.isSymbolicLink())throw Error('公开清单文件无效');await fs.writeFile(item.backup,await fs.readFile(destination),{flag:'wx',mode:0o644});item.existed=true;}
   catch(error){if(error.code!=='ENOENT')throw error;}
   await fs.writeFile(item.temporary,JSON.stringify(envelope),{flag:'wx',mode:0o644});await fs.chmod(item.temporary,0o644);
  }
  // Each rename is atomic. Handled I/O failure rolls back earlier renames;
  // a process crash can still leave channels on different generations.
  // Each visible pointer references a complete set of verified assets.
  try{for(const item of prepared){promote(item.temporary,item.destination);committed++;}}
  catch(error){
   const failures=[];
   for(const item of prepared.slice(0,committed).reverse())try{if(item.existed)promote(item.backup,item.destination);else unlinkSync(item.destination);}catch(failure){if(item.existed)keep.add(item.backup);failures.push(failure);}
   if(failures.length)throw new AggregateError([error,...failures],'清单提交及恢复失败，已保留恢复文件和全部资产，停止清理');
   throw error;
  }
 }finally{for(const item of prepared)for(const filename of [item.temporary,item.backup])if(!keep.has(filename))await fs.unlink(filename).catch(()=>{});}
}
async function prepareGeneration(candidate,status,publicRoot,privateKey,keyId,keys,clock,{schema,minSequence=1}){
 const recipe=status.generationRecipe,game=candidate.bundle.game,started=Date.parse(status.startedAt);
 if(status.generationError||!recipe||recipe.baseSha256!==candidate.manifest.files.game.rawSha256||!Number.isFinite(started)||started<0||started>clock())throw Error('整套资料缺少完整采集记录');
 validateGenerationRecipe(recipe,game.patch);
 const totals={game:1,rankings:recipe.rankings.length,builds:recipe.builds.length,'hex-builds':recipe.hex.length};
 const datasets=status.datasets||{};
 const partial=status.state==='partial';
 const coverage=schema===3?(status.generationCoverage??(partial?null:createGenerationCoverage(recipe))):undefined;
 if(schema===3&&!coverage)throw Error('整套资料缺少覆盖率');
 if(candidate.manifest.generation&&!contentEqual(candidate.manifest.generation,{recipe,coverage}))throw Error('候选资料覆盖率与采集记录不符');
 // Hero offer observations are optional; their presence must not block the
 // four required datasets or let other/mislabeled datasets evade coverage.
 if(Object.keys(datasets).some(name=>!Object.hasOwn(totals,name)&&(!['hex-pools','patch-notes'].includes(name)||datasets[name]?.optional!==true)))throw Error('整套资料本轮采集未完整完成');
 for(const [name,total] of Object.entries(totals)){
  const d=datasets[name],checked=Date.parse(d?.checkedAt),missing=coverage?.[GENERATION_COVERAGE_KEYS[name]]?.missing;
  const failed=missing?.length??0;
  if(!d||!partial&&failed||d.state!==(failed?'partial':'ok')||d.total!==total||d.checked!==total||d.failed!==failed||d.skipped!==0||!Number.isFinite(checked)||checked<started||checked>clock()||partial&&d.missingKeys!==undefined&&JSON.stringify(d.missingKeys)!==JSON.stringify(missing?.slice(0,64)))throw Error('整套资料本轮采集未完整完成');
 }
 const bundle=projectGenerationBundle(candidate.bundle,recipe,{coverage}),{files,assets}=packGenerationBundle(bundle,recipe,{coverage});
 const channel='v'+schema,folder=path.join(publicRoot,channel,'assets'),destination=path.join(publicRoot,channel,'latest.json');
 let prior=null;
 try{prior=verifyGenerationEnvelope(JSON.parse(await fs.readFile(destination,'utf8')),{keys});if(prior.schema!==schema)throw Error('已发布清单版本不符');}catch(error){if(error.code!=='ENOENT')throw error;}
 if(prior&&(compareGenerationVersions(game.version,prior.version)<0||started<Date.parse(prior.checkedAt)))throw Error('整套资料版本或复查时间倒退');
 const identity={schema,version:game.version,patch:game.patch,files,recipe,...(coverage?{coverage}:{})},release=generationRelease(identity),changed=prior?.release!==release,checkedAt=new Date(started).toISOString(),refreshed=prior?.checkedAt!==checkedAt;
 const manifest=changed||refreshed?validateGenerationManifest({...identity,release,sequence:Math.max(minSequence,clock(),(prior?.sequence||0)+1),publishedAt:changed?new Date(clock()).toISOString():prior.publishedAt,checkedAt}):prior;
 const envelope=signManifest(manifest,privateKey,keyId);verifyGenerationEnvelope(envelope,{keys});
 return {destination,folder,manifest,envelope,assets,changed,refreshed};
}
async function pruneGeneration(publicRoot,expected,keys){
 const base=await fs.realpath(publicRoot),channel='v'+expected.schema,folder=path.join(base,channel,'assets');
 for(const dir of [path.join(base,channel),folder]){const stat=await fs.lstat(dir);if(!stat.isDirectory()||stat.isSymbolicLink())throw Error('公开整套资料目录无效');}
 const manifest=verifyGenerationEnvelope(JSON.parse(await fs.readFile(path.join(base,channel,'latest.json'),'utf8')),{keys});
 if(manifest.schema!==expected.schema||manifest.release!==expected.release||manifest.sequence!==expected.sequence)throw Error('公开整套资料已变化，本轮不清理');
 const assets={};for(const file of Object.values(manifest.files)){const filename=path.join(folder,file.file),stat=await fs.lstat(filename);if(!stat.isFile()||stat.isSymbolicLink()||stat.size!==file.bytes)throw Error('公开整套资料文件无效');assets[file.sha256]=await fs.readFile(filename);}
 await decodeGenerationAssets(manifest,assets);
 const keep=new Set(Object.values(manifest.files).map(f=>f.file)),removed=[];
 for(const entry of await fs.readdir(folder,{withFileTypes:true}))if(entry.isFile()&&!entry.isSymbolicLink()&&!keep.has(entry.name)&&/^[a-f0-9]{64}\.json\.gz$/.test(entry.name)){await fs.unlink(path.join(folder,entry.name));removed.push(channel+'/assets/'+entry.name);}
 return removed;
}

async function sizeOf(root){let bytes=0;for(const file of await fs.readdir(root,{withFileTypes:true}).catch(error=>{if(error.code==='ENOENT')return [];throw error;})){const name=path.join(root,file.name);if(file.isDirectory())bytes+=await sizeOf(name);else if(file.isFile())bytes+=(await fs.stat(name)).size;}return bytes;}
async function prunePublishedData(publicRoot,manifest,keys){
 const base=await fs.realpath(publicRoot),assets=path.join(base,'v1','assets'),patches=path.join(base,'v1','patches');
 for(const folder of [path.join(base,'v1'),assets,patches,path.join(patches,manifest.patch)]){
  const stat=await fs.lstat(folder);if(!stat.isDirectory()||stat.isSymbolicLink())throw Error('公开资料目录无效');
 }
 const current=verifyFeedEnvelope(JSON.parse(await fs.readFile(path.join(patches,manifest.patch,'latest.json'),'utf8')),{keys});
 if(current.release!==manifest.release||current.sequence!==manifest.sequence)throw Error('公开资料已变化，本轮不清理');
 // Finish verifying the active snapshot before removing any old asset.
 for(const file of Object.values(current.files))await decodeFeedFile(await fs.readFile(path.join(assets,file.file)),file);
 const keep=new Set(Object.values(current.files).map(file=>file.file)),removed=[];
 for(const entry of await fs.readdir(assets,{withFileTypes:true})){
  if(!entry.isFile()||entry.isSymbolicLink()||keep.has(entry.name)||! /^[a-f0-9]{64}\.json\.gz$/.test(entry.name))continue;
  await fs.unlink(path.join(assets,entry.name));removed.push('assets/'+entry.name);
 }
 for(const entry of await fs.readdir(patches,{withFileTypes:true})){
  if(entry.name===current.patch||!entry.isDirectory()||entry.isSymbolicLink()||!validFeedPatch(entry.name))continue;
  await fs.rm(path.join(patches,entry.name),{recursive:true});removed.push('patches/'+entry.name);
 }
 return removed;
}
async function prepareLegacy(candidate,status,root,publicRoot,privateKey,keyId,keys,clock){
 const {manifest:source,bundle}=candidate;validateFeedBundle(bundle,bundle.game);
 const destination=path.join(publicRoot,'v1','patches',source.patch,'latest.json');
 let prior=null;
 try{prior=verifyFeedEnvelope(JSON.parse(await fs.readFile(destination,'utf8')),{keys});if(prior.patch!==source.patch)throw Error('已发布清单版本不符');}
 catch(error){if(error.code!=='ENOENT')throw error;}
 const files=Object.fromEntries(DATA_FEED_NAMES.map(name=>{const file=source.files[name];return [name,{...file,file:file.sha256+'.json.gz'}];}));
 const release=feedHash(JSON.stringify({patch:source.patch,files}));
 const changed=prior?.release!==release;
 // The start is a conservative lower bound for every successful source check
 // in this complete round. Never promote a partial round or its end time.
 const roundStart=Date.parse(status.startedAt),priorCheck=Date.parse(prior?.checkedAt),validRound=Number.isFinite(roundStart)&&roundStart>=0&&roundStart<=clock();
 if(changed&&validRound&&Number.isFinite(priorCheck)&&roundStart<priorCheck)throw Error('采集轮次早于已发布复查时间，保留现有资料');
 const checkedAt=validRound?new Date(Math.max(roundStart,Number.isFinite(priorCheck)?priorCheck:0)).toISOString():changed?undefined:prior?.checkedAt;
 const refreshed=!!checkedAt&&checkedAt!==prior?.checkedAt;
 const manifest=changed||refreshed?validateFeedManifest({schema:1,patch:source.patch,release,sequence:Math.max(clock(),(prior?.sequence||0)+1),publishedAt:changed?new Date(clock()).toISOString():prior.publishedAt,files,...(checkedAt?{checkedAt}:{})}):prior;
 const envelope=signManifest(manifest,privateKey,keyId);
 verifyFeedEnvelope(envelope,{keys});
 const assets={};
 for(const name of DATA_FEED_NAMES){
  const file=files[name];assets[file.sha256]=await fs.readFile(path.join(root,'releases',source.release,source.files[name].file));
  await decodeFeedFile(assets[file.sha256],file);
 }
 return {destination,folder:path.join(publicRoot,'v1','assets'),manifest,envelope,assets,changed,refreshed};
}
async function checkPublishBudget(publicRoot,channels,maxBytes){
 let bytes=await sizeOf(publicRoot);
 const size=async file=>(await fs.lstat(file).catch(error=>{if(error.code==='ENOENT')return null;throw error;}))?.size;
 for(const channel of channels){
  for(const sha of Object.keys(channel.assets))if(await size(path.join(channel.folder,sha+'.json.gz'))===undefined)bytes+=channel.assets[sha].length;
  if(channel.changed||channel.refreshed)bytes+=Buffer.byteLength(JSON.stringify(channel.envelope))+((await size(channel.destination))||0);
 }
 if(!Number.isSafeInteger(maxBytes)||bytes>maxBytes)throw Error('公开资料目录达到存储上限');
}
const resultFor=(channel,removed)=>({changed:channel.changed,refreshed:channel.refreshed,manifest:channel.manifest,removed});
export async function readServerDataSigningKey(keyFile,expectedPublicKey){
 const privateKey=createPrivateKey(await fs.readFile(keyFile));
 if(expectedPublicKey!==undefined){
  const pinnedKey=expectedPublicKey?.type==='public'?expectedPublicKey:createPublicKey(expectedPublicKey);
  const encoding={type:'spki',format:'der'};
  if(!createPublicKey(privateKey).export(encoding).equals(pinnedKey.export(encoding)))throw Error('发布私钥与固定公钥不匹配');
 }
 if(privateKey.asymmetricKeyType!=='ed25519')throw Error('资料发布密钥类型无效');
 return privateKey;
}
// Run under the same flock as collection. A separate immutable public tree
// exposes only signed references, never operational logs or signing material.
export async function publishServerData({root,publicRoot,keyFile,keyId='data-20261014',expectedPublicKey,clock=()=>Date.now(),maxBytes=256*1024*1024,generations=false,promote=renameSync}){
 const outputRoot=path.resolve(publicRoot),sourceRoot=path.resolve(root),privateFile=path.resolve(keyFile);
 if(outputRoot===sourceRoot||sourceRoot.startsWith(outputRoot+path.sep)||outputRoot.startsWith(sourceRoot+path.sep)||privateFile===outputRoot||privateFile.startsWith(outputRoot+path.sep))throw Error('公开目录必须与候选和密钥分离');
 const candidate=await loadServerData(root);if(!candidate)throw Error('没有可发布的资料');
 const status=JSON.parse(await fs.readFile(path.join(root,'status.json'),'utf8'));
 const full=status.state==='ok',partial=generations&&status.state==='partial'&&status.publishableV3===true;
 if((!full&&!partial)||status.limited||status.generationError||status.release!==candidate.pointer.release||Object.keys(status.network?.blocked||{}).length||status.interruption||Object.values(status.datasets||{}).some(dataset=>dataset.interruption)||status.datasets?.game&&status.datasets.game.state!=='ok')throw Error('本轮采集未完整完成，保留已发布资料');
 const privateKey=await readServerDataSigningKey(keyFile,expectedPublicKey);
 const keys={[keyId]:createPublicKey(privateKey).export({type:'spki',format:'pem'})};
 const legacy=full?await prepareLegacy(candidate,status,root,publicRoot,privateKey,keyId,keys,clock):null;
 const v2=full&&generations?await prepareGeneration(candidate,status,publicRoot,privateKey,keyId,keys,clock,{schema:2}):null;
 const v3=generations?await prepareGeneration(candidate,status,publicRoot,privateKey,keyId,keys,clock,{schema:3,minSequence:v2?v2.manifest.sequence+1:1}):null;
 const channels=[v2,legacy,v3].filter(Boolean);
 await checkPublishBudget(publicRoot,channels,maxBytes);
 await publishedFolder(publicRoot);
 for(const channel of channels){
  for(const dir of [path.dirname(channel.folder),channel.folder,...(channel===legacy?[path.dirname(path.dirname(channel.destination)),path.dirname(channel.destination)]:[])])await publishedFolder(dir);
  for(const file of Object.values(channel.manifest.files))await putAsset(channel.folder,file,channel.assets[file.sha256]);
 }
 await commitManifests(channels.filter(channel=>channel.changed||channel.refreshed),promote);
 // Commit is complete. Cleanup errors must never roll back to asset sets
 // that a preceding cleanup may already have removed.
 const generation=v2?resultFor(v2,await pruneGeneration(publicRoot,v2.manifest,keys)):null;
 const generationV3=v3?resultFor(v3,await pruneGeneration(publicRoot,v3.manifest,keys)):null;
 if(!legacy)return {...generationV3,generationV3};
 return {...resultFor(legacy,await prunePublishedData(publicRoot,legacy.manifest,keys)),...(generation?{generation}:{}),...(generationV3?{generationV3}:{})};
}
