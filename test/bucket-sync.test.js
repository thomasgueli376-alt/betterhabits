import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { encrypt } from '../api/_finance-backup.js';
import { syncBucketBalances } from '../api/_bucket-sync.js';

const userId = '11111111-1111-4111-8111-111111111111';
process.env.FINANCE_BACKUP_ENCRYPTION_KEY = randomBytes(32).toString('base64');
process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role';
process.env.GOOGLE_BACKUP_CLIENT_ID = 'test-client';
process.env.GOOGLE_BACKUP_CLIENT_SECRET = 'test-secret';

const response = value => ({ ok: true, status: 200, json: async () => value });

function fixture() {
  const config = { refresh_token_encrypted: encrypt('refresh'), spreadsheet_id: 'spreadsheet_identifier_12345' };
  const buckets = [
    { name: 'Rent', currentAmount: 0 },
    { name: 'Fun', currentAmount: 614.06 },
    { name: 'Travel', currentAmount: 2720.78 },
    { name: 'Savings', currentAmount: 30878.35 },
    { name: 'Retirement', currentAmount: 42751.02 },
    { name: 'Groceries', currentAmount: 140 },
    { name: 'Car shit', currentAmount: 200 },
    { name: 'Brokerage', currentAmount: 20348.13 },
    { name: 'Emergency', currentAmount: 1140 },
    { name: '401K', currentAmount: 46520.13 },
    { name: 'Anthony’s money', currentAmount: 2045 }
  ];
  const main = [
    ['Budget', 'Perentage', 'actual income', 'Bank Account', 'Current amount in'],
    ['Total'], ['Rent/cable', '', '', '', 0], ['fun', '', '', '', 370.82],
    ['travel', '', '', '', 2720.78], ['savings', '', '', '', 30878.35],
    ['retirement', '', '', '', 30723], ['grocery/needs', '', '', '', 140],
    ['Car shit', '', '', '', 200], ['Investments', '', '', '', 16271],
    ['Emergency', '', '', '', 1140]
  ];
  const snapshot = [];
  const writes = [];
  let locked = false;
  global.fetch = async (input, options = {}) => {
    const url = new URL(input);
    if (url.hostname === 'oauth2.googleapis.com') return response({ access_token: 'test-access' });
    if (url.hostname === 'example.supabase.co') {
      if (url.pathname.endsWith('/claim_financial_backup')) {
        if (locked) return response(false);
        locked = true;
        return response(true);
      }
      if (url.pathname.endsWith('/financial_backups')) {
        if (options.method === 'PATCH') { locked = false; return response(null); }
        return response([config]);
      }
      if (url.pathname.endsWith('/user_data')) return response([{
        app_state: { bucketSync2026: true }, finance_state: { budgetBuckets: buckets }
      }]);
    }
    if (url.hostname === 'sheets.googleapis.com') {
      if (url.pathname.endsWith('/values:batchUpdate')) {
        const { data } = JSON.parse(options.body);
        for (const update of data) {
          writes.push(update.range);
          const match = /!([EO])(\d+)/.exec(update.range);
          const row = Number(match[2]) - 1;
          if (match[1] === 'E') main[row][4] = update.values[0][0];
          else snapshot[row] = update.values[0];
        }
        return response({});
      }
      if (url.pathname.includes('/values/')) {
        return response({ values: decodeURIComponent(url.pathname).includes('!O1:P') ? snapshot : main });
      }
      return response({ spreadsheetId: 'spreadsheet_identifier_12345', sheets: [{ properties: {
        sheetId: 599560845, title: '2026', gridProperties: { columnCount: 27, rowCount: 1004 }
      } }] });
    }
    throw new Error(`Unexpected request: ${url}`);
  };
  return { config, buckets, main, snapshot, writes };
}

test('2026 balances sync by row name and all buckets appear in a separate snapshot', async () => {
  const data = fixture();
  const result = await syncBucketBalances(userId);
  assert.equal(result.matched, 9);
  assert.equal(result.total, 11);
  assert.equal(data.main[3][4], 614.06);
  assert.equal(data.main[6][4], 42751.02);
  assert.equal(data.main[9][4], 20348.13);
  assert.deepEqual(data.snapshot[0], ['Good Habits buckets', 'Current balance']);
  assert.deepEqual(data.snapshot[10], ['401K', 46520.13]);
  assert.equal(data.writes.some(range => range.includes('!B')), false);
  data.writes.length = 0;
  assert.equal((await syncBucketBalances(userId)).updated, 0);
  assert.equal(data.writes.length, 0);
  data.buckets[1].currentAmount = 600;
  assert.equal((await syncBucketBalances(userId)).updated, 2);
});

test('unexpected 2026 layout is rejected without writing', async () => {
  const data = fixture();
  data.main[0][4] = 'Unrelated data';
  await assert.rejects(syncBucketBalances(userId), /layout has changed/);
  assert.equal(data.writes.length, 0);
});
