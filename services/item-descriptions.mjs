import {fieldHash,formatNumber} from './augments.mjs';
import {fieldIdentity} from '../src/core/augment-counter-basis.mjs';
import {stringTableLookup} from './riot-stringtable.mjs';
import {createHash} from 'node:crypto';
import {canonicalJSON} from '../src/core/content-fingerprint.mjs';
import {ITEM_MODE_TOOLTIP_REVISION,itemTooltipBasis} from '../src/core/item-mode-tooltip.mjs';
// Resolve only client-authored Rift tooltip expressions that can be explained
// without live player stats. Unknown calculations stay explicitly dynamic.
export const ITEM_TOOLTIP_PARSER_REVISION=2;

const MUSTACHE_RE=/\{\{\s*([^{}]+?)\s*\}\}/g;
const LEFTOVER_BRACE_RE=/\{\{[^{}]*\}\}/g;
const AT_TOKEN_RE=/@([^@]+)@/g;
const SPLIT_DYNAMIC_RE=/^item_melee_ranged_split_dynamic(_[bcd])?$/;
const ITEM_EXPR_RE=/^([\w.]+)(?:\*([+-]?(?:\d+(?:\.\d*)?|\.\d+)))?$/;
const BR_TAG_RE=/<br\s*\/?\s*>/gi;
const SECTION_TAG_RE=/<\/?section[^>]*>/gi;
const ANY_TAG_RE=/<[^>]*>/g;
const ICON_RE=/%i:[^%\s]+%/g;
const NBSP_RE=/&nbsp;/g;
const AMP_RE=/&amp;/g;
const MULTI_NL_RE=/\n{3,}/g;
const UNPREFIXED_MOD_KEYS=['flatMPPoolMod','percentBaseMPRegenMod','flatMPRegenMod'];

function statName(part){
 const stat=part.mStat===undefined?0:part.mStat,formula=part.mStatFormula;
 if(stat===0&&(formula===undefined||formula===0))return '法术强度';
 const name=stat===2?'攻击力':stat===12?'生命值':null;
 return name&&(formula===undefined||formula===0||formula===1||formula===2)?(formula===1?'基础':formula===2?'额外':'总')+name:null;
}

export function hasCurrentItemDescription(item,patch){
 const tip=item?.tooltip;
 // Only repair a stale tooltip when there was a real detailed description.
 if(tip?.patch!==patch)return !(typeof tip?.description==='string'&&!!tip.description.trim());
 if(tip.description==='')return true;
 const revision=item.tooltipParserRevision;if(!Number.isSafeInteger(revision)||revision<ITEM_TOOLTIP_PARSER_REVISION)return false;
 return revision>ITEM_TOOLTIP_PARSER_REVISION||typeof tip.description==='string'&&!!tip.description.trim();
}
export function enrichItemDescriptions(items,bin,strings,patch){return describeItems(items,bin,strings,patch,false);}
export function enrichItemModeDescriptions(items,bin,strings,patch){return describeItems(items,bin,strings,patch,true);}
function describeItems(items,bin,strings,patch,hex){
 const textOf=stringTableLookup(strings.entries);
 const sourceUrl=`https://raw.communitydragon.org/${patch}/game/items.cdtb.bin.json`;
 const out={},itemIds=Object.keys(items);
 for(let idx=0;idx<itemIds.length;idx++){
  const id=itemIds[idx],item=items[id];
  const source=bin['Items/'+id],template=textOf(source?.mItemDataClient?.mDescription||'');
  if(!source||source.itemID!==Number(id)||typeof template!=='string'){out[id]=item;continue;}
  if(hex&&(source.__type!=='ItemData'||item.tooltip?.patch!==patch||typeof item.tooltip.description!=='string')){out[id]=item;continue;}
  // Current bins mix readable names and their FNV field hashes. Share one
  // identity so a conflict invalidates both forms, regardless of input order.
  let layer=null;
  if(hex&&source.DataValuesModeOverride!==undefined){
   const modes=source.DataValuesModeOverride;if(!modes||typeof modes!=='object'||Array.isArray(modes)){out[id]=item;continue;}
   if(Object.hasOwn(modes,'Kiwi')){layer=modes.Kiwi;if(!layer||layer.__type!=='ItemDataValues'||Object.keys(layer).some(k=>k!=='__type'&&k!=='DataValues')||!Array.isArray(layer.DataValues)||layer.DataValues.length>64||layer.DataValues.some(v=>!v||v.__type!=='ItemDataValue'||Object.keys(v).some(k=>k!=='__type'&&k!=='mName'&&k!=='mValue')||typeof v.mName!=='string'||!v.mName||v.mName.length>128)){out[id]=item;continue;}}
  }
  const modeValues=hex?new Map():null,used=hex?new Set():null;
  if(hex&&layer?.DataValues){
   const lRows=layer.DataValues;
   for(let i=0;i<lRows.length;i++){
    const row=lRows[i],key=fieldIdentity(row.mName),value=Number.isFinite(row.mValue)?row.mValue:null;
    modeValues.set(key,modeValues.has(key)&&modeValues.get(key)!==value?null:value);
   }
  }
  const values=new Map(),put=(name,value)=>{const key=fieldIdentity(name);values.set(key,values.has(key)&&values.get(key)!==value?null:value);};
  const mDataValues=source.mDataValues;
  if(Array.isArray(mDataValues)){
   for(let i=0;i<mDataValues.length;i++){
    const row=mDataValues[i];
    put(row.mName,hex?Number.isFinite(row.mValue)?row.mValue:null:row.mValue??0);
   }
  }
  const sKeys=Object.keys(source);
  for(let i=0;i<sKeys.length;i++){
   const key=sKeys[i];
   if(key.charCodeAt(0)===109&&key.length>1){
    const value=source[key];
    if(Number.isFinite(value))put(key.slice(1),value);
   }
  }
  // These ItemData stats are authored without the usual m prefix. They share
  // the exact field identity with template values, including alias conflicts.
  for(let i=0;i<UNPREFIXED_MOD_KEYS.length;i++){
   const key=UNPREFIXED_MOD_KEYS[i];
   if(Object.hasOwn(source,key))put(key,Number.isFinite(source[key])?source[key]:null);
  }
  if(Number.isFinite(source.PhysicalLethality))put('PhysicalLethality',source.PhysicalLethality);
  const calculations=new Map();
  if(source.mItemCalculations&&typeof source.mItemCalculations==='object'){
   const cKeys=Object.keys(source.mItemCalculations);
   for(let i=0;i<cKeys.length;i++){
    const ck=cKeys[i];
    calculations.set(ck.toLowerCase(),source.mItemCalculations[ck]);
   }
  }
  const effects=source.mEffectAmount;
  if(Array.isArray(effects)){
   for(let index=0;index<effects.length;index++)put('effect'+(index+1)+'amount',effects[index]);
  }
  // An intentional mode replacement is not a conflict with the base layer.
  // Conflicting aliases within the mode layer remain null, regardless of order.
  if(hex)for(const [key,value]of modeValues)values.set(key,value);
  const lookupValue=key=>{const canonical=fieldIdentity(key);if(hex&&modeValues.has(canonical))used.add(canonical);return values.get(canonical);};
  const lookupCalc=key=>calculations.get(key.toLowerCase())??calculations.get(fieldHash(key));
  const unresolved=new Set();
  function part(row,depth=0){
   if(!row||depth>8)return null;
   const rt=row.__type;
   if(rt==='NumberCalculationPart')return Number.isFinite(row.mNumber??0)?row.mNumber??0:null;
   if(rt==='NamedDataValueCalculationPart')return lookupValue(row.mDataValue||'')??null;
   if(rt==='StatByNamedDataValueCalculationPart'||rt==='StatByCoefficientCalculationPart'||rt==='StatBySubPartCalculationPart'){
    const name=statName(row),value=rt==='StatByCoefficientCalculationPart'?row.mCoefficient:rt==='StatBySubPartCalculationPart'?part(row.mSubpart,depth+1):lookupValue(row.mDataValue||'');
    return name&&Number.isFinite(value)?`${formatNumber(value*100)}%${name}`:null;
   }
   if(rt==='ByCharLevelInterpolationCalculationPart'&&Number.isFinite(row.mStartValue)&&Number.isFinite(row.mEndValue))return `${formatNumber(row.mStartValue)}–${formatNumber(row.mEndValue)}（随等级）`;
   const sub=row.mSubparts;
   if(Array.isArray(sub)&&sub.length&&(rt==='SumOfSubPartsCalculationPart'||rt==='ProductOfSubPartsCalculationPart')){
    let acc=rt==='ProductOfSubPartsCalculationPart'?1:0;
    for(let i=0;i<sub.length;i++){
     const c=part(sub[i],depth+1);
     if(!Number.isFinite(c))return null;
     acc=rt==='ProductOfSubPartsCalculationPart'?acc*c:acc+c;
    }
    return acc;
   }
   return null;
  }
  function calculate(key,depth=0){
   const calc=lookupCalc(key);if(!calc||depth>6)return null;
   if(calc.__type==='GameCalculationConditional'&&calc.mConditionalCalculationRequirements?.__type==='IsRangedCastRequirement'){
    const melee=calculate(calc.mDefaultGameCalculation,depth+1),ranged=calculate(calc.mConditionalGameCalculation,depth+1);return melee!==null&&ranged!==null?`（近战 ${melee} / 远程 ${ranged}）`:null;
   }
   if((calc.__type!=='GameCalculation'&&calc.__type!=='{e9a3c91d}')||!Array.isArray(calc.mFormulaParts)||!calc.mFormulaParts.length||calc.mFormulaParts.length>16)return null;
   // The current ranged numeric wrapper is shared with augment tooltips.
   // Do not extend it to live-stat, buff-counter or unknown calculations.
   if(calc.__type==='{e9a3c91d}'&&(calc.mMultiplier!==undefined||calc.mRangedMultiplier===undefined))return null;
   const fParts=calc.mFormulaParts,fLen=fParts.length,parts=new Array(fLen);
   let allFinite=true,sum=0;
   for(let i=0;i<fLen;i++){
    const v=part(fParts[i]);
    if(v===null)return null;
    parts[i]=v;
    if(Number.isFinite(v))sum+=v;
    else allFinite=false;
   }
   if(allFinite){
    const multiplier=calc.mMultiplier===undefined?1:part(calc.mMultiplier),ranged=calc.mRangedMultiplier===undefined?1:part(calc.mRangedMultiplier);
    if(!Number.isFinite(multiplier)||!Number.isFinite(ranged))return null;
    const total=sum*multiplier*(calc.mDisplayAsPercent?100:1),format=n=>{const value=formatNumber(n);return value===null?null:value+(calc.mDisplayAsPercent?'%':'');},melee=format(total);
    if(melee===null)return null;if(calc.mRangedMultiplier===undefined)return melee;
    const distant=format(total*ranged);return distant===null?null:`（近战 ${melee} / 远程 ${distant}）`;
   }
   if(calc.mMultiplier!==undefined||calc.mRangedMultiplier!==undefined||calc.__type!=='GameCalculation')return null;
   return calc.mDisplayAsPercent?null:parts.map(value=>typeof value==='number'?formatNumber(value):value).join(' + ');
  }
  let text=template;
  for(let depth=0;depth<6&&text.includes('{{');depth++)text=text.replace(MUSTACHE_RE,(_,raw)=>{
   const key=raw.trim().toLowerCase(),split=SPLIT_DYNAMIC_RE.exec(key);
   if(split){const suffix=split[1]?.slice(1).toUpperCase()||'',melee=calculate('MeleeItemCalcValue'+suffix),ranged=calculate('RangedItemCalcValue'+suffix);if(melee!==null&&ranged!==null)return `（近战 ${melee} / 远程 ${ranged}）`;}
   const value=textOf(key);if(value!==undefined&&!value.includes('@ChampRange@'))return value;
   unresolved.add(raw);return '〔数值未解析〕';
  });
  if(text.includes('{{'))text=text.replace(LEFTOVER_BRACE_RE,expression=>{unresolved.add(expression);return '〔数值未解析〕';});
  if(text.includes('@')){
   text=text.replace(AT_TOKEN_RE,(_,expression)=>{
    const match=ITEM_EXPR_RE.exec(expression);
    if(match){
     const [,key,scale]=match,value=lookupValue(key),multiplier=Number(scale??1);
     if(Number.isFinite(value)&&Number.isFinite(multiplier)){
      const formatted=formatNumber(value*multiplier);
      if(formatted!==null)return formatted;
     }else if(scale===undefined){
      const calculation=calculate(key);if(calculation!==null)return calculation;
     }
    }
    unresolved.add(expression);return '〔数值未解析〕';
   });
  }
  if(text.includes('<'))text=text.replace(BR_TAG_RE,'\n').replace(SECTION_TAG_RE,'\n\n').replace(ANY_TAG_RE,'');
  if(text.includes('%i:'))text=text.replace(ICON_RE,'');
  if(text.includes('&'))text=text.replace(NBSP_RE,' ').replace(AMP_RE,'&');
  text=text.replace(MULTI_NL_RE,'\n\n').trim();
  if(hex){
   const status=!layer?.DataValues.length?'none':!used.size?'unreferenced':unresolved.size?'partial':'complete';
   const appliedKeys=layer?.DataValues?.length?[...new Set(layer.DataValues.filter(row=>used.has(fieldIdentity(row.mName))).map(row=>row.mName))]:[];
   const record={revision:ITEM_MODE_TOOLTIP_REVISION,patch,mode:'Kiwi',coverage:'public-data-values',status,...(used.size?{description:text}:{}),appliedKeys,source:sourceUrl,sourceHash:createHash('sha256').update(canonicalJSON({item:source,description:text})).digest('hex'),basisHash:itemTooltipBasis(item)};
   out[id]={...item,modeTooltips:{...item.modeTooltips,hex:record}};
  }else{
   out[id]={...item,tooltipParserRevision:ITEM_TOOLTIP_PARSER_REVISION,tooltip:{patch,description:text,status:unresolved.size?'partial':'complete',source:sourceUrl}};
  }
 }
 return out;
}
