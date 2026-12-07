import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import vm from 'node:vm';import {mockRawEog} from './fixtures/post-game.mjs';import {parsePostGameReport} from '../services/post-game.mjs';
async function rendererSource(){
 return (await fs.readFile('src/postgame.mjs','utf8'))
  .replace("import {applyPresentation} from './presentation-view.mjs';",'')
  .replace('export function render','function render');
}
test('the actual settlement service and renderer distinguish wins, losses and explicit remakes',async()=>{
 const root={innerHTML:'',addEventListener(){}},window={addEventListener(){}};const code=await rendererSource();const context=vm.createContext({document:{getElementById:()=>root},window});vm.runInContext(code,context);
 for(const [result,winningTeam] of [['win',100],['loss',200],['remake',null]]){
  const raw=structuredClone(mockRawEog);
  const own=raw.teams[0].players[0];
  own.summonerName='<img src=x onerror=alert(1)>';delete own.stats.LEVEL;delete raw.teams[0].stats.BARON_KILLS;
  for(const team of raw.teams)team.isWinningTeam=team.teamId===winningTeam;
  if(result==='remake'){
   raw.gameLength=170;raw.gameEndedInEarlySurrender=true;
   own.items=[1055,0,0,0,0,0,3340];
   for(const team of raw.teams)for(const p of team.players)Object.assign(p.stats,{CHAMPIONS_KILLED:0,NUM_DEATHS:0,ASSISTS:0});
  }
  const report=parsePostGameReport(raw,{own:{puuid:'own-puuid-123'}});
  assert.ok(report);
  context.render(report);
  const html=root.innerHTML;
  assert.ok(html.includes('data-result="'+result+'"'));
  assert.match(html,/&lt;img src=x/);assert.doesNotMatch(html,/<img src=x|WeGame分/);
  assert.match(html,/大龙 —/);assert.match(html,/postgame-level">—/);
  assert.equal((html.match(/class="postgame-player-row /g)||[]).length,10);
  assert.equal((html.match(/class="postgame-player-row is-self"/g)||[]).length,1);
  assert.match(html,/<img class="postgame-brand-mark" src="\.\.\/assets\/icon\.svg"/);
  assert.match(html,/data-action="review" data-game-id="5302198"/);
  if(result==='remake'){
   assert.match(html,/蓝色方 重开/);assert.match(html,/红色方 重开/);
   assert.match(html,/重开不计分 · Esc 关闭/);
   assert.match(html,/images\/item\/1055\.png/);assert.match(html,/参团 —/);
   assert.doesNotMatch(html,/胜方|败方|postgame-score-|postgame-badge-cluster|MVP|SVP|本地规则评分/);
  }else{
   assert.match(html,/本地规则评分 · 非官方评分 · Esc 关闭/);
   assert.match(html,/postgame-score-box" tabindex="0"/);assert.match(html,/postgame-score-detail/);
   assert.ok(html.includes('蓝色方 '+(result==='win'?'胜方':'败方')));
   assert.ok(html.includes('红色方 '+(result==='win'?'败方':'胜方')));
  }
 }
});

test('postgame applies live presentation without discarding a late bootstrap report or rerendering settled content',async()=>{
 let markup='',renderCount=0;
 const root={get innerHTML(){return markup;},set innerHTML(value){markup=value;renderCount++;},addEventListener(){}},applied=[];
 const {promise,resolve}=Promise.withResolvers();
 let onUpdate;
 const postGame={bootstrap:()=>promise,onUpdate:fn=>{onUpdate=fn;}};
 vm.runInNewContext(await rendererSource(),{
  document:{getElementById:()=>root},window:{postGame,addEventListener(){}},applyPresentation:value=>applied.push(value)
 });
 const daylight={theme:'daylight',textScale:1.25};
 onUpdate({presentationOnly:true,presentation:daylight});
 assert.equal(root.innerHTML,'');
 const report=parsePostGameReport(mockRawEog,{own:{puuid:'own-puuid-123'}});
 resolve({...report,presentation:{theme:'hextech',textScale:1}});
 await promise;
 assert.match(root.innerHTML,/本地规则评分/);
 assert.deepEqual(applied,[daylight]);
 assert.equal(renderCount,1);
 const settledMarkup=root.innerHTML;
 const iris={theme:'iris',textScale:1.1};
 onUpdate({presentationOnly:true,presentation:iris});
 assert.equal(root.innerHTML,settledMarkup);
 assert.equal(renderCount,1);
 assert.deepEqual(applied,[daylight,iris]);
});
