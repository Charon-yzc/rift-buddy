// League Akari integration. Original MIT engine and provenance are adjacent to this file.
// Only normalized whitelisted values cross this boundary; raw responses are never retained.
import {normalizeMatch,number,validPuuid} from '../match-history/model.mjs';
import {analyzeGames,analyzePlayers,calculateTogetherTimes,findOutliersByIqr} from './engine.mjs';

export {findOutliersByIqr};
const PINGS=['allInPings','assistMePings','basicPings','commandPings','dangerPings','enemyMissingPings','enemyVisionPings','getBackPings','holdPings','needVisionPings','onMyWayPings','pushPings','retreatPings','visionClearedPings'];
const CHALLENGES=['soloKills','effectiveHealAndShielding','knockEnemyIntoTeamAndKill','killsNearEnemyTurret','killsUnderOwnTurret','earliestDragonTakedown','maxCsAdvantageOnLaneOpponent'];
const METRIC_PAIRS=[
 ['totalDamageDealtToChampions','damage'],
 ['physicalDamageDealtToChampions','physicalDamage'],
 ['magicDamageDealtToChampions','magicDamage'],
 ['trueDamageDealtToChampions','trueDamage'],
 ['totalDamageTaken','damageTaken'],
 ['physicalDamageTaken','physicalTaken'],
 ['magicDamageTaken','magicTaken'],
 ['trueDamageTaken','trueTaken'],
 ['goldEarned','gold'],
 ['goldSpent','goldSpent'],
 ['damageDealtToTurrets','towerDamage'],
 ['totalHeal','heal'],
 ['visionScore','vision'],
 ['timeCCingOthers','cc'],
 ['doubleKills','doubleKills'],
 ['tripleKills','tripleKills'],
 ['quadraKills','quadraKills'],
 ['pentaKills','pentaKills'],
];
const RATIO_METRIC_PREFIXES=[
 ['championDamage','damage'],
 ['damageTaken','damageTaken'],
 ['gold','gold'],
 ['cs','cs'],
 ['towerDamage','towerDamage'],
 ['visionScore','vision'],
 ['totalDamageShieldedOnTeammates','shield'],
];
const POSITIONS=new Set(['TOP','JUNGLE','MIDDLE','BOTTOM','UTILITY']);
const known=value=>typeof value==='number'&&Number.isFinite(value);
const zero=value=>number(value)??0;
const coordinate=value=>number(value?.x)!==null&&number(value?.y)!==null?{x:value.x,y:value.y}:null;

/** Add only fields consumed by the original analysis. Null means the source did not measure it. */
export function normalizeAkariMatch(raw,source='lcu',puuid=''){
  const match=normalizeMatch(raw,source,puuid);
  if(!match)return null;
  const isSgp=source==='sgp';
  const data=isSgp?raw.json:raw;
  for(let index=0;index<match.participants.length;index++){
    const participant=match.participants[index],original=data.participants[index],stats=isSgp?original:original.stats||{};
    participant.totalMinionsKilled=number(stats.totalMinionsKilled);
    participant.neutralMinionsKilled=number(stats.neutralMinionsKilled);
    participant.physicalTaken=number(stats.physicalDamageTaken);
    participant.magicTaken=number(stats.magicDamageTaken??stats.magicalDamageTaken);
    participant.trueTaken=number(stats.trueDamageTaken);
    const pings={};
    let hasKnownPing=false;
    for(let i=0;i<PINGS.length;i++){
      const key=PINGS[i],val=number(stats[key]);
      pings[key]=val;
      if(val!==null)hasKnownPing=true;
    }
    participant.pings=hasKnownPing?pings:null;
    const rawChallenges=stats.challenges;
    const challenges={};
    for(let i=0;i<CHALLENGES.length;i++){
      const key=CHALLENGES[i];
      challenges[key]=number(rawChallenges?.[key]??stats[key]);
    }
    participant.challenges=challenges;
    participant.soloKills=challenges.soloKills;
  }
  return match;
}

function canonicalParticipant(p){
  const challenges={};
  const pCh=p.challenges;
  for(let i=0;i<CHALLENGES.length;i++){
    const key=CHALLENGES[i];
    challenges[key]=number(pCh?.[key]??(key==='soloKills'?p.soloKills:null));
  }
  const out={
    participantId:zero(p.id),puuid:p.puuid||'',championId:zero(p.champion),
    riotIdGameName:'',riotIdTagline:'',profileIcon:0,
    teamId:zero(p.teamId),playerSubteamId:p.team?.startsWith('CHERRY-')?Number(p.team.slice(7)):0,
    subteamPlacement:zero(p.placement),teamPosition:POSITIONS.has(p.position)?p.position:null,
    champLevel:zero(p.level),kills:zero(p.kills),deaths:zero(p.deaths),assists:zero(p.assists),
    totalMinionsKilled:number(p.totalMinionsKilled)??zero(p.cs),neutralMinionsKilled:number(p.neutralMinionsKilled)??0,
    spell1Id:zero(p.spells?.[0]),spell2Id:zero(p.spells?.[1]),
    win:p.result==='win',gameEndedInEarlySurrender:false,gameEndedInSurrender:p.surrender===true,teamEarlySurrendered:false,
    perks:{styles:[],statPerks:null},
    challenges,
  };
  const pPings=p.pings;
  for(let i=0;i<PINGS.length;i++){
    const key=PINGS[i];
    out[key]=pPings?zero(pPings[key]):0;
  }
  for(let i=0;i<METRIC_PAIRS.length;i++){
    const pair=METRIC_PAIRS[i];
    out[pair[0]]=zero(p[pair[1]]);
  }
  out.totalDamageShieldedOnTeammates=number(p.shield);
  // The original adapter expects a complete ping object. Partial pings are gated after analysis.
  return out;
}

function canonicalSummary(game){
  return {source:'sgp',gameId:game.id,data:{json:{
    gameId:game.id,gameCreation:zero(game.created),gameDuration:zero(game.duration)||1,
    gameVersion:game.version||'',gameType:game.gameType||'',queueId:zero(game.queue),
    gameMode:game.mode||'',mapId:zero(game.map),endOfGameResult:'GameComplete',
    participants:game.participants.map(canonicalParticipant)
  }}};
}

function completeRoster(game){
  if(!game.completeTeams||!Array.isArray(game.participants)||game.participants.length>30)return false;
  const parts=game.participants,n=parts.length;
  const seenIds=new Set();
  for(let i=0;i<n;i++){
    const id=parts[i].id;
    if(!Number.isSafeInteger(id)||id<=0||seenIds.has(id))return false;
    seenIds.add(id);
  }
  if(game.arena){
    const teams=new Map();
    for(let i=0;i<n;i++){
      const p=parts[i];
      if(!/^CHERRY-[1-9]\d*$/.test(p.team)||!Number.isSafeInteger(p.placement)||p.placement<=0)return false;
      let list=teams.get(p.team);if(!list){list=[];teams.set(p.team,list);}list.push(p);
    }
    const size=game.queue===1750?3:2;
    return teams.size>=2&&[...teams.values()].every(team=>team.length===size&&team.every(p=>p.placement===team[0].placement&&p.placement<=teams.size));
  }
  if(n!==10)return false;
  let c100=0,c200=0;
  for(let i=0;i<10;i++){
    const p=parts[i];
    if(p.teamId===100&&p.team==='TEAM-100')c100++;
    else if(p.teamId===200&&p.team==='TEAM-200')c200++;
  }
  return c100===5&&c200===5;
}

const KEPT_EVENTS=new Set(['CHAMPION_KILL','ELITE_MONSTER_KILL']);
/** Keeps only what the analysis reads from a normalized timeline (a few percent of it), so many players' samples can be held at once. */
export function compactAkariTimeline(timeline){
  if(!Array.isArray(timeline?.frames))return timeline;
  const srcFrames=timeline.frames,frames=new Array(srcFrames.length);
  for(let i=0;i<srcFrames.length;i++){
    const frame=srcFrames[i],srcPlayers=frame.players||[],players=new Array(srcPlayers.length);
    for(let j=0;j<srcPlayers.length;j++){
      const p=srcPlayers[j];
      players[j]={id:p.id,position:p.position,level:p.level,cs:p.cs,damage:p.damage};
    }
    frames[i]=frame.eventsKnown===false?{timestamp:frame.timestamp,eventsKnown:false,players}:{timestamp:frame.timestamp,players};
  }
  const srcEvents=Array.isArray(timeline.events)?timeline.events:null;
  if(!srcEvents)return {frames};
  const events=[];
  for(let i=0;i<srcEvents.length;i++){
    const event=srcEvents[i];
    if(!KEPT_EVENTS.has(event?.type))continue;
    events.push({type:event.type,timestamp:event.timestamp,killerId:event.killerId,victimId:event.victimId,killerTeamId:event.killerTeamId,assists:event.assists,assistsKnown:event.assistsKnown,position:event.position,monster:event.monster});
  }
  return {
    frames,
    events,
    eventCount:Number.isSafeInteger(timeline.eventCount)?timeline.eventCount:srcEvents.length,
  };
}

function findFrameIndex(frames,timestamp){
  let lo=0,hi=frames.length;
  while(lo<hi){
    const mid=(lo+hi)>>>1;
    if(frames[mid].timestamp>=timestamp)hi=mid;
    else lo=mid+1;
  }
  return lo<frames.length?lo:frames.length-1;
}

function findSelfFrame(frame,selfId){
  const players=frame?.players;
  if(!players)return undefined;
  for(let i=0;i<players.length;i++)if(players[i].id===selfId)return players[i];
  return undefined;
}

// Rebuild the original frame envelope from normalized frames plus their flat event list.
function canonicalTimeline(timeline,game){
  const sourceFrames=timeline?.frames;
  if(!Array.isArray(sourceFrames)||!sourceFrames.length||sourceFrames.length>240)return null;
  const frameLen=sourceFrames.length;
  let allEventsKnown=Array.isArray(timeline.events),minuteFrames=true;
  for(let i=0;i<frameLen;i++){
    const ts=sourceFrames[i].timestamp;
    if(!known(ts)||ts<0||(i>0&&ts<=sourceFrames[i-1].timestamp))return null;
    if(sourceFrames[i].eventsKnown===false)allEventsKnown=false;
    if(minuteFrames&&Math.abs(ts-i*60000)>1500)minuteFrames=false;
  }
  const events=Array.isArray(timeline.events)?timeline.events:[],eventCount=Number.isSafeInteger(timeline.eventCount)?timeline.eventCount:events.length;
  if(eventCount>15000)return null;
  const roster=new Map();
  for(let i=0;i<game.participants.length;i++)roster.set(game.participants[i].id,game.participants[i]);
  const frames=new Array(frameLen);
  for(let i=0;i<frameLen;i++){
    const frame=sourceFrames[i],players=frame.players||[],participantFrames={};
    for(let j=0;j<players.length;j++){
      const p=players[j];
      if(!roster.has(p.id))continue;
      const value={participantId:p.id,position:coordinate(p.position),level:number(p.level),minionsKilled:zero(p.cs),jungleMinionsKilled:0};
      if(known(p.damage)){
        value.damageStats={totalDamageDoneToChampions:p.damage};
        value.championStats={}; // Marks the original detailed-frame branch; no invented champion stats.
      }
      participantFrames[p.id]=value;
    }
    frames[i]={timestamp:frame.timestamp,participantFrames,events:[]};
  }
  let objectiveTeams=true,eventTimes=allEventsKnown,killIdentities=true,killPositions=true,soloObjectives=true;
  const selfId=game.self.id;
  for(let i=0;i<events.length;i++){
    const event=events[i];
    const type=event.type;
    if(type!=='CHAMPION_KILL'&&type!=='ELITE_MONSTER_KILL')continue;
    if(!known(event.timestamp)||event.timestamp<0){eventTimes=false;continue;}
    const killer=roster.get(event.killerId),explicit=number(event.killerTeamId);
    const killerTeamId=(explicit===100||explicit===200)?explicit:(killer?.teamId===100||killer?.teamId===200)?killer.teamId:null;
    const rawAssists=event.assists;
    const hasAssistsArray=Array.isArray(rawAssists);
    const assists=[];
    let allAssistsInRoster=true;
    if(hasAssistsArray){
      for(let a=0;a<rawAssists.length;a++){
        const aid=rawAssists[a];
        if(roster.has(aid))assists.push(aid);
        else allAssistsInRoster=false;
      }
    }
    const pos=coordinate(event.position);
    const normalized={type,timestamp:event.timestamp,killerId:number(event.killerId),victimId:number(event.victimId),killerTeamId,assistingParticipantIds:assists,position:pos,monsterType:event.monster||''};
    if(type==='ELITE_MONSTER_KILL'){
      if(!killerTeamId||explicit!==null&&killer&&explicit!==killer.teamId)objectiveTeams=false;
      if(!event.monster)objectiveTeams=false;
      if(!hasAssistsArray||event.assistsKnown===false)soloObjectives=false;
    }else{
      if(!roster.has(event.victimId)||event.killerId!==0&&!killer||!hasAssistsArray||event.assistsKnown===false||!allAssistsInRoster)killIdentities=false;
      if((event.killerId===selfId||assists.includes(selfId))&&event.timestamp<=14*60000&&!pos)killPositions=false;
    }
    frames[findFrameIndex(frames,event.timestamp)].events.push(normalized);
  }
  const lastTs=sourceFrames[frameLen-1].timestamp;
  const coversEnd=known(game.duration)&&game.duration>0&&lastTs>=game.duration*1000-90000;
  const sampleEnd=frameLen<15?frameLen:15;
  let positions=sampleEnd>1;
  for(let i=1;i<sampleEnd;i++){
    if(!coordinate(findSelfFrame(sourceFrames[i],selfId)?.position)){positions=false;break;}
  }
  const at3=findSelfFrame(sourceFrames[3],selfId),at4=findSelfFrame(sourceFrames[4],selfId);
  const earlyGank=minuteFrames&&known(at3?.cs)&&known(at3?.level)&&!!at4&&killPositions&&killIdentities&&eventTimes;
  const earlyDeaths=eventTimes&&killIdentities&&lastTs>=Math.min(game.duration*1000,15*60000)-1500;
  return {details:{source:'sgp',gameId:game.id,data:{json:{frames}}},availability:{
    frames:frameLen,events:eventCount,objectives:objectiveTeams&&eventTimes&&coversEnd,
    soloObjectives,earlyDeaths,positions:!!positions&&minuteFrames,killPositions:killPositions&&killIdentities&&eventTimes&&coversEnd,
    earlyGank,minuteFrames,coversEnd,csSplit:false
  }};
}

function metricDependencies(game){
  const p=game.self,team=game.participants.filter(q=>q.team===p.team),all=game.participants;
  const self=key=>known(p[key]),every=(list,key)=>list.every(q=>known(q[key]));
  const duration=known(game.duration)&&game.duration>0,kda=self('kills')&&self('deaths')&&self('assists');
  const teamKills=every(team,'kills'),teamDamage=every(team,'damage'),teamTaken=every(team,'damageTaken');
  const out={teamParticipantCount:true,win:true,kda,killParticipation:self('kills')&&self('assists')&&teamKills,damageGoldEfficiency:self('damage')&&self('gold'),killDamageEfficiency:self('kills')&&teamKills&&teamDamage,healingRatioToTeamAverageDamageTaken:self('heal')&&teamTaken,championDamagePerMinute:self('damage')&&duration,csPerMinute:self('cs')&&duration};
  for(let i=0;i<RATIO_METRIC_PREFIXES.length;i++){
    const [prefix,key]=RATIO_METRIC_PREFIXES[i];
    const teamOk=key==='damage'?teamDamage:key==='damageTaken'?teamTaken:every(team,key);
    const allOk=teamOk&&every(all,key);
    out[`${prefix}RatioToTeamMax`]=teamOk;
    out[`${prefix}RatioToExpectedContribution`]=teamOk;
    out[`${prefix}RatioToMax`]=allOk;
    out[`${prefix}PercentageOfTeam`]=teamOk;
  }
  return out;
}

const SCORE_DEPS={kdaScore:['kda'],winRateScore:['win'],dmgScore:['championDamageRatioToExpectedContribution'],dmgTakenScore:['damageTakenRatioToExpectedContribution'],healingScore:['healingRatioToTeamAverageDamageTaken'],csScore:['csPerMinute'],goldScore:['goldRatioToExpectedContribution'],participationScore:['killParticipation'],visionScore:['visionScoreRatioToExpectedContribution']};
const SCORE_DEP_ENTRIES=Object.entries(SCORE_DEPS);
function gateScore(score,dependencies){
  let anyNull=false;
  for(let i=0;i<SCORE_DEP_ENTRIES.length;i++){
    const [key,fields]=SCORE_DEP_ENTRIES[i];
    if(!fields.every(field=>dependencies[field])){score[key]=null;anyNull=true;}
    else if(score[key]===null)anyNull=true;
  }
  if(anyNull){score.total=null;score.outstanding=null;score.extraordinary=null;}
}

function aggregateAvailability(output,rows){
  const count=rows.length,all=test=>count>0&&rows.every(test),samples=test=>rows.filter(test).length;
  const summary={},score={};
  for(const key of Object.keys(output.summary)){
    let test;
    if(['kills','deaths','assists'].includes(key))test=row=>known(row.game.self[key]);
    else if(key==='avgKda'||key==='kdaCv')test=row=>row.metrics.kda;
    else if(key==='winRate')test=()=>true;
    else if(key==='avgVisionScore')test=row=>known(row.game.self.vision);
    else if(key==='avgSoloKills')test=row=>known(row.game.self.soloKills);
    else if(key==='avgEnemyMissingPings')test=row=>known(row.game.self.pings?.enemyMissingPings);
    else if(key==='avgPings')test=row=>PINGS.every(field=>known(row.game.self.pings?.[field]));
    else {const field=key.startsWith('avg')?key[3].toLowerCase()+key.slice(4):key;test=row=>row.metrics[field]===true;}
    summary[key]=samples(test);
    if(!all(test))output.summary[key]=null;
  }
  for(let i=0;i<SCORE_DEP_ENTRIES.length;i++){
    const [key,fields]=SCORE_DEP_ENTRIES[i];
    const test=row=>fields.every(field=>row.metrics[field]);score[key]=samples(test);
    if(!all(test))output.akariScore[key]=null;
  }
  if(SCORE_DEP_ENTRIES.some(([key])=>output.akariScore[key]===null)){output.akariScore.total=null;output.akariScore.outstanding=null;output.akariScore.extraordinary=null;}
  if(output.summary.kdaCv<0)output.summary.kdaCv=null; // Original -1 sentinel: zero mean has no CV.
  if(!all(row=>POSITIONS.has(row.game.self.position)))output.positions=null;
  if(output.spells&&!all(row=>row.game.self.spells?.length===2&&row.game.self.spells.every(known)))output.spells={flashOnD:null,flashOnF:null};
  for(const key of ['all','normal','cherry']){
    const group=key==='all'?rows:rows.filter(row=>(row.game.mode==='CHERRY')===(key==='cherry'));
    if(group.some(row=>!known(row.game.created)||!known(row.game.duration))){output.winLoss[key].activeSessionWins=null;output.winLoss[key].activeSessionLosses=null;}
  }
  if(output.teamSide&&rows.some(row=>row.game.arena))output.teamSide={redSideCount:null,blueSideCount:null};
  return {summary,akariScore:score,positions:samples(row=>POSITIONS.has(row.game.self.position)),spells:samples(row=>row.game.self.spells?.length===2&&row.game.self.spells.every(known))};
}

function gateTimeline(single,row){
  if(!single.details)return;
  const available=row.timeline.availability,details=single.details;
  if(!available.objectives)for(const key of Object.keys(details.objectives))details.objectives[key]=null;
  else if(!available.soloObjectives)details.objectives.soloDragons=null;
  if(!available.earlyDeaths)details.earlyDeathsWithEnemyJunglerInvolved=null;
  if(!details.jungle)return;
  const jungle=details.jungle;
  if(!available.positions||!available.killPositions){
    for(const key of ['topZoneWeightSum','midZoneWeightSum','botZoneWeightSum','totalZoneWeightSum'])jungle[key]=null;
  }
  if(!available.killPositions){
    for(const key of ['topGanks','midGanks','botGanks'])jungle[key]=null;
    jungle.gankPositions=null;
  }
  if(!available.positions)jungle.minutePositions=null;
  if(!available.minuteFrames)jungle.startCamp=null;
  if(!available.earlyGank){jungle.level3GankDetected=null;jungle.level4GankDetected=null;jungle.level3KillPositions=null;jungle.level4KillPositions=null;}
}

function gateJungle(output,rows){
  if(!output)return;
  const junglers=rows.filter(row=>row.timeline&&row.game.map===11&&(row.game.self.position==='JUNGLE'||row.game.self.spells?.includes(11)));
  const all=test=>junglers.length>0&&junglers.every(row=>test(row.timeline.availability));
  if(!all(a=>a.positions&&a.killPositions))for(const key of ['topZoneWeightSum','midZoneWeightSum','botZoneWeightSum','totalZoneWeightSum','avgTopZonePercentage','avgMidZonePercentage','avgBotZonePercentage'])output[key]=null;
  if(!all(a=>a.positions))output.minutePositions=null;
  if(!all(a=>a.killPositions)){for(const key of ['totalTopGanks','totalMidGanks','totalBotGanks','avgTopGanks','avgMidGanks','avgBotGanks','gankPositions'])output[key]=null;}
  if(!all(a=>a.objectives))for(const key of Object.keys(output.objectives))output.objectives[key]=null;
  else if(!all(a=>a.soloObjectives))output.objectives.soloDragonRate=null;
  if(!all(a=>a.earlyGank)){
    for(const key of Object.keys(output.earlyGank))if(key!=='byTeam')output.earlyGank[key]=null;
    for(const key of Object.keys(output.earlyGank.byTeam))if(!key.endsWith('Games'))output.earlyGank.byTeam[key]=null;
  }
  if(!all(a=>a.minuteFrames))output.firstClearCamp=null;
}

/** Original AggregatedAnalysis shape, with conservative nulls when any metric dependency is absent. */
export function analyzeAkariHistory(games,{timelines={}}={}){
  const rows=[],seen=new Set();let target='';
  const isMap=timelines instanceof Map;
  for(const game of Array.isArray(games)?games:[]){
    if(!game?.self||!validPuuid(game.self.puuid)||!['win','loss'].includes(game.self.result)||!completeRoster(game))continue;
    if(game.pve||game.gameType!=='MATCHED_GAME')continue;
    if(!Number.isSafeInteger(game.id)||game.id<=0||seen.has(game.id))continue;
    if(!game.participants.some(p=>p.id===game.self.id&&p.puuid===game.self.puuid))continue;
    if(target&&target!==game.self.puuid)throw Error('Akari history requires a single query target');
    target=game.self.puuid;seen.add(game.id);
    const timeline=canonicalTimeline(isMap?timelines.get(game.id):timelines[game.id],game);
    rows.push({game,summary:canonicalSummary(game),timeline,metrics:metricDependencies(game)});
  }
  if(!rows.length)return null;
  rows.sort((a,b)=>(b.game.created??0)-(a.game.created??0)||b.game.id-a.game.id);
  const output=analyzeGames(rows.map(row=>row.timeline?{gameId:row.game.id,summary:row.summary,details:row.timeline.details}:{gameId:row.game.id,summary:row.summary}),target);
  const availability=aggregateAvailability(output,rows);
  const rowsByChampion=new Map();
  for(let i=0;i<rows.length;i++){
    const cid=rows[i].game.self.champion;
    let list=rowsByChampion.get(cid);
    if(!list){list=[];rowsByChampion.set(cid,list);}
    list.push(rows[i]);
  }
  // Run all upstream aggregates before mutating the cached single results.
  for(const champion of Object.values(output.champions)){
    const championRows=rowsByChampion.get(champion.championId)||[];
    champion.availability=aggregateAvailability(champion,championRows);
    gateJungle(champion.jungle,championRows);
  }
  gateJungle(output.jungle,rows);
  for(let i=0;i<rows.length;i++){
    const row=rows[i],single=output.map[row.game.id];
    for(const key of Object.keys(single.summary))if(row.metrics[key]===false)single.summary[key]=null;
    gateScore(single.akariScore,row.metrics);gateTimeline(single,row);
  }
  const detailed=[];
  const timelineAvailabilities={};
  let missingEarlyDeaths=false;
  for(let i=0;i<rows.length;i++){
    const row=rows[i];
    if(!row.timeline)continue;
    detailed.push(row);
    timelineAvailabilities[row.game.id]=row.timeline.availability;
    if(!row.timeline.availability.earlyDeaths)missingEarlyDeaths=true;
  }
  if(output.details&&missingEarlyDeaths)output.details.avgEarlyDeathsWithEnemyJunglerInvolved=null;
  output.availability={...availability,inputCount:Array.isArray(games)?games.length:0,includedCount:rows.length,excludedCount:(Array.isArray(games)?games.length:0)-rows.length,
    details:output.detailsCount,csSplit:false,conservative:true,
    timelines:timelineAvailabilities};
  return output;
}

/** Original analyzePlayers; absent measurements never enter the displayed team result as zero. */
export function analyzeAkariTeam(playerAnalyses){
  const players=(Array.isArray(playerAnalyses)?playerAnalyses:[]).filter(a=>a?.count>0&&a.summary&&a.winLoss?.all&&a.akariScore);
  if(!players.length)return null;
  const safe=players.map(a=>({...a,summary:{...a.summary,kills:a.summary.kills??0,deaths:a.summary.deaths??0,assists:a.summary.assists??0},akariScore:{...a.akariScore,total:a.akariScore.total??0}}));
  const output=analyzePlayers(safe);
  for(const key of ['kills','deaths','assists'])if(players.some(a=>!known(a.summary[key])))output[key]=null;
  if(['kills','deaths','assists'].some(key=>output[key]===null))output.avgKda=null;
  if(players.some(a=>!known(a.akariScore.total)))for(const key of ['avgAkariScore','akariScoreCv','akariScoreBsi'])output[key]=null;
  // Upstream standardize(equal scores) yields CV=-1 and BSI division by zero.
  if(output.akariScoreCv<0)output.akariScoreCv=null;
  for(const key of Object.keys(output))if(typeof output[key]==='number'&&!Number.isFinite(output[key]))output[key]=null;
  return output;
}

/** Historical pairwise minimum co-occurrence inference. Caller owns region/source scoping. */
export function inferHistoricalGroups(games,visiblePuuids,threshold=5){
  const visibleSet=new Set(Array.from(visiblePuuids||[]).filter(validPuuid));
  if(visibleSet.size<2)return [];
  if(visibleSet.size>16)throw Error('Historical group inference is limited to 16 visible players');
  if(!Number.isSafeInteger(threshold)||threshold<1)throw Error('Invalid historical group threshold');
  const seen=new Set(),matches=[];
  for(const game of Array.isArray(games)?games:[]){
    if(!game||!completeRoster(game)||!Number.isSafeInteger(game.id))continue;
    // The caller supplies a source/region-unique game key when combining server histories.
    const scope=typeof game.historyKey==='string'?game.historyKey:`${game.source||''}:${game.region||game.server||''}:${game.id}`;
    if(seen.has(scope))continue;seen.add(scope);
    const groups=new Map();
    for(const p of game.participants){
      if(!validPuuid(p.puuid)||!visibleSet.has(p.puuid))continue;
      const members=groups.get(p.team)||new Set();members.add(p.puuid);groups.set(p.team,members);
    }
    for(const members of groups.values())if(members.size>1)matches.push({id:scope,players:[...members]});
  }
  const counts=new Map();
  for(const match of matches)for(const puuid of match.players)counts.set(puuid,(counts.get(puuid)||0)+1);
  const eligible=[...visibleSet].filter(puuid=>(counts.get(puuid)||0)>=threshold);
  if(eligible.length<2)return [];
  return calculateTogetherTimes(matches,eligible,threshold);
}
