export const AUGMENT_COUNTER_BASIS_REVISION=1;
const HASH_ID_RE=/^\{[a-f0-9]{8}\}$/i;
const COUNTER_TOKEN_RE=/^[A-Za-z_][A-Za-z0-9_.]{0,63}$/;
const COUNTER_F_RE=/^f\d+(?:\.\d+)?$/i;
const BUFF_ID_RE=/^(?:\{[a-f0-9]{8}\}|[A-Za-z_][A-Za-z0-9_]{0,127})$/i;
const SHA256_HEX_RE=/^[a-f0-9]{64}$/;
const FP16_HEX_RE=/^[a-f0-9]{16}$/;
const fieldHashCache=new Map();
const fieldIdentityCache=new Map();

export function fieldHash(name){
 if(typeof name==='string'){
  const cached=fieldHashCache.get(name);
  if(cached!==undefined)return cached;
 }
 const s=String(name).toLowerCase();
 let h=2166136261;
 for(let i=0;i<s.length;i++){
  const c=s.charCodeAt(i);
  if(c>=0xd800&&c<=0xdbff){
   const next=s.charCodeAt(i+1);
   if(next>=0xdc00&&next<=0xdfff)i++;
  }
  h=Math.imul(h^c,16777619);
 }
 const out=`{${(h>>>0).toString(16).padStart(8,'0')}}`;
 if(typeof name==='string'&&name.length<=128&&fieldHashCache.size<8192)fieldHashCache.set(name,out);
 return out;
}

export const fieldIdentity=name=>{
 if(typeof name==='string'){
  const cached=fieldIdentityCache.get(name);
  if(cached!==undefined)return cached;
  const out=HASH_ID_RE.test(name)?name.toLowerCase():fieldHash(name);
  if(name.length<=128&&fieldIdentityCache.size<8192)fieldIdentityCache.set(name,out);
  return out;
 }
 return HASH_ID_RE.test(name)?name.toLowerCase():fieldHash(name);
};

const object=v=>v&&typeof v==='object'&&!Array.isArray(v),keys=(v,want)=>object(v)&&Object.keys(v).sort().join('|')===want;
const scalar=n=>Number.isFinite(n)&&Math.abs(n)<=1e9;
export const counterToken=token=>typeof token==='string'&&COUNTER_TOKEN_RE.test(token)&&!COUNTER_F_RE.test(token);
export const buffIdentity=buff=>typeof buff==='string'&&BUFF_ID_RE.test(buff);

// A source classification, not a player value or an approval of a strategy.
export function validAugmentCounterBasis(augment){
 const basis=augment?.tooltipCounterBasis;
 if(!keys(basis,'augmentKey|effectSourceHash|entries|mode|revision')||basis.revision!==AUGMENT_COUNTER_BASIS_REVISION||basis.mode!=='Kiwi'||basis.augmentKey!==augment.key||typeof basis.augmentKey!=='string'||!basis.augmentKey||basis.augmentKey.length>128||!SHA256_HEX_RE.test(basis.effectSourceHash||'')||basis.effectSourceHash!==augment.effectSourceHash||!Array.isArray(basis.entries)||basis.entries.length>16||!Array.isArray(augment.tooltip?.unresolved))return false;
 const identities=new Set();
 return basis.entries.every(entry=>{
  if(!keys(entry,'calculationHash|calculationKey|constant|kind|terms|token')||!counterToken(entry.token)||!augment.tooltip.unresolved.includes(entry.token)||entry.calculationKey!==fieldIdentity(entry.token)||identities.has(entry.calculationKey)||entry.kind!=='linear-buff-counter'||!scalar(entry.constant)||!FP16_HEX_RE.test(entry.calculationHash||'')||!Array.isArray(entry.terms)||entry.terms.length!==1)return false;
  identities.add(entry.calculationKey);return entry.terms.every(term=>keys(term,'buff|coefficient')&&buffIdentity(term.buff)&&scalar(term.coefficient));
 });
}
