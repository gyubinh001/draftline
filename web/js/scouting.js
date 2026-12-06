/**
 * @typedef {Object} TeamProfile
 * @property {string} id
 * @property {string} name
 * @property {number} games
 * @property {number} wins
 * @property {number|null} winRate
 * @property {{blue: {games: number, wins: number}, red: {games: number, wins: number}}} sides
 * @property {string[]} leagues
 * @property {string[]} patches
 * @property {{firstBlood: number|null, firstTower: number|null, firstHerald: number|null, firstBaron: number|null, grubsPerGame: number|null}} objectiveRates
 * @property {number|null} avgDurationMin
 * @property {number|null} avgGold15Diff
 * @property {number} killsPerGame
 * @property {number} towersPerGame
 * @property {{champion: string, picks: number}[]} championPool
 * @property {Object<string, {champion: string, picks: number}[]>} rolePools
 * @property {{champion: string, bans: number}[]} topBans
 * @property {{champion: string, bans: number}[]} bannedAgainst
 * @property {{champion: string, count: number}[]} firstPicks
 * @property {number[]} recentForm
 */

/**
 * @typedef {Object} ChampionStat
 * @property {number} picks
 * @property {number} bans
 * @property {number} wins
 * @property {number} presence
 * @property {number|null} winRate
 * @property {Object<string, {picks: number, wins: number}>} roles
 * @property {{blue: {picks: number, wins: number}, red: {picks: number, wins: number}}} sides
 * @property {{count: number, wins: number}} firstPick
 * @property {number|null} avgPickSlot
 * @property {{first: number, second: number}} banPhase
 * @property {Object<string, {picks: number, wins: number, bans: number}>} byLeague
 * @property {{picks: number, wins: number}} recent
 */

/** @typedef {Object<string, ChampionStat>} Stats */
/**
 * Draftline - scouting reports.
 *
 * Turns a team profile from data/team_profiles.json into a one-page brief a
 * coach can hand to players, plus the Markdown export that goes into the
 * team's prep channel.
 */

const pct = (value) => (value === null || value === undefined ? '-' : `${Math.round(value * 100)}%`);
const one = (value) => (value === null || value === undefined ? '-' : value.toFixed(1));

/** @param {TeamProfile|null} profile */
export function kpis(profile) {
  if (!profile) return [];
  const sideGames = (profile.sides?.blue?.games || 0) + (profile.sides?.red?.games || 0);
  return [
    { label: 'Record', value: `${profile.wins}-${profile.games - profile.wins}`, detail: `${pct(profile.winRate)} win rate` },
    { label: 'Blue side', value: `${profile.sides?.blue?.wins ?? 0}-${(profile.sides?.blue?.games ?? 0) - (profile.sides?.blue?.wins ?? 0)}`, detail: `${pct(sideGames ? profile.sides.blue.games / sideGames : null)} of games` },
    { label: 'Red side', value: `${profile.sides?.red?.wins ?? 0}-${(profile.sides?.red?.games ?? 0) - (profile.sides?.red?.wins ?? 0)}`, detail: `${pct(sideGames ? profile.sides.red.games / sideGames : null)} of games` },
    { label: 'First blood', value: pct(profile.objectiveRates?.firstBlood), detail: 'of games' },
    { label: 'First tower', value: pct(profile.objectiveRates?.firstTower), detail: 'of games' },
    { label: 'Gold @15', value: profile.avgGold15Diff === null ? '-' : `${profile.avgGold15Diff > 0 ? '+' : ''}${profile.avgGold15Diff}`, detail: 'average diff' },
    { label: 'Game length', value: `${one(profile.avgDurationMin)}m`, detail: 'average' },
    { label: 'Grubs', value: one(profile.objectiveRates?.grubsPerGame), detail: 'per game' },
  ];
}

/** @param {TeamProfile|null} profile */
export function championPoolByRole(profile) {
  if (!profile?.rolePools) return [];
  const order = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'SUPPORT'];
  return order
    .filter((role) => profile.rolePools[role]?.length)
    .map((role) => ({
      role,
      champions: profile.rolePools[role].slice(0, 5).map((row) => ({ ...row, share: row.picks / Math.max(1, Object.values(profile.rolePools).flat().reduce((sum, item) => sum + item.picks, 0)) })),
    }));
}

/** @param {TeamProfile|null} profile */
export function tendencies(profile) {
  const notes = [];
  if (!profile) return notes;
  const blue = profile.sides?.blue;
  const red = profile.sides?.red;
  if (blue?.games >= 5 && red?.games >= 5) {
    const blueRate = blue.wins / blue.games;
    const redRate = red.wins / red.games;
    if (Math.abs(blueRate - redRate) >= 0.15) {
      const better = blueRate > redRate ? 'blue' : 'red';
      notes.push(`Clearly stronger on ${better} side (${pct(Math.max(blueRate, redRate))} vs ${pct(Math.min(blueRate, redRate))}).`);
    }
  }
  if ((profile.objectiveRates?.firstTower ?? 0) >= 0.6) notes.push('Contests the first tower early - expect lane priority drafts, not scaling lanes.');
  if ((profile.objectiveRates?.firstTower ?? 0) <= 0.35) notes.push('Frequently gives up the first tower; they trade it for map tempo elsewhere.');
  if ((profile.objectiveRates?.firstBlood ?? 0) >= 0.6) notes.push('High first-blood rate: they invade or level-2 gank, so a safe level 1 matters.');
  if ((profile.avgGold15Diff ?? 0) >= 800) notes.push('Reliably ahead at 15 minutes - they win the early map, so avoid even lanes.');
  if ((profile.avgGold15Diff ?? 0) <= -800) notes.push('Behind at 15 minutes most games - they come back through mid-game fights.');
  if ((profile.avgDurationMin ?? 0) >= 33) notes.push('Plays long games; slow, control-oriented style.');
  if ((profile.avgDurationMin ?? 0) <= 29) notes.push('Closes fast or loses fast - early skirmish heavy.');
  if (profile.firstPicks?.length) {
    const top = profile.firstPicks[0];
    if (top.count >= 3) notes.push(`First-picks ${top.champion} in ${top.count} games - plan the answer or ban it.`);
  }
  if (profile.topBans?.length) {
    const top = profile.topBans[0];
    notes.push(`Bans ${top.champion} most often (${top.bans} times)${profile.bannedAgainst?.length ? `; opponents ban ${profile.bannedAgainst[0].champion} against them` : ''}.`);
  }
  if (profile.recentForm?.length) {
    const wins = profile.recentForm.reduce((sum, value) => sum + value, 0);
    notes.push(`Recent form: ${wins}-${profile.recentForm.length - wins} in the last ${profile.recentForm.length} games.`);
  }
  return notes;
}

/**
 * Ban and pick plan against one opponent.
 *
 * Bans target what they actually convert (pool share x their win rate) and what
 * their players are known for; picks lean on what has beaten them.
 */
/**
 * @param {TeamProfile|null} opponentProfile
 * @param {TeamProfile|null} ourProfile
 * @param {Stats|null} stats
 */
export function draftPlan(opponentProfile, ourProfile, stats) {
  if (!opponentProfile) return { bans: [], picks: [], notes: [] };
  const totalPicks = opponentProfile.championPool?.reduce((sum, row) => sum + row.picks, 0) || 1;
  const bans = (opponentProfile.championPool || [])
    .filter((row) => row.picks >= 2)
    .map((row) => {
      const stat = stats?.[row.champion];
      const share = row.picks / totalPicks;
      const winRate = stat?.picks ? stat.wins / stat.picks : 0.5;
      return { champion: row.champion, picks: row.picks, share, winRate, priority: share * 0.6 + winRate * 0.4 };
    })
    .sort((a, b) => b.priority - a.priority)
    .slice(0, 6);

  const theirBans = new Set((opponentProfile.topBans || []).map((row) => row.champion));
  const picks = (ourProfile?.championPool || [])
    .map((row) => {
      const stat = stats?.[row.champion];
      const winRate = stat?.picks ? stat.wins / stat.picks : 0.5;
      const banned = theirBans.has(row.champion);
      return { champion: row.champion, picks: row.picks, winRate, banned, priority: (banned ? 0.4 : 1) * winRate };
    })
    .filter((row) => row.picks >= 2)
    .sort((a, b) => b.priority - a.priority)
    .slice(0, 6);

  const notes = [];
  if (theirBans.size) notes.push(`They ban ${[...theirBans].slice(0, 3).join(', ')} - don't build the plan around those.`);
  if (bans.length) notes.push(`Their ${bans[0].champion} is the highest-value ban (${bans[0].picks} picks, ${pct(bans[0].winRate)} win rate).`);
  return { bans, picks, notes };
}

/**
 * @param {TeamProfile|null} profile
 * @param {{stats?: Stats, ourProfile?: TeamProfile|null}} [context]
 */
export function scoutingMarkdown(profile, { stats, ourProfile } = {}) {
  if (!profile) return '';
  const lines = [];
  lines.push(`# Scouting report - ${profile.name}`);
  lines.push('');
  lines.push(`**Sample:** ${profile.games} games across ${profile.leagues?.join(', ') || 'pro play'} (${(profile.patches || []).join(', ')})`);
  lines.push('');
  lines.push('## Snapshot');
  for (const kpi of kpis(profile)) lines.push(`- **${kpi.label}:** ${kpi.value} (${kpi.detail})`);
  lines.push('');
  lines.push('## Tendencies');
  for (const note of tendencies(profile)) lines.push(`- ${note}`);
  lines.push('');
  lines.push('## Champion pool by role');
  for (const group of championPoolByRole(profile)) {
    lines.push(`- **${group.role}:** ${group.champions.map((row) => `${row.champion} (${row.picks})`).join(', ')}`);
  }
  lines.push('');
  const plan = draftPlan(profile, ourProfile, stats);
  lines.push('## Draft plan');
  lines.push(`Bans: ${plan.bans.map((row) => `${row.champion} (${Math.round(row.share * 100)}% of their picks)`).join(', ') || '-'}`);
  lines.push(`Comfort picks: ${plan.picks.map((row) => `${row.champion}${row.banned ? ' (they ban it)' : ''}`).join(', ') || '-'}`);
  for (const note of plan.notes) lines.push(`- ${note}`);
  lines.push('');
  lines.push(`_Generated by Draftline from ${profile.games} GRID-recorded pro games._`);
  return lines.join('\n');
}
