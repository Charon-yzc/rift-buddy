import test from 'node:test';import assert from 'node:assert/strict';
import {publicPlayerIdentity,publicPlayerName,normalizePartyIds,sanitizeLobbyParty,lobbyPartyMembers,resolveClientParty,clientRenderIdentity} from '../src/core/client-party.mjs';
const self={puuid:'public-own-identity-0001',summonerId:10,gameName:'本人',tagLine:'CN'},friend={puuid:'public-friend-identity-002',summonerId:11,gameName:'队友',tagLine:'CN'};
const session={localPlayerCellId:0,myTeam:[{...self,cellId:0},{...friend,cellId:1},{cellId:2,summonerId:12}]};

test('public display names and Riot ID aliases work without exposing hidden or internal names',()=>{
 const player={puuid:friend.puuid,riotIdGameName:'别名',riotIdTagline:'CN1',summonerName:'旧名'};
 assert.equal(publicPlayerName(player),'别名');
 assert.equal(publicPlayerIdentity(player).riotId,'别名#CN1');
 assert.equal(publicPlayerName({displayName:'公开姓名'}),'公开姓名');
 assert.deepEqual(publicPlayerIdentity({displayName:'公开姓名'}),{summonerName:'公开姓名'});
 assert.equal(publicPlayerIdentity({displayName:'公开姓名#CN1'}).riotId,'公开姓名#CN1');
 const internal={internalName:'内部姓名',summonerInternalName:'内部账号'};
 assert.equal(publicPlayerName(internal),'');
 assert.deepEqual(publicPlayerIdentity(internal),{});
 for(const nameVisibilityType of ['HIDDEN','anonymous','OBFUSCATED']){
  const hidden={...player,displayName:'不可见',nameVisibilityType};
  assert.equal(publicPlayerName(hidden),'');
  assert.deepEqual(publicPlayerIdentity(hidden),{});
  const draft={...session,myTeam:[session.myTeam[0],{...hidden,cellId:1,identity:publicPlayerIdentity(player)}]};
  assert.deepEqual(resolveClientParty(draft,null,['别名#CN1'],101).members.map(member=>member.cellId),[0]);
 }
});

test('only existing public complete Riot IDs provide exact room identity evidence, never hidden or guessed tags',()=>{
 const lobby=sanitizeLobbyParty({localMember:self,members:[self,friend]},100);assert.equal(lobbyPartyMembers(lobby).find(m=>!m.local).publicRiotId,'队友#CN');
 const partial={...session,myTeam:[session.myTeam[0],{cellId:1,puuid:friend.puuid}]};assert.equal(resolveClientParty(partial,lobby,[],101).members.find(m=>m.cellId===1).publicRiotId,'队友#CN');
 const hidden={...session,myTeam:[session.myTeam[0],{...friend,cellId:1,nameVisibilityType:'HIDDEN'}]};assert.equal(resolveClientParty(hidden,lobby,[],101).members.some(m=>m.publicRiotId==='队友#CN'),false);
 const noTag=sanitizeLobbyParty({localMember:self,members:[self,{puuid:friend.puuid,gameName:'队友'}]},100);assert.equal(lobbyPartyMembers(noTag).find(m=>!m.local).publicRiotId,undefined);
});
test('only current public lobby members survive sanitization; no chat tokens or hidden recovery',()=>{
 const lobby=sanitizeLobbyParty({localMember:self,members:[self,friend],multiUserChatPassword:'PRIVATE',mucJwtDto:{jwt:'PRIVATE'}},100);
 assert(!JSON.stringify(lobby).includes('PRIVATE'));assert.equal(lobby.members.length,2);
 assert.deepEqual(publicPlayerIdentity({...friend,nameVisibilityType:'HIDDEN',obfuscatedPuuid:'decode-me'}),{});
 assert.deepEqual(publicPlayerIdentity({puuid:'00000000-0000-0000-0000-000000000000',summonerId:0}),{});
 assert.equal(publicPlayerIdentity({puuid:'public-own-identity-0001',summonerId:10,summonerName:'本人召唤师'}).summonerName,'本人召唤师');
 assert.equal(publicPlayerIdentity({puuid:'public-own-identity-0001',summonerId:10,summonerName:'本人召唤师'}).riotId,undefined);
 assert.equal(sanitizeLobbyParty({localMember:{puuid:'public-own-identity-0001',summonerId:10,summonerName:'本人召唤师'},members:[{puuid:'public-own-identity-0001',summonerId:10,summonerName:'本人召唤师'}],partyId:'party-aaaaaa'}).local.summonerName,'本人召唤师');
 assert.equal(sanitizeLobbyParty({localMember:self,members:[self],gameConfig:{isCustom:true}}),null);
 assert.equal(sanitizeLobbyParty({localMember:self,members:[friend]}),null);
});
test('party matching requires this local player, expires, never guesses unknown teammates, accepts manual public IDs',()=>{
 const lobby=sanitizeLobbyParty({localMember:self,members:[self,friend]},100);
 assert.deepEqual(resolveClientParty(session,lobby,[],101).members.map(m=>m.cellId),[0,1]);
 assert.equal(resolveClientParty(session,lobby,[],3600101).status,'unknown');
 const other={...session,myTeam:[{cellId:0,summonerId:99},session.myTeam[1]]};
 assert.deepEqual(resolveClientParty(other,lobby,[],101).members.map(m=>m.cellId),[0]);
 assert.deepEqual(resolveClientParty(session,null,['队友#CN'],101).members.map(m=>m.cellId),[0,1]);
 assert.deepEqual(resolveClientParty(session,null,['12'],101).members.map(m=>m.cellId),[0,2]);
 const hidden={...session,myTeam:[session.myTeam[0],{...friend,cellId:1,nameVisibilityType:'HIDDEN'}]};
 assert.deepEqual(resolveClientParty(hidden,lobby,['队友#CN','11'],101).members.map(m=>m.cellId),[0]);
 assert.deepEqual(normalizePartyIds('队友#CN\n12\n无标签名字\n12'),['队友#CN','12']);
});
test('unchanged polling does not rebuild sidebar, while public selection or stale transition does',()=>{
 const a={connected:true,receivedAt:new Date(100000).toISOString(),session:{...session,timer:{phase:'PLANNING',remainingMs:10000}},eligibility:{receivedAt:new Date(100000).toISOString(),pickable:[1,2]}};
 const b={...a,receivedAt:new Date(101000).toISOString(),session:{...a.session,timer:{...a.session.timer,remainingMs:9000}},eligibility:{...a.eligibility,receivedAt:new Date(101000).toISOString()}};
 assert.equal(clientRenderIdentity(a,101000),clientRenderIdentity(b,101000));
 assert.notEqual(clientRenderIdentity(a,116000),clientRenderIdentity(b,116000));
 assert.notEqual(clientRenderIdentity(a,101000),clientRenderIdentity({...a,session:{...a.session,myTeam:[{...self,cellId:0,championId:22}]}},101000));
});


test('a same-name stranger is never added to a premade by display name alone',()=>{
 const own={puuid:'public-own-player-001',gameName:'Same'},friend={puuid:'public-friend-player-002',gameName:'Same'};
 const lobby=sanitizeLobbyParty({localMember:own,members:[own,friend],partyId:'party-same-name'},100);
 const current={localPlayerCellId:0,myTeam:[{...own,cellId:0},{...friend,cellId:1},{puuid:'public-stranger-player-003',gameName:'Same',cellId:2}]};
 assert.deepEqual(resolveClientParty(current,lobby,[],101).members.map(member=>member.cellId),[0,1]);
});
