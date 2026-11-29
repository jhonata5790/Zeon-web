'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {rowMetrics,playbackMetrics,format}=require('../deepscan-web.js');
const {Room,Track}=require('../zeon-direct-call.js');
const row=(i,extra={})=>({key:'private-peer-identifier',ceiling:3000000,stat:{id:'private-rtp-id',ssrc:7,timestamp:i*2000,
 framesSent:i*60,framesEncoded:i*60,bytesSent:i*1000000,totalEncodeTime:i*.3,
 framesReceived:i*60,framesDecoded:i*58,bytesReceived:i*1000000,totalDecodeTime:i*.29,
 jitterBufferDelay:i*2.9,jitterBufferEmittedCount:i*58,packetsReceived:i*1000,packetsLost:i*10,
 freezeCount:i,totalFreezesDuration:i*.5,framesDropped:i*2,nackCount:i*3,pliCount:i,
 remoteLoss:.02,rtt:.08,available:5000000,jitter:.01,frameWidth:1280,frameHeight:720,mimeType:'video/VP9',qualityLimitationReason:'bandwidth',...extra}});
test('sender report uses interval bitrate, encoding time and per-peer cap',()=>{
 const m=rowMetrics('send',row(2),row(1));
 assert.equal(m.fps,30);assert.equal(m.processedFps,30);assert.equal(m.bitrate,4);
 assert.equal(m.processingMs,5);assert.equal(m.rtt,80);assert.equal(m.loss,2);assert.equal(m.ceiling,3);
});
test('receiver separates decode, playback, jitter and buffer from connection RTT',()=>{
 const m=rowMetrics('receive',row(2),row(1)),video={};
 const playback=playbackMetrics({video,at:4000,total:120,dropped:8},{video,at:2000,total:60,dropped:4});
 assert.equal(m.fps,30);assert.equal(m.processedFps,29);assert.equal(playback.displayed,28);
 assert.ok(Math.abs(m.buffer-50)<1e-8);assert.equal(m.jitter,10);assert.equal(m.freezes,1);assert.equal(m.freezeMs,500);
});
test('first sample, replaced RTP and counter resets report unknown, not fake zero',()=>{
 assert.equal(rowMetrics('send',row(2),null).bitrate,null);
 assert.equal(rowMetrics('receive',row(2,{ssrc:8}),row(1)).fps,null);
 assert.equal(rowMetrics('receive',row(2,{bytesReceived:0}),row(1)).bitrate,null);
 assert.equal(playbackMetrics({video:{},at:4000,total:100,dropped:0},{video:{},at:2000,total:10,dropped:0}).displayed,null);
});
test('formatted report contains only allowlisted metrics, never raw identifiers or addresses',()=>{
 const r=row(2,{ip:'192.0.2.1',token:'private-token',mimeType:'video/VP9 private-token',qualityLimitationReason:'private-account'});
 const m=rowMetrics('send',r,row(1));
 const text=format({mode:'send',capture:{width:1280,height:720,frameRate:60},requested:{maxFramerate:60,maxBitrate:6000000},rows:[r]},[m],{},2);
 assert.match(text,/ESPECTADOR 1/);assert.match(text,/Codec: N\/D/);assert.match(text,/Bitrate medido: 4.00 Mbps/);
 for(const secret of ['192.0.2.1','private-token','private-account','private-peer-identifier','private-rtp-id'])assert.ok(!text.includes(secret));
});
test('room diagnostics return one screen sender row per viewer, with selected pair and codec',async()=>{
 const room=new Room();room.closed=false;room.localParticipant=room.local('local','Fixture');
 const media={kind:'video',getSettings:()=>({width:1920,height:1080,frameRate:60})};
 const track={mediaStreamTrack:media};room.localParticipant.trackPublications.set(Track.Source.ScreenShare,{track});
 room.media.set(Track.Source.ScreenShare,media);room.screenEncoding={maxFramerate:60,maxBitrate:6000000};
 for(const [id,cap] of [['viewer-a',3000000],['viewer-b',6000000]]){
  const sender={track:media,getStats:async()=>new Map([
   ['out',{type:'outbound-rtp',kind:'video',bytesSent:100,transportId:'transport',codecId:'codec'}],
   ['transport',{selectedCandidatePairId:'pair'}],['pair',{currentRoundTripTime:.07,availableOutgoingBitrate:cap}],
   ['codec',{mimeType:'video/H264'}],['unrelated',{currentRoundTripTime:99}]
  ])};
  room.peers.set(id,{id,transceivers:[{},{},{sender},{}],screenAdapt:{configured:true,media,state:{target:cap}}});
 }
 const s=await room.screenDiagnostics(track);assert.equal(s.mode,'send');assert.equal(s.rows.length,2);assert.equal(s.capture.width,1920);
 assert.deepEqual(s.rows.map(r=>r.ceiling),[3000000,6000000]);assert.equal(s.rows[0].stat.rtt,.07);assert.equal(s.rows[0].stat.mimeType,'video/H264');
});
test('remote diagnostics use only current screen publication',async()=>{
 const room=new Room();room.closed=false;room.localParticipant=room.local('local','Fixture');
 const track={getReceiverStats:async()=>({framesDecoded:42})};
 room.remoteParticipants.set('remote',{getTrackPublication:s=>s===Track.Source.ScreenShare?{track}:null});
 assert.equal((await room.screenDiagnostics(track)).rows[0].stat.framesDecoded,42);
 assert.equal(await room.screenDiagnostics({}),null);room.closed=true;assert.equal(await room.screenDiagnostics(track),null);
});
