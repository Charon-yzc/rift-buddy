// Adapted from League Akari 60f1584c (MIT, Copyright 2026 Hanxven).
// Keep an explicit unknown value: an absent field is never a measured zero.
import {compileHistoryFilter,matchesRules} from './filters.mjs';
import {cleanHistoricalStats,cleanVictimDamage} from './stats.mjs';
import {cleanPublicStats} from './public-stats.mjs';
export const number=value=>typeof value==='number'&&Number.isFinite(value)&&value>=0?value:null;
export const text=value=>typeof value==='string'?value.normalize('NFKC').replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g,'').trim().slice(0,96):'';
export const validPuuid=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{16,160}$/.test(value)&&!/^0+$/.test(value.replace(/-/g,''));
export const looksLikePuuid=value=>typeof value==='string'&&(/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(value)||/^[A-Za-z0-9_-]{64,160}$/.test(value));
const ratio=(a,b)=>a!==null&&b!==null&&b>0?a/b:null;
const sum=values=>values.length&&values.every(v=>v!==null)?values.reduce((a,b)=>a+b,0):null;
export const QUEUES={420:'单双排',440:'灵活组排',430:'匹配',400:'征召匹配',450:'大乱斗',2400:'海克斯大乱斗',1700:'斗魂竞技场',1750:'斗魂竞技场',480:'快速模式',490:'快速匹配',900:'无限火力',1900:'无限火力',1020:'克隆模式',0:'自定义'};
export const queueName=id=>QUEUES[id]||`队列 ${id??'未知'}`;
const PVE=new Set([31,32,33,34,35,36,52,800,801,810,820,830,831,832,840,841,842,850,851,852,860,870,880,890,2000,2010,2020,90,91,92,950,951,960,961,981,982,990,1030,1031,1032,1040,1041,1050,1051,1060,1061,1070,1071,1800,1810,1820,1830,1840,1850,1860,1870,1880,1890]);
export function matchResult(end,s){
 if(text(end).startsWith('Abort_'))return 'abort';
 if(s.gameEndedInEarlySurrender===true)return 'remake';
 if(s.teamEarlySurrendered===true)return 'loss';
 return s.win===true?'win':s.win===false?'loss':'unknown';
}
const METRICS={damage:'totalDamageDealtToChampions',physicalDamage:'physicalDamageDealtToChampions',magicDamage:'magicDamageDealtToChampions',trueDamage:'trueDamageDealtToChampions',damageTaken:'totalDamageTaken',physicalTaken:'physicalDamageTaken',magicTaken:'magicDamageTaken',trueTaken:'trueDamageTaken',gold:'goldEarned',goldSpent:'goldSpent',heal:'totalHeal',vision:'visionScore',towerDamage:'damageDealtToTurrets',cc:'timeCCingOthers',shield:'totalDamageShieldedOnTeammates',allyHeal:'totalHealsOnTeammates',soloKills:'soloKills',doubleKills:'doubleKills',tripleKills:'tripleKills',quadraKills:'quadraKills',pentaKills:'pentaKills',wardsPlaced:'wardsPlaced',wardsKilled:'wardsKilled',controlWards:'visionWardsBoughtInGame',timeDead:'totalTimeSpentDead'};
export function normalizeMatch(raw,source='lcu',puuid=''){
 const d=source==='sgp'?raw?.json:raw;if(!d||!Number.isSafeInteger(d.gameId)||d.gameId<=0)return null;
 const arena=d.gameMode==='CHERRY',identities=Array.isArray(d.participantIdentities)?d.participantIdentities:[];
 const participants=(Array.isArray(d.participants)?d.participants:[]).slice(0,30).map(p=>{
  const s=source==='sgp'?p:p.stats||{},identity=source==='sgp'?p:identities.find(i=>i.participantId===p.participantId)?.player||{};
  const name=text(identity.riotIdGameName||identity.gameName||identity.summonerName),tag=text(identity.riotIdTagline||identity.tagLine),id=validPuuid(identity.puuid)?identity.puuid:'';
  const styles=source==='sgp'?[0,1].map(index=>{
   const v=s.perks?.styles?.[index],count=Math.max(index===0?4:2,Math.min(4,v?.selections?.length||0));
   return {style:number(v?.style),selections:Array.from({length:count},(_,slot)=>{
    const k=v?.selections?.[slot];return {perk:number(k?.perk),var1:number(k?.var1),var2:number(k?.var2),var3:number(k?.var3)};
   })};
  }):[{style:number(s.perkPrimaryStyle),selections:[0,1,2,3].map(i=>({perk:number(s['perk'+i]),var1:number(s['perk'+i+'Var1']),var2:number(s['perk'+i+'Var2']),var3:number(s['perk'+i+'Var3'])}))},{style:number(s.perkSubStyle),selections:[4,5].map(i=>({perk:number(s['perk'+i]),var1:number(s['perk'+i+'Var1']),var2:number(s['perk'+i+'Var2']),var3:number(s['perk'+i+'Var3'])}))}];
  return {id:number(p.participantId),puuid:id,name:name+(tag?'#'+tag:''),champion:number(p.championId),team:arena?`CHERRY-${number(s.playerSubteamId)??'unknown'}`:`TEAM-${number(p.teamId)??'unknown'}`,teamId:number(p.teamId),placement:number(s.subteamPlacement),position:text(s.teamPosition||s.individualPosition),level:number(s.champLevel),kills:number(s.kills),deaths:number(s.deaths),assists:number(s.assists),cs:sum([number(s.totalMinionsKilled),number(s.neutralMinionsKilled)]),
    items:[0,1,2,3,4,5,6].map(i=>number(s['item'+i])),roleBoundItem:number(s.roleBoundItem),spells:[number(p.spell1Id),number(p.spell2Id)],augments:[1,2,3,4,5,6].map(i=>number(s['playerAugment'+i])).filter(v=>v>0),augmentSlots:[1,2,3,4,5,6].map(i=>number(s['playerAugment'+i])),styles,runes:styles.flatMap(v=>v.selections.map(k=>k.perk)).filter(v=>v>0),statPerks:source==='sgp'?Object.fromEntries(['offense','flex','defense'].map(k=>[k,number(s.perks?.statPerks?.[k])])):null,result:matchResult(d.endOfGameResult,s),surrender:s.gameEndedInSurrender===true||s.teamEarlySurrendered===true,
    publicStats:Object.fromEntries(Object.entries(cleanPublicStats(p,source)).filter(([,value])=>value!==null)),...Object.fromEntries(Object.entries(METRICS).map(([key,field])=>[key,number(key==='magicTaken'&&source==='lcu'?s.magicalDamageTaken??s.magicDamageTaken:s[field]??s.challenges?.[field])]))};
 });
 const arenaTeams=new Set(participants.filter(p=>p.placement>0&&!p.team.endsWith('unknown')).map(p=>p.team)).size;
 const arenaSize=d.queueId===1750?3:2;
 const completeTeams=arena?arenaTeams>=2&&participants.length===arenaTeams*arenaSize&&participants.every(p=>p.placement>0&&!p.team.endsWith('unknown')&&participants.filter(q=>q.team===p.team).length===arenaSize):participants.length===10&&[100,200].every(id=>participants.filter(p=>p.teamId===id).length===5);
 for(const p of participants){if(arena&&arenaTeams>1&&p.placement>0&&!['abort','remake'].includes(p.result))p.result=p.placement<=Math.floor(arenaTeams/2)?'win':'loss';const team=participants.filter(t=>t.team===p.team);p.kda=p.kills!==null&&p.assists!==null&&p.deaths!==null?(p.kills+p.assists)/Math.max(1,p.deaths):null;p.kp=completeTeams?ratio(p.kills===null||p.assists===null?null:p.kills+p.assists,sum(team.map(t=>t.kills))):null;p.damageShare=completeTeams?ratio(p.damage,sum(team.map(t=>t.damage))):null;p.csPerMinute=ratio(p.cs,number(d.gameDuration)===null?null:d.gameDuration/60);p.damagePerMinute=ratio(p.damage,number(d.gameDuration)===null?null:d.gameDuration/60);}
 const teams=[...new Set(participants.map(p=>p.team))].map(key=>{const members=participants.filter(p=>p.team===key),info=(d.teams||[]).find(t=>`TEAM-${t.teamId}`===key);return {key,result:members[0]?.result||'unknown',placement:members[0]?.placement??null,kills:sum(members.map(p=>p.kills)),gold:sum(members.map(p=>p.gold)),damage:sum(members.map(p=>p.damage)),bans:(info?.bans||[]).slice(0,10).map(b=>number(b.championId)).filter(Boolean),objectives:source==='sgp'?Object.fromEntries(['baron','dragon','tower','inhibitor','riftHerald','horde','atakhan'].map(k=>[k,number(info?.objectives?.[k]?.kills)])):Object.fromEntries(['baron','dragon','tower','inhibitor','riftHerald','horde'].map(k=>[k,number(info?.[k+'Kills'])]))};});
 return {id:d.gameId,source,created:number(d.gameCreation),duration:number(d.gameDuration),version:text(d.gameVersion),gameType:text(d.gameType),queue:number(d.queueId),mode:text(d.gameMode),map:number(d.mapId),arena,completeTeams,pve:PVE.has(d.queueId)||!!d.gameType&&d.gameType!=='MATCHED_GAME',participants,teams,self:participants.find(p=>p.puuid&&p.puuid===puuid)||null};
}
const EVENT_FIELDS=['timestamp','participantId','creatorId','killerId','victimId','itemId','beforeId','afterId','skillSlot','teamId','killerTeamId','level','bounty','shutdownBounty','multiKillLength'];
export function normalizeTimeline(raw,source='lcu'){
 const d=source==='sgp'?raw?.json:raw;if(!Array.isArray(d?.frames))throw Error('对局时间线数据不完整');
 if(d.frames.length>240)throw Error('对局时间线超出显示范围');
 const events=[],frames=d.frames.map(f=>{
    const players=Object.values(f.participantFrames||{}).slice(0,30).map(p=>({id:number(p.participantId),gold:number(p.totalGold),currentGold:number(p.currentGold),cs:sum([number(p.minionsKilled),number(p.jungleMinionsKilled)]),xp:number(p.xp),level:number(p.level),...Object.fromEntries(Object.entries({damage:'totalDamageDoneToChampions',physicalDamage:'physicalDamageDoneToChampions',magicDamage:'magicDamageDoneToChampions',trueDamage:'trueDamageDoneToChampions',damageTaken:'totalDamageTaken',physicalTaken:'physicalDamageTaken',magicTaken:'magicDamageTaken',trueTaken:'trueDamageTaken'}).map(([key,value])=>[key,number(p.damageStats?.[value])])),stats:cleanHistoricalStats(p.championStats),position:number(p.position?.x)!==null&&number(p.position?.y)!==null?{x:p.position.x,y:p.position.y}:null}));
     for(const e of (f.events||[])){
       if(events.length>=15000)throw Error('对局事件超出显示范围');
       const rawAssists=e.assistingParticipantIds;
       const assists=Array.isArray(rawAssists)?rawAssists.slice(0,30).filter(id=>Number.isSafeInteger(id)&&id>0):[];
       const assistsKnown=Array.isArray(rawAssists)&&assists.length===rawAssists.length;
       events.push({type:text(e.type),...Object.fromEntries(EVENT_FIELDS.map(k=>[k,number(e[k])])),assists,assistsKnown,monster:text(e.monsterType),monsterSubType:text(e.monsterSubType),building:text(e.buildingType),towerType:text(e.towerType),lane:text(e.laneType),wardType:text(e.wardType),levelUpType:text(e.levelUpType),killType:text(e.killType),victimDamageReceived:cleanVictimDamage(e.victimDamageReceived),victimDamageDealt:cleanVictimDamage(e.victimDamageDealt),position:number(e.position?.x)!==null&&number(e.position?.y)!==null?{x:e.position.x,y:e.position.y}:null});
     }
   return {timestamp:number(f.timestamp),players,eventsKnown:Array.isArray(f.events)};
 });
 // Keep frame and event order when a missing time cannot place a kill on the clock.
 if(events.every(event=>event.timestamp!==null))events.sort((a,b)=>a.timestamp-b.timestamp);
 return {frames,events};
}
function localMidnight(value,nextDay=false){
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return NaN;
 const [year,month,day]=value.split('-').map(Number);
 const date=new Date(0);
 date.setFullYear(year,month-1,day);
 date.setHours(0,0,0,0);
 if(date.getFullYear()!==year||date.getMonth()!==month-1||date.getDate()!==day)return NaN;
 return nextDay?date.setHours(24,0,0,0):date.getTime();
}
export function filterMatches(games,filter={}){
 const from=filter.from?localMidnight(filter.from):null,to=filter.to?localMidnight(filter.to,true):null;
 if(Number.isNaN(from)||Number.isNaN(to))return [];
 const advanced=compileHistoryFilter(filter.advanced);
 if(!advanced.valid)return [];
 const hasAdvanced=advanced.rules.length>0||advanced.tree!==null;
 const wantResult=filter.result||null;
 const wantChampion=filter.champion?Number(filter.champion):null;
 const wantQueue=filter.queue?Number(filter.queue):null;
 const wantPosition=filter.position||null;
 const wantMinKda=filter.minKda?Number(filter.minKda):null;
 const excludePve=Boolean(filter.excludePve);
 const checkDate=from!==null||to!==null;
 return games.filter(m=>{
  if(checkDate&&!Number.isFinite(m.created))return false;
  const p=m.self;
  return (!wantResult||p?.result===wantResult)&&(wantChampion===null||p?.champion===wantChampion)&&(wantQueue===null||m.queue===wantQueue)&&(!wantPosition||p?.position===wantPosition)&&(wantMinKda===null||(p?.kda!==null&&p?.kda>=wantMinKda))&&(from===null||m.created>=from)&&(to===null||m.created<to)&&(!excludePve||!m.pve)&&(!hasAdvanced||matchesRules(m,advanced));
 });
}
