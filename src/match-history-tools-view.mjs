import {escape as e,button,portrait,formatNumber} from './ui.mjs';
import {RANK_TIER_SHORT} from './core/rank-display.mjs';
import {championIndex} from './core/client-dictionary.mjs';

export function matchHistoryToolsView(tab,{streamer=false,note='',data=null,masteryQuery=tab.masteryQuery||''}={}){
 if(streamer){tab=privateHistoryToolbarTab(tab);masteryQuery='';}
 const fields=(name,label,type='number',value='',extra='')=>`<label>${label}<input type="${type}" data-history-tool="${name}" value="${e(value)}" ${extra}></label>`;
 return `<section class="history-tools"><details data-disclosure-key="history-tools"><summary>查询工具与玩家资料</summary><div class="history-tools-grid"><div><h3>按条件收集战绩</h3><p class="muted">逐页查找指定英雄或分路，最多扫描 500 局。</p><div class="history-chart-controls">${fields('collect-champion','英雄 ID','number',tab.filter?.champion??'','min="1" max="10000"')}${fields('collect-position','分路','text',tab.filter?.position??'','placeholder="TOP / JUNGLE / MIDDLE / BOTTOM / UTILITY" maxlength="16"')}${fields('collect-count','目标样本数','number',50,'min="1" max="500"')}</div>${button('history-collect-filtered','开始收集','','small',tab.loading?'disabled':'')}${button('history-analysis-details',tab.analysisLoading?'正在读取时间线…':'补齐最近 20 局深度分析','','small quiet',tab.loading||tab.analysisLoading?'disabled':'')}<small>深度分析仅使用数据源实际返回的历史事件，不显示当前局隐藏信息。</small>${tab.analysisError?`<p class="history-error">${e(tab.analysisError)}</p>`:''}</div><div><h3>本次运行备注</h3><label>仅保存在本机当前运行内存<input data-history-tool="note" maxlength="200" value="${e(streamer?'':note)}" ${streamer?'disabled':''}></label>${button('history-note-save','保存备注','','small',streamer?'disabled':'')}${button('history-copy-id','复制游戏 ID','copy','small quiet',streamer?'disabled':'')}<label class="history-checkbox"><input type="checkbox" data-history-tool="streamer" ${streamer?'checked':''}>隐私展示（隐藏玩家名字）</label></div></div>${privacyView(tab.page?.player?.privacy)}<details data-disclosure-key="history-profile-extra"><summary>排位详情、熟练度与主页</summary>${profileDetails(tab.profile,data,masteryQuery,streamer)}</details><details data-disclosure-key="history-challenges"><summary>挑战成就</summary>${button('history-challenges',tab.challengesLoading?'读取中…':'读取挑战成就','','small',tab.challengesLoading?'disabled':'')}${tab.challengesError?`<p class="history-error">${e(tab.challengesError)}</p>`:''}${challengesView(tab.challenges,streamer)}</details></details></section>`;
}

const num=value=>Number.isFinite(value)?formatNumber(value):'未读取';
const TIER_MAP={...RANK_TIER_SHORT,NONE:'无',NA:'未定级'};
const NO_DIV_TIERS=new Set(['MASTER','GRANDMASTER','CHALLENGER','NONE','NA','UNRANKED']);
const VALID_DIVS=new Set(['I','II','III','IV','V']);
const QUEUE_MAP={RANKED_SOLO_5x5:'单双排',RANKED_FLEX_SR:'灵活组排',RANKED_TEAM_5x5:'战队排位',RANKED_TEAM_3x3:'战队排位（3 对 3）',RANKED_FLEX_TT:'灵活组排（扭曲丛林）',RANKED_TFT:'云顶之弈排位',RANKED_TFT_DOUBLE_UP:'云顶之弈双人作战',RANKED_TFT_PAIRS:'云顶之弈双人作战',RANKED_TFT_TURBO:'云顶之弈狂暴模式',RANKED_CHERRY:'斗魂竞技场',CHERRY:'斗魂竞技场'};
const CATEGORY_MAP={COLLECTION:'收藏',IMAGINATION:'奇思妙想',EXPERTISE:'专精',TEAMWORK:'团队合作与战略',VETERANCY:'经验',LEGACY:'传承',NONE:'无'};
const tier=value=>TIER_MAP[value]||value||'未读取';
const rank=(value,division)=>`${tier(value)}${!NO_DIV_TIERS.has(value)&&VALID_DIVS.has(division)?' '+division:''}`;
const queue=value=>QUEUE_MAP[value]||value||'队列未读取';
const category=value=>CATEGORY_MAP[value]||value||'未读取';
const percent=value=>Number.isFinite(value)&&value>=0&&value<=1?(value*100).toFixed(2)+'%':'未读取';

const playedDateCache=new Map();
const played=value=>{
 if(!Number.isFinite(value)||value<=0)return '未读取';
 let cached=playedDateCache.get(value);
 if(cached!==undefined)return cached;
 const date=new Date(value);
 cached=Number.isFinite(date.getTime())?date.toLocaleDateString('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit'}):'未读取';
 if(playedDateCache.size<2048)playedDateCache.set(value,cached);
 return cached;
};

function privacyView(privacy){return privacy==='PUBLIC'?'<p class="history-notice">玩家主页：公开（PUBLIC）</p>':privacy==='PRIVATE'?'<p class="history-notice" role="status">玩家主页：私密（PRIVATE）。部分战绩或资料可能受限，请以数据源实际返回为准。</p>':'<p class="muted">玩家主页隐私状态未读取</p>';}

const masteryHaystackCache=new WeakMap();
function getMasteryHaystack(championObj,championId){
 if(!championObj)return String(championId??'').normalize('NFKC').toLocaleLowerCase('zh-CN');
 let cached=masteryHaystackCache.get(championObj);
 if(!cached||cached.name!==championObj.name||cached.title!==championObj.title||cached.id!==championObj.id||cached.aliases!==championObj.aliases){
  const parts=[championId,championObj.name,championObj.title,championObj.id,...(championObj.aliases||[])];
  cached={
   name:championObj.name,title:championObj.title,id:championObj.id,aliases:championObj.aliases,
   text:parts.map(v=>String(v??'').normalize('NFKC').toLocaleLowerCase('zh-CN')).join('\n'),
  };
  masteryHaystackCache.set(championObj,cached);
 }
 return cached.text;
}

function resolveHeroLookup(data){
 if(Array.isArray(data?.champions)){
  const byKey=championIndex(data.champions).byKey;
  return id=>byKey.get(Number(id));
 }
 const list=Object.values(data?.champions||{});
 const map=new Map();
 for(let i=0;i<list.length;i++){
  const c=list[i],k=Number(c?.key??c?.id);
  if(!map.has(k))map.set(k,c);
 }
 return id=>map.get(Number(id));
}

function profileDetails(profile,data,query,streamer){
 if(!profile)return '<p>资料尚未读取</p>';
 const hero=resolveHeroLookup(data);
 const all=(profile.mastery||[]).slice().sort((a,b)=>(b.points??-1)-(a.points??-1)),pattern=String(query).normalize('NFKC').trim().toLocaleLowerCase('zh-CN');
 const rows=pattern?all.filter(m=>getMasteryHaystack(hero(m.champion),m.champion).includes(pattern)):all;
 return `${profile.notice?`<p class="history-notice">${e(profile.notice)}</p>`:''}<div class="history-table-scroll"><table><thead><tr><th>队列</th><th>当前段位</th><th>胜 / 负</th><th>本赛季最高</th><th>上赛季结束 / 最高</th></tr></thead><tbody>${(profile.ranked||[]).map(q=>`<tr><td>${e(queue(q.queue))}</td><td>${e(rank(q.tier,q.division))} · ${num(q.lp)} LP${q.provisional===true?`<small>定位赛剩余 ${num(q.provisionalRemaining)} / ${num(q.provisionalThreshold)} 局</small>`:''}${Number.isFinite(q.rating)&&q.rating>0?`<small>积分 ${num(q.rating)}</small>`:''}</td><td>${num(q.wins)} / ${num(q.losses)}</td><td>${e(rank(q.peak,q.peakDivision))}</td><td>${e(rank(q.previousTier,q.previousDivision))}<small>最高 ${e(rank(q.previousPeak,q.previousPeakDivision))}</small></td></tr>`).join('')||'<tr><td colspan="5">没有读取到排位资料</td></tr>'}</tbody></table></div><h3>英雄熟练度</h3><p>总分 ${num(profile.masteryTotals?.score)} · 总点数 ${num(profile.masteryTotals?.points)} · 等级合计 ${num(profile.masteryTotals?.levels)} · 英雄数 ${num(profile.masteryTotals?.champions)}</p><label>搜索熟练度英雄<input type="search" data-history-tool="mastery-query" maxlength="96" placeholder="英雄名称、称号或 ID" value="${e(query)}" ${streamer?'disabled':''}></label><p class="muted">显示 ${rows.length} / ${all.length} 位英雄</p><div class="history-table-scroll"><table><thead><tr><th>英雄</th><th>等级 / 点数</th><th>升级点数进度</th><th>代币 / 印记</th><th>最高评价 / 赛季里程碑</th><th>最近使用</th></tr></thead><tbody>${rows.map(m=>{const champion=hero(m.champion);return `<tr><td><span class="history-player">${champion?portrait(champion):''}${e(champion?.name||'英雄 '+num(m.champion))}</span></td><td>${num(m.level)} 级<small>${num(m.points)} 点</small></td><td>本级已获 ${num(m.sinceLastLevel)} 点<small>距下一级 ${num(m.untilNextLevel)} 点</small></td><td>${num(m.tokens)} 枚代币<small>升级需要 ${num(m.marksRequired)} 枚印记</small></td><td>${e(m.grade||'未读取')}<small>赛季里程碑 ${num(m.milestone)}</small>${milestoneView(m)}</td><td>${played(m.lastPlay)}</td></tr>`;}).join('')||`<tr><td colspan="6">${all.length?'没有匹配的英雄':'没有读取到英雄熟练度'}</td></tr>`}</tbody></table></div>${profile.cosmetics?`<p>主页背景皮肤 ID ${num(profile.cosmetics.backgroundSkin)} · 纹章 ${e(profile.cosmetics.regalia||'未读取')}</p>`:''}`;
}
function milestoneView(m){const next=m.nextMilestone;return `${m.milestoneGrades?.length?`<small>已获评价 ${m.milestoneGrades.map(e).join(' / ')}</small>`:''}${next?`<small>下一里程碑：${Object.entries(next.requireGrades||{}).map(([grade,count])=>`${e(grade)} × ${num(count)}`).join('、')||'评价要求未读取'} · 奖励 ${num(next.rewardMarks)} 枚印记${next.bonus===true?'（额外奖励）':''}</small>`:''}`;}
function challengesView(value,streamer){
 if(!value)return '<p class="muted">按需从当前大区后台查询，接口不可用时保留错误说明。</p>';
 return `<p>挑战等级 ${e(tier(value.total?.level))} · ${num(value.total?.current)} / ${num(value.total?.max)} 分 · 头衔 ${e(value.title||'未设置')}</p><h3>玩家资产总数</h3><dl class="history-metrics">${(value.assets||[]).map(v=>`<div><dt>${e(v.label)} <small>挑战 ${num(v.id)}</small></dt><dd>${num(v.total)}</dd></div>`).join('')}</dl><div class="history-table-scroll"><table><thead><tr><th>挑战类别</th><th>等级</th><th>分数</th><th>达到该等级的玩家占比</th></tr></thead><tbody>${Object.entries(value.categories||{}).map(([key,v])=>`<tr><td>${e(category(key))}</td><td>${e(tier(v?.level))}</td><td>${num(v?.current)} / ${num(v?.max)}</td><td>${percent(v?.percentile)}</td></tr>`).join('')}</tbody></table></div><p class="muted">玩家占比表示达到该挑战等级的玩家比例；接口按 0–1 返回，显示时乘以 100。未知占比显示“未读取”。${button('link','官方字段说明','link','quiet small','data-url="https://developer.riotgames.com/apis#lol-challenges-v1/GET_getChallengePercentiles"')}</p><div class="history-table-scroll"><table><thead><tr><th>挑战 ID</th><th>类别</th><th>等级</th><th>进度</th><th>下一等级</th><th>达到该等级的玩家占比</th><th>达成日期 / 排名</th></tr></thead><tbody>${(value.challenges||[]).map(v=>`<tr><td>${num(v.id)}</td><td>${e(category(v.category))}</td><td>${e(tier(v.level))}</td><td>${num(v.current)} / ${num(v.threshold)}</td><td>${e(tier(v.next))} · ${num(v.nextThreshold)}</td><td>${percent(v.percentile)}</td><td>${played(v.achieved)}${Number.isFinite(v.position)?(streamer?'<small>已上榜</small>':`<small>排名 ${num(v.position)} · 同等级 ${num(v.playersInLevel)} 人</small>`):''}</td></tr>`).join('')||'<tr><td colspan="7">没有读取到挑战记录</td></tr>'}</tbody></table></div>`;
}
// Filter datalists display their option values as well as labels. Use this copy
// for advancedHistoryFilters in private mode; keep the normal private tab for
// game/player buttons, whose data-puuid is still needed by explicit actions.
export function privateHistoryFilterTab(tab){
 const safe=privateHistoryState({streamer:true,tabs:[tab]}).tabs[0];
 const game=value=>value?{...value,self:value.self?{...value.self,puuid:''}:null,participants:(value.participants||[]).map(player=>({...player,puuid:''}))}:value;
 return {...safe,privacyMasked:true,page:safe.page?{...safe.page,player:safe.page.player?{...safe.page.player,puuid:''}:null,games:(safe.page.games||[]).map(game)}:null};
}
const ENUM_SAFE_KEYS=new Set([
 'result','position','lane','role','mode','queue','queueId','team','side','type','source','category','level','tier','division',
 'peak','peakDivision','previousTier','previousDivision','previousPeak','previousPeakDivision','previousAchievedTier','previousAchievedDivision','ratedTier',
 'privacy','action','field','op','operator','scope','kind','status','puuid','handle','session','server','icon','id','key','champion','championId','platform','region'
]);
const CLEAR_KEYS=new Set(['query','masteryQuery','note']);
const playerNames=['name','summonerName','riotId','gameName','tagLine'];
const NON_PRIMARY_PLAYER_NAMES=new Set(['summonerName','riotId','gameName','tagLine']);
const ERROR_KEY_RE=/error$/i;
const NOTICE_KEY_RE=/notice$/i;

function createHistoryPrivacyCleaner(state){
 const identities=new Map(),labels=new Map();let index=0;
 const identity=(id,name)=>{
  const label=identities.get(id)||identities.get(name)||'玩家 '+(++index);
  if(id)identities.set(id,label);
  if(name){
   identities.set(name,label);
   labels.set(name,label);
   const hashPos=name.indexOf('#');
   const base=hashPos>=0?name.slice(0,hashPos):name;
   if(base&&!labels.has(base))labels.set(base,label);
  }
  return label;
 };
 const player=value=>{
  if(!value)return;
  let first='',hasAny=false;
  for(let i=0;i<playerNames.length;i++){
   const n=value[playerNames[i]];
   if(typeof n==='string'&&n){if(!hasAny){first=n;hasAny=true;}}
  }
  const id=value.puuid||first;
  if(hasAny){
   for(let i=0;i<playerNames.length;i++){
    const n=value[playerNames[i]];
    if(typeof n==='string'&&n)identity(id,n);
   }
  }else if(id){
   identity(id,'');
  }
 };
 const game=value=>{
  if(!value)return;
  player(value.self);
  const parts=value.participants;
  if(parts)for(let i=0;i<parts.length;i++)player(parts[i]);
 };
 const searchResults=state.searchResults;
 if(searchResults)for(let i=0;i<searchResults.length;i++)player(searchResults[i]);
 const tabs=state.tabs;
 if(tabs){
  for(let ti=0;ti<tabs.length;ti++){
   const tab=tabs[ti];
   player(tab.page?.player);
   const games=tab.page?.games;
   if(games)for(let gi=0;gi<games.length;gi++)game(games[gi]);
   const details=tab.details;
   if(details){
    const dKeys=Object.keys(details);
    for(let di=0;di<dKeys.length;di++)game(details[dKeys[di]]?.game);
   }
  }
 }
 // Give identity rules the same display aliases as the players, so evaluating
 // this view copy still filters the same games. No query state is mutated.
 const visited=new WeakSet();
 const prepareFilter=node=>{
  if(!node||typeof node!=='object'||visited.has(node))return;
  visited.add(node);
  if(typeof node.player==='string')identity(node.player,'');
  if(node.field==='player'&&typeof node.value==='string')identity(node.value,'');
  if(Array.isArray(node.children))for(let i=0;i<node.children.length;i++)prepareFilter(node.children[i]);
  if(node.child)prepareFilter(node.child);
 };
 if(tabs){
  for(let ti=0;ti<tabs.length;ti++){
   const tab=tabs[ti];
   const rules=tab.filter?.advanced?.rules;
   if(rules)for(let i=0;i<rules.length;i++)prepareFilter(rules[i]);
   prepareFilter(tab.filter?.advanced?.tree);
   const presets=tab.filterPresets;
   if(presets){
    for(let pi=0;pi<presets.length;pi++){
     const pRules=presets[pi].filter?.advanced?.rules;
     if(pRules)for(let ri=0;ri<pRules.length;ri++)prepareFilter(pRules[ri]);
     prepareFilter(presets[pi].filter?.advanced?.tree);
    }
   }
  }
 }
 const replacements=[...labels].sort((a,b)=>b[0].length-a[0].length),repLen=replacements.length,cache=new WeakMap();
 // 8 KB 2-gram prefix bitset + single-char set to reject strings that cannot contain any player label in O(|s|) with zero false negatives.
 const bigramBits=repLen>0?new Uint32Array(2048):null;
 let singleCharSet=null;
 for(let i=0;i<repLen;i++){
  const lbl=replacements[i][0];
  if(lbl.length===1){(singleCharSet??=new Set()).add(lbl.charCodeAt(0));}
  else if(lbl.length>=2){
   const h=(Math.imul(lbl.charCodeAt(0),31)^lbl.charCodeAt(1))&65535;
   bigramBits[h>>>5]|=1<<(h&31);
  }
 }
 const genericStringCache=new Map();
 function replaceLabels(raw){
  if(!raw||!repLen)return raw;
  const memo=genericStringCache.get(raw);
  if(memo!==undefined)return memo;
  let mayMatch=false;
  const len=raw.length;
  if(singleCharSet){
   for(let i=0;i<len;i++){if(singleCharSet.has(raw.charCodeAt(i))){mayMatch=true;break;}}
  }
  if(!mayMatch&&len>=2){
   let c0=raw.charCodeAt(0);
   for(let i=1;i<len;i++){
    const c1=raw.charCodeAt(i);
    const h=(Math.imul(c0,31)^c1)&65535;
    if((bigramBits[h>>>5]&(1<<(h&31)))!==0){mayMatch=true;break;}
    c0=c1;
   }
  }
  let out=raw;
  if(mayMatch){
   for(let i=0;i<repLen;i++){
    const pair=replacements[i];
    if(out.includes(pair[0]))out=out.replaceAll(pair[0],pair[1]);
   }
  }
  if(genericStringCache.size<4096)genericStringCache.set(raw,out);
  return out;
 }
 function clean(value,key='',parent=null){
  if(typeof value==='string'){
   if(CLEAR_KEYS.has(key))return '';
   if(ENUM_SAFE_KEYS.has(key)||(key==='value'&&ENUM_SAFE_KEYS.has(parent?.field)))return value;
   if(key==='name'){
    if(parent?.filter)return '筛选预设';
    const mapped=identities.get(value);
    if(mapped!==undefined)return mapped;
   }else if(NON_PRIMARY_PLAYER_NAMES.has(key)){
    return value?(identities.get(parent?.puuid)||identities.get(value)||'玩家'):'';
   }else if(key==='player'||(key==='value'&&parent?.field==='player')){
    return identities.get(value)||'玩家';
   }else if(ERROR_KEY_RE.test(key)){
    return value?'读取失败，请检查连接后重试':'';
   }else if(NOTICE_KEY_RE.test(key)){
    return value?'部分资料读取受限，请以实际返回数据为准':'';
   }
   return replaceLabels(value);
  }
  if(!value||typeof value!=='object')return value;
  const cached=cache.get(value);
  if(cached!==undefined)return cached;
  if(Array.isArray(value)){
   const len=value.length;
   if(!len){cache.set(value,value);return value;}
   // Fast pre-scan: scalar number/boolean/null arrays (e.g. items, spells, runes, augments) never contain strings or sub-objects.
   let allNonStringPrimitives=true;
   for(let i=0;i<len;i++){
    const item=value[i];
    if(item!==null&&(typeof item==='string'||typeof item==='object')){allNonStringPrimitives=false;break;}
   }
   if(allNonStringPrimitives){cache.set(value,value);return value;}
   const copy=new Array(len);
   cache.set(value,copy);
   let changed=false;
   for(let i=0;i<len;i++){
    const child=value[i],cleaned=typeof child==='string'?replaceLabels(child):clean(child,'',value);
    copy[i]=cleaned;
    if(cleaned!==child)changed=true;
   }
   if(!changed){cache.set(value,value);return value;}
   return copy;
  }
  const proto=Object.getPrototypeOf(value);
  if(proto!==Object.prototype&&proto!==null)return value;
  // Pure numeric/boolean/null dictionaries (such as publicStats with 195 scalar stats) contain zero strings/objects.
  const keys=Object.keys(value),kLen=keys.length;
  if(!kLen){cache.set(value,value);return value;}
  let allNonStringPrimitives=true;
  for(let i=0;i<kLen;i++){
   const child=value[keys[i]];
   if(child!==null&&(typeof child==='string'||typeof child==='object')){allNonStringPrimitives=false;break;}
  }
  if(allNonStringPrimitives){cache.set(value,value);return value;}
  const copy={};
  cache.set(value,copy);
  let changed=false;
  for(let i=0;i<kLen;i++){
   const childKey=keys[i],child=value[childKey],cleaned=clean(child,childKey,value);
   copy[childKey]=cleaned;
   if(cleaned!==child)changed=true;
  }
  if(!changed){cache.set(value,value);return value;}
  return copy;
 }
 return clean;
}

function privateHistoryToolbarTab(tab){
 // Collect exact player identities/labels across the tab so replacement aliases remain 100% identical,
 // then clean only the toolbar-consumed fields without cloning hundreds of loaded games and details.
 const clean=createHistoryPrivacyCleaner({streamer:true,tabs:[tab]});
 const toolbarSlice={
  filter:tab.filter,
  loading:tab.loading,
  analysisLoading:tab.analysisLoading,
  analysisError:tab.analysisError,
  page:tab.page?{player:tab.page.player?{privacy:tab.page.player.privacy}:null}:null,
  profile:tab.profile,
  challengesLoading:tab.challengesLoading,
  challengesError:tab.challengesError,
  challenges:tab.challenges,
 };
 return clean(toolbarSlice);
}

export function privateHistoryState(state){
 if(!state.streamer)return state;
 const clean=createHistoryPrivacyCleaner(state);
 return clean(state);
}
