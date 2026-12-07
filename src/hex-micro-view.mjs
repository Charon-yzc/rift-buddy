import {escape as e} from './ui.mjs';
import {hexRouteCardFooter} from './hex-route-card-view.mjs';

// Small per-group hints keep the original conditions beside their equipment.
function groupHints(route){
 const groups=(route.gearGroups||[]).slice(1).map((group,index)=>{
  const label=group.when+'：'+group.items.map(item=>item.name).join('、')+'。'+group.why;
  return '<span class="hex-micro-hint" data-micro-kind="group" data-micro-id="'+(index+1)+'" aria-label="'+e(label)+'">'+(index+2)+'</span>';
 });
 return groups.join('')+(route.pendingItems?'<span class="hex-micro-hint" data-micro-kind="pending" data-micro-id="pending" aria-label="部分装备组待核对">ⓘ</span>':'');
}

// The values are public inventory prices, never anyone's unspent gold.
export function hexEconomyCells(equipment,side){
 const players=equipment?.available?equipment[side]?.players||[]:[];
 const rows=players.filter(p=>p&&typeof p.id==='string').slice(0,5);
 return Array.from({length:5},(_,i)=>{
  const p=rows[i];
  return p?{id:p.id,name:p.name,self:p.self===true,value:p.known&&Number.isFinite(p.value)&&p.value>=0?Math.floor(p.value):null}:null;
 });
}

const goldNumber=new Intl.NumberFormat('zh-CN',{maximumFractionDigits:0});
const formatGold=value=>Number.isFinite(value)?goldNumber.format(value):'—';
const shortGold=value=>Number.isFinite(value)&&value>=10000?(value/1000).toFixed(1)+'k':formatGold(value);
function hexEconomySummary(equipment,{compact=false}={}){
 const known=equipment?.available===true;
 const ally=known?equipment.ally?.value:null,enemy=known?equipment.enemy?.value:null;
 const difference=equipment?.difference,hasDifference=Number.isFinite(difference)&&[ally,enemy].every(Number.isFinite);
 const status=hasDifference?(difference>0?'ahead':difference<0?'behind':'tied'):'pending';
 const diffText=hasDifference?(difference>0?'+':'')+formatGold(difference):'—';
 const diffLabel=hasDifference?(difference>0?'我方领先 '+diffText:difference<0?'我方落后 '+formatGold(Math.abs(difference)):'双方持平'):'差值待读取';
 const bothKnown=[ally,enemy].every(value=>Number.isFinite(value)&&value>=0);
 const balance=bothKnown&&ally+enemy>0
  ? '<meter class="hex-economy-meter" min="0" max="1" value="'+(ally/(ally+enemy))+'" aria-label="我方占双方公开装备总标价的比例"></meter>'
  : '<div class="hex-economy-meter is-pending" role="img" aria-label="'+(bothKnown?'双方装备总标价均为零':'双方总标价尚未读全')+'"></div>';
 return '<div class="hex-economy-summary">'+balance+
  '<div class="hex-economy-totals hud-numbers" role="group" aria-label="队伍装备总价值">'+
  '<span class="ally" aria-label="我方 '+formatGold(ally)+'" title="我方 '+formatGold(ally)+'">我 '+shortGold(ally)+'</span>'+
  '<b data-economy-diff="'+status+'" aria-label="'+diffLabel+'">'+diffText+'</b>'+
  '<span class="enemy" aria-label="敌方 '+formatGold(enemy)+'" title="敌方 '+formatGold(enemy)+'">敌 '+shortGold(enemy)+'</span></div>'+
  '<div class="hex-economy-scope">'+(compact?'公开装备标价 · ':'')+'不含未花金币</div></div>';
}

const playerHint=player=>player.name+' · '+(player.value===null?'装备尚未读全':player.value+' 金，按公开装备标价估算');
const emptyIcon='<span class="hex-micro-empty" aria-label="英雄尚未读取"></span>';
export function hexEconomyView(equipment,image){
 const rows=side=>{
  const cells=hexEconomyCells(equipment,side);
  const portraits=cells.map(p=>p?'<span'+(p.self?' class="is-self"':'')+' data-micro-hint="'+e(p.name+' · 公开装备价值')+'">'+image('champion',p.id,p.name)+'</span>':emptyIcon).join('');
  const prices=cells.map(p=>'<span data-micro-hint="'+e(p?playerHint(p):'尚未读取')+'">'+(p?.value??'—')+'</span>').join('');
  return '<div class="hex-economy-team"><div class="hex-economy-icons '+side+'" aria-label="'+(side==='ally'?'我方':'敌方')+'英雄">'+portraits+'</div>'+
   '<div class="hex-economy-values '+side+'" aria-label="公开装备标价估算">'+prices+'</div></div>';
 };
 return '<div class="hex-micro-economy hud-surface">'+rows('ally')+rows('enemy')+hexEconomySummary(equipment)+'</div>';
}

function hexEconomyLineView(equipment,image){
 const rows=['ally','enemy'].map(side=>{
  const cells=hexEconomyCells(equipment,side).map(p=>p
   ?'<span'+(p.self?' class="is-self"':'')+' data-micro-hint="'+e(playerHint(p))+'">'+image('champion',p.id,p.name)+'<small>'+(p.value??'—')+'</small></span>'
   :emptyIcon).join('');
  return '<div class="'+side+'">'+cells+'</div>';
 }).join('');
 return '<div class="hex-micro-line hex-economy-line hud-surface"><div class="hex-economy-line-teams">'+rows+'</div>'+hexEconomySummary(equipment,{compact:true})+'</div>';
}

const rarityClass=Object.freeze({kPrismatic:'is-prismatic',kGold:'is-gold',kSilver:'is-silver'});
const rarity=entry=>rarityClass[entry?.rarity]||'';
const routeRarity=route=>rarity(route.augments.find(augment=>augment.core)||route.augments[0]);
function routeContents(route,image){
 const conditional=route.kind==='item-synergy';
 const icons=(entries,kind)=>entries.map(entry=>{
  const label=(entry.required?'玩法必需 · ':conditional?'联动条件 · ':entry.core?'核心 · ':'备选 · ')+entry.name;
  const classes=['hex-micro-icon',entry.core?'is-core':'',kind==='augment'?rarity(entry):''].filter(Boolean).join(' ');
  return '<button type="button" class="'+classes+'" data-micro-kind="'+kind+'" data-micro-id="'+e(entry.id)+'" aria-label="'+e(label)+'">'+image(kind,entry.id,entry.name)+'</button>';
 }).join('');
 return '<div class="hex-micro-augments">'+icons(route.augments,'augment')+'</div>'+
  '<div class="hex-micro-items">'+icons(route.items,'item')+groupHints(route)+'</div>'+
  hexRouteCardFooter({title:route.title,source:'来源待核',...route.card},route.patch);
}

export function hexMicroLineView(value,image){
 if(value.kind==='economy')return hexEconomyLineView(value.equipment,image);
 const route=value.routes?.[0];
 if(!route)return '<div class="hex-micro-line hex-micro-pending hud-surface" data-micro-pending="true" aria-label="'+e(value.pending)+'">'+image('champion',value.hero?.id,value.hero?.name)+'<span aria-hidden="true">—</span></div>';
 return '<div class="hex-micro-line hex-micro-recipe hud-surface hud-scroll" data-rarity="'+routeRarity(route)+'" data-micro-route="'+e(route.id)+'">'+routeContents(route,image)+'</div>';
}

// Each route must be sourced and validated independently by the provider.
export function hexMicroRoutesView(routes,image,{expanded=false}={}){
 const cards=routes.slice(0,30).map((route,index)=>{
  const edge=routeRarity(route);
  const pin=expanded?'<button type="button" class="hex-micro-pin" data-action="pin" data-id="'+e(route.id)+'" aria-label="置顶 '+e(route.title)+'" title="置顶" '+(index===0?'disabled':'')+'>↑</button>':'';
  return '<section class="hex-micro-route" data-rarity="'+edge+'" data-micro-route="'+e(route.id)+'" aria-label="'+e(route.title)+'"'+(!expanded&&index>=3?' hidden':'')+'>'+pin+routeContents(route,image)+'</section>';
 }).join('');
 const label=expanded?'收起':'更多配置';
 const toggle=routes.length>3?'<button type="button" class="hex-micro-expand" data-action="expand" aria-expanded="'+expanded+'" aria-label="'+label+'" title="'+label+'">'+(expanded?'⌃':'⌄')+'</button>':'';
 return '<div class="hex-micro-routes hud-surface '+(expanded?'is-expanded':'')+'" aria-label="海克斯路线"><div class="hex-micro-route-list hud-scroll">'+cards+'</div>'+toggle+'</div>';
}
