import bundled from './catalog-data.json' with {type:'json'};
import {configureRuleCatalog} from './rules.mjs';
import {configureLoadoutCatalog} from './loadouts.mjs';
import {validateRunePage} from './builds.mjs';
import {loadoutMechanicIssues} from './mechanics.mjs';
import {createCatalogReviewIndex,dependencyChanges} from './catalog-review.mjs';
import {validMechanicSourceAnchor} from './mechanic-source.mjs';
import {legalSkillOrder} from './skill-advice.mjs';
import {comboMembers,comboKey} from './combo-members.mjs';

export const BUNDLED_CATALOG=bundled;
export const CATALOG_LIMIT=8_000_000;
const roles=['top','jungle','mid','bottom','support'],styles=['balanced','fun','wild'];
const bases=['crit','jhin','onhit','meleeCrit','ezreal','mage','burn','apAssassin','adAssassin','fighter','tank','supportTank','enchanter','senna','pokeSupport'];
const ROLE_SET=new Set(roles),STYLE_SET=new Set(styles),BASE_SET=new Set(bases),TEMPO_SET=new Set(['early','teamfight','protect','poke','growth']);
const ID_RE=/^[a-z0-9][a-z0-9-]{0,99}$/;
const HERO_RE=/^[A-Za-z][A-Za-z0-9]{0,39}$/;
const DATE_RE=/^\d{4}-\d{2}-\d{2}$/;
const PATCH_RE=/^\d{2}\.\d{1,2}$/;
const VERSION_RE=/^[A-Za-z0-9][A-Za-z0-9._-]{0,49}$/;
const BASELINE_KEY_RE=/^(champion:[A-Za-z][A-Za-z0-9]{0,39}|(?:item|rune):\d{1,8})$/;
const HEX16_RE=/^[a-f0-9]{16}$/;
const PRIORITY_RE=/^(?!.*(.).*\1)[QWE]{3}$/;
const FIRST3_RE=/^[QWE]{3}$/;
const SUMMONER_RE=/^Summoner[A-Za-z]+$/;
const JSON_ESCAPES_RE=/[\u0000-\u001f"\\\ud800-\udfff]/;
const lookupGetter=Object.prototype.__lookupGetter__;
const cloneBail=Symbol();

const dateCache=new Map();
const safeUrlCache=new Map();

const id=v=>typeof v==='string'&&ID_RE.test(v);
const hero=v=>typeof v==='string'&&HERO_RE.test(v);
const str=(v,max=1500)=>typeof v==='string'&&v.length>0&&v.length<=max&&v.trim().length>0&&!v.includes('\0');
function date(v){
 if(typeof v!=='string'||v.length!==10)return false;
 const cached=dateCache.get(v);
 if(cached!==undefined)return cached;
 const ok=DATE_RE.test(v)&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
 if(dateCache.size<512)dateCache.set(v,ok);
 return ok;
}
const assert=(ok,msg)=>{if(!ok)throw Error('组合库检查失败：'+msg);};

let measuredJsonLen=0;
function clonePlainNode(node,depth){
 if(node===null){measuredJsonLen+=4;return null;}
 const t=typeof node;
 if(t==='string'){
  measuredJsonLen+=JSON_ESCAPES_RE.test(node)?JSON.stringify(node).length:node.length+2;
  if(measuredJsonLen>CATALOG_LIMIT)throw cloneBail;
  return node;
 }
 if(t==='boolean'){measuredJsonLen+=node?4:5;return node;}
 if(t==='number'){
  if(!Number.isFinite(node))throw cloneBail;
  if((node|0)===node&&node>=0){
   measuredJsonLen+=node<10?1:node<100?2:node<1000?3:node<10000?4:node<100000?5:node<1000000?6:String(node).length;
  }else{
   measuredJsonLen+=String(node).length;
  }
  return node;
 }
 if(t!=='object'||depth>64)throw cloneBail;
 if(Array.isArray(node)){
  const len=node.length;
  if(Object.getPrototypeOf(node)!==Array.prototype||Reflect.ownKeys(node).length!==len+1)throw cloneBail;
  measuredJsonLen+=2+(len>1?len-1:0);
  if(measuredJsonLen>CATALOG_LIMIT)throw cloneBail;
  const out=new Array(len);
  for(let i=0;i<len;i++){
   if(!Object.hasOwn(node,i)||lookupGetter.call(node,i))throw cloneBail;
   const item=node[i];
   if(item===undefined)throw cloneBail;
   out[i]=clonePlainNode(item,depth+1);
  }
  return out;
 }
 if(Object.getPrototypeOf(node)!==Object.prototype||Object.hasOwn(node,'toJSON'))throw cloneBail;
 const keys=Object.keys(node),len=keys.length;
 measuredJsonLen+=2+(len>1?len-1:0);
 if(measuredJsonLen>CATALOG_LIMIT)throw cloneBail;
 const out={};
 for(let i=0;i<len;i++){
  const k=keys[i];
  if(lookupGetter.call(node,k))throw cloneBail;
  const child=node[k];
  if(child===undefined)throw cloneBail;
  measuredJsonLen+=(JSON_ESCAPES_RE.test(k)?JSON.stringify(k).length:k.length+2)+1;
  const clonedChild=clonePlainNode(child,depth+1);
  if(k==='__proto__')Object.defineProperty(out,k,{value:clonedChild,configurable:true,enumerable:true,writable:true});
  else out[k]=clonedChild;
 }
 return out;
}

function cloneAndCheckCatalogLimit(value){
 if(value&&typeof value==='object'&&!('toJSON' in Array.prototype)&&!('toJSON' in Object.prototype)&&!lookupGetter.call(value,'schema')&&value.schema===1){
  const prevLen=measuredJsonLen;
  measuredJsonLen=0;
  try{
   const cloned=clonePlainNode(value,0);
   if(measuredJsonLen<=CATALOG_LIMIT)return cloned;
  }catch(err){
   if(err!==cloneBail)throw err;
  }finally{
   measuredJsonLen=prevLen;
  }
 }
 assert(value&&value.schema===1&&JSON.stringify(value).length<=CATALOG_LIMIT,'文件格式或大小');
 return structuredClone(value);
}

function baseline(value){
 if(value===undefined)return;
 if(!value||typeof value!=='object'||Array.isArray(value))assert(false,'资料依赖基线');
 const keys=Object.keys(value);
 assert(keys.length<=300,'资料依赖基线');
 for(let i=0;i<keys.length;i++){
  const k=keys[i];
  if(!BASELINE_KEY_RE.test(k)||!HEX16_RE.test(value[k]))assert(false,'资料依赖基线');
 }
}
function sourceAnchors(entry){
 const anchors=entry.reviewSourceAnchors;if(anchors===undefined)return;
 if(!anchors||typeof anchors!=='object'||Array.isArray(anchors))assert(false,'角色源检测锚点');
 const keys=Object.keys(anchors);
 assert(keys.length<=180,'角色源检测锚点');
 const rb=entry.reviewBaseline;
 for(let i=0;i<keys.length;i++){
  const k=keys[i],anchor=anchors[k];
  if(!hero(k)||!validMechanicSourceAnchor(anchor)||anchor.input.champion!==k||anchor.legacyFingerprint!==rb?.['champion:'+k]){
   assert(false,'角色源检测锚点');
  }
 }
}
export function safeSourceURL(value){
 if(typeof value!=='string'||value.length===0||value.length>1000)return false;
 const cached=safeUrlCache.get(value);
 if(cached!==undefined)return cached;
 let ok=false;
 try{
  const u=new URL(value);
  ok=u.protocol==='https:'&&!u.username&&!u.password&&!u.port;
 }catch{
  ok=false;
 }
 if(safeUrlCache.size<4096)safeUrlCache.set(value,ok);
 return ok;
}
const list=(v,max,check,label)=>{assert(Array.isArray(v)&&v.length<=max&&v.every(check),label);};
function unique(v,key,label){
 const seen=new Set();
 for(let i=0;i<v.length;i++){
  const k=key(v[i]);
  if(seen.has(k))assert(false,label+'重复');
  seen.add(k);
 }
}
function sources(v){list(v,12,s=>s&&str(s.name,100)&&safeSourceURL(s.url)&&(s.checkedAt===undefined||date(s.checkedAt))&&(s.kind===undefined||str(s.kind,100)),'来源格式');}
function metadata(c){assert(c&&id(c.id)&&str(c.name,120)&&STYLE_SET.has(c.style)&&str(c.why)&&str(c.plan)&&str(c.risk)&&str(c.difficulty,20),'组合内容');list(c.tags,15,v=>str(v,40),'标签');assert(PATCH_RE.test(c.patch)&&date(c.reviewedAt),'复核版本与日期');sources(c.sources||[]);assert(c.tempo===undefined||TEMPO_SET.has(c.tempo),'玩法类型');}
export function validateCatalog(value,data){
 const c=cloneAndCheckCatalogLimit(value);
 assert(id(c.id)&&typeof c.version==='string'&&VERSION_RE.test(c.version)&&str(c.name,120)&&str(c.notes,4000)&&PATCH_RE.test(c.patch)&&date(c.reviewedAt),'库信息');
 assert(c.source&&str(c.source.description,1200)&&safeSourceURL(c.source.url),'库来源');
 list(c.duos,1000,v=>!!v,'双人组合');list(c.trios,500,v=>!!v,'三人组合');list(c.links,3000,v=>Array.isArray(v)&&v.length===3&&hero(v[0])&&hero(v[1])&&v[0]!==v[1]&&str(v[2]),'跨位置联动');
 unique([...c.duos,...c.trios],v=>v.id,'组合 ID');unique(c.duos,comboKey,'双人英雄位置');unique(c.links,v=>v[0]<v[1]?v[0]+':'+v[1]:v[1]+':'+v[0],'联动');
 if(c.linkReviews!==undefined){
  list(c.linkReviews,256,r=>r&&r.schema===1&&Array.isArray(r.heroes)&&r.heroes.length===2&&r.heroes.every(hero)&&r.heroes[0]!==r.heroes[1]&&id(r.comboId)&&PATCH_RE.test(r.patch)&&date(r.reviewedAt)&&r.basis==='champion-mechanics'&&r.verification==='inferred-not-match-tested'&&HEX16_RE.test(r.linkFingerprint||'')&&r.baseline&&r.anchors&&Object.keys(r.baseline).length===2&&Object.keys(r.anchors).length===2&&r.heroes.every(h=>HEX16_RE.test(r.baseline[h]||'')&&validMechanicSourceAnchor(r.anchors[h])&&r.anchors[h].kind==='explicit-review'&&r.anchors[h].legacyFingerprint===r.baseline[h]&&r.anchors[h].input.champion===h&&r.anchors[h].input.patch===r.patch),'逐条联动复核');
  unique(c.linkReviews,r=>r.heroes[0]<r.heroes[1]?r.heroes[0]+':'+r.heroes[1]:r.heroes[1]+':'+r.heroes[0],'逐条联动复核');
 }
 unique(c.trios,v=>Array.isArray(v.members)?v.members.map(m=>m.role+':'+m.champion).sort().join('|'):String(v.id),'三人英雄位置');
 list(c.loadouts,500,v=>!!v,'出装');unique(c.loadouts,v=>v.id,'出装 ID');
 assert(c.runes&&typeof c.runes==='object'&&!Array.isArray(c.runes)&&Object.keys(c.runes).length<=100,'符文');
 for(const [key,r] of Object.entries(c.runes)){assert(id(key)&&str(r?.name,120)&&str(r.when)&&r.page&&Number.isInteger(r.page.primaryStyleId)&&Number.isInteger(r.page.subStyleId),'符文说明');list(r.page.selectedPerkIds,9,Number.isInteger,'符文页');assert(r.page.selectedPerkIds.length===9,'完整符文页');}
 const configs=new Map(c.loadouts.map(l=>[l.id,l]));
 if(c.skillPlans!==undefined){
  list(c.skillPlans,500,p=>p&&typeof p==='object'&&!Array.isArray(p),'独立加点方案');unique(c.skillPlans,p=>p.id,'加点方案 ID');unique(c.skillPlans,p=>`${p.champion}:${p.role}:${p.loadoutId}`,'加点适用范围');
  for(const p of c.skillPlans){
   baseline(p.reviewBaseline);sourceAnchors(p);
   assert(id(p.id)&&str(p.name,120)&&hero(p.champion)&&ROLE_SET.has(p.role)&&id(p.loadoutId)&&legalSkillOrder(p.order,p.champion)&&str(p.reason,450),'独立加点内容');
   assert(p.continuationPriority===undefined||p.order.length===3&&PRIORITY_RE.test(p.continuationPriority),'加点后续优先');
   assert(PATCH_RE.test(p.patch)&&date(p.reviewedAt),'加点独立复核版本');
   const l=configs.get(p.loadoutId);assert(p.loadoutId==='default'||l&&l.champions.includes(p.champion)&&l.roles.includes(p.role),'加点与玩法英雄位置不对应');
   sources(p.sources||[]);
   if(p.reference!==undefined){const r=p.reference;assert(r&&legalSkillOrder(r.order,p.champion)&&p.order.startsWith(r.order)&&PATCH_RE.test(r.patch)&&safeSourceURL(r.url)&&r.url.length<=300&&typeof r.fetchedAt==='string'&&r.fetchedAt.length<=40&&Number.isFinite(Date.parse(r.fetchedAt)),'加点来源覆盖');}
  }
 }
 for(const entry of c.loadouts){baseline(entry.reviewBaseline);sourceAnchors(entry);}
 for(const entry of c.duos){baseline(entry.reviewBaseline);sourceAnchors(entry);}
 for(const entry of c.trios){baseline(entry.reviewBaseline);sourceAnchors(entry);}
 for(const l of c.loadouts){assert(id(l.id)&&str(l.name,120)&&BASE_SET.has(l.base)&&str(l.why),'出装内容');list(l.champions,180,hero,'出装英雄');list(l.roles,5,v=>ROLE_SET.has(v),'出装位置');assert(l.champions.length&&l.roles.length,'出装适用范围');
  sources(l.sources||[]);
  list(l.items,6,v=>Number.isInteger(v)&&v>0,'装备列表');list(l.late,6,v=>Number.isInteger(v)&&v>0,'装备列表');assert(l.items.length===3&&Number.isInteger(l.boots)&&l.boots>0,'核心装与鞋子');
  list(l.runes,8,v=>Object.hasOwn(c.runes,v),'出装符文');assert(l.runes.length,'出装需要符文');if(l.early)list(l.early,5,v=>Number.isInteger(v)&&v>0,'过渡装备');assert(l.damage===undefined||l.damage==='ad'||l.damage==='ap'||l.damage==='mixed','伤害类型');assert(l.priority===undefined||PRIORITY_RE.test(l.priority),'加点顺序');
  assert(l.patch===undefined||PATCH_RE.test(l.patch),'配置复核版本');assert(l.reviewedAt===undefined||date(l.reviewedAt),'配置复核日期');
  assert(l.first===undefined||FIRST3_RE.test(l.first),'前三级技能');
  assert(l.skillOrder===undefined||l.champions.every(champion=>legalSkillOrder(l.skillOrder,champion)),'技能加点序列');assert(l.skillReason===undefined||str(l.skillReason),'技能加点用途');
  assert(l.summoners===undefined||Array.isArray(l.summoners)&&l.summoners.length===2&&typeof l.summoners[0]==='string'&&typeof l.summoners[1]==='string'&&SUMMONER_RE.test(l.summoners[0])&&SUMMONER_RE.test(l.summoners[1])&&l.summoners[0]!==l.summoners[1],'召唤师技能');
  if(data&&l.summoners)assert(l.summoners.every(v=>data.spells[v]),'召唤师技能与资料不符');
  const mechIssues=loadoutMechanicIssues(l,c.runes);
  if(mechIssues.length)assert(false,l.name+'：'+mechIssues.join('；'));
 }
 const configRef=(key,champion,role)=>{const l=configs.get(key);assert(key==='default'||l&&l.champions.includes(champion)&&l.roles.includes(role),'玩法配置与英雄位置不对应');};
 for(const d of c.duos){metadata(d);list(d.partners||[],30,hero,'第三人参考');
  if(d.members){list(d.members,2,m=>m&&hero(m.champion)&&ROLE_SET.has(m.role)&&str(m.job,500)&&id(m.loadoutId),'双人分工');assert(d.members.length===2,'双人需要两个成员');unique(d.members,m=>m.role,'双人位置');unique(d.members,m=>m.champion,'双人英雄');for(const m of d.members)configRef(m.loadoutId,m.champion,m.role);list(d.steps,6,s=>str(s,600),'配合步骤');assert(d.steps.length>=1&&str(d.early)&&str(d.window,500)&&str(d.economy,500),'双人执行卡');assert(d.carry===undefined&&d.support===undefined&&d.loadouts===undefined,'双人位置请使用 members，不能混用下路字段');}
  else{assert(hero(d.carry)&&hero(d.support)&&d.carry!==d.support,'下路英雄');assert(d.loadouts&&typeof d.loadouts==='object','下路玩法配置');configRef(d.loadouts.bottom,d.carry,'bottom');configRef(d.loadouts.support,d.support,'support');}
 }
 for(const t of c.trios){metadata(t);list(t.members,3,m=>m&&hero(m.champion)&&ROLE_SET.has(m.role)&&str(m.job,500)&&id(m.loadoutId),'三人分工');assert(t.members.length===3,'三人需要三个成员');unique(t.members,m=>m.role,'三人位置');unique(t.members,m=>m.champion,'三人英雄');for(const m of t.members)configRef(m.loadoutId,m.champion,m.role);list(t.steps,6,s=>str(s,600),'配合步骤');assert(t.steps.length>=2&&str(t.early)&&str(t.window,500)&&str(t.economy,500),'三人执行卡');}
 if(data){const issues=catalogIssues(c,data);assert(!issues.errors.length,issues.errors.slice(0,3).join('；'));}
 return c;
}
export function catalogIssues(c,data,sharedReviewIndex=null){
 const errors=[],status={},loadoutStatus={},skillPlanStatus={},skillReviewTasks=[];
 const heroes=new Set(data.champions.map(hero=>hero.id));
 const hasReviews=c.skillPlans?.length||c.loadouts?.length||c.duos?.length||c.trios?.length;
 const reviewIndex=hasReviews?(sharedReviewIndex||createCatalogReviewIndex(c,data)):null;
 for(const p of c.skillPlans||[])if(!heroes.has(p.champion))errors.push(`加点 ${p.name}：英雄 ${p.champion} 不存在`);
 for(const p of c.skillPlans||[]){
  const changedDependencies=dependencyChanges(p,c,data,reviewIndex),invalid=!heroes.has(p.champion),reasons=[];
  if(invalid)reasons.push('含当前资料不存在的英雄');
  if(p.patch!==data.patch)reasons.push(`加点整理版本 ${p.patch}，当前资料 ${data.patch}，待复核`);
  if(changedDependencies.length)reasons.push('技能资料变化：'+changedDependencies.map(x=>x.name).join('、'));
  const stale=p.patch!==data.patch||changedDependencies.length>0;
  skillPlanStatus[p.id]={invalid,stale,patch:p.patch,reviewedAt:p.reviewedAt,reasons,changedDependencies};
  if(stale||invalid)skillReviewTasks.push({id:p.id,name:p.name,champion:p.champion,role:p.role,loadoutId:p.loadoutId,reasons,changedDependencies});
 }
 const itemValid=id=>{const i=data.items[id];return i?.maps?.['11']&&(i.inStore&&i.gold?.purchasable!==false||data.items[i.specialRecipe]?.maps?.['11']&&data.items[i.specialRecipe]?.inStore&&data.items[i.specialRecipe]?.gold?.purchasable!==false);};
 const runeValidity=new Map();
 const runeValid=(key,page)=>{
  if(!runeValidity.has(key))runeValidity.set(key,validateRunePage(page,data.runes));
  return runeValidity.get(key);
 };
 const badConfigs=new Set();
 for(const l of c.loadouts){const missing=[...l.items,l.boots,...l.late,...(l.early||[])].filter(id=>!itemValid(id));const badRunes=l.runes.filter(k=>!runeValid(typeof k==='symbol'?k:String(k),c.runes[k]?.page));const mechanics=loadoutMechanicIssues(l,c.runes);if(missing.length||badRunes.length||mechanics.length){badConfigs.add(l.id);errors.push(`${l.name}：装备、符文或触发条件失效（${[...missing,...badRunes,...mechanics].join('、')}）`);}for(const h of l.champions)if(!heroes.has(h))errors.push(`${l.name}：英雄 ${h} 不存在`);loadoutStatus[l.id]={invalid:badConfigs.has(l.id),stale:(l.patch||c.patch)!==data.patch,patch:l.patch||c.patch,reviewedAt:l.reviewedAt||c.reviewedAt};}
 for(const [k,r] of Object.entries(c.runes))if(!runeValid(k,r.page))errors.push(`符文 ${k} 与当前资料不符`);
 for(const [a,b] of c.links)if(!heroes.has(a)||!heroes.has(b))errors.push(`联动英雄不存在：${a} / ${b}`);
 for(const x of [...c.duos,...c.trios]){const members=comboMembers(x);const reasons=[];
  if(members.some(m=>!heroes.has(m.champion))||(x.partners||[]).some(h=>!heroes.has(h))){reasons.push('含当前资料不存在的英雄');errors.push(x.name+'：英雄不存在');}
  if(members.some(m=>badConfigs.has(m.loadoutId)))reasons.push('专用出装或符文失效');
  const invalid=reasons.length>0,staleConfig=members.some(m=>loadoutStatus[m.loadoutId]?.stale);if(x.patch!==data.patch)reasons.push(`整理版本 ${x.patch}，当前资料 ${data.patch}，待复核`);if(staleConfig)reasons.push('关联配置版本待复核');
  status[x.id]={invalid,stale:x.patch!==data.patch||staleConfig,reasons,reviewedAt:x.reviewedAt,patch:x.patch};
 }
 for(const l of c.loadouts){const changed=dependencyChanges(l,c,data,reviewIndex);Object.assign(loadoutStatus[l.id],{changedDependencies:changed,stale:loadoutStatus[l.id].stale||changed.length>0});}
 const reviewTasks=[];
 for(const entry of [...c.duos,...c.trios]){const changed=dependencyChanges(entry,c,data,reviewIndex),s=status[entry.id];s.changedDependencies=changed;if(changed.length){s.stale=true;s.reasons.push('关联资料变化：'+changed.map(x=>x.name).join('、'));}const members=entry.members||[{loadoutId:entry.loadouts.bottom},{loadoutId:entry.loadouts.support}];if(members.some(m=>loadoutStatus[m.loadoutId]?.stale)){s.stale=true;if(!s.reasons.includes('关联配置版本待复核'))s.reasons.push('关联配置资料待复核');}if(s.stale||s.invalid)reviewTasks.push({id:entry.id,name:entry.name,reasons:s.reasons,changedDependencies:changed});}
 let staleSkillPlans=0,staleLoadouts=0,stale=0,invalid=0;
 for(const k of Object.keys(skillPlanStatus))if(skillPlanStatus[k].stale)staleSkillPlans++;
 for(const k of Object.keys(loadoutStatus))if(loadoutStatus[k].stale)staleLoadouts++;
 for(const k of Object.keys(status)){if(status[k].stale)stale++;if(status[k].invalid)invalid++;}
 return {errors:[...new Set(errors)],status,loadoutStatus,reviewTasks,skillPlanStatus,skillReviewTasks,staleSkillPlans,staleLoadouts,stale,invalid};
}
// Installation follows validation, so renderer data transitions can prepare
// all dependent views before replacing the active rule and loadout catalogs.
export function installValidatedCatalog(catalog){configureRuleCatalog(catalog);configureLoadoutCatalog(catalog);return catalog;}
export function configureCatalog(c){return installValidatedCatalog(validateCatalog(c));}
export function mergePersonal(base,personal={duos:[],trios:[],loadouts:[],runes:{}}){
 // validateCatalog deep-clones every node via cloneAndCheckCatalogLimit, so we
 // never need an upfront 5.3 MB structuredClone(base) before validation.
 if(!base||typeof base!=='object'||Array.isArray(base))return validateCatalog(base);
 const hasRunes=!!(personal.runes&&Object.keys(personal.runes).length);
 const hasArrays=!!(personal.duos?.length||personal.trios?.length||personal.loadouts?.length||personal.skillPlans?.length);
 if(!hasRunes&&!hasArrays){
  const hasAll=Array.isArray(base.duos)&&Array.isArray(base.trios)&&Array.isArray(base.loadouts)&&Array.isArray(base.skillPlans)&&base.runes&&typeof base.runes==='object'&&!Array.isArray(base.runes);
  return validateCatalog(hasAll?base:{...base,duos:base.duos||[],trios:base.trios||[],loadouts:base.loadouts||[],skillPlans:base.skillPlans||[],runes:base.runes||{}});
 }
 const result={...base};
 for(const key of ['duos','trios','loadouts','skillPlans']){
  const additions=personal[key]||[];
  if(!additions.length){
   if(Object.hasOwn(result,key)||key!=='skillPlans')result[key]=result[key]||[];
   else result[key]=[];
   continue;
  }
  const ids=new Set(additions.map(x=>x.id));
  const comboKeys=(key==='duos'||key==='trios')?new Set(additions.map(comboKey)):null;
  const skillKeys=key==='skillPlans'?new Set(additions.map(a=>`${a.champion}\0${a.role}\0${a.loadoutId}`)):null;
  result[key]=(result[key]||[]).filter(x=>!ids.has(x.id)&&(!comboKeys||!comboKeys.has(comboKey(x)))&&(!skillKeys||!skillKeys.has(`${x.champion}\0${x.role}\0${x.loadoutId}`))).concat(additions);
 }
 if(hasRunes||result.runes)result.runes={...result.runes,...(personal.runes||{})};
 return validateCatalog(result);
}
export function catalogDiff(before,after){const changes=[];for(const [id,name] of Object.entries({name:"组合库名称",notes:"维护说明",source:"来源说明",version:"组合库版本",patch:"整理版本",reviewedAt:"复核日期",linkReviews:"逐条联动复核"}))if(JSON.stringify(before[id])!==JSON.stringify(after[id]))changes.push({kind:"metadata",type:"changed",id,name});for(const key of ['duos','trios','loadouts','runes','links','skillPlans']){const rows=c=>key==='runes'?Object.entries(c.runes).map(([id,v])=>({id,...v})):key==='links'?c.links.map(v=>({id:v.slice(0,2).sort().join(':'),name:v[2],value:v})):c[key]||[];const old=new Map(rows(before).map(v=>[v.id,v])),next=new Map(rows(after).map(v=>[v.id,v]));for(const [id,v] of next)if(!old.has(id)||JSON.stringify(old.get(id))!==JSON.stringify(v))changes.push({kind:key,type:old.has(id)?'changed':'added',id,name:v.name||id});for(const [id,v] of old)if(!next.has(id))changes.push({kind:key,type:'removed',id,name:v.name||id});}return changes;}
