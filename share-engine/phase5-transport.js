'use strict';
/* Phase 5: conservative screen-video ceiling supervisor. WebRTC retains GCC,
 * pacing, retransmissions and ICE. Never interpret static content as congestion. */
(function(root,factory){const api=factory();if(typeof module!=='undefined'&&module.exports)module.exports=api;if(root)root.ZeonTransportEngine=api;})(typeof window!=='undefined'?window:null,function(){
 const Motion=typeof window!=='undefined'?window.ZeonMediaM18:require('./media-m18.js');
 const finite=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0;
 const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
 function sample(report,previous){
  const all=[...report.values()],out=all.find(r=>r.type==='outbound-rtp'&&(r.kind||r.mediaType)==='video'&&!r.isRemote);
  if(!out)return null;
  const remote=report.get(out.remoteId),transport=report.get(out.transportId),pair=report.get(transport?.selectedCandidatePairId)||all.find(r=>r.type==='candidate-pair'&&r.nominated&&r.state==='succeeded');
  const dt=previous&&previous.id===out.id?(out.timestamp-previous.timestamp)/1000:0;
  const same=dt>0&&dt<=8;
  const delta=(a,b)=>same&&finite(a)&&finite(b)&&a>=b?a-b:null;
  const sent=delta(out.packetsSent,previous?.packetsSent),bytes=delta(out.bytesSent,previous?.bytesSent);
  // RTCP reports can update less often than local RTP stats. Compare loss
  // against packets sent over the whole interval between fresh observations.
  const oldRemote=same&&previous.remoteId===remote?.id?previous.lossBaseline:null;
  const remoteFresh=remote&&(!oldRemote||!finite(remote.timestamp)||!finite(oldRemote.remoteTimestamp)||remote.timestamp>oldRemote.remoteTimestamp);
  const span=oldRemote?(out.timestamp-oldRemote.localTimestamp)/1000:0;
  const aligned=remoteFresh&&oldRemote&&span>0&&span<=12&&finite(remote.packetsLost)&&finite(oldRemote.packetsLost)&&remote.packetsLost>=oldRemote.packetsLost&&finite(out.packetsSent)&&finite(oldRemote.packetsSent)&&out.packetsSent>=oldRemote.packetsSent;
  const lossSent=aligned?out.packetsSent-oldRemote.packetsSent:null,lost=aligned?remote.packetsLost-oldRemote.packetsLost:null;
  const lossBaseline=remote?(remoteFresh?{remoteTimestamp:remote.timestamp,localTimestamp:out.timestamp,packetsLost:remote.packetsLost,packetsSent:out.packetsSent}:oldRemote):null;
  const packets=delta(out.packetsSent,previous?.packetsSent),delay=delta(out.totalPacketSendDelay,previous?.totalPacketSendDelay);
  const source=report.get(out.mediaSourceId);const encoded=delta(out.framesEncoded,previous?.framesEncoded);const captured=source?.id&&source.id===previous?.sourceId?delta(source.frames,previous?.sourceFrames):null;
  return {id:out.id,timestamp:out.timestamp,packetsSent:out.packetsSent,totalPacketSendDelay:out.totalPacketSendDelay,remoteId:remote?.id,remoteTimestamp:remote?.timestamp,lossBaseline,packetsLost:remote?.packetsLost,bytesSent:out.bytesSent,route:pair?.id||transport?.selectedCandidatePairId||null,
   framesEncoded:out.framesEncoded,sourceId:source?.id,sourceFrames:source?.frames,encodedFps:encoded!==null&&dt>0?encoded/dt:null,capturedFps:captured!==null&&dt>0?captured/dt:null,cpuLimited:out.qualityLimitationReason==='cpu',
   sendBitrate:bytes!==null&&dt>0?bytes*8/dt:null,
   active:sent!==null&&sent>=10,rtt:finite(pair?.currentRoundTripTime)?pair.currentRoundTripTime*1000:finite(remote?.roundTripTime)?remote.roundTripTime*1000:null,
   available:finite(pair?.availableOutgoingBitrate)?pair.availableOutgoingBitrate:null,loss:lossSent>=20&&lost!==null?Math.min(1,lost/lossSent):null,
   queue:packets>0&&delay!==null?delay/packets*1000:null,limited:out.qualityLimitationReason==='bandwidth'};
 }
 function policy(base){
  let cap=base,good=0,bad=0,minRtt=null,lastChange=-Infinity,reason='normal';const floor=Math.min(base,Math.max(250000,Math.round(base*.20)));
  function observe(s,now){
   if(!s?.active){good=bad=0;return null;}
   if(finite(s.rtt))minRtt=minRtt===null?s.rtt:Math.min(minRtt,s.rtt);
   const rttPressure=finite(s.rtt)&&minRtt!==null&&s.rtt>=100&&s.rtt-minRtt>=65;
   const queuePressure=finite(s.queue)&&s.queue>=35;
   const lossPressure=finite(s.loss)&&s.loss>=.035;
   const capacityPressure=finite(s.available)&&s.available<cap*.85;
   const pressure=lossPressure||queuePressure||rttPressure||(s.limited&&capacityPressure);
   const healthy=finite(s.rtt)&&!rttPressure&&!queuePressure&&finite(s.available)&&s.available>=cap*1.35&&(s.loss===null||s.loss<.01)&&!s.limited;
   bad=pressure?bad+1:0;good=healthy?good+1:0;
   if(bad>=3&&now-lastChange>=6000&&cap>floor){const budget=finite(s.available)?s.available*.75:cap*.75;return {cap:clamp(Math.round(Math.min(cap*.80,budget)/1000)*1000,floor,cap),reason:'pressure'};}
   if(good>=5&&now-lastChange>=10000&&cap<base)return {cap:Math.min(base,Math.round(cap*1.15/1000)*1000),reason:'recovery'};
   return null;
  }
  function commit(d,now){cap=d.cap;reason=d.reason;lastChange=now;good=bad=0;}
  function reset(){good=bad=0;minRtt=null;}
  return {observe,commit,reset,status:()=>({base,cap,floor,reason,good,bad,minRtt})};
 }
 // 7.1E: respond faster to actual queue pressure, not merely a small BWE.
 // Keep the old policy available for regression comparisons. No bitrate floor
 // is imposed on GCC: floor limits our own cap only.
 function latencyPolicy(base){
  const floor=Math.min(base,Math.max(250000,Math.round(base*.20)));
  let cap=base,reason='normal',good=0,bad=0,urgent=0,minRtt=null,lastChange=-Infinity,started=null,route=null;
  const clear=()=>{good=bad=urgent=0;};
  function observe(s,now){
   if(!s?.active){clear();return null;}
   if(started===null)started=now;
   if(s.route&&route&&s.route!==route){clear();minRtt=null;started=now;}
   if(s.route)route=s.route;
   if(finite(s.rtt))minRtt=minRtt===null?s.rtt:Math.min(minRtt,s.rtt);
   const queue=finite(s.queue)?s.queue:null, available=finite(s.available)?s.available:null;
   const rttPressure=finite(s.rtt)&&minRtt!==null&&s.rtt>=100&&s.rtt-minRtt>=65;
   const lossPressure=finite(s.loss)&&s.loss>=.035;
   const queuePressure=queue!==null&&queue>=35;
   const severe=queue!==null&&queue>=100;
   const bandwidthPressure=now-started>=6000&&s.limited&&available!==null&&available<cap*.80&&finite(s.sendBitrate)&&s.sendBitrate>=available*.80;
   const pressure=queuePressure||rttPressure||lossPressure||bandwidthPressure;
   const healthy=queue!==null&&queue<=15&&finite(s.rtt)&&!rttPressure&&!s.limited&&(s.loss===null||s.loss===undefined||s.loss<.01)&&available!==null&&available>=cap*1.30;
   bad=pressure?bad+1:0;urgent=severe?urgent+1:0;good=healthy?good+1:0;
   const emergency=urgent>=2&&now-lastChange>=2000;
   if(cap>floor&&(emergency||(bad>=3&&now-lastChange>=4000))){
    // Do not overreact to a low bandwidth estimate in isolation. A bounded
    // reduction lets GCC continue its own pacing while limiting new load.
    const step=emergency?.65:.85;
    const budget=available!==null&&available>0?Math.max(cap*(emergency?.50:.70),available*.85):cap*step;
    return {cap:clamp(Math.round(Math.min(cap*step,budget)/1000)*1000,floor,cap),reason:emergency?'queue-emergency':'pressure'};
   }
   if(good>=5&&now-lastChange>=6000&&cap<base){return {cap:Math.min(base,Math.round(Math.min(cap*1.20,available*.85)/1000)*1000),reason:'recovery'};}
   return null;
  }
  function commit(d,now){cap=d.cap;reason=d.reason;lastChange=now;clear();}
  function reset(){clear();minRtt=null;started=null;route=null;}
  return {observe,commit,reset,status:()=>({base,cap,floor,reason,good,bad,urgent,minRtt,policy:'low-latency-7.1E'})};
 }
 function create({sender,base,apply,valid,ready,lowLatency=false,motion=false,baseScale=1,now=()=>performance.now(),schedule=setTimeout,unschedule=clearTimeout}){
  const p=lowLatency?latencyPolicy(base):policy(base);const scale=motion&&Motion?Motion.scalePolicy(baseScale):null;let route=null;let previous=null,timer=null,canceled=false,busy=false,last=null,status='waiting',changes=0,failures=0,history=[];
  const remember=d=>{history.push(d);if(history.length>24)history.shift();};
  const live=()=>!canceled&&valid();
  const arm=()=>{if(live()&&timer===null)timer=schedule(()=>{timer=null;void tick();},lowLatency?1000:2000);};
  async function tick(){if(!live()||busy)return;busy=true;let watchdog;
   try{if(!ready()){previous=null;p.reset();scale?.reset();status='waiting';return;}
    const report=await Promise.race([Motion?Motion.readStats(sender):sender.getStats(),new Promise(resolve=>{watchdog=schedule(()=>resolve(null),900);})]);
    if(!live()||!ready())return;if(!report){previous=null;p.reset();scale?.reset();status='stats-timeout';return;}
    const s=sample(report,previous);previous=s;if(!s){p.reset();scale?.reset();status='no-screen-stats';return;}
    if(route!==null&&s.route!==route)scale?.reset();route=s.route;
    last={encodedFps:s.encodedFps,capturedFps:s.capturedFps,cpuLimited:s.cpuLimited,rttMs:s.rtt,availableBitrate:s.available,loss:s.loss,sendDelayMs:s.queue,sendBitrate:s.sendBitrate,active:s.active,bandwidthLimited:s.limited};status='monitoring';
    const d=p.observe(s,now()),sd=scale?.observe(s,now());const cap=d?.cap??p.status().cap, nextScale=sd?.scale??scale?.status().scale;
    if((d&&cap!==p.status().cap)||(sd&&nextScale!==scale.status().scale)){const result=await apply(cap,()=>live()&&ready(),nextScale);if(!live()||!ready())return;if(result?.status==='applied'){const from=p.status().cap;if(d&&cap!==from)p.commit(d,now());if(sd)scale.commit(sd,now());changes++;status=sd?.reason||d.reason;if(lowLatency)remember({ms:Math.round(now()),from,to:cap,scale:nextScale,reason:status,...last});}else{p.reset();scale?.reset();failures++;status=result?.status||'rejected';}}

   }catch{previous=null;p.reset();scale?.reset();status='stats-error';}finally{if(watchdog!==undefined)unschedule(watchdog);busy=false;arm();}
  }
  function cancel(){canceled=true;if(timer!==null)unschedule(timer);timer=null;status='canceled';}
  arm();return {cancel,status:()=>({...p.status(),status,changes,failures,last,...(scale?{motionScale:scale.status()}:{}),...(lowLatency?{history:history.slice()}: {})})};
 }
 return Object.freeze({sample,policy,latencyPolicy,create});
});
