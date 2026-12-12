const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);
const identity = item => item && typeof item === 'object' ? String(item.id ?? item.backupId ?? '') : '';
const additive = new Set(['xp', 'todayWater', 'dailyHeartFill', 'balance', 'currentAmount', 'useCount']);

function mergeWater(base, local, remote, merged) {
  if (!('todayWater' in merged)) return merged;
  const day = merged.lastWaterDate;
  if (local?.lastWaterDate !== remote?.lastWaterDate && day) {
    const source = local?.lastWaterDate === day ? local : remote;
    merged.todayWater = source?.todayWater;
  } else if (base && day && base.lastWaterDate !== day && local?.lastWaterDate === day && remote?.lastWaterDate === day) {
    merged.todayWater = Number(local.todayWater || 0) + Number(remote.todayWater || 0);
  }
  merged.todayWater = Number.isFinite(merged.todayWater) ? Math.max(0, merged.todayWater) : 0;
  return merged;
}

function mergeArray(base, local, remote, path) {
  const items = [...base, ...local, ...remote];
  if (items.every(item => identity(item))) {
    const original = new Map(base.map(item => [identity(item), item]));
    const changed = new Map(local.map(item => [identity(item), item]));
    const current = new Map(remote.map(item => [identity(item), item]));
    const result = new Map(current);
    for (const [id, item] of original) {
      if (!changed.has(id)) result.delete(id);
      else if (!current.has(id) && same(item, changed.get(id))) result.delete(id);
    }
    for (const [id, item] of changed) {
      if (!original.has(id) && !current.has(id)) result.set(id, item);
      else if (current.has(id)) result.set(id, mergeValue(original.get(id), item, current.get(id), path));
      else if (original.has(id) && !same(item, original.get(id))) result.set(id, item);
    }
    const values = [...result.values()];
    if (path === 'weightLogs') values.sort((a, b) => Number(a.id) - Number(b.id));
    else if (['incomeLogs', 'expenseLogs', 'sleepLogs', 'foodLogs', 'workouts', 'screenTime'].includes(path)) {
      values.sort((a, b) => Number(b.id) - Number(a.id));
    }
    return values;
  }
  if (items.every(item => typeof item !== 'object' || item === null)) {
    const removed = new Set(base.filter(item => !local.includes(item)));
    return [...new Set([...remote.filter(item => !removed.has(item)), ...local.filter(item => !base.includes(item))])];
  }
  return same(local, base) ? remote : local;
}

export function mergeValue(base, local, remote, path = '') {
  if (same(local, base)) return remote;
  if (base === undefined && local === undefined) return remote;
  if (local === undefined) return undefined;
  if (remote === undefined) return local;
  if (Array.isArray(local) && Array.isArray(remote)) {
    return mergeArray(Array.isArray(base) ? base : [], local, remote, path);
  }
  if (local && remote && typeof local === 'object' && typeof remote === 'object') {
    const result = { ...remote };
    for (const key of new Set([...Object.keys(base || {}), ...Object.keys(local)])) {
      const merged = mergeValue(base?.[key], local[key], remote[key], key);
      if (merged === undefined) delete result[key];
      else result[key] = merged;
    }
    return result;
  }
  if (base === undefined) return remote;
  if (additive.has(path) && typeof base === 'number' && typeof local === 'number' && typeof remote === 'number') {
    const next = remote + local - base;
    return path === 'dailyHeartFill' ? Math.max(0, Math.min(100, next)) : path === 'todayWater' ? Math.max(0, next) : next;
  }
  return local;
}

export function mergeUserState(base, local, remote) {
  if (!remote) return mergeWater(base, local, remote, { ...local });
  if (!local) return mergeWater(base, local, remote, { ...remote });
  if (!base) {
    const recovered = { ...remote };
    for (const key of Object.keys(local)) {
      if (key !== 'bankAccounts' && key !== 'budgetBuckets' && Array.isArray(local[key])) {
        recovered[key] = mergeArray([], local[key], Array.isArray(remote[key]) ? remote[key] : [], key);
      } else if (!(key in remote)) {
        recovered[key] = local[key];
      }
    }
    for (const key of ['foodHistory', 'customLogs', 'banks']) {
      if (local[key] && remote[key]) {
        recovered[key] = { ...remote[key] };
        for (const [group, logs] of Object.entries(local[key])) {
          if (Array.isArray(logs)) {
            recovered[key][group] = mergeArray([], logs, remote[key][group] || [], key === 'foodHistory' ? 'foodLogs' : group);
          }
        }
      }
    }
    const deletedFinanceIds = new Set((recovered.financeBackupDeletions || []).map(item => item.backupId));
    const deletedMealIds = new Set((recovered.mealBackupDeletions || []).map(item => item.backupId));
    for (const key of ['incomeLogs', 'expenseLogs']) {
      recovered[key] = (recovered[key] || []).filter(item => !deletedFinanceIds.has(item.backupId));
    }
    recovered.foodLogs = (recovered.foodLogs || []).filter(item => !deletedMealIds.has(item.backupId));
    for (const day of Object.keys(recovered.foodHistory || {})) {
      recovered.foodHistory[day] = recovered.foodHistory[day].filter(item => !deletedMealIds.has(item.backupId));
    }
    return mergeWater(base, local, remote, recovered);
  }
  return mergeWater(base, local, remote, mergeValue(base, local, remote));
}
