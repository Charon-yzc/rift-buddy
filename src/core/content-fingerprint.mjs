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
  const keys = Object.keys(value);
  const len = keys.length;
  if (len <= 1) return keys;
  if (len <= 16) {
    for (let i = 1; i < len; i++) {
      const cur = keys[i];
      let j = i - 1;
      if (keys[j] > cur) {
        do {
          keys[j + 1] = keys[j];
          j--;
        } while (j >= 0 && keys[j] > cur);
        keys[j + 1] = cur;
      }
    }
  } else {
    keys.sort();
  }
  if (keys[0].charCodeAt(0) > 57) return keys;
  // JSON.stringify enumerates the copy's array-index keys in numeric order.
  let indices;
  for (let i = 0; i < len; i++) {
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
  indices.sort((a, b) => a - b);
  const out = new Array(len);
  let pos = 0;
  for (let i = 0; i < indices.length; i++) out[pos++] = String(indices[i]);
  for (let i = 0; i < len; i++) {
    const key = keys[i];
    if (key !== null) out[pos++] = key;
  }
  return out;
}

let cjsonOut = '';

function writeCanonicalNode(value) {
  if (value === null) {
    cjsonOut += 'null';
    return;
  }
  const type = typeof value;
  if (type !== 'object') {
    if (type === 'string') {
      if (keyEscapes.test(value)) cjsonOut += JSON.stringify(value);
      else {
        cjsonOut += '"';
        cjsonOut += value;
        cjsonOut += '"';
      }
    } else if (type === 'number') cjsonOut += Number.isFinite(value) ? String(value) : 'null';
    else if (type === 'boolean') cjsonOut += value ? 'true' : 'false';
    else throw useLegacySerialization;
    return;
  }
  if (Array.isArray(value)) {
    if (Object.getPrototypeOf(value) !== Array.prototype || Object.hasOwn(value, 'map') ||
        Object.hasOwn(value, 'constructor')) throw useLegacySerialization;
    const length = value.length;
    cjsonOut += '[';
    for (let i = 0; i < length; i++) {
      if (lookupGetter.call(value, i)) throw useLegacySerialization;
      if (i > 0) cjsonOut += ',';
      const item = value[i];
      if (item === undefined || typeof item === 'symbol') cjsonOut += 'null';
      else writeCanonicalNode(item);
    }
    cjsonOut += ']';
    return;
  }
  cjsonOut += '{';
  let hasProperty = false;
  const keys = canonicalKeys(value);
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    if (lookupGetter.call(value, key)) throw useLegacySerialization;
    const child = value[key];
    if (child === undefined || typeof child === 'symbol') continue;
    if (hasProperty) cjsonOut += ',';
    hasProperty = true;
    if (keyEscapes.test(key)) {
      cjsonOut += JSON.stringify(key);
      cjsonOut += ':';
    } else {
      cjsonOut += '"';
      cjsonOut += key;
      cjsonOut += '":';
    }
    writeCanonicalNode(child);
  }
  cjsonOut += '}';
}

function canStreamCanonical() {
  return !('toJSON' in Array.prototype) && Array.prototype.map === arrayMap &&
    Array.prototype.constructor === Array && Object.getOwnPropertyDescriptor(Array, Symbol.species)?.get === arraySpecies;
}

export function canonicalJSON(value) {
  const input = value ?? null;
  if (canStreamCanonical()) {
    if (typeof input === 'symbol') return undefined;
    const prevOut = cjsonOut;
    cjsonOut = '';
    try {
      writeCanonicalNode(input);
      return cjsonOut;
    } catch (error) {
      if (error !== useLegacySerialization) throw error;
    } finally {
      cjsonOut = prevOut;
    }
  }
  return JSON.stringify(canonicalCopy(input));
}

const OFFSET_HI = 0xcbf29ce4 | 0;
const OFFSET_LO = 0x84222325 | 0;
const intDigits = new Int32Array(12);
let fpHi = 0;
let fpLo = 0;

function hashCode(code) {
  const l = fpLo ^ code;
  const carry = (((l >>> 16) * 0x1b3) + ((((l & 0xffff) * 0x1b3) >>> 16))) >>> 16;
  fpHi = (Math.imul(fpHi, 0x1b3) + (l << 8) + carry) | 0;
  fpLo = Math.imul(l, 0x1b3);
}

function hashToken(token) {
  let high = fpHi;
  let low = fpLo;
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
  fpHi = high;
  fpLo = low;
}

function hashNull() {
  let high = fpHi;
  let low = fpLo ^ 110;
  let carry = (((low >>> 16) * 0x1b3) + ((((low & 0xffff) * 0x1b3) >>> 16))) >>> 16;
  high = (Math.imul(high, 0x1b3) + (low << 8) + carry) | 0;
  low = Math.imul(low, 0x1b3) ^ 117;
  carry = (((low >>> 16) * 0x1b3) + ((((low & 0xffff) * 0x1b3) >>> 16))) >>> 16;
  high = (Math.imul(high, 0x1b3) + (low << 8) + carry) | 0;
  low = Math.imul(low, 0x1b3) ^ 108;
  carry = (((low >>> 16) * 0x1b3) + ((((low & 0xffff) * 0x1b3) >>> 16))) >>> 16;
  high = (Math.imul(high, 0x1b3) + (low << 8) + carry) | 0;
  low = Math.imul(low, 0x1b3) ^ 108;
  carry = (((low >>> 16) * 0x1b3) + ((((low & 0xffff) * 0x1b3) >>> 16))) >>> 16;
  fpHi = (Math.imul(high, 0x1b3) + (low << 8) + carry) | 0;
  fpLo = Math.imul(low, 0x1b3);
}

function hashInt(n) {
  let high = fpHi;
  let low = fpLo;
  if (n < 0) {
    low ^= 45;
    const carry = (((low >>> 16) * 0x1b3) + ((((low & 0xffff) * 0x1b3) >>> 16))) >>> 16;
    high = (Math.imul(high, 0x1b3) + (low << 8) + carry) | 0;
    low = Math.imul(low, 0x1b3);
    n = -n;
  }
  if (n < 10) {
    low ^= 48 + n;
    const carry = (((low >>> 16) * 0x1b3) + ((((low & 0xffff) * 0x1b3) >>> 16))) >>> 16;
    fpHi = (Math.imul(high, 0x1b3) + (low << 8) + carry) | 0;
    fpLo = Math.imul(low, 0x1b3);
    return;
  }
  let len = 0;
  while (n > 0) {
    const q = (n / 10) | 0;
    intDigits[len++] = 48 + (n - q * 10);
    n = q;
  }
  for (let i = len - 1; i >= 0; i--) {
    low ^= intDigits[i];
    const carry = (((low >>> 16) * 0x1b3) + ((((low & 0xffff) * 0x1b3) >>> 16))) >>> 16;
    high = (Math.imul(high, 0x1b3) + (low << 8) + carry) | 0;
    low = Math.imul(low, 0x1b3);
  }
  fpHi = high;
  fpLo = low;
}

function hashQuoted(str, trailingColon) {
  const savedHi = fpHi;
  const savedLo = fpLo;
  let high = savedHi;
  let low = savedLo ^ 34;
  let carry = (((low >>> 16) * 0x1b3) + ((((low & 0xffff) * 0x1b3) >>> 16))) >>> 16;
  high = (Math.imul(high, 0x1b3) + (low << 8) + carry) | 0;
  low = Math.imul(low, 0x1b3);
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code < 0x20 || code === 34 || code === 92 || (code >= 0xd800 && code <= 0xdfff)) {
      fpHi = savedHi;
      fpLo = savedLo;
      hashToken(JSON.stringify(str));
      if (trailingColon) hashCode(58);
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
  fpHi = high;
  fpLo = low;
}

function streamHashNode(current) {
  if (current === null) {
    hashNull();
    return;
  }
  const type = typeof current;
  if (type !== 'object') {
    if (type === 'string') hashQuoted(current, false);
    else if (type === 'number') {
      if ((current | 0) === current && current > -2147483648) hashInt(current);
      else if (Number.isFinite(current)) hashToken(String(current));
      else hashNull();
    } else if (type === 'boolean') hashToken(current ? 'true' : 'false');
    else throw useLegacySerialization;
    return;
  }
  if (Array.isArray(current)) {
    if (Object.getPrototypeOf(current) !== Array.prototype || Object.hasOwn(current, 'map') ||
        Object.hasOwn(current, 'constructor')) throw useLegacySerialization;
    const length = current.length;
    hashCode(91);
    for (let i = 0; i < length; i++) {
      if (lookupGetter.call(current, i)) throw useLegacySerialization;
      if (i > 0) hashCode(44);
      const item = current[i];
      if (item === undefined || typeof item === 'symbol') hashNull();
      else streamHashNode(item);
    }
    hashCode(93);
    return;
  }
  hashCode(123);
  let hasProperty = false;
  const keys = canonicalKeys(current);
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    if (lookupGetter.call(current, key)) throw useLegacySerialization;
    const child = current[key];
    if (child === undefined || typeof child === 'symbol') continue;
    if (hasProperty) hashCode(44);
    hasProperty = true;
    hashQuoted(key, true);
    streamHashNode(child);
  }
  hashCode(125);
}

export function fingerprint(value) {
  const prevHi = fpHi;
  const prevLo = fpLo;
  try {
    const input = value ?? null;
    let streamed = false;
    if (canStreamCanonical() && typeof input !== 'symbol') {
      fpHi = OFFSET_HI;
      fpLo = OFFSET_LO;
      try {
        streamHashNode(input);
        streamed = true;
      } catch (error) {
        if (error !== useLegacySerialization) throw error;
      }
    }
    if (!streamed) {
      const json = JSON.stringify(canonicalCopy(input));
      if (json === undefined) throw TypeError('canonicalJSON is not a function or its return value is not iterable');
      fpHi = OFFSET_HI;
      fpLo = OFFSET_LO;
      hashToken(json);
    }
    return (fpHi >>> 0).toString(16).padStart(8, '0') + (fpLo >>> 0).toString(16).padStart(8, '0');
  } finally {
    fpHi = prevHi;
    fpLo = prevLo;
  }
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
    const t = typeof value;
    return t === 'function' || t === 'symbol' || t === 'bigint' ? uncacheable : value;
  }
  if (depth > 64) return uncacheable;
  if (Array.isArray(value)) {
    if (!arrayCheck(value)) return uncacheable;
    const length = value.length;
    const parts = new Array(length);
    let scalar = true;
    for (let i = 0; i < length; i++) {
      if (!Object.hasOwn(value, i) || lookupGetter.call(value, i)) return uncacheable;
      const child = value[i];
      if (child === null || typeof child !== 'object') {
        const t = typeof child;
        if (t === 'function' || t === 'symbol' || t === 'bigint') return uncacheable;
        parts[i] = child;
      } else {
        scalar = false;
        const part = captureData(child, depth + 1, arrayCheck);
        if (part === uncacheable) return uncacheable;
        parts[i] = part;
      }
    }
    return {keys: null, parts, scalar};
  }
  if (Object.getPrototypeOf(value) !== Object.prototype || Object.hasOwn(value, 'toJSON')) return uncacheable;
  const keys = Object.keys(value);
  const length = keys.length;
  const parts = new Array(length);
  let scalar = true;
  for (let i = 0; i < length; i++) {
    const key = keys[i];
    if (lookupGetter.call(value, key)) return uncacheable;
    const child = value[key];
    if (child === null || typeof child !== 'object') {
      const t = typeof child;
      if (t === 'function' || t === 'symbol' || t === 'bigint') return uncacheable;
      parts[i] = child;
    } else {
      scalar = false;
      const part = captureData(child, depth + 1, arrayCheck);
      if (part === uncacheable) return uncacheable;
      parts[i] = part;
    }
  }
  return {keys, parts, scalar};
}
function sameData(value, snapshot, arrayCheck) {
  if (snapshot === null || typeof snapshot !== 'object') return Object.is(value, snapshot);
  const {keys, parts, scalar} = snapshot;
  if (keys === null) {
    if (!arrayCheck(value) || value.length !== parts.length) return false;
    if (scalar) {
      for (let i = 0; i < parts.length; i++) {
        if (!Object.hasOwn(value, i) || lookupGetter.call(value, i) || !Object.is(value[i], parts[i])) return false;
      }
      return true;
    }
    for (let i = 0; i < parts.length; i++) {
      if (!Object.hasOwn(value, i) || lookupGetter.call(value, i) || !sameData(value[i], parts[i], arrayCheck)) return false;
    }
    return true;
  }
  if (value === null || typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype || Object.hasOwn(value, 'toJSON')) return false;
  const current = Object.keys(value);
  if (current.length !== keys.length) return false;
  if (scalar) {
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      if (current[i] !== key || lookupGetter.call(value, key) || !Object.is(value[key], parts[i])) return false;
    }
    return true;
  }
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    if (current[i] !== key || lookupGetter.call(value, key) || !sameData(value[key], parts[i], arrayCheck)) return false;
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
