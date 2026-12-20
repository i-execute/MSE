'use strict';




chrome.runtime.onInstalled.addListener(() => {
  console.log('[MSE Android] Extension installed/updated to 2.19.1');
});


chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request && request.type === 'GATEWAY_HEALTH') {
    fetch(request.url + '/health')
      .then(res => res.json())
      .then(data => sendResponse({ ok: true, data }))
      .catch(err => sendResponse({ ok: false, error: err.message }));
    return true; 
  }
  return false;
});
