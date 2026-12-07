import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import {execFile,spawn} from 'node:child_process';
import {promisify} from 'node:util';

const execFileAsync=promisify(execFile);
const MAX_OCR_PNG_BYTES=16*1024*1024;
const MAX_OCR_PIXELS=16*1024*1024;
const MAX_OCR_STDOUT_BUFFER=256*1024;
const inFlightBuilds=new Map();

// Fast fixed-point ITU-R BT.601 BGRA -> 8-bit grayscale conversion (29 + 150 + 77 = 256).
// Eliminates synchronous main-thread zlib PNG encoding and WIC PNG decoding on native frames.
const IS_LITTLE_ENDIAN=new Uint8Array(new Uint16Array([1]).buffer)[0]===1;
export function bgraToGray8(bgraBuffer,width,height){
 if(!Buffer.isBuffer(bgraBuffer)&&!(bgraBuffer instanceof Uint8Array))return null;
 if(!Number.isInteger(width)||!Number.isInteger(height)||width<=0||height<=0)return null;
 const pixels=width*height;
 if(pixels<=0||pixels>MAX_OCR_PIXELS||bgraBuffer.length!==pixels*4)return null;
 const gray=Buffer.allocUnsafe(pixels);
 if(IS_LITTLE_ENDIAN&&(bgraBuffer.byteOffset&3)===0){
  const u32=new Uint32Array(bgraBuffer.buffer,bgraBuffer.byteOffset,pixels);
  const end4=pixels-3;
  let i=0;
  for(;i<end4;i+=4){
   const p0=u32[i],p1=u32[i+1],p2=u32[i+2],p3=u32[i+3];
   gray[i]=((p0&0xff)*29+((p0>>>8)&0xff)*150+((p0>>>16)&0xff)*77+128)>>>8;
   gray[i+1]=((p1&0xff)*29+((p1>>>8)&0xff)*150+((p1>>>16)&0xff)*77+128)>>>8;
   gray[i+2]=((p2&0xff)*29+((p2>>>8)&0xff)*150+((p2>>>16)&0xff)*77+128)>>>8;
   gray[i+3]=((p3&0xff)*29+((p3>>>8)&0xff)*150+((p3>>>16)&0xff)*77+128)>>>8;
  }
  for(;i<pixels;i++){
   const px=u32[i];
   gray[i]=((px&0xff)*29+((px>>>8)&0xff)*150+((px>>>16)&0xff)*77+128)>>>8;
  }
  return gray;
 }
 for(let i=0,p=0;i<pixels;i++,p+=4){
  gray[i]=(bgraBuffer[p]*29+bgraBuffer[p+1]*150+bgraBuffer[p+2]*77+128)>>8;
 }
 return gray;
}

export async function buildHexOcrWorker(directory,source=path.resolve('electron/hex-ocr-worker.cs')){
 const key=`${path.resolve(directory)}::${path.resolve(source)}`;
 if(inFlightBuilds.has(key))return inFlightBuilds.get(key);
 const task=(async()=>{
  const executable=path.join(directory,'hex-ocr-worker.exe');
  const stampFile=path.join(directory,'hex-ocr-worker.sha256');
  await fs.mkdir(directory,{recursive:true});
  const sourceHash=crypto.createHash('sha256').update(await fs.readFile(source)).digest('hex');
  try{
   const [savedStamp,binBytes]=await Promise.all([fs.readFile(stampFile,'utf8'),fs.readFile(executable)]);
   const parsed=JSON.parse(savedStamp);
   if(parsed?.sourceSha256===sourceHash&&binBytes.length>0&&crypto.createHash('sha256').update(binBytes).digest('hex')===parsed.binarySha256){
    return executable;
   }
  }catch{}
  const systemRoot=process.env.SystemRoot||'C:/Windows';
  const refDir=path.join(systemRoot,'Microsoft.NET/Framework64/v4.0.30319');
  const winmdDir=path.join(systemRoot,'System32/WinMetadata');
  const compiler=path.join(refDir,'csc.exe');
  const tmpExecutable=path.join(directory,`hex-ocr-worker.${process.pid}.${Date.now()}.tmp.exe`);
  try{
   await execFileAsync(compiler,[
    '/nologo','/target:exe','/platform:x64','/optimize+',
    `/r:${path.join(refDir,'System.Runtime.dll')}`,
    `/r:${path.join(refDir,'System.Runtime.WindowsRuntime.dll')}`,
    `/r:${path.join(refDir,'System.Web.Extensions.dll')}`,
    `/r:${path.join(winmdDir,'Windows.Foundation.winmd')}`,
    `/r:${path.join(winmdDir,'Windows.Globalization.winmd')}`,
    `/r:${path.join(winmdDir,'Windows.Graphics.winmd')}`,
    `/r:${path.join(winmdDir,'Windows.Media.winmd')}`,
    `/r:${path.join(winmdDir,'Windows.Storage.winmd')}`,
    `/out:${tmpExecutable}`,
    source,
   ],{windowsHide:true,timeout:30000});
   const binBytes=await fs.readFile(tmpExecutable);
   const binarySha256=crypto.createHash('sha256').update(binBytes).digest('hex');
   await fs.rename(tmpExecutable,executable);
   await fs.writeFile(stampFile,JSON.stringify({sourceSha256:sourceHash,binarySha256}),'utf8').catch(()=>{});
   return executable;
  }finally{
   await fs.rm(tmpExecutable,{force:true}).catch(()=>{});
  }
 })();
 inFlightBuilds.set(key,task);
 try{return await task;}finally{if(inFlightBuilds.get(key)===task)inFlightBuilds.delete(key);}
}

const OCR_PS_SCRIPT=`
param([Parameter(ValueFromRemainingArguments=$true)][string[]]$Files)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType=WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Media.Ocr, ContentType=WindowsRuntime]
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType=WindowsRuntime]
$null = [Windows.Globalization.Language, Windows.Globalization, ContentType=WindowsRuntime]
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' })[0]
function Await-WinRT($op, $resultType) {
  $task = $asTaskGeneric.MakeGenericMethod($resultType).Invoke($null, @($op))
  $task.Wait()
  return $task.Result
}
function New-ChineseOcrEngine {
  foreach ($tag in @('zh-Hans-CN','zh-CN','zh-Hans','zh-SG','zh-Hant-TW','zh-TW','zh-HK')) {
    try {
      $lang = [Windows.Globalization.Language]::new($tag)
      if ([Windows.Media.Ocr.OcrEngine]::IsLanguageSupported($lang)) {
        $candidate = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($lang)
        if ($null -ne $candidate) { return $candidate }
      }
    } catch {}
  }
  try {
    $fallback = $null
    foreach ($lang in [Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages) {
      if ($null -eq $lang) { continue }
      $t = [string]$lang.LanguageTag
      if ($t -match '^(?i)(zh-Hans|zh-CN)') {
        $candidate = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($lang)
        if ($null -ne $candidate) { return $candidate }
      }
      if ($null -eq $fallback -and $t -match '^(?i)zh($|-)') { $fallback = $lang }
    }
    if ($null -ne $fallback) {
      $candidate = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($fallback)
      if ($null -ne $candidate) { return $candidate }
    }
  } catch {}
  try {
    $profile = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
    if ($null -ne $profile -and ([string]$profile.RecognizerLanguage.LanguageTag) -match '^(?i)zh($|-)') { return $profile }
  } catch {}
  return $null
}
$engine = New-ChineseOcrEngine
$out = @()
foreach ($f in $Files) {
  if (-not $engine -or -not (Test-Path -LiteralPath $f)) { $out += ''; continue }
  try {
    $file = Await-WinRT ([Windows.Storage.StorageFile]::GetFileFromPathAsync($f)) ([Windows.Storage.StorageFile])
    $stream = Await-WinRT ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
    $decoder = Await-WinRT ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $bmp = Await-WinRT ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
    $res = Await-WinRT ($engine.RecognizeAsync($bmp)) ([Windows.Media.Ocr.OcrResult])
    $out += ($res.Text -replace '[\\r\\n]+',' ').Trim()
    $stream.Dispose()
  } catch {
    $out += ''
  }
}
ConvertTo-Json -InputObject $out -Compress
`;

// Long-lived single-process Windows PowerShell 5.1 WinRT OCR worker:
// reads one PNG path per stdin line and emits a status and OCR rows.
const OCR_WORKER_PS=`
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [System.Text.Encoding]::UTF8
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType=WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Media.Ocr, ContentType=WindowsRuntime]
$null = [Windows.Storage.Streams.InMemoryRandomAccessStream, Windows.Storage.Streams, ContentType=WindowsRuntime]
$null = [Windows.Storage.Streams.DataWriter, Windows.Storage.Streams, ContentType=WindowsRuntime]
$null = [Windows.Globalization.Language, Windows.Globalization, ContentType=WindowsRuntime]
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' })[0]
function Await-WinRT($op, $resultType) {
  $task = $asTaskGeneric.MakeGenericMethod($resultType).Invoke($null, @($op))
  $task.Wait()
  return $task.Result
}
function New-ChineseOcrEngine {
  foreach ($tag in @('zh-Hans-CN','zh-CN','zh-Hans','zh-SG','zh-Hant-TW','zh-TW','zh-HK')) {
    try {
      $lang = [Windows.Globalization.Language]::new($tag)
      if ([Windows.Media.Ocr.OcrEngine]::IsLanguageSupported($lang)) {
        $candidate = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($lang)
        if ($null -ne $candidate) { return $candidate }
      }
    } catch {}
  }
  try {
    $fallback = $null
    foreach ($lang in [Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages) {
      if ($null -eq $lang) { continue }
      $t = [string]$lang.LanguageTag
      if ($t -match '^(?i)(zh-Hans|zh-CN)') {
        $candidate = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($lang)
        if ($null -ne $candidate) { return $candidate }
      }
      if ($null -eq $fallback -and $t -match '^(?i)zh($|-)') { $fallback = $lang }
    }
    if ($null -ne $fallback) {
      $candidate = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($fallback)
      if ($null -ne $candidate) { return $candidate }
    }
  } catch {}
  try {
    $profile = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
    if ($null -ne $profile -and ([string]$profile.RecognizerLanguage.LanguageTag) -match '^(?i)zh($|-)') { return $profile }
  } catch {}
  return $null
}
$engine = New-ChineseOcrEngine
$language = if ($engine) { $engine.RecognizerLanguage.LanguageTag } else { '' }
[Console]::Out.WriteLine('READY ' + (ConvertTo-Json -InputObject @{engine = ($null -ne $engine); language = $language} -Compress))
[Console]::Out.Flush()
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line -or $line -eq 'EXIT') { break }
  $path = $line.Trim()
  $rows = New-Object System.Collections.ArrayList
  $status = if ($engine) { 'decode_error' } else { 'no_language_pack' }
  if ($engine -and $path -and (Test-Path -LiteralPath $path)) {
    $stream = $null; $writer = $null; $bmp = $null
    try {
      $bytes = [System.IO.File]::ReadAllBytes($path)
      $stream = New-Object Windows.Storage.Streams.InMemoryRandomAccessStream
      $writer = New-Object Windows.Storage.Streams.DataWriter($stream)
      $writer.WriteBytes($bytes)
      $null = Await-WinRT ($writer.StoreAsync()) ([uint32])
      $null = $writer.DetachStream()
      $stream.Seek(0)
      $decoder = Await-WinRT ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
      $bmp = Await-WinRT ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
      $res = Await-WinRT ($engine.RecognizeAsync($bmp)) ([Windows.Media.Ocr.OcrResult])
      foreach ($ocrLine in $res.Lines) {
        $words = @($ocrLine.Words)
        if ($words.Count -eq 0) { continue }
        $segText = ''; $minX = 999999.0; $minY = 999999.0; $maxX = 0.0; $maxY = 0.0; $prevRight = $null; $segH = 0.0
        foreach ($w in $words) {
          $r = $w.BoundingRect
          $gap = if ($null -ne $prevRight) { $r.X - $prevRight } else { 0.0 }
          $splitAt = [math]::Max($segH * 2.2, 48.0)
          if ($segText.Length -gt 0 -and $gap -gt $splitAt) {
            if ($maxX -gt $minX -and $maxY -gt $minY) {
              $null = $rows.Add([pscustomobject]@{
                text = ($segText -replace '\\s+','').Trim()
                x = [math]::Round($minX, 1); y = [math]::Round($minY, 1)
                width = [math]::Round($maxX - $minX, 1); height = [math]::Round($maxY - $minY, 1)
              })
            }
            $segText = ''; $minX = 999999.0; $minY = 999999.0; $maxX = 0.0; $maxY = 0.0; $segH = 0.0
          }
          $segText += $w.Text
          if ($r.X -lt $minX) { $minX = $r.X }
          if ($r.Y -lt $minY) { $minY = $r.Y }
          if (($r.X + $r.Width) -gt $maxX) { $maxX = $r.X + $r.Width }
          if (($r.Y + $r.Height) -gt $maxY) { $maxY = $r.Y + $r.Height }
          if ($r.Height -gt $segH) { $segH = $r.Height }
          $prevRight = $r.X + $r.Width
        }
        if ($segText.Length -gt 0 -and $maxX -gt $minX -and $maxY -gt $minY) {
          $null = $rows.Add([pscustomobject]@{
            text = ($segText -replace '\\s+','').Trim()
            x = [math]::Round($minX, 1); y = [math]::Round($minY, 1)
            width = [math]::Round($maxX - $minX, 1); height = [math]::Round($maxY - $minY, 1)
          })
        }
      }
      $status = if ($rows.Count -gt 0) { 'ok' } else { 'empty' }
    } catch {} finally {
      if ($bmp) { try { $bmp.Dispose() } catch {} }
      if ($writer) { try { $writer.Dispose() } catch {} }
      if ($stream) { try { $stream.Dispose() } catch {} }
    }
  }
  $json = ConvertTo-Json -InputObject @{status = $status; rows = @($rows)} -Compress
  [Console]::Out.WriteLine($json)
  [Console]::Out.Flush()
}
`;

export function createPersistentOcrWorker({root=null,executable=null,preferNative=Boolean(root||executable)}={}){
 let proc=null,dir=null,frameSeq=0,readyPromise=null,pending=null,disposed=false;
 let generation=0,requestQueue=Promise.resolve(),finishStartup=null;
 let nativeMode=false,nativeExecutable=null,nativeDisabled=false,lastOcrStatus='idle',engineMeta={engine:null,language:'',gray8:false};

 function failPending(err){
  if(!pending)return;
  const {reject,timer}=pending;pending=null;clearTimeout(timer);reject(err);
 }

 async function resolveNativeExecutable(){
  if(!preferNative||nativeDisabled||process.platform!=='win32')return null;
  if(nativeExecutable)return nativeExecutable;
  if(executable){
   try{const st=await fs.stat(executable);if(st.isFile()&&st.size>0){nativeExecutable=executable;return executable;}}catch{}
   return null;
  }
  if(!root)return null;
  const packaged=root.endsWith('app.asar');
  if(packaged){
   const candidate=path.join(path.dirname(root),'hex-ocr-worker.exe');
   try{const st=await fs.stat(candidate);if(st.isFile()&&st.size>0){nativeExecutable=candidate;return candidate;}}catch{}
   return null;
  }
  try{
   const built=await buildHexOcrWorker(path.join(root,'.local/hex-ocr-worker'),path.join(root,'electron/hex-ocr-worker.cs'));
   nativeExecutable=built;
   return built;
  }catch{
   return null;
  }
 }

 async function ensureStarted(){
  const gen=generation;
  if(disposed||process.platform!=='win32')return false;
  if(proc&&!proc.killed&&readyPromise)return readyPromise;

  const bin=await resolveNativeExecutable();
  if(disposed||gen!==generation)return false;

  engineMeta={engine:null,language:'',gray8:false};
  lastOcrStatus='unavailable';
  let command,args;
  if(bin){
   nativeMode=true;
   command=bin;
   args=[];
  }else{
   nativeMode=false;
   if(!dir){
    const newDir=await fs.mkdtemp(path.join(os.tmpdir(),'rift-hex-ocr-worker-'));
    try{
     if(disposed||gen!==generation)return false;
     await fs.writeFile(path.join(newDir,'worker.ps1'),OCR_WORKER_PS,'utf8');
     if(disposed||gen!==generation)return false;
     dir=newDir;
    }finally{
     if(dir!==newDir)await fs.rm(newDir,{recursive:true,force:true}).catch(()=>{});
    }
   }
   command='powershell.exe';
   args=['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',path.join(dir,'worker.ps1')];
  }

  let startupSettled=false;
  const startedInNative=nativeMode;
  const disableNativeOnStartupFailure=()=>{
   if(startedInNative&&!startupSettled&&!disposed){
    nativeDisabled=true;
    nativeExecutable=null;
    nativeMode=false;
   }
  };

  readyPromise=new Promise((resolve)=>{
   const done=ok=>{
    if(finishStartup!==done)return;
    finishStartup=null;
    startupSettled=true;
    clearTimeout(startTimer);
    if(ok)lastOcrStatus=engineMeta.engine===false?'no_language_pack':'ready';
    resolve(ok);
   };
   const child=spawn(command,args,{windowsHide:true,stdio:['pipe','pipe','ignore']});
   proc=child;
   let buffer='';
   const startTimer=setTimeout(()=>{
    if(proc===child){
     try{child.kill();}catch{}
     proc=null;readyPromise=null;
    }
    disableNativeOnStartupFailure();
    lastOcrStatus='timeout';
    done(false);
   },5000);
   finishStartup=done;
   startTimer.unref?.();
   // A child exiting during a write can emit an asynchronous pipe error.
   child.stdin.on('error',()=>{});
   child.stdout.setEncoding('utf8');
   child.stdout.on('data',chunk=>{
    if(proc!==child)return;
    buffer+=chunk;
    if(buffer.length>MAX_OCR_STDOUT_BUFFER){
     buffer='';
     lastOcrStatus='decode_error';
     try{child.kill();}catch{}
     if(proc===child){proc=null;readyPromise=null;}
     failPending(Error('OCR worker stdout overflow'));
     done(false);
     return;
    }
    let idx;
    while((idx=buffer.indexOf('\n'))>=0){
     const line=buffer.slice(0,idx).trim();
     buffer=buffer.slice(idx+1);
     if(!line)continue;
     if(line==='READY'||line.startsWith('READY ')){
      if(line.startsWith('READY ')){
       try{
        const meta=JSON.parse(line.slice(6));
        engineMeta={engine:meta.engine===true,language:String(meta.language||''),gray8:meta.gray8===true};
       }catch{}
      }
      done(true);
      continue;
     }
     if(pending){
      const {resolve:res,timer}=pending;pending=null;clearTimeout(timer);
      try{
       const parsed=JSON.parse(line);
       if(parsed&&!Array.isArray(parsed)&&Array.isArray(parsed.rows)){
        lastOcrStatus=String(parsed.status||(parsed.rows.length?'ok':'empty'));
        res({status:lastOcrStatus,rows:parsed.rows});
       }else{
        const rows=Array.isArray(parsed)?parsed:parsed?[parsed]:[];
        lastOcrStatus=rows.length?'ok':'empty';
        res({status:lastOcrStatus,rows});
       }
      }catch{
       lastOcrStatus='decode_error';
       res({status:lastOcrStatus,rows:[]});
      }
     }
    }
   });
   child.once('exit',()=>{
    disableNativeOnStartupFailure();
    done(false);
    if(proc===child){
     proc=null;readyPromise=null;
     lastOcrStatus='unavailable';
     failPending(Error('OCR worker exited'));
    }
   });
   child.once('error',()=>{
    disableNativeOnStartupFailure();
    done(false);
    if(proc===child){
     proc=null;readyPromise=null;
     lastOcrStatus='unavailable';
     failPending(Error('OCR worker spawn error'));
    }
   });
  });
  const ok=await readyPromise;
  if(!ok&&startedInNative&&nativeDisabled&&!disposed&&gen===generation){
   return ensureStarted();
  }
  return ok;
 }

 function warmup(){
  const gen=generation;
  const run=requestQueue.then(()=>gen===generation&&ensureStarted());
  requestQueue=run.catch(()=>{});
  return run;
 }

 function dispatchPayloadLine(child,payloadLine,timeoutMs){
  return new Promise(resolve=>{
   const req={resolve,reject:()=>resolve({status:lastOcrStatus,rows:[]}),timer:null};
   req.timer=setTimeout(()=>{
    if(pending!==req)return;
    pending=null;
    lastOcrStatus='timeout';
    if(proc===child){
     try{child.kill();}catch{}
     proc=null;readyPromise=null;
    }
    resolve({status:lastOcrStatus,rows:[]});
   },timeoutMs);
   req.timer.unref?.();
   pending=req;
   try{child.stdin.write(payloadLine);}catch{
    clearTimeout(req.timer);pending=null;
    lastOcrStatus='unavailable';resolve({status:lastOcrStatus,rows:[]});
   }
  });
 }

 function recognizeFrame(pngBuffer,{timeoutMs=1800}={}){
  const gen=generation;
  const exec=async()=>{
   if(disposed||gen!==generation||process.platform!=='win32')return {status:'unavailable',rows:[]};
   if(!Buffer.isBuffer(pngBuffer)||!pngBuffer.length||pngBuffer.length>MAX_OCR_PNG_BYTES){
    lastOcrStatus='decode_error';return {status:lastOcrStatus,rows:[]};
   }
   const ok=await ensureStarted();
   if(!ok||gen!==generation||!proc||proc.killed)return {status:lastOcrStatus,rows:[]};
   if(engineMeta.engine===false){lastOcrStatus='no_language_pack';return {status:lastOcrStatus,rows:[]};}
   const child=proc;
   let payloadLine;
   if(nativeMode){
    payloadLine='B64:'+pngBuffer.toString('base64')+'\n';
   }else{
    if(!dir)return {status:'unavailable',rows:[]};
    const imgFile=path.join(dir,`frame-${(frameSeq++)&1}.png`);
    await fs.writeFile(imgFile,pngBuffer);
    if(proc!==child||gen!==generation)return {status:'unavailable',rows:[]};
    payloadLine=imgFile+'\n';
   }
   return dispatchPayloadLine(child,payloadLine,timeoutMs);
  };
  const run=requestQueue.then(exec,exec);
  requestQueue=run.catch(()=>{});
  return run;
 }

 function recognizeGray8(grayBuffer,width,height,{timeoutMs=1800}={}){
  const gen=generation;
  const exec=async()=>{
   if(disposed||gen!==generation||process.platform!=='win32')return {status:'unavailable',rows:[]};
   const pixels=Number.isInteger(width)&&Number.isInteger(height)&&width>0&&height>0?width*height:0;
   if(!Buffer.isBuffer(grayBuffer)||!pixels||pixels>MAX_OCR_PIXELS||grayBuffer.length!==pixels||grayBuffer.length>MAX_OCR_PNG_BYTES){
    lastOcrStatus='decode_error';return {status:lastOcrStatus,rows:[]};
   }
   const ok=await ensureStarted();
   if(!ok||gen!==generation||!proc||proc.killed)return {status:lastOcrStatus,rows:[]};
   if(engineMeta.engine===false){lastOcrStatus='no_language_pack';return {status:lastOcrStatus,rows:[]};}
   if(!nativeMode||!engineMeta.gray8)return {status:'unavailable',rows:[]};
   return dispatchPayloadLine(proc,`GRAY8:${width}:${height}:${grayBuffer.toString('base64')}\n`,timeoutMs);
  };
  const run=requestQueue.then(exec,exec);
  requestQueue=run.catch(()=>{});
  return run;
 }

 async function recognizeLines(pngBuffer,options){
  return (await recognizeFrame(pngBuffer,options)).rows;
 }

 async function stop(){
  generation++;
  const target=proc,starting=!!finishStartup;
  finishStartup?.(false);
  proc=null;readyPromise=null;
  lastOcrStatus='unavailable';
  failPending(Error('OCR worker stopped'));
  if(target){
   try{target.stdin.write('EXIT\n');}catch{}
   try{target.stdin?.end?.();}catch{}
   target.stdin?.unref?.();
   target.stdout?.unref?.();
   target.unref?.();
   if(target.killed)return;
   const kill=()=>{try{target.kill();}catch{}};
   if(starting)kill();
   else{
    const timer=setTimeout(kill,250);
    timer.unref?.();
    target.once('exit',()=>clearTimeout(timer));
   }
  }
 }

 async function destroy(){
  disposed=true;
  await stop();
  if(dir){const d=dir;dir=null;await fs.rm(d,{recursive:true,force:true}).catch(()=>{});}
 }

 return {
  recognizeFrame,
  recognizeGray8,
  recognizeLines,
  warmup,
  isReady:()=>!!(proc&&!proc.killed),
  isNative:()=>nativeMode,
  supportsGray8:()=>Boolean(nativeMode&&engineMeta.gray8),
  lastStatus:()=>lastOcrStatus,
  engineInfo:()=>({...engineMeta}),
  stop,
  destroy,
 };
}

// Run Windows 10/11 built-in WinRT OCR on a batch of PNG buffers (zero extra models).
export async function recognizeCardTitlesWindows(pngBuffers,{timeoutMs=2400}={}){
 if(process.platform!=='win32'||!Array.isArray(pngBuffers)||!pngBuffers.length)return pngBuffers.map(()=>'');
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'rift-hex-ocr-'));
 try{
  const files=[];
  for(let i=0;i<pngBuffers.length;i++){
   const f=path.join(dir,`slot-${i}.png`);
   await fs.writeFile(f,pngBuffers[i]);
   files.push(f);
  }
  const scriptFile=path.join(dir,'ocr.ps1');
  await fs.writeFile(scriptFile,OCR_PS_SCRIPT,'utf8');
  return await new Promise(resolve=>{
   execFile('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',scriptFile,...files],{timeout:timeoutMs,windowsHide:true,maxBuffer:256*1024},(err,stdout)=>{
    if(err||!stdout?.trim())return resolve(pngBuffers.map(()=>''));
    try{
     const parsed=JSON.parse(stdout.trim());
     if(Array.isArray(parsed))return resolve(pngBuffers.map((_,i)=>String(parsed[i]||'')));
     if(typeof parsed==='string')return resolve([parsed,...pngBuffers.slice(1).map(()=>'')]);
    }catch{}
    resolve(pngBuffers.map(()=>''));
   });
  });
 }finally{
  await fs.rm(dir,{recursive:true,force:true}).catch(()=>{});
 }
}
