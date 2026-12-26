'use strict';

















(function () {
  'use strict';

  var CONFIG = Object.assign({
    hotkey: 'd',
    bottomOffset: 96,
    maxEntries: 400,
    showFab: true
  }, (typeof __SS_DEBUG_CONFIG__ === 'object' && __SS_DEBUG_CONFIG__) || {});


  var EXPECTED_SHA = '__SS_EXPECT_SHA256__';

  function boot() {
    var win = window;
    var doc = document;
    if (win.__ssDebugPanel) return;
    try { Object.defineProperty(win, '__ssDebugPanel', { value: true, enumerable: false }); } catch (e) { win.__ssDebugPanel = true; }


    var LS = 'ssdbg.';
    function lsGet(k, dflt) {
      try { var v = win.localStorage.getItem(LS + k); return v === null ? dflt : v; } catch (e) { return dflt; }
    }
    function lsDel(k) {
      try { win.localStorage.removeItem(LS + k); } catch (e) {}
    }
    function bytes(n) {
      if (!n && n !== 0) return '-';
      if (n < 1024) return n + ' B';
      if (n < 1048576) return (n / 1024).toFixed(1) + ' KB';
      return (n / 1048576).toFixed(1) + ' MB';
    }
    function sha256Hex(text) {
      var subtle = win.crypto && win.crypto.subtle;
      if (subtle && win.TextEncoder) {
        return subtle.digest('SHA-256', new win.TextEncoder().encode(text)).then(function (buf) {
          var b = new Uint8Array(buf), h = '';
          for (var i = 0; i < b.length; i++) h += (b[i] < 16 ? '0' : '') + b[i].toString(16);
          return h;
        });
      }
      return Promise.resolve(fnv(text));
    }

    function fnv(s) {
      var a = 2166136261, b = 2166136261;
      for (var i = 0; i < s.length; i++) {
        a = (a ^ s.charCodeAt(i)) * 16777619 >>> 0;
        b = (b + s.charCodeAt(i) * (i + 7)) >>> 0;
      }
      var out = '';
      for (var k = 0; k < 4; k++) out += ('0000000' + ((a >>> (k * 8)) & 255).toString(16)).slice(-2);
      for (var j = 0; j < 4; j++) out += ('0000000' + ((b >>> (j * 8)) & 255).toString(16)).slice(-2);
      return 'fnv-' + out;
    }


    var state = { net:[], seen:0, key:null, sampling:'closed' };
    var timing = null, observation = 0, renderTimer = null;
    var limit = Math.max(1,Math.min(400,Math.floor(Number(CONFIG.maxEntries) || 100)));

    function bounded(value, max) {
      return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.min(max,Math.round(value)) : null;
    }
    function resourceKind(value) {
      var safe = ['fetch','script','img','css','link','font','video','audio','iframe','navigation'];
      return value === 'xmlhttprequest' ? 'xhr' : safe.indexOf(value) >= 0 ? value : 'resource';
    }
    function collectTimings(entries, generation, opened) {
      if (!timing || generation !== observation || state.sampling !== 'active') return;
      var added = 0, batch = [];
      for (var i = entries.length-1; i >= 0; i--) {
        var item = entries[i];
        if (!item || item.entryType !== 'resource' || !Number.isFinite(item.startTime) || item.startTime < opened) continue;
        added++;
        if (batch.length >= limit) continue;
        var status = item.responseStatus, size = bounded(item.transferSize,16777216);
        batch.push({kind:resourceKind(item.initiatorType),status:Number.isInteger(status) && status >= 100 && status <= 599 ? status : null,
          ms:bounded(item.duration,600000),bytes:size > 0 ? size : null});
      }
      if (!added) return;
      state.net.splice(0,Math.max(0,state.net.length+batch.length-limit));
      for (var j=batch.length-1;j>=0;j--) state.net.push(batch[j]);
      state.seen = Math.min(2147483647,state.seen+added);
      if (renderTimer === null) renderTimer = win.setTimeout(function () {
        renderTimer = null;
        if (generation !== observation || !timing) return;
        var stats = panel.querySelector('.stats');
        if (stats) stats.textContent = counterText();
        if (tab === 'traffic' || tab === 'overview') render();
      },100);
    }
    function endObservation() {
      observation++;
      if (timing) { try { timing.disconnect(); } catch (_) {} }
      timing = null;
      if (renderTimer !== null) win.clearTimeout(renderTimer);
      renderTimer = null;
      state.net.length = 0; state.seen = 0; state.sampling = 'closed';
    }
    function beginObservation() {
      endObservation();
      state.sampling = 'unavailable';
      if (typeof win.PerformanceObserver !== 'function' || !win.performance || typeof win.performance.now !== 'function') return;
      var generation = observation, opened = win.performance.now();
      try {
        var types = win.PerformanceObserver.supportedEntryTypes;
        if (types && Array.prototype.indexOf.call(types,'resource') < 0) return;
        timing = new win.PerformanceObserver(function (list) {
          if (generation !== observation || !timing) return;
          try { collectTimings(list.getEntries(),generation,opened); } catch (_) {}
        });
        timing.observe({entryTypes:['resource']});
        state.sampling = 'active';
      } catch (_) { if (timing) { try { timing.disconnect(); } catch (_) {} } timing = null; }
    }

    var KEY_LS = 'key';
    var KEY_META = 'key.meta';

    function gmGet(k) {
      try { if (typeof GM_getValue === 'function') return GM_getValue(k, null); } catch (e) {}
      return null;
    }
    function gmDel(k) {
      try { if (typeof GM_deleteValue === 'function') { GM_deleteValue(k); } } catch (e) {}
    }

    function maskKey(k) {
      return k ? '••••••••' : '';
    }

    function keySummary(K) {
      if (!K) return null;
      return { set: !!K.value, masked: K.masked, source: K.source, savedAt: K.savedAt, pages: K.pages, inGm: K.inGm, inLs: K.inLs };
    }

    var tabKey = null;

    function clearLegacyKey() {
      gmDel('ssdbg_key');
      lsDel(KEY_LS);
      lsDel(KEY_META);
    }

    function loadKey() {
      if (tabKey) { state.key = tabKey; return state.key; }
      var fromGm = gmGet('ssdbg_key');
      var fromLs = lsGet(KEY_LS, '');
      var meta = {};
      try { meta = JSON.parse(lsGet(KEY_META, '{}') || '{}') || {}; } catch (e) {}
      var value = typeof fromGm === 'string' && fromGm ? fromGm : fromLs;
      state.key = {
        value: value || '', masked: maskKey(value),
        source: value ? 'older saved copy' : '-', inGm: !!fromGm, inLs: !!fromLs,
        savedAt: Number.isFinite(meta.savedAt) ? meta.savedAt : null, pages: Number.isFinite(meta.pages) ? meta.pages : 0
      };
      return state.key;
    }

    function saveKey(value) {
      clearLegacyKey();
      tabKey = { value: value, masked: maskKey(value), source: 'this page only', inGm: false, inLs: false, savedAt: Date.now(), pages: 1 };
      return loadKey();
    }

    function forgetKey() {
      tabKey = null;
      clearLegacyKey();
      return loadKey();
    }

    function checkKey(value) {
      if (!value) return Promise.resolve({ ok: false, reason: 'empty' });
      var shaped = /^SS-DBG-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(value);
      return sha256Hex(value).then(function (h) {
        return { ok: h === EXPECTED_SHA, shape: shaped, sha: h.slice(0, 16) + '…', expected: EXPECTED_SHA.slice(0, 16) + '…' };
      });
    }


    var host = doc.createElement('div');
    host.setAttribute('style', 'all:initial;position:fixed;inset:0;z-index:2147483647;display:none;');
    var root;
    try { root = host.attachShadow({ mode: 'closed' }); } catch (e) { root = host; }

    var debugCorePeriod = 1250;
  var debugCoreArt = "<svg class=\"mse-debug-drawing\" xmlns=\"http://www.w3.org/2000/svg\" width=\"40\" height=\"40\" viewBox=\"-16 -16 272 272\" aria-hidden=\"true\" focusable=\"false\"><defs><filter id=\"mse-debug-relay-halo\" x=\"-35%\" y=\"-35%\" width=\"170%\" height=\"170%\"><feGaussianBlur stdDeviation=\"3.9\"/></filter><radialGradient id=\"mse-debug-relay-contact\"><stop offset=\"0\" stop-color=\"#fff\" stop-opacity=\".96\"/><stop offset=\".18\" stop-color=\"#fff\" stop-opacity=\".96\"/><stop offset=\".49\" stop-color=\"#fff\" stop-opacity=\".38\"/><stop offset=\"1\" stop-color=\"#fff\" stop-opacity=\"0\"/></radialGradient><path id=\"mse-debug-relay-upper\" d=\"M27 86 V61 Q27 32 56 32 H184 Q213 32 213 61 V86\"/><path id=\"mse-debug-relay-lower\" d=\"M213 154 V179 Q213 208 184 208 H56 Q27 208 27 179 V154\"/><path id=\"mse-debug-relay-lettering\" d=\"M41.5 141.5V98.5L62.5 120 83.5 98.5V141.5 M137.5 98.5H105.5L96.5 107.5V113.5L105.5 120H128.5L137.5 129V133L129 141.5H96.5 M151 98.5H198.5 M151 98.5V141.5H198.5 M151 120H190\" fill=\"none\" stroke=\"#fff\" stroke-width=\"8.5\" stroke-linecap=\"square\" stroke-linejoin=\"bevel\"/><filter id=\"mse-debug-relay-wide\" x=\"-60%\" y=\"-70%\" width=\"220%\" height=\"240%\"><feGaussianBlur stdDeviation=\"6.4\"/></filter></defs><g class=\"mse-debug-relay-rotor\" fill=\"none\" stroke=\"#fff\"><g class=\"mse-debug-relay-upper\"><use href=\"#mse-debug-relay-upper\" stroke-width=\"16\" filter=\"url(#mse-debug-relay-wide)\" class=\"mse-debug-relay-boost\"/><use href=\"#mse-debug-relay-upper\" stroke-width=\"8.5\" filter=\"url(#mse-debug-relay-halo)\" class=\"mse-debug-relay-glare\"/><use href=\"#mse-debug-relay-upper\" stroke-width=\"4.2\" stroke-linecap=\"round\" class=\"mse-debug-relay-contour\"/></g><g class=\"mse-debug-relay-lower\"><use href=\"#mse-debug-relay-lower\" stroke-width=\"16\" filter=\"url(#mse-debug-relay-wide)\" class=\"mse-debug-relay-boost\"/><use href=\"#mse-debug-relay-lower\" stroke-width=\"8.5\" filter=\"url(#mse-debug-relay-halo)\" class=\"mse-debug-relay-glare\"/><use href=\"#mse-debug-relay-lower\" stroke-width=\"4.2\" stroke-linecap=\"round\" class=\"mse-debug-relay-contour\"/></g><g transform=\"translate(27 120)\"><circle r=\"21\" stroke=\"none\" fill=\"url(#mse-debug-relay-contact)\" class=\"mse-debug-relay-bloom\"/></g><g transform=\"translate(213 120)\"><circle r=\"21\" stroke=\"none\" fill=\"url(#mse-debug-relay-contact)\" class=\"mse-debug-relay-bloom\"/></g></g><g fill=\"#fff\"><use href=\"#mse-debug-relay-lettering\" filter=\"url(#mse-debug-relay-wide)\" class=\"mse-debug-relay-letters-flash\"/><use href=\"#mse-debug-relay-lettering\" filter=\"url(#mse-debug-relay-halo)\" class=\"mse-debug-relay-wordglow\"/><use href=\"#mse-debug-relay-lettering\" opacity=\".98\"/></g></svg>";
    var debugIdleMotion = ".mse-debug-idle .mse-debug-drawing .mse-debug-relay-rotor {transform-origin:120px 120px;animation:mse-debug-idle-rotate 5.4s infinite} .mse-debug-idle .mse-debug-drawing .mse-debug-relay-upper {animation:mse-debug-idle-close-upper 5.4s infinite} .mse-debug-idle .mse-debug-drawing .mse-debug-relay-lower {animation:mse-debug-idle-close-lower 5.4s infinite} .mse-debug-idle .mse-debug-drawing .mse-debug-relay-glare {opacity:0.05;animation:mse-debug-idle-glare-pulse 5.4s infinite} .mse-debug-idle .mse-debug-drawing .mse-debug-relay-contour {opacity:.92;animation:mse-debug-idle-contour-pulse 5.4s infinite} .mse-debug-idle .mse-debug-drawing .mse-debug-relay-bloom {opacity:0;transform-origin:0 0;animation:mse-debug-idle-contact-bloom 5.4s infinite} .mse-debug-idle .mse-debug-drawing .mse-debug-relay-wordglow {opacity:0.1075;animation:mse-debug-idle-word-pulse 5.4s infinite} @keyframes mse-debug-idle-close-upper { 0%,6%{transform:translateY(0);animation-timing-function:cubic-bezier(.40,.02,.28,1)} 25%,31%{transform:translateY(34px);animation-timing-function:cubic-bezier(.33,.02,.45,1.10)} 49%,100%{transform:translateY(0)} } @keyframes mse-debug-idle-close-lower { 0%,6%{transform:translateY(0);animation-timing-function:cubic-bezier(.40,.02,.28,1)} 25%,31%{transform:translateY(-34px);animation-timing-function:cubic-bezier(.33,.02,.45,1.10)} 49%,100%{transform:translateY(0)} } @keyframes mse-debug-idle-rotate { 0%,48%{transform:rotate(0deg);animation-timing-function:cubic-bezier(.55,.02,.22,1)} 94%,100%{transform:rotate(180deg)} } @keyframes mse-debug-idle-glare-pulse { 0%,19%,48%,100%{opacity:0.05} 25%{opacity:0.25;animation-timing-function:ease-out} 31%{opacity:0.1575} } @keyframes mse-debug-idle-contour-pulse { 0%,20%,48%,100%{opacity:.92} 25%,31%{opacity:1} } @keyframes mse-debug-idle-contact-bloom { 0%,23%,100%{opacity:0;transform:scale(.6)} 25%{opacity:0.25;transform:scale(1);animation-timing-function:ease-out} 37%{opacity:0;transform:scale(1.42)} } @keyframes mse-debug-idle-word-pulse { 0%,17%,46%,100%{opacity:0.1075} 25%{opacity:0.25} 31%{opacity:0.18} } @media(prefers-reduced-motion:reduce){ .mse-debug-idle .mse-debug-drawing .mse-debug-relay-rotor,.mse-debug-idle .mse-debug-drawing .mse-debug-relay-upper,.mse-debug-idle .mse-debug-drawing .mse-debug-relay-lower,.mse-debug-idle .mse-debug-drawing .mse-debug-relay-glare,.mse-debug-idle .mse-debug-drawing .mse-debug-relay-contour,.mse-debug-idle .mse-debug-drawing .mse-debug-relay-bloom,.mse-debug-idle .mse-debug-drawing .mse-debug-relay-wordglow{animation:none} } .mse-debug-idle .mse-debug-drawing .mse-debug-relay-boost{opacity:0;animation:mse-debug-idle-boost-pulse 5.4s infinite} @keyframes mse-debug-idle-boost-pulse{0%,21%,100%{opacity:0}25%{opacity:0.23;animation-timing-function:ease-out}31%{opacity:0.105}39%{opacity:0}} @media(prefers-reduced-motion:reduce){.mse-debug-idle .mse-debug-drawing .mse-debug-relay-boost{animation:none}}.mse-debug-idle .mse-debug-drawing .mse-debug-relay-letters-flash{opacity:0;animation:mse-debug-idle-letter-flash 5.4s infinite} @keyframes mse-debug-idle-letter-flash{0%,21%,100%{opacity:0}25%{opacity:0.22;animation-timing-function:ease-out}31%{opacity:0.115}40%{opacity:0}} @media(prefers-reduced-motion:reduce){.mse-debug-idle .mse-debug-drawing .mse-debug-relay-letters-flash{animation:none}}";
    var debugCoreStill = "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"40\" height=\"40\" viewBox=\"-16 -16 272 272\" aria-hidden=\"true\" focusable=\"false\"><g fill=\"none\" stroke=\"#fff\" stroke-linecap=\"round\" stroke-width=\"4.2\" opacity=\".92\"><path d=\"M27 86 V61 Q27 32 56 32 H184 Q213 32 213 61 V86\" /><path d=\"M213 154 V179 Q213 208 184 208 H56 Q27 208 27 179 V154\" /></g><path d=\"M41.5 141.5V98.5L62.5 120 83.5 98.5V141.5 M137.5 98.5H105.5L96.5 107.5V113.5L105.5 120H128.5L137.5 129V133L129 141.5H96.5 M151 98.5H198.5 M151 98.5V141.5H198.5 M151 120H190\" fill=\"none\" stroke=\"#fff\" stroke-width=\"8.5\" stroke-linecap=\"square\" stroke-linejoin=\"bevel\" opacity=\".98\" /></svg>";
    var debugCoreMotion = ".mse-debug-drawing .mse-debug-relay-rotor {transform-origin:120px 120px;animation:mse-debug-relay-rotate 1.25s infinite} .mse-debug-drawing .mse-debug-relay-upper {animation:mse-debug-relay-close-upper 1.25s infinite} .mse-debug-drawing .mse-debug-relay-lower {animation:mse-debug-relay-close-lower 1.25s infinite} .mse-debug-drawing .mse-debug-relay-glare {opacity:.20;animation:mse-debug-relay-glare-pulse 1.25s infinite} .mse-debug-drawing .mse-debug-relay-contour {opacity:.92;animation:mse-debug-relay-contour-pulse 1.25s infinite} .mse-debug-drawing .mse-debug-relay-bloom {opacity:0;transform-origin:0 0;animation:mse-debug-relay-contact-bloom 1.25s infinite} .mse-debug-drawing .mse-debug-relay-wordglow {opacity:.43;animation:mse-debug-relay-word-pulse 1.25s infinite} @keyframes mse-debug-relay-close-upper { 0%,6%{transform:translateY(0);animation-timing-function:cubic-bezier(.40,.02,.28,1)} 25%,31%{transform:translateY(34px);animation-timing-function:cubic-bezier(.33,.02,.45,1.10)} 49%,100%{transform:translateY(0)} } @keyframes mse-debug-relay-close-lower { 0%,6%{transform:translateY(0);animation-timing-function:cubic-bezier(.40,.02,.28,1)} 25%,31%{transform:translateY(-34px);animation-timing-function:cubic-bezier(.33,.02,.45,1.10)} 49%,100%{transform:translateY(0)} } @keyframes mse-debug-relay-rotate { 0%,48%{transform:rotate(0deg);animation-timing-function:cubic-bezier(.55,.02,.22,1)} 94%,100%{transform:rotate(180deg)} } @keyframes mse-debug-relay-glare-pulse{0%,18%,52%,100%{opacity:.20;stroke-width:8.5}25%{opacity:1;stroke-width:13;animation-timing-function:ease-out}32%{opacity:.78;stroke-width:11.5}42%{opacity:.34;stroke-width:9.5}} @keyframes mse-debug-relay-contour-pulse { 0%,20%,48%,100%{opacity:.92} 25%,31%{opacity:1} } @keyframes mse-debug-relay-contact-bloom{0%,18%,100%{opacity:0;transform:scale(.6)}25%{opacity:1;transform:scale(1.28);animation-timing-function:ease-out}32%{opacity:.70;transform:scale(1.34)}42%{opacity:.23;transform:scale(1.43)}52%{opacity:0;transform:scale(1.50)}} @keyframes mse-debug-relay-word-pulse{0%,18%,52%,100%{opacity:.43}25%{opacity:1;animation-timing-function:ease-out}32%{opacity:.84}42%{opacity:.58}} @media(prefers-reduced-motion:reduce){ .mse-debug-drawing .mse-debug-relay-rotor,.mse-debug-drawing .mse-debug-relay-upper,.mse-debug-drawing .mse-debug-relay-lower,.mse-debug-drawing .mse-debug-relay-glare,.mse-debug-drawing .mse-debug-relay-contour,.mse-debug-drawing .mse-debug-relay-bloom,.mse-debug-drawing .mse-debug-relay-wordglow{animation:none} } .mse-debug-drawing .mse-debug-relay-boost{opacity:0;animation:mse-debug-relay-boost-pulse 1.25s infinite} @keyframes mse-debug-relay-boost-pulse{0%,18%,52%,100%{opacity:0;stroke-width:16}25%{opacity:1;stroke-width:24;animation-timing-function:ease-out}32%{opacity:.72;stroke-width:22}42%{opacity:.26;stroke-width:19}} @media(prefers-reduced-motion:reduce){.mse-debug-drawing .mse-debug-relay-boost{animation:none}}.mse-debug-drawing .mse-debug-relay-letters-flash{opacity:0;animation:mse-debug-relay-letter-flash 1.25s infinite} @keyframes mse-debug-relay-letter-flash{0%,18%,52%,100%{opacity:0}25%{opacity:1;animation-timing-function:ease-out}32%{opacity:.70}42%{opacity:.22}} @media(prefers-reduced-motion:reduce){.mse-debug-drawing .mse-debug-relay-letters-flash{animation:none}}";
    var debugPending = 0, debugEpoch = 0, debugStart = 0;

    var CSS = [
      '*{box-sizing:border-box}',
      '.wrap{position:absolute;inset:0;display:flex;align-items:stretch;justify-content:center;',
      'background:rgba(12,12,12,.76);',
      'font:15px/1.4 -apple-system,system-ui,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;color:#ffffff}',
      '.panel{display:flex;flex-direction:column;width:100%;max-width:860px;background:#121212;overflow:hidden}',
      '@media (min-width:760px){.wrap{align-items:center;padding:26px}.panel{border-radius:18px;max-height:92%;box-shadow:0 24px 70px rgba(0,0,0,.55)}}',
      '.head{display:flex;align-items:center;gap:10px;padding:calc(env(safe-area-inset-top,0px) + 13px) 14px 11px;border-bottom:1px solid #2a2a2a}',
      '@media (forced-colors:active){.head .mse-debug-core{forced-color-adjust:none;background:#000;border-radius:6px}}',
      '.head .mse-debug-working .mse-debug-drawing [class]{animation-delay:var(--mse-debug-phase,0ms)}',
      '.head .mse-debug-core,.head .mse-debug-core svg{display:block;flex:none;width:32px;height:32px}',
      '.head h1{margin:0;font-size:16px;font-weight:650;letter-spacing:-.2px;flex:1 1 auto;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.host{font-size:12px;color:#8d8d8d;flex:0 1 auto;min-width:0;max-width:42%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '@media (max-width:430px){.head{padding-left:12px;padding-right:12px;gap:8px}.head h1{font-size:15px}.host{max-width:36%}}',
      '.tabs{display:flex;gap:6px;padding:8px 12px;border-bottom:1px solid #2a2a2a;overflow:auto}',
      '.tabs button{flex:0 0 auto}',
      'button{font:inherit;color:inherit;background:#1c1c1c;border:1px solid #2a2a2a;border-radius:10px;padding:7px 11px;cursor:pointer;-webkit-appearance:none;appearance:none}',
      'button:active{transform:scale(.985)}',
      'button:focus-visible,input:focus-visible{outline:2px solid #e8e8e8;outline-offset:2px}',
      'button.on{background:#343434;border-color:#646464;color:#fff;font-weight:650}',
      'button.primary{background:#e2e2e2;border-color:#e2e2e2;color:#151515;font-weight:650}',
      'button.ghost{background:transparent}',
      'button.icon{width:44px;height:44px;flex-shrink:0;padding:0;display:flex;align-items:center;justify-content:center;font-size:18px}',
      '.bar{display:flex;gap:7px;flex-wrap:wrap;padding:9px 14px;border-bottom:1px solid #2a2a2a;align-items:center}',
      '.stats{flex:1 1 100%;font-size:12.5px;color:#8d8d8d;line-height:1.45}',
      '.body{flex:1 1 auto;overflow:auto;-webkit-overflow-scrolling:touch;padding:10px 14px calc(env(safe-area-inset-bottom,0px) + 18px)}',
      '.card{border:1px solid #2a2a2a;border-radius:12px;background:#121212;padding:10px 12px;margin:0 0 10px}',
      '.card h2{margin:0 0 6px;font-size:13.5px;font-weight:650;color:#ffffff;letter-spacing:.1px}',
      '.row{display:flex;gap:8px;font-size:12.5px;line-height:1.4;padding:2px 0}',
      '.row .k{color:#8d8d8d;flex:0 0 40%}',
      '.row .v{color:#ffffff;flex:1 1 auto;min-width:0;word-break:break-word}',
      '.note{font-size:11.5px;color:#8d8d8d;line-height:1.45;margin-top:6px}',
      '.hit{font:12px/1.35 ui-monospace,SFMono-Regular,Menlo,monospace;color:#ffffff;word-break:break-all}',
      '.hit b{color:#e3e3e3;font-weight:650}',
      '.entry{border-bottom:1px solid #1c1c1c;padding:7px 0;font-size:12px}',
      '.entry:last-child{border-bottom:0}',
      '.entry .l1{display:flex;gap:8px;align-items:baseline}',
      '.entry .m{font-weight:650;font-size:11px;color:#c8c8c8;flex:0 0 auto}',
      '.entry .u{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#ffffff}',
      '.entry .s{flex:0 0 auto;font-size:11px;color:#8d8d8d}',
      '.entry .meta{color:#626262;font-size:11px;margin-top:2px;display:flex;gap:8px;flex-wrap:wrap}',
      '.entry .b{color:#8d8d8d;font:11px/1.35 ui-monospace,Menlo,monospace;max-height:52px;overflow:hidden;word-break:break-all;margin-top:3px}',
      '.ok{color:#ffffff}.bad{color:#b5b5b5;font-weight:600}.warn{color:#d2d2d2}',
      'input[type=password]{font:inherit;font-size:16px;min-height:44px;color:#ffffff;background:#0b0b0b;border:1px solid #2a2a2a;border-radius:10px;padding:9px 11px;width:100%;-webkit-appearance:none;appearance:none}',
      '.empty{color:#626262;font-size:12.5px;padding:14px 4px;text-align:center}',
      '.mini{font-size:11.5px;color:#8d8d8d}'
    ].join('');

    var style = doc.createElement('style');
    style.textContent = CSS + '\n' + debugCoreMotion + '\n' + debugIdleMotion;
    style.textContent += '\n.wrap{overflow:auto}.wrap,.panel,.body{overscroll-behavior:contain}';
    root.appendChild(style);

    var wrap = doc.createElement('div');
    wrap.className = 'wrap';
    root.appendChild(wrap);

    var panel = doc.createElement('div');
    panel.className = 'panel';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    panel.setAttribute('aria-label', 'MSE diagnostics');
    wrap.appendChild(panel);

    var tab = 'overview';
    var returnFocus = null;

    function el(tag, cls, text) {
      var n = doc.createElement(tag);
      if (cls) n.className = cls;
      if (text != null) n.textContent = text;
      return n;
    }

    function copy(text, btn) {
      var done = function (ok) {
        if (!btn) return;
        var old = btn.textContent;
        btn.textContent = ok ? '✓' : '✗';
        win.setTimeout(function () { btn.textContent = old; }, 1200);
      };
      var nav = win.navigator || {};
      if (nav.clipboard && nav.clipboard.writeText) {
        nav.clipboard.writeText(text).then(function () { done(true); }, function () { fallback(); });
      } else fallback();
      function fallback() {
        try {
          var ta = doc.createElement('textarea');
          ta.value = text;
          ta.setAttribute('readonly', '');
          ta.style.position = 'fixed';
          ta.style.opacity = '0';
          doc.body.appendChild(ta);
          ta.select();
          var ok = false;
          try { ok = doc.execCommand('copy'); } catch (e) { ok = false; }
          doc.body.removeChild(ta);
          done(ok);
        } catch (e) { done(false); }
      }
    }


    function snapshot() {
      return {schema:'mse-local-diagnostics-3',sampling:state.sampling,observed:state.seen,
        retained:state.net.length,keySet:!!(state.key && state.key.value),
        traffic:state.net.map(function (e) { return {kind:e.kind,status:e.status,ms:e.ms,bytes:e.bytes}; })};
    }
    function jsonText() { return JSON.stringify(snapshot(),null,2); }
    function reportText() {
      var safe = snapshot();
      var lines = ['MSE local diagnostics','sampling: '+safe.sampling,'resources: '+safe.observed,'retained: '+safe.retained,''];
      safe.traffic.forEach(function (e) {
        lines.push(e.kind+'  '+(e.status === null ? 'status unavailable' : e.status)+(e.ms === null ? '' : '  '+e.ms+' ms')+(e.bytes === null ? '' : '  '+bytes(e.bytes)));
      });
      return lines.join('\n');
    }

    function reflectDebugWork() {
      if (!panel) return;
      var node = panel.querySelector('.mse-debug-core');
      if (!node) return;
      var hidden = host.style.display === 'none' || doc.hidden;
      var reduced = debugReduce && debugReduce.matches;
      var busy = debugPending > 0 && tab === 'key';
      var mode = hidden || reduced ? 'still' : busy ? 'busy' : 'idle';
      if (node.getAttribute('data-mse-core-mode') === mode) return;
      node.setAttribute('data-mse-core-mode', mode);
      node.classList.toggle('mse-debug-working', mode === 'busy');
      node.classList.toggle('mse-debug-idle', mode === 'idle');
      node.innerHTML = mode === 'still' ? debugCoreStill : debugCoreArt;
      if (mode === 'busy') node.style.setProperty('--mse-debug-phase', -((Date.now() - debugStart) % debugCorePeriod) + 'ms');
    }

    function resetDebugWork() {
      debugEpoch++;
      debugPending = 0;
      reflectDebugWork();
    }

    function observeDebugCheck(work) {
      var epoch = debugEpoch;
      if (debugPending++ === 0) debugStart = Date.now();
      reflectDebugWork();
      function settled() {
        if (epoch !== debugEpoch) return;
        debugPending = Math.max(0, debugPending - 1);
        reflectDebugWork();
      }
      work.then(settled, settled);
      return work;
    }

    var debugReduce = win.matchMedia ? win.matchMedia('(prefers-reduced-motion: reduce)') : null;
    doc.addEventListener('visibilitychange', reflectDebugWork);
    if (debugReduce && debugReduce.addEventListener) debugReduce.addEventListener('change', reflectDebugWork);
    else if (debugReduce && debugReduce.addListener) debugReduce.addListener(reflectDebugWork);

    function announceDebug(visible) {
      if (win.CustomEvent) doc.dispatchEvent(new win.CustomEvent('mse:debug-visibility', { detail: visible }));
    }

    function renderHead() {
      var head = el('div', 'head');
      var core = el('span', 'mse-debug-core');
      core.setAttribute('aria-hidden', 'true');
      core.innerHTML = debugCoreStill;
      head.appendChild(core);
      var h1 = el('h1', null, 'MSE · debug');
      var hs = el('div', 'host', 'local only');
      var close = el('button', 'icon', '×');
      close.setAttribute('aria-label', 'Close');
      close.addEventListener('click', hide);
      head.appendChild(h1); head.appendChild(hs); head.appendChild(close);
      panel.appendChild(head);
      reflectDebugWork();
    }

    function renderTabs() {
      var tabs = el('div', 'tabs');
      [['overview', 'Overview'], ['traffic', 'Traffic'], ['scope', 'Privacy'], ['key', 'Key']].forEach(function (t) {
        var b = el('button', tab === t[0] ? 'on' : '', t[1]);
        if (tab === t[0]) b.setAttribute('aria-current', 'page');
        b.addEventListener('click', function () { tab = t[0]; render(); });
        tabs.appendChild(b);
      });
      panel.appendChild(tabs);
    }

    function counterText() { return 'resources: '+state.seen+' · key: '+(state.key && state.key.value ? 'set' : 'none'); }

    function renderBar() {
      var bar = el('div', 'bar');
      var stats = el('div', 'stats');
      stats.textContent = counterText();
      bar.appendChild(stats);
      var bJson = el('button', 'primary', 'JSON');
      bJson.addEventListener('click', function (e) { copy(jsonText(), e.target); });
      var bRep = el('button', '', 'Report');
      bRep.addEventListener('click', function (e) { copy(reportText(), e.target); });
      var bScan = el('button', '', 'Refresh');
      bScan.addEventListener('click', function () { if (tab !== 'key') render(); else { var stats = panel.querySelector('.stats'); if (stats) stats.textContent = counterText(); } });
      bar.appendChild(bJson); bar.appendChild(bRep); bar.appendChild(bScan);
      panel.appendChild(bar);
    }

    function metric(card, label, value) {
      var row = el('div','row');
      row.appendChild(el('span','k',label)); row.appendChild(el('span','v',String(value))); card.appendChild(row);
    }
    function scopeCard() {
      var c = el('div','card');
      c.appendChild(el('h2',null,'What is recorded'));
      c.appendChild(el('div','note','Only new browser resource timings while this panel is open. URLs, headers, page content, identities and response bodies are never read by this diagnostic tool.'));
      c.appendChild(el('div','note','Closing clears all samples. JSON and Report copy the current summary; nothing is sent.'));
      return c;
    }
    function renderOverview() {
      var area = el('div','body'), c = el('div','card');
      c.appendChild(el('h2',null,'This session'));
      metric(c,'Sampling',state.sampling === 'active' ? 'Open' : 'Unsupported by browser');
      metric(c,'Resources observed',state.seen);
      metric(c,'Samples retained',state.net.length);
      area.appendChild(c); area.appendChild(scopeCard()); panel.appendChild(area);
    }
    function renderTraffic() {
      var area=el('div','body'), c=el('div','card');
      c.appendChild(el('h2',null,'Recent resources'));
      if (!state.net.length) c.appendChild(el('div','empty',state.sampling === 'active' ? 'Waiting for a new resource on this page.' : 'Resource timing is unavailable in this browser.'));
      state.net.slice(-60).reverse().forEach(function (e) {
        var row=el('div','entry'), top=el('div','l1');
        top.appendChild(el('span','u',e.kind)); top.appendChild(el('span','s',e.status === null ? 'Status unavailable' : String(e.status)));
        row.appendChild(top); row.appendChild(el('div','meta',(e.ms === null ? 'Time unavailable' : e.ms+' ms')+' · '+(e.bytes === null ? 'Size unavailable' : bytes(e.bytes))));
        c.appendChild(row);
      });
      area.appendChild(c); panel.appendChild(area);
    }
    function renderScope() { var area=el('div','body'); area.appendChild(scopeCard());panel.appendChild(area); }

    function renderKey() {
      var K = state.key || loadKey();
      var body = el('div', 'body');

      var c = el('div', 'card');
      c.appendChild(el('h2', null, 'Secret key'));
      c.appendChild(el('div', 'note', 'New keys stay in memory until reload. Using a new key replaces any older saved copy. Leave the field empty to check the current key.'));

      var input = doc.createElement('input');
      input.type = 'password';
      input.setAttribute('aria-label', 'Debug key');
      input.setAttribute('autocomplete', 'off');
      input.setAttribute('autocapitalize', 'off');
      input.setAttribute('autocorrect', 'off');
      input.setAttribute('spellcheck', 'false');
      input.setAttribute('placeholder', 'SS-DBG-XXXX-XXXX-XXXX');
      input.value = '';
      var pad = el('div');
      pad.style.marginTop = '8px';
      pad.appendChild(input);
      c.appendChild(pad);

      var buttons = el('div', 'bar');
      buttons.style.padding = '10px 0 0';
      buttons.style.borderBottom = '0';
      var verdict = el('div', 'note', '');
      verdict.setAttribute('role','status');

      var bSave = el('button', 'primary', 'Use for this page');
      bSave.addEventListener('click', function () {
        var v = String(input.value || '').trim();
        if (!v) { verdict.className = 'note bad'; verdict.textContent = 'empty'; return; }
        saveKey(v);
        input.value = '';
        render();
        var resultNode = panel.querySelector('[role=status]');
        if (resultNode) resultNode.textContent = 'Checking…';
        observeDebugCheck(checkKey(v)).then(function (r) {
          if (!resultNode || !resultNode.isConnected) return;
          resultNode.className = 'note ' + (r.ok ? 'ok' : 'warn');
          resultNode.textContent = r.ok ? 'Key matches this build. Kept for this page.' : 'Key does not match this build. Kept for this page.';
        }, function () { if (resultNode && resultNode.isConnected) resultNode.textContent = 'Could not check the key.'; });
      });
      var bCheck = el('button', '', 'Check');
      bCheck.addEventListener('click', function () {
        var candidate = String(input.value || '').trim() || (state.key && state.key.value) || '';
        if (!candidate) { verdict.className = 'note'; verdict.textContent = 'Enter a key first.'; return; }
        observeDebugCheck(checkKey(candidate)).then(function (r) {
          if (!verdict.isConnected) return;
          verdict.className = 'note ' + (r.ok ? 'ok' : 'bad');
          verdict.textContent = r.ok ? 'Key matches this build.' : r.shape ? 'Key does not match this build.' : 'Key format does not match.';
        }, function () { if (verdict.isConnected) verdict.textContent = 'Could not check the key.'; });
      });
      var bForget = el('button', 'ghost', 'Forget');
      bForget.addEventListener('click', function () {
        resetDebugWork(); forgetKey(); input.value = ''; render();
        var status = panel.querySelector('[role=status]'); if (status) status.textContent = 'Key removed.';
      });

      buttons.appendChild(bSave); buttons.appendChild(bCheck); buttons.appendChild(bForget);
      c.appendChild(buttons);
      c.appendChild(verdict);
      body.appendChild(c);

      var s = el('div', 'card');
      s.appendChild(el('h2', null, 'What is in memory now'));
      [['set', K.value ? K.masked : '-'],
       ['stored in', K.value ? K.source : '-'],
       ['saved', K.savedAt ? new Date(K.savedAt).toLocaleString() : '-'],
       ['pages with this key', String(K.pages || (K.value ? 1 : 0))]
      ].forEach(function (p) {
        var r = el('div', 'row');
        r.appendChild(el('span', 'k', p[0]));
        r.appendChild(el('span', 'v', p[1]));
        s.appendChild(r);
      });
      s.appendChild(el('div', 'note', K.value && !tabKey ? 'This copy was saved by an earlier version. Forget removes it from older storage.' : 'The key is never included in diagnostic reports.'));
      body.appendChild(s);


      panel.appendChild(body);
    }

    function focusName(node) {
      return node && [node.tagName, node.getAttribute('aria-label') || node.textContent].join(':');
    }

    function focusDebug(node) {
      if (!node || !node.isConnected || typeof node.focus !== 'function') return;
      try { node.focus({ preventScroll: true }); } catch (e) { node.focus(); }
    }

    function controls() {
      return Array.prototype.slice.call(panel.querySelectorAll('button:not(:disabled),input:not(:disabled)'));
    }

    function render() {
      var active = root.activeElement || doc.activeElement;
      var focus = panel.contains(active) ? focusName(active) : null;
      var oldBody = panel.querySelector('.body'), oldTop = oldBody && oldBody.scrollTop;
      var priorTab = panel.getAttribute('data-debug-tab');
      panel.innerHTML = '';
      renderHead();
      renderTabs();
      renderBar();
      if (tab === 'overview') renderOverview();
      else if (tab === 'traffic') renderTraffic();
      else if (tab === 'scope') renderScope();
      else renderKey();
      panel.setAttribute('data-debug-tab', tab);
      if (priorTab === tab && oldTop) panel.querySelector('.body').scrollTop = oldTop;
      if (focus) focusDebug(controls().find(function (node) { return focusName(node) === focus; }) || panel.querySelector('[aria-current=page]'));
    }

    var stopViewport = null;
    function followViewport() {
      if (stopViewport) stopViewport();
      var vv = win.visualViewport, frame = null, changes = null, subscriptions = [];
      function fit() {
        frame = null;
        if (!host.isConnected || host.style.display === 'none') return;
        var layout = doc.documentElement;
        var width = Math.min(vv ? vv.width : win.innerWidth, layout.clientWidth || Infinity);
        var height = Math.min(vv ? vv.height : win.innerHeight, layout.clientHeight || Infinity);
        if (!(width > 0 && height > 0)) return;
        host.style.right = 'auto'; host.style.bottom = 'auto';
        host.style.transformOrigin = '0 0'; host.style.transform = 'none';
        host.style.left = '0px'; host.style.top = '0px';
        host.style.width = width+'px'; host.style.height = height+'px';
        var anchor = host.getBoundingClientRect(), sx = anchor.width / width || 1, sy = anchor.height / height || 1;
        var gx = sx < 1 ? 1/sx : 1, gy = sy < 1 ? 1/sy : 1;
        host.style.width = width/(sx*gx)+'px'; host.style.height = height/(sy*gy)+'px';
        if (gx !== 1 || gy !== 1) host.style.transform = 'scale('+gx+','+gy+')';
        host.style.left = ((vv ? vv.offsetLeft : 0)-anchor.left)/sx+'px';
        host.style.top = ((vv ? vv.offsetTop : 0)-anchor.top)/sy+'px';
      }
      function schedule() { if (frame === null) frame = win.requestAnimationFrame(fit); }
      function watch(target,type) {
        if (!target) return;
        target.addEventListener(type,schedule,{passive:true});subscriptions.push([target,type]);
      }
      watch(win,'resize');watch(win,'scroll');watch(vv,'resize');watch(vv,'scroll');
      if (win.MutationObserver && doc.documentElement) {
        changes = new win.MutationObserver(schedule);
        changes.observe(doc.documentElement,{attributes:true,attributeFilter:['class','style']});
      }
      stopViewport = function () {
        subscriptions.forEach(function (item) { item[0].removeEventListener(item[1],schedule); });
        if (changes) changes.disconnect();
        if (frame !== null) win.cancelAnimationFrame(frame);
        stopViewport = null;
      };
      fit();
    }

    function open() {
      if (host.style.display !== 'none') return true;
      returnFocus = doc.activeElement;
      while (returnFocus && returnFocus.shadowRoot && returnFocus.shadowRoot.activeElement) returnFocus = returnFocus.shadowRoot.activeElement;
      if (returnFocus === fab) returnFocus = fabBtn;
      host.style.display = 'block';
      announceDebug(true);
      if (!host.isConnected) doc.documentElement.appendChild(host);
      followViewport();
      lsDel('visits'); lsDel('bodies');
      loadKey();
      beginObservation();
      render();
      focusDebug(panel.querySelector('button[aria-label=Close]'));
      return true;
    }
    function hide(restoreFocus) {
      if (host.style.display === 'none') return true;
      var secretInput = panel.querySelector('input[type=password]');
      if (secretInput) secretInput.value = '';
      host.style.display = 'none';
      if (stopViewport) stopViewport();
      endObservation();
      panel.textContent = '';
      announceDebug(false);
      resetDebugWork();
      if (restoreFocus !== false) focusDebug(returnFocus);
      returnFocus = null;
      return true;
    }


    var fab = doc.createElement('div');
    fab.setAttribute('style', 'all:initial;position:fixed;right:12px;bottom:calc(env(safe-area-inset-bottom,0px) + ' +
      (Number(CONFIG.bottomOffset) || 96) + 'px);z-index:2147483646;');
    var fabRoot;
    try { fabRoot = fab.attachShadow({ mode: 'closed' }); } catch (e) { fabRoot = fab; }
    var fabBtn = doc.createElement('button');
    fabBtn.setAttribute('type', 'button');
    fabBtn.setAttribute('aria-label', 'MSE debug');
    fabBtn.setAttribute('style', 'all:initial;display:flex;align-items:center;justify-content:center;width:46px;height:46px;border-radius:50%;' +
      'background:rgba(18,18,18,.92);border:1px solid rgba(255,255,255,.16);box-shadow:0 8px 22px rgba(0,0,0,.35);cursor:pointer;' +
      '-webkit-appearance:none;appearance:none;');
    fabBtn.innerHTML = '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="2" ' +
      'stroke-linecap="round" stroke-linejoin="round"><path d="M3 17l5-6 4 4 3-3 6 5"></path><circle cx="7" cy="7" r="2"></circle></svg>';
    fabRoot.appendChild(fabBtn);


    function mountFab() {
      if (CONFIG.showFab === false) return;
      if (!fab.isConnected && doc.documentElement) doc.documentElement.appendChild(fab);
    }
    fabBtn.addEventListener('click', function () { open(); });

    try { if (typeof GM_registerMenuCommand === 'function') GM_registerMenuCommand('MSE debug: open', function () { open(); }); } catch (e) {}

    win.addEventListener('keydown', function (ev) {
      if (ev.defaultPrevented || ev.isComposing || ev.keyCode === 229) return;
      if (host.style.display !== 'none') {
        if (ev.key === 'Escape') {
          ev.preventDefault(); ev.stopPropagation(); hide();
        } else if (ev.key === 'Tab' && !ev.ctrlKey && !ev.metaKey && !ev.altKey) {
          var items = controls(), active = root.activeElement || doc.activeElement;
          if (!items.length) return;
          var index = items.indexOf(active);
          var next = index < 0 ? (ev.shiftKey ? items.length - 1 : 0) : (index + (ev.shiftKey ? -1 : 1) + items.length) % items.length;
          ev.preventDefault(); ev.stopPropagation();
          focusDebug(items[next]);
          if (items[next].scrollIntoView) items[next].scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
        }
        return;
      }
      if (!ev.altKey || !ev.shiftKey || ev.metaKey || ev.ctrlKey || ev.repeat) return;
      var hotkey = String(CONFIG.hotkey || '').toLowerCase();
      if (!hotkey || (String(ev.key).toLowerCase() !== hotkey && ev.code !== 'Key' + hotkey.toUpperCase())) return;
      var nodes = typeof ev.composedPath === 'function' ? ev.composedPath() : [ev.target];
      if (nodes.some(function (n) {
        return n && (n.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(n.tagName || '') ||
          (n.getAttribute && /^(textbox|searchbox|combobox)$/.test(n.getAttribute('role') || '')));
      })) return;
      var target = ev.target;
      if (target !== doc && target !== doc.body && target !== doc.documentElement &&
          !(target && /^(BUTTON|A)$/.test(target.tagName || ''))) return;
      ev.preventDefault(); open();
    }, true);


    win.addEventListener('pagehide', function () {
      hide(false);
      tabKey = null;
      state.key = null;
      panel.textContent = '';
      tab = 'overview';
    });

    win.__ssDebugOpen = open;
    win.__ssDebugHide = hide;
    win.__ssDebugCollect = function () {
      return Promise.resolve({key:keySummary(state.key),net:state.seen,summary:snapshot()});
    };
    win.__ssDebugState = function () {
      return {tab:tab,visible:host.style.display !== 'none',key:keySummary(state.key),net:state.seen,
        entries:snapshot().traffic,sampling:state.sampling,hasFab:!!fab.isConnected};
    };
    win.__ssDebugExport = function () { return { json: jsonText(), report: reportText() }; };
    win.__ssDebugKey = function () {
      return keySummary(state.key) || {set:false,masked:'',source:'-',savedAt:null,pages:0,inGm:false,inLs:false};
    };


    mountFab();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
