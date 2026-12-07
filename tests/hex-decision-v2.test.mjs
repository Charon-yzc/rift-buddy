import assert from 'node:assert/strict';
import test from 'node:test';
import game from '../data/game.json' with {type:'json'};
import {buildHexOwnedEquipmentPlan,evaluateHexOffers} from '../src/core/hex-augment-tiers.mjs';
import {hexOverlayState} from '../src/hex-overlay.mjs';
import {renderHexComparison} from '../src/hex-view.mjs';

const patch='16.23',version=patch+'.1';
const play={
 hero:'Sett',title:'腕豪 <社区> 搭配',source:'bilibili',url:'https://www.bilibili.com/video/BV12vWG6gEY9',
 augmentIds:[1152,1045,1048,1011,1058],itemIds:[3087],evidenceTier:'stat-backed',
 stats:{kind:'augment',augmentId:1152,winRate:60.61,games:2041,delta:5,pickRate:12},
 summary:'本版本有其中一项强化的统计。 保留位移，贴近后再开团。',
};
const data={
 ...game,patch,version,sources:{...game.sources,
  augmentDescriptions:`https://raw.communitydragon.org/${patch}/game/maps/modespecificdata/kiwi.bin.json`,
  augments:`https://raw.communitydragon.org/${patch}/plugins/rcp-be-lol-game-data/global/zh_cn/v1/augment-lists.json`,
  items:`https://ddragon.leagueoflegends.com/cdn/${version}/data/zh_CN/item.json`,
 },
 communityRadar:{patch,plays:[play,{...play,hero:'Lux',title:'仅限拉克丝'}]},
 hexItemStats:{patch,champions:{Sett:{firstItems:[{id:3087,winRate:50.8,games:7858}],coreBuilds:[]}}},
};

test('comparison attributes a five-card play to its measured card and requires a distinct owned partner',()=>{
 const args={data,hero:'Sett',options:[1045,1048],owned:[]};
 const single=renderHexComparison(args);
 assert.match(single,/单卡匹配/u);
 assert.doesNotMatch(single,/凑齐套路|仅限拉克丝/u);
 const paired=renderHexComparison({...args,owned:[1152]});
 assert.match(paired,/凑齐套路/u);
 assert.match(paired,/仅「钢化你心」有当版统计（2,041 局），其余搭配为社区思路 · 胜率 60\.61%/u);
 assert.match(paired,/腕豪 &lt;社区&gt; 搭配/u);
 const conflict=renderHexComparison({...args,owned:[1152,1004],options:[1011]});
 assert.match(conflict,/机制冲突警告/u);
 assert.doesNotMatch(conflict,/凑齐套路/u);
 assert.doesNotMatch(renderHexComparison({...args,data:{...data,communityRadar:{patch:'16.22',plays:[play]}}}),/社区套路匹配/u);
});

// Mount the actual renderer entry points with only their preload and DOM contracts.
const hudHeaderRect={x:0,y:0,width:188,height:28};
const hudClearRect={x:150,y:2,width:35,height:24};
function rendererHost(t,apiName){
 const list={
  scrollHeight:32,clientHeight:32,scrollTop:0,hasAttribute:()=>false,
  getBoundingClientRect:()=>({x:4,y:30,width:180,height:32,top:30,bottom:62}),
 };
 const remove={
  hasAttribute:key=>key==='data-remove-id',
  getBoundingClientRect:()=>({x:40,y:25,width:16,height:16,bottom:41}),
 };
 const header={hasAttribute:()=>false,getBoundingClientRect:()=>hudHeaderRect};
 const clear={hasAttribute:()=>false,getBoundingClientRect:()=>hudClearRect};
 const count={},details={innerHTML:''};
 const augments={
  firstElementChild:null,
  insertBefore(node){this.firstElementChild=node;},
 };
 const root={
  innerHTML:'',addEventListener(){},
  replaceChildren(){this.innerHTML='';augments.firstElementChild=null;},
  querySelector(selector){
   return this.innerHTML?{'.hud-augs':list,'.hud-count':count,'.hud-aug-list':augments,'.hud-details':details}[selector]:null;
  },
  querySelectorAll(selector){
   if(selector==='.hud-head, [data-remove-id], [data-action="clear"]'&&augments.firstElementChild)return [header,clear,remove];
   return [];
  },
 };
 let update,regions;
 const api={bootstrap:async()=>null,onUpdate:fn=>{update=fn;},regions:async rows=>{regions=rows;}};
 globalThis.window={[apiName]:api,addEventListener(){}};
 globalThis.document={getElementById:()=>root,addEventListener(){},createElement:()=>({children:[{},{},{},{setAttribute(){}}]})};
 const frames=[];
 globalThis.requestAnimationFrame=fn=>frames.push(fn);
 t.after(()=>{delete globalThis.window;delete globalThis.document;delete globalThis.requestAnimationFrame;});
 return {root,list,details,augments,render(value){update(value);frames.splice(0).forEach(fn=>fn());},regions:()=>regions};
}

test('OCR overlay retains per-card evidence and the manual pick on incomplete recognition',async t=>{
 const host=rendererHost(t,'hexScan');
 await import('../src/hex-scan.mjs');
 const owned=[1152],slots=[null,{id:1045},null];
 const verdict=evaluateHexOffers({data,hero:'Sett',offers:[1045],owned});
 const payload={kind:'cards',owned,slots,verdict};
 const original=structuredClone(payload);
 host.render(hexOverlayState(payload));
 const html=host.root.innerHTML;
 assert.equal(verdict.bestId,null);
 assert.match(html,/仅识别到 1\/3/u);
 assert.match(html,/凑齐套路/u);
 assert.match(html,/仅「钢化你心」有当版统计（2,041 局）/u);
 assert.match(html,/腕豪 &lt;社区&gt; 搭配/u);
 assert.doesNotMatch(html,/class="scan-best-tag"|建议刷新/u);
 assert.match(html,/data-pick-id="1045"/u);
 assert.deepEqual(payload,original);

 const conflict=evaluateHexOffers({data,hero:'Sett',offers:[1011],owned:[1004,1152]});
 host.render(hexOverlayState({...payload,slots:[{id:1011},null,null],verdict:conflict}));
 assert.match(host.root.innerHTML,/本局无法施放终极技能/u);
 assert.doesNotMatch(host.root.innerHTML,/凑齐套路/u);
});

test('HUD adds the exact first-item sample and passive cue, and clears them when the feed goes stale',async t=>{
 const host=rendererHost(t,'hexHud');
 await import('../src/hex-hud.mjs');
 const args={data,hero:'Sett',owned:[1152]};
 host.render(buildHexOwnedEquipmentPlan({...args,liveInventory:[]}));
 assert.match(host.details.innerHTML,/下一件推荐.*?item\/3087\.png.*?斯塔缇克电刃.*?首件 50\.8% · 7,858 局/u);
 assert.match(host.details.innerHTML,/Mayhem:Meta · 16\.23/u);
 assert.match(host.details.innerHTML,/保留位移，贴近后再开团/u);
 assert.match(host.augments.firstElementChild.innerHTML,/data-remove-id="1152"/u);
 const controls=[hudHeaderRect,hudClearRect,{x:40,y:30,width:16,height:11}];
 assert.deepEqual(host.regions(),controls);
 host.list.scrollHeight=96;
 host.render(buildHexOwnedEquipmentPlan({...args,data:{...data,hexItemStats:{...data.hexItemStats,patch:'16.22'},communityRadar:null}}));
 assert.doesNotMatch(host.details.innerHTML,/下一件推荐|保留位移|7,858|Mayhem:Meta/u);
 assert.deepEqual(host.regions(),[...controls,{x:4,y:30,width:180,height:32}]);
 host.render(null);
 assert.deepEqual(host.regions(),[]);
});
