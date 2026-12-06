# Methodology

## Who this is for

A professional League of Legends coaching staff — head coach, analyst, and the five players in the room during a series. Their job during a best-of-three is not to invent a draft from scratch; it is to (a) not lose the draft in the first ten seconds, and (b) spend the series' scarce resources (comfort picks, flex champions) in the right game.

Two things break that today:

1. **Fearless Draft turns a series into one long draft.** After Game 1, some of the pool is gone. Analysts rebuild the board by hand in a spreadsheet, usually while the previous game is still being reviewed.
2. **Prep material and the live draft are separate tools.** Scouting lives in a document, the board lives in a sheet, and neither knows what the other knows about the opponent.

Draftline puts the board, the rules, the opponent's tendencies and the numbers behind a suggestion in one screen.

## Data

Source: the official GRID starter set distributed for this hackathon — 745 LoL series from the 2025 and 2026 LCK, LEC, LCS and LTA seasons, recorded event by event.

Pipeline (`pipeline/`):

| Step | What it does | Output |
|---|---|---|
| `extract.py` | streams every `.zst` feed; buffers the pre-game draft, tracks the game clock, records picks/bans in order, kills, towers, first blood, dragons/heralds/grubs/barons, gold at 15:00, duration | `build/games.jsonl`, 1,740 games |
| `build_champions.py` | Data Dragon identity and art; role priors from public champion metadata; champions without metadata get a role inferred from the slots their team compositions leave open | `data/champions.json` |
| `aggregate.py` | role assignment per composition, then presence / win rate / side splits / first-pick / league splits, team profiles, same-role matchups, same-team pairs, replay index | six JSON files under `data/` |

1,680 of 1,740 games survive the completeness filter (exactly 10 picks and 10 bans, a recorded winner, both teams known). The 60 dropped games are remakes or feeds missing a game-start event; the manifest records them.

**Role assignment.** GRID does not say which player picked which champion, so roles are reconstructed: for each team composition the engine scores all 120 role assignments against the champions' position priors (natural role 1.0, secondary 0.8, off-role 0.1) and keeps the best. This is stated openly in the README because it is the main modelling assumption: team-level pools are exact, per-player pools are not.

## The recommendation model

For every champion that is still legal on the board, the model computes a weighted score from parts a coach can read. Nothing is hidden: the UI prints each part under the champion, and the weights are constants in `web/js/recommend.js` (`WEIGHTS`).

**Pick** — meta 0.28, role fit 0.22, lane matchup 0.18, pair synergy 0.12, team comfort 0.12, flex value 0.08, deny value 0.10.

**Ban** — opponent pool 0.34, meta 0.26, matchup threat 0.22, ban priority 0.18.

Design decisions that matter more than the arithmetic:

- **Shrinkage.** Win rates are pulled toward 50% with a 24-game prior. A 4–0 champion scores like a 52% champion, not an 100% one.
- **Presence is capped** at 900 picks+bans and enters the meta part at 45% weight, so a ban-heavy champion (68% presence, 53% win rate) still reads as strong without dominating.
- **Fearless cost is explicit.** Flex champions are discounted in Game 1 of a Bo3/Bo5 (`flex − 0.25`). A coach can see this and override it — the point is that the board says "this costs you a later game" instead of hiding it.
- **League awareness.** The league filter switches the meta part to that league's split (e.g. LCK only) and flags champions with fewer than three games there.
- **Draft-plan bans** are ranked by `share of opponent picks × their win rate`, which surfaces the champion an opponent actually converts rather than the champion that is banned most in general.

## How we validate it

- **Unit tests** for the rules that must never be wrong: the 20-step order, Fearless in all three modes across games, undo across a game boundary, series end conditions, role filling (`tests/engine.test.js`).
- **Integration tests against the shipped aggregates**: no consumed champion is ever suggested; role filters return only champions that play the role; a hard-fearless series keeps Game 1 out of Game 2 suggestions; ban suggestions overlap the opponent's real pool; weight vectors are published and sum near 1 (`tests/recommend.test.js`).
- **Report tests**: KPIs, pools, tendencies and the Markdown export are generated for a real team profile (`tests/scouting.test.js`).
- **UI smoke run**: a headless Chromium drives the real page, clicks through a draft, switches views, and fails on any console error (`scripts/shots.mjs`).

What this does *not* claim: that the weighted model beats a coach. It claims that the inputs are real, the reasoning is visible, and the rules are enforced without bookkeeping mistakes.

## Limitations and next steps

- Per-player pools need a player-champion mapping GRID does not carry; a manual scouting sheet import is the obvious next step.
- The matchup model is win-rate based, not lane-statistic based. GRID's event stream has positions and net worth, so a lane-delta model is feasible (positions are recorded per player every few seconds).
- Draftee-side strength (which side won with which composition) is currently a global prior; a per-team side model would sharpen Game 1 side selection.
- The app is offline-first static on purpose: a coaching staff on a tournament LAN should not depend on a backend being reachable during a draft.
