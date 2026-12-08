import review from './hex-draft-review.json' with {type:'json'};
import {profile} from './rules.mjs';
import {mechanicReview} from './mechanic-review.mjs';
import {fingerprint,reuseUnchangedJSON} from './content-fingerprint.mjs';
import {mechanicSourceContentMatches,olderPatch} from './mechanic-source.mjs';

export const HEX_DRAFT_TRAITS=[['frontline','承伤手段',3],['engage','先手控制',2],['peel','保护',2],['sustain','持续输出',2],['poke','消耗',1]];

const heroProfileCache=new WeakMap();
const validTraitText=value=>typeof value==='string'&&value.trim().length>0&&value.length<=400;

function computeHexDraftProfile(hero,patch){
 if(patch===review.patch||olderPatch(review.patch,patch)){
  const evidence=review.traits[hero.id];
  const baseline=review.champions[hero.id];
  // A prior kit-only review can carry forward when both detailed sources and
  // the normalized mechanics are identical. It never certifies new Hex rules.
  const compatible=patch===review.patch?mechanicReview(hero,patch,review)==='current':
   !!baseline&&fingerprint({stats:hero.stats,mechanics:hero.mechanics})===baseline&&
   mechanicSourceContentMatches(hero,patch,review.sourceAnchors[hero.id],baseline);
  if(review.scope!=='hex-public-bench-base-kit'||!compatible||!evidence||HEX_DRAFT_TRAITS.some(([key])=>evidence[key]!==null&&!validTraitText(evidence[key])&&!validTraitText(evidence[key]?.pending)))return null;
  const traits={};
  for(let i=0;i<HEX_DRAFT_TRAITS.length;i++){
   const key=HEX_DRAFT_TRAITS[i][0];
   const entry=evidence[key];
   traits[key]=entry===null?false:typeof entry==='string'?true:null;
  }
  return {traits,evidence};
 }
 const legacy=patch==='16.20'?profile(hero):null;
 return legacy?.reviewed&&mechanicReview(hero,patch)==='current'?{traits:legacy,evidence:null}:null;
}

// This review covers base-kit public-bench comparisons only. It cannot renew
// Rift cooperation rules, augment affinity, rankings or build recommendations.
export function hexDraftProfile(hero,patch){
 if(!hero||typeof hero!=='object')return null;
 const result=reuseUnchangedJSON(
  heroProfileCache,
  hero,
  {
   patch:patch??null,
   id:hero.id??null,
   stats:hero.stats??null,
   mechanics:hero.mechanics??null,
   mechanicSource:hero.mechanicSource??null,
   tags:hero.tags??null,
   info:hero.info??null,
  },
  ()=>computeHexDraftProfile(hero,patch)
 );
 return result?{traits:{...result.traits},evidence:result.evidence}:null;
}
