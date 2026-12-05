import {
  database, encrypt, googleCallback, googleToken, sha256
} from './_finance-backup.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const destination = new URL('/?backup=error#settings', googleCallback());
  try {
    if (req.method !== 'GET' || !req.query?.state) throw new Error('Missing OAuth state');
    const rows = await database(`financial_backup_oauth_states?state_hash=eq.${encodeURIComponent(sha256(req.query.state))}&select=*`, {
      method: 'DELETE', headers: { Prefer: 'return=representation' }
    });
    const pending = rows?.[0];
    if (!pending || new Date(pending.expires_at).getTime() < Date.now()) throw new Error('OAuth state expired');
    if (req.query.error || !req.query.code) throw new Error('Authorization denied');
    const token = await googleToken({
      code: req.query.code, client_id: process.env.GOOGLE_BACKUP_CLIENT_ID,
      client_secret: process.env.GOOGLE_BACKUP_CLIENT_SECRET,
      redirect_uri: googleCallback(), code_verifier: pending.code_verifier,
      grant_type: 'authorization_code'
    });
    if (!token.refresh_token || !token.scope?.includes('https://www.googleapis.com/auth/spreadsheets')) {
      throw new Error('Offline Google Sheets access not granted');
    }
    await database('financial_backups?on_conflict=user_id', {
      method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({ user_id: pending.user_id, refresh_token_encrypted: encrypt(token.refresh_token),
        spreadsheet_id: null, sheet_id: null, sheet_title: null,
        weekly_enabled: false, last_status: 'Connected to Google' })
    });
    await database(`meal_backups?user_id=eq.${pending.user_id}`, {
      method: 'PATCH', headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({ weekly_enabled: false, last_status: 'Reconnect meal backup to Google' })
    });
    destination.search = '?backup=connected';
  } catch {
    // Never put a code, state, token, or Google error details in the redirect.
  }
  return res.redirect(303, destination.toString());
}
