# AI-powered workflow story — how Draftline was built

*Bonus prize submission: Best AI-Powered Workflow Story.*

Draftline was built by one person working with an AI coding agent, inside a JetBrains WebStorm project, in roughly a day of wall-clock time. This is the honest account of what that workflow looked like, what the IDE and the agent each did well, and where the seams were.

## The setup

- **IDE:** JetBrains WebStorm 2025.3, project committed with its `.idea` folder.
- **Agent:** an autonomous coding assistant running shell, file and browser tools on a Linux box, with the WebStorm CLI inspector available to it.
- **Constraint that shaped everything:** no Node, no Java, no root on the build machine at the start. The first hour was environment work (Node from the official tarball, WebStorm unpacked, Debian libraries for a headless Chromium), not product work.

## The workflow that actually worked

**1. Let the data decide the product.** Before any UI existed, the agent streamed 745 GRID `.zst` feeds and printed event-type histograms. That survey is what made the product concrete: the feeds carry pick/ban order, objective timings and per-player net worth, but *not* which player picked which champion. That single fact decided the scouting model (team-level pools, reconstructed roles) and it is stated in the README rather than papered over. A human would have made the same call, but probably three hours later, after building the wrong feature.

**2. Write the rules engine with tests before the UI.** `engine.js` and its 10 tests were written and green before a single pixel existed. When the board was later wired up, the rules were already trustworthy; every UI bug after that was a UI bug.

**3. Give the agent a way to see the product.** The agent cannot look at a screen. The fix was `scripts/shots.mjs`: a script that serves the repo, drives Chromium with Playwright, clicks through a real draft and fails on any console error. The first run reported `pageerror: bansOf is not defined` — an import the agent had deleted while cleaning up. Without that harness the page would have shipped broken.

**4. Use the IDE as a second reviewer.** Running WebStorm's inspector over the modules produced 67 unresolved-reference warnings, all from JSON shapes the code assumed but never described. The fix — `TeamProfile`, `ChampionStat` and `Data` typedefs — made the aggregates self-documenting and brought four modules to zero problems. This is the part where the IDE outperformed the agent: the agent "knew" the shapes because it had written both sides; the IDE refused to assume.

## What the AI did better than expected

- **Bulk data work.** Parsing 5.4 GB of decompressed event streams into 1,680 drafted games, then deriving role assignments over 120 permutations per composition, is exactly the kind of tedious, checkable work an agent does without fatigue. Each step was verified by a printed histogram before the next was built.
- **Holding the rules.** Fearless Draft has three rulebooks (none, picks-only, picks-and-bans) and they interact with undo, series state and the recommendation pool. Keeping those consistent across 23 tests is where an agent's patience pays off.
- **Honest documentation.** The limitations section of the README (no player-champion mapping, thin samples for new champions) was written by the agent because it had the evidence in hand — the drop counts and sample sizes come from the pipeline, not from a guess.

## What it got wrong, and how the workflow caught it

| Failure | Caught by | Lesson |
|---|---|---|
| `if (!picks + bans)` — every meta score silently `0` | test suite + a score bar that looked identical on every card | weighted models need a "does the ranking actually move" test, not just a "does it run" test |
| A deleted import still used in the board | headless UI smoke run | an agent needs eyes; a screenshot harness is cheaper than a review |
| Draft events attached to the wrong game (drafts happen *before* the game-start event) | pick-count histogram (10 / 0 / 20 picks per game instead of 10 everywhere) | always print the distribution, not one example |
| Champion name `'Graves'` counted separately from `Graves` | a champion with bans but no record in the champion table | normalise identifiers at the boundary, and assert set equality across outputs |

## Tips for a team trying this

1. **Give the agent a feedback loop before giving it a task.** Screenshot harness, unit tests, histograms. Everything else is guessing.
2. **Turn the IDE's complaints into types, not suppressions.** The 67 warnings became a better data contract.
3. **Keep the rules in a pure module with no DOM.** It is the only part of the product that must be right, and it is the cheapest part to test.
4. **Let the dataset veto product decisions.** The missing player-champion mapping removed a whole feature (per-player pools) before it cost a day.

## Result

A working draft room, an explainable recommendation model over 1,680 real professional games, scouting briefs with Markdown export, a champion lab and a replay library — 23 tests green, `node --test` only, no runtime dependencies, and a WebStorm inspection report committed next to the code it reviews.
