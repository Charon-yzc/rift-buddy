export function parsePatch(value) {
  if (typeof value !== 'string' || !/^\d{1,2}\.\d{1,2}$/.test(value)) return null;
  return value.split('.').map(Number);
}

export function isValidPatch(value) {
  return parsePatch(value) !== null;
}

export function comparePatch(a, b) {
  const left = parsePatch(a);
  const right = parsePatch(b);
  if (!left || !right) return null;
  return left[0] - right[0] || left[1] - right[1];
}

export function isAtLeastPatch(patch, baseline) {
  const order = comparePatch(patch, baseline);
  return order !== null && order >= 0;
}

export function isSeason2026CritPatch(patch) {
  return isAtLeastPatch(patch, '16.1');
}

export function evaluatePatchCompatibility({patch, reviewedPatch, structuralOk = true} = {}) {
  if (!isValidPatch(patch)) {
    return {usable: false, reviewed: false, reviewStale: false, reviewLabel: '资料版本无效'};
  }

  const order = comparePatch(patch, reviewedPatch);
  const usable = order !== null && order >= 0 && Boolean(structuralOk);
  const reviewed = patch === reviewedPatch;
  let reviewLabel = `当前 ${patch} 待复核`;
  if (reviewed) reviewLabel = '已按当前版本复核';
  else if (usable) reviewLabel = `沿用 ${reviewedPatch} 机制参考（当前 ${patch} 待复核）`;
  else if (order !== null) reviewLabel = `机制复核版本 ${reviewedPatch}（当前 ${patch} 待复核）`;
  return {usable, reviewed, reviewStale: !reviewed, reviewLabel};
}
