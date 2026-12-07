'use strict';

function projectRendererData(data) {
 if (!data || typeof data !== 'object') return data;
 // Renderer data state (`src/renderer-data-state.mjs`) always derives `builds`
 // deterministically from `buildSources` + `buildSource` via `selectBuildSource`.
 // Omitting the redundant `builds` projection avoids serializing a duplicate
 // multi-megabyte map when `buildSources` is already carried in the snapshot.
 if (data.buildSources && Object.keys(data.buildSources).length > 0 && Object.hasOwn(data, 'builds')) {
  const {builds: _omitted, ...projected} = data;
  return projected;
 }
 return data;
}

module.exports = {projectRendererData};
