'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {Room,Track,screenBandwidth,nextScreenCeiling}=require('../zeon-direct-call.js');
const report=(available,limited=true)=>new Map([
 ['screen',{type:'outbound-rtp',kind:'video',transportId:'transport',bytesSent:100,qualityLimitationReason:limited?'bandwidth':'none'}],
 ['transport',{type:'transport',selectedCandidatePairId:'pair'}],
 ['pair',{type:'candidate-pair',state:'succeeded',availableOutgoingBitrate:available}],
 ['unrelated',{type:'candidate-pair',state:'succeeded',availableOutgoingBitrate:99999999}]
]);
const initial=(target=6000000)=>({target,good:0,bad:0,missing:0});
test('read selected candidate pair only; unsupported metrics stay unknown',()=>{
 assert.deepEqual(screenBandwidth(report(2000000)),{available:2000000,bandwidthLimited:true});
 const missing=report(2000000);missing.delete('transport');assert.equal(screenBandwidth(missing),null);
 assert.equal(screenBandwidth(report(0)),null);
});
test('sustained congestion lowers cap gradually; recovery respects selected profile',()=>{
 let s=initial(),poor={available:2000000,bandwidthLimited:true},good={available:15000000,bandwidthLimited:false};
 s=nextScreenCeiling(s,6000000,poor);assert.equal(s.target,6000000);
 s=nextScreenCeiling(s,6000000,poor);assert.equal(s.target,4200000);
 for(let i=0;i<2;i++)s=nextScreenCeiling(s,6000000,good);assert.equal(s.target,4200000);
 s=nextScreenCeiling(s,6000000,good);assert.equal(s.target,5040000);
 for(let i=0;i<3;i++)s=nextScreenCeiling(s,6000000,good);assert.equal(s.target,6000000);
});
test('no reduction on low estimate alone or missing statistics; restore default after missing reports',()=>{
 let s=initial();
 for(let i=0;i<8;i++)s=nextScreenCeiling(s,6000000,{available:1000000,bandwidthLimited:false});
 assert.equal(s.target,6000000);
 s=initial(2000000);for(let i=0;i<2;i++)s=nextScreenCeiling(s,6000000,null);assert.equal(s.target,2000000);
 s=nextScreenCeiling(s,6000000,null);assert.equal(s.target,6000000);
});
function fixture(){
 const room=new Room();room.closed=false;room.localParticipant=room.local('local','Fixture');
 const media={kind:'video',id:'screen',addEventListener(){},stop(){}};
 room.media.set(Track.Source.ScreenShare,media);room.screenEncoding={maxBitrate:6000000,maxFramerate:60};
 function peer(id,available,limited){
  const applied=[],sender={track:media,getStats:async()=>report(available,limited),getParameters:()=>({encodings:[{}]}),setParameters:async p=>applied.push(p.encodings[0].maxBitrate)};
  const p={id,transceivers:[{},{},{sender},{}]};room.peers.set(id,p);return {p,sender,applied};
 }
 return {room,media,peer};
}
test('different viewers adapt independently without changing requested FPS',async()=>{
 const {room,peer}=fixture(),slow=peer('slow',2000000,true),fast=peer('fast',12000000,false);
 await room.configureScreenSender(slow.p);await room.configureScreenSender(fast.p);
 for(let i=0;i<2;i++)await Promise.all([room.adaptScreenPeer(slow.p),room.adaptScreenPeer(fast.p)]);
 assert.deepEqual(slow.applied,[6000000,4200000]);assert.deepEqual(fast.applied,[6000000]);
 assert.equal(room.screenEncoding.maxBitrate,6000000);assert.equal(room.screenEncoding.maxFramerate,60);
 await room.configureScreenSender(slow.p);assert.equal(slow.applied.at(-1),4200000);
 room.stopScreenAdaptation();assert.equal(slow.p.screenAdapt,null);
});
test('no overlapping reads; stale report cannot change parameters after stop',async()=>{
 const {room,peer}=fixture(),slow=peer('slow',2000000,true);await room.configureScreenSender(slow.p);
 await room.adaptScreenPeer(slow.p);
 let resolve,calls=0;slow.sender.getStats=()=>{calls++;return new Promise(r=>resolve=r);};
 const first=room.adaptScreenPeer(slow.p);await room.adaptScreenPeer(slow.p);assert.equal(calls,1);
 room.screenEncoding=null;room.stopScreenAdaptation();resolve(report(2000000));await first;
 assert.deepEqual(slow.applied,[6000000]);
});
test('rejected parameter change keeps last successful cap',async()=>{
 const {room,peer}=fixture(),slow=peer('slow',2000000,true);await room.configureScreenSender(slow.p);
 slow.sender.setParameters=async()=>{throw Error('unsupported');};
 await room.adaptScreenPeer(slow.p);await room.adaptScreenPeer(slow.p);
 assert.equal(slow.p.screenAdapt.state.target,6000000);
 room.stopScreenAdaptation();
});
