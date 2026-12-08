'use strict';

document.addEventListener('DOMContentLoaded', async () => {
  const optGatewayUrl = document.getElementById('optGatewayUrl');
  const optDeviceKey = document.getElementById('optDeviceKey');
  const optTheme = document.getElementById('optTheme');
  const optAutoSolve = document.getElementById('optAutoSolve');
  const btnSave = document.getElementById('btnSave');
  const btnTest = document.getElementById('btnTest');
  const noticeBox = document.getElementById('noticeBox');

  function showNotice(text, isError = false) {
    noticeBox.className = `notice-box ${isError ? 'error' : 'success'}`;
    noticeBox.textContent = text;
    noticeBox.classList.remove('hidden');
  }

  // Load saved options
  const keys = ['mse_gateway_url', 'mse_device_key', 'mse_theme', 'mse_auto_solve'];
  const stored = await new Promise(r => chrome.storage.local.get(keys, r));

  if (stored.mse_gateway_url) optGatewayUrl.value = stored.mse_gateway_url;
  if (stored.mse_device_key) optDeviceKey.value = stored.mse_device_key;
  if (stored.mse_theme) optTheme.value = stored.mse_theme;
  optAutoSolve.checked = stored.mse_auto_solve !== false;

  btnSave.addEventListener('click', async () => {
    const toSave = {
      mse_gateway_url: optGatewayUrl.value.trim().replace(/\/+$/, ''),
      mse_device_key: optDeviceKey.value.trim(),
      mse_theme: optTheme.value,
      mse_auto_solve: optAutoSolve.checked
    };

    await new Promise(r => chrome.storage.local.set(toSave, r));
    showNotice('Settings saved successfully.');
  });

  btnTest.addEventListener('click', async () => {
    const url = optGatewayUrl.value.trim().replace(/\/+$/, '');
    if (!url) {
      showNotice('Please enter a Gateway URL first.', true);
      return;
    }

    btnTest.disabled = true;
    btnTest.textContent = 'Testing...';

    try {
      const res = await fetch(`${url}/health`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      showNotice(`Connected! Gateway: ${data.name || 'MSE'} (${data.version || '2.19.1'}), Model: ${data.model || 'Active'}`);
    } catch (err) {
      showNotice(`Connection failed: ${err.message}`, true);
    } finally {
      btnTest.disabled = false;
      btnTest.textContent = 'Test Connection';
    }
  });
});
