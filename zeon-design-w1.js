'use strict';
/* W1: port of the Phase 8 appearance palette and motion tokens, with a local-only FX preview.
   S3 shares only account theme and motion; FX preview remains local. */
(()=>{
const root=document.documentElement,$=id=>document.getElementById(id),dialog=$('zdDialog'),open=$('zdOpen');
if(!dialog||!open)return;
const key='zeon-design-w1',reduced=matchMedia('(prefers-reduced-motion: reduce)');
const motionPresets={calm:[170,260,'cubic-bezier(.22,1,.36,1)'],balanced:[120,200,'cubic-bezier(.2,.8,.2,1)'],swift:[90,140,'cubic-bezier(.2,.85,.25,1)']};
const effects={aurora:['#49d5d1','#8a74ff'],fire:['#ff6127','#ffd08a'],mystic:['#884aff','#69e5ff'],electric:['#7165ff','#d3faff'],orbit:['#6f9eff','#b8eeff'],nature:['#45b78b','#e3ed9a'],none:['#7667a7','#c7b5ff']};
const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k),clamp=(n,a,b)=>Math.min(b,Math.max(a,n)),num=(v,d,a,b)=>typeof v==='number'&&Number.isFinite(v)?clamp(v,a,b):d,hex=(v,d)=>typeof v==='string'&&/^#[0-9a-f]{6}$/i.test(v)?v:d;
function defaults(){return {theme:'violet',preset:'balanced',speed:1,enabled:true,effect:'aurora',primary:effects.aurora[0],secondary:effects.aurora[1],intensity:65,fxSpeed:100,density:55,border:'glow',mode:'auto'};}
function normalize(raw){const d=defaults(),v=raw&&typeof raw==='object'?raw:{},effect=own(effects,v.effect)?v.effect:d.effect;return {theme:['violet','tide','amber','legacy'].includes(v.theme)?v.theme:d.theme,preset:own(motionPresets,v.preset)?v.preset:d.preset,speed:num(v.speed,1,.5,2),enabled:v.enabled!==false,effect,primary:hex(v.primary,effects[effect][0]),secondary:hex(v.secondary,effects[effect][1]),intensity:num(v.intensity,65,0,100),fxSpeed:num(v.fxSpeed,100,0,200),density:num(v.density,55,0,100),border:['none','glow','metal'].includes(v.border)?v.border:'glow',mode:['auto','eco','high'].includes(v.mode)?v.mode:'auto'};}
let cloud=null,state=defaults();try{state=normalize(JSON.parse(localStorage.getItem(key)||'null'));}catch{}
const active=new Set();
function moving(){return state.enabled&&!reduced.matches&&!document.hidden;}
function animate(el,kind){if(!el||!moving()||!el.animate)return;const p=motionPresets[state.preset];const frames=kind==='fade'?[{opacity:.4},{opacity:1}]:[{opacity:0,transform:'translateY(8px) scale(.98)'},{opacity:1,transform:'none'}];const a=el.animate(frames,{duration:p[kind==='fade'?0:1]/state.speed,easing:p[2]});active.add(a);a.finished.then(()=>active.delete(a),()=>active.delete(a));}
function apply(){root.dataset.zdTheme=state.theme;root.dataset.motion=moving()?'on':'off';const p=motionPresets[state.preset];root.style.setProperty('--motion-fast',p[0]/state.speed+'ms');root.style.setProperty('--motion-normal',p[1]/state.speed+'ms');root.style.setProperty('--motion-ease',p[2]);if(!moving()){for(const a of active)a.cancel();active.clear();}}
function save(){try{localStorage.setItem(key,JSON.stringify(state));$('zdStatus').textContent='Preferências salvas neste dispositivo.';}catch{$('zdStatus').textContent='Preferências válidas nesta sessão.';}}
const fields={zdPreset:'preset',zdSpeed:'speed',zdEnabled:'enabled',zdEffect:'effect',zdPrimary:'primary',zdSecondary:'secondary',zdIntensity:'intensity',zdFxSpeed:'fxSpeed',zdDensity:'density',zdBorderMode:'border',zdMode:'mode'};
function sync(){for(const [id,k] of Object.entries(fields)){const el=$(id);if(el.type==='checkbox')el.checked=state[k];else el.value=String(state[k]);}dialog.querySelectorAll('[data-theme]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.theme===state.theme)));}
const canvas=$('zdCanvas'),borderCanvas=$('zdCanvasBorder');
let preview=null,metricsTimer=0;
function stop(){if(metricsTimer)clearInterval(metricsTimer);metricsTimer=0;preview?.destroy();preview=null;}
function report(){if(!preview)return;const d=window.ZeonFX.diagnostics();$('zdMetrics').textContent='Limite: '+d.targetFPS+' FPS · desenho: '+d.drawMs.toFixed(2)+' ms · buffers: '+d.estimatedCanvasMiB.toFixed(2)+' MiB';}
function refresh(){if(!dialog.open){stop();return;}if(!preview){preview=new window.ZeonFX.Engine();preview.attach(canvas);preview.attach(borderCanvas,'border');metricsTimer=setInterval(report,500);}window.ZeonFX.setMode(state.mode);preview.set({...state,speed:state.fxSpeed,quality:'auto'});report();}
function show(){if(dialog.open)return;void cloud?.refresh();dialog.showModal();sync();refresh();animate(dialog,'enter');}
open.addEventListener('click',show);
const mobileHeader=document.querySelector('#zeon-mobile-root .zm-brand');if(mobileHeader){const b=open.cloneNode(true);b.id='zdMobileOpen';mobileHeader.insertBefore(b,mobileHeader.querySelector('#zmNew'));b.addEventListener('click',show);}
$('zdClose').addEventListener('click',()=>dialog.close());dialog.addEventListener('close',()=>{stop();canvas.width=1;canvas.height=1;});
dialog.querySelectorAll('[data-theme]').forEach(b=>b.addEventListener('click',()=>{state.theme=b.dataset.theme;apply();sync();save();cloud?.changed();}));
for(const [id,k] of Object.entries(fields))$(id).addEventListener('input',()=>{const el=$(id);let value=el.type==='checkbox'?el.checked:el.type==='range'?Number(el.value):el.value;if(k==='effect'&&own(effects,value)){state.primary=effects[value][0];state.secondary=effects[value][1];}state=normalize({...state,[k]:value});apply();sync();refresh();save();if(['preset','speed','enabled'].includes(k))cloud?.changed();});
$('zdDemo').addEventListener('click',()=>animate($('zdDemo'),'enter'));$('zdReset').addEventListener('click',()=>{state=defaults();apply();sync();refresh();save();cloud?.changed();});
const title=$('channelName');if(title){let previous=title.textContent;new MutationObserver(()=>{if(previous!==title.textContent){previous=title.textContent;animate(title,'fade');}}).observe(title,{childList:true,characterData:true,subtree:true});}

reduced.addEventListener('change',()=>{apply();refresh();});document.addEventListener('visibilitychange',()=>{apply();refresh();});window.addEventListener('pagehide',stop);

let profileHost=null,profileLayers=[];
function stopProfile(){for(const v of profileLayers){v.engine.destroy();v.canvas.remove();v.border?.remove();}profileLayers=[];profileHost=null;}
function mountProfile(host,raw){
 if(!host||!window.ZeonProfileFXConfig||!window.ZeonFX){stopProfile();return;}
 const cfg=window.ZeonProfileFXConfig.normalize(raw);
 if(profileHost!==host||profileLayers.length!==2||profileLayers.some(v=>v.canvas.parentElement!==host||(v.border&&v.border.parentElement!==host))){
  stopProfile();profileHost=host;
  for(const key of ['base','overlay']){
   const canvas=document.createElement('canvas');canvas.className='zd-shared-profile-fx';canvas.setAttribute('aria-hidden','true');host.append(canvas);
   const engine=new window.ZeonFX.Engine();engine.attach(canvas);
   let border=null;if(key==='base'){border=document.createElement('canvas');border.className='zd-shared-profile-fx zd-shared-profile-border';border.setAttribute('aria-hidden','true');host.append(border);engine.attach(border,'border');}
   profileLayers.push({key,engine,canvas,border});
  }
 }
 for(const v of profileLayers)v.engine.set({...cfg[v.key],border:v.key==='base'?cfg.border:'none',quality:'auto'});
}
window.ZeonW1ProfileFX=Object.freeze({mount:mountProfile,dispose:stopProfile});
window.addEventListener('pagehide',stopProfile);

window.ZeonFX.setMode(state.mode);apply();sync();
if(window.ZeonSettingsSync&&$('zdCloudSave')){
 cloud=window.ZeonSettingsSync.create({invoke:(c,a)=>window.desktop.onlineInvoke(c,a),read:()=>({theme:state.theme,motion:{preset:state.preset,speed:state.speed,enabled:state.enabled}}),apply:v=>{state={...state,theme:v.theme,...v.motion};apply();sync();},status:(msg,flags)=>{if(msg)$('zdCloudStatus').textContent=msg;$('zdCloudSave').disabled=!flags.ready||!flags.dirty||flags.busy;$('zdCloudReload').disabled=flags.busy;}});
 $('zdCloudSave').addEventListener('click',()=>void cloud.save());$('zdCloudReload').addEventListener('click',()=>void cloud.reload());
 const gate=$('authGate'),refreshAccount=()=>{if(gate&&!gate.hidden){cloud.reset();return;}if(!document.hidden)void cloud.refresh();};
 if(gate)new MutationObserver(refreshAccount).observe(gate,{attributes:true,attributeFilter:['hidden']});
 window.addEventListener('focus',refreshAccount);document.addEventListener('visibilitychange',refreshAccount);const timer=setInterval(refreshAccount,30000);window.addEventListener('pagehide',()=>clearInterval(timer));refreshAccount();
}
})();
