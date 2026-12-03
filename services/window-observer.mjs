import fs from 'node:fs/promises';
import path from 'node:path';
import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
export async function buildWindowObserver(directory,source=path.resolve('electron/window-observer.cs')){
 const executable=path.join(directory,'window-observer.exe');
 await fs.mkdir(directory,{recursive:true});
 const compiler=path.join(process.env.SystemRoot||'C:/Windows','Microsoft.NET/Framework64/v4.0.30319/csc.exe');
 await promisify(execFile)(compiler,['/nologo','/target:exe','/platform:x64','/optimize+','/r:System.Web.Extensions.dll',`/out:${executable}`,source],{windowsHide:true});
 return executable;
}
export function windowSnapshot(raw){
 const bounds=value=>{
  if(!value||!['x','y','width','height'].every(k=>Number.isInteger(value[k]))||value.width<200||value.height<100||value.width>20000||value.height>20000||Math.abs(value.x)>50000||Math.abs(value.y)>50000)return null;
  return {x:value.x,y:value.y,width:value.width,height:value.height,minimized:value.minimized===true,foreground:value.foreground===true};
 };
 return {client:bounds(raw?.client),game:bounds(raw?.game),gameProcessPresent:typeof raw?.gameProcessPresent==='boolean'?raw.gameProcessPresent:null,gameExclusiveFullscreen:raw?.gameProcessPresent===true&&raw?.gameExclusiveFullscreen===true};
}
export async function observeWindows({root,onSnapshot,onError=()=>{}}){
 if(process.platform!=='win32')return {stop(){}};
 const packaged=root.endsWith('app.asar');
 const executable=packaged?path.join(path.dirname(root),'window-observer.exe'):await buildWindowObserver(path.join(root,'.local/window-observer'),path.join(root,'electron/window-observer.cs'));
 return startWindowObserver({executable,onSnapshot,onError});
}

const INITIAL_RETRY_MS=500;
const MAX_RETRY_MS=8000;
const STABLE_WINDOW_MS=10000;

export function startWindowObserver({executable,onSnapshot,onError=()=>{},spawnChild=spawn,now=Date.now}){
 let child=null,retryTimer=null,stopped=false,retryDelay=INITIAL_RETRY_MS;

 function scheduleRestart(){
  if(stopped||retryTimer)return;
  retryTimer=setTimeout(()=>{retryTimer=null;start();},retryDelay);
  retryTimer.unref?.();
  retryDelay=Math.min(MAX_RETRY_MS,retryDelay*2);
 }

 function start(){
  if(stopped||child)return;
  const startedAt=now();
  let worker;
  try{worker=spawnChild(executable,[],{windowsHide:true,stdio:['pipe','pipe','ignore']});}
  catch{
   scheduleRestart();
   onError('窗口定位暂不可用，可手动移动助手');
   return;
  }
  child=worker;
  let buffer='',failed=false;
  const invalidate=message=>{
   if(stopped||failed||child!==worker)return;
   failed=true;
   onError(message);
  };
  worker.stdin?.on?.('error',()=>{});
  worker.stdout.setEncoding('utf8');
  worker.stdout.on('data',chunk=>{
   if(stopped||failed||child!==worker)return;
   buffer+=chunk;
   if(buffer.length>16384){buffer='';return;}
   let end;
   while((end=buffer.indexOf('\n'))>=0){
    const line=buffer.slice(0,end);buffer=buffer.slice(end+1);
    try{
     const snapshot=windowSnapshot(JSON.parse(line));
     if(now()-startedAt>=STABLE_WINDOW_MS)retryDelay=INITIAL_RETRY_MS;
     onSnapshot(snapshot);
    }catch{}
   }
  });
  worker.on('error',()=>invalidate('窗口定位暂不可用，可手动移动助手'));
  worker.once('exit',()=>invalidate('窗口定位已停止，可手动移动助手'));
  worker.once('close',()=>{
   if(child!==worker)return;
   invalidate('窗口定位已停止，可手动移动助手');
   child=null;
   scheduleRestart();
  });
 }

 start();
 return {stop(){
  if(stopped)return;
  stopped=true;
  clearTimeout(retryTimer);retryTimer=null;
  const worker=child;
  if(!worker)return;
  worker.stdin.end();
  const timer=setTimeout(()=>{if(worker.exitCode===null&&worker.signalCode===null)worker.kill();},2000);
  timer.unref?.();
  worker.once('close',()=>clearTimeout(timer));
 }};
}
