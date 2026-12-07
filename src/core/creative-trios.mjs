import {profile,conventionalRole,TRIOS,DUOS} from './rules.mjs';
import {COOPERATION_SKILLS} from './cooperation-skills.mjs';
import {explorationPool} from './recommendation-diversity.mjs';
import {comboMembers,comboKey} from './combo-members.mjs';
import {mechanicReview} from './mechanic-review.mjs';

// Creative trio archetypes. Each one is defined only by role-function traits
// (engage/peel/poke/sustain/aoe/damage) that already exist in the data model.
// They describe HOW three picks can cooperate, never win rates.
const BURST_BUILDS=new Set(['adAssassin','apAssassin','meleeCrit']);
const ARCHETYPES=[
 {id:'chain',name:'控制接力链',tempo:'teamfight',
  need:t=>t.reviewedControl>=2&&t.aoe>=1,
  fit:t=>t.engage*4+t.aoe*3+t.sustain*2+(t.frontline>=1?2:0),
  order:['engage','aoe','sustain','frontline','poke','peel'],
  hook:'先手控住接范围伤害，三段衔接打一波团战',
  play:'先控住再接范围，不要提前交完；开团前先喊集合',
  window:'三人关键控制技能都转好、对手站位集中时',
  floor:{ad:.8,ap:.8}},
 {id:'poke',name:'消耗拉扯',tempo:'poke',
  need:t=>t.poke>=2&&(t.sustain>=1||t.peel>=1),
  fit:t=>t.poke*4+t.sustain*2+t.peel*2+(t.engage>=1?2:0),
  order:['poke','sustain','peel','engage','aoe','frontline'],
  hook:'远程技能先压低血量，有保护兜底再逼资源',
  play:'先占视野把血线压下去，半血后再逼资源，别先手硬开',
  window:'占据视野、用远程技能把对手压到半血之后',
  floor:{ad:.5,ap:.5}},
 {id:'dive',name:'突进爆发',tempo:'early',
  need:t=>t.reviewedControl>=1&&t.burst>=1&&(t.sustain>=1||t.frontline>=1),
  fit:t=>t.burst*5+t.engage*3+t.sustain*2+t.frontline*2,
  order:['engage','burst','sustain','frontline','aoe','poke'],
  hook:'先手留人接爆发切入，收割位跟上持续输出',
  play:'盯落单目标，等对方保命技能交掉再进，不要正面硬冲',
  window:'抓到落单，或对方关键保命技能交掉之后',
  floor:{ad:.8,ap:.8}},
 {id:'protect',name:'保排体系',tempo:'protect',
  need:t=>t.peel>=1&&t.sustain>=1&&t.frontline>=1,
  fit:t=>t.peel*3+t.sustain*3+t.frontline*3+t.poke,
  order:['frontline','peel','sustain','poke','engage','aoe'],
  hook:'前排占位置、保护留给核心，输出位安心打持续伤害',
  play:'前排先占位置，保护留给核心，输出别走出保护圈',
  window:'核心输出关键装备成型、阵型不被冲散时',
  floor:{ad:.8,ap:.8}},
 {id:'mixed',name:'混伤分工',tempo:'teamfight',
  need:t=>t.ad>=1&&t.ap>=1&&(t.aoe>=1||t.engage>=1),
  fit:t=>Math.min(t.ad,t.ap)*4+t.aoe*2+t.engage*2+t.sustain,
  order:['engage','aoe','sustain','poke','frontline','peel'],
  hook:'物理与法术输出分工，先确认各自能安全接触的目标',
  play:'先处理各自资源，报能到场的时间；确认技能、共同目标与退路再做短轮次，不能仅凭混伤主动逼团',
  window:'成员实际到位、技能可用且共同目标能安全接触；敌方抗性与装备需要玩家另行确认',
  floor:{ad:1,ap:1}},
];
const JOB_LABEL={engage:'确认留人条件',aoe:'范围覆盖',sustain:'安全持续输出',poke:'远程消耗',peel:'保护反打',frontline:'前排接应',burst:'短轮次切入'};

const sort2=(a,b)=>a<b?a+'|'+b:b+'|'+a;
function sort3(a,b,c){
 if(a>b){const t=a;a=b;b=t;}
 if(b>c){const t=b;b=c;c=t;}
 if(a>b){const t=a;a=b;b=t;}
 return a+'|'+b+'|'+c;
}

function trioTraits(profiles,champions){
 const t={frontline:0,engage:0,peel:0,sustain:0,poke:0,aoe:0,ad:0,ap:0,burst:0,difficulty:0,reviewedControl:0};
 for(let i=0;i<profiles.length;i++){
  const p=profiles[i];
  if(p.frontline)t.frontline++;
  if(p.engage)t.engage++;
  if(p.peel)t.peel++;
  if(p.sustain)t.sustain++;
  if(p.poke)t.poke++;
  if(p.aoe)t.aoe++;
  if(BURST_BUILDS.has(p.build))t.burst++;
  t.ad+=p.damageWeights.ad;t.ap+=p.damageWeights.ap;t.difficulty+=Number.isFinite(p.difficulty)?p.difficulty:5;
 }
 t.difficulty/=profiles.length||1;
 for(let i=0;i<champions.length;i++)if(COOPERATION_SKILLS[champions[i].id]?.[3])t.reviewedControl++;
 return t;
}

function trioTraits3(p0,p1,p2,c0,c1,c2){
 const frontline=(p0.frontline?1:0)+(p1.frontline?1:0)+(p2.frontline?1:0);
 const engage=(p0.engage?1:0)+(p1.engage?1:0)+(p2.engage?1:0);
 const peel=(p0.peel?1:0)+(p1.peel?1:0)+(p2.peel?1:0);
 const sustain=(p0.sustain?1:0)+(p1.sustain?1:0)+(p2.sustain?1:0);
 const poke=(p0.poke?1:0)+(p1.poke?1:0)+(p2.poke?1:0);
 const aoe=(p0.aoe?1:0)+(p1.aoe?1:0)+(p2.aoe?1:0);
 const burst=(BURST_BUILDS.has(p0.build)?1:0)+(BURST_BUILDS.has(p1.build)?1:0)+(BURST_BUILDS.has(p2.build)?1:0);
 const ad=p0.damageWeights.ad+p1.damageWeights.ad+p2.damageWeights.ad;
 const ap=p0.damageWeights.ap+p1.damageWeights.ap+p2.damageWeights.ap;
 const d0=Number.isFinite(p0.difficulty)?p0.difficulty:5;
 const d1=Number.isFinite(p1.difficulty)?p1.difficulty:5;
 const d2=Number.isFinite(p2.difficulty)?p2.difficulty:5;
 const difficulty=(d0+d1+d2)/3;
 const reviewedControl=(COOPERATION_SKILLS[c0.id]?.[3]?1:0)+(COOPERATION_SKILLS[c1.id]?.[3]?1:0)+(COOPERATION_SKILLS[c2.id]?.[3]?1:0);
 return {frontline,engage,peel,sustain,poke,aoe,ad,ap,burst,difficulty,reviewedControl};
}

function orderMembers(members,profiles,order){
 const fits=(m,p,k)=>k==='engage'?!!COOPERATION_SKILLS[m.champion]?.[3]:k==='burst'?BURST_BUILDS.has(p.build):p[k];
 const scored=members.map((m,i)=>{
  const p=profiles[i];
  const rank=order.findIndex(k=>fits(m,p,k));
  return {m,p,rank:rank<0?order.length:rank};
 }).sort((a,b)=>a.rank-b.rank);
 // Hand out distinct jobs: a member takes the first archetype trait that both
 // fits them and is still unused, so the play order reads as a real relay.
 const used=new Set();
 return scored.map(x=>{
  const fallback=JOB_LABEL[order[x.rank]]||'补足伤害';
  const pick=order.find(k=>!used.has(JOB_LABEL[k])&&fits(x.m,x.p,k));
  const job=pick?JOB_LABEL[pick]:fallback;
  used.add(job);
  return {...x.m,job};
 });
}

export function generateCreativeTrios({targets,candidateSets,champions,patch,style='fun',randomSeed='',familiarity={}}){
 // Creative trios fill exactly the three open party roles. Anything else
 // (duo lane, single补位) is covered by the curated/duos path.
 if(!Array.isArray(targets)||targets.length!==3)return [];
 // Every archetype uses authored role functions and skill jobs. A new raw
 // snapshot cannot renew those rules, even for a trio without a named link.
 const byId=new Map(champions.filter(c=>mechanicReview(c,patch)==='current').map(c=>[c.id,c]));
 // Per-call role-profile cache: generation evaluates up to a thousand triples,
 // each needing three profiles, so sharing them matters.
 const profCache=new Map();
 const prof=(champId,role)=>{const k=`${champId}:${role}`;let p=profCache.get(k);if(!p){p=profile(byId.get(champId),role);profCache.set(k,p);}return p;};
 const pools=targets.map(role=>explorationPool(candidateSets[role]?.filter(c=>byId.has(c.id)&&conventionalRole(byId.get(c.id),role,profCache))||[],role,randomSeed,12,familiarity[role]));
 if(pools.some(p=>!p.length))return [];
 const curatedTrioSets=new Set(TRIOS.map(t=>t.members.map(m=>`${m.role}:${m.champion}`).sort().join('|')));
 const curatedDuoSets=new Set(DUOS.map(comboKey));
 const curatedChampions=new Set([...TRIOS.flatMap(t=>t.members.map(m=>m.champion)),...DUOS.flatMap(d=>comboMembers(d).map(m=>m.champion))]);
 const diffCap=style==='wild'?8:7;
 const best=new Map();
 const [r0,r1,r2]=targets;
 const [pool0,pool1,pool2]=pools;
 for(let i0=0;i0<pool0.length;i0++){
  const a=pool0[i0],p0=prof(a.id,r0),m0=r0+':'+a.id,nov0=curatedChampions.has(a.id)?0:1;
  for(let i1=0;i1<pool1.length;i1++){
   const b=pool1[i1];
   if(b.id===a.id)continue;
   const m1=r1+':'+b.id;
   if(curatedDuoSets.has(sort2(m0,m1)))continue;
   const p1=prof(b.id,r1),nov1=nov0+(curatedChampions.has(b.id)?0:1);
   for(let i2=0;i2<pool2.length;i2++){
    const c=pool2[i2];
    if(c.id===a.id||c.id===b.id)continue;
    const m2=r2+':'+c.id;
    if(curatedDuoSets.has(sort2(m0,m2))||curatedDuoSets.has(sort2(m1,m2)))continue;
    if(curatedTrioSets.has(sort3(m0,m1,m2)))continue;
    const p2=prof(c.id,r2);
    const t=trioTraits3(p0,p1,p2,a,b,c);
    if(t.difficulty>diffCap)continue;
    const novelty=nov1+(curatedChampions.has(c.id)?0:1);
    let tiebreak=null;
    for(let ai=0;ai<ARCHETYPES.length;ai++){
     const arch=ARCHETYPES[ai];
     if(!arch.need(t))continue;
     if(t.ad<arch.floor.ad||t.ap<arch.floor.ap)continue;
     const score=arch.fit(t)+novelty;
     const cur=best.get(arch.id);
     if(!cur||score>cur.score){
      tiebreak??=sort3(a.id,b.id,c.id);
      best.set(arch.id,{arch,t,profiles:[p0,p1,p2],roles:targets,champs:[a,b,c],score,tiebreak,novelty});
     }else if(score===cur.score){
      tiebreak??=sort3(a.id,b.id,c.id);
      if(tiebreak<cur.tiebreak)best.set(arch.id,{arch,t,profiles:[p0,p1,p2],roles:targets,champs:[a,b,c],score,tiebreak,novelty});
     }
    }
   }
  }
 }
 return [...best.values()]
  .sort((x,y)=>y.score-x.score||x.arch.id.localeCompare(y.arch.id))
  .slice(0,3)
  .map(entry=>buildDescriptor(entry,byId));
}

// The incremental product search visits complete triples itself. Describe
// only the triple it is grading; a synchronous 12 x 12 x 12 seed tournament
// is unnecessary before the first cancellable slice.
export function createCreativeTrioLookup({targets,candidateSets,champions,patch,style='fun',profiles=new Map(),reviews=new Map()}){
 if(targets.length!==3)return ()=>null;
 const byId=new Map(champions.map(champion=>[champion.id,champion]));
 const allowed=targets.map(role=>new Set(candidateSets[role].map(champion=>champion.id)));
 const trios=new Set(TRIOS.map(comboKey)),duos=new Set(DUOS.map(comboKey));
 const authored=new Set([...TRIOS,...DUOS].flatMap(combo=>comboMembers(combo).map(member=>member.champion)));
 return slots=>{
  const members=targets.map(role=>slots.find(slot=>slot.role===role)),heroes=members.map(member=>byId.get(member?.champion));
  if(heroes.some((hero,i)=>!hero||!allowed[i].has(hero.id))||new Set(heroes.map(hero=>hero.id)).size!==3)return null;
  const keys=members.map(member=>member.role+':'+member.champion);
  if(trios.has(sort3(keys[0],keys[1],keys[2]))||duos.has(sort2(keys[0],keys[1]))||duos.has(sort2(keys[0],keys[2]))||duos.has(sort2(keys[1],keys[2])))return null;
  for(let i=0;i<heroes.length;i++){
   const hero=heroes[i];if(!reviews.has(hero.id))reviews.set(hero.id,mechanicReview(hero,patch));
   if(reviews.get(hero.id)!=='current'||!conventionalRole(hero,targets[i],profiles))return null;
  }
  const prof=heroes.map((hero,i)=>{const key=hero.id+':'+targets[i];if(!profiles.has(key))profiles.set(key,profile(hero,targets[i]));return profiles.get(key);});
  const traits=trioTraits(prof,heroes);if(traits.difficulty>(style==='wild'?8:7))return null;
  const novelty=heroes.filter(hero=>!authored.has(hero.id)).length;
  const choices=ARCHETYPES.filter(arch=>arch.need(traits)&&traits.ad>=arch.floor.ad&&traits.ap>=arch.floor.ap).map(arch=>({arch,score:arch.fit(traits)+novelty})).sort((a,b)=>b.score-a.score||a.arch.id.localeCompare(b.arch.id));
  const best=choices[0];return best?buildDescriptor({...best,t:traits,profiles:prof,roles:targets,champs:heroes},byId):null;
 };
}

function buildDescriptor({arch,t,profiles,roles,champs,score},byId){
 const members=roles.map((role,i)=>({role,champion:champs[i].id}));
 const ordered=orderMembers(members,profiles,arch.order);
 const names=ordered.map(o=>byId.get(o.champion)?.name||o.champion);
 const opener=ordered[0],follow=ordered[1],carry=ordered[2];
 const why=`${names[0]}${opener.job}，${names[1]}${follow.job}，${names[2]}${carry.job}——${arch.hook}。`;
 const opening=[roles.some(r=>['top','mid','bottom'].includes(r))?'线上成员稳住兵线':null,roles.includes('jungle')?'打野按安全路线发育':null,roles.includes('support')?'辅助把视野与保护留给搭档':null].filter(Boolean).join('，');
 const plan=`开局按各自位置分工：${opening}；所有人先报当前技能与可到场时间，不能到场就继续发育。${arch.play}。`;
 const checks=[t.reviewedControl>=1?`有条件留人${t.reviewedControl}人`:'没有已核对的稳定控制衔接',t.aoe>=1?'范围覆盖':'',t.ad>=.8&&t.ap>=.8?'伤害分工':'',t.difficulty<=6?'难度适中':''].filter(Boolean);
 return {
  id:`creative-${arch.id}`,
  archetype:arch.id,archetypeName:arch.name,tempo:arch.id==='mixed'&&!t.reviewedControl?'growth':arch.tempo,
  name:`创意 · ${arch.name}`,
  members,ordered:ordered.map(o=>({role:o.role,champion:o.champion,job:o.job})),
  why,plan,
  steps:[`${names[0]}：${opener.job}`,`${names[1]}：${follow.job}`,`${names[2]}：${carry.job}`],
  window:arch.window,
  caution:`${t.peel?'': '缺少保护，被反开时各自先保命；'}${t.difficulty>6?'平均难度偏高，先约好进场顺序再锁；':''}这套由机制规则推导，第一次玩先打一局试试配合。`,
  feasibility:`可行性：${checks.length?checks.join('、'):'基础分工齐备'}`,
  difficulty:'值得尝试',
  bonus:10+Math.min(6,Math.floor(score/4)),
 };
}
