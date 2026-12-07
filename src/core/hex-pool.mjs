import observations from '../../data/hex-hero-observations.json' with {type:'json'};
import {hexCatalogDisabled} from './hex-catalog.mjs';
export {hexCatalogDisabled} from './hex-catalog.mjs';
import {validCurrentHexReference,validHexReference} from './builds.mjs';
import {hexAcquisitionRules} from './hex-mode-rules.mjs';
import {validHexPoolRecord} from './hex-pool-evidence.mjs';
import {hexHandbookAugmentEntries} from './hex-acquisition.mjs';
import {isCurrentHexData,isReadableHexData} from './hex-data-current.mjs';
import {championIndex} from './client-dictionary.mjs';

const poolRecordMemo=new WeakMap();
function cachedValidPoolRecord(record,hero,patch){
 if(!record||typeof record!=='object')return null;
 const cached=poolRecordMemo.get(record);
 if(cached&&cached.hero===hero&&cached.patch===patch&&cached.fetchedAt===record.fetchedAt&&cached.sourceUrl===record.sourceUrl&&cached.rowsRef===record.rows&&cached.rowsLen===record.rows?.length){
  return cached.result;
 }
 const result=validHexPoolRecord(record,hero,patch);
 poolRecordMemo.set(record,{hero,patch,fetchedAt:record.fetchedAt,sourceUrl:record.sourceUrl,rowsRef:record.rows,rowsLen:record.rows?.length,result});
 return result;
}

// A reference table can be truncated; absence never proves exclusion.
// AugmentLevelData describes augment upgrades, not selection rounds.
export function hexHeroPool({data,hero,round=0,mechanism='unknown'}){
 const rules=hexAcquisitionRules({patch:data.patch,mechanism});
 const stage=rules.stages.find(entry=>entry.id===round),path=rules.paths.find(entry=>entry.id===round);round=stage||path?round:0;
 const champion=championIndex(data.champions).byId.get(hero),ref=data.hexBuilds?.[hero];
 const reviewed=isCurrentHexData(data),readable=reviewed||isReadableHexData(data),current=!!champion&&(reviewed?validHexReference(ref,champion,data):validCurrentHexReference(ref,champion,data));
 const reference=new Set(current?ref.augmentIds:[]),bundled=readable&&champion?validHexPoolEvidence(data.hexPoolObservations||observations,hero,data.patch):null,remote=current?cachedValidPoolRecord(ref.poolEvidence,hero,data.patch):null,evidence=remote&&(!bundled||Date.parse(remote.fetchedAt)>Date.parse(bundled.fetchedAt))?remote:bundled;
 const selected=new Map();
 if(evidence?.rows){
  for(let i=0;i<evidence.rows.length;i++)selected.set(evidence.rows[i].id,evidence.rows[i]);
 }
 const source=`https://raw.communitydragon.org/${data.patch}/game/maps/modespecificdata/kiwi.bin.json`;
 const counts={disabled:0,observed:0,unobserved:0,reference:0,unknown:0,special:0};
 const handbook=hexHandbookAugmentEntries(data);
 const rows=new Array(handbook.length);
 for(let i=0;i<handbook.length;i++){
  const {augment:a,acquisition,disabled}=handbook[i];
  if(acquisition.kind==='headliner-skill'){
   counts.special++;
   rows[i]={id:a.id,status:'special',label:'主秀技能增强',reason:acquisition.note,sourceUrl:acquisition.sourceUrl,acquisition};
   continue;
  }
  const record=selected.get(a.id),status=disabled?'disabled':record?.games>0?'observed':record?.games===0?'unobserved':reference.has(a.id)?'reference':'unknown';
  counts[status]++;
  const row={id:a.id,status,label:disabled?'资料禁用':round?stage||path?.kind==='regular'?'该轮未确认':'该来源未确认':status==='observed'?'有选取记录':status==='unobserved'?'样本未观察':status==='reference'?'来源有列':'英雄池待确认',
   reason:disabled?'当前补丁客户端目录显式禁用；不作为普通抽取候选。服务器热更新、转化及任务赠予另算。'+(record?.games>0?'站点仍有选取记录，不据此断言本局绝对拿不到。':''):round?(stage?'第'+stage.id+'次完整候选池尚未核实。':(path?.condition||'')+'现有来源未确认这条途径的完整池。'):status==='observed'?'该英雄的站点样本中有 '+record.games+' 局选取记录；可能含转化／赠予，不证明具体轮次或直接抽取资格。':status==='unobserved'?'该来源的本补丁样本未观察到选取；不等于服务器禁止。':status==='reference'?'本版本该英雄来源页面列出此项；榜单可能截断，不是完整可获取池。':'尚无完整英雄资格规则；未上榜、零样本或不适合都不代表拿不到。',sourceUrl:disabled?source:record?evidence.sourceUrl:status==='reference'?ref.sourceUrl:null,...(record?{games:record.games,withheld:record.withheld}:{})};
  if(acquisition.unlock){row.acquisition=acquisition;row.reason+=' '+acquisition.note;if(!row.sourceUrl)row.sourceUrl=acquisition.sourceUrl;}
  rows[i]=row;
 }
 return {hero:champion?{id:champion.id,name:champion.name}:null,patch:data.patch,round,stage,path,rules,rows,evidence:evidence?{source:evidence.source,sourceUrl:evidence.sourceUrl,fetchedAt:evidence.fetchedAt,records:evidence.rows.length}:null,
  counts,complete:false,roundsComplete:false};
}

export function validHexPoolEvidence(snapshot,hero,patch){
 return snapshot?.schema===1&&snapshot.patch===patch&&snapshot.kind==='selected-game-counts'?cachedValidPoolRecord(snapshot.entries?.[hero],hero,patch):null;
}
