import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';

export const excludedServicePattern=/^\/?services\/(?:[^/]+\/)*(?:[^/]+-publish|server-[^/]+-collector|server-data-[^/]+|video-transcript|subtitle-llm-extractor|community-collectors|live-snapshot-sync)\.mjs$/;
export const isExcludedServiceFile=name=>excludedServicePattern.test(name.replaceAll('\\','/'));

const relativeImportPattern=/(?:\bfrom\s*|\bimport\s*(?:\(\s*)?|\brequire\(\s*)['"](\.\.?\/[^'"]+)['"]/g;

async function resolveExistingModule(basePath){
 for(const ext of ['','.mjs','.cjs','.js','.json']){
  const candidate=basePath+ext;
  try{if((await fs.stat(candidate)).isFile())return candidate;}catch{}
 }
 return null;
}

// Compute the exact transitive runtime file & ancestor-directory closure reachable from
// electron/client-helper-entry.mjs inside resources/connection/, pruning ~4.4 MB of
// UI-only recommendation/Hex route catalogs while preserving every helper capability.
export async function collectHelperBundlePaths(projectRoot=path.resolve('.')){
 const root=path.resolve(projectRoot);
 const entry=path.join(root,'electron/client-helper-entry.mjs');
 try{
  if(!(await fs.stat(entry)).isFile())return null;
 }catch{
  return null;
 }
 const files=new Set(),visited=new Set(),queue=[entry];
 while(queue.length){
  const current=queue.shift();
  const rel=path.relative(root,current).replaceAll('\\','/');
  if(visited.has(rel)||isExcludedServiceFile(rel))continue;
  visited.add(rel);
  if(rel.startsWith('services/')||rel.startsWith('src/core/'))files.add(rel);
  if(!/\.[mc]?js$/.test(rel))continue;
  const source=await fs.readFile(current,'utf8');
  for(const match of source.matchAll(relativeImportPattern)){
   const target=await resolveExistingModule(path.resolve(path.dirname(current),match[1]));
   if(!target)continue;
   const targetRel=path.relative(root,target).replaceAll('\\','/');
   if(!visited.has(targetRel)&&!isExcludedServiceFile(targetRel))queue.push(target);
  }
 }
 const pathsWithDirs=new Set(files);
 for(const file of files){
  let dir=path.posix.dirname(file);
  while(dir&&dir!=='.'){
   pathsWithDirs.add(dir);
   const next=path.posix.dirname(dir);
   if(next===dir)break;
   dir=next;
  }
 }
 return {files,pathsWithDirs};
}

export function assertBundledScript(name,source){
 if (/[a-z]:[\\/]+users[\\/]+/i.test(source))throw Error(`Personal Windows path in packaged script: ${name}`);
 if (/['"`]\.\.[\\/]+(?:\.\.[\\/]+)*scripts[\\/]+/.test(source))throw Error(`Reference to excluded scripts directory in packaged script: ${name}`);
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await inspectPackage();

async function inspectPackage(){
const packagerRequire=createRequire(createRequire(import.meta.url).resolve('@electron/packager'));
const asar=await import(pathToFileURL(packagerRequire.resolve('@electron/asar')));
const release=JSON.parse(await fs.readFile('release/latest.json','utf8'));
const file=path.join(release.directory,'resources/app.asar');
const entries=asar.listPackage(file).map(name=>name.replaceAll('\\','/').replace(/^\//,''));
const entryNames=new Set(entries);
const allowed=new Set(['electron','services','src','assets','data','package.json','LICENSE','NOTICE.md','THIRD_PARTY_NOTICES.md','使用说明.txt','组合库维护说明.txt']);
const unexpected=entries.filter(name=>!allowed.has(name.split('/')[0])||isExcludedServiceFile(name));
if(unexpected.length)throw Error('Unexpected package contents: '+unexpected.join(', '));
for(const name of entries)if(/\.[mc]js$/.test(name))assertBundledScript(name,asar.extractFile(file,path.normalize(name)).toString('utf8'));
const game=JSON.parse(asar.extractFile(file,'data/game.json'));
const builds=JSON.parse(asar.extractFile(file,'data/builds.json'));
const hex=JSON.parse(asar.extractFile(file,'data/hex-builds.json'));
const mismatch=[];
async function walk(folder){const found=[];for(const child of await fs.readdir(folder,{withFileTypes:true})){const name=path.join(folder,child.name);if(child.isDirectory())found.push(...await walk(name));else found.push(name);}return found;}
const expected=['package.json','LICENSE','NOTICE.md','THIRD_PARTY_NOTICES.md','使用说明.txt','组合库维护说明.txt',...(await Promise.all(['src','electron','services','data','assets'].map(walk))).flat()].filter(name=>!isExcludedServiceFile(name));
for(const name of expected){
 if(name==='package.json'){
  const {scripts,devDependencies,private:privateFlag,packageManager,...runtimePackage}=JSON.parse(await fs.readFile(name,'utf8'));
  if(JSON.stringify(JSON.parse(asar.extractFile(file,name)))!==JSON.stringify(runtimePackage))mismatch.push(name);
  continue;
 }
 if(!entryNames.has(name.replaceAll('\\','/'))||!asar.extractFile(file,path.normalize(name)).equals(await fs.readFile(name)))mismatch.push(name);
}
const connectionRoot=path.join(release.directory,'resources/connection');
const helperClosure=await collectHelperBundlePaths('.');
const helperModules=helperClosure?[...helperClosure.files]:(await Promise.all(['services','src/core'].map(walk))).flat();
const helperFiles=['electron/client-helper-entry.mjs','data/game.json',...helperModules].filter(name=>!isExcludedServiceFile(name));
const helperMismatch=[];
for(const name of helperFiles){const bundled=await fs.readFile(path.join(connectionRoot,name)).catch(()=>null);if(!bundled?.equals(await fs.readFile(name)))helperMismatch.push(name);}
const helperRuntime=await fs.readFile(path.join(connectionRoot,'node.exe')).catch(()=>null);
const helperSha256=helperRuntime&&crypto.createHash('sha256').update(helperRuntime).digest('hex');
if(helperSha256!==release.helperSha256||!helperRuntime?.equals(await fs.readFile(process.execPath)))helperMismatch.push('node.exe');
const helperLicense=await fs.readFile(path.join(connectionRoot,'node-LICENSE.txt')).catch(()=>null);
if(!helperLicense?.equals(await fs.readFile('assets/node-LICENSE.txt')))helperMismatch.push('node-LICENSE.txt');
const helperNotices=await fs.readFile(path.join(connectionRoot,'THIRD_PARTY_NOTICES.md')).catch(()=>null);
if(!helperNotices?.equals(await fs.readFile('THIRD_PARTY_NOTICES.md')))helperMismatch.push('THIRD_PARTY_NOTICES.md');
const launcher=await fs.readFile(path.join(connectionRoot,'connection-launcher.exe')).catch(()=>null);
if(!launcher||crypto.createHash('sha256').update(launcher).digest('hex')!==release.launcherSha256)helperMismatch.push('connection-launcher.exe');
const helperAllowlist=new Set([...helperFiles.map(n=>path.normalize(n)),'node.exe','node-LICENSE.txt','THIRD_PARTY_NOTICES.md','connection-launcher.exe']);
const helperEntries=(await walk(connectionRoot)).map(n=>path.relative(connectionRoot,n));
const helperUnexpected=helperEntries.filter(n=>!helperAllowlist.has(n));
for(const name of helperEntries)if(/\.[mc]js$/.test(name))assertBundledScript(name,await fs.readFile(path.join(connectionRoot,name),'utf8'));
const observer=await fs.readFile(path.join(release.directory,'resources/window-observer.exe')).catch(()=>null);
if(!observer||crypto.createHash('sha256').update(observer).digest('hex')!==release.observerSha256||crypto.createHash('sha256').update(await fs.readFile('electron/window-observer.cs')).digest('hex')!==release.observerSourceSha256)helperMismatch.push('window-observer.exe');
const ocrWorker=await fs.readFile(path.join(release.directory,'resources/hex-ocr-worker.exe')).catch(()=>null);
if(!ocrWorker||crypto.createHash('sha256').update(ocrWorker).digest('hex')!==release.ocrWorkerSha256||crypto.createHash('sha256').update(await fs.readFile('electron/hex-ocr-worker.cs')).digest('hex')!==release.ocrWorkerSourceSha256)helperMismatch.push('hex-ocr-worker.exe');
console.log(JSON.stringify({executable:release.executable,archiveBytes:(await fs.stat(file)).size,archiveSha256:crypto.createHash('sha256').update(await fs.readFile(file)).digest('hex'),entryCount:entries.length,champions:game.champions.length,riftBuilds:Object.keys(builds.entries).length,hexBuilds:Object.keys(hex.entries).length,sourceChangesSinceBuild:mismatch,helperChangesSinceBuild:helperMismatch,helperSha256,privateOrDevelopmentFiles:[...unexpected,...helperUnexpected]},null,2));
if(helperUnexpected.length||process.argv.includes('--verify-current')&&(mismatch.length||helperMismatch.length))process.exitCode=1;
}
