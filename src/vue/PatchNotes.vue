<template>
 <p v-if="!selected" class="callout">本机暂缺已核对的版本改动资料。</p>
 <section v-else class="patch-workspace" aria-label="版本改动">
  <div class="patch-toolbar">
   <label>版本<select class="select" id="patch-version" :value="selected.patch">
    <option v-for="p in patches" :key="p.patch" :value="p.patch">{{ p.officialPatch }} · 资料{{ p.patch }}</option>
   </select></label>
   <label>搜索<input type="search" id="patch-search" :value="query" placeholder="英雄、装备或系统" autocomplete="off" /></label>
   <button type="button" class="btn small" data-action="link" :data-url="selected.sourceURL">
    <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m10 13 4-4m-6 7-2 2a4 4 0 0 1-6-6l4-4a4 4 0 0 1 6 0m4 0 2-2a4 4 0 0 1 6 6l-4 4a4 4 0 0 1-6 0" transform="translate(1 -1)"/></svg>官方完整说明
   </button>
  </div>
  <p class="ranking-meta">Riot {{ selected.officialPatch }} · {{ formatDate(selected.publishedAt) }} · 召唤师峡谷 · 已收录最近{{ patches.length }}版{{ selected.format === 'official-text' ? ' · 官方英文原文' : '' }}</p>
  <p v-if="data?.patchNotes?.unavailable" class="callout warning">本轮官方改动检查未完成，保留上次已收录的真实记录。</p>
  <p v-for="(note, idx) in (selected.regionalNotes || [])" :key="'rn-' + selected.patch + '-' + idx" class="callout">
   国服官方补充：{{ note.text }}
   <button type="button" class="btn small" data-action="link" :data-url="note.sourceURL">
    <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m10 13 4-4m-6 7-2 2a4 4 0 0 1-6-6l4-4a4 4 0 0 1 6 0m4 0 2-2a4 4 0 0 1 6 6l-4 4a4 4 0 0 1-6 0" transform="translate(1 -1)"/></svg>国服公告
   </button>
  </p>
  <p v-if="patches[0] && patches[0].patch !== data?.patch" class="callout warning">当前游戏资料为{{ data?.patch }}，改动记录最近收录至{{ patches[0].patch }}；尚未收录后续版本。</p>

  <template v-if="heroes.length">
   <h2 class="patch-section-heading">英雄 · {{ heroes.length }}</h2>
   <details v-for="entry in heroes" :key="entry.key" class="patch-entry">
    <summary>
     <img v-if="entry.portrait" class="portrait" :src="entry.portrait.src" :data-fallback="entry.portrait.fallback || undefined" :alt="entry.portrait.alt" decoding="async" loading="lazy" />
     <h3>
      <button v-if="entry.heroId" type="button" class="patch-hero-link" data-action="reference-hero" :data-id="entry.heroId" data-tab="changes">{{ entry.name }}</button>
      <template v-else>{{ entry.name }}</template>
     </h3>
     <span :class="['patch-direction', entry.row.direction]">{{ directionLabel(entry.row.direction) }}</span>
     <span class="patch-count">{{ (entry.row.changes || []).length }} 项</span>
    </summary>
    <template v-if="entry.isOfficialText">
     <p v-for="(note, idx) in (entry.row.regionalNotes || [])" :key="'hrn-' + idx" class="callout">
      国服官方补充：{{ note.text }}
      <button type="button" class="btn small" data-action="link" :data-url="note.sourceURL">
       <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m10 13 4-4m-6 7-2 2a4 4 0 0 1-6-6l4-4a4 4 0 0 1 6 0m4 0 2-2a4 4 0 0 1 6 6l-4 4a4 4 0 0 1-6 0" transform="translate(1 -1)"/></svg>国服公告
      </button>
     </p>
     <div class="patch-official-text">
      <small>Riot 官方英文原文</small>
      <p v-for="(c, idx) in entry.row.changes" :key="idx"><template v-if="c.skill"><b>{{ c.skill }}</b> · </template><template v-if="c.note"><b>{{ c.note }}</b> · </template>{{ c.text || (c.field + ': ' + c.before + ' ⇒ ' + c.after) }}</p>
     </div>
    </template>
    <div v-else class="patch-table-scroll">
     <table class="patch-change-table">
      <thead><tr><th scope="col">属性</th><th scope="col">改动前</th><th scope="col">改动后</th></tr></thead>
      <tbody>
       <tr v-for="(c, idx) in entry.row.changes" :key="idx">
        <th scope="row"><template v-if="c.skill"><b>{{ c.skill }}</b> · </template>{{ c.field }}<small :class="['patch-direction', c.direction]">{{ directionLabel(c.direction) }}</small></th>
        <td>{{ c.before }}</td>
        <td>{{ c.after }}<small v-if="c.note">{{ c.note }}</small></td>
       </tr>
      </tbody>
     </table>
    </div>
    <p v-if="entry.row.note" class="patch-row-note">{{ entry.row.note }}</p>
   </details>
  </template>

  <template v-if="items.length">
   <h2 class="patch-section-heading">装备 · {{ items.length }}</h2>
   <details v-for="entry in items" :key="entry.key" class="patch-entry">
    <summary>
     <h3>{{ entry.name }}</h3>
     <span :class="['patch-direction', entry.row.direction]">{{ directionLabel(entry.row.direction) }}</span>
     <span class="patch-count">{{ (entry.row.changes || []).length }} 项</span>
    </summary>
    <template v-if="entry.isOfficialText">
     <p v-for="(note, idx) in (entry.row.regionalNotes || [])" :key="'irn-' + idx" class="callout">
      国服官方补充：{{ note.text }}
      <button type="button" class="btn small" data-action="link" :data-url="note.sourceURL">
       <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m10 13 4-4m-6 7-2 2a4 4 0 0 1-6-6l4-4a4 4 0 0 1 6 0m4 0 2-2a4 4 0 0 1 6 6l-4 4a4 4 0 0 1-6 0" transform="translate(1 -1)"/></svg>国服公告
      </button>
     </p>
     <div class="patch-official-text">
      <small>Riot 官方英文原文</small>
      <p v-for="(c, idx) in entry.row.changes" :key="idx"><template v-if="c.skill"><b>{{ c.skill }}</b> · </template><template v-if="c.note"><b>{{ c.note }}</b> · </template>{{ c.text || (c.field + ': ' + c.before + ' ⇒ ' + c.after) }}</p>
     </div>
    </template>
    <div v-else class="patch-table-scroll">
     <table class="patch-change-table">
      <thead><tr><th scope="col">属性</th><th scope="col">改动前</th><th scope="col">改动后</th></tr></thead>
      <tbody>
       <tr v-for="(c, idx) in entry.row.changes" :key="idx">
        <th scope="row"><template v-if="c.skill"><b>{{ c.skill }}</b> · </template>{{ c.field }}<small :class="['patch-direction', c.direction]">{{ directionLabel(c.direction) }}</small></th>
        <td>{{ c.before }}</td>
        <td>{{ c.after }}<small v-if="c.note">{{ c.note }}</small></td>
       </tr>
      </tbody>
     </table>
    </div>
    <p v-if="entry.row.note" class="patch-row-note">{{ entry.row.note }}</p>
   </details>
  </template>

  <template v-if="systems.length">
   <h2 class="patch-section-heading">系统</h2>
   <details v-for="entry in systems" :key="entry.key" class="patch-entry">
    <summary>
     <h3>{{ entry.name }}</h3>
     <span :class="['patch-direction', entry.row.direction]">{{ directionLabel(entry.row.direction) }}</span>
     <span class="patch-count">{{ (entry.row.changes || []).length }} 项</span>
    </summary>
    <template v-if="entry.isOfficialText">
     <p v-for="(note, idx) in (entry.row.regionalNotes || [])" :key="'srn-' + idx" class="callout">
      国服官方补充：{{ note.text }}
      <button type="button" class="btn small" data-action="link" :data-url="note.sourceURL">
       <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m10 13 4-4m-6 7-2 2a4 4 0 0 1-6-6l4-4a4 4 0 0 1 6 0m4 0 2-2a4 4 0 0 1 6 6l-4 4a4 4 0 0 1-6 0" transform="translate(1 -1)"/></svg>国服公告
      </button>
     </p>
     <div class="patch-official-text">
      <small>Riot 官方英文原文</small>
      <p v-for="(c, idx) in entry.row.changes" :key="idx"><template v-if="c.skill"><b>{{ c.skill }}</b> · </template><template v-if="c.note"><b>{{ c.note }}</b> · </template>{{ c.text || (c.field + ': ' + c.before + ' ⇒ ' + c.after) }}</p>
     </div>
    </template>
    <div v-else class="patch-table-scroll">
     <table class="patch-change-table">
      <thead><tr><th scope="col">属性</th><th scope="col">改动前</th><th scope="col">改动后</th></tr></thead>
      <tbody>
       <tr v-for="(c, idx) in entry.row.changes" :key="idx">
        <th scope="row"><template v-if="c.skill"><b>{{ c.skill }}</b> · </template>{{ c.field }}<small :class="['patch-direction', c.direction]">{{ directionLabel(c.direction) }}</small></th>
        <td>{{ c.before }}</td>
        <td>{{ c.after }}<small v-if="c.note">{{ c.note }}</small></td>
       </tr>
      </tbody>
     </table>
    </div>
    <p v-if="entry.row.note" class="patch-row-note">{{ entry.row.note }}</p>
   </details>
  </template>

  <p v-if="!heroes.length && !items.length && !systems.length" class="ranking-empty">本版已收录条目中没有匹配结果，可切换版本或清空搜索。</p>
  <details class="ui-disclosure">
   <summary>收录范围与标注说明</summary>
   <p>收录峡谷平衡改动。官方原文保留完整数值、行为变化与热修说明，统一标为调整，不自动推断加强、削弱或胜率变化；已人工核对的历史条目保留原标注。</p>
   <p>其他模式、外观和客户端更新请查看官方完整说明。</p>
  </details>
 </section>
</template>
<script>
import {patchDirectionLabel} from '../core/patch-notes.mjs';
import {dateLabel} from '../ui.mjs';
import {championIcon,championIdMap} from '../core/client-dictionary.mjs';

const rowHaystackCache=new WeakMap();
function rowHaystack(row,hero){
 let cached=rowHaystackCache.get(row);
 if(cached&&cached.hero===hero)return cached.text;
 const text=[hero?.id,hero?.name,hero?.title,hero?.keywords,row.item,row.sourceName,row.system].join(' ').toLowerCase();
 rowHaystackCache.set(row,{hero,text});
 return text;
}

export default {
 props: {
  data: Object,
  patch: {type: String, default: ''},
  query: {type: String, default: ''},
 },
 computed: {
  patches() {
   return this.data?.patchNotes?.patches || [];
  },
  selected() {
   return this.patches.find(p => p.patch === this.patch) || this.patches[0] || null;
  },
  championById() {
   return championIdMap(this.data?.champions);
  },
  needle() {
   return (this.query || '').trim().toLowerCase();
  },
  heroes() {
   if (!this.selected) return [];
   const overrides = this.data?.imageOverrides || {};
   const rows = [];
   for (let i = 0; i < (this.selected.champions || []).length; i++) {
    const row = this.selected.champions[i];
    const hero = this.championById.get(row.champion);
    if (this.needle && !rowHaystack(row, hero).includes(this.needle)) continue;
    let portrait = null;
    if (hero) {
     const cid = hero.id || (hero.key ? String(hero.key) : '');
     const fallback = hero.icon || championIcon(hero.key || hero.id);
     portrait = {
      src: overrides[`champion/${cid}`] || (hero.clientOnly && fallback ? fallback : `../data/images/champion/${cid}.png`),
      fallback: fallback || '',
      alt: hero.name || cid,
     };
    }
    rows.push({
     key: `${this.selected.patch}:hero:${row.champion}:${i}`,
     heroId: hero?.id || '',
     name: hero?.name || row.champion,
     portrait,
     row,
     isOfficialText: (row.changes || []).some(c => c.text !== undefined),
    });
   }
   return rows;
  },
  items() {
   if (!this.selected) return [];
   const rows = [];
   for (let i = 0; i < (this.selected.items || []).length; i++) {
    const row = this.selected.items[i];
    if (this.needle && !rowHaystack(row, null).includes(this.needle)) continue;
    rows.push({
     key: `${this.selected.patch}:item:${row.item}:${i}`,
     name: row.item,
     row,
     isOfficialText: (row.changes || []).some(c => c.text !== undefined),
    });
   }
   return rows;
  },
  systems() {
   if (!this.selected) return [];
   const rows = [];
   for (let i = 0; i < (this.selected.systems || []).length; i++) {
    const row = this.selected.systems[i];
    if (this.needle && !rowHaystack(row, null).includes(this.needle)) continue;
    rows.push({
     key: `${this.selected.patch}:system:${row.system}:${i}`,
     name: row.system,
     row,
     isOfficialText: (row.changes || []).some(c => c.text !== undefined),
    });
   }
   return rows;
  },
 },
 methods: {
  directionLabel(direction) {
   return patchDirectionLabel(direction);
  },
  formatDate(value) {
   return dateLabel(value);
  },
 },
};
</script>
