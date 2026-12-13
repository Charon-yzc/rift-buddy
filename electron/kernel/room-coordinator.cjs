'use strict';

const os = require('node:os');
const {hasPublicIdentity} = require('../../src/core/client-party.mjs');

const emptyRoom = () => ({mode: 'idle', members: [], transport: 'relay'});

function createRoomCoordinator({
 guard,
 createRoomService,
 scanRooms,
 initialRelayUrl,
 deriveAutoRoom,
 autoRoomNick,
 autoRoomDecision,
 decorateAutoRoom,
 autoRoomPhases,
 autoRetryMs,
 roomBallotCore,
 loadBallotRules,
 getState,
 getLatestClient,
 getRoomAccount = () => null,
 getPublicGameId = () => null,
 getSaveTask,
 saveCurrentState,
 refreshStatus,
 getRoomUsagePublisher,
 publishRoomUpdate: emitRoomUpdate,
 onServiceChange = () => {},
 diagnostic = () => {},
 networkInterfaces = () => os.networkInterfaces(),
 now = () => Date.now(),
}) {
 let roomService = null;
 let roomActionRevision = 0;
 let roomSessionGen = 0;
 let enablingRoomReconnect = null;
 const pendingRoomSwitchOff = new Set();

 const trackRoomSwitchOff = task => {
  pendingRoomSwitchOff.add(task);
  const finished = () => pendingRoomSwitchOff.delete(task);
  task.then(finished, finished);
 };

 const observeRoomPreferences = (previous, next) => {
  if (
   (previous.roomAuto === true && next.roomAuto === false) ||
   (previous.autoSync !== false && next.autoSync === false)
  ) {
   roomActionRevision++;
  }
 };

 // Automatic party room (CHA-71): the lobby identifier the current auto room
 // was derived from, plus the state needed to decide when to stop. Manual
 // rooms never set roomAutoKey and are never touched by the poll below.
 let roomAutoKey = null;
 let roomAutoCode = null;
 let roomAutoPin = null;
 let roomAutoBlockedKey = null;
 let roomAutoCancelledKey = null;
 let roomAutoFailedKey = null;
 let roomAutoFailedUntil = 0;
 let roomAutoError = '';
 let roomAutoGoneSince = null;
 let roomAutoOfflineSince = null;
 let roomAutoTask = Promise.resolve();
 let roomAutoRunning = false;
 let roomAutoRequested = false;
 let lastIdleSignature = 'null';

 const publishRoomUpdate = snapshot => {
  const idle = !snapshot || snapshot.mode === 'idle' ? JSON.stringify(snapshot) : '';
  if (idle && idle === lastIdleSignature) return;
  lastIdleSignature = idle;
  emitRoomUpdate(snapshot);
 };

 let roomBallot = null;
 let roomPublicShare = null;
 let ballotRoom = '';
 let roomBallotRound = 0;
 let memberContext = '';
 let memberRoster = '';
 let bindingsSuspended = false;
 let memberRevision = 0;
 let lastMembers = '';
 let memberBindingObservedAt = '';
 const memberBindings = new Map();

 function localBindings(snapshot){
  const client = getLatestClient();
  const ownCell = client?.session?.localPlayerCellId;
  const self = snapshot?.members?.find(member => member.self);
  const account = getRoomAccount({pending: true});
  const gameId = client?.connected && client.phase === 'ChampSelect' ? getPublicGameId(client) : null;
  const available = snapshot && snapshot.mode !== 'idle' && (snapshot.transport !== 'relay' || snapshot.link === 'connected');
  const candidate = available && gameId && account?.key && Number.isInteger(ownCell) && self?.memberId && snapshot.room
   ? JSON.stringify([roomSessionGen,snapshot.room,self.memberId,account.key,gameId,ownCell])
   : '';
  const bound = candidate && !account.verifying &&
   getRoomUsagePublisher()?.allows?.(roomService,roomSessionGen,{memberId:self.memberId,room:snapshot.room});
  const context = bound ? candidate : '';
  // A periodic account probe temporarily hides the bindings. Keep them in
  // memory only so the same confirmed account and roster can resume.
  const suspended = !!candidate && account.verifying === true && candidate === memberContext;
  const retained = suspended ? candidate : context;
  if (retained !== memberContext) {
   memberContext = retained;
   memberBindings.clear();
  }
  const peers = (snapshot?.members || []).filter(member => !member.self && member.online !== false && member.memberId);
  const uniquePeer = id => peers.filter(peer => peer.memberId === id).length === 1;
  const players = (client?.party?.status === 'known' ? client.party.members || [] : []).filter(member => {
   if (member.local || member.cellId === ownCell || !Number.isInteger(member.cellId) || !member.publicRiotId) return false;
   const cells = client.session?.myTeam?.filter(player => player.cellId === member.cellId);
   return cells?.length === 1 && hasPublicIdentity(cells[0]);
  });
  const playerAt = cell => players.filter(player => player.cellId === cell).length === 1
   ? players.find(player => player.cellId === cell)
   : null;
  for (const [id,binding] of memberBindings) {
   const player = playerAt(binding.cellId);
   if (!uniquePeer(id) || player?.publicRiotId !== binding.publicRiotId) memberBindings.delete(id);
  }
  const eligiblePlayers = players.filter(player => playerAt(player.cellId) === player);
  const roster = JSON.stringify([
   eligiblePlayers.map(player => [player.cellId,player.publicRiotId]).sort(([a],[b]) => a-b),
   peers.filter(peer => uniquePeer(peer.memberId)).map(peer => peer.memberId).sort(),
  ]);
  if ((suspended || bindingsSuspended) && roster !== memberRoster) memberBindings.clear();
  memberRoster = roster;
  bindingsSuspended = suspended;
  const bindings = [...memberBindings].map(([memberId,{cellId}]) => ({memberId,cellId}));
  const members = JSON.stringify([context,context ? [roster,bindings] : null]);
  if (members !== lastMembers) {
   lastMembers = members;
   memberRevision++;
   memberBindingObservedAt = client?.receivedAt || '';
  }
  return {gameId, context, uniquePeer, playerAt, bindings};
 }

 const clearRoomBallot = () => {
  roomBallotRound++;
  roomBallot = null;
  roomService?.clearBallot();
 };

 const decorateRoom = snapshot => {
  const identity = snapshot?.mode === 'idle' ? '' : snapshot?.room || '';
  if (identity !== ballotRoom) {
   roomBallot = null;
   roomPublicShare = null;
   ballotRoom = identity;
  }
  const decision = snapshot?.mode === 'idle' ? decideRoomAuto(getLatestClient(), snapshot) : null;
  const reason = decision?.action === 'join' ? 'connecting' : decision?.reason;
  const retrying = reason === 'retrying';
  const decorated = decorateAutoRoom(snapshot, {
   auto: !!roomAutoKey && !!roomAutoPin,
   pin: roomAutoPin,
   reason,
   error: retrying ? roomAutoError : '',
   retryAt: retrying ? roomAutoFailedUntil : null,
  });
  const local = localBindings(snapshot);
  return snapshot && snapshot.mode !== 'idle'
   ? {...decorated, sessionGen: roomSessionGen, memberBindingRevision: memberRevision, ...(local.context ? {
    memberBindingGameId: local.gameId, memberBindingObservedAt, memberBindings: local.bindings,
   } : {})}
   : decorated;
 };

 const idleRoomStatus = () => {
  const snapshot = decorateRoom(emptyRoom());
  return snapshot.autoReason ? snapshot : null;
 };

 const publishIdleAutoRoom = () => {
  const snapshot = roomService?.snapshot();
  if (!snapshot || snapshot.mode === 'idle') publishRoomUpdate(snapshot ? decorateRoom(snapshot) : idleRoomStatus());
 };

 let localBindingSignature = '';
 function observeMemberBindings(){
  const snapshot = roomService?.snapshot();
  if (!snapshot || snapshot.mode === 'idle') return;
  const decorated = decorateRoom(snapshot);
  const signature = JSON.stringify([decorated.sessionGen,decorated.memberBindingRevision]);
  if (signature !== localBindingSignature) {
   localBindingSignature = signature;
   publishRoomUpdate(decorated);
  }
 }

 const closeAutoRoom = reason => {
  if (!roomAutoKey) return false;
  roomSessionGen++;
  roomAutoCancelledKey = roomAutoKey;
  // A room the user created by hand inside the claim window is not ours to close.
  const snapshot = roomService?.snapshot();
  if (!snapshot || snapshot.mode === 'idle' || snapshot.room === roomAutoCode) {
   try { roomService?.leave(); } catch {}
  }
  roomAutoKey = null;
  roomAutoCode = null;
  roomAutoPin = null;
  roomAutoError = '';
  roomAutoFailedKey = null;
  roomAutoFailedUntil = 0;
  diagnostic(`auto room left (${reason})`);
  return true;
 };

 const closeAutoRoomIfRevoked = () => {
  const prefs = getState().preferences;
  if (prefs.roomAuto === true && prefs.autoSync !== false) return false;
  const had = closeAutoRoom('preference');
  const hadError = !!roomAutoError;
  roomAutoError = '';
  roomAutoFailedKey = null;
  roomAutoFailedUntil = 0;
  if (had || hadError) {
   publishRoomUpdate(decorateRoom(roomService ? roomService.snapshot() : emptyRoom()));
  } else publishIdleAutoRoom();
  return true;
 };

 const beginRoom = () => {
  if (roomService) {
   if (roomService.snapshot().mode !== 'idle') throw Error('请先离开当前房间');
   roomService.dispose();
   roomService = null;
   onServiceChange(null);
  }
  const generation = roomSessionGen;
  const service = createRoomService({
   nick: autoRoomNick(),
   allowChampionUsage: identity => generation === roomSessionGen && getRoomUsagePublisher()?.allows?.(service,generation,identity) === true,
   onUpdate: snapshot => {
    if (service !== roomService) return;
    publishRoomUpdate(decorateRoom(snapshot));
    getRoomUsagePublisher()?.sync();
   },
   diagnostic,
  });
  roomService = service;
  onServiceChange(roomService);
  getRoomUsagePublisher()?.begin?.(service,generation);
  return roomService;
 };

 const beginManualRoom = () => {
  roomActionRevision++;
  closeAutoRoom('manual-replacement');
  if (roomService && roomService.snapshot().mode !== 'idle') throw Error('请先离开当前房间');
  roomSessionGen++;
  return beginRoom();
 };

 function decideRoomAuto(client, snapshot, ts = now()) {
  const prefs = getState().preferences;
  const enabled = prefs?.roomAuto === true && prefs?.autoSync !== false;
  return autoRoomDecision({
   enabled,
   connected: !!client?.connected,
   phase: client?.phase || '',
   lobbyKey: client?.party?.key || null,
   lobbyCount: Number.isFinite(client?.party?.lobbyCount) ? client.party.lobbyCount : null,
   activeAutoKey: roomAutoKey,
   activeAutoLink: snapshot?.link,
   manualRoomActive: !!(snapshot && snapshot.mode !== 'idle' && !roomAutoKey),
   blockedKey: roomAutoBlockedKey,
   failedKey: roomAutoFailedKey,
   failedRetryAt: roomAutoFailedUntil,
   partyGoneForMs: roomAutoGoneSince === null ? null : ts - roomAutoGoneSince,
   offlineForMs: roomAutoOfflineSince === null ? null : ts - roomAutoOfflineSince,
   now: ts,
  });
 }

 const observeRoomAuto = client => {
  const prefs = getState().preferences;
  if (prefs?.roomAuto !== true || prefs?.autoSync === false) {
   roomAutoError = '';
   roomAutoFailedKey = null;
   roomAutoFailedUntil = 0;
  }
  const inWindow = !!client?.connected && autoRoomPhases.includes(client.phase);
  if (inWindow && Number(client.party?.lobbyCount) >= 1 && client.party?.key) roomAutoGoneSince = null;
  else if (inWindow) roomAutoGoneSince = roomAutoGoneSince ?? now();
  else roomAutoGoneSince = null;
  if (roomAutoBlockedKey && client?.party?.key && client.party.key !== roomAutoBlockedKey) {
   roomAutoBlockedKey = null;
  }
  if (client?.connected) roomAutoOfflineSince = null;
  else roomAutoOfflineSince = roomAutoOfflineSince ?? now();
  return decideRoomAuto(client, roomService?.snapshot());
 };

 const roomAutoStep = async client => {
  if (roomAutoKey && roomService && roomService.snapshot().mode === 'idle') {
   roomAutoKey = null;
   roomAutoCode = null;
   roomAutoPin = null;
  }
  const decision = observeRoomAuto(client);
  publishIdleAutoRoom();
  if (decision.action === 'hold') return;
  if (decision.action === 'leave') {
   closeAutoRoom(decision.reason);
   return;
  }
  if (pendingRoomSwitchOff.size) {
   await Promise.allSettled(pendingRoomSwitchOff);
   roomAutoRequested = true;
   return;
  }
  const key = decision.key;
  roomSessionGen++;
  if (decision.action === 'switch') {
   try { roomService?.leave(); } catch {}
   roomAutoCode = null;
   roomAutoPin = null;
  }
  roomAutoCancelledKey = null;
  roomAutoKey = key;
  let derived = null;
  try { derived = await deriveAutoRoom(key); } catch {}
  if (roomAutoKey !== key) return;
  while (pendingRoomSwitchOff.size) {
   await Promise.allSettled(pendingRoomSwitchOff);
   if (roomAutoKey !== key) return;
  }
  if (!derived) {
   roomAutoKey = null;
   roomAutoCode = null;
   roomAutoPin = null;
   roomAutoFailedKey = key;
   roomAutoFailedUntil = now() + autoRetryMs;
   roomAutoError = '房间码派生失败';
   publishRoomUpdate(decorateRoom(roomService ? roomService.snapshot() : emptyRoom()));
   diagnostic('auto room derive failed');
   return;
  }
  if (roomService && roomService.snapshot().mode !== 'idle') {
   roomAutoKey = null;
   roomAutoCode = null;
   roomAutoPin = null;
   diagnostic('auto room yielded to a manual room');
   return;
  }
  roomAutoError = '';
  roomAutoCode = derived.code;
  roomAutoPin = derived.pin;
  try {
   const prefs = getState().preferences;
   await beginRoom().relay({
    url: initialRelayUrl(prefs.relayUrl),
    room: derived.code,
    pin: derived.pin,
   });
  } catch (error) {
   if (roomAutoKey !== key) return;
   roomAutoKey = null;
   roomAutoCode = null;
   roomAutoPin = null;
   if (roomAutoBlockedKey !== key && roomAutoCancelledKey !== key) {
    roomAutoFailedKey = key;
    roomAutoFailedUntil = now() + autoRetryMs;
    roomAutoError = error?.message || '自动连接失败';
    publishRoomUpdate(decorateRoom(roomService ? roomService.snapshot() : emptyRoom()));
   }
   diagnostic(`auto room join failed: ${error?.message || 'unknown'}`);
   return;
  }
  if (roomAutoKey !== key) return;
  roomAutoFailedKey = null;
  roomAutoFailedUntil = 0;
  diagnostic(`auto room joined ${derived.code} (${decision.reason})`);
 };

 const queueRoomAuto = () => {
  const decision = observeRoomAuto(getLatestClient());
  if (decision.action === 'leave' || decision.action === 'switch') closeAutoRoom(decision.reason);
  roomAutoRequested = true;
  if (roomAutoRunning) return roomAutoTask;
  roomAutoRunning = true;
  roomAutoTask = (async () => {
   try {
    while (roomAutoRequested) {
     roomAutoRequested = false;
     await roomAutoStep(getLatestClient());
    }
   } catch (error) {
    diagnostic(`auto room step failed: ${error?.message || 'unknown'}`);
   } finally {
    roomAutoRunning = false;
   }
  })();
  return roomAutoTask;
 };

 const handlers = {
  'room-status': () =>
   roomService
    ? decorateRoom(roomService.snapshot())
    : idleRoomStatus(),
  'room-host': async () => decorateRoom(await beginManualRoom().host()),
  'room-join': async target => decorateRoom(await beginManualRoom().join(target || {})),
  'room-relay': async target => decorateRoom(await beginManualRoom().relay(target || {})),
  'room-bind-member': raw => {
   const snapshot = roomService?.snapshot();
   const local = localBindings(snapshot);
   if (!local.context || raw?.sessionGen !== roomSessionGen || raw.roomId !== snapshot.room || raw.gameId !== local.gameId ||
       raw.memberBindingRevision !== memberRevision ||
       !local.uniquePeer(raw.memberId)) throw Error('房间或对局已变化，请重新确认成员');
   if (raw.cellId === null) memberBindings.delete(raw.memberId);
   else {
    const player = local.playerAt(raw.cellId);
    if (!player) throw Error('当前玩家身份待确认');
    for (const [id,binding] of memberBindings) {
     if (id !== raw.memberId && binding.cellId === raw.cellId) throw Error('该玩家已经对应房间中的另一位成员');
    }
    memberBindings.set(raw.memberId,{cellId:raw.cellId,publicRiotId:player.publicRiotId});
   }
   observeMemberBindings();
   return decorateRoom(snapshot);
  },
  'room-leave': () => {
   const pendingParty = enablingRoomReconnect?.key;
   roomActionRevision++;
   if (!roomAutoKey) roomSessionGen++;
   if (!roomAutoKey && pendingParty) roomAutoBlockedKey = pendingParty;
   if (roomAutoKey) {
    roomAutoBlockedKey = roomAutoKey;
    closeAutoRoom('manual');
   } else if (roomService) {
    roomService.leave();
    roomAutoError = '';
    roomAutoFailedKey = null;
    roomAutoFailedUntil = 0;
   }
   if (!roomService) publishIdleAutoRoom();
   return roomService ? decorateRoom(roomService.snapshot()) : idleRoomStatus();
  },
  'room-publish': share => {
   const snapshot = roomService?.snapshot();
   if (
    (share && Object.hasOwn(share, 'sessionGen') && share.sessionGen !== roomSessionGen) ||
    (share?.roomId && share.roomId !== snapshot?.room)
   ) {
    throw Error('房间已切换，本次同步已取消');
   }
   if (!snapshot || snapshot.mode === 'idle') throw Error('尚未创建或加入房间');
   const {ballot, championUsage, sessionGen, roomId, ...publicShare} = share || {};
   const result = getRoomUsagePublisher().publish({...publicShare, ...(roomBallot ? {ballot: roomBallot} : {})});
   roomPublicShare = publicShare;
   return decorateRoom(result);
  },
  'room-ballot': async raw => {
   const service = roomService;
   const initial = service?.snapshot();
   const round = roomBallotRound;
   if (!initial || initial.mode === 'idle') throw Error('请先连接房间');
   const matchesRoom = snapshot =>
    !raw?.accepted ||
    ((!Object.hasOwn(raw, 'roomId') || raw.roomId === snapshot?.room) &&
     (!Object.hasOwn(raw, 'sessionGen') || raw.sessionGen === roomSessionGen));
   if (!matchesRoom(initial)) throw Error('房间或对局已变化，请重新选择候选');
   const {sanitizeRoomBallot, proposalKey, ballotVotes} =
    roomBallotCore
     ? await Promise.resolve(roomBallotCore)
     : loadBallotRules
      ? await loadBallotRules()
      : await import('../../src/core/room.mjs');
   const snapshot = roomService?.snapshot();
   if (
    service !== roomService ||
    snapshot?.mode === 'idle' ||
    snapshot?.room !== initial.room ||
    round !== roomBallotRound ||
    !matchesRoom(snapshot)
   ) {
    throw Error('房间或对局已变化，请重新选择候选');
   }
   if (!snapshot.ballots) throw Error('当前中继尚未支持投票，更新中继后重新连接即可使用');
   const previous = roomBallot || snapshot.members.find(m => m.self)?.share?.ballot;
   const input = {
    version: raw?.version,
    proposal: raw?.proposal === undefined ? previous?.proposal || null : raw.proposal,
    accepted: raw?.accepted === undefined ? previous?.accepted : raw.accepted,
   };
   const proposal = sanitizeRoomBallot({...input, vote: null})?.proposal;
   const keys = new Set(
    snapshot.members
     .filter(m => !m.self && m.online !== false)
     .map(m => m.share?.ballot?.proposal)
     .filter(Boolean)
     .map(p => proposalKey(p))
   );
   if (proposal) keys.add(proposalKey(proposal));
   const intents = ['toggleVote', 'addVote'].filter(name => raw?.[name] !== undefined);
   if (intents.length > 1 || (intents.length && (raw.votes !== undefined || raw.vote !== undefined))) {
    throw Error('投票操作格式不正确');
   }
   let votes = ballotVotes(previous);
   if (intents.length) {
    const key = raw[intents[0]];
    const removing = intents[0] === 'toggleVote' && votes.includes(key);
    if (typeof key !== 'string' || !/^[A-Za-z0-9:|]{1,260}$/.test(key)) throw Error('投票操作格式不正确');
    if (!removing && !keys.has(key)) throw Error('该候选已撤回，请重新选择');
    votes = votes.filter(value => keys.has(value) && (!removing || value !== key));
    if (!removing && !votes.includes(key)) votes.push(key);
   } else if (raw?.votes !== undefined || raw?.vote !== undefined) {
    const supplied = sanitizeRoomBallot({
     ...input,
     ...(raw.votes !== undefined ? {votes: raw.votes} : {vote: raw.vote}),
    });
    if (!supplied) throw Error('阵容候选已变化，请重新选择');
    votes = ballotVotes(supplied);
    if (votes.some(key => !keys.has(key))) throw Error('该候选已撤回，请重新选择');
   } else {
    votes = votes.filter(key => keys.has(key));
   }
   const ballot = sanitizeRoomBallot({...input, votes});
   if (!ballot) throw Error('阵容候选已变化，请重新选择');
   if (votes.length > 1 && !snapshot.multiVotes) {
    throw Error('当前中继或房主版本只支持单选投票，请更新后重新连接');
   }
   if (raw?.accepted) {
    if (!snapshot.adoptions) throw Error('此中继尚未支持采用状态，已采用的本机方案仍保留');
    const found = [ballot.proposal, ...snapshot.members.map(m => m.share?.ballot?.proposal)].find(
     p => p && proposalKey(p) === ballot.accepted.key
    );
    if (!found?.lineup.some(s => s.role === ballot.accepted.role && s.champion)) {
     throw Error('采用的候选或本人分路已变化，请重新选择');
    }
   }
   const publicShare = roomPublicShare || snapshot.members.find(m => m.self)?.share || {lineup: [], pick: null, mode: 'rift'};
   const result = getRoomUsagePublisher().publish({...publicShare, ballot});
   roomBallot = ballot;
   return decorateRoom(result);
  },
  'room-scan': () => scanRooms({excludeRoom: roomService?.snapshot().room}),
  'room-addresses': () => {
   const list = [];
   for (const [name, items] of Object.entries(networkInterfaces())) {
    for (const item of items || []) {
     if (item.family === 'IPv4' && !item.internal) list.push({name, address: item.address});
    }
   }
   return list;
  },
  'room-retry-current': async target => {
   const service = roomService, snapshot = service?.snapshot();
   if (!target || target.sessionGen !== roomSessionGen || target.roomId !== snapshot?.room ||
       roomAutoKey || snapshot?.mode !== 'client' || snapshot.transport !== 'relay' || snapshot.link !== 'failed') {
    throw Error('房间已变化或正在重连');
   }
   const action = ++roomActionRevision;
   const result = await service.retryCurrent();
   if (action !== roomActionRevision || service !== roomService || target.sessionGen !== roomSessionGen ||
       result.room !== target.roomId || result.link !== 'connected') throw Error('房间已变化，已取消重新连接');
   return decorateRoom(result);
  },
  'room-reconnect': async target => {
   const matchesTarget = () => {
    const current = roomService?.snapshot();
    if (!current || current.mode === 'idle') return !target;
    return !!roomAutoKey && current.transport === 'relay' && current.room === roomAutoCode &&
     target?.sessionGen === roomSessionGen && target.roomId === current.room;
   };
   if (!matchesTarget()) throw Error('房间已变化，请按当前状态操作');
   const initialPartyKey = getLatestClient()?.party?.key;
   const expectedAutoGeneration = roomSessionGen + (roomAutoKey ? 0 : 1);
   const roomAction = ++roomActionRevision;
   const requireCurrent = () => {
    if (roomAction !== roomActionRevision) throw Error('房间操作已变化，已取消重新连接');
   };
   await refreshStatus(true);
   requireCurrent();
   const requestedPartyKey = initialPartyKey || getLatestClient()?.party?.key;
   await roomAutoTask;
   requireCurrent();
   await getSaveTask().catch(() => {});
   requireCurrent();
   const client = getLatestClient();
   const party = client.party;
   if (!client.connected) throw Error('请先连接游戏客户端，再连接组队房间');
   if (!party?.key || Number(party.lobbyCount) < 1) {
    throw Error('尚未读取到当前组队标识；请回到组队大厅同步，或使用房间码加入');
   }
   // The refresh can finish the same automatic join an idle click requested.
   // Reuse that handshake without accepting a room from a later generation.
   const joined = roomService?.snapshot();
   if (!target && party.key === requestedPartyKey && roomAutoKey === party.key &&
       roomSessionGen === expectedAutoGeneration && joined?.mode === 'client' &&
       joined.transport === 'relay' && joined.room === roomAutoCode && joined.link === 'connected') {
    return decorateRoom(joined);
   }
   if (!matchesTarget()) throw Error('房间已变化，已取消重新连接');
   if (target) {
    if (roomAutoKey !== party.key) throw Error('房间已变化，已取消重新连接');
    const service = roomService;
    if (joined.link === 'connected') return decorateRoom(joined);
    if (joined.link !== 'failed') throw Error('房间正在重连');
    const result = await service.retryCurrent();
    requireCurrent();
    if (!matchesTarget() || service !== roomService) throw Error('房间已变化，已取消重新连接');
    return decorateRoom(result);
   }
   const prefs = getState().preferences;
   if (prefs.roomAuto !== true || prefs.autoSync === false) {
    const enable = {key: party.key};
    try {
     await saveCurrentState(current => {
      requireCurrent();
      enablingRoomReconnect = enable;
      return {...current, preferences: {...current.preferences, roomAuto: true, autoSync: true}};
     });
     await getSaveTask().catch(() => {});
     requireCurrent();
    } finally {
     if (enablingRoomReconnect === enable) enablingRoomReconnect = null;
    }
   }
   if (!matchesTarget()) throw Error('房间已变化，已取消重新连接');
   if (!closeAutoRoom('reconnect')) roomSessionGen++;
   roomService?.leave();
   roomAutoBlockedKey = null;
   roomAutoFailedKey = null;
   roomAutoFailedUntil = 0;
   roomAutoError = '';
   await queueRoomAuto();
   requireCurrent();
   const snapshot = roomService && decorateRoom(roomService.snapshot());
   if (!snapshot || snapshot.mode === 'idle' || snapshot.link !== 'connected') {
    throw Error(roomAutoError || '房间暂未连接，请稍后重试');
   }
   if (roomAutoKey !== party.key || snapshot.room !== roomAutoCode) {
    throw Error('房间已变化，已取消重新连接');
   }
   return snapshot;
  },
 };

 if (guard) {
  for (const [channel, fn] of Object.entries(handlers)) guard(channel, fn);
 }

 return {
  handlers,
  getService: () => roomService,
  getLocalRoom: () => roomService ? decorateRoom(roomService.snapshot()) : null,
  getMemberBindingRevision: () => memberRevision,
  observeMemberBindings,
  queueRoomAuto,
  roomAutoStep,
  closeAutoRoom,
  closeAutoRoomIfRevoked,
  clearRoomBallot,
  observeRoomPreferences,
  trackRoomSwitchOff,
  leave: () => { try { roomService?.leave(); } catch {} },
  dispose: () => { roomService?.dispose(); roomService = null; onServiceChange(null); },
  inspect: () => ({
   key: roomAutoKey,
   code: roomAutoCode,
   pin: roomAutoPin,
   blocked: roomAutoBlockedKey,
   error: roomAutoError,
   goneSince: roomAutoGoneSince,
   offlineSince: roomAutoOfflineSince,
   failedUntil: roomAutoFailedUntil,
   room: roomService?.snapshot(),
  }),
 };
}

module.exports = {createRoomCoordinator};
