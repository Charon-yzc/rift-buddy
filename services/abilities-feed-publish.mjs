import fs from 'node:fs/promises';
import path from 'node:path';
import {createPrivateKey,createPublicKey,randomUUID,sign} from 'node:crypto';
import {gzip} from 'node:zlib';
import {promisify} from 'node:util';
import {atomicJSON} from './data.mjs';
import {DATA_FEED_KEYS,feedHash} from './data-feed.mjs';
import {ABILITIES_FEED_PATH,ABILITIES_FEED_MAX_MANIFEST,ABILITIES_FEED_MAX_PACKED,ABILITIES_FEED_MAX_RAW,abilitiesFeedRelease,verifyAbilitiesEnvelope} from './abilities-feed.mjs';
import {compareGenerationVersions} from './data-generation.mjs';
import {validAbilityReference} from '../src/core/abilities.mjs';

const zip=promisify(gzip);
export async function publishAbilitiesFeed({reference,data,publicRoot,keyFile,keyId='data-20261014',keys=DATA_FEED_KEYS,clock=()=>new Date().toISOString()}){
 const privateKey=createPrivateKey(await fs.readFile(keyFile));
 if(privateKey.asymmetricKeyType!=='ed25519'||!Object.hasOwn(keys,keyId)||!createPublicKey(privateKey).export({format:'der',type:'spki'}).equals(createPublicKey(keys[keyId]).export({format:'der',type:'spki'})))throw Error('Abilities signing key does not match the pinned Ed25519 key');
 if(!validAbilityReference(reference,data)||reference.version!==data.version||reference.patch!==data.patch)throw Error('Abilities reference does not match the current game');
 const {version,patch}=reference,champions=reference.champions.length;
 const raw=Buffer.from(JSON.stringify(reference));
 if(raw.length>ABILITIES_FEED_MAX_RAW)throw Error('Abilities payload exceeds the raw limit');
 const packed=await zip(raw);
 if(packed.length>ABILITIES_FEED_MAX_PACKED)throw Error('Abilities asset exceeds the packed limit');
 const sha256=feedHash(packed);
 const file={file:sha256+'.json.gz',sha256,bytes:packed.length,rawSha256:feedHash(raw),rawBytes:raw.length};
 const root=path.resolve(publicRoot),destination=path.join(root,ABILITIES_FEED_PATH.slice(1));
 const folder=path.dirname(destination),assets=path.join(folder,'assets');
 for(const dir of [root,path.dirname(folder),folder,assets]){
  await fs.mkdir(dir,{recursive:true,mode:0o755});
  if(!(await fs.lstat(dir)).isDirectory())throw Error('Invalid abilities publication directory');
  if(dir!==root)await fs.chmod(dir,0o755);
 }
 let prior;
 try{
  const stat=await fs.lstat(destination);
  if(!stat.isFile()||stat.size>ABILITIES_FEED_MAX_MANIFEST)throw Error('Invalid existing abilities manifest');
  prior=verifyAbilitiesEnvelope(JSON.parse(await fs.readFile(destination)),{keys});
 }catch(error){if(error.code!=='ENOENT')throw error;}
 if(prior&&compareGenerationVersions(version,prior.version)<0)throw Error('Abilities version downgrade refused');
 const publishedAt=clock(),sequence=Math.max(Date.parse(publishedAt),(prior?.sequence||0)+1);
 const manifest={schema:1,kind:'abilities',version,patch,champions,publishedAt,sequence,file};
 manifest.release=abilitiesFeedRelease(manifest);
 const payload=Buffer.from(JSON.stringify(manifest));
 const envelope={keyId,payload:payload.toString('base64'),signature:sign(null,payload,privateKey).toString('base64')};
 if(Buffer.byteLength(JSON.stringify(envelope))>ABILITIES_FEED_MAX_MANIFEST)throw Error('Abilities manifest exceeds its size limit');
 verifyAbilitiesEnvelope(envelope,{keys});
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
