import {usableBuildPatch} from './builds.mjs';
import {validBuildSource} from './build-source.mjs';
import {COOPERATION_SKILLS} from './cooperation-skills.mjs';
import {createPairStatisticsIndex} from './pair-statistics.mjs';
import {createPartyCounterplay} from './party-counterplay.mjs';
import {profile,ROLES} from './rules.mjs';

export const SUBSTITUTE_CAPABILITY_LABELS = Object.freeze({
  engage: '开团', knockup: '击飞', frontline: '前排', AP: '法术输出', AD: '物理输出', peel: '保护',
});

const roleNames = new Map(ROLES.map(({id,name}) => [id,name]));
const list = value => Array.isArray(value) ? value : [];
const airborne = /击飞|击退|\bknock[ -]?up\b|\bknocks? (?:\w+ ){0,4}(?:up|back|away|aside|into the air)\b/iu;

function championsWithRoleEvidence(data, role) {
  const builds = Object.values(data.buildSources?.entries ?? data.buildSources ?? {});
  const rankings = data.rankings?.boards
    ? [data.rankings]
    : Object.values(data.rankings?.entries ?? data.rankings ?? {});
  const buildHeroes = builds.filter(ref => ref?.source === 'OP.GG' && validBuildSource(ref) && ref.role === role &&
    ref.scope === undefined && ref.opponent === undefined && usableBuildPatch(ref.patch, data.patch, true))
    .map(ref => ref.champion);
  const rankedHeroes = rankings.filter(ref => ref?.source === 'OP.GG' && validBuildSource(ref) && ref.patch === data.patch)
    .flatMap(ref => list(ref?.boards?.[role]))
    .filter(row => row?.role === role && Number.isSafeInteger(row.samples) && row.samples > 0)
    .map(row => row.champion);
  return new Set([...buildHeroes, ...rankedHeroes]);
}

function capabilities(champion, reviewed) {
  const explicit = champion.profile ?? {};
  const weights = explicit.damageWeights ?? (explicit.damage === undefined ? reviewed.damageWeights : null);
  const damage = explicit.damage ?? reviewed.damage;
  const spells = champion.mechanics?.spells;
  const knockup = Array.isArray(spells)
    ? spells.some(spell => airborne.test(spell?.description ?? '') || airborne.test(spell?.tooltip ?? ''))
    : airborne.test(COOPERATION_SKILLS[champion.id]?.[3] ?? '');
  return Object.keys(SUBSTITUTE_CAPABILITY_LABELS).filter(tag => {
    if (tag === 'AP' || tag === 'AD') return explicit[tag] ?? explicit[tag.toLowerCase()] ??
      (damage === 'mixed' || damage === tag.toLowerCase() || (weights?.[tag.toLowerCase()] ?? 0) > 0);
    if (tag === 'knockup') return explicit.knockup ?? knockup;
    return explicit[tag] ?? reviewed[tag];
  });
}

function currentPairIndex(snapshot, champions, patch) {
  const current = (snapshot?.snapshots ?? (snapshot ? [snapshot] : [])).filter(ref => ref.patch === patch);
  if (!current.length) return null;
  // Use a sole supplied scope as-is. With multiple scopes, the index uses the
  // project's default so samples are comparable and never pooled.
  const scopes = new Set(current.map(ref => `${ref.region}:${ref.tier}`));
  const source = scopes.size === 1 ? current[0] : undefined;
  return createPairStatisticsIndex(snapshot, champions, {source, patch});
}

function candidateCounterplay(candidate, partners, enemies, data) {
  if (!enemies.length) return {resilience: 0, note: null};
  const context = createPartyCounterplay([candidate, ...partners], enemies, data.champions,
    {patch: data.patch, individual: partners.length === 0});
  let resilience = 0;
  const notes = (context?.rules ?? []).map(rule => {
    const action = rule.members.find(member => member.champion === candidate.champion)?.action;
    const canBypassDashBlock = rule.opponent === 'Poppy' && candidate.champion === 'Vi' && action?.includes('不可阻挡突进');
    const canBreakBlackShield = rule.opponent === 'Morgana' && candidate.champion === 'Rell' && action?.includes('Q 具破盾作用');
    if (canBypassDashBlock || canBreakBlackShield) {
      resilience++;
    } else if (rule.opponent === 'Poppy' && rule.sources.some(url => url.endsWith('/' + candidate.champion + '.json'))) {
      resilience--;
    }
    return action?.match(/^[^。]+。?/u)?.[0];
  }).filter(Boolean);
  return {resilience, note: notes.join(' ') || null};
}

const labels = tags => tags.map(tag => SUBSTITUTE_CAPABILITY_LABELS[tag]).join('、');

export function findRoleSubstitutes({
  data, role, unavailableChampion, partyMembers = [], enemies = [],
  comfortPool = [], publicBans = [], publicPicks = [], limit = 3,
}) {
  if (!roleNames.has(role) || !Number.isSafeInteger(limit) || limit <= 0) return [];
  const champions = list(data?.champions);
  const byId = new Map(champions.map(champion => [champion.id, champion]));
  const unavailable = byId.get(unavailableChampion);
  if (!unavailable) return [];

  const publicUnavailable = new Set([...publicBans, ...enemies]);
  const blocked = new Set([unavailableChampion, ...publicUnavailable, ...publicPicks, ...partyMembers.map(member => member.champion)]);
  const partnersByRole = new Map();
  const partnerChampions = new Set();
  for (const member of partyMembers) {
    if (member.locked === false || member.champion === unavailableChampion || member.role === role ||
        !roleNames.has(member.role) || !byId.has(member.champion) || publicUnavailable.has(member.champion)) continue;
    if (partnersByRole.has(member.role) || partnerChampions.has(member.champion)) continue;
    partnersByRole.set(member.role, {champion: member.champion, role: member.role});
    partnerChampions.add(member.champion);
  }
  const partners = [...partnersByRole.values()];
  const pairIndex = partners.length ? currentPairIndex(data.pairStatistics, champions, data.patch) : null;
  const comfort = new Set(comfortPool);
  const evidenced = championsWithRoleEvidence(data, role);
  const reviewedProfile = champion => profile(Array.isArray(champion.tags) ? champion : {...champion, tags: []}, role);
  const originalCapabilities = capabilities(unavailable, reviewedProfile(unavailable));
  const rows = [];
  for (const champion of champions) {
    if (blocked.has(champion.id)) continue;
    const reviewed = reviewedProfile(champion);
    if (!evidenced.has(champion.id) && !list(champion.roles).includes(role) &&
        !(champion.profile?.reviewed !== false && list(champion.profile?.roles).includes(role)) &&
        !(reviewed.reviewed && reviewed.roles.includes(role))) continue;

    const member = {champion: champion.id, role};
    const availableCapabilities = new Set(capabilities(champion, reviewed));
    const keptCapabilities = originalCapabilities.filter(tag => availableCapabilities.has(tag));
    const lostCapabilities = originalCapabilities.filter(tag => !availableCapabilities.has(tag));
    const pairStats = [];
    let pairScore = 0;
    if (pairIndex) {
      for (const partner of partners) {
        const pair = pairIndex.forMembers([member, partner]).pairs[0];
        if (!pair?.current) continue;
        pairStats.push({partner: partner.champion, partnerName: byId.get(partner.champion).name ?? partner.champion,
          games: pair.games, winRate: pair.winRate});
        pairScore += pairIndex.scoreForMembers([member, partner]);
      }
    }
    const {resilience, note: counterplayNote} = candidateCounterplay(member, partners, enemies, data);
    const name = champion.name ?? champion.id;
    const fromComfortPool = comfort.has(champion.id);
    const summary = [
      `${name}可补${roleNames.get(role)}${fromComfortPool ? '，在常用池内' : ''}。`,
      keptCapabilities.length ? `保住${labels(keptCapabilities)}。` : '',
      lostCapabilities.length ? `需要补足${labels(lostCapabilities)}。` : '',
    ].join('');
    rows.push({
      pairScore, resilience,
      substitute: {champion: champion.id, name, role, fromComfortPool, keptCapabilities, lostCapabilities, pairStats, counterplayNote, summary},
    });
  }

  return rows.sort((a,b) =>
    Number(b.substitute.fromComfortPool) - Number(a.substitute.fromComfortPool) ||
    b.pairScore - a.pairScore || b.resilience - a.resilience ||
    b.substitute.keptCapabilities.length - a.substitute.keptCapabilities.length ||
    a.substitute.champion.localeCompare(b.substitute.champion)
  ).slice(0, limit).map(row => row.substitute);
}
