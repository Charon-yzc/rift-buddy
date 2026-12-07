// LAN room sharing (CHA-31): pure protocol helpers only — discovery packets,
// invite codes, NDJSON framing and payload validation. No sockets, no storage
// and no LCU data live here; the Electron room service composes these with
// Node net/dgram. Shared payloads carry selected public picks and bounded
// configuration/strategy snapshots, never credentials or account data.

import {validateCreativePlan} from './creative-plan.mjs';
import {fingerprint} from './catalog-review.mjs';
import {reuseUnchangedJSON} from './content-fingerprint.mjs';
import {packRoomState,unpackRoomState,roomStateWithinBudget} from './room-frame.mjs';
import {CHAMPION_USAGE_VERSION,cleanSharedChampionUsage} from './room-champion-usage.mjs';
export const ROOM_PROTOCOL=1;
export const PACKED_STATES_VERSION=2;
export const ROLES=['top','jungle','mid','bottom','support'];
const MODES=['rift','hex','aram'];
export const MAX_FRAME=65536;
const HERO=/^[A-Za-z][A-Za-z0-9]{0,39}$/;
const CODE=/^\d{6}$/;
const MEMBER_ID=/^[A-Za-z0-9_-]{8,32}$/;

// 6-digit room code: shown to the table, not secret on its own.
export function makeRoomCode(rand=Math.random){
 const n=Math.floor(Number(rand())*1000000)%1000000;
 return String(n).padStart(6,'0');
}
export const validRoomCode=value=>CODE.test(String(value||''));
export const validPin=value=>/^\d{6}$/.test(String(value||''));
export const sanitizeMemberId=value=>typeof value==='string'&&MEMBER_ID.test(value)?value:null;
export function makeMemberId(fillRandom=bytes=>globalThis.crypto.getRandomValues(bytes)){
 const bytes=new Uint8Array(12);
 fillRandom(bytes);
 let bin='';
 for(const b of bytes)bin+=String.fromCharCode(b);
 return btoa(bin).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
}

// Strip every control, formatting and default-ignorable character (C0/C1,
// zero-width joiners, bidi overrides, separation and variation selectors,
// Hangul fillers, lone surrogates) so a display name can never smuggle
// layout tricks or invisible duplicates into a member list. The Unicode
// property Default_Ignorable_Code_Point covers Variation Selectors and
// fillers that Cf/Mn alone would miss.
export function sanitizeNick(value){
 const text=typeof value==='string'?value.replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/gu,'').trim():'';
 return text.length>=1&&text.length<=24?text:null;
}
const nick=sanitizeNick;
function lineup(value){
 if(!Array.isArray(value)||value.length>5)return null;
 const seen=new Set(),out=[];
 for(const slot of value){
  const role=slot?.role,champion=slot?.champion??null;
  if(!ROLES.includes(role)||seen.has(role))return null;
  // Validate and store the same string: a truthy non-string (true, ["x"],
  // objects with toString) must never pass the whitelist by coercion.
  if(champion!==null&&(typeof champion!=='string'||!HERO.test(champion)))return null;
  seen.add(role);out.push({role,champion});
 }
 return out;
}
function pick(value){
 if(value==null)return null;
 const champion=value.champion,role=value.role,mode=value.mode;
 if(typeof champion!=='string'||!HERO.test(champion)||!ROLES.includes(role)||!MODES.includes(mode))return null;
 return {champion,role,mode};
}
function stamp(value){return Number.isFinite(value)&&value>0?value:null;}
const positive=id=>Number.isSafeInteger(id)&&id>0&&id<100000000;
const itemIds=(value,max)=>Array.isArray(value)&&value.length<=max&&value.every(positive)?[...value]:null;
function attributePlan(value){
 if(!value||typeof value!=='object'||Array.isArray(value)||value.kind!=='attributes')return null;
 const priority=value.priority;
 if(!Array.isArray(priority)||priority.length!==3||new Set(priority).size!==3||!priority.every(s=>['攻击力','穿甲','攻速'].includes(s)))return null;
 const out={kind:'attributes',priority:[...priority]};
 for(const key of ['title','action','note','source']){const text=value[key];if(typeof text!=='string'||!text.trim()||text.length>1000)return null;out[key]=text.replace(/[\p{Cc}\p{Cf}\p{Cs}]/gu,'');}
 if(typeof value.patch!=='string'||!/^\d{2}\.\d{1,2}$/.test(value.patch)||typeof value.reviewedAt!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value.reviewedAt))return null;
 const url=s=>typeof s==='string'&&s.length<=300&&/^https:\/\/[^\s\p{Cc}\p{Cf}\p{Cs}]+$/u.test(s);
 if(!url(value.sourceUrl)||!Array.isArray(value.mechanismUrls)||value.mechanismUrls.length>4||!value.mechanismUrls.every(url))return null;
 return {...out,patch:value.patch,reviewedAt:value.reviewedAt,sourceUrl:value.sourceUrl,mechanismUrls:[...value.mechanismUrls]};
}
// Concrete public configuration values, not catalog indexes interpreted on
// another machine. Rebuild every field; no client identities or free metadata.
export function sanitizeRoomConfiguration(value){
 if(!value||typeof value!=='object'||Array.isArray(value))return null;
 const identity=pick(value);if(!identity||!['rift','hex'].includes(identity.mode)||typeof value.patch!=='string'||!/^\d{2}\.\d{1,2}$/.test(value.patch))return null;
 const start=itemIds(value.start,4),items=itemIds(value.items,7),boots=itemIds(value.boots,1),spells=value.spells;
 if(!start||!items||!boots||!Array.isArray(spells)||spells.length!==2||!spells.every(id=>typeof id==='string'&&/^Summoner[A-Za-z]{1,30}$/.test(id))||new Set(spells).size!==2)return null;
 let runes=null;
 if(value.runes!=null){const page=value.runes;if(identity.mode!=='rift'||!positive(page.primaryStyleId)||!positive(page.subStyleId)||page.primaryStyleId===page.subStyleId||!Array.isArray(page.selectedPerkIds)||page.selectedPerkIds.length!==9||!page.selectedPerkIds.every(positive))return null;runes={primaryStyleId:page.primaryStyleId,subStyleId:page.subStyleId,selectedPerkIds:[...page.selectedPerkIds]};}
 const skills=value.skills??null;if(skills!==null&&(typeof skills!=='string'||! /^[QWER]{1,18}$/.test(skills)))return null;
 const priority=value.priority??null;if(priority!==null&&(typeof priority!=='string'||! /^[QWER]{3,4}$/.test(priority)||new Set(priority).size!==priority.length))return null;
 const first=value.first??null;if(first!==null&&(typeof first!=='string'||! /^[QWER]{3}$/.test(first)||skills!==null&&first!==skills.slice(0,3)))return null;
 let attributes=null;
 if(value.attributePlan!=null){attributes=attributePlan(value.attributePlan);if(!attributes||identity.champion!=='Aphelios'||skills!==null||first!==null||priority!==null)return null;}
 let basis;
 if(value.basis!==undefined){if(!value.basis||typeof value.basis!=='object'||Array.isArray(value.basis))return null;basis={};for(const key of ['title','note','rune','skill']){const text=value.basis[key];if(typeof text!=='string'||text.length>1000)return null;basis[key]=text.replace(/[\p{Cc}\p{Cf}\p{Cs}]/gu,'');}}
 return {...identity,patch:value.patch,start,items,boots,spells:[...spells],runes,skills,priority,...(value.first!==undefined?{first}:{}),...(value.attributePlan!==undefined?{attributePlan:attributes}:{}),...(basis?{basis}:{})};
}
function configurations(value,team){
 if(value===undefined)return undefined;
 if(!Array.isArray(value)||value.length>5)return null;
 const seen=new Set(),out=[];
 for(const raw of value){const config=sanitizeRoomConfiguration(raw);if(!config||seen.has(config.role)||!team.some(s=>s.role===config.role&&s.champion===config.champion))return null;seen.add(config.role);out.push(config);}
 return out;
}

// --- UDP discovery -------------------------------------------------------
// Broadcast to the room table: one small JSON packet per announcement.
export function encodeDiscovery({room,port}){
 const code=String(room||'');
 if(!validRoomCode(code)||!Number.isInteger(port)||port<1||port>65535)return null;
 return JSON.stringify({kind:'rift-buddy-room',v:ROOM_PROTOCOL,room:code,port});
}
export function decodeDiscovery(text){
 try{
  const value=JSON.parse(String(text));
  if(value?.kind!=='rift-buddy-room'||value.v!==ROOM_PROTOCOL)return null;
  const room=String(value.room||''),port=value.port;
  if(!validRoomCode(room)||!Number.isInteger(port)||port<1||port>65535)return null;
  return {room,port};
 }catch{return null;}
}

// --- Manual invite fallback ----------------------------------------------
// "192.168.1.5:47833#482913" for firewalled/segmented networks.
export function encodeInvite({host,port,room}){
 const name=String(host||'').trim(),code=String(room||'');
 if(!/^[A-Za-z0-9.-]{1,253}$/.test(name)||!Number.isInteger(port)||port<1||port>65535||!validRoomCode(code))return null;
 return `${name}:${port}#${code}`;
}
export function decodeInvite(text){
 const m=String(text||'').trim().match(/^([A-Za-z0-9.-]{1,253}):(\d{1,5})#(\d{6})$/);
 if(!m)return null;
 const port=Number(m[2]);
 return port>=1&&port<=65535?{host:m[1],port,room:m[3]}:null;
}
export function decodeRoomInvitation(text){
 const raw=String(text||'').trim(),target=decodeInvite(raw);if(target)return {...target,pin:null};
 const full=raw.match(/^开黑搭子房间 (\d{6})｜邀请码 ([A-Za-z0-9.-]{1,253}:\d{1,5}#\d{6})｜口令 (\d{6})$/);
 if(!full)return null;
 const decoded=decodeInvite(full[2]);return decoded&&decoded.room===full[1]?{...decoded,pin:full[3]}:null;
}

// --- NDJSON framing -------------------------------------------------------
export function utf8BytesExceed(text,limit){
 const len=text.length;
 if(len*3<=limit)return false;
 if(len>limit)return true;
 let bytes=0;
 for(let i=0;i<len;i++){
  const code=text.charCodeAt(i);
  if(code<=0x7f)bytes+=1;
  else if(code<=0x7ff)bytes+=2;
  else if(code>=0xd800&&code<=0xdbff&&i+1<len){
   const next=text.charCodeAt(i+1);
   if(next>=0xdc00&&next<=0xdfff){bytes+=4;i++;}
   else bytes+=3;
  }else bytes+=3;
  if(bytes>limit)return true;
 }
 return false;
}
export function encodeFrame(value){
 let line;
 try{
  line=JSON.stringify(value);if(typeof line!=='string')return null;
  if(utf8BytesExceed(line,MAX_FRAME-1)){
   if(!roomStateWithinBudget(line)||!sanitizeShare(value))return null;
   const packed=packRoomState(value);if(!packed)return null;line=JSON.stringify(packed);
  }
 }catch{return null;}
 if(utf8BytesExceed(line,MAX_FRAME-1))return null;
 return line+'\n';
}
// Split a stream buffer into complete lines plus the trailing partial line.
// Callers decode each line with decodeFrame; bad lines are skipped there.
export function splitFrames(text){
 const parts=String(text).split('\n'),rest=parts.pop()??'';
 const lines=[];
 for(const raw of parts){const line=raw.endsWith('\r')?raw.slice(0,-1):raw;if(line)lines.push(line);}
 return {lines,rest};
}
export function decodeFrame(line){
 const text=String(line);
 if(utf8BytesExceed(text,MAX_FRAME))return null;
 try{
  const value=JSON.parse(text);
  if(value?.encoding!==undefined)return unpackRoomState(value);
  return value&&typeof value==='object'&&!Array.isArray(value)?value:null;
 }catch{return null;}
}

// --- Payload validation ---------------------------------------------------
// Handshake is strict: reject anything unexpected instead of guessing.
export function validateHello(value){
 if(value?.kind!=='hello'||value.v!==ROOM_PROTOCOL)return null;
 const room=String(value.room||''),pin=String(value.pin||''),who=nick(value.nick);
 if(!validRoomCode(room)||!validPin(pin)||!who)return null;
 const memberId=value.memberId===undefined?undefined:sanitizeMemberId(value.memberId);
 if(value.memberId!==undefined&&!memberId)return null;
 return {kind:'hello',v:ROOM_PROTOCOL,room,pin,nick:who,...(memberId?{memberId}:{}),...(value.packedStates===PACKED_STATES_VERSION?{packedStates:PACKED_STATES_VERSION}:{})};
}
export function validateWelcome(value){
 if(value?.kind!=='welcome'||value.v!==ROOM_PROTOCOL)return null;
 const room=String(value.room||'');
 if(!validRoomCode(room))return null;
 const rawMembers=Array.isArray(value.members)?value.members.slice(0,12):[];
 const members=[],packedMembers=[],memberIds=Object.create(null);
 let hasMemberIds=false;
 for(const m of rawMembers){
  const n=nick(m?.nick);
  if(!n)continue;
  members.push(n);
  if(m?.packedStates===PACKED_STATES_VERSION)packedMembers.push(n);
  const id=sanitizeMemberId(m?.memberId);
  if(id){memberIds[n]=id;hasMemberIds=true;}
 }
 return {kind:'welcome',v:ROOM_PROTOCOL,room,members,...(hasMemberIds?{memberIds}:{}),...(value.ballots===1?{ballots:1}:{}),...(value.multiVotes===1?{multiVotes:1}:{}),...(value.adoptions===1?{adoptions:1}:{}),...(value.championUsage===CHAMPION_USAGE_VERSION?{championUsage:CHAMPION_USAGE_VERSION}:{}),...(value.packedStates===PACKED_STATES_VERSION?{packedStates:PACKED_STATES_VERSION,packedMembers}:{})};
}
// Votes identify the full sanitized proposal, including each member's setup.
// The same champions with another route must remain a different choice.
const proposalKeyCache=new WeakMap();
function computeProposalKey(proposal){
 const clean=sanitizeRoomBallot({version:1,vote:null,proposal})?.proposal;
 if(!clean)return '';
 const ordered={...clean,lineup:ROLES.map(role=>({role,champion:clean.lineup.find(s=>s.role===role)?.champion||null})),
  ...(clean.configurations?{configurations:[...clean.configurations].sort((a,b)=>ROLES.indexOf(a.role)-ROLES.indexOf(b.role))}:{})};
 return fingerprint(ordered);
}
export function proposalKey(value){
 if(Array.isArray(value))return computeProposalKey({lineup:value,mode:'rift'});
 if(!value||typeof value!=='object')return '';
 return reuseUnchangedJSON(proposalKeyCache,value,value,()=>computeProposalKey(value));
}
export function ballotVotes(value){return [...new Set(Array.isArray(value?.votes)?value.votes:value?.vote?[value.vote]:[])];}
export function sanitizeRoomBallot(value){
 if(!value||value.version!==1)return null;
 const validVote=key=>typeof key==='string'&&/^[A-Za-z0-9:|]{1,260}$/.test(key);
 if(value.votes!==undefined&&(!Array.isArray(value.votes)||value.votes.length>12||!value.votes.every(validVote)))return null;
 const votes=value.votes===undefined?undefined:ballotVotes(value);
 // Keep a single-vote projection for older clients; new clients count the set.
 const vote=votes?votes[0]||null:value.vote===null?null:validVote(value.vote)?value.vote:undefined;
 if(vote===undefined)return null;
 let proposal=null;
 if(value.proposal!=null){
  const team=lineup(value.proposal.lineup);
  if(!team?.some(s=>s.champion)||new Set(team.filter(s=>s.champion).map(s=>s.champion)).size!==team.filter(s=>s.champion).length)return null;
  const builds=configurations(value.proposal.configurations,team);if(builds===null)return null;
  let strategy;if(value.proposal.strategy){if(value.proposal.strategy.shared?.historicalNeutral!==undefined||value.proposal.strategy.shared?.historicalPatch!==undefined)return null;try{strategy=validateCreativePlan(value.proposal.strategy);if(!strategy.members.every(m=>team.some(s=>s.champion===m.champion&&s.role===m.role)))return null;}catch{return null;}}
  proposal={lineup:team,mode:'rift',...(builds?{configurations:builds}:{}),...(strategy?{strategy}:{})};
 }
 let accepted;
 if(value.accepted!==undefined){
  if(value.accepted===null)accepted=null;
  else if(typeof value.accepted?.key==='string'&&/^[a-f0-9]{16}$/.test(value.accepted.key)&&ROLES.includes(value.accepted.role))accepted={key:value.accepted.key,role:value.accepted.role};
  else return null;
 }
 return {version:1,vote,...(votes?{votes}:{}),proposal,...(accepted!==undefined?{accepted}:{})};
}
// Shared state is sanitized by rebuild: unknown fields (riotId, scores,
// clientCellId, ...) are stripped, and a bad core shape returns null whole.
export function sanitizeShare(value){
 if(value?.kind!=='state'||value.v!==ROOM_PROTOCOL)return null;
 const from=nick(value.from),team=lineup(value.lineup),at=stamp(value.at);
 const selected=value.pick==null?null:pick(value.pick);
 if(!from||!team||at===null||(value.pick!=null&&selected===null))return null;
 const memberId=value.memberId===undefined?undefined:sanitizeMemberId(value.memberId);
 if(value.memberId!==undefined&&!memberId)return null;
 if(value.mode!==undefined&&!MODES.includes(value.mode))return null;
 const builds=configurations(value.configurations,team);if(builds===null)return null;
 let strategy;
 if(value.strategy!==undefined){if(value.strategy?.shared?.historicalNeutral!==undefined||value.strategy?.shared?.historicalPatch!==undefined)return null;try{strategy=validateCreativePlan(value.strategy);if(!strategy.members.every(m=>team.some(s=>s.role===m.role&&s.champion===m.champion)))return null;}catch{return null;}}
 const ballot=value.ballot===undefined?undefined:sanitizeRoomBallot(value.ballot);if(ballot===null)return null;
 let intent;
 if(value.intent!=null){if(!['',...ROLES].includes(value.intent.role)||value.intent.champion!==null&&!(typeof value.intent.champion==='string'&&HERO.test(value.intent.champion)))return null;intent={role:value.intent.role,champion:value.intent.champion};}
 let championUsage;if(value.championUsage!==undefined)try{championUsage=cleanSharedChampionUsage(value.championUsage);}catch{return null;}
 return {kind:'state',v:ROOM_PROTOCOL,from,...(memberId?{memberId}:{}),lineup:team,pick:selected,at,...(value.mode!==undefined?{mode:value.mode}:{}),...(builds!==undefined?{configurations:builds}:{}),...(strategy?{strategy}:{}),...(ballot?{ballot}:{}),...(intent?{intent}:{}),...(championUsage!==undefined?{championUsage}:{})};
}
export function validateLeave(value){
 if(value?.kind!=='leave'||value.v!==ROOM_PROTOCOL)return null;
 const from=nick(value.from);
 const memberId=value.memberId===undefined?undefined:sanitizeMemberId(value.memberId);
 if(value.memberId!==undefined&&!memberId)return null;
 return from?{kind:'leave',v:ROOM_PROTOCOL,from,...(memberId?{memberId}:{})}:null;
}
// Online presence poke: the host announces a newcomer so existing guests can
// list the member before any share arrives.
export function validateJoin(value){
 if(value?.kind!=='join'||value.v!==ROOM_PROTOCOL)return null;
 const from=nick(value.from);
 const memberId=value.memberId===undefined?undefined:sanitizeMemberId(value.memberId);
 if(value.memberId!==undefined&&!memberId)return null;
 return from?{kind:'join',v:ROOM_PROTOCOL,from,...(memberId?{memberId}:{}),...(value.packedStates===PACKED_STATES_VERSION?{packedStates:PACKED_STATES_VERSION}:{})}:null;
}

// Extract a shareable lineup from local slots, keeping only public fields.
export function lineupFromSlots(slots){
 if(!Array.isArray(slots)||slots.length!==5)return null;
 return lineup(slots.map(s=>({role:s?.role,champion:s?.champion??null})));
}

// Build the payload the room shares: the full public lineup plus the local
// player's own pick (when their role has a champion). Pure so the draft page
// can reuse it and tests can cover it without Electron.
export function shareFromSlots(slots,role,mode='rift'){
 const team=lineupFromSlots(slots);
 if(!team||!MODES.includes(mode))return null;
 const mine=role?team.find(slot=>slot.role===role&&slot.champion):null;
 return {lineup:team,mode,pick:mine?{champion:mine.champion,role:mine.role,mode}:null};
}
