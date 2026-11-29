'use strict';
(function(root,factory){const api=factory();if(typeof module!=='undefined'&&module.exports)module.exports=api;if(root)root.ZeonReceiverHealth=api;})(typeof window!=='undefined'?window:null,function(){
 const finite=x=>typeof x==='number'&&Number.isFinite(x);
 function delta(a,b){return finite(a)&&finite(b)&&a>=b?a-b:null;}
 function rate(n,ms){return n!==null&&finite(ms)&&ms>0?n*1000/ms:null;}
 function metrics(current,previous,playback,priorPlayback){
  const same=!!(current&&previous&&current.id===previous.id&&current.ssrc===previous.ssrc);
  const dt=same?delta(current.timestamp,previous.timestamp):null;
  const d=k=>same?delta(current[k],previous[k]):null;
  const emitted=d('jitterBufferEmittedCount'),delay=d('jitterBufferDelay');
  const packets=d('packetsReceived'),lost=d('packetsLost');
  const total=playback&&priorPlayback?delta(playback.total,priorPlayback.total):null;
  const dropped=playback&&priorPlayback?delta(playback.dropped,priorPlayback.dropped):null;
  const shown=total!==null&&dropped!==null&&dropped<=total?total-dropped:null;
  return {receivedFps:rate(d('framesReceived'),dt),decodedFps:rate(d('framesDecoded'),dt),
   displayedFps:rate(shown,playback&&priorPlayback?delta(playback.at,priorPlayback.at):null),
   bitrateMbps:((v)=>v===null?null:v*8/1e6)(rate(d('bytesReceived'),dt)),
   lostPct:packets!==null&&lost!==null&&packets+lost>0?lost*100/(packets+lost):null,
   jitterMs:finite(current?.jitter)&&current.jitter>=0?current.jitter*1000:null,
   bufferMs:emitted>0&&delay!==null?delay*1000/emitted:null,
   freezeCount:d('freezeCount'),width:current?.frameWidth||null,height:current?.frameHeight||null,
   codec:current?.mimeType||null};
 }
 // Opt-in target only. Require sustained samples before changing the hint.
 function policy(state,m){
  if(m.receivedFps===null||m.receivedFps<=0||m.jitterMs===null||m.lostPct===null)return {...state,good:0,bad:0};
  const poor=m.jitterMs>=35||m.lostPct>=2||(m.freezeCount!==null&&m.freezeCount>0);
  const stable=m.jitterMs<15&&m.lostPct<0.5&&m.freezeCount===0;
  const good=stable?state.good+1:0,bad=poor?state.bad+1:0;
  let target=state.target;
  if(bad>=2)target=140;
  else if(good>=3)target=60;
  return {target,good:target!==state.target?0:Math.min(good,3),bad:target!==state.target?0:Math.min(bad,2)};
 }
 function create(){
  let track=null,video=null,previous=null,priorPlayback=null,pending=null,generation=0;
  let adaptive=false,hintApplied=false,bufferAvailable=null,state={target:null,good:0,bad:0},stall=0,lastPlay=-Infinity;
  function resetHint(){if(hintApplied)track?.setReceiverBufferTarget?.(null);hintApplied=false;state={target:null,good:0,bad:0};}
  function clear(){generation++;resetHint();track=null;video=null;previous=null;priorPlayback=null;pending=null;adaptive=false;bufferAvailable=null;stall=0;lastPlay=-Infinity;}
  function bind(t,v){if(track===t&&video===v)return;clear();track=t;video=v;bufferAvailable=typeof t?.setReceiverBufferTarget==='function'?t.setReceiverBufferTarget(null):false;}
  function toggle(){if(!track||!bufferAvailable)return false;adaptive=!adaptive;if(!adaptive)resetHint();return adaptive;}
  function suspend(){generation++;pending=null;previous=null;priorPlayback=null;stall=0;resetHint();}
  function tick(at,visible=true){
   if(!track||!video||!visible||!video.isConnected)return Promise.resolve(null);
   if(pending)return pending;
   const t=track,v=video,g=generation;
   let playback=null;
   try{const q=v.getVideoPlaybackQuality?.();if(q)playback={at,total:q.totalVideoFrames,dropped:q.droppedVideoFrames};}catch{}
   const request=Promise.resolve().then(()=>t.getReceiverStats?.()).catch(()=>null).then(current=>{
    if(g!==generation||track!==t||video!==v||!v.isConnected)return null;
    const m=metrics(current,previous,playback,priorPlayback);
    previous=current||null;priorPlayback=playback;
    // Static sharing or missing stats must not be treated as a frozen picture.
    const moving=m.decodedFps!==null&&m.decodedFps>=2;
    stall=moving&&m.displayedFps===0&&!v.paused?stall+1:0;
    if(v.paused&&v.srcObject&&at-lastPlay>=10000){lastPlay=at;try{v.play?.()?.catch?.(()=>{});}catch{}}
    if(adaptive&&bufferAvailable){
     const next=policy(state,m);
     if(next.target!==state.target&&next.target!==null){
      if(t.setReceiverBufferTarget(next.target)){hintApplied=true;}else{resetHint();adaptive=false;bufferAvailable=false;}
     }
     if(adaptive)state=next;
    }
    return {...m,status:v.paused?'paused':stall>=2?'render-stall':current?'receiving':'waiting',adaptive,bufferAvailable,bufferTargetMs:state.target};
   }).finally(()=>{if(pending===request)pending=null;});
   pending=request;return request;
  }
  return {bind,clear,toggle,suspend,tick};
 }
 return Object.freeze({metrics,policy,create});
});
