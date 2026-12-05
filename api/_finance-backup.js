import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';

export const HEADERS = [
  'Date / period', 'Original budget', 'Adjusted budget', 'Category',
  'Description (original)', 'Amount', 'Transaction type', 'Source tab',
  'Source cell', 'Review flag', 'Merchant / normalized',
  'Source transaction ID', 'Sync status', 'Account name', 'Last synced',
  'Source updated', 'App'
];

const archiveHeaders = HEADERS.slice(0, 11);
const requiredEnv = name => {
  if (!process.env[name]) throw new Error(`${name} is not configured`);
  return process.env[name];
};

export function encryptionKey() {
  const key = Buffer.from(requiredEnv('FINANCE_BACKUP_ENCRYPTION_KEY'), 'base64');
  if (key.length !== 32) throw new Error('Invalid backup encryption key');
  return key;
}

export function encrypt(plaintext) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv);
  const data = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map(part => part.toString('base64url')).join('.');
}

export function decrypt(value) {
  const [iv, tag, data] = String(value).split('.').map(part => Buffer.from(part, 'base64url'));
  const decipher = createDecipheriv('aes-256-gcm', encryptionKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}

export function sha256(value) {
  return createHash('sha256').update(value).digest('base64url');
}

async function parseResponse(response) {
  if (response.status === 204) return null;
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`Database request failed (${response.status})`);
  return body;
}

export async function database(path, options = {}) {
  const response = await fetch(`${requiredEnv('SUPABASE_URL')}/rest/v1/${path}`, {
    ...options,
    headers: {
      apikey: requiredEnv('SUPABASE_SERVICE_ROLE_KEY'),
      Authorization: `Bearer ${requiredEnv('SUPABASE_SERVICE_ROLE_KEY')}`,
      'Content-Type': 'application/json',
      ...options.headers
    }
  });
  return parseResponse(response);
}

export async function authenticate(req) {
  const token = /^Bearer (.+)$/.exec(req.headers.authorization || '')?.[1];
  if (!token) return null;
  const response = await fetch(`${requiredEnv('SUPABASE_URL')}/auth/v1/user`, {
    headers: { apikey: requiredEnv('SUPABASE_ANON_KEY'), Authorization: `Bearer ${token}` }
  });
  if (!response.ok) return null;
  const user = await response.json();
  return /^[0-9a-f-]{36}$/i.test(user.id || '') ? user.id : null;
}

export async function configuration(userId) {
  const rows = await database(`financial_backups?user_id=eq.${encodeURIComponent(userId)}&select=*`);
  return rows[0] || null;
}

export function publicConfiguration(config) {
  return {
    connected: Boolean(config?.refresh_token_encrypted),
    spreadsheetId: config?.spreadsheet_id || null,
    sheetId: config?.sheet_id ?? null,
    sheetTitle: config?.sheet_title || null,
    weeklyEnabled: config?.weekly_enabled === true,
    lastSuccessAt: config?.last_success_at || null,
    lastImportedCount: config?.last_imported_count || 0,
    lastStatus: config?.last_status || null
  };
}

export function googleCallback() {
  const url = new URL(requiredEnv('GOOGLE_BACKUP_CALLBACK_URL'));
  if (url.protocol !== 'https:' || url.pathname !== '/api/finance-backup-callback') throw new Error('Invalid backup callback URL');
  return url.toString();
}

export async function googleToken(body) {
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body)
  });
  if (!response.ok) throw new Error(`Google authorization failed (${response.status})`);
  return response.json();
}

export async function accessToken(config) {
  const result = await googleToken({
    client_id: requiredEnv('GOOGLE_BACKUP_CLIENT_ID'),
    client_secret: requiredEnv('GOOGLE_BACKUP_CLIENT_SECRET'),
    refresh_token: decrypt(config.refresh_token_encrypted),
    grant_type: 'refresh_token'
  });
  return result.access_token;
}

export async function googleRequest(token, path, options = {}) {
  const response = await fetch(`https://sheets.googleapis.com/v4/spreadsheets${path}`, {
    ...options,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...options.headers }
  });
  const value = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`Google Sheets request failed (${response.status})`);
  return value;
}

export const a1 = title => `'${title.replaceAll("'", "''")}'`;
export async function spreadsheet(token, id) {
  if (!/^[\w-]{20,100}$/.test(String(id))) throw new Error('Invalid spreadsheet ID');
  return googleRequest(token, `/${encodeURIComponent(id)}?fields=spreadsheetId,properties(title),sheets(properties(sheetId,title,hidden,gridProperties))`);
}

export async function claim(userId, leaseToken) {
  return database('rpc/claim_financial_backup', {
    method: 'POST', body: JSON.stringify({ p_user_id: userId, p_lease_token: leaseToken })
  });
}

export async function release(userId, leaseToken, changes = {}) {
  await database(`financial_backups?user_id=eq.${userId}&lease_token=eq.${leaseToken}`, {
    method: 'PATCH',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({ lease_token: null, lease_until: null, ...changes, updated_at: new Date().toISOString() })
  });
}

export function newLease() { return randomUUID(); }

export function errorResponse(res, error) {
  const message = error instanceof Error ? error.message : 'Backup request failed';
  const safe = /^(Invalid |Google Sheets request failed|Google authorization failed|Google backup is|Backup is|Backup destination|Meal Archive|Meal backup|Meal destination|Missing |No transaction|No meal|Database request failed|Concurrent |Connect a Finance backup|Bucket balances|Bucket names|The 2026 |.*not configured)/.test(message)
    ? message : 'Backup request failed';
  return res.status(400).json({ error: safe });
}
