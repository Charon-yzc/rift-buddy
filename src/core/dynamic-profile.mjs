import {DEFAULT_BUILD_SOURCE} from './build-source.mjs';
import {rankingKey} from './rankings.mjs';
import {profile,ROLES} from './rules.mjs';

export function deriveChampionProfile(champion,{role,rankings,patch}={}){
 const base=profile(champion,role);
 const boards=rankings&&patch?rankings[rankingKey(patch,DEFAULT_BUILD_SOURCE)]?.boards:null;
 const activeRoles=ROLES.map(({id})=>id).filter(id=>boards?.[id]?.some(row=>row.champion===champion.id));
 if(base.reviewed)return {...base,activeRoles,profileSource:'reviewed'};

 const {attack=0,magic=0}=champion.info??{};
 const damage=attack>=5&&magic>=5&&Math.abs(attack-magic)<=2?'mixed':magic>attack?'ap':'ad';
 const damageWeights=damage==='mixed'?{ad:0.55,ap:0.45}:damage==='ap'?{ad:0,ap:1}:{ad:1,ap:0};
 const tags=champion.tags;
 const marksman=tags.includes('Marksman'),tank=tags.includes('Tank');
 const support=tags.includes('Support'),mage=tags.includes('Mage');
 let build='fighter';
 if(marksman)build='crit';
 else if(tank)build='tank';
 else if(support&&damage==='ap')build='enchanter';
 else if(mage)build='mage';
 else if(tags.includes('Assassin'))build=damage==='ap'?'apAssassin':'adAssassin';
 return {
  ...base,profileSource:'auto-derived',roles:activeRoles.length?activeRoles:base.roles,activeRoles,
  manaFree:typeof champion.partype==='string'&&!['法力','Mana','MP'].includes(champion.partype.trim()),
  damage,damageWeights,build,
  frontline:tank?true:null,sustain:marksman?true:null,
  poke:mage&&(champion.stats?.attackrange??0)>=500?true:null,
  peel:support&&!tank?true:null,engage:null,aoe:null,
 };
}
