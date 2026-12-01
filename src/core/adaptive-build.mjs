import {itemConflicts} from './mechanics.mjs';
import {equipmentRoute} from './route-profile.mjs';

// Conditions come from the user, never from inferred or hidden enemy information.
export function adaptEquipment({items=[],boots=null,late=[],key,support,champion,conditions=[],data,map='11',bottomQuestPlan=false,bootsSelected=false,conditionalFrontline=false,sourceCombination=false}) {
 const activeConditions=Array.isArray(conditions)?conditions:[];
 let core=[...items],tail=[...late],shoe=boots;
 const required=[];
 const adjustments=[],early=[];
 const available=id=>data.items[id]?.maps?.[map]&&data.items[id]?.inStore&&data.items[id]?.gold?.purchasable!==false;
 const name=id=>data.items[id]?.name||String(id);
 const routeProfile=equipmentRoute({items,key,champion,data,support});
 const {tank,enchanter}=routeProfile,mage=routeProfile.kind==='magic',physical=routeProfile.physical;
 if(routeProfile.changed||routeProfile.uncertain)adjustments.push({title:'当前玩法路线',text:routeProfile.reason});
 const replace=(id,title,reason)=>{
  if(!available(id)){adjustments.push({title,text:'当前资料未提供对应装备，请手动核对。'});return;}
  const all=[...core,...tail];
  const alreadyRequired=required.includes(id);
  if(!alreadyRequired)required.push(id);
  if(alreadyRequired||all.includes(id)){adjustments.push({title,text:`路线已有${name(id)}。${reason}`});return;}
  // A family conflict takes priority over the normal third-item replacement.
  const conflict=all.find(old=>itemConflicts(id,[old]));
  let old=conflict;
  if(old){core=core.map(x=>x===old?id:x);tail=tail.map(x=>x===old?id:x);}
  else{old=core[2]||tail.at(-1);if(core.length>2)core.splice(2,1);else if(tail.length)tail.pop();}
  adjustments.push({title,text:`${old?name(old)+' → ':''}${name(id)}。${reason}`});
 };
 if(conditionalFrontline&&activeConditions.includes('ad')&&!activeConditions.includes('ap')&&core[1]===2504&&available(3143)){
  core[1]=3143;
  adjustments.push({title:'前排物理压力分支',text:'第二件败魔换为兰顿，提前补护甲和生命。额外减暴击收益只针对暴击普攻，主动减速需自己使用；同时存在明显魔法压力时保留魔抗分支。'});
 }
 if(bootsSelected&&activeConditions.some(c=>['ad','control'].includes(c)))adjustments.push({title:'保留自选鞋子',text:`继续使用${name(shoe)}。普攻压力可比较铁板靴，控制压力可比较水银之靴；恢复默认鞋子后会按条件调整。`});
 if(!bootsSelected&&activeConditions.includes('ad')&&shoe){shoe=3047;adjustments.push({title:'普攻压力大',text:'鞋子改为铁板靴，针对普攻承伤。'});}
 if(!bootsSelected&&activeConditions.includes('control')&&shoe){shoe=3111;adjustments.push({title:'控制多',text:'鞋子改为水银之靴；同时勾选普攻压力时优先韧性。韧性无法缩短击飞、压制等所有控制。'});}
 if(activeConditions.includes('ap')){
  if(routeProfile.uncertain)adjustments.push({title:'魔法伤害多',text:'当前输出方式尚未确认，保留核心；可在局势备选中考虑抗魔斗篷。'});
  else replace(tank?(support?3190:2504):mage?3102:enchanter?3190:3156,'魔法伤害多','保留前两件配合装备，提前安排魔法防御；对面伤害变化时取消此条件可恢复原路线。');
 }
 // Reserve separate later slots when multiple needs are selected; don't silently undo the previous choice.
 if(activeConditions.includes('heal')){
  if(enchanter&&routeProfile.magic){if(available(3916))early.push(3916);adjustments.push({title:'对手回复多',text:'提前购买湮灭宝珠，需自己造成魔法伤害才能施加重伤；先与队友分工，不强求高价输出装。'});}
  else if(tank||routeProfile.magic||physical)replace(tank?3075:routeProfile.magic?3165:3033,'对手回复多',tank?'荆棘之甲需要受到对方普攻才能施加重伤，无法可靠覆盖远处的回复目标；与队友分工。':'由自己的对应伤害施加重伤；与队友分工，避免全队重复购买。');
  else adjustments.push({title:'对手回复多',text:'当前路线的主要伤害类型未确认，先与队友分工，不自动替换成装。'});
 }
 if(activeConditions.includes('burst')){
  if(routeProfile.kind==='unknown')adjustments.push({title:'容易被秒',text:'混合路线保留核心，请按实际输出与主动使用习惯选择保命装备。'});
  else replace(tank?3190:mage?3157:enchanter?3190:3026,'容易被秒',tank||enchanter?'用护盾提前保护自己与队友；不要等被控制后才尝试使用。':mage?'中娅需要手动主动使用，留给关键爆发。':'提前安排复活装备；复活位置危险时仍需避免盲目进场。');
 }
 const first=core.slice(0,2).filter(id=>!required.some(next=>next!==id&&itemConflicts(next,[id])));
 let sequence=required.length?[...first,...(shoe?[shoe]:[]),...required,...core.slice(2),...tail]:[...core,...(shoe?[shoe]:[]),...tail];
 if(sourceCombination&&shoe===3006&&['Yasuo','Yone'].includes(champion)&&!(data.items[core[0]]?.stats?.PercentAttackSpeedMod>0)){
  sequence=[shoe,...sequence.filter(id=>id!==shoe)];
  adjustments.push({title:'攻速鞋提前参考',text:'当前首件核心没有攻速，先把狂战士胫甲放在目标前列。核心组合和鞋子分别统计，这个安排是机制参考，并非来源记录的完整购买顺序；可自行调整购买目标。'});
 }
 const unique=[];for(const id of sequence)if(!itemConflicts(id,unique))unique.push(id);
 // Keep boots and condition items before optional late damage; support reserves one slot for its quest item.
 const limit=support?5:bottomQuestPlan&&map==='11'&&shoe?7:6;
 if(unique.length>limit){const removed=unique.splice(limit);for(const id of required.filter(id=>removed.includes(id)))adjustments.push({title:'装备位有限',text:`当前路线未放入${name(id)}，请在另外两种局势需求中取舍，或后期手动替换。`});}
 return {sequence:unique,boots:shoe,adjustments,early,routeProfile,adapted:activeConditions.some(c=>['ad','control','ap','heal','burst'].includes(c))};
}
