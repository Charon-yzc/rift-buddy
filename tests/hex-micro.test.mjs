// Payload, geometry and privacy contracts use source-independent presentation rows.
import test from 'node:test';
import assert from 'node:assert/strict';
import {hexEconomyCells,hexEconomyView,hexMicroRoutesView,hexMicroLineView} from '../src/hex-micro-view.mjs';
import {publicEquipment} from '../src/core/scoreboard.mjs';
import fs from 'node:fs/promises';
import {HEX_WINDOWS,hexMicroPayload,hexMicroPlacement,hexMicroOffset,validateHexWindows} from '../src/core/hex-micro.mjs';
import {hexMicroRoutes} from '../src/core/hex-micro-routes.mjs';
import {validateGuideState,selectGuide} from '../src/core/guide.mjs';

const data={champions:[{id:'Ashe',name:'艾希'},{id:'Jhin',name:'烬'}],items:{'1001':{name:'鞋',gold:{total:300}},'2003':{name:'药',gold:{total:50}}}};
const image=(kind,id)=>`<img src="${kind}/${id}.png" alt="">`;
test('micro economy shows public holdings only; missing bags and unknown prices are never zero',()=>{
 const live={teamKnown:true,gold:999999,roster:[{champion:'Ashe',side:'ally',self:true,inventory:[{id:'1001',count:1},{id:'2003',count:2}],itemsKnown:true},{champion:'Jhin',side:'enemy',inventory:[],itemsKnown:false}]};
 const equipment=publicEquipment(data,live);assert.equal(hexEconomyCells(equipment,'ally')[0].value,400);assert.equal(hexEconomyCells(equipment,'enemy')[0].value,null);
 assert.equal(hexEconomyCells(equipment,'ally').length,5);assert.equal(hexEconomyCells(equipment,'ally')[1],null);
 live.roster[1].itemsKnown=true;assert.equal(hexEconomyCells(publicEquipment(data,live),'enemy')[0].value,0);
 live.roster[1].inventory=[{id:'9999',count:1}];assert.equal(hexEconomyCells(publicEquipment(data,live),'enemy')[0].value,null);
 assert.ok(hexEconomyCells(publicEquipment(data,{available:false}),'ally').every(p=>p===null));
 const html=hexEconomyView(equipment,image);assert.doesNotMatch(html,/999999/);assert.equal((html.match(/class="hex-economy-(icons|values)/g)||[]).length,4);assert.match(html,/>400</);
});

test('both economy layouts show full-team equipment totals and the signed ally difference',()=>{
 const ids=['Ashe','Jhin','Lux','Ahri','Sona'],fixture={...data,champions:ids.map(id=>({id,name:id}))};
 const roster=['ally','enemy'].flatMap(side=>ids.map(champion=>({champion,side,itemsKnown:true,inventory:[{id:side==='ally'?'1001':'2003',count:1}]})));
 const view=()=>{
  const model={mode:'rift',equipment:publicEquipment(fixture,{teamKnown:true,roster})};
  const payload=hexMicroPayload({model},'economy');
  return [hexEconomyView(payload.equipment,image),hexMicroLineView(payload,image)];
 };
 for(const html of view()){
  assert.match(html,/>我 1,500</);assert.match(html,/>敌 250</);
  assert.match(html,/data-economy-diff="ahead"[^>]*>\+1,250</);
  assert.match(html,/不含未花金币/);
  assert.equal(Number(html.match(/<meter[^>]*value="([^"]+)"/)?.[1]),1500/1750);
 }
 for(const row of roster.filter(row=>row.side==='enemy'))row.inventory=[{id:'1001',count:2}];
 for(const html of view())assert.match(html,/data-economy-diff="behind"[^>]*>-1,500</);
 for(const row of roster.filter(row=>row.side==='enemy'))row.inventory=[{id:'1001',count:1}];
 for(const html of view())assert.match(html,/data-economy-diff="tied"[^>]*>0</);
 roster.at(-1).itemsKnown=false;
 for(const html of view()){
  assert.match(html,/>我 1,500</);assert.match(html,/>敌 —</);
  assert.match(html,/data-economy-diff="pending"[^>]*>—</);
  assert.doesNotMatch(html,/<meter/);
  assert.match(html,/hex-economy-meter is-pending/);
 }
 fixture.items={...fixture.items,'3001':{name:'五位装备标价',gold:{total:12500}}};
 roster[0].inventory=[{id:'3001',count:1}];
 for(const html of view()){
  assert.match(html,/>12500</);
  assert.match(html,/aria-label="我方 13,700"[^>]*>我 13\.7k</);
 }
});

test('micro routes retain all paired icons and expose every route to scrolling',()=>{
 const routes=Array.from({length:4},(_,i)=>({id:'route-'+i,title:'路线'+i,patch:'16.20',augments:Array.from({length:9},(_,j)=>({id:i*10+j,name:'强化'+j,core:j===0,rarity:'kPrismatic'})),items:[{id:1001+i,name:'装备'+i,core:true}]}));
 const html=hexMicroRoutesView(routes,image);assert.equal((html.match(/class="hex-micro-route"/g)||[]).length,4);assert.equal((html.match(/data-micro-kind="augment"/g)||[]).length,36);assert.equal((html.match(/is-core/g)||[]).length,8);
 assert.match(html,/item\/1002.png/);assert.match(html,/augment\/20.png/);assert.match(html,/item\/1004.png/);assert.match(html,/路线0/);assert.match(html,/来源待核/);assert.doesNotMatch(html,/hex-micro-pin/);assert.match(html,/data-action="expand"/);
 assert.match(html,/data-micro-route="route-3"[^>]+ hidden/);
 assert.match(html,/data-rarity="is-prismatic"/);assert.match(html,/来源待核 · 16\.20/);
 assert.doesNotMatch(hexMicroRoutesView(routes,image,{expanded:true}),/ hidden>/);
});

test('one-line route keeps all paired icons and provenance',()=>{
 const route={id:'one',title:'方案',augments:Array.from({length:7},(_,i)=>({id:i,name:'强化'+i,core:i===0})),items:Array.from({length:8},(_,i)=>({id:i+100,name:'装备'+i,core:i===0})),card:{source:'作者',priority:'主Q副E'}};
 const html=hexMicroLineView({kind:'routes',routes:[route]},image);
 assert.equal((html.match(/data-micro-kind="augment"/g)||[]).length,7);assert.equal((html.match(/data-micro-kind="item"/g)||[]).length,8);assert.equal((html.match(/is-core/g)||[]).length,2);assert.match(html,/作者/);assert.match(html,/主Q副E/);
});

test('micro positions stay independent of Rift layout and follow the game display at both text scales',()=>{
 const area={x:-1920,y:0,width:1920,height:1040},game={x:-1800,y:40,width:1600,height:900};
 const small=hexMicroPlacement('economy',null,area,game),large=hexMicroPlacement('routes',null,area,game,1.25);
 assert.deepEqual(small,{x:-1788,y:96,width:246,height:198});assert.equal(large.width,225);assert.equal(large.height,80);assert.equal(large.y,96);
 const line=hexMicroPlacement('economy',null,{x:0,y:0,width:320,height:236},null,1.25,[],false,'line');
 assert.equal(line.width,320);assert.equal(line.height,157);
 const offset=hexMicroOffset({...large,x:-1600,y:120},area,game);assert.deepEqual(offset,{x:200,y:80});
 assert.equal(hexMicroPlacement('routes',offset,area,game).x,-1600);
 assert.deepEqual(validateHexWindows({economy:{x:10,y:20,width:900},routes:{x:Infinity,y:3},extra:'private'}),{economy:{x:10,y:20}});
 const original=selectGuide(null,{id:'Yasuo',role:'mid',mode:'hex'}),state=validateGuideState({...original,hexWindows:{economy:{x:10,y:20}},bounds:{x:500,y:50,width:400,height:700}});
 const next=selectGuide(state,{id:'Ashe',role:'bottom',mode:'rift'});assert.deepEqual(next.hexWindows,state.hexWindows);assert.deepEqual(next.bounds,state.bounds);
});

test('saved Hex window positions include the HUD without adding a micro window',()=>{
 assert.deepEqual(HEX_WINDOWS,['economy','routes']);
 const offsets={economy:{x:10,y:20},routes:{x:-40,y:50},hud:{x:-200,y:120}};
 assert.deepEqual(validateHexWindows({...offsets,hud:{...offsets.hud,width:900},other:{x:1,y:2}}),offsets);
 assert.deepEqual(validateHexWindows({economy:offsets.economy,routes:{x:Infinity,y:0},hud:{x:2,y:30000}}),{economy:offsets.economy});
 for(const hud of [{x:NaN,y:0},{x:'5',y:0},{x:2.5,y:0},{x:0}]){
  assert.equal(validateHexWindows({hud}),undefined);
 }
 const guide=selectGuide(null,{id:'Yasuo',role:'mid',mode:'hex'});
 const saved=validateGuideState({...guide,hexWindows:offsets});
 assert.deepEqual(saved.hexWindows,offsets);
 assert.deepEqual(selectGuide(saved,{id:'Ashe',role:'bottom',mode:'rift'}).hexWindows,offsets);
});

test('micro window fits recipe icons and full-width captions, scales and keeps narrow displays bounded',()=>{
 const area={x:0,y:0,width:1920,height:1080},route=(a,i)=>({augments:Array(a).fill({}),items:Array(i).fill({})});
 const narrow=hexMicroPlacement('routes',null,area,null,1,[route(1,3)]),full=hexMicroPlacement('routes',null,area,null,1,[route(7,8)]),line=hexMicroPlacement('routes',null,area,null,1,[route(7,8)],false,'line');
 assert.equal(narrow.width,282);assert.equal(narrow.x+narrow.width,1908);
 assert.equal(full.width,299);assert.equal(full.height,129);assert.equal(line.width,345);assert.equal(line.height,110);
 const references=hexMicroPlacement('routes',null,area,null,1,[route(1,4),route(0,4),route(0,4)]);
 assert.equal(references.height,255);
 assert.equal(hexMicroPlacement('routes',null,area,null,1,Array(30).fill(route(7,8)),true).height,480);
 assert.equal(hexMicroPlacement('routes',null,area,null,1.25,[route(7,8)],false,'line').width,432);
 const tiny={x:0,y:0,width:320,height:236};assert.equal(hexMicroPlacement('routes',null,tiny,null,1,[route(7,8)],false,'line').width,320);
});

test('micro payloads ignore timers, wallets and unrelated combat changes so stable hovers do not flicker',()=>{
 const value={referenceRevision:2,model:{mode:'hex',champion:{id:'Ashe',name:'艾希',private:'no'},matchId:'3',equipment:publicEquipment(data,{teamKnown:true,roster:[{champion:'Ashe',side:'ally',inventory:[{id:'1001',count:1}],itemsKnown:true}]})}};
 const before=hexMicroPayload(value,'economy');value.model.equipment.ally.players[0].items=[{id:'private'}];value.model.equipment.wallet=123;value.model.live={gameTime:200,gold:999};
 assert.deepEqual(hexMicroPayload(value,'economy'),before);assert.doesNotMatch(JSON.stringify(before),/private|wallet|gameTime/);
 value.model.equipment.ally.players[0].value=350;assert.notDeepEqual(hexMicroPayload(value,'economy'),before);
 assert.equal(hexMicroPayload({model:{mode:'rift'}},'routes').active,false);
 value.model.hexMicroRoutes=[{id:'old-hero'}];value.model.live={kind:'champion'};assert.deepEqual(hexMicroPayload(value,'routes').routes,[]);assert.match(hexMicroPayload(value,'routes').pending,/不符/);
});
