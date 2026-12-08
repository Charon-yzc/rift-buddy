import nodeFs from 'node:fs/promises';
import {createRequire} from 'node:module';
import path from 'node:path';
import crypto from 'node:crypto';
import {INSTALL_MANIFEST,validateInstallManifest} from '../src/core/install-manifest.mjs';
// Electron's virtual filesystem reports an ASAR archive as a directory. Base
// verification must hash the physical installation, without changing noAsar globally.
const fs=process.versions.electron?createRequire(import.meta.url)('original-fs').promises:nodeFs;
const HASH_CONCURRENCY=4,HASH_BUFFER_BYTES=1024*1024;
export async function installedPayload(directory,version,{expectedHash,verifyFiles=false}={}){
 if(!directory)return null;
 try{
  const root=path.resolve(directory);if((await fs.lstat(root)).isSymbolicLink()||(await fs.lstat(path.join(root,INSTALL_MANIFEST))).isSymbolicLink())return null;
  const raw=await fs.readFile(path.join(root,INSTALL_MANIFEST),'utf8'),manifest=validateInstallManifest(JSON.parse(raw));
  const hash=crypto.createHash('sha256').update(raw).digest('hex');
  if(manifest.version!==version||expectedHash&&hash!==expectedHash)return null;
  if(verifyFiles){
   const checkedDirs=new Set([root]),targets=[];
   for(const row of manifest.files){
    const file=path.resolve(root,...row.name.split('/'));if(!file.startsWith(root+path.sep))return null;
    // Check the file and every ancestor; never follow a local link as update data.
    if((await fs.lstat(file)).isSymbolicLink())return null;
    let check=path.dirname(file);const unseen=[];
    while(check!==root&&!checkedDirs.has(check)){unseen.push(check);if((await fs.lstat(check)).isSymbolicLink())return null;check=path.dirname(check);}
    for(const dir of unseen)checkedDirs.add(dir);
    const stat=await fs.stat(file);if(!stat.isFile()||stat.size!==row.bytes)return null;
    targets.push({file,sha256:row.sha256});
   }
   let cursor=0,valid=true;
   await Promise.all(Array.from({length:Math.min(HASH_CONCURRENCY,targets.length)},async()=>{
    while(valid&&cursor<targets.length){
     const row=targets[cursor++];
     const digest=crypto.createHash('sha256'),handle=await fs.open(row.file,'r');
     try{for await(const chunk of handle.createReadStream({highWaterMark:HASH_BUFFER_BYTES})){if(!valid)break;digest.update(chunk);}}
     finally{await handle.close();}
     if(!valid||digest.digest('hex')!==row.sha256){valid=false;return;}
    }
   }));
   if(!valid)return null;
  }
  return {manifest,sha256:hash};
 }catch{return null;}
}
