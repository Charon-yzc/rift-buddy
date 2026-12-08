import {isCurrentHexData,isReadableHexData} from './hex-data-current.mjs';
import {hexCatalogDisabled} from './hex-catalog.mjs';
import {validCurrentHexReference} from './builds.mjs';
import {augmentIndex,championIndex} from './client-dictionary.mjs';
const update='https://www.leagueoflegends.com/en-us/news/game-updates/league-of-legends-patch-26-21-notes/';
const missions='https://support.riotgames.com/en-us/league-of-legends/events/aram-mayhem-journey-to-stardom';
// Band progression unlocks are account conditions, not this game's Headliner
// or a complete champion/round offer pool. Completion is never inferred.
const unlocks=new Map([
 [3121,['Fruitify','Pentakill',0,1]],[3059,['NoManaNoProblem','Pentakill',0,2]],[3052,['HandsOffTheTalent','Pentakill',0,3]],
 [3094,['LichBrain','HEARTSTEEL',1000,1]],[3129,['SapMagic','HEARTSTEEL',1000,2]],[3150,['Upgrade_Stormsurge','HEARTSTEEL',1000,3]],
 [3134,['LonelyWarrior','True Damage',3200,1]],[3081,['WeaponOfDestiny','True Damage',3200,2]],[3016,['ThirdTimesTheHarm','True Damage',3200,3]],
 [3025,['Sound_Barrier','K/DA',5800,1]],[3063,['GiftoftheDrowned','K/DA',5800,2]],[3118,['ArcaneAxiom','K/DA',5800,3]],
]);
const skills=new Map([[3170,'Q'],[3171,'W'],[3172,'E'],[3173,'R']]);
const ORDINARY_ACQ=Object.freeze({kind:'ordinary',displayable:true,ordinaryOption:true,manualOption:true});
const UNVERIFIED_SPECIAL_ACQ=Object.freeze({kind:'unverified-special',displayable:false,ordinaryOption:false,manualOption:false});
const UNKNOWN_ACQ=Object.freeze({kind:'unknown',displayable:true,ordinaryOption:false,manualOption:true,note:'当前版本的普通获取资格尚未确认；仅手动记录局内实际出现或已选的强化。'});
const PLACEHOLDER_ACQ=Object.freeze({kind:'placeholder',displayable:false,ordinaryOption:false,sourceUrl:update});

const catalogViewsCache=new WeakMap();

export function hexAugmentAcquisition(data,augment){
 if(!augment)return ORDINARY_ACQ;
 const current=isCurrentHexData(data);
 // Withdrawing an explanation cannot promote a system record into an ordinary
 // offer. Preserve the ID/namespace boundary even if source identity drifts.
 const keyStr=augment.key||'';
 const system=skills.has(augment.id)||augment.id===3176||keyStr.startsWith('GoH_PentakillAug_');
 if(system&&(!current||augment.key!==(augment.id===3176?'GoH_PentakillAug_Generic':'GoH_PentakillAug_'+skills.get(augment.id))))return UNVERIFIED_SPECIAL_ACQ;
 if(!current)return UNKNOWN_ACQ;
 if(augment.id===3176&&augment.key==='GoH_PentakillAug_Generic')return PLACEHOLDER_ACQ;
 const slot=skills.get(augment.id);
 if(slot&&augment.key==='GoH_PentakillAug_'+slot)return Object.freeze({kind:'headliner-skill',displayable:true,ordinaryOption:false,slot,note:`Pentakill 主秀的${slot}技能增强记录，来自开局或18级的技能增强，不作为普通三选一；本局绑定技能以游戏为准。`,sourceUrl:update});
 const row=unlocks.get(augment.id);
 if(row&&augment.key===row[0])return Object.freeze({...ORDINARY_ACQ,unlock:Object.freeze({band:row[1],fame:row[2],milestone:row[3],completion:'unknown'}),note:`${row[1]}乐队轨道第${row[3]}个里程碑解锁；轨道开启需${row[2]}声望。完成状态未知，以客户端为准；与本局主秀分别核对。`,sourceUrl:missions});
 return ORDINARY_ACQ;
}

function getCachedCatalogViews(data){
 const augments=data?.augments;
 const current=isCurrentHexData(data);
 const readable=current||isReadableHexData(data);
 if(!readable||!Array.isArray(augments))return null;
 const augmentDesc=data.sources?.augmentDescriptions??null;
 const cached=catalogViewsCache.get(augments);
 if(
  cached&&
  cached.patch===data.patch&&
  cached.version===data.version&&
  cached.augmentError===data.augmentError&&
  cached.augmentVersion===data.augmentVersion&&
  cached.augmentDesc===augmentDesc&&
  cached.current===current&&
  cached.len===augments.length
 ){
  let same=true;
  for(let i=0;i<augments.length;i++){
   const a=augments[i];
   if(a!==cached.refs[i]||a?.id!==cached.ids[i]||a?.key!==cached.keys[i]||a?.catalogEnabled!==cached.enabled[i]){same=false;break;}
  }
  if(same)return cached;
 }
 const handbookEntriesAll=[],handbookAll=[],handbookEnabled=[],ordinaryAll=[],ordinaryEnabled=[],manualAll=[],manualEnabled=[];
 const refs=new Array(augments.length),ids=new Array(augments.length),keys=new Array(augments.length),enabled=new Array(augments.length);
 for(let i=0;i<augments.length;i++){
  const a=augments[i];
  refs[i]=a;ids[i]=a?.id;keys[i]=a?.key;enabled[i]=a?.catalogEnabled;
  const acq=hexAugmentAcquisition(data,a);
  if(!acq.displayable)continue;
  const isDisabled=hexCatalogDisabled(data,a);
  handbookEntriesAll.push(Object.freeze({augment:a,acquisition:acq,disabled:isDisabled}));
  handbookAll.push(a);
  if(!isDisabled)handbookEnabled.push(a);
  if(acq.ordinaryOption){
   ordinaryAll.push(a);
   if(!isDisabled)ordinaryEnabled.push(a);
  }
  if(acq.manualOption){
   manualAll.push(a);
   if(!isDisabled)manualEnabled.push(a);
  }
 }
 const entry={
  patch:data.patch,
  version:data.version,
  augmentError:data.augmentError,
  augmentVersion:data.augmentVersion,
  augmentDesc,
  current,
  len:augments.length,
  refs,ids,keys,enabled,
  handbookEntriesAll,
  handbookAll,
  handbookEnabled,
  ordinaryAll,
  ordinaryEnabled,
  manualAll,
  manualEnabled,
 };
 catalogViewsCache.set(augments,entry);
 return entry;
}

// Disabled catalogue records remain in the immutable source for diagnostics and
// explicitly entered live choices, never in browse/recommendation pickers.
export const hexHandbookAugments=(data,{includeDisabled=false}={})=>{
 const views=getCachedCatalogViews(data);
 if(!views)return [];
 return (includeDisabled?views.handbookAll:views.handbookEnabled).slice();
};
export const hexOrdinaryAugments=(data,{includeDisabled=false}={})=>{
 const views=getCachedCatalogViews(data);
 if(!views)return [];
 return (includeDisabled?views.ordinaryAll:views.ordinaryEnabled).slice();
};
export const hexManualAugments=(data,{includeDisabled=false}={})=>{
 const views=getCachedCatalogViews(data);
 if(!views)return [];
 return (includeDisabled?views.manualAll:views.manualEnabled).slice();
};
export function hexCurrentAugmentIds(data,ids){
 if(!isCurrentHexData(data)&&!isReadableHexData(data)||!Array.isArray(ids))return [];
 const byId=augmentIndex(data.augments).byId;
 const seen=new Set(),out=[];
 for(let i=0;i<ids.length;i++){
  const id=ids[i];
  if(seen.has(id))continue;
  seen.add(id);
  const a=byId.get(id);
  if(a&&hexAugmentAcquisition(data,a).displayable&&!hexCatalogDisabled(data,a))out.push(id);
 }
 return out;
}
// Hide obsolete Hex favorites without deleting personal files or changing
// collection indices used by the existing open/delete actions.
export function hexFavoriteIsCurrent(data,favorite){
 if(favorite?.type!=='hex'&&!(favorite?.type==='build'&&favorite.mode==='hex'))return true;
 if(!/^\d+\.\d+\.\d+$/.test(favorite.version||'')||favorite.version.split('.').slice(0,2).join('.')!==data.patch)return false;
 if(!isCurrentHexData(data)){
  // A current source build is readable without renewing old effect reviews.
  // Authored recipes and augment-only favorites still need reviewed rules.
  if(favorite.type!=='build'||favorite.comboId||favorite.creativePlan||favorite.sharedEquipment||favorite.loadoutId&&favorite.loadoutId!=='default')return false;
  const champion=championIndex(data.champions).byId.get(favorite.champion);
  if(!validCurrentHexReference(data.hexBuilds?.[favorite.champion],champion,data))return false;
  return ['augmentIds','compareIds','ownedAugmentIds'].every(key=>favorite[key]===undefined||Array.isArray(favorite[key])&&hexCurrentAugmentIds(data,favorite[key]).length===favorite[key].length);
 }
 if(favorite.type!=='hex')return true;
 return Array.isArray(favorite.augments)&&favorite.augments.length>0&&hexCurrentAugmentIds(data,favorite.augments).length===favorite.augments.length;
}

export const hexHandbookAugmentEntries=data=>getCachedCatalogViews(data)?.handbookEntriesAll.slice()||[];
