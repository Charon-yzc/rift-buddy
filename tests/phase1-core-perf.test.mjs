import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import game from './fixtures/snapshot-16.22/game.json' with {type:'json'};
import {canonicalJSON,fingerprint} from '../src/core/content-fingerprint.mjs';
import {BUNDLED_CATALOG as catalog,catalogIssues,configureCatalog} from '../src/core/catalog.mjs';
import {createCatalogReviewIndex,dependencyRecords,reviewBaseline,dependencyChanges} from '../src/core/catalog-review.mjs';
import {mechanicSourceMatches} from '../src/core/mechanic-source.mjs';
import {createRecommendationSearch,createSlots,recommend,replaceMember} from '../src/core/recommend.mjs';
import {createRecommendationRunner} from '../src/recommendation-runner.mjs';
import {getBuild} from '../src/core/builds.mjs';
import {DEFAULT_BUILD_SOURCE,projectBuildSources} from '../src/core/build-source.mjs';
import {inferHistoricalGroups} from '../src/core/akari/bridge.mjs';
import {calculateTogetherTimes} from '../src/core/akari/engine.mjs';

function referenceCanonical(value){
 if(Array.isArray(value))return value.map(referenceCanonical);
 if(value&&typeof value==='object'){
  return Object.fromEntries(Object.keys(value).sort().filter(key=>value[key]!==undefined).map(key=>[key,referenceCanonical(value[key])]));
 }
 return value;
}
const referenceJSON=value=>JSON.stringify(referenceCanonical(value??null));
function referenceHash(value){
 let hash=14695981039346656037n;
 for(const c of referenceJSON(value))hash=BigInt.asUintN(64,(hash^BigInt(c.charCodeAt(0)))*1099511628211n);
 return hash.toString(16).padStart(16,'0');
}
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');

test('canonical JSON and FNV agree with the original clone and BigInt implementation',()=>{
 const ownHook={z:{b:1,a:2},toJSON(key){return {z:key,a:Object.keys(this.z),sorted:Object.keys(this)};}};
 const fields=JSON.parse('{"10":"ten","2":"two","01":0,"__proto__":3,"4294967295":4,"4294967294":5}');
 const inherited=Object.assign(Object.create({toJSON(){return 'hidden';}}),{b:2,a:1});
 const fn=()=>{};fn.toJSON=key=>({b:key,a:1});
 for(const value of [
  undefined,null,false,0,-0,NaN,Infinity,'ASCII','中文\u0000\n"\\','😀','🧑‍🚀😀中\ud800x\udfff',
  [undefined,,NaN,-0,Infinity,-Infinity,Symbol('x'),()=>{}],
  {z:undefined,b:[{y:'😀',a:null}],a:{'2':'二','10':'十'}},
  fields,{inner:ownHook},[ownHook],{fn},inherited,new Date(0),Object('hello'),
  game.champions.slice(0,50),
 ]){
  assert.equal(canonicalJSON(value),referenceJSON(value));
  assert.equal(fingerprint(value),referenceHash(value));
 }
 assert.equal(fingerprint(game.champions.slice(0,50)),'59d6e96ac788f2cc');
 for(const value of [Symbol(),()=>{}]){
  assert.equal(canonicalJSON(value),undefined);
  assert.throws(()=>fingerprint(value),TypeError);
 }
 assert.throws(()=>canonicalJSON({x:1n}),TypeError);
});

// Reconstruct the checked-in 16.22 result from its individual reviews. Use the
// old hash for each record and compare the complete result to its pre-wave digest.
function referenceBundledChanges(entry){
 const records=dependencyRecords(entry,catalog,game),changes=[];
 for(const [id,record] of Object.entries(records)){
  if(!entry.reviewBaseline||referenceHash(record)===entry.reviewBaseline[id])continue;
  const [kind,key]=id.split(':');
  const name=kind==='champion'?game.champions.find(c=>c.id===key)?.name:game.items[key]?.name;
  changes.push({kind,id:key,name:name||key,reason:'资料内容发生变化'});
 }
 for(const key of entry.champions||[entry.champion]){
  const champion=game.champions.find(c=>c.id===key);
  if(!changes.some(c=>c.kind==='champion'&&c.id===key)&&!mechanicSourceMatches(champion,game.patch,entry.reviewSourceAnchors?.[key],entry.reviewBaseline?.['champion:'+key])){
   changes.push({kind:'champion',id:key,name:champion.name,reason:'角色源变化或检测锚点缺失，需复核'});
  }
 }
 return changes;
}
function referenceBundledIssues(){
 const status={},loadoutStatus={},skillPlanStatus={},skillReviewTasks=[];
 for(const row of [...catalog.duos,...catalog.trios]){
  status[row.id]={invalid:false,stale:false,reasons:[],reviewedAt:row.reviewedAt,patch:row.patch,changedDependencies:[]};
 }
 for(const row of catalog.loadouts){
  const changedDependencies=referenceBundledChanges(row),patch=row.patch||catalog.patch;
  loadoutStatus[row.id]={invalid:false,stale:patch!==game.patch||changedDependencies.length>0,patch,reviewedAt:row.reviewedAt||catalog.reviewedAt,changedDependencies};
 }
 for(const row of catalog.skillPlans){
  const changedDependencies=referenceBundledChanges(row),reasons=[];
  if(row.patch!==game.patch)reasons.push(`加点整理版本 ${row.patch}，当前资料 ${game.patch}，待复核`);
  if(changedDependencies.length)reasons.push('技能资料变化：'+changedDependencies.map(c=>c.name).join('、'));
  skillPlanStatus[row.id]={invalid:false,stale:reasons.length>0,patch:row.patch,reviewedAt:row.reviewedAt,reasons,changedDependencies};
  if(reasons.length)skillReviewTasks.push({id:row.id,name:row.name,champion:row.champion,role:row.role,loadoutId:row.loadoutId,reasons,changedDependencies});
 }
 return {errors:[],status,loadoutStatus,reviewTasks:[],skillPlanStatus,skillReviewTasks,staleSkillPlans:48,staleLoadouts:74,stale:0,invalid:0};
}

test('the entire bundled catalog review matches the pre-index result within its time budget',()=>{
 const empty={skillPlans:[],duos:[],trios:[],loadouts:[],runes:{},links:[]};
 assert.deepEqual(catalogIssues(empty,{champions:[]}),catalogIssues(empty,{champions:[],runes:[]}));
 const expected=referenceBundledIssues();
 assert.equal(digest(expected),'60c452c2e943720a1358cddf64e9a35ab25eca40a31e791a4bfdb1ba8779c4b5');
 assert.deepEqual(catalogIssues(catalog,game),expected);
 const durations=[];
 for(let i=0;i<7;i++){
  const start=performance.now();
  catalogIssues(catalog,game);
  durations.push(performance.now()-start);
 }
 const median=durations.toSorted((a,b)=>a-b)[3];
 assert.ok(median<50,`Bundled catalog review median ${median.toFixed(2)} ms`);
});

test('indexed dependencies keep first matches and standalone calls see same-length in-place edits',()=>{
 const loadout={id:'l',champions:['A'],items:[1],boots:1,late:[],runes:['r']};
 const combo={members:[{champion:'A',loadoutId:'l'}]};
 const c={loadouts:[loadout,{...loadout,items:[2]}],runes:{r:{page:{selectedPerkIds:[3000,5008]}}}};
 const rune={id:3000,name:'r',shortDesc:'old'};
 const data={champions:[{id:'A',name:'a',stats:{n:1}},{id:'A',stats:{n:2}}],items:{1:{stats:{n:3}}},runes:[{slots:[{runes:[rune,{...rune,name:'duplicate'}]}]}]};
 const index=createCatalogReviewIndex(c,data),records=dependencyRecords(combo,c,data,index);
 assert.deepEqual(records['champion:A'],{stats:{n:1},mechanics:undefined});
 assert.deepEqual(records['rune:3000'],{name:'r',description:'old'});
 assert.deepEqual(Object.keys(records),['champion:A','item:1','rune:3000']);
 assert.equal(index.recordCache.get('champion:A'),records['champion:A']);
 combo.reviewBaseline=Object.fromEntries(Object.entries(records).map(([key,v])=>[key,referenceHash(v)]));
 assert.deepEqual(reviewBaseline(combo,c,data,index),combo.reviewBaseline);
 assert.equal(index.hashCache.get('champion:A'),combo.reviewBaseline['champion:A']);
 assert.deepEqual(dependencyChanges(combo,c,data,index),[]);
 data.champions[0].stats.n++;data.items[1].stats.n++;rune.shortDesc='new';
 assert.deepEqual(dependencyChanges(combo,c,data).map(d=>[d.kind,d.id]),[['champion','A'],['item','1'],['rune','3000']]);
 data.champions.reverse();c.loadouts.reverse();
 const next=dependencyRecords(combo,c,data);
 assert.equal(next['champion:A'].stats,data.champions[0].stats);
 assert.ok(Object.hasOwn(next,'item:2'));
});

test('a previously reviewed champion source observes in-place spell and character changes',()=>{
 const entry=catalog.duos[0],id=Object.keys(entry.reviewSourceAnchors)[0];
 const champion=structuredClone(game.champions.find(c=>c.id===id));
 const data={...game,champions:game.champions.map(c=>c.id===id?champion:c)};
 const changes=()=>dependencyChanges(entry,catalog,data).map(d=>[d.kind,d.id,d.reason]);
 assert.deepEqual(changes(),[]);assert.deepEqual(changes(),[]);
 const spell=champion.mechanicSource.spells[0],original=spell.tooltip;
 spell.tooltip+=' changed';assert.deepEqual(changes(),[['champion',id,'角色源变化或检测锚点缺失，需复核']]);
 spell.tooltip=original;assert.deepEqual(changes(),[]);
 const spells=champion.mechanicSource.spells;
 Object.defineProperty(spells,'some',{configurable:true,value:()=>true});
 assert.deepEqual(changes(),[['champion',id,'角色源变化或检测锚点缺失，需复核']]);
 delete spells.some;
 assert.deepEqual(changes(),[]);
 champion.mechanicSource.character.sha256='0'.repeat(64);
 assert.deepEqual(changes(),[['champion',id,'角色源变化或检测锚点缺失，需复核']]);
});

function recommendationCases(slots,champions,catalogStatus,patch){
 const board=roles=>slots().map(s=>({...s,party:roles.includes(s.role)}));
 const base={slots:slots(),champions,catalogStatus,patch,scope:'party',style:'fun',randomSeed:'phase1-diversity',minimumFitScore:60};
 const rolePools={mid:{mode:'only',heroes:['Ahri','Lux','Orianna','Zed']},bottom:{mode:'only',heroes:['Jhin','Ashe','Jinx','Ezreal']},support:{mode:'only',heroes:['Lulu','Lux','Nami','Nautilus']}};
 return [
  ['open',base],
  ['weighted',{...base,rolePools,style:'wild',randomSeed:'phase1-weighted',familiarityByRole:{mid:{member:'local',mass:.85,usage:{sampled:40,counts:{Ahri:30,Orianna:10}}}}}],
  ['tempo',{...base,rolePools,play:{tempo:'teamfight'},randomSeed:'',minimumFitScore:99}],
  ['solo',{...base,scope:'solo',slots:board([]),rolePools:{...rolePools,top:{mode:'only',heroes:['Garen','Teemo']},jungle:{mode:'only',heroes:['Vi','Amumu']}},minimumFitScore:0}],
 ];
}
const referenceRows={
 // SHA-256 over complete eager rows, every complete page, and replacements at 8fdface.
 open:['c539bfb7391609d1befd0a5293440cfa1d007efc1bcd40200eea80c5d3172c21','52ebf28693bd8fe1cb26c5f54ff12e3b9309df9800c1fd012d8519dab7980cd4','99fca319d5d50c9653d634fa967d444af6c08737a7edbd320b9367f2590fbd7c'],
 weighted:['b36340cc00ad4c96063b9eddb17ef00ce8eb6f0b8adf5e6f7a561f27e7b875cd','5360fa192896eba45861b9ea9431e9beee2286e3015a255bad2b2398d6d766fa','4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945'],
 tempo:['9e6956d9bd85f894d3923c7e16bffc703fcfe6038a0a0f984c6ce82d87dcb136','952d03315a3a6f804f461df1a9edd0dce6afcc464d16e1fb11628ad982760b42','c6d6577cde3139073c392f7f5dfe3c1ac5509738317703c17893e739d09dd3a5'],
 solo:['a524d76f3e714ec1fb9417bd166091df9e39160a65ca2038687416c5f1eb02ff','06a0276cfa3217db771987e8a78e8d0765630543ef79ff4706fb26a438f312e6','de379522a37d027cc9672ad14ce8a6b7a02def1b3faa48241a232d4ca174e952'],
};
test('seeded diversity, familiarity draws, community reservations, fit and replacement match eager pages through exhaustion',()=>{
 const status=catalogIssues(catalog,game).status;
 for(const [name,input] of recommendationCases(createSlots,game.champions,status,game.patch)){
  const ordinary=recommend({...input,limit:240});
  assert.deepEqual(recommend({...input,offset:7,limit:6}),ordinary.slice(7,13),name);
  const search=createRecommendationSearch(input),pages=[],sizes=[6,3,8,1,7];
  assert.equal(search.retain,true);
  assert.equal(search.communityAfter,'');
  let page;
  do{
   page=search.advance({limit:sizes[pages.length%sizes.length]});
   assert.equal(page.steps,page.rows.length);
   assert.equal(page.complete,true);
   assert.equal(page.preparationSteps,0);
   pages.push(page);
   assert.ok(pages.length<=300,'search should exhaust');
  }while(!page.exhausted);
  const first=pages[0].rows[0],replacements=replaceMember(first,first.targets[0],input);
  assert.deepEqual([digest(ordinary),digest(pages),digest(replacements)],referenceRows[name],name);
  assert.deepEqual(search.advance(),{rows:[],complete:true,exhausted:true,steps:0,preparationSteps:0});
 }
});

test('changing the caller\'s draft after page one preserves the captured page order and fit',()=>{
 const status=catalogIssues(catalog,game).status;
 const makeInput=()=>({slots:createSlots(),champions:game.champions,catalogStatus:status,scope:'party',patch:game.patch,minimumFitScore:0,includeCommunityRecommendations:false});
 const input=makeInput(),control=createRecommendationSearch(makeInput()),search=createRecommendationSearch(input);
 assert.deepEqual(search.advance(),control.advance());
 input.slots[2].locked=true;input.slots[2].champion='Ahri';
 input.fitSlots=input.slots;input.fitScope='bot';input.minimumFitScore=101;
 assert.deepEqual(search.advance(),control.advance());
});

test('warm public scores observe edits to the same roster across rerolls',()=>{
 const champions=structuredClone(game.champions),catalogStatus=catalogIssues(catalog,game).status;
 const input={slots:createSlots(),champions,catalogStatus,scope:'party',patch:game.patch,style:'balanced',randomSeed:'before'};
 const first=options=>createRecommendationSearch(options).advance({limit:6});
 const initial=first(input),picked=initial.rows[0].analysis.members[0].champion;
 const hero=champions.find(c=>c.id===picked);
 hero.info.difficulty=hero.info.difficulty===10?1:10;
 hero.stats.attackrange=hero.stats.attackrange>250?125:575;
 hero.mechanicSource.spells[0].tooltip+=' changed';
 const next={...input,randomSeed:'after',publicBans:['Teemo']};
 assert.deepEqual(first(next),first({...next,champions:structuredClone(champions)}));
});

test('duplicate champion IDs preserve the original filtering and scoring records',()=>{
 const jinx=game.champions.find(c=>c.id==='Jinx'),duplicate={...jinx,tags:[],info:{...jinx.info,difficulty:10}};
 const rolePools={bottom:{mode:'only',heroes:['Jinx']},support:{mode:'only',heroes:['Lulu']}};
 const [row]=recommend({slots:createSlots(),scope:'bot',style:'balanced',champions:[...game.champions,duplicate],rolePools,patch:game.patch});
 assert.equal(row.score,76.75);
 const member=row.analysis.members.find(m=>m.champion==='Jinx');
 assert.equal(member.c,duplicate);assert.equal(member.p.build,'fighter');assert.equal(member.p.difficulty,10);
});

test('retained pages preserve champion presentation and catalog eligibility across live updates',()=>{
 const champions=structuredClone(game.champions),status=catalogIssues(catalog,game).status;
 const input={slots:createSlots(),champions,catalogStatus:status,scope:'party',patch:game.patch,randomSeed:'test',minimumFitScore:0};
 const eager=createRecommendationSearch(input),retained=createRecommendationSearch(input);
 assert.deepEqual(retained.advance(),eager.advance());
 const next=eager.advance(),rendered=next.rows.map(row=>[row.id,row.contributions.map(c=>c.name),row.recommendationFit]);
 assert.ok(next.rows.some(row=>row.communityRecommendation));
 for(const hero of champions)hero.name+=' changed';
 try{
  configureCatalog({...catalog,duos:[],trios:[],linkReviews:[]});
  const page=retained.advance();
  assert.deepEqual(page.rows.map(row=>[row.id,row.contributions.map(c=>c.name),row.recommendationFit]),rendered);
  for(const {analysis} of page.rows)for(const member of analysis.members){
   assert.equal(member.c,champions.find(c=>c.id===member.champion));
  }
 }finally{configureCatalog(catalog);}
});

test('source rune lookup sees in-place changes between builds',async()=>{
 const {default:bundled}=await import('./fixtures/snapshot-16.22/builds.json',{with:{type:'json'}});
 const data={...game,runes:structuredClone(game.runes),builds:projectBuildSources(bundled.entries,DEFAULT_BUILD_SOURCE,game.patch)};
 const hero=data.champions.find(c=>c.id==='Ashe');
 const sourceOptions=()=>getBuild(hero,'bottom',data).runeOptions.filter(row=>row.source==='OP.GG');
 const options=sourceOptions(),page=options[0].page;
 assert.ok(options.length>1);
 const tree=data.runes.find(t=>t.id===page.primaryStyleId);
 const keystones=tree.slots[0].runes,index=keystones.findIndex(r=>r.id===page.selectedPerkIds[0]);
 keystones[index]={...keystones[index],name:'Changed keystone'};
 const secondary=data.runes.find(t=>t.id===page.subStyleId);
 secondary.name='Changed secondary';
 assert.equal(sourceOptions()[0].name,'Changed keystone · Changed secondary');
 assert.deepEqual(sourceOptions().map(row=>row.page),options.map(row=>row.page));
});

test('managed factory capture skips serialization across new actions and replaces stale idle callbacks',async t=>{
 let serializations=0,terminations=0;
 const watched={version:1};
 Object.defineProperty(watched,'toJSON',{value(){serializations++;return {version:this.version};}});
 const sent=[],worker={postMessage(m){sent.push(m);},terminate(){terminations++;}},timers=new Set();
 const runner=createRecommendationRunner(()=>worker,{setTimer:fn=>(timers.add(fn),fn),clearTimer:fn=>timers.delete(fn)});
 t.after(()=>runner.dispose());
 const input={catalog:watched,champions:[],builds:{v:1},pairStatistics:{},slots:[]};
 const start=(conditions,revision)=>runner.run({...input,...conditions},{snapshotRevision:revision,manualAcceptance:true});
 const reply=async task=>{
  worker.onmessage({data:{requestId:task.requestId,results:[],search:{handle:'handle',step:task.requestId,complete:true,exhausted:false}}});
  await task.promise;
 };
 const initial=start({},1);
 assert.equal(serializations,1);assert.equal(sent.at(-1).initialize,true);
 await reply(initial);
 assert.equal(timers.size,1);
 const [beforeAccept]=timers;
 assert.ok(initial.accept());
 assert.equal(timers.size,1);
 const [oldTimer]=timers;
 assert.notEqual(oldTimer,beforeAccept);
 beforeAccept();assert.equal(terminations,0);
 runner.invalidate();
 const reroll=start({style:'wild',randomSeed:'another click'},1);
 assert.equal(serializations,1);assert.equal(timers.size,0);assert.equal(sent.at(-1).initialize,false);
 oldTimer();await reply(reroll);oldTimer();
 assert.equal(terminations,0);assert.ok(reroll.accept());oldTimer();assert.equal(terminations,0);
 input.builds={v:2};
 const replaced=start({},1);assert.equal(serializations,2);assert.equal(sent.at(-1).initialize,true);await reply(replaced);replaced.accept();
 input.builds.v=3;
 const bumped=start({},2);assert.equal(serializations,3);assert.equal(sent.at(-1).initialize,true);await reply(bumped);bumped.accept();
 input.builds.v=4;
 const unmanaged=start({},null);assert.equal(serializations,4);assert.equal(sent.at(-1).initialize,true);
 const stopped=assert.rejects(unmanaged.promise,e=>e.cancelled===true);
 unmanaged.cancel();await stopped;assert.equal(terminations,1);assert.equal(timers.size,0);
});

test('manual recommendation results expire at 60 seconds and acceptance restarts the idle lifetime',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 const workers=[];
 const runner=createRecommendationRunner(()=>{
  const worker={terminated:false,postMessage(){},terminate(){this.terminated=true;}};
  workers.push(worker);return worker;
 });
 t.after(()=>runner.dispose());
 async function reply(){
  const task=runner.run({slots:[]},{manualAcceptance:true});
  workers.at(-1).onmessage({data:{requestId:task.requestId,results:[],
   search:{handle:'draft',step:1,complete:true,exhausted:false}}});
  await task.promise;return task;
 }
 const abandoned=await reply();
 t.mock.timers.tick(59_999);assert.equal(workers[0].terminated,false);
 t.mock.timers.tick(1);assert.equal(workers[0].terminated,true);
 assert.equal(abandoned.accept(),false);

 const accepted=await reply();
 t.mock.timers.tick(30_000);assert.ok(accepted.accept());
 t.mock.timers.tick(30_000);assert.equal(workers[1].terminated,false,'old pre-accept deadline');
 t.mock.timers.tick(29_999);assert.equal(workers[1].terminated,false);
 t.mock.timers.tick(1);assert.equal(workers[1].terminated,true,'60 seconds after acceptance');
});

test('historical group membership preserves visible order, team boundaries and duplicate-match scoping',()=>{
 const player=n=>'artificial_player_'+n,ids=Array.from({length:10},(_,n)=>player(n));
 const participants=ids.map((puuid,n)=>({id:n+1,puuid,teamId:n<5?100:200,team:n<5?'TEAM-100':'TEAM-200'}));
 const game=id=>({id,source:'sgp',region:'one',participants,completeTeams:true});
 const visible=[ids[3],ids[9],ids[2],ids[1],ids[8]];
 const group1=[ids[1],ids[2],ids[3]],group2=[ids[8],ids[9]];
 const keys=['sgp:one:1','sgp:one:2','sgp:two:1'];
 const expected=calculateTogetherTimes(keys.flatMap(id=>[{id,players:group1},{id,players:group2}]),visible,2);
 const actual=inferHistoricalGroups([game(1),game(1),game(2),{...game(1),region:'two'},{...game(3),completeTeams:false}],['invalid',...visible,ids[3]],2);
 assert.ok(expected.length>0);assert.deepEqual(actual,expected);
});
