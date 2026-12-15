import { randomBytes, timingSafeEqual } from 'node:crypto';
import { authenticate, database, sha256 } from './_finance-backup.js';

const noStore = { 'Cache-Control': 'private, no-store, max-age=0' };

function summary(state, updatedAt) {
  const meals = Array.isArray(state.foodLogs) ? state.foodLogs : [];
  const tasks = Array.isArray(state.todos) ? state.todos : [];
  const goals = Array.isArray(state.longTermGoals) ? state.longTermGoals : [];
  const calories = meals.reduce((sum, meal) => sum + (Number(meal.cals) || 0), 0);
  const calorieGoal = Number(state.macroGoals?.cals) || 2000;
  const waterGoal = Number(state.waterGoal) || 64;
  const weights = Array.isArray(state.weightLogs) ? state.weightLogs : [];
  const weight = weights.at(-1);
  const activeTasks = tasks.filter(task => !task.completed || task.isRecurring);
  return {
    day: state.lastActiveDate || null,
    updatedAt,
    heart: Math.max(0, Math.min(100, Number(state.dailyHeartFill) || 0)),
    streak: Math.max(0, Number(state.streak) || 0),
    level: Math.max(1, Number(state.level) || 1),
    calories: { consumed: calories, goal: calorieGoal },
    water: { ounces: Math.max(0, Number(state.todayWater) || 0), goal: waterGoal },
    tasks: {
      remaining: tasks.filter(task => !task.completed).length,
      items: activeTasks.map(task => ({
        id: task.id,
        text: String(task.text || '').slice(0, 120),
        completed: Boolean(task.completed),
        isRecurring: Boolean(task.isRecurring),
        recurrence: task.recurrence || null,
        resetDay: task.resetDay ?? null,
        completedAt: task.completedAt || null,
        completedDate: task.completedDate || null
      }))
    },
    goals: goals.filter(goal => !goal.completed).slice(0, 2).map(goal => String(goal.text || '').slice(0, 80)),
    weight: {
      current: weight && Number(weight.weight || weight.value) || null,
      target: Number(state.weightTarget) || null,
      start: Number(state.weightGoalStart) || null,
      direction: state.weightGoalType === 'gain' ? 'gain' : 'loss',
      previous: weights.length > 1 ? Number(weights.at(-2).weight) || null : null
    },
    buckets: (Array.isArray(state.budgetBuckets) ? state.budgetBuckets : []).map(bucket => ({
      name: String(bucket.name || '').slice(0, 60),
      balance: Number(bucket.currentAmount) || 0,
      investment: Boolean(bucket.isInvestment)
    }))
  };
}

async function updateCredential(userId, hash) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const rows = await database(`user_data?user_id=eq.${userId}&select=app_state,updated_at`);
    const row = rows[0];
    if (!row) return false;
    const appState = { ...(row.app_state || {}) };
    if (hash) appState.widgetAccess = { hash, createdAt: new Date().toISOString() };
    else delete appState.widgetAccess;
    const revision = new Date().toISOString();
    const updated = await database(`user_data?user_id=eq.${userId}&updated_at=eq.${encodeURIComponent(row.updated_at)}&select=updated_at`, {
      method: 'PATCH',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({ app_state: appState, updated_at: revision })
    });
    if (updated.length) return true;
  }
  return false;
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', noStore['Cache-Control']);
  try {
    if (req.method === 'GET' && req.headers['x-widget-token']) {
      const token = req.headers['x-widget-token'];
      const match = /^wh1\.([0-9a-f-]{36})\.([A-Za-z0-9_-]{43})$/i.exec(token);
      if (!match) return res.status(401).json({ error: 'Widget connection is invalid.' });
      const rows = await database(`user_data?user_id=eq.${match[1]}&select=app_state,finance_state,updated_at`);
      const row = rows[0];
      const stored = row?.app_state?.widgetAccess?.hash;
      const candidate = Buffer.from(sha256(token));
      if (!stored || candidate.length !== Buffer.byteLength(stored) ||
          !timingSafeEqual(candidate, Buffer.from(stored))) {
        return res.status(401).json({ error: 'Widget connection expired. Reconnect in Settings.' });
      }
      const state = row.finance_state ? {
        ...row.app_state,
        budgetBuckets: row.finance_state.budgetBuckets || row.app_state.budgetBuckets
      } : row.app_state;
      return res.json(summary(state, row.updated_at));
    }

    const userId = await authenticate(req);
    if (!userId) return res.status(401).json({ error: 'Sign in to manage your widget.' });
    if (req.method === 'GET') {
      const rows = await database(`user_data?user_id=eq.${userId}&select=app_state`);
      return res.json({ connected: Boolean(rows[0]?.app_state?.widgetAccess?.hash) });
    }
    if (req.method !== 'POST' && req.method !== 'DELETE') return res.status(405).end();
    const token = req.method === 'POST' ? `wh1.${userId}.${randomBytes(32).toString('base64url')}` : null;
    if (!await updateCredential(userId, token && sha256(token))) {
      return res.status(409).json({ error: 'Could not update widget connection. Sync the app and try again.' });
    }
    return res.json(req.method === 'POST' ? { token } : { connected: false });
  } catch (error) {
    console.error('Widget request failed', error);
    return res.status(503).json({ error: 'Widget is temporarily unavailable.' });
  }
}
