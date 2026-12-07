import {championIcon} from './core/client-dictionary.mjs';
export const escape = v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const descriptionCache=new Map();
export const gameDescription=v=>{
 const raw=String(v??'');
 if(raw.length<=8000){const hit=descriptionCache.get(raw);if(hit!==undefined)return hit;}
 const cleaned=raw.replace(/<br\s*\/?>/gi,'\n').replace(/<\/?[a-zA-Z][\w:-]*(?:\s+[^<>]*)?>/g,'').replace(/@[^@]+@/g,'〔动态数值〕');
 if(raw.length<=8000){if(descriptionCache.size>=512)descriptionCache.delete(descriptionCache.keys().next().value);descriptionCache.set(raw,cleaned);}
 return cleaned;
};
const icons={
 user:'<circle cx="12" cy="8" r="3.5"/><path d="M5 21v-2a7 7 0 0 1 14 0v2"/>',
 folder:'<path d="M3 5h6l2 3h10v12H3V5Z"/>',
 ranking:'<path d="M4 20V12h4v8M10 20V4h4v16M16 20v-6h4v6M2 20h20"/>',
 team:'<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2m20 0v-2a4 4 0 0 0-3-3.87M16 3a4 4 0 0 1 0 8"/><circle cx="9" cy="7" r="4"/>',
 sword:'<path d="m14 5 5-3 3 3-3 5L8 21l-5-5L14 5ZM12 7l5 5M2 22l4-4M4 13l7 7"/>',
 feedback:'<path d="M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-6 4V6a2 2 0 0 1 2-2Z"/><path d="M7 9h10M7 13h7"/>',
 book:'<path d="M4 3h12a3 3 0 0 1 3 3v15H6a3 3 0 0 1-3-3V4a1 1 0 0 1 1-1ZM3 17h16M8 7h6M8 11h4"/>',
 hex:'<path d="m12 2 9 5v10l-9 5-9-5V7l9-5Zm0 5 4 5-4 5-4-5 4-5Z"/>',
 star:'<path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9L12 3Z"/>',
 settings:'<g transform="translate(12 12) scale(1.25) translate(-12 -10)"><path vector-effect="non-scaling-stroke" d="m9 3-1 3-3 1 1 3-1 3 3 1 1 3 3-1 3 1 1-3 3-1-1-3 1-3-3-1-1-3-3 1-3-1Z"/><circle vector-effect="non-scaling-stroke" cx="12" cy="10" r="3"/></g>',
 link:'<path d="m10 13 4-4m-6 7-2 2a4 4 0 0 1-6-6l4-4a4 4 0 0 1 6 0m4 0 2-2a4 4 0 0 1 6 6l-4 4a4 4 0 0 1-6 0" transform="translate(1 -1)"/>',
 refresh:'<path d="M20 7v5h-5M4 17v-5h5M6 7a7 7 0 0 1 12-1l2 6M4 12l2 6a7 7 0 0 0 12-1"/>',
 arrow:'<path d="M4 12h16m-6-6 6 6-6 6"/>',
 lock:'<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3M12 15v2"/>',
 unlock:'<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 7-2M12 15v2"/>',
 search:'<circle cx="10" cy="10" r="6"/><path d="m15 15 6 6"/>',
 close:'<path d="m6 6 12 12M6 18 18 6"/>',
 copy:'<rect x="8" y="8" width="12" height="13" rx="2"/><path d="M15 8V3H3v13h5"/>',
 check:'<path d="m5 12 4 4L19 6"/>',
 pin:'<path d="m8 3 8 0-1 6 3 4H6l3-4-1-6ZM12 13v8"/>',
 spark:'<path d="m12 3 2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5L12 3ZM20 2v4m-2-2h4"/>',
 play:'<path d="M8 5.5v13l10-6.5z"/>',
 chevron:'<path d="m8 4 8 8-8 8"/>',
 shield:'<path d="m12 3 8 3v6c0 5-8 9-8 9s-8-4-8-9V6l8-3Z"/><path d="m8 12 3 3 5-6"/>',
 trash:'<path d="M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7"/>',
 download:'<path d="M12 3v12m-5-5 5 5 5-5M5 17v4h14v-4"/>',
 upload:'<path d="M12 17V5m-5 5 5-5 5 5M5 17v4h14v-4"/>',
 panel:'<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16M6 12h6m-3-3 3 3-3 3"/>',
 live:'<circle cx="12" cy="12" r="2.6"/><path d="M8 8a5.7 5.7 0 0 0 0 8M16 8a5.7 5.7 0 0 1 0 8M5 5a10 10 0 0 0 0 14M19 5a10 10 0 0 1 0 14"/>',
 history:'<path d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1L3.5 8.5"/><path d="M3.5 3.5v5h5M12 7.5V12l3 2"/>',
 rune:'<circle cx="12" cy="12" r="8.5"/><path d="M12 5.5v13M8 9.5l4 3 4-3M8.5 15h7"/>',
 podium:'<path d="M9 21v-8h6v8M3 21v-5h6M15 21v-3h6v3M2 21h20"/><path d="m12 3 1.2 2.4 2.6.4-1.9 1.8.5 2.6-2.4-1.3-2.4 1.3.5-2.6-1.9-1.8 2.6-.4L12 3Z"/>',
 patch:'<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9.5 13h5M12 10.5v5M9.5 18h5"/>',
 database:'<ellipse cx="12" cy="5.5" rx="7.5" ry="2.8"/><path d="M4.5 5.5v13c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8v-13M4.5 12c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8"/>',
 collapse:'<path d="m11 17-5-5 5-5M18 17l-5-5 5-5"/>',
 uncollapse:'<path d="m13 17 5-5-5-5M6 17l5-5-5-5"/>',
};
export const icon=(name,cls='')=>`<svg class="icon ${cls}" viewBox="0 0 24 24" aria-hidden="true">${icons[name]||icons.spark}</svg>`;
// Client role geometry from CommunityDragon 16.20, rcp-fe-lol-champ-select/svg.
// Shape coordinates are unchanged; fills follow the surrounding UI color.
const roleIcons={
 top:"<path opacity=\"0.5\" fill-rule=\"evenodd\" d=\"M21,14H14v7h7V14Zm5-3V26L11.014,26l-4,4H30V7.016Z\" fill=\"currentColor\"/><polygon points=\"4 4 4.003 28.045 9 23 9 9 23 9 28.045 4.003 4 4\" fill=\"currentColor\"/>",
 jungle:"<path fill-rule=\"evenodd\" d=\"M25,3c-2.128,3.3-5.147,6.851-6.966,11.469A42.373,42.373,0,0,1,20,20a27.7,27.7,0,0,1,1-3C21,12.023,22.856,8.277,25,3ZM13,20c-1.488-4.487-4.76-6.966-9-9,3.868,3.136,4.422,7.52,5,12l3.743,3.312C14.215,27.917,16.527,30.451,17,31c4.555-9.445-3.366-20.8-8-28C11.67,9.573,13.717,13.342,13,20Zm8,5a15.271,15.271,0,0,1,0,2l4-4c0.578-4.48,1.132-8.864,5-12C24.712,13.537,22.134,18.854,21,25Z\" fill=\"currentColor\"/>",
 mid:"<path opacity=\"0.5\" fill-rule=\"evenodd\" d=\"M30,12.968l-4.008,4L26,26H17l-4,4H30ZM16.979,8L21,4H4V20.977L8,17,8,8h8.981Z\" fill=\"currentColor\"/><polygon points=\"25 4 4 25 4 30 9 30 30 9 30 4 25 4\" fill=\"currentColor\"/>",
 bottom:"<path opacity=\"0.5\" fill-rule=\"evenodd\" d=\"M13,20h7V13H13v7ZM4,4V26.984l3.955-4L8,8,22.986,8l4-4H4Z\" fill=\"currentColor\"/><polygon points=\"29.997 5.955 25 11 25 25 11 25 5.955 29.997 30 30 29.997 5.955\" fill=\"currentColor\"/>",
 support:"<path fill-rule=\"evenodd\" d=\"M26,13c3.535,0,8-4,8-4H23l-3,3,2,7,5-2-3-4h2ZM22,5L20.827,3H13.062L12,5l5,6Zm-5,9-1-1L13,28l4,3,4-3L18,13ZM11,9H0s4.465,4,8,4h2L7,17l5,2,2-7Z\" fill=\"currentColor\"/>",
};
export const roleIcon=(role,cls='')=>roleIcons[role]?`<svg class="icon role-icon ${escape(cls)}" viewBox="0 0 34 34" aria-hidden="true">${roleIcons[role]}</svg>`:'';
export const portrait=(c,cls='')=>{
 if(!c)return '<div class="empty-portrait">+</div>';
 const cid=c.id||(c.key?String(c.key):'');
 const fallback=c.icon||championIcon(c.key||c.id);
 return `<img class="portrait ${cls}" src="${escape(localAssets[`champion/${cid}`]||(c.clientOnly&&fallback?fallback:`../data/images/champion/${cid}.png`))}" ${fallback?`data-fallback="${escape(fallback)}"`:''} alt="${escape(c.name||cid)}" decoding="async" loading="lazy" />`;
};
export const rosterPortrait=(c,cls='')=>c?portrait(c,cls).replace('<img ','<img draggable="false" '):`<span class="empty-portrait roster-empty" aria-hidden="true">${icon('user')}</span>`;
let fallbackAssets=new Map(),localAssets={},remoteAssets=new Map();
export function prepareAssets(data){
 const dd='https://ddragon.leagueoflegends.com';
 const fallback=new Map([
  ...(data.clientDictionary?.items||[]).filter(item=>item.icon).map(item=>[`item/${item.id}`,item.icon]),
  ...Object.values(data.items).filter(i=>i.icon).map(i=>[`item/${i.id}`,i.icon]),
  ...data.augments.map(a=>[`augment/${a.id}`,a.icon]),
  ...(data.abilityReference?.champions||[]).flatMap(c=>c.abilities.map(a=>[`ability/${c.id}-${a.key}`,a.icon])),
  ...Object.entries(data.spells).map(([id,s])=>[`spell/${id}`,`${dd}/cdn/${data.version}/img/spell/${s.image.full}`]),
  ...data.runes.flatMap(t=>t.slots.flatMap(s=>s.runes.map(r=>[`rune/${r.id}`,`${dd}/cdn/img/${r.icon}`]))),
 ]);return {local:data.imageOverrides||{},fallback,remote:new Map((data.clientDictionary?.items||[]).filter(item=>item.icon&&!data.items[item.id]).map(item=>[`item/${item.id}`,item.icon]))};
}
export function installAssets(prepared){localAssets=prepared.local;fallbackAssets=prepared.fallback;remoteAssets=prepared.remote||new Map();}
export function configureAssets(data){installAssets(prepareAssets(data));}
const defaultAssetFallback=(kind,id)=>kind==='champion'?championIcon(id):'';
export const asset=(kind,id,alt='',cls='',tooltip=true)=>{const fallback=fallbackAssets.get(`${kind}/${id}`)||defaultAssetFallback(kind,id);return `<img class="${cls}" ${tooltip&&['item','rune','spell'].includes(kind)?`data-game-tooltip-kind="${kind}" data-game-tooltip-id="${escape(id)}"`:''} src="${escape(localAssets[`${kind}/${id}`]||remoteAssets.get(`${kind}/${id}`)||`../data/images/${kind}/${id}.png`)}" ${fallback?`data-fallback="${escape(fallback)}"`:''} alt="${escape(alt)}" decoding="async" loading="lazy" />`;};
export const button=(action,label,ico='',cls='',extra='')=>`<button type="button" class="btn ${cls}" data-action="${action}" ${extra}>${ico?icon(ico):''}${label}</button>`;
// Number#toLocaleString builds a new formatter on every call, and detail tables
// format thousands of values per render; reuse one formatter per precision.
const numberFormats=new Map();
export const formatNumber=(value,digits=3)=>{let format=numberFormats.get(digits);if(!format)numberFormats.set(digits,format=new Intl.NumberFormat('zh-CN',{maximumFractionDigits:digits}));return format.format(value);};
const dateFormatter=new Intl.DateTimeFormat('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit'});
export const dateLabel=v=>{if(!v)return '未知';const d=v instanceof Date?v:new Date(v);return Number.isFinite(d.getTime())?dateFormatter.format(d):'未知';};
const shortDateTimeFormatter=new Intl.DateTimeFormat('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'});
const shortDateTimeCache=new Map();
export const shortDateTimeLabel=(v,missing='时间未读取')=>{
 if(typeof v==='number'){
  if(!Number.isFinite(v))return missing;
  const hit=shortDateTimeCache.get(v);if(hit!==undefined)return hit;
  const d=new Date(v);if(Number.isNaN(d.getTime()))return missing;
  const out=shortDateTimeFormatter.format(d);
  if(shortDateTimeCache.size>=1024)shortDateTimeCache.delete(shortDateTimeCache.keys().next().value);
  shortDateTimeCache.set(v,out);return out;
 }
 if(!v)return missing;
 const d=v instanceof Date?v:new Date(v);
 return Number.isFinite(d.getTime())?shortDateTimeFormatter.format(d):missing;
};
