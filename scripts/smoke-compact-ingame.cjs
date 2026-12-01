global.fetch=async()=>{throw Error('External network disabled for compact-window smoke');};
// Actual main/preload/renderers with isolated files, synthetic loopback reads,
// and a fake client window. No real game process or player data is accessed.
const {app,BrowserWindow,screen}=require('electron');
const fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict'),https=require('node:https'),cp=require('node:child_process'),{EventEmitter}=require('node:events'),{promisify}=require('node:util'),{pathToFileURL}=require('node:url');
const root=path.resolve(process.env.RIFT_BUDDY_USER_DATA),windows=[];let observer,writes=0,gameId=700001,ownHero='Sona',phase='Lobby',mode='hex';
const external=[];require('electron').shell.openExternal=async url=>{external.push(url);};
app.setPath('userData',root);app.on('browser-window-created',(_event,window)=>{windows.push(window);window.__createdFocusable=window.isFocusable();window.__focusCount=0;window.on('focus',()=>window.__focusCount++);window.webContents.setBackgroundThrottling(false);window.webContents.on('console-message',details=>{if(details?.level==='error')console.error(details.message);});window.setFocusable(false);const ignore=window.setIgnoreMouseEvents.bind(window);window.setIgnoreMouseEvents=(value,options)=>{window.__ignoring=value;return ignore(value,options);};});
const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function until(check,label){for(let n=0;n<160;n++){const value=await check();if(value)return value;await delay(100);}throw Error(label);}
async function run(){
 await fs.mkdir(root,{recursive:true});const {defaultState}=await import(pathToFileURL(path.resolve('services/storage.mjs'))),state=defaultState(),install=path.join(root,'fake-client');
 await fs.mkdir(install,{recursive:true});await fs.writeFile(path.join(install,'lockfile'),'LeagueClient:0:23456:isolated-hex:https');
 Object.assign(state.preferences,{installPath:install,autoSync:false,autoCheck:false,appUpdateCheck:false,roomAuto:false,guideAutoShow:false,autoLive:false,chatNotice:false});await fs.writeFile(path.join(root,'settings.json'),JSON.stringify(state));
 const release=JSON.parse(await fs.readFile('release/latest.json')),base=path.join(release.directory,'resources/app.asar'),data=JSON.parse(await fs.readFile(path.join(base,'data/game.json'))),key=id=>data.champions.find(c=>c.id===id).key;
 const session=()=>({gameId,localPlayerCellId:0,myTeam:[ownHero,'Ashe','Seraphine','Lux','Hecarim'].map((id,cellId)=>({cellId,championId:key(id),summonerId:cellId+1,assignedPosition:mode==='rift'&&cellId===0?'jungle':'',spell1Id:4,spell2Id:32})),theirTeam:[],benchEnabled:true,benchChampions:['Yasuo','Malphite','Xerath','Teemo','Karma'].map(id=>({championId:key(id)})),actions:[[{id:1,type:'pick',actorCellId:0,championId:key(ownHero),completed:true}]],bans:{myTeamBans:[],theirTeamBans:[]},timer:{phase:'FINALIZATION',adjustedTimeLeftInPhase:28000}});
 https.request=(options,callback)=>{const request=new EventEmitter();request.write=()=>{writes++;throw Error('No client writes permitted');};request.end=()=>queueMicrotask(()=>{try{
  assert.equal(options.hostname,'127.0.0.1');assert.equal(options.port,23456);assert.equal(options.auth,'riot:isolated-hex');assert.equal(options.method||'GET','GET');
  const values={'/lol-game-data/assets/v1/champion-summary.json':[{id:999999,name:'隔离字典'}],'/lol-game-data/assets/v1/items.json':[{id:999999,name:'隔离字典'}],'/lol-gameflow/v1/gameflow-phase':phase,'/lol-gameflow/v1/session':{gameData:{gameId,mapId:mode==='rift'?11:12,queue:{id:mode==='rift'?400:2400,gameMode:mode==='rift'?'CLASSIC':'KIWI'}}},'/lol-champ-select/v1/session':session(),'/lol-champ-select/v1/pickable-champion-ids':data.champions.map(c=>c.key),'/lol-champ-select/v1/disabled-champion-ids':[],'/lol-summoner/v1/current-summoner':{summonerId:1,displayName:'隔离测试'},'/lol-lobby/v2/lobby':{members:[{summonerId:1,isLeader:true},{summonerId:3}],localMember:{summonerId:1}},'/lol-perks/v1/pages':[],'/lol-chat/v1/conversations':[]};
  assert.ok(Object.hasOwn(values,options.path),'Unexpected mock route '+options.path);const res=new EventEmitter();res.statusCode=200;callback(res);res.emit('data',Buffer.from(JSON.stringify(values[options.path])));res.emit('end');request.emit('close');
 }catch(error){request.emit('error',error);}});request.destroy=error=>{if(error)request.emit('error',error);};return request;};
 const execFile=(_file,_args,_options,callback)=>{if(callback)queueMicrotask(()=>callback(null,'--app-port=23456 --remoting-auth-token=isolated-hex',''));return new EventEmitter();};execFile[promisify.custom]=async()=>({stdout:'--app-port=23456 --remoting-auth-token=isolated-hex',stderr:''});cp.execFile=execFile;
 cp.spawn=file=>{assert.ok(file.endsWith('window-observer.exe'),'Unexpected process '+path.basename(file));observer=new EventEmitter();observer.stdout=new EventEmitter();observer.stdout.setEncoding=()=>{};observer.stderr=new EventEmitter();observer.stderr.setEncoding=()=>{};observer.stdin={end(){observer.exitCode=0;observer.emit('exit',0);}};observer.kill=()=>observer.stdin.end();observer.exitCode=null;return observer;};
 await app.whenReady();
 const fixtureImages=new Map(),imageEntries=require(path.join(base,'services/image-cache.mjs')).imageEntries(data);let badImageRequests=0,handledImages=0;
 for(const [key,url]of imageEntries){if(fixtureImages.has(url))continue;try{fixtureImages.set(url,await fs.readFile(path.join(base,'data/images',key+'.png')));}catch{}}
 const png=fixtureImages.values().next().value;assert(png?.length);
 for(const scheme of ['https','http'])require('electron').session.defaultSession.protocol.handle(scheme,request=>{const u=new URL(request.url);if(!['ddragon.leagueoflegends.com','raw.communitydragon.org','game.gtimg.cn'].includes(u.hostname)||u.protocol!=='https:')badImageRequests++;handledImages++;return new Response(fixtureImages.get(request.url)||png,{headers:{'Content-Type':'image/png'}});});

 app.getVersion=()=>JSON.parse(require('node:fs').readFileSync(path.join(base,'package.json'))).version;require(path.join(base,'electron/main.cjs'));
 const main=await until(()=>windows.find(w=>w.webContents.getURL().endsWith('/src/index.html')),'Main missing');main.setSize(1280,900);let surface=main;
 const js=code=>surface.webContents.executeJavaScript(code,true).catch(error=>{throw Error('Hex renderer: '+code,{cause:error});}),click=async selector=>{assert.ok(await js(`!!document.querySelector(${JSON.stringify(selector)})`),selector);await js(`document.querySelector(${JSON.stringify(selector)}).click()`);};
 const capture=async(name,window=surface)=>{window.showInactive();window.moveTop();await delay(180);await window.webContents.executeJavaScript('Promise.all([...document.images].map(i=>{i.loading="eager";return i.decode().catch(()=>{});})).then(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))');await fs.writeFile(path.join(root,name),(await window.webContents.capturePage(undefined,{stayHidden:true,stayAwake:true})).toPNG());};

 const j=(w,s)=>w.webContents.executeJavaScript(s,true).catch(error=>{throw Error(s,{cause:error});});
 await until(()=>j(main,'!!window.buddy&&!!document.querySelector("[data-action=navigate][data-route=favorites]")'),'Main ready');
 await click('[data-action=navigate][data-route=hex]');
 await click('[data-action=pick-hex]');await until(()=>j(main,'!!document.querySelector("#picker-grid [data-id=Camille]")'),'Hero picker absent');await click('#picker-grid [data-id=Camille]');
 await until(()=>j(main,'!document.querySelector(".hero-picker")'),'Picker remains');
 await j(main,'window.buddy.openGuide({id:"Camille",role:"top",mode:"hex"})');
 const hexWindows=()=>windows.filter(w=>!w.isDestroyed()&&w.webContents.getURL().endsWith('/src/hex-micro.html'));
 const economy=await until(()=>hexWindows().find(w=>w.isVisible()),'Hex economy window missing');
 assert.equal(hexWindows().length,1,'Hex must create only the economy window');
 await until(()=>j(economy,'!!window.hexMicro'),'Hex economy preload missing');
 const economyView=await j(economy,'window.hexMicro.bootstrap()');
 assert.equal(economyView.kind,'economy');assert.equal(economyView.hero.id,'Camille');
 assert.equal(economy.__createdFocusable,false);assert.equal(economy.__focusCount,0);
 let cursor={x:-1000,y:-1000};screen.getCursorScreenPoint=()=>cursor;

 surface=main;
 phase='ChampSelect';ownHero='Yasuo';await j(main,'window.buddy.client(true)');
 const area=screen.getPrimaryDisplay().workArea,anchor=new BrowserWindow({x:area.x+20,y:area.y+30,width:Math.max(500,area.width-580),height:Math.min(850,area.height-80),show:false,focusable:false,webPreferences:{sandbox:true}});await anchor.loadURL('data:text/html,<body>Isolated client</body>');anchor.showInactive();await until(()=>observer,'Observer missing');observer.stdout.emit('data',JSON.stringify({client:{...screen.dipToScreenRect(null,anchor.getBounds()),foreground:true,minimized:false},game:null})+'\n');
 await j(main,'window.buddy.companionMode(true)');const side=await until(()=>windows.find(w=>!w.isDestroyed()&&w.webContents.getURL().includes('surface=companion')),'Sidebar missing');surface=side;await until(()=>j(side,'!!document.querySelector("[data-action=companion-tab][data-tab=plan]")'),'Sidebar ready');await click('[data-action=companion-tab][data-tab=plan]');await until(()=>j(side,'!!document.querySelector(".hex-config-pools")'),'Sidebar pool missing');
 for(const zoom of [1,1.25]){side.webContents.setZoomFactor(zoom);await delay(150);await capture('sidebar-'+zoom+'.png',side);assert.equal(await j(side,'document.documentElement.scrollWidth>innerWidth'),false);}
 await j(side,'document.querySelector(".hex-config-pool-tabs input[value=\\"2\\"]").click()');await capture('pool-stage.png',side);assert.equal(await j(side,'getComputedStyle(document.querySelector(".hex-config-pool-total")).display'), 'none');
 assert.equal(await j(side,'document.querySelector("[data-stage=\\"2\\"]").querySelectorAll("img").length'),0);
 side.webContents.setZoomFactor(1);mode='rift';ownHero='LeeSin';gameId++;phase='InProgress';await j(main,'window.buddy.client(true)');
 // The player reopens the main window to interact with it during the match.
 app.emit('second-instance',{},[]);
 await j(main,'window.buddy.openGuide({id:"LeeSin",role:"jungle",mode:"rift"})');
 const gear=await until(()=>windows.find(w=>!w.isDestroyed()&&w.webContents.getURL().endsWith('/src/guide.html')),'Rift card missing');await until(()=>j(gear,'!!document.querySelector(".compact-guide-main")'),'Compact not rendered');
 let allowLive=false,heldLive=[],allyItem=1001,enemyItem=2003;
 https.get=(options,callback)=>{
  assert.equal(options.hostname,'127.0.0.1');assert.equal(options.port,2999);
  const own={riotId:'isolated-live-player',rawChampionName:'game_character_displayname_LeeSin',team:'ORDER',position:'JUNGLE',items:[{itemID:allyItem,count:1}]};
  const team=(ids,team,itemID)=>ids.map(id=>({rawChampionName:'game_character_displayname_'+id,team,items:[{itemID,count:1}]}));
  const players=[own,...team(['Ahri','Ashe','Lux','Sona'],'ORDER',1001),...team(['LeeSin','Jhin','Annie','Nami','Warwick'],'CHAOS',enemyItem)];
  const values={'/liveclientdata/activeplayer':{riotId:own.riotId,currentGold:425,level:1},'/liveclientdata/playerlist':players,'/liveclientdata/gamestats':{gameMode:'CLASSIC',mapNumber:11,gameTime:25},'/liveclientdata/eventdata':{Events:[]}};
  const request=new EventEmitter(),send=()=>{assert.ok(Object.hasOwn(values,options.path));const response=new EventEmitter();response.statusCode=200;callback(response);response.emit('data',Buffer.from(JSON.stringify(values[options.path])));response.emit('end');};
  if(allowLive)queueMicrotask(send);else heldLive.push(send);
  return request;
 };
 await j(gear,'window.guide.control("hide")');assert.equal(gear.isVisible(),false);
 await j(main,'window.buddy.bootstrap().then(b=>window.buddy.saveState({...b.state,preferences:{...b.state.preferences,autoLive:true}},b.state))');
 try{
  const recovered=await Promise.race([j(main,'window.buddy.recoverGuide()').then(()=>true),delay(2000).then(()=>false)]);
  assert.equal(recovered,true,'Finding a known guide waited on the live API');assert.equal(gear.isVisible(),true);
  await until(()=>heldLive.length===4,'Recovered guide did not request live updates');
 }finally{allowLive=true;for(const reply of heldLive)reply();heldLive=[];}
 await until(()=>j(gear,'window.guide.bootstrap().then(p=>p.model.live?.gold===425)'),'Live data did not appear after guide recovery');
 const totals=()=>j(economy,`(()=>{const row=document.querySelector('.hex-economy-totals');if(!row)return null;const diff=row.querySelector('b'),rect=row.getBoundingClientRect();return {ally:row.querySelector('.ally').textContent,enemy:row.querySelector('.enemy').textContent,diff:diff.textContent,color:getComputedStyle(diff).color,fits:rect.bottom<=innerHeight&&rect.right<=innerWidth&&[...row.children].every(child=>child.getBoundingClientRect().right<=rect.right+.01)};})()`);
 await until(async()=>(await totals())?.diff==='+1,250','Complete public equipment did not show a team lead');
 await capture('economy-team-lead.png',economy);
 assert.deepEqual(await totals(),{ally:'我 1,500',enemy:'敌 250',diff:'+1,250',color:'rgb(124, 230, 163)',fits:true});
 const mirroredHero=data.champions.find(row=>row.id==='LeeSin').name;
 assert.deepEqual(await j(economy,`['ally','enemy'].map(side=>({hero:document.querySelector('.hex-economy-icons.'+side+' img').alt,value:document.querySelector('.hex-economy-values.'+side+' span').textContent}))`),[{hero:mirroredHero,value:'300'},{hero:mirroredHero,value:'50'}]);
 const aimEconomy=async side=>{
  const point=await j(economy,`(()=>{const icon=document.querySelector('.hex-economy-icons.${side} img'),r=icon.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()`),bounds=economy.getBounds();
  cursor={x:Math.round(bounds.x+point.x),y:Math.round(bounds.y+point.y)};
 };
 const economyTip=await until(async()=>{
  if(!economy.isVisible())return null;
  await aimEconomy('ally');
  return windows.find(w=>!w.isDestroyed()&&w.isVisible()&&w.webContents.getURL().startsWith('data:text/html;charset=utf-8,'));
 },'Economy hover did not open');
 const economyTipText=()=>j(economyTip,'document.querySelector("p").textContent');
 assert.match(await economyTipText(),/300 金/);
 await aimEconomy('enemy');
 await until(async()=>economyTip.isVisible()&&(await economyTipText()).includes('50 金'),'The enemy copy of the same champion did not show its own value');
 await aimEconomy('ally');
 await until(async()=>economyTip.isVisible()&&(await economyTipText()).includes('300 金'),'The allied copy did not restore its own value');
 let hoverInterruptions=0;const recordHide=()=>hoverInterruptions++;economyTip.on('hide',recordHide);
 enemyItem=1036;
 await j(main,'window.buddy.openGuide()');
 await until(async()=>(await totals())?.diff==='-250','Enemy purchases did not update while hovering an ally');
 assert.equal(hoverInterruptions,0,'Enemy purchases closed an unrelated ally tooltip');
 assert.equal(economyTip.isVisible(),true);assert.match(await economyTipText(),/300 金/);
 economyTip.removeListener('hide',recordHide);
 allyItem=1036;
 await j(main,'window.buddy.openGuide()');
 await until(async()=>economyTip.isVisible()&&(await economyTipText()).includes('350 金'),'A hovered player’s own purchase left an old value in the tooltip');
 cursor={x:-1000,y:-1000};await until(()=>!economyTip.isVisible(),'Economy tooltip did not close on pointer exit');
 allyItem=1001;enemyItem=2003;
 await j(main,'window.buddy.openGuide()');
 await until(async()=>(await totals())?.diff==='+1,250','Economy did not return to the starting inventory');
 const lineControl=await j(economy,'(()=>{const r=document.querySelector("[data-action=line]").getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)};})()');
 const lineBounds=economy.getBounds(),mouse=type=>economy.webContents.sendInputEvent({type,...lineControl,button:'left',clickCount:1});
 cursor={x:lineBounds.x+lineControl.x,y:lineBounds.y+lineControl.y};
 await until(()=>economy.__ignoring===false,'Economy line control does not receive clicks');
 mouse('mouseMove');mouse('mouseDown');
 try{
  enemyItem=1036;
  await j(main,'window.buddy.openGuide()');
  await until(()=>j(economy,'window.hexMicro.bootstrap().then(p=>p.equipment.difference===-250)'),'Inventory did not change during the click');
 }finally{mouse('mouseUp');cursor={x:-1000,y:-1000};}
 await until(()=>j(economy,'document.documentElement.dataset.layout==="line"'),'Economy did not switch to compact layout');
 await until(async()=>(await totals())?.diff==='-250','Live enemy equipment did not update the team difference');
 assert.deepEqual(await totals(),{ally:'我 1,500',enemy:'敌 1,750',diff:'-250',color:'rgb(255, 148, 151)',fits:true});
 await capture('economy-team-trail.png',economy);
 for(const [action,value]of [['layout','details'],['ball'],['strip'],['collapse']])assert.equal(await j(gear,`window.guide.control(${JSON.stringify(action)},${JSON.stringify(value)}).then(()=>false,()=>true)`),true);
 assert.equal(await j(gear,'!!document.querySelector("[data-tab],[data-action=layout]")'),false);assert(gear.getBounds().width<=500&&gear.getBounds().height<=400);await capture('rift-gear.png',gear);

 await j(gear,'document.querySelector("[data-action=interaction]").focus()');
 assert.equal(await j(gear,'document.activeElement.dataset.action'),'interaction');
 await j(gear,'window.guide.control("live-advice")');await delay(120);
 assert.equal(await j(gear,'document.activeElement.dataset.action'),'interaction','Same-context repaint dropped keyboard focus');
 await j(main,'window.buddy.openGuide({id:"Ahri",role:"mid",mode:"rift"})');
 await until(()=>j(gear,'window.guide.bootstrap().then(p=>p.model.champion.id==="Ahri")'),'New hero not selected');await delay(120);
 assert.notEqual(await j(gear,'document.activeElement.dataset.action'),'interaction','New context retained an unrelated control focus');
 await j(main,'window.buddy.openGuide({id:"LeeSin",role:"jungle",mode:"rift"})');

 for(const kind of ['skill','jungle']){const w=await until(()=>windows.find(w=>!w.isDestroyed()&&w.webContents.getURL().endsWith('/src/'+kind+'.html')),'Retained '+kind+' widget');await until(()=>j(w,'!!document.querySelector("header")'),'Widget ready');assert.equal(await j(w,'!!document.querySelector("[data-action=details]")'),false);await capture('rift-'+kind+'.png',w);}
 assert.equal(writes,0);assert.equal(badImageRequests,0);assert.deepEqual(external,[]);assert.equal(economy.__focusCount,0);
 const proof={passed:true,archiveSha256:release.archiveSha256,patch:data.patch,economyOnlyInHex:true,nonActivating:true,teamEconomyHoverAndLiveUpdates:true,sameContextKeyboardFocus:true,crossHeroFocusReset:true,fourStagesNoInventedIcons:true,noLargeWindow:true,riftSkillJungleRetained:true,riftRecoveryBeforeLiveData:true,zeroRealClientWrites:writes,externalNetwork:0};
 await fs.writeFile(path.join(root,'proof.json'),JSON.stringify(proof,null,2));console.log(JSON.stringify({...proof,root}));anchor.destroy();app.quit();

}
run().catch(async error=>{console.error(error);await fs.writeFile(path.join(root,"native-error.txt"),error.stack).catch(()=>{});app.exit(1);});
