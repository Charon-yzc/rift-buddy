import assert from 'node:assert/strict';
import test from 'node:test';
import {
  collectCommunityCandidates,
  fetchBilibiliHexVideos,
  fetchDeepAramKitchen,
  fetchExpCarryHexGuides,
  fetchYouTubeHexVideos,
  parseBilibiliSearchHtml,
  parseDeepAramKitchenHtml,
  parseExpCarryHtml,
  parseYouTubeAtomRss,
  parseYouTubeSearchHtml,
} from '../services/community-collectors.mjs';
import { verifyCommunityCandidate } from '../src/core/community-radar.mjs';

const ingestedAt = '2026-12-01T12:00:00.000Z';
const publishedAt = '2026-11-28T12:00:00.000Z';
const now = Date.parse(ingestedAt);
const clock = () => ingestedAt;
const bvid = 'BV12vWG6gEY9';
const youtubeId = 'AbCdEf123_-';
const expCarryUrl = 'https://expcarry.com/lol-aram-mayhem-builds';
const deepAramUrl = 'https://deeparam.com/kitchen';

function bilibiliFixture() {
  return String.raw`<!doctype html><html><head>
    <script>window.__NUXT__={hydrated:true};</script>
    <script type="text/javascript">
      window.__pinia=(function(a,b,c,d,e,f,g,h,i,j,k,l,m,n,o,p){
        return {search:{result:{video:[
          {type:a,bvid:b,title:c,description:d,tag:e,author:f,pubdate:g,play:h,mid:i,meta:j},
          {type:a,bvid:b,title:"Duplicate",description:null},
          {type:a,bvid:"BV12vWG6gEY8",title:"TFT 阿木木炼狱导管海克斯大乱斗",play:-1},
          {type:a,bvid:"BV12vWG6gEY7",title:"Ahri ranked guide",play:null}
        ]}},other:{enabled:k,missing:l,ignored:m,active:n,delta:o,unused:p}}
      }("video","BV12vWG6gEY9","<em class=\"keyword\">海克斯大乱斗</em>阿木木 &amp; 炼狱导管",
        '用<em class="keyword">大面具</em>\u002F冰杖 &lt;T&gt; &quot;搭配&quot; &#39;试试&#39;',
        "海克斯大乱斗,阿木木，攻略","作者 &amp; 同伴",${Date.parse(publishedAt) / 1000},1e5,-123,
        {label:"ignore }( text",nested:[true,false,null,void 0,undefined]},true,void 0,undefined,false,-3,null))
    </script><script>window.unrelated=true;</script>
  </head></html>`;
}

const runs = (...parts) => ({ runs: parts.map(text => ({ text })) });

function youtubeRenderer(videoId, viewCount, age, fields = {}) {
  return { videoRenderer: {
    videoId, title: runs('ARAM Mayhem ', 'Amumu / 炼狱导管'), ownerText: runs('Mayhem Lab'),
    viewCountText: { simpleText: viewCount }, publishedTimeText: { simpleText: age }, ...fields,
  } };
}

function youtubeFixture(renderers = [youtubeRenderer(youtubeId, '19,784次观看', '3 days ago')]) {
  const data = { contents: { twoColumnSearchResultsRenderer: { primaryContents: {
    sectionListRenderer: { contents: [{ itemSectionRenderer: { contents: renderers } }] },
  } } } };
  return `<script>var ytInitialData = ${JSON.stringify(data)};</script>`;
}

const atomFixture = `<?xml version="1.0" encoding="UTF-8"?>
  <feed xmlns="http://www.w3.org/2005/Atom" xmlns:yt="http://www.youtube.com/xml/schemas/2015"
    xmlns:media="http://search.yahoo.com/mrss/">
    <title>Channel title</title><author><name>Channel owner</name></author>
    <entry>
      <yt:videoId>${youtubeId}</yt:videoId>
      <title>Builds &amp; Augments</title><author><name>Atom &quot;Author&quot; &amp;lt;</name></author>
      <published>2026-11-28T20:00:00+08:00</published>
      <updated>2026-11-29T12:00:00+00:00</updated>
      <media:group><media:description>First &lt; Second &gt; Third &#39;Last&#39;</media:description></media:group>
    </entry>
    <entry><yt:videoId>invalid</yt:videoId><title>Invalid entry</title></entry>
  </feed>`;

const expCarryFixture = `<article>
  <div class="article-date">Updated: 21 Oct 2026</div>
  <h2>Ahri ARAM Mayhem build</h2>
  <p>Start with <strong>帽子</strong> &amp; an AP augment.</p>
  <ul><li>Save the reroll for your second choice.</li></ul>
  <h3>Jhin ARAM Mayhem build</h3><p>Go for attack damage.</p>
</article>`;

const deepAramFixture = `<main>
  <article><h2>Tickle Monster on Jhin</h2><p>Keep your distance.</p></article>
  <article><h3>Rabadon&#39;s Deathcap on Karma</h3><p>Stack AP &amp; shield allies.</p></article>
</main>`;

test('parses a Bilibili Pinia IIFE as data, including substitution, escapes and duplicates', () => {
  const posts = parseBilibiliSearchHtml(bilibiliFixture());
  assert.deepEqual(posts.map(post => post.id), [bvid, 'BV12vWG6gEY8', 'BV12vWG6gEY7']);
  assert.deepEqual(posts[0], {
    source: 'bilibili', id: bvid, title: '海克斯大乱斗阿木木 & 炼狱导管',
    description: '用大面具/冰杖 <T> "搭配" \'试试\'',
    tags: ['海克斯大乱斗', '阿木木', '攻略'], author: '作者 & 同伴',
    url: `https://www.bilibili.com/video/${bvid}/`, publishedAt, views: 100000, likes: null,
  });
});

test('Bilibili rejects executable arguments and does not read beyond the script', () => {
  const fixture = bilibiliFixture();
  const marker = '__communityCollectorsTestExecuted';
  const executable = fixture.replace('}("video",', `}((globalThis.${marker}=true,"video"),`);
  try {
    assert.deepEqual(parseBilibiliSearchHtml(executable), []);
    assert.equal(Object.hasOwn(globalThis, marker), false);
    assert.deepEqual(parseBilibiliSearchHtml(fixture.replace('}("video",', '}</script>("video",')), []);
  } finally {
    delete globalThis[marker];
  }
});

test('parses YouTube renderer runs, localized views and relative timestamps', () => {
  const html = youtubeFixture([
    youtubeRenderer(youtubeId, '19,784次观看', '2天前', {
      detailedMetadataSnippets: [{ snippetText: runs('Try {this}; ', 'build') }],
    }),
    youtubeRenderer('AbCdEf123_0', '1.2万次观看', '2周前', {
      descriptionSnippet: runs('Fallback description'),
      ownerText: undefined,
      shortBylineText: runs('Second author'),
    }),
    youtubeRenderer('AbCdEf123_1', '12K views', '3 days ago'),
    youtubeRenderer('AbCdEf123_2', 'No view count', '2 weeks ago'),
    youtubeRenderer('AbCdEf123_3', '42 views', '1个月前'),
    youtubeRenderer('AbCdEf123_4', 'Upcoming', 'Scheduled'),
    youtubeRenderer('invalid', '8 views', '1 day ago'),
  ]);
  const posts = parseYouTubeSearchHtml(html, { now });
  assert.deepEqual(posts[0], {
    source: 'youtube', id: youtubeId, title: 'ARAM Mayhem Amumu / 炼狱导管',
    description: 'Try {this}; build', tags: [], author: 'Mayhem Lab',
    url: `https://www.youtube.com/watch?v=${youtubeId}`, publishedAt: '2026-11-29T12:00:00.000Z',
    views: 19784, likes: null,
  });
  assert.equal(posts[1].description, 'Fallback description');
  assert.equal(posts[1].author, 'Second author');
  assert.deepEqual(posts.map(post => post.views), [19784, 12000, 12000, null, 42, null]);
  assert.deepEqual(posts.map(post => post.publishedAt), [
    '2026-11-29T12:00:00.000Z', '2026-11-17T12:00:00.000Z', publishedAt,
    '2026-11-17T12:00:00.000Z', '2026-11-01T12:00:00.000Z', null,
  ]);
});

test('parses individual YouTube Atom entries and their published timestamps', () => {
  assert.deepEqual(parseYouTubeAtomRss(atomFixture), [{
    source: 'youtube', id: youtubeId, title: 'Builds & Augments',
    description: "First < Second > Third 'Last'", tags: [], author: 'Atom "Author" &lt;',
    url: `https://www.youtube.com/watch?v=${youtubeId}`, publishedAt, views: null, likes: null,
  }]);
});

test('parses ExpCarry heading sections and an author-updated date', () => {
  const posts = parseExpCarryHtml(expCarryFixture, { clock });
  assert.deepEqual(posts.map(post => post.title), ['Ahri ARAM Mayhem build', 'Jhin ARAM Mayhem build']);
  const [ahri, jhin] = posts;
  assert.equal(ahri.source, 'expcarry');
  assert.equal(ahri.url, expCarryUrl);
  assert.equal(ahri.author, 'ExpCarry');
  assert.match(ahri.description, /Start with 帽子 & an AP augment\./u);
  assert.match(ahri.description, /Save the reroll/u);
  assert.doesNotMatch(ahri.description, /attack damage/u);
  assert.match(jhin.description, /Go for attack damage/u);
  assert.equal(ahri.publishedAt, null);
  assert.equal(ahri.editedAt, '2026-10-21T00:00:00.000Z');
  assert.equal(ahri.dateBasis, 'author-updated');
  assert.equal(ahri.ingestedAt, ingestedAt);
  assert.notEqual(ahri.id, jhin.id);
});

test('parses DeepARAM Kitchen card titles and confines descriptions to their cards', () => {
  const posts = parseDeepAramKitchenHtml(deepAramFixture, { clock });
  assert.deepEqual(posts.map(post => post.title), ['Tickle Monster on Jhin', "Rabadon's Deathcap on Karma"]);
  assert.deepEqual(posts.map(({ source, author, url, description, publishedAt, ingestedAt }) => ({
    source, author, url, description, publishedAt, ingestedAt,
  })), [
    { source: 'deeparam', author: 'DeepARAM', url: deepAramUrl,
      description: 'Keep your distance.', publishedAt: null, ingestedAt },
    { source: 'deeparam', author: 'DeepARAM', url: deepAramUrl,
      description: 'Stack AP & shield allies.', publishedAt: null, ingestedAt },
  ]);
  assert.notEqual(posts[0].id, posts[1].id);
});

test('filters DeepARAM Trap badges, titles and sections while keeping Cook builds', () => {
  const html = `<main>
    <h2>Build Traps</h2>
    <article><h3>Jhin stat loop</h3><p>Looks great on paper.</p></article>
    <h2>Cook Builds</h2>
    <article><h3>Tickle Monster on Jhin</h3><span>Trap</span><span>Stat loop</span></article>
    <article><h3>Deathcap on Karma</h3><p>trap Simulator vs real games</p></article>
    <article><h3>Greaves on Draven</h3><p>TrapSimulator vs real games</p></article>
    <article><h3>Trap: Greaves on Jinx</h3><p>Falls short in real games.</p></article>
    <article><h3>Runaan's on Kindred</h3><p>On paper.</p><span>Trap</span></article>
    <article><h3>Infernal Conduit on Teemo</h3><p>Cook: Extend the burn with Blackfire Torch.</p></article>
  </main>`;
  assert.deepEqual(parseDeepAramKitchenHtml(html, { clock }).map(post => post.title), ['Infernal Conduit on Teemo']);
});

test('filters DeepARAM pool-exclusion notices while keeping Cook builds', () => {
  const html = `<main>
    <article><h3>Alistar never gets Get Jinxed</h3><p>Get Jinxed is unavailable for Alistar.</p></article>
    <article><h3>Vayne NEVER GETS Back To Basics and 4 more</h3><p>These augments are unavailable.</p></article>
    <article><h3>Get Jinxed on Alistar</h3><span>Pool</span><span>Excluded augments</span></article>
    <article><h3>Back To Basics on Vayne</h3><p>Excluded: augment unavailable.</p></article>
    <article><h3>Draw Your Sword on Jhin</h3><p>Missing from the pool.</p></article>
    <article><h3>Lich Brain on Vladimir</h3><p>Cook: Stack ability power.</p></article>
  </main>`;
  assert.deepEqual(parseDeepAramKitchenHtml(html, { clock }).map(post => post.title), ['Lich Brain on Vladimir']);
});

test('Bilibili stops on a block, preserves already-fetched posts and deduplicates across keywords', async () => {
  const calls = [];
  const fetcher = async (url, init) => {
    calls.push(new URL(url));
    assert.equal(init.redirect, 'manual');
    const headers = new Headers(init.headers);
    assert.match(headers.get('user-agent') ?? '', /Mozilla\/5\.0/u);
    assert.equal(headers.get('accept-language'), 'zh-CN,zh;q=0.9');
    return calls.length < 3 ? new Response(bilibiliFixture()) : new Response(null, { status: 412 });
  };
  const result = await fetchBilibiliHexVideos({
    fetcher, keywords: ['海克斯大乱斗 套路', 'second', 'blocked', 'skip'], maxPerKeyword: 1,
  });
  assert.deepEqual(calls.map(url => url.searchParams.get('keyword')), ['海克斯大乱斗 套路', 'second', 'blocked']);
  for (const url of calls) {
    assert.equal(url.origin + url.pathname, 'https://search.bilibili.com/zh-Hans/all');
    assert.equal(url.searchParams.get('order'), 'pubdate');
  }
  assert.deepEqual(result.posts.map(post => post.id), [bvid]);
  assert.equal(result.blocked, 'HTTP 412');
});

test('Bilibili follows one redirect to either pinned search path', async () => {
  for (const [status, location] of [
    [302, '/all?keyword=Hex&order=pubdate'],
    [307, 'https://search.bilibili.com/zh-Hans/all?keyword=Hex&order=pubdate'],
  ]) {
    const calls = [];
    const result = await fetchBilibiliHexVideos({
      keywords: ['Hex'],
      fetcher: async (url, init) => {
        calls.push([String(url), init.redirect]);
        return calls.length === 1
          ? new Response(null, { status, headers: { location } })
          : new Response(bilibiliFixture());
      },
    });
    const initial = 'https://search.bilibili.com/zh-Hans/all?keyword=Hex&order=pubdate';
    assert.deepEqual(calls, [[initial, 'manual'], [new URL(location, initial).href, 'error']]);
    assert.equal(result.posts[0].id, bvid);
    assert.equal(result.error, undefined);
  }
});

test('Bilibili rejects redirects outside the pinned search endpoint and any second hop', async () => {
  for (const location of ['https://example.com/all', '//evil.bilibili.com/all', '/about', '/zh-Hans/all/', null]) {
    let calls = 0;
    const result = await fetchBilibiliHexVideos({
      keywords: ['Hex'],
      fetcher: async () => {
        calls++;
        return new Response(null, { status: 301, headers: location ? { location } : {} });
      },
    });
    assert.equal(calls, 1, location);
    assert.deepEqual(result.posts, []);
    assert.match(result.error, /Rejected Bilibili search redirect/u);
  }

  const redirects = [];
  const result = await fetchBilibiliHexVideos({
    keywords: ['Hex'],
    fetcher: async (_url, init) => {
      redirects.push(init.redirect);
      const location = redirects.length === 1 ? '/all' : '/zh-Hans/all';
      return new Response(null, { status: 308, headers: { location } });
    },
  });
  assert.deepEqual(redirects, ['manual', 'error']);
  assert.deepEqual(result.posts, []);
  assert.match(result.error, /HTTP 308/u);
});

test('YouTube combines search and Atom posts and stops remaining work on HTTP 429', async () => {
  const channelId = 'UC1234567890123456789012';
  const rssId = 'AbCdEf123_R';
  const calls = [];
  const fetcher = async (url, init) => {
    calls.push(new URL(url));
    assert.equal(init.redirect, 'error');
    return calls.at(-1).pathname === '/results'
      ? new Response(youtubeFixture())
      : new Response(atomFixture.replace(youtubeId, rssId));
  };
  const result = await fetchYouTubeHexVideos({ fetcher, keywords: ['Hex builds'], channelIds: [channelId], now });
  assert.equal(calls.length, 2);
  assert.ok(calls.some(url => url.searchParams.get('search_query') === 'Hex builds'));
  assert.ok(calls.some(url => url.pathname === '/feeds/videos.xml' && url.searchParams.get('channel_id') === channelId));
  assert.deepEqual(result.posts.map(post => post.id).sort(), [youtubeId, rssId].sort());
  assert.equal(result.blocked, null);

  let blockedCalls = 0;
  const blocked = await fetchYouTubeHexVideos({
    fetcher: async () => { blockedCalls++; return new Response(null, { status: 429 }); },
    channelIds: [channelId], now,
  });
  assert.equal(blockedCalls, 1);
  assert.deepEqual(blocked.posts, []);
  assert.equal(blocked.blocked, 'HTTP 429');
});

test('guide fetchers treat blocks as terminal and enforce the 4 MB response limit', async () => {
  let calls = 0;
  const blocked = await fetchDeepAramKitchen({
    fetcher: async (url, init) => {
      calls++;
      assert.equal(String(url), deepAramUrl);
      assert.equal(init.redirect, 'error');
      return new Response(null, { status: 403 });
    },
    clock,
  });
  assert.equal(calls, 1);
  assert.deepEqual(blocked, { posts: [], blocked: 'HTTP 403' });

  let cancelled = false;
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(expCarryFixture));
      controller.enqueue(new Uint8Array(4 * 1024 * 1024));
    },
    cancel() { cancelled = true; },
  });
  await assert.rejects(fetchExpCarryHexGuides({
    fetcher: async () => new Response(body),
    clock,
  }), /(?:size|large|limit|bytes)/iu);
  assert.equal(cancelled, true);
});

test('collects and verifies Hex candidates after an earlier source is blocked', async () => {
  const data = {
    patch: '16.23', champions: [{ id: 'Ahri' }, { id: 'Amumu' }],
    augments: [{ id: 1045, name: '炼狱导管' }],
    items: {
      3089: { id: 3089, name: '灭世者的死亡之帽', maps: { 12: true }, inStore: true },
      6653: { id: 6653, name: '兰德里的折磨', maps: { 12: true }, inStore: true },
    },
  };
  const calls = [];
  const fetcher = async (url, init) => {
    const { hostname } = new URL(url);
    calls.push(hostname);
    assert.equal(init.redirect, hostname === 'search.bilibili.com' ? 'manual' : 'error');
    if (hostname === 'deeparam.com') return new Response(null, { status: 403 });
    if (hostname === 'search.bilibili.com') return new Response(bilibiliFixture());
    if (hostname === 'www.youtube.com') return new Response(youtubeFixture());
    if (hostname === 'expcarry.com') return new Response(expCarryFixture.split('<h3>')[0] + '</article>');
    throw Error(`Unexpected request for ${url}`);
  };
  const { candidates, stats } = await collectCommunityCandidates({
    data, fetcher, sources: ['deeparam', 'bilibili', 'youtube', 'expcarry'], intervalMs: 20, clock,
    sleep: async ms => { calls.push(ms); },
  });

  assert.deepEqual(calls, [
    'deeparam.com', 20, 'search.bilibili.com', 'search.bilibili.com', 'search.bilibili.com',
    20, 'www.youtube.com', 'www.youtube.com', 20, 'expcarry.com',
  ]);
  const sourceStats = (fetched, extracted, blocked = null) => ({ fetched, extracted, blocked, error: null });
  assert.deepEqual(stats, { bySource: {
    deeparam: sourceStats(0, 0, 'HTTP 403'), bilibili: sourceStats(3, 1),
    youtube: sourceStats(1, 1), expcarry: sourceStats(1, 1),
  }, totalFetched: 5, totalExtracted: 3 });
  assert.deepEqual(candidates.map(post => post.source), ['bilibili', 'youtube', 'expcarry']);
  for (const candidate of candidates) {
    assert.equal(candidate.mode, 'hex');
    assert.equal(candidate.ingestedAt, ingestedAt);
    const play = verifyCommunityCandidate(candidate, data, { now });
    assert.ok(play, candidate.title);
    assert.equal(play.evidenceTier, 'community-trending');
  }
});

test('records a network error and continues collecting the next source', async () => {
  const calls = [];
  const { candidates, stats } = await collectCommunityCandidates({
    data: { champions: [], augments: [], items: {} },
    sources: ['expcarry', 'deeparam'], intervalMs: 0, clock,
    fetcher: async url => {
      calls.push(String(url));
      if (String(url) === expCarryUrl) throw Error('mock connection failed');
      return new Response('<main></main>');
    },
  });
  assert.deepEqual(calls, [expCarryUrl, deepAramUrl]);
  assert.deepEqual(candidates, []);
  assert.equal(stats.bySource.expcarry.blocked, null);
  assert.match(stats.bySource.expcarry.error, /mock connection failed/u);
  assert.deepEqual(stats.bySource.deeparam, { fetched: 0, extracted: 0, blocked: null, error: null });
});
