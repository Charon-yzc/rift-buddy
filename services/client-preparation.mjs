import {discoverClient,lcuRequest,writeRunePage,sanitizeSession} from './lcu.mjs';
import {importItemSet} from './item-sets.mjs';
import {validateRunePage} from '../src/core/builds.mjs';
import {validateItemSet} from '../src/core/item-sets.mjs';
import {validateSummonerIds,summonerOptions} from '../src/core/summoner-selection.mjs';
import {runeWriteContext,validateRuneWriteContext,sameRuneWriteContext,champSelectGameId} from '../src/core/rune-context.mjs';
import {normalizeChampionIds} from '../src/core/pick-eligibility.mjs';
import {sanitizeGame,identifyMode} from '../src/core/game-mode.mjs';
import {selectionRead} from './hex-selection-queue.mjs';
import {championIndex} from '../src/core/client-dictionary.mjs';

// One explicit click, only this player's public selection. Never lock or ban.
// Interface reference: LeagueAkari 5109b2f7, league-client/champ-select.ts.
export function validateClientPreparation(value,data){
 const champion=championIndex(data.champions).byId.get(value?.champion),context=validateRuneWriteContext(value?.context);
 const hexHover=value?.mode==='hex'&&value?.preselectOnly===true&&context.phase==='ChampSelect';
 if(!champion)throw Error('请在选人阶段核对英雄');
 if(!hexHover&&(!['top','jungle','mid','bottom','support'].includes(value.role)||value.mode!=='rift'||context.phase!=='ChampSelect'))throw Error('请在峡谷选人阶段核对英雄、位置和方案');
 const sessionGameId=String(value.sessionGameId||'');
 if(!/^[1-9]\d{0,19}$/.test(sessionGameId)||context.gameId&&context.gameId!==sessionGameId)throw Error('尚未确认本局编号，请同步客户端后重试');
 if(hexHover)return {champion:champion.id,championId:champion.key,role:null,mode:'hex',context,sessionGameId,preselectOnly:true};
 const preserveExistingPick=value.preserveExistingPick===true?{preserveExistingPick:true}:{};
 if(value.preselectOnly===true)return {champion:champion.id,championId:champion.key,role:value.role,mode:'rift',context,sessionGameId,preselectOnly:true,claimPosition:value.claimPosition===true,...preserveExistingPick};
 if(!validateRunePage(value.page,data.runes))throw Error('当前符文页不可用，请重新选择方案');
 const summoners=validateSummonerIds(value.summoners,'rift');
 const allowedSummoners=summoners?summonerOptions(data,'rift'):null;
 if(!summoners||!summoners.every(id=>allowedSummoners.includes(id)))throw Error('当前召唤师技能不可用');
 const itemSet=validateItemSet(value.itemSet,data);
 if(itemSet.associatedChampions[0]!==champion.key||itemSet.associatedMaps[0]!==11||itemSet.uid!==`rift-buddy-${champion.key}-${value.role}-rift`)throw Error('装备集与当前英雄、位置不一致');
 return {champion:champion.id,championId:champion.key,role:value.role,mode:'rift',context,sessionGameId,
  page:{name:champion.name,primaryStyleId:value.page.primaryStyleId,subStyleId:value.page.subStyleId,selectedPerkIds:[...value.page.selectedPerkIds]},
  summoners:[...summoners],preserveFlashSlot:value.preserveFlashSlot!==false,preselectOnly:value.preselectOnly===true,claimPosition:value.claimPosition===true,itemSet,...preserveExistingPick,
  ...(value.notice?{notice:value.notice}:{})};
}
export async function prepareClientSelection({value,data,installPath='',ownedPageId},{discover=path=>discoverClient(path,{reuseSnapshot:true}),request=lcuRequest,writeRunes=writeRunePage,writeItems=importItemSet,isCurrent=()=>true,isCurrentSession=()=>true,signal,beforeWrite=()=>{}}={}){
 const selected=validateClientPreparation(value,data);let writing=false;
 const readOnly=read=>selectionRead(read,writing?undefined:signal),auth=await readOnly(()=>discover(installPath));
 if(!auth?.port)throw Error('请先连接客户端并确认 Windows 权限');
 const readRequest=(auth,route)=>readOnly(()=>request(auth,route,'GET',undefined,writing?undefined:{signal}));
 const contextAbort=message=>Object.assign(Error(message),{preparationAbort:true});
 const currentRequest=async(...args)=>{if(!isCurrent())throw contextAbort('组合或配置已变化，请重新选择');if(selected.preselectOnly){signal?.throwIfAborted();beforeWrite();writing=true;}return request(...args);};
 const read=async()=>{
  // The phase and both sessions are independent reads. Overlap them so a read costs one client round trip, and fail in the order the sequential reads did.
  const [phase,gameRead,sessionRead]=await Promise.allSettled([readRequest(auth,'/lol-gameflow/v1/gameflow-phase'),readRequest(auth,'/lol-gameflow/v1/session'),readRequest(auth,'/lol-champ-select/v1/session')]);
  if(phase.status==='rejected')throw phase.reason;
  if(phase.value!=='ChampSelect')throw Error('已离开选人阶段，请在客户端核对');
  if(gameRead.status==='rejected')throw gameRead.reason;
  if(sessionRead.status==='rejected')throw sessionRead.reason;
  const gameValue=gameRead.value,raw=sessionRead.value;
  const game=sanitizeGame(gameValue),mode=identifyMode(game).id;
  if(mode!==selected.mode||mode!=='rift'&&!(mode==='hex'&&selected.preselectOnly))throw Error('当前模式尚不支持客户端预选并配置');
  const session=sanitizeSession(raw),gameId=champSelectGameId(session,game);
  if(gameId!==selected.sessionGameId)throw Error('选人会话已变化，请同步客户端后重试');
  const context=runeWriteContext({connected:true,phase:'ChampSelect',session,game}),own=raw.myTeam?.find(p=>p.cellId===session.localPlayerCellId);
  const actions=(Array.isArray(raw.actions)?raw.actions:[]).flat().filter(a=>a?.type==='pick'&&a.actorCellId===session.localPlayerCellId);
  if(!own||selected.mode!=='hex'&&(actions.length!==1||!Number.isSafeInteger(actions[0].id)||actions[0].id<0))throw Error('未能确认本人的选人操作，请同步后重试');
  const picked=Number(own.championId)||Number(own.championPickIntent)||Number(actions[0]?.championId)||0;
  if(selected.preserveExistingPick&&picked&&picked!==selected.championId)throw Error('客户端已有选择，保留当前英雄');
  return {context,session,own,action:selected.mode==='hex'?null:actions[0],timer:raw.timer?.phase};
 };
 const initial=await read();
 const samePickOwner=(actual,expected)=>actual.phase===expected.phase&&actual.gameId===expected.gameId&&actual.cellId===expected.cellId&&actual.assignedPosition===expected.assignedPosition;
 const targetMatches=now=>selected.mode==='hex'?now.own.championId===selected.championId:(now.action.completed===true||now.action.championId===selected.championId||now.action.championId===0&&now.action.isInProgress!==true)&&typeof now.action.completed==='boolean'&&
  (now.own.championId===selected.championId||now.own.championId===0&&now.action.completed===false&&now.own.championPickIntent===selected.championId);
 const targetSelected=context=>context.championId===selected.championId||context.championId===0&&context.championPickIntent===selected.championId;
 const sameTargetContext=(actual,expected)=>samePickOwner(actual,expected)&&targetSelected(expected)&&targetSelected(actual);
 // A hero-only click can replace an earlier hover. A full configuration can
 // follow the same hero across hover, active pick turn, and lock transitions.
 const sameContext=(now,expected)=>selected.preselectOnly?samePickOwner(now.context,expected):sameRuneWriteContext(now.context,expected)||sameTargetContext(now.context,expected);
 if(!sameContext(initial,selected.context))throw Error('选人对象已变化，尚未操作；请核对后重新点击');
 const locked=selected.mode==='hex'||initial.action.completed===true;
 if(selected.mode!=='hex'&&locked&&initial.own.championId!==selected.championId)throw Error('客户端已锁定其他英雄不能预选这位英雄');
 const hexHover=selected.mode==='hex'&&selected.preselectOnly===true;
 const mustPick=hexHover||!locked&&!targetMatches(initial);
 if(!locked&&mustPick&&initial.timer!=='PLANNING'&&initial.action.isInProgress!==true)throw Error('请在预选阶段或轮到本人选人时点击，不会自动等待或锁定');
 const readEligibility=async()=>{
  const [pickableValue,disabledValue]=await Promise.all([readRequest(auth,'/lol-champ-select/v1/pickable-champion-ids'),readRequest(auth,'/lol-champ-select/v1/disabled-champion-ids')]);
  const pickable=normalizeChampionIds(pickableValue),disabled=normalizeChampionIds(disabledValue);
  if(pickable===null||disabled===null)throw Error('未能确认本局可选范围，尚未预选');
  return {pickable,disabled};
 };
 const takenByTeammate=session=>session.myTeam.some(p=>p.cellId!==session.localPlayerCellId&&p.championId===selected.championId);
 const blockedRiftPick=session=>session.bans.includes(selected.championId)||takenByTeammate(session)||
  session.allowDuplicatePicks===false&&session.theirTeam.some(p=>p.championId===selected.championId);
 const assertSelectable=(session,{pickable,disabled})=>{
  if(selected.mode==='hex'){
   const benchIds=session.bench?.championIds||[];
   if(!benchIds.includes(selected.championId))throw Error('目标英雄不在备选池，请选择备选池中的英雄');
   if(!pickable.includes(selected.championId)||disabled.includes(selected.championId)||session.bans.includes(selected.championId)||takenByTeammate(session))throw Error('这个英雄本局不可选，请更换推荐');
   return;
  }
  if(!pickable.includes(selected.championId)||disabled.includes(selected.championId)||blockedRiftPick(session))throw Error('这个英雄本局不可选，请更换推荐');
 };
 if(!locked&&mustPick)assertSelectable(initial.session,await readEligibility());
 const result={champion:selected.champion,gameId:selected.sessionGameId,steps:Object.fromEntries(['hover','runes','spells','items'].map(k=>[k,{status:'pending'}]))};
 let expected=initial.context,confirmedTarget=false;
 const ensure=async()=>{
  let now;
  try{now=await read();}
  catch(error){if(error&&typeof error==='object')error.preparationAbort=true;throw error;}
  if(!isCurrent()||!isCurrentSession(now.session))throw contextAbort('组合或选人已变化，请重新选择');
  if(!sameContext(now,expected)||selected.mode!=='hex'&&now.action.id!==initial.action.id||confirmedTarget&&!targetMatches(now))throw contextAbort('选人对象或阶段已变化，已停止后续配置；请在客户端核对');
  if(selected.mode==='rift'&&!now.action.completed&&(!mustPick||confirmedTarget)&&blockedRiftPick(now.session))throw contextAbort('这个英雄本局不可选，请更换推荐');
  if(confirmedTarget)expected=now.context;
  return now;
 };
 const runeRequest=async(auth,route,...args)=>{
  const result=await currentRequest(auth,route,...args);
  if(route==='/lol-gameflow/v1/session'&&identifyMode(sanitizeGame(result)).id!=='rift')throw contextAbort('当前模式已变化，已停止符文配置；请在客户端核对');
  if(route==='/lol-champ-select/v1/session'){
   const session=sanitizeSession(result),own=result?.myTeam?.find(p=>p.cellId===initial.context.cellId),actions=(Array.isArray(result?.actions)?result.actions:[]).flat().filter(a=>a?.type==='pick'&&a.actorCellId===initial.context.cellId);
   if(!isCurrentSession(session)||result.localPlayerCellId!==initial.context.cellId||!own||actions.length!==1||actions[0].id!==initial.action.id||!targetMatches({own,action:actions[0]})||!actions[0].completed&&blockedRiftPick(session))throw contextAbort('组合、目标英雄或选人操作已变化，已停止符文配置；请在客户端核对');
  }
  return result;
 };
 let step='hover';
 try{
  // Refresh target availability while rechecking this player's game and action; the reads are independent, so they share one round trip.
  // Unrelated teammates can select or ban without invalidating this click.
  // Hex bench reselects even after a lock, so the hover write always runs.
  const [eligibilityRead,beforeRead]=await Promise.allSettled([mustPick?readEligibility():null,ensure()]);
  if(eligibilityRead.status==='rejected')throw eligibilityRead.reason;
  if(beforeRead.status==='rejected')throw beforeRead.reason;
  const eligibility=eligibilityRead.value,before=beforeRead.value;
  const needsWrite=mustPick&&(hexHover||!targetMatches(before));
  if(needsWrite){
   assertSelectable(before.session,eligibility);
   if(!hexHover&&(before.action.completed===true||before.timer!=='PLANNING'&&before.action.isInProgress!==true))throw Error('选人轮次已变化，尚未预选');
   if(hexHover)await currentRequest(auth,`/lol-champ-select/v1/session/bench/swap/${selected.championId}`,'POST');
   else await currentRequest(auth,`/lol-champ-select/v1/session/actions/${before.action.id}`,'PATCH',{championId:selected.championId,completed:false});
  }
  const after=needsWrite?await read():before;
  if(after.context.cellId!==initial.context.cellId||after.context.assignedPosition!==initial.context.assignedPosition||(selected.mode!=='hex'&&after.action.id!==initial.action.id)||!targetMatches(after))throw Error('客户端未确认目标英雄，已停止配置；请在客户端核对预选');
  if(!isCurrent()||!isCurrentSession(after.session))return {...result,complete:false,superseded:true};
  expected=after.context;confirmedTarget=true;result.steps.hover={status:'done',locked:selected.mode==='hex'||after.action.completed===true};
  if(selected.preselectOnly){for(const key of ['runes','spells','items'])result.steps[key]={status:'skipped'};return {...result,preselectOnly:true,complete:true};}
  let aborted=false;
  const runStep=async(name,fn)=>{
   if(aborted)return;
   step=name;
   try{await fn();}
   catch(error){
    result.steps[name]={status:'failed',message:String(error.message||'操作未完成')};
    if(error?.preparationAbort)aborted=true;
   }
  };
  await runStep('runes',async()=>{
   await ensure();
   const rune=await writeRunes({page:selected.page,context:expected,ownedPageId,installPath,trees:data.runes},{discover:async()=>auth,request:runeRequest,contextMatches:(actual,before)=>sameRuneWriteContext(actual,before)||sameTargetContext(actual,before)});
   result.steps.runes={status:'done',pageId:rune.pageId,name:rune.name};
  });
  await runStep('spells',async()=>{
   const beforeSpells=await ensure(),summoners=[...selected.summoners];
   if(selected.preserveFlashSlot){
    const flashId=Number(data.spells.SummonerFlash.key),current=[beforeSpells.own.spell1Id,beforeSpells.own.spell2Id],currentSlot=current.indexOf(flashId),targetSlot=summoners.indexOf('SummonerFlash');
    if(currentSlot>=0&&targetSlot>=0&&currentSlot!==targetSlot)summoners.reverse();
   }
   const [spell1Id,spell2Id]=summoners.map(id=>Number(data.spells[id].key));
   await currentRequest(auth,'/lol-champ-select/v1/session/my-selection','PATCH',{spell1Id,spell2Id});
   await ensure();let spells=await request(auth,'/lol-champ-select/v1/session/my-selection');
   if(spells?.spell1Id!==spell1Id||spells?.spell2Id!==spell2Id){
    await new Promise(resolve=>setTimeout(resolve,120));
    await ensure();spells=await request(auth,'/lol-champ-select/v1/session/my-selection');
   }
   if(spells?.spell1Id!==spell1Id||spells?.spell2Id!==spell2Id)throw Error('客户端未确认召唤师技能，请手动核对');
   result.steps.spells={status:'done',summoners};
  });
  await runStep('items',async()=>{
   await ensure();
   const items=await writeItems({itemSet:selected.itemSet,data,installPath},{discover:async()=>auth,request:currentRequest,beforeCommit:ensure});
   result.steps.items={status:'done',title:items.title,...(items.cleanupIncomplete?{message:'部分旧的开黑搭子装备集仍在。'}:{})};
  });
  for(const value of Object.values(result.steps))if(value.status==='pending')value.status='skipped';
 }catch(error){
  result.steps[step]={status:'failed',message:String(error.message||'操作未完成')};
  for(const value of Object.values(result.steps))if(value.status==='pending')value.status='skipped';
 }
 result.complete=Object.values(result.steps).every(s=>s.status==='done');return result;
}
