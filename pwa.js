/* Embakasi Garrison School — PWA logic: service worker, install prompt, update notice, offline indicator.
   Self-contained: does not touch or depend on any of the app's own code. */
(function(){
  'use strict';

  var DISMISS_KEY = 'egs_pwa_install_dismissed';
  var DISMISS_DAYS = 3;
  var deferredPrompt = null;
  var root = null;
  var installedNow = false;

  function isStandalone(){
    return (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
           window.navigator.standalone === true;
  }
  function recentlyDismissed(){
    try{
      var t = +localStorage.getItem(DISMISS_KEY);
      return t && (Date.now() - t) < DISMISS_DAYS * 864e5;
    }catch(e){ return false; }
  }
  function rememberDismiss(){ try{ localStorage.setItem(DISMISS_KEY, String(Date.now())); }catch(e){} }

  function el(tag, cls, text){
    var n = document.createElement(tag);
    if(cls) n.className = cls;
    if(text) n.textContent = text;
    return n;
  }
  function ensureRoot(){
    if(root) return root;
    root = el('div'); root.id = 'egsPwa'; root.setAttribute('aria-live','polite');
    document.body.appendChild(root);
    return root;
  }
  function dismissNode(node, after){
    node.classList.add('out');
    setTimeout(function(){ if(node.parentNode) node.parentNode.removeChild(node); if(after) after(); }, 260);
  }
  function card(opts){
    var c = el('div','egs-card'); c.setAttribute('role','dialog'); c.setAttribute('aria-label', opts.title);
    var img = el('img'); img.src = './icons/icon-192.png'; img.alt = ''; img.width = 46; img.height = 46;
    var txt = el('div','egs-txt');
    var s = el('strong', null, opts.title); txt.appendChild(s);
    if(opts.html){ var sp = el('span'); sp.appendChild(opts.html); txt.appendChild(sp); }
    else if(opts.text){ txt.appendChild(el('span', null, opts.text)); }
    var act = el('div','egs-actions');
    (opts.buttons || []).forEach(function(b){
      var btn = el('button','egs-btn ' + b.cls, b.label); btn.type = 'button';
      btn.addEventListener('click', function(){ b.onClick(c); });
      act.appendChild(btn);
    });
    c.appendChild(img); c.appendChild(txt); c.appendChild(act);
    return c;
  }

  /* ---------- Install banner (Android / Chrome / Edge) ---------- */
  function showInstallBanner(){
    if(!deferredPrompt || isStandalone() || recentlyDismissed() || document.getElementById('egsInstall')) return;
    var c = card({
      title: 'Install the School App',
      text: 'Add it to your home screen for fast, full-screen access.',
      buttons: [
        { label:'Install', cls:'primary', onClick:function(node){ promptInstall().then(function(){ dismissNode(node); }); } },
        { label:'Not now', cls:'ghost',   onClick:function(node){ rememberDismiss(); dismissNode(node); } }
      ]
    });
    c.id = 'egsInstall';
    ensureRoot().appendChild(c);
  }
  function promptInstall(){
    if(!deferredPrompt) return Promise.resolve(false);
    var p = deferredPrompt; deferredPrompt = null;
    p.prompt();
    return p.userChoice.then(function(r){
      if(r && r.outcome !== 'accepted') rememberDismiss();
      return r && r.outcome === 'accepted';
    }).catch(function(){ return false; });
  }

  window.addEventListener('beforeinstallprompt', function(e){
    e.preventDefault();               // we show our own, branded prompt
    deferredPrompt = e;
    setTimeout(showInstallBanner, 2500);
  });
  window.addEventListener('appinstalled', function(){
    installedNow = true; deferredPrompt = null;
    var b = document.getElementById('egsInstall'); if(b) dismissNode(b);
    var pill = el('div','egs-pill ok'); pill.appendChild(el('i')); pill.appendChild(document.createTextNode('App installed — find it on your home screen'));
    ensureRoot().appendChild(pill);
    setTimeout(function(){ dismissNode(pill); }, 4500);
  });

  /* ---------- iPhone / iPad Safari: no install event, so show a how-to ---------- */
  function isIosSafari(){
    var ua = navigator.userAgent;
    var ios = /iphone|ipad|ipod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    var safari = /safari/i.test(ua) && !/crios|fxios|edgios|opios/i.test(ua);
    return ios && safari;
  }
  function showIosHint(){
    if(!isIosSafari() || isStandalone() || recentlyDismissed()) return;
    var span = document.createDocumentFragment();
    span.appendChild(document.createTextNode('Tap the Share button, then “Add to Home Screen”.'));
    var c = card({
      title: 'Install the School App', html: span,
      buttons: [{ label:'Got it', cls:'primary', onClick:function(node){ rememberDismiss(); dismissNode(node); } }]
    });
    ensureRoot().appendChild(c);
  }

  /* ---------- Offline / online indicator ---------- */
  var offlinePill = null;
  function syncOnline(){
    if(!navigator.onLine){
      if(offlinePill) return;
      offlinePill = el('div','egs-pill'); offlinePill.setAttribute('role','status');
      offlinePill.appendChild(el('i'));
      offlinePill.appendChild(document.createTextNode('Offline — changes can’t be saved'));
      ensureRoot().appendChild(offlinePill);
    } else if(offlinePill){
      var p = offlinePill; offlinePill = null;
      p.className = 'egs-pill ok'; p.lastChild.textContent = 'Back online';
      setTimeout(function(){ dismissNode(p); }, 2200);
    }
  }
  window.addEventListener('offline', syncOnline);
  window.addEventListener('online', syncOnline);

  /* ---------- Service worker + update notice ---------- */
  function offerUpdate(worker){
    if(document.getElementById('egsUpdate')) return;
    var c = card({
      title: 'Update available',
      text: 'A new version of the app is ready.',
      buttons: [
        { label:'Refresh', cls:'primary', onClick:function(){ worker.postMessage('SKIP_WAITING'); } },
        { label:'Later',   cls:'ghost',   onClick:function(node){ dismissNode(node); } }
      ]
    });
    c.id = 'egsUpdate';
    ensureRoot().appendChild(c);
  }
  function registerSW(){
    if(!('serviceWorker' in navigator)) return;
    var secure = location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1';
    if(!secure) return;
    var reloading = false;
    var hadController = !!navigator.serviceWorker.controller;   // false on a first-ever visit
    navigator.serviceWorker.addEventListener('controllerchange', function(){
      // Only reload for a genuine update the user approved - never on first install.
      if(!hadController || reloading) { hadController = true; return; }
      reloading = true; location.reload();
    });
    navigator.serviceWorker.register('./sw.js', { scope:'./' }).then(function(reg){
      if(reg.waiting && navigator.serviceWorker.controller) offerUpdate(reg.waiting);
      reg.addEventListener('updatefound', function(){
        var w = reg.installing; if(!w) return;
        w.addEventListener('statechange', function(){
          if(w.state === 'installed' && navigator.serviceWorker.controller) offerUpdate(w);
        });
      });
      // look for a new release whenever the app returns to the foreground
      document.addEventListener('visibilitychange', function(){
        if(document.visibilityState === 'visible') reg.update().catch(function(){});
      });
    }).catch(function(err){ console.warn('Service worker registration failed:', err); });
  }

  /* ---------- boot ---------- */
  function boot(){
    registerSW();
    syncOnline();
    setTimeout(showIosHint, 3000);
  }
  window.EGS_PWA = { install: promptInstall, isInstalled: function(){ return installedNow || isStandalone(); } };
  if(document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
