// Runs beside the site. Tells page.js whether the effects are switched on, and adds the hidden engine frame (call.html) when a call wants the camera.
(() => {
  const say = on => dispatchEvent(new CustomEvent('hfx-on', {detail:!!on}));
  chrome.storage.local.get({on:true}, v => say(v.on));
  chrome.storage.onChanged.addListener(c => { if(c.on) say(c.on.newValue); });
  addEventListener('hfx-start', () => {
    if(document.getElementById('hfx-engine')) return;
    const f = document.createElement('iframe'); f.id = 'hfx-engine'; f.allow = 'autoplay'; f.tabIndex = -1; f.setAttribute('aria-hidden','true');
    f.style.cssText = 'position:fixed!important;right:0;bottom:0;width:2px;height:2px;border:0;opacity:.01;pointer-events:none;z-index:2147483647';
    f.addEventListener('load', () => dispatchEvent(new CustomEvent('hfx-loaded', {detail:new URL(f.src).origin})));
    f.src = chrome.runtime.getURL('call.html'); document.documentElement.appendChild(f);
  });
})();
