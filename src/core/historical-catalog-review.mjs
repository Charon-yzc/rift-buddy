import {comboKey,comboMembers} from './combo-members.mjs';
import {catalogEntryRevision,createCatalogRevisionIndex} from './catalog-choice.mjs';
import {createCatalogReviewIndex,dependencyRecords,reviewBaseline,fingerprint} from './catalog-review.mjs';
import {mechanicSourceContentMatches,olderPatch} from './mechanic-source.mjs';
import {memberLoadoutAvailable} from './optional-gear-review.mjs';
import {itemConflicts,loadoutMechanicIssues} from './mechanics.mjs';
import {validateRunePage} from './rune-page.mjs';
import {requiredLoadoutItems} from './loadout-ingredients.mjs';
import {summonerOptions} from './summoner-selection.mjs';

// An identical personal override is still personal. Only the unmodified
// bundled/signed base can supply this bounded historical evidence.
export function publicHistoricalOrigins(base,personal={}){
 const privateCombos=[...(personal.duos||[]),...(personal.trios||[])],out={};
 const privateIds=privateCombos.length?new Set(privateCombos.map(v=>v.id)):null;
 const privateKeys=privateCombos.length?new Set(privateCombos.map(comboKey)):null;
 const personalLoadoutIds=personal.loadouts?.length?new Set(personal.loadouts.map(v=>v.id)):null;
 const personalRunes=personal.runes||null;
 const hasPersonalRunes=!!(personalRunes&&Object.keys(personalRunes).length);
 const personalSkillScopes=personal.skillPlans?.length?new Set(personal.skillPlans.map(v=>`${v.champion}\0${v.role}\0${v.loadoutId}`)):null;
 const revIndex=createCatalogRevisionIndex(base);
 for(const list of [base.duos||[],base.trios||[]]){
  for(let i=0;i<list.length;i++){
   const entry=list[i];
   if(privateIds&&(privateIds.has(entry.id)||privateKeys.has(comboKey(entry))))continue;
   const members=comboMembers(entry);
   let overridden=false;
   for(let mIdx=0;mIdx<members.length;mIdx++){
    const m=members[mIdx],lid=m.loadoutId;
    if(personalSkillScopes&&personalSkillScopes.has(`${m.champion}\0${m.role}\0${lid}`)){overridden=true;break;}
    if(lid&&lid!=='default'){
     if(personalLoadoutIds&&personalLoadoutIds.has(lid)){overridden=true;break;}
     if(hasPersonalRunes){
      const hit=revIndex?.loadoutsById.get(lid);
      if(hit?.loadout.runes?.some(rid=>Object.hasOwn(personalRunes,rid))){overridden=true;break;}
     }
    }
   }
   if(overridden)continue;
   const revision=catalogEntryRevision(entry,base,revIndex);
   if(revision)out[entry.id]=revision;
  }
 }
 return out;
}

// This window-specific check cannot authorize the historical mechanism.
export function historicalLoadoutsAvailable(entry,catalog,data,defaults=new Map()){
 return comboMembers(entry).every(member=>{
  const id=member.loadoutId||'default',key=member.champion+':'+member.role+':'+id;
  if(!defaults.has(key))defaults.set(key,memberLoadoutAvailable(member,catalog,data,id));
  return defaults.get(key);
 });
}
// The store supplies the exact public revision. Only separately reviewed
// skill-only interactions can disregard champion summaries and item/rune
// content changes. Other entries require the complete dependency baseline.
// Only the store may skip availability to issue its source-independent proof.
export function historicalSkillCompatible(entry,catalog,data,revision,defaults=new Map(),{skillOnly=false,checkAvailability=true,reviewIndex=null,revisionIndex=null}={}){
 try{
  const notFuture=patch=>patch===data.patch||olderPatch(patch,data.patch);
  const versionParts=value=>{if(!/^\d+\.\d+\.\d+$/.test(value||''))return null;const parts=value.split('.').map(Number);return parts.every(Number.isSafeInteger)?parts:null;};
  const currentVersion=versionParts(data.version);
  const versionNotFuture=value=>{const parts=versionParts(value);if(!parts||!currentVersion)return false;for(let i=0;i<3;i++)if(parts[i]!==currentVersion[i])return parts[i]<currentVersion[i];return true;};
  if(!entry||!revision||!notFuture(entry.patch)||data.mechanicSourceRevision!==1||catalogEntryRevision(entry,catalog,revisionIndex)!==revision||!entry.reviewBaseline)return false;
  const idx=reviewIndex||createCatalogReviewIndex(catalog,data),heroesById=idx.championsById,loadoutsById=idx.loadoutsById;
  const unchanged=(record,ids)=>{
   if(!record.reviewBaseline)return false;
   const prior=record.reviewBaseline;
   if(skillOnly){
    const current=dependencyRecords(record,catalog,data,idx),keys=Object.keys(current);
    if(!keys.length||keys.length!==Object.keys(prior).length||keys.some(key=>!Object.hasOwn(prior,key)||!/^(champion|item|rune):/.test(key)&&fingerprint(current[key])!==prior[key]))return false;
   }else{
    const currentHashes=reviewBaseline(record,catalog,data,idx),keys=Object.keys(currentHashes);
    if(!keys.length||keys.length!==Object.keys(prior).length||keys.some(key=>!Object.hasOwn(prior,key)||currentHashes[key]!==prior[key]))return false;
   }
   return ids.every(id=>{
    const anchor=record.reviewSourceAnchors?.[id],hero=heroesById.get(id);
    return anchor?.input?.champion===id&&notFuture(anchor.input.patch)&&versionNotFuture(anchor.input.version)&&mechanicSourceContentMatches(hero,data.patch,anchor,prior['champion:'+id]);
   });
  };
  const members=comboMembers(entry);if(!unchanged(entry,members.map(member=>member.champion)))return false;
  for(const member of members){
   const hero=heroesById.get(member.champion);if(!hero)return false;
   const bucket=revisionIndex?revisionIndex.skillPlansByScope.get(`${member.champion}\0${member.role}\0${member.loadoutId}`):null;
   const skills=bucket?bucket.map(b=>b.plan):(catalog.skillPlans||[]).filter(plan=>plan.champion===member.champion&&plan.role===member.role&&plan.loadoutId===member.loadoutId);
   if(skills.some(plan=>!notFuture(plan.patch)||!unchanged(plan,[member.champion])))return false;
   if(!member.loadoutId||member.loadoutId==='default')continue;
   const loadout=loadoutsById.get(member.loadoutId);
   if(!loadout||!notFuture(loadout.patch||catalog.patch)||!loadout.champions.includes(member.champion)||!loadout.roles.includes(member.role)||loadoutMechanicIssues(loadout,catalog.runes).length||!loadout.runes.every(key=>validateRunePage(catalog.runes[key]?.page,data.runes))||loadout.summoners&&!loadout.summoners.every(id=>summonerOptions(data,'rift').includes(id)))return false;
   const selected=[];
   for(const id of loadout.items){if(itemConflicts(id,selected))return false;selected.push(id);}
   for(const id of [...loadout.items,loadout.boots,...loadout.late,...(loadout.early||[])]){
    const item=data.items[id],purchase=item?.inStore&&item.gold?.purchasable!==false?item:data.items[item?.specialRecipe],eligible=value=>value&&!value.requiredAlly&&(!value.requiredChampion||value.requiredChampion===member.champion);
    if(!item?.maps?.['11']||!purchase?.maps?.['11']||!purchase.inStore||purchase.gold?.purchasable===false||!eligible(item)||!eligible(purchase))return false;
   }
   if([...requiredLoadoutItems(loadout,data)].some(id=>!data.items[id]?.maps?.['11']))return false;
  }
  return !checkAvailability||historicalLoadoutsAvailable(entry,catalog,data,defaults);
 }catch{return false;}
}
