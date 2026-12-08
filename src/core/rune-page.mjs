export const SHARD_ROWS=[[5008,5005,5007],[5008,5010,5001],[5011,5013,5001]];
const SHARD_SETS=SHARD_ROWS.map(row=>new Set(row));
const treeIndexes=new WeakMap();

function getTreeIndex(trees){
 if(!Array.isArray(trees))return null;
 let cached=treeIndexes.get(trees);
 if(cached&&cached.length===trees.length){
  let same=true,runeCursor=0;
  for(let i=0;i<trees.length&&same;i++){
   const t=trees[i];
   if(t!==cached.refs[i]||t?.id!==cached.treeIds[i]||t?.slots!==cached.slotRefs[i]){same=false;break;}
   const slots=Array.isArray(t?.slots)?t.slots:[];
   if(slots.length!==cached.slotLens[i]){same=false;break;}
   for(let s=0;s<slots.length;s++){
    const rawRunes=slots[s]?.runes;
    const runes=Array.isArray(rawRunes)?rawRunes:[];
    if(rawRunes!==cached.runeArrayRefs[cached.slotOffset[i]+s]||runes.length!==cached.runeArrayLens[cached.slotOffset[i]+s]){same=false;break;}
    for(let r=0;r<runes.length;r++){
     if(runes[r]?.id!==cached.runeIds[runeCursor]){same=false;break;}
     runeCursor++;
    }
    if(!same)break;
   }
  }
  if(same&&runeCursor===cached.runeIds.length)return cached.map;
 }
 const map=new Map();
 const refs=[],treeIds=[],slotRefs=[],slotLens=[],slotOffset=[],runeArrayRefs=[],runeArrayLens=[],runeIds=[];
 for(let i=0;i<trees.length;i++){
  const tree=trees[i];
  refs.push(tree);treeIds.push(tree?.id);slotRefs.push(tree?.slots);slotOffset.push(runeArrayRefs.length);
  if(!tree||!Array.isArray(tree.slots)){slotLens.push(0);continue;}
  slotLens.push(tree.slots.length);
  const slotSets=[];
  for(let s=0;s<tree.slots.length;s++){
   const rawRunes=tree.slots[s]?.runes;
   const runes=Array.isArray(rawRunes)?rawRunes:[];
   runeArrayRefs.push(rawRunes);runeArrayLens.push(runes.length);
   const set=new Set();
   for(let r=0;r<runes.length;r++){
    const id=runes[r]?.id;
    runeIds.push(id);
    set.add(id);
   }
   slotSets.push(set);
  }
  const firstSlotOf=new Map();
  for(let s=0;s<slotSets.length;s++)for(const id of slotSets[s])if(!firstSlotOf.has(id))firstSlotOf.set(id,s);
  map.set(tree.id,{slotSets,firstSlotOf});
 }
 treeIndexes.set(trees,{length:trees.length,refs,treeIds,slotRefs,slotLens,slotOffset,runeArrayRefs,runeArrayLens,runeIds,map});
 return map;
}

export function validateRunePage(page,trees){
 if(!page||!Array.isArray(page.selectedPerkIds)||page.selectedPerkIds.length!==9)return false;
 const index=getTreeIndex(trees);if(!index)return false;
 const primary=index.get(page.primaryStyleId),secondary=index.get(page.subStyleId);
 if(!primary||!secondary||page.primaryStyleId===page.subStyleId)return false;
 const ids=page.selectedPerkIds,pSlots=primary.slotSets;
 for(let i=0;i<pSlots.length;i++)if(!pSlots[i].has(ids[i]))return false;
 const a=secondary.firstSlotOf.get(ids[4])??-1,b=secondary.firstSlotOf.get(ids[5])??-1;
 return a>0&&b>0&&a!==b&&SHARD_SETS[0].has(ids[6])&&SHARD_SETS[1].has(ids[7])&&SHARD_SETS[2].has(ids[8]);
}

// Storage validates bounded structure without silently replacing a future or
// removed rune. Rendering and applying must additionally use current trees.
export function validateCustomRunePage(value){
 const positive=id=>Number.isSafeInteger(id)&&id>0&&id<100000;
 if(!value||!positive(value.primaryStyleId)||!positive(value.subStyleId)||value.primaryStyleId===value.subStyleId||!Array.isArray(value.selectedPerkIds)||value.selectedPerkIds.length!==9||!value.selectedPerkIds.every(positive)||!/^\d{2}\.\d{1,2}$/.test(value.patch||''))throw Error('自选符文页格式不正确');
 return {primaryStyleId:value.primaryStyleId,subStyleId:value.subStyleId,selectedPerkIds:[...value.selectedPerkIds],patch:value.patch};
}

export function editRunePage(page,field,value,trees,patch){
 if(!validateRunePage(page,trees))throw Error('当前完整符文页不可编辑，请先选择可用的完整页');
 const next={primaryStyleId:page.primaryStyleId,subStyleId:page.subStyleId,selectedPerkIds:[...page.selectedPerkIds],patch},id=Number(value);
 if(field==='primaryStyleId'||field==='subStyleId'){
  const tree=trees.find(t=>t.id===id);if(!tree)throw Error('符文系已变化，请重新选择');
  next[field]=id;
  if(field==='primaryStyleId')next.selectedPerkIds.splice(0,4,...tree.slots.map(s=>s.runes[0].id));
  else next.selectedPerkIds.splice(4,2,...tree.slots.slice(1,3).map(s=>s.runes[0].id));
 }else{
  const slot=Number(field);if(!Number.isInteger(slot)||slot<0||slot>8)throw Error('符文位置不正确');
  next.selectedPerkIds[slot]=id;
 }
 if(!validateRunePage(next,trees))throw Error('主副系须不同，副系须选两行不同符文，碎片须属于对应行');
 return validateCustomRunePage(next);
}
