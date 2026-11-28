'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {Room,Track}=require('../zeon-direct-call.js');

class FakeTrack extends EventTarget{
 constructor(kind,id){super();this.kind=kind;this.id=id;this.readyState='live';}
}
class FakePC{
 constructor(){this.transceivers=[];}
 addTransceiver(kind){const track=new FakeTrack(kind,kind+'-'+this.transceivers.length);const t={mid:null,sender:{replaceTrack:async()=>{}},receiver:{track,getStats:async()=>new Map()}};this.transceivers.push(t);return t;}
 close(){this.closed=true;}
}
function fixture(){
 global.RTCPeerConnection=FakePC;
 global.MediaStream=class{constructor(tracks){this.tracks=tracks;}};
 const room=new Room();room.closed=false;room.id='ffffffff-ffff-4fff-8fff-ffffffffffff';
 const id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
 room.add({deviceId:id,userId:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',name:'Fixture'});
 const peer=room.peers.get(id),source=Track.Source.ScreenShare,t=peer.transceivers[2],media=t.receiver.track;
 peer.flags.add(source);room.sync(peer);
 return {room,peer,source,t,media,track:peer.user.getTrackPublication(source).track};
}
test('receiver stats read the selected screen receiver, match track and resolve codec',async()=>{
 const f=fixture();let calls=0,resolve;
 f.t.receiver.getStats=()=>{calls++;return new Promise(r=>resolve=r);};
 const a=f.track.getReceiverStats(),b=f.track.getReceiverStats();assert.equal(a,b);await Promise.resolve();assert.equal(calls,1);
 resolve(new Map([
 ['audio',{type:'inbound-rtp',kind:'audio',bytesReceived:9000}],
 ['wrong',{type:'inbound-rtp',kind:'video',trackIdentifier:'another-track',bytesReceived:10000}],
 ['screen',{id:'screen',type:'inbound-rtp',kind:'video',trackIdentifier:f.media.id,bytesReceived:50,framesDecoded:10,codecId:'c'}],
 ['c',{type:'codec',mimeType:'video/VP9'}]
 ]));
 const stats=await a;assert.equal(stats.id,'screen');assert.equal(stats.mimeType,'video/VP9');assert.equal(stats.framesDecoded,10);
 f.t.receiver.getStats=async()=>new Map();assert.equal(await f.track.getReceiverStats(),null);
});
test('receiver stats unavailable or rejected do not break playback',async()=>{
 const f=fixture();f.t.receiver.getStats=async()=>{throw Error('fixture');};assert.equal(await f.track.getReceiverStats(),null);
 f.t.receiver.getStats=async()=>new Map([['v',{type:'inbound-rtp',kind:'video',bytesReceived:8}]]);assert.equal((await f.track.getReceiverStats()).bytesReceived,8);
});
test('repeated attach retains stream; unpublish releases element without stopping receiver',()=>{
 const f=fixture(),node={};f.track.attach(node);const stream=node.srcObject;f.track.attach(node);assert.equal(node.srcObject,stream);
 f.peer.flags.clear();f.room.sync(f.peer);assert.equal(node.srcObject,null);assert.equal(f.media.readyState,'live');assert.equal(f.peer.user.getTrackPublication(f.source),null);
});
test('unknown null MID never aliases microphone; dropped peer ignores late events',()=>{
 const f=fixture();const late=f.peer.pc.ontrack;
 late({transceiver:{mid:null},track:new FakeTrack('audio','wrong')});assert.equal(f.peer.media.size,0);
 const node={};f.track.attach(node);f.room.drop(f.peer.id);assert.equal(node.srcObject,null);assert.equal(f.room.remoteParticipants.size,0);assert.equal(f.peer.pc.closed,true);
 late({transceiver:f.t,track:f.media});f.room.sync(f.peer);assert.equal(f.peer.user.trackPublications.size,0);
});
