import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeUserState } from '../api/_state-merge.js';

test('recovers different records from two devices without changing existing balances', () => {
  const remote = {
    weightLogs: [{ id: 1, weight: 234 }],
    expenseLogs: [{ id: 10, backupId: 'remote-expense', amount: 12 }],
    budgetBuckets: [{ id: 'fun', currentAmount: 100 }]
  };
  const local = {
    weightLogs: [{ id: 2, weight: 233.9 }],
    expenseLogs: [{ id: 11, backupId: 'local-expense', amount: 8 }],
    budgetBuckets: [{ id: 'fun', currentAmount: 100 }]
  };
  const merged = mergeUserState(null, local, remote);
  assert.deepEqual(merged.weightLogs.map(log => log.id), [1, 2]);
  assert.deepEqual(merged.expenseLogs.map(log => log.backupId), ['local-expense', 'remote-expense']);
  assert.equal(merged.budgetBuckets[0].currentAmount, 100);
});

test('concurrent additions combine and a later deletion removes only its record', () => {
  const base = {
    expenseLogs: [{ id: 1, backupId: 'old', amount: 4 }],
    budgetBuckets: [{ id: 'fun', currentAmount: 100 }],
    xp: 10
  };
  const desktop = {
    expenseLogs: [{ id: 2, backupId: 'desktop', amount: 10 }, ...base.expenseLogs],
    budgetBuckets: [{ id: 'fun', currentAmount: 90 }],
    xp: 20
  };
  const phone = {
    expenseLogs: [{ id: 3, backupId: 'phone', amount: 5 }, ...base.expenseLogs],
    budgetBuckets: [{ id: 'fun', currentAmount: 95 }],
    xp: 25
  };
  const merged = mergeUserState(base, phone, desktop);
  assert.deepEqual(merged.expenseLogs.map(log => log.backupId), ['phone', 'desktop', 'old']);
  assert.equal(merged.budgetBuckets[0].currentAmount, 85);
  assert.equal(merged.xp, 35);
  const removed = mergeUserState(merged, { ...merged, expenseLogs: merged.expenseLogs.filter(log => log.backupId !== 'desktop') }, merged);
  assert.deepEqual(removed.expenseLogs.map(log => log.backupId), ['phone', 'old']);
});

test('unchanged local fields accept newer remote settings and to-do edits', () => {
  const base = { waterGoal: 64, todos: [{ id: 1, text: 'Laundry', completed: false }] };
  const remote = { waterGoal: 80, todos: [{ id: 1, text: 'Laundry', completed: true }] };
  assert.deepEqual(mergeUserState(base, base, remote), remote);
});

test('recovery deduplicates legacy transactions that received different backup IDs', () => {
  const local = { expenseLogs: [{ id: 123, backupId: 'from-phone', amount: 12 }] };
  const remote = { expenseLogs: [{ id: 123, backupId: 'from-desktop', amount: 12 }] };
  assert.equal(mergeUserState(null, local, remote).expenseLogs.length, 1);
});

test('recovery keeps local-only logs and honors existing deletion records', () => {
  const local = {
    sleepLogs: [{ id: 123, hours: 8 }],
    expenseLogs: [{ id: 1, backupId: 'deleted', amount: 7 }],
    foodLogs: [{ id: 2, backupId: 'deleted-meal', cals: 500 }]
  };
  const remote = {
    financeBackupDeletions: [{ backupId: 'deleted', type: 'expense' }],
    mealBackupDeletions: [{ backupId: 'deleted-meal' }]
  };
  const merged = mergeUserState(null, local, remote);
  assert.deepEqual(merged.sleepLogs, local.sleepLogs);
  assert.deepEqual(merged.expenseLogs, []);
  assert.deepEqual(merged.foodLogs, []);
});

test('merges other record collections and repeated bank uses independently', () => {
  const base = {
    sleepLogs: [], foodLogs: [], todos: [],
    banks: { food: [{ id: 'breakfast', name: 'Eggs', useCount: 1 }] }
  };
  const local = {
    sleepLogs: [{ id: 10, hours: 8 }], foodLogs: [], todos: [{ id: 20, text: 'Laundry' }],
    banks: { food: [{ id: 'breakfast', name: 'Eggs', useCount: 2 }] }
  };
  const remote = {
    sleepLogs: [], foodLogs: [{ id: 30, name: 'Dinner' }], todos: [],
    banks: { food: [{ id: 'breakfast', name: 'Eggs', useCount: 2 }] }
  };
  const merged = mergeUserState(base, local, remote);
  assert.equal(merged.sleepLogs[0].hours, 8);
  assert.equal(merged.foodLogs[0].name, 'Dinner');
  assert.equal(merged.todos[0].text, 'Laundry');
  assert.equal(merged.banks.food[0].useCount, 3);
});

test('a water reset on one device cannot create negative daily intake', () => {
  const base = { lastWaterDate: '12/12/2026', todayWater: 40 };
  const phone = { lastWaterDate: '12/12/2026', todayWater: 0 };
  const desktop = { lastWaterDate: '12/12/2026', todayWater: 16 };
  assert.equal(mergeUserState(base, phone, desktop).todayWater, 0);
});

test('water from the previous day is excluded after a midnight reset', () => {
  const base = { lastWaterDate: '12/11/2026', todayWater: 64 };
  const today = { lastWaterDate: '12/12/2026', todayWater: 8 };
  assert.equal(mergeUserState(base, today, base).todayWater, 8);
  assert.equal(mergeUserState(base, base, today).todayWater, 8);
  assert.equal(mergeUserState(base, today, { lastWaterDate: '12/12/2026', todayWater: 16 }).todayWater, 24);
});

test('repairs an existing negative water total on recovery and subsequent sync', () => {
  const broken = { lastWaterDate: '12/12/2026', todayWater: -24 };
  assert.equal(mergeUserState(null, broken, broken).todayWater, 0);
  assert.equal(mergeUserState(broken, broken, broken).todayWater, 0);
});
