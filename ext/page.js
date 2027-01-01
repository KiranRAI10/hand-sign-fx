// Runs inside the site, before its own code. When the site asks for the camera, it gets the real camera with the effects drawn in.
// Anything that goes wrong falls back to the plain camera: a call must never break because of this.
(() => {
  const MD = window.MediaDevices && MediaDevices.prototype; if(!MD || !MD.getUserMedia || !window.MediaStreamTrackProcessor || !window.MediaStreamTrackGenerator) return;
  const realGUM = MD.getUserMedia; let on = true, port = null, ready = false, asked = false, seq = 0; const waiting = new Map();          // frame number -> the camera it belongs to (a site may open a preview and the call at once)
  addEventListener('hfx-on', e => { on = e.detail; });
  addEventListener('hfx-loaded', e => {
    const f = document.getElementById('hfx-engine'), ch = new MessageChannel(); port = ch.port1; ready = false;
    port.onmessage = m => { const d = m.data; if(d.type === 'ready') ready = true; else if(d.type === 'frame'){ const P = waiting.get(d.id); waiting.delete(d.id); if(P) P.back(d); else if(d.bitmap) d.bitmap.close(); } };
    f.contentWindow.postMessage('hfx-port', e.detail, [ch.port2]);
  });
  function start(){ if(asked && document.getElementById('hfx-engine')) return; asked = true; port = null; ready = false; dispatchEvent(new CustomEvent('hfx-start')); }

  // One real camera track in, one generated track out. Frames go to the engine one at a time; while it is loading, switched off or stuck, the plain picture is passed on.
  function pipeline(track){
    const reader = new MediaStreamTrackProcessor({track, maxBufferSize:1}).readable.getReader(), out = new MediaStreamTrackGenerator({kind:'video'}), writer = out.writable.getWriter();
    const users = new Set(); let busy = 0, sentAt = 0, last = -1, dead = false;
    const put = fr => { if(dead || fr.timestamp <= last || writer.desiredSize <= 0){ fr.close(); return; } last = fr.timestamp; writer.write(fr).catch(() => fr.close()); };
    const P = {out, users, stop(){ if(dead) return; dead = true; reader.cancel().catch(()=>{}); track.stop(); writer.close().catch(()=>{});  },
      back(d){ if(d.id !== busy){ d.bitmap && d.bitmap.close(); return; } busy = 0; if(d.bitmap){ if(!dead) put(new VideoFrame(d.bitmap, {timestamp:d.ts})); d.bitmap.close(); } } };
    (async () => { for(;;){ const {value:fr, done} = await reader.read(); if(done || dead){ fr && fr.close(); break; }
        const now = performance.now(), stuck = busy && now-sentAt > 3000;
        if(!on || !ready || !port || stuck){ put(fr); continue; }
        if(busy){ fr.close(); continue; }
        try { const id = busy = ++seq, ts = fr.timestamp; sentAt = now; const bitmap = await createImageBitmap(fr); fr.close(); waiting.set(id,P); port.postMessage({type:'frame', id, ts, bitmap}, [bitmap]); } catch(e){ busy = 0; fr.close(); }
      } if(!dead) P.stop(); })().catch(() => P.stop());
    track.addEventListener('ended', () => P.stop());
    return P;
  }
  // The track the site gets answers questions about itself like the real camera would.
  function dress(t, P, real){
    P.users.add(t); const stop = t.stop.bind(t), clone = t.clone.bind(t); let gone = false;
    const def = (k,v) => Object.defineProperty(t, k, v);
    def('label', {get:() => real.label}); def('stop', {value(){ if(gone) return; gone = true; stop(); P.users.delete(t); if(!P.users.size) P.stop(); }}); def('clone', {value:() => dress(clone(), P, real)});
    def('getSettings', {value:() => real.getSettings()}); def('getCapabilities', {value:() => real.getCapabilities ? real.getCapabilities() : {}}); def('getConstraints', {value:() => real.getConstraints()}); def('applyConstraints', {value:c => real.applyConstraints(c)});
    return t;
  }
  MD.getUserMedia = {async getUserMedia(c){
    const s = await realGUM.call(this, c); const real = s.getVideoTracks()[0]; if(!on || !real) return s;
    try { start(); const P = pipeline(real), t = dress(P.out.clone(), P, real); P.out.enabled = true; return new MediaStream([...s.getAudioTracks(), t]); }
    catch(e){ console.warn('Hand Sign FX: using the plain camera', e); return real.readyState === 'live' ? s : realGUM.call(this, c); }
  }}.getUserMedia;
})();
