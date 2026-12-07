import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {MAX_PATCH_NOTES,preferredPatchNotes,validPatchNotes} from '../src/core/patch-notes.mjs';
import {MAX_DELTA_PACKAGES,appendDeltaPackage,pruneDeltaFiles,archiveReleaseBase,listRecentBaseVersions,payloadManifest,installManifestText,INSTALL_MANIFEST} from '../scripts/installer-payload.mjs';
import {pruneRelayDownloads} from '../scripts/prune-relay-downloads.mjs';
import {pruneServerBuilds,loadServerSeed} from '../services/server-data-collector.mjs';
import {buildSourceKey,DEFAULT_BUILD_SOURCE} from '../src/core/build-source.mjs';
import {deltaFileName,setupFileName} from '../src/core/app-update.mjs';
import {fileURLToPath} from 'node:url';

const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');

test('game patch notes automatically cap to the 10 most recent patches',async()=>{
 assert.equal(MAX_PATCH_NOTES,10);
 const game=JSON.parse(await fs.readFile(new URL('../data/game.json',import.meta.url)));
 const makePatch=n=>({
  patch:`16.${n}`,officialPatch:`26.${n}`,publishedAt:`2026-10-${String(Math.max(1,n)).padStart(2,'0')}T19:00:00.000Z`,
  sourceURL:`https://www.leagueoflegends.com/en-us/news/game-updates/league-of-legends-patch-26-${n}-notes/`,
  mode:'rift',champions:[{champion:'Ahri',direction:'buff',changes:[{field:'Q',before:'40',after:'50',direction:'buff'}]}],items:[],systems:[],
 });
 const newer={schema:1,scope:'summoners-rift',patches:[22,21,20,19,18,17].map(makePatch)};
 const older={schema:1,scope:'summoners-rift',patches:[16,15,14,13,12,11].map(makePatch)};
 const merged=preferredPatchNotes(game,newer,older);
 assert.equal(merged.patches.length,10);
 assert.deepEqual(merged.patches.map(p=>p.patch),['16.22','16.21','16.20','16.19','16.18','16.17','16.16','16.15','16.14','16.13']);
 assert.equal(validPatchNotes(merged,game),true);
 assert.equal(validPatchNotes({...merged,patches:[...merged.patches,makePatch(12)]},game),false);
});

test('appendDeltaPackage and pruneDeltaFiles keep only the 10 newest incremental patches and delete older ones',async t=>{
 assert.equal(MAX_DELTA_PACKAGES,10);
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'rift-delta-cap-'));
 t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const target='1.0.20';
 let manifest=null;
 for(let i=1;i<=12;i++){
  const from=`1.0.${i}`,file=deltaFileName(from,target),bytes=Buffer.from(`patch-${i}`);
  await fs.writeFile(path.join(dir,file),bytes);
  const entry={from,baseManifestSha256:'a'.repeat(64),file,bytes:bytes.length,sha256:sha(bytes)};
  manifest=appendDeltaPackage(manifest?JSON.stringify(manifest):null,entry,target);
 }
 assert.equal(manifest.packages.length,10);
 assert.deepEqual(manifest.packages.map(p=>p.from),['1.0.3','1.0.4','1.0.5','1.0.6','1.0.7','1.0.8','1.0.9','1.0.10','1.0.11','1.0.12']);
 const removed=await pruneDeltaFiles(dir,manifest);
 assert.deepEqual(removed.sort(),[deltaFileName('1.0.1',target),deltaFileName('1.0.2',target)].sort());
 const remaining=await fs.readdir(dir);
 assert.equal(remaining.length,10);
});

test('pruneServerBuilds currentOnly removes obsolete older-patch builds completely',async()=>{
 const seed=await loadServerSeed(fileURLToPath(new URL('../data/',import.meta.url)));
 const entries=structuredClone(seed.builds.entries);
 const sample=Object.values(entries)[0];
 const oldRef={...structuredClone(sample),patch:'16.21',role:'support'};
 const oldKey=buildSourceKey(oldRef.champion,oldRef.role,DEFAULT_BUILD_SOURCE,'16.21');
 entries[oldKey]=oldRef;
 assert.ok(pruneServerBuilds(entries,seed.game,{currentOnly:false})[oldKey]);
 assert.equal(pruneServerBuilds(entries,seed.game,{currentOnly:true})[oldKey],undefined);
});

test('pruneRelayDownloads keeps only the latest release directory and newest 10 patches while preserving media',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'rift-relay-prune-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const version='1.0.20';
 const activeDir=path.join(root,'v'+version),oldDir=path.join(root,'v1.0.19'),mediaDir=path.join(root,'media');
 await fs.mkdir(activeDir,{recursive:true});await fs.mkdir(oldDir,{recursive:true});await fs.mkdir(mediaDir,{recursive:true});
 await fs.writeFile(path.join(oldDir,'RiftBuddy-1.0.19-Setup.exe'),'old');
 await fs.writeFile(path.join(mediaDir,'cover.png'),'keep-me');
 const setupBytes=Buffer.from('setup-1.0.20');
 const setupName=setupFileName(version);
 await fs.writeFile(path.join(activeDir,setupName),setupBytes);
 const patches=[];
 for(let i=1;i<=12;i++){
  const from=`1.0.${i}`,file=deltaFileName(from,version),b=Buffer.from(`p-${i}`);
  await fs.writeFile(path.join(activeDir,file),b);
  patches.push({from,baseManifestSha256:'b'.repeat(64),file,bytes:b.length,sha256:sha(b)});
 }
 await fs.writeFile(path.join(root,'latest.json'),JSON.stringify({
  schema:1,version,file:setupName,bytes:setupBytes.length,sha256:sha(setupBytes),
  incremental:patches[11],incrementalPackages:patches,
 }));
 const report=await pruneRelayDownloads(root);
 assert.deepEqual(report.removedDirs,['v1.0.19']);
 assert.equal(report.keptPatches,10);
 assert.deepEqual(report.removedPatches.sort(),[deltaFileName('1.0.1',version),deltaFileName('1.0.2',version)].sort());
 assert.equal(await fs.readFile(path.join(mediaDir,'cover.png'),'utf8'),'keep-me');
 const updated=JSON.parse(await fs.readFile(path.join(root,'latest.json'),'utf8'));
 assert.equal(updated.incrementalPackages.length,10);
 assert.equal(updated.incrementalPackages[0].from,'1.0.12');
 assert.equal(updated.incrementalPackages[9].from,'1.0.3');
});

test('archiveReleaseBase retains current + 10 recent older bases and listRecentBaseVersions picks the exact 10 older targets',async t=>{
 const work=await fs.mkdtemp(path.join(os.tmpdir(),'rift-bases-'));
 t.after(()=>fs.rm(work,{recursive:true,force:true}));
 const basesRoot=path.join(work,'bases');
 for(let i=1;i<=13;i++){
  const ver=`1.0.${i}`,src=path.join(work,`src-${i}`);
  await fs.mkdir(src,{recursive:true});
  await fs.writeFile(path.join(src,'app.txt'),`payload-${i}`);
  const manifest=await payloadManifest(src,ver);
  await fs.writeFile(path.join(src,INSTALL_MANIFEST),installManifestText(manifest));
  await archiveReleaseBase(src,ver,{basesRoot});
 }
 const dirs=(await fs.readdir(basesRoot)).sort();
 // Keeps 1.0.13 (current) + 1.0.3..1.0.12 (10 older bases) = 11 total; 1.0.1 & 1.0.2 pruned!
 assert.equal(dirs.length,11);
 assert.equal(dirs.includes('v1.0.1'),false);
 assert.equal(dirs.includes('v1.0.2'),false);
 assert.equal(dirs.includes('v1.0.13'),true);
 const recent=await listRecentBaseVersions(basesRoot,'1.0.13');
 assert.deepEqual(recent.map(r=>r.version),['1.0.12','1.0.11','1.0.10','1.0.9','1.0.8','1.0.7','1.0.6','1.0.5','1.0.4','1.0.3']);
});
