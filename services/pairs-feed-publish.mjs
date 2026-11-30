import fs from 'node:fs/promises';
import path from 'node:path';
import {createPrivateKey,createPublicKey,randomUUID,sign} from 'node:crypto';
import {gzip} from 'node:zlib';
import {promisify} from 'node:util';
import {atomicJSON} from './data.mjs';
import {DATA_FEED_KEYS,feedHash} from './data-feed.mjs';
import {PAIRS_FEED_PATH,PAIRS_FEED_MAX_MANIFEST,PAIRS_FEED_MAX_PACKED,PAIRS_FEED_MAX_RAW,pairsFeedRelease,verifyPairsEnvelope} from './pairs-feed.mjs';
import {compareBuildPatches} from '../src/core/builds.mjs';
import {validatePairStatistics} from '../src/core/pair-statistics.mjs';

const zip=promisify(gzip);
export async function publishPairsFeed({snapshot,coverage,data,publicRoot,keyFile,keyId='data-20261014',keys=DATA_FEED_KEYS,clock=()=>new Date().toISOString()}){
 const privateKey=createPrivateKey(await fs.readFile(keyFile));
 if(privateKey.asymmetricKeyType!=='ed25519'||!Object.hasOwn(keys,keyId)||!createPublicKey(privateKey).export({format:'der',type:'spki'}).equals(createPublicKey(keys[keyId]).export({format:'der',type:'spki'})))throw Error('Pair statistics signing key does not match the pinned Ed25519 key');
 const {patch,region,tier,entries}=validatePairStatistics(snapshot,data.champions);
 if(entries.length!==coverage?.collected)throw Error('Pair statistics coverage does not match the snapshot');
 const raw=Buffer.from(JSON.stringify(snapshot));
 if(raw.length>PAIRS_FEED_MAX_RAW)throw Error('Pair statistics payload exceeds the raw limit');
 const packed=await zip(raw);
 if(packed.length>PAIRS_FEED_MAX_PACKED)throw Error('Pair statistics asset exceeds the packed limit');
 const sha256=feedHash(packed);
 const file={file:sha256+'.json.gz',sha256,bytes:packed.length,rawSha256:feedHash(raw),rawBytes:raw.length};
 const root=path.resolve(publicRoot),destination=path.join(root,PAIRS_FEED_PATH.slice(1));
 const folder=path.dirname(destination),assets=path.join(folder,'assets');
 for(const dir of [root,path.dirname(folder),folder,assets]){
  await fs.mkdir(dir,{recursive:true,mode:0o755});
  if(!(await fs.lstat(dir)).isDirectory())throw Error('Invalid pair statistics publication directory');
  if(dir!==root)await fs.chmod(dir,0o755);
 }
 let prior;
 try{
  const stat=await fs.lstat(destination);
  if(!stat.isFile()||stat.size>PAIRS_FEED_MAX_MANIFEST)throw Error('Invalid existing pair statistics manifest');
  prior=verifyPairsEnvelope(JSON.parse(await fs.readFile(destination)),{keys});
 }catch(error){if(error.code!=='ENOENT')throw error;}
 if(prior&&compareBuildPatches(patch,prior.patch)<0)throw Error('Pair statistics patch downgrade refused');
 if(patch!==data.patch)throw Error('Pair statistics snapshot does not match the current patch');
 const publishedAt=clock(),sequence=Math.max(Date.parse(publishedAt),(prior?.sequence||0)+1);
 const manifest={schema:1,kind:'pair-statistics',provider:'OP.GG',region,tier,patch,publishedAt,sequence,coverage,file};
 manifest.release=pairsFeedRelease(manifest);
 const payload=Buffer.from(JSON.stringify(manifest));
 const envelope={keyId,payload:payload.toString('base64'),signature:sign(null,payload,privateKey).toString('base64')};
 if(Buffer.byteLength(JSON.stringify(envelope))>PAIRS_FEED_MAX_MANIFEST)throw Error('Pair statistics manifest exceeds its size limit');
 verifyPairsEnvelope(envelope,{keys});
 const temporary=path.join(assets,'.'+randomUUID()+'.pending');
 try{
  await fs.writeFile(temporary,packed,{flag:'wx',mode:0o644});
  await fs.chmod(temporary,0o644);
  await fs.rename(temporary,path.join(assets,file.file));
 }finally{await fs.unlink(temporary).catch(()=>{});}
 await atomicJSON(destination,envelope,{mode:0o644});
 // The service holds collect.lock throughout publication and pruning.
 for(const entry of await fs.readdir(assets,{withFileTypes:true})){
  if(entry.isFile()&&entry.name!==file.file&&/^[a-f0-9]{64}\.json\.gz$/.test(entry.name))await fs.unlink(path.join(assets,entry.name));
 }
 return manifest;
}
