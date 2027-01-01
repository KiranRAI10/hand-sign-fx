// Runs MediaPipe's person segmenter in its own page so its WebAssembly/GL state can never collide with the hand model in the main page.
console.info('segment.html: script started');
let seg = null, face = null, faceTried = false;
const cv = Object.assign(document.createElement('canvas'), {width:320, height:180}), cx = cv.getContext('2d');
const post = (m, t) => parent.postMessage(m, location.origin, t || []);
(async () => {
  const url = location.protocol === 'chrome-extension:' ? './lib/vision_bundle.mjs'                 // extensions may only run code from files; elsewhere via Blob so a wrong server MIME type cannot break it
    : URL.createObjectURL(new Blob([await (await fetch('./lib/vision_bundle.mjs')).text()], {type:'text/javascript'}));
  const {ImageSegmenter, FaceLandmarker, FilesetResolver} = await import(url);
  console.info('segment.html: library imported');
  const fs = await FilesetResolver.forVisionTasks('./lib');
  seg = await ImageSegmenter.createFromOptions(fs, {
    baseOptions:{modelAssetPath:'./model/selfie_segmenter.tflite', delegate:'CPU'},
    runningMode:'VIDEO', outputConfidenceMasks:true, outputCategoryMask:false });
  console.info('segment.html: model ready');
  post({type:'ready'});
  face = await FaceLandmarker.createFromOptions(fs, {baseOptions:{modelAssetPath:'./model/face_landmarker.task', delegate:'CPU'}, runningMode:'VIDEO', numFaces:1})
    .catch(e => { console.warn('face model unavailable, no red eyes', e); return null; });
})().catch(e => post({type:'error', message:String((e && e.message) || e)}));

addEventListener('message', ev => {
  if(ev.origin !== location.origin || !ev.data || ev.data.type !== 'frame' || !seg) return;
  try {
    cx.drawImage(ev.data.bitmap, 0, 0); ev.data.bitmap.close();
    seg.segmentForVideo(cv, ev.data.ts, res => {
      const a = res.confidenceMasks[0].getAsFloat32Array(), out = new Uint8Array(a.length);
      for(let i=0;i<a.length;i++) out[i] = Math.max(0, Math.min(255, Math.round(a[i]*255)));
      post({type:'mask', data:out}, [out.buffer]);
    });
    if(ev.data.face && face){                                    // where the eyes are, for the red-eye glow
      const L = face.detectForVideo(cv, ev.data.ts).faceLandmarks[0], X = 1280, Y = 720;
      const eye = (c,rim,a,b,t,u) => { const r = Math.hypot((L[rim].x-L[c].x)*X, (L[rim].y-L[c].y)*Y); return {x:L[c].x*X, y:L[c].y*Y, r:Math.max(3,r), open:Math.abs(L[u].y-L[t].y)*Y*.6, tilt:Math.atan2((L[b].y-L[a].y)*Y, (L[b].x-L[a].x)*X)}; };
      post({type:'eyes', eyes:L ? [eye(468,469,33,133,159,145), eye(473,474,362,263,386,374)] : null});
    }
  } catch(e){ post({type:'error', message:String((e && e.message) || e)}); }
});
