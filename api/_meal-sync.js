import {
  a1, accessToken, database, googleRequest, newLease, spreadsheet
} from './_finance-backup.js';

export const MEAL_HEADERS = [
  'Date', 'Meal', 'Food', 'Quantity', 'Calories', 'Protein (g)',
  'Carbs (g)', 'Fat (g)', 'Source meal ID', 'Sync status',
  'Last synced', 'Source updated', 'App'
];

const clean = value => String(value ?? '').trim();

function meals(appState, userId) {
  if (!appState || !Array.isArray(appState.foodLogs) || !appState.foodHistory ||
      typeof appState.foodHistory !== 'object') throw new Error('No meal source available');
  const records = [];
  const seen = new Set();
  const add = (entries, day) => {
    if (!Array.isArray(entries)) throw new Error('Invalid meal history');
    for (const item of entries) {
      if (!/^[\w-]{8,100}$/.test(String(item.backupId || '')) ||
          !Number.isFinite(Number(item.cals))) throw new Error('No meal backup ID or valid calories');
      const id = `${userId}/meal/${item.backupId}`;
      if (seen.has(id)) throw new Error('No meal backup ID is unique');
      seen.add(id);
      records.push({ id, item, day });
    }
  };
  add(appState.foodLogs, appState.lastActiveDate || new Date().toISOString().slice(0, 10));
  for (const [day, entries] of Object.entries(appState.foodHistory)) add(entries, day);
  return { records, deletions: Array.isArray(appState.mealBackupDeletions) ? appState.mealBackupDeletions : [] };
}

function rowFor(record, syncedAt) {
  const { id, item, day } = record;
  return [day, clean(item.mealType) || 'Meal', clean(item.name), Number(item.qty) || 1,
    Number(item.cals), Number(item.p) || 0, Number(item.c) || 0, Number(item.f) || 0,
    id, 'Active', syncedAt, clean(item.backupUpdatedAt), 'Good Habits'];
}

async function sync(userId) {
  const [connections, destinations, source] = await Promise.all([
    database(`financial_backups?user_id=eq.${userId}&select=refresh_token_encrypted`),
    database(`meal_backups?user_id=eq.${userId}&select=*`),
    database(`user_data?user_id=eq.${userId}&select=app_state`)
  ]);
  const destination = destinations[0];
  if (!connections[0]?.refresh_token_encrypted || !destination?.spreadsheet_id || destination.sheet_id == null) {
    throw new Error('Meal backup is not configured');
  }
  if (!source.length) throw new Error('No meal source available');
  const { records, deletions } = meals(source[0].app_state, userId);
  const token = await accessToken(connections[0]);
  const document = await spreadsheet(token, destination.spreadsheet_id);
  const sheet = document.sheets.find(entry => entry.properties.sheetId === Number(destination.sheet_id))?.properties;
  if (!sheet || sheet.title !== destination.sheet_title) throw new Error('Meal backup destination tab changed');
  const range = `${a1(sheet.title)}!A1:M`;
  const result = await googleRequest(token, `/${document.spreadsheetId}/values/${encodeURIComponent(range)}?valueRenderOption=UNFORMATTED_VALUE`);
  const rows = result.values || [];
  if (rows.length && MEAL_HEADERS.some((heading, index) => rows[0][index] !== heading)) {
    throw new Error('Meal backup destination headings do not match');
  }
  if (!rows.length && (sheet.gridProperties?.columnCount || 0) < MEAL_HEADERS.length) {
    await googleRequest(token, `/${document.spreadsheetId}:batchUpdate`, {
      method: 'POST', body: JSON.stringify({ requests: [{ appendDimension: { sheetId: sheet.sheetId,
        dimension: 'COLUMNS', length: MEAL_HEADERS.length - sheet.gridProperties.columnCount } }] })
    });
  }
  if (!rows.length) await googleRequest(token,
    `/${document.spreadsheetId}/values/${encodeURIComponent(`${a1(sheet.title)}!A1:M1`)}?valueInputOption=RAW`, {
      method: 'PUT', body: JSON.stringify({ values: [MEAL_HEADERS] })
    });
  const existing = new Map();
  for (let index = 1; index < rows.length; index++) {
    const id = rows[index][8];
    if (!id) continue;
    if (existing.has(id)) throw new Error('Meal destination contains duplicate source IDs');
    existing.set(id, { index: index + 1, values: rows[index] });
  }
  const syncedAt = new Date().toISOString();
  const additions = [];
  const updates = [];
  for (const record of records) {
    const values = rowFor(record, syncedAt);
    const found = existing.get(record.id);
    if (!found) additions.push(values);
    else if (values.some((value, index) => index !== 10 && String(value) !== String(found.values[index] ?? ''))) {
      updates.push({ range: `${a1(sheet.title)}!A${found.index}:M${found.index}`, values: [values] });
    }
  }
  for (const deleted of deletions) {
    const id = `${userId}/meal/${deleted.backupId}`;
    const found = existing.get(id);
    if (!found || records.some(record => record.id === id) || found.values[9] === 'Voided') continue;
    const values = Array.from({ length: 13 }, (_, index) => found.values[index] ?? '');
    values[9] = 'Voided';
    values[10] = syncedAt;
    values[11] = clean(deleted.deletedAt);
    updates.push({ range: `${a1(sheet.title)}!A${found.index}:M${found.index}`, values: [values] });
  }
  if (updates.length) await googleRequest(token, `/${document.spreadsheetId}/values:batchUpdate`, {
    method: 'POST', body: JSON.stringify({ valueInputOption: 'RAW', data: updates })
  });
  if (additions.length) await googleRequest(token,
    `/${document.spreadsheetId}/values/${encodeURIComponent(range)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, {
      method: 'POST', body: JSON.stringify({ values: additions })
    });
  return { imported: additions.length, updated: updates.length, total: records.length };
}

export async function syncMealBackup(userId) {
  const lease = newLease();
  const locked = await database('rpc/claim_meal_backup', {
    method: 'POST', body: JSON.stringify({ p_user_id: userId, p_lease_token: lease })
  });
  if (!locked) throw new Error('Concurrent meal backup in progress');
  try {
    const result = await sync(userId);
    await database(`meal_backups?user_id=eq.${userId}&lease_token=eq.${lease}`, {
      method: 'PATCH', headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({ lease_token: null, lease_until: null,
        last_success_at: new Date().toISOString(), last_imported_count: result.imported,
        last_status: `Backed up ${result.total} meals (${result.imported} new, ${result.updated} updated)` })
    });
    return result;
  } catch (error) {
    await database(`meal_backups?user_id=eq.${userId}&lease_token=eq.${lease}`, {
      method: 'PATCH', headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({ lease_token: null, lease_until: null, last_status: 'Meal backup failed' })
    });
    throw error;
  }
}
