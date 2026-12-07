import path from 'node:path';

const shortSegmentPattern=/~[0-9A-Za-z]+(?:\.[^.\\/]+)?$/;

export const samePath=(a,b,pathOps=path)=>pathOps.resolve(a).toLowerCase()===pathOps.resolve(b).toLowerCase();

function sameInode(a,b){
 const hasDev=typeof a?.dev==='number'&&typeof b?.dev==='number'&&(a.dev!==0||b.dev!==0);
 const hasIno=typeof a?.ino==='number'&&typeof b?.ino==='number'&&(a.ino!==0||b.ino!==0);
 if(hasDev&&a.dev!==b.dev)return false;
 if(hasIno&&a.ino!==b.ino)return false;
 return true;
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
  if(!shortSegmentPattern.test(absParts[i]))return false;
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
