import {hexFavoriteIsCurrent} from './core/hex-acquisition.mjs';
import {hexConfigurationView} from './hex-configuration-view.mjs';
import {hexDraftView} from './hex-draft-view.mjs';
import {itemSetControls} from './item-sets-view.mjs';
import {roomBallotView,candidateBallotActions} from './room-ballot-view.mjs';
import {clientConnectionNotice,clientConnectionControl} from './client-connection-view.mjs';
import {lineupFit} from './core/room-ballot.mjs';
import {lineupFitView} from './lineup-fit-view.mjs';
import {communityCombinationBadge} from './community-combination-view.mjs';
import {recommendationDraft,companionRosterDraft,clientRecommendationDraft} from './core/draft-intents.mjs';
import {preparationEquipment} from './core/complete-gear.mjs';
import {pregameControls} from './pregame-controls-view.mjs';
import {rankedDraftPolicy} from './core/ranked-draft.mjs';
import {rankedEnemyRoster,rankedCurveReady,rankedCurveView,rankedCurveReplacesProposals,rankedCurveLink} from './ranked-draft-view.mjs';
import {rankedConfigurationAdviceView} from './ranked-configuration-view.mjs';
import {candidateRoster} from './core/candidate-roster.mjs';
import {resultCooperation} from './core/creative-plan.mjs';
import {subgroupNotice,reviewedPartySubgroups,reviewedSubgroupsSummary,reviewedSubgroupsNotice} from './subgroup-view.mjs';
import {candidateReferencePortrait,heroClickAffordance,heroSelectionHint} from './hero-selection-affordance.mjs';
import {pregamePhase,partyWithPregameIntents} from './core/pregame-intent.mjs';
import {memberActionSummary} from './cooperation-view.mjs';
import {companionHeroAction} from './core/companion-action.mjs';
import {clientPreparationPlan} from './client-preparation-view.mjs';
import {configurationChoices} from './core/configuration-choices.mjs';
import {companionPickIntent} from './core/companion-plan.mjs';
import {companionChosenViews} from './companion-draft-view.mjs';
import {phaseLabel} from './core/guide.mjs';
import {sidebarClock,sidebarRoomCount} from './core/sidebar-layout.mjs';
import {sourceStatisticsLabel} from './source-statistics-view.mjs';
import {stateRecoveryView} from './state-recovery-view.mjs';
import {localPickEligibility} from './core/pick-eligibility.mjs';
import {pickEligibilityView} from './pick-eligibility-view.mjs';
import {pairRefreshTargets,pairRefreshView} from './pair-refresh-view.mjs';
import {teamWindowsView} from './team-windows-view.mjs';
import {matchupPreparationView} from './matchup-preparation-view.mjs';
import {matchupPreparation} from './core/matchup-preparation.mjs';
import {heroCoach} from './core/hero-coach.mjs';
import {buildSourceControls} from './build-source-view.mjs';
import {heroCoachView} from './hero-coach-view.mjs';
import {duoPlayView} from './duo-play-view.mjs';
import {runeComparisonView} from './rune-comparison-view.mjs';
import {skillPlanCaption} from './skill-plan-view.mjs';
import {matchupTargetView} from './matchup-plan-view.mjs';
import {publicMatchupOpponent} from './core/matchup-plans.mjs';
import {attributePlanView,attributePriority} from './attribute-plan-view.mjs';
import {escape as e,portrait,rosterPortrait,asset,button,gameDescription,roleIcon,icon} from './ui.mjs';
import {ROLES,conventionalRole} from './core/rules.mjs';
import {SHARDS,validCurrentHexReference} from './core/builds.mjs';
import {configurationEvidenceView,sourceOpponentNotice} from './build-options-view.mjs';
import {scopeSlots,clientDraftStatus,CLIENT_POSITION_ROLES,manualPlayerSlot,publicClientGameId} from './core/draft.mjs';
import {analyzeTeam} from './core/recommend.mjs';
import {candidateSummary,candidateDetails,candidateDisclosureLabel,recommendationLoading,preferenceNoticeView,resultReviewedSubgroups} from './draft-result-view.mjs';
import {findSavedBuild} from './core/build-favorites.mjs';
const roleName=id=>ROLES.find(r=>r.id===id)?.name||'位置待确认';
const planKey=s=>[s.id,s.role,s.mode].join(':');

const sampleLabel=(o,source=o.source,scope='完整页')=>(source==='OP.GG'&&!(o.samples>0)?'OP.GG 来源参考 · ':'')+sourceStatisticsLabel(o,{source,scope});
const readOnlyActions=new Set(['companion-current','companion-tab','companion-jump','build-jump','close','back-result','link','reference-hero','build-partner','ranked-curve']);
export const readOnlyConfigurationAction=action=>readOnlyActions.has(action);
// Preserve all reference material and navigation, while native disabled
// controls make every configuration adjustment unavailable to the user.
export function readOnlyConfigurationMarkup(html){
 return html.replace(/<(button|select|input|textarea)\b[^>]*>/g,(tag,type)=>{
  const action=tag.match(/\bdata-action="([^"]+)"/)?.[1];
  return type==='button'&&readOnlyConfigurationAction(action)||/\sdisabled(?:\s|=|>)/.test(tag)?tag:tag.slice(0,-1)+' disabled aria-disabled="true">';
 });
}
function configurationIcons(build,data,runes,selection){
 const equipment=preparationEquipment(data,build,selection),perks=build.runePage?.selectedPerkIds||[];
 const itemTitle=item=>item.name+'\n'+gameDescription(item.description)+(Number.isFinite(item.gold?.total)?'\n'+item.gold.total+' 金':'');
 return `<div class="configuration-icons"><ol class="configuration-equipment" aria-label="装备顺序" ${build.bottomQuestPlan?'title="任务后七件计划 · 已选 3 / 3；正式下路任务后手动确认完成"':''}>${equipment.map(item=>`<li tabindex="0" data-item-id="${e(item.id)}" title="${e(itemTitle(item))}">${asset('item',item.id,item.name)}</li>`).join('')}</ol><div class="configuration-runes" aria-label="符文与碎片">${perks.map((id,index)=>{const rune=runes.get(id),name=rune?.name||SHARDS[id]||`碎片 #${id}`;return `<span tabindex="0" data-rune-id="${id}" title="${e(name+'\n'+gameDescription(rune?.longDesc||rune?.shortDesc||SHARDS[id]))}">${index<6?asset('rune',id,name):`<i class="configuration-shard" aria-label="${e(name)}">${id===5005?'↗':id===5007?'◷':id===5008?'◆':'◇'}</i>`}</span>`;}).join('')}</div><div class="configuration-tail"><div class="configuration-spells" aria-label="当前 D/F">${build.summoners.map((id,index)=>`<span tabindex="0" title="${e((data.spells[id]?.name||id)+'\n'+gameDescription(data.spells[id]?.description))}"><b>${index?'F':'D'}</b>${asset('spell',id,data.spells[id]?.name||id)}</span>`).join('')}</div><span class="configuration-skills" title="${e(build.skillOrder?'逐级加点 '+[...build.skillOrder].map((value,index)=>(index+1)+':'+value).join(' '):'按游戏内机制确认')}">${build.priority?`<span><small>主升</small> ${e(build.priority.split('').join(' › '))}</span>`:build.attributePlan?`<span><small>属性</small> ${e(attributePriority(build.attributePlan,build.dataPatch))}</span>`:''}${build.first?`<span><small>开局</small> ${e(build.first.split('').join(' → '))}</span>`:''}</span></div></div>`;
}
export function companionPlanView(data,plan,favorites=[],{surface='companion',itemSetStatuses=new Map(),pending=false,refreshing=false,error='',enemyIds=[],opponentId='',matchupStatus='',publicContext='',opponentRefresh={},clientControls='',dockedPreparationFingerprint='',rankedAdvice=null,heroStatistics=''}={}){
 if(!plan)return '<div class="companion-empty">选择英雄后查看配置</div>';
 const {build:b,selection:s}=plan,key=e(planKey(s)),runes=new Map(data.runes.flatMap(tree=>tree.slots.flatMap(slot=>slot.runes.map(rune=>[rune.id,rune]))));
 if(b.unavailable)return `<section class="companion-empty" data-configuration-unavailable><p>${e(b.configurationNote)}</p>${b.sharedEquipment?configurationIcons(b,data,runes,s):''}${button('update','更新资料','refresh','small')}<small>个人配置记录已保留。</small></section>`;
 const choices=configurationChoices(data,s,b),opponent=publicMatchupOpponent(data,enemyIds,opponentId);
 const row=(choice,index)=>`<section data-client-preparation-fingerprint="${e(clientPreparationPlan(data,choice)?.fingerprint||'')}" data-skill-id="${e(choice.build.selectedSkillId)}" data-skill-order="${e(choice.build.skillOrder)}" class="configuration-choice ${index===0?'configuration-current':''}" aria-label="${choice.build.sourceCoreChanged?(index===0?'当前调整后配置':'备选调整后配置'):(index===0?'当前完整配置':'备选完整配置')}"><header><div>${index===0?'<small>当前配置</small>':''}<b title="${e(choice.build.sourceNote)}">${e(choice.name)}</b>${choice.build.stale||choice.build.referenceStale?'<small class="configuration-stale" title="当前资料与配置来源版本不同">旧版参考</small>':''}${choice.build.sourceCoreChanged?'<small class="configuration-stale">来源核心已调整</small>':''}</div>${button('configuration-switch',index===0?'重新应用':'一键切换','','small',`data-config="${e(choice.id)}" data-plan="${key}" ${s.readOnly||pending?'disabled':''}`)}</header>${configurationIcons(choice.build,data,runes,choice.selection)}</section>`;
 const saved=!!findSavedBuild(favorites.filter(f=>hexFavoriteIsCurrent(data,f)),{...s,conditions:s.conditions||[],coreIndex:b.selectedCoreIndex||0,build:b});
 const warnings=[...(b.selectionWarnings||[]),...(b.stale?['机制配置待复核']:[])];
 const receiptInDock=dockedPreparationFingerprint&&clientPreparationPlan(data,plan)?.fingerprint===dockedPreparationFingerprint;
 const receipt=receiptInDock?'':clientControls.match(/<div class="client-preparation-result"[\s\S]*?<\/div>/)?.[0]||'';
 const html=`<div class="configuration-heading">${portrait(data.champions.find(hero=>hero.id===s.id),'sm')}<b>${e(data.champions.find(hero=>hero.id===s.id)?.name||s.id)}</b><label class="configuration-role">${roleIcon(s.role)}<select id="configuration-role" aria-label="配置分路" data-plan="${key}" ${s.readOnly||pending||s.mode!=='rift'?'disabled':''}>${ROLES.map(role=>`<option value="${role.id}" ${s.role===role.id?'selected':''}>${role.name}</option>`).join('')}</select></label>${s.readOnly?'<small>队友配置 · 只读</small>':''}</div><div class="configuration-choices">${choices.slice(0,3).map(row).join('')}${choices.length>3?`<details class="configuration-more" data-companion-disclosure="configuration-more"><summary>更多配置 <span>${choices.length-3}</span></summary>${choices.slice(3).map((choice,index)=>row(choice,index+3)).join('')}</details>`:''}</div>${heroStatistics}${rankedConfigurationAdviceView(rankedAdvice,data,s,{pending})}${refreshing||error?`<p class="companion-refresh-state" role="status">${refreshing?'正在更新配置':'更新未完成，保留当前配置'}</p>`:''}${receipt?`<details class="configuration-receipt" ${/data-step-status="failed"/.test(receipt)?'open':''}><summary>${/data-step-status="failed"/.test(receipt)?'配置未完成':'操作结果'}</summary>${receipt}</details>`:''}${b.combo?`<details class="companion-note" data-companion-disclosure="configuration-combo"><summary>配合玩法 · ${e(b.combo.title)}</summary><p>${e(b.combo.plan)}</p>${b.combo.ownJob?`<p>${e(b.combo.ownJob)}</p>`:''}${b.combo.steps?.length?`<ol>${b.combo.steps.map(step=>`<li>${e(step)}</li>`).join('')}</ol>`:''}${b.combo.window?`<p>${e(b.combo.window)}</p>`:''}${b.combo.play?duoPlayView(b.combo.play,{compact:true,currentPatch:data.patch}):''}</details>`:''}${s.mode==='rift'?`<details class="companion-section" data-companion-section="opponent" data-companion-disclosure="edit-opponent"><summary>对线与英雄提示</summary>${matchupTargetView(data,s,enemyIds,opponentId,{status:matchupStatus})}${matchupPreparationView(matchupPreparation({data,selection:s,enemyIds,targetId:opponent?.id,publicContext,build:b}),data,{compact:true,plan:planKey(s),refresh:opponentRefresh})}${heroCoachView(heroCoach({data,champion:s.id,role:s.role,priority:b.priority,enemyId:opponent?.id,combo:b.combo,stage:'opening'}))}</details>`:''}<details class="companion-source" data-companion-section="source" data-companion-disclosure="source"><summary>来源与版本</summary>${sourceOpponentNotice(b,data,{requested:s.sourceOpponent,plan:planKey(s)})}${s.mode==='rift'?buildSourceControls(data,{reference:b.reference,champion:s.id,role:s.role,refreshing,companion:true,plan:planKey(s)}):''}${b.referenceStale?`<p>基础资料 ${e(data.patch)} · ${e(b.rulesPatch)} 旧版本参考</p>`:''}<p>${e(b.sourceNote)}</p>${b.selectedRune?`<p>${e(sampleLabel(b.selectedRune))}</p>`:''}${b.reference?.core?.[b.selectedCoreIndex]?`<p>${e(sampleLabel(b.reference.core[b.selectedCoreIndex],b.reference.source||'OP.GG','原始核心路线'))}</p>`:''}${warnings.map(warning=>`<p>${e(warning)}</p>`).join('')}${configurationEvidenceView(b)}${b.reference?button('link','查看来源 ↗','','quiet small',`data-url="${e(b.reference.sourceUrl)}"`):''}</details><details class="companion-section" data-companion-disclosure="configuration-skills"><summary>加点详情</summary>${b.attributePlan?attributePlanView(b.attributePlan,data.patch):skillPlanCaption({...b.selectedSkill,order:b.skillOrder,champion:b.champion})}${b.skillMechanism?`<p>${e(b.skillMechanism)}</p>`:''}${b.skillOrder?`<p title="逐级加点">${[...b.skillOrder].map((value,index)=>(index+1)+'级 '+e(value)).join(' · ')}</p>`:''}</details><details class="companion-section" data-companion-disclosure="configuration-comparison"><summary>符文对比</summary>${b.runePage?runeComparisonView(b.runePage,b.runePage,data):''}${choices.slice(1,3).filter(choice=>choice.build.runePage).map(choice=>runeComparisonView(choice.build.runePage,b.runePage,data)).join('')}</details><details class="companion-section" data-companion-disclosure="configuration-actions"><summary>其他操作</summary>${itemSetControls(data.champions.find(hero=>hero.id===s.id),b,data,{view:surface,statuses:itemSetStatuses,readOnly:!!s.readOnly})}${surface==='build'?button('open-guide','本局指引','book','quiet small',s.readOnly?'disabled':'')+button('copy-build','复制配置','copy','quiet small'):''}</details><div class="companion-row-actions">${button('companion-favorite',saved?'已收藏 · 点击取消':'收藏当前搭配','star',`quiet small ${saved?'saved':''}`,`data-plan="${key}" aria-pressed="${saved}"`)}</div>`;
 return s.readOnly?readOnlyConfigurationMarkup(html):html;
}

export function companionView({data,client,reconnectDraft=null,hexRound=null,enemyRoles=[],displayedRoster=null,slots,unassigned,enemy=[],bans=[],scope,soloRole,partyRangeMode='auto',playerPosition=null,style,tab,results,ballotKeys=[],generating,error,preparation,plan=preparation,favorites=[],configurationStatus={},applied=false,guideAutoShow=true,appVersion='',preferences={},room=null,roomContent='',rankings='',activePlan=null,pairRefresh={},overlap,recovery,adoptedShare='',draftNotice='',preparationStatus=null,taskControls='',taskPlan=null,taskComparing=false,claimingPosition=false,showAllCandidates=false,preselection=null,connectionBusy=false}){
 if(client.mode?.id==='hex'||reconnectDraft)return hexCompanionView({data,client,reconnectDraft,slots,round:hexRound,tab,plan,favorites,configurationStatus,roomContent,preferences,connectionBusy});
 const ranked=rankedDraftPolicy(client).ranked,includePreselected=!ranked&&preferences.includePreselected===true;
 const hero=id=>data.champions.find(c=>c.id===id),analysis=analyzeTeam(slots,data.champions,{catalogStatus:data.catalogInfo?.status,patch:data.patch}),live=clientDraftStatus(client,slots,data.champions);
 const own=preparation?.own,b=preparation?.build;
 const heroAction=(id,role)=>companionHeroAction(client,hero(id),preferences.clickPrepare!==false);
 const assigned=CLIENT_POSITION_ROLES[String(client.session?.myTeam?.find(p=>p.cellId===client.session.localPlayerCellId)?.assignedPosition||'').toUpperCase()];
 const manual=manualPlayerSlot(slots,client.session?.localPlayerCellId);
 const intent=!own&&companionPickIntent(client,data.champions,slots,{scope,soloRole,playerPosition,catalogStatus:data.catalogInfo?.status,patch:data.patch});
 const pendingOwn=intent?{id:intent.selection.id,role:intent.selection.role,positionKnown:intent.positionKnown}:null,actionOwn=own||pendingOwn;
 const ownRole=pregamePhase(client.phase)?preselection?.role||'':manual?.role||(playerPosition?.cellId===client.session?.localPlayerCellId?playerPosition?.role:'')||assigned||soloRole||(actionOwn?.positionKnown?actionOwn.role:'');
 const party=ranked?client.party:partyWithPregameIntents(client.party,room,preselection);
 const visibleRoster=recommendationDraft(slots,client.connected?client.session:null,data.champions,{ownRole,party});
 const rosterDisplayed=displayedRoster||companionRosterDraft(slots,client.connected?client.session:null,data.champions,{ownRole,party});
 const availableResults=results.map((result,index)=>({result,index})).filter(({result})=>results.length===1||!activePlan?.id||result.creativePlan?.id!==activePlan.id);
 const candidates=availableResults.map(({result:r,index:i},rank)=>{
  const members=candidateRoster(r,visibleRoster,scope),combo=r.trio||r.duo||r.creativePlan?.curated;
  const summary=candidateSummary(r,data),fit=lineupFit(r.slots,visibleRoster,data.champions,{scope:r.scope||scope,soloRole:r.soloRole||r.targets?.[0],clientSession:client.connected?client.session:null,party,includePreselected,editableRoles:r.targets,patch:data.patch,catalogStatus:data.catalogInfo?.status,catalogSelectionId:r.communityCombinationId});
  const communityBadge=communityCombinationBadge(r,data);
  return `<article class="companion-candidate" data-result-index="${i}"><div class="candidate-row"><span class="candidate-rank">${rank+1}</span><div class="candidate-members" data-member-count="${members.length}">${members.map(s=>!s.champion?`<span class="candidate-member candidate-empty" aria-label="${roleName(s.role)}尚未公开">${rosterPortrait(null,'sm')}${roleIcon(s.role,'candidate-role-mark')}</span>`:s.referenceOnly?candidateReferencePortrait(s,hero(s.champion),{own:!!ownRole&&s.role===ownRole,roleLabel:roleName(s.role)}):`<button class="companion-hero candidate-member ${(r.targets||[]).includes(s.role)?'candidate-new':''}" data-own="${!!ownRole&&s.role===ownRole}" data-action="companion-preview" data-result-index="${i}" data-id="${e(s.champion)}" data-role="${e(s.role)}" ${combo?`data-combo="${e(combo.id)}"`:''} aria-label="${e(hero(s.champion)?.name)} · ${roleName(s.role)} · ${e(heroAction(s.champion,s.role).label)}" title="${e(hero(s.champion)?.name)} · ${roleName(s.role)} · ${e(heroAction(s.champion,s.role).label)}${conventionalRole(hero(s.champion),s.role)?'':' · 非常规位置'}">${portrait(hero(s.champion),'sm')}${heroClickAffordance(heroAction(s.champion,s.role))}${s.referenceOnly?'<small class="candidate-reference" title="预选英雄仅展示，未参与契合评分">预选</small>':''}${roleIcon(s.role,'candidate-role-mark')}${ownRole&&s.role===ownRole?'<span class="candidate-self">你</span>':''}${conventionalRole(hero(s.champion),s.role)?'':'<span class="candidate-unusual" title="非常规位置" aria-label="非常规位置">!</span>'}</button>`).join('')}</div>
   <div class="candidate-side"><div class="candidate-fit">${lineupFitView(fit,{disclosure:'candidate-fit-'+i,ranking:true,community:!!communityBadge,prominent:true})}${communityBadge}</div><div class="candidate-actions">${candidateBallotActions(room,ballotKeys[i],i)}</div></div>
  </div>${rank===0?preferenceNoticeView(r):''}${subgroupNotice(r.creativePlan?.archetype==='curated'?r.creativePlan:!resultCooperation(r)?r.trio||r.duo:null,r.slots,data,members)}${reviewedSubgroupsSummary(resultReviewedSubgroups(r,data),r.slots,data)}<details class="candidate-details" data-companion-disclosure="candidate-${i}"><summary aria-label="查看${e(r.title)}的详情">${candidateDisclosureLabel(r,data)}</summary>${candidateDetails(r,i,data)}${button('use-result','采用整套方案','','small',`data-index="${i}" aria-label="采用${e(r.title)}"`)}</details></article>`;
 }).join('');
 const recommendationOptions=`<details class="companion-recommend-options" data-companion-disclosure="recommend-options"><summary>来源与复核</summary>${pairRefreshView(data,pairRefreshTargets(slots,scope,soloRole),pairRefresh)}<div class="companion-tools">${button('hero-pool','英雄池','','quiet small')}${button('exclusions','排除英雄','','quiet small')}${button('combination-library','组合库','','quiet small')}</div></details>`;
 const noRange=['party','context'].includes(scope)&&!slots.some(slot=>slot.party);
 const recommendations=heroSelectionHint(client,preferences,results.some(result=>result.slots.some(slot=>slot.champion&&heroAction(slot.champion,slot.role).prepare)))+`<div class="companion-section-head"><h3>${scope==='context'?'全队阵容':scope==='solo'?'英雄候选':'组合候选'}</h3>${button(results.length?'reroll':'recommend',generating?'计算中…':results.length?'换一批':'推荐','refresh','quiet small',generating||noRange?'disabled':'')}</div><div class="companion-candidates" aria-label="可比较候选" aria-busy="${!!generating}">${candidates||(results.length?'':generating&&!noRange?recommendationLoading(scope==='solo'?1:slots.filter(s=>s.party).length):`<div class="companion-empty">${noRange?'勾选要参与推荐的位置':activePlan?'点“换一批”查看其他候选':'点“推荐”查看候选'}</div>`)}</div>`;
 const picks=(ids,label)=>`<section class="companion-section companion-public"><h3>${label}</h3><div class="companion-public-picks">${ids.length?ids.map(id=>`<span>${portrait(hero(id),'sm')}${e(hero(id)?.name)}</span>`).join(''):'<small>尚无公开信息</small>'}</div></section>`;
 const team=`${picks(enemy,'敌方公开已选')}${picks(bans,'公开禁选')}<div class="companion-roster">${slots.map(s=>`<div class="companion-roster-row">${rosterPortrait(hero(s.champion),'sm')}<span><b>${roleName(s.role)}</b><small>${e(hero(s.champion)?.name||'尚未安排')}</small></span>${s.champion?button('move-slot','换位','','quiet small',`data-role="${s.role}"`):''}${scope!=='solo'?button('toggle-party',s.party?'我们':'队友','','small',`data-role="${s.role}"`):''}</div>`).join('')}</div>${unassigned.length?`<h3>已选 · 位置待确认</h3><div class="unassigned">${unassigned.map(p=>button('assign-import',portrait(hero(p.champion),'sm')+e(hero(p.champion)?.name)+(p.local?' · 你':''),'','small',`data-id="${p.champion}"`)).join('')}</div>`:''}<section class="companion-section"><h3>我方覆盖 · 已安排 ${analysis.known} / 5</h3><div class="companion-coverage">${[['frontline','前排'],['engage','开团'],['peel','保护'],['sustain','持续输出'],['poke','消耗'],['aoe','范围伤害']].map(([k,label])=>`<div><span>${label}</span><b>${analysis.known?(analysis.traits[k]?'已有 '+analysis.traits[k]:'尚缺'):'待确认'}</b></div>`).join('')}</div>${analysis.warnings.map(w=>`<p class="companion-caution">${e(w)}</p>`).join('')}${analysis.known?`<p class="companion-hint">${e(analysis.curve.label)} · ${e(analysis.control)}</p>`:''}${teamWindowsView(analysis)}</section>`;

 const eligibility=localPickEligibility(client,slots,data.champions,{scope,soloRole,playerPosition});
 const eligibilityLabel=({checked:'本机可选范围已核对',manual:'尚未核对客户端可选英雄',partial:'本机可选范围部分核对',position:'可选英雄与分路',unknown:'尚未核对客户端可选英雄'})[eligibility.status]||'查看可选范围';
 const eligibilityInfo=`<details class="companion-eligibility-status" data-companion-disclosure="eligibility" data-eligibility="${e(eligibility.status)}"><summary><span role="status">${e(eligibilityLabel)}</span></summary>${pickEligibilityView(eligibility)}${manual&&assigned&&manual.role!==assigned?`<p class="companion-position-note">方案：${roleName(manual.role)} · 客户端分路：${roleName(assigned)}。任务权益按客户端分路。</p>`:''}${manual?button('position-auto','恢复客户端位置','','quiet small'):''}${!['checked','manual'].includes(eligibility.status)?button('sync','重新同步','','quiet small'):''}</details>`;
 const curvesReady=rankedCurveReady(client,data,{slots});
 const incoming=rankedCurveView(client,data,{slots,enemyRoles})+(rankedCurveReplacesProposals(client,data,{slots})?'':roomBallotView(room,visibleRoster,data.champions,{scope,soloRole:ownRole,clientSession:client.connected?client.session:null,party,includePreselected,patch:data.patch,catalogStatus:data.catalogInfo?.status,streamer:preferences.ongoing?.streamer===true}));
 const chosen=companionChosenViews({data,client,activePlan,own:actionOwn,ownRole,heroAction,preparationStatus,pending:!!pendingOwn});
 const compact=preferences.compactTeam!==false;
 const rosterState=slot=>{
  if(!slot.champion)return '';
  const champion=hero(slot.champion),team=client.connected?client.session?.myTeam||[]:[];
  const player=champion&&team.find(p=>(!Number.isInteger(slot.clientCellId)||p.cellId===slot.clientCellId)&&(Number(p.championId)===champion.key||!p.championId&&Number(p.championPickIntent)===champion.key));
  if(!player)return '方案';
  if(Number(player.championId)!==champion.key)return '预选';
  const locked=player.pickState==='locked'||(client.session?.actions||[]).flat().some(action=>action.type==='pick'&&action.actorCellId===player.cellId&&action.completed===true&&(!action.championId||Number(action.championId)===champion.key));
  return locked?'锁定':'已选';
 };
 const roster=`<section data-ranked="${ranked}" class="companion-team-now ${compact?'companion-team-compact':''}" aria-label="全队当前选人"><div class="companion-roster">${rosterDisplayed.map(s=>{const local=Number.isInteger(s.clientCellId)&&s.clientCellId===client.session?.localPlayerCellId;const state=rosterState(s);return `<div class="companion-roster-row ${s.party?'in-scope':'out-of-scope'}" data-drop-role="${e(s.role)}" data-local="${local}">${compact?`<div class="companion-roster-top"><button class="companion-scope-toggle" data-action="toggle-party" data-role="${e(s.role)}" aria-pressed="${!!s.party}" aria-label="${roleName(s.role)}${s.party?'计入我们，点击移出':'队友，点击计入我们'}" title="${s.party?'我们 · 参与组合推荐':'队友 · 不参与组合推荐'}"><span class="scope-check" aria-hidden="true"></span></button></div>`:''}<div class="companion-roster-hero roster-display" role="img" draggable="${!!s.champion&&(!s.publicIntent||Number.isInteger(s.clientCellId))}" data-drag-role="${e(s.role)}" data-drag-owner="${Number.isInteger(s.clientCellId)?s.clientCellId:''}" data-role="${e(s.role)}" ${s.champion?`data-id="${e(s.champion)}"`:''} aria-label="${roleName(s.role)} · ${e(hero(s.champion)?.name||'尚未选定')}${local?' · 你':''}${s.party?' · 开黑成员':' · 队友'}${state?' · '+state:''}" title="${roleName(s.role)} · ${e(hero(s.champion)?.name||'尚未选定')}${local?' · 你':''}${s.automaticPosition?' · 暂排':s.manualPosition?' · 手动':''}${state?' · '+state:''}"><span class="roster-portrait">${rosterPortrait(hero(s.champion),'sm')}${roleIcon(s.role,'roster-role-mark')}${state==='锁定'?`<span class="roster-lock" data-pick-state="锁定" title="英雄已锁定，可换位" aria-label="英雄已锁定">${icon('lock')}</span>`:''}</span>${state&&state!=='锁定'?`<em class="companion-roster-state ${state==='方案'?'sr-only':''}" data-pick-state="${state}">${state}</em>`:''}<span><b>${e(hero(s.champion)?.name||'尚未选定')}</b>${compact?'':`<small>${roleName(s.role)}${local?' · 你':''}</small>`}</span></div>${compact?'':`<div class="companion-roster-tools">${button('toggle-party',s.party?'我们':'队友','','quiet small',`data-role="${e(s.role)}" aria-pressed="${!!s.party}"`)}${s.champion&&!s.publicIntent?button('move-slot','换位','','quiet small',`data-role="${e(s.role)}"`):''}</div>`}</div>`;}).join('')}</div></section>`;
 const inChampSelect=client.connected&&client.phase==='ChampSelect';
 const dockReceipt=inChampSelect&&client.mode?.id==='rift'&&taskControls;
 const dockedPreparationFingerprint=tab==='plan'&&dockReceipt?clientPreparationPlan(data,taskPlan)?.fingerprint:'';
 const nextAction=taskControls&&(taskPlan?.selection||actionOwn)?(dockReceipt?'':taskControls):actionOwn||activePlan?.members.some(m=>m.role===ownRole)?chosen.lead:'';
 const visibleAction=['recommend','room'].includes(tab)?'':nextAction;
 const persistent=['room','plan'].includes(tab)||curvesReady?'':roster+rankedEnemyRoster(client,data,enemyRoles)+pregameControls({scope,style,partyRangeMode,ranked,busy:!!configurationStatus.pending,includePreselected,ownRole,slots,room,party,preselection,preselectionHero:preselection?.champion?portrait(hero(preselection.champion),'sm'):'',compact:true,moreLabel:'选项',moreContent:eligibilityInfo+recommendationOptions})+visibleAction;
 const adopted=activePlan?`<div class="companion-adopted-row"><span title="${e(activePlan.name)}">已采用 · ${e(activePlan.name)}</span>${button(client.connected&&client.phase==='ChampSelect'?'task-compare':taskComparing?'task-return':'task-compare',client.connected&&client.phase==='ChampSelect'?'重新搭配':taskComparing?'返回方案':'换一套','','quiet small')}</div>`:'';
 const duty=activePlan?.stagePlan?.opening?.memberJobs.find(m=>m.role===taskPlan?.selection.role&&m.champion===taskPlan?.selection.id)?.job||activePlan?.ordered?.find(m=>m.role===taskPlan?.selection.role&&m.champion===taskPlan?.selection.id)?.job;
 const displayedCurated=activePlan?.archetype==='curated'&&(tab!=='plan'||plan?.build?.combo?.id===activePlan.id)?activePlan.curated?.id:'';
 // During champion select canonical slots may hold an unfinished championId
 // without publicIntent. A disconnected or missing session cannot confirm it.
 const evidenceSlots=client.phase==='ChampSelect'?(client.connected&&live.age!==null&&!live.stale&&Array.isArray(client.session?.myTeam)?clientRecommendationDraft(slots,client.session,data.champions).slots:[]):slots;
 const adoptedGroups=activePlan&&activePlan.members.every(m=>slots.some(s=>!s.publicIntent&&s.role===m.role&&s.champion===m.champion))?reviewedPartySubgroups(evidenceSlots,data,{scope,excludeId:displayedCurated||''}):[];
 const adoptedEvidence=adoptedGroups.length?`<details class="companion-note" data-companion-disclosure="adopted-subgroups"><summary>组合依据 · ${adoptedGroups.length} 套</summary>${reviewedSubgroupsNotice(adoptedGroups,evidenceSlots,data)}</details>`:'';
 const showingAdoptedCandidate=!curvesReady&&client.connected&&client.phase==='ChampSelect'&&results.length===1&&results[0]?.creativePlan?.id===activePlan?.id&&!!activePlan;
 const selection=(!taskComparing&&!showingAdoptedCandidate?adoptedEvidence:'')+incoming+(curvesReady?`<details class="curve-roster-details" data-companion-disclosure="curve-roster"><summary>阵容信息</summary>${roster}${rankedEnemyRoster(client,data,enemyRoles)}</details>`:activePlan&&!taskComparing&&!(client.connected&&client.phase==='ChampSelect')?chosen.details:recommendations);
 const footer=`<footer class="companion-footer"><div class="companion-footer-line"><span class="companion-client-state" role="status">${clientConnectionControl(client,connectionBusy)}</span>${data.version?`<span class="companion-data-version" title="资料 ${e(data.version)}">资料 ${e(data.version)}</span>`:''}</div></footer>`;
 const persistentContent=persistent+(['plan','room'].includes(tab)||curvesReady?'':adopted);
 const persistentView=tab==='rankings'?`<details class="companion-ranking-context" data-companion-disclosure="ranking-draft"><summary><span>本局选人</span><small>${e(hero(actionOwn?.id)?.name||'五路阵容')}${icon('chevron')}</small></summary><div>${persistentContent}${incoming}</div></details>`:persistentContent;
 const extraTabs=[['team','阵容详情'],['rankings','各路排行']];
 const tabLabel=extraTabs.find(([id])=>id===tab)?.[1];
 const moreLabel=tabLabel?`更多操作 · 当前：${tabLabel}`:'更多操作';
 const menu=`<details class="companion-header-menu" data-companion-disclosure="navigation">
  <summary class="companion-header-icon" aria-label="${moreLabel}" title="${moreLabel}"><span aria-hidden="true">⋯</span></summary>
  <div class="companion-menu-panel">
   <div role="group" aria-label="本局"><span aria-hidden="true">本局</span>
    ${own?button('guide-current','本局指引','book','quiet small'):''}
    ${own&&b?.runePage?button('my-runes',applied?'重新应用符文':'单独替换符文','check','small',`data-id="${e(own.id)}" ${inChampSelect&&preparation?.positionKnown!==false?'':'disabled'}`):''}
    ${button('guide-auto-show',guideAutoShow?'关闭自动指引':'开启自动指引','','quiet small')}
    ${button('sync','同步客户端','','quiet small')}
   </div>
   <div role="group" aria-label="查看"><span aria-hidden="true">查看</span>
    ${extraTabs.map(([id,label])=>button('companion-tab',label,'',tab===id?'active':'',`data-tab="${id}" aria-pressed="${tab===id}"${tab===id?' aria-current="page"':''}`)).join('')}
    ${button('window-info','窗口资料','','quiet small')}
   </div>
   <div role="group" aria-label="侧栏"><span aria-hidden="true">侧栏</span>
    ${button('theme-open','配色','','quiet small')}
    ${button('player-flow-settings','选人与侧栏设置','settings','quiet small')}
    ${button('window-fold','收起侧栏','','quiet small')}
   </div>
  </div>
 </details>`;
 const header=`<header class="companion-topbar">
  <img class="companion-brand" src="../assets/icon.svg" alt="" />
  <span class="companion-phase" data-state="${inChampSelect?'champ':client.connected?'connected':'offline'}">${e(inChampSelect?'选人中':phaseLabel(client.connected?client.phase:'Offline'))}${inChampSelect?`<strong data-client-countdown-short="">${sidebarClock(live.remaining)}</strong>`:''}</span>
  ${client.mode?.label?`<span class="companion-queue" title="${e(client.mode.label)}">${e(client.mode.label)}</span>`:''}
  <div class="companion-header-actions">
   ${button('companion-full','','panel','quiet icon-only companion-header-icon','aria-label="完整助手" title="完整助手"')}
   ${button('window-fold','','collapse','quiet icon-only companion-header-icon','aria-label="收起侧栏" title="收起侧栏"')}
   ${menu}
  </div>
 </header>`;
 const count=sidebarRoomCount(room);
 const tabs=`<nav class="companion-tabs" aria-label="选人侧栏"><div class="companion-segments">${[['recommend','选阵容','阵容'],['plan','我的配置','配置'],['room','开黑房间','房间']].map(([id,label,short])=>{
  const members=id==='room'&&count!==null;
  const text=`<span class="sidebar-label-long">${label}</span><span class="sidebar-label-short">${short}</span>${members?`<span class="companion-room-count" aria-hidden="true">${count}</span>`:''}`;
  return button('companion-tab',text,'',tab===id?'active':'',`data-tab="${id}" aria-pressed="${tab===id}" aria-label="${label}${members?` · ${count} 人`:''}"${tab===id?' aria-current="page"':''}`);
 }).join('')}</div></nav>`;
 return `<div class="companion-shell sidebar-focused recommendation-ui companion-v2" data-eligibility="${e(eligibility.status)}" data-tab="${e(tab)}" data-client-phase="${e(client.phase||'')}" data-client-game="${e(publicClientGameId(client)||'')}" data-plan-preview="${!!plan?.preview}" data-client-position="${!!assigned}">${header}${clientConnectionNotice(client,preferences,connectionBusy,{compact:true})}${tabs}<div class="companion-persistent">${persistentView}</div><main class="companion-content" id="main">${stateRecoveryView(recovery)}${draftNotice?`<p class="callout warning" role="status">${e(draftNotice)}</p>`:''}${error?`<p class="callout warning" role="status">${e(error)}</p>`:''}${tab==='room'?roomContent:tab==='rankings'?rankings:tab==='plan'?adoptedEvidence+rankedCurveLink(client,data,{companion:true,slots,enemyRoles})+companionPlanView(data,plan,favorites,{...configurationStatus,dockedPreparationFingerprint})+eligibilityInfo:tab==='team'?team:selection}</main>${dockReceipt?`<aside class="companion-preparation-dock" aria-label="本局准备">${dockReceipt}</aside>`:''}${footer}</div>`;
}




function hexCompanionView({data,client,reconnectDraft,slots,round,tab,plan,favorites,configurationStatus,roomContent,preferences,connectionBusy}){
 const hero=data.champions.find(c=>c.id===round?.hero),boundPlan=plan?.selection.mode==='hex'&&plan.selection.id===hero?.id?plan:null;
 let workbench='';
 if(tab==='plan'){
  const canSelect=client.connected&&client.phase==='ChampSelect'&&client.mode?.id==='hex'&&
   client.session?.myTeam?.find(p=>p.cellId===client.session.localPlayerCellId)?.championId===hero?.key;
  const sourceReference=hexSourceReferenceView(data,hero,boundPlan,configurationStatus.pending,canSelect);
  workbench=hexConfigurationView({data,hero,round,plan:boundPlan,sourceReference});
 }
 const draft=tab==='recommend'?hexDraftView({data,client:reconnectDraft||client,slots,clickPrepare:!reconnectDraft&&preferences.clickPrepare!==false,readOnly:!!reconnectDraft}):'';
 return `<div class="companion-shell sidebar-focused recommendation-ui hex-companion" data-tab="${e(tab)}" data-config-hero="${e(hero?.id||'')}" data-client-phase="${e(client.phase||'')}" data-client-game="${e(publicClientGameId(client)||'')}">${clientConnectionNotice(client,preferences,connectionBusy,{compact:true})}<nav class="companion-tabs" aria-label="海克斯侧栏">${[['recommend','我的阵容'],['plan','我的配置'],['room','开黑房间']].map(([id,label])=>button('companion-tab',label,'',tab===id?'active':'',`data-tab="${id}" aria-pressed="${tab===id}"`)).join('')}<details class="companion-navigation-more"><summary>更多</summary><div>${button('theme-open','配色','','quiet small')}${button('window-fold','收起侧栏','','quiet small')}</div></details></nav><main class="companion-content" id="main">${tab==='room'?roomContent:tab==='plan'?workbench+(boundPlan?'<details class="hex-config-details"><summary>完整配置与加点</summary>'+companionPlanView(data,boundPlan,favorites,configurationStatus)+'</details>':''):draft}</main><footer class="companion-footer"><span class="companion-client-state" role="status">${clientConnectionControl(client,connectionBusy)}</span></footer></div>`;
}

export function hexSourceReferenceView(data,hero,plan,pending=false,canSelect=false){
 if(!hero||plan?.selection?.id!==hero.id||plan.selection.mode!=='hex'||plan.build?.mode!=='hex'||!validCurrentHexReference(plan.build.reference,hero,data))return '';
 const s=plan.selection,seen=new Set(),choices=[];
 for(const choice of configurationChoices(data,s,plan.build)){
  const build=choice.build;
  if(!validCurrentHexReference(build.reference,hero,data)||build.sharedEquipment||build.loadoutId!=='default'||build.sourceCoreChanged||build.adapted)continue;
  const items=preparationEquipment(data,build,choice.selection),gear=JSON.stringify(items.map(item=>String(item.id)));
  if(!items.length||seen.has(gear))continue;
  seen.add(gear);choices.push({...choice,items});
 }
 if(!choices.length)return '';
 const key=e(planKey(s)),readonly=s.readOnly===true||!canSelect;
 const row=(choice,index)=>{
  const current=choice.id==='current',label=`${index+1} · ${choice.name}`;
  return `<section class="configuration-choice hex-source-choice ${current?'is-current':''}" data-source-config="${e(choice.id)}" aria-label="${e(label)}"><div class="hex-source-line"><span class="hex-source-marker" title="${e(label)}">${current?'当前':index+1}</span><ol class="configuration-equipment" aria-label="出装顺序">${choice.items.map(item=>`<li tabindex="0" data-item-id="${e(item.id)}" title="${e(item.name)}">${asset('item',item.id,item.name)}</li>`).join('')}</ol>${choice.build.priority?`<span class="hex-source-skills" title="参考加点">${e(choice.build.priority.split('').join(' › '))}</span>`:''}${current?'':button('configuration-switch','选择','','quiet small',`data-config="${e(choice.id)}" data-plan="${key}" aria-label="选择${e(label)}" ${readonly||pending?'disabled':''}`)}</div></section>`;
 };
 const html=`<section class="hex-source-reference" aria-label="当版来源出装参考"><small class="hex-source-meta" title="${e(plan.build.reference.sourceUrl)}">OP.GG · 全球海克斯 · ${e(data.patch)}${readonly?' · 只读':''}</small>${choices.slice(0,3).map(row).join('')}${choices.length>3?`<details class="hex-source-more" data-companion-disclosure="hex-source-${key}"><summary>更多出装 · ${choices.length-3}</summary>${choices.slice(3).map((choice,index)=>row(choice,index+3)).join('')}</details>`:''}</section>`;
 return s.readOnly?readOnlyConfigurationMarkup(html):html;
}
