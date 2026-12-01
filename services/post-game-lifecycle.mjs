const phases=new Set(['PreEndOfGame','WaitingForStats','EndOfGame']);
const gameId=value=>/^[1-9]\d{0,19}$/.test(String(value??''))?String(value):'';
const reportMaps=new Map([['CLASSIC',11],['ARAM',12],['KIWI',12]]);
const differentNumber=(a,b)=>a!=null&&b!=null&&Number(a)!==Number(b);

function contradicts(game,reference){
 if(differentNumber(game?.mapId,reference?.mapId)||differentNumber(game?.queueId,reference?.queueId))return true;
 const mode=game?.gameMode,expected=reference?.gameMode;
 if(!mode||!expected||mode===expected)return false;
 // Gameflow can identify a known Mayhem match as ARAM.
 return Number(game.queueId??reference.queueId)!==2400||!(mode==='ARAM'&&expected==='KIWI'||mode==='KIWI'&&expected==='ARAM');
}

// One bounded, local result per client/account/game. Incomplete statistics are
// retried by the existing status poll; an old request can never own a new round.
export function createPostGameLifecycle({read,show,hide,current,now=Date.now}){
 let context=null,flight=null,handled='',dismissed=null,retryAt=0,attempts=0,disposed=false;
 const identity=c=>c?.connected&&phases.has(c.phase)&&c.enabled!==false&&c.game?.modeConflict!==true&&c.transport&&gameId(c.gameId)&&c.account?
  {gameId:gameId(c.gameId),account:c.account,transport:c.transport,game:c.game}:null;
 function same(a,b){
  if(!a||!b)return !a&&!b;
  return a.gameId===b.gameId&&a.account===b.account&&a.transport===b.transport;
 }
 function observe(){
  const next=disposed?null:identity(current());
  if(!same(context,next)){context=next;handled='';attempts=0;retryAt=0;hide();}
  if(!context||flight||handled||(dismissed?.gameId===context.gameId&&dismissed.account===context.account)||now()<retryAt||attempts>=12)return flight;
  const captured=context,requestContext={...captured,game:structuredClone(next.game)};attempts++;
  const task=Promise.resolve().then(()=>read(requestContext)).then(report=>{
   if(disposed||context!==captured||!report||gameId(report.gameId)!==captured.gameId)return;
   const latest=identity(current());
   if(!same(captured,latest))return;
   const reportGame={gameMode:report.gameMode,queueId:report.queueId,mapId:report.mapId??reportMaps.get(report.gameMode)};
   if(contradicts(latest.game,requestContext.game)||contradicts(latest.game,reportGame))return;
   show(report);handled=captured.gameId;
  }).catch(()=>{}).finally(()=>{if(flight===task)flight=null;if(context===captured)retryAt=now()+Math.min(15000,1500*attempts);});
  flight=task;return task;
 }
 function dismiss(id){
  const accepted=gameId(id);
  if(handled===accepted&&context?.gameId===accepted&&same(context,identity(current())))dismissed={account:context.account,gameId:accepted};
 }
 return {observe,dismiss,dispose(){disposed=true;context=null;dismissed=null;hide();}};
}
