import https from 'node:https';
// Fixed endpoint configuration adapted from Akari builtin.ts at 60f1584c.
const tencent={HN1:['艾欧尼亚','hn1-k8s'],HN10:['黑色玫瑰','hn10-k8s'],TJ100:['联盟四区','tj100'],TJ101:['联盟五区','tj101'],NJ100:['联盟一区','nj100'],GZ100:['联盟二区','gz100'],CQ100:['联盟三区','cq100'],BGP2:['峡谷之巅','bgp2-k8s'],PBE:['国服测试服','pbe'],PREPBE:['国服预测试服','prepbe']};
export const SGP_SERVERS=Object.fromEntries(Object.entries(tencent).map(([id,[name,host]])=>['TENCENT_'+id,{name,base:`https://${host}-sgp.lol.qq.com:21019`,common:`https://${host}-sgp.lol.qq.com:21019`,region:id,tencent:true}]));
for(const [id,name,base,common,region] of [
 ['TW2','台湾','apse1','tw2','TW2'],['SG2','新加坡','apse1','sg2','SG2'],['PH2','菲律宾','apse1','ph2','PH2'],['VN2','越南','apse1','vn2','VN2'],['TH2','泰国','apse1','th2','TH2'],['PBE','测试服','usw2','pbe','PBE1'],['EUW','西欧','euc1','euw','EUW1'],['JP','日本','apne1','jp','JP1'],['RU','俄罗斯','euc1','ru','RU'],['BR1','巴西','usw2','br','BR1'],['OC1','大洋洲','apse1','oce','OC1'],['TR1','土耳其','euc1','tr','TR1'],['LA1','拉美北','usw2','lan','LA1'],['LA2','拉美南','usw2','las','LA2'],['NA1','北美','usw2','na','NA1'],['KR','韩国','apne1','kr','KR']])SGP_SERVERS[id]={name,base:`https://${base}-red.pp.sgp.pvp.net`,common:`https://${common}-red.lol.sgp.pvp.net`,region,tencent:false};
export function sgpServerId(auth,locale={}){const r=String(auth.region||locale.region||'').toUpperCase(),p=String(auth.rsoPlatformId||'').toUpperCase();return r==='TENCENT'?(p?'TENCENT_'+p:''):({NA:'NA1',BR:'BR1',TR:'TR1',LAN:'LA1',LAS:'LA2',OCE:'OC1',EUW1:'EUW',JP1:'JP'}[r]||r);}
const sgpAgent=new https.Agent({keepAlive:true,maxSockets:16,maxFreeSockets:8,timeout:8000});
const serverCooldowns=new Map();
export function sgpRequest({server,route,token,method='GET',body,common=false}){
 const cooldown=serverCooldowns.get(server);if(cooldown&&Date.now()-cooldown<30000)throw Error('战绩后台暂不可用（冷却中）');
 const config=SGP_SERVERS[server];if(!config||!/^\/(?:match-history-query|summoner-ledge|gsm|challenges-client)\/v[12]\//.test(route)||typeof token!=='string'||!token||/[\r\n]/.test(token))throw Error('战绩后台配置或认证不可用');
 const url=new URL(route,common?config.common:config.base),payload=body===undefined?null:JSON.stringify(body);
 return new Promise((resolve,reject)=>{
  let settled=false,res=null;
  const finish=(error,value)=>{if(settled)return;settled=true;if(error)reject(error);else resolve(value);};
  const req=https.request(url,{method,agent:sgpAgent,timeout:3000,headers:{Accept:'application/json',Authorization:'Bearer '+token,...(payload?{'Content-Type':'application/json','Content-Length':Buffer.byteLength(payload)}:{})}},response=>{
   res=response;const chunks=[];let size=0;
   res.on('data',chunk=>{if(settled)return;size+=chunk.length;if(size>8_000_000){finish(Error('战绩后台响应过大'));res.destroy?.();req.destroy();return;}chunks.push(chunk);});
   res.on('error',()=>finish(Error('战绩后台读取中断')));
   res.on('aborted',()=>finish(Error('战绩后台读取中断')));
   res.on('end',()=>{if(settled)return;if(res.statusCode!==200){if(res.statusCode>=500)serverCooldowns.set(server,Date.now());const e=Error(res.statusCode===401||res.statusCode===403?'战绩后台认证失效或不支持此大区':res.statusCode===429?'战绩查询过于频繁，请稍后重试':`战绩后台暂不可用（${res.statusCode}）`);e.status=res.statusCode;finish(e);return;}serverCooldowns.delete(server);try{finish(null,JSON.parse(Buffer.concat(chunks).toString('utf8')));}catch{finish(Error('战绩后台数据格式异常'));}});
   res.on('close',()=>finish(Error('战绩后台读取中断')));
  });
  req.on('timeout',()=>{serverCooldowns.set(server,Date.now());const err=Error(res?'战绩后台读取超时':'无法连接战绩后台，请检查网络或切换客户端数据源');finish(err);res?.destroy?.();req.destroy(err);});
  req.on('error',()=>{serverCooldowns.set(server,Date.now());finish(Error('无法连接战绩后台，请检查网络或切换客户端数据源'));});
  if(payload)req.write(payload);req.end();
 });
}
