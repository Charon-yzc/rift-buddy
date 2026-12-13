import test from 'node:test';import assert from 'node:assert/strict';
import {roomPanel,roomMissingConfigurationDialog} from '../src/room-view.mjs';

const champions={Ashe:{id:'Ashe',name:'艾希',icon:'ashe.png'},Garen:{id:'Garen',name:'盖伦',icon:'garen.png'}};
const champ=id=>champions[id];
const snapshot=overrides=>({mode:'host',room:'482913',pin:'123456',host:null,port:47833,members:[
 {nick:'房主',online:true,share:null,self:true},
 {nick:'队友甲',online:true,share:{lineup:[{role:'top',champion:'Garen'},{role:'jungle',champion:null},{role:'mid',champion:null},{role:'bottom',champion:'Ashe'},{role:'support',champion:null}],pick:{champion:'Garen',role:'top',mode:'rift'},at:Date.parse('2026-10-10T12:00:00Z')},self:false},
],...overrides});

test('idle room panel offers create, scan and join and keeps the editable file signature local',()=>{
 const html=roomPanel({room:null,nick:'小明',champ});
 assert.match(html,/创建房间/);assert.match(html,/扫描局域网房间/);
 assert.match(html,/id="room-nick" value="小明"/);
 assert.match(html,/id="room-invite"/);assert.match(html,/id="room-pin"/);
 assert.match(html,/data-action="room-join"/);
 assert.match(html,/不发送逐局战绩/);
 assert.match(html,/防火墙/);
 assert.doesNotMatch(html,/口令 123456/);
 assert.doesNotMatch(html,/本机游戏 ID/);
 const detected=roomPanel({room:null,nick:'小明',detectedNick:'Player11#CN1',champ});
 assert.doesNotMatch(detected,/Player11#CN1|id="room-nick"[^>]*readonly/);
 assert.match(detected,/配置文件署名/);
 assert.match(detected,/加入房间时会分配随机别名/);
});

test('scan results fill one invite and an empty scan stays honest',()=>{
 const found=roomPanel({room:null,nick:'队友',scanResults:[{room:'482913',port:47833,host:'192.168.1.5'}],champ});
 assert.match(found,/data-action="room-fill" data-invite="192\.168\.1\.5:47833#482913"/);
 assert.match(found,/房间 482913 · 192\.168\.1\.5/);
 const empty=roomPanel({room:null,nick:'队友',scanResults:[],champ});
 assert.match(empty,/没有发现房间/);
 assert.doesNotMatch(empty,/room-fill/);
});

test('automatic room flow keeps manual controls on demand and exposes manual failures',()=>{
 const options={room:null,champ,transport:'relay',autoEnabled:true,autoSync:true};
 const closed=roomPanel(options).match(/<details class="ui-disclosure room-manual"[^>]*>/)?.[0];
 assert.ok(closed);assert.doesNotMatch(closed,/\bopen\b/);
 for(const extra of [{error:'口令不匹配'},{autoError:'自动连接失败'},{relayRoom:'735291'},{autoEnabled:false},{scanResults:[]}]){
  const html=roomPanel({...options,...extra});assert.match(html,/<details class="ui-disclosure room-manual"[^>]*\bopen\b/);
 }
});

test('idle room shows only a known, actionable waiting reason above the folded manual form',()=>{
 for(const [autoReason,message] of [
  ['no-key','等待客户端提供组队标识'],['waiting-party','等待客户端确认组队'],['blocked','已手动离开本组队'],
  ['retrying','冷却中'],['room-busy','已有房间'],['connecting','正在连接'],['disabled','自动连接已关闭'],
 ]){
  const html=roomPanel({room:{mode:'idle',autoReason},autoEnabled:true,transport:'relay'});
  assert.ok(html.indexOf(message)>=0&&html.indexOf(message)<html.indexOf('room-manual'),autoReason);
 }
 const idle={mode:'idle',autoReason:'untrusted-party-key'};
 assert.doesNotMatch(roomPanel({room:idle,autoEnabled:true}),/untrusted-party-key/);
 assert.match(roomPanel({room:idle,autoEnabled:true,autoSync:false}),/客户端自动同步已关闭/);
 assert.match(roomPanel({room:{mode:'idle',autoReason:'no-key'},autoEnabled:false}),/自动连接已关闭/);
});

test('host room retains invitations and member presence without auto-shared lineup cards',()=>{
 const html=roomPanel({room:snapshot(),nick:'房主',addresses:[{name:'以太网',address:'192.168.1.5'},{name:'Radmin VPN',address:'26.31.0.7'}],champ});
 assert.match(html,/开黑房间 · 482913/);assert.match(html,/2 人在线 · 口令 123456/);
 assert.match(html,/data-invite="192\.168\.1\.5:47833#482913"/);assert.match(html,/data-invite="26\.31\.0\.7:47833#482913"/);
 assert.match(html,/房主/);assert.match(html,/队友甲/);assert.match(html,/盖伦 · 上路/);assert.match(html,/尚未选英雄/);
 assert.doesNotMatch(html,/room-build|room-publish|room-adopt-lineup|还没分享阵容/);
});

test('room preference status stays inside existing details and distinguishes actual summaries, old capability and reconnect',()=>{
 const room=snapshot({championUsage:true}),valid={version:1,mass:.85,usage:{sampled:50,counts:{Ashe:50}}};
 room.members[0].share={championUsage:valid};room.members[1].share.championUsage=valid;
 const html=roomPanel({room,champ});assert.match(html,/<details[^>]*data-companion-disclosure="room-share-info"[^>]*><summary>[\s\S]*<p data-room-usage>英雄偏好 2 \/ 2 人（含本人）/);assert.match(html,/不含逐局战绩/);
 assert.doesNotMatch(html,/<details[^>]*data-companion-disclosure="room-share-info"[^>]*\bopen\b/);
 room.members[1].share.championUsage={...valid,usage:{sampled:501,counts:{Ashe:501}}};assert.match(roomPanel({room,champ}),/英雄偏好 1 \/ 2 人/);
 assert.match(roomPanel({room:{...room,championUsage:false},champ}),/当前房间未同步英雄偏好/);
 assert.match(roomPanel({room:{...room,transport:'relay',link:'reconnecting'},champ}),/英雄偏好等待重连后同步/);
});

test('a host without detected addresses asks guests to scan instead of inventing one',()=>{
 const html=roomPanel({room:snapshot(),nick:'房主',addresses:[],champ});
 assert.doesNotMatch(html,/room-copy-invite/);
 assert.match(html,/暂未检测到局域网地址/);
});

test('members with the same synced lineup display only their own actual pick',()=>{
 const shared=snapshot().members[1].share,members=[{nick:'上路玩家',share:shared},{nick:'射手玩家',share:{...shared,pick:{champion:'Ashe',role:'bottom',mode:'rift'}}}];
 const cards=roomPanel({room:snapshot({members}),champ}).match(/<article class="room-member">.*?<\/article>/g);
 assert.equal(cards.length,2);assert.match(cards[0],/盖伦 · 上路/);assert.doesNotMatch(cards[0],/艾希/);assert.match(cards[1],/艾希 · 下路/);assert.doesNotMatch(cards[1],/盖伦/);
 assert.ok(cards.every(card=>!card.includes('data-action')));
});

test('automatic lineup snapshots never invent a confirmed personal pick',()=>{
 const share={...snapshot().members[1].share,pick:null},html=roomPanel({room:snapshot({members:[{nick:'队友',share}]}),champ});
 assert.match(html,/尚未选英雄/);assert.doesNotMatch(html,/盖伦|艾希|room-build|room-champs/);
});

test('personal presence does not promote a different synced plan to a proposal',()=>{
 const shared=snapshot().members[1].share;
 for(const pick of [{champion:'Ashe',role:'top',mode:'rift'},{champion:'Garen',role:'top',mode:'hex'}]){
  const html=roomPanel({room:snapshot({members:[{nick:'队友',share:{...shared,mode:'rift',pick}}]}),champ});
  assert.doesNotMatch(html,/room-champs|room-build|room-adopt|共享阵容不一致/);
 }
});

test('guest room never shows host credentials and escapes nicknames',()=>{
 const room=snapshot({mode:'client',pin:null,host:'192.168.1.5',members:[{nick:'<b>坏人</b>',online:true,share:null,self:true}]});
 const html=roomPanel({room,nick:'队友',addresses:[{name:'x',address:'10.0.0.2'}],champ});
 assert.doesNotMatch(html,/口令/);assert.doesNotMatch(html,/room-copy-invite/);
 assert.match(html,/&lt;b&gt;坏人&lt;\/b&gt;/);
 assert.doesNotMatch(html,/<b>坏人<\/b>/);
});

test('join errors stay visible and the panel promises no win rates',()=>{
 const html=roomPanel({room:null,nick:'队友',error:'口令是 6 位数字',champ});
 assert.match(html,/口令是 6 位数字/);
 const active=roomPanel({room:snapshot(),nick:'房主',addresses:[],champ});
 for(const text of [html,active])assert.doesNotMatch(text,/胜率|预测|上分/);
});

test('unknown lineup-only champions cannot create legacy configuration buttons',()=>{
 const room=snapshot({members:[{nick:'队友乙',online:true,share:{lineup:[{role:'mid',champion:'Vex'}],pick:null,at:Date.now()},self:true}]});
 const html=roomPanel({room,champ});assert.match(html,/队友乙/);assert.match(html,/尚未选英雄/);assert.doesNotMatch(html,/Vex|room-build/);
});

test('a missing proposal configuration still offers only an explicit local reference',()=>{
 const share={...snapshot().members[1].share,pick:null},html=roomPanel({room:snapshot({members:[{nick:'海克斯队友',share}]}),champ});
 assert.doesNotMatch(html,/room-build|room-adopt|room-champs/);
 const missing=roomMissingConfigurationDialog({id:'Ashe',role:'bottom',mode:'',nick:'海克斯队友',champ});
 assert.match(missing,/未收到游戏模式/);assert.match(missing,/data-action="room-local-reference"[^>]*data-mode="rift"/);assert.match(missing,/data-action="room-local-reference"[^>]*data-mode="hex"/);assert.doesNotMatch(missing,/room-adopt|room-copy-configuration/);
});

test('scanning and busy states disable their buttons instead of double-firing',()=>{
 const scanning=roomPanel({room:null,nick:'队友',scanning:true,champ});
 assert.match(scanning,/扫描中…/);assert.match(scanning,/data-action="room-scan"[^>]*disabled/);
 const busy=roomPanel({room:null,nick:'队友',busy:true,champ});
 assert.match(busy,/data-action="room-host"[^>]*disabled/);
 assert.match(busy,/data-action="room-join"[^>]*disabled/);
});

test('host panel offers address refresh and explains explicit proposal creation',()=>{
 const html=roomPanel({room:snapshot(),nick:'房主',addresses:[{name:'以太网',address:'10.0.0.2'}],champ});
 assert.match(html,/data-action="room-refresh-addresses"/);
 assert.match(html,/点击“提议”后，阵容才会出现在投票列表/);
 assert.match(html,/aria-live="polite"/);
});

test('an unsupported synced mode cannot create a preparation action',()=>{
 for(const mode of ['aram','hex']){
  const room=snapshot({members:[{nick:'队友',share:{lineup:[{role:'mid',champion:'Ahri'}],pick:{champion:'Ahri',role:'mid',mode}}}]});
  assert.doesNotMatch(roomPanel({room,champ}),/room-build|room-prepare|room-adopt-lineup/);
 }
});

test('the idle panel offers both transports and says which one is selected',()=>{
 const html=roomPanel({room:null,nick:'小明',champ});
 assert.match(html,/data-action="room-transport" data-id="lan" aria-pressed="true"/);
 assert.match(html,/data-action="room-transport" data-id="relay" aria-pressed="false"/);
 assert.match(html,/同一网络或虚拟局域网内共享阵容/);
 assert.match(html,/data-action="room-host"/);
 assert.doesNotMatch(html,/room-relay-join/);
 const relay=roomPanel({room:null,nick:'小明',transport:'relay',champ});
 assert.match(relay,/data-action="room-transport" data-id="relay" aria-pressed="true"/);
 assert.match(relay,/data-action="room-transport" data-id="lan" aria-pressed="false"/);
 assert.match(relay,/经中继跨网共享阵容/);
 assert.match(relay,/data-action="room-relay-join"/);
 assert.doesNotMatch(relay,/room-host|room-scan|room-invite/);
});

test('the relay form preserves a custom address and suggests the shared default with concrete joining instructions',()=>{
 const html=roomPanel({room:null,nick:'队友',transport:'relay',relayUrl:'wss://room.example.com',relayRoom:'482913',pin:'123456',champ});
 assert.match(html,/id="room-relay-url" value="wss:\/\/room\.example\.com"/);
 assert.match(html,/id="room-relay-room" value="482913"/);
 assert.match(html,/id="room-pin" value="123456"/);
 assert.match(html,/id="room-relay-url"/);
 assert.match(html,/强身份认证/);
 const empty=roomPanel({room:null,nick:'队友',transport:'relay',champ});
 assert.match(empty,/id="room-relay-url" value="wss:\/\/rift-buddy-room\.3-27-9-233\.sslip\.io"/);
 assert.match(empty,/inputmode="numeric" maxlength="6"/);assert.match(empty,/type="password"/);assert.match(empty,/口令只私下告知/);
 assert.match(empty,/阵容、配置与英雄场次摘要会共享给同房间成员和中继运营者/);
 assert.match(empty,/data-action="room-relay-join"/);
 const cleared=roomPanel({room:null,transport:'relay',relayUrl:'',champ});assert.match(cleared,/id="room-relay-url" value=""/,'editing/clearing must not silently refill the field');
});

test('the default relay shares full configuration while missing peer fields remain explicit',()=>{
 const idle=roomPanel({room:null,transport:'relay',champ});
 assert.match(idle,/阵容、配置与英雄场次摘要会共享给同房间成员和中继运营者/);assert.doesNotMatch(idle,/仅共享英雄阵容|不转发装备/);
 const relay=snapshot({mode:'client',transport:'relay',relayUrl:'wss://room.riftbuddy.dpdns.org',link:'connected'});
 const active=roomPanel({room:relay,champ});
 assert.match(active,/room-link">已连接/);assert.match(active,/点击“提议”后，阵容才会出现在投票列表/);
 assert.doesNotMatch(active,/room-build|room-publish/);
 assert.match(active,/仅展示实际收到的配置/);assert.doesNotMatch(active,/默认中继只发送阵容|不转发装备/);
 const custom=roomPanel({room:null,transport:'relay',relayUrl:'wss://example.com',champ});
 assert.match(custom,/阵容、配置与英雄场次摘要会共享给同房间成员和中继运营者/);
});

test('missing peer configuration requires a separate local reference click and cannot offer adoption',()=>{
 const html=roomMissingConfigurationDialog({id:'Garen',role:'top',mode:'rift',nick:'<队友>',champ});
 assert.match(html,/aria-label="未收到队友配置"/);assert.match(html,/未收到&lt;队友&gt;的配置/);
 assert.match(html,/本机参考不代表队友所选|不代表队友所选/);
 assert.match(html,/data-action="room-local-reference" data-id="Garen" data-role="top" data-mode="rift"/);
 assert.doesNotMatch(html,/data-action="room-adopt-configuration"|data-action="room-copy-configuration"/);
 for(const [id,mode] of [['Unknown','rift'],['Garen','aram']]){
  const unsupported=roomMissingConfigurationDialog({id,role:'top',mode,nick:'队友',champ});
  assert.doesNotMatch(unsupported,/data-action="room-local-reference"/);
 }
});

test('received peer configurations do not generate another automatic lineup list',()=>{
 const received=snapshot().members[1],html=roomPanel({room:snapshot({mode:'client',transport:'relay',link:'connected',members:[{...received,share:{...received.share,configurations:[{champion:'Garen',role:'top',mode:'rift'}]}}]}),champ});
 assert.match(html,/盖伦 · 上路/);assert.doesNotMatch(html,/room-build|符文与加点|艾希|room-champs/);
});

test('an active relay room shows the link state and never a LAN invite code',()=>{
 const room=snapshot({mode:'client',transport:'relay',pin:null,port:null,relayUrl:'wss://room.example.com',link:'connected',members:[{nick:'我',online:true,share:null,self:true},{nick:'队友甲',online:true,share:{lineup:[{role:'top',champion:'Garen'},{role:'jungle',champion:null},{role:'mid',champion:null},{role:'bottom',champion:'Ashe'},{role:'support',champion:null}],pick:null,at:Date.now()},self:false}]});
 const html=roomPanel({room,nick:'我',addresses:[{name:'以太网',address:'10.0.0.2'}],champ});
 assert.match(html,/经中继/);
 assert.match(html,/room-link">已连接/);
 assert.match(html,/data-action="room-copy-relay"/);
 assert.match(html,/中继 wss:\/\/room\.example\.com｜房间 482913/);
 assert.doesNotMatch(html,/room-copy-invite|room-refresh-addresses/);
 // The pin itself must never reach the relay panel: the relay only ever saw
 // its hash, so there is nothing honest to display.
 assert.doesNotMatch(html,/口令\s*123456/);
 assert.doesNotMatch(html,/data-action="room-build"/);
 assert.match(html,/aria-live="polite"/);
});

test('a dropped relay link says so instead of pretending the room is fine',()=>{
 const html=roomPanel({room:snapshot({mode:'client',transport:'relay',pin:null,port:null,relayUrl:'wss://room.example.com',link:'reconnecting'}),nick:'我',champ});
 assert.match(html,/room-link warn">重连中/);
 assert.match(html,/正在重连/);
});

test('a final relay refusal shows its specific escaped reason before generic retry advice',()=>{
 const room=snapshot({mode:'client',transport:'relay',link:'failed',relayUrl:'wss://room.example.com',warning:'请更新助手 <b>完整方案</b>'});
 const html=roomPanel({room,champ});
 assert.match(html,/请更新助手 &lt;b&gt;完整方案&lt;\/b&gt;/);
 assert.doesNotMatch(html,/<b>完整方案<\/b>|连续重连失败已停止/);
});

test('the automatic party room shows its derived code, pin and honest fallbacks',()=>{
 const idle=roomPanel({room:null,transport:'relay',champ});
 assert.match(idle,/id="room-auto"/);assert.doesNotMatch(idle,/id="room-auto" checked/);
 assert.match(idle,/自动连接组队房间/);assert.match(idle,/默认开启/);
 assert.match(idle,/data-action="room-relay-join"/);
 const on=roomPanel({room:null,transport:'relay',autoEnabled:true,champ});
 assert.match(on,/id="room-auto" checked/);assert.doesNotMatch(on,/当前关闭/);
 const failed=roomPanel({room:null,transport:'relay',autoEnabled:true,autoError:'<b>中继没有回应</b>',champ});
 assert.match(failed,/&lt;b&gt;中继没有回应&lt;\/b&gt;/);
 assert.doesNotMatch(failed,/<b>/);
 const revoked=roomPanel({room:null,transport:'relay',autoEnabled:false,autoError:'中继没有回应',champ});
 assert.doesNotMatch(revoked,/上次自动连接失败/,'a revoked switch must not promise a retry');
 const unsynced=roomPanel({room:null,transport:'relay',autoEnabled:true,autoSync:false,autoError:'中继没有回应',champ});
 assert.doesNotMatch(unsynced,/上次自动连接失败/,'no poll runs with sync off, so nothing will retry');
 assert.match(unsynced,/自动同步已关闭，自动连接不会触发/);
 assert.ok(idle.indexOf('id="room-relay-room"')<idle.indexOf('id="room-auto"'),'manual join is immediately available before optional automatic connection');
});

test('an automatic relay room copies the derived pin and admits when nobody else arrived',()=>{
 const room=snapshot({mode:'client',transport:'relay',link:'connected',relayUrl:'wss://room.example.com',auto:true,pin:'654321',members:[{nick:'我',online:true,share:null,self:true}]});
 const html=roomPanel({room,nick:'我',champ});
 assert.match(html,/自动 · 组队房间 · 已连接/);
 assert.match(html,/1 人在线 · 自动连接 · 经中继/);
 assert.match(html,/中继 wss:\/\/room\.example\.com｜房间 482913｜口令 654321/);
 assert.match(html,/口令由大厅共享标识派生，只用于同队汇合，不是强认证/);
 assert.match(html,/旧版队友或派生不一致时，可按上面的地址、房间码与口令手动加入。/);
 assert.doesNotMatch(html,/暂时没看到队友/);
 const quiet=roomPanel({room,nick:'我',champ,autoQuiet:true});
 assert.match(quiet,/暂时没看到队友：可以把上面的房间码和口令发给队友手动加入，或让队友确认也开启了自动连接。/);
 // A manual room never borrows the automatic hint or its failure advice, and
 // its copy text never carries a pin.
 const manual=roomPanel({room:snapshot({mode:'client',transport:'relay',link:'connected',relayUrl:'wss://room.example.com',pin:'123456',members:[{nick:'我',online:true,share:null,self:true}]}),nick:'我',champ,autoQuiet:true});
 assert.doesNotMatch(manual,/暂时没看到队友/);
 assert.match(manual,/中继 wss:\/\/room\.example\.com｜房间 482913/);
 assert.match(manual,/邀请队友（复制下面的地址和房间码，口令请另行告知）：/);
 assert.doesNotMatch(manual,/口令 123456/);
 const failedLink=roomPanel({room:snapshot({mode:'client',transport:'relay',link:'failed',relayUrl:'wss://room.example.com',auto:true,pin:'654321',members:[{nick:'我',online:true,share:null,self:true}]}),nick:'我',champ});
 assert.match(failedLink,/连续重连失败已停止；可先复制上面的房间码与口令，离开后本组队不再自动重连（重启助手后会重新尝试）。/);
});

test('RB-02 only stopped manual relay sessions offer retry and stale counts stay hidden',()=>{
 const panel=opts=>roomPanel({room:snapshot({sessionGen:12,...opts}),champ});
 for(const mode of ['host','client'])assert.doesNotMatch(panel({mode,transport:'lan'}),/room-reconnect|room-retry-current/);
 const relay={mode:'client',transport:'relay',auto:false};
 assert.doesNotMatch(panel({...relay,link:'connected'}),/room-reconnect|room-retry-current/);
 for(const link of ['reconnecting','failed']){
  const html=panel({...relay,link});assert.match(html,/在线人数待确认/);assert.doesNotMatch(html,/2 人在线|room-reconnect/);
  if(link==='failed'){assert.match(html,/room-retry-current/);assert.match(html,/data-session-gen="12"/);}
  else assert.doesNotMatch(html,/room-retry-current/);
 }
 assert.match(panel({...relay,auto:true,link:'connected'}),/room-reconnect/);
 assert.match(roomPanel({room:null,champ}),/开启自动/);
});
