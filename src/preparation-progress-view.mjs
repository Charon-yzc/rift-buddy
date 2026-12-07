import {escape as e,button,portrait,asset} from './ui.mjs';
import {ROLES} from './core/rules.mjs';
import {clientPreparationPlan,clientPreparationKey,preparationGameId} from './client-preparation-view.mjs';

const labels={hover:'英雄预选',runes:'符文页',spells:'D/F',items:'装备集'};
const roleName=role=>ROLES.find(r=>r.id===role)?.name||'位置待确认';
export function preparationProgress({data,plan,client,statuses=new Map(),pendingKey='',runeApplied=false}){
 const prepared=clientPreparationPlan(data,plan);if(!prepared)return null;
 const key=clientPreparationKey(client,prepared),game=preparationGameId(client),own=client.session?.myTeam?.find(p=>p.cellId===client.session?.localPlayerCellId);
 const hero=data.champions.find(c=>c.id===plan.selection.id);
 const locked=!!own&&(own.pickState==='locked'||(client.session.actions||[]).flat().some(a=>a.type==='pick'&&a.actorCellId===own.cellId&&a.completed===true));
 const matches=Number(own?.championId||(!locked&&own?.championPickIntent))===Number(hero.key),otherLocked=locked&&!matches;
 // Results are local to one known game and concrete payload. Browsing another
 // candidate never erases them; a changed payload cannot inherit its green ticks.
 const applicable=client.connected&&client.phase==='ChampSelect'&&client.mode?.id==='rift'&&!!game&&!otherLocked;
 let previous=null;
 if(applicable)for(const [k,value] of statuses){try{const [id,fingerprint]=JSON.parse(k),payload=JSON.parse(fingerprint)[0];if(id===game&&payload.champion===plan.selection.id&&payload.role===plan.selection.role&&payload.mode===plan.selection.mode)previous=value;}catch{}}
 const rawReceipt=applicable?statuses.get(key):null;
 const receipt=rawReceipt?.message&&!rawReceipt.steps&&!rawReceipt.complete?{...rawReceipt,steps:{hover:{status:'failed',message:rawReceipt.message},runes:{status:'skipped'},spells:{status:'skipped'},items:{status:'skipped'}}}:rawReceipt;
 // A failed hover is a result even when the target never reached the client.
 const recorded=matches||receipt?.steps?.hover?.status==='failed'||receipt?.standalone?receipt:null;
 const status=recorded||(applicable&&runeApplied?{complete:false,message:'符文已单独应用；其余配置尚未核对',steps:{runes:{status:'done'}}}:null),pending=key===pendingKey,changed=!recorded&&!!previous;
 const complete=!!status?.complete&&Object.keys(labels).every(k=>status.steps?.[k]?.status==='done');
 const failed=Object.keys(labels).filter(k=>status?.steps?.[k]?.status==='failed');
 const title=pending?matches?'英雄已选，正在配置…':'正在选择英雄…':failed.length?labels[failed[0]]+'未完成':changed?'配置有修改，尚未应用':status?.superseded?'配置已被后续操作替换':complete?locked&&matches?'英雄已锁定，配置已完成':'配置完成，请在客户端锁定':status?.standalone&&status.steps.items?.status==='done'?'装备集已导入，请准备其余配置':locked&&matches?'英雄已锁定，配置尚未准备':'预选并配置你的英雄';
 return {prepared,key,status,pending,changed,complete,failed,title,locked:locked&&matches,otherLocked,previous,applicable};
}
export function configurationSource(build){
 if(build.sharedEquipment)return '队友共享配置 · '+build.rulesPatch;
 const basis=build.loadoutId==='default'?(build.combo?'常规配置 · 组合适用性待核对':'常规位置配置'):'专用机制配置';
 return basis+' · '+(build.reference&&build.loadoutId==='default'?build.reference.source||'OP.GG':'人工整理')+' '+(build.displayRulesPatch||build.rulesPatch)+(build.stale||build.referenceStale?' · 待复核':'');
}
export function preparationProgressView(options){
 const {data,plan,client,view='task',available=false,busy=false,compact=false}=options,progress=preparationProgress(options);
 if(!plan)return `<section class="preparation-task empty-task"><b>我的位置</b>${button('task-members','选择位置','team','small')}</section>`;
 const hero=data.champions.find(c=>c.id===plan.selection.id),b=plan.build,selection=plan.selection;
 if(!progress)return `<section class="preparation-task"><b>${e(hero.name)} · ${roleName(selection.role)}</b><p>当前模式仅供查看配置；峡谷选人支持一次预选并配置。</p>${button('task-edit','查看配置','','small')}</section>`;
 const {prepared,status,pending,changed,complete,failed,locked,otherLocked,title}=progress;
 const reason=!available?'请在桌面版连接客户端':!client.connected?'连接客户端后可准备':client.phase!=='ChampSelect'?'进入选人阶段后可准备':client.mode?.id!=='rift'?'模式尚未确认或暂不支持配置':!preparationGameId(client)?'同步客户端以确认本局':otherLocked?'客户端已锁定其他英雄，此方案只读':'';
 const planKey=[selection.id,selection.role,selection.mode].join(':'),attrs=`data-preparation-view="${view}" data-plan="${e(planKey)}" ${reason||busy?'disabled':''}`;
 const error=failed.map(k=>labels[k]+'：'+(status.steps[k].message||'请在客户端核对')).join('；')||status?.followUpError&&'配置回执已保留；后续同步失败：'+status.followUpError||status?.message||'';
 const spells=(b.summoners||[]).map((id,i)=>`${i?'F':'D'} ${data.spells[id]?.name||id}`).join(' · ');
 const visibleTitle=`${hero.name} · ${b.title||'当前配置'}`;
 const roleTitle=`${hero.name} · ${plan.positionKnown===false?'位置待确认':roleName(selection.role)} · 你`;
 const stage=pending?'pending':failed.length?'failed':complete?'done':'idle';
 const keystone=b.runePage?.selectedPerkIds[0];
 const keystoneName=data.runes?.find(tree=>tree.id===b.runePage?.primaryStyleId)?.slots?.[0]?.runes?.find(rune=>rune.id===keystone)?.name||'基石符文';
 const marks=compact?`<div class="preparation-dock-marks" aria-label="基石符文与 D/F">${keystone?asset('rune',keystone,keystoneName,'preparation-dock-rune'):''}${(b.summoners||[]).map((id,i)=>asset('spell',id,`${i?'F':'D'} ${data.spells[id]?.name||id}`)).join('')}</div>`:'';
 const steps=Object.entries(labels).map(([k,label])=>{
  const state=status?.steps?.[k]?.status||'idle',done=state==='done',failed=state==='failed',isLocked=k==='hover'&&locked;
  const caption=isLocked?(compact?'已锁定':'客户端已锁定'):compact&&k==='runes'?'符文':label;
  const prefix=done||compact&&isLocked&&!failed?'✓':failed?'!':changed?'△':'○';
  const skipped=state==='skipped'?' · 未执行':'';
  return `<span data-preparation-step="${k}" data-step-status="${state}" class="${done?'done':failed?'failed':''}${compact&&isLocked?' preparation-step-locked':''}"${compact?` title="${e(caption+skipped)}"`:''}>${prefix} ${caption}${compact&&skipped?'<small>未执行</small>':skipped}</span>`;
 }).join('');
 const action=complete?'重新应用整套':changed?'应用当前修改':locked?'准备当前配置':'预选并配置';
 const itemSet=JSON.stringify(prepared.value.itemSet);
 const recovery=error?`<p>${e(error)}</p><div class="preparation-recovery-actions">${failed.includes('items')?`<span data-itemset-fingerprint="${e(itemSet)}">${button('export-item-set','导出本次装备集','download','small',`data-itemset-view="${view}" data-plan="${e(planKey)}" ${busy?'disabled':''}`)}</span>${button('choose-dir','设置安装目录','folder','quiet small')}`:''}${button('client-prepare','重新执行整套','','small',attrs)}${button('sync','同步客户端','','quiet small')}</div><small>已完成项保留。重新执行会再次应用当前整套配置。</small>`:'';
 return `<section class="preparation-task ${compact?'compact':''}" data-client-preparation-fingerprint="${e(prepared.fingerprint)}" aria-label="我的准备结果">
 <div class="preparation-task-heading">${portrait(hero,'sm')}<div class="preparation-task-copy"><b${compact?` title="${e(roleTitle+' · '+visibleTitle)}"`:''}>${e(compact?visibleTitle:roleTitle)}</b>${compact?'<small class="preparation-dock-guard">覆盖 1 张可编辑页 · 锁定自选</small>':''}<strong role="status"${compact?` class="sr-only" data-preparation-state="${stage}"`:''}>${e(title)}</strong></div>${marks}${button('client-prepare',pending?'处理中…':action,'check',`${complete&&!compact?'quiet':'primary'} small`,attrs)}</div>
 <div class="preparation-step-summary" aria-label="四步配置结果">${steps}</div>
 <details class="preparation-extra"><summary${compact?' aria-label="配置详情" title="配置详情"':''}>${compact?'<span aria-hidden="true">⋯</span>':'配置详情'}</summary>${compact?`<p class="preparation-dock-status">${e(roleTitle)} · ${e(title)}</p>`:''}<p class="preparation-identity">${e(spells)}<span>${e(configurationSource(b))}</span></p><p>点击会替换可编辑符文页、设置 D/F 并导入商店装备集；英雄锁定由你确认。</p>${compact&&complete?'<p>装备集已导入；进游戏后在商店装备集选择“开黑搭子”。修改方案后可重新应用。</p>':''}</details>
 ${recovery?compact?`<details class="preparation-recovery" data-disclosure-key="preparation-recovery"><summary>${e(failed.length?title:'配置回执提示')} · 恢复操作</summary><div role="status">${recovery}</div></details>`:`<div class="preparation-recovery" role="status">${recovery}</div>`:''}
 ${reason?`<p class="preparation-unavailable">${e(reason)}</p>`:!complete&&!pending&&!error?`<p class="preparation-contract${compact?' sr-only':''}">锁定请在客户端确认。</p>`:''}
 </section>`;
}
