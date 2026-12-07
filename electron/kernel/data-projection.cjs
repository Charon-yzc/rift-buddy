'use strict';

function hasProjectedBuildSources(data) {
 const sources = data?.buildSources;
 if (!sources || typeof sources !== 'object') return false;
 for (const key in sources) {
  if (Object.hasOwn(sources, key)) return true;
 }
 return false;
}

function projectRendererData(data) {
 if (!data || typeof data !== 'object') return data;
 // Renderer data state (`src/renderer-data-state.mjs`) always derives `builds`
 // deterministically from `buildSources` + `buildSource` via `selectBuildSource`.
 // Omitting the redundant `builds` projection avoids serializing a duplicate
 // multi-megabyte map when `buildSources` is already carried in the snapshot.
 if (hasProjectedBuildSources(data) && Object.hasOwn(data, 'builds')) {
  const {builds: _omitted, ...projected} = data;
  return projected;
 }
 return data;
}

// Compute incremental `data-update` changes while omitting the duplicate `builds`
// map whenever `buildSources` is non-empty and included in the same delta frame
// (or on a full `replace`), cutting multi-megabyte build-refresh IPC payloads by 50%.
function projectRendererChanges(data, keys, sharedDataFields, replace = false) {
 if (replace) sharedDataFields.clear();
 const hasSources = hasProjectedBuildSources(data);
 const sourcesInDelta = hasSources && (
  replace ||
  (Array.isArray(keys) && keys.includes('buildSources') && sharedDataFields.get('buildSources') !== data.buildSources)
 );
 const changes = {};
 for (const key of keys) {
  if (sourcesInDelta && key === 'builds') {
   sharedDataFields.set('builds', data.builds);
   continue;
  }
  if (replace || sharedDataFields.get(key) !== data[key]) {
   changes[key] = data[key];
   sharedDataFields.set(key, data[key]);
  }
 }
 return changes;
}

module.exports = {hasProjectedBuildSources, projectRendererData, projectRendererChanges};
