import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import game from '../data/game.json' with { type: 'json' };
import { DEFAULT_BUILD_SOURCE } from '../src/core/build-source.mjs';
import { BUNDLED_CATALOG } from '../src/core/catalog.mjs';
import { fingerprint } from '../src/core/content-fingerprint.mjs';
import { publicDraftPicks, selectManualChampion } from '../src/core/draft.mjs';
import { clientRecommendationDraft } from '../src/core/draft-intents.mjs';
import { pairApiUrl, pairSourceUrl } from '../src/core/pair-statistics.mjs';
import {
  PARTY_COUNTERPLAY_PATCH, PARTY_COUNTERPLAY_REVIEWED_AT, createPartyCounterplay,
  validatePartyCounterplay, verifyCounterplayMechanics,
} from '../src/core/party-counterplay.mjs';
import { createSlots, recommend } from '../src/core/recommend.mjs';
import { roleRepresentatives } from '../src/core/role-claim.mjs';
import { shareFromSlots } from '../src/core/room.mjs';
import { ROLES } from '../src/core/rules.mjs';
import { findRoleSubstitutes } from '../src/core/bp-substitutes.mjs';
import { renderRoleSubstitutesView } from '../src/cooperation-view.mjs';
import { button, escape as e, icon, roleIcon, rosterPortrait } from '../src/ui.mjs';
import { extractPlaystylesFromTranscript, revalidateRiftCombos } from '../src/core/transcript-playstyles.mjs';
import { buildLlmExtractionPrompt, validateLlmExtractionOutput } from '../services/subtitle-llm-extractor.mjs';

const champion = id => game.champions.find(row => row.id === id);
const party = [{ role: 'jungle', champion: 'Vi' }, { role: 'mid', champion: 'Yasuo' }];
const opponents = ['Poppy', 'Janna', 'Morgana', 'Kindred'];

test('visible opponents get independently verified rules and active-patch sources in a locked draft', () => {
  const slots = createSlots().map(slot => {
    const member = party.find(m => m.role === slot.role);
    return member ? { ...slot, ...member, locked: true, party: true } : { ...slot, party: false };
  });
  for (const patch of ['16.22', '16.23']) {
    const [result] = recommend({ slots, champions: game.champions, scope: 'party', visibleEnemies: opponents, patch });
    const context = result.counterplay;
    assert.equal(context.patch, patch);
    assert.equal(context.reviewedAt, PARTY_COUNTERPLAY_REVIEWED_AT);
    assert.equal(context.reviewNote, '按当前补丁技能结构核验继续适用');
    assert.deepEqual(context.rules.map(row => row.opponent), opponents);
    for (const rule of context.rules) {
      assert.ok(rule.sources.every(url => url.startsWith(`https://ddragon.leagueoflegends.com/cdn/${patch}.1/`)));
      for (const id of [rule.opponent, ...party.map(m => m.champion)]) {
        assert.equal(rule.mechanicFingerprints[id], fingerprint(champion(id).mechanics));
      }
    }
    assert.deepEqual(validatePartyCounterplay(context, party), context);
  }
  const historical = createPartyCounterplay(party, ['Poppy'], game.champions);
  assert.equal(historical.patch, PARTY_COUNTERPLAY_PATCH);
  assert.equal(historical.reviewNote, undefined);
});

test('explicitly missing spell slots withdraw only the affected opponent rule', () => {
  for (const [opponent, slot] of [['Poppy', 1], ['Janna', 0], ['Janna', 3], ['Morgana', 2], ['Kindred', 3]]) {
    const roster = [...opponents, 'Vi', 'Yasuo'].map(id => structuredClone(champion(id)));
    roster.find(c => c.id === opponent).mechanics.spells[slot] = null;
    assert.deepEqual(verifyCounterplayMechanics(opponent, party, roster), { ok: false, reason: 'mechanics-changed' });
    const context = createPartyCounterplay(party, opponents, roster, { patch: '16.23' });
    assert.deepEqual(context.rules.map(rule => rule.opponent), opponents.filter(id => id !== opponent));
  }
  const minimal = ['Poppy', 'Vi', 'Yasuo'].map(id => ({ id }));
  const checked = verifyCounterplayMechanics('Poppy', party, minimal);
  assert.equal(checked.ok, true);
  assert.equal(checked.mechanicFingerprints.Poppy, fingerprint(null));
  minimal[0].mechanics = { spells: [null, { id: 'PoppyW', description: '波比获得护盾并阻止附近弹体。' }] };
  assert.equal(verifyCounterplayMechanics('Poppy', party, minimal).ok, false);
});

test('a historical-neutral party stays neutral even when a visible enemy passes spell verification', () => {
  const trio = BUNDLED_CATALOG.trios.find(combo => combo.id === 'ball-delivery');
  const slots = createSlots().map(slot => ({ ...slot, locked: true, party: true,
    champion: trio.members.find(member => member.role === slot.role)?.champion ??
      { bottom: 'Jinx', support: 'Rakan' }[slot.role],
  }));
  const catalogStatus = { [trio.id]: { patch: trio.patch, invalid: false, stale: false,
    historicalCompatible: true, historicalPatch: game.patch, historicalEvidence: 'fixture' } };
  const [row] = recommend({ slots, champions: game.champions, patch: game.patch, catalogStatus,
    scope: 'party', visibleEnemies: ['Kindred'] });
  assert.equal(row.adaptive.historicalNeutral, true);
  assert.equal(row.counterplay, undefined);
});

test('legacy counterplay stays readable and a current rule must retain its source version and fingerprints', () => {
  const saved = createPartyCounterplay(party, ['Poppy'], game.champions);
  delete saved.rules[0].mechanicFingerprints;
  assert.deepEqual(validatePartyCounterplay(saved, party), saved);
  const current = createPartyCounterplay(party, ['Poppy'], game.champions, { patch: '16.23' });
  for (const mutate of [
    rule => { delete rule.mechanicFingerprints; },
    rule => { rule.mechanicFingerprints.Teemo = fingerprint(null); },
    rule => { rule.sources[0] = rule.sources[0].replace('16.23.1', '16.20.1'); },
  ]) {
    const changed = structuredClone(current);
    mutate(changed.rules[0]);
    assert.throws(() => validatePartyCounterplay(changed, party));
  }
});

const patch = '16.23';
const jungleRoster = ['Gragas', 'Vi', 'Diana', 'Sejuani', 'Rell', 'Amumu', 'Yasuo', 'Poppy', 'Jinx'].map(champion);
function pairSnapshot(version) {
  const observation = (id, role, pairs) => ({
    champion: id, role, pairs, fetchedAt: '2026-11-21T00:00:00.000Z', rawSha256: '0'.repeat(64),
    url: pairApiUrl(champion(id).key, role, DEFAULT_BUILD_SOURCE, version),
    sourceUrl: pairSourceUrl(id, role, DEFAULT_BUILD_SOURCE, version),
  });
  return { schema: 1, source: 'OP.GG', ...DEFAULT_BUILD_SOURCE, patch: version, entries: [
    observation('Vi', 'jungle', [{ champion: 'Yasuo', role: 'mid', games: 240, wins: 132 }]),
    observation('Yasuo', 'mid', [{ champion: 'Vi', role: 'jungle', games: 200, wins: 108 }]),
  ] };
}
const swap = {
  data: { champions: jungleRoster, patch, pairStatistics: pairSnapshot(patch) },
  role: 'jungle', unavailableChampion: 'Gragas', partyMembers: [{ champion: 'Yasuo', role: 'mid', locked: true }],
  comfortPool: ['Diana', 'Poppy', 'Jinx'], enemies: ['Poppy'], publicBans: ['Amumu'], publicPicks: ['Rell'],
};

test('BP substitutes keep legal same-role picks, order comfort before evidence, and explain Vi into Poppy', () => {
  const rows = findRoleSubstitutes(swap);
  assert.deepEqual(rows.map(row => row.champion), ['Diana', 'Vi', 'Sejuani']);
  const [comfort, vi] = rows;
  assert.equal(comfort.fromComfortPool, true);
  assert.equal(vi.fromComfortPool, false);
  assert.equal(vi.role, 'jungle');
  assert.equal(vi.name, champion('Vi').name);
  assert.ok(vi.summary.trim());
  assert.ok(vi.keptCapabilities.includes('engage'));
  assert.ok(vi.keptCapabilities.includes('knockup'));
  assert.ok(vi.lostCapabilities.includes('AP'));
  assert.deepEqual(vi.pairStats, [{ partner: 'Yasuo', partnerName: champion('Yasuo').name, games: 240, winRate: 55 }]);
  assert.match(vi.counterplayNote, /Q/);
  assert.match(vi.counterplayNote, /R.*不可阻挡/);
  assert.match(vi.counterplayNote, /波比.*W/);
  assert.equal(findRoleSubstitutes({ ...swap, limit: 1 }).length, 1);
  assert.deepEqual(findRoleSubstitutes({ ...swap, limit: 0 }), []);
  const [unpaired] = findRoleSubstitutes({ ...swap, partyMembers: [], comfortPool: [] });
  assert.equal(unpaired.champion, 'Vi');
  assert.deepEqual(unpaired.pairStats, []);
  assert.match(unpaired.counterplayNote, /R.*不可阻挡/);
});

test('previous-patch pairs, unlocked partners, and invisible enemies supply no current evidence', () => {
  for (const override of [
    { data: { ...swap.data, pairStatistics: pairSnapshot('16.22') } },
    { partyMembers: [{ champion: 'Yasuo', role: 'mid', locked: false }] },
    { partyMembers: [{ champion: 'Yasuo', role: 'top', locked: true }] },
  ]) {
    const rows = findRoleSubstitutes({ ...swap, ...override, enemies: [], limit: 10 });
    const vi = rows.find(row => row.champion === 'Vi');
    assert.deepEqual(vi.pairStats, []);
    assert.equal(vi.counterplayNote, null);
  }
});

test('an explicit role, general build or ranked board can qualify a substitute, but a class tag cannot', () => {
  const ids = ['FromRole', 'FromBuild', 'FromBoard', 'Unverified'];
  const champions = [champion('Gragas'), ...ids.map(id => ({ id, name: id, tags: ['Fighter'] }))];
  champions[1].roles = ['jungle'];
  const data = { patch, champions,
    buildSources: { ['FromBuild:jungle:global:emerald_plus:' + patch]: {
      champion: 'FromBuild', role: 'jungle', patch, source: 'OP.GG', ...DEFAULT_BUILD_SOURCE,
    }, unversioned: { champion: 'Unverified', role: 'jungle' } },
    rankings: { [patch + ':global:emerald_plus']: { patch, source: 'OP.GG', ...DEFAULT_BUILD_SOURCE, boards: {
      jungle: [{ champion: 'FromBoard', role: 'jungle', samples: 200 }, { champion: 'Unverified', role: 'jungle' }],
    } } },
  };
  const rows = findRoleSubstitutes({ data, role: 'jungle', unavailableChampion: 'Gragas', limit: 5 });
  assert.deepEqual(rows.map(row => row.champion).sort(), ['FromBoard', 'FromBuild', 'FromRole']);
});

test('substitute cards escape draft labels, names, sample partners and conditional cues', () => {
  const [row] = findRoleSubstitutes({ ...swap, comfortPool: ['Vi'] });
  const input = '<img src=x onerror=bad()>';
  const html = renderRoleSubstitutesView([{ ...row, name: input, counterplayNote: input,
    pairStats: [{ ...row.pairStats[0], partnerName: input }] }], { role: 'jungle', unavailableName: input });
  assert.ok(!html.includes(input));
  assert.ok(html.includes('&lt;img'));
  for (const text of ['常用池', '保住', '变化', '240', '55']) assert.ok(html.includes(text), text);
});

test('interactive substitute cards target the draft slot and escape their button attributes', () => {
  const rows = findRoleSubstitutes(swap);
  const html = renderRoleSubstitutesView(rows, { role: 'jungle', interactive: true });
  const buttons = html.match(/<button\b[^>]*\bdata-action="apply-bp-substitute"[^>]*>/g) ?? [];
  assert.equal(buttons.length, 3);
  rows.forEach((row, index) => {
    assert.match(buttons[index], /\btype="button"/);
    assert.match(buttons[index], /\bdata-role="jungle"/);
    assert.ok(buttons[index].includes(`data-champion="${row.champion}"`));
  });
  assert.doesNotMatch(renderRoleSubstitutesView(rows), /data-action="apply-bp-substitute"/);

  const attribute = '" onclick="bad()';
  const escaped = renderRoleSubstitutesView([{ ...rows[0], champion: attribute }], {
    role: attribute, interactive: true,
  });
  assert.match(escaped, /data-role="&quot; onclick=&quot;bad\(\)"/);
  assert.match(escaped, /data-champion="&quot; onclick=&quot;bad\(\)"/);
  assert.ok(!escaped.includes(attribute));
});

test('the Rift draft opens blocked offers and applies a still-available substitute locally', async () => {
  const source = readFileSync(new URL('../src/app.mjs', import.meta.url), 'utf8');
  const region = (start, end) => {
    const from = source.indexOf(start);
    const to = source.indexOf(end, from + start.length);
    assert.ok(from >= 0 && to > from, start);
    return source.slice(from, to);
  };
  const slots = createSlots().map(slot => {
    if (slot.role === 'jungle') return { ...slot, party: true, partyManual: true, champion: 'Gragas', locked: true };
    if (slot.role === 'mid') return { ...slot, party: true, champion: 'Yasuo', locked: true, clientCellId: 2, manualPosition: true };
    return { ...slot, party: false };
  });
  const session = { gameId: '123', localPlayerCellId: 1, allowDuplicatePicks: false, actions: [], bans: [],
    myTeam: [{ cellId: 1, assignedPosition: 'JUNGLE', championId: 0 },
      { cellId: 2, assignedPosition: 'TOP', championId: champion('Yasuo').key, pickState: 'locked' },
      { cellId: 3, assignedPosition: 'SUPPORT', championId: champion('Rell').key }],
    theirTeam: [{ cellId: 6, championId: champion('Poppy').key }],
  };
  const handlers = new Map(), privateSlots = new Map(), clientWrites = [], invalidations = [];
  const context = vm.createContext({
    slots, data: swap.data, client: { connected: true, phase: 'ChampSelect', mode: { id: 'rift' }, session },
    saved: { draft: { slots, playerPosition: { cellId: 1, role: 'jungle' } },
      preferences: { pool: [], rolePools: { jungle: { heroes: ['Diana'] } } } },
    scope: 'party', soloRole: 'jungle', route: 'draft', windowLayout: { docked: false },
    clientBans: [], enemy: ['Poppy'],
    e, button, icon, roleIcon, rosterPortrait,
    findRoleSubstitutes, renderRoleSubstitutesView, publicDraftPicks, selectManualChampion, clientRecommendationDraft, roleRepresentatives,
    champ: champion, roleName: role => ROLES.find(row => row.id === role)?.name,
    selectionRequestContext: () => 'public-draft-123', taskOwnRole: () => 'jungle', publicMatchupIds: () => context.enemy,
    historyChartAction: () => false, backdropGesture: null, draggedAt: 0, configurationEventSelection: () => null,
    document: { addEventListener: (type, handler) => { handlers.set(type, handler); } },
    app: { querySelector: () => null }, localStorage: {
      setItem: (key, value) => privateSlots.set(key, value), getItem: key => privateSlots.get(key),
    },
    api: new Proxy({}, { get: (_, key) => { clientWrites.push(key); throw Error('unexpected client call'); } }),
    invalidate: options => { invalidations.push(structuredClone(options)); }, render() {}, toast() {},
  });
  vm.runInContext(region('const selectedInClient=', '\nfunction refreshClientClock(') + '\n' +
    region('let bpSubstituteRequest=', '\nfunction renderDraft(') + '\n' +
    region('function slotHTML(', '\nfunction resultCard(') + '\n' +
    region("document.addEventListener('click',async event=>{\n if(historyChartAction", "\ndocument.addEventListener('submit'"), context);
  const target = () => context.slots.find(slot => slot.role === 'jungle');
  const offer = () => context.bpSubstituteOffer(target(), context.bpSubstituteContext());
  const panels = () => context.bpSubstitutePanels(context.bpSubstituteContext());
  const slotHTML = slot => context.slotHTML(slot, context.bpSubstituteContext());
  const press = async (html, action, championId) => {
    const element = (html.match(/<button\b[^>]*>/g) ?? []).find(tag => tag.includes(`data-action="${action}"`) &&
      (!championId || tag.includes(`data-champion="${championId}"`)));
    assert.ok(element, `Rendered ${action} button`);
    const dataset = Object.fromEntries(Array.from(element.matchAll(/\bdata-(action|role|champion)="([^"]*)"/g), match => match.slice(1)));
    await handlers.get('click')({ target: { closest: () => ({ dataset }) } });
  };

  assert.equal(offer(), null);
  assert.equal(panels(), '');
  await press(slotHTML(target()), 'find-bp-substitutes');
  assert.equal(offer().requested, true);
  assert.match(panels(), /data-champion="Diana"/);
  await press(slotHTML(target()), 'find-bp-substitutes');
  assert.equal(panels(), '');

  context.clientBans = ['Gragas', 'Amumu'];
  session.bans = context.clientBans.map(id => champion(id).key);
  assert.deepEqual(offer().rows.map(row => row.champion), ['Diana', 'Vi', 'Sejuani']);
  context.clientBans = ['Amumu'];
  session.bans = [champion('Amumu').key];
  context.enemy = ['Poppy', 'Gragas'];
  session.theirTeam.push({ cellId: 7, championId: champion('Gragas').key });
  assert.deepEqual(offer().rows.map(row => row.champion), ['Diana', 'Vi', 'Sejuani']);
  const buttons = panels();
  context.clientBans.push('Diana');
  session.bans.push(champion('Diana').key);
  await press(buttons, 'apply-bp-substitute', 'Diana');
  assert.equal(target().champion, 'Gragas');
  assert.equal(invalidations.length, 0);
  await press(buttons, 'apply-bp-substitute', 'Vi');
  assert.deepEqual(structuredClone(target()), { ...slots.find(slot => slot.role === 'jungle'), champion: 'Vi' });
  assert.deepEqual(structuredClone(context.slots.find(slot => slot.role === 'mid')), slots.find(slot => slot.role === 'mid'));
  assert.deepEqual(context.saved.draft.playerPosition, { cellId: 1, role: 'jungle' });
  assert.deepEqual(invalidations, [{ publishRoom: false }]);
  assert.equal(offer(), null);
  assert.deepEqual(clientWrites, []);

  context.slots = context.slots.map(slot => slot.role === 'jungle' ? { ...slot, champion: null, locked: false } : slot);
  context.saved.preferences.rolePools.jungle.mode = 'off';
  context.data = { ...swap.data, champions: [...jungleRoster, champion('Hecarim')] };
  await press(slotHTML(target()), 'find-bp-substitutes');
  const reference = panels().match(/<select\b[^>]*data-bp-reference="([^"]+)"/);
  assert.ok(reference);
  assert.equal(offer().unavailableChampion, 'Hecarim');
  assert.deepEqual(offer().rows.map(row => row.champion), ['Vi', 'Sejuani']);
  handlers.get('change')({ target: { dataset: { bpReference: reference[1] }, value: 'Gragas' } });
  assert.match(panels(), /data-champion="Vi"/);
  await press(panels(), 'apply-bp-substitute', 'Sejuani');
  assert.equal(target().champion, 'Sejuani');
  assert.deepEqual(clientWrites, []);

  // A queued room publish can run after disconnect, when the public draft falls back to local slots.
  context.client.connected = false;
  Object.assign(context, { roomOwnRole: () => 'jungle', publicDraftContext: () => context.slots,
    shareFromSlots, activeCreativePlan: null, automaticCreativePlan: () => null, roomStrategySnapshot: null,
    rankedDraftPolicy: () => ({ ranked: false }), preparations: [], guideSelection: null, buildView: null,
    captureRoomStrategy: () => null, captureRoomConfigurations: lineup => lineup.filter(s => s.champion),
  });
  vm.runInContext(region('function roomSharePayload(){', '\nasync function confirmRoomAdoption('), context);
  const shared = context.roomSharePayload();
  assert.ok(!JSON.stringify(shared).includes('Sejuani'));
  assert.equal(shared.lineup.find(s => s.role === 'mid').champion, 'Yasuo');

  context.client.connected = true;
  context.slots = context.slots.map(s => s.role === 'jungle'
    ? { ...s, champion: null, locked: false, clientCellId: 1, manualPosition: true } : s);
  session.myTeam[0].championPickIntent = champion('Gragas').key;
  assert.equal(offer().unavailableChampion, 'Gragas');
  await press(panels(), 'apply-bp-substitute', 'Vi');
  assert.equal(target().clientCellId, 1);
  assert.equal(target().manualPosition, true);
  assert.equal(target().champion, null);
  assert.match(slotHTML(target()), /bp-local-portrait/);
  assert.match(slotHTML(target()), /本地替补 · 蔚/);
  assert.deepEqual(clientWrites, []);
  context.client.mode.id = 'hex';
  assert.equal(panels(), '');
});

const post = { title: '蔚和发条的中野联动' };
const speech = '小龙团前提前逼出发条或蔚的大招，打断两人的联动。';
const riftData = { ...game, champions: ['Vi', 'Orianna'].map(champion) };
test('untimed spoken counterplay stays valid, while title or description alone requires review', () => {
  const extract = (post, transcript) => extractPlaystylesFromTranscript({ data: riftData, mode: 'rift', post, transcript }).riftCombos;
  const [spoken] = revalidateRiftCombos(extract(post, speech), riftData).valid;
  assert.equal(spoken.stance, 'counterplay');
  assert.equal(spoken.evidenceBasis, 'transcript');
  const [attack] = extract(post, '蔚先开大，发条给球跟上联动。');
  assert.equal(attack.stance, 'ally-combo');
  assert.equal(extract(post, '先给护盾，再跟上大招。')[0].evidenceBasis, 'transcript');
  assert.equal(extract(post, '谢谢大家来看直播。')[0].evidenceBasis, 'title-only');
  for (const metadata of [post, { ...post, transcriptSource: 'none' }, { title: '369叫来Karsa双排', description: post.title }]) {
    const { valid, needsReview } = revalidateRiftCombos(extract(metadata, ''), riftData);
    assert.equal(valid.length, 0);
    assert.equal(needsReview[0].evidenceBasis, 'title-only');
    assert.equal(needsReview[0].status, 'needs-review');
    assert.ok(needsReview[0].reasons.includes('title-only-cooccurrence'));
  }
  const legacy = { ...attack, title: '369叫来Karsa双排', excerpt: '369叫来Karsa双排 赛事切片 联盟 酒桶',
    startSec: null, endSec: null };
  delete legacy.evidenceBasis;
  assert.ok(revalidateRiftCombos([legacy], riftData).needsReview[0].reasons.includes('title-only-cooccurrence'));
  const paraphrase = '两位主播各自选出蔚和发条，一起双排。';
  const copy = { ...legacy, excerpt: paraphrase, summary: paraphrase };
  assert.ok(revalidateRiftCombos([copy], riftData).needsReview[0].reasons.includes('title-only-cooccurrence'));
});

test('LLM stance is optional, and model-suggested timestamps alone cannot establish speech', () => {
  const options = { data: riftData, post, transcript: speech };
  assert.match(buildLlmExtractionPrompt(options), /"stance":"ally-combo\|counterplay"/);
  const parse = (row, source) => validateLlmExtractionOutput({ mode: 'rift', hexPlays: [],
    riftCombos: [{ heroes: ['Vi', 'Orianna'], ...row }] }, source).riftCombos[0];
  for (const row of [{}, { stance: 'unrecognized' }]) assert.equal(parse(row, options).stance, 'counterplay');
  assert.equal(parse({ stance: 'counterplay' }, { ...options, transcript: '留技能等小龙团。' }).stance, 'counterplay');
  const fabricated = parse({ startSec: 1, endSec: 9, summary: '先给球再开团。' }, { data: riftData, post });
  const checked = revalidateRiftCombos([fabricated], riftData);
  assert.ok(checked.needsReview[0].reasons.includes('title-only-cooccurrence'));
});
