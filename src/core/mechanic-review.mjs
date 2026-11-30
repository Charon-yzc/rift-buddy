import baseline from './cooperation-baseline.json' with {type:'json'};
import {fingerprint} from './catalog-review.mjs';
import {mechanicSourceMatches,mechanicSourceContentMatches,olderPatch} from './mechanic-source.mjs';
// Compatibility with the kit snapshot used by the authored rules. Matching
// a fingerprint is not evidence of win rate or a new strategy review.
export function mechanicReview(champion,patch=champion?.combatStatsSource?.patch,review=baseline){
 if(!champion)return 'invalid';
 if(patch!==review.patch||!review.champions[champion.id])return 'pending-review';
 const legacy=fingerprint({stats:champion.stats,mechanics:champion.mechanics});
 if(review.champions[champion.id]!==legacy)return 'pending-review';
 if(review.schema===2)return mechanicSourceMatches(champion,patch,review.sourceAnchors?.[champion.id],legacy)?'current':'pending-review';
 return review.schema===1&&!champion.mechanicSource?'current':'pending-review';
}
export function mechanicCarryForward(champion,patch=champion?.combatStatsSource?.patch,review=baseline){
 if(!champion)return 'invalid';
 if(mechanicReview(champion,patch,review)==='current')return 'current';
 const legacy=review.champions?.[champion.id];
 if(review.schema===2&&olderPatch(review.patch,patch)&&
    legacy===fingerprint({stats:champion.stats,mechanics:champion.mechanics})&&
    mechanicSourceContentMatches(champion,patch,review.sourceAnchors?.[champion.id],legacy))return 'carried-forward';
 return 'pending-review';
}
export function reviewedCatalogEntry(entry,status,patch){
 if(!entry||typeof entry.id!=='string'||typeof patch!=='string'||!patch||!status||typeof status!=='object'||Array.isArray(status)||!Object.hasOwn(status,entry.id))return false;
 const review=status[entry.id];
 if(!review||typeof review!=='object'||Array.isArray(review)||!['invalid','stale','patch'].every(key=>Object.hasOwn(review,key))||review.patch!==entry.patch)return false;
 if(review.invalid===false&&review.historicalCompatible===true&&review.historicalPatch===patch&&typeof review.historicalEvidence==='string')return true;
 if(entry.patch!==patch)return false;
 return review.invalid===false&&review.stale===false||review.optionalCompatible===true;
}
