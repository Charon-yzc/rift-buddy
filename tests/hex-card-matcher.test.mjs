import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs/promises';
import game from '../data/game.json' with {type:'json'};
import {decodePng,loadAugmentTemplates,defaultHexCardSlots,matchHexCardsFromImage,matchAugmentByText,fuseCardRecognition} from '../services/hex-card-matcher.mjs';

function compositeIconsIntoCanvas(width,height,placements){
 const data=new Uint8Array(width*height*4);
 // Fill dark blue-teal game background
 for(let i=0;i<width*height;i++){data[i*4]=14;data[i*4+1]=24;data[i*4+2]=36;data[i*4+3]=255;}
 for(const {img,x,y,size,brightness=1,borderColor=null} of placements){
  for(let py=0;py<size;py++){
   const dy=y+py;if(dy<0||dy>=height)continue;
   for(let px=0;px<size;px++){
    const dx=x+px;if(dx<0||dx>=width)continue;
    const u=(px+0.5)/size-0.5,v=(py+0.5)/size-0.5,r2=u*u+v*v;
    const dst=(dy*width+dx)*4;
    if(borderColor&&r2>0.43*0.43&&r2<=0.5*0.5){
     data[dst]=borderColor[0];data[dst+1]=borderColor[1];data[dst+2]=borderColor[2];data[dst+3]=255;
     continue;
    }
    if(r2>0.5*0.5)continue;
    const sx=Math.min(img.width-1,Math.floor((px/size)*img.width));
    const sy=Math.min(img.height-1,Math.floor((py/size)*img.height));
    const src=(sy*img.width+sx)*4;
    const alpha=img.data[src+3]/255;
    const tint=borderColor||[240,220,170];
    const sr=img.data[src]*brightness*(tint[0]/255),sg=img.data[src+1]*brightness*(tint[1]/255),sb=img.data[src+2]*brightness*(tint[2]/255);
    data[dst]=Math.min(255,Math.round(data[dst]*(1-alpha)+sr*alpha));
    data[dst+1]=Math.min(255,Math.round(data[dst+1]*(1-alpha)+sg*alpha));
    data[dst+2]=Math.min(255,Math.round(data[dst+2]*(1-alpha)+sb*alpha));
    data[dst+3]=255;
   }
  }
 }
 return {width,height,data,format:'rgba'};
}

test('loadAugmentTemplates loads all local augment PNG icons and matches synthetic 3-card 1080p & 21:9 layouts with frame & brightness shift',async()=>{
 const imageDir=path.resolve('data/images/augment');
 const templates=await loadAugmentTemplates({imageDir,augments:game.augments});
 assert.ok(templates.length>=150,`expected >=150 augment templates, got ${templates.length}`);

 const pickIds=[1030,1048,1004].filter(id=>templates.some(t=>t.id===id));
 assert.equal(pickIds.length,3);
 const imgs=await Promise.all(pickIds.map(async id=>decodePng(await fs.readFile(path.join(imageDir,`${id}.png`)))));

 for(const [w,h] of [[1920,1080],[2560,1080]]){
  const slots=defaultHexCardSlots(w,h);
  // Shift each card slightly (+/-12px), scale slightly, add gold metallic frame & brightness shift
  const canvas=compositeIconsIntoCanvas(w,h,slots.map((s,i)=>({
   img:imgs[i],
   x:s.iconRect.x+(i===0?-10:i===2?12:4),
   y:s.iconRect.y+(i===1?10:-8),
   size:Math.round(s.iconRect.width*(i===0?0.92:i===1?1.08:1.0)),
   brightness:i===0?0.85:i===1?1.15:0.95,
   borderColor:[212,175,55],
  })));
  const start=performance.now();
  const matched=matchHexCardsFromImage(canvas,templates);
  const elapsed=performance.now()-start;
  assert.equal(matched.length,3);
  for(let i=0;i<3;i++){
   assert.ok(matched[i].candidates.some(c=>c.id===pickIds[i]&&c.score>=0.85),`resolution ${w}x${h} slot ${i} expected ${pickIds[i]} in top candidates, got ${JSON.stringify(matched[i].candidates)}`);
   // Shared-icon twins (e.g., 1030 Eureka vs 2087 Archmage) are cleanly broken by OCR title text.
   const ocrTitle=i===0?game.augments.find(a=>a.id===pickIds[0]).name:'';
   const fused=fuseCardRecognition(matched[i],ocrTitle,game.augments);
   assert.equal(fused.id,pickIds[i]);
   assert.equal(fused.confidence,'high');
  }
  assert.ok(elapsed<2500,`matching should be fast, took ${elapsed.toFixed(1)}ms`);
 }
});

test('fuseCardRecognition combines OCR text with icon match and rescues occluded icons via strong OCR',()=>{
 const target=game.augments.find(a=>a.id===1048);
 assert.ok(target);
 const textHits=matchAugmentByText(target.name+' 棱彩',game.augments);
 assert.equal(textHits[0]?.id,1048);
 const rescued=fuseCardRecognition({slot:1,best:{id:1004,name:'回归基本功',score:0.35},margin:0.01,candidates:[{id:1004,name:'回归基本功',score:0.35}]},target.name,game.augments);
 assert.equal(rescued.id,1048);
 assert.equal(rescued.confidence,'high');
 assert.equal(rescued.method,'ocr');
});
