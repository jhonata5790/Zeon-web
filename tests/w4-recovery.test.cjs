'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {Room}=require('../zeon-direct-call.js');
function fixture({id='a',remote='b'}={}){
 const room=new Room();room.closed=false;room.connected=true;room.id=id;
 const sent=[],events=[],offers=[],candidates=[];
 room.signal=data=>sent.push(data);
 room.on('PeerRecovery',event=>events.push(event.state));
 const pc={connectionState:'failed',iceConnectionState:'failed',signalingState:'stable',remoteDescription:{type:'answer',sdp:'a=ice-ufrag:old\r\n'},
  async createOffer(options){offers.push(options);return {type:'offer',sdp:'a=ice-ufrag:new-local\r\n'};},
  async setLocalDescription(desc){this.localDescription=desc;this.signalingState=desc.type==='offer'?'have-local-offer':'stable';},
  async setRemoteDescription(desc){this.remoteDescription=desc;this.signalingState=desc.type==='offer'?'have-remote-offer':'stable';},
  async createAnswer(){return {type:'answer',sdp:'a=ice-ufrag:answer\r\n'};},
  async addIceCandidate(c){candidates.push(c);},close(){this.connectionState='closed';}};
 const peer={id:remote,pc,user:{identity:'remote-fixture',trackPublications:new Map()},transceivers:[],media:new Map(),flags:new Set(),pending:[],recoveryState:'initial',recoveryAttempts:0,recoveryTimer:null,offerTimer:null,negotiation:Promise.resolve()};
 room.peers.set(peer.id,peer);
 return {room,peer,pc,sent,events,offers,candidates};
}
test('elected offerer restarts ICE without replacing peer or local media',async()=>{
 const f=fixture(),{room,peer,pc,sent,offers}=f;
 const media={kind:'video'};room.media.set('screen_share',media);
 room.observePeer(peer);assert.equal(peer.recoveryState,'interrupted');assert.ok(peer.recoveryTimer);
 room.clearPeerRecovery(peer);await room.recoverPeer(peer);
 assert.deepEqual(offers,[{iceRestart:true}]);assert.equal(sent[0].type,'offer');
 assert.equal(room.peers.get(peer.id),peer);assert.equal(room.media.get('screen_share'),media);
 assert.equal(peer.recoveryAttempts,1);assert.ok(peer.recoveryTimer);
 pc.connectionState=pc.iceConnectionState='connected';room.observePeer(peer);
 assert.equal(peer.recoveryAttempts,0);assert.equal(peer.recoveryTimer,null);assert.equal(peer.recoveryState,'connected');
});
test('non-elected endpoint requests recovery and stops after three attempts',async()=>{
 const {room,peer,sent,offers}=fixture({id:'z',remote:'a'});
 for(let i=0;i<3;i++){await room.recoverPeer(peer);room.clearPeerRecovery(peer);}
 await room.recoverPeer(peer);assert.equal(peer.recoveryState,'exhausted');
 assert.equal(sent.length,3);assert.ok(sent.every(m=>m.type==='restart-request'));assert.equal(offers.length,0);
 assert.equal(peer.recoveryTimer,null);
});
test('transient disconnect cancels recovery when connection returns',()=>{
 const {room,peer,pc,offers}=fixture();pc.connectionState=pc.iceConnectionState='disconnected';
 room.observePeer(peer);assert.ok(peer.recoveryTimer);
 pc.connectionState=pc.iceConnectionState='connected';room.observePeer(peer);
 assert.equal(peer.recoveryTimer,null);assert.equal(offers.length,0);
});
test('repeated restart requests reuse pending offer and are throttled',async()=>{
 const {room,peer,offers,sent}=fixture();
 const request={type:'restart-request',from:peer.id,to:room.id};
 await room.handle(request);await room.handle(request);
 assert.equal(offers.length,1);assert.equal(sent.length,1);
 await room.restartPeer(peer);assert.equal(offers.length,1);assert.equal(sent.length,2);
});
test('future ICE fragment waits for corresponding remote SDP and stale candidates are discarded',async()=>{
 const {room,peer,candidates}=fixture();
 await room.handle({from:peer.id,type:'ice',candidate:{usernameFragment:'future',candidate:'future'}});
 assert.equal(candidates.length,0);assert.equal(peer.pending.length,1);
 await room.handle({from:peer.id,type:'offer',sdp:{type:'offer',sdp:'a=ice-ufrag:future\r\n'}});
 assert.equal(candidates.length,1);assert.equal(peer.pending.length,0);
});
test('duplicate offer resends cached answer without another SDP transaction',async()=>{
 const {room,peer,pc,sent}=fixture({id:'z',remote:'a'});
 let calls=0;const original=pc.setRemoteDescription.bind(pc);pc.setRemoteDescription=async d=>{calls++;await original(d);};
 const offer={from:peer.id,type:'offer',sdp:{type:'offer',sdp:'a=ice-ufrag:remote\r\n'}};
 await Promise.all([room.handle(offer),room.handle(offer)]);
 assert.equal(calls,1);assert.equal(sent.filter(x=>x.type==='answer').length,2);
});
test('drop clears retry timers and ignores queued work for stale peer',async()=>{
 const {room,peer,pc,offers}=fixture();room.observePeer(peer);
 let release;peer.negotiation=new Promise(r=>release=r);const restarting=room.restartPeer(peer);
 room.drop(peer.id);release();await restarting;
 assert.equal(peer.recoveryTimer,null);assert.equal(pc.oniceconnectionstatechange,null);
 assert.equal(offers.length,0);
});
