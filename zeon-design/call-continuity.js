/* S4.3: cooperative, explicit account-scoped handoff. No media activation here. */
(function(root){'use strict';
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
function payload(a){if(!['status','claim','heartbeat','release','offer','cancel','recover'].includes(a.action)||!uuid(a.deviceId))throw Error('Operação de chamada inválida.');const p={deviceId:a.deviceId};if(a.action==='claim'){if(!uuid(a.channelId))throw Error('Canal inválido.');p.channelId=a.channelId;}return p;}
async function run(a,request,scope){const expected=scope();if(!expected||expected!==a.scope)throw Error('A conta mudou.');const result=await request('/rest/v1/rpc/zeon_call_continuity',{method:'POST',authorize:true,expectedScope:expected,body:{action:a.action,payload:payload(a)}});if(scope()!==expected)throw Error('A conta mudou.');return result;}
function create({invoke,deviceId,onData=()=>{},onError=()=>{}}){let epoch=0,tail=Promise.resolve(),scope='',current=null;
 function reset(){epoch++;scope='';current=null;onData(null);}
 function request(action,extra={}){const gen=epoch;const operation=tail.then(async()=>{if(gen!==epoch)throw Error('A conta mudou.');const s=await invoke('status',{});if(gen!==epoch||!s?.loggedIn||!s.settingsScope)throw Error('Entre na conta.');if(scope&&scope!==s.settingsScope){reset();throw Error('A conta mudou.');}scope=s.settingsScope;const r=await invoke('callContinuity',{scope,deviceId,action,...extra});if(gen!==epoch)throw Error('A conta mudou.');current=r;onData(r);return r;});tail=operation.catch(e=>onError(e));return operation;}
 return {request,reset,current:()=>current};}
const api=Object.freeze({run,payload,create});if(typeof module==='object'&&module.exports)module.exports=api;else root.ZeonCallContinuity=api;
})(typeof globalThis!=='undefined'?globalThis:this);
