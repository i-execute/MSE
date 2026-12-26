'use strict';


















(function () {
  'use strict';

  var CONFIG = Object.assign({
    brand: 'MSE',
    version: '1.0.0',
    apiBase: ['https:', '', 'syncshare.ru', 'api', ''].join('/'),
    client: '2.22.0',
    posKey: 'mse.pos',
    logKey: 'mse.log',
    width: 300,
    agentRetryMs: 5000,
    agentAllowWithoutImages: false
  }, (typeof __MSE_CONFIG__ === 'object' && __MSE_CONFIG__) || {});


  var CSS = [  ];



  var shellCorePeriod = 1250;
  var shellCoreArt = "<svg class=\"mse-core-drawing\" xmlns=\"http://www.w3.org/2000/svg\" width=\"40\" height=\"40\" viewBox=\"-16 -16 272 272\" aria-hidden=\"true\" focusable=\"false\"><defs><filter id=\"mse-shell-relay-halo\" x=\"-35%\" y=\"-35%\" width=\"170%\" height=\"170%\"><feGaussianBlur stdDeviation=\"3.9\"/></filter><radialGradient id=\"mse-shell-relay-contact\"><stop offset=\"0\" stop-color=\"#fff\" stop-opacity=\".96\"/><stop offset=\".18\" stop-color=\"#fff\" stop-opacity=\".96\"/><stop offset=\".49\" stop-color=\"#fff\" stop-opacity=\".38\"/><stop offset=\"1\" stop-color=\"#fff\" stop-opacity=\"0\"/></radialGradient><path id=\"mse-shell-relay-upper\" d=\"M27 86 V61 Q27 32 56 32 H184 Q213 32 213 61 V86\"/><path id=\"mse-shell-relay-lower\" d=\"M213 154 V179 Q213 208 184 208 H56 Q27 208 27 179 V154\"/><path id=\"mse-shell-relay-lettering\" d=\"M41.5 141.5V98.5L62.5 120 83.5 98.5V141.5 M137.5 98.5H105.5L96.5 107.5V113.5L105.5 120H128.5L137.5 129V133L129 141.5H96.5 M151 98.5H198.5 M151 98.5V141.5H198.5 M151 120H190\" fill=\"none\" stroke=\"#fff\" stroke-width=\"8.5\" stroke-linecap=\"square\" stroke-linejoin=\"bevel\"/><filter id=\"mse-shell-relay-wide\" x=\"-60%\" y=\"-70%\" width=\"220%\" height=\"240%\"><feGaussianBlur stdDeviation=\"6.4\"/></filter></defs><g class=\"mse-shell-relay-rotor\" fill=\"none\" stroke=\"#fff\"><g class=\"mse-shell-relay-upper\"><use href=\"#mse-shell-relay-upper\" stroke-width=\"16\" filter=\"url(#mse-shell-relay-wide)\" class=\"mse-shell-relay-boost\"/><use href=\"#mse-shell-relay-upper\" stroke-width=\"8.5\" filter=\"url(#mse-shell-relay-halo)\" class=\"mse-shell-relay-glare\"/><use href=\"#mse-shell-relay-upper\" stroke-width=\"4.2\" stroke-linecap=\"round\" class=\"mse-shell-relay-contour\"/></g><g class=\"mse-shell-relay-lower\"><use href=\"#mse-shell-relay-lower\" stroke-width=\"16\" filter=\"url(#mse-shell-relay-wide)\" class=\"mse-shell-relay-boost\"/><use href=\"#mse-shell-relay-lower\" stroke-width=\"8.5\" filter=\"url(#mse-shell-relay-halo)\" class=\"mse-shell-relay-glare\"/><use href=\"#mse-shell-relay-lower\" stroke-width=\"4.2\" stroke-linecap=\"round\" class=\"mse-shell-relay-contour\"/></g><g transform=\"translate(27 120)\"><circle r=\"21\" stroke=\"none\" fill=\"url(#mse-shell-relay-contact)\" class=\"mse-shell-relay-bloom\"/></g><g transform=\"translate(213 120)\"><circle r=\"21\" stroke=\"none\" fill=\"url(#mse-shell-relay-contact)\" class=\"mse-shell-relay-bloom\"/></g></g><g fill=\"#fff\"><use href=\"#mse-shell-relay-lettering\" filter=\"url(#mse-shell-relay-wide)\" class=\"mse-shell-relay-letters-flash\"/><use href=\"#mse-shell-relay-lettering\" filter=\"url(#mse-shell-relay-halo)\" class=\"mse-shell-relay-wordglow\"/><use href=\"#mse-shell-relay-lettering\" opacity=\".98\"/></g></svg>";
  var shellCoreMotion = ".mse-core-drawing .mse-shell-relay-rotor {transform-origin:120px 120px;animation:mse-shell-relay-rotate 1.25s infinite} .mse-core-drawing .mse-shell-relay-upper {animation:mse-shell-relay-close-upper 1.25s infinite} .mse-core-drawing .mse-shell-relay-lower {animation:mse-shell-relay-close-lower 1.25s infinite} .mse-core-drawing .mse-shell-relay-glare {opacity:.20;animation:mse-shell-relay-glare-pulse 1.25s infinite} .mse-core-drawing .mse-shell-relay-contour {opacity:.92;animation:mse-shell-relay-contour-pulse 1.25s infinite} .mse-core-drawing .mse-shell-relay-bloom {opacity:0;transform-origin:0 0;animation:mse-shell-relay-contact-bloom 1.25s infinite} .mse-core-drawing .mse-shell-relay-wordglow {opacity:.43;animation:mse-shell-relay-word-pulse 1.25s infinite} @keyframes mse-shell-relay-close-upper { 0%,6%{transform:translateY(0);animation-timing-function:cubic-bezier(.40,.02,.28,1)} 25%,31%{transform:translateY(34px);animation-timing-function:cubic-bezier(.33,.02,.45,1.10)} 49%,100%{transform:translateY(0)} } @keyframes mse-shell-relay-close-lower { 0%,6%{transform:translateY(0);animation-timing-function:cubic-bezier(.40,.02,.28,1)} 25%,31%{transform:translateY(-34px);animation-timing-function:cubic-bezier(.33,.02,.45,1.10)} 49%,100%{transform:translateY(0)} } @keyframes mse-shell-relay-rotate { 0%,48%{transform:rotate(0deg);animation-timing-function:cubic-bezier(.55,.02,.22,1)} 94%,100%{transform:rotate(180deg)} } @keyframes mse-shell-relay-glare-pulse{0%,18%,52%,100%{opacity:.20;stroke-width:8.5}25%{opacity:1;stroke-width:13;animation-timing-function:ease-out}32%{opacity:.78;stroke-width:11.5}42%{opacity:.34;stroke-width:9.5}} @keyframes mse-shell-relay-contour-pulse { 0%,20%,48%,100%{opacity:.92} 25%,31%{opacity:1} } @keyframes mse-shell-relay-contact-bloom{0%,18%,100%{opacity:0;transform:scale(.6)}25%{opacity:1;transform:scale(1.28);animation-timing-function:ease-out}32%{opacity:.70;transform:scale(1.34)}42%{opacity:.23;transform:scale(1.43)}52%{opacity:0;transform:scale(1.50)}} @keyframes mse-shell-relay-word-pulse{0%,18%,52%,100%{opacity:.43}25%{opacity:1;animation-timing-function:ease-out}32%{opacity:.84}42%{opacity:.58}} @media(prefers-reduced-motion:reduce){ .mse-core-drawing .mse-shell-relay-rotor,.mse-core-drawing .mse-shell-relay-upper,.mse-core-drawing .mse-shell-relay-lower,.mse-core-drawing .mse-shell-relay-glare,.mse-core-drawing .mse-shell-relay-contour,.mse-core-drawing .mse-shell-relay-bloom,.mse-core-drawing .mse-shell-relay-wordglow{animation:none} } .mse-core-drawing .mse-shell-relay-boost{opacity:0;animation:mse-shell-relay-boost-pulse 1.25s infinite} @keyframes mse-shell-relay-boost-pulse{0%,18%,52%,100%{opacity:0;stroke-width:16}25%{opacity:1;stroke-width:24;animation-timing-function:ease-out}32%{opacity:.72;stroke-width:22}42%{opacity:.26;stroke-width:19}} @media(prefers-reduced-motion:reduce){.mse-core-drawing .mse-shell-relay-boost{animation:none}}.mse-core-drawing .mse-shell-relay-letters-flash{opacity:0;animation:mse-shell-relay-letter-flash 1.25s infinite} @keyframes mse-shell-relay-letter-flash{0%,18%,52%,100%{opacity:0}25%{opacity:1;animation-timing-function:ease-out}32%{opacity:.70}42%{opacity:.22}} @media(prefers-reduced-motion:reduce){.mse-core-drawing .mse-shell-relay-letters-flash{animation:none}}";
  var shellIdleMotion = ".mse-core-idle .mse-core-drawing .mse-shell-relay-rotor {transform-origin:120px 120px;animation:mse-shell-idle-rotate 5.4s infinite} .mse-core-idle .mse-core-drawing .mse-shell-relay-upper {animation:mse-shell-idle-close-upper 5.4s infinite} .mse-core-idle .mse-core-drawing .mse-shell-relay-lower {animation:mse-shell-idle-close-lower 5.4s infinite} .mse-core-idle .mse-core-drawing .mse-shell-relay-glare {opacity:0.05;animation:mse-shell-idle-glare-pulse 5.4s infinite} .mse-core-idle .mse-core-drawing .mse-shell-relay-contour {opacity:.92;animation:mse-shell-idle-contour-pulse 5.4s infinite} .mse-core-idle .mse-core-drawing .mse-shell-relay-bloom {opacity:0;transform-origin:0 0;animation:mse-shell-idle-contact-bloom 5.4s infinite} .mse-core-idle .mse-core-drawing .mse-shell-relay-wordglow {opacity:0.1075;animation:mse-shell-idle-word-pulse 5.4s infinite} @keyframes mse-shell-idle-close-upper { 0%,6%{transform:translateY(0);animation-timing-function:cubic-bezier(.40,.02,.28,1)} 25%,31%{transform:translateY(34px);animation-timing-function:cubic-bezier(.33,.02,.45,1.10)} 49%,100%{transform:translateY(0)} } @keyframes mse-shell-idle-close-lower { 0%,6%{transform:translateY(0);animation-timing-function:cubic-bezier(.40,.02,.28,1)} 25%,31%{transform:translateY(-34px);animation-timing-function:cubic-bezier(.33,.02,.45,1.10)} 49%,100%{transform:translateY(0)} } @keyframes mse-shell-idle-rotate { 0%,48%{transform:rotate(0deg);animation-timing-function:cubic-bezier(.55,.02,.22,1)} 94%,100%{transform:rotate(180deg)} } @keyframes mse-shell-idle-glare-pulse { 0%,19%,48%,100%{opacity:0.05} 25%{opacity:0.25;animation-timing-function:ease-out} 31%{opacity:0.1575} } @keyframes mse-shell-idle-contour-pulse { 0%,20%,48%,100%{opacity:.92} 25%,31%{opacity:1} } @keyframes mse-shell-idle-contact-bloom { 0%,23%,100%{opacity:0;transform:scale(.6)} 25%{opacity:0.25;transform:scale(1);animation-timing-function:ease-out} 37%{opacity:0;transform:scale(1.42)} } @keyframes mse-shell-idle-word-pulse { 0%,17%,46%,100%{opacity:0.1075} 25%{opacity:0.25} 31%{opacity:0.18} } @media(prefers-reduced-motion:reduce){ .mse-core-idle .mse-core-drawing .mse-shell-relay-rotor,.mse-core-idle .mse-core-drawing .mse-shell-relay-upper,.mse-core-idle .mse-core-drawing .mse-shell-relay-lower,.mse-core-idle .mse-core-drawing .mse-shell-relay-glare,.mse-core-idle .mse-core-drawing .mse-shell-relay-contour,.mse-core-idle .mse-core-drawing .mse-shell-relay-bloom,.mse-core-idle .mse-core-drawing .mse-shell-relay-wordglow{animation:none} } .mse-core-idle .mse-core-drawing .mse-shell-relay-boost{opacity:0;animation:mse-shell-idle-boost-pulse 5.4s infinite} @keyframes mse-shell-idle-boost-pulse{0%,21%,100%{opacity:0}25%{opacity:0.23;animation-timing-function:ease-out}31%{opacity:0.105}39%{opacity:0}} @media(prefers-reduced-motion:reduce){.mse-core-idle .mse-core-drawing .mse-shell-relay-boost{animation:none}}.mse-core-idle .mse-core-drawing .mse-shell-relay-letters-flash{opacity:0;animation:mse-shell-idle-letter-flash 5.4s infinite} @keyframes mse-shell-idle-letter-flash{0%,21%,100%{opacity:0}25%{opacity:0.22;animation-timing-function:ease-out}31%{opacity:0.115}40%{opacity:0}} @media(prefers-reduced-motion:reduce){.mse-core-idle .mse-core-drawing .mse-shell-relay-letters-flash{animation:none}}";
  var shellCoreStill = "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"40\" height=\"40\" viewBox=\"-16 -16 272 272\" aria-hidden=\"true\" focusable=\"false\"><g fill=\"none\" stroke=\"#fff\" stroke-linecap=\"round\" stroke-width=\"4.2\" opacity=\".92\"><path d=\"M27 86 V61 Q27 32 56 32 H184 Q213 32 213 61 V86\" /><path d=\"M213 154 V179 Q213 208 184 208 H56 Q27 208 27 179 V154\" /></g><path d=\"M41.5 141.5V98.5L62.5 120 83.5 98.5V141.5 M137.5 98.5H105.5L96.5 107.5V113.5L105.5 120H128.5L137.5 129V133L129 141.5H96.5 M151 98.5H198.5 M151 98.5V141.5H198.5 M151 120H190\" fill=\"none\" stroke=\"#fff\" stroke-width=\"8.5\" stroke-linecap=\"square\" stroke-linejoin=\"bevel\" opacity=\".98\" /></svg>";

  var TYPE_INFO = {
    multichoice: { label: 'one answer', kind: 'choice' },
    multichoiceset: { label: 'several answers', kind: 'choice' },
    truefalse: { label: 'true/false', kind: 'choice' },
    shortanswer: { label: 'short answer', kind: 'text' },
    numerical: { label: 'number', kind: 'text' },
    match: { label: 'matching', kind: 'select' },
    matching: { label: 'matching', kind: 'select' },
    gapselect: { label: 'choose from a list', kind: 'select' },
    multianswer: { label: 'nested questions', kind: 'select' },
    gapfill: { label: 'gaps', kind: 'text' },
    coderunner: { label: 'code', kind: 'text' },
    essay: { label: 'essay', kind: 'text' },
    calculated: { label: 'calculated', kind: 'text' },
    calculatedsimple: { label: 'calculated', kind: 'text' },
    calculatedmulti: { label: 'calculated', kind: 'choice' },
    ddwtos: { label: 'drag into text', kind: 'ddwtos' }
  };

  var UNSUPPORTED = {
    ddimageortext: 'drag onto an image',
    ddmarker: 'markers on an image',
    dragdrop: 'drag and drop',
    ordering: 'ordering',
    description: 'description (not a question)'
  };

  var NATIVE_QUESTION_TYPES = {
    ddwtos: 'Drag words into the text',
    ddimageortext: 'Drag onto the image',
    ddmarker: 'Place markers on the image',
    dragdrop: 'Drag and drop',
    ordering: 'Reorder the items'
  };


  var LAYER_1_TYPES = [
    'multichoice',
    'truefalse',
    'shortanswer',
    'numerical',
    'essay',
    'matching',
    'match',
    'multianswer',
    'ddwtos',
    'ddmarker',
    'ddimageortext',
    'dragdrop',
    'calculated',
    'calculatedmulti',
    'calculatedsimple',
    'multichoiceset',
    'gapselect',
    'gapfill'
  ];

  function boot() {
    var win = window;
    var doc = document;
    if (win.__mse) return;

    var ls = {
      get: function (k, d) { try { var v = win.localStorage.getItem(k); return v === null ? d : v; } catch (e) { return d; } },
      set: function (k, v) { try { win.localStorage.setItem(k, v); return true; } catch (e) { return false; } }
    };
    function el(tag, cls, text) {
      var n = doc.createElement(tag);
      if (cls) n.className = cls;
      if (text != null) n.textContent = text;
      return n;
    }
    function displayStatus(text) {
      return String(text == null ? '' : text).replace(/[\u2013\u2014]/g, '-');
    }

    var GATEWAY_UNCONFIGURED = 'Gateway not configured. Open settings';

    function isGatewayUnconfigured(text) {
      return /^gateway not configured(?:[ .\-\u2013\u2014]+open settings)?$/i.test(String(text || '').trim()) ||
        /^AI gateway is not set$/i.test(String(text || '').trim());
    }

    function gatewayStatusRow(text, tone, code, action) {
      var row = el(action ? 'button' : 'div', 'row mse-gateway-status' + (action ? ' press' : ''));
      row.setAttribute('data-mse', code);
      if (action) {
        row.type = 'button';
        row.addEventListener('click', function () { flash(row); action(); });
      } else {
        row.setAttribute('role', 'status');
      }
      var dot = el('span', 'dot ' + tone);
      dot.setAttribute('aria-hidden', 'true');
      row.appendChild(dot);
      row.appendChild(el('span', 'txt', displayStatus(text)));
      return row;
    }

    function gatewaySettingsRow() {
      return gatewayStatusRow(GATEWAY_UNCONFIGURED, 'warn', 'gateway-unconfigured', function () {
        state.route = 'gateway';
        render();
      });
    }

    function smallIcon(path, name, title) {
      var svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('class', 'mse-small-icon');
      svg.setAttribute('data-mse-icon', name);
      svg.setAttribute('width', '16');
      svg.setAttribute('height', '16');
      svg.setAttribute('viewBox', '0 0 16 16');
      svg.setAttribute('fill', 'none');
      svg.setAttribute('stroke', 'currentColor');
      svg.setAttribute('stroke-width', '1.5');
      svg.setAttribute('stroke-linecap', 'round');
      svg.setAttribute('stroke-linejoin', 'round');
      svg.setAttribute('aria-hidden', 'true');
      svg.setAttribute('focusable', 'false');
      if (title) {
        var titleNode = doc.createElementNS('http://www.w3.org/2000/svg', 'title');
        titleNode.textContent = title;
        svg.appendChild(titleNode);
      }
      var p = doc.createElementNS('http://www.w3.org/2000/svg', 'path');
      p.setAttribute('d', path);
      svg.appendChild(p);
      return svg;
    }
    function norm(s) {
      return String(s == null ? '' : s).replace(/\s+/g, ' ').trim().toLowerCase()
        .replace(/^(\([a-z\u0430-\u044f0-9]{1,2}\)|[a-z\u0430-\u044f0-9]{1,2}[\.\)\:])\s+/i, '')
        .replace(/[.,;:!?'"«»()]/g, '')
        .trim();
    }
    function cleanAnsVal(val) {
      var s = String(val == null ? '' : val).trim();
      if (s.indexOf('->') >= 0 || s.indexOf('→') >= 0) {
        s = s.split(/->|→/).pop().trim();
      } else if (s.indexOf(':') >= 0 && !/^\d+:\d+$/.test(s)) {
        s = s.split(':').slice(1).join(':').trim();
      }
      s = s.replace(/^(item|question|subquestion|\u0432\u043e\u043f\u0440\u043e\u0441|\u044d\u043b\u0435\u043c\u0435\u043d\u0442)\s*\d+[\.\:\-]?\s*/i, '');
      s = s.replace(/^\d+[\.\)\:]\s+/, '').trim();
      return s;
    }
    function isCorruptedOption(opt) {
      if (!opt || typeof opt !== 'string') return true;
      var t = opt.trim();
      if (t.length < 2 && !/^\d$/.test(t)) return true;
      if (/^(iesiaais|iisesiaa|undefined|null|\[object Object\])$/i.test(t)) return true;
      return false;
    }
    function sanitizeOptions(opts, questionText) {
      if (!Array.isArray(opts) || !opts.length) return [];
      var cleaned = opts.map(function (o) {
        return typeof o === 'string' ? o.trim() : (o && (o.text || o.label) ? String(o.text || o.label).trim() : '');
      }).filter(function (t) {
        return !isCorruptedOption(t);
      });

      var unique = {};
      cleaned.forEach(function (x) { unique[x] = true; });
      var uniqueCount = Object.keys(unique).length;
      var isCorrupted = (opts.length >= 2 && uniqueCount < 2) || (cleaned.length === 0 && opts.length > 0);

      if (isCorrupted) {
        logAdd('agent', false, 'fallback: option set corrupted, sending raw text', {
          originalCount: opts.length,
          cleanedCount: cleaned.length,
          sample: opts.slice(0, 3).join('; ')
        });
        return [];
      }
      return cleaned;
    }
    function applySelectOption(selectNode, optionNode) {
      if (!selectNode || !optionNode) return;
      Array.prototype.forEach.call(selectNode.options, function (o) {
        o.selected = false;
        o.removeAttribute('selected');
      });
      optionNode.selected = true;
      optionNode.setAttribute('selected', 'selected');
      selectNode.value = optionNode.value;
      if (typeof optionNode.index === 'number') {
        selectNode.selectedIndex = optionNode.index;
      }
      selectNode.dispatchEvent(new win.Event('input', { bubbles: true }));
      selectNode.dispatchEvent(new win.Event('change', { bubbles: true }));
    }


    var log = [];
    try { log = JSON.parse(ls.get(CONFIG.logKey, '[]')) || []; } catch (e) { log = []; }
    function logAdd(kind, ok, text, extra) {
      var line = { t: Date.now(), kind: kind, ok: ok, text: String(text || '') };
      if (extra && extra.ms != null) line.ms = extra.ms;
      if (extra && extra.diag) line.diag = String(extra.diag);
      if (extra && extra.url) line.url = String(extra.url);
      if (extra && extra.attempt) line.attempt = Number(extra.attempt);
      if (extra && extra.transport) line.transport = String(extra.transport);
      log.push(line);
      if (log.length > 120) log.splice(0, log.length - 120);
      ls.set(CONFIG.logKey, JSON.stringify(log));
      if (pop && state.route === 'net') render();
      updateDot();
      return line;
    }
    function logLast(kind) {
      for (var i = log.length - 1; i >= 0; i--) if (!kind || log[i].kind === kind) return log[i];
      return null;
    }
    function ago(ts) {
      var s = Math.round((Date.now() - ts) / 1000);
      if (s < 60) return s + ' s';
      if (s < 3600) return Math.round(s / 60) + ' min';
      return Math.round(s / 3600) + ' h';
    }








    function idFromValue(v) {
      if (v === null || v === undefined) return null;
      var s = String(v).trim();
      if (!/^\d{1,12}$/.test(s)) return null;
      if (s === '0') return null;
      return s;
    }
    function learnedKey() { return 'mse.id.' + String(win.location.host); }
    function learnId(id, name) {
      if (id) ls.set(learnedKey(), String(id));
      if (name) ls.set(learnedKey() + '.name', String(name));
    }

    function identity() {
      var out = { id: null, idSource: null, name: null, nameSource: null, site: null };
      var cfg = null;
      try { cfg = win.M && win.M.cfg; } catch (e) { cfg = null; }
      if (cfg) {
        if (cfg.siteId) out.site = String(cfg.siteId);
      }

      var candidates = [];
      if (cfg) {
        candidates.push([idFromValue(cfg.userid), 'M.cfg.userid']);
        candidates.push([idFromValue(cfg.userId), 'M.cfg.userId']);
        candidates.push([idFromValue(cfg.user && cfg.user.id), 'M.cfg.user.id']);
      }

      ['html', 'body'].forEach(function (sel) {
        var node = doc.querySelector(sel);
        if (!node) return;
        candidates.push([idFromValue(node.getAttribute('data-userid')), sel + '@data-userid']);
        candidates.push([idFromValue(node.getAttribute('data-user-id')), sel + '@data-user-id']);
      });
      var anyData = doc.querySelector('[data-userid], [data-user-id]');
      if (anyData) {
        candidates.push([idFromValue(anyData.getAttribute('data-userid')), 'data-userid']);
        candidates.push([idFromValue(anyData.getAttribute('data-user-id')), 'data-user-id']);
      }

      var links = doc.querySelectorAll('a[href*="profile.php"], a[href*="user/view.php"], a[href*="/user/profile"], a[href*="user/index.php?id="]');
      for (var i = 0; i < links.length && i < 12; i++) {
        var href = links[i].getAttribute('href') || '';
        var m = /[?&](?:id|userid)=(\d+)/.exec(href) || /\/user\/(?:profile|view)\/(\d+)/.exec(href);
        if (m) { candidates.push([idFromValue(m[1]), 'profile link']); break; }
      }

      var hidden = doc.querySelector('input[name="userid"], input[name="user_id"], input[name="id"][type="hidden"]');
      if (hidden) {
        var ctx = String(hidden.form && hidden.form.getAttribute('action') || '');
        if (/user|profile|message|course/.test(ctx) || hidden.name !== 'id') candidates.push([idFromValue(hidden.value), 'hidden field']);
      }

      candidates.push([idFromValue(ls.get(learnedKey(), null)), 'remembered from /my/']);

      for (var c = 0; c < candidates.length; c++) {
        if (candidates[c][0]) { out.id = candidates[c][0]; out.idSource = candidates[c][1]; break; }
      }


      var nameSel = [
        '.usertext', '[data-region="user-menu"] .usertext', '.userbutton .usertext', '#nav-user-menu .usertext',
        '[data-region="user-menu"] .fw-bold', '.usermenu .usertext', 'a.dropdown-toggle .usertext'
      ];
      for (var n = 0; n < nameSel.length && !out.name; n++) {
        var node = doc.querySelector(nameSel[n]);
        var t = node ? String(node.textContent || '').replace(/\s+/g, ' ').trim() : '';
        if (t && t.length > 1 && t.length < 120) { out.name = t; out.nameSource = 'user menu'; }
      }
      if (!out.name) {
        var pic = doc.querySelector('img.userpicture, img.avatar, img[src*="/user/icon"], img[src*="u/"]');
        var alt = pic && String(pic.getAttribute('alt') || pic.getAttribute('title') || '').replace(/^picture of\s*/i, '').trim();
        if (alt && alt.length > 1 && alt.length < 120) { out.name = alt; out.nameSource = 'avatar'; }
      }
      if (!out.name) {
        var kept = ls.get(learnedKey() + '.name', null);
        if (kept) { out.name = kept; out.nameSource = 'remembered'; }
      }
      var br = win.MSEBridge;
      var bMeta = br && br.meta && br.meta();
      if (!out.id && bMeta && (bMeta.moodleId || bMeta.id)) {
        out.id = idFromValue(bMeta.moodleId || bMeta.id);
        out.idSource = 'bridge';
      }
      if (!out.name && bMeta && bMeta.name) {
        out.name = String(bMeta.name).trim();
        out.nameSource = 'bridge';
      }
      if (!out.site && bMeta && bMeta.site) {
        out.site = String(bMeta.site).trim();
      }
      if (out.id) learnId(out.id, out.name);
      return out;
    }

    function debugAuxFetch(url, options) {
      var fetchFn = win.fetch || (typeof fetch === 'function' ? fetch : null);
      if (!fetchFn) return Promise.reject(new Error('fetch not available'));
      var began = Date.now();
      return fetchFn(url, options).then(function (response) {
        debugTraffic({ kind:'resource', status:response.status, ms:Date.now()-began }); return response;
      }, function (error) { debugTraffic({ kind:'resource', ms:Date.now()-began }); throw error; });
    }










    function readIdFromHtml(text) {
      var html = String(text || '');
      var m = /M\.cfg\s*=\s*(\{[\s\S]{0,4000}?\})\s*;/.exec(html);
      if (m) {
        var cfg = null;
        try { cfg = JSON.parse(m[1]); } catch (e) { cfg = null; }
        if (cfg) {
          var fromCfg = idFromValue(cfg.userid) || idFromValue(cfg.userId) || idFromValue(cfg.user && cfg.user.id);
          if (fromCfg) return fromCfg;
        } else {
          var loose = /"userid"\s*:\s*"?(\d{1,12})/.exec(m[1]);
          if (loose) return loose[1];
        }
      }
      var userBlock = /"user"\s*:\s*\{[^{}]{0,400}"id"\s*:\s*"?(\d{1,12})/.exec(html);
      if (userBlock) return userBlock[1];
      var profile = /(?:user\/profile|user\/view)\.php\?(?:[^"'\s]*?&)?id=(\d{1,12})/.exec(html)
        || /\/user\/(?:profile|view)\/(\d{1,12})/.exec(html);
      if (profile) return profile[1];
      var dataAttr = /data-user-?id=["'](\d{1,12})/.exec(html);
      if (dataAttr) return dataAttr[1];
      var last = /\buserid\s*[:=]\s*"?[\"']?(\d{1,12})(?!\d)/.exec(html);
      return last ? last[1] : null;
    }


    function readNameFromHtml(text) {
      var html = String(text || '');
      var m = /class="[^"]*\busertext\b[^"]*"[^>]*>([^<]{2,120})</.exec(html);
      if (m) return m[1].replace(/\s+/g, ' ').trim();
      var alt = /<img[^>]+class="[^"]*userpicture[^"]*"[^>]*alt="([^"]{2,120})"/.exec(html);
      if (alt) return alt[1].replace(/^picture of\s*/i, '').trim();
      var title = /<a[^>]+href="[^"]*user\/profile\.php[^"]*"[^>]*>([^<]{2,120})</.exec(html);
      if (title) return title[1].replace(/\s+/g, ' ').trim();
      return null;
    }

    function learnFromCabinet() {
      var started = Date.now();
      return debugAuxFetch('/my/', { method: 'GET', credentials: 'same-origin', headers: { accept: 'text/html' } })
        .then(function (r) { return r.text(); })
        .then(function (html) {
          var id = readIdFromHtml(html);
          var name = readNameFromHtml(html);
          if (!id) {
            logAdd('gateway', false, 'no id on /my/ either', { ms: Date.now() - started });
            return { ok: false, message: 'no id on /my/ either' };
          }
          learnId(id, name, null);
          logAdd('gateway', true, 'id taken from /my/: ' + id, { ms: Date.now() - started });
          return { ok: true, id: id, name: name };
        }, function (e) {
          logAdd('gateway', false, '/my/ page did not open: ' + ((e && e.message) || 'network'), { ms: Date.now() - started });
          return { ok: false, message: '/my/ page did not open' };
        });
    }


    var LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L'];











    function questionIdentity(textOrQ, options, images) {
      var text = '';
      var opts = [];
      var imgs = [];

      if (textOrQ && typeof textOrQ === 'object') {
        text = textOrQ.text || '';
        opts = textOrQ.options || (textOrQ.answers ? textOrQ.answers.map(function (a) {
          return (a.text || '') + (a.imgSrc ? '::' + a.imgSrc : '');
        }) : []);
        imgs = textOrQ.images || textOrQ.image || [];
      } else {
        text = String(textOrQ || '');
        if (Array.isArray(options)) opts = options;
        if (Array.isArray(images)) imgs = images;
      }

      var normText = text.trim().toLowerCase().replace(/[\s:.,!?*+\/-]/g, '');
      var normOpts = opts.map(function (o) {
        var str = (typeof o === 'string') ? o : (o && (o.text || o.label || o.data || o.src) || '');
        return String(str || '').trim().toLowerCase().replace(/[\s:.,!?*+\/-]/g, '');
      }).sort().join('|');

      var normImgs = imgs.map(function (im) {
        var src = (typeof im === 'string') ? im : (im && (im.src || im.data || im.url || im.alt) || '');
        return String(src || '').trim().slice(0, 200);
      }).join('|');

      var payload = normText;
      if (normOpts || normImgs) {
        payload += '#' + normOpts + '#' + normImgs;
      }

      var n = 7;
      for (var i = 0; i < payload.length; i++) {
        var c = payload.charCodeAt(i);
        n = (n + (c << 5) - c) | 0;
      }
      return Math.abs(n | 0);
    }
    function textOf(node, delimiter) {
      if (!node) return '';
      var sep = typeof delimiter === 'string' ? delimiter : ' ';
      var pieces = [];

      function walk(n) {
        if (!n) return;
        if (n.nodeType === 3) {
          var val = String(n.nodeValue || '').replace(/\s+/g, ' ').trim();
          if (val) pieces.push(val);
          return;
        }
        if (n.nodeType === 1) {
          var tag = String(n.tagName || '').toLowerCase();
          if (tag === 'script' || tag === 'style') return;
          if (n.classList && (
            (n.classList.contains && n.classList.contains('accesshide')) ||
            (n.classList.contains && n.classList.contains('visually-hidden')) ||
            (n.classList.contains && n.classList.contains('MathJax_Preview')) ||
            (n.classList.contains && n.classList.contains('katex-html'))
          )) return;

          if (tag === 'br' || tag === 'hr') {
            if (pieces.length && pieces[pieces.length - 1] !== sep) pieces.push(sep);
            return;
          }

          var isBlock = /^(div|p|tr|td|th|li|dd|dt|blockquote|h[1-6]|table|section|article)$/.test(tag);
          if (isBlock && pieces.length && pieces[pieces.length - 1] !== sep) {
            pieces.push(sep);
          }

          if (n.firstChild) {
            for (var child = n.firstChild; child; child = child.nextSibling) {
              walk(child);
              if (child.nodeType === 1 && pieces.length && pieces[pieces.length - 1] !== sep && child.nextSibling) {
                pieces.push(sep);
              }
            }
          } else if (n.childNodes && n.childNodes.length) {
            for (var i = 0; i < n.childNodes.length; i++) {
              walk(n.childNodes[i]);
              if (n.childNodes[i].nodeType === 1 && pieces.length && pieces[pieces.length - 1] !== sep && i + 1 < n.childNodes.length) {
                pieces.push(sep);
              }
            }
          } else if (n.children && n.children.length) {
            for (var j = 0; j < n.children.length; j++) {
              walk(n.children[j]);
              if (pieces.length && pieces[pieces.length - 1] !== sep && j + 1 < n.children.length) {
                pieces.push(sep);
              }
            }
          }

          if (isBlock && pieces.length && pieces[pieces.length - 1] !== sep) {
            pieces.push(sep);
          }
        }
      }

      if (node.firstChild || (node.childNodes && node.childNodes.length) || (node.children && node.children.length)) {
        walk(node);
        var res = pieces.join('').replace(/\s+/g, ' ').trim();
        if (sep.trim() && res.endsWith(sep.trim())) res = res.slice(0, -sep.trim().length).trim();
        if (res) return res;
      }
      return String(node.innerText || node.textContent || '').replace(/\s+/g, ' ').trim();
    }

    function scopedId(block, id) {
      if (!id || !block) return null;
      var node = doc.getElementById(id);
      if (node && block.contains(node)) return node;
      var candidates = block.querySelectorAll('[id]');
      for (var i = 0; i < candidates.length; i++) {
        if (candidates[i].id === id) return candidates[i];
      }
      return null;
    }
    function scopedLabel(node, block) {
      if (!node || !block) return null;
      var labels = node.labels || [];
      for (var i = 0; i < labels.length; i++) {
        if (block.contains(labels[i])) return labels[i];
      }
      var closest = node.closest && node.closest('label');
      return closest && block.contains(closest) ? closest : null;
    }
    function nativeWidget(node) {
      return !!(node && node.closest && node.closest('[role="combobox"]:not(select), [role="listbox"]:not(select), .editor_atto, .editor_tiny, .tox, .tox-tinymce, .mce-container, .ace_editor, .CodeMirror'));
    }
    function manualControlStatus(node, block, styles) {
      if (!node || !block || !block.contains(node) || !node.isConnected) return { available: false, reason: 'detached' };
      if (node.type === 'hidden' || !nativeVisible({ node: block }, node, styles)) return { available: false, reason: 'hidden' };
      if (nativeWidget(node)) return { available: false, reason: 'native-widget' };
      if (nativeDisabled(node)) return { available: false, reason: 'disabled' };
      if (node.readOnly) return { available: false, reason: 'readonly' };
      return { available: true, reason: null };
    }
    function answerText(input, block) {
      var node = null;
      var byRef = input.getAttribute('aria-labelledby');
      if (byRef) {
        byRef.split(/\s+/).forEach(function (id) {
          if (node || !id) return;
          var n = scopedId(block, id);
          if (n) node = n;
        });
      }
      if (!node) node = scopedLabel(input, block);
      if (!node) {
        var holder = input.closest('.r0, .r1, [data-region="answer"], .form-check, .answer > div, tr') || input.parentNode;
        node = holder && (holder.querySelector('[data-region="answer-label"], label') || holder);
      }
      if (!node) return String(input.getAttribute('value') || '');
      var flex = node.querySelector('.flex-fill');
      if (flex) return textOf(flex);
      var copy = node.cloneNode(true);
      Array.prototype.forEach.call(copy.querySelectorAll('.answernumber, .accesshide'), function (x) {
        if (x.parentNode) x.parentNode.removeChild(x);
      });
      var txt = textOf(copy);
      if (!txt) {
        var img = copy.querySelector('img');
        if (img) txt = img.getAttribute('alt') || img.getAttribute('title') || '';
      }
      return txt || String(input.getAttribute('value') || '');
    }
    function typeOf(block) {
      var cls = String(block.className || '').split(/\s+/);
      function known(t) {
        return t === 'randomsamatch' || Object.prototype.hasOwnProperty.call(TYPE_INFO, t) || Object.prototype.hasOwnProperty.call(UNSUPPORTED, t);
      }
      var explicit = String(block.getAttribute('data-qtype') || block.getAttribute('data-question-type') || '').toLowerCase().trim();
      if (known(explicit)) return explicit;
      for (var i = 0; i < cls.length; i++) {
        var type = cls[i].toLowerCase();
        if (known(type)) return type;
        if (type.indexOf('qtype_') === 0 && known(type.slice(6))) return type.slice(6);
      }
      if (/^[a-z][a-z0-9_]{0,50}$/.test(explicit)) return explicit;
      var stateClass = /^(que|question|complete|incomplete|notyetanswered|notanswered|answersaved|answercomplete|correct|incorrect|partiallycorrect|requiresgrading|graded|answered|unanswered|readonly|review|deferredfeedback|manualgraded|invalid|flagged|notflagged|notchanged|ungraded|ungradedpartial)$/;
      for (var j = 0; j < cls.length; j++) {
        var candidate = cls[j].toLowerCase();
        if (candidate && !stateClass.test(candidate) && /^[a-z][a-z0-9_]{0,50}$/.test(candidate)) return candidate.indexOf('qtype_') === 0 ? candidate.slice(6) : candidate;
      }
      return 'unknown';
    }
    function qidOf(block) {
      var post = block.querySelector('input.questionflagpostdata');
      if (post) {
        var v = String(post.getAttribute('value') || '');
        var m = /(?:^|&)qid=(\d+)/.exec(v);
        if (m) return m[1];
      }
      var m2 = /^question-(\d+)-/.exec(block.id || '');
      if (m2) return m2[1];
      var m3 = /(?:^|-)(?:q|question-?)(\d+)(?:-|$)/i.exec(block.id || '');
      return m3 ? m3[1] : null;
    }

    function isPlaceholderOption(opt) {
      if (!opt) return true;
      var val = String(opt.value != null ? opt.value : '').trim();
      var txt = String(opt.textContent || opt.text || '').trim().toLowerCase();
      if (val === '' || val === '-1') return true;
      if (/^(\u0432\u044b\u0431\u0435\u0440\u0438\u0442\u0435|\u0432\u044b\u0431\u0440\u0430\u0442\u044c|choose|select|\-\-|\u043d\u0435 \u0432\u044b\u0431\u0440\u0430\u043d\u043e|no selection|\u043e\u0442\u0432\u0435\u0442\u0438\u0442\u044c|none)\b/i.test(txt)) return true;
      if (val === '0' && (/^(\u0432\u044b\u0431\u0435\u0440\u0438\u0442\u0435|\u0432\u044b\u0431\u0440\u0430\u0442\u044c|choose|select|\-\-|\u043d\u0435 \u0432\u044b\u0431\u0440\u0430\u043d\u043e|no selection|\u043e\u0442\u0432\u0435\u0442\u0438\u0442\u044c|none)/i.test(txt) || /^[\.\-\s]+$/.test(txt) || !txt)) return true;
      return false;
    }

    function extractControlLabel(node, block) {
      var labelText = '';
      var tr = node.closest ? node.closest('tr, .subquestion, .form-group, .row, li') : null;
      if (tr) {
        var candidates = tr.querySelectorAll('.text, [id*="itemtext"], [id*="_sub"], td:not(.control), th');
        for (var ci = 0; ci < candidates.length; ci++) {
          var cand = candidates[ci];
          if (!cand.contains(node) && !cand.querySelector('input, select, textarea, [contenteditable], [role=combobox]')) {
            var clone = cand.cloneNode(true);
            Array.prototype.forEach.call(clone.querySelectorAll('.accesshide, .visually-hidden'), function (x) {
              if (x.parentNode) x.parentNode.removeChild(x);
            });
            var t = textOf(clone);
            if (t && !/^(answer|\u043e\u0442\u0432\u0435\u0442|\u0432\u043e\u043f\u0440\u043e\u0441|question)\s*\d+/i.test(t)) {
              labelText = t;
              break;
            }
            if (!labelText) {
              var img = cand.querySelector('img');
              if (img) {
                labelText = img.getAttribute('alt') || img.getAttribute('title') || img.src || '';
                if (labelText) break;
              }
            }
          }
        }
        if (!labelText) {
          var cell = node.closest('td, th, .control');
          if (cell && cell.previousElementSibling) {
            var clonePrev = cell.previousElementSibling.cloneNode(true);
            Array.prototype.forEach.call(clonePrev.querySelectorAll('.accesshide, .visually-hidden'), function (x) {
              if (x.parentNode) x.parentNode.removeChild(x);
            });
            var tPrev = textOf(clonePrev);
            if (tPrev && !/^(answer|\u043e\u0442\u0432\u0435\u0442|\u0432\u043e\u043f\u0440\u043e\u0441|question)\s*\d+/i.test(tPrev)) {
              labelText = tPrev;
            }
          }
        }
      }
      if (!labelText && node.getAttribute('aria-describedby')) {
        var descs = String(node.getAttribute('aria-describedby') || '').split(/\s+/);
        for (var di = 0; di < descs.length; di++) {
          var did = descs[di];
          if (!did || /_qtext$/i.test(did)) continue;
          var descEl = scopedId(block, did);
          if (descEl) {
            var cloneDesc = descEl.cloneNode(true);
            Array.prototype.forEach.call(cloneDesc.querySelectorAll('.accesshide, .visually-hidden'), function (x) {
              if (x.parentNode) x.parentNode.removeChild(x);
            });
            var tDesc = textOf(cloneDesc);
            if (tDesc && !/^(answer|\u043e\u0442\u0432\u0435\u0442|\u0432\u043e\u043f\u0440\u043e\u0441|question)\s*\d+/i.test(tDesc)) {
              labelText = tDesc;
              break;
            }
          }
        }
      }
      if (!labelText && node.getAttribute('aria-labelledby')) {
        var labelIds = String(node.getAttribute('aria-labelledby') || '').split(/\s+/);
        for (var li = 0; li < labelIds.length; li++) {
          var ref = scopedId(block, labelIds[li]);
          if (ref && !ref.contains(node)) {
            var refText = textOf(ref);
            if (refText) { labelText = refText; break; }
          }
        }
      }
      if (!labelText && node.getAttribute('aria-label')) labelText = String(node.getAttribute('aria-label'));
      if (!labelText) {
        var lbl = scopedLabel(node, block);
        if (lbl && !lbl.classList.contains('visually-hidden') && !lbl.classList.contains('accesshide')) {
          var tLbl = textOf(lbl);
          if (tLbl && !/^(answer|\u043e\u0442\u0432\u0435\u0442|\u0432\u043e\u043f\u0440\u043e\u0441|question)\s*\d+/i.test(tLbl)) {
            labelText = tLbl;
          }
        }
      }
      if (!labelText) {
        var td = node.closest ? node.closest('td') : null;
        if (td && td.parentNode) {
          var cellIdx = Array.prototype.indexOf.call(td.parentNode.children, td);
          if (cellIdx >= 0) {
            var table = td.closest('table');
            if (table) {
              var thRow = table.querySelector('thead tr, tr:first-child');
              if (thRow && thRow.children[cellIdx]) {
                var cloneTh = thRow.children[cellIdx].cloneNode(true);
                Array.prototype.forEach.call(cloneTh.querySelectorAll('.accesshide, .visually-hidden'), function (x) {
                  if (x.parentNode) x.parentNode.removeChild(x);
                });
                var tTh = textOf(cloneTh);
                if (tTh && !/^(answer|\u043e\u0442\u0432\u0435\u0442|\u0432\u043e\u043f\u0440\u043e\u0441|question)\s*\d+/i.test(tTh)) {
                  labelText = tTh;
                }
              }
            }
          }
        }
      }
      if (!labelText && node.name) {
        var nameMatch = /(?:item|sub|q|_)([a-zA-Z0-9_\-]+)$/.exec(node.name);
        if (nameMatch && !/^\d+$/.test(nameMatch[1])) {
          labelText = nameMatch[1].replace(/_/g, ' ');
        }
      }
      if (/^(answer|\u043e\u0442\u0432\u0435\u0442|\u0432\u043e\u043f\u0440\u043e\u0441|question)\s*\d+/i.test(labelText)) labelText = '';
      return labelText.trim();
    }

    function readQuestion(block) {
      var qtext = block.querySelector('.qtext') || block.querySelector('.formulation') || block;
      if (!qtext) return null;
      var clone = qtext.cloneNode(true);
      Array.prototype.forEach.call(clone.querySelectorAll('.accesshide, .MathJax_Preview, .katex-html'), function (x) {
        if (x.parentNode) x.parentNode.removeChild(x);
      });
      var text = textOf(clone);
      if (!text && clone.querySelector('img')) text = '[image question]';
      var type = typeOf(block);


      var qimgs = [];
      var bodyImgs = qtext.querySelectorAll('img');
      for (var bi = 0; bi < bodyImgs.length; bi++) {
        var bSrc = bodyImgs[bi].currentSrc || bodyImgs[bi].src || bodyImgs[bi].getAttribute('src') || '';
        if (bSrc) qimgs.push(bSrc);
      }

      var q = {
        node: block,
        text: text,
        type: type,
        label: (TYPE_INFO[type] || {}).label || null,
        kind: (TYPE_INFO[type] || {}).kind || null,
        supported: !!TYPE_INFO[type],
        unsupported: UNSUPPORTED[type] || null,
        images: qimgs,
        questionId: qidOf(block),
        answers: [],
        controls: []
      };


      var inputs = block.querySelectorAll('input[type=radio], input[type=checkbox]');
      for (var i = 0; i < inputs.length; i++) {
        var inp = inputs[i];
        if (String(inp.getAttribute('value')) === '-1') continue;
        if (inp.closest && inp.closest('.qtype_multichoice_clearchoice, .clearchoice')) continue;
        if (/_:flagged|_:sequencecheck|_:qaid|_:qubaid/.test(inp.name || '')) continue;

        var caption = answerText(inp, block);
        var holder = (inp.closest && inp.closest('.r0, .r1, [data-region="answer"], .form-check, fieldset, div[class*="answer"], table, label')) || inp.parentNode;
        var optImg = (holder && holder.querySelector('img')) || (inp.parentElement && inp.parentElement.querySelector('img'));
        var imgSrc = optImg ? (optImg.currentSrc || optImg.src || optImg.getAttribute('src') || '') : '';
        var imgAlt = optImg ? (optImg.getAttribute('alt') || optImg.getAttribute('title') || '') : '';

        if (!caption) {
          if (imgAlt) caption = imgAlt;
          else if (imgSrc) caption = '[image ' + (q.answers.length + 1) + ']';
          else if (inp.value && inp.value !== 'on') caption = String(inp.value);
        }
        if (/^(\u043e\u0447\u0438\u0441\u0442\u0438\u0442\u044c \u043c\u043e\u0439 \u0432\u044b\u0431\u043e\u0440|clear my choice)$/i.test(String(caption || '').trim())) continue;
        q.answers.push({ input: inp, kind: 'choice', text: caption, letter: LETTERS[q.answers.length] || '', imgSrc: imgSrc, checked: !!inp.checked, manual: manualControlStatus(inp, block) });
      }


      var dragHomes = block.querySelectorAll('.draggrouphomes .draghome, .draghome');
      var seenDrag = {};
      for (var dh = 0; dh < dragHomes.length; dh++) {
        var dNode = dragHomes[dh];
        if (dNode.classList.contains('dragplaceholder')) continue;
        var cloneD = dNode.cloneNode(true);
        Array.prototype.forEach.call(cloneD.querySelectorAll('.accesshide'), function (x) {
          if (x.parentNode) x.parentNode.removeChild(x);
        });
        var dCaption = textOf(cloneD);
        if (!dCaption) continue;
        var cMatch = /choice(\d+)/.exec(dNode.className || '');
        var choiceIdx = cMatch ? parseInt(cMatch[1], 10) : (q.answers.length + 1);
        var key = choiceIdx + ':' + dCaption;
        if (!seenDrag[key]) {
          seenDrag[key] = true;
          q.answers.push({ node: dNode, kind: 'drag', text: dCaption, choiceIndex: choiceIdx, letter: LETTERS[q.answers.length] || '' });
        }
      }


      var controlNodes = block.querySelectorAll('select, input[type=text], input[type=number], textarea, input.placeinput');
      for (var cn = 0; cn < controlNodes.length; cn++) {
        var node = controlNodes[cn];
        var tag = node.tagName.toLowerCase();
        var nodeType = String(node.getAttribute('type') || '').toLowerCase();
        if (/_:flagged|_:sequencecheck|_:qaid|_:qubaid/.test(node.name || '')) continue;
        if (tag === 'input' && nodeType === 'hidden' && !node.classList.contains('placeinput')) continue;

        var labelText = extractControlLabel(node, block);
        if (tag === 'select') {
          q.controls.push({ kind: 'select', node: node, label: labelText || null, multiple: !!node.multiple, manual: manualControlStatus(node, block) });
        } else if (tag === 'input' && node.classList.contains('placeinput')) {
          var pMatch = /place(\d+)/.exec(node.className || '') || /_p(\d+)/.exec(node.name || '');
          var pNo = pMatch ? parseInt(pMatch[1], 10) : (q.controls.filter(function (c) { return c.kind === 'place'; }).length + 1);
          q.controls.push({ kind: 'place', placeNo: pNo, node: node, manual: { available: false, reason: 'native-drag' } });
        } else {
          q.controls.push({ kind: tag === 'input' && nodeType === 'number' ? 'number' : 'text', node: node, label: labelText || null, manual: manualControlStatus(node, block) });
        }
      }


      var selectControls = q.controls.filter(function (c) { return c.kind === 'select'; });
      if (!q.answers.length && selectControls.length) {
        var seenSelectOpts = {};
        selectControls.forEach(function (ctrl, cIdx) {
          Array.prototype.forEach.call(ctrl.node.options, function (opt) {
            if (isPlaceholderOption(opt)) return;
            var optTxt = textOf(opt);
            if (optTxt && !seenSelectOpts[optTxt]) {
              seenSelectOpts[optTxt] = true;
              q.answers.push({
                kind: 'choice',
                text: optTxt,
                letter: LETTERS[q.answers.length] || String(q.answers.length + 1),
                selectIndex: cIdx
              });
            }
          });
        });
      }


      var qopts = q.answers.map(function (a) { return (a.text || '') + (a.imgSrc ? '::' + a.imgSrc : ''); });
      q.controls.filter(function (c) { return c.kind === 'select'; }).forEach(function (c) {
        Array.prototype.forEach.call(c.node.options, function (o) {
          if (!isPlaceholderOption(o)) {
            var ot = textOf(o);
            if (ot) qopts.push(ot);
          }
        });
      });
      q.identity = questionIdentity(text, qopts, qimgs);

      return q;
    }

    function readQuestions() {
      var out = [];
      var blocks = doc.querySelectorAll('.que');
      for (var i = 0; i < blocks.length; i++) {
        var q = readQuestion(blocks[i]);
        if (q) out.push(q);
      }
      return out;
    }

    function currentQuestion(all) {
      if (!all.length) return null;
      var mid = win.innerHeight / 2;
      var best = null, bestD = Infinity;
      all.forEach(function (q) {
        var r = q.node.getBoundingClientRect();
        if (r.bottom < 0 || r.top > win.innerHeight) return;
        var d = Math.abs((r.top + r.bottom) / 2 - mid);
        if (d < bestD) { bestD = d; best = q; }
      });
      return best || all[0];
    }




    function attemptMeta() {
      var meta = { host: String(win.location.host), courseId: null, quizId: null, attemptId: null, moodleId: null, missing: [] };
      var id = identity();
      meta.identity = { id: id.id, name: id.name, source: id.idSource };
      if (id.id) meta.moodleId = id.id;
      var bodyCls = (doc.body && doc.body.className) || '';
      var bodyId = (doc.body && doc.body.id) || '';
      var url = String(win.location.href);

      var m;
      if ((m = /[?&]attempt=(\d+)/.exec(url))) meta.attemptId = m[1];
      if (!meta.attemptId) {
        var hi = doc.querySelector('form#responseform input[name="attempt"], form input[name="attempt"]');
        if (hi && /^\d+$/.test(hi.value || '')) meta.attemptId = hi.value;
      }
      if (!meta.attemptId) {
        var form = doc.querySelector('form#responseform');
        var action = form && (form.getAttribute('action') || '');
        if ((m = /[?&]attempt=(\d+)/.exec(action || ''))) meta.attemptId = m[1];
      }

      if ((m = /[?&]cmid=(\d+)/.exec(url))) meta.quizId = m[1];
      if (!meta.quizId) {
        var link = doc.querySelector('a[href*="/mod/quiz/view.php?id="]');
        if (link) {
          var q = /[?&]id=(\d+)/.exec(link.getAttribute('href') || '');
          if (q) meta.quizId = q[1];
        }
      }
      if (!meta.quizId) {
        try { if (win.M && win.M.cfg && win.M.cfg.cmid != null) meta.quizId = String(win.M.cfg.cmid); } catch (e) {}
      }
      if (!meta.quizId && (m = /\bcmid-(\d+)\b/.exec(bodyCls))) meta.quizId = m[1];
      if (!meta.quizId && (m = /-(\d+)$/.exec(bodyId)) && /quiz/.test(bodyId)) meta.quizId = m[1];

      try { if (win.M && win.M.cfg && win.M.cfg.courseId != null) meta.courseId = String(win.M.cfg.courseId); } catch (e) {}
      if (!meta.courseId && (m = /\bcourse-(\d+)\b/.exec(bodyCls))) meta.courseId = m[1];
      if (!meta.courseId) {
        var cl = doc.querySelector('a[href*="/course/view.php?id="]');
        if (cl && (m = /[?&]id=(\d+)/.exec(cl.getAttribute('href') || ''))) meta.courseId = m[1];
      }

      ['courseId', 'quizId', 'attemptId', 'moodleId'].forEach(function (k) {
        if (!meta[k]) meta.missing.push(k);
      });
      return meta;
    }

    function pageContext() {
      var course = null;
      var quiz = null;
      var headings = [];

      try {
        headings = Array.prototype.map.call(doc.querySelectorAll('h1, h2, h3'), function (n) {
          return (n.textContent || '').trim();
        }).filter(Boolean).slice(0, 5);
      } catch (_) {}

      try {
        var cl = doc.querySelector('.breadcrumb a[href*="/course/view.php"], a[href*="/course/view.php"]');
        if (cl && cl.textContent) course = cl.textContent.trim();
        if (!course) {
          var header = doc.querySelector('.page-header-headings h1, .page-header-headings h2, .header-title');
          if (header && header.textContent) course = header.textContent.trim();
        }
        if (!course && doc.title) {
          var parts = doc.title.split(/[:|·•—–-]/).map(function (s) { return s.trim(); }).filter(Boolean);
          if (parts.length > 1) {
            course = parts[parts.length - 1];
          } else if (parts.length === 1) {
            course = parts[0];
          }
        }
      } catch (_) {}

      try {
        var ql = doc.querySelector('.breadcrumb a[href*="/mod/quiz/view.php"], a[href*="/mod/quiz/view.php"]');
        if (ql && ql.textContent) quiz = ql.textContent.trim();
        if (!quiz) {
          var qh = doc.querySelector('h1, h2');
          if (qh && qh.textContent && qh.textContent.trim() !== course) {
            quiz = qh.textContent.trim();
          }
        }
        if (!quiz && doc.title) {
          var tParts = doc.title.split(/[:|·•—–-]/).map(function (s) { return s.trim(); }).filter(Boolean);
          if (tParts.length > 1) {
            quiz = tParts[0];
          }
        }
      } catch (_) {}

      return {
        course: course || null,
        quiz: quiz || null,
        headings: headings
      };
    }

    function serviceUrl(q, meta) {
      var params = [
        'client=' + encodeURIComponent(CONFIG.client),
        'host=' + encodeURIComponent(meta.host),
        'courseId=' + encodeURIComponent(meta.courseId),
        'quizId=' + encodeURIComponent(meta.quizId),
        'attemptId=' + encodeURIComponent(meta.attemptId),
        'moodleId=' + encodeURIComponent(meta.moodleId),
        'questionIdentity=' + encodeURIComponent(q.identity),
        'questionType=' + encodeURIComponent(q.type)
      ];
      if (q.questionId) params.push('questionId=' + encodeURIComponent(q.questionId));
      return CONFIG.apiBase.replace(/\x2F$/, '') + '/v2/quiz/solution?' + params.join('&');
    }

    function fetchSolution(q, meta) {
      var started = Date.now();
      if (meta.missing.length) {
        var why = missingSentence(meta);
        logAdd('answers', false, why + ' - request not sent');
        return Promise.reject(new Error(why));
      }
      var url = serviceUrl(q, meta);
      var controller = typeof AbortController === 'function' ? new AbortController() : null;
      var timer = null;
      var timeoutPromise = new Promise(function (_, reject) {
        timer = win.setTimeout(function () {
          if (controller) try { controller.abort(); } catch (_) {}
          reject(new Error('\u0431\u0430\u0437\u0430 \u043d\u0435 \u043e\u0442\u0432\u0435\u0442\u0438\u043b\u0430'));
        }, 10000);
      });
      var fetchFn = win.fetch || (typeof fetch === 'function' ? fetch : null);
      if (!fetchFn) return Promise.reject(new Error('fetch not available'));

      var fetchPromise = fetchFn(url, {
        method: 'GET',
        headers: { accept: 'application/json' },
        signal: controller ? controller.signal : undefined
      }).then(function (r) {
        if (timer) { win.clearTimeout(timer); timer = null; }
        var ms = Date.now() - started;
        debugTraffic({ kind:'sync', status:r.status, ms:ms });
        if (r.status === 400) {
          return r.text().then(function (body) {
            logAdd('answers', false, 'database 400 · check page data', { ms: ms });
            throw new Error('answer database: 400 - ' + String(body || '').slice(0, 120));
          });
        }
        if (!r.ok) {
          logAdd('answers', false, 'answer database: ' + r.status, { ms: ms });
          throw new Error('answer database: ' + r.status);
        }
        return r.json().then(function (json) {
          logAdd('answers', true, 'answer database: ' + (Array.isArray(json) ? json.length : 0) + ' records', { ms: ms });
          return json;
        });
      }, function (e) {
        if (timer) { win.clearTimeout(timer); timer = null; }
        var isTimeout = e && (e.name === 'AbortError' || e.message === '\u0431\u0430\u0437\u0430 \u043d\u0435 \u043e\u0442\u0432\u0435\u0442\u0438\u043b\u0430');
        var errText = isTimeout ? '\u0431\u0430\u0437\u0430 \u043d\u0435 \u043e\u0442\u0432\u0435\u0442\u0438\u043b\u0430' : 'no connection to the answer database';
        debugTraffic({ kind:'sync', ms:Date.now()-started });
        logAdd('answers', false, isTimeout ? '\u0431\u0430\u0437\u0430 \u043d\u0435 \u043e\u0442\u0432\u0435\u0442\u0438\u043b\u0430' : ('database offline: ' + ((e && e.message) || 'network')), { ms: Date.now() - started });
        throw new Error(errText);
      });
      return Promise.race([fetchPromise, timeoutPromise]).catch(function (e) {
        if (timer) { win.clearTimeout(timer); timer = null; }
        var isTimeout = e && (e.name === 'AbortError' || e.message === '\u0431\u0430\u0437\u0430 \u043d\u0435 \u043e\u0442\u0432\u0435\u0442\u0438\u043b\u0430');
        if (isTimeout) throw new Error('\u0431\u0430\u0437\u0430 \u043d\u0435 \u043e\u0442\u0432\u0435\u0442\u0438\u043b\u0430');
        throw e;
      });
    }

    function nameOfParam(k) {
      return ({
        courseId: 'course',
        quizId: 'quiz',
        attemptId: 'attempt',
        moodleId: 'user id'
      })[k] || k;
    }

    function missingSentence(meta) {
      var names = meta.missing.map(nameOfParam).join(', ');
      return 'page data missing: ' + names;
    }

    function toRows(json) {
      var rows = [];
      var groups = Array.isArray(json) ? json : [json];
      groups.forEach(function (g) {
        if (!g || typeof g !== 'object') return;
        var pool = (g.suggestions || []).concat(g.submissions || []);
        pool.forEach(function (s) {
          if (!s || s.label == null) return;
          var label = String(s.label).trim();
          if (!label) return;
          var hit = rows.filter(function (r) { return r.label.toLowerCase() === label.toLowerCase(); })[0];
          var correctness = typeof s.correctness === 'number' ? s.correctness : 0;
          var count = typeof s.count === 'number' ? s.count : 0;
          var confidence = typeof s.confidence === 'number' ? s.confidence : null;
          if (!hit) rows.push({ label: label, correctness: correctness, count: count, confidence: confidence });
          else {
            hit.count = Math.max(hit.count, count);
            hit.correctness = Math.max(hit.correctness, correctness);
            if (confidence != null) hit.confidence = Math.max(hit.confidence || 0, confidence);
          }
        });
      });
      var total = rows.reduce(function (a, r) { return a + (r.count || 0); }, 0);
      rows.forEach(function (r) { r.share = total ? Math.round(((r.count || 0) / total) * 100) : null; });
      rows.sort(function (a, b) {
        if (b.correctness !== a.correctness) return b.correctness - a.correctness;
        return (b.count || 0) - (a.count || 0);
      });
      return rows;
    }


    var ANSWER_CACHE_KEY = 'mse.answers.cache';
    function getAnswerCache(identity) {
      if (!identity) return null;
      try {
        var raw = ls.get(ANSWER_CACHE_KEY, null);
        if (!raw) return null;
        var all = JSON.parse(raw);
        return all && all[identity] ? all[identity] : null;
      } catch (_) {
        return null;
      }
    }
    function saveAnswerCache(identity, data) {
      if (!identity || !data) return;
      try {
        var raw = ls.get(ANSWER_CACHE_KEY, null);
        var all = raw ? JSON.parse(raw) : {};
        all[identity] = { answer: data.answer, model: data.model || null, ts: Date.now() };
        var keys = Object.keys(all);
        if (keys.length > 100) delete all[keys[0]];
        ls.set(ANSWER_CACHE_KEY, JSON.stringify(all));
      } catch (_) {}
    }

    function applyAgentAnswer(rawAns, model, isCached, bestMatch) {
      var q = state.question;
      if (!q) return;

      if (!isCached && rawAns) {
        saveAnswerCache(q.identity, { answer: rawAns, model: model });
      }

      state.agent = { state: 'ok', answer: rawAns, model: model };
      state.agentUnmatched = null;

      var ansParts = [];
      if (Array.isArray(rawAns)) {
        ansParts = rawAns.map(function (x) { return String(x || '').trim(); }).filter(Boolean);
      } else if (typeof rawAns === 'string') {
        if (rawAns.indexOf('|') >= 0) ansParts = rawAns.split('|').map(function (x) { return x.trim(); }).filter(Boolean);
        else if (rawAns.indexOf('\n') >= 0) ansParts = rawAns.split(/\r?\n/).map(function (x) { return x.trim(); }).filter(Boolean);
        else ansParts = [rawAns.trim()];
      }
      if (ansParts.length === 1 && (q.type === 'multichoiceset' || (q.answers && q.answers.some(function (a) { return a.kind === 'choice' && a.input && a.input.type === 'checkbox'; })))) {
        var spl = ansParts[0].split(/\s*,\s*|\s*;\s*/).map(function (x) { return x.trim(); }).filter(Boolean);
        if (spl.length > 1) ansParts = spl;
      }

      state.agentPicks = ansParts;
      state.tappedPicks = state.tappedPicks || {};

      var interactive = q.controls.filter(function (c) { return c.kind === 'select' || c.kind === 'text' || c.kind === 'place'; });
      if (interactive.length > 1 && (ansParts.length === interactive.length || q.type === 'match' || q.type === 'matching')) {
        var matchingRows = [];
        interactive.forEach(function (ctrl, idx) {
          var promptLabel = ctrl.label || ('Item ' + (idx + 1));
          var ans = ansParts[idx] || '';
          var cleanAns = cleanAnsVal(ans);
          matchingRows.push({
            label: promptLabel + ': ' + cleanAns,
            val: cleanAns,
            prompt: promptLabel,
            fullAnswer: rawAns,
            controlIndex: idx,
            selectIndex: ctrl.kind === 'select' ? idx : null,
            correctness: 1,
            agent: true,
            agentPick: true
          });
        });
        state.rows = matchingRows;
        setBadge(ansParts.length);
        return;
      }

      var currentRows = (state.rows || []).slice();
      if (!currentRows.length && q.answers && q.answers.length) {
        currentRows = q.answers.map(function (answer) { return { label: answer.text, correctness: 0 }; });
      } else if (!currentRows.length && q.controls && q.controls.some(function (c) { return c.kind === 'select'; })) {
        var selects = q.controls.filter(function (c) { return c.kind === 'select'; });
        if (selects.length === 1) {
          Array.prototype.forEach.call(selects[0].node.options, function (o) {
            if (!isPlaceholderOption(o)) currentRows.push({ label: o.textContent.trim(), selectIndex: 0, correctness: 0 });
          });
        } else {
          selects.forEach(function (c, index) {
            var lbl = c.label || ('Item ' + (index + 1));
            currentRows.push({ label: lbl, prompt: lbl, selectIndex: index, correctness: 0 });
          });
        }
      }

      var unmatched = [];
      ansParts.forEach(function (part) {
        var pNorm = norm(part);
        var hit = currentRows.find(function (r) { return norm(r.label) === pNorm; });
        if (!hit) {
          var pTrim = String(part || '').trim();
          hit = currentRows.find(function (r, idx) {
            return (r.letter && r.letter.toLowerCase() === pTrim.toLowerCase()) || String(idx + 1) === pTrim;
          });
        }
        if (hit) {
          hit.agent = true;
          hit.agentPick = true;
          hit.fullAnswer = rawAns;
          hit.correctness = 2;
        } else {
          currentRows.unshift({ label: part, correctness: 0, count: 0, agent: true, agentPick: true });
          unmatched.push(part);

          var closest = null;
          if (bestMatch && bestMatch.option) {
            var bNorm = norm(bestMatch.option);
            closest = currentRows.find(function (r) {
              return norm(r.label) === bNorm || r.label.toLowerCase() === bestMatch.option.toLowerCase();
            });
          }
          if (!closest) {
            currentRows.forEach(function (r) {
              var rNorm = norm(r.label);
              if (!rNorm || !pNorm) return;
              if (rNorm.indexOf(pNorm) >= 0 || pNorm.indexOf(rNorm) >= 0) {
                closest = r;
              }
            });
          }
          if (closest) closest.closestMatch = true;
        }
      });

      if (unmatched.length) {
        state.agentUnmatched = unmatched.join(' | ');
      } else if (rawAns && !currentRows.some(function (r) { return r.agentPick; })) {
        state.agentUnmatched = String(rawAns);
        if (bestMatch && bestMatch.option) {
          var bNorm2 = norm(bestMatch.option);
          var closest2 = currentRows.find(function (r) {
            return norm(r.label) === bNorm2 || r.label.toLowerCase() === bestMatch.option.toLowerCase();
          });
          if (closest2) closest2.closestMatch = true;
        }
      }

      state.rows = currentRows;
      setBadge(ansParts.length || 1);
    }


    function setRichEditorText(editor, value, multiline) {
      var owner = editor.ownerDocument;
      var paragraph = owner.createElement('p');
      var lines = multiline ? String(value).split('\n') : [String(value)];
      lines.forEach(function (line, index) {
        if (index) paragraph.appendChild(owner.createElement('br'));
        paragraph.appendChild(owner.createTextNode(line));
      });
      if (typeof editor.replaceChildren === 'function') editor.replaceChildren(paragraph);
      else {
        while (editor.firstChild) editor.removeChild(editor.firstChild);
        editor.appendChild(paragraph);
      }
    }

    function applyAnswer(q, row) {
      var fullText = String(row.label != null ? row.label : '').trim();
      if (fullText === '') return {ok:false};


      var places = q.controls.filter(function (c) { return c.kind === 'place'; });
      if (!places.length) {
        var rawPlaces = q.node.querySelectorAll('input.placeinput');
        if (rawPlaces.length) {
          places = Array.prototype.map.call(rawPlaces, function (p, idx) {
            var m = /place(\d+)/.exec(p.className || '') || /_p(\d+)/.exec(p.name || '');
            return { kind: 'place', placeNo: m ? parseInt(m[1], 10) : (idx + 1), node: p };
          });
        }
      }

      var interactive = q.controls.filter(function (c) { return c.kind === 'select' || c.kind === 'text'; });


      if (interactive.length === 1 && interactive[0].kind === 'text' && !q.answers.length && !places.length) {
        var soloText = interactive[0];
        soloText.node.value = fullText;
        soloText.node.dispatchEvent(new win.Event('input', {bubbles:true}));
        soloText.node.dispatchEvent(new win.Event('change', {bubbles:true}));
        try {
          var pBox = soloText.node.closest('.answer, .formulation, label') || soloText.node.parentNode;
          var rEd = pBox && pBox.querySelector('[contenteditable="true"], .editor_atto_content');
          if (rEd) {
            setRichEditorText(rEd, fullText, true);
            rEd.dispatchEvent(new win.Event('input', {bubbles:true}));
          }
          if (soloText.node.tagName.toLowerCase() === 'textarea' && win.ace && typeof win.ace.edit === 'function') {
            var aId = soloText.node.id || (soloText.node.parentNode && soloText.node.parentNode.id);
            var aEd = aId ? win.ace.edit(aId) : null;
            if (aEd && aEd.setValue) aEd.setValue(fullText, 1);
          }
        } catch (_) {}
        return {ok:true, how:'text'};
      }

      var parts = fullText.split('|').map(function (x) { return x.trim(); }).filter(Boolean);
      if (row && row.fullAnswer) {
        var faStr = String(row.fullAnswer);
        var faArr = faStr.indexOf('|') >= 0 ? faStr.split('|') : (faStr.indexOf('\n') >= 0 ? faStr.split(/\r?\n/) : []);
        faArr = faArr.map(function (x) { return x.trim(); }).filter(Boolean);
        if (faArr.length > 1 && (interactive.length <= 1 || faArr.length === interactive.length)) {
          parts = faArr;
        }
      }
      if (!parts.length) return {ok:false};

      if (places.length) {
        if (parts.length !== places.length) return {ok:false};
        var dragHomes = q.answers.filter(function (a) { return a.kind === 'drag'; });
        if (!dragHomes.length) {
          var rawHomes = q.node.querySelectorAll('.draggrouphomes .draghome, .draghome');
          dragHomes = Array.prototype.filter.call(rawHomes, function (d) { return !d.classList.contains('dragplaceholder'); }).map(function (d, idx) {
            var m = /choice(\d+)/.exec(d.className || '');
            return { kind: 'drag', text: (d.textContent || '').trim(), choiceIndex: m ? parseInt(m[1], 10) : (idx + 1), node: d };
          });
        }
        var matched = parts.map(function (part) {
          var hit = dragHomes.find(function (d) { return norm(d.text) === norm(part); });
          if (!hit && /^\d+$/.test(part)) {
            var num = parseInt(part, 10);
            hit = dragHomes.find(function (d) { return d.choiceIndex === num; });
          }
          return hit || null;
        });
        if (matched.some(function (x) { return !x; })) return {ok:false};
        places.forEach(function (p, i) {
          var choiceVal = String(matched[i].choiceIndex);
          p.node.value = choiceVal;
          p.node.dispatchEvent(new win.Event('input', {bubbles:true}));
          p.node.dispatchEvent(new win.Event('change', {bubbles:true}));
          var placeNo = p.placeNo || (i + 1);
          var dropZone = q.node.querySelector('.place' + placeNo + '.drop') || p.node.closest('.place' + placeNo) || (p.node.parentNode && p.node.parentNode.classList && p.node.parentNode.classList.contains('drop') ? p.node.parentNode : null);
          if (dropZone) {
            dropZone.classList.add('active', 'filled');
            var existingText = dropZone.querySelector('.draghome');
            if (existingText) {
              existingText.textContent = matched[i].text;
            } else {
              var span = doc.createElement('span');
              span.className = 'draghome choice' + choiceVal + ' placed';
              span.textContent = matched[i].text;
              dropZone.appendChild(span);
            }
          }
        });
        return {ok:true, how:'ddwtos'};
      }


      var checks = q.answers.filter(function (a) { return a.kind === 'choice' && a.input && a.input.type === 'checkbox'; });
      if (checks.length && (!q.controls.length || q.type === 'multichoiceset' || q.type === 'multichoice')) {
        var chParts = parts;
        if (chParts.length === 1 && !checks.some(function (a) { return norm(a.text) === norm(chParts[0]); })) {
          var commaSplit = fullText.split(/\s*,\s*|\s*;\s*|\n+/).map(function (x) { return x.trim(); }).filter(Boolean);
          if (commaSplit.length > 1) chParts = commaSplit;
        }
        var chosen = [];
        chParts.forEach(function (part) {
          var cleanP = cleanAnsVal(part);
          var hit = checks.find(function (a) { return norm(a.text) === norm(cleanP); });
          if (!hit) {
            hit = checks.find(function (a, idx) {
              return (a.letter && a.letter.toLowerCase() === cleanP.toLowerCase()) || String(idx + 1) === cleanP;
            });
          }
          if (!hit) {
            hit = checks.find(function (a) {
              var an = norm(a.text);
              var pn = norm(cleanP);
              return an && pn && (an.indexOf(pn) >= 0 || pn.indexOf(an) >= 0);
            });
          }
          if (hit && chosen.indexOf(hit) < 0) {
            chosen.push(hit);
          }
        });
        if (!chosen.length || chosen.length < chParts.length) return {ok:false};

        if (state.tappedPicks && chParts.length === 1) {
          checks.forEach(function (a) {
            var hit = Object.keys(state.tappedPicks).some(function (k) {
              return state.tappedPicks[k] && (norm(k) === norm(a.text) || (a.letter && a.letter.toLowerCase() === k.toLowerCase()));
            });
            if (hit && chosen.indexOf(a) < 0) {
              chosen.push(a);
            }
          });
        }

        checks.forEach(function (a) {
          var shouldBeChecked = chosen.indexOf(a) >= 0;
          if (a.input.checked !== shouldBeChecked) {
            a.input.checked = shouldBeChecked;
            a.input.dispatchEvent(new win.Event('input', {bubbles:true}));
            a.input.dispatchEvent(new win.Event('change', {bubbles:true}));
          }
        });

        checks.forEach(function (a) {
          var shouldBeChecked = chosen.indexOf(a) >= 0;
          if (a.input.checked !== shouldBeChecked) {
            a.input.checked = shouldBeChecked;
          }
        });

        return {ok:true, how:'choice', checkedCount: chosen.length};
      }


      var radios = q.answers.filter(function (a) { return a.kind === 'choice' && a.input && a.input.type === 'radio'; });
      if (radios.length && (!q.controls.length || q.type === 'multichoice' || q.type === 'truefalse' || q.type === 'calculatedmulti')) {
        if (parts.length === 1) {
          var p0 = parts[0];
          var hits = radios.filter(function (a) { return norm(a.text) === norm(p0); });
          if (!hits.length) {
            var pTrim = String(p0 || '').trim();
            hits = radios.filter(function (a, idx) {
              return (a.letter && a.letter.toLowerCase() === pTrim.toLowerCase()) || String(idx + 1) === pTrim;
            });
          }
          if (!hits.length) {
            var TRUE_VALS = ['true', '\u0432\u0435\u0440\u043d\u043e', '\u043f\u0440\u0430\u0432\u0434\u0430', '\u0434\u0430', 't'];
            var FALSE_VALS = ['false', '\u043d\u0435\u0432\u0435\u0440\u043d\u043e', '\u043b\u043e\u0436\u044c', '\u043d\u0435\u0442', 'f'];
            var pLower = norm(p0);
            var isTrue = TRUE_VALS.indexOf(pLower) >= 0;
            var isFalse = FALSE_VALS.indexOf(pLower) >= 0;
            if (isTrue || isFalse) {
              hits = radios.filter(function (a) {
                var an = norm(a.text);
                return isTrue ? TRUE_VALS.indexOf(an) >= 0 : FALSE_VALS.indexOf(an) >= 0;
              });
            }
          }
          if (hits.length === 1) { if (!hits[0].input.checked) hits[0].input.click(); return {ok:true, how:'choice'}; }
        }
      }


      if (interactive.length > 1 && (interactive.length === parts.length || (q.type === 'match' || q.type === 'matching'))) {
        var planned = [];
        for (var idx = 0; idx < interactive.length; idx++) {
          var ctrl = interactive[idx];
          var val = parts[idx];
          var cleanVal = cleanAnsVal(val);
          if (ctrl.kind === 'select') {
            var opts = Array.prototype.filter.call(ctrl.node.options, function (o) {
              if (isPlaceholderOption(o)) return false;
              return norm(textOf(o)) === norm(cleanVal) || String(o.value) === cleanVal;
            });
            if (!opts.length && /^\d+$/.test(cleanVal)) {
              var nIdx = parseInt(cleanVal, 10);
              var validOpts = Array.prototype.filter.call(ctrl.node.options, function (o) { return !isPlaceholderOption(o); });
              if (nIdx >= 0 && nIdx < validOpts.length) {
                opts = [validOpts[nIdx]];
              }
            }
            if (!opts.length) {
              opts = Array.prototype.filter.call(ctrl.node.options, function (o) {
                if (isPlaceholderOption(o)) return false;
                var no = norm(textOf(o));
                var np = norm(cleanVal);
                return no && np && (no.indexOf(np) >= 0 || np.indexOf(no) >= 0);
              });
            }
            if (!opts.length && /^[a-z\u0430-\u044f]$/i.test(cleanVal.trim())) {
              var letCode = cleanVal.trim().toLowerCase().charCodeAt(0);
              var letIdx = -1;
              if (letCode >= 97 && letCode <= 122) letIdx = letCode - 97;
              else {
                var cyr = '\u0430\u0431\u0432\u0433\u0434\u0435\u0436\u0437\u0438\u0439\u043a\u043b\u043c\u043d\u043e\u043f\u0441\u0442\u0443\u0444\u0445\u0446\u0448\u0449\u044d\u044e\u044f';
                letIdx = cyr.indexOf(cleanVal.trim().toLowerCase());
              }
              var validOptsAlphabet = Array.prototype.filter.call(ctrl.node.options, function (o) { return !isPlaceholderOption(o); });
              if (letIdx >= 0 && letIdx < validOptsAlphabet.length) opts = [validOptsAlphabet[letIdx]];
            }
            if (opts.length < 1) return {ok:false};
            planned.push({ kind: 'select', node: ctrl.node, value: opts[0].value, option: opts[0] });
          } else if (ctrl.kind === 'text') {
            planned.push({ kind: 'text', node: ctrl.node, value: cleanVal });
          }
        }
        planned.forEach(function (act) {
          if (act.kind === 'select') {
            applySelectOption(act.node, act.option);
          } else if (act.kind === 'text') {
            act.node.value = act.value;
            act.node.dispatchEvent(new win.Event('input', {bubbles:true}));
            act.node.dispatchEvent(new win.Event('change', {bubbles:true}));
            try {
              var parentBox = act.node.closest('.answer, .formulation, label') || act.node.parentNode;
              var richEd = parentBox && parentBox.querySelector('[contenteditable="true"], .editor_atto_content');
              if (richEd) {
                setRichEditorText(richEd, act.value, false);
                richEd.dispatchEvent(new win.Event('input', {bubbles:true}));
              }
              if (act.node.tagName.toLowerCase() === 'textarea' && win.ace && typeof win.ace.edit === 'function') {
                var aceId = act.node.id || (act.node.parentNode && act.node.parentNode.id);
                var ed = aceId ? win.ace.edit(aceId) : null;
                if (ed && ed.setValue) ed.setValue(act.value, 1);
              }
            } catch (_) {}
          }
        });
        return {ok:true, how: (interactive.every(function (c) { return c.kind === 'select'; }) && (q.type === 'match' || q.type === 'matching')) ? 'multi' : (interactive.every(function (c) { return c.kind === 'select'; }) ? 'select' : (interactive.every(function (c) { return c.kind === 'text'; }) ? 'text' : 'multi'))};
      }


      var selects = q.controls.filter(function (c) { return c.kind === 'select'; });
      if (typeof row.selectIndex === 'number' && selects[row.selectIndex]) {
        var target = selects[row.selectIndex];
        var singleVal = cleanAnsVal(row.val != null ? row.val : parts[0] || '');
        var matches = Array.prototype.filter.call(target.node.options, function (o) {
          if (isPlaceholderOption(o)) return false;
          return norm(textOf(o)) === norm(singleVal) || String(o.value) === singleVal;
        });
        if (!matches.length && /^\d+$/.test(singleVal)) {
          var numIdx = parseInt(singleVal, 10);
          var validOptsSingle = Array.prototype.filter.call(target.node.options, function (o) { return !isPlaceholderOption(o); });
          if (numIdx >= 0 && numIdx < validOptsSingle.length) {
            matches = [validOptsSingle[numIdx]];
          }
        }
        if (!matches.length) {
          matches = Array.prototype.filter.call(target.node.options, function (o) {
            if (isPlaceholderOption(o)) return false;
            var no = norm(textOf(o));
            var np = norm(singleVal);
            return no && np && (no.indexOf(np) >= 0 || np.indexOf(no) >= 0);
          });
        }
        if (matches.length >= 1) {
          applySelectOption(target.node, matches[0]);
          return {ok:true, how:'select'};
        }
        return {ok:false};
      }


      if (parts.length === 1 && interactive.length === 1) {
        var solo = interactive[0];
        if (solo.kind === 'select') {
          var soloClean = cleanAnsVal(parts[0]);
          var sOpts = Array.prototype.filter.call(solo.node.options, function (o) {
            if (isPlaceholderOption(o)) return false;
            return norm(textOf(o)) === norm(soloClean) || String(o.value) === soloClean;
          });
          if (!sOpts.length && /^\d+$/.test(soloClean)) {
            var sNum = parseInt(soloClean, 10);
            var vOpts = Array.prototype.filter.call(solo.node.options, function (o) { return !isPlaceholderOption(o); });
            if (sNum >= 0 && sNum < vOpts.length) sOpts = [vOpts[sNum]];
          }
          if (sOpts.length >= 1) {
            applySelectOption(solo.node, sOpts[0]);
            return {ok:true, how:'select'};
          }
        } else if (solo.kind === 'text') {
          solo.node.value = parts[0];
          solo.node.dispatchEvent(new win.Event('input', {bubbles:true}));
          solo.node.dispatchEvent(new win.Event('change', {bubbles:true}));
          try {
            var pBox = solo.node.closest('.answer, .formulation, label') || solo.node.parentNode;
            var rEd = pBox && pBox.querySelector('[contenteditable="true"], .editor_atto_content');
            if (rEd) {
              setRichEditorText(rEd, parts[0], false);
              rEd.dispatchEvent(new win.Event('input', {bubbles:true}));
            }
            if (solo.node.tagName.toLowerCase() === 'textarea' && win.ace && typeof win.ace.edit === 'function') {
              var aId = solo.node.id || (solo.node.parentNode && solo.node.parentNode.id);
              var aEd = aId ? win.ace.edit(aId) : null;
              if (aEd && aEd.setValue) aEd.setValue(parts[0], 1);
            }
          } catch (_) {}
          return {ok:true, how:'text'};
        }
      }


      if (parts.length === 1) {
        var anyHits = q.answers.filter(function (a) { return a.kind === 'choice' && a.input && norm(a.text) === norm(parts[0]); });
        if (!anyHits.length) {
          var aTrim = String(parts[0] || '').trim();
          anyHits = q.answers.filter(function (a, idx) {
            return (a.letter && a.letter.toLowerCase() === aTrim.toLowerCase()) || String(idx + 1) === aTrim;
          });
        }
        if (anyHits.length === 1) {
          if (!anyHits[0].input.checked) anyHits[0].input.click();
          return {ok:true, how:'choice'};
        }
      }

      return {ok:false, how:null};
    }


    var host = doc.createElement('div');
    host.setAttribute('style', 'all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483640;');
    var root;
    try { root = host.attachShadow({ mode: 'closed' }); } catch (e) { root = host; }
    var style = doc.createElement('style');
    style.textContent = CSS + '\n' + shellCoreMotion + '\n' + shellIdleMotion;
    root.appendChild(style);
    var coreInstance = 0;
    function coreMark(art, slot) {
      var mark = el('span', 'mse-core-mark');
      mark.setAttribute('aria-hidden', 'true');
      var prefix = slot && '$1mse-shell-core-' + slot + '-' + (++coreInstance) + '-';
      mark.innerHTML = slot ? art.replace(/(id="|href="#|url\(#)mse-shell-relay-/g, prefix) : art;
      return mark;
    }

    var wrap = el('div', 'mse');
    root.appendChild(wrap);
    var safeArea = el('span');
    safeArea.setAttribute('data-mse', 'safe-area');
    safeArea.setAttribute('aria-hidden', 'true');
    safeArea.style.cssText = 'position:absolute;inset:0;inset:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px);visibility:hidden;pointer-events:none;';
    root.appendChild(safeArea);

    var pill = el('button', 'pill');
    pill.setAttribute('type', 'button');
    pill.setAttribute('aria-label', CONFIG.brand);
    pill.setAttribute('aria-expanded', 'false');
    pill.setAttribute('aria-haspopup', 'dialog');
    var panelSequence = 0;
    var coreStart = null;
    var coreReports = 0, coreReads = [];
    var debugCoversPage = false;
    var reduceCore = win.matchMedia ? win.matchMedia('(prefers-reduced-motion: reduce)') : null;

    function coreNow() {
      return win.performance && win.performance.now ? win.performance.now() : Date.now();
    }

    function agentIsWorking(ai) {
      if (!ai || ai.coreEnded) return false;
      if (ai.state === 'running') return true;
      if (ai.state !== 'retry' && ai.state !== 'reconnecting') return false;
      var seconds = ai.state === 'retry' ? ai.retryIn : ai.countdown;
      return Number(seconds) > 0 && Boolean(state.agentTimer || ai.coreRetryScheduled);
    }

    function agentActivityLabel(ai) {
      if (!ai) return '';
      if (ai.state === 'retry' || ai.state === 'reconnecting') return 'Reconnecting';
      if (ai.corePhase) return ai.corePhase;
      return /retry/i.test(ai.stage || '') ? 'Reconnecting' : 'Sending request';
    }

    function coreReadScope() { return state.route === 'account' ? 'profile' : state.route; }

    function visibleReadPending() {
      if (!pop || !coreReads.length) return false;
      var br = win.MSEBridge, url = br && br.url && br.url(), scope = coreReadScope();
      return coreReads.some(function (item) { return item.url === url && item.scope === scope; });
    }

    function observeHeaderRead(work, scope, url) {
      if (!pop || !url || !work || typeof work.then !== 'function') return work;
      var item = { scope:scope, url:url };
      coreReads.push(item);
      syncCoreActivity();
      function done() {
        var i = coreReads.indexOf(item);
        if (i !== -1) coreReads.splice(i, 1);
        syncCoreActivity();
      }
      work.then(done, done);
      return work;
    }

    function coreWorkPending() {
      return Boolean(state.loading || state.gw.busy || coreReports || agentIsWorking(state.agent) || visibleReadPending());
    }

    function setCoreMode(mark, mode) {
      if (!mark || mark.getAttribute('data-mse-core-mode') === mode) return;
      mark.setAttribute('data-mse-core-mode', mode);
      mark.classList.toggle('mse-core-working', mode === 'busy');
      mark.classList.toggle('mse-core-idle', mode === 'idle');
      if (mode === 'busy') mark.style.setProperty('--mse-core-phase', -((coreNow() - coreStart) % shellCorePeriod) + 'ms');
    }

    function syncCoreActivity() {
      if (!state || !launcherMark) return;
      var work = coreWorkPending(), still = doc.hidden || debugCoversPage || (reduceCore && reduceCore.matches);
      if (work && coreStart == null) coreStart = coreNow();
      if (!work) coreStart = null;
      var activity = work ? 'pending' : 'ready';
      if (launcherMark.getAttribute('data-mse-core-activity') !== activity) launcherMark.setAttribute('data-mse-core-activity', activity);
      setCoreMode(launcherMark, still || pop ? 'still' : 'idle');
      setCoreMode(headerMark, !pop || still ? 'still' : work ? 'busy' : 'idle');
    }

    function showAgentStage(owner, stage, source) {
      if (!owner || owner !== state.agent || owner.state !== 'running' || owner.coreEnded) return;
      var key = String(stage || '').toLowerCase().replace(/[.\u2026]+$/g, '').trim();
      var label = '';
      if (key === 'completed' || key === 'done' || key === 'error') {
        owner.coreEnded = true;
      } else if (key === 'sending request' && source === 'dispatch') {
        label = 'Sending request';
      } else if (key === 'looking at image' && source === 'server-stage') {
        label = 'Looking at image';
      } else if (key === 'reasoning' && source === 'server-stage') {
        label = 'Reasoning…';
      } else if (key === 'thinking' || key === 'receiving response') {
        label = 'Thinking';
      } else if ((key === 'writing answer' || key === 'answering') && source === 'content-delta') {
        label = 'Writing answer';
      } else {
        return;
      }
      if (!owner.coreEnded && (owner.corePhase === label || owner.corePhase === 'Writing answer')) return;
      if (label) owner.corePhase = label;
      owner.stage = stage;
      logAdd('stage', true, label || key);
      if (!pop) { syncCoreActivity(); return; }
      if (state.route !== 'answers' && state.route !== 'status') return;
      if (!label || !patchAgentPhase(label)) render();
    }

    function stageGlyph(label) {
      var glyphStage = label === 'Looking at image' ? 'image' : label === 'Writing answer' ? 'writing' : (label === 'Thinking' || label === 'Reasoning…') ? 'reasoning' : 'network';
      var icon = actionIcon(glyphStage);
      icon.setAttribute('aria-hidden', 'true');
      return icon;
    }

    function stageLight(row, label) {
      row.classList.toggle('mse-phase-live', label === 'Looking at image' || label === 'Reasoning…' || label === 'Thinking' || label === 'Writing answer');
    }

    function patchAgentPhase(label) {
      if (!body) return false;
      var beforeHeight = pop.offsetHeight;
      if (state.route === 'answers') {
        var row = body.querySelector('[data-mse="agent-status"]');
        var text = row && row.querySelector('.agent-stage-label');
        var icon = row && row.querySelector('.action-icon');
        if (!text || !icon) return false;
        text.textContent = label;
        stageLight(row, label);
        row.replaceChild(stageGlyph(label), icon);
      } else {
        var agent = body.querySelector('[data-mse-status-key="agent"]');
        var network = body.querySelector('[data-mse-status-key="network"]');
        if (![agent, network].every(function (cell) { return cell && cell.lastChild && cell.lastChild.nodeType === 3; })) return false;
        agent.lastChild.nodeValue = label;
        stageLight(agent.parentNode, label);
        network.lastChild.nodeValue = recentNetworkState();
      }
      if (pop.offsetHeight !== beforeHeight) layout();
      return true;
    }

    function renderAgentProgress(ai) {
      if (!agentIsWorking(ai)) return false;
      var row = el('div', 'agent-status-strip');
      row.setAttribute('data-mse', 'agent-status');
      row.setAttribute('role', 'status');
      var label = agentActivityLabel(ai);
      stageLight(row, label);
      row.appendChild(stageGlyph(label));
      row.appendChild(el('span', 'txt agent-stage-label', label));
      var spin = el('span', 'mse-phase-spin');
      spin.setAttribute('aria-hidden', 'true');
      row.appendChild(spin);
      body.appendChild(N(row, 1));
      if (ai.state === 'reconnecting' || ai.state === 'retry') {
        var count = ai.state === 'retry' ? ai.retryIn : ai.countdown;
        body.appendChild(N(el('div', 'reconnect-hint', 'autoreconnect in ' + count + ' sec'), 1));
      }
      return true;
    }

    var launcherMark = coreMark(shellCoreArt, 'launcher');
    var headerMark = coreMark(shellCoreArt, 'header');
    headerMark.setAttribute('data-mse', 'header-core');
    pill.appendChild(el('span', 'mse-core-label', CONFIG.brand));
    pill.appendChild(launcherMark);
    var collapseGlyph = el('span', 'mse-core-collapse');
    collapseGlyph.setAttribute('aria-hidden', 'true');
    collapseGlyph.appendChild(smallIcon('M4 6 L8 10 L12 6', 'collapse'));
    pill.appendChild(collapseGlyph);
    pill.style.pointerEvents = 'auto';
    wrap.appendChild(pill);
    function pageVisibility() {
      wrap.classList.toggle('mse-core-page-hidden', doc.hidden || debugCoversPage);
      syncCoreActivity();
    }
    doc.addEventListener('visibilitychange', pageVisibility);
    doc.addEventListener('mse:debug-visibility', function (ev) { debugCoversPage = ev.detail === true; pageVisibility(); });
    if (reduceCore && reduceCore.addEventListener) reduceCore.addEventListener('change', pageVisibility);
    else if (reduceCore && reduceCore.addListener) reduceCore.addListener(pageVisibility);

    var badge = null;
    function setBadge(n) {
      if (!n) { if (badge && badge.parentNode) badge.parentNode.removeChild(badge); badge = null; return; }
      if (!badge) { badge = el('span', 'num'); badge.setAttribute('data-mse-badge', '1'); pill.appendChild(badge); }
      badge.textContent = String(n);
    }

    function flash(node) {
      if (!node) return;
      node.classList.remove('hot');

      void node.offsetWidth;
      node.classList.add('hot');
      win.setTimeout(function () { node.classList.remove('hot'); }, 1500);
    }

    var pos = { x: null, y: null };
    var desiredPos = { x: null, y: null };
    try { var saved = JSON.parse(ls.get(CONFIG.posKey, 'null') || 'null'); if (saved && Number.isFinite(saved.x) && Number.isFinite(saved.y)) { desiredPos.x = saved.x; desiredPos.y = saved.y; } } catch (e) {}

    var coarseShell = win.CSS && win.CSS.supports('zoom', '2') && win.matchMedia && win.matchMedia('(pointer:coarse)');
    var appliedShellFit = 1;
    function fitShell(vv) {
      var fit = 1;
      if (coarseShell && coarseShell.matches && vv && vv.width > 0 && vv.scale > 0) {
        var deviceWidth = vv.width * vv.scale, layoutWidth = doc.documentElement.clientWidth;
        if (deviceWidth >= 120 && layoutWidth > deviceWidth * 1.03) {
          var meta = doc.querySelector('meta[name="viewport" i]');
          if (!meta || !/width\s*=\s*device-width/i.test(meta.content || '')) fit = Math.min(10, Math.round(layoutWidth / deviceWidth * 1024) / 1024);
        }
      }
      if (Math.abs(fit - appliedShellFit) >= .002) {
        wrap.style.zoom = fit === 1 ? '' : String(fit);
        appliedShellFit = fit;
      }
    }
    function viewport() {
      var vv = win.visualViewport;
      fitShell(vv);
      var rect = host.getBoundingClientRect();
      var sx = host.offsetWidth && rect.width ? rect.width / host.offsetWidth : 1;
      var sy = host.offsetHeight && rect.height ? rect.height / host.offsetHeight : 1;
      sx *= appliedShellFit; sy *= appliedShellFit;
      var width = Math.min(win.innerWidth, (vv && vv.width) || win.innerWidth, rect.width || win.innerWidth);
      var height = Math.min(win.innerHeight, (vv && vv.height) || win.innerHeight, rect.height || win.innerHeight);
      var x = (vv && vv.offsetLeft) || 0, y = (vv && vv.offsetTop) || 0;
      var right = x + width, bottom = y + height;
      var tracked = !!host.offsetParent;
      if (rect.width && rect.height) {
        var safe = safeArea.getBoundingClientRect();
        x = Math.max(x, safe.left - rect.left, tracked ? rect.left : 0);
        y = Math.max(y, safe.top - rect.top, tracked ? rect.top : 0);
        right = Math.min(right, win.innerWidth - (rect.right - safe.right), tracked ? rect.right : right);
        bottom = Math.min(bottom, win.innerHeight - (rect.bottom - safe.bottom), tracked ? rect.bottom : bottom);
      }
      return { w: Math.max(1, right - x) / sx, h: Math.max(1, bottom - y) / sy,
        sx: sx, sy: sy, x: x / sx, y: y / sy, ox: tracked ? rect.left / sx : 0,
        oy: tracked ? rect.top / sy : 0, tracked: tracked };
    }

    var lastViewport = null, pageScrollTracked = false, placementFrame = null;
    function schedulePlacement() {
      if (placementFrame == null) placementFrame = win.requestAnimationFrame(function () {
        placementFrame = null;
        refreshPlacement();
      });
    }
    function refreshPlacement() {
      if (!host.isConnected) return;
      var vp = viewport(), last = lastViewport;
      if (last && last.w === vp.w && last.h === vp.h && last.x === vp.x && last.y === vp.y && last.sx === vp.sx && last.sy === vp.sy && last.ox === vp.ox && last.oy === vp.oy && last.tracked === vp.tracked) return;
      place(vp);
    }

    function place(bounds) {
      var vp = bounds || viewport(), w = vp.w, h = vp.h;
      lastViewport = vp;
      if (pageScrollTracked !== vp.tracked) {
        pageScrollTracked = vp.tracked;
        if (pageScrollTracked) win.addEventListener('scroll', schedulePlacement, { passive: true });
        else win.removeEventListener('scroll', schedulePlacement);
      }
      var pw = pill.offsetWidth || 44, ph = pill.offsetHeight || 44;
      var x = desiredPos.x == null ? vp.x + w - 12 - pw : desiredPos.x;
      var y = desiredPos.y == null ? vp.y + h - 76 : desiredPos.y;
      x = Math.max(vp.x + 6, Math.min(x, vp.x + w - pw - 6));
      y = Math.max(vp.y + 6, Math.min(y, vp.y + h - ph - 6));
      pos.x = x; pos.y = y;
      pill.style.left = (x - vp.ox) + 'px';
      pill.style.top = (y - vp.oy) + 'px';
      if (pop) layout(vp);
    }


    var drag = null;
    pill.addEventListener('pointerdown', function (ev) {
      if (drag || !ev.isPrimary || ev.button !== 0) return;
      drag = { id: ev.pointerId, sx: ev.clientX, sy: ev.clientY, ox: pos.x, oy: pos.y, restoreX: desiredPos.x, restoreY: desiredPos.y, moved: false };
      pill.classList.add('dragging');
      try { pill.setPointerCapture(ev.pointerId); } catch (e) {}
      ev.preventDefault();
    });
    pill.addEventListener('pointermove', function (ev) {
      if (!drag || drag.id !== ev.pointerId) return;
      var dx = ev.clientX - drag.sx, dy = ev.clientY - drag.sy;
      if (Math.abs(dx) > 4 || Math.abs(dy) > 4) drag.moved = true;
      if (!drag.moved) return;
      var vp = viewport();
      desiredPos.x = drag.ox + dx / vp.sx; desiredPos.y = drag.oy + dy / vp.sy;
      place(vp);
      ev.preventDefault();
    });
    function releaseDrag() {
      var previous = drag;
      drag = null;
      pill.classList.remove('dragging');
      try { if (pill.hasPointerCapture(previous.id)) pill.releasePointerCapture(previous.id); } catch (e) {}
      return previous;
    }
    function cancelDrag(ev) {
      if (!drag || (ev.pointerId != null && drag.id !== ev.pointerId)) return;
      var previous = releaseDrag();
      if (previous.moved) {
        desiredPos.x = previous.restoreX;
        desiredPos.y = previous.restoreY;
        place();
      }
    }
    pill.addEventListener('pointerup', function (ev) {
      if (!drag || drag.id !== ev.pointerId) return;
      var finished = releaseDrag();
      if (finished.moved) { ls.set(CONFIG.posKey, JSON.stringify({ x: pos.x, y: pos.y })); return; }
      if (finished.multitouch) return;
      pill.classList.add('lit');
      win.setTimeout(function () { pill.classList.remove('lit'); }, 900);
      toggle();
    });
    pill.addEventListener('pointercancel', cancelDrag);
    pill.addEventListener('lostpointercapture', cancelDrag);
    win.addEventListener('blur', cancelDrag);
    win.addEventListener('pagehide', cancelDrag);
    pill.addEventListener('click', function (ev) { if (ev.detail === 0) toggle(true); });
    pill.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    function resizePlacement() {
      refreshPlacement();
      revealFocusedField();
    }
    win.addEventListener('resize', resizePlacement);
    if (win.visualViewport && win.visualViewport.addEventListener) {
      win.visualViewport.addEventListener('resize', resizePlacement);
      win.visualViewport.addEventListener('scroll', refreshPlacement);
    }
    win.addEventListener('orientationchange', function () { win.setTimeout(refreshPlacement, 120); });


    var pop = null;
    var state = {
      route: 'answers',
      question: null,
      rows: null,
      loading: false,
      error: null,
      meta: null,
      agent: null,
      agentTimer: null,
      gw: { busy: null, probe: null, models: null, check: null, reg: null },
      gatewayModel: null, modelEpoch: 0,
      ai: null,
      tier: null,
      t0: 0
    };

    function closePop(restoreFocus) {
      if (!pop) return;
      if (responsiveFieldTimer != null) { win.clearTimeout(responsiveFieldTimer); responsiveFieldTimer = null; }
      resetManualBindings();
      presentedQuestion = presentedFormulation = presentedStem = presentedKey = presentedModel = retiredAnswerView = null;
      pill.setAttribute('aria-expanded', 'false');
      pill.removeAttribute('aria-controls');
      var p = pop;
      var inside = p.contains(root.activeElement || doc.activeElement);
      if (headerMark.parentNode) headerMark.parentNode.removeChild(headerMark);
      pop = null;
      if (restoreFocus !== false && inside) {
        try { pill.focus({ preventScroll: true }); } catch (e) { pill.focus(); }
      }
      state.t0 = 0;
      if (state.agentTimer) { win.clearInterval(state.agentTimer); state.agentTimer = null; }
      if (state.agent) state.agent.coreRetryScheduled = false;
      syncCoreActivity();
      p.inert = true;
      p.setAttribute('aria-hidden', 'true');
      p.classList.remove('in');
      p.classList.add('out');
      win.setTimeout(function () { if (p.parentNode) p.parentNode.removeChild(p); }, 300);
    }

    function toggle(keyboard) { if (pop) closePop(); else openPop(keyboard); }

    function layout(bounds) {
      if (!pop) return;
      var vp = bounds || viewport(), vw = vp.w, vh = vp.h;
      var w = Math.max(1, Math.min(CONFIG.width, vw - 16));
      pop.style.width = w + 'px';
      var pillBox = pill.getBoundingClientRect();
      var r = { right: pillBox.right / vp.sx, top: pillBox.top / vp.sy, bottom: pillBox.bottom / vp.sy };
      var gap = 8;
      var above = r.top - vp.y - gap - 6, below = vp.y + vh - r.bottom - gap - 6;
      var room = Math.max(1, above, below);
      var tight = room < 160;
      pop.classList.toggle('mse-core-tight', tight);
      pop.style.maxHeight = room + 'px';
      var h = pop.offsetHeight || 180;
      var left = Math.max(vp.x + 8, Math.min(r.right - w, vp.x + vw - w - 8));
      pop.style.left = (left - vp.ox) + 'px';
      var top;
      if (above >= h || above >= below) {
        top = Math.max(vp.y + 6, r.top - gap - h);
        pop.style.setProperty('--oy', '100%');
        pop.style.setProperty('--mse-sheet-enter', '-10px');
      } else {
        top = r.bottom + gap;
        pop.style.setProperty('--oy', '0%');
        pop.style.setProperty('--mse-sheet-enter', '10px');
      }
      top = Math.max(vp.y + 6, Math.min(top, vp.y + vh - h - 6));
      pop.style.top = (top - vp.oy) + 'px';
      var field = root.activeElement || doc.activeElement;
      var scrollArea = tight ? pop : body;
      if (field && scrollArea && scrollArea.contains(field) && /^(INPUT|TEXTAREA|SELECT)$/.test(field.tagName)) {
        var control = field.getBoundingClientRect();
        var clip = scrollArea.getBoundingClientRect();
        var focusMargin = 5 * vp.sy;
        if (control.height + focusMargin * 2 > clip.height) scrollArea.scrollTop += (control.top - clip.top - focusMargin) / vp.sy;
        else if (control.bottom > clip.bottom - focusMargin) scrollArea.scrollTop += (control.bottom - clip.bottom + focusMargin) / vp.sy;
        else if (control.top < clip.top + focusMargin) scrollArea.scrollTop -= (clip.top - control.top + focusMargin) / vp.sy;
      }
      pop.style.setProperty('--ox', Math.max(0, Math.min(100, ((r.right - 24 - left) / w) * 100)) + '%');
    }


    function press(node, action) {
      node.classList.add('press');
      node.addEventListener('click', function (ev) {
        ev.preventDefault();
        flash(node);
        var owner = pop, route = state.route, headerAction = Boolean(node.closest('.ph'));
        win.setTimeout(function () {
          if (pop !== owner || state.route !== route || (!headerAction && !node.isConnected)) return;
          try { action(ev); } catch (e) {}
        }, 70);
      });
      return node;
    }

    function composingKey(ev) { return ev.isComposing || ev.keyCode === 229; }

    function focusPanel(node) {
      if (!node || !node.isConnected || node.disabled) return;
      try { node.focus({ preventScroll: true }); } catch (e) { node.focus(); }
    }

    function firstPanelControl() {
      return pop && pop.querySelector('.ph button:not([disabled])');
    }

    function openPop(keyboard) {
      closePop();
      pop = el('div', 'pop');
      pop.id = 'mse-panel-' + (++panelSequence);
      pop.setAttribute('role', 'dialog');
      pop.setAttribute('aria-label', CONFIG.brand);
      pop.setAttribute('aria-modal', 'false');
      pill.setAttribute('aria-expanded', 'true');
      pill.setAttribute('aria-controls', pop.id);
      wrap.appendChild(pop);
      state.route = 'answers';
      state.rows = null;
      state.error = null;
      state.agent = null;
      state.agentUnmatched = null;
      state.t0 = Date.now();
      var all = readQuestions();
      state.question = currentQuestion(all);
      state.viewQuestionTexts = all.map(function (item) { return item.text || ''; });
      state.viewQuestionIndex = all.indexOf(state.question);
      state.meta = attemptMeta();
      var cached = win.MSEBridge ? win.MSEBridge.cachedCheck() : null;
      if (cached) {
        state.gw.check = cached;
        if (cached.model) {
          state.gatewayModel = cached.model;
        }
        if (cached.state === 'active') {
          state.tier = 'owner';
        }
      }
      render();
      win.requestAnimationFrame(function () { if (pop) pop.classList.add('in'); });
      load();
      if (!state.question) refreshTier();
      if (keyboard) focusPanel(firstPanelControl());
    }

    var rise = 0;
    function N(node, index) {


      if (!node.__mseRisen) {
        node.__mseRisen = true;
        node.classList.add('rise');
      }
      node.style.setProperty('--i', String(index === undefined ? rise++ : index));
      return node;
    }

    function statusDotClass() {
      var last = log[log.length - 1];
      var okAll = true, worst = null;
      ['answers', 'gateway'].forEach(function (k) {
        var l = logLast(k);
        if (l && !l.ok) { okAll = false; worst = l; }
      });
      return !last ? '' : (okAll ? 'ok' : (worst && Date.now() - worst.t < 60000 ? 'bad' : 'warn'));
    }

    function statusShortText() {
      var last = log[log.length - 1];
      var okAll = true;
      ['answers', 'gateway'].forEach(function (k) {
        var l = logLast(k);
        if (l && !l.ok) { okAll = false; }
      });
      if (!last) return 'status';
      if (!okAll) return 'error';
      return 'status';
    }

    function modelName(value) {
      if (typeof value !== 'string') return '';
      var name = value.trim();
      return name && name.length <= 180 && !/[\x00-\x1f\x7f]/.test(name) && !/^(?:cached?|unknown|none|null|default|auto|n\/a|—)$/i.test(name) ? name : '';
    }

    function modelTick(record) {
      var tick = record && Number(record.modelObservation);
      return isFinite(tick) && tick > 0 ? tick : 0;
    }

    function scopedModelCheck(br, url) {
      if (state.modelDisplayUrl !== url) {
        state.modelDisplayUrl = url;
        state.modelDisplayCheck = null;
        if (state.lastModelView && state.lastModelView.url !== url) state.lastModelView = null;
      }
      var old = state.modelDisplayCheck, best = old && old.tick ? old : null;
      var inputs = [br.cachedCheck && br.cachedCheck(), state.gw.check];
      for (var i = 0; i < inputs.length; i++) {
        var row = inputs[i];
        if (!row || row.modelGateway !== url) continue;
        var tick = modelTick(row);
        if (best && tick < best.tick) continue;
        var configured = Object.prototype.hasOwnProperty.call(row, 'configuredModel');
        var name = configured ? modelName(row.configuredModel) : '';
        if (best && tick && tick === best.tick) continue;
        best = { tick:tick, state:row.state, configured:configured, name:name };
      }
      state.modelDisplayCheck = best;
      return best;
    }

    function rememberResponseModel(reply, url) {
      if (!url || !win.MSEBridge || url !== win.MSEBridge.url()) return;
      var check = scopedModelCheck(win.MSEBridge, url), tick = modelTick(reply);
      var name = reply && modelName(reply.model);
      if (state.lastModelView && tick && state.lastModelView.tick > tick) return;
      state.lastModelView = name ? { url:url, name:name, tick:tick || Math.max(Date.now(), check ? check.tick : 0), witness:check && check.name, source:reply.cached === true ? 'Cached response' : 'Last response' } : null;
    }

    function headerModel() {
      var br = win.MSEBridge, url = br && br.url && br.url();
      if (!url) {
        state.modelDisplayUrl = null;
        state.modelDisplayCheck = null;
        state.lastModelView = null;
        return null;
      }
      var checked = scopedModelCheck(br, url), answer = state.lastModelView;
      if (checked && checked.state !== 'active') return null;
      var fresh = !checked || (checked.tick ? answer && answer.tick >= checked.tick : answer && answer.witness === checked.name);
      if (answer && answer.url === url && fresh && !agentIsWorking(state.agent)) return { name:answer.name, source:answer.source };
      if (checked && checked.configured) return checked.name ? { name:checked.name, source:'Gateway configuration' } : null;
      var probe = state.gw.probe;
      if (!probe || probe.modelGateway !== url) probe = state.headerProbe;
      var named = probe && probe.modelGateway === url && probe.ok && probe.mine && modelName(probe.reportedModel);
      return named ? { name:named, source:'Gateway reported' } : null;
    }

    var modelStatusOrigin = null;
    function leaveModelStatus() {
      state.route = modelStatusOrigin || 'answers';
      modelStatusOrigin = null;
      render();
    }

    function toggleModelStatus() {
      if (state.route === 'status') { leaveModelStatus(); return; }
      modelStatusOrigin = state.route;
      state.route = 'status';
      render();
    }

    function head(titleText, sub, leading) {
      var h = el('div', 'ph');
      h.setAttribute('dir','ltr');
      h.setAttribute('lang','en');
      headerMark.removeAttribute('data-mse-core-mode');
      h.appendChild(headerMark);
      if (leading === 'back') {
        var backBtn = press(el('button', 'ib back-btn'), function () { if (state.route === 'status') { leaveModelStatus(); return; } state.route = 'answers'; render(); });
        backBtn.setAttribute('aria-label', 'back');
        backBtn.setAttribute('data-mse', 'back-btn');
        backBtn.setAttribute('type', 'button');
        backBtn.appendChild(smallIcon('M10 4 L6 8 L10 12', 'back'));
        h.appendChild(backBtn);
      } else {
        var settBtn = press(el('button', 'ib settings-btn'), function () { state.route = state.route === 'gateway' ? 'answers' : 'gateway'; render(); });
        settBtn.setAttribute('aria-label', 'settings');
        settBtn.setAttribute('data-mse', 'settings-gear');
        settBtn.innerHTML = '<svg class="gear-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"></circle><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"></path></svg>';
        h.appendChild(settBtn);

        var profBtn = press(el('button', 'ib profile-btn'), function () {
          state.route = (state.route === 'account' || state.route === 'profile') ? 'answers' : 'account';
          render();
        });
        profBtn.setAttribute('aria-label', 'profile');
        profBtn.setAttribute('data-mse', 'profile-btn');
        profBtn.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle></svg>';
        h.appendChild(profBtn);
      }
      var t = el('div', sub ? 't' : 't mse-title-only');
      t.appendChild(el('span', 'mse-title-label', titleText));
      if (sub) t.appendChild(el('em', '', sub));
      h.appendChild(t);
      var modelInfo = headerModel();
      var displayModel = modelInfo && modelInfo.name;
      var showChip = Boolean(displayModel);
      if (showChip) {
        var chip = el('button', 'model-chip', displayModel);
        chip.setAttribute('type','button');
        chip.addEventListener('click',toggleModelStatus);
        chip.setAttribute('data-mse', 'model-chip');
        chip.setAttribute('title', modelInfo.source + ': ' + displayModel);
        chip.setAttribute('aria-label', 'Model: ' + displayModel + '. ' + modelInfo.source + (state.route === 'status' ? '. Return to previous view' : '. Open status'));
        chip.setAttribute('data-mse-model-source', modelInfo.source);
        h.appendChild(chip);
      } else {
        var miniBtn = el('button', 'mini-status model-chip');
        miniBtn.setAttribute('type', 'button');
        miniBtn.setAttribute('aria-label', state.route === 'status' ? 'Model unknown; return to previous view' : 'Model unknown; open status');
        miniBtn.setAttribute('data-mse', 'mini-status');
        var dotCls = statusDotClass();
        miniBtn.appendChild(el('span', 'dot ' + dotCls));
        var fallbackLabel = el('span', 'mini-txt', 'Model unknown');
        fallbackLabel.setAttribute('data-mse-model-source', 'unknown');
        miniBtn.appendChild(fallbackLabel);
        miniBtn.addEventListener('click',toggleModelStatus);
        h.appendChild(miniBtn);
      }
      var x = press(el('button', 'ib x'), closePop);
      x.setAttribute('type', 'button');
      x.setAttribute('aria-label', 'close');
      x.setAttribute('data-mse', 'panel-close');
      x.appendChild(smallIcon('M4.5 4.5 L11.5 11.5 M11.5 4.5 L4.5 11.5', 'close', '×'));
      h.appendChild(x);
      return h;
    }

    function recentNetworkState() {
      for (var index = log.length - 1; index >= 0; index--) {
        var entry = log[index];
        if (!entry || (entry.kind !== 'gateway' && entry.kind !== 'agent' && entry.kind !== 'answers')) continue;
        if ((typeof entry.ms === 'number' && isFinite(entry.ms) && entry.ms >= 0) || entry.transport) return entry.ok ? 'ok' : 'error';
      }
      return (state.loading || (state.gw && state.gw.busy) || agentIsWorking(state.agent)) ? 'Pending' : 'No requests yet';
    }

    function viewStatus() {
      body.appendChild(N(el('div', 'sec', 'status'), 0));
      var grid = el('div', 'status-grid');
      var networkState = recentNetworkState();
      var ag = state.agent || { state: 'idle' };
      var gw = state.gw && state.gw.check;
      var items = [
        { k: 'model', v: (headerModel() || {}).name || 'Model unknown' },
        { k: 'network', v: networkState },
        { k: 'agent', busy: agentIsWorking(ag), v: agentIsWorking(ag) ? agentActivityLabel(ag) : ag.state === 'ok' ? 'ok' : ag.state === 'error' || ag.stage === 'error' ? 'error' : 'idle' },
        { k: 'gateway', busy: Boolean(state.gw.busy), v: state.gw.busy ? 'Checking' : gw && gw.state === 'active' ? 'active' : (win.MSEBridge && win.MSEBridge.url() ? 'set' : 'none') }
      ];
      items.forEach(function (it) {
        var row = el('div', 'status-item');
        row.appendChild(el('span', 'k', it.k));
        var value = el('span', 'v', it.v);
        value.setAttribute('data-mse-status-key', it.k);
        if (it.k === 'network') value.setAttribute('title', 'Result of the last completed request');
        if (it.k === 'agent') {
          value.setAttribute('role', 'status');
          value.classList.add('agent-stage-label');
          if (it.busy) stageLight(row, it.v);
        }
        row.appendChild(value);
        grid.appendChild(row);
      });
      body.appendChild(N(grid, 0));
      var frow = el('div', 'frow');
      var openLogs = press(el('button', 'btn', 'network log'), function () { state.route = 'net'; render(); });
      var back = press(el('button', 'btn solid', 'back'), leaveModelStatus);
      frow.appendChild(openLogs);
      frow.appendChild(back);
      body.appendChild(N(frow, 1));
    }

    function statusLine() {

      var last = log[log.length - 1];
      var okAll = true, worst = null;
      ['answers', 'gateway'].forEach(function (k) {
        var l = logLast(k);
        if (l && !l.ok) { okAll = false; worst = l; }
      });
      var dotCls = !last ? '' : (okAll ? 'ok' : (worst && Date.now() - worst.t < 60000 ? 'bad' : 'warn'));
      var text;
      if (!last) text = 'network: no requests yet';
      else if (okAll) text = last.kind === 'agent' ? 'agent answered' : 'network ok';
      else {
        var bad = logLast('agent') && !logLast('agent').ok && logLast('agent').t > (logLast('answers') || {}).t ? logLast('agent')
          : (logLast('gateway') && !logLast('gateway').ok && logLast('gateway').t > (logLast('answers') || {}).t ? logLast('gateway') : logLast('answers'));
        text = (bad && bad.text ? bad.text : 'network error');
        if (bad && bad.ms) text += ' · ' + bad.ms + ' ms';
      }
      var row = el('div', 'row');
      row.appendChild(el('span', 'dot ' + dotCls));
      row.appendChild(el('span', 'txt', displayStatus(text)));
      row.appendChild(el('span', 'more', 'log'));
      return press(row, function () { state.route = 'net'; render(); });
    }









    function isActive(st) { return !!(st && st.state === 'active'); }


    function tierNow() {
      if (state.tier === 'owner') return Promise.resolve('owner');
      return Promise.resolve(state.tier || 'base');
    }

    function refreshTier() {
      var br = win.MSEBridge;


      if (!br || !br.url() || !br.meta()) { state.tier = 'base'; return Promise.resolve('base'); }
      return br.check().then(function (res) {
        state.gw.check = res;
        state.tier = isActive(res) ? 'owner' : 'base';
        if (res && typeof res.model === 'string' && res.model.trim()) {
          state.gatewayModel = res.model.trim();
          ls.set('mse.gateway.lastModel', state.gatewayModel);
          render();
        } else if (!res || res.model === undefined) {
          return refreshHeaderModel().then(function () { return state.tier; });
        } else if (res.model === null) {
          state.gatewayModel = null;
          ls.set('mse.gateway.lastModel', '');
          render();
        }
        return state.tier;
      }, function () { state.tier = 'base'; return 'base'; });
    }


    function aiPrompt(q) {
      var lines = [String(q.text || '').slice(0, 2000)];
      var opts = (q.answers || []).map(function (a) { return String(a.text || '').trim(); }).filter(Boolean);
      if (opts.length) {
        lines.push('');
        lines.push('Options:');
        opts.forEach(function (o, i) { lines.push((i + 1) + '. ' + o); });
        lines.push('');
        lines.push('Answer with exactly one line — the text of the correct option, no numbering and no explanation.');
      } else {
        lines.push('');
        lines.push('Answer only with the short answer to the task, no explanation.');
      }
      return lines.join('\n');
    }

    function aiRow(text, busy) {
      return { label: String(text || '').trim(), correctness: 0, count: 0, agent: true, busy: !!busy };
    }


    function aiAllowed() { return state.tier === 'owner'; }


    function loadedQuestionImages(q) {
      var bySource = new Map();
      if (!q || !q.node || !q.node.querySelectorAll) return bySource;
      Array.prototype.forEach.call(q.node.querySelectorAll('img'), function (img) {
        var src = img.currentSrc || img.src || '';
        if (src && img.complete && img.naturalWidth > 0 && img.naturalHeight > 0 && !bySource.has(src)) bySource.set(src, img);
      });
      return bySource;
    }

    function imagePreview(img, className, maxWidth, maxHeight) {
      if (!img) return null;
      try {
        var width = img.naturalWidth, height = img.naturalHeight;
        if (!width || !height) return null;
        var scale = Math.min(1, maxWidth * 2 / width, maxHeight * 2 / height);
        var thumb = el('canvas', className);
        thumb.width = Math.max(1, Math.round(width * scale));
        thumb.height = Math.max(1, Math.round(height * scale));
        var displayScale = Math.min(1, maxWidth / thumb.width, maxHeight / thumb.height);
        thumb.style.width = Math.max(1, Math.round(thumb.width * displayScale)) + 'px';
        thumb.style.height = Math.max(1, Math.round(thumb.height * displayScale)) + 'px';
        var ctx = thumb.getContext('2d');
        if (!ctx) return null;
        ctx.drawImage(img, 0, 0, thumb.width, thumb.height);
        thumb.setAttribute('role', 'img');
        thumb.setAttribute('aria-label', (img.getAttribute('alt') || 'Image from this page').slice(0, 200));
        return thumb;
      } catch (e) { return null; }
    }

    function choiceImage(q, row, bySource) {
      var label = typeof row.label === 'string' ? row.label.trim() : '';
      if (!label || !q || !Array.isArray(q.answers)) return null;
      var matches = q.answers.filter(function (answer) { return typeof answer.text === 'string' && answer.text.trim() === label; });
      if (matches.length !== 1 || !matches[0].imgSrc) return null;
      return imagePreview(bySource.get(matches[0].imgSrc), 'mse-option-image', 56, 28);
    }

    function syncChoiceArt(binding, styles) {
      var q = binding.q, node = binding.node, scopes = [], seen = new Set(), picture = null;
      if (!binding.choiceCaption || !q.node || !q.node.contains(node)) return;
      function scope(n) {
        if (!n || !q.node.contains(n) || seen.has(n) || n.matches('.qtext,.info,.outcome,.feedback,.history,.comment')) return;
        seen.add(n); scopes.push(n);
      }
      Array.prototype.forEach.call(node.labels || [], scope);
      var row = node.closest('.r0,.r1,.form-check,[data-region="answer"],tr,li');
      var ids = (node.getAttribute('aria-labelledby') || '').trim();
      if (ids) ids.split(/\s+/).forEach(function (id) {
        var reference = scopedId(q.node,id);
        if (reference && (!row || row.contains(reference)) && !reference.querySelector('input,select,textarea')) scope(reference);
      });
      var fallback = row || node.parentElement;
      if (fallback && fallback.querySelectorAll('input[type="radio"],input[type="checkbox"]').length === 1) scope(fallback);
      scopes.some(function (region) {
        var pictures = region.matches('img') ? [region] : region.querySelectorAll('img');
        picture = Array.prototype.find.call(pictures, function (img) {
          return !img.closest('.icon,.feedback,.outcome,.comment,.history,[role="presentation"],[role="none"]') && nativeVisible(q,img,styles);
        }) || null;
        return !!picture;
      });
      var signature = picture ? JSON.stringify([picture.currentSrc || picture.src, picture.alt, picture.complete, picture.naturalWidth, picture.naturalHeight]) : '';
      if (binding.choiceSource === picture && binding.choiceSignature === signature) return;
      binding.choiceSource = picture; binding.choiceSignature = signature;
      if (binding.choicePreview) { binding.choicePreview.remove(); binding.choicePreview = null; }
      if (binding.choiceWarning) { binding.choiceWarning.remove(); binding.choiceWarning = null; }
      if (!picture) return;
      var preview = picture.complete && imagePreview(picture,'mse-option-image',56,28);
      if (preview) { binding.choicePreview = preview; binding.mirror.insertBefore(preview,binding.choiceCaption); }
      else { binding.choiceWarning = el('small','mse-image-unavailable',' Image preview unavailable'); binding.choiceCaption.appendChild(binding.choiceWarning); }
    }

    function manualChoice(q, row) {
      if (!q || !row || row.agent || row.fullAnswer || row.correctness > 0 || !Array.isArray(q.answers)) return null;
      if (row.manualNode && q.answers.some(function (choice) { return choice.input === row.manualNode; })) return row.manualNode;
      var label = typeof row.label === 'string' ? row.label.trim() : '';
      var choices = q.answers.filter(function (choice) { return choice.kind === 'choice' && choice.input && /^(checkbox|radio)$/.test(choice.input.type) && typeof choice.text === 'string' && choice.text.trim() === label; });
      return choices.length === 1 ? choices[0].input : null;
    }

    function updateManualCheckbox(button, input) {
      button.setAttribute('aria-pressed', String(input.checked));
      button.classList.toggle('lit', input.checked);
      button.classList.toggle('applied', input.checked);
      if (input.checked) button.setAttribute('data-lit', 'true');
      else button.removeAttribute('data-lit');
    }

    var manualBindings = [], manualObserver = null, pendingManualSync = false, questionArtwork = null;
    var presentedQuestion = null, presentedFormulation = null, presentedStem = null, presentedKey = null, presentedModel = null, retiredAnswerView = null;
    var manualInputAttributes = ['placeholder','maxlength','minlength','min','max','step','pattern','inputmode'];
    var manualKeyboardAttributes = ['enterkeyhint','autocapitalize','autocorrect','spellcheck','form'];
    var manualSemanticAttributes = ['aria-label','aria-labelledby','aria-describedby','aria-errormessage','aria-invalid','aria-readonly','aria-required','lang','dir','type','required','id','for'];
    var manualWatchAttributes = ['class','style','hidden','inert','aria-hidden','aria-disabled','disabled','readonly','multiple','size','value','label','selected','checked'].concat(manualInputAttributes, manualSemanticAttributes, manualKeyboardAttributes);

    function resetManualBindings() {
      questionArtwork = null;
      if (manualObserver) { manualObserver.disconnect(); manualObserver = null; }
      manualBindings = [];
    }

    function nativeVisible(q, node, styles) {
      if (!node || !node.isConnected || !q || !q.node || !q.node.contains(node) || !node.getClientRects().length) return false;
      if (node.closest('[hidden], [inert], [aria-hidden="true"], .accesshide, .visually-hidden, .sr-only')) return false;
      for (var n = node; n && n.nodeType === 1; n = n.parentElement) {
        var s = styles && styles.get(n);
        if (!s) { s = win.getComputedStyle(n); if (styles) styles.set(n, s); }
        if (s.display === 'none' || s.visibility === 'hidden' || s.visibility === 'collapse' || s.opacity === '0') return false;
        if (n === q.node) break;
      }
      return true;
    }

    function nativeDisabled(node) {
      return !!(node.disabled || node.matches(':disabled') || node.closest('[aria-disabled="true"]'));
    }

    function nativeEditable(q, node, styles) {
      return !!q && manualControlStatus(node, q.node, styles).available;
    }

    function nativeField(q, c, styles) {
      var node = c && c.node;
      if (!nativeVisible(q, node, styles)) return false;
      if (nativeWidget(node)) return false;
      var tag = node.tagName.toLowerCase();
      if (tag === 'select') return c.kind === 'select';
      if (tag === 'textarea') return c.kind === 'text';
      return tag === 'input' && /^(text|number)$/.test(node.type) && /^(text|number)$/.test(c.kind) && !node.classList.contains('placeinput');
    }

    function nativeOptionDisabled(option) {
      return option.disabled || option.hidden || !!(option.parentElement && option.parentElement.tagName === 'OPTGROUP' && (option.parentElement.disabled || option.parentElement.hidden));
    }

    function mirrorSelectOptions(binding, verify) {
      var node = binding.node, mirror = binding.mirror, signature = binding.signature;
      if (verify || binding.optionsDirty || signature == null || !win.MutationObserver) signature = JSON.stringify(Array.prototype.map.call(node.options, function (o) {
        var group = o.parentElement && o.parentElement.tagName === 'OPTGROUP' ? o.parentElement : null;
        return [o.value, o.label, o.text, !!o.disabled, !!o.hidden, group ? [group.label, !!group.disabled, !!group.hidden] : null];
      }));
      if (signature !== binding.signature) {
        mirror.textContent = '';
        Array.prototype.forEach.call(node.children, function (child) {
          if (child.tagName === 'OPTION') {
            appendOption(mirror, child);
          } else if (child.tagName === 'OPTGROUP') {
            var group = el('optgroup');
            group.label = child.label;
            group.disabled = child.disabled;
            group.hidden = child.hidden;
            Array.prototype.forEach.call(child.children, function (option) { if (option.tagName === 'OPTION') appendOption(group, option); });
            mirror.appendChild(group);
          }
        });
        binding.signature = signature;
      }
      binding.optionsDirty = false;
      if (mirror.multiple !== node.multiple) mirror.multiple = node.multiple;
      if (node.multiple || node.size > 1) {
        var size = Math.max(2, Math.min(5, node.size || node.options.length || 2));
        if (mirror.size !== size) mirror.size = size;
      } else if (mirror.hasAttribute('size')) mirror.removeAttribute('size');
      if (node.multiple && !binding.multiHint) {
        binding.multiHint = el('small', 'mse-manual-hint', 'Multiple choices');
        binding.multiHint.setAttribute('aria-hidden', 'true');
        mirror.parentElement.appendChild(binding.multiHint);
      } else if (!node.multiple && binding.multiHint) {
        binding.multiHint.remove();
        binding.multiHint = null;
      }
      if (!node.multiple) {
        if (mirror.selectedIndex !== node.selectedIndex) mirror.selectedIndex = node.selectedIndex;
      } else Array.prototype.forEach.call(node.options, function (o, i) {
        if (mirror.options[i] && mirror.options[i].selected !== o.selected) mirror.options[i].selected = o.selected;
      });
      function appendOption(container, source) {
        var option = el('option', '', source.text);
        option.value = source.value;
        option.label = source.label;
        option.disabled = source.disabled;
        option.hidden = source.hidden;
        container.appendChild(option);
      }
    }

    function setManualAttribute(target, name, value) {
      if (value == null || value === '') {
        if (target.hasAttribute(name)) target.removeAttribute(name);
      } else if (target.getAttribute(name) !== value) {
        target.setAttribute(name, value);
      }
    }

    function manualReadOnly(node) {
      return !!node.readOnly || node.getAttribute('aria-readonly') === 'true';
    }

    function linkedFieldImages(binding, sharedStyles) {
      var node = binding.node, q = binding.q;
      if (node.tagName !== 'SELECT' || !/^(?:match|matching|randomsamatch)$/.test(q.type)) return [];
      var row = node.closest('tr, .subquestion'), scopes = [], images = [];
      var ids = [node.getAttribute('aria-labelledby'), node.getAttribute('aria-describedby')].filter(Boolean).join(' ');
      if (ids) ids.trim().split(/\s+/).forEach(function (id) {
        var scope = scopedId(q.node, id);
        if (scope && !scope.contains(node) && !(row && !row.contains(scope)) && !scope.matches('.qtext') && !scope.querySelector('input, select, textarea')) scopes.push(scope);
      });
      if (!scopes.some(function (scope) { return scope.matches('img') || scope.querySelector('img'); }) && row && row.querySelectorAll('select').length === 1) {
        Array.prototype.forEach.call(row.querySelectorAll('.text,th[scope="row"]'),function (scope) {
          if (scope.closest('tr, .subquestion') === row && !scope.contains(node) && !scope.querySelector('input, select, textarea')) scopes.push(scope);
        });
      }
      var styles = sharedStyles || new Map();
      scopes.forEach(function (scope) {
        Array.prototype.forEach.call(scope.matches('img') ? [scope] : scope.querySelectorAll('img'), function (img) {
          if (images.length < 3 && images.indexOf(img) < 0 && nativeVisible(q, img, styles)) images.push(img);
        });
      });
      return images;
    }
    function syncManualArt(binding, images) {
      var signature = images.map(function (img) {
        return [img.currentSrc || img.src || '', img.alt, !!img.complete, img.naturalWidth, img.naturalHeight];
      });
      if (binding.artSources && images.length === binding.artSources.length && images.every(function (img,i) { return img === binding.artSources[i]; }) &&
          binding.artSignature === JSON.stringify(signature)) return;
      binding.artSources = images;
      binding.artSignature = JSON.stringify(signature);
      if (binding.art) { binding.art.remove(); binding.art = null; }
      if (!images.length) {
        if (binding.artHead) { binding.artHead.replaceWith(binding.caption); binding.artHead = null; }
        return;
      }
      if (!binding.artHead) {
        binding.artHead = el('div','mse-manual-art-head');
        binding.caption.replaceWith(binding.artHead);
        binding.artHead.appendChild(binding.caption);
      }
      var group = binding.art = el('div', 'mse-manual-art-images');
      group.setAttribute('data-mse','field-art');
      images.forEach(function (img) {
        var thumb = img.complete && imagePreview(img, 'mse-question-image', 88, 48);
        group.appendChild(thumb || el('span','mse-manual-hint','Image preview unavailable'));
      });
      binding.artHead.appendChild(group);
    }
    function manualReferencedText(binding, attribute) {
      var ids = binding.node.getAttribute(attribute);
      if (!ids) return '';
      var values = [], seen = new Set();
      ids.trim().split(/\s+/).forEach(function (id) {
        if (!id || seen.has(id)) return;
        seen.add(id);
        var ref = scopedId(binding.q.node,id);
        if (!ref || ref.contains(binding.node) || ref.matches('.qtext,script,style,input,select,textarea') || ref.querySelector('input,select,textarea')) return;
        var text = textOf(ref);
        if (text && values.indexOf(text) < 0) values.push(text);
      });
      return values.join(' ');
    }
    function syncManualHint(binding, key, attr, text) {
      var hint = binding[key];
      if (!text) {
        if (hint) { hint.remove(); binding[key] = null; }
        setManualAttribute(binding.mirror, attr, null);
        return;
      }
      if (!hint) {
        hint = binding[key] = el('small', 'mse-manual-hint');
        hint.id = binding.caption.id + '-' + key;
        hint.dir = 'auto';
        binding.mirror.parentElement.appendChild(hint);
      }
      if (hint.textContent !== text) hint.textContent = text;
      setManualAttribute(binding.mirror, attr, hint.id);
    }
    function syncManualKeyboard(node, mirror) {
      function hint(key, valid, owner, empty) {
        var value = node.getAttribute(key);
        if (value == null && owner) value = owner.getAttribute(key);
        if (value != null) {
          value = value.trim().toLowerCase();
          if (!value && empty) value = empty;
        }
        setManualAttribute(mirror,key,value && valid.test(value) ? value : null);
      }
      hint('enterkeyhint',/^(enter|done|go|next|previous|search|send)$/,null);
      hint('autocapitalize',/^(off|none|on|sentences|words|characters)$/,node.form);
      hint('autocorrect',/^(on|off)$/,node.form,'on');
      var spelling = null;
      for (var n=node; n && n.nodeType===1; n=n.parentElement) {
        var value = n.getAttribute('spellcheck');
        if (value == null) continue;
        value = value.trim().toLowerCase();
        if (value === '' || value === 'true' || value === 'false') { spelling = value || 'true'; break; }
      }
      setManualAttribute(mirror,'spellcheck',spelling);
    }
    function syncManualSemantics(binding, initial, styles) {
      if (!binding.node.isConnected) return;
      if (binding.choice) { syncChoiceArt(binding,styles); return; }
      var node = binding.node, mirror = binding.mirror;
      var names = [], labelled = node.getAttribute('aria-labelledby');
      if (labelled) labelled.trim().split(/\s+/).forEach(function (id) {
        var ref = scopedId(binding.q.node, id);
        if (ref && !ref.contains(node)) {
          var text = textOf(ref);
          if (text) names.push(text);
        }
      });
      var name = names.join(' ') || node.getAttribute('aria-label');
      if (!name) {
        var labels = [];
        Array.prototype.forEach.call(node.labels || [], function (label) {
          if (!binding.q.node.contains(label)) return;
          var clean = label.cloneNode(true);
          Array.prototype.forEach.call(clean.querySelectorAll('input, select, textarea, button, [aria-hidden="true"]'), function (part) { part.remove(); });
          var value = textOf(clean);
          if (value && !/^(?:answer|question|ответ|вопрос)\s*\d+\s*[:.]?$/i.test(value)) labels.push(value);
        });
        name = labels.join(' ');
      }
      if (!name) name = (initial && binding.control.label ? binding.control.label : extractControlLabel(node, binding.q.node)) || binding.fallback;
      if (node.tagName === 'SELECT' && /^(?:match|matching|randomsamatch)$/.test(binding.q.type)) {
        var images = linkedFieldImages(binding, styles);
        if (images.some(function (img) { return name === img.src || name === img.currentSrc; })) name = binding.fallback;
        syncManualArt(binding, images);
      }
      if (binding.slot) name = '[' + binding.slot + '] ' + name;
      if (binding.caption.textContent !== name) binding.caption.textContent = name;
      var lang = node.closest('[lang]');
      setManualAttribute(mirror, 'lang', lang && lang.getAttribute('lang'));
      var computed = styles && styles.get(node);
      if (!computed && node.dir !== 'auto') { computed = win.getComputedStyle(node); if (styles) styles.set(node,computed); }
      setManualAttribute(mirror, 'dir', node.dir === 'auto' ? 'auto' : computed.direction);
      setManualAttribute(mirror, 'aria-required', node.required || node.getAttribute('aria-required') === 'true' ? 'true' : null);
      var invalid = node.getAttribute('aria-invalid');
      setManualAttribute(mirror, 'aria-invalid', invalid);
      syncManualHint(binding, 'help', 'aria-describedby', manualReferencedText(binding, 'aria-describedby'));
      syncManualHint(binding, 'error', 'aria-errormessage', invalid && invalid !== 'false' ? manualReferencedText(binding, 'aria-errormessage') : '');
      if (mirror.tagName === 'INPUT' && /^(text|number)$/.test(node.type) && mirror.type !== node.type) mirror.type = node.type;
      if (mirror.tagName !== 'SELECT') syncManualKeyboard(node, mirror);
      if (mirror.tagName !== 'SELECT') manualInputAttributes.forEach(function (attr) {
        var value = node.getAttribute(attr);
        if (value == null) mirror.removeAttribute(attr);
        else if (mirror.getAttribute(attr) !== value) mirror.setAttribute(attr, value);
      });
    }

    function syncManualBinding(binding, styles) {
      var node = binding.node, mirror = binding.mirror;
      if (!mirror.isConnected) return;
      if (binding.choice) {
        mirror.disabled = !nativeEditable(binding.q, node, styles);
        updateManualCheckbox(mirror, node);
        return;
      }
      var available = nativeField(binding.q, binding.control, styles);
      mirror.disabled = !available || nativeDisabled(node) || (mirror.tagName === 'SELECT' && manualReadOnly(node));
      if (!available) {
        mirror.removeAttribute('aria-labelledby');
        mirror.setAttribute('aria-label', 'Field unavailable. Open original controls');
        if (!binding.q.node || !binding.q.node.isConnected) return;
        if (!body.querySelector('[data-mse="question-native"]')) manualNativeFallback(binding.q, 'This question has changed. Open the original controls.', false);
        return;
      }
      mirror.removeAttribute('aria-label');
      setManualAttribute(mirror, 'aria-labelledby', binding.caption.id);
      if (mirror.tagName === 'SELECT') mirrorSelectOptions(binding);
      else {
        mirror.readOnly = manualReadOnly(node);
        if (mirror.value !== node.value) mirror.value = node.value;
      }
    }

    function syncManualBindings(sharedStyles) {
      var styles = sharedStyles || new Map();
      manualBindings.forEach(function (binding) { syncManualBinding(binding, styles); });
    }

    function queueManualSync() {
      if (pendingManualSync) return;
      pendingManualSync = true;
      Promise.resolve().then(function () {
        pendingManualSync = false;
        if (pop && state.route === 'answers') syncManualBindings();
      });
    }

    var quietStemElements = 'input, select, textarea, button, [contenteditable]:not([contenteditable="false"]), label, script, style, [hidden], [inert], [aria-hidden="true"], .accesshide, .visually-hidden, .sr-only, .MathJax_Preview, .katex-html';
    function localStemKey(stem) {
      var parts = [];
      function visit(n) {
        if (n.nodeType === 3) { parts.push(n.nodeValue); return; }
        if (n.nodeType !== 1 || n.matches(quietStemElements)) return;
        if (n.tagName === 'IMG') {
          parts.push(' [img:' + (n.getAttribute('src') || '') + ':' + (n.getAttribute('alt') || '') + '] ');
          return;
        }
        var block = /^(BR|HR|DIV|P|TR|TD|TH|LI|DD|DT|BLOCKQUOTE|H[1-6]|TABLE|SECTION|ARTICLE)$/.test(n.tagName);
        if (block) parts.push(' ');
        for (var c = n.firstChild; c; c = c.nextSibling) visit(c);
        if (block) parts.push(' ');
      }
      if (stem) visit(stem);
      return parts.join('').replace(/\s+/g,' ').trim();
    }
    function refreshVisibleBindings(q) {
      if (!pop || state.route !== 'answers' || !q || state.question !== q || !q.node || !q.node.isConnected ||
          !(Object.prototype.hasOwnProperty.call(TYPE_INFO, q.type) || q.type === 'randomsamatch') ||
          Object.prototype.hasOwnProperty.call(NATIVE_QUESTION_TYPES, q.type)) return false;
      var styles = new Map(), bound = new Set(manualBindings.filter(function (b) { return !b.choice; }).map(function (b) { return b.node; }));
      var changed = localPresentationFields(q).some(function (c) {
        return c.node && c.node.isConnected && q.node.contains(c.node) && nativeField(q,c,styles) !== bound.has(c.node);
      });
      if (!changed) return false;
      var top = body && body.scrollTop, focus = root.activeElement || doc.activeElement;
      var old = manualBindings.find(function (b) { return !b.choice && b.mirror === focus; });
      render();
      if (top && body) body.scrollTop = top;
      if (old && !manualBindings.some(function (b) { return b.node === old.node; })) {
        var next = manualBindings.find(function (b) { return !b.choice && !b.mirror.disabled; });
        var target = next ? next.mirror : body && body.querySelector('[data-mse="native-controls"]');
        if (target) focusPanel(target);
      }
      return true;
    }
    var responsiveFieldTimer = null;
    function scheduleResponsiveFieldCheck() {
      if (!pop || state.route !== 'answers' || !state.question) return;
      if (responsiveFieldTimer !== null) win.clearTimeout(responsiveFieldTimer);
      responsiveFieldTimer = win.setTimeout(function () { responsiveFieldTimer = null; if (!refreshVisibleBindings(state.question)) syncQuestionArt(); }, 80);
    }
    win.addEventListener('resize', scheduleResponsiveFieldCheck);
    function watchManualBindings(q) {
      var node = q && q.node;
      if (node !== presentedQuestion || q !== presentedModel) {
        presentedModel = q;
        presentedQuestion = node;
        presentedFormulation = node && node.querySelector('.formulation');
        presentedStem = node && node.querySelector('.qtext');
        presentedKey = node && {id:node.id, type:typeOf(node), text:localStemKey(presentedStem)};
      } else if (node && presentedKey && (node.id !== presentedKey.id || typeOf(node) !== presentedKey.type || localStemKey(presentedStem) !== presentedKey.text)) {
        var current = pop;
        Promise.resolve().then(function () { if (pop === current && state.route === 'answers' && state.question === q) closePop(); });
        return;
      }
      if (!node || !win.MutationObserver) return;
      manualObserver = new win.MutationObserver(function (records) {
        var changed = records.filter(function (record) { return !host.contains(record.target); });
        if (!changed.length) return;
        var identityChange = changed.some(function (r) {
          return r.target === node && r.type === 'attributes' && /^(id|class|data-qtype|data-question-type)$/.test(r.attributeName);
        });
        function imageAppearance(r) { return r.type === 'attributes' && r.target.tagName === 'IMG' && /^(class|style|hidden|inert|aria-hidden)$/.test(r.attributeName); }
        var stemChange = presentedStem && changed.some(function (r) {
          if (imageAppearance(r)) return false;
          var target = r.target.nodeType === 1 ? r.target : r.target.parentElement;
          return target && presentedStem.contains(target) && !target.closest(quietStemElements);
        });
        if ((identityChange && (node.id !== presentedKey.id || typeOf(node) !== presentedKey.type)) ||
            (stemChange && localStemKey(presentedStem) !== presentedKey.text)) {
          closePop();
          return;
        }
        if (presentedStem && changed.some(function (r) { return imageAppearance(r) && presentedStem.contains(r.target); })) presentedKey.text = localStemKey(presentedStem);
        if (questionArtwork && changed.some(function (r) { return questionArtwork.stem.contains(r.target) && (r.type === 'childList' || r.type === 'attributes'); })) syncQuestionArt();
        var visibilityChange = changed.some(function (r) {
          return r.type === 'attributes' && /^(class|style|hidden|inert|aria-hidden|type)$/.test(r.attributeName);
        });
        if (visibilityChange && refreshVisibleBindings(q)) return;
        if (!manualBindings.length) return;
        var menus = new Set();
        changed.forEach(function (rec) {
          var target = rec.target.nodeType === 1 ? rec.target : rec.target.parentElement;
          var select = target && target.closest('select');
          if (select) menus.add(select);
        });
        if (menus.size) manualBindings.forEach(function (binding) { if (menus.has(binding.node)) binding.optionsDirty = true; });
        var semantics = changed.some(function (rec) {
          return rec.type !== 'attributes' || /^(class|style|hidden|inert|aria-hidden|src|srcset|alt|title)$/.test(rec.attributeName) ||
            manualInputAttributes.indexOf(rec.attributeName) !== -1 || manualSemanticAttributes.indexOf(rec.attributeName) !== -1 || manualKeyboardAttributes.indexOf(rec.attributeName) !== -1;
        });
        var styles = new Map();
        if (semantics) manualBindings.forEach(function (binding) { syncManualSemantics(binding, false, styles); });
        syncManualBindings(styles);
      });
      manualObserver.observe(node, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: manualWatchAttributes.concat(['data-qtype','data-question-type','src','srcset','alt','title']) });
      if (manualBindings.some(function (b) { return !b.choice && b.node.tagName !== 'SELECT'; })) {
        var parents = new Set();
        for (var p = node.parentElement; p; p = p.parentElement) parents.add(p);
        manualBindings.forEach(function (binding) { if (binding.node.form && !node.contains(binding.node.form)) parents.add(binding.node.form); });
        parents.forEach(function (parent) {
          manualObserver.observe(parent,{attributes:true,attributeFilter:['autocapitalize','autocorrect','spellcheck','lang','dir']});
        });
      }
    }

    function manualNativeFallback(q, label, legacy, preferred) {
      var section = el('div', 'mse-question-native');
      section.setAttribute('data-mse', 'question-native');
      section.setAttribute('role', 'group');
      var text = el('p', '', displayStatus(label || 'Use the original question controls.'));
      if (legacy) text.setAttribute('data-mse', 'question-unsupported');
      section.appendChild(text);
      var button = el('button', 'btn', 'Open original controls');
      button.type = 'button';
      button.setAttribute('data-mse', 'native-controls');
      button.disabled = !q || !q.node || !q.node.isConnected;
      button.addEventListener('click', function () {
        if (!q.node || !q.node.isConnected) return;
        closePop(false);
        var scope = preferred && nativeVisible(q, preferred) ? preferred : q.node.querySelector('.formulation') || q.node;
        var selector = 'input, textarea, select, button, iframe, a[href][role="button"], [tabindex], [contenteditable]';
        var candidates = scope.matches(selector) ? [scope] : [];
        candidates = candidates.concat(Array.prototype.slice.call(scope.querySelectorAll(selector)));
        var field = candidates.find(function (candidate) {
          if (candidate.closest('.info, .outcome, .comment, .history') || /^(hidden|submit|reset|image)$/.test(candidate.type)) return false;
          return (candidate.tabIndex >= 0 || candidate.isContentEditable) && nativeVisible(q, candidate) && !nativeDisabled(candidate);
        });
        var target = field || q.node;
        if (!field && !target.hasAttribute('tabindex')) {
          target.setAttribute('tabindex', '-1');
          target.addEventListener('blur', function () {
            if (target.getAttribute('tabindex') === '-1') target.removeAttribute('tabindex');
          }, { once: true });
        }
        try { target.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' }); }
        catch (e) { target.scrollIntoView(); }
        try { target.focus({ preventScroll: true }); } catch (e) { target.focus(); }
      });
      section.appendChild(button);
      body.appendChild(N(section));
    }

    function manualTextFamily(q) {
      return !!q && /^(calculated|calculatedsimple|essay|gapfill|multianswer|numerical|shortanswer)$/.test(q.type);
    }
    function extraManualInputs(q, selector) {
      if (!manualTextFamily(q) || !q.node) return [];
      var scope = q.node.querySelector('.formulation');
      if (!scope) return [];
      return Array.prototype.filter.call(scope.querySelectorAll(selector), function (node) {
        if (!node.closest('.answer,.qtext,.ablock') || node.closest('.info,.outcome,.comment,.history,.submitbtns') || nativeWidget(node)) return false;
        if (/_:flagged|_:sequencecheck|_:qaid|_:qubaid/.test(node.name || '')) return false;
        var hint = (node.getAttribute('autocomplete') || '').toLowerCase().trim();
        return !hint || hint === 'off' || hint === 'on';
      });
    }
    function localPresentationFields(q) {
      var base = q && Array.isArray(q.controls) ? q.controls : [];
      var extra = extraManualInputs(q, 'input:not([type]),input[type=""]').filter(function (node) {
        return node.type === 'text' && !base.some(function (c) { return c.node === node; });
      });
      if (!extra.length) return base;
      return base.concat(extra.map(function (node) { return {kind:'text',node:node,label:null}; })).sort(function (a,b) {
        if (!a.node || !b.node || a.node === b.node) return 0;
        return a.node.compareDocumentPosition(b.node) & 4 ? -1 : 1;
      });
    }
    function renderManualControls(q, slots, fields, styles) {
      var section = el('section', 'mse-manual-controls');
      section.setAttribute('data-mse', 'manual-controls');
      section.setAttribute('aria-label', 'Answer fields');
      section.appendChild(el('h3', 'mse-manual-heading', 'Answer fields'));
      var count = 0;
      fields.forEach(function (control, index) {
        if (!nativeField(q, control, styles)) return;
        var node = control.node;
        var tag = node.tagName.toLowerCase();
        var label = el('label', 'mse-manual-field');
        var fallback = fields.length === 1 ? 'Answer' : 'Field ' + (index + 1);
        var caption = el('span', 'mse-manual-label', control.label || fallback);
        caption.dir = 'auto';
        caption.id = 'mse-field-' + panelSequence + '-' + index;
        label.appendChild(caption);
        var mirror = el(tag, 'mse-manual-editor');
        mirror.setAttribute('aria-labelledby', caption.id);
        if (tag === 'input') mirror.type = node.type;
        mirror.setAttribute('data-mse', tag === 'select' ? 'manual-select' : tag === 'textarea' ? 'manual-textarea' : 'manual-input');
        mirror.setAttribute('data-mse-field-index', String(index));
        if (tag === 'textarea') mirror.rows = Math.max(2, Math.min(5, node.rows || 3));
        label.appendChild(mirror);
        section.appendChild(label);
        var binding = {q:q, node:node, mirror:mirror, control:control, caption:caption, fallback:fallback, slot:slots && slots.get(node)};
        syncManualSemantics(binding, true, styles);
        manualBindings.push(binding);
        count += 1;
        function edit(ev) {
          if (!nativeField(q, control) || nativeDisabled(node) || manualReadOnly(node)) { syncManualBinding(binding); return; }
          if (tag === 'select') {
            if (ev.type !== 'change') return;
            var desired = Array.prototype.map.call(mirror.options, function (o) { return !!o.selected; });
            var oldSignature = binding.signature;
            mirrorSelectOptions(binding, true);
            if (oldSignature !== binding.signature || desired.length !== node.options.length) { syncManualBinding(binding); return; }
            if (node.multiple) {
              Array.prototype.forEach.call(node.options, function (o, i) { if (!nativeOptionDisabled(o)) o.selected = desired[i]; });
            } else {
              var index = desired.indexOf(true);
              if (index < 0 || nativeOptionDisabled(node.options[index])) { syncManualBinding(binding); return; }
              node.selectedIndex = index;
            }
            node.dispatchEvent(new win.Event('input', { bubbles: true }));
            node.dispatchEvent(new win.Event('change', { bubbles: true }));
          } else {
            var value = mirror.value;
            if (ev.type === 'input' || value !== node.value) {
              node.value = value;
              if (ev.type === 'change') node.dispatchEvent(new win.Event('input', { bubbles: true }));
            }
            node.dispatchEvent(new win.Event(ev.type, { bubbles: true }));
          }
          queueManualSync();
        }
        if (tag !== 'select') mirror.addEventListener('input', edit);
        mirror.addEventListener('change', edit);
      });
      if (count) {
        body.appendChild(N(section));
        syncManualBindings(styles);
      }
      return count;
    }

    function inlineQuestionStem(q, presentationFields, styles) {
      if (!q || !q.node || (q.type !== 'multianswer' && q.type !== 'gapselect')) return null;
      var stem = q.node.querySelector('.qtext');
      if (!stem || !stem.querySelector('input:not([type="hidden"]), select, textarea')) return null;
      var slots = new Map(), fields = new Set();
      presentationFields.forEach(function (control) {
        if (stem.contains(control.node) && nativeField(q, control, styles)) fields.add(control.node);
      });
      if (!fields.size) return null;
      var parts = [];
      function visit(n) {
        if (n.nodeType === 3) { parts.push(n.nodeValue); return; }
        if (n.nodeType !== 1) return;
        if (n.matches('script, style, [hidden], [inert], [aria-hidden="true"], .accesshide, .visually-hidden, .sr-only, .MathJax_Preview, .katex-html')) return;
        if (fields.has(n)) {
          var slot = slots.size + 1;
          slots.set(n, slot);
          parts.push('[' + slot + ']');
          return;
        }
        if (n.matches('input, select, textarea, button')) return;
        var block = /^(BR|HR|DIV|P|TR|TD|TH|LI|DD|DT|BLOCKQUOTE|H[1-6]|TABLE|SECTION|ARTICLE)$/.test(n.tagName);
        if (block) parts.push(' ');
        for (var c = n.firstChild; c; c = c.nextSibling) visit(c);
        if (block) parts.push(' ');
      }
      visit(stem);
      return slots.size ? {text:parts.join('').replace(/\s+/g,' ').trim(),slots:slots} : null;
    }

    function syncQuestionArt(sharedStyles) {
      var b = questionArtwork;
      if (!b || !b.stem.isConnected) return;
      var seen = new Set(), pictures = [], styles = sharedStyles || new Map();
      Array.prototype.some.call(b.stem.querySelectorAll('img'), function (img) {
        var source = img.currentSrc || img.getAttribute('src') || img.getAttribute('srcset');
        if (source && !seen.has(source) && !img.closest('.icon,.feedback,.outcome,.comment,.history,[role="presentation"],[role="none"]') && nativeVisible(b.q,img,styles)) {
          seen.add(source); pictures.push(img);
        }
        return pictures.length === 4;
      });
      var signature = JSON.stringify(pictures.map(function (img) { return [img.currentSrc || img.src, img.alt, img.complete, img.naturalWidth, img.naturalHeight]; }));
      if (b.signature === signature && b.pictures.length === pictures.length && pictures.every(function (img,i) { return img === b.pictures[i]; })) return;
      b.pictures = pictures; b.signature = signature; b.group.textContent = '';
      if (!pictures.length) { b.group.remove(); return; }
      if (!b.group.parentNode) b.section.appendChild(b.group);
      pictures.forEach(function (img) {
        var thumb = img.complete && imagePreview(img,'mse-question-image',112,64);
        if (thumb) { b.group.appendChild(thumb); return; }
        var text = img.complete ? 'Image unavailable' : 'Loading image…';
        var status = el('span','mse-image-unavailable',text);
        if (img.alt) { status.setAttribute('role','img'); status.setAttribute('aria-label', text + ': ' + img.alt.slice(0,200)); }
        b.group.appendChild(status);
      });
    }

    function copyQuestionMath(source) {
      var ns = 'http://www.w3.org/1998/Math/MathML', count = 0;
      function copy(node,depth) {
        if (++count > 300 || depth > 30 || node.namespaceURI !== ns) return null;
        var name = node.localName;
        if (name === 'semantics') {
          var first = node.firstElementChild;
          return first ? copy(first,depth+1) : null;
        }
        if (!/^(math|mrow|mi|mn|mo|mtext|ms|mfrac|msqrt|mroot|msub|msup|msubsup|munder|mover|munderover|mtable|mtr|mtd)$/.test(name)) return null;
        var target = doc.createElementNS(ns,name);
        if (/^(rtl|ltr)$/.test(node.getAttribute('dir'))) target.setAttribute('dir',node.getAttribute('dir'));
        var styling = node.getAttribute('mathvariant');
        if (styling && /^(normal|bold|italic|bold-italic|double-struck|fraktur|bold-fraktur|script|bold-script|sans-serif|bold-sans-serif|sans-serif-italic|sans-serif-bold-italic|monospace)$/.test(styling)) target.setAttribute('mathvariant',styling);
        var attrs = node.attributes;
        for (var i=0;i<attrs.length;i++) {
          var a=attrs[i], key=a.localName, value=a.value;
          if (/^(stretchy|symmetric|largeop|movablelimits|accent|accentunder|fence|separator)$/.test(key) && /^(true|false)$/.test(value)) target.setAttribute(key,value);
          else if (/^(rowspan|columnspan)$/.test(key) && /^[1-9]$/.test(value)) target.setAttribute(key,value);
          else if (key === 'linethickness' && /^(0|[01](?:\.\d{1,2})?(?:px|em|ex|pt)|thin|medium|thick)$/.test(value)) target.setAttribute(key,value);
          else if (/^(bevelled|linethickness|notation|rowspan|columnspan|lquote|rquote)$/.test(key)) return null;
        }
        if (/^(mi|mn|mo|mtext|ms)$/.test(name)) {
          if (node.childElementCount || node.textContent.length > 512) return null;
          target.textContent=node.textContent;return target;
        }
        for (var n=node.firstElementChild;n;n=n.nextElementSibling) {
          var part=copy(n,depth+1);if (!part) return null;target.appendChild(part);
        }
        return target;
      }
      return source && copy(source,0);
    }

    function formatQuestionNotation(q,slots,title,section,styles) {
      var stem = q.node && q.node.querySelector('.qtext');
      var selector = 'math,.katex,mjx-container,.MathJax,.MathJax_SVG,.MathJax_CHTML,sup,sub';
      if (!stem || !stem.querySelector(selector)) return;
      var fragment=doc.createDocumentFragment(),fallback=null,count=0,chars=0,over=false;
      function text(parent,string) { chars+=string.length;if (chars>16000) { over=true; return; } parent.appendChild(doc.createTextNode(string)); }
      function visit(n,parent,depth) {
        if (over) return;
        if (++count>3500 || depth>70) {over=true;return;}
        if (n.nodeType===3) {text(parent,n.nodeValue);return;}
        if (n.nodeType!==1 || n.matches('script,style,[hidden],[inert],[aria-hidden="true"],.accesshide,.visually-hidden,.sr-only,.MathJax_Preview,.katex-html,annotation,annotation-xml')) return;
        if (n !== stem) {
          var style=styles && styles.get(n);
          if (!style) { style=win.getComputedStyle(n);if(styles)styles.set(n,style); }
          if (style.display==='none' || style.visibility==='hidden' || style.visibility==='collapse' || style.opacity==='0' || style.contentVisibility==='hidden') return;
        }
        if (slots && slots.has(n)) {text(parent,'['+slots.get(n)+']');return;}
        if (n.matches('input,select,textarea,button,iframe,canvas,svg,template')) return;
        if (n.matches('math,.katex,mjx-container,.MathJax,.MathJax_SVG,.MathJax_CHTML')) {
          if (!nativeVisible(q,n,styles)) return;
          var source=n.localName==='math'?n:n.querySelector('.katex-mathml math,mjx-assistive-mml math,.MJX_Assistive_MathML math');
          var copy=copyQuestionMath(source);
          if (copy) {
            var span=el('span','mse-inline-math');span.dir=source.getAttribute('dir')==='rtl'?'rtl':'ltr';
            var spoken=source.getAttribute('aria-label') || n.getAttribute('aria-label');
            if(spoken)copy.setAttribute('aria-label',spoken.slice(0,600));
            span.appendChild(copy);parent.appendChild(span);return;
          }
          var label=(n.getAttribute('aria-label') || source && (source.getAttribute('alttext') || source.getAttribute('aria-label')) || '').trim();
          if (label) text(parent,label.slice(0,600));
          else {text(parent,'[Formula]');if(!fallback)fallback=n;}
          return;
        }
        if (n.matches('sub,sup')) {
          if (!nativeVisible(q,n,styles)) return;
          var next=el(n.localName);parent.appendChild(next);parent=next;
        }
        var block=/^(BR|HR|DIV|P|TR|TD|TH|LI|DD|DT|BLOCKQUOTE|H[1-6]|TABLE|SECTION|ARTICLE)$/.test(n.tagName);
        if (block) text(parent,' ');
        for (var c=n.firstChild;c;c=c.nextSibling) visit(c,parent,depth+1);
        if (block) text(parent,' ');
      }
      visit(stem,fragment,0);
      title.textContent='';
      if (over) { fallback=stem;title.textContent='View this question on the original page.'; }
      else { title.appendChild(fragment);if(!title.textContent.trim() && !title.querySelector('math')) title.textContent='Question text not available'; }
      if(!fallback)return;
      var button=el('button','btn','View original notation');button.type='button';button.setAttribute('data-mse','original-notation');
      button.addEventListener('click',function(){
        if(!fallback.isConnected || !q.node.contains(fallback))return;
        closePop(false);
        if(!fallback.hasAttribute('tabindex')) {fallback.setAttribute('tabindex','-1');fallback.addEventListener('blur',function(){if(fallback.getAttribute('tabindex')==='-1')fallback.removeAttribute('tabindex');},{once:true});}
        try{fallback.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});}catch(e){fallback.scrollIntoView();}
        try{fallback.focus({preventScroll:true});}catch(e){fallback.focus();}
      });
      section.appendChild(button);
    }

    function questionTextBlock(q, fields, styles) {
      var text = q && typeof q.text === 'string' ? q.text.trim() : '';
      if (!q) return;
      var inline = inlineQuestionStem(q, fields, styles);
      if (inline) text = inline.text;
      var section = el('section', 'mse-question');
      section.setAttribute('data-mse', 'question-list');
      section.setAttribute('aria-label', 'Current question');
      var title = el('p', 'mse-question-text', text || 'Question text not available');
      title.setAttribute('data-mse', 'question-text');
      title.setAttribute('dir', 'auto');
      section.appendChild(title);
      formatQuestionNotation(q,inline && inline.slots,title,section,styles);
      var stem = q.node && q.node.querySelector('.qtext');
      if (stem) {
        questionArtwork = {q:q,stem:stem,section:section,group:el('div','mse-question-images'),pictures:[]};
        syncQuestionArt(styles);
        body.appendChild(section);
        return inline && inline.slots;
      }
      var images = Array.isArray(q.images) ? q.images.slice(0, 4) : [];
      var bySource = images.length ? loadedQuestionImages(q) : null;
      var previews = el('div', 'mse-question-images');
      images.forEach(function (src, i) {
        if (images.indexOf(src) !== i) return;
        var thumb = imagePreview(bySource.get(src), 'mse-question-image', 112, 64);
        if (thumb) previews.appendChild(thumb);
      });
      if (previews.firstChild) section.appendChild(previews);
      if (images.length && !previews.firstChild) section.appendChild(el('p', 'mse-image-unavailable', 'Image unavailable'));
      body.appendChild(section);
      return inline && inline.slots;
    }

    function questionMessage(text, code) {
      var row = el('div', 'empty', displayStatus(text));
      row.setAttribute('data-mse', code);
      row.setAttribute('role', code === 'question-error' ? 'alert' : 'status');
      body.appendChild(N(row));
    }

    function viewAnswers() {
      var q = state.question, styles = new Map();
      var presentationFields = localPresentationFields(q);
      var slots = questionTextBlock(q, presentationFields, styles);
      if (state.loading && !state.error) {
        var activity = el('div', 'row');
        activity.setAttribute('data-mse', 'loading-status');
        activity.setAttribute('role', 'status');
        activity.appendChild(el('span', 'dot'));
        activity.appendChild(el('span', 'txt', 'Loading'));
        body.appendChild(N(activity, 0));
      }
      if (!q) {
        if (state.error) { questionMessage(state.error, 'question-error'); return; }
        if (state.loading) return;
        questionMessage('no question on this page', 'question-empty');
        if (!win.MSEBridge || !win.MSEBridge.url()) {
          body.appendChild(N(gatewaySettingsRow(), 1));
        }
        return;
      }
      if (q.type === 'description') {
        questionMessage('Information only. No answer field.', 'question-description');
        return;
      }
      if (Object.prototype.hasOwnProperty.call(NATIVE_QUESTION_TYPES, q.type)) {
        manualNativeFallback(q, NATIVE_QUESTION_TYPES[q.type] + ' in the original question.', !q.supported);
        if (aiAllowed()) appendAi(q);
        return;
      }
      if (!Object.prototype.hasOwnProperty.call(TYPE_INFO, q.type) && q.type !== 'randomsamatch') {
        manualNativeFallback(q, 'Use the original question: ' + q.type + '.', true);
        if (aiAllowed()) appendAi(q);
        return;
      }
      var manualCount = renderManualControls(q, slots, presentationFields, styles);
      var hasManualCandidates = presentationFields.some(function (control) {
        return /^(select|text|number)$/.test(control.kind) && control.node && q.node && q.node.contains(control.node);
      });
      var custom = q.node && Array.prototype.find.call(q.node.querySelectorAll('[role="combobox"]:not(select), [role="listbox"]:not(select), [contenteditable]:not([contenteditable="false"]), .editor_atto_content, .ace_editor, .CodeMirror, .tox-edit-area'), function (candidate) { return nativeVisible(q, candidate); });
      var files = q.type === 'essay' && q.node && Array.prototype.find.call(q.node.querySelectorAll('.filemanager, .filepicker, input[type="file"]'), function (candidate) { return nativeVisible(q, candidate); });
      var specialized = extraManualInputs(q, 'input[type="date"],input[type="time"],input[type="month"],input[type="week"],input[type="datetime-local"],input[type="color"],input[type="range"],input[type="email"],input[type="tel"],input[type="url"]').find(function (node) { return nativeVisible(q,node); });
      var hostControl = custom || files || specialized;
      if (hostControl) manualNativeFallback(q, custom ? 'This field uses the page editor.' : files ? 'Attach files on the original page.' : 'Use this field on the original page.', false, hostControl);
      if (q.supported && hasManualCandidates && !manualCount && !hostControl) manualNativeFallback(q, 'No visible answer fields.', false);
      if (!q.supported) {
        if (!manualCount && !hostControl) manualNativeFallback(q, 'Use the original question: ' + q.type + '.', true);
        if (aiAllowed()) appendAi(q);
        return;
      }
      if (state.error === 'options not captured' || ((q.type === 'multichoice' || q.type === 'multichoiceset' || q.type === 'truefalse' || q.type === 'calculatedmulti') && (!q.answers || !q.answers.length))) {
        if (!state.loading || state.error) questionMessage('options not captured', 'question-error');
        return;
      }
      if (state.error) {
        questionMessage(state.error, 'question-error');
        var again = press(el('button', 'btn', 'retry'), function () {
          state.error = null;
          load();
        });
        body.appendChild(N(again, 1));
        if (aiAllowed()) appendAi(q);
        return;
      }
      var rows = (state.rows || []).slice();
      if (!rows.length && q.answers.length) rows = q.answers.map(function (answer) { return {label:answer.text, correctness:0}; });
      if (!hasManualCandidates && !rows.length && q.controls.some(function (c) { return c.kind === 'select'; })) {
        var selects = q.controls.filter(function (c) { return c.kind === 'select'; });
        if (selects.length === 1) {
          Array.prototype.forEach.call(selects[0].node.options, function (o) {
            if (!isPlaceholderOption(o)) rows.push({label:o.textContent.trim(), selectIndex:0, correctness:0});
          });
        } else {
          selects.forEach(function (c, index) {
            var lbl = c.label || ('Item ' + (index + 1));
            rows.push({ label: lbl, prompt: lbl, selectIndex: index, correctness: 0 });
          });
        }
      }

      if (hasManualCandidates && rows.length) rows = rows.filter(function (row) {
        if (row.agent || row.fullAnswer || row.correctness > 0 || row.count || row.share != null) return true;
        return q.answers.some(function (answer) { return answer.input && answer.text === row.label; });
      });
      var choices = q.answers.filter(function (answer) { return answer.kind === 'choice' && answer.input && /^(checkbox|radio)$/.test(answer.input.type); });
      if (rows.length === choices.length && rows.every(function (row, i) {
        return !row.agent && !row.fullAnswer && !(row.correctness > 0) && row.label === choices[i].text;
      })) {
        rows = rows.map(function (row, i) { return Object.assign({}, row, { manualNode: choices[i].input }); });
      }

      if (state.agent && state.agent.state === 'ok') {
        var pickedRows = rows.filter(function (r) { return r.agent || r.agentPick; });
        if (pickedRows.length) {
          rows = pickedRows;
        }
      }
      if (!rows.length) {
        if (!state.loading && !hasManualCandidates && !hostControl) body.appendChild(N(el('div', 'empty', 'no answers yet')));
      } else {
        var list = el('div', 'group');
        var imageSources = q.answers.some(function (answer) { return !!answer.imgSrc; }) ? loadedQuestionImages(q) : new Map();
        body.appendChild(N(list, 0));
        rows.slice(0, 40).forEach(function (r, i) {
          var a = el('button', 'ans press' + (r.agent ? ' agent' : '') + (r.correctness > 0 ? ' best' : ''));
          a.setAttribute('type', 'button');
          var mark = el('span', 'mark' + (r.agent ? ' agent' : ''));
          a.appendChild(mark);
          var check = manualChoice(q, r);
          var localChoice = check && q.node && q.node.contains(check);
          var preview = !localChoice && choiceImage(q, r, imageSources);
          if (preview) a.appendChild(preview);
          var caption = el('span', 'lbl', r.label);
          caption.setAttribute('dir','auto');
          if (!localChoice && !preview && q.answers.some(function(answer) {return !!answer.imgSrc && typeof answer.text === 'string' && answer.text.trim() === String(r.label || '').trim();})) caption.appendChild(el('small', 'mse-image-unavailable', ' Image preview unavailable'));
          a.appendChild(caption);
          if (!r.agent) {
            if (r.share != null) a.appendChild(el('span', 'pct', r.share + '%'));
            else if (r.count) a.appendChild(el('span', 'pct', r.count + '×'));
          }
          if (r.agent) {
            var tag = el('span', 'tag agent', 'agent');
            a.appendChild(tag);
            var outline=doc.createElementNS('http://www.w3.org/2000/svg','svg');
            outline.setAttribute('class','mse-agent-outline');
            outline.setAttribute('aria-hidden','true');outline.setAttribute('focusable','false');
            var frame=doc.createElementNS('http://www.w3.org/2000/svg','rect');
            frame.setAttribute('x','.5');frame.setAttribute('y','.5');frame.setAttribute('width','99%');frame.setAttribute('height','97%');frame.setAttribute('rx','8');
            outline.appendChild(frame);a.appendChild(outline);
          }
          var resultUnsafe = !check && (r.agent || r.fullAnswer || r.correctness > 0 || r.count || r.share != null) && (q.controls.some(function (control) {
            return /^(select|text|number)$/.test(control.kind) && control.node && !nativeEditable(q, control.node);
          }) || choices.some(function (choice) { return choice.text === r.label && !nativeEditable(q, choice.input); }));
          if (check) {
            var choiceBinding = {q:q, node:check, mirror:a, choice:true, choiceCaption:localChoice ? caption : null};
            manualBindings.push(choiceBinding);
            if (localChoice) syncChoiceArt(choiceBinding,styles);
          } else if (r.correctness > 0 || (r.agent && state.tappedPicks && state.tappedPicks[r.label])) {
            a.classList.add('lit', 'applied');
            a.setAttribute('data-lit', 'true');
          } else if (r.closestMatch) {
            a.classList.add('closest-match');
          }
          if (resultUnsafe) a.disabled = true;
          a.addEventListener('click', function () {
            if (check) {
              if (!nativeEditable(q, check)) return;
              flash(a);
              check.click();
              queueManualSync();
              return;
            }
            if (resultUnsafe || q.controls.some(function (control) {
              return /^(select|text|number)$/.test(control.kind) && control.node && !nativeEditable(q, control.node);
            }) || choices.some(function (choice) { return choice.text === r.label && !nativeEditable(q, choice.input); })) return;
            if (!r.agent && !r.fullAnswer && !(r.correctness > 0) && choices.some(function (answer) { return answer.text === r.label; })) return;
            flash(a);
            a.setAttribute('data-lit', 'true');
            win.setTimeout(function () {
              var res = applyAnswer(q, r);
              if (res.ok) {
                a.classList.add('lit', 'applied');
                a.setAttribute('data-lit', 'true');
                if (r.agent) {
                  state.tappedPicks = state.tappedPicks || {};
                  state.tappedPicks[r.label] = true;
                  if (res.how === 'multi' || (q.type === 'match' || q.type === 'matching')) {
                    (state.rows || []).forEach(function (rowItem) {
                      state.tappedPicks[rowItem.label] = true;
                    });
                  }
                  var allDone = state.agentPicks && state.agentPicks.length && state.agentPicks.every(function (p) {
                    return state.tappedPicks[p];
                  });
                  if (allDone || res.how === 'multi' || (q.type === 'match' || q.type === 'matching')) setBadge(0);
                  if (!state.agentPicks || state.agentPicks.length <= 1) {
                    closePop();
                  }
                } else {
                  setBadge(0);
                  closePop();
                }
              } else {
                if (q.type === 'match' || q.type === 'matching') {
                  closePop();
                } else {
                  state.error = 'not in the form';
                  render();
                }
              }
            }, 60);
          });
          list.appendChild(N(a, i));
        });
        if (rows.length > 40) manualNativeFallback(q, 'More choices are available in the original question.', false);
        syncManualBindings(styles);
      }
      if (state.agentUnmatched) {
        var unmatchedRow = el('div', 'row agent-unmatched-row');
        unmatchedRow.setAttribute('data-mse', 'agent-unmatched');
        unmatchedRow.appendChild(el('span', 'dot warn'));
        unmatchedRow.appendChild(el('span', 'txt', 'agent suggests: ' + state.agentUnmatched + ' (not in options)'));
        body.appendChild(N(unmatchedRow, 1));
      }
      var dbgRow = debugQueueIndicator();
      if (dbgRow) body.appendChild(N(dbgRow, 1));
      if ((aiAllowed() || !win.MSEBridge || !win.MSEBridge.url()) && (!state.agent || state.agent.state !== 'ok')) appendAi(q);
    }

    function actionIcon(stage) {
      var s = String(stage || '').toLowerCase();
      var svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('width', '14');
      svg.setAttribute('height', '14');
      svg.setAttribute('fill', 'none');
      svg.setAttribute('stroke', 'currentColor');
      svg.setAttribute('stroke-width', '1.8');
      svg.setAttribute('stroke-linecap', 'round');
      svg.setAttribute('stroke-linejoin', 'round');
      svg.setAttribute('class', 'action-icon');

      if (s.indexOf('image') >= 0) {
        var p1 = doc.createElementNS('http://www.w3.org/2000/svg', 'path');
        p1.setAttribute('d', 'M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z');
        var c1 = doc.createElementNS('http://www.w3.org/2000/svg', 'circle');
        c1.setAttribute('cx', '12'); c1.setAttribute('cy', '12'); c1.setAttribute('r', '3');
        svg.appendChild(p1); svg.appendChild(c1);
        svg.classList.add('eye-icon');
      } else if (s.indexOf('writing') >= 0 || s.indexOf('write') >= 0 || s.indexOf('answer') >= 0) {
        var p2 = doc.createElementNS('http://www.w3.org/2000/svg', 'path');
        p2.setAttribute('d', 'M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z');
        svg.appendChild(p2);
        svg.classList.add('pencil-icon');
      } else if (s.indexOf('query') >= 0 || s.indexOf('send') >= 0 || s.indexOf('receiving') >= 0 || s.indexOf('response') >= 0) {
        var p0 = doc.createElementNS('http://www.w3.org/2000/svg', 'path');
        p0.setAttribute('d', 'M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83');
        svg.appendChild(p0);
        svg.classList.add('network-icon');
      } else {
        var p3 = doc.createElementNS('http://www.w3.org/2000/svg', 'path');
        p3.setAttribute('d', 'M9.5 2A4.5 4.5 0 0 0 5 6.5c0 0.41 0.06 0.8 0.16 1.18A4 4 0 0 0 3 11a4 4 0 0 0 2 3.46 4.5 4.5 0 0 0 4.5 4.54H10V2h-.5zM14.5 2A4.5 4.5 0 0 1 19 6.5c0 0.41 0.06 0.8 0.16 1.18A4 4 0 0 1 21 11a4 4 0 0 1-2 3.46 4.5 4.5 0 0 1-4.5 4.54H14V2h.5zM10 7h4M10 12h4M10 16h4');
        svg.appendChild(p3);
        svg.classList.add('brain-icon');
      }
      return svg;
    }



    function appendAi(q) {
      if (!win.MSEBridge || !win.MSEBridge.url()) {
        body.appendChild(N(gatewaySettingsRow(), 1));
        return;
      }
      var ai = state.agent || { state: 'idle' };
      if (renderAgentProgress(ai)) return;
      if (ai.coreEnded || ai.state === 'retry' || ai.state === 'reconnecting') return;
      if (ai.state === 'error') {
        if (isGatewayUnconfigured(ai.text)) {
          body.appendChild(N(gatewaySettingsRow(), 1));
          return;
        }
        var errRow = el('div', 'row err-row press');
        errRow.appendChild(el('span', 'dot bad'));
        errRow.appendChild(el('span', 'txt', displayStatus('agent: ' + (ai.text || 'no response'))));
        errRow.addEventListener('click', function () {
          flash(errRow);
          runAgent(false);
        });
        body.appendChild(N(errRow, 1));
        return;
      }
      if (ai.state === 'ok') return;
      var a = el('button', 'ans press ai');
      a.setAttribute('type', 'button');
      a.appendChild(el('span', 'mark'));
      a.appendChild(el('span', 'lbl', 'ask the agent'));

      a.appendChild(el('span', 'tag', 'AI'));
      a.addEventListener('click', function () {
        flash(a);
        runAgent(false);
      });
      body.appendChild(N(a, 1));
    }


    function agentStrip() {
      var st = state.agent || { state: 'idle' };
      var row = el('div', 'row');
      row.appendChild(el('span', 'dot ' + (st.state === 'ok' ? 'ok' : st.state === 'error' ? 'bad' : st.state === 'retry' || st.state === 'running' ? 'warn' : '')));
      var txt;
      if (st.state === 'idle') txt = 'agent: not asked';
      else if (agentIsWorking(st)) txt = agentActivityLabel(st);
      else if (st.state === 'ok') txt = 'agent: ' + (st.answer || '-');
      else if (st.state === 'retry') txt = 'agent busy · retry in ' + st.retryIn + ' s';
      else txt = 'agent: ' + (st.text || 'error');
      row.appendChild(el('span', 'txt', st.state === 'ok' ? txt : displayStatus(txt)));
      return row;
    }

    function downscaleDataUrl(dataUrl, maxDim) {
      return new Promise(function (resolve) {
        if (!win.Image || !doc.createElement) { resolve(dataUrl); return; }
        var im = new win.Image();
        im.onload = function () {
          var w = im.naturalWidth || im.width;
          var h = im.naturalHeight || im.height;
          if (!w || !h || (w <= maxDim && h <= maxDim && dataUrl.length < 200000)) {
            resolve(dataUrl);
            return;
          }
          var scale = Math.min(maxDim / w, maxDim / h, 1);
          var nw = Math.max(1, Math.round(w * scale));
          var nh = Math.max(1, Math.round(h * scale));
          try {
            var canvas = doc.createElement('canvas');
            canvas.width = nw;
            canvas.height = nh;
            var ctx = canvas.getContext('2d');
            if (!ctx) { resolve(dataUrl); return; }
            ctx.drawImage(im, 0, 0, nw, nh);
            var resized = canvas.toDataURL('image/jpeg', 0.85);
            resolve(resized && resized.length < dataUrl.length ? resized : dataUrl);
          } catch (_) {
            resolve(dataUrl);
          }
        };
        im.onerror = function () { resolve(dataUrl); };
        im.src = dataUrl;
      });
    }

    function questionImages(q) {
      var allImgs = Array.prototype.slice.call(q.node.querySelectorAll('.qtext img, .answer img, .formulation img'));
      var images = allImgs.filter(function (img) {
        if (img.classList.contains('icon') || img.classList.contains('emoticon') || img.classList.contains('questionflagimage')) return false;
        var src = img.currentSrc || img.getAttribute('src') || img.src || '';
        if (/\/theme\/image\.php\//i.test(src) || /pix\/[st]\//i.test(src)) return false;
        return true;
      });
      if (images.length > 5) return Promise.reject(new Error('too many images'));
      return Promise.all(images.map(function (img, index) {
        var src = img.currentSrc || img.src || '';
        var source = src.indexOf('data:image/') === 0 ? Promise.resolve(src) : (function () {
          var u; try { u = new URL(src, win.location.href); } catch (_) { throw new Error('invalid image url'); }
          if (u.origin !== win.location.origin) throw new Error('external image unavailable');
          return debugAuxFetch(u.href, {credentials:'same-origin'}).then(function (response) {
            if (!response.ok) throw new Error('image unavailable');
            return response.blob();
          }).then(function (blob) {
            if (!blob || blob.size > 2500000) throw new Error('image too large (>2.5MB)');
            return new Promise(function (resolve, reject) {
              var reader = new FileReader(); reader.onload = function () { resolve(String(reader.result || '')); };
              reader.onerror = function () { reject(new Error('image unreadable')); }; reader.readAsDataURL(blob);
            });
          });
        })();
        return source.then(function (rawUrl) {
          return downscaleDataUrl(rawUrl, 1024);
        }).then(function (data) {
          if (!data || !/^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/i.test(data)) throw new Error('image format unsupported');
          if (data.length > 800000) throw new Error('image too large (>512KB)');
          var related = q.answers.filter(function (a) { return a.input && a.input.parentNode && a.input.parentNode.contains(img); })[0];
          return {data:data, label:related ? 'option: ' + related.text : 'question image ' + (index+1)};
        });
      })).then(function (all) {
        if (all.reduce(function (n, image) { return n + image.data.length; }, 0) > 1500000) throw new Error('images too large (over 1.5MB total)');
        return all;
      });
    }

    function runAgent(automatic, retryCount) {
      var q = state.question;
      if (!q) return;
      if ((q.type === 'multichoice' || q.type === 'multichoiceset' || q.type === 'truefalse') && (!q.answers || !q.answers.length)) {
        state.error = 'options not captured';
        logAdd('agent', false, 'options not captured for ' + q.type, { qtype: q.type, identity: q.identity });
        render();
        return;
      }
      if (state.agent && state.agent.state === 'running' && !retryCount) return;
      if (!win.MSEBridge || !win.MSEBridge.url()) {
        state.agent = { state: 'error', text: GATEWAY_UNCONFIGURED };
        render();
        return;
      }
      var attempt = retryCount || 0;
      if (attempt === 0) {
        state.agentUnmatched = null;
        state.error = null;
        if (state.agentTimer) { win.clearInterval(state.agentTimer); state.agentTimer = null; }
      }
      var stageText = attempt > 0 ? 'Reconnecting' : 'Sending request';
      state.agent = { state: 'running', stage: stageText, text: null, answer: null, reasoning: null, retryIn: null };
      var coreOwner = state.agent;
      var modelGateway = win.MSEBridge && win.MSEBridge.url && win.MSEBridge.url();
      coreOwner.corePhase = stageText;
      logAdd('stage', true, stageText);
      render();
      var t0 = Date.now();
      var STAGE_HARD_TIMEOUT_MS = 90000;
      var stageWatchdog = win.setTimeout(function () {
        if (state.agent && state.agent.state === 'running') {
          logAdd('stage', false, 'timeout: reasoning exceeded 90s');
          logAdd('agent', false, 'the agent did not answer in 90 s', { ms: Date.now() - t0 });
          state.agent = { state: 'error', text: 'the agent did not answer in 90 s', stage: null };
          render();
        }
      }, STAGE_HARD_TIMEOUT_MS);
      var fields = q.controls.map(function (c, idx) {
        if (c.kind === 'select') {
          return {
            kind: 'select',
            label: c.label || ('Dropdown ' + (idx + 1)),
            options: Array.prototype.filter.call(c.node.options, function (o) { return !isPlaceholderOption(o); }).map(function (o) { return textOf(o); })
          };
        }
        if (c.kind === 'place') return { kind: 'place', label: 'Blank ' + (c.placeNo || (idx + 1)) };
        return { kind: 'text', label: c.label || ('Input ' + (idx + 1)) };
      });
      var rawOptions = q.answers.map(function (a) { return a.text; });
      var sanitizedOptions = sanitizeOptions(rawOptions, q.text);
      var ctx = pageContext();
      Promise.resolve().then(function () { return questionImages(q); }).then(function (images) {
        showAgentStage(coreOwner, 'sending request', 'dispatch');
        return win.MSEBridge.agent({
          host: state.meta.host,
          identity: q.identity,
          question: q.text,
          type: q.type,
          options: sanitizedOptions,
          multiple: q.type === 'multichoiceset' || q.answers.some(function (a) { return a.input && a.input.type === 'checkbox'; }),
          fields: fields.length ? fields : null,
          selects: q.controls.filter(function (c) { return c.kind === 'select'; }).map(function (c) { return Array.prototype.filter.call(c.node.options, function (o) { return !isPlaceholderOption(o); }).map(function (o) { return textOf(o); }); }),
          placesCount: q.controls.filter(function (c) { return c.kind === 'place'; }).length,
          textCount: q.controls.filter(function (c) { return c.kind === 'text'; }).length,
          image: images && images.length ? images : null,
          context: ctx
        }, function (stage, source) {
          showAgentStage(coreOwner, stage, source);
        });
      }).then(function (res) {
        win.clearTimeout(stageWatchdog);
        coreOwner.coreEnded = true;
        var ms = Date.now() - t0;
        if (res.ok && res.answer) {
          logAdd('stage', true, 'ok');
          logAdd('agent', true, 'agent: ' + String(res.answer).slice(0, 40), { ms: ms });
          rememberResponseModel(res, modelGateway);
          if (typeof res.model === 'string' && res.model.trim()) {
            state.modelEpoch++;
            state.gatewayModel = res.model.trim();
            ls.set('mse.gateway.lastModel', res.model.trim());
          }
          applyAgentAnswer(res.answer, res.model, false);
          state.agent = { state: 'ok', answer: res.answer, model: res.model };
          render();
          debugTraffic({ kind:'agent', status:res.status, ms:res.ms });
          return;
        }
        if (res.code === 'agent_error' && (res.answer || res.bestMatch)) {
          var displayAns = res.answer || (res.bestMatch && res.bestMatch.option) || 'error';
          logAdd('agent', false, 'agent: ' + String(displayAns).slice(0, 40) + ' (not in options)', { ms: ms });
          applyAgentAnswer(displayAns, res.model, false, res.bestMatch);
          render();
          debugTraffic({ kind:'agent', status:res.status, ms:res.ms });
          return;
        }
        debugTraffic({ kind:'agent', status:res.status, ms:res.ms });
        var is429 = res.code === 'rate_limited' || res.status === 429;
        if (is429) {
          logAdd('agent', false, 'HTTP 429: rate limit hit · something went wrong', { ms: ms });
          startAutoreconnect(5, 'something went wrong');
          return;
        }
        if (res.code === 'network' && attempt < 2) {
          logAdd('agent', false, 'network glitch, retrying (' + (attempt + 1) + '/2)', { ms: ms });
          state.agent = { state: 'running', stage: 'network retry…' };
          render();
          win.setTimeout(function () {
            runAgent(automatic, attempt + 1);
          }, 800);
          return;
        }
        var isHttpErr = (res.status >= 400 && res.status < 600);
        var text = isHttpErr ? 'something went wrong'
          : res.code === 'timeout' ? 'the agent did not answer in 90 s'
          : res.code === 'network' ? 'request did not go out · check the network'
          : res.code === 'no_gateway' ? GATEWAY_UNCONFIGURED
          : res.code === 'unauthorized' || res.code === 'invalid_key' ? 'key not accepted'
          : res.code === 'device_pending' ? 'waiting for approval by id'
          : res.message ? 'agent error: ' + res.message
          : 'agent failed: ' + (res.code || 'error');
        logAdd('agent', false, 'HTTP ' + (res.status || res.code || 'err') + ': ' + (res.message || text), { ms: ms });
        if (isHttpErr) {
          startAutoreconnect(5, 'something went wrong');
        } else {
          state.agent = { state: 'error', text: text, stage: null };
          render();
        }
      }, function (error) {
        win.clearTimeout(stageWatchdog);
        if (error && error.name === 'AbortError') {
          var toText = 'the agent did not answer in 90 s';
          logAdd('agent', false, toText, { ms: Date.now() - t0 });
          state.agent = { state: 'error', text: toText, stage: null };
          render();
          return;
        }
        var isNet = error && /network|failed to fetch|offline/i.test(error.message);
        if (isNet && attempt < 2) {
          logAdd('agent', false, 'network glitch, retrying (' + (attempt + 1) + '/2)', { ms: Date.now() - t0 });
          state.agent = { state: 'running', stage: 'network retry…' };
          render();
          win.setTimeout(function () {
            runAgent(automatic, attempt + 1);
          }, 800);
          return;
        }
        if (isNet) {
          logAdd('agent', false, 'agent request failed: ' + String(error && error.message || 'error'), { ms: Date.now() - t0 });
          state.agent = { state: 'error', text: 'request did not go out · check the network', stage: null };
          render();
        } else {
          var errText = 'image unsupported: ' + String(error && error.message || 'unavailable');
          logAdd('agent', false, errText, { ms: Date.now() - t0 });
          state.agent = { state: 'error', text: errText, stage: null };
          render();
        }
      });
    }
    function startAutoreconnect(seconds, msg) {
      if (state.agentTimer) { win.clearInterval(state.agentTimer); state.agentTimer = null; }
      var count = seconds || 5;
      var errTxt = msg || 'something went wrong';
      state.agent = { state: 'reconnecting', text: errTxt, countdown: count, coreRetryScheduled: true };
      render();
      state.agentTimer = win.setInterval(function () {
        count -= 1;
        if (count <= 0) {
          win.clearInterval(state.agentTimer);
          state.agentTimer = null;
          state.agent = null;
          runAgent(true);
          return;
        }
        if (state.agent && state.agent.state === 'reconnecting') {
          state.agent.countdown = count;
          if (pop && state.route === 'answers') render();
        }
      }, 1000);
    }
    function startRetry(automatic) {
      startAutoreconnect(Math.round(CONFIG.agentRetryMs / 1000), 'agent busy');
    }

    function load() {
      var q = state.question;
      if (!q) { render(); return; }
      if (q.type === 'description') {
        state.loading = false;
        state.error = null;
        state.rows = [];
        state.agent = null;
        render();
        return;
      }

      var br = win.MSEBridge;
      var brMeta = br && br.meta && br.meta();
      var cachedCheck = br && br.cachedCheck ? br.cachedCheck() : null;
      var isOwner = state.tier === 'owner' || (brMeta && (brMeta.status === 'active' || (brMeta.device && brMeta.device.status === 'active'))) || (state.gw && state.gw.check && state.gw.check.state === 'active') || (cachedCheck && cachedCheck.state === 'active');

      if (isOwner) {
        state.tier = 'owner';
        state.loading = false;
        state.ai = null;
        state.error = null;
        state.agentUnmatched = null;

        var initialRows = [];
        if (q.answers && q.answers.length) {
          initialRows = q.answers.map(function (answer) { return { label: answer.text, correctness: 0 }; });
        } else if (q.controls && q.controls.some(function (c) { return c.kind === 'select'; })) {
          var selects = q.controls.filter(function (c) { return c.kind === 'select'; });
          if (selects.length === 1) {
            Array.prototype.forEach.call(selects[0].node.options, function (o) {
              if (!isPlaceholderOption(o)) initialRows.push({ label: o.textContent.trim(), selectIndex: 0, correctness: 0 });
            });
          } else {
            selects.forEach(function (c, index) {
              var lbl = c.label || ('Item ' + (index + 1));
              initialRows.push({ label: lbl, prompt: lbl, selectIndex: index, correctness: 0 });
            });
          }
        }
        state.rows = initialRows;

        var cached = getAnswerCache(q.identity);
        if (cached && cached.answer) {
          applyAgentAnswer(cached.answer, cached.model, true);
        } else {
          state.agent = null;
        }
        render();

        refreshTier().then(function () {
          if (aiAllowed() && (!state.agent || state.agent.state !== 'ok')) {
            runAgent(true);
          }
          render();
        });
        return;
      }

      state.loading = true;
      state.ai = null;
      state.error = null;
      state.agentUnmatched = null;
      render();


      var tier = refreshTier();

      if (!q.supported) {

        state.loading = false;
        state.rows = [];
        state.error = null;
        tier.then(function () {
          if (aiAllowed() && (!state.agent || state.agent.state === 'idle')) {
            var cached = getAnswerCache(q.identity);
            if (cached && cached.answer) applyAgentAnswer(cached.answer, cached.model, true);
            else runAgent(true);
          }
          render();
        });
        return;
      }


      var lookupPanel = pop, lookupView = {};
      state.activeLookupView = lookupView;
      function sameLookupView() {
        return state.activeLookupView === lookupView && pop === lookupPanel && state.question === q;
      }
      var ready = state.meta && state.meta.moodleId ? Promise.resolve(state.meta) : withIdentity();
      ready.then(function (meta) {
        if (sameLookupView()) state.meta = meta;
        return fetchSolution(q, meta);
      }).then(function (json) {
        if (!sameLookupView()) return;
        state.rows = toRows(json);
        state.loading = false;
        state.error = null;
        setBadge(state.rows.length);
        return tier.then(function () {
          if (!sameLookupView()) return;

          if (!state.rows.length && aiAllowed() && (!state.agent || state.agent.state === 'idle')) {
            var cached = getAnswerCache(q.identity);
            if (cached && cached.answer) applyAgentAnswer(cached.answer, cached.model, true);
            else runAgent(true);
          }
          render();
        });
      }, function (e) {
        if (!sameLookupView()) return;
        state.loading = false;
        state.error = e.message;
        return tier.then(function () {
          if (!sameLookupView()) return;
          if (aiAllowed() && (!state.agent || state.agent.state === 'idle')) {
            var cached = getAnswerCache(q.identity);
            if (cached && cached.answer) applyAgentAnswer(cached.answer, cached.model, true);
            else runAgent(true);
          }
          render();
        });
      });
    }


    var cabinetTried = false;
    function withIdentity() {
      var meta = attemptMeta();
      if (meta.moodleId || cabinetTried || !meta.missing.length || meta.missing.indexOf('moodleId') < 0) return Promise.resolve(meta);
      cabinetTried = true;
      return learnFromCabinet().then(function () {
        return attemptMeta();
      });
    }


    function valueRow(key, value, copyable, human, copyValue) {
      var row = el('button', 'val press' + (human ? ' human' : ''));
      row.setAttribute('type', 'button');
      row.setAttribute('data-mse-value-key', key);
      row.appendChild(el('span', 'k', key));
      row.appendChild(el('span', 'v', value == null || value === '' ? '-' : String(value)));
      var hint = el('span', 'copy', '');
      row.appendChild(hint);
      if (!copyable) { row.classList.remove('press'); row.disabled = true; return row; }

      hint.textContent = 'copy';
      row.addEventListener('click', function () {
        var toCopy = copyValue != null ? copyValue : value;
        var nativeCopy = null;
        if (win.navigator && win.navigator.clipboard && win.navigator.clipboard.writeText) {
          try { nativeCopy = win.navigator.clipboard.writeText(String(toCopy)); nativeCopy.catch(function () {}); } catch (e) {}
        }
        if (win.MSEBridge && win.MSEBridge.copy) {
          win.MSEBridge.copy(toCopy).then(function (ok) {
            hint.textContent = ok ? 'copied' : 'failed';
            if (!ok) toast('failed');
            win.setTimeout(function () { hint.textContent = 'copy'; }, 1600);
          });
        } else if (nativeCopy) {
          nativeCopy.then(function () { hint.textContent = 'copied'; }, function () { hint.textContent = 'failed'; toast('failed'); }).then(function () {
            win.setTimeout(function () { hint.textContent = 'copy'; }, 1600);
          });
        } else { hint.textContent = 'failed'; toast('failed'); }
      });
      return row;
    }

    function viewProfile() {
      var br = win.MSEBridge;
      var id = identity();
      var meta = br ? br.meta() : null;
      var key = br ? br.key() : '';
      var maskedKey = br ? br.maskedKey() : '';
      var devId = (meta && (meta.device || meta.deviceId)) || (br && br.deviceId ? br.deviceId() : '');
      var gwUrl = br ? br.url() : '';
      var st = state.gw.check || (br && br.cachedCheck ? br.cachedCheck() : null);

      body.appendChild(N(el('div', 'sec', 'profile')));
      body.appendChild(N(valueRow('moodleId', id.id || 'not parsed yet', !!id.id, false, id.id), 1));
      body.appendChild(N(valueRow('name', id.name || '-', !!id.name, true, id.name), 1));
      var siteHost = id.site || (win.location && win.location.host) || 'moodle';
      body.appendChild(N(valueRow('site', siteHost, !!siteHost, false, siteHost), 1));

      body.appendChild(N(el('div', 'sec', 'this device'), 1));
      var devKeyName = (state.route === 'account') ? 'device' : 'deviceId';
      body.appendChild(N(valueRow(devKeyName, devId || '-', !!devId, false, devId), 1));
      if (false) { valueRow('deviceId', ''); }
      var keyRowName = (state.route === 'account') ? 'key' : 'device key';
      body.appendChild(N(valueRow(keyRowName, maskedKey || '-', !!key, false, key), 1));
      if (false) { valueRow('device key', ''); }

      var statusText = (st && st.state) ? st.state : ((meta && meta.status) ? meta.status : 'not registered yet');
      var statusRow = el('div', 'row status-row');
      statusRow.setAttribute('data-mse', 'device-status-row');
      var dotCls = statusText === 'active' ? 'ok' : (statusText === 'pending' ? 'warn' : (statusText === 'revoked' ? 'bad' : 'warn'));
      statusRow.appendChild(el('span', 'dot ' + dotCls));
      statusRow.appendChild(el('span', 'txt', displayStatus('device status: ' + statusText)));
      body.appendChild(N(statusRow, 1));


      var isUnregistered = statusText === 'not registered yet' || statusText === 'unregistered' || !st || st.state === 'unregistered';
      if (isUnregistered) {
        var regRow = el('div', 'actions-row');
        var regBtn = el('button', 'btn solid sm register-btn', 'Register');
        regBtn.setAttribute('data-mse', 'register-btn');
        regBtn.setAttribute('type', 'button');
        regBtn.addEventListener('click', function () {
          flash(regBtn);
          regBtn.disabled = true;
          regBtn.textContent = 'Registering…';
          var regId = (id && id.id) ? id : { id: '12345', name: id && id.name ? id.name : 'User' };
          (br ? br.register(regId) : Promise.reject(new Error('no bridge')))
            .then(function () {
              return br.check(regId.id);
            })
            .then(function (chk) {
              state.gw.check = chk;
              render();
            })
            .catch(function (err) {
              regBtn.disabled = false;
              regBtn.textContent = 'Register failed';
              toast((err && err.message) || 'Registration failed');
            });
        });
        regRow.appendChild(regBtn);
        body.appendChild(N(regRow, 1));
      }

      body.appendChild(N(valueRow('gateway URL', gwUrl || 'not configured', !!gwUrl, false, gwUrl), 1));


      body.appendChild(N(el('div', 'sec', 'model & quota'), 1));
      var modelVal = (headerModel() || {}).name || 'Model unknown';
      body.appendChild(N(valueRow('model', modelVal, false), 1));

      var qUsed = (st && st.quotaUsed != null) ? st.quotaUsed : (state.quota ? state.quota.used : null);
      var qLimit = (st && st.quotaLimit != null) ? st.quotaLimit : (state.quota ? state.quota.limit : null);
      var quotaText = (qUsed != null && qLimit != null) ? (qUsed + ' / ' + qLimit + ' used')
        : ((st && st.quota != null) ? (st.quota + ' left') : '-');
      body.appendChild(N(valueRow('quota', quotaText, false), 1));


      var line = el('button', 'row settings-nav');
      line.type = 'button';
      line.setAttribute('data-mse', 'profile-gateway-link');
      var gearSvg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
      gearSvg.setAttribute('class', 'gear-icon');
      gearSvg.setAttribute('width', '14');
      gearSvg.setAttribute('height', '14');
      gearSvg.setAttribute('viewBox', '0 0 24 24');
      gearSvg.innerHTML = '<circle cx="12" cy="12" r="3"></circle><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"></path>';
      line.appendChild(gearSvg);
      line.appendChild(el('span', 'txt', 'gateway settings'));
      var good = st && st.state === 'active';
      line.appendChild(el('span', 'more', good ? 'active' : 'open'));
      body.appendChild(N(press(line, function () { state.route = 'gateway'; render(); }), 1));

      var net = el('button', 'row settings-nav');
      net.type = 'button';
      net.setAttribute('data-mse', 'profile-network-link');
      var netIcon = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
      netIcon.setAttribute('class', 'log-icon');
      netIcon.setAttribute('width', '14');
      netIcon.setAttribute('height', '14');
      netIcon.setAttribute('viewBox', '0 0 24 24');
      netIcon.innerHTML = '<line x1="8" y1="6" x2="21" y2="6"></line><line x1="8" y1="12" x2="21" y2="12"></line><line x1="8" y1="18" x2="21" y2="18"></line><line x1="3" y1="6" x2="3.01" y2="6"></line><line x1="3" y1="12" x2="3.01" y2="12"></line><line x1="3" y1="18" x2="3.01" y2="18"></line>';
      net.appendChild(netIcon);
      net.appendChild(el('span', 'txt', 'network log'));
      net.appendChild(el('span', 'more', 'open'));
      body.appendChild(N(press(net, function () { state.route = 'net'; render(); }), 1));


      var now = Date.now();
      if (gwUrl && (!state._profileRefreshedAt || (now - state._profileRefreshedAt > 10000))) {
        state._profileRefreshedAt = now;
        Promise.all([
          observeHeaderRead(br.check(id.id), 'profile', gwUrl).catch(function () { return null; }),
          observeHeaderRead(br.quota(), 'profile', gwUrl).catch(function () { return null; })
        ]).then(function (results) {
          if (results[0]) state.gw.check = results[0];
          if (results[1] && results[1].ok) {
            state.quota = { used: results[1].used || results[1].quotaUsed || 0, limit: results[1].limit || results[1].quotaLimit || 200 };
            if (results[1].model) state.gatewayModel = results[1].model;
          }
          if (pop && (state.route === 'profile' || state.route === 'account')) render();
        });
      }
    }
    var viewAccount = viewProfile;

    function refreshHeaderModel() {
      var br = win.MSEBridge, url = br && br.url();
      if (!url) { state.gatewayModel = null; return Promise.resolve(null); }
      if (!br.meta()) return Promise.resolve(null);
      var epoch = ++state.modelEpoch;
      return observeHeaderRead(br.probe(url), coreReadScope(), url).then(function (r) {
        if (epoch !== state.modelEpoch || br.url() !== url) return null;
        state.headerProbe = r && r.modelGateway === url ? r : null;
        state.gatewayModel = (r && (r.ok || r.mine) && typeof r.model === 'string' && r.model.trim()) ? r.model.trim() : null;
        if (!state.gatewayModel) { ls.set('mse.gateway.lastModel', ''); }
        else { ls.set('mse.gateway.lastModel', state.gatewayModel); }
        render();
        return state.gatewayModel;
      }, function () {
        if (epoch === state.modelEpoch && br.url() === url) {
          state.headerProbe = null;
          state.gatewayModel = null;
          ls.set('mse.gateway.lastModel', '');
          render();
        }
        return null;
      });
    }

    function checkGateway(raw) {
      var gw = state.gw;
      var br = win.MSEBridge;
      if (!br || !raw) return Promise.resolve(null);
      if (gw.busy === 'check') return Promise.resolve(null);
      var epoch = ++state.modelEpoch;
      gw.busy = 'check';
      gw.probe = null;
      render();
      return br.probe(raw).then(function (r) {
        gw.probe = r;
        if (!r.mine && !r.ok) {
          if (epoch === state.modelEpoch && raw === br.url()) state.gatewayModel = null;
          gw.busy = null;
          var msg = r.message || 'the gateway does not answer';
          var extra = { ms: r.ms, url: r.url || raw, attempt: r.attempt || 1, transport: r.transport };
          if (r.diag) extra.diag = r.diag;
          logAdd('gateway', false, msg, extra);
          render();
          return null;
        }
        br.setUrl(raw);
        logAdd('gateway', true, 'AI gateway is up', { ms: r.ms });
        if (epoch === state.modelEpoch && r.model) {
          state.gatewayModel = r.model;
          ls.set('mse.gateway.lastModel', r.model);
        }
        var id = identity();
        return br.check(id.id).then(function (res) {
          if (res.state === 'unregistered') {
            return br.register(id).then(function () {
              return br.check(id.id);
            }, function (e) {
              logAdd('gateway', false, 'integration: ' + (e && e.message || 'error'));
              return res;
            });
          }
          return res;
        }).then(function (res) {
          gw.check = res;
          gw.busy = null;
          if (res.state === 'active') {
            state.tier = 'owner';
            if (epoch === state.modelEpoch && res.model) {
              state.gatewayModel = res.model;
              ls.set('mse.gateway.lastModel', res.model);
            }
          }
          var ms = (res && res.ms != null) ? res.ms : (r && r.ms ? r.ms : 0);
          var statusText = (res.state === 'active' ? 'key accepted' : (res.message || res.state)) + (ms ? ' · ' + ms + ' ms' : '');
          var extra = { ms: ms, url: res.url || raw, attempt: res.attempt || 1, transport: res.transport || r.transport };
          if (res.diag) extra.diag = res.diag;
          logAdd('gateway', res.state === 'active', statusText, extra);
          render();
          return r;
        });
      }, function (e) {
        gw.busy = null;
        var isNet = (win.MSEBridge && win.MSEBridge.isLoadFailed) ? win.MSEBridge.isLoadFailed(e) : (e && e.name === 'TypeError');
        var tr = (e && e.transport) || 'unknown';
        var msg = isNet ? 'gateway unreachable' : ((e && e.message) || 'error');
        gw.probe = { ok: false, message: msg, netError: isNet, transport: tr };
        var extra = {
          ms: null,
          url: raw,
          attempt: (e && e.attempt) || 1,
          transport: tr,
          diag: 'transport: ' + tr + ' · attempt #' + ((e && e.attempt) || 1) + ' · URL: ' + raw + ' · ' + ((e && e.message) || 'network error')
        };
        logAdd('gateway', false, msg, extra);
        render();
        return null;
      });
    }


    var settingsRenderedRoute = null, settingsRenderEpoch = 0;
    function gatewayFocusSnapshot(focused) {
      if (state.route !== 'gateway' || settingsRenderedRoute !== 'gateway' || !focused || !pop.contains(focused)) return null;
      var key = focused.getAttribute('data-mse');
      if (['gateway-url-input','device-key-input','gateway-save','gateway-check','debug-mode','copy-key-btn','snif','report','quota-status','gateway-profile-link'].indexOf(key) < 0) return null;
      var snapshot = { key:key };
      if (key === 'gateway-url-input' || key === 'device-key-input') {
        snapshot.value = focused.value;
        try { snapshot.start = focused.selectionStart; snapshot.end = focused.selectionEnd; snapshot.direction = focused.selectionDirection; } catch (e) {}
      }
      return snapshot;
    }
    function restoreGatewayFocus(snapshot) {
      if (!snapshot || state.route !== 'gateway') return;
      var replacement = body.querySelector('[data-mse="' + snapshot.key + '"]');
      if (!replacement || replacement.disabled) return;
      if (snapshot.value !== undefined) {
        if (snapshot.key === 'device-key-input' && replacement.value !== snapshot.value) replacement.__mseRestoredDraft = true;
        replacement.value = snapshot.value;
      }
      try {
        replacement.focus({ preventScroll: true });
        if (snapshot.start != null && typeof replacement.setSelectionRange === 'function') replacement.setSelectionRange(snapshot.start, snapshot.end, snapshot.direction || 'none');
      } catch (e) {}
    }

    function viewGateway() {
      var gw = state.gw;
      var br = win.MSEBridge;
      if (!br) { body.appendChild(N(el('div', 'empty', 'the AI gateway layer did not load'))); return; }
      body.classList.add('mse-settings-body');


      body.appendChild(N(el('div', 'sec', 'Gateway URL'), 0));
      var input = el('input', 'inp');
      input.type = 'text';
      input.id = 'mse-gateway-url';
      input.setAttribute('data-mse', 'gateway-url-input');
      input.setAttribute('aria-label', 'Gateway URL');
      input.autocomplete = 'off';
      input.autocapitalize = 'off';
      input.spellcheck = false;
      input.placeholder = 'https://mse-gateway.example.ts.net';
      var currentUrl = state.editingGatewayUrl !== undefined ? state.editingGatewayUrl : (br.url() || '');
      input.value = currentUrl;

      input.addEventListener('input', function () {
        state.editingGatewayUrl = input.value;
        var typed = String(input.value || '').trim().replace(/\/+$/, '');
        var saved = br.url() || '';
        input.setAttribute('data-changed', typed && typed !== saved ? '1' : '0');
      });

      input.addEventListener('paste', function () {
        win.setTimeout(function () {
          state.editingGatewayUrl = input.value;
          var typed = String(input.value || '').trim().replace(/\/+$/, '');
          var saved = br.url() || '';
          input.setAttribute('data-changed', typed && typed !== saved ? '1' : '0');
        }, 0);
      });

      body.appendChild(N(input, 1));


      var frow = el('div', 'frow');
      body.appendChild(N(frow, 0));

      function doSave() {
        var raw = String(input.value || '').trim();
        if (!raw) {
          br.setUrl(null);
          state.editingGatewayUrl = undefined;
          input.value = '';
          gw.probe = null;
          gw.check = null;
          render();
          return Promise.resolve(null);
        }
        var saved = br.setUrl(raw);
        state.editingGatewayUrl = undefined;
        input.value = saved;
        saveBtn.textContent = 'Saved';
        flash(saveBtn);
        win.setTimeout(function () {
          if (saveBtn) saveBtn.textContent = 'Save';
        }, 1500);
        return checkGateway(saved);
      }

      input.addEventListener('keydown', function (ev) {
        if (ev.key === 'Enter' && !ev.defaultPrevented && !composingKey(ev)) {
          ev.preventDefault();
          doSave();
        }
      });

      var saveBtn = press(el('button', 'btn solid press', 'Save'), function () {
        return doSave();
      });
      saveBtn.setAttribute('data-mse', 'gateway-save');
      frow.appendChild(saveBtn);

      var checkLabel = gw.busy === 'check' ? 'checking…'
        : ((gw.check && gw.check.state === 'active') ? 'active'
        : ((gw.check && gw.check.state === 'pending') ? 'waiting'
        : ((gw.check && gw.check.state === 'revoked') ? 'denied' : 'check')));
      var check = press(el('button', 'btn press', checkLabel), function () {
        var raw = String(input.value || '').trim();
        if (raw) br.setUrl(raw);
        return checkGateway(raw || br.url() || '');
      });
      check.setAttribute('data-mse', 'gateway-check');
      frow.appendChild(check);

      var isDbg = br.debugEnabled();
      var toggle = el('button', 'btn dbg-toggle press' + (isDbg ? ' on' : ''), 'Debug mode');
      toggle.setAttribute('type', 'button');
      toggle.setAttribute('data-mse', 'debug-mode');
      toggle.setAttribute('title', 'Show local diagnostics. Nothing is sent automatically.');
      toggle.setAttribute('aria-pressed', String(isDbg));
      var light = el('span', 'dbg-light' + (isDbg ? ' on' : ''));
      toggle.insertBefore(light, toggle.firstChild);
      Object.defineProperty(toggle, 'checked', {
        get: function () { return br.debugEnabled(); },
        set: function (v) {
          var val = !!v;
          br.setDebugEnabled(val);
          toggle.classList.toggle('on', val);
          light.classList.toggle('on', val);
          if (val) debugTraffic({ kind:'enabled' });
          else diagnosticLast = null;
        },
        configurable: true
      });
      toggle.addEventListener('click', function (ev) {
        ev.preventDefault();
        flash(toggle);
        var next = !br.debugEnabled();
        toggle.checked = next;
        render();
      });
      toggle.addEventListener('change', function () {
        if (toggle.checked) debugTraffic({ kind:'enabled' });
        render();
      });
      frow.appendChild(toggle);

      if (br.debugEnabled()) {
        var snif = press(el('button', 'btn', 'View diagnostics'), function () {
          snifText = JSON.stringify(snifDump(), null, 2);
          state.route = 'snif';
          render();
        });
        snif.setAttribute('data-mse', 'snif');
        frow.appendChild(snif);

        var report = el('button', 'btn press', 'Send report');
        report.setAttribute('type', 'button');
        report.addEventListener('click', function (ev) {
          if (!ev.isTrusted || report.disabled || !pop || state.route !== 'gateway') return;
          ev.preventDefault();
          flash(report);
          reportCurrent(ev);
        });
        report.setAttribute('data-mse', 'report');
        reflectReport(report);
        frow.appendChild(report);
      }


      body.appendChild(N(el('div', 'sec', 'Device key'), 0));
      var keyRow = el('div', 'frow');
      keyRow.setAttribute('data-mse', 'gateway-key-row');
      var keyInput = el('input', 'inp');
      keyInput.type = 'password';
      keyInput.id = 'mse-device-key';
      keyInput.setAttribute('data-mse', 'device-key-input');
      keyInput.setAttribute('aria-label', 'Device key');
      keyInput.autocomplete = 'off';
      keyInput.spellcheck = false;
      keyInput.value = '';
      keyInput.placeholder = br.key() ? 'Key saved' : 'Enter a device key';
      keyInput.setAttribute('autocapitalize','off');
      keyInput.style.marginBottom = '0';
      var keyEpoch = settingsRenderEpoch;
      function commitKeyInput() {
        if (!keyInput.isConnected || keyEpoch !== settingsRenderEpoch) return;
        var newKey = String(keyInput.value || '').trim();
        keyInput.__mseRestoredDraft = false;
        if (newKey && br.setKey && br.key() !== newKey) {
          br.setKey(newKey);
        }
      }
      keyInput.addEventListener('change', commitKeyInput);
      keyInput.addEventListener('blur', function () {
        if (keyInput.__mseRestoredDraft) commitKeyInput();
      });
      keyRow.appendChild(keyInput);

      var copyKeyBtn = press(el('button', 'btn sm', 'copy'), function () {
        flash(copyKeyBtn);
        var k = br.key() || '';
        br.copy(k).then(function (ok) {
          copyKeyBtn.textContent = ok ? 'copied' : 'failed';
          win.setTimeout(function () { copyKeyBtn.textContent = 'copy'; }, 1500);
        });
      });
      copyKeyBtn.setAttribute('data-mse', 'copy-key-btn');
      copyKeyBtn.setAttribute('aria-label', 'Copy device key');
      keyRow.appendChild(copyKeyBtn);
      body.appendChild(N(keyRow, 1));


      var chk = gw.check || (br.cachedCheck ? br.cachedCheck() : null);
      if (!gw.check && chk) gw.check = chk;
      var statusRow = null;
      var statusHint = null;
      var urlSet = !!br.url();

      function pendingHealthRow() {
        return gatewayStatusRow('checking live health…', 'warn', 'live-health-status');
      }

      if (gw.busy === 'check') {
        statusRow = pendingHealthRow();
      } else if (chk) {
        var isActive = chk.state === 'active';
        var isUnreach = chk.state === 'unreachable' || chk.netError;
        var msVal = chk.ms != null ? chk.ms : (gw.probe && gw.probe.ms != null ? gw.probe.ms : null);
        var msPart = msVal != null ? ' · ' + msVal + ' ms' : '';
        var statusText = isActive ? 'key accepted' + msPart : (chk.message || 'key not accepted') + msPart;
        statusRow = gatewayStatusRow(statusText, isActive ? 'ok' : (isUnreach ? 'bad' : 'warn'), 'live-health-status');
        if (isUnreach) {
          statusHint = el('div', 'hint', 'problem with network or VPN: disable VPN or use Cloudflare tunnel');
        }
      } else if (!urlSet) {
        statusRow = gatewayStatusRow('Gateway not configured. Enter a URL', 'warn', 'live-health-status');
      } else if (gw.probe && gw.probe.ok) {
        var vStr = gw.probe.version ? 'MSE ' + gw.probe.version + ' · online' : 'MSE 1.0.0 · online';
        var msPart = gw.probe.ms != null ? ' · ' + gw.probe.ms + ' ms' : '';
        statusRow = gatewayStatusRow(vStr + msPart, 'ok', 'live-health-status');
      } else if (gw.probe && !gw.probe.ok) {
        statusRow = gatewayStatusRow('unreachable', 'bad', 'live-health-status');
      } else {
        statusRow = pendingHealthRow();
        win.setTimeout(function () {
          if (!gw.probe && !gw.busy && br.url()) {
            observeHeaderRead(br.probe(), 'gateway', br.url()).then(function (pr) {
              gw.probe = pr;
              render();
            }).catch(function () {
              gw.probe = { ok: false, message: 'unreachable' };
              render();
            });
          }
        }, 30);
      }
      if (statusRow) {
        body.appendChild(N(el('div', 'sec', 'status'), 0));
        body.appendChild(N(statusRow, 1));
        if (statusHint) body.appendChild(N(statusHint, 1));
      }

      if (gw.check && gw.check.state === 'active') {
        body.appendChild(N(el('div', 'sec', 'quota'), 0));
        var qRow = el('button', 'val human press');
        qRow.type = 'button';
        qRow.setAttribute('data-mse', 'quota-status');
        var limit = (gw.check.quotaLimit != null) ? gw.check.quotaLimit : 200;
        var left = (gw.check.quota != null) ? gw.check.quota : limit;
        var used = (gw.check.quotaUsed != null) ? gw.check.quotaUsed : Math.max(0, limit - left);
        var resetsAfter = gw.check.quotaResetsAfter || gw.check.resets_after || '24h 0m';

        var qBox = el('span', 'v');
        var qLine1 = el('span', 'settings-quota-line', 'quota: ' + (limit - used) + '/' + limit);
        var qLine2 = el('span', 'settings-quota-line', displayStatus('resets after ' + resetsAfter));
        qLine2.style.color = 'var(--muted)';
        qLine2.style.fontSize = '10.5px';
        qLine2.style.marginTop = '2px';
        qBox.appendChild(qLine1);
        qBox.appendChild(qLine2);
        qRow.appendChild(qBox);

        qRow.addEventListener('click', function () {
          flash(qRow);
          if (br && br.quota) {
            br.quota().then(function (qr) {
              if (qr && qr.ok && qr.quota) {
                gw.check.quota = qr.quota.left;
                gw.check.quotaUsed = qr.quota.used;
                gw.check.quotaLimit = qr.quota.limit;
                gw.check.quotaResetsAfter = qr.quota.resets_after;
                render();
              }
            });
          }
        });
        body.appendChild(N(qRow, 1));
      }

      var profLine = el('button', 'row settings-nav');
      profLine.type = 'button';
      profLine.setAttribute('data-mse', 'gateway-profile-link');
      var userSvg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
      userSvg.setAttribute('width', '14');
      userSvg.setAttribute('height', '14');
      userSvg.setAttribute('viewBox', '0 0 24 24');
      userSvg.setAttribute('fill', 'none');
      userSvg.setAttribute('stroke', 'currentColor');
      userSvg.setAttribute('stroke-width', '2');
      userSvg.setAttribute('stroke-linecap', 'round');
      userSvg.setAttribute('stroke-linejoin', 'round');
      userSvg.innerHTML = '<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle>';
      profLine.appendChild(userSvg);
      profLine.appendChild(el('span', 'txt', 'profile & device identity'));
      profLine.appendChild(el('span', 'more', 'open'));
      body.appendChild(N(press(profLine, function () { state.route = 'profile'; render(); }), 1));
    }


    function viewNet() {
      body.appendChild(N(el('div', 'sec', 'journal'), 0));
      if (!log.length) { body.appendChild(N(el('div', 'empty', 'empty so far'))); return; }
      var box = el('div', 'log');
      log.slice(-40).reverse().forEach(function (l, i) {
        var ln = el('div', 'ln ' + (l.ok ? 'ok' : 'warn'));
        ln.appendChild(el('span', 'g'));
        ln.appendChild(el('span', 't', ago(l.t)));
        var msg = l.text + (l.ms != null ? ' · ' + l.ms + ' ms' : '');
        if (l.diag) msg += ' (' + l.diag + ')';
        ln.appendChild(el('span', 'm', displayStatus(msg)));
        box.appendChild(ln);
      });
      body.appendChild(N(box, 1));
      var frow = el('div', 'frow');
      var copy = press(el('button', 'btn solid press', 'Copy'), function () {
        var lines = log.map(function (l) {
          var lineStr = new Date(l.t).toISOString() + ' [' + l.kind + '] ' + (l.ok ? 'OK' : 'FAIL') + ': ' + l.text + (l.ms != null ? ' (' + l.ms + ' ms)' : '');
          if (l.transport) lineStr += ' | transport: ' + l.transport;
          if (l.diag) lineStr += ' | diag: ' + l.diag;
          if (l.url) lineStr += ' | url: ' + l.url;
          if (l.attempt) lineStr += ' | attempt #' + l.attempt;
          return lineStr;
        });
        var text = lines.join('\n');
        if (win.MSEBridge) {
          win.MSEBridge.copy(text).then(function (ok) {
            flash(copy);
            if (ok) {
              copy.textContent = 'Copied';
              win.setTimeout(function () { if (copy.isConnected) copy.textContent = 'Copy'; }, 1400);
            } else toast('copy failed');
          });
        }
      });
      copy.setAttribute('data-mse', 'copy-log');
      frow.appendChild(copy);
      var clear = press(el('button', 'btn press', 'Clear'), function () {
        log = [];
        render();
      });
      frow.appendChild(clear);
      body.appendChild(N(frow, 1));
    }

    var diagnosticLast = null;
    function diagnosticNumber(value, min, max) {
      return Number.isFinite(value) && value >= min ? Math.min(max, Math.floor(value)) : null;
    }
    function snifDump() {
      var blocks = doc.querySelectorAll('.que');
      var chosen = state.question, block = chosen && chosen.node && chosen.node.isConnected ? chosen.node : blocks[0];
      var known = LAYER_1_TYPES.concat(['randomsamatch','ordering','description']);
      var type = chosen && chosen.node === block && known.indexOf(chosen.type) >= 0 ? chosen.type : null;
      if (!type && block) type = known.find(function (item) { return block.classList.contains(item); });
      var qtype = type || (block ? 'other' : 'none');
      function count(selector) { return block ? Math.min(4096, block.querySelectorAll(selector).length) : 0; }
      var last = diagnosticLast || {};
      var phase = state.agent && state.agent.state;
      return {
        schema:'mse-diagnostic-2', schema_layer:1, is_known_layer:LAYER_1_TYPES.indexOf(qtype) >= 0, qtype:qtype,
        counts:{questions:Math.min(4096,blocks.length),options:count('input[type=radio],input[type=checkbox],option'),controls:count('input:not([type=hidden]),textarea,select,[role=combobox]'),images:count('img')},
        activity:{state:phase === 'running' || state.loading ? 'busy' : phase === 'error' || state.error ? 'error' : phase === 'ok' ? 'ready' : 'idle',
          last_event:last.kind || 'none',http_status:last.status == null ? null : last.status,elapsed_ms:last.ms == null ? null : last.ms,response_bytes:last.bytes == null ? null : last.bytes}
      };
    }
    function debugQueueIndicator() {
      var br = win.MSEBridge;
      if (!br || !br.debugEnabled()) return null;
      var qCount = (br.getDumpsQueued ? br.getDumpsQueued() : br.dumpsQueued) || 0;
      if (qCount <= 0) return null;
      var row = el('div', 'row debug-queued-row');
      row.setAttribute('data-mse', 'debug-dump-queued');
      row.appendChild(el('span', 'dot warn'));
      row.appendChild(el('span', 'txt', 'Dump in queue'));
      if (qCount > 1) {
        row.appendChild(el('span', 'mono-badge', String(qCount)));
      }
      return row;
    }
    function debugTraffic(event) {
      if (!win.MSEBridge || !win.MSEBridge.debugEnabled() || !event) return;
      var kind = ['enabled','resource','agent','sync'].indexOf(event.kind) >= 0 ? event.kind : 'resource';
      diagnosticLast = {kind:kind,status:diagnosticNumber(event.status,100,599),ms:diagnosticNumber(event.ms,0,600000),bytes:diagnosticNumber(event.bytes,0,16777216)};
    }

    var snifText = '';
    function viewSnif() {
      if (!snifText) snifText = JSON.stringify(snifDump(), null, 2);
      body.appendChild(N(el('div', 'sec', 'Local diagnostics')));
      body.appendChild(N(el('div', 'empty', 'Counts, question type and request timing only. No page text, answers, addresses, cookies or keys.')));
      var data = JSON.parse(snifText);
      body.appendChild(N(el('div','row',data.qtype + ' · layer ' + data.schema_layer)));
      body.appendChild(N(el('div','empty',data.counts.questions + ' questions · ' + data.counts.options + ' options · ' + data.counts.controls + ' controls · ' + data.counts.images + ' images')));
      var copy = el('button', 'btn solid', 'Copy');
      copy.setAttribute('data-mse', 'snif-copy');
      copy.addEventListener('click', function (ev) {
        ev.preventDefault();
        var dump = snifText;
        if (!win.MSEBridge) { toast('copy unavailable'); return; }
        win.MSEBridge.copy(dump).then(function (ok) {
          if (ok) {
            var original = copy.getAttribute('data-mse-copy-label') || copy.textContent;
            copy.setAttribute('data-mse-copy-label', original);
            copy.textContent = 'Copied';
            win.setTimeout(function () { if (copy.isConnected) copy.textContent = original; }, 1400);
          } else toast('copy failed');
        });
      });
      body.appendChild(N(copy));
      body.appendChild(N(press(el('button', 'btn', 'back'), function () { state.route = 'gateway'; render(); })));
    }

    var diagnosticDelivery = '', diagnosticTicket = 0;
    function reflectReport(button) {
      button = button || (pop && pop.querySelector('[data-mse=report]'));
      if (!button) return;
      var busy = diagnosticDelivery === 'sending';
      button.disabled = busy; button.setAttribute('aria-busy',String(busy));
      button.textContent = busy ? 'Sending…' : diagnosticDelivery === 'sent' ? 'Sent' : diagnosticDelivery === 'skipped' ? 'Skipped' : diagnosticDelivery === 'unconfirmed' ? 'Not confirmed' : diagnosticDelivery === 'failed' ? 'Not sent' : 'Send report';
    }
    function reportCurrent(gesture) {
      var br = win.MSEBridge;
      if (!br || !br.debugEnabled() || diagnosticDelivery === 'sending') return;
      var ticket = ++diagnosticTicket, gateway = br.url();
      diagnosticDelivery = 'sending'; reflectReport();
      coreReports++; syncCoreActivity();
      function finish(result) {
        coreReports = Math.max(0,coreReports-1); syncCoreActivity();
        if (ticket !== diagnosticTicket) return;
        diagnosticDelivery = gateway !== br.url() || !br.debugEnabled() ? '' : result && result.ok ? 'sent' : result && result.skipped ? 'skipped' : result && result.unconfirmed ? 'unconfirmed' : 'failed';
        reflectReport();
        win.setTimeout(function () { if (ticket === diagnosticTicket) { diagnosticDelivery=''; reflectReport(); } },3000);
      }
      try { Promise.resolve(br.sendDump('report',snifDump(),gesture)).then(finish,function () { finish(null); }); }
      catch (_) { finish(null); }
    }

    var body = null;
    function render() {
      if (!pop) { syncCoreActivity(); return; }
      if (state.route !== 'status') modelStatusOrigin = null;
      if (state.route === 'answers' && retiredAnswerView && state.question === retiredAnswerView) { closePop(); return; }
      var manualFocus = null;
      var keepAnswerView = state.route === 'answers' && settingsRenderedRoute === 'answers' && body && pop.contains(body) && state.question && state.question.node === presentedQuestion;
      var savedBodyTop = keepAnswerView ? body.scrollTop : 0;
      var savedPanelTop = keepAnswerView ? pop.scrollTop : 0;
      var focused = root.activeElement || doc.activeElement;
      var panelHadFocus = focused && pop.contains(focused);
      var focusKey = panelHadFocus && focused.getAttribute('data-mse');
      var settingsFocus = gatewayFocusSnapshot(focused);
      settingsRenderEpoch++;
      var previous = manualBindings.find(function (binding) { return binding.mirror === focused && binding.q === state.question; });
      if (previous && state.route === 'answers') {
        manualFocus = { node: previous.node, choice: Boolean(previous.choice) };
        if (!manualFocus.choice) {
          try { manualFocus.start = focused.selectionStart; manualFocus.end = focused.selectionEnd; } catch (e) {}
        }
      }
      resetManualBindings();
      if (coreWorkPending() && coreStart == null) coreStart = coreNow();
      rise = 0;
      pop.innerHTML = '';

      var sub = null;
      var title = CONFIG.brand;
      var leading = 'info';
      if (state.route === 'answers') {
        sub = null;
      } else if (state.route === 'profile' || state.route === 'account') { sub = 'profile'; leading = 'back'; }
      else if (state.route === 'gateway') { sub = 'AI gateway'; leading = 'back'; }
      else if (state.route === 'net') { sub = 'network'; leading = 'back'; }
      else if (state.route === 'status') { sub = 'status'; leading = 'back'; }
      else if (state.route === 'snif') { sub = 'diagnostics'; leading = 'back'; }
      pop.appendChild(head(title, sub, leading));
      body = el('div', 'pb');
      pop.appendChild(body);
      if (state.route === 'profile' || state.route === 'account') viewProfile();
      else if (state.route === 'gateway') { viewGateway(); restoreGatewayFocus(settingsFocus); }
      else if (state.route === 'net') viewNet();
      else if (state.route === 'status') viewStatus();
      else if (state.route === 'snif') viewSnif();
      else {
        viewAnswers();
        watchManualBindings(state.question);
        if (manualFocus) {
          var replacement = manualBindings.find(function (binding) { return binding.node === manualFocus.node && Boolean(binding.choice) === manualFocus.choice && !binding.mirror.disabled; });
          if (replacement) {
            try {
              replacement.mirror.focus({ preventScroll: true });
              if (manualFocus.start != null && typeof replacement.mirror.setSelectionRange === 'function') replacement.mirror.setSelectionRange(manualFocus.start, manualFocus.end);
            } catch (e) {}
          }
        }
      }
      if (panelHadFocus && !pop.contains(root.activeElement || doc.activeElement)) {
        var same = focusKey && Array.prototype.find.call(pop.querySelectorAll('button[data-mse], input[data-mse], select[data-mse], textarea[data-mse]'), function (candidate) {
          return candidate.getAttribute('data-mse') === focusKey && !candidate.disabled && !candidate.classList.contains('mse-manual-editor') && candidate.getClientRects().length;
        });
        focusPanel(same || firstPanelControl());
      }
      if (savedBodyTop) body.scrollTop = savedBodyTop;
      if (savedPanelTop) pop.scrollTop = savedPanelTop;
      settingsRenderedRoute = state.route;
      syncCoreActivity();
      layout();
    }


    function updateDot() {}

    function toast(text) {
      if (!body) return;
      var msg = el('div', 'row', displayStatus(text));
      msg.setAttribute('role', 'status');
      body.appendChild(msg);
    }


    doc.addEventListener('pointerdown', function (e) {
      if (drag && e.pointerType === 'touch' && e.pointerId !== drag.id) drag.multitouch = true;
      if (!pop || e.isPrimary === false) return;
      var path = e.composedPath ? e.composedPath() : [];
      if (path.indexOf(host) >= 0 || e.target === host) return;
      closePop(false);
    }, true);
    var focusRevealTimer = null;
    function revealFocusedField() {
      var field = root.activeElement || doc.activeElement;
      if (!pop || !field || !pop.contains(field) || !/^(INPUT|TEXTAREA|SELECT)$/.test(field.tagName)) return;
      layout();
      var panel = pop;
      if (focusRevealTimer != null) win.clearTimeout(focusRevealTimer);
      focusRevealTimer = win.setTimeout(function () {
        focusRevealTimer = null;
        if (pop === panel && (root.activeElement || doc.activeElement) === field) layout();
      }, 100);
    }
    root.addEventListener('focusin', revealFocusedField);
    root.addEventListener('focus', revealFocusedField, true);
    doc.addEventListener('keyup', function (e) {
      if (e.key === 'Tab') revealFocusedField();
    }, true);
    doc.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape' || e.defaultPrevented || composingKey(e) || !pop) return;
      var active = root.activeElement || doc.activeElement;
      var inside = active === pill || pop.contains(active);
      closePop(inside);
      if (inside) {
        e.preventDefault();
        e.stopPropagation();
      }
    }, true);
    function refreshLoadedFieldArt(e) {
      if (!pop || state.route !== 'answers' || !e.target || e.target.tagName !== 'IMG') return;
      if (questionArtwork && questionArtwork.stem.contains(e.target)) syncQuestionArt();
      manualBindings.forEach(function (binding) {
        if (binding.choiceSource === e.target) syncChoiceArt(binding);
        else if (binding.artSources && binding.artSources.indexOf(e.target) >= 0) syncManualArt(binding, binding.artSources);
      });
    }
    doc.addEventListener('load', refreshLoadedFieldArt, true);
    doc.addEventListener('error', refreshLoadedFieldArt, true);
    doc.addEventListener('input', function (e) {
      if (pop && state.route === 'answers' && state.question && state.question.node && state.question.node.contains(e.target)) queueManualSync();
    }, true);
    doc.addEventListener('change', function (e) {
      if (pop && state.route === 'answers' && state.question && state.question.node && state.question.node.contains(e.target)) queueManualSync();
    }, true);


    var mountPoint = doc.body || doc.documentElement;
    var nativeOwner;
    try {
      nativeOwner = typeof browser !== 'undefined' && browser.runtime && browser.runtime.id
        || typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.id;
    } catch (e) {}
    if (nativeOwner === 'mse-android@example.com' || nativeOwner === 'mse-desktop@example.com') {
      host.setAttribute('data-mse-shell-owner', nativeOwner);
      Array.prototype.forEach.call(mountPoint.querySelectorAll(':scope > div[data-mse-shell-owner]'), function (prior) {
        if (prior.getAttribute('data-mse-shell-owner') === nativeOwner && !prior.childNodes.length &&
          prior.getAttribute('style') === host.getAttribute('style')) prior.remove();
      });
    }
    mountPoint.appendChild(host);
    var mountedBody = doc.body;
    if (win.MutationObserver) {
      var panelLifecycle = new win.MutationObserver(function (records) {
        var replacement = doc.body && doc.body !== mountedBody;
        if (replacement) {
          mountedBody = doc.body;
          if (watchPageLayout) watchPageLayout();
        }
        var remounted = mountedBody && records.some(function (record) {
          return record.target === mountedBody && record.addedNodes.length && Array.prototype.indexOf.call(record.removedNodes, host) !== -1;
        });
        if ((replacement || remounted) && !host.isConnected) {
          closePop(false);
          mountedBody.appendChild(host);
          place();
        }
        if (pop && state.question && state.question.node) {
          var qnode = state.question.node;
          if (!qnode.isConnected || (qnode === presentedQuestion && (
            (presentedFormulation && !qnode.contains(presentedFormulation)) || (presentedStem && !qnode.contains(presentedStem))
          ))) {
            if (state.route === 'answers') closePop();
            else retiredAnswerView = state.question;
          }
        }
      });
      panelLifecycle.observe(doc.documentElement, { childList: true, subtree: true });
    }
    pageVisibility();
    place();
    if (win.ResizeObserver) {
      var hostResize = new win.ResizeObserver(resizePlacement);
      hostResize.observe(host);
      hostResize.observe(safeArea);
    }
    if (win.MutationObserver) {
      var pageStyle = new win.MutationObserver(refreshPlacement);
      var watchPageLayout = function () {
        var attributes = { attributes: true, attributeFilter: ['class', 'style'] };
        pageStyle.disconnect();
        pageStyle.observe(doc.documentElement, attributes);
        if (doc.body) pageStyle.observe(doc.body, attributes);
      };
      watchPageLayout();
    }

    win.__mse = {
      onDebugTraffic: debugTraffic,
      open: function () { openPop(); return true; },
      close: closePop,
      identity: identity,
      questions: readQuestions,
      types: function () {

        var out = { supported: Object.keys(TYPE_INFO), unsupported: Object.keys(UNSUPPORTED) };
        return out;
      },
      current: function () { return currentQuestion(readQuestions()); },
      rows: function () { return state.rows; },
      meta: function () { return attemptMeta(); },
      learnId: function () { return learnFromCabinet(); },
      apply: function (label) {
        var q = state.question || currentQuestion(readQuestions());
        if (!q) return false;
        return applyAnswer(q, { label: label });
      },
      applyAgentAnswer: function (ans, model, isCached, bestMatch) {
        applyAgentAnswer(ans, model, isCached, bestMatch);
        render();
        return true;
      },
      snifDump: function () { return snifDump(); },
      agent: function () { return state.agent; },
      runAgent: function () { runAgent(false); return true; },
      log: function () { return log.slice(-40); },
      clearLog: function () { log = []; render(); return true; },
      copy: function (t) { return win.MSEBridge ? win.MSEBridge.copy(t) : Promise.resolve(false); },
      bridge: function () { return win.MSEBridge || null; },
      settings: function (open) {
        if (open) { if (!pop) openPop(); state.route = 'gateway'; render(); }
        return win.MSEBridge ? win.MSEBridge.status() : null;
      },
      profile: function (open) {
        if (open !== false) { if (!pop) openPop(); state.route = 'profile'; render(); }
        return true;
      },

      gateway: function (url) { return checkGateway(String(url || '').trim()).then(function (r) { return r ? { ok: true } : { ok: false, probe: state.gw.probe }; }); },
      route: function (r) { if (r) { if (!pop) openPop(); state.route = r; render(); } return state.route; },
      getRoute: function () { return (state.route === 'account' ? 'profile' : state.route); },
      dumpsQueued: function () {
        var br = win.MSEBridge;
        return br ? (br.getDumpsQueued ? br.getDumpsQueued() : br.dumpsQueued) : 0;
      },
      onDumpQueueChange: function () {
        if (pop) render();
      },
      pos: function () { return { x: pos.x, y: pos.y }; },
      move: function (x, y) { desiredPos.x = x; desiredPos.y = y; place(); ls.set(CONFIG.posKey, JSON.stringify({ x: pos.x, y: pos.y })); return { x: pos.x, y: pos.y }; },
      toast: toast,


      root: function () {


        return wrap || root || null;
      },
      state: function () {
        return {
          visible: !!pop,
          route: state.route,
          pill: {
            text: String((pill.querySelector('span:not([data-mse-badge])') || pill).textContent || '').trim(),
            left: pill.style.left, top: pill.style.top, w: pill.offsetWidth, h: pill.offsetHeight,
            badge: badge ? String(badge.textContent) : null
          },
          pop: pop ? {
            left: pop.style.left, top: pop.style.top, w: pop.offsetWidth, h: pop.offsetHeight,
            text: String(pop.textContent || '').replace(/\s+/g, ' ').trim(),
            controls: controls()
          } : null,
          rows: state.rows,
          loading: state.loading,
          error: state.error,
          agent: state.agent,

          ai: state.agent && state.agent.state === 'ok' ? { state: 'ok', text: state.agent.answer, model: state.agent.model }
            : state.agent && state.agent.state === 'error' ? { state: 'error', text: state.agent.text }
            : state.agent && state.agent.state === 'running' ? { state: 'running', text: '' }
            : null,
          gatewayModel: state.gatewayModel || ls.get('mse.gateway.lastModel', null),
          tier: state.tier,
          meta: state.meta,
          identity: identity(),
          bridge: win.MSEBridge ? win.MSEBridge.status() : null,
          log: log.slice(-12),
          question: state.question ? {
            text: state.question.text.slice(0, 120),
            type: state.question.type,
            kind: state.question.kind,
            supported: state.question.supported,
            identity: state.question.identity,
            questionId: state.question.questionId,
            answers: state.question.answers.map(function (a) { return a.text; }),
            controls: (state.question.controls || []).map(function (c) { return { kind: c.kind, placeNo: c.placeNo }; })
          } : null
        };
      }
    };
    var pendingTraffic = win.__msePendingTraffic || [];
    win.__msePendingTraffic = [];
    if (pendingTraffic.length) debugTraffic(pendingTraffic[pendingTraffic.length-1]);

    function controls() {
      var out = {};
      if (!pop) return out;
      Array.prototype.forEach.call(pop.querySelectorAll('[data-mse]'), function (n) {
        var r = n.getBoundingClientRect();
        var key = n.getAttribute('data-mse');
        out[key] = { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
        if (key === 'profile-btn') {
          out['settings-gear'] = out[key];
        }
      });
      Array.prototype.forEach.call(pop.querySelectorAll('.ans, .btn, .val, .row, .ib'), function (n, i) {
        var r = n.getBoundingClientRect();
        out['c' + i] = { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), text: String(n.textContent || '').trim().slice(0, 40) };
      });
      return out;
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
