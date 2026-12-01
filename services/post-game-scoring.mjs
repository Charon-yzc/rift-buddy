// Local reference 3.0 ~ 16.0 post-game scoring and badge attribution engine.
// Pure function, zero side-effects. Refactored for robust edge cases, role equity, and badge integrity.

function clamp(val, min, max) {
  if (!Number.isFinite(val)) return min;
  return Math.max(min, Math.min(max, val));
}

function linear(val, min, max, maxScore) {
  if (Number.isNaN(val) || val <= min) return 0;
  if (val >= max) return maxScore;
  return ((val - min) / (max - min)) * maxScore;
}

// Badge priority: MVP > SVP > Damage > Kills > KP > Tank > Gold > Turret > Vision > Assists
const BADGE_PRIORITIES = [
  'mvp',
  'svp',
  'damage-king',
  'kill-king',
  'kp-king',
  'tank-king',
  'rich-king',
  'turret-king',
  'vision-king',
  'assist-king'
];

/**
 * Calculate Local reference 3.0 ~ 16.0 scores, MVP/SVP, and exclusive honor badges.
 * @param {Object} options
 * @param {Array} options.players - Array of 10 player data objects
 * @param {number} options.winningTeamId - 100 or 200
 * @param {number} options.gameDuration - Match duration in seconds
 * @param {'rift'|'aram'} options.mode - Map-specific scoring rules
 * @returns {Array} Array of players with score (3.0~16.0) and badges array
 */
export function calculatePerformanceScores({players = [], winningTeamId = 100, gameDuration = 1800, mode = 'rift'} = {}) {
  if (!Array.isArray(players) || !players.length) return [];

  const isAram = mode === 'aram';
  const rawDur = Number(gameDuration);
  const safeGameDuration = (Number.isFinite(rawDur) && rawDur > 0) ? rawDur : 1800;
  const durationMin = Math.max(1, safeGameDuration / 60);

  // 1. Data sanitization & type enforcement
  const amount=value=>Number.isFinite(Number(value))?Math.max(0,Number(value)):0;
  const sanitizedPlayers = players.map(p => ({
    ...p,
    teamId: Number(p.teamId) || 100,
    kills: amount(p.kills),
    deaths: amount(p.deaths),
    assists: amount(p.assists),
    damageDealt: amount(p.damageDealt),
    damageTaken: amount(p.damageTaken),
    goldEarned: amount(p.goldEarned),
    cs: amount(p.cs),
    visionScore: amount(p.visionScore),
    turretDamage: amount(p.turretDamage),
    heal: amount(p.heal),
    ccTime: amount(p.ccTime),
    isAfk: p.isAfk === true
  }));

  const teamTotals = new Map();
  for (const p of sanitizedPlayers) {
    const current = teamTotals.get(p.teamId) || {kills: 0, damage: 0, damageTaken: 0, gold: 0, heal: 0};
    current.kills += p.kills;
    current.damage += p.damageDealt;
    current.damageTaken += p.damageTaken;
    current.gold += p.goldEarned;
    current.heal += p.heal;
    teamTotals.set(p.teamId, current);
  }

  // 2. Individual scoring
  const scored = sanitizedPlayers.map(p => {
    const team = teamTotals.get(p.teamId) || {kills: 1, damage: 1, damageTaken: 1, gold: 1, heal: 1};

    // Support detection
    const isSupport = p.position === 'UTILITY' || p.role === 'support' ||
      ((p.cs / durationMin) < 2.0 && (p.visionScore / durationMin) >= 0.8);
    const isJungle = p.position === 'JUNGLE';
    const isTank = p.damageTaken > p.damageDealt * 1.3 && p.damageTaken / Math.max(1,team.damageTaken) >= 0.24;

    const kda = (p.kills + p.assists) / Math.max(1, p.deaths);
    const damageShare = p.damageDealt / Math.max(1, team.damage);
    const damageTakenShare = p.damageTaken / Math.max(1, team.damageTaken);
    const kp = (p.kills + p.assists) / Math.max(1, team.kills);
    const csPerMin = p.cs / durationMin;
    const goldShare = p.goldEarned / Math.max(1, team.gold);
    const visionPerMin = p.visionScore / durationMin;
    const healShare = p.heal / Math.max(1, team.heal);
    const ccPerMin = p.ccTime / durationMin;

    const sBase = 4.5;
    const sKda = clamp(Math.sqrt(Math.max(kda - 0.4, 0)) * 1.35, 0, 3.5);

    const deathPenalty = isAram
      ? Math.min(1.8, Math.max(0, p.deaths - 8) * 0.12)
      : Math.min(2.0, Math.max(0, p.deaths - 5) * 0.15);

    // Tank efficiency: suppress damage-taken padding from repeatedly dying
    const tankEfficiency = p.damageTaken / Math.max(1, p.deaths * 1800);
    const effectiveDamageTakenShare = damageTakenShare * clamp(tankEfficiency, 0.4, 1.0);

    const {sDmg, sTank, sKp, sEco, sVision, sCare, sObj} = isAram ? {
      sDmg: linear(damageShare, 0.10, 0.35, 3.2),
      sTank: isTank ? linear(effectiveDamageTakenShare, 0.12, 0.35, 2.7) : linear(effectiveDamageTakenShare, 0.08, 0.22, 1.4),
      sKp: linear(kp, 0.30, 0.85, 3.0),
      sEco: linear(goldShare, 0.10, 0.30, 1.5),
      sVision: 0,
      sCare: linear(healShare, 0.08, 0.35, 0.8) + linear(ccPerMin, 0.15, 0.8, 0.6),
      sObj: linear(p.turretDamage, 400, 4500, 1.2)
    } : {
      sDmg: isSupport ? linear(damageShare, 0.05, 0.18, 1.5) : linear(damageShare, 0.10, 0.35, 3.0),
      sTank: isTank ? linear(effectiveDamageTakenShare, 0.12, 0.35, 2.5) : linear(effectiveDamageTakenShare, 0.08, 0.22, 1.2),
      sKp: (isSupport || isJungle) ? linear(kp, 0.30, 0.75, 2.5) : linear(kp, 0.25, 0.70, 2.0),
      sEco: isSupport ? linear(goldShare, 0.08, 0.18, 1.5) :
            isJungle ? linear(csPerMin, 2.5, 7.0, 1.5) : linear(csPerMin, 3.5, 9.5, 1.5),
      sVision: isSupport ? linear(visionPerMin, 0.8, 2.2, 1.5) :
               isJungle ? linear(visionPerMin, 0.4, 1.2, 1.0) : linear(visionPerMin, 0.3, 1.0, 0.8),
      sCare: isSupport ? Math.min(1.2, linear(healShare, 0.08, 0.35, 0.8) + linear(ccPerMin, 0.15, 0.8, 0.6))
                       : Math.min(0.6, linear(healShare, 0.10, 0.30, 0.4) + linear(ccPerMin, 0.25, 1.0, 0.4)),
      sObj: linear(p.turretDamage, 1000, 6000, 1.0)
    };
    const sWin = (p.teamId === winningTeamId) ? 0.8 : -0.4;

    const breakdown = {
      基础: sBase, 战斗: sKda, 输出: sDmg, 承伤: sTank, 参团: sKp, 发育: sEco,
      视野: sVision, 治疗控制: sCare, 推塔: sObj, 胜负: sWin, 死亡: -deathPenalty
    };
    const contributionTotal = Object.values(breakdown).reduce((sum, points) => sum + points, 0);
    const rawScore = p.isAfk ? 3.0 : contributionTotal;
    const finalScore = Number(clamp(rawScore, 3.0, 16.0).toFixed(1));
    let sumCents = 0;
    for (const [label, points] of Object.entries(breakdown)) {
      const cents = Math.round(points * 100);
      breakdown[label] = cents / 100;
      sumCents += cents;
    }
    const finalCents = Math.round(finalScore * 100);
    if (p.isAfk) breakdown.离开对局调整 = (finalCents - sumCents) / 100;
    else if (finalCents !== sumCents) breakdown.区间与舍入调整 = (finalCents - sumCents) / 100;

    return {
      ...p,
      rawScore,
      score: finalScore,
      breakdown,
      kdaRatio: Number(kda.toFixed(2)),
      killParticipation: Number(clamp(kp, 0, 1.0).toFixed(2)),
      damageShare: Number(clamp(damageShare, 0, 1.0).toFixed(2)),
      damageTakenShare: Number(clamp(damageTakenShare, 0, 1.0).toFixed(2)),
      badges: []
    };
  });

  // 3. Assign MVP and SVP with tie-breaker (rawScore -> KDA -> Damage -> Gold)
  const rankComparator = (a, b) => (b.rawScore - a.rawScore) || (b.kdaRatio - a.kdaRatio) || (b.damageDealt - a.damageDealt) || (b.goldEarned - a.goldEarned);

  const winners = scored.filter(p => p.teamId === winningTeamId && !p.isAfk);
  const losers = scored.filter(p => p.teamId !== winningTeamId && !p.isAfk);

  if (winners.length) {
    [...winners].sort(rankComparator)[0].badges.push('mvp');
  }
  if (losers.length) {
    [...losers].sort(rankComparator)[0].badges.push('svp');
  }

  // 4. Assign exclusive single-honor badges (guaranteed unique cross-game winner)
  function assignExclusiveKing(metricKey, badgeName, threshold, tieBreakerKey = 'damageDealt', filterFn = () => true) {
    const qualified = scored.filter(p => !p.isAfk && (p[metricKey] || 0) >= threshold && filterFn(p));
    if (!qualified.length) return;
    qualified.sort((a, b) => (b[metricKey] - a[metricKey]) || (b[tieBreakerKey] - a[tieBreakerKey]));
    qualified[0].badges.push(badgeName);
  }

  assignExclusiveKing('damageDealt', 'damage-king', 5000, 'kills');
  assignExclusiveKing('damageTaken', 'tank-king', 6000, 'kdaRatio', p => !(p.deaths >= 10 && p.kdaRatio < 0.5));
  assignExclusiveKing('goldEarned', 'rich-king', 5000, 'damageDealt');
  assignExclusiveKing('turretDamage', 'turret-king', 3000, 'damageDealt');
  if (!isAram) assignExclusiveKing('visionScore', 'vision-king', Math.round(durationMin * 0.8), 'assists');
  assignExclusiveKing('kills', 'kill-king', 8, 'kdaRatio');
  assignExclusiveKing('assists', 'assist-king', 12, 'killParticipation');

  // Exclusive team/cross-game KP king (KP >= 0.65 & total participation >= 5)
  const kpLeaders = scored.filter(p => !p.isAfk && p.killParticipation >= 0.65 && (p.kills + p.assists) >= 5);
  if (kpLeaders.length) {
    kpLeaders.sort((a, b) => (b.killParticipation - a.killParticipation) || (b.kdaRatio - a.kdaRatio));
    if (!kpLeaders[0].badges.includes('kp-king')) {
      kpLeaders[0].badges.push('kp-king');
    }
  }

  // 5. Order badges by priority and truncate to top 3
  for (const p of scored) {
    p.badges.sort((a, b) => {
      const idxA = BADGE_PRIORITIES.indexOf(a);
      const idxB = BADGE_PRIORITIES.indexOf(b);
      return (idxA === -1 ? 99 : idxA) - (idxB === -1 ? 99 : idxB);
    });
    p.badges = p.badges.slice(0, 3);
    delete p.rawScore;
  }

  return scored;
}
