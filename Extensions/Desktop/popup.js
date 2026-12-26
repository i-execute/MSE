'use strict';

document.addEventListener('DOMContentLoaded', async () => {
  const field = document.getElementById('gatewayUrl');
  const button = document.getElementById('btnCheck');
  const statusDot = document.getElementById('statusDot');
  const statusBox = document.getElementById('statusBox');
  const statusText = document.getElementById('statusText');
  const feedback = document.getElementById('statusFeedback');
  const model = document.getElementById('modelText');
  const modelLabel = document.getElementById('modelLabel');
  const modelCaption = modelLabel.textContent;
  const device = document.getElementById('deviceIdText');
  const options = document.getElementById('openOptions');
  const label = button.textContent;
  const core = window.MSECoreUI;
  const ui = core.activity(document.getElementById('coreMotion'));

  function show(text, detail = 'N/A', state = '', diagnostic = false) {
    statusBox.classList.remove('hidden');
    statusText.textContent = text;
    feedback.textContent = diagnostic ? text + '. ' + detail : text;
    modelLabel.textContent = diagnostic ? 'Details' : modelCaption;
    model.textContent = detail;
    statusDot.className = state ? 'status-dot ' + state : 'status-dot';
  }

  field.addEventListener('input', () => field.removeAttribute('aria-invalid'));
  core.bindCheck(ui, field, button, {
    pending() {
      field.removeAttribute('aria-invalid');
      button.disabled = true;
      button.textContent = 'Checking…';
      show('Checking connection…');
    },
    async connected(data, url, active) {
      field.disabled = true;
      let saved = true;
      const slow = setTimeout(() => { if (active()) show('Saving connection…'); }, 180);
      try {
        await core.local('set', { mse_gateway_url: url });
      } catch {
        saved = false;
      } finally {
        clearTimeout(slow);
      }
      if (active()) show(saved ? 'Connected' : 'Connected (save unconfirmed)', core.modelLabel(data), 'online');
    },
    failed(message) { show('Offline', message, 'offline', true); },
    invalid() {
      field.setAttribute('aria-invalid', 'true');
      show('Invalid gateway URL', 'Enter a full HTTP or HTTPS address without credentials, a query or a fragment.', '', true);
    },
    changed() { show('Not checked'); },
    closed() { show('Not checked'); },
    done() {
      field.disabled = false;
      button.disabled = false;
      button.textContent = label;
    }
  });

  if (options) options.addEventListener('click', event => {
    event.preventDefault();
    if (chrome.runtime.openOptionsPage) chrome.runtime.openOptionsPage();
    else window.open(chrome.runtime.getURL('options.html'));
  });

  function unlock() {
    field.disabled = false;
    button.disabled = false;
  }
  field.disabled = true;
  button.disabled = true;
  const startup = ui.begin('startup', {
    delay: 180,
    reveal: () => { feedback.textContent = 'Loading saved settings…'; button.textContent = 'Loading…'; },
    cancel: () => { unlock(); feedback.textContent = ''; button.textContent = label; }
  });
  try {
    const saved = await core.local('get', ['mse_gateway_url', 'mse_device_id']) || {};
    if (!startup.active()) return;
    if (saved.mse_gateway_url) field.value = saved.mse_gateway_url;
    if (typeof saved.mse_device_id === 'string' && saved.mse_device_id.trim()) {
      device.textContent = saved.mse_device_id;
      document.getElementById('deviceIdRow').hidden = false;
    }
    feedback.textContent = '';
  } catch {
    if (startup.active()) show('Saved settings unavailable', 'Enter your gateway URL to check the connection.', '', true);
  } finally {
    if (startup.end()) { unlock(); button.textContent = label; }
  }
});
