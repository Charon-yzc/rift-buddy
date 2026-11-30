import { createReadStream } from 'node:fs';
import { stdin } from 'node:process';
import { parseArgs } from 'node:util';
import {
  collectCommunityCandidates, MAX_COMMUNITY_INTAKE_BYTES, readCommunityIntake,
} from '../services/community-collectors.mjs';
import { atomicJSON, loadSnapshot } from '../services/data.mjs';
import { parseManualCommunityIntake } from '../src/core/community-extractor.mjs';
import { buildCommunityRadar, verifyCommunityCandidate } from '../src/core/community-radar.mjs';

const MAX_ENTRIES = 100;
const usage = [
  'Usage: node scripts/community-intake.mjs --discover',
  '       node scripts/community-intake.mjs [--text <share text> | --file <path>] [--out <intake.json>]',
  'Pipe share text or notes to stdin when omitting --text and --file.',
].join('\n');

async function readText(values) {
  if (values.text !== undefined) {
    if (Buffer.byteLength(values.text) > MAX_COMMUNITY_INTAKE_BYTES) throw new Error('Community intake text exceeds 2 MiB');
    return values.text;
  }
  if (!values.file && stdin.isTTY) throw new Error(usage);
  const input = values.file ? createReadStream(values.file) : stdin;
  const chunks = [];
  let bytes = 0;
  for await (const chunk of input) {
    bytes += chunk.length;
    if (bytes > MAX_COMMUNITY_INTAKE_BYTES) throw new Error('Community intake text exceeds 2 MiB');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, bytes).toString('utf8');
}

function mergeEntries(previous, candidate) {
  const urls = new Set(), ids = new Set(), entries = [];
  for (const entry of [candidate, ...previous.toReversed()]) {
    const url = typeof entry.url === 'string' ? entry.url.replace(/\/$/u, '') : null;
    const id = entry.id ? `${entry.source}:${entry.id}` : null;
    if ((url && urls.has(url)) || (id && ids.has(id))) continue;
    if (url) urls.add(url);
    if (id) ids.add(id);
    entries.push(entry);
  }
  if (entries.length > MAX_ENTRIES) throw new Error(`Community intake already has ${MAX_ENTRIES} entries`);
  return entries.reverse();
}

async function discover(data) {
  const { candidates, stats } = await collectCommunityCandidates({ data });
  const now = Date.now();
  const { plays, sourceCounts, patch } = buildCommunityRadar({ data, candidates, now, publishedAt: new Date(now).toISOString() });
  console.log(`Patch ${patch} · ${plays.length} plays · ${stats.totalExtracted} Hex candidates from ${stats.totalFetched} posts`);
  for (const [source, row] of Object.entries(stats.bySource)) {
    const issue = row.blocked ?? row.error;
    console.log(`${source}: ${row.fetched} fetched, ${row.extracted} extracted, ${sourceCounts[source] ?? 0} plays${issue ? ` (${issue})` : ''}`);
  }
  for (const play of plays) console.log(`[${play.source}] ${play.hero} · ${play.title} · ${play.evidenceTier}`);
}

async function main() {
  const { values } = parseArgs({ options: {
    discover: { type: 'boolean' }, text: { type: 'string' }, file: { type: 'string' },
    out: { type: 'string' }, help: { type: 'boolean' },
  } });
  if (values.help) return console.log(usage);
  if ((values.text !== undefined && values.file !== undefined) ||
      (values.discover && [values.text, values.file, values.out].some(value => value !== undefined))) {
    throw new Error(usage);
  }

  const data = await loadSnapshot('data');
  if (values.discover) return discover(data);

  // The parser extracts entities from the pasted title, description and tags.
  const candidate = parseManualCommunityIntake(await readText(values), data);
  if (!candidate) throw new Error('Provide usable League of Legends share text or notes');
  const play = verifyCommunityCandidate(candidate, data);
  let saved = null;
  if (values.out !== undefined && play) {
    const { source, id, url, title, description, tags, author, ingestedAt, publishedAt, views, likes } = candidate;
    const entries = mergeEntries(await readCommunityIntake(values.out), {
      source, id, url, title, description, tags, author, ingestedAt, publishedAt, views, likes,
    });
    const intake = { entries };
    if (Buffer.byteLength(JSON.stringify(intake, null, 2)) > MAX_COMMUNITY_INTAKE_BYTES) {
      throw new Error('Community intake file would exceed 2 MiB');
    }
    await atomicJSON(values.out, intake, { space: 2 });
    saved = { path: values.out, entries: entries.length };
  }
  console.log(JSON.stringify({ patch: data.patch, candidate, verified: Boolean(play), play, saved }, null, 2));
  if (values.out !== undefined && !play) {
    console.error('Saving a play requires a supported source link, champion, and eligible Hex content.');
    process.exitCode = 1;
  }
}

await main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
