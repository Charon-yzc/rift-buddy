import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {generateKeyPairSync,sign} from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {checkBaselineFreshness} from '../scripts/sync-baselines.mjs';
import {createGenerationCoverage,GENERATION_NAMES,generationRelease} from '../services/data-generation.mjs';
import {cacheMissingImages} from '../services/image-cache.mjs';
import {BUILD_REGIONS,BUILD_TIERS} from '../src/core/build-source.mjs';
import {rankingKey} from '../src/core/rankings.mjs';

const origin='https://baselines.example.test';
const publishedAt='2026-11-18T12:00:00Z';
const clock=()=>Date.parse(publishedAt);
const local={version:'16.23.1',patch:'16.23'};
const {publicKey,privateKey}=generateKeyPairSync('ed25519');
const keys={fixture:publicKey.export({type:'spki',format:'pem'})};

function signedManifest({schema=3,...dates}={}){
 const {patch}=local;
 const sha256='1'.repeat(64),rawSha256='2'.repeat(64);
 const file={file:sha256+'.json.gz',sha256,bytes:1,rawSha256,rawBytes:1};
 const files=Object.fromEntries(GENERATION_NAMES.map(name=>[name,file]));
 const recipe={
  schema:1,baseSha256:rawSha256,builds:[`Ahri:mid:global:emerald_plus:${patch}`],hex:['Ahri'],
  rankings:BUILD_REGIONS.flatMap(region=>BUILD_TIERS.map(tier=>rankingKey(patch,{region:region.id,tier:tier.id}))).sort(),
 };
 const manifest={schema,...local,sequence:1,publishedAt,checkedAt:publishedAt,files,recipe,...dates};
 if(schema===3)manifest.coverage=createGenerationCoverage(recipe);
 manifest.release=generationRelease(manifest);
 const payload=Buffer.from(JSON.stringify(manifest));
 return {keyId:'fixture',payload:payload.toString('base64'),signature:sign(null,payload,privateKey).toString('base64')};
}

async function baselineFixture(t,game=local){
 const dataDir=await fs.mkdtemp(path.join(os.tmpdir(),'baseline-freshness-'));
 t.after(()=>fs.rm(dataDir,{recursive:true,force:true}));
 const file=path.join(dataDir,'game.json'),original=JSON.stringify(game);
 await fs.writeFile(file,original);
 return {
  check:fetcher=>checkBaselineFreshness({dataDir,origin,fetcher,keys,clock}),
  assertUnchanged:async()=>{
   assert.deepEqual(await fs.readdir(dataDir),['game.json']);
   assert.equal(await fs.readFile(file,'utf8'),original);
  },
 };
}

const serveV3=envelope=>async url=>{
 assert.equal(url,origin+'/v3/latest.json');
 return Response.json(envelope);
};

test('baseline freshness compares local game metadata with the signed latest manifest',async t=>{
 const {check,assertUnchanged}=await baselineFixture(t);
 assert.deepEqual(await check(serveV3(signedManifest())),{
  fresh:true,localVersion:local.version,localPatch:local.patch,
  remoteVersion:local.version,remotePatch:local.patch,remotePublishedAt:publishedAt,protocol:3,
 });
 await assertUnchanged();
});

for(const {name,game} of [
 {name:'patch',game:{...local,patch:'16.22'}},
 {name:'version within the same patch',game:{...local,version:'16.23.0'}},
]){
 test(`baseline freshness reports a stale local ${name}`,async t=>{
  const {check}=await baselineFixture(t,game);
  assert.deepEqual(await check(serveV3(signedManifest())),{
   fresh:false,localVersion:game.version,localPatch:game.patch,
   remoteVersion:local.version,remotePatch:local.patch,remotePublishedAt:publishedAt,protocol:3,
  });
 });
}

test('baseline freshness falls back to the signed v2 manifest when v3 returns 404',async t=>{
 const {check}=await baselineFixture(t);
 const requests=[];
 const result=await check(async url=>{
  requests.push(url);
  if(url===origin+'/v3/latest.json')return new Response(null,{status:404});
  assert.equal(url,origin+'/v2/latest.json');
  return Response.json(signedManifest({schema:2}));
 });
 assert.deepEqual(requests,[origin+'/v3/latest.json',origin+'/v2/latest.json']);
 assert.equal(result.fresh,true);
 assert.equal(result.protocol,2);
});

test('baseline freshness rejects an invalid v3 signature without trying v2',async t=>{
 const {check}=await baselineFixture(t);
 const envelope=signedManifest(),signature=Buffer.from(envelope.signature,'base64');
 signature[0]^=1;
 envelope.signature=signature.toString('base64');
 await assert.rejects(check(serveV3(envelope)),/签名校验失败/);
});

for(const field of ['publishedAt','checkedAt']){
 test(`baseline freshness rejects a future ${field} on a signed manifest`,async t=>{
  const {check}=await baselineFixture(t);
  const envelope=signedManifest({[field]:new Date(clock()+301_000).toISOString()});
  await assert.rejects(check(serveV3(envelope)),/Feed timestamp is in the future/);
 });
}

test('baseline image cache fills all bundled icon kinds and keeps files of at least 100 bytes',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'baseline-images-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const cd='https://raw.communitydragon.org/icons',dd='https://ddragon.leagueoflegends.com';
 const data={
  version:local.version,
  champions:[{id:'Ahri',icon:`${dd}/champion.png`}],
  items:{1:{id:1,maps:{},icon:`${dd}/item.png`}},
  runes:[{id:8000,icon:'tree.png',slots:[{runes:[{id:8005,icon:'rune.png'}]}]}],
  spells:{SummonerFlash:{image:{full:'flash.png'}}},
  augments:[{id:2,icon:`${cd}/augment.png`}],
  abilityReference:{champions:[{id:'Ahri',abilities:[{key:'Q',icon:`${dd}/ability.png`}]}]},
 };
 const champion=path.join(root,'champion/Ahri.png'),item=path.join(root,'item/1.png');
 const pngSignature=Buffer.from([137,80,78,71,13,10,26,10]);
 const existing=Buffer.concat([pngSignature,Buffer.alloc(92,1)]),download=Buffer.concat([pngSignature,Buffer.alloc(92,2)]);
 for(const file of [champion,item])await fs.mkdir(path.dirname(file),{recursive:true});
 await fs.writeFile(champion,existing);
 await fs.writeFile(item,Buffer.alloc(99));
 const expected=new Map([
  [`${dd}/item.png`,'item/1.png'],[`${dd}/cdn/img/tree.png`,'rune/8000.png'],[`${dd}/cdn/img/rune.png`,'rune/8005.png'],
  [`${dd}/cdn/${local.version}/img/spell/flash.png`,'spell/SummonerFlash.png'],
  [`${cd}/augment.png`,'augment/2.png'],[`${dd}/ability.png`,'ability/Ahri-Q.png'],
 ]);
 const requests=[];
 const {saved,failed,total}=await cacheMissingImages({
  root,bundleRoot:root,data,forOfflineBundle:true,
  fetchImage:async url=>{requests.push(url);return new Response(download);},
 });
 assert.deepEqual({saved,failed,total},{saved:6,failed:0,total:6});
 assert.deepEqual(requests.sort(),[...expected.keys()].sort());
 assert.deepEqual(await fs.readFile(champion),existing);
 for(const file of expected.values())assert.deepEqual(await fs.readFile(path.join(root,file)),download);
});

const packageUrl=new URL('../scripts/package.mjs',import.meta.url);
// Import the real package entry point in a child process and stop at the first build step.
const packageProbe=`
 import {registerHooks} from 'node:module';
 import {fileURLToPath} from 'node:url';
 const [packageUrl,outcome,...args]=process.argv.slice(1);
 process.argv=[process.execPath,fileURLToPath(packageUrl),...args];
 globalThis.fetch=async()=>{throw Error('Unexpected package test network request');};
 const freshness={
  fresh:outcome==='fresh',localVersion:'16.23.1',localPatch:'16.23',
  remoteVersion:outcome==='fresh'?'16.23.1':'16.24.1',remotePatch:outcome==='fresh'?'16.23':'16.24',
  remotePublishedAt:'2026-11-18T12:00:00Z',protocol:3,
 };
 const modules={
  './sync-baselines.mjs':"export async function checkBaselineFreshness(){" +
   " console.log('checked fixture freshness');" +
   (outcome==='unavailable'?" throw Error('fixture feed unavailable');":" return "+JSON.stringify(freshness)+";") +
   "}",
  './build-renderer.mjs':"console.log('entered renderer build'); process.exit(77);",
  './build-connection-launcher.mjs':"export function buildConnectionLauncher(){ throw Error('native build ran before renderer'); }",
  '@electron/packager':"export function packager(){ throw Error('packager ran before renderer'); }",
 };
 registerHooks({
  resolve(specifier,context,next){
   if(context.parentURL===packageUrl&&Object.hasOwn(modules,specifier)){
    return {url:'data:text/javascript,'+encodeURIComponent(modules[specifier]),shortCircuit:true};
   }
   return next(specifier,context);
  },
 });
 await import(packageUrl);
`;

function probePackage({flag,env='0',outcome='stale'}={}){
 const args=['--input-type=module','--eval',packageProbe,'--',packageUrl.href,outcome,...(flag?[flag]:[])];
 const result=spawnSync(process.execPath,args,{
  cwd:new URL('../',import.meta.url),encoding:'utf8',timeout:10_000,
  env:{...process.env,RIFT_BUDDY_ALLOW_STALE_DATA:env},
 });
 assert.ifError(result.error);
 return result;
}

test('packaging runs the freshness check and stops before renderer build when the local data are stale',()=>{
 const result=probePackage();
 assert.equal(result.status,1,result.stdout+result.stderr);
 assert.match(result.stdout,/checked fixture freshness/);
 assert.doesNotMatch(result.stdout,/entered renderer build/);
 assert.match(result.stderr,/16\.23\.1/);
 assert.match(result.stderr,/16\.24\.1/);
 assert.match(result.stderr,/pnpm sync-baselines[\s\S]*pnpm check[\s\S]*pnpm test/);
 assert.match(result.stderr,/--allow-stale-data[\s\S]*RIFT_BUDDY_ALLOW_STALE_DATA=1/);
});

test('packaging proceeds after checking current baseline data',()=>{
 const result=probePackage({outcome:'fresh'});
 assert.equal(result.status,77,result.stdout+result.stderr);
 assert.match(result.stdout,/checked fixture freshness[\s\S]*entered renderer build/);
});

test('packaging stops before building when baseline freshness cannot be verified',()=>{
 const result=probePackage({outcome:'unavailable'});
 assert.equal(result.status,1,result.stdout+result.stderr);
 assert.doesNotMatch(result.stdout,/entered renderer build/);
 assert.match(result.stderr,/fixture feed unavailable/);
 assert.match(result.stderr,/无法验证[\s\S]*--allow-stale-data[\s\S]*RIFT_BUDDY_ALLOW_STALE_DATA=1/);
});

for(const {name,flag,env} of [
 {name:'--allow-stale-data',flag:'--allow-stale-data'},
 {name:'RIFT_BUDDY_ALLOW_STALE_DATA=1',env:'1'},
]){
 test(`packaging proceeds with stale data when using ${name}`,()=>{
  const result=probePackage({flag,env});
  assert.equal(result.status,77,result.stdout+result.stderr);
  assert.match(result.stdout,/entered renderer build/);
  assert.doesNotMatch(result.stdout,/checked fixture freshness/);
 });
}
