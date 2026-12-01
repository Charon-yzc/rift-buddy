import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isAllowedCommunityUrl } from '../src/core/community-radar.mjs';
import { atomicJSON } from './data.mjs';

const MiB = 1024 * 1024;
const subtitleTypes = new Set(['.vtt', '.srt', '.json3', '.json', '.txt']);
const mediaTypes = new Set(['.mp4', '.mkv', '.webm', '.mov', '.mp3', '.m4a', '.wav', '.flac', '.ogg', '.aac']);
const whisperScript = fileURLToPath(new URL('../scripts/transcribe-audio.py', import.meta.url));
const entities = new Map(Object.entries({
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', lrm: '', rlm: '',
  ndash: '–', mdash: '—', hellip: '…', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”',
}));

function captionText(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/<br\s*\/?\s*>/gi, ' ')
    .replace(/<\/?[a-z][^<>\n]*>|<(?:\d+:)?\d{2}:\d{2}\.\d{3}>/gi, '')
    .replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (entity, key) => {
      if (!key.startsWith('#')) return entities.get(key.toLowerCase()) ?? entity;
      const code = key[1].toLowerCase() === 'x' ? parseInt(key.slice(2), 16) : Number(key.slice(1));
      return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)
        ? String.fromCodePoint(code) : '�';
    }).replace(/\s+/gu, ' ').trim();
}

function transcript(segments) {
  return { segments, text: segments.map(segment => segment.text).join('\n') };
}

function validTime(start, end) {
  return Number.isFinite(start) && start >= 0 && Number.isFinite(end) && end >= start;
}

function seconds(time) {
  return time.replace(',', '.').split(':').reduce((total, part) => total * 60 + Number(part), 0);
}

const timing = /^((?:\d+:)?[0-5]\d:[0-5]\d[.,]\d{3})\s+-->\s+((?:\d+:)?[0-5]\d:[0-5]\d[.,]\d{3})(?:\s|$)/u;

function extendsCaption(text, prior) {
  return text.startsWith(prior) &&
    !(/[a-z0-9]$/i.test(prior) && /^[a-z0-9]/i.test(text.slice(prior.length)));
}

function parseTimedText(input, rolling) {
  const segments = [];
  let previous;
  for (const block of input.replace(/^\uFEFF/u, '').replace(/\r\n?/g, '\n').trim().split(/\n(?:[ \t]*\n)+/u)) {
    const lines = block.split('\n');
    if (rolling && /^(?:WEBVTT|NOTE|STYLE|REGION)(?:\s|$)/u.test(lines[0])) continue;
    const index = timing.test(lines[0]) ? 0 : 1; // A cue identifier is optional.
    const match = timing.exec(lines[index] ?? '');
    if (!match) continue;
    const start = seconds(match[1]), end = seconds(match[2]);
    const rows = lines.slice(index + 1).map(captionText).filter(Boolean);
    const text = rows.join(' ');
    if (!text || !validTime(start, end)) continue;

    // YouTube paints new words onto the current cue, then rolls its last line
    // to the top of the next cue. Compare the original cues, before trimming.
    let fresh = text;
    if (rolling && previous && start >= previous.start) {
      const last = segments.at(-1);
      if (extendsCaption(text, previous.text)) {
        last.text += text.slice(previous.text.length);
        last.end = Math.max(last.end, end);
        fresh = '';
      } else {
        let overlap = Math.min(previous.rows.length, rows.length);
        while (overlap && previous.rows[previous.rows.length - overlap] !== rows[0]) overlap--;
        if (overlap && rows.slice(0, overlap).every((row, i) => row === previous.rows.at(i - overlap))) {
          fresh = rows.slice(overlap).join(' ');
          if (!fresh) last.end = Math.max(last.end, end);
        } else if (extendsCaption(text, previous.rows.at(-1))) {
          fresh = text.slice(previous.rows.at(-1).length).trim();
        }
      }
    }
    if (fresh) segments.push({ start, end, text: fresh });
    previous = { start, rows, text };
  }
  return transcript(segments);
}

export const parseVttSubtitles = vtt => parseTimedText(vtt, true);
export const parseSrtSubtitles = srt => parseTimedText(srt, false);

function jsonValue(input) {
  return typeof input === 'string' ? JSON.parse(input.replace(/^\uFEFF/u, '')) : input;
}

export function parseJson3Subtitles(input) {
  const segments = [];
  for (const event of jsonValue(input)?.events ?? []) {
    const start = event?.tStartMs / 1000;
    const end = start + (event?.dDurationMs ?? 0) / 1000;
    const text = captionText(event?.segs?.map(seg => seg?.utf8 ?? '').join(''));
    if (validTime(start, end) && text) segments.push({ start, end, text });
  }
  return transcript(segments);
}

export function parseBilibiliSubtitleJson(input) {
  const segments = [];
  for (const row of jsonValue(input)?.body ?? []) {
    const text = captionText(row?.content);
    if (validTime(row?.from, row?.to) && text) segments.push({ start: row.from, end: row.to, text });
  }
  return transcript(segments);
}

async function boundedText(filename, limit) {
  const file = await fs.open(filename, 'r');
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > limit) throw Error(`Expected a regular file within the ${limit / MiB} MiB size limit: ${path.basename(filename)}`);
    // Bound the read on the same descriptor even if another writer grows the file.
    const buffer = Buffer.alloc(stat.size);
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await file.read(buffer, offset, buffer.length - offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    return buffer.toString('utf8', 0, offset).replace(/^\uFEFF/u, '');
  } finally {
    await file.close();
  }
}

export async function parseTranscriptFile(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (!subtitleTypes.has(ext)) throw Error(`Unsupported transcript extension: ${ext}`);
  const text = await boundedText(filePath, 2 * MiB);
  if (ext === '.txt') return { segments: [], text: text.trim() };
  if (ext === '.srt') return parseSrtSubtitles(text);
  if (ext === '.vtt') return parseVttSubtitles(text);
  const json = jsonValue(text);
  return ext === '.json3' || Array.isArray(json?.events) ? parseJson3Subtitles(json) : parseBilibiliSubtitleJson(json);
}

const preferredNames = [
  ['亚索', '永恩', '阿狸', '金克丝', '拉克丝', '墨菲特'],
  ['珠光护手', '利刃华尔兹', '炼狱导管', '双刀流'],
  ['无尽之刃', '心之钢', '卢登的伙伴', '灭世者的死亡之帽', '狂徒铠甲'],
];

export function buildAsrInitialPrompt(data) {
  const terms = ['英雄联盟', '海克斯大乱斗', '召唤师峡谷', '强化符文', '双排组合'];
  const catalogs = [data?.champions, data?.augments, data?.items];
  for (const [index, catalog] of catalogs.entries()) {
    const names = Object.values(catalog ?? {}).map(entry => stringValue(entry?.name)).filter(Boolean);
    const preferred = preferredNames[index].filter(name => names.includes(name));
    const unique = new Set([...preferred, ...names]);
    let count = 0;
    for (const name of unique) {
      if (name.length > 16 || terms.includes(name)) continue;
      if (terms.join('、').length + name.length + 2 > 260) break;
      terms.push(name);
      if (++count === 6) break;
    }
  }
  return terms.join('、') + '。';
}

function run(bin, args, impl, timeout, maxBuffer = MiB) {
  const options = { windowsHide: true, shell: false, encoding: 'utf8', timeout, maxBuffer };
  return new Promise((resolve, reject) => {
    const child = impl(bin, args, options, (error, stdout, stderr) => {
      if (error) reject(error);
      else resolve({ stdout, stderr });
    });
    // Accept a promisified execFile in callers and tests as well.
    if (typeof child?.then === 'function') child.then(resolve, reject);
  });
}

const probeCache = new Map();
async function resolveTool(name, overrides, impl) {
  if (Object.hasOwn(overrides, name)) return overrides[name];
  const python = name === 'asrPython';
  const candidates = python
    ? [process.env.RIFT_BUDDY_PYTHON, 'C:\\Users\\23644\\miniconda3\\python.exe', 'python', 'python3']
    : [name === 'ytDlp' ? 'yt-dlp' : 'ffmpeg'];
  const args = python ? ['-B', '-c', 'import faster_whisper'] : [name === 'ytDlp' ? '--version' : '-version'];
  const key = JSON.stringify([name, candidates, process.env.PATH]);
  if (impl === execFile && probeCache.has(key)) return probeCache.get(key);
  const probe = async () => {
    for (const candidate of new Set(candidates.filter(Boolean))) {
      try {
        await run(candidate, args, impl, python ? 30_000 : 5_000);
        return candidate;
      } catch { /* Try the next interpreter with faster-whisper installed. */ }
    }
    return null;
  };
  const result = probe();
  if (impl === execFile) {
    probeCache.set(key, result);
    result.then(bin => { if (!bin) probeCache.delete(key); });
  }
  return result;
}

export async function resolveMediaTools(overrides = {}) {
  const names = ['ytDlp', 'ffmpeg', 'asrPython'];
  return Object.fromEntries(await Promise.all(names.map(async name =>
    [name, await resolveTool(name, overrides, overrides.execFileImpl ?? execFile)])));
}

function videoAddress(url, local) {
  let address;
  try { address = new URL(url); } catch { /* Report the same invalid URL error below. */ }
  const host = address?.hostname;
  const douyin = ['www.douyin.com', 'douyin.com', 'v.douyin.com'].includes(host);
  if (douyin && !local) {
    throw Error('Remote Douyin video intake is unavailable. Pass a local audio, video or subtitle file with localPath, or use pnpm community:intake with the Douyin share text.');
  }
  // A Douyin link on a local input is provenance only. Normalize the bare host
  // to the repository's allowlisted spelling before using it as a cache key.
  if (douyin && local) url = url.replace(/^https:\/\/douyin\.com\//u, 'https://www.douyin.com/');
  if (!isAllowedCommunityUrl(url)) throw Error('Expected an allowed canonical Bilibili or YouTube video URL.');
  if (host === 'www.youtube.com') return { source: 'youtube', url, id: address.searchParams.get('v') };
  if (host === 'www.bilibili.com') {
    const id = address.pathname.split('/')[2];
    return { source: 'bilibili', url: `https://www.bilibili.com/video/${id}/`, id };
  }
  if (douyin && local) return { source: 'douyin', url, id: address.pathname.split('/').filter(Boolean).at(-1) };
  throw Error('Only canonical Bilibili and YouTube video URLs support remote transcripts.');
}

const stringValue = value => typeof value === 'string' && value.trim() ? value.trim() : null;
const nonnegative = value => Number.isFinite(value) && value >= 0 ? value : null;

function publishedAt(info) {
  const day = /^(\d{4})(\d{2})(\d{2})$/u.exec(info.upload_date);
  if (day) {
    const date = new Date(`${day[1]}-${day[2]}-${day[3]}T00:00:00Z`);
    if (Number.isFinite(date.getTime()) && date.getUTCDate() === Number(day[3])) return date.toISOString();
  }
  if (!Number.isFinite(info.timestamp)) return null;
  const date = new Date(info.timestamp * 1000);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

function metadata(input, address, info = {}) {
  return {
    source: address?.source ?? stringValue(input.source) ?? 'local',
    id: stringValue(info.id) ?? address?.id ?? null,
    url: address?.url ?? null,
    title: stringValue(info.title) ?? stringValue(input.title) ?? (input.localPath ? path.parse(input.localPath).name : ''),
    description: stringValue(info.description) ?? '',
    author: stringValue(info.uploader) ?? stringValue(info.channel) ?? stringValue(info.creator) ?? stringValue(info.author),
    tags: Array.isArray(info.tags) ? info.tags.map(stringValue).filter(Boolean) : [],
    publishedAt: publishedAt(info),
    views: nonnegative(info.view_count),
    durationSec: nonnegative(info.duration),
    transcriptSource: 'none', language: null, segments: [], text: '', cached: false,
  };
}

async function loadCache(filename, base) {
  let entry;
  try {
    entry = JSON.parse(await boundedText(filename, 4 * MiB));
  } catch (error) {
    if (error.code && error.code !== 'ENOENT' && error.code !== 'EISDIR') throw error;
    return null;
  }
  if (!stringValue(entry?.text) || !['subtitle', 'local-transcript', 'local-asr'].includes(entry.transcriptSource)) return null;
  const result = { ...base };
  for (const key of Object.keys(result)) if (Object.hasOwn(entry, key)) result[key] = entry[key];
  if (result.url !== base.url || result.source !== base.source ||
      !['title', 'description'].every(key => typeof result[key] === 'string') ||
      !['id', 'author', 'publishedAt', 'language'].every(key => result[key] === null || typeof result[key] === 'string') ||
      !['views', 'durationSec'].every(key => result[key] === null || nonnegative(result[key]) !== null) ||
      !Array.isArray(result.tags) || !result.tags.every(tag => typeof tag === 'string') ||
      !validSegments(result.segments)) return null;
  return { ...result, cached: true };
}

async function withTempDir(task) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'rift-video-transcript-'));
  try {
    return await task(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}

async function checkMediaFile(filename, limit) {
  const stat = await fs.stat(filename);
  if (!stat.isFile() || stat.size > limit) throw Error(`Media input must be a regular file within the ${limit}-byte size limit.`);
}

function validSegments(segments) {
  return Array.isArray(segments) && segments.every(s => validTime(s?.start, s?.end) && typeof s.text === 'string');
}

async function transcribeMedia(filename, dir, base, context, durationLimit = null) {
  const wav = path.join(dir, 'audio.wav');
  const promptFile = path.join(dir, 'prompt.txt');
  const { tool, impl, scriptPath, asrModel, data } = context;
  const ffmpeg = await tool('ffmpeg');
  const python = await tool('asrPython');
  await run(ffmpeg, ['-nostdin', '-hide_banner', '-loglevel', 'error', '-protocol_whitelist', 'file,pipe',
    '-i', filename, '-vn', '-ac', '1', '-ar', '16000', ...(durationLimit ? ['-t', String(durationLimit)] : []),
    '-f', 'wav', wav], impl, 180_000);
  await fs.writeFile(promptFile, buildAsrInitialPrompt(data), 'utf8');
  const { stdout } = await run(python, [scriptPath, '--audio', wav, '--model', asrModel, '--prompt-file', promptFile],
    impl, 30 * 60_000, 8 * MiB);
  const asr = JSON.parse(stdout);
  if (typeof asr?.text !== 'string' || !validSegments(asr.segments)) {
    throw Error('Invalid transcript from faster-whisper.');
  }
  return {
    ...base, transcriptSource: asr.text.trim() ? 'local-asr' : 'none',
    language: stringValue(asr.language), durationSec: base.durationSec ?? nonnegative(asr.durationSec),
    segments: asr.segments.map(({ start, end, text }) => ({ start, end, text })), text: asr.text.trim(),
  };
}

const subLanguages = ['zh-Hans', 'zh-CN', 'zh', 'zh-Hant', 'zh-TW', 'en'];
const subtitleSuffix = /\.(?:vtt|srt|json3|bcc\.json)$/i;
function subtitleCandidate(name) {
  const language = /\.(zh(?:-[a-z0-9]+)*|en(?:-[a-z0-9]+)*)$/i.exec(name.replace(subtitleSuffix, ''))?.[1] ?? null;
  const variants = [language?.toLowerCase(), language?.split('-')[0].toLowerCase()];
  const preferred = variants.map(code => subLanguages.findIndex(lang => lang.toLowerCase() === code)).find(i => i >= 0);
  const rank = preferred ?? subLanguages.length;
  return { name, language, rank };
}

async function findSubtitles(dir) {
  const files = await fs.readdir(dir, { withFileTypes: true });
  const candidates = files.filter(f => f.isFile() && subtitleSuffix.test(f.name)).map(f => subtitleCandidate(f.name));
  candidates.sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name));
  for (const { name, language } of candidates) {
    let parsed;
    try {
      parsed = await parseTranscriptFile(path.join(dir, name));
    } catch (error) {
      if (error.code) throw error;
      continue; // Malformed or oversized captions can coexist with usable tracks.
    }
    if (parsed.text) return { ...parsed, language, transcriptSource: 'subtitle' };
  }
  return null;
}

const audioFormat = 'worstaudio[ext=m4a]/worstaudio/bestaudio[abr<=64]/bestaudio';
async function remoteTranscript(input, address, dir, context) {
  const { impl, tool, allowAsr, maxAudioBytes, maxDurationSec, cookiesFile } = context;
  const common = ['--ignore-config', '--no-cache-dir', '--no-playlist', '--no-warnings', '--no-progress'];
  if (cookiesFile != null) {
    const cookiePath = path.resolve(cookiesFile);
    if (!(await fs.stat(cookiePath)).isFile()) throw Error('cookiesFile must point to a regular file.');
    // yt-dlp writes updated cookies back on exit. Give both tiers a private copy.
    const cookieJar = path.join(dir, 'cookies.txt');
    await fs.copyFile(cookiePath, cookieJar);
    common.push('--cookies', cookieJar);
  }
  const ytDlp = await tool('ytDlp');
  const infoFile = path.join(dir, 'video.info.json');
  try {
    await run(ytDlp, [...common, '--ignore-errors', '--write-subs', '--write-auto-subs', '--sub-langs', subLanguages.join(','),
      '--sub-format', 'vtt/srt/json3', '--skip-download', '--write-info-json',
      '-o', path.join(dir, 'video.%(ext)s'), '--', address.url], impl, 120_000);
  } catch (error) {
    // A failed caption track can set status 1 even when other tracks and metadata succeeded.
    if (error.code !== 1 || !(await fs.stat(infoFile).catch(() => null))?.isFile()) throw error;
  }
  const info = JSON.parse(await boundedText(infoFile, 32 * MiB));
  const base = metadata(input, address, info);
  const subtitles = await findSubtitles(dir);
  if (subtitles) return { ...base, ...subtitles };
  if (!allowAsr || info.is_live || info.live_status === 'is_live' ||
      !base.durationSec || base.durationSec > maxDurationSec) return base;

  await run(ytDlp, [...common, '-f', audioFormat, '--max-filesize', String(maxAudioBytes),
    '-o', path.join(dir, 'audio.%(ext)s'), '--', address.url], impl, 300_000);
  const files = await fs.readdir(dir, { withFileTypes: true });
  const downloaded = files.find(f => f.isFile() && /^audio\.[a-z0-9]+$/i.test(f.name) && !/\.(part|ytdl)$/i.test(f.name));
  // yt-dlp can exit successfully after skipping an oversized format.
  if (!downloaded) return base;
  let filename = path.join(dir, downloaded.name);
  await checkMediaFile(filename, maxAudioBytes);
  if (downloaded.name.toLowerCase() === 'audio.wav') {
    const original = path.join(dir, 'original.wav');
    await fs.rename(filename, original);
    filename = original;
  }
  return transcribeMedia(filename, dir, base, context, maxDurationSec);
}

export async function fetchVideoTranscript(input, {
  allowAsr = true, asrModel = 'small', maxDurationSec = 900, maxAudioBytes = 30 * MiB,
  cacheDir = null, data = null, cookiesFile = null, tools = null, execFileImpl = null, scriptPath = whisperScript,
} = {}) {
  if (!input?.localPath && !input?.url) throw Error('A video URL or localPath is required.');
  const address = input.url != null ? videoAddress(input.url, Boolean(input.localPath)) : null;
  const base = metadata(input, address);
  const cacheFile = cacheDir && address && path.join(cacheDir, createHash('sha256').update(address.url).digest('hex') + '.json');
  if (cacheFile) {
    const cached = await loadCache(cacheFile, base);
    if (cached) return cached;
  }
  if (!Number.isFinite(maxDurationSec) || maxDurationSec < 0 || !Number.isSafeInteger(maxAudioBytes) || maxAudioBytes <= 0) {
    throw Error('Invalid media duration or byte limit.');
  }
  const impl = execFileImpl ?? execFile;
  const tool = async name => {
    const bin = await resolveTool(name, tools ?? {}, impl);
    if (!bin) throw Error(`Required media tool unavailable: ${name}${name === 'asrPython' ? ' (Python with faster-whisper)' : ''}`);
    return bin;
  };
  const context = { impl, tool, scriptPath, data, allowAsr, asrModel, maxDurationSec, maxAudioBytes, cookiesFile };
  let result;
  if (input.localPath) {
    const filename = path.resolve(input.localPath);
    const ext = path.extname(filename).toLowerCase();
    if (subtitleTypes.has(ext)) {
      result = { ...base, ...await parseTranscriptFile(filename), transcriptSource: 'local-transcript' };
    } else if (mediaTypes.has(ext)) {
      await checkMediaFile(filename, 200 * MiB);
      result = allowAsr ? await withTempDir(dir => transcribeMedia(filename, dir, base, context)) : base;
    } else throw Error(`Unsupported local transcript or media extension: ${ext}`);
  } else {
    result = await withTempDir(dir => remoteTranscript(input, address, dir, context));
  }
  if (cacheFile && result.text && result.transcriptSource !== 'none' && Buffer.byteLength(JSON.stringify(result)) <= 4 * MiB) {
    await atomicJSON(cacheFile, result);
  }
  return result;
}
