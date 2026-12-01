import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  buildEntityIndex,
  extractCommunityEntities,
  extractPatchMention,
  isTftOrNoise,
  parseManualCommunityIntake,
} from '../src/core/community-extractor.mjs';

const game = JSON.parse(await readFile(new URL('../data/game.json', import.meta.url), 'utf8'));
const index = buildEntityIndex(game);
const combo = ({ hero, augmentIds, itemIds, mode, kind }) => ({ hero, augmentIds, itemIds, mode, kind });

for (const [title, hero, augmentIds, itemIds] of [
  ['大腕女警的核心是爆头', 'Caitlyn', [3018], []],
  ['【海克斯大乱斗4.0】阿木木炼狱导管大面具冰杖无敌套路', 'Amumu', [1045], [6653, 3116]],
  ['海斗4.0珠光护手狐狸出影焰帽子', 'Ahri', [1048], [4645, 3089]],
  ['海克斯大乱斗小火龙物转法大面具', 'Smolder', [1205], [6653]],
  ['海克斯大树坦克引擎出心之钢', 'Maokai', [1353], [3084]],
  ['海斗老牛小蜜蜂出冰杖', 'Alistar', [3086], [3116]],
  ['大乱斗蛮王法转物出无尽', 'Tryndamere', [1206], [3031]],
  ['海斗木木单曲红人戴帽子', 'Amumu', [3060], [3089]],
]) {
  test(`extracts the Hex combo from ${title}`, () => {
    assert.deepEqual(combo(extractCommunityEntities({ title }, index)), {
      hero, augmentIds, itemIds, mode: 'hex', kind: 'combo',
    });
  });
}

test('extracts English items from ExpCarry build text and handles typographic apostrophes', () => {
  const post = {
    title: 'Teemo Build: Malignance and Repeated Magic Damage',
    description: "Core: Malignance → Liandry's Torment → Blackfire Torch",
    tags: ['ARAM Mayhem'],
  };
  assert.deepEqual(combo(extractCommunityEntities(post, index)), {
    hero: 'Teemo', augmentIds: [], itemIds: [3118, 6653, 2503], mode: 'hex', kind: 'combo',
  });
  assert.deepEqual(extractCommunityEntities({
    title: 'Hecarim: Spear of Shojin → Manamune → Death’s Dance → Hubris → Rite of Ruin',
  }, index).itemIds, [3161, 3004, 6333, 126697, 123430]);

  const items = { ...game.items, 3118: { ...game.items[3118], maps: { 12: false } } };
  assert.deepEqual(extractCommunityEntities(post, null, { ...game, items }).itemIds, [6653, 2503]);
});

test('indexes English augment key phrases and requires ASCII boundaries', () => {
  const phrases = [
    ['Apex Inventor', 1002], ['Back to Basics', 1004], ['Circle of Death', 1015],
    ['Jeweled Gauntlet', 1048], ['Blade Waltz', 1006], ['Infernal Conduit', 1045],
    ['Mystic Punch', 1058], ['Eureka', 1030], ['ADAPT', 1205], ['Escapade', 1206],
  ];
  for (const [phrase, id] of phrases) {
    assert.deepEqual(extractCommunityEntities({ title: `Teemo: ${phrase}` }, index).augmentIds, [id], phrase);
  }
  const testAugments = [
    { id: 900001, key: 'Cherry_APSurge', name: '测试强化', catalogEnabled: true },
    { id: 900002, key: 'Kiwi_HexDrive', name: '测试强化二', catalogEnabled: false },
    { id: 900003, key: 'ARAM_RISE', name: '测试强化三', catalogEnabled: true },
  ];
  const custom = buildEntityIndex({ ...game, augments: [...game.augments, ...testAugments] });
  assert.deepEqual(extractCommunityEntities({
    title: 'Eurekaland and adapting later, AP Surge, Hex Drive, Rise',
  }, custom).augmentIds, [900001]);
});

test('rejects TFT and mobile noise even when the post contains a Hex combo', () => {
  const title = '海克斯大乱斗阿木木炼狱导管大面具套路';
  for (const noise of ['云顶之弈', '金铲铲', '英雄联盟手游', 'TFT']) {
    assert.equal(extractCommunityEntities({ title: `${title} ${noise}` }, index), null, noise);
  }
  assert.equal(extractCommunityEntities({ title, description: '云顶之弈' }, index), null);
  assert.equal(extractCommunityEntities({ title, tags: ['TFT'] }, index), null);
});

test('rejects skin shop videos even when tagged with Hex ARAM and a champion', () => {
  const title = '神话商店半价兑换【全系列皮肤横评】，看看哪些皮肤真正值得兑换！';
  assert.equal(isTftOrNoise(title), true);
  assert.equal(extractCommunityEntities({ title, tags: ['海克斯大乱斗', '烬'] }, index), null);
});

test('rejects unrelated games that mention Hex ARAM', () => {
  assert.equal(isTftOrNoise('我看洛克王国迟早要迎来自己的海克斯大乱斗'), true);
});

test('matches short ASCII champion aliases only at word boundaries', () => {
  for (const title of ['confirm', 'freeze', 'json', 'xmf', 'mfx', 'xjs', 'jsx']) {
    const { hero, heroes } = extractCommunityEntities({ title }, index);
    assert.equal(hero, null, title);
    assert.deepEqual(heroes, [], title);
  }
  for (const [alias, hero] of [['EZ', 'Ezreal'], ['MF', 'MissFortune'], ['JS', 'MasterYi']]) {
    const result = extractCommunityEntities({ title: alias }, index);
    assert.equal(result.hero, hero, alias);
    assert.deepEqual(result.heroes, [hero], alias);
  }
});

test('normalizes both patch numbering formats and retains the raw mention', () => {
  assert.deepEqual(extractPatchMention('26.23'), { raw: '26.23', normalized: '16.23' });
  assert.deepEqual(extractPatchMention('16.23'), { raw: '16.23', normalized: '16.23' });
});

test('filters disabled augments and items unavailable for purchase on map 12', () => {
  const augment = { id: 900001, key: 'ExtractorTestAugment', name: '测试专用强化', catalogEnabled: true };
  const item = game.items[1082]; // Dark Seal is purchasable on the Rift and absent from map 12.
  const map12Item = { ...item, maps: { ...item.maps, 12: true } };
  const post = { title: `海克斯大乱斗阿木木 ${augment.name} ${item.name}` };
  const extract = (augmentRow, itemRow) => extractCommunityEntities(post, null, {
    ...game,
    augments: [...game.augments, augmentRow],
    items: { ...game.items, [item.id]: itemRow },
  });

  const eligible = extract(augment, map12Item);
  assert.deepEqual(eligible.augmentIds, [augment.id]);
  assert.deepEqual(eligible.itemIds, [1082]);

  const filtered = extract({ ...augment, catalogEnabled: false }, item);
  assert.equal(filtered.hero, 'Amumu');
  assert.deepEqual(filtered.augmentIds, []);
  assert.deepEqual(filtered.itemIds, []);
  assert.deepEqual(extract(augment, { ...map12Item, inStore: false }).itemIds, []);
  assert.deepEqual(extract(augment, { ...map12Item, gold: { ...item.gold, purchasable: false } }).itemIds, []);
});

test('parses Douyin share text into source metadata and a Hex combo', () => {
  const share = '7.41 复制打开抖音，看看【阿木木大神的作品】海克斯大乱斗炼狱导管大面具套路 #海克斯大乱斗 https://v.douyin.com/abc123/';
  const ingestedAt = '2026-11-30T12:00:00.000Z';
  const result = parseManualCommunityIntake(share, game, { clock: () => ingestedAt });
  const { source, id, url, author, title, description, tags, patchMention } = result;
  assert.deepEqual({ source, id, url, author, title, description, tags, patchMention }, {
    source: 'douyin', id: null, url: 'https://v.douyin.com/abc123/', author: '阿木木大神',
    title: '海克斯大乱斗炼狱导管大面具套路', description: '', tags: ['海克斯大乱斗'], patchMention: null,
  });
  assert.equal(result.ingestedAt, ingestedAt);
  assert.deepEqual(combo(result), {
    hero: null, augmentIds: [1045], itemIds: [6653], mode: 'hex', kind: 'combo',
  });
});

test('accepts a bare Bilibili BV identifier and builds its canonical video URL', () => {
  const { source, id, url, title, description, tags, hero, augmentIds, itemIds } =
    parseManualCommunityIntake('BV12vWG6gEY9', game);
  assert.deepEqual({ source, id, url, title, description, tags, hero, augmentIds, itemIds }, {
    source: 'bilibili', id: 'BV12vWG6gEY9', url: 'https://www.bilibili.com/video/BV12vWG6gEY9/',
    title: '', description: '', tags: [], hero: null, augmentIds: [], itemIds: [],
  });
});
