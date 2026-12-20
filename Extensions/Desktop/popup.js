'use strict';

document.addEventListener('DOMContentLoaded', async () => {
  const gatewayUrlInput = document.getElementById('gatewayUrl');
  const btnCheck = document.getElementById('btnCheck');
  const statusDot = document.getElementById('statusDot');
  const statusBox = document.getElementById('statusBox');
  const statusText = document.getElementById('statusText');
  const modelText = document.getElementById('modelText');
  const deviceIdText = document.getElementById('deviceIdText');
  const openOptions = document.getElementById('openOptions');

  const saved = await new Promise(r => {
    chrome.storage.local.get(['mse_gateway_url', 'mse_device_id'], r);
  });

  if (saved.mse_gateway_url) {
    gatewayUrlInput.value = saved.mse_gateway_url;
  }
  if (saved.mse_device_id) {
    deviceIdText.textContent = saved.mse_device_id;
  }

  btnCheck.addEventListener('click', async () => {
    const rawUrl = gatewayUrlInput.value.trim().replace(/\/+$/, '');
    if (!rawUrl) return;

    btnCheck.disabled = true;
    btnCheck.textContent = '...';
    statusDot.className = 'status-dot';

    try {
      const res = await fetch(`${rawUrl}/health`, { method: 'GET' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();

      statusDot.className = 'status-dot online';
      statusBox.classList.remove('hidden');
      statusText.textContent = 'Connected';
      statusText.style.color = '#10b981';
      modelText.textContent = data.model || (data.models && data.models[0]) || 'AI Router';

      await new Promise(r => chrome.storage.local.set({ 'mse_gateway_url': rawUrl }, r));
    } catch (err) {
      statusDot.className = 'status-dot offline';
      statusBox.classList.remove('hidden');
      statusText.textContent = 'Offline';
      statusText.style.color = '#ef4444';
      modelText.textContent = err.message || 'Connection failed';
    } finally {
      btnCheck.disabled = false;
      btnCheck.textContent = 'Check';
    }
  });

  openOptions.addEventListener('click', (e) => {
    e.preventDefault();
    if (chrome.runtime.openOptionsPage) {
      chrome.runtime.openOptionsPage();
    } else {
      window.open(chrome.runtime.getURL('options.html'));
    }
  });
});
