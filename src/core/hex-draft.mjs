import {isCurrentHexData,isReadableHexData} from './hex-data-current.mjs';
import {hexDraftProfile,HEX_DRAFT_TRAITS as traits} from './hex-draft-profiles.mjs';
import {pickEligibilityContext,normalizeChampionIds} from './pick-eligibility.mjs';
import {championIndex} from './client-dictionary.mjs';

const TRAIT_LEN=traits.length;

// Compare only the public bench against the current team. No lane assignment,
// Rift combination catalogue, imagined rerolls or unobserved augment effects.
export function hexDraft({data,client}){
 const active=client?.connected&&client.phase==='ChampSelect'&&client.mode?.id==='hex',session=active?client.session:null;
 const lookup=championIndex(data.champions).byKey;
 const seen=new Set(),team=[];
 const rawTeam=session?.myTeam||[];
 for(let i=0,limit=Math.min(5,rawTeam.length);i<limit;i++){
  const p=rawTeam[i];
  if(!Number.isInteger(p.cellId)||seen.has(p.cellId))continue;
  seen.add(p.cellId);
  team.push({cellId:p.cellId,self:p.cellId===session.localPlayerCellId,hero:lookup.get(p.championId)||null});
 }
 const profileAvailable=isCurrentHexData(data)||isReadableHexData(data);
 const profiles=new Map();
 const getProfile=hero=>{
  if(!hero||!profileAvailable)return null;
  let prof=profiles.get(hero);
  if(prof===undefined){prof=hexDraftProfile(hero,data.patch);profiles.set(hero,prof);}
  return prof;
 };
 const own=team.find(p=>p.self),known=team.filter(p=>p.hero);
 const reviewed=known.length>0&&known.every(p=>!!getProfile(p.hero));

 const baseCounts=new Int32Array(TRAIT_LEN);
 const baseUncertain=new Int32Array(TRAIT_LEN);
 const current={};
 if(reviewed){
  for(let i=0;i<known.length;i++){
   const prof=getProfile(known[i].hero);
   for(let t=0;t<TRAIT_LEN;t++){
    const val=prof?.traits[traits[t][0]];
    if(val===true)baseCounts[t]++;
    else if(val===null)baseUncertain[t]++;
   }
  }
  for(let t=0;t<TRAIT_LEN;t++)current[traits[t][0]]={count:baseCounts[t],uncertain:baseUncertain[t]};
 }

 const benchKnown=!!session?.bench&&Array.isArray(session.bench.championIds);
 const occupied=new Set();
 for(let i=0;i<known.length;i++)occupied.add(known[i].hero.key);

 const read=client?.eligibility,age=Date.now()-Date.parse(read?.receivedAt);
 const fresh=!!session&&read?.context===pickEligibilityContext(session)&&read.localPlayerCellId===session.localPlayerCellId&&age>=-5000&&age<=15000;
 const pickable=fresh?normalizeChampionIds(read.pickable):null;
 const disabled=fresh?normalizeChampionIds(read.disabled):null;
 const pickableSet=pickable!==null?new Set(pickable):null;
 const disabledSet=disabled!==null?new Set(disabled):null;

 const ids=benchKnown&&own?[...new Set(session.bench.championIds)].slice(0,50):[];
 const ownProf=own?.hero?getProfile(own.hero):null;
 const candidates=[];
 for(let i=0;i<ids.length;i++){
  const hero=lookup.get(ids[i]);
  if(!hero||occupied.has(hero.key)||(pickableSet!==null&&!pickableSet.has(hero.key))||disabledSet?.has(hero.key))continue;
  const lineup=team.map(p=>p.self?{...p,hero}:p);
  const heroProf=getProfile(hero);
  const sourcePending=!reviewed||!heroProf;
  const complete=!sourcePending&&!!own?.hero&&known.length===5;
  let comparable=false,priority=0;
  const added=[],lost=[];
  if(complete){
   for(let t=0;t<TRAIT_LEN;t++){
    const [key,label,weight]=traits[t];
    const ownVal=ownProf?.traits[key];
    const candVal=heroProf?.traits[key];
    const afterUncertain=baseUncertain[t]-(ownVal===null?1:0)+(candVal===null?1:0);
    if(baseUncertain[t]||afterUncertain)continue;
    comparable=true;
    const afterCount=baseCounts[t]-(ownVal===true?1:0)+(candVal===true?1:0);
    if(!baseCounts[t]&&afterCount>0){added.push('补'+label);priority+=weight;}
    else if(baseCounts[t]>0&&!afterCount){lost.push('少'+label);priority-=weight*1.25;}
   }
  }
  const pending=sourcePending||(complete&&!comparable);
  candidates.push({
   hero,lineup,added,lost,priority,comparable,pending,
   evidence:heroProf?.evidence||null,
   removedEvidence:lost.length?{hero:own.hero,traits:ownProf.evidence}:null,
  });
 }
 if(reviewed)candidates.sort((a,b)=>Number(b.comparable)-Number(a.comparable)||b.priority-a.priority);
 return {
  active,team,own,known:known.length,reviewed,benchKnown,
  eligibilityKnown:pickable!==null&&disabled!==null,
  candidates,
  coverage:reviewed?traits.map(([key,label])=>({label,...current[key]})):[],
  evidence:reviewed?known.map(p=>({hero:p.hero,traits:getProfile(p.hero).evidence})).filter(p=>p.traits):[],
 };
}
