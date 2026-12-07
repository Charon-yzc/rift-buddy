import https from 'node:https';
import {types} from 'node:util';
import {identifyMode} from '../src/core/game-mode.mjs';
import {championAttackType} from '../src/core/combat-models.mjs';
import {sanitizePublicEvents} from './live-events.mjs';
const routes=new Set(['/liveclientdata/activeplayer','/liveclientdata/playerlist','/liveclientdata/gamestats','/liveclientdata/eventdata']);
// The HTTPS agent unreferences free sockets and references them again on reuse.
const liveAgent=new https.Agent({keepAlive:true,maxSockets:4,maxFreeSockets:4,keepAliveMsecs:15000,scheduling:'lifo'});
const championByLower=new WeakMap();
const liveInFlight=new WeakMap();
const gameContextFields=['gameId','queueId','mapId','mapNumber','gameMode','modeConflict'];
const POSITIONS={TOP:'top',JUNGLE:'jungle',MIDDLE:'mid',BOTTOM:'bottom',UTILITY:'support'};

export function liveRequest(route){
 if(!routes.has(route))throw Error('不支持此局内读取');
 return new Promise((resolve,reject)=>{
  let settled=false;
  const finish=(err,val)=>{if(settled)return;settled=true;if(err)reject(err);else resolve(val);};
  const request=https.get({hostname:'127.0.0.1',port:2999,path:route,agent:liveAgent,rejectUnauthorized:false,timeout:1800,headers:{Accept:'application/json'}},response=>{
   const chunks=[];let size=0;
   response.on('error',()=>finish(Error('局内读取已中断')));
   response.on('aborted',()=>finish(Error('局内读取已中断')));
   response.on('data',chunk=>{if(settled)return;size+=chunk.length;if(size>1_000_000)request.destroy(new Error('局内数据过大'));else chunks.push(chunk);});
   response.on('end',()=>{if(settled)return;if(response.statusCode!==200)return finish(Error('局内接口暂不可用'));const raw=Buffer.concat(chunks).toString('utf8');try{finish(null,JSON.parse(raw));}catch{finish(Error('局内数据格式异常'));}});
   response.on('close',()=>finish(Error('局内读取已中断')));
  });request.on('timeout',()=>request.destroy(Error('局内读取超时')));request.on('error',()=>finish(Error('局内接口暂不可用')));
 });
}
const score=n=>Number.isInteger(n)&&n>=0&&n<=10000?n:null;
function scores(p){
 const s=p?.scores;
 return {
  kills:score(s?.kills),
  deaths:score(s?.deaths),
  assists:score(s?.assists),
  creepScore:score(s?.creepScore),
 };
}
const skillLevel=ability=>{
 const level=ability?.abilityLevel;
 return Number.isInteger(level)&&level>=0&&level<=10?level:null;
};
function inventoryOf(p){
 const raw=p?.items;
 if(!Array.isArray(raw))return [];
 const out=[];
 for(let i=0;i<raw.length&&out.length<12;i++){
  const item=raw[i];
  if(!Number.isInteger(item?.itemID)||item.itemID<=0||!Number.isInteger(item.count)||item.count<=0)continue;
  const entry={id:String(item.itemID),count:Math.min(item.count,6)};
  if(Number.isInteger(item.slot)&&item.slot>=0&&item.slot<=11)entry.slot=item.slot;
  out.push(entry);
 }
 return out;
}
// An unread bag is different from a confirmed empty one. Keep valid entries
// for display, but never use a partial bag for component credit or shopping.
const ownInventoryKnown=items=>Array.isArray(items)&&items.length<=12&&items.every(i=>Number.isInteger(i?.itemID)&&i.itemID>=0&&(i.itemID===0?i.count===undefined||Number.isInteger(i.count)&&i.count>=0:Number.isInteger(i.count)&&i.count>=0));
const publicInventoryKnown=items=>Array.isArray(items)&&items.length<=12&&items.every(i=>Number.isInteger(i?.itemID)&&i.itemID>=0&&(i.count===undefined||Number.isInteger(i.count)&&i.count>=0));
const RAW_CHAMPION_PREFIX='game_character_displayname_';
function championOf(player,champions){
 let index=championByLower.get(champions);
 if(!index||index.length!==champions.length){
  const byLower=new Map();
  for(const champion of champions){
   const key=champion.id.toLowerCase();
   if(!byLower.has(key))byLower.set(key,champion);
  }
  index={length:champions.length,byLower};
  championByLower.set(champions,index);
 }
 const raw=String(player?.rawChampionName||'');
 const stripped=raw.startsWith(RAW_CHAMPION_PREFIX)?raw.slice(RAW_CHAMPION_PREFIX.length):raw;
 return index.byLower.get(stripped.toLowerCase());
}
const positionOf=p=>POSITIONS[p?.position]||null;
export function enemiesFromPlayers(own,players,champions){
 if(!Array.isArray(players)||!own)return[];
 const ownTeam=own.team||own.teamId||own.teamType;
 if(!ownTeam)return[];
 const out=[];
 for(let i=0;i<players.length&&out.length<5;i++){
  const p=players[i];
  if(!p||p===own)continue;
  const pTeam=p.team||p.teamId||p.teamType;
  if(!pTeam||pTeam===ownTeam||!String(p.rawChampionName||'').length)continue;
  const enemy=championOf(p,champions);
  if(!enemy)continue;
  out.push({id:enemy.id,name:enemy.name,level:Number.isInteger(p.level)&&p.level>=1&&p.level<=30?p.level:null,items:filterEnemyItems(p.items),itemsKnown:publicInventoryKnown(p.items)});
 }
 return out;
}
// Same-team public scoreboard feed, same shape and privacy posture as
// enemies: champion, level and visible items only, no identities. When our
// own team tag is unknown we cannot tell allies apart, so report none
// rather than guessing.
export function alliesFromPlayers(own,players,champions){
 if(!Array.isArray(players)||!own)return[];
 const ownTeam=own.team||own.teamId||own.teamType;
 if(!ownTeam)return[];
 const out=[];
 for(let i=0;i<players.length&&out.length<5;i++){
  const p=players[i];
  if(!p||p===own||(p.team||p.teamId||p.teamType)!==ownTeam||!String(p.rawChampionName||'').length)continue;
  const ally=championOf(p,champions);
  if(!ally)continue;
  out.push({id:ally.id,name:ally.name,level:Number.isInteger(p.level)&&p.level>=1&&p.level<=30?p.level:null,items:filterEnemyItems(p.items),itemsKnown:publicInventoryKnown(p.items)});
 }
 return out;
}
// Enemy holdings come from the public scoreboard feed, so a missing count
// means "shown without a stack number", not a phantom read: treat it as one.
// (Own inventory keeps the strict positive-count rule for purchase marking.)
function filterEnemyItems(items){
 if(!Array.isArray(items))return [];
 const out=[];
 for(let i=0;i<items.length&&out.length<12;i++){
  const item=items[i];
  if(!Number.isInteger(item?.itemID)||item.itemID<=0||(Number.isInteger(item.count)&&item.count<=0))continue;
  out.push({id:String(item.itemID),count:Number.isInteger(item.count)&&item.count>0?Math.min(item.count,6):1});
 }
 return out;
}
// The live client publishes the active player's real panel (runes, buffs and
// all). Allowlist numerics only; anything else stays out.
export function panelStats(raw){
 if(!raw||typeof raw!=='object')return null;
 const num=v=>Number.isFinite(v)?v:null;
 const ad=num(raw.attackDamage),ap=num(raw.abilityPower);
 if(ad===null&&ap===null)return null;
 const ratio=v=>v===null?null:(v>1&&v<=100?v/100:v);
 const out={ad,ap,armor:num(raw.armor),mr:num(raw.magicResist),
  atkSpeed:num(raw.attackSpeed),crit:ratio(num(raw.critChance)),critDamage:Number.isFinite(raw.critDamage)?(raw.critDamage>5?raw.critDamage/100:raw.critDamage):null,ms:num(raw.moveSpeed),
  hp:num(raw.currentHealth),maxHp:num(raw.maxHealth),regen:num(raw.healthRegenRate)};
 if((raw.resourceType==='MANA'||raw.resourceType==='ENERGY')&&Number.isFinite(raw.resourceMax)&&raw.resourceMax>0&&Number.isFinite(raw.resourceValue)&&raw.resourceValue>=0&&raw.resourceValue<=raw.resourceMax){
  out.resource={type:raw.resourceType,value:raw.resourceValue,max:raw.resourceMax};
 }
 if(Number.isFinite(raw.abilityHaste)&&raw.abilityHaste>=0&&raw.abilityHaste<=1000)out.abilityHaste=raw.abilityHaste;
 if(Number.isFinite(raw.magicPenetrationFlat)&&raw.magicPenetrationFlat>=0&&raw.magicPenetrationFlat<=1000)out.magicPenFlat=raw.magicPenetrationFlat;
 return out;
}
export function sanitizeLive(active,players,stats,champions,game={},events=null){
 // Names select the active player only. Retain a bounded whitelist of public
 // scoreboard facts, never identities, enemy gold, coordinates or cooldowns.
 const identity=active?.riotId||active?.summonerName;
 if(typeof identity!=='string'||!identity||!Array.isArray(players))return {available:false,reason:'暂未确认当前英雄'};
 let own=null,matchCount=0;
 for(let i=0;i<players.length;i++){
  const p=players[i];
  if(p&&(p.riotId||p.summonerName)===identity){own=p;if(++matchCount>1)break;}
 }
 if(matchCount!==1)return {available:false,reason:'暂未确认当前英雄'};
 const champion=championOf(own,champions);
 if(!champion)return {available:false,reason:'当前英雄暂不可读'};
 // Only positively-evidenced holdings enter the bag: entries without a valid
 // positive count are dropped instead of assumed owned, so a partial or
 // placeholder read at game start can never mark route items as purchased.
 const inventory=inventoryOf(own);
 const inventoryKnown=ownInventoryKnown(own.items);
 const teamKnown=own.team==='ORDER'||own.team==='CHAOS';
 const roster=[];
 if(teamKnown){
  for(let i=0,limit=Math.min(20,players.length);i<limit;i++){
   const p=players[i];
   if(!p||(p.team!=='ORDER'&&p.team!=='CHAOS'))continue;
   const c=championOf(p,champions);
   if(!c)continue;
   roster.push({
    champion:c.id,
    side:p.team===own.team?'ally':'enemy',
    self:p===own,
    level:Number.isInteger(p.level)&&p.level>=1&&p.level<=30?p.level:null,
    position:positionOf(p),
    inventory:filterEnemyItems(p.items),
    itemsKnown:publicInventoryKnown(p.items),
    scores:scores(p),
   });
  }
 }
 const liveMap=Number(stats?.mapNumber),lobbyMap=Number(game?.mapId);
 const mapId=Number.isInteger(liveMap)&&liveMap>0?liveMap:Number.isInteger(lobbyMap)&&lobbyMap>0?lobbyMap:null;
 const gameMode=String(game?.gameMode||'').trim()||String(stats?.gameMode||'');
 const mode=identifyMode({...stats,...game,...(mapId===null?{}:{mapId}),gameMode}).id;
 const ab=active.abilities;
 return {
  available:true,champion:champion.id,inventory,inventoryKnown,
  gold:Number.isFinite(active.currentGold)?Math.max(0,Math.floor(active.currentGold)):null,
  level:Number.isInteger(active.level)&&active.level>=1&&active.level<=30?active.level:null,
  skills:{Q:skillLevel(ab?.Q),W:skillLevel(ab?.W),E:skillLevel(ab?.E),R:skillLevel(ab?.R)},
  attackType:championAttackType(champion,active.level,ab?.Q?.id),
  scores:scores(own),roster,teamKnown,
  teamSide:own.team==='ORDER'?'blue':own.team==='CHAOS'?'red':null,
  position:positionOf(own),
  queueId:Number.isInteger(game?.queueId)?game.queueId:null,
  gameTime:Number.isFinite(stats?.gameTime)&&stats.gameTime>=0?stats.gameTime:null,
  mapId,mode,at:Date.now(),
  stats:panelStats(active.championStats),
  objectives:sanitizePublicEvents(events,players,own,stats?.gameTime),
  enemies:enemiesFromPlayers(own,players,champions),
  allies:alliesFromPlayers(own,players,champions),
 };
}
async function readLiveSnapshot(champions,game,request){
 try{const [active,players,stats,events]=await Promise.all([...['/liveclientdata/activeplayer','/liveclientdata/playerlist','/liveclientdata/gamestats'].map(route=>request(route)),Promise.resolve().then(()=>request('/liveclientdata/eventdata')).catch(()=>null)]);return sanitizeLive(active,players,stats,champions,game,events);}
 catch{return {available:false,reason:'尚未进入游戏，或国服局内接口不可用'};}
}
function captureGameContext(game){
 if(game===null)return {key:'[]',game:null};
 if(typeof game!=='object'||types.isProxy(game))return null;
 const prototype=Object.getPrototypeOf(game);
 if(prototype!==null&&prototype!==Object.prototype)return null;
 const snapshot=Object.create(null);
 let key='';
 for(let i=0;i<gameContextFields.length;i++){
  const field=gameContextFields[i];
  const descriptor=Object.getOwnPropertyDescriptor(game,field);
  if(!descriptor){
   if(field in game)return null;
   continue;
  }
  if(!descriptor.enumerable||!Object.hasOwn(descriptor,'value'))return null;
  const value=descriptor.value,type=typeof value;
  if(value!=null&&type!=='string'&&type!=='boolean'&&!Number.isFinite(value))return null;
  snapshot[field]=value;
  const serialized=type==='string'?JSON.stringify(value):Object.is(value,-0)?'-0':String(value);
  key+=`${field}:${type}:${serialized}|`;
 }
 return {key,game:snapshot};
}
export function liveSnapshot(champions,game={},request=liveRequest){
 if(request!==liveRequest||!Array.isArray(champions))return readLiveSnapshot(champions,game,request);
 const context=captureGameContext(game);
 if(!context)return readLiveSnapshot(champions,game,request);
 const {key}=context;
 let inFlight=liveInFlight.get(champions);
 if(!inFlight){
  inFlight=new Map();
  liveInFlight.set(champions,inFlight);
 }
 const existing=inFlight.get(key);
 if(existing)return existing;
 const snapshot=readLiveSnapshot(champions,context.game,request).finally(()=>inFlight.delete(key));
 inFlight.set(key,snapshot);
 return snapshot;
}
