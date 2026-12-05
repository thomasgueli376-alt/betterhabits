import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { encrypt } from '../api/_finance-backup.js';
import { MEAL_HEADERS, syncMealBackup } from '../api/_meal-sync.js';
import mealHandler from '../api/meal-backup.js';

const userId = '11111111-1111-4111-8111-111111111111';
process.env.FINANCE_BACKUP_ENCRYPTION_KEY = randomBytes(32).toString('base64');
process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-test';
process.env.SUPABASE_ANON_KEY = 'anon-test';
process.env.GOOGLE_BACKUP_CLIENT_ID = 'client-test';
process.env.GOOGLE_BACKUP_CLIENT_SECRET = 'secret-test';

function response(value, status = 200) {
  return { ok: status < 400, status, json: async () => value };
}

function setup() {
  const finance = { user_id: userId, refresh_token_encrypted: encrypt('refresh') };
  const meal = { user_id: userId, spreadsheet_id: 'spreadsheet_identifier_12345',
    sheet_id: 12, sheet_title: 'Meals', weekly_enabled: true };
  const appState = { lastActiveDate: '2026-12-05', foodLogs: [
    { backupId: 'meal-abc12345', name: 'Turkey sandwich', mealType: 'Lunch', cals: 420,
      p: 32, c: 41, f: 13, qty: 1, backupUpdatedAt: '2026-12-05T18:00:00Z' }
  ], foodHistory: { '2026-12-04': [{ backupId: 'meal-def12345', name: 'Oats',
    mealType: 'Breakfast', cals: 180, p: 6, c: 32, f: 3, qty: 1 }] }, mealBackupDeletions: [] };
  const sheet = [MEAL_HEADERS.slice()];
  global.fetch = async (input, options = {}) => {
    const url = new URL(input);
    const method = options.method || 'GET';
    if (url.hostname === 'oauth2.googleapis.com') return response({ access_token: 'access' });
    if (url.hostname === 'example.supabase.co') {
      if (url.pathname === '/auth/v1/user') return response({ id: userId });
      const name = url.pathname.split('/').at(-1);
      if (name === 'claim_meal_backup') {
        if (meal.lease_token) return response(false);
        meal.lease_token = JSON.parse(options.body).p_lease_token;
        return response(true);
      }
      if (name === 'financial_backups') return response([finance]);
      if (name === 'meal_backups') {
        if (method === 'PATCH') { Object.assign(meal, JSON.parse(options.body)); return response(null, 204); }
        if (method === 'POST') { Object.assign(meal, JSON.parse(options.body)); return response(null, 204); }
        return response([meal]);
      }
      if (name === 'user_data') return response([{ app_state: appState }]);
    }
    if (url.hostname === 'sheets.googleapis.com') {
      if (url.pathname.endsWith('/values:batchUpdate')) {
        for (const entry of JSON.parse(options.body).data) {
          const index = Number(/!A(\d+)/.exec(entry.range)[1]) - 1;
          sheet[index] = entry.values[0];
        }
        return response({});
      }
      if (url.pathname.endsWith(':append')) { sheet.push(...JSON.parse(options.body).values); return response({}); }
      if (method === 'PUT') { sheet[0] = JSON.parse(options.body).values[0]; return response({}); }
      if (url.pathname.includes('/values/')) return response({ values: sheet });
      return response({ spreadsheetId: meal.spreadsheet_id, properties: { title: 'Test' },
        sheets: [{ properties: { sheetId: 12, title: meal.sheet_title, gridProperties: { columnCount: 13 } } }] });
    }
    throw new Error(`Unexpected mock request: ${url.pathname}`);
  };
  return { appState, sheet, meal };
}

function fakeResponse() {
  return { status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; }, setHeader() {} };
}

test('meal archive imports historical and current meals, retries, and voids deletions', async () => {
  const { appState, sheet } = setup();
  assert.deepEqual(await syncMealBackup(userId), { imported: 2, updated: 0, total: 2 });
  assert.equal(sheet[1][0], '2026-12-05');
  assert.equal(sheet[2][0], '2026-12-04');
  assert.equal((await syncMealBackup(userId)).imported, 0);
  assert.equal(sheet.length, 3);
  appState.foodLogs[0].cals = 460;
  assert.equal((await syncMealBackup(userId)).updated, 1);
  assert.equal(sheet[1][4], 460);
  appState.foodLogs = [];
  appState.mealBackupDeletions.push({ backupId: 'meal-abc12345', deletedAt: '2026-12-05T19:00:00Z' });
  assert.equal((await syncMealBackup(userId)).updated, 1);
  assert.equal(sheet[1][9], 'Voided');
  assert.equal((await syncMealBackup(userId)).updated, 0);
});

test('meal destination rejects the finance archive headings', async () => {
  const { sheet } = setup();
  sheet[0] = ['Date / period', 'Original budget'];
  const res = fakeResponse();
  await mealHandler({ method: 'POST', headers: { authorization: 'Bearer session' },
    body: { action: 'select', spreadsheetId: 'spreadsheet_identifier_12345', sheetId: 12 } }, res);
  assert.equal(res.code, 400);
  assert.match(res.body.error, /headings do not match/);
});
