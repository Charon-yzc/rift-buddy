// Mechanism references: Riot Data Dragon and same-patch 16.20 character
// SpellLevelUpInfoList. Udyr/Jayce sixth basic rank unlocks at level 11;
// Elise/Nidalee/Karma start with a free R rank. Aphelios' live ability ranks
// cannot identify his invested stat points, so his advice remains descriptive.
// These are curated options, not a claim that a rank order is statistically best.
const special=new Set(['Aphelios','Udyr','Elise','Jayce','Nidalee','Karma','Azir','Shen','Zilean','Yuumi']);
const freeUltimate=new Set(['Elise','Nidalee','Karma']);
const firstUnlock={Azir:{Q:2,E:2},Shen:{W:2},Zilean:{W:2},Yuumi:{W:2}};
const keys=['Q','W','E','R'];
const initialRanks=champion=>({Q:0,W:0,E:0,R:freeUltimate.has(champion)||champion==='Jayce'?1:0});
// OP.GG's 16.20 bottom priority is Q > E > W. This is an attribute
// preparation reference, never an ordinary ability-rank sequence (the source
// also renders automatic R entries, which cannot identify stat investments).
export function attributePreparation(champion){
 return champion==='Aphelios'?{kind:'attributes',title:'厄斐琉斯属性加点',priority:['攻击力','穿甲','攻速'],
  action:'默认优先攻击力，再穿甲，最后攻速；每次升级在游戏内属性面板确认当前已投点和可用选项，再按此顺序补点。',
  note:'下路静态准备参考，可按出装与普攻手感调整；Q 与 R 随等级自动学习和成长。助手未读取已投属性点，不提示本次必须点哪一项。',
  patch:'16.20',reviewedAt:'2026-10-10',source:'OP.GG 下路优先级；Riot 特殊升级机制',sourceUrl:'https://op.gg/lol/champions/aphelios/build',
  mechanismUrls:['https://www.leagueoflegends.com/en-au/news/game-updates/aphelios-kit-primer/','https://www.leagueoflegends.com/en-us/news/game-updates/patch-10-8-notes/']}:null;
}
function rankCap(champion,key,level){
 // Same-patch CharacterRecords/Root SpellLevelUpInfoList: these first ranks
 // require level 2, independently of points spent in another ability.
 const unlock=firstUnlock[champion]?.[key];
 if(unlock!==undefined&&level<unlock||level<1)return 0;
 const half=(level+1)>>1;
 if(champion==='Yuumi'&&key==='Q')return half<6?half:6;
 if(champion==='Udyr'||champion==='Jayce'&&key!=='R')return half<6?half:6;
 if(champion==='Jayce')return 1;
 if(key==='R')return (freeUltimate.has(champion)?1:0)+(level>=16?3:level>=11?2:level>=6?1:0);
 return half<5?half:5;
}
export function skillMechanismNote(champion){
 return champion==='Yuumi'?'Q 可升六级，第六级从英雄11级解锁；W 的主动投入从2级开始。尚未验证实时数据中自动可用 W 的等级与已投点对应关系，暂展示所选静态顺序，不推算本次升级。':champion==='Azir'?'一级只能学习 W；Q / E 从英雄2级解锁，攒点时按当前英雄等级确认，不要求先投入 W。':(champion==='Shen'||champion==='Zilean')?'一级可学习 Q / E，W 从英雄2级解锁；攒点时按当前英雄等级确认，不要求先投入其他技能。':champion==='Udyr'?'四种姿态都可从一级学习，第六级在英雄11级解锁；R不是普通大招。':champion==='Jayce'?'R自动学习，不消耗技能点；Q / W / E各可升六级，第六级在英雄11级解锁。':freeUltimate.has(champion)?'R在一级自带一级，不消耗技能点；后续R在6 / 11 / 16级升级。':champion==='Aphelios'?'技能自动成长，升级点用于攻击力、攻速与穿甲；请按游戏内属性加点，实时技能等级不能还原已投属性点。':'';
}
export function legalSkillOrder(order,champion=null){
 if(typeof order!=='string'||order.length<3||order.length>18)return false;
 return legalSkillPrefix(order,champion);
}
export function legalSkillPrefix(order,champion=null){
 if(typeof order!=='string'||order.length>18||champion==='Aphelios')return false;
 const isJayce=champion==='Jayce';
 let q=0,w=0,e=0,r=freeUltimate.has(champion)||isJayce?1:0;
 for(let i=0;i<order.length;i++){
  const c=order.charCodeAt(i),level=i+1;
  if(c===81){if(++q>rankCap(champion,'Q',level))return false;}
  else if(c===87){if(++w>rankCap(champion,'W',level))return false;}
  else if(c===69){if(++e>rankCap(champion,'E',level))return false;}
  else if(c===82){if(isJayce||++r>rankCap(champion,'R',level))return false;}
  else return false;
 }
 return true;
}
export function fillSkillOrder(prefix,champion,{preferred='',priority='QWE',first='QWE'}={}){
 if(typeof prefix!=='string'||prefix.length>18||champion==='Aphelios')return null;
 const isJayce=champion==='Jayce',isUdyr=champion==='Udyr';
 let q=0,w=0,e=0,r=freeUltimate.has(champion)||isJayce?1:0;
 for(let i=0;i<prefix.length;i++){
  const c=prefix.charCodeAt(i),level=i+1;
  if(c===81){if(++q>rankCap(champion,'Q',level))return null;}
  else if(c===87){if(++w>rankCap(champion,'W',level))return null;}
  else if(c===69){if(++e>rankCap(champion,'E',level))return null;}
  else if(c===82){if(isJayce||++r>rankCap(champion,'R',level))return null;}
  else return null;
 }
 preferred=typeof preferred==='string'?preferred:'';
 priority=typeof priority==='string'?priority:'QWE';
 first=typeof first==='string'?first:'';
 const tryAdd=(k,level)=>{
  if(k==='Q'){if(q+1<=rankCap(champion,'Q',level)){q++;return true;}return false;}
  if(k==='W'){if(w+1<=rankCap(champion,'W',level)){w++;return true;}return false;}
  if(k==='E'){if(e+1<=rankCap(champion,'E',level)){e++;return true;}return false;}
  if(k==='R'){if(!isJayce&&r+1<=rankCap(champion,'R',level)){r++;return true;}return false;}
  return false;
 };
 let order=prefix;
 while(order.length<18){
  const i=order.length,level=i+1;
  let picked='';
  const c0=preferred[i];
  if(c0&&tryAdd(c0,level))picked=c0;
  else if(i<3&&first[i]&&tryAdd(first[i],level))picked=first[i];
  else if(!isUdyr&&tryAdd('R',level))picked='R';
  else {
   for(let p=0;p<priority.length;p++){
    const cp=priority[p];
    if(cp&&tryAdd(cp,level)){picked=cp;break;}
   }
   if(!picked){
    if(tryAdd('Q',level))picked='Q';
    else if(tryAdd('W',level))picked='W';
    else if(tryAdd('E',level))picked='E';
    else if(tryAdd('R',level))picked='R';
   }
  }
  if(!picked)return null;
  order+=picked;
 }
 return order;
}
export function editSkillOrder(order,champion,index,key,{priority,first}={}){
 const current=fillSkillOrder(legalSkillOrder(order,champion)?order:'',champion,{priority,first});
 if(!current||!Number.isInteger(index)||index<0||index>=18||!keys.includes(key)||!legalSkillPrefix(current.slice(0,index)+key,champion))throw Error('这个等级不能投入所选技能，请核对可升级选项');
 return fillSkillOrder(current.slice(0,index)+key,champion,{preferred:current,priority,first});
}
export function validateCustomSkillOrder(value,champion){
 if(!value||!/^\d{2}\.\d{1,2}$/.test(value.patch||'')||!legalSkillOrder(value.order,champion))throw Error('自选加点序列不符合英雄等级规则');
 // Partial sender openings must retain their later priority: EQW for the
 // first three points does not imply maxing Q before W afterwards.
 const priority=value.priority;
 if(priority!==undefined&&(value.order.length!==3||typeof priority!=='string'||! /^[QWER]{3,4}$/.test(priority)||new Set(priority).size!==priority.length))throw Error('开局加点的后续优先级不可用');
 return {order:value.order,patch:value.patch,...(priority!==undefined?{priority}:{})};
}
// Retain records accepted before the first-unlock correction for inspection/export, including
// portable backups. This is not an active skill choice: getBuild and room
// adoption still use strict validation. New editor edits use legal prefixes.
// Restrict compatibility to the exact old first-unlock error, never arbitrary
// malformed sequences or other champions' invalid ranks.
export function validateSavedSkillOrder(value,champion){
 try{return validateCustomSkillOrder(value,champion);}catch(error){
  if(!(firstUnlock[champion]?.[value?.order?.[0]]>1))throw error;
  return validateCustomSkillOrder(value,null);
 }
}
export function orderPriority(order,champion=null){const slots=champion==='Udyr'?keys:['Q','W','E'],ranks=Object.fromEntries(slots.map(k=>[k,0])),full=[],max=k=>champion==='Udyr'||champion==='Jayce'||champion==='Yuumi'&&k==='Q'?6:5;for(const k of order||''){if(k in ranks&&++ranks[k]===max(k))full.push(k);}return [...full,...slots.filter(k=>!full.includes(k)).sort((a,b)=>ranks[b]-ranks[a])].join('');}
export function skillOptions(champion,live){
 // Yuumi's automatically available W has no verified Live Client rank/point
 // mapping here. Static paid-point sequences are supported; do not infer the
 // next live investment from an unverified initial W value.
 if(!live?.matched||(champion==='Aphelios'||champion==='Yuumi')||!Number.isInteger(live.level)||live.level<1||live.level>30)return null;
 const ranks=live.skills;
 if(!ranks)return null;
 const initial=initialRanks(champion);
 const rq=ranks.Q,rw=ranks.W,re=ranks.E,rr=ranks.R,lvl=live.level;
 const cq=rankCap(champion,'Q',lvl),cw=rankCap(champion,'W',lvl),ce=rankCap(champion,'E',lvl),cr=rankCap(champion,'R',lvl);
 if(!Number.isInteger(rq)||rq<initial.Q||rq>cq||!Number.isInteger(rw)||rw<initial.W||rw>cw||!Number.isInteger(re)||re<initial.E||re>ce||!Number.isInteger(rr)||rr<initial.R||rr>cr)return null;
 const spent=(rq-initial.Q)+(rw-initial.W)+(re-initial.E)+(rr-initial.R),points=(lvl<18?lvl:18)-spent;
 if(points<0)return null;
 const allowed=[];
 if(points>0){
  if(rq<cq)allowed.push('Q');
  if(rw<cw)allowed.push('W');
  if(re<ce)allowed.push('E');
  if(champion!=='Jayce'&&rr<cr)allowed.push('R');
 }
 return {ranks,initial,spent,points,standardUltimate:champion!=='Udyr',allowed};
}
export function nextSkill(champion,priority,first,live,order=null){
 const options=skillOptions(champion,live);if(!options?.points)return null;
 const {allowed,spent,ranks}=options;
 if(legalSkillOrder(order,champion)&&spent<order.length){
  const expected={Q:options.initial.Q,W:options.initial.W,E:options.initial.E,R:options.initial.R};
  for(let i=0;i<=spent;i++)expected[order[i]]++;
  const firstCandidate=order[spent];
  if(allowed.includes(firstCandidate)&&ranks[firstCandidate]<expected[firstCandidate])return firstCandidate;
  if(typeof priority==='string'){
   for(let i=0;i<priority.length;i++){
    const k=priority[i];
    if(allowed.includes(k)&&ranks[k]<expected[k])return k;
   }
  }
  for(let i=0;i<keys.length;i++){
   const k=keys[i];
   if(allowed.includes(k)&&ranks[k]<expected[k])return k;
  }
 }
 if(options.standardUltimate&&allowed.includes('R'))return 'R';
 // Banked points must not skip earlier unlocks merely because the player is now level 3+.
 const opening=typeof first==='string'&&spent<3?first[spent]:null;
 if(opening&&allowed.includes(opening))return opening;
 const slots=champion==='Udyr'?'QWER':'QWE';
 if(typeof first==='string'){
  for(let i=0;i<first.length;i++){
   const k=first[i];
   if(slots.includes(k)&&ranks[k]===0&&allowed.includes(k))return k;
  }
 }
 if(typeof priority==='string'){
  for(let i=0;i<priority.length;i++){
   const k=priority[i];
   if(slots.includes(k)&&ranks[k]===0&&allowed.includes(k))return k;
  }
  for(let i=0;i<priority.length;i++){
   const k=priority[i];
   if(slots.includes(k)&&allowed.includes(k))return k;
  }
 }
 return null;
}
const protection={
 Lux:{priority:'WEQ',skill:'W',why:'W 曲光屏障可保护友军，提高等级会缩短冷却，适合频繁接团时补保护。',tradeoff:'会推迟 E 的消耗与清线；护盾需要命中队友。'},
 Morgana:{priority:'EQW',skill:'E',why:'E 黑暗之盾吸收魔法伤害，护盾存在时阻止限制效果；提高等级会缩短冷却。',tradeoff:'会推迟 Q 的控制与伤害成长；它不吸收物理伤害，不能在被控后解除控制。'},
 Lulu:{priority:'EWQ',skill:'E',why:'E 帮忙，皮克斯！对友军提供保护，提高等级会缩短冷却。',tradeoff:'相应推迟 Q 的消耗或 W 的成长，需要把 E 留给被集火的队友。'},
 Janna:{priority:'EWQ',skill:'E',why:'E 风暴之眼为友军提供护盾与攻击力，提高等级会缩短冷却。',tradeoff:'会推迟 W 的对线消耗，Q 的打断时机仍需自己判断。'},
 Nami:{priority:'WEQ',skill:'W',why:'W 冲击之潮能治疗友军并伤害敌军，适合反复换血时维持血量。',tradeoff:'需要在安全距离内施放，不应为了弹射走进对方控制范围。'},
 Soraka:{priority:'WQE',skill:'W',why:'W 星之灌注治疗友军，提高等级会缩短冷却，适合持续保护。',tradeoff:'施放消耗自己的生命值，要先保证安全并利用 Q 回复。'},
};
export function recommendSkill({champion,role,priority,first,order=null,live,signals=[],custom=false,reviewed=true}){
 const base=nextSkill(champion,priority,first,live,order),options=skillOptions(champion,live);
 if(!options||!reviewed&&special.has(champion))return {next:null,base:null,changed:false,priority,reason:['Aphelios','Yuumi'].includes(champion)?skillMechanismNote(champion):!reviewed&&special.has(champion)?'特殊英雄加点规则与当前资料不同，暂保留所选序列，请核对游戏内可升级选项。':'技能等级尚未完整读取或不符合该英雄加点规则，暂展示原方案。',caution:'以游戏内可升级技能为准。'};
 if(!options.points)return {next:null,base:null,changed:false,priority,reason:'当前技能点已用完；升级后按新的等级重新计算。',caution:''};
 if(base==='R'&&options.standardUltimate)return {next:'R',base,changed:false,priority,reason:`当前 ${live.level} 级，R 可以升级；${order?'所选加点序列到达 R 节点。':'沿常规方案优先提升大招。'}`,caution:skillMechanismNote(champion)||'这是普通英雄的等级规则；施放时机由你判断。'};
 const relevant=reviewed?signals.filter(s=>s.source==='manual'&&['physical','magic','survival','control','teamProtection'].includes(s.kind)):[];
 let rule=role==='support'&&relevant.length?protection[champion]:null;
 if(['Malphite','Amumu'].includes(champion)&&relevant.some(s=>s.kind==='physical')&&!custom)rule={priority:'EWQ',skill:'E',why:champion==='Malphite'?'E 大地震颤降低附近敌人的攻击速度，适合贴身应对普攻压力。':'E 阿木木的愤怒被动减少物理承伤，受到普攻还会缩短其冷却。',tradeoff:'仅在你需要贴身承伤时考虑；会推迟原方案主技能的成长。'};
 // Keep explicit combo / alternative play styles. Explain instead of silently replacing them.
 if(custom&&rule)return {next:base,base,changed:false,priority,reason:`保留你选择的专用玩法加点。局势备选：${rule.why}`,caution:rule.tradeoff};
 const dynamic=rule&&options.spent>=3?nextSkill(champion,rule.priority,null,live):base;
 const changed=!!dynamic&&dynamic!==base;
 return {next:dynamic,base,changed,priority:rule&&options.spent>=3?rule.priority:priority,
  reason:rule?`${relevant[0].evidence}。${options.spent<3?'先补齐原方案前三级技能。':''}${rule.why}`:base?`${order&&options.spent<order.length?'按所选序列继续补点，保留已学技能。':`按当前方案 ${priority?.split('').join(' › ')}，${base} 仍可升级。`}`:'当前方案未给出可用的加点顺序，请按游戏内提示判断。',
  caution:rule?rule.tradeoff:!reviewed?'机制规则与当前资料不同，已停止自动改加点；请核对游戏内说明。':skillMechanismNote(champion)||'已有技能等级不会重置；来源序列结束后按优先级补点，以游戏内可升级选项为准。'};
}
