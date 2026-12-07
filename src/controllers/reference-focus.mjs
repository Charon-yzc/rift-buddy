// Focus capture and restoration for the Reference routes (items, champions, runes).
// Extracted from src/app.mjs so focus preservation logic is modular and directly testable.

function sortedDataAttributes(node) {
  return [...node.attributes]
    .filter(a => a.name.startsWith('data-'))
    .map(a => [a.name, a.value])
    .sort(([a], [b]) => a.localeCompare(b));
}

function matchesDataAttributes(node, expected) {
  if (!Array.isArray(expected)) return false;
  for (let i = 0; i < expected.length; i++) {
    const pair = expected[i];
    if (!pair || node.getAttribute(pair[0]) !== pair[1]) return false;
  }
  const attrs = node.attributes;
  if (!attrs) return expected.length === 0;
  let dataCount = 0;
  for (let i = 0; i < attrs.length; i++) {
    if (attrs[i].name.startsWith('data-')) dataCount++;
  }
  return dataCount === expected.length;
}

export function createReferenceFocusController({app, getState}) {
  function captureItemReferenceFocus() {
    const {route, referenceKind} = getState();
    if (route !== 'reference' || referenceKind !== 'items') return null;
    const root = app.querySelector('.item-reference[data-item-reference-mode]');
    const focused = document.activeElement;
    if (!root || !focused) return null;
    const scope = {
      route: 'reference',
      mode: root.dataset.itemReferenceMode,
      selected: root.dataset.itemReferenceId || '',
    };
    const detail = root.querySelector('#item-reference-detail');
    const list = root.querySelector('#item-reference-grid');
    const button = focused.closest?.('button[data-action]');
    if (
      button === focused &&
      (list?.contains(button) ||
        detail?.contains(button) ||
        root.querySelector('.item-reference-toolbar')?.contains(button) ||
        app.querySelector('.reference-kind')?.contains(button))
    ) {
      const area = list?.contains(button)
        ? 'list'
        : detail?.contains(button)
          ? 'detail'
          : root.contains(button)
            ? 'toolbar'
            : 'nav';
      const region =
        area === 'detail'
          ? button.closest('[data-item-region]')?.dataset.itemRegion || 'detail'
          : area;
      return {
        ...scope,
        kind: 'button',
        area,
        region,
        attributes: sortedDataAttributes(button),
        label: button.textContent.trim(),
      };
    }
    if (detail?.contains(focused)) {
      const region = focused.closest?.('[data-item-region]')?.dataset.itemRegion || 'detail';
      if (focused.tagName === 'SUMMARY') {
        return {...scope, kind: 'summary', area: 'detail', region, label: focused.textContent.trim()};
      }
      if (focused === detail) {
        return {...scope, kind: 'detail', area: 'detail', region: 'detail'};
      }
    }
    return null;
  }

  function restoreItemReferenceFocus(focus) {
    const {windowLayout, route, referenceKind, referenceItemMode, referenceItem, data} = getState();
    if (
      !focus ||
      windowLayout.docked ||
      route !== focus.route ||
      referenceKind !== 'items' ||
      referenceItemMode !== focus.mode ||
      referenceItem !== focus.selected
    ) {
      return;
    }
    const root = app.querySelector('.item-reference[data-item-reference-mode]');
    const detail = root?.querySelector('#item-reference-detail');
    const map = focus.mode === 'hex' ? '12' : '11';
    const valid = !focus.selected || data.items?.[focus.selected]?.maps?.[map] === true;
    let target = null;
    if (valid && focus.kind === 'detail') {
      target = detail;
    } else if (valid && focus.kind === 'summary') {
      const region =
        focus.region === 'detail'
          ? detail
          : [...(detail?.querySelectorAll('[data-item-region]') || [])].find(
              node => node.dataset.itemRegion === focus.region,
            );
      const matches = [...(region?.querySelectorAll('summary') || [])].filter(
        node => node.textContent.trim() === focus.label,
      );
      if (matches.length === 1) target = matches[0];
    } else if (valid && focus.kind === 'button') {
      const region =
        focus.area === 'nav'
          ? app.querySelector('.reference-kind')
          : focus.area === 'toolbar'
            ? root?.querySelector('.item-reference-toolbar')
            : focus.area === 'list'
              ? root?.querySelector('#item-reference-grid')
              : focus.region === 'detail'
                ? detail
                : [...(detail?.querySelectorAll('[data-item-region]') || [])].find(
                    node => node.dataset.itemRegion === focus.region,
                  );
      const candidates = region?.querySelectorAll('button[data-action]') || [];
      const matches = [];
      for (let i = 0; i < candidates.length; i++) {
        const node = candidates[i];
        if (matchesDataAttributes(node, focus.attributes) && node.textContent.trim() === focus.label) {
          matches.push(node);
          if (matches.length > 1) break;
        }
      }
      if (matches.length === 1) target = matches[0];
    }
    if (target?.disabled || target?.checkVisibility?.() === false) target = null;
    (target || document.getElementById('item-reference-search'))?.focus({preventScroll: true});
  }

  function captureChampionReferenceFocus() {
    const {route, referenceKind} = getState();
    if (route !== 'reference' || referenceKind !== 'champions') return null;
    const root = app.querySelector('.reference-detail[data-reference-champion]');
    const focused = document.activeElement;
    if (
      !root ||
      !focused ||
      focused.tagName !== 'BUTTON' ||
      !root.contains(focused) ||
      !['reference-skill', 'reference-variant', 'reference-tab', 'link'].includes(focused.dataset.action)
    ) {
      return null;
    }
    const tab = root.querySelector('.reference-tabs button[aria-pressed="true"]')?.dataset.tab;
    const skill = root.querySelector('[data-reference-skill]')?.dataset.referenceSkill || '';
    return {
      hero: root.dataset.referenceChampion,
      tab,
      skill,
      action: focused.dataset.action,
      key: focused.dataset.skill,
      tabKey: focused.dataset.tab,
      variant: focused.dataset.variant,
      url: focused.dataset.url,
    };
  }

  function restoreChampionReferenceFocus(focus) {
    const {windowLayout, route, referenceKind, referenceHero, referenceTab} = getState();
    if (
      !focus ||
      windowLayout.docked ||
      route !== 'reference' ||
      referenceKind !== 'champions' ||
      referenceHero !== focus.hero ||
      referenceTab !== focus.tab
    ) {
      return;
    }
    if (document.activeElement !== document.body && document.activeElement !== document.documentElement) {
      return;
    }
    const root = app.querySelector('.reference-detail[data-reference-champion]');
    if (
      !root ||
      root.dataset.referenceChampion !== focus.hero ||
      (root.querySelector('[data-reference-skill]')?.dataset.referenceSkill || '') !== focus.skill
    ) {
      return;
    }
    const matches = [...root.querySelectorAll('button[data-action]')].filter(
      node =>
        node.dataset.action === focus.action &&
        node.dataset.skill === focus.key &&
        node.dataset.tab === focus.tabKey &&
        node.dataset.variant === focus.variant &&
        node.dataset.url === focus.url,
    );
    if (matches.length === 1 && !matches[0].disabled && matches[0].checkVisibility?.() !== false) {
      matches[0].focus({preventScroll: true});
    }
  }

  function captureRuneReferenceFocus() {
    const {route, referenceKind, referenceRuneId, referenceShardRow} = getState();
    if (route !== 'reference' || referenceKind !== 'runes') return null;
    const focused = document.activeElement;
    const root = app.querySelector('.rune-reference');
    const nav = app.querySelector('.reference-kind');
    if (!focused || focused.tagName !== 'BUTTON') return null;
    const action = focused.dataset.action;
    if (nav?.contains(focused) && action === 'reference-kind') {
      return {selected: referenceRuneId, selectedRow: referenceShardRow, area: 'nav', action, kind: focused.dataset.kind};
    }
    if (root?.contains(focused) && action === 'reference-rune') {
      return {
        selected: referenceRuneId,
        selectedRow: referenceShardRow,
        area: 'rune',
        action,
        id: focused.dataset.id,
        shardRow: focused.dataset.shardRow,
      };
    }
    if (root?.contains(focused) && action === 'link') {
      return {selected: referenceRuneId, selectedRow: referenceShardRow, area: 'source', action, url: focused.dataset.url};
    }
    return null;
  }

  function restoreRuneReferenceFocus(focus) {
    const {windowLayout, route, referenceKind, referenceRuneId, referenceShardRow} = getState();
    if (
      !focus ||
      windowLayout.docked ||
      route !== 'reference' ||
      referenceKind !== 'runes' ||
      referenceRuneId !== focus.selected ||
      referenceShardRow !== focus.selectedRow
    ) {
      return;
    }
    if (document.activeElement !== document.body && document.activeElement !== document.documentElement) {
      return;
    }
    const root = focus.area === 'nav' ? app.querySelector('.reference-kind') : app.querySelector('.rune-reference');
    const matches = [...(root?.querySelectorAll('button[data-action]') || [])].filter(
      node =>
        node.dataset.action === focus.action &&
        (focus.area === 'nav'
          ? node.dataset.kind === focus.kind
          : focus.area === 'rune'
            ? node.dataset.id === focus.id && node.dataset.shardRow === focus.shardRow
            : node.dataset.url === focus.url),
    );
    const target = matches.length === 1 ? matches[0] : null;
    if (target && !target.disabled && target.checkVisibility?.() !== false) {
      target.focus({preventScroll: true});
    }
  }

  return {
    captureItemReferenceFocus,
    restoreItemReferenceFocus,
    captureChampionReferenceFocus,
    restoreChampionReferenceFocus,
    captureRuneReferenceFocus,
    restoreRuneReferenceFocus,
  };
}
