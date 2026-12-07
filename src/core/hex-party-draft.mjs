import {hexDraft} from './hex-draft.mjs';
import {hexDraftProfile,HEX_DRAFT_TRAITS} from './hex-draft-profiles.mjs';
import {isCurrentHexData,isReadableHexData} from './hex-data-current.mjs';
import {hexChampionStatistics} from './hex-champion-statistics.mjs';
import {pickEligibilityContext,normalizeChampionIds} from './pick-eligibility.mjs';
import {championIndex} from './client-dictionary.mjs';

function coverageFit(team,profile){
 const cellIds=new Set();
 let allHaveHero=team.length===5;
 for(let i=0;i<team.length;i++){
  cellIds.add(team[i].cellId);
  if(!team[i].hero)allHaveHero=false;
 }
 const complete=allHaveHero&&cellIds.size===5;
 const profiles=team.map(p=>profile(p.hero));
 let minimum=0,pendingPoints=0;
 const covered=[],missing=[],pending=[];
 for(let t=0;t<HEX_DRAFT_TRAITS.length;t++){
  const [key,label,weight]=HEX_DRAFT_TRAITS[t];
  const points=weight*10;
  let hasTrue=false,allFalse=complete;
  for(let i=0;i<profiles.length;i++){
   const val=profiles[i]?.traits[key];
   if(val===true){hasTrue=true;allFalse=false;break;}
   if(val!==false)allFalse=false;
  }
  if(hasTrue){minimum+=points;covered.push(label);}
  else if(allFalse)missing.push(label);
  else{pendingPoints+=points;pending.push(label);}
 }
 return {minimum,maximum:minimum+pendingPoints,covered,missing,pending};
}

function orderLineups(rows,fit=row=>row.fit,limit=rows.length){
 // There are at most 66 distinct intervals in this five-trait, ten-point grid.
 // Compare those groups once instead of a cubic sort of a large final beam.
 const grouped=new Map(),result=[];
 for(let index=0;index<rows.length;index++){
  const row=rows[index],score=fit(row);
  if(score.maximum<60)continue;
  const key=score.minimum*1024+score.maximum;
  let group=grouped.get(key);
  if(!group){
   group={score,rows:[],at:0,blocked:0,after:[]};
   grouped.set(key,group);
  }
  group.rows.push({row,index});
 }
 const groups=[...grouped.values()];
 for(let i=0;i<groups.length;i++){
  const a=groups[i];
  for(let j=0;j<groups.length;j++){
   if(i===j)continue;
   const b=groups[j];
   if(a.score.minimum>=b.score.maximum&&a.score.maximum>b.score.minimum){
    a.after.push(b);
    b.blocked++;
   }
  }
 }
 while(result.length<limit){
  let next=null,bestIndex=Infinity;
  for(let i=0;i<groups.length;i++){
   const g=groups[i];
   if(g.blocked===0&&g.at<g.rows.length){
    const idx=g.rows[g.at].index;
    if(idx<bestIndex){bestIndex=idx;next=g;}
   }
  }
  if(!next)break;
  result.push(next.rows[next.at++].row);
  if(next.at===next.rows.length){
   for(let i=0;i<next.after.length;i++)next.after[i].blocked--;
  }
 }
 return result;
}

// Keep party membership tied to current public cells, never default Rift lanes.
export function hexPartyCells(client,slots=[]){
 const session=client?.session,team=session?.myTeam||[],cells=new Set(team.map(p=>p.cellId)),members=new Set([session?.localPlayerCellId]);
 for(const member of client?.party?.members||[])if(cells.has(member.cellId))members.add(member.cellId);
 for(const slot of slots)if(cells.has(slot.clientCellId)&&slot.partyManual){if(slot.party)members.add(slot.clientCellId);else if(slot.clientCellId!==session?.localPlayerCellId)members.delete(slot.clientCellId);}
 return [...members].filter(cell=>Number.isInteger(cell)&&cells.has(cell));
}

export function hexPartyDraft({data,client,slots=[]}){
 const base=hexDraft({data,client}),members=new Set(hexPartyCells(client,slots)),party=base.team.filter(p=>members.has(p.cellId)),occupied=new Set(base.team.filter(p=>!members.has(p.cellId)&&p.hero).map(p=>p.hero.key));
 const statistics=hexChampionStatistics(data),rates=new Map((statistics?.rows||[]).map(r=>[r.hero,r])),selected=new Map(base.team.filter(p=>p.hero).map(p=>[p.hero.id,p.self?'self':members.has(p.cellId)?'party':'teammate']));
 const read=client?.eligibility,age=Date.now()-Date.parse(read?.receivedAt),fresh=base.active&&read?.context===pickEligibilityContext(client.session)&&read.localPlayerCellId===client.session.localPlayerCellId&&age>=-5000&&age<=15000;
 const pickable=fresh?normalizeChampionIds(read.pickable):null,disabledIds=fresh?normalizeChampionIds(read.disabled):null;
 const pickableSet=pickable!==null?new Set(pickable):null;
 const disabled=new Set([...(disabledIds||[]),...(client?.session?.bans||[]),...(client?.session?.allowDuplicatePicks===false?(client.session.theirTeam||[]).map(p=>p.championId):[])]),bench=new Set(base.active?(client?.session?.bench?.championIds||[]).slice(0,50):[]);
 const all=championIndex(data.champions).byKey;

 // A missing/expired eligibility cache must not turn a real bench click into
 // a read-only preview. This is permission to request a swap, not to write:
 // the selection service re-reads the session and eligibility before swapping.
 const board=[];
 for(let i=0;i<data.champions.length;i++){
  const hero=data.champions[i];
  if(!bench.has(hero.key))continue;
  board.push({
   hero,
   statistics:rates.get(hero.id)||null,
   selected:selected.get(hero.id)||null,
   inBench:true,
   available:!!base.own&&!occupied.has(hero.key)&&!selected.has(hero.id)&&(pickableSet===null||pickableSet.has(hero.key))&&!disabled.has(hero.key),
  });
 }
 board.sort((a,b)=>(b.statistics?.winRate??-1)-(a.statistics?.winRate??-1)||a.hero.key-b.hero.key);
 if(!base.active||!base.benchKnown||!base.own||!party.length)return {...base,party,board,statistics,lineups:[]};

 const profileAvailable=isCurrentHexData(data)||isReadableHexData(data),profiles=new Map();
 const traits=hero=>{
  if(!hero||!profileAvailable)return null;
  let prof=profiles.get(hero.id);
  if(prof===undefined){prof=hexDraftProfile(hero,data.patch);profiles.set(hero.id,prof);}
  return prof;
 };

 const poolKeys=new Set(bench);
 for(let i=0;i<party.length;i++)if(party[i].hero)poolKeys.add(party[i].hero.key);
 const pool=[];
 for(const id of poolKeys){
  const h=all.get(id);
  if(h&&!occupied.has(h.key)&&!disabled.has(h.key))pool.push(h);
 }
 const localAllowed=new Set();
 for(let i=0;i<board.length;i++)if(board[i].available)localAllowed.add(board[i].hero.key);
 if(base.own.hero)localAllowed.add(base.own.hero.key);

 // Compare a mechanism only when every possible member has a definite value.
 // A pending trait must never become a zero that demotes its champion.
 const fixed=base.team.filter(p=>!members.has(p.cellId));
 const allCandidates=[...pool,...fixed.map(p=>p.hero)];
 const comparable=HEX_DRAFT_TRAITS.filter(([key])=>allCandidates.every(h=>typeof traits(h)?.traits[key]==='boolean'));
 const compLen=comparable.length;

 // Precompute 5-bit trait bitmask weight table (up to 32 masks) and fixed-team base mask
 const maskWeights=new Float64Array(1<<compLen);
 for(let m=1;m<(1<<compLen);m++){
  let sum=0;
  for(let bit=0;bit<compLen;bit++)if(m&(1<<bit))sum+=comparable[bit][2];
  maskWeights[m]=sum;
 }
 let fixedMask=0;
 for(let i=0;i<fixed.length;i++){
  const prof=traits(fixed[i].hero);
  if(!prof)continue;
  for(let bit=0;bit<compLen;bit++)if(prof.traits[comparable[bit][0]]===true)fixedMask|=1<<bit;
 }

 const ratesComparable=pool.every(h=>rates.has(h.id));
 const poolMeta=pool.map((hero,idx)=>{
  const prof=traits(hero);
  let mask=0;
  if(prof)for(let bit=0;bit<compLen;bit++)if(prof.traits[comparable[bit][0]]===true)mask|=1<<bit;
  return {
   hero,
   idx,
   key:hero.key,
   keyStr:String(hero.key),
   mask,
   winRate:ratesComparable?rates.get(hero.id).winRate:0,
   inBench:bench.has(hero.key),
   selfOk:localAllowed.has(hero.key),
  };
 });

 const players=[...party].sort((a,b)=>Number(b.self)-Number(a.self));
 const partyByCell=new Map(party.map(p=>[p.cellId,p]));
 const wholeTeam=rows=>{
  const replacements=new Map();
  for(let i=0;i<rows.length;i++)replacements.set(rows[i].cellId,rows[i]);
  return base.team.map(p=>replacements.get(p.cellId)||p);
 };

 // Dual 26-bit SMI bitmasks cover pool.length <= 52 in exact IEEE-754 integers (bench <= 50 + party <= 5; fallback string key if > 52)
 const fastMask=poolMeta.length<=52;
 let plans=[{members:[],usedLo:0,usedHi:0,usedSet:fastMask?null:new Set(),mask:0,fit:0,rateSum:0,rate:0,keyStr:''}];
 for(let depth=0;depth<players.length;depth++){
  const player=players[depth],playerSelf=player.self,playerHeroKey=player.hero?.key;
  const invCount=1/(depth+1);
  const next=[];
  for(let pi=0;pi<plans.length;pi++){
   const plan=plans[pi];
   for(let hi=0;hi<poolMeta.length;hi++){
    const h=poolMeta[hi];
    if(fastMask){
     if(hi<26?(plan.usedLo&(1<<hi))!==0:(plan.usedHi&(1<<(hi-26)))!==0)continue;
    }else if(plan.usedSet.has(h.key))continue;
    if(playerSelf?!h.selfOk:(!h.inBench&&h.key!==playerHeroKey))continue;
    const nextMask=plan.mask|h.mask;
    const nextRateSum=plan.rateSum+h.winRate;
    next.push({
     members:[...plan.members,{...player,hero:h.hero}],
     usedLo:fastMask&&hi<26?plan.usedLo|(1<<hi):plan.usedLo,
     usedHi:fastMask&&hi>=26?plan.usedHi|(1<<(hi-26)):plan.usedHi,
     usedSet:fastMask?null:new Set([...plan.usedSet,h.key]),
     mask:nextMask,
     fit:maskWeights[fixedMask|nextMask],
     rateSum:nextRateSum,
     rate:ratesComparable?nextRateSum*invCount:0,
     keyStr:plan.keyStr?plan.keyStr+','+h.keyStr:h.keyStr,
    });
   }
  }
  next.sort((a,b)=>b.fit-a.fit||b.rate-a.rate||a.keyStr.localeCompare(b.keyStr));
  // At the same depth, identical used sets have identical future constraints.
  // Collapse permutations before the beam limit, retaining a legal assignment.
  const seenUsed=new Set(),unique=[];
  for(let i=0;i<next.length;i++){
   const plan=next[i];
   const key=fastMask?plan.usedHi*0x4000000+plan.usedLo:[...plan.usedSet].sort((a,b)=>a-b).join(',');
   if(seenUsed.has(key))continue;
   seenUsed.add(key);
   unique.push(plan);
  }
  if(depth===players.length-1){
   for(let i=0;i<unique.length;i++)unique[i].coverage=coverageFit(wholeTeam(unique[i].members),traits);
   plans=orderLineups(unique,row=>row.coverage,24);
  }else{
   plans=unique.slice(0,24);
  }
 }

 const signatures=new Set(),lineups=[];
 for(let i=0;i<plans.length&&lineups.length<6;i++){
  const plan=plans[i];
  const signature=fastMask?plan.usedHi*0x4000000+plan.usedLo:plan.members.map(p=>p.hero.key).sort((a,b)=>a-b).join(',');
  if(signatures.has(signature))continue;
  signatures.add(signature);
  const fullMask=fixedMask|plan.mask;
  const coveredTraits=[];
  for(let bit=0;bit<compLen;bit++)if(fullMask&(1<<bit))coveredTraits.push(comparable[bit][1]);
  const evidence=plan.members.map(p=>({hero:p.hero.name,traits:traits(p.hero)?.evidence||null}));
  const pending=plan.members.some(p=>{const prof=traits(p.hero);return !prof||HEX_DRAFT_TRAITS.some(([key])=>prof.traits[key]===null);});
  const unchanged=plan.members.every(p=>partyByCell.get(p.cellId)?.hero?.id===p.hero.id);
  lineups.push({members:plan.members,fit:plan.coverage,traits:coveredTraits,evidence,pending,unchanged});
 }
 return {...base,party,board,statistics,lineups};
}
