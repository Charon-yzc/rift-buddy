<template>
 <div v-if="rows.length" class="favorite-list">
  <article v-for="f in rows" :key="f.rowKey" class="favorite-card" :data-favorite-id="f.id">
   <div class="favorite-card-head">
    <span :class="'badge '+(f.type==='hex'?'purple':'green')">{{ f.type==='hex'?'海克斯灵感':f.type==='build'?'英雄配置':'开黑组合' }}</span>
    <button class="favorite-button" data-action="delete-favorite" :data-index="f.index" :aria-label="'删除收藏'+f.title">
     <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7"/></svg>
    </button>
   </div>
   <h3>{{ f.title }}</h3>
   <div class="favorite-card-heroes">
    <template v-for="(cid, position) in heroIds(f)" :key="position">
     <img v-if="cid" class="portrait sm" :src="data.imageOverrides?.['champion/'+cid]||'../data/images/champion/'+cid+'.png'"
      :data-fallback="hero(cid)?.icon||''" :alt="hero(cid)?.name||cid" loading="lazy" />
     <div v-else class="empty-portrait">+</div>
    </template>
   </div>
   <div v-if="f.buildSummary" v-html="f.buildSummary"></div>
   <div v-if="f.teamSummary" v-html="f.teamSummary"></div>
   <details v-if="f.type==='team'&&f.configurations?.length" class="favorite-team-configurations ui-disclosure" @toggle="onToggle(f.rowKey, $event)">
    <summary>已保存 {{ f.configurations.length }} 位成员配置</summary>
    <section v-for="(selection, member) in f.configurations" :key="member">
     <h4>{{ hero(selection.id)?.name||selection.id }} · {{ roleName(selection.role) }}</h4>
     <div v-if="isExpanded(f.rowKey)" v-html="memberSummary(f, selection)"></div>
     <button type="button" class="btn small" data-action="open-team-build" :data-index="f.index" :data-member="member">
      <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h16m-6-6 6 6-6 6"/></svg>查看配置
     </button>
    </section>
   </details>
   <p v-if="f.type==='hex'">{{ augmentText(f) }}<br>保存版本 {{ f.version||'未知' }}{{ f.version&&f.version!==dataVersion?' · 当前版本已变化':'' }}</p>
   <p v-else>收藏于 {{ dateLabel(f.createdAt) }}<br>保存版本 {{ f.version||'未知' }}{{ f.version&&f.version!==dataVersion?' · 当前版本已变化':'' }}</p>
   <button type="button" class="btn small" data-action="open-favorite" :data-index="f.index">
    <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h16m-6-6 6 6-6 6"/></svg>{{ f.type==='team'?'载入开黑成员与配置':'查看收藏' }}
   </button>
   <button v-if="f.type==='team'" type="button" class="btn quiet small" data-action="update-team-favorite" :data-index="f.index">
    <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 7v5h-5M4 17v-5h5M6 7a7 7 0 0 1 12-1l2 6M4 12l2 6a7 7 0 0 0 12-1"/></svg>用最近选择更新配置
   </button>
  </article>
 </div>
 <section v-else class="panel">
  <div class="empty-state">
   <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9L12 3Z"/></svg>
   <h3>留住想玩的点子</h3>
   <p>在推荐方案、英雄配置或海克斯手册中点击收藏，下次打开就能找到。</p>
   <button type="button" class="btn primary" data-action="go-draft">
    <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h16m-6-6 6 6-6 6"/></svg>去看看开黑组合
   </button>
  </div>
 </section>
</template>
<script>
import {favoriteBuildSummary, favoriteTeamSummary} from '../favorites-view.mjs';
import {clientChampion, augmentById} from '../core/client-dictionary.mjs';
import {ROLES} from '../core/rules.mjs';
import {hexFavoriteIsCurrent} from '../core/hex-acquisition.mjs';
import {dateLabel} from '../ui.mjs';

const ROLE_NAMES=new Map(ROLES.map(role=>[role.id,role.name]));
const summaryCache=new WeakMap();
// Legacy favorites may share both the saved ID and the creation date. Keep an
// identity for each surviving record so deleting a duplicate cannot reuse its key.
const duplicateRows=new WeakMap();
let nextDuplicateKey=0;
function favoriteRowKeys(favorites){
 const counts=new Map(),used=new Set();
 const keys=favorites.map(f=>{
  const key=JSON.stringify([f.id,f.createdAt]);
  counts.set(key,(counts.get(key)||0)+1);
  return key;
 });
 return keys.map((key,index)=>{
  const f=favorites[index];
  if(counts.get(key)>1&&!duplicateRows.has(f))duplicateRows.set(f,++nextDuplicateKey);
  const duplicate=duplicateRows.get(f);
  if(duplicate===undefined)return key;
  const rowKey=key+':'+duplicate;
  if(used.has(rowKey))return rowKey+':'+index;
  used.add(rowKey);
  return rowKey;
 });
}
function cachedFavoriteSummary(data,f,index){
 const cached=summaryCache.get(f);
 if(cached&&cached.version===data?.version&&cached.patch===data?.patch&&cached.champions===data?.champions&&cached.items===data?.items&&cached.runes===data?.runes&&cached.spells===data?.spells&&cached.augments===data?.augments&&cached.augmentError===data?.augmentError&&cached.augmentVersion===data?.augmentVersion&&cached.augmentDescriptions===data?.sources?.augmentDescriptions&&cached.builds===data?.builds&&cached.buildSource===data?.buildSource&&cached.buildSources===data?.buildSources&&cached.opponentBuildSources===data?.opponentBuildSources&&cached.hexBuilds===data?.hexBuilds&&cached.catalog===data?.catalog&&cached.catalogStatus===data?.catalogInfo?.status&&cached.loadoutStatus===data?.catalogInfo?.loadoutStatus&&cached.imageOverrides===data?.imageOverrides&&cached.index===index){
  return cached;
 }
 const entry={
  version:data?.version,patch:data?.patch,champions:data?.champions,items:data?.items,runes:data?.runes,spells:data?.spells,augments:data?.augments,
  augmentError:data?.augmentError,augmentVersion:data?.augmentVersion,augmentDescriptions:data?.sources?.augmentDescriptions,
  builds:data?.builds,buildSource:data?.buildSource,buildSources:data?.buildSources,opponentBuildSources:data?.opponentBuildSources,hexBuilds:data?.hexBuilds,
  catalog:data?.catalog,catalogStatus:data?.catalogInfo?.status,loadoutStatus:data?.catalogInfo?.loadoutStatus,imageOverrides:data?.imageOverrides,index,
  buildSummary:f.type==='build'?favoriteBuildSummary(data,f):'',
  teamSummary:f.type==='team'?favoriteTeamSummary(data,f,index,{includeConfigurations:false}):'',
 };
 summaryCache.set(f,entry);
 return entry;
}
export default {
 props: { favorites: {type: Array, default: () => []}, data: Object },
 data() { return {expandedIds: Object.create(null)}; },
 computed: {
  dataVersion() { return this.data?.version || ''; },
  rows() {
   const keys=favoriteRowKeys(this.favorites);
   return this.favorites.flatMap((f,index)=>{
    if(!hexFavoriteIsCurrent(this.data,f))return [];
    const {buildSummary,teamSummary}=cachedFavoriteSummary(this.data,f,index);
    return [{...f,index,rowKey:keys[index],buildSummary,teamSummary}];
   });
  },
 },
 watch: {
  favorites: {
   deep: 1,
   handler(favorites) {
    const expanded=Object.keys(this.expandedIds);
    if(!expanded.length)return;
    const keys=new Set(favoriteRowKeys(favorites));
    for(const key of expanded)if(!keys.has(key))delete this.expandedIds[key];
   },
  },
 },
 methods: {
  isExpanded(rowKey) { return this.expandedIds[rowKey]===true; },
  onToggle(rowKey,event) {
   if(event.currentTarget.open)this.expandedIds[rowKey]=true;
   else delete this.expandedIds[rowKey];
  },
  memberSummary(f,selection) { return favoriteBuildSummary(this.data,{...selection,type:'build',champion:selection.id,version:f.version}); },
  heroIds(f) { return (f.type==='team'?(f.slots||[]).filter(s=>s.party).map(s=>s.champion):[f.champion]).filter(Boolean).slice(0,5); },
  hero(id) { return clientChampion(this.data,id); },
  roleName(id) { return ROLE_NAMES.get(id)||''; },
  augmentText(f) { return (f.augments||[]).map(id=>{const n=Number(id);return (Number.isSafeInteger(n)&&n>0?augmentById(this.data?.augments,n)?.name:null)||'旧版强化';}).join(' · '); },
  dateLabel(v) { return dateLabel(v); },
 },
};
</script>
