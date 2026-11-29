'use strict';
/* Zeon Direct Call 0.9: WebRTC media mesh and private Supabase Realtime signaling.
 * Compatible with Zeon Desktop 0.9: zeon:voice:<uuid>; sources in fixed SDP order.
 */
(function(root,factory){const api=factory();if(typeof module!=='undefined'&&module.exports)module.exports=api;if(root)root.ZeonDirectCall=api;})(typeof window!=='undefined'?window:null,function(){
const Source=Object.freeze({Microphone:'microphone',Camera:'camera',ScreenShare:'screen_share',ScreenShareAudio:'screen_share_audio'});
const sources=[Source.Microphone,Source.Camera,Source.ScreenShare,Source.ScreenShareAudio],kinds=['audio','video','video','audio'];
const RoomEvent=Object.freeze({ParticipantConnected:'ParticipantConnected',ParticipantDisconnected:'ParticipantDisconnected',TrackSubscribed:'TrackSubscribed',TrackUnsubscribed:'TrackUnsubscribed',TrackPublished:'TrackPublished',TrackUnpublished:'TrackUnpublished',LocalTrackPublished:'LocalTrackPublished',LocalTrackUnpublished:'LocalTrackUnpublished',TrackMuted:'TrackMuted',TrackUnmuted:'TrackUnmuted',ActiveSpeakersChanged:'ActiveSpeakersChanged',Disconnected:'Disconnected'});
const Track={Kind:{Audio:'audio',Video:'video'},Source};
const UUID=/^[a-f\d]{8}-[a-f\d]{4}-[1-8][a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i;
function screenEncodingOptions(input={}){
 const raw=input?.screenShareEncoding||{};
 const fps=[15,30,60].includes(raw.maxFramerate)?raw.maxFramerate:30;
 const bitrate=Number.isFinite(raw.maxBitrate)?Math.max(250000,Math.min(12000000,Math.round(raw.maxBitrate))):4000000;
 return {maxFramerate:fps,maxBitrate:bitrate};
}
async function applyScreenEncoding(sender,options,stillCurrent=()=>true){
 if(!sender?.getParameters||!sender?.setParameters||!stillCurrent())return false;
 // Use fresh parameters for every attempt, including compatibility fallback.
 for(const withPreference of [true,false]){
  if(!stillCurrent())return false;
  try{
   const params=sender.getParameters();
   if(!params?.encodings?.length)return false; // Retry after SDP is negotiated.
   for(const enc of params.encodings){enc.maxFramerate=options.maxFramerate;enc.maxBitrate=options.maxBitrate;}
   if(withPreference)params.degradationPreference='maintain-framerate';
   await sender.setParameters(params);return true;
  }catch{}
 }
 return false;
}
// W2.1: browser congestion control remains authoritative; adjust only the per-peer ceiling.
function screenBandwidth(report){
 if(!report?.forEach||!report?.get)return null;
 const outgoing=[];
 report.forEach(s=>{if(s.type==='outbound-rtp'&&(s.kind||s.mediaType)==='video'&&!s.isRemote)outgoing.push(s);});
 // sender.getStats() is scoped to this sender. Do not guess an unrelated candidate pair.
 const stat=outgoing.sort((a,b)=>(b.bytesSent||0)-(a.bytesSent||0))[0];
 const transport=stat?.transportId&&report.get(stat.transportId);
 const pair=transport?.selectedCandidatePairId&&report.get(transport.selectedCandidatePairId);
 const available=pair?.availableOutgoingBitrate;
 if(pair?.state!=='succeeded'||!Number.isFinite(available)||available<=0)return null;
 return {available,bandwidthLimited:stat.qualityLimitationReason==='bandwidth'};
}
function nextScreenCeiling(state,ceiling,sample,reserve=160000){
 const floor=Math.min(ceiling,350000),current=state.target;
 if(!sample||!Number.isFinite(sample.available)||sample.available<=0){
  const missing=state.missing+1;
  return {target:missing>=3?ceiling:current,good:0,bad:0,missing:Math.min(3,missing)};
 }
 const availableBudget=Math.floor((sample.available*.8-reserve)/50000)*50000;
 const budget=Math.max(floor,Math.min(ceiling,availableBudget));
 const bad=sample.bandwidthLimited&&budget<current*.8?state.bad+1:0;
 const good=!sample.bandwidthLimited&&current<ceiling&&availableBudget>current*1.2?state.good+1:0;
 let target=current;
 if(bad>=2)target=Math.max(floor,budget,Math.round(current*.7));
 else if(good>=3)target=Math.min(ceiling,budget,Math.max(current+100000,Math.round(current*1.2)));
 return {target,good:target!==current?0:Math.min(3,good),bad:target!==current?0:Math.min(2,bad),missing:0};
}
function diagnosticNetwork(report,stat){
 const transport=stat?.transportId&&report.get(stat.transportId);
 const pair=transport?.selectedCandidatePairId&&report.get(transport.selectedCandidatePairId);
 const codec=stat?.codecId&&report.get(stat.codecId);
 const remote=stat?.remoteId&&report.get(stat.remoteId);
 return {mimeType:codec?.mimeType||stat?.mimeType||null,rtt:pair?.currentRoundTripTime,
  available:pair?.availableOutgoingBitrate,remoteLoss:remote?.fractionLost,remoteRtt:remote?.roundTripTime};
}
function publication(media,source,senders,receiver){
 const attached=new Set();let pendingReceiverStats=null;
 const track={kind:media.kind,mediaStreamTrack:media,attach(el){
  const node=el||document.createElement(media.kind==='audio'?'audio':'video');node.autoplay=true;node.playsInline=true;if(!attached.has(node)||!node.srcObject)node.srcObject=new MediaStream([media]);attached.add(node);return node;
 },detach(el){const selected=el?[el]:[...attached];for(const n of selected){if(n.srcObject)n.srcObject=null;attached.delete(n);}return selected;},
 async getSenderStats(){const output=[];for(const sender of senders?.()||[])try{(await sender.getStats()).forEach(v=>{if(v.type==='outbound-rtp'&&!v.isRemote)output.push({...v,type:v.kind||media.kind});});}catch{}return output;},
 setReceiverBufferTarget(ms){
  if(source!==Source.ScreenShare||!receiver||!('jitterBufferTarget' in receiver))return false;
  if(ms!==null&&(!Number.isFinite(ms)||ms<0||ms>400))return false;
  try{receiver.jitterBufferTarget=ms;return true;}catch{return false;}
 },
 getReceiverStats(){
  if(!receiver?.getStats)return Promise.resolve(null);
  if(pendingReceiverStats)return pendingReceiverStats;
  pendingReceiverStats=Promise.resolve().then(()=>receiver.getStats()).then(report=>{
   const inbound=[];
   report.forEach(s=>{if(s.type==='inbound-rtp'&&!s.isRemote&&(s.kind||s.mediaType)===media.kind)inbound.push(s);});
   const matched=inbound.filter(s=>s.trackIdentifier===media.id);
   const candidates=matched.length?matched:inbound.filter(s=>!s.trackIdentifier);
   const stat=candidates.sort((a,b)=>(b.bytesReceived||0)-(a.bytesReceived||0))[0];
   if(!stat)return null;
   return {...stat,...diagnosticNetwork(report,stat)};
  }).catch(()=>null).finally(()=>{pendingReceiverStats=null;});
  return pendingReceiverStats;
 }};
 return {source,track,videoTrack:media.kind==='video'?track:null,audioTrack:media.kind==='audio'?track:null,isMuted:false,isSubscribed:true};
}
class Room{
 constructor(){this.localParticipant=null;this.remoteParticipants=new Map();this.activeSpeakers=[];this.listeners=new Map();this.peers=new Map();this.media=new Map();this.screenEncoding=null;this.screenAdaptTimer=null;this.connected=false;this.closed=true;this.socket=null;this.counter=0;this.joinRef=null;this.timer=null;this.tokenTimer=null;this.id=null;this.topic=null;}
 on(ev,cb){if(!this.listeners.has(ev))this.listeners.set(ev,new Set());this.listeners.get(ev).add(cb);return this;}
 off(ev,cb){this.listeners.get(ev)?.delete(cb);return this;}
 emit(ev,...args){for(const f of [...(this.listeners.get(ev)||[])])try{f(...args);}catch(e){console.error('[Zeon Direct]',e);}}
 send(event,payload,topic=this.topic){if(this.socket?.readyState!==1)return false;this.socket.send(JSON.stringify({topic,event,payload,ref:String(++this.counter),join_ref:topic===this.topic?this.joinRef:null}));return true;}
 signal(value){if(!this.closed&&this.connected)this.send('broadcast',{type:'broadcast',event:'signal',payload:{...value,from:this.id}});}
 local(identity,name){
  const p={identity,name,trackPublications:new Map(),getTrackPublication(s){return this.trackPublications.get(s)||null;},isMicrophoneEnabled:false,isCameraEnabled:false,isScreenShareEnabled:false,
   setMicrophoneEnabled:async(on,opt)=>{
    if(!on)return this.remove(Source.Microphone);
    if(p.isMicrophoneEnabled)return;
    const stream=await navigator.mediaDevices.getUserMedia({audio:opt?.deviceId?{deviceId:{ideal:opt.deviceId}}:true,video:false});
    try{await this.publish(Source.Microphone,stream.getAudioTracks()[0]);}catch(e){stream.getTracks().forEach(t=>t.stop());throw e;}
   },
   setCameraEnabled:async(on,opt)=>{
    if(!on)return this.remove(Source.Camera);
    if(p.isCameraEnabled)return;
    const vid={};if(opt?.deviceId)vid.deviceId={ideal:opt.deviceId};if(opt?.resolution){vid.width={ideal:opt.resolution.width};vid.height={ideal:opt.resolution.height};}if(opt?.frameRate)vid.frameRate={ideal:opt.frameRate};
    const stream=await navigator.mediaDevices.getUserMedia({video:Object.keys(vid).length?vid:true,audio:false});
    try{await this.publish(Source.Camera,stream.getVideoTracks()[0]);}catch(e){stream.getTracks().forEach(t=>t.stop());throw e;}
   },
   setScreenShareEnabled:async(on,capture={},encoding={})=>{
    if(!on){await this.remove(Source.ScreenShareAudio);await this.remove(Source.ScreenShare);return;}
    if(p.isScreenShareEnabled)return;
    const res=capture?.resolution||{},video={};
    if(res.width>0)video.width={ideal:res.width,max:res.width};if(res.height>0)video.height={ideal:res.height,max:res.height};if(res.frameRate>0)video.frameRate={ideal:res.frameRate,max:res.frameRate};
    const stream=await navigator.mediaDevices.getDisplayMedia({video,audio:!!capture.audio});
    try{const v=stream.getVideoTracks()[0];if(!v)throw Error('Nenhuma tela foi selecionada.');
      if(capture.contentHint==='motion'&&'contentHint' in v)try{v.contentHint='motion';}catch{}
      await this.publish(Source.ScreenShare,v,encoding);
      const audio=stream.getAudioTracks()[0];if(audio)await this.publish(Source.ScreenShareAudio,audio);
      v.addEventListener('ended',()=>{if(p.getTrackPublication(Source.ScreenShare)?.track.mediaStreamTrack===v)void p.setScreenShareEnabled(false);},{once:true});
    }catch(e){stream.getTracks().forEach(t=>t.stop());await p.setScreenShareEnabled(false);throw e;}
   },
   publishTrack:async(t,opt={})=>this.publish(opt.source|| (t.kind==='audio'?Source.Microphone:Source.Camera),t),
   unpublishTrack:async(t,stop=true)=>{for(const [s,pub] of p.trackPublications)if(pub.track.mediaStreamTrack===t){await this.remove(s,stop);break;}}
  };
  return p;
 }
 async publish(source,media,encoding={}){
  if(!media||!sources.includes(source))throw Error('Trilha inválida.');
  await this.remove(source);if(this.closed)throw Error('Chamada encerrada.');
  this.media.set(source,media);
  if(source===Source.ScreenShare){this.screenEncoding=screenEncodingOptions(encoding);this.startScreenAdaptation();}
  const pub=publication(media,source,()=>[...this.peers.values()].map(p=>p.transceivers[sources.indexOf(source)]?.sender).filter(Boolean));
  this.localParticipant.trackPublications.set(source,pub);this.flags();
  media.addEventListener?.('ended',()=>{if(this.media.get(source)===media)void this.remove(source);},{once:true});
  await Promise.all([...this.peers.values()].map(async p=>{try{await p.transceivers[sources.indexOf(source)].sender.replaceTrack(media);if(source===Source.ScreenShare)await this.configureScreenSender(p);}catch{}}));
  this.signal({type:'state',sources:[...this.media.keys()]});this.emit(RoomEvent.LocalTrackPublished,pub,this.localParticipant);return pub;
 }
 async remove(source,stop=true){
  const pub=this.localParticipant?.trackPublications.get(source);if(!pub)return;
  this.localParticipant.trackPublications.delete(source);this.media.delete(source);if(source===Source.ScreenShare){this.screenEncoding=null;this.stopScreenAdaptation();}this.flags();
  await Promise.all([...this.peers.values()].map(p=>p.transceivers[sources.indexOf(source)].sender.replaceTrack(null).catch(()=>{})));
  if(stop)try{pub.track.mediaStreamTrack.stop();}catch{}
  this.signal({type:'state',sources:[...this.media.keys()]});this.emit(RoomEvent.LocalTrackUnpublished,pub,this.localParticipant);
 }
 async screenDiagnostics(track){
  if(this.closed||!track)return null;
  const local=this.localParticipant?.getTrackPublication(Source.ScreenShare)?.track===track;
  if(!local){
   if(![...this.remoteParticipants.values()].some(p=>p.getTrackPublication(Source.ScreenShare)?.track===track))return null;
   return {mode:'receive',rows:[{key:'remote',stat:await track.getReceiverStats?.()}]};
  }
  const media=track.mediaStreamTrack,options=this.screenEncoding;
  const capture=media.getSettings?.()||{};
  const peers=[...this.peers.values()];
  const rows=await Promise.all(peers.map(async peer=>{
   const sender=peer.transceivers[sources.indexOf(Source.ScreenShare)]?.sender;
   let stat=null;
   try{
    if(sender?.track===media){
     const report=await sender.getStats(),items=[];
     report.forEach(s=>{if(s.type==='outbound-rtp'&&(s.kind||s.mediaType)==='video'&&!s.isRemote)items.push(s);});
     const chosen=items.sort((a,b)=>(b.bytesSent||0)-(a.bytesSent||0))[0];
     if(chosen)stat={...chosen,...diagnosticNetwork(report,chosen)};
    }
   }catch{}
   const session=peer.screenAdapt;
   return {key:peer.id,stat,ceiling:session?.configured&&session.media===media?session.state.target:null};
  }));
  if(this.closed||this.media.get(Source.ScreenShare)!==media)return null;
  return {mode:'send',capture:{width:capture.width,height:capture.height,frameRate:capture.frameRate},requested:options,
   rows:rows.filter(row=>this.peers.has(row.key))};
 }
 screenSession(peer){
  const media=this.media.get(Source.ScreenShare),options=this.screenEncoding,sender=peer.transceivers[sources.indexOf(Source.ScreenShare)]?.sender;
  if(!media||!options||!sender||this.closed||this.peers.get(peer.id)!==peer)return null;
  let session=peer.screenAdapt;
  if(!session||session.media!==media||session.options!==options||session.sender!==sender){
   session={media,options,sender,state:{target:options.maxBitrate,good:0,bad:0,missing:0},busy:false,configured:false};
   peer.screenAdapt=session;
  }
  return session;
 }
 screenSessionCurrent(peer,session){
  return !this.closed&&this.peers.get(peer.id)===peer&&peer.screenAdapt===session&&this.media.get(Source.ScreenShare)===session.media&&this.screenEncoding===session.options&&session.sender.track===session.media;
 }
 configureScreenSender(peer){
  const session=this.screenSession(peer);if(!session)return Promise.resolve(false);
  return this.queueScreenConfig(peer,session,()=>session.state.target);
 }
 queueScreenConfig(peer,session,target){
  const current=()=>this.screenSessionCurrent(peer,session);
  const job=(peer.screenConfigJob||Promise.resolve()).catch(()=>{}).then(async()=>{
   if(!current())return false;
   const ok=await applyScreenEncoding(session.sender,{...session.options,maxBitrate:target()},current);
   if(current()&&ok)session.configured=true;
   return ok;
  });peer.screenConfigJob=job;
  return job;
 }
 startScreenAdaptation(){
  if(this.screenAdaptTimer!==null)return;
  this.screenAdaptTimer=setInterval(()=>this.tickScreenAdaptation(),4000);
  this.screenAdaptTimer?.unref?.();
 }
 stopScreenAdaptation(){
  if(this.screenAdaptTimer!==null)clearInterval(this.screenAdaptTimer);
  this.screenAdaptTimer=null;
  for(const peer of this.peers.values())peer.screenAdapt=null;
 }
 tickScreenAdaptation(){
  if(this.closed||!this.screenEncoding)return;
  for(const peer of this.peers.values())void this.adaptScreenPeer(peer);
 }
 async adaptScreenPeer(peer){
  const s=this.screenSession(peer);
  if(!s||s.busy||!s.configured||!this.screenSessionCurrent(peer,s)||typeof s.sender.getStats!=='function')return;
  s.busy=true;
  try{
   let sample=null;
   try{sample=screenBandwidth(await s.sender.getStats());}catch{}
   if(!this.screenSessionCurrent(peer,s))return;
   const next=nextScreenCeiling(s.state,s.options.maxBitrate,sample,this.media.has(Source.Camera)?900000:160000);
   if(next.target===s.state.target){s.state=next;return;}
   const ok=await this.queueScreenConfig(peer,s,()=>next.target);
   if(this.screenSessionCurrent(peer,s))s.state=ok?next:{...s.state,good:0,bad:0,missing:0};
  }finally{s.busy=false;}
 }
 flags(){const p=this.localParticipant;p.isMicrophoneEnabled=this.media.has(Source.Microphone);p.isCameraEnabled=this.media.has(Source.Camera);p.isScreenShareEnabled=this.media.has(Source.ScreenShare);}
 async connect(info){
  if(!info||!/^https:\/\/[a-z0-9.-]+\.supabase\.co$/i.test(info.url||'')||!UUID.test(info.channelId||'')||!UUID.test(info.userId||'')||!info.key||!info.accessToken)throw Error('Dados P2P inválidos.');
  if(!this.closed)throw Error('Chamada já iniciada.');
  this.closed=false;this.info=info;this.id=crypto.randomUUID();this.topic='realtime:zeon:voice:'+info.channelId;this.localParticipant=this.local(info.userId,info.name||'Você');
  const url=info.url.replace(/^https:/,'wss:')+'/realtime/v1/websocket?vsn=1.0.0&apikey='+encodeURIComponent(info.key);
  return new Promise((resolve,reject)=>{
   let settled=false;const timer=setTimeout(()=>finish(Error('Tempo limite na sinalização do Supabase.')),15000);
   const finish=(e)=>{if(settled)return;settled=true;clearTimeout(timer);if(e){reject(e);void this.disconnect();}else resolve();};
   try{this.socket=new WebSocket(url);}catch(e){finish(e);return;}
   this.socket.onopen=()=>{
    this.joinRef=String(this.counter+1);
    this.send('phx_join',{access_token:info.accessToken,config:{broadcast:{ack:false,self:false},presence:{enabled:true,key:this.id},postgres_changes:[],private:true}});
    this.timer=setInterval(()=>this.send('heartbeat',{},'phoenix'),20000);
    this.tokenTimer=setInterval(async()=>{if(this.closed||!info.refresh)return;try{const next=await info.refresh();if(next?.accessToken)this.send('access_token',{access_token:next.accessToken});}catch{}},8*60*1000);
   };
   this.socket.onmessage=e=>{
    let msg;try{msg=JSON.parse(e.data);}catch{return;}if(msg.topic!==this.topic)return;
    if(msg.event==='phx_reply'&&msg.ref===this.joinRef){
     if(msg.payload?.status!=='ok'){finish(Error('Supabase recusou a entrada na sala P2P. Verifique as permissões do grupo.'));return;}
     this.connected=true;this.send('presence',{type:'presence',event:'track',payload:{deviceId:this.id,userId:info.userId,name:info.name||'Participante'}});finish();return;
    }
    if(!this.connected)return;
    if(msg.event==='presence_state')this.presence(msg.payload);
    else if(msg.event==='presence_diff')this.diff(msg.payload);
    else if(msg.event==='broadcast'&&msg.payload?.event==='signal')void this.handle(msg.payload.payload);
    else if(msg.event==='phx_close'||msg.event==='phx_error')this.fail();
   };
   this.socket.onerror=()=>{if(!settled)finish(Error('Falha ao conectar ao Supabase Realtime.'));};
   this.socket.onclose=()=>{if(!settled)finish(Error('Sinalização fechada.'));else if(!this.closed)this.fail();};
  });
 }
 presence(data){
  const all=new Map();
  for(const value of Object.values(data||{}))for(const m of value.metas||[])if(m.deviceId&&UUID.test(m.deviceId)&&UUID.test(m.userId)&&m.deviceId!==this.id)all.set(m.deviceId,m);
  for(const id of [...this.peers.keys()])if(!all.has(id))this.drop(id);
  for(const [id,m] of all)if(!this.peers.has(id))this.add(m);
 }
 diff(data){for(const v of Object.values(data?.leaves||{}))for(const m of v.metas||[])if(m.deviceId)this.drop(m.deviceId);
  for(const v of Object.values(data?.joins||{}))for(const m of v.metas||[])if(m.deviceId&&m.deviceId!==this.id&&!this.peers.has(m.deviceId))this.add(m);}
 add(meta){
  if(this.closed||!UUID.test(meta?.deviceId||'')||!UUID.test(meta?.userId||'')||meta.deviceId===this.id||this.peers.has(meta.deviceId)||this.peers.size>=4)return;
  const user={identity:meta.userId+':'+meta.deviceId,name:meta.name||'Participante',trackPublications:new Map(),getTrackPublication(s){return this.trackPublications.get(s)||null;}};
  this.remoteParticipants.set(user.identity,user);this.emit(RoomEvent.ParticipantConnected,user);
  const pc=new RTCPeerConnection({iceServers:[{urls:'stun:stun.l.google.com:19302'}]});
  const peer={id:meta.deviceId,user,pc,transceivers:[],media:new Map(),flags:new Set(),pending:[],offered:false};this.peers.set(peer.id,peer);
  peer.transceivers=sources.map((source,i)=>{const t=pc.addTransceiver(kinds[i],{direction:'sendrecv'});const local=this.media.get(source);if(local)void t.sender.replaceTrack(local).then(()=>{if(source===Source.ScreenShare)return this.configureScreenSender(peer);}).catch(()=>{});return t;});
  pc.onicecandidate=e=>{if(e.candidate)this.signal({to:peer.id,type:'ice',candidate:e.candidate.toJSON?.()||e.candidate});};
  pc.ontrack=e=>{
   const index=peer.transceivers.findIndex(t=>t===e.transceiver||(t.mid!=null&&t.mid===e.transceiver?.mid));if(index<0||this.peers.get(peer.id)!==peer)return;
   const source=sources[index];peer.media.set(source,e.track);this.sync(peer);
   e.track.addEventListener?.('unmute',()=>this.sync(peer));e.track.addEventListener?.('ended',()=>{if(peer.media.get(source)===e.track){peer.media.delete(source);this.sync(peer);}});
  };
  pc.onconnectionstatechange=()=>{if(pc.connectionState==='failed')this.emit('NetworkIssue',Error('Conexão direta indisponível: esta rede pode precisar de TURN.'));};
  if(this.id<peer.id)void this.offer(peer);
 }
 async offer(peer){if(peer.offered||this.closed)return;peer.offered=true;
  try{await peer.pc.setLocalDescription(await peer.pc.createOffer());
   const retry=(attempt=0)=>{
    if(this.closed||!this.peers.has(peer.id)||peer.pc.remoteDescription)return;
    this.signal({to:peer.id,type:'offer',sdp:peer.pc.localDescription});
    if(attempt<5)setTimeout(()=>retry(attempt+1),1500*(attempt+1));
   };retry();
  }catch(e){this.emit('NetworkIssue',e);}}
 async handle(data){
  if(this.closed||!data||data.to&&data.to!==this.id||data.from===this.id)return;
  const peer=this.peers.get(data.from);if(!peer)return;
  try{
   if(data.type==='offer'&&data.sdp?.type==='offer'){await peer.pc.setRemoteDescription(data.sdp);await this.flush(peer);await peer.pc.setLocalDescription(await peer.pc.createAnswer());this.signal({to:peer.id,type:'answer',sdp:peer.pc.localDescription});this.stateTo(peer);void this.configureScreenSender(peer);}
   else if(data.type==='answer'&&data.sdp?.type==='answer'){await peer.pc.setRemoteDescription(data.sdp);await this.flush(peer);this.stateTo(peer);void this.configureScreenSender(peer);}
   else if(data.type==='ice'&&data.candidate){if(!peer.pc.remoteDescription)peer.pending.push(data.candidate);else await peer.pc.addIceCandidate(data.candidate);}
   else if(data.type==='state'&&Array.isArray(data.sources)){peer.flags=new Set(data.sources.filter(s=>sources.includes(s)));this.sync(peer);}
  }catch(e){console.warn('[Zeon Direct] Negociação:',e?.message);this.emit('NetworkIssue',e);}
 }
 stateTo(peer){this.signal({to:peer.id,type:'state',sources:[...this.media.keys()]});}
 async flush(peer){for(const c of peer.pending.splice(0))try{await peer.pc.addIceCandidate(c);}catch{}}
 sync(peer){
  if(this.peers.get(peer.id)!==peer)return;
  for(const source of sources){
   const media=peer.media.get(source)||peer.transceivers[sources.indexOf(source)]?.receiver.track;
   const old=peer.user.trackPublications.get(source);
   const active=peer.flags.has(source)&&media?.readyState==='live';
   if(!active){if(old){peer.user.trackPublications.delete(source);this.emit(RoomEvent.TrackUnsubscribed,old.track,old,peer.user);old.track.detach();this.emit(RoomEvent.TrackUnpublished,old,peer.user);}continue;}
   if(old?.track.mediaStreamTrack===media)continue;
   if(old){peer.user.trackPublications.delete(source);this.emit(RoomEvent.TrackUnsubscribed,old.track,old,peer.user);old.track.detach();}
   const pub=publication(media,source,null,peer.transceivers[sources.indexOf(source)]?.receiver);peer.user.trackPublications.set(source,pub);
   this.emit(RoomEvent.TrackPublished,pub,peer.user);this.emit(RoomEvent.TrackSubscribed,pub.track,pub,peer.user);
  }
 }
 drop(id){const peer=this.peers.get(id);if(!peer)return;this.peers.delete(id);peer.screenAdapt=null;
  const pubs=[...peer.user.trackPublications.values()];peer.user.trackPublications.clear();this.remoteParticipants.delete(peer.user.identity);
  for(const pub of pubs){this.emit(RoomEvent.TrackUnsubscribed,pub.track,pub,peer.user);pub.track.detach();}
  peer.pc.ontrack=null;peer.pc.onicecandidate=null;peer.pc.onconnectionstatechange=null;peer.media.clear();peer.pending.length=0;
  try{peer.pc.close();}catch{}this.emit(RoomEvent.ParticipantDisconnected,peer.user);}
 async startAudio(){for(const el of document.querySelectorAll('#remoteAudio audio'))try{await el.play();}catch{}}
 fail(){if(!this.closed){console.warn('[Zeon Direct] Sinalização interrompida.');void this.disconnect();}}
 async disconnect(){if(this.closed)return;this.closed=true;this.connected=false;this.stopScreenAdaptation();clearInterval(this.timer);clearInterval(this.tokenTimer);
  if(this.socket?.readyState===1){try{this.send('presence',{type:'presence',event:'untrack',payload:{}});this.send('phx_leave',{});}catch{}}
  try{this.socket?.close();}catch{}for(const id of [...this.peers.keys()])this.drop(id);
  for(const source of [...this.media.keys()])await this.remove(source);this.emit(RoomEvent.Disconnected);
 }
}
return Object.freeze({Room,RoomEvent,Track,mode:'p2p-supabase',sources,screenEncodingOptions,applyScreenEncoding,screenBandwidth,nextScreenCeiling});
});