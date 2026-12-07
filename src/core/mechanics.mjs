export const ITEM_FAMILIES=[[3036,3033,6694,3071,3302],[3135,3137,3302],[3053,3156,6673],[3004,3003,3119,3040,3042,3121,2526,2530],[3078,3100,3508,6662]];
const ITEM_FAMILY_MASK=new Map();
for(let g=0;g<ITEM_FAMILIES.length;g++){
 const group=ITEM_FAMILIES[g],bit=1<<g;
 for(let i=0;i<group.length;i++){
  const id=group[i];
  ITEM_FAMILY_MASK.set(id,(ITEM_FAMILY_MASK.get(id)||0)|bit);
 }
}
export function itemPairConflicts(a,b){
 if(a===b)return true;
 const maskA=ITEM_FAMILY_MASK.get(a)||0;
 return maskA!==0&&((ITEM_FAMILY_MASK.get(b)||0)&maskA)!==0;
}
export function itemConflicts(id,selected){
 const mask=ITEM_FAMILY_MASK.get(id)||0;
 for(let i=0;i<selected.length;i++){
  const other=selected[i];
  if(other===id||mask!==0&&((ITEM_FAMILY_MASK.get(other)||0)&mask)!==0)return true;
 }
 return false;
}
const noHardCC=new Set('DrMundo Garen MasterYi Tryndamere KogMaw Lucian Sivir Ezreal Kaisa Katarina Talon Zed Akali Nidalee Rumble Zeri Samira'.split(' '));
export function runeMechanicIssue(champion,page){
 const keystone=page?.selectedPerkIds?.[0];
 return (keystone===8439||keystone===8351)&&noHardCC.has(champion)?'缺少自身硬控，无法稳定触发这套基石符文':null;
}
export function loadoutMechanicIssues(loadout,runes){
 const problems=[],selected=[];
 for(const id of loadout.items){if(itemConflicts(id,selected))problems.push('成装重复或互斥：'+id);selected.push(id);}
 if(itemConflicts(loadout.boots,selected))problems.push('成装重复或互斥：'+loadout.boots);selected.push(loadout.boots);
 for(const id of loadout.late){if(itemConflicts(id,selected))problems.push('成装重复或互斥：'+id);selected.push(id);}
 for(const id of loadout.champions)for(const key of loadout.runes){if(id==='DrMundo'&&loadout.base==='tank')continue;const issue=runeMechanicIssue(id,runes[key]?.page);if(issue)problems.push(`${id}：${issue}`);}
 return problems.length<=1?problems:[...new Set(problems)];
}
