import fs from 'node:fs/promises';
import path from 'node:path';
import https from 'node:https';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const execFileAsync=promisify(execFile);
import {sanitizeGame,identifyMode} from '../src/core/game-mode.mjs';
import {publicDraftTeam} from '../src/core/ranked-draft.mjs';
import {RUNE_PHASES,runeWriteContext,validateRuneWriteContext,sameRuneWriteContext} from '../src/core/rune-context.mjs';
import {normalizeChampionIds,pickEligibilityContext} from '../src/core/pick-eligibility.mjs';
import {publicPlayerIdentity,publicPlayerName,sameIdentity,lobbyPartyMembers,sanitizeLobbyParty,freshDraftLobby,resolveClientParty,normalizePartyIds} from '../src/core/client-party.mjs';
import {LOBBY_PHASES,LOBBY_AUTO_FRESH_MS} from '../src/core/room-auto.mjs';
import {allowedHistoryRoute} from './match-history-routes.mjs';
import {normalizeClientDictionary} from '../src/core/client-dictionary.mjs';
import {defaultLeagueRoots} from './game-launcher.mjs';
const GET_PATHS=new Set(['/lol-end-of-game/v1/eog-stats-block','/lol-summoner/v1/current-summoner','/lol-gameflow/v1/gameflow-phase','/lol-gameflow/v1/session','/lol-lobby/v2/lobby','/lol-champ-select/v1/session','/lol-champ-select/v1/session/my-selection','/lol-champ-select/v1/pickable-champion-ids','/lol-champ-select/v1/disabled-champion-ids','/lol-perks/v1/pages','/lol-chat/v1/conversations','/data-store/v1/install-dir','/lol-game-data/assets/v1/champion-summary.json','/lol-game-data/assets/v1/items.json']);
const lcuAgent=new https.Agent({keepAlive:true,maxSockets:16,maxFreeSockets:8,timeout:10000,rejectUnauthorized:false});
const lobbyCaches=new WeakMap();
let snapshotAuth=null,snapshotPath='',snapshotAuthAt=0;
const failedConnections=new WeakSet();
const accessDenied=error=>error?.status===401||error?.status===403;
const freshLobby=(lobby,at)=>Number.isFinite(lobby?.receivedAt)&&at>=lobby.receivedAt&&at-lobby.receivedAt<=LOBBY_AUTO_FRESH_MS;
function verifiedDraftParty(session,lobby){
 if(!lobby?.key)return false;
 const own=session.myTeam.find(player=>player.cellId===session.localPlayerCellId);
 if(!sameIdentity(own?.identity,lobby.local))return false;
 const cells=new Set(),matched=new Set();
 for(const player of session.myTeam){
  if(!Number.isInteger(player.cellId)||player.cellId<0||player.cellId>=30||cells.has(player.cellId))return false;
  cells.add(player.cellId);
  const matches=lobby.members.filter(member=>sameIdentity(member.identity,player.identity));
  if(matches.length>1)return false;
  const [member]=matches;
  if(player===own&&!sameIdentity(member?.identity,lobby.local))return false;
  if(!member)continue;
  if(matched.has(member))return false;
  matched.add(member);
 }
 return matched.size===lobby.members.length;
}
// A display name read back from the client: trimmed, bounded, no control
// characters. Anything else is treated as no name, never guessed.
const cleanDisplayName=value=>{const text=typeof value==='string'?value.trim().normalize('NFKC'):'';return /^[^\r\n\0]{1,64}$/.test(text)?text:'';};
// Read-only summoner lookups by stable account id. Both stay on loopback and
// carry no credentials; the puuid shape mirrors the identity validator.
const SUMMONER_BY_ID=/^\/lol-summoner\/v1\/summoners\/[1-9]\d{0,19}$/;
const SUMMONER_BY_PUUID=/^\/lol-summoner\/v2\/summoners\/puuid\/[A-Za-z0-9_-]{16,160}$/;
export function parseLockfile(content) {
 const parts=String(content).trim().split(':');
 if(parts.length!==5||parts[0]!=='LeagueClient'||!/^\d+$/.test(parts[2])||!parts[3]||parts[4]!=='https')return null;
 const port=Number(parts[2]);if(port<1||port>65535)return null;
 return {port,password:parts[3]};
}
export function parseCommandLine(cmd) {
 const text=String(cmd);
 const portStr=text.match(/--app-port=(\d+)/)?.[1];
 const password=text.match(/--remoting-auth-token=([^\s"]+)/)?.[1];
 const port=Number(portStr);
 if(!portStr||!password||port>65535||port<1)return null;
 const region=text.match(/--region=([\w-]+)/i)?.[1],rsoPlatformId=text.match(/--rso[_-]platform[_-]id=([\w-]+)/i)?.[1],riotClientPort=Number(text.match(/--riotclient-app-port=(\d+)/)?.[1]),riotClientAuthToken=text.match(/--riotclient-auth-token=([^\s"]+)/)?.[1];
 return {port,password,...(region?{region}:{}),...(rsoPlatformId?{rsoPlatformId}:{}),...(riotClientPort>0&&riotClientPort<=65535&&riotClientAuthToken?{riotClientPort,riotClientAuthToken}:{})};
}
export async function discoverClient(installPath='',{includeRegion=false,reuseSnapshot=false}={}) {
 // A recent successful status read already verified this loopback connection.
 // Explicit selection still re-reads its game/action before writing, and never
 // retries a write on another connection if this one has expired.
 if(reuseSnapshot&&!includeRegion&&snapshotAuth&&snapshotPath===installPath&&Date.now()>=snapshotAuthAt&&Date.now()-snapshotAuthAt<30000)return snapshotAuth;
 let lockAuth=null;
 const roots=[...new Set([installPath,...defaultLeagueRoots].filter(Boolean).map(root=>path.normalize(root)))];
 rootsLoop:for(const root of roots)for(const suffix of ['lockfile','LeagueClient/lockfile']) {
    try {const auth=parseLockfile(await fs.readFile(path.join(root,suffix),'utf8'));if(auth){if(!includeRegion)return auth;lockAuth=auth;break rootsLoop;}}catch{}
 }
 if(process.platform==='win32') {
  try {
   const {stdout}=await execFileAsync('powershell.exe',['-NoProfile','-NonInteractive','-Command',"$p = Get-CimInstance Win32_Process -Filter \"Name = 'LeagueClientUx.exe'\"; if ($p) { if ($p.CommandLine) { $p.CommandLine } else { 'CLIENT_ACCESS_REQUIRED' } }"],{windowsHide:true,timeout:6000,maxBuffer:131072});
     if(stdout.includes('CLIENT_ACCESS_REQUIRED'))return lockAuth||{unreadable:true};
     const found=parseCommandLine(stdout);return lockAuth&&found&&(lockAuth.port!==found.port||lockAuth.password!==found.password)?lockAuth:found||lockAuth;
   }catch{return lockAuth;}
 }
  return lockAuth;
}
export function lcuRequest(auth,route,method='GET',body,{signal}={}) {
 const keys=body&&typeof body==='object'&&!Array.isArray(body)?Object.keys(body).sort().join(','):'';
 const benchTail=method==='POST'?Number(route.split('/').pop()):NaN;
 const benchSwap=Number.isSafeInteger(benchTail)&&benchTail>0&&route===`/lol-champ-select/v1/session/bench/swap/${benchTail}`&&!body;
 const preview=method==='PATCH'&&/^\/lol-champ-select\/v1\/session\/actions\/\d+$/.test(route)&&keys==='championId,completed'&&Number.isSafeInteger(body.championId)&&body.championId>0&&body.completed===false;
 const spells=method==='PATCH'&&route==='/lol-champ-select/v1/session/my-selection'&&keys==='spell1Id,spell2Id'&&[body.spell1Id,body.spell2Id].every(n=>Number.isSafeInteger(n)&&n>0)&&body.spell1Id!==body.spell2Id;
 const chatMessage=method==='POST'&&/^\/lol-chat\/v1\/conversations\/[a-zA-Z0-9_@.-]+\/messages$/.test(route)&&keys==='body,type'&&body.type==='chat'&&typeof body.body==='string'&&body.body.length>0&&body.body.length<=300&&!/[\r\n\0]/.test(body.body);
  if(!auth||!Number.isInteger(auth.port)||auth.port<1||auth.port>65535||!(method==='GET'&&GET_PATHS.has(route))&&!(method==='GET'&&SUMMONER_BY_ID.test(route))&&!(method==='GET'&&SUMMONER_BY_PUUID.test(route))&&!(method==='POST'&&route==='/lol-perks/v1/pages')&&!(method==='PUT'&&/^\/lol-perks\/v1\/pages\/\d+$/.test(route))&&!(method==='PUT'&&route==='/lol-perks/v1/currentpage'&&Number.isSafeInteger(body)&&body>0)&&!preview&&!benchSwap&&!spells&&!chatMessage&&!allowedHistoryRoute(route,method,body))throw new Error('不支持此客户端操作');
 if(signal&&method!=='GET')throw Error('客户端写入不能取消');
 const cancelled=()=>signal?.aborted;
 return new Promise((resolve,reject)=>{
  if(cancelled()){reject(signal.reason);return;}
  const payload=body?JSON.stringify(body):null;
  let responseStatus;
  const readError=(message,transport=false)=>{
   const error=new Error(message);
   if(method==='GET'&&(responseStatus===401||responseStatus===403))error.status=responseStatus;
   else if(transport&&route==='/lol-gameflow/v1/gameflow-phase'&&!(responseStatus>=400))error.transport=true;
   return error;
  };
  let settled=false;
  const finish=(err,val)=>{if(settled)return;settled=true;if(err)reject(err);else resolve(val);};
  const request=https.request({hostname:'127.0.0.1',port:auth.port,path:route,method,agent:lcuAgent,...(signal?{signal}:{}),
   // The League client exposes a self-signed loopback certificate. This exception is scoped to this socket only.
   rejectUnauthorized:false,auth:`riot:${auth.password}`,timeout:4500,
   headers:{Accept:'application/json',...(payload?{'Content-Type':'application/json','Content-Length':Buffer.byteLength(payload)}:{})}},res=>{
    const chunks=[];let size=0;responseStatus=res.statusCode;
    res.on('error',()=>finish(cancelled()?signal.reason:readError('客户端读取已中断',true)));
    res.on('aborted',()=>finish(cancelled()?signal.reason:readError('客户端读取已中断',true)));
    res.on('data',chunk=>{if(settled)return;if(cancelled()){finish(signal.reason);return;}size+=chunk.length;if(size>2_000_000){finish(readError('客户端响应过大'));res.destroy?.();request.destroy();return;}chunks.push(chunk);});
    res.on('end',()=>{if(settled)return;if(cancelled()){finish(signal.reason);return;}const raw=Buffer.concat(chunks).toString('utf8');let value;try{value=raw?JSON.parse(raw):null;}catch{return finish(readError('客户端返回格式异常'));}
     if(res.statusCode>=400){const error=new Error(res.statusCode===404?'当前没有可读取的选人信息':res.statusCode===401?'客户端连接已变化，请重新连接':`客户端暂未接受操作（${res.statusCode}）`);error.status=res.statusCode;return finish(error);}
     finish(null,value);
    });
    res.on('close',()=>finish(cancelled()?signal.reason:readError('客户端读取已中断',true)));
   });
  request.on('timeout',()=>request.destroy(new Error('客户端连接超时')));
  request.on('error',()=>finish(cancelled()?signal.reason:readError('未能连接客户端，请确认游戏已登录到大厅',true)));
  if(payload)request.write(payload);request.end();
 }).catch(error=>{
  if(cancelled()&&error===signal.reason)throw error;
  if(error.status===401||!error.status){
   failedConnections.add(auth);
   if(snapshotAuth?.port===auth.port&&snapshotAuth?.password===auth.password){failedConnections.add(snapshotAuth);snapshotAuth=null;snapshotAuthAt=0;}
  }
  throw error;
 });
}
export function sanitizeSession(session) {
 const actions=[],pickCells=new Set();
 if(Array.isArray(session.actions)){
  for(let i=0;i<session.actions.length;i++){
   const group=session.actions[i];
   if(Array.isArray(group)){
    for(let j=0;j<group.length;j++){
     const a=group[j];
     if(a&&Number.isInteger(a.actorCellId)&&(a.type==='pick'||a.type==='ban')){
      if(a.type==='pick')pickCells.add(a.actorCellId);
      actions.push({actorCellId:a.actorCellId,championId:Number(a.championId)||0,type:a.type,completed:a.completed===true,isInProgress:a.isInProgress===true});
     }
    }
   }else if(group&&Number.isInteger(group.actorCellId)&&(group.type==='pick'||group.type==='ban')){
    if(group.type==='pick')pickCells.add(group.actorCellId);
    actions.push({actorCellId:group.actorCellId,championId:Number(group.championId)||0,type:group.type,completed:group.completed===true,isInProgress:group.isInProgress===true});
   }
  }
 }
 const team=arr=>publicDraftTeam({myTeam:arr,actions},'myTeam').map(p=>{
  const cellId=Number(p.cellId),pick=pickCells.has(cellId);
  return {championId:Number(p.championId)||0,cellId,assignedPosition:String(p.assignedPosition||''),
   ...(cellId===session.localPlayerCellId&&Number.isSafeInteger(p.spell1Id)&&Number.isSafeInteger(p.spell2Id)?{spell1Id:p.spell1Id,spell2Id:p.spell2Id}:{}),
   ...(Number(p.championPickIntent)>0?{championPickIntent:Number(p.championPickIntent)}:{}),
   ...(pick||p.pickState==='locked'?{pickState:p.pickState}:{})};
 });
 return {myTeam:team(session.myTeam),theirTeam:team(session.theirTeam),localPlayerCellId:session.localPlayerCellId,allowDuplicatePicks:session.allowDuplicatePicks===false?false:true,
  ...(session.benchEnabled===true&&Array.isArray(session.benchChampions)?{bench:{championIds:[...new Set(session.benchChampions.slice(0,50).map(row=>row?.championId).filter(id=>Number.isSafeInteger(id)&&id>0&&id<=100000))]}}:{}),
  ...(/^[1-9]\d{0,19}$/.test(String(session.gameId||''))?{gameId:String(session.gameId)}:{}),
  bans:[...(session.bans?.myTeamBans||[]),...(session.bans?.theirTeamBans||[])].filter(Number.isInteger),
  actions,timer:{phase:session.timer?.phase||'',...(Number.isFinite(session.timer?.adjustedTimeLeftInPhase)?{remainingMs:Math.max(0,session.timer.adjustedTimeLeftInPhase)}:{})}};
}
export async function clientSnapshot(installPath='',{discover=discoverClient,request=lcuRequest,now=Date.now,partyIds=[]}={}) {
 const native=discover===discoverClient&&request===lcuRequest;
 const cached=native&&!!snapshotAuth&&snapshotPath===installPath&&now()>=snapshotAuthAt&&now()-snapshotAuthAt<30000;
 const auth=cached?snapshotAuth:await discover(installPath);
 if(!auth||auth.unreadable){
  lobbyCaches.delete(request);
  if(native){snapshotAuth=null;snapshotAuthAt=0;}
  return auth?{connected:false,phase:'Offline',needsElevation:true,message:'已发现客户端；需要 Windows 权限确认才能读取公开选人信息'}:{connected:false,phase:'Offline',message:'未发现客户端，可先手动选人'};
 }
 let cache,phaseRead=false;
 try{
  cache=lobbyCaches.get(request);
  if(!cache||cache.port!==auth.port||cache.password!==auth.password||cache.installPath!==installPath){cache={port:auth.port,password:auth.password,installPath,lobby:null,gameId:null};lobbyCaches.set(request,cache);}
  const recovery=cache.recovery;
  let phase=await request(auth,'/lol-gameflow/v1/gameflow-phase'),session=null,rawSession=null,eligibility=null;
  phaseRead=true;delete cache.recovery;
  let denied=false,transitionLobby=null;
  if(LOBBY_PHASES.includes(phase)){
   // Ready check can turn into selection during the lobby read. Complete
   // that selection snapshot now instead of publishing a phase without it.
   let lobby,readLobby=false,after=phase;
   try{lobby=await request(auth,'/lol-lobby/v2/lobby');readLobby=true;}
   catch(error){if(error.status===401)throw error;if(['None','Lobby'].includes(phase))cache.lobby=null;}
   if(readLobby||phase==='ReadyCheck')try{after=await request(auth,'/lol-gameflow/v1/gameflow-phase');}
   catch(error){if(error.status===401)throw error;readLobby=false;if(['None','Lobby'].includes(phase))cache.lobby=null;}
   if(readLobby&&after===phase){cache.lobby=sanitizeLobbyParty(lobby,now());cache.gameId=null;}
   else if(readLobby&&after==='ChampSelect'&&phase!=='None')transitionLobby=sanitizeLobbyParty(lobby,now());
   phase=after;
  }
  if(phase==='ChampSelect'){
   rawSession=await request(auth,'/lol-champ-select/v1/session');session=sanitizeSession(rawSession);
   const context=pickEligibilityContext(session);
   const reads=await Promise.allSettled(['pickable-champion-ids','disabled-champion-ids'].map(name=>request(auth,'/lol-champ-select/v1/'+name)));
   if(reads.some(r=>r.status==='rejected'&&r.reason?.status===401))throw Error('客户端连接已变化，请重新连接');
   denied=reads.some(r=>r.status==='rejected'&&accessDenied(r.reason));
   const [pickable,disabled]=reads.map(r=>r.status==='fulfilled'?normalizeChampionIds(r.value):null);
   eligibility={pickable,disabled,context,localPlayerCellId:session.localPlayerCellId,receivedAt:new Date(now()).toISOString()};
   if(pickable!==null||disabled!==null){
    // A non-atomic LCU read can cross a new selection or phase. Do not reuse
    // either list if the public draft changed while these reads were pending.
    phase=await request(auth,'/lol-gameflow/v1/gameflow-phase');
    rawSession=phase==='ChampSelect'?await request(auth,'/lol-champ-select/v1/session'):null;session=rawSession?sanitizeSession(rawSession):null;
    if(context!==pickEligibilityContext(session))eligibility=null;
   }
  }
  let game={};try{game=sanitizeGame(await request(auth,'/lol-gameflow/v1/session'));}catch(error){denied||=accessDenied(error);}
  const flowId=/^[1-9]\d{0,19}$/.test(game.gameId)?game.gameId:null;
  const draftId=phase==='ChampSelect'&&session&&!(session.gameId&&flowId&&session.gameId!==flowId)?session.gameId||flowId:null;
  const identities=session?{...session,myTeam:session.myTeam.map(p=>{const raw=rawSession.myTeam?.find(m=>Number(m.cellId)===p.cellId);return {...p,identity:publicPlayerIdentity(raw),displayName:publicPlayerName(raw)};})}:null;
  const canRecover=!!recovery&&!denied&&draftId===recovery.gameId&&freshDraftLobby(recovery.lobby,now())&&verifiedDraftParty(identities,recovery.lobby);
  const gameId=String(session?.gameId||game.gameId||'');
  if(session&&cache.gameId&&gameId&&cache.gameId!==gameId)cache.lobby=null;
  if(!denied&&draftId&&transitionLobby&&verifiedDraftParty(identities,transitionLobby))cache.lobby=transitionLobby;
  if(session&&gameId)cache.gameId=gameId;
  const partyAt=now(),lobbyFresh=freshLobby(cache.lobby,partyAt)&&LOBBY_PHASES.includes(phase);
  const ownIdentity=lobbyFresh?cache.lobby.local:publicPlayerIdentity(rawSession?.myTeam?.find(p=>p.cellId===session?.localPlayerCellId));
  const baseName=ownIdentity?.riotId||(lobbyFresh?cache.lobby.localName:publicPlayerName(rawSession?.myTeam?.find(p=>p.cellId===session?.localPlayerCellId)))||'';
  let nameIdentity={...ownIdentity},detectedName=baseName;
  const identityKey=value=>value?.puuid||value?.summonerId||'';
  const seed=identityKey(nameIdentity);
  if(seed&&cache.own?.seed&&seed!==cache.own.seed){cache.own=null;cache.ownReadAt=0;}
  const readDisplay=async route=>{try{const player=await request(auth,route),identity=publicPlayerIdentity(player);nameIdentity={...nameIdentity,...identity};return identity.riotId||publicPlayerName(player)||cleanDisplayName(player?.displayName);}catch(error){denied||=accessDenied(error);return '';}};
  // Optional name lookups are throttled and cached per account. A temporary
  // legacy display name must not downgrade a previously verified Riot ID.
  if(!baseName&&(!cache.ownReadAt||now()<cache.ownReadAt||now()-cache.ownReadAt>=60000)){
   cache.ownReadAt=now();detectedName=await readDisplay('/lol-summoner/v1/current-summoner');
   if(!detectedName&&nameIdentity.summonerId)detectedName=await readDisplay(`/lol-summoner/v1/summoners/${nameIdentity.summonerId}`);
   if(!detectedName&&nameIdentity.puuid)detectedName=await readDisplay(`/lol-summoner/v2/summoners/puuid/${nameIdentity.puuid}`);
  }
  const rank=detectedName?(detectedName.includes('#')?2:1):0,account=identityKey(nameIdentity)||cache.own?.seed||'';
  if(detectedName&&(!cache.own||account!==cache.own.seed||rank>=cache.own.rank))cache.own={name:detectedName,rank,seed:account};
  const ownName=cache.own?.name||detectedName;
  // Validated account IDs stay in main only, including PUUID-only clients.
  // They seed a stable fallback nickname; forRenderer strips raw identity.
  const own={...(ownName?{riotId:ownName}:{}),...(nameIdentity.summonerId?{summonerId:nameIdentity.summonerId}:{}),...(nameIdentity.puuid&&!nameIdentity.summonerId?{puuid:nameIdentity.puuid}:{})};
  // The party read can straddle a phase transition. Check again before
  // exposing the original room key, only on the verified recovery path.
  if(canRecover&&!denied){
   phase=await request(auth,'/lol-gameflow/v1/gameflow-phase');
   if(phase!=='ChampSelect'){session=null;eligibility=null;cache.gameId=null;}
   else if(freshDraftLobby(recovery.lobby,now()))cache.lobby=recovery.lobby;
  }
  cache.verifiedDraftId=!denied&&draftId&&session&&freshDraftLobby(cache.lobby,now())&&verifiedDraftParty(identities,cache.lobby)?draftId:null;
  const baseParty=session?resolveClientParty(identities,cache.lobby,normalizePartyIds(partyIds),partyAt):{status:lobbyFresh?'lobby':'unknown',members:lobbyFresh?lobbyPartyMembers(cache.lobby):[],lobbyCount:lobbyFresh?cache.lobby?.members.length:null,unmatched:0};
  const roomEvidence=lobbyFresh||session&&baseParty.status==='known'||['GameStart','InProgress','Reconnect'].includes(phase)&&cache.gameId===gameId;
  const party=roomEvidence&&cache.lobby?.key?{...baseParty,key:cache.lobby.key,lobbyCount:baseParty.lobbyCount??cache.lobby.members.length}:baseParty;
  if(native&&!failedConnections.has(auth)){snapshotAuth=auth;snapshotPath=installPath;snapshotAuthAt=now();}
  return {connected:true,phase,session,eligibility,game,party,...(Object.keys(own).length?{own}:{}),mode:identifyMode(game),receivedAt:new Date(now()).toISOString(),message:phase==='ChampSelect'?'已连接选人阶段':'已连接客户端'};
 }catch(e){
  if(lobbyCaches.get(request)===cache){
   const recovery=cache?.recovery||(cache?.verifiedDraftId?{lobby:cache.lobby,gameId:cache.verifiedDraftId}:null);
   if(!phaseRead&&e.transport===true&&!e.status&&freshDraftLobby(recovery?.lobby,now())){
    const {port,password,installPath}=cache;
    lobbyCaches.set(request,{port,password,installPath,lobby:null,gameId:null,recovery});
   }else lobbyCaches.delete(request);
  }
  if(native){snapshotAuth=null;snapshotAuthAt=0;}
  return {connected:false,phase:'Offline',message:e.message,...(!phaseRead&&e.transport===true&&!e.status?{transportInterrupted:true}:{})};
 }
}
const dictionaryCaches=new WeakMap();
export async function liveClientDictionary(auth,{request=lcuRequest,force=false,now=Date.now}={}){
 if(!auth||!Number.isInteger(auth.port)||auth.port<1||auth.port>65535||typeof auth.password!=='string'||!auth.password)return null;
 const previous=dictionaryCaches.get(request),same=previous?.port===auth.port&&previous?.password===auth.password;
 if(same&&previous.pending)return previous.pending;
 if(same&&!force&&now()>=previous.at&&now()-previous.at<previous.ttl)return previous.value;
 const entry={port:auth.port,password:auth.password,at:now(),value:null,ttl:2000};dictionaryCaches.set(request,entry);
 entry.pending=Promise.allSettled([
  Promise.resolve().then(()=>request(auth,'/lol-game-data/assets/v1/champion-summary.json')),
  Promise.resolve().then(()=>request(auth,'/lol-game-data/assets/v1/items.json'))
 ]).then(results=>{
  if(dictionaryCaches.get(request)!==entry)return null;
  const values=results.map(result=>result.status==='fulfilled'?result.value:null),value=normalizeClientDictionary(...values);
  entry.value=value;entry.at=now();entry.ttl=value?.champions.length&&value?.items.length?300000:value?5000:2000;return value;
 }).finally(()=>{entry.pending=null;});return entry.pending;
}
export async function writeRunePage({page,context,ownedPageId,installPath='',trees},{discover=discoverClient,request=lcuRequest,contextMatches=sameRuneWriteContext}={}) {
 const {validateRunePage}=await import('../src/core/builds.mjs');
 if(!validateRunePage(page,trees))throw new Error('符文组合与当前资料不匹配，已取消写入');
 const auth=await discover(installPath);if(!auth?.port)throw new Error('请先连接英雄联盟客户端，并确认 Windows 权限');
 const phase=await request(auth,'/lol-gameflow/v1/gameflow-phase');
 const allowedPhases=RUNE_PHASES;
 if(!allowedPhases.includes(phase))throw new Error('请在大厅或选人阶段应用符文');
 const supplied=context===undefined?null:validateRuneWriteContext(context);
 const readContext=async currentPhase=>runeWriteContext({connected:true,phase:currentPhase,
  session:currentPhase==='ChampSelect'?await request(auth,'/lol-champ-select/v1/session'):null,
  game:supplied?.gameId?sanitizeGame(await request(auth,'/lol-gameflow/v1/session')):null});
 const initial=await readContext(phase),expected=supplied||initial;
 if(!contextMatches(initial,expected))throw Error('选人对象或对局已变化，尚未写入符文；请核对后重新点击应用');
 const pages=await request(auth,'/lol-perks/v1/pages');
 if(!Array.isArray(pages))throw new Error('无法读取符文页，已取消写入');
 const allEditable=pages.filter(p=>Number.isInteger(p?.id)&&p.id>0&&p.isEditable===true&&p.isTemporary!==true);
 const persistentEditable=allEditable.filter(p=>p.isDeletable!==false);
 const editable=persistentEditable.length?persistentEditable:allEditable;
 // The user's click authorizes replacement. Reuse the last written page,
 // otherwise the currently selected editable page, then another editable page.
 const target=editable.find(p=>p.id===ownedPageId)||editable.find(p=>p.current===true)||editable[0];
 const name=String(page.name||'推荐').replace(/^开黑搭子 · /,'').slice(0,30);
 const payload={name:`开黑搭子 · ${name}`,primaryStyleId:page.primaryStyleId,subStyleId:page.subStyleId,selectedPerkIds:page.selectedPerkIds,current:true};
 // Recheck the public target after the awaited page enumeration, then the
 // phase immediately before dispatch. LCU does not offer an atomic transaction.
 let dispatchContext,dispatchPhase;
 try{dispatchContext=await readContext(phase);dispatchPhase=await request(auth,'/lol-gameflow/v1/gameflow-phase');}
 catch{throw Error('未能再次确认符文应用对象，尚未写入符文；请同步后重新点击');}
 if(dispatchPhase!==phase||!contextMatches(dispatchContext,expected))throw Error('选人对象、对局或阶段已变化，尚未写入符文；请核对后重新点击应用');
 try{
  const result=target?await request(auth,`/lol-perks/v1/pages/${target.id}`,'PUT',payload):await request(auth,'/lol-perks/v1/pages','POST',payload);
  const newId=target?.id||result?.id;
  if(!Number.isSafeInteger(newId)||newId<=0)throw new Error('写入结果不明确，请在客户端检查符文页');
  const samePerks=(actual,wanted)=>Array.isArray(actual)&&actual.length===wanted.length&&
   actual.slice(0,4).every((id,i)=>id===wanted[i])&&
   ((actual[4]===wanted[4]&&actual[5]===wanted[5])||(actual[4]===wanted[5]&&actual[5]===wanted[4]))&&
   actual.slice(6).every((id,i)=>id===wanted[i+6]);
  const matches=p=>p&&samePerks(p.selectedPerkIds,payload.selectedPerkIds)&&p.primaryStyleId===payload.primaryStyleId&&p.subStyleId===payload.subStyleId;
  const after=await request(auth,'/lol-perks/v1/pages');let confirmed=Array.isArray(after)?after.find(p=>p.id===newId):null;
  if(!matches(confirmed))throw new Error('客户端未确认完整符文页，请手动检查');
  // Saving a page and selecting it are separate client operations. Keep the
  // existing click and replacement target; only select that verified page.
  // Interface reference: LeagueAkari commit 5109b2f7, league-client/perks.ts.
  if(confirmed.current!==true){
   let currentPhase;try{currentPhase=await request(auth,'/lol-gameflow/v1/gameflow-phase');}catch{throw new Error('符文已保存，但未能确认当前阶段，尚未选用该页；请在客户端核对。');}
   if(!allowedPhases.includes(currentPhase))throw new Error('符文已保存，但已离开可应用阶段，尚未选用该页；请在客户端核对。');
   let selectionContext;try{selectionContext=await readContext(currentPhase);currentPhase=await request(auth,'/lol-gameflow/v1/gameflow-phase');}catch{throw Error('符文已保存，但未能确认选人对象，尚未选用该页；请在客户端核对。');}
   if(currentPhase!==expected.phase||!contextMatches(selectionContext,expected))throw Error('符文已保存，但选人对象或对局已变化，尚未选用该页；请在客户端核对。');
   try{await request(auth,'/lol-perks/v1/currentpage','PUT',newId);}catch{throw new Error('符文已保存，但客户端未能选用该页；请在客户端手动选用后核对。');}
   let selected;try{selected=await request(auth,'/lol-perks/v1/pages');}catch{throw new Error('符文已保存，但无法确认选用结果；请在客户端核对当前符文页。');}
   confirmed=Array.isArray(selected)?selected.find(p=>p.id===newId):null;
   if(!matches(confirmed))throw new Error('客户端未确认完整符文页，请手动检查');
   if(confirmed.current!==true)throw new Error('符文已保存，但客户端未确认选用该页；请在客户端手动选用后核对。');
  }
  return {pageId:newId,name:payload.name};
 }catch(e){if(e.status===400||e.status===409)throw new Error(target?'客户端暂不允许替换符文，请确认仍在大厅或选人阶段后重试。':'没有可替换的符文页，且客户端未能新建。请检查符文页编辑权限和剩余名额。');throw e;}
}
