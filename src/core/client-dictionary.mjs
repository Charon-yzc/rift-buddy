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

function getChampionIndex(list){
 if(!Array.isArray(list))return null;
 let cached=championIndexes.get(list);
 if(cached&&cached.length===list.length&&cached.first===list[0]&&cached.last===list[list.length-1])return cached;
 const byId=new Map(),byKey=new Map(),mapById=new Map(),mapByKey=new Map();
 for(let i=0;i<list.length;i++){
  const c=list[i];if(!c)continue;
  if(c.id!==undefined&&!byId.has(c.id)){byId.set(c.id,i);mapById.set(c.id,c);}
  const k=Number(c.key);if(Number.isSafeInteger(k)&&k>0&&!byKey.has(k)){byKey.set(k,i);mapByKey.set(k,c);}
 }
 cached={length:list.length,first:list[0],last:list[list.length-1],byId,byKey,mapById,mapByKey,objectMaps:{byId:mapById,byKey:mapByKey}};
 championIndexes.set(list,cached);
 return cached;
}

export function championById(list,id){
 if(!Array.isArray(list)||id===undefined||id===null)return undefined;
 const idx=getChampionIndex(list),pos=idx.byId.get(id);
 if(pos!==undefined){const c=list[pos];if(c&&c.id===id)return c;return list.find(v=>v?.id===id);}
 return undefined;
}

export function championByKey(list,keyValue){
 if(!Array.isArray(list))return undefined;
 const k=number(keyValue);if(!k)return undefined;
 const idx=getChampionIndex(list),pos=idx.byKey.get(k);
 if(pos!==undefined){const c=list[pos];if(c&&Number(c.key)===k)return c;return list.find(v=>Number(v?.key)===k);}
 return undefined;
}

const EMPTY_CHAMPION_INDEX=Object.freeze({byId:new Map(),byKey:new Map()});
export function championIndex(list){
 const idx=getChampionIndex(list);
 return idx?idx.objectMaps:EMPTY_CHAMPION_INDEX;
}
export function championIdMap(list){
 const idx=getChampionIndex(list);
 return idx?idx.mapById:new Map();
}

export function runeIndex(trees){
 if(!Array.isArray(trees))return {byId:new Map(),byStringId:new Map(),names:new Map(),keystones:new Map(),treesById:new Map()};
 let cached=runeIndexes.get(trees);
 if(cached&&cached.length===trees.length&&trees.every((t,i)=>t===cached.refs[i]))return cached;
 const byId=new Map(),byStringId=new Map(),names=new Map(),keystones=new Map(),treesById=new Map();
 for(const tree of trees){
  if(!tree)continue;
  treesById.set(tree.id,tree);
  const slots=Array.isArray(tree.slots)?tree.slots:[];
  for(let s=0;s<slots.length;s++){
   const runes=Array.isArray(slots[s]?.runes)?slots[s].runes:[];
   for(const r of runes){
    if(!r)continue;
    byId.set(r.id,r);
    byStringId.set(String(r.id),r);
    names.set(r.id,r.name);
    if(s===0&&!keystones.has(r.id))keystones.set(r.id,r);
   }
  }
 }
 cached={length:trees.length,refs:trees.slice(),byId,byStringId,names,keystones,treesById};
 runeIndexes.set(trees,cached);
 return cached;
}

export const runeMap=trees=>runeIndex(trees).byId;
export const runeNameMap=trees=>runeIndex(trees).names;

const EMPTY_AUGMENT_INDEX=Object.freeze({byId:new Map(),byStringId:new Map()});
function getAugmentIndex(list){
 if(!Array.isArray(list))return null;
 let cached=augmentIndexes.get(list);
 if(cached&&cached.length===list.length&&cached.first===list[0]&&cached.last===list[list.length-1])return cached;
 const byId=new Map(),byStringId=new Map(),mapById=new Map(),mapByStringId=new Map();
 for(let i=0;i<list.length;i++){
  const a=list[i];if(!a)continue;
  if(!byId.has(a.id)){byId.set(a.id,i);mapById.set(a.id,a);}
  const s=String(a.id);if(!byStringId.has(s)){byStringId.set(s,i);mapByStringId.set(s,a);}
 }
 cached={length:list.length,first:list[0],last:list[list.length-1],byId,byStringId,objectMaps:{byId:mapById,byStringId:mapByStringId}};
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
 if(pos!==undefined){const a=list[pos];if(a&&(a.id===id||String(a.id)===String(id)))return a;return list.find(v=>v&&(v.id===id||String(v.id)===String(id)));}
 return undefined;
}

function findClientChampion(list,value,key){
 if(!Array.isArray(list))return null;
 const idx=getChampionIndex(list);
 const posId=idx.byId.get(value);
 if(posId!==undefined){const c=list[posId];if(c&&c.id===value)return c;}
 if(key!==null){const posKey=idx.byKey.get(key);if(posKey!==undefined){const c=list[posKey];if(c&&Number(c.key)===key)return c;}}
 return null;
}

function findClientItem(list,key){
 if(!Array.isArray(list)||!key)return null;
 let cached=itemIndexes.get(list);
 if(!cached||cached.length!==list.length||cached.first!==list[0]||cached.last!==list[list.length-1]){
  const byId=new Map();
  for(let i=0;i<list.length;i++){const item=list[i];if(item&&!byId.has(item.id))byId.set(item.id,i);}
  cached={length:list.length,first:list[0],last:list[list.length-1],byId};
  itemIndexes.set(list,cached);
 }
 const pos=cached.byId.get(key);
 if(pos!==undefined){const item=list[pos];if(item&&item.id===key)return item;return list.find(v=>v?.id===key)||null;}
 return null;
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
