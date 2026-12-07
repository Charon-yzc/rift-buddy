import {escape as e,portrait,rosterPortrait,roleIcon,icon,button} from './ui.mjs';
import {ROLES} from './core/rules.mjs';
import {championIndex} from './core/client-dictionary.mjs';
import {pickEligibilityView} from './pick-eligibility-view.mjs';
import {memberActionSummary} from './cooperation-view.mjs';

const ROLE_NAME_BY_ID=new Map(ROLES.map(r=>[r.id,r.name]));
const roleName=role=>ROLE_NAME_BY_ID.get(role)||'位置待确认';

function hasCompletedPickForCell(rawActions,cellId,expectedKey=0){
 if(!Array.isArray(rawActions))return false;
 for(let i=0;i<rawActions.length;i++){
  const item=rawActions[i];
  if(Array.isArray(item)){
   for(let j=0;j<item.length;j++){
    const a=item[j];
    if(a&&a.type==='pick'&&a.actorCellId===cellId&&a.completed===true&&(!expectedKey||!a.championId||Number(a.championId)===expectedKey))return true;
   }
  }else if(item&&item.type==='pick'&&item.actorCellId===cellId&&item.completed===true&&(!expectedKey||!item.championId||Number(item.championId)===expectedKey)){
   return true;
  }
 }
 return false;
}

export function companionRosterView({client,slots,hero,ownRole,ranked,compact}){
 const team=client.connected?client.session?.myTeam||[]:[];
 const rawActions=client.session?.actions||[];
 const localCell=client.session?.localPlayerCellId;
 const hasLocal=Number.isInteger(localCell)&&slots.some(slot=>slot.clientCellId===localCell);
 const stateFor=(slot,champion)=>{
  if(!slot.champion)return '';
  const player=champion&&team.find(p=>(!Number.isInteger(slot.clientCellId)||p.cellId===slot.clientCellId)&&(Number(p.championId)===champion.key||!p.championId&&Number(p.championPickIntent)===champion.key));
  if(!player)return '方案';
  if(Number(player.championId)!==champion.key)return '预选';
  const locked=player.pickState==='locked'||hasCompletedPickForCell(rawActions,player.cellId,champion.key);
  return locked?'锁定':'已选';
 };
 const rows=slots.map(slot=>{
  const champion=hero(slot.champion),role=roleName(slot.role),roleId=e(slot.role);
  const local=hasLocal?slot.clientCellId===localCell:!Number.isInteger(slot.clientCellId)&&slot.role===ownRole;
  const state=stateFor(slot,champion),stateLabel=state?' · '+state:'';
  const identity=`${role} · ${e(champion?.name||'尚未选定')}${local?' · 你':''}`;
  const position=slot.automaticPosition?' · 暂排':slot.manualPosition?' · 手动':'';
  const party=!!slot.party,owner=Number.isInteger(slot.clientCellId)?slot.clientCellId:'';
  const toggleAttrs=`data-role="${roleId}" aria-pressed="${party}" aria-label="${role}${party?'计入我们，点击移出':'队友，点击计入我们'}" title="${party?'我们 · 参与组合推荐':'队友 · 不参与组合推荐'}"`;
  const dot='<span class="scope-check" aria-hidden="true"></span>';
  return `<div class="companion-roster-row ${party?'in-scope':'out-of-scope'}" data-drop-role="${roleId}" data-local="${local}">
   ${compact?`<div class="companion-roster-top"><button class="companion-scope-toggle" data-action="toggle-party" ${toggleAttrs}>${dot}</button></div>`:''}
   <div class="companion-roster-hero roster-display" role="img" draggable="${!!slot.champion&&(!slot.publicIntent||owner!=='')}" data-drag-role="${roleId}" data-drag-owner="${owner}" data-role="${roleId}" ${slot.champion?`data-id="${e(slot.champion)}"`:''} aria-label="${identity}${party?' · 开黑成员':' · 队友'}${stateLabel}" title="${identity}${position}${stateLabel}">
    <span class="roster-portrait">${rosterPortrait(champion,'sm')}${roleIcon(slot.role,'roster-role-mark')}${state==='锁定'?`<span class="roster-lock" data-pick-state="锁定" title="英雄已锁定，可换位" aria-label="英雄已锁定">${icon('lock')}</span>`:''}</span>
    ${state&&state!=='锁定'?`<em class="companion-roster-state sr-only" data-pick-state="${state}">${state}</em>`:''}
    <span><b>${e(champion?.name||'尚未选定')}</b>${compact?'':`<small class="companion-roster-state sr-only">${role}${local?' · 你':''}</small>`}</span>
   </div>
   ${compact?'':`<div class="companion-roster-tools">${button('toggle-party',dot+`<span class="companion-roster-state sr-only">${party?'我们':'队友'}</span>`,'','quiet small',toggleAttrs)}${slot.champion&&!slot.publicIntent?button('move-slot','换位','','quiet small',`data-role="${roleId}"`):''}</div>`}
  </div>`;
 }).join('');
 return `<section data-ranked="${ranked}" class="companion-team-now ${compact?'companion-team-compact':''}" aria-label="全队当前选人"><div class="companion-roster">${rows}</div></section>`;
}

export function companionCandidateCaption(result,{title,line},communityBadge){
 const evidence=result.pairEvidence;
 const pairs=evidence?.pairs?.filter(pair=>Number.isSafeInteger(pair.games)&&pair.games>0)||[];
 let source={kind:'rules',label:'规则适配 · 非胜率'};
 if(result.catalogState?.stale)source={kind:'stale',label:'旧版参考'};
 else if(pairs.length)source={
  kind:evidence.current?'statistics':'stale',
  label:`OP.GG 同队 · ${pairs.length===1?`${pairs[0].games} 局`:`${pairs.length} 对样本`}${evidence.current?'':' · 含旧版'}`,
  title:[evidence.sourceLabel,evidence.patch,evidence.notice].filter(Boolean).join(' · ')
 };
 const badge=communityBadge||`<span class="candidate-source-badge" data-source-kind="${source.kind}"${source.title?` title="${e(source.title)}"`:''}>${e(source.label)}</span>`;
 const tactic=line||title||'确认技能与跟进距离';
 return {
  description:`${communityBadge?'社区组合':source.label}。 ${tactic}`,
  markup:`${badge}<span class="candidate-plan-label" title="${e(title&&title!==tactic?title+' · '+tactic:tactic)}">${e(tactic)}</span><span class="candidate-details-label">玩法${icon('chevron')}</span>`
 };
}

export function companionEligibilityView(eligibility){
 const content=pickEligibilityView(eligibility);
 return ['checked','manual'].includes(eligibility.status)?`<details class="companion-eligibility" data-companion-disclosure="eligibility"><summary>可选英雄与来源范围</summary>${content}</details>`:content;
}

export function companionTeamView({data,client,slots,known,generating,compact=false,chosen=false}){
 const byId=championIndex(data.champions).byId;
 const hero=id=>byId.get(id);
 return `<section class="companion-team-now ${compact?'companion-team-compact':''}" aria-label="全队当前选人"><div class="companion-section-head"><h3>当前阵容 · ${known} / 5</h3>${compact?button('companion-tab','调整','','quiet small','data-tab="team" aria-label="调整阵容位置与开黑成员"'):button('recommend',generating?'搭配中…':chosen?'换一套':'推荐阵容','spark',`${chosen?'quiet':'primary'} small`,generating?'disabled':'')}</div><div class="companion-roster">${slots.map(s=>{const champ=hero(s.champion),champName=champ?.name,rName=roleName(s.role),local=Number.isInteger(s.clientCellId)&&s.clientCellId===client.session?.localPlayerCellId;return `<div class="companion-roster-row" data-drop-role="${s.role}" data-local="${local}"><button class="companion-roster-hero" draggable="${!!s.champion}" data-drag-role="${s.role}" data-action="${s.champion?'companion-roster-plan':'pick-slot'}" data-role="${s.role}" ${s.champion?`data-id="${e(s.champion)}"`:''} aria-label="${rName} · ${e(champName||'选择英雄')}${local?' · 你':''}${s.party?' · 开黑成员':' · 队友'}" title="${rName} · ${e(champName||'选择英雄')}${s.party?' · 开黑成员':' · 队友'}${s.automaticPosition?' · 暂排':s.manualPosition?' · 手动':''}">${portrait(champ,'sm')}<span><b>${e(champName||'等待选择')}</b><small>${rName}${s.automaticPosition?' · 暂排':s.manualPosition?' · 手动':''}${local?' · 你':''}</small></span></button>${compact?'':`<div class="companion-roster-tools">${button('toggle-party',s.party?'我们':'队友','','quiet small',`data-role="${s.role}" aria-pressed="${s.party}" title="${s.party?'已标记为开黑成员，点击取消标记':'点击标记为开黑成员'}"`)}${s.champion?button('move-slot','换位','','quiet small',`data-role="${s.role}" aria-label="调整${e(champName)}的位置"`):''}</div>`}</div>`;}).join('')}</div>${compact?'':`<small class="companion-team-hint">${client.party?.status==='known'?`已识别开黑成员${client.party.unmatched?' · 部分需手动标记':''}`:'可点“我们”标记开黑成员'} · 拖动或点换位</small>`}</section>`;
}

export function companionChosenViews({data,client,activePlan,own,ownRole,heroAction,preparationStatus,pending=false}){
 const byId=championIndex(data.champions).byId;
 const hero=id=>byId.get(id);
 const member=activePlan?.members.find(m=>m.champion===own?.id)||activePlan?.members.find(m=>m.role===ownRole)||(own?{champion:own.id,role:ownRole}:null);
 const duty=m=>activePlan?.ordered?.find(p=>p.champion===m?.champion&&p.role===m?.role)?.job;
 if(!activePlan&&!member)return {lead:'',details:''};
 const action=member&&heroAction(member.champion,member.role),ownAction=duty(member),locked=hasCompletedPickForCell(client.session?.actions,client.session?.localPlayerCellId);
 const status=preparationStatus?.complete?(pending?'预选配置已完成 · 尚未选定，请在客户端确认英雄':''):preparationStatus?.message||(pending?'当前为预选意向 · 尚未选定':'');
 const lead=`<section class="companion-next-action" aria-label="我的下一步"><div class="companion-next-heading"><b>${e(activePlan?.name||'本局默认配置')}</b>${activePlan?button('companion-jump','配合详情','','quiet small','data-section="chosen-play"'):''}</div>${ownAction?`<p><b>现在先做：</b>${e(memberActionSummary(ownAction))}</p>`:''}${member?`<div class="companion-next-controls">${button(activePlan?.members.some(m=>m.champion===member.champion&&m.role===member.role)?'active-hero-prepare':'companion-roster-plan',`${e(hero(member.champion)?.name)} · ${e(action.label)}`,'check',`${action.prepare?'primary':'quiet'} small`,`data-id="${e(member.champion)}" data-role="${e(member.role)}"`)}<small>${preparationStatus?.complete?'配置已完成 · 请在客户端核对':locked?'英雄已锁定，可调整配置':'锁定由你在客户端确认'}</small></div>`:'<p>点击全队概览中的英雄查看方案，先确认自己的位置。</p>'}${status?`<p class="companion-preparation-status" role="status">${e(status)}</p>`:''}</section>`;
 const details=activePlan?`<details class="companion-chosen" data-companion-disclosure="chosen-play" data-companion-section="chosen-play" aria-label="已采用组合"><summary>配合窗口、分工与停止条件</summary><p>${e(activePlan.plan||activePlan.why)}</p><p>行动窗口：${e(activePlan.window)}</p><p class="companion-caution">${e(activePlan.caution)}</p><div class="companion-members">${activePlan.members.map(m=>{const c=hero(m.champion);return `<button class="companion-hero" data-action="active-hero-prepare" data-id="${e(m.champion)}" data-role="${e(m.role)}">${portrait(c,'sm')}<span>${e(c?.name)}<small>${roleName(m.role)} · ${e(heroAction(m.champion,m.role).label)}</small></span></button>`;}).join('')}</div>${activePlan.members.map(m=>`<p><b>${e(hero(m.champion)?.name)}</b> · ${e(duty(m)||'按组合分工，确认技能和距离后一起行动。')}</p>`).join('')}</details>`:'';
 return {lead,details};
}

export function companionRankingContext({data,client,slots,activePlan,own,ownRole,heroAction,preparationStatus,pending=false}){
 const byId=championIndex(data.champions).byId;
 const hero=id=>byId.get(id);
 const member=activePlan?.members.find(m=>m.champion===own?.id)||activePlan?.members.find(m=>m.role===ownRole)||(own?{champion:own.id,role:ownRole}:null);
 const action=member&&heroAction(member.champion,member.role),fromPlan=member&&activePlan?.members.some(m=>m.champion===member.champion&&m.role===member.role);
 const next=member?button(fromPlan?'active-hero-prepare':'companion-roster-plan',`${e(hero(member.champion)?.name)} · ${e(action.label)}`,'check',`${action.prepare?'primary':'quiet'} small`,`data-id="${e(member.champion)}" data-role="${e(member.role)}"`):'<span>先按队友已选和空缺位置选英雄</span>';
 const status=preparationStatus?.complete?(pending?'预选配置已完成 · 尚未选定，请在客户端确认英雄':'配置已完成 · 锁定仍由你确认'):preparationStatus?.message||(pending?'当前为预选意向 · 尚未选定':'');
 const duty=activePlan?.ordered?.find(m=>m.champion===member?.champion&&m.role===member?.role)?.job;
 return `<aside class="companion-ranking-context" aria-label="排行中的当前队伍与我的下一步"><div class="companion-ranking-next">${next}${button('companion-tab','阵容与配合','','quiet small','data-tab="recommend"')}</div>${duty?`<p class="companion-ranking-duty"><b>现在先做：</b>${e(memberActionSummary(duty))}</p>`:''}${status?`<p role="status">${e(status)}</p>`:''}<div class="companion-ranking-roster" aria-label="全队当前选人">${slots.map(s=>{const champ=hero(s.champion),champName=champ?.name,rName=roleName(s.role),local=Number.isInteger(s.clientCellId)&&s.clientCellId===client.session?.localPlayerCellId;return `<button data-action="${s.champion?'companion-roster-plan':'pick-slot'}" data-role="${s.role}" ${s.champion?`data-id="${e(s.champion)}"`:''} data-local="${local}" aria-label="${rName} · ${e(champName||'尚未选择')}${local?' · 你':''}" title="${rName} · ${e(champName||'尚未选择')}${local?' · 你':''}">${portrait(champ,'sm')}<span>${e(champName||rName)}<small>${rName}${local?' · 你':''}${s.manualPosition?' · 手动':s.automaticPosition?' · 暂排':''}</small></span></button>`;}).join('')}</div></aside>`;
}
