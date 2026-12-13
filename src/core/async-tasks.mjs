// Coalesce background polling while preserving a user-requested foreground sync.
// A click during an in-flight poll must never silently disappear.
// Rune-context verification must start a read after any older read settles.
export function createClientSync(run){
 let current=null,isManual=false,pendingRefresh=null;
 const pendingChecks=new Set();
 return async function request(manual=false,{fresh=false,backgroundIf}={}){
  // Event bursts need one read after the current one. Explicit fresh reads
  // (including rune verification) each retain their own ordering guarantee.
  if(backgroundIf){
   if(!backgroundIf())return;
   if(current){
    pendingChecks.add(backgroundIf);
    const resume=()=>{
     const checks=[...pendingChecks];
     pendingChecks.clear();pendingRefresh=null;
     return request(manual,{fresh,backgroundIf:()=>checks.some(check=>check())});
    };
    return pendingRefresh??=current.then(resume,resume);
   }
  }
  while(current){
   const previous=current;
   if(!fresh&&(!manual||isManual))return previous;
   await previous.catch(()=>{});
  }
  isManual=manual;
  const operation=Promise.resolve().then(()=>run(manual,fresh));current=operation;
  try{return await operation;}finally{if(current===operation)current=null;}
 };
}
