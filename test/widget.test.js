import test from 'node:test';
import assert from 'node:assert/strict';
import handler from '../api/widget.js';

test('widget connection reads a limited snapshot and can be revoked', async () => {
  const userId = '11111111-1111-4111-8111-111111111111';
  const row = {
    updated_at: '2026-12-14T12:00:00.000Z',
    finance_state: { budgetBuckets: [{ name: 'Groceries', currentAmount: 150.25 }] },
    app_state: {
      lastActiveDate: '12/14/2026', dailyHeartFill: 70, streak: 4,
      foodLogs: [{ cals: 450 }], macroGoals: { cals: 2100 },
      todayWater: 16, waterGoal: 64,
      todos: [{ completed: false }, { completed: true }],
      longTermGoals: [{ text: 'Walk every day', completed: false }],
      weightLogs: [{ weight: 237 }, { weight: 235.7 }],
      weightTarget: 215, weightGoalStart: 237,
      budgetBuckets: [{ name: 'Old balance', currentAmount: 125 }],
      expenseLogs: [{ amount: 100, description: 'Private transaction' }]
    }
  };
  const originalFetch = global.fetch;
  const previousEnv = Object.fromEntries(['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY'].map(key => [key, process.env[key]]));
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_ANON_KEY = 'anon';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service';
  global.fetch = async (url, options) => {
    if (url.endsWith('/auth/v1/user')) return Response.json({ id: userId });
    if (options?.method === 'PATCH') {
      row.app_state = JSON.parse(options.body).app_state;
      row.updated_at = JSON.parse(options.body).updated_at;
      return Response.json([{ updated_at: row.updated_at }]);
    }
    return Response.json([row]);
  };
  const invoke = async (method, headers = {}) => {
    const result = { status: 200, headers: {} };
    const res = {
      setHeader: (key, value) => { result.headers[key] = value; },
      status: code => { result.status = code; return res; },
      json: body => { result.body = body; return res; },
      end: () => res
    };
    await handler({ method, headers }, res);
    return result;
  };
  try {
    const created = await invoke('POST', { authorization: 'Bearer session' });
    assert.equal(created.status, 200);
    assert.match(created.body.token, /^wh1\./);
    assert.equal(row.app_state.widgetAccess.hash === created.body.token, false);

    const snapshot = await invoke('GET', { 'x-widget-token': created.body.token });
    assert.equal(snapshot.status, 200);
    assert.equal(snapshot.body.calories.consumed, 450);
    assert.equal(snapshot.body.tasks.remaining, 1);
    assert.deepEqual(snapshot.body.goals, ['Walk every day']);
    assert.deepEqual(snapshot.body.buckets, [{ name: 'Groceries', balance: 150.25, investment: false }]);
    assert.equal(snapshot.body.weight.current, 235.7);
    assert.equal(snapshot.body.weight.target, 215);
    assert.equal(snapshot.body.tasks.items.length, 1);
    assert.equal(JSON.stringify(snapshot.body).includes('Private transaction'), false);
    assert.match(snapshot.headers['Cache-Control'], /no-store/);

    const removed = await invoke('DELETE', { authorization: 'Bearer session' });
    assert.equal(removed.status, 200);
    assert.equal((await invoke('GET', { 'x-widget-token': created.body.token })).status, 401);
  } finally {
    global.fetch = originalFetch;
    for (const [key, value] of Object.entries(previousEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
