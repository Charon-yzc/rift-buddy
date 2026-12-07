<template>
 <div class="library-toolbar">
  <div class="search-wrap">
   <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="10" cy="10" r="6"/><path d="m15 15 6 6"/></svg>
   <input id="library-search" :value="query" placeholder="搜英雄、称号、昵称或拼音，例如：女枪 / mf" aria-label="搜索英雄配置" />
  </div>
  <span class="badge">{{ champions.length }} 位英雄</span>
 </div>
 <div class="chips library-rolebar">
  <button v-for="item in roleFilters" :key="item.id" type="button" :class="['chip', {active: role === item.id}]"
   data-action="library-role" :data-role="item.id" :aria-pressed="role === item.id">{{ item.name }}</button>
 </div>
 <div class="library-grid" id="library-grid">
  <template v-if="tiles.length">
   <button v-for="tile in tiles" :key="tile.id" type="button" class="hero-tile" data-action="build"
    :title="tile.tooltip" :data-id="tile.id" :data-role="tile.defaultRole">
    <img class="portrait" :src="tile.src" :data-fallback="tile.fallback || undefined" :alt="tile.name" decoding="async" loading="lazy" />
    <b>{{ tile.name }}</b>
    <small>{{ tile.subtitle }}</small>
   </button>
  </template>
  <div v-else class="empty-state">没有找到英雄，试试其他称呼。</div>
 </div>
 <details class="ui-help"><summary>配置来源</summary><p>优先展示所选来源的当前版本配置；没有位置样本时使用机制基础方案。</p></details>
</template>
<script>
import {ROLES, profile, matchesSearch} from '../core/rules.mjs';
import {buildRoleEvidence} from '../core/builds.mjs';
import {championIcon} from '../core/client-dictionary.mjs';

const ROLE_FILTERS = [{id: 'all', name: '全部位置'}, ...ROLES.map(r => ({id: r.id, name: r.name}))];

export default {
 props: {
  data: Object,
  query: {type: String, default: ''},
  role: {type: String, default: 'all'},
 },
 computed: {
  roleFilters() {
   return ROLE_FILTERS;
  },
  champions() {
   return this.data?.champions || [];
  },
  supportedByRole() {
   const map = new Map();
   if (!this.data?.champions?.length) return map;
   for (const entry of buildRoleEvidence(this.data)) {
    let set = map.get(entry.role);
    if (!set) {
     set = new Set();
     map.set(entry.role, set);
    }
    set.add(entry.champion);
   }
   return map;
  },
  tiles() {
   const role = this.role || 'all';
   const query = this.query || '';
   const supported = role === 'all' ? null : (this.supportedByRole.get(role) || new Set());
   const overrides = this.data?.imageOverrides || {};
   const list = [];
   for (const c of this.champions) {
    if (!matchesSearch(c, query)) continue;
    const roleProfile = role === 'all' ? profile(c) : profile(c, role);
    const hasNativeRole = role === 'all' || roleProfile.roles.includes(role);
    if (!hasNativeRole && !supported.has(c.id)) continue;
    const cid = c.id || (c.key ? String(c.key) : '');
    const fallback = c.icon || championIcon(c.key || c.id);
    const src = overrides[`champion/${cid}`] || (c.clientOnly && fallback ? fallback : `../data/images/champion/${cid}.png`);
    const title = c.title || '';
    const name = c.name || cid;
    list.push({
     id: c.id,
     name,
     tooltip: `${name} · ${title}`,
     defaultRole: role === 'all' ? (roleProfile.roles[0] || 'mid') : role,
     src,
     fallback: fallback || '',
     subtitle: `${title}${role !== 'all' && !hasNativeRole ? ' · 来源有此位置参考' : ''}`,
    });
   }
   return list;
  },
 },
};
</script>
