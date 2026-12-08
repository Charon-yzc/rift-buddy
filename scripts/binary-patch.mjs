import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {payloadPath,validateInstallManifest} from '../src/core/install-manifest.mjs';
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const minChunk=4096,maxChunk=65536;
const maxDescriptorBytes=32*1024*1024;
// Content-dependent boundaries resynchronize after insertions in app.asar.
// SHA-256, rather than the boundary hash, decides whether bytes can be reused.
const gear=Uint32Array.from({length:256},(_,i)=>{let n=(i+1)*0x9e3779b1;n=Math.imul(n^(n>>>16),0x85ebca6b);return (n^(n>>>13))>>>0;});

function forEachChunk(bytes,visit){
 let start=0,hash=0;
 const len=bytes.length;
 for(let end=0;end<len;end++){
  hash=((hash<<1)+gear[bytes[end]])>>>0;
  const length=end+1-start;
  if(length>=minChunk&&((hash&8191)===0||length===maxChunk)){
   visit(start,length);
   start=end+1;
   hash=0;
  }
 }
 if(start<len)visit(start,len-start);
}

export function filePatch(name,base,target){
 name=payloadPath(name);if(base.length>536870912||target.length>536870912)throw Error('Binary patch file is too large');
 // Store single-occurrence chunk offsets as direct SMI numbers instead of Sets,
 // upgrading to a Set only on duplicate chunks (~99% fewer Set allocations).
 const index=new Map();
 forEachChunk(base,(offset,length)=>{
  const key=length+':'+sha(base.subarray(offset,offset+length));
  const hit=index.get(key);
  if(hit===undefined)index.set(key,offset);
  else if(typeof hit==='number'){if(hit!==offset)index.set(key,new Set([hit,offset]));}
  else hit.add(offset);
 });
 const operations=[];let reusedBytes=0,literalChunks=[],literalBytes=0;
 const flushLiteral=()=>{
  if(!literalBytes)return;
  const combined=literalChunks.length===1?literalChunks[0]:Buffer.concat(literalChunks,literalBytes);
  operations.push({data:combined.toString('base64'),bytes:literalBytes});
  literalChunks=[];literalBytes=0;
 };
 forEachChunk(target,(offset,length)=>{
  const bytes=target.subarray(offset,offset+length),matches=index.get(length+':'+sha(bytes));
  if(matches!==undefined){
   flushLiteral();
   const previous=operations.length?operations[operations.length-1]:undefined;
   const contiguous=previous?.copy!==undefined?previous.copy+previous.bytes:-1;
   const copy=typeof matches==='number'?matches:matches.has(contiguous)?contiguous:matches.has(offset)?offset:matches.values().next().value;
   if(previous?.copy!==undefined&&contiguous===copy)previous.bytes+=length;
   else operations.push({copy,bytes:length});
   reusedBytes+=length;
  }else{
   if(literalBytes&&literalBytes+length>maxChunk)flushLiteral();
   literalChunks.push(bytes);literalBytes+=length;
  }
 });
 flushLiteral();
 return {name,baseBytes:base.length,baseSha256:sha(base),targetBytes:target.length,targetSha256:sha(target),operations,reusedBytes};
}

async function readPayload(root,row){
 const filename=path.join(root,payloadPath(row.name)),stat=await fs.lstat(filename);
 if(!stat.isFile()||stat.isSymbolicLink()||stat.size!==row.bytes)throw Error('Binary patch source file differs from its manifest');
 const absolute=await fs.realpath(root),real=await fs.realpath(filename);if(!real.toLowerCase().startsWith(absolute.toLowerCase()+path.sep))throw Error('Binary patch source escaped its directory');
 const bytes=await fs.readFile(filename);if(sha(bytes)!==row.sha256)throw Error('Binary patch source checksum differs');return bytes;
}

export async function binaryPatches(baseDirectory,targetDirectory,base,target,changed){
 validateInstallManifest(base);validateInstallManifest(target);
 const old=new Map(base.files.map(row=>[row.name,row])),files=[];
 let reusedBytes=0,totalJsonBytes='{"schema":1,"files":[]}'.length;
 for(const row of changed){
  const previous=old.get(row.name);if(!previous||Math.min(previous.bytes,row.bytes)<1048576||Math.max(previous.bytes,row.bytes)>536870912)continue;
  const targetBytes=await readPayload(targetDirectory,row),patch=filePatch(row.name,await readPayload(baseDirectory,previous),targetBytes);
  if(patch.reusedBytes<1048576)continue;
  const patchJson=JSON.stringify(patch);
  const patchByteLength=Buffer.byteLength(patchJson);
  if(patchByteLength>maxDescriptorBytes)continue;
  // Repetitive JSON literals can be large before compression but much smaller
  // than re-downloading app.asar. Require a clear compressed saving in that case.
  if(patchByteLength>=row.bytes*.5&&gzipSync(Buffer.from(patchJson)).length>=gzipSync(targetBytes).length*.5)continue;
  const addedBytes=patchByteLength+(files.length?1:0);
  if(files.length>=200||totalJsonBytes+addedBytes>maxDescriptorBytes)continue;
  totalJsonBytes+=addedBytes;
  reusedBytes+=patch.reusedBytes;files.push(patch);
 }
 const descriptor={schema:1,files};
 if(files.length>200||totalJsonBytes>maxDescriptorBytes)throw Error('Binary patch descriptor exceeds installer limits');
 return {descriptor,reusedBytes,patched:new Set(files.map(file=>file.name))};
}
