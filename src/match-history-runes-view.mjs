import {escape as e,gameDescription,portrait} from './ui.mjs';
import {SHARDS} from './core/builds.mjs';
import {championIndex,augmentIndex} from './core/client-dictionary.mjs';
import {historyAsset,historyTextTip} from './match-history-hover.mjs';
const validId=value=>Number.isSafeInteger(value)&&value>0;
const valueText=value=>Number.isFinite(value)?String(value):'未读取';
const SHARD_SLOTS=[['offense','进攻'],['flex','灵活'],['defense','防御']];

const runeLookupCache=new WeakMap();
function getRuneTables(trees){
 if(!Array.isArray(trees))return {lookup:new Map(),treeById:new Map()};
 let cached=runeLookupCache.get(trees);
 if(!cached){
  const lookup=new Map(),treeById=new Map();
  for(let i=0;i<trees.length;i++){
   const t=trees[i];
   treeById.set(t.id,t);
   const slots=t.slots||[];
   for(let j=0;j<slots.length;j++){
    const runes=slots[j].runes||[];
    for(let k=0;k<runes.length;k++)lookup.set(runes[k].id,runes[k]);
   }
  }
  cached={lookup,treeById};
  runeLookupCache.set(trees,cached);
 }
 return cached;
}

export function historyRunesView(data,game){
 const {lookup,treeById}=getRuneTables(data.runes);
 const byKey=Array.isArray(data?.champions)?championIndex(data.champions).byKey:null;
 const augById=Array.isArray(data?.augments)?augmentIndex(data.augments).byId:null;
 const runeDetail=(selection,p,ctx)=>{
  const info=lookup.get(selection.perk),records=[valueText(selection.var1),valueText(selection.var2),valueText(selection.var3)];
  const descriptions=(Array.isArray(info?.endOfGameStatDescriptions)?info.endOfGameStatDescriptions:[]).map(desc=>gameDescription(String(desc).replace(/@eogvar([123])@/g,(_,index)=>records[Number(index)-1])));
  return `<div class="history-rune-description">${historyAsset(data,'rune',selection.perk,ctx)}<div><b>${e(info?.name||'历史符文 '+selection.perk)}</b><p>${e(gameDescription(info?.shortDesc||info?.longDesc||''))}</p>${descriptions.map(desc=>`<p>${e(desc)}</p>`).join('')}<small>本局记录 ${records.map(e).join(' / ')}</small></div></div>`;
 };
 return game.participants.map(p=>{
  const ctx={participant:p,game};
  const champion=byKey?byKey.get(Number(p.champion)):(data.champions||[]).find(c=>Number(c.key)===p.champion);
  const styles=Array.isArray(p.styles)?p.styles:[],augments=(p.augments||[]).filter(validId);
  const selections=[],seenPerks=new Set();
  for(let i=0;i<styles.length;i++){
   const sels=styles[i].selections||[];
   for(let j=0;j<sels.length;j++){
    const r=sels[j];
    if(validId(r.perk)){selections.push(r);seenPerks.add(r.perk);}
   }
  }
  const fallback=(p.runes||[]).filter(id=>validId(id)&&!seenPerks.has(id));
  const styleViews=styles.map((style,index)=>{
   const tree=treeById.get(style.style),name=tree?.name||(validId(style.style)?'历史符文系 '+style.style:'符文系未读取'),recorded=(style.selections||[]).filter(r=>validId(r.perk));
   return `<div class="history-rune-detail"><h4>${index===0?'主系':'副系'} · ${e(name)}${validId(style.style)?'（'+style.style+'）':''}</h4>${recorded.map(selection=>runeDetail(selection,p,ctx)).join('')}${!recorded.length?'<small>本系符文选择未读取</small>':''}</div>`;
  }).join('');
  return `<section class="history-runes" data-runes-participant-id="${e(p.id)}"><div class="history-player">${champion?portrait(champion):''}<strong>${e(p.name||'玩家')}</strong></div><div>${styleViews}${fallback.map(perk=>runeDetail({perk},p,ctx)).join('')}${!styles.length?'<p>主系 / 副系：未读取</p>':''}<div class="history-rune-detail"><h4>属性碎片</h4><dl class="history-metrics">${SHARD_SLOTS.map(([key,label])=>{
   const id=p.statPerks?.[key],info=lookup.get(id);
   return `<div><dt>${label}</dt><dd ${validId(id)?historyTextTip(info?.name||SHARDS[id]||'历史属性碎片',`${info?.shortDesc||'当前离线资料未收录此碎片。'}\n属性碎片没有逐局记录。`):''}>${validId(id)?`${e(info?.name||SHARDS[id]||'历史属性碎片')} · ${id}${info?.shortDesc?'<p>'+e(gameDescription(info.shortDesc))+'</p>':''}`:'未读取'}</dd></div>`;
  }).join('')}</dl></div>${augments.length?`<div class="history-rune-detail"><h4>本局强化</h4>${augments.map((id,index)=>{const a=augById?augById.get(id):(data.augments||[]).find(v=>v.id===id);return `<div class="history-rune-description">${historyAsset(data,'augment',id,ctx)}<div><b>${index+1}. ${e(a?.name||'历史强化 '+id)}</b><p>${e(gameDescription(a?.description||'当前资料未收录此强化'))}</p><small>强化 ID ${id}</small></div></div>`;}).join('')}</div>`:''}${!selections.length&&!fallback.length&&!augments.length?'<small>未读取到符文或强化</small>':''}<small>说明使用随程序提供的当前资料${data.version?'（'+e(data.version)+'）':''}；本局版本${game.version?' '+e(game.version):'未读取'}，历史版本的效果可能不同。本局记录仅显示数据源返回的数值。</small></div></section>`;
 }).join('');
}
