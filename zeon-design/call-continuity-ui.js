/* Account call registry adapter. Joining remains a user action and never enables media. */
(function(root){'use strict';
const doc=root.document;
function create({invoke,join,leave,local,notice}){
 const make=(tag,text,cls)=>{const e=doc.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e;};
 const btn=(text,fn)=>{const b=make('button',text);b.type='button';b.addEventListener('click',fn);return b;};
 const dialog=make('dialog',undefined,'zeon-continuity-dialog');dialog.setAttribute('aria-label','Continuar chamada');const head=make('header');head.append(make('h2','Continuar chamada'),btn('Fechar',()=>dialog.close()));const status=make('p','Consultando sua conta…');status.setAttribute('role','status');const actions=make('div');dialog.append(head,status,actions,make('p','A transferência encerra a chamada neste dispositivo. No destino, microfone, câmera e transmissão ficam desligados até você ativá-los.'));doc.body.append(dialog);
 let data=null,working=false,checking=false,lease=false;
 const controller=root.ZeonCallContinuity.create({invoke,deviceId:root.crypto.randomUUID(),onData:r=>{data=r;render();},onError:e=>{status.textContent=String(e?.message||e);}});
 function render(){actions.replaceChildren();const l=local();if(!data){status.textContent='Sem informações da conta.';return;}const state=data.state;status.textContent=state==='active'?(data.own?'Chamada neste dispositivo: ':'Chamada em outro dispositivo: ')+(data.name||'Canal de voz'):state==='offer'?'Chamada disponível para continuar: '+(data.name||'Canal de voz'):state==='unavailable'?'Canal indisponível para esta conta.':state==='stale'?'A última sessão não respondeu. Encerre a chamada antiga antes de liberar o registro.':'Nenhuma chamada registrada na conta.';
  if(state==='active'&&data.own&&l.active&&!l.busy)actions.append(btn('Encerrar aqui e disponibilizar',()=>void act(async()=>{if(!root.confirm('Encerrar a chamada aqui para entrar em outro dispositivo?'))return;await leave(true);notice('Chamada disponibilizada por dois minutos.');})));
  if(state==='offer'&&!l.active&&!l.busy){actions.append(btn('Entrar neste dispositivo',()=>void act(()=>join(data.groupId,data.channelId))),btn('Cancelar transferência',()=>void act(()=>controller.request('cancel'))));}
  if(state==='stale'&&!l.active&&!l.busy)actions.append(btn('Liberar registro antigo',()=>void act(async()=>{if(root.confirm('Confirma que a chamada foi encerrada no dispositivo anterior?'))await controller.request('recover');})));
  for(const b of actions.querySelectorAll('button'))b.disabled=working;
 }
 async function act(fn){if(working)return;working=true;render();try{await fn();}catch(e){notice(String(e?.message||e));}finally{working=false;render();}}
 async function refresh(){if(checking||working||!doc.querySelector('#authGate')?.hidden)return;checking=true;try{const r=await controller.request(lease&&local().active?'heartbeat':'status');if(lease&&local().active&&(!r.own||r.state!=='active')){notice('O registro da chamada mudou. Encerrando a conexão local.');await leave(false);}}catch(e){if(dialog.open)status.textContent=String(e?.message||e);}finally{checking=false;}}
 function show(){if(!doc.querySelector('#authGate')?.hidden)return;if(!dialog.open)dialog.showModal();render();void refresh();}
 function mount(host){if(!host||host.querySelector('.zeon-continuity-open'))return;const b=btn('Continuar',show);b.className='zeon-continuity-open';b.title='Continuar chamada em outro dispositivo';host.append(b);}
 mount(doc.querySelector('.top-actions'));mount(doc.querySelector('#zeon-mobile-root .zm-brand'));
 root.addEventListener('DOMContentLoaded',()=>mount(doc.querySelector('#zeon-mobile-root .zm-brand')));
 const timer=setInterval(()=>void refresh(),15000);root.addEventListener('focus',refresh);root.addEventListener('zeon:call-invalidated',refresh);root.addEventListener('pagehide',()=>clearInterval(timer));
 return {async claim(channelId){const r=await controller.request('claim',{channelId});if(r.state!=='active'||!r.own)throw Error('A chamada não foi reservada neste dispositivo.');lease=true;return r;},async release(offer=false){if(!lease){if(offer)throw Error('A origem não possui uma reserva ativa.');return;}await controller.request(offer?'offer':'release');lease=false;},reset(){lease=false;controller.reset();dialog.close();},refresh,render};
}
root.ZeonCallContinuityUI=Object.freeze({create});
})(window);
