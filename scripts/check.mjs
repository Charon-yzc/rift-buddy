import fs from 'node:fs/promises';
import os from 'node:os';
import './build-renderer.mjs';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {getBuild,validReference,validHexReference} from '../src/core/builds.mjs';
import {profile} from '../src/core/rules.mjs';
import {LOADOUTS} from '../src/core/loadouts.mjs';
import {BUNDLED_CATALOG,validateCatalog} from '../src/core/catalog.mjs';
import {purchasePlan} from '../src/core/purchase.mjs';
import {SITUATION_ITEMS} from '../src/core/live-situation.mjs';
import {hasCurrentCombatStats} from '../services/champion-stats.mjs';
import {validatePairStatistics} from '../src/core/pair-statistics.mjs';
import {validRankingReference} from '../src/core/rankings.mjs';
import {validPatchNotes} from '../src/core/patch-notes.mjs';
import {validAbilityReference} from '../src/core/abilities.mjs';
import {DEFAULT_BUILD_SOURCE,projectBuildSources} from '../src/core/build-source.mjs';
const execFileAsync=promisify(execFile);
const root=path.resolve('.');const errors=[];
// Follow the same local stylesheet links and imports that the packaged renderers load.
const rendererDir=path.join(root,'src');
const stylesheets=new Set();
function addStylesheet(from,href){
 const target=path.resolve(path.dirname(from),href),relative=path.relative(root,target);
 if(/^(?:[a-z][\w+.-]*:|[/\\])/i.test(href)||relative.startsWith('..'+path.sep)||path.isAbsolute(relative)){
  errors.push(`Non-local stylesheet in ${path.relative(root,from)}: ${href}`);
 }else stylesheets.add(target);
}
for(const name of (await fs.readdir(rendererDir)).filter(name=>name.endsWith('.html'))){
 const file=path.join(rendererDir,name),html=await fs.readFile(file,'utf8');
 for(const [tag] of html.matchAll(/<link\b[^>]*>/gi)){
  if(/\brel=["']stylesheet["']/i.test(tag))addStylesheet(file,tag.match(/\bhref=["']([^"']+)["']/i)?.[1]||'');
 }
}
for(const file of stylesheets){
 try{
  const css=await fs.readFile(file,'utf8');
  for(const [,href] of css.matchAll(/@import\s+(?:url\(\s*)?["']?([^\s"');]+)\b/gi))addStylesheet(file,href);
 }catch{errors.push(`Unreadable stylesheet: ${path.relative(root,file)}`);}
}
async function collectJsFiles(folder,out=[]){
 for(const item of await fs.readdir(folder,{withFileTypes:true})){
  const file=path.join(folder,item.name);
  if(item.isDirectory()){if(!item.name.startsWith('.')&&item.name!=='node_modules')await collectJsFiles(file,out);}
  else if(/\.(mjs|cjs|js)$/.test(file))out.push(file);
 }
 return out;
}
async function runPool(items,limit,worker){
 let index=0;
 await Promise.all(Array.from({length:Math.min(limit,items.length)},async()=>{
  while(index<items.length){const current=index++;await worker(items[current]);}
 }));
}
const jsFiles=[];
for(const folder of ['src','electron','services','tests','relay','scripts'])await collectJsFiles(folder,jsFiles);
jsFiles.sort();
let checked=0;
const syntaxConcurrency=Math.min(16,Math.max(4,os.availableParallelism()));
const syntaxErrors=[];
async function verifyWithNodeCheck(files){
 await runPool(files,syntaxConcurrency,async file=>{
  try{
   await execFileAsync(process.execPath,['--check',file],{maxBuffer:1024*1024});
   checked++;
  }catch(e){
   syntaxErrors.push(`${path.relative(root,file)}: ${e.stderr||e.message}`);
  }
 });
}
const fastV8Checker=`
const fs=require('node:fs'),vm=require('node:vm');
const files=JSON.parse(fs.readFileSync(0,'utf8'));
const failed=[];
for(const file of files){
 let code=fs.readFileSync(file,'utf8');
 if(code.charCodeAt(0)===0xFEFF)code=code.slice(1);
 if(code.startsWith('#!'))code='//'+code;
 try{
  if(file.endsWith('.cjs'))vm.compileFunction(code,['exports','require','module','__filename','__dirname'],{filename:file});
  else new vm.SourceTextModule(code,{identifier:file});
 }catch{
  failed.push(file);
 }
}
process.stdout.write(JSON.stringify({checked:files.length-failed.length,failed}));
`;
let fastResult=null;
try{
 const {stdout}=await new Promise((resolve,reject)=>{
  const child=execFile(process.execPath,['--experimental-vm-modules','--no-warnings','-e',fastV8Checker],{maxBuffer:4*1024*1024},(err,out,errOut)=>{
   if(err)reject(Object.assign(err,{stderr:errOut}));else resolve({stdout:out});
  });
  child.stdin?.on('error',()=>{});
  child.stdin.end(JSON.stringify(jsFiles));
 });
 fastResult=JSON.parse(stdout);
}catch{
 fastResult=null;
}
if(fastResult&&Number.isInteger(fastResult.checked)&&Array.isArray(fastResult.failed)&&fastResult.checked+fastResult.failed.length===jsFiles.length){
 checked+=fastResult.checked;
 if(fastResult.failed.length)await verifyWithNodeCheck(fastResult.failed);
}else{
 await verifyWithNodeCheck(jsFiles);
}
syntaxErrors.sort();
errors.push(...syntaxErrors);
const data=JSON.parse(await fs.readFile('data/game.json','utf8'));
const rankingData=JSON.parse(await fs.readFile('data/rankings.json','utf8'));
if(Object.keys(rankingData.entries||{}).length!==6||Object.values(rankingData.entries).some(ref=>!validRankingReference(ref,data)))errors.push('Invalid bundled five-role rankings');
if(!validPatchNotes(JSON.parse(await fs.readFile('data/patch-notes.json','utf8')),data))errors.push('Invalid bundled patch changes');
const abilities=JSON.parse(await fs.readFile('data/abilities.json','utf8'));
if(!validAbilityReference(abilities,data))errors.push('Invalid or outdated bundled champion ability reference');
validatePairStatistics(JSON.parse(await fs.readFile('data/pair-statistics.json','utf8')),data.champions);
for(const champion of data.champions)if(!hasCurrentCombatStats(champion,data.patch))errors.push(`Missing current-patch champion combat stats: ${champion.id}`);
validateCatalog(BUNDLED_CATALOG,data);
data.buildSources=JSON.parse(await fs.readFile('data/builds.json','utf8')).entries;
data.builds=projectBuildSources(data.buildSources,DEFAULT_BUILD_SOURCE,data.patch);
data.hexBuilds=JSON.parse(await fs.readFile('data/hex-builds.json','utf8')).entries;
for(const [key,ref] of Object.entries(data.buildSources)){const c=data.champions.find(c=>c.id===ref.champion);if(!c||!validReference(ref,c,ref.role,data,{allowOlder:true}))errors.push(`Invalid source reference: ${key}`);}
for(const [key,ref] of Object.entries(data.hexBuilds)){const c=data.champions.find(c=>c.id===key);if(!c||!validHexReference(ref,c,data,{allowOlder:true}))errors.push(`Invalid Hex source reference: ${key}`);}
const spellsFile=JSON.parse(await fs.readFile('data/spells.json','utf8'));
if(spellsFile.version!==data.version)errors.push(`Spells data ${spellsFile.version} does not match game data ${data.version}; rerun the spell enrichment.`);
data.spellbook=spellsFile.champions||{};
const assets=new Set(data.champions.map(c=>`champion/${c.id}.png`));
for(const hero of abilities.champions)for(const a of hero.abilities)assets.add(`ability/${hero.id}-${a.key}.png`);
for(const id of SITUATION_ITEMS)assets.add(`item/${id}.png`);
for(const config of LOADOUTS)for(const id of config.champions)for(const role of config.roles){
 const c=data.champions.find(c=>c.id===id);if(!c){errors.push(`Missing loadout champion: ${id}`);continue;}
 const build=getBuild(c,role,data,{loadoutId:config.id});if(build.missing.length)errors.push(`Unavailable loadout items: ${config.id}`);
 for(const item of [...build.items,...build.start,...build.early]){assets.add(`item/${item.id}.png`);if(item.purchaseBase)assets.add(`item/${item.purchaseBase.id}.png`);}
 for(const plan of purchasePlan(build.items,data.items))for(const component of [...plan.components,...plan.choices])assets.add(`item/${component.id}.png`);
 for(const spell of build.summoners)assets.add(`spell/${spell}.png`);
}
for(const c of data.champions)for(const mode of ['rift','hex'])for(const role of mode==='hex'?[profile(c).roles[0]]:profile(c).roles)for(let coreIndex=0;coreIndex<(mode==='hex'?3:data.builds[`${c.id}:${role}`]?.core.length||1);coreIndex++){
 const build=getBuild(c,role,data,{mode,coreIndex});
 for(const item of [...build.items,...build.start,...build.early]){assets.add(`item/${item.id}.png`);if(item.purchaseBase)assets.add(`item/${item.purchaseBase.id}.png`);}
 for(const plan of purchasePlan(build.items,data.items))for(const component of [...plan.components,...plan.choices])assets.add(`item/${component.id}.png`);
 for(const id of build.summoners)assets.add(`spell/${id}.png`);
}
for(const [id,role] of [['Ahri','mid'],['Vi','jungle'],['Lulu','support'],['Malphite','top'],['Cassiopeia','mid']]){const c=data.champions.find(c=>c.id===id);const b=getBuild(c,role,data,{conditions:['ap','ad','control','heal','burst']});for(const item of [...b.items,...b.early,...b.granted])assets.add('item/'+item.id+'.png');}
for(const tree of data.runes)for(const slot of tree.slots)for(const rune of slot.runes)assets.add(`rune/${rune.id}.png`);
for(const a of data.augments){assets.add(`augment/${a.id}.png`);if(!a.description)errors.push(`Missing augment text: ${a.name}`);if(/@[^@]+@|<[^>]+>/.test(a.description))errors.push(`Unrendered augment text: ${a.name}`);}
const assetErrors=[];
await runPool([...assets],32,async name=>{try{const stat=await fs.stat(path.join('data/images',name));if(stat.size<100)assetErrors.push(`Empty asset: ${name}`);}catch{assetErrors.push(`Missing asset: ${name}`);}});
assetErrors.sort();
errors.push(...assetErrors);
console.log(`Checked ${checked} JavaScript files, ${stylesheets.size} local stylesheets, ${data.champions.length} champions, ${Object.keys(data.builds).length} role builds, ${Object.keys(data.hexBuilds).length} Hex builds, ${assets.size} referenced images.`);
if(errors.length){console.error(errors.join('\n'));process.exitCode=1;}else console.log('All checks passed.');
