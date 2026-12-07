import {escape as e,icon} from './ui.mjs';

const shortConditions={armor:'穿甲',resist:'法穿',magic:'魔抗',physical:'暴击',healing:'重伤',survival:'保命',control:'解控',teamProtection:'护队'};
const shortItems={2504:'败魔',3026:'复活甲',3033:'凡性',3036:'领主',3071:'黑切',3075:'反甲',3102:'女妖',3135:'法穿棒',3143:'兰顿',3156:'饮魔刀',3157:'中娅',3165:'鬼书',3190:'鸟盾',3222:'米凯尔',6694:'怨恨'};

function originLabel(model){
 const origin=model.buildOrigin;
 if(!origin)return model.source||'资料待确认';
 if(origin.label==='资料待更新')return origin.label;
 return [origin.stale?'旧版参考':origin.label,origin.patch].filter(Boolean).join(' ');
}

function windowBar(snapshot,image){
 const m=snapshot.model,through=!!snapshot.mousePassThrough,skillEnabled=m.skillWidget?.enabled!==false;
 const heroId=m.live?.champion||snapshot.current?.id||m.champion.id;
 const heroName=heroId===m.champion.id?m.champion.name:'';
 const level=m.live?.matched&&Number.isInteger(m.live.level)?`${m.live.level}级`:'';
 const source=originLabel(m);
 return `<header class="compact-header drag hud-bar">
  <div class="compact-title">
   <span class="hud-stripe" aria-hidden="true"></span>
   ${heroId?image('champion',heroId,heroName):''}
   ${level?`<b class="compact-level hud-numbers">${level}</b>`:''}
   <span class="compact-origin" title="${e([m.source,m.status?.build].filter(Boolean).join(' · ')||source)}">${e(source)}</span>
  </div>
  <div class="window-actions">
   <button type="button" class="hud-pill" data-action="interaction" aria-label="鼠标穿透" aria-pressed="${through}" title="切换鼠标穿透 · Ctrl + Shift + H">${through?'穿透中':'交互中'}</button>
   ${m.jungle?`<button type="button" data-action="jungle-widget" aria-pressed="${m.jungleWidget?.enabled!==false}" title="关闭或恢复独立野区规划">野区</button>`:''}
   <button type="button" data-action="skill-widget" aria-pressed="${skillEnabled}"${skillEnabled?' aria-keyshortcuts="ArrowDown"':''} title="${skillEnabled?'关闭独立加点提示，按 ↓ 进入加点窗':'恢复独立加点提示'}">加点</button>
   <button type="button" data-action="fold" title="暂时收起到屏幕边缘，点拉手恢复" aria-label="暂时收起装备卡">‹</button>
   <button type="button" data-action="hide" title="关闭装备卡，加点提示可独立保留" aria-label="关闭装备卡">${icon('close')}</button>
  </div>
 </header>`;
}

function gearSlot(item,next,image){
 if(!item)return '<div class="compact-slot vacant" aria-label="未安排装备"></div>';
 const status=item.owned?'已持有':item.planned?'手动计划标记，不代表已持有':'';
 const classes=[item.owned&&'owned',item.id===next?.id&&'current'].filter(Boolean).join(' ');
 const marker=item.owned?'✓':item.planned?'计':'';
 return `<div class="compact-slot ${classes}" data-reference-scope="route" title="${e([item.name,status,item.reason].filter(Boolean).join(' · '))}">${image('item',item.id,item.name)}${marker?`<em aria-label="${status}">${marker}</em>`:''}</div>`;
}

function conditionButton(item,active,image){
 const label=`${shortConditions[item.kind]||item.when||'条件备选'} · ${shortItems[item.id]||item.name}`;
 const fullName=`${item.when||'条件备选'} · ${item.name}`;
 const explanation=[fullName,item.use,item.reason,item.caution,item.blockedReason].filter(Boolean).join('；');
 return `<button type="button" data-action="purchase-target" data-id="${e(item.id)}" aria-pressed="${active}" aria-label="${e(label+'，'+fullName)}" title="${e(explanation)}" data-reference-scope="alternate"${item.blockedReason?' disabled':''}>${image('item',item.id,item.name)}<span>${e(label)}</span></button>`;
}

export function compactGuideView(snapshot,image,{wrong=false}={}){
 const m=snapshot.model,header=windowBar(snapshot,image);
 if(wrong)return `${header}<main class="compact-guide-main"><section class="compact-mismatch"><b>当前英雄或方案已变化</b><p>先核对本局英雄、位置与组合。</p><button type="button" data-action="${snapshot.current?'current':'main'}">${snapshot.current?'换入当前英雄':'打开助手'}</button></section></main>`;

 const gear=m.completeGear,route=gear?.route||m.route||[],alternatives=gear?.alternatives||[];
 const bagPending=m.live?.matched&&m.live.inventoryKnown===false;
 const manualTarget=Boolean(m.purchaseTarget&&m.next);
 const next=bagPending?null:manualTarget?m.next:gear?.next;
 const slots=gear?.slotLimit===7||route.length===7?7:6;
 const quest=m.bottomQuest,waitingQuest=slots===7&&quest?.eligible&&!quest.confirmed;
 const questInTrack=waitingQuest&&!route[6]?.owned;
 const questConfirmTitle=[route[6]?.name,quest?.reason||'本局正式下路任务完成后，点击确认第七件资格'].filter(Boolean).join(' · ');
 const track=Array.from({length:slots},(_,index)=>index===6&&questInTrack
  ?`<button type="button" class="compact-slot quest" data-action="bottom-quest" aria-pressed="false" aria-label="确认任务完成，启用第七件装备" title="${e(questConfirmTitle)}">+</button>`
  :gearSlot(route[index],next,image)).join('');
 const finished=route.filter(item=>gear?.manualProgress?item.planned:item.owned).length;
 const progressLabel=m.live?.matched?'成装':'计划';
 const progressLimit=gear?.slotLimit||slots;
 const nextLabel=bagPending?'背包待恢复':next?`${manualTarget?'回城目标':'下一件'}：<b>${e(next.name)}</b>`:
  gear?.pendingQuest?'第七件待任务':gear?.manualProgress?'计划进度已标记':route.length===progressLimit?'完整路线已持有':route.length?'已安排装备已持有':'装备路线待确认';
 const routeTarget=route.find(item=>item.id===next?.id);
 const nextCost=next?.cost??routeTarget?.cost;
 const nextUse=next?.use||routeTarget?.use||alternatives.find(item=>item.id===next?.id)?.use;
 const nextImage=next?`<div class="compact-target" data-reference-scope="next" title="${e([next.name,nextUse].filter(Boolean).join(' · '))}">${image('item',next.id,next.name)}${Number.isFinite(nextCost)?`<span class="compact-cost hud-numbers" aria-label="标价 ${nextCost} 金">${nextCost}</span>`:''}</div>`:'';
 const notices=[snapshot.current?.positionKnown===false?'位置待确认':'',gear?.reservedSupport?'另留辅助任务装':'',gear?.automatic?'局势建议':''].filter(Boolean);
 const questControl=quest?.eligible&&(quest.confirmed||waitingQuest&&!questInTrack)?`<button type="button" data-action="bottom-quest" aria-pressed="${quest.confirmed}" title="${quest.confirmed?'撤销本局完成确认':e(questConfirmTitle)}">${quest.confirmed?'撤销任务确认':'确认任务完成'}</button>`:'';
 const resetControl=!m.live?.matched&&m.completedItems?.length?'<button type="button" data-action="reset" title="清除手动计划标记，保留出装方案">清标记</button>':'';
 return `${header}<main class="compact-guide-main">
  <div class="compact-top-line">
   ${nextImage}
   <div class="compact-track-column">
    <div class="compact-next"><span>${nextLabel}</span><span class="compact-progress hud-numbers">${progressLabel} ${bagPending?'—':finished} / ${progressLimit}</span></div>
    <div class="compact-route${slots===7?' seven':''}" role="group" aria-label="成装顺序">${track}</div>
   </div>
  </div>
  ${alternatives.length?`<div class="compact-alternatives" aria-label="条件备选，点击设为回城目标">${alternatives.map(item=>conditionButton(item,item.id===m.purchaseTarget,image)).join('')}</div>`:''}
  <div class="compact-footer">
   ${notices.length||questControl||resetControl?`<div class="compact-footer-tools">${notices.length?`<span>${e(notices.join(' · '))}</span>`:''}${questControl}${resetControl}</div>`:''}
   <details class="compact-details"><summary data-guide-details>出装明细</summary>
    ${completeGearView(m,image,next,nextUse)}
   </details>
  </div>
 </main>`;
}

export function completeGearView(m,image,next,nextUse){
 const g=m.completeGear;if(!g)return '';
 const origin=m.buildOrigin;
 const source=[origin?.label,origin?.patch,origin?.stale?'旧版参考':null].filter(Boolean).join(' ')||m.source;
 return `<section class="complete-gear-detail" data-reference-scope="detail">
  ${source||m.sourceNote?`<p class="compact-detail-origin"><b>${e(source)}</b>${m.sourceNote?`<br>${e(m.sourceNote)}`:''}</p>`:''}
  ${nextUse?`<p><b>${e(next.name)}</b> · ${e(nextUse)}</p>`:''}
  <h2>完整成装顺序</h2><p>${e(g.basis)}${g.reservedSupport?'；另保留辅助任务装':''}</p>
  <ol>${g.route.map(i=>`<li class="${i.owned?'owned':''}">${image('item',i.id,i.name)}<div><b>${e(i.name)}${i.owned?' · 已持有':i.pending?' · 等待本局任务确认':i.planned?' · 手动计划已标记':''}</b>${i.use?`<p>${e(i.use)}</p>`:''}${i.reason?`<p>${e(i.reason)}</p>`:''}</div></li>`).join('')}</ol>
  ${g.updates.map(i=>`<p><b>${e(i.change+' '+i.name)}</b> · ${e(i.reason)}<br><small>${e(i.caution)}</small></p>`).join('')}
  ${g.alternatives.length?'<h3>条件备选</h3>'+g.alternatives.map(i=>`<p><b>${e(i.when+' · '+i.name)}</b> · ${e(i.use||i.reason)}<br><small>${e(i.blockedReason||i.caution)}</small></p>`).join(''):''}
  ${g.notes.map(n=>`<p>${e(n)}</p>`).join('')}<p>${e(g.caution)}</p>
 </section>`;
}
