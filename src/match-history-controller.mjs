import {filterMatches,looksLikePuuid} from './core/match-history/model.mjs';
import {compileHistoryFilter} from './core/match-history/filters.mjs';
import {reuseUnchangedData} from './core/content-fingerprint.mjs';
export function createHistoryController({request,onChange=()=>{},analyze=null,setTimer=setInterval,clearTimer=clearInterval}){
 const state={tabs:[],current:null,query:'',source:'auto',server:'',servers:[],error:'',searchResults:[],searching:false};let next=0,searchTicket=0,observedName='',observedSession='',observedConnected=false,autoSession='';
 const current=()=>state.tabs.find(t=>t.id===state.current);
 const replayTimers=new Map();
 function cancelReplay(tab,key){
  const games=replayTimers.get(tab);if(!games)return;
  for(const [id,run] of games){
   if(key!==undefined&&id!==key)continue;
   if(run.timer===null)run.detail.loading=false;
   else clearTimer(run.timer);
   games.delete(id);
  }
  if(!games.size)replayTimers.delete(tab);
 }
 const alive=(tab,ticket)=>state.tabs.includes(tab)&&tab.ticket===ticket;
 const visibleCache=new WeakMap();
 const visibleForTab=tab=>{
  const games=tab?.page?.games;
  if(!Array.isArray(games)||!games.length)return [];
  const filter=tab.filter||{};
  let byGames=visibleCache.get(games);
  if(!byGames){byGames=new WeakMap();visibleCache.set(games,byGames);}
  return reuseUnchangedData(byGames,tab,{len:games.length,filter},()=>filterMatches(games,filter));
 };
 const recalculate=tab=>{if(analyze&&tab.page)tab.analysis=analyze(visibleForTab(tab),{timelines:tab.timelines||{}});};
 const timelineSizes=new WeakMap(),entrySizes=new WeakMap(),timelineLimit=24_000_000;
 const timelineSize=value=>{
  if(value===null||typeof value!=='object')return JSON.stringify(value).length*2;
  let bytes=timelineSizes.get(value);
  if(bytes===undefined){bytes=JSON.stringify(value).length*2;timelineSizes.set(value,bytes);}
  return bytes;
 };
 const keepTimeline=(tab,id,timeline)=>{
  tab.timelines||={};
  const bytes=timelineSize(timeline);
  if(bytes>timelineLimit)throw Error('单局时间线超出内存上限');
  const entries={...tab.timelines,[id]:timeline},inserted=String(id),previousSizes=entrySizes.get(tab.timelines),sizes=new Map();
  let total=0;
  for(const [key,value] of Object.entries(entries)){
   const size=key===inserted?bytes:previousSizes?.get(key)??timelineSize(value);
   sizes.set(key,size);total+=size;
  }
  for(const [key,size] of sizes){
   if(total<=timelineLimit)break;
   if(key===inserted)continue;
   total-=size;sizes.delete(key);delete entries[key];if(tab.details[key])delete tab.details[key].timeline;
  }
  entrySizes.set(entries,sizes);
  tab.timelines=entries;
 };
 const message=error=>String(error?.message||'查询未完成').replace(/^Error invoking remote method '[^']+':(?: Error:)?\s*/,'');
 async function load(tab,change={},append=false){
   if(!state.tabs.includes(tab))return;cancelReplay(tab);const ticket=++tab.ticket;delete tab.options.fresh;tab.options={...tab.options,...change};tab.loading=true;tab.error='';tab.collecting=false;tab.analysisLoading=false;tab.analysisError='';tab.challengesLoading=false;tab.collectionResult=null;onChange();
   try{let page;try{page=await request('page',tab.options);}catch(error){if(!alive(tab,ticket))return;if(tab.options.handle&&/账号|会话/.test(message(error))){cancelReplay(tab);tab.options={...tab.options,handle:undefined,start:0};tab.page=null;tab.profile=null;tab.details={};onChange();page=await request('page',tab.options);}else throw error;}if(!alive(tab,ticket))return;
   if(page.session&&state.session&&page.session!==state.session){for(const previous of state.tabs)if(previous!==tab){previous.ticket++;cancelReplay(previous);}state.tabs=[tab];state.current=tab.id;}if(page.session)state.session=page.session;
   const games=append?[...new Map([...(tab.page?.games||[]),...page.games].map(g=>[g.id,g])).values()]:page.games;
    cancelReplay(tab);tab.page={...page,games};tab.options={...tab.options,handle:page.handle};tab.details={};tab.timelines={};recalculate(tab);state.servers=page.servers||state.servers;tab.loading=false;onChange();
   try{const profile=await request('profile',{handle:page.handle});if(alive(tab,ticket)){tab.profile=profile;onChange({type:'profile',tabId:tab.id});}}catch{}
  }catch(error){if(alive(tab,ticket)){tab.error=message(error);tab.loading=false;onChange();}}
 }
 async function open(options={}){if(!options.background){searchTicket++;state.searching=false;state.searchResults=[];state.error='';}const {background=false,...query}={source:state.source,...options},server=query.server??state.server,previous=state.tabs.find(tab=>(server?(tab.page?.server??tab.options.server??'')===server:!tab.options.server&&!tab.page?.cross)&&(query.puuid?tab.page?.player?.puuid===query.puuid||tab.options.puuid===query.puuid:query.query?tab.options.query?.toLowerCase()===query.query.toLowerCase():!tab.options.query&&!tab.options.puuid));
  if(previous){if(!background)state.current=previous.id;if(query.source&&query.source!==previous.options.source){previous.profile=null;previous.challenges=undefined;await load(previous,{...query,handle:undefined,start:0});}else if(query.handle&&query.start!==undefined)await load(previous,query);else if(!previous.loading&&(previous.error||!previous.page))await load(previous,{...query,fresh:true});else onChange();return previous;}
  const tab={id:++next,ticket:0,options:{source:state.source,server,...query},page:null,filter:{excludePve:true},details:{},profile:null,loading:false,error:''};state.tabs.push(tab);if(!background||state.current===null)state.current=tab.id;if(state.tabs.length>10)close(state.tabs[0].id);await load(tab);return tab;}
 async function search(){const query=state.query.trim();if(query.includes('#'))return open({query});if(looksLikePuuid(query))return open({puuid:query});const ticket=++searchTicket;state.searching=true;state.error='';state.searchResults=[];onChange();try{const result=await request('search',{query,server:state.server,source:state.source});if(ticket!==searchTicket)return;state.servers=result.servers||state.servers;state.searchResults=result.players;if(!result.players.length)state.error='没有找到匹配玩家，请输入完整游戏 ID';}catch(error){if(ticket===searchTicket)state.error=message(error);}finally{if(ticket===searchTicket){state.searching=false;onChange();}}}
 function close(id){const tab=state.tabs.find(t=>t.id===id);if(tab){tab.ticket++;cancelReplay(tab);}state.tabs=state.tabs.filter(t=>t.id!==id);if(state.current===id)state.current=state.tabs.at(-1)?.id??null;onChange();}
  // An opened card's events, builds and timeline tabs all wait on one backend
  // timeline (about 1-2 s). Fetch it while the overview is read. Only one prefetch
  // runs at a time, so it holds at most one request slot and a page or player
  // the user opens never queues behind prefetches. A failure stays silent; the
  // tab click then loads and reports it as before.
  let prefetching=false;
  function prefetchTimeline(tab,id,d){
   if(prefetching||!alive(tab,tab.ticket)||!tab.page||tab.details[id]!==d||!d.complete||d.timeline||d.flight||d.error)return;
   const ticket=tab.ticket,handle=tab.page.handle;let finish;prefetching=true;d.flight=new Promise(resolve=>finish=resolve);
   request('timeline',{handle,id}).then(result=>{
    if(!alive(tab,ticket)||tab.page.handle!==handle||tab.details[id]!==d||d.timeline)return;
    keepTimeline(tab,id,result.timeline);d.timeline=result.timeline;d.notice=result.notice||d.notice;recalculate(tab);
    onChange({type:'detail',tabId:tab.id,id,analysisChanged:true});
   }).catch(()=>{}).finally(()=>{prefetching=false;delete d.flight;finish();});
  }
  async function detail(id,section='summary'){
   const tab=current();if(!tab?.page)return;let analysisChanged=false;const changed=()=>onChange({type:'detail',tabId:tab.id,id,...(analysisChanged?{analysisChanged:true}:{})});let d=tab.details[id];if(d&&section==='toggle'){d.open=!d.open;changed();return;}
   if(!d){d={open:true,section:'summary',game:tab.page.games.find(g=>g.id===id),loading:false,error:''};tab.details[id]=d;}d.open=true;d.section=section==='toggle'?'summary':section;
   const needsTimeline=['timeline','events','builds','analysis'].includes(d.section);
   if(d.complete&&(!needsTimeline||d.timeline)&&!d.flight){d.loading=false;d.error='';changed();prefetchTimeline(tab,id,d);return;}
   const ticket=tab.ticket,handle=tab.page.handle;if(d.flight){
    // A background prefetch does not mark the card loading; a timeline tab waiting on it does.
    const waiting=needsTimeline&&!d.timeline&&!d.loading;if(waiting)d.loading=true;changed();await d.flight;if(waiting&&alive(tab,ticket))d.loading=false;
    if(alive(tab,ticket)&&current()===tab&&tab.page.handle===handle&&tab.details[id]===d&&!d.error&&['timeline','events','builds','analysis'].includes(d.section)&&!d.timeline)return detail(id,d.section);if(waiting&&alive(tab,ticket))changed();return;}d.loading=true;d.error='';changed();let finish;d.flight=new Promise(resolve=>finish=resolve);
    try{if(!d.complete){const result=await request('detail',{handle,id});if(!alive(tab,ticket)||tab.page.handle!==handle)return;d.game=result.game;d.notice=result.notice||'';d.complete=true;tab.page.games=tab.page.games.map(g=>g.id===id?result.game:g);recalculate(tab);analysisChanged=true;}
     if(['timeline','events','builds','analysis'].includes(d.section)&&!d.timeline){const result=await request('timeline',{handle,id});if(!alive(tab,ticket))return;keepTimeline(tab,id,result.timeline);d.timeline=result.timeline;d.notice=result.notice||d.notice;recalculate(tab);analysisChanged=true;}
   }catch(error){if(alive(tab,ticket))d.error=message(error);}finally{delete d.flight;finish();if(alive(tab,ticket)){d.loading=false;changed();prefetchTimeline(tab,id,d);}}
 }
 async function collect({champion,position,expectedCount=500,useFilters=false,scanFromStart=false}={}){
   const tab=current();if(!tab?.page||tab.loading||tab.page.games.length>=500&&!scanFromStart)return;
   const explicit={champion:Number(champion)||null,position:String(position??'').trim().toUpperCase()};
   for(const [key,value] of Object.entries({champion,position})){
    if(value===undefined)continue;
    if(explicit[key])tab.filter[key]=explicit[key];
    else delete tab.filter[key];
   }
   const expected=Math.min(500,Math.max(1,Number(expectedCount)||500));
   if(scanFromStart){cancelReplay(tab);tab.ticket++;tab.page={...tab.page,games:[],hasMore:true,start:0};tab.details={};tab.timelines={};tab.analysisLoading=false;tab.analysisError='';tab.challengesLoading=false;}
   const selectedFilter=useFilters?{...tab.filter}:explicit;
   selectedFilter.advanced=compileHistoryFilter(selectedFilter.advanced);
   let matchedCount=scanFromStart?0:filterMatches(tab.page.games,selectedFilter).length;
   const seenIds=new Set(tab.page.games.map(g=>g.id));
   const enough=()=>matchedCount>=expected;
   const ticket=tab.ticket,collection=(tab.collection||0)+1;tab.collection=collection;tab.collecting=true;tab.loading=true;tab.error='';tab.collectionResult=useFilters?{scanned:0,matched:0,limit:500}:null;onChange();let start=scanFromStart?0:tab.page.start+tab.page.count,scanned=0;
     try{for(let n=0;n<50&&tab.page.hasMore&&!enough()&&scanned<500;n++){
    const count=Math.min(20,500-tab.page.games.length),result=await request('page',{...tab.options,start,count});if(!alive(tab,ticket)||!tab.collecting||tab.collection!==collection)return;
     scanned+=result.games.length;
     const freshBatch=result.games.filter(g=>!seenIds.has(g.id));
     const incoming=useFilters?filterMatches(freshBatch,selectedFilter):freshBatch;
     const cap=useFilters?expected:500,merged=tab.page.games.slice();
     for(const g of incoming){if(seenIds.has(g.id))continue;if(merged.length>=cap)break;seenIds.add(g.id);merged.push(g);}
     const newlyAdded=merged.slice(tab.page.games.length);
     matchedCount+=useFilters?newlyAdded.length:filterMatches(newlyAdded,selectedFilter).length;
     tab.page={...result,games:merged};if(useFilters)tab.collectionResult={scanned,matched:merged.length,limit:500};recalculate(tab);start+=count;onChange();
    if(merged.length>=500)break;
   }}catch(error){if(alive(tab,ticket)&&tab.collection===collection)tab.error=message(error);}finally{if(alive(tab,ticket)&&tab.collection===collection){tab.loading=false;tab.collecting=false;onChange();}}
 }
 async function replay(id,action){
  const tab=current(),d=tab?.details[id];if(!tab?.page||!d)return;
  const key=String(id),ticket=tab.ticket,handle=tab.page.handle,run={timer:null,detail:d};
  cancelReplay(tab,key);
  if(!replayTimers.has(tab))replayTimers.set(tab,new Map());
  replayTimers.get(tab).set(key,run);
  const active=()=>alive(tab,ticket)&&replayTimers.get(tab)?.get(key)===run;
  const polling=state=>['checking','download','downloading'].includes(state);
  d.loading=true;d.error='';onChange();
  try{
   const value=await request('replay',{handle,id,action});if(!active())return;
   d.replay=value;
   if(polling(value.state)){
    let reads=0,pending=false;
    run.timer=setTimer(async()=>{
     if(pending||!active())return;
     pending=true;
     try{
      const next=await request('replay-status',{handle,id});if(!active())return;
      reads++;
      const paused=reads>=120&&polling(next.state);
      d.replay=paused?{...next,pollingPaused:true}:next;
      if(paused||!polling(next.state))cancelReplay(tab,key);
      onChange();
     }catch(error){
      if(active()){d.error=message(error);cancelReplay(tab,key);onChange();}
     }finally{pending=false;}
    },2000);
    run.timer?.unref?.();
   }
  }catch(error){if(active())d.error=message(error);}
  finally{if(active()){d.loading=false;if(run.timer===null)cancelReplay(tab,key);onChange();}}
 }
 async function loadAnalysisDetails(limit=20){
  const tab=current();if(!tab?.page||tab.loading||tab.analysisLoading)return;
  const ticket=tab.ticket,handle=tab.page.handle;
  tab.analysisLoading=true;tab.analysisError='';tab.timelines||={};onChange();
  let unpainted=0,dirty=false,paintedFirstSample=false;
  try{
   for(const game of filterMatches(tab.page.games,tab.filter).slice(0,Math.min(50,limit))){
    if(!alive(tab,ticket))return;
    if(tab.timelines[game.id])continue;
    try{
     const {timeline}=await request('timeline',{handle,id:game.id});
     if(!alive(tab,ticket))return;
     keepTimeline(tab,game.id,timeline);
     dirty=true;
    }catch(error){
     if(!alive(tab,ticket))return;
     tab.analysisError=message(error);
    }
    if(!alive(tab,ticket))return;
    if(++unpainted===4||dirty&&!paintedFirstSample){
     unpainted=0;
     if(dirty){recalculate(tab);dirty=false;paintedFirstSample=true;}
     onChange();
    }
   }
  }finally{
   if(alive(tab,ticket)){
    if(dirty)recalculate(tab);
    tab.analysisLoading=false;onChange();
   }
  }
 }
 async function challenges(){const tab=current();if(!tab?.page||tab.challengesLoading)return;const ticket=tab.ticket;tab.challengesLoading=true;onChange();try{const value=await request('challenges',{handle:tab.page.handle});if(alive(tab,ticket)){tab.challenges=value;tab.challengesError='';}}catch(error){if(alive(tab,ticket))tab.challengesError=message(error);}finally{if(alive(tab,ticket)){tab.challengesLoading=false;onChange();}}}
 function clear(){for(const tab of state.tabs){tab.ticket++;cancelReplay(tab);}state.tabs=[];state.current=null;state.session='';autoSession='';searchTicket++;state.searchResults=[];state.searching=false;onChange();}
 function observeClient(client){
  if(!client?.connected){if(observedConnected||state.tabs.length)clear();observedConnected=false;observedName='';observedSession='';return;}
  const name=client.playerName||'',session=typeof client.historySession==='string'?client.historySession:observedSession;
  if(name&&observedName&&name!==observedName||observedSession&&session!==observedSession)clear();
  observedConnected=true;if(name)observedName=name;observedSession=session;
 }
 async function openOwnGame(id){
  if(!Number.isSafeInteger(Number(id))||Number(id)<=0)throw Error('对局编号不正确');
  const existing=state.tabs.find(tab=>!tab.options.query&&!tab.options.puuid&&!tab.options.server);
  const tab=existing||await open({source:'auto',server:''});
  if(!tab)return;
  if(existing){state.current=tab.id;await load(tab,{source:'auto',server:'',handle:undefined,start:0});}
  if(current()!==tab||!tab.page||tab.error)return;
  tab.filter={excludePve:true};
  if(!tab.page.games.some(game=>game.id===Number(id))){tab.error='本局战绩尚未同步，请稍后刷新';onChange();return;}
  await detail(Number(id),'summary');
 }
 function autoLoadOwn(client,summary){
  observeClient({...client,historySession:summary?.session||''});
  // The summary session is published only after the client confirmed the
  // account, so it is a safe point to read a page. The list must not wait for
  // the bounded usage scan to finish: that scan reads hundreds of games in the
  // background while the visible list needs a single page.
  if(!client?.connected||!summary?.session||!['loading','ready','partial'].includes(summary.status)||autoSession===summary.session)return Promise.resolve();
  autoSession=summary.session;
  if(state.tabs.some(tab=>!tab.options.query&&!tab.options.puuid&&!tab.options.server))return Promise.resolve();
  // A loading/cached summary can still carry yesterday's source. It is not
  // an explicit user policy and must not disable a working fallback today.
  const source=state.source==='auto'&&summary.status!=='loading'&&!summary.cached?summary.source||'auto':state.source;
  return open({source,server:'',background:true});
 }
  return {state,current,open,openOwnGame,search,load,close,detail,collect,replay,loadAnalysisDetails,challenges,clear,observeClient,autoLoadOwn,cancelSearch:()=>{searchTicket++;state.searching=false;state.searchResults=[];onChange();},select:id=>{state.current=id;onChange();},stop:()=>{const tab=current();if(tab){tab.collection=(tab.collection||0)+1;tab.loading=false;tab.collecting=false;onChange();}},filter:(key,value)=>{const tab=current();if(tab){tab.filter={...tab.filter,[key]:value};recalculate(tab);onChange();}},visible:()=>visibleForTab(current())};
}
