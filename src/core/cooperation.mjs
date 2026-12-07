import {CROSS_SYNERGIES,RULES_PATCH,RULES_VERSION,profile} from './rules.mjs';
import {COOPERATION_PAIRS,cooperationCoordination} from './cooperation-pairs.mjs';
import {createSkillCooperation} from './cooperation-skills.mjs';
import {preferredTempo} from './strategy.mjs';
import {sharedCooperationPlan} from './shared-cooperation.mjs';
import {tacticalCooperationPlan,tacticalCooperationMode} from './tactical-cooperation.mjs';
import {partyCooperationPlan} from './party-cooperation.mjs';
import {resourceCoordination} from './cooperation-resources.mjs';
import {mechanicReview} from './mechanic-review.mjs';
import {createCompositionMechanics} from './composition-mechanics.mjs';

export const COOPERATION_PATCH='16.20';
export const COOPERATION_REVIEWED_AT='2026-10-09';
export const COOPERATION_PAIR_CHAMPIONS=new Set(COOPERATION_PAIRS.flatMap(row=>[row[0],row[1]]));
const pairKey=(a,b)=>a<b?a+':'+b:b+':'+a;
const key=m=>m.coopKey||(m.role+':'+m.champion);
const roleOrder={top:0,jungle:1,mid:2,bottom:3,support:4};
const slowSetup={Ashe:'普攻或 W 的减速',Trundle:'E 柱子附近的减速',Karma:'Q 的减速',Lux:'Q 的禁锢',Morgana:'Q 的禁锢',Zyra:'E 的禁锢'};
const CONCUSSIVE_BUILDS=new Set(['crit','onhit','meleeCrit','fighter','jhin','ezreal','senna']);
const RANGE_BUILDS=new Set(['crit','onhit','jhin','ezreal','senna']);
const PIX_BUILDS=new Set(['crit','onhit','meleeCrit','jhin','ezreal']);
// These are conditional interactions, not inferred match results. A family
// expands only to reviewed allies with the required role function or range.
// Skill conditions were checked against Riot 16.20.1 champion tooltips.
const FAMILIES=[
 {id:'frost',owner:'Sejuani',name:'近战叠霜',tempo:'early',accept:(c,p)=>c.stats?.attackrange<=250&&(p.sustain||p.build==='fighter'||p.build==='meleeCrit'),
  step:n=>`瑟庄妮与${n}靠近同一目标，近战普攻配合 W 叠霜，再由瑟庄妮 E 眩晕；后续控制错开。`,
  condition:'瑟庄妮 E、W 已学会且可用，双方能在附近安全普攻同一目标，并实际达到四层。',
  failure:'远程普攻不替瑟庄妮叠霜；距离断开或目标无法继续攻击时，停止为凑层数追击。'},
 {id:'concussive',owner:'Braum',name:'震荡普攻接力',tempo:'protect',accept:(_c,p)=>p.sustain&&CONCUSSIVE_BUILDS.has(p.build),
  step:n=>`布隆先用普攻或 Q 给目标挂第一层，${n}再用安全普攻接力，达到四层才眩晕。`,
  condition:'布隆先实际命中，搭档随后能安全普攻同一目标；目标的被动免叠层期已经结束。',
  failure:'未挂第一层或目标仍处于免叠层期时没有这段控制；不要把普通技能伤害当普攻层数。'},
 {id:'range',owner:'Milio',name:'射程与保护',tempo:'protect',accept:(c,p)=>c.stats?.attackrange>250&&p.sustain&&RANGE_BUILDS.has(p.build),
  step:n=>`米利欧 W 跟随${n}，搭档在范围内利用额外射程持续普攻，E 留给反击时的护盾和移动。`,
  condition:'米利欧 W 已学会且可用，搭档留在篝火有效范围内，并有安全普攻路线。',
  failure:'离开篝火或被迫失去攻击距离就无法兑现；多出的射程不等于能够无视突进。'},
 {id:'pix',owner:'Lulu',name:'普攻增益与保排',tempo:'protect',accept:(_c,p)=>p.sustain&&PIX_BUILDS.has(p.build),
  step:n=>`璐璐用 E 把皮克斯交给${n}，安全输出时再给友军 W 攻速；R 留在实际被进场的位置反打。`,
  condition:'璐璐 E、W 已学会且可用，搭档能持续安全普攻；R 的反打要等技能已学会。',
  failure:'给友军 W 就失去同次对敌变形；皮克斯弹体可被其他单位挡住，保护用完先退出。'},
 {id:'ball',owner:'Orianna',name:'带球进场',tempo:'teamfight',accept:(c,p)=>(p.frontline&&p.engage)||c.id==='Vi',
  step:n=>`奥莉安娜 E 把球交给${n}，确认球已到且仍跟随；${n}实际安全接近目标、球仍覆盖目标且奥莉安娜 R 可用才接一次。`,
  condition:'奥莉安娜 E、R 已学会且可用，球实际在进场队友附近，双方沟通接近与释放时机。',
  failure:'队友进场而球已离开、返回或无法跟上时取消 R；先手落空就停止强接，不在同一轮安排第二次奥莉安娜 R。'},
 {id:'landing',owner:'Galio',name:'落点支援',tempo:'teamfight',accept:(_c,p)=>p.frontline&&p.engage,
  step:n=>`${n}先在可支援距离内留住目标，加里奥 R 选择该友军的当时位置；队友围绕落点拖住，再接落地击飞。`,
  condition:'加里奥 R 已学会且可用，友军在施法范围内；选择的是当时落点，不假定敌人会留在原地。',
  failure:'对手退出落点、支援无法到达或队友撑不住时，停止按原计划接团；R 不是全地图支援。'},
 {id:'echo',owner:'Seraphine',name:'减速与定身升级',tempo:'poke',accept:c=>Object.hasOwn(slowSetup,c.id),
  step:(n,c)=>`${n}先实际命中${slowSetup[c.id]}，萨勒芬妮 E 趁状态仍在时命中；已有减速变禁锢，已有定身变眩晕。`,
  condition:'双方相关技能已学会且可用；萨勒芬妮 E 命中时，目标仍处于队友施加的对应状态。',
  failure:'队友技能落空或控制已经结束时没有升级；不要把两段控制同时预交，也不把任何减速当硬控。'},
 {id:'shield-zone',owner:'Ivern',name:'贴身护盾区域',tempo:'protect',accept:(_c,p)=>p.frontline&&p.engage,
  step:n=>`艾翁 E 交给${n}承接反击，护盾随后在友军周围爆开；队友保持安全接触，让减速帮助后续衔接。`,
  condition:'艾翁 E 已学会且可用，受盾队友在爆开时靠近目标，且有安全退出路线。',
  failure:'目标离开爆开范围就没有这段减速；不要为了引爆追进危险位置，Q 命中也不要求全员强行冲入。'},
];
const FAMILY_OWNERS=new Set(FAMILIES.map(f=>f.owner));
const PREBUILT_PAIRS=new Map(COOPERATION_PAIRS.map(row=>[pairKey(row[0],row[1]),row]));

export function createCooperationGraph(champions,{links=CROSS_SYNERGIES,patch=RULES_PATCH,currentPatch=champions[0]?.combatStatsSource?.patch,reviewedAt=RULES_VERSION,cacheLimit=Infinity}={}){
 const byId=new Map(champions.map(c=>[c.id,c])),legacy=new Map(),cache=new Map(),profiles=new Map(),pairs=PREBUILT_PAIRS;
 let cachedPairs=0;
 for(const [a,b,text] of links)if(byId.has(a)&&byId.has(b)){
  const pk=pairKey(a,b);
  legacy.set(pk,{id:'catalog:'+pk,family:'catalog',name:'已整理两两联动',a,b,step:text,condition:'双方实际具备对应技能与接近条件后再衔接。',failure:'原说明没有确认当前技能可用或对手站位；关键技能落空就停止强接。',patch,reviewedAt,current:false,tempo:'teamfight',sourceUrls:[]});
 }
 const reviews=new Map(),isCurrent=id=>{let r=reviews.get(id);if(r===undefined){r=mechanicReview(byId.get(id),currentPatch);reviews.set(id,r);}return r==='current';};
 const prof=m=>{const k=key(m);let p=profiles.get(k);if(p===undefined){const value=profile(byId.get(m.champion),m.role);p={...value,reviewed:value.reviewed&&isCurrent(m.champion),reviewState:reviews.get(m.champion)};profiles.set(k,p);}return p;};
 const edge=(a,b)=>{
  const ak=key(a),bk=key(b),known=cache.get(ak);
  if(known!==undefined){const hit=known.get(bk);if(hit!==undefined)return hit;}
  if(a.champion===b.champion||!byId.has(a.champion)||!byId.has(b.champion))return null;
  // An undirected lookup must not let its first caller choose the saved
  // family/third-member anchor. Authored a->b skill direction stays intact.
  const ra=roleOrder[a.role]??5,rb=roleOrder[b.role]??5;
  if(ra>rb||ra===rb&&ak>bk){const tmp=a;a=b;b=tmp;}
  let found=null;
  const pk=pairKey(a.champion,b.champion);
  const reviewedPair=pairs.get(pk);
  if(reviewedPair&&prof(a).reviewed&&prof(b).reviewed){
   const [first,second,name,step,condition,failure,tempo,control]=reviewedPair;
   const rpk=pairKey(first,second);
   found={id:'pair:'+rpk,family:'pair:'+rpk,name,a:first,b:second,step,condition,failure,tempo,control,current:true,patch:COOPERATION_PATCH,reviewedAt:reviewedPair[9]||COOPERATION_REVIEWED_AT,alreadyLinked:legacy.has(rpk),sourceUrls:[`https://ddragon.leagueoflegends.com/cdn/16.20.1/data/en_US/champion/${first}.json`,`https://ddragon.leagueoflegends.com/cdn/16.20.1/data/en_US/champion/${second}.json`]};
  }
  if(!found&&(FAMILY_OWNERS.has(a.champion)||FAMILY_OWNERS.has(b.champion))){
   for(let i=0;i<FAMILIES.length;i++){
    const family=FAMILIES[i];
    const owner=a.champion===family.owner?a:b.champion===family.owner?b:null;
    if(!owner)continue;
    const ally=owner===a?b:a;
    if(!prof(owner).reviewed||!prof(ally).reviewed||!family.accept(byId.get(ally.champion),prof(ally)))continue;
    const c=byId.get(ally.champion);
    found={id:family.id+':'+pk,family:family.id,name:family.name,a:a.champion,b:b.champion,step:family.step(c.name,c),condition:family.condition,failure:family.failure,patch:COOPERATION_PATCH,reviewedAt:COOPERATION_REVIEWED_AT,current:true,tempo:family.tempo,alreadyLinked:legacy.has(pk),sourceUrls:[`https://ddragon.leagueoflegends.com/cdn/16.20.1/data/en_US/champion/${family.owner}.json`,`https://ddragon.leagueoflegends.com/cdn/16.20.1/data/en_US/champion/${ally.champion}.json`]};
    break;
   }
  }
  found||=legacy.get(pk)||null;
  // Cache both directions before canonicalization on the next lookup. Search
  // revisits the same role/hero pairs; keep this cache inside this one graph.
  if(cachedPairs>=cacheLimit){cache.clear();cachedPairs=0;}
  let mapA=cache.get(ak);if(!mapA){mapA=new Map();cache.set(ak,mapA);}
  let mapB=cache.get(bk);if(!mapB){mapB=new Map();cache.set(bk,mapB);}
  mapA.set(bk,found);mapB.set(ak,found);cachedPairs++;return found;
 };
 const skills=createSkillCooperation(byId,{isCurrent,cacheLimit}),fitCache=new Map(),relKeyIds=new Map(),mechanics=createCompositionMechanics(byId,currentPatch);
 return {edge,profile:prof,byId,currentPatch,skills,mechanics,fitCache,relKeyIds,clearCaches(){cache.clear();cachedPairs=0;profiles.clear();reviews.clear();skills.clearCache();mechanics.clear();fitCache.clear();relKeyIds.clear();}};
}

function connectedEdges(members,graph,pairs=null){
 const current=[];if(pairs){for(const edge of pairs)if(edge?.current)current.push(edge);}else for(let i=0;i<members.length;i++)for(let j=i+1;j<members.length;j++){const edge=graph.edge(members[i],members[j]);if(edge?.current)current.push(edge);}
 if(!current.length)return graph.skills.edges(members);
 const missing=members.filter(m=>!current.some(e=>[e.a,e.b].includes(m.champion)));
 if(current.length>=members.length-1&&!missing.length)return current;
 if(members.length===3&&missing.length===1){
  const followup=graph.skills.followup(current[0],missing[0]);
  if(followup)return [...current,followup];
 }
 return null;
}
export function cooperationPlan(members,graph,preferences={}){
 const basePlan=baseCooperationPlan(members,graph,preferences);
 const alternative=members.filter(m=>m.champion).length===3?partyCooperationPlan(members.filter(m=>m.champion),graph,{...preferences,basePlan}):null;
 if(!alternative)return basePlan;
 if(basePlan.kind==='shared')return alternative;
 return {...basePlan,routes:[alternative.routes.find(r=>r.id==='original-group'),...alternative.routes.filter(r=>r.id!=='original-group')]};
}
function baseCooperationPlan(members,graph,preferences={}){
 members=members.filter(m=>m.champion);
 if(members.length>=4)return partyCooperationPlan(members,graph,preferences);
 if(![2,3].includes(members.length)||new Set(members.map(m=>m.role)).size!==members.length||new Set(members.map(m=>m.champion)).size!==members.length)return null;
 let edges=connectedEdges(members,graph);
 // Authored interactions keep their own conditions. For generic relays,
 // choose independently usable tactical jobs before inventing a control lead.
 if(!edges||edges.every(e=>e.family.startsWith('skills:'))){
  const tactical=tacticalCooperationPlan(members,graph,preferences);if(tactical)return tactical;
 }
 if(!edges)return sharedCooperationPlan(members,graph);
 // A generic control trigger is not automatically a teamfight composition.
 // Use reviewed member functions for its overall tempo, while keeping authored
 // pair timing (including protection relays) intact.
 if(edges.every(e=>e.family.startsWith('skills:'))){
  const profiles=members.map(m=>graph.profile(m)),traits=Object.fromEntries(['engage','aoe','peel','sustain','poke'].map(k=>[k,profiles.filter(p=>p[k]).length]));
  const tempo=preferredTempo({traits,members});edges=edges.map(e=>({...e,tempo}));
 }
 const current=edges.filter(e=>e.current),main=current[0],original=main.family.startsWith('skills:')?graph.skills.coordination(members,edges):cooperationCoordination(members,graph,edges);
 const coordination={...original,...resourceCoordination(members,graph,edges,original)},steps=coordination.relaySteps||edges.map(e=>e.step);
 return {name:`配合 · ${main.name}${members.length===3?'三人联动':''}`,members:members.map(m=>({role:m.role,champion:m.champion})),edges,...coordination,
  why:steps.join(' '),steps,conditions:edges.map(e=>e.condition),failures:edges.map(e=>e.failure),tempo:main.tempo,
  bonus:Math.min(15,current.filter(e=>!e.alreadyLinked).length*4+(members.length===3?3:0)),
  sourceNote:edges.some(e=>e.family.startsWith('follow:'))?'保留已整理双人配合；第三人仅按已核对技能与到场条件跟进，未确认额外三人协同。未经组合对局验证，不代表统计优势。':main.family.startsWith('skills:')?'通用控制接力：按已核对技能条件安排同一目标，未经组合对局验证，不代表独特协同或统计优势。':'按技能条件与已有联动推导，未经组合对局验证；两两能配合不代表整体一定强。',
  patch:main.patch,reviewedAt:main.reviewedAt,sourceUrls:[...new Set(current.flatMap(e=>e.sourceUrls))]};
}

// Complete two or three party roles around locked members. Candidate pools
// have already applied bans, public picks, roles and player restrictions.
// Keep a bounded set of distinct mechanisms before the existing team score.
export function cooperationSeeds({members,targets,candidateSets,graph,limit=24,preferences={}}){
 if(![2,3].includes(members.length)||!targets.length||targets.some(r=>!members.some(m=>m.role===r)))return [];
 const pools=members.map(m=>targets.includes(m.role)?(candidateSets[m.role]||[]).map((c,rank)=>({role:m.role,champion:c.id,rank})):graph.byId.has(m.champion)?[{role:m.role,champion:m.champion,rank:0}]:[]);
 if(pools.some(p=>!p.length))return [];
 const profiles=new Map(pools.flat().map(m=>[key(m),graph.profile(m)]));
 const best=new Map();
 const visit=(picks,pairs=null)=>{
  if(new Set(picks.map(m=>m.champion)).size!==picks.length)return;
  const connected=connectedEdges(picks,graph,pairs),tactical=!connected||connected.every(e=>e.family.startsWith('skills:'))?tacticalCooperationMode(picks,graph,preferences):null;
  if(!connected&&!tactical)return;
  const edges=tactical?[]:connected;
  const traits=picks.map(m=>profiles.get(key(m))),ad=traits.reduce((n,p)=>n+p.damageWeights.ad,0),ap=traits.reduce((n,p)=>n+p.damageWeights.ap,0);
  const score=edges.length*8+edges.filter(e=>e.current).length*3+(ad>=.75&&ap>=.75?6:0)+['frontline','sustain','peel','engage'].filter(k=>traits.some(p=>p[k])).length*2-picks.reduce((n,m)=>n+m.rank,0)/8-traits.reduce((n,p)=>n+p.difficulty,0)/4;
  const family=tactical?'tactical:'+tactical+':'+picks.map((m,i)=>m.role+':'+(traits[i].frontline?'frontline':traits[i].peel?'peel':'damage')).join('|'):edges.map(e=>e.family).sort().join('|'),signature=picks.map(key).join('|'),previous=best.get(family);
  if(!previous||score>previous.score||score===previous.score&&signature<previous.signature)best.set(family,{score,signature,members:picks});
 };
 if(pools.length===2){for(const a of pools[0])for(const b of pools[1])visit([a,b]);}
 else{
  // Preserve [0,1], [0,2], [1,2] edge order: the first real pair owns the
  // third member's follow-up. Each pair lookup is independent of that third.
  const matrix=(a,b)=>a.map(first=>b.map(second=>first.champion===second.champion?null:graph.edge(first,second)));
  const ab=matrix(pools[0],pools[1]),ac=matrix(pools[0],pools[2]),bc=matrix(pools[1],pools[2]);
  for(let i=0;i<pools[0].length;i++)for(let j=0;j<pools[1].length;j++)for(let k=0;k<pools[2].length;k++)visit([pools[0][i],pools[1][j],pools[2][k]],[ab[i][j],ac[i][k],bc[j][k]]);
 }
 return [...best.values()].sort((a,b)=>b.score-a.score||a.signature.localeCompare(b.signature)).slice(0,limit).map(r=>r.members.map(({rank,...m})=>m));
}
