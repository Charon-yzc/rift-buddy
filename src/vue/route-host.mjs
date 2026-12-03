// Persistent host for Vue-managed routes inside the legacy renderer.
//
// Most background refreshes change only Vue props. Keep the shell connected
// so a focused input retains its selection and active IME composition.
import {createApp, h, shallowRef} from '../generated/vue.runtime.mjs';
import FavoriteList from '../generated/FavoriteList.mjs';
import HistoryCards from '../generated/HistoryCards.mjs';
import ChampionLibrary from '../generated/ChampionLibrary.mjs';
import PatchNotes from '../generated/PatchNotes.mjs';

const COMPONENTS = {favorites: FavoriteList, history: HistoryCards, builds: ChampionLibrary, patches: PatchNotes};

export function createVueRouteHost() {
  let app = null;
  let host = null;
  let current = null;
  let renderedShell = null;
  const state = shallowRef({});

  function ensureHost(route) {
    if (!host) {
      host = document.createElement('div');
    }
    host.setAttribute('data-vue-host', route);
    return host;
  }

  function unmount() {
    try {
      app?.unmount();
    } finally {
      app = null;
      host?.remove();
      host = null;
      current = null;
      renderedShell = null;
      state.value = {};
    }
  }

  function render(root, shell, {route, props} = {}) {
    const Component = COMPONENTS[route];
    if (!Component) {
      unmount();
      root.innerHTML = shell;
      return {mounted: false};
    }
    if (shell === renderedShell && root.contains(host) && update(route, props)) {
      return {mounted: true, reusedShell: true};
    }
    const tpl = document.createElement('template');
    tpl.innerHTML = shell;
    const frag = tpl.content;
    const slot = frag.querySelector(`[data-vue-route="${route}"]`);
    if (!slot) {
      if(route!=='history')throw Error(`Missing Vue route slot: ${route}`);
      // A loading or empty history tab has no card list. Keep the app (and the
      // other tabs' kept-alive cards) detached until a list returns.
      if(current&&current!==route)unmount();
      host?.remove();renderedShell=null;root.innerHTML=shell;return {mounted:false};
    }
    if (current && current !== route) unmount();
    const live = ensureHost(route);
    const focused = live.contains(document.activeElement) ? document.activeElement : null;
    slot.replaceWith(live);
    root.replaceChildren(frag);
    renderedShell = shell;
    state.value = props||{};
    if (!app) {
      current = route;
      app = createApp({render: () => h(Component, state.value)});
      app.mount(live);
    }
    if (focused?.isConnected) focused.focus({preventScroll: true});
    return {mounted: true};
  }

  function update(route,props){
    if(!app||current!==route||!host?.isConnected)return false;
    state.value=props;return true;
  }
  return {render, update, unmount, get current() { return current; }};
}
