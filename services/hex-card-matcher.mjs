import fs from 'node:fs/promises';
import path from 'node:path';
import {inflateSync} from 'node:zlib';

const FEATURE_SIZE=16;
const MASK_X=new Int8Array(FEATURE_SIZE*FEATURE_SIZE);
const MASK_Y=new Int8Array(FEATURE_SIZE*FEATURE_SIZE);
let maskLength=0;
for(let y=0;y<FEATURE_SIZE;y++){
 for(let x=0;x<FEATURE_SIZE;x++){
  const u=(x+0.5)/FEATURE_SIZE-0.5,v=(y+0.5)/FEATURE_SIZE-0.5;
  // Circular inner mask ignores the Silver/Gold/Prismatic card border frame.
  if(u*u+v*v<=0.36*0.36){
   MASK_X[maskLength]=x;
   MASK_Y[maskLength++]=y;
  }
 }
}
export const FEATURE_LENGTH=maskLength;
const templateMatrices=new WeakMap();
const augmentTextIndexes=new WeakMap();
const EMPTY_BIGRAMS=new Uint32Array(0);
const PROJECTION_DIMENSIONS=8;
const GRID_STEPS=[-0.032,-0.024,-0.016,-0.008,0,0.008,0.016,0.024,0.032];
const GRID_ORDER=[0,1,2,3,4,5,6,7,8];
const CENTER_FIRST_GRID_ORDER=[4,3,5,2,6,1,7,0,8];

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
 const {x,y,width,height}=rect||{x:0,y:0,width:image.width,height:image.height};
 const positions=new Float64Array(4*FEATURE_SIZE);
 return prepareIconSamples(image,x,y,width,height,positions)
  ? extractIconFeatureInto(image,positions,new Float32Array(FEATURE_LENGTH))
  : null;
}

function pixelLuminance(data,index,red,blue){
 return (0.299*data[index+red]+0.587*data[index+1]+0.114*data[index+blue])/255*(data[index+3]/255);
}

function prepareIconSamples(image,x,y,w,h,positions){
 const {width,height}=image;
 const rx=Math.max(0,x),ry=Math.max(0,y);
 const rw=Math.min(width-rx,w),rh=Math.min(height-ry,h);
 if(rw<4||rh<4)return false;
 const cellW=rw/FEATURE_SIZE,cellH=rh/FEATURE_SIZE;
 for(let i=0;i<FEATURE_SIZE;i++){
  positions[i]=Math.max(0,Math.min(width-1,Math.floor(rx+(i+0.25)*cellW)));
  positions[FEATURE_SIZE+i]=Math.max(0,Math.min(width-1,Math.floor(rx+(i+0.75)*cellW)));
  const y1=Math.max(0,Math.min(height-1,Math.floor(ry+(i+0.25)*cellH)));
  const y2=Math.max(0,Math.min(height-1,Math.floor(ry+(i+0.75)*cellH)));
  positions[2*FEATURE_SIZE+i]=y1*width;
  positions[3*FEATURE_SIZE+i]=y2*width;
 }
 return true;
}

function extractIconFeatureInto(image,positions,vec){
 const {data,format='rgba'}=image;
 const red=format==='bgra'?2:0,blue=2-red;
 let sum=0;
 for(let i=0;i<FEATURE_LENGTH;i++){
  const gx=MASK_X[i],gy=MASK_Y[i];
  const x1=positions[gx],x2=positions[FEATURE_SIZE+gx];
  const y1=positions[2*FEATURE_SIZE+gy],y2=positions[3*FEATURE_SIZE+gy];
  const lum=(pixelLuminance(data,(y1+x1)*4,red,blue)+
   pixelLuminance(data,(y1+x2)*4,red,blue)+
   pixelLuminance(data,(y2+x1)*4,red,blue)+
   pixelLuminance(data,(y2+x2)*4,red,blue))*0.25;
  vec[i]=lum;
  sum+=lum;
 }
 return normalizeIconFeature(vec,sum);
}

function extractRepeatedIconFeature({width,data,format='rgba'},x,y,w,vec,columns){
 const red=format==='bgra'?2:0,blue=2-red;
 const cellW=w/FEATURE_SIZE,row=y*width;
 for(let gx=0;gx<FEATURE_SIZE;gx++){
  const x1=Math.floor(x+(gx+0.25)*cellW),x2=Math.floor(x+(gx+0.75)*cellW);
  const first=pixelLuminance(data,(row+x1)*4,red,blue),second=pixelLuminance(data,(row+x2)*4,red,blue);
  columns[gx]=(first+second+first+second)*0.25;
 }
 let sum=0;
 for(let i=0;i<FEATURE_LENGTH;i++){
  const lum=columns[MASK_X[i]];
  vec[i]=lum;
  sum+=lum;
 }
 return normalizeIconFeature(vec,sum);
}

function normalizeIconFeature(vec,sum){
 const mean=sum/FEATURE_LENGTH;
 let normSq=0;
 for(let i=0;i<FEATURE_LENGTH;i++){
  const d=vec[i]-mean;
  vec[i]=d;
  normSq+=d*d;
 }
 if(normSq<1e-6)return null;
 const inv=1/Math.sqrt(normSq);
 for(let i=0;i<FEATURE_LENGTH;i++)vec[i]*=inv;
 return vec;
}

export function cosineSimilarity(a,b){
 if(!a||!b||a.length!==b.length)return -1;
 let sum=0;for(let i=0;i<a.length;i++)sum+=a[i]*b[i];
 return sum;
}

export async function loadAugmentTemplates({imageDir,augments=[],includeDisabled=false}){
 const unique=[];
 const seen=new Set();
 for(const aug of augments){
  if(!aug?.id||seen.has(aug.id)||!includeDisabled&&aug.catalogEnabled===false)continue;
  seen.add(aug.id);
  unique.push(aug);
 }
 const templates=[];
 const batchSize=32;
 for(let offset=0;offset<unique.length;offset+=batchSize){
  const batch=unique.slice(offset,offset+batchSize);
  const loaded=await Promise.all(batch.map(async aug=>{
   try{
    const bytes=await fs.readFile(path.join(imageDir,`${aug.id}.png`));
    const feature=extractIconFeature(decodePng(bytes));
    return feature?{id:aug.id,name:aug.name,rarity:aug.rarity||null,feature}:null;
   }catch{return null;}
  }));
  for(const item of loaded)if(item)templates.push(item);
 }
 getTemplateMatrix(templates);
 return templates;
}

function referenceMatchIconFeature(feature,templates,topK){
 const scored=[];
 for(const t of templates){
  const score=cosineSimilarity(feature,t.feature);
  scored.push({id:t.id,name:t.name,rarity:t.rarity,score:Math.round(score*10000)/10000});
 }
 scored.sort((a,b)=>b.score-a.score);
 return scored.slice(0,topK);
}

function matrixMatches(index,templates){
 if(index.length!==templates.length)return false;
 const {validTemplates,vectorRefs,sourceBytes,matrixBytes}=index;
 for(let row=0;row<templates.length;row++){
  const template=templates[row],feature=template?.feature;
  if(template!==validTemplates[row]||feature!==vectorRefs[row]||feature.length!==FEATURE_LENGTH||
   !sourceBytes[row].equals(matrixBytes[row]))return false;
 }
 return true;
}

function getTemplateMatrix(templates){
 if(!Array.isArray(templates)||!templates.length)return null;
 const cached=templateMatrices.get(templates);
 if(cached&&matrixMatches(cached,templates))return cached;
 const vectorRefs=new Array(templates.length);
 for(let row=0;row<templates.length;row++){
  const feature=templates[row]?.feature;
  // Keep higher-precision and differently sized custom vectors on the scalar matcher.
  if(!(feature instanceof Float32Array)||feature.length!==FEATURE_LENGTH||!feature.every(Number.isFinite))return null;
  vectorRefs[row]=feature;
 }
 const validTemplates=templates.slice();
 const flat=new Float32Array(validTemplates.length*FEATURE_LENGTH);
 const sourceBytes=new Array(validTemplates.length),matrixBytes=new Array(validTemplates.length);
 const byColumn=new Float64Array(validTemplates.length*FEATURE_SIZE);
 let columnSafe=true;
 for(let row=0;row<validTemplates.length;row++){
  const feature=vectorRefs[row];
  for(let i=0;i<FEATURE_LENGTH;i++){
   const value=feature[i];
   if(Math.abs(value)>2)columnSafe=false;
   byColumn[row*FEATURE_SIZE+MASK_X[i]]+=value;
  }
  flat.set(feature,row*FEATURE_LENGTH);
  sourceBytes[row]=Buffer.from(feature.buffer,feature.byteOffset,feature.byteLength);
  matrixBytes[row]=Buffer.from(flat.buffer,row*FEATURE_LENGTH*Float32Array.BYTES_PER_ELEMENT,feature.byteLength);
 }
 const index={length:templates.length,validTemplates,flat,vectorRefs,sourceBytes,matrixBytes,
  byColumn:columnSafe?byColumn:null,projection:columnSafe?buildProjection(vectorRefs):null};
 templateMatrices.set(templates,index);
 return index;
}

function dotVector(feature,matrix,offset=0){
 let sum=0;
 for(let i=0;i<FEATURE_LENGTH;i++)sum+=feature[i]*matrix[offset+i];
 return sum;
}

function projectFeature(feature,directions,output,offset){
 let residualEnergy=dotVector(feature,feature);
 for(let axis=0;axis<PROJECTION_DIMENSIONS;axis++){
  const component=dotVector(feature,directions[axis]);
  output[offset+axis]=component;
  residualEnergy-=component*component;
 }
 return Math.sqrt(Math.max(0,residualEnergy)+1e-10);
}

function buildProjection(features){
 const count=features.length;
 if(count<32)return null;
 const residuals=features.map(feature=>Float64Array.from(feature));
 const directions=[];
 for(let axis=0;axis<PROJECTION_DIMENSIONS;axis++){
  const seed=residuals[Math.floor(axis*count/PROJECTION_DIMENSIONS)];
  const direction=new Float64Array(FEATURE_LENGTH);
  for(const residual of residuals){
   const weight=dotVector(seed,residual);
   for(let i=0;i<FEATURE_LENGTH;i++)direction[i]+=weight*residual[i];
  }
  const norm=Math.sqrt(dotVector(direction,direction));
  if(norm<1e-10)return null;
  for(let i=0;i<FEATURE_LENGTH;i++)direction[i]/=norm;
  directions.push(direction);
  for(const residual of residuals){
   const weight=dotVector(direction,residual);
   for(let i=0;i<FEATURE_LENGTH;i++)residual[i]-=weight*direction[i];
  }
 }
 // The largest absolute row sum of the Gram matrix bounds its largest eigenvalue.
 // Scale down the directions so projecting cannot increase a vector's norm.
 let frameBound=0;
 for(const direction of directions){
  let rowSum=0;
  for(const other of directions)rowSum+=Math.abs(dotVector(direction,other));
  frameBound=Math.max(frameBound,rowSum);
 }
 const scale=1/Math.sqrt(frameBound+1e-6);
 for(const direction of directions){
  for(let i=0;i<FEATURE_LENGTH;i++)direction[i]*=scale;
 }
 const components=new Float64Array(count*PROJECTION_DIMENSIONS);
 const residualNorms=new Float64Array(count);
 for(let row=0;row<count;row++){
  residualNorms[row]=projectFeature(features[row],directions,components,row*PROJECTION_DIMENSIONS);
 }
 return {directions,components,residualNorms};
}

function scanProjectedIconFeature(feature,index,components,cutoff){
 const {flat,length,projection}=index;
 const {directions,components:templateComponents,residualNorms}=projection;
 const residualNorm=projectFeature(feature,directions,components,0);
 let best=-Infinity;
 for(let row=0;row<length;row++){
  let upper=residualNorm*residualNorms[row];
  const offset=row*PROJECTION_DIMENSIONS;
  for(let axis=0;axis<PROJECTION_DIMENSIONS;axis++){
   upper+=components[axis]*templateComponents[offset+axis];
  }
  // For a contraction P, I - PᵀP is positive semidefinite. Cauchy–Schwarz
  // bounds the remaining dot product in this metric. The padding covers
  // double-precision rounding for vectors whose components are bounded by 2.
  if(upper+1e-9<Math.max(best,cutoff-0.00005))continue;
  const score=dotVector(feature,flat,row*FEATURE_LENGTH);
  if(score>best)best=score;
 }
 const rounded=Math.round(best*10000)/10000;
 return rounded>=cutoff?rounded:undefined;
}

function insertIconScore(score,row,topScores,topIndices){
 let i=topScores.length-1;
 if(score<=topScores[i])return;
 while(i>0&&score>topScores[i-1]){
  topScores[i]=topScores[i-1];
  topIndices[i]=topIndices[i-1];
  i--;
 }
 topScores[i]=score;
 topIndices[i]=row;
}

function scanIconFeature(feature,index,topScores,topIndices){
 const {flat,length}=index;
 let best=-Infinity;
 topScores?.fill(-Infinity);
 topIndices?.fill(-1);
 // Independent rows let the engine overlap arithmetic while summing each row in its original order.
 let row=0,offset=0;
 for(;row+3<length;row+=4,offset+=4*FEATURE_LENGTH){
  let a=0,b=0,c=0,d=0;
  for(let i=0;i<FEATURE_LENGTH;i++){
   const value=feature[i],column=offset+i;
   a+=value*flat[column];
   b+=value*flat[column+FEATURE_LENGTH];
   c+=value*flat[column+2*FEATURE_LENGTH];
   d+=value*flat[column+3*FEATURE_LENGTH];
  }
  if(topScores){
   insertIconScore(Math.round(a*10000)/10000,row,topScores,topIndices);
   insertIconScore(Math.round(b*10000)/10000,row+1,topScores,topIndices);
   insertIconScore(Math.round(c*10000)/10000,row+2,topScores,topIndices);
   insertIconScore(Math.round(d*10000)/10000,row+3,topScores,topIndices);
  }else{
   best=Math.max(best,a,b,c,d);
  }
 }
 for(;row<length;row++,offset+=FEATURE_LENGTH){
  const value=dotVector(feature,flat,offset);
  if(topScores)insertIconScore(Math.round(value*10000)/10000,row,topScores,topIndices);
  else best=Math.max(best,value);
 }
 return Math.round(best*10000)/10000;
}

function scanRepeatedRows(feature,index,topScores,topIndices,columnFeature){
 const {flat,length,byColumn}=index;
 for(let i=0;i<FEATURE_LENGTH;i++){
  const value=feature[i];
  if(Math.abs(value)>2){
   scanIconFeature(feature,index,topScores,topIndices);
   return;
  }
  columnFeature[MASK_X[i]]=value;
 }
 topScores.fill(-Infinity);
 topIndices.fill(-1);
 const last=topScores.length-1;
 for(let row=0;row<length;row++){
  let sum=0;
  const offset=row*FEATURE_SIZE;
  for(let x=0;x<FEATURE_SIZE;x++)sum+=columnFeature[x]*byColumn[offset+x];
  const scaled=sum*10000;
  let units=Math.round(scaled);
  // A projection can differ by at most one rounded unit. An earlier row wins ties.
  if(units/10000<topScores[last])continue;
  // For 112 products of inputs bounded by 2, grouping by column changes the
  // double-precision sum by less than 1e-10. Restore the original order if
  // the score could cross a rounding boundary or change the sign of zero.
  if(Math.abs(scaled)<1e-6||Math.abs(scaled-units)>=0.5-1e-6){
   sum=0;
   const offset=row*FEATURE_LENGTH;
   for(let i=0;i<FEATURE_LENGTH;i++)sum+=feature[i]*flat[offset+i];
   units=Math.round(sum*10000);
  }
  insertIconScore(units/10000,row,topScores,topIndices);
 }
}

function scanCustomFeature(feature,templates,topScores,topIndices){
 topScores.fill(-Infinity);
 topIndices.fill(-1);
 for(let row=0;row<templates.length;row++){
  const score=Math.round(cosineSimilarity(feature,templates[row].feature)*10000)/10000;
  if(!Number.isFinite(score))return false;
  insertIconScore(score,row,topScores,topIndices);
 }
 return true;
}

function materializeIconMatches(templates,topScores,topIndices){
 const results=new Array(topScores.length);
 for(let i=0;i<results.length;i++){
  const {id,name,rarity}=templates[topIndices[i]];
  results[i]={id,name,rarity,score:topScores[i]};
 }
 return results;
}

function matrixMatchesForFeature(feature,templates,index,k,columnFeature=null){
 if(!k)return [];
 const topScores=new Float64Array(k),topIndices=new Int32Array(k);
 if(columnFeature)scanRepeatedRows(feature,index,topScores,topIndices,columnFeature);
 else if(index)scanIconFeature(feature,index,topScores,topIndices);
 else if(!scanCustomFeature(feature,templates,topScores,topIndices)){
  return referenceMatchIconFeature(feature,templates,k);
 }
 return materializeIconMatches(templates,topScores,topIndices);
}

export function matchIconFeature(feature,templates,topK=3){
 if(!feature||!templates?.length)return [];
 if(!Array.isArray(templates))return referenceMatchIconFeature(feature,templates,topK);
 let index=null;
 if(feature instanceof Float32Array&&feature.length===FEATURE_LENGTH&&feature.every(Number.isFinite)){
  index=getTemplateMatrix(templates);
 }
 const end=Math.trunc(+topK)||0;
 const k=end<0?Math.max(0,templates.length+end):Math.min(end,templates.length);
 return matrixMatchesForFeature(feature,templates,index,k);
}

function hasBytePixels({width,height,data}){
 return (data instanceof Uint8Array||data instanceof Uint8ClampedArray)&&Number.isSafeInteger(width)&&width>0&&
  Number.isSafeInteger(height)&&height>0&&data.length>=width*height*4;
}

function hasFiniteGridGeometry(slot){
 if(!slot)return true;
 const {x,y,width,height}=slot.iconRect;
 const limit=Number.MAX_SAFE_INTEGER/4;
 return width>0&&height>0&&[x,y,width,height].every(value=>Number.isFinite(value)&&Math.abs(value)<=limit);
}

function findRepeatedIconRows({width,height,data},slot){
 if(!slot||!(data.buffer instanceof ArrayBuffer)||!Number.isSafeInteger(width*width))return null;
 const {x,y,width:w,height:h}=slot.iconRect;
 const padding=Math.ceil(height*0.036+4);
 const left=Math.max(0,Math.floor(x-w/2-padding)),right=Math.min(width,Math.ceil(x+w*1.5+padding));
 const top=Math.max(0,Math.floor(y-h/2-padding)),bottom=Math.min(height,Math.ceil(y+h*1.5+padding));
 if(right<=left||bottom<=top)return null;
 const rgba=Buffer.from(data.buffer,data.byteOffset,data.byteLength);
 const rowBytes=4*(right-left);
 const stride=width*4;
 const firstOffset=(top*width+left)*4;
 for(let row=top+1,offset=firstOffset+stride;row<bottom;row++,offset+=stride){
  if(rgba.compare(rgba,firstOffset,firstOffset+rowBytes,offset,offset+rowBytes)!==0)return null;
 }
 return {left,right,top,bottom};
}

function createIconProbe(image,templates,slot){
 const index=getTemplateMatrix(templates);
 const feature=new Float32Array(FEATURE_LENGTH);
 const positions=new Float64Array(4*FEATURE_SIZE);
 const topScores=new Float64Array(1),topIndices=new Int32Array(1);
 // Exact row equality lets a slot reuse scores for the same horizontal crop.
 const finiteGridScores=Boolean(index&&hasBytePixels(image)&&hasFiniteGridGeometry(slot));
 const repeatedRows=finiteGridScores&&index.byColumn?findRepeatedIconRows(image,slot):null;
 const repeatedScores=repeatedRows?new Map():null;
 const columnFeature=repeatedRows?new Float64Array(FEATURE_SIZE):null;
 const projectedComponents=slot&&finiteGridScores&&index.projection&&!repeatedRows
  ? new Float64Array(PROJECTION_DIMENSIONS) : null;
 let fallbackId;
 function isRepeatedCrop(x,y,w,h){
  return repeatedRows&&w>=4&&h>=4&&x>=repeatedRows.left&&x+w<=repeatedRows.right&&
   y>=repeatedRows.top&&y+h<=repeatedRows.bottom;
 }
 function scoreRect(x,y,w,h,cutoff){
  if(!templates?.length||!prepareIconSamples(image,x,y,w,h,positions)||!extractIconFeatureInto(image,positions,feature))return undefined;
  if(!index||!Number.isFinite(feature[0])){
   if(Array.isArray(templates)&&scanCustomFeature(feature,templates,topScores,topIndices))return topScores[0];
   const best=referenceMatchIconFeature(feature,templates,1)[0];
   topIndices[0]=-1;
   fallbackId=best?.id;
   return best?.score;
  }
  // Grid crops only compare scores. Rounding is monotonic, so round just the maximum.
  if(slot){
   return projectedComponents&&cutoff>0.5
    ? scanProjectedIconFeature(feature,index,projectedComponents,cutoff)
    : scanIconFeature(feature,index,null,null);
  }
  scanIconFeature(feature,index,topScores,topIndices);
  return topScores[0];
 }
 return {
  finiteGridScores,
  centerFirst:Boolean(projectedComponents),
  scoreRect(x,y,w,h,cutoff){
   if(!isRepeatedCrop(x,y,w,h))return scoreRect(x,y,w,h,cutoff);
   const key=x+image.width*w;
   if(repeatedScores.has(key))return repeatedScores.get(key);
   let score;
   if(extractRepeatedIconFeature(image,x,y,w,feature,columnFeature)){
    scanRepeatedRows(feature,index,topScores,topIndices,columnFeature);
    score=topScores[0];
   }
   repeatedScores.set(key,score);
   return score;
  },
  bestId(){
   return topIndices[0]>=0?templates[topIndices[0]].id:fallbackId;
  },
  candidates({x,y,w,h}){
   if(isRepeatedCrop(x,y,w,h)){
    extractRepeatedIconFeature(image,x,y,w,feature,columnFeature);
    return matrixMatchesForFeature(feature,templates,index,Math.min(5,templates.length),columnFeature);
   }
   prepareIconSamples(image,x,y,w,h,positions);
   extractIconFeatureInto(image,positions,feature);
   return Array.isArray(templates)
    ? matrixMatchesForFeature(feature,templates,Number.isFinite(feature[0])?index:null,Math.min(5,templates.length))
    : referenceMatchIconFeature(feature,templates,5);
  },
 };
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
 const probe=createIconProbe(image,templates);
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
    const score=probe.scoreRect(x,y,w,h);
    if(score>slotBest){slotBest=score;slotId=probe.bestId();}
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
 const probe=createIconProbe(image,templates,searchGrid?slot:null);
 const baseCx=slot.iconRect.x+slot.iconRect.width/2;
 const baseCy=slot.iconRect.y+slot.iconRect.height/2;
 let bestHit=null;
 if(!searchGrid){
  const {x,y,width:w,height:h}=slot.iconRect;
  const score=probe.scoreRect(x,y,w,h);
  if(score!==undefined)bestHit={x,y,w,h,score};
 }else{
  const seeds=[];
  const order=probe.centerFirst?CENTER_FIRST_GRID_ORDER:GRID_ORDER;
  for(const scale of [0.86,1.0,1.14]){
   const w=Math.max(12,Math.round(slot.iconRect.width*scale));
   const h=Math.max(12,Math.round(slot.iconRect.height*scale));
   let first,second;
   const perScale=probe.finiteGridScores?null:[];
   for(const ix of order){
    for(const iy of order){
     const dx=GRID_STEPS[ix],dy=GRID_STEPS[iy];
     const x=Math.max(0,Math.min(image.width-w,Math.round(baseCx+dx*unit-w/2)));
     const y=Math.max(0,Math.min(image.height-h,Math.round(baseCy+dy*unit-h/2)));
     const score=probe.scoreRect(x,y,w,h,second?.score);
     if(score===undefined)continue;
     if(perScale){
      perScale.push({x,y,w,h,score});
      continue;
     }
     // Equal scores retain their original x-major, then y-major, grid order.
     const rank=ix*GRID_STEPS.length+iy;
     if(!first||score>first.score||score===first.score&&rank<first.rank){
      second=first;
      first={x,y,w,h,score,rank};
     }else if(!second||score>second.score||score===second.score&&rank<second.rank){
      second={x,y,w,h,score,rank};
     }
    }
   }
   if(perScale){
    perScale.sort((a,b)=>b.score-a.score);
    seeds.push(...perScale.slice(0,2));
   }else{
    if(first)seeds.push(first);
    if(second)seeds.push(second);
   }
  }
  seeds.sort((a,b)=>b.score-a.score);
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
      const score=probe.scoreRect(x,y,w,h,bestHit?.score);
      if(score!==undefined&&(!bestHit||score>bestHit.score))bestHit={x,y,w,h,score};
     }
    }
   }
  }
 }
 const bestCandidates=bestHit?probe.candidates(bestHit):[];
 const bestTop=bestCandidates[0]||null;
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
let levenshteinScratch=new Uint16Array(64);
function levenshteinSimilarity(a,b){
 const bLen=b.length;
 if(levenshteinScratch.length<=bLen)levenshteinScratch=new Uint16Array(bLen+16);
 const row=levenshteinScratch;
 for(let j=0;j<=bLen;j++)row[j]=j;
 for(let i=1;i<=a.length;i++){
  let diagonal=row[0];
  row[0]=i;
  const ca=a.charCodeAt(i-1);
  for(let j=1;j<=bLen;j++){
   const above=row[j];
   row[j]=Math.min(above+1,row[j-1]+1,diagonal+(ca!==b.charCodeAt(j-1)?1:0));
   diagonal=above;
  }
 }
 return 1-row[bLen]/Math.max(a.length,bLen);
}

function encodeBigrams(str){
 const n=str.length-1;
 if(n<=0)return EMPTY_BIGRAMS;
 const arr=new Uint32Array(n);
 for(let i=0;i<n;i++)arr[i]=((str.charCodeAt(i)<<16)|str.charCodeAt(i+1))>>>0;
 if(n>1)arr.sort();
 return arr;
}

function getAugmentTextIndex(augments){
 if(!Array.isArray(augments)||!augments.length){
  if(!augments)return {entries:[],byId:new Map(),targetLengths:new Map()};
  const entries=[],byId=new Map(),targetLengths=new Map();
  for(const aug of augments){
   if(aug?.id!==undefined&&aug?.id!==null&&!byId.has(aug.id))byId.set(aug.id,aug);
   if(!aug?.name)continue;
   const clean=normalizeName(aug.name);
   if(!clean)continue;
   targetLengths.set(aug.name,clean.length);
   entries.push({id:aug.id,name:aug.name,clean,len:clean.length,bigrams:encodeBigrams(clean)});
  }
  return {entries,byId,targetLengths};
 }
 let cached=augmentTextIndexes.get(augments);
 if(cached&&cached.length===augments.length){
  let valid=true;
  for(let i=0;i<augments.length;i++){
   const aug=augments[i];
   if(cached.refs[i]!==aug||cached.rawIds[i]!==aug?.id||cached.rawNames[i]!==aug?.name){valid=false;break;}
  }
  if(valid)return cached;
 }
 const entries=[],byId=new Map(),targetLengths=new Map(),refs=new Array(augments.length),rawIds=new Array(augments.length),rawNames=new Array(augments.length);
 for(let i=0;i<augments.length;i++){
  const aug=augments[i];
  refs[i]=aug;rawIds[i]=aug?.id;rawNames[i]=aug?.name;
  if(aug?.id!==undefined&&aug?.id!==null&&!byId.has(aug.id))byId.set(aug.id,aug);
  if(!aug?.name)continue;
  const clean=normalizeName(aug.name);
  if(!clean)continue;
  targetLengths.set(aug.name,clean.length);
  entries.push({id:aug.id,name:aug.name,clean,len:clean.length,bigrams:encodeBigrams(clean)});
 }
 cached={length:augments.length,refs,rawIds,rawNames,entries,byId,targetLengths};
 augmentTextIndexes.set(augments,cached);
 return cached;
}

function diceSimilarityIndexed(a,aGrams,b,bGrams){
 if(a===b)return 1;
 const lenA=a.length,lenB=b.length;
 const minLen=lenA<lenB?lenA:lenB,maxLen=lenA<lenB?lenB:lenA;
 if(minLen<2)return 0;
 const ratio=minLen/maxLen;
 if(ratio>=0.65&&(a.includes(b)||b.includes(a)))return Math.min(0.96,ratio+0.25);
 let ia=0,ib=0,overlap=0;
 const na=aGrams.length,nb=bGrams.length;
 while(ia<na&&ib<nb){
  const ga=aGrams[ia],gb=bGrams[ib];
  if(ga===gb){overlap++;ia++;ib++;}
  else if(ga<gb)ia++;
  else ib++;
 }
 const dice=(2*overlap)/(lenA+lenB-2);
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

function matchCleanAugmentText(clean,index,topK){
 const lenA=clean.length;
 if(lenA<2)return [];
 const qGrams=encodeBigrams(clean);
 const scored=[];
 const {entries}=index;
 for(let i=0;i<entries.length;i++){
  const entry=entries[i];
  const lenB=entry.len;
  if(lenB<2)continue;
  const minLen=lenA<lenB?lenA:lenB,maxLen=lenA<lenB?lenB:lenA;
  // Exact mathematical upper bound: if maxLen >= 7*minLen - 6 (with minLen >= 2),
  // ratio < 0.65, maxLen - minLen > 2, and 2*(minLen-1)/(minLen+maxLen-2) <= 0.25.
  if(maxLen>=7*minLen-6)continue;
  const score=diceSimilarityIndexed(clean,qGrams,entry.clean,entry.bigrams);
  if(score>0.25)scored.push({id:entry.id,name:entry.name,score:Math.round(score*10000)/10000});
 }
 scored.sort((a,b)=>b.score-a.score);
 return scored.slice(0,topK);
}

export function matchAugmentByText(text,augments,topK=3){
 const clean=normalizeName(text);
 if(clean.length<2)return [];
 return matchCleanAugmentText(clean,getAugmentTextIndex(augments),topK);
}

export function fuseCardRecognition(iconResult,ocrText,augments,{preferIds=null}={}){
 const index=getAugmentTextIndex(augments);
 const iconCandidates=iconResult?.candidates||[];
 const iconBest=iconResult?.best||iconCandidates[0]||null;
 const iconScore=iconBest?.score??-1;
 const tiedIcon=iconBest?iconCandidates.filter(c=>iconBest.score-c.score<=0.005):[];
 const distinctSecond=iconCandidates.find(c=>iconBest&&iconBest.score-c.score>0.005);
 const distinctMargin=iconBest?(distinctSecond?iconBest.score-distinctSecond.score:iconBest.score):0;
 const cleanOcr=normalizeName(ocrText);
 const ocrCandidates=cleanOcr.length>=2?matchCleanAugmentText(cleanOcr,index,4):[];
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
 const byId=index.byId;
 for(const c of [...(id?[{id,name:byId.get(id)?.name||'',score:iconScore}]:[]),...tiedIcon,...iconCandidates,...ocrCandidates]){
  if(!c?.id||seen.has(c.id))continue;
  seen.add(c.id);
  mergedCandidates.push({id:c.id,name:c.name||byId.get(c.id)?.name||`#${c.id}`,score:c.score??0});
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

function matchOcrCandidateTextIndexed(text,index,{preferIds=null,memo=null}={}){
 const rawText=String(text||'').trim();
 const clean=normalizeName(rawText);
 if(clean.length<2||clean.length>16)return null;
 let base=memo?.get(clean);
 if(base===undefined){
  const matches=matchCleanAugmentText(clean,index,4);
  if(!matches.length){
   base=null;
  }else{
   // For 2-char names, require an exact normalized match so random 2-char UI labels never false-positive.
   // Longer titles tolerate progressively more OCR noise.
   const viable=matches.filter(m=>{
    const targetLen=index.targetLengths.get(m.name)??normalizeName(m.name).length;
    const req=Math.min(clean.length,targetLen)<=2?0.99:targetLen===3?0.66:0.64;
    return m.score>=req;
   });
   if(!viable.length){
    base=null;
   }else{
    const topScore=viable[0].score;
    const tied=viable.filter(m=>topScore-m.score<=0.02);
    const chosen=(preferIds&&tied.find(m=>preferIds.has(m.id)))||tied[0];
    base={id:chosen.id,name:chosen.name,score:chosen.score,candidates:viable.slice(0,4)};
   }
  }
  memo?.set(clean,base);
 }
 return base?{...base,text:rawText}:null;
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

 const index=getAugmentTextIndex(augments);
 const memo=new Map();

 // Build candidate title hits from single lines AND vertically-wrapped 2-line titles.
 const rawHits=[];
 for(let i=0;i<validLines.length;i++){
  const a=validLines[i];
  const m=matchOcrCandidateTextIndexed(a.text,index,{preferIds,memo});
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
   const merged=matchOcrCandidateTextIndexed(`${a.text}${b.text}`,index,{preferIds,memo});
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
