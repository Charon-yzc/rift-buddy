import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {
  DEFAULT_RULE_CONTEXT,
  RULE_CATALOG,
  RULES_PATCH,
  createRuleContext,
  getActiveRuleContext,
  resolveRuleContext,
  withRuleContext,
} from '../src/core/rules.mjs';
import {createRendererDataState} from '../src/renderer-data-state.mjs';
import {selectBuildSource} from '../src/core/build-source.mjs';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('Phase 5A kernel feedback and game-display coordinators enforce surface and fullscreen guards', async () => {
  const {registerFeedbackCoordinator} = require('../electron/kernel/feedback-coordinator.cjs');
  const {createGameDisplayCoordinator} = require('../electron/kernel/game-display-coordinator.cjs');

  // Feedback coordinator restricts to main surface
  const fbHandlers = new Map();
  let cleared = 0;
  registerFeedbackCoordinator({
    guard: (name, fn) => fbHandlers.set(name, fn),
    openDialog: async () => ({canceled: true, filePaths: []}),
    nativeImage: {createFromBuffer: () => ({isEmpty: () => true})},
    appVersion: '1.0.7',
    createFeedbackClient: () => ({
      choose: async () => [],
      send: async () => ({ok: true}),
      clear: () => { cleared++; },
      status: () => ({ready: true}),
    }),
    feedbackImageDimensions: () => ({width: 10, height: 10}),
  });
  assert.deepEqual(fbHandlers.get('feedback-status')({surface: 'main'}), {ready: true});
  assert.throws(() => fbHandlers.get('feedback-status')({surface: 'companion'}), /完整助手/);
  assert.equal(fbHandlers.get('feedback-clear')({surface: 'main'}), true);
  assert.equal(cleared, 1);

  // Game display coordinator detects fullscreen, exposes renderer hint, and handles dismiss & borderless save
  const gdHandlers = new Map();
  const updates = [];
  let savedBorderless = 0;
  let clock = 10000;
  const transport = {id: 't1'};
  const client = {connected: true, phase: 'Lobby'};
  const observed = {gameProcessPresent: false, game: null};
  const gd = createGameDisplayCoordinator({
    guard: (name, fn) => gdHandlers.set(name, fn),
    helper: {
      transportCurrent: t => t === transport,
      displayContext: async () => ({phase: 'Lobby', directory: 'C:/Riot/League'}),
    },
    canSetGameDisplay: phase => phase === 'Lobby',
    readGameDisplayMode: async () => 'fullscreen',
    saveBorderless: async (_dir, {confirm, beforeWrite}) => {
      beforeWrite();
      await confirm();
      savedBorderless++;
    },
    getState: () => ({preferences: {guideAutoShow: true, guideEquipment: true}}),
    getLatestClient: () => client,
    getLatestHistoryTransport: () => transport,
    getObservedWindows: () => observed,
    getObservedAt: () => clock - 500,
    observationMaxAgeMs: 5000,
    publishClientUpdate: () => updates.push(gd.rendererFields(client)),
    now: () => clock,
  });

  gd.scan();
  await new Promise(r => setTimeout(r, 20));
  assert.deepEqual(gd.rendererFields(client), {gameDisplay: 'fullscreen'});
  await assert.rejects(gdHandlers.get('game-display')('invalid'), /不支持/);
  await gdHandlers.get('game-display')('borderless');
  assert.equal(savedBorderless, 1);
  assert.deepEqual(gd.rendererFields(client), {});
  assert.ok(updates.length >= 2);
});

test('Phase 5B data-projection omits duplicate builds map when buildSources is present and renderer derives identical builds', () => {
  const {projectRendererData} = require('../electron/kernel/data-projection.cjs');

  const sampleEntry = {
    champion: 'Ashe', role: 'bottom', region: 'global', tier: 'emerald_plus',
    patch: '16.21', parserVersion: 3, fetchedAt: '2026-10-20T00:00:00Z',
  };
  const data = {
    patch: '16.21',
    version: '16.21.1',
    champions: [],
    items: {},
    runes: [],
    spells: {},
    augments: [],
    buildSource: {region: 'global', tier: 'emerald_plus'},
    buildSources: {'Ashe:bottom:global:emerald_plus:16.21': sampleEntry},
    builds: {'Ashe:bottom': sampleEntry},
  };

  const projected = projectRendererData(data);
  assert.equal(Object.hasOwn(projected, 'builds'), false, 'duplicate builds map must be omitted when buildSources exists');
  assert.equal(projected.buildSources, data.buildSources);

  // Renderer data state derives builds cleanly from projected snapshot
  const state = createRendererDataState({
    getSource: () => ({region: 'global', tier: 'emerald_plus'}),
    catalog: {prepare: c => c, install: () => {}, inspect: () => ({status: {}, loadoutStatus: {}})},
    images: {prepare: () => ({}), install: () => {}},
    projectSource: selectBuildSource,
  });
  state.bootstrap({data: projected, revision: 1});
  assert.deepEqual(state.current().builds, {'Ashe:bottom': sampleEntry});

  // Fallback: when buildSources is empty/absent, builds is preserved
  const legacyOnly = {patch: '16.21', builds: {'Ashe:bottom': sampleEntry}};
  assert.equal(projectRendererData(legacyOnly), legacyOnly);
});

test('Phase 5C rules.mjs exposes immutable rule context and restores active context safely on throw', () => {
  assert.ok(Object.isFrozen(DEFAULT_RULE_CONTEXT));
  assert.ok(Object.isFrozen(DEFAULT_RULE_CONTEXT.source));
  assert.equal(getActiveRuleContext(), DEFAULT_RULE_CONTEXT);

  const synthetic = {
    ...RULE_CATALOG,
    name: 'Isolated Test Catalog',
    patch: '99.1',
    reviewedAt: '2026-12-01',
    duos: [],
    trios: [],
    links: [],
  };
  const ctx = createRuleContext(synthetic);
  assert.ok(Object.isFrozen(ctx));
  assert.equal(ctx.patch, '99.1');
  assert.equal(resolveRuleContext(ctx), ctx);
  assert.equal(resolveRuleContext({catalog: synthetic}).patch, '99.1');

  let insidePatch = null;
  withRuleContext(ctx, active => {
    insidePatch = active.patch;
    assert.equal(RULES_PATCH, '99.1');
    assert.equal(getActiveRuleContext(), ctx);
  });
  assert.equal(insidePatch, '99.1');
  assert.equal(getActiveRuleContext(), DEFAULT_RULE_CONTEXT);
  assert.equal(RULES_PATCH, DEFAULT_RULE_CONTEXT.patch);

  assert.throws(() => {
    withRuleContext(synthetic, () => {
      assert.equal(RULES_PATCH, '99.1');
      throw Error('forced failure');
    });
  }, /forced failure/);
  assert.equal(getActiveRuleContext(), DEFAULT_RULE_CONTEXT);
  assert.equal(RULES_PATCH, DEFAULT_RULE_CONTEXT.patch);

  assert.throws(() => withRuleContext(synthetic, async () => {}), TypeError);
  assert.equal(getActiveRuleContext(), DEFAULT_RULE_CONTEXT);
});

test('Phase 5C CSS cascade layers, design tokens and reduced !important discipline hold across src/', async () => {
  const indexHtml = await fs.readFile(path.join(root, 'src/index.html'), 'utf8');
  assert.match(indexHtml, /href="\.\/app-layers\.css"/);

  const layersCss = await fs.readFile(path.join(root, 'src/app-layers.css'), 'utf8');
  assert.match(layersCss, /@layer\s+tokens,\s*base,\s*layout,\s*components,\s*themes,\s*overrides,\s*features,\s*shell,\s*a11y;/);
  const imports = [...layersCss.matchAll(/@import\s+url\("\.\/([^"]+\.css)"\)(?:\s+layer\(([^)]+)\))?;/g)];
  assert.ok(imports.length >= 22, `expected all layered stylesheets imported, got ${imports.length}`);
  assert.equal(imports[0][1], 'tokens.css');
  assert.equal(imports.at(-1)[1], 'sidebar-v2.css');
  assert.equal(imports.at(-1)[2], 'shell');

  const themesCss = await fs.readFile(path.join(root, 'src/themes.css'), 'utf8');
  assert.match(themesCss, /@layer\s+themes\s*\{/);
  assert.match(themesCss, /@layer\s+a11y\s*\{/);

  const tokensCss = await fs.readFile(path.join(root, 'src/tokens.css'), 'utf8');
  for (const token of ['--rb-bg:', '--rb-panel:', '--rb-line:', '--rb-ink:', '--rb-accent:', '--rb-on-accent:', '--ui-small:', '--ui-text:', '--ui-title:']) {
    assert.ok(tokensCss.includes(token), `src/tokens.css must define ${token}`);
  }

  // Zero !important in themes.css, recommendation.css, sidebar-v2.css, task-flow.css, database-upgrade.css, draft.css
  for (const cleanFile of ['themes.css', 'recommendation.css', 'sidebar-v2.css', 'task-flow.css', 'database-upgrade.css', 'draft.css']) {
    const content = await fs.readFile(path.join(root, 'src', cleanFile), 'utf8');
    assert.equal((content.match(/!important/g) || []).length, 0, `src/${cleanFile} must not use !important under @layer`);
  }

  // Total !important across all src/*.css dropped from 77 to <= 15 (reduced-motion & .hidden utilities retained)
  let totalImportant = 0;
  for (const name of (await fs.readdir(path.join(root, 'src'))).filter(f => f.endsWith('.css'))) {
    const content = await fs.readFile(path.join(root, 'src', name), 'utf8');
    totalImportant += (content.match(/!important/g) || []).length;
  }
  assert.ok(totalImportant <= 15, `expected total !important <= 15, saw ${totalImportant}`);
});
