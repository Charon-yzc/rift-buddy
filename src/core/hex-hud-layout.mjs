export function computeHexHudBounds(ownedCount,itemCount,anchor,area){
 const rows=Math.max(1,Math.ceil(Math.max(1,ownedCount)/2));
 const headerH=24;
 const augsH=rows*32+Math.max(0,rows-1)*5;
 const gearRows=itemCount>0?Math.max(1,Math.ceil(itemCount/6)):0;
 const gearH=gearRows>0?24+gearRows*32+Math.max(0,gearRows-1)*5:0;
 const maxH=Math.max(200,Math.round(area.height*0.56));
 const height=Math.min(maxH,24+headerH+augsH+gearH+26,area.height);
 const width=Math.min(332,Math.max(292,Math.round(anchor.height*0.295)),area.width);
 const x=Math.max(area.x,Math.min(area.x+area.width-width,Math.round(anchor.x+anchor.width-width-14)));
 const y=Math.max(area.y,Math.min(area.y+area.height-height,Math.round(anchor.y+Math.max(40,anchor.height*0.044))));
 return {x,y,width,height};
}
