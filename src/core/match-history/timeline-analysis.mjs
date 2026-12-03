// Postgame analyses adapted from Akari single/{objectives,jungle,early-deaths}
// and utils/geometry at 60f1584c. Sampled pathing is an estimate, not live tracking.
const zone=({x,y})=>x<5000&&y>9000?'top':x>9000&&y<5000?'bot':Math.abs(y-x)<=3500?'mid':y>x?'top':'bot';
const lane=({x,y})=>x<5000&&y>9000?'top':x>9000&&y<5000?'bot':Math.abs(y-x)<4000&&(x+y)/2>3000&&(x+y)/2<12000?'mid':null;
const CAMPS=[['blue','blue',3830,7880],['wolves','blue',3800,6440],['red','blue',7760,4010],['raptors','blue',6970,5460],['blue','red',10990,7000],['wolves','red',11020,8440],['red','red',7060,10870],['raptors','red',7850,9420]];
const jungler=p=>p.position==='JUNGLE'||p.spells?.includes(11);
const objectiveTeamId=id=>id===100||id===200?id:null;
export function analyzeTimeline(game,timeline){
  const self=game.self;if(!self)return null;const eventsKnown=timeline.frames?.every(frame=>frame.eventsKnown!==false)!==false,objectives=Object.fromEntries(['dragon','horde','herald','baron'].map(k=>[k,{count:0,first:null}]));
 let seenDragon=false,firstDragon=null,soloDragons=0,unresolved=0;
 for(const event of timeline.events){
  if(event.type!=='ELITE_MONSTER_KILL')continue;
  const team=objectiveTeamId(event.killerTeamId)??(event.killerId>0?objectiveTeamId(game.participants.find(p=>p.id===event.killerId)?.teamId):null);
  if(event.monster==='DRAGON'&&!seenDragon){
   seenDragon=true;
   if(team!==null&&objectiveTeamId(self.teamId)!==null)firstDragon=team===self.teamId;
  }
  if(team==null){unresolved++;continue;}
  if(team!==self.teamId)continue;
  const key={DRAGON:'dragon',HORDE:'horde',RIFTHERALD:'herald',BARON_NASHOR:'baron'}[event.monster];
  if(!key)continue;
  objectives[key].count++;
  if(objectives[key].count===1&&Number.isFinite(event.timestamp))objectives[key].first=event.timestamp/1000;
  if(key==='dragon'&&self.id>0&&event.killerId===self.id&&event.assistsKnown!==false&&Array.isArray(event.assists)&&!event.assists.length)soloDragons++;
 }
 let earlyJungleDeaths=null;const rift=game.map===11&&game.mode==='CLASSIC';
 if(eventsKnown&&rift&&!jungler(self)){
  const enemies=game.participants.filter(p=>p.team!==self.team),byPosition=enemies.filter(p=>p.position==='JUNGLE');
  const ids=(byPosition.length?byPosition:enemies.filter(jungler)).map(p=>p.id);
  const kills=timeline.events.filter(v=>v.type==='CHAMPION_KILL'),deaths=kills.filter(v=>v.victimId===self.id);
  if(ids.length&&kills.every(v=>v.assistsKnown!==false)&&deaths.every(v=>Number.isFinite(v.timestamp))){
   earlyJungleDeaths=deaths.filter(v=>v.timestamp<=900000&&(ids.includes(v.killerId)||v.assists?.some(id=>ids.includes(id)))).length;
  }
 }
 let jungle=null;
 if(rift&&jungler(self)){
  const positions=timeline.frames.filter(f=>Number.isFinite(f.timestamp)&&f.timestamp>0&&f.timestamp<=840000).flatMap(f=>{const p=f.players.find(p=>p.id===self.id);return p?.position?[{...p.position,minute:f.timestamp/60000,zone:zone(p.position)}]:[];});
  const ganks=timeline.events.filter(v=>v.type==='CHAMPION_KILL'&&Number.isFinite(v.timestamp)&&v.timestamp<=840000&&v.position&&(v.killerId===self.id||v.assists?.includes(self.id))).map(v=>({...v.position,timestamp:v.timestamp,lane:lane(v.position)}));
  const first=positions.find(p=>Math.abs(p.minute-1)<0.2),nearest=first?[...CAMPS].sort((a,b)=>(first.x-a[2])**2+(first.y-a[3])**2-((first.x-b[2])**2+(first.y-b[3])**2))[0]:null;
  jungle={estimated:true,start:nearest?{camp:nearest[0],side:nearest[1]}:null,positions,ganks,weights:Object.fromEntries(['top','mid','bot'].map(k=>[k,positions.filter(p=>p.zone===k).length+5*ganks.filter(p=>zone(p)===k).length]))};
 }
  if(!eventsKnown){for(const value of Object.values(objectives)){value.count=null;value.first=null;}firstDragon=null;soloDragons=null;unresolved++;}
  return {objectives,firstDragon,soloDragons,unresolved,earlyJungleDeaths,jungle};
}
