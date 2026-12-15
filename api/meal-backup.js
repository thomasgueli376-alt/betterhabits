import {
  accessToken, authenticate, database, errorResponse, googleRequest,
  spreadsheet
} from './_finance-backup.js';
import { MEAL_HEADERS, syncMealBackup } from './_meal-sync.js';

export const config = { maxDuration: 60 };

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const userId = await authenticate(req);
    if (!userId) return res.status(401).json({ error: 'Sign in to use meal backup.' });
    const action = req.method === 'GET' ? 'status' : req.body?.action;
    const [connection] = await database(`financial_backups?user_id=eq.${userId}&select=refresh_token_encrypted`);
    const [current] = await database(`meal_backups?user_id=eq.${userId}&select=*`);
    if (action === 'status') return res.json({ connected: Boolean(connection?.refresh_token_encrypted),
      spreadsheetId: current?.spreadsheet_id || null, sheetTitle: current?.sheet_title || null,
      weeklyEnabled: current?.weekly_enabled === true, lastSuccessAt: current?.last_success_at || null,
      lastStatus: current?.last_status || null });
    if (req.method !== 'POST') return res.status(405).end();
    if (!connection?.refresh_token_encrypted) throw new Error('Google backup is not connected');

    if (action === 'tabs' || action === 'select' || action === 'create' || action === 'create-tab') {
      const token = await accessToken(connection);
      if (action === 'tabs') {
        const document = await spreadsheet(token, String(req.body?.spreadsheetId || ''));
        return res.json({ title: document.properties.title,
          tabs: document.sheets.map(sheet => ({ id: sheet.properties.sheetId,
            title: sheet.properties.title, hidden: sheet.properties.hidden === true })) });
      }
      let selected;
      if (action === 'create') {
        const created = await googleRequest(token, '', {
          method: 'POST', body: JSON.stringify({ properties: { title: 'Good Habits Meal Backup' },
            sheets: [{ properties: { title: 'Meals' } }] })
        });
        selected = { id: created.spreadsheetId, sheet: created.sheets[0].properties };
      } else if (action === 'create-tab') {
        const id = String(req.body?.spreadsheetId || '');
        const document = await spreadsheet(token, id);
        if (document.sheets.some(sheet => sheet.properties.title === 'Meal Archive')) {
          throw new Error('Meal Archive already exists. Choose it from the tab list.');
        }
        const created = await googleRequest(token, `/${document.spreadsheetId}:batchUpdate`, {
          method: 'POST', body: JSON.stringify({ requests: [{ addSheet: { properties: { title: 'Meal Archive' } } }] })
        });
        selected = { id, sheet: created.replies[0].addSheet.properties };
      } else {
        const id = String(req.body?.spreadsheetId || '');
        const document = await spreadsheet(token, id);
        const sheet = document.sheets.find(item => item.properties.sheetId === Number(req.body?.sheetId));
        if (!sheet) throw new Error('Meal backup destination tab was not found');
        const range = `'${sheet.properties.title.replaceAll("'", "''")}'!A1:M1`;
        const header = await googleRequest(token,
          `/${document.spreadsheetId}/values/${encodeURIComponent(range)}?valueRenderOption=UNFORMATTED_VALUE`);
        if (header.values?.length && MEAL_HEADERS.some((heading, index) => header.values[0][index] !== heading)) {
          throw new Error('Meal backup destination headings do not match');
        }
        selected = { id, sheet: sheet.properties };
      }
      await database('meal_backups?on_conflict=user_id', {
        method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify({ user_id: userId, spreadsheet_id: selected.id,
          sheet_id: selected.sheet.sheetId, sheet_title: selected.sheet.title,
          weekly_enabled: false, last_status: 'Destination selected' })
      });
      return res.json({ spreadsheetId: selected.id, sheetTitle: selected.sheet.title });
    }
    if (action === 'weekly') {
      if (!current?.spreadsheet_id || current.sheet_id == null) throw new Error('Meal backup destination is required');
      const enabled = req.body?.enabled === true;
      await database(`meal_backups?user_id=eq.${userId}`, {
        method: 'PATCH', headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({ weekly_enabled: enabled,
          last_status: enabled ? 'Daily midnight meal backup enabled' : 'Daily midnight meal backup paused' })
      });
      return res.json({ weeklyEnabled: enabled });
    }
    if (action === 'backup') return res.json(await syncMealBackup(userId));
    return res.status(400).json({ error: 'Unknown meal backup action.' });
  } catch (error) {
    return errorResponse(res, error);
  }
}
