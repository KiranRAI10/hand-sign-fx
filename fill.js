// Background continuation (exemplar-based inpainting, Criminisi et al. 2004, own implementation). Runs as a worker, used by app.js.
onmessage = ev => {
  const src = new Uint8ClampedArray(ev.data), w = 160, h = 90, N = w*h, C = new Float32Array(N*3), known = new Uint8Array(N), conf = new Float32Array(N), from = new Int32Array(N).fill(-1), R = 4;
  for(let y=0;y<h;y++) for(let x=0;x<w;x++){ let a = 0, r = 0, g = 0, b = 0, lo = 255; for(let v=0;v<4;v++) for(let u=0;u<4;u++){ const k = ((y*4+v)*640+x*4+u)*4; r += src[k]; g += src[k+1]; b += src[k+2]; lo = Math.min(lo,src[k+3]); } const i = y*w+x; if(lo >= 215){ known[i] = 1; conf[i] = 1; from[i] = i; } C[i*3] = r/16; C[i*3+1] = g/16; C[i*3+2] = b/16; }
  const good = []; for(let y=R;y<h-R;y++) for(let x=R;x<w-R;x++){ let ok = 1; for(let v=-R;v<=R && ok;v++) for(let u=-R;u<=R;u++) if(!known[(y+v)*w+x+u]){ ok = 0; break; } if(ok) good.push(y*w+x); }
  let left = 0; for(let i=0;i<N;i++) if(!known[i]) left++; if(!left || good.length < 60){ postMessage(null); return; }
  const lum = i => C[i*3]*.3+C[i*3+1]*.59+C[i*3+2]*.11, pri = new Float32Array(N).fill(-1);
  const rate = i => { const x = i%w, y = (i/w)|0; let edge = 0, c = 0, n = 0, nx = 0, ny = 0, best = 0, bx = 0, by = 0;
    for(const [u,v] of [[1,0],[-1,0],[0,1],[0,-1]]){ const X = x+u, Y = y+v; if(X < 0 || Y < 0 || X >= w || Y >= h) continue; if(known[Y*w+X]){ edge = 1; nx += u; ny += v; } } if(!edge) return -1;
    for(let v=-R;v<=R;v++) for(let u=-R;u<=R;u++){ const X = x+u, Y = y+v; if(X < 1 || Y < 1 || X >= w-1 || Y >= h-1) continue; n++; const k = Y*w+X; if(!known[k]) continue; c += conf[k];
      if(known[k-1] && known[k+1] && known[k-w] && known[k+w]){ const gx = lum(k+1)-lum(k-1), gy = lum(k+w)-lum(k-w), m = gx*gx+gy*gy; if(m > best){ best = m; bx = gx; by = gy; } } }
    const l = Math.hypot(nx,ny)||1; return c/(n||1)*(.06+Math.abs(-by*nx+bx*ny)/l/60); };
  for(let i=0;i<N;i++) if(!known[i]) pri[i] = rate(i);
  while(left > 0){ let p = -1, pv = -1; for(let i=0;i<N;i++) if(!known[i] && pri[i] > pv){ pv = pri[i]; p = i; } if(p < 0) break;
    const px = p%w, py = (p/w)|0, off = [], need = []; let cs = 0; for(let v=-R;v<=R;v++) for(let u=-R;u<=R;u++){ const X = px+u, Y = py+v; if(X < 0 || Y < 0 || X >= w || Y >= h) continue; const k = Y*w+X; if(known[k]){ off.push([v*w+u,k,(u*u+v*v < 6) ? 1.5 : 1]); cs += conf[k]; } else need.push([v*w+u,k]); }
    let bi = good[0], bd = 1e18; for(const g of good){ const gx = g%w, gy = (g/w)|0; const ax = Math.abs(gx-px), ay = Math.abs(gy-py); let s = (Math.min(ax,ay,12)*5+Math.min(ax+ay,60)*.3)*off.length;       /* straight shifts keep wall edges and shelves straight */ if(s >= bd) continue;
      for(const [o,k,q] of off){ const a = (g+o)*3, b = k*3, r = C[a]-C[b], e = C[a+1]-C[b+1], t = C[a+2]-C[b+2]; s += (r*r+e*e+t*t)*q; if(s >= bd) break; } if(s < bd){ bd = s; bi = g; } }
    const cf = cs/((2*R+1)*(2*R+1)); for(const [o,k] of need){ known[k] = 1; left--; conf[k] = cf; from[k] = from[bi+o]; for(let c=0;c<3;c++) C[k*3+c] = C[(bi+o)*3+c]; }
    for(let v=-R-2;v<=R+2;v++) for(let u=-R-2;u<=R+2;u++){ const X = px+u, Y = py+v; if(X >= 0 && Y >= 0 && X < w && Y < h && !known[Y*w+X]) pri[Y*w+X] = rate(Y*w+X); } }
  const saw = i => from[i] === i, near4 = i => [i%w > 0 ? i-1 : -1, i%w < w-1 ? i+1 : -1, i-w, i+w].filter(k => k >= 0 && k < N);         // tidy up: a small piece that was only copied, floating in one even area, is a stray scrap of some object
  for(let pass=0;pass<6;pass++){ const id = new Int32Array(N).fill(-1), list = []; let done = 0;
    for(let q=0;q<N;q++){ if(id[q] >= 0) continue; const c = [q]; id[q] = list.length; for(let z=0;z<c.length;z++) for(const k of near4(c[z])) if(id[k] < 0 && Math.max(Math.abs(C[k*3]-C[c[z]*3]),Math.abs(C[k*3+1]-C[c[z]*3+1]),Math.abs(C[k*3+2]-C[c[z]*3+2])) < 12){ id[k] = id[q]; c.push(k); } list.push(c); }
    for(const c of list){ if(c.length > 160 || c.some(saw)) continue; const ring = new Map(); let n = 0; for(const i of c) for(const k of near4(i)) if(id[k] !== id[i]){ n++; const r = ring.get(id[k]) || []; r.push(k); ring.set(id[k],r); }
      let best = null; for(const [g,r] of ring) if(list[g].length > 400 && (!best || r.length > best.length)) best = r; if(!best || best.length < n*.6) continue; done++;
      for(const i of c){ let b = best[0], bd = 1e9; for(const k of best){ const d = Math.abs(k%w-i%w)+Math.abs(((k/w)|0)-((i/w)|0)); if(d < bd){ bd = d; b = k; } } from[i] = from[b] === b ? -2-b : from[b]; for(let z=0;z<3;z++) C[i*3+z] = C[b*3+z]; } }
    if(!done) break; }
  for(let i=0;i<N;i++) if(from[i] < -1) from[i] = -2-from[i];
  const out = new Uint8ClampedArray(640*360*4);                                                            // full detail: every small cell points at the place its picture comes from; neighbours are blended
  for(let y=0;y<360;y++) for(let x=0;x<640;x++){ const o = (y*640+x)*4, fx = (x+.5)/4-.5, fy = (y+.5)/4-.5, x0 = Math.floor(fx), y0 = Math.floor(fy); let r = 0, g = 0, b = 0, t = 0;
    for(let v=0;v<2;v++) for(let u=0;u<2;u++){ const X = Math.max(0,Math.min(w-1,x0+u)), Y = Math.max(0,Math.min(h-1,y0+v)), k = Y*w+X, f = from[k] < 0 ? k : from[k], sx = Math.max(0,Math.min(639,x+((f%w)-X)*4)), sy = Math.max(0,Math.min(359,y+(((f/w)|0)-Y)*4)), s = (sy*640+sx)*4, q = (u ? fx-x0 : 1-fx+x0)*(v ? fy-y0 : 1-fy+y0)*(src[s+3] > 200 ? 1 : .001); r += src[s]*q; g += src[s+1]*q; b += src[s+2]*q; t += q; }
    out[o] = r/t; out[o+1] = g/t; out[o+2] = b/t; out[o+3] = 255; }
  postMessage({pic:out.buffer, made:known.map((_,i) => from[i] === i ? 0 : 1)}); };
