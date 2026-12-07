import fs from 'node:fs/promises';
import {renameSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import path from 'node:path';
import {atomicJSON} from './data.mjs';
import {DATA_FEED_KEYS} from './data-feed.mjs';
import {readOptionalStatistics} from './game-data-prepare.mjs';
import {downloadSignedFeed} from './signed-feed-download.mjs';
import {GENERATION_NAMES,GENERATION_MAX_MANIFEST,compareGenerationVersions,verifyGenerationEnvelope,decodeGenerationAssets,generationBaseIdentity,captureBaseIdentityChecker} from './data-generation.mjs';

export async function downloadDataGeneration(relative,{limit,fetcher=fetch,signal}={}){
 if(!/^\/v[23]\/(?:latest\.json|assets\/[a-f0-9]{64}\.json\.gz)$/.test(relative)||!Number.isSafeInteger(limit)||limit<1||limit>8*1024*1024)throw Error('整套资料下载地址或限制无效');
 return downloadSignedFeed(relative,{limit,fetcher,signal,label:'整套资料',replacedCode:'DATA_GENERATION_REPLACED'});
}
const protocolStatus=manifest=>({protocol:manifest?.schema??null,coverage:manifest?.coverage?structuredClone(manifest.coverage):null});

const IGNORED_CONTEXT_KEYS=new Set(['dataFeed','communityFeed','hexRankings','hexRankingsSource','hexItemStats','communityRadar']);

// prepare performs all awaited derivation without mutating active data.
// replace is a synchronous, non-throwing reference assignment by the owner.
export function preserveGameContext(getData,data=getData()){
 const rawKeys=Object.keys(data),semanticKeys=[],semanticValues=[];
 for(let i=0;i<rawKeys.length;i++){
  const k=rawKeys[i];
  if(!IGNORED_CONTEXT_KEYS.has(k)){semanticKeys.push(k);semanticValues.push(data[k]);}
 }
 const sameBase=captureBaseIdentityChecker(data),catalog=JSON.stringify(data.catalog);
 return ()=>{
  if(getData()!==data)return false;
  const curKeys=Object.keys(data);
  let count=0;
  for(let i=0;i<curKeys.length;i++)if(!IGNORED_CONTEXT_KEYS.has(curKeys[i]))count++;
  if(count!==semanticKeys.length)return false;
  for(let i=0;i<semanticKeys.length;i++)if(data[semanticKeys[i]]!==semanticValues[i])return false;
  return JSON.stringify(data.catalog)===catalog&&sameBase();
 };
}
export async function createDataGenerationCache({root,getData,prepare,replace,getContext=()=>null,getOptionalRevision=()=>0,readOptional=readOptionalStatistics,canActivate=()=>false,manualBase=null,onChange=()=>{},restoreAtStartup=true,download=downloadDataGeneration,keys=DATA_FEED_KEYS,clock=()=>Date.now(),write=atomicJSON,promote=renameSync}){
 if(typeof prepare!=='function'||typeof replace!=='function')throw Error('整套资料缺少准备与启用操作');
 const filename=path.join(root,'data-generation.json'),pendingFile=path.join(root,'data-generation.pending.json');
 let active=null,activeData=null,pending=null,flight=null,activation=null,lastAttempt=-Infinity,lastVersion=null,manual=manualBase;
 let status={phase:'idle',mode:'generation',checkedAt:null,updatedAt:null,message:'',...protocolStatus(null)};
 const publish=patch=>{status={...status,...patch};onChange({...status});return {...status};};
 const future=manifest=>{if(Date.parse(manifest.publishedAt)>clock()+300000||Date.parse(manifest.checkedAt)>clock()+300000)throw Error('整套资料发布时间无效');};
 const follows=(next,prior)=>!prior||compareGenerationVersions(next.version,prior.version)>=0&&next.sequence>=prior.sequence&&Date.parse(next.checkedAt)>=Date.parse(prior.checkedAt)&&(next.sequence!==prior.sequence||JSON.stringify(next)===JSON.stringify(prior));
 const revision=game=>Number.isSafeInteger(game?.contentRevision)?game.contentRevision:0;
 const baseRevisionCurrent=game=>compareGenerationVersions(game.version,getData().version)!==0||revision(game)>=revision(getData());
 const currentVersion=(manifest,game)=>{if(compareGenerationVersions(manifest.version,getData().version)<0||game&&!baseRevisionCurrent(game))throw Error('整套资料版本或内容修订倒退，保留当前资料');};
 function manualConflict(value){
  if(!manual||manual.token===active?.record.manualToken)return false;
  return manual.version.split('.').slice(0,2).join('.')===value.manifest.patch&&manual.baseHash!==generationBaseIdentity(value.bundle.game);
 }
 function prepared(next,value){if(!next||generationBaseIdentity(next)!==generationBaseIdentity(value.bundle.game))throw Error('准备的整套资料基础身份不一致');return next;}
 function pendingStatus(){return pending?{phase:'pending',availableVersion:pending.manifest.version,release:pending.manifest.release,...protocolStatus(pending.manifest),reason:manualConflict(pending)?'manual-base':'idle',message:manualConflict(pending)?'已有手动资料，可选择采用服务器资料':'整套新资料将在空闲时启用'}:{};}
 async function decode(record,file){
  if(record?.schema!==1||Object.keys(record).sort().join(',')!=='assets,checkedAt,envelope,manualToken,schema'||record.manualToken!==null&&!/^[a-f0-9]{64}$/.test(record.manualToken||'')||!Number.isFinite(Date.parse(record.checkedAt)))throw Error('整套资料缓存格式无效');
  const manifest=verifyGenerationEnvelope(record.envelope,{keys});future(manifest);
  const wanted=new Set(GENERATION_NAMES.map(name=>manifest.files[name].sha256));
  if(!record.assets||Object.keys(record.assets).length!==wanted.size||Object.keys(record.assets).some(key=>!wanted.has(key)))throw Error('整套资料缓存资产不完整');
  const assets={};for(const hash of wanted){const encoded=record.assets[hash],file=Object.values(manifest.files).find(file=>file.sha256===hash);if(typeof encoded!=='string'||encoded.length!==Math.ceil(file.bytes/3)*4)throw Error('整套资料缓存大小无效');const bytes=Buffer.from(encoded,'base64');if(bytes.toString('base64')!==encoded)throw Error('整套资料缓存编码无效');assets[hash]=bytes;}
  return {record,manifest,bundle:await decodeGenerationAssets(manifest,assets,{allowInvalidEquipment:true}),file};
 }
 async function read(file){try{const stat=await fs.stat(file);if(stat.size>36*1024*1024)throw Error('整套资料缓存过大');return await decode(JSON.parse(await fs.readFile(file,'utf8')),file);}catch(error){if(error.code!=='ENOENT')status={...status,phase:'offline',message:'使用内置或本地有效资料'};return null;}}
 active=await read(filename);
 if(active&&restoreAtStartup){
  try{
   currentVersion(active.manifest,active.bundle.game);
   if(manualConflict(active))pending=active;
   else{const original=getData(),contextCurrent=preserveGameContext(getData,original),externalContext=getContext(),manualContext=manual,next=prepared(await prepare(active.bundle,active.manifest,{current:original,restore:true}),active);if(!contextCurrent()||getContext()!==externalContext||manual!==manualContext)throw Error('基础资料已变化');replace(next);activeData=next;status={...status,phase:'ready',source:'server',updatedAt:active.manifest.publishedAt,serverCheckedAt:active.manifest.checkedAt,...protocolStatus(active.manifest),message:'已载入本地整套资料'};}
  }catch{status={...status,phase:'offline',message:'使用内置或本地有效资料'};}
 }
 const storedPending=await read(pendingFile);
 if(storedPending&&follows(storedPending.manifest,active?.manifest)&&compareGenerationVersions(storedPending.manifest.version,getData().version)>=0&&baseRevisionCurrent(storedPending.bundle.game)&&(!active||storedPending.manifest.sequence>active.manifest.sequence))pending=storedPending;
 if(pending)status={...status,...pendingStatus()};

 function activate({release=null,explicit=false}={}){
  if(activation)return activation;
  if(!pending||!canActivate()||explicit&&release!==pending.manifest.release||manualConflict(pending)&&!explicit)return Promise.resolve(false);
  const selected=pending,original=getData(),contextCurrent=preserveGameContext(getData,original),externalContext=getContext(),manualContext=manual,stage=filename+'.'+process.pid+'-'+randomUUID()+'.stage';
  // Include references because cache promotion and its onUpdate notification
  // can be separated by an asynchronous staging-file cleanup.
  const captureOptional=()=>{
   const version=getOptionalRevision(),{hexRankings,hexRankingsSource,hexItemStats,communityRadar}=original;
   return ()=>version===getOptionalRevision()&&original.hexRankings===hexRankings&&original.hexRankingsSource===hexRankingsSource&&original.hexItemStats===hexItemStats&&original.communityRadar===communityRadar;
  };
  let optionalCurrent=captureOptional();
  activation=(async()=>{
   try{
    currentVersion(selected.manifest,selected.bundle.game);
    const next=prepared(await prepare(selected.bundle,selected.manifest,{current:original,restore:false}),selected);
    const record={...selected.record,manualToken:manualContext?.token||null};await write(stage,record);
    if(!optionalCurrent()){
     if(!canActivate())return false;
     optionalCurrent=captureOptional();
     Object.assign(next,await readOptional(root,next,{keys}));
     if(!optionalCurrent())return false;
    }
    if(pending!==selected||!contextCurrent()||getContext()!==externalContext||manual!==manualContext||!canActivate())return false;
    currentVersion(selected.manifest,selected.bundle.game);
    promote(stage,filename);replace(next);active={...selected,record,file:filename};activeData=next;pending=null;
    publish({phase:'ready',source:'server',reason:null,release:null,availableVersion:null,updatedAt:selected.manifest.publishedAt,serverCheckedAt:selected.manifest.checkedAt,...protocolStatus(selected.manifest),message:'整套资料已更新'});return true;
   }catch{publish({...pendingStatus(),message:'整套资料暂未启用，保留当前资料并等待重试'});return false;}
   finally{await fs.unlink(stage).catch(()=>{});}
  })().finally(()=>activation=null);return activation;
 }
 function check({force=false}={}){
  if(flight)return flight;
  if(!force&&lastVersion===getData().version&&clock()-lastAttempt<12*60*60*1000)return Promise.resolve({...status});
  lastAttempt=clock();lastVersion=getData().version;
  flight=(async()=>{
   publish({phase:'checking',message:'正在检查整套游戏资料'});
   const original=getData(),manualContext=manual;
   try{
    for(let attempt=0;;attempt++)try{
     let protocol=3,bytes;
     try{bytes=await download('/v3/latest.json',{limit:GENERATION_MAX_MANIFEST});if(!Buffer.isBuffer(bytes)&&!(bytes instanceof Uint8Array))throw Object.assign(Error('unavailable v3'),{status:404});}
     catch(error){if(download===downloadDataGeneration&&![404,410].includes(error?.status))throw error;protocol=2;bytes=await download('/v2/latest.json',{limit:GENERATION_MAX_MANIFEST});}
     if(bytes.length>GENERATION_MAX_MANIFEST)throw Error('整套资料清单过大');
     const envelope=JSON.parse(bytes),manifest=verifyGenerationEnvelope(envelope,{keys});future(manifest);currentVersion(manifest);
     if(manifest.schema!==protocol)throw Error('整套资料协议版本不匹配');
     if(!follows(manifest,pending?.manifest||active?.manifest))throw Error('整套资料序列或复查时间倒退');
     const assets={},record={schema:1,envelope,assets:{},checkedAt:new Date(clock()).toISOString(),manualToken:manualContext?.token||null};
     for(const name of GENERATION_NAMES){const file=manifest.files[name],cached=pending?.record.assets[file.sha256]||active?.record.assets[file.sha256];assets[file.sha256]=cached?Buffer.from(cached,'base64'):await download('/v'+protocol+'/assets/'+file.file,{limit:file.bytes});record.assets[file.sha256]=assets[file.sha256].toString('base64');}
     const bundle=await decodeGenerationAssets(manifest,assets,{allowInvalidEquipment:true});
     currentVersion(manifest,bundle.game);
     if(getData()!==original||manual!==manualContext)throw Error('基础资料已变化');
     if(active&&JSON.stringify(manifest)===JSON.stringify(active.manifest)&&!pending&&activeData===getData()){publish({phase:'ready',checkedAt:record.checkedAt,serverCheckedAt:manifest.checkedAt,message:'整套资料已是最新'});break;}
     const stage=pendingFile+'.'+process.pid+'-'+randomUUID()+'.stage';
     try{await write(stage,record);if(getData()!==original||manual!==manualContext)throw Error('基础资料已变化');promote(stage,pendingFile);pending={record,manifest,bundle,file:pendingFile};}
     finally{await fs.unlink(stage).catch(()=>{});}
     publish({checkedAt:record.checkedAt,...pendingStatus()});if(!activation)await activate();break;
    }catch(error){if(attempt===0&&error.code==='DATA_GENERATION_REPLACED')continue;throw error;}
   }catch{if(getData()!==original||manual!==manualContext)lastAttempt=-Infinity;publish({phase:pending?'pending':'offline',...pendingStatus(),checkedAt:new Date(clock()).toISOString(),message:pending?pendingStatus().message:'暂时无法更新，继续使用本地完整资料'});}
   return {...status};
  })().finally(()=>flight=null);return flight;
 }
 // Accepted history forbids falling back to an independent v1 generation;
 // current RAM may intentionally use a later manual base instead.
 return {check,activate,hasAccepted:()=>!!active,isActive:()=>activeData===getData(),summary:()=>({...status}),noteManual:(game,token,{notify=true}={})=>{
  if(typeof token!=='string'||!/^[a-f0-9]{64}$/.test(token))throw Error('手动资料文件身份无效');
  manual={token,version:game.version,baseHash:generationBaseIdentity(game)};lastAttempt=-Infinity;activeData=null;
  if(pending&&(compareGenerationVersions(pending.manifest.version,game.version)<0||!baseRevisionCurrent(pending.bundle.game)))pending=null;
  status={...status,phase:'ready',source:'manual',reason:null,release:null,availableVersion:null,serverCheckedAt:null,updatedAt:game.fetchedAt||null,...protocolStatus(null),message:'当前使用手动资料',...pendingStatus()};if(notify)onChange({...status});
 }};
}
