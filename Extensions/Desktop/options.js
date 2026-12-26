'use strict';

document.addEventListener('DOMContentLoaded', async () => {
  const field = document.getElementById('optGatewayUrl');
  const deviceKey = document.getElementById('optDeviceKey');
  const theme = document.getElementById('optTheme');
  const autoSolve = document.getElementById('optAutoSolve');
  const save = document.getElementById('btnSave');
  const test = document.getElementById('btnTest');
  const notice = document.getElementById('noticeBox');
  const core = window.MSECoreUI;
  const ui = core.activity(document.getElementById('coreMotion'));
  const fields = [field, deviceKey, theme, autoSolve];
  let canSave = false;

  function message(text, kind = '') {
    notice.className = kind ? 'notice-box ' + kind : 'notice-box';
    notice.textContent = text;
  }
  function controls() {
    save.disabled = !canSave;
    save.classList.toggle('unavailable', !canSave);
    save.title = canSave ? '' : 'Reopen Settings to load saved values first.';
    test.disabled = false;
    save.textContent = 'Save Settings';
    test.textContent = 'Test Connection';
  }
  function lock(value) {
    for (const input of fields) input.disabled = value;
  }

  save.addEventListener('click', async () => {
    if (!canSave || ui.busy()) return;
    const raw = field.value.trim();
    const normalized = raw ? core.address(raw) : '';
    if (normalized === null) {
      message('Enter a full HTTP or HTTPS gateway URL without credentials, a query or a fragment.', 'error');
      field.focus();
      return;
    }
    const job = ui.begin('save', { delay: 180, cancel: () => { lock(false); controls(); message(''); } });
    save.disabled = true;
    test.disabled = true;
    save.textContent = 'Saving…';
    message('Saving settings…');
    const values = {
      mse_gateway_url: normalized,
      mse_device_key: deviceKey.value.trim(),
      mse_theme: theme.value,
      mse_auto_solve: autoSolve.checked
    };
    lock(true);
    try {
      await core.local('set', values);
      if (job.active()) message('Settings saved successfully.', 'success');
    } catch {
      if (job.active()) message('Could not confirm the save. Reopen Settings to check.', 'error');
    } finally {
      if (job.end()) { lock(false); controls(); }
    }
  });

  core.bindCheck(ui, field, test, {
    pending() {
      save.disabled = true;
      test.disabled = true;
      test.textContent = 'Testing…';
      message('Testing connection…');
    },
    connected(data) {
      const name = typeof data.name === 'string' ? data.name.trim() : '';
      const version = typeof data.version === 'string' ? data.version.trim() : '';
      const gateway = [name, version].filter(Boolean).join(' ');
      message('Connected! ' + (gateway ? 'Gateway: ' + gateway + '. ' : '') + 'Gateway-reported model: ' + core.modelLabel(data), 'success');
    },
    failed(reason) { message('Connection failed: ' + reason, 'error'); },
    invalid() { message('Enter a full HTTP or HTTPS gateway URL without credentials, a query or a fragment.', 'error'); },
    changed() { message('Gateway changed. Test the connection again.'); },
    closed() { message(''); },
    done: controls
  });

  lock(true);
  save.disabled = true;
  test.disabled = true;
  const startup = ui.begin('startup', {
    delay: 180,
    reveal: () => message('Loading saved settings…'),
    cancel: () => { lock(false); controls(); message(''); }
  });
  try {
    const data = await core.local('get', ['mse_gateway_url', 'mse_device_key', 'mse_theme', 'mse_auto_solve']) || {};
    if (!startup.active()) return;
    if (data.mse_gateway_url) field.value = data.mse_gateway_url;
    if (data.mse_device_key) deviceKey.value = data.mse_device_key;
    if (data.mse_theme) theme.value = data.mse_theme;
    autoSolve.checked = data.mse_auto_solve !== false;
    canSave = true;
    message('');
  } catch {
    if (startup.active()) message('Saved settings could not be loaded. Reopen Settings before saving.', 'error');
  } finally {
    if (startup.end()) {
      lock(false);
      if (!canSave) for (const input of [deviceKey, theme, autoSolve]) input.disabled = true;
      controls();
    }
  }
});
