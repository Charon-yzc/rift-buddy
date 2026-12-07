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
const EMPTY_SET = new Set();
const championBaseTileCache = new WeakMap();
const supportedRoleMapCache = new WeakMap();

function getBaseTileMeta(c) {
 let meta = championBaseTileCache.get(c);
 if (
  meta &&
  meta.id === c.id &&
  meta.key === c.key &&
  meta.nameRaw === c.name &&
  meta.titleRaw === c.title &&
  meta.icon === c.icon &&
  meta.clientOnly === c.clientOnly &&
  meta.rolesRef === c.roles
 ) {
  return meta;
 }
 const roleProfile = profile(c);
 const cid = c.id || (c.key ? String(c.key) : '');
 const fallback = c.icon || championIcon(c.key || c.id) || '';
 const defaultSrc = c.clientOnly && fallback ? fallback : `../data/images/champion/${cid}.png`;
 const title = c.title || '';
 const name = c.name || cid;
 const tooltip = `${name} · ${title}`;
 const altSubtitle = `${title} · 来源有此位置参考`;
 const nativeRoles = roleProfile.roles;
 const defaultRoleAll = nativeRoles[0] || 'mid';
 const nativeRoleSet = new Set(nativeRoles);
 const allTile = Object.freeze({
  id: c.id,
  name,
  tooltip,
  defaultRole: defaultRoleAll,
  src: defaultSrc,
  fallback,
  subtitle: title,
 });
 const roleTiles = Object.create(null);
 for (let i = 0; i < ROLES.length; i++) {
  const roleId = ROLES[i].id;
  roleTiles[roleId] = Object.freeze({
   id: c.id,
   name,
   tooltip,
   defaultRole: roleId,
   src: defaultSrc,
   fallback,
   subtitle: nativeRoleSet.has(roleId) ? title : altSubtitle,
  });
 }
 meta = {
  id: c.id,
  key: c.key,
  nameRaw: c.name,
  titleRaw: c.title,
  icon: c.icon,
  clientOnly: c.clientOnly,
  rolesRef: c.roles,
  overrideKey: `champion/${cid}`,
  defaultSrc,
  fallback,
  name,
  title,
  tooltip,
  altSubtitle,
  defaultRoleAll,
  nativeRoleSet,
  allTile,
  roleTiles,
 };
 championBaseTileCache.set(c, meta);
 return meta;
}

function getSupportedByRoleMap(data) {
 if (!data?.champions?.length) return new Map();
 const evidence = buildRoleEvidence(data);
 const cached = supportedRoleMapCache.get(evidence);
 if (cached) return cached;
 const map = new Map();
 for (let i = 0; i < evidence.length; i++) {
  const entry = evidence[i];
  let set = map.get(entry.role);
  if (!set) {
   set = new Set();
   map.set(entry.role, set);
  }
  set.add(entry.champion);
 }
 supportedRoleMapCache.set(evidence, map);
 return map;
}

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
   return getSupportedByRoleMap(this.data);
  },
  tiles() {
   const role = this.role || 'all';
   const query = this.query || '';
   const hasQuery = query.trim().length > 0;
   const isAllRole = role === 'all';
   const supported = isAllRole ? null : (this.supportedByRole.get(role) || EMPTY_SET);
   const overrides = this.data?.imageOverrides;
   const hasOverrides = Boolean(overrides && typeof overrides === 'object');
   const champions = this.champions;
   const list = [];
   for (let i = 0; i < champions.length; i++) {
    const c = champions[i];
    if (hasQuery && !matchesSearch(c, query)) continue;
    const meta = getBaseTileMeta(c);
    const hasNativeRole = isAllRole || meta.nativeRoleSet.has(role);
    if (!hasNativeRole && !supported.has(c.id)) continue;
    if (!hasOverrides) {
     const cachedTile = isAllRole ? meta.allTile : meta.roleTiles[role];
     if (cachedTile) {
      list.push(cachedTile);
      continue;
     }
    }
    list.push({
     id: c.id,
     name: meta.name,
     tooltip: meta.tooltip,
     defaultRole: isAllRole ? meta.defaultRoleAll : role,
     src: (hasOverrides && overrides[meta.overrideKey]) || meta.defaultSrc,
     fallback: meta.fallback,
     subtitle: !isAllRole && !hasNativeRole ? meta.altSubtitle : meta.title,
    });
   }
   return list;
  },
 },
};
</script>
