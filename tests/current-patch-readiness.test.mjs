import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {loadFrozenBundledData, repoRoot} from './helpers/test-fixtures.mjs';
import {comparePatch, isAtLeastPatch, isSeason2026CritPatch, evaluatePatchCompatibility} from '../src/core/patch-compatibility.mjs';
import {aggregateCombatStats} from '../src/core/live-estimate.mjs';
import {validPatchNotes} from '../src/core/patch-notes.mjs';
import {purchasePlan} from '../src/core/purchase.mjs';
import {evaluateHexOffers, buildHexOwnedEquipmentPlan} from '../src/core/hex-augment-tiers.mjs';
import {parsePostGameReport} from '../services/post-game.mjs';
import {mockRawEog} from './fixtures/post-game.mjs';
import {objectiveRhythm} from '../src/core/live-rhythm.mjs';
import {analyzeTeam, createSlots, recommend} from '../src/core/recommend.mjs';
import {configurationChoices} from '../src/core/configuration-choices.mjs';
import {lineupFit} from '../src/core/room-ballot.mjs';

async function listMjsFiles(dir, out = []) {
  for (const entry of await fs.readdir(dir, {withFileTypes: true})) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!entry.name.startsWith('.')) await listMjsFiles(full, out);
    } else if (entry.name.endsWith('.mjs')) {
      out.push(path.relative(repoRoot, full).replace(/\\/g, '/'));
    }
  }
  return out;
}

test('src/core/ module graph has zero circular dependencies', async () => {
  const files = await listMjsFiles(path.join(repoRoot, 'src/core'));
  const adjacency = new Map();
  for (const file of files) {
    const source = await fs.readFile(path.join(repoRoot, file), 'utf8');
    const deps = [];
    for (const match of source.matchAll(/(?:import|export)[^'"]*?from\s+['"]([^'"]+)['"]/g)) {
      if (!match[1].startsWith('.')) continue;
      const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(file), match[1]));
      if (resolved.endsWith('.mjs')) deps.push(resolved);
    }
    adjacency.set(file, deps);
  }
  const visited = new Set(), stack = new Set(), cycles = [];
  function dfs(node, trail) {
    visited.add(node);
    stack.add(node);
    for (const next of adjacency.get(node) || []) {
      if (stack.has(next)) cycles.push([...trail.slice(trail.indexOf(next)), next]);
      else if (!visited.has(next)) dfs(next, [...trail, next]);
    }
    stack.delete(node);
  }
  for (const file of files) if (!visited.has(file)) dfs(file, [file]);
  assert.deepEqual(cycles, [], 'Circular dependencies must stay eliminated in src/core/');
});

test('removed zero-reference dead core modules remain absent', async () => {
  for (const dead of [
    'src/core/recommendation-search.mjs',
    'src/core/combination-library.mjs',
    'src/core/community-combos.mjs',
  ]) {
    await assert.rejects(fs.access(path.join(repoRoot, dead)));
  }
});

test('core engines stay functional across current and simulated future patches without silent patch-lock failure', async () => {
  const data = await loadFrozenBundledData();
  const futurePatches = [data.patch, '16.23', '16.24', '17.1'];
  const ashe = data.champions.find(c => c.id === 'Ashe');
  const jinx = data.champions.find(c => c.id === 'Jinx');
  const lulu = data.champions.find(c => c.id === 'Lulu');
  assert.ok(ashe && jinx && lulu);

  for (const patch of futurePatches) {
    // 1. Patch compatibility & Season 2026 crit rules
    assert.equal(isAtLeastPatch(patch, '16.1'), true);
    assert.equal(isSeason2026CritPatch(patch), true);
    assert.ok(comparePatch(patch, '16.1') >= 0);
    const compat = evaluatePatchCompatibility({patch, reviewedPatch: '16.20', structuralOk: true});
    assert.equal(compat.usable, true);
    const versionedData = {...data, patch, version: `${patch}.1`};
    assert.equal(aggregateCombatStats(jinx, 11, [], versionedData).critDamage, 2.0);
    assert.equal(aggregateCombatStats(ashe, 11, [], versionedData).critDamage, 1.0);

    // 2. Patch notes URL acceptance for both Riot official slug variants
    const [major, minor] = patch.split('.').map(Number);
    const officialPatch = `${major + 10}.${minor}`;
    for (const prefix of ['', 'league-of-legends-']) {
      assert.equal(
        validPatchNotes({
          schema: 1,
          scope: 'summoners-rift',
          patches: [{
            patch,
            officialPatch,
            sourceURL: `https://www.leagueoflegends.com/en-us/news/game-updates/${prefix}patch-${officialPatch.replace('.', '-')}-notes/`,
            mode: 'rift',
            publishedAt: '2026-12-01T00:00:00Z',
            champions: [],
            items: [],
            systems: [],
          }],
        }, {...data, patch}),
        true,
      );
    }

    // 3. Purchase planning, Hex decision engine, and ARAM/Mayhem post-game scoring
    const ie = data.items['3031'];
    const plan = purchasePlan([{id: '3031', name: ie?.name || 'Infinity Edge', gold: ie?.gold || 3400}], data.items);
    assert.equal(plan.length, 1);

    const syntheticData = {
      ...versionedData,
      augmentVersion: `${patch}.1`,
      sources: {
        ...data.sources,
        augmentDescriptions: `https://raw.communitydragon.org/${patch}/game/maps/modespecificdata/kiwi.bin.json`,
        augments: `https://raw.communitydragon.org/${patch}/plugins/rcp-be-lol-game-data/global/zh_cn/v1/augment-lists.json`,
        items: `https://ddragon.leagueoflegends.com/cdn/${patch}.1/data/zh_CN/item.json`,
      },
      hexBuilds: {[ashe.id]: {champion: ashe.id, patch, core: [{items: ['3031', '3046', '3036']}], boots: [{id: '3006'}], augments: []}},
    };
    const sampleAugments = data.augments.filter(a => a.catalogEnabled !== false).slice(0, 3).map(a => a.id);
    const verdict = evaluateHexOffers({data: syntheticData, hero: ashe.id, offers: sampleAugments, owned: []});
    assert.ok(verdict && verdict.cards.length === 3);
    const hudPlan = buildHexOwnedEquipmentPlan({data: syntheticData, hero: ashe.id, owned: [sampleAugments[0]]});
    assert.equal(hudPlan.ownedAugments.length, 1);

    const aramReport = parsePostGameReport(
      {...structuredClone(mockRawEog), gameMode: 'KIWI', queueId: 2400, mapId: 12},
      {own: {puuid: 'own-puuid-123'}},
    );
    assert.ok(aramReport && aramReport.teams.length === 2);

    // 4. Objective rhythm stays active with Rift events including Atakhan and Turrets
    const rhythm = objectiveRhythm({
      live: {
        matched: true, mapId: 11, queueId: 420, gameTime: 1260,
        objectives: {
          available: true,
          historyComplete: true,
          events: [
            {kind: 'AtakhanKill', time: 1230, side: 'ally'},
            {kind: 'TurretKilled', time: 1245, side: 'ally'},
          ],
        },
      },
      role: 'bottom',
      patch,
    });
    assert.equal(rhythm.available, true);
    assert.deepEqual(rhythm.recent.map(entry => entry.kind), ['TurretKilled', 'AtakhanKill']);

    // 5. Decoupled recommend + team-analysis + room-ballot + configuration-choices work end-to-end
    const slots = createSlots();
    slots.find(s => s.role === 'bottom').champion = ashe.id;
    slots.find(s => s.role === 'support').champion = lulu.id;
    const analysis = analyzeTeam(slots, data.champions, {patch});
    assert.equal(analysis.members.length, 2);
    const fit = lineupFit(slots, slots, data.champions, {patch});
    assert.equal(fit.compatible, true);
    const choices = configurationChoices(syntheticData, {id: ashe.id, role: 'bottom', mode: 'rift'});
    assert.ok(Array.isArray(choices) && choices.length > 0);
  }

  // Ensure recommend() still produces results cleanly after team-analysis extraction
  const slots = createSlots();
  slots.find(s => s.role === 'bottom').champion = ashe.id;
  slots.find(s => s.role === 'bottom').locked = true;
  const recs = recommend({slots, champions: data.champions, scope: 'bot', limit: 3, patch: data.patch});
  assert.ok(Array.isArray(recs) && recs.length > 0);
});
