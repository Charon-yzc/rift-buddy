import assert from 'node:assert/strict';
import test from 'node:test';
import {buildCommunityRadar} from '../src/core/community-radar.mjs';
import {buildDataChannelsSummary} from '../src/core/data-channels-status.mjs';
import {renderHexRadar} from '../src/hex-radar-view.mjs';
import {renderHexRankingsTabs} from '../src/hex-rankings-view.mjs';

const patch='16.23';
const publishedAt='2026-11-28T12:00:00.000Z';
const videoUrl='https://www.bilibili.com/video/BV12vWG6gEY9';
const title='破盾狐火 <img src=x onerror=alert(1)>';
const author='狐狸攻略 <script>alert(1)</script>';
const itemIds=[6653,3116,3089,3137,3157];

function augmentStats(hero,combos){
 return {
  schema:1,champion:hero,patch,source:'Mayhem:Meta',
  sourceUrl:`https://mayhemmeta.com/champions/${hero.toLowerCase()}?patch=${patch}`,
  fetchedAt:publishedAt,
  rows:[{id:1045,rarity:'Gold',games:1234,withheld:false,winRate:53.75,baselineWinRate:51.5,pickRate:12}],
  combos,
 };
}

const data={
 patch,version:patch+'.1',
 champions:[{id:'Ahri',name:'阿狸'},{id:'Lux',name:'拉克丝'},{id:'Amumu',name:'阿木木'}],
 augments:[
  {id:1004,name:'回归基本功'},{id:1011,name:'终极强化'},
  {id:1045,name:'亲和之力'},{id:1048,name:'能量迸发'},{id:1088,name:'魔力涌动'},
 ],
 items:Object.fromEntries(itemIds.map((id,index)=>[id,{
  name:index===0?'兰德里的折磨 <测试>':`装备 ${id}`,maps:{12:true},inStore:true,gold:{purchasable:true},
 }])),
 hexBuilds:{
  Ahri:{augmentStats:augmentStats('Ahri',[{a:1045,b:1048,winRate:57,delta:5,pickRate:4}])},
  Amumu:{augmentStats:augmentStats('Amumu',[{a:1004,b:1011,winRate:49.5,delta:-2.25,pickRate:3}])},
 },
 hexItemStats:{patch,champions:{Ahri:{coreBuilds:[{items:[6653,3116,3089]}]}}},
};

const radar=buildCommunityRadar({
 data,publishedAt,now:Date.parse(publishedAt),
 candidates:[
  {source:'bilibili',hero:'Ahri',title,author,url:videoUrl,views:12000,augmentIds:[1045],itemIds},
  {source:'youtube',hero:'Lux',title:'星光连招',url:'https://www.youtube.com/watch?v=AbCdEf123_-',augmentIds:[1088]},
  {source:'douyin',hero:'Amumu',title:'绷带终极玩法',url:'https://v.douyin.com/abc123/',augmentIds:[1004,1011]},
 ].map(candidate=>({mode:'hex',publishedAt,...candidate})),
});
const syncedData={...data,communityRadar:radar};
const cards=html=>html.match(/<article class="hex-radar-card">[\s\S]*?<\/article>/gu)||[];
const titles=html=>cards(html).map(card=>card.match(/<h3 class="hex-radar-title">([^<]*)<\/h3>/u)[1]);
const escapedTitle='破盾狐火 &lt;img src=x onerror=alert(1)&gt;';
const comboTitle='亲和之力 + 能量迸发';

test('renders signed radar provenance, evidence, stats and safe source actions',()=>{
 const html=renderHexRadar({data:syncedData});
 assert.match(html,/自动发现 \+ 当版数据核验 · 补丁 16\.23 · 共 4 条（区别于人工精选） · B站 1 · YouTube 1 · 数据组合 1 · 抖音 1/u);
 assert.equal(cards(html).length,4);
 const [backed,combo,trending,warning]=cards(html);
 assert.match(backed,/src="\.\.\/data\/images\/champion\/Ahri\.png"/u);
 assert.match(backed,/hex-radar-source-tag">B站</u);
 assert.match(backed,/hex-radar-badge stat-backed">当版数据核验</u);
 assert.match(trending,/hex-radar-badge community-trending">社区热门</u);
 assert.match(warning,/hex-radar-badge conflict-warning">机制冲突警告</u);
 assert.match(backed,/hex-radar-evidence-scope">单卡当版统计（1,234 局）</u);
 assert.match(combo,/hex-radar-evidence-scope">当版双卡组合统计 · 「亲和之力 \+ 能量迸发」 · 组合局数未提供</u);
 assert.match(trending,/hex-radar-evidence-scope">社区思路，暂缺当版统计</u);
 assert.match(warning,/hex-radar-evidence-scope">当版双卡组合统计 · 「回归基本功 \+ 终极强化」 · 组合局数未提供</u);
 assert.match(backed,/data-action="augment-detail" data-id="1045".*augment\/1045\.png/u);
 assert.match(backed,/title="兰德里的折磨 &lt;测试&gt;".*item\/6653\.png/u);
 assert.equal((backed.match(/data-game-tooltip-kind="item"/gu)||[]).length,4);
 assert.doesNotMatch(backed,/item\/3157\.png/u);
 assert.match(backed,/胜率 <b>53\.75%/u);
 assert.match(backed,/hex-delta-pos">\+2\.25%/u);
 assert.match(warning,/hex-delta-neg">-2\.25%/u);
 assert.match(backed,/选取率 12\.00%/u);
 assert.match(backed,/1,234 场/u);
 assert.match(backed,/2026-11-28 · 12,000 次观看/u);
 assert.match(backed,/data-action="hex-rank-pick-hero" data-id="Ahri">看选卡/u);
 assert.ok(backed.includes(`data-action="link" data-url="${videoUrl}">原帖/视频`));
 assert.ok(backed.includes(escapedTitle));
 assert.ok(backed.includes('狐狸攻略 &lt;script&gt;alert(1)&lt;/script&gt;'));
 assert.ok(!backed.includes(title)&&!backed.includes(author));
 assert.doesNotMatch(html,/\bhref=/u);

 const invalidLinkData={...syncedData,communityRadar:{...radar,plays:[{...radar.plays[0],url:'https://example.com/'}]}};
 assert.doesNotMatch(renderHexRadar({data:invalidLinkData}),/data-action="link"/u);
});

test('names and escapes the only statistically backed augment in a multi-augment play',()=>{
 const unsafeName='亲和之力 <img src=x onerror=alert(1)>';
 const augments=data.augments.map(augment=>augment.id===1045?{...augment,name:unsafeName}:augment);
 const play={...radar.plays[0],augmentIds:[1048,1045,1088],summary:'本版本有其中一项强化的统计。 留好魅惑。'};
 const html=renderHexRadar({data:{...syncedData,augments,communityRadar:{...radar,plays:[play]}}});
 assert.match(html,/hex-radar-badge stat-backed">单卡有当版统计</u);
 assert.match(html,/hex-radar-evidence-scope">仅「亲和之力 &lt;img src=x onerror=alert\(1\)&gt;」有当版统计（1,234 局），其余搭配为社区思路</u);
 assert.match(html,/hex-radar-summary">留好魅惑。</u);
 assert.doesNotMatch(html,/本版本有其中一项强化的统计/u);
 assert.doesNotMatch(html,/<img src=x onerror=alert\(1\)>/u);
});

test('matches hero names, Chinese aliases, titles, authors and augment names',()=>{
 for(const [query,expected] of [
  ['阿狸',[escapedTitle,comboTitle]],
  ['  LUX  ',['星光连招']],
  ['光辉',['星光连招']],
  ['破盾狐火',[escapedTitle]],
  ['狐狸攻略',[escapedTitle]],
  ['能量迸发',[comboTitle]],
 ]){
  assert.deepEqual(titles(renderHexRadar({data:syncedData,query})),expected,query);
 }
 const html=renderHexRadar({data:syncedData,query:'" onfocus="alert(1)'});
 assert.match(html,/id="hex-radar-search" value="&quot; onfocus=&quot;alert\(1\)" placeholder="搜索英雄、套路或强化"/u);
 assert.match(html,/没有匹配的套路/u);
});

test('filters by present sources and verified evidence',()=>{
 const bySource=renderHexRadar({data:syncedData,source:'youtube'});
 assert.deepEqual(titles(bySource),['星光连招']);
 assert.match(bySource,/data-source="youtube" aria-pressed="true">YouTube/u);
 assert.doesNotMatch(bySource,/data-source="(?:deeparam|expcarry|manual)"/u);
 const verified=renderHexRadar({data:syncedData,statOnly:true});
 assert.deepEqual(titles(verified),[escapedTitle,comboTitle]);
 assert.match(verified,/data-action="hex-radar-stat-only" aria-pressed="true">仅看当版数据核验/u);
 assert.deepEqual(titles(renderHexRadar({data:syncedData,source:'bilibili',statOnly:true})),[escapedTitle]);
 assert.match(renderHexRadar({data:syncedData,source:'manual'}),/data-source="all" aria-pressed="true"/u);
});

test('uses current local statistics before sync or when the feed is empty or stale',()=>{
 for(const communityRadar of [undefined,{...radar,plays:[]},{...radar,patch:'16.22'}]){
  const html=renderHexRadar({data:{...data,communityRadar},source:'bilibili'});
  assert.match(html,/本地统计汇总 · 等待社区雷达同步 · 补丁 16\.23 · 共 1 条/u);
  assert.deepEqual(titles(html),[comboTitle]);
  assert.match(html,/data-source="mayhem-meta" aria-pressed="false">数据组合/u);
  assert.match(html,/data-source="all" aria-pressed="true"/u);
  assert.match(html,/item\/6653\.png/u);
  assert.doesNotMatch(html,/data-source="bilibili"/u);
  assert.match(html,/data-action="link" data-url="https:\/\/mayhemmeta\.com\/champions\/ahri\?patch=16\.23"/u);
 }
});

test('adds the community radar as the fourth Hex tab',()=>{
 const html=renderHexRankingsTabs('radar',null);
 assert.deepEqual([...html.matchAll(/data-tab="([^"]+)"/gu)].map(match=>match[1]),['handbook','champions','augments','radar']);
 assert.match(html,/data-tab="radar" aria-pressed="true">社区套路/u);
});

test('shows radar sync status as the seventh data channel',()=>{
 const current=buildDataChannelsSummary(syncedData);
 assert.equal(current.length,7);
 assert.deepEqual(current.at(-1),{
  id:'community-radar',label:'社区套路雷达',state:'ok',
  detail:'16.23 · 4 条套路 · B站 1 · YouTube 1 · 数据组合 1 · 抖音 1',
 });
 for(const communityRadar of [undefined,{...radar,plays:[]},{...radar,patch:'16.22'}]){
  assert.deepEqual(buildDataChannelsSummary({...data,communityRadar}).at(-1),{
   id:'community-radar',label:'社区套路雷达',state:'pending',detail:'等待服务端同步（本地可看数据组合）',
  });
 }
});
