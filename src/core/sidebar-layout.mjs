export const SIDEBAR_AUTO_COLLAPSE_WIDTH=1100;

export function sidebarCollapsed(manual,width){
 return typeof manual==='boolean'?manual:width<SIDEBAR_AUTO_COLLAPSE_WIDTH;
}

export function sidebarClock(seconds){
 if(!Number.isFinite(seconds)||seconds<0)return '';
 const whole=Math.floor(seconds);
 return `${Math.floor(whole/60)}:${String(whole%60).padStart(2,'0')}`;
}

export function sidebarRoomCount(room){
 if(!['host','client'].includes(room?.mode)||room.transport==='relay'&&room.link!=='connected')return null;
 return Array.isArray(room.members)&&room.members.length?room.members.length:null;
}
