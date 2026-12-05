(() => {
  'use strict';
  const element = id => document.getElementById(id);
  let working = false;
  let connected = false;
  let selectedSpreadsheet = '';
  let bucketTimer;
  let bucketWorking = false;
  let pendingBucketSignature = null;
  let syncedBucketSignature = null;

  function message(value) { element('finance-backup-status').textContent = value; }

  async function request(action, body = {}) {
    const { data: { session } } = await supabaseClient.auth.getSession();
    if (!session) throw new Error('Sign in to Good Habits first.');
    const response = await fetch('/api/finance-backup', {
      method: action === 'status' ? 'GET' : 'POST',
      headers: { Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/json' },
      ...(action === 'status' ? {} : { body: JSON.stringify({ action, ...body }) })
    });
    const value = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(value.error || 'Backup service unavailable.');
    return value;
  }

  function update(config) {
    connected = config.connected;
    element('backup-connect').classList.toggle('hidden', connected);
    element('backup-disconnect').classList.toggle('hidden', !connected);
    element('backup-destination').classList.toggle('hidden', !connected);
    element('backup-controls').classList.toggle('hidden', !config.spreadsheetId);
    element('backup-weekly').checked = config.weeklyEnabled;
    element('backup-selected').textContent = config.sheetTitle
      ? `Destination: ${config.sheetTitle} · ${config.spreadsheetId}` : '';
    element('backup-last').textContent = config.lastSuccessAt
      ? `Last successful backup: ${new Date(config.lastSuccessAt).toLocaleString()}. ${config.lastStatus || ''}`
      : (config.lastStatus || 'No successful backup yet.');
    message(config.connected ? 'Google connected. Choose your spreadsheet and tab.'
      : 'Backup is off. Connect your Google account to begin.');
    if (config.spreadsheetId) {
      element('backup-spreadsheet').value = `https://docs.google.com/spreadsheets/d/${config.spreadsheetId}/edit`;
      message(config.lastStatus || 'Your destination is ready.');
    }
    const bucketSync = window.bucketSyncSnapshot?.();
    element('bucket-sync-2026').checked = bucketSync?.enabled === true;
    element('bucket-sync-2026').disabled = !connected || !config.spreadsheetId;
    element('bucket-sync-now').disabled = !connected || !config.spreadsheetId || !bucketSync?.enabled;
    if (bucketSync?.enabled && window.beatyCloudReadyUser) queueBucketSync(bucketSync.signature);
    if (!bucketSync?.enabled) {
      clearTimeout(bucketTimer);
      pendingBucketSignature = null;
    }
  }

  function queueBucketSync(signature) {
    if (!signature || signature === syncedBucketSignature || !connected) return;
    pendingBucketSignature = signature;
    clearTimeout(bucketTimer);
    bucketTimer = setTimeout(flushBucketSync, 800);
  }

  async function flushBucketSync() {
    if (bucketWorking || !pendingBucketSignature) return;
    const signature = pendingBucketSignature;
    pendingBucketSignature = null;
    bucketWorking = true;
    try {
      const result = await request('sync-buckets');
      if (result.skipped) {
        element('bucket-sync-status').textContent = result.reason || 'Bucket sync is off.';
      } else {
        syncedBucketSignature = signature;
        element('bucket-sync-status').textContent = `Updated ${result.matched} matching balances. All ${result.total} buckets are listed on the 2026 tab.`;
      }
    } catch (error) {
      element('bucket-sync-status').textContent = error.message;
    } finally {
      bucketWorking = false;
      if (pendingBucketSignature === syncedBucketSignature) pendingBucketSignature = null;
      if (pendingBucketSignature && pendingBucketSignature !== signature) queueBucketSync(pendingBucketSignature);
    }
  }

  async function refresh() {
    try { update(await request('status')); window.mealBackupRefresh?.(); }
    catch (error) { message(error.message); }
  }

  async function run(action) {
    if (working) return;
    working = true;
    const buttons = element('financial-backup-settings').querySelectorAll('button, input, select');
    buttons.forEach(button => button.disabled = true);
    try { await action(); }
    catch (error) { message(error.message); }
    finally {
      working = false;
      buttons.forEach(button => button.disabled = false);
      const enabled = window.bucketSyncSnapshot?.().enabled === true;
      element('bucket-sync-2026').disabled = !connected || element('backup-controls').classList.contains('hidden');
      element('bucket-sync-now').disabled = !connected || !enabled;
    }
  }

  function spreadsheetId() {
    const input = element('backup-spreadsheet').value.trim();
    const match = input.match(/(?:\/spreadsheets\/d\/)([\w-]{20,100})/);
    const id = match?.[1] || (/^[\w-]{20,100}$/.test(input) ? input : '');
    if (!id) throw new Error('Paste a valid Google Sheets link or spreadsheet ID.');
    return id;
  }

  document.addEventListener('DOMContentLoaded', () => {
    if (!element('financial-backup-settings')) return;
    window.financeBackupRefresh = refresh;
    window.bucketSyncAfterCloudSave = snapshot => {
      if (snapshot.enabled) queueBucketSync(snapshot.signature);
    };
    const result = new URL(location.href).searchParams.get('backup');
    if (result) {
      element('financial-backup-settings').open = true;
      history.replaceState(null, '', location.pathname + location.hash);
      message(result === 'connected' ? 'Google connected. Select a destination to continue.'
        : 'Google authorization did not complete. Try connecting again.');
      switchTab('settings');
    }
    element('backup-connect').addEventListener('click', () => run(async () => {
      const { url } = await request('connect');
      location.assign(url);
    }));
    element('backup-find-tabs').addEventListener('click', () => run(async () => {
      selectedSpreadsheet = spreadsheetId();
      const result = await request('tabs', { spreadsheetId: selectedSpreadsheet });
      const select = element('backup-sheet');
      select.replaceChildren();
      for (const tab of result.tabs.filter(tab => !tab.hidden)) {
        const option = new Option(tab.title, String(tab.id));
        select.add(option);
      }
      message(`Choose a tab in ${result.title}, then select Use this tab.`);
    }));
    element('backup-select').addEventListener('click', () => run(async () => {
      if (!selectedSpreadsheet || !element('backup-sheet').value) throw new Error('Find and choose a tab first.');
      await request('select', { spreadsheetId: selectedSpreadsheet, sheetId: Number(element('backup-sheet').value) });
      await refresh();
    }));
    element('backup-create').addEventListener('click', () => run(async () => {
      await request('create');
      await refresh();
    }));
    element('backup-now').addEventListener('click', () => run(async () => {
      message('Saving your latest transactions…');
      if (!await window.financeBackupPrepare()) throw new Error('Your current transactions did not save to the cloud. Try again.');
      const result = await request('backup');
      await refresh();
      message(`Backup complete. ${result.imported} new transactions, ${result.updated} updated.`);
    }));
    element('backup-weekly').addEventListener('change', event => run(async () => {
      await request('weekly', { enabled: event.target.checked });
      await refresh();
    }));
    element('bucket-sync-2026').addEventListener('change', event => run(async () => {
      const enabled = event.target.checked;
      if (!await window.bucketSyncSetEnabled(enabled)) throw new Error('Could not save your bucket sync setting.');
      syncedBucketSignature = null;
      element('bucket-sync-status').textContent = enabled ? 'Saving bucket balances to 2026…' : 'Automatic bucket updates paused.';
      if (enabled) queueBucketSync(window.bucketSyncSnapshot().signature);
      await refresh();
    }));
    element('bucket-sync-now').addEventListener('click', () => run(async () => {
      if (!await window.financeBackupPrepare()) throw new Error('Current bucket balances did not save to the cloud.');
      pendingBucketSignature = null;
      clearTimeout(bucketTimer);
      syncedBucketSignature = null;
      queueBucketSync(window.bucketSyncSnapshot().signature);
      await flushBucketSync();
    }));
    element('backup-disconnect').addEventListener('click', () => run(async () => {
      await request('disconnect');
      await refresh();
    }));
    supabaseClient.auth.onAuthStateChange(() => setTimeout(refresh, 0));
    refresh();
  });
})();
