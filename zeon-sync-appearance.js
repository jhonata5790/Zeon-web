/* Zeon Sync S1 — public appearance schema from desktop M1. */
(function(root){'use strict';
const colors=Object.freeze({none:['#7667a7','#c7b5ff'],fire:['#ff6127','#ffd08a'],mystic:['#884aff','#69e5ff'],electric:['#7165ff','#d3faff'],aurora:['#49d5d1','#8a74ff'],orbit:['#6f9eff','#b8eeff'],nature:['#45b78b','#e3ed9a']});
const number=(v,d,min,max)=>typeof v==='number'&&Number.isFinite(v)?Math.round(Math.max(min,Math.min(max,v))):d;
const color=(v,d)=>typeof v==='string'&&/^#[0-9a-f]{6}$/i.test(v)?v.toLowerCase():d;
const effect=(v,d)=>typeof v==='string'&&Object.hasOwn(colors,v)?v:d;
function layer(raw,secondary=false){const v=raw&&typeof raw==='object'&&!Array.isArray(raw)?raw:{};const e=effect(v.effect,secondary?'none':'aurora');return {effect:e,primary:color(v.primary,colors[e][0]),secondary:color(v.secondary,colors[e][1]),intensity:number(v.intensity,secondary?35:65,0,100),speed:number(v.speed,100,0,200),density:number(v.density,secondary?30:55,0,100),scale:number(v.scale,100,50,150),particles:typeof v.particles==='boolean'?v.particles:!secondary,seed:number(v.seed,secondary?73:17,1,99999)};}
function normalizeFX(raw){const v=raw&&typeof raw==='object'&&!Array.isArray(raw)?raw:{};return {base:layer(v.base),overlay:layer(v.overlay,true),border:['none','glow','metal'].includes(v.border)?v.border:'glow'};}
const fonts=new Set(['default','modern','serif','mono','soft','display']);
const effects=new Set(['none','fire','ice','magic','electric','bloom']);
const layouts=new Set(['mosaic','classic','minimal']);
const themes=new Set(['default','fire-natural','fire-mystic','fx']);
const take=(v,n)=>String(v??'').slice(0,n);
const allowed=(v,set,fallback)=>set.has(v)?v:fallback;
const value=(v)=>Number.isFinite(Number(v))?Math.max(0,Math.min(100,Math.round(Number(v)))):68;
function marks(list){return (Array.isArray(list)?list:[]).slice(0,6).map(x=>({text:take(x?.text,48),occurrence:Math.max(0,Math.min(30,Math.trunc(Number(x?.occurrence)||0))),font:allowed(x?.font,fonts,'default'),effect:allowed(x?.effect,effects,'none')})).filter(x=>x.text.trim()&&x.effect!=='none');}
function normalize(source){
 const s=source&&typeof source==='object'&&!Array.isArray(source)?source:{};
 const notes={};
 if(s.noteStyles&&typeof s.noteStyles==='object'&&!Array.isArray(s.noteStyles)){
  for(const [key,note] of Object.entries(s.noteStyles).slice(0,16)){
   if(!/^note_[a-z0-9_-]{3,52}$/i.test(key))continue;
   const font=allowed(note?.font,fonts,'default'),m=marks(note?.marks);
   if(font!=='default'||m.length)notes[key]={font,marks:m};
  }
 }
 return {schema:1,layout:allowed(s.layout,layouts,'mosaic'),headline:take(s.headline,90),
 theme:allowed(s.theme,themes,'default'),themeIntensity:value(s.themeIntensity),
 ...(s.theme==='fx'?{fx:normalizeFX(s.fx)}:{}),
 nameFont:allowed(s.nameFont,fonts,'default'),nameEffect:allowed(s.nameEffect,effects,'none'),
 featureText:take(s.featureText,180),featureFont:allowed(s.featureFont,fonts,'default'),featureMarks:marks(s.featureMarks),noteStyles:notes};
}
root.ZeonProfileFXConfig=Object.freeze({normalize:normalizeFX,layer,colors});
root.ZeonAppearance=Object.freeze({normalize});
})(typeof globalThis!=='undefined'?globalThis:this);
