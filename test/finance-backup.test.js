import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { HEADERS, encrypt } from '../api/_finance-backup.js';
import { syncFinancialBackup } from '../api/_finance-sync.js';
import backupHandler from '../api/finance-backup.js';
import callbackHandler from '../api/finance-backup-callback.js';
import weeklyHandler from '../api/finance-backup-weekly.js';

const firstUser = '11111111-1111-4111-8111-111111111111';
const secondUser = '22222222-2222-4222-8222-222222222222';
process.env.FINANCE_BACKUP_ENCRYPTION_KEY = randomBytes(32).toString('base64');
process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role';
process.env.SUPABASE_ANON_KEY = 'test-anon';
process.env.GOOGLE_BACKUP_CLIENT_ID = 'test-client';
process.env.GOOGLE_BACKUP_CLIENT_SECRET = 'test-secret';
process.env.CRON_SECRET = 'test-cron';
process.env.GOOGLE_BACKUP_CALLBACK_URL = 'https://betterhabits.example/api/finance-backup-callback';

function response(value, status = 200) {
  return { ok: status < 400, status, json: async () => value };
}

function transaction(type, backupId, desc, amount, merchant = '') {
  return { id: Date.parse('2026-12-03T18:00:00Z'), backupId,
    backupDate: '2026-12-03', backupUpdatedAt: '2026-12-03T18:00:00Z',
    desc, merchant, amount, bucketName: 'Food', accountName: 'Checking' };
}

function fixture() {
  const configs = new Map([firstUser, secondUser].map(id => [id, {
    user_id: id, refresh_token_encrypted: encrypt(id), spreadsheet_id: 'spreadsheet_identifier_12345',
    sheet_id: 12, sheet_title: 'Transactions', weekly_enabled: true
  }]));
  const states = new Map([firstUser, secondUser].map(id => [id, {
    incomeLogs: [], expenseLogs: [], financeBackupDeletions: []
  }]));
  const sheet = [HEADERS.slice()];
  const calls = [];
  const oauthStates = new Map();
  let revokedToken;
  let failAppend = false;
  global.fetch = async (input, options = {}) => {
    const url = new URL(input);
    const method = options.method || 'GET';
    if (url.hostname === 'oauth2.googleapis.com') {
      if (url.pathname === '/revoke') {
        revokedToken = new URLSearchParams(options.body).get('token');
        return response({});
      }
      return response({ access_token: 'test-access' });
    }
    if (url.hostname === 'example.supabase.co') {
      if (url.pathname === '/auth/v1/user') return response({ id: firstUser });
      const path = url.pathname.split('/').at(-1);
      if (path === 'financial_backup_oauth_states') {
        if (method === 'DELETE') {
          const row = oauthStates.get(url.searchParams.get('state_hash')?.slice(3));
          oauthStates.delete(url.searchParams.get('state_hash')?.slice(3));
          return response(row ? [row] : []);
        }
        const row = JSON.parse(options.body);
        oauthStates.set(row.state_hash, row);
        return response(null, 204);
      }
      if (path === 'claim_financial_backup') {
        const { p_user_id, p_lease_token } = JSON.parse(options.body);
        const row = configs.get(p_user_id);
        if (row.lease_token) return response(false);
        row.lease_token = p_lease_token;
        return response(true);
      }
      if (path === 'financial_backups') {
        const id = url.searchParams.get('user_id')?.slice(3);
        if (method === 'PATCH') {
          Object.assign(configs.get(id), JSON.parse(options.body));
          return response(null, 204);
        }
        return response(id ? [configs.get(id)] : [...configs.values()].filter(row => row.weekly_enabled));
      }
      if (path === 'meal_backups') return response(method === 'PATCH' ? null : [], method === 'PATCH' ? 204 : 200);
      if (path === 'user_data') {
        const id = url.searchParams.get('user_id')?.slice(3);
        return response([{ app_state: states.get(id) }]);
      }
    }
    if (url.hostname === 'sheets.googleapis.com') {
      if (url.pathname.endsWith(':batchUpdate') && !url.pathname.includes('/values:')) return response({});
      if (url.pathname.endsWith('/values:batchUpdate')) {
        const body = JSON.parse(options.body);
        assert.equal(body.valueInputOption, 'RAW');
        for (const { range, values } of body.data) sheet[Number(/!(?:[A-Z]+)(\d+)/.exec(range)[1]) - 1] = values[0];
        calls.push('update');
        return response({});
      }
      if (url.pathname.endsWith(':append')) {
        if (failAppend) { failAppend = false; return response({}, 500); }
        assert.equal(url.searchParams.get('valueInputOption'), 'RAW');
        sheet.push(...JSON.parse(options.body).values);
        calls.push('append');
        return response({});
      }
      if (method === 'PUT') return response({});
      if (url.pathname.includes('/values/')) return response({ values: sheet });
      return response({ spreadsheetId: 'spreadsheet_identifier_12345',
        sheets: [{ properties: { sheetId: 12, title: 'Transactions', gridProperties: { columnCount: 17 } } }] });
    }
    throw new Error(`Unexpected mock request: ${url.hostname}${url.pathname}`);
  };
  return { configs, states, sheet, calls, oauthStates,
    revokedToken: () => revokedToken, failNextAppend: () => { failAppend = true; } };
}

function fakeResponse() {
  return { status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; },
    redirect(code, location) { this.code = code; this.location = location; return this; },
    setHeader() {} };
}

test('first import, retry, edits, voids, and empty source preserve archive history', async () => {
  const data = fixture();
  data.sheet.push(['2026-12-03', 'Food', 'Food', 'Food', '=CUSTOM()', -10, 'Expense', 'Old Expenses', 'A2', '', 'Cafe']);
  data.states.get(firstUser).expenseLogs.push(transaction('expense', 'abc12345', '=CUSTOM()', 10, 'Cafe'));
  assert.equal((await syncFinancialBackup(firstUser, '33333333-3333-4333-8333-333333333333')).imported, 1);
  assert.equal(data.sheet.length, 3);
  assert.equal(data.sheet[2][9], 'Possible historical overlap: row 2');
  assert.equal(data.sheet[2][4], '=CUSTOM()');
  assert.equal((await syncFinancialBackup(firstUser, '44444444-4444-4444-8444-444444444444')).imported, 0);
  assert.equal(data.sheet.length, 3);

  data.states.get(firstUser).expenseLogs[0].amount = 12;
  assert.equal((await syncFinancialBackup(firstUser, '55555555-5555-4555-8555-555555555555')).updated, 1);
  assert.equal(data.sheet[2][5], -12);
  data.states.get(firstUser).expenseLogs = [];
  await syncFinancialBackup(firstUser, '66666666-6666-4666-8666-666666666666');
  assert.equal(data.sheet[2][12], 'Active');
  data.states.get(firstUser).financeBackupDeletions.push({ type: 'expense', backupId: 'abc12345', deletedAt: '2026-12-04T12:00:00Z' });
  await syncFinancialBackup(firstUser, '77777777-7777-4777-8777-777777777777');
  assert.equal(data.sheet[2][12], 'Voided');
  assert.deepEqual(data.sheet[1].slice(0, 5), ['2026-12-03', 'Food', 'Food', 'Food', '=CUSTOM()']);
});

test('retry after a failed append and isolate source IDs for separate accounts', async () => {
  const data = fixture();
  data.states.get(firstUser).incomeLogs.push(transaction('income', 'same-id-1', 'Winnings', 20));
  data.states.get(secondUser).incomeLogs.push(transaction('income', 'same-id-1', 'Side gig', 30));
  data.failNextAppend();
  await assert.rejects(syncFinancialBackup(firstUser, '88888888-8888-4888-8888-888888888888'));
  assert.equal(data.configs.get(firstUser).last_success_at, undefined);
  await syncFinancialBackup(firstUser, '99999999-9999-4999-8999-999999999999');
  await syncFinancialBackup(secondUser, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
  assert.equal(data.sheet.length, 3);
  assert.notEqual(data.sheet[1][11], data.sheet[2][11]);
  assert.equal(data.sheet[1][2], 'Food');
  assert.equal(data.sheet[2][5], 30);
});

test('ambiguous betting entries retain a single review flag across repeated syncs', async () => {
  const data = fixture();
  data.states.get(firstUser).expenseLogs.push(transaction('expense', 'bet-12345', 'Betting night', 10));
  await syncFinancialBackup(firstUser, 'cccccccc-cccc-4ccc-8ccc-cccccccccccc');
  assert.equal(data.sheet[1][9], 'Review gambling category');
  const result = await syncFinancialBackup(firstUser, 'dddddddd-dddd-4ddd-8ddd-dddddddddddd');
  assert.equal(result.updated, 0);
  assert.equal(data.sheet[1][9], 'Review gambling category');
});

test('an archive period can flag a possible historical overlap', async () => {
  const data = fixture();
  data.sheet.push(['December 2026', 'Food', 'Food', 'Food', 'Dinner', -10, 'Expense', 'Old Expenses', 'A9', '', 'Cafe']);
  data.states.get(firstUser).expenseLogs.push(transaction('expense', 'abc12345', 'Dinner', 10, 'Cafe'));
  await syncFinancialBackup(firstUser, 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee');
  assert.equal(data.sheet[2][9], 'Possible historical overlap: row 2');
});

test('missing source and unauthorized cron never write to the destination', async () => {
  const data = fixture();
  data.states.delete(firstUser);
  await assert.rejects(syncFinancialBackup(firstUser, 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'));
  assert.equal(data.sheet.length, 1);
  const res = { status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; }, setHeader() {} };
  await weeklyHandler({ method: 'GET', headers: { authorization: 'Bearer wrong' } }, res);
  assert.equal(res.code, 401);
});

test('invalid destination and concurrent backups are rejected', async () => {
  const data = fixture();
  const res = fakeResponse();
  await backupHandler({ method: 'POST', headers: { authorization: 'Bearer user-session' },
    body: { action: 'select', spreadsheetId: 'spreadsheet_identifier_12345', sheetId: 999 } }, res);
  assert.equal(res.code, 400);
  assert.equal(data.sheet.length, 1);
  data.configs.get(firstUser).lease_token = 'another-lease';
  await assert.rejects(syncFinancialBackup(firstUser, 'ffffffff-ffff-4fff-8fff-ffffffffffff'), /Concurrent/);
});

test('OAuth expiry and denial consume one-time state without storing tokens', async () => {
  const data = fixture();
  const { sha256 } = await import('../api/_finance-backup.js');
  for (const [state, expiry, error] of [
    ['expired-state', Date.now() - 1_000, undefined],
    ['denied-state', Date.now() + 60_000, 'access_denied']
  ]) {
    data.oauthStates.set(sha256(state), { user_id: firstUser, expires_at: new Date(expiry).toISOString() });
    const res = fakeResponse();
    await callbackHandler({ method: 'GET', query: { state, error } }, res);
    assert.equal(res.code, 303);
    assert.match(res.location, /backup=error/);
    assert.equal(data.oauthStates.size, 0);
  }
});

test('disconnect revokes the refresh token and removes the stored connection', async () => {
  const data = fixture();
  const res = fakeResponse();
  await backupHandler({ method: 'POST', headers: { authorization: 'Bearer user-session' },
    body: { action: 'disconnect' } }, res);
  assert.deepEqual(res.body, { connected: false });
  assert.equal(data.revokedToken(), firstUser);
  assert.equal(data.configs.get(firstUser).refresh_token_encrypted, null);
  assert.equal(data.configs.get(firstUser).weekly_enabled, false);
});
