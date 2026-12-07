// Change detection, not authentication or evidence that a strategy works.
const useLegacySerialization = Symbol();
// V8 exposes the standard Annex B lookup without creating descriptor objects.
const lookupGetter = Object.prototype.__lookupGetter__;
const arrayMap = Array.prototype.map;
const arraySpecies = Object.getOwnPropertyDescriptor(Array, Symbol.species)?.get;
const keyEscapes = /[\u0000-\u001f"\\\ud800-\udfff]/;

// Executable hooks can inspect the canonical copy or return arbitrary values.
// Preserve native JSON.stringify behavior for those inputs and unusual arrays.
function canonicalCopy(value) {
  if (Array.isArray(value)) return value.map(canonicalCopy);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort()
      .filter(key => value[key] !== undefined).map(key => [key, canonicalCopy(value[key])]));
  }
  return value;
}

export function canonicalKeys(value) {
  const keys = Object.keys(value).sort();
  // JSON.stringify enumerates the copy's array-index keys in numeric order.
  let indices;
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    const first = key.charCodeAt(0);
    if (first > 57) break;
    if (first < 48 || key.length > 10) continue;
    const index = key >>> 0;
    if (index === 0xffffffff || String(index) !== key) continue;
    (indices ??= []).push(index);
    keys[i] = null;
  }
  if (!indices) return keys;
  return indices.sort((a, b) => a - b).map(String).concat(keys.filter(key => key !== null));
}

function writeCanonical(value, write) {
  if (value === null) {
    write('null');
    return;
  }
  const type = typeof value;
  if (type !== 'object') {
    if (type === 'string') {
      if (keyEscapes.test(value)) write(JSON.stringify(value));
      else {
        write('"');
        write(value);
        write('"');
      }
    } else if (type === 'number') write(Number.isFinite(value) ? String(value) : 'null');
    else if (type === 'boolean') write(value ? 'true' : 'false');
    else throw useLegacySerialization;
    return;
  }
  if (Array.isArray(value)) {
    if (Object.getPrototypeOf(value) !== Array.prototype || Object.hasOwn(value, 'map') ||
        Object.hasOwn(value, 'constructor')) throw useLegacySerialization;
    const length = value.length;
    write('[');
    for (let i = 0; i < length; i++) {
      if (lookupGetter.call(value, i)) throw useLegacySerialization;
      if (i > 0) write(',');
      const item = value[i];
      if (item === undefined || typeof item === 'symbol') write('null');
      else writeCanonical(item, write);
    }
    write(']');
    return;
  }
  write('{');
  let hasProperty = false;
  const keys = canonicalKeys(value);
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    if (lookupGetter.call(value, key)) throw useLegacySerialization;
    const child = value[key];
    if (child === undefined || typeof child === 'symbol') continue;
    if (hasProperty) write(',');
    hasProperty = true;
    if (keyEscapes.test(key)) {
      write(JSON.stringify(key));
      write(':');
    } else {
      write('"');
      write(key);
      write('":');
    }
    writeCanonical(child, write);
  }
  write('}');
}

function canStreamCanonical() {
  return !('toJSON' in Array.prototype) && Array.prototype.map === arrayMap &&
    Array.prototype.constructor === Array && Object.getOwnPropertyDescriptor(Array, Symbol.species)?.get === arraySpecies;
}

export function canonicalJSON(value) {
  const input = value ?? null;
  if (canStreamCanonical()) {
    if (typeof input === 'symbol') return undefined;
    try {
      let json = '';
      writeCanonical(input, token => { json += token; });
      return json;
    } catch (error) {
      if (error !== useLegacySerialization) throw error;
    }
  }
  return JSON.stringify(canonicalCopy(input));
}

export function fingerprint(value) {
  const offsetHi = 0xcbf29ce4 | 0;
  const offsetLo = 0x84222325 | 0;
  let hi = offsetHi;
  let lo = offsetLo;
  const writeCode = code => {
    const l = lo ^ code;
    const carry = (((l >>> 16) * 0x1b3) + ((((l & 0xffff) * 0x1b3) >>> 16))) >>> 16;
    hi = (Math.imul(hi, 0x1b3) + (l << 8) + carry) | 0;
    lo = Math.imul(l, 0x1b3);
  };
  const write = token => {
    let high = hi;
    let low = lo;
    // String tokens keep surrogate pairs together. Hash their first unit only.
    for (let i = 0; i < token.length; i++) {
      const code = token.charCodeAt(i);
      if (code >= 0xd800 && code <= 0xdbff) {
        const next = token.charCodeAt(i + 1);
        if (next >= 0xdc00 && next <= 0xdfff) i++;
      }
      low ^= code;
      // Pure 31-bit SMI carry of unsigned (low >>> 0) * 0x1b3 >> 32.
      const carry = (((low >>> 16) * 0x1b3) + ((((low & 0xffff) * 0x1b3) >>> 16))) >>> 16;
      high = (Math.imul(high, 0x1b3) + (low << 8) + carry) | 0;
      low = Math.imul(low, 0x1b3);
    }
    hi = high;
    lo = low;
  };
  const writeQuoted = (str, trailingColon) => {
    const savedHi = hi;
    const savedLo = lo;
    let high = hi;
    let low = lo ^ 34;
    let carry = (((low >>> 16) * 0x1b3) + ((((low & 0xffff) * 0x1b3) >>> 16))) >>> 16;
    high = (Math.imul(high, 0x1b3) + (low << 8) + carry) | 0;
    low = Math.imul(low, 0x1b3);
    for (let i = 0; i < str.length; i++) {
      const code = str.charCodeAt(i);
      if (code < 0x20 || code === 34 || code === 92 || (code >= 0xd800 && code <= 0xdfff)) {
        hi = savedHi;
        lo = savedLo;
        write(JSON.stringify(str));
        if (trailingColon) writeCode(58);
        return;
      }
      low ^= code;
      carry = (((low >>> 16) * 0x1b3) + ((((low & 0xffff) * 0x1b3) >>> 16))) >>> 16;
      high = (Math.imul(high, 0x1b3) + (low << 8) + carry) | 0;
      low = Math.imul(low, 0x1b3);
    }
    low ^= 34;
    carry = (((low >>> 16) * 0x1b3) + ((((low & 0xffff) * 0x1b3) >>> 16))) >>> 16;
    high = (Math.imul(high, 0x1b3) + (low << 8) + carry) | 0;
    low = Math.imul(low, 0x1b3);
    if (trailingColon) {
      low ^= 58;
      carry = (((low >>> 16) * 0x1b3) + ((((low & 0xffff) * 0x1b3) >>> 16))) >>> 16;
      high = (Math.imul(high, 0x1b3) + (low << 8) + carry) | 0;
      low = Math.imul(low, 0x1b3);
    }
    hi = high;
    lo = low;
  };
  function streamHash(current) {
    if (current === null) {
      write('null');
      return;
    }
    const type = typeof current;
    if (type !== 'object') {
      if (type === 'string') writeQuoted(current, false);
      else if (type === 'number') write(Number.isFinite(current) ? String(current) : 'null');
      else if (type === 'boolean') write(current ? 'true' : 'false');
      else throw useLegacySerialization;
      return;
    }
    if (Array.isArray(current)) {
      if (Object.getPrototypeOf(current) !== Array.prototype || Object.hasOwn(current, 'map') ||
          Object.hasOwn(current, 'constructor')) throw useLegacySerialization;
      const length = current.length;
      writeCode(91);
      for (let i = 0; i < length; i++) {
        if (lookupGetter.call(current, i)) throw useLegacySerialization;
        if (i > 0) writeCode(44);
        const item = current[i];
        if (item === undefined || typeof item === 'symbol') write('null');
        else streamHash(item);
      }
      writeCode(93);
      return;
    }
    writeCode(123);
    let hasProperty = false;
    const keys = canonicalKeys(current);
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      if (lookupGetter.call(current, key)) throw useLegacySerialization;
      const child = current[key];
      if (child === undefined || typeof child === 'symbol') continue;
      if (hasProperty) writeCode(44);
      hasProperty = true;
      writeQuoted(key, true);
      streamHash(child);
    }
    writeCode(125);
  }
  const input = value ?? null;
  let streamed = false;
  if (canStreamCanonical() && typeof input !== 'symbol') {
    try {
      streamHash(input);
      streamed = true;
    } catch (error) {
      if (error !== useLegacySerialization) throw error;
    }
  }
  if (!streamed) {
    const json = JSON.stringify(canonicalCopy(input));
    if (json === undefined) throw TypeError('canonicalJSON is not a function or its return value is not iterable');
    hi = offsetHi;
    lo = offsetLo;
    write(json);
  }
  return (hi >>> 0).toString(16).padStart(8, '0') + (lo >>> 0).toString(16).padStart(8, '0');
}

// A caller-owned WeakMap can reuse an expensive calculation over plain game
// data. Compare every observed value, including edits inside existing arrays.
// Hooks, sparse arrays and custom objects use the caller's original calculation.
const uncacheable = Symbol();
function ordinaryDataArray(value) {
  return Array.isArray(value) && Object.getPrototypeOf(value) === Array.prototype &&
    Reflect.ownKeys(value).length === value.length + 1;
}
// JSON consumes array indices in order. Only the serialization hooks and
// canonicalCopy's map/species behavior make other array properties relevant.
function jsonDataArray(value) {
  return Array.isArray(value) && Object.getPrototypeOf(value) === Array.prototype &&
    !Object.hasOwn(value, 'toJSON') && !Object.hasOwn(value, 'map') && !Object.hasOwn(value, 'constructor');
}
function captureData(value, depth, arrayCheck) {
  if (value === null || typeof value !== 'object') {
    return typeof value === 'function' || typeof value === 'symbol' || typeof value === 'bigint' ? uncacheable : value;
  }
  if (depth > 64) return uncacheable;
  const array = Array.isArray(value);
  if (array ? !arrayCheck(value) : Object.getPrototypeOf(value) !== Object.prototype || Object.hasOwn(value, 'toJSON')) return uncacheable;
  const keys = array ? null : Object.keys(value);
  const length = array ? value.length : keys.length;
  const parts = new Array(length);
  let scalarArray = array;
  for (let i = 0; i < length; i++) {
    const key = array ? i : keys[i];
    if ((array && !Object.hasOwn(value, key)) || lookupGetter.call(value, key)) return uncacheable;
    const part = captureData(value[key], depth + 1, arrayCheck);
    if (part === uncacheable) return uncacheable;
    parts[i] = part;
    if (part !== null && typeof part === 'object') scalarArray = false;
  }
  return {keys, parts, scalarArray};
}
function sameData(value, snapshot, arrayCheck) {
  if (snapshot === null || typeof snapshot !== 'object') return Object.is(value, snapshot);
  const {keys, parts} = snapshot;
  if (keys === null) {
    if (!arrayCheck(value) || value.length !== parts.length) return false;
    for (let i = 0; i < parts.length; i++) {
      const prior = parts[i];
      if (!Object.hasOwn(value, i) || lookupGetter.call(value, i)) return false;
      if (snapshot.scalarArray ? !Object.is(value[i], prior) : !sameData(value[i], prior, arrayCheck)) return false;
    }
  } else {
    if (value === null || typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype || Object.hasOwn(value, 'toJSON')) return false;
    const current = Object.keys(value);
    if (current.length !== keys.length) return false;
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      if (current[i] !== key || lookupGetter.call(value, key) || !sameData(value[key], parts[i], arrayCheck)) return false;
    }
  }
  return true;
}
function reuseData(cache, owner, data, calculate, uncacheableResult, arrayCheck) {
  if (!owner || typeof owner !== 'object' || 'toJSON' in Array.prototype || Array.prototype.map !== arrayMap ||
      Array.prototype.constructor !== Array || Object.getOwnPropertyDescriptor(Array, Symbol.species)?.get !== arraySpecies) return uncacheableResult();
  const saved = cache.get(owner);
  if (saved && sameData(data, saved.snapshot, arrayCheck)) return saved.result;
  const snapshot = captureData(data, 0, arrayCheck);
  if (snapshot === uncacheable) return uncacheableResult();
  const result = calculate();
  cache.set(owner, {snapshot, result});
  return result;
}
export function reuseUnchangedData(cache, owner, data, calculate, uncacheableResult = calculate) {
  return reuseData(cache, owner, data, calculate, uncacheableResult, ordinaryDataArray);
}
export function reuseUnchangedJSON(cache, owner, data, calculate) {
  return reuseData(cache, owner, data, calculate, calculate, jsonDataArray);
}
