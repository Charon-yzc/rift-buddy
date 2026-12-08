import {stringTableLookup} from './riot-stringtable.mjs';
import {createHash} from 'node:crypto';
import {canonicalJSON} from '../src/core/content-fingerprint.mjs';
import {fieldHash,fieldIdentity} from '../src/core/augment-counter-basis.mjs';
import {buildAugmentCounterBasis} from './augment-counter-source.mjs';
export {fieldHash} from '../src/core/augment-counter-basis.mjs';
// Render game-authored tooltip text without executing expressions from downloaded data.
export function formatNumber(n){if(!Number.isFinite(n))return null;const scaled=n*1000;return String(Number.isFinite(scaled)?Math.round(scaled)/1000:n);}
export const AUGMENT_TOOLTIP_PARSER_REVISION=5;

const MUSTACHE_RE=/\{\{\s*([^{}]+?)\s*\}\}/g;
const AT_TOKEN_RE=/@([^@]+)@/g;
const COUNTER_EXPR_RE=/^f\d+(?:\.\d+)?(?:\*[+-]?[\d.]+)?$/i;
const CALC_EXPR_RE=/^([A-Za-z_][\w.]*)(?:\*([+-]?[\d.]+))?$/;
const BR_TAG_RE=/<br\s*\/?\s*>/gi;
const ANY_TAG_RE=/<[^>]*>/g;
const GOLD_ICON_RE=/%i:gold(?:Coins)?%/gi;
const ANY_ICON_RE=/%i:[^%\s]+[%％]/g;
const NBSP_RE=/&nbsp;/g;
const AMP_RE=/&amp;/g;
const MULTI_NL_RE=/\n{3,}/g;
const PLUS_MINUS_RE=/ \+ -/g;
const SPELL_SLOTS={ARAM_BreadAndButter:'Q',ARAM_BreadAndCheese:'E',ARAM_BreadAndJam:'W',GoH_PentakillAug_Q:'Q',GoH_PentakillAug_W:'W',GoH_PentakillAug_E:'E',GoH_PentakillAug_R:'R'};
const RANGED_PART_KEYS={
 ByCharLevelInterpolationCalculationPart:['__type','mStartValue','mEndValue'],
 NumberCalculationPart:['__type','mNumber'],
 NamedDataValueCalculationPart:['__type','mDataValue'],
 StatByCoefficientCalculationPart:['__type','mStat','mStatFormula','mCoefficient'],
 StatByNamedDataValueCalculationPart:['__type','mStat','mStatFormula','mDataValue'],
};

// Reviewed Kiwi shapes only. These stat meanings are deliberately not added
// to the general renderer; unknown fields and conflicting aliases stay unknown.
function reviewedKiwiCalculation(record,source,root,name){
 const take=record.id===3116||record.key==='TakeemDownDownDown',butterfly=!take&&(record.id===3163||record.key==='EnchantingButterflies');
 if(!take&&!butterfly)return undefined;
 const names=take?['Calc_Damage_Hit','Calc_Damage_Per_Previous_Stack','Calc_Damage_Consume','Calc_Healing']:['SingleFireDamage'];
 if(!names.includes(name))return undefined;
 const key=take?'TakeemDownDownDown':'EnchantingButterflies',rootKey=take?'{8679f7dd}':'{4261cfd1}',script=`Augment_${key}`,spell=root?.mSpell;
 if(record.id!==(take?3116:3163)||record.key!==key||source.AugmentPlatformId!==record.id||source.AugmentNameId!==key||source.RootSpell!==rootKey||root?.mScriptName!==script||!spell||spell.DataValuesModeOverride!==undefined)return null;
 const fields=(row,keys)=>row&&typeof row==='object'&&!Array.isArray(row)&&Object.keys(row).every(k=>keys.includes(k));
 const finite=n=>Number.isFinite(n)&&Math.abs(n)<=1e9;
 const find=target=>{const lower=target.toLowerCase(),hashed=fieldHash(target),rows=Object.entries(spell.mSpellCalculations||{}).filter(([k])=>{const kl=k.toLowerCase();return kl===lower||kl===hashed;});if(!rows.length)return null;if(rows.length===1)return rows[0][1];const firstJson=canonicalJSON(rows[0][1]);return rows.every(([,v])=>canonicalJSON(v)===firstJson)?rows[0][1]:null;};
 const number=p=>fields(p,['__type','mNumber'])&&p.__type==='NumberCalculationPart'&&finite(p.mNumber)?p.mNumber:null;
 const stat=(p,id,formula)=>fields(p,['__type','mStat','mStatFormula','mCoefficient'])&&p.__type==='StatByCoefficientCalculationPart'&&(p.mStat===undefined?0:p.mStat)===id&&(p.mStatFormula===undefined?0:p.mStatFormula)===formula&&finite(p.mCoefficient);
 const level=p=>fields(p,['__type','mStartValue','mEndValue'])&&p.__type==='ByCharLevelInterpolationCalculationPart'&&finite(p.mStartValue)&&finite(p.mEndValue);
 const calc=find(name),parts=calc?.mFormulaParts;
 const ranged=c=>fields(c,['__type','mFormulaParts','mRangedMultiplier',...(name==='Calc_Damage_Consume'?['mDisplayAsPercent']:name==='Calc_Healing'?['mDisplayAsPercent','mSimpleTooltipCalculationDisplay','mExpandedTooltipCalculationDisplay']:[])])&&c.__type==='{e9a3c91d}'&&number(c.mRangedMultiplier)!==null&&number(c.mRangedMultiplier)>=0&&number(c.mRangedMultiplier)<=1;
 const renderHit=(hit,scale=1)=>{
  const p=hit?.mFormulaParts;if(!fields(hit,['__type','mFormulaParts','mRangedMultiplier'])||hit.__type!=='{e9a3c91d}'||number(hit.mRangedMultiplier)===null||number(hit.mRangedMultiplier)<0||number(hit.mRangedMultiplier)>1||!Array.isArray(p)||p.length!==3||!level(p[0])||!stat(p[1],2,2)||!stat(p[2],0,0)||!finite(scale))return null;
  const text=f=>`${formatNumber(p[0].mStartValue*f)}–${formatNumber(p[0].mEndValue*f)}（随等级） + ${formatNumber(p[1].mCoefficient*f*100)}%额外攻击力 + ${formatNumber(p[2].mCoefficient*f*100)}%法术强度`;
  return `（近战 ${text(scale)} / 远程 ${text(scale*number(hit.mRangedMultiplier))}）`;
 };
 if(name==='Calc_Damage_Hit')return renderHit(calc);
 if(name==='Calc_Damage_Per_Previous_Stack'){
  if(!fields(calc,['__type','mMultiplier','mModifiedGameCalculation'])||calc.__type!=='GameCalculationModified'||![fieldHash('Calc_Damage_Hit'),'Calc_Damage_Hit'].includes(calc.mModifiedGameCalculation)||number(calc.mMultiplier)===null)return null;
  return renderHit(find('Calc_Damage_Hit'),number(calc.mMultiplier));
 }
 if(name==='Calc_Damage_Consume'){
  if(!ranged(calc)||calc.mDisplayAsPercent!==true||!Array.isArray(parts)||parts.length!==3||number(parts[0])===null||!stat(parts[1],4,2)||!stat(parts[2],11,0))return null;
  const text=f=>`（${formatNumber(number(parts[0])*100*f)} + ${formatNumber(parts[1].mCoefficient*100*f)}×额外攻速比例（100%记1） + ${formatNumber(parts[2].mCoefficient*100*f)}×技能急速）%`;
  return `近战 ${text(1)} / 远程 ${text(number(calc.mRangedMultiplier))}`;
 }
 if(name==='Calc_Healing'){
  if(!ranged(calc)||calc.mDisplayAsPercent!==true||calc.mSimpleTooltipCalculationDisplay!==5||calc.mExpandedTooltipCalculationDisplay!==5||!Array.isArray(parts)||parts.length!==1||number(parts[0])===null)return null;
  return `近战 ${formatNumber(number(parts[0])*100)}% / 远程 ${formatNumber(number(parts[0])*100*number(calc.mRangedMultiplier))}%`;
 }
 if(!fields(calc,['__type','mFormulaParts'])||calc.__type!=='GameCalculation'||!Array.isArray(parts)||parts.length!==4||!level(parts[0])||!stat(parts[1],12,2)||!stat(parts[2],34,0)||!stat(parts[3],0,0))return null;
 return `${formatNumber(parts[0].mStartValue)}–${formatNumber(parts[0].mEndValue)}（随等级） + ${formatNumber(parts[1].mCoefficient*100)}%额外生命值 + ${formatNumber(parts[2].mCoefficient/100)}×治疗和护盾强度百分点 + ${formatNumber(parts[3].mCoefficient*100)}%法术强度`;
}
export function buildAugmentDescriptions(catalog,bin,entries){
 const lookup=stringTableLookup(entries);
 const byKey=new Map();
 if(bin&&typeof bin==='object'){
  const binKeys=Object.keys(bin);
  for(let i=0;i<binKeys.length;i++){
   const v=bin[binKeys[i]];
   if(v?.__type==='AugmentData')byKey.set(v.AugmentNameId?.toLowerCase(),v);
  }
 }
 return catalog.map(a=>{
  const {tooltip:oldTooltip,tooltipParserRevision:oldParser,effectSourceHash:oldSourceHash,tooltipCounterBasis:oldCounterBasis,...record}=a;
  const source=byKey.get(a.key.toLowerCase());if(!source)return {...record,description:'',descriptionStatus:'missing'};
  const rootObj=bin[source.RootSpell],spell=rootObj?.mSpell||{};
  // BIN references can use the readable field name or its FNV hash. Keep one
  // identity, with a permanent tombstone if either spelling disagrees.
  const values=new Map();
  const dataValues=spell.DataValues;
  if(Array.isArray(dataValues)){
   for(let i=0;i<dataValues.length;i++){
    const row=dataValues[i];
    if(typeof row?.name!=='string')continue;
    const key=fieldIdentity(row.name),seq=Array.isArray(row.values)?row.values:null,old=values.get(key);
    values.set(key,values.has(key)&&(!old||!seq||old.length!==seq.length||old.some((n,idx)=>n!==seq[idx]))?null:seq);
   }
  }
  const calculations=new Map();
  if(spell.mSpellCalculations&&typeof spell.mSpellCalculations==='object'){
   const cKeys=Object.keys(spell.mSpellCalculations);
   for(let i=0;i<cKeys.length;i++){
    const ck=cKeys[i];
    calculations.set(ck.toLowerCase(),spell.mSpellCalculations[ck]);
   }
  }
  const unresolved=new Set();
  function named(name,factor=1){
   const seq=values.get(fieldIdentity(name));
   if(!seq?.length)return null;
   if(seq.length===1)return Number.isFinite(seq[0])?formatNumber(seq[0]*factor):null;
   const formatted=new Array(seq.length);
   let first=null,last=null,varies=false;
   for(let i=0;i<seq.length;i++){
    const v=seq[i];
    if(!Number.isFinite(v))return null;
    const f=formatNumber(v*factor);
    if(f===null)return null;
    formatted[i]=f;
    if(i===0){first=f;last=f;}
    else if(f!==last){varies=true;last=f;}
   }
   if(!varies)return first;
   const unique=[...new Set(formatted)];
   return unique.length===1?unique[0]:`${unique[0]}–${unique.at(-1)}（随等级）`;
  }
  function calculation(name,externalPercent=false){
   const reviewed=reviewedKiwiCalculation(record,source,rootObj,name);if(reviewed!==undefined)return reviewed;
   const calc=calculations.get(name.toLowerCase())||calculations.get(fieldHash(name));
   if(!Array.isArray(calc?.mFormulaParts)||!calc.mFormulaParts.length||calc.mFormulaParts.length>16)return null;
   if(calc.__type&&calc.__type!=='GameCalculation'&&calc.__type!=='{e9a3c91d}')return null;
   const namedScalar=n=>{const seq=values.get(fieldIdentity(n));if(!seq?.length)return null;const s0=seq[0];if(!Number.isFinite(s0))return null;for(let i=1;i<seq.length;i++)if(seq[i]!==s0)return null;return s0;};
   const scalar=part=>part?.__type==='NumberCalculationPart'?Number.isFinite(part.mNumber===undefined?0:part.mNumber)?part.mNumber===undefined?0:part.mNumber:null:part?.__type==='NamedDataValueCalculationPart'?namedScalar(part.mDataValue):null;
   const multiplier=calc.mMultiplier===undefined?1:scalar(calc.mMultiplier),ranged=calc.mRangedMultiplier===undefined?1:scalar(calc.mRangedMultiplier);
   if(multiplier===null||ranged===null)return null;
   if(calc.__type&&calc.__type!=='GameCalculation'&&calc.mMultiplier!==undefined)return null;
   const percent=calc.mDisplayAsPercent===true,percentUnit=percent||externalPercent;
   // Precision describes the final displayed numeric result, after every
   // multiplier and unit conversion. It must not round symbolic coefficients.
   // Support a bounded decimal range; unsupported metadata stays unresolved.
   const formatResult=n=>calc.mPrecision===undefined?formatNumber(n):Number.isFinite(n)&&Number.isInteger(calc.mPrecision)&&calc.mPrecision>=0&&calc.mPrecision<=6?String(Number(n.toFixed(calc.mPrecision))):null;
   function renderCalculation(scale){
    const factor=scale*(percent?100:1);if(!Number.isFinite(factor))return null;
    const fParts=calc.mFormulaParts,fLen=fParts.length;
    let numericSum=0,allNumeric=true;
    for(let i=0;i<fLen;i++){
     const s=scalar(fParts[i]);
     if(s===null){allNumeric=false;break;}
     numericSum+=s;
    }
    if(allNumeric){const value=formatResult(numericSum*factor);return value===null?null:value+(percentUnit?'%':'');}
    // Kiwi also uses this existing melee/ranged wrapper for additive level
    // and stat terms. Accept only its exact affine shape; counters, unknown
    // modifiers and nested expressions must remain unresolved.
    const fields=(row,keys)=>row&&typeof row==='object'&&!Array.isArray(row)&&Object.keys(row).every(key=>keys.includes(key));
    const rangedAffine=spell.DataValuesModeOverride===undefined&&calc.__type==='{e9a3c91d}'&&fields(calc,['__type','mFormulaParts','mRangedMultiplier'])&&fields(calc.mRangedMultiplier,['__type','mNumber'])&&calc.mRangedMultiplier.__type==='NumberCalculationPart'&&Number.isFinite(calc.mRangedMultiplier.mNumber)&&calc.mRangedMultiplier.mNumber>=0&&calc.mRangedMultiplier.mNumber<=1&&fParts.every(part=>{
     const keys=RANGED_PART_KEYS[part?.__type];
     return !!keys&&fields(part,keys);
    });
    if(calc.__type&&calc.__type!=='GameCalculation'&&!rangedAffine)return null;
    let hasStat=false;
    const parts=new Array(fLen);
    for(let i=0;i<fLen;i++){
     const part=fParts[i];
     let rendered=null;
     if(part.__type==='ByCharLevelInterpolationCalculationPart'){
      if(Number.isFinite(part.mStartValue)&&Number.isFinite(part.mEndValue)){
       const start=formatNumber(part.mStartValue*factor),end=formatNumber(part.mEndValue*factor);
       if(start!==null&&end!==null)rendered=`${start}–${end}（随等级）`;
      }
     }else if(part.__type==='ByCharLevelBreakpointsCalculationPart'){
      // Only additive, stepwise breakpoints have a static interpretation here.
      // Slopes and other modifiers stay unknown; these are not live hero levels.
      if(!Object.keys(part).some(k=>k!=='__type'&&k!=='mLevel1Value'&&k!=='mBreakpoints')&&Number.isFinite(part.mLevel1Value)&&Array.isArray(part.mBreakpoints)&&part.mBreakpoints.length>0&&part.mBreakpoints.length<=32){
       let value=part.mLevel1Value,level=1,ok=true;
       const levels=[1],amounts=[formatNumber(value*factor)];
       for(const point of part.mBreakpoints){
        if(point?.__type!=='Breakpoint'||Object.keys(point).some(k=>k!=='__type'&&k!=='mLevel'&&k!=='mAdditionalBonusAtThisLevel')||!Number.isInteger(point.mLevel)||point.mLevel<=level||point.mLevel>255||!Number.isFinite(point.mAdditionalBonusAtThisLevel)){ok=false;break;}
        level=point.mLevel;value+=point.mAdditionalBonusAtThisLevel;levels.push(level);amounts.push(formatNumber(value*factor));
       }
       if(ok&&!amounts.some(n=>n===null))rendered=`${amounts.join('/')}（${levels.join('/')}级起）`;
      }
     }else if(part.__type==='NumberCalculationPart'){
      const n=scalar(part);if(n!==null)rendered=formatNumber(n*factor);
     }else if(part.__type==='NamedDataValueCalculationPart'){
      rendered=named(part.mDataValue,factor);
     }else if(part.__type==='StatByNamedDataValueCalculationPart'||part.__type==='StatByCoefficientCalculationPart'){
      // Current BIN parts and official explanations distinguish total/bonus AD
      // armor and magic resistance (stats 2/1/6). AP defaults to 0; health is stat12. Other
      // stats/formulas and unreviewed modifiers cannot borrow a coefficient.
      const extraKey=part.__type==='StatByNamedDataValueCalculationPart'?'mDataValue':'mCoefficient';
      if(!Object.keys(part).some(key=>key!=='__type'&&key!=='mStat'&&key!=='mStatFormula'&&key!==extraKey)){
       const stat=part.mStat===undefined?0:part.mStat,formula=part.mStatFormula===undefined?0:part.mStatFormula;
       const label=stat===0&&formula===0?'法术强度':(stat===1||stat===2||stat===6)&&(formula===0||formula===2)?((formula===0?'总':'额外')+(stat===1?'护甲':stat===2?'攻击力':'魔抗')):stat===12&&formula===0?'最大生命值':stat===12&&formula===2?'额外生命值':null;
       const coefficient=part.__type==='StatByNamedDataValueCalculationPart'?namedScalar(part.mDataValue):part.mCoefficient;
       if(label&&Number.isFinite(coefficient)){
        const value=formatNumber(coefficient*factor*(percentUnit?1:100));
        if(value!==null){hasStat=true;rendered=value+(percentUnit?'×':'%')+label;}
       }
      }
     }
     if(rendered===null)return null;
     parts[i]=rendered;
    }
    const text=parts.join(' + ').replace(PLUS_MINUS_RE,' - ');
    return percentUnit?(hasStat?`（${text}）%`:text+'%'):text;
   }
   const base=renderCalculation(multiplier);if(base===null)return null;
   if(calc.mRangedMultiplier===undefined)return base;
   const distant=renderCalculation(multiplier*ranged);return distant===null?null:`近战 ${base} / 远程 ${distant}`;
  }
  function render(input,full=false){
   let s=String(input||'');
   for(let depth=0;depth<6&&s.includes('{{');depth++)s=s.replace(MUSTACHE_RE,(_,key)=>{const value=lookup(key.trim().toLowerCase());if(value)return value;unresolved.add(key);return '〔效果详见游戏〕';});
   if(s.includes('@')){
    s=s.replace(AT_TOKEN_RE,(token,expr,offset,str)=>{
     if(full&&COUNTER_EXPR_RE.test(expr)){unresolved.add(expr);return '〔动态数值〕';}
     if(expr==='SpellName'){
      const slot=SPELL_SLOTS[a.key];
      if(slot)return slot;unresolved.add(expr);return '适用技能';
     }
     const match=CALC_EXPR_RE.exec(expr);
     const hasCalculation=match&&(calculations.has(match[1].toLowerCase())||calculations.has(fieldHash(match[1])));
     const nextCode=str.charCodeAt(offset+token.length),trailingPercent=nextCode===37||nextCode===65285;
     const value=match?(!match[2]&&hasCalculation?calculation(match[1],trailingPercent):named(match[1],match[2]?Number(match[2]):1)):null;
     // Some current templates include the percent sign after a calculation
     // that already declares its display unit. Preserve one unit at that
     // boundary without changing literal text or multiplying the value again.
     if(value!==null)return value.endsWith('%')&&trailingPercent?value.slice(0,-1):value;
     unresolved.add(expr);return '〔动态数值〕';
    });
   }
   if(s.includes('<'))s=s.replace(BR_TAG_RE,'\n').replace(ANY_TAG_RE,'');
   if(s.includes('%i:')||s.includes('%I:'))s=s.replace(GOLD_ICON_RE,'金币').replace(ANY_ICON_RE,'');
   if(s.includes('&'))s=s.replace(NBSP_RE,' ').replace(AMP_RE,'&');
   return s.replace(MULTI_NL_RE,'\n\n').trim();
  }
  const raw=lookup(String(source.DescriptionTra||source.AugmentTooltipTra).toLowerCase());
  const description=render(raw);
  const descriptionStatus=description?(unresolved.size?'partial':'complete'):'missing',summaryUnresolved=[...unresolved];
  // The short summary and full tooltip have separate completeness. In-game
  // counters or hero-specific slots in the latter must not renew the former's
  // reviewed effect, nor conceal available static coefficients.
  unresolved.clear();const tooltipRaw=source.AugmentTooltipTra&&lookup(String(source.AugmentTooltipTra).toLowerCase()),detail=tooltipRaw?render(tooltipRaw,true):'';
  const tooltip=detail?{revision:1,description:detail,status:unresolved.size?'partial':'complete',unresolved:[...unresolved],sourceKey:source.AugmentTooltipTra}:null;
  const effectSourceHash=description&&detail&&rootObj?.mSpell?createHash('sha256').update(canonicalJSON({augment:source,spell})).digest('hex'):null;
  return {...record,description,descriptionStatus,
   // This client catalogue flag is not champion/round offer eligibility.
   catalogEnabled:source.Enabled!==false,
   unresolved:summaryUnresolved,sourceKey:source.DescriptionTra,
   ...(tooltip?{tooltip}:{}),
   ...(effectSourceHash?{tooltipParserRevision:AUGMENT_TOOLTIP_PARSER_REVISION,effectSourceHash,tooltipCounterBasis:buildAugmentCounterBasis({...record,tooltip},spell,effectSourceHash)}:{}),
   // Useful for browsing categories, not for predicting strength.
   tags:source.AugmentDisplayTags||[],};
 });
}
