import test from 'node:test';
import assert from 'node:assert/strict';
import {collectSnapshot,DD,CN} from '../services/data.mjs';

function mockDDragon(version='16.24.1'){
 const champions={};
 const sample=[
  {id:'Soraka',key:'16',name:'众星之子',title:'索拉卡'},
  {id:'Ahri',key:'103',name:'九尾妖狐',title:'阿狸'},
  {id:'Aphelios',key:'523',name:'残月之肃',title:'厄斐琉斯'},
 ];
 for(let i=0;i<155;i++){
  const row=sample[i]||{id:`Hero${i}`,key:String(1000+i),name:`称号${i}`,title:`英雄${i}`};
  champions[row.id]={
   id:row.id,key:row.key,name:row.name,title:row.title,
   tags:['Mage'],info:{attack:1,defense:1,magic:8,difficulty:4},
   stats:{hp:550,hpperlevel:95,mp:400,mpperlevel:25,movespeed:330,armor:22,armorperlevel:4.5,spellblock:30,spellblockperlevel:1.3,attackrange:550,hpregen:5.5,hpregenperlevel:0.6,mpregen:8,mpregenperlevel:0.8,crit:0,critperlevel:0,attackdamage:53,attackdamageperlevel:3,attackspeedperlevel:2,attackspeed:0.625},
   passive:{name:'被动',description:'被动说明'},
   spells:['Q','W','E','R'].map(k=>({id:`${row.id}${k}`,name:k,description:`${k}说明`,tooltip:`${k}说明`,maxrank:5,cooldown:[5],cost:[50],effect:[null,[10]]})),
   image:{full:`${row.id}.png`},
  };
 }
 const items={};
 for(let i=1001;i<1110;i++){
  items[String(i)]={name:`装备${i}`,description:'说明',tags:[],gold:{total:300,base:300,sell:210,purchasable:true},maps:{11:true,12:true},image:{full:`${i}.png`}};
 }
 const runes=Array.from({length:5},(_,t)=>({id:8000+t*100,key:`Tree${t}`,icon:`tree${t}.png`,name:`系${t}`,slots:Array.from({length:4},(_,s)=>({runes:[{id:8000+t*100+s+1,key:`R${t}${s}`,icon:`r${t}${s}.png`,name:`符文${t}${s}`}]}))}));
 const spells={SummonerFlash:{id:'SummonerFlash',key:'4',name:'闪现',image:{full:'SummonerFlash.png'}}};
 return {version,champions,items,runes,spells};
}

function makeReader(dd,{cnHandler}){
 const patch=dd.version.split('.').slice(0,2).join('.');
 const charPrefix=`https://raw.communitydragon.org/${patch}/game/data/characters/`;
 return async url=>{
  if(url===`${DD}/api/versions.json`)return [dd.version];
  if(url===`${DD}/cdn/${dd.version}/data/zh_CN/championFull.json`)return {data:dd.champions};
  if(url===`${DD}/cdn/${dd.version}/data/zh_CN/item.json`)return {data:dd.items};
  if(url===`${DD}/cdn/${dd.version}/data/zh_CN/runesReforged.json`)return dd.runes;
  if(url===`${DD}/cdn/${dd.version}/data/zh_CN/summoner.json`)return {data:dd.spells};
  if(url===`${CN}/heroList/hero_list.js`)return cnHandler();
  if(url.startsWith(charPrefix)&&url.endsWith('.bin.json')){
   const slug=url.slice(charPrefix.length).split('/')[0];
   const champ=Object.values(dd.champions).find(c=>c.id.toLowerCase()===slug);
   if(champ){
    return {
     [`Characters/${champ.id}/CharacterRecords/Root`]:{
      mCharacterName:champ.id,
      damagePerLevelModifiable:{baseValue:3},
      attackSpeedRatioModifiable:{baseValue:0.625},
      purchaseIdentities:['Ranged'],
     },
    };
   }
  }
  throw new Error('unmocked optional url: '+url);
 };
}

async function withImmediateTimeouts(fn){
 const real=globalThis.setTimeout;
 globalThis.setTimeout=(cb,...args)=>{queueMicrotask(()=>cb(...args));return 0;};
 try{return await fn();}finally{globalThis.setTimeout=real;}
}

test('collectSnapshot never inverts zh_CN champion name/title when hero_list.js fails',async()=>{
 const dd=mockDDragon('16.24.1');
 let cnCalls=0;
 const snapshot=await withImmediateTimeouts(()=>collectSnapshot(()=>{},null,{
  readJSON:makeReader(dd,{cnHandler:()=>{cnCalls++;throw new Error('transient timeout');}}),
  recheckVersion:true,
 }));
 assert.equal(cnCalls,2,'retries hero_list.js once before falling back');
 assert.equal(snapshot.cnVersion,null);
 const soraka=snapshot.champions.find(c=>c.id==='Soraka');
 const ahri=snapshot.champions.find(c=>c.id==='Ahri');
 const aphelios=snapshot.champions.find(c=>c.id==='Aphelios');
 assert.equal(soraka.name,'索拉卡');
 assert.equal(soraka.title,'众星之子');
 assert.equal(ahri.name,'阿狸');
 assert.equal(ahri.title,'九尾妖狐');
 assert.equal(aphelios.name,'厄斐琉斯');
 assert.equal(aphelios.title,'残月之肃');
});

test('collectSnapshot preserves previous Tencent keywords on transient outage and ignores corrupted cnVersion:null prior',async()=>{
 const dd=mockDDragon('16.24.1');
 const validPrior={
  version:'16.24.1',patch:'16.24',cnVersion:'16.24',
  champions:Object.values(dd.champions).map(c=>({
   id:c.id,name:c.title,title:c.name,
   keywords:c.id==='Soraka'?'众星之子,索拉卡,奶妈,xm':`${c.id},${c.title},${c.name}`,
  })),
 };
 const preserved=await withImmediateTimeouts(()=>collectSnapshot(()=>{},validPrior,{
  readJSON:makeReader(dd,{cnHandler:()=>{throw new Error('timeout');}}),
  recheckVersion:true,
 }));
 assert.equal(preserved.cnVersion,'16.24');
 const sorakaPreserved=preserved.champions.find(c=>c.id==='Soraka');
 assert.equal(sorakaPreserved.name,'索拉卡');
 assert.equal(sorakaPreserved.title,'众星之子');
 assert.match(sorakaPreserved.keywords,/奶妈/);

 const corruptedPrior={
  version:'16.24.1',patch:'16.24',cnVersion:null,
  champions:Object.values(dd.champions).map(c=>({id:c.id,name:c.name,title:c.title,keywords:`${c.id},${c.name},${c.title}`})),
 };
 const repaired=await withImmediateTimeouts(()=>collectSnapshot(()=>{},corruptedPrior,{
  readJSON:makeReader(dd,{cnHandler:()=>{throw new Error('timeout');}}),
  recheckVersion:true,
 }));
 const sorakaRepaired=repaired.champions.find(c=>c.id==='Soraka');
 assert.equal(sorakaRepaired.name,'索拉卡');
 assert.equal(sorakaRepaired.title,'众星之子');
});

test('collectSnapshot uses Tencent hero_list.js when retry succeeds',async()=>{
 const dd=mockDDragon('16.24.1');
 let attempts=0;
 const snapshot=await withImmediateTimeouts(()=>collectSnapshot(()=>{},null,{
  readJSON:makeReader(dd,{
   cnHandler:()=>{
    attempts++;
    if(attempts===1)throw new Error('first attempt blip');
    return {
     version:'16.24',
     hero:Object.values(dd.champions).map(c=>({
      alias:c.id,name:c.name,title:c.title,
      keywords:c.id==='Soraka'?'众星之子,索拉卡,星妈,奶妈':`${c.id},${c.title},${c.name}`,
     })),
    };
   },
  }),
  recheckVersion:true,
 }));
 assert.equal(attempts,2);
 assert.equal(snapshot.cnVersion,'16.24');
 const soraka=snapshot.champions.find(c=>c.id==='Soraka');
 assert.equal(soraka.name,'索拉卡');
 assert.equal(soraka.title,'众星之子');
 assert.match(soraka.keywords,/星妈,奶妈/);
});
