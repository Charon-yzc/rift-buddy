// Champion picker and lightweight modal view builders extracted from src/app.mjs.
import {escape as e, icon, portrait, button} from '../ui.mjs';
import {ROLES, STYLES, profile, matchesSearch} from '../core/rules.mjs';
import {pickerMatches} from '../core/draft.mjs';
import {roleRepresentatives} from '../core/role-claim.mjs';
import {pregamePhase} from '../core/pregame-intent.mjs';
import {preselectionPicker} from '../preselection-picker-view.mjs';
import {playControls} from '../catalog-view.mjs';
import {pairRefreshView} from '../pair-refresh-view.mjs';

export function renderPickerTiles({data, picker, saved}) {
  const match = pickerMatches(data.champions, picker.query, picker.filter, matchesSearch, profile);
  if (picker.kind === 'preselection' && picker.filter !== 'all' && !picker.query.trim()) {
    const common = roleRepresentatives(picker.filter, data.champions, data);
    const commonRank = new Map();
    for (let i = 0; i < common.length; i++) if (!commonRank.has(common[i])) commonRank.set(common[i], i);
    const fallbackRank = common.length;
    match.champions = [...match.champions].sort((a, b) => (commonRank.get(a.id) ?? fallbackRank) - (commonRank.get(b.id) ?? fallbackRank));
  }
  const preselectedChampion = picker.kind === 'preselection' ? saved.draft?.preselection?.champion : null;
  const selectedSet =
    picker.kind === 'excluded'
      ? new Set(saved.excluded)
      : picker.kind === 'pool'
        ? new Set(saved.preferences.pool)
        : picker.kind === 'rolepool'
          ? new Set(saved.preferences.rolePools?.[picker.role]?.heroes || [])
          : null;
  const tiles = match.champions
    .map(c => {
      const selected = picker.kind === 'preselection' ? preselectedChampion === c.id : selectedSet ? selectedSet.has(c.id) : false;
      return `<button type="button" class="champ-option ${selected ? 'selected' : ''}" data-action="pick-champion" data-id="${c.id}" aria-label="${e(c.name)}" aria-pressed="${selected}" title="${e(c.name)} · ${e(c.title)}">${portrait(c)}<span>${e(c.name)}</span></button>`;
    })
    .join('');
  return (match.fallback ? '<p class="picker-fallback">当前分路没有匹配，显示全部搜索结果</p>' : '') + (tiles || '<p class="muted">没有找到匹配英雄。</p>');
}

export function renderPickerView({overlay, data, picker, saved, client, champ, roleName}) {
  if (picker.kind === 'preselection') {
    overlay.innerHTML = preselectionPicker({
      query: picker.query,
      filter: picker.filter,
      current: champ(saved.draft?.preselection?.champion),
      canCancel: pregamePhase(client.phase) && !!saved.draft?.preselection?.champion,
      tiles: renderPickerTiles({data, picker, saved}),
      hint: pregamePhase(client.phase) ? '进入选人后自动配好' : '点击英雄，预选并配好',
    });
    return;
  }
  const context = JSON.stringify([picker.kind, picker.role, picker.filter]);
  const previous = overlay.querySelector('#picker-grid');
  const same = previous?.dataset.pickerContext === context;
  const scroll = same ? previous.scrollTop : 0;
  const focused =
    same && previous.contains(document.activeElement) && document.activeElement.dataset.action === 'pick-champion'
      ? document.activeElement.dataset.id
      : null;
  const help =
    picker.kind === 'pool'
      ? '点击头像切换选择；在推荐偏好中设为优先或仅使用。这里只影响推荐，不会选择客户端英雄。'
      : picker.kind === 'excluded'
        ? '仅影响推荐；点击已选头像可移出排除列表。'
        : picker.kind === 'rolepool'
          ? '只影响这个位置的推荐范围。'
          : '';
  const caption =
    picker.kind === 'rolepool'
      ? `已选 ${saved.preferences.rolePools[picker.role].heroes.length}`
      : picker.kind === 'pool'
        ? `已选 ${saved.preferences.pool.length}`
        : picker.kind === 'excluded'
          ? `已排除 ${saved.excluded.length}`
          : '选择英雄查看海克斯参考';
  const heading =
    picker.kind === 'rolepool'
      ? roleName(picker.role) + '英雄池'
      : picker.kind === 'pool'
        ? '我们的英雄池'
        : picker.kind === 'excluded'
          ? '不想玩的英雄'
          : picker.kind === 'hex'
            ? '选择海克斯英雄'
            : `选择${roleName(picker.role)}英雄`;
  const roleButtons = [['all', '全部'], ...ROLES.map(r => [r.id, r.name])]
    .map(
      ([id, n]) =>
        `<button type="button" class="chip ${picker.filter === id ? 'active' : ''}" data-action="picker-role" data-role="${id}" aria-pressed="${picker.filter === id}">${n}</button>`,
    )
    .join('');

  overlay.innerHTML = `<div class="modal-backdrop" data-backdrop="true"><section class="modal preselection-picker hero-picker" role="dialog" aria-modal="true" aria-label="选择英雄"><header class="modal-header"><h2>${heading}</h2>${button('close', '', 'close', 'quiet icon-only', 'aria-label="关闭"')}</header><div class="modal-controls"><div class="search-wrap">${icon('search')}<input id="picker-search" aria-label="搜索英雄" value="${e(picker.query)}" placeholder="名称、简称或拼音" autocomplete="off" /></div><div class="preselection-roles" role="group" aria-label="筛选英雄分路">${roleButtons}</div></div><div class="champ-grid" id="picker-grid" data-picker-context="${e(context)}">${renderPickerTiles({data, picker, saved})}</div><footer class="modal-footer preselection-footer"><span>${caption}</span>${help ? `<details class="picker-help"><summary>说明</summary><p>${e(help)}</p></details>` : ''}</footer></section></div>`;
  const grid = overlay.querySelector('#picker-grid');
  grid.scrollTop = scroll;
  if (focused) grid.querySelector(`[data-id="${CSS.escape(focused)}"]`)?.focus({preventScroll: true});
}

export function renderDraftFiltersModal({data, saved, style, restrictionSummary, currentPairTargets, pairRefreshStatus}) {
  const styles = Object.entries(STYLES)
    .map(([id, s]) => `<button class="segment ${style === id ? 'active' : ''}" data-action="style" data-style="${id}">${s.name}</button>`)
    .join('');
  return `<div class="modal-backdrop" data-backdrop="true"><section class="modal" role="dialog" aria-modal="true" aria-label="推荐偏好"><header class="modal-header"><h3>推荐偏好</h3>${button('close', '', 'close', 'quiet icon-only', 'aria-label="关闭"')}</header><div class="modal-body"><details class="draft-preferences" open><summary>${e(restrictionSummary())}</summary>${playControls(saved.preferences)}</details><div class="segmented">${styles}</div>${button('combination-library', '浏览组合库', '', 'small')}${button('hero-pool', '英雄池', '', 'small')}${button('role-pools', '各位置英雄池', '', 'small')}${button('exclusions', '排除英雄', '', 'small')}${button('reset-draft', '清空未选英雄', '', 'quiet small')}${pairRefreshView(data, currentPairTargets(), pairRefreshStatus())}${button('example', '载入空阵容示例', '', 'quiet small')}</div></section></div>`;
}

export function renderRoomBallotDetailsModal({row, champ, roleName, streamer}) {
  const members = row.proposal.lineup
    .filter(s => s.champion)
    .map(
      s =>
        `<div class="setting-row"><b>${e(champ(s.champion)?.name || s.champion)} · ${roleName(s.role)}</b>${button('room-ballot-hero', '查看配置', '', 'small', `data-key="${e(row.key)}" data-id="${e(s.champion)}" data-role="${s.role}" data-readonly="true"`)}</div>`,
    )
    .join('');
  return `<div class="modal-backdrop" data-backdrop="true"><section class="modal" role="dialog" aria-modal="true" aria-label="候选阵容详情"><header class="modal-header"><h3>${e(streamer ? '队友' : row.from)}的提议</h3>${button('close', '', 'close', 'quiet icon-only', 'aria-label="关闭"')}</header><div class="modal-body"><p>${e(row.proposal.strategy?.why || row.proposal.strategy?.name || '分路搭配')}</p>${members}<p class="bottom-note">${e(row.fit.reason)}</p>${button('room-adopt-ballot', '采用整套方案', '', 'small', `data-key="${e(row.key)}"`)}</div></section></div>`;
}

export function renderCatalogJsonModal(catalog) {
  return `<div class="modal-backdrop" data-backdrop="true"><section class="modal catalog-modal" role="dialog" aria-modal="true" aria-label="编辑组合数据包"><header class="modal-header"><div><h2>编辑组合数据包</h2><p>适合整理新来源、专用出装与完整符文；检查通过后先预览变化。</p></div>${button('close', '', 'close', 'quiet icon-only', 'aria-label="关闭"')}</header><div class="panel-body"><textarea id="catalog-json" class="catalog-json" aria-label="组合库 JSON">${e(JSON.stringify(catalog, null, 2))}</textarea>${button('catalog-validate', '检查并预览', 'check', 'primary')}</div></section></div>`;
}

export function renderMoveSlotModal({from, slots, champ, roleName}) {
  const targets = slots
    .filter(s => s.role !== from.role)
    .map(s => button('move-confirm', roleName(s.role) + (s.champion ? ' · 交换' + e(champ(s.champion).name) : ''), '', '', `data-from="${from.role}" data-role="${s.role}"`))
    .join('');
  return `<div class="modal-backdrop" data-backdrop="true"><section class="modal move-slot-modal" role="dialog" aria-modal="true" aria-label="移动英雄位置"><header class="modal-header"><h3>把 ${e(champ(from.champion).name)} 放到哪里？</h3>${button('close', '', 'close', 'quiet icon-only', 'aria-label="关闭"')}</header><div class="panel-body"><p class="section-copy">已有英雄会交换位置。</p><div class="chips">${targets}</div></div></section></div>`;
}

export function renderAssignImportModal({id, slots, champ, roleName}) {
  const emptyRoles = slots
    .filter(s => !s.champion)
    .map(s => button('assign-confirm', roleName(s.role), '', '', `data-id="${id}" data-role="${s.role}"`))
    .join('');
  return `<div class="modal-backdrop" data-backdrop="true"><section class="modal assign-import-modal" role="dialog" aria-modal="true" aria-label="安排英雄位置"><header class="modal-header"><h3>把 ${e(champ(id)?.name)} 放在哪路？</h3>${button('close', '', 'close', 'quiet icon-only')}</header><div class="panel-body"><div class="chips">${emptyRoles || '<p>位置已满，请先清空一个位置。</p>'}</div></div></section></div>`;
}

export function renderObsoleteHexModal(count) {
  return `<div class="modal-backdrop" data-backdrop="true"><section class="modal" role="dialog" aria-modal="true" aria-label="移除旧版收藏"><header class="modal-header"><h2>移除 ${count} 项旧版海克斯收藏？</h2>${button('close', '', 'close', 'quiet icon-only', 'aria-label="关闭"')}</header><div class="panel-body"><p>仅移除已隐藏的海克斯收藏，当前版本与其他模式收藏保留。</p></div><footer class="modal-footer">${button('close', '保留', '', 'quiet')}${button('clear-obsolete-hex', '确认移除', '', 'primary')}</footer></section></div>`;
}
