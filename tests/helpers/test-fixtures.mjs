import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const jsonCache = new Map();

function deepFreeze(value, seen = new WeakSet()) {
  if (!value || typeof value !== 'object' || seen.has(value)) return value;
  seen.add(value);
  if (Array.isArray(value)) {
    for (const entry of value) deepFreeze(entry, seen);
  } else {
    for (const key of Object.keys(value)) deepFreeze(value[key], seen);
  }
  return Object.freeze(value);
}

/**
 * Loads a repository JSON fixture once per test process and deep-freezes it so
 * read-only tests share memory instead of repeatedly parsing multi-megabyte files.
 */
export async function loadFrozenJson(relativePath) {
  const normalized = relativePath.replace(/\\/g, '/');
  if (!jsonCache.has(normalized)) {
    const raw = await fs.readFile(path.join(repoRoot, normalized), 'utf8');
    jsonCache.set(normalized, deepFreeze(JSON.parse(raw)));
  }
  return jsonCache.get(normalized);
}

export async function loadFrozenBundledData() {
  return loadFrozenJson('data/game.json');
}

/**
 * Creates a bounded temporary directory in OS temp space and guarantees cleanup
 * on test teardown so tests never leak files into `.local/` or `%TEMP%`.
 */
export async function withTempDir(t, prefix = 'rift-buddy-test-', fn = undefined) {
  if (fn !== undefined && typeof fn !== 'function') {
    throw new TypeError('withTempDir third argument must be a function when provided');
  }
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rm(dir, {recursive: true, force: true}));
  if (fn) return await fn(dir);
  return dir;
}

export {repoRoot};
