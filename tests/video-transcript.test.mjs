import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  buildAsrInitialPrompt,
  fetchVideoTranscript,
  parseBilibiliSubtitleJson,
  parseJson3Subtitles,
  parseSrtSubtitles,
  parseTranscriptFile,
  parseVttSubtitles,
  resolveMediaTools,
} from '../services/video-transcript.mjs';

const youtubeUrl = 'https://www.youtube.com/watch?v=AbCdEf123_-';
const bilibiliUrl = 'https://www.bilibili.com/video/BV12vWG6gEY9/';
const tools = { ytDlp: 'mock-yt-dlp', ffmpeg: 'mock-ffmpeg', asrPython: 'mock-python' };
const resultKeys = [
  'source', 'id', 'url', 'title', 'description', 'author', 'tags', 'publishedAt',
  'views', 'durationSec', 'transcriptSource', 'language', 'segments', 'text', 'cached',
].sort();
const srt = '1\r\n00:00:01,250 --> 00:00:03,500\r\n<i>先选强化</i> &amp; <b>再买装备</b>\r\n';
const vtt = 'WEBVTT\n\n00:00:00.000 --> 00:00:02.000\n<c.zh>先选强化</c>\n';
const gameData = {
  champions: [{ name: '阿木木' }, { name: '阿狸' }],
  augments: [{ name: '炼狱导管', enabled: true }],
  items: { 3089: { name: '灭世者的死亡之帽', inStore: true } },
};

function argValue(args, flag) {
  const index = args.indexOf(flag);
  assert.ok(index >= 0, `missing ${flag} in ${args.join(' ')}`);
  return args[index + 1];
}

function mockExec(handlers) {
  const calls = [];
  const execFileImpl = async (binary, args, options) => {
    calls.push({ binary, args });
    assert.ok(Array.isArray(args));
    assert.equal(options.windowsHide, true);
    assert.ok(options.maxBuffer > 0);
    assert.ok(options.timeout > 0);
    assert.ok(!options.shell);
    assert.ok(Object.hasOwn(handlers, binary), `unexpected subprocess ${binary}`);
    return (await handlers[binary](args)) ?? { stdout: '', stderr: '' };
  };
  return { calls, options: { tools, execFileImpl } };
}

async function tempDir(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'rift-video-transcript-test-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}

async function writeVideoMetadata(args, overrides = {}) {
  assert.ok(args.includes('--no-playlist'));
  assert.ok(args.includes('--write-subs'));
  assert.ok(args.includes('--write-auto-subs'));
  assert.ok(args.includes('--skip-download'));
  assert.ok(args.includes('--write-info-json'));
  assert.ok(args.includes('--ignore-errors'));
  assert.ok(args.includes('--no-warnings'));
  assert.equal(argValue(args, '--sub-langs'), 'zh-Hans,zh-CN,zh,zh-Hant,zh-TW,en');
  assert.equal(argValue(args, '--sub-format'), 'vtt/srt/json3');
  const metadataPath = argValue(args, '-o').replace('%(ext)s', 'info.json');
  assert.equal(path.basename(metadataPath), 'video.info.json');
  await fs.writeFile(metadataPath, JSON.stringify({
    id: 'AbCdEf123_-',
    title: '海克斯大乱斗攻略',
    description: '实战强化选择',
    uploader: '攻略作者',
    tags: ['大乱斗', '强化'],
    upload_date: '20261128',
    view_count: 12345,
    duration: 120,
    ...overrides,
  }));
  return path.dirname(metadataPath);
}

async function mockFfmpeg(args, expectedInput) {
  assert.equal(argValue(args, '-i'), expectedInput);
  assert.ok(args.includes('-vn'));
  assert.equal(argValue(args, '-ac'), '1');
  assert.equal(argValue(args, '-ar'), '16000');
  assert.equal(argValue(args, '-f'), 'wav');
  const output = args.at(-1);
  assert.equal(path.basename(output), 'audio.wav');
  await fs.writeFile(output, 'mock 16 kHz mono WAV');
  return output;
}

async function mockAsr(args, { audio, model, script, duration }) {
  if (script) assert.equal(args[0], script);
  assert.equal(path.basename(args[0]), 'transcribe-audio.py');
  assert.equal(argValue(args, '--audio'), audio);
  assert.equal(argValue(args, '--model'), model);
  assert.equal(await fs.readFile(audio, 'utf8'), 'mock 16 kHz mono WAV');
  assert.match(await fs.readFile(argValue(args, '--prompt-file'), 'utf8'), /海克斯大乱斗/u);
  return {
    stdout: JSON.stringify({
      schema: 1, engine: 'faster-whisper', model, device: 'cuda', computeType: 'float16',
      language: 'zh', durationSec: duration,
      segments: [{ start: 0, end: 2.5, text: '先选强化，再买装备。' }],
      text: '先选强化，再买装备。',
    }),
    stderr: '',
  };
}

test('Whisper retries a lazy CUDA failure only in auto mode and discards partial segments', async t => {
  const dir = await tempDir(t);
  const audio = path.join(dir, 'clip.wav');
  await fs.writeFile(audio, '');
  await fs.writeFile(path.join(dir, 'ctranslate2.py'), 'def get_cuda_device_count(): return 1\n');
  await fs.writeFile(path.join(dir, 'faster_whisper.py'), `
from types import SimpleNamespace

class WhisperModel:
    def __init__(self, model, device, compute_type):
        assert (device, compute_type) in [('cuda', 'float16'), ('cpu', 'int8')]
        self.device = device

    def transcribe(self, *args, **kwargs):
        def segments():
            yield SimpleNamespace(start=0, end=1, text='已重试' if self.device == 'cpu' else 'partial')
            if self.device == 'cuda':
                raise RuntimeError('cublas64_12.dll cannot be loaded\\nsecond line')
        return segments(), SimpleNamespace(language='zh', duration=1)
`);
  const python = process.env.RIFT_BUDDY_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
  const script = path.resolve(import.meta.dirname, '../scripts/transcribe-audio.py');
  const run = (...args) => spawnSync(python, ['-B', '-S', script, '--audio', audio, ...args], {
    encoding: 'utf8', env: { ...process.env, PYTHONPATH: dir }, windowsHide: true, timeout: 10000,
  });
  const auto = run();
  if (auto.error?.code === 'ENOENT') return t.skip('Python is unavailable');
  assert.ifError(auto.error);
  assert.equal(auto.status, 0, auto.stderr);
  assert.match(auto.stderr.trim(), /^Falling back from CUDA to CPU int8: [^\r\n]*cublas64_12\.dll[^\r\n]*$/u);
  const result = JSON.parse(auto.stdout);
  assert.equal(result.device, 'cpu');
  assert.equal(result.computeType, 'int8');
  assert.deepEqual(result.segments, [{ start: 0, end: 1, text: '已重试' }]);

  const cuda = run('--device', 'cuda');
  assert.ifError(cuda.error);
  assert.equal(cuda.status, 1);
  assert.equal(cuda.stdout, '');
  assert.match(cuda.stderr, /cublas64_12\.dll/u);
  assert.doesNotMatch(cuda.stderr, /Falling back/u);
});

test('parses WebVTT and merges repeated and extended rolling caption cues', () => {
  const result = parseVttSubtitles(`\uFEFFWEBVTT
Kind: captions

NOTE this is a comment
This line is not speech.

cue-1
00:00:00.000 --> 00:00:01.500 align:start position:0%
<c.auto>Plan</c><00:00:00.500><i> &amp; play</i>

00:00:01.500 --> 00:00:02.000
Plan &amp; play

00:00:02.000 --> 00:00:04.000
Plan &amp; play
<b>then win &#33;</b>

00:00:05.000 --> 00:00:07.000
Use &lt;R&gt; now.
`);
  assert.deepEqual(result.segments, [
    { start: 0, end: 4, text: 'Plan & play then win !' },
    { start: 5, end: 7, text: 'Use <R> now.' },
  ]);
  assert.equal(result.text.replace(/\s+/gu, ' '), 'Plan & play then win ! Use <R> now.');
});

test('removes the line repeated between consecutive WebVTT windows', () => {
  const result = parseVttSubtitles(`WEBVTT

00:00:00.000 --> 00:00:02.000
先清兵线
留好闪现

00:00:02.000 --> 00:00:04.000
留好闪现
<00:00:02.250>等队友开团
`);
  assert.equal(result.text.replace(/\s+/gu, ' '), '先清兵线 留好闪现 等队友开团');
});

test('parses SRT timecodes and strips tags and entity encoding', () => {
  assert.deepEqual(parseSrtSubtitles(srt), {
    segments: [{ start: 1.25, end: 3.5, text: '先选强化 & 再买装备' }],
    text: '先选强化 & 再买装备',
  });
});

test('deduplicates a growing rolled line across a gap without joining unrelated English words', () => {
  const result = parseVttSubtitles([
    'WEBVTT',
    '00:00:00.000 --> 00:00:01.000\n开团\n留好',
    '00:00:02.000 --> 00:00:03.000\n留好闪现',
    '00:00:04.000 --> 00:00:05.000\nA',
    '00:00:06.000 --> 00:00:07.000\nAttack',
  ].join('\n\n'));
  assert.deepEqual(result.segments.map(s => s.text), ['开团 留好', '闪现', 'A', 'Attack']);
});

test('parses SRT cues separated by extra blank lines', () => {
  const result = parseSrtSubtitles(srt + '\r\n\r\n2\r\n00:00:05,000 --> 00:00:07,000\r\n等队友开团\r\n');
  assert.deepEqual(result.segments, [
    { start: 1.25, end: 3.5, text: '先选强化 & 再买装备' },
    { start: 5, end: 7, text: '等队友开团' },
  ]);
});

test('parses timed YouTube JSON3 text fragments and ignores events without speech', () => {
  const json3 = {
    events: [
      { tStartMs: 0, dDurationMs: 20, id: 1 },
      { tStartMs: 1250, dDurationMs: 2250, segs: [{ utf8: '先选' }, { utf8: '强化', tOffsetMs: 100 }] },
    ],
  };
  assert.deepEqual(parseJson3Subtitles(JSON.stringify(json3)), {
    segments: [{ start: 1.25, end: 3.5, text: '先选强化' }],
    text: '先选强化',
  });
});

test('parses timed Bilibili BCC subtitle JSON', () => {
  const json = { body: [{ from: 0.125, to: 2.75, content: '  炼狱导管  ' }] };
  assert.deepEqual(parseBilibiliSubtitleJson(JSON.stringify(json)), {
    segments: [{ start: 0.125, end: 2.75, text: '炼狱导管' }],
    text: '炼狱导管',
  });
});

test('dispatches subtitle files and bounds files larger than 2 MiB', async t => {
  const dir = await tempDir(t);
  const files = [
    ['test.VTT', vtt, '先选强化'],
    ['test.srt', srt, '先选强化 & 再买装备'],
    ['test.json3', '{"events":[{"tStartMs":0,"dDurationMs":300,"segs":[{"utf8":"开团"}]}]}', '开团'],
    ['test.json', '{"body":[{"from":0,"to":1,"content":"撤退"}]}', '撤退'],
    ['test.txt', '  海克斯大乱斗  ', '海克斯大乱斗'],
  ];
  for (const [filename, fixture, expected] of files) {
    const file = path.join(dir, filename);
    await fs.writeFile(file, fixture, 'utf8');
    assert.equal((await parseTranscriptFile(file)).text, expected);
  }
  const oversized = path.join(dir, 'oversized.txt');
  await fs.writeFile(oversized, Buffer.alloc(2 * 1024 * 1024 + 1, 'x'));
  await assert.rejects(async () => parseTranscriptFile(oversized), /2\s*Mi?B|2097152|size|large|limit/iu);
});

test('honors complete media tool overrides without looking up installed tools', async () => {
  const resolved = await resolveMediaTools(tools);
  for (const [name, value] of Object.entries(tools)) assert.equal(resolved[name], value);
});

test('probes configured and PATH Python candidates until faster-whisper imports', async t => {
  const previous = process.env.RIFT_BUDDY_PYTHON;
  const configured = 'mock-configured-python';
  process.env.RIFT_BUDDY_PYTHON = configured;
  t.after(() => {
    if (previous === undefined) delete process.env.RIFT_BUDDY_PYTHON;
    else process.env.RIFT_BUDDY_PYTHON = previous;
  });
  const probes = [];
  const resolved = await resolveMediaTools({
    ytDlp: tools.ytDlp,
    ffmpeg: tools.ffmpeg,
    execFileImpl(binary, args, options, callback) {
      probes.push(binary);
      assert.match(argValue(args, '-c'), /import faster_whisper/u);
      assert.equal(options.windowsHide, true);
      assert.ok(!options.shell);
      const error = binary === 'python3' ? null : Error('mock faster-whisper import failure');
      callback(error, '', '');
    },
  });
  assert.deepEqual(probes, [configured, 'C:\\Users\\23644\\miniconda3\\python.exe', 'python', 'python3']);
  assert.deepEqual(resolved, { ...tools, asrPython: 'python3' });
});

test('builds a concise ASR prompt using mode terms and local game data', () => {
  const modeTerms = ['海克斯大乱斗', '召唤师峡谷', '强化符文', '双排组合'];
  const prompt = buildAsrInitialPrompt(gameData);
  assert.ok(prompt.length <= 260);
  for (const term of [...modeTerms, '阿木木', '阿狸', '炼狱导管', '灭世者的死亡之帽']) {
    assert.ok(prompt.includes(term), `missing ASR term ${term}`);
  }
  const largeCatalog = { champions: Array.from({ length: 500 }, (_, i) => ({ name: `英雄名称${i}` })) };
  assert.ok(buildAsrInitialPrompt(largeCatalog).length <= 260);
  for (const term of modeTerms) assert.ok(buildAsrInitialPrompt().includes(term));
});

test('rejects disallowed hosts, nonvideo community URLs, and shell metacharacters before execution', async () => {
  const { calls, options } = mockExec({});
  for (const url of [
    'https://example.com/watch?v=AbCdEf123_-',
    'https://expcarry.com/lol-aram-mayhem-builds',
    'https://www.youtube.com.example.com/watch?v=AbCdEf123_-',
    'http://www.youtube.com/watch?v=AbCdEf123_-',
    `${youtubeUrl}&list=PL123`,
    `${youtubeUrl};echo test`,
    `${youtubeUrl}%26`,
    `${bilibiliUrl}|echo`,
    `${bilibiliUrl}\ntext`,
  ]) {
    await assert.rejects(() => fetchVideoTranscript({ url }, options), /url|bilibili|youtube/iu);
  }
  assert.deepEqual(calls, []);
});

test('routes remote Douyin to localPath or the share-text intake command', async () => {
  const { calls, options } = mockExec({});
  for (const url of [
    'https://www.douyin.com/video/123456',
    'https://douyin.com/video/123456',
    'https://v.douyin.com/Ab123cd/',
  ]) {
    await assert.rejects(() => fetchVideoTranscript({ url }, options), error => {
      assert.match(error.message, /douyin|抖音/iu);
      assert.match(error.message, /localPath/u);
      assert.match(error.message, /pnpm community:intake/u);
      return true;
    });
  }
  assert.deepEqual(calls, []);
});

test('prefers Chinese spoken subtitles and skips audio and ASR for both supported sites', async t => {
  for (const [source, url, id, dateFields] of [
    ['youtube', youtubeUrl, 'AbCdEf123_-', {}],
    ['bilibili', bilibiliUrl, 'BV12vWG6gEY9', { upload_date: undefined, timestamp: 1795824000 }],
  ]) {
    await t.test(source, async t => {
      let jobDir;
      const cookiesFile = source === 'bilibili' ? path.join(await tempDir(t), 'cookies.txt') : null;
      const cookiesContents = '# Netscape HTTP Cookie File\n';
      if (cookiesFile) await fs.writeFile(cookiesFile, cookiesContents);
      const { calls, options } = mockExec({
        [tools.ytDlp]: async args => {
          assert.ok(args.includes(url));
          assert.ok(!args.includes('--cookies-from-browser'));
          jobDir = await writeVideoMetadata(args, { id, ...dateFields });
          if (cookiesFile) {
            const jar = argValue(args, '--cookies');
            assert.notEqual(jar, cookiesFile);
            assert.equal(path.dirname(jar), jobDir);
            assert.equal(await fs.readFile(jar, 'utf8'), cookiesContents);
            await fs.writeFile(jar, 'mock yt-dlp updated cookies');
          } else assert.ok(!args.includes('--cookies'));
          await fs.writeFile(path.join(jobDir, 'video.en.vtt'), vtt.replace('先选强化', 'Select an augment'));
          await fs.writeFile(path.join(jobDir, 'video.zh-Hans.vtt'), vtt);
          await fs.writeFile(path.join(jobDir, 'video.danmaku.xml'), '<i><d>弹幕</d></i>');
        },
      });
      const result = await fetchVideoTranscript({ url }, { ...options, cookiesFile });
      assert.deepEqual(Object.keys(result).sort(), resultKeys);
      assert.equal(result.source, source);
      assert.equal(result.id, id);
      assert.equal(result.url, url);
      assert.equal(result.title, '海克斯大乱斗攻略');
      assert.equal(result.description, '实战强化选择');
      assert.equal(result.author, '攻略作者');
      assert.deepEqual(result.tags, ['大乱斗', '强化']);
      assert.equal(Date.parse(result.publishedAt), dateFields.timestamp
        ? dateFields.timestamp * 1000
        : Date.UTC(2026, 10, 28));
      assert.equal(result.views, 12345);
      assert.equal(result.durationSec, 120);
      assert.equal(result.transcriptSource, 'subtitle');
      assert.match(result.language, /^zh(?:-|$)/iu);
      assert.deepEqual(result.segments, [{ start: 0, end: 2, text: '先选强化' }]);
      assert.equal(result.text, '先选强化');
      assert.equal(result.cached, false);
      assert.deepEqual(calls.map(({ binary }) => binary), [tools.ytDlp]);
      await assert.rejects(fs.stat(jobDir), { code: 'ENOENT' });
      if (cookiesFile) assert.equal(await fs.readFile(cookiesFile, 'utf8'), cookiesContents);
    });
  }
});

test('rejects an explicit cookies path that is a directory', async t => {
  const { calls, options } = mockExec({});
  const cookiesFile = await tempDir(t);
  await assert.rejects(
    () => fetchVideoTranscript({ url: youtubeUrl }, { ...options, cookiesFile }),
    /cookie|regular file/iu,
  );
  assert.deepEqual(calls, []);
});

test('uses surviving metadata and subtitles after a yt-dlp subtitle error', async () => {
  let jobDir;
  const { calls, options } = mockExec({
    [tools.ytDlp]: async args => {
      jobDir = await writeVideoMetadata(args);
      await fs.writeFile(path.join(jobDir, 'video.zh.vtt'), vtt);
      throw Object.assign(Error('mock subtitle download failed'), { code: 1 });
    },
  });
  const result = await fetchVideoTranscript({ url: youtubeUrl }, options);
  assert.equal(result.transcriptSource, 'subtitle');
  assert.equal(result.title, '海克斯大乱斗攻略');
  assert.equal(result.text, '先选强化');
  assert.deepEqual(calls.map(({ binary }) => binary), [tools.ytDlp]);
  await assert.rejects(fs.stat(jobDir), { code: 'ENOENT' });
});

test('propagates a yt-dlp failure when no metadata was written', async () => {
  let jobDir;
  const { calls, options } = mockExec({
    [tools.ytDlp]: async args => {
      jobDir = path.dirname(argValue(args, '-o'));
      throw Object.assign(Error('mock video retrieval failed'), { code: 1 });
    },
  });
  await assert.rejects(() => fetchVideoTranscript({ url: youtubeUrl }, options), /mock video retrieval failed/u);
  assert.deepEqual(calls.map(({ binary }) => binary), [tools.ytDlp]);
  await assert.rejects(fs.stat(jobDir), { code: 'ENOENT' });
});

test('ignores danmaku and info JSON before downloading low-bitrate audio and invoking local ASR', async () => {
  let jobDir;
  let downloadedAudio;
  let wav;
  const maxAudioBytes = 123456;
  const script = path.resolve('mock scripts', 'transcribe-audio.py');
  const { calls, options } = mockExec({
    [tools.ytDlp]: async args => {
      assert.ok(args.includes(youtubeUrl));
      if (args.includes('--skip-download')) {
        jobDir = await writeVideoMetadata(args);
        await fs.writeFile(path.join(jobDir, 'video.danmaku.xml'), '<i><d>弹幕</d></i>');
        await fs.writeFile(path.join(jobDir, 'video.zh.vtt'), 'WEBVTT\n\n');
        return;
      }
      assert.ok(args.includes('--no-playlist'));
      assert.ok(!args.includes('--cookies-from-browser'));
      assert.equal(argValue(args, '-f'), 'worstaudio[ext=m4a]/worstaudio/bestaudio[abr<=64]/bestaudio');
      assert.equal(argValue(args, '--max-filesize'), String(maxAudioBytes));
      downloadedAudio = argValue(args, '-o').replace('%(ext)s', 'm4a');
      assert.equal(downloadedAudio, path.join(jobDir, 'audio.m4a'));
      await fs.writeFile(downloadedAudio, 'mock downloaded audio');
    },
    [tools.ffmpeg]: async args => { wav = await mockFfmpeg(args, downloadedAudio); },
    [tools.asrPython]: args => mockAsr(args, { audio: wav, model: 'tiny', script, duration: 120 }),
  });
  const result = await fetchVideoTranscript({ url: youtubeUrl }, {
    ...options, asrModel: 'tiny', maxAudioBytes, scriptPath: script, data: gameData,
  });
  assert.deepEqual(Object.keys(result).sort(), resultKeys);
  assert.equal(result.transcriptSource, 'local-asr');
  assert.equal(result.language, 'zh');
  assert.equal(result.durationSec, 120);
  assert.equal(result.text, '先选强化，再买装备。');
  assert.deepEqual(result.segments, [{ start: 0, end: 2.5, text: result.text }]);
  assert.deepEqual(calls.map(({ binary }) => binary), [tools.ytDlp, tools.ytDlp, tools.ffmpeg, tools.asrPython]);
  await assert.rejects(fs.stat(jobDir), { code: 'ENOENT' });
});

test('returns metadata without audio for disabled ASR, live streams and unbounded durations', async t => {
  for (const entry of [
    { name: 'over duration cap', options: { maxDurationSec: 60 } },
    { name: 'ASR disabled', options: { allowAsr: false } },
    { name: 'unknown duration', info: { duration: null } },
    { name: 'live stream', info: { is_live: true } },
  ]) {
    await t.test(entry.name, async () => {
      let jobDir;
      const { calls, options } = mockExec({
        [tools.ytDlp]: async args => { jobDir = await writeVideoMetadata(args, entry.info); },
      });
      const result = await fetchVideoTranscript({ url: youtubeUrl }, { ...options, ...entry.options });
      assert.deepEqual(Object.keys(result).sort(), resultKeys);
      assert.equal(result.transcriptSource, 'none');
      assert.equal(result.title, '海克斯大乱斗攻略');
      assert.equal(result.durationSec, entry.info?.duration === null ? null : 120);
      assert.equal(result.text, '');
      assert.deepEqual(result.segments, []);
      assert.equal(result.cached, false);
      assert.deepEqual(calls.map(({ binary }) => binary), [tools.ytDlp]);
      await assert.rejects(fs.stat(jobDir), { code: 'ENOENT' });
    });
  }
});

test('checks that downloaded audio fits the byte cap before conversion', async () => {
  let jobDir;
  const maxAudioBytes = 8;
  const { calls, options } = mockExec({
    [tools.ytDlp]: async args => {
      if (args.includes('--skip-download')) {
        jobDir = await writeVideoMetadata(args);
        return;
      }
      assert.equal(argValue(args, '--max-filesize'), String(maxAudioBytes));
      await fs.writeFile(argValue(args, '-o').replace('%(ext)s', 'm4a'), Buffer.alloc(maxAudioBytes + 1));
    },
  });
  await assert.rejects(
    () => fetchVideoTranscript({ url: youtubeUrl }, { ...options, maxAudioBytes }),
    /size|byte|large|limit/iu,
  );
  assert.deepEqual(calls.map(({ binary }) => binary), [tools.ytDlp, tools.ytDlp]);
  await assert.rejects(fs.stat(jobDir), { code: 'ENOENT' });
});

test('intakes a local SRT without media tools', async t => {
  const dir = await tempDir(t);
  const localPath = path.join(dir, '字幕.srt');
  await fs.writeFile(localPath, srt, 'utf8');
  const { calls, options } = mockExec({});
  const result = await fetchVideoTranscript({ localPath, title: '本地字幕' }, options);
  assert.deepEqual(Object.keys(result).sort(), resultKeys);
  assert.equal(result.title, '本地字幕');
  assert.equal(result.transcriptSource, 'local-transcript');
  assert.equal(result.text, '先选强化 & 再买装备');
  assert.deepEqual(result.segments, [{ start: 1.25, end: 3.5, text: result.text }]);
  assert.deepEqual(calls, []);
});

test('intakes a local Douyin MP4 with ffmpeg and Whisper and removes the converted WAV', async t => {
  const dir = await tempDir(t);
  const localPath = path.join(dir, '抖音 本地片段.mp4');
  await fs.writeFile(localPath, 'mock local video');
  let wav;
  const { calls, options } = mockExec({
    [tools.ffmpeg]: async args => { wav = await mockFfmpeg(args, localPath); },
    [tools.asrPython]: args => mockAsr(args, { audio: wav, model: 'small', duration: 4.2 }),
  });
  const result = await fetchVideoTranscript({ localPath, url: 'https://douyin.com/video/123456', title: '抖音片段' }, options);
  assert.deepEqual(Object.keys(result).sort(), resultKeys);
  assert.equal(result.source, 'douyin');
  assert.equal(result.url, 'https://www.douyin.com/video/123456');
  assert.equal(result.title, '抖音片段');
  assert.equal(result.transcriptSource, 'local-asr');
  assert.equal(result.durationSec, 4.2);
  assert.equal(result.text, '先选强化，再买装备。');
  assert.deepEqual(calls.map(({ binary }) => binary), [tools.ffmpeg, tools.asrPython]);
  await assert.rejects(fs.stat(path.dirname(wav)), { code: 'ENOENT' });
  assert.equal(await fs.readFile(localPath, 'utf8'), 'mock local video');
});

test('cleans up the conversion directory when Whisper fails', async t => {
  const dir = await tempDir(t);
  const localPath = path.join(dir, 'clip.wav');
  await fs.writeFile(localPath, 'mock local audio');
  let wav;
  const { calls, options } = mockExec({
    [tools.ffmpeg]: async args => { wav = await mockFfmpeg(args, localPath); },
    [tools.asrPython]: async () => { throw Error('mock Whisper failure'); },
  });
  await assert.rejects(() => fetchVideoTranscript({ localPath }, options), /mock Whisper failure/u);
  assert.deepEqual(calls.map(({ binary }) => binary), [tools.ffmpeg, tools.asrPython]);
  await assert.rejects(fs.stat(path.dirname(wav)), { code: 'ENOENT' });
});

test('rejects local media larger than 200 MiB before invoking tools', async t => {
  const localPath = path.join(await tempDir(t), 'large.mp4');
  await fs.writeFile(localPath, '');
  await fs.truncate(localPath, 200 * 1024 * 1024 + 1);
  const { calls, options } = mockExec({});
  await assert.rejects(() => fetchVideoTranscript({ localPath }, options), /size|byte|large|limit/iu);
  assert.deepEqual(calls, []);
});

test('returns the disk-cached transcript without subprocesses', async t => {
  const cacheDir = path.join(await tempDir(t), 'cache');
  const firstRun = mockExec({
    [tools.ytDlp]: async args => {
      const jobDir = await writeVideoMetadata(args);
      await fs.writeFile(path.join(jobDir, 'video.zh.vtt'), vtt);
    },
  });
  const first = await fetchVideoTranscript({ url: youtubeUrl }, { ...firstRun.options, cacheDir });
  assert.equal(first.transcriptSource, 'subtitle');
  assert.equal(first.cached, false);
  assert.equal(firstRun.calls.length, 1);
  const filename = `${createHash('sha256').update(youtubeUrl).digest('hex')}.json`;
  assert.deepEqual(await fs.readdir(cacheDir), [filename]);
  const onDisk = JSON.parse(await fs.readFile(path.join(cacheDir, filename), 'utf8'));
  assert.equal(onDisk.text, first.text);
  const secondRun = mockExec({});
  const second = await fetchVideoTranscript({ url: youtubeUrl }, { ...secondRun.options, cacheDir });
  assert.deepEqual(second, { ...first, cached: true });
  assert.deepEqual(secondRun.calls, []);
});

test('retries and replaces unusable cache entries', async t => {
  const filename = `${createHash('sha256').update(bilibiliUrl).digest('hex')}.json`;
  const stale = {
    source: 'bilibili', id: 'BV12vWG6gEY9', url: bilibiliUrl, title: 'stale', description: '',
    author: null, tags: [], publishedAt: null, views: null, durationSec: 1,
    transcriptSource: 'subtitle', language: 'zh', segments: [{ start: 0, end: 1, text: 'stale' }],
    text: 'stale', cached: false,
  };
  for (const [name, fixture] of [
    ['corrupt', '{"text":'],
    ['oversized', JSON.stringify(stale).padEnd(4 * 1024 * 1024 + 1)],
    ['no transcript', JSON.stringify({ ...stale, transcriptSource: 'none' })],
    ['malformed tag', JSON.stringify({ ...stale, tags: ['攻略', 7] })],
    ['malformed segment', JSON.stringify({ ...stale, segments: [{ start: '0', end: 1, text: 'stale' }] })],
  ]) {
    await t.test(name, async t => {
      const cacheDir = await tempDir(t);
      const cacheFile = path.join(cacheDir, filename);
      await fs.writeFile(cacheFile, fixture, 'utf8');
      const { calls, options } = mockExec({
        [tools.ytDlp]: async args => {
          assert.ok(args.includes(bilibiliUrl));
          const jobDir = await writeVideoMetadata(args, { id: 'BV12vWG6gEY9' });
          await fs.writeFile(path.join(jobDir, 'video.zh.bcc.json'), JSON.stringify({
            body: [{ from: 0, to: 1, content: '新的字幕' }],
          }));
        },
      });
      const result = await fetchVideoTranscript({ url: bilibiliUrl.slice(0, -1) }, { ...options, cacheDir });
      assert.equal(result.cached, false);
      assert.equal(result.text, '新的字幕');
      assert.deepEqual(calls.map(({ binary }) => binary), [tools.ytDlp]);
      assert.equal(JSON.parse(await fs.readFile(cacheFile, 'utf8')).text, '新的字幕');
      assert.deepEqual(await fs.readdir(cacheDir), [filename]);
    });
  }
});
