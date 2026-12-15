(() => {
  'use strict';
  const element = id => document.getElementById(`meal-backup-${id}`);
  let working = false;
  let selectedSpreadsheet = '';

  function message(text) { element('status').textContent = text; }

  async function request(action, body = {}) {
    const { data: { session } } = await supabaseClient.auth.getSession();
    if (!session) throw new Error('Sign in to Good Habits first.');
    const response = await fetch('/api/meal-backup', {
      method: action === 'status' ? 'GET' : 'POST',
      headers: { Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/json' },
      ...(action === 'status' ? {} : { body: JSON.stringify({ action, ...body }) })
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || 'Meal backup service unavailable.');
    return result;
  }

  function update(config) {
    element('controls').classList.toggle('hidden', !config.spreadsheetId);
    element('weekly').checked = config.weeklyEnabled;
    element('selected').textContent = config.sheetTitle
      ? `Destination: ${config.sheetTitle} · ${config.spreadsheetId}` : '';
    element('last').textContent = config.lastSuccessAt
      ? `Last successful backup: ${new Date(config.lastSuccessAt).toLocaleString()}. ${config.lastStatus || ''}`
      : (config.lastStatus || 'No successful meal backup yet.');
    if (config.spreadsheetId) element('spreadsheet').value = `https://docs.google.com/spreadsheets/d/${config.spreadsheetId}/edit`;
    message(config.connected ? (config.lastStatus || 'Google connected. Choose a spreadsheet and tab.')
      : 'Connect Google in Finance backup above to enable meal backup.');
    element('settings').querySelectorAll('button, input, select').forEach(control => {
      control.disabled = !config.connected;
    });
  }

  async function refresh() {
    try { update(await request('status')); }
    catch (error) { message(error.message); }
  }

  async function run(action) {
    if (working) return;
    working = true;
    const controls = element('settings').querySelectorAll('button, input, select');
    controls.forEach(control => control.disabled = true);
    let outcome = '';
    try { outcome = await action() || ''; }
    catch (error) { outcome = error.message; }
    finally {
      working = false;
      await refresh();
      if (outcome) message(outcome);
    }
  }

  function spreadsheetId() {
    const input = element('spreadsheet').value.trim();
    const match = input.match(/\/spreadsheets\/d\/([\w-]{20,100})/);
    const id = match?.[1] || (/^[\w-]{20,100}$/.test(input) ? input : '');
    if (!id) throw new Error('Paste a valid Google Sheets link or spreadsheet ID.');
    return id;
  }

  document.addEventListener('DOMContentLoaded', () => {
    if (!element('settings')) return;
    window.mealBackupRefresh = refresh;
    element('find-tabs').addEventListener('click', () => run(async () => {
      selectedSpreadsheet = spreadsheetId();
      const result = await request('tabs', { spreadsheetId: selectedSpreadsheet });
      const select = element('sheet');
      select.replaceChildren();
      for (const tab of result.tabs.filter(tab => !tab.hidden)) select.add(new Option(tab.title, String(tab.id)));
      return `Choose a tab in ${result.title}, then select Use this tab.`;
    }));
    element('select').addEventListener('click', () => run(async () => {
      if (!selectedSpreadsheet || !element('sheet').value) throw new Error('Find and choose a tab first.');
      await request('select', { spreadsheetId: selectedSpreadsheet, sheetId: Number(element('sheet').value) });
    }));
    element('create').addEventListener('click', () => run(async () => {
      await request('create');
      return 'New meal backup spreadsheet selected.';
    }));
    element('create-tab').addEventListener('click', () => run(async () => {
      const id = spreadsheetId();
      await request('create-tab', { spreadsheetId: id });
    }));
    element('weekly').addEventListener('change', event => run(async () => {
      const enabled = event.target.checked;
      await request('weekly', { enabled });
      return enabled ? 'Daily midnight meal backup enabled.' : 'Daily midnight meal backup paused.';
    }));
    element('now').addEventListener('click', () => run(async () => {
      message('Saving your latest meals…');
      if (!await window.mealBackupPrepare()) throw new Error('Your meals did not save to the cloud. Try again.');
      const result = await request('backup');
      return `Backup complete. ${result.imported} new meals, ${result.updated} updated.`;
    }));
    supabaseClient.auth.onAuthStateChange(() => setTimeout(refresh, 0));
    refresh();
  });
})();
