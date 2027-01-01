const WEBGL_HELP = `<h2>WebGL is not available in this browser</h2>
  <p>Hand tracking (MediaPipe) needs WebGL, even when it runs on the CPU, and the browser refused to create a WebGL context. Nothing is wrong with the project files. Try, in this order:</p>
  <ol>
    <li><b>Fully quit and reopen the browser</b> (all windows, including background processes). Browsers can switch WebGL off after a graphics-driver hiccup until they are restarted.</li>
    <li>Turn on hardware acceleration: browser <b>Settings → System → “Use graphics acceleration when available”</b>, then restart.</li>
    <li>Open <code>chrome://gpu</code> (or <code>edge://gpu</code>) and look at the <b>WebGL</b> and <b>WebGL2</b> lines. “Disabled” means the browser has blocked it; update your graphics driver.</li>
    <li>If it stays disabled, allow software WebGL by starting the browser with <code>--use-angle=swiftshader --enable-unsafe-swiftshader</code> (slower, but works), or try Firefox / another Chromium browser.</li>
    <li>Close other tabs that use the GPU (games, 3D pages, other copies of this app).</li>
  </ol>`;
function showFatal(html){ document.getElementById('fatalbox').innerHTML = html; document.getElementById('fatal').style.display = 'flex'; }
function webglAvailable(){
  try {
    const c = document.createElement('canvas'), g = c.getContext('webgl2') || c.getContext('webgl');
    if(!g) return false;
    const ext = g.getExtension('WEBGL_lose_context'); if(ext) ext.loseContext();    // give the context back straight away
    return true;
  } catch(e){ return false; }
}
let GestureRecognizer, FilesetResolver, ImageSegmenter;
// Load the library through a Blob so it works even if the local server sends a wrong MIME type (common on Windows).
// The same code runs as a normal page and inside the browser extension (ext/), which feeds it camera frames and may only run code from files.
const EXT = location.protocol === 'chrome-extension:'; let fillUrl = './fill.js';
async function loadVision(){
  if(EXT){ ({GestureRecognizer, FilesetResolver, ImageSegmenter} = await import('./lib/vision_bundle.mjs')); return; }
  fillUrl = URL.createObjectURL(new Blob([await (await fetch('./fill.js')).text()], {type:'text/javascript'}));
  const code = await (await fetch('./lib/vision_bundle.mjs')).text();
  const url = URL.createObjectURL(new Blob([code], {type:'text/javascript'}));
  ({GestureRecognizer, FilesetResolver, ImageSegmenter} = await import(url));
}

const W = 1280, H = 720;
const video = document.getElementById('cam');
const canvas = document.getElementById('fx');
const ctx = canvas.getContext('2d');
const hud = document.getElementById('hud');

// ---------- particle system ----------
const parts = [];
const rand = (a, b) => a + Math.random() * (b - a);
function spawn(p){ parts.push(Object.assign({x:0,y:0,vx:0,vy:0,ax:0,ay:0,life:1,age:0,size:6,grow:0,hue:0,sat:100,lum:60,drag:1,shape:'dot',rot:0,vr:0}, p)); }

function updateParticles(dt){
  for(let i = parts.length-1; i >= 0; i--){
    const p = parts[i];
    p.age += dt;
    if(p.age >= p.life){ parts.splice(i,1); continue; }
    p.vx = (p.vx + p.ax*dt) * Math.pow(p.drag, dt*60);
    p.vy = (p.vy + p.ay*dt) * Math.pow(p.drag, dt*60);
    p.x += p.vx*dt; p.y += p.vy*dt;
    p.size += p.grow*dt; p.rot += p.vr*dt;
  }
  if(parts.length > 4000) parts.splice(0, parts.length-4000);
}

function drawParticles(){
  ctx.globalCompositeOperation = 'lighter';
  for(const p of parts){
    const t = p.age / p.life;
    const a = Math.max(0, 1 - t);
    if(p.shape==='feather'){
      ctx.globalCompositeOperation='source-over'; ctx.save(); ctx.translate(p.x,p.y); ctx.rotate(p.rot);
      const fs = p.size, fa = Math.min(1,a*1.6);
      ctx.fillStyle=`rgba(8,8,12,${fa})`; ctx.beginPath(); ctx.moveTo(-fs,0); ctx.quadraticCurveTo(-fs*.2,-fs*.3,fs,-fs*.04); ctx.quadraticCurveTo(-fs*.1,fs*.16,-fs,0); ctx.fill();
      ctx.strokeStyle=`rgba(90,95,110,${fa*.55})`; ctx.lineWidth=Math.max(.6,fs*.04); ctx.beginPath(); ctx.moveTo(-fs,0); ctx.lineTo(fs*.9,-fs*.03); ctx.stroke(); ctx.restore();
      ctx.globalCompositeOperation='lighter'; continue;
    }
    if(p.dark){
      ctx.globalCompositeOperation='source-over';
      const r = Math.max(1,p.size*(1-t*.4)), g = ctx.createRadialGradient(p.x,p.y,0,p.x,p.y,r);
      g.addColorStop(0,`rgba(8,0,14,${a*.95})`); g.addColorStop(1,'rgba(8,0,14,0)');
      ctx.fillStyle=g; ctx.beginPath(); ctx.arc(p.x,p.y,r,0,7); ctx.fill();
      ctx.globalCompositeOperation='lighter'; continue;
    }
    const col = `hsla(${p.hue},${p.sat}%,${p.lum}%,${a})`;
    ctx.fillStyle = col; ctx.strokeStyle = col;
    if(p.shape === 'dot'){
      const r = Math.max(.5, p.size * (1 - t*.5));
      const g = ctx.createRadialGradient(p.x,p.y,0,p.x,p.y,r);
      g.addColorStop(0, `hsla(${p.hue},${p.sat}%,${Math.min(95,p.lum+25)}%,${a})`);
      g.addColorStop(1, `hsla(${p.hue},${p.sat}%,${p.lum}%,0)`);
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(p.x,p.y,r,0,7); ctx.fill();
    }
  }
  ctx.globalCompositeOperation = 'source-over';
}

// ---------- effects ----------
const px = (lm) => ({x: lm.x*W, y: lm.y*H});
const palm = (lms) => {
  const ids = [0,5,9,13,17]; let x=0,y=0;
  for(const i of ids){ x+=lms[i].x; y+=lms[i].y; }
  return {x: x/5*W, y: y/5*H};
};
const handSize = (lms) => Math.hypot((lms[0].x-lms[9].x)*W, (lms[0].y-lms[9].y)*H);

function bolt(x1,y1,x2,y2,seg=12,jag=26){
  const pts=[[x1,y1]];
  for(let i=1;i<seg;i++){
    const t=i/seg;
    pts.push([x1+(x2-x1)*t+rand(-jag,jag), y1+(y2-y1)*t+rand(-jag,jag)]);
  }
  pts.push([x2,y2]);
  return pts;
}
function strokeBolt(pts, color, width){
  ctx.beginPath();
  pts.forEach((p,i)=> i ? ctx.lineTo(p[0],p[1]) : ctx.moveTo(p[0],p[1]));
  ctx.strokeStyle=color; ctx.lineWidth=width; ctx.lineJoin='round'; ctx.stroke();
}

const rings = [];           // expanding shockwaves
const bolts = [];           // lightning drawn this frame

function drawRings(dt){
  ctx.globalCompositeOperation = 'lighter';
  for(let i=rings.length-1;i>=0;i--){
    const r = rings[i]; r.age += dt; r.r += 600*dt;
    const a = 1 - r.age/.9;
    if(a <= 0){ rings.splice(i,1); continue; }
    ctx.strokeStyle = `hsla(${r.hue},100%,70%,${a})`; ctx.lineWidth = 6*a+1;
    ctx.beginPath(); ctx.arc(r.x,r.y,r.r,0,7); ctx.stroke();
  }
  ctx.globalCompositeOperation = 'source-over';
}

function drawBolts(){
  ctx.globalCompositeOperation = 'lighter';
  ctx.shadowColor = '#7af'; ctx.shadowBlur = 24;
  for(const b of bolts){ strokeBolt(b,'rgba(120,170,255,.8)',6); strokeBolt(b,'#fff',2); }
  ctx.shadowBlur = 0;
  ctx.globalCompositeOperation = 'source-over';
  bolts.length = 0;
}

// ---------- person segmentation (used by the vanish effect) ----------
const SW = 320, SH = 180;
const mk = (w,h) => Object.assign(document.createElement('canvas'), {width:w, height:h});
const segIn = mk(SW,SH), segInCtx = segIn.getContext('2d', {willReadFrequently:false});
const maskC = mk(SW,SH), maskCtx = maskC.getContext('2d');
const maskImg = maskCtx.createImageData(SW,SH);
const maskBigC = mk(640,360), maskBigCtx = maskBigC.getContext('2d');   // person silhouette, slightly dilated
const plateC = mk(640,360), plateCtx = plateC.getContext('2d');          // learned empty background
const tmpC = mk(640,360), tmpCtx = tmpC.getContext('2d');
const sentC = mk(640,360), sentCtx = sentC.getContext('2d');              // the frame the segmenter is working on
const midC = mk(160,90), midCtx = midC.getContext('2d');
const readC = mk(64,36), readCtx = readC.getContext('2d', {willReadFrequently:true});
const tinyC = mk(64,36), tinyCtx = tinyC.getContext('2d');
const fillImg = tinyCtx.createImageData(64,36);

// Fill the parts of the background we have never seen (e.g. where you sit still) by diffusing colours in from the known areas.
function buildFill(){
  midCtx.clearRect(0,0,160,90); midCtx.drawImage(plateC,0,0,160,90);
  readCtx.clearRect(0,0,64,36); readCtx.drawImage(midC,0,0,64,36);
  const src = readCtx.getImageData(0,0,64,36).data, N = 64*36;
  let A = new Float32Array(N*3), B = new Float32Array(N*3), known = new Uint8Array(N), kn = 0, mr = 0, mg = 0, mb = 0;
  for(let i=0;i<N;i++){ if(src[i*4+3] >= 215){ known[i] = 1; kn++; mr += src[i*4]; mg += src[i*4+1]; mb += src[i*4+2]; } }
  if(!kn) return;
  mr /= kn; mg /= kn; mb /= kn;
  for(let i=0;i<N;i++){ A[i*3] = known[i] ? src[i*4] : mr; A[i*3+1] = known[i] ? src[i*4+1] : mg; A[i*3+2] = known[i] ? src[i*4+2] : mb; }
  B.set(A);
  for(let it=0; it<80; it++){
    for(let y=0;y<36;y++) for(let x=0;x<64;x++){
      const i = y*64+x; if(known[i]) continue;
      const l = x>0?i-1:i, r = x<63?i+1:i, u = y>0?i-64:i, d = y<35?i+64:i;
      for(let c=0;c<3;c++) B[i*3+c] = (A[l*3+c]+A[r*3+c]+A[u*3+c]+A[d*3+c])/4;
    }
    const t = A; A = B; B = t;
  }
  const o = fillImg.data;
  for(let i=0;i<N;i++){ o[i*4] = A[i*3]; o[i*4+1] = A[i*3+1]; o[i*4+2] = A[i*3+2]; o[i*4+3] = 255; }
  tinyCtx.putImageData(fillImg,0,0);
}

// Low-res person masks + turbulent noise drive a ragged "dissolve" instead of a flat fade.
const LW = 160, LH = 90;
const personLow = new Float32Array(LW*LH), personDil = new Float32Array(LW*LH);
const noiseLow = (() => {
  const out = new Float32Array(LW*LH); let amp = 1, tot = 0;
  for(const [gx,gy] of [[5,3],[10,6],[20,12],[40,23]]){
    const g = Array.from({length:(gx+1)*(gy+1)}, Math.random);
    for(let y=0;y<LH;y++) for(let x=0;x<LW;x++){
      const fx = x/(LW-1)*gx, fy = y/(LH-1)*gy, x0 = Math.floor(fx), y0 = Math.floor(fy), x1 = Math.min(gx,x0+1), y1 = Math.min(gy,y0+1), tx = fx-x0, ty = fy-y0;
      const a = g[y0*(gx+1)+x0], b = g[y0*(gx+1)+x1], c = g[y1*(gx+1)+x0], d = g[y1*(gx+1)+x1];
      out[y*LW+x] += amp*((a*(1-tx)+b*tx)*(1-ty) + (c*(1-tx)+d*tx)*ty);
    }
    tot += amp; amp *= .55;
  }
  let mn = 1e9, mx = -1e9; for(let i=0;i<out.length;i++){ out[i] /= tot; mn = Math.min(mn,out[i]); mx = Math.max(mx,out[i]); }
  for(let i=0;i<out.length;i++) out[i] = (out[i]-mn)/(mx-mn);
  return out;
})();
const dissC = mk(LW,LH), dissCtx = dissC.getContext('2d'), dissImg = dissCtx.createImageData(LW,LH);
const edgeC = mk(LW,LH), edgeCtx = edgeC.getContext('2d'), edgeImg = edgeCtx.createImageData(LW,LH);
const dissUp = mk(320,180), dissUpCtx = dissUp.getContext('2d'), edgeUp = mk(320,180), edgeUpCtx = edgeUp.getContext('2d');
let frontPts = [], dissStyle, dissBox;                                   // points along the dissolving edge: crows and smoke are born here

function buildDissolve(progress){
  updateBox(); const st = dissStyle, dd = dissImg.data, ed = edgeImg.data, prog = progress*1.32; frontPts = [];
  for(let i=0;i<LW*LH;i++){
    const pv = personDil[i], p = pv < .12 ? 0 : pv > .4 ? 1 : (pv-.12)/.28;
    if(p <= 0){ dd[i*4+3] = 0; ed[i*4+3] = 0; continue; }
    const y = (i/LW)|0, thr = st.fn(i%LW, y, noiseLow[i]);        // crows: bottom of the body goes first, ragged; other effects bring their own pattern
    const f = prog - thr;                                         // > 0 means already turned to crows
    dd[i*4+3] = Math.round(255*p*(f <= 0 ? 0 : f >= .08 ? 1 : f/.08));
    const band = f > -.05 && f < .2 ? (f < .06 ? (f+.05)/.11 : (.2-f)/.14) : 0;
    const ec = typeof st.edge === 'function' ? st.edge(i%LW,y) : st.edge; ed[i*4] = ec[0]; ed[i*4+1] = ec[1]; ed[i*4+2] = ec[2]; ed[i*4+3] = Math.round(255*p*Math.max(0,band));
    if(band > .5 && frontPts.length < 90 && Math.random() < .012) frontPts.push([(i%LW)*8+4, y*8+4]);
  }
  dissCtx.putImageData(dissImg,0,0); edgeCtx.putImageData(edgeImg,0,0);
  dissUpCtx.clearRect(0,0,320,180); dissUpCtx.drawImage(dissC,0,0,320,180);       // two-step upscale = softer edge
  edgeUpCtx.clearRect(0,0,320,180); edgeUpCtx.drawImage(edgeC,0,0,320,180);
}
const coverC = mk(W,H), coverCtx = coverC.getContext('2d');
let segmenter = null, plateTicks = 0, personPts = [], personCenter = null;

// The segmenter lives in a hidden iframe (segment.html): a separate page = separate WebAssembly/GL state, so it cannot disturb the hand model.
let segFrame = null, segBusy = false, segBusyAt = 0, maskCount = 0;
function initSegmenter(){
  segFrame = document.createElement('iframe'); segFrame.src = EXT ? './call-segment.html' : './segment.html?v=13';
  segFrame.style.cssText = 'position:absolute;left:-10px;top:-10px;width:1px;height:1px;opacity:0;pointer-events:none;border:0';
  document.body.appendChild(segFrame);
  addEventListener('message', ev => {
    if(ev.origin !== location.origin || ev.source !== segFrame.contentWindow || !ev.data) return;
    const m = ev.data;
    if(m.type === 'ready'){ segmenter = {iframe:true}; console.info('segmenter ready'); setTimeout(initCrow3D, 200); setTimeout(initKamui, 600); }   // build the crows now, not in the middle of the effect
    else if(m.type === 'mask'){ segBusy = false; maskCount++; try { onMask(m.data); } catch(e){ console.warn('mask error', e); } }
    else if(m.type === 'eyes'){ faceEyes = m.eyes; }
    else if(m.type === 'error'){ segBusy = false; console.warn('Segmenter problem – Itachi effect may not hide your body:', m.message); }
  });
}

function segmentTick(now){
  if(!segmenter) return;
  if(segmenter.test){ sentCtx.drawImage(video, 0, 0, 640, 360); learnBackground(); return; }
  if(segBusy && now - segBusyAt < 2500) return;                      // one request at a time
  sentCtx.drawImage(video, 0, 0, 640, 360); segInCtx.drawImage(sentC, 0, 0, SW, SH);   // remember this exact frame: the mask that comes back belongs to it
  roomAcc.full = !!roomAcc.still && !jutsus.length; if(roomAcc.full) roomTmp.drawImage(video,0,0,W,H);            // the very frame that is being checked for people
  if(jutsus.some(x => x.warp)) kamFull.drawImage(video, 0, 0, W, H), kam.sent = true;
  segHands = result && result.landmarks ? result.landmarks.map(l => l.map(q => [q.x*SW,q.y*SH])) : []; segBusy = true; segBusyAt = now;
  createImageBitmap(segIn).then(bm => segFrame.contentWindow.postMessage({type:'frame', bitmap:bm, ts:now, face:jutsus.some(x => x.type === 'crows' || x.warp)}, location.origin, [bm]))
                          .catch(() => { segBusy = false; });
}

const growTmp = new Float32Array(LW*LH), learnLow = new Float32Array(LW*LH);
const learnC = mk(LW,LH), learnCtx = learnC.getContext('2d'), learnImg = learnCtx.createImageData(LW,LH);
function growMask(src, out, r){                                             // separable max filter: widens the person by r cells (8 px each)
  for(let y=0;y<LH;y++) for(let x=0;x<LW;x++){ let m = 0; for(let q=Math.max(0,x-r);q<=Math.min(LW-1,x+r);q++) m = Math.max(m, src[y*LW+q]); growTmp[y*LW+x] = m; }
  for(let y=0;y<LH;y++) for(let x=0;x<LW;x++){ let m = 0; for(let q=Math.max(0,y-r);q<=Math.min(LH-1,y+r);q++) m = Math.max(m, growTmp[q*LW+x]); out[y*LW+x] = m; }
}

let segHands = []; const handC = mk(SW,SH), handCtx = handC.getContext('2d',{willReadFrequently:true});
function addHands(u8){                                                                                   // draw the tracked hands into the body mask, so raised fingers are never cut off
  if(!segHands.length) return; const g = handCtx; g.clearRect(0,0,SW,SH); g.lineCap = g.lineJoin = 'round'; g.strokeStyle = g.fillStyle = '#fff';
  for(const l of segHands){ const s = Math.max(Math.hypot(l[5][0]-l[17][0],l[5][1]-l[17][1]), Math.hypot(l[0][0]-l[9][0],l[0][1]-l[9][1])*.75); g.lineWidth = Math.max(2,s*.2);
    for(const f of [[1,2,3,4],[5,6,7,8],[9,10,11,12],[13,14,15,16],[17,18,19,20]]){ g.beginPath(); f.forEach((k,i) => i ? g.lineTo(...l[k]) : g.moveTo(...l[k])); g.stroke(); }
    g.beginPath(); [0,1,2,5,9,13,17].forEach((k,i) => i ? g.lineTo(...l[k]) : g.moveTo(...l[k])); g.closePath(); g.fill(); g.stroke(); }
  const d = g.getImageData(0,0,SW,SH).data; for(let i=0;i<u8.length;i++) if(d[i*4+3] > u8[i]) u8[i] = d[i*4+3];
}
function onMask(u8){
  addHands(u8);
  const d = maskImg.data;
  let n = 0, sx = 0, sy = 0; personPts = [];
  if(kam.sent){ kamPair.drawImage(kamFullC,0,0); kam.paired = true; kam.sent = false; }            // Kamui: keep the full-size frame this mask belongs to
  for(let i=0;i<u8.length;i++){
    const pr = u8[i]/255, x = i % SW, y = (i/SW)|0;
    d[i*4+3] = pr < .35 ? 0 : pr > .65 ? 255 : Math.round((pr-.35)/.3*255);
    if(!(x&1) && !(y&1)) personLow[(y>>1)*LW+(x>>1)] = pr;
    if(pr > .6){ n++; sx += x; sy += y;
      if(Math.random() < .04 && personPts.length < 2500) personPts.push([x*(W/SW), y*(H/SH)]); }
  }
  const hiding = jutsus.some(x => x.vanish), prev = hiding ? personDil.slice() : null;
  growMask(personLow, personDil, hiding ? 3 : 2);
  if(prev) for(let i=0;i<prev.length;i++) personDil[i] = Math.max(personDil[i], prev[i]*.93-.02);   // while hidden, remember where you just were, so moving never uncovers a sliver of you
  //                                         // grow the outline so no halo of the real person is left
  maskCtx.putImageData(maskImg, 0, 0);
  personCenter = n > 80 ? [sx/n*(W/SW), sy/n*(H/SH)] : null;
  learnBackground(); roomWatch(!!(result && result.landmarks && result.landmarks.length)); smartFill();
}

function learnBackground(){
  growMask(personLow, learnLow, 4);                                         // keep well clear of the person: hair, soft edges and motion blur must never leak into the background
  for(let i=0;i<LW*LH;i++) learnImg.data[i*4+3] = Math.max(0, Math.min(255, (learnLow[i]-.08)/.2*255));
  learnCtx.putImageData(learnImg,0,0); maskBigCtx.clearRect(0,0,640,360); maskBigCtx.drawImage(learnC,0,0,640,360);
  tmpCtx.globalCompositeOperation = 'source-over'; tmpCtx.clearRect(0,0,640,360); tmpCtx.drawImage(sentC, 0, 0, 640, 360);
  tmpCtx.globalCompositeOperation = 'destination-out'; tmpCtx.drawImage(maskBigC, 0, 0);   // keep only background pixels
  plateCtx.globalAlpha = plateTicks < 6 ? .6 : .12; plateCtx.drawImage(tmpC, 0, 0); plateCtx.globalAlpha = 1;
  plateTicks++;
  if(plateTicks % 6 === 0 || (plateTicks >= 3 && plateTicks < 6)) buildFill();   // also right away, so an early trigger never shows a black silhouette
}

// ---------- seamless hiding ----------
// The learned background was filmed at other moments, so its brightness never quite matches, and your real shadow on the wall stays behind.
// So the patch is re-lit: starting from the LIVE wall colours well around you, colours are flowed inwards (a Poisson solve), keeping the strong edges of the
// learned background (posters, furniture) but dropping its soft gradients (shadows, exposure steps). The patch meets the live picture without a seam.
const RELIT = {reach:15, edge:13, ready:false};                                                          // reach: how far around you is repainted, in 8 px cells; edge: smaller steps than this count as shadow
const halfC = mk(320,180), halfCtx = halfC.getContext('2d'), lowC = mk(LW,LH), lowCtx = lowC.getContext('2d',{willReadFrequently:true});
const relS = [0,1,2].map(() => new Float32Array(LW*LH)), relIn = new Float32Array(LW*LH), relR = new Float32Array(LW*LH), relSoft = new Float32Array(LW*LH);
const addC = mk(LW,LH), addCtx = addC.getContext('2d'), addImg = addCtx.createImageData(LW,LH), subC = mk(LW,LH), subCtx = subC.getContext('2d'), subImg = subCtx.createImageData(LW,LH);
const haloC = mk(LW,LH), haloCtx = haloC.getContext('2d'), haloImg = haloCtx.createImageData(LW,LH);
const flatC = mk(LW,LH), flatCtx = flatC.getContext('2d'), flatImg = flatCtx.createImageData(LW,LH), relE = new Float32Array(LW*LH), relE2 = new Float32Array(LW*LH);
function lowOf(...layers){ halfCtx.clearRect(0,0,320,180); for(const l of layers) halfCtx.drawImage(l,0,0,320,180); lowCtx.clearRect(0,0,LW,LH); lowCtx.drawImage(halfC,0,0,LW,LH); return lowCtx.getImageData(0,0,LW,LH).data; }
// Your shadow falls on the wall well away from you, so repainting a band around your body is not enough. This finds it: a smooth surface is fitted to the lit wall
// (quadratic in x,y, in log colour), and wall that is evenly darker than that, of about the same hue, and connected to you, is your shadow. Much darker or differently coloured cells are objects.
const shC = new Float32Array(LW*LH), shKeep = new Float32Array(LW*LH), shCls = new Uint8Array(LW*LH), shFit = [0,1,2].map(() => new Float32Array(LW*LH)), shLog = [0,1,2].map(() => new Float32Array(LW*LH));   // class: 0 wall, 1 shaded wall, 2 object
function solve6(A, b){ const n = 6; for(let i=0;i<n;i++){ let p = i; for(let r=i+1;r<n;r++) if(Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r; [A[i],A[p]] = [A[p],A[i]]; [b[i],b[p]] = [b[p],b[i]];
    const d = A[i][i] || 1e-9; for(let r=i+1;r<n;r++){ const f = A[r][i]/d; for(let c=i;c<n;c++) A[r][c] -= f*A[i][c]; b[r] = b[r].map((v,c) => v-f*b[i][c]); } }
  for(let i=n-1;i>=0;i--){ b[i] = b[i].map((v,c) => { for(let k=i+1;k<n;k++) v -= A[i][k]*b[k][c]; return v/(A[i][i]||1e-9); }); } return b; }
const shMark = new Uint8Array(LW*LH), shCore = new Uint8Array(LW*LH), shTmp = new Float32Array(LW*LH), shLum = new Float32Array(LW*LH), shFlat = new Uint8Array(LW*LH), shTex = new Uint8Array(LW*LH);
let shFitted = false, shRuns = 0;
function fitWall(near){                                                                                  // the lit wall as a smooth surface; returns false when there is no plain wall to go by
  const N = LW*LH, [R,G,B] = shLog, pool = []; for(let i=0;i<N;i+=2) if(!near[i] && shFlat[i]) pool.push(i); if(pool.length < 150) return false;
  const bins = new Map(); for(const i of pool){ const k = Math.round(shLum[i]*5)*10000 + Math.round((R[i]-G[i])*5)*100 + Math.round((B[i]-G[i])*5), o = bins.get(k) || {n:0,m:[0,0,0]}; o.n++; o.m[0] += R[i]; o.m[1] += G[i]; o.m[2] += B[i]; bins.set(k,o); }
  let best = null, bs = 0; for(const o of bins.values()){ const sc = o.n*Math.exp((o.m[0]+o.m[1]+o.m[2])/3/o.n*1.2); if(sc > bs){ bs = sc; best = o; } }     // the commonest bright, plain colour is the wall
  let F = best.m.map(v => [v/best.n,0,0,0,0,0]); const b = new Float64Array(6), r = [0,0,0], basis = i => { const x = (i%LW)/LW*2-1, y = ((i/LW)|0)/LH*2-1; b[0]=1; b[1]=x; b[2]=y; b[3]=x*x; b[4]=x*y; b[5]=y*y; };
  const at = c => F[c][0]+F[c][1]*b[1]+F[c][2]*b[2]+F[c][3]*b[3]+F[c][4]*b[4]+F[c][5]*b[5];
  for(let it=0;it<7;it++){                                                                               // robust fit: cells below the surface (shade) count far less than cells on it
    const A = Array.from({length:6},() => new Float64Array(6)), y = Array.from({length:6},() => [0,0,0]), tol = it < 3 ? .3 : .17; let used = 0;
    for(const i of pool){ basis(i); for(let c=0;c<3;c++) r[c] = shLog[c][i]-at(c); const m = (r[0]+r[1]+r[2])/3; if(Math.abs(m) > tol || Math.max(r[0],r[1],r[2])-Math.min(r[0],r[1],r[2]) > .22) continue;
      const w = (m < -.04 ? .15 : 1)*(1-(m/tol)*(m/tol)); used++; for(let q=0;q<6;q++){ for(let k=0;k<6;k++) A[q][k] += w*b[q]*b[k]; for(let c=0;c<3;c++) y[q][c] += w*b[q]*shLog[c][i]; } }
    if(used < 100) return false; for(let q=1;q<6;q++) A[q][q] += used*(q > 2 ? .012 : .003); const z = solve6(A,y); F = [0,1,2].map(c => z.map(v => v[c])); }
  let off = 0; for(const i of pool){ basis(i); const a = R[i]-at(0), g = G[i]-at(1), c = B[i]-at(2), m = -(a+g+c)/3, sp = Math.max(a,g,c)-Math.min(a,g,c); if(m < 1.2 && sp > .3) off++; }
  if(off > pool.length*.12) return false;                                                                  // a second wall colour, window, big poster ...: "darker" does not mean "shadow" here, so leave it alone
  for(let i=0;i<N;i++){ basis(i); for(let c=0;c<3;c++) shFit[c][i] = at(c); }
  return true;
}
function findShadow(live, plate, near){                                                                  // near: cells covered by you or right next to you. Fills shMark
  const N = LW*LH, [R,G,B] = shLog; for(let i=0;i<N;i++){ const a = near[i] ? plate : live; for(let c=0;c<3;c++) shLog[c][i] = Math.log(a[i*4+c]+6); shLum[i] = (R[i]+G[i]+B[i])/3; }
  shFlat.fill(0); for(let y=1;y<LH-1;y++) for(let x=1;x<LW-1;x++){ const i = y*LW+x; shFlat[i] = Math.abs(shLum[i+1]-shLum[i-1]) + Math.abs(shLum[i+LW]-shLum[i-LW]) < .14 ? 1 : 0; }
  if(shRuns++ % 10 === 0) shFitted = fitWall(near); if(!shFitted){ shMark.fill(0); return false; }
  for(let i=0;i<N;i++){ const a = R[i]-shFit[0][i], b = G[i]-shFit[1][i], c = B[i]-shFit[2][i], m = -(a+b+c)/3, sp = Math.max(a,b,c)-Math.min(a,b,c); shCls[i] = m > 1.4 || m < -.35 || sp > .2+.4*Math.max(0,m) ? 2 : m > .1 ? 1 : 0; }
  shTex.fill(0); for(let y=0;y<LH;y++) for(let x=0;x<LW;x++){ const i = y*LW+x;                             // a shadow's edge only ever goes one way; brightness that goes up and down again is a pattern: a poster, lettering, cloth
    if(x > 1 && x < LW-2){ const a = shLum[i-2], b = shLum[i-1], c = shLum[i], d = shLum[i+1], e = shLum[i+2]; if(Math.abs(a-b)+Math.abs(b-c)+Math.abs(c-d)+Math.abs(d-e)-Math.abs(a-e) > .24) shTex[i] = 1; }
    if(y > 1 && y < LH-2){ const a = shLum[i-2*LW], b = shLum[i-LW], c = shLum[i], d = shLum[i+LW], e = shLum[i+2*LW]; if(Math.abs(a-b)+Math.abs(b-c)+Math.abs(c-d)+Math.abs(d-e)-Math.abs(a-e) > .24) shTex[i] = 1; } }
  for(let i=0;i<N;i++) if(shTex[i]) shCls[i] = 2;
  shCore.fill(0); for(let y=2;y<LH-2;y++) for(let x=2;x<LW-2;x++){ const i = y*LW+x; if(shCls[i] !== 1) continue; let ok = 0; for(let v=-1;v<=1;v++) for(let u=-1;u<=1;u++){ const k = i+v*LW+u; ok += shCls[k] === 1 && shFlat[k] ? 1 : 0; } shCore[i] = ok >= 8 ? 1 : 0; }   // smooth and wide: lettering, posters and edges never qualify
  for(const y of [0,1,LH-2,LH-1]) for(let x=0;x<LW;x++) shCore[y*LW+x] = shCore[(y < 2 ? 2 : LH-3)*LW+x]; for(let y=0;y<LH;y++) for(const x of [0,1,LW-2,LW-1]) shCore[y*LW+x] = shCore[y*LW+(x < 2 ? 2 : LW-3)];
  const seen = new Uint8Array(N); growMask(near, shTmp, 5); let out = 0;                                   // spread out from beside you, through smooth shade only, one patch at a time
  for(let s0=0;s0<N;s0++){ if(seen[s0] || !shCore[s0] || !(near[s0] || shTmp[s0])) continue;
    const q = [s0]; let sum = 0; seen[s0] = 1; for(let h=0;h<q.length;h++){ const i = q[h], x = i%LW; for(let c=0;c<3;c++) sum += (shFit[c][i]-shLog[c][i])/3; for(const k of [x > 0 ? i-1 : -1, x < LW-1 ? i+1 : -1, i-LW, i+LW]) if(k >= 0 && k < N && !seen[k] && shCore[k]){ seen[k] = 1; q.push(k); } }
    if(q.length < 12 || sum/q.length < .27) for(const i of q) seen[i] = 2; else out += q.length; }         // a cast shadow is clearly darker; gentle shading of the wall is left alone
  const good = out < N*.45; for(let i=0;i<N;i++){ shKeep[i] = Math.max(good && seen[i] === 1 ? 1 : 0, shKeep[i]*.9-.01); shC[i] = shKeep[i] > .25 ? 1 : 0; }
  growMask(shC, shTmp, 3); for(let i=0;i<N;i++) shMark[i] = shTmp[i] > 0 && !shTex[i] ? 1 : 0;                         // the soft edge of the shadow, and up to the outline of whatever it falls behind
  let edge = []; for(let i=0;i<N;i++) if(shMark[i]) edge.push(i);
  for(let step=0;step<14 && edge.length;step++){ const nx = []; for(const i of edge){ const x = i%LW; for(const k of [x > 0 ? i-1 : -1, x < LW-1 ? i+1 : -1, i-LW, i+LW]) if(k >= 0 && k < N && !shMark[k] && shCls[k] === 1){ shMark[k] = 1; nx.push(k); } } edge = nx; }   // and on until lit wall is reached
  for(let i=0;i<N;i++) shC[i] = shMark[i]; growMask(shC, shTmp, 2); for(let i=0;i<N;i++) shC[i] = 1-shTmp[i]; growMask(shC, shTmp, 2);          // fill small holes, so no specks of shadow are left
  for(let i=0;i<N;i++) if(!shTmp[i]) shMark[i] = 1;
  for(let i=0;i<N;i++) shC[i] = shMark[i]; growMask(shC, shTmp, 2); for(let i=0;i<N;i++) if(shTmp[i] && !shMark[i] && shFit[1][i]-shLog[1][i] > .8) shMark[i] = 1;     // reach just under a dark object's outline; the finer matte then finds the exact edge
  let lit = 0, any = 0; for(let i=LW;i<N-LW;i++) if(shMark[i]){ any++; if((!shMark[i-1] && shCls[i-1] === 0) || (!shMark[i+1] && shCls[i+1] === 0) || (!shMark[i-LW] && shCls[i-LW] === 0) || (!shMark[i+LW] && shCls[i+LW] === 0)) lit++; }
  if(any && lit < 8){ shMark.fill(0); return false; }                                                     // no lit wall beside it to copy from
  return true;
}
const shadeC = mk(320,180), shadeCtx = shadeC.getContext('2d'), shadeImg = shadeCtx.createImageData(320,180);
function buildShade(){                                                                                   // finer matte: inside the marked area, repaint wall (lit or shaded) but not the dark object next to it
  halfCtx.clearRect(0,0,320,180); halfCtx.drawImage(sentC,0,0,320,180); const px = halfCtx.getImageData(0,0,320,180).data, d = shadeImg.data;
  for(let y=0;y<180;y++) for(let x=0;x<320;x++){ const i = y*320+x, c = (y>>1)*LW+(x>>1); let a = 0;
    if(shMark[c]){ const u = shFit[0][c]-Math.log(px[i*4]+6), v = shFit[1][c]-Math.log(px[i*4+1]+6), w = shFit[2][c]-Math.log(px[i*4+2]+6), m = (u+v+w)/3, sp = Math.max(u,v,w)-Math.min(u,v,w);
      a = clamp01((1.75-m)/.35)*clamp01((.42+.45*Math.max(0,m)-sp)/.15)*clamp01((m+.5)/.15); }
    d[i*4+3] = a*255; }
  shadeCtx.putImageData(shadeImg,0,0);
}
const relNear = new Float32Array(LW*LH), rId = new Int32Array(LW*LH), rNb = new Int32Array(LW*LH*4), rW = new Float32Array(LW*LH*4), rN = new Uint8Array(LW*LH), rRhs = new Float32Array(LW*LH);
const fillMade = new Uint8Array(LW*LH);                                                                // cells whose picture was made up, not seen
const sameHue = (p,a,b) => { const r = (p[a]+8)/(p[b]+8), g = (p[a+1]+8)/(p[b+1]+8), l = (p[a+2]+8)/(p[b+2]+8), m = (r+g+l)/3; return m > .6 && m < 1.65 && Math.max(r,g,l)-Math.min(r,g,l) < .09*m; };   // only brighter or darker: a copied bit of shadow, not a real edge
function relight(){
  const N = LW*LH, live = lowOf(sentC), plate = lowOf(tinyC, fillC, plateC), first = !RELIT.ready;  RELIT.ready = true; if(first){ shKeep.fill(0); shRuns = 0; }
  for(let i=0;i<N;i++) relIn[i] = personDil[i] > .12 ? 1 : 0;
  growMask(relIn, relR, RELIT.reach); growMask(relIn, relSoft, RELIT.reach-5); growMask(relIn, relNear, 2);
  const shade = findShadow(live, plate, relSoft); if(shade) for(let i=0;i<N;i++) if(shMark[i]) relR[i] = 1;
  let n = 0; for(let odd=0;odd<2;odd++) for(let i=0;i<N;i++) if(relR[i] > 0 && (((i%LW)+((i/LW)|0))&1) === odd) rId[n++] = i;
  if(n > N*.97) return false;                                                                            // nothing of the room left to take colours from
  relE.fill(0);
  for(let q=0;q<n;q++){ const i = rId[q], x = i%LW, mi = shade && shMark[i]; let k4 = q*4, m = 0, top = 0;
    for(let z=0;z<4;z++){ const k = z === 0 ? (x > 0 ? i-1 : -1) : z === 1 ? (x < LW-1 ? i+1 : -1) : z === 2 ? i-LW : i+LW; if(k < 0 || k >= N) continue;
      const mk_ = shade && shMark[k]; if(mi !== mk_ && (shCls[mi ? k : i] === 2 || (shCls[mi ? k : i] === 1 && !relR[k]))) continue;                 // repainted shadow takes its colour from lit wall only, never from an object or its dark rim
      const df = Math.max(Math.abs(plate[i*4]-plate[k*4]), Math.abs(plate[i*4+1]-plate[k*4+1]), Math.abs(plate[i*4+2]-plate[k*4+2])), w = mi || mk_ || ((fillMade[i] || fillMade[k]) && sameHue(plate,i*4,k*4)) ? 0 : sstep((df-RELIT.edge)/RELIT.edge);     // the edge of a shadow is not an edge of the room
      rNb[k4+m] = k; rW[k4+m] = w; m++; if(w > top) top = w; }
    rN[q] = m; relE[i] = top; }
  growMask(relE, relE2, 2);                                                                              // cells near a real edge keep the detailed picture; plain wall uses the smooth solution, which cannot show hairline seams
  const hold = shFitted ? 0 : .015;                                                                        // several colours: stay near the colours that were seen, so one wall never glows onto the next
  for(let c=0;c<3;c++){ const U = relS[c];
    let mean = 0, mn = 0; if(first){ for(let i=0;i<N;i++) if(!relR[i]){ mean += live[i*4+c]; mn++; } mean /= mn||1; }
    for(let i=0;i<N;i++) if(!relR[i]) U[i] = live[i*4+c]; else if(first) U[i] = shade ? Math.max(0,Math.min(255,Math.exp(shFit[c][i])-6)) : fillDone ? plate[i*4+c] : mean;
    for(let q=0;q<n;q++){ const i = rId[q], k4 = q*4; let r = 0; for(let k=0;k<rN[q];k++) if(rW[k4+k] > 0) r += rW[k4+k]*(plate[i*4+c]-plate[rNb[k4+k]*4+c]); rRhs[q] = r+hold*plate[i*4+c]; }
    for(let it=first ? 160 : 24; it>0; it--) for(let q=0;q<n;q++){ const m = rN[q]; if(!m) continue; const i = rId[q], k4 = q*4; let v = rRhs[q]; for(let k=0;k<m;k++) v += U[rNb[k4+k]]; U[i] += 1.9*(v/(m+hold)-U[i]); } }   // red-black over-relaxation; later frames start from the previous answer
  for(let i=0;i<N;i++){ const a = i*4, mk_ = shade && shMark[i];
    for(let c=0;c<3;c++){ const d = Math.max(0,Math.min(255,relS[c][i]))-plate[a+c]; addImg.data[a+c] = d > 0 ? d : 0; subImg.data[a+c] = d < 0 ? -d : 0; flatImg.data[a+c] = relS[c][i]; }
    flatImg.data[a+3] = mk_ ? 255 : relR[i] ? 255*(1-Math.min(1,relE2[i]*1.5)) : 0;
    addImg.data[a+3] = subImg.data[a+3] = 255; haloImg.data[a+3] = relSoft[i] && !(shade && shCls[i] === 2 && !relNear[i]) ? 255 : 0; }              // furniture and posters near you stay live unless you are in front of them
  addCtx.putImageData(addImg,0,0); subCtx.putImageData(subImg,0,0); haloCtx.putImageData(haloImg,0,0); flatCtx.putImageData(flatImg,0,0);
  if(shade) buildShade(); else shadeCtx.clearRect(0,0,320,180); return true;
}
const patchC = mk(W,H), patchCtx = patchC.getContext('2d'), haloUp = mk(320,180), haloUpCtx = haloUp.getContext('2d');
function buildPatch(){                                                                                   // learned background + relighting, once per new mask
  if(room.ok){ let fits = false; const first = !RELIT.ready; try { fits = roomPatch(first); } catch(e){ console.warn('room picture failed', e); }
    if(fits){ patchCtx.globalCompositeOperation = 'source-over'; patchCtx.drawImage(roomFitC,0,0); for(const c of [haloCtx,haloUpCtx]){ c.fillStyle = '#000'; c.fillRect(0,0,320,180); } RELIT.ready = true; RELIT.mask = maskCount; RELIT.at = frameNow; return; }
    roomForget(); if(!stageEl.classList.contains('call')) roomSay('The camera has moved, so the saved room no longer fits. Press R to scan it again.', 6000); }
  const g = patchCtx; g.globalCompositeOperation = 'source-over'; g.fillStyle = '#0b0d12'; g.fillRect(0,0,W,H); let ok = false; try { ok = relight(); } catch(e){ console.warn('relighting failed', e); }
  g.drawImage(tinyC,0,0,W,H); g.drawImage(fillC,0,0,W,H); g.drawImage(plateC,0,0,W,H);
  if(ok){ g.globalCompositeOperation = 'lighter'; g.drawImage(addC,0,0,W,H); g.globalCompositeOperation = 'difference'; g.drawImage(subC,0,0,W,H); g.globalCompositeOperation = 'source-over'; g.drawImage(flatC,0,0,W,H); }
  haloUpCtx.clearRect(0,0,320,180); if(ok){ haloUpCtx.filter = 'blur(7px)'; haloUpCtx.drawImage(haloC,0,0,320,180); haloUpCtx.filter = 'blur(1.2px)'; haloUpCtx.drawImage(shadeC,0,0); haloUpCtx.filter = 'none'; }
  RELIT.mask = maskCount; RELIT.at = frameNow;
}

// ---------- any background ----------
// 1) The real room. When nobody is in view, a sharp picture of the empty room is kept. While you are hidden it is matched to the live exposure and shown, so any background works
//    and your shadow goes with you. It stays in this browser (localStorage) and is dropped when the camera no longer points at the same scene.
const emptyC = mk(W,H), emptyCtx = emptyC.getContext('2d',{willReadFrequently:true}), roomSmall = mk(320,180), roomAcc = {n:0, sum:null, prev:null, still:0};
const room = {ok:false, bad:0, dx:0, dy:0, curve:null, px:null, low:null, manual:0, msg:''};
const roomBtn = document.getElementById('scan'), roomNote = document.getElementById('scannote');
function roomState(){ roomBtn.textContent = room.manual ? '✕ Cancel' : room.ok ? '📷 Room ✓' : '📷 Scan room'; roomBtn.title = 'Take a picture of the empty room, so hiding you works on any background (R). It never leaves this computer.'; }
function roomSay(t, ms = 0){ clearTimeout(roomSay.t); roomNote.textContent = t; roomNote.style.display = t ? 'block' : 'none'; if(ms) roomSay.t = setTimeout(() => roomSay(''), ms); }
function roomUse(save){
  room.px = emptyCtx.getImageData(0,0,W,H).data; room.low = lowOf(emptyC).slice(); room.ok = true; room.bad = 0; room.curve = null; room.dx = room.dy = 0; roomState();
  if(save) try { localStorage.setItem('room', emptyC.toDataURL('image/jpeg',.92)); } catch(e){ console.warn('room picture not saved for next time', e.message); }
}
function roomForget(){ room.ok = false; room.px = null; try { localStorage.removeItem('room'); } catch(e){} roomState(); }
function roomLoad(){ let u = null; try { u = localStorage.getItem('room'); } catch(e){} if(!u) return; const im = new Image(); im.onload = () => { if(!room.ok){ emptyCtx.drawImage(im,0,0,W,H); roomUse(false); } }; im.src = u; }
function roomScan(){ if(room.manual){ room.manual = 0; roomSay(''); } else { room.manual = performance.now(); roomAcc.n = roomAcc.still = roomAcc.wait = 0; roomSay('Step completely out of view'); } roomState(); }
function roomWatch(handsSeen){                                                                            // after every mask: is the room empty and still? then photograph it
  if(jutsus.length){ roomAcc.n = roomAcc.still = roomAcc.wait = 0; return; }
  let some = 0; for(let i=0;i<LW*LH;i++) if(personLow[i] > .5) some++; room.some = some;
  const now = performance.now(), A = roomAcc, empty = !handsSeen && some < LW*LH*(room.manual ? .012 : .002), px = lowOf(sentC); let mv = 0;
  if(A.prev) for(let i=0;i<LW*LH;i+=3) if(Math.abs(px[i*4+1]-A.prev[i*4+1]) > 12) mv++; const still = A.prev && mv < LW*LH/3*.01; A.prev = px.slice(); room.mv = mv;
  if(!empty || !still){ A.still = 0; A.n = 0; A.wait = 0; if(room.manual && now-room.manual > 40000){ room.manual = 0; roomState(); roomSay('I could still see someone, or something kept moving. Try again.', 5000); } else if(room.manual) roomSay(empty ? 'Hold on, something is still moving' : 'Step completely out of view'); return; }
  if(!A.still) A.still = now; if(now-A.still < (room.manual ? 1000 : 1500)) return;                          // let the exposure settle first
  if(!room.manual && A.done && now-A.done < 60000 && room.ok) return;
  if(room.manual) roomSay('Hold still, taking the picture…');
  if(!A.full) return; if(A.wait){ if(++A.wait > 3) roomKeep(A, now); return; }                                 // collected: keep it only if the next frames are empty too, so nobody walking in is caught
  const d = roomTmp.getImageData(0,0,W,H).data; if(!A.n || !A.sum){ A.sum = new Float32Array(W*H*3); A.n = 0; }
  for(let i=0,k=0;i<d.length;i+=4){ A.sum[k++] += d[i]; A.sum[k++] += d[i+1]; A.sum[k++] += d[i+2]; } if(!A.n) A.from = now; if(++A.n < 8 && !(A.n >= 3 && now-A.from > 1000)) return; A.wait = 1;                                              // averaged, so it has no camera noise
}
function roomKeep(A, now){
  const o = emptyCtx.createImageData(W,H); for(let i=0,k=0;i<o.data.length;i+=4){ o.data[i] = A.sum[k++]/A.n+.5; o.data[i+1] = A.sum[k++]/A.n+.5; o.data[i+2] = A.sum[k++]/A.n+.5; o.data[i+3] = 255; }
  emptyCtx.putImageData(o,0,0); A.sum = null; A.n = A.wait = 0; A.done = now; roomUse(true); if(room.manual) roomSay('Room saved ✓ You can come back', 4000); room.manual = 0; roomState();
}
const roomTmpC = mk(W,H), roomTmp = roomTmpC.getContext('2d',{willReadFrequently:true}), roomFitC = mk(W,H), roomFit = roomFitC.getContext('2d');
function greyOf(c){ halfCtx.clearRect(0,0,320,180); halfCtx.drawImage(c,0,0,320,180); const d = halfCtx.getImageData(0,0,320,180).data, g = new Float32Array(320*180); for(let i=0;i<g.length;i++) g[i] = Math.log(d[i*4]+d[i*4+1]+d[i*4+2]+20); return g; }
function roomAlign(near){                                                                                // the camera may have been nudged since: find the small shift that lines up the edges
  const a = greyOf(emptyC), b = greyOf(sentC), pts = []; for(let y=14;y<166;y+=2) for(let x=14;x<306;x+=2){ if(near[(y>>1)*LW+(x>>1)]) continue; const i = y*320+x, gx = b[i+1]-b[i-1], gy = b[i+320]-b[i-320]; if(gx*gx+gy*gy > .012) pts.push(i,gx,gy); }
  if(pts.length < 120) return [0,0];
  const cost = (dx,dy) => { let s = 0; for(let q=0;q<pts.length;q+=3){ const i = pts[q]-dx-dy*320; s += Math.min(.3,Math.abs(a[i+1]-a[i-1]-pts[q+1])+Math.abs(a[i+320]-a[i-320]-pts[q+2])); } return s; };
  let bx = 0, by = 0, bc = cost(0,0)*.97; for(let y=-10;y<=10;y++) for(let x=-10;x<=10;x++){ const c = cost(x,y); if(c < bc){ bc = c; bx = x; by = y; } }
  const c0 = cost(bx,by), sub = (l,r) => Math.max(-.5,Math.min(.5,(l-r)/(2*(l+r-2*c0)||1))); return bx || by ? [bx+sub(cost(bx-1,by),cost(bx+1,by)), by+sub(cost(bx,by-1),cost(bx,by+1))] : [0,0];
}
function roomPatch(first){                                                                               // the empty room in the light of this moment, into roomFitC; false = it no longer fits
  const N = LW*LH, live = lowOf(sentC); for(let i=0;i<N;i++) relIn[i] = personDil[i] > .12 ? 1 : 0; growMask(relIn, relSoft, 8);
  if(first){ const [x,y] = roomAlign(relSoft); room.dx = x*4; room.dy = y*4; roomTmp.drawImage(emptyC,0,0); roomTmp.drawImage(emptyC,room.dx,room.dy); room.low = lowOf(roomTmpC).slice(); room.px = roomTmp.getImageData(0,0,W,H).data; room.curve = null; }
  const cv = [], P = []; for(let i=0;i<N;i++) if(!relSoft[i]) P.push(i); if(P.length < 200) return !!room.curve || (roomFit.drawImage(roomTmpC,0,0), true);
  let bad = 0; const res = new Float32Array(P.length);
  for(let c=0;c<3;c++){ let a = 0, b = 1; const X = P.map(i => Math.log(room.low[i*4+c]+8)), Y = P.map(i => Math.log(live[i*4+c]+8)), mid = Y.map((v,q) => v-X[q]).sort((p,q) => p-q)[P.length>>1]; a = mid;
    for(let it=0;it<6;it++){ let w = 0, sx = 0, sy = 0, xx = 0, xy = 0; for(let q=0;q<X.length;q++){ const r = Y[q]-a-b*X[q], k = Math.abs(r) > .25 ? 0 : 1/(1+(r/.05)*(r/.05)); w += k; sx += k*X[q]; sy += k*Y[q]; xx += k*X[q]*X[q]; xy += k*X[q]*Y[q]; }
      if(w < 20) break; const mx = sx/w, my = sy/w, vx = xx/w-mx*mx, s = (xy/w-mx*my+.02)/(vx+.02); b = Math.max(.7,Math.min(1.4,s)); a = my-b*mx; }                     // brightness and contrast, ignoring shadow and moved things
    cv.push(a,b); for(let q=0;q<X.length;q++) res[q] = Math.max(res[q],Math.abs(Y[q]-a-b*X[q])); }
  for(const r of res) if(r > .35) bad++; if(first && bad > P.length*.3) return false;
  const old = room.curve, k = old ? .35 : 1, nw = cv.map((v,i) => old ? old[i]+(v-old[i])*k : v), at = (q,c,v) => Math.exp(q[c*2]+q[c*2+1]*Math.log(v+8))-8;
  if(old && [0,1,2].every(c => [40,130,230].every(v => Math.abs(at(nw,c,v)-at(room.drawn,c,v)) < 1.2))){ room.curve = nw; return true; }   // light unchanged: nothing to redraw
  room.curve = nw; room.drawn = nw; const L = [0,1,2].map(c => Uint8ClampedArray.from({length:256},(_,v) => at(nw,c,v))), o = room.img || (room.img = roomFit.createImageData(W,H)), d = o.data, s = room.px;
  for(let i=0;i<d.length;i+=4){ d[i] = L[0][s[i]]; d[i+1] = L[1][s[i+1]]; d[i+2] = L[2][s[i+2]]; d[i+3] = 255; } roomFit.putImageData(o,0,0); return true;
}
// 2) No picture of the room yet: the part behind you is worked out from what is around it. Small pieces of the visible background are copied inwards, strongest lines first
//    (exemplar-based inpainting, Criminisi et al. 2004, own implementation), so wall edges, shelves and patterns carry on behind you. Runs in a worker, never during an effect.
const fillC = mk(640,360), fillCtx = fillC.getContext('2d'); let fillWork = null, fillDone = 0, fillBusy = false, fillAt = 0, fillHole = -1;
function smartFill(){
  if(fillBusy || (!EXT && fillUrl[0] === '.') || room.ok || (jutsus.length && fillAt) || plateTicks < 4) return; const now = performance.now(); if(fillAt && now-fillAt < (plateTicks < 40 ? 1500 : 5000)) return;
  if(!fillWork){ try { fillWork = new Worker(fillUrl); fillWork.onmessage = e => { fillBusy = false; if(e.data) fillCtx.putImageData(new ImageData(new Uint8ClampedArray(e.data.pic),640,360),0,0), fillMade.set(e.data.made); fillDone++; }; fillWork.onerror = e => { console.warn('background fill failed', e.message); }; } catch(e){ fillBusy = true; return; } }
  const d = plateCtx.getImageData(0,0,640,360).data; fillBusy = true; fillAt = now; fillWork.postMessage(d.buffer,[d.buffer]);
}

let dimNow = 1;                                                            // the camera picture is only dimmed while a glowing effect needs it
function drawCover(amount){
  if(amount <= .01 || !segmenter || plateTicks < 3){ if(!jutsus.some(x => x.vanish)) RELIT.ready = false; return; }
  buildDissolve(amount);
  const c = coverCtx;
  c.globalCompositeOperation='source-over'; c.globalAlpha=1; c.clearRect(0,0,W,H);
  if(!RELIT.ready || (RELIT.mask !== maskCount && frameNow - RELIT.at > 80)) buildPatch();
  c.drawImage(dissUp,0,0,W,H);                                                              // where the body has gone ...
  const around = sstep((amount-.45)/.5); if(around > 0){ c.globalAlpha = around; c.drawImage(haloUp,0,0,W,H); c.globalAlpha = 1; }   // ... and, once it is going, your real shadow around it
  c.globalCompositeOperation='source-in'; c.drawImage(patchC,0,0);
  c.globalCompositeOperation='source-atop'; c.fillStyle=`rgba(0,0,0,${1-dimNow})`; c.fillRect(0,0,W,H);   // same dimming as the video
  c.globalCompositeOperation='source-over';
  ctx.drawImage(coverC,0,0);
  ctx.globalCompositeOperation='lighter'; ctx.globalAlpha=.85; ctx.drawImage(edgeUp,0,0,W,H);     // glowing ember edge
  ctx.globalAlpha=1; ctx.globalCompositeOperation='source-over';
  if(dissStyle.shadow && amount > .9){ ctx.save(); ctx.filter = 'blur(22px)'; ctx.globalAlpha = dissStyle.shadow*sstep((amount-.9)/.1); ctx.drawImage(dissUp,0,0,W,H); ctx.restore(); }   // faint shadow of where you stood
}
function vanishAmount(e, d, vt = {start:.3, up:2.6, down:2.8}){
  d -= vt.tail || 0;                                                       // time left over after you are back
  const up = Math.max(0,Math.min(1,(e-vt.start)/vt.up)), down = Math.max(0,Math.min(1,(d-e)/vt.down)), t = Math.min(up,down);
  return t*t*(3-2*t);
}

// ---------- optional green-screen crow clip (bring your own; only use clips you are licensed to use, e.g. CC0) ----------
const keyC = mk(960,540);
let kgl = null, kInit = false;                       // created on demand so the page does not hold a WebGL context it may never use
let keyVid = null, keyReady = false, keyMode = +(localStorage.getItem('keyMode') || 0), kModeLoc = null;
const keyStateEl = document.getElementById('keystate');
function initKeyGL(){
  if(kInit) return !!kgl; kInit = true;
  kgl = keyC.getContext('webgl', {premultipliedAlpha:true, alpha:true, antialias:false});
  if(!kgl) return false;
  const sh = (t, src) => { const x = kgl.createShader(t); kgl.shaderSource(x, src); kgl.compileShader(x); return x; };
  const pr = kgl.createProgram();
  kgl.attachShader(pr, sh(kgl.VERTEX_SHADER, 'attribute vec2 a; varying vec2 v; void main(){ v = a*.5+.5; gl_Position = vec4(a,0.,1.); }'));
  kgl.attachShader(pr, sh(kgl.FRAGMENT_SHADER, `precision mediump float; varying vec2 v; uniform sampler2D t; uniform float m;
    void main(){
      vec3 c = texture2D(t, v).rgb; float a = 1.0;
      if(m < .5){ float g = c.g - max(c.r,c.b); a = 1.0 - smoothstep(.08,.28,g); c.g = min(c.g, max(c.r,c.b)); }          // green screen + spill removal
      else if(m < 1.5){ float b = c.b - max(c.r,c.g); a = 1.0 - smoothstep(.08,.28,b); c.b = min(c.b, max(c.r,c.g)); }    // blue screen
      else if(m < 2.5){ float l = dot(c, vec3(.299,.587,.114)); a = 1.0 - smoothstep(.55,.9,l); }                          // dark subject on white
      else { float l = max(c.r,max(c.g,c.b)); a = smoothstep(.05,.4,l); }                                                  // bright subject on black
      gl_FragColor = vec4(c*a, a);
    }`));
  kgl.linkProgram(pr); kgl.useProgram(pr);
  kgl.bindBuffer(kgl.ARRAY_BUFFER, kgl.createBuffer());
  kgl.bufferData(kgl.ARRAY_BUFFER, new Float32Array([-1,-1,1,-1,-1,1,1,1]), kgl.STATIC_DRAW);
  const loc = kgl.getAttribLocation(pr,'a'); kgl.enableVertexAttribArray(loc); kgl.vertexAttribPointer(loc,2,kgl.FLOAT,false,0,0);
  kgl.bindTexture(kgl.TEXTURE_2D, kgl.createTexture());
  for(const [k,v] of [[kgl.TEXTURE_WRAP_S,kgl.CLAMP_TO_EDGE],[kgl.TEXTURE_WRAP_T,kgl.CLAMP_TO_EDGE],[kgl.TEXTURE_MIN_FILTER,kgl.LINEAR],[kgl.TEXTURE_MAG_FILTER,kgl.LINEAR]]) kgl.texParameteri(kgl.TEXTURE_2D,k,v);
  kgl.pixelStorei(kgl.UNPACK_FLIP_Y_WEBGL, true);
  kModeLoc = kgl.getUniformLocation(pr,'m'); kgl.viewport(0,0,960,540);
  return true;
}
const idb = {
  open(){ return new Promise((res,rej) => { const r = indexedDB.open('hand-fx',1); r.onupgradeneeded = () => r.result.createObjectStore('assets'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); },
  async run(mode, fn){ const db = await this.open(); return new Promise((res,rej) => { const q = fn(db.transaction('assets',mode).objectStore('assets')); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }); },
  get(k){ return this.run('readonly', st => st.get(k)); }, set(k,v){ return this.run('readwrite', st => st.put(v,k)); }, del(k){ return this.run('readwrite', st => st.delete(k)); },
};
function setKeyClip(blob, persist = true){
  if(!initKeyGL()){ keyStateEl.textContent = 'WebGL unavailable'; return Promise.resolve(false); }
  if(keyVid){ keyVid.pause(); URL.revokeObjectURL(keyVid.src); }
  keyReady = false;
  const v = keyVid = Object.assign(document.createElement('video'), {loop:true, muted:true, playsInline:true, preload:'auto'});
  v.src = URL.createObjectURL(blob);
  return new Promise(res => {
    v.onloadeddata = () => { keyReady = true; keyStateEl.textContent = 'clip ✓'; res(true); };
    v.onerror = () => { keyReady = false; keyStateEl.textContent = 'cannot read that video'; res(false); };
    v.load();
  }).then(ok => { if(ok && persist) idb.set('crows', blob).catch(() => {}); return ok; });
}
function renderKey(){
  kgl.texImage2D(kgl.TEXTURE_2D,0,kgl.RGBA,kgl.RGBA,kgl.UNSIGNED_BYTE,keyVid);
  kgl.uniform1f(kModeLoc, keyMode); kgl.clearColor(0,0,0,0); kgl.clear(kgl.COLOR_BUFFER_BIT); kgl.drawArrays(kgl.TRIANGLE_STRIP,0,4);
}
function drawKeyed(e, d){
  if(!keyReady) return;
  if(keyVid.paused) keyVid.play().catch(() => {});
  if(keyVid.readyState < 2) return;
  renderKey();
  ctx.globalAlpha = Math.max(0, Math.min(1, e/.35, (d-e)/.9));
  ctx.globalCompositeOperation = keyMode === 3 ? 'lighter' : 'source-over';
  ctx.drawImage(keyC,0,0,W,H);
  ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
}
{
  const sel = document.getElementById('keymode'); sel.value = String(keyMode);
  sel.onchange = () => { keyMode = +sel.value; localStorage.setItem('keyMode', keyMode); };
  const file = document.getElementById('keyfile');
  file.onchange = () => { if(file.files[0]) setKeyClip(file.files[0]); file.value = ''; };
  document.getElementById('keyclear').onclick = () => { if(keyVid){ keyVid.pause(); } keyVid = null; keyReady = false; keyStateEl.textContent = ''; idb.del('crows').catch(() => {}); };
  addEventListener('dragover', e => e.preventDefault());
  addEventListener('drop', e => { e.preventDefault(); const f = e.dataTransfer.files[0]; if(f && f.type.startsWith('video/')) setKeyClip(f); });
  idb.get('crows').then(b => { if(b) setKeyClip(b, false); }).catch(() => {});
}

// ---------- synthesized sound (no samples: everything is generated, so there is nothing to license) ----------
let actx = null, master = null, noiseBuf = null, muted = false;
const muteBtn = document.getElementById('mute');
function audioInit(){
  if(actx) return;
  try {
    actx = new (window.AudioContext || window.webkitAudioContext)();
    master = actx.createGain(); master.gain.value = muted ? 0 : .55; master.connect(actx.destination);
    noiseBuf = actx.createBuffer(1, actx.sampleRate*2, actx.sampleRate);
    const d = noiseBuf.getChannelData(0); for(let i=0;i<d.length;i++) d[i] = Math.random()*2-1;
  } catch(e){ actx = null; }
}
function setMuted(m){ muted = m; if(master) master.gain.value = m ? 0 : .55; muteBtn.textContent = m ? '🔇' : '🔊'; }
muteBtn.onclick = () => setMuted(!muted);
addEventListener('keydown', e => { if(e.key === 'm' || e.key === 'M') setMuted(!muted); });
async function setCawSound(blob, persist = true){
  audioInit(); if(!actx) return;
  try { cawBuf = await actx.decodeAudioData(await blob.arrayBuffer()); if(persist) idb.set('cawsound', blob).catch(() => {}); keyStateEl.textContent = 'sound ✓'; }
  catch(e){ keyStateEl.textContent = 'cannot read that audio'; }
}
document.getElementById('cawfile').onchange = e => { const f = e.target.files[0]; if(f) setCawSound(f); e.target.value = ''; };
idb.get('cawsound').then(b => { if(b) document.addEventListener('click', () => setCawSound(b, false), {once:true}); }).catch(() => {});
const noiseSrc = () => { const n = actx.createBufferSource(); n.buffer = noiseBuf; n.loop = true; return n; };
let cawBuf = null, airBus = null;                                                                        // cawBuf: optional recording you load yourself
function makeAir(){                                                                                       // a little outdoor echo so calls sit in a space
  airBus = actx.createGain(); airBus.gain.value = 1;
  const dl = actx.createDelay(.5); dl.delayTime.value = .17; const fb = actx.createGain(); fb.gain.value = .28;
  const lp = actx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2400;
  airBus.connect(master); airBus.connect(dl); dl.connect(lp); lp.connect(fb); fb.connect(dl); lp.connect(master);
}
const crushCurve = (() => { const c = new Float32Array(1024); for(let i=0;i<1024;i++){ const x = i/512-1; c[i] = Math.tanh(x*3.2); } return c; })();
function caw(t, pitch = 1, vol = .2, len = 1){                                                            // one "caw": a rough, pulsed, formant-shaped call
  if(!airBus) makeAir();
  if(cawBuf){                                                                                             // user-supplied recording, varied per call
    const s = actx.createBufferSource(); s.buffer = cawBuf; s.playbackRate.value = pitch*rand(.92,1.1);
    const g = actx.createGain(); g.gain.value = vol*3; s.connect(g); g.connect(airBus); s.start(t); return;
  }
  const dur = (.24 + rand(0,.12))*len, f0 = rand(430,560)*pitch;
  const o = actx.createOscillator(); o.type = 'sawtooth';
  const n = 24, curve = new Float32Array(n);                                                              // pitch: quick rise, long fall, with jitter
  for(let i=0;i<n;i++){ const u = i/(n-1); curve[i] = f0*(u < .14 ? .78+1.5*u/.14*.28 : 1.06 - .5*(u-.14)/.86) * (1 + rand(-.025,.025)); }
  o.frequency.setValueCurveAtTime(curve, t, dur);
  const noise = noiseSrc(), nb = actx.createBiquadFilter(); nb.type = 'bandpass'; nb.frequency.value = 1700*pitch; nb.Q.value = .9;
  const ng = actx.createGain(); ng.gain.value = .55; noise.connect(nb); nb.connect(ng);
  const pulse = actx.createGain(); pulse.gain.value = .5;                                                 // glottal pulsing = the rasp
  const lfo = actx.createOscillator(); lfo.type = 'square'; lfo.frequency.value = rand(70,105);
  const lg = actx.createGain(); lg.gain.value = .5; lfo.connect(lg); lg.connect(pulse.gain);
  const mix = actx.createGain(); o.connect(mix); ng.connect(mix);
  const ws = actx.createWaveShaper(); ws.curve = crushCurve; mix.connect(pulse); pulse.connect(ws);
  const out = actx.createGain(), env = actx.createGain();
  for(const [fq,q,gn] of [[720*pitch,5,1],[1350*pitch,6,.8],[2700*pitch,5,.45]]){
    const f = actx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = fq; f.Q.value = q;
    const g = actx.createGain(); g.gain.value = gn; ws.connect(f); f.connect(g); g.connect(out);
  }
  env.gain.setValueAtTime(0,t); env.gain.linearRampToValueAtTime(vol,t+.025); env.gain.setValueAtTime(vol*.9,t+dur*.55); env.gain.exponentialRampToValueAtTime(.001,t+dur);
  out.connect(env); env.connect(airBus);
  o.start(t); lfo.start(t); noise.start(t); o.stop(t+dur+.05); lfo.stop(t+dur+.05); noise.stop(t+dur+.05);
}
function cawGroup(t, pitch, vol){ const k = 1 + ((Math.random()*3)|0); for(let i=0;i<k;i++) caw(t + i*rand(.3,.4), pitch*rand(.93,1.07)*(1-i*.03), vol*(1-i*.08)); }   // "caw caw caw"
function flutter(t, dur, vol){                                                                          // wing beats
  const n = noiseSrc(), bp = actx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 900; bp.Q.value = .7;
  const g = actx.createGain(); g.gain.value = vol*.5;
  const lfo = actx.createOscillator(); lfo.frequency.value = 12; const lg = actx.createGain(); lg.gain.value = vol*.5; lfo.connect(lg); lg.connect(g.gain);
  const env = actx.createGain(); env.gain.setValueAtTime(0,t); env.gain.linearRampToValueAtTime(1,t+.4); env.gain.setValueAtTime(1,t+dur-1); env.gain.linearRampToValueAtTime(0,t+dur);
  n.connect(bp); bp.connect(g); g.connect(env); env.connect(master); n.start(t); lfo.start(t); n.stop(t+dur); lfo.stop(t+dur);
}
function whoosh(t){
  const n = noiseSrc(), lp = actx.createBiquadFilter(); lp.type = 'lowpass';
  lp.frequency.setValueAtTime(250,t); lp.frequency.exponentialRampToValueAtTime(3200,t+.7); lp.frequency.exponentialRampToValueAtTime(300,t+1.8);
  const g = actx.createGain(); g.gain.setValueAtTime(0,t); g.gain.linearRampToValueAtTime(.5,t+.6); g.gain.linearRampToValueAtTime(0,t+1.9);
  n.connect(lp); lp.connect(g); g.connect(master); n.start(t); n.stop(t+2);
}
function thud(t){
  const o = actx.createOscillator(); o.frequency.setValueAtTime(85,t); o.frequency.exponentialRampToValueAtTime(34,t+.5);
  const g = actx.createGain(); g.gain.setValueAtTime(.7,t); g.gain.exponentialRampToValueAtTime(.001,t+.6);
  o.connect(g); g.connect(master); o.start(t); o.stop(t+.7);
}
function crowSfx(){
  if(!actx) return;
  if(actx.state === 'suspended') actx.resume();
  const t = actx.currentTime + .03;
  thud(t); whoosh(t); flutter(t+.1, 4.6, .13);
  for(let i=0;i<5;i++) cawGroup(t + .15 + i*.75 + rand(0,.3), rand(.8,1.25), rand(.14,.26));
  for(let i=0;i<3;i++) cawGroup(t + 2.4 + i*.7 + rand(0,.3), rand(1,1.4), .08);                            // distant calls
}
function crowReturnSfx(dur){                                                                              // crows flock back and you re-form
  if(!actx) return;
  const t = actx.currentTime + Math.max(0, dur - 3.0);
  flutter(t, 2.6, .14); whoosh(t + .3);
  for(let i=0;i<4;i++) cawGroup(t + i*.5 + rand(0,.25), rand(.85,1.3), .2 - i*.03);
  thud(t + 2.7);
}

// ---------- anime techniques ----------
const COMBOS = [
  {type:'rasengan',  jp:'螺旋丸',          name:'Rasengan',         color:'#7cf', seq:['Open_Palm','Closed_Fist','Open_Palm'], dur:5000},
  {type:'chidori',   jp:'千鳥',            name:'Chidori',          color:'#9bf', seq:['Pointing_Up','Open_Palm'],             dur:5000},
  {type:'fireball',  jp:'火遁・豪火球の術', name:'Fireball Jutsu',   color:'#fa4', seq:['Closed_Fist','Victory','Open_Palm'],   dur:2400},
  {type:'amaterasu', jp:'天照',            name:'Amaterasu',        color:'#f33', seq:['Thumb_Down','Closed_Fist'],            dur:5500},
  {type:'crows',     jp:'烏分身の術',      name:"Itachi's Crow Substitution", color:'#e33', seq:['Victory','Closed_Fist'], dur:6800},
  {type:'domain',    jp:'領域展開',        name:'Unlimited Void',   color:'#c8f', seq:['ILoveYou','Victory'], alt:[['Thumb_Up','Victory']], dur:6500},
  {type:'tp', tp:'kamui',      jp:'神威',       name:'Kamui',                color:'#c070ff', seq:['ILoveYou', 'Closed_Fist', 'Open_Palm'], dur:1},
  {type:'tp', tp:'slingring',  jp:'スリング・リング', name:'Sling Ring',     color:'#ff9a2a', seq:['ILoveYou', 'Pointing_Up', 'Open_Palm'], dur:1},
];
let seq = [], seqTime = 0, cand = {name:null, since:0}, lastPushed = null;
const jutsus = [], blasts = [];
let frameNow = performance.now();   // the current frame's clock; effects started mid-frame use it so elapsed time is never negative
let banner = null, shakeT = 0, shakeMag = 0, flash = 0, lastHand = null, charge = null;
const seqEl = document.getElementById('seq'), stageEl = document.getElementById('stage');
const ICON = {Open_Palm:'✋',Closed_Fist:'✊',Victory:'✌️',Pointing_Up:'☝️',Thumb_Up:'👍',Thumb_Down:'👎',ILoveYou:'🤟'};

function hint(){
  let best = null;
  for(const c of COMBOS) for(const sq of [c.seq, ...(c.alt||[])]){
    let k = 0; for(const x of seq) if(x === sq[k]) k++;
    if(k > 0 && k < sq.length && (!best || k > best.k)) best = {k, c, sq};
  }
  return best ? `${best.c.name}: next ${ICON[best.sq[best.k]]}` : '';
}
function renderSeq(){
  const h = hint();
  seqEl.innerHTML = (seq.map(x => `<span>${ICON[x]||x}</span>`).join('') || '<em>sign a combo…</em>') + (h ? `<small>${h}</small>` : '');
}

// a combo matches if its signs appear in order at the end of the sequence, tolerating one stray sign between steps
function matches(sq){
  if(seq[seq.length-1] !== sq[sq.length-1]) return false;
  let need = sq.length-2, skips = 0;
  for(let j = seq.length-2; need >= 0 && j >= 0; j--){
    if(seq[j] === sq[need]){ need--; skips = 0; } else if(++skips > 1) return false;
  }
  return need < 0;
}

function drawText(text, x, y, px, color, alpha){
  ctx.save(); ctx.translate(x,y); if(!EXT) ctx.scale(-1,1);          // undo the CSS mirror so text reads correctly (in a call the others see the picture unmirrored)
  ctx.font = `900 ${px}px "Yu Gothic","Hiragino Sans","Noto Sans JP","Meiryo","MS Gothic",sans-serif`;
  ctx.textAlign='center'; ctx.textBaseline='middle'; ctx.globalAlpha=alpha;
  ctx.lineJoin='round'; ctx.lineWidth=px*.14; ctx.strokeStyle='#000'; ctx.strokeText(text,0,0);
  ctx.fillStyle=color; ctx.shadowColor=color; ctx.shadowBlur=px*.3; ctx.fillText(text,0,0);
  ctx.restore();
}

function addShake(mag, secs){ shakeMag = Math.max(shakeMag, mag); shakeT = Math.max(shakeT, secs); }

function startJutsu(c){
  if(c.tp){ startTeleport(c.tp); return; }
  const now = frameNow;
  const h = lastHand || {x:W/2,y:H/2,size:140};
  for(let i=jutsus.length-1;i>=0;i--) if(jutsus[i].type===c.type || (c.type==='crows' && jutsus[i].vanish)) jutsus.splice(i,1);
  jutsus.push({type:c.type, t0:now, dur:c.dur/1000, x:h.x, y:h.y, size:h.size, sx:h.x, sy:h.y});
  banner = {text:c.jp, sub:c.name, color:c.color, t0:now, dur:2400};
  if(c.type==='domain') addShake(14,.6);
  if(c.type==='crows'){
    const j = jutsus[jutsus.length-1]; addShake(8,.4);
    initCrow3D();
    j.crows = []; j.burst = false; j.lastV = 0; j.vanish = true; j.vt = {start:.2, up:1.0, down:1.2}; j.dstyle = DISS_DEFAULT;
    if(c3d.ok){ j.dur = INK.dur; j.vt = INK.vt; j.dstyle = INK_DISS; inkBuild(j); banner = null; }
    if(keyReady) keyVid.currentTime = 0;
    crowSfx(); crowReturnSfx(jutsus[jutsus.length-1].dur);
  }
  if(c.type==='chidori') flash = .5;
}

// Longest matching combo; `wait` is true when another combo is still clearly in progress (so we hold off briefly).
function evaluateCombos(){
  let hit = null, hitLen = 0;
  for(const c of COMBOS) for(const sq of [c.seq, ...(c.alt||[])]) if(sq.length > hitLen && matches(sq)){ hit = c; hitLen = sq.length; }
  if(!hit) return {hit:null, wait:false};
  const wait = COMBOS.some(c => c !== hit && [c.seq, ...(c.alt||[])].some(sq => {
    let k = 0; for(const x of seq) if(x === sq[k]) k++;
    return k >= 2 && k < sq.length;
  }));
  return {hit, wait};
}
let pending = null;
const votes = [];
function trackCombos(primary, hands, now){
  votes.push(primary ? primary.name : null); if(votes.length > 8) votes.shift();
  const tally = {}; for(const v of votes) if(v) tally[v] = (tally[v]||0)+1;
  const top = Object.keys(tally).sort((x,y) => tally[y]-tally[x])[0];
  const name = top && tally[top] >= 3 ? top : null;          // 3 of the last 8 frames
  if(name !== cand.name) cand = {name, since:now};
  if(name && now-cand.since > 110 && name !== lastPushed){
    lastPushed = name; seq.push(name); seqTime = now; if(seq.length > 6) seq.shift();
    const r = evaluateCombos();
    if(r.hit && !r.wait){ startJutsu(r.hit); seq = []; pending = null; }
    else if(r.hit) pending = {c:r.hit, at:now+400};
    renderSeq();
  }
  if(pending && now >= pending.at){ startJutsu(pending.c); seq = []; pending = null; renderSeq(); }
  if(!hands.length && lastHand && now-lastHand.t > 1000) lastPushed = null;
  if(seq.length && now-seqTime > 5000){ seq = []; renderSeq(); }
}

// Palms pressed together, fingers up, held in front of the chest -> Itachi's crows. The hand model often loses hands that touch,
// so once both were seen coming together, losing them right there still counts as holding the sign.
let pray = 0, prayLost = 0;
function trackPrayer(hands, dt){
  if(jutsus.length){ pray = 0; return false; }
  const up = h => h.lms[0].y - h.lms[12].y > .5*Math.hypot((h.lms[0].x-h.lms[12].x)*W/H, h.lms[0].y-h.lms[12].y) && h.lms[12].y < h.lms[0].y;
  const two = hands.length === 2 && up(hands[0]) && up(hands[1]) && Math.hypot(hands[0].x-hands[1].x, hands[0].y-hands[1].y) < 1.25*Math.max(hands[0].size,hands[1].size);
  if(two){ pray += dt; prayLost = 0; } else if(pray > .06 && hands.length < 2 && !hands.some(h => h.name) && (prayLost += dt) < .7) pray += dt; else pray = 0;
  if(pray > .5){ pray = 0; startJutsu(COMBOS.find(c => c.type === 'crows')); return true; }
  return pray > 0;
}
// two-hand charge -> blast (Kamehameha)
function updateCharge(hands, dt, now){
  if(trackPrayer(hands, dt)){ charge = null; return; }
  const two = hands.length >= 2;
  let close = false, mid, size = 0;
  if(two){
    const a = hands[0], b = hands[1]; size = (a.size + b.size)/2;
    mid = {x:(a.x+b.x)/2, y:(a.y+b.y)/2};
    close = Math.hypot(a.x-b.x, a.y-b.y) < size*1.9 && !jutsus.length;
  }
  if(close){
    if(!charge) charge = {t:0, size0:size, lost:0};
    charge.t += dt; charge.lost = 0; charge.x = mid.x; charge.y = mid.y;
    const r = 18 + Math.min(charge.t,3)*34;
    for(let i=0;i<5;i++){ const a = rand(0,Math.PI*2), d = rand(r*1.5, r*4);
      spawn({x:mid.x+Math.cos(a)*d,y:mid.y+Math.sin(a)*d,vx:-Math.cos(a)*d*2.2,vy:-Math.sin(a)*d*2.2,life:.45,size:rand(3,7),hue:rand(185,205),lum:75}); }
    ctx.globalCompositeOperation='lighter';
    const g = ctx.createRadialGradient(mid.x,mid.y,0,mid.x,mid.y,r*1.9);
    g.addColorStop(0,'rgba(255,255,255,.95)'); g.addColorStop(.35,'rgba(110,210,255,.8)'); g.addColorStop(1,'rgba(40,120,255,0)');
    ctx.fillStyle=g; ctx.beginPath(); ctx.arc(mid.x,mid.y,r*1.9,0,7); ctx.fill();
    ctx.globalCompositeOperation='source-over';
    if(charge.t > .8 && size > charge.size0*1.35) fireBlast();            // thrust toward the camera
  } else if(charge){
    if(two && charge.t > .8) fireBlast();                               // hands pulled apart
    else if(!two && (charge.lost += dt) < .3) { /* brief tracking loss: keep charging */ }
    else charge = null;
  }
}
function fireBlast(){
  const now = frameNow;
  blasts.push({x:charge.x, y:charge.y, t0:now, power:Math.min(1,.4+charge.t/3)});
  banner = {text:'かめはめ波', sub:'Kamehameha', color:'#6df', t0:now, dur:2400};
  flash = 1; addShake(26,.7); charge = null;
}

// One wing in side view: shoulder -> wrist (arm) -> five splayed primary feathers -> back to the body. g = raise angle, lag = how far the hand trails the arm.
function featherWing(S, g, lag, sc){
  const shx = S*.1, shy = -S*.07, L1 = S*.5*sc, L2 = S*.6*sc;
  const wx = shx - Math.cos(g)*L1*.4, wy = shy - Math.sin(g)*L1, g2 = g*.7 - lag, tips = [];
  ctx.moveTo(shx+S*.12, shy+S*.1); ctx.lineTo(wx, wy);
  for(let i=0;i<5;i++){ const a = g2 + .32 - i*.2, L = L2*(1 - .1*i); tips.push([wx - Math.cos(a)*L*.62, wy - Math.sin(a)*L]); }
  for(let i=0;i<5;i++){
    ctx.lineTo(tips[i][0], tips[i][1]);
    if(i < 4) ctx.lineTo((tips[i][0]+tips[i+1][0])/2*.9 + wx*.1, (tips[i][1]+tips[i+1][1])/2*.9 + wy*.1);   // notch between feathers
  }
  ctx.quadraticCurveTo(shx - S*.3, shy + S*.02, shx - S*.5, shy + S*.15); ctx.closePath();
}
function drawCrow(x, y, ang, S, phase, alpha, spd = 0){
  const g = (Math.sin(phase) + .3*Math.sin(2*phase+.6))*.8 + .2, lag = .45*Math.cos(phase);   // quick downstroke, slower recovery
  const ghosts = spd > 350 && S > 20 ? 2 : 0;                                                  // motion-blur trail for fast, close crows
  for(let gi=ghosts; gi>=0; gi--){
    ctx.save(); ctx.translate(x - Math.cos(ang)*gi*S*.4, y - Math.sin(ang)*gi*S*.4); ctx.rotate(ang);
    if(Math.cos(ang) < 0) ctx.scale(1,-1);                                                     // wings stay on top when flying left
    ctx.globalAlpha = alpha * (gi ? .22/gi : 1);
    ctx.beginPath(); featherWing(S, g-.5, lag+.25, .85); ctx.fillStyle = '#14141c'; ctx.fill();   // far wing, slightly lighter
    ctx.beginPath();
    ctx.moveTo(S*.52,0); ctx.ellipse(S*.02,0,S*.5,S*.16,0,0,7);                                  // body
    ctx.moveTo(S*.64,-S*.05); ctx.arc(S*.54,-S*.05,S*.11,0,7);                                  // head
    ctx.moveTo(S*.62,-S*.1); ctx.lineTo(S*.98,-S*.02); ctx.lineTo(S*.62,.0);                    // beak
    ctx.moveTo(-S*.4,-S*.07); ctx.lineTo(-S*1.0,-S*.04); ctx.lineTo(-S*.95,S*.08); ctx.lineTo(-S*.4,S*.1);   // tail
    featherWing(S, g, lag, 1);                                                                   // near wing
    ctx.fillStyle = '#05050a'; ctx.strokeStyle = 'rgba(255,70,60,.35)'; ctx.lineWidth = 1.1; ctx.fill(); if(!gi) ctx.stroke();
    ctx.restore();
  }
}
// ---------- procedural 3D crow -> sprite atlas (all geometry is generated here; no external art, nothing to license) ----------
// A small model (body, head, beak, tail of 11 feathers, wings of ~30 individual feathers each) is posed through a flap cycle and drawn
// from several viewing angles into one canvas. At run time crows are just drawImage() calls from that atlas, which is also much cheaper
// than tracing paths for every crow every frame.
const CROW = {NF:24, NV:5, CELL:160, YAWS:[0,35,65,90,-55].map(d => d*Math.PI/180), PITCH:.2};
const crowAtlas = mk(CROW.NF*CROW.CELL, CROW.NV*CROW.CELL), crowCtx = crowAtlas.getContext('2d');
let avgDt = .016, maxCrows = 170, crowReady = false, crowNext = 0, crowModelCache = null, crowModelF = -1;
const V3 = {
  add:(a,b)=>[a[0]+b[0],a[1]+b[1],a[2]+b[2]], sub:(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]], mul:(a,k)=>[a[0]*k,a[1]*k,a[2]*k],
  dot:(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2], cross:(a,b)=>[a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]],
  norm:a=>{ const l = Math.hypot(a[0],a[1],a[2]) || 1; return [a[0]/l,a[1]/l,a[2]/l]; },
  lerp:(a,b,t)=>[a[0]+(b[0]-a[0])*t, a[1]+(b[1]-a[1])*t, a[2]+(b[2]-a[2])*t],
  rotX:(a,t)=>[a[0], a[1]*Math.cos(t)-a[2]*Math.sin(t), a[1]*Math.sin(t)+a[2]*Math.cos(t)],
  rotY:(a,t)=>[a[0]*Math.cos(t)+a[2]*Math.sin(t), a[1], -a[0]*Math.sin(t)+a[2]*Math.cos(t)],
  rotZ:(a,t)=>[a[0]*Math.cos(t)-a[1]*Math.sin(t), a[0]*Math.sin(t)+a[1]*Math.cos(t), a[2]],
  axisRot:(a,ax,t)=>{ const c = Math.cos(t), s = Math.sin(t), d = V3.dot(ax,a), cr = V3.cross(ax,a);
    return [a[0]*c+cr[0]*s+ax[0]*d*(1-c), a[1]*c+cr[1]*s+ax[1]*d*(1-c), a[2]*c+cr[2]*s+ax[2]*d*(1-c)]; },
};
function seeded(seed){ let t = seed>>>0; return () => { t += 0x6D2B79F5; let r = Math.imul(t ^ t>>>15, 1|t); r ^= r + Math.imul(r ^ r>>>7, 61|r); return ((r ^ r>>>14)>>>0)/4294967296; }; }

function ellipsoidPts(c, rx, ry, rz, n = 150){                         // points on an ellipsoid surface (golden-spiral sampling)
  const out = [];
  for(let i=0;i<n;i++){ const y = 1 - 2*(i+.5)/n, r = Math.sqrt(1-y*y), th = i*2.399963;
    out.push([c[0]+Math.cos(th)*r*rx, c[1]+y*ry, c[2]+Math.sin(th)*r*rz]); }
  return out;
}
const BODY_F = (() => { const r = seeded(77), out = [];              // small body feathers give the plumage its texture and sheen
  for(let i=0;i<95;i++){
    const u = r()*Math.PI*2, w = Math.acos(1-2*r()), n = [Math.sin(w)*Math.cos(u), Math.cos(w), Math.sin(w)*Math.sin(u)];
    const sn = V3.norm([n[0]/.5, n[1]/.17, n[2]/.19]);
    let d = V3.norm(V3.sub([-1,0,0], V3.mul(sn, V3.dot([-1,0,0], sn)))); d = V3.norm(V3.add(d, V3.mul(sn, .18)));
    out.push({p:[n[0]*.5, n[1]*.17, n[2]*.19], n:sn, d, len:.12+.06*r(), wid:.055+.03*r(), tone:r()});
  }
  return out; })();
const HEAD_F = (() => { const r = seeded(91), out = [];
  for(let i=0;i<22;i++){
    const u = r()*Math.PI*2, w = Math.acos(1-2*r()), n = [Math.sin(w)*Math.cos(u), Math.cos(w), Math.sin(w)*Math.sin(u)];
    if(n[0] > .55) continue;                                                // keep the face clear for the beak
    let d = V3.norm(V3.sub([-1,0,0], V3.mul(n, V3.dot([-1,0,0], n)))); d = V3.norm(V3.add(d, V3.mul(n, .15)));
    out.push({p:[.64+n[0]*.125, .09+n[1]*.115, n[2]*.105], n, d, len:.08+.03*r(), wid:.04+.02*r(), tone:r()});
  }
  return out; })();

function pushFeather(prims, base, dir, up, len, wid, curl, tone, ord){
  const side = V3.norm(V3.cross(dir, up)), nrm = V3.norm(V3.cross(side, dir));
  const prof = [[0,.3],[.25,.5],[.65,.46],[.9,.26],[1,0]];
  const at = (t, w) => V3.add(V3.add(base, V3.mul(dir, len*t)), V3.add(V3.mul(side, w*wid), V3.mul(nrm, -curl*len*t*t)));
  const L = prof.map(([t,h]) => at(t,h)), R = prof.slice(0,-1).reverse().map(([t,h]) => at(t,-h));
  prims.push({pts:[...L, ...R], n:nrm, tone, ord, rachis:[at(0,0), at(1,0)]});
}

function crowWing(prims, side, theta, bend, sweep, ph, ord0){
  const S0 = [.2,.1,side*.13];
  let a = V3.rotX([0,0,side], -side*theta); a = V3.rotY(a, -side*sweep);                           // span direction
  const c = V3.norm(V3.sub([-1,0,0], V3.mul(a, V3.dot([-1,0,0], a))));                              // chord (towards the tail)
  const nW = V3.mul(V3.norm(V3.cross(c, a)), side);                                                 // wing-surface normal ("up" when level)
  const E = V3.add(S0, V3.mul(a,.30));
  const a2 = V3.norm(V3.add(a, V3.mul(c, bend*.55)));
  const W = V3.add(E, V3.mul(a2,.30));
  const a3 = V3.norm(V3.add(V3.add(a, V3.mul(c, bend*.95+.08)), V3.mul(nW, -Math.cos(ph)*.35)));   // hand lags behind the arm
  const Ht = V3.add(W, V3.mul(a3,.28));
  let ord = ord0;
  prims.push({pts:[S0,E,W,Ht, V3.add(W,V3.mul(c,.30)), V3.add(E,V3.mul(c,.31)), V3.add(S0,V3.mul(c,.28))], n:nW, tone:.2, ord:ord++, membrane:true});
  const onArm = u => u < .5 ? V3.lerp(S0,E,u*2) : V3.lerp(E,W,(u-.5)*2);
  for(let i=0;i<9;i++){                                                                             // secondaries
    const u = .08 + .92*i/8, dir = V3.norm(V3.add(c, V3.mul(a, .05+.12*u)));
    pushFeather(prims, onArm(u), dir, nW, .35-.05*u, .095, .05, .3+.1*u, ord++);
  }
  for(let i=0;i<10;i++){                                                                            // primaries: fan out towards the tip
    const t = i/9, phi = .1 + .95*Math.pow(t,.85), dir = V3.norm(V3.add(V3.mul(c, Math.cos(phi)), V3.mul(a3, Math.sin(phi))));
    const len = .32 + .13*Math.sin(t*Math.PI*.9) - (t > .92 ? .03 : 0);
    const up = V3.axisRot(nW, dir, side*(bend*.8*t + .12*Math.sin(ph)*t));                          // feathers twist open on the upstroke
    pushFeather(prims, V3.lerp(W, Ht, t*.9), dir, up, len, .075, .06, .5+.2*t, ord++);
  }
  for(let row=0;row<2;row++) for(let i=0;i<(row ? 10 : 12);i++){                                     // coverts: short feathers over the arm
    const u = (i+.5)/(row ? 10 : 12), p = u < .33 ? V3.lerp(S0,E,u*3) : u < .66 ? V3.lerp(E,W,(u-.33)*3) : V3.lerp(W,Ht,(u-.66)*3*.9);
    const dir = V3.norm(V3.add(c, V3.mul(a, .1))), org = V3.add(p, V3.mul(nW, .012+row*.006));
    pushFeather(prims, row ? V3.add(org, V3.mul(c,-.03)) : org, dir, nW, row ? .11 : .17, .078, .05, .15+.1*u, ord++);
  }
}

function crowModel(f){
  const ph = f/CROW.NF*Math.PI*2, prims = [];
  const flap = Math.sin(ph) + .28*Math.sin(2*ph+.5), theta = flap*.95+.12, bend = Math.max(0, Math.cos(ph))*.8, sweep = .22 + .28*Math.max(0, -Math.cos(ph));
  let ord = 0;
  for(const side of [-1,1]){ crowWing(prims, side, theta, bend, sweep, ph, ord); ord += 60; }
  const tailPitch = .05 + flap*.05;                                                                 // tail
  for(let i=-5;i<=5;i++){
    const ang = i*.085, d = V3.rotY(V3.rotZ([-1,0,0], tailPitch), ang), up = V3.rotY(V3.rotZ([0,1,0], tailPitch), ang);
    pushFeather(prims, [-.45,0,i*.012], d, up, .56-.028*Math.abs(i), .09, .04, .35, ord++);
  }
  for(const s of [-1,1]){                                                                           // tucked legs
    const a = [.12,-.15,s*.07], b = [-.06,-.3,s*.075];
    prims.push({pts:[V3.add(a,[0,0,.012]), V3.add(a,[0,0,-.012]), V3.add(b,[0,0,-.012]), V3.add(b,[0,0,.012])], n:[1,0,0], tone:.1, ord:ord++, leg:true});
  }
  prims.push({hull:true, pts:ellipsoidPts([0,0,0], .5,.17,.19), c:[0,0,0], tone:.25, ord:ord++});     // body
  prims.push({hull:true, pts:ellipsoidPts([.46,.06,0], .2,.11,.1, 70), c:[.46,.06,0], tone:.25, ord:ord++});   // neck
  prims.push({hull:true, pts:ellipsoidPts([.64,.09,0], .13,.12,.11, 80), c:[.64,.09,0], tone:.25, ord:ord++});  // head
  for(const bf of BODY_F) pushFeather(prims, bf.p, bf.d, bf.n, bf.len, bf.wid, .1, bf.tone, ord++);
  for(const hf of HEAD_F) pushFeather(prims, hf.p, hf.d, hf.n, hf.len, hf.wid, .1, hf.tone, ord++);
  const T = [.94,.075,0], P0 = [.70,.15,0], P1 = [.70,.055,.048], P2 = [.70,.055,-.048];            // beak
  for(const tri of [[P0,P1,T],[P0,P2,T],[P1,P2,T]]) prims.push({pts:tri, n:V3.norm(V3.cross(V3.sub(tri[1],tri[0]), V3.sub(tri[2],tri[0]))), tone:.05, ord:ord++, beak:true});
  for(const s of [-1,1]) prims.push({eye:true, c:[.7,.125,s*.088], n:[0,0,s], ord:ord++});
  return {prims, bob:-flap*.05};
}

function renderCrowSprite(ox, oy, yaw, model){
  const g = crowCtx, S = CROW.CELL, cx = ox + S*.5, cy = oy + S*.56, SC = S*.36;
  const L = V3.norm([-.35,.75,.55]), Hh = V3.norm([L[0],L[1],L[2]+1]);
  const rot = p => V3.rotX(V3.rotY(V3.rotZ(p, model.bob), -yaw), CROW.PITCH);
  const items = [];
  for(const pr of model.prims){
    if(pr.hull){ items.push({pr, depth:rot(pr.c)[2], P:pr.pts.map(rot)}); }
    else if(pr.eye){ items.push({pr, depth:rot(pr.c)[2], P:[rot(pr.c)], n:rot(pr.n)}); }
    else { const P = pr.pts.map(rot); let z = 0; for(const q of P) z += q[2]; items.push({pr, depth:z/P.length + pr.ord*1e-4, P, n:V3.norm(rot(pr.n))}); }
  }
  items.sort((p,q) => p.depth - q.depth);
  const X = p => cx + p[0]*SC, Y = p => cy - p[1]*SC;
  g.save(); g.beginPath(); g.rect(ox, oy, S, S); g.clip(); g.lineJoin = 'round';
  for(const it of items){
    const pr = it.pr;
    if(pr.hull){                                                                                    // convex hull of the projected ellipsoid
      const pts = it.P.map(p => [X(p), Y(p)]).sort((a,b) => a[0]-b[0] || a[1]-b[1]), cr = (o,a,b) => (a[0]-o[0])*(b[1]-o[1]) - (a[1]-o[1])*(b[0]-o[0]);
      const lo = [], up = [];
      for(const p of pts){ while(lo.length>1 && cr(lo[lo.length-2], lo[lo.length-1], p) <= 0) lo.pop(); lo.push(p); }
      for(let i=pts.length-1;i>=0;i--){ const p = pts[i]; while(up.length>1 && cr(up[up.length-2], up[up.length-1], p) <= 0) up.pop(); up.push(p); }
      const hull = lo.slice(0,-1).concat(up.slice(0,-1));
      let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for(const p of hull){ x0 = Math.min(x0,p[0]); y0 = Math.min(y0,p[1]); x1 = Math.max(x1,p[0]); y1 = Math.max(y1,p[1]); }
      const gr = g.createLinearGradient(x0, y0, x1, y1);
      gr.addColorStop(0,'#272f48'); gr.addColorStop(.45,'#0c0e16'); gr.addColorStop(1,'#07080c');
      g.fillStyle = gr; g.beginPath(); hull.forEach((p,i) => i ? g.lineTo(p[0],p[1]) : g.moveTo(p[0],p[1])); g.closePath(); g.fill();
      continue;
    }
    if(pr.eye){ if(it.n[2] > .25){ const p = it.P[0]; g.fillStyle = '#d9a441'; g.beginPath(); g.arc(X(p),Y(p),SC*.024,0,7); g.fill();
        g.fillStyle = '#050505'; g.beginPath(); g.arc(X(p),Y(p),SC*.014,0,7); g.fill(); g.fillStyle = '#fff'; g.beginPath(); g.arc(X(p)-SC*.007,Y(p)-SC*.007,SC*.005,0,7); g.fill(); } continue; }
    let n = it.n; const back = n[2] < 0; if(back) n = [-n[0],-n[1],-n[2]];
    const diff = Math.max(0, V3.dot(n,L)), spec = Math.pow(Math.max(0, V3.dot(n,Hh)), 14), rim = Math.pow(Math.max(0, 1-n[2]), 2.2), tn = pr.tone || 0;
    let r = 8 + diff*18 + spec*(28+24*tn) + rim*30, gg = 9 + diff*20 + spec*(34+24*tn) + rim*8, b = 15 + diff*30 + spec*(60+34*tn) + rim*16;
    if(pr.membrane){ r = 7 + rim*40; gg = 8 + rim*8; b = 12 + rim*10; }
    if(pr.beak || pr.leg){ r = 24 + diff*22; gg = 24 + diff*22; b = 30 + diff*26; }
    if(back){ r *= .72; gg *= .72; b *= .78; }
    g.fillStyle = `rgb(${Math.min(255,r)|0},${Math.min(255,gg)|0},${Math.min(255,b)|0})`;
    g.beginPath(); it.P.forEach((p,i) => i ? g.lineTo(X(p),Y(p)) : g.moveTo(X(p),Y(p))); g.closePath(); g.fill();
    if(pr.rachis){ const a = rot(pr.rachis[0]), z = rot(pr.rachis[1]);
      g.strokeStyle = `rgba(${40+spec*120|0},${48+spec*130|0},${72+spec*150|0},.55)`; g.lineWidth = Math.max(.6, SC*.007);
      g.beginPath(); g.moveTo(X(a),Y(a)); g.lineTo(X(z),Y(z)); g.stroke(); }
  }
  g.restore();
}

// Build the atlas in small time slices so the app stays responsive while it is being created.
function buildCrowChunk(maxMs){
  if(crowReady) return;
  const t0 = performance.now(), total = CROW.NF*CROW.NV;
  while(crowNext < total && performance.now() - t0 < maxMs){
    const f = (crowNext / CROW.NV)|0, v = crowNext % CROW.NV;
    if(crowModelF !== f){ crowModelCache = crowModel(f); crowModelF = f; }
    renderCrowSprite(f*CROW.CELL, v*CROW.CELL, CROW.YAWS[v], crowModelCache);
    crowNext++;
  }
  if(crowNext >= total){ crowReady = true; crowModelCache = null; console.info('crow atlas ready'); }
}

// One crow from the atlas. `phase` is the flap cycle position, `view` which pre-rendered angle to use.
function drawCrowSprite(x, y, ang, S, phase, view, alpha, spd = 0, glide = false){
  const cell = CROW.CELL, f = glide ? 6 : (((phase % 1) + 1) % 1 * CROW.NF)|0;                     // frame 6 = wings level and slightly raised
  const left = Math.cos(ang) < 0, base = left ? ang - Math.PI : ang, k = view >= 3 ? .45 : 1;       // head-on views rotate less
  const len = S*2.6, dw = cell*len/98;                                                               // sprite body length is ~98px of the 160px cell
  const ghosts = spd > 350 && S > 20 ? 2 : 0;
  for(let gi=ghosts; gi>=0; gi--){
    ctx.save(); ctx.translate(x - Math.cos(ang)*gi*S*.45, y - Math.sin(ang)*gi*S*.45);
    ctx.rotate(base*k); if(left) ctx.scale(-1,1);
    ctx.globalAlpha = alpha * (gi ? .2/gi : 1);
    ctx.drawImage(crowAtlas, f*cell, view*cell, cell, cell, -dw/2, -dw*.56, dw, dw);
    ctx.restore();
  }
}

// ---------- real 3D crow flock (WebGL2) ----------
// The procedural crow above becomes an actual 3D mesh (every feather is geometry), drawn with perspective on its own canvas.
// All flap poses are stored in a texture and the GPU blends between them, so hundreds of crows can beat their wings independently.
// Everything is generated by this file: no models, textures or other assets, so there is nothing to license.
const C3_MAX = 1800, C3_FMAX = 700, C3_ZC = 1000;                                                         // camera sits 1000 px in front of the screen plane
const c3d = {ok:false, tried:false, feats:[], ghosts:[], solidN:0};
const C3_VS = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D;
in float aId; in vec4 aUv; in vec2 aMat; in vec4 iA; in vec4 iB; in vec4 iC; in vec4 iD;                  // aUv: across, along, per-feather random, ambient occlusion
uniform sampler2D uVat, uNrm; uniform mat4 uVP; uniform int uNF, uRows;
out vec3 vW; out vec3 vN; out vec3 vT; out vec4 vUv; flat out vec2 vMat; out float vAlpha;
void main(){
  float fp = fract(iD.x)*float(uNF); int f0 = int(floor(fp)) % uNF, f1 = (f0+1) % uNF, id = int(aId); float t = fract(fp);
  ivec2 a = ivec2(id & 1023, (id >> 10) + f0*uRows), b = ivec2(a.x, (id >> 10) + f1*uRows);
  vec3 p = mix(texelFetch(uVat,a,0).xyz, texelFetch(uVat,b,0).xyz, t), n = mix(texelFetch(uNrm,a,0).xyz, texelFetch(uNrm,b,0).xyz, t);
  mat3 M = mat3(iA.xyz, iB.xyz, iC.xyz);
  vW = M*p + vec3(iA.w, iB.w, iC.w); vN = M*n; vT = M*vec3(-1.0,0.0,0.0);
  vUv = aUv; vMat = aMat; vAlpha = iD.y; gl_Position = uVP*vec4(vW,1.0);
}`;
const C3_FS = `#version 300 es
precision highp float;
in vec3 vW; in vec3 vN; in vec3 vT; in vec4 vUv; flat in vec2 vMat; in float vAlpha;
uniform vec3 uCam, uFog, uRoom; out vec4 o;
float h1(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
void main(){
  vec3 V = normalize(uCam-vW), N = normalize(vN), dx = dFdx(vW), dy = dFdy(vW); if(dot(N,V) < 0.0) N = -N;
  vec3 T = normalize(vT - N*dot(N,vT)), B = cross(N,T);
  float u = vUv.x, v = vUv.y, rnd = vUv.z, ao = vUv.w, mat = vMat.x; vec3 alb = vec3(0.0055,0.0058,0.0072); float gloss = 1.0, rough = 26.0;
  if(mat < 0.5){                                                                                          // flight feather: shaft, slanted barbs, soft vane edges
    float s = abs(u), freq = 46.0, fade = clamp(1.4 - fwidth(v*freq + s*9.0)*1.6, 0.0, 1.0), barb = sin((v*freq + s*9.0 + rnd*5.0)*6.2832);
    float clump = sin(v*23.0 + s*5.0 + rnd*40.0)*sin(v*9.0 + rnd*17.0);
    N = normalize(N + T*(barb*0.10*fade + clump*0.10) + B*(u*0.28));
    float shaft = smoothstep(0.07,0.02,s)*(1.0-v*0.7);
    alb = alb*(0.75+0.6*rnd) + vec3(0.010,0.009,0.008)*smoothstep(0.55,1.0,v) + vec3(0.022,0.02,0.018)*shaft;
    ao *= 1.0 - 0.45*smoothstep(0.55,1.0,s); gloss = 0.8 + 0.4*rnd; rough = 20.0;
  } else if(mat < 1.5){                                                                                   // body plumage: rows of small overlapping feathers
    vec2 g = vec2(u*vMat.y, v*vMat.y*1.9); float row = floor(g.y); g.x += 0.5*mod(row,2.0) + (h1(vec2(row,3.0))-0.5)*0.5;
    vec2 c = vec2(fract(g.x)-0.5, fract(g.y)); float id = h1(vec2(floor(g.x),row)), fade = clamp(1.5 - max(fwidth(u*vMat.y),fwidth(v*vMat.y*1.9))*1.7, 0.0, 1.0);
    float tip = c.y + c.x*c.x*1.8, strand = sin((c.x*16.0 + c.y*3.0 + id*9.0)*3.0);
    N = normalize(N + fade*(T*(0.12*(tip-0.5) + (id-0.5)*0.16) + B*(c.x*0.14 + strand*0.13 + (id-0.5)*0.10)));   // hair-like strands more than hard scales
    ao *= 1.0 - 0.16*fade*smoothstep(0.7,1.15,tip); alb *= 0.8+0.5*id; gloss = 0.9; rough = 15.0;
  } else if(mat < 2.5){ alb = vec3(0.016,0.0155,0.0155); gloss = 0.9; rough = 38.0; ao *= 1.0 - 0.75*smoothstep(0.05,0.0,abs(u))*step(v,0.93); N = normalize(N + T*0.05*sin(v*60.0)); }   // bill, with the dark mouth line
  else { alb = vec3(0.006,0.004,0.003); gloss = 6.0; rough = 260.0; }                                    // wet dark eye
  vec3 L = normalize(vec3(-0.4,0.8,0.5)), L2 = normalize(vec3(0.75,0.15,0.45)), H = normalize(L+V), H2 = normalize(L2+V);
  float nv = max(dot(N,V),0.0), dif = max(dot(N,L),0.0), hemi = 0.5+0.5*N.y, fr = 0.035+0.55*pow(1.0-nv,5.0);
  vec3 key = uRoom*2.6, col = alb*(key*dif + uRoom*(0.45+0.75*hemi));
  float sp = pow(max(dot(N,H),0.0),rough)*(rough+8.0)/60.0, sp2 = pow(max(dot(N,H2),0.0),rough*0.7)*(rough+8.0)/60.0;
  vec3 sheen = mix(vec3(0.42,0.55,1.0), vec3(0.72,0.55,1.0), clamp(nv*1.3-0.3+0.3*rnd,0.0,1.0));          // the blue-violet gloss of real crow feathers
  sheen = mat > 1.5 ? vec3(1.0) : mix(vec3(0.8),sheen,0.62);
  col += sheen*key*0.052*gloss*(sp + 0.35*sp2)*step(0.0,dot(N,L)+0.3) + sheen*uRoom*fr*(0.12+0.35*hemi)*min(gloss,1.6)*(mat > 1.5 ? 1.0 : 0.55);
  if(mat < 0.5) col += vec3(0.020,0.017,0.015)*uRoom*max(dot(-N,L),0.0)*v;                              // a little light leaks through thin feathers
  col *= ao; col = pow(max(col,0.0), vec3(1.0/2.2));
  col = mix(col, uFog, smoothstep(1300.0,3600.0,length(uCam-vW))*0.55);
  o = vec4(col*vAlpha, vAlpha);
}`;
const C3_NF = 32;
function c3Normals(P, idx){                                                                               // smooth, area-weighted
  const N = new Float32Array(P.length);
  for(let i=0;i<idx.length;i+=3){ const a = idx[i]*3, b = idx[i+1]*3, c = idx[i+2]*3;
    const ux = P[b]-P[a], uy = P[b+1]-P[a+1], uz = P[b+2]-P[a+2], vx = P[c]-P[a], vy = P[c+1]-P[a+1], vz = P[c+2]-P[a+2];
    const nx = uy*vz-uz*vy, ny = uz*vx-ux*vz, nz = ux*vy-uy*vx; for(const k of [a,b,c]){ N[k] += nx; N[k+1] += ny; N[k+2] += nz; } }
  for(let i=0;i<N.length;i+=3){ const l = Math.hypot(N[i],N[i+1],N[i+2]) || 1; N[i] /= l; N[i+1] /= l; N[i+2] /= l; }
  return N;
}
function c3Mesh(gl, frames, topo){                                                                        // frames: one Float32Array(V*3) per pose
  const V = topo.mat.length/2, NF = frames.length, rows = Math.ceil(V/1024);
  const tex = data => { const t = gl.createTexture(), out = new Float32Array(1024*rows*NF*4);
    for(let f=0;f<NF;f++) for(let i=0;i<V;i++) for(let q=0;q<3;q++) out[(f*rows*1024+i)*4+q] = data[f][i*3+q];
    gl.bindTexture(gl.TEXTURE_2D,t); gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA32F,1024,rows*NF,0,gl.RGBA,gl.FLOAT,out);
    for(const [k,v] of [[gl.TEXTURE_MIN_FILTER,gl.NEAREST],[gl.TEXTURE_MAG_FILTER,gl.NEAREST],[gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE],[gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D,k,v);
    return t; };
  const pos = tex(frames), nrm = tex(frames.map(P => c3Normals(P,topo.idx)));
  const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
  const attr = (data,loc,size) => { gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER,data,gl.STATIC_DRAW); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc,size,gl.FLOAT,false,0,0); };
  attr(Float32Array.from({length:V},(_,i) => i),0,1); attr(new Float32Array(topo.uv),1,4); attr(new Float32Array(topo.mat),2,2);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,new Uint16Array(topo.idx),gl.STATIC_DRAW);
  const inst = gl.createBuffer(), data = new Float32Array(C3_MAX*16); gl.bindBuffer(gl.ARRAY_BUFFER,inst); gl.bufferData(gl.ARRAY_BUFFER,data.byteLength,gl.DYNAMIC_DRAW);
  for(let k=0;k<4;k++){ gl.enableVertexAttribArray(3+k); gl.vertexAttribPointer(3+k,4,gl.FLOAT,false,64,k*16); gl.vertexAttribDivisor(3+k,1); }
  gl.bindVertexArray(null);
  return {vao, pos, nrm, rows, inst, data, count:topo.idx.length, verts:V, NF, n:0};
}
const c3Rnd = i => { const x = Math.sin(i*91.7+13.1)*43758.5453; return x-Math.floor(x); };               // same feather, same value, in every pose
const c3Curve = (K,t) => { const n = K.length-1, x = Math.min(n-1e-6,Math.max(0,t*n)), i = Math.floor(x), f = x-i, g = q => K[Math.max(0,Math.min(n,q))];   // Catmull-Rom through the key sections
  return K[0].map((_,c) => { const a = g(i-1)[c], b = g(i)[c], d = g(i+1)[c], e = g(i+2)[c]; return b + .5*f*(d-a + f*(2*a-5*b+4*d-e + f*(3*(b-d)+e-a))); }); };
// Body sections from tail root to face, and the bill: x, centre height, half height, half width
const CROW_BODY = [[-.70,.030,.018,.045],[-.56,.022,.062,.092],[-.36,.004,.118,.142],[-.12,-.014,.168,.182],[.10,-.022,.186,.200],[.29,-.004,.172,.184],[.44,.036,.140,.146],[.56,.074,.118,.118],[.66,.100,.115,.110],[.745,.104,.102,.097],[.815,.092,.078,.072],[.865,.080,.056,.046]];
const CROW_BILL = [[.80,.080,.060,.044],[.87,.081,.054,.038],[.94,.075,.043,.029],[1.0,.062,.029,.019],[1.045,.044,.014,.010],[1.065,.032,.003,.003]];
function crowPose(p){                                                                                     // wing angles over one beat: spread power stroke down, folded recovery up
  const T = Math.PI*2, el = q => .16 + .78*Math.cos(T*q) + .07*Math.cos(2*T*q), k = Math.pow(Math.max(0,-Math.sin(T*(p-.03))),1.15);
  return {e1:el(p), e2:el(p-.035)*.92-.03, e3:el(p-.085)*1.02-.05+k*-.25, fold:k*.62, load:Math.max(0,Math.sin(T*p)), up:k, bob:-Math.sin(T*(p-.05))*.035*-1, pitch:.05*Math.cos(T*(p-.2))};
}
function crowBuild(p, hi, topo){                                                                          // builds the whole bird in pose p; hi = close-up detail
  const P = [], q = crowPose(p); let fid = 0;
  const vtx = (v,u,w,r,ao,mat,k) => { P.push(v[0],v[1],v[2]); if(topo){ topo.uv.push(u,w,r,ao); topo.mat.push(mat,k); } return P.length/3-1; };
  const grid = (b,rows,cols,wrap) => { if(!topo) return; const n = wrap ? cols : cols-1; for(let i=0;i<rows-1;i++) for(let j=0;j<n;j++){ const a = b+i*cols+j, c = b+i*cols+(j+1)%cols; topo.idx.push(a,a+cols,c, c,a+cols,c+cols); } };
  const loft = (K,rings,segs,mat,scale) => { const b = P.length/3;
    for(let i=0;i<rings;i++){ const t = i/(rings-1), [x,y,h,w] = c3Curve(K,t);
      for(let j=0;j<=segs;j++){ const a = j/segs*Math.PI*2, s = Math.sin(a), c = Math.cos(a); vtx([x, y+Math.max(.002,h)*c*(c < 0 ? 1.04 : .97), Math.max(.002,w)*s*(1-.06*c)], mat === 2 ? c+.12 : j/segs, mat === 2 ? t : -t, .5, .72+.28*(c*.5+.5), mat, scale); } }
    grid(b,rings,segs+1,false); };
  // One feather: a cambered, tapering blade. org = root, d = direction, up = surface normal, notch = narrowed "finger" tip
  const feather = (org,d,up,len,wid,o={}) => {
    const id = fid++, rows = hi ? (o.small ? 5 : 8) : (o.small ? 3 : 5), cols = hi && !o.small ? 5 : 3, b = P.length/3, side = V3.norm(V3.cross(d,up)), n = V3.norm(V3.cross(side,d)), r = c3Rnd(id);
    for(let i=0;i<rows;i++){ const t = i/(rows-1), tt = 1-Math.pow(1-t,1.35);
      let w = wid*(Math.min(1,.35+tt*2.6))*Math.sqrt(Math.max(0,1-Math.pow(tt,o.notch ? 5 : 7)))*(o.notch ? 1-.52*sstep((tt-.42)/.22) : 1);
      const lift = -(o.camber ?? .05)*len*tt*tt + (o.bend || 0)*len*tt*tt*tt, sw = (o.sweep || 0)*len*tt*tt;
      for(let j=0;j<cols;j++){ const s = j/(cols-1)*2-1, x = s*w*(1+(o.asym || 0)*s);
        vtx([0,1,2].map(c => org[c] + d[c]*len*tt + side[c]*(x+sw) + n[c]*(lift - s*s*w*.22 + s*w*(o.tilt ?? .1))), s, tt, r, (o.ao ?? 1)*(.45+.55*Math.min(1,tt*2.2)), 0, 1); } }
    grid(b,rows,cols,false); };
  for(let i=0;i<12;i++){ const s = i-5.5, a = s*(.052+.018*q.up), c = Math.abs(s)/5.5;                       // tail: twelve feathers, rounded fan, middle pair on top
    feather([-.52,.028+.010*(1-c),s*.011], [-Math.cos(a),-.05+q.pitch*.6,Math.sin(a)], [-.05,1,0], .60-.075*c*c, .062, {camber:.03,tilt:.08*Math.sign(s)}); }
  for(const side of [-1,1]){
    const D = Math.PI/180, f = q.fold, dir = (deg,e) => { const a = deg*D; return [Math.sin(a), Math.cos(a)*Math.sin(e), Math.cos(a)*Math.cos(e)*side]; };
    const nrm = (e,tw) => V3.norm([tw, Math.cos(e), -Math.sin(e)*side]);
    const a1 = -16-34*f, a2 = 20+30*f, a3 = -10-62*f, S0 = [.24,.085,.115*side];
    const E = V3.add(S0,V3.mul(dir(a1,q.e1),.33)), W = V3.add(E,V3.mul(dir(a2,q.e2),.44)), Hn = V3.add(W,V3.mul(dir(a3,q.e3),.27));
    const n1 = nrm(q.e1,.06), n2 = nrm(q.e2,.05+.10*q.load), n3 = nrm(q.e3,.03+.24*q.load-.25*q.up);        // the hand twists: nose down when pushing, open on the way up
    const inPlane = (d,n) => V3.norm(V3.sub(d,V3.mul(n,V3.dot(d,n))));
    const lay = (n,h) => V3.mul(n,h);
    for(let i=0;i<4;i++){ const t = i/3, o = V3.add(V3.lerp(S0,E,.25+.75*t),lay(n1,-.004-.002*t));             // tertials close the gap to the body
      feather(o, inPlane(dir(-97+8*t,q.e1),n1), n1, .37+.05*t, .075, {tilt:-.09*side,ao:.85}); }
    for(let i=0;i<10;i++){ const t = i/9, o = V3.add(V3.lerp(E,W,.03+.94*t),lay(n2,-.010));                    // secondaries
      feather(o, inPlane(dir(-88+(13-10*f)*t+8*f,q.e2),n2), n2, .45+.02*Math.sin(t*3), .062, {tilt:-.13*side,bend:.04*q.load}); }
    const PL = [.50,.53,.57,.62,.68,.745,.79,.80,.74,.60];
    for(let i=0;i<10;i++){ const t = i/9, o = V3.add(V3.lerp(W,Hn,t),lay(n3,-.010-.002*t));                     // primaries: spread fingers, bending up under load
      const deg = a3 + (-66+70*Math.pow(t,.92))*(1-.62*f) - 14*f;
      feather(o, inPlane(dir(deg,q.e3),n3), n3, PL[i], .064-.012*t, {notch:i >= 5, tilt:-.13*side, bend:(.05+.17*t)*q.load-.05*q.up, camber:.035, asym:-.2*side, sweep:-.045*side}); }
    // coverts: three shingled rows over the roots
    const arm = t => t < .5 ? V3.lerp(E,W,t*2) : V3.lerp(W,Hn,(t-.5)*2), an = t => t < .42 ? n2 : t > .58 ? n3 : V3.norm(V3.lerp(n2,n3,(t-.42)/.16)), ae = t => t < .5 ? q.e2 : q.e3;
    const ad = t => t < .5 ? -86+14*t*2 : a3 + (-62+58*(t-.5)*2)*(1-.62*f)-14*f;
    for(const [cnt,len,wid,h,fw] of (hi ? [[17,.235,.050,.012,.0],[15,.165,.046,.022,.012],[13,.115,.042,.030,.03]] : [[11,.23,.072,.012,0]]))
      for(let i=0;i<cnt;i++){ const t = (i+.4)/cnt, n = an(t); feather(V3.add(V3.add(arm(t),lay(n,h)),[fw,0,0]), inPlane(dir(ad(t),ae(t)),n), n, len*(1-.15*t), wid, {small:true,tilt:-.1*side,camber:.12,ao:.95}); }
    if(hi) for(let i=0;i<12;i++){ const t = (i+.4)/12, n = an(t); feather(V3.add(arm(t),lay(n,-.022)), inPlane(dir(ad(t),ae(t)),n), n, .2*(1-.1*t), .06, {small:true,tilt:-.1*side,camber:-.04,ao:.7}); }   // lining underneath
    // feathered arm: a soft aerofoil with the skin fold in front of the elbow
    const R = hi ? 15 : 8, C = hi ? 11 : 7, b = P.length/3;
    for(let i=0;i<R;i++){ const t = i/(R-1), l1 = .30, l2 = .74, bone = t < l1 ? V3.lerp(S0,E,t/l1) : t < l2 ? V3.lerp(E,W,(t-l1)/(l2-l1)) : V3.lerp(W,Hn,(t-l2)/(1-l2));
      const n = V3.norm(t < l1 ? V3.lerp(n1,n2,t/l1*.5) : t < l2 ? V3.lerp(n1,n2,.5+.5*(t-l1)/(l2-l1)) : V3.lerp(n2,n3,(t-l2)/(1-l2)));
      const lead = t < l2 ? Math.max(.03, V3.lerp(S0,W,t/l2)[0]-bone[0]+.03) : .03*(1-.7*(t-l2)/(1-l2)), back = -.15*(1-.62*t)-.02, th = .046*(1-.75*t)+.004;
      for(let j=0;j<C;j++){ const a = j/(C-1)*Math.PI*2, x = Math.cos(a), y = Math.sin(a), ch = (lead+back)/2 + (lead-back)/2*x, taper = .35+.65*Math.sqrt(Math.max(0,(x+1)/2));
        vtx(V3.add(V3.add(bone,[ch,0,0]),V3.mul(n,y*th*taper+.006)), (y*.5+.5)*.5+t*2.2, -x*.12+t*.02, .5, y > 0 ? 1 : .75, 1, 9); } }
    grid(b,R,C,false);
  }
  loft(CROW_BODY, hi ? 34 : 13, hi ? 24 : 10, 1, 21); loft(CROW_BILL, hi ? 12 : 5, hi ? 12 : 6, 2, 1);
  if(hi) for(const s of [-1,1]){ const b = P.length/3, c = [.735,.128,s*.081]; for(let i=0;i<7;i++) for(let j=0;j<=10;j++){ const a = i/6*Math.PI, w = j/10*Math.PI*2; vtx([c[0]+.0185*Math.cos(a), c[1]+.0185*Math.sin(a)*Math.cos(w), c[2]+.0185*Math.sin(a)*Math.sin(w)],0,0,0,1,3,1); } grid(b,7,11,false);
    for(let i=0;i<5;i++) feather([.80,.118-.017*i,s*(.030+.004*i)], V3.norm([1,-.12-.05*i,.05*s]), V3.norm([.1,.75-.2*i,s*.8]), .105-.008*i, .012, {small:true,camber:.05}); }   // bristles over the nostrils
  const c = Math.cos(q.pitch), s = Math.sin(q.pitch), out = new Float32Array(P);
  for(let i=0;i<out.length;i+=3){ const x = out[i], y = out[i+1]; out[i] = x*c-y*s; out[i+1] = x*s+y*c+q.bob; }
  return out;
}
function c3FeatherMesh(){                                                                                  // one loose moulted feather: curved shaft, uneven vanes, a few splits
  const P = [], topo = {uv:[],mat:[],idx:[]}, R = 16, C = 7;
  for(let i=0;i<R;i++){ const t = i/(R-1), vane = sstep((t-.13)/.12), w = .17*vane*Math.sqrt(Math.max(0,1-Math.pow(t,6)))+.006, split = c3Rnd(i+5) > .74 ? .72 : 1;
    for(let j=0;j<C;j++){ const s = j/(C-1)*2-1; P.push(-1+2*t-Math.abs(s)*.05*vane, .16*Math.sin(t*2.6)-s*s*w*.3, .13*t*t + s*w*(s > 0 ? 1.15*split : .72)); topo.uv.push(s,t,.6,.8+.2*t); topo.mat.push(0,1); } }
  for(let i=0;i<R-1;i++) for(let j=0;j<C-1;j++){ const a = i*C+j; topo.idx.push(a,a+C,a+1, a+1,a+C,a+C+1); }
  return {P:new Float32Array(P), topo};
}
function initCrow3D(){
  if(c3d.tried) return c3d.ok; c3d.tried = true;
  try {
    const cv = document.getElementById('fx3d'), gl = cv.getContext('webgl2',{alpha:true,premultipliedAlpha:true,antialias:true}); if(!gl) throw new Error('no WebGL2');
    const sh = (t,src) => { const s = gl.createShader(t); gl.shaderSource(s,src); gl.compileShader(s); if(!gl.getShaderParameter(s,gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
    const pg = gl.createProgram(); gl.attachShader(pg,sh(gl.VERTEX_SHADER,C3_VS)); gl.attachShader(pg,sh(gl.FRAGMENT_SHADER,C3_FS));
    ['aId','aUv','aMat','iA','iB','iC','iD'].forEach((n,i) => gl.bindAttribLocation(pg,i,n));
    gl.linkProgram(pg); if(!gl.getProgramParameter(pg,gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(pg));
    const build = hi => { const topo = {uv:[],mat:[],idx:[]}, fr = []; for(let f=0;f<C3_NF;f++) fr.push(crowBuild(f/C3_NF, hi, f ? null : topo)); return c3Mesh(gl,fr,topo); };
    c3d.crowHi = build(true); c3d.crow = build(false);                                                       // full detail close to the camera, a light version for the distant flock
    const fm = c3FeatherMesh(); c3d.feather = c3Mesh(gl,[fm.P],fm.topo);
    const F = C3_ZC/(H/2), n = 40, fa = 6000, A = -(fa+n)/(fa-n), B = -2*fa*n/(fa-n);                      // plane z=0 maps exactly onto the 1280x720 canvas
    c3d.cv = cv; c3d.acc = c3Accum(gl); c3d.VP = new Float32Array([F*H/W,0,0,0, 0,F,0,0, 0,0,A,-1, 0,0,B-A*C3_ZC,C3_ZC]);
    c3d.u = {}; for(const k of ['uVat','uNrm','uVP','uNF','uRows','uCam','uFog','uRoom']) c3d.u[k] = gl.getUniformLocation(pg,k);
    cv.addEventListener('webglcontextlost', ev => { ev.preventDefault(); c3d.ok = false; });
    Object.assign(c3d,{gl,pg,cv,ok:true,room:[.32,.32,.32],roomAt:0});
    console.info(`3D crows ready: ${c3d.crowHi.count/3} triangles close up, ${c3d.crow.count/3} far away`);
  } catch(err){ console.warn('3D crows unavailable, using flat crows:', err); c3d.ok = false; }
  return c3d.ok;
}
const roomC = document.createElement('canvas'); roomC.width = 8; roomC.height = 6; const roomCtx = roomC.getContext('2d',{willReadFrequently:true});
function c3Room(){                                                                                         // light the crows with the colour and brightness of the real room
  const now = performance.now(); if(now-c3d.roomAt < 400 || !video.videoWidth) return; c3d.roomAt = now;
  roomCtx.drawImage(video,0,0,8,6); const d = roomCtx.getImageData(0,0,8,6).data, s = [0,0,0]; for(let i=0;i<d.length;i++) if(i%4 < 3) s[i%4] += Math.pow(d[i]/255,2.2)/48;
  const m = (s[0]+s[1]+s[2])/3+1e-3, lv = Math.min(.42,.16+.34*m);                                       // the picture itself is dimmed, so the crows are exposed to match
  c3d.lum = Math.pow(m,1/2.2); s.forEach((v,i) => { c3d.room[i] += (lv*(.55+.45*v/m) - c3d.room[i])*.4; });
}
function c3Put(m, pos, fwd, roll, sc, phase, alpha){                                                      // orient the crow along its flight direction, then bank it
  if(m.n >= C3_MAX) return;
  const f = V3.norm(fwd); let z = V3.cross(f,[0,1,0]); z = Math.hypot(...z) < 1e-3 ? [0,0,1] : V3.norm(z);
  const y = V3.cross(z,f), c = Math.cos(roll), s = Math.sin(roll), y2 = V3.add(V3.mul(y,c),V3.mul(z,s)), z2 = V3.sub(V3.mul(z,c),V3.mul(y,s));
  m.data.set([f[0]*sc,f[1]*sc,f[2]*sc,pos[0], y2[0]*sc,y2[1]*sc,y2[2]*sc,pos[1], z2[0]*sc,z2[1]*sc,z2[2]*sc,pos[2], phase,alpha,0,0], m.n++*16);
}
function c3Feather(x,y,vx,vy,ay,life,size){                                                                // screen-space values in, a feather tumbling through 3D out
  if(c3d.feats.length >= C3_FMAX) c3d.feats.shift();
  const r = () => rand(-1,1), a = V3.norm([r(),r(),r()+.01]), b = V3.norm(V3.cross(a,[.3,.8,.5]));
  c3d.feats.push({x:x-W/2, y:H/2-y, z:rand(-150,380), vx, vy:-vy, vz:rand(-200,320), ay:-ay, life, age:0, size:size*1.3, ax:V3.norm([r(),r(),r()+.01]), spin:rand(-7,7), b:[a,b,V3.cross(a,b)], sway:rand(0,6)});
}
function c3Update(dt){
  for(let i=c3d.feats.length-1;i>=0;i--){ const f = c3d.feats[i]; f.age += dt; if(f.age >= f.life){ c3d.feats.splice(i,1); continue; }
    const dr = Math.pow(.972,dt*60); f.vx = f.vx*dr + Math.sin(f.age*4+f.sway)*60*dt; f.vy = (f.vy+f.ay*dt)*dr; f.vz *= dr;
    f.x += f.vx*dt; f.y += f.vy*dt; f.z = Math.min(780, f.z+f.vz*dt); f.b = f.b.map(v => V3.axisRot(v,f.ax,f.spin*dt)); f.spin *= Math.pow(.99,dt*60); }
}
// Real motion blur: the scene is rendered at several instants inside one camera exposure and the pictures are averaged, like film does.
function c3Accum(g){
  const w = c3d.cv.width, h = c3d.cv.height, S = Math.min(4,g.getParameter(g.MAX_SAMPLES)), rb = f => { const r = g.createRenderbuffer(); g.bindRenderbuffer(g.RENDERBUFFER,r); g.renderbufferStorageMultisample(g.RENDERBUFFER,S,f,w,h); return r; };
  const ms = g.createFramebuffer(), c = rb(g.RGBA8), z = rb(g.DEPTH_COMPONENT24); g.bindFramebuffer(g.FRAMEBUFFER,ms); g.framebufferRenderbuffer(g.FRAMEBUFFER,g.COLOR_ATTACHMENT0,g.RENDERBUFFER,c); g.framebufferRenderbuffer(g.FRAMEBUFFER,g.DEPTH_ATTACHMENT,g.RENDERBUFFER,z);
  if(g.checkFramebufferStatus(g.FRAMEBUFFER) !== g.FRAMEBUFFER_COMPLETE) throw new Error('motion blur buffer');
  const t = g.createTexture(); g.bindTexture(g.TEXTURE_2D,t); g.texStorage2D(g.TEXTURE_2D,1,g.RGBA8,w,h); g.texParameteri(g.TEXTURE_2D,g.TEXTURE_MIN_FILTER,g.NEAREST); g.texParameteri(g.TEXTURE_2D,g.TEXTURE_MAG_FILTER,g.NEAREST);
  const fb = g.createFramebuffer(); g.bindFramebuffer(g.FRAMEBUFFER,fb); g.framebufferTexture2D(g.FRAMEBUFFER,g.COLOR_ATTACHMENT0,g.TEXTURE_2D,t,0); g.bindFramebuffer(g.FRAMEBUFFER,null);
  const mkS = (k,src) => { const s = g.createShader(k); g.shaderSource(s,src); g.compileShader(s); return s; }, pg = g.createProgram();
  g.attachShader(pg,mkS(g.VERTEX_SHADER,`#version 300 es\nvoid main(){ vec2 p = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0); gl_Position = vec4(p,0.0,1.0); }`));
  g.attachShader(pg,mkS(g.FRAGMENT_SHADER,`#version 300 es\nprecision highp float; uniform sampler2D uT; uniform float uW; out vec4 o; void main(){ o = texelFetch(uT, ivec2(gl_FragCoord.xy), 0)*uW; }`));
  g.linkProgram(pg); if(!g.getProgramParameter(pg,g.LINK_STATUS)) throw new Error(g.getProgramInfoLog(pg));
  return {ms, fb, t, pg, vao:g.createVertexArray(), uT:g.getUniformLocation(pg,'uT'), uW:g.getUniformLocation(pg,'uW')};
}
function c3Scene(g, tau){                                                                                  // one sharp picture, tau seconds before "now"
  const cm = c3d.crow, ch = c3d.crowHi, fm = c3d.feather; if(c3d.flock) c3d.flock(tau); fm.n = 0;
  for(const f of c3d.feats){ const s = f.size, b = tau ? f.b.map(v => V3.axisRot(v,f.ax,-f.spin*tau)) : f.b, k = Math.max(0,Math.min(1,(f.life-f.age)*2.2,f.age*9+.2)), q = s*k;
    fm.data.set([b[0][0]*q,b[0][1]*q,b[0][2]*q,f.x-f.vx*tau, b[1][0]*q,b[1][1]*q,b[1][2]*q,f.y-f.vy*tau, b[2][0]*q,b[2][1]*q,b[2][2]*q,f.z-f.vz*tau, 0,1,0,0], fm.n++*16); }
  g.useProgram(c3d.pg); g.enable(g.DEPTH_TEST); g.disable(g.BLEND); g.depthMask(true); g.clearColor(0,0,0,0); g.clear(g.COLOR_BUFFER_BIT|g.DEPTH_BUFFER_BIT);
  g.uniformMatrix4fv(c3d.u.uVP,false,c3d.VP); g.uniform3f(c3d.u.uCam,0,0,C3_ZC); g.uniform3f(c3d.u.uFog,.17,.175,.19); g.uniform1i(c3d.u.uVat,0); g.uniform1i(c3d.u.uNrm,1); g.uniform3fv(c3d.u.uRoom,c3d.room);
  for(const m of [ch,cm,fm]){ if(!m.n) continue; g.bindVertexArray(m.vao);
    g.activeTexture(g.TEXTURE1); g.bindTexture(g.TEXTURE_2D,m.nrm); g.activeTexture(g.TEXTURE0); g.bindTexture(g.TEXTURE_2D,m.pos); g.uniform1i(c3d.u.uNF,m.NF); g.uniform1i(c3d.u.uRows,m.rows);
    g.bindBuffer(g.ARRAY_BUFFER,m.inst); g.bufferSubData(g.ARRAY_BUFFER,0,m.data,0,m.n*16); g.drawElementsInstanced(g.TRIANGLES,m.count,g.UNSIGNED_SHORT,0,m.n); }
  g.bindVertexArray(null);
}
function c3Render(){
  const g = c3d.gl, w = c3d.cv.width, h = c3d.cv.height, live = !!(c3d.flock || c3d.crow.n || c3d.crowHi.n || c3d.feats.length);
  if(!live && !c3d.active) return; c3d.active = live; c3Room(); g.viewport(0,0,w,h);                      // idle: nothing to draw, nothing to clear
  const K = !live || !(c3d.flock || c3d.feats.length) ? 1 : maxCrows > 200 ? 10 : maxCrows > 120 ? 8 : avgDt < .042 ? 6 : 4, a = c3d.acc;
  if(K === 1){ g.bindFramebuffer(g.FRAMEBUFFER,null); c3Scene(g,0); }
  else { g.bindFramebuffer(g.FRAMEBUFFER,null); g.clearColor(0,0,0,0); g.clear(g.COLOR_BUFFER_BIT);
    for(let i=0;i<K;i++){ g.bindFramebuffer(g.FRAMEBUFFER,a.ms); c3Scene(g, i/K*.05);                       // 1/20 s exposure
      g.bindFramebuffer(g.READ_FRAMEBUFFER,a.ms); g.bindFramebuffer(g.DRAW_FRAMEBUFFER,a.fb); g.blitFramebuffer(0,0,w,h,0,0,w,h,g.COLOR_BUFFER_BIT,g.NEAREST);
      g.bindFramebuffer(g.FRAMEBUFFER,null); g.disable(g.DEPTH_TEST); g.enable(g.BLEND); g.blendFunc(g.ONE,g.ONE); g.useProgram(a.pg); g.bindVertexArray(a.vao); g.activeTexture(g.TEXTURE0); g.bindTexture(g.TEXTURE_2D,a.t); g.uniform1i(a.uT,0); g.uniform1f(a.uW,Math.ceil(255/K)/255); g.drawArrays(g.TRIANGLES,0,3); } }
  g.bindVertexArray(null); c3d.crow.n = c3d.crowHi.n = 0; c3d.flock = null;
}
function featherP(o){ if(c3d.ok) c3Feather(o.x,o.y,o.vx,o.vy,o.ay||0,o.life,o.size); else spawn(o); }

function featherBurst(cx,cy,n,j){                                                                        // the black feathers that explode out of (and back into) the body
  const dir = (j && j.dir) || 1;
  for(let q=0;q<n;q++){ const a = rand(0,6.283), v = rand(180,900), sx = cx+rand(-60,60), sy = cy+rand(-110,110);
    featherP({x:sx,y:sy,vx:Math.cos(a)*v - Math.sin(a)*v*.5*dir,vy:Math.sin(a)*v*.8 + Math.cos(a)*v*.4*dir - 60,ay:110,life:rand(1.6,3.6),size:rand(10,26),shape:'feather',rot:a,vr:rand(-9,9),drag:.972}); }
}
function crowPickView(z){ const r = Math.random(); return r < .3 ? 0 : r < .52 ? 1 : r < .7 ? 2 : r < .7 + .1 + .1*z ? 3 : 4; }   // mostly side views, some head-on
// Every crow flies the same kind of path: a vortex around the person that spirals outwards and is carried off by one shared "wind".
// Crows that come back fly that exact path in reverse, so the flock swirls back in and lands on your outline.
function spawnCrow(j, e, x, y, ret = false){
  if(!j.dir){ j.dir = Math.random() < .5 ? -1 : 1; }
  const C = j.org || [x,y], dx = x-C[0], dy = (y-C[1])/.7, z = Math.pow(Math.random(), 1.35);          // depth: 0 far/small, 1 near/large (most are far)
  j.crows.push({ret, cx:C[0], cy:C[1], t0:e, life:ret ? rand(1.1,1.8) : rand(2,3.1)*(1.15-.4*z), th0:Math.atan2(dy,dx), r0:Math.hypot(dx,dy),
    spin:j.dir*rand(1.3,2.3), rEnd:rand(650,1500)*(.7+.6*z), rise:rand(80,300), wind:rand(.5,1)*j.dir*-1, size:rand(15,30)*(.5+z), z,
    ph:rand(0,6), wob:rand(0,6), fr:rand(2.8,4.2), view:crowPickView(z),
    z0:(z-.4)*560, dz:!ret && Math.random() < .07 ? rand(700,1000) : rand(60,380)*(.3+z)});   // a few sweep right past the camera
}
function crowPos(c, e, uu){
  const r = c.r0 + c.rEnd*Math.pow(uu,1.5), th = c.th0 + c.spin*uu;
  return [c.cx + Math.cos(th)*r + c.wind*520*uu*uu + Math.sin(e*4+c.wob)*5*(1-uu), c.cy + Math.sin(th)*r*.7 - uu*c.rise];
}
function drawSharingan(x,y,r,a,rot){
  ctx.save(); ctx.translate(x,y); ctx.globalAlpha = a;
  const g = ctx.createRadialGradient(0,0,r*.1,0,0,r);
  g.addColorStop(0,'#ff5a4a'); g.addColorStop(.7,'#d4120a'); g.addColorStop(1,'#7a0500');
  ctx.shadowColor='#f22'; ctx.shadowBlur=40; ctx.fillStyle=g; ctx.beginPath(); ctx.arc(0,0,r,0,7); ctx.fill(); ctx.shadowBlur=0;
  ctx.strokeStyle='#100'; ctx.lineWidth=r*.04; ctx.beginPath(); ctx.arc(0,0,r*.6,0,7); ctx.stroke();
  ctx.fillStyle='#100'; ctx.beginPath(); ctx.arc(0,0,r*.16,0,7); ctx.fill();
  for(let i=0;i<3;i++){
    const ang = rot + i*Math.PI*2/3, hx = Math.cos(ang)*r*.6, hy = Math.sin(ang)*r*.6;
    ctx.beginPath(); ctx.arc(hx,hy,r*.11,0,7); ctx.fill();
    ctx.lineWidth=r*.07; ctx.lineCap='round'; ctx.beginPath(); ctx.arc(0,0,r*.6,ang-.95,ang); ctx.stroke();
  }
  ctx.restore();
}

// ---------- Karasu Bunshin, v6: the whole technique as one timed scene ----------
// 0.0 red ink flash, eyes turn red -> 0.55 the body turns to ink and bursts into big crows -> feathers rain down -> empty room
// -> a soft shadow appears, feathers gather -> the crows slam back together into a black silhouette -> you are back.
const INK_DISS = {fn:(...a) => DS.noise(...a), edge:[0,0,0], shadow:0};
const INK = {dur:8.6, vt:{start:.62, up:.85, down:.42, tail:1.32}, in:5.75, land:7.2};
const washC = mk(640,360), washCtx = washC.getContext('2d'), inkC = mk(640,360), inkCtx = inkC.getContext('2d'), redC = mk(640,360), redCtx = redC.getContext('2d');
let faceEyes = null;                                                                                      // [{x,y,r}] from the face model, only asked for during this technique
function inkBuild(j){                                                                                     // choose every crow of the scene up front, so its path can be evaluated at any instant (needed for true motion blur)
  const o = personCenter || [W/2,H*.6], pts = personPts.length > 40 ? personPts : Array.from({length:200}, () => { const a = rand(0,6.28), r = Math.sqrt(Math.random()); return [o[0]+Math.cos(a)*r*190, o[1]+Math.sin(a)*r*230]; });
  const N = maxCrows > 200 ? 120 : maxCrows > 120 ? 88 : 60, side = Math.random() < .5 ? -1 : 1; j.org = o; j.flock = [];
  for(const back of [false,true]) for(let i=0;i<N;i++){
    const s = pts[(Math.random()*pts.length)|0], big = i < N*.42, across = clamp01(.5 + side*(s[0]-o[0])/420);  // one side of the body goes first
    const ang = Math.atan2(s[1]-o[1]-40, (s[0]-o[0])*1.3) + rand(-.75,.75), R = rand(720,1500);
    const life = big ? rand(1.0,1.55) : rand(1.3,2.2), t0 = back ? INK.land - life + rand(-.36,.30) : .56 + across*.42 + rand(0,.42);
    j.flock.push({back, t0, life, x:s[0]-W/2, y:H/2-s[1], z:rand(-60,90), dx:Math.cos(ang)*R, dy:-Math.sin(ang)*R*.72 + rand(60,420), dz:big ? rand(-250,620) : rand(-900,250),
      arc:rand(-260,260), sz:big ? rand(58,104) : rand(26,52), hz:rand(4.6,6.6), ph:Math.random(), roll:rand(-.7,.7), face:V3.norm([rand(-1,1),rand(.1,1),rand(-.9,.9)])}); }
}
function inkCrowAt(c, u, o){                                                                              // 0 = clinging to the body, 1 = gone out of frame
  const f = Math.pow(clamp01((u-.10)/.90),1.55), a = Math.sin(f*Math.PI)*c.arc;
  o[0] = c.x + c.dx*f - c.dy*.0011*a; o[1] = c.y + c.dy*f + c.dx*.0011*a; o[2] = Math.min(860, c.z + c.dz*f*(.4+.6*f)); return o;
}
const inkA = [0,0,0], inkB = [0,0,0];
function inkFlock(j, e){                                                                                  // fills the instance buffers for one instant
  const lo = c3d.crow, hi = c3d.crowHi; lo.n = hi.n = 0;
  for(const c of j.flock){
    const v = (e-c.t0)/c.life; if(v <= 0 || v >= 1) continue; const u = c.back ? 1-v : v, p = inkCrowAt(c,u,inkA), q = inkCrowAt(c,Math.min(1.02,u+.03),inkB);
    let d = [q[0]-p[0], q[1]-p[1], q[2]-p[2]]; if(c.back) d = V3.mul(d,-1);
    const m = Math.hypot(...d), w = Math.min(1,m/16), fw = V3.add(V3.mul(d,w/(m||1)), V3.mul(c.face,1.05-w));             // still perched: face any way; flying: follow the path
    const grow = Math.min(1, .45+u*6), s = c.sz*grow*1.15, px = s*C3_ZC/Math.max(80,C3_ZC-p[2]);
    c3Put(px > 62 && hi.n < (maxCrows > 200 ? 16 : maxCrows > 120 ? 8 : 3) ? hi : lo, p, fw, c.roll*(1-.5*w), s, e*c.hz+c.ph, 1); }
}
function inkFeathers(n, x, y, sx, sy, sp, up, life){ for(let i=0;i<n;i++){ const a = rand(0,6.283), v = Math.pow(Math.random(),.7)*sp; c3Feather(x+rand(-sx,sx), y+rand(-sy,sy), Math.cos(a)*v, Math.sin(a)*v-up, 150, rand(...life), Math.random() < .14 ? rand(36,56) : rand(11,27)); } }
function drawInk(j, e, d, dt, vz){
  const o = j.org, grade = Math.max(pulse(e,.30,.42,2.6,3.7), pulse(e,5.2,6.3,7.7,8.55));
  const gone = clamp01(vz);
  if(grade > .01){                                                                                       // white-hot backdrop and dark wine-red corners, behind you, never over you
    const g = washCtx, w = 640, h = 360, cx = clamp01(o[0]/W)*w, cy = Math.min(.55,o[1]/H)*h; g.globalCompositeOperation = 'source-over'; g.clearRect(0,0,w,h);
    const v = g.createRadialGradient(cx,cy,w*.24,cx,cy,w*.74); v.addColorStop(0,'rgba(74,30,40,0)'); v.addColorStop(.5,'rgba(74,30,40,.42)'); v.addColorStop(1,'rgba(34,8,16,.86)'); g.fillStyle = v; g.fillRect(0,0,w,h);
    const l = g.createRadialGradient(cx,cy,0,cx,cy,w*.44); l.addColorStop(0,'rgba(226,230,223,.80)'); l.addColorStop(.5,'rgba(222,224,218,.58)'); l.addColorStop(1,'rgba(214,206,206,0)'); g.fillStyle = l; g.fillRect(0,0,w,h);
    if(gone < .999){ inkCtx.globalCompositeOperation = 'source-over'; inkCtx.clearRect(0,0,w,h); inkCtx.drawImage(maskC,0,0,w,h); inkCtx.globalCompositeOperation = 'destination-out'; if(gone > .01) inkCtx.drawImage(dissUp,0,0,w,h);
      g.globalCompositeOperation = 'destination-out'; g.drawImage(inkC,0,0); }
    ctx.globalAlpha = grade; ctx.drawImage(washC,0,0,W,H); ctx.globalAlpha = 1;
  }
  const ink = Math.max(sstep((e-.62)/.55)*(e < 3 ? 1 : 0), e > 5 ? 1-sstep((e-(INK.land+.22))/.42) : 0);      // skin and clothes flood with black before they break up
  if(ink > .01 && gone < .999){ inkCtx.globalCompositeOperation = 'source-over'; inkCtx.clearRect(0,0,640,360); inkCtx.drawImage(maskC,0,0,640,360); inkCtx.globalCompositeOperation = 'destination-out'; if(gone > .01) inkCtx.drawImage(dissUp,0,0,640,360);
    inkCtx.globalCompositeOperation = 'source-in'; inkCtx.fillStyle = '#060608'; inkCtx.fillRect(0,0,640,360); ctx.globalAlpha = ink*.96; ctx.drawImage(inkC,0,0,W,H); ctx.globalAlpha = 1; }
  const eye = Math.max(pulse(e,.02,.1,.78,.95), pulse(e,INK.land,INK.land+.15,8.0,8.55)); if(eye > .01 && faceEyes) drawRedEyes(eye, e);
  if(e < .46){                                                                                           // red ink flash: everything dark turns red, everything bright turns black
    const g = redCtx, k = Math.max(.8,Math.min(3.2,.55/Math.max(.08,c3d.lum||.4))); g.globalCompositeOperation = 'source-over'; g.filter = `grayscale(1) brightness(${k.toFixed(2)}) contrast(1.9) invert(1)`; g.drawImage(video,0,0,640,360); g.filter = 'none';
    g.globalCompositeOperation = 'multiply'; g.fillStyle = '#ff0508'; g.fillRect(0,0,640,360); ctx.globalAlpha = e < .30 ? Math.min(1,e/.05) : 1-(e-.30)/.16; ctx.drawImage(redC,0,0,W,H); ctx.globalAlpha = 1; }
  const at = (k,t) => e >= t && !j[k] && (j[k] = true);
  if(at('f1',.85)) inkFeathers(26,o[0],o[1],150,170,420,60,[1.6,2.8]);
  if(at('f2',1.1)) inkFeathers(60,o[0],o[1],210,210,760,150,[1.7,3.2]);
  if(at('f3',1.5)){ inkFeathers(56,o[0],o[1],330,260,620,140,[1.7,3.0]); addShake(7,.35); }
  if(e > 5.0 && e < 6.7 && Math.random() < dt*48){ const x = o[0]+rand(-420,420), y = o[1]+rand(-250,300); c3Feather(x,y,(o[0]-x)*.5+rand(-60,60),(o[1]-y)*.3-rand(120,330),70,rand(.9,1.9),Math.random() < .16 ? rand(34,54) : rand(11,26)); }
  if(at('f4',INK.land+.05)){ inkFeathers(46,o[0],o[1],170,200,640,80,[.8,1.5]); addShake(10,.35); }
  c3d.flock = t => inkFlock(j, e-t);
}
function drawRedEyes(a, e, eyes = faceEyes){
  for(const q of eyes){ const r = q.r; ctx.save(); ctx.translate(q.x,q.y); ctx.globalAlpha = a; ctx.globalCompositeOperation = 'lighter';
    const g = ctx.createRadialGradient(0,0,0,0,0,r*4.2); g.addColorStop(0,'rgba(255,30,20,.75)'); g.addColorStop(.35,'rgba(220,0,0,.28)'); g.addColorStop(1,'rgba(160,0,0,0)'); ctx.fillStyle = g; ctx.fillRect(-r*5,-r*5,r*10,r*10);
    ctx.globalCompositeOperation = 'source-over'; ctx.beginPath(); ctx.ellipse(0,0,r*2.1,Math.max(1.5,q.open),q.tilt,0,7); ctx.clip();                 // stay between the eyelids
    ctx.fillStyle = '#c80a0a'; ctx.beginPath(); ctx.arc(0,0,r*1.06,0,7); ctx.fill(); ctx.strokeStyle = '#1a0000'; ctx.lineWidth = r*.16; ctx.stroke();
    ctx.fillStyle = '#120000'; ctx.beginPath(); ctx.arc(0,0,r*.27,0,7); ctx.fill(); for(let i=0;i<3;i++){ const t = e*4+i*2.094; ctx.beginPath(); ctx.arc(Math.cos(t)*r*.62,Math.sin(t)*r*.62,r*.18,0,7); ctx.fill(); }
    ctx.restore(); }
}

// ---------- vanish effects ----------
// They use the same machinery as the crow technique: the learned background hides your body while the effect dissolves you
// in a style of its own, and brings you back again at the end.
const clamp01 = v => v < 0 ? 0 : v > 1 ? 1 : v;
const sstep = v => { v = clamp01(v); return v*v*(3-2*v); };
const pulse = (e,a,b,c,d) => sstep((e-a)/(b-a)) * (1 - sstep((e-c)/(d-c)));
const DEF_BOX = {x0:W*.34, y0:H*.1, x1:W*.66, y1:H*.95};
let tpBox = {...DEF_BOX, cx:W/2, cy:H*.525, w:W*.32, h:H*.85}, boxAt = -1;
dissBox = {x0:tpBox.x0/8, y0:tpBox.y0/8, w:tpBox.w/8, h:tpBox.h/8, cx:tpBox.cx/8, cy:tpBox.cy/8};
function updateBox(){                                                                                      // bounding box of the person (smoothed)
  if(boxAt === frameNow) return; boxAt = frameNow;
  let x0 = LW, x1 = -1, y0 = LH, y1 = -1;
  if(segmenter) for(let i=0;i<LW*LH;i++) if(personDil[i] > .5){ const x = i%LW, y = (i/LW)|0; if(x<x0) x0=x; if(x>x1) x1=x; if(y<y0) y0=y; if(y>y1) y1=y; }
  const got = x1 - x0 > 4 && y1 - y0 > 6, t = got ? {x0:x0*8, y0:y0*8, x1:(x1+1)*8, y1:(y1+1)*8} : DEF_BOX, k = .3;
  for(const q of ['x0','y0','x1','y1']) tpBox[q] += (t[q]-tpBox[q])*k;
  tpBox.w = tpBox.x1-tpBox.x0; tpBox.h = tpBox.y1-tpBox.y0; tpBox.cx = (tpBox.x0+tpBox.x1)/2; tpBox.cy = (tpBox.y0+tpBox.y1)/2;
  dissBox = {x0:tpBox.x0/8, y0:tpBox.y0/8, w:tpBox.w/8, h:tpBox.h/8, cx:tpBox.cx/8, cy:tpBox.cy/8};
}
const nb = (v,a,len) => clamp01((v-a)/(len||1));
const DS = {                                                                                               // how the body dissolves (0 = first to go)
  noise:   (x,y,nz) => nz*.8 + (y/LH)*.2,
  radial:  (x,y,nz) => Math.min(1, Math.hypot((x-dissBox.cx)/(dissBox.w*.6+1), (y-dissBox.cy)/(dissBox.h*.55+1))/1.1)*.8 + nz*.2,
};
const DISS_DEFAULT = {fn:DS.noise, edge:[40,40,46], shadow:.1};
dissStyle = DISS_DEFAULT;

const once = (j,k,cond,fn) => { if(cond && !j['_'+k]){ j['_'+k] = 1; fn(); } };
const lighter = fn => { ctx.save(); ctx.globalCompositeOperation = 'lighter'; fn(); ctx.restore(); };
function edgeSparks(vz,n,make){ if(frontPts.length && vz > .02 && vz < .98) for(let q=0;q<n;q++){ const p = frontPts[(Math.random()*frontPts.length)|0]; make(p[0],p[1]); } }
let bgC = null;
function bgImage(){                                                                                        // the learned background without you in it
  if(!bgC) bgC = mk(W,H);
  const c = bgC.getContext('2d'); c.globalCompositeOperation = 'source-over'; c.fillStyle = '#0b0d12'; c.fillRect(0,0,W,H);
  if(room.ok) c.drawImage(emptyC,0,0); else { c.drawImage(tinyC,0,0,W,H); c.drawImage(fillC,0,0,W,H); c.drawImage(plateC,0,0,W,H); } c.fillStyle = `rgba(0,0,0,${1-dimNow})`; c.fillRect(0,0,W,H); return bgC;
}

const TPS = {
  kamui: {name:'Kamui', jp:'神威', color:'#c070ff', dur:6.0, style:'radial', edge:[190,70,255], vt:{start:.5,up:2.0,down:2.0},
    draw(j,e,d,dt,vz,rising,B){
      const vs = Math.pow(Math.max(0,Math.sin(Math.PI*clamp01(e/d))),.6), R = (70+Math.max(B.w,B.h)*.48)*vs, cx = B.cx, cy = B.cy;
      if(R > 8){
        const bg = plateTicks >= 3 ? bgImage() : null;
        for(let k=0;k<7;k++){ const r = R*(1-k/7); ctx.save(); ctx.beginPath(); ctx.arc(cx,cy,r,0,7); ctx.clip(); ctx.translate(cx,cy); ctx.rotate(e*(.8+k*.35)*(k%2 ? -1 : 1) + k*.4); ctx.scale(1+k*.1,1+k*.1);
          if(bg) ctx.drawImage(bg,-cx,-cy,W,H); else { ctx.fillStyle = '#10051c'; ctx.fillRect(-W,-H,W*2,H*2); } ctx.fillStyle = `rgba(30,0,50,${.12+k*.05})`; ctx.fillRect(-W,-H,W*2,H*2); ctx.restore(); }
        ctx.save(); ctx.lineCap = 'round'; for(let arm=0;arm<4;arm++){ ctx.beginPath(); for(let t=0;t<=1;t+=.02){ const a = arm*Math.PI/2 + e*3.2 + t*7, r = R*(1-t*.97); const x = cx+Math.cos(a)*r, y = cy+Math.sin(a)*r*.96; t ? ctx.lineTo(x,y) : ctx.moveTo(x,y); }
          ctx.strokeStyle = 'rgba(8,0,18,.8)'; ctx.lineWidth = 9; ctx.stroke(); ctx.strokeStyle = `rgba(200,120,255,${.5*vs})`; ctx.lineWidth = 2; ctx.stroke(); } ctx.restore();
        const g = ctx.createRadialGradient(cx,cy,0,cx,cy,R*.3); g.addColorStop(0,'rgba(0,0,0,1)'); g.addColorStop(1,'rgba(0,0,0,0)'); ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx,cy,R*.3,0,7); ctx.fill();
        lighter(() => { ctx.strokeStyle = `rgba(190,90,255,${.7*vs})`; ctx.lineWidth = 6; ctx.shadowColor = '#b050ff'; ctx.shadowBlur = 30; ctx.beginPath(); ctx.arc(cx,cy,R,0,7); ctx.stroke(); });
      }
      edgeSparks(vz,3,(x,y) => { const dx = cx-x, dy = cy-y, l = Math.hypot(dx,dy)+1; spawn({x,y,vx:dx/l*260-dy/l*220,vy:dy/l*260+dx/l*220,life:rand(.5,.9),size:rand(4,9),hue:rand(270,300),drag:.97}); });
      once(j,'go',e >= .5,() => addShake(6,.5));
    }},
  slingring: {name:'Sling Ring', jp:'スリング・リング', color:'#ff9a2a', dur:4.4, style:'radial', edge:[255,150,30], vt:{start:.7,up:.9,down:.9},
    draw(j,e,d,dt,vz,rising,B,vt){
      const open = Math.max(pulse(e,0,.55,vt.start+vt.up+.2,vt.start+vt.up+.7), pulse(e,d-vt.down-.7,d-vt.down-.15,d-.5,d)), R = Math.max(B.w,B.h)*.58*open, cx = B.cx, cy = B.cy;
      if(R > 6){
        const g = ctx.createRadialGradient(cx,cy,R*.1,cx,cy,R); g.addColorStop(0,`rgba(10,4,0,${.9*open})`); g.addColorStop(.85,`rgba(40,14,0,${.7*open})`); g.addColorStop(1,'rgba(60,20,0,0)'); ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx,cy,R,0,7); ctx.fill();
        lighter(() => { ctx.shadowColor = '#ff8a1a'; ctx.shadowBlur = 28; ctx.strokeStyle = `rgba(255,170,50,${open})`; ctx.lineWidth = 7; ctx.beginPath(); ctx.arc(cx,cy,R,0,7); ctx.stroke(); ctx.lineWidth = 2.5; ctx.strokeStyle = `rgba(255,230,160,${open})`; ctx.beginPath(); ctx.arc(cx,cy,R*.82,0,7); ctx.stroke();
          ctx.lineWidth = 2; for(let m=0;m<2;m++){ ctx.beginPath(); for(let i=0;i<=6;i++){ const a = e*(m ? -1.1 : 1.3) + i*Math.PI/3*(m ? 1 : 2)*(1) ; const x = cx+Math.cos(a)*R*.78, y = cy+Math.sin(a)*R*.78; i ? ctx.lineTo(x,y) : ctx.moveTo(x,y); } ctx.strokeStyle = `rgba(255,190,80,${.8*open})`; ctx.stroke(); } });
        for(let q=0;q<7;q++){ const a = rand(0,6.283), v = rand(150,520); spawn({x:cx+Math.cos(a)*R,y:cy+Math.sin(a)*R,vx:Math.cos(a+1.4)*v*.6+Math.cos(a)*v*.5,vy:Math.sin(a+1.4)*v*.6+Math.sin(a)*v*.5,ay:240,life:rand(.4,.9),size:rand(3,7),hue:rand(22,40),lum:58,drag:.97}); }
      }
      edgeSparks(vz,3,(x,y) => spawn({x,y,vx:(cx-x)*1.6,vy:(cy-y)*1.6,life:rand(.4,.7),size:rand(4,8),hue:rand(25,40),drag:.96}));
      once(j,'go',e >= .55,() => addShake(6,.3)); once(j,'back',e >= d-vt.down-.4,() => { flash = .3; });
    }},
};
// ---------- Kamui, v9: space itself is bent (WebGL2) ----------
// The live picture is split into two layers: the relit empty room and you (cut out with the person mask). Both are resampled through a vortex around your eye.
// You follow the exact path of a fluid running down a drain: r0² = r² + A(t), with the angle winding up as a logarithmic spiral. The room only twists and creases, then springs back.
const KAM = {dur:6.9, in:.5, gone:2.65, back:4.15, home:5.75, N:12, shutter:1/22};
const kam = {ok:false, tried:false, fresh:0};
const kamFullC = mk(W,H), kamFull = kamFullC.getContext('2d'), kamPairC = mk(W,H), kamPair = kamPairC.getContext('2d'), kamBgC = mk(W,H), kamBg = kamBgC.getContext('2d'), kamNearC = mk(W,H), kamNear = kamNearC.getContext('2d');
const KAM_FS = `#version 300 es
precision highp float;
uniform sampler2D uCam, uBg, uMask;
uniform vec2 uC; uniform vec4 uP[${KAM.N}]; uniform vec4 uE, uR; uniform float uT; uniform int uN;
in vec2 vP; out vec4 o;
float h2(vec2 p){ p = fract(p*vec2(123.34,456.21)); p += dot(p,p+45.32); return fract(p.x*p.y); }
float vn(vec2 p, float wrap){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f); float x0 = mod(i.x,wrap), x1 = mod(i.x+1.,wrap);          // value noise, seamless around the circle
  return mix(mix(h2(vec2(x0,i.y)),h2(vec2(x1,i.y)),f.x), mix(h2(vec2(x0,i.y+1.)),h2(vec2(x1,i.y+1.)),f.x), f.y); }
const vec2 SZ = vec2(${W}.,${H}.);
void main(){
  vec2 d = vP-uC; float r = length(d), th = atan(d.y,d.x), dj = h2(gl_FragCoord.xy+fract(uT)*61.);
  float rs = sqrt(r*r+90.), str = uE.x, reach = uE.y, env = str*exp(-r*r/(reach*reach)), lr = log(rs/60.);
  // creases: folds of space along the spiral arms, irregular so they never look drawn
  float sp = th + uE.z*lr + uE.w, tu = sp/6.28318+8.;
  float n1 = vn(vec2(tu*5.,lr*1.6-uT*.9),5.), n2 = vn(vec2(tu*11.,lr*2.3-uT*1.7+7.),11.);
  float ph = sp*3. + (n1-.5)*3.4, ph2 = sp*7. + (n2-.5)*4.;
  float fold = sin(ph)*.7 + sin(ph2)*.3, slope = cos(ph)*.7 + cos(ph2)*.45;
  float crease = pow(.5+.5*sin(ph),5.)*.7 + pow(.5+.5*sin(ph2),7.)*.35;
  vec2 er = d/max(r,1.), et = vec2(-er.y,er.x), nrm = normalize(et+er*uE.z*.9);
  vec2 refr = nrm*slope*env*min(r,150.)*.11;
  // shock ripple when space snaps shut
  float rd = r-uR.x, rip = uR.y*exp(-rd*rd/(uR.z*uR.z)); refr += er*rip*rd/uR.z*34.;
  vec3 acc = vec3(0.), wsum = vec3(0.); float body = 0.;
  for(int k=0;k<uN;k++){
    vec4 P = uP[k]; float q = (float((k*5)%uN)+dj)/float(uN);                            // each instant of the shutter also carries one slice of the spectrum
    vec3 w = max(vec3(0.), 1.-abs(vec3(q)-vec3(.17,.5,.83))*vec3(2.6)); float ca = 1.+(q-.5)*(.04*env+.04*rip);
    // the room: a local twist and a slight pinch
    float tb = P.w*exp(-r*r/(reach*reach*.55)), rb = r*(1.+.45*env)*ca; float a = th+tb;
    vec2 sb = uC+vec2(cos(a),sin(a))*rb+refr;
    vec3 c = texture(uBg,sb/SZ).rgb;
    // you: everything at radius r now came from radius r0
    float z = r*P.y, r0 = sqrt(z*z+P.x); a = th+tb*.8+P.z*log(max(r0,rs)/rs);
    vec2 s0 = uC+vec2(cos(a),sin(a))*r0*ca+refr;
    vec2 over = max(max(-s0,s0-SZ),0.); float edge = 1.-smoothstep(20.,190.,max(over.x,over.y));   // where the camera cuts your body off, let it trail away
    float m = texture(uMask,s0/SZ).a; m = smoothstep(.2,.8,m)*edge*(1.-smoothstep(.8,.98,(P.y-1.)/.9));                    // the very last of you fades, so no sliver is left hanging in the empty room
    vec3 p = texture(uCam,s0/SZ).rgb; float deep = clamp(1.-rs/max(r0,1.),0.,1.);
    p *= 1.-.55*deep*deep;                                                                // the deeper it is drawn in, the less light gets out
    c = mix(c,p,m); acc += c*c*w; wsum += w; body += m;
  }
  vec3 c = acc/wsum; body /= float(uN);
  float lit = 1.+env*(fold*.42-.16) - env*crease*.46; c *= max(lit,0.)*max(lit,0.);
  float streak = vn(vec2(tu*46.,lr*2.2-uT*5.5),46.)*vn(vec2(tu*19.,lr*1.3-uT*3.1),19.); c += vec3(.62,.70,.82)*smoothstep(.45,.95,streak)*env*.35*smoothstep(20.,120.,r);   // air rushing in
  float arm = pow(.5+.5*sin(sp*3.+(n1-.5)*1.6),3.), hr = uR.w*(1.+.4*(arm-.5));                      // black arms winding into a black core
  c *= 1.-arm*env*.78*exp(-r/(uR.w*4.+1.))*step(1.,uR.w);
  c *= smoothstep(hr*.55,hr*1.25+.01,r);
  c *= 1.-.4*str*smoothstep(150.,900.,r); c *= 1.+rip*.35;
  o = vec4(sqrt(max(c,0.))+(dj-.5)*.014,1.);                                                          // a little camera grain, so repainted wall does not look airbrushed
}`;
function initKamui(){
  if(kam.tried) return; kam.tried = true;
  try {
    const cv = mk(W,H), gl = cv.getContext('webgl2',{alpha:false,antialias:false,powerPreference:'high-performance'}); if(!gl) throw new Error('no WebGL2');
    const sh = (t,src) => { const s = gl.createShader(t); gl.shaderSource(s,src); gl.compileShader(s); if(!gl.getShaderParameter(s,gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
    const pr = gl.createProgram(); gl.attachShader(pr,sh(gl.VERTEX_SHADER,`#version 300 es
out vec2 vP; void main(){ vec2 p = vec2((gl_VertexID<<1)&2,gl_VertexID&2); vP = vec2(p.x,1.-p.y)*vec2(${W}.,${H}.); gl_Position = vec4(p*2.-1.,0.,1.); }`));
    gl.attachShader(pr,sh(gl.FRAGMENT_SHADER,KAM_FS)); gl.linkProgram(pr); if(!gl.getProgramParameter(pr,gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(pr));
    gl.useProgram(pr); const U = n => gl.getUniformLocation(pr,n);
    kam.tex = ['uCam','uBg','uMask'].map((n,i) => { const t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0+i); gl.bindTexture(gl.TEXTURE_2D,t); gl.uniform1i(U(n),i);
      for(const [k,v] of [[gl.TEXTURE_WRAP_S,gl.MIRRORED_REPEAT],[gl.TEXTURE_WRAP_T,gl.MIRRORED_REPEAT],[gl.TEXTURE_MIN_FILTER,i < 2 ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR],[gl.TEXTURE_MAG_FILTER,gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D,k,v); return t; });
    kam.u = {C:U('uC'),P:U('uP'),E:U('uE'),R:U('uR'),T:U('uT'),N:U('uN')}; gl.bindVertexArray(gl.createVertexArray()); gl.viewport(0,0,W,H);
    cv.addEventListener('webglcontextlost', () => { kam.ok = false; });
    kam.gl = gl; kam.cv = cv; kam.ok = true;
  } catch(e){ console.warn('Kamui shader unavailable, using the simple version:', e.message); }
}
function kamUpload(){                                                                                    // once per new mask: the frame, its own mask, and the empty room for that moment
  if(!RELIT.ready || (RELIT.mask !== maskCount && frameNow - RELIT.at > 80)) buildPatch();
  kamNear.globalCompositeOperation = 'source-over'; kamNear.clearRect(0,0,W,H); kamNear.drawImage(haloC,0,0,W,H); kamNear.drawImage(haloUp,0,0,W,H); kamNear.globalCompositeOperation = 'source-in'; kamNear.drawImage(patchC,0,0);
  kamBg.drawImage(kamPairC,0,0); kamBg.drawImage(kamNearC,0,0);
  const gl = kam.gl; gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,false);
  [kamPairC,kamBgC,maskC].forEach((c,i) => { gl.activeTexture(gl.TEXTURE0+i); gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,c); if(i < 2) gl.generateMipmap(gl.TEXTURE_2D); });
}
const kamPull = e => e < KAM.in ? 0 : e < KAM.gone ? Math.pow((e-KAM.in)/(KAM.gone-KAM.in),3.9) : e < KAM.back ? 1 : e < KAM.home ? Math.pow(1-(e-KAM.back)/(KAM.home-KAM.back),3.9) : 0;   // how much of you has gone down the drain
const spring = (t,k,w) => t < 0 ? 0 : Math.exp(-t*k)*Math.cos(t*w);
function kamTwist(e){                                                                                    // how far the room is wound up; it overshoots when released
  const a = e < KAM.gone ? Math.pow(sstep(e/KAM.gone),1.3) : spring(e-KAM.gone,6,13), b = e < KAM.back-.5 ? 0 : e < KAM.back ? sstep((e-KAM.back+.5)/.5) : e < KAM.home ? 1-.75*sstep((e-KAM.back)/(KAM.home-KAM.back)) : .25*spring(e-KAM.home,6,12);
  return 2.3*(a+b);
}
function drawKamuiEye(a, e, q){                                                                          // red iris with a three-bladed black pinwheel, kept between the eyelids
  const r = q.r*1.1; ctx.save(); ctx.translate(q.x,q.y); ctx.globalAlpha = a; ctx.globalCompositeOperation = 'lighter';
  const g = ctx.createRadialGradient(0,0,0,0,0,r*4.5); g.addColorStop(0,'rgba(255,25,15,.7)'); g.addColorStop(.35,'rgba(210,0,0,.26)'); g.addColorStop(1,'rgba(160,0,0,0)'); ctx.fillStyle = g; ctx.fillRect(-r*5,-r*5,r*10,r*10);
  ctx.globalCompositeOperation = 'source-over'; ctx.beginPath(); ctx.ellipse(0,0,r*2.1,Math.max(2,q.open*1.1),q.tilt,0,7); ctx.clip();
  ctx.fillStyle = '#d00c0c'; ctx.beginPath(); ctx.arc(0,0,r,0,7); ctx.fill(); ctx.rotate(e*e*5); ctx.fillStyle = '#0a0000';
  for(let i=0;i<3;i++){ ctx.rotate(2.0944); ctx.beginPath(); ctx.moveTo(r*.2,0); ctx.quadraticCurveTo(r*.75,-r*.12,r*.55,-r*.8); ctx.quadraticCurveTo(r*1.15,-r*.2,r*.62,r*.42); ctx.quadraticCurveTo(r*.45,r*.3,r*.2,0); ctx.fill(); }
  ctx.beginPath(); ctx.arc(0,0,r*.27,0,7); ctx.fill(); ctx.strokeStyle = '#120000'; ctx.lineWidth = r*.14; ctx.beginPath(); ctx.arc(0,0,r,0,7); ctx.stroke(); ctx.restore();
}
function kamuiSfx(){                                                                                     // all synthesized: a rush of air that winds up, a thump, silence, then the same unwinding
  if(!actx) return; if(actx.state === 'suspended') actx.resume();
  const t0 = actx.currentTime+.02, rush = (a,b,up,vol) => {
    const g = actx.createGain(), v = actx.createGain(), n = noiseSrc(), bp = actx.createBiquadFilter(), lp = actx.createBiquadFilter(), lfo = actx.createOscillator(), dep = actx.createGain(), sub = actx.createOscillator(), sg = actx.createGain(), sl = actx.createBiquadFilter();
    const lo = up ? a : b, hi = up ? b : a, ramp = (q,x,y) => { q.setValueAtTime(up ? x : y,a); q.exponentialRampToValueAtTime(up ? y : x,b); };
    bp.type = 'bandpass'; bp.Q.value = 1.6; ramp(bp.frequency,110,1150); lp.type = 'lowpass'; ramp(lp.frequency,500,2600);
    lfo.type = 'sine'; ramp(lfo.frequency,2.5,15); dep.gain.value = .38; lfo.connect(dep); dep.connect(v.gain); v.gain.value = .62;            // the swirl: it pulses faster as the spiral tightens
    sub.type = 'sawtooth'; ramp(sub.frequency,34,88); sl.type = 'lowpass'; sl.frequency.value = 190; sg.gain.value = .55; sub.connect(sl); sl.connect(sg); sg.connect(g);
    const quiet = .11; g.gain.setValueAtTime(up ? .0001 : quiet,a); if(up){ g.gain.exponentialRampToValueAtTime(quiet,a+.3); g.gain.exponentialRampToValueAtTime(vol,b-.03); g.gain.linearRampToValueAtTime(0,b+.02); } else { g.gain.linearRampToValueAtTime(vol,a+.06); g.gain.exponentialRampToValueAtTime(quiet,b); g.gain.linearRampToValueAtTime(0,b+.05); }
    n.connect(bp); bp.connect(lp); lp.connect(v); v.connect(g); g.connect(master); n.loop = true; for(const o of [n,lfo,sub]){ o.start(a); o.stop(b+.1); }
  };
  rush(t0+.1,t0+KAM.gone,true,1.5); thud(t0+KAM.gone); rush(t0+KAM.back-.25,t0+KAM.home+.25,false,1.1); thud(t0+KAM.home-.05);
}
function drawKamui(j, e){
  if(j.seen !== maskCount || !j.up){ if(!kam.paired) kamPair.drawImage(video,0,0,W,H); j.seen = maskCount; j.up = true; kamUpload(); }
  // centre: your right eye when the face is found, else the middle of the head. It follows you while nothing is being pulled, then stays put.
  const q = faceEyes && faceEyes[0], tx = q ? q.x : tpBox.cx, ty = q ? q.y : tpBox.y0+Math.min(tpBox.h*.4,170);
  if(!j.c || (q && !j.eyed && e < KAM.in+.35)) j.c = [tx,ty]; if(q) j.eyed = true;
  if(e < KAM.in+.2 || (e > KAM.gone+.3 && e < KAM.back-.5)){ const f = 1-Math.exp(-12*Math.max(0,e-(j.le||0))); j.c[0] += (tx-j.c[0])*f; j.c[1] += (ty-j.c[1])*f; } j.le = e;
  const [cx,cy] = j.c;
  if(e < KAM.in || !j.R || (e > KAM.gone+.3 && e < KAM.back)) j.R = Math.min(1150,Math.max(...[[tpBox.x0,tpBox.y0],[tpBox.x1,tpBox.y0],[tpBox.x0,tpBox.y1],[tpBox.x1,tpBox.y1]].map(([x,y]) => Math.hypot(x-cx,y-cy)))*1.04+40);
  const N = avgDt > .03 ? 6 : avgDt > .021 ? 9 : KAM.N, P = new Float32Array(KAM.N*4);
  for(let k=0;k<N;k++){ const t = Math.max(0,e-KAM.shutter*(k/N)), u = kamPull(t); P.set([u*j.R*j.R, 1+.9*u*u, 1.35+1.5*u, kamTwist(t)],k*4); }
  const str = Math.min(1,Math.max(pulse(e,.12,1.25,KAM.gone-.05,KAM.gone+.22), .95*pulse(e,KAM.back-.55,KAM.back,KAM.home-.35,KAM.home+.25))), pull = kamPull(e);
  const r1 = e-KAM.gone, r2 = e-KAM.home, rt = r2 > 0 ? r2 : r1, rip = rt > 0 && rt < .7 ? (1-rt/.7)*(r2 > 0 ? .6 : 1) : 0;
  const gl = kam.gl, u = kam.u; gl.uniform2f(u.C,cx,cy); gl.uniform4fv(u.P,P); gl.uniform1i(u.N,N); gl.uniform1f(u.T,e);
  gl.uniform4f(u.E,str,300+130*str,2.1,e*2.6+pull*3); gl.uniform4f(u.R,40+rt*1500,rip,60+rt*70,str*(10+62*sstep((e-.7)/1.7))*sstep((e-.55)/.4)); gl.drawArrays(gl.TRIANGLES,0,3);
  ctx.save(); ctx.globalAlpha = sstep(e/.3)*(1-sstep((e-KAM.home-.45)/.6)); ctx.drawImage(kam.cv,0,0); ctx.restore();
  const eye = Math.max(pulse(e,.03,.2,KAM.in+.15,KAM.in+.5), pulse(e,KAM.home-.1,KAM.home+.05,KAM.dur-.6,KAM.dur-.1)); if(eye > .01 && q) drawKamuiEye(eye,e,q);
  once(j,'pop',e >= KAM.gone,() => addShake(9,.3)); once(j,'home',e >= KAM.home,() => addShake(5,.25));
  if(e > KAM.in && e < KAM.gone) addShake(1+3*pull,.05);
}

function drawTeleport(j,e,d,dt){
  const T = TPS[j.id]; if(!T) return;
  const vz = vanishAmount(e,d,j.vt), rising = vz > j.lastV; j.lastV = vz; updateBox();
  if(j.warp){ if(kam.ok){ drawKamui(j,e); return; } j.warp = false; }
  T.draw(j,e,d,dt,vz,rising,tpBox,j.vt);
}
function startTeleport(id){
  const T = TPS[id]; if(!T) return;
  for(let i=jutsus.length-1;i>=0;i--) if(jutsus[i].vanish) jutsus.splice(i,1);
  const j = {type:'tp', id, t0:frameNow, dur:T.dur, vanish:true, vt:T.vt, dstyle:{fn:DS[T.style], edge:T.edge}, lastV:0, x:W/2, y:H/2, size:140, sx:W/2, sy:H/2};
  jutsus.push(j);
  if(id === 'kamui'){ initKamui(); if(kam.ok && plateTicks >= 3){ j.warp = true; j.dur = KAM.dur; kam.paired = false; banner = null; kamuiSfx(); return; } }
  banner = {text:T.jp, sub:T.name, color:T.color, t0:frameNow, dur:2400};
}
roomBtn.onclick = () => { roomBtn.blur(); roomScan(); }; addEventListener('keydown', e => { if((e.key === 'r' || e.key === 'R') && !e.ctrlKey && !e.metaKey && !e.altKey && document.activeElement?.tagName !== 'SELECT') roomScan(); }); roomState(); roomLoad();
const callBtn = document.getElementById('callmode');                                                       // not remembered on reload, so the menus can never seem lost
function setCallMode(on){ stageEl.classList.toggle('call', on); callBtn.blur(); roomSay(on ? 'Call mode on. Press C to bring the menus back' : '', 2500); }
callBtn.onclick = () => setCallMode(true);
addEventListener('keydown', e => { if((e.key === 'c' || e.key === 'C') && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey && document.activeElement?.tagName !== 'SELECT' && !document.getElementById('start')) setCallMode(!stageEl.classList.contains('call')); });
const fxSel = document.getElementById('fxsel');                                                            // try any effect without the hand sign
function playEffect(id){
  if(id === 'kamehameha'){ const h = lastHand && frameNow-lastHand.t < 600 ? lastHand : {x:W/2,y:H*.55}; charge = {t:2, size0:100, lost:0, x:h.x, y:h.y}; fireBlast(); return; }
  const c = COMBOS.find(x => (x.tp || x.type) === id); if(!c) return;
  if(!lastHand || frameNow-lastHand.t > 600) lastHand = {x:W/2, y:H*.6, size:140, t:frameNow};
  startJutsu(c);
}
fxSel.innerHTML = COMBOS.map(c => `<option value="${c.tp || c.type}">${c.name}</option>`).join('') + '<option value="kamehameha">Kamehameha</option>';
fxSel.value = localStorage.getItem('fxsel') || 'crows'; if(!fxSel.value) fxSel.value = 'crows';
fxSel.onchange = () => { localStorage.setItem('fxsel', fxSel.value); fxSel.blur(); };
document.getElementById('fxgo').onclick = () => playEffect(fxSel.value);
addEventListener('keydown', e => { if((e.key === 't' || e.key === 'T') && !e.ctrlKey && !e.metaKey && !e.altKey && document.activeElement?.tagName !== 'SELECT') playEffect(fxSel.value); });

function drawJutsus(dt, now){
  const alive = lastHand && now-lastHand.t < 600;
  for(let ji=jutsus.length-1; ji>=0; ji--){
    const j = jutsus[ji], e = Math.max(0,(now-j.t0)/1000), d = j.dur;
    if(e >= d){ jutsus.splice(ji,1); continue; }
    const follows = j.type==='rasengan' || j.type==='chidori' || j.type==='amaterasu';
    let lostK = 1;
    if(follows){
      if(alive){ const f = Math.min(1,dt*14); j.x += (lastHand.x-j.x)*f; j.y += (lastHand.y-j.y)*f; j.size += (lastHand.size-j.size)*f; j.lostAt = 0; }
      else { j.lostAt = j.lostAt || now; lostK = 1 - (now-j.lostAt)/400; if(lostK <= 0){ jutsus.splice(ji,1); continue; } }
    }
    const k = Math.max(0, Math.min(1, e/.5) * (e > d-.6 ? (d-e)/.6 : 1) * lostK);
    const {x,y} = j, s = j.size;

    if(j.type==='rasengan'){
      const r = s*.75*k;
      ctx.globalCompositeOperation='lighter';
      let g = ctx.createRadialGradient(x,y,0,x,y,r*2.4);
      g.addColorStop(0,'rgba(190,235,255,.7)'); g.addColorStop(.5,'rgba(60,150,255,.35)'); g.addColorStop(1,'rgba(30,90,255,0)');
      ctx.fillStyle=g; ctx.beginPath(); ctx.arc(x,y,r*2.4,0,7); ctx.fill();
      for(let arm=0; arm<5; arm++){
        ctx.beginPath();
        for(let i=0;i<=40;i++){
          const ang = -e*13 + arm*Math.PI*2/5 + i*.2, rad = r*(i/40);
          const px_ = x+Math.cos(ang)*rad, py_ = y+Math.sin(ang)*rad*.9;
          i ? ctx.lineTo(px_,py_) : ctx.moveTo(px_,py_);
        }
        ctx.strokeStyle=`rgba(210,240,255,${.75*k})`; ctx.lineWidth=3; ctx.stroke();
      }
      g = ctx.createRadialGradient(x,y,0,x,y,r);
      g.addColorStop(0,'rgba(255,255,255,.95)'); g.addColorStop(.6,'rgba(120,200,255,.55)'); g.addColorStop(1,'rgba(60,140,255,0)');
      ctx.fillStyle=g; ctx.beginPath(); ctx.arc(x,y,r,0,7); ctx.fill();
      ctx.globalCompositeOperation='source-over';
      for(let i=0;i<4;i++){ const a = rand(0,Math.PI*2), rr = r*rand(1,1.5);
        spawn({x:x+Math.cos(a)*rr,y:y+Math.sin(a)*rr,vx:-Math.sin(a)*380,vy:Math.cos(a)*380,life:.35,size:rand(3,6),hue:rand(190,210),lum:80}); }
    }

    else if(j.type==='chidori'){
      ctx.fillStyle=`rgba(0,10,30,${.4*k})`; ctx.fillRect(0,0,W,H);
      for(let i=0;i<4;i++){ const a = rand(0,Math.PI*2), len = s*rand(.9,2.6);
        bolts.push(bolt(x,y,x+Math.cos(a)*len,y+Math.sin(a)*len,9,18)); }
      ctx.globalCompositeOperation='lighter';
      const r = s*.6*k, g = ctx.createRadialGradient(x,y,0,x,y,r*2);
      g.addColorStop(0,'rgba(255,255,255,.95)'); g.addColorStop(.4,'rgba(140,180,255,.5)'); g.addColorStop(1,'rgba(80,120,255,0)');
      ctx.fillStyle=g; ctx.beginPath(); ctx.arc(x,y,r*2,0,7); ctx.fill();
      ctx.globalCompositeOperation='source-over';
      if(Math.random() < .12) flash = Math.max(flash,.18);
      for(let i=0;i<3;i++){ const a = rand(0,Math.PI*2), v = rand(200,600);
        spawn({x,y,vx:Math.cos(a)*v,vy:Math.sin(a)*v,life:rand(.15,.4),size:rand(2,5),hue:rand(205,235),lum:85}); }
    }

    else if(j.type==='fireball'){
      const T = 1.5;
      if(e < T){
        const t = e/T, ease = t*t, bx = j.sx + (W/2-j.sx)*ease, by = j.sy + (H*.45-j.sy)*ease, r = s*.5 + 420*ease;
        ctx.globalCompositeOperation='lighter';
        const g = ctx.createRadialGradient(bx,by,0,bx,by,r*1.5);
        g.addColorStop(0,'rgba(255,250,210,1)'); g.addColorStop(.3,'rgba(255,170,40,.85)'); g.addColorStop(.7,'rgba(230,60,10,.4)'); g.addColorStop(1,'rgba(200,30,0,0)');
        ctx.fillStyle=g; ctx.beginPath(); ctx.arc(bx,by,r*1.5,0,7); ctx.fill();
        ctx.globalCompositeOperation='source-over';
        for(let i=0;i<14;i++){ const a = rand(0,Math.PI*2), rr = r*rand(0,1);
          spawn({x:bx+Math.cos(a)*rr,y:by+Math.sin(a)*rr,vx:rand(-90,90),vy:rand(-160,-30),life:rand(.3,.7),size:r*rand(.12,.3),hue:rand(5,45),drag:.96}); }
        addShake(3+10*ease,.05);
      } else if(!j.boom){
        j.boom = true; flash = 1; addShake(30,.8);
        for(let i=0;i<260;i++){ const a = rand(0,Math.PI*2), v = rand(200,1500);
          spawn({x:W/2,y:H*.45,vx:Math.cos(a)*v,vy:Math.sin(a)*v,life:rand(.6,1.5),size:rand(10,34),hue:rand(0,50),drag:.95}); }
        for(let i=0;i<3;i++) rings.push({x:W/2,y:H*.45,r:20+i*40,age:-i*.08,hue:25});
      }
    }

    else if(j.type==='amaterasu'){
      for(let i=0;i<7;i++){
        const ox = rand(-s*.45,s*.45);
        spawn({x:x+ox,y:y+rand(-s*.2,s*.3),vx:rand(-40,40),vy:rand(-300,-140),life:rand(.7,1.4),size:rand(22,44)*k,dark:true,drag:.97});
        spawn({x:x+ox,y:y+rand(-s*.2,s*.3),vx:rand(-40,40),vy:rand(-320,-160),life:rand(.4,.8),size:rand(8,16)*k,hue:rand(350,372)%360,lum:45,drag:.97});
      }
    }

    else if(j.type==='tp'){ drawTeleport(j,e,d,dt); }
    else if(j.type==='crows'){
      const org = personCenter || [j.sx, j.sy], vz = vanishAmount(e, d, j.vt), rising = vz > j.lastV; j.lastV = vz; if(!j.flock) j.org = org;
      if(c3d.ok){ drawKeyed(e, d); drawInk(j, e, d, dt, vz); continue; }                          // the real thing; below is only the fallback without WebGL2
      const env = Math.max(0, Math.min(1, e/.8, (d-e)/1.2));
      if(e < .3){ ctx.fillStyle = `rgba(200,0,0,${.6*(1-e/.3)})`; ctx.fillRect(0,0,W,H); }                    // quick red flash as the technique starts
      ctx.fillStyle = `rgba(0,0,0,${.12*env})`; ctx.fillRect(0,0,W,H);
      const vg = ctx.createRadialGradient(W/2,H/2,H*.4,W/2,H/2,H*.95);
      vg.addColorStop(0,'rgba(0,0,0,0)'); vg.addColorStop(1,`rgba(10,6,8,${.45*env})`); ctx.fillStyle = vg; ctx.fillRect(0,0,W,H);
      const bt = Math.min(1,e/.45);
      if(bt < 1){                                                                             // black poof
        const g = ctx.createRadialGradient(org[0],org[1],0,org[0],org[1],380*bt+40);
        g.addColorStop(0,`rgba(0,0,0,${.8*(1-bt)})`); g.addColorStop(1,'rgba(0,0,0,0)');
        ctx.fillStyle=g; ctx.beginPath(); ctx.arc(org[0],org[1],380*bt+40,0,7); ctx.fill();
      }
      if(e < .6) drawSharingan(W/2, H*.3, 110+e*60, Math.max(0,1-e/.6), e*5);
      drawKeyed(e, d);                                                                        // your green-screen clip, if you loaded one
      if(!j.burst && e > .12){ j.burst = true; const nb = c3d.ok && maxCrows > 120 ? 170 : 110; for(let q=0;q<nb;q++) spawnCrow(j, e, org[0]+rand(-90,90), org[1]+rand(-130,130)); j.crows.slice(-nb).forEach(c => c.big = true); featherBurst(org[0],org[1],90,j); addShake(10,.4); }
      if(!j.back && e > d-j.vt.down-.05){ j.back = true; featherBurst(org[0],org[1],80,j); flash = Math.max(flash,.3); addShake(8,.35); }
      if(rising && vz > .02 && vz < .98 && j.crows.length < maxCrows){                            // crows are born exactly where the body is dissolving
        const n = Math.floor((c3d.ok ? 230 : 150)*dt*(keyReady ? .5 : 1) + Math.random());
        for(let q=0;q<n;q++){
          const pt = frontPts.length ? frontPts[(Math.random()*frontPts.length)|0] : personPts.length ? personPts[(Math.random()*personPts.length)|0] : [org[0]+rand(-90,90), org[1]+rand(-120,120)];
          spawnCrow(j, e, pt[0], pt[1]);
        }
      }
      if(vz >= .97){                                                                          // empty room: feathers keep drifting down, a lone crow now and then
        if(Math.random() < dt*30) featherP({x:org[0]+rand(-220,220),y:org[1]-rand(60,320),vx:rand(-40,40),vy:rand(20,90),ay:30,life:rand(1.6,3.2),size:rand(10,20),shape:'feather',rot:rand(0,6),vr:rand(-3,3),drag:.99});
        if(Math.random() < dt*6) spawnCrow(j, e, org[0]+rand(-80,80), org[1]+rand(-120,120));
      }
      if(!j.end && e > d-.15){ j.end = true; flash = Math.max(flash,.35); addShake(7,.35);                // landing burst
        for(let q=0;q<26;q++){ const a = rand(0,6.28), sp = rand(60,260);
          if(!c3d.ok) spawn({x:org[0]+rand(-60,60),y:org[1]+rand(-100,100),vx:Math.cos(a)*sp,vy:Math.sin(a)*sp-60,life:rand(.7,1.4),size:rand(20,46),dark:true,drag:.95});
          if(q%2) featherP({x:org[0]+rand(-60,60),y:org[1]+rand(-100,100),vx:Math.cos(a)*sp,vy:Math.sin(a)*sp-40,ay:60,life:rand(1,2),size:rand(6,11),shape:'feather',rot:rand(0,6),vr:rand(-5,5),drag:.97}); } }
      if(!rising && vz > .03 && vz < .97 && j.crows.length < maxCrows + 70){                // reforming: crows fly back and settle into your outline
        const n = Math.floor((c3d.ok ? 260 : 170)*dt*(keyReady ? .5 : 1) + Math.random());
        for(let q=0;q<n;q++){
          const pt = frontPts.length ? frontPts[(Math.random()*frontPts.length)|0] : personPts.length ? personPts[(Math.random()*personPts.length)|0] : [org[0]+rand(-90,90), org[1]+rand(-120,120)];
          spawnCrow(j, e, pt[0], pt[1], true);
        }
      }
      if(frontPts.length && vz > .02 && vz < .98){
        for(let q=0;q<2;q++){ const pt = frontPts[(Math.random()*frontPts.length)|0];          // black smoke and drifting feathers along the edge
          if(!c3d.ok) spawn({x:pt[0],y:pt[1],vx:rand(-40,40),vy:rand(-120,-30),life:rand(.8,1.6),size:rand(18,40),dark:true,drag:.97});
          featherP({x:pt[0],y:pt[1],vx:rand(-60,60),vy:rand(-120,20),ay:40,life:rand(.8,1.6),size:rand(5,10),shape:'feather',rot:rand(0,6),vr:rand(-4,4),drag:.985}); }
      }
      j.crows = j.crows.filter(c => (e-c.t0)/c.life <= 1);
      j.crows.sort((a,b) => a.z - b.z);                                                       // far crows first, near crows on top
      for(const c of j.crows){
        const u = (e-c.t0)/c.life; if(u < 0) continue;
        const pos = uu => crowPos(c, e, c.ret ? 1-uu : uu);
        const [x1,y1] = pos(u), [x2,y2] = pos(Math.min(1,u+.02));
        const spd = Math.hypot(x2-x1,y2-y1)/(.02*c.life);
        const hd = Math.atan2(y2-y1,x2-x1), sz = c.size*(c.ret ? 1.7-.8*u : c.big ? 1.5+.7*u : .6+1.2*u), al = (.7+.3*c.z)*(u > (c.ret ? .88 : .85) ? (1-u)/(c.ret ? .12 : .15) : u < .08 ? u/.08 : 1);
        if(!c3d.ok && c.z > .6 && Math.random() < .1) spawn({x:x1,y:y1,vx:rand(-20,20),vy:rand(-30,10),life:rand(.4,.8),size:sz*.3,dark:true,drag:.96});   // smoky trail
        if(crowReady) drawCrowSprite(x1,y1,hd, sz, e*c.fr + c.ph, c.view, al, spd, Math.sin(e*.8 + c.ph*3) > .6);   // real flap cycle, with the odd glide
        else drawCrow(x1,y1,hd, sz, e*22 + c.ph, al, spd);
      }
    }

    else if(j.type==='domain'){
      ctx.fillStyle=`rgba(10,0,25,${.82*k})`; ctx.fillRect(0,0,W,H);
      ctx.globalCompositeOperation='lighter'; const cx = W/2, cy = H/2;
      for(let i=0;i<110;i++){
        const a = i/110*Math.PI*2 + e*.5, r0 = 60+((i*37)%120), r1 = r0 + 500 + ((i*91)%700);
        ctx.strokeStyle=`hsla(${265+(i*7)%60},90%,${55+(i%4)*8}%,${.22*k})`; ctx.lineWidth = 1+(i%3);
        ctx.beginPath(); ctx.moveTo(cx+Math.cos(a)*r0, cy+Math.sin(a)*r0); ctx.lineTo(cx+Math.cos(a+.25)*r1, cy+Math.sin(a+.25)*r1); ctx.stroke();
      }
      for(let q=0;q<9;q++){
        const rr = ((e*220 + q*110) % 990);
        ctx.strokeStyle=`hsla(285,90%,65%,${.4*k*(1-rr/990)})`; ctx.lineWidth=3;
        ctx.beginPath(); ctx.ellipse(cx,cy,rr*1.4,rr*.8,e*.3,0,7); ctx.stroke();
      }
      const g = ctx.createRadialGradient(cx,cy,0,cx,cy,170);
      g.addColorStop(0,`rgba(255,255,255,${.9*k})`); g.addColorStop(.3,`rgba(200,120,255,${.5*k})`); g.addColorStop(1,'rgba(120,40,255,0)');
      ctx.fillStyle=g; ctx.beginPath(); ctx.arc(cx,cy,170,0,7); ctx.fill();
      ctx.globalCompositeOperation='source-over';
      for(let i=0;i<4;i++){ const a = rand(0,Math.PI*2), dd = rand(300,700);
        spawn({x:cx+Math.cos(a)*dd,y:cy+Math.sin(a)*dd,vx:-Math.cos(a)*dd*.8,vy:-Math.sin(a)*dd*.8,life:.9,size:rand(2,5),hue:rand(260,320),lum:80}); }
    }
  }
}

function drawBlasts(now){
  for(let i=blasts.length-1;i>=0;i--){
    const b = blasts[i], e = Math.max(0,(now-b.t0)/1000), D = 1.7;
    if(e > D){ blasts.splice(i,1); continue; }
    const k = 1 - e/D, R = (120 + e*2200) * (.7+.5*b.power);
    ctx.globalCompositeOperation='lighter';
    const g = ctx.createRadialGradient(b.x,b.y,0,b.x,b.y,R);
    g.addColorStop(0,`rgba(255,255,255,${k})`); g.addColorStop(.25,`rgba(130,220,255,${.8*k})`); g.addColorStop(.7,`rgba(40,120,255,${.35*k})`); g.addColorStop(1,'rgba(20,60,255,0)');
    ctx.fillStyle=g; ctx.beginPath(); ctx.arc(b.x,b.y,R,0,7); ctx.fill();
    for(let q=0;q<46;q++){                                     // speed lines
      const a = q/46*Math.PI*2 + ((q*53)%7)*.01, r0 = 80+e*900, r1 = r0 + 300 + ((q*131)%500), w = .025 + ((q*17)%5)*.006;
      ctx.fillStyle=`rgba(220,245,255,${.5*k})`;
      ctx.beginPath(); ctx.moveTo(b.x+Math.cos(a-w)*r0, b.y+Math.sin(a-w)*r0); ctx.lineTo(b.x+Math.cos(a)*r1, b.y+Math.sin(a)*r1); ctx.lineTo(b.x+Math.cos(a+w)*r0, b.y+Math.sin(a+w)*r0); ctx.fill();
    }
    ctx.globalCompositeOperation='source-over';
  }
}

function drawBanner(now){
  if(!banner) return;
  const e = Math.max(0, now-banner.t0); if(e > banner.dur){ banner = null; return; }
  const pop = Math.min(1,e/220), sc = 1 + (1-pop)*.7, a = e > banner.dur-500 ? (banner.dur-e)/500 : 1;
  const px = (banner.text.length > 5 ? 78 : 118) * sc;
  drawText(banner.text, W/2, H*.8, px, banner.color, a*pop);
  drawText(banner.sub, W/2, H*.8+ px*.72, 34, '#fff', a*pop);
}

// ---------- main loop ----------
const LABELS = {Open_Palm:'✋ Open palm',Closed_Fist:'✊ Fist',Victory:'✌️ Victory',Pointing_Up:'☝️ Pointing',
                Thumb_Up:'👍 Thumb up',Thumb_Down:'👎 Thumb down',ILoveYou:'🤟 I love you'};
let primaryHi = 0, segCount = 0, lastGrade = 0;
let recognizer, last = performance.now(), lastVideoTime = -1, result = null;

function frameInner(){
  const now = performance.now(); frameNow = now;
  const dt = Math.min(.05, (now-last)/1000); last = now;
  avgDt += (dt-avgDt)*.05; maxCrows = avgDt > .03 ? 120 : avgDt > .022 ? 190 : c3d.ok ? 380 : 270;   // fewer crows on slow machines
  if(c3d.tried && !c3d.ok && !crowReady) buildCrowChunk(5);                              // sprites are only the fallback without WebGL2

  if(video.readyState >= 2 && video.currentTime !== lastVideoTime){
    lastVideoTime = video.currentTime;
    result = recognizer.recognizeForVideo(video, now);
    if(++segCount % 3 === 0 || room.manual || jutsus.some(x => x.vanish)){ try { segmentTick(now); } catch(e){ console.warn('segmentation tick failed', e); } }
  }

  ctx.clearRect(0,0,W,H);
  const hands = [];
  if(result && result.landmarks){
    result.landmarks.forEach((lms, hi) => {
      const g = result.gestures[hi]?.[0];
      const name = g && g.score >= .55 && g.categoryName !== 'None' ? g.categoryName : null;
      const c = palm(lms);
      hands.push({lms, hi, name, score:g ? g.score : 0, x:c.x, y:c.y, size:handSize(lms)});
    });
  }
  if(hands.length) lastHand = {x:hands[0].x, y:hands[0].y, size:hands[0].size, t:now};

  const primary = hands.find(h => h.hi === primaryHi && h.name) || hands.find(h => h.name) || null;
  primaryHi = primary ? primary.hi : primaryHi;
  trackCombos(primary, hands, now);
  const busy = jutsus.length > 0 || charge;
  const seen = [];
  for(const h of hands){
    if(!h.name) continue;
    seen.push((LABELS[h.name] || h.name) + ' ' + Math.round(h.score*100) + '%');
  }
  hud.textContent = seen.length ? seen.join('  +  ') : 'Show a hand sign';

  updateParticles(dt);
  const vj = jutsus.find(x => x.vanish), vcrows = vj && vj.type === 'crows', cine = vcrows || !!(vj && vj.warp);
  dimNow += ((cine ? 1 : busy ? .55 : 1) - dimNow)*Math.min(1,dt*(cine ? 20 : 8)); video.style.filter = dimNow > .995 ? 'none' : `brightness(${dimNow.toFixed(3)})`;
  stageEl.classList.toggle('cine', !!cine); if(!cine) faceEyes = null;
  dissStyle = vj ? vj.dstyle : DISS_DEFAULT;
  if(!(vj && vj.warp)) drawCover(vj ? vanishAmount(Math.max(0,(now-vj.t0)/1000), vj.dur, vj.vt) : 0);   // hide the person behind the learned background
  const gE = vcrows ? (now-vj.t0)/1000 : 0, gAmt = !vcrows ? 0 : vj.flock ? .5*Math.max(pulse(gE,.30,.42,2.6,3.7), pulse(gE,5.2,6.3,7.7,8.55)) : Math.max(pulse(gE,.05,.25,.9,1.7), pulse(gE,vj.dur-vj.vt.down-.15,vj.dur-vj.vt.down+.1,vj.dur-.5,vj.dur)), gKey = Math.round(gAmt*50);
  if(gKey !== lastGrade){ lastGrade = gKey; stageEl.style.filter = gKey ? `saturate(${(1-.85*gKey/50).toFixed(2)}) brightness(${(1+.18*gKey/50).toFixed(2)}) contrast(${(1+.12*gKey/50).toFixed(2)})` : ''; }   // cinematic grade on video + cover alike
  if(!vcrows && keyVid && !keyVid.paused) keyVid.pause();
  drawJutsus(dt, now);
  if(c3d.ok){ c3Update(dt); c3Render(); }
  drawRings(dt);
  updateCharge(hands, dt, now);
  drawParticles();
  drawBolts();
  drawBlasts(now);
  drawBanner(now);

  if(flash > 0){ ctx.fillStyle = `rgba(255,255,255,${Math.min(1,flash)})`; ctx.fillRect(0,0,W,H); flash -= dt*2.2; }
  if(shakeT > 0){ shakeT -= dt; const m = shakeMag*Math.max(0,shakeT/.7+.2); stageEl.style.translate = `${rand(-m,m)}px ${rand(-m,m)}px`; if(shakeT <= 0) shakeMag = 0; }
  else stageEl.style.translate = '0 0';
}
let lastErr = '';
function frame(){
  try { frameInner(); }
  catch(e){                                    // never let one bad frame silently kill the loop
    const m = (e && e.message) || String(e);
    if(/activeTexture|WebGL|kGpuService|bindTexture/i.test(m)){          // the browser has no usable WebGL: stop instead of failing 60x a second
      console.error('MediaPipe needs WebGL, which this browser is not providing:', m);
      showFatal(WEBGL_HELP); hud.textContent = 'WebGL unavailable'; return;
    }
    if(m !== lastErr){ lastErr = m; console.error(m); }
    hud.textContent = '⚠ ' + m;
  }
  requestAnimationFrame(frame);
}

const withTimeout = (p, ms, what) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(what + ' timed out after ' + ms/1000 + 's')), ms))]);
async function init(){
  if(!EXT && !navigator.mediaDevices?.getUserMedia){
    throw new Error('Camera API unavailable. Open via http://localhost:8000 (or https), not a file:// path or an embedded preview.');
  }
  if(!EXT) await openCamera();
  hud.textContent = 'Loading hand model…';
  await loadModels();
}
async function openCamera(){
  hud.textContent = 'Requesting camera… click Allow';
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({video:{width:1280,height:720,facingMode:'user'}}); }
  catch(e){
    const msg = {NotAllowedError:'Camera permission denied. Allow it in the browser address bar (or the page is in an iframe without camera permission) and reload.',
                 NotFoundError:'No camera found.', NotReadableError:'Camera is in use by another app. Close it and retry.'}[e.name];
    throw new Error(msg || (e.name + ': ' + e.message));
  }
  video.srcObject = stream; await video.play();
}
async function loadModels(){
  if(!webglAvailable()){ showFatal(WEBGL_HELP); hud.textContent = 'WebGL unavailable'; return; }
  await loadVision();
  const fileset = await FilesetResolver.forVisionTasks("./lib");
  const make = (delegate) => GestureRecognizer.createFromOptions(fileset, {
    baseOptions:{modelAssetPath:"./model/gesture_recognizer.task", delegate},
    runningMode:"VIDEO", numHands:2,
  });
  try { recognizer = await withTimeout(make("GPU"), 20000, 'GPU hand model'); }
  catch(e){
    console.warn("GPU failed, using CPU", e); hud.textContent = 'Loading hand model (CPU)…';
    recognizer = await withTimeout(make("CPU"), 40000, 'CPU hand model');
  }
  hud.textContent = 'Show a hand sign';
  requestAnimationFrame(frame);                                      // hands work right away
  initSegmenter();                                                   // person segmenter (only for the Itachi vanish), isolated in its own page
}

addEventListener('unhandledrejection', e => { hud.textContent = 'Error: ' + ((e.reason && e.reason.message) || e.reason); });
addEventListener('error', e => { hud.textContent = 'Error: ' + e.message; });
document.getElementById('go').onclick = async () => {
  audioInit();
  document.getElementById('start').remove();
  hud.textContent = 'Starting…';
  try { await init(); } catch(e){ hud.textContent = 'Error: ' + e.message; console.error(e); }
};
window.fx = {room, roomScan, bgStats(){ return {plainWall:shFitted, guessReady:fillDone, room:room.ok}; }, c3d, kam, KAM, buildPatch, RELIT, trackPrayer, initCrow3D, crowShot(list){ initCrow3D(); for(const q of list) c3Put(q.lo ? c3d.crow : c3d.crowHi, q.p, q.f, q.r||0, q.s, q.ph, 1); c3d.solidN = c3d.crow.n; c3Render(); return c3d.cv.toDataURL(); }, c3Feather, crowBuildAll(){ while(!crowReady) buildCrowChunk(1000); }, crowSheet(frames, views, cell){ const c = mk(frames.length*cell, views.length*cell), x = c.getContext('2d'); x.fillStyle='#4b5d73'; x.fillRect(0,0,c.width,c.height); frames.forEach((f,i)=>views.forEach((v,j)=>x.drawImage(crowAtlas, f*CROW.CELL, v*CROW.CELL, CROW.CELL, CROW.CELL, i*cell, j*cell, cell, cell))); return c.toDataURL('image/png'); }, segStats(){ return {ready:!!segmenter, test:!!(segmenter&&segmenter.test), masks:maskCount, plateTicks}; }, loadKeyBlob(b,m){ if(m!==undefined) keyMode = m; return setKeyClip(b,false); }, resetPlate(){ plateCtx.clearRect(0,0,640,360); tinyCtx.clearRect(0,0,64,36); plateTicks=0; }, testPerson(cx,cy,rx,ry){ segmenter = {test:true}; maskCtx.clearRect(0,0,SW,SH); maskCtx.fillStyle='#000'; maskCtx.beginPath(); maskCtx.ellipse(cx/4,cy/4,rx/4,ry/4,0,0,7); maskCtx.fill(); personPts=[]; for(let i=0;i<800;i++){ const a=Math.random()*6.28, r=Math.sqrt(Math.random()); personPts.push([cx+Math.cos(a)*rx*r, cy+Math.sin(a)*ry*r]); } personCenter=[cx,cy]; for(let y=0;y<LH;y++) for(let x=0;x<LW;x++){ const px=(x+.5)*8, py=(y+.5)*8, inside=((px-cx)/rx)**2+((py-cy)/ry)**2<=1; personLow[y*LW+x]=inside?1:0; personDil[y*LW+x]=inside?1:0; } }, jutsuAge(){ return jutsus[0] ? (performance.now()-jutsus[0].t0)/1000 : -1; }, holdHand(x,y,size){ setInterval(()=>{ lastHand = {x,y,size,t:performance.now()}; },30); }, startJutsu, startTeleport, playEffect, TPS, COMBOS, jutsus, spawn, testBlast(){ charge = {t:2.5,size0:100,lost:0,x:W/2,y:H/2}; fireBlast(); }};
