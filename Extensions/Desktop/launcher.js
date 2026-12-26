'use strict';

(function () {
  const runtime = typeof chrome === 'object' && chrome.runtime;
  if (!runtime || !runtime.onMessage || typeof runtime.id !== 'string') return;
  runtime.onMessage.addListener((message, sender, respond) => {
    if (!message || message.type !== 'MSE_TOGGLE_PANEL' || !sender || sender.id !== runtime.id || sender.tab) return false;
    const shell = window.__mse;
    const root = shell && typeof shell.root === 'function' && shell.root();
    const pill = root && root.querySelector('.pill');
    if (!pill || !pill.isConnected || typeof pill.click !== 'function') {
      respond({ ok: false, reason: 'panel unavailable' });
      return false;
    }
    pill.click();
    respond({ ok: true });
    return false;
  });
})();
