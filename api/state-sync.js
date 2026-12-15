import { authenticate, database } from './_finance-backup.js';
import { mergeUserState } from './_state-merge.js';

export const config = { maxDuration: 30 };

async function read(userId) {
  const rows = await database(`user_data?user_id=eq.${userId}&select=app_state,finance_state,updated_at`);
  const row = rows[0];
  if (row?.finance_state && row.app_state) {
    row.app_state = {
      ...row.app_state,
      bankAccounts: row.finance_state.bankAccounts || row.app_state.bankAccounts,
      budgetBuckets: row.finance_state.budgetBuckets || row.app_state.budgetBuckets
    };
  }
  return row;
}

export default async function handler(req, res) {
  const userId = await authenticate(req);
  if (!userId) return res.status(401).json({ error: 'Sign in again to sync your data.' });
  try {
    if (req.method === 'GET') {
      const row = await read(userId);
      return res.json({ state: row?.app_state || null, revision: row?.updated_at || null });
    }
    if (req.method !== 'POST') return res.status(405).end();
    const { base, local } = req.body || {};
    if (!local || typeof local !== 'object' || Array.isArray(local) ||
        (base !== null && (typeof base !== 'object' || Array.isArray(base)))) {
      return res.status(400).json({ error: 'Invalid sync data.' });
    }
    for (let attempt = 0; attempt < 5; attempt++) {
      const row = await read(userId);
      const state = mergeUserState(base, local, row?.app_state || null);
      // Widget credentials are managed by the widget endpoint. A stale device
      // must never restore a revoked credential while syncing its app state.
      if (row?.app_state?.widgetAccess) state.widgetAccess = row.app_state.widgetAccess;
      else delete state.widgetAccess;
      const finance = { bankAccounts: state.bankAccounts || [], budgetBuckets: state.budgetBuckets || [] };
      const revision = new Date().toISOString();
      if (!row) {
        try {
          const inserted = await database('user_data', {
            method: 'POST', headers: { Prefer: 'return=representation' },
            body: JSON.stringify({ user_id: userId, app_state: state, finance_state: finance, updated_at: revision })
          });
          return res.json({ state, revision: inserted[0].updated_at });
        } catch (error) {
          if (!/Database request failed \(409\)/.test(error.message)) throw error;
          continue;
        }
      }
      const updated = await database(`user_data?user_id=eq.${userId}&updated_at=eq.${encodeURIComponent(row.updated_at)}&select=updated_at`, {
        method: 'PATCH', headers: { Prefer: 'return=representation' },
        body: JSON.stringify({ app_state: state, finance_state: finance, updated_at: revision })
      });
      if (updated.length) return res.json({ state, revision: updated[0].updated_at });
    }
    return res.status(409).json({ error: 'Another device is syncing. Please try again.' });
  } catch (error) {
    console.error('State sync failed', error);
    return res.status(503).json({ error: 'Sync is temporarily unavailable. Your changes remain on this device.' });
  }
}
