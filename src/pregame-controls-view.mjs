import {escape as e,button,icon,roleIcon} from './ui.mjs';
import {ROLES} from './core/rules.mjs';
import {partyRoleConflicts} from './core/party-range.mjs';
import {buildSourceLabel} from './core/build-source.mjs';

export function pregameControls({scope='party',style='balanced',ownRole='',slots=[],room=null,party=null,partyRangeMode='auto',compact=false,moreContent='',moreLabel='更多',preselection=null,preselectionHero='',includePreselected=false,busy=false,ranked=false}={}){
 const selectedStyle=['balanced','fun','wild'].includes(style)?style:'balanced';
 const styleHints={balanced:'常规位置，优先容易执行的配合',fun:'优先明确的技能联动',wild:'优先非常规路线与特殊搭配'};
 const conflicts=partyRoleConflicts(party);
 const lobbyCount=Number.isInteger(party?.lobbyCount)?party.lobbyCount:party?.status==='known'?party.members?.length:null;
 const partyCount=new Set(slots.filter(slot=>slot.party&&ROLES.some(role=>role.id===slot.role)).map(slot=>slot.role)).size;
 const unlocatedSelf=party?.status==='unknown'&&partyCount===0;
 const roleBadge=compact&&ownRole?roleIcon(ownRole,'pregame-role-mark'):'';
 const joined=room&&['host','client'].includes(room.mode);
 const roomLabel=joined?`${room.room?`房间 ${e(room.room)}`:'房间'}${Array.isArray(room.members)?` · ${room.members.length} 人`:''}`:'连接队友';
 const choice=(action,field,id,label,active,extra='')=>button(action,e(label),'',`pregame-choice${active?' active':''}`,`data-${field}="${e(id)}" aria-pressed="${active}" ${extra}`);
 return `<section class="pregame-controls${compact?' pregame-controls-compact':''}" aria-label="选人条件" aria-busy="${busy}" data-role-conflict="${!!conflicts.length}">
  ${ranked?'':`<div class="pregame-primary">
   <label class="pregame-role" data-role-needed="${!ownRole}"><span>${roleBadge?roleBadge+'<span class="sr-only">预选</span>':'预选'}</span><select id="solo-role" class="select" aria-label="预选分路" ${busy?'disabled':''}><option value="" ${ownRole?'':'selected'}>分路</option>${ROLES.map(role=>`<option value="${e(role.id)}" ${ownRole===role.id?'selected':''}>${e(role.name)}</option>`).join('')}</select></label><div class="pregame-hero-choice" data-selected="${!!preselection?.champion}">${button('pregame-hero',preselectionHero||icon('user')+'<span>英雄</span>','','pregame-hero','aria-label="选择英雄" title="选择英雄"')}${preselection?.kind==='hero'&&preselection.champion&&!preselection.attemptedGameId?button('pregame-clear','','close','pregame-cancel','aria-label="取消预选英雄" title="取消预选英雄"'):''}</div>
  </div>`}
  ${!ranked&&preselection?.buildSource?`<small class="pregame-source" title="已确认预选使用的配置来源">预选来源 · ${e(buildSourceLabel(preselection.buildSource))}</small>`:''}
  <div class="pregame-secondary">
   ${button('party-range-mode',partyRangeMode==='manual'?'手动':'自动','','small party-range-mode',`data-mode="${partyRangeMode==='manual'?'auto':'manual'}" aria-label="推荐位置：${partyRangeMode==='manual'?'手动，点击恢复自动':'自动，点击改为手动'}" title="自动避开其他队友已预选的位置；手动勾选后本局保留"`)}
   <div class="pregame-styles" role="group" aria-label="推荐风格">${[['balanced','稳妥'],['fun','娱乐'],['wild','花活']].map(([id,label])=>choice('draft-style','style',id,label,selectedStyle===id,`title="${styleHints[id]}"`)).join('')}</div>
   <label class="pregame-style-select"><select id="companion-style" class="select" aria-label="推荐风格" title="${styleHints[selectedStyle]}">${[['balanced','稳妥'],['fun','娱乐'],['wild','花活']].map(([id,label])=>`<option value="${id}" ${selectedStyle===id?'selected':''}>${label}</option>`).join('')}</select></label>
   ${ranked?'':`<label class="pregame-intent-toggle" title="开启后，客户端已选但尚未锁定的英雄也参与搭配；锁定英雄始终参与"><input id="include-preselected" type="checkbox" role="switch" ${includePreselected?'checked':''} /><span>参考预选</span></label>`}
   <details class="pregame-more" data-companion-disclosure="pregame-options"><summary>${e(moreLabel)}</summary><div class="pregame-more-content"><div class="pregame-scopes" role="group" aria-label="开黑推荐范围">${[['party','自动参考范围'],['context','参考全队']].map(([id,label])=>choice('draft-scope','scope',id,label,scope===id)).join('')}</div>${button('task-members','调整开黑成员','','pregame-members',`aria-label="成员与开黑位置${partyCount?`，已标记 ${partyCount} 个位置`:''}" title="${unlocatedSelf?'未读取到组队大厅，请选择预选位置；开黑成员可手动标记':(lobbyCount?`游戏组队 ${lobbyCount} 人；`:'')+'点击调整推荐范围'}"`)}${button('draft-filters','英雄池与偏好','','pregame-preferences')}${compact?'':button('room-focus',roomLabel,'',`pregame-room${joined?' is-connected':''}`)}${moreContent}</div></details>
  </div>
 ${conflicts.length?`<p class="pregame-conflict" role="status">${conflicts.map(id=>ROLES.find(role=>role.id===id).name).join('、')}意向重复，请协商分路</p>`:''}</section>`;
}
