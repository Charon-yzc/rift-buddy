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
export const defaultState=()=>({schema:1,favorites:[],excluded:[],preparations:[],preferences:{chatNotice:true,style:'fun',roomAuto:true,autoSync:true,autoCheck:true,guideHexScanPosition:'bottom',familiarityMass:DEFAULT_FAMILIAR_MASS,buildSource:normalizeBuildSource(null),presentation:normalizePresentation(null),installPath:'C:/WeGameApps/英雄联盟'},draft:null,ownedPageId:null,guide:null});
const roles=['top','jungle','mid','bottom','support'],styles=['balanced','fun','wild'];
const conditions=['ad','ap','control','heal','burst'];
// Complete cooperation plans include saved member configurations. Use the
// same UTF-8 budget for local settings and portable backups.
export const STATE_MAX_BYTES=64*1024*1024;
const checkSize=value=>{if(Buffer.byteLength(JSON.stringify(value),'utf8')>STATE_MAX_BYTES)throw new Error('收藏与配置已超过保存空间，请先移出不需要的收藏');};
const hero=id=>typeof id==='string'&&/^[A-Za-z][A-Za-z0-9]{0,39}$/.test(id);
const mirrorPref=v=>{if(v===undefined||v===null)return DEFAULT_UPDATE_MIRROR;try{return normalizeMirrorBase(v);}catch{return DEFAULT_UPDATE_MIRROR;}};
const text=(v,max)=>typeof v==='string'&&v.length<=max;
function slots(value,preserveClientMetadata=false){
 if(!Array.isArray(value)||value.length!==5||new Set(value.map(s=>s?.role)).size!==5)throw Error('阵容位置格式不正确');
 const picked=new Set();
 return value.map(s=>{
  if(!roles.includes(s.role)||s.champion!==null&&!hero(s.champion)||typeof s.party!=='boolean'||typeof s.locked!=='boolean')throw Error('阵容内容格式不正确');
  if(s.champion&&picked.has(s.champion))throw Error('阵容中有重复英雄');if(s.champion)picked.add(s.champion);
  return {role:s.role,champion:s.champion,party:s.party,locked:!!s.champion&&s.locked,
   ...(preserveClientMetadata&&s.partyManual===true?{partyManual:true}:{}),
   ...(preserveClientMetadata&&s.champion&&s.automaticPosition===true?{automaticPosition:true}:{}),
   ...(preserveClientMetadata&&(s.champion||s.manualPosition===true)&&Number.isInteger(s.clientCellId)&&s.clientCellId>=0&&s.clientCellId<30?{clientCellId:s.clientCellId,...(s.manualPosition===true?{manualPosition:true}:{})}:{})};
 });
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
 const normalized={schema:1,favorites:value.favorites.map(favorite),excluded:[...new Set(value.excluded)],preparations:validatePreparations(value.preparations),
  preferences:{...(savedWindowBounds(p.mainBounds)?{mainBounds:savedWindowBounds(p.mainBounds)}:{}),...(savedWindowBounds(p.companionBounds)?{companionBounds:savedWindowBounds(p.companionBounds)}:{}),buildSource:normalizeBuildSource(p.buildSource),presentation:normalizePresentation(p.presentation),style:styles.includes(p.style)?p.style:'fun',autoCheck:p.autoCheck!==false,appUpdateCheck:p.appUpdateCheck!==false,updateMirror:mirrorPref(p.updateMirror),autoSync:p.autoSync!==false,chatNotice:p.chatNotice===undefined||p.chatNotice===true,installPath:p.installPath??defaultState().preferences.installPath,launchPath:p.launchPath||'',
   clientCompanion:p.clientCompanion!==false,companionWidth:[400,440,480,520,600].includes(p.companionWidth)?p.companionWidth:440,clickPrepare:p.clickPrepare!==false,heroClickHintDismissed:p.heroClickHintDismissed===true,includePreselected:p.includePreselected===true,flashSlot:['d','f'].includes(p.flashSlot)?p.flashSlot:'current',compactTeam:p.compactTeam!==false,autoArrange:p.autoArrange!==false,autoParty:p.autoParty!==false,partyIds:normalizePartyIds(p.partyIds),guideAutoShow:p.guideAutoShow!==false,guideEconomy:p.guideEconomy!==false,guideEquipment:p.guideEquipment!==false,guideSkills:p.guideSkills!==false,guideJungle:p.guideJungle!==false,postGamePopup:p.postGamePopup!==false,guideAfterGame:['hide','collapse','keep'].includes(p.guideAfterGame)?p.guideAfterGame:'hide',roomNick:sanitizeNick(p.roomNick)||'队友',relayUrl:normalizeRelayUrl(p.relayUrl)||'',roomAuto:p.roomAuto===undefined||p.roomAuto===true,
   guideHexRoutes:p.guideHexRoutes===true,guideHexScanPosition:p.guideHexScanPosition==='top'?'top':'bottom',
   ...(typeof p.sidebarCollapsed==='boolean'?{sidebarCollapsed:p.sidebarCollapsed}:{}),
   autoLive:p.autoLive!==false,ongoing:normalizeOngoingSettings(p.ongoing),familiarityMass:familiarMass(p.familiarityMass),pool:Array.isArray(p.pool)?[...new Set(p.pool.filter(hero))].slice(0,200):[],poolMode:['off','prefer','only'].includes(p.poolMode)?p.poolMode:'off',
   play:{difficulty:p.play?.difficulty==='easy'?'easy':'any',tempo:['early','teamfight','protect','poke','growth'].includes(p.play?.tempo)?p.play.tempo:'any',unusual:p.play?.unusual!==false,meleeBottom:p.play?.meleeBottom!==false},
   rolePools:Object.fromEntries(roles.map(role=>[role,{heroes:Array.isArray(p.rolePools?.[role]?.heroes)?[...new Set(p.rolePools[role].heroes.filter(hero))].slice(0,180):[],mode:['prefer','only'].includes(p.rolePools?.[role]?.mode)?p.rolePools[role].mode:'off'}])),
   ...(Number.isFinite(Date.parse(p.lastCheck))?{lastCheck:p.lastCheck}:{}),...(Number.isFinite(Date.parse(p.lastAppUpdateCheck))?{lastAppUpdateCheck:p.lastAppUpdateCheck}:{}),...(typeof p.dismissedAppVersion==='string'&&/^v?\d+\.\d+\.\d+$/.test(p.dismissedAppVersion)?{dismissedAppVersion:p.dismissedAppVersion}:{})},
  draft:value.draft?{slots:slots(value.draft.slots,true),...(validateEnemyRoles(value.draft.enemyRoles).length?{enemyRoles:validateEnemyRoles(value.draft.enemyRoles)}:{}),...(Number.isInteger(value.draft.referenceQueue)&&value.draft.referenceQueue>=0&&value.draft.referenceQueue<=10000?{referenceQueue:value.draft.referenceQueue}:{}),...(['party','context'].includes(value.draft.scopeSelection)?{scopeSelection:value.draft.scopeSelection}:{}),...(value.draft.preselection?{preselection:validatePregameIntent(value.draft.preselection)}:{}),...(validPartyCount(value.draft.partyCount)?{partyCount:value.draft.partyCount}:{}),...(value.draft.partyRangeMode!==undefined?{partyRangeMode:value.draft.partyRangeMode==='manual'?'manual':'auto'}:{}),...(validPartyCount(value.draft.partyAutoCount)?{partyAutoCount:value.draft.partyAutoCount}:{}),...(roles.includes(value.draft.playerPosition?.role)&&Number.isInteger(value.draft.playerPosition?.cellId)&&value.draft.playerPosition.cellId>=0&&value.draft.playerPosition.cellId<30?{playerPosition:{role:value.draft.playerPosition.role,cellId:value.draft.playerPosition.cellId}}:{}),...(value.draft.creativePlan?{creativePlan:validateCreativePlan(value.draft.creativePlan,slots(value.draft.slots,true),{allowUnknown:true})}:{}),...(typeof value.draft.clientGameId==='string'&&/^\d{1,20}$/.test(value.draft.clientGameId)&&Number(value.draft.clientGameId)>0?{clientGameId:value.draft.clientGameId}:{}),style:styles.includes(value.draft.style)?value.draft.style:'fun',scope:['party','context'].includes(value.draft.scopeSelection)?value.draft.scopeSelection:validPartyCount(value.draft.partyCount)?(value.draft.scope==='context'?'context':'party'):['solo','context','party','bot'].includes(value.draft.scope)?value.draft.scope:'context',...(value.draft.scope==='solo'||Object.hasOwn(value.draft,'soloRole')?{soloRole:roles.includes(value.draft.soloRole)?value.draft.soloRole:''}:{})}:null,
  ownedPageId:Number.isInteger(value.ownedPageId)&&value.ownedPageId>0?value.ownedPageId:null,guide:validateGuideState(value.guide)};
 if(normalized.draft&&value.draft.catalogChoice)normalized.draft.catalogChoice=validateCatalogChoice(value.draft.catalogChoice);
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
 for(const favorite of incoming.favorites)if(!favorites.some(f=>f.id===favorite.id))favorites.push(favorite);
 if(favorites.length>500)throw Error('导入后收藏将超过 500 项，整次导入已取消；原收藏与偏好保留');
 const explicit=key=>Object.hasOwn(backup.preferences||{},key);
 const style=explicit('style')?incoming.preferences.style:current.preferences.style;
 const preparations=[...(current.preparations||[])];
 for(const configuration of incoming.preparations)if(!storedPreparation(preparations,configuration))preparations.push(configuration);
 if(preparations.length>PREPARATION_LIMIT)throw Error(`导入后英雄配置将超过 ${PREPARATION_LIMIT} 项，整次导入已取消；原收藏与偏好保留`);
 return validateState({...current,favorites,preparations,
  excluded:[...new Set([...current.excluded,...incoming.excluded])].filter(id=>champions.some(c=>c.id===id)),
  preferences:{...current.preferences,style,...(explicit('buildSource')?{buildSource:incoming.preferences.buildSource}:{}),...(explicit('presentation')?{presentation:incoming.preferences.presentation}:{}),...(explicit('autoCheck')?{autoCheck:incoming.preferences.autoCheck}:{}),...(explicit('appUpdateCheck')?{appUpdateCheck:incoming.preferences.appUpdateCheck}:{}),...(explicit('autoSync')?{autoSync:incoming.preferences.autoSync}:{}),
   ...(typeof incoming.preferences.sidebarCollapsed==='boolean'||backup.preferences?.sidebarCollapsed===null?{sidebarCollapsed:incoming.preferences.sidebarCollapsed}:{}),
   ...(explicit('familiarityMass')?{familiarityMass:incoming.preferences.familiarityMass}:{}),
   ...(explicit('flashSlot')?{flashSlot:incoming.preferences.flashSlot}:{}),
   ...(Object.hasOwn(backup.preferences||{},'play')?{play:incoming.preferences.play}:{}),
   ...(Object.hasOwn(backup.preferences||{},'rolePools')?{rolePools:incoming.preferences.rolePools}:{}),
   ...(Object.hasOwn(backup.preferences||{},'autoLive')?{autoLive:incoming.preferences.autoLive}:{}),
   ...(Object.hasOwn(backup.preferences||{},'guideAutoShow')?{guideAutoShow:incoming.preferences.guideAutoShow}:{}),
   ...Object.fromEntries(['guideEconomy','guideEquipment','guideHexRoutes','guideHexScanPosition','guideSkills','guideJungle','postGamePopup'].filter(key=>explicit(key)).map(key=>[key,incoming.preferences[key]])),
   ...(Object.hasOwn(backup.preferences||{},'guideAfterGame')?{guideAfterGame:incoming.preferences.guideAfterGame}:{}),
   ...(Object.hasOwn(backup.preferences||{},'clientCompanion')?{clientCompanion:incoming.preferences.clientCompanion}:{}),
   ...(explicit('pool')?{pool:incoming.preferences.pool.filter(id=>champions.some(c=>c.id===id))}:{}),...(explicit('poolMode')?{poolMode:incoming.preferences.poolMode}:{})},
  draft:current.draft?{...current.draft,style}:null,
 });
}
