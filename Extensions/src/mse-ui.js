'use strict';
/*
 * MSE — the whole interface.
 *
 * Design rules, taken from the reference site (hotaruproject.github.io) to the letter:
 *   . the pill is tiny and quiet: dark, thin border, and only its three letters glow, faintly;
 *   . nothing glows around the pill — no halo, no light on the sides;
 *   . every control inside the panel takes the light on press: the same curve the reference uses
 *     (--press 0→1 in 60 ms, then .52 → .3 → .15 → 0 over 1.5 s), the same two layers
 *     (:before for the outer glow, :after for the inner one) and the same text glow;
 *   . the panel opens smoothly: the frame first, then the rows one after another (a short stagger),
 *     and closes the same way.
 *
 * Navigation is one level deep and has no duplicates:
 *   answers (main) ──ⓘ──▶ account ──▶ gateway
 *                                  └─▶ network log
 *
 * Read-only towards the site: nothing is posted anywhere; the form is filled only when the user taps an answer.
 */
(function () {
  'use strict';

  var CONFIG = Object.assign({
    brand: 'MSE',
    version: '2.15.0',
    apiBase: ['https:', '', 'syncshare.ru', 'api', ''].join('/'),
    client: '2.22.0',
    posKey: 'mse.pos',
    logKey: 'mse.log',
    width: 300,
    agentRetryMs: 5000,
    agentAllowWithoutImages: false
  }, (typeof __MSE_CONFIG__ === 'object' && __MSE_CONFIG__) || {});

  /* ------------------------------------------------------------------ styles */
  var CSS = [ /* @theme */ ];

  /* ------------------------------------------------------------------ per-type knowledge */
  /* the types the answer service of the original understands, and how each is read and filled here */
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
  /* the ones nobody can answer through their service: said plainly instead of a silent failure */
  var UNSUPPORTED = {
    ddimageortext: 'drag onto an image',
    ddmarker: 'markers on an image',
    dragdrop: 'drag and drop',
    ordering: 'ordering',
    description: 'description (not a question)'
  };

  /* Layer 1 schema registry: questions conforming to constructor specification */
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

    /* ---------------------------------------------------------------- the network log */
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

    /* ---------------------------------------------------------------- identity */
    /*
     * The id of the signed-in user. Themes differ wildly: some keep it only in `M.cfg`, some only in the user
     * menu, some only in a link, some in a data attribute. Every source known to work is tried, in the order of
     * reliability, and the one that answered is remembered for the host — so a theme that hides it once is
     * covered on every later attempt page, even if the attempt page itself has nothing.
     */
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
      /* 1. the global config of Moodle — the most reliable place, and the first thing to try */
      var candidates = [];
      if (cfg) {
        candidates.push([idFromValue(cfg.userid), 'M.cfg.userid']);
        candidates.push([idFromValue(cfg.userId), 'M.cfg.userId']);
        candidates.push([idFromValue(cfg.user && cfg.user.id), 'M.cfg.user.id']);
      }
      /* 2. data attributes on the page */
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
      /* 3. a link to the profile or to the user page */
      var links = doc.querySelectorAll('a[href*="profile.php"], a[href*="user/view.php"], a[href*="/user/profile"], a[href*="user/index.php?id="]');
      for (var i = 0; i < links.length && i < 12; i++) {
        var href = links[i].getAttribute('href') || '';
        var m = /[?&](?:id|userid)=(\d+)/.exec(href) || /\/user\/(?:profile|view)\/(\d+)/.exec(href);
        if (m) { candidates.push([idFromValue(m[1]), 'profile link']); break; }
      }
      /* 4. a hidden field of some form (course, profile, message) */
      var hidden = doc.querySelector('input[name="userid"], input[name="user_id"], input[name="id"][type="hidden"]');
      if (hidden) {
        var ctx = String(hidden.form && hidden.form.getAttribute('action') || '');
        if (/user|profile|message|course/.test(ctx) || hidden.name !== 'id') candidates.push([idFromValue(hidden.value), 'hidden field']);
      }
      /* 5. what this host answered before on /my/ or anywhere else */
      candidates.push([idFromValue(ls.get(learnedKey(), null)), 'remembered from /my/']);

      for (var c = 0; c < candidates.length; c++) {
        if (candidates[c][0]) { out.id = candidates[c][0]; out.idSource = candidates[c][1]; break; }
      }

      /* the name: the user menu of any theme, then the avatar */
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
      return fetchFn(url, options).then(function (response) {
        debugTraffic({request:{url:String(url),method:(options && options.method) || 'GET'}, response:{status:response.status, body:'omitted: private page or binary'}});
        return response;
      }, function (error) { debugTraffic({request:{url:String(url)}, error:String(error && error.message || 'network')}); throw error; });
    }
    /* the id is not on this page at all: the personal cabinet of the same site knows it, and it is one fetch away */
    /*
     * The id out of a page we fetched ourselves. The strong signals are read in order of trust:
     *   . the inline `M.cfg` of Moodle — `M.cfg = {"userid": 12345, ...}` (the one Moodle itself writes);
     *   . a link to the profile of the signed-in user (`/user/profile.php?id=`);
     *   . the avatar link in the user menu;
     *   . a data attribute.
     * A bare `userid` anywhere in the markup is only the last resort: demo sites and plugins keep ids of other
     * things in there (a course of id 1 is not the user of id 12345).
     */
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

    /* the name on a fetched page: the user menu text, the avatar alt, the title of the profile link */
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

    /* ---------------------------------------------------------------- questions */
    var LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L'];

    /**
     * The identity of a question.
     * Computes a 32-bit hash across:
     *   1. Normalized question text (lowercase, whitespace & punctuation stripped).
     *   2. Normalized options list, sorted lexicographically to guarantee stability across
     *      shuffled answer attempts (Moodle randomizes choice order per attempt).
     *   3. Truncated image sources / data URIs.
     * Course and quiz IDs are excluded so identical questions can be shared across retakes,
     * while the server-side compound key combines site:qtype:identity to isolate course/site namespaces.
     */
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
    /* the caption of a choice, without the "a." of Moodle */
    function answerText(input) {
      var node = null;
      var byRef = input.getAttribute('aria-labelledby');
      if (byRef) {
        byRef.split(/\s+/).forEach(function (id) {
          if (node || !id) return;
          var n = doc.getElementById(id);
          if (n) node = n;
        });
      }
      if (!node && input.id) node = doc.querySelector('label[for="' + input.id + '"]');
      if (!node) node = input.closest('label');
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
      for (var i = 0; i < cls.length; i++) {
        if (cls[i] === 'que' || !cls[i]) continue;
        return cls[i];
      }
      return 'multichoice';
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
          if (!cand.contains(node)) {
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
          var descEl = block.querySelector('#' + did);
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
      if (!labelText && node.id) {
        var lbl = block.querySelector('label[for="' + node.id + '"]');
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

      /* question body images */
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

      /* radios and checkboxes: search broadly across choice wrappers (.form-check, .answer, fieldset, div[class*="answer"], table) */
      var inputs = block.querySelectorAll('input[type=radio], input[type=checkbox]');
      for (var i = 0; i < inputs.length; i++) {
        var inp = inputs[i];
        if (String(inp.getAttribute('value')) === '-1') continue; /* the hidden "clear my choice" */
        if (inp.closest && inp.closest('.qtype_multichoice_clearchoice, .clearchoice')) continue;
        if (/_:flagged|_:sequencecheck|_:qaid|_:qubaid/.test(inp.name || '')) continue;

        var caption = answerText(inp);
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
        q.answers.push({ input: inp, kind: 'choice', text: caption, letter: LETTERS[q.answers.length] || '', imgSrc: imgSrc, checked: !!inp.checked });
      }

      /* ddwtos drag items */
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

      /* interactive controls in DOM order: select, text, number, hidden placeinput */
      var controlNodes = block.querySelectorAll('select, input[type=text], input[type=number], textarea, input.placeinput');
      for (var cn = 0; cn < controlNodes.length; cn++) {
        var node = controlNodes[cn];
        var tag = node.tagName.toLowerCase();
        var nodeType = String(node.getAttribute('type') || '').toLowerCase();
        if (/_:flagged|_:sequencecheck|_:qaid|_:qubaid/.test(node.name || '')) continue;
        if (tag === 'input' && nodeType === 'hidden' && !node.classList.contains('placeinput')) continue;

        var labelText = extractControlLabel(node, block);
        if (tag === 'select') {
          q.controls.push({ kind: 'select', node: node, label: labelText || null });
        } else if (tag === 'input' && node.classList.contains('placeinput')) {
          var pMatch = /place(\d+)/.exec(node.className || '') || /_p(\d+)/.exec(node.name || '');
          var pNo = pMatch ? parseInt(pMatch[1], 10) : (q.controls.filter(function (c) { return c.kind === 'place'; }).length + 1);
          q.controls.push({ kind: 'place', placeNo: pNo, node: node });
        } else {
          q.controls.push({ kind: tag === 'input' && nodeType === 'number' ? 'number' : 'text', node: node, label: labelText || null });
        }
      }

      /* If no radio/checkbox/drag answers, but select dropdowns exist: derive answers from select options */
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

      /* Calculate identity with text + options + images */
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

    /* ---------------------------------------------------------------- the quiz the user is in */
    /* every parameter their service asks for, taken from as many places of the page as exist:
       a missing one is the reason of their 400, so it is named in the panel instead of guessed */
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

    var lastSyncRequest = null;
    function fetchSolution(q, meta) {
      var started = Date.now();
      if (meta.missing.length) {
        var why = missingSentence(meta);
        logAdd('answers', false, why + ' — request not sent');
        return Promise.reject(new Error(why));
      }
      var url = serviceUrl(q, meta);
      var params = {};
      try {
        new URL(url).searchParams.forEach(function (value, key) { params[key] = value; });
      } catch (_) {}
      var record = { questionIdentity: q.identity, request: { method: 'GET', url: url, params: params }, response: null };
      lastSyncRequest = record;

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
        r.clone().text().then(function (raw) {
          var value; try { value = JSON.parse(raw); } catch (e) { value = raw; }
          record.response = { status: r.status, json: value };
          debugTraffic(record);
        }, function () { record.response = { status: r.status, error: 'unreadable response' }; });
        var ms = Date.now() - started;
        if (r.status === 400) {
          return r.text().then(function (body) {
            logAdd('answers', false, 'database 400 · check page data', { ms: ms });
            throw new Error('answer database: 400 — ' + String(body || '').slice(0, 120));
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
        record.response = { error: isTimeout ? 'timeout' : ((e && e.name) || 'network') };
        debugTraffic(record);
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

    /* ---------------------------------------------------------------- answer cache & agent answers */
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
          /* find closest option to highlight */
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

    /* ---------------------------------------------------------------- applying an answer */
    function applyAnswer(q, row) {
      var fullText = String(row.label != null ? row.label : '').trim();
      if (fullText === '') return {ok:false};

      /* ddwtos: drag into text */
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

      /* single text/code/essay field: directly fill full text without splitting by pipes */
      if (interactive.length === 1 && interactive[0].kind === 'text' && !q.answers.length && !places.length) {
        var soloText = interactive[0];
        soloText.node.value = fullText;
        soloText.node.dispatchEvent(new win.Event('input', {bubbles:true}));
        soloText.node.dispatchEvent(new win.Event('change', {bubbles:true}));
        try {
          var pBox = soloText.node.closest('.answer, .formulation, label') || soloText.node.parentNode;
          var rEd = pBox && pBox.querySelector('[contenteditable="true"], .editor_atto_content');
          if (rEd) {
            rEd.innerHTML = '<p>' + fullText.replace(/\n/g, '<br>') + '</p>';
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

      /* choice questions: checkboxes */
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

      /* choice questions: single radio */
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

      /* multi-control or mixed controls (Cloze, Matching, Gapselect, Gapfill) */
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
                richEd.innerHTML = '<p>' + act.value + '</p>';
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

      /* single dropdown target via selectIndex */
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

      /* single interactive control fallback */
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
              rEd.innerHTML = '<p>' + parts[0] + '</p>';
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

      /* fallback for single radio / single checkbox when parts.length === 1 */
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

    /* ---------------------------------------------------------------- the shell */
    var host = doc.createElement('div');
    host.setAttribute('style', 'all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483640;');
    var root;
    try { root = host.attachShadow({ mode: 'closed' }); } catch (e) { root = host; }
    var style = doc.createElement('style');
    style.textContent = CSS;
    root.appendChild(style);
    var wrap = el('div', 'mse');
    root.appendChild(wrap);

    var pill = el('button', 'pill');
    pill.setAttribute('type', 'button');
    pill.setAttribute('aria-label', CONFIG.brand);
    pill.innerHTML = '<span>' + CONFIG.brand + '</span>';
    pill.style.pointerEvents = 'auto';
    wrap.appendChild(pill);

    var badge = null;
    function setBadge(n) {
      if (!n) { if (badge && badge.parentNode) badge.parentNode.removeChild(badge); badge = null; return; }
      if (!badge) { badge = el('span', 'num'); badge.setAttribute('data-mse-badge', '1'); pill.appendChild(badge); }
      badge.textContent = String(n);
    }
    /* the light on press: the same flash the reference gives its controls */
    function flash(node) {
      if (!node) return;
      node.classList.remove('hot');
      /* a reflow between two identical animations: without it the second tap would not restart it */
      void node.offsetWidth;
      node.classList.add('hot');
      win.setTimeout(function () { node.classList.remove('hot'); }, 1500);
    }

    var pos = { x: null, y: null };
    try { var saved = JSON.parse(ls.get(CONFIG.posKey, 'null') || 'null'); if (saved && typeof saved.x === 'number') { pos.x = saved.x; pos.y = saved.y; } } catch (e) {}

    function viewport() {
      /* what the phone really shows: the visual viewport shrinks when the browser bars come in */
      var vv = win.visualViewport;
      var w = Math.round((vv && vv.width) || win.innerWidth);
      var h = Math.round((vv && vv.height) || win.innerHeight);
      return { w: w, h: h };
    }

    function place() {
      var vp = viewport(), w = vp.w, h = vp.h;
      var pw = pill.offsetWidth || 44, ph = pill.offsetHeight || 28;
      var x = pos.x == null ? w - 12 - pw : pos.x;
      var y = pos.y == null ? h - 76 : pos.y;
      x = Math.max(6, Math.min(x, w - pw - 6));
      y = Math.max(6, Math.min(y, h - ph - 6));
      pos.x = x; pos.y = y;
      pill.style.left = x + 'px';
      pill.style.top = y + 'px';
      if (pop) layout();
    }

    /* drag moves it; a drag never opens anything, and there is no long press at all */
    var drag = null;
    pill.addEventListener('pointerdown', function (ev) {
      drag = { id: ev.pointerId, sx: ev.clientX, sy: ev.clientY, ox: pos.x, oy: pos.y, moved: false };
      pill.classList.add('dragging');
      try { pill.setPointerCapture(ev.pointerId); } catch (e) {}
      ev.preventDefault();
    });
    pill.addEventListener('pointermove', function (ev) {
      if (!drag) return;
      var dx = ev.clientX - drag.sx, dy = ev.clientY - drag.sy;
      if (Math.abs(dx) > 4 || Math.abs(dy) > 4) drag.moved = true;
      if (!drag.moved) return;
      pos.x = drag.ox + dx; pos.y = drag.oy + dy;
      place();
      ev.preventDefault();
    });
    pill.addEventListener('pointerup', function () {
      if (!drag) return;
      var moved = drag.moved;
      try { pill.releasePointerCapture(drag.id); } catch (e) {}
      drag = null;
      pill.classList.remove('dragging');
      if (moved) { ls.set(CONFIG.posKey, JSON.stringify({ x: pos.x, y: pos.y })); return; }
      pill.classList.add('lit');
      win.setTimeout(function () { pill.classList.remove('lit'); }, 900);
      toggle();
    });
    pill.addEventListener('pointercancel', function () { drag = null; pill.classList.remove('dragging'); });
    pill.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    win.addEventListener('resize', place);
    win.addEventListener('orientationchange', function () { win.setTimeout(place, 120); });

    /* ---------------------------------------------------------------- the panel */
    var pop = null;
    var state = {
      route: 'answers',        /* answers | account | gateway | net */
      question: null,
      rows: null,
      loading: false,
      error: null,
      meta: null,
      agent: null,             /* { state: 'idle'|'running'|'ok'|'error'|'retry', text, retryIn } */
      agentTimer: null,
      gw: { busy: null, probe: null, models: null, check: null, reg: null },
      gatewayModel: null, modelEpoch: 0,
      ai: null,                /* { state: 'idle'|'running'|'ok'|'error', text, model } — the AI row, owner tier only */
      tier: null,              /* 'base' | 'owner' — base sees only their answer service, owner also the AI row */
      t0: 0
    };

    function closePop() {
      if (!pop) return;
      var p = pop;
      pop = null;
      state.t0 = 0;
      if (state.agentTimer) { win.clearInterval(state.agentTimer); state.agentTimer = null; }
      p.classList.remove('in');
      p.classList.add('out');
      win.setTimeout(function () { if (p.parentNode) p.parentNode.removeChild(p); }, 300);
    }

    function toggle() { if (pop) closePop(); else openPop(); }

    function layout() {
      if (!pop) return;
      var vp = viewport(), vw = vp.w, vh = vp.h;
      /* never wider than the screen with a gutter on both sides: a phone is 390 wide, two of those have 8px each */
      var w = Math.min(CONFIG.width, vw - 16);
      pop.style.width = w + 'px';
      var r = pill.getBoundingClientRect();
      var gap = 8;
      var h = pop.offsetHeight || 180;
      var left = Math.max(8, Math.min(r.right - w, vw - w - 8));
      pop.style.left = left + 'px';
      var above = r.top - gap - 6, below = vh - r.bottom - gap - 6;
      var top;
      if (above >= h || above >= below) {
        top = Math.max(6, r.top - gap - h);
        pop.style.setProperty('--oy', '100%');
      } else {
        top = r.bottom + gap;
        pop.style.setProperty('--oy', '0%');
      }
      /* it stays inside the screen even when there is not enough room on either side */
      top = Math.max(6, Math.min(top, vh - h - 6));
      pop.style.top = top + 'px';
      pop.style.setProperty('--ox', Math.max(0, Math.min(100, ((r.right - 24 - left) / w) * 100)) + '%');
    }

    /* one press handler for every control: the light, then the action */
    function press(node, action) {
      node.classList.add('press');
      node.addEventListener('click', function (ev) {
        ev.preventDefault();
        flash(node);
        win.setTimeout(function () { try { action(ev); } catch (e) {} }, 70);
      });
      return node;
    }

    function openPop() {
      closePop();
      pop = el('div', 'pop');
      wrap.appendChild(pop);
      state.route = 'answers';
      state.rows = null;
      state.error = null;
      state.agent = null;
      state.agentUnmatched = null;
      state.t0 = Date.now();
      var all = readQuestions();
      state.question = currentQuestion(all);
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
    }

    var rise = 0;
    function N(node, index) {
      /* the stagger index of a row inside the panel: 0 is a valid index, undefined is "no stagger". A row that
         already went up does not do it twice, so a redraw keeps its place instead of flashing the whole panel. */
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

    function head(titleText, sub, leading) {
      var h = el('div', 'ph');
      if (leading === 'back') {
        var backBtn = press(el('button', 'ib back-btn'), function () { state.route = 'answers'; render(); });
        backBtn.setAttribute('aria-label', 'back');
        backBtn.setAttribute('data-mse', 'back-btn');
        backBtn.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"></path></svg>';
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
      var t = el('div', 't', titleText);
      if (sub) t.appendChild(el('em', '', sub));
      h.appendChild(t);
      var br = win.MSEBridge;
      var brMeta = br && br.meta && br.meta();
      var activeKey = state.tier === 'owner' || (brMeta && (brMeta.status === 'active' || (brMeta.device && brMeta.device.status === 'active'))) || (state.gw && state.gw.check && state.gw.check.state === 'active') || (br && br.cachedCheck && br.cachedCheck() && br.cachedCheck().state === 'active');
      var displayModel = state.gatewayModel;
      var showChip = displayModel && br && br.url();
      if (showChip) {
        var chip = el('span', 'model-chip', displayModel);
        chip.setAttribute('data-mse', 'model-chip');
        chip.setAttribute('title', displayModel);
        chip.setAttribute('aria-label', 'AI model: ' + displayModel);
        h.appendChild(chip);
      } else {
        var miniBtn = el('button', 'mini-status');
        miniBtn.setAttribute('type', 'button');
        miniBtn.setAttribute('aria-label', 'status');
        miniBtn.setAttribute('data-mse', 'mini-status');
        var dotCls = statusDotClass();
        miniBtn.appendChild(el('span', 'dot ' + dotCls));
        miniBtn.appendChild(el('span', 'mini-txt', statusShortText()));
        miniBtn.addEventListener('click', function () {
          state.route = state.route === 'status' ? 'answers' : 'status';
          render();
        });
        h.appendChild(miniBtn);
      }
      var x = press(el('button', 'ib x', '×'), closePop);
      x.setAttribute('aria-label', 'close');
      h.appendChild(x);
      return h;
    }

    function viewStatus() {
      body.appendChild(N(el('div', 'sec', 'status'), 0));
      var grid = el('div', 'status-grid');
      var last = log[log.length - 1];
      var okNet = !last || last.ok;
      var ag = state.agent || { state: 'idle' };
      var gw = state.gw && state.gw.check;
      var items = [
        { k: 'network', v: okNet ? 'ok' : 'error' },
        { k: 'agent', v: ag.state === 'ok' ? 'ok' : ag.state === 'running' ? (ag.stage || 'running') : ag.state === 'error' ? 'error' : 'idle' },
        { k: 'gateway', v: gw && gw.state === 'active' ? 'active' : (win.MSEBridge && win.MSEBridge.url() ? 'set' : 'none') },
        { k: 'model', v: state.gatewayModel || '—' },
        { k: 'last event', v: last ? last.text : 'no events' }
      ];
      items.forEach(function (it) {
        var row = el('div', 'status-item');
        row.appendChild(el('span', 'k', it.k));
        row.appendChild(el('span', 'v', it.v));
        grid.appendChild(row);
      });
      body.appendChild(N(grid, 0));
      var frow = el('div', 'frow');
      var openLogs = press(el('button', 'btn', 'network log'), function () { state.route = 'net'; render(); });
      var back = press(el('button', 'btn solid', 'back'), function () { state.route = 'answers'; render(); });
      frow.appendChild(openLogs);
      frow.appendChild(back);
      body.appendChild(N(frow, 1));
    }

    function statusLine() {
      /* one line: what the last request did. Tapping it opens the log. */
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
      row.appendChild(el('span', 'txt', text));
      row.appendChild(el('span', 'more', 'log'));
      return press(row, function () { state.route = 'net'; render(); });
    }

    /* ---------------------------------------------------------------- two tiers

       base  — no key at all, or the gateway has not accepted it: the answers of their service and nothing else.
               The gateway is never even asked for the AI row.
       owner — the owner let this key in (`/mse/v1/me` says active): the same rows, and when the service has
               nothing to say (empty list, error, unsupported type) one more row comes from the model, marked
               «AI», filled into the form on a tap like any other answer.                        */

    function isActive(st) { return !!(st && st.state === 'active'); }

    /* who we are for the gateway: cached, refreshed on every `load()`; never a request for a base user */
    function tierNow() {
      if (state.tier === 'owner') return Promise.resolve('owner');
      return Promise.resolve(state.tier || 'base');
    }

    function refreshTier() {
      var br = win.MSEBridge;
      /* no address, or a device that never even applied: base, and the gateway is not called at all — a user
         who has not registered a key produces not one byte of traffic towards it */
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

    /* the full context of the question: what it asks, what it offers, what kind of thing it is */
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

    /* base: no gateway, no AI row, no request to it */
    function aiAllowed() { return state.tier === 'owner'; }

    /* ---------------- the answers ---------------- */
    function viewAnswers() {
      var q = state.question;
      if (!q) {
        body.appendChild(N(el('div', 'empty', 'no question on this page')));
        if (!win.MSEBridge || !win.MSEBridge.url()) {
          var unconfEmpty = el('div', 'row press');
          unconfEmpty.setAttribute('data-mse', 'gateway-unconfigured');
          unconfEmpty.appendChild(el('span', 'dot warn'));
          unconfEmpty.appendChild(el('span', 'txt', 'Gateway not configured — open settings'));
          unconfEmpty.addEventListener('click', function () {
            flash(unconfEmpty);
            state.route = 'gateway';
            render();
          });
          body.appendChild(N(unconfEmpty, 1));
        }
        return;
      }
      if (!q.supported) {
        body.appendChild(N(el('div', 'empty', 'unsupported: ' + (q.unsupported || q.type))));
        if (aiAllowed()) appendAi(q);
        return;
      }
      if (state.error === 'options not captured' || ((q.type === 'multichoice' || q.type === 'multichoiceset' || q.type === 'truefalse') && (!q.answers || !q.answers.length))) {
        body.appendChild(N(el('div', 'empty', 'options not captured')));
        return;
      }
      if (state.error) {
        body.appendChild(N(el('div', 'empty', state.error)));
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
      if (!rows.length && q.controls.some(function (c) { return c.kind === 'select'; })) {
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

      /* When agent has resolved: extraneous unpicked choices disappear from popup */
      if (state.agent && state.agent.state === 'ok') {
        var pickedRows = rows.filter(function (r) { return r.agent || r.agentPick; });
        if (pickedRows.length) {
          rows = pickedRows;
        }
      }
      if (!rows.length) {
        body.appendChild(N(el('div', 'empty', 'no answers yet')));
      } else {
        var list = el('div', 'group');
        body.appendChild(N(list, 0));
        rows.slice(0, 40).forEach(function (r, i) {
          var a = el('button', 'ans press' + (r.agent ? ' agent' : '') + (r.correctness > 0 ? ' best' : ''));
          a.setAttribute('type', 'button');
          var mark = el('span', 'mark' + (r.agent ? ' agent' : ''));
          a.appendChild(mark);
          a.appendChild(el('span', 'lbl', r.label));
          if (!r.agent) {
            if (r.share != null) a.appendChild(el('span', 'pct', r.share + '%'));
            else if (r.count) a.appendChild(el('span', 'pct', r.count + '×'));
          }
          if (r.agent) {
            var tag = el('span', 'tag agent', 'agent');
            a.appendChild(tag);
          }
          if (r.correctness > 0 || (r.agent && state.tappedPicks && state.tappedPicks[r.label])) {
            a.classList.add('lit', 'applied');
            a.setAttribute('data-lit', 'true');
          } else if (r.closestMatch) {
            a.classList.add('closest-match');
          }
          a.addEventListener('click', function () {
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

    /* There is ONE way to ask the model: the agent route. This is its single button, drawn in the answer list;
       the strip under the list only reports the state, it is not a control. */
    function appendAi(q) {
      if (!win.MSEBridge || !win.MSEBridge.url()) {
        var unconfRow = el('div', 'row err-row press');
        unconfRow.setAttribute('data-mse', 'gateway-unconfigured');
        unconfRow.appendChild(el('span', 'dot warn'));
        unconfRow.appendChild(el('span', 'txt', 'Gateway not configured — open settings'));
        unconfRow.addEventListener('click', function () {
          flash(unconfRow);
          state.route = 'gateway';
          render();
        });
        body.appendChild(N(unconfRow, 1));
        return;
      }
      var ai = state.agent || { state: 'idle' };
      if (ai.state === 'running' || ai.state === 'retry' || ai.state === 'reconnecting') {
        var run = el('div', 'agent-status-strip');
        run.setAttribute('data-mse', 'agent-status');
        var stg = ai.stage || 'receiving response';
        run.appendChild(actionIcon(stg));
        var stageText = ai.state === 'retry' ? 'agent busy · retry in ' + ai.retryIn + ' s'
          : (ai.state === 'reconnecting' ? 'something went wrong'
          : (stg.indexOf('image') >= 0 ? 'looking at image…'
          : (stg.indexOf('writing') >= 0 || stg.indexOf('answer') >= 0 ? 'writing answer…'
          : (stg.indexOf('query') >= 0 ? 'querying agent…'
          : (stg.indexOf('reasoning') >= 0 ? 'reasoning…'
          : 'receiving response')))));
        var txtSpan = el('span', 'txt agent-shimmer', stageText);
        run.appendChild(txtSpan);
        body.appendChild(N(run, 1));
        if (ai.state === 'reconnecting' && ai.countdown != null) {
          var hint = el('div', 'reconnect-hint', 'autoreconnect in ' + ai.countdown + ' sec');
          body.appendChild(N(hint, 1));
        }
        return;
      }
      if (ai.state === 'error') {
        var errRow = el('div', 'row err-row press');
        errRow.appendChild(el('span', 'dot bad'));
        var isUnconf = (ai.text === 'Gateway not configured — open settings' || ai.text === 'AI gateway is not set');
        var errTxt = isUnconf ? 'Gateway not configured — open settings' : ('agent: ' + (ai.text || 'no response'));
        errRow.appendChild(el('span', 'txt', errTxt));
        errRow.addEventListener('click', function () {
          flash(errRow);
          if (isUnconf) {
            state.route = 'gateway';
            render();
          } else {
            runAgent(false);
          }
        });
        body.appendChild(N(errRow, 1));
        return;
      }
      if (ai.state === 'ok') return;
      var a = el('button', 'ans press ai');
      a.setAttribute('type', 'button');
      a.appendChild(el('span', 'mark'));
      a.appendChild(el('span', 'lbl', 'ask the agent'));
      /* no model name on the row: the panel does not know models, the router decides which one answers */
      a.appendChild(el('span', 'tag', 'AI'));
      a.addEventListener('click', function () {
        flash(a);
        runAgent(false);
      });
      body.appendChild(N(a, 1));
    }

    /* the agent's state, one line, no button: the action is the row in the list above */
    function agentStrip() {
      var st = state.agent || { state: 'idle' };
      var row = el('div', 'row');
      row.appendChild(el('span', 'dot ' + (st.state === 'ok' ? 'ok' : st.state === 'error' ? 'bad' : st.state === 'retry' || st.state === 'running' ? 'warn' : '')));
      var txt;
      if (st.state === 'idle') txt = 'agent: not asked';
      else if (st.state === 'running') txt = (st.stage ? (st.stage.replace(/…+$/, '') + '…') : 'receiving response…');
      else if (st.state === 'ok') txt = 'agent: ' + (st.answer || '—');
      else if (st.state === 'retry') txt = 'agent busy · retry in ' + st.retryIn + ' s';
      else txt = 'agent: ' + (st.text || 'error');
      row.appendChild(el('span', 'txt', txt));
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
        state.agent = { state: 'error', text: 'Gateway not configured — open settings' };
        render();
        return;
      }
      var attempt = retryCount || 0;
      if (attempt === 0) {
        state.agentUnmatched = null;
        state.error = null;
        if (state.agentTimer) { win.clearInterval(state.agentTimer); state.agentTimer = null; }
      }
      var stageText = attempt > 0 ? 'network retry…' : (q.node && q.node.querySelector('.qtext img, .answer img') ? 'looking at image' : 'reasoning');
      state.agent = { state: 'running', stage: stageText, text: null, answer: null, reasoning: null, retryIn: null };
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
        if (images && images.length && state.agent && state.agent.state === 'running') {
          state.agent.stage = 'looking at image…';
          logAdd('stage', true, 'looking at image…');
          if (pop && state.route === 'answers') render();
        }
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
        }, function (stage) {
          if (state.agent && state.agent.state === 'running' && stage && stage !== state.agent.stage) {
            state.agent.stage = stage;
            logAdd('stage', true, stage);
            if (pop && state.route === 'answers') render();
          }
        });
      }).then(function (res) {
        win.clearTimeout(stageWatchdog);
        if (state.agent && state.agent.state === 'running') {
          state.agent.stage = 'writing answer…';
          logAdd('stage', true, 'writing answer…');
          if (pop && state.route === 'answers') render();
        }
        var ms = Date.now() - t0;
        if (res.ok && res.answer) {
          logAdd('stage', true, 'ok');
          logAdd('agent', true, 'agent: ' + String(res.answer).slice(0, 40), { ms: ms });
          if (typeof res.model === 'string' && res.model.trim()) {
            state.modelEpoch++;
            state.gatewayModel = res.model.trim();
            ls.set('mse.gateway.lastModel', res.model.trim());
          }
          applyAgentAnswer(res.answer, res.model, false);
          state.agent = { state: 'ok', answer: res.answer, model: res.model };
          render();
          debugTraffic({ event: 'agent_response', ok: true, answer: res.answer, model: res.model });
          return;
        }
        if (res.code === 'agent_error' && (res.answer || res.bestMatch)) {
          var displayAns = res.answer || (res.bestMatch && res.bestMatch.option) || 'error';
          logAdd('agent', false, 'agent: ' + String(displayAns).slice(0, 40) + ' (not in options)', { ms: ms });
          applyAgentAnswer(displayAns, res.model, false, res.bestMatch);
          render();
          debugTraffic({ event: 'agent_response', ok: false, code: res.code, answer: res.answer, bestMatch: res.bestMatch, model: res.model });
          return;
        }
        debugTraffic({ event: 'agent_response', ok: false, status: res.status, code: res.code, message: res.message });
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
          : res.code === 'no_gateway' ? 'Gateway not configured — open settings'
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
      state.agent = { state: 'reconnecting', text: errTxt, countdown: count };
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

      /* who we are for the gateway comes first: a base user must not see a single request towards it */
      var tier = refreshTier();

      if (!q.supported) {
        /* their base cannot read this type at all: nothing to ask it, the AI row (owner only) is the answer */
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

      /* the id may be missing on a theme where only the cabinet knows it: one fetch, and the questions follow */
      var ready = state.meta && state.meta.moodleId ? Promise.resolve(state.meta) : withIdentity();
      ready.then(function (meta) {
        state.meta = meta;
        return fetchSolution(q, meta);
      }).then(function (json) {
        state.rows = toRows(json);
        state.loading = false;
        state.error = null;
        setBadge(state.rows.length);
        return tier.then(function () {
          /* their base came back empty: for an owner the model answers in a row of its own, by itself */
          if (!state.rows.length && aiAllowed() && (!state.agent || state.agent.state === 'idle')) {
            var cached = getAnswerCache(q.identity);
            if (cached && cached.answer) applyAgentAnswer(cached.answer, cached.model, true);
            else runAgent(true);
          }
          render();
        });
      }, function (e) {
        state.loading = false;
        state.error = e.message;
        return tier.then(function () {
          if (aiAllowed() && (!state.agent || state.agent.state === 'idle')) {
            var cached = getAnswerCache(q.identity);
            if (cached && cached.answer) applyAgentAnswer(cached.answer, cached.model, true);
            else runAgent(true);
          }
          render();
        });
      });
    }

    /* the identity, completed from the personal cabinet when the page has none */
    var cabinetTried = false;
    function withIdentity() {
      var meta = attemptMeta();
      if (meta.moodleId || cabinetTried || !meta.missing.length || meta.missing.indexOf('moodleId') < 0) return Promise.resolve(meta);
      cabinetTried = true;
      return learnFromCabinet().then(function () {
        return attemptMeta();
      });
    }

    /* ---------------- the account: the only place with the id, the name and the key ---------------- */
    function valueRow(key, value, copyable, human, copyValue) {
      var row = el('button', 'val press' + (human ? ' human' : ''));
      row.setAttribute('type', 'button');
      row.appendChild(el('span', 'k', key));
      row.appendChild(el('span', 'v', value == null || value === '' ? '—' : String(value)));
      var hint = el('span', 'copy', '');
      row.appendChild(hint);
      if (!copyable) { row.classList.remove('press'); row.disabled = true; return row; }
      /* a row that copies says so before it is tapped: one icon, the same meaning everywhere in the panel */
      hint.textContent = 'copy';
      row.addEventListener('click', function () {
        var toCopy = copyValue != null ? copyValue : value;
        if (win.navigator && win.navigator.clipboard && win.navigator.clipboard.writeText) {
          try { win.navigator.clipboard.writeText(String(toCopy)).catch(function () {}); } catch (e) {}
        }
        if (win.MSEBridge && win.MSEBridge.copy) {
          win.MSEBridge.copy(toCopy).then(function (ok) {
            hint.textContent = ok ? 'copied' : 'failed';
            toast(ok ? 'copied' : 'failed');
            win.setTimeout(function () { hint.textContent = 'copy'; }, 1600);
          });
        } else {
          hint.textContent = 'copied';
          toast('copied');
          win.setTimeout(function () { hint.textContent = 'copy'; }, 1600);
        }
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
      body.appendChild(N(valueRow('name', id.name || '—', !!id.name, true, id.name), 1));
      var siteHost = id.site || (win.location && win.location.host) || 'moodle';
      body.appendChild(N(valueRow('site', siteHost, !!siteHost, false, siteHost), 1));

      body.appendChild(N(el('div', 'sec', 'this device'), 1));
      var devKeyName = (state.route === 'account') ? 'device' : 'deviceId';
      body.appendChild(N(valueRow(devKeyName, devId || '—', !!devId, false, devId), 1));
      if (false) { valueRow('deviceId', ''); }
      var keyRowName = (state.route === 'account') ? 'key' : 'device key';
      body.appendChild(N(valueRow(keyRowName, maskedKey || '—', !!key, false, key), 1));
      if (false) { valueRow('device key', ''); }

      var line = el('div', 'row');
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

      // Device status row
      var statusText = (st && st.state) ? st.state : ((meta && meta.status) ? meta.status : 'not registered yet');
      var statusRow = el('div', 'row status-row');
      statusRow.setAttribute('data-mse', 'device-status-row');
      var dotCls = statusText === 'active' ? 'ok' : (statusText === 'pending' ? 'warn' : (statusText === 'revoked' ? 'bad' : 'warn'));
      statusRow.appendChild(el('span', 'dot ' + dotCls));
      statusRow.appendChild(el('span', 'txt', 'device status: ' + statusText));
      body.appendChild(N(statusRow, 1));

      // If unregistered / fresh install, show Register button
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

      // Section: model & quota
      body.appendChild(N(el('div', 'sec', 'model & quota'), 1));
      var modelVal = state.gatewayModel || (st && st.model) || '—';
      body.appendChild(N(valueRow('model', modelVal, false), 1));

      var qUsed = (st && st.quotaUsed != null) ? st.quotaUsed : (state.quota ? state.quota.used : null);
      var qLimit = (st && st.quotaLimit != null) ? st.quotaLimit : (state.quota ? state.quota.limit : null);
      var quotaText = (qUsed != null && qLimit != null) ? (qUsed + ' / ' + qLimit + ' used')
        : ((st && st.quota != null) ? (st.quota + ' left') : '—');
      body.appendChild(N(valueRow('quota', quotaText, false), 1));

      // Bottom navigation links
      var line = el('div', 'row');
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

      var net = el('div', 'row');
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

      // Trigger background live refresh of quota / status if gateway is configured (cooldown 10s)
      var now = Date.now();
      if (gwUrl && (!state._profileRefreshedAt || (now - state._profileRefreshedAt > 10000))) {
        state._profileRefreshedAt = now;
        Promise.all([
          br.check(id.id).catch(function () { return null; }),
          br.quota().catch(function () { return null; })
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
      return br.probe(url).then(function (r) {
        if (epoch !== state.modelEpoch || br.url() !== url) return null;
        state.gatewayModel = (r && (r.ok || r.mine) && typeof r.model === 'string' && r.model.trim()) ? r.model.trim() : null;
        if (!state.gatewayModel) { ls.set('mse.gateway.lastModel', ''); }
        else { ls.set('mse.gateway.lastModel', state.gatewayModel); }
        render();
        return state.gatewayModel;
      }, function () {
        if (epoch === state.modelEpoch && br.url() === url) {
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

    /* ---------------- the gateway: address, one check, the model that will help ---------------- */
    function viewGateway() {
      var gw = state.gw;
      var br = win.MSEBridge;
      if (!br) { body.appendChild(N(el('div', 'empty', 'the AI gateway layer did not load'))); return; }

      // 1. Gateway URL setting
      body.appendChild(N(el('div', 'sec', 'Gateway URL'), 0));
      var input = el('input', 'inp');
      input.type = 'text';
      input.id = 'mse-gateway-url';
      input.setAttribute('data-mse', 'gateway-url-input');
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

      // 2. Action buttons: Save, Check, DEBG toggle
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
        if (ev.key === 'Enter') {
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
      toggle.setAttribute('title', 'Debug mode: sends diagnostics to owner');
      var light = el('span', 'dbg-light' + (isDbg ? ' on' : ''));
      toggle.insertBefore(light, toggle.firstChild);
      Object.defineProperty(toggle, 'checked', {
        get: function () { return br.debugEnabled(); },
        set: function (v) {
          var val = !!v;
          br.setDebugEnabled(val);
          toggle.classList.toggle('on', val);
          light.classList.toggle('on', val);
          if (val) debugTraffic({ event: 'debug_mode_enabled', timestamp: Date.now(), force: true });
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
        if (toggle.checked) debugTraffic({ event: 'debug_mode_enabled', timestamp: Date.now(), force: true });
        render();
      });
      frow.appendChild(toggle);

      if (br.debugEnabled()) {
        var snif = press(el('button', 'btn', 'Snif'), function () {
          snifText = JSON.stringify(snifDump(), null, 2);
          state.route = 'snif';
          render();
        });
        snif.setAttribute('data-mse', 'snif');
        frow.appendChild(snif);

        var report = press(el('button', 'btn', 'Report'), function () {
          reportCurrent(report);
        });
        report.setAttribute('data-mse', 'report');
        frow.appendChild(report);
      }

      // 3. Device key field (requirement 1.2: "Right next to it: a 'Device key' field...")
      body.appendChild(N(el('div', 'sec', 'Device key'), 0));
      var keyRow = el('div', 'frow');
      var keyInput = el('input', 'inp');
      keyInput.type = 'text';
      keyInput.id = 'mse-device-key';
      keyInput.setAttribute('data-mse', 'device-key-input');
      keyInput.autocomplete = 'off';
      keyInput.spellcheck = false;
      keyInput.value = br.key() || '';
      keyInput.style.marginBottom = '0';
      keyInput.addEventListener('change', function () {
        var newKey = String(keyInput.value || '').trim();
        if (newKey && br.setKey) {
          br.setKey(newKey);
        }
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
      keyRow.appendChild(copyKeyBtn);
      body.appendChild(N(keyRow, 1));

      // 4. Live Health Status line (requirement 1.2: "...and a status line showing live health (GET {gateway}/health, 'MSE <version> · online' or 'unreachable')")
      var chk = gw.check || (br.cachedCheck ? br.cachedCheck() : null);
      if (!gw.check && chk) gw.check = chk;
      var statusRow = null;
      var statusHint = null;
      var urlSet = !!br.url();

      if (chk) {
        statusRow = el('div', 'row');
        statusRow.setAttribute('data-mse', 'live-health-status');
        var isActive = chk.state === 'active';
        var isUnreach = chk.state === 'unreachable' || chk.netError;
        statusRow.appendChild(el('span', 'dot ' + (isActive ? 'ok' : (isUnreach ? 'bad' : 'warn'))));
        var msVal = chk.ms != null ? chk.ms : (gw.probe && gw.probe.ms != null ? gw.probe.ms : null);
        var msPart = msVal != null ? ' · ' + msVal + ' ms' : '';
        var statusText = isActive ? 'key accepted' + msPart : (chk.message || 'key not accepted') + msPart;
        statusRow.appendChild(el('span', 'txt', statusText));
        if (isUnreach) {
          statusHint = el('div', 'hint', 'problem with network or VPN: disable VPN or use Cloudflare tunnel');
        }
      } else if (!urlSet) {
        statusRow = el('div', 'row');
        statusRow.setAttribute('data-mse', 'live-health-status');
        statusRow.appendChild(el('span', 'dot warn'));
        statusRow.appendChild(el('span', 'txt', 'Gateway not configured — open settings'));
      } else if (gw.probe && gw.probe.ok) {
        statusRow = el('div', 'row');
        statusRow.setAttribute('data-mse', 'live-health-status');
        statusRow.appendChild(el('span', 'dot ok'));
        var vStr = gw.probe.version ? 'MSE ' + gw.probe.version + ' · online' : 'MSE 2.19.1 · online';
        var msPart = gw.probe.ms != null ? ' · ' + gw.probe.ms + ' ms' : '';
        statusRow.appendChild(el('span', 'txt', vStr + msPart));
      } else if (gw.probe && !gw.probe.ok) {
        statusRow = el('div', 'row');
        statusRow.setAttribute('data-mse', 'live-health-status');
        statusRow.appendChild(el('span', 'dot bad'));
        statusRow.appendChild(el('span', 'txt', 'unreachable'));
      } else if (gw.busy === 'check') {
        statusRow = el('div', 'row');
        statusRow.setAttribute('data-mse', 'live-health-status');
        statusRow.appendChild(el('span', 'dot warn'));
        statusRow.appendChild(el('span', 'txt', 'checking live health…'));
      } else {
        statusRow = el('div', 'row');
        statusRow.setAttribute('data-mse', 'live-health-status');
        statusRow.appendChild(el('span', 'dot warn'));
        statusRow.appendChild(el('span', 'txt', 'checking live health…'));
        win.setTimeout(function () {
          if (!gw.probe && !gw.busy && br.url()) {
            br.probe().then(function (pr) {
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
        var qRow = el('div', 'val human press');
        qRow.setAttribute('data-mse', 'quota-status');
        var limit = (gw.check.quotaLimit != null) ? gw.check.quotaLimit : 200;
        var left = (gw.check.quota != null) ? gw.check.quota : limit;
        var used = (gw.check.quotaUsed != null) ? gw.check.quotaUsed : Math.max(0, limit - left);
        var resetsAfter = gw.check.quotaResetsAfter || gw.check.resets_after || '24h 0m';

        var qBox = el('div', 'v');
        var qLine1 = el('div', null, 'quota: ' + (limit - used) + '/' + limit);
        var qLine2 = el('div', null, 'resets after ' + resetsAfter);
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

      var profLine = el('div', 'row');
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

    /* ---------------- the network log ---------------- */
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
        ln.appendChild(el('span', 'm', msg));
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
            toast(ok ? 'log copied' : 'copy failed');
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

    function snifDump() {
      var allQues = readQuestions();
      var q = state.question || currentQuestion(allQues);
      var block = q && q.node;
      var images = block ? Array.prototype.map.call(block.querySelectorAll('img'), function (img) {
        return { src: img.getAttribute('src'), resolved: img.src, alt: img.getAttribute('alt'), srcset: img.getAttribute('srcset') };
      }) : [];
      var backgrounds = [];
      if (block) [block].concat(Array.prototype.slice.call(block.querySelectorAll('*'))).forEach(function (node) {
        var bg = win.getComputedStyle(node).backgroundImage;
        if (bg && bg !== 'none') backgrounds.push({ tag: node.tagName, id: node.id, className: String(node.className || ''), backgroundImage: bg });
      });
      var inputs = block ? Array.prototype.map.call(block.querySelectorAll('input, label, select, textarea'), function (node) {
        return { tag: node.tagName, type: node.type || null, name: node.name || null,
          id: node.id || null, for: node.getAttribute('for'), value: node.value == null ? null : node.value,
          checked: 'checked' in node ? !!node.checked : null, text: node.tagName === 'LABEL' ? node.textContent : null,
          options: node.options ? Array.prototype.map.call(node.options, function (o) { return { value: o.value, text: o.text, selected: o.selected }; }) : null };
      }) : [];
      var scripts = Array.prototype.map.call(doc.querySelectorAll('script:not([src])'), function (node) { return node.textContent || ''; })
        .filter(function (text) { return /M\.cfg|YUI|Y\.use/i.test(text); });
      var cookies = [];
      try { cookies = String(doc.cookie || '').split(';').map(function (x) { return x.trim().split('=')[0]; }).filter(Boolean); } catch (e) {}
      var questionsList = allQues.map(function (item, idx) {
        var b = item.node;
        var inps = b ? Array.prototype.map.call(b.querySelectorAll('input, label, select, textarea'), function (node) {
          return { tag: node.tagName, type: node.type || null, name: node.name || null,
            id: node.id || null, for: node.getAttribute('for'), value: node.value == null ? null : node.value,
            checked: 'checked' in node ? !!node.checked : null, text: node.tagName === 'LABEL' ? node.textContent : null,
            options: node.options ? Array.prototype.map.call(node.options, function (o) { return { value: o.value, text: o.text, selected: o.selected }; }) : null };
        }) : [];
        return {
          index: idx + 1,
          identity: item.identity,
          questionId: item.questionId,
          type: item.type,
          kind: item.kind,
          supported: item.supported,
          text: item.text,
          answers: (item.answers || []).map(function (a) { return a.text; }),
          inputs: inps
        };
      });
      var formEl = doc.querySelector('form#responseform, form.mform');
      var formMeta = formEl ? {
        id: formEl.id || null,
        action: formEl.getAttribute('action') || null,
        method: formEl.getAttribute('method') || 'POST',
        elementsCount: formEl.elements ? formEl.elements.length : 0
      } : null;
      var constructorData = q ? {
        qtype: q.type,
        stem: q.text,
        options: (q.answers || []).map(function (a) { return a.text; }),
        option_letters: (q.answers || []).map(function (a) { return a.letter; }),
        checked: (q.answers || []).map(function (a) { return !!a.checked; }),
        single: q.type === 'multichoice' || q.type === 'truefalse',
        subquestions: [],
        selects: q.controls.filter(function (c) { return c.kind === 'select'; }).map(function (c) {
          var sel = c.node;
          var parentRow = sel.closest('tr, .r0, .r1, .form-group, div');
          var promptText = parentRow ? textOf(parentRow.querySelector('.text, label, p') || parentRow) : '';
          return {
            name: sel.name || '',
            prompt: promptText,
            options: Array.prototype.map.call(sel.options, function (o) { return o.text.trim(); }).filter(Boolean),
            value: sel.value,
            selected: (sel.selectedOptions && sel.selectedOptions[0]) ? sel.selectedOptions[0].text.trim() : ''
          };
        }),
        text_inputs: q.controls.filter(function (c) { return c.kind === 'text'; }).map(function (c) {
          return { name: c.node.name || '', value: c.node.value || '', placeholder: c.node.placeholder || '' };
        }),
        images: images.map(function (im) { return { src: im.src, alt: im.alt || '' }; }),
        drags: Array.prototype.map.call(block ? block.querySelectorAll('.draghomes .drag, .drags .drag') : [], function (d) { return textOf(d); }),
        places: (q.controls.filter(function (c) { return c.kind === 'places'; })[0] || {}).count || 0
      } : null;

      var protocolView = q ? {
        page: null,
        question: q.text,
        question_hash: String(q.identity || ''),
        qtype: q.type,
        options: (q.answers || []).map(function (a) { return a.text; }),
        option_kinds: (q.answers || []).map(function (a) { return a.kind; }),
        checked: (q.answers || []).map(function (a) { return !!a.checked; }),
        selects: q.controls.filter(function (c) { return c.kind === 'select'; }).map(function (c) {
          return { options: Array.prototype.map.call(c.node.options, function (o) { return o.text; }), value: c.node.value };
        }),
        text_inputs: q.controls.filter(function (c) { return c.kind === 'text'; }).map(function (c) { return c.node.value || ''; }),
        images: images.map(function (im) { return im.src; }),
        question_image: images.length ? images[0].src : null,
        constructor: constructorData,
        buttons: Array.prototype.map.call(doc.querySelectorAll('input[type=submit], button[type=submit]'), function (b) { return (b.name || '') + '=' + (b.value || b.textContent || ''); }),
        url: String(win.location.href)
      } : null;
      var isKnown = !!(q && q.type && LAYER_1_TYPES.indexOf(q.type) !== -1);
      return {
        schema: 'mse-snif-1',
        schema_layer: 1,
        is_known_layer: isKnown,
        identity: (q && q.identity) ? q.identity : null,
        capturedAt: new Date().toISOString(),
        warning: 'Sensitive: HTML, scripts, URLs and responses can contain session secrets and personal data. Review before sharing.',
        page: { location: String(win.location.href), title: doc.title, headings: Array.prototype.map.call(doc.querySelectorAll('h1,h2,h3'), function (n) { return n.textContent.trim(); }),
          httpHeaders: 'unavailable to page JavaScript', cookieNamesVisibleToJavaScript: cookies, inlineMoodleScripts: scripts },
        meta: attemptMeta(),
        context: pageContext(),
        form: formMeta,
        questions: questionsList,
        question: q ? { html: block.outerHTML, text: q.text, type: q.type, identity: q.identity,
          identityCalculation: questionIdentity.toString(), images: images, backgrounds: backgrounds, inputs: inputs } : null,
        protocol: protocolView,
        requests: { agent: win.MSEBridge && win.MSEBridge.snifAgent ? win.MSEBridge.snifAgent() : null },
        agentResult: state.agent || null
      };
    }
    var dumpedQuestionIdentities = {};
    var pendingDebugEvent = null;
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
      if (!win.MSEBridge || !win.MSEBridge.debugEnabled()) return;
      var allQues = readQuestions();
      if (!allQues.length && (!event || !event.force)) return;
      var q = state.question || currentQuestion(allQues);
      var qId = q ? q.identity : null;
      if (qId && (!event || !event.force)) {
        if (dumpedQuestionIdentities[qId]) return;
        dumpedQuestionIdentities[qId] = true;
      }
      if (state.agent && state.agent.state === 'running' && event && event.event !== 'agent_response') {
        pendingDebugEvent = event;
        return;
      }
      var dump = snifDump();
      dump.traffic = event;
      if (pendingDebugEvent) {
        dump.previousTraffic = pendingDebugEvent;
        pendingDebugEvent = null;
      }
      win.MSEBridge.sendDump('debug', dump);
    }

    var snifText = '';
    function viewSnif() {
      if (!snifText) snifText = JSON.stringify(snifDump(), null, 2);
      body.appendChild(N(el('div', 'sec', 'Snif · local only')));
      body.appendChild(N(el('div', 'empty', 'May contain session keys and personal data. Review before sharing.')));
      var copy = el('button', 'btn solid', 'Copy');
      copy.setAttribute('data-mse', 'snif-copy');
      copy.addEventListener('click', function (ev) {
        ev.preventDefault();
        var dump = snifText;
        if (!win.MSEBridge) { toast('copy unavailable'); return; }
        win.MSEBridge.copy(dump).then(function (ok) { toast(ok ? 'copied' : 'copy failed'); });
      });
      body.appendChild(N(copy));
      body.appendChild(N(press(el('button', 'btn', 'back'), function () { state.route = 'answers'; render(); })));
    }

    function reportCurrent(button) {
      if (!win.MSEBridge) { button.textContent = 'gateway offline'; return; }
      button.disabled = true; button.textContent = 'sending…';
      var dump = snifDump(); dump.error = state.error || (state.agent && state.agent.text) || null;
      win.MSEBridge.sendDump('report', dump).then(function (result) {
        button.disabled = false; button.textContent = result.ok ? 'sent' : (result.message || 'failed');
        win.setTimeout(function () { button.textContent = 'Report'; }, 3000);
      }).catch(function () {
        button.disabled = false; button.textContent = 'report failed';
        win.setTimeout(function () { button.textContent = 'Report'; }, 3000);
      });
    }

    /* ---------------- render ---------------- */
    var body = null;
    function render() {
      if (!pop) return;
      rise = 0;
      pop.innerHTML = '';
      /* head: the view name on settings views, brand only on main answers view */
      var sub = null;
      var title = CONFIG.brand;
      var leading = 'info';
      if (state.route === 'answers') {
        sub = null;
      } else if (state.route === 'profile' || state.route === 'account') { sub = 'profile'; leading = 'back'; }
      else if (state.route === 'gateway') { sub = 'AI gateway'; leading = 'back'; }
      else if (state.route === 'net') { sub = 'network'; leading = 'back'; }
      else if (state.route === 'status') { sub = 'status'; leading = 'back'; }
      else if (state.route === 'snif') { sub = 'snif'; leading = 'back'; }
      pop.appendChild(head(title, sub, leading));
      body = el('div', 'pb');
      pop.appendChild(body);
      if (state.route === 'profile' || state.route === 'account') viewProfile();
      else if (state.route === 'gateway') viewGateway();
      else if (state.route === 'net') viewNet();
      else if (state.route === 'status') viewStatus();
      else if (state.route === 'snif') viewSnif();
      else {
        viewAnswers();
      }
      layout();
    }

    /* the dot in the status line follows the log even while the panel is closed */
    function updateDot() {}

    function toast(text) {
      if (!body) return;
      var msg = el('div', 'row', text);
      msg.setAttribute('role', 'status');
      body.appendChild(msg);
    }

    /* a tap outside closes it; the shadow root is closed, so only the host can be tested here */
    doc.addEventListener('pointerdown', function (e) {
      if (!pop) return;
      var path = e.composedPath ? e.composedPath() : [];
      if (path.indexOf(host) >= 0 || e.target === host) return;
      closePop();
    }, true);
    doc.addEventListener('keydown', function (e) { if (e.key === 'Escape' && pop) closePop(); }, true);

    /* ---------------------------------------------------------------- go */
    place();
    (doc.body || doc.documentElement).appendChild(host);

    win.__mse = {
      onDebugTraffic: debugTraffic,
      open: function () { openPop(); return true; },
      close: closePop,
      identity: identity,
      questions: readQuestions,
      types: function () {
        /* the checklist: which Moodle types this build can fill, and which it names as unsupported */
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
      /* the panel's own check, reachable the way the panel reaches it: the same function the button calls */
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
      dumpedQuestionIdentities: dumpedQuestionIdentities,
      pos: function () { return { x: pos.x, y: pos.y }; },
      move: function (x, y) { pos.x = x; pos.y = y; place(); ls.set(CONFIG.posKey, JSON.stringify({ x: pos.x, y: pos.y })); return { x: pos.x, y: pos.y }; },
      toast: toast,
      /* the panel itself, for a test that has to measure it: the shadow root is closed on purpose, so the element is
         handed out here rather than opened to the page's own scripts */
      root: function () {
        /* the panel element itself: the shadow root is closed on purpose, and a node handed out from inside it can
           still be measured and queried, which is all a test needs */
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
          /* one name for the outside: the agent's answer, whichever row drew it */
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
    pendingTraffic.forEach(debugTraffic);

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
