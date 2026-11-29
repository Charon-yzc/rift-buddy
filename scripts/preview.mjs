import http from 'node:http';
import './build-renderer.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {defaultState} from '../services/storage.mjs';
import {loadBuilds,loadHexBuilds} from '../services/build-cache.mjs';
import {loadPairStatistics} from '../services/pair-statistics.mjs';
import {loadRankings} from '../services/rankings-cache.mjs';
import {loadPatchNotes} from '../services/patch-notes.mjs';
import {loadAbilities} from '../services/abilities.mjs';
const root=path.resolve('.');
const manifest=JSON.parse(await fs.readFile(path.join(root,'package.json'),'utf8'));
const types={'.html':'text/html; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json; charset=utf-8','.png':'image/png','.svg':'image/svg+xml','.ico':'image/x-icon'};
const server=http.createServer(async(req,res)=>{
 try{
  const url=new URL(req.url,'http://127.0.0.1');
  if(req.method!=='GET'){res.writeHead(405);res.end();return;}
  if(url.pathname==='/api/bootstrap'){
   const data=JSON.parse(await fs.readFile(path.join(root,'data/game.json'),'utf8'));
   data.builds=await loadBuilds([path.join(root,'data')],data);
   data.pairStatistics=await loadPairStatistics(path.join(root,'data/pair-statistics.json'),data);
   data.rankings=await loadRankings([path.join(root,'data')],data);
   data.patchNotes=await loadPatchNotes(path.join(root,'data'),data);
   data.abilityReference=await loadAbilities(path.join(root,'data'),data);
   try{
    const spellsFile=JSON.parse(await fs.readFile(path.join(root,'data/spells.json'),'utf8'));
    data.spellbook=spellsFile.version===data.version?(spellsFile.champions||{}):{};
    if(spellsFile.version!==data.version)console.log(`spellbook ${spellsFile.version} != game ${data.version}; preview estimates use heuristics`);
   }catch{data.spellbook={};}
   data.hexBuilds=await loadHexBuilds([path.join(root,'data')],data);
   res.writeHead(200,{'Content-Type':types['.json'],'Cache-Control':'no-store'});res.end(JSON.stringify({data,state:defaultState(),desktop:false,version:manifest.version+'-preview'}));return;
  }
  const resource=url.pathname==='/'?'/src/index.html':decodeURIComponent(url.pathname);
  const filename=path.resolve(root,'.'+resource);
  const allowedDirs=['src','data/images','assets'].map(d=>path.resolve(root,d)+path.sep);
  const allowedFile=path.resolve(root,'data/hex-hero-observations.json');
  const inAllowedDir=file=>allowedDirs.some(d=>file.startsWith(d));
  if(!inAllowedDir(filename)&&filename!==allowedFile){res.writeHead(404);res.end('Not found');return;}
  const realFile=await fs.realpath(filename);
  if(!inAllowedDir(realFile)&&realFile!==await fs.realpath(allowedFile)){res.writeHead(403);res.end();return;}
  const bytes=await fs.readFile(realFile);res.writeHead(200,{'Content-Type':types[path.extname(filename)]||'application/octet-stream','Cache-Control':'no-cache'});res.end(bytes);
 }catch{res.writeHead(404);res.end('Not found');}
});
server.listen(Number(process.env.PORT)||4173,'127.0.0.1',()=>console.log('Preview ready at http://127.0.0.1:4173/src/index.html'));
