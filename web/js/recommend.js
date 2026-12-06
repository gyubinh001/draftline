/**
 * Draftline - recommendation model.
 *
 * Every suggestion is a weighted sum of parts that a coach can read and
 * override. Nothing here is a black box: each part comes from the aggregated
 * GRID draft corpus (presence, win rate, role, champion matchups, pair
 * synergy, opponent pool) and every number shown in the UI can be traced back
 * to a row in data/champion_stats.json.
 */

import { currentGame, currentStep, openRoles, picksOf, consumedChampions } from './engine.js';

export const WEIGHTS = {
  pick: { meta: 0.28, roleFit: 0.22, matchup: 0.18, synergy: 0.12, comfort: 0.12, flex: 0.08 },
  ban: { deny: 0.34, meta: 0.26, matchupThreat: 0.22, banShare: 0.18 },
};

const PRIOR_GAMES = 24;

/** Win rate pulled toward 50% while the sample is small. */
export function shrunkWinRate(wins, games, priorGames = PRIOR_GAMES) {
  if (!games) return 0.5;
  return (wins + 0.5 * priorGames) / (games + priorGames);
}

export function sampleConfidence(games, target = 40) {
  return Math.max(0, Math.min(1, games / target));
}

function leagueSplit(stat, league) {
  if (!league || league === 'ALL') return null;
  return stat?.byLeague?.[league] || null;
}

/** Meta strength of a champion on a 0..1 scale, per league when available. */
export function metaStrength(stat, { league = 'ALL', recentOnly = false } = {}) {
  if (!stat) return 0;
  let picks = stat.picks;
  let wins = stat.wins;
  let bans = stat.bans;
  if (recentOnly && stat.recent) {
    picks = stat.recent.picks;
    wins = stat.recent.wins;
  }
  const split = leagueSplit(stat, league);
  if (split) {
    picks = split.picks;
    wins = split.wins;
    bans = split.bans;
  }
  if (picks + bans === 0) return 0;
  const winRate = shrunkWinRate(wins, picks);
  // Presence is capped: 60% presence is already elite in a pro league.
  const presence = Math.min(1, (picks + bans) / 900);
  return 0.55 * winRate + 0.45 * (0.35 + 0.65 * presence);
}

export function flexRoles(championMeta) {
  return championMeta?.positions?.length ? championMeta.positions : [];
}

function roleFitScore(championMeta, open) {
  const positions = flexRoles(championMeta);
  if (!positions.length) return { score: 0.45, roles: [] };
  const overlap = positions.filter((role) => open.includes(role));
  if (!overlap.length) return { score: 0.12, roles: [] };
  const primaryOpen = open.includes(positions[0]);
  return { score: primaryOpen ? 1 : 0.75, roles: overlap };
}

function matchupIndex(matchups) {
  const map = new Map();
  for (const row of matchups) {
    map.set(`${row.a}|${row.b}|${row.role}`, row);
    map.set(`${row.b}|${row.a}|${row.role}`, { a: row.b, b: row.a, role: row.role, games: row.games, aWins: row.games - row.aWins });
  }
  return map;
}

function synergyIndex(synergies) {
  const map = new Map();
  for (const row of synergies) {
    map.set(`${row.a}|${row.b}`, row);
    map.set(`${row.b}|${row.a}`, row);
  }
  return map;
}

let cached = { matchups: null, synergies: null, source: null };
function indexes(data) {
  if (cached.source !== data.matchups) {
    cached = {
      source: data.matchups,
      matchups: matchupIndex(data.matchups || []),
      synergies: synergyIndex(data.synergies || []),
    };
  }
  return cached;
}

export function matchupEdge(matchupMap, champion, opponents) {
  const edges = [];
  for (const opponent of opponents) {
    const row = matchupMap.get(`${champion}|${opponent.champion}|${opponent.role}`);
    if (!row) continue;
    edges.push({ opponent: opponent.champion, role: opponent.role, games: row.games, rate: shrunkWinRate(row.aWins, row.games, 10) });
  }
  if (!edges.length) return { rate: 0.5, games: 0, edges };
  const weight = edges.reduce((sum, edge) => sum + edge.games, 0);
  const rate = edges.reduce((sum, edge) => sum + edge.rate * edge.games, 0) / weight;
  return { rate, games: weight, edges };
}

export function synergyScore(synergyMap, champion, allies) {
  const pairs = [];
  for (const ally of allies) {
    const row = synergyMap.get(`${champion}|${ally.champion}`);
    if (!row) continue;
    pairs.push({ ally: ally.champion, games: row.games, rate: shrunkWinRate(row.wins, row.games, 12) });
  }
  if (!pairs.length) return { rate: 0.5, games: 0, pairs };
  const weight = pairs.reduce((sum, pair) => sum + pair.games, 0);
  return { rate: pairs.reduce((sum, pair) => sum + pair.rate * pair.games, 0) / weight, games: weight, pairs };
}

function opponentPicks(game, side) {
  const other = side === 'blue' ? 'red' : 'blue';
  return picksOf(game, other).map((step) => ({ champion: step.champion, role: step.role }));
}

function ourPicks(game, side) {
  return picksOf(game, side).map((step) => ({ champion: step.champion, role: step.role }));
}

function poolShare(profile, champion) {
  if (!profile) return null;
  const total = profile.championPool?.reduce((sum, row) => sum + row.picks, 0) || 0;
  const row = profile.championPool?.find((item) => item.champion === champion);
  if (!row || !total) return 0;
  return row.picks / total;
}

/**
 * Rank champions for the current step.
 *
 * @param {object} series  draft series state (see engine.js)
 * @param {object} data    { champions, stats, matchups, synergies, teamProfiles, championMeta }
 * @param {object} options { league, recentOnly, ourTeamId, opponentTeamId, role, query, limit }
 */
export function recommend(series, data, options = {}) {
  const step = currentStep(series);
  if (!step) return { step: null, candidates: [] };
  const game = currentGame(series);
  const side = step.side;
  const open = openRoles(game, side);
  const allies = ourPicks(game, side);
  const enemies = opponentPicks(game, side);
  const consumed = consumedChampions(series);

  const ourProfile = options.ourTeamId ? data.teamProfiles?.[options.ourTeamId] : null;
  const enemyProfile = options.opponentTeamId ? data.teamProfiles?.[options.opponentTeamId] : null;
  const { matchups, synergies } = indexes(data);
  const weights = WEIGHTS[step.action === 'ban' ? 'ban' : 'pick'];

  const candidates = [];
  for (const [name, meta] of data.championMeta) {
    if (consumed.has(name)) continue;
    if (options.query && !name.toLowerCase().includes(options.query.toLowerCase())) continue;
    const stat = data.stats[name];
    const fit = roleFitScore(meta, open);
    if (options.role && !flexRoles(meta).includes(options.role)) continue;

    const parts = [];
    const reasons = [];

    const meta_ = metaStrength(stat, options);
    parts.push({ key: 'meta', label: 'Meta strength', value: meta_, weight: weights.meta });

    if (stat?.picks) {
      const split = leagueSplit(stat, options.league);
      const picks = split ? split.picks : stat.picks;
      const wins = split ? split.wins : stat.wins;
      reasons.push(`${Math.round((wins / picks) * 100)}% win rate over ${picks} pro games${options.league && options.league !== 'ALL' ? ` in ${options.league}` : ''}`);
    }
    if (stat) {
      reasons.push(`${Math.round((stat.presence || 0) * 100)}% presence (${stat.picks} picks, ${stat.bans} bans)`);
    }

    if (step.action === 'pick') {
      parts.push({ key: 'roleFit', label: 'Role fit', value: fit.score, weight: weights.roleFit });
      if (!fit.score) reasons.push('off-role for this board');

      const edge = matchupEdge(matchups, name, enemies);
      parts.push({ key: 'matchup', label: 'Lane matchups', value: edge.rate, weight: weights.matchup, detail: edge.edges.slice(0, 3) });
      const best = edge.edges.sort((a, b) => b.rate - a.rate)[0];
      if (best && best.games >= 5) {
        reasons.push(`${Math.round(best.rate * 100)}% vs ${best.opponent} (${best.games} games, ${best.role.toLowerCase()})`);
      }

      const synergy = synergyScore(synergies, name, allies);
      parts.push({ key: 'synergy', label: 'Pair synergy', value: synergy.rate, weight: weights.synergy, detail: synergy.pairs.slice(0, 3) });
      const bestPair = synergy.pairs.sort((a, b) => b.rate - a.rate)[0];
      if (bestPair && bestPair.games >= 8) {
        reasons.push(`pairs well with ${bestPair.ally}: ${Math.round(bestPair.rate * 100)}% (${bestPair.games} games)`);
      }

      const share = ourProfile ? poolShare(ourProfile, name) : null;
      const comfort = share === null ? 0.4 : Math.min(1, share * 9);
      parts.push({ key: 'comfort', label: 'Team comfort', value: comfort, weight: weights.comfort });
      if (share) reasons.push(`your pool: ${Math.round(share * 100)}% of picks`);

      // Flexible champions are a resource: burning one in game 1 of a fearless
      // series costs a later game, so they are nudged down early in a series.
      const flex = Math.min(1, Math.max(0, (flexRoles(meta).length - 1) / 2));
      const fearlessPenalty = series.fearless !== 'off' && game.number < (series.format === 'BO5' ? 3 : 2) ? 0.25 : 0;
      parts.push({ key: 'flex', label: 'Flex value', value: Math.max(0, flex - fearlessPenalty), weight: weights.flex });
      if (flexRoles(meta).length > 1) reasons.push(`flex: ${flexRoles(meta).join(' / ')}`);

      // Denying the opponent their comfort pick is part of a good pick too.
      if (enemyProfile) {
        const denyShare = poolShare(enemyProfile, name) || 0;
        if (denyShare > 0.06) reasons.push(`denies their comfort (${Math.round(denyShare * 100)}% of their picks)`);
        parts.push({ key: 'deny', label: 'Deny value', value: Math.min(1, denyShare * 8), weight: 0.1 });
      }
    } else {
      const denyShare = enemyProfile ? poolShare(enemyProfile, name) || 0 : 0;
      parts.push({ key: 'deny', label: 'Opponent pool', value: Math.min(1, denyShare * 7), weight: weights.deny });
      if (denyShare) reasons.push(`they pick it ${Math.round(denyShare * 100)}% of the time`);

      // Threat: how often this champion beats the roles you still have to fill.
      const threat = estimateThreat(matchups, name, stat, open);
      parts.push({ key: 'matchupThreat', label: 'Matchup threat', value: threat.value, weight: weights.matchupThreat, detail: threat.detail });

      const banShare = stat ? (stat.bans || 0) / Math.max(1, (stat.picks || 0) + (stat.bans || 0)) : 0;
      parts.push({ key: 'banShare', label: 'Ban priority', value: banShare, weight: weights.banShare });
      if (banShare > 0.6) reasons.push(`primarily banned, not played (${Math.round(banShare * 100)}% of its presence is bans)`);

      if (stat?.firstPick?.count) {
        reasons.push(`first-picked ${stat.firstPick.count} times`);
      }
    }

    // A champion nobody plays in this league is a weaker suggestion even when
    // the sample is "fine" globally.
    if (options.league && options.league !== 'ALL') {
      const split = stat?.byLeague?.[options.league];
      if (!split || split.picks < 3) reasons.push(`thin ${options.league} sample`);
    }

    const totalWeight = parts.reduce((sum, part) => sum + part.weight, 0);
    const score = parts.reduce((sum, part) => sum + part.value * part.weight, 0) / totalWeight;

    candidates.push({
      champion: name,
      score: Math.round(score * 1000) / 1000,
      parts,
      reasons,
      roles: flexRoles(meta),
      art: meta.art,
      picks: stat?.picks || 0,
      bans: stat?.bans || 0,
      winRate: stat?.picks ? Math.round((stat.wins / stat.picks) * 1000) / 1000 : null,
      confidence: sampleConfidence(stat?.picks || 0),
    });
  }

  candidates.sort((a, b) => b.score - a.score || b.picks - a.picks);
  const limit = options.limit ?? 12;
  return { step, open, candidates: candidates.slice(0, limit), allCount: candidates.length };
}

function estimateThreat(matchupMap, champion, stat, openRolesLeft) {
  // How badly does this champion beat the roles we still have to fill?
  const rows = [];
  for (const [key, row] of matchupMap) {
    if (!key.startsWith(`${champion}|`)) continue;
    if (!openRolesLeft.includes(row.role)) continue;
    rows.push(row);
  }
  if (!rows.length) return { value: stat?.picks ? shrunkWinRate(stat.wins, stat.picks) : 0.5, detail: null };
  const games = rows.reduce((sum, row) => sum + row.games, 0);
  const rate = rows.reduce((sum, row) => sum + shrunkWinRate(row.aWins, row.games, 10) * row.games, 0) / games;
  return { value: rate, detail: rows.sort((a, b) => b.games - a.games).slice(0, 3) };
}

