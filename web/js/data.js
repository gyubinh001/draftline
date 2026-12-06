/**
 * Data loading for Draftline.
 *
 * The app ships with static aggregates (see pipeline/aggregate.py); nothing here
 * talks to a server, so the whole product can be hosted on any static host.
 */
/**
 * @typedef {Object} DraftGame
 * @property {string} seriesId
 * @property {number} game
 * @property {string} date
 * @property {string} event
 * @property {string} stage
 * @property {string} patch
 * @property {'blue'|'red'} winner
 * @property {{blue: string, red: string}} teams
 * @property {{order: number, side: string, champion: string, role: string|null}[]} picks
 * @property {{order: number, side: string, champion: string}[]} bans
 */

/**
 * @typedef {Object} Data
 * @property {{generatedAt: string, coverage: {games: number, series: number, leagues: string[], patches: string[], firstGame: string, lastGame: string}, counts: {champions: number, teams: number, matchupPairs: number, synergyPairs: number, draftReplays: number}}} manifest
 * @property {{patch: string, roles: string[], count: number, champions: {id: string, name: string, positions: string[], positionSource: string, art: string}[]}} championsDoc
 * @property {Map<string, {id: string, name: string, positions: string[], art: string}>} championMeta
 * @property {{id: string, name: string, positions: string[], art: string}[]} championList
 * @property {Object<string, import('./scouting.js').ChampionStat>} stats
 * @property {Object<string, import('./scouting.js').TeamProfile>} teamProfiles
 * @property {import('./scouting.js').TeamProfile[]} teams
 * @property {{a: string, b: string, role: string, games: number, aWins: number}[]} matchups
 * @property {{a: string, b: string, games: number, wins: number}[]} synergies
 * @property {DraftGame[]} drafts
 * @property {string} patch
 */

const FILES = [
  'manifest.json',
  'champions.json',
  'champion_stats.json',
  'team_profiles.json',
  'matchups.json',
  'synergies.json',
  'drafts.json',
];

/** @returns {Promise<Data>} */
export async function loadData(base = 'data/') {
  const responses = await Promise.all(FILES.map((name) => fetch(`${base}${name}`, { cache: 'no-cache' })));
  const missing = responses.find((response) => !response.ok);
  if (missing) throw new Error(`Could not load ${missing.url} (${missing.status})`);
  const payloads = await Promise.all(responses.map((response) => response.json()));
  const [manifest, championsDoc, stats, teamProfiles, matchups, synergies, drafts] = payloads;

  const championMeta = new Map(championsDoc.champions.map((champ) => [champ.name, champ]));
  const championList = [...championsDoc.champions].sort((a, b) => a.name.localeCompare(b.name));
  const teams = Object.values(teamProfiles).sort((a, b) => b.games - a.games);

  return {
    manifest,
    championsDoc,
    championMeta,
    championList,
    stats,
    teamProfiles,
    teams,
    matchups,
    synergies,
    drafts,
    patch: championsDoc.patch,
  };
}
