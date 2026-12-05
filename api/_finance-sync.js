import {
  HEADERS, a1, accessToken, claim, configuration, database, googleRequest,
  release, spreadsheet
} from './_finance-backup.js';

const originalHeaders = HEADERS.slice(0, 11);
const text = value => String(value ?? '').trim();
const normalized = value => text(value).toLowerCase().replace(/\s+/g, ' ');

function transactionType(type, transaction) {
  const description = `${transaction.desc || ''} ${transaction.merchant || ''}`;
  if (/\b(transfer|allocation|move (?:money|funds)|ira deposit|internal deposit)\b/i.test(description)) return 'Transfer / allocation';
  if (/\b(refund|reimbursement)\b/i.test(description)) return 'Refund / credit';
  if (/\b(winnings|payout|won bet)\b/i.test(description)) return 'Winnings';
  return type === 'income' ? 'Income / deposit' : 'Expense';
}

function classify(type, transaction) {
  const original = text(transaction.bucketName) || 'Uncategorized';
  const subject = `${transaction.desc || ''} ${transaction.merchant || ''}`;
  const kind = transactionType(type, transaction);
  let adjusted = original;
  if (kind !== 'Winnings') {
    if (/\b(casino|slot machine|blackjack|roulette|poker room)\b/i.test(subject)) adjusted = 'Travel';
    else if (/\b(sportsbook|sports bet|sports betting|draftkings|fanduel)\b/i.test(subject)) adjusted = 'Fun';
  }
  const review = /\b(gambl\w*|bett?\w*|bet)\b/i.test(subject) && adjusted === original && kind !== 'Winnings'
    ? 'Review gambling category' : '';
  return { original, adjusted, kind, review };
}

function records(appState, userId) {
  if (!appState || !Array.isArray(appState.incomeLogs) || !Array.isArray(appState.expenseLogs)) {
    throw new Error('No transaction source available');
  }
  const results = [];
  const ids = new Set();
  for (const type of ['income', 'expense']) {
    for (const item of appState[`${type}Logs`]) {
      if (!/^[\w-]{8,100}$/.test(String(item.backupId || '')) || !Number.isFinite(Number(item.amount)) || Number(item.amount) <= 0) {
        throw new Error('No transaction backup ID or valid amount');
      }
      const id = `${userId}/${type}/${item.backupId}`;
      if (ids.has(id)) throw new Error('No transaction backup ID is unique');
      ids.add(id);
      const category = classify(type, item);
      const day = /^\d{4}-\d{2}-\d{2}$/.test(item.backupDate || '') ? item.backupDate : 'Undated';
      results.push({ id, type, item, category, day });
    }
  }
  const deletions = Array.isArray(appState.financeBackupDeletions) ? appState.financeBackupDeletions : [];
  return { results, deletions };
}

function overlap(rows, record) {
  const amount = record.type === 'expense' ? -Number(record.item.amount) : Number(record.item.amount);
  const hits = [];
  const month = record.day === 'Undated' ? '' : new Date(`${record.day}T12:00:00Z`)
    .toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  for (let index = 1; index < rows.length; index++) {
    const cells = rows[index];
    if (cells[16] === 'Good Habits' || Number(cells[5]) !== amount) continue;
    const period = text(cells[0]);
    if (record.day !== 'Undated' && period && period !== 'Undated' && period !== record.day && period !== month) continue;
    if (normalized(cells[4]) === normalized(record.item.desc) ||
        (record.item.merchant && normalized(cells[10]) === normalized(record.item.merchant))) hits.push(index + 1);
  }
  return hits.length ? `Possible historical overlap: row ${hits.slice(0, 3).join(', ')}` : '';
}

function rowFor(record, review, syncedAt) {
  const { id, type, item, category, day } = record;
  return [day, category.original, category.adjusted, category.original, text(item.desc),
    type === 'expense' ? -Number(item.amount) : Number(item.amount), category.kind,
    'Better Habits', '', [category.review, review].filter(Boolean).join('; '),
    text(item.merchant), id, 'Active', text(item.accountName), syncedAt,
    text(item.backupUpdatedAt || item.backupDate), 'Good Habits'];
}

async function ensureHeaders(token, document, sheet, rows) {
  const header = rows[0] || [];
  if (header.length === 0) {
    if (rows.slice(1).some(row => row.some(value => value !== ''))) {
      throw new Error('Backup destination has data without a header');
    }
  } else if (!originalHeaders.every((value, index) => header[index] === value)) {
    throw new Error('Backup destination headers do not match the archive format');
  }
  if (header.length > 11 && !HEADERS.slice(11).every((value, index) => !header[index + 11] || header[index + 11] === value)) {
    throw new Error('Backup destination metadata columns are already in use');
  }
  const missingColumns = Math.max(0, HEADERS.length - (sheet.gridProperties?.columnCount || 0));
  if (missingColumns) await googleRequest(token, `/${document.spreadsheetId}:batchUpdate`, {
    method: 'POST', body: JSON.stringify({ requests: [{ appendDimension: { sheetId: sheet.sheetId,
      dimension: 'COLUMNS', length: missingColumns } }] })
  });
  if (header.length === 0 || header.slice(11, 17).some((value, index) => value !== HEADERS[index + 11]) || header.length < 17) {
    const range = header.length === 0 ? 'A1:Q1' : 'L1:Q1';
    await googleRequest(token, `/${document.spreadsheetId}/values/${encodeURIComponent(`${a1(sheet.title)}!${range}`)}?valueInputOption=RAW`, {
      method: 'PUT', body: JSON.stringify({ values: [header.length === 0 ? HEADERS : HEADERS.slice(11)] })
    });
  }
}

async function run(userId, config) {
  if (!config?.refresh_token_encrypted || !config.spreadsheet_id || config.sheet_id == null) {
    throw new Error('Backup is not configured');
  }
  const source = await database(`user_data?user_id=eq.${userId}&select=app_state`);
  if (!source.length) throw new Error('No transaction source available');
  const { results, deletions } = records(source[0].app_state, userId);
  const token = await accessToken(config);
  const document = await spreadsheet(token, config.spreadsheet_id);
  const sheet = document.sheets.find(entry => entry.properties.sheetId === Number(config.sheet_id))?.properties;
  if (!sheet || sheet.title !== config.sheet_title) throw new Error('Backup destination tab changed');

  const range = `${a1(sheet.title)}!A1:Q`;
  const initial = await googleRequest(token, `/${document.spreadsheetId}/values/${encodeURIComponent(range)}?valueRenderOption=UNFORMATTED_VALUE`);
  const rows = initial.values || [];
  await ensureHeaders(token, document, sheet, rows);
  const existing = new Map();
  for (let index = 1; index < rows.length; index++) {
    const row = rows[index];
    if (row[16] !== 'Good Habits' || !row[11]) continue;
    if (existing.has(row[11])) throw new Error('Backup destination contains duplicate source IDs');
    existing.set(row[11], { index: index + 1, row });
  }
  const syncedAt = new Date().toISOString();
  const additions = [];
  const updates = [];
  for (const record of results) {
    const found = existing.get(record.id);
    const previousReview = found ? text(found.row[9]) : overlap(rows, record);
    const historicalReview = previousReview.split('; ').filter(value => value !== 'Review gambling category').join('; ');
    const values = rowFor(record, historicalReview, syncedAt);
    if (!found) additions.push(values);
    else if (values.some((value, index) => index !== 14 && String(value) !== String(found.row[index] ?? ''))) {
      updates.push({ range: `${a1(sheet.title)}!A${found.index}:Q${found.index}`, values: [values] });
    }
  }
  for (const deleted of deletions) {
    const id = `${userId}/${deleted.type}/${deleted.backupId}`;
    const found = existing.get(id);
    if (!found || results.some(record => record.id === id) || found.row[12] === 'Voided') continue;
    const values = Array.from({ length: 17 }, (_, index) => found.row[index] ?? '');
    values[12] = 'Voided';
    values[14] = syncedAt;
    values[15] = text(deleted.deletedAt);
    updates.push({ range: `${a1(sheet.title)}!A${found.index}:Q${found.index}`, values: [values] });
  }
  if (updates.length) await googleRequest(token, `/${document.spreadsheetId}/values:batchUpdate`, {
    method: 'POST', body: JSON.stringify({ valueInputOption: 'RAW', data: updates })
  });
  if (additions.length) await googleRequest(token,
    `/${document.spreadsheetId}/values/${encodeURIComponent(range)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, {
      method: 'POST', body: JSON.stringify({ values: additions })
    });
  return { imported: additions.length, updated: updates.length, total: results.length };
}

export async function syncFinancialBackup(userId, leaseToken) {
  const locked = await claim(userId, leaseToken);
  if (!locked) throw new Error('Concurrent backup in progress');
  try {
    const result = await run(userId, await configuration(userId));
    await release(userId, leaseToken, {
      last_success_at: new Date().toISOString(), last_imported_count: result.imported,
      last_status: `Backed up ${result.total} transactions (${result.imported} new, ${result.updated} updated)`
    });
    return result;
  } catch (error) {
    await release(userId, leaseToken, { last_status: 'Backup failed. Check your connection and destination.' });
    throw error;
  }
}
