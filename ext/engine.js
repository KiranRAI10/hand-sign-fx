// The effects, inside a hidden frame of the extension. Frames come in from page.js, go through app.js, and the finished picture goes back.
// Everything runs when a frame arrives, not on the screen's refresh, so it keeps going when the call is not in front.
(() => {
  const W = 1280, H = 720, due = []; let port = null, tick = 0, now0 = 0;
  window.requestAnimationFrame = f => { due.push(f); return due.length; };
  const out = new OffscreenCanvas(W,H), g = out.getContext('2d', {alpha:false}); let cam, camG, stage, loaded = false;
  async function boot(){
    const doc = new DOMParser().parseFromString(await (await fetch('index.html')).text(), 'text/html'); doc.querySelectorAll('script').forEach(s => s.remove());
    document.head.append(...doc.querySelectorAll('style')); document.body.append(...doc.body.children);
    const v = document.getElementById('cam'); cam = document.createElement('canvas'); cam.id = 'cam'; cam.width = W; cam.height = H; v.replaceWith(cam);          // stands in for the <video>
    Object.defineProperties(cam, {readyState:{value:4}, videoWidth:{value:W}, videoHeight:{value:H}, currentTime:{get:() => tick}});
    camG = cam.getContext('2d'); camG.fillRect(0,0,W,H); stage = document.getElementById('stage');
    await new Promise((ok,no) => { const s = document.createElement('script'); s.type = 'module'; s.src = 'app.js'; s.onload = ok; s.onerror = no; document.head.append(s); });
    document.getElementById('go').onclick();
    const hud = document.getElementById('hud'); while(!due.length){ if(/^(Error|WebGL)/.test(hud.textContent)) throw new Error(hud.textContent); await new Promise(r => setTimeout(r,100)); }
    loaded = true; port && port.postMessage({type:'ready'});
  }
  function onFrame(d){
    const b = d.bitmap, k = Math.max(W/b.width, H/b.height), w = b.width*k, h = b.height*k; camG.drawImage(b, (W-w)/2, (H-h)/2, w, h); b.close(); tick++;
    for(const f of due.splice(0)) f(performance.now());
    const sf = stage.style.filter || '', cf = (cam.style.filter || '').replace('none',''), [dx,dy] = (stage.style.translate || '0 0').split(' ').map(v => (parseFloat(v)||0)*1);
    g.setTransform(1,0,0,1,0,0); if(dx || dy){ g.fillStyle = '#000'; g.fillRect(0,0,W,H); g.translate(-dx,dy); }
    g.filter = (cf+' '+sf).trim() || 'none'; g.drawImage(cam,0,0); g.filter = sf || 'none'; g.drawImage(document.getElementById('fx'),0,0); g.drawImage(document.getElementById('fx3d'),0,0); g.filter = 'none';
    const bitmap = out.transferToImageBitmap(); port.postMessage({type:'frame', id:d.id, ts:d.ts, bitmap}, [bitmap]);
  }
  addEventListener('message', e => {
    if(e.data !== 'hfx-port' || e.source !== parent || !e.ports[0]) return;
    port = e.ports[0]; port.onmessage = m => { const d = m.data; if(d.type !== 'frame') return; if(!loaded){ d.bitmap.close(); port.postMessage({type:'frame', id:d.id, ts:d.ts}); return; } try { onFrame(d); } catch(x){ console.warn('effect frame failed', x); port.postMessage({type:'frame', id:d.id, ts:d.ts}); } };
    if(loaded) port.postMessage({type:'ready'});
  });
  // the popup talks to this frame directly
  chrome.runtime.onMessage.addListener((m, s, reply) => {
    if(!m || m.to !== 'engine') return; const fx = window.fx, hud = document.getElementById('hud'), note = document.getElementById('scannote');
    if(m.do === 'play' && loaded) fx.playEffect(m.id); if(m.do === 'scan' && loaded) fx.roomScan(); if(m.do === 'mute' && loaded) document.getElementById('mute').click();
    reply({loaded, active:performance.now()-now0 < 2000, hud:hud ? hud.textContent : 'Loading…', note:note && note.style.display !== 'none' ? note.textContent : '', room:!!(fx && fx.room && fx.room.ok), scanning:!!(fx && fx.room && fx.room.manual),
      muted:(document.getElementById('mute')||{}).textContent === '🔇', effects:[...document.querySelectorAll('#fxsel option')].map(o => [o.value,o.textContent])});
  });
  const inner = onFrame; onFrame = d => { now0 = performance.now(); inner(d); };
  boot().catch(e => { console.error('Hand Sign FX could not start', e); const h = document.getElementById('hud'); if(h) h.textContent = 'Error: '+e.message; });
})();
