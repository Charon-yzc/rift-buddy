import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import * as recommendationCore from '../src/core/recommend.mjs';
import * as guideCore from '../src/core/guide.mjs';
import {publicClientGameId} from '../src/core/draft.mjs';
import {creativeComboContext} from '../src/core/creative-plan.mjs';
import {storedPreparation} from '../src/core/preparation.mjs';
import {rankedClientRoles,getBuild} from '../src/core/builds.mjs';
import {confirmedClientDraft} from '../src/core/draft-intents.mjs';
import {comboMembers} from '../src/core/combo-members.mjs';
import {catalogChoiceCompatible} from '../src/core/catalog-choice.mjs';
import {partyRangeCount,partyRangeMode} from '../src/core/party-range.mjs';
import {BUNDLED_CATALOG,catalogIssues} from '../src/core/catalog.mjs';
import {catalogChoiceFor} from '../src/core/catalog-choice.mjs';

const main=await fs.readFile(new URL('../electron/main.cjs',import.meta.url),'utf8');
const data=JSON.parse(await fs.readFile(new URL('./fixtures/snapshot-16.22/game.json',import.meta.url),'utf8'));
const code=main.slice(main.indexOf(' const guideConfirmedSlots='),main.indexOf(' const setGuideState=async'));
const readSelection=new Function('environment','const {currentGame,latestClient,latestLive,data,state,publicClientGameId,recommendationCore,creativeComboContext,storedPreparation,rankedClientRoles,guideCore,confirmedClientDraft,comboMembers,catalogChoiceCompatible,partyRangeCount,partyRangeMode}=environment;let {appliedGuideSelection}=environment;let manualGuideReference=null,detachedGuideSelection=false;'+code+'return currentGuideSelection();');
const choose=(currentGame,latestClient,latestLive,data,state,publicClientGameId,recommendationCore,creativeComboContext,storedPreparation,rankedClientRoles,guideCore,appliedGuideSelection)=>readSelection({currentGame,latestClient,latestLive,data,state,publicClientGameId,recommendationCore,creativeComboContext,storedPreparation,rankedClientRoles,guideCore,appliedGuideSelection,confirmedClientDraft,comboMembers,catalogChoiceCompatible,partyRangeCount,partyRangeMode});

test('the current game guide follows an applied reference build without moving an ally lane',()=>{
 const selection={id:'TahmKench',role:'support',mode:'rift',comboId:'kalista-tahm-rescue',loadoutId:'tank-peel'};
 const slots=recommendationCore.createSlots().map(s=>({...s,...(s.role==='top'?{champion:'TahmKench',clientCellId:1}:s.role==='support'?{champion:'Nami',clientCellId:2}:{})}));
 const own={id:'TahmKench',role:'top',formalRole:'top',positionKnown:true,mode:'rift'};
 const tracker={current:()=>({...own})},state={draft:{slots},preferences:{},preparations:[selection]},applied={gameId:'123',selection,choiceToken:null,planId:null,cellId:1,manualRole:null,ownRole:'top',ownId:own.id,ownMode:own.mode};
 const client={connected:true,phase:'ChampSelect',game:{gameId:'123'},session:{gameId:123,localPlayerCellId:1,myTeam:[{cellId:1,championId:223,assignedPosition:'TOP'},{cellId:2,championId:267,assignedPosition:'UTILITY'}]}};
 const before=structuredClone(state),hero=data.champions.find(c=>c.id===own.id);
 for(const phase of ['ChampSelect','GameStart','InProgress','Reconnect']){
  const current=choose(tracker,{...client,phase},null,data,state,publicClientGameId,recommendationCore,creativeComboContext,storedPreparation,rankedClientRoles,guideCore,applied);
  assert.equal(current.role,'support');assert.equal(current.formalRole,'top');assert.equal(current.loadoutId,'tank-peel');
  const actual=getBuild(hero,current.role,data,current),expected=getBuild(hero,selection.role,data,selection);
  assert.deepEqual(actual.runePage,expected.runePage);assert.deepEqual(actual.items,expected.items);
 }
 assert.deepEqual(state,before,'Reading the applied configuration must not rearrange the public team');
 const next=choose(tracker,{...client,session:{...client.session,gameId:124},game:{gameId:'124'}},null,data,state,publicClientGameId,recommendationCore,creativeComboContext,storedPreparation,rankedClientRoles,guideCore,applied);
 assert.equal(next.role,'top');assert.notEqual(next.loadoutId,'tank-peel','A next game must not inherit the old applied reference');
 own.id='Garen';client.session.myTeam[0].championId=data.champions.find(c=>c.id===own.id).key;const changed=choose(tracker,client,null,data,state,publicClientGameId,recommendationCore,creativeComboContext,storedPreparation,rankedClientRoles,guideCore,applied);
 assert.equal(changed.id,'Garen');assert.notEqual(changed.loadoutId,'tank-peel');
});

test('a real public community pairing never replaces the applied or automatic ordinary lane guide',()=>{
 const slots=recommendationCore.createSlots().map(s=>({...s,party:s.role==='bottom',...(s.role==='bottom'?{champion:'Jinx',clientCellId:1,locked:true}:s.role==='support'?{champion:'Braum',clientCellId:2,locked:true}:{})}));
 const own={id:'Jinx',role:'bottom',formalRole:'bottom',positionKnown:true,mode:'rift',comboId:'jinx-braum'},tracker={current:()=>({...own})};
 const client={connected:true,phase:'ChampSelect',game:{gameId:'123'},session:{gameId:123,localPlayerCellId:1,myTeam:[{cellId:1,championId:222,assignedPosition:'BOTTOM'},{cellId:2,championId:201,assignedPosition:'UTILITY'}]}};
 const generic={id:'Jinx',role:'bottom',mode:'rift',loadoutId:'default',coreAuto:true,conditions:[]},state={draft:{slots},preferences:{},preparations:[generic,{...generic,comboId:'jinx-braum',loadoutId:'crit-carry'}]};
 const applied={gameId:'123',selection:generic,choiceToken:null,planId:null,cellId:1,manualRole:null,ownRole:'bottom',ownId:own.id,ownMode:own.mode};
 for(const remembered of [null,applied]){
  const current=choose(tracker,client,null,data,state,publicClientGameId,recommendationCore,creativeComboContext,storedPreparation,rankedClientRoles,guideCore,remembered);
  assert.equal(current.id,'Jinx');assert.equal(current.role,'bottom');assert.equal(current.comboId,undefined);assert.equal(current.loadoutId,'default');
 }
 assert.equal(own.comboId,'jinx-braum','The public tracker must not be mutated');
});

test('same-game restart preserves a complete explicitly chosen community configuration, while a next game cannot restore it',()=>{
 const currentData={...data,catalog:BUNDLED_CATALOG,catalogInfo:catalogIssues(BUNDLED_CATALOG,data)},combo=BUNDLED_CATALOG.duos.find(row=>row.id==='jinx-braum');assert(combo);
 const slots=recommendationCore.createSlots().map(s=>({...s,party:s.role==='bottom',...(s.role==='bottom'?{champion:'Jinx',clientCellId:1,locked:true}:s.role==='support'?{champion:'Braum',clientCellId:2,locked:true}:{})}));
 const own={id:'Jinx',role:'bottom',formalRole:'bottom',positionKnown:true,mode:'rift'},tracker={current:()=>({...own})},selection={...own,comboId:combo.id,loadoutId:'crit-carry',coreIndex:1};
 const state={draft:{slots,catalogChoice:catalogChoiceFor(combo,'11111111-1111-4111-8111-111111111111')},preferences:{},preparations:[selection],guide:{selection,match:{gameId:'123'}}};
 const client={connected:true,phase:'ChampSelect',game:{gameId:'123'},session:{gameId:123,localPlayerCellId:1,myTeam:[{cellId:1,championId:222,assignedPosition:'BOTTOM'},{cellId:2,championId:201,assignedPosition:'UTILITY'}]}};
 const read=()=>choose(tracker,client,null,currentData,state,publicClientGameId,recommendationCore,creativeComboContext,storedPreparation,rankedClientRoles,guideCore,null);
 const restored=read();assert.equal(restored.comboId,combo.id);assert.equal(restored.loadoutId,'crit-carry');assert.equal(restored.coreIndex,1);
 client.game.gameId='124';client.session.gameId=124;assert.equal(read().comboId,undefined);
 client.game.gameId='123';client.session.gameId=123;delete state.draft.catalogChoice;assert.equal(read().comboId,undefined,'The current public pair alone is insufficient');
});
