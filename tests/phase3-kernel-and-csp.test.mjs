import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {EventEmitter} from 'node:events';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {THEMES, themeVariables} from '../src/core/themes.mjs';
import {withTempDir} from './helpers/test-fixtures.mjs';

const execFileAsync = promisify(execFile);

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const {mergeSavedFields, mergeSavedPreparations} = require('../electron/kernel/state-merge.cjs');
const {createIpcGuard, createDialogHelpers} = require('../electron/kernel/ipc-guard.cjs');
const {createWindowSourceTracker} = require('../electron/kernel/window-source-tracker.cjs');
const {OPTIONAL_FEED_SPECS, createOptionalFeedCoordinator} = require('../electron/kernel/optional-feeds.cjs');

function luminance(hex) {
  const [r, g, b] = hex.slice(1).match(/../g).map(v => {
    const s = parseInt(v, 16) / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return r * 0.2126 + g * 0.7152 + b * 0.0722;
}
function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

test('kernel state-merge merges disjoint fields, deletes cleared fields and rejects true concurrent conflicts', () => {
  const base = {a: 1, b: 2, c: 3};
  const current = {a: 10, b: 2, c: 3};
  const next = {a: 1, b: 20, c: undefined};
  assert.deepEqual(mergeSavedFields(current, base, next, 'conflict'), {a: 10, b: 20});

  assert.throws(
    () => mergeSavedFields({a: 10}, {a: 1}, {a: 2}, 'field conflict'),
    {message: 'field conflict'},
  );

  // Preparations merge respects limit and identity conflicts
  const opts = {
    preparationIdentity: item => `${item.id}:${item.role}`,
    validatePreparation: item => item,
    PREPARATION_LIMIT: 2,
  };
  const merged = mergeSavedPreparations(
    [{id: 'Ahri', role: 'mid', core: 0}],
    [{id: 'Ahri', role: 'mid', core: 1}, {id: 'Jinx', role: 'bottom', core: 0}, {id: 'LeeSin', role: 'jungle', core: 0}],
    [{id: 'Ahri', role: 'mid', core: 0}],
    opts,
  );
  assert.equal(merged.length, 2);
  assert.deepEqual(merged.map(x => x.id), ['Jinx', 'LeeSin']);
});

test('kernel ipc-guard restricts senders to mainFrame of known windows, tracks main activity and chooses visible dialog parent', async () => {
  const handlers = new Map();
  const ipcMain = {handle: (name, fn) => handlers.set(name, fn)};
  const mainFrame = {id: 'mf'};
  const mainWin = {webContents: {id: 1, mainFrame}, isDestroyed: () => false, isVisible: () => true};
  const compWin = {webContents: {id: 2, mainFrame: {id: 'cf'}}, isDestroyed: () => false, isVisible: () => true};
  const mainRequests = new Map();
  const activities = [];
  const immediates = [];
  const timeouts = [];
  const guard = createIpcGuard({
    ipcMain,
    appWindows: () => [mainWin, compWin],
    getMainWindow: () => mainWin,
    mainRequests,
    mainRelease: {activity: w => activities.push(w)},
    scheduleImmediate: fn => immediates.push(fn),
    scheduleTimeout: (fn, ms) => { timeouts.push({fn, ms}); return {unref() {}}; },
  });

  guard('bootstrap', async (arg, ctx) => ({arg, surface: ctx.surface, inFlight: mainRequests.get(1)}), true);
  const fn = handlers.get('bootstrap');

  // Foreign or subframe sender rejected
  await assert.rejects(fn({sender: {id: 99}, senderFrame: mainFrame}, 'x'), {message: '不允许此操作'});
  await assert.rejects(fn({sender: mainWin.webContents, senderFrame: {id: 'subframe'}}, 'x'), {message: '不允许此操作'});

  // Valid main window call tracks in-flight request count and schedules post-reply activity renewal
  const res = await fn({sender: mainWin.webContents, senderFrame: mainFrame}, 'ok');
  assert.deepEqual(res, {arg: 'ok', surface: 'main', inFlight: 1});
  assert.equal(mainRequests.size, 0);
  assert.equal(activities.length, 2);
  assert.equal(immediates.length, 1);
  assert.equal(timeouts.length, 1);
  immediates[0]();
  timeouts[0].fn();
  assert.equal(activities.length, 4);

  // Dialog helpers prefer visible sender, fall back to visible main, then null
  const dialogCalls = [];
  const dialog = {
    showOpenDialog: (...args) => { dialogCalls.push(['open', args]); return {canceled: true}; },
    showSaveDialog: (...args) => { dialogCalls.push(['save', args]); return {canceled: true}; },
  };
  const {dialogParent, openDialog, saveDialog} = createDialogHelpers({dialog, getMainWindow: () => mainWin});
  assert.equal(dialogParent(compWin), compWin);
  const hiddenWin = {isDestroyed: () => false, isVisible: () => false};
  assert.equal(dialogParent(hiddenWin), mainWin);
  openDialog({title: 'A'}, compWin);
  saveDialog({title: 'B'}, hiddenWin);
  assert.equal(dialogCalls[0][1][0], compWin);
  assert.equal(dialogCalls[1][1][0], mainWin);
});

test('kernel window-source-tracker tracks per-window epochs, helper locks and invalidates on navigation or destroy', () => {
  const tracker = createWindowSourceTracker({
    requireBuildSource: s => ({region: s?.region || 'kr', tier: s?.tier || 'emerald_plus'}),
  });
  const sent = [];
  const sender = Object.assign(new EventEmitter(), {send: (ch, val) => sent.push([ch, val])});

  const b0 = tracker.noteWindowSource(sender, {region: 'kr', tier: 'emerald_plus'}, 0);
  assert.equal(tracker.sourceBindingCurrent(b0), true);

  // Helper lock blocks switching source until unlocked
  tracker.setHelperSourceLock(b0, true, {region: 'kr', tier: 'emerald_plus'});
  assert.equal(sent.at(-1)[0], 'build-source-lock');
  assert.equal(sent.at(-1)[1].locked, true);
  assert.throws(() => tracker.noteWindowSource(sender, {region: 'global', tier: 'emerald_plus'}, 1), /连接助手正在应用/);
  tracker.setHelperSourceLock(b0, false);
  assert.equal(sent.at(-1)[1].locked, false);

  // Advancing epoch supersedes prior binding; stale epoch rejected
  const b1 = tracker.noteWindowSource(sender, {region: 'global', tier: 'diamond_plus'}, 1);
  assert.equal(tracker.sourceBindingCurrent(b0), false);
  assert.equal(tracker.sourceBindingCurrent(b1), true);
  assert.throws(() => tracker.noteWindowSource(sender, {region: 'kr', tier: 'emerald_plus'}, 0), /配置来源已变化/);

  // Main-frame navigation invalidates entry and removes listener
  sender.emit('did-start-navigation', {}, 'file:///next', false, true);
  assert.equal(tracker.sourceBindingCurrent(b1), false);
  assert.equal(sender.listenerCount('did-start-navigation'), 0);
});

test('kernel optional-feeds wires all six optional feeds, contains check errors and flushes on activation', async () => {
  assert.equal(OPTIONAL_FEED_SPECS.length, 6);
  const published = [];
  const flushed = [];
  const factories = Object.fromEntries(OPTIONAL_FEED_SPECS.map(spec => [
    spec.factory,
    ({onUpdate}) => ({
      check: async () => {
        if (spec.key === 'hexItems') throw new Error('network down');
        onUpdate();
        return {ok: true};
      },
      flushPending: async () => { flushed.push(spec.key); },
    }),
  ]));
  const generation = {
    hasAccepted: () => false,
    summary: () => ({phase: 'offline'}),
    check: async () => ({phase: 'offline'}),
    activate: async () => {},
  };
  const legacyFeed = {
    summary: () => ({phase: 'legacy-ready'}),
    check: async () => ({phase: 'legacy-ok'}),
    activate: () => flushed.push('legacy'),
  };
  const communityFeed = {
    check: async () => ({phase: 'ok'}),
    activate: () => flushed.push('community'),
  };
  const coord = createOptionalFeedCoordinator({
    dataRoot: 'mock-root',
    getData: () => ({}),
    canActivate: () => true,
    publishData: keys => published.push(keys),
    factories,
    generation,
    legacyFeed,
    communityFeed,
  });

  assert.deepEqual(coord.dataFeed.summary(), {phase: 'legacy-ready'});
  const checkResult = await coord.dataFeed.check({force: true});
  assert.deepEqual(checkResult, {phase: 'legacy-ok'});
  // 5 succeeding optional feeds published; 1 failing feed contained without breaking check()
  assert.equal(published.length, 5);

  await coord.dataFeed.activate();
  assert.deepEqual(flushed, ['legacy', 'community', ...OPTIONAL_FEED_SPECS.map(s => s.key)]);
});

test('strict CSP (style-src self, zero unsafe-inline) and zero inline HTML/Vue styles hold across every renderer surface', async () => {
  const srcDir = path.join(root, 'src');
  const htmlFiles = (await fs.readdir(srcDir)).filter(name => name.endsWith('.html')).sort();
  assert.equal(htmlFiles.length, 10);

  for (const file of htmlFiles) {
    const html = await fs.readFile(path.join(srcDir, file), 'utf8');
    const match = html.match(/http-equiv="Content-Security-Policy"\s+content="([^"]+)"/i);
    assert.ok(match, `${file} missing Content-Security-Policy meta tag`);
    const csp = match[1];
    assert.match(csp, /\bstyle-src\s+'self'/, `${file} must restrict style-src to 'self'`);
    assert.doesNotMatch(csp, /unsafe-inline/i, `${file} must not allow unsafe-inline`);
    assert.match(csp, /\bobject-src\s+'none'/, `${file} must block plugins`);
    assert.match(csp, /\bbase-uri\s+'none'/, `${file} must lock base-uri`);
    assert.match(csp, /\bform-action\s+'none'/, `${file} must lock form-action`);
  }

  // Zero data:text/html or unsafe-inline CSP anywhere in electron/ (recursively) too!
  async function walkElectron(dir, out = []) {
    for (const entry of await fs.readdir(dir, {withFileTypes: true})) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walkElectron(full, out);
      else if (/\.[cm]?js$/.test(entry.name)) out.push(full);
    }
    return out;
  }
  for (const file of await walkElectron(path.join(root, 'electron'))) {
    const rel = path.relative(root, file).replace(/\\/g, '/');
    const text = await fs.readFile(file, 'utf8');
    assert.doesNotMatch(text, /unsafe-inline/i, `${rel} must not inject unsafe-inline CSP`);
    assert.doesNotMatch(text, /data:text\/html/i, `${rel} must not load data:text/html windows`);
  }

  async function walk(dir, out = []) {
    for (const entry of await fs.readdir(dir, {withFileTypes: true})) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full, out);
      else if (/\.(mjs|js|html|vue)$/.test(entry.name) && entry.name !== 'vue.runtime.mjs') out.push(full);
    }
    return out;
  }

  const violations = [];
  for (const file of await walk(srcDir)) {
    const rel = path.relative(root, file).replace(/\\/g, '/');
    const text = await fs.readFile(file, 'utf8');
    const lines = text.split(/\r?\n/);
    lines.forEach((line, index) => {
      if (/(?:^|[\s<])style=(?:"[^"]*"|'[^']*')/.test(line)) violations.push(`${rel}:${index + 1} inline style attribute`);
      if (/<style\b/i.test(line)) violations.push(`${rel}:${index + 1} <style> tag`);
      if (/\.setAttribute\s*\(\s*['"]style['"]/i.test(line)) violations.push(`${rel}:${index + 1} setAttribute('style') CSP violation`);
      if (/\.style\.cssText\b/.test(line)) violations.push(`${rel}:${index + 1} style.cssText CSP violation`);
      if (rel.startsWith('src/generated/') && /\bstyle\s*:\s*\{/.test(line)) violations.push(`${rel}:${index + 1} compiled Vue inline style object`);
    });
  }
  assert.deepEqual(violations, []);

  // Chromium evaluates `import ... with {type:'json'}` under `connect-src`.
  // Any HTML window with `connect-src 'none'` must have zero transitive JSON
  // module imports in its static ES module graph, otherwise the entire script
  // is silently blocked and the transparent HUD renders blank.
  const jsonImportViolations = [];
  for (const file of htmlFiles) {
    const html = await fs.readFile(path.join(srcDir, file), 'utf8');
    const csp = html.match(/http-equiv="Content-Security-Policy"\s+content="([^"]+)"/i)?.[1] || '';
    if (!/\bconnect-src\s+'none'/.test(csp)) continue;
    const queue = [];
    for (const m of html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/gi)) {
      queue.push(path.resolve(srcDir, m[1]));
    }
    const visited = new Set();
    while (queue.length) {
      const modFile = queue.pop();
      if (visited.has(modFile)) continue;
      visited.add(modFile);
      let code;
      try { code = await fs.readFile(modFile, 'utf8'); } catch { continue; }
      for (const m of code.matchAll(/(?:import|export)\s+[^'"]*?\bfrom\s*['"]([^'"]+)['"](\s*with\s*\{[^}]*\})?/g)) {
        const spec = m[1], attrs = m[2] || '';
        if (!spec.startsWith('.')) continue;
        const resolved = path.resolve(path.dirname(modFile), spec);
        if (resolved.endsWith('.json') || /\btype\s*:\s*['"]json['"]/.test(attrs)) {
          jsonImportViolations.push(`${file} -> ${path.relative(root, modFile).replace(/\\/g, '/')} imports JSON ${spec}`);
        } else {
          queue.push(resolved);
        }
      }
    }
  }
  assert.deepEqual(jsonImportViolations, []);
});

test('all eighteen themes meet WCAG AA text contrast, daylight meets UI border & selected contrast, and CSS a11y/narrow-layout rules exist', async () => {
  for (const theme of THEMES) {
    const vars = themeVariables(theme.id);
    assert.ok(vars['--rb-selected'], `${theme.id} must define --rb-selected`);
    const action = theme.action || theme.accent;
    const checks = [
      ['ink/bg', theme.ink, theme.bg, 7.0],
      ['ink/panel', theme.ink, theme.panel, 7.0],
      ['ink/raised', theme.ink, theme.raised, 4.5],
      ['ink/selected', theme.ink, vars['--rb-selected'], 4.5],
      ['muted/panel', theme.muted, theme.panel, 4.5],
      ['muted/raised', theme.muted, theme.raised, 4.5],
      ['subtle/panel', theme.subtle, theme.panel, 4.5],
      ['subtle/raised', theme.subtle, theme.raised, 4.5],
      ['action/actionBg', action, theme.actionBg, 4.5],
    ];
    for (const [label, fg, bg, min] of checks) {
      assert.ok(contrast(fg, bg) >= min, `${theme.id} ${label} contrast ${contrast(fg, bg).toFixed(2)} < ${min}`);
    }
  }

  const daylight = THEMES.find(theme => theme.id === 'daylight');
  assert.ok(contrast(daylight.line, daylight.panel) >= 3.0, 'daylight line/panel UI border contrast >= 3:1');
  assert.ok(contrast(daylight.actionLine, daylight.actionBg) >= 3.0, 'daylight actionLine/actionBg UI border contrast >= 3:1');

  const themesCss = await fs.readFile(path.join(root, 'src/themes.css'), 'utf8');
  const postgameCss = await fs.readFile(path.join(root, 'src/postgame.css'), 'utf8');
  const recCss = await fs.readFile(path.join(root, 'src/recommendation.css'), 'utf8');
  const companionCss = await fs.readFile(path.join(root, 'src/companion.css'), 'utf8');

  assert.match(themesCss, /@media\s*\(forced-colors:\s*active\)/);
  assert.match(postgameCss, /@media\s*\(forced-colors:\s*active\)/);
  assert.match(postgameCss, /@media\s*\(max-height:\s*520px\)/);
  assert.match(recCss, /\.ballot-proposers\s*\{[^}]*flex:\s*1\s+0\s+100%/);
  assert.match(recCss, /#overlay-root\s+\.drawer>\.modal-header\s*\{[^}]*background:var\(--rb-panel\)/);
  assert.match(companionCss, /\.hex-party-member-wrap>\.hex-party-preview\{[^}]*position:static/);
});

test('fast V8 syntax verification in scripts/check.mjs catches malformed ESM and CJS files including wrapper-escape attempts', async t => {
  const dir = await withTempDir(t, 'phase3-syntax-');
  const validMjs = path.join(dir, 'ok.mjs');
  const badMjs = path.join(dir, 'bad.mjs');
  const validCjs = path.join(dir, 'ok.cjs');
  const escapeCjs = path.join(dir, 'escape.cjs');
  await fs.writeFile(validMjs, 'export const ok = 1;\n');
  await fs.writeFile(badMjs, 'export const broken = ;\n');
  await fs.writeFile(validCjs, 'module.exports = {ok: true};\n');
  await fs.writeFile(escapeCjs, '}); const leaked = 1; (function(){');

  const checkSource = await fs.readFile(path.join(root, 'scripts/check.mjs'), 'utf8');
  const snippetMatch = checkSource.match(/const fastV8Checker=`([\s\S]*?)`;/);
  assert.ok(snippetMatch, 'fastV8Checker helper must exist in scripts/check.mjs');

  const {stdout} = await new Promise((resolve, reject) => {
    const child = execFile(process.execPath, ['--experimental-vm-modules', '--no-warnings', '-e', snippetMatch[1]], (err, out) => {
      if (err) reject(err);
      else resolve({stdout: out});
    });
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify([validMjs, badMjs, validCjs, escapeCjs]));
  });
  const parsed = JSON.parse(stdout);
  assert.equal(parsed.checked, 2);
  assert.deepEqual(parsed.failed.sort(), [badMjs, escapeCjs].sort());

  // Confirm node --check also rejects both flagged files
  for (const file of parsed.failed) {
    await assert.rejects(execFileAsync(process.execPath, ['--check', file]));
  }
});
