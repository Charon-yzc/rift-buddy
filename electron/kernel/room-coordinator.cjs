'use strict';

const os = require('node:os');

function createRoomCoordinator({
 guard,
 createRoomService,
 sanitizeNick,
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
 getSaveTask,
 saveCurrentState,
 refreshStatus,
 getRoomUsagePublisher,
 publishRoomUpdate,
 onServiceChange = () => {},
 diagnostic = () => {},
 networkInterfaces = () => os.networkInterfaces(),
 now = () => Date.now(),
}) {
 let roomService = null;
 let roomNickInUse = '';
 let roomNickSourceRank = 0;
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

 let roomBallot = null;
 let roomPublicShare = null;
 let ballotRoom = '';
 let roomBallotRound = 0;
 let fallbackBallotModulePromise = null;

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
  const decorated = decorateAutoRoom(snapshot, {
   auto: !!roomAutoKey && !!roomAutoPin,
   pin: roomAutoPin,
   error: roomAutoError,
   retryAt: roomAutoFailedUntil || null,
  });
  return snapshot && snapshot.mode !== 'idle' ? {...decorated, sessionGen: roomSessionGen} : decorated;
 };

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
   publishRoomUpdate(decorateRoom(roomService ? roomService.snapshot() : {mode: 'idle', members: [], transport: 'relay'}));
  }
  return true;
 };

 const ensureRoom = wanted => {
  const client = getLatestClient();
  const prefs = getState().preferences;
  const name = sanitizeNick(wanted);
  const clean = name && name !== '队友' ? name : autoRoomNick({identity: client?.own, savedNick: prefs.roomNick});
  if (roomService && roomNickInUse === clean) return roomService;
  if (roomService) {
   if (roomService.snapshot().mode !== 'idle') throw Error('请先离开房间再修改昵称');
   roomService.dispose();
   roomService = null;
   onServiceChange(null);
  }
  const detected = sanitizeNick(client?.own?.riotId) || sanitizeNick(client?.own?.summonerName);
  roomNickInUse = clean;
  roomNickSourceRank = clean === detected ? (detected.includes('#') ? 2 : 1) : 0;
  roomService = createRoomService({
   nick: clean,
   onUpdate: snapshot => {
    publishRoomUpdate(decorateRoom(snapshot));
    getRoomUsagePublisher()?.sync();
   },
   diagnostic,
  });
  onServiceChange(roomService);
  return roomService;
 };

 const forcedRoomNick = wanted =>
  autoRoomNick({identity: getLatestClient()?.own, savedNick: wanted || getState().preferences.roomNick});

 const beginManualRoom = nick => {
  roomActionRevision++;
  closeAutoRoom('manual-replacement');
  const service = ensureRoom(forcedRoomNick(nick));
  if (service.snapshot().mode === 'idle') roomSessionGen++;
  return service;
 };

 const observeRoomAuto = client => {
  const prefs = getState().preferences;
  const enabled = prefs?.roomAuto === true && prefs?.autoSync !== false;
  if (!enabled) {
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
  const ts = now();
  return autoRoomDecision({
   enabled,
   connected: !!client?.connected,
   phase: client?.phase || '',
   lobbyKey: client?.party?.key || null,
   lobbyCount: Number.isFinite(client?.party?.lobbyCount) ? client.party.lobbyCount : null,
   activeAutoKey: roomAutoKey,
   manualRoomActive: !!(roomService && roomService.snapshot().mode !== 'idle' && !roomAutoKey),
   blockedKey: roomAutoBlockedKey,
   failedKey: roomAutoFailedKey,
   failedRetryAt: roomAutoFailedUntil,
   partyGoneForMs: roomAutoGoneSince === null ? null : ts - roomAutoGoneSince,
   offlineForMs: roomAutoOfflineSince === null ? null : ts - roomAutoOfflineSince,
   now: ts,
  });
 };

 const roomAutoStep = async client => {
  if (roomAutoKey && roomService && roomService.snapshot().mode === 'idle') {
   roomAutoKey = null;
   roomAutoCode = null;
   roomAutoPin = null;
  }
  const decision = observeRoomAuto(client);
  let renamedShare = null;
  if (decision.action === 'hold' && decision.key === roomAutoKey && decision.reason === 'connected') {
   const detected = sanitizeNick(client?.own?.riotId) || sanitizeNick(client?.own?.summonerName);
   const rank = detected ? (detected.includes('#') ? 2 : 1) : 0;
   if (detected === roomNickInUse) roomNickSourceRank = Math.max(roomNickSourceRank, rank);
   if (detected && roomNickInUse !== detected && rank > roomNickSourceRank) {
    renamedShare = {ballot: roomBallot, share: roomPublicShare, round: roomBallotRound};
    decision.action = 'switch';
   }
  }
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
   publishRoomUpdate(decorateRoom(roomService ? roomService.snapshot() : {mode: 'idle', members: [], transport: 'relay'}));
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
   await ensureRoom(autoRoomNick({identity: client?.own, savedNick: prefs.roomNick})).relay({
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
    publishRoomUpdate(decorateRoom(roomService ? roomService.snapshot() : {mode: 'idle', members: [], transport: 'relay'}));
   }
   diagnostic(`auto room join failed: ${error?.message || 'unknown'}`);
   return;
  }
  if (roomAutoKey !== key) return;
  roomAutoFailedKey = null;
  roomAutoFailedUntil = 0;
  diagnostic(`auto room joined ${derived.code} (${decision.reason})`);
  if (renamedShare && renamedShare.round === roomBallotRound && getLatestClient()?.party?.key === key) {
   roomBallot = roomBallot || renamedShare.ballot;
   roomPublicShare = roomPublicShare || renamedShare.share;
   if (!roomPublicShare) return;
   try {
    (getRoomUsagePublisher?.() || roomService).publish({...roomPublicShare, ...(roomBallot ? {ballot: roomBallot} : {})}, {restoring: true});
   } catch (error) {
    roomAutoError = error?.message || '已连接房间，恢复分享失败';
    publishRoomUpdate(decorateRoom(roomService.snapshot()));
   }
  }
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
    : roomAutoError
     ? decorateAutoRoom({mode: 'idle', members: [], transport: 'relay'}, {error: roomAutoError, retryAt: roomAutoFailedUntil || null})
     : null,
  'room-host': async nick => decorateRoom(await beginManualRoom(nick).host()),
  'room-join': async (target, nick) => decorateRoom(await beginManualRoom(nick).join(target || {})),
  'room-relay': async (target, nick) => decorateRoom(await beginManualRoom(nick).relay(target || {})),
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
   return roomService ? decorateRoom(roomService.snapshot()) : null;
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
   const result = (getRoomUsagePublisher?.() || roomService).publish({...publicShare, ...(roomBallot ? {ballot: roomBallot} : {})});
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
      : await (fallbackBallotModulePromise ??= import('../../src/core/room.mjs'));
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
   const {ballot: _b, championUsage: _u, ...publicShare} = roomPublicShare || snapshot.members.find(m => m.self)?.share || {lineup: [], pick: null, mode: 'rift'};
   const result = (getRoomUsagePublisher?.() || roomService).publish({...publicShare, ballot});
   roomBallot = ballot;
   return decorateRoom(result);
  },
  'room-scan': () => ensureRoom(getState().preferences.roomNick).scan(),
  'room-addresses': () => {
   const list = [];
   for (const [name, items] of Object.entries(networkInterfaces())) {
    for (const item of items || []) {
     if (item.family === 'IPv4' && !item.internal) list.push({name, address: item.address});
    }
   }
   return list;
  },
  'room-reconnect': async () => {
   const roomAction = ++roomActionRevision;
   const requireCurrent = () => {
    if (roomAction !== roomActionRevision) throw Error('房间操作已变化，已取消重新连接');
   };
   await refreshStatus(true);
   requireCurrent();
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
   return snapshot;
  },
 };

 if (guard) {
  for (const [channel, fn] of Object.entries(handlers)) guard(channel, fn);
 }

 return {
  handlers,
  getService: () => roomService,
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
