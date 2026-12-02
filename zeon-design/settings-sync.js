/* S3: account appearance only. Never used for authorization. */
(function(root){'use strict';
const key='zeon_ui_preferences_v1';
function normalize(v){const m=v?.motion||{};return {theme:['violet','tide','amber','legacy'].includes(v?.theme)?v.theme:'violet',motion:{preset:['calm','balanced','swift'].includes(m.preset)?m.preset:'balanced',speed:typeof m.speed==='number'&&Number.isFinite(m.speed)?Math.max(.5,Math.min(2,m.speed)):1,enabled:m.enabled!==false}};}
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function extract(user){const v=user?.user_metadata?.[key];return v&&typeof v==='object'&&!Array.isArray(v)?normalize(v):null;}
async function run(command,arg,request,scope){
 const expected=scope();if(!expected||arg.scope!==expected)throw Error('A conta mudou.');
 const check=user=>{if(scope()!==expected||!user?.id||!expected.endsWith('|'+user.id))throw Error('A conta mudou.');return {scope:expected,preferences:extract(user)};};
 const read=()=>request('/auth/v1/user',{authorize:true,expectedScope:expected});
 const current=check(await read());if(command==='settingsRead')return current;
 if(command!=='settingsSave')throw Error('Comando inválido.');
 if(!same(current.preferences,arg.baseline===null?null:normalize(arg.baseline)))throw Error('Preferências alteradas em outro dispositivo. Carregue da conta antes de salvar.');
 const preferences=normalize(arg.preferences);
 const result=check(await request('/auth/v1/user',{method:'PUT',authorize:true,expectedScope:expected,body:{data:{[key]:preferences}}}));
 if(!same(result.preferences,preferences))throw Error('O servidor não confirmou as preferências.');return result;
}
function create({invoke,read,apply,status}){
 let account='',baseline=null,ready=false,dirty=false,busy=false,revision=0,epoch=0;
 const tell=(s)=>status(s,{ready,dirty,busy});
 async function refresh(force=false,save=false){if(busy)return;busy=true;const ticket=++epoch;tell(null);try{
  const session=await invoke('status',{}),scope=session?.loggedIn?session.settingsScope||'':'';if(ticket!==epoch)return;
  if(scope!==account){account=scope;baseline=null;ready=false;dirty=false;revision++;apply(normalize(null));}
  if(!scope){tell('Entre na conta para sincronizar.');return;}
  if(save&&(!ready||!dirty)){tell(ready?'Nenhuma alteração pendente.':'Carregue as preferências da conta primeiro.');return;}
  const rev=revision,snapshot=normalize(read());
  const result=await invoke(save?'settingsSave':'settingsRead',save?{scope,baseline,preferences:snapshot}:{scope});
  const after=await invoke('status',{});if(ticket!==epoch||!after?.loggedIn||after.settingsScope!==scope||result?.scope!==scope){ready=false;return;}
  const remote=result.preferences===null?null:normalize(result.preferences);
  if(save){baseline=remote;ready=true;if(rev===revision){dirty=false;apply(remote||snapshot);}tell(dirty?'Novas alterações locais pendentes.':'Preferências sincronizadas.');return;}
  if(dirty&&!force){if(!ready){baseline=remote;ready=true;}tell(same(remote,baseline)?'Alterações locais pendentes. Salve na conta.':'A conta mudou em outro dispositivo. Carregue antes de salvar.');return;}
  if(rev!==revision)return;
  baseline=remote;ready=true;dirty=false;if(remote&&!same(normalize(read()),remote))apply(remote);else if(!remote&&force)apply(normalize(null));tell(remote?'Preferências da conta atualizadas.':'Conta sem preferências salvas. Personalize e salve na conta.');
 }catch(err){tell('Sincronização indisponível: '+String(err?.message||err).slice(0,160));}finally{busy=false;status(null,{ready,dirty,busy});}}
 function changed(){revision++;dirty=true;tell('Alterações locais pendentes. Salve na conta.');}
 function reset(){if(!account&&!ready&&!dirty&&!busy)return;epoch++;account='';baseline=null;ready=false;dirty=false;revision++;apply(normalize(null));tell('Entre na conta para sincronizar.');}
 return {refresh:()=>refresh(),reload:()=>refresh(true),save:()=>refresh(false,true),changed,reset};
}
const api=Object.freeze({normalize,extract,run,create});if(typeof module==='object'&&module.exports)module.exports=api;else root.ZeonSettingsSync=api;
})(typeof globalThis!=='undefined'?globalThis:this);
