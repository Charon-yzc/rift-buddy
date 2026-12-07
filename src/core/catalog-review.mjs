import {fingerprint,reuseUnchangedJSON} from './content-fingerprint.mjs';
import {captureMechanicSourceAnchor,mechanicSourceInput,validMechanicSourceAnchor} from './mechanic-source.mjs';
export {fingerprint} from './content-fingerprint.mjs';

const lookupGetter=Object.prototype.__lookupGetter__;
const lookupSetter=Object.prototype.__lookupSetter__;
const propIsEnumerable=Object.prototype.propertyIsEnumerable;

function firstById(rows){
 const byId=new Map();
 for(const row of rows){
  const id=row.id;
  // Match Array.find's first result and strict equality.
  if(!Number.isNaN(id)&&!byId.has(id))byId.set(id,row);
 }
 return byId;
}

// Share only within a review of one catalog and game-data snapshot.
export function createCatalogReviewIndex(catalog,data){
 const runes=[];
 for(let i=0;i<data.runes.length;i++){
  const slots=data.runes[i].slots;
  for(let j=0;j<slots.length;j++){
   const rs=slots[j].runes;
   for(let k=0;k<rs.length;k++)runes.push(rs[k]);
  }
 }
 return {
  championsById:firstById(data.champions),
  runesById:firstById(runes),
  loadoutsById:firstById(catalog?.loadouts||[]),
  recordCache:new Map(),recordSources:new Map(),hashCache:new Map(),sourceCache:new Map(),
  loadoutRecords:new Map(),loadoutHashes:new Map(),
 };
}

const championRecord=champion=>({stats:champion.stats,mechanics:champion.mechanics});
const itemRecord=item=>({description:item.description,stats:item.stats,gold:item.gold,from:item.from,specialRecipe:item.specialRecipe,maps:item.maps,inStore:item.inStore,requiredChampion:item.requiredChampion,requiredAlly:item.requiredAlly});
const runeRecord=rune=>({name:rune.name,description:rune.longDesc||rune.shortDesc});
const recordHashes=new WeakMap(),championSources=new WeakMap(),anchorHashes=new WeakMap();
const arraySome=Array.prototype.some;

function dependencyValue(index,key,source,project,hashes){
 if(index.recordSources.get(key)!==source||!index.recordCache.has(key)){
  index.recordSources.set(key,source);
  index.recordCache.set(key,source?project(source):null);
  index.hashCache.delete(key);
 }
 const record=index.recordCache.get(key);
 if(!hashes)return record;
 if(!index.hashCache.has(key)){
  const hash=reuseUnchangedJSON(recordHashes,source,record,()=>fingerprint(record));
  index.hashCache.set(key,hash);
 }
 return index.hashCache.get(key);
}

function collectDependencies(entry,catalog,data,index,hashes){
 const {championsById,runesById,loadoutsById}=index,result={};
 const byLoadout=hashes?index.loadoutHashes:index.loadoutRecords;
 const members=entry.champion?[{champion:entry.champion}]:entry.members|| (entry.carry?[{champion:entry.carry,loadoutId:entry.loadouts.bottom},{champion:entry.support,loadoutId:entry.loadouts.support}]:entry.champions.map(champion=>({champion,loadoutId:entry.id})));
 const configs=entry.champion?[]:entry.champions?[entry]:members.map(m=>loadoutsById.get(m.loadoutId)).filter(Boolean);
 for(const {champion} of members){
  const key='champion:'+champion;
  result[key]=dependencyValue(index,key,championsById.get(champion),championRecord,hashes);
 }
 for(const loadout of configs){
  const saved=byLoadout.get(loadout);
  if(saved){Object.assign(result,saved);continue;}
  const dependencies={};
  const addItem=id=>{
   const key='item:'+id;
   dependencies[key]=dependencyValue(index,key,data.items[id],itemRecord,hashes);
  };
  for(let i=0;i<loadout.items.length;i++)addItem(loadout.items[i]);
  addItem(loadout.boots);
  for(let i=0;i<loadout.late.length;i++)addItem(loadout.late[i]);
  if(loadout.early)for(let i=0;i<loadout.early.length;i++)addItem(loadout.early[i]);
  for(const runeKey of loadout.runes)for(const id of catalog.runes[runeKey]?.page.selectedPerkIds||[]){
   if(id<5000||id>5013){
    const key='rune:'+id;
    dependencies[key]=dependencyValue(index,key,runesById.get(id),runeRecord,hashes);
   }
  }
  byLoadout.set(loadout,dependencies);
  Object.assign(result,dependencies);
 }
 return result;
}

export function dependencyRecords(entry,catalog,data,index=createCatalogReviewIndex(catalog,data)){
 return collectDependencies(entry,catalog,data,index,false);
}

export function reviewBaseline(entry,catalog,data,index=createCatalogReviewIndex(catalog,data)){
 return collectDependencies(entry,catalog,data,index,true);
}

export function reviewSourceAnchors(entry,catalog,data,options){
 const index=createCatalogReviewIndex(catalog,data),records=dependencyRecords(entry,catalog,data,index);
 return Object.fromEntries(Object.entries(records).filter(([id])=>id.startsWith('champion:')).map(([id,value])=>{
  const champion=index.championsById.get(id.slice(9));if(!champion)throw Error('英雄资料不完整，保留原复核记录');
  return [champion.id,captureMechanicSourceAnchor(champion,data.patch,fingerprint(value),options)];
 }));
}

// Current source inputs and most reviewed inputs contain the same primitive fields.
// Other shapes still use the original fingerprint comparison, including collisions.
function sameSourceRecord(current,reviewed,nested=false){
 if(!reviewed||Object.getPrototypeOf(reviewed)!==Object.prototype)return false;
 const keys=Object.keys(current);
 if(keys.length!==Object.keys(reviewed).length)return false;
 for(let i=0;i<keys.length;i++){
  const key=keys[i];
  if(!Object.hasOwn(reviewed,key)||!propIsEnumerable.call(reviewed,key)||lookupGetter.call(reviewed,key)||lookupSetter.call(reviewed,key))return false;
  const value=current[key],reviewedValue=reviewed[key];
  if(!nested&&(key==='character'||key==='dataDragon')){
   if(!sameSourceRecord(value,reviewedValue,true))return false;
  }else if(!Object.is(value,reviewedValue)||value!==null&&typeof value!=='string'&&typeof value!=='number'&&typeof value!=='boolean')return false;
 }
 return true;
}

function indexedSourceMatches(index,champion,patch,anchor,legacyFingerprint){
 if(!anchor||anchor.legacyFingerprint!==legacyFingerprint)return false;
 const sources=index.sourceCache;
 let source=sources.get(champion);
 const plain=!('toJSON' in Object.prototype);
 const sameInput=source?.input&&plain&&sameSourceRecord(source.input,anchor.input);
 const prior=source?.verifiedAnchor;
 if(sameInput&&prior&&prior.schema===anchor.schema&&prior.kind===anchor.kind&&prior.reviewCoverage===anchor.reviewCoverage&&prior.legacyFingerprint===anchor.legacyFingerprint&&prior.observedAt===anchor.observedAt)return true;
 if(!validMechanicSourceAnchor(anchor))return false;
 if(source===undefined){
  const read=()=>mechanicSourceInput(champion,patch);
  const field=champion&&Object.getOwnPropertyDescriptor(champion,'mechanicSource');
  const id=champion&&Object.getOwnPropertyDescriptor(champion,'id');
  const spells=field?.value&&Object.getOwnPropertyDescriptor(field.value,'spells')?.value;
  // Validation reads spells.some in addition to the indices later serialized.
  const plainSpells=Array.isArray(spells)&&Object.getPrototypeOf(spells)===Array.prototype&&!Object.hasOwn(spells,'some')&&Array.prototype.some===arraySome;
  const input=plainSpells&&id&&Object.hasOwn(id,'value')?
   reuseUnchangedJSON(championSources,champion,{id:id.value,patch,source:field.value},read):read();
  source={input,hash:undefined};
  sources.set(champion,source);
 }
 if(!source.input)return false;
 if(sameInput||sameInput===undefined&&plain&&sameSourceRecord(source.input,anchor.input)){
  const {schema,kind,reviewCoverage,legacyFingerprint,observedAt}=anchor;
  source.verifiedAnchor={schema,kind,reviewCoverage,legacyFingerprint,observedAt};
  return true;
 }
 source.hash??=fingerprint(source.input);
 const anchorHash=reuseUnchangedJSON(anchorHashes,anchor,anchor.input,()=>fingerprint(anchor.input));
 return source.hash===anchorHash;
}

export function dependencyChanges(entry,catalog,data,index=createCatalogReviewIndex(catalog,data)){
 const {championsById,runesById}=index;
 const current=reviewBaseline(entry,catalog,data,index),prior=entry.reviewBaseline,ids=Object.keys(current),changes=[];
 if(prior){
  const addChange=id=>{
   const [kind,key]=id.split(':');
   const name=kind==='champion'?championsById.get(key)?.name:kind==='item'?data.items[key]?.name:runesById.get(Number(key))?.name;
   changes.push({kind,id:key,name:name||key,reason:!(id in current)?'方案依赖已变化':Object.hasOwn(prior,id)?'资料内容发生变化':'新增依赖，需复核'});
  };
  for(const id of ids)if(current[id]!==prior[id])addChange(id);
  for(const id of Object.keys(prior))if(!Object.hasOwn(current,id)&&current[id]!==prior[id])addChange(id);
 }
 for(const id of ids){
  if(!id.startsWith('champion:'))continue;
  const key=id.slice(9),champion=championsById.get(key);
  const monitored=data.mechanicSourceRevision!==undefined||entry.reviewSourceAnchors||champion?.mechanicSource;
  if(!monitored||changes.some(row=>row.kind==='champion'&&row.id===key))continue;
  const compatible=(data.mechanicSourceRevision===undefined||data.mechanicSourceRevision===1)&&indexedSourceMatches(index,champion,data.patch,entry.reviewSourceAnchors?.[key],prior?.[id]);
  if(!compatible)changes.push({kind:'champion',id:key,name:champion?.name||key,reason:'角色源变化或检测锚点缺失，需复核'});
 }
 return changes;
}
