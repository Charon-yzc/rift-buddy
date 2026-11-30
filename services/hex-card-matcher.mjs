import fs from 'node:fs/promises';
import path from 'node:path';
import {inflateSync} from 'node:zlib';

const FEATURE_SIZE=16;
const MASK_POINTS=[];
for(let y=0;y<FEATURE_SIZE;y++){
 for(let x=0;x<FEATURE_SIZE;x++){
  const u=(x+0.5)/FEATURE_SIZE-0.5,v=(y+0.5)/FEATURE_SIZE-0.5;
  // Circular inner mask ignores the Silver/Gold/Prismatic card border frame.
  if(u*u+v*v<=0.36*0.36)MASK_POINTS.push([x,y]);
 }
}
export const FEATURE_LENGTH=MASK_POINTS.length;

const paeth=(a,b,c)=>{const p=a+b-c,pa=Math.abs(p-a),pb=Math.abs(p-b),pc=Math.abs(p-c);return pa<=pb&&pa<=pc?a:pb<=pc?b:c;};

// Minimal RFC-2083 PNG decoder supporting 8-bit RGB, RGBA, Grayscale, Gray+Alpha, Indexed.
export function decodePng(buffer){
 if(!Buffer.isBuffer(buffer)||buffer.length<33||buffer.readUInt32BE(0)!==0x89504e47||buffer.readUInt32BE(4)!==0x0d0a1a0a)throw Error('无效的 PNG 图像');
 let width=0,height=0,bitDepth=0,colorType=0,palette=null,trns=null;
 const idat=[];
 for(let offset=8;offset+12<=buffer.length;){
  const length=buffer.readUInt32BE(offset),type=buffer.toString('ascii',offset+4,offset+8),start=offset+8,end=start+length;
  if(end+4>buffer.length)break;
  if(type==='IHDR'){
   width=buffer.readUInt32BE(start);height=buffer.readUInt32BE(start+4);
   bitDepth=buffer[start+8];colorType=buffer[start+9];
   if(bitDepth!==8||buffer[start+12]!==0)throw Error('暂不支持隔行或非8位 PNG');
  }else if(type==='PLTE'){palette=buffer.subarray(start,end);}
  else if(type==='tRNS'){trns=buffer.subarray(start,end);}
  else if(type==='IDAT'){idat.push(buffer.subarray(start,end));}
  else if(type==='IEND')break;
  offset=end+4;
 }
 if(!width||!height||!idat.length)throw Error('PNG 缺少图像数据');
 const bpp=colorType===6?4:colorType===2?3:colorType===4?2:colorType===0||colorType===3?1:0;
 if(!bpp)throw Error('不支持的 PNG 色彩类型');
 const stride=width*bpp,raw=inflateSync(Buffer.concat(idat));
 if(raw.length<height*(stride+1))throw Error('PNG 解压数据长度不足');
 const recon=new Uint8Array(height*stride);
 for(let y=0;y<height;y++){
  const filter=raw[y*(stride+1)],rowIn=y*(stride+1)+1,rowOut=y*stride;
  for(let i=0;i<stride;i++){
   const x=raw[rowIn+i],a=i>=bpp?recon[rowOut+i-bpp]:0,b=y>0?recon[rowOut-stride+i]:0,c=y>0&&i>=bpp?recon[rowOut-stride+i-bpp]:0;
   recon[rowOut+i]=(filter===0?x:filter===1?x+a:filter===2?x+b:filter===3?x+((a+b)>>1):filter===4?x+paeth(a,b,c):x)&255;
  }
 }
 const rgba=new Uint8Array(width*height*4);
 for(let y=0;y<height;y++){
  for(let x=0;x<width;x++){
   const dst=(y*width+x)*4,src=y*stride+x*bpp;
   if(colorType===6){rgba[dst]=recon[src];rgba[dst+1]=recon[src+1];rgba[dst+2]=recon[src+2];rgba[dst+3]=recon[src+3];}
   else if(colorType===2){rgba[dst]=recon[src];rgba[dst+1]=recon[src+1];rgba[dst+2]=recon[src+2];rgba[dst+3]=255;}
   else if(colorType===4){rgba[dst]=rgba[dst+1]=rgba[dst+2]=recon[src];rgba[dst+3]=recon[src+1];}
   else if(colorType===0){rgba[dst]=rgba[dst+1]=rgba[dst+2]=recon[src];rgba[dst+3]=255;}
   else if(colorType===3&&palette){const idx=recon[src]*3;rgba[dst]=palette[idx]||0;rgba[dst+1]=palette[idx+1]||0;rgba[dst+2]=palette[idx+2]||0;rgba[dst+3]=trns&&recon[src]<trns.length?trns[recon[src]]:255;}
  }
 }
 return {width,height,data:rgba,format:'rgba'};
}

// Extract mean-centered unit-norm circular luminance silhouette descriptor.
// Luminance-only shape matching is invariant to Silver/Gold/Prismatic icon tinting.
export function extractIconFeature(image,rect=null){
 const {width,height,data,format='rgba'}=image;
 const rx=rect?Math.max(0,rect.x):0,ry=rect?Math.max(0,rect.y):0;
 const rw=rect?Math.min(width-rx,rect.width):width,rh=rect?Math.min(height-ry,rect.height):height;
 if(rw<4||rh<4)return null;
 const bgra=format==='bgra',vec=new Float32Array(FEATURE_LENGTH);
 let sum=0;
 const n=MASK_POINTS.length;
 const cellW=rw/FEATURE_SIZE,cellH=rh/FEATURE_SIZE;
 for(let i=0;i<n;i++){
  const [gx,gy]=MASK_POINTS[i];
  let lum=0;
  for(const oy of [0.25,0.75]){
   const sy=Math.max(0,Math.min(height-1,Math.floor(ry+(gy+oy)*cellH)));
   for(const ox of [0.25,0.75]){
    const sx=Math.max(0,Math.min(width-1,Math.floor(rx+(gx+ox)*cellW)));
    const idx=(sy*width+sx)*4;
    const r=bgra?data[idx+2]:data[idx],g=data[idx+1],b=bgra?data[idx]:data[idx+2],a=data[idx+3]/255;
    lum+=(0.299*r+0.587*g+0.114*b)/255*a;
   }
  }
  lum*=0.25;
  vec[i]=lum;
  sum+=lum;
 }
 const mean=sum/n;
 let normSq=0;
 for(let i=0;i<n;i++){
  const d=vec[i]-mean;
  vec[i]=d;
  normSq+=d*d;
 }
 if(normSq<1e-6)return null;
 const inv=1/Math.sqrt(normSq);
 for(let i=0;i<n;i++)vec[i]*=inv;
 return vec;
}

export function cosineSimilarity(a,b){
 if(!a||!b||a.length!==b.length)return -1;
 let sum=0;for(let i=0;i<a.length;i++)sum+=a[i]*b[i];
 return sum;
}

export async function loadAugmentTemplates({imageDir,augments=[],includeDisabled=false}){
 const templates=[];
 const seen=new Set();
 for(const aug of augments){
  if(!aug?.id||seen.has(aug.id)||!includeDisabled&&aug.catalogEnabled===false)continue;
  seen.add(aug.id);
  const file=path.join(imageDir,`${aug.id}.png`);
  try{
   const bytes=await fs.readFile(file);
   const img=decodePng(bytes);
   const feature=extractIconFeature(img);
   if(feature)templates.push({id:aug.id,name:aug.name,rarity:aug.rarity||null,feature});
  }catch{}
 }
 return templates;
}

export function matchIconFeature(feature,templates,topK=3){
 if(!feature||!templates?.length)return [];
 const scored=[];
 for(const t of templates){
  const score=cosineSimilarity(feature,t.feature);
  scored.push({id:t.id,name:t.name,rarity:t.rarity,score:Math.round(score*10000)/10000});
 }
 scored.sort((a,b)=>b.score-a.score);
 return scored.slice(0,topK);
}

// Compute nominal 3-card icon & title ROIs relative to game window height (scales across 16:9, 16:10, 21:9).
export function defaultHexCardSlots(width,height){
 const cx=width/2,unit=height;
 const offsets=[-0.345,0,0.345];
 const iconSize=Math.round(unit*0.095);
 const iconCenterY=Math.round(unit*0.315);
 const titleWidth=Math.round(unit*0.26);
 const titleHeight=Math.round(unit*0.075);
 const titleTop=Math.round(unit*0.38);
 return offsets.map((dx,index)=>{
  const centerX=Math.round(cx+dx*unit);
  return {
   slot:index,
   iconRect:{x:Math.max(0,Math.round(centerX-iconSize/2)),y:Math.max(0,Math.round(iconCenterY-iconSize/2)),width:iconSize,height:iconSize},
   titleRect:{x:Math.max(0,Math.round(centerX-titleWidth/2)),y:Math.max(0,titleTop),width:Math.min(width,titleWidth),height:Math.min(height-titleTop,titleHeight)},
   centerX,iconCenterY,
  };
 });
}

// Ultra-fast presence probe (~5-10ms) used by the background watcher to detect
// whether the 3-card augment selection popup is currently visible on screen.
export function quickDetectHexCards(image,templates,{slots=null,minScore=0.68,minHits=2}={}){
 const resolvedSlots=slots||defaultHexCardSlots(image.width,image.height);
 const unit=image.height;
 let hits=0,bestOverall=0;
 const slotScores=[];
 for(const slot of resolvedSlots){
  const baseCx=slot.iconRect.x+slot.iconRect.width/2,baseCy=slot.iconRect.y+slot.iconRect.height/2;
  const w=slot.iconRect.width,h=slot.iconRect.height;
  let slotBest=0,slotId=null;
  for(const dy of [-0.016,0,0.016]){
   for(const dx of [-0.012,0,0.012]){
    const x=Math.max(0,Math.min(image.width-w,Math.round(baseCx+dx*unit-w/2)));
    const y=Math.max(0,Math.min(image.height-h,Math.round(baseCy+dy*unit-h/2)));
    const feat=extractIconFeature(image,{x,y,width:w,height:h});
    if(!feat)continue;
    const top=matchIconFeature(feat,templates,1)[0];
    if(top&&top.score>slotBest){slotBest=top.score;slotId=top.id;}
   }
  }
  if(slotBest>=minScore)hits++;
  if(slotBest>bestOverall)bestOverall=slotBest;
  slotScores.push({slot:slot.slot,id:slotId,score:Math.round(slotBest*10000)/10000});
 }
 const visible=hits>=minHits||(hits>=1&&slotScores.every(s=>s.score>=minScore-0.06));
 return {visible,hits,bestOverall:Math.round(bestOverall*10000)/10000,slotScores};
}

export function matchSingleHexCardSlot(image,templates,slot,{searchGrid=true}={}){
 const unit=image.height;
 const scoreRect=(x,y,w,h)=>{
  const feat=extractIconFeature(image,{x,y,width:w,height:h});
  if(!feat)return null;
  const candidates=matchIconFeature(feat,templates,5);
  return candidates[0]?{x,y,w,h,best:candidates[0],candidates}:null;
 };
 const baseCx=slot.iconRect.x+slot.iconRect.width/2;
 const baseCy=slot.iconRect.y+slot.iconRect.height/2;
 let bestHit=null;
 if(!searchGrid){
  bestHit=scoreRect(slot.iconRect.x,slot.iconRect.y,slot.iconRect.width,slot.iconRect.height);
 }else{
  const seeds=[];
  const dSteps=[-0.032,-0.024,-0.016,-0.008,0,0.008,0.016,0.024,0.032];
  for(const scale of [0.86,1.0,1.14]){
   const w=Math.max(12,Math.round(slot.iconRect.width*scale));
   const h=Math.max(12,Math.round(slot.iconRect.height*scale));
   const perScale=[];
   for(const dx of dSteps){
    for(const dy of dSteps){
     const x=Math.max(0,Math.min(image.width-w,Math.round(baseCx+dx*unit-w/2)));
     const y=Math.max(0,Math.min(image.height-h,Math.round(baseCy+dy*unit-h/2)));
     const hit=scoreRect(x,y,w,h);
     if(hit)perScale.push(hit);
    }
   }
   perScale.sort((a,b)=>b.best.score-a.best.score);
   seeds.push(...perScale.slice(0,2));
  }
  seeds.sort((a,b)=>b.best.score-a.best.score);
  bestHit=seeds[0]||null;
  const fineStep=Math.max(2,Math.round(unit*0.004));
  for(const seed of seeds){
   const seedCx=seed.x+seed.w/2,seedCy=seed.y+seed.h/2;
   for(const scale of [0.94,1.0,1.06]){
    const w=Math.max(12,Math.round(seed.w*scale)),h=Math.max(12,Math.round(seed.h*scale));
    for(const ox of [-fineStep,0,fineStep]){
     for(const oy of [-fineStep,0,fineStep]){
      const x=Math.max(0,Math.min(image.width-w,Math.round(seedCx+ox-w/2)));
      const y=Math.max(0,Math.min(image.height-h,Math.round(seedCy+oy-h/2)));
      const hit=scoreRect(x,y,w,h);
      if(hit&&(!bestHit||hit.best.score>bestHit.best.score))bestHit=hit;
     }
    }
   }
  }
 }
 const bestTop=bestHit?.best||null,bestCandidates=bestHit?.candidates||[];
 const margin=bestCandidates.length>=2?Math.round((bestCandidates[0].score-bestCandidates[1].score)*10000)/10000:bestTop?.score||0;
 return {
  slot:slot.slot,
  iconRect:bestHit?{x:bestHit.x,y:bestHit.y,width:bestHit.w,height:bestHit.h}:slot.iconRect,
  titleRect:slot.titleRect,
  best:bestTop,
  margin,
  candidates:bestCandidates,
 };
}

export function matchHexCardsFromImage(image,templates,{slots=null,searchGrid=true}={}){
 const resolvedSlots=slots||defaultHexCardSlots(image.width,image.height);
 return resolvedSlots.map(slot=>matchSingleHexCardSlot(image,templates,slot,{searchGrid}));
}

const normalizeName=text=>String(text||'').toLowerCase().replace(/[\s·•:：\-—_'"“”‘’()（）\[\]【】,.，。!?！？]/g,'');
function levenshteinSimilarity(a,b){
 const row=new Uint16Array(b.length+1);
 for(let j=0;j<=b.length;j++)row[j]=j;
 for(let i=1;i<=a.length;i++){
  let diagonal=row[0];
  row[0]=i;
  for(let j=1;j<=b.length;j++){
   const above=row[j];
   row[j]=Math.min(above+1,row[j-1]+1,diagonal+Number(a[i-1]!==b[j-1]));
   diagonal=above;
  }
 }
 return 1-row[b.length]/Math.max(a.length,b.length);
}

function diceSimilarity(a,b){
 if(a===b)return 1;
 const minLen=Math.min(a.length,b.length),maxLen=Math.max(a.length,b.length);
 if(minLen<2)return 0;
 const ratio=minLen/maxLen;
 if(ratio>=0.65&&(a.includes(b)||b.includes(a)))return Math.min(0.96,ratio+0.25);
 const grams=new Map();
 for(let i=0;i<a.length-1;i++){const g=a.slice(i,i+2);grams.set(g,(grams.get(g)||0)+1);}
 let overlap=0;
 for(let i=0;i<b.length-1;i++){const g=b.slice(i,i+2);const c=grams.get(g)||0;if(c>0){overlap++;grams.set(g,c-1);}}
 const dice=(2*overlap)/(a.length+b.length-2);
 return minLen>=3&&maxLen-minLen<=2?Math.max(dice,levenshteinSimilarity(a,b)*0.94):dice;
}

export function computeBandSignature(bgraBuffer,width,height){
 const pixels=width*height;
 const signature=new Uint8Array(Math.min(48,pixels));
 for(let i=0;i<signature.length;i++){
  const offset=Math.floor((i+0.5)*pixels/signature.length)*4;
  signature[i]=Math.round(0.114*bgraBuffer[offset]+0.587*bgraBuffer[offset+1]+0.299*bgraBuffer[offset+2]);
 }
 return signature;
}

export function bandSignatureChanged(prev,next,threshold=2.5){
 if(!prev||!next||prev.length!==next.length)return true;
 let diff=0;
 for(let i=0;i<next.length;i++)diff+=Math.abs(prev[i]-next[i]);
 return diff>threshold*next.length;
}

export function matchAugmentByText(text,augments,topK=3){
 const clean=normalizeName(text);
 if(clean.length<2)return [];
 const scored=[];
 for(const aug of augments||[]){
  if(!aug?.name)continue;
  const target=normalizeName(aug.name);
  if(!target)continue;
  const score=diceSimilarity(clean,target);
  if(score>0.25)scored.push({id:aug.id,name:aug.name,score:Math.round(score*10000)/10000});
 }
 scored.sort((a,b)=>b.score-a.score);
 return scored.slice(0,topK);
}

export function fuseCardRecognition(iconResult,ocrText,augments,{preferIds=null}={}){
 const iconCandidates=iconResult?.candidates||[];
 const iconBest=iconResult?.best||iconCandidates[0]||null;
 const iconScore=iconBest?.score??-1;
 const tiedIcon=iconBest?iconCandidates.filter(c=>iconBest.score-c.score<=0.005):[];
 const distinctSecond=iconCandidates.find(c=>iconBest&&iconBest.score-c.score>0.005);
 const distinctMargin=iconBest?(distinctSecond?iconBest.score-distinctSecond.score:iconBest.score):0;
 const ocrCandidates=matchAugmentByText(ocrText,augments,4);
 const ocrBest=ocrCandidates[0]||null;
 const ocrScore=ocrBest?.score??0;

 let id=null,confidence='low',method='none';
 const tiedOcrHit=tiedIcon.length?ocrCandidates.find(o=>o.score>=0.45&&tiedIcon.some(t=>t.id===o.id)):null;
 if(tiedOcrHit&&iconScore>=0.48){
  id=tiedOcrHit.id;confidence='high';method='icon+ocr';
 }else if(ocrScore>=0.82&&(!iconBest||iconScore<0.8||tiedIcon.length>1)){
  id=ocrBest.id;confidence='high';method='ocr';
 }else if((iconScore>=0.85&&distinctMargin>=0.01||iconScore>=0.72&&distinctMargin>=0.02)&&(ocrScore<0.64||iconScore>=0.84&&distinctMargin>=0.03)){
  if(tiedIcon.length===1){
   id=iconBest.id;confidence='high';method='icon';
  }else{
   const preferred=preferIds?tiedIcon.find(t=>preferIds.has(t.id)):null;
   id=(preferred||tiedIcon[0]).id;confidence=preferred?'high':'medium';method='icon';
  }
 }else if(ocrScore>=0.64){
  id=ocrBest.id;confidence='medium';method='ocr';
 }else if(iconScore>=0.58){
  const preferred=preferIds?tiedIcon.find(t=>preferIds.has(t.id)):null;
  id=(preferred||iconBest).id;confidence='medium';method='icon';
 }else if(ocrScore>=0.6){
  id=ocrBest.id;confidence='medium';method='ocr';
 }

 const mergedCandidates=[];
 const seen=new Set();
 for(const c of [...(id?[{id,name:augments.find(a=>a.id===id)?.name||'',score:iconScore}]:[]),...tiedIcon,...iconCandidates,...ocrCandidates]){
  if(!c?.id||seen.has(c.id))continue;
  seen.add(c.id);
  mergedCandidates.push({id:c.id,name:c.name||augments.find(a=>a.id===c.id)?.name||`#${c.id}`,score:c.score??0});
  if(mergedCandidates.length>=4)break;
 }

 return {
  slot:iconResult?.slot??0,
  id,confidence,method,
  iconScore:iconBest?iconScore:null,
  ocrText:String(ocrText||'').trim(),
  ocrScore:ocrBest?ocrScore:null,
  candidates:mergedCandidates,
 };
}

function matchOcrCandidateText(text,augments,{preferIds=null}={}){
 const clean=normalizeName(text);
 if(clean.length<2||clean.length>16)return null;
 const matches=matchAugmentByText(clean,augments,4);
 if(!matches.length)return null;
 // For 2-char names, require an exact normalized match so random 2-char UI labels never false-positive.
 // Longer titles tolerate progressively more OCR noise.
 const viable=matches.filter(m=>{
  const targetLen=normalizeName(m.name).length;
  const req=Math.min(clean.length,targetLen)<=2?0.99:targetLen===3?0.66:0.64;
  return m.score>=req;
 });
 if(!viable.length)return null;
 const topScore=viable[0].score;
 const tied=viable.filter(m=>topScore-m.score<=0.02);
 const chosen=(preferIds&&tied.find(m=>preferIds.has(m.id)))||tied[0];
 return {id:chosen.id,name:chosen.name,score:chosen.score,candidates:viable.slice(0,4),text:String(text||'').trim()};
}

function buildOcrSlot(slotIdx,hit){
 if(!hit)return null;
 return {
  slot:slotIdx,
  id:hit.id,
  confidence:hit.score>=0.85?'high':'medium',
  method:'ocr',
  iconScore:null,
  ocrText:hit.text,
  ocrScore:hit.score,
  candidates:hit.candidates||[{id:hit.id,name:hit.name,score:hit.score}],
 };
}

// Detects the 3-card ARAM: Mayhem augment offer directly from wide-band WinRT OCR lines
// with pixel bounding boxes. Independent of resolution, DPI, aspect ratio, or HUD scale.
// Returns exact pixel + normalized card geometry so overlays anchor pixel-perfectly above
// the real in-game cards and targeted icon rescue can fill any single OCR-missed slot.
export function detectAugmentOffersFromOcrLines(lines,augments,{imageWidth=1920,imageHeight=1080,preferIds=null}={}){
 const W=Math.max(1,Number(imageWidth)||1920),H=Math.max(1,Number(imageHeight)||1080);
 const empty={visible:false,slots:[],missingSlots:[0,1,2],geometry:null};
 if(!Array.isArray(lines)||!lines.length||!Array.isArray(augments)||!augments.length)return empty;

 const validLines=lines
  .map(l=>({
   text:String(l?.text||'').trim(),
   x:Number(l?.x)||0,y:Number(l?.y)||0,
   width:Math.max(1,Number(l?.width)||0),height:Math.max(1,Number(l?.height)||0),
  }))
  .filter(l=>{
   if(!l.text)return false;
   const cx=l.x+l.width/2,cy=l.y+l.height/2;
   return cx>=W*0.06&&cx<=W*0.94&&cy>=H*0.14&&cy<=H*0.78&&l.height>=8&&l.height<=H*0.09;
  });
 if(!validLines.length)return empty;

 // Build candidate title hits from single lines AND vertically-wrapped 2-line titles.
 const rawHits=[];
 for(let i=0;i<validLines.length;i++){
  const a=validLines[i];
  const m=matchOcrCandidateText(a.text,augments,{preferIds});
  if(m){
   rawHits.push({...m,cx:a.x+a.width/2,cy:a.y+a.height/2,x:a.x,y:a.y,width:a.width,height:a.height,span:1});
  }
  for(let j=0;j<validLines.length;j++){
   if(i===j)continue;
   const b=validLines[j];
   const dy=b.y-(a.y+a.height);
   if(dy<-a.height*0.35||dy>a.height*1.45)continue;
   const cxA=a.x+a.width/2,cxB=b.x+b.width/2;
   if(Math.abs(cxA-cxB)>H*0.14)continue;
   const merged=matchOcrCandidateText(`${a.text}${b.text}`,augments,{preferIds});
   if(merged&&(!m||merged.score>m.score+0.05)){
    const x=Math.min(a.x,b.x),y=Math.min(a.y,b.y);
    const right=Math.max(a.x+a.width,b.x+b.width),bottom=Math.max(a.y+a.height,b.y+b.height);
    rawHits.push({...merged,cx:(x+right)/2,cy:(y+bottom)/2,x,y,width:right-x,height:bottom-y,span:2});
   }
  }
 }
 if(rawHits.length<2)return empty;

 // Deduplicate spatially overlapping hits (prefer higher score, then single-line hit).
 rawHits.sort((a,b)=>b.score-a.score||a.span-b.span);
 const hits=[];
 for(const h of rawHits){
  if(hits.some(k=>Math.abs(k.cx-h.cx)<H*0.09&&Math.abs(k.cy-h.cy)<H*0.055))continue;
  hits.push(h);
 }
 if(hits.length<2)return empty;

 // Cluster hits by horizontal row (card titles sit on the same baseline within ~4.5% H).
 const rowTol=H*0.05,minStep=H*0.18,maxStep=H*0.48,centerTol=H*0.15;
 const midX=W/2;
 let best=null;

 const consider=(arr,centersX,titleY,missingSlots,bonus)=>{
  const present=arr.filter(Boolean);
  const ids=new Set(present.map(p=>p.id));
  if(ids.size<present.length)return; // Duplicate augment ID in same offer is not a valid 3-card row.
  const avgScore=present.reduce((s,p)=>s+p.score,0)/present.length;
  const centerPenalty=Math.abs(centersX[1]-midX)/H;
  const rank=bonus+avgScore*2-centerPenalty*0.35;
  if(!best||rank>best.rank){
   best={rank,arr,centersX,titleY,missingSlots};
  }
 };

 for(const anchor of hits){
  const row=hits.filter(h=>Math.abs(h.cy-anchor.cy)<=rowTol).sort((a,b)=>a.cx-b.cx);
  if(row.length<2)continue;
  // Deduplicate same-column hits within the row (keep highest score).
  const cols=[];
  for(const h of row){
   const prev=cols[cols.length-1];
   if(prev&&h.cx-prev.cx<H*0.12){
    if(h.score>prev.score)cols[cols.length-1]=h;
   }else cols.push(h);
  }
  if(cols.length>=3){
   for(let i=0;i<cols.length-2;i++){
    for(let j=i+1;j<cols.length-1;j++){
     for(let k=j+1;k<cols.length;k++){
      const L=cols[i],C=cols[j],R=cols[k];
      const d1=C.cx-L.cx,d2=R.cx-C.cx;
      if(d1<minStep||d1>maxStep||d2<minStep||d2>maxStep)continue;
      if(Math.abs(d1-d2)>H*0.095)continue;
      if(Math.abs(C.cx-midX)>centerTol)continue;
      consider([L,C,R],[L.cx,C.cx,R.cx],(L.cy+C.cy+R.cy)/3,[],3.0);
     }
    }
   }
  }
  if(!best&&cols.length>=2){
   for(let i=0;i<cols.length-1;i++){
    for(let j=i+1;j<cols.length;j++){
     const A=cols[i],B=cols[j];
     if(A.score<0.70||B.score<0.70||A.score+B.score<1.5)continue;
     const dx=B.cx-A.cx,titleY=(A.cy+B.cy)/2;
     // Left + Right (Center missing)
     if(dx>=minStep*2&&dx<=maxStep*2){
      const mid=(A.cx+B.cx)/2;
      if(Math.abs(mid-midX)<=centerTol){
       consider([A,null,B],[A.cx,mid,B.cx],titleY,[1],1.5);
      }
     }
     // Left + Center (Right missing)
     if(dx>=minStep&&dx<=maxStep&&Math.abs(B.cx-midX)<=centerTol){
      const rCx=B.cx+dx;
      if(rCx<=W*0.95)consider([A,B,null],[A.cx,B.cx,rCx],titleY,[2],1.4);
     }
     // Center + Right (Left missing)
     if(dx>=minStep&&dx<=maxStep&&Math.abs(A.cx-midX)<=centerTol){
      const lCx=A.cx-dx;
      if(lCx>=W*0.05)consider([null,A,B],[lCx,A.cx,B.cx],titleY,[0],1.4);
     }
    }
   }
  }
 }

 if(!best)return empty;
 const [c0,c1,c2]=best.centersX;
 const spacing=(c2-c0)/2;
 return {
  visible:true,
  slots:[buildOcrSlot(0,best.arr[0]),buildOcrSlot(1,best.arr[1]),buildOcrSlot(2,best.arr[2])],
  missingSlots:best.missingSlots,
  geometry:{
   centersX:[Math.round(c0),Math.round(c1),Math.round(c2)],
   titleY:Math.round(best.titleY),
   spacing:Math.round(spacing),
   normCentersX:[c0/W,c1/W,c2/W],
   normTitleY:best.titleY/H,
   normSpacing:spacing/H,
   imageWidth:W,
   imageHeight:H,
  },
 };
}
