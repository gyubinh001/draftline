import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSeries, applyChampion, completeGame, DRAFT_ORDER } from '../web/js/engine.js';
import { recommend, metaStrength, shrunkWinRate, WEIGHTS } from '../web/js/recommend.js';

const read = (name) => JSON.parse(readFileSync(new URL(`../data/${name}`, import.meta.url)));

const championsDoc = read('champions.json');
const stats = read('champion_stats.json');
const teamProfiles = read('team_profiles.json');
const matchups = read('matchups.json');
const synergies = read('synergies.json');

const data = {
  stats,
  teamProfiles,
  matchups,
  synergies,
  championMeta: new Map(championsDoc.champions.map((champ) => [champ.name, champ])),
};

const runBans = (series, prefix = 'Ban') =>
  DRAFT_ORDER.slice(0, 6).reduce((state, _step, index) => applyChampion(state, `${prefix}${index}`), series);

test('shrunk win rate pulls small samples toward 50%', () => {
  assert.ok(Math.abs(shrunkWinRate(10, 20, 40) - 0.5) < 0.001);
  assert.ok(shrunkWinRate(8, 10, 40) > 0.55 && shrunkWinRate(8, 10, 40) < 0.65);
});

test('meta strength separates high-presence champions from fringe picks', () => {
  const top = metaStrength(stats.Varus, { league: 'ALL' });
  const fringe = metaStrength({ picks: 1, wins: 0, bans: 1, presence: 0.001 }, { league: 'ALL' });
  assert.ok(top > fringe, `${top} should beat ${fringe}`);
});

test('a champion already on the board is never suggested', () => {
  let series = createSeries({ format: 'BO3', fearless: 'picks' });
  series = applyChampion(series, 'Vi');
  series = applyChampion(series, 'Azir');
  const result = recommend(series, data, { limit: 30 });
  const names = result.candidates.map((candidate) => candidate.champion);
  assert.ok(!names.includes('Vi'));
  assert.ok(!names.includes('Azir'));
  assert.equal(result.step.action, 'ban');
});

test('pick suggestions carry explanations and a usable score', () => {
  let series = createSeries({ format: 'BO3', fearless: 'picks' });
  series = runBans(series);
  const result = recommend(series, data, { limit: 15 });
  assert.equal(result.step.action, 'pick');
  assert.ok(result.candidates.length > 0);
  for (const candidate of result.candidates) {
    assert.ok(candidate.reasons.length > 0, `${candidate.champion} has no explanation`);
    assert.ok(candidate.score > 0 && candidate.score <= 1);
  }
  assert.ok((stats[result.candidates[0].champion]?.picks ?? 0) > 0);
});

test('role filter only returns champions that play the role', () => {
  let series = createSeries({ format: 'BO3', fearless: 'picks' });
  series = runBans(series, 'B');
  const result = recommend(series, data, { role: 'SUPPORT', limit: 25 });
  assert.ok(result.candidates.length > 0);
  for (const candidate of result.candidates) {
    assert.ok(data.championMeta.get(candidate.champion).positions.includes('SUPPORT'));
  }
});

test('ban suggestions reward what the opponent actually plays', () => {
  const lckTeam = Object.values(teamProfiles).find((team) => team.leagues?.includes('LCK') && team.games >= 15);
  assert.ok(lckTeam, 'expected at least one LCK team profile');
  let series = createSeries({ format: 'BO3', fearless: 'picks', opponentTeamId: lckTeam.id });
  const result = recommend(series, data, { opponentTeamId: lckTeam.id, limit: 20 });
  assert.equal(result.step.action, 'ban');
  const enemyPool = new Set(lckTeam.championPool.map((row) => row.champion));
  const overlapping = result.candidates.filter((candidate) => enemyPool.has(candidate.champion));
  assert.ok(overlapping.length >= 5, 'their pool should show up in ban suggestions');
  assert.ok(result.candidates[0].parts.some((part) => part.key === 'deny'));
});

test('weights are published per action', () => {
  for (const action of ['pick', 'ban']) {
    const total = Object.values(WEIGHTS[action]).reduce((sum, value) => sum + value, 0);
    assert.ok(total > 0.9 && total < 1.15, `${action} weights sum to ${total}`);
  }
});

test('hard fearless keeps every earlier game out of later suggestions', () => {
  let series = createSeries({ format: 'BO3', fearless: 'picks-bans' });
  series = DRAFT_ORDER.reduce((state, _step, index) => applyChampion(state, `Used${index}`), series);
  series = completeGame(series, 'blue');
  const result = recommend(series, data, { limit: 250 });
  assert.ok(result.candidates.length > 0);
  const used = new Set(series.games[0].steps.map((step) => step.champion));
  for (const candidate of result.candidates) {
    assert.ok(!used.has(candidate.champion), `${candidate.champion} should be gone`);
  }
});
