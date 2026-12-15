import { randomBytes } from 'node:crypto';
import {
  accessToken, authenticate, configuration, database, errorResponse,
  decrypt, googleCallback, googleRequest, newLease, publicConfiguration, sha256, spreadsheet
} from './_finance-backup.js';
import { syncFinancialBackup } from './_finance-sync.js';
import { syncBucketBalances } from './_bucket-sync.js';

export const config = { maxDuration: 60 };

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const userId = await authenticate(req);
    if (!userId) return res.status(401).json({ error: 'Sign in to use financial backup.' });
    const action = req.method === 'GET' ? 'status' : req.body?.action;
    const current = await configuration(userId);

    if (action === 'status') return res.json(publicConfiguration(current));
    if (req.method !== 'POST') return res.status(405).end();

    if (action === 'connect') {
      if (!process.env.GOOGLE_BACKUP_CLIENT_ID || !process.env.GOOGLE_BACKUP_CLIENT_SECRET) {
        throw new Error('Google backup authorization is not configured');
      }
      const callback = googleCallback();
      const state = randomBytes(32).toString('base64url');
      const verifier = randomBytes(32).toString('base64url');
      await database('financial_backup_oauth_states', {
        method: 'POST',
        body: JSON.stringify({
          state_hash: sha256(state), user_id: userId, code_verifier: verifier,
          expires_at: new Date(Date.now() + 10 * 60_000).toISOString()
        })
      });
      const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
      url.search = new URLSearchParams({
        client_id: process.env.GOOGLE_BACKUP_CLIENT_ID,
        redirect_uri: callback,
        response_type: 'code',
        scope: 'https://www.googleapis.com/auth/spreadsheets',
        access_type: 'offline', prompt: 'consent', state,
        code_challenge: sha256(verifier), code_challenge_method: 'S256'
      }).toString();
      return res.json({ url: url.toString() });
    }

    if (!current?.refresh_token_encrypted) throw new Error('Backup is not connected');

    if (action === 'disconnect') {
      const refreshToken = decrypt(current.refresh_token_encrypted);
      await fetch('https://oauth2.googleapis.com/revoke', {
        method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token: refreshToken })
      }).catch(() => {});
      await database(`financial_backups?user_id=eq.${userId}`, {
        method: 'PATCH', headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({ refresh_token_encrypted: null, spreadsheet_id: null,
          sheet_id: null, sheet_title: null, weekly_enabled: false, last_status: 'Disconnected' })
      });
      await database(`meal_backups?user_id=eq.${userId}`, {
        method: 'PATCH', headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({ weekly_enabled: false, last_status: 'Google disconnected' })
      });
      return res.json({ connected: false });
    }

    if (action === 'select' || action === 'create') {
      const token = await accessToken(current);
      let selected;
      if (action === 'create') {
        const created = await googleRequest(token, '', {
          method: 'POST', body: JSON.stringify({ properties: { title: 'Good Habits Finance Backup' },
            sheets: [{ properties: { title: 'Transactions' } }] })
        });
        selected = { id: created.spreadsheetId, sheet: created.sheets[0].properties };
      } else {
        const id = String(req.body?.spreadsheetId || '');
        const document = await spreadsheet(token, id);
        const sheet = document.sheets?.find(item => item.properties.sheetId === Number(req.body?.sheetId));
        if (!sheet) return res.status(400).json({ error: 'Backup destination tab was not found.' });
        selected = { id, sheet: sheet.properties };
      }
      await database(`financial_backups?user_id=eq.${userId}`, {
        method: 'PATCH', headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({ spreadsheet_id: selected.id, sheet_id: selected.sheet.sheetId,
          sheet_title: selected.sheet.title, weekly_enabled: false, last_status: 'Destination selected' })
      });
      return res.json({ spreadsheetId: selected.id, sheetId: selected.sheet.sheetId, sheetTitle: selected.sheet.title });
    }

    if (action === 'tabs') {
      const token = await accessToken(current);
      const document = await spreadsheet(token, String(req.body?.spreadsheetId || ''));
      return res.json({ title: document.properties.title,
        tabs: document.sheets.map(sheet => ({ id: sheet.properties.sheetId,
          title: sheet.properties.title, hidden: sheet.properties.hidden === true })) });
    }

    if (action === 'weekly') {
      if (!current.spreadsheet_id || current.sheet_id == null) throw new Error('Backup destination is required');
      const enabled = req.body?.enabled === true;
      await database(`financial_backups?user_id=eq.${userId}`, {
        method: 'PATCH', headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({ weekly_enabled: enabled, last_status: enabled ? 'Daily midnight backup enabled' : 'Daily midnight backup paused' })
      });
      return res.json({ weeklyEnabled: enabled });
    }

    if (action === 'backup') {
      const result = await syncFinancialBackup(userId, newLease());
      return res.json(result);
    }
    if (action === 'sync-buckets') return res.json(await syncBucketBalances(userId));
    return res.status(400).json({ error: 'Unknown backup action.' });
  } catch (error) {
    return errorResponse(res, error);
  }
}
