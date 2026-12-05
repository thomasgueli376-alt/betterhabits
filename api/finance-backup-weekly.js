import { database, newLease } from './_finance-backup.js';
import { syncFinancialBackup } from './_finance-sync.js';
import { syncMealBackup } from './_meal-sync.js';

export const config = { maxDuration: 60 };

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET' || !process.env.CRON_SECRET ||
      req.headers.authorization !== `Bearer ${process.env.CRON_SECRET}`) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  try {
    const [users, mealUsers] = await Promise.all([
      database('financial_backups?weekly_enabled=eq.true&select=user_id'),
      database('meal_backups?weekly_enabled=eq.true&select=user_id')
    ]);
    let completed = 0;
    let failed = 0;
    for (const user of users) {
      try { await syncFinancialBackup(user.user_id, newLease()); completed++; }
      catch { failed++; }
    }
    for (const user of mealUsers) {
      try { await syncMealBackup(user.user_id); completed++; }
      catch { failed++; }
    }
    return res.json({ completed, failed });
  } catch {
    return res.status(500).json({ error: 'Weekly backup failed' });
  }
}
