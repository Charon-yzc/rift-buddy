import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import { buildEntityIndex, extractCommunityEntities } from '../src/core/community-extractor.mjs';

const DEFAULT_BILIBILI_KEYWORDS = ['海克斯大乱斗 套路', '海克斯大乱斗 玩法', '海克斯大乱斗 强化 搭配'];
const DEFAULT_YOUTUBE_KEYWORDS = ['海克斯大乱斗 套路', 'ARAM Mayhem builds augments'];
const EXPCARRY_URL = 'https://expcarry.com/lol-aram-mayhem-builds';
const DEEPARAM_URL = 'https://deeparam.com/kitchen';
const MAX_RESPONSE_BYTES = 4_000_000;
const MAX_LITERAL_DEPTH = 64;
const DAY_MS = 86_400_000;
const clockNow = () => new Date().toISOString();
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const BILIBILI_ID = /^BV1[A-Za-z0-9]{9}$/u;
const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/u;
const BILIBILI_SEARCH_ORIGIN = 'https://search.bilibili.com';
const BILIBILI_REDIRECT_STATUSES = [301, 302, 307, 308];
const TRAP_PREFIX = /^[Tt][Rr][Aa][Pp](?:\b|(?=[A-Z]))/u;
const TRAP_TITLE = /\btraps?\b/iu;
const TRAP_BADGE = /<(span|div|p)\b[^<>]*>\s*trap\s*<\/\1\s*>/iu;
const POOL_EXCLUSION_TITLE = /\bnever\s+gets\b/iu;
const POOL_EXCLUSION_PREFIX = /^(?:[Pp][Oo][Oo][Ll]|[Ee][Xx][Cc][Ll][Uu][Dd][Ee][Dd]|[Mm][Ii][Ss][Ss][Ii][Nn][Gg])(?:\b|(?=[A-Z]))/u;
const CHINESE_BROWSER_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'Accept-Language': 'zh-CN,zh;q=0.9',
};

const asText = value => typeof value === 'string' ? value : '';
const boundedText = value => typeof value === 'string' && value.length <= MAX_RESPONSE_BYTES;
const toIso = milliseconds => {
  const date = new Date(milliseconds);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
};

const ENTITIES = new Map(Object.entries({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }));
function decodeEntities(text) {
  return text.replace(/&(#x[\da-f]{1,6}|#\d{1,7}|amp|lt|gt|quot|apos|nbsp);/giu, (entity, code) => {
    code = code.toLowerCase();
    if (code[0] !== '#') return ENTITIES.get(code);
    const value = code[1] === 'x' ? Number.parseInt(code.slice(2), 16) : Number(code.slice(1));
    return value <= 0x10ffff && !(value >= 0xd800 && value <= 0xdfff) ? String.fromCodePoint(value) : entity;
  });
}

function* inlineScripts(html) {
  let start = null;
  let comment = false;
  for (const tag of html.matchAll(/<!--|-->|<(\/?script)(?=[\s>])[^<>]*>/giu)) {
    if (!tag[1]) {
      if (start === null) comment = tag[0] === '<!--';
      continue;
    }
    if (comment) continue;
    if (tag[1][0] === '/') {
      if (start !== null) yield html.slice(start, tag.index);
      start = null;
    } else if (start === null) {
      start = tag.index + tag[0].length;
    }
  }
}

const ESCAPES = new Map([['b', '\b'], ['f', '\f'], ['n', '\n'], ['r', '\r'], ['t', '\t'], ['v', '\v'], ['0', '\0']]);

// Reads the data-only subset emitted by devalue. Object keys are stored on null-prototype objects.
class PiniaLiteralReader {
  constructor(script, offset) {
    this.script = script;
    this.offset = offset;
  }

  match(pattern) {
    pattern.lastIndex = this.offset;
    const match = pattern.exec(this.script);
    if (match) this.offset = pattern.lastIndex;
    return match?.[0];
  }

  take(token) {
    this.match(/\s*/uy);
    if (!this.script.startsWith(token, this.offset)) return false;
    this.offset += token.length;
    return true;
  }

  expect(token) {
    if (!this.take(token)) throw new SyntaxError('Invalid Pinia literal');
  }

  identifier() {
    this.match(/\s*/uy);
    return this.match(/[A-Za-z_$][\w$]*/uy);
  }

  list(close, read) {
    const values = [];
    if (this.take(close)) return values;
    do {
      values.push(read());
      if (this.take(close)) return values;
      this.expect(',');
    } while (!this.take(close));
    return values;
  }

  string() {
    const quote = this.script[this.offset++];
    const start = this.offset;
    let hasEscape = false;
    while (this.offset < this.script.length) {
      const character = this.script[this.offset++];
      if (character === quote) {
        const raw = this.script.slice(start, this.offset - 1);
        if (!hasEscape) return raw;
        return raw.replace(/\\(u\{[\da-fA-F]{1,6}\}|u[\da-fA-F]{4}|x[\da-fA-F]{2}|\r\n|[\s\S])/gu, (_, escape) => {
          if (escape.length > 1 && /^[ux]/u.test(escape)) {
            const hex = escape[1] === '{' ? escape.slice(2, -1) : escape.slice(1);
            const code = Number.parseInt(hex, 16);
            if (code > 0x10ffff) throw new SyntaxError('Invalid Pinia string escape');
            return String.fromCodePoint(code);
          }
          if (/^[\r\n]/u.test(escape)) return '';
          if (escape === 'u' || escape === 'x' || /^[1-9]$/u.test(escape)) throw new SyntaxError('Invalid Pinia string escape');
          return ESCAPES.get(escape) ?? escape;
        });
      }
      if (character === '\r' || character === '\n') break;
      if (character === '\\') {
        hasEscape = true;
        this.offset += this.script.startsWith('\r\n', this.offset) ? 2 : 1;
      }
    }
    throw new SyntaxError('Unterminated Pinia string');
  }

  value(references = new Map(), depth = 0) {
    if (depth > MAX_LITERAL_DEPTH) throw new SyntaxError('Pinia literal nesting limit exceeded');
    const read = () => this.value(references, depth + 1);
    if (this.take('[')) return this.list(']', read);
    if (this.take('{')) {
      const object = Object.create(null);
      this.list('}', () => {
        this.match(/\s*/uy);
        const character = this.script[this.offset];
        const key = character === '"' || character === "'" ? this.string()
          : this.identifier() ?? this.match(/\d+/uy);
        if (key === undefined) throw new SyntaxError('Invalid Pinia object key');
        this.expect(':');
        object[key] = read();
      });
      return object;
    }
    const character = this.script[this.offset];
    if (character === '"' || character === "'") return this.string();
    const number = this.match(/-?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/uy);
    if (number !== undefined) return Number(number);
    const name = this.identifier();
    if (references.has(name)) return references.get(name);
    switch (name) {
      case 'true': return true;
      case 'false': return false;
      case 'null': return null;
      case 'undefined': return undefined;
      case 'void':
        this.expect('0');
        return undefined;
      default: throw new SyntaxError('Unsupported Pinia value');
    }
  }
}

function readPinia(script, offset) {
  const reader = new PiniaLiteralReader(script, offset);
  const params = reader.list(')', () => {
    const name = reader.identifier();
    if (!name) throw new SyntaxError('Invalid Pinia parameter');
    return name;
  });
  // The arguments follow the object. Keep placeholders until both literals have been read.
  const references = new Map(params.map(name => [name, Symbol(name)]));
  reader.expect('{');
  if (reader.identifier() !== 'return') throw new SyntaxError('Missing Pinia return');
  const root = reader.value(references);
  reader.take(';');
  reader.expect('}');
  reader.expect('(');
  const args = reader.list(')', () => reader.value());
  reader.expect(')');
  const values = new Map(params.map((name, index) => [references.get(name), args[index]]));
  return { root, resolve: value => typeof value === 'symbol' ? values.get(value) : value };
}

function* objectsIn(root, resolve = value => value) {
  const stack = [root];
  const seen = new WeakSet();
  while (stack.length) {
    const node = resolve(stack.pop());
    if (!node || typeof node !== 'object' || seen.has(node)) continue;
    seen.add(node);
    if (!Array.isArray(node)) yield node;
    const children = Object.values(node);
    for (let index = children.length - 1; index >= 0; index--) stack.push(children[index]);
  }
}

function bilibiliText(value) {
  return decodeEntities(asText(value).replace(/<\/?em\b[^<>]*>/giu, '')).trim();
}

export function parseBilibiliSearchHtml(html) {
  if (!boundedText(html)) return [];
  for (const script of inlineScripts(html)) {
    const marker = /\bwindow\s*\.\s*__pinia\s*=\s*\(\s*function\s*\(/u.exec(script);
    if (!marker) continue;
    let pinia;
    try {
      pinia = readPinia(script, marker.index + marker[0].length);
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      continue;
    }
    const { root, resolve } = pinia;
    const posts = new Map();
    for (const video of objectsIn(root, resolve)) {
      const id = resolve(video.bvid);
      const type = resolve(video.type);
      if (!BILIBILI_ID.test(asText(id)) || posts.has(id) || (type != null && type !== 'video')) continue;
      const title = bilibiliText(resolve(video.title));
      if (!title) continue;
      const pubdate = resolve(video.pubdate);
      const play = resolve(video.play);
      const tags = bilibiliText(resolve(video.tag)).split(/[,，、]+/u).map(tag => tag.trim()).filter(Boolean);
      posts.set(id, {
        source: 'bilibili', id, title, description: bilibiliText(resolve(video.description)), tags,
        author: bilibiliText(resolve(video.author)) || null, url: `https://www.bilibili.com/video/${id}/`,
        publishedAt: typeof pubdate === 'number' && pubdate ? toIso(pubdate * 1000) : null,
        views: Number.isSafeInteger(play) ? play : null, likes: null,
      });
    }
    return [...posts.values()];
  }
  return [];
}

function readJsonObject(script, start) {
  let depth = 0;
  let quoted = false;
  for (let offset = start; offset < script.length; offset++) {
    const character = script[offset];
    if (quoted) {
      if (character === '\\') offset++;
      else if (character === '"') quoted = false;
    } else if (character === '"') {
      quoted = true;
    } else if (character === '{') {
      depth++;
    } else if (character === '}' && --depth === 0) {
      return JSON.parse(script.slice(start, offset + 1));
    }
  }
  return null;
}

function youtubeText(field) {
  if (typeof field === 'string') return field.trim();
  return (asText(field?.simpleText) || (Array.isArray(field?.runs)
    ? field.runs.map(run => asText(run?.text)).join('') : '')).trim();
}

const VIEW_UNITS = new Map([['k', 1000], ['千', 1000], ['万', 10_000], ['萬', 10_000], ['m', 1e6], ['b', 1e9], ['亿', 1e8], ['億', 1e8]]);
function youtubeViews(text) {
  const match = /^(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?\s*([kmb千万萬亿億])?\s*(?:views?|次[观觀]看)?$/iu.exec(text.normalize('NFKC'));
  if (!match) return null;
  const [, whole, fraction = '', unit] = match;
  const count = Math.round(Number(whole.replaceAll(',', '') + fraction) * (VIEW_UNITS.get(unit?.toLowerCase()) ?? 1));
  return Number.isSafeInteger(count) ? count : null;
}

const AGE_DAYS = new Map(Object.entries({
  second: 1 / 86_400, 秒: 1 / 86_400, minute: 1 / 1440, 分钟: 1 / 1440, 分鐘: 1 / 1440,
  hour: 1 / 24, 小时: 1 / 24, 小時: 1 / 24, day: 1, 天: 1, week: 7, 周: 7, 週: 7,
  month: 30, 月: 30, year: 365, 年: 365,
}));
function youtubePublishedAt(text, now) {
  const normalized = text.normalize('NFKC');
  const match = /^(\d+)\s*(?:个|個)?\s*(秒|分钟|分鐘|小时|小時|天|周|週|月|年)前$/u.exec(normalized)
    ?? /^(\d+|an?)\s+(second|minute|hour|day|week|month|year)s?\s+ago$/iu.exec(normalized);
  if (!match) return null;
  const [, amount, unit] = match;
  const elapsed = (/^a/iu.test(amount) ? 1 : Number(amount)) * AGE_DAYS.get(unit.toLowerCase()) * DAY_MS;
  return toIso(Number(now) - Math.round(elapsed));
}

function youtubePost(id, title, description, author, publishedAt, views = null) {
  return {
    source: 'youtube', id, title, description, tags: [], author: author || null,
    url: `https://www.youtube.com/watch?v=${id}`, publishedAt, views, likes: null,
  };
}

export function parseYouTubeSearchHtml(html, { now = Date.now() } = {}) {
  if (!boundedText(html)) return [];
  for (const script of inlineScripts(html)) {
    const marker = /\bvar\s+ytInitialData\s*=\s*(?=\{)/u.exec(script);
    if (!marker) continue;
    let root;
    try {
      root = readJsonObject(script, marker.index + marker[0].length);
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      continue;
    }
    if (!root) continue;
    const posts = new Map();
    for (const { videoRenderer: video } of objectsIn(root)) {
      const id = video?.videoId;
      if (!YOUTUBE_ID.test(asText(id)) || posts.has(id)) continue;
      const title = youtubeText(video.title);
      if (!title) continue;
      const snippets = video.detailedMetadataSnippets;
      const description = (Array.isArray(snippets) ? snippets.map(snippet => youtubeText(snippet?.snippetText))
        .filter(Boolean).join('\n') : '') || youtubeText(video.descriptionSnippet);
      const author = youtubeText(video.ownerText) || youtubeText(video.longBylineText) || youtubeText(video.shortBylineText);
      posts.set(id, youtubePost(id, title, description, author,
        youtubePublishedAt(youtubeText(video.publishedTimeText), now),
        youtubeViews(youtubeText(video.viewCountText)) ?? youtubeViews(youtubeText(video.shortViewCountText))));
    }
    return [...posts.values()];
  }
  return [];
}

const XML_TAG_PATTERNS = new Map();
function xmlContent(element, tag) {
  let pattern = XML_TAG_PATTERNS.get(tag);
  if (!pattern) {
    pattern = new RegExp(`<${tag}(?:\\s+[^<>]*)?>([\\s\\S]*?)</${tag}\\s*>`, 'u');
    XML_TAG_PATTERNS.set(tag, pattern);
  }
  return pattern.exec(element)?.[1] ?? '';
}

function xmlText(element, tag) {
  const content = xmlContent(element, tag);
  const cdata = /^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/u.exec(content);
  return (cdata ? cdata[1] : decodeEntities(content)).trim();
}

export function parseYouTubeAtomRss(xml) {
  if (!boundedText(xml)) return [];
  const posts = new Map();
  const tags = /<!\[CDATA\[|\]\]>|<!--|-->|<(\/?)entry(?=[\s>])[^<>]*>/gu;
  let start = null;
  let ignoredUntil = null;
  for (const tag of xml.matchAll(tags)) {
    const [token, closing] = tag;
    if (ignoredUntil) {
      if (token === ignoredUntil) ignoredUntil = null;
      continue;
    }
    if (token === '<![CDATA[') ignoredUntil = ']]>';
    if (token === '<!--') ignoredUntil = '-->';
    if (closing === '') start = tag.index + token.length;
    if (closing !== '/' || start === null) continue;
    const entry = xml.slice(start, tag.index).replace(/<!--[\s\S]*?-->/gu, '');
    start = null;
    const id = xmlText(entry, 'yt:videoId');
    const title = xmlText(entry, 'title');
    if (!YOUTUBE_ID.test(id) || posts.has(id) || !title) continue;
    const author = xmlContent(entry, 'author');
    posts.set(id, youtubePost(id, title, xmlText(entry, 'media:description'), xmlText(author, 'name'),
      toIso(Date.parse(xmlText(entry, 'published')))));
  }
  return [...posts.values()];
}

function plainHtml(html) {
  return decodeEntities(html.replace(/<\/?(?:br|div|p|li|section)\b[^<>]*>/giu, ' ').replace(/<\/?[a-z][^<>]*>/giu, ''))
    .replace(/\s+/gu, ' ').trim();
}

const HTML_ATTR_PATTERNS = new Map();
function htmlAttribute(tag, name) {
  let pattern = HTML_ATTR_PATTERNS.get(name);
  if (!pattern) {
    pattern = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'iu');
    HTML_ATTR_PATTERNS.set(name, pattern);
  }
  const match = pattern.exec(tag);
  return match ? decodeEntities(match[1] ?? match[2] ?? match[3]) : '';
}

function expCarryEditedAt(html, body) {
  for (const [tag] of html.matchAll(/<(?:meta|time)\b[^<>]*>/giu)) {
    const property = htmlAttribute(tag, 'property').toLowerCase();
    const itemprop = htmlAttribute(tag, 'itemprop').toLowerCase();
    if (property !== 'article:modified_time' && itemprop !== 'datemodified') continue;
    const editedAt = toIso(Date.parse(htmlAttribute(tag, 'content') || htmlAttribute(tag, 'datetime')));
    if (editedAt) return editedAt;
  }
  const visible = /\bupdated(?:\s+on)?\s*:?\s*(\d{4}-\d{2}-\d{2}|\d{1,2}\s+[a-z]{3,9}\.?\s+\d{4}|[a-z]{3,9}\.?\s+\d{1,2},?\s+\d{4})\b/iu.exec(plainHtml(body));
  return visible ? toIso(Date.parse(`${visible[1]} UTC`)) : null;
}

// Matching end tags delimit sections, including headings that are used only as boundaries.
function* htmlBlocks(html, tags) {
  let open = null;
  for (const match of html.matchAll(tags)) {
    const [, closing, name] = match;
    const tag = name.toLowerCase();
    if (!closing) {
      if (open?.tag === 'li' && tag === 'p') continue;
      open = { tag, index: match.index, start: match.index + match[0].length };
    } else if (open?.tag === tag) {
      yield { ...open, end: match.index + match[0].length, inner: html.slice(open.start, match.index) };
      open = null;
    }
  }
}

function removeGuideChrome(html) {
  const parts = [];
  let start = 0;
  let ignored = null;
  for (const match of html.matchAll(/<!--|-->|<(\/?)(script|style|template|nav|footer|aside)\b[^<>]*>/giu)) {
    const [token, closing, name] = match;
    const tag = name?.toLowerCase();
    if (ignored) {
      if ((closing && tag === ignored) || (ignored === 'comment' && token === '-->')) {
        start = match.index + token.length;
        ignored = null;
      }
    } else if (token === '<!--' || closing === '') {
      parts.push(html.slice(start, match.index));
      ignored = tag ?? 'comment';
    }
  }
  if (!ignored) parts.push(html.slice(start));
  return parts.join('');
}

function parseGuideSections(html, { source, url, author, clock }) {
  if (!boundedText(html)) return [];
  const clean = removeGuideChrome(html);
  const main = htmlBlocks(clean, /<(\/?)(main)\b[^<>]*>/giu).next().value?.inner ?? clean;
  const body = source === 'expcarry'
    ? htmlBlocks(main, /<(\/?)(article)\b[^<>]*>/giu).next().value?.inner ?? main : main;
  const editedAt = source === 'expcarry' ? expCarryEditedAt(clean, body) : null;
  const headings = [...htmlBlocks(body, /<(\/?)(h[1-6])\b[^<>]*>/giu)];
  const ingestedAt = clock();
  const posts = new Map();
  let trapHeadingLevel = Infinity;
  for (const [index, heading] of headings.entries()) {
    const title = plainHtml(heading.inner);
    if (source === 'deeparam') {
      const level = Number(heading.tag[1]);
      if (level <= trapHeadingLevel) trapHeadingLevel = Infinity;
      if (POOL_EXCLUSION_TITLE.test(title)) continue;
      if (TRAP_TITLE.test(title)) trapHeadingLevel = level;
      if (level >= trapHeadingLevel) continue;
    }
    if (!/^h[234]$/u.test(heading.tag)) continue;
    if (!title || posts.has(title)) continue;
    const section = body.slice(heading.end, headings[index + 1]?.index).split(/<\/article\s*>/iu, 1)[0];
    const description = source === 'deeparam' ? plainHtml(section)
      : [...htmlBlocks(section, /<(\/?)(p|li)\b[^<>]*>/giu)].map(({ inner }) => plainHtml(inner)).filter(Boolean).join('\n');
    if (!description) continue;
    if (source === 'deeparam' && (TRAP_PREFIX.test(description)
      || TRAP_BADGE.test(section) || POOL_EXCLUSION_PREFIX.test(description))) continue;
    const id = `${source}:${createHash('sha256').update(title).digest('hex').slice(0, 16)}`;
    posts.set(title, {
      source, id, title, description, tags: ['ARAM Mayhem'], author, url,
      publishedAt: null, views: null, likes: null, ingestedAt,
      ...(editedAt ? { editedAt, dateBasis: 'author-updated' } : {}),
    });
  }
  return [...posts.values()];
}

export function parseExpCarryHtml(html, { clock = clockNow } = {}) {
  return parseGuideSections(html, { source: 'expcarry', url: EXPCARRY_URL, author: 'ExpCarry', clock });
}

export function parseDeepAramKitchenHtml(html, { clock = clockNow } = {}) {
  return parseGuideSections(html, { source: 'deeparam', url: DEEPARAM_URL, author: 'DeepARAM', clock });
}

async function readResponse(response) {
  const tooLarge = () => new Error(`Community response exceeds ${MAX_RESPONSE_BYTES} bytes`);
  if (Number(response.headers?.get('content-length')) > MAX_RESPONSE_BYTES) {
    await response.body?.cancel?.().catch(() => {});
    throw tooLarge();
  }
  if (!response.body?.getReader) {
    const text = await response.text();
    if (Buffer.byteLength(text) > MAX_RESPONSE_BYTES) throw tooLarge();
    return text;
  }
  const reader = response.body.getReader();
  const chunks = [];
  let bytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return Buffer.concat(chunks, bytes).toString('utf8');
      bytes += value.byteLength;
      if (bytes > MAX_RESPONSE_BYTES) throw tooLarge();
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

async function fetchPage(fetcher, url, blockedStatuses, headers, allowBilibiliRedirect = false) {
  const options = { headers, signal: AbortSignal.timeout(25_000) };
  let response = await fetcher(url, { ...options, redirect: allowBilibiliRedirect ? 'manual' : 'error' });
  if (allowBilibiliRedirect && BILIBILI_REDIRECT_STATUSES.includes(response.status)) {
    const location = response.headers?.get('location');
    await response.body?.cancel?.().catch(() => {});
    const nextUrl = location && URL.parse(location, url);
    if (nextUrl?.origin !== BILIBILI_SEARCH_ORIGIN || nextUrl.username || nextUrl.password ||
        !['/all', '/zh-Hans/all'].includes(nextUrl.pathname)) {
      throw new Error('Rejected Bilibili search redirect');
    }
    response = await fetcher(nextUrl.href, { ...options, redirect: 'error' });
  }
  const blocked = blockedStatuses.includes(response.status);
  if (blocked || !(response.ok ?? (response.status >= 200 && response.status < 300))) {
    await response.body?.cancel?.().catch(() => {});
    if (blocked) return { text: '', blocked: `HTTP ${response.status}` };
    throw new Error(`HTTP ${response.status}`);
  }
  return { text: await readResponse(response), blocked: null };
}

async function fetchVideoPosts(fetcher, requests, { blockedStatuses, headers, pauseMs = 0, allowBilibiliRedirect }) {
  const posts = new Map();
  let blocked = null;
  for (const [index, { url, parse, limit }] of requests.entries()) {
    if (index && pauseMs > 0) await delay(pauseMs);
    try {
      const page = await fetchPage(fetcher, url, blockedStatuses, headers, allowBilibiliRedirect);
      blocked = page.blocked;
      if (blocked) break;
      const videos = parse(page.text);
      for (const post of videos.slice(0, limit ?? videos.length)) {
        if (!posts.has(post.id)) posts.set(post.id, post);
      }
    } catch (error) {
      return { posts: [...posts.values()], blocked, error: error instanceof Error ? error.message : String(error) };
    }
  }
  return { posts: [...posts.values()], blocked };
}

export function fetchBilibiliHexVideos({ fetcher = fetch, keywords = DEFAULT_BILIBILI_KEYWORDS, maxPerKeyword = 25, pauseMs = 0 } = {}) {
  const requests = keywords.map(keyword => ({
    url: `${BILIBILI_SEARCH_ORIGIN}/zh-Hans/all?keyword=${encodeURIComponent(keyword)}&order=pubdate`,
    parse: parseBilibiliSearchHtml, limit: Math.max(0, maxPerKeyword),
  }));
  return fetchVideoPosts(fetcher, requests, {
    blockedStatuses: [403, 412, 429], headers: CHINESE_BROWSER_HEADERS, pauseMs, allowBilibiliRedirect: true,
  });
}

export function fetchYouTubeHexVideos({ fetcher = fetch, keywords = DEFAULT_YOUTUBE_KEYWORDS, channelIds = [], now = Date.now() } = {}) {
  const requests = [
    ...keywords.map(keyword => ({
      url: `https://www.youtube.com/results?search_query=${encodeURIComponent(keyword)}`,
      parse: html => parseYouTubeSearchHtml(html, { now }),
    })),
    ...channelIds.map(channelId => ({
      url: `https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(channelId)}`,
      parse: parseYouTubeAtomRss,
    })),
  ];
  return fetchVideoPosts(fetcher, requests, { blockedStatuses: [403, 429] });
}

async function fetchGuide(fetcher, url, parse, clock) {
  const { text, blocked } = await fetchPage(fetcher, url, [403, 429]);
  return { posts: blocked ? [] : parse(text, { clock }), blocked };
}

export function fetchExpCarryHexGuides({ fetcher = fetch, clock } = {}) {
  return fetchGuide(fetcher, EXPCARRY_URL, parseExpCarryHtml, clock);
}

export function fetchDeepAramKitchen({ fetcher = fetch, clock } = {}) {
  return fetchGuide(fetcher, DEEPARAM_URL, parseDeepAramKitchenHtml, clock);
}

const COLLECTORS = new Map([
  ['bilibili', fetchBilibiliHexVideos], ['youtube', fetchYouTubeHexVideos],
  ['expcarry', fetchExpCarryHexGuides], ['deeparam', fetchDeepAramKitchen],
]);

export const LIVE_COMMUNITY_SOURCES = Object.freeze([...COLLECTORS.keys()]);
export const MAX_COMMUNITY_INTAKE_BYTES = 2 * 1024 * 1024;

export async function readCommunityIntake(filename) {
  try {
    const stat = await fs.lstat(filename);
    if (!stat.isFile() || stat.size > MAX_COMMUNITY_INTAKE_BYTES) throw new Error('Invalid or oversized community intake file');
    const bytes = await fs.readFile(filename);
    if (bytes.length > MAX_COMMUNITY_INTAKE_BYTES) throw new Error('Community intake file exceeds 2 MiB');
    const intake = JSON.parse(bytes);
    const entries = Array.isArray(intake) ? intake : intake?.entries;
    if (!Array.isArray(entries) || entries.some(post => !post || typeof post.source !== 'string' || typeof post.title !== 'string')) {
      throw new Error('Community intake must contain an array of raw posts');
    }
    return entries;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return [];
  }
}

export async function collectCommunityCandidates({
  data, fetcher = fetch, sources = LIVE_COMMUNITY_SOURCES, intervalMs = 1800, clock = clockNow, sleep = delay,
} = {}) {
  const index = buildEntityIndex(data);
  const candidates = [];
  const bySource = new Map();
  let totalFetched = 0;
  for (const source of new Set(sources)) {
    if (bySource.size && intervalMs > 0) await sleep(intervalMs);
    const stats = { fetched: 0, extracted: 0, blocked: null, error: null };
    bySource.set(source, stats);
    try {
      const collector = COLLECTORS.get(source);
      if (!collector) throw new Error(`Unknown community source: ${source}`);
      const ingestedAt = clock();
      const { posts, blocked, error = null } = await collector({ fetcher, clock: () => ingestedAt, now: Date.parse(ingestedAt) });
      Object.assign(stats, { fetched: posts.length, blocked, error });
      totalFetched += posts.length;
      for (const post of posts) {
        const entities = extractCommunityEntities(post, index, data);
        if (entities?.mode !== 'hex') continue;
        candidates.push({ ...post, ingestedAt, ...entities });
        stats.extracted++;
      }
    } catch (error) {
      stats.error = error instanceof Error ? error.message : String(error);
    }
  }
  return { candidates, stats: { bySource: Object.fromEntries(bySource), totalFetched, totalExtracted: candidates.length } };
}
