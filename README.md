# Draftline

**A Fearless Draft room and scouting workspace for professional League of Legends.**
Built for the *Cloud9 x JetBrains: Sky's The Limit* hackathon, Category 2 — *Macro Scouting & Draft Management System*.

**[Live demo](https://gyubinh001.github.io/draftline/)** · **[2-minute demo video](https://youtu.be/LTjSgJKBqDc)** · **[Devpost submission](https://devpost.com/software/draftline-e8dsu1)** · MIT licensed

Draftline replaces the spreadsheet-and-Discord workflow a pro coaching staff uses during a best-of-three or best-of-five. It runs the draft board with real Fearless rules, keeps the series state honest, and puts the numbers a coach actually needs (presence, lane matchups, pair synergy, opponent pool, fearless resource cost) on screen at the moment of the pick — with the reasoning attached to every suggestion.

![Draft room](docs/screenshots/03-draft-with-teams.png)

## The problem

Since Fearless Draft arrived in the LCK/LPL and then LEC/LCS, a series is no longer three independent drafts. Game 2 inherits a smaller champion pool, Game 3 inherits a smaller one still, and the coach has to decide *when* to spend a comfort pick. Teams track this in sheets that go stale the moment the first game ends, then rebuild the board by hand for the next game.

Draftline makes the series the unit of work:

- one board per game, all linked by a ledger of what each side has already burned;
- the official pro draft order (6 bans → 6 picks → 4 bans → 4 picks), Bo1/Bo3/Bo5;
- three Fearless modes so the tool matches each league's rulebook;
- suggestions computed from **1,680 professional games** recorded by GRID, not from a static tier list.

## What it does

### 1. Draft room
- Standard professional pick/ban order with per-step side highlighting and undo.
- Fearless ledger per side, with three modes:
  - **Off** — clean pool every game (regular season rules).
  - **Fearless picks** — a champion picked in an earlier game cannot be picked again (LCK, LPL).
  - **Hard fearless** — champions picked *or banned* in an earlier game are gone (LEC, LCS).
- Side swap, series score, and game-by-game winner recording.

### 2. Explainable recommendations
Every suggestion is a weighted sum of parts, and every part is printed under the champion:

| Part | Pick weight | Ban weight | Where it comes from |
|---|---|---|---|
| Meta strength | 0.28 | 0.26 | presence + shrunk win rate (league / 120-day window aware) |
| Role fit | 0.22 | — | champion's played positions vs the roles still open |
| Lane matchups | 0.18 | — | champion-vs-champion results in the same role (804 pairs) |
| Pair synergy | 0.12 | — | same-team win rate of the champion with your picks (1,822 pairs) |
| Team comfort | 0.12 | — | share of your team's historical picks |
| Flex value | 0.08 | — | multi-role champions, discounted early in a Fearless series |
| Deny value | 0.10 | 0.34 | how much of the opponent's pool this champion is |
| Matchup threat | — | 0.22 | how the champion fares against the roles you still have to fill |
| Ban priority | — | 0.18 | ban-to-pick ratio in its presence |

Win rates are shrunk toward 50% while the sample is small (`(wins + 12) / (games + 24)`), so a 4–0 champion does not outrank a 180–160 one. Flex picks are deliberately discounted in Game 1 of a Fearless series: spending a two-role champion early costs a later game.

### 3. Scouting briefs
Pick an opponent and Draftline builds a one-page brief: record and side splits, first-blood/first-tower/gold@15 profile, five-champion pools per role, ban tendencies, what opponents ban against them, recent form — plus a Markdown export for the team channel.

### 4. Champion lab and replay library
- The full aggregate table behind the recommendations, filterable by league, role and 120-day window.
- 1,680 real professional drafts, searchable by team, event or champion, that load straight onto the board.

## Screenshots

| Draft room | Scouting |
|---|---|
| ![Draft](docs/screenshots/02-draft-in-progress.png) | ![Scouting](docs/screenshots/04-scouting.png) |

| Champion lab | Replay library |
|---|---|
| ![Lab](docs/screenshots/05-champion-lab.png) | ![Replay](docs/screenshots/06-replay-library.png) |

## Data

The analytics are built from the official GRID starter set for this hackathon
([`cloud9esports/stl-hackathon-2026-grid-starter`](https://github.com/cloud9esports/stl-hackathon-2026-grid-starter)):
745 LoL series from the 2025–2026 LCK, LEC, LCS and LTA seasons, event by event.

That data is licensed for building the hackathon project only, so **it is never committed here**. What is committed is the aggregate the app ships with:

```
data/manifest.json          coverage: 1,680 games, 735 series, 156 champions, 45 teams
data/champions.json         champion identity, art path, role priors
data/champion_stats.json    presence, win rate, roles, sides, first-pick, per league
data/team_profiles.json     45 team profiles (pools, objectives, tempo, form)
data/matchups.json          804 same-role champion matchups
data/synergies.json         1,822 same-team champion pairs
data/drafts.json            1,680 draft replays (champions, order, sides, winner)
```

To rebuild them you need the data locally:

```bash
git clone --filter=blob:none --sparse https://github.com/cloud9esports/stl-hackathon-2026-grid-starter.git
cd stl-hackathon-2026-grid-starter && git sparse-checkout set lol meta && cd ..
pip install zstandard requests
STL_DATA_DIR=../stl-hackathon-2026-grid-starter npm run build:data
```

Pipeline:

1. `pipeline/extract.py` — streams every `.zst` event feed, pulls pick/ban order, kills, towers, objectives, gold at 15:00 and duration per game, then attaches series metadata.
2. `pipeline/build_champions.py` — champion identity from Data Dragon; role priors from public champion metadata, with champions that have none yet inferred from the role slots their team compositions leave open.
3. `pipeline/aggregate.py` — roles per composition (best of 120 assignments), then every aggregate the UI reads.

60 of 1,740 parsed games (3.4%) were dropped as incomplete — remakes and feeds missing a game start. The manifest records the coverage and the drop count.

## JetBrains tooling

The project is a JetBrains WebStorm project: `.idea/` is committed on purpose (the hackathon asks for it as evidence), including the module config and a project dictionary.

WebStorm 2025.3 was used in two concrete ways:

1. **Project and inspection configuration** — the repository opens as a WebStorm project with `web/js`, `tests` and `pipeline` as source roots and `build/`, `node_modules/` excluded.
2. **WebStorm's CLI inspector** (`bin/inspect.sh`) was run over every application module. The raw XML reports are in [`docs/inspection/`](docs/inspection/) with a summary in [`docs/jetbrains-tools.md`](docs/jetbrains-tools.md). The first pass surfaced 67 unresolved property references across the analytics modules; adding the `TeamProfile`/`ChampionStat`/`Data` typedefs and deleting four unused exports brought the four core modules to zero problems.

## Running it

```bash
npm test            # 23 unit/integration tests (node:test)
npm run test:e2e    # headless Chromium: full board -> winner -> game 2 with Fearless lockout
npm run shots       # regenerate docs/screenshots/
npm run serve       # static server on http://localhost:8080
```

No build step, no dependencies at runtime: `index.html` loads ES modules and the JSON aggregates directly. Deploy by serving the repository root (GitHub Pages works as-is).

## Judges' 60-second tour

1. Open the [live demo](https://gyubinh001.github.io/draftline/). The board opens on a Bo3 with **Fearless picks (LCK / LPL)** selected and a ranked ban list on the right, each row printing its weighted parts and the sample behind them.
2. Pick **Our team** and **Opponent** (for example Cloud9 Kia vs Gen.G Esports). Bans and picks now come from the two teams' pools; every score bar stays labelled with the part that produced it.
3. Finish Game 1 (click a blue ban, then picks in order) and record the winner. Start Game 2: the champions picked in Game 1 are visibly locked out of both pools by the Fearless ledger.
4. Switch to **Scouting** for the opponent's one-page brief and its Markdown export; **Champion lab** and **Replay library** show the aggregates and the 1,680 drafts behind them.

## How the submission maps to the requirements

| Submission Specifics item | Where it is |
|---|---|
| Working project (link) | Live demo above — static site, no login, data loads directly |
| Code repository (public, MIT, license file at the root) | `https://github.com/gyubinh001/draftline` — [LICENSE](LICENSE) |
| Demo video (up to 3 minutes, public on YouTube) | `https://youtu.be/LTjSgJKBqDc` (2:09) |
| Methodology write-up | [`docs/methodology.md`](docs/methodology.md) |
| JetBrains tooling explanation | [`docs/jetbrains-tools.md`](docs/jetbrains-tools.md) — WebStorm 2025.3 project, `.idea/` committed, CLI inspections in `docs/inspection/` |
| Category | Category 2 (LoL): Macro Scouting & Draft Management System |
| Bonus prize: Best AI-Powered Workflow Story | [`AI_SHOWCASE.md`](AI_SHOWCASE.md) |

## Repository layout

```
index.html                 app shell
web/js/engine.js           draft rules: order, Fearless modes, series state
web/js/recommend.js        weighted recommendation model
web/js/scouting.js         team profiles → briefs and Markdown
web/js/data.js             static data loading + typedefs
web/js/app.js              views and interaction
tests/                     engine, recommendation and scouting tests
pipeline/                  GRID → aggregates (Python)
data/                      committable aggregates
docs/                      methodology, screenshots, inspection reports
```

## Honest limitations

- GRID does not record which player picked which champion, so roles are assigned per team composition from position priors rather than from the official role sheet.
- Matchup and synergy samples are thin for new champions (patch 16.x). The model shrinks them toward 50% and the UI prints the sample size.
- Draft order in the data is recorded as two sequences (bans, picks); the replay loader maps them onto the official phase order. A handful of feeds with irregular order stop loading rather than guessing.
- Player-level scouting (per-player pools) needs a player-champion mapping the dataset does not carry; team-level pools are used instead.

## License

MIT — see [LICENSE](LICENSE). Champion names and images belong to Riot Games and are used under Riot's developer policy; the GRID match data is not redistributed here. Third-party notices are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

---

Built by **Gyubin Hwang** ([@gyubinh001](https://github.com/gyubinh001)). Other work: the free [Release Confidence CLI](https://github.com/gyubinh001/release-confidence-cli) and the [Release Confidence Kit](https://gyubinh.gumroad.com/l/release-confidence-kit).
