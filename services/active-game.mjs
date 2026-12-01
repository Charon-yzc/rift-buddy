import fs from 'node:fs/promises';
import path from 'node:path';
import {readValidatedSnapshot,selectNewestSnapshot} from './data.mjs';
import {createDataGenerationCache} from './data-generation-cache.mjs';
import {generationBaseIdentity,pureGameSnapshot} from './data-generation.mjs';
import {readManualBase} from './game-data-prepare.mjs';

// The privileged helper uses the same accepted/manual base as the UI, never a
// downloaded pending generation. A requested content identity also prevents a
// stale helper from silently validating a different generation for a write.
export function createAcceptedGameReader({root,fallbackRoot,keys,clock}={}){
 const bundleRoot=fallbackRoot&&path.resolve(fallbackRoot)!==path.resolve(root)?fallbackRoot:null;
 const files=[path.join(root,'data-generation.json'),path.join(root,'game.json')];
 if(bundleRoot)files.push(path.join(bundleRoot,'game.json'));
 let cached=null;
 return async function read(expected=null){
  if(expected!==null&&(typeof expected!=='string'||!/^[a-f0-9]{64}$/.test(expected)))throw Error('基础资料身份无效');
  const stats=await Promise.all(files.map(async file=>{
   try{const {mtimeMs,ctimeMs,size,ino}=await fs.stat(file);return `${mtimeMs}:${ctimeMs}:${size}:${ino}`;}
   catch(error){return error.code==='ENOENT'?'missing':null;}
  }));
  const fingerprint=stats.includes(null)?null:stats.join('|');
  if(fingerprint===null||cached?.fingerprint!==fingerprint||(expected&&expected!==cached.identity)){
   const manual=await readManualBase(root,{includeData:true});
   const {data:manualSnapshot,...manualBase}=manual??{};
   const bundledSnapshot=bundleRoot?(await readValidatedSnapshot(bundleRoot))?.data:undefined;
   let data=pureGameSnapshot(selectNewestSnapshot([manualSnapshot,bundledSnapshot]));
   const generation=await createDataGenerationCache({root,getData:()=>data,prepare:async bundle=>pureGameSnapshot(bundle.game),replace:next=>{data=next;},manualBase:manual?manualBase:null,...(keys?{keys}:{}),...(clock?{clock}:{})});
   // A temporarily unreadable file can leave a usable fallback. Retry that read
   // even when access recovers without changing the file's metadata.
   const [acceptedStat,manualStat,bundledStat]=stats;
   const complete=(acceptedStat==='missing'||generation.hasAccepted())
    &&(manualStat==='missing'||manualSnapshot!==undefined)
    &&(!bundleRoot||bundledStat==='missing'||bundledSnapshot!==undefined);
   cached={data,identity:generationBaseIdentity(data),fingerprint:complete?fingerprint:null};
  }
  const {data,identity:found}=cached;
  if(expected&&expected!==found)throw Error('基础资料已变化，请重新选择后再配置');
  return data;
 };
}
