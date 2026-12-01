import assert from 'node:assert/strict';
import test from 'node:test';
import { buildEntityIndex } from '../src/core/community-extractor.mjs';
import { verifyCommunityCandidate } from '../src/core/community-radar.mjs';
import { fingerprint } from '../src/core/content-fingerprint.mjs';
import { pairApiUrl, pairSourceUrl } from '../src/core/pair-statistics.mjs';
import {
  captureRiftMechanicBaseline, detectTranscriptMode, extractPlaystylesFromTranscript,
  normalizeTranscriptText, revalidateHexPlays, revalidateRiftCombos, splitTranscriptSections,
} from '../src/core/transcript-playstyles.mjs';
import {
  buildLlmExtractionPrompt, extractPlaystylesWithLlm, validateLlmExtractionOutput,
} from '../services/subtitle-llm-extractor.mjs';

const patch = '16.22';
const clock = () => '2026-11-12T12:00:00.000Z';
const now = Date.parse(clock());
const post = {
  id: 'BV12vWG6gEY9', source: 'bilibili', url: 'https://www.bilibili.com/video/BV12vWG6gEY9/',
  title: '一拳超人腕豪', description: '', tags: [], author: '讲解员', publishedAt: null, transcriptSource: 'subtitle',
};

function snapshot() {
  const champions = [
    ['Sett', '腕豪'], ['Yasuo', '亚索'], ['Malphite', '墨菲特'], ['Lucian', '卢锡安'],
    ['Nami', '娜美'], ['Diana', '黛安娜'], ['Smolder', '斯莫德'],
  ].map(([id, name], key) => ({ id, name, key: key + 1, mechanics: { engage: { knockup: id === 'Malphite' } } }));
  const augments = [
    [1048, '珠光护手'], [1045, '炼狱导管'], [1058, '秘术冲拳'], [1004, '回归基本功'],
    [1011, '终极刷新'], [3018, '停用强化'],
  ].map(([id, name]) => ({ id, name, key: `ARAM_Augment${id}`, catalogEnabled: id !== 3018 }));
  const items = Object.fromEntries([
    [6653, '兰德里的苦楚', [12, 11]], [3084, '心之钢', [12]], [3031, '无尽之刃', [11]],
    [9991, '峡谷样品', [11]], [9992, '下架装备', [11, 12]],
  ].map(([id, name, maps]) => [id, {
    id, name, inStore: id !== 9992, maps: Object.fromEntries(maps.map(map => [map, true])),
    gold: { purchasable: true },
  }]));
  const hexBuilds = { Sett: { augmentStats: {
    schema: 1, patch, champion: 'Sett', source: 'Mayhem:Meta', fetchedAt: clock(),
    sourceUrl: `https://mayhemmeta.com/champions/sett?patch=${patch}`,
    rows: [1048, 1045].map(id => ({
      id, rarity: 'Gold', games: 150, withheld: false, winRate: id === 1048 ? 55 : 48,
      baselineWinRate: 51, pickRate: 9,
    })),
  } } };
  const source = { region: 'global', tier: 'emerald_plus' };
  const entry = (id, role, other, otherRole, games, wins) => ({
    champion: id, role, sourceUrl: pairSourceUrl(id, role, source, patch),
    url: pairApiUrl(champions.find(c => c.id === id).key, role, source, patch),
    rawSha256: 'a'.repeat(64), fetchedAt: clock(), pairs: [{ champion: other, role: otherRole, games, wins }],
  });
  return {
    patch, champions, augments, items, hexBuilds,
    sources: { augmentDescriptions: `https://raw.communitydragon.org/${patch}/game/maps/modespecificdata/kiwi.bin.json` },
    pairStatistics: { snapshots: [{ schema: 1, source: 'OP.GG', ...source, patch, entries: [
      entry('Malphite', 'top', 'Yasuo', 'mid', 200, 108),
      entry('Yasuo', 'mid', 'Malphite', 'top', 190, 102),
      entry('Lucian', 'bottom', 'Nami', 'support', 100, 46),
    ] }] },
  };
}

test('NFKC and the subtitle vocabulary repair all specified mishearings', () => {
  const words = [
    ['猪光护手 珠光护守', '珠光护手 珠光护手'], ['大面积', '大面具'],
    ['炼狱岛管 炼狱道管 练狱导管', '炼狱导管 炼狱导管 炼狱导管'],
    ['秘术重拳 秘术冲全', '秘术冲拳 秘术冲拳'], ['虚幻五器 虚环武器', '虚幻武器 虚幻武器'],
    ['回归基木功 回归记本功', '回归基本功 回归基本功'], ['心之刚 冰账 冰仗', '心之钢 冰杖 冰杖'],
    ['无尽之认 海克斯大乱鬥 海克斯大乱豆 大乱豆', '无尽之刃 海克斯大乱斗 海克斯大乱斗 大乱斗'],
    ['海豆 小火隆 尖端发明佳', '海斗 小火龙 尖端发明家'], ['全心未你 会心智疗', '全心为你 会心治疗'],
    ['尤里咔 坦克引勤 单曲红仁', '尤里卡 坦克引擎 单曲红人'],
    ['影炎 影颜 物转罚 法转五 Ｔ０', '影焰 影焰 物转法 法转物 T0'],
  ];
  for (const [input, expected] of words) assert.equal(normalizeTranscriptText(input), expected);
});

test('local Whisper repairs Hex names and preserves numeric uses of 万', () => {
  const words = [
    ['秘书冲拳 回归机本宫', '秘术冲拳 回归基本功'],
    ['无限循环网铺 旋转之圣', '无限循环往复 旋转至胜'],
    ['武生暴起 鼓声爆起 最后快感', '鼓声暴起 鼓声暴起 罪恶快感'],
    ['大万 弹跳密封 异力不倒', '大腕 弹跳蜜蜂 屹立不倒'],
    ['暗影集奔 灵魂月流 围块不破', '暗影疾奔 灵魂乐流 唯快不破'],
    ['命运武器 升级无尽 爆击律动', '命运之武器 升级：无尽之刃 暴击律动'],
    ['升级无尽之刃 升级无尽之认', '升级：无尽之刃 升级：无尽之刃'],
    ['十万 一万 五百万 万一', '十万 一万 五百万 万一'],
  ];
  for (const [input, expected] of words) assert.equal(normalizeTranscriptText(input), expected);
});

test('mode detection considers metadata, English and normalized speech independently', () => {
  for (const [fields, mode] of [
    [{ tags: ['ARAM MAYHEM'] }, 'hex'], [{ text: '海豆教学' }, 'hex'],
    [{ description: '上单对线' }, 'rift'], [{ text: 'bot lane synergy' }, 'rift'],
    [{ title: '棱彩强化', tags: ['双排'] }, 'mixed'], [{ title: '一拳超人腕豪' }, 'unknown'],
  ]) assert.equal(detectTranscriptMode(fields), mode);
});

test('section boundaries use spoken lists and six seconds of silence; preserve observed time ranges', () => {
  const segments = [
    { start: 3, end: 5, text: '第一套 腕豪' }, { start: 10, end: 12, text: '拿珠光' },
    { start: 18, end: 20, text: '小火龙的出装' }, { start: 20, end: 22, text: '下一套 皎月' },
  ];
  const sections = splitTranscriptSections({ segments });
  assert.deepEqual(sections.map(s => [s.startSec, s.endSec]), [[3, 12], [18, 20], [20, 22]]);
  assert.match(sections[0].text, /腕豪[\s\S]*珠光/u);
  for (const text of ['No. 1 腕豪\n2、皎月\n3) 亚索', 'combo #1 腕豪 combo 2 皎月 combo #3 亚索']) {
    assert.equal(splitTranscriptSections({ text }).length, 3);
  }
  assert.equal(splitTranscriptSections({ text: Array.from({ length: 50 }, (_, i) => `第${i + 1}套 腕豪`).join('\n') }).length, 12);
  const capped = Array.from({ length: 12 }, (_, i) => ({ start: i * 8, end: i * 8 + 1, text: '讲解' }));
  capped.push({ start: 100, end: 110, text: '过场，下一套 皎月，下一套 腕豪' });
  assert.equal(splitTranscriptSections({ segments: capped }).length, 12);
});

test('a title-only hero and speech-only build produce a radar-verifiable current-patch play', () => {
  const data = snapshot(), transcript = '海豆选猪光护手，装备大面积和心之刚。';
  const result = extractPlaystylesFromTranscript({ data, index: buildEntityIndex(data), post, transcript, clock });
  assert.equal(result.hexCandidates.length, 1);
  const [candidate] = result.hexCandidates;
  assert.equal(candidate.hero, 'Sett');
  assert.deepEqual(candidate.augmentIds, [1048]);
  assert.deepEqual(candidate.itemIds, [6653, 3084]);
  assert.equal(candidate.transcriptSource, 'subtitle');
  const expected = verifyCommunityCandidate(candidate, data, { now });
  assert.equal(expected.evidenceTier, 'stat-backed');
  assert.deepEqual(result.hexPlays[0].stats, expected.stats);
  assert.equal(result.rejectedHex.length, 0);
});

test('pauses and references to an opponent preserve a single title hero’s spoken build', () => {
  const data = snapshot();
  const segments = [
    { start: 0, end: 4, text: '海斗选珠光护手。' },
    { start: 12, end: 18, text: '出大面积。这局对手是亚索。' },
  ];
  const result = extractPlaystylesFromTranscript({ post, segments, data, clock });
  assert.deepEqual(result.hexCandidates.map(c => [c.hero, c.augmentIds, c.itemIds]), [['Sett', [1048], [6653]]]);
  assert.deepEqual(result.hexPlays, result.hexCandidates.map(candidate => verifyCommunityCandidate(candidate, data, { now })));
});

test('a Vayne ASR build survives casual numbering and stray champion aliases', async t => {
  const data = snapshot();
  data.champions.push({ id: 'Vayne', name: '薇恩' }, { id: 'Jax', name: '贾克斯' }, { id: 'MasterYi', name: '易' });
  data.augments = [
    { id: 3018, name: '大腕', key: 'BigShot' },
    { id: 3081, name: '命运之武器', key: 'WeaponOfDestiny' },
    { id: 3048, name: '弹跳蜜蜂', key: 'BouncingBees' },
    { id: 3078, name: '鼓声暴起 低音轰鸣', key: 'TheBoomAndTheBass' },
  ];
  data.items[3031].maps[12] = true;
  const vaynePost = {
    ...post, id: 'BV19jyYz1Eou', url: 'https://www.bilibili.com/video/BV19jyYz1Eou/',
    title: '海斗大腕暴击流VN！一个Q技能瞬间秒人！', transcriptSource: 'local-asr',
  };

  for (const [name, subject, startSec] of [
    ['resolve the timestamped section when speech mentions Vayne', '薇恩', 4],
    ['fall back to the whole video when only the title names Vayne', '这套', 0],
  ]) {
    await t.test(name, () => {
      const segments = [
        { start: 0, end: 4, text: '今天给大家讲海斗暴击流。' },
        {
          start: 4, end: 22,
          text: `第一个都是刷新彩色海克斯。${subject}的核心海克斯是大万，金色推荐命运武器和鼓声爆起，很容易刷到弹跳密封。无尽是核心，这个武器搭配起来很舒服。`,
        },
      ];
      const result = extractPlaystylesFromTranscript({ post: vaynePost, segments, data, clock });
      assert.deepEqual(result.hexCandidates.map(c => [c.hero, c.augmentIds, c.itemIds, c.startSec, c.endSec]), [
        ['Vayne', [3018, 3081, 3078, 3048], [3031], startSec, 22],
      ]);
      assert.deepEqual(result.hexPlays.map(play => play.hero), ['Vayne']);
      assert.deepEqual(result.rejectedHex, []);
    });
  }
});

test('separate playlist builds keep timestamps and excerpts; repeated builds collapse by hero and augments', () => {
  const segments = [
    { start: 2, end: 8, text: '第一套 腕豪 猪光护手 大面积' },
    { start: 8, end: 17, text: '第二套 小火隆 炼狱岛管' },
    { start: 17, end: 24, text: '第三套 皎月 秘术重拳' },
    { start: 24, end: 30, text: '第四套 腕豪 珠光护手' },
  ];
  const result = extractPlaystylesFromTranscript({ data: snapshot(), post: { ...post, title: '海斗4.0五套T0组合' }, segments, clock });
  assert.deepEqual(result.hexCandidates.map(c => [c.hero, c.augmentIds, c.startSec, c.endSec]), [
    ['Sett', [1048], 2, 8], ['Smolder', [1045], 8, 17], ['Diana', [1058], 17, 24],
  ]);
  assert.match(result.hexCandidates[1].excerpt, /小火龙.*炼狱导管/u);
  assert.equal(result.hexPlays.length, 3);
  assert.equal(result.riftCombos.length, 0);
});

test('an explicit playlist keeps distinct spoken heroes under a single-hero title', () => {
  const segments = [
    { start: 0, end: 8, text: '第一套 小火隆 炼狱岛管。' },
    { start: 8, end: 16, text: '第二套 皎月 秘术重拳。' },
  ];
  const result = extractPlaystylesFromTranscript({ data: snapshot(), post: { ...post, title: '海斗腕豪封面，两套玩法' }, segments, clock });
  assert.deepEqual(result.hexCandidates.map(c => [c.hero, c.augmentIds, c.startSec, c.endSec]), [
    ['Smolder', [1045], 0, 8], ['Diana', [1058], 8, 16],
  ]);
});

test('TFT, mobile and skin-shop posts are filtered before either track', () => {
  for (const noise of ['云顶之弈', 'Wild Rift', '神话商店']) {
    const result = extractPlaystylesFromTranscript({ data: snapshot(), post, transcript: `${noise} 海斗珠光护手。双排亚索+石头人。`, clock });
    for (const key of ['hexCandidates', 'hexPlays', 'riftCombos']) assert.deepEqual(result[key], []);
  }
  const result = extractPlaystylesFromTranscript({ data: snapshot(), post, clock, transcript: '海斗教学',
    segments: [{ start: 0, end: 12, text: '手游亚索双排' }] });
  assert.deepEqual(result.hexCandidates, []);
  assert.deepEqual(result.riftCombos, []);
});

test('a mixed video scopes augment picks and Rift pair evidence to their respective sections', () => {
  const segments = [
    { start: 0, end: 8, text: '第一套 海斗腕豪选珠光护手。' },
    { start: 8, end: 16, text: '第二套 双排亚索和石头人，击飞联动。' },
  ];
  const result = extractPlaystylesFromTranscript({ data: snapshot(), post: { ...post, title: '两套玩法' }, segments, clock });
  assert.equal(result.mode, 'mixed');
  assert.deepEqual(result.hexPlays.map(p => p.hero), ['Sett']);
  assert.deepEqual(result.riftCombos.map(c => c.heroes), [['Yasuo', 'Malphite']]);
  assert.equal(result.riftCombos[0].startSec, 8);
  const splitBySilence = extractPlaystylesFromTranscript({ data: snapshot(), post: { ...post, title: '海斗腕豪和峡谷教学' },
    clock, segments: [
      { start: 0, end: 4, text: '海斗腕豪选珠光护手。' },
      { start: 12, end: 18, text: '峡谷下路出大面具。' },
    ] });
  assert.deepEqual(splitBySilence.hexPlays.map(p => [p.hero, p.augmentIds, p.itemIds]), [['Sett', [1048], []]]);
});

test('Hex revalidation uses current entities, observation age, patch and Mayhem evidence', () => {
  const data = snapshot();
  const candidate = overrides => ({
    ...post, mode: 'hex', hero: 'Sett', kind: 'combo', augmentIds: [1048], itemIds: [], discoveredPatch: patch,
    ...overrides,
  });
  const result = revalidateHexPlays([
    candidate({}), candidate({ augmentIds: [1045] }), candidate({ augmentIds: [1004, 1011] }),
    candidate({ augmentIds: [1048, 3018] }), candidate({ itemIds: [9991] }),
    candidate({ patchMention: { raw: '16.21', normalized: '16.21' } }),
    candidate({ publishedAt: '2026-09-01T00:00:00.000Z' }), candidate({ hero: 'Unknown' }),
  ], data, { now });
  assert.deepEqual(result.valid.map(p => p.evidenceTier), ['stat-backed']);
  assert.equal(result.valid[0].stats.delta, 4);
  assert.deepEqual(result.downgraded.map(p => p.evidenceTier).sort(), ['community-trending', 'conflict-warning']);
  assert.deepEqual(result.rejected.map(r => r.reason).sort(), ['disabled-augment', 'invalid-entity', 'invalid-entity', 'patch-mismatch', 'stale']);
  assert.equal(revalidateHexPlays([candidate({})], { ...data, patch: '16.23' }, { now }).rejected[0].reason, 'patch-mismatch');
  data.hexBuilds.Sett.augmentStats.patch = '16.21';
  assert.equal(revalidateHexPlays([candidate({})], data, { now }).valid[0].stats, null);
});

function riftCombos(data) {
  return extractPlaystylesFromTranscript({ post: { ...post, title: '峡谷开黑组合' }, data, clock, segments: [
    { start: 1, end: 11, text: '第一组 亚索+石头人，击飞联动，出无尽之认。' },
    { start: 11, end: 22, text: '第二组 卢锡安+娜美，下路组合，保护反手。' },
    { start: 22, end: 33, text: '第三组 打野皎月、上单石头人和中单亚索，三排控制链。' },
  ] }).riftCombos;
}

test('Rift duos and trios retain map-11 items and per-pair observations, including pairs inside a trio', () => {
  const data = snapshot(), combos = riftCombos(data);
  assert.deepEqual(combos.map(c => c.kind), ['duo', 'duo', 'trio']);
  const [first, second, third] = combos;
  assert.deepEqual(first.heroes, ['Yasuo', 'Malphite']);
  assert.deepEqual(second.heroes, ['Lucian', 'Nami']);
  assert.deepEqual(first.itemIds, [3031]);
  assert.ok(first.tags.includes('击飞联动'));
  assert.ok(second.roles.includes('bottom'));
  assert.equal(first.url, post.url);
  assert.equal(first.discoveredPatch, patch);
  assert.equal(first.startSec, 1);
  assert.equal(first.mechanicBaseline.Yasuo, fingerprint(data.champions.find(c => c.id === 'Yasuo').mechanics));
  assert.deepEqual(Object.keys(first.mechanicBaseline), ['Malphite', 'Yasuo']);
  assert.deepEqual(third.mechanicBaseline, captureRiftMechanicBaseline(third.heroes, data));
  for (const combo of [first, third]) {
    assert.equal(combo.pairStats.length, 1);
    assert.equal(combo.pairStats[0].games, 200);
    assert.equal(combo.pairStats[0].winRate, 54);
  }
  const checked = revalidateRiftCombos([second], data).valid[0];
  assert.equal(checked.pairWarning, true);
  assert.equal(checked.status, 'valid');
});

test('Rift revalidation survives a patch bump and pinpoints changed champions, missing heroes and removed items', () => {
  const data = snapshot(), combos = riftCombos(data);
  data.patch = '16.23';
  const initial = revalidateRiftCombos(combos, data);
  assert.deepEqual(initial.summary, { total: 3, validCount: 3, needsReviewCount: 0 });
  assert.ok(initial.valid.every(combo => combo.status === 'valid' && !combo.pairStats?.length && !combo.pairWarning));
  data.items[3031].maps[11] = false;
  const [removed] = revalidateRiftCombos(combos, data).needsReview;
  assert.deepEqual(removed.removedItems, [3031]);
  assert.deepEqual(removed.changedChampions, []);
  data.items[3031].maps[11] = true;
  data.champions.find(c => c.id === 'Yasuo').mechanics.engage.knockup = true;
  const changed = revalidateRiftCombos(combos, data);
  assert.deepEqual(changed.valid.map(c => c.heroes), [['Lucian', 'Nami']]);
  assert.equal(changed.needsReview.length, 2);
  for (const combo of changed.needsReview) {
    assert.equal(combo.status, 'needs-review');
    assert.deepEqual(combo.changedChampions, ['Yasuo']);
    assert.ok(combo.reasons.length);
  }
  data.items[3031].gold.purchasable = false;
  data.champions = data.champions.filter(c => c.id !== 'Malphite');
  const [review] = revalidateRiftCombos([combos[0]], data).needsReview;
  assert.deepEqual(review.removedItems, [3031]);
  assert.deepEqual(review.missingChampions, ['Malphite']);
  assert.deepEqual(review.changedChampions, ['Yasuo']);
});

test('Rift eligibility also follows local synergy terms and an explicit mode selection', () => {
  const data = snapshot(), barePost = { ...post, title: '操作演示' };
  for (const [mode, transcript] of [
    ['auto', '亚索和石头人衔接击飞'], ['rift', '亚索 + 石头人'],
  ]) {
    const result = extractPlaystylesFromTranscript({ post: barePost, data, mode, transcript, clock });
    assert.equal(result.riftCombos.length, 1);
    assert.deepEqual(result.riftCombos[0].heroes, ['Yasuo', 'Malphite']);
  }
  const result = extractPlaystylesFromTranscript({ post: barePost, data, transcript: '双排 亚索 亚索', clock });
  assert.deepEqual(result.riftCombos, []);
  data.champions.push({ id: 'TahmKench' }, { id: 'Teemo' });
  assert.deepEqual(extractPlaystylesFromTranscript({ post: barePost, data, transcript: '双排 tm', clock }).riftCombos, []);
});

test('LLM entities resolve as whole names or IDs, using the map-specific catalog and local evidence', () => {
  const data = snapshot(), index = buildEntityIndex(data);
  const json = JSON.stringify({ mode: 'mixed',
    hexPlays: [
      { hero: '腕豪', augments: ['猪光护手', 3018, 'made-up', 987654], items: ['大面具', 3031, 9992],
        summary: '腕豪选珠光护手', stats: { winRate: 99 }, startSec: 3, endSec: 12 },
      { hero: '假冒腕豪', augments: [1048] },
    ],
    riftCombos: [{ heroes: ['Yasuo', '石头人'], roles: ['mid', 'top'], items: ['无尽之刃', 3084, 9992],
      synergy: ['击飞联动'], summary: '石头人击飞后亚索跟大', pairStats: [{ winRate: 99 }], startSec: 18, endSec: 25 }],
  });
  const result = validateLlmExtractionOutput(['```json', json, '```'].join('\n'), { post, data, index });
  assert.equal(result.hexCandidates.length, 1);
  assert.deepEqual(result.hexCandidates[0].augmentIds, [1048]);
  assert.deepEqual(result.hexCandidates[0].itemIds, [6653]);
  assert.equal(result.hexPlays[0].stats.winRate, 55);
  const [combo] = result.riftCombos;
  assert.deepEqual(combo.itemIds, [3031]);
  assert.deepEqual(combo.mechanicBaseline, captureRiftMechanicBaseline(combo.heroes, data));
  assert.equal(combo.pairStats[0].winRate, 54);
});

test('the optional adapter bounds prompt speech, accepts strict JSON and recovers deterministic plays on failure', async () => {
  const data = snapshot(), transcript = '海斗猪光护手 大面积';
  const prompt = buildLlmExtractionPrompt({ post, transcript: '甲'.repeat(12_000) + 'TAIL_MARKER', data });
  assert.ok(prompt.includes('hexPlays') && prompt.includes('riftCombos'));
  assert.ok(!prompt.includes('TAIL_MARKER'));
  for (const malformed of ['not json', '{"mode":"hex"} trailing text']) {
    assert.deepEqual(validateLlmExtractionOutput(malformed, { post, data }).hexCandidates, []);
  }
  for (const runner of [() => { throw Error('offline'); }, () => 'not json']) {
    const result = await extractPlaystylesWithLlm({ post, transcript, data, runner, clock });
    assert.equal(result.hexPlays[0]?.hero, 'Sett');
    assert.equal(result.hexPlays[0]?.stats.winRate, 55);
  }
});

test('an injected runner refines a combo using the source section and refreshed pair evidence', async () => {
  const data = snapshot(), segments = [
    { start: 1, end: 12, text: '第一组 向前换血。' },
    { start: 12, end: 18, text: '第二组 泡泡命中后跟上输出。' },
  ];
  const result = await extractPlaystylesWithLlm({
    data, clock, segments, post: { ...post, title: '卢锡安和娜美的双排教学' },
    runner: prompt => {
      assert.match(prompt, /泡泡命中/u);
      return JSON.stringify({ mode: 'rift', hexPlays: [], riftCombos: [{
        heroes: ['Lucian', 'Nami'], items: [3031], roles: ['bottom', 'support'],
        summary: '胜率99%', synergy: ['胜率99%', '控制链'], startSec: 12, endSec: 18,
        mechanicBaseline: { Nami: 'made-up' }, pairStats: [{ games: 123456, winRate: 99 }],
      }] });
    },
  });
  const [combo] = result.riftCombos;
  assert.equal(combo.excerpt, segments[1].text);
  assert.ok(![combo.summary, ...combo.tags].join(' ').includes('99%'));
  assert.deepEqual(combo.mechanicBaseline, captureRiftMechanicBaseline(combo.heroes, data));
  assert.equal(combo.pairStats[0].games, 100);
  assert.equal(combo.pairStats[0].winRate, 46);
});

test('a model timestamp in the build section preserves the patch stated in the introduction', () => {
  const data = snapshot(), segments = [
    { start: 0, end: 4, text: '本视频为16.21。' },
    { start: 4, end: 12, text: '第一套 腕豪选珠光护手。' },
  ];
  const result = validateLlmExtractionOutput(JSON.stringify({
    mode: 'hex', hexPlays: [{ hero: 'Sett', augments: [1048], startSec: 4, endSec: 12 }], riftCombos: [],
  }), { post: { ...post, title: '海斗玩法' }, data, segments, clock });
  assert.equal(result.hexCandidates[0].patchMention.normalized, '16.21');
  assert.deepEqual(result.hexPlays, []);
  assert.equal(result.rejectedHex[0].reason, 'patch-mismatch');
});
