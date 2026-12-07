import {packager} from '@electron/packager';
import electronChecksums from 'electron/checksums.json' with {type:'json'};
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
import {buildConnectionLauncher} from './build-connection-launcher.mjs';
import {excludedServicePattern,isExcludedServiceFile,collectHelperBundlePaths} from './inspect-package.mjs';
import {checkBaselineFreshness} from './sync-baselines.mjs';
import {buildWindowObserver} from '../services/window-observer.mjs';
import {buildHexOcrWorker} from '../services/hex-card-ocr.mjs';
const root=path.resolve('.'),stamp=new Date().toISOString().replace(/[:.]/g,'-');
const manifest=JSON.parse(await fs.readFile(path.join(root,'package.json'),'utf8'));
if(!process.version.startsWith('v24.'))throw Error('请在 Windows x64 上使用 Node.js 24 打包，以提供兼容的连接进程');
const allowStaleData=process.argv.includes('--allow-stale-data')||process.env.RIFT_BUDDY_ALLOW_STALE_DATA==='1';
let freshness;
if(!allowStaleData){
 const overrideHelp='如需使用本地数据继续打包，请传入 --allow-stale-data 或设置 RIFT_BUDDY_ALLOW_STALE_DATA=1。';
 try{
  freshness=await checkBaselineFreshness();
 }catch(error){
  throw Error(`无法验证打包数据是否为最新版本。${overrideHelp}`,{cause:error});
 }
 if(!freshness.fresh){
  throw Error(`本地游戏数据 ${freshness.localVersion} 落后于签名数据源 ${freshness.remoteVersion}。请依次运行 pnpm sync-baselines、pnpm check 和 pnpm test 后重新打包。${overrideHelp}`);
 }
}
await import('./build-renderer.mjs');
if(process.platform!=='win32'||process.arch!=='x64')throw Error('请在 Windows x64 上使用 Node.js 24 打包，以提供兼容的连接进程');
const out=path.join(root,'release',`build-${stamp}`);
// Fail before building the large bundle if the Windows-native launcher cannot compile.
const nativeBuild=path.resolve('.local',`connection-launcher-${stamp}`);
const builtLauncher=await buildConnectionLauncher(nativeBuild);
const builtObserver=await buildWindowObserver(nativeBuild);
const builtOcrWorker=await buildHexOcrWorker(nativeBuild);
process.env.ELECTRON_MIRROR||='https://npmmirror.com/mirrors/electron/';
const paths=await packager({
 dir:root,out,platform:'win32',arch:'x64',name:'开黑搭子',executableName:'开黑搭子',
 appVersion:manifest.version,buildVersion:manifest.version,electronVersion:'44.5.1',icon:path.join(root,'assets/icon.ico'),
 asar:true,prune:false,overwrite:false,download:{checksums:electronChecksums,mirrorOptions:{mirror:process.env.ELECTRON_MIRROR}},
 ignore:[/^\/(?:README\.md|CONTRIBUTING\.md|docs|relay|deploy|server|\.github)(?:\/|$)/,/^\/NVIDIA Corporation(?:\/|$)/,excludedServicePattern,/^\/开黑搭子(?:\/|$)/,/^\/node_modules(?:\/|$)/,/^\/release(?:\/|$)/,/^\/\.local(?:\/|$)/,/^\/tests(?:\/|$)/,/^\/scripts(?:\/|$)/,/^\/test-results(?:\/|$)/,/^\/output(?:\/|$)/,/^\/\.playwright-mcp(?:\/|$)/,/^\/\.playwright-cli(?:\/|$)/,/^\/\.git(?:\/|$)/,/^\/AGENTS\.md$/,/^\/pnpm.*$/,/^\/\.git(?:ignore|attributes)$/],
 win32metadata:{CompanyName:'个人开黑工具',FileDescription:'开黑搭子 — 选阵容、准备配置与局内参考',ProductName:'开黑搭子',InternalName:'RiftBuddy',OriginalFilename:'开黑搭子.exe'},
 });
const directory=paths[0];
const archive=path.join(directory,'resources/app.asar');
const packagerRequire=createRequire(createRequire(import.meta.url).resolve('@electron/packager'));
const {extractFile}=await import(pathToFileURL(packagerRequire.resolve('@electron/asar')));
const bundledGame=extractFile(archive,'data/game.json');
const {version:bundledDataVersion,patch:bundledDataPatch}=JSON.parse(bundledGame);
if(freshness&&(bundledDataVersion!==freshness.remoteVersion||bundledDataPatch!==freshness.remotePatch)){
 throw Error('离线资料在打包期间发生版本变化，请重新运行打包以验证当前版本。');
}
// This Chinese desktop app only needs Chinese UI resources and the English
// fallback. Keep Chromium itself, codecs and license notices intact.
const localeRoot=path.join(directory,'locales'),localesKept=['en-US.pak','zh-CN.pak','zh-TW.pak'];
let localeBytesRemoved=0;const localesRemoved=[];
for(const entry of await fs.readdir(localeRoot,{withFileTypes:true})){
 if(entry.isFile()&&entry.name.endsWith('.pak')&&!localesKept.includes(entry.name)){
  const file=path.join(localeRoot,entry.name);localeBytesRemoved+=(await fs.stat(file)).size;await fs.unlink(file);localesRemoved.push(entry.name);
 }
}
const observer=path.join(directory,'resources/window-observer.exe');await fs.copyFile(builtObserver,observer);
const ocrWorker=path.join(directory,'resources/hex-ocr-worker.exe');await fs.copyFile(builtOcrWorker,ocrWorker);
// Keep the signed, unmodified Node runtime separate from Electron's UI. The
// connection process still uses normal Windows consent and the same scoped IPC.
const helperRoot=path.join(directory,'resources/connection');
await fs.mkdir(helperRoot,{recursive:true});
await fs.copyFile(process.execPath,path.join(helperRoot,'node.exe'));
const helperClosure=await collectHelperBundlePaths(root);
for(const folder of ['services','src/core'])await fs.cp(path.join(root,folder),path.join(helperRoot,folder),{recursive:true,filter:source=>!isExcludedServiceFile(path.relative(root,source))&&(!helperClosure||helperClosure.pathsWithDirs.has(path.relative(root,source).replaceAll('\\','/')))});
await fs.mkdir(path.join(helperRoot,'electron'),{recursive:true});
await fs.copyFile(path.join(root,'electron/client-helper-entry.mjs'),path.join(helperRoot,'electron/client-helper-entry.mjs'));
await fs.mkdir(path.join(helperRoot,'data'),{recursive:true});
await fs.writeFile(path.join(helperRoot,'data/game.json'),bundledGame);
await fs.copyFile(path.join(root,'assets/node-LICENSE.txt'),path.join(helperRoot,'node-LICENSE.txt'));
await fs.copyFile(path.join(root,'THIRD_PARTY_NOTICES.md'),path.join(helperRoot,'THIRD_PARTY_NOTICES.md'));
const launcher=path.join(helperRoot,'connection-launcher.exe');await fs.copyFile(builtLauncher,launcher);
await fs.copyFile(path.join(root,'使用说明.txt'),path.join(directory,'使用说明.txt'));
await fs.copyFile(path.join(root,'组合库维护说明.txt'),path.join(directory,'组合库维护说明.txt'));
const exe=path.join(directory,'开黑搭子.exe');
const digest=crypto.createHash('sha256').update(await fs.readFile(exe)).digest('hex');
const record={version:manifest.version,bundledDataVersion,bundledDataPatch,createdAt:new Date().toISOString(),directory,executable:exe,sha256:digest,archiveSha256:crypto.createHash('sha256').update(await fs.readFile(archive)).digest('hex'),helperRuntime:process.version,helperSha256:crypto.createHash('sha256').update(await fs.readFile(path.join(helperRoot,'node.exe'))).digest('hex'),launcherSha256:crypto.createHash('sha256').update(await fs.readFile(launcher)).digest('hex'),localesKept,localesRemoved,localeBytesRemoved};
record.observerSha256=crypto.createHash('sha256').update(await fs.readFile(observer)).digest('hex');
record.observerSourceSha256=crypto.createHash('sha256').update(await fs.readFile('electron/window-observer.cs')).digest('hex');
record.ocrWorkerSha256=crypto.createHash('sha256').update(await fs.readFile(ocrWorker)).digest('hex');
record.ocrWorkerSourceSha256=crypto.createHash('sha256').update(await fs.readFile('electron/hex-ocr-worker.cs')).digest('hex');
await fs.writeFile(path.join(root,'release/latest.json'),JSON.stringify(record,null,2));
console.log(JSON.stringify(record,null,2));
