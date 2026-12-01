// The scan renderer displays one note per recognized card. Prepare its text at the IPC
// boundary so game-state consumers keep the original mechanical conflicts and synergies.
export function hexOverlayState(result){
 if(!result)return result;
 const state={...result,diagnosticOnly:!!result.diagnosticOnly},verdict=result.verdict;
 if(!verdict?.cards?.length)return state;
 const cards=verdict.cards.map((card,index)=>{
  const match=card.radarMatch;
  const partial=verdict.incompleteOffers&&index===0;
  if(!match&&!partial)return card;
  const conflict=card.conflicts[0];
  const notes=[];
  if(partial)notes.push(`仅识别到 ${verdict.cards.length}/3 张候选，请补全后再比较首选`);
  if(conflict)notes.unshift(conflict);
  if(match){
   const warning=card.radarConflict||match.evidenceTier==='conflict-warning';
   const badge=warning?'套路冲突':match.completesCombo&&!conflict?'凑齐套路':'单卡匹配';
   const title=[...match.title];
   const shortTitle=title.length>18?title.slice(0,18).join('')+'…':match.title;
   notes.push(`【${badge}】${shortTitle} · ${match.evidenceScope}`);
  }
  const synergy=card.synergies.find(note=>note!==`社区套路成型「${match?.title}」`);
  if(synergy&&!conflict)notes.push(synergy);
  const field=conflict?'conflicts':'synergies';
  return {...card,[field]:[notes.join(' · '),...card[field].slice(1)]};
 });
 state.verdict={...verdict,cards};
 return state;
}
