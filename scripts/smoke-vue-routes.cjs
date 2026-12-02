const {app,BrowserWindow}=require('electron');
const fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url');
app.disableHardwareAcceleration();
const profile=process.env.RIFT_BUDDY_USER_DATA;
if(profile)app.setPath('userData',profile);
app.whenReady().then(async()=>{
 const window=new BrowserWindow({show:false,webPreferences:{contextIsolation:true,nodeIntegration:false}}),errors=[];
 window.webContents.on('console-message',event=>{if(event.level==='error'||/Uncaught|Content Security Policy/i.test(event.message))errors.push(event.message);});
 await window.loadFile(path.resolve('tests/fixtures/vue-routes.html'));
 const packaged=process.env.RIFT_BUDDY_VUE_PACKAGED==='1';
 const base=packaged?path.join(JSON.parse(await fs.readFile('release/latest.json','utf8')).directory,'resources/app.asar'):process.cwd();
 const hostModule=pathToFileURL(path.join(base,'src/vue/route-host.mjs')).href,runtimeModule=pathToFileURL(path.join(base,'src/generated/vue.runtime.mjs')).href;
 const result=await window.webContents.executeJavaScript(`(async()=>{
  const {createVueRouteHost}=await import(${JSON.stringify(hostModule)});
  const {nextTick}=await import(${JSON.stringify(runtimeModule)});
  const root=document.getElementById('app'),routes=createVueRouteHost();
  const data={version:'test',champions:[{id:'Ahri',name:'阿狸',icon:''}],augments:[],items:{},runes:[]};
  const one={id:'one',type:'build',title:'<img src=x onerror=alert(1)>',champion:'MissingHero',version:'test',teamSummary:'<img data-injected-summary src=x>'};
  const two={...one,id:'two',title:'第二项'};
  const team={id:'team',type:'team',title:'组合',slots:[],configurations:[{id:'MissingHero',role:'mid',mode:'rift'}],creativePlan:{archetype:'shared',archetypeName:'共同分工',plan:'<img data-injected-plan src=x>',ordered:[],steps:[],window:'开团',caution:'撤退',patch:'test',rulesVersion:'1',dataVersion:'test'},version:'test'};
  const shell='<aside>导航</aside><main><div data-vue-route="favorites"></div></main>';
  const update=favorites=>routes.render(root,shell,{route:'favorites',props:{data,favorites}});
  update([one,two,team]);await nextTick();
  const original=root.querySelector('[data-favorite-id="two"]');
  const safe=!root.querySelector('.favorite-card h3 img')&&root.querySelector('.favorite-card h3').textContent===one.title&&!root.querySelector('[data-injected-summary],[data-injected-plan]');
  const detail=root.querySelector('[data-favorite-id="team"] .ui-disclosure');detail.open=true;
  const focused=detail.querySelector('[data-action="open-team-build"]');focused.focus();
  original.dataset.retained='true';
  update([two,team]);await nextTick();
  const retained=root.querySelector('[data-favorite-id="two"]')===original;
  const disclosure=root.querySelector('[data-favorite-id="team"] .ui-disclosure').open;
  const focus=document.activeElement===focused;
  const memberIndex=root.querySelector('[data-action="open-team-build"]').dataset.index;
  const index=original.querySelector('[data-action="delete-favorite"]').dataset.index;
  let delegated=false;root.addEventListener('click',event=>{delegated=event.target.closest('[data-action]')?.dataset.action==='open-favorite';},{once:true});
  original.querySelector('[data-action="open-favorite"]').click();
  routes.render(root,'<main>其他页面</main>',{route:'draft'});await nextTick();
  const unmounted=!original.isConnected;
  update([]);await nextTick();const empty=!!root.querySelector('[data-action="go-draft"]');
  update([two]);await nextTick();const remounted=root.querySelector('[data-favorite-id="two"]')!==original;
  const obsolete={id:'obsolete',type:'hex',title:'旧版收藏',champion:'Ahri',augments:[1002],version:'16.20.1'};
  update([obsolete,two,team]);await nextTick();
  const hiddenObsolete=!root.querySelector('[data-favorite-id="obsolete"]')&&root.querySelector('[data-action="open-favorite"]').dataset.index==='1'&&root.querySelector('[data-action="open-team-build"]').dataset.index==='2';
  update([obsolete]);await nextTick();const obsoleteEmpty=!!root.querySelector('[data-action="go-draft"]');
  Object.assign(data,{patch:'16.21',version:'16.21.1',sources:{augmentDescriptions:'https://raw.communitydragon.org/16.21/game/maps/modespecificdata/kiwi.bin.json'},augments:[{id:1002,key:'fixture-current',name:'当前强化'}]});
  update([obsolete,two,{...obsolete,id:'current',title:'当前收藏',version:'16.21.1'},team]);await nextTick();
  const currentHex=!!root.querySelector('[data-favorite-id="current"]')&&!root.querySelector('[data-favorite-id="obsolete"]')&&root.querySelector('[data-favorite-id="current"] [data-action="open-favorite"]').dataset.index==='2';
  // Phase 6A: ChampionLibrary (builds) and PatchNotes (patches) Vue 3 SFC routes
  const libData={
   version:'16.21.1',patch:'16.21',
   champions:[
    {id:'Ahri',key:103,name:'阿狸',title:'九尾妖狐',tags:['Mage','Assassin'],keywords:'ahri,ali,fox'},
    {id:'Jinx',key:222,name:'金克丝',title:'暴走萝莉',tags:['Marksman'],keywords:'jinx,jks'},
   ],
   builds:{},buildSources:{},
   patchNotes:{patches:[{
    patch:'16.21',officialPatch:'26.21',publishedAt:'2026-10-15T00:00:00Z',sourceURL:'https://www.leagueoflegends.com/en-us/news/game-updates/',
    champions:[{champion:'Ahri',direction:'buff',changes:[{skill:'Q',field:'伤害',direction:'buff',before:'40',after:'50'}]}],
    items:[{item:'<img src=x onerror=alert(2)>',direction:'adjust',changes:[{field:'价格',direction:'adjust',before:'3000',after:'2900'}]}],
    systems:[],
   }]},
  };
  const buildsShell='<aside>导航</aside><main><div data-vue-route="builds"></div></main>';
  routes.render(root,buildsShell,{route:'builds',props:{data:libData,query:'',role:'all'}});await nextTick();
  const libInput=root.querySelector('#library-search'),ahriTile=root.querySelector('.hero-tile[data-id="Ahri"]');
  libInput.focus();
  routes.update('builds',{data:libData,query:'阿狸',role:'all'});await nextTick();
  const buildsReactive=root.querySelector('.hero-tile[data-id="Ahri"]')===ahriTile&&!root.querySelector('.hero-tile[data-id="Jinx"]')&&document.activeElement===libInput;
  const patchesShell='<aside>导航</aside><main><div data-vue-route="patches"></div></main>';
  routes.render(root,patchesShell,{route:'patches',props:{data:libData,patch:'16.21',query:''}});await nextTick();
  const patchDetail=root.querySelector('details.patch-entry');patchDetail.open=true;
  const patchSearch=root.querySelector('#patch-search');patchSearch.focus();
  const patchSafe=!root.querySelector('details.patch-entry h3 img')&&root.textContent.includes('<img src=x onerror=alert(2)>');
  routes.update('patches',{data:libData,patch:'16.21',query:'阿狸'});await nextTick();
  const patchesReactive=root.querySelector('details.patch-entry')===patchDetail&&patchDetail.open===true&&document.activeElement===patchSearch;
  routes.unmount();
  return {safe,retained,disclosure,focus,memberIndex,index,delegated,unmounted,empty,remounted,hiddenObsolete,obsoleteEmpty,currentHex,buildsReactive,patchSafe,patchesReactive};
 })()`,true);
 assert.deepEqual(result,{safe:true,retained:true,disclosure:true,focus:true,memberIndex:'1',index:'0',delegated:true,unmounted:true,empty:true,remounted:true,hiddenObsolete:true,obsoleteEmpty:true,currentHex:true,buildsReactive:true,patchSafe:true,patchesReactive:true});
 assert.deepEqual(errors,[]);
 console.log(JSON.stringify({status:'passed',packaged,...result}));
 app.quit();
}).catch(error=>{console.error(error);app.exit(1);});
