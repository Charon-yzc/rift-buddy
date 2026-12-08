// Reference, rankings, national ladder and patch-notes interaction controller extracted from src/app.mjs.
import {ROLES} from '../core/rules.mjs';
import {normalizeBuildSource} from '../core/build-source.mjs';
import {NATIONAL_TIERS, nationalRequest} from '../core/national-reference.mjs';
import {rankingReference} from '../core/rankings.mjs';
import {currentCombo} from '../core/recommend.mjs';
import {creativeComboContext} from '../core/creative-plan.mjs';
import {referenceRune} from '../rune-reference-view.mjs';
import {referenceHeroTiles} from '../champion-reference-view.mjs';
import {referenceItemTiles, renderReferenceItemList} from '../item-reference-view.mjs';

const VALID_REFERENCE_ROLES = new Set(['all', ...ROLES.map(r => r.id)]);

export function createReferenceActionHandler(ctx) {
  const resolveRankingReference = ctx.rankingReference || rankingReference;
  const resolveCurrentCombo = ctx.currentCombo || currentCombo;
  const doc = () => ctx.document || document;
  const win = () => ctx.window || window;

  async function handleClick(action, el) {
    const s = ctx.state;
    const {app, overlay, api} = ctx;

    if (action === 'ranking-role') {
      if (!ROLES.some(r => r.id === el.dataset.role) || s.rankingRole === el.dataset.role) return true;
      s.rankingRole = el.dataset.role;
      ctx.resetCompanionRankingScroll();
      ctx.render();
      return true;
    }
    if (action === 'reference-hero') {
      if (!ctx.champ(el.dataset.id)) throw Error('英雄资料已变化');
      if (s.windowLayout.docked && api.openMainPage) {
        await api.openMainPage({route: 'reference', id: el.dataset.id, tab: el.dataset.tab === 'changes' ? 'changes' : 'skills'});
        return true;
      }
      s.referenceKind = 'champions';
      s.referenceHero = el.dataset.id;
      s.referenceTab = el.dataset.tab === 'changes' ? 'changes' : 'skills';
      s.referenceSkill = 'Q';
      s.referenceVariant = 0;
      s.route = 'reference';
      ctx.closeOverlay();
      ctx.render();
      return true;
    }
    if (action === 'reference-kind') {
      if (!['champions', 'items', 'runes'].includes(el.dataset.kind)) return true;
      s.referenceKind = el.dataset.kind;
      ctx.render();
      doc().querySelector(`[data-action="reference-kind"][data-kind="${s.referenceKind}"]`)?.focus({preventScroll: true});
      return true;
    }
    if (action === 'reference-rune') {
      const id = el.dataset.id;
      const shardRow = el.dataset.shardRow || '';
      if (s.route !== 'reference' || s.referenceKind !== 'runes' || !referenceRune(s.data, id) || (shardRow && !/^[0-2]$/.test(shardRow))) {
        return true;
      }
      s.referenceRuneId = id;
      s.referenceShardRow = shardRow;
      ctx.render();
      [...app.querySelectorAll('button[data-action="reference-rune"]')]
        .find(node => node.dataset.id === id && (node.dataset.shardRow || '') === shardRow)
        ?.focus({preventScroll: true});
      if (win().matchMedia('(max-width:760px)').matches) {
        const detail = app.querySelector('.rune-reference-detail');
        const rect = detail?.getBoundingClientRect();
        if (rect && (rect.top < 0 || rect.top + Math.min(rect.height, 160) > win().innerHeight)) {
          detail.scrollIntoView({block: 'nearest'});
        }
      }
      return true;
    }
    if (action === 'reference-item-mode') {
      if (!['rift', 'hex'].includes(el.dataset.mode)) return true;
      const scroll = doc().getElementById('item-reference-grid')?.scrollTop || 0;
      s.referenceItemMode = el.dataset.mode;
      ctx.render();
      const grid = doc().getElementById('item-reference-grid');
      if (grid) grid.scrollTop = scroll;
      doc().querySelector(`[data-action="reference-item-mode"][data-mode="${s.referenceItemMode}"]`)?.focus({preventScroll: true});
      return true;
    }
    if (action === 'reference-item-scope') {
      if (!['shop', 'all'].includes(el.dataset.scope)) return true;
      const scroll = doc().getElementById('item-reference-grid')?.scrollTop || 0;
      s.referenceItemScope = el.dataset.scope;
      ctx.render();
      const grid = doc().getElementById('item-reference-grid');
      if (grid) grid.scrollTop = scroll;
      doc().querySelector(`[data-action="reference-item-scope"][data-scope="${s.referenceItemScope}"]`)?.focus({preventScroll: true});
      return true;
    }
    if (action === 'reference-item') {
      const id = el.dataset.id;
      if (
        !/^\d{1,8}$/.test(id || '') ||
        !Object.hasOwn(s.data.items || {}, id) ||
        s.data.items[id].maps?.[s.referenceItemMode === 'hex' ? '12' : '11'] !== true
      ) {
        return true;
      }
      s.referenceItem = id;
      ctx.render();
      const detail = doc().getElementById('item-reference-detail');
      if (detail) {
        detail.focus({preventScroll: true});
        const rect = detail.getBoundingClientRect();
        if (rect.top < 0 || rect.top + Math.min(rect.height, 160) > win().innerHeight) {
          detail.scrollIntoView({block: 'start', inline: 'nearest'});
        }
      }
      return true;
    }
    if (action === 'reference-back') {
      s.referenceHero = '';
      ctx.render();
      return true;
    }
    if (action === 'reference-role') {
      if (!VALID_REFERENCE_ROLES.has(el.dataset.role)) return true;
      s.referenceRole = el.dataset.role;
      ctx.render();
      return true;
    }
    if (action === 'reference-tab') {
      s.referenceTab = el.dataset.tab === 'changes' ? 'changes' : 'skills';
      ctx.render();
      app.querySelector(`.reference-detail [data-action="reference-tab"][data-tab="${s.referenceTab}"]`)?.focus({preventScroll: true});
      return true;
    }
    if (action === 'reference-skill') {
      if (!['P', 'Q', 'W', 'E', 'R'].includes(el.dataset.skill)) return true;
      s.referenceSkill = el.dataset.skill;
      s.referenceVariant = 0;
      ctx.render();
      app.querySelector(`.reference-detail [data-action="reference-skill"][data-skill="${s.referenceSkill}"]`)?.focus({preventScroll: true});
      return true;
    }
    if (action === 'reference-variant') {
      const index = Number(el.dataset.variant);
      if (!Number.isInteger(index) || index < 0 || index > 11) return true;
      s.referenceVariant = index;
      ctx.render();
      app.querySelector(`.reference-detail [data-action="reference-variant"][data-variant="${index}"]`)?.focus({preventScroll: true});
      return true;
    }
    if (action === 'ranking-refresh') {
      await ctx.refreshRanking();
      return true;
    }
    if (action === 'national-refresh') {
      await ctx.nationalState().refresh(ctx.nationalRankInput(), {force: true});
      return true;
    }
    if (action === 'national-source') {
      await api.openLink('https://101.qq.com/');
      return true;
    }
    if (action === 'national-hero') {
      const ref = ctx.nationalState().snapshot(ctx.nationalRankInput()).reference;
      const id = el.dataset.id;
      const role = el.dataset.role;
      if (s.rankingProvider !== 'tencent101' || !ref?.boards[role]?.some(row => row.champion === id)) {
        throw Error('国服榜单已变化，请重新选择');
      }
      const input = nationalRequest({kind: 'build', tier: s.nationalTier, champion: id, role}, s.data);
      s.nationalDetail = {input, generation: ctx.dataState.baseGeneration()};
      overlay.innerHTML = '<div data-national-detail></div>';
      ctx.repaintNationalDetail();
      await ctx.nationalState().refresh(input);
      return true;
    }
    if (action === 'ranking-hero') {
      const id = el.dataset.id;
      const role = el.dataset.role;
      const ref = resolveRankingReference(s.data, s.rankingSource || s.data.buildSource);
      if (!ref?.boards[role]?.some(row => row.champion === id) || !ctx.champ(id)) {
        throw Error('榜单已变化，请重新选择');
      }
      const combo = resolveCurrentCombo(s.slots, id, role, s.data.catalogInfo?.status, null, s.activeCreativePlan, {
        patch: s.data.patch,
        catalogChoice: s.saved.draft?.catalogChoice,
      });
      await ctx.prepareHeroClick({id, role, mode: 'rift', ...creativeComboContext(combo)});
      return true;
    }
    return false;
  }

  function handleRankingChange(event) {
    const s = ctx.state;
    if (event.target.id === 'patch-version') {
      s.patchVersion = event.target.value;
      if (!ctx.vueRoutes?.update('patches', {data: s.data, patch: s.patchVersion, query: s.patchQuery})) {
        ctx.render();
      }
      return true;
    }
    const field = event.target.dataset.rankingFilter;
    if (!field) return false;
    if (field === 'provider') {
      s.rankingProvider = event.target.value === 'tencent101' ? 'tencent101' : 'opgg';
      if (s.rankingProvider === 'tencent101' && s.rankingSort === 'samples') s.rankingSort = 'rank';
      ctx.resetCompanionRankingScroll();
      ctx.render();
      if (s.rankingProvider === 'tencent101') ctx.nationalState().refresh(ctx.nationalRankInput());
      return true;
    }
    if (field === 'national-tier') {
      if (!NATIONAL_TIERS.some(t => t.id === event.target.value)) return true;
      s.nationalTier = event.target.value;
      ctx.resetCompanionRankingScroll();
      ctx.render();
      ctx.nationalState().refresh(ctx.nationalRankInput());
      return true;
    }
    if (field === 'sort') {
      s.rankingSort = ['rank', 'winRate', 'pickRate', 'samples'].includes(event.target.value) ? event.target.value : 'rank';
    } else if (['region', 'tier'].includes(field)) {
      s.rankingSource = normalizeBuildSource({...(s.rankingSource || s.data.buildSource), [field]: event.target.value});
    }
    ctx.resetCompanionRankingScroll();
    ctx.render();
    return true;
  }

  function handleReferenceInput(event) {
    const s = ctx.state;
    if (event.target.id === 'reference-search') {
      s.referenceQuery = event.target.value;
      const grid = doc().getElementById('reference-grid');
      if (grid) grid.innerHTML = referenceHeroTiles(s.data, {query: s.referenceQuery, role: s.referenceRole});
      return true;
    }
    if (event.target.id === 'item-reference-search') {
      s.referenceItemQuery = event.target.value;
      const grid = doc().getElementById('item-reference-grid');
      if (grid) {
        const rendered = renderReferenceItemList(s.data, {
          query: s.referenceItemQuery,
          mode: s.referenceItemMode,
          scope: s.referenceItemScope,
          id: s.referenceItem,
        });
        grid.innerHTML = rendered.html;
        const count = doc().querySelector('[data-item-reference-count]');
        if (count) count.textContent = String(rendered.count);
      }
      return true;
    }
    if (event.target.id === 'patch-search') {
      s.patchQuery = event.target.value;
      if (!ctx.vueRoutes?.update('patches', {data: s.data, patch: s.patchVersion, query: s.patchQuery})) {
        const start = event.target.selectionStart;
        ctx.render();
        const input = doc().getElementById('patch-search');
        input?.focus({preventScroll: true});
        try {
          input?.setSelectionRange(start, start);
        } catch {}
      }
      return true;
    }
    if (event.target.id === 'ranking-search') {
      s.rankingQuery = event.target.value;
      const start = event.target.selectionStart;
      const end = event.target.selectionEnd;
      ctx.render();
      const input = doc().getElementById('ranking-search');
      input?.focus({preventScroll: true});
      try {
        input?.setSelectionRange(start, end);
      } catch {}
      return true;
    }
    return false;
  }

  return {handleClick, handleRankingChange, handleReferenceInput};
}
