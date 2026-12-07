import {decodeHydration,resolveReferences} from './source-parser.mjs';
import {validHexPoolRecord,validHexAugmentStats} from '../src/core/hex-pool-evidence.mjs';

const origin='https://mayhemmeta.com';
const rarities=new Set(['Silver','Gold','Prismatic']);
function parsePct(value){
 if(typeof value!=='number'&&(typeof value!=='string'||!value.trim()))return null;
 const n=Number(value);
 return Number.isFinite(n)&&n>=0&&n<=100?Math.round(n*100)/100:null;
}
function extractMayhemTable(html,{patch,slug}){
 if(!/^[a-z0-9-]{1,50}$/.test(slug)||!/^\d{2}\.\d{1,2}$/.test(patch))throw Error('英雄或补丁格式不正确');
 const canonical=String(html).match(/<link rel="canonical" href="([^"]+)"/)?.[1],title=String(html).match(/<title>(.*?)<\/title>/)?.[1];
 if(canonical!==origin+'/champions/'+slug||!title?.includes('Build '+patch+' '))throw Error('英雄池来源的英雄或补丁不匹配');
 const {nodes}=decodeHydration(html),tables=nodes.filter(n=>!Array.isArray(n)&&n.title==='All Augments'&&Array.isArray(n.rows));
 if(tables.length!==1||!Array.isArray(tables[0].extraFilter?.rows))throw Error('英雄强化记录格式已变化');
 const raw=[...tables[0].rows,...tables[0].extraFilter.rows];if(!raw.length||raw.length>400)throw Error('英雄强化记录数量异常');
 return {canonical,raw};
}
export function parseHexPoolPage(html,{champion,patch,slug,clock=Date.now}={}){
 const {canonical,raw}=extractMayhemTable(html,{patch,slug}),seen=new Set();
 const rows=raw.map(r=>{
  if(!Number.isSafeInteger(r.id)||r.id<=0||r.id>100000||seen.has(r.id)||!Number.isSafeInteger(r.games)||r.games<0||r.games>1e9||r.withheld!==undefined&&typeof r.withheld!=='boolean')throw Error('英雄强化记录缺失或重复');
  seen.add(r.id);return {id:r.id,games:r.games,withheld:r.withheld===true};
 });
 // These are selected-augment game counts, not offers, bans or round pools.
 // No individual games, identities, win rates or pick probabilities are saved.
 const record={champion,patch,source:'Mayhem:Meta',sourceUrl:canonical+'?patch='+patch,fetchedAt:new Date(clock()).toISOString(),kind:'selected-game-counts',rows};
 if(!validHexPoolRecord(record,champion,patch))throw Error('英雄强化记录身份不匹配');return record;
}
function parseMayhemCombos(html){
 const text=String(html||''),seen=new Map();
 for(const heading of ['Popular Combos','Best Combos']){
  const start=text.indexOf(heading);
  if(start<0)continue;
  const end=text.indexOf('</section>',start);
  const section=end>start?text.slice(start,end):text.slice(start,start+30000);
  for(const tr of section.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)){
   const ids=[...new Set([...tr[1].matchAll(/\/augments\/(\d+)/g)].map(m=>Number(m[1])).filter(id=>Number.isSafeInteger(id)&&id>0&&id<=100000))];
   if(ids.length!==2)continue;
   const plain=tr[1].replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim();
   const match=plain.match(/(\d+(?:\.\d+)?)\s*%\s+(\d+(?:\.\d+)?)\s*%\s*\(\s*([+-])\s*(\d+(?:\.\d+)?)\s*\)/);
   if(!match)continue;
   const [a,b]=ids[0]<ids[1]?ids:[ids[1],ids[0]];
   const pickRate=parsePct(match[1]),winRate=parsePct(match[2]);
   const deltaVal=Number(match[4]);
   if(pickRate===null||winRate===null||!Number.isFinite(deltaVal)||deltaVal>100)continue;
   const delta=Math.round((match[3]==='-'?-1:1)*deltaVal*100)/100;
   const key=`${a}:${b}`;
   if(!seen.has(key))seen.set(key,{a,b,winRate,delta,pickRate});
   if(seen.size>=40)break;
  }
 }
 return [...seen.values()];
}
export function parseHexAugmentStats(html,{champion,patch,slug,clock=Date.now}={}){
 const {canonical,raw}=extractMayhemTable(html,{patch,slug}),seen=new Set(),rows=[];
 for(const r of raw){
  if(!Number.isSafeInteger(r.id)||r.id<=0||r.id>100000||seen.has(r.id)||!Number.isSafeInteger(r.games)||r.games<0||r.games>1e9)continue;
  const rarity=rarities.has(r.rarity)?r.rarity:Array.isArray(r.tags)?r.tags.find(t=>rarities.has(t)):null;
  const pickRate=parsePct(r.pick_rate);
  if(!rarity||pickRate===null)continue;
  const winRate=r.games>0?parsePct(r.win_rate):null;
  const baselineWinRate=r.games>0?parsePct(r.baseline_win_rate):null;
  if(r.games>0&&(winRate===null||baselineWinRate===null))continue;
  seen.add(r.id);
  rows.push({id:r.id,games:r.games,winRate,baselineWinRate,pickRate,rarity,withheld:r.withheld===true});
 }
 if(!rows.length)return null;
 const combos=parseMayhemCombos(html);
 const record={schema:1,champion,patch,source:'Mayhem:Meta',sourceUrl:canonical+'?patch='+patch,fetchedAt:new Date(clock()).toISOString(),rows,...(combos.length?{combos}:{})};
 return validHexAugmentStats(record,champion,patch);
}
export async function fetchHexPoolIndex({patch,fetcher=fetch}={}){
 if(patch!==undefined&&!/^\d{2}\.\d{1,2}$/.test(patch))throw Error('英雄来源补丁格式不正确');
 const response=await fetcher(origin+'/',{redirect:'error',signal:AbortSignal.timeout(25000)});if(!response.ok)throw Error('英雄来源索引暂不可用');
 const html=await response.text();if(html.length>4_000_000)throw Error('英雄索引过大');
 const {nodes,refs}=decodeHydration(html);
 if(patch!==undefined){
  // The site silently returns its default patch for unavailable requests.
  // Inspect its explicit availability summary before querying every hero;
  // exact per-hero patch checks remain mandatory when the summary is absent.
  const configs=nodes.filter(n=>!Array.isArray(n)&&Object.hasOwn(n,'servablePatches')).map(n=>({defaultPatch:resolveReferences(n.defaultPatch,refs),patches:resolveReferences(n.servablePatches,refs)}));
  for(const row of configs)if(!/^\d{2}\.\d{1,2}$/.test(row.defaultPatch)||!Array.isArray(row.patches)||!row.patches.length||row.patches.length>32||row.patches.some(p=>typeof p!=='string'||!/^\d{2}\.\d{1,2}$/.test(p))||new Set(row.patches).size!==row.patches.length||!row.patches.includes(row.defaultPatch))throw Error('英雄来源补丁索引已变化');
  if(new Set(configs.map(row=>JSON.stringify([row.defaultPatch,...row.patches.toSorted()]))).size>1)throw Error('英雄来源补丁索引不一致');
  if(configs.length&&!configs[0].patches.includes(patch))throw Object.assign(Error('英雄强化来源尚未提供 '+patch+'，保留已有记录'),{code:'SOURCE_PATCH_UNAVAILABLE'});
 }
 const index=nodes.find(n=>Array.isArray(n)&&n.length>100&&n.length<=400&&n.every(r=>r&&Number.isSafeInteger(r.champion_id)&&r.champion_id>0&&/^[a-z0-9-]{1,50}$/.test(r.slug)));
 if(!index||new Set(index.map(r=>r.champion_id)).size!==index.length||new Set(index.map(r=>r.slug)).size!==index.length)throw Error('英雄来源索引已变化');
 return new Map(index.map(r=>[r.champion_id,r.slug]));
}
export async function fetchHexPoolEvidence(champion,{patch,slug,fetcher=fetch,clock=Date.now}){
 const url=origin+'/champions/'+encodeURIComponent(slug)+'?patch='+encodeURIComponent(patch),response=await fetcher(url,{redirect:'error',signal:AbortSignal.timeout(25000)});
 if(!response.ok)throw Error('英雄强化记录来源暂不可用');
 const html=await response.text();if(html.length>4_000_000)throw Error('英雄强化记录响应过大');
 return parseHexPoolPage(html,{champion:champion.id,patch,slug,clock});
}
export function parseHexItemStats(html,{champion,patch,slug,clock=Date.now}={}){
 if(!/^[a-z0-9-]{1,50}$/.test(slug)||!/^\d{2}\.\d{1,2}$/.test(patch))return null;
 const canonical=String(html).match(/<link rel="canonical" href="([^"]+)"/)?.[1],title=String(html).match(/<title>(.*?)<\/title>/)?.[1];
 if(canonical!==origin+'/champions/'+slug||!title?.includes('Build '+patch+' '))return null;
 const {nodes,refs}=decodeHydration(html);
 const container=nodes.find(n=>n&&!Array.isArray(n)&&Array.isArray(n.firstItems)&&Array.isArray(n.builds));
 if(!container)return null;
 const resolved=resolveReferences(container,refs);
 const seenFirst=new Set(),firstItems=[];
 for(const r of resolved.firstItems||[]){
  const id=Number(r?.id),games=Number(r?.games),winRate=parsePct(r?.win_rate),pickRate=parsePct(r?.pick_rate),baselineWinRate=parsePct(r?.baseline_win_rate);
  if(!Number.isSafeInteger(id)||id<=0||id>1000000||seenFirst.has(id)||!Number.isSafeInteger(games)||games<=0||games>1e9||winRate===null||pickRate===null||baselineWinRate===null)continue;
  seenFirst.add(id);
  firstItems.push({id,games,winRate,pickRate,baselineWinRate});
  if(firstItems.length>=5)break;
 }
 const seenBuild=new Set(),coreBuilds=[];
 for(const r of resolved.builds||[]){
  const items=(Array.isArray(r?.items)?r.items:[]).map(item=>Number(item?.id??item)).filter(id=>Number.isSafeInteger(id)&&id>0&&id<=1000000);
  const games=Number(r?.games),winRate=parsePct(r?.win_rate),pickRate=parsePct(r?.pick_rate),baselineWinRate=parsePct(r?.baseline_win_rate);
  if(items.length<2||items.length>3||new Set(items).size!==items.length||!Number.isSafeInteger(games)||games<=0||games>1e9||winRate===null||pickRate===null||baselineWinRate===null)continue;
  const key=items.join('-');
  if(seenBuild.has(key))continue;
  seenBuild.add(key);
  coreBuilds.push({items,games,winRate,pickRate,baselineWinRate});
  if(coreBuilds.length>=6)break;
 }
 if(!firstItems.length&&!coreBuilds.length)return null;
 return {champion,patch,source:'Mayhem:Meta',sourceUrl:canonical+'?patch='+patch,fetchedAt:new Date(clock()).toISOString(),firstItems,coreBuilds};
}
export async function fetchHexPoolBundle(champion,{patch,slug,fetcher=fetch,clock=Date.now}){
 const url=origin+'/champions/'+encodeURIComponent(slug)+'?patch='+encodeURIComponent(patch),response=await fetcher(url,{redirect:'error',signal:AbortSignal.timeout(25000)});
 if(!response.ok)throw Error('英雄强化记录来源暂不可用');
 const html=await response.text();if(html.length>4_000_000)throw Error('英雄强化记录响应过大');
 const poolEvidence=parseHexPoolPage(html,{champion:champion.id,patch,slug,clock});
 const augmentStats=parseHexAugmentStats(html,{champion:champion.id,patch,slug,clock});
 const itemStats=parseHexItemStats(html,{champion:champion.id,patch,slug,clock});
 return {poolEvidence,augmentStats,itemStats};
}
