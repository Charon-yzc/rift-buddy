import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

import { localDirectory, installedGameDirectory } from '../services/game-installation.mjs';
import {
  clientChampion, clientItem, championById, championByKey, runeIndex, augmentById,
} from '../src/core/client-dictionary.mjs';
import { validateRunePage } from '../src/core/rune-page.mjs';
import { selectedBuildReference, projectBuildSources, collectBuildSources, normalizeBuildSource } from '../src/core/build-source.mjs';
import { rankedClientRoles, buildRoleEvidence, getBuild } from '../src/core/builds.mjs';
import { createGuideModel } from '../src/core/guide.mjs';
import { createSlots } from '../src/core/recommend.mjs';
import { ROLES } from '../src/core/rules.mjs';
import { shortDateTimeLabel, gameDescription } from '../src/ui.mjs';
import { companionView, companionPlanView } from '../src/companion-view.mjs';
import { ongoingGameView } from '../src/ongoing-game-view.mjs';
import { loadSnapshot } from '../services/data.mjs';
import { loadBuildSources, loadHexBuilds } from '../services/build-cache.mjs';
import { createRoomService } from '../services/room.mjs';
import { createAppUpdateService } from '../services/app-update.mjs';

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(import.meta.dirname, '..');

test('Wave 3 Part 1.1: hex-ocr-worker.cs and PowerShell OCR scripts enforce Chinese language selection and C# 5.0 compatibility', async () => {
  const cs = await fs.readFile(path.join(ROOT, 'electron/hex-ocr-worker.cs'), 'utf8');
  const mjs = await fs.readFile(path.join(ROOT, 'services/hex-card-ocr.mjs'), 'utf8');

  // Must use dedicated Chinese language selection and gate profile fallback on zh* tags
  assert.match(cs, /CreateChineseOcrEngine\(\)/);
  assert.match(cs, /AvailableRecognizerLanguages/);
  assert.match(cs, /IsChineseLanguageTag\(profileEngine\.RecognizerLanguage\.LanguageTag\)/);
  assert.match(mjs, /function New-ChineseOcrEngine/);
  assert.equal((mjs.match(/\$engine = New-ChineseOcrEngine/g) || []).length, 2);

  // Strict C# 5.0 (Framework v4.0.30319 csc.exe) syntax check: no ?., $"", nameof, out var, or => members
  const codeLines = cs
    .split(/\r?\n/)
    .map(l => l.replace(/\/\/.*$/, ''))
    .join('\n');
  assert.equal(/\?\./.test(codeLines), false, 'C# 5.0 forbids null-conditional operator ?.');
  assert.equal(/\$"/.test(codeLines), false, 'C# 5.0 forbids interpolated strings $"..."');
  assert.equal(/\bnameof\s*\(/.test(codeLines), false, 'C# 5.0 forbids nameof()');
  assert.equal(/\bout\s+var\b/.test(codeLines), false, 'C# 5.0 forbids out var');
  const nonSigOut = codeLines.split('\n').filter(l => !/\b(?:public|private|internal)\b/.test(l) && /\bout\s+(?:int|uint|long|bool|string|double)\b/.test(l));
  assert.deepEqual(nonSigOut, [], 'C# 5.0 forbids call-site inline out declarations');
});

test('Wave 3 Part 1.2 & 1.3: localDirectory accepts genuine Win32 8.3 short paths with bounded concurrency while rejecting junctions and redirects', async () => {
  const winRoot = ['D:', 'TempRoot', 'RUNNER~1', 'AppData', 'Local', 'Temp', 'buddy-items'].join('\\');
  const winLongRoot = ['D:', 'TempRoot', 'runneradmin', 'AppData', 'Local', 'Temp', 'buddy-items'].join('\\');
  const gameDir = path.win32.join(winRoot, 'Game');
  const clientDir = path.win32.join(winRoot, 'LeagueClient');

  const dirInodes = new Map();
  const files = new Set([
    path.win32.join(clientDir, 'LeagueClient.exe').toLowerCase(),
    path.win32.join(gameDir, 'League of Legends.exe').toLowerCase(),
  ]);
  const registerTree = (shortPath, longPath, inoBase) => {
    const sParts = shortPath.split('\\');
    const lParts = longPath.split('\\');
    for (let i = 1; i <= sParts.length; i++) {
      const sp = sParts.slice(0, i).join('\\').toLowerCase();
      const lp = lParts.slice(0, i).join('\\').toLowerCase();
      const meta = { dev: 1, ino: inoBase + i, real: lParts.slice(0, i).join('\\') };
      dirInodes.set(sp, meta);
      dirInodes.set(lp, meta);
    }
  };
  registerTree(gameDir, path.win32.join(winLongRoot, 'Game'), 100);
  registerTree(clientDir, path.win32.join(winLongRoot, 'LeagueClient'), 200);
  for (let idx = 0; idx < 16; idx++) {
    registerTree(
      path.win32.join(gameDir, 'Config', 'Champions', `Hero${idx}`, 'Recommended'),
      path.win32.join(winLongRoot, 'Game', 'Config', 'Champions', `Hero${idx}`, 'Recommended'),
      1000 + idx * 20
    );
  }

  let activeLstat = 0;
  let peakLstat = 0;
  const mockIo = {
    async lstat(target) {
      activeLstat++;
      if (activeLstat > peakLstat) peakLstat = activeLstat;
      await new Promise(r => setImmediate(r));
      activeLstat--;
      const lower = target.toLowerCase();
      if (files.has(lower)) {
        return { isDirectory: () => false, isFile: () => true, isSymbolicLink: () => false, dev: 1, ino: 9999 };
      }
      const dir = dirInodes.get(lower);
      if (!dir) {
        const err = new Error('ENOENT');
        err.code = 'ENOENT';
        throw err;
      }
      return { isDirectory: () => true, isFile: () => false, isSymbolicLink: () => false, dev: dir.dev, ino: dir.ino };
    },
    async realpath(target) {
      const dir = dirInodes.get(target.toLowerCase());
      if (!dir) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
      return dir.real;
    },
  };

  // 1. installedGameDirectory resolves cleanly under RUNNER~1 8.3 short path
  const resolvedGame = await installedGameDirectory(winRoot, mockIo, path.win32);
  assert.equal(resolvedGame, gameDir);

  // 2. Batch of 8 parallel localDirectory calls keeps peak concurrent lstat <= 8
  peakLstat = 0;
  const batch = Array.from({ length: 8 }, (_, idx) =>
    path.win32.join(gameDir, 'Config', 'Champions', `Hero${idx}`, 'Recommended')
  );
  await Promise.all(batch.map(folder => localDirectory(folder, mockIo, path.win32)));
  assert.ok(peakLstat >= 1 && peakLstat <= 8, `Expected peak concurrent lstat in 1..8, got ${peakLstat}`);

  // 3. Non-8.3 realpath divergence (junction / mount point) is still rejected
  const redirectedPath = path.win32.join(winRoot, 'Redirected');
  dirInodes.set(redirectedPath.toLowerCase(), { dev: 1, ino: 5000, real: 'E:\\ExternalVolume\\Game' });
  await assert.rejects(localDirectory(redirectedPath, mockIo, path.win32), /游戏目录包含重定向/);

  // 4. Fake ~1 directory pointing to a different inode on same drive is rejected
  const spoofShort = path.win32.join(winRoot, 'SPOOF~1');
  const spoofTarget = path.win32.join(winLongRoot, 'OtherTarget');
  dirInodes.set(spoofShort.toLowerCase(), { dev: 1, ino: 7001, real: spoofTarget });
  dirInodes.set(spoofTarget.toLowerCase(), { dev: 1, ino: 7002, real: spoofTarget });
  await assert.rejects(localDirectory(spoofShort, mockIo, path.win32), /游戏目录包含重定向/);
});

test('Wave 3 Part 1.4: packaged UX smoke runner pre-validates restored feedback and selection smoke scripts', async () => {
  const runnerSrc = await fs.readFile(path.join(ROOT, 'scripts/smoke-package-interaction-ux.mjs'), 'utf8');
  assert.match(runnerSrc, /await fs\.access\(script\)/);

  for (const name of ['smoke-feedback-interaction.cjs', 'smoke-selection-interaction.cjs']) {
    const file = path.join(ROOT, 'scripts', name);
    await fs.access(file);
    await execFileAsync(process.execPath, ['--check', file]);
    const content = await fs.readFile(file, 'utf8');
    assert.match(content, /app\.disableHardwareAcceleration\(\)/);
  }
});

test('Wave 3 Part 2A: core lookups, build projections, rune validation and view formatters preserve 100% parity', async () => {
  const dataDir = path.join(ROOT, 'data');
  const data = await loadSnapshot(dataDir);
  data.buildSources = await loadBuildSources([dataDir], data);
  data.builds = projectBuildSources(data.buildSources, data.buildSource, data.patch);
  data.hexBuilds = await loadHexBuilds([dataDir], data);

  // 1. selectedBuildReference matches full projectBuildSources(collectBuildSources(data)) across all 865 pairs
  const fullProjected = projectBuildSources(collectBuildSources(data), normalizeBuildSource(data.buildSource), data.patch);
  for (const c of data.champions) {
    for (const r of ROLES) {
      assert.equal(
        selectedBuildReference(data, c.id, r.id),
        fullProjected[`${c.id}:${r.id}`],
        `Mismatch for ${c.id}:${r.id}`
      );
    }
  }

  // 2. rankedClientRoles & buildRoleEvidence return independent copies across shallow snapshots
  const rolesA = rankedClientRoles({ ...data });
  const rolesB = rankedClientRoles({ ...data });
  assert.deepEqual(rolesA, rolesB);
  const firstHero = Object.keys(rolesA)[0];
  if (firstHero) {
    rolesA[firstHero].push('mutated');
    assert.notDeepEqual(rolesA[firstHero], rankedClientRoles({ ...data })[firstHero]);
  }
  const evA = buildRoleEvidence({ ...data });
  const evB = buildRoleEvidence({ ...data });
  assert.deepEqual(evA, evB);

  // 3. validateRunePage edge cases (keystone in secondary slot must be rejected!)
  const sampleBuild = getBuild(data.champions[0], ROLES[0].id, data, { id: data.champions[0].id, role: ROLES[0].id, mode: 'rift' });
  assert.equal(validateRunePage(sampleBuild.runePage, data.runes), true);
  const secondaryTree = data.runes.find(t => t.id === sampleBuild.runePage.subStyleId);
  const badSecondaryKeystone = {
    ...sampleBuild.runePage,
    selectedPerkIds: [
      ...sampleBuild.runePage.selectedPerkIds.slice(0, 4),
      secondaryTree.slots[0].runes[0].id,
      sampleBuild.runePage.selectedPerkIds[5],
      ...sampleBuild.runePage.selectedPerkIds.slice(6),
    ],
  };
  assert.equal(validateRunePage(badSecondaryKeystone, data.runes), false);

  // 4. clientChampion / clientItem / runeIndex / augmentById O(1) parity
  for (const c of data.champions.slice(0, 25)) {
    assert.equal(clientChampion(data, c.id), c);
    assert.equal(clientChampion(data, c.key), c);
    assert.equal(championById(data.champions, c.id), c);
    assert.equal(championByKey(data.champions, c.key), c);
  }
  assert.equal(clientItem(data, 3078), data.items[3078]);
  assert.ok(runeIndex(data.runes).byId.size >= 60);
  if (data.augments.length) {
    assert.equal(augmentById(data.augments, data.augments[0].id), data.augments[0]);
  }

  // 5. shortDateTimeLabel & gameDescription caching parity
  for (const ts of [Date.UTC(2026, 0, 5, 3, 9), Date.UTC(2026, 11, 6, 5, 46)]) {
    assert.equal(
      shortDateTimeLabel(ts),
      new Date(ts).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
    );
  }
  assert.equal(shortDateTimeLabel(NaN), '时间未读取');
  assert.equal(gameDescription('<mainText>造成 <magicDamage>80</magicDamage><br/>伤害 @Calc@</mainText>'), '造成 80\n伤害 〔动态数值〕');

  // 6. companionView & ongoingGameView render cleanly across tabs
  const slots = createSlots().map((s, i) => ({ ...s, champion: data.champions[i].id, party: true }));
  const plan = {
    own: { id: data.champions[0].id, role: 'top', positionKnown: true },
    selection: { id: data.champions[0].id, role: 'top', mode: 'rift', conditions: [] },
    build: sampleBuild,
  };
  const client = {
    connected: true,
    phase: 'ChampSelect',
    mode: { id: 'rift', name: '单双排' },
    session: {
      localPlayerCellId: 0,
      myTeam: [{ cellId: 0, championId: data.champions[0].key, assignedPosition: 'top' }],
      theirTeam: [{ cellId: 5, championId: data.champions[6].key, assignedPosition: 'top' }],
      bans: [data.champions[10].key],
    },
  };
  for (const tab of ['recommend', 'plan', 'team', 'rankings', 'room']) {
    const html = companionView({
      data, client, slots, unassigned: [], enemy: [data.champions[6].id], bans: [data.champions[10].id],
      scope: 'party', soloRole: 'top', style: 'balanced', tab, results: [], preparation: plan, plan,
      roomContent: '<div>room</div>', rankings: '<div>rankings</div>',
    });
    assert.ok(html.includes('companion-shell'), `companionView failed for tab=${tab}`);
  }
  assert.ok(companionPlanView(data, plan, [], { enemyIds: [data.champions[6].id], opponentId: data.champions[6].id }).includes('configuration-choices'));
  const ongoingHtml = ongoingGameView({
    settings: { enabled: true, lobby: true, count: 5 },
    roster: {
      phase: 'in-game', queue: 420, mode: 'CLASSIC', selfPuuid: 'p0',
      players: [{ key: 'k0', puuid: 'p0', team: 'TEAM-100', champion: data.champions[0].key, locked: true, name: 'P0', self: true }],
      teams: { 'TEAM-100': ['k0'] },
    },
    players: {
      k0: { page: { games: [{ id: 1, queue: 420, created: Date.UTC(2026, 11, 6, 5, 46), self: { champion: data.champions[0].key, result: 'win', kills: 5, deaths: 1, assists: 7 } }] } },
    },
    groups: [],
  }, data);
  assert.ok(ongoingHtml.includes('ongoing-player-card'));
  assert.ok(createGuideModel(data, { selection: { id: data.champions[0].id, role: 'top', mode: 'rift' } }));
});

test('Wave 3 Part 2B & 2C: Electron updater ignores stale paused partial downloads and guide-window survives window teardown during async save', async () => {
  const { createAppUpdaterCoordinator } = await import('../electron/kernel/app-updater-coordinator.cjs');
  const { compareVersions, releasePageUrl } = await import('../src/core/app-update.mjs');

  const handlers = new Map();
  const snapshots = [];
  createAppUpdaterCoordinator({
    guard: (name, fn) => handlers.set(name, fn),
    shell: { openPath: async () => '' },
    app: { getVersion: () => '2.0.0', quit: () => {} },
    updater: () => ({
      pending: async () => null,
      verify: async () => false,
      // Stale paused partial download matching already-installed 2.0.0!
      partial: async () => ({
        release: { version: '2.0.0', tag: 'v2.0.0', url: releasePageUrl('v2.0.0') },
        received: 50,
        total: 100,
        kind: 'full',
        via: 'direct',
      }),
      check: async () => ({ status: 'current', release: { version: '2.0.0', tag: 'v2.0.0' } }),
      cleanup: async () => {},
      sweep: async () => {},
    }),
    compareVersions,
    releasePageUrl,
    getState: () => ({ preferences: {} }),
    isQuitting: () => false,
    markQuitting: () => {},
    publishProgress: s => snapshots.push(s),
    startBackgroundSweeps: false,
  });

  const status = await handlers.get('app-update-check')();
  assert.equal(status.phase, 'current', 'Stale paused partial <= current version must not enter paused state');
  assert.equal(snapshots.at(-1).phase, 'current');

  // Verify guide-window opacity guard and app.mjs pointermove removal
  const guideSrc = await fs.readFile(path.join(ROOT, 'electron/guide-window.cjs'), 'utf8');
  assert.match(guideSrc, /if\(win&&!win\.isDestroyed\(\)\)win\.setOpacity\(value\)/);
  const appSrc = await fs.readFile(path.join(ROOT, 'src/app.mjs'), 'utf8');
  assert.equal(appSrc.includes("addEventListener('pointermove',positionFitTooltip)"), false);
});

test('Wave 3 Part 2C: LAN room single-pass broadcast and app-update progress throttling work accurately', async t => {
  // 1. LAN room host -> 2 guests single-pass broadcast
  const host = createRoomService({ nick: '房主', discovery: false, listenHost: '127.0.0.1' });
  const guestA = createRoomService({ nick: '队友甲', discovery: false });
  const guestB = createRoomService({ nick: '队友乙', discovery: false });
  t.after(() => { guestA.leave(); guestB.leave(); host.leave(); });

  const hosted = await host.host();
  await guestA.join({ host: '127.0.0.1', port: hosted.port, room: hosted.room, pin: hosted.pin });
  await guestB.join({ host: '127.0.0.1', port: hosted.port, room: hosted.room, pin: hosted.pin });

  host.publish({ lineup: [{ role: 'mid', champion: 'Ahri' }], pick: { champion: 'Ahri', role: 'mid', mode: 'rift' } });
  await new Promise(r => setTimeout(r, 40));

  for (const guest of [guestA, guestB]) {
    const hostMember = guest.snapshot().members.find(m => m.nick === '房主');
    assert.equal(hostMember?.share?.pick?.champion, 'Ahri');
  }

  // 2. app-update download progress throttling reduces 200 small chunks to bounded notifications while always emitting start & completion
  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'wave3-update-throttle-'));
  t.after(() => fs.rm(tmpRoot, { recursive: true, force: true }));
  const payload = Buffer.alloc(200 * 64, 0x61); // 12,800 bytes in 200 chunks (< 256 KB, within < 64 ms)
  const sha256 = crypto.createHash('sha256').update(payload).digest('hex');
  const progressEvents = [];

  const service = createAppUpdateService({
    currentVersion: '1.0.0',
    tempDir: path.join(tmpRoot, 'tmp'),
    storeFile: path.join(tmpRoot, 'pending.json'),
    releasePublicKey: null,
    lookup: async () => [{ address: '8.8.8.8', family: 4 }],
    request: (url, _opts, cb) => {
      const req = new EventEmitter();
      req.end = () => {
        queueMicrotask(() => {
          const res = new EventEmitter();
          res.statusCode = 200;
          if (String(url).includes('SHA256SUMS')) {
            const body = Buffer.from(`${sha256}  RiftBuddy-2.0.0-Setup.exe\n`);
            res.headers = { 'content-length': String(body.length) };
            cb(res);
            res.emit('data', body);
            res.emit('end');
          } else {
            res.headers = { 'content-length': String(payload.length) };
            cb(res);
            for (let off = 0; off < payload.length; off += 64) {
              res.emit('data', payload.subarray(off, off + 64));
            }
            res.emit('end');
          }
        });
      };
      req.destroy = () => {};
      return req;
    },
  });

  const { createAppUpdaterCoordinator } = await import('../electron/kernel/app-updater-coordinator.cjs');
  const { compareVersions, releasePageUrl } = await import('../src/core/app-update.mjs');
  const handlers = new Map();
  const coord = createAppUpdaterCoordinator({
    guard: (name, fn) => handlers.set(name, fn),
    shell: { openPath: async () => '' },
    app: { getVersion: () => '1.0.0', quit: () => {} },
    updater: () => service,
    compareVersions,
    releasePageUrl,
    getState: () => ({ preferences: {} }),
    isQuitting: () => false,
    markQuitting: () => {},
    publishProgress: ev => progressEvents.push(ev),
    startBackgroundSweeps: false,
  });
  coord.setStatus({ phase: 'available', release: { version: '2.0.0', tag: 'v2.0.0', url: releasePageUrl('v2.0.0') } });
  await handlers.get('app-update-download')();
  const downloadingEvents = progressEvents.filter(e => e.phase === 'downloading');
  // Coordinator throttles 200 IPC chunks to bounded updates (initial + headers + first chunk + final chunk), far fewer than 201!
  assert.ok(downloadingEvents.length >= 3 && downloadingEvents.length <= 15, `Expected throttled IPC downloading events in 3..15, got ${downloadingEvents.length}`);
  assert.equal(downloadingEvents.at(-1).received, payload.length);
  assert.equal(progressEvents.some(e => e.phase === 'verifying'), true);
});
