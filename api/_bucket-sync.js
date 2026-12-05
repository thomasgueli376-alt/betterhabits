import {
  a1, accessToken, claim, configuration, database, googleRequest, newLease,
  release, spreadsheet
} from './_finance-backup.js';

const aliases = new Map([
  ['rent', 'rent/cable'],
  ['groceries', 'grocery/needs'],
  ['brokerage', 'investments']
]);
const normalize = value => String(value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
const bucketName = value => aliases.get(normalize(value)) || normalize(value);
const snapshotHeaders = ['Good Habits buckets', 'Current balance'];

async function sync(userId, config) {
  const [source] = await database(`user_data?user_id=eq.${userId}&select=app_state,finance_state`);
  if (source?.app_state?.bucketSync2026 !== true) return { skipped: true };
  if (!config?.refresh_token_encrypted || !config.spreadsheet_id) {
    throw new Error('Connect a Finance backup spreadsheet first');
  }
  const year = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric' }).format(new Date());
  if (year !== '2026') return { skipped: true, reason: 'The 2026 tab is archived' };

  const buckets = source.finance_state?.budgetBuckets || source.app_state.budgetBuckets;
  if (!Array.isArray(buckets)) throw new Error('Bucket balances are unavailable');
  const byName = new Map();
  for (const bucket of buckets) {
    const name = bucketName(bucket.name);
    const balance = Number(bucket.currentAmount);
    if (!name || !Number.isFinite(balance) || Math.abs(balance) > 1e12 || byName.has(name)) {
      throw new Error('Bucket names or balances need attention before syncing');
    }
    byName.set(name, { name: String(bucket.name), balance });
  }

  const token = await accessToken(config);
  const document = await spreadsheet(token, config.spreadsheet_id);
  const sheet = document.sheets.find(item => item.properties.title === '2026' && !item.properties.hidden)?.properties;
  if (!sheet) throw new Error('The selected spreadsheet has no visible 2026 tab');
  if (sheet.gridProperties?.columnCount < 16 || sheet.gridProperties?.rowCount < buckets.length + 1) {
    throw new Error('The 2026 tab has insufficient space for the bucket balances');
  }
  const mainRange = `${a1(sheet.title)}!A1:E11`;
  const snapshotRange = `${a1(sheet.title)}!O1:P${sheet.gridProperties.rowCount}`;
  const [main, snapshot] = await Promise.all([
    googleRequest(token, `/${document.spreadsheetId}/values/${encodeURIComponent(mainRange)}?valueRenderOption=UNFORMATTED_VALUE`),
    googleRequest(token, `/${document.spreadsheetId}/values/${encodeURIComponent(snapshotRange)}?valueRenderOption=UNFORMATTED_VALUE`)
  ]);
  const rows = main.values || [];
  if (normalize(rows[0]?.[0]) !== 'budget' || normalize(rows[0]?.[4]) !== 'current amount in') {
    throw new Error('The 2026 bucket layout has changed');
  }
  const prior = snapshot.values || [];
  if (prior.length && (prior[0][0] !== snapshotHeaders[0] || prior[0][1] !== snapshotHeaders[1])) {
    throw new Error('The 2026 bucket snapshot area is already in use');
  }

  const updates = [];
  let matched = 0;
  const seenRows = new Set();
  for (let index = 2; index < 11; index++) {
    const row = rows[index] || [];
    const name = normalize(row[0]);
    if (seenRows.has(name)) throw new Error('The 2026 tab contains duplicate bucket rows');
    seenRows.add(name);
    const bucket = byName.get(name);
    if (!bucket) continue;
    matched++;
    if (Number(row[4]) !== bucket.balance) {
      updates.push({ range: `${a1(sheet.title)}!E${index + 1}`, values: [[bucket.balance]] });
    }
  }

  const desired = [snapshotHeaders, ...buckets.map(bucket => [String(bucket.name), Number(bucket.currentAmount)])];
  const snapshotRows = Math.max(desired.length, prior.length);
  for (let index = 0; index < snapshotRows; index++) {
    const next = desired[index] || ['', ''];
    const previous = prior[index] || [];
    if (next.some((value, column) => String(value) !== String(previous[column] ?? ''))) {
      updates.push({ range: `${a1(sheet.title)}!O${index + 1}:P${index + 1}`, values: [next] });
    }
  }
  if (updates.length) await googleRequest(token, `/${document.spreadsheetId}/values:batchUpdate`, {
    method: 'POST', body: JSON.stringify({ valueInputOption: 'RAW', data: updates })
  });
  return { updated: updates.length, matched, total: buckets.length };
}

export async function syncBucketBalances(userId) {
  const lease = newLease();
  if (!await claim(userId, lease)) throw new Error('Concurrent finance sync in progress');
  try {
    return await sync(userId, await configuration(userId));
  } finally {
    await release(userId, lease);
  }
}
