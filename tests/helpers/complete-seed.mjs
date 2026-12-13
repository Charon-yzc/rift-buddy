// Synthesizes valid in-memory hex-builds entries only for unit tests that
// exercise complete-coverage (v2) generation fixtures against a real v3 (>=97%)
// bundled baseline. Never writes to or mutates real data files.
export function completeHexSeed(seed){
 const entries={...seed['hex-builds'].entries};
 const sample=Object.values(entries)[0];
 if(sample){
  for(const hero of seed.game.champions){
   if(entries[hero.id])continue;
   const copy=structuredClone(sample);
   delete copy.poolEvidence;
   delete copy.augmentStats;
   copy.champion=hero.id;
   copy.sourceUrl=`https://op.gg/lol/modes/aram-mayhem/${hero.id.toLowerCase()}/build?region=global&tier=all&patch=${seed.game.patch}`;
   entries[hero.id]=copy;
  }
 }
 return {...seed,'hex-builds':{...seed['hex-builds'],entries}};
}
