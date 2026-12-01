import path from 'node:path';
import {parseArgs} from 'node:util';
import {DATA_FEED_KEYS} from '../services/data-feed.mjs';
import {publishServerData} from '../services/server-data-publish.mjs';
try{
 const {values}=parseArgs({options:{root:{type:'string'},'public-root':{type:'string'},key:{type:'string'},'key-id':{type:'string',default:'data-20261014'},'legacy-only':{type:'boolean'}}});
 const {root,'public-root':publicRoot,key:keyFile,'key-id':keyId}=values;
 if(!root||!publicRoot||!keyFile||path.resolve(root)===path.resolve(publicRoot)||path.resolve(keyFile).startsWith(path.resolve(publicRoot)+path.sep))throw Error('指定独立的 --root、--public-root 和非公开的 --key 文件');
 if(!Object.hasOwn(DATA_FEED_KEYS,keyId))throw Error('未知的资料签名密钥标识');
 const result=await publishServerData({root,publicRoot,keyFile,keyId,expectedPublicKey:DATA_FEED_KEYS[keyId],generations:!values['legacy-only']});
 console.log(JSON.stringify({changed:result.changed,patch:result.manifest.patch,release:result.manifest.release,sequence:result.manifest.sequence,...(result.generation?{generation:{changed:result.generation.changed,refreshed:result.generation.refreshed,version:result.generation.manifest.version,release:result.generation.manifest.release,sequence:result.generation.manifest.sequence}}:{})}));
}catch(error){console.error(error.message);process.exitCode=1;}
