'use strict';
(function(root,factory){const api=factory();if(typeof module!=='undefined'&&module.exports)module.exports=api;if(root)root.ZeonDeepScan=api;})(typeof window!=='undefined'?window:null,function(){
 const finite=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0;
 const diff=(a,b)=>finite(a)&&finite(b)&&a>=b?a-b:null;
 const div=(a,b,k=1)=>finite(a)&&finite(b)&&b>0?a*k/b:null;
 const scale=(v,k)=>finite(v)?v*k:null;
 const fmt=(v,d=1)=>finite(v)?v.toFixed(d):'N/D';
 const codec=v=>typeof v==='string'&&/^video\/[a-z0-9._+-]{1,25}$/i.test(v)?v:'N/D';
 const reason=v=>['none','cpu','bandwidth','other'].includes(v)?v:'N/D';
 function rowMetrics(mode,row,previous){
  const s=row.stat,p=previous?.stat,same=!!(s&&p&&s.id===p.id&&s.ssrc===p.ssrc);
  const elapsed=same?diff(s.timestamp,p.timestamp):null;
  const d=k=>same?diff(s[k],p[k]):null;
  const send=mode==='send',frames=d(send?'framesEncoded':'framesDecoded');
  const packets=d('packetsReceived'),lost=d('packetsLost');
  return {width:s?.frameWidth,height:s?.frameHeight,codec:codec(s?.mimeType),
   fps:div(d(send?'framesSent':'framesReceived'),elapsed,1000),processedFps:div(frames,elapsed,1000),
   bitrate:div(d(send?'bytesSent':'bytesReceived'),elapsed,.008),
   processingMs:div(d(send?'totalEncodeTime':'totalDecodeTime'),frames,1000),
   rtt:scale(s?.rtt??s?.remoteRtt,1000),bandwidth:scale(s?.available,1e-6),
   jitter:scale(s?.jitter,1000),buffer:div(d('jitterBufferDelay'),d('jitterBufferEmittedCount'),1000),
   loss:send?(finite(s?.remoteLoss)&&s.remoteLoss<=1?100*s.remoteLoss:null):packets!==null&&lost!==null?div(lost,packets+lost,100):null,
   dropped:d('framesDropped'),freezes:d('freezeCount'),freezeMs:scale(d('totalFreezesDuration'),1000),
   retransmitted:d('retransmittedPacketsSent'),nack:d('nackCount'),pli:d('pliCount'),
   limitation:reason(s?.qualityLimitationReason),ceiling:scale(row.ceiling,1e-6),elapsed};
 }
 function playbackMetrics(s,p){
  if(!s||!p||s.video!==p.video)return {displayed:null,dropped:null};
  const total=diff(s.total,p.total),dropped=diff(s.dropped,p.dropped);
  return {displayed:total!==null&&dropped!==null&&total>=dropped?div(total-dropped,diff(s.at,p.at),1000):null,dropped};
 }
 function resolution(w,h){return finite(w)&&w>0&&finite(h)&&h>0?fmt(w,0)+' × '+fmt(h,0):'N/D';}
 function format(snapshot,rows,playback,samples){
  const send=snapshot.mode==='send',lines=['ZEON • DEEPSCAN WEB W3','Modo: '+(send?'ENVIO':'RECEPÇÃO'),'Amostras: '+samples,'Atualização: 2 s (aproximada)','N/D = métrica indisponível ou primeira amostra',''];
  if(send){
   lines.push('Captura: '+resolution(snapshot.capture?.width,snapshot.capture?.height),
    'FPS configurado na captura: '+fmt(snapshot.capture?.frameRate),
    'Perfil: até '+fmt(snapshot.requested?.maxFramerate,0)+' FPS / '+fmt(scale(snapshot.requested?.maxBitrate,1e-6),2)+' Mbps',
    'Espectadores conectados: '+rows.length,'');
  }else lines.push('FPS exibido (estimado): '+fmt(playback.displayed),'Quadros descartados na reprodução (intervalo): '+fmt(playback.dropped,0),'');
  if(!rows.length)lines.push('Sem espectadores ou estatísticas disponíveis.');
  for(const [i,m] of rows.entries()){
   lines.push(send?'ESPECTADOR '+(i+1):'TRILHA RECEBIDA',
    'Resolução RTP: '+resolution(m.width,m.height),'Codec: '+m.codec,
    (send?'FPS enviados: ':'FPS recebidos: ')+fmt(m.fps),
    (send?'FPS codificados: ':'FPS decodificados: ')+fmt(m.processedFps),
    'Bitrate medido: '+fmt(m.bitrate,2)+' Mbps',
    (send?'Codificação média: ':'Decodificação média: ')+fmt(m.processingMs,2)+' ms/quadro',
    'RTT da conexão: '+fmt(m.rtt)+' ms');
   if(send)lines.push('Banda de saída estimada: '+fmt(m.bandwidth,2)+' Mbps','Teto adaptativo: '+fmt(m.ceiling,2)+' Mbps',
    'Limitação de qualidade: '+m.limitation,'Perda reportada pelo receptor: '+fmt(m.loss,2)+'%',
    'Pacotes retransmitidos (intervalo): '+fmt(m.retransmitted,0));
   else lines.push('Jitter: '+fmt(m.jitter,2)+' ms','Buffer médio (intervalo): '+fmt(m.buffer,2)+' ms',
    'Perda de pacotes (intervalo): '+fmt(m.loss,2)+'%','Quadros descartados RTP (intervalo): '+fmt(m.dropped,0),
    'Congelamentos (intervalo): '+fmt(m.freezes,0),'Duração dos congelamentos: '+fmt(m.freezeMs)+' ms');
   lines.push('NACK / PLI (intervalo): '+fmt(m.nack,0)+' / '+fmt(m.pli,0),'');
  }
  lines.push('RTT não é latência ponta a ponta.','Somente métricas locais; sem IPs, contas ou tokens.');
  return lines.join('\n');
 }
 function create(getContext){
  let stage=null,panel=null,button=null,pre=null,copy=null,status=null,timer=null,generation=0,pending=null,lastTrack=null,lastMode=null,prior=new Map(),priorPlayback=null,samples=0;
  function reset(){generation++;pending=null;prior.clear();priorPlayback=null;lastTrack=null;lastMode=null;samples=0;}
  function stop(){if(timer!==null)clearInterval(timer);timer=null;reset();}
  function close(){stop();if(panel)panel.hidden=true;if(button)button.setAttribute('aria-expanded','false');}
  function clear(){close();panel?.remove();button?.remove();stage=panel=button=pre=copy=status=null;}
  function element(tag,cls,text){const el=document.createElement(tag);if(cls)el.className=cls;if(text)el.textContent=text;return el;}
  function mount(next){
   if(stage===next)return;
   clear();if(!next)return;stage=next;
   button=element('button','zeon-deepscan-toggle','DeepScan');button.type='button';button.setAttribute('aria-expanded','false');
   button.setAttribute('aria-controls','zeon-deepscan-panel');
   panel=element('section','zeon-deepscan-panel');panel.id='zeon-deepscan-panel';panel.hidden=true;panel.setAttribute('aria-label','Diagnóstico DeepScan da transmissão');
   const header=element('div','zeon-deepscan-header'),title=element('strong','','ZEON · DEEPSCAN');
   copy=element('button','','Copiar');copy.type='button';copy.disabled=true;
   const exit=element('button','','Fechar');exit.type='button';
   header.append(title,copy,exit);pre=element('pre','zeon-deepscan-report','Aguardando amostra…');status=element('small','zeon-deepscan-status','Dados locais · sem envio de telemetria.');
   panel.append(header,pre,status);stage.append(button,panel);
   button.addEventListener('click',()=>{if(panel.hidden){panel.hidden=false;button.setAttribute('aria-expanded','true');pre.textContent='Aguardando amostra…';copy.disabled=true;status.textContent='Dados locais · sem envio de telemetria.';start();}else close();});
   exit.addEventListener('click',()=>{close();button?.focus();});
   copy.addEventListener('click',async()=>{const current=status,report=pre.textContent;try{await navigator.clipboard.writeText(report);if(status===current)current.textContent='Relatório copiado.';}catch{if(status===current)current.textContent='Não foi possível copiar automaticamente. Selecione o texto do relatório.';}});
  }
  function start(){if(timer!==null)return;timer=setInterval(()=>void tick(),2000);void tick();}
  function visibility(){if(!panel||panel.hidden)return;if(document.hidden)stop();else start();}
  function tick(){
   if(!panel||panel.hidden||document.hidden||!stage?.isConnected)return Promise.resolve(null);
   if(pending)return pending;
   const ctx=getContext();
   if(!ctx?.room||!ctx.track||typeof ctx.room.screenDiagnostics!=='function'){reset();pre.textContent='Estatísticas indisponíveis nesta transmissão.';copy.disabled=true;return Promise.resolve(null);}
   if(lastTrack!==ctx.track){reset();lastTrack=ctx.track;}
   const g=generation,video=ctx.video;
   let playback=null;try{const q=video?.getVideoPlaybackQuality?.();if(q)playback={video,at:performance.now(),total:q.totalVideoFrames,dropped:q.droppedVideoFrames};}catch{}
   const request=Promise.resolve().then(()=>ctx.room.screenDiagnostics(ctx.track)).then(snapshot=>{
    const active=getContext();
    if(g!==generation||!panel||panel.hidden||document.hidden||!stage?.isConnected||active?.room!==ctx.room||active.track!==ctx.track||active.video!==video)return null;
    if(!snapshot){pre.textContent='Aguardando estatísticas WebRTC…';copy.disabled=true;prior.clear();priorPlayback=null;return null;}
    if(lastMode!==snapshot.mode){prior.clear();priorPlayback=null;samples=0;lastMode=snapshot.mode;}
    const rows=snapshot.rows.map(row=>rowMetrics(snapshot.mode,row,prior.get(row.key)));
    const shown=playbackMetrics(playback,priorPlayback);
    prior=new Map(snapshot.rows.map(row=>[row.key,row]));priorPlayback=playback;samples++;
    const text=format(snapshot,rows,shown,samples);pre.textContent=text;copy.disabled=false;return text;
   }).catch(()=>{if(g===generation&&pre){pre.textContent='Não foi possível consultar as estatísticas.';copy.disabled=true;prior.clear();priorPlayback=null;}return null;}).finally(()=>{if(pending===request)pending=null;});
   pending=request;return request;
  }
  return {mount,clear,visibility,tick};
 }
 return Object.freeze({rowMetrics,playbackMetrics,format,create});
});
