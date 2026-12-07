import {HEX_OWNED_LIMIT} from '../src/core/hex-note-limits.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {atomicJSON} from './data.mjs';
import {validateGuideState,validateLoadoutSelection} from '../src/core/guide.mjs';
import {sanitizeNick} from '../src/core/room.mjs';
import {normalizeRelayUrl} from '../src/core/room-relay.mjs';
import {normalizePresentation} from '../src/core/presentation.mjs';
import {normalizeBuildSource} from '../src/core/build-source.mjs';
import {DEFAULT_UPDATE_MIRROR,normalizeMirrorBase} from '../src/core/app-update.mjs';
import {normalizeOngoingSettings} from '../src/core/ongoing-game.mjs';
import {validatePreparations,validatePreparation,storedPreparation,PREPARATION_LIMIT} from '../src/core/preparation.mjs';
import {validateTeamConfigurations} from '../src/core/team-favorites.mjs';
import {validateCreativePlan} from '../src/core/creative-plan.mjs';
import {validateCatalogChoice} from '../src/core/catalog-choice.mjs';
import {normalizePartyIds} from '../src/core/client-party.mjs';
import {savedWindowBounds} from '../src/core/window-placement.mjs';
import {validPartyCount,markedPartyCount} from '../src/core/party-range.mjs';
import {validatePregameIntent} from '../src/core/pregame-intent.mjs';
import {familiarMass,DEFAULT_FAMILIAR_MASS} from '../src/core/champion-usage.mjs';
import {validateEnemyRoles} from '../src/core/enemy-roles.mjs';

const DEFAULT_INSTALL_PATH='C:/WeGameApps/英雄联盟';
export const defaultState=()=>({schema:1,favorites:[],excluded:[],preparations:[],preferences:{chatNotice:true,style:'fun',roomAuto:true,autoSync:true,autoCheck:true,guideHexScanPosition:'bottom',familiarityMass:DEFAULT_FAMILIAR_MASS,buildSource:normalizeBuildSource(null),presentation:normalizePresentation(null),installPath:DEFAULT_INSTALL_PATH},draft:null,ownedPageId:null,guide:null});
const roles=['top','jungle','mid','bottom','support'],styles=['balanced','fun','wild'];
const conditions=['ad','ap','control','heal','burst'];
const GUIDE_PREF_KEYS=['guideEconomy','guideEquipment','guideHexRoutes','guideHexScanPosition','guideSkills','guideJungle','postGamePopup'];
// Complete cooperation plans include saved member configurations. Use the
// same UTF-8 budget for local settings and portable backups.
export const STATE_MAX_BYTES=64*1024*1024;
const storageLookupGetter=Object.prototype.__lookupGetter__;
function estimateMaxUtf8JsonBytes(node,budget,depth){
 if(budget<0||depth>32)return -1;
 if(node===null||node===undefined)return budget-4;
 const t=typeof node;
 if(t==='string')return budget-(node.length*6+2);
 if(t==='boolean')return budget-5;
 if(t==='number')return budget-25;
 if(t!=='object')return -1;
 if(Array.isArray(node)){
  if(Object.getPrototypeOf(node)!==Array.prototype||Object.hasOwn(node,'toJSON'))return -1;
  const len=node.length;
  let rem=budget-(2+len);
  if(rem<0)return -1;
  for(let i=0;i<len;i++){
   if(storageLookupGetter.call(node,i))return -1;
   rem=estimateMaxUtf8JsonBytes(node[i],rem,depth+1);
   if(rem<0)return -1;
  }
  return rem;
 }
 if(Object.getPrototypeOf(node)!==Object.prototype||Object.hasOwn(node,'toJSON'))return -1;
 let rem=budget-2;
 if(rem<0)return -1;
 const keys=Object.keys(node);
 for(let i=0;i<keys.length;i++){
  const k=keys[i];
  if(storageLookupGetter.call(node,k))return -1;
  const v=node[k];
  if(v===undefined||typeof v==='function'||typeof v==='symbol')continue;
  rem=estimateMaxUtf8JsonBytes(v,rem-(k.length*6+4),depth+1);
  if(rem<0)return -1;
 }
 return rem;
}
const checkSize=value=>{
 // Every UTF-16 code unit serializes to at most 6 UTF-8 JSON bytes (\uXXXX).
 // Fast-path normal states with zero string/buffer allocation; fall back to
 // exact JSON.stringify + Buffer.byteLength near the 64 MB ceiling or on hooks.
 if(!('toJSON' in Array.prototype)&&!('toJSON' in Object.prototype)&&estimateMaxUtf8JsonBytes(value,STATE_MAX_BYTES,0)>=0)return;
 const json=JSON.stringify(value);
 if(json.length*3>STATE_MAX_BYTES&&Buffer.byteLength(json,'utf8')>STATE_MAX_BYTES){
  throw new Error('收藏与配置已超过保存空间，请先移出不需要的收藏');
 }
};
const hero=id=>typeof id==='string'&&/^[A-Za-z][A-Za-z0-9]{0,39}$/.test(id);
const mirrorPref=v=>{if(v===undefined||v===null)return DEFAULT_UPDATE_MIRROR;try{return normalizeMirrorBase(v);}catch{return DEFAULT_UPDATE_MIRROR;}};
const text=(v,max)=>typeof v==='string'&&v.length<=max;
function slots(value,preserveClientMetadata=false){
 if(!Array.isArray(value)||value.length!==5)throw Error('阵容位置格式不正确');
 const seenRoles=new Set();
 for(let i=0;i<5;i++){
  const r=value[i]?.role;
  if(seenRoles.has(r))throw Error('阵容位置格式不正确');
  seenRoles.add(r);
 }
 const picked=new Set();
 const out=new Array(5);
 for(let i=0;i<5;i++){
  const s=value[i];
  if(!s||!roles.includes(s.role)||s.champion!==null&&!hero(s.champion)||typeof s.party!=='boolean'||typeof s.locked!=='boolean')throw Error('阵容内容格式不正确');
  if(s.champion&&picked.has(s.champion))throw Error('阵容中有重复英雄');
  if(s.champion)picked.add(s.champion);
  const entry={role:s.role,champion:s.champion,party:s.party,locked:!!s.champion&&s.locked};
  if(preserveClientMetadata){
   if(s.partyManual===true)entry.partyManual=true;
   if(s.champion&&s.automaticPosition===true)entry.automaticPosition=true;
   if((s.champion||s.manualPosition===true)&&Number.isInteger(s.clientCellId)&&s.clientCellId>=0&&s.clientCellId<30){
    entry.clientCellId=s.clientCellId;
    if(s.manualPosition===true)entry.manualPosition=true;
   }
  }
  out[i]=entry;
 }
 return out;
}
function favorite(f){
 if(!f||!text(f.id,250)||!f.id||!text(f.title,200)||!['team','build','hex'].includes(f.type))throw Error('收藏内容格式不正确');
 const base={id:f.id,title:f.title,type:f.type,version:text(f.version,30)?f.version:'未知',createdAt:Number.isFinite(Date.parse(f.createdAt))?f.createdAt:new Date(0).toISOString()};
 if(f.type==='team'){
  const lineup=slots(f.slots);
  return {...base,slots:lineup,...(f.creativePlan?{creativePlan:validateCreativePlan(f.creativePlan,lineup)}:{}),configurations:validateTeamConfigurations(f.configurations,lineup),style:styles.includes(f.style)?f.style:'fun',scope:['solo','context','party','bot'].includes(f.scope)?f.scope:'context',...(roles.includes(f.soloRole)?{soloRole:f.soloRole}:{})};
 }
 if(f.type==='hex'){
  if(f.champion!==null&&!hero(f.champion)||!Array.isArray(f.augments)||f.augments.length>5||!f.augments.every(Number.isInteger))throw Error('强化收藏格式不正确');
  const augList=(v,max)=>Array.isArray(v)?[...new Set(v.filter(Number.isInteger))].slice(0,max):[];
  return {...base,champion:f.champion,augments:[...new Set(f.augments)],compareIds:augList(f.compareIds,3),ownedAugmentIds:augList(f.ownedAugmentIds,HEX_OWNED_LIMIT)};
 }
 if(!hero(f.champion)||!roles.includes(f.role)||!['rift','hex'].includes(f.mode))throw Error('英雄配置收藏格式不正确');
 const hexAug=v=>Array.isArray(v)?[...new Set(v.filter(Number.isInteger))]:[];
 return {...base,champion:f.champion,role:f.role,mode:f.mode,...validateLoadoutSelection({...f,id:f.champion}),coreIndex:Number.isInteger(f.coreIndex)&&f.coreIndex>=0&&f.coreIndex<15?f.coreIndex:0,conditions:Array.isArray(f.conditions)?[...new Set(f.conditions.filter(c=>conditions.includes(c)))]:[],...(f.mode==='hex'?{augmentIds:hexAug(f.augmentIds).slice(0,5),compareIds:hexAug(f.compareIds).slice(0,3),ownedAugmentIds:hexAug(f.ownedAugmentIds).slice(0,HEX_OWNED_LIMIT)}:{})};
}
export function validateState(value) {
 if(!value||typeof value!=='object'||value.schema!==1)throw new Error('保存内容格式不正确');
 checkSize(value);
 if(!Array.isArray(value.favorites)||value.favorites.length>500||!Array.isArray(value.excluded)||value.excluded.length>300)throw new Error('收藏或排除列表格式不正确');
 if(!value.excluded.every(hero))throw Error('排除英雄格式不正确');
 const p=value.preferences||{};
 if(p.installPath!==undefined&&(!text(p.installPath,500)||/[\r\n\0]/.test(p.installPath)))throw Error('游戏目录格式不正确');
 if(p.launchPath!==undefined&&(!text(p.launchPath,500)||/[\r\n\0]/.test(p.launchPath)))throw Error('启动路径格式不正确');
 if(validPartyCount(value.draft?.partyCount)&&markedPartyCount(value.draft.slots)!==value.draft.partyCount)throw Error('本局推荐人数与勾选位置不一致，请重新同步');
 const mainBounds=savedWindowBounds(p.mainBounds),companionBounds=savedWindowBounds(p.companionBounds);
 const rolePools={};
 for(let i=0;i<roles.length;i++){
  const role=roles[i],rp=p.rolePools?.[role];
  rolePools[role]={
   heroes:Array.isArray(rp?.heroes)?[...new Set(rp.heroes.filter(hero))].slice(0,180):[],
   mode:rp?.mode==='prefer'||rp?.mode==='only'?rp.mode:'off',
  };
 }
 let draft=null;
 if(value.draft){
  const d=value.draft;
  const draftSlots=slots(d.slots,true);
  const enemyRoles=validateEnemyRoles(d.enemyRoles);
  draft={
   slots:draftSlots,
   ...(enemyRoles.length?{enemyRoles}:{}),
   ...(Number.isInteger(d.referenceQueue)&&d.referenceQueue>=0&&d.referenceQueue<=10000?{referenceQueue:d.referenceQueue}:{}),
   ...(d.scopeSelection==='party'||d.scopeSelection==='context'?{scopeSelection:d.scopeSelection}:{}),
   ...(d.preselection?{preselection:validatePregameIntent(d.preselection)}:{}),
   ...(validPartyCount(d.partyCount)?{partyCount:d.partyCount}:{}),
   ...(d.partyRangeMode!==undefined?{partyRangeMode:d.partyRangeMode==='manual'?'manual':'auto'}:{}),
   ...(validPartyCount(d.partyAutoCount)?{partyAutoCount:d.partyAutoCount}:{}),
   ...(roles.includes(d.playerPosition?.role)&&Number.isInteger(d.playerPosition?.cellId)&&d.playerPosition.cellId>=0&&d.playerPosition.cellId<30?{playerPosition:{role:d.playerPosition.role,cellId:d.playerPosition.cellId}}:{}),
   ...(d.creativePlan?{creativePlan:validateCreativePlan(d.creativePlan,draftSlots,{allowUnknown:true})}:{}),
   ...(typeof d.clientGameId==='string'&&/^\d{1,20}$/.test(d.clientGameId)&&Number(d.clientGameId)>0?{clientGameId:d.clientGameId}:{}),
   style:styles.includes(d.style)?d.style:'fun',
   scope:(d.scopeSelection==='party'||d.scopeSelection==='context')?d.scopeSelection:validPartyCount(d.partyCount)?(d.scope==='context'?'context':'party'):['solo','context','party','bot'].includes(d.scope)?d.scope:'context',
   ...(d.scope==='solo'||Object.hasOwn(d,'soloRole')?{soloRole:roles.includes(d.soloRole)?d.soloRole:''}:{}),
  };
  if(d.catalogChoice)draft.catalogChoice=validateCatalogChoice(d.catalogChoice);
 }
 const normalized={schema:1,favorites:value.favorites.map(favorite),excluded:[...new Set(value.excluded)],preparations:validatePreparations(value.preparations),
  preferences:{...(mainBounds?{mainBounds}:{}),...(companionBounds?{companionBounds}:{}),buildSource:normalizeBuildSource(p.buildSource),presentation:normalizePresentation(p.presentation),style:styles.includes(p.style)?p.style:'fun',autoCheck:p.autoCheck!==false,appUpdateCheck:p.appUpdateCheck!==false,updateMirror:mirrorPref(p.updateMirror),autoSync:p.autoSync!==false,chatNotice:p.chatNotice===undefined||p.chatNotice===true,installPath:p.installPath??DEFAULT_INSTALL_PATH,launchPath:p.launchPath||'',
   clientCompanion:p.clientCompanion!==false,companionWidth:[400,440,480,520,600].includes(p.companionWidth)?p.companionWidth:440,clickPrepare:p.clickPrepare!==false,heroClickHintDismissed:p.heroClickHintDismissed===true,includePreselected:p.includePreselected===true,flashSlot:['d','f'].includes(p.flashSlot)?p.flashSlot:'current',compactTeam:p.compactTeam!==false,autoArrange:p.autoArrange!==false,autoParty:p.autoParty!==false,partyIds:normalizePartyIds(p.partyIds),guideAutoShow:p.guideAutoShow!==false,guideEconomy:p.guideEconomy!==false,guideEquipment:p.guideEquipment!==false,guideSkills:p.guideSkills!==false,guideJungle:p.guideJungle!==false,postGamePopup:p.postGamePopup!==false,guideAfterGame:['hide','collapse','keep'].includes(p.guideAfterGame)?p.guideAfterGame:'hide',roomNick:sanitizeNick(p.roomNick)||'队友',relayUrl:normalizeRelayUrl(p.relayUrl)||'',roomAuto:p.roomAuto===undefined||p.roomAuto===true,
   guideHexRoutes:p.guideHexRoutes===true,guideHexScanPosition:p.guideHexScanPosition==='top'?'top':'bottom',
   ...(typeof p.sidebarCollapsed==='boolean'?{sidebarCollapsed:p.sidebarCollapsed}:{}),
   autoLive:p.autoLive!==false,ongoing:normalizeOngoingSettings(p.ongoing),familiarityMass:familiarMass(p.familiarityMass),pool:Array.isArray(p.pool)?[...new Set(p.pool.filter(hero))].slice(0,200):[],poolMode:['off','prefer','only'].includes(p.poolMode)?p.poolMode:'off',
   play:{difficulty:p.play?.difficulty==='easy'?'easy':'any',tempo:['early','teamfight','protect','poke','growth'].includes(p.play?.tempo)?p.play.tempo:'any',unusual:p.play?.unusual!==false,meleeBottom:p.play?.meleeBottom!==false},
   rolePools,
   ...(Number.isFinite(Date.parse(p.lastCheck))?{lastCheck:p.lastCheck}:{}),...(Number.isFinite(Date.parse(p.lastAppUpdateCheck))?{lastAppUpdateCheck:p.lastAppUpdateCheck}:{}),...(typeof p.dismissedAppVersion==='string'&&/^v?\d+\.\d+\.\d+$/.test(p.dismissedAppVersion)?{dismissedAppVersion:p.dismissedAppVersion}:{})},
  draft,
  ownedPageId:Number.isInteger(value.ownedPageId)&&value.ownedPageId>0?value.ownedPageId:null,guide:validateGuideState(value.guide)};
 checkSize(normalized);return normalized;
}
const recoveryBlocked=new Set();
// Startup recovery is deliberately separate from strict writes and imports.
// Keep readable sections and entries; the original bytes remain in a backup.
function readableState(raw){
 const state=validateState(defaultState()),issues=[];
 if(!raw||raw.schema!==1||typeof raw!=='object'||Array.isArray(raw))return {state,issues:['保存文件格式无法读取']};
 const collection=(key,label,limit,validate)=>{
  const source=raw[key];if(source===undefined&&key==='preparations')return;
  if(!Array.isArray(source)){issues.push(label+'列表无法读取');return;}
  const kept=[];let skipped=0;
  for(const item of source){try{if(kept.length>=limit)throw Error('capacity');kept.push(validate(item));}catch{skipped++;}}
  state[key]=kept;if(skipped)issues.push(`${label} ${skipped} 项无法读取或超过容量`);
 };
 collection('favorites','收藏',500,favorite);
 collection('preparations','英雄配置',PREPARATION_LIMIT,validatePreparation);
 collection('excluded','排除英雄',300,value=>{if(!hero(value))throw Error('hero');return value;});
 const preferences=raw.preferences&&typeof raw.preferences==='object'?{...raw.preferences}:{};
 if(preferences.installPath!==undefined&&(!text(preferences.installPath,500)||/[\r\n\0]/.test(preferences.installPath))){delete preferences.installPath;issues.push('游戏目录无法读取');}
 for(const [key,label,value] of [['preferences','偏好',preferences],['draft','当前阵容',raw.draft],['guide','指引',raw.guide],['ownedPageId','符文页记录',raw.ownedPageId]]){
  try{state[key]=validateState({...defaultState(),[key]:value})[key];}catch{issues.push(label+'无法读取');}
 }
 return {state:validateState(state),issues};
}
export async function readState(root,{readonly=false}={}) {
 const filename=path.join(root,'settings.json'),key=path.resolve(root);let raw;
 try{if((await fs.stat(filename)).size>STATE_MAX_BYTES)throw Error('保存文件过大');raw=JSON.parse(await fs.readFile(filename,'utf8'));
  const valid=validateState(raw);if(!readonly)recoveryBlocked.delete(key);return {...defaultState(),...valid};}
 catch(error){
  if(error.code==='ENOENT'){if(!readonly)recoveryBlocked.delete(key);return validateState(defaultState());}
  let backupFile=null;
  if(!readonly){
   const candidate=`settings.json.recovery-${Date.now()}-${randomUUID()}`;
   try{await fs.copyFile(filename,path.join(root,candidate),fs.constants.COPYFILE_EXCL);backupFile=candidate;recoveryBlocked.delete(key);}catch{recoveryBlocked.add(key);}
  }
  const recovered=readableState(raw);
  return {...recovered.state,recovery:{issues:recovered.issues,backedUp:backupFile!==null,backupFile}};
 }
}
export async function saveState(root,state) {
 if(recoveryBlocked.has(path.resolve(root)))throw Error('原设置的恢复副本尚未保存，已停止覆盖原文件；请检查保存目录与磁盘后重新打开助手');
 await atomicJSON(path.join(root,'settings.json'),validateState(state));
}
export function createBackup(state){
 const valid=validateState(state);
 return JSON.stringify({...valid,ownedPageId:null,preferences:{...valid.preferences,installPath:''}});
}
export async function readBackup(filename){
 if((await fs.stat(filename)).size>STATE_MAX_BYTES)throw Error('备份文件超过收藏与配置的保存空间');
 const incoming=JSON.parse(await fs.readFile(filename,'utf8'));validateState(incoming);
 // Preserve omitted legacy preferences so mergeState can keep local choices.
 return incoming;
}
export function mergeState(current,backup,champions){
 const incoming=validateState(backup),favorites=[...current.favorites];
 const seenFavIds=new Set();
 for(let i=0;i<favorites.length;i++)seenFavIds.add(favorites[i].id);
 for(let i=0;i<incoming.favorites.length;i++){
  const fav=incoming.favorites[i];
  if(!seenFavIds.has(fav.id)){seenFavIds.add(fav.id);favorites.push(fav);}
 }
 if(favorites.length>500)throw Error('导入后收藏将超过 500 项，整次导入已取消；原收藏与偏好保留');
 const backupPrefs=backup.preferences||{};
 const explicit=key=>Object.hasOwn(backupPrefs,key);
 const style=explicit('style')?incoming.preferences.style:current.preferences.style;
 const preparations=[...(current.preparations||[])];
 for(const configuration of incoming.preparations)if(!storedPreparation(preparations,configuration))preparations.push(configuration);
 if(preparations.length>PREPARATION_LIMIT)throw Error(`导入后英雄配置将超过 ${PREPARATION_LIMIT} 项，整次导入已取消；原收藏与偏好保留`);
 const validChampionIds=new Set();
 for(let i=0;i<champions.length;i++)validChampionIds.add(champions[i].id);
 const guidePrefs={};
 for(let i=0;i<GUIDE_PREF_KEYS.length;i++){
  const key=GUIDE_PREF_KEYS[i];
  if(explicit(key))guidePrefs[key]=incoming.preferences[key];
 }
 return validateState({...current,favorites,preparations,
  excluded:[...new Set([...current.excluded,...incoming.excluded])].filter(id=>validChampionIds.has(id)),
  preferences:{...current.preferences,style,...(explicit('buildSource')?{buildSource:incoming.preferences.buildSource}:{}),...(explicit('presentation')?{presentation:incoming.preferences.presentation}:{}),...(explicit('autoCheck')?{autoCheck:incoming.preferences.autoCheck}:{}),...(explicit('appUpdateCheck')?{appUpdateCheck:incoming.preferences.appUpdateCheck}:{}),...(explicit('autoSync')?{autoSync:incoming.preferences.autoSync}:{}),
   ...(typeof incoming.preferences.sidebarCollapsed==='boolean'||backupPrefs.sidebarCollapsed===null?{sidebarCollapsed:incoming.preferences.sidebarCollapsed}:{}),
   ...(explicit('familiarityMass')?{familiarityMass:incoming.preferences.familiarityMass}:{}),
   ...(explicit('flashSlot')?{flashSlot:incoming.preferences.flashSlot}:{}),
   ...(explicit('play')?{play:incoming.preferences.play}:{}),
   ...(explicit('rolePools')?{rolePools:incoming.preferences.rolePools}:{}),
   ...(explicit('autoLive')?{autoLive:incoming.preferences.autoLive}:{}),
   ...(explicit('guideAutoShow')?{guideAutoShow:incoming.preferences.guideAutoShow}:{}),
   ...guidePrefs,
   ...(explicit('guideAfterGame')?{guideAfterGame:incoming.preferences.guideAfterGame}:{}),
   ...(explicit('clientCompanion')?{clientCompanion:incoming.preferences.clientCompanion}:{}),
   ...(explicit('pool')?{pool:incoming.preferences.pool.filter(id=>validChampionIds.has(id))}:{}),...(explicit('poolMode')?{poolMode:incoming.preferences.poolMode}:{})},
  draft:current.draft?{...current.draft,style}:null,
 });
}
