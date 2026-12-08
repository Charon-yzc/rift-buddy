import {conventionalRole} from './rules.mjs';
import {sidePressureActors,hasSidePressurePair} from './side-pressure.mjs';

// Curated mechanism fit, not match statistics or a win probability. Small
// groups spend more of the budget on their actual partnership; larger groups
// must also turn those partnerships into a usable team plan and damage mix.
const BUDGETS={
 2:{connections:28,lanes:20,tactics:32,damage:10,readiness:10},
 3:{connections:25,lanes:18,tactics:32,damage:15,readiness:10},
 4:{connections:23,lanes:16,tactics:32,damage:16,readiness:13},
 5:{connections:22,lanes:15,tactics:32,damage:18,readiness:13},
};
const MINORITY_DIVISOR={2:.14,3:.2,4:.23,5:.25};
const clamp=(value,min=0,max=1)=>Math.max(min,Math.min(max,value));
const round=value=>Math.round(value*10)/10;
const memberKey=m=>m.coopKey||`${m.role}:${m.champion}`;
const roleSort={bottom:0,jungle:1,mid:2,support:3,top:4};
const memberOrder=(a,b)=>a.role!==b.role&&a.role in roleSort&&b.role in roleSort?roleSort[a.role]-roleSort[b.role]:memberKey(a).localeCompare(memberKey(b));
const isTank=p=>p.build==='tank'||p.build==='supportTank';
const offensive=m=>!isTank(m.p)&&m.p.build!=='enchanter';
const ranged=m=>(m.c?.stats?.attackrange??0)>250;
const carry=m=>!!m.p.sustain&&offensive(m);
const name=m=>m.c?.name||m.champion;
const relationshipKey=m=>m.relKey||(memberKey(m)+':'+((m.p.peel?1:0)|(m.p.engage?2:0)|(m.p.frontline?4:0)|(m.p.poke?8:0)|(m.p.aoe?16:0)|(carry(m)?32:0)|(offensive(m)?64:0)|(ranged(m)?128:0)));
const singleProfBox={cur:null,get(){return this.cur;}};
const pairScratch=[null,null];

// Return the strongest supported relationship, never the sum of synonymous
// tags. Protection and setup must come from a different member than output.
function relationship(a,b,graph,details,key=null){
 const cache=details?null:graph?.fitCache;
 if(cache!==null&&cache!==undefined){
  const cached=cache.get(key);
  if(cached!==undefined)return cached;
 }
 let quality=0,kind='',edge=null,control=0,mechanism=null;
 const offer=(value,label)=>{if(value>quality){quality=value;kind=label;}};
 const ap=a.p,bp=b.p;
 const aOff=!isTank(ap)&&ap.build!=='enchanter',bOff=!isTank(bp)&&bp.build!=='enchanter';
 const aCarry=!!ap.sustain&&aOff,bCarry=!!bp.sustain&&bOff;
 if(ap.peel&&bCarry)offer(ranged(b)?.73:.65,'保护接持续输出');
 if(ap.engage&&bOff)offer(bp.aoe?.68:bp.sustain?.64:.59,'先手接伤害');
 if(ap.frontline&&bCarry)offer(ranged(b)?.57:.48,'承伤接持续输出');
 if(ap.peel&&bp.poke&&bOff)offer(.56,'消耗与接应');
 if(bp.peel&&aCarry)offer(ranged(a)?.73:.65,'保护接持续输出');
 if(bp.engage&&aOff)offer(ap.aoe?.68:ap.sustain?.64:.59,'先手接伤害');
 if(bp.frontline&&aCarry)offer(ranged(a)?.57:.48,'承伤接持续输出');
 if(bp.peel&&ap.poke&&aOff)offer(.56,'消耗与接应');
 if(ap.poke&&bp.poke)offer(.73,'共同远程消耗');
 if(aOff&&bOff&&ap.sustain!==bp.sustain)offer(.56,'短轮次与持续输出互补');
 if(hasSidePressurePair(a,b))offer(.76,'边线压力与接应');
 if(ap.engage&&bp.engage)offer(aOff||bOff?.48:.28,'控制错开接力');
 if(graph){
  const verified=graph.mechanics?.has?.(a.champion)&&graph.mechanics.has(b.champion)?graph.mechanics.match(a,b,details):null;
  if(verified){
   offer(verified.relation.quality,verified.relation.label);
   mechanism={...verified.tactic,relationshipEvidence:verified.relation.evidence};
  }
  const authored=graph.edge(a,b);
  if(authored?.current){offer(authored.family.startsWith('pair:')?.95:.9,authored.name);edge=authored;if(authored.control)control=.85;}
  // Skill-only control relays carry less evidence than a reviewed specific
  // interaction. A conditional stun is not promoted to reliable initiation.
  if(!authored?.current&&quality<.64){
   pairScratch[0]=a;pairScratch[1]=b;
   const skill=graph.skills?.edges(pairScratch)?.[0];
   pairScratch[0]=null;pairScratch[1]=null;
   if(skill){const lead=skill.a===a.champion?a:b,follow=lead===a?b:a;
    if(follow===a?aOff:bOff){offer(lead.p.engage?.6:.38,'有条件控制接输出');control=lead.p.engage?.75:.62;}
    if(details&&!edge)edge=skill;
   }
  }
 }
 const result=details?{quality,kind,control,mechanism,edge,a:a.champion,b:b.champion}:{quality,kind,control,mechanism,a:a.champion,b:b.champion};
 // Search repeatedly grades the same pairs in many different whole teams.
 // The cache belongs to this graph/input only and retains scalar relations,
 // with all profile/range bits used above in the key; displayed details are
 // always recomputed. Bound it instead of retaining every searched lineup.
 if(cache&&cache.size<16384)cache.set(key,result);
 return result;
}

const mstBestScratch=new Float64Array(8);
const mstMatrixScratch=new Float64Array(64);
const mstJoinedScratch=new Int32Array(8);
const relIdsScratch=new Int32Array(8);
const fallbackRelKeyIds=new WeakMap();

function getRelKeyIds(graph){
 if(graph.relKeyIds)return graph.relKeyIds;
 let map=fallbackRelKeyIds.get(graph.fitCache);
 if(!map){map=new Map();fallbackRelKeyIds.set(graph.fitCache,map);}
 return map;
}

function connectionQuality(members,graph,details){
 const n=members.length;
 const best=n<=8?mstBestScratch:new Float64Array(n);
 const matrix=n<=8?mstMatrixScratch:new Float64Array(n*n);
 const joinedOrder=n<=8?mstJoinedScratch:new Int32Array(n);
 for(let i=0;i<n;i++)best[i]=0;
 for(let i=0,total=n*n;i<total;i++)matrix[i]=0;
 const pairs=details?[]:null,mechanisms=[];let control=0;
 const useKeys=!details&&Boolean(graph?.fitCache);
 if(useKeys){
  const idMap=getRelKeyIds(graph);
  const ids=n<=8?relIdsScratch:new Int32Array(n);
  for(let i=0;i<n;i++){
   const rk=relationshipKey(members[i]);
   let id=idMap.get(rk);
   if(id===undefined){id=idMap.size;idMap.set(rk,id);}
   ids[i]=id;
  }
  for(let i=0;i<n;i++){
   const idA=ids[i],mA=members[i];
   for(let j=i+1;j<n;j++){
    const idB=ids[j];
    const pairKey=idA<16384&&idB<16384?((idA<<14)|idB):`${idA}|${idB}`;
    const link=relationship(mA,members[j],graph,false,pairKey);
    const q=link.quality;
    matrix[i*n+j]=q;matrix[j*n+i]=q;
    if(q>best[i])best[i]=q;
    if(q>best[j])best[j]=q;
    if(link.control>control)control=link.control;
    if(link.mechanism)mechanisms.push(link.mechanism);
   }
  }
 }else{
  for(let i=0;i<n;i++)for(let j=i+1;j<n;j++){
   const link=relationship(members[i],members[j],graph,details,null);
   const q=link.quality;
   matrix[i*n+j]=q;matrix[j*n+i]=q;
   if(q>best[i])best[i]=q;
   if(q>best[j])best[j]=q;
   if(link.control>control)control=link.control;
   if(link.mechanism)mechanisms.push(link.mechanism);
   if(details&&q)pairs.push(link);
  }
 }
 // A maximum spanning tree asks whether everyone can join the partnership.
 // Counting every pair would give a five-person group ten opportunities to
 // earn points and a duo only one, and reward repeated copies of one function.
 joinedOrder[0]=0;
 let joinedCount=1,tree=0;
 if(n<=30){
  let joinedMask=1;
  while(joinedCount<n){
   let value=-1,next=-1;
   for(let idx=0;idx<joinedCount;idx++){
    const rowOffset=joinedOrder[idx]*n;
    for(let j=0;j<n;j++){
     if(!(joinedMask&(1<<j))&&matrix[rowOffset+j]>value){value=matrix[rowOffset+j];next=j;}
    }
   }
   joinedOrder[joinedCount++]=next;
   joinedMask|=1<<next;
   tree+=value;
  }
 }else{
  const joinedFlags=new Uint8Array(n);joinedFlags[0]=1;
  while(joinedCount<n){
   let value=-1,next=-1;
   for(let idx=0;idx<joinedCount;idx++){
    const rowOffset=joinedOrder[idx]*n;
    for(let j=0;j<n;j++){
     if(!joinedFlags[j]&&matrix[rowOffset+j]>value){value=matrix[rowOffset+j];next=j;}
    }
   }
   joinedOrder[joinedCount++]=next;
   joinedFlags[next]=1;
   tree+=value;
  }
 }
 let bestSum=0;
 for(let i=0;i<n;i++)bestSum+=best[i];
 return {quality:.65*bestSum/n+.35*tree/(n-1),pairs,control,mechanisms};
}

function tacticalQuality(members,connections){
 const n=members.length,restLen=n-1;
 let bestQuality=0,bestId='none',bestName='尚无共同执行的战术';
 const offer=(quality,id,label)=>{if(quality>bestQuality){bestQuality=quality;bestId=id;bestName=label;}};
 for(let li=0;li<n;li++){
  const lead=members[li];
  if(lead.p.engage){
   let hasOff=false,sum=0;
   for(let i=0;i<n;i++){
    if(i===li)continue;
    const m=members[i];
    if(offensive(m)){hasOff=true;sum+=m.p.aoe||m.p.sustain?1:.85;}
    else sum+=m.p.frontline||m.p.peel?.75:.3;
   }
   if(hasOff)offer(.5+.33*(sum/restLen),'engage','先手留人，队友接同一目标');
  }
  if(lead.p.peel){
   let hasCarry=false,sum=0;
   for(let i=0;i<n;i++){
    if(i===li)continue;
    const m=members[i];
    if(carry(m)){hasCarry=true;sum+=1;}
    else sum+=m.p.frontline||m.p.peel?.85:m.p.poke?.7:.45;
   }
   if(hasCarry)offer(.5+.33*(sum/restLen),'protect','保护持续输出，接反打');
  }
  if(lead.p.frontline){
   let hasCarry=false,sum=0;
   for(let i=0;i<n;i++){
    if(i===li)continue;
    const m=members[i];
    if(carry(m)){hasCarry=true;sum+=1;}
    else sum+=m.p.peel||m.p.engage?.85:offensive(m)?.65:.3;
   }
   if(hasCarry)offer(.4+.4*(sum/restLen),'front-to-back','前排接触，后排持续输出');
  }
 }
 let hasOffensive=false,controlPartSum=0,pokerCount=0,hasCover=false,pokePartSum=0,holding=0,sustainedCount=0,protectCount=0;
 for(let i=0;i<n;i++){
  const m=members[i],p=m.p,isOff=offensive(m),isCover=Boolean(p.peel||p.frontline);
  if(isOff)hasOffensive=true;
  controlPartSum+=isOff||p.engage||isCover?1:.4;
  if(p.poke&&isOff)pokerCount++;
  if(isCover){hasCover=true;protectCount++;}
  pokePartSum+=p.poke||isCover?1:.35;
  if(p.poke||isCover)holding++;
  if(p.sustain&&isOff)sustainedCount++;
 }
 if(connections.control&&hasOffensive){
  offer(connections.control*(controlPartSum/n),'catch','实际控制命中后，集中同一目标');
 }
 if(pokerCount>=2){
  offer((n===2?.86:hasCover?.94:.72)*(pokePartSum/n),'poke','共同消耗，保留接应距离');
 }
 if(sidePressureActors(members)){
  offer(n===2?.9:.78+.16*Math.min(1,holding/2),'side-pressure','边线施压，队友接应或守线');
 }
 if(sustainedCount&&protectCount)offer(.7+.12*Math.min(1,protectCount/Math.max(1,sustainedCount)),'sustained','承接压力，持续输出安全目标');
 // A pinned spell interaction competes inside the existing tactic budget.
 // An isolated pair cannot speak for an otherwise unconnected larger group.
 const mechanisms=connections.mechanisms;
 for(let i=0;i<mechanisms.length;i++){
  const mechanism=mechanisms[i];
  offer(mechanism.tactic*(2/n+(1-2/n)*connections.quality),'mechanism',mechanism.label);
 }
 return {quality:bestQuality,id:bestId,name:bestName};
}

function readinessQuality(members){
 const n=members.length;
 let knownCount=0,base=0,growing=0,cover=false;
 for(let i=0;i<n;i++){
  const p=members[i].p,w=p.window;
  if(w){
   knownCount++;
   if(w.kind==='base')base++;
   else if(w.kind==='growth'||w.kind==='items')growing++;
  }
  if(!cover&&(p.peel||p.frontline||p.poke))cover=true;
 }
 // A preparation checkpoint is a condition, not an assertion of power at a minute.
 // Reward a bridge for growing partners; no kit is excluded for lacking hard CC.
 return knownCount/n*(growing&&base?.95:growing&&cover?.9:growing===n?.55:.85);
}

/**
 * Pure, bounded fit using analyzeTeam's already-profiled members and the
 * recommend call's cached graph. No graph construction or catalogue scans.
 * details:false keeps exactly the same score while skipping presentation data.
 * expectedSize is this scoring group's planned size, never five by default.
 */
export function compositionFit(analysis,graph,{expectedSize,details=true}={}){
 const rawMembers=analysis?.members;
 const members=[];
 let allCount=0;
 if(Array.isArray(rawMembers)){
  for(let i=0;i<rawMembers.length;i++){
   const m=rawMembers[i];
   if(!m?.champion)continue;
   allCount++;
   if(m.p?.reviewed&&m.c)members.push(m);
  }
 }
 const known=members.length;
 if(known>1){
  if(known<=5){
   for(let i=1;i<known;i++){
    const cur=members[i];
    let j=i-1;
    while(j>=0&&memberOrder(members[j],cur)>0){members[j+1]=members[j];j--;}
    members[j+1]=cur;
   }
  }else members.sort(memberOrder);
 }
 const requested=Math.max(allCount,Number.isFinite(expectedSize)?Math.floor(expectedSize):allCount);
 const size=Math.min(5,Math.max(2,requested)),confidence=requested?Math.round(100*known/requested)/100:0;
 if(known<2)return {score:null,rawScore:0,known,size:requested,confidence,breakdown:[],strengths:[],gaps:['至少需要两位资料已核对的英雄，才能判断成员配合。'],reason:'配合资料不足：至少需要两位已知英雄。规则分，不是胜率。'};
 const weights=BUDGETS[size],connections=connectionQuality(members,graph,details),tactics=tacticalQuality(members,connections);
 let laneCount=0,ad=0,ap=0,sustained=0,frontline=0,peel=0,damageDealers=0,rangedCarries=0;
 for(let i=0;i<known;i++){
  const m=members[i],p=m.p;
  // Reuse the caller's profile; conventionalRole still applies its reviewed
  // unusual-position exclusions without constructing another profile.
  if(m.conv!==undefined){
   if(m.conv)laneCount++;
  }else{
   singleProfBox.cur=p;
   if(conventionalRole(m.c,m.role,singleProfBox))laneCount++;
   singleProfBox.cur=null;
  }
  // Supports/tanks do not impersonate a full second damage carry. In
  // particular, moving an enchanter to mid does not create an AP damage core.
  const tank=isTank(p),isOff=!tank&&p.build!=='enchanter';
  const weight=p.build==='enchanter'?.2:m.role==='support'?.25:tank?.45:1;
  ad+=(p.damageWeights?.ad||0)*weight;ap+=(p.damageWeights?.ap||0)*weight;
  if(p.sustain&&isOff){
   sustained++;
   if(ranged(m))rangedCarries++;
  }
  if(p.frontline)frontline++;
  if(p.peel)peel++;
  if(isOff)damageDealers++;
 }
 const minority=ad+ap?Math.min(ad,ap)/(ad+ap):0;
 const damage=clamp(minority/MINORITY_DIVISOR[size]);
 const lanes=laneCount/known;
 const readiness=readinessQuality(members);
 const gaps=details?[]:null;let deduction=0;
 const penalize=(points,text)=>{deduction+=points;if(details)gaps.push(text);};
 if(!damageDealers)penalize(20,'缺少能接控制兑现伤害的成员，控制或保护不能替代输出。');
 if(size>=3){
  if(!sustained)penalize(size===3?5:9,'持续输出缺口：一轮技能后不宜久战，资源争夺也需要额外处理。');
  if(!frontline&&sustained&&tactics.id!=='poke')penalize(size===3?4:8,'缺少能承接正面压力的成员，输出位置依赖走位与反打。');
  if(!peel&&rangedCarries>=2)penalize(size===3?5:9,'多位远程持续输出缺少队友保护，受到突进时职责重叠。');
  if(damageDealers>=known-1&&!frontline&&!peel)penalize(size===3?4:7,'输出职责集中，缺少接应者，不能只靠每人各自打伤害。');
  if(size>=4&&sustained>=known-1&&!frontline)penalize(7,'持续输出成员过多，单一保护者难以同时照顾所有进场和输出位置。');
  if(minority<.08)penalize(size===3?3:6,'伤害类型明显集中，对手可集中购买一种防御。');
 }
 let positionedLength=0,duplicates=0,duplicateHeroes=0;
 for(let i=0;i<known;i++){
  const ri=members[i].role,ci=members[i].champion;
  if(ri){
   positionedLength++;
   for(let j=0;j<i;j++)if(members[j].role===ri){duplicates++;break;}
  }
  for(let j=0;j<i;j++)if(members[j].champion===ci){duplicateHeroes++;break;}
 }
 if(duplicates)penalize(duplicates*12,'成员位置冲突，需要先确定各自分路。');
 if(duplicateHeroes)penalize(duplicateHeroes*20,'同一英雄重复，阵容无法按这些成员同时执行。');
 const subtotal=weights.connections*connections.quality+weights.lanes*lanes+weights.tactics*tactics.quality+weights.damage*damage+weights.readiness*readiness;
 // Missing or unreviewed participants reduce both the observed score and its
 // ceiling, rather than allowing one good pair to stand in for unknown allies.
 const completeness=known/requested,rawScore=clamp((subtotal-deduction)*(.6+.4*completeness),0,100*completeness);
 const score=Math.round(rawScore);
 if(!details)return {score,rawScore,known,size:requested,confidence};
 const components={connections:connections.quality,lanes,tactics:tactics.quality,damage,readiness};
 const strengths=[];
 const strongest=[...connections.pairs].sort((a,b)=>b.quality-a.quality||`${a.a}:${a.b}`.localeCompare(`${b.a}:${b.b}`)).slice(0,2);
 for(const link of strongest)if(link.quality>=.56){const pair=members.filter(m=>[link.a,link.b].includes(m.champion)).map(name).join('与');strengths.push(`${pair}：${link.kind}${link.edge?.current?'（已核对技能条件）':''}`);}
 if(tactics.quality>=.65)strengths.push(tactics.name);
 if(damage>=.8&&size>=3)strengths.push('物理与法术伤害均有实际来源');
 if(!connections.pairs.some(p=>p.quality>=.56))gaps.push('暂无已核对的专属联动，主要按共同职责或有条件接控估算，需约定共同目标。');
 if(laneCount<positionedLength)gaps.push('存在非常规分路，需另外确认对线与经济分配。');
 if(positionedLength<known)gaps.push(`${known-positionedLength} 位公开队友分路未知：只参考英雄特征，不计其分路可执行分。`);
 if(known<requested)gaps.push(`仅 ${known}/${requested} 位成员有已核对资料，其余不按已有配合计分。`);
 const labels={connections:'成员衔接',lanes:'分路可执行',tactics:'共同战术',damage:'伤害来源',readiness:'行动条件'};
 const breakdown=Object.entries(weights).map(([key,max])=>({key,label:labels[key],points:round(max*components[key]),max}));
 if(deduction)breakdown.push({key:'gaps',label:'明显缺口',points:-deduction,max:0});
 const correction=round(score-breakdown.reduce((sum,row)=>sum+row.points,0));
 if(correction)breakdown.push({key:'confidence',label:'完整度与取整',points:correction,max:0});
 return {score,rawScore,known,size:requested,confidence,breakdown,strengths,gaps,tactic:tactics,
  relationships:strongest.map(({edge,mechanism,...link})=>({...link,...(mechanism?.relationshipEvidence?{condition:mechanism.relationshipEvidence.condition,sourceUrls:mechanism.relationshipEvidence.sourceUrls,mechanicEvidence:mechanism.relationshipEvidence}:edge?.current?{condition:edge.condition,sourceUrls:edge.sourceUrls}:{} )})),
  reason:`${known} 人配合：${breakdown.map(row=>`${row.label} ${row.points}${row.max?'/'+row.max:''}`).join(' · ')}。${known<requested?'资料不全已降低分数。':''}规则分，不是胜率。`};
}
