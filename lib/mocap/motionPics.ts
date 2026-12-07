/**
 * The picture sections under the Motion stage (spliced into motionStageHtml.ts).
 *
 * Port of the approved mocks docs/mockups/ios-mocap-takes-angles.html (hitting)
 * and ios-mocap-takes-angles-pitching.html (pitching): one picture and one
 * sentence per idea instead of a grid of live numbers.
 *
 * Pitching draws from the pitch's stored metrics, curves and event times.
 * Hitting draws from the server's bat-and-ball summary, which RN fetches and
 * hands over with window.__setContact(json | null). Tier words for the
 * pitching key positions arrive with window.__setTiers({ key: {label, color} }).
 *
 * Runs before the C3D loads and needs none of it. Globals it uses from the
 * page: CFG, $, lock, THREE.
 */

export const PICS_CSS = String.raw`
.pic{display:block;width:100%}
.g3{position:relative;height:260px;margin:0 -16px;touch-action:pan-y;cursor:grab}.g3 canvas{display:block}
.lead{display:flex;gap:16px;align-items:center;margin-top:14px}
.lead .big{flex:none;min-width:76px;font-size:40px;font-weight:800;letter-spacing:-1.6px;line-height:1;font-variant-numeric:tabular-nums}
.lead .big small{font-size:13px;color:var(--mute);font-weight:700;letter-spacing:0}
.lead p{font-size:13px;color:var(--day);line-height:1.5}
.legend{display:flex;gap:12px;flex-wrap:wrap;margin-top:12px}
.legend span{display:flex;align-items:center;gap:5px;font-size:10px;font-weight:800;letter-spacing:1px;color:var(--mute)}
.legend i{width:8px;height:8px;border-radius:4px;display:block}
.meter{position:relative}
.meter .mk{position:relative;height:20px;font-size:8.5px;font-weight:800;letter-spacing:1.1px;color:#9ca3af}.meter .mk span{position:absolute;transform:translateX(-100%);white-space:nowrap;padding-right:1px}
.meter .mt{position:relative;height:10px;border-radius:5px;background:#141b24}
.meter .mt i{position:absolute;left:0;top:0;bottom:0;border-radius:5px;background:var(--acc)}
.meter .mt b{position:absolute;top:-4px;width:2px;height:18px;margin-left:-1px;border-radius:1px;background:rgba(255,255,255,.7)}
.meter .ml{position:relative;display:flex;justify-content:space-between;margin-top:9px;font-size:8.5px;font-weight:800;letter-spacing:1.1px;color:var(--mute)}
.cmp .r{display:flex;align-items:center;gap:10px;margin:6px 0}
.cmp .nm{width:78px;font-size:12px;font-weight:700;color:var(--day)}
.cmp .bar{flex:1;height:10px;border-radius:5px;background:#0c1016;overflow:hidden}.cmp .bar i{display:block;height:100%;border-radius:5px}
.cmp .val{width:48px;text-align:right;font-size:12.5px;font-weight:800;font-variant-numeric:tabular-nums}
.kp{display:grid;grid-template-columns:repeat(3,1fr);gap:10px}
.kp button{background:none;border:0;padding:0;text-align:left;color:#fff;font-family:inherit;cursor:pointer;min-width:0}
.kp canvas{display:block;width:100%;aspect-ratio:3/4;background:var(--card);border-radius:10px;border:1px solid var(--hair)}
.kp .l{font-size:10px;font-weight:800;letter-spacing:1.3px;color:var(--mute);text-transform:uppercase;margin-top:9px;white-space:nowrap}
.kp .v{font-size:24px;font-weight:800;letter-spacing:-.5px;line-height:1.05;margin-top:3px;font-variant-numeric:tabular-nums}
.kp .m{font-size:10.5px;font-weight:600;color:var(--mute);margin-top:3px;white-space:nowrap}
.kp .z{font-size:10.5px;font-weight:800;margin-top:2px;min-height:13px}
.bb{display:grid;grid-template-columns:repeat(4,1fr);border:1px solid var(--hair);border-radius:16px;background:var(--card)}
.bb div{padding:13px 2px 12px;text-align:center;border-left:1px solid var(--hair);min-width:0}.bb div:first-child{border-left:0}
.bb label,.bb2 label{display:block;font-size:9px;font-weight:800;letter-spacing:1.1px;color:var(--mute);white-space:nowrap}
.bb b{display:block;font-size:23px;font-weight:800;letter-spacing:-.8px;margin-top:6px;line-height:1.05;font-variant-numeric:tabular-nums;white-space:nowrap}
.bb b small,.bb2 b small{font-size:10.5px;color:var(--mute);font-weight:700;letter-spacing:0;margin-left:1px}
.bb2{display:grid;grid-template-columns:repeat(3,1fr);margin-top:12px}.bb2 div{text-align:center;min-width:0}
.bb2 b{display:block;font-size:15px;font-weight:800;margin-top:4px;font-variant-numeric:tabular-nums}
.pip .tag{position:absolute;left:6px;bottom:5px;font-size:9px;font-weight:800;letter-spacing:1px;color:rgba(255,255,255,.8);text-shadow:0 1px 2px #000}
`;

export const PICS_JS = String.raw`
(function(){
var W=358, MUTE='#6b7280', box=$('pics'), PHIT=CFG.mode==='hitting';
function ok(v){return typeof v==='number'&&isFinite(v)}
function n0(v){return Math.round(v).toLocaleString('en-US')}
function n1(v){return (Math.round(v*10)/10).toFixed(1)}
function f1(v){return v.toFixed(1)}
function T(x,y,s,anchor,fill){return '<text x="'+f1(x)+'" y="'+f1(y)+'" text-anchor="'+(anchor||'start')+'" fill="'+(fill||MUTE)+'" font-size="8.5" font-weight="800" letter-spacing="1.1">'+s.toUpperCase()+'</text>'}
function lead(big,unit,text,color){return '<div class="lead"><div class="big" style="color:'+(color||'#fff')+'">'+big+'<small>'+unit+'</small></div><p>'+text+'</p></div>'}
function sec(title,note,body){return '<div class="section"><div class="hairline"></div><div class="ebrow"><span class="eyebrow">'+title+'</span><span class="enote">'+note+'</span></div>'+body+'</div>'}
function show(parts){box.innerHTML=parts.join('');var f=box.firstChild;if(f){f.style.paddingTop='22px'}}

// ════════════════ Pitching ════════════════
function pitching(){
  var SM=CFG.scalarMetrics||{}, ET=CFG.eventTimes||{}, CUR=CFG.curves||{}, A='var(--acc)', AH=CFG.accent||'#a78bfa', out=[];
  var hasEv=['pkh','fp','mer','br'].every(function(k){return ok(ET[k])});

  // 1 · key positions — a still from the video at each event, with the one number that matters there
  var KP=[['fp','Foot plant','hipShoulderSep','Hip-shoulder sep'],['mer','Max layback','layback','Shoulder rotation'],['br','Release','torsoRotationBR','Chest to target']]
    .filter(function(k){return ok(SM[k[2]])});
  if(CFG.videoUrl&&hasEv&&KP.length){
    out.push(sec('Key positions','tap to jump','<div class="kp" id="kp">'+KP.map(function(k){
      return '<button data-e="'+k[0]+'"><canvas width="240" height="320"></canvas><div class="l">'+k[1]+'</div><div class="v">'+Math.round(SM[k[2]])+'°</div><div class="m">'+k[3]+'</div><div class="z" data-k="'+k[2]+'"></div></button>'}).join('')+'</div>'));
  }

  // 2 · hip-shoulder separation, seen from above
  var sep=SM.hipShoulderSep;
  if(ok(sep)){
    var cx=62,cy=62,sh=12,hp=sh+Math.max(-40,Math.min(75,sep)),R=58;
    var cap=function(deg,rx,ry,fill,st){return '<rect x="'+(cx-rx)+'" y="'+(cy-ry)+'" width="'+2*rx+'" height="'+2*ry+'" rx="'+ry+'" transform="rotate('+f1(-deg)+' '+cx+' '+cy+')" fill="'+fill+'" stroke="'+st+'" stroke-width="1.2"/>'};
    var pt=function(deg){var a=deg*Math.PI/180;return [cx+R*Math.cos(a),cy-R*Math.sin(a)]};
    var a1=pt(Math.min(sh,hp)),a2=pt(Math.max(sh,hp));
    var txt=sep>=0
      ?'At foot plant your hips had turned '+Math.round(sep)+'° ahead of your shoulders. More separation stores more stretch for the throw.'
      :'At foot plant your shoulders had turned '+Math.round(-sep)+'° ahead of your hips. The hips should lead to store stretch for the throw.';
    out.push(sec('Hip-shoulder separation','from above · foot plant','<div class="lead" style="margin-top:0"><svg viewBox="0 0 128 124" width="128" style="flex:none">'+
      '<path d="M'+cx+' '+cy+'L'+f1(a1[0])+' '+f1(a1[1])+'A'+R+' '+R+' 0 0 0 '+f1(a2[0])+' '+f1(a2[1])+'Z" fill="'+AH+'" fill-opacity=".28"/>'+
      '<path d="M'+f1(a1[0])+' '+f1(a1[1])+'A'+R+' '+R+' 0 0 0 '+f1(a2[0])+' '+f1(a2[1])+'" fill="none" stroke="'+AH+'" stroke-width="1.6" stroke-linecap="round"/>'+
      cap(sh,50,12,'#1d232b','#9ca3af')+cap(hp,33,11,'#2c2547',AH)+
      '<circle cx="'+cx+'" cy="'+cy+'" r="10.5" fill="#0c1016" stroke="#d7e0ea" stroke-width="1.2"/></svg>'+
      '<div style="min-width:0"><div class="big">'+Math.round(sep)+'<small>°</small></div><div class="legend" style="margin-top:8px"><span><i style="background:'+AH+'"></i>HIPS</span><span><i style="background:#9ca3af"></i>SHOULDERS</span></div>'+
      '<p style="margin-top:10px">'+txt+'</p></div></div>'));
  }

  // 3 · sequence — when each segment's rotation peaks
  var tOfIdx=function(i){return i<150?ET.pkh+(i-50)/100*(ET.fp-ET.pkh):ET.fp+(i-150)/100*(ET.br-ET.fp)};
  var peakT=function(key){var a=CUR[key];if(!a||!a.length||!hasEv)return null;var m=-1,mi=-1;for(var i=100;i<a.length;i++){var v=a[i];if(v!=null&&Math.abs(v)>m){m=Math.abs(v);mi=i}}return mi<0?null:tOfIdx(mi)*1000};
  var SEG=[['Pelvis','pelvisRotVelo','#22D3EE','hips'],['Trunk','trunkRotVelo','#a78bfa','trunk'],['Arm','shoulderRotVelo','#fb923c','arm']]
    .map(function(s){return {n:s[0],v:SM[s[1]],c:s[2],w:s[3],t:peakT(s[1])}});
  if(SEG.every(function(s){return ok(s.v)&&s.t!=null})){
    var SH=132,base=96,vmax=Math.max.apply(null,SEG.map(function(s){return Math.abs(s.v)}));
    var byT=SEG.slice().sort(function(a,b){return a.t-b.t}), span=byT[2].t-byT[0].t, sc=span>0?Math.min(3.1,190/span):0, prev=-1e9;
    byT.forEach(function(s){var x=70+(s.t-byT[0].t)*sc;if(x<prev+62)x=prev+62;s.x=x;prev=x});
    var curves='';
    SEG.forEach(function(s){var h=78*Math.sqrt(Math.abs(s.v)/vmax),sg=26,pts=[];
      for(var d=-78;d<=78;d+=3)pts.push([s.x+d,base-h*Math.exp(-(d*d)/(2*sg*sg))]);
      var dp='M'+pts.map(function(p){return f1(p[0])+' '+f1(p[1])}).join('L');
      curves+='<path d="'+dp+'L'+f1(pts[pts.length-1][0])+' '+base+'L'+f1(pts[0][0])+' '+base+'Z" fill="'+s.c+'" fill-opacity=".10"/><path d="'+dp+'" fill="none" stroke="'+s.c+'" stroke-width="2" stroke-linecap="round"/>'+
        '<line x1="'+f1(s.x)+'" x2="'+f1(s.x)+'" y1="'+f1(base-h)+'" y2="'+base+'" stroke="'+s.c+'" stroke-opacity=".5" stroke-dasharray="2 3"/><circle cx="'+f1(s.x)+'" cy="'+f1(base-h)+'" r="4" fill="'+s.c+'" stroke="#000" stroke-width="1.5"/>'+
        '<text x="'+f1(s.x)+'" y="'+(base+15)+'" text-anchor="middle" fill="#fff" font-size="11.5" font-weight="800">'+s.n+'</text><text x="'+f1(s.x)+'" y="'+(base+29)+'" text-anchor="middle" fill="'+MUTE+'" font-size="9.5" font-weight="700">'+n0(Math.abs(s.v))+'°/s</text>'});
    var inOrder=SEG[0].t<=SEG[1].t&&SEG[1].t<=SEG[2].t, faster=Math.abs(SEG[0].v)<Math.abs(SEG[1].v)&&Math.abs(SEG[1].v)<Math.abs(SEG[2].v);
    var stx=inOrder
      ?'Hips peak first, the trunk '+Math.round(SEG[1].t-SEG[0].t)+' ms later, the arm '+Math.round(SEG[2].t-SEG[1].t)+' ms after that.'+(faster?' Each one is faster than the last.':'')
      :'Your '+byT[0].w+' peaked first, then your '+byT[1].w+', then your '+byT[2].w+'. The best throws go hips, then trunk, then arm.';
    out.push(sec('Sequence','rotation speed over time','<svg class="pic" viewBox="0 0 '+W+' '+SH+'"><line x1="8" x2="'+(W-8)+'" y1="'+base+'" y2="'+base+'" stroke="rgba(255,255,255,.12)"/>'+curves+'</svg>'+
      '<div class="lead"><div class="big" style="color:'+(inOrder?'#34d399':'#fbbf24')+';font-size:22px;letter-spacing:-.4px;line-height:1.1">'+(inOrder?'In<br>order':'Out of<br>order')+'</div><p>'+stx+'</p></div>'));
  }

  // 4 · stride, from the side
  var st=SM.strideLength;
  if(ok(st)&&st>0){
    var STH=110,rub=58,HT=262,land=rub+HT*Math.min(100,st)/100,ys=function(x){return 34+Math.max(0,x-74)*.085};
    out.push(sec('Stride','from the side','<svg class="pic" viewBox="0 0 '+W+' '+STH+'">'+
      '<path d="M0 '+(ys(0)+6)+' Q30 34 44 34 L74 34 L'+W+' '+f1(ys(W))+' L'+W+' 66 L0 66Z" fill="#0c1016"/><path d="M0 '+(ys(0)+6)+' Q30 34 44 34 L74 34 L'+W+' '+f1(ys(W))+'" fill="none" stroke="rgba(255,255,255,.16)"/>'+
      '<rect x="'+(rub-14)+'" y="30.5" width="14" height="4" rx="1.5" fill="#fff"/>'+
      '<path d="M'+rub+' 31 Q'+f1((rub+land)/2)+' 4 '+f1(land)+' '+f1(ys(land)-2)+'" fill="none" stroke="'+AH+'" stroke-width="1.6" stroke-dasharray="2 5" stroke-linecap="round"/>'+
      '<ellipse cx="'+f1(land)+'" cy="'+f1(ys(land)-1.5)+'" rx="11" ry="3.6" fill="'+AH+'"/>'+
      '<line x1="'+rub+'" x2="'+(rub+HT)+'" y1="88" y2="88" stroke="#1b2430" stroke-width="4" stroke-linecap="round"/><line x1="'+rub+'" x2="'+f1(land)+'" y1="88" y2="88" stroke="'+AH+'" stroke-width="4" stroke-linecap="round"/>'+
      '<line x1="'+f1(rub+HT*.8)+'" x2="'+f1(rub+HT*.8)+'" y1="81" y2="95" stroke="#fff" stroke-opacity=".6" stroke-width="2" stroke-linecap="round"/>'+
      T(rub,107,'rubber','middle')+T(rub+HT*.8,76,'elite 80%','middle','#9ca3af')+T(rub+HT,107,'your height','end')+'</svg>'+
      lead(Math.round(st),'%','Your stride was '+Math.round(st)+'% of your height. A longer stride lets you release the ball closer to the plate.')));
  }
  if(!out.length)out.push(sec(CFG.videoUrl?'Video and 3D only':'3D only','','<p class="note">This throw hasn’t been broken down into numbers yet, so there are no pictures for it.</p>'));
  show(out);

  var kp=$('kp');
  if(kp){
    kp.addEventListener('click',function(e){var b=e.target.closest('button');if(b&&window.__jumpTo)window.__jumpTo(b.dataset.e)});
    // Stills: a second, hidden <video> seeks to each event and is drawn into the card's canvas.
    try{
      var v2=document.createElement('video');v2.muted=true;v2.playsInline=true;v2.setAttribute('playsinline','');v2.preload='auto';
      var bs=[].slice.call(kp.querySelectorAll('button')),n=0,primed=false;
      var done=function(){try{v2.pause();v2.removeAttribute('src');v2.load()}catch(e){}};
      var next=function(){if(n>=bs.length){done();return}v2.currentTime=Math.max(0,ET[bs[n].dataset.e])};
      v2.addEventListener('seeked',function(){if(n>=bs.length)return;requestAnimationFrame(function(){
        var cv=bs[n].querySelector('canvas'),g=cv.getContext('2d'),vw=v2.videoWidth,vh=v2.videoHeight;
        if(vw&&vh){var sw=Math.min(vw,vh*cv.width/cv.height),sx=(vw-sw)/2;try{g.drawImage(v2,sx,0,sw,vh,0,0,cv.width,cv.height)}catch(e){}}
        n++;next()})});
      // WKWebView decodes nothing until play() has run once, so prime it before the first seek.
      v2.addEventListener('loadedmetadata',function(){if(primed)return;primed=true;var p=v2.play();if(p&&p.then)p.then(function(){v2.pause();next()}).catch(next);else next()});
      v2.src=CFG.videoUrl;
    }catch(e){}
  }
}
window.__setTiers=function(t){if(!t)return;[].forEach.call(document.querySelectorAll('#pics .z[data-k]'),function(el){var z=t[el.dataset.k];if(z){el.textContent=z.label;el.style.color=z.color}else el.textContent=''})};

// ════════════════ Hitting ════════════════
var IN=0.0254;
function stage3(el,cam,tgt,build){
  if(!el||typeof THREE==='undefined'||!THREE.OrbitControls)return;
  var w=el.clientWidth,h=el.clientHeight,r=new THREE.WebGLRenderer({antialias:true,alpha:true});
  r.setPixelRatio(Math.min(window.devicePixelRatio||1,2));r.setSize(w,h);el.appendChild(r.domElement);
  var sc=new THREE.Scene(),c=new THREE.PerspectiveCamera(30,w/h,.05,60);c.position.set(cam[0],cam[1],cam[2]);
  sc.add(new THREE.HemisphereLight(0xffffff,0x1b2430,1.05));var dl=new THREE.DirectionalLight(0xffffff,.5);dl.position.set(1,3,2);sc.add(dl);
  var oc=new THREE.OrbitControls(c,r.domElement);oc.enablePan=false;oc.enableZoom=true;oc.minPolarAngle=.25;oc.maxPolarAngle=1.52;oc.target.set(tgt[0],tgt[1],tgt[2]);var d0=c.position.distanceTo(oc.target);oc.minDistance=d0*.35;oc.maxDistance=d0*1.5;oc.update();
  build(sc);var q=false;function draw(){q=false;r.render(sc,c)}oc.addEventListener('change',function(){if(!q){q=true;requestAnimationFrame(draw)}});draw();
  orbitGate(el,oc);
  if(window.ResizeObserver)new ResizeObserver(function(){var w=el.clientWidth,h=el.clientHeight;if(!w||!h)return;r.setSize(w,h);c.aspect=w/h;c.updateProjectionMatrix();draw()}).observe(el);
}
function V(x,y,z){return new THREE.Vector3(x,y,z)}
function line(pts,col,op,dash){var g=new THREE.BufferGeometry().setFromPoints(pts),m=dash?new THREE.LineDashedMaterial({color:col,transparent:true,opacity:op,dashSize:.05,gapSize:.06}):new THREE.LineBasicMaterial({color:col,transparent:true,opacity:op});var l=new THREE.Line(g,m);if(dash)l.computeLineDistances();return l}
function tube(pts,rad,col,op){return new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts),48,rad,10,false),new THREE.MeshBasicMaterial({color:col,transparent:op<1,opacity:op}))}
// Home plate on the floor: front edge at x=f (toward the pitcher), centred on z=zc, back tip toward the catcher.
function plate(sc,f,zc){var w=8.5*IN,y=.003,P=[V(f,y,zc-w),V(f,y,zc+w),V(f-w,y,zc+w),V(f-2*w,y,zc),V(f-w,y,zc-w),V(f,y,zc-w)];
  var sh=new THREE.Shape();sh.moveTo(P[0].x,-P[0].z);for(var i=1;i<P.length;i++)sh.lineTo(P[i].x,-P[i].z);
  var m=new THREE.Mesh(new THREE.ShapeGeometry(sh),new THREE.MeshBasicMaterial({color:0xffffff,transparent:true,opacity:.16,side:THREE.DoubleSide,depthWrite:false}));m.rotation.x=-Math.PI/2;m.position.y=y;sc.add(m);
  sc.add(line(P,0xffffff,.75))}
function floor(sc,cx,cz){var g=new THREE.GridHelper(4,16,0x1b2430,0x141b24);g.position.set(cx,0,cz);sc.add(g)}
function cyl(a,b,r1,r2,col){var d=b.clone().sub(a),m=new THREE.Mesh(new THREE.CylinderGeometry(r2,r1,d.length(),20),new THREE.MeshLambertMaterial({color:col}));m.position.copy(a).add(b).multiplyScalar(.5);m.quaternion.setFromUnitVectors(V(0,1,0),d.normalize());return m}
function ball(p,col,r){var m=new THREE.Mesh(new THREE.SphereGeometry(r||.037,24,16),new THREE.MeshLambertMaterial({color:col}));m.position.copy(p);return m}

function hitting(C){
  var S=C&&C.swing, ALL=(C&&C.session)||[], A='var(--acc)', out=[];
  if(!S){show([sec('Bat path','','<p class="note">The bat and ball weren’t tracked on this swing, so there’s no contact to show. The 3D body and video above still work.</p>')]);return}
  var NS=ALL.length, swings=NS+' swing'+(NS===1?'':'s');

  // 0 · the numbers: bat and ball on this swing
  var ET=CFG.eventTimes||{}, ttc=ok(ET.contact)&&ok(ET.fm)&&ET.contact>ET.fm?ET.contact-ET.fm:null;
  var cell=function(l,v,u,c){return '<div><label>'+l+'</label><b'+(c?' style="color:'+c+'"':'')+'>'+v+(v==='—'?'':'<small>'+u+'</small>')+'</b></div>'};
  out.push(sec('Bat & ball','this swing','<div class="bb">'+
    cell('BAT SPEED',ok(S.batPeakMph)?n1(S.batPeakMph):'—','mph')+cell('EXIT VELO',ok(S.exitMph)?n1(S.exitMph):'—','mph',A)+
    cell('LAUNCH',ok(S.launchDeg)?Math.round(S.launchDeg):'—','°')+cell('ATTACK',ok(S.attackDeg)?Math.round(S.attackDeg):'—','°')+'</div>'+
    '<div class="bb2">'+cell('SMASH',ok(S.exitMph)&&S.batPeakMph>0?(S.exitMph/S.batPeakMph).toFixed(2):'—','')+
    cell('SQUARED UP',ok(S.squaredUpPct)?Math.round(S.squaredUpPct):'—','%')+cell('TIME TO CONTACT',ttc!=null?ttc.toFixed(2):'—','s')+'</div>'));

  // 1 · bat path (3D)
  var hasPath=S.path&&S.path.length>2;
  if(hasPath){
    var up=S.attackDeg>=0, t1='Your barrel was on the ball’s line for '+Math.round(S.onLineIn)+' inches before contact. You swung '+Math.abs(Math.round(S.attackDeg))+'° '+(up?'up':'down')+
      (ok(S.pitchDescentDeg)?' into a pitch coming '+Math.abs(Math.round(S.pitchDescentDeg))+'° down.':'.');
    out.push(sec('Bat path','drag to spin','<div class="g3" id="g3path"></div>'+
      '<div class="legend" style="margin-top:8px"><span><i style="width:30px;background:linear-gradient(90deg,#5ce1ff,#fb923c)"></i>BARREL SPEED</span><span><i style="width:14px;height:4px;border-radius:2px;background:#fff"></i>ON THE BALL’S LINE</span></div>'+
      lead(Math.round(S.onLineIn),' in',t1)));
  }

  // 2 · where on the barrel — the last 15 in of the bat
  var BH=150,cy=70,k=(W-34)/15,tip=W-14,X=function(i){return tip-Math.max(0,Math.min(15,i))*k},r=1.3*k,rb=1.44*k;
  var Y=function(b){return cy-Math.max(-1.6,Math.min(1.6,b))*k};
  var bat='M0 '+f1(cy-r*.62)+' C'+f1(X(13))+' '+f1(cy-r*.7)+' '+f1(X(12))+' '+f1(cy-r)+' '+f1(X(9.5))+' '+f1(cy-r)+' L'+f1(tip-r*.55)+' '+f1(cy-r)+' Q'+f1(tip)+' '+f1(cy-r)+' '+f1(tip)+' '+f1(cy-r*.45)+' L'+f1(tip)+' '+f1(cy+r*.45)+' Q'+f1(tip)+' '+f1(cy+r)+' '+f1(tip-r*.55)+' '+f1(cy+r)+
    ' L'+f1(X(9.5))+' '+f1(cy+r)+' C'+f1(X(12))+' '+f1(cy+r)+' '+f1(X(13))+' '+f1(cy+r*.7)+' 0 '+f1(cy+r*.62)+' Z';
  var dots=ALL.filter(function(s){return s.pitchId!==S.pitchId}).map(function(s){return '<circle cx="'+f1(X(s.barrelSpotIn))+'" cy="'+f1(Y(s.heightMissIn))+'" r="5" fill="#fff" fill-opacity=".45"/>'}).join('');
  var sweet=function(s){return s.barrelSpotIn>=4&&s.barrelSpotIn<=8}, nSweet=ALL.filter(sweet).length, hm=S.heightMissIn;
  var t2=(sweet(S)?'Sweet spot.':S.barrelSpotIn<4?'Off the end.':'Toward the handle.')+' You met this one '+n1(S.barrelSpotIn)+' in from the tip, '+
    (Math.abs(hm)<.25?'on the centre line.':'with the ball '+n1(Math.abs(hm))+' in '+(hm>0?'above':'below')+' the barrel’s centre.')+
    (NS>1?' '+nSweet+' of your '+NS+' swings found the sweet spot.':'');
  out.push(sec('Where you hit it',swings,'<svg class="pic" viewBox="0 0 '+W+' '+BH+'">'+
    '<defs><linearGradient id="wood" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#e7d3b3" stop-opacity=".34"/><stop offset=".5" stop-color="#e7d3b3" stop-opacity=".16"/><stop offset="1" stop-color="#e7d3b3" stop-opacity=".08"/></linearGradient>'+
    '<linearGradient id="fadeL" x1="0" x2="1"><stop offset="0" stop-color="#000"/><stop offset=".16" stop-color="#000" stop-opacity="0"/></linearGradient></defs>'+
    '<path d="'+bat+'" fill="url(#wood)" stroke="rgba(231,211,179,.6)" stroke-width="1.2"/>'+
    '<rect x="'+f1(X(8))+'" y="'+f1(cy-r)+'" width="'+f1(4*k)+'" height="'+f1(2*r)+'" fill="#fb923c" fill-opacity=".14"/>'+
    '<line x1="'+f1(X(8))+'" x2="'+f1(X(8))+'" y1="'+f1(cy-r-8)+'" y2="'+f1(cy+r+8)+'" stroke="#fb923c" stroke-opacity=".75"/><line x1="'+f1(X(4))+'" x2="'+f1(X(4))+'" y1="'+f1(cy-r-8)+'" y2="'+f1(cy+r+8)+'" stroke="#fb923c" stroke-opacity=".75"/>'+
    '<line x1="0" x2="'+tip+'" y1="'+cy+'" y2="'+cy+'" stroke="rgba(255,255,255,.14)" stroke-dasharray="2 5" stroke-linecap="round"/>'+
    '<rect x="0" y="0" width="'+W+'" height="'+BH+'" fill="url(#fadeL)"/>'+
    T(X(6),cy-r-14,'sweet spot','middle','#fb923c')+dots+
    '<circle cx="'+f1(X(S.barrelSpotIn))+'" cy="'+f1(Y(hm))+'" r="'+f1(rb)+'" fill="#fb923c" fill-opacity=".10" stroke="#fb923c" stroke-width="1.4"/><circle cx="'+f1(X(S.barrelSpotIn))+'" cy="'+f1(Y(hm))+'" r="5.5" fill="#fb923c" stroke="#000" stroke-width="1.5"/>'+
    T(X(8),BH-3,'8 in','middle')+T(X(4),BH-3,'4 in','middle')+T(tip,BH-3,'tip','end')+'</svg>'+
    (ok(S.sweetSpotPct)?lead(Math.round(S.sweetSpotPct),'%',t2,A):lead(n1(S.barrelSpotIn),' in',t2,A))));

  // 3 · squared up
  if(ok(S.squaredUpPct)&&ok(S.exitMph)){
    var sq=Math.max(0,Math.min(100,S.squaredUpPct));
    out.push(sec('Squared up','this swing','<div class="meter"><div class="mk"><span style="left:80%">SQUARED UP 80%</span></div><div class="mt"><i style="width:'+sq+'%"></i><b style="left:80%"></b></div>'+
      '<div class="ml"><span>0 MPH</span><span>'+n1(S.maxExitMph)+' POSSIBLE</span></div></div>'+
      lead(Math.round(S.squaredUpPct),'%','You got '+n1(S.exitMph)+' mph out of a possible '+n1(S.maxExitMph)+' from a '+n1(S.batPeakMph)+' mph swing. 80% or more counts as squared up.',A)));
  }

  // 4 · contact point (3D) — measured from the front foot; the plate itself isn't in the motion data
  var avg=0;ALL.forEach(function(s){avg+=s.outFrontIn/Math.max(1,NS)});
  var side=Math.abs(S.acrossIn)<3?'over the middle':S.acrossIn>0?'toward the pull side':'toward the opposite side';
  var t4=(S.outFrontIn>=0?'Out in front of':'Behind')+' your front foot'+(NS>1?', '+side+'. Your session average is '+Math.abs(Math.round(avg))+' in'+(avg<0?' behind':'')+'.':'.');
  out.push(sec('Contact point',swings+' · drag to spin','<div class="g3" id="g3plate" style="height:250px"></div>'+
    '<div class="legend" style="margin-top:8px"><span><i style="width:14px;height:2px;border-radius:1px;background:#fff"></i>FRONT FOOT</span>'+(NS>1?'<span><i style="width:14px;height:2px;border-radius:0;background:repeating-linear-gradient(90deg,#fff 0 3px,transparent 3px 6px)"></i>YOUR AVERAGE</span>':'')+(S.zone?'<span><i style="border-radius:2px;background:rgba(156,163,175,.35);border:1px solid #9ca3af"></i>YOUR ZONE</span>':'')+(ok((CFG.scalarMetrics||{}).contactFrontIn)?'<span><i style="border-radius:1px;background:rgba(255,255,255,.2);border:1px solid #fff"></i>HOME PLATE</span>':'')+'</div>'+
    lead(Math.abs(Math.round(S.outFrontIn)),' in',t4)));

  // 5 · add bat speed
  if(ok(S.carryFt)&&S.plus&&ok(S.plus.carryFt)){
    var mx=Math.max(S.carryFt,S.plus.carryFt)*1.15,gain=S.plus.carryFt-S.carryFt,dm=Math.round(S.plus.batMph-S.batPeakMph);
    out.push(sec('Add bat speed','same contact','<div class="cmp"><div class="r"><span class="nm">Now</span><div class="bar"><i style="width:'+Math.round(S.carryFt/mx*100)+'%;background:#2a3442"></i></div><span class="val">'+Math.round(S.carryFt)+' ft</span></div>'+
      '<div class="r"><span class="nm">+'+dm+' mph bat</span><div class="bar"><i style="width:'+Math.round(S.plus.carryFt/mx*100)+'%;background:var(--acc)"></i></div><span class="val" style="color:var(--acc)">'+Math.round(S.plus.carryFt)+' ft</span></div></div>'+
      lead((gain>=0?'+':'−')+Math.abs(Math.round(gain)),' ft','More carry from '+dm+' mph more bat speed. Exit velo goes from '+n1(S.exitMph)+' to '+n1(S.plus.exitMph)+' mph on the same contact.',A)));
  }
  show(out);
  if(typeof THREE==='undefined'||!THREE.OrbitControls)return;

  // contact frame (x → pitcher, y → pull side, z up, origin = the ball at contact) → three (y up)
  // the frame's y is the pull side, which is the other way for a lefty: flip it so a lefty is drawn as a lefty
  var LS=S.bats==='L'?-1:1;
  // the desktop measures contact against the plate it finds on the floor; without that there is no plate to draw
  var CF=(CFG.scalarMetrics||{}).contactFrontIn, hasPlate=ok(CF);
  var H=S.contactHeightIn*IN, M=function(p){return V(p[0],p[2]+H,-p[1]*LS)};
  if(hasPath){
    var P=S.path,N=P.length-1,ci=0;P.forEach(function(s,i){if(Math.abs(s.ms)<Math.abs(P[ci].ms))ci=i});
    var K=P.map(function(s){return M(s.handle)}),TP=P.map(function(s){return M(s.tip)}),SW=P.map(function(s){return M(s.sweet)});
    var vmax=Math.max.apply(null,P.map(function(s){return s.mph}))||1, sd=K[ci].z<=0?1:-1;
    var ICE=new THREE.Color('#5ce1ff'),ORG=new THREE.Color('#fb923c');
    stage3($('g3path'),[-2.0,2.25,3.35*sd],[-.22,.90,-.38*sd],function(sc){
      floor(sc,0,0);
      if(hasPlate)plate(sc,-CF*IN,S.acrossIn*IN*LS);
      var pos=[],col=[],idx=[];for(var i=0;i<=N;i++){var t=Math.max(0,Math.min(1,P[i].mph/vmax)),c=ICE.clone().lerp(ORG,Math.pow(t,1.6)).multiplyScalar(.18+.82*Math.pow(t,1.2));
        [K[i],TP[i]].forEach(function(p){pos.push(p.x,p.y,p.z);col.push(c.r,c.g,c.b)});if(i<N){var a=i*2;idx.push(a,a+1,a+2,a+1,a+3,a+2)}}
      var g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));g.setAttribute('color',new THREE.Float32BufferAttribute(col,3));g.setIndex(idx);
      sc.add(new THREE.Mesh(g,new THREE.MeshBasicMaterial({vertexColors:true,side:THREE.DoubleSide,transparent:true,opacity:.62,depthWrite:false})));
      sc.add(line(TP,0xffffff,.28));sc.add(line(K,0xffffff,.12));
      // the stretch of the sweet spot's path that rode the ball's line
      var j=ci,d=0;while(j>0&&d<S.onLineIn*IN){d+=SW[j].distanceTo(SW[j-1]);j--}
      if(ci-j>=1)sc.add(tube(SW.slice(j,ci+1),.011,0xffffff,1));
      var mid=K[ci].clone().lerp(TP[ci],.42);sc.add(cyl(K[ci],mid,.013,.017,0xe7d3b3));sc.add(cyl(mid,TP[ci],.017,.033,0xe7d3b3));
      var B=V(0,H,0);sc.add(ball(B,0xffffff));
      if(S.pitchLine&&S.pitchLine.length>1){var p0=M(S.pitchLine[0]),pd=p0.clone().sub(B);if(pd.length()>1.5)pd.setLength(1.5);var back=pd.clone().normalize().multiplyScalar(-.7);sc.add(line([B.clone().add(back),B.clone().add(pd)],0xffffff,.55,true))}
      if(S.exitLine&&S.exitLine.length>1){var E=[],L=0;for(var e=0;e<S.exitLine.length&&L<1.15;e++){var q=M(S.exitLine[e]);if(E.length)L+=q.distanceTo(E[E.length-1]);E.push(q)}if(E.length>1)sc.add(tube(E,.008,0xfb923c,.95))}
    });
  }
  stage3($('g3plate'),[-2.15,1.75,1.9],[.22,.42,0],function(sc){
    floor(sc,0,0);
    if(hasPlate)plate(sc,(S.outFrontIn-CF)*IN,0);
    sc.add(line([V(0,.004,-.5),V(0,.004,.5)],0xffffff,.8));
    if(S.zone){var w=8.5*IN,z0=S.zone.bottomIn*IN,z1=S.zone.topIn*IN;sc.add(line([V(0,z0,-w),V(0,z0,w),V(0,z1,w),V(0,z1,-w),V(0,z0,-w)],0x9ca3af,.55));
      var m=new THREE.Mesh(new THREE.PlaneGeometry(2*w,z1-z0),new THREE.MeshBasicMaterial({color:0x9ca3af,transparent:true,opacity:.07,side:THREE.DoubleSide,depthWrite:false}));m.rotation.y=Math.PI/2;m.position.set(0,(z0+z1)/2,0);sc.add(m)}
    ALL.forEach(function(s){var p=V(s.outFrontIn*IN,s.contactHeightIn*IN,-s.acrossIn*IN*LS);
      if(s.pitchId===S.pitchId){sc.add(ball(p,0xfb923c));sc.add(line([p,V(p.x,0,p.z)],0xfb923c,.7));var rg=new THREE.Mesh(new THREE.RingGeometry(.03,.042,32),new THREE.MeshBasicMaterial({color:0xfb923c,side:THREE.DoubleSide}));rg.rotation.x=-Math.PI/2;rg.position.set(p.x,.004,p.z);sc.add(rg)}
      else{var b=new THREE.Mesh(new THREE.SphereGeometry(.03,20,14),new THREE.MeshBasicMaterial({color:0xffffff,transparent:true,opacity:.42}));b.position.copy(p);sc.add(b);sc.add(line([p,V(p.x,0,p.z)],0xffffff,.12))}});
    if(NS>1)sc.add(line([V(avg*IN,.004,-.42),V(avg*IN,.004,.42)],0xffffff,.6,true));
  });
}
var contactSet=false;
window.__setContact=function(c){if(!PHIT||contactSet)return;contactSet=true;try{hitting(c)}catch(e){post({type:'error',message:'pics: '+String(e&&e.message||e)})}};
if(!PHIT){try{pitching()}catch(e){post({type:'error',message:'pics: '+String(e&&e.message||e)})}}
})();
`;
