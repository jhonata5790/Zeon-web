'use strict';
/* Zeon Share Engine 1.1 — safe negotiated RTP send parameters.
 * maxBitrate is a ceiling, never a guarantee of initial video quality.
 * No network, storage, signaling or media capture side effects.
 */
(function(root,factory){
 const api=factory();if(typeof module!=='undefined'&&module.exports)module.exports=api;
 if(root)root.ZeonSenderEncoding=api;
})(typeof window!=='undefined'?window:null,function(){
 const allowed=new Set(['balanced','maintain-framerate','maintain-resolution']);
 const cap=(v,min,max)=>Number.isFinite(Number(v))?Math.min(max,Math.max(min,Math.round(Number(v)))):null;
 function normalize(config){
  const e=config?.screenShareEncoding||{};
  return Object.freeze({maxBitrate:cap(e.maxBitrate,250000,20000000),
    maxFramerate:cap(e.maxFramerate,5,60),
    ...(Number.isFinite(e.scaleResolutionDownBy)&&e.scaleResolutionDownBy>=1?{scaleResolutionDownBy:Math.min(16,e.scaleResolutionDownBy)}:{}),
    degradationPreference:allowed.has(config?.degradationPreference)?config.degradationPreference:null});
 }
 function inspect(sender){
  if(typeof sender?.getParameters!=='function')return {status:'unsupported',maxBitrate:null,maxFramerate:null,degradationPreference:null};
  try{
   const p=sender.getParameters()||{},e=p.encodings?.[0]||{};
   return {status:Array.isArray(p.encodings)&&p.encodings.length?'available':'deferred',
    maxBitrate:Number.isFinite(e.maxBitrate)?e.maxBitrate:null,
    maxFramerate:Number.isFinite(e.maxFramerate)?e.maxFramerate:null,
    degradationPreference:allowed.has(p.degradationPreference)?p.degradationPreference:null};
  }catch{return {status:'unsupported',maxBitrate:null,maxFramerate:null,degradationPreference:null};}
 }
 async function apply(sender,configuration){
  const wanted=normalize(configuration);
  if(!sender||typeof sender.getParameters!=='function'||typeof sender.setParameters!=='function')return {status:'unsupported',...wanted};
  if(wanted.maxBitrate===null&&wanted.maxFramerate===null&&wanted.degradationPreference===null)return {status:'skipped',...wanted};
  try{
   const current=sender.getParameters();
   if(!Array.isArray(current?.encodings)||!current.encodings.length)return {status:'deferred',...wanted};
   // Do not add encodings, alter negotiated RID/codecs or touch other media tracks.
   const updated={...current,encodings:current.encodings.map(e=>({...e}))};
   if(wanted.maxBitrate!==null)for(const e of updated.encodings)e.maxBitrate=wanted.maxBitrate;
   if(wanted.maxFramerate!==null)for(const e of updated.encodings)e.maxFramerate=wanted.maxFramerate;
   if(wanted.scaleResolutionDownBy!==undefined)for(const e of updated.encodings)e.scaleResolutionDownBy=wanted.scaleResolutionDownBy;
   if(wanted.degradationPreference!==null)updated.degradationPreference=wanted.degradationPreference;
   try{await sender.setParameters(updated);}catch(error){
    // Some Chromium/driver combinations reject the optional preference.
    // Retry caps only, preserving all negotiated read-only fields.
    if(wanted.degradationPreference===null)throw error;
    const fallback=sender.getParameters();
    if(!Array.isArray(fallback?.encodings)||!fallback.encodings.length)return {status:'deferred',...wanted};
    fallback.encodings=fallback.encodings.map(e=>({...e,...(wanted.maxBitrate!==null?{maxBitrate:wanted.maxBitrate}:{}),
      ...(wanted.maxFramerate!==null?{maxFramerate:wanted.maxFramerate}:{}),...(wanted.scaleResolutionDownBy!==undefined?{scaleResolutionDownBy:wanted.scaleResolutionDownBy}:{})}));
    await sender.setParameters(fallback);
   }
   const actual=inspect(sender);
   const confirmed=actual.status==='available'&&
    (wanted.maxBitrate===null||actual.maxBitrate===wanted.maxBitrate)&&
    (wanted.maxFramerate===null||actual.maxFramerate===wanted.maxFramerate)&&
    (wanted.scaleResolutionDownBy===undefined||sender.getParameters()?.encodings?.every(e=>Math.abs((e.scaleResolutionDownBy??1)-wanted.scaleResolutionDownBy)<.01));
   return {status:actual.status==='available'?(confirmed?'applied':'unverified'):'deferred',...wanted,
    actualBitrate:actual.maxBitrate,actualFramerate:actual.maxFramerate};
  }catch(error){return {status:'rejected',...wanted,errorName:typeof error?.name==='string'?error.name.slice(0,40):'Error'};}
 }
 return Object.freeze({normalize,inspect,apply});
});
