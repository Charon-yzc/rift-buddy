import fs from 'node:fs/promises';
import path from 'node:path';
import {createPrivateKey,createPublicKey,randomUUID,sign} from 'node:crypto';
import {gzip} from 'node:zlib';
import {promisify} from 'node:util';
import {atomicJSON} from './data.mjs';
import {DATA_FEED_KEYS,feedHash} from './data-feed.mjs';
import {EXTRA_BUILDS_FEED_PATH,EXTRA_BUILDS_V2_FEED_PATH,EXTRA_BUILDS_MAX_MANIFEST,EXTRA_BUILDS_MAX_PACKED,EXTRA_BUILDS_MAX_RAW,EXTRA_BUILDS_V2_MAX_PACKED,EXTRA_BUILDS_V2_MAX_RAW,extraBuildsFeedRelease,validateExtraBuildsEntries,verifyExtraBuildsEnvelope} from './extra-builds-feed.mjs';
import {compareBuildPatches} from '../src/core/builds.mjs';

const zip=promisify(gzip);
export async function publishExtraBuildsFeed({entries,scopes,data,publicRoot,keyFile,schema=1,keyId='data-20261014',keys=DATA_FEED_KEYS,clock=()=>new Date().toISOString()}){
 const privateKey=createPrivateKey(await fs.readFile(keyFile));
 if(privateKey.asymmetricKeyType!=='ed25519'||!Object.hasOwn(keys,keyId)||!createPublicKey(privateKey).export({format:'der',type:'spki'}).equals(createPublicKey(keys[keyId]).export({format:'der',type:'spki'})))throw Error('Extra builds signing key does not match the pinned Ed25519 key');
 if(![1,2].includes(schema))throw Error('Unsupported extra builds schema');
 const {patch}=data;
 const maxRaw=schema===2?EXTRA_BUILDS_V2_MAX_RAW:EXTRA_BUILDS_MAX_RAW;
 const maxPacked=schema===2?EXTRA_BUILDS_V2_MAX_PACKED:EXTRA_BUILDS_MAX_PACKED;
 const feedPath=schema===2?EXTRA_BUILDS_V2_FEED_PATH:EXTRA_BUILDS_FEED_PATH;
 validateExtraBuildsEntries(entries,{patch,scopes,schema},data);
 const raw=Buffer.from(JSON.stringify({schema:2,entries}));
 if(raw.length>maxRaw)throw Error('Extra builds payload exceeds the raw limit');
 const packed=await zip(raw);
 if(packed.length>maxPacked)throw Error('Extra builds asset exceeds the packed limit');
 const sha256=feedHash(packed);
 const file={file:sha256+'.json.gz',sha256,bytes:packed.length,rawSha256:feedHash(raw),rawBytes:raw.length};
 const root=path.resolve(publicRoot),destination=path.join(root,feedPath.slice(1));
 const folder=path.dirname(destination),assets=path.join(folder,'assets');
 for(const dir of [root,path.dirname(folder),folder,assets]){
  await fs.mkdir(dir,{recursive:true,mode:0o755});
  if(!(await fs.lstat(dir)).isDirectory())throw Error('Invalid extra builds publication directory');
  if(dir!==root)await fs.chmod(dir,0o755);
 }
 let prior;
 try{
  const stat=await fs.lstat(destination);
  if(!stat.isFile()||stat.size>EXTRA_BUILDS_MAX_MANIFEST)throw Error('Invalid existing extra builds manifest');
  prior=verifyExtraBuildsEnvelope(JSON.parse(await fs.readFile(destination)),{keys});
 }catch(error){if(error.code!=='ENOENT')throw error;}
 if(prior&&compareBuildPatches(patch,prior.patch)<0)throw Error('Extra builds patch downgrade refused');
 const publishedAt=clock(),sequence=Math.max(Date.parse(publishedAt),(prior?.sequence||0)+1);
 const manifest={schema,kind:'extra-builds',provider:'OP.GG',patch,publishedAt,sequence,scopes,file};
 manifest.release=extraBuildsFeedRelease(manifest);
 const payload=Buffer.from(JSON.stringify(manifest));
 const envelope={keyId,payload:payload.toString('base64'),signature:sign(null,payload,privateKey).toString('base64')};
 if(Buffer.byteLength(JSON.stringify(envelope))>EXTRA_BUILDS_MAX_MANIFEST)throw Error('Extra builds manifest exceeds its size limit');
 verifyExtraBuildsEnvelope(envelope,{keys});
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
