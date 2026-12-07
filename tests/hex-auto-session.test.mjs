import test from 'node:test';
import assert from 'node:assert/strict';
import {cardSlotAtPoint,createHexAutoSession} from '../src/core/hex-auto-session.mjs';

const bounds={x:0,y:0,width:1920,height:1080};

test('cardSlotAtPoint maps left, center and right card columns cleanly across 16:9 and 21:9',()=>{
 assert.equal(cardSlotAtPoint({x:580,y:520},bounds),0);
 assert.equal(cardSlotAtPoint({x:960,y:520},bounds),1);
 assert.equal(cardSlotAtPoint({x:1340,y:520},bounds),2);
 assert.equal(cardSlotAtPoint({x:960,y:80},bounds),null);
 // Reroll button strip (~73%..84% H) must not register as a card pick hover
 assert.equal(cardSlotAtPoint({x:960,y:840},bounds),null);
 assert.equal(cardSlotAtPoint({x:960,y:1020},bounds),null);
 const ultra={x:0,y:0,width:2560,height:1080};
 assert.equal(cardSlotAtPoint({x:900,y:500},ultra),0);
 assert.equal(cardSlotAtPoint({x:1280,y:500},ultra),1);
 assert.equal(cardSlotAtPoint({x:1660,y:500},ultra),2);
 // Custom OCR-detected geometry (tighter card columns & shifted vertical band)
 const customGeo={normCentersX:[0.35,0.5,0.65],normTitleY:0.46};
 assert.equal(cardSlotAtPoint({x:672,y:520},bounds,customGeo),0);
 assert.equal(cardSlotAtPoint({x:960,y:520},bounds,customGeo),1);
 assert.equal(cardSlotAtPoint({x:1248,y:520},bounds,customGeo),2);
 assert.equal(cardSlotAtPoint({x:300,y:520},bounds,customGeo),null);
});

test('auto session opens on 3-card appearance, refreshes on reroll without false pick, pauses on alt-tab, and auto-syncs picked card on close',()=>{
 const session=createHexAutoSession({autoCommitPick:true,closeConfirmFrames:2});
 const round1=[{slot:0,id:1156},{slot:1,id:1030},{slot:2,id:1048}];
 // Appears
 assert.equal(session.onDetection({visible:true,slots:round1,foreground:true,now:1000}).action,'show');
 // Player hovers center card (slot 1 -> 1030), then clicks Reroll -> card 1 changes to 1388!
 assert.equal(session.noteCursor({x:960,y:540},bounds,1500),1);
 const afterReroll=[{slot:0,id:1156},{slot:1,id:1388},{slot:2,id:1048}];
 const rerollEv=session.onDetection({visible:true,slots:afterReroll,foreground:true,now:2000});
 assert.equal(rerollEv.action,'update');
 assert.deepEqual(rerollEv.changedSlots,[1]);
 assert.equal(rerollEv.slots[1].id,1388);
 // Player Alt-Tabs out -> hides without falsely committing!
 assert.equal(session.onDetection({visible:false,foreground:false,now:2400}).action,'hide');
 // Player returns -> reappears
 assert.equal(session.onDetection({visible:true,slots:afterReroll,foreground:true,now:2800}).action,'show');
 // Player hovers left card (slot 0 -> 1156) and clicks it in-game -> popup disappears!
 assert.equal(session.noteCursor({x:590,y:540},bounds,3200),0);
 assert.equal(session.onDetection({visible:false,foreground:true,now:3400}).action,'noop');
 const committed=session.onDetection({visible:false,foreground:true,now:4100});
 assert.deepEqual(committed,{action:'picked',id:1156,slot:0});
 assert.equal(session.snapshot().phase,'idle');
});

test('auto session defaults to hiding on close even when the cursor hovered a card',()=>{
 const session=createHexAutoSession();
 session.onDetection({visible:true,slots:[{slot:0,id:1156},{slot:1,id:1030},{slot:2,id:1048}],foreground:true,now:1000});
 assert.equal(session.noteCursor({x:960,y:540},bounds,1500),1);
 assert.equal(session.onDetection({visible:false,foreground:true,now:2000}).action,'noop');
 assert.equal(session.onDetection({visible:false,foreground:true,now:2300}).action,'noop');
 assert.deepEqual(session.onDetection({visible:false,foreground:true,now:2600}),{action:'hide',reason:'closed'});
 assert.equal(session.snapshot().phase,'idle');
});

test('reset drops a previous game’s offers and cursor pick when the next game starts',()=>{
 const session=createHexAutoSession({closeConfirmFrames:2});
 const slots=[{slot:0,id:1156},{slot:1,id:1030},{slot:2,id:1048}];
 session.onDetection({visible:true,slots,foreground:true,now:1000});
 assert.equal(session.noteCursor({x:960,y:540},bounds,1100),1);
 session.reset();
 assert.equal(session.snapshot().lastCardSlot,null);
 assert.equal(session.onDetection({visible:false,foreground:true,now:1200}).action,'noop');
 assert.equal(session.onDetection({visible:true,slots,foreground:true,now:1300}).action,'show');
});
