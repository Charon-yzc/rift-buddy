// Room panel: LAN and opt-in relay controls with exact sender configuration snapshots.
import {escape as e,icon,portrait,button} from './ui.mjs';
import {sidebarRoomCount} from './core/sidebar-layout.mjs';
import {CLIENT_POSITION_ROLES} from './core/draft.mjs';
import {currentBindingGameId,partyPlayerName,roomDisplayName} from './core/room-member-bindings.mjs';
import {canonicalJSON} from './core/content-fingerprint.mjs';
import {ROLES} from './core/rules.mjs';
import {roomPreparation} from './core/room-configuration.mjs';
import {SHARDS} from './core/builds.mjs';
import {attributeReference} from './core/skill-summary.mjs';
import {creativeMemberCombo} from './core/creative-plan.mjs';
import {duoPlayView} from './duo-play-view.mjs';
import {stageVersionNotice} from './core/stage-versions.mjs';
import {DEFAULT_RELAY_URL} from './core/room-relay.mjs';
import {cleanSharedChampionUsage} from './core/room-champion-usage.mjs';

const roleName=id=>ROLES.find(r=>r.id===id)?.name||id;
const LINK_TEXT={connecting:'连接中',connected:'已连接',reconnecting:'重连中',failed:'连接失败',idle:''};
const AUTO_STATUS={
 'no-key':'已识别组队，正在等待客户端提供组队标识。',
 'waiting-party':'正在等待客户端确认组队。',
 'not-lobby':'等待客户端进入组队大厅。',
 'room-busy':'已有房间在使用，暂不自动连接。',
 blocked:'已手动离开本组队，可点击“连接当前组队”重新加入。',
 retrying:'自动连接冷却中，稍后会重试。',
 connecting:'正在连接组队房间。',
 disabled:'自动连接已关闭。',
};

// Ignore transport timestamps and key order. Bindings and public names are
// local display state, never part of a published share.
export function roomViewSignature(room,client,streamer){
 if(!room||room.mode==='idle')return canonicalJSON(['idle',room?.autoReason,room?.autoError]);
 const name=roomDisplayName(room,client,streamer);
 const members=(room.members||[]).map(({nick,memberId,self,online,packedStates,share})=>{
  const {at,...content}=share||{};
  return [nick,name(nick),memberId,!!self,online!==false,packedStates,content];
 });
 return canonicalJSON([room.mode,room.transport,room.room,room.sessionGen,room.host,room.port,room.relayUrl,
  room.pin,room.link,room.warning,room.auto,room.ballots,room.multiVotes,room.adoptions,room.packedStates,
  room.championUsage,room.memberBindingGameId,room.memberBindings?.toSorted((a,b)=>a.cellId-b.cellId),members]);
}
const attributeLines=(plan,currentPatch)=>plan?[
 `${plan.title}：${attributeReference(plan,currentPatch)}`,plan.action,plan.note,
 `属性方案来源：${plan.source} · ${plan.patch} · 整理于 ${plan.reviewedAt}`,
 `优先级来源：${plan.sourceUrl}`,...plan.mechanismUrls.map(url=>`机制来源：${url}`),
 '属性方案供查看与复制，不会作为 QWER 序列采用；助手未读取已投属性点。',
]:[];

// Public member state is collaboration context, not a proposed lineup.
function memberPresence(member,champ,nick){
 const pick=member.share?.pick,known=pick?.champion&&ROLES.some(r=>r.id===pick.role);
 const label=member.online===false?'已离线':known?(champ(pick.champion)?.name||pick.champion)+' · '+roleName(pick.role):'尚未选英雄';
 return `<article class="room-member"><header><b title="${e(nick)}">${e(nick)}</b>${member.self?'<span class="badge">我</span>':''}<small>${e(label)}</small></header></article>`;
}

// Two opt-in transports, one nickname. The suggested relay address remains
// editable and a previously saved custom address takes precedence.
function transportSwitch(current){
 const option=(id,label,note)=>`<button class="room-transport${current===id?' on':''}" data-action="room-transport" data-id="${id}" aria-pressed="${current===id}" title="${note}">${label}</button>`;
 return `<div class="room-transports">${option('lan','局域网','同一网络或虚拟局域网内共享阵容')}${option('relay','中继','经中继跨网共享阵容')}</div>`;
}
function relayJoinForm({relayUrl,relayRoom,pin,busy,autoEnabled,autoSync,autoError}){
 return `<div class="room-join"><label>房间码<input id="room-relay-room" value="${e(relayRoom)}" placeholder="6 位数字" inputmode="numeric" maxlength="6" aria-label="中继房间码"></label><label>口令<input id="room-pin" value="${e(pin)}" type="password" placeholder="6 位数字" inputmode="numeric" maxlength="6" aria-label="房间口令"></label>${button('room-relay-join',busy?'加入中…':'加入房间','arrow','primary',busy?'disabled':'')}</div>
 <p class="bottom-note room-auto-summary">阵容、配置与英雄场次摘要会共享给同房间成员和中继运营者。</p>
 <details class="ui-disclosure" data-companion-disclosure="relay-address"><summary>中继地址与连接说明</summary><label>中继地址<input id="room-relay-url" value="${e(relayUrl)}" placeholder="${e(DEFAULT_RELAY_URL)}" spellcheck="false" aria-label="中继地址"></label><p>队友使用相同的地址、房间码和口令，分别点击加入。口令只私下告知；它不能替代强身份认证。</p></details>
 <details class="ui-disclosure room-auto-details" data-companion-disclosure="room-auto-info"><summary>自动连接同一组队</summary><label class="room-auto"><input type="checkbox" id="room-auto" ${autoEnabled?'checked':''} aria-label="自动连接组队房间"> 自动连接组队房间</label><p>默认开启，可在此关闭。开启后在非自定义预组队大厅自动连接，以随机别名分享公开阵容和配置。组队标识相同就进入同一房间，标识变化时切换。需要同时开启客户端自动同步。</p><p>房间码和口令由公开组队标识派生；知道组队数据的人也可推算，不是强认证。</p>${autoEnabled&&!autoSync?'<p class="callout warning">自动同步已关闭，自动连接不会触发。</p>':''}</details>
 `;
}

function roomIdle({nick,transport,busy,scanning,scanResults,error,invite,pin,relayUrl,relayRoom,autoEnabled=false,autoSync=true,autoError='',autoReason,hasPreparationFile,preparationFileBusy,streamer}){
 const status=!autoSync?'客户端自动同步已关闭。':!autoEnabled?AUTO_STATUS.disabled:
  Object.hasOwn(AUTO_STATUS,autoReason)?AUTO_STATUS[autoReason]:AUTO_STATUS['waiting-party'];
 const results=Array.isArray(scanResults)?scanResults.slice(0,64):null;
 const forms=transport==='relay'
  ?relayJoinForm({relayUrl,relayRoom,pin,busy,autoEnabled,autoSync,autoError})
  :`<div class="room-actions">${button('room-host',busy?'处理中…':'创建房间','team','primary small',busy?'disabled':'')}${button('room-scan',scanning?'扫描中…':'扫描局域网房间','search','small',scanning?'disabled':'')}</div>
   <div class="room-join"><label>邀请码<input id="room-invite" value="${e(invite)}"${streamer?' type="password"':''} placeholder="粘贴完整邀请，或 地址:端口#房间号" aria-label="邀请码"></label><label>口令<input id="room-pin" value="${e(pin)}" type="password" placeholder="6 位数字" inputmode="numeric" aria-label="房间口令"></label>${button('room-join',busy?'处理中…':'加入房间','arrow','small',busy?'disabled':'')}</div>
   ${results?`<div class="room-scan">${results.length?results.map(item=>`<button data-action="room-fill" data-invite="${e(`${item.host}:${item.port}#${item.room}`)}">房间 ${e(item.room)} · ${e(item.host)}</button>`).join(''):'<p class="bottom-note">没有发现房间。确认在同一网络，或让房主把邀请码发给你。</p>'}</div>`:''}
   <p class="bottom-note">公开阵容、配置与英雄场次摘要会自动共享，仅在可信网络使用。</p><details class="ui-disclosure" data-companion-disclosure="room-lan-info"><summary>局域网连接说明</summary><p>建房后自动发送公开阵容、配置与本人的英雄场次摘要，不发送逐局战绩。TCP 内容未加密；请在可信局域网或受信虚拟局域网使用。Windows 防火墙只允许当前可信网络。虚拟局域网不一定转发扫描公告，可粘贴房主从对应网卡复制的完整邀请加入。</p></details>`;
 return `<section class="panel room-panel"><div class="panel-head"><h3>${icon('link')}连接房间</h3>${button('room-reconnect',busy?'连接中…':'连接当前组队','refresh','primary small',busy?'disabled':'')}</div>
  <p class="bottom-note" role="status">${status}</p>
  ${!autoEnabled||!autoSync?'<p class="bottom-note">连接当前组队会开启自动连接和客户端同步。</p>':''}
  <div class="panel-body">
    <div class="room-nick"><label>配置文件署名<input id="room-nick" value="${e(streamer?'玩家':nick)}" maxlength="24" placeholder="队友" aria-label="配置文件署名" ${streamer?'readonly':''}></label><small>加入房间时会分配随机别名。</small></div>
   ${autoError&&autoEnabled&&autoSync?`<p class="callout warning" role="status">${e(autoError)}</p>`:''}
   <details class="ui-disclosure room-manual" data-companion-disclosure="room-manual" ${!autoEnabled||error||autoError||invite||relayRoom||scanResults!==null?'open':''}><summary>手动连接房间</summary>${transportSwitch(transport)}${forms}</details>
   ${error&&!(autoError&&autoEnabled&&autoSync&&error===autoError)?`<p class="callout warning">${e(error)}</p>`:''}
   ${preparationFileControls(hasPreparationFile,preparationFileBusy)}
  </div></section>`;
}

function roomActive({room,client,busy,addresses,champ,hasPreparationFile,preparationFileBusy,autoQuiet=false,streamer=false}){
 const name=roomDisplayName(room,client,streamer);
 const isRelay=room.transport==='relay';
 const isHost=room.mode==='host';
 const displayPin=streamer?'••••••':room.pin||'';
 const link=LINK_TEXT[room.link]||'';
 const invites=isHost&&Number.isInteger(room.port)?(addresses||[]).map(item=>({name:item.name||'本机地址',invite:`${item.address}:${room.port}#${room.room}`})):[];
 const count=sidebarRoomCount(room),onlineLabel=count===null?'在线人数待确认':count+' 人在线';
 const target=`data-room-id="${e(room.room)}" data-session-gen="${e(room.sessionGen)}" ${busy?'disabled':''}`;
 const reconnect=!isRelay?'':room.auto?button('room-reconnect','重新连接','refresh','small',target)
  :room.link==='failed'?button('room-retry-current','重连原房间','refresh','small',target):'';
 const head=isRelay
  ?`<div><h3 aria-label="开黑房间 · ${e(room.room)}">${icon('link')}${e(room.room)}</h3><p>${onlineLabel}${room.auto?' · 自动连接':''} · 经中继</p></div>`
  :`<div><h3 aria-label="开黑房间 · ${e(room.room)}">${icon('link')}${e(room.room)}</h3><p>${onlineLabel}${isHost?` · 口令 ${e(displayPin)}`:''}</p></div>`;
 const badge=isRelay
  ?`<span class="badge room-link${room.link==='connected'?'':' warn'}">${room.auto?'自动 · 组队房间 · ':''}${link||'中继'}</span>`
  :`<span class="badge">${isHost?'房主':'成员'}</span>`;
 const relayNotice=room.warning?e(room.warning):room.link==='reconnecting'?'连接中断，正在重连，期间分享可能延迟。':room.link==='failed'?(room.auto?'连续重连失败已停止；可先复制上面的房间码与口令，离开后本组队不再自动重连（重启助手后会重新尝试）。':'连续重连失败已停止，可在“更多”中重连原房间。'):room.auto&&autoQuiet?'暂时没看到队友：可以把上面的房间码和口令发给队友手动加入，或让队友确认也开启了自动连接。':'';
 const relayInvite=room.auto?`中继 ${room.relayUrl||''}｜房间 ${room.room}｜口令 ${displayPin}`:`中继 ${room.relayUrl||''}｜房间 ${room.room}`;
 const online=room.members.filter(member=>member.online!==false),usageCount=online.filter(member=>{try{return cleanSharedChampionUsage(member.share?.championUsage)?.usage.sampled>0;}catch{return false;}}).length;
 const usageInfo=!room.championUsage?'当前房间未同步英雄偏好，请更新房主或中继。':isRelay&&room.link!=='connected'?'英雄偏好等待重连后同步。':`英雄偏好 ${usageCount} / ${online.length} 人（含本人）。每人先归一化，再合并参考；本人位置优先使用本人的偏好。`;
 const shareInfo=`<p>点击“提议”后，阵容才会出现在投票列表，可查看对应装备、完整符文、召唤师技能与加点。成员选择与配置会自动同步，用于核对采用状态。${isRelay?'仅展示实际收到的配置，旧版队友或中继未转发时会提示缺失。':''}不会自动改动队友的阵容或客户端。</p><p data-room-usage>${usageInfo}只共享英雄场次与偏好，不含逐局战绩。</p>`;
 const inviteBlock=isRelay
  ?`<div class="room-invites room-invites-compact"><div class="room-invite-row"><button class="btn small" data-action="room-copy-relay" title="${e(relayInvite)}">${icon('copy')}邀请队友</button><details class="ui-disclosure" data-companion-disclosure="room-invite-info"><summary>邀请与共享说明</summary><p>邀请队友（复制下面的地址${room.auto?'、房间码和口令':'和房间码'}${room.auto?'':'，口令请另行告知'}）：</p><p>${room.auto?'口令由大厅共享标识派生，只用于同队汇合，不是强认证。旧版队友或派生不一致时，可按上面的地址、房间码与口令手动加入。':'队友在“中继”里填同一个中继地址、房间码和口令即可加入。'}</p>${shareInfo}</details></div>${relayNotice?`<p class="callout warning" role="status">${relayNotice}</p>`:''}</div>`
  :isHost?`<div class="room-invites"><p>邀请队友（邀请码和口令一起发）：</p><div class="chips">${invites.length?invites.map(item=>`<button data-action="room-copy-invite" data-invite="${e(item.invite)}">${icon('copy')}${e(item.name)} · ${e(item.invite)}</button>`).join(''):'<span class="bottom-note">暂未检测到局域网地址；可让队友手动扫描。</span>'}</div><div class="room-invite-foot">${button('room-refresh-addresses','刷新本机地址','refresh','quiet small')}<span class="bottom-note">口令 ${e(displayPin)}。队友在“加入房间”里粘贴完整邀请即可；裸邀请码需另填口令。</span></div></div>`
  :'';
 return `<section class="panel room-panel"><div class="panel-head">${head}${badge}<details class="room-actions-menu" data-companion-disclosure="room-actions"><summary aria-label="房间操作">更多</summary><div>${reconnect}${button('room-leave','离开房间','','quiet small')}</div></details></div>
  <div class="panel-body">
   ${inviteBlock}
   ${!isRelay?`<details class="ui-disclosure" data-companion-disclosure="room-share-info"><summary>共享内容与操作范围</summary>${shareInfo}</details>`:''}
   <div class="room-members" aria-live="polite">${room.members.map(member=>memberPresence(member,champ,name(member.nick))).join('')}</div>
   ${preparationFileControls(hasPreparationFile,preparationFileBusy)}
  </div></section>`;
}

export function roomPanel({room,client,nick='队友',transport='lan',busy=false,scanning=false,scanResults=null,error='',invite='',pin='',relayUrl=DEFAULT_RELAY_URL,relayRoom='',addresses=[],champ,hasPreparationFile=false,preparationFileBusy=false,autoEnabled=false,autoSync=true,autoError='',autoQuiet=false,streamer=false}){
 if(!room||room.mode==='idle')return roomIdle({nick,transport,busy,scanning,scanResults,error,invite,pin,relayUrl,relayRoom,autoEnabled,autoSync,autoError,autoReason:room?.autoReason,hasPreparationFile,preparationFileBusy,streamer});
 return roomActive({room,client,busy,addresses,champ,hasPreparationFile,preparationFileBusy,autoQuiet,streamer});
}

export function roomMemberBindingControls({room,client,streamer=false}){
 const gameId=currentBindingGameId(room,client);
 if(!gameId)return '';
 const displayName=roomDisplayName(room,client,streamer);
 const ownCell=client.session?.localPlayerCellId;
 const peers=(room.members||[]).filter(member=>!member.self&&member.online!==false&&member.memberId);
 const players=(client.party?.members||[]).filter(member=>!member.local&&Number.isInteger(member.cellId)&&member.cellId!==ownCell&&member.publicRiotId);
 if(!peers.length||!players.length)return '';
 const binding=memberId=>room.memberBindings?.find(member=>member.memberId===memberId);
 return `<section><h4>房间成员对应</h4><p>确认后，本机可按分路参考该队友的偏好与位置意图。</p>${peers.map(peer=>`<label>${e(displayName(peer.nick))}
 <select class="select" data-room-member-bind="${e(peer.memberId)}" data-room-id="${e(room.room)}" data-session-gen="${e(room.sessionGen)}" data-game-id="${e(gameId)}" data-member-binding-revision="${e(room.memberBindingRevision)}" aria-label="确认房间成员 ${e(displayName(peer.nick))}">
  <option value="">未确认</option>${players.map((player,i)=>{
   const role=ROLES.find(lane=>lane.id===CLIENT_POSITION_ROLES[player.firstPosition])?.name;
   const name=streamer?'玩家 '+(i+1):partyPlayerName(player,client.party.members);
   const unavailable=room.memberBindings?.some(member=>member.memberId!==peer.memberId&&member.cellId===player.cellId);
   return `<option value="${player.cellId}" ${binding(peer.memberId)?.cellId===player.cellId?'selected':''}${unavailable?' disabled':''}>${e(name+(role?' · '+role:''))}</option>`;
  }).join('')}
 </select></label>`).join('')}</section>`;
}

export function roomSender(nick,room,client,streamer){
 const label=e(roomDisplayName(room,client,streamer)(nick));
 if(!room||streamer)return label;
 return `<span data-room-sender="${e(nick)}" data-session-gen="${e(room.sessionGen)}">${label}</span>`;
}

export function roomMissingConfigurationDialog({id,role,mode,nick,champ,room,client,streamer=false}){
 const champion=champ(id),local=champion&&['rift','hex'].includes(mode);
 const reference=(value,label)=>`<button class="btn small" data-action="room-local-reference" data-id="${e(id)}" data-role="${e(role)}" data-mode="${value}">${label}</button>`;
 const controls=local?reference(mode,'查看本机参考'):!mode&&champion?`<p>未收到游戏模式，请先选择要查看的本机参考模式；这不会确认队友实际在玩的模式。</p><div class="detail-actions">${reference('rift','查看峡谷本机参考')}${reference('hex','查看海克斯本机参考')}</div>`:'<p>当前资料或模式不支持本机配置参考。</p>';
 return `<div class="modal-backdrop" data-backdrop="true"><section class="modal drawer room-configuration" role="dialog" aria-modal="true" aria-label="未收到队友配置"><header class="modal-header"><h2>${e(champion?.name||id)} · 未收到${roomSender(nick,room,client,streamer)}的配置</h2><button class="btn quiet small" data-action="close">关闭</button></header><div class="drawer-content"><p>目前只收到这位队友的英雄选择，未收到该英雄的装备、符文、召唤师技能和加点。可能是对方版本较旧、尚未分享或中继没有转发；无法据此还原队友配置。</p><p>本机参考使用你自己的资料与已保存选择，不代表队友所选，也不能作为发送方配置采用。</p>${controls}</div></section></div>`;
}

// Keep the sender's actual evidence limitation visible when sharing a plan.
// A plan, window or caution may already include the complete explanation.
function strategyEvidence(strategy){
 if(!strategy)return {why:'',notice:''};
 const why=typeof strategy.why==='string'?strategy.why.trim():'',shown=[strategy.plan,strategy.window,strategy.caution].filter(value=>typeof value==='string');
 const evidence=why&&!shown.some(value=>value.includes(why))?why:'';
 const hasUnverified=[why,...shown].some(value=>/未(?:经|做|作|进行)?[^。；\n]{0,12}(?:对局|实战)(?:验证|实测|测试)/.test(value));
 return {why:evidence,notice:hasUnverified?'':'机制整理参考，未经真实组合对局验证。'};
}
export function roomConfigurationText(config,data,from,strategy){
 const champion=data.champions.find(c=>c.id===config.champion),runes=new Map(data.runes.flatMap(t=>t.slots.flatMap(s=>s.runes.map(r=>[r.id,r.name]))));
 const names=ids=>ids.map(id=>data.items[id]?.name||`装备 #${id}`).join(' → ')||'未提供';
 const order=config.skills||config.first,coverage=order&&order.length<18?`；仅覆盖前 ${order.length} 个技能点；发送方未提供后续逐级加点，后续按游戏内可升级选项核对。`:'';
 const member=!!strategy?.members?.some(m=>m.champion===config.champion&&m.role===config.role),play=member?creativeMemberCombo(strategy,config.champion,config.role)?.play:null,evidence=strategyEvidence(strategy);
 return [`${from} 分享：${champion?.name||config.champion} · ${roleName(config.role)} · ${config.mode==='hex'?'海克斯':'峡谷'} · 资料 ${config.patch}`,
  ...(strategy?[`配合成员：${strategy.members.map(m=>roleName(m.role)+'·'+(data.champions.find(c=>c.id===m.champion)?.name||m.champion)).join('、')}`,`组合：${strategy.name}；${strategy.plan}`,...(evidence.why?[`配合依据与限制：${evidence.why}`]:[]),`窗口：${strategy.window}；停止：${strategy.caution}`,...(evidence.notice?[evidence.notice]:[])]:[]),
  ...(play?Object.values(play.stages).map(stage=>{const notice=stageVersionNotice(stage,play,data.patch);return `${stage.label}${notice?' · '+notice:''}：${stage.ownAction}\n${stage.steps.join(' → ')}\n窗口：${stage.window}\n停止：${stage.exit}`;}):strategy?[member?'旧方案未保存阶段分工。':'此英雄不在所分享组合的成员中；该英雄配置为单独参考。']:[]),
  `出门：${names(config.start)}`,`装备计划：${names(config.items)}`,`鞋子：${names(config.boots)}`,`召唤师技能：${config.spells.map(id=>data.spells[id]?.name||id).join(' / ')}`,
  `完整符文：${config.runes?config.runes.selectedPerkIds.map(id=>runes.get(id)||SHARDS[id]||`符文 #${id}`).join(' / '):'发送方未提供可用符文页'}`,
  ...(config.attributePlan?attributeLines(config.attributePlan,data.patch):[`${order?.length===3?'开局三点':'逐级加点'}：${order?order.split('').map((s,i)=>`${i+1}级 ${s}`).join(' → '):'发送方未提供后续逐级加点'}${coverage}`]),
  ...(config.priority?[`加点优先：${config.priority.split('').join(' > ')}；仍按游戏内可升级选项核对`]:[]),
  ...(config.basis?[`配置来源：${config.basis.title}；${config.basis.note}`,`符文说明：${config.basis.rune}`,`加点说明：${config.basis.skill}`]:['旧共享未提供来源说明，请与发送方核对']),
  '发送方配置快照；不代表已购买、技能就绪、联合胜率或最优配置。'].join('\n');
}
export function roomConfigurationDialog(config,data,from,strategy,{localStrategy=null,fromFile=false,room,client,streamer=false}={}){
 const c=data.champions.find(c=>c.id===config.champion),trees=new Map(data.runes.map(t=>[t.id,t])),runes=new Map(data.runes.flatMap(t=>t.slots.flatMap(s=>s.runes.map(r=>[r.id,r]))));
 const names=ids=>ids.map(id=>e(data.items[id]?.name||`装备 #${id}`)).join(' → ')||'未提供';
 let adoptionError='',adoption=null;try{adoption=roomPreparation(config,data,strategy,{localStrategy});}catch(error){adoptionError=error.message;}
 const keepsLocal=adoption?.creativePlan&&strategy&&adoption.creativePlan.id!==strategy.id;
 const page=config.runes,member=!!strategy?.members?.some(m=>m.champion===config.champion&&m.role===config.role),play=member?creativeMemberCombo(strategy,config.champion,config.role)?.play:null,evidence=strategyEvidence(strategy);
 const strategyHtml=strategy?`<section class="detail-section" data-room-section="strategy"><h3>发送方组合 · ${e(strategy.name)}</h3><p class="bottom-note">配合成员：${strategy.members.map(m=>e(roleName(m.role)+'·'+(data.champions.find(c=>c.id===m.champion)?.name||m.champion))).join('、')}</p><p>${e(strategy.plan)}</p>${evidence.why?`<p><b>配合依据与限制：</b>${e(evidence.why)}</p>`:''}<p><b>成立窗口：</b>${e(strategy.window)}</p><p class="decision-caution"><b>停止条件：</b>${e(strategy.caution)}</p>${play?duoPlayView(play,{currentPatch:data.patch}):member?'<p>旧方案未保存阶段分工。</p>':'<p>此英雄不在所分享组合的成员中；上方为单独配置。</p>'}<p class="bottom-note">保存资料 ${e(strategy.dataVersion)} · ${e(evidence.notice)}不是本局敌人或技能就绪判断。</p></section>`:'';
 const gearHtml=`<section class="detail-section" data-room-section="gear"><h3>发送方装备计划</h3><p>出门：${names(config.start)}</p><p>装备：${names(config.items)}</p><p>鞋子：${names(config.boots)}</p></section>`;
 const runeHtml=`<section class="detail-section" data-room-section="runes"><h3>发送方完整符文与碎片</h3>${page?`<p>${e(trees.get(page.primaryStyleId)?.name||`符文系 #${page.primaryStyleId}`)} / ${e(trees.get(page.subStyleId)?.name||`符文系 #${page.subStyleId}`)}</p><div class="room-runes">${page.selectedPerkIds.map(id=>`<span>${e(runes.get(id)?.name||SHARDS[id]||`未知符文 #${id}`)} <small>#${id}</small></span>`).join('')}</div>`:'<p>发送方未提供可用符文页；海克斯不应用峡谷符文。</p>'}</section>`;
 const order=config.skills||config.first;
 const skillHtml=`<section class="detail-section" data-room-section="skills"><h3>发送方召唤师技能与加点</h3>${config.priority?`<p>加点优先：${e(config.priority.split('').join(' > '))}；按游戏内可升级选项核对。</p>`:''}<p>${config.spells.map(id=>e(data.spells[id]?.name||id)).join(' / ')}</p>${config.attributePlan?attributeLines(config.attributePlan,data.patch).map(line=>`<p>${e(line)}</p>`).join(''):order?`${order.length<18?`<p>${order.length===3?'开局三点':'部分逐级参考'}：仅覆盖前 ${order.length} 个技能点；发送方未提供后续逐级加点，后续按游戏内可升级选项核对。</p>`:''}<ol class="room-skill-order">${order.split('').map((key,i)=>`<li>${i+1}级 <b>${e(key)}</b></li>`).join('')}</ol>`:'<p>发送方未提供普通逐级加点；特殊英雄属性点另行核对。</p>'}</section>`;
 const sourceHtml=`<section class="detail-section" data-room-section="source">${config.basis?`<h3>发送方配置来源 · ${e(config.basis.title)}</h3><p>${e(config.basis.note)}</p><p>符文：${e(config.basis.rune)}</p><p>加点：${e(config.basis.skill)}</p>`:'<p class="callout warning">旧共享未提供来源说明，请与发送方核对。</p>'}</section>`;
 const nav=`<nav class="room-configuration-nav" aria-label="共享配置分区">${[['runes','符文'],['skills','召唤师技能与加点'],['gear','装备'],...(strategy?[['strategy','组合职责']]:[]),['source','来源说明']].map(([section,label])=>`<button class="btn quiet small" data-action="room-configuration-jump" data-section="${section}">${label}</button>`).join('')}</nav>`;
 return `<div class="modal-backdrop" data-backdrop="true"><section class="modal drawer room-configuration" role="dialog" aria-modal="true" aria-label="发送方配置"><header class="modal-header"><h2>${e(c?.name||config.champion)} · ${roomSender(from,room,client,streamer)}的配置</h2>${fromFile?button('room-file-preview','全部成员','','quiet small'):''}<button class="btn quiet small" data-action="close">关闭</button></header><div class="drawer-content"><p class="section-copy">${e(roleName(config.role))} · ${config.mode==='hex'?'海克斯大乱斗':'召唤师峡谷'} · 发送方资料 ${e(config.patch)} · 本机资料 ${e(data.patch)}</p><p>这是点击时取得的发送方配置快照；装备是计划，符文尚未应用到你的客户端。</p>${config.patch!==data.patch?'<p class="callout warning">双方资料版本不同，名称按本机资料显示，原编号保留；先核对版本，不能采用替代符文页。</p>':''}${adoptionError?`<p class="callout warning">${e(adoptionError)}</p>`:''}<div class="detail-actions"><button class="btn small" data-action="room-copy-configuration">复制发送方配置</button><button class="btn primary small" data-action="room-adopt-configuration" ${adoptionError?'disabled':''}>采用符文${order?.length===3?'、开局三点':config.skills?'、加点':''}与召唤师技能${keepsLocal?' · 当前本机方案':play?'及组合职责':''}</button></div><p class="bottom-note">${keepsLocal?`采用到本机当前组合「${e(adoption.creativePlan.name)}」；保留本机分工，发送方组合说明另行参考。`:''}采用只编辑本机英雄配置，装备另行参考；写符文仍需在随后配置页核对英雄并明确点击替换。</p>${nav}${runeHtml}${skillHtml}${gearHtml}${strategyHtml}${sourceHtml}</div></section></div>`;
}

function preparationFileControls(hasFile,busy){return `<details class="ui-disclosure room-file-controls" data-companion-disclosure="room-file"><summary>准备文件 · ${hasFile?'已打开':'导入 / 导出'}</summary><p>导出当前英雄配置与组合分工，或打开队友发来的快照；不需要建房。文件不会自动同步，采用与写入由本人确认。</p><div class="room-actions">${button('room-file-export','导出当前准备','download','small',busy?'disabled':'')}${button('room-file-import','打开队友准备','folder','small',busy?'disabled':'')}${hasFile?button('room-file-preview','查看已打开文件','','quiet small'):''}</div></details>`;}
export function roomPreparationFileDialog(share,champ,{streamer=false}={}){return `<div class="modal-backdrop" data-backdrop="true"><section class="modal drawer room-configuration" role="dialog" aria-modal="true" aria-label="准备文件"><header class="modal-header"><h2>准备文件 · ${e(streamer?'队友':share.from)}</h2>${button('close','关闭','','quiet small')}</header><div class="drawer-content"><p>文件记录于 ${e(new Date(share.at).toLocaleString('zh-CN'))} · ${share.mode==='hex'?'海克斯大乱斗':'召唤师峡谷'}。昵称由文件提供，未验证发送者身份；这份快照不会自动更新，也不会直接替换你的阵容或写入客户端。</p><p>选择一位成员，核对配置和版本后再明确采用；装备单独参考，符文仍需本人核对英雄后点击替换。</p><div class="room-champs">${share.configurations.map(c=>`<button class="room-champ" data-action="room-file-build" data-id="${e(c.champion)}" data-role="${e(c.role)}">${champ(c.champion)?portrait(champ(c.champion),'sm'):''}<span>${e(champ(c.champion)?.name||c.champion)} · ${e(roleName(c.role))} · ${e(c.patch)}</span></button>`).join('')}</div>${share.strategy?`<p class="bottom-note">已保留组合「${e(share.strategy.name)}」及其原始分工；查看成员配置时可逐项核对。</p>`:''}</div></section></div>`;}
