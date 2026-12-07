// Runs node --test with an isolated per-run TEMP directory that is always removed on exit,
// preventing mkdtemp test fixtures from accumulating in the user's system %TEMP%.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';

const extraArgs=process.argv.slice(2);
const hasExplicitFiles=extraArgs.some(arg=>!arg.startsWith('-'));
const testFiles=hasExplicitFiles?[]:fs.readdirSync('tests').filter(name=>name.endsWith('.test.mjs')).sort().map(name=>path.join('tests',name));
const tmpRoot=path.join(os.tmpdir(),`rb-test-${crypto.randomBytes(4).toString('hex')}`);
fs.mkdirSync(tmpRoot,{recursive:true});

let cleaned=false;
function cleanup(){
 if(cleaned)return;
 cleaned=true;
 try{fs.rmSync(tmpRoot,{recursive:true,force:true,maxRetries:5,retryDelay:100});}catch{}
}

const child=spawn(process.execPath,['--test','--test-concurrency=4',...extraArgs,...testFiles],{
 stdio:'inherit',
 env:{...process.env,TEMP:tmpRoot,TMP:tmpRoot,TMPDIR:tmpRoot},
});

for(const signal of ['SIGINT','SIGTERM']){
 process.on(signal,()=>{
  try{child.kill(signal);}catch{}
  cleanup();
  process.exit(signal==='SIGINT'?130:143);
 });
}

child.once('error',error=>{
 cleanup();
 console.error(error);
 process.exit(1);
});

child.once('exit',(code,signal)=>{
 cleanup();
 if(signal)process.kill(process.pid,signal);
 process.exit(code??1);
});
