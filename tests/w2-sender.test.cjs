'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {transmissionOptions}=require('../share-quality.js');
const {Room,Track,screenEncodingOptions,applyScreenEncoding}=require('../zeon-direct-call.js');
test('selected Web profile is translated into capture and encoding settings',()=>{
 const p=transmissionOptions({shareResolution:'1080',shareFps:60});
 assert.deepEqual(p.capture.resolution,{width:1920,height:1080,frameRate:60});
 assert.deepEqual(p.encoding.screenShareEncoding,{maxFramerate:60,maxBitrate:6000000});
 assert.equal(transmissionOptions({shareResolution:'bad',shareFps:42}).capture.resolution.frameRate,30);
 assert.equal(screenEncodingOptions({screenShareEncoding:{maxBitrate:99999999,maxFramerate:99}}).maxBitrate,12000000);
});
test('sender sets actual negotiated encoding fields and preserves existing parameters',async()=>{
 let applied;const sender={getParameters:()=>({transactionId:'abc',encodings:[{active:true,rid:'x'}]}),setParameters:async p=>{applied=p;}};
 assert.equal(await applyScreenEncoding(sender,{maxFramerate:60,maxBitrate:6000000}),true);
 assert.deepEqual(applied,{transactionId:'abc',encodings:[{active:true,rid:'x',maxFramerate:60,maxBitrate:6000000}],degradationPreference:'maintain-framerate'});
});
test('unsupported degradation preference falls back with a fresh transaction',async()=>{
 let gets=0,sets=0;const sender={getParameters:()=>({transactionId:String(++gets),encodings:[{}]}),setParameters:async p=>{sets++;if(p.degradationPreference)throw Error('unsupported');assert.equal(p.transactionId,'2');}};
 assert.equal(await applyScreenEncoding(sender,{maxFramerate:30,maxBitrate:2000000}),true);assert.equal(sets,2);
});
test('not yet negotiated, stale and unsupported sender do not interrupt capture',async()=>{
 let calls=0;const sender={getParameters:()=>({encodings:[]}),setParameters:async()=>{calls++;}};
 assert.equal(await applyScreenEncoding(sender,{}),false);
 assert.equal(await applyScreenEncoding(sender,{},()=>false),false);
 assert.equal(await applyScreenEncoding({},{}),false);assert.equal(calls,0);
});
test('screen capture sends selected options and configures screen sender only',async()=>{
 let constraints,screenParams,cameraParams=0;
 const video={kind:'video',id:'capture',contentHint:'',addEventListener(){},stop(){}};
 Object.defineProperty(globalThis,'navigator',{configurable:true,value:{mediaDevices:{getDisplayMedia:async opts=>{constraints=opts;return {getVideoTracks:()=>[video],getAudioTracks:()=>[],getTracks:()=>[video]};}}}});
 const room=new Room();room.closed=false;room.localParticipant=room.local('local','Fixture');
 const sender={track:null,replaceTrack:async t=>{sender.track=t;},getParameters:()=>({encodings:[{}]}),setParameters:async p=>{screenParams=p;}};
 const peer={id:'fixture',transceivers:[{}, {sender:{setParameters:async()=>{cameraParams++;}}},{sender},{}]};room.peers.set(peer.id,peer);
 const opts=transmissionOptions({shareResolution:'720',shareFps:60});
 await room.localParticipant.setScreenShareEnabled(true,opts.capture,opts.encoding);
 assert.deepEqual(constraints,{video:{width:{ideal:1280,max:1280},height:{ideal:720,max:720},frameRate:{ideal:60,max:60}},audio:false});
 assert.equal(video.contentHint,'motion');assert.equal(screenParams.encodings[0].maxBitrate,3750000);assert.equal(screenParams.encodings[0].maxFramerate,60);assert.equal(cameraParams,0);
 assert.equal(room.media.get(Track.Source.ScreenShare),video);
 await room.localParticipant.setScreenShareEnabled(false);assert.equal(room.screenEncoding,null);assert.equal(sender.track,null);
});
