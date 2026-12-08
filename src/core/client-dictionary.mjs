// Public display metadata only. It must never replace the signed game snapshot,
// qualify a new champion for recommendations, or become an installer/export.
const root='https://raw.communitydragon.org/latest/plugins/rcp-be-lol-game-data/global/default/';
const number=value=>Number.isSafeInteger(Number(value))&&Number(value)>0&&Number(value)<=1000000?Number(value):null;
const text=(value,max)=>typeof value==='string'?value.replace(/[\x00-\x1f\x7f]/g,'').trim().slice(0,max):'';
const price=value=>typeof value==='number'&&Number.isFinite(value)&&value>=0&&value<=1000000?value:null;

const championIndexes=new WeakMap();
const itemIndexes=new WeakMap();
const runeIndexes=new WeakMap();
const augmentIndexes=new WeakMap();
const forbidMutation=()=>{throw new TypeError('Cached index map is read-only');};
function lockMap(map){
 Object.defineProperties(map,{set:{value:forbidMutation},delete:{value:forbidMutation},clear:{value:forbidMutation}});
 return map;
}

function getChampionIndex(list){
 if(!Array.isArray(list))return null;
 let cached=championIndexes.get(list);
 if(cached&&cached.length===list.length){
  let same=true;
  for(let i=0;i<list.length;i++){
   const c=list[i];
   if(c!==cached.refs[i]||c?.id!==cached.ids[i]||c?.key!==cached.keys[i]){same=false;break;}
  }
  if(same)return cached;
 }
 const byId=new Map(),byKey=new Map(),mapById=new Map(),mapByKey=new Map();
 const refs=new Array(list.length),ids=new Array(list.length),keys=new Array(list.length);
 for(let i=0;i<list.length;i++){
  const c=list[i];refs[i]=c;ids[i]=c?.id;keys[i]=c?.key;
  if(!c)continue;
  if(c.id!==undefined&&!byId.has(c.id)){byId.set(c.id,i);mapById.set(c.id,c);}
  const k=Number(c.key);if(Number.isSafeInteger(k)&&k>0&&!byKey.has(k)){byKey.set(k,i);mapByKey.set(k,c);}
 }
 lockMap(mapById);lockMap(mapByKey);
 cached={length:list.length,refs,ids,keys,byId,byKey,mapById,mapByKey,objectMaps:Object.freeze({byId:mapById,byKey:mapByKey})};
 championIndexes.set(list,cached);
 return cached;
}

export function championById(list,id){
 if(!Array.isArray(list)||id===undefined||id===null)return undefined;
 const idx=getChampionIndex(list),pos=idx.byId.get(id);
 return pos!==undefined?list[pos]:undefined;
}

export function championByKey(list,keyValue){
 if(!Array.isArray(list))return undefined;
 const k=number(keyValue);if(!k)return undefined;
 const idx=getChampionIndex(list),pos=idx.byKey.get(k);
 return pos!==undefined?list[pos]:undefined;
}

const EMPTY_CHAMPION_INDEX=Object.freeze({byId:lockMap(new Map()),byKey:lockMap(new Map())});
export function championIndex(list){
 const idx=getChampionIndex(list);
 return idx?idx.objectMaps:EMPTY_CHAMPION_INDEX;
}
export function championIdMap(list){
 const idx=getChampionIndex(list);
 return idx?idx.mapById:EMPTY_CHAMPION_INDEX.byId;
}

export function runeIndex(trees){
 if(!Array.isArray(trees))return {byId:new Map(),byStringId:new Map(),names:new Map(),keystones:new Map(),treesById:new Map()};
 let cached=runeIndexes.get(trees);
 if(cached&&cached.length===trees.length){
  let same=true,runeCursor=0;
  for(let i=0;i<trees.length&&same;i++){
   const t=trees[i];
   if(t!==cached.refs[i]||t?.id!==cached.treeIds[i]||t?.slots!==cached.slotRefs[i]){same=false;break;}
   const slots=Array.isArray(t?.slots)?t.slots:[];
   if(slots.length!==cached.slotLens[i]){same=false;break;}
   for(let s=0;s<slots.length;s++){
    const runes=Array.isArray(slots[s]?.runes)?slots[s].runes:[];
    if(slots[s]?.runes!==cached.runeArrayRefs[cached.slotOffset[i]+s]||runes.length!==cached.runeArrayLens[cached.slotOffset[i]+s]){same=false;break;}
    for(let r=0;r<runes.length;r++){
     const rune=runes[r];
     if(rune!==cached.runeRefs[runeCursor]||rune?.id!==cached.runeIds[runeCursor]||rune?.name!==cached.runeNames[runeCursor]){same=false;break;}
     runeCursor++;
    }
    if(!same)break;
   }
  }
  if(same&&runeCursor===cached.runeRefs.length)return cached.view;
 }
 const byId=new Map(),byStringId=new Map(),names=new Map(),keystones=new Map(),treesById=new Map();
 const refs=[],treeIds=[],slotRefs=[],slotLens=[],slotOffset=[],runeArrayRefs=[],runeArrayLens=[],runeRefs=[],runeIds=[],runeNames=[];
 for(let i=0;i<trees.length;i++){
  const tree=trees[i];
  refs.push(tree);treeIds.push(tree?.id);slotRefs.push(tree?.slots);slotOffset.push(runeArrayRefs.length);
  if(!tree){slotLens.push(0);continue;}
  treesById.set(tree.id,tree);
  const slots=Array.isArray(tree.slots)?tree.slots:[];
  slotLens.push(slots.length);
  for(let s=0;s<slots.length;s++){
   const rawRunes=slots[s]?.runes;
   const runes=Array.isArray(rawRunes)?rawRunes:[];
   runeArrayRefs.push(rawRunes);runeArrayLens.push(runes.length);
   for(let j=0;j<runes.length;j++){
    const r=runes[j];
    runeRefs.push(r);runeIds.push(r?.id);runeNames.push(r?.name);
    if(!r)continue;
    byId.set(r.id,r);
    byStringId.set(String(r.id),r);
    names.set(r.id,r.name);
    if(s===0&&!keystones.has(r.id))keystones.set(r.id,r);
   }
  }
 }
 lockMap(byId);lockMap(byStringId);lockMap(names);lockMap(keystones);lockMap(treesById);
 const view=Object.freeze({byId,byStringId,names,keystones,treesById});
 cached={length:trees.length,refs,treeIds,slotRefs,slotLens,slotOffset,runeArrayRefs,runeArrayLens,runeRefs,runeIds,runeNames,view};
 runeIndexes.set(trees,cached);
 return view;
}

export const runeMap=trees=>runeIndex(trees).byId;
export const runeNameMap=trees=>runeIndex(trees).names;

const EMPTY_AUGMENT_INDEX=Object.freeze({byId:lockMap(new Map()),byStringId:lockMap(new Map())});
function getAugmentIndex(list){
 if(!Array.isArray(list))return null;
 let cached=augmentIndexes.get(list);
 if(cached&&cached.length===list.length){
  let same=true;
  for(let i=0;i<list.length;i++){
   const a=list[i];
   if(a!==cached.refs[i]||a?.id!==cached.ids[i]){same=false;break;}
  }
  if(same)return cached;
 }
 const byId=new Map(),byStringId=new Map(),mapById=new Map(),mapByStringId=new Map();
 const refs=new Array(list.length),ids=new Array(list.length);
 for(let i=0;i<list.length;i++){
  const a=list[i];refs[i]=a;ids[i]=a?.id;
  if(!a)continue;
  if(!byId.has(a.id)){byId.set(a.id,i);mapById.set(a.id,a);}
  const s=String(a.id);if(!byStringId.has(s)){byStringId.set(s,i);mapByStringId.set(s,a);}
 }
 lockMap(mapById);lockMap(mapByStringId);
 cached={length:list.length,refs,ids,byId,byStringId,objectMaps:Object.freeze({byId:mapById,byStringId:mapByStringId})};
 augmentIndexes.set(list,cached);
 return cached;
}
export function augmentIndex(list){
 const idx=getAugmentIndex(list);
 return idx?idx.objectMaps:EMPTY_AUGMENT_INDEX;
}
export function augmentById(list,id){
 if(!Array.isArray(list)||id===undefined||id===null)return undefined;
 const cached=getAugmentIndex(list);
 const pos=cached.byId.get(id)??cached.byStringId.get(String(id));
 return pos!==undefined?list[pos]:undefined;
}

function findClientChampion(list,value,key){
 if(!Array.isArray(list))return null;
 const idx=getChampionIndex(list);
 const posId=idx.byId.get(value);
 if(posId!==undefined)return list[posId];
 if(key!==null){const posKey=idx.byKey.get(key);if(posKey!==undefined)return list[posKey];}
 return null;
}

function findClientItem(list,key){
 if(!Array.isArray(list)||!key)return null;
 let cached=itemIndexes.get(list);
 let valid=false;
 if(cached&&cached.length===list.length){
  valid=true;
  for(let i=0;i<list.length;i++){
   const item=list[i];
   if(item!==cached.refs[i]||item?.id!==cached.ids[i]){valid=false;break;}
  }
 }
 if(!valid){
  const byId=new Map(),refs=new Array(list.length),ids=new Array(list.length);
  for(let i=0;i<list.length;i++){const item=list[i];refs[i]=item;ids[i]=item?.id;if(item&&!byId.has(item.id))byId.set(item.id,i);}
  cached={length:list.length,refs,ids,byId};
  itemIndexes.set(list,cached);
 }
 const pos=cached.byId.get(key);
 return pos!==undefined?list[pos]:null;
}

export function championIcon(value){const id=number(value);return id?root+'v1/champion-icons/'+id+'.png':'';}
function itemIcon(value){
 if(typeof value!=='string'||!value.startsWith('/lol-game-data/assets/'))return '';
 const relative=value.slice('/lol-game-data/assets/'.length).toLowerCase();
 return relative.length<=300&&/^assets\/items\/icons2d\/[a-z0-9_./-]+\.png$/.test(relative)&&!relative.split('/').some(part=>part==='..'||part==='.')?root+relative:'';
}
export function normalizeClientDictionary(championsRaw,itemsRaw){
 const champions=[],items=[],seenHeroes=new Set(),seenItems=new Set();
 if(Array.isArray(championsRaw)&&championsRaw.length<=500)for(const c of championsRaw){
  const key=number(c?.id);if(!key||seenHeroes.has(key))continue;
  const id=typeof c.alias==='string'&&/^[A-Za-z][A-Za-z0-9]{0,39}$/.test(c.alias)?c.alias:'Champion'+key;
  champions.push({id,key,clientOnly:true,name:text(c.name,64)||'英雄 '+key,title:text(c.title,128),icon:championIcon(key)});seenHeroes.add(key);
 }
 if(Array.isArray(itemsRaw)&&itemsRaw.length<=25000)for(const item of itemsRaw){
  const id=number(item?.id);if(!id||seenItems.has(id))continue;
  const gold=Object.fromEntries([['base',price(item.price)],['total',price(item.priceTotal)],['sell',price(item.sellPrice)]].filter(([,cost])=>cost!==null));
  items.push({id,clientOnly:true,name:text(item.name,64)||'装备 '+id,description:text(item.description,2000),icon:itemIcon(item.iconPath),...(Object.keys(gold).length?{gold}:{})});seenItems.add(id);
 }
 return champions.length||items.length?{champions,items}:null;
}
export function clientChampion(data,value){
 const key=number(value);
 const known=findClientChampion(data?.champions,value,key);if(known)return known;
 const live=findClientChampion(data?.clientDictionary?.champions,value,key);if(live)return live;
 return key?{id:'Champion'+key,key,clientOnly:true,name:'英雄 '+key,title:'',icon:championIcon(key)}:null;
}
export function clientItem(data,value){return data?.items?.[value]||findClientItem(data?.clientDictionary?.items,number(value))||null;}
export function installClientDictionary(data,value){
 if(data.clientDictionary===value||JSON.stringify(data.clientDictionary??null)===JSON.stringify(value??null))return false;
 data.clientDictionary=value??null;return true;
}
