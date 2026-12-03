import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {validAbilityReference,championAbilities,abilityVector,abilityDescriptionSegments} from '../src/core/abilities.mjs';
import {championReferenceView,referenceHeroTiles} from '../src/champion-reference-view.mjs';
import {loadAbilities} from '../services/abilities.mjs';
import {imageEntries} from '../services/image-cache.mjs';
const data=JSON.parse(await fs.readFile('data/game.json','utf8'));
data.abilityReference=JSON.parse(await fs.readFile('data/abilities.json','utf8'));
data.patchNotes=JSON.parse(await fs.readFile('data/patch-notes.json','utf8'));
test('all bundled champions have resolved five-slot descriptions, explicit provenance and offline icons',async()=>{
 assert.equal(validAbilityReference(data.abilityReference,data),true);
 assert.equal(data.abilityReference.champions.length,173);
 const icons=imageEntries(data).filter(([key])=>key.startsWith('ability/'));assert.equal(icons.length,865);
 for(const [key] of icons){const bytes=await fs.readFile('data/images/'+key+'.png');assert.deepEqual([...bytes.subarray(0,8)],[137,80,78,71,13,10,26,10]);}
 for(const c of data.abilityReference.champions)for(const a of c.abilities)for(const part of [a,...a.variants])assert.doesNotMatch(part.description,/@[^@]+@|\{\{|<[^>]+>/);
});
test('invalid, stale or incomplete reference cannot silently masquerade as current data',async()=>{
 const clone=()=>structuredClone(data.abilityReference);
 for(const change of [r=>r.champions.pop(),r=>r.champions.push(r.champions[0]),r=>r.champions[0].abilities[0].description='@unresolved@',r=>r.champions[0].abilities[1].metrics[0].values=[NaN],r=>r.champions[0].source.url='http://evil.test',r=>r.version='16.19.1']){const r=clone();change(r);assert.equal(validAbilityReference(r,data),false);}
 const [major,minor]=data.patch.split('.').map(Number),nextPatch=major+'.'+(minor+1),next={...data,patch:nextPatch,version:nextPatch+'.1'};assert.equal(validAbilityReference(data.abilityReference,next),false);assert.equal(validAbilityReference(data.abilityReference,next,{allowOlder:true}),true);
 assert.match(championReferenceView(next,{id:'Ahri'}),/请按不同版本参考/);
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'rift-buddy-ability-'));assert.equal(await loadAbilities(root,data),null);
 await fs.writeFile(path.join(root,'abilities.json'),'{broken');assert.equal(await loadAbilities(root,data),null);
});
test('hero query, concrete skill numbers, recent mixed changes and configuration links are reachable',()=>{
 assert.match(referenceHeroTiles(data,{query:'狐狸'}),/data-id="Ahri"/);
 assert.doesNotMatch(referenceHeroTiles(data,{query:'狐狸'}),/data-id="Garen"/);
 const ahri=championReferenceView(data,{id:'Ahri',skill:'Q'});assert.match(ahri,/data-reference-skill="Q"/);assert.match(ahri,/55 \/ 65 \/ 75 \/ 85 \/ 95/);assert.match(ahri,/data-action="build"/);assert.match(ahri,/ability\/Ahri-Q.png/);assert.doesNotMatch(ahri,/data-action="(?:apply-runes|prepare-client|lock-in)"/);
 const vayne=championReferenceView(data,{id:'Vayne',tab:'changes'});assert.match(vayne,/调整/);assert.match(vayne,/生命回复/);assert.match(vayne,/data-action="link"/);
 assert.equal(abilityVector([7,7,7]),'7');assert.equal(abilityDescriptionSegments('【10/20/30】 +50%【法术强度】')[1].rankVector,true);
});
