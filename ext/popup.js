const $ = id => document.getElementById(id), ask = m => new Promise(r => chrome.runtime.sendMessage({to:'engine', ...m}, a => { void chrome.runtime.lastError; r(a); }));
chrome.storage.local.get({on:true}, v => { $('on').checked = v.on; }); $('on').onchange = () => { chrome.storage.local.set({on:$('on').checked}); refresh(); };
async function refresh(){
  const a = await ask({do:'state'}), s = $('status'), on = $('on').checked, ok = !!(a && a.loaded && on);
  if(a && a.effects.length && !$('fx').options.length) for(const [v,t] of a.effects) $('fx').add(new Option(t,v));
  s.className = ok && a.active ? '' : on && a ? 'wait' : 'off';
  s.textContent = !on ? 'Off: calls get your plain camera.' : !a ? 'Waiting for a video call. If you are already in one, reload that page and join again.' : /^Error/.test(a.hud) ? a.hud : !a.loaded ? 'Loading the effects… your plain camera is shown until then.' : !a.active ? 'Ready, but the call is not using the camera now.' : a.note || a.hud;
  for(const id of ['play','scan','mute','fx']) $(id).disabled = !ok;
  if(a){ $('scan').textContent = a.scanning ? '✕ Cancel scan' : a.room ? '📷 Room ✓' : '📷 Scan room'; $('mute').textContent = a.muted ? '🔇 Sound off' : '🔊 Sound on'; }
}
$('play').onclick = () => ask({do:'play', id:$('fx').value}); $('scan').onclick = () => ask({do:'scan'}).then(refresh); $('mute').onclick = () => ask({do:'mute'}).then(refresh);
refresh(); setInterval(refresh, 400);
