import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

// The room IPC surface spans three files that cannot run together on this
// machine (Electron smoke tests are Windows-only), so pin the names
// statically: preload, main guards and renderer usage must all agree.
test('every room IPC channel exposed by preload has a guarded handler in main',async()=>{
 const preload=await fs.readFile(new URL('../electron/preload.cjs',import.meta.url),'utf8');
 const main=await fs.readFile(new URL('../electron/main.cjs',import.meta.url),'utf8');
 const roomKernel=await fs.readFile(new URL('../electron/kernel/room-coordinator.cjs',import.meta.url),'utf8');
 const app=await fs.readFile(new URL('../src/app.mjs',import.meta.url),'utf8');
 const roomActions=await fs.readFile(new URL('../src/controllers/room-actions.mjs',import.meta.url),'utf8');
 const rendererRoom=app+'\n'+roomActions;
 const exposed=[...preload.matchAll(/ipcRenderer\.invoke\('([a-z-]+)'/g)].map(m=>m[1]).filter(name=>name.startsWith('room-'));
 assert.deepEqual(exposed.sort(),['room-addresses','room-ballot','room-host','room-join','room-leave','room-publish','room-reconnect','room-relay','room-scan','room-status']);
 assert.match(main,/createRoomCoordinator\(\{/,'main must mount room-coordinator kernel');
 for(const channel of exposed)assert.match(roomKernel,new RegExp(`'${channel}':`),`${channel} is exposed but not registered in room-coordinator`);
 assert.match(main,/publishWindows\('room-update'/,'main must broadcast room updates to both app windows');
 assert.match(preload,/ipcRenderer\.on\('room-update'/,'preload must subscribe to room updates');
 const used=[...new Set([...rendererRoom.matchAll(/api\.(room[A-Z]\w*|onRoomUpdate)/g)].map(m=>m[1]))];
 assert.ok(used.length>=8,`expected the renderer to use the full room API, saw ${used.join(',')}`);
 for(const name of used)assert.match(preload,new RegExp(`\\b${name}:`),`${name} is used by the renderer but not exposed in preload`);
});
test('the automatic room decoration wraps updates, guards, leave state and the client poll',async()=>{
 const main=await fs.readFile(new URL('../electron/main.cjs',import.meta.url),'utf8');
 const roomKernel=await fs.readFile(new URL('../electron/kernel/room-coordinator.cjs',import.meta.url),'utf8');
 assert.match(main,/import\('\.\.\/src\/core\/room-auto\.mjs'\)/,'main must load the auto room core');
 assert.match(roomKernel,/publishRoomUpdate\(decorateRoom\(snapshot\)\)/,'room updates must carry the auto marker');
 assert.match(roomKernel,/'room-status':[\s\S]{0,260}?decorateRoom\(roomService\.snapshot\(\)\)/,'room-status must return a decorated snapshot');
 assert.match(roomKernel,/'room-leave':[\s\S]{0,420}?closeAutoRoom\('manual'\);[\s\S]{0,240}?return roomService \? decorateRoom\(/,'room-leave must return a decorated snapshot');
 assert.match(roomKernel,/'room-publish':[\s\S]{0,600}?return decorateRoom\(/,'room-publish must return a decorated snapshot');
 assert.match(roomKernel,/roomAutoBlockedKey = roomAutoKey;\s*closeAutoRoom\('manual'\);/,'a manual leave must not be undone by the next poll');
 assert.match(roomKernel,/roomService\.leave\(\);\s*roomAutoError = '';\s*roomAutoFailedKey = null;\s*roomAutoFailedUntil = 0;/,'leaving a manual room also clears the automatic failure');
 assert.match(main,/queueRoomAuto\(\)/,'the client poll must feed the auto room step');
 assert.match(roomKernel,/auto: !!roomAutoKey && !!roomAutoPin/,'only an established auto room may be marked as one');
 assert.match(roomKernel,/autoRoomDecision\(\{[\s\S]{0,120}?enabled,[\s\S]{0,80}?connected: !!client\?\.connected/);
 assert.match(roomKernel,/forcedRoomNick = wanted =>[\s\S]{0,100}?autoRoomNick\(\{identity: getLatestClient\(\)\?\.own/,'manual rooms must force the detected game id over the typed nickname');
 assert.match(roomKernel,/decision\.key === roomAutoKey && decision\.reason === 'connected'/,'a nickname upgrade runs only in a steady connected auto room');
 assert.match(roomKernel,/roomNickInUse !== detected && rank > roomNickSourceRank/,'a fallback nick upgrades toward the detected game id, never away from a name');
 assert.match(roomKernel,/Number\(client\.party\?\.lobbyCount\) >= 1 && client\.party\?\.key\) roomAutoGoneSince = null/,'an unreadable identifier counts as missing evidence');
 assert.match(roomKernel,/blockedKey: roomAutoBlockedKey,[\s\S]{0,60}?failedKey: roomAutoFailedKey,[\s\S]{0,60}?failedRetryAt: roomAutoFailedUntil/);
 assert.match(roomKernel,/identity: client\?\.own, savedNick: prefs\.roomNick/,'the room nickname comes from the public game id');
 assert.match(roomKernel,/roomAutoGoneSince = roomAutoGoneSince \?\? now\(\)/);
 assert.match(roomKernel,/roomAutoOfflineSince = roomAutoOfflineSince \?\? now\(\)/);
 assert.match(roomKernel,/if \(roomAutoKey && roomService && roomService\.snapshot\(\)\.mode === 'idle'\) \{[\s\S]{0,100}?roomAutoKey = null;/,'a service that went idle must release the key');
 assert.match(roomKernel,/roomAutoError = error\?\.message \|\| '自动连接失败';[\s\S]{0,300}?publishRoomUpdate\(/,'a relay failure must reach the panel');
 assert.match(roomKernel,/roomAutoError = '房间码派生失败';[\s\S]{0,200}?publishRoomUpdate\(/,'a derivation failure must reach the panel');
 assert.match(roomKernel,/roomAutoFailedKey = key;\s*roomAutoFailedUntil = now\(\) \+ autoRetryMs;/,'a relay failure must earn a backoff');
 assert.match(roomKernel,/roomAutoError = '';\s*roomAutoCode = derived\.code;\s*roomAutoPin = derived\.pin;/,'the derived code must be claimed before the handshake so a leave can abort it');
 assert.match(roomKernel,/snapshot\.room === roomAutoCode\) \{[\s\S]{0,80}?roomService\?\.leave\(\);/,'a manual room inside the claim window is not ours to close');
 assert.match(roomKernel,/if \(roomAutoBlockedKey && client\?\.party\?\.key && client\.party\.key !== roomAutoBlockedKey\) \{[\s\S]{0,60}?roomAutoBlockedKey = null;/,'a different party lifts the manual-leave block');
});
test('only this process keeps the lobby identifier and the auto room closes with its switch',async()=>{
 const main=await fs.readFile(new URL('../electron/main.cjs',import.meta.url),'utf8');
 const roomKernel=await fs.readFile(new URL('../electron/kernel/room-coordinator.cjs',import.meta.url),'utf8');
 assert.match(main,/const forRenderer=client=>\{/,'the renderer must not receive the lobby identifier');
 assert.match(main,/const \{own,party,\.\.\.rest\}=client,\{key,\.\.\.cleanParty\}=party\|\|\{\};/,'the identity used as the room nickname must be stripped');
 assert.match(main,/return \{\.\.\.rest,.*\.\.\.\(party\?\{party:cleanParty\}:\{\}\)\};/,'a missing party must stay missing');
 for(const boundary of [/publishWindows\('client-update',forRenderer\(latestClient\)\)/,/guard\('client-status',async force=>forRenderer\(await status\(force\)\)\)/,/guard\('authorize-client'[\s\S]{0,200}?forRenderer\(await status\(true\)\)/,/guard\('window-info'[\s\S]{0,300}?client:forRenderer\(latestClient\)/])assert.match(main,boundary,'every renderer-facing client snapshot must be stripped');
 const bootstrap=main.slice(main.indexOf(" guard('bootstrap'"),main.indexOf(' const {windowInfo}'));
 assert.match(bootstrap,/return \{[^\n]*client:forRenderer\(latestClient\)/,'bootstrap must return only the stripped client snapshot');
 const saveHandler=main.slice(main.indexOf("guard('save-state'"),main.indexOf("const {createClientSync}"));
 assert.ok(saveHandler.indexOf('closeAutoRoomIfRevoked();')>=0&&saveHandler.indexOf('closeAutoRoomIfRevoked();')<saveHandler.indexOf('guide.publish()'),'turning the switch or sync off must close the auto room before publishing');
 assert.match(roomKernel,/if \(had \|\| hadError\) \{[\s\S]{0,160}?publishRoomUpdate\(/,'revoking must also refresh the panel');
 const importHandler=main.slice(main.indexOf(" guard('import-state'"),main.indexOf(' Menu.setApplicationMenu(null)'));
 assert.match(importHandler,/const merged=storage\.mergeState\(current,incoming,data\.champions\)/,'backup import must merge against the current state');
 assert.match(importHandler,/return merged;\}\);closeAutoRoomIfRevoked\(\);publishWindows\('presentation-update'/,'an imported backup must close any revoked room after saving and before publishing');
 assert.match(roomKernel,/prefs\?\.roomAuto === true && prefs\?\.autoSync !== false/,'automatic rooms follow the client poll switch');
 assert.match(roomKernel,/roomAutoCancelledKey = roomAutoKey;/,'a local close must be distinguishable from a relay failure');
 assert.match(roomKernel,/if \(roomAutoBlockedKey !== key && roomAutoCancelledKey !== key\)/,'a local close must not be reported as a relay failure');
 assert.match(roomKernel,/if \(roomAutoKey !== key\) return;/,'a leave during the derivation must abort the attempt');
});
test('the renderer wires the automatic room toggle, copy text and quiet hint',async()=>{
 const app=await fs.readFile(new URL('../src/app.mjs',import.meta.url),'utf8');
 const roomActions=await fs.readFile(new URL('../src/controllers/room-actions.mjs',import.meta.url),'utf8');
 assert.match(app,/if\(el\.id==='room-auto'\)\{saved\.preferences\.roomAuto=el\.checked;persist\(\);render\(\);(?:return;)?\}/);
 assert.match(app,/autoEnabled:saved\.preferences\.roomAuto===true/);
 assert.match(app,/autoQuiet:roomAutoQuiet&&\(room\?\.members\?\.length\?\?0\)<=1/);
 assert.match(roomActions,/s\.room\?\.auto[\s\S]{0,40}`开黑搭子组队房间/);
 assert.match(app,/noteRoomSnapshot\(snapshot\)|applyRoomSnapshot\(snapshot\)/,'room updates must feed the quiet hint');
 assert.match(app,/onRoomUpdate\?\.\(snapshot=>\{[^}]*?\bapplyRoomSnapshot\(snapshot\);/,'live updates must go through the shared snapshot handler');
 assert.match(app,/applyRoomSnapshot\(room\)/,'a rebuilt window must start the quiet hint from its boot snapshot');
 assert.match(app,/if\(identity!==roomShareRoom\|\|\(\!wasActive&&identity\)\)\{roomShareRoom=identity;roomShareSig='';if\(identity\)scheduleRoomPublish\(\);\}/,'a rebuilt or reconnected room must hear the current share again');
 assert.match(app,/roomQuietTimer=setTimeout\(\(\)=>\{roomQuietTimer=null;roomAutoQuiet=true;/,'the quiet hint needs its timer');
 assert.match(roomActions,/地址、房间码和口令已复制；可直接发给队友手动加入/,'the automatic copy toast is part of the contract');
 assert.match(app,/autoSync:saved\.preferences\.autoSync!==false/,'the panel must know whether client sync is on');
});
