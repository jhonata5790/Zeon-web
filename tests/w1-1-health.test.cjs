'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {metrics,policy,create}=require('../receiver-health.js');
const sample=(i,extra={})=>({id:'screen',ssrc:1,timestamp:i*2000,framesReceived:i*60,framesDecoded:i*58,bytesReceived:i*1000000,packetsReceived:i*1000,packetsLost:i*2,jitter:.008,jitterBufferEmittedCount:i*58,jitterBufferDelay:i*2.9,freezeCount:0,...extra});
test('interval metrics distinguish incoming, decoded and displayed frames',()=>{
 const m=metrics(sample(2),sample(1),{at:4000,total:110,dropped:6},{at:2000,total:50,dropped:2});
 assert.equal(m.receivedFps,30);assert.equal(m.decodedFps,29);assert.equal(m.displayedFps,28);assert.equal(m.bitrateMbps,4);assert.ok(Math.abs(m.bufferMs-50)<1e-8);
});
test('counter reset, new RTP identity, and unsupported metrics are not fabricated',()=>{
 const m=metrics(sample(2,{ssrc:2}),sample(1),{at:4000,total:5,dropped:0},{at:2000,total:50,dropped:2});
 assert.equal(m.receivedFps,null);assert.equal(m.displayedFps,null);assert.equal(m.bufferMs,null);
 assert.equal(metrics({},null,null,null).decodedFps,null);
});
test('adaptive buffer requires sustained evidence, not one noisy sample',()=>{
 let s={target:null,good:0,bad:0};const good={receivedFps:30,jitterMs:8,lostPct:.1,freezeCount:0};
 s=policy(s,good);s=policy(s,good);assert.equal(s.target,null);s=policy(s,good);assert.equal(s.target,60);
 const bad={...good,jitterMs:50};s=policy(s,bad);assert.equal(s.target,60);s=policy(s,bad);assert.equal(s.target,140);
 assert.equal(policy(s,{...good,receivedFps:0}).target,140);
});
function fixture(){
 let i=0,total=0,plays=0;const hints=[];
 const track={getReceiverStats:async()=>sample(++i),setReceiverBufferTarget:n=>{hints.push(n);return true;}};
 const video={isConnected:true,paused:false,srcObject:{},getVideoPlaybackQuality:()=>({totalVideoFrames:total+=60,droppedVideoFrames:0}),play:async()=>{plays++;}};
 return {track,video,hints,plays:()=>plays};
}
test('automatic is default, opt-in hints reset when hidden or detached',async()=>{
 const f=fixture(),h=create();h.bind(f.track,f.video);
 for(let i=1;i<=4;i++)await h.tick(i*2000);assert.deepEqual(f.hints,[null]);
 assert.equal(h.toggle(),true);for(let i=5;i<=7;i++)await h.tick(i*2000);assert.deepEqual(f.hints,[null,60]);
 h.suspend();assert.deepEqual(f.hints,[null,60,null]);assert.equal(await h.tick(16000,false),null);
 h.clear();assert.equal(await h.tick(18000),null);
});
test('single pending request; stale result ignored after detach',async()=>{
 const f=fixture(),h=create();let resolve,calls=0;f.track.getReceiverStats=()=>{calls++;return new Promise(r=>resolve=r);};h.bind(f.track,f.video);
 const a=h.tick(2000),b=h.tick(2100);assert.equal(a,b);await Promise.resolve();assert.equal(calls,1);
 h.clear();resolve(sample(1));assert.equal(await a,null);
});
test('render stalls require decoded movement; paused playback retry is rate limited',async()=>{
 const f=fixture(),h=create();f.video.getVideoPlaybackQuality=()=>({totalVideoFrames:0,droppedVideoFrames:0});h.bind(f.track,f.video);
 await h.tick(2000);assert.equal((await h.tick(4000)).status,'receiving');assert.equal((await h.tick(6000)).status,'render-stall');
 f.video.paused=true;await h.tick(8000);await h.tick(10000);assert.equal(f.plays(),1);await h.tick(18000);assert.equal(f.plays(),2);
 h.clear();
});
test('unsupported buffer API stays automatic without affecting stats',async()=>{
 const f=fixture(),h=create();delete f.track.setReceiverBufferTarget;h.bind(f.track,f.video);assert.equal(h.toggle(),false);assert.equal((await h.tick(2000)).bufferAvailable,false);
});
