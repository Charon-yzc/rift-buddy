const {isDeepStrictEqual} = require('node:util');

function mergeSavedFields(current, previous, next, message) {
  const merged = {...current};
  for (const field of new Set([...Object.keys(previous), ...Object.keys(next)])) {
    if (isDeepStrictEqual(next[field], previous[field])) continue;
    if (!isDeepStrictEqual(current[field], previous[field]) && !isDeepStrictEqual(current[field], next[field])) {
      throw Error(message);
    }
    if (next[field] === undefined) delete merged[field];
    else merged[field] = next[field];
  }
  return merged;
}

function mergeSavedPreparations(before, next, current, {preparationIdentity, validatePreparation, PREPARATION_LIMIT}) {
  const firstById = values => {
    const index = new Map();
    for (const value of values) {
      const identity = preparationIdentity(value);
      if (!index.has(identity)) index.set(identity, value);
    }
    return index;
  };
  const beforeById = firstById(before);
  const nextById = firstById(next);
  const currentById = new Map();
  const positionsById = new Map();
  const entries = new Map();
  let position = 0;
  let modified = false;
  for (const value of current) {
    const identity = preparationIdentity(value);
    if (!currentById.has(identity)) currentById.set(identity, value);
    if (!positionsById.has(identity)) positionsById.set(identity, []);
    positionsById.get(identity).push(position);
    entries.set(position++, value);
  }
  // Advance one cursor across the original entries and appended changes.
  const oldest = entries.keys();
  const message = '这位英雄的配置同时发生变化，请刷新后重新保存';
  const same = isDeepStrictEqual;
  for (const identity of new Set([...beforeById.keys(), ...nextById.keys()])) {
    const previous = beforeById.get(identity);
    const changed = nextById.get(identity);
    if (same(previous, changed)) continue;
    const accepted = currentById.get(identity);
    if ((!changed || !accepted) && !same(accepted, previous) && !same(accepted, changed)) {
      throw Error(message);
    }
    const value = changed && validatePreparation(accepted ? mergeSavedFields(accepted, previous || {}, changed, message) : changed);
    const key = value ? preparationIdentity(value) : identity;
    for (const index of positionsById.get(key) || []) entries.delete(index);
    positionsById.delete(key);
    if (value) {
      positionsById.set(key, [position]);
      entries.set(position++, value);
      while (entries.size > PREPARATION_LIMIT) entries.delete(oldest.next().value);
    }
    modified = true;
  }
  return modified ? [...entries.values()] : current;
}

module.exports = {mergeSavedFields, mergeSavedPreparations};
