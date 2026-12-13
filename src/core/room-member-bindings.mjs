import {sanitizeMemberId} from './room.mjs';
import {publicClientGameId} from './draft.mjs';
import {hasPublicIdentity} from './client-party.mjs';

// These bindings accompany a local room snapshot. They are never room frames.
export function roomMembersByCell(room,gameId){
 const result=new Map();
 if(!gameId||room?.memberBindingGameId!==gameId||room.mode==='idle'||(room.transport==='relay'&&room.link!=='connected'))return result;
 const bindings=Array.isArray(room.memberBindings)?room.memberBindings:[];
 const peers=(room.members||[]).filter(peer=>!peer.self&&peer.online!==false);
 for(const {memberId,cellId} of bindings){
  if(!sanitizeMemberId(memberId)||!Number.isInteger(cellId)||cellId<0||cellId>=30)continue;
  if(bindings.filter(binding=>binding.cellId===cellId||binding.memberId===memberId).length!==1)continue;
  const matching=peers.filter(peer=>peer.memberId===memberId);
  if(matching.length===1)result.set(cellId,matching[0]);
 }
 return result;
}

// Room and client updates arrive separately. A newer roster invalidates an
// older binding, and a newer binding must wait for its observed roster.
export function currentBindingGameId(room,client){
 const gameId=publicClientGameId(client);
 if(client?.phase!=='ChampSelect'||client.party?.status!=='known'||!gameId||room?.memberBindingGameId!==gameId||
    room.mode==='idle'||room.transport==='relay'&&room.link!=='connected')return null;
 const observed=Date.parse(room.memberBindingObservedAt);
 if(!Number.isSafeInteger(room.memberBindingRevision)||client.memberBindingRevision>room.memberBindingRevision||
    !(Date.parse(client.receivedAt)>=observed))return null;
 return gameId;
}

export function partyPlayerName(player,players){
 if(!hasPublicIdentity(player))return '';
 const name=player.displayName||player.publicRiotId||'';
 return player.publicRiotId&&players.some(other=>other!==player&&other.displayName===name)
  ?player.publicRiotId:name;
}

// A view-only lookup. Keep aliases as keys for ballots, actions and copies.
export function roomDisplayName(room,client,streamer=false){
 const members=room?.members||[];
 if(streamer){
  const labels=new Map(members.map((member,index)=>[member.nick,member.self?'我':`队友 ${index+1}`]));
  return nick=>labels.get(nick)||'队友';
 }
 const names=new Map();
 if(client?.connected){
  const players=client.party?.members||[],ownCell=client.session?.localPlayerCellId;
  const local=players.filter(p=>p.local&&(!Number.isInteger(ownCell)||p.cellId===ownCell));
  const self=members.find(member=>member.self);
  if(self)names.set(self.nick,client.playerName?.trim()||(local.length===1?partyPlayerName(local[0],players):''));
  for(const [cell,peer] of roomMembersByCell(room,currentBindingGameId(room,client))){
   const matches=players.filter(player=>player.cellId===cell);
   const team=client.session?.myTeam?.filter(player=>player.cellId===cell);
   if(cell===ownCell||matches.length!==1||matches[0].local||!matches[0].publicRiotId||
      team?.length!==1||!hasPublicIdentity(team[0]))continue;
   names.set(peer.nick,partyPlayerName(matches[0],players));
  }
 }
 return nick=>names.get(nick)||nick||'队友';
}
