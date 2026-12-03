import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {escape} from '../../src/ui.mjs';
import {holdRenderDuringPointer} from '../../src/pointer-render.mjs';

function rect(x, y, width, height) {
  return {x, y, width, height, top: y, bottom: y + height};
}

export async function hexHudRendererFixture() {
  const rootHandlers = new Map(), documentHandlers = new Map();
  const frames = [], timers = new Map(), reports = [], actions = [];
  let shell, update, sequence = 0, markup = '';

  function button(selector, dataset, bounds) {
    return {
      dataset, setAttribute() {}, getBoundingClientRect: bounds,
      hasAttribute(name) { return selector.startsWith('[' + name + ']'); },
      closest(selectors) { return selectors.split(',').some(value => value.trim() === selector) ? this : null; },
      get isConnected() { return root.contains(this); }
    };
  }

  const root = {
    get innerHTML() { return markup; },
    set innerHTML(value) {
      markup = value;
      if (!value) { shell = null; return; }
      const rows = [];
      shell = {
        rows, count: {}, details: {innerHTML: ''},
        head: {hasAttribute: () => false, getBoundingClientRect: () => rect(0, 0, 200, 30)},
        clear: button('[data-action="clear"]', {action: 'clear'}, () => rect(170, 5, 26, 21)),
        scroll: {scrollTop: 0, getBoundingClientRect: () => rect(0, 30, 200, 150)},
        list: {
          get firstElementChild() { return rows[0] || null; },
          insertBefore(node, before) {
            node.remove();
            rows.splice(before ? rows.indexOf(before) : rows.length, 0, node);
          }
        }
      };
    },
    querySelector(selector) {
      const name = {'.hud-count': 'count', '.hud-aug-list': 'list', '.hud-details': 'details', '.hud-augs': 'scroll'}[selector];
      if (name) return shell?.[name] || null;
      return this.querySelectorAll().find(node => node.closest?.(selector)) || null;
    },
    querySelectorAll() { return shell ? [shell.head, shell.clear, ...shell.rows.map(row => row.children[3])] : []; },
    contains(node) { return this.querySelectorAll().includes(node); },
    replaceChildren() { this.innerHTML = ''; },
    addEventListener(type, fn) { rootHandlers.set(type, fn); }
  };

  const document = {
    addEventListener(type, fn) { documentHandlers.set(type, fn); },
    getElementById: () => root,
    createElement() {
      const node = {
        set innerHTML(value) {
          const removeId = value.match(/data-remove-id="([^"]+)"/)?.[1];
          const remove = button('[data-remove-id]', {removeId}, () => {
            const top = 34 + shell.rows.indexOf(node) * 24 - shell.scroll.scrollTop;
            return rect(172, top, 24, 22);
          });
          this.children = [{}, {}, {}, remove];
        },
        get nextElementSibling() { return shell.rows[shell.rows.indexOf(this) + 1] || null; },
        remove() {
          const index = shell.rows.indexOf(this);
          if (index >= 0) shell.rows.splice(index, 1);
        }
      };
      return node;
    }
  };
  const hexHud = {
    bootstrap: async () => null,
    onUpdate(fn) { update = fn; },
    regions: async (...args) => reports.push(args),
    remove: async id => actions.push(['remove', id]),
    clear: async () => actions.push(['clear'])
  };
  const source = await readFile(new URL('../../src/hex-hud.mjs', import.meta.url), 'utf8');
  vm.runInNewContext(source.replace(/^import .+\r?\n/gm, ''), {
    e: escape, applyPresentation() {}, document,
    window: {hexHud, innerWidth: 200, innerHeight: 180, addEventListener() {}},
    requestAnimationFrame: fn => frames.push(fn),
    holdRenderDuringPointer: options => holdRenderDuringPointer({
      ...options,
      setTimer(fn) { timers.set(++sequence, fn); return sequence; },
      clearTimer(id) { timers.delete(id); }
    })
  });

  return {
    root, frames, reports, actions,
    render: value => update(value),
    frame() { for (const callback of frames.splice(0)) callback(); },
    flushTimers() {
      const callbacks = [...timers.values()];
      timers.clear();
      for (const callback of callbacks) callback();
    },
    dispatch(type, target) {
      const event = {target, button: 0, isPrimary: true};
      documentHandlers.get(type)?.(event);
      rootHandlers.get(type)?.(event);
    },
    details: () => shell?.details.innerHTML || ''
  };
}
