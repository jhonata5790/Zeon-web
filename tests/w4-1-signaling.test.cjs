'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {Room,Track}=require('../zeon-direct-call.js');
const {randomUUID}=require('node:crypto');
globalThis.crypto??={randomUUID};
class Socket{
 static instances=[];
 constructor(url){this.url=url;this.readyState=0;this.sent=[];Socket.instances.push(this);}
 open(){this.readyState=1;this.onopen?.();}
 send(s){this.sent.push(JSON.parse(s));}
 receive(msg){this.onmessage?.({data:JSON.stringify(msg)});}
 close(){this.readyState=3;this.onclose?.();}
 join(status='ok'){const join=this.sent.find(m=>m.event==='phx_join');this.receive({topic:join.topic,event:'phx_reply',ref:join.ref,join_ref:join.join_ref,payload:{status}});}
}
globalThis.WebSocket=Socket;
const base={url:'https://fixture.supabase.co',key:'public-fixture',accessToken:'initial-fixture',userId:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',channelId:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'};
const flush=()=>new Promise(r=>setImmediate(r));
async function setup(refresh=async()=>({...base,accessToken:'fresh-fixture'})){
 const room=new Room(),connecting=room.connect({...base,refresh});
 const ws=Socket.instances.at(-1);ws.open();ws.join();await connecting;
 return {room,ws};
}
async function attempt(room){
 clearTimeout(room.signalRetryTimer);room.signalRetryTimer=null;
 const p=room.retrySignaling(room.signalEpoch);await flush();return {p,ws:Socket.instances.at(-1)};
}
test('temporary socket loss retains media, rejoins private room with fresh token and new presence identity',async()=>{
 const {room,ws}=await setup();try{
  const oldId=room.id,oldHandler=ws.onmessage;let stops=0;
  const media={kind:'video',stop(){stops++;}};
  room.media.set(Track.Source.ScreenShare,media);
  room.localParticipant.trackPublications.set(Track.Source.ScreenShare,{track:{mediaStreamTrack:media}});
  ws.close();assert.equal(room.signalState,'reconnecting');assert.equal(room.connected,false);
  assert.equal(room.media.get(Track.Source.ScreenShare),media);assert.equal(stops,0);
  const {p,ws:next}=await attempt(room);assert.notEqual(next,ws);
  next.open();const join=next.sent[0];assert.equal(join.payload.access_token,'fresh-fixture');assert.equal(join.payload.config.private,true);
  assert.notEqual(join.payload.config.presence.key,oldId);
  next.join();await p;
  assert.equal(room.connected,true);assert.equal(room.signalState,'connected');
  assert.equal(room.id,join.payload.config.presence.key);assert.ok(room.retiredIds.has(oldId));
  assert.equal(room.media.get(Track.Source.ScreenShare),media);assert.equal(stops,0);
  oldHandler({data:JSON.stringify({topic:room.topic,event:'phx_close'})});assert.equal(room.connected,true);
 }finally{await room.disconnect();}
});
test('explicit permission rejection closes call instead of retrying',async()=>{
 const {room,ws}=await setup();ws.close();
 const {p,ws:next}=await attempt(room);next.open();next.join('error');await p;await flush();
 assert.equal(room.closed,true);assert.equal(room.signalRetryTimer,null);assert.equal(room.socket,null);
});
test('changed account or backend cannot rejoin old room',async()=>{
 const {room,ws}=await setup(async()=>({...base,userId:'cccccccc-cccc-4ccc-8ccc-cccccccccccc'}));ws.close();
 const count=Socket.instances.length;const {p}=await attempt(room);await p;await flush();
 assert.equal(Socket.instances.length,count);assert.equal(room.closed,true);
});
test('transient revalidation errors are bounded to four attempts',async()=>{
 let requests=0;const {room,ws}=await setup(async()=>{requests++;throw Error('offline');});ws.close();
 for(let i=0;i<4;i++){const {p}=await attempt(room);await p;}
 await flush();assert.equal(requests,4);assert.equal(room.closed,true);assert.equal(room.signalRetryTimer,null);
});
test('leaving while revalidation is pending never opens another socket',async()=>{
 let finish;const {room,ws}=await setup(()=>new Promise(r=>finish=r));ws.close();
 const count=Socket.instances.length,{p}=await attempt(room);
 await room.disconnect();finish({...base,accessToken:'late'});await p;
 assert.equal(Socket.instances.length,count);assert.equal(room.closed,true);assert.equal(room.signalRetryTimer,null);
});
test('server system rejection stops private media rather than silently retrying',async()=>{
 const {room,ws}=await setup();let stops=0;const media={stop(){stops++;}};
 room.media.set(Track.Source.Microphone,media);room.localParticipant.trackPublications.set(Track.Source.Microphone,{track:{mediaStreamTrack:media}});
 ws.receive({topic:room.topic,event:'system',payload:{extension:'system',status:'error'}});
 await flush();assert.equal(room.closed,true);assert.equal(stops,1);assert.equal(room.signalRetryTimer,null);
});
test('failed initial join does not start recovery loop',async()=>{
 const room=new Room(),p=room.connect(base),ws=Socket.instances.at(-1);
 ws.open();ws.join('error');await assert.rejects(p,/recusou/);
 assert.equal(room.closed,true);assert.equal(room.signalRetryTimer,null);
});
