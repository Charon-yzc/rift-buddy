import fs from 'node:fs/promises';
import path from 'node:path';
import {createPrivateKey,createPublicKey,randomUUID,sign} from 'node:crypto';
import {gzip} from 'node:zlib';
import {promisify} from 'node:util';
import {atomicJSON} from './data.mjs';
import {DATA_FEED_KEYS,feedHash} from './data-feed.mjs';
import {HEX_ITEMS_FEED_PATH,HEX_ITEMS_MAX_MANIFEST,HEX_ITEMS_MAX_PACKED,HEX_ITEMS_MAX_RAW,hexItemsFeedRelease,validHexItemStatsEntry,validateHexItemsPayload,verifyHexItemsEnvelope} from './hex-items-feed.mjs';
import {compareBuildPatches} from '../src/core/builds.mjs';

const zip=promisify(gzip);
export async function publishHexItemsFeed({champions:entries,data,publicRoot,keyFile,keyId='data-20261014',keys=DATA_FEED_KEYS,clock=()=>new Date().toISOString()}){
 const privateKey=createPrivateKey(await fs.readFile(keyFile));
 if(privateKey.asymmetricKeyType!=='ed25519'||!Object.hasOwn(keys,keyId)||!createPublicKey(privateKey).export({format:'der',type:'spki'}).equals(createPublicKey(keys[keyId]).export({format:'der',type:'spki'})))throw Error('Hex items signing key does not match the pinned Ed25519 key');
 const {patch}=data;
 const filtered={};
 for(const hero of data.champions){
  const entry=entries?.[hero.id];
  if(validHexItemStatsEntry(entry,hero.id,patch))filtered[hero.id]=entry;
 }
 const heroesWithStats=Object.keys(filtered).length;
 if(!heroesWithStats)return {skipped:true,reason:'no-stats'};
 const root=path.resolve(publicRoot),destination=path.join(root,HEX_ITEMS_FEED_PATH.slice(1));
 const folder=path.dirname(destination),assets=path.join(folder,'assets');
 for(const dir of [root,path.dirname(folder),folder,assets]){
  await fs.mkdir(dir,{recursive:true,mode:0o755});
  if(!(await fs.lstat(dir)).isDirectory())throw Error('Invalid hex items publication directory');
  if(dir!==root)await fs.chmod(dir,0o755);
 }
 let prior;
 try{
  const stat=await fs.lstat(destination);
  if(!stat.isFile()||stat.size>HEX_ITEMS_MAX_MANIFEST)throw Error('Invalid existing hex items manifest');
  prior=verifyHexItemsEnvelope(JSON.parse(await fs.readFile(destination)),{keys});
 }catch(error){if(error.code!=='ENOENT')throw error;}
 if(prior&&compareBuildPatches(patch,prior.patch)<0)throw Error('Hex items patch downgrade refused');
 const publishedAt=clock(),sequence=Math.max(Date.parse(publishedAt),(prior?.sequence||0)+1);
 const body=validateHexItemsPayload({schema:1,kind:'hex-items',provider:'Mayhem:Meta',patch,publishedAt,champions:filtered},data);
 const raw=Buffer.from(JSON.stringify(body));
 if(raw.length>HEX_ITEMS_MAX_RAW)throw Error('Hex items payload exceeds raw limit');
 const packed=await zip(raw);
 if(packed.length>HEX_ITEMS_MAX_PACKED)throw Error('Hex items asset exceeds packed limit');
 const sha256=feedHash(packed);
 const file={file:sha256+'.json.gz',sha256,bytes:packed.length,rawSha256:feedHash(raw),rawBytes:raw.length};
 const manifest={schema:1,kind:'hex-items',provider:'Mayhem:Meta',patch,publishedAt,sequence,heroesWithStats,totalHeroes:data.champions.length,file};
 manifest.release=hexItemsFeedRelease(manifest);
 const payload=Buffer.from(JSON.stringify(manifest));
 const envelope={keyId,payload:payload.toString('base64'),signature:sign(null,payload,privateKey).toString('base64')};
 if(Buffer.byteLength(JSON.stringify(envelope))>HEX_ITEMS_MAX_MANIFEST)throw Error('Hex items manifest exceeds size limit');
 verifyHexItemsEnvelope(envelope,{keys});
 const temporary=path.join(assets,'.'+randomUUID()+'.pending');
 try{
  await fs.writeFile(temporary,packed,{flag:'wx',mode:0o644});
  await fs.chmod(temporary,0o644);
  await fs.rename(temporary,path.join(assets,file.file));
 }finally{await fs.unlink(temporary).catch(()=>{});}
 await atomicJSON(destination,envelope,{mode:0o644});
 for(const entry of await fs.readdir(assets,{withFileTypes:true})){
  if(entry.isFile()&&entry.name!==file.file&&/^[a-f0-9]{64}\.json\.gz$/.test(entry.name))await fs.unlink(path.join(assets,entry.name));
 }
 return manifest;
}
