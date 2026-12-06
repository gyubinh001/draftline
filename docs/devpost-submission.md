# Devpost submission draft

Working draft for the Cloud9 x JetBrains submission form. Nothing here is submitted yet.

## Basics

- **Project name:** Draftline
- **Tagline:** The Fearless Draft room for pro League of Legends — rules, scouting and explainable picks in one board.
- **Category:** Category 2 (LoL) — Macro Scouting & Draft Management System
- **Built with:** WebStorm, JavaScript (native ES modules), Python (data pipeline), GRID match data, Data Dragon

## Inspiration

Fearless Draft turned a best-of-three into one long draft: every champion picked in Game 1 is gone in Game 2, and coaches rebuild that ledger by hand in a spreadsheet between games. Prep documents and the live board never talk to each other.

## What it does

- Runs the official pro draft order (6 bans → 6 picks → 4 bans → 4 picks) for Bo1/Bo3/Bo5, with three Fearless rulebooks (off / picks-only / hard).
- Keeps a per-side fearless ledger across the series and refuses illegal picks.
- Suggests picks and bans with the reasoning printed under each champion: presence, shrunk win rate, open-role fit, lane matchup record, pair synergy, your team's comfort, flex cost, and how much of the opponent's pool the champion is.
- Builds an opponent scouting brief (side splits, objectives, gold@15, pools by role, ban tendencies, form) and exports it as Markdown.
- Ships a champion lab with the full aggregate table and a replay library of 1,680 real professional drafts.

## How we built it

GRID's starter data (745 LoL series, 2025–2026 LCK/LEC/LCS/LTA) is parsed event by event into 1,680 complete games: picks and bans in order, kills, towers, objectives, gold at 15:00, duration. A Python pipeline aggregates that into the JSON the app ships with — champion presence and win rates per role and side, same-role matchups, same-team pairs, 45 team profiles and a replay index.

The draft rules live in a pure module with 23 tests; the recommendation model is a published weighted sum with sample-size shrinkage; the UI is plain ES modules, no framework, no runtime dependency.

Built in JetBrains WebStorm 2025.3 with its CLI inspector run over every module (reports committed in `docs/inspection/`).

## Challenges

- GRID records the draft as two sequences (bans, picks) that both happen *before* the game-start event — attaching them to the right game took a pick-count histogram to notice and a buffer to fix.
- The feeds carry no player-champion mapping, so roles are reconstructed from position priors over 120 assignments per composition. That decision removed per-player pools from scope; it is documented rather than faked.
- A real bug (`if (!picks + bans)`, operator precedence) made every meta score zero; the score bars were identical, which is how it was caught.

## What's next

Player-level pools via a scout-sheet import; lane deltas from GRID's per-player position and net-worth stream; per-team side-selection modelling for Game 1.

## Bonus: AI workflow story

See `AI_SHOWCASE.md` in the repository for the full account of building this with an AI coding agent inside WebStorm.
