import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {execFile} from 'node:child_process';

const OCR_PS_SCRIPT=`
param([string[]]$Files)
$ErrorActionPreference = 'Stop'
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
$engine = $null
try {
  $zh = [Windows.Globalization.Language]::new('zh-Hans-CN')
  if ([Windows.Media.Ocr.OcrEngine]::IsLanguageSupported($zh)) { $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($zh) }
} catch {}
if (-not $engine) { $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages() }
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
