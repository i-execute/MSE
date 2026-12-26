'use strict';

window.MSECoreUI = (() => {
  let writing = null;
  let nextWrite = null;

  function nativeStorage(method, value) {
    return new Promise((resolve, reject) => {
      chrome.storage.local[method](value, result => {
        const failure = chrome.runtime && chrome.runtime.lastError;
        if (failure) reject(new Error('Local storage is unavailable.'));
        else resolve(result);
      });
    });
  }

  async function sendWrite(entry) {
    writing = entry;
    const commit = () => {
      if (entry.controller.signal.aborted) throw new Error('Page closed.');
      entry.issued = true;
      return nativeStorage('set', entry.value);
    };
    try {
      let result;
      try {
        const locks = navigator.locks;
        result = locks
          ? await locks.request('mse-native-settings-write', { signal: entry.controller.signal }, commit)
          : await commit();
      } catch (error) {
        if (entry.issued || entry.controller.signal.aborted || !['NotSupportedError', 'SecurityError'].includes(error.name)) throw error;
        result = await commit();
      }
      entry.resolve(result);
    } catch (error) {
      entry.reject(error);
    } finally {
      writing = null;
      const next = nextWrite;
      nextWrite = null;
      if (next) sendWrite(next);
    }
  }

  function store(value) {
    return new Promise((resolve, reject) => {
      const entry = { value, resolve, reject, issued: false, controller: new AbortController() };
      if (!writing) sendWrite(entry);
      else {
        if (nextWrite) nextWrite.reject(new Error('Replaced by a newer save.'));
        nextWrite = entry;
      }
    });
  }

  window.addEventListener('pagehide', () => {
    if (nextWrite) nextWrite.reject(new Error('Page closed.'));
    nextWrite = null;
    if (writing && !writing.issued) writing.controller.abort();
  });

  function local(method, value) {
    const request = method === 'set' ? store(value) : nativeStorage('get', value);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Local storage timed out.')), 5000);
      request.then(result => { clearTimeout(timer); resolve(result); }, error => { clearTimeout(timer); reject(error); });
    });
  }

  function address(value) {
    const raw = value.trim().replace(/\/+$/, '');
    if (!/^https?:\/\//i.test(raw) || /[?#]/.test(raw)) return null;
    try {
      const url = new URL(raw);
      return url.hostname && !url.search && !url.hash && !url.username && !url.password ? raw : null;
    } catch {
      return null;
    }
  }

  function activity(source) {
    const picture = source.parentElement;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    let current = null;
    let pageOpen = true;
    function paint() {
      const box = picture.getBoundingClientRect();
      const viewport = window.visualViewport;
      const x = viewport ? viewport.offsetLeft : 0;
      const y = viewport ? viewport.offsetTop : 0;
      const width = viewport ? viewport.width : innerWidth;
      const height = viewport ? viewport.height : innerHeight;
      const seen = box.width > 0 && box.height > 0 && box.right > x && box.left < x + width &&
        box.bottom > y && box.top < y + height && getComputedStyle(picture).visibility === 'visible';
      const moving = pageOpen && document.visibilityState === 'visible' && !reduced.matches && seen;
      const name = !moving ? 'icons/core-static.svg' : current && current.revealed ? 'icons/core.svg' : 'icons/core-idle.svg';
      if (source.getAttribute('srcset') !== name) source.srcset = name;
    }
    let frame = 0;
    function nextFrame() {
      if (!frame) frame = requestAnimationFrame(() => { frame = 0; paint(); });
    }
    const observer = new IntersectionObserver(paint);
    observer.observe(picture);
    document.addEventListener('visibilitychange', paint);
    reduced.addEventListener('change', paint);
    if (window.visualViewport) {
      visualViewport.addEventListener('resize', nextFrame);
      visualViewport.addEventListener('scroll', nextFrame);
    }
    window.addEventListener('pageshow', () => { pageOpen = true; paint(); });
    paint();
    function begin(kind, options = {}) {
      if (current) return null;
      const controller = new AbortController();
      let delay;
      let deadline;
      const job = {
        kind,
        signal: controller.signal,
        revealed: false,
        active: () => current === job,
        checked: () => clearTimeout(deadline),
        end: () => {
          if (current !== job) return false;
          current = null;
          clearTimeout(delay);
          clearTimeout(deadline);
          paint();
          return true;
        },
        cancel: why => {
          if (!job.end()) return false;
          controller.abort();
          if (options.cancel) options.cancel(why);
          return true;
        }
      };
      current = job;
      function reveal() {
        if (!job.active()) return;
        job.revealed = true;
        paint();
        if (options.reveal) options.reveal();
      }
      if (options.delay) delay = setTimeout(reveal, options.delay);
      else reveal();
      if (options.timeout) deadline = setTimeout(() => job.cancel('timeout'), options.timeout);
      return job;
    }
    function cancel(kind, why) {
      return Boolean(current && current.kind === kind && current.cancel(why));
    }
    window.addEventListener('pagehide', () => {
      pageOpen = false;
      if (current) current.cancel('closed');
      paint();
    });
    return { begin, cancel, busy: () => current !== null };
  }

  function bindCheck(ui, field, button, view) {
    let resultFor = null;
    function revised() {
      if (ui.cancel('health', 'changed')) return;
      if (resultFor !== null && resultFor !== field.value.trim()) {
        resultFor = null;
        view.changed();
      }
    }
    field.addEventListener('input', revised);
    field.addEventListener('change', revised);
    const trigger = button.form || button;
    trigger.addEventListener(button.form ? 'submit' : 'click', async event => {
      event.preventDefault();
      if (ui.busy() || button.disabled) return;
      const raw = address(field.value);
      if (!raw) {
        resultFor = field.value.trim();
        view.invalid();
        return;
      }
      const job = ui.begin('health', {
        timeout: 30000,
        cancel: why => {
          resultFor = why === 'timeout' ? field.value.trim() : null;
          view.done();
          if (why === 'timeout') view.failed('The gateway did not respond within 30 seconds.');
          else if (why === 'changed') view.changed();
          else view.closed();
        }
      });
      if (!job) return;
      function current() {
        if (!job.active()) return false;
        if (address(field.value) === raw) return true;
        job.cancel('changed');
        return false;
      }
      resultFor = null;
      view.pending();
      try {
        const response = await fetch(raw + '/health', { method: 'GET', signal: job.signal });
        if (!current()) return;
        if (!response.ok) throw new Error('HTTP ' + response.status);
        const data = await response.json();
        if (!current()) return;
        if (!data || typeof data !== 'object' || Array.isArray(data) || data.ok === false || !((typeof data.name === 'string' && /^(?:mse|mse gateway|mse router)$/i.test(data.name.trim())) || data.gateway === 'mse')) throw new Error('Gateway identity was not confirmed.');
        job.checked();
        await view.connected(data, raw, current);
        if (current()) resultFor = field.value.trim();
      } catch (error) {
        if (!current()) return;
        resultFor = field.value.trim();
        view.failed(error.message || 'Connection failed.');
      } finally {
        if (job.end()) view.done();
      }
    });
  }

  function modelLabel(data) {
    const name = typeof data.model === 'string' ? data.model.trim() : '';
    if (!name || name.length > 180 || /[\x00-\x1f\x7f]/.test(name) || /^(?:cached?|unknown|none|null|default|auto|n\/a|—)$/i.test(name)) return 'Unknown';
    return name;
  }

  return { local, address, activity, bindCheck, modelLabel };
})();
