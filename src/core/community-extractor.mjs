import { hexCatalogDisabled } from './hex-catalog.mjs';
import { reuseUnchangedData } from './content-fingerprint.mjs';
import { SEARCH_ALIASES } from './rules.mjs';

const CHAMPION_ALIASES = {
  Caitlyn: '女警', Yasuo: '亚索', Yone: '永恩', Diana: '皎月', Zyra: '婕拉',
  Amumu: '阿木木 木木', Nasus: '狗头', Ashe: '寒冰', Ahri: '狐狸', Mel: '梅尔',
  Garen: '盖伦', Darius: '诺手', Aatrox: '剑魔', Sylas: '塞拉斯', Zed: '劫',
  Kaisa: '卡莎', Zeri: '泽丽', Smolder: '斯莫德 小火龙', TwistedFate: '卡牌', Veigar: '小法',
  Sona: '琴女', Soraka: '索拉卡', Yuumi: '猫咪', Thresh: '锤石', Blitzcrank: '机器人',
  Pyke: '派克', Kayle: '凯尔', MasterYi: '易大师 剑圣', Vladimir: '吸血鬼', Ryze: '瑞兹',
  Anivia: '凤凰', Cassiopeia: '蛇女', AurelionSol: '龙王', Mordekaiser: '铁男',
  Fiora: '剑姬', Irelia: '刀妹', Camille: '青钢影', Sett: '腕豪', Ornn: '奥恩', Shen: '慎',
  Teemo: '提莫', Twitch: '老鼠', Lucian: '卢锡安', Jhin: '烬', Jinx: '金克丝',
  Tristana: '小炮', Draven: '德莱文', Vayne: '薇恩', Ezreal: 'EZ', Jayce: '杰斯',
  Viktor: '维克托', Syndra: '辛德拉', Akali: '阿卡丽', Katarina: '卡特', Fizz: '小鱼人',
  Leblanc: '妖姬', Lux: '光辉', Xerath: '泽拉斯', Morgana: '莫甘娜', Brand: '火男',
  Malzahar: '蚂蚱', Karthus: '死歌', Evelynn: '寡妇', Nidalee: '豹女', Elise: '蜘蛛',
  Khazix: '螳螂', Rengar: '狮子狗', Vi: '蔚', JarvanIV: '皇子', XinZhao: '赵信',
  Hecarim: '人马', Graves: '男枪', Viego: '佛耶戈 破败王', Pantheon: '潘森',
  Renekton: '鳄鱼', Riven: '瑞雯', Jax: '武器', Gwen: '格温', Illaoi: '俄洛伊',
  Yorick: '牧魂人', Rumble: '兰博', Gnar: '纳尔', Kennen: '凯南', Seraphine: '萨勒芬妮',
  Bard: '巴德', Rakan: '洛', Rell: '芮尔', Nautilus: '泰坦', Braum: '布隆',
  Nami: '娜美', Lulu: '露露', Janna: '迦娜', Milio: '米利欧', Renata: '烈娜塔',
  Senna: '赛娜', Xayah: '霞', Samira: '莎弥拉', Nilah: '尼菈', Kalista: '卡莉丝塔',
  Aphelios: '厄斐琉斯', Sivir: '希维尔', Varus: '维鲁斯 韦鲁斯', KSante: '奎桑提',
  Hwei: '彗 慧', Briar: '贝蕾亚', Naafiri: '纳亚菲利', Aurora: '阿萝拉',
  Ambessa: '安蓓萨', Yunara: '芸阿娜', Locke: '洛克', Zaahen: '扎亨',
  Maokai: '大树 茂凯', Alistar: '老牛 牛头', Tryndamere: '蛮王 蛮子', Lillia: '莉莉娅 鹿天帝',
  TahmKench: '塔姆 蛤蟆', DrMundo: '蒙多', Singed: '炼金', Lissandra: '丽桑卓 冰女', Poppy: '波比',
  Malphite: '石头人 墨菲特', Kindred: '千珏', Swain: '乌鸦 斯维因', Chogath: '大虫子 科加斯',
  Sion: '塞恩 老司机', Skarner: '蝎子', Volibear: '狗熊', Warwick: '狼人',
};

const AUGMENT_ALIASES = {
  1048: '珠光', 1004: '基本功', 1045: '炼狱', 1058: '秘术冲拳', 1029: '虚幻武器',
  1002: '尖端发明家', 1030: '尤里卡', 1141: '全心为你', 1118: '会心治疗',
  1205: '物转法 物理转魔法', 1206: '法转物', 1353: '坦克引擎', 3060: '单曲红人', 3078: '鼓声暴起', 3086: '小蜜蜂',
};

const ITEM_ALIASES = {
  6653: '大面具', 3089: '帽子', 3157: '中娅 沙漏 金身', 3084: '心之钢', 3153: '破败',
  3031: '无尽', 3003: '大天使 炽天使', 3004: '魔宗', 3085: '飓风', 4645: '影焰',
  4646: '风暴狂涌', 2503: '黯炎火炬 黑火炬', 3116: '冰杖', 3124: '羊刀',
  3072: '饮血 饮血剑', 6617: '月石', 3504: '香炉', 3075: '反甲', 3068: '日炎',
  3078: '三相', 3100: '巫妖', 3115: '纳什', 6655: '卢登',
};

const ENGLISH_ITEM_ALIASES = {
  3161: 'Spear of Shojin', 3004: 'Manamune', 6333: "Death's Dance",
  3153: 'Blade of the Ruined King', 3124: "Guinsoo's Rageblade", 6676: 'The Collector',
  3118: 'Malignance', 6653: "Liandry's Torment", 2503: 'Blackfire Torch',
  3116: "Rylai's Crystal Scepter", 3089: "Rabadon's Deathcap", 3157: "Zhonya's Hourglass",
  4645: 'Shadowflame', 4646: 'Stormsurge', 3084: 'Heartsteel', 3031: 'Infinity Edge',
  3085: "Runaan's Hurricane", 3072: 'Bloodthirster', 6617: 'Moonstone Renewer', 3504: 'Ardent Censer',
  3075: 'Thornmail', 3068: 'Sunfire Aegis', 3078: 'Trinity Force', 3100: 'Lich Bane', 3115: "Nashor's Tooth",
  6655: ["Luden's Companion", "Luden's Echo"], 3135: 'Void Staff', 3137: 'Cryptbloom', 3083: "Warmog's Armor",
  4633: 'Riftmaker', 126697: 'Hubris', 6696: 'Axiom Arc', 3094: 'Rapid Firecannon',
  3036: "Lord Dominik's Regards", 3033: 'Mortal Reminder', 6672: 'Kraken Slayer', 3302: 'Terminus',
  6610: 'Sundered Sky', 3053: "Sterak's Gage", 3071: 'Black Cleaver', 3065: 'Spirit Visage',
  6665: ["Jak'Sho", "Jak'Sho, The Protean"], 2502: 'Unending Despair', 4628: 'Horizon Focus',
  3165: 'Morellonomicon', 4629: 'Cosmic Drive', 6657: 'Rod of Ages', 123430: 'Rite of Ruin',
  3110: 'Frozen Heart', 6662: 'Iceborn Gauntlet', 3742: "Dead Man's Plate", 6698: 'Profane Hydra',
  3508: 'Essence Reaver', 4401: 'Force of Nature', 3143: "Randuin's Omen", 3003: "Archangel's Staff",
};

const AUGMENT_KEY_PHRASES = new Map([
  ['adapt', 'adapt'], ['escapade', 'escapade'], ['backtobasics', 'back to basics'],
  ['circleofdeath', 'circle of death'], ['courageofthecolossus', 'courage of the colossus'],
  ['masterofduality', 'master of duality'], ['mindtomatter', 'mind to matter'],
  ['symphonyofwar', 'symphony of war'], ['threadtheneedle', 'thread the needle'],
  ['giftofthedrowned', 'gift of the drowned'],
]);

const NOISE = /云顶(?:之弈)?|金铲铲|手游|洛克王国|王者荣耀|和平精英|永劫无间|原神|崩坏|绝区零|鸣潮|无畏契约|瓦罗兰特|神话商店|皮肤(?:横评|测评|推荐|特效|鉴赏|手感|排行)|炫彩皮肤|至臻皮肤|皮肤半价|\b(?:tft|teamfight[\s-]*tactics|wild[\s-]*rift|lol\s+mobile|league\s+of\s+legends\s+mobile)\b/iu;
const HEX_MODE = /海克斯|大乱斗|海斗|\b(?:hex|aram|mayhem)\b/iu;
const TIER_LIST = /强度榜|榜单|排行|排名|梯度|评级|\b(?:tier[\s-]*list|rankings?)\b/iu;
const COMBO = /套路|连招|联动|组合|搭配|流派|\b(?:combos?|synerg(?:y|ies))\b/iu;
const GUIDE = /攻略|指南|教学|教程|\b(?:guides?|tutorials?)\b/iu;
const PATCH = /(?<![a-z\d.]|\d[-/])(?:v(?=\d))?((1[5-9]|2[5-9])\.(0?[1-9]|[1-9]\d))(?![a-z\d%％]|\.\d|[-/]\d)/iu;
const CHINESE = /\p{Script=Han}/u;
const ASCII = /^[\x00-\x7f]+$/u;
const URL_PATTERN = /https?:\/\/[^\s<>"'()[\]【】《》…，。！？、；：]+/giu;
const BILIBILI_ID = /\bBV1[A-Za-z0-9]{9}\b/u;

const asText = value => typeof value === 'string' ? value : '';
const normalize = value => asText(value).normalize('NFKC').replace(/[‘’]/gu, "'");
const aliasTerms = value => (value || '').split(/\s+/u);
const escapeRegex = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function englishAugmentPhrase(key) {
  const name = asText(key).replace(/^(?:ARAM|Cherry|Kiwi)_/iu, '');
  return AUGMENT_KEY_PHRASES.get(name.toLowerCase()) ?? name
    .replace(/([A-Z])([A-Z][a-z])/gu, '$1 $2')
    .replace(/([a-z0-9])([A-Z])/gu, '$1 $2')
    .replace(/_+/gu, ' ').trim().toLowerCase();
}

export function isTftOrNoise(text) {
  return NOISE.test(normalize(text));
}

function extractNormalizedPatch(normalizedText) {
  const match = PATCH.exec(normalizedText);
  if (!match) return null;
  const [, raw, major, minor] = match;
  const patchMajor = Number(major) >= 25 ? Number(major) - 10 : Number(major);
  return { raw, normalized: `${patchMajor}.${Number(minor)}` };
}

export function extractPatchMention(text) {
  return extractNormalizedPatch(normalize(text));
}

const entityIndexCache = new WeakMap();
function entityIndexSignature(data) {
  const champs = (data.champions ?? []).map(c => [c?.id, c?.name, c?.title]);
  const augs = (data.augments ?? []).map(a => [a?.id, a?.name, a?.key, hexCatalogDisabled(data, a)]);
  const items = [];
  for (const item of Object.values(data.items ?? {})) {
    if (item?.maps?.['12'] && item.inStore && item.gold?.purchasable !== false) {
      items.push([Number(item.id), item.name]);
    }
  }
  return [champs, augs, items];
}

function compileEntityIndex(data) {
  const terms = new Map();
  function add(term, kind, id, exact) {
    term = normalize(term).trim().toLowerCase();
    if (!term) return;
    if (!terms.has(term)) terms.set(term, {});
    const entry = terms.get(term);
    const prior = entry[kind];
    if (!prior || (exact && !prior.exact)) {
      entry[kind] = { ids: [id], exact };
    } else if (kind === 'hero' && prior.exact === exact && !prior.ids.includes(id)) {
      // Shared search shorthands can refer to more than one champion.
      prior.ids.push(id);
    }
  }

  for (const { id, name, title } of data.champions ?? []) {
    for (const term of [name, title, id]) add(term, 'hero', id, true);
    for (const term of [...aliasTerms(SEARCH_ALIASES[id]), ...aliasTerms(CHAMPION_ALIASES[id])]) {
      add(term, 'hero', id, false);
    }
  }
  for (const augment of data.augments ?? []) {
    if (hexCatalogDisabled(data, augment)) continue;
    const { id, name, key } = augment;
    if (name?.length >= 2 && CHINESE.test(name)) add(name, 'augment', Number(id), true);
    const english = englishAugmentPhrase(key);
    if (english.length >= 5 && ASCII.test(english)) add(english, 'augment', Number(id), true);
    for (const term of aliasTerms(AUGMENT_ALIASES[id])) add(term, 'augment', Number(id), false);
  }
  const items = Object.values(data.items ?? {}).sort((a, b) => Number(a.id) - Number(b.id));
  for (const { id, name, maps, inStore, gold } of items) {
    if (!maps?.['12'] || !inStore || gold?.purchasable === false) continue;
    // The same name can appear on base items and mode-specific copies.
    if (CHINESE.test(name)) add(name, 'item', Number(id), true);
    for (const term of aliasTerms(ITEM_ALIASES[id])) add(term, 'item', Number(id), false);
    if (Object.hasOwn(ENGLISH_ITEM_ALIASES, id)) {
      for (const term of [ENGLISH_ITEM_ALIASES[id]].flat()) add(term, 'item', Number(id), false);
    }
  }

  const ascii = [], other = [];
  for (const term of [...terms.keys()].sort((a, b) => b.length - a.length)) {
    (ASCII.test(term) ? ascii : other).push(escapeRegex(term));
  }
  // Prefer the longest name at the same position, e.g. 洛克 over 洛.
  const patterns = other.length ? [other.join('|')] : [];
  if (ascii.length) patterns.push(`(?<![a-z0-9_])(?:${ascii.join('|')})(?![a-z0-9_])`);
  return { terms, pattern: patterns.length ? new RegExp(patterns.join('|'), 'gu') : null };
}

export function buildEntityIndex(data) {
  if (!data || typeof data !== 'object') return compileEntityIndex(data ?? {});
  return reuseUnchangedData(entityIndexCache, data, entityIndexSignature(data), () => compileEntityIndex(data));
}

export function extractCommunityEntities(post, index, data) {
  const tags = Array.isArray(post.tags) ? post.tags : [post.tags];
  const normalizedFields = [post.title, post.description, ...tags].map(v => normalize(asText(v)));
  const combined = normalizedFields.join('\n');
  if (NOISE.test(combined)) return null;
  index ??= buildEntityIndex(data);

  const heroes = new Set(), augments = new Set(), items = new Set(), matchedTerms = new Set();
  let patchMention = null;
  for (const field of normalizedFields) {
    if (!field) continue;
    patchMention ??= extractNormalizedPatch(field);
    if (!index.pattern) continue;
    for (const [term] of field.toLowerCase().matchAll(index.pattern)) {
      matchedTerms.add(term);
      const { hero, augment, item } = index.terms.get(term);
      for (const id of hero?.ids ?? []) heroes.add(id);
      if (augment) augments.add(augment.ids[0]);
      if (item) items.add(item.ids[0]);
    }
  }

  let kind = 'guide';
  if (TIER_LIST.test(combined)) kind = 'tier-list';
  else if (COMBO.test(combined) || (!GUIDE.test(combined) && (augments.size || items.size > 1))) kind = 'combo';

  return {
    hero: heroes.values().next().value ?? null,
    heroes: [...heroes],
    augmentIds: [...augments].slice(0, 6),
    itemIds: [...items].slice(0, 6),
    patchMention,
    mode: augments.size || HEX_MODE.test(combined) ? 'hex' : 'rift',
    kind,
    matchedTerms: [...matchedTerms],
  };
}

function parseSourceUrl(value) {
  let url;
  try {
    url = new URL(asText(value).trim().replace(/[,.!]+$/u, ''));
  } catch {
    return null;
  }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return null;
  const host = url.hostname.replace(/^(?:www|m)\./u, '');
  const path = url.pathname.replace(/\/$/u, '');

  if (host === 'douyin.com') {
    const match = /^\/(video|note)\/(\d+)$/u.exec(path);
    if (match) return { source: 'douyin', id: match[2], url: `https://www.douyin.com${path}` };
  }
  if (host === 'bilibili.com') {
    const match = /^\/video\/(BV1[A-Za-z0-9]{9})$/u.exec(path);
    if (match) return { source: 'bilibili', id: match[1], url: `https://www.bilibili.com${path}/` };
  }
  if (host === 'youtube.com' || host === 'youtu.be') {
    const id = host === 'youtu.be' ? path.slice(1)
      : path === '/watch' ? url.searchParams.get('v') : /^\/(?:shorts|live|embed)\/([^/]+)$/u.exec(path)?.[1];
    if (/^[\w-]{11}$/u.test(id ?? '')) {
      return { source: 'youtube', id, url: `https://www.youtube.com/watch?v=${id}` };
    }
  }
  if (host === 'v.douyin.com' || host === 'b23.tv') {
    if (/^\/[A-Za-z0-9_-]+$/u.test(path)) {
      return { source: host === 'b23.tv' ? 'bilibili' : 'douyin', id: null, url: `https://${host}${path}/` };
    }
  }
  url.hash = '';
  return { source: 'manual', id: null, url: url.href };
}

export function parseManualCommunityIntake(rawText, data, {
  sourceUrl = null, author = null, clock = () => new Date().toISOString(),
} = {}) {
  let content = asText(rawText).replace(/\r\n?/gu, '\n').trim();
  const pastedSources = [...content.matchAll(URL_PATTERN)].map(([url]) => parseSourceUrl(url)).filter(Boolean);
  content = content.replace(URL_PATTERN, ' ');
  const bilibiliId = BILIBILI_ID.exec(content)?.[0];
  const bareBilibili = bilibiliId && parseSourceUrl(`https://www.bilibili.com/video/${bilibiliId}/`);
  const source = parseSourceUrl(sourceUrl) ?? pastedSources.find(link => link.source !== 'manual')
    ?? bareBilibili ?? pastedSources[0] ?? { source: 'manual', id: null, url: null };
  if (bilibiliId && source.id === bilibiliId) content = content.replace(BILIBILI_ID, ' ');

  let sharedTitle = '', sharedAuthor = null;
  const douyinShare = /^\s*(?:\d{1,2}\.\d{1,2}\s+)?复制打开抖音[，,\s]*(?:看看)?\s*(?:【([^】]+)】)?/u.exec(content);
  if (douyinShare) {
    const label = (douyinShare[1] ?? '').trim();
    sharedAuthor = /^(.+)的作品$/u.exec(label)?.[1] ?? null;
    sharedTitle = sharedAuthor ? '' : label;
    content = content.slice(douyinShare[0].length)
      .replace(/\s+\d{1,2}\/\d{1,2}(?:[^\n]*)$/u, '')
      .replace(/^[\s：:，,…]+|[\s.…]+$/gu, '');
  }

  const tags = new Set();
  content = content.replace(/[#＃]([^\s#＃，。！？、；：,!?;:【】…]+)/gu, (_, term) => {
    tags.add(term.replace(/\.+$/u, ''));
    return ' ';
  });
  const lines = content.split('\n').map(line => line.replace(/[ \t]+/gu, ' ').trim()).filter(Boolean);
  const title = sharedTitle || lines.shift() || '';
  const description = lines.join('\n');
  if (!title && !tags.size && !source.url) return null;

  const post = {
    ...source, title, description, tags: [...tags], author: asText(author).trim() || sharedAuthor,
    publishedAt: null, views: null, likes: null,
  };
  const entities = extractCommunityEntities(post, null, data);
  if (!entities) return null;
  return { ...post, ingestedAt: clock(), ...entities };
}
