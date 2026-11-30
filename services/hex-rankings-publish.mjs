import fs from 'node:fs/promises';
import path from 'node:path';
import {createPrivateKey,createPublicKey,sign} from 'node:crypto';
import {atomicJSON} from './data.mjs';
import {DATA_FEED_KEYS} from './data-feed.mjs';
import {HEX_RANKINGS_FEED_PATH,verifyHexRankingsEnvelope} from './hex-rankings-feed.mjs';
import {compareBuildPatches} from '../src/core/builds.mjs';
import {buildHexRankings} from '../src/core/hex-rankings.mjs';

export async function publishHexRankingsFeed({data,hexBuilds,publicRoot,keyFile,keyId='data-20261014',keys=DATA_FEED_KEYS,clock=()=>new Date().toISOString()}){
 const destination=path.join(publicRoot,HEX_RANKINGS_FEED_PATH.slice(1));
 let prior=null;
 try{prior=verifyHexRankingsEnvelope(JSON.parse(await fs.readFile(destination)),undefined,{keys});}
 catch(error){if(error.code!=='ENOENT')throw error;}
 const publishedAt=clock(),sequence=Math.max(Date.parse(publishedAt),(prior?.sequence||0)+1);
 const payload=buildHexRankings({game:data,hexBuilds,publishedAt,sequence});
 if(!payload)return {skipped:true,reason:'no-stats'};
 if(prior&&compareBuildPatches(payload.patch,prior.patch)<0)throw Error('拒绝海克斯榜单资料补丁回退');

 const privateKey=createPrivateKey(await fs.readFile(keyFile));
 if(privateKey.asymmetricKeyType!=='ed25519')throw Error('海克斯榜单资料签名密钥类型不正确');
 if(!Object.hasOwn(keys,keyId)||!createPublicKey(privateKey).export({format:'der',type:'spki'}).equals(createPublicKey(keys[keyId]).export({format:'der',type:'spki'})))throw Error('海克斯榜单资料签名密钥与固定公钥不一致');
 const bytes=Buffer.from(JSON.stringify(payload));
 const envelope={keyId,payload:bytes.toString('base64'),signature:sign(null,bytes,privateKey).toString('base64')};
 verifyHexRankingsEnvelope(envelope,data,{keys});

 const folder=path.dirname(destination);
 await fs.mkdir(folder,{recursive:true,mode:0o755});
 for(const dir of [path.dirname(folder),folder])await fs.chmod(dir,0o755);
 await atomicJSON(destination,envelope,{mode:0o644});
 return {patch:payload.patch,publishedAt,sequence,coverage:payload.coverage,champions:payload.champions.length,combos:payload.combos.length};
}
