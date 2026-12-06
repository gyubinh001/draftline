![Draftline draft room](https://raw.githubusercontent.com/gyubinh001/draftline/main/docs/screenshots/03-draft-with-teams.png)

**Draftline** is a draft room and scouting workspace for a professional League of Legends coaching staff. It runs the real Fearless Draft rules, keeps the series ledger honest across games, and attaches the evidence to every pick and ban it suggests.

- Live demo: **https://gyubinh001.github.io/draftline/**
- Source (MIT): **https://github.com/gyubinh001/draftline**
- Demo video: **https://youtu.be/LTjSgJKBqDc**

## Inspiration

Fearless Draft turned a best-of-three into one long draft. Every champion picked in Game 1 is gone in Game 2, Game 3 inherits a smaller pool again, and the coach has to decide *when* to spend a comfort pick. Today that ledger is rebuilt by hand in a spreadsheet between games, and the prep document never talks to the live board.

Draftline makes the series the unit of work instead of the game.

## What it does

- **Official pro draft order** — 6 bans → 6 picks → 4 bans → 4 picks, for Bo1 / Bo3 / Bo5, with per-step side highlighting and undo.
- **Three Fearless rulebooks** — off (clean pool each game), *Fearless picks* (a champion picked earlier cannot be picked again — LCK/LPL), and *hard Fearless* (picked or banned champions are gone — LEC/LCS).
- **A fearless ledger per side** that carries across games and refuses illegal picks; Game 2 opens with Game 1's champions visibly locked out of the pool.
- **Explainable recommendations** — each suggestion is a weighted sum of parts: meta strength (presence + shrunk win rate), role fit, lane matchups, pair synergy, team comfort, flex cost and deny value for picks; meta, deny, matchup threat and ban priority for bans. The bars under each champion show what each part contributes, and the line prints the evidence (sample sizes included).
- **Opponent scouting briefs** — pick an opponent and get a one-page brief: record and side splits, first blood / first tower / gold@15 profile, champion pools by role, ban tendencies, recent form, plus a Markdown export for the team channel.
- **Champion lab and replay library** — the full aggregate table behind the model (filterable by league, role and 120-day window) and 1,680 real professional drafts that load straight onto the board.

## How we built it

GRID's hackathon starter set (745 LoL series, 2025–2026 LCK / LEC / LCS / LTA) is parsed event by event into **1,680 complete games**: pick and ban order, kills, towers, objectives, gold at 15:00 and duration. A Python pipeline aggregates that into the JSON the app ships with — champion presence and win rates per role and side, 804 same-role matchups, 1,822 same-team pairs, 45 team profiles and a replay index. The licensed match data is never committed; only the aggregates are.

The draft rules live in a pure module with 23 tests, the recommendation model is a published weighted sum with sample-size shrinkage, and the UI is plain ES modules — no framework, no build step, no runtime dependency.

It is a real **JetBrains WebStorm 2025.3** project: the `.idea/` configuration (module, source roots, ES6 language level, project dictionary) is committed on purpose, and WebStorm's CLI inspector was run over every application module with the reports committed in `docs/inspection/`.

## Challenges we ran into

- GRID records the draft as two sequences (bans, picks) that both happen *before* the game-start event. Attaching them to the right game needed a pick-count histogram and a buffer.
- The feeds carry no player–champion mapping, so roles are reconstructed from position priors over 120 assignments per composition. That decision removed per-player pools from scope — it is documented rather than faked.
- A real logic bug, `if (!picks + bans)` (operator precedence), made every meta score zero. Identical score bars on every recommendation is how it was caught; a unit test now covers it.
- While recording the demo we found a feed with a broken clock (16,045,080 s for one game) dragging a team's average game length to "2189.7m". The pipeline now ignores implausible durations, and the KPI reads 33.4m.

## What we learned

Fearless Draft is a resource-management problem, not a pick-list problem: the interesting number is what a pick costs you later. Shrinking small samples toward 50% matters more than the model — a 4–0 champion must not outrank a 180–160 one. And explainability is a feature: a coach will not follow a suggestion they cannot argue with.

## What's next

Player-level pools via a scout-sheet import; lane deltas from GRID's per-player position and net-worth stream; per-team side-selection modelling for Game 1.

## Built With

`javascript` · `es-modules` · `python` · `node.js` · `webstorm` · `jetbrains` · `grid-esports` · `riot-data-dragon` · `github-pages`

## Try it

- **Live demo** — https://gyubinh001.github.io/draftline/ (static app; the JSON aggregates load directly)
- **Source** — https://github.com/gyubinh001/draftline (MIT)
- **Methodology** — https://github.com/gyubinh001/draftline/blob/main/docs/methodology.md
- **JetBrains tooling write-up** — https://github.com/gyubinh001/draftline/blob/main/docs/jetbrains-tools.md
- **AI workflow** — https://github.com/gyubinh001/draftline/blob/main/AI_SHOWCASE.md
