import {sharedEquipmentBuild} from './shared-equipment.mjs';
import {requiredLoadoutItems} from './loadout-ingredients.mjs';
import {summonerPlan,validSourceSummonerOptions} from './summoner-selection.mjs';
import {validMatchups} from './matchups.mjs';
import {selectedOpponentBuild,validOpponentScope} from './opponent-build-source.mjs';
import {validBuildSource,buildSourceLabel,selectedBuildReference,collectBuildSources,sameBuildSource,normalizeBuildSource} from './build-source.mjs';
import {profile, RULES_PATCH, RULES_VERSION, DUOS, TRIOS} from './rules.mjs';
import {dependencyChanges} from './catalog-review.mjs';
import {LOADOUT_DATE,LOADOUT_PATCH,RUNE_PLANS,SKILL_PLANS,loadoutOptions,loadoutSkillPlans,comboLoadout,comboSources,mechanismRuneKeys} from './loadouts.mjs';
import {itemConflicts,itemPairConflicts,runeMechanicIssue} from './mechanics.mjs';
import {adaptEquipment} from './adaptive-build.mjs';
import {validRankedStatistics} from './ranked-statistics.mjs';
import {prepareGear} from './gear-choices.mjs';
import {legalSkillOrder,orderPriority,skillMechanismNote,attributePreparation,validateCustomSkillOrder} from './skill-advice.mjs';
import {attributeReference} from './skill-summary.mjs';
import {duoPlay,duoPlayText} from './duo-plays.mjs';
import {creativeMemberCombo,validateCreativePlan} from './creative-plan.mjs';
import {catalogEntryRevision,catalogPlanGroups,catalogPlanCurrent} from './catalog-choice.mjs';
import {fallbackMemberPlay} from './plan-stages.mjs';
import {validateRunePage,validateCustomRunePage} from './rune-page.mjs';
import {championById,championIdMap,runeIndex,runeNameMap} from './client-dictionary.mjs';
import {validHexPoolRecord,validHexAugmentStats} from './hex-pool-evidence.mjs';
import {isCurrentHexData,isReadableHexData,HEX_DATA_PENDING} from './hex-data-current.mjs';
export {validateRunePage} from './rune-page.mjs';

export const BUILD_PARSER_VERSION=10;
export function isFreshBuildReference(ref,patch,mode='rift',now=Date.now()){
 const age=now-Math.max(Date.parse(ref?.fetchedAt)||0,Date.parse(ref?.serverCheckedAt)||0);
 return !!ref&&ref.patch===patch&&['rift','hex'].includes(mode)&&(mode==='hex'||ref.parserVersion===BUILD_PARSER_VERSION)&&Number.isFinite(age)&&age>=0&&age<86400000;
}
const rune = (primary,secondary,ids,shards=[5008,5008,5001])=>({primaryStyleId:primary,subStyleId:secondary,selectedPerkIds:[...ids,...shards]});
const ENERGY_USERS=new Set('Akali Ambessa Kennen LeeSin Shen Zed'.split(' '));
const ALL_COMBOS=[...TRIOS,...DUOS];
const DEFAULT_RUNE_PLAN_LIST=Object.values(RUNE_PLANS);
const cloneRunePage=page=>({...page,selectedPerkIds:[...page.selectedPerkIds]});
const cloneTemplate=tmpl=>({...tmpl,items:[...tmpl.items],late:[...tmpl.late],start:[...tmpl.start],runes:cloneRunePage(tmpl.runes)});
export const SHARDS={5008:'适应之力',5005:'攻击速度',5007:'技能急速',5001:'成长生命值',5010:'移动速度',5011:'生命值',5013:'韧性与减速抗性'};
export function featuredRuneOptions(options,limit=3){
 const source=options.filter(o=>o.source==='OP.GG'),pool=source.length?source:options,selected=[],keystones=new Set(),families=new Set();
 for(const option of pool){const key=option.page.selectedPerkIds[0];if(!keystones.has(key)){selected.push(option);keystones.add(key);families.add(key+':'+option.page.subStyleId);}if(selected.length===limit)break;}
 for(const option of pool){if(selected.length===limit)break;const key=option.page.selectedPerkIds[0]+':'+option.page.subStyleId;if(!families.has(key)){selected.push(option);families.add(key);}}
 for(const option of pool){if(selected.length===limit)break;if(!selected.includes(option))selected.push(option);}
 return selected;
}
const templates={
 crit:{name:'普攻暴击',items:[6672,3031,3046],boots:3006,late:[3036,3072],start:[1055,2003],runes:rune(8000,8200,[8008,9101,9104,8014,8233,8236],[5005,5008,5001]),tips:'依靠普攻持续输出。先保持安全距离，核心装备成型后再主动接团。'},
 jhin:{name:'暴击与爆发',items:[6676,3031,3094],boots:3009,late:[3036,3072],start:[1055,2003],runes:rune(8000,8200,[8021,8009,9103,8014,8233,8236],[5008,5008,5001]),tips:'用第四发子弹换血，W 跟进队友控制；换弹时拉开距离。'},
 onhit:{name:'攻速特效',items:[3153,3124,3085],boots:3006,late:[3091,3026],start:[1055,2003],runes:rune(8000,8400,[8008,9111,9104,8017,8473,8451],[5005,5008,5001]),tips:'重点是连续攻击。对手突进很多时，先增加生存再追求输出。'},
 meleeCrit:{name:'近战持续输出',items:[3153,6673,3031],boots:3006,late:[6333,3026],start:[1055,2003],runes:rune(8000,8400,[8008,9111,9104,8299,8444,8451],[5005,5008,5001]),tips:'先保证能贴近并持续输出，跟队友的控制进场；不要在关键技能空档硬拼。'},
 ezreal:{name:'技能穿插普攻',items:[3078,3004,6694],boots:3158,late:[3072,3026],start:[1055,2003],runes:rune(8000,8300,[8005,8009,9105,8014,8304,8345],[5005,5008,5001]),tips:'尽早开始叠女神之泪。Q 之间穿插普攻，E 优先留给关键躲避。'},
 mage:{name:'法术消耗与爆发',items:[6655,4645,3089],boots:3020,late:[3135,3157],start:[1056,2003,2003],runes:rune(8200,8300,[8229,8226,8210,8237,8345,8347]),tips:'用清线和消耗建立空间。控制命中后再补输出；中娅用于应对关键突进。'},
 burn:{name:'持续法术伤害',items:[6653,3116,3157],boots:3020,late:[3135,3089],start:[1056,2003,2003],runes:rune(8200,8000,[8229,8226,8210,8237,8009,8017]),tips:'让伤害持续覆盖目标。先稳定命中与保持距离，再考虑追击。'},
 apAssassin:{name:'法术切入',items:[3152,4645,3157],boots:3020,late:[3089,3135],start:[1056,2003,2003],runes:rune(8100,8200,[8112,8143,8140,8106,8210,8237]),tips:'等队友先交控制或对手关键技能结束后再切入。保留退出战场的手段。'},
 adAssassin:{name:'物理爆发',items:[3142,6697,3814],boots:3158,late:[6694,3026],start:[1055,2003],runes:rune(8100,8300,[8112,8143,8140,8106,8304,8347],[5008,5008,5001]),tips:'从侧翼接近后排。对手抱团且保护齐全时，先寻找落单目标。'},
 fighter:{name:'战士持续作战',items:[3078,3053,6333],boots:3047,late:[3071,3026],start:[1055,2003],runes:rune(8000,8400,[8010,9111,9105,8299,8473,8451],[5005,5008,5001]),tips:'围绕技能和普攻穿插打持续战。状态不足时先撤，不要只靠冲进去换人。'},
 tank:{name:'前排承伤',items:[3068,2504,6665],boots:3047,late:[3075,3083],start:[1054,2003],runes:rune(8400,8300,[8437,8446,8444,8451,8304,8347],[5005,5008,5001]),tips:'装备抗性跟随对方主要伤害类型调整；先占位置，为队友留输出空间。'},
 supportTank:{name:'辅助开团与保护',items:[3190,3109,3050],boots:3158,late:[3075],start:[3865,2003,2003],runes:rune(8400,8300,[8439,8463,8473,8242,8306,8347],[5007,5008,5001]),tips:'保留辅助装升级位。控制命中后确认队友跟得上，必要时把控制留给保护后排。'},
 enchanter:{name:'增益与保护',items:[6620,6617,3107],boots:3158,late:[3504,3222],start:[3865,2003,2003],runes:rune(8200,8400,[8214,8226,8210,8237,8463,8453],[5007,5008,5001]),tips:'保留辅助装升级位。优先让核心队友活下来，增益要在输出窗口前给到。'},
 senna:{name:'射程与支援',items:[3071,3094,3031],boots:3009,late:[3026,3072],start:[3865,2003,2003],runes:rune(8000,8400,[8021,8009,9104,8014,8473,8453],[5005,5008,5001]),tips:'辅助位保留工资装升级位。利用射程换血，不为追击走进对方开团范围。'},
 pokeSupport:{name:'消耗型辅助',items:[4005,3004,6694],boots:3158,late:[3179],start:[3865,2003,2003],runes:rune(8200,8100,[8229,8226,8210,8237,8126,8106],[5007,5008,5001]),tips:'这是娱乐辅助思路，经济优先保证视野和功能。用远程技能消耗，控制留给关键机会。'},
};
const skillOrders={
 // Mechanism fallback priorities checked against the bundled 16.20 OP.GG pages;
 // source pages still take precedence, and this fallback has no statistical sample.
 Aatrox:'QEW',Akshan:'QEW',Ambessa:'QEW',Anivia:'EQW',AurelionSol:'QEW',Aurora:'QEW',Azir:'WQE',Belveth:'QEW',Briar:'WQE',Evelynn:'QEW',Gnar:'QWE',Illaoi:'EQW',Irelia:'QWE',Jayce:'QWE',Kayn:'QWE',Kled:'QWE',KSante:'QWE',Leblanc:'WQE',Locke:'QEW',Mel:'QEW',Naafiri:'QEW',Qiyana:'QWE',Quinn:'WQE',RekSai:'QEW',Skarner:'QWE',Yunara:'QWE',Zaahen:'QEW',
 Ahri:'QWE',Akali:'QEW',Alistar:'QWE',Amumu:'EQW',Annie:'QWE',Ashe:'WQE',Bard:'QWE',Blitzcrank:'QWE',Brand:'WEQ',Braum:'QEW',Caitlyn:'QWE',Camille:'QEW',Cassiopeia:'EQW',Chogath:'EWQ',Corki:'QEW',Darius:'QEW',Diana:'QWE',Draven:'QWE',DrMundo:'QEW',Ekko:'QEW',Elise:'QWE',Ezreal:'QEW',Fiddlesticks:'WQE',Fiora:'QEW',Fizz:'EWQ',Galio:'QWE',Gangplank:'QEW',Garen:'EQW',Gragas:'QEW',Graves:'QEW',Gwen:'QEW',Hecarim:'QWE',Heimerdinger:'WQE',Hwei:'QEW',Ivern:'EQW',Janna:'EWQ',JarvanIV:'QEW',Jax:'WEQ',Jhin:'QWE',Jinx:'QWE',Kaisa:'QEW',Kalista:'EQW',Karma:'QEW',Karthus:'QEW',Kassadin:'EQW',Katarina:'QEW',Kayle:'QEW',Kennen:'QWE',Khazix:'QWE',Kindred:'QWE',KogMaw:'WQE',LeeSin:'QWE',Leona:'WEQ',Lillia:'QWE',Lissandra:'QWE',Lucian:'QEW',Lulu:'EWQ',Lux:'EQW',Malphite:'QEW',Malzahar:'EQW',Maokai:'QWE',MasterYi:'QEW',Milio:'EWQ',MissFortune:'QWE',Mordekaiser:'QEW',Morgana:'QWE',Nami:'WEQ',Nasus:'QEW',Nautilus:'QWE',Neeko:'QEW',Nidalee:'QEW',Nilah:'QEW',Nocturne:'QEW',Nunu:'QEW',Olaf:'QEW',Orianna:'QWE',Ornn:'WQE',Pantheon:'QEW',Poppy:'QEW',Pyke:'QEW',Rakan:'WQE',Rammus:'QEW',Rell:'WEQ',Renata:'EWQ',Renekton:'QEW',Rengar:'QEW',Riven:'QEW',Rumble:'QEW',Ryze:'QEW',Samira:'QEW',Sejuani:'WQE',Senna:'QWE',Seraphine:'QWE',Sett:'QWE',Shaco:'EWQ',Shen:'QEW',Shyvana:'EWQ',Singed:'QEW',Sion:'QWE',Sivir:'QWE',Smolder:'QWE',Sona:'QWE',Soraka:'WQE',Swain:'QWE',Sylas:'WEQ',Syndra:'QEW',TahmKench:'QWE',Taliyah:'QEW',Talon:'WQE',Taric:'EQW',Teemo:'EQW',Thresh:'QWE',Tristana:'EQW',Trundle:'QWE',Tryndamere:'QEW',TwistedFate:'QWE',Twitch:'EQW',Udyr:'RWEQ',Urgot:'WQE',Varus:'WQE',Vayne:'WQE',Veigar:'QWE',Velkoz:'QWE',Vex:'QWE',Vi:'QEW',Viego:'QEW',Viktor:'EQW',Vladimir:'QEW',Volibear:'WQE',Warwick:'WQE',MonkeyKing:'QEW',Xayah:'EWQ',Xerath:'QWE',XinZhao:'WEQ',Yasuo:'QEW',Yone:'QEW',Yorick:'QEW',Yuumi:'EQW',Zac:'EWQ',Zed:'QEW',Zeri:'QEW',Ziggs:'QEW',Zilean:'QWE',Zoe:'QEW',Zyra:'EQW',
};
const firstLevels={Aatrox:'QEW',Akshan:'EQQ',Ambessa:'QWE',Anivia:'QEE',AurelionSol:'EQW',Aurora:'QEW',Azir:'WQE',Belveth:'QEW',Briar:'WEQ',Evelynn:'QEW',Gnar:'QWE',Illaoi:'QWE',Irelia:'QEW',Jayce:'QWE',Kayn:'QEW',Kled:'QEW',KSante:'QEW',Leblanc:'WQE',Locke:'QEW',Mel:'QEW',Naafiri:'QEW',Qiyana:'WQE',Quinn:'EQW',RekSai:'QWE',Skarner:'QWE',Yunara:'QWE',Zaahen:'QEW',Yasuo:'QEW',Yone:'QWE',Jinx:'QWE',Jhin:'QWE',Ashe:'WQE',Caitlyn:'QWE',Corki:'EQW',Lux:'EQW',MissFortune:'QWE',Alistar:'QWE',Malphite:'QEW',Amumu:'QEW',Nautilus:'QWE',Leona:'EQW',Rell:'WQE',Ezreal:'QEW',Lucian:'QEW',Nami:'WEQ',Lulu:'EQW',KogMaw:'WQE',Twitch:'EQW',Samira:'QEW',Nilah:'QEW',Taric:'EQW',Seraphine:'QEW',Sona:'QWE',Zyra:'EQW',Veigar:'QEW',Chogath:'EQW',TahmKench:'QWE',Senna:'QWE',Heimerdinger:'QWE',Ziggs:'QEW',Swain:'EQW',Kalista:'EQW',Pyke:'QEW',Xayah:'WQE',Rakan:'WQE'};

const BUILD_OPTION_ID_RE=/^[a-z0-9-]{1,150}$/;
const BUILD_PATCH_RE=/^[1-9]\d*\.[1-9]\d*$/;
const RIFT_ROLE_SET=new Set(['top','jungle','mid','bottom','support']);

function isQwerCode(code){return code===81||code===87||code===69||code===82;}
function validPriorityString(p){
 if(p===null)return true;
 if(typeof p!=='string'||p.length!==3)return false;
 const c0=p.charCodeAt(0),c1=p.charCodeAt(1),c2=p.charCodeAt(2);
 return isQwerCode(c0)&&isQwerCode(c1)&&isQwerCode(c2)&&c0!==c1&&c0!==c2&&c1!==c2;
}
function validSourceRows(rows,data,map,skipMap=false){
 if(!Array.isArray(rows)||rows.length>30)return false;
 const itemsMap=data.items;
 for(let i=0;i<rows.length;i++){
  const row=rows[i];
  if(!row||!Array.isArray(row.items)||row.items.length>12||!Number.isFinite(row.samples)||row.samples<0)return false;
  const rItems=row.items;
  for(let j=0;j<rItems.length;j++){
   const id=rItems[j];
   if(!Number.isSafeInteger(id)||id<=0||(!skipMap&&!itemsMap[id]?.maps?.[map]))return false;
  }
 }
 return true;
}
function validCoreRows(rows,data,map,skipMap,checkConflicts){
 if(!Array.isArray(rows)||rows.length===0||rows.length>30)return false;
 const itemsMap=data.items;
 for(let i=0;i<rows.length;i++){
  const row=rows[i];
  if(!row||!Array.isArray(row.items)||row.items.length!==3||!Number.isFinite(row.samples)||row.samples<0)return false;
  const id0=row.items[0],id1=row.items[1],id2=row.items[2];
  if(!Number.isSafeInteger(id0)||id0<=0||!Number.isSafeInteger(id1)||id1<=0||!Number.isSafeInteger(id2)||id2<=0)return false;
  if(!skipMap){
   if(!itemsMap[id0]?.maps?.[map]||!itemsMap[id1]?.maps?.[map]||!itemsMap[id2]?.maps?.[map])return false;
   if(checkConflicts&&(itemPairConflicts(id1,id0)||itemPairConflicts(id2,id0)||itemPairConflicts(id2,id1)))return false;
  }
 }
 return true;
}
function validLaterRows(later,data,map,skipMap){
 if(!Array.isArray(later))return false;
 for(let i=0;i<later.length;i++)if(!validSourceRows(later[i],data,map,skipMap))return false;
 return true;
}
function validSourceMetadata(ref,data,older=false){
 if(typeof ref.sourceUrl!=='string'||!ref.sourceUrl.startsWith('https://op.gg/')||!validPriorityString(ref.priority)||!Number.isFinite(Date.parse(ref.fetchedAt)))return false;
 const sum=ref.summoners;
 if(sum===null)return true;
 if(!Array.isArray(sum)||sum.length!==2)return false;
 const s0=sum[0],s1=sum[1];
 return typeof s0==='string'&&typeof s1==='string'&&(older||!!(data.spells[s0]&&data.spells[s1]));
}
function storedRunePage(page){
 if(!page||!Number.isSafeInteger(page.primaryStyleId)||page.primaryStyleId<=0||!Number.isSafeInteger(page.subStyleId)||page.subStyleId<=0||page.primaryStyleId===page.subStyleId)return false;
 const perks=page.selectedPerkIds;
 if(!Array.isArray(perks)||perks.length!==9)return false;
 for(let i=0;i<9;i++){
  const id=perks[i];
  if(!Number.isSafeInteger(id)||id<=0)return false;
 }
 return true;
}
export function compareBuildPatches(a,b){
 if(typeof a!=='string'||typeof b!=='string'||!BUILD_PATCH_RE.test(a)||!BUILD_PATCH_RE.test(b))return null;
 if(a===b)return 0;
 const dotA=a.indexOf('.'),dotB=b.indexOf('.');
 const majDiff=Number(a.slice(0,dotA))-Number(b.slice(0,dotB));
 if(majDiff!==0)return Math.sign(majDiff);
 return Math.sign(Number(a.slice(dotA+1))-Number(b.slice(dotB+1)));
}
export function usableBuildPatch(patch,current,allowOlder=false){const order=compareBuildPatches(patch,current);return order===0||allowOlder&&order===-1;}
export function previousPatch(patch){
 const match=/^(\d+)\.(\d+)$/.exec(patch||'');
 return match&&Number(match[2])>1?`${Number(match[1])}.${Number(match[2])-1}`:null;
}
function validRuneOptionsList(options,runes,older){
 if(options===undefined)return true;
 if(!Array.isArray(options)||options.length===0||options.length>18)return false;
 for(let i=0;i<options.length;i++){
  const o=options[i];
  if(!o||typeof o.id!=='string'||!BUILD_OPTION_ID_RE.test(o.id)||!Number.isFinite(o.samples)||o.samples<0||!(older?storedRunePage(o.page):validateRunePage(o.page,runes)))return false;
 }
 return true;
}
function validSkillOptionsList(options,heroId){
 if(options===undefined)return true;
 if(!Array.isArray(options)||options.length>5)return false;
 for(let i=0;i<options.length;i++){
  const o=options[i];
  if(!o||typeof o.id!=='string'||!BUILD_OPTION_ID_RE.test(o.id)||!Number.isSafeInteger(o.samples)||o.samples<=0||!legalSkillOrder(o.order,heroId))return false;
 }
 return true;
}
export function validReference(ref,champion,role,data,{allowOlder=false,opponent,allowInvalidEquipment=false}={}) {
 if(!ref||ref.schema!==1||ref.champion!==champion.id||ref.role!==role)return false;
 const patchOrder=compareBuildPatches(ref.patch,data.patch);
 if(patchOrder!==0&&!(allowOlder&&patchOrder===-1))return false;
 const older=allowOlder&&patchOrder===-1;
 const skipMap=older||(allowInvalidEquipment&&patchOrder===0);
 return !!((opponent?validOpponentScope(ref,champion,role,opponent,data):ref.scope===undefined&&ref.opponent===undefined)&&
  validBuildSource(ref)&&validCoreRows(ref.core,data,'11',skipMap,true)&&
  validSourceRows(ref.boots,data,'11',skipMap)&&validSourceRows(ref.start,data,'11',skipMap)&&validLaterRows(ref.later,data,'11',skipMap)&&
  validSourceMetadata(ref,data,older)&&(older?storedRunePage(ref.runePage):validateRunePage(ref.runePage,data.runes))&&
  validRuneOptionsList(ref.runeOptions,data.runes,older)&&
  validSourceSummonerOptions(ref.sourceSummonerOptions,data,{older})&&
  (ref.matchups===undefined||validMatchups(ref.matchups))&&(ref.rankedStatistics===undefined||validRankedStatistics(ref.rankedStatistics))&&
  validSkillOptionsList(ref.skillOptions,champion.id));
}
function validObsoleteRowStats(rows){
 for(let i=0;i<rows.length;i++){
  const row=rows[i];
  if(!row||!Number.isSafeInteger(row.samples)||row.samples<0)return false;
  if(row.wins!=null&&(!Number.isSafeInteger(row.wins)||row.wins<0||row.wins>row.samples))return false;
  if(row.wins!=null&&row.winRate!=null&&(row.samples===0||!Number.isFinite(row.winRate)||Math.abs(row.winRate-100*row.wins/row.samples)>0.005001))return false;
  if(row.winRate!=null&&(!Number.isFinite(row.winRate)||row.winRate<0||row.winRate>100))return false;
  if(row.pickRate!=null&&(!Number.isFinite(row.pickRate)||row.pickRate<0||row.pickRate>100))return false;
  if(row.early!==undefined){
   if(!Array.isArray(row.early)||row.early.length>12)return false;
   for(let j=0;j<row.early.length;j++)if(!Number.isSafeInteger(row.early[j])||row.early[j]<=0)return false;
  }
 }
 return true;
}
// Admit current source records with obsolete equipment only after validating their
// original identity. Each equipment row is still checked when it is displayed.
export function validReferenceForUse(ref,champion,role,data,{allowOlder=false,opponent}={}){
 if(!champion||!RIFT_ROLE_SET.has(role))return false;
 if(validReference(ref,champion,role,data,{allowOlder,opponent}))return true;
 if(ref?.patch!==data.patch||ref.source!=='OP.GG'||!Array.isArray(ref.core)||!Array.isArray(ref.boots)||!Array.isArray(ref.start)||!Array.isArray(ref.later))return false;
 if(!validObsoleteRowStats(ref.core)||!validObsoleteRowStats(ref.boots)||!validObsoleteRowStats(ref.start))return false;
 for(let i=0;i<ref.later.length;i++){
  const sub=ref.later[i];
  if(!Array.isArray(sub)||!validObsoleteRowStats(sub))return false;
 }
 const position=role==='bottom'?'adc':role;
 try{
  const url=new URL(ref.sourceUrl);
  if(url.origin!=='https://op.gg'||url.username||url.password||url.pathname!==`/lol/champions/${champion.id.toLowerCase()}/build/${position}`||['region','tier','patch'].some(k=>url.searchParams.getAll(k).length!==1||url.searchParams.get(k)!==ref[k])||url.searchParams.getAll('type').length!==1||url.searchParams.get('type')!=='ranked')return false;
  const targets=url.searchParams.getAll('target_champion');
  if(opponent?targets.length!==1||targets[0]!==opponent.toLowerCase():targets.length!==0)return false;
 }catch{return false;}
 return validReference(ref,champion,role,data,{allowOlder,opponent,allowInvalidEquipment:true});
}
// Mayhem's seasonal rules change the available augments and their builds.
// An older source must not become a current automatic reference, even if a
// caller still passes the former allowOlder option. Saved player plans remain
// independent of this source-validation boundary.
export function validHexReference(ref,champion,data){
 if(!ref||ref.schema!==1||ref.mode!=='hex'||ref.champion!==champion.id||ref.patch!==data.patch||ref.region!=='global'||ref.tier!=='all')return false;
 if(!validCoreRows(ref.core,data,'12',false,false)||!validSourceRows(ref.boots,data,'12',false)||!validSourceRows(ref.start,data,'12',false)||!validLaterRows(ref.later,data,'12',false)||!validSourceMetadata(ref,data,false))return false;
 const augIds=ref.augmentIds;
 if(!Array.isArray(augIds))return false;
 for(let i=0;i<augIds.length;i++)if(!Number.isInteger(augIds[i]))return false;
 return !!((ref.poolEvidence===undefined||validHexPoolRecord(ref.poolEvidence,champion.id,ref.patch))&&
  (ref.augmentStats===undefined||validHexAugmentStats(ref.augmentStats,champion.id,ref.patch)));
}
// A current statistical reference is distinct from the legacy global rule review.
export function validCurrentHexReference(ref,champion,data){
 if(!isReadableHexData(data)||!champion||!validHexReference(ref,champion,data)||ref.parserVersion!==3||ref.source!=='OP.GG')return false;
 try{
  const url=new URL(ref.sourceUrl),params=url.searchParams,keys=[...params.keys()];
  return url.origin==='https://op.gg'&&!url.username&&!url.password&&!url.hash&&url.pathname===`/lol/modes/aram-mayhem/${champion.id.toLowerCase()}/build`&&keys.length===3&&['region','tier','patch'].every(key=>params.getAll(key).length===1)&&params.get('region')==='global'&&params.get('tier')==='all'&&params.get('patch')===data.patch;
 }catch{return false;}
}
// Position eligibility may come from an existing validated source, even when
// the local mechanism profile has not yet declared that secondary position.
// Keep evidence from other saved regions for eligibility, not for strength.
const roleEvidenceCache=new WeakMap();
const rankedRolesCache=new WeakMap();
export function buildRoleEvidence(data){
 const buildsObj=data.builds||null,sourcesObj=data.buildSources||null;
 const buildsVals=buildsObj?Object.values(buildsObj):[],sourcesVals=sourcesObj?Object.values(sourcesObj):[];
 const cached=Array.isArray(data.champions)?roleEvidenceCache.get(data.champions):null;
 if(cached&&cached.patch===data.patch&&cached.items===data.items&&cached.runes===data.runes&&cached.spells===data.spells&&cached.buildsObj===buildsObj&&cached.sourcesObj===sourcesObj&&cached.buildsVals.length===buildsVals.length&&cached.sourcesVals.length===sourcesVals.length&&buildsVals.every((v,i)=>v===cached.buildsVals[i]&&v?.patch===cached.buildsPatches[i])&&sourcesVals.every((v,i)=>v===cached.sourcesVals[i]&&v?.patch===cached.sourcesPatches[i])){
  return cached.result.map(entry=>({...entry}));
 }
 const champions=championIdMap(data.champions),seen=new Set(),result=[];
 for(const ref of Object.values(collectBuildSources(data))){
  const champion=champions.get(ref.champion),key=ref.champion+':'+ref.role;
  if(!champion||seen.has(key)||!validReferenceForUse(ref,champion,ref.role,data,{allowOlder:true}))continue;
  seen.add(key);result.push({champion:ref.champion,role:ref.role,patch:ref.patch,region:ref.region,tier:ref.tier});
 }
 if(Array.isArray(data.champions)){
  roleEvidenceCache.set(data.champions,{
   patch:data.patch,items:data.items,runes:data.runes,spells:data.spells,buildsObj,sourcesObj,
   buildsVals,buildsPatches:buildsVals.map(v=>v?.patch),
   sourcesVals,sourcesPatches:sourcesVals.map(v=>v?.patch),
   result,
  });
 }
 return result.map(entry=>({...entry}));
}
// Compare only positions from the currently selected, validated source. A
// missing/old position is not a zero-sample position and remains a fallback.
export function rankedClientRoles(data){
 const selected=normalizeBuildSource(data.buildSource),buildsObj=data.builds||null,vals=buildsObj?Object.values(buildsObj):[];
 const cached=Array.isArray(data.champions)?rankedRolesCache.get(data.champions):null;
 if(cached&&cached.patch===data.patch&&cached.region===selected.region&&cached.tier===selected.tier&&cached.items===data.items&&cached.runes===data.runes&&cached.spells===data.spells&&cached.buildsObj===buildsObj&&cached.vals.length===vals.length&&vals.every((v,i)=>v===cached.vals[i]&&v?.roleSamples===cached.samples[i]&&v?.patch===cached.patches[i])){
  const clone={};
  for(let i=0;i<cached.entries.length;i++){const [id,roles]=cached.entries[i];clone[id]=[...roles];}
  return clone;
 }
 const champions=championIdMap(data.champions),byChampion=new Map();
 for(let i=0;i<vals.length;i++){
  const ref=vals[i];
  if(!ref||!Number.isSafeInteger(ref.roleSamples)||ref.roleSamples<=0||!sameBuildSource(ref,selected))continue;
  const champion=champions.get(ref.champion);
  if(!champion||!validReferenceForUse(ref,champion,ref.role,data))continue;
  let rows=byChampion.get(champion.id);
  if(!rows){rows=[];byChampion.set(champion.id,rows);}
  rows.push(ref);
 }
 const result={},entries=[];
 for(const champion of data.champions){
  const rows=byChampion.get(champion.id);
  if(rows?.length&&rows.every(ref=>ref.region===rows[0].region&&ref.tier===rows[0].tier)){
   const sorted=rows.sort((a,b)=>b.roleSamples-a.roleSamples||a.role.localeCompare(b.role)).map(ref=>ref.role);
   result[champion.id]=sorted;
   entries.push([champion.id,[...sorted]]);
  }
 }
 if(Array.isArray(data.champions)){
  rankedRolesCache.set(data.champions,{
   patch:data.patch,region:selected.region,tier:selected.tier,items:data.items,runes:data.runes,spells:data.spells,
   buildsObj,vals,samples:vals.map(v=>v?.roleSamples),patches:vals.map(v=>v?.patch),entries,
  });
 }
 return result;
}
const conflicts=itemConflicts;
export function getBuild(champion,role,data,{mode='rift',variant='default',conditions=[],coreIndex=0,coreId,coreAuto,loadoutId,comboId,creativePlan,runeId,customRunePage,skillId,customSkillOrder,summonerIds,startId,bootsId,laterIds=[],bottomQuestPlan=false,sourceOpponent,sharedEquipment,catalogOverride,sharedEquipmentBase=false}={}) {
 if(sharedEquipment){const base=getBuild(champion,role,data,{mode,variant,conditions,coreIndex,coreId,coreAuto,loadoutId,comboId,creativePlan,runeId,customRunePage,skillId,customSkillOrder,summonerIds,startId,bootsId,laterIds,bottomQuestPlan,sourceOpponent,catalogOverride,sharedEquipmentBase:true});return sharedEquipmentBuild(base,sharedEquipment,data);}
 const runePlans=catalogOverride?.runes||RUNE_PLANS,allSkillPlans=catalogOverride?.skillPlans||SKILL_PLANS;
 // These are authored explanations, not evidence that item or rune effects
 // still behave the same. Keep the provenance beside each copied/shared text.
 const recordText=record=>`${record.patch?'资料 '+record.patch:'来源版本未单独记录'}${record.reviewedAt?' · 复核 '+record.reviewedAt:''}`;
 const configurationText=(record,text)=>`〔${recordText(record)}；装备/符文当前效果未核〕${text}`;
 const runeText=text=>`〔原符文说明；来源版本未单独记录，当前效果未核〕${text}`;
 const skillText=(record,text)=>`〔${recordText(record)}〕${text}`;
 // Keep saved selections in storage, but never derive a fresh default from an
 // old catalogue. Explicitly adopted personal equipment is handled above.
 const hexSourceOnly=mode==='hex'&&!isCurrentHexData(data);
 if(mode==='hex'&&!(hexSourceOnly?validCurrentHexReference(data.hexBuilds?.[champion.id],champion,data):validHexReference(data.hexBuilds?.[champion.id],champion,data)))return {
  key:'unavailable',dataPatch:data.patch,champion:champion.id,role,mode,title:'海克斯4.0资料待更新',unavailable:true,
  items:[],start:[],early:[],granted:[],boots:null,laterOptions:[],selectedLaterIds:[],unavailableLaterOptions:[],selectedCoreIndex:0,selectedCoreId:null,adapted:false,
  loadoutId:'default',loadoutOptions:[],configurationNote:isCurrentHexData(data)?'当前版本的英雄配置尚未就绪，旧版默认配置已停用。':HEX_DATA_PENDING,configurationSources:[],combo:null,runeOptions:[],selectedRuneId:null,selectedRune:null,runePage:null,runeValid:false,selectionWarnings:[isCurrentHexData(data)?'当前版本的英雄配置尚未就绪，旧版默认配置已停用。':HEX_DATA_PENDING],support:false,
  summoners:[],summonerOptions:[],sourceSummonerOptions:[],selectedSummonerIds:null,summonerManual:false,hasManualSummoners:false,
  skillChoices:[],defaultSkillId:null,selectedSkillId:null,selectedSkill:null,skillOrder:null,skillMechanism:'',attributePlan:null,priority:null,first:null,tips:'',adjustments:[],
  rulesDate:'',rulesPatch:data.patch,stale:true,source:'资料待更新',reference:null,referenceStale:false,referenceExpired:true,sourceNote:HEX_DATA_PENDING,sourceOpponent:null,
  bottomQuestPlan:false,maxLaterItems:0,missing:[],routeProfile:null,startOptions:[],bootsOptions:[],selectedStartId:null,selectedBootsId:null,
 };
 coreIndex=Number.isInteger(coreIndex)&&coreIndex>=0?coreIndex:0;
 if(!Array.isArray(conditions))conditions=[];
 const p=profile(champion,mode==='hex'?undefined:role);let key=p.build;
 const mechanismRunePage=page=>{const adjusted=cloneRunePage(page);if(p.manaFree)adjusted.selectedPerkIds=adjusted.selectedPerkIds.map(id=>id===8226?8275:id===8009&&!ENERGY_USERS.has(champion.id)?9111:id);return adjusted;};
 if(champion.id==='Ashe'&&role==='support'&&mode==='rift')key='pokeSupport';
 // Solo-lane Karma/Zilean need an AP route; selected dedicated loadouts still override this base.
 if(['Karma','Zilean'].includes(champion.id)&&role==='mid')key='mage';
 if(variant==='ap'&&['Malphite','Gragas','Chogath','Amumu'].includes(champion.id))key='apAssassin';
 if(variant==='tank')key=role==='support'?'supportTank':'tank';
 const availableLoadoutItem=id=>{const i=data.items[id],base=data.items[i?.specialRecipe],purchase=i?.inStore&&i.gold?.purchasable!==false?i:base;return i?.maps?.['11']&&purchase?.maps?.['11']&&purchase.inStore&&purchase.gold?.purchasable!==false&&!i.requiredAlly&&!purchase.requiredAlly&&(!i.requiredChampion||i.requiredChampion===champion.id)&&(!purchase.requiredChampion||purchase.requiredChampion===champion.id);};
 const creative=mode==='rift'&&creativePlan?.id===comboId?creativeMemberCombo(creativePlan,champion.id,role):null;
 const duo=creative||(mode==='rift'&&comboId?ALL_COMBOS.find(d=>d.id===comboId&&comboLoadout(d,champion,role)!==null):null);
 const play=creative?(creative.play||fallbackMemberPlay(creative,data,champion.id,role)):duoPlay(duo,data,{champion:champion.id,role});
 if(play){play.currentPatch=data.patch;play.stale=Object.values(play.stages).some(stage=>(stage.patch||play.patch)!==data.patch);}
 const preferred=comboLoadout(duo,champion,role);
 const reviewedId=creative?.curated?.id||creative?.shared?.routes?.[0]?.loadoutGroup?.id||(!creative?duo?.id:null);
 const reviewedOptional=!!reviewedId&&data.catalogInfo?.status?.[reviewedId]?.optionalCompatible===true&&(!creative||catalogPlanCurrent(creativePlan,data.catalog,data.catalogInfo?.status,data.patch));
 const automaticOptional=reviewedOptional&&coreAuto===true&&!coreId&&!sourceOpponent&&(!loadoutId||loadoutId==='auto');
 // Never infer automatic selection for an old unknown or a manual core.
 const candidates=catalogOverride&&mode==='rift'?catalogOverride.loadouts.filter(l=>l.champions.includes(champion.id)&&l.roles.includes(role)):loadoutOptions(champion,role,mode);
 const availableLoadouts=candidates.filter(l=>{
  const optional=[...l.late,...(l.early||[])],missing=optional.filter(id=>!availableLoadoutItem(id)),required=missing.length?requiredLoadoutItems(l,data):null;
  return [...l.items,l.boots].every(availableLoadoutItem)&&l.runes.every(k=>validateRunePage(runePlans[k]?.page,data.runes))&&(!missing.length||reviewedOptional&&l.id===preferred&&(loadoutId===l.id||automaticOptional)&&missing.every(id=>!required.has(String(id))));
 });
 const generic=selectedBuildReference(data,champion.id,role),scoped=mode==='rift'&&sourceOpponent?selectedOpponentBuild(data,champion.id,role,sourceOpponent):null;
 // Current structurally sound sources may retain unavailable equipment rows;
 // preserve their original samples and validate each row at display time.
 const scopedRef=scoped&&validReferenceForUse(scoped,champion,role,data,{allowOlder:true,opponent:sourceOpponent})?scoped:null;
 const standardRef=scopedRef||((mode==='rift'?validReferenceForUse(generic,champion,role,data,{allowOlder:true}):validReference(generic,champion,role,data,{allowOlder:true}))?generic:null);
 const referenceLabel=ref=>buildSourceLabel(ref)+(ref?.opponent?' · 对 '+(championById(data.champions,ref.opponent)?.name||ref.opponent)+' 的来源参考':'');
 const preferredLoadout=availableLoadouts.find(c=>c.id===preferred);
 const historicStatus=reviewedId&&data.catalogInfo?.status?.[reviewedId];
 const unchangedAutomatic=mode==='rift'&&variant==='default'&&coreAuto===true&&!sharedEquipmentBase&&!coreId&&!sourceOpponent&&!laterIds?.length&&(!loadoutId||loadoutId==='auto')&&historicStatus?.historicalCompatible===true&&historicStatus.historicalPatch===data.patch&&(!creative||catalogPlanCurrent(creativePlan,data.catalog,data.catalogInfo?.status,data.patch));
 const currentReferencePreferred=(creative?.archetype==='curated'||duo?.members?.length>=3)&&(!loadoutId||loadoutId==='auto')&&preferredLoadout&&!automaticOptional&&!unchangedAutomatic&&((preferredLoadout.patch||LOADOUT_PATCH)!==data.patch||data.catalogInfo?.loadoutStatus?.[preferredLoadout.id]?.stale||dependencyChanges(preferredLoadout,{runes:runePlans},data).length>0)&&standardRef?.patch===data.patch;
 // A lineup describes cooperation; it must not silently replace the player's
 // current role's source build. Dedicated gear is an explicit configuration.
 const requested=!loadoutId||loadoutId==='auto'?mode==='rift'?'default':preferred||'default':loadoutId;
 const config=availableLoadouts.find(c=>c.id===requested);
 const selectionWarnings=[];
 if(unchangedAutomatic&&preferredLoadout&&config===preferredLoadout)selectionWarnings.push('组合整理于旧版；已审技能来源指纹一致。普通装备效果、任务与视野按当前规则核对；原配置不代表当前版本统计。');
 if(config&&(loadoutId===config.id||automaticOptional)){const unavailable=[...config.late,...(config.early||[])].filter(id=>!availableLoadoutItem(id));if(unavailable.length)selectionWarnings.push(`玩法核心和符文保留；旧的过渡或后期备选 ${unavailable.map(id=>data.items[id]?.name||`#${id}`).join('、')} 当前不可购买，已跳过。${automaticOptional?'该已审技能配合不要求固定装备；':'请核对这些装备是否为配合必要条件，再选择其他装备。'}`);}
 if(creative?.archetype==='shared'&&!config)selectionWarnings.push('当前行动路线没有适用的专用配置，个人准备使用普通位置参考；可在“配置玩法”主动选择，已有个人选择优先保留。');
 if(mode==='rift'&&sourceOpponent&&!scopedRef)selectionWarnings.push(`原对 ${championById(data.champions,sourceOpponent)?.name||sourceOpponent} 的来源参考在当前筛选下暂不可用，保留原选择，暂显示普通同位置配置；可刷新对手参考或恢复普通来源。`);
 if(currentReferencePreferred)selectionWarnings.push(`原组合配装版本或依赖资料待复核，当前先展示${standardRef?` ${standardRef.patch} 同位置统计参考`:'同位置基础参考'}；组合专用配装可在“配置玩法”主动选择，统计不代表组合适配已经验证。`);
 if(comboId&&!duo)selectionWarnings.push('原组合已移出当前库，或不适用于这个英雄位置；请重新确认玩法。');
 if(duo?.patch&&duo.patch!==data.patch)selectionWarnings.push(`这套组合整理于 ${duo.patch}，当前资料 ${data.patch}；${creative?'旧版配合说明保留，机制待复核':'机制与专用配置待复核'}。`);
 if(creative?.archetype==='curated'){
  const entry=[...(data.catalog?.duos||[]),...(data.catalog?.trios||[])].find(c=>c.id===creative.curated?.id),revision=entry&&catalogEntryRevision(entry,data.catalog);
  if(!revision||creative.curated?.revision!==revision)selectionWarnings.push('保存的组合说明或配置与当前目录不一致，保留历史内容供阅读，请重新核对后选择。');
 }
 if(creative?.archetype==='shared'&&catalogPlanGroups(creative).length&&!catalogPlanCurrent(creative,data.catalog,data.catalogInfo?.status,data.patch))selectionWarnings.push('保存的局部组合与当前目录不一致或待复核，保留历史内容供阅读。');
 if(requested!=='default'&&!config)selectionWarnings.push('原玩法不适用于当前英雄或位置，已使用通用配置。');
 if(config)key=config.base;
 if(config&&data.catalogInfo?.loadoutStatus?.[config.id]?.stale)selectionWarnings.push('这套专用配置关联的资料已变化，请在资料依赖复核中检查后再使用。');
 const t=cloneTemplate(templates[key]||templates.mage);
 if(p.manaFree&&key==='mage'&&!config){
  t.items=[...templates.apAssassin.items];t.late=[...templates.apAssassin.late];t.name='无蓝耗法术基础方案';
  t.tips='核心按法强与生存机制整理，不购买无法利用的法力上限。按自己技能的实际命中、进入与退出条件使用装备，未验证最优路线。';
 }
 if(champion.id==='Samira'||champion.id==='Nilah'){t.items=[6676,3031,3072];t.late=[3036,3026];t.runes=rune(8000,8100,[8010,9111,9103,8014,8139,8135],[5005,5008,5001]);}
 if(champion.id==='Yasuo'||champion.id==='Yone')t.runes=rune(8000,8400,[8008,9111,9104,8299,8444,8451],[5005,5008,5001]);
 if(config){t.items=[...config.items];t.boots=config.boots;t.late=(loadoutId===config.id||automaticOptional)?config.late.filter(availableLoadoutItem):[...config.late];t.name=config.name;t.tips=configurationText(config,config.why);t.runes=cloneRunePage(runePlans[config.runes[0]].page);}
 t.runes=mechanismRunePage(t.runes);
 const support=role==='support'&&mode==='rift';
 bottomQuestPlan=bottomQuestPlan===true&&role==='bottom'&&mode==='rift';
 if(support)t.start=[3865,2003,2003];
 else if(role==='jungle'&&mode==='rift')t.start=[1103,2003];
 else if(['enchanter','senna','supportTank','pokeSupport'].includes(key))t.start=[p.damage==='ap'?1056:1055,2003];
 const hexCandidate=data.hexBuilds?.[champion.id];
 const ref=hexSourceOnly?hexCandidate:variant!=='default'||config?null:mode==='hex'?(validHexReference(hexCandidate,champion,data)?hexCandidate:null):standardRef;
 if(!p.reviewed&&!ref&&!config)throw Error(`${champion.name}的英雄机制尚未整理，所选来源也没有可用配置；请核对游戏内资料后自行准备。`);
 const referenceStale=!!ref&&ref.patch!==data.patch;
 const referenceExpired=!!ref&&!isFreshBuildReference(ref,data.patch,mode);
 if(referenceExpired&&!referenceStale)selectionWarnings.push('来源缓存需要刷新，当前保留离线参考；获取时间 '+ref.fetchedAt+'。');
 if(referenceStale)selectionWarnings.push(`OP.GG ${ref.patch} 旧版本参考 · 当前资料 ${data.patch}；可继续使用，出装按实际局势调整。`);
 if(!standardRef&&mode==='rift'&&!config)selectionWarnings.push('该英雄这个位置暂无可用的 OP.GG 常用统计，当前为机制备选，请核对后使用。');
 if(ref&&coreId){const index=ref.core.findIndex(c=>'core-'+c.items.join('-')===coreId);if(index>=0)coreIndex=index;else{coreIndex=0;selectionWarnings.push('原核心路线暂不在当前来源中，当前展示默认路线；原选择仍保留，请核对后使用。');}}
 else if(mode==='rift'&&coreId&&!ref)selectionWarnings.push('所选核心路线暂不可用，当前展示机制备选；原选择仍保留，来源恢复后继续使用。');
 coreIndex=ref?Math.min(coreIndex,ref.core.length-1):0;
 if(hexSourceOnly){t.start=[];t.tips='当前版本的来源出装参考；强化与技能联动需独立核对。';}
 const fallbackStart=[...t.start],fallbackBoots=t.boots,mechanismCoreIds=!config?[...t.items]:null;
 const map=mode==='hex'?'12':'11';
 const resolve=id=>{
  const i=data.items[String(id)];
  const eligible=item=>!item.requiredAlly&&(!item.requiredChampion||typeof item.requiredChampion==='string'&&item.requiredChampion.toLowerCase()===champion.id.toLowerCase());
  if(!i?.maps?.[map]||!eligible(i))return null;
  if(i.inStore&&i.gold?.purchasable!==false)return i;
  const base=data.items[i.specialRecipe];
  return base?.maps?.[map]&&base.inStore&&base.gold?.purchasable!==false&&eligible(base)?{...i,purchaseBase:base}:null;
 };
 const checkCore=core=>{const items=[],unavailable=[],conflicting=[];for(const id of core.items){if(!resolve(id))unavailable.push(id);else if(itemConflicts(id,items))conflicting.push(id);else items.push(id);}return {items,unavailable,conflicting};};
 if(mode==='rift'&&coreAuto===true&&!coreId&&ref)coreIndex=0;
 if(mode==='rift'&&coreAuto===true&&!coreId&&ref?.patch===data.patch){
  const first=checkCore(ref.core[0]);
  if(first.unavailable.length||first.conflicting.length){
   const next=ref.core.findIndex(core=>{const checked=checkCore(core);return !checked.unavailable.length&&!checked.conflicting.length;});
   if(next>=0){coreIndex=next;selectionWarnings.push('来源默认核心含不可用或互斥装备，自动展示同英雄同位置的另一条完整当版核心；该路线统计仅对应所列来源。');}
   else selectionWarnings.push('当前来源没有完整可用的核心路线，以下仅保留可用装备，请自行核对。');
  }else coreIndex=0;
 }
 let unavailableCore=[],conflictingCore=[];
 if(ref){
  const core=ref.core[Math.max(0,Math.min(ref.core.length-1,coreIndex))];
  t.items=[...core.items];if(ref.runePage)t.runes=cloneRunePage(ref.runePage);t.late=[];
  if(mode==='rift'||hexSourceOnly){const checked=checkCore(core);t.items=checked.items;unavailableCore=checked.unavailable;conflictingCore=checked.conflicting;}
  t.boots=ref.boots[0]?.items?.[0]||null;
  if(ref.start[0]?.items?.length)t.start=[...ref.start[0].items];
  const selected=[...t.items,...(t.boots?[t.boots]:[])],lateLimit=(support?5:bottomQuestPlan&&t.boots?7:6)-selected.length;
  const laterAvailable=id=>{
   const record=data.items[id],purchase=record?.inStore&&record.gold?.purchasable!==false?record:data.items[record?.specialRecipe];
   const map=mode==='hex'?'12':'11';
   const component=record?.into?.some(childId=>{const child=data.items[childId];return child?.maps?.[map]&&child.inStore&&child.gold?.purchasable!==false&&!child.requiredAlly&&(!child.requiredChampion||child.requiredChampion===champion.id)&&!child.specialRecipe;});
   return !!resolve(id)&&record?.maps?.[map]&&purchase?.maps?.[map]&&purchase.inStore&&purchase.gold?.purchasable!==false&&!component&&
    !record.requiredAlly&&(!record.requiredChampion||record.requiredChampion===champion.id)&&!record.tags?.some(t=>['Boots','Consumable','Trinket','Lane','Jungle'].includes(t));
  };
  // JSON provides one pool across all later purchases; HTML snapshots instead
  // provide separate fourth/fifth/sixth purchase groups. Keep that distinction.
  // A pooled item table does not identify the chosen core's later purchases.
  // Keep it as alternatives rather than manufacturing a six-item source build.
  const groups=ref.laterBasis==='all-orders'?[]:ref.later;
  if(ref.laterBasis==='all-orders')for(const id of Array.isArray(laterIds)?[...new Set(laterIds)].slice(0,lateLimit):[]){
   if(ref.later.flat().some(row=>row.items.includes(id))&&laterAvailable(id)&&!conflicts(id,selected)){t.late.push(id);selected.push(id);}
   else selectionWarnings.push('原后期备选不适用于当前核心路线，请重新选择。');
  }
  for(const options of groups){
   do{
    const next=options.flatMap(row=>row.items||[]).find(id=>!conflicts(id,selected)&&laterAvailable(id));
    if(!next)break;t.late.push(next);selected.push(next);
   }while(ref.laterBasis==='all-orders'&&t.late.length<lateLimit);
   if(t.late.length>=lateLimit)break;
  }
 }
 const sourceEquipmentWarnings=[];
 if(ref?.filteredCoreCount)sourceEquipmentWarnings.push(`来源中 ${ref.filteredCoreCount} 条路线含互斥装备，已过滤；其他路线仍需核对当前装备。`);
 const gear=mode==='rift'?prepareGear({data,champion:champion.id,role,start:t.start,boots:t.boots,fallbackStart,fallbackBoots,reference:standardRef,startId,bootsId}):null;
 if(gear){t.start=gear.start;t.boots=gear.boots;selectionWarnings.push(...gear.warnings);}
 const adaptive=hexSourceOnly?{sequence:[...t.items,...(t.boots?[t.boots]:[]),...t.late],boots:t.boots,adjustments:[],early:[],routeProfile:{kind:'unknown'},adapted:false}:adaptEquipment({items:t.items,boots:t.boots,late:t.late,key,support,champion:champion.id,conditions,data,map,bottomQuestPlan,bootsSelected:!!gear?.selectedBootsId,sourceCombination:!!ref&&mode==='rift',conditionalFrontline:['trio-frontline','trio-jungle-frontline'].includes(config?.id)&&!coreId});
 if(hexSourceOnly&&conditions.length)selectionWarnings.push('当前版本的局势调整尚未复核，保留来源配置。');
 const {boots,adjustments}=adaptive;
 const sequence=adaptive.sequence;
 const missing=[...unavailableCore,...sequence.filter(id=>!resolve(id))];
 if(ref){
  const unavailable=[...new Set([...missing,...t.start.filter(id=>!resolve(id))])];
  if(unavailable.length)sourceEquipmentWarnings.push(`来源中的装备 ${unavailable.map(id=>data.items[id]?.name||id).join('、')} 在当前模式不可购买，已跳过这些装备，其余路线保留。`);
  if(conflictingCore.length)sourceEquipmentWarnings.push(`来源核心中的装备 ${conflictingCore.map(id=>data.items[id]?.name||id).join('、')} 与当前路线装备重复或互斥，已跳过；原来源和选择仍保留。`);
  if(mode==='rift'&&(ref.runeOptions||[{page:ref.runePage}]).some(o=>!validateRunePage(o.page,data.runes)))selectionWarnings.push('部分来源符文已调整或移除，仅列出当前可用的符文，旧出装继续保留。');
 }
 selectionWarnings.push(...sourceEquipmentWarnings);
 const seen=new Set();const equipment=sequence.map(resolve).filter(i=>{if(!i||seen.has(i.id))return false;seen.add(i.id);return true;});
 const sourceCoreChanged=!!ref&&(unavailableCore.length>0||conflictingCore.length>0||ref.core[coreIndex].items.some(id=>!equipment.some(item=>Number(item.id)===id)));
 const runeOptions=[],runeSeen=new Set();
 const addRune=(option)=>{const page=option.source==='OP.GG'?cloneRunePage(option.page):mechanismRunePage(option.page);
  if(!validateRunePage(page,data.runes)||runeMechanicIssue(champion.id,page))return;const identity=page.selectedPerkIds.join('-');if(runeSeen.has(identity))return;runeSeen.add(identity);runeOptions.push({...option,page});};
 const addMechanisms=()=>{if(!p.reviewed&&!config)return;const plans=config?.runes?[...config.runes]:champion.id==='DrMundo'&&key==='tank'?(role==='jungle'?['fleet','phase','grasp']:['grasp','phase']):mechanismRuneKeys(key,champion,role);if(config&&champion.id==='DrMundo'&&key==='tank')plans.push('phase');for(const id of plans){
  if(['aftershock','glacial'].includes(id)&&['DrMundo'].includes(champion.id))continue;
  const plan=runePlans[id];if(plan)addRune({id:`curated-${id}`,name:plan.name,when:runeText(plan.when),source:'机制整理',samples:null,page:plan.page});}
 };
 const addSource=()=>{
  if(!standardRef)return;
  const options=standardRef.runeOptions||[{id:`source-${standardRef.runePage.selectedPerkIds.join('-')}`,samples:standardRef.runeSamples||0,page:standardRef.runePage}];
  if(!options.length)return;
  const rIdx=runeIndex(data.runes),plans=runePlans===RUNE_PLANS?DEFAULT_RUNE_PLAN_LIST:Object.values(runePlans);
  const descriptions=new Map(),label=referenceLabel(standardRef);
  for(const option of options){
   const id=option.page.selectedPerkIds[0];
   let description=descriptions.get(id);
   if(!description){
    const name=rIdx.keystones.get(id)?.name||'来源符文';
    const explanation=plans.find(plan=>plan.page.selectedPerkIds[0]===id)?.when;
    description={name,when:(explanation?runeText(explanation)+' ':'')+(config?`${label}同英雄同位置参考，未验证适合这套娱乐组合。`:`${label}完整方案；按对线与打法选择。`)};
    descriptions.set(id,description);
   }
   const secondary=rIdx.treesById.get(option.page.subStyleId);
   addRune({...option,patch:standardRef.patch,name:`${description.name} · ${secondary?.name||''}`,when:description.when,source:'OP.GG'});
  }
 };
 if(mode==='rift'){if(config){addMechanisms();addSource();}else{addSource();addMechanisms();}if(!runeOptions.length)addRune({id:'curated-base',name:'机制基础方案',when:t.tips,source:'机制整理',samples:null,page:t.runes});}
 let customRune=null;
 if(mode==='rift'&&customRunePage){
  let page;try{page=validateCustomRunePage(customRunePage);}catch{}
  if(page&&validateRunePage(page,data.runes)){
   customRune={id:'custom-'+page.selectedPerkIds.join('-'),name:'自选符文页',when:'按个人打法逐枚调整，未经配置统计或组合效果验证；应用到客户端仍需明确点击。',source:'个人自选',samples:null,patch:page.patch,page};runeOptions.push(customRune);
   if(page.patch!==data.patch)selectionWarnings.push(`自选符文整理于 ${page.patch}，当前资料 ${data.patch}，请核对变动。`);
   const issue=runeMechanicIssue(champion.id,page);if(issue)selectionWarnings.push('自选符文：'+issue);
  }else selectionWarnings.push('保存的自选符文含当前不可用选项，已保留原选择并暂用完整页参考，请重新调整后再应用。');
 }
 const chosenRune=customRune||runeOptions.find(o=>o.id===runeId)||runeOptions[0];
 if(runeId&&mode==='rift'&&!customRune&&!runeOptions.some(o=>o.id===runeId))selectionWarnings.push('原符文方案已不在当前列表，请重新核对选择。');
 const skillChoices=mode==='rift'?(standardRef?.skillOptions||[]).filter(o=>legalSkillOrder(o.order,champion.id)).map(o=>({...o,patch:standardRef.patch,sourceUrl:standardRef.sourceUrl,fetchedAt:standardRef.fetchedAt,name:`来源加点 · ${orderPriority(o.order,champion.id).split('').join(' › ')}`,when:`${referenceLabel(standardRef)} · ${standardRef.patch} · 获取 ${standardRef.fetchedAt}；样本 ${o.samples} 场${o.samples<200?'，样本较少':''}；仅覆盖前 ${o.order.length} 个技能点，不代表这套组合的最优加点。`,source:'OP.GG'})):[];
 if(config?.skillOrder)skillChoices.unshift({id:'curated-skill-'+config.id,name:config.name+' · 节点加点',order:config.skillOrder,patch:config.patch||LOADOUT_PATCH,reviewedAt:config.reviewedAt||LOADOUT_DATE,displayPatch:config.patch||'来源版本未单独记录',when:config.skillReason?skillText(config,config.skillReason):configurationText(config,config.why),source:'机制整理',samples:null});
 const skillScope=config?.id||((currentReferencePreferred||skillId?.startsWith('scoped-skill-'))?preferredLoadout?.id:null)||'default';
 let skillPlans=catalogOverride?allSkillPlans.filter(plan=>plan.champion===champion.id&&plan.role===role&&plan.loadoutId===skillScope):loadoutSkillPlans(champion,role,skillScope);
 const requestedSkill=allSkillPlans.find(plan=>'scoped-skill-'+plan.id===skillId&&plan.champion===champion.id&&plan.role===role);
 if(requestedSkill&&!skillPlans.includes(requestedSkill))skillPlans=[...skillPlans,requestedSkill];
 // An unusual lane may have no population build. Independently reviewed
 // nodes remain usable without reviving an old gear route; conflicting
 // authored orders never choose a default just because one was listed first.
 if(!config&&!standardRef&&!skillPlans.length){const rows=allSkillPlans.filter(plan=>plan.champion===champion.id&&plan.role===role&&plan.patch===data.patch&&!dependencyChanges(plan,null,data).length);if(new Set(rows.map(plan=>plan.order+':'+(plan.continuationPriority||''))).size===1)skillPlans=rows.slice(0,1);}
 const scopedSkills=mode==='rift'?skillPlans.map(p=>({stale:p.patch!==data.patch||dependencyChanges(p,null,data).length>0,id:'scoped-skill-'+p.id,name:p.name,champion:p.champion,role:p.role,loadoutId:p.loadoutId,order:p.order,priority:p.continuationPriority,reason:skillText(p,p.reason),patch:p.patch,reviewedAt:p.reviewedAt,reference:p.reference,sources:p.sources||[],source:'机制整理',samples:null,when:`${skillText(p,p.reason)}${p.reference?` 前 ${p.reference.order.length} 点参考 ${p.reference.patch} 同位置来源（获取 ${p.reference.fetchedAt}）；${p.reference.order.length<p.order.length?'后续节点为机制补齐，':''}整套整理无统计样本。来源：${p.reference.url}`:' 整套整理无统计样本。'}`})) : [];
 if(config)skillChoices.unshift(...scopedSkills);else skillChoices.push(...scopedSkills);
 // A dedicated gear/rune route may have no authored skill nodes. Keep its
 // equipment while providing the independently labelled same-role source;
 // do not extend that partial order or imply it was measured for this combo.
 const defaultSkill=(config?skillChoices.find(o=>o.source==='机制整理'&&!o.stale)||skillChoices.find(o=>o.source==='OP.GG'):duo?scopedSkills.find(o=>!o.stale)||skillChoices.find(o=>!o.stale):skillChoices.find(o=>!o.stale))||null;
 let customSkill=null;
 if(mode==='rift'&&customSkillOrder){
  let stored;try{stored=validateCustomSkillOrder(customSkillOrder,champion.id);}catch{}
  if(stored){customSkill={id:'custom-skill-'+stored.order.toLowerCase(),name:'自选逐级加点',...stored,when:'按个人打法选择的合法技能点；已有技能不会重置，未验证统计优势。',source:'个人自选',samples:null};skillChoices.push(customSkill);if(stored.patch!==data.patch)selectionWarnings.push(`自选加点整理于 ${stored.patch}，请核对当前等级规则。`);}
  else selectionWarnings.push(champion.id==='Azir'?`保存的阿兹尔自选顺序 ${customSkillOrder.order}（${customSkillOrder.patch}）当前不可用：一级只能学 W，Q / E 从2级解锁。原记录保留，当前展示默认参考；修改或恢复默认后才替换原选择。`:`保存的自选顺序 ${customSkillOrder.order}（${customSkillOrder.patch}）当前不可用：${skillMechanismNote(champion.id)||'请核对英雄等级规则。'}原记录保留，当前展示默认参考；修改或恢复默认后才替换原选择。`);
 }
 const selectedSkill=customSkill||skillChoices.find(o=>o.id===skillId)||defaultSkill;
 if(config&&selectedSkill?.source==='OP.GG')selectionWarnings.push('当前加点使用同英雄同位置来源的部分序列，未验证适合这套专用配置；装备与符文仍保留各自选择。');
 if(scopedSkills.some(s=>s.id===selectedSkill?.id)&&selectedSkill.stale){selectedSkill.when+=' 当前技能资料版本或内容已变化，待复核。';selectionWarnings.push(`所选组合加点整理于 ${selectedSkill.patch}，当前技能资料版本或内容已变化；请核对等级与机制，不改变装备或符文的原复核版本。`);}
 if(skillId&&!customSkill&&!skillChoices.some(o=>o.id===skillId))selectionWarnings.push('原加点序列已移出当前资料，已回到默认方案。');
 const runePage={...(chosenRune?.page||t.runes),name:`开黑搭子 · ${champion.name}`,current:true};
 const valid=validateRunePage(runePage,data.runes);
 const sampleCount=ref?.core[Math.min(ref.core.length-1,coreIndex)]?.samples||0;
 const sampleText=adaptive.adapted||sourceCoreChanged?'原始配置的样本不代表当前调整路线':sampleCount>0?`核心三件套样本 ${sampleCount} 场${sampleCount<200?'，样本较少':''}`:'当前来源未提供这套三件装的样本数';
 const recommendedSummoners=hexSourceOnly?ref.summoners:ref?.summoners||config?.summoners|| (config&&['rengar-bush','pantheon-stun','ap-dive','naafiri-dive'].includes(config.id)?['SummonerFlash','SummonerDot']:config?.id==='farm-tank'?['SummonerFlash','SummonerTeleport']:mode==='hex'?['SummonerFlash','SummonerSnowball']:role==='jungle'?['SummonerFlash','SummonerSmite']:role==='top'?['SummonerFlash','SummonerTeleport']:role==='support'?['SummonerFlash','SummonerExhaust']:role==='bottom'?['SummonerFlash','SummonerBarrier']:['SummonerFlash','SummonerTeleport']);
 const spells=summonerPlan(data,mode,role,recommendedSummoners,summonerIds);
 if(hexSourceOnly&&!spells.manual&&(!Array.isArray(ref.summoners)||ref.summoners.length!==2||new Set(ref.summoners).size!==2||!ref.summoners.every(id=>spells.options.includes(id)))){spells.ids=[];spells.warnings=['来源未提供当前可用的召唤师技能，请自行选择。'];}
 selectionWarnings.push(...spells.warnings);
 const sourceSummonerOptions=mode==='rift'?(standardRef?.sourceSummonerOptions||[]).filter(o=>o.ids.every(id=>spells.options.includes(id))).map(o=>({...o,patch:standardRef.patch,source:'OP.GG',sourceLabel:referenceLabel(standardRef)})):[];
 const fitsRoute=item=>{
  const ap=item.stats?.FlatMagicDamageMod>0,ad=item.stats?.FlatPhysicalDamageMod>0,defense=item.tags?.some(t=>['Armor','SpellBlock'].includes(t)),utility=item.tags?.includes('ManaRegen');
  const kind=adaptive.routeProfile.kind;
  if(kind==='tank')return !ap&&!ad;
  if(kind==='magic')return !ad&&(!utility||support);
  if(kind==='physical')return (!ap||ad||item.tags?.includes('AttackSpeed'))&&(!utility||support);
  if(kind==='enchanter')return utility||defense;
  return true;
 };
 const laterOptions=ref?.laterBasis==='all-orders'?ref.later.flat().filter(row=>row.items.length===1&&row.items.every(id=>{
  const item=data.items[id];return item&&!conflicts(id,t.items)&&id!==t.boots&&!item.tags?.some(t=>['Boots','Consumable','Trinket','Lane','Jungle'].includes(t))&&!item.requiredAlly&&(!item.requiredChampion||item.requiredChampion===champion.id)&&!item.into?.some(child=>data.items[child]?.maps?.['11']&&data.items[child]?.inStore&&!data.items[child]?.specialRecipe);
 })).map(row=>({...row,items:row.items.map(resolve).filter(Boolean)})).filter(row=>row.items.length).map(row=>({...row,fitsRoute:fitsRoute(row.items[0])})).sort((a,b)=>Number(t.late.includes(Number(b.items[0].id)))-Number(t.late.includes(Number(a.items[0].id)))||Number(b.fitsRoute)-Number(a.fitsRoute)||b.samples-a.samples):[];
 const selectedLaterIds=ref?.laterBasis==='all-orders'?t.late.filter(id=>equipment.some(i=>Number(i.id)===id)):[];
 const unavailableLaterOptions=mode==='rift'&&Array.isArray(laterIds)?[...new Set(laterIds)].filter(id=>!selectedLaterIds.includes(id)).map(id=>({id,name:data.items[id]?.name||`旧版装备 #${id}`})):[];
 return {key,dataPatch:data.patch,sourceOpponent:scopedRef?.opponent||null,title:ref?(referenceStale?'旧版本常用参考':mode==='hex'?'海克斯常用配置':scopedRef?'所选对手统计参考':'本版本常用配置'):t.name,champion:champion.id,role,mode,selectedCoreIndex:coreIndex,selectedCoreId:ref?'core-'+ref.core[coreIndex].items.join('-'):null,mechanismCoreIds:!ref&&!config?mechanismCoreIds:null,sourceCoreChanged,unavailableCoreRoutes:mode==='rift'&&ref?ref.core.map(core=>{const checked=checkCore(core);return !!(checked.unavailable.length||checked.conflicting.length);}):[],items:equipment,laterOptions,selectedLaterIds,unavailableLaterOptions,start:t.start.filter(id=>id!==3865).map(resolve).filter(Boolean),granted:support?[data.items[3865]].filter(Boolean):[],boots,adapted:adaptive.adapted,
  loadoutId:config?.id||'default',loadoutOptions:availableLoadouts.map(option=>({...option,why:configurationText(option,option.why)})),configurationNote:config?configurationText(config,config.why):null,configurationTextPatch:config?.patch||null,configurationTextDate:config?.reviewedAt||null,configurationSources:config?.sources||[],combo:duo?{...(creative?{origin:'creative',creativePlan:validateCreativePlan(creative),dataVersion:creative.dataVersion,rulesVersion:creative.rulesVersion,createdAt:creative.createdAt,verified:false}:{}),id:duo.id,title:duo.name,patch:duo.patch,reviewedAt:duo.reviewedAt,plan:duo.plan,risk:play?.risk||duo.risk,sources:comboSources(duo),preferred,members:(duo.members||[{champion:duo.carry,role:'bottom'},{champion:duo.support,role:'support'}]).filter(m=>m.champion!==champion.id),ownJob:play?.ownJob||duo.members?.find(m=>m.champion===champion.id&&m.role===role)?.job||null,steps:play?.steps||duo.steps||[],window:play?.window||duo.window||null,early:play?.early||duo.early||null,economy:play?.economy||duo.economy||null,play}:null,runeOptions,selectedRuneId:chosenRune?.id||null,selectedRune:chosenRune||null,selectionWarnings,sourceEquipmentWarnings,
  support,early:[...new Set([...(config?.early?.filter(id=>!(loadoutId===config.id||automaticOptional)||availableLoadoutItem(id))||ref?.core[Math.min(ref.core.length-1,coreIndex)]?.early||[]),...adaptive.early])].filter(id=>!t.start.includes(id)).map(resolve).filter(Boolean),runePage:valid&&mode==='rift'?runePage:null,runeValid:valid,summoners:spells.ids,summonerOptions:spells.options,sourceSummonerOptions,selectedSummonerIds:spells.selectedSummonerIds,summonerManual:spells.manual,hasManualSummoners:summonerIds!==undefined,
  skillChoices,defaultSkillId:defaultSkill?.id||null,selectedSkillId:selectedSkill?.id||null,selectedSkill,skillOrder:selectedSkill?.order||null,skillMechanism:hexSourceOnly?'':skillMechanismNote(champion.id),attributePlan:hexSourceOnly?null:attributePreparation(champion.id),priority:champion.id==='Aphelios'?null:hexSourceOnly?ref.priority:selectedSkill?selectedSkill.priority||orderPriority(selectedSkill.order,champion.id):config?.priority||ref?.priority||skillOrders[champion.id]||null,first:hexSourceOnly||champion.id==='Aphelios'?null:selectedSkill?.order.slice(0,3)||config?.first||(champion.id==='Udyr'?(role==='jungle'?'QRW':'RWR'):champion.id==='Qiyana'&&role==='jungle'?'QWE':firstLevels[champion.id])||null,tips:mode==='hex'||!support?t.tips.replace(/保留辅助装升级位。|辅助位保留工资装升级位。/g,''):t.tips,adjustments,
  displayRulesPatch:ref?.patch||(config?(config.patch||'来源版本未单独记录'):RULES_PATCH),displayRulesDate:config?(config.reviewedAt||'复核日期未单独记录'):RULES_VERSION,rulesDate:config?(config.reviewedAt||LOADOUT_DATE):RULES_VERSION,rulesPatch:ref?.patch||(config?(config.patch||LOADOUT_PATCH):RULES_PATCH),stale:!ref&&(data.patch!==(config?(config.patch||LOADOUT_PATCH):RULES_PATCH)||!!data.catalogInfo?.loadoutStatus?.[config?.id]?.stale),
  source:adaptive.adapted?'局势调整路线':ref?(referenceStale?'旧版本 OP.GG 参考':'OP.GG 常用配置'):config?'组合玩法参考':'机制基础方案',reference:ref,referenceStale,referenceExpired,
  sourceNote:ref?(mode==='hex'?`OP.GG · 全球海克斯大乱斗 · ${ref.patch}。${sampleText}。装备与强化的联动需独立核对；不是竞技场或普通大乱斗的配置。`:`OP.GG · ${referenceLabel(ref)} · ${ref.patch}。${sampleText}；${chosenRune?.source==='OP.GG'?`${chosenRune.samples>0?'所选符文样本 '+chosenRune.samples+' 场':'来源未提供所选完整符文页的样本数'}`:chosenRune?.source==='个人自选'?'所选符文为个人自选，无统计样本':'所选符文为机制整理，无统计样本'}。核心三件、鞋子与完整符文分别统计，不代表完整购买顺序或配套胜率；鞋子可提前，按局势调整购买目标；后期装备为独立备选，按局势选入计划。娱乐下路分工可能与常规排位不同。`):config?`${recordText(config)}；装备/符文当前效果未核。社区来源用于玩法启发，不代表国服匹配胜率或最优配置。${chosenRune?.source==='OP.GG'?'当前符文来自同英雄同位置的排位参考，未验证适合这套组合。':''}`:'按英雄定位与技能机制整理；不是统计胜率榜。装备和符文名称随资料版本更新，搭配规则需要独立复核。',
  bottomQuestPlan,maxLaterItems:Math.max(0,(support?5:bottomQuestPlan&&t.boots?7:6)-t.items.length-(t.boots?1:0)),
  missing,routeProfile:adaptive.routeProfile,startOptions:gear?.startOptions||[],bootsOptions:gear?.bootsOptions||[],selectedStartId:gear?.selectedStartId||null,selectedBootsId:gear?.selectedBootsId||null,
 };
}
export function buildAsText(build, champion, data) {
 const runeNames=runeNameMap(data.runes);
 return [
  `${champion.name} · ${build.title} · 资料 ${data.version}`,
  build.combo?`组合：${build.combo.title}；${build.combo.plan}`:'',
  build.combo?.origin==='creative'?`原分工：${build.combo.creativePlan.ordered.map(m=>(championById(data.champions,m.champion)?.name||m.champion)+' '+m.job).join('；')}\n顺序：${build.combo.steps.join(' → ')}\n行动窗口：${build.combo.window}\n保存资料 ${build.combo.dataVersion}；规则 ${build.combo.rulesVersion}；${build.combo.creativePlan.archetype==='curated'?'原保存的整理套路':'创意机制说明'}，未经对局验证。`:'',
  build.combo?.play?duoPlayText(build.combo.play):'',
  `出门购买：${build.start.map(i=>i.name).join('、')}`,
  build.granted?.length?`位置任务：${build.granted.map(i=>i.name).join('、')}由峡谷辅助任务自动给予，以客户端正式位置为准。`:'',
  `装备：${build.items.map(i=>i.name+(i.purchaseBase?`（购买${i.purchaseBase.name}后升级）`:'')).join(' → ')}${build.support?'（另保留辅助装升级位）':''}`,
  build.early?.length?`提前购买：${build.early.map(i=>i.name).join('、')}`:'',
  build.runePage?`符文：${build.runePage.selectedPerkIds.map(id=>runeNames.get(id)||SHARDS[id]).join(' / ')}`:build.mode==='hex'?'海克斯模式请以局内强化选择和实际规则为准。':'符文暂不可用，请核对当前资料版本。',
  build.selectedRune?`符文选择：${build.selectedRune.name}；${build.selectedRune.when}`:'',
  build.summoners.length?`召唤师技能：${build.summoners.map((id,index)=>(index?'F':'D')+' '+data.spells[id].name).join(' / ')}`:'',
  build.attributePlan?`属性加点：${attributeReference(build.attributePlan,build.dataPatch)}；${build.attributePlan.action} ${build.attributePlan.note}（${build.attributePlan.source} · ${build.attributePlan.patch}）`:build.skillOrder?`加点节点（前 ${build.skillOrder.length} 个技能点）：${build.skillOrder.split('').join(' > ')}；${build.selectedSkill?.when||'根据实时已点技能继续补齐。'}`:build.priority?`加点优先：${build.priority.split('').join(' > ')}；常规英雄通常优先 R，一级技能按对线或入侵调整。`:'',
  build.skillMechanism?`加点机制：${build.skillMechanism}`:'',
  ...build.adjustments.map(a=>`${a.title}：${a.text}`),
  build.tips,
  `${build.source}，${build.displayRulesPatch==='来源版本未单独记录'?build.displayRulesPatch:'参考版本 '+(build.displayRulesPatch||build.rulesPatch)}。`,build.sourceNote,build.configurationNote===build.tips?'':build.configurationNote, ...(build.configurationSources||[]).map(s=>s.name+'：'+s.url+(s.checkedAt?' · 核对 '+s.checkedAt:'')),
 ].filter(Boolean).join('\n');
}
