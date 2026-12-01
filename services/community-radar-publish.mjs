import fs from 'node:fs/promises';
import path from 'node:path';
import {createPrivateKey,createPublicKey,randomUUID,sign} from 'node:crypto';
import {gzip} from 'node:zlib';
import {promisify} from 'node:util';
import {atomicJSON} from './data.mjs';
import {DATA_FEED_KEYS,feedHash} from './data-feed.mjs';
import {COMMUNITY_RADAR_FEED_PATH,COMMUNITY_RADAR_MAX_MANIFEST,COMMUNITY_RADAR_MAX_PACKED,COMMUNITY_RADAR_MAX_RAW,communityRadarFeedRelease,verifyCommunityRadarEnvelope} from './community-radar-feed.mjs';
import {compareBuildPatches} from '../src/core/builds.mjs';
import {validateCommunityRadar} from '../src/core/community-radar.mjs';

const zip=promisify(gzip);
export async function publishCommunityRadarFeed({radar,data,publicRoot,keyFile,keyId='data-20261014',keys=DATA_FEED_KEYS,clock=()=>new Date().toISOString()}){
 if(radar?.schema!==1)throw Error('Community radar v1 feed requires a schema 1 payload');
 const privateKey=createPrivateKey(await fs.readFile(keyFile));
 if(privateKey.asymmetricKeyType!=='ed25519'||!Object.hasOwn(keys,keyId)||!createPublicKey(privateKey).export({format:'der',type:'spki'}).equals(createPublicKey(keys[keyId]).export({format:'der',type:'spki'})))throw Error('Community radar signing key does not match the pinned Ed25519 key');
 const {patch,plays,sourceCounts}=validateCommunityRadar(radar,data);
 const playsCount=plays.length;
 if(!playsCount)return {skipped:true,reason:'no-plays'};
 const root=path.resolve(publicRoot),destination=path.join(root,COMMUNITY_RADAR_FEED_PATH.slice(1));
 const folder=path.dirname(destination),assets=path.join(folder,'assets');
 for(const dir of [root,path.dirname(folder),folder,assets]){
  await fs.mkdir(dir,{recursive:true,mode:0o755});
  if(!(await fs.lstat(dir)).isDirectory())throw Error('Invalid community radar publication directory');
  if(dir!==root)await fs.chmod(dir,0o755);
 }
 let prior;
 try{
  const stat=await fs.lstat(destination);
  if(!stat.isFile()||stat.size>COMMUNITY_RADAR_MAX_MANIFEST)throw Error('Invalid existing community radar manifest');
  prior=verifyCommunityRadarEnvelope(JSON.parse(await fs.readFile(destination)),{keys});
 }catch(error){if(error.code!=='ENOENT')throw error;}
 if(prior&&compareBuildPatches(patch,prior.patch)<0)throw Error('Community radar patch downgrade refused');
 const publishedAt=clock(),sequence=Math.max(Date.parse(publishedAt),(prior?.sequence||0)+1);
 const raw=Buffer.from(JSON.stringify(radar));
 if(raw.length>COMMUNITY_RADAR_MAX_RAW)throw Error('Community radar payload exceeds raw limit');
 const packed=await zip(raw);
 if(packed.length>COMMUNITY_RADAR_MAX_PACKED)throw Error('Community radar asset exceeds packed limit');
 const sha256=feedHash(packed);
 const file={file:sha256+'.json.gz',sha256,bytes:packed.length,rawSha256:feedHash(raw),rawBytes:raw.length};
 const manifest={schema:1,kind:'community-radar',patch,publishedAt,sequence,playsCount,sourceCounts,file};
 manifest.release=communityRadarFeedRelease(manifest);
 const payload=Buffer.from(JSON.stringify(manifest));
 const envelope={keyId,payload:payload.toString('base64'),signature:sign(null,payload,privateKey).toString('base64')};
 if(Buffer.byteLength(JSON.stringify(envelope))>COMMUNITY_RADAR_MAX_MANIFEST)throw Error('Community radar manifest exceeds size limit');
 verifyCommunityRadarEnvelope(envelope,{keys});
 const temporary=path.join(assets,'.'+randomUUID()+'.pending');
 try{
  await fs.writeFile(temporary,packed,{flag:'wx',mode:0o644});
  await fs.chmod(temporary,0o644);
  await fs.rename(temporary,path.join(assets,file.file));
 }finally{await fs.unlink(temporary).catch(()=>{});}
 await atomicJSON(destination,envelope,{mode:0o644});
 // The caller holds the collection lock throughout publication and pruning.
 for(const entry of await fs.readdir(assets,{withFileTypes:true})){
  if(entry.isFile()&&entry.name!==file.file&&/^[a-f0-9]{64}\.json\.gz$/.test(entry.name))await fs.unlink(path.join(assets,entry.name));
 }
 return manifest;
}
