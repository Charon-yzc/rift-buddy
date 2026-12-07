import {HEX_OWNED_LIMIT} from './hex-note-limits.mjs';
import {validateSharedEquipment} from './shared-equipment.mjs';
import {jungleGuidance,validateJungleNotes} from './jungle-guidance.mjs';
import {completeGearPlan} from './complete-gear.mjs';
import {itemConflicts} from './mechanics.mjs';
import {validateSummonerIds} from './summoner-selection.mjs';
import {validateHexWindows} from './hex-micro.mjs';
import {publicEquipment} from './scoreboard.mjs';
import {getBuild,SHARDS} from './builds.mjs';
import {ROLES,profile} from './rules.mjs';
import {purchasePlan,liveGuideStatus,purchaseAction} from './purchase.mjs';
import {compareAugments} from './hex-compare.mjs';
import {hexAugmentReference} from './hex-augment-reference.mjs';
import {hexPlayerRoutes} from './hex-routes.mjs';
import {hexItemSynergies} from './hex-item-synergies.mjs';
import {hexPairedMicroRoutes,hexMicroFallback} from './hex-micro-routes.mjs';
import {hexRouteCard} from './hex-route-card.mjs';
import {hexDecision} from './hex-decisions.mjs';
import {isCurrentHexData,isReadableHexData,HEX_DATA_PENDING} from './hex-data-current.mjs';
import {comboStage,playStage,guideMismatch,GUIDE_STAGES,gamePhase} from './guide-stage.mjs';
import {CLIENT_POSITION_ROLES} from './draft.mjs';
import {validateCreativePlan,creativeMemberCombo} from './creative-plan.mjs';
import {dataStatus} from './data-status.mjs';
import {assessSituation,chooseSituationTarget,pinnedSituationItem,situationItemIssue,inventoryFulfillsItem} from './live-situation.mjs';
import {recommendSkill,validateSavedSkillOrder} from './skill-advice.mjs';
export {nextSkill} from './skill-advice.mjs';
import {aggregateCombatStats,applyLivePanel,duel} from './live-estimate.mjs';
import {ultimateReference} from './combat-models.mjs';
import {objectiveRhythm,powerWindows} from './live-rhythm.mjs';
import {heroCoach} from './hero-coach.mjs';
import {validateCustomRunePage} from './rune-page.mjs';

const conditions=['ad','ap','control','heal','burst'];
const knownLevel=n=>Number.isInteger(n)&&n>=1&&n<=30;
const combatRangeIssue=(mode,ownLevel,foeLevel)=>mode!=='rift'?'海克斯模式的平衡与强化效果尚未完整核对，暂不显示伤害数字。':ownLevel>18||foeLevel>18?'当前伤害模型仅核对1～18级，19级及以上暂不显示伤害数字；装备与加点参考继续保留。':'';
const hero=id=>typeof id==='string'&&/^[A-Za-z][A-Za-z0-9]{0,39}$/.test(id);
// Custom duel picks: each side is either a valid champion id or absent
// (half-picked state while the user is still choosing). Champion ids may
// match across teams; each side is resolved against its own public roster.
export function validateDuelPick(value){
 if(!value||typeof value!=='object')return undefined;
 const pick={};
 if(hero(value.own))pick.own=value.own;
 if(hero(value.foe))pick.foe=value.foe;
 return Object.keys(pick).length?pick:undefined;
}
export function validateLoadoutSelection(value){
 const selected={};
 if(value.coreAuto!==undefined){if(value.mode!=='rift'||value.coreAuto!==true)throw Error('核心自动选择格式不正确');selected.coreAuto=true;}
 if(value.sharedEquipment!==undefined){if(value.mode!=='rift')throw Error('共享出装只适用于召唤师峡谷');selected.sharedEquipment=validateSharedEquipment(value.sharedEquipment);}
 if(value.sourceOpponent!==undefined){if(value.mode!=='rift'||!hero(value.sourceOpponent)||value.sourceOpponent===(value.id||value.champion))throw Error('来源对手筛选格式不正确');selected.sourceOpponent=value.sourceOpponent;}
 if(value.customRunePage!==undefined){if(value.mode!=='rift')throw Error('自选符文只适用于召唤师峡谷');selected.customRunePage=validateCustomRunePage(value.customRunePage);}
 if(value.customSkillOrder!==undefined){if(value.mode!=='rift')throw Error('自选加点只适用于召唤师峡谷');selected.customSkillOrder=validateSavedSkillOrder(value.customSkillOrder,value.id||value.champion);}
 if(value.summonerIds!==undefined)selected.summonerIds=validateSummonerIds(value.summonerIds,value.mode);
 if(value.bottomQuestPlan!==undefined&&typeof value.bottomQuestPlan!=='boolean')throw Error('下路任务计划格式不正确');
 if(value.bottomQuestPlan===true){if(value.role!=='bottom'||value.mode!=='rift')throw Error('额外装备计划只适用于峡谷下路任务');selected.bottomQuestPlan=true;}
 if(value.laterIds!==undefined){if(!Array.isArray(value.laterIds)||value.laterIds.length>(selected.bottomQuestPlan?3:2)||!value.laterIds.every(Number.isInteger))throw Error('后期备选格式不正确');if(value.mode==='rift')selected.laterIds=[...new Set(value.laterIds)];}
 for(const key of ['loadoutId','runeId','skillId','coreId','comboId','startId','bootsId'])if(value[key]!==undefined&&value[key]!==null){
  if(typeof value[key]!=='string'||!/^[a-z0-9-]{1,150}$/.test(value[key]))throw Error('玩法或符文选择格式不正确');
  if(value.mode==='rift'||key==='coreId')selected[key]=value[key];
 }
 if(value.creativePlan!==undefined){
  const plan=validateCreativePlan(value.creativePlan);
  if(value.mode!=='rift'||!creativeMemberCombo(plan,value.id||value.champion,value.role)||selected.comboId&&selected.comboId!==plan.id)throw Error('创意组合与英雄位置不一致');
  selected.creativePlan=plan;selected.comboId=plan.id;
 }
 return selected;
}
export function validateGuideSelection(value){
 if(!value||!hero(value.id)||!ROLES.some(r=>r.id===value.role)||!['rift','hex'].includes(value.mode))throw Error('请先选择英雄、位置和模式');
 if(value.coreIndex!==undefined&&(!Number.isInteger(value.coreIndex)||value.coreIndex<0||value.coreIndex>14))throw Error('核心方案格式不正确');
 if(value.conditions!==undefined&&(!Array.isArray(value.conditions)||value.conditions.length>5||!value.conditions.every(c=>conditions.includes(c))))throw Error('局势选项格式不正确');
 if(value.augmentIds!==undefined&&(!Array.isArray(value.augmentIds)||value.augmentIds.length>5||!value.augmentIds.every(Number.isInteger)))throw Error('强化备选格式不正确');
 for(const [key,max] of [['compareIds',3],['ownedAugmentIds',HEX_OWNED_LIMIT]])if(value[key]!==undefined&&(!Array.isArray(value[key])||(key==='ownedAugmentIds'?new Set(value[key]).size:value[key].length)>max||!value[key].every(Number.isInteger)))throw Error('强化比较格式不正确');
 const focus={};for(const key of ['threatId','protectId'])if(value[key]){if(!hero(value[key]))throw Error('局势关注英雄格式不正确');if(value.mode==='rift')focus[key]=value[key];}
 if(value.matchupGameId!==undefined){if(value.mode!=='rift'||!focus.threatId||!/^\d{1,20}$/.test(String(value.matchupGameId))||Number(value.matchupGameId)<=0)throw Error('本局对手上下文格式不正确');focus.matchupGameId=String(value.matchupGameId);}
 if(value.combatFocus!==undefined&&!['lane','teamfight'].includes(value.combatFocus))throw Error('局势关注格式不正确');if(value.mode==='rift'&&value.combatFocus)focus.combatFocus=value.combatFocus;
 return {id:value.id,role:value.role,mode:value.mode,coreIndex:value.coreIndex||0,conditions:[...new Set(value.conditions||[])],...focus,...validateLoadoutSelection(value),augmentIds:value.mode==='hex'?[...new Set(value.augmentIds||[])]:[],...(value.mode==='hex'&&value.compareIds?.length?{compareIds:[...new Set(value.compareIds)]}:{}),...(value.mode==='hex'&&value.ownedAugmentIds?.length?{ownedAugmentIds:[...new Set(value.ownedAugmentIds)]}:{})};
}
const sizeOf=b=>Number.isInteger(b?.width)&&b.width>=100&&b.width<=1000&&Number.isInteger(b?.height)&&b.height>=40&&b.height<=1200?{width:b.width,height:b.height}:{};
const sizeField=b=>Object.keys(sizeOf(b?.size)).length?{size:sizeOf(b.size)}:{};
export function guideProgressSnapshot(value){
 const s=value?.selection||{};
 return {completedItems:value?.completedItems||[],bottomQuestConfirmed:value?.bottomQuestConfirmed===true,jungleNotes:value?.jungleNotes||null,purchaseTarget:value?.purchaseTarget||null,purchaseTargetKind:value?.purchaseTargetKind||null,stage:value?.stage||null,duelPick:value?.duelPick||null,compareIds:s.compareIds||[],ownedAugmentIds:s.ownedAugmentIds||[],threatId:s.threatId||null,matchupGameId:s.matchupGameId||null,protectId:s.protectId||null,combatFocus:s.combatFocus||null};
}
export function hasGuideProgress(value){
 const p=guideProgressSnapshot(value);return !!(p.completedItems.length||p.bottomQuestConfirmed||validateJungleNotes(p.jungleNotes)||p.purchaseTarget||p.stage||validateDuelPick(p.duelPick)||p.compareIds.length||p.ownedAugmentIds.length||p.threatId||p.matchupGameId||p.protectId||p.combatFocus);
}
export function validateGuideState(value){
 if(!value)return null;
 const selection=validateGuideSelection(value.selection);
 const completedItems=Array.isArray(value.completedItems)?[...new Set(value.completedItems.filter(id=>typeof id==='string'&&/^\d{1,8}$/.test(id)))].slice(0,selection.bottomQuestPlan?7:6):[];
 const b=value.bounds,bounds=b&&Number.isInteger(b.x)&&Math.abs(b.x)<30000&&Number.isInteger(b.y)&&Math.abs(b.y)<30000&&Number.isInteger(b.width)&&b.width>=360&&b.width<=1000&&Number.isInteger(b.height)&&b.height>=480&&b.height<=1200?{x:b.x,y:b.y,width:b.width,height:b.height}:null;
 const m=value.match,match=m&&typeof m==='object'?{...(typeof m.phase==='string'&&m.phase.length<40?{phase:m.phase}:{}),...(m.entered===true?{entered:true}:{}),...(/^\d{1,20}$/.test(String(m.gameId||''))&&Number(m.gameId)>0?{gameId:String(m.gameId)}:{}),...(Number.isFinite(m.gameTime)&&m.gameTime>=0&&m.gameTime<1e6?{gameTime:m.gameTime}:{}),...(Number.isFinite(m.liveAt)&&m.liveAt>0?{liveAt:m.liveAt}:{})}:null;
 const duelPick=validateDuelPick(value.duelPick);
 const jungleOffset=value.jungleWidget?.offset,validJungleOffset=jungleOffset&&Number.isInteger(jungleOffset.x)&&Math.abs(jungleOffset.x)<30000&&Number.isInteger(jungleOffset.y)&&Math.abs(jungleOffset.y)<30000?{x:jungleOffset.x,y:jungleOffset.y}:null;
 const offset=value.skillWidget?.offset,skillOffset=offset&&Number.isInteger(offset.x)&&Math.abs(offset.x)<30000&&Number.isInteger(offset.y)&&Math.abs(offset.y)<30000?{x:offset.x,y:offset.y}:null;
 const cb=value.compactBounds,compactBounds=cb&&Number.isInteger(cb.x)&&Math.abs(cb.x)<30000&&Number.isInteger(cb.y)&&Math.abs(cb.y)<30000?{x:cb.x,y:cb.y,...sizeOf(cb)}:null;
 const sb=value.stripBounds,stripBounds=sb&&Number.isInteger(sb.x)&&Math.abs(sb.x)<30000&&Number.isInteger(sb.y)&&Math.abs(sb.y)<30000?{x:sb.x,y:sb.y,...sizeOf(sb)}:null;
 const targetKind=value.purchaseTargetKind==='situation'&&/^\d{1,8}$/.test(value.purchaseTarget||'')?{purchaseTargetKind:'situation'}:{};
 const bottomQuestConfirmed=!!(selection.bottomQuestPlan&&value.bottomQuestConfirmed===true);
 return {selection,completedItems,bottomQuestConfirmed,...(value.progressGameUnknown===true||!match?.gameId&&!(/^\d{1,20}$/.test(String(value.progressGameId||''))&&Number(value.progressGameId)>0)&&hasGuideProgress({...value,selection,completedItems,bottomQuestConfirmed})?{progressGameUnknown:true}:{}),...(/^\d{1,20}$/.test(String(value.progressGameId||''))&&Number(value.progressGameId)>0&&value.progressGameUnknown!==true?{progressGameId:String(value.progressGameId)}:{}),...(validateHexWindows(value.hexWindows)?{hexWindows:validateHexWindows(value.hexWindows)}:{}),...(validateJungleNotes(value.jungleNotes)?{jungleNotes:validateJungleNotes(value.jungleNotes)}:{}),compact:true,jungleWidget:{enabled:value.jungleWidget?.enabled!==false,...sizeField(value.jungleWidget),...(validJungleOffset?{offset:validJungleOffset}:{})},skillWidget:{enabled:value.skillWidget?.enabled!==false,...sizeField(value.skillWidget),...(skillOffset?{offset:skillOffset}:{})},...(compactBounds?{compactBounds}:{}),...(stripBounds?{stripBounds}:{}),collapsed:false,ball:false,strip:false,clickThrough:value.clickThrough!==false,liveAdvice:value.liveAdvice!==false,opacity:[0.65,0.85,1].includes(value.opacity)?value.opacity:1,...(bounds?{bounds}:{}),...(match?{match}:{}),...(/^\d{1,8}$/.test(value.purchaseTarget||'')?{purchaseTarget:value.purchaseTarget,...targetKind}:{}),...(GUIDE_STAGES.some(([id])=>id===value.stage)&&value.stage!=='auto'?{stage:value.stage}:{}),...(duelPick?{duelPick}:{})};
}
export function guideIdentity(selection){
 const s=validateGuideSelection(selection);
 return [s.id,s.role,s.mode].join(':');
}
export function selectGuide(previous,selection){
 const next=validateGuideSelection(selection);
 const same=previous&&guideIdentity(previous.selection)===guideIdentity(next);
 // Reusable preparations omit opponents. Keep an explicitly chosen opponent
 // only while replacing a configuration for the same known current game.
 if(same&&!Object.hasOwn(selection,'threatId')&&previous.selection.matchupGameId&&previous.selection.matchupGameId===previous.match?.gameId){next.threatId=previous.selection.threatId;next.matchupGameId=previous.selection.matchupGameId;}
 return {selection:next,...(previous?.progressGameUnknown===true?{progressGameUnknown:true}:{}),...(previous?.progressGameId?{progressGameId:previous.progressGameId}:{}),...(validateHexWindows(previous?.hexWindows)?{hexWindows:validateHexWindows(previous.hexWindows)}:{}),...(same&&previous.jungleNotes?{jungleNotes:previous.jungleNotes}:{}),bottomQuestConfirmed:!!(same&&next.bottomQuestPlan&&previous.bottomQuestConfirmed),completedItems:same?[...previous.completedItems]:[],compact:true,jungleWidget:previous?.jungleWidget||{enabled:true},skillWidget:previous?.skillWidget||{enabled:true},...(previous?.compactBounds?{compactBounds:previous.compactBounds}:{}),...(previous?.stripBounds?{stripBounds:previous.stripBounds}:{}),collapsed:false,ball:false,strip:false,clickThrough:previous?.clickThrough??true,liveAdvice:previous?.liveAdvice!==false,opacity:previous?.opacity||1,...(previous?.bounds?{bounds:previous.bounds}:{}),...(previous?.match?{match:{...previous.match}}:{}),...(same&&previous.purchaseTarget?{purchaseTarget:previous.purchaseTarget,...(previous.purchaseTargetKind==='situation'?{purchaseTargetKind:'situation'}:{})}:{}),...(same&&previous.stage?{stage:previous.stage}:{}),...(validateDuelPick(previous?.duelPick)?{duelPick:validateDuelPick(previous.duelPick)}:{})};
}
// Discard only game-scoped state when its game cannot be established. Keep
// the user's selection and window preferences as a reusable reference.
export function clearUnknownGuideProgress(value){
 const current=validateGuideState(value);if(!current)return null;
 const selection={...current.selection};for(const key of ['compareIds','ownedAugmentIds','threatId','matchupGameId','protectId','combatFocus'])delete selection[key];
 const guide={...current,selection,completedItems:[],bottomQuestConfirmed:false};
 for(const key of ['progressGameUnknown','progressGameId','jungleNotes','purchaseTarget','purchaseTargetKind','stage','duelPick'])delete guide[key];
 if(guide.match){guide.match={...guide.match};for(const key of ['gameId','gameTime','liveAt','entered'])delete guide.match[key];}
 return guide;
}
export function prepareGuideOpponent(value,selection,opponentId,{gameId,enemyIds}={}){
 const id=String(gameId||'');if(!/^\d{1,20}$/.test(id)||Number(id)<=0)throw Error('本局尚未确认，请同步客户端后重试');
 if(selection.mode!=='rift'||typeof opponentId!=='string'||!Array.isArray(enemyIds)||opponentId&&!enemyIds.includes(opponentId))throw Error('对手已不在公开选人中，请重新确认');
 const guide=selectGuide(value,selection),next={...guide.selection};delete next.threatId;delete next.matchupGameId;
 if(opponentId){if(!hero(opponentId))throw Error('对手英雄格式不正确');next.threatId=opponentId;next.matchupGameId=id;}
 return validateGuideState({...guide,selection:next,match:{...guide.match,phase:'ChampSelect',gameId:id}});
}
export function reconcileGuide(value,{phase,gameId,enemyIds,live,now=Date.now()}={}){
 const current=validateGuideState(value);if(!current)return {guide:null,reset:false,changed:false};
 const before=current.match||{},next={...before};
 const knownPhase=phase&&phase!=='Offline';
 const fresh=live?.available&&Number.isFinite(live.at)&&now-live.at<=12000&&now>=live.at;
 const matchingLive=fresh&&live.champion===current.selection.id&&live.mode===current.selection.mode;
 const id=/^\d{1,20}$/.test(String(gameId||''))?String(gameId):null;
 const inGame=['InProgress','Reconnect'].includes(phase);
 // Loading can also be part of a reconnect. Remember whether this game was
 // entered, and distinguish a first known id from a changed known id.
 const entered=before.entered===true||['InProgress','Reconnect'].includes(before.phase),changedGame=!!(id&&before.gameId&&id!==before.gameId);
 const externalNewSession=!!(knownPhase&&phase==='ChampSelect'&&before.phase!==phase||inGame&&before.phase&&!entered||changedGame&&(inGame||phase==='GameStart'||phase==='ChampSelect'));
 const newSession=externalNewSession||!!(matchingLive&&Number.isFinite(live.gameTime)&&Number.isFinite(before.gameTime)&&live.gameTime+30<before.gameTime);
 const reset=newSession;
 if(newSession){delete next.liveAt;delete next.gameTime;}
 if(inGame||phase==='GameStart'&&!newSession&&entered)next.entered=true;else if(knownPhase||newSession)delete next.entered;
 if(knownPhase)next.phase=phase;if(id)next.gameId=id;
 if(matchingLive){next.liveAt=live.at;if(Number.isFinite(live.gameTime))next.gameTime=live.gameTime;}
 const focusGame=current.selection.matchupGameId,firstEntry=!!(focusGame&&inGame&&!entered&&!changedGame&&id===before.gameId&&id===focusGame);
 const focusInvalid=!!(focusGame&&(id&&id!==focusGame||knownPhase&&['None','Lobby','Matchmaking','ReadyCheck'].includes(phase)||phase==='ChampSelect'&&Array.isArray(enemyIds)&&!enemyIds.includes(current.selection.threatId)));
 const guide={...current,match:next,...(reset?{completedItems:[],bottomQuestConfirmed:false,jungleNotes:undefined} :{}),...(newSession?{compact:true,clickThrough:true,purchaseTarget:undefined,purchaseTargetKind:undefined,stage:undefined,duelPick:undefined,selection:{...current.selection,compareIds:[],ownedAugmentIds:[],threatId:firstEntry?current.selection.threatId:undefined,matchupGameId:firstEntry?focusGame:undefined,protectId:undefined,combatFocus:undefined}}:{})};
 if(focusInvalid){guide.selection={...guide.selection};delete guide.selection.threatId;delete guide.selection.matchupGameId;}
 return {guide,reset,changed:reset||focusInvalid||next.phase!==before.phase||next.gameId!==before.gameId||next.entered!==before.entered};
}
const clean=v=>String(v??'').replace(/<br\s*\/?>/gi,'\n').replace(/<[^>]+>/g,'').replace(/@[^@]+@/g,'〔动态数值〕');
const item=i=>({id:String(i.id),name:i.name,cost:i.gold.total,description:clean(i.description),...(i.purchaseBase?{purchaseBase:{id:String(i.purchaseBase.id),name:i.purchaseBase.name,cost:i.purchaseBase.gold.total}}:{})});
export function createGuideModel(data,value,live=null,current=null){
 const guide=validateGuideState(value);if(!guide)return null;
 const s=guide.selection,hexReady=s.mode==='hex'&&isCurrentHexData(data),hexReadable=s.mode==='hex'&&isReadableHexData(data),champion=data.champions.find(c=>c.id===s.id);
 if(!champion)throw Error('当前资料没有这位英雄，请重新选择');
 const build=getBuild(champion,s.role,data,s);
 if(s.sourceOpponent&&s.threatId&&s.sourceOpponent!==s.threatId)build.selectionWarnings.push(`配置来源仍筛选对 ${data.champions.find(c=>c.id===s.sourceOpponent)?.name||s.sourceOpponent}，当前关注 ${data.champions.find(c=>c.id===s.threatId)?.name||s.threatId}；请在助手刷新并选择新参考，已有装备与符文不会自动更改。`);
 const preparedRoute=build.items.map(item);
 const mismatch=guideMismatch(s,current),liveStatus=mismatch?{matched:false,kind:mismatch,reason:mismatch==='role'?'当前位置已变化，请换入当前英雄与位置':'当前选择与这份方案不同，请重新确认'}:liveGuideStatus(live,s),matched=liveStatus.matched;
 const inventoryKnown=matched&&live.inventoryKnown!==false,inventory=inventoryKnown&&Array.isArray(live?.inventory)?live.inventory:[];
 const runeNames=new Map(data.runes.flatMap(t=>t.slots.flatMap(slot=>slot.runes.map(r=>[r.id,r.name]))));
 const referenceIds=build.reference?.augmentIds||[];
 const augmentIds=s.augmentIds.length?s.augmentIds:s.mode==='hex'&&!hexReady?[]:referenceIds.slice(0,5);
 const augmentRecord=id=>{
  if(s.mode==='hex'&&!hexReady&&!hexReadable)return null;
  const a=hexAugmentReference(data.augments.find(a=>a.id===id),{patch:data.patch,mode:s.mode});
  return a?{id:a.id,name:a.name,rarity:a.rarity,description:a.description,status:a.descriptionStatus||'complete',...(a.review?{review:a.review}:{})}:null;
 };
 const augments=augmentIds.map(augmentRecord).filter(Boolean);
 const ownedAugments=s.mode==='hex'?(s.ownedAugmentIds||[]).map(id=>augmentRecord(id)||{id,name:'未收录强化 #'+id,description:'当前资料未收录，请核对局内强化。',status:'missing'}):[];
 const hexChoices=hexReady?hexDecision({data,hero:s.id,options:s.compareIds,owned:s.ownedAugmentIds}):null;
 const authored=s.mode==='hex'&&(hexReady||hexReadable)?hexPlayerRoutes({data,hero:s.id,owned:s.ownedAugmentIds,options:s.compareIds}):[];
 const synergies=hexItemSynergies({data,hero:s.id,mode:s.mode,owned:s.ownedAugmentIds,options:s.compareIds,preparedItems:preparedRoute,inventory,inventoryKnown}).filter(route=>!authored.some(other=>other.augment.id===route.augment.id));
 const hexRoutes=[...authored,...synergies].sort((a,b)=>Number(b.state==='owned')-Number(a.state==='owned')||Number(b.state==='offered')-Number(a.state==='offered'));
 const paired=hexPairedMicroRoutes({data,hero:s.id,owned:s.ownedAugmentIds,options:s.compareIds,routes:hexRoutes,limit:30});
 const remaining=paired.some(r=>r.kind==='item-synergy')&&paired.length<3?hexMicroFallback({data,hero:s.id,items:preparedRoute.filter(i=>!paired.some(r=>r.items.some(p=>String(p.id)===String(i.id)))),augments:ownedAugments.filter(a=>!paired.some(r=>r.augments.some(p=>p.id===a.id))).map(a=>({...a,owned:true}))}):[];
 const actualAugments=[...ownedAugments.map(a=>({...a,owned:true})),...(s.compareIds||[]).map(augmentRecord).filter(Boolean).map(a=>({...a,offered:true}))];
 const microRoutes=(paired.length?[...paired,...remaining].slice(0,30):hexReady?hexMicroFallback({data,hero:s.id,items:preparedRoute,augments:[...ownedAugments.map(a=>({...a,owned:true})),...augments]}):hexReadable?hexMicroFallback({data,hero:s.id,items:preparedRoute,augments:actualAugments,reference:build.reference,build}):[]).map(route=>({
  ...route,
  card:hexRouteCard(route,build),
  augments:route.augments.map(augment=>({...augment,rarity:data.augments.find(entry=>entry.id===augment.id)?.rarity}))
 }));
 const formalRole=current?.formalRole||(['top','jungle','mid','bottom','support'].includes(matched&&live?.position)?live.position:null);
 const bottomQuestEligible=live?.queueId!==480&&(!formalRole||formalRole==='bottom');
 const bottomQuestReason=!bottomQuestEligible?live?.queueId===480?'当前快速模式不提供普通峡谷下路任务额外装备位。':`本局客户端分路为${ROLES.find(r=>r.id===formalRole)?.name}，手动方案位置不会授予下路任务额外装备位。`:'先确认本局正式下路任务已完成，鞋子已移入任务位，再使用额外装备位。';
 const bottomQuestConfirmed=guide.bottomQuestConfirmed===true&&!mismatch&&bottomQuestEligible;
 const situation=assessSituation({data,champion:champion.id,build,selection:s,live:matched?{...live,inventory}:null,enabled:guide.liveAdvice});
 // Current raw/source readiness does not renew the old situation rules.
 if(s.mode==='hex'&&!hexReady){situation.signals=[];situation.candidates=[];situation.preferred=null;situation.automatic=false;situation.stale=true;situation.summary='当前模式局势规则待核，保留来源装备参考。';}
 const completeGear=completeGearPlan({data,build,selection:s,live:matched?{...live,matched:true}:null,completedItems:guide.completedItems,purchaseTarget:guide.purchaseTarget,signals:situation.signals,enabled:guide.liveAdvice,bottomQuestConfirmed,bottomQuestEligible});
 // Every displayed complete item participates in the same purchase plan and
 // explicit offline progress controls. Filling a runtime route never changes
 // the player's saved core or personal later-item selections.
 const route=completeGear.route.map(i=>preparedRoute.find(p=>p.id===i.id)||item(data.items[i.id])),validIds=new Set(route.map(i=>i.id));
 const pendingQuestId=completeGear.slotLimit===7&&route.length>6?route[6].id:null;
 const completedItems=guide.completedItems.filter(id=>validIds.has(id)&&!(id===pendingQuestId&&!bottomQuestConfirmed));
 const purchase=purchasePlan(route,data.items,inventory,inventoryKnown?live.gold:null);
 const autoCompletedItems=inventoryKnown?purchase.filter(i=>i.owned||inventoryFulfillsItem({data,id:i.id,inventory})).map(i=>i.id):[];
 const itemIssue=i=>pendingQuestId===String(i.id)&&!bottomQuestConfirmed?bottomQuestReason:inventoryKnown?situationItemIssue({data,id:i.id,inventory}):null;
 const routeBlocked=route.filter(i=>!autoCompletedItems.includes(i.id)&&itemIssue(i)).map(i=>({id:i.id,name:i.name,reason:itemIssue(i)}));
 const targetBlockedReason=guide.purchaseTarget?itemIssue({id:guide.purchaseTarget}):null;
 const laterChoices=(build.laterOptions||[]).map(row=>{const choice=item(row.items[0]),selected=build.selectedLaterIds.includes(Number(choice.id));return {...choice,selected,fitsRoute:row.fitsRoute,blockedReason:selected?null:itemIssue(choice)|| (itemConflicts(Number(choice.id),preparedRoute.map(i=>Number(i.id)))?'与当前路线互斥，请先取消冲突备选':null)};});
 const laterNeeded=laterChoices.length?Math.max(0,build.maxLaterItems-build.selectedLaterIds.length):0;
 const mainNext=route.find(i=>!(matched?autoCompletedItems:completedItems).includes(i.id)&&!itemIssue(i))||null;
 const pinned=guide.purchaseTargetKind==='situation'&&(s.mode!=='hex'||hexReady)?pinnedSituationItem({data,id:guide.purchaseTarget,mode:s.mode,champion:champion.id,inventory:matched?inventory:[]}):null;
 const choices=[...new Map([...preparedRoute,...route,...build.early.map(item),...situation.candidates.map(c=>item(data.items[c.id])),...completeGear.alternatives.map(c=>item(data.items[c.id])),...(pinned?[item(pinned)]:[])].map(i=>[i.id,i])).values()];
 const shoppingTargets=choices.map(i=>({...i,kind:i.id===String(build.boots)?'鞋子':validIds.has(i.id)?'路线成装':preparedRoute.some(p=>p.id===i.id)?'原准备':build.early.some(early=>String(early.id)===i.id)?'提前应对':'局势备选',owned:inventoryKnown&&(inventoryFulfillsItem({data,id:i.id,inventory})||purchasePlan([i],data.items,inventory,live.gold)[0].owned),blockedReason:itemIssue(i)}));
 const chosen=shoppingTargets.find(i=>i.id===guide.purchaseTarget&&!i.owned&&!i.blockedReason&&(matched||!completedItems.includes(i.id)));
 // Route-wide allocation is retained for display, but earlier blocked goals
 // must not reserve the components needed for the actual next purchase.
 const mainPurchase=inventoryKnown&&mainNext?purchasePlan([mainNext],data.items,inventory,live.gold):[];
 const suggested=inventoryKnown&&!targetBlockedReason?chooseSituationTarget({situation,mainNext,purchase:mainPurchase,gold:live.gold}):null;
 const next=chosen||(suggested?choices.find(i=>i.id===suggested.id):null)||mainNext,targetPlan=next?purchasePlan([next],data.items,inventory,inventoryKnown?live.gold:null)[0]:null;
 const liveModel=matched?{matched:true,inventoryKnown,gold:live.gold,level:live.level,skills:live.skills,inventory:live.inventory,gameTime:live.gameTime,mapId:live.mapId,queueId:live.queueId,objectives:live.objectives,at:live.at}:liveStatus;
 const skillAdvice=build.unavailable||s.mode==='hex'&&!hexReady?{next:null,base:null,changed:false,priority:null,reason:build.configurationNote||'当前模式技能规则待核，请以局内为准。',caution:''}:recommendSkill({champion:champion.id,role:s.role,priority:build.priority,first:build.first,order:build.skillOrder,live:liveModel,signals:situation.signals,custom:!!s.customSkillOrder||!!build.combo||build.loadoutId!=='default'||!!s.skillId&&s.skillId!==build.skillChoices[0]?.id,reviewed:!situation.stale});
 const nextCandidate=situation.candidates.find(c=>c.id===next?.id);
 const nextReason=nextCandidate?.reason||`${chosen?'保留你选择的回城目标。'+(pinned?'当前公开数据不再触发这项自动建议，你仍可手动保留或更换。':''):'继续你选择的成装方案。'}${targetPlan?.credit?`已持有组件抵扣约 ${targetPlan.credit} 金，优先利用已有投入。`:''}`;
 const ownChampion=data.champions.find(c=>c.id===s.id);
 const enemySnapshots=matched&&Array.isArray(live.enemies)?live.enemies:[];
 const allySnapshots=matched&&Array.isArray(live.allies)?live.allies:[];
 const duelOptions=matched?{
  own:[{id:s.id,name:champion.name,self:true},...allySnapshots.map(a=>({id:a.id,name:a.name}))],
  foe:enemySnapshots.map(t=>({id:t.id,name:t.name}))}:null;
 const targetId=s.threatId||guide.duelPick?.foe,selectedOpponent=enemySnapshots.find(t=>t.id===targetId);
 const combatUnavailable=matched?combatRangeIssue(s.mode,live.level,selectedOpponent?.level):'';
 const ultimate=inventoryKnown&&!combatUnavailable?ultimateReference({champion:ownChampion,level:live.level,skills:live.skills,panel:live.stats,patch:data.patch,mode:s.mode}):null;
 const estimate=inventoryKnown&&!combatUnavailable&&ownChampion&&Number.isInteger(live.level)&&live.level>=1&&live.level<=18&&enemySnapshots.length?(()=>{
  // A reported panel field already contains items/runes/buffs. Only missing
  // fields use the public-inventory fallback, without adding stats twice.
  const computed=aggregateCombatStats(ownChampion,live.level,live.inventory||[],data,{attackType:live.attackType,mode:s.mode});
  const panel=applyLivePanel(ownChampion,live.level,live.stats,computed),ownAgg=panel.agg;
  const duels=enemySnapshots.map(target=>{
   const enemyChampion=data.champions.find(c=>c.id===target.id);
   if(!enemyChampion||target.itemsKnown===false||!Number.isInteger(target.level)||target.level<1||target.level>18)return null;
   const book=data.spellbook&&Object.keys(data.spellbook).length?data.spellbook:null;
   return duel(ownChampion,live.level,ownAgg,live.skills,enemyChampion,target.level,data,target.items||[],book);
  }).filter(Boolean).sort((a,b)=>b.killTheirs-a.killTheirs||a.enemy.id.localeCompare(b.enemy.id));
  if(!duels.length)return null;
  const selected=duels.find(d=>d.enemy.id===targetId),primary=selected||duels[0];
  const curHp=Number.isFinite(live.stats?.hp)?Math.floor(live.stats.hp):null;
  // Public enemy skill ranks and cooldowns are unavailable. A generic damage
  // formula crossing our health is not evidence for a lethal warning.
  const warningEnemies=[];
  return {enemy:primary.enemy,edge:primary.edge,killThreshold:primary.killMine,theirKill:primary.killTheirs,duels,
   approx:true,targetSelected:!!selected,targetMissing:!!targetId&&!selected,liveReal:panel.live,mineSkillBasis:primary.mineSkillBasis,mineWindow:primary.mineWindow,mineShort:primary.mineShort,curHp,danger:false,warningEnemies,windowSeconds:6,at:live.at};
 })():null;
 const action=inventoryKnown?purchaseAction(targetPlan,next,live.gold,inventory):null;
 // Custom duel simulator: the user picks one ally side and one enemy side
 // from the live scoreboard feed. Self reuses the live panel; a picked ally
 // falls back to visible items and a disclosed total-skill-point heuristic.
 const customDuel=matched&&ownChampion&&guide.duelPick?.own&&guide.duelPick?.foe?(()=>{
  const book=data.spellbook&&Object.keys(data.spellbook).length?data.spellbook:null;
  const foeSnap=enemySnapshots.find(t=>t.id===guide.duelPick.foe);
  const foeChamp=foeSnap&&data.champions.find(c=>c.id===foeSnap.id);
  if(!foeChamp||foeSnap.itemsKnown===false||!knownLevel(foeSnap.level))return {pick:{...guide.duelPick},unresolved:true};
  const foeLevel=foeSnap.level;
  const foeIssue=combatRangeIssue(s.mode,null,foeLevel);
  if(foeIssue)return {pick:{...guide.duelPick},unresolved:true,reason:foeIssue};
  let ownChamp,ownLevel,ownAgg,ownSkills,ownSelf;
  if(guide.duelPick.own===s.id){
   if(!knownLevel(live.level)||!inventoryKnown)return {pick:{...guide.duelPick},unresolved:true};
   ownChamp=ownChampion;ownLevel=live.level;
   const ownIssue=combatRangeIssue(s.mode,ownLevel,foeLevel);
   if(ownIssue)return {pick:{...guide.duelPick},unresolved:true,reason:ownIssue};
   const computed=aggregateCombatStats(ownChampion,ownLevel,live.inventory||[],data,{attackType:live.attackType,mode:s.mode});
   ownAgg=applyLivePanel(ownChampion,ownLevel,live.stats,computed).agg;
   ownSkills=live.skills;ownSelf=true;
  }else{
   const allySnap=allySnapshots.find(a=>a.id===guide.duelPick.own);
   ownChamp=allySnap&&data.champions.find(c=>c.id===allySnap.id);
   if(!ownChamp||allySnap.itemsKnown===false||!knownLevel(allySnap.level))return {pick:{...guide.duelPick},unresolved:true};
   ownLevel=allySnap.level;
   const ownIssue=combatRangeIssue(s.mode,ownLevel,foeLevel);
   if(ownIssue)return {pick:{...guide.duelPick},unresolved:true,reason:ownIssue};
   ownAgg=aggregateCombatStats(ownChamp,ownLevel,allySnap.items||[],data,{mode:s.mode});
   ownSkills=null;ownSelf=false;
  }
  const d=duel(ownChamp,ownLevel,ownAgg,ownSkills,foeChamp,foeLevel,data,foeSnap.items||[],book);
  return {pick:{own:ownChamp.id,foe:foeChamp.id},
   own:{id:ownChamp.id,name:ownChamp.name,level:Number.isInteger(ownLevel)?ownLevel:null,self:ownSelf},
   foe:{id:foeChamp.id,name:foeChamp.name,level:foeSnap.level},
   edge:d.edge,killMine:d.killMine,killTheirs:d.killTheirs,
   approx:!!d.approx||!ownSelf,
   skillsNote:ownSelf?'对方技能按等级总点数近似':'双方技能按等级总点数近似',
   at:live.at};
 })():null;
 return {selection:s,champion:{id:champion.id,name:champion.name,title:champion.title},version:data.version,role:ROLES.find(r=>r.id===s.role).name,mode:s.mode,matchId:guide.match?.gameId||null,
  jungle:jungleGuidance({champion:s.id,role:s.role,mode:s.mode,patch:data.patch,live:matched?{...live,matched:true}:null,notes:guide.jungleNotes,combo:build.combo,matchId:guide.match?.gameId}),completeGear,compact:guide.compact,jungleWidget:guide.jungleWidget,skillWidget:guide.skillWidget,laterChoices,laterNeeded,maxLaterItems:build.maxLaterItems,unavailableLaterOptions:build.unavailableLaterOptions||[],
  start:build.start.map(item),granted:(build.granted||[]).map(item),early:build.early.map(item),route,completedItems,autoCompletedItems,purchase,next,targetPlan,shoppingTargets,purchaseTarget:chosen?.id||'',targetFallback:!!guide.purchaseTarget&&!chosen,action,
  phase:s.mode==='rift'?gamePhase({...liveModel,role:s.role},action,next||null):null,
  objectives:s.mode==='rift'?objectiveRhythm({live:liveModel,role:s.role,patch:data.patch,plan:build.combo?.creativePlan,champion:s.id,confirmed:current?.comboKnown===true&&!mismatch,protectId:s.protectId,data}):null,
  powers:s.mode==='rift'?powerWindows({champion:s.id,role:s.role,live:liveModel,data,route}):null,
  coach:s.mode==='rift'?heroCoach({data,champion,role:s.role,priority:build.priority,enemyId:selectedOpponent?.id,combo:build.combo,focus:s.combatFocus,stage:playStage(liveModel,guide.stage||'auto'),ownSkills:liveModel.skills}):null,
  equipment:publicEquipment(data,matched?live:null),estimate,combatUnavailable,ultimateReference:ultimate,customDuel,duelPick:guide.duelPick||null,duelOptions,bottomQuest:s.bottomQuestPlan&&build.boots?{confirmed:bottomQuestConfirmed,itemId:pendingQuestId,eligible:bottomQuestEligible,reason:bottomQuestReason}:null,routeBlocked,targetBlockedReason,
  live:liveModel,nextSkill:skillAdvice.next,skillAdvice,situation,nextReason,nextCaution:nextCandidate?.caution||'静态价格与合成条件以游戏商店为准。',liveAdvice:guide.liveAdvice,automaticTarget:!!(!chosen&&suggested&&suggested.id===next?.id),
  priority:build.priority,first:build.first,skillOrder:build.skillOrder,skillNote:build.selectedSkill?.when,skillMechanism:build.skillMechanism,attributePlan:build.attributePlan,skillTitle:build.selectedSkill?.name,skillPatch:build.selectedSkill?.patch,skillStale:build.selectedSkill?.stale,skillSources:build.selectedSkill?.sources,skillReference:build.selectedSkill?.reference,skillSourceUrl:build.selectedSkill?.sourceUrl,skillSource:build.selectedSkill?.source||'机制整理',summoners:build.summoners.map(id=>({id,name:data.spells[id].name})),
  runes:build.runePage?.selectedPerkIds.map(id=>({id,name:runeNames.get(id)||SHARDS[id]}))||[],
  title:build.title,sourceOpponentName:s.sourceOpponent?(data.champions.find(c=>c.id===s.sourceOpponent)?.name||s.sourceOpponent):null,runeTitle:build.selectedRune?.name||null,combo:build.combo,comboConfirmed:current?.comboKnown===true&&!mismatch,selectionWarnings:build.selectionWarnings,tips:build.tips,adjustments:build.adjustments,source:build.source,sourceNote:build.sourceNote,configurationNote:build.configurationNote,configurationSources:build.configurationSources,sourceUrl:build.reference?.sourceUrl||null,fetchedAt:build.reference?.fetchedAt||null,
  buildOrigin:{label:build.reference?'OP.GG':build.sharedEquipment?'队友出装':build.source==='资料待更新'?build.source:'人工参考',patch:build.displayRulesPatch==='来源版本未单独记录'?null:build.displayRulesPatch||build.rulesPatch,stale:build.referenceStale||build.stale},
  rulesDate:build.rulesDate,stale:build.stale,status:dataStatus(data,build),stage:guide.stage||'auto',stageHint:comboStage(build.combo,liveModel,guide.stage||'auto'),support:build.support,augments,ownedAugments,hexMicroRoutes:microRoutes,hexMicroPending:!hexReady?HEX_DATA_PENDING:'该英雄的配套路线尚待核对；可在主界面查看单项强化与装备来源。',hexRoutes,augmentKind:s.augmentIds.length?'我的强化备选':'英雄强化参考',hexDecision:hexChoices?{reroll:hexChoices.reroll,set:hexChoices.set}:null,comparison:hexChoices?.rows||(s.mode==='hex'&&!hexReady?[]:compareAugments({champion,options:s.compareIds,owned:s.ownedAugmentIds,augments:data.augments,buildKey:build.key,patch:data.patch,mode:s.mode})),
  collapsed:guide.collapsed,clickThrough:guide.clickThrough,opacity:guide.opacity,imageOverrides:data.imageOverrides||{}};
}
export function currentPlayerSelection(session,champions,slots=[]){
 if(!session||!Number.isInteger(session.localPlayerCellId))return null;
 const player=session.myTeam?.find(p=>p.cellId===session.localPlayerCellId);
 const champion=champions.find(c=>c.key===player?.championId);if(!champion)return null;
 const assigned=CLIENT_POSITION_ROLES[String(player.assignedPosition||'').toUpperCase()];
 const manual=slots.find(s=>s.champion===champion.id&&(s.manualPosition||!s.automaticPosition&&!Number.isInteger(s.clientCellId)));
 const bound=slots.find(s=>s.champion===champion.id&&s.clientCellId===session.localPlayerCellId);
 const role=manual?.role||bound?.role||assigned||profile(champion).roles[0];
 return {id:champion.id,role,positionKnown:!!(manual||assigned&&role===assigned),...(assigned&&role!==assigned?{formalRole:assigned}:{})};
}
export function phaseLabel(phase){return ({None:'客户端大厅',Lobby:'组队大厅',Matchmaking:'正在匹配',ReadyCheck:'等待确认',ChampSelect:'正在选人',GameStart:'正在加载游戏',InProgress:'游戏进行中',Reconnect:'等待重连',WaitingForStats:'结算中',PreEndOfGame:'即将结算',EndOfGame:'已结束',Offline:'未连接'})[phase]||'客户端已连接';}
