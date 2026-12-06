/**
 * Draftline - draft rules engine.
 *
 * Pure functions over a plain series state object, so the whole draft model can
 * be unit tested without a browser (see tests/engine.test.js).
 *
 * A series holds one board per game. Pro draft order, side swaps and Fearless
 * Draft (a champion picked, and in "hard" mode also banned, in an earlier game
 * of the series is gone for the rest of it) are all enforced here.
 */

export const ROLES = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'SUPPORT'];
export const ROLE_LABEL = {
  TOP: 'Top',
  JUNGLE: 'Jungle',
  MIDDLE: 'Mid',
  BOTTOM: 'Bot',
  SUPPORT: 'Support',
};

/** Standard professional draft order: 6 bans, 6 picks, 4 bans, 4 picks. */
export const DRAFT_ORDER = Object.freeze([
  { side: 'blue', action: 'ban' },
  { side: 'red', action: 'ban' },
  { side: 'blue', action: 'ban' },
  { side: 'red', action: 'ban' },
  { side: 'blue', action: 'ban' },
  { side: 'red', action: 'ban' },
  { side: 'blue', action: 'pick' },
  { side: 'red', action: 'pick' },
  { side: 'red', action: 'pick' },
  { side: 'blue', action: 'pick' },
  { side: 'blue', action: 'pick' },
  { side: 'red', action: 'pick' },
  { side: 'red', action: 'ban' },
  { side: 'blue', action: 'ban' },
  { side: 'red', action: 'ban' },
  { side: 'blue', action: 'ban' },
  { side: 'red', action: 'pick' },
  { side: 'blue', action: 'pick' },
  { side: 'blue', action: 'pick' },
  { side: 'red', action: 'pick' },
]);

export const FORMATS = {
  BO1: { label: 'Best of 1', winsNeeded: 1 },
  BO3: { label: 'Best of 3', winsNeeded: 2 },
  BO5: { label: 'Best of 5', winsNeeded: 3 },
};

export const FEARLESS_MODES = {
  off: {
    label: 'Fearless off',
    detail: 'Every game starts from a clean pool (regular season rules).',
  },
  picks: {
    label: 'Fearless picks',
    detail: 'Champions picked in an earlier game cannot be picked again (LCK, LPL).',
  },
  'picks-bans': {
    label: 'Hard fearless',
    detail: 'Champions picked or banned in an earlier game are gone for the series (LEC, LCS).',
  },
};

let idCounter = 0;
const nextId = (prefix) => `${prefix}-${Date.now().toString(36)}-${(idCounter += 1)}`;

/**
 * @param {{format?: string, fearless?: string, teamA?: object|null, teamB?: object|null, firstSide?: string}} config
 */
export function createSeries(config = {}) {
  const format = config.format in FORMATS ? config.format : 'BO3';
  const fearless = config.fearless in FEARLESS_MODES ? config.fearless : 'picks';
  const firstSide = config.firstSide === 'red' ? 'red' : 'blue';
  return {
    id: nextId('series'),
    createdAt: new Date().toISOString(),
    format,
    fearless,
    firstSide,
    // teamA always opens on `firstSide`; sides alternate every game.
    teams: {
      blue: firstSide === 'blue' ? config.teamA || null : config.teamB || null,
      red: firstSide === 'blue' ? config.teamB || null : config.teamA || null,
    },
    teamAId: config.teamA?.id ?? null,
    teamBId: config.teamB?.id ?? null,
    games: [createGame(1)],
    activeGame: 1,
  };
}

function createGame(number) {
  return { number, steps: [], winner: null };
}

export function cloneSeries(series) {
  return JSON.parse(JSON.stringify(series));
}

export function currentGame(series) {
  return series.games.find((game) => game.number === series.activeGame) || series.games[series.games.length - 1];
}

export function currentStep(series) {
  const game = currentGame(series);
  if (!game || game.winner) return null;
  const step = DRAFT_ORDER[game.steps.length];
  return step ? { ...step, index: game.steps.length, gameNumber: game.number } : null;
}

/**
 * Champions that cannot be picked or banned on the current board:
 * everything already used in this game plus, in Fearless mode, everything a
 * previous game of the series consumed.
 */
export function consumedChampions(series, { forAction = 'pick' } = {}) {
  const consumed = new Map();
  const priorGames = series.games.filter((game) => game.number < series.activeGame);
  if (series.fearless !== 'off') {
    for (const game of priorGames) {
      for (const step of game.steps) {
        if (step.action === 'ban' && series.fearless !== 'picks-bans') continue;
        consumed.set(step.champion, {
          reason: series.fearless === 'picks-bans'
            ? step.action === 'ban' ? 'banned in game ' + game.number : 'picked in game ' + game.number
            : 'picked in game ' + game.number,
          game: game.number,
          action: step.action,
        });
      }
    }
  }
  const game = currentGame(series);
  for (const step of game.steps) {
    if (!consumed.has(step.champion)) {
      consumed.set(step.champion, { reason: step.action === 'ban' ? 'banned this game' : 'picked this game', game: game.number, action: step.action });
    }
  }
  // In a hard-fearless series, bans from earlier games also block bans - that is
  // the whole point of the mode. Everything above already covers it.
  void forAction;
  return consumed;
}

export function isLegal(series, champion) {
  if (!currentStep(series)) return false;
  return !consumedChampions(series).has(champion);
}

/** Apply a champion to the current step and return a new series. */
export function applyChampion(series, champion, meta = {}) {
  const step = currentStep(series);
  if (!step) throw new Error('draft is complete');
  if (!isLegal(series, champion)) throw new Error(`${champion} is not available`);
  const next = cloneSeries(series);
  const game = currentGame(next);
  game.steps.push({
    action: step.action,
    side: step.side,
    champion,
    role: meta.role ?? null,
    at: Date.now(),
  });
  return next;
}

export function undo(series) {
  const next = cloneSeries(series);
  const game = currentGame(next);
  if (game.winner) {
    game.winner = null;
    return next;
  }
  // If the board is empty and there is an earlier game, step back into it.
  if (!game.steps.length && next.games.length > 1) {
    next.games.pop();
    next.activeGame = next.games.length;
    const previous = currentGame(next);
    previous.winner = null;
    previous.steps.pop();
    return next;
  }
  game.steps.pop();
  return next;
}

export function picksOf(game, side) {
  return game.steps.filter((step) => step.action === 'pick' && step.side === side);
}

export function bansOf(game, side) {
  return game.steps.filter((step) => step.action === 'ban' && step.side === side);
}

export function openRoles(game, side) {
  const taken = new Set(picksOf(game, side).map((step) => step.role).filter(Boolean));
  return ROLES.filter((role) => !taken.has(role));
}

export function isGameComplete(series) {
  const game = currentGame(series);
  return Boolean(game && game.steps.length >= DRAFT_ORDER.length);
}

/** Record the winner of the current game; returns the series with the next game opened. */
export function completeGame(series, winnerSide) {
  if (!isGameComplete(series)) throw new Error('draft is not finished');
  if (winnerSide !== 'blue' && winnerSide !== 'red') throw new Error('unknown side');
  const next = cloneSeries(series);
  const game = currentGame(next);
  game.winner = winnerSide;
  if (isSeriesOver(next)) return next;
  const number = game.number + 1;
  next.games.push(createGame(number));
  next.activeGame = number;
  return next;
}

export function seriesScore(series) {
  const score = { blue: 0, red: 0 };
  for (const game of series.games) {
    if (game.winner) score[game.winner] += 1;
  }
  return score;
}

export function winsNeeded(series) {
  return FORMATS[series.format].winsNeeded;
}

export function isSeriesOver(series) {
  const score = seriesScore(series);
  const need = winsNeeded(series);
  return score.blue >= need || score.red >= need;
}

export function seriesWinnerSide(series) {
  if (!isSeriesOver(series)) return null;
  const score = seriesScore(series);
  const need = winsNeeded(series);
  return score.blue >= need ? 'blue' : 'red';
}

/** Fearless resource view: what each side has burned so far, for planning later games. */
export function fearlessLedger(series) {
  const ledger = { blue: [], red: [] };
  for (const game of series.games) {
    for (const step of game.steps) {
      if (series.fearless === 'off') continue;
      if (step.action === 'ban' && series.fearless !== 'picks-bans') continue;
      ledger[step.side].push({ champion: step.champion, action: step.action, game: game.number });
    }
  }
  return ledger;
}

export function stepLabel(step) {
  if (!step) return 'Draft complete';
  const sideLabel = step.side === 'blue' ? 'Blue' : 'Red';
  const count = DRAFT_ORDER.slice(0, step.index + 1).filter(
    (item) => item.side === step.side && item.action === step.action,
  ).length;
  return `${sideLabel} ${step.action} ${count}`;
}
