import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {normalizeAbilityReference} from '../scripts/ability-reference-normalize.mjs';
import {validAbilityReference} from '../src/core/abilities.mjs';

const defaultClock=()=>new Date().toISOString();
const dataDragon='https://ddragon.leagueoflegends.com/cdn';

async function readSource(url,fetcher,maxBytes){
 const response=await fetcher(url,{redirect:'error',signal:AbortSignal.timeout(25000)});
 if(!response.ok){
  await response.body?.cancel();
  throw Error(`${url}: ${response.status}`);
 }
 const reader=response.body.getReader(),chunks=[];
 let size=0;
 try{
  while(true){
   const {done,value}=await reader.read();
   if(done)break;
   size+=value.byteLength;
   if(size>maxBytes)throw Error('Source size limit');
   chunks.push(value);
  }
 }finally{
  await reader.cancel().catch(()=>{});
  reader.releaseLock();
 }
 return Buffer.concat(chunks);
}

async function collectByChampion(champions,collect){
 let cursor=0;
 await Promise.all(Array.from({length:4},async()=>{
  while(cursor<champions.length)await collect(champions[cursor++]);
 }));
}

function dataDragonAbilityRecord(detail,hero,game,cdn){
 const champion=detail?.data?.[hero.id];
 if(detail?.version!==game.version||!champion||Number(champion.key)!==hero.key||champion.id.toLowerCase()!==hero.id.toLowerCase()){
  throw Error(`Riot Data Dragon ability record mismatch for ${hero.id}`);
 }
 const icon=(kind,full)=>typeof full==='string'&&/^[\w.-]+\.png$/i.test(full)?`${cdn}/img/${kind}/${full}`:'';
 const text=v=>Array.isArray(v)?v.join('/'):String(v??'');
 return {
  version:game.patch,
  hero:{heroId:String(hero.key),alias:champion.id},
  spells:[
   {spellKey:'passive',name:champion.passive?.name||'',description:champion.passive?.description||'',range:'',cost:'',abilityIconPath:icon('passive',champion.passive?.image?.full)},
   ...['q','w','e','r'].map((spellKey,index)=>{
    const spell=champion.spells?.[index]||{};
    return {spellKey,name:spell.name||'',description:spell.description||'',range:text(spell.range??spell.rangeBurn),cost:text(spell.cost??spell.costBurn),abilityIconPath:icon('spell',spell.image?.full)};
   }),
  ],
 };
}

export async function collectAbilityReference({game,fetcher=fetch,cacheDir=null,clock=defaultClock}){
 const sources=[],warnings=[],records=new Map(),bins=new Map(),ddDetails=new Map();
 async function get(file,url,maxBytes=4_000_000,{track=true}={}){
  const filename=cacheDir&&path.join(cacheDir,file);
  let bytes=filename?await fs.readFile(filename).catch(error=>{
   if(error.code!=='ENOENT')throw error;
   return null;
  }):null;
  const downloaded=!bytes;
  if(downloaded)bytes=await readSource(url,fetcher,maxBytes);
  if(bytes.byteLength>maxBytes)throw Error('Source size limit');
  const raw=JSON.parse(bytes);
  if(downloaded&&filename){
   await fs.mkdir(path.dirname(filename),{recursive:true});
   await fs.writeFile(filename,bytes);
  }
  const source={url,sha256:createHash('sha256').update(bytes).digest('hex')};
  if(track)sources.push(source);
  return {raw,source};
 }

 const cdn=`${dataDragon}/${game.version}`;
 const {raw:overview}=await get('dd-overview.json',`${cdn}/data/zh_CN/champion.json`);
 let tencentLagStreak=0,tencentFallbackCount=0;
 const tencentLagVersions=new Set();
 const readDataDragonDetail=async hero=>{
  if(ddDetails.has(hero.id))return ddDetails.get(hero.id);
  const entry=await get(`dd-icons/${hero.id}.json`,`${cdn}/data/zh_CN/champion/${hero.id}.json`);
  ddDetails.set(hero.id,entry);
  return entry;
 };
 await collectByChampion(game.champions,async hero=>{
  let record=null;
  if(tencentLagStreak<3){
   const tencent=await get(`tencent-abilities/${hero.id}.json`,`https://game.gtimg.cn/images/lol/act/img/js/hero/${hero.key}.js`,4_000_000,{track:false});
   if(typeof tencent.raw?.version==='string'&&tencent.raw.version!==game.patch){
    tencentLagStreak++;
    tencentLagVersions.add(tencent.raw.version);
   }else{
    tencentLagStreak=0;
    sources.push(tencent.source);
    record=tencent;
   }
  }
  if(!record){
   const {raw:detail,source}=await readDataDragonDetail(hero);
   record={raw:dataDragonAbilityRecord(detail,hero,game,cdn),source};
   tencentFallbackCount++;
  }
  records.set(hero.id,record);
 });
 if(tencentFallbackCount>0){
  warnings.push({code:'TENCENT_VERSION_LAG',expected:game.patch,actual:[...tencentLagVersions].sort(),fallback:'ddragon',count:tencentFallbackCount});
 }
 await collectByChampion(game.champions,async({id})=>{
  const alias=id.toLowerCase();
  const {raw}=await get(`${id}-bin.json`,`https://raw.communitydragon.org/${game.patch}/game/data/characters/${alias}/${alias}.bin.json`);
  bins.set(id,raw);
 });

 const {raw}=await get('zh-cn-stringtable.json',`https://raw.communitydragon.org/${game.patch}/game/zh_cn/data/menu/en_us/lol.stringtable.json`,40_000_000);
 const dictionary=raw.entries,tooltipKey='spell_apheliosq_tooltip_2';
 const expectedBinding='ApheliosSeverumQ:TotalDamage';
 if(typeof dictionary[tooltipKey]!=='string'||!dictionary[tooltipKey].includes(expectedBinding)){
  warnings.push({code:'SEVERUM_TOOLTIP_BINDING',champion:'Aphelios',key:'Q',tooltipKey,expectedBinding});
 }
 const generatedAt=clock();
 let fetchedAt=generatedAt;
 if(cacheDir){
  const index=await fs.readFile(path.join(cacheDir,'tencent-abilities-index.json'),'utf8').then(JSON.parse).catch(()=>null);
  if(index?.patch===game.patch&&Number.isFinite(Date.parse(index.at)))fetchedAt=index.at;
 }
 const reference=normalizeAbilityReference(game,records,{overview,bins,sources,fetchedAt,dictionary,automated:true,warnings});
 reference.generatedAt=generatedAt;
 let autoFixedIcons=0;
 for(const hero of reference.champions){
  const broken=hero.abilities.filter(({icon})=>typeof icon!=='string'||!/^https:\/\/[^/?#]+/i.test(icon)||/\.jpe?g(?:[?#]|$)/i.test(icon));
  if(!broken.length)continue;
  const {raw:detail,source}=await readDataDragonDetail(hero);
  if(detail.version!==game.version)throw Error('Icon source version mismatch');
  const champion=detail.data[hero.id];
  for(const ability of broken){
   const index=hero.abilities.indexOf(ability);
   const icon=(index?champion.spells[index-1]:champion.passive)?.image?.full;
   if(typeof icon!=='string'||!/^[\w.-]+\.png$/i.test(icon))throw Error(`Invalid Riot icon for ${hero.id} ${ability.key}`);
   ability.icon=`${cdn}/img/${index?'spell':'passive'}/${icon}`;
   ability.iconSource=source;
   autoFixedIcons++;
  }
 }
 if(!validAbilityReference(reference,game))throw Error('Generated ability reference is incomplete');
 return {reference,warnings,autoFixedIcons};
}
