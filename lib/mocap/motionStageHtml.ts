/**
 * Motion tab HTML for the mocap pitch/swing detail screen.
 *
 * Byte-for-byte port of the Motion tab in the approved mockups
 * (docs/mocap-redesign-v2.html — pitching, docs/mocap-redesign-hitting-v1.html
 * — hitting). Everything frame-rate-sensitive lives inside the WebView:
 * the C3D is fetched + parsed here (never shipped over the bridge), the
 * <video> is the master clock so 3D ↔ video sync is exact, and the
 * scrubber / transport update from the same rAF loop. The picture sections
 * under the transport come from ./motionPics. The RN side only receives:
 *   {type:'height', h}     → size the WebView inside the RN ScrollView
 *   {type:'lock'|'unlock'} → disable RN scroll while orbiting / scrubbing
 *   {type:'needC3D'}       → WebView fetch failed (CORS) — RN fetches and
 *                            injects window.__loadC3D64(base64) once
 *   {type:'ready'} / {type:'error', message}
 *   {type:'exportChunk', i, n, data} / {type:'exportDone', mime} → recorded
 *                            video (base64, chunked); RN saves + shares it
 *   {type:'exportError', message}
 * RN → WebView: window.__setActive(bool), window.__jumpTo(eventKey),
 * window.__setContact(json|null) (hitting pictures), window.__setTiers(map).
 */

import { PICS_CSS, PICS_JS } from './motionPics';

export type MotionMode = 'pitching' | 'hitting';

export interface MotionStageConfig {
  mode: MotionMode;
  accent: string;
  c3dUrl: string | null;
  videoUrl: string | null;
  eventTimes: Record<string, number> | null;
  curves: Record<string, (number | null)[]> | null;
  handedness: string | null;
  scalarMetrics: Record<string, number> | null;
  batSpeed: number | null;
  /** Every camera angle of the take, in order; the row only shows with two or more. */
  cameras: { index: number; url: string }[];
  defaultCamera: number | null;
}

export const MESH_BASE_URL = 'https://aspboostapp.vercel.app/';

export function buildMotionStageHtml(cfg: MotionStageConfig): string {
  const json = JSON.stringify(cfg).replace(/</g, '\\u003c');
  return HTML.replace('__PICS_CSS__', () => PICS_CSS).replace('__PICS_JS__', () => PICS_JS).replace('__CFG__', () => json);
}

const HTML = String.raw`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no">
<meta name="color-scheme" content="dark">
<style>
:root{
  --bg:#000;--card:#0c1016;--rule:rgba(255,255,255,.07);--hair:rgba(255,255,255,.12);
  --text:#fff;--day:#d7e0ea;--sub:#9ca3af;--mute:#6b7280;--past:#4b5563;
  --acc:#a78bfa;
  color-scheme:dark;
}
*{box-sizing:border-box;margin:0;padding:0;-webkit-tap-highlight-color:transparent;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}
html,body{background:#000;color:var(--text);font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text","SF Pro Display",system-ui,"Helvetica Neue",Arial,sans-serif;-webkit-font-smoothing:antialiased;overflow:hidden}
.body{padding:0 16px}#root{padding-bottom:28px}
.section{padding:18px 0}
.hairline{height:1px;background:var(--hair);margin-bottom:18px}
.ebrow{display:flex;justify-content:space-between;align-items:baseline;margin-bottom:14px}
.eyebrow{color:#e5e7eb;font-size:11px;font-weight:800;letter-spacing:2px;text-transform:uppercase}
.enote{color:var(--mute);font-size:11px;font-weight:600}
.kpirow{display:flex;gap:12px}
.kpi{flex:1;display:flex;flex-direction:column;gap:3px;min-width:0}
.klabel{color:var(--mute);font-size:10px;font-weight:800;letter-spacing:1.3px;text-transform:uppercase}
.kval{font-weight:800;letter-spacing:-.5px;font-variant-numeric:tabular-nums;font-size:24px;line-height:1.05}
.kunit{font-size:11px;font-weight:700;color:var(--mute);letter-spacing:0}
.knote{color:var(--mute);font-size:10.5px;font-weight:600}
.chips{display:flex;gap:8px;overflow-x:auto;padding:2px 0;scrollbar-width:none}
.chips::-webkit-scrollbar{display:none}
.chip{flex:none;padding:8px 14px;border-radius:999px;background:var(--card);border:1px solid var(--rule);color:var(--sub);font:700 12.5px/1.2 inherit;cursor:pointer;font-family:inherit;white-space:nowrap}
.chip.on{background:#1b2430;border-color:#2a3442;color:#fff}
.note{color:var(--mute);font-size:11px;line-height:1.45}
.stage{position:relative;width:100%;height:430px;margin-top:14px;background:#000;overflow:hidden;touch-action:pan-y}
.stage canvas{display:block}
.vmodes{display:flex;gap:6px;margin-top:14px;padding:0 16px}.vmodes .chip{padding:7px 13px}
.stage.split{height:auto}.stage.split .pip{top:0;left:0;right:0;width:100%;height:auto;aspect-ratio:16/9;border-radius:0;border:0;border-bottom:1px solid var(--hair)}
.stage.vonly{height:560px}.stage.vonly .pip{top:0;left:0;right:0;bottom:0;width:100%;height:100%;border-radius:0;border:0}.stage.vonly .pip video,.stage.split .pip video{object-fit:contain}
.stage.vonly canvas,.stage.vonly .camchips,.stage.split .phase{visibility:hidden}
.pip{position:absolute;top:10px;right:10px;width:132px;height:74px;border-radius:10px;overflow:hidden;border:1px solid var(--hair);background:#000;cursor:pointer;transition:width .2s,height .2s;z-index:3}
.pip.big{width:266px;height:150px}
.pip video{width:100%;height:100%;object-fit:cover;display:block;pointer-events:none}
.camchips{position:absolute;left:10px;bottom:10px;display:flex;gap:6px;z-index:3}
.camchips .chip{padding:6px 11px;font-size:11.5px;background:rgba(12,16,22,.82);-webkit-backdrop-filter:blur(6px);backdrop-filter:blur(6px)}
.camchips .chip.on{background:rgba(27,36,48,.95)}
.phase{position:absolute;left:12px;top:12px;z-index:3;font-size:10px;font-weight:800;letter-spacing:1.6px;color:var(--acc);pointer-events:none}
.phase .fr{display:block;color:var(--mute);font-weight:700;letter-spacing:.5px;margin-top:3px;font-size:10.5px}
.loading{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:var(--mute);font-size:12px;z-index:2;text-align:center;padding:0 24px}
.scrub{position:relative;height:50px;margin-top:14px;cursor:pointer;touch-action:none}
.scrub .track{position:absolute;left:0;right:0;top:20px;height:4px;border-radius:2px;background:#1b2430}
.scrub .fill{position:absolute;left:0;top:20px;height:4px;border-radius:2px;background:var(--acc)}
.scrub .knob{position:absolute;top:13px;width:18px;height:18px;margin-left:-9px;border-radius:50%;background:#fff;box-shadow:0 1px 4px rgba(0,0,0,.6)}
.scrub .tick{position:absolute;top:14px;width:2px;height:16px;margin-left:-1px;background:var(--sub);border-radius:1px}
.scrub .tl{position:absolute;top:0;font-size:9px;font-weight:800;letter-spacing:.8px;color:var(--sub);transform:translateX(-50%);white-space:nowrap}
.transport{display:flex;align-items:center;justify-content:space-between;margin-top:10px}
.tbtns{display:flex;gap:8px;align-items:center}
.tb{width:40px;height:40px;border-radius:999px;border:1px solid var(--rule);background:var(--card);color:#fff;font-size:14px;display:flex;align-items:center;justify-content:center;cursor:pointer;font-family:inherit}
.tb.play{width:48px;height:48px;background:var(--acc);border-color:var(--acc);color:#0b0614;font-size:16px}
.speeds{display:flex;background:var(--card);border-radius:999px;padding:3px}
.speeds button{padding:7px 11px;border-radius:999px;border:0;background:none;color:var(--sub);font:700 12px/1 inherit;cursor:pointer;font-family:inherit}
.speeds button.on{background:#1b2430;color:#fff}
.hidden{display:none!important}
#camsel{margin-top:8px}__PICS_CSS__.vmodes .xbtn{margin-left:auto;padding:7px 13px;border-radius:999px;border:0;background:var(--acc);color:#000;font:800 12.5px/1.2 inherit;font-family:inherit;cursor:pointer}
.xover{position:absolute;inset:0;z-index:20;background:rgba(0,0,0,.72);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px}
.xover .xt{font-size:13px;font-weight:800;letter-spacing:.4px}.xover .xt b{color:var(--acc)}
.xover .xbar{width:60%;height:4px;border-radius:4px;background:var(--hair);overflow:hidden}.xover .xbar i{display:block;height:100%;width:0;background:var(--acc)}
.xover button{padding:8px 16px;border-radius:999px;background:var(--card);border:1px solid var(--rule);color:var(--sub);font:700 12.5px/1.2 inherit;font-family:inherit}
</style>
</head>
<body>
<div id="root">
  <div class="vmodes" id="vmodes"><button class="chip on" data-m="">3D</button><button class="chip" data-m="split">Split</button><button class="chip" data-m="vonly">Video</button><button class="xbtn" id="xbtn">⤓ Export</button></div>
  <div class="body hidden" id="camrow"><div class="chips" id="camsel"></div></div>
  <div class="stage" id="stage">
    <div class="loading" id="loading">Loading body…</div>
    <div class="phase" id="phase"> <span class="fr" id="phasefr"></span></div>
    <div class="pip" id="pip"><video id="vid" muted playsinline webkit-playsinline preload="auto"></video><span class="tag hidden" id="camtag"></span></div>
    <div class="camchips" id="cams"></div>
    <div class="xover hidden" id="xover"><div class="xt" id="xt">Recording video… <b>0%</b></div><div class="xbar"><i id="xfill"></i></div><button id="xcancel">Cancel</button></div>
  </div>
  <div class="body">
    <div class="scrub" id="scrub"><div class="track"></div><div class="fill" id="fill"></div><div id="ticks"></div><div class="knob" id="knob"></div></div>
    <div class="transport">
      <div class="tbtns">
        <button class="tb" id="stepb" aria-label="Step back">‹</button>
        <button class="tb play" id="playb" aria-label="Play">❚❚</button>
        <button class="tb" id="stepf" aria-label="Step forward">›</button>
      </div>
      <div class="speeds" id="speeds">
        <button data-s="1">1×</button><button data-s="0.25" class="on">¼×</button><button data-s="0.1">⅒×</button>
      </div>
    </div>
    <div id="pics"></div>
  </div>
</div>

<script src="https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js"></script>
<script src="https://cdn.jsdelivr.net/npm/three@0.128.0/examples/js/controls/OrbitControls.js"></script>
<script src="https://cdn.jsdelivr.net/npm/three@0.128.0/examples/js/loaders/OBJLoader.js"></script>
<script>
'use strict';
var CFG = __CFG__;
function $(id){return document.getElementById(id)}
function post(o){try{window.ReactNativeWebView.postMessage(JSON.stringify(o))}catch(e){}}
var HIT = CFG.mode==='hitting';
var ACC = CFG.accent || (HIT?'#fb923c':'#a78bfa');
var ACCI = parseInt(ACC.slice(1),16);
document.documentElement.style.setProperty('--acc',ACC);

// ── height → RN (WebView sits inside the RN ScrollView) ──
var lastH=0;
function reportHeight(){var h=Math.ceil($('root').getBoundingClientRect().bottom+(window.scrollY||0))+2;if(Math.abs(h-lastH)>1){lastH=h;post({type:'height',h:h})}}
if(window.ResizeObserver)new ResizeObserver(reportHeight).observe($('root'));
window.addEventListener('load',reportHeight);
// ── scroll lock while a finger is spinning the 3D / on the scrubber ──
// Every lock is released when the last finger lifts or the touch is cancelled, whatever
// element it ends on; RN also releases on its own (MotionStage), so it can never stick.
var LOCKED=false;
function lock(){if(!LOCKED){LOCKED=true;post({type:'lock'})}}
function unlock(){if(LOCKED){LOCKED=false;post({type:'unlock'})}}
// One finger moving up/down scrolls the page; sideways (or two fingers) spins the 3D.
// A one-finger touch never reaches OrbitControls (it would cancel the page scroll on
// touchstart); the spin is applied here once the drag is clearly sideways.
function orbitGate(el,ctl,onSpin){
  var sx=0,sy=0,px=0,py=0,mode=0,sph=new THREE.Spherical(),off=new THREE.Vector3();
  function end(){mode=0;ctl.enabled=true}
  el.addEventListener('touchstart',function(e){
    if(e.touches.length>1){ctl.enabled=true;mode=3;lock();if(onSpin)onSpin();return}
    ctl.enabled=false;mode=0;sx=px=e.touches[0].clientX;sy=py=e.touches[0].clientY},{capture:true,passive:true});
  el.addEventListener('touchmove',function(e){
    if(mode===2||mode===3||e.touches.length!==1)return;
    var x=e.touches[0].clientX,y=e.touches[0].clientY;
    if(!mode){var dx=Math.abs(x-sx),dy=Math.abs(y-sy);if(dx<6&&dy<6)return;
      if(dx<dy){mode=2;return}
      mode=1;px=x;py=y;lock();if(onSpin)onSpin()}
    if(e.cancelable)e.preventDefault();
    var h=el.clientHeight||300,cam=ctl.object;
    off.copy(cam.position).sub(ctl.target);sph.setFromVector3(off);
    sph.theta-=2*Math.PI*(x-px)/h;sph.phi=Math.max(Math.max(ctl.minPolarAngle,.01),Math.min(Math.min(ctl.maxPolarAngle,Math.PI-.01),sph.phi-2*Math.PI*(y-py)/h));
    px=x;py=y;off.setFromSpherical(sph);cam.position.copy(ctl.target).add(off);cam.lookAt(ctl.target);ctl.update();ctl.dispatchEvent({type:'change'})},{capture:true,passive:false});
  el.addEventListener('touchend',function(e){if(!e.touches.length)end()},{capture:true,passive:true});
  el.addEventListener('touchcancel',end,{capture:true,passive:true});
}
$('scrub').addEventListener('pointerdown',lock);
window.addEventListener('pointerup',unlock);
window.addEventListener('pointercancel',unlock);
window.addEventListener('touchend',function(e){if(!e.touches.length)unlock()},true);
window.addEventListener('touchcancel',unlock,true);
window.addEventListener('blur',unlock);
document.addEventListener('visibilitychange',function(){if(document.hidden)unlock()});

// ── static markup that differs between pitching and hitting ──
var CAM_LABELS = HIT ? [['side','Side'],['front','Pitcher'],['top','Top'],['catcher','Catcher']]
                     : [['side','Side'],['front','Front'],['top','Top'],['catcher','Catcher']];
$('cams').innerHTML = CAM_LABELS.map(function(c,i){return '<button class="chip'+(i===0?' on':'')+'" data-c="'+c[0]+'">'+c[1]+'</button>'}).join('');
if(!CFG.videoUrl){$('vmodes').classList.add('hidden');$('pip').classList.add('hidden')}
reportHeight();

// ════════════════ Picture sections (./motionPics) ════════════════
__PICS_JS__
// ════════════════ C3D parser (port of lib/mocap/c3dParser.ts) ════════════════
function parseParameters(view, paramBlockStart){
  var firstFrame=view.getInt16(6,true), lastFrame=view.getInt16(8,true), headerFrameRate=view.getFloat32(20,true);
  var offset=paramBlockStart+4, groups={}, rotationGroupId=0, rotationRate=0, dataStart=0, used=0, labels=[];
  while(offset<view.byteLength-2){
    var nameLen=Math.abs(view.getInt8(offset)), groupId=view.getInt8(offset+1);
    if(nameLen===0)break;
    var nameBytes=new Uint8Array(view.buffer,view.byteOffset+offset+2,nameLen);
    var name=String.fromCharCode.apply(null,nameBytes).trim().toUpperCase();
    if(groupId<0){
      var absId=Math.abs(groupId); groups[absId]=name;
      var nextOffset=view.getInt16(offset+2+nameLen,true);
      var descLen=view.getUint8(offset+2+nameLen+2);
      if(name==='ROTATION')rotationGroupId=absId;
      offset+=2+nameLen+2+1+descLen;
      if(nextOffset===0)break;
    } else {
      var nextOffset2=view.getInt16(offset+2+nameLen,true);
      var dataType=view.getInt8(offset+2+nameLen+2), numDims=view.getUint8(offset+2+nameLen+3);
      var dataOffset=offset+2+nameLen+2+1+1, dims=[];
      for(var d=0;d<numDims;d++)dims.push(view.getUint8(dataOffset+d));
      dataOffset+=numDims;
      if(groupId===rotationGroupId){
        if(name==='DATA_START'){ if(dataType===2)dataStart=view.getInt16(dataOffset,true); else if(dataType===1)dataStart=view.getInt8(dataOffset); }
        else if(name==='USED'){ if(dataType===2)used=view.getInt16(dataOffset,true); else if(dataType===1)used=view.getInt8(dataOffset); }
        else if(name==='RATE'){ if(dataType===4)rotationRate=view.getFloat32(dataOffset,true); else if(dataType===2)rotationRate=view.getInt16(dataOffset,true); }
        else if(name==='LABELS'){ if(dataType===-1&&dims.length===2){var charLen=dims[0],count=dims[1];
          for(var i=0;i<count;i++){var lb=new Uint8Array(view.buffer,view.byteOffset+dataOffset+i*charLen,charLen);labels.push(String.fromCharCode.apply(null,lb).trim())}}}
      }
      if(nextOffset2===0)break;
      offset+=2+nameLen+Math.abs(nextOffset2);
    }
  }
  var frameRate=rotationRate>0?rotationRate:(headerFrameRate>0?headerFrameRate:360);
  return {dataStart:dataStart,used:used,labels:labels,firstFrame:firstFrame,lastFrame:lastFrame,frameRate:frameRate};
}
function parseC3D(buffer){
  var view=new DataView(buffer);
  var paramBlockStart=(view.getUint8(0)-1)*512;
  var params=parseParameters(view,paramBlockStart);
  if(params.dataStart===0)throw new Error('ROTATION:DATA_START not found');
  if(params.used===0)throw new Error('ROTATION:USED not found');
  var frameCount=params.lastFrame-params.firstFrame+1, segmentCount=params.used;
  var floatsPerRot=17, floatsPerFrame=segmentCount*floatsPerRot, dataByteOffset=(params.dataStart-1)*512;
  var positions=new Float32Array(frameCount*segmentCount*3), rotations=new Float32Array(frameCount*segmentCount*9);
  for(var frame=0;frame<frameCount;frame++)for(var seg=0;seg<segmentCount;seg++){
    var b=dataByteOffset+(frame*floatsPerFrame+seg*floatsPerRot)*4;
    var pi=(frame*segmentCount+seg)*3, ri=(frame*segmentCount+seg)*9;
    positions[pi]=view.getFloat32(b+48,true);positions[pi+1]=view.getFloat32(b+52,true);positions[pi+2]=view.getFloat32(b+56,true);
    rotations[ri]=view.getFloat32(b,true);rotations[ri+1]=view.getFloat32(b+4,true);rotations[ri+2]=view.getFloat32(b+8,true);
    rotations[ri+3]=view.getFloat32(b+16,true);rotations[ri+4]=view.getFloat32(b+20,true);rotations[ri+5]=view.getFloat32(b+24,true);
    rotations[ri+6]=view.getFloat32(b+32,true);rotations[ri+7]=view.getFloat32(b+36,true);rotations[ri+8]=view.getFloat32(b+40,true);
  }
  return {frameCount:frameCount,frameRate:params.frameRate,segmentCount:segmentCount,positions:positions,rotations:rotations,labels:params.labels};
}
function b64ToBuf(s){var bin=atob(s.replace(/\s+/g,'')),n=bin.length,u=new Uint8Array(n);for(var i=0;i<n;i++)u[i]=bin.charCodeAt(i);return u.buffer}

// ════════════════ RN bridge ════════════════
var STARTED=false, ACTIVE=true, API={};
window.__setActive=function(a){ACTIVE=!!a;if(API.setActive)API.setActive(ACTIVE)};
window.__jumpTo=function(k){if(API.jumpTo)API.jumpTo(k);else API.pendingJump=k};
function start(buf){
  if(STARTED)return;
  try{var c3d=parseC3D(buf);STARTED=true;init(c3d)}
  catch(e){$('loading').textContent='Could not read motion data';post({type:'error',message:String(e&&e.message||e)})}
}
window.__loadC3D64=function(s){start(b64ToBuf(s))};
if(!CFG.c3dUrl){$('loading').textContent='No motion data for this capture'}
else if(typeof THREE==='undefined'){$('loading').textContent='Could not load the 3D engine';post({type:'error',message:'three.js failed to load'})}
else{
  fetch(CFG.c3dUrl).then(function(r){if(!r.ok)throw new Error('HTTP '+r.status);return r.arrayBuffer()})
    .then(start)
    .catch(function(e){post({type:'needC3D',message:String(e&&e.message||e)})});
}

// ════════════════ Motion (everything that needs the C3D) ════════════════
function init(C3D){
var FC=C3D.frameCount, FR=C3D.frameRate, NS=C3D.segmentCount, DT=1/FR;
var SEGI={worldbody:0,head:1,torso:2,l_uarm:3,l_larm:4,l_hand:5,r_uarm:6,r_larm:7,r_hand:8,pelvis:9,l_thigh:10,l_shank:11,l_foot:12,l_toes:13,r_thigh:14,r_shank:15,r_foot:16,r_toes:17};
var RH = CFG.handedness!=='L';
var LEAD = RH?'l':'r', THROW = HIT ? LEAD : (RH?'r':'l');
var ETIN = CFG.eventTimes || {};
var EVK = HIT ? ['load','fp','fm','peakRot'] : ['pkh','fp','mer','br'];
function clampF(f){return Math.max(0,Math.min(FC-1,f))}

// ── geometry helpers (C3D z-up) ──
function P(f,s){var i=(f*NS+s)*3;return [C3D.positions[i],C3D.positions[i+1],C3D.positions[i+2]]}
function M(f,s){var i=(f*NS+s)*9;return C3D.rotations.subarray(i,i+9)}
function add(a,b,k){k=k==null?1:k;return [a[0]+b[0]*k,a[1]+b[1]*k,a[2]+b[2]*k]}
function sub(a,b){return [a[0]-b[0],a[1]-b[1],a[2]-b[2]]}
function lerp(a,b,t){return [a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t,a[2]+(b[2]-a[2])*t]}
function len(a){return Math.hypot(a[0],a[1],a[2])}
function dot(a,b){return a[0]*b[0]+a[1]*b[1]+a[2]*b[2]}


// whole-body COM (de Leva fractions)
var DL=[['head',null,0,.0694],['torso','pelvis',.45,.3229],['pelvis',null,0,.1117]];
['l','r'].forEach(function(s){DL.push([s+'_uarm',s+'_larm',.577,.0271],[s+'_larm',s+'_hand',.457,.0162],[s+'_hand',null,0,.0061],[s+'_thigh',s+'_shank',.4095,.1416],[s+'_shank',s+'_foot',.4459,.0433],[s+'_foot',null,0,.0137])});
var COM=new Float32Array(FC*3);
for(var f2=0;f2<FC;f2++){var c=[0,0,0],mt=0;DL.forEach(function(d){var a=P(f2,SEGI[d[0]]);var q=d[1]?lerp(a,P(f2,SEGI[d[1]]),d[2]):a;c=add(c,q,d[3]);mt+=d[3]});
  COM[f2*3]=c[0]/mt;COM[f2*3+1]=c[1]/mt;COM[f2*3+2]=c[2]/mt;}

// ── hitting biomechanics (port of lib/mocap/biomechanics.ts extractHittingBiomechanics) ──
var HB=null;
if(HIT){HB=(function(){
  var n=FC,fr=FR,SMOOTH_HALF=1,RAD2DEG=180/Math.PI,side=RH?'R':'L';
  var LEAD_HAND=SEGI[side==='L'?'r_hand':'l_hand'],REAR_HAND=SEGI[side==='L'?'l_hand':'r_hand'],LEAD_FOOT=SEGI[side==='L'?'r_foot':'l_foot'],REAR_FOOT=SEGI[side==='L'?'l_foot':'r_foot'],
      LEAD_SHANK=SEGI[side==='L'?'r_shank':'l_shank'],LEAD_THIGH=SEGI[side==='L'?'r_thigh':'l_thigh'],REAR_UARM=SEGI[side==='L'?'l_uarm':'r_uarm'],REAR_LARM=SEGI[side==='L'?'l_larm':'r_larm'],
      LEAD_UARM=SEGI[side==='L'?'r_uarm':'l_uarm'],PELVIS=SEGI.pelvis,TORSO=SEGI.torso,SIGN=side==='R'?1:-1;
  function getR(f,s){var i=(f*NS+s)*9,r=C3D.rotations;return [r[i],r[i+3],r[i+6],r[i+1],r[i+4],r[i+7],r[i+2],r[i+5],r[i+8]]}
  function getPos(f,s){return P(f,s)}
  function mtA(a,b){var o=new Array(9);for(var row=0;row<3;row++)for(var col=0;col<3;col++)o[row*3+col]=a[row]*b[col]+a[3+row]*b[3+col]+a[6+row]*b[6+col];return o}
  function cardanXYZ(R){var y=Math.asin(Math.max(-1,Math.min(1,R[2]))),x=Math.atan2(-R[5],R[8]),z=Math.atan2(-R[1],R[0]);return [x*RAD2DEG,y*RAD2DEG,z*RAD2DEG]}
  function unwrap(a){var r=a.slice();for(var i=1;i<r.length;i++){var d=r[i]-r[i-1];while(d>180){d-=360;r[i]-=360}while(d<-180){d+=360;r[i]+=360}}return r}
  var BAT=0.71,MPH=2.23694,sweet=[];
  for(var f=0;f<n;f++){var L=getPos(f,LEAD_HAND),Rh=getPos(f,REAR_HAND),bx=L[0]-Rh[0],by=L[1]-Rh[1],bz=L[2]-Rh[2],bl=Math.sqrt(bx*bx+by*by+bz*bz);
    sweet.push(bl>.01?[L[0]+bx/bl*BAT,L[1]+by/bl*BAT,L[2]+bz/bl*BAT]:L)}
  var batSpeed=new Array(n).fill(0);for(f=1;f<n;f++){var a=sweet[f-1],b=sweet[f];batSpeed[f]=Math.hypot((b[0]-a[0])*fr,(b[1]-a[1])*fr,(b[2]-a[2])*fr)*MPH}
  function yaw(s){var o=[];for(var f=0;f<n;f++){var R=getR(f,s);o.push(Math.atan2(R[3],R[0])*RAD2DEG*SIGN)}return unwrap(o)}
  var pelvisRotation=yaw(PELVIS);
  var halfN=Math.floor(n/3),maxAnkleZ=0,strideTop=halfN;
  for(f=halfN;f<n-50;f++){var z=getPos(f,LEAD_FOOT)[2];if(z>maxAnkleZ){maxAnkleZ=z;strideTop=f}}
  var fpFrame=Math.min(n-50,strideTop+100);
  for(f=strideTop;f<n-1;f++){var az=getPos(f,LEAD_FOOT)[2],azn=getPos(f+1,LEAD_FOOT)[2];if(az<.10&&Math.abs((azn-az)*fr)<.25){fpFrame=f;break}}
  var minP=Infinity,loadFrame=Math.max(0,fpFrame-100);for(f=Math.max(0,fpFrame-400);f<fpFrame;f++)if(pelvisRotation[f]<minP){minP=pelvisRotation[f];loadFrame=f}
  var maxBS=Math.max.apply(null,batSpeed),fmFrame=Math.min(n-1,fpFrame+50);for(f=fpFrame;f<n;f++)if(batSpeed[f]>maxBS*.1){fmFrame=f;break}
  var torsoRotation=yaw(TORSO),hipShoulderSep=torsoRotation.map(function(v,i){return v-pelvisRotation[i]});
  var tf=[],tl=[];for(f=0;f<n;f++){var c=cardanXYZ(mtA(getR(f,PELVIS),getR(f,TORSO)));tf.push(c[0]*SIGN);tl.push(c[1]*SIGN)}
  var torsoForwardTilt=unwrap(tf),torsoLateralTilt=unwrap(tl);
  function flex(a,b){var o=[];for(var f=0;f<n;f++)o.push(Math.abs(cardanXYZ(mtA(getR(f,a),getR(f,b)))[0]));return unwrap(o)}
  var leadKneeFlex=flex(LEAD_THIGH,LEAD_SHANK),rearElbowFlex=flex(REAR_UARM,REAR_LARM);
  var handSpeed=new Array(n).fill(0);for(f=1;f<n;f++){var h0=getPos(f-1,REAR_HAND),h1=getPos(f,REAR_HAND);handSpeed[f]=Math.hypot((h1[0]-h0[0])*fr,(h1[1]-h0[1])*fr,(h1[2]-h0[2])*fr)}
  function velo(a){var o=new Array(n).fill(0);for(var f=0;f<n;f++){var lo=Math.max(0,f-SMOOTH_HALF),hi=Math.min(n-1,f+SMOOTH_HALF);if(hi>lo)o[f]=(a[hi]-a[lo])/(hi-lo)*fr}return o}
  var pelvisRotVelo=velo(pelvisRotation),torsoRotVelo=velo(torsoRotation);
  var maxPV=0,peakRotFrame=fmFrame+20;for(f=fmFrame;f<Math.min(n,fmFrame+200);f++)if(Math.abs(pelvisRotVelo[f])>maxPV){maxPV=Math.abs(pelvisRotVelo[f]);peakRotFrame=f}
  var cogVelocity=new Array(n).fill(0);for(f=1;f<n;f++){var p0=getPos(f-1,PELVIS),p1=getPos(f,PELVIS);cogVelocity[f]=Math.hypot((p1[0]-p0[0])*fr,(p1[1]-p0[1])*fr,(p1[2]-p0[2])*fr)}
  var lf=getPos(fpFrame,LEAD_FOOT),rf=getPos(fpFrame,REAR_FOOT);
  return {events:{load:loadFrame,fp:fpFrame,fm:fmFrame,peakRot:Math.min(n-1,peakRotFrame)},hipShoulderSep:hipShoulderSep,
    torsoForwardTilt:torsoForwardTilt,torsoLateralTilt:torsoLateralTilt,leadKneeFlex:leadKneeFlex,rearElbowFlex:rearElbowFlex,handSpeed:handSpeed,
    pelvisRotVelo:pelvisRotVelo,torsoRotVelo:torsoRotVelo,cogVelocity:cogVelocity,strideLengthM:Math.hypot(lf[0]-rf[0],lf[1]-rf[1])};
})();}

// ── events: stored event_times (seconds) → frames; hitting falls back to the kinematic events ──
var EV=null, ET=null;
(function(){var ok=EVK.every(function(k){return typeof ETIN[k]==='number'&&isFinite(ETIN[k])});
  if(ok){EV={};ET={};EVK.forEach(function(k){EV[k]=clampF(Math.round(ETIN[k]*FR));ET[k]=ETIN[k]})}
  else if(HB){EV={};ET={};EVK.forEach(function(k){EV[k]=HB.events[k];ET[k]=HB.events[k]/FR})}})();

// ════════════════ Three.js stage ════════════════
var RENDERABLE=['head','torso','pelvis','l_uarm','l_larm','l_hand','r_uarm','r_larm','r_hand','l_thigh','l_shank','l_foot','r_thigh','r_shank','r_foot'];
var BONES=[['head','torso'],['torso','pelvis'],['torso','l_uarm'],['l_uarm','l_larm'],['l_larm','l_hand'],['torso','r_uarm'],['r_uarm','r_larm'],['r_larm','r_hand'],['pelvis','l_thigh'],['l_thigh','l_shank'],['l_shank','l_foot'],['pelvis','r_thigh'],['r_thigh','r_shank'],['r_shank','r_foot']];
var MESH_MAP={head:{file:'head.obj'},torso:{file:'thorax.obj'},pelvis:{file:'pelvis.obj'},
  r_uarm:{file:'right-arm.obj'},r_larm:{file:'right-forearm.obj'},r_hand:{file:'right-hand.obj'},
  r_thigh:{file:'right-thigh.obj'},r_shank:{file:'right-leg.obj'},r_foot:{file:'right-foot.obj'},
  l_uarm:{file:'right-arm.obj',mirror:true},l_larm:{file:'right-forearm.obj',mirror:true},l_hand:{file:'right-hand.obj',mirror:true},
  l_thigh:{file:'right-thigh.obj',mirror:true},l_shank:{file:'right-leg.obj',mirror:true},l_foot:{file:'right-foot.obj',mirror:true}};
var MESH_SIZE={head:.23,torso:.48,pelvis:.30,r_uarm:.30,r_larm:.27,r_hand:.10,r_thigh:.42,r_shank:.44,r_foot:.26,l_uarm:.30,l_larm:.27,l_hand:.10,l_thigh:.42,l_shank:.44,l_foot:.26};
var PI=Math.PI;
var PRE_ROT={head:[0,PI,0],torso:[0,PI,0],pelvis:[0,PI,0],r_uarm:[0,0,0],r_larm:[0,0,0],r_hand:[0,PI,0],r_thigh:[0,PI,0],r_shank:[0,0,0],r_foot:[0,PI,0],l_uarm:[0,0,0],l_larm:[0,0,0],l_hand:[0,PI,0],l_thigh:[0,PI,0],l_shank:[0,0,0],l_foot:[0,PI,0]};
var MESH_OFFSET={head:[0,.08,-.07]};
var ARM={}; [THROW+'_uarm',THROW+'_larm',THROW+'_hand'].forEach(function(k){ARM[k]=1});

var stage=$('stage');
var scene=new THREE.Scene(); scene.background=new THREE.Color('#000000');
scene.fog=new THREE.Fog(0x000000,7,16);
var camera=new THREE.PerspectiveCamera(42,1,.01,100);
var renderer=new THREE.WebGLRenderer({antialias:true});
renderer.setPixelRatio(Math.min(window.devicePixelRatio,2));
renderer.shadowMap.enabled=true; renderer.shadowMap.type=THREE.PCFSoftShadowMap;
renderer.outputEncoding=THREE.sRGBEncoding;
stage.insertBefore(renderer.domElement,stage.firstChild);
var controls=new THREE.OrbitControls(camera,renderer.domElement);
controls.enableDamping=true; controls.dampingFactor=.08; controls.minDistance=.5; controls.maxDistance=15; controls.enablePan=false;
orbitGate(stage,controls,function(){tweenTo=null});

scene.add(new THREE.AmbientLight(0xffffff,.45));
scene.add(new THREE.HemisphereLight(0xb0d0ff,0x1a1a1a,.4));
var d1=new THREE.DirectionalLight(0xffffff,.55); d1.position.set(5,8,5); scene.add(d1);
var d2=new THREE.DirectionalLight(0xffffff,.25); d2.position.set(-3,6,-2); scene.add(d2);
var key=new THREE.DirectionalLight(0xd0d8ff,.5); key.position.set(0,8,0); key.castShadow=true;
key.shadow.mapSize.set(2048,2048); key.shadow.bias=-.0005; key.shadow.radius=4;
var sc=key.shadow.camera; sc.left=-3;sc.right=3;sc.top=3;sc.bottom=-3;sc.near=.5;sc.far=20;
scene.add(key); scene.add(key.target);
var ground=new THREE.Mesh(new THREE.PlaneGeometry(40,40),new THREE.MeshStandardMaterial({color:0x000000,roughness:1,metalness:0}));
ground.rotation.x=-PI/2; ground.position.y=-.005; ground.receiveShadow=true; scene.add(ground);
var grid=new THREE.GridHelper(20,40,0x3a4250,0x1e232b); grid.position.y=.001; scene.add(grid);

var meshMat=new THREE.MeshStandardMaterial({color:0xd8d8d8,roughness:.55,metalness:.1,emissive:new THREE.Color(0x9bddff),emissiveIntensity:.04,side:THREE.DoubleSide});
var meshMatMirror=new THREE.MeshStandardMaterial({color:0xd8d8d8,roughness:.55,metalness:.1,emissive:new THREE.Color(0x9bddff),emissiveIntensity:.04,side:THREE.FrontSide});
var armMat=new THREE.MeshStandardMaterial({color:ACCI,roughness:.5,metalness:.1,emissive:new THREE.Color(ACCI),emissiveIntensity:.35,side:THREE.DoubleSide});
var armMatMirror=armMat.clone(); armMatMirror.side=THREE.FrontSide;
var jointMat=new THREE.MeshStandardMaterial({color:0x9bddff,emissive:new THREE.Color(0x9bddff),emissiveIntensity:.4,roughness:.3,metalness:.2});
var boneMat=new THREE.MeshStandardMaterial({color:0x556677,roughness:.7,metalness:.05});
var jointGeo=new THREE.SphereGeometry(.012,10,6), boneGeo=new THREE.CylinderGeometry(.005,.005,2,6);
var joints={},segGroups={},boneObjs={};
RENDERABLE.forEach(function(n){var j=new THREE.Mesh(jointGeo,jointMat);scene.add(j);joints[n]=j;var g=new THREE.Group();scene.add(g);segGroups[n]=g});
BONES.forEach(function(p){var b=new THREE.Mesh(boneGeo,boneMat);scene.add(b);boneObjs[p[0]+'-'+p[1]]=b});

// meshes from the web app's public/meshes (same OBJ files the web viewer uses)
(function(){var loader=new THREE.OBJLoader(),files={},pending=0;
  RENDERABLE.forEach(function(n){files[MESH_MAP[n].file]=1});
  function place(file,geo,bb){RENDERABLE.forEach(function(n){var info=MESH_MAP[n];if(info.file!==file)return;
    var maxDim=Math.max(bb.x,bb.y,bb.z),sf=maxDim>0?MESH_SIZE[n]/maxDim:1,sx=info.mirror?-sf:sf,pr=PRE_ROT[n],off=MESH_OFFSET[n];
    var pre=new THREE.Group();pre.rotation.set(pr[0],pr[1],pr[2]);if(off)pre.position.set(off[0],off[1],off[2]);
    var mat=ARM[n]?(info.mirror?armMatMirror:armMat):(info.mirror?meshMatMirror:meshMat);
    var mesh=new THREE.Mesh(geo,mat);mesh.scale.set(sx,sf,sf);mesh.castShadow=true;pre.add(mesh);segGroups[n].add(pre)})}
  function done(){if(--pending<=0)$('loading').style.display='none'}
  Object.keys(files).forEach(function(file){pending++;
    loader.load('https://aspboostapp.vercel.app/meshes/'+file,function(obj){var got=false;obj.traverse(function(ch){if(ch.isMesh&&!got){got=true;var g=ch.geometry.clone();g.computeVertexNormals();g.computeBoundingBox();var s=new THREE.Vector3();g.boundingBox.getSize(s);place(file,g,s)}});done()},undefined,done)});
})();

// precompute per-frame transforms (C3D → three: x, z, -y)
var NR=RENDERABLE.length, TP=new Float32Array(FC*NR*3), TQ=new Float32Array(FC*NR*4);
(function(){var m=new THREE.Matrix4(),q=new THREE.Quaternion(),a=new THREE.Vector3(),b=new THREE.Vector3(),c=new THREE.Vector3(),r=C3D.rotations,ps=C3D.positions;
  for(var f=0;f<FC;f++)for(var i=0;i<NR;i++){var s=SEGI[RENDERABLE[i]],pi=(f*NS+s)*3,ri=(f*NS+s)*9,o=(f*NR+i);
    TP[o*3]=ps[pi];TP[o*3+1]=ps[pi+2];TP[o*3+2]=-ps[pi+1];
    m.makeBasis(a.set(r[ri],r[ri+2],-r[ri+1]),b.set(r[ri+6],r[ri+8],-r[ri+7]),c.set(-r[ri+3],-r[ri+5],r[ri+4]));
    q.setFromRotationMatrix(m);TQ[o*4]=q.x;TQ[o*4+1]=q.y;TQ[o*4+2]=q.z;TQ[o*4+3]=q.w}})();

// Hitting: the bat Theia tracked (segment "bat": origin = knob, +Z = toward the barrel), 33 in.
// Frames Theia missed (usually the first few) carry the bat in the hand that held it.
var BATM=null,BATK=null,BATA=null;
if(HIT)(function(){
  var bi=-1;(C3D.labels||[]).forEach(function(l,i){if(String(l).replace(/_4X4/i,'').toLowerCase()==='bat')bi=i});
  if(bi<0||bi>=NS)return;
  var r=C3D.rotations,ps=C3D.positions,K=new Float32Array(FC*3),A=new Float32Array(FC*3),ok=new Uint8Array(FC),seen=0,f;
  for(f=0;f<FC;f++){var pi=(f*NS+bi)*3,ri=(f*NS+bi)*9,x=ps[pi],y=ps[pi+1],z=ps[pi+2],ax=r[ri+6],ay=r[ri+7],az=r[ri+8],n=Math.hypot(ax,ay,az);
    if(!isFinite(x+y+z)||Math.abs(x)+Math.abs(y)+Math.abs(z)===0||!isFinite(n)||n<1e-6)continue;
    K[f*3]=x;K[f*3+1]=y;K[f*3+2]=z;A[f*3]=ax/n;A[f*3+1]=ay/n;A[f*3+2]=az/n;ok[f]=1;seen++}
  if(seen<10)return;
  var near=new Int32Array(FC).fill(-1),last=-1;
  for(f=0;f<FC;f++){if(ok[f])last=f;near[f]=last}
  last=-1;for(f=FC-1;f>=0;f--){if(ok[f])last=f;if(last>=0&&(near[f]<0||last-f<f-near[f]))near[f]=last}
  function R(f,s){var i=(f*NS+s)*9;return r.subarray(i,i+9)}
  function mul(m,v){return [m[0]*v[0]+m[3]*v[1]+m[6]*v[2],m[1]*v[0]+m[4]*v[1]+m[7]*v[2],m[2]*v[0]+m[5]*v[1]+m[8]*v[2]]}
  function mulT(m,v){return [m[0]*v[0]+m[1]*v[1]+m[2]*v[2],m[3]*v[0]+m[4]*v[1]+m[5]*v[2],m[6]*v[0]+m[7]*v[1]+m[8]*v[2]]}
  function good(m){return isFinite(m[0])&&Math.abs(m[0])+Math.abs(m[4])+Math.abs(m[8])>0}
  var hands=[SEGI.l_hand,SEGI.r_hand];
  for(f=0;f<FC;f++){var g=near[f];if(ok[f]||g<0)continue;
    var k=[K[g*3],K[g*3+1],K[g*3+2]],a=[A[g*3],A[g*3+1],A[g*3+2]],hand=-1,best=Infinity;
    hands.forEach(function(h){var hp=P(g,h),d=Math.hypot(hp[0]-k[0],hp[1]-k[1],hp[2]-k[2]);if(d<best){best=d;hand=h}});
    var Rg=R(g,hand),Rf=R(f,hand),hg=P(g,hand),hf=P(f,hand);
    if(hand<0||!good(Rg)||!good(Rf)||!isFinite(hf[0]+hf[1]+hf[2])){K[f*3]=NaN;continue}
    var off=mul(Rf,mulT(Rg,[k[0]-hg[0],k[1]-hg[1],k[2]-hg[2]])),ad=mul(Rf,mulT(Rg,a));
    K[f*3]=hf[0]+off[0];K[f*3+1]=hf[1]+off[1];K[f*3+2]=hf[2]+off[2];A[f*3]=ad[0];A[f*3+1]=ad[1];A[f*3+2]=ad[2]}
  var L=33*.0254,pr=[[0,0],[.024,0],[.025,.012],[.014,.03],[.0125,.22],[.014,.38],[.024,.56],[.0325,.72],[.033,.95],[.026,.99],[0,1]];
  BATM=new THREE.Mesh(new THREE.LatheGeometry(pr.map(function(q){return new THREE.Vector2(q[0],q[1]*L)}),24),new THREE.MeshStandardMaterial({color:0xd8b98c,roughness:.55,metalness:.05}));
  BATM.castShadow=true;scene.add(BATM);BATK=K;BATA=A;
})();

// Hitting: the ball Theia tracked (segment "ball0"). Shown on the frames it was seen,
// with the path it took drawn behind it (gaps in tracking are left as gaps).
var BALLM=null,BALLP=null;
if(HIT)(function(){
  var bi=-1;(C3D.labels||[]).forEach(function(l,i){if(String(l).replace(/_4X4/i,'').toLowerCase()==='ball0')bi=i});
  if(bi<0||bi>=NS)return;
  var ps=C3D.positions,B=new Float32Array(FC*3).fill(NaN),seen=0,seg=[],f;
  for(f=0;f<FC;f++){var pi=(f*NS+bi)*3,x=ps[pi],y=ps[pi+1],z=ps[pi+2];
    if(!isFinite(x+y+z)||Math.abs(x)+Math.abs(y)+Math.abs(z)===0)continue;
    B[f*3]=x;B[f*3+1]=z;B[f*3+2]=-y;seen++;
    if(f>0&&isFinite(B[(f-1)*3]))seg.push(B[(f-1)*3],B[(f-1)*3+1],B[(f-1)*3+2],x,z,-y)}
  if(seen<3)return;
  BALLM=new THREE.Mesh(new THREE.SphereGeometry(.0366,20,14),new THREE.MeshStandardMaterial({color:0xffffff,roughness:.6}));
  BALLM.castShadow=true;BALLM.visible=false;scene.add(BALLM);BALLP=B;
  if(seg.length){var g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.BufferAttribute(new Float32Array(seg),3));
    scene.add(new THREE.LineSegments(g,new THREE.LineBasicMaterial({color:0xffffff,transparent:true,opacity:.35})))}
})();

// COM dot + trail
var comDot=new THREE.Mesh(new THREE.SphereGeometry(.035,20,14),new THREE.MeshBasicMaterial({color:ACCI}));scene.add(comDot);
var comShadow=new THREE.Mesh(new THREE.RingGeometry(.03,.05,32),new THREE.MeshBasicMaterial({color:ACCI,transparent:true,opacity:.6,side:THREE.DoubleSide}));comShadow.rotation.x=-PI/2;scene.add(comShadow);
var TRAIL=new Float32Array(FC*3);for(var f3=0;f3<FC;f3++){TRAIL[f3*3]=COM[f3*3];TRAIL[f3*3+1]=COM[f3*3+2];TRAIL[f3*3+2]=-COM[f3*3+1]}
var trailGeo=new THREE.BufferGeometry();trailGeo.setAttribute('position',new THREE.BufferAttribute(TRAIL,3));
var trail=new THREE.Line(trailGeo,new THREE.LineBasicMaterial({color:ACCI,transparent:true,opacity:.75}));scene.add(trail);
var gTrail=new THREE.BufferGeometry();var GT=new Float32Array(FC*3);for(var f4=0;f4<FC;f4++){GT[f4*3]=TRAIL[f4*3];GT[f4*3+1]=.004;GT[f4*3+2]=TRAIL[f4*3+2]}
gTrail.setAttribute('position',new THREE.BufferAttribute(GT,3));var gtl=new THREE.Line(gTrail,new THREE.LineBasicMaterial({color:ACCI,transparent:true,opacity:.25}));scene.add(gtl);

var tmpV=new THREE.Vector3(),pelvisTarget=new THREE.Vector3(),UPV=new THREE.Vector3(0,1,0);
var PELVIS_I=RENDERABLE.indexOf('pelvis');
function applyFrame(f){f=clampF(Math.round(f));
  for(var i=0;i<NR;i++){var o=f*NR+i,n=RENDERABLE[i];joints[n].position.set(TP[o*3],TP[o*3+1],TP[o*3+2]);segGroups[n].position.copy(joints[n].position);segGroups[n].quaternion.set(TQ[o*4],TQ[o*4+1],TQ[o*4+2],TQ[o*4+3])}
  for(var b=0;b<BONES.length;b++){var bo=boneObjs[BONES[b][0]+'-'+BONES[b][1]],pj=joints[BONES[b][0]].position,cj=joints[BONES[b][1]].position;
    bo.position.lerpVectors(pj,cj,.5);tmpV.subVectors(cj,pj);var l=tmpV.length();if(l<.001)continue;bo.scale.set(1,l/2,1);bo.quaternion.setFromUnitVectors(UPV,tmpV.normalize())}
  if(BALLM){var lk=f*3;if(isFinite(BALLP[lk])){BALLM.visible=true;BALLM.position.set(BALLP[lk],BALLP[lk+1],BALLP[lk+2])}else BALLM.visible=false}
  if(BATM){var bk=f*3;if(isFinite(BATK[bk])&&(BATA[bk]||BATA[bk+1]||BATA[bk+2])){BATM.visible=true;BATM.position.set(BATK[bk],BATK[bk+2],-BATK[bk+1]);BATM.quaternion.setFromUnitVectors(UPV,tmpV.set(BATA[bk],BATA[bk+2],-BATA[bk+1]).normalize())}else BATM.visible=false}
  comDot.position.set(TRAIL[f*3],TRAIL[f*3+1],TRAIL[f*3+2]);comShadow.position.set(TRAIL[f*3],.006,TRAIL[f*3+2]);
  trailGeo.setDrawRange(0,f+1);gTrail.setDrawRange(0,f+1);
  var pi=f*NR+PELVIS_I;pelvisTarget.set(TP[pi*3],1,TP[pi*3+2]);
}

// camera presets
var pA,pB;
if(HIT){var fpF=EV?EV.fp:Math.round(FC/2);pA=P(fpF,SEGI[RH?'r_foot':'l_foot']);pB=P(fpF,SEGI[RH?'l_foot':'r_foot'])} // rear → lead foot at FP = toward pitcher
else{pA=P(EV?EV.pkh:0,SEGI.pelvis);pB=P(EV?EV.br:FC-1,SEGI.pelvis)} // pelvis travel PKH→BR = toward home
var dir=new THREE.Vector3(pB[0]-pA[0],0,-(pB[1]-pA[1]));if(dir.lengthSq()<1e-8)dir.set(1,0,0);dir.normalize();
var chest=new THREE.Vector3().crossVectors(dir,UPV).multiplyScalar(RH?1:-1);
var CAMS=HIT?{side:function(){return chest.clone().multiplyScalar(3.4).setY(.35)},
  front:function(){return dir.clone().multiplyScalar(3.6).setY(.3)},
  top:function(){return dir.clone().multiplyScalar(.01).setY(4.2)},
  catcher:function(){return dir.clone().multiplyScalar(-3.4).setY(.45)}}
 :{side:function(){return chest.clone().multiplyScalar(3.4).setY(.35)},
  front:function(){return dir.clone().multiplyScalar(2.4).add(chest.clone().multiplyScalar(2.0)).setY(.45)},
  top:function(){return dir.clone().multiplyScalar(.01).setY(4.2)},
  catcher:function(){return dir.clone().multiplyScalar(3.6).setY(.25)}};
var camOff=CAMS.side(), tweenTo=null;
function setCam(k){tweenTo={off:CAMS[k](),t:0,from:camera.position.clone().sub(controls.target)};
  [].forEach.call($('cams').children,function(b){b.classList.toggle('on',b.dataset.c===k)})}
$('cams').addEventListener('click',function(e){var b=e.target.closest('button');if(b)setCam(b.dataset.c)});

// ════════════════ Playback (video = master clock) ════════════════
var vid=$('vid'); var VREADY=false;
var frame=0,PLAYING=true,SPEED=.25,last=performance.now();
if(CFG.videoUrl){
  // WKWebView doesn't buffer frames until play() is called, so loadeddata may never fire on its own:
  // treat metadata as ready and let play()/seek pull the data.
  var onReady=function(){if(VREADY)return;VREADY=true;vid.playbackRate=SPEED;if(frame>1)seekVideo();if(PLAYING&&ACTIVE)vid.play().catch(function(){});else seekVideo()};
  vid.addEventListener('loadedmetadata',onReady);vid.addEventListener('loadeddata',onReady);
  vid.src=CFG.videoUrl;
}
// camera angles: every camera filmed the same frames, so swapping the source keeps the playhead
var VURL=CFG.videoUrl, CAMSV=CFG.videoUrl?(CFG.cameras||[]):[];
if(CAMSV.length>1){
  var camOn=0;CAMSV.forEach(function(c,i){if(c.index===CFG.defaultCamera)camOn=i});
  $('camsel').innerHTML=CAMSV.map(function(c,i){return '<button class="chip'+(i===camOn?' on':'')+'" data-i="'+i+'">Cam '+c.index+'</button>'}).join('');
  $('camtag').textContent='CAM '+CAMSV[camOn].index;$('camtag').classList.remove('hidden');
  $('camsel').addEventListener('click',function(e){var b=e.target.closest('button');if(!b||b.classList.contains('on'))return;var c=CAMSV[+b.dataset.i];if(!c)return;
    [].forEach.call(this.children,function(x){x.classList.toggle('on',x===b)});$('camtag').textContent='CAM '+c.index;
    VURL=c.url;VREADY=false;vid.src=c.url;vid.load()});
}
$('pip').addEventListener('click',function(){if(!stage.classList.contains('split')&&!stage.classList.contains('vonly'))$('pip').classList.toggle('big')});
$('pip').addEventListener('transitionend',resize); // pip animates width/height; re-measure once it settles (split height = 2 × pip)
$('vmodes').addEventListener('click',function(e){var b=e.target.closest('button');if(!b||b.id==='xbtn')return;[].forEach.call(this.children,function(c){c.classList.toggle('on',c===b)});stage.classList.remove('split','vonly');$('pip').classList.remove('big');if(b.dataset.m)stage.classList.add(b.dataset.m);$('camrow').classList.toggle('hidden',!b.dataset.m||CAMSV.length<2);requestAnimationFrame(resize)});
function setPlaying(p){PLAYING=p;$('playb').textContent=p?'❚❚':'▶';if(VREADY){if(p&&ACTIVE){vid.playbackRate=SPEED;vid.play().catch(function(){})}else{vid.pause();if(!p)seekVideo()}}}
function seekVideo(){if(VREADY&&isFinite(vid.duration))vid.currentTime=Math.max(0,Math.min(vid.duration-1e-3,(Math.round(frame)+.5)/FR))}
$('playb').onclick=function(){setPlaying(!PLAYING)};
$('stepb').onclick=function(){setPlaying(false);frame=Math.max(0,Math.round(frame)-1);seekVideo()};
$('stepf').onclick=function(){setPlaying(false);frame=Math.min(FC-1,Math.round(frame)+1);seekVideo()};
$('speeds').addEventListener('click',function(e){var b=e.target.closest('button');if(!b)return;SPEED=+b.dataset.s;vid.playbackRate=SPEED;[].forEach.call($('speeds').children,function(x){x.classList.toggle('on',x===b)})});

// scrubber + event ticks
var EVL=HIT?[['LOAD','load'],['FP','fp'],['FM','fm'],['PEAK ROT','peakRot']]:[['PKH','pkh'],['FP','fp'],['MER','mer'],['BR','br']];
if(EV){
  $('ticks').innerHTML=EVL.map(function(e){var x=EV[e[1]]/(FC-1)*100;var tr=HIT
      ?(e[0]==='FP'?'transform:translateX(calc(-100% - 2px))':e[0]==='FM'?'transform:translateX(2px)':e[0]==='PEAK ROT'?'transform:translateX(-50%);top:33px':'')
      :(e[0]==='FP'?'transform:translateX(calc(-100% - 2px))':e[0]==='MER'?'transform:translateX(2px)':e[0]==='BR'?'transform:translateX(2px);top:33px':'');
    return '<div class="tick" style="left:'+x+'%"></div><div class="tl" style="left:'+x+'%;'+tr+'">'+e[0]+'</div>'}).join('');
}
function jumpTo(k){if(!EV)return;var kk=null;EVK.forEach(function(x){if(x.toLowerCase()===String(k).toLowerCase())kk=x});
  if(!kk){var alias={release:'br',ball_release:'br',footplant:'fp',foot_plant:'fp',max_er:'mer',peak_knee:'pkh',peak_rot:'peakRot',peakrot:'peakRot',first_move:'fm'};kk=alias[String(k).toLowerCase()]||null}
  if(kk==null||EV[kk]==null)return;setPlaying(false);frame=EV[kk];seekVideo()}
(function(){var el=$('scrub'),drag=false;function at(e){var r=el.getBoundingClientRect();frame=Math.max(0,Math.min(1,(e.clientX-r.left)/r.width))*(FC-1);seekVideo()}
  el.addEventListener('pointerdown',function(e){drag=true;try{el.setPointerCapture(e.pointerId)}catch(_){}setPlaying(false);at(e)});
  el.addEventListener('pointermove',function(e){if(drag)at(e)});
  el.addEventListener('pointerup',function(){drag=false});el.addEventListener('pointercancel',function(){drag=false})})();
function phaseOf(f){if(!EV)return '';return HIT
  ?(f<EV.load?'SET-UP':f<EV.fp?'STRIDE':f<EV.fm?'LANDING':f<EV.peakRot?'ROTATION':'SWING / FINISH')
  :(f<EV.pkh?'WINDUP':f<EV.fp?'STRIDE':f<EV.mer?'ARM COCKING':f<EV.br?'ACCELERATION':'FOLLOW-THROUGH')}
var lastUI=-1;
function updateUI(){var f=Math.round(frame);if(f===lastUI)return;lastUI=f;var t=f/FR;
  var pct=FC>1?f/(FC-1)*100:0;$('fill').style.width=pct+'%';$('knob').style.left=pct+'%';
  var ph=phaseOf(f);$('phase').firstChild.nodeValue=ph;$('phasefr').textContent='f '+f+' · '+t.toFixed(3)+'s';
}
function resize(){var sp=stage.classList.contains('split'),off=sp?$('pip').offsetHeight:0;stage.style.height=sp?(off*2)+'px':'';renderer.domElement.style.marginTop=off+'px';var w=stage.clientWidth,h=stage.clientHeight-off;if(!w||!h)return;camera.aspect=w/h;camera.updateProjectionMatrix();renderer.setSize(w,h);reportHeight()}
window.addEventListener('resize',resize);

// ════════════════ Video export (on-device) ════════════════
// Plays the clip once on a separate CORS-enabled <video> (the on-screen one stays
// untainted), drives the 3D from it, composites camera + skeleton + ASP watermark
// onto a 1080×1920 canvas and records it with MediaRecorder. The file goes to RN
// in base64 chunks; RN saves it and opens the share sheet. Nothing leaves the phone.
var XP=null, XW=1080, XH=1920;
var LOGO=new Image(); LOGO.crossOrigin='anonymous'; LOGO.src='asp-logo.png';
if(!CFG.videoUrl||typeof MediaRecorder==='undefined'||!HTMLCanvasElement.prototype.captureStream)$('xbtn').classList.add('hidden');
function xpill(ctx,t,x,y){ctx.font='800 24px -apple-system,system-ui,sans-serif';var w=ctx.measureText(t).width+32;ctx.fillStyle='rgba(0,0,0,.55)';ctx.strokeStyle='rgba(255,255,255,.18)';ctx.lineWidth=2;ctx.beginPath();if(ctx.roundRect)ctx.roundRect(x,y,w,44,22);else ctx.rect(x,y,w,44);ctx.fill();ctx.stroke();ctx.fillStyle='#fff';ctx.textBaseline='middle';ctx.fillText(t,x+16,y+23)}
function exportStart(){
  if(XP||!FC)return;
  var ev=document.createElement('video');ev.crossOrigin='anonymous';ev.muted=true;ev.playsInline=true;ev.setAttribute('playsinline','');ev.preload='auto';
  var cv=document.createElement('canvas');cv.width=XW;cv.height=XH;var ctx=cv.getContext('2d');
  XP={ev:ev,cv:cv,ctx:ctx,rec:null,chunks:[],cancelled:false,started:false,vh:0};
  setPlaying(false);
  $('xover').classList.remove('hidden');$('xt').innerHTML='Preparing video…';$('xfill').style.width='0%';
  ev.addEventListener('error',function(){exportFail('Couldn’t load the video for export.')});
  ev.addEventListener('loadedmetadata',function(){
    if(!XP||XP.ev!==ev)return;
    XP.vh=Math.round(XW*(ev.videoHeight||9)/(ev.videoWidth||16));
    renderer.setPixelRatio(1);renderer.setSize(XW,XH-XP.vh,false);camera.aspect=XW/(XH-XP.vh);camera.updateProjectionMatrix();
    var mime=['video/mp4','video/webm'].filter(function(m){return MediaRecorder.isTypeSupported&&MediaRecorder.isTypeSupported(m)})[0]||'';
    var rec;try{rec=new MediaRecorder(cv.captureStream(30),mime?{mimeType:mime,videoBitsPerSecond:8e6}:{})}catch(e){exportFail('Recording isn’t supported on this device.');return}
    XP.rec=rec;rec.ondataavailable=function(e){if(e.data&&e.data.size)XP&&XP.chunks.push(e.data)};
    rec.onstop=exportFinish;
    ev.currentTime=0;ev.playbackRate=SPEED;
    ev.play().then(function(){if(!XP)return;XP.started=true;rec.start(500)}).catch(function(){exportFail('Couldn’t play the video for export.')});
  });
  ev.src=VURL;
}
function exportStep(){
  var x=XP;if(!x||!x.started)return;var ev=x.ev,ctx=x.ctx;
  frame=Math.min(FC-1,ev.currentTime*FR);
  applyFrame(frame);controls.target.copy(pelvisTarget);controls.update();renderer.render(scene,camera);
  ctx.fillStyle='#000';ctx.fillRect(0,0,XW,XH);
  try{ctx.drawImage(ev,0,0,XW,x.vh)}catch(e){}
  ctx.drawImage(renderer.domElement,0,x.vh,XW,XH-x.vh);
  ctx.fillStyle='rgba(255,255,255,.18)';ctx.fillRect(0,x.vh,XW,2);
  xpill(ctx,'VIDEO',24,24);xpill(ctx,'3D MOTION CAPTURE',24,x.vh+24);
  ctx.globalAlpha=.85;var lx=XW-24-64-14,ly=XH-24-64;
  ctx.font='900 26px -apple-system,system-ui,sans-serif';var tw=ctx.measureText('ASP BOOST').width;
  if(LOGO.complete&&LOGO.naturalWidth)ctx.drawImage(LOGO,lx-tw,ly,64,64);
  ctx.fillStyle='#fff';ctx.textBaseline='middle';ctx.fillText('ASP BOOST',lx-tw+64+14,ly+33);ctx.globalAlpha=1;
  var pct=Math.round(frame/(FC-1)*100);$('xt').innerHTML='Recording video… <b>'+pct+'%</b>';$('xfill').style.width=pct+'%';
  if(ev.ended||frame>=FC-1.5){x.started=false;ev.pause();if(x.rec&&x.rec.state!=='inactive')x.rec.stop()}
}
function exportCleanup(){var x=XP;XP=null;if(x){try{x.ev.pause();x.ev.removeAttribute('src');x.ev.load()}catch(e){}}
  $('xover').classList.add('hidden');renderer.setPixelRatio(Math.min(window.devicePixelRatio,2));resize();frame=0;seekVideo()}
function exportFail(m){post({type:'exportError',message:m});exportCleanup()}
function exportFinish(){
  var x=XP;if(!x)return;
  if(x.cancelled||!x.chunks.length){if(!x.cancelled)post({type:'exportError',message:'The recording came out empty.'});exportCleanup();return}
  $('xt').innerHTML='Saving video…';
  var type=x.rec.mimeType||'video/mp4',blob=new Blob(x.chunks,{type:type}),fr=new FileReader();
  fr.onload=function(){var b64=String(fr.result).split(',')[1]||'',CH=524288,n=Math.ceil(b64.length/CH);
    for(var i=0;i<n;i++)post({type:'exportChunk',i:i,n:n,data:b64.slice(i*CH,(i+1)*CH)});
    post({type:'exportDone',mime:type});exportCleanup()};
  fr.onerror=function(){exportFail('Couldn’t save the recording.')};
  fr.readAsDataURL(blob);
}
$('xbtn').addEventListener('click',function(e){e.stopPropagation();exportStart()});
$('xcancel').addEventListener('click',function(){if(!XP)return;XP.cancelled=true;XP.started=false;if(XP.rec&&XP.rec.state!=='inactive')XP.rec.stop();else exportCleanup()});

API.setActive=function(a){if(!a)unlock();if(!VREADY)return;if(a&&PLAYING){vid.playbackRate=SPEED;vid.play().catch(function(){})}else vid.pause();if(a)requestAnimationFrame(resize)};
API.jumpTo=jumpTo;
if(API.pendingJump){jumpTo(API.pendingJump);API.pendingJump=null}

// init camera — start at frame 0
applyFrame(0);
controls.target.copy(pelvisTarget);
camera.position.copy(pelvisTarget).add(camOff);
resize();
updateUI();
post({type:'ready',frameCount:FC,frameRate:FR});
var prevT=new THREE.Vector3().copy(controls.target);
function tick(now){requestAnimationFrame(tick);var dt=Math.min(.1,(now-last)/1000);last=now;
  if(XP){exportStep();return}
  if(!ACTIVE)return;
  if(PLAYING){
    if(VREADY&&(!vid.paused||vid.ended)){frame=vid.currentTime*FR; if(vid.ended||frame>=FC-1){vid.currentTime=0;frame=0;vid.play().catch(function(){})}}
    else if(!VREADY||!CFG.videoUrl){frame+=dt*FR*SPEED;if(frame>FC-1)frame=0}
  }
  applyFrame(frame);
  prevT.copy(controls.target);controls.target.lerp(pelvisTarget,.1);camera.position.add(tmpV.subVectors(controls.target,prevT));
  key.position.set(controls.target.x,8,controls.target.z);key.target.position.set(controls.target.x,0,controls.target.z);
  if(tweenTo){tweenTo.t=Math.min(1,tweenTo.t+dt*2.2);var e=1-Math.pow(1-tweenTo.t,3);camera.position.copy(controls.target).add(tweenTo.from.clone().lerp(tweenTo.off,e));if(tweenTo.t>=1)tweenTo=null}
  controls.update();
  renderer.render(scene,camera);
  updateUI();
}
requestAnimationFrame(tick);
}
</script>
</body>
</html>`;
