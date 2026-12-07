import {sourceStatisticsLabel} from './source-statistics-view.mjs';
import {attributePlanView} from './attribute-plan-view.mjs';
import {escape as e,button} from './ui.mjs';
import {featuredRuneOptions} from './core/builds.mjs';
import {championIndex} from './core/client-dictionary.mjs';
import {runeComparisonView} from './rune-comparison-view.mjs';
import {runeEditorView} from './rune-editor-view.mjs';
import {skillEditorView} from './skill-editor-view.mjs';
import {skillPlanCaption} from './skill-plan-view.mjs';
import {buildSourceLabel} from './core/build-source.mjs';

const numberFmt=new Intl.NumberFormat();

export function sourceOpponentNotice(build,data,{requested=build.sourceOpponent,plan=''}={}){
 if(!requested||build.mode!=='rift')return '';
 const name=championIndex(data.champions).byId.get(requested)?.name||requested;
 return `<div class="callout source-opponent-scope" data-source-opponent="${e(requested)}"><b>来源筛选 · 对 ${e(name)}</b><p>${build.sourceOpponent?`${e(buildSourceLabel(data.buildSource))} · ${e(build.rulesPatch)}。这是已选择的配置参考；本局对手仍以公开选人和你的确认为准。`:'当前筛选没有有效缓存，暂展示普通位置配置；原选择保留。'}</p>${button('source-opponent-reset','恢复普通同位置来源','','quiet small',`data-plan="${e(plan)}"`)}</div>`;
}
export function gearSelector(build,kind,{companion=false,plan=''}={}){
 const start=kind==='start',options=start?build.startOptions:build.bootsOptions,selected=start?build.selectedStartId:build.selectedBootsId;
 if(build.mode!=='rift'||!options?.length)return '';
 const action=companion?`companion-${kind}`:`build-${kind}`,label=start?'出门装备备选':'鞋子备选';
 const control=(id,title,active)=>button(action,`${active?'已选 · ':''}${title}`,'',`small ${active?'active':''}`,`data-id="${e(id)}" ${companion?`data-plan="${e(plan)}"`:''} aria-pressed="${active}"`);
 const names=row=>{const counts=new Map();for(const item of row.items){const old=counts.get(item.id);if(old)old.count++;else counts.set(item.id,{item,count:1});}return [...counts.values()].map(({item,count})=>item.name+(count>1?' × '+count:'')+(item.purchaseBase?`（购买${item.purchaseBase.name}后升级）`:'')).join(' / ');};
 return `<details class="more-builds gear-choices" ${companion?`data-companion-disclosure="${kind}"`:''}><summary>${label} · ${selected?'已自选':'使用默认'}</summary><p class="bottom-note">${start?'只列当前峡谷 500 金以内的合法出门购买，辅助任务装另行自动给予。':'自选鞋子会保留；恢复默认后，再按实际对线条件调整。'} 各项为独立来源样本，不代表整套配置的联合胜率。</p><div class="chips">${control('','恢复默认',!selected)}${options.map(o=>control(o.id,`${e(names(o))} · ${o.cost} 金 · ${o.source==='OP.GG'?`OP.GG ${e(o.patch)}${o.samples?' · '+numberFmt.format(o.samples)+' 场':''}`:'机制配置'}`,o.id===selected)).join('')}</div></details>`;
}
export function bottomQuestPlanControl(build,{companion=false,plan=''}={}){
 if(build.mode!=='rift'||build.role!=='bottom')return '';
 return `<div class="bottom-quest-plan">${button(companion?'companion-quest-plan':'build-quest-plan',build.bottomQuestPlan?'任务后七件计划 · 已开启':'规划下路任务后第七件','','small',`aria-pressed="${!!build.bottomQuestPlan}" ${companion?`data-plan="${e(plan)}"`:''}`)}<p class="bottom-note">仅用于正式下路任务将鞋移入任务位后的计划；本局指引需手动确认完成，才会推荐第七件。关闭会移出第三件后期备选。</p></div>`;
}
export function laterItemSelector(build,{companion=false,plan=''}={}){
 if(!build.laterOptions?.length&&!build.unavailableLaterOptions?.length)return '';
 const selectedSet=new Set(build.selectedLaterIds);
 const choices=build.laterOptions.map(row=>{const item=row.items[0],active=selectedSet.has(Number(item.id));return button(companion?'companion-later':'build-later',`${active?'已选 · ':''}${row.fitsRoute?'':'其他玩法 · '}${e(item.name)}${row.samples>0?' · '+numberFmt.format(row.samples)+' 场':''}`,'',`small ${active?'active':''}`,`data-id="${item.id}" ${companion?`data-plan="${e(plan)}"`:''} aria-pressed="${active}"`);});
 return `<details class="more-builds" ${companion?'data-companion-disclosure="later"':''}><summary>后期装备备选 · 手动已选 ${build.selectedLaterIds.length+(build.unavailableLaterOptions?.length||0)} / ${build.maxLaterItems}${build.unavailableLaterOptions?.length?` · ${build.unavailableLaterOptions.length} 项待核对`:""}</summary><p class="bottom-note">OP.GG 后期装备单独统计，并非所选核心的固定整套装备。完整路线会先补入兼容的后续默认参考；这里手动选择可替换这些默认后期项，并同步装备集、共享和指引。其他玩法另行标注，整套没有联合统计。</p><div class="chips">${choices.slice(0,12).join('')}</div>${choices.length>12?`<details class="more-builds" ${companion?'data-companion-disclosure="later-more"':''}><summary>更多合法来源备选 · ${choices.length-12} 件</summary><div class="chips">${choices.slice(12).join('')}</div></details>`:''}${build.unavailableLaterOptions?.length?`<p class="bottom-note">原选择暂不适用于当前来源或路线，保留选择并暂停购买；可逐项取消。</p><div class="chips">${build.unavailableLaterOptions.map(o=>button(companion?'companion-later':'build-later',`取消原选择 · ${e(o.name)}`,'','small',`data-id="${e(o.id)}" ${companion?`data-plan="${e(plan)}"`:''}`)).join('')}</div>`:''}</details>`;
}
export function comboSourceLinks(sources=[]){
 return sources.map(s=>`<div class="combo-source-link">${button('link',`${e(s.name)} ↗`,'link','quiet small',`data-url="${e(s.url)}"`)}<small>${e(s.kind||'玩法来源')}${s.checkedAt?' · 核对 '+e(s.checkedAt):''}</small></div>`).join('');
}
export function configurationEvidenceView(build){
 return build.configurationSources?.length?`<details class="more-builds configuration-evidence"><summary>本配置的整理依据${build.configurationTextPatch?' · '+e(build.configurationTextPatch):''}${build.configurationTextDate?' · '+e(build.configurationTextDate):''}</summary><p class="bottom-note">装备与符文效果以游戏内为准；不代表组合胜率。</p>${comboSourceLinks(build.configurationSources)}</details>`:'';
}
export function sharedEquipmentReset(build,{companion=false,plan=''}={}){
 return build.sharedEquipment?`<div class="callout"><b>当前采用队友出装</b><p>恢复本机出装后可重新选择装备；符文、加点和 D/F 保留。</p>${button(companion?'companion-shared-reset':'build-shared-reset','恢复本机出装','','small',companion?`data-plan="${e(plan)}"`:'')}</div>`:'';
}
export function loadoutSelector(build,data){
 if(build.mode!=='rift')return '';
 const byId=data?.champions?championIndex(data.champions).byId:null;
 return `${sharedEquipmentReset(build)}${build.combo?`<section class="detail-section combo-config" data-build-section="loadout"><h3>${e(build.combo.title)}</h3><p>${e(build.combo.plan)}</p><p class="bottom-note">${e(build.combo.risk)}</p>${build.combo.origin==='creative'?`<p><b>你的职责：</b>${e(build.combo.ownJob)}</p><p><b>${['cooperation','shared'].includes(build.combo.creativePlan?.archetype)?'成立条件':'行动窗口'}：</b>${e(build.combo.window)}</p><ol class="play-steps">${build.combo.steps.map(s=>`<li>${e(s)}</li>`).join('')}</ol><p class="bottom-note">${build.combo.creativePlan?.archetype==='curated'?'原保存的整理套路':build.combo.creativePlan?.archetype==='shared'?'共同分工说明':build.combo.creativePlan?.archetype==='cooperation'?'机制搭配说明':'创意机制说明'} · ${e(build.combo.patch)} · 保存资料 ${e(build.combo.dataVersion)} · 未经对局验证</p>`:''}<span class="badge">${build.combo.origin==='creative'&&build.combo.creativePlan?.archetype!=='curated'?(build.loadoutId==='default'?'同位置常用配置 · 未验证组合适配':build.loadoutId===build.combo.preferred?'当前主线的三人专用配置 · 未经四五人对局验证':'主动选择的专用配置 · 未验证组合适配'):build.loadoutId===build.combo.preferred?'使用组合建议配置':'当前为自选配置'}</span> ${build.combo.members?.length?build.combo.members.map(m=>button('build-partner',`查看${e(byId?.get(m.champion)?.name||m.champion)}配置`,'arrow','quiet small',`data-combo="${e(build.combo.id)}" data-id="${e(m.champion)}" data-role="${e(m.role)}"`)).join(' '):button('build-partner','查看搭档配置','arrow','quiet small',`data-combo="${e(build.combo.id)}"`)}</section>`:''}${build.loadoutOptions.length?`<section class="detail-section" data-build-section="loadout"><h3>配置玩法</h3><div class="loadout-options">${[{id:'default',name:'常规位置配置',why:'优先使用该位置 OP.GG 常用统计，来源版本单独标注。'},...build.loadoutOptions].map(o=>`<button class="loadout-option ${build.loadoutId===o.id?'active':''}" data-action="build-loadout" data-id="${e(o.id)}" aria-pressed="${build.loadoutId===o.id}"><b>${e(o.name)}${build.combo?.preferred===o.id?' · 组合建议':''}</b><small>${e(o.why)}</small></button>`).join('')}</div></section>`:''}${configurationEvidenceView(build)}${build.selectionWarnings.map(w=>`<div class="callout warning">${e(w)}</div>`).join('')}`;
}
export function runeSelector(build,data){
 if(!build.runeOptions.length)return '';
 const featured=featuredRuneOptions(build.runeOptions),featuredSet=new Set(featured),ordered=[...featured,...build.runeOptions.filter(o=>!featuredSet.has(o))];
 const cards=ordered.map(o=>`<button class="rune-option ${build.selectedRuneId===o.id?'active':''}" data-action="build-rune" data-id="${e(o.id)}" aria-pressed="${build.selectedRuneId===o.id}"><b>${e(o.name)}${o.id===build.runeOptions[0].id?' · 默认参考':''}</b><span>${e(o.when)}</span>${runeComparisonView(o.page,build.runePage,data)}<small>${o.source==='OP.GG'?`OP.GG ${e(o.patch)} · ${e(sourceStatisticsLabel(o,{scope:'完整符文页'}))}`:o.source==='个人自选'?'个人自选 · 无统计样本':'机制备选 · 无统计样本'}</small></button>`);
 return `${runeEditorView(build,data)}<p class="bottom-note">常用完整符文优先显示不同基石或副系，另有 ${ordered.length-featured.length} 套细节与机制备选。修改会同步到指引；客户端符文需点击应用。</p><div class="rune-options">${cards.slice(0,featured.length).join('')}</div>${cards.length>featured.length?`<details class="more-builds" ${ordered.findIndex(o=>o.id===build.selectedRuneId)>=featured.length?'open':''}><summary>更多完整符文与机制备选 · ${cards.length-featured.length} 套</summary><div class="rune-options">${cards.slice(featured.length).join('')}</div></details>`:''}`;
}
export function skillSelector(build){
 if(build.attributePlan)return attributePlanView(build.attributePlan,build.dataPatch);
 const note=build.skillMechanism?`<p class="bottom-note skill-mechanism">${e(build.skillMechanism)}</p>`:'';
 if(!build.skillChoices?.length)return note+skillPlanCaption({order:build.skillOrder,champion:build.champion})+skillEditorView(build);
 return `${note}<div class="skill-options"><label for="build-skill">加点方案（独立于符文选择）</label><select class="select" id="build-skill"><option value="">恢复默认加点</option>${build.skillChoices.map(o=>`<option value="${e(o.id)}" ${o.id===build.selectedSkillId?'selected':''}>${e(o.name)} · 开局 ${e(o.order.slice(0,3))} · ${o.order.length} 点 · ${e(sourceStatisticsLabel(o,{scope:'加点'}))}</option>`).join('')}</select>${skillPlanCaption({...build.selectedSkill,order:build.skillOrder,champion:build.champion})}${build.selectedSkill?`<p class="bottom-note">${e(sourceStatisticsLabel(build.selectedSkill,{scope:'加点'}))}</p><div class="skill-sequence" aria-label="${build.skillOrder.length} 个技能点的参考序列">${[...build.skillOrder].map((key,i)=>`<span><small>${i+1}</small><b>${e(key)}</b></span>`).join('')}</div>`:''}</div>${skillEditorView(build)}`;
}
