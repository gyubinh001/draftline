import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { scoutingMarkdown, kpis, tendencies, draftPlan, championPoolByRole } from '../web/js/scouting.js';

const read = (name) => JSON.parse(readFileSync(new URL(`../data/${name}`, import.meta.url)));
const stats = read('champion_stats.json');
const teams = Object.values(read('team_profiles.json'));

const team = teams.find((profile) => profile.leagues?.includes('LCK') && profile.games >= 20) || teams[0];

test('kpis expose the numbers a coach needs at a glance', () => {
  const cards = kpis(team);
  assert.equal(cards.length, 8);
  for (const card of cards) {
    assert.ok(card.label && card.value !== undefined);
  }
});

test('champion pool groups by role and never exceeds five champions', () => {
  const groups = championPoolByRole(team);
  assert.ok(groups.length >= 4);
  for (const group of groups) assert.ok(group.champions.length <= 5);
});

test('tendencies read from the profile instead of being generic', () => {
  const notes = tendencies(team);
  assert.ok(notes.length >= 2);
  assert.ok(notes.some((note) => /first tower|gold|form|bans|First-picks/i.test(note)));
});

test('draft plan bans what the opponent converts', () => {
  const plan = draftPlan(team, teams[0], stats);
  assert.ok(plan.bans.length > 0);
  assert.ok(plan.bans[0].share > 0);
  for (let index = 1; index < plan.bans.length; index += 1) {
    assert.ok(plan.bans[index - 1].priority >= plan.bans[index].priority);
  }
});

test('markdown export is complete and self-contained', () => {
  const markdown = scoutingMarkdown(team, { stats, ourProfile: teams[0] });
  assert.ok(markdown.startsWith(`# Scouting report - ${team.name}`));
  assert.ok(markdown.includes('## Snapshot'));
  assert.ok(markdown.includes('## Tendencies'));
  assert.ok(markdown.includes('## Draft plan'));
  assert.ok(markdown.includes(`${team.games} GRID-recorded`));
});
