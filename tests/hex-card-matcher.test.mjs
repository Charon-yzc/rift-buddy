import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs/promises';
import game from '../data/game.json' with {type:'json'};
import {decodePng,loadAugmentTemplates,defaultHexCardSlots,matchHexCardsFromImage,matchAugmentByText,fuseCardRecognition,detectAugmentOffersFromOcrLines,computeBandSignature,bandSignatureChanged} from '../services/hex-card-matcher.mjs';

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

test('OCR recognizes a card row with single-character Chinese title errors',()=>{
 const augments=[
  {id:1,name:'虚幻武器'},
  {id:2,name:'珠光护手'},
  {id:3,name:'尤里卡'},
 ];
 const lines=['虚幻式器','珠光护于','尤里卡'].map((text,slot)=>({
  text,x:540+slot*360,y:460,width:120,height:24,
 }));
 const detected=detectAugmentOffersFromOcrLines(lines,augments);
 assert.equal(detected.visible,true);
 assert.deepEqual(detected.slots.map(slot=>slot.id),[1,2,3]);
 assert.deepEqual(detected.slots.map(slot=>slot.ocrScore),[0.705,0.705,1]);
});

test('short augment names embedded in unrelated description text do not match',()=>{
 const augments=[{id:1,name:'升级'},{id:2,name:'尤里卡'}];
 assert.deepEqual(matchAugmentByText('每次升级时都会获得额外的生命值',augments),[]);
 assert.deepEqual(matchAugmentByText('攻击时召唤尤里卡来强化你的护盾',augments),[]);
});

test('title-band signatures sample BGRA luminance and ignore small changes',()=>{
 const width=24,height=8;
 const band=value=>new Uint8Array(width*height*4).fill(value);
 const base=computeBandSignature(band(40),width,height);
 assert.ok(base instanceof Uint8Array);
 assert.equal(base.length,48);
 assert.ok(base.every(value=>value===40));
 assert.deepEqual(computeBandSignature(Uint8Array.of(0,0,255,255),1,1),Uint8Array.of(76));
 assert.equal(bandSignatureChanged(null,base),true);
 assert.equal(bandSignatureChanged(base,computeBandSignature(band(42),width,height)),false);
 const changed=computeBandSignature(band(43),width,height);
 assert.equal(bandSignatureChanged(base,changed),true);
 assert.equal(bandSignatureChanged(base,changed,3),false);
});

test('detectAugmentOffersFromOcrLines identifies 3-card rows across arbitrary HUD scales, wrapped 2-line titles, 2-of-3 geometric inference, and rejects non-aligned noise',()=>{
 const a0=game.augments.find(a=>a.id===1156); // 沃格勒特的巫师帽
 const a1=game.augments.find(a=>a.id===1030); // 尤里卡
 const a2=game.augments.find(a=>a.id===1048); // 珠光护手
 assert.ok(a0&&a1&&a2);

 // 1. Non-standard HUD scale (tighter horizontal spacing 0.25*H and lower Y=0.48*H) + wrapped 2-line title on left card
 const wrapped=detectAugmentOffersFromOcrLines([
  {text:a0.name.slice(0,4),x:600,y:500,width:140,height:24},
  {text:a0.name.slice(4),x:605,y:528,width:130,height:24},
  {text:a1.name,x:900,y:514,width:120,height:26},
  {text:a2.name,x:1170,y:514,width:120,height:26},
  // Extra HUD/description text that must be ignored
  {text:'选择强化符文',x:880,y:210,width:160,height:32},
  {text:'随机刷新',x:910,y:860,width:100,height:22},
 ],game.augments,{imageWidth:1920,imageHeight:1080});
 assert.equal(wrapped.visible,true);
 assert.deepEqual(wrapped.missingSlots,[]);
 assert.deepEqual(wrapped.slots.map(s=>s.id),[1156,1030,1048]);
 assert.ok(Math.abs(wrapped.geometry.normCentersX[1]-0.5)<0.02);

 // 2. Left + Right recognized -> infers missing center slot geometry cleanly
 const twoOfThree=detectAugmentOffersFromOcrLines([
  {text:a0.name,x:520,y:450,width:160,height:26},
  {text:a2.name,x:1240,y:452,width:160,height:26},
 ],game.augments,{imageWidth:1920,imageHeight:1080});
 assert.equal(twoOfThree.visible,true);
 assert.deepEqual(twoOfThree.missingSlots,[1]);
 assert.equal(twoOfThree.slots[0].id,1156);
 assert.equal(twoOfThree.slots[1],null);
 assert.equal(twoOfThree.slots[2].id,1048);
 assert.ok(Math.abs(twoOfThree.geometry.centersX[1]-960)<=4);

 // 3. Unrelated/non-aligned lines must not false-trigger
 const noise=detectAugmentOffersFromOcrLines([
  {text:a1.name,x:100,y:300,width:90,height:22},
  {text:a2.name,x:900,y:620,width:110,height:22},
 ],game.augments,{imageWidth:1920,imageHeight:1080});
 assert.equal(noise.visible,false);
});

test('fuseCardRecognition preserves a valid medium-confidence Chinese OCR match over a weak shifted icon match',()=>{
 const target=game.augments.find(a=>a.id===1048); // 珠光护手
 const wrong=game.augments.find(a=>a.id===1004); // 回归基本功
 const fused=fuseCardRecognition(
  {slot:0,best:{id:wrong.id,name:wrong.name,score:0.64},margin:0.04,candidates:[{id:wrong.id,name:wrong.name,score:0.64},{id:1030,name:'尤里卡',score:0.60}]},
  '珠光护于', // single-char OCR typo (~0.70 score)
  game.augments
 );
 assert.equal(fused.id,target.id);
 assert.equal(fused.method,'ocr');
});
