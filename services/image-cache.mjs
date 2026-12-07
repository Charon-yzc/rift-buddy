import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {pathToFileURL} from 'node:url';

const keyPattern=/^(champion|item|rune|spell|augment|ability)\/[A-Za-z0-9_-]+$/;
const imageKinds=['champion','item','rune','spell','augment','ability'];
const imageHosts=new Set(['ddragon.leagueoflegends.com','raw.communitydragon.org','game.gtimg.cn']);
const pngSignature=Buffer.from([137,80,78,71,13,10,26,10]);
export function imageEntries(data,{forOfflineBundle=false}={}){
 const dd='https://ddragon.leagueoflegends.com';
 return [
  ...data.champions.map(c=>[`champion/${c.id}`,c.icon]),
  ...(data.abilityReference?.champions||[]).flatMap(c=>c.abilities.map(a=>[`ability/${c.id}-${a.key}`,a.icon])),
  ...Object.values(data.items).filter(i=>forOfflineBundle||i.maps?.['11']||i.maps?.['12']).map(i=>[`item/${i.id}`,i.icon]),
  ...data.augments.map(a=>[`augment/${a.id}`,a.icon]),
  ...Object.entries(data.spells).map(([id,s])=>[`spell/${id}`,`${dd}/cdn/${data.version}/img/spell/${s.image.full}`]),
  ...data.runes.flatMap(t=>[
   ...(forOfflineBundle?[[`rune/${t.id}`,`${dd}/cdn/img/${t.icon}`]]:[]),
   ...t.slots.flatMap(s=>s.runes.map(r=>[`rune/${r.id}`,`${dd}/cdn/img/${r.icon}`])),
  ]),
 ].filter(([key,url])=>keyPattern.test(key)&&typeof url==='string');
}
const diskKey=key=>process.platform==='win32'?key.toLowerCase():key;
async function scanExistingPngs(baseDir,kinds){
 const found=new Set(),unreadableKinds=new Set();
 const scan={found,unreadableKinds};
 // A new generation often has no image directories yet. One listing also
 // avoids opening each absent kind in a partially populated local cache.
 let present;
 try{
  const names=await fs.readdir(baseDir);
  if(!names.length)return scan;
  present=new Set();
  for(const name of names){const kind=diskKey(name);if(imageKinds.includes(kind))present.add(kind);}
 }
 catch(error){if(error.code==='ENOENT'||error.code==='ENOTDIR')return scan;}
 await Promise.all(Array.from(kinds,async kind=>{
  if(present&&!present.has(diskKey(kind)))return;
  let files;
  try{files=await fs.readdir(path.join(baseDir,kind),{withFileTypes:true});}
  catch(error){
   if(error.code==='EACCES'||error.code==='EPERM')unreadableKinds.add(kind);
   return;
  }
  for(const file of files){
   if((file.isFile()||file.isSymbolicLink())&&/\.png$/i.test(file.name))found.add(diskKey(kind+'/'+file.name.slice(0,-4)));
  }
 }));
 return scan;
}
async function mapConcurrent(values,limit,task){
 let cursor=0;const workers=Array.from({length:Math.min(limit,values.length)},async()=>{while(cursor<values.length)await task(values[cursor++]);});
 await Promise.all(workers);
}
async function validImageKeys(baseDir,{found,unreadableKinds},entries,allowed,minBytes=101){
 const valid=new Set();
 if(!found.size&&!unreadableKinds.size)return valid;
 const keys=new Set();
 for(const [key] of entries){
  if(allowed&&!allowed.has(key))continue;
  if(found.has(diskKey(key))||unreadableKinds.size&&unreadableKinds.has(key.slice(0,key.indexOf('/'))))keys.add(key);
 }
 await mapConcurrent([...keys],32,async key=>{
  try{const stat=await fs.stat(path.join(baseDir,key+'.png'));if(stat.isFile()&&stat.size>=minBytes)valid.add(key);}catch{}
 });
 return valid;
}
function overridesFor(root,keys){
 const overrides={};
 for(const key of keys)overrides[key]=pathToFileURL(path.join(root,key+'.png')).href;
 return overrides;
}
export async function loadImageOverrides(root,data){
 const scan=await scanExistingPngs(root,imageKinds);
 if(!scan.found.size&&!scan.unreadableKinds.size)return {};
 return overridesFor(root,await validImageKeys(root,scan,imageEntries(data)));
}
export async function cacheMissingImages({root,bundleRoot,data,progress=()=>{},fetchImage=fetch,budgetMs=60000,bundledKeys=null,forOfflineBundle=false}){
 const entries=imageEntries(data,{forOfflineBundle}),kinds=new Set(entries.map(([key])=>key.split('/',1)[0]));
 const minBytes=forOfflineBundle?100:101;
 const scan=async(dir,allowed)=>validImageKeys(dir,await scanExistingPngs(dir,kinds),entries,allowed,minBytes);
 const sameRoot=bundleRoot&&path.resolve(root)===path.resolve(bundleRoot);
 const [cached,bundled]=await Promise.all([scan(root),sameRoot||bundledKeys?.size===0?new Set():scan(bundleRoot,bundledKeys)]);
 const jobs=[];
 let failed=0;
 for(const [key,url] of entries){
  if(cached.has(key)||bundled.has(key))continue;
  const parsed=URL.parse(url);
  if(parsed?.protocol!=='https:'||!imageHosts.has(parsed.hostname)){
   if(forOfflineBundle)failed++;
   continue;
  }
  jobs.push({key,url});
 }
 const total=jobs.length+failed,deadline=Date.now()+budgetMs;
 let index=0,saved=0;
 if(jobs.length)progress(`正在缓存 ${jobs.length} 张新增资料图片`);
 await Promise.all(Array.from({length:4},async()=>{
  while(index<jobs.length&&Date.now()<deadline){
   const {key,url}=jobs[index++];
   const filename=path.join(root,`${key}.png`),temporary=`${filename}.${crypto.randomBytes(6).toString('hex')}.tmp`;
   try{
    const response=await fetchImage(url,{signal:AbortSignal.timeout(Math.max(1,Math.min(8000,deadline-Date.now())))});
    if(!response.ok||Number(response.headers.get('content-length'))>2_000_000)throw Error('图片不可用');
    const reader=response.body.getReader(),chunks=[];let size=0;
    while(true){const chunk=await reader.read();if(chunk.done)break;size+=chunk.value.byteLength;if(size>2_000_000){await reader.cancel();throw Error('图片过大');}chunks.push(chunk.value);}
    const bytes=Buffer.concat(chunks);
    if(bytes.length<minBytes||!bytes.subarray(0,8).equals(pngSignature))throw Error('图片格式不匹配');
    await fs.mkdir(path.dirname(filename),{recursive:true});await fs.writeFile(temporary,bytes);await fs.rename(temporary,filename);saved++;
   }catch{failed++;await fs.unlink(temporary).catch(()=>{});}
  }
 }));
 // Downloads can outlive another writer's changes to this generation.
 const overrides=overridesFor(root,index?await scan(root):cached);
 return {saved,failed:failed+jobs.length-index,total,overrides};
}
