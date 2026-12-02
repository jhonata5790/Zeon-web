/* S4.1: receive-only private account invalidation channel. REST remains authoritative. */
(function(root){'use strict';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function create({ticket,onChange,onState=()=>{},Socket=globalThis.WebSocket,clock=globalThis}){
 let socket=null,scope='',generation=0,retry=0,reconnect=0,heartbeat=0,renew=0,deadline=0,batch=0,seq=0,join='',pendingBeat='',topic='',ready=false,connecting=false,dirty=new Set();
 function state(value){onState(value);}
 function clear(){for(const id of [reconnect,deadline,batch])if(id)clock.clearTimeout(id);for(const id of [heartbeat,renew])if(id)clock.clearInterval(id);reconnect=heartbeat=renew=deadline=batch=0;pendingBeat='';dirty.clear();ready=false;connecting=false;if(socket){const old=socket;socket=null;old.onopen=old.onmessage=old.onclose=old.onerror=null;try{old.close();}catch{}}}
 function stop(){generation++;scope='';retry=0;clear();state('idle');}
 function enqueue(kind){if(!['dm','messages','directory','profile','social','call','all'].includes(kind))return;dirty.add(kind);if(!batch){const gen=generation;batch=clock.setTimeout(()=>{batch=0;if(gen!==generation)return;const kinds=[...dirty];dirty.clear();onChange(kinds);},200);}}
 function failed(gen){if(gen!==generation||!scope)return;generation++;clear();state('fallback');const g=generation;reconnect=clock.setTimeout(()=>{reconnect=0;if(g===generation)void connect(g);},Math.min(30000,1000*2**Math.min(retry++,5)));}
 function send(event,payload,target=topic){if(!socket||socket.readyState!==1)return '';const ref=String(++seq);socket.send(JSON.stringify({topic:target,event,payload,ref,join_ref:target===topic?join:null}));return ref;}
 async function connect(gen){if(gen!==generation||!scope||connecting||!Socket)return;connecting=true;state('connecting');try{
  const info=await ticket(scope);if(gen!==generation)return;if(info?.scope!==scope||!UUID.test(info.userId||'')||scope!==info.url+'|'+info.userId||!/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(info.url)||!info.key||!info.accessToken)throw Error('Sessão inválida');
  topic='realtime:zeon:sync:'+info.userId;const ws=new Socket(info.url.replace('https:','wss:')+'/realtime/v1/websocket?vsn=1.0.0&apikey='+encodeURIComponent(info.key));socket=ws;
  deadline=clock.setTimeout(()=>failed(gen),12000);
  ws.onopen=()=>{if(gen!==generation)return;try{join=String(seq+1);send('phx_join',{access_token:info.accessToken,config:{broadcast:{ack:false,self:false},presence:{enabled:false},postgres_changes:[],private:true}});}catch{failed(gen);}};
  ws.onmessage=e=>{if(gen!==generation)return;let m;try{m=JSON.parse(e.data);}catch{return;}if(m.topic==='phoenix'&&m.event==='phx_reply'&&m.ref===pendingBeat){pendingBeat='';return;}if(m.topic!==topic)return;
   if(m.event==='phx_reply'&&m.ref===join&&!ready){if(m.payload?.status!=='ok'){failed(gen);return;}clock.clearTimeout(deadline);deadline=0;ready=true;connecting=false;retry=0;state('connected');enqueue('all');return;}
   if(m.event==='phx_error'||m.event==='phx_close'){failed(gen);return;}
   if(ready&&m.event==='broadcast'&&m.payload?.event==='invalidate')enqueue(m.payload?.payload?.kind);
  };
  ws.onerror=ws.onclose=()=>failed(gen);
  heartbeat=clock.setInterval(()=>{if(gen!==generation)return;if(!ready||pendingBeat){failed(gen);return;}try{pendingBeat=send('heartbeat',{},'phoenix');if(!pendingBeat)failed(gen);}catch{failed(gen);}},20000);
  renew=clock.setInterval(async()=>{if(gen!==generation||!ready)return;try{const next=await ticket(scope);if(gen!==generation)return;if(next?.scope!==scope||!next.accessToken){failed(gen);return;}send('access_token',{access_token:next.accessToken});}catch{failed(gen);}},5*60*1000);
 }catch{failed(gen);}}
 function start(next){if(!next){stop();return;}if(scope===next&&(socket||reconnect||connecting))return;stop();scope=next;void connect(generation);}
 return {start,stop};
}
const api=Object.freeze({create});if(typeof module==='object'&&module.exports)module.exports=api;else root.ZeonRealtimeSync=api;
})(typeof globalThis!=='undefined'?globalThis:this);
