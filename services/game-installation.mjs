import path from 'node:path';

function isShortSegment(segment){
 const dot=segment.indexOf('.');
 const stem=dot===-1?segment:segment.slice(0,dot);
 const ext=dot===-1?'':segment.slice(dot+1);
 if(stem.length<3||stem.length>8||ext.length>3||ext.includes('.'))return false;
 return /^[^.\\/\s]{1,6}~[1-9]\d*$/.test(stem)&&(!ext||/^[^.\\/\s]{1,3}$/.test(ext));
}

export const samePath=(a,b,pathOps=path)=>pathOps.resolve(a).toLowerCase()===pathOps.resolve(b).toLowerCase();

function nonZeroStatId(value){
 return (typeof value==='number'&&Number.isFinite(value)&&value!==0)||(typeof value==='bigint'&&value!==0n);
}

function sameInode(a,b){
 if(!nonZeroStatId(a?.dev)||!nonZeroStatId(b?.dev)||!nonZeroStatId(a?.ino)||!nonZeroStatId(b?.ino))return false;
 return a.dev===b.dev&&a.ino===b.ino;
}

// Windows 8.3 short names (e.g. RUNNER~1 or PROGRA~1) expand to
// their long names under realpath() without involving any symlink, junction,
// or volume mount point. Verify each differing short segment sequentially so
// concurrent batches keep bounded I/O parallelism while rejecting redirects.
async function isSameLocalShortPath(absolute,real,io,pathOps){
 if(!absolute.includes('~'))return false;
 const absParsed=pathOps.parse(absolute),realParsed=pathOps.parse(real);
 if(absParsed.root.toLowerCase()!==realParsed.root.toLowerCase())return false;
 const absParts=absolute.slice(absParsed.root.length).split(pathOps.sep).filter(Boolean);
 const realParts=real.slice(realParsed.root.length).split(pathOps.sep).filter(Boolean);
 if(absParts.length!==realParts.length)return false;
 let absCurrent=absParsed.root,realCurrent=realParsed.root,sawShort=false;
 for(let i=0;i<absParts.length;i++){
  absCurrent=pathOps.join(absCurrent,absParts[i]);
  realCurrent=pathOps.join(realCurrent,realParts[i]);
  if(absParts[i].toLowerCase()===realParts[i].toLowerCase())continue;
  if(!isShortSegment(absParts[i]))return false;
  sawShort=true;
  if(!samePath(await io.realpath(absCurrent),realCurrent,pathOps))return false;
  const absStat=await io.lstat(absCurrent);
  if(!absStat.isDirectory()||absStat.isSymbolicLink())return false;
  const realStat=await io.lstat(realCurrent);
  if(!realStat.isDirectory()||realStat.isSymbolicLink()||!sameInode(absStat,realStat))return false;
 }
 return sawShort;
}

export async function localDirectory(filename,io,pathOps=path){
 const absolute=pathOps.resolve(filename),root=pathOps.parse(absolute).root;
 let current=root;
 for(const part of absolute.slice(root.length).split(pathOps.sep).filter(Boolean)){
  current=pathOps.join(current,part);const stat=await io.lstat(current);
  if(!stat.isDirectory()||stat.isSymbolicLink())throw Error('游戏目录包含重定向或异常文件');
 }
 const real=await io.realpath(absolute);
 if(!samePath(real,absolute,pathOps)&&!await isSameLocalShortPath(absolute,real,io,pathOps))throw Error('游戏目录包含重定向');
 return absolute;
}

async function marker(root,name,io,pathOps=path){
 try{const stat=await io.lstat(pathOps.join(root,name));return stat.isFile()&&!stat.isSymbolicLink();}catch{return false;}
}

export async function installedGameDirectory(installDir,io,pathOps=path){
 if(typeof installDir!=='string'||installDir.length>500||!pathOps.isAbsolute(installDir)||/[\r\n\0]/.test(installDir)||/^(?:\\\\|\/\/)/.test(installDir)||pathOps.resolve(installDir)===pathOps.parse(pathOps.resolve(installDir)).root)throw Error('客户端未提供可确认的本地游戏目录');
 const installed=await localDirectory(installDir,io,pathOps),name=pathOps.basename(installed).toLowerCase();
 if(name==='leagueclient'&&await marker(installed,'LeagueClient.exe',io,pathOps)){
  const game=await localDirectory(pathOps.join(installed,'..','Game'),io,pathOps);
  if(!await marker(game,'League of Legends.exe',io,pathOps))throw Error('未能确认国服游戏目录');
  return game;
 }
 if(await marker(installed,'LeagueClient.exe',io,pathOps)||name==='game'&&await marker(installed,'League of Legends.exe',io,pathOps))return installed;
 const client=await localDirectory(pathOps.join(installed,'LeagueClient'),io,pathOps),game=await localDirectory(pathOps.join(installed,'Game'),io,pathOps);
 if(!await marker(client,'LeagueClient.exe',io,pathOps)||!await marker(game,'League of Legends.exe',io,pathOps))throw Error('未能确认游戏目录');
 return game;
}
