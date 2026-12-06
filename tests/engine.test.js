import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createSeries, currentStep, applyChampion, isLegal, undo, completeGame,
  isGameComplete, seriesScore, isSeriesOver, DRAFT_ORDER, consumedChampions, openRoles, currentGame,
} from '../web/js/engine.js';

const fill = (series, names) => names.reduce((state, name) => applyChampion(state, name), series);
const twenty = Array.from({ length: 20 }, (_, index) => `C${index}`);

test('draft order is the standard pro sequence', () => {
  assert.equal(DRAFT_ORDER.length, 20);
  assert.deepEqual(DRAFT_ORDER.slice(0, 6).map((s) => s.side[0] + s.action[0]).join(' '), 'bb rb bb rb bb rb');
  assert.deepEqual(DRAFT_ORDER.slice(6, 12).map((s) => s.side[0] + s.action[0]).join(' '), 'bp rp rp bp bp rp');
  assert.deepEqual(DRAFT_ORDER.slice(12, 16).map((s) => s.side[0] + s.action[0]).join(' '), 'rb bb rb bb');
});

test('a full board completes and reopens the next game', () => {
  let series = createSeries({ format: 'BO3', fearless: 'picks' });
  series = fill(series, twenty);
  assert.equal(isGameComplete(series), true);
  assert.equal(currentStep(series), null);
  series = completeGame(series, 'blue');
  assert.equal(series.activeGame, 2);
  assert.deepEqual(seriesScore(series), { blue: 1, red: 0 });
  assert.equal(isSeriesOver(series), false);
});

test('fearless picks: a champion picked in game 1 is gone in game 2', () => {
  let series = createSeries({ format: 'BO3', fearless: 'picks' });
  const pickStep = DRAFT_ORDER.findIndex((step) => step.action === 'pick');
  series = fill(series, [...Array(pickStep).fill(null).map((_, i) => `B${i}`), 'Azir']);
  series = fill(series, [...Array(19 - pickStep).fill(null).map((_, i) => `X${i}`)]);
  assert.equal(isGameComplete(series), true);
  series = completeGame(series, 'red');
  assert.equal(isLegal(series, 'Azir'), false);
  // A champion that was only banned in game 1 is still pickable in picks mode.
  const bannedInGame1 = series.games[0].steps.find((step) => step.action === 'ban').champion;
  assert.equal(isLegal(series, bannedInGame1), true);
});

test('hard fearless also removes champions banned in earlier games', () => {
  let series = createSeries({ format: 'BO3', fearless: 'picks-bans' });
  series = fill(series, twenty);
  const banned = series.games[0].steps.find((step) => step.action === 'ban').champion;
  series = completeGame(series, 'blue');
  assert.equal(isLegal(series, banned), false);
});

test('fearless off: the pool resets every game', () => {
  let series = createSeries({ format: 'BO3', fearless: 'off' });
  series = fill(series, twenty);
  const picked = series.games[0].steps.find((step) => step.action === 'pick').champion;
  series = completeGame(series, 'blue');
  assert.equal(isLegal(series, picked), true);
});

test('champions used on the current board cannot be reused on it', () => {
  let series = createSeries({ fearless: 'off' });
  series = applyChampion(series, 'Vi');
  assert.equal(isLegal(series, 'Vi'), false);
  assert.equal(consumedChampions(series).get('Vi').reason, 'banned this game');
});

test('undo steps back through a completed game boundary', () => {
  let series = createSeries({ format: 'BO3', fearless: 'picks' });
  series = fill(series, twenty);
  series = completeGame(series, 'blue');
  series = applyChampion(series, 'Jinx');
  assert.equal(currentGame(series).steps.length, 1);
  series = undo(series);
  assert.equal(currentGame(series).steps.length, 0);
  series = undo(series);
  assert.equal(series.activeGame, 1);
  assert.equal(currentGame(series).steps.length, 19);
});

test('a best of three ends at two wins', () => {
  let series = createSeries({ format: 'BO3', fearless: 'picks' });
  series = fill(series, twenty);
  series = completeGame(series, 'blue');
  series = fill(series, twenty.map((name) => `${name}-g2`));
  series = completeGame(series, 'blue');
  assert.equal(isSeriesOver(series), true);
  assert.deepEqual(seriesScore(series), { blue: 2, red: 0 });
});

test('roles fill up as a side picks', () => {
  let series = createSeries({ format: 'BO1', fearless: 'picks' });
  series = fill(series, ['B1', 'B2', 'B3', 'B4', 'B5', 'B6']); // ban phase
  series = applyChampion(series, 'Vi', { role: 'JUNGLE' }); // blue pick 1
  series = applyChampion(series, 'Azir'); // red pick 1
  series = applyChampion(series, 'Jinx'); // red pick 2
  series = applyChampion(series, 'Gnar', { role: 'TOP' }); // blue pick 2
  series = applyChampion(series, 'Lulu', { role: 'SUPPORT' }); // blue pick 3
  const open = openRoles(currentGame(series), 'blue');
  assert.deepEqual(open, ['MIDDLE', 'BOTTOM']);
});

test('illegal picks are rejected with an error', () => {
  let series = createSeries({ fearless: 'off' });
  series = applyChampion(series, 'Vi');
  assert.throws(() => applyChampion(series, 'Vi'), /not available/);
});
