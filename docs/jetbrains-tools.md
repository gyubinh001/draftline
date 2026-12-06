# JetBrains tooling in Draftline

The hackathon requires a project built with a JetBrains tool, and the judging criteria ask how thoroughly JetBrains tooling was used. This is what was actually used, and what it found.

## Environment

| | |
|---|---|
| IDE | **JetBrains WebStorm 2025.3** (build `WS-253.28294.332`) |
| Runtime | JetBrains Runtime 21.0.8 (`jbr`) |
| Platform | Linux x64 |
| Project config | `.idea/` committed (module, source roots, VCS mapping, project dictionary) |

The repository is a WebStorm project out of the box: open the folder and WebStorm picks up `web/js`, `tests` and `pipeline` as source roots with `build/` and `node_modules/` excluded, ES modules resolved, and a project dictionary containing the product vocabulary (`Draftline`, `offrole`, …).

## Inspection runs

WebStorm's headless inspector was run over every application module:

```bash
bin/inspect.sh <project> -e <output-dir> -d <path> -v1
```

Raw XML reports are stored in [`docs/inspection/`](inspection/) (one folder per file, plus the inspector log).

| Module | Problems after review | Notes |
|---|---|---|
| `web/js/engine.js` | 0 | rules engine |
| `web/js/recommend.js` | 0 | weighting, shrinkage, matchup joins |
| `web/js/scouting.js` | 0 | briefs and Markdown export |
| `web/js/data.js` | 0 | data loading + typedefs |
| `web/js/app.js` | 21 | see below — template-string HTML/CSS false positives and two type-inference warnings |
| `web/index.html`, CSS | 0 | |

### What the first pass found, and what changed

The first inspection run reported **67 unresolved property references** across the analytics modules: `profile.sides`, `stat.objectiveRates`, `stat.byLeague`, `stat.firstPick`, … WebStorm could not infer the shape of the JSON the app loads, so every read of an aggregate looked unsafe. The fix was not suppression:

- added `TeamProfile` and `ChampionStat` typedefs in `web/js/scouting.js`;
- added a `Data` and `DraftGame` typedef in `web/js/data.js` describing the seven aggregate files, and annotated `loadData()` with `@returns {Promise<Data>}`;
- annotated `state.data` in `app.js` with `@type {import('./data.js').Data}`.

The same pass flagged four unused exports (`sideForGame`, `seriesWinnerSide` was then wired into the board, `remainingRoles`, `sideBans`); they were removed or used, and `boot()`'s ignored promise was given a `.catch()`.

### Remaining warnings in `app.js`, reviewed one by one

| Inspection | Count | Verdict |
|---|---|---|
| `CssInvalidHtmlTagReference`, `CssInvalidPseudoSelector`, `HtmlUnknownAttribute`, `HtmlDeprecatedAttribute` | 7 | The views are built from template strings; WebStorm injects an HTML fragment language into them and then inspects the interpolations (`${...}`) as unknown attributes/selectors. No real markup defect. |
| `JSJQueryEfficiency` | 6 | Reports repeated `$('#id')` lookups as duplicated jQuery selectors. The helper is a 1-line `querySelector` wrapper, not jQuery. |
| `JSCheckFunctionSignatures` | 2 | `draftPlan()` / `scoutingMarkdown()` receive `any` from an index lookup (`teamProfiles[id]`); the arguments are the correct shape. |
| `JSUnresolvedReference` | 3 | `draft.seriesId` / `manifest.counts` reached through destructuring of the loaded JSON; the fields exist and are covered by the runtime smoke test. |
| `SpellCheckingInspection` | 3 | Product vocabulary; added to `.idea/dictionaries/draftline.xml` for the next run. |

The inspection runs are reproducible with [`scripts/inspect.sh`](../scripts/inspect.sh) (it runs the inspector one file at a time because the build container caps the process data segment at 2 GB).

## Beyond the inspector

- **Project-level JavaScript language level** set to ES6 in `.idea/misc.xml`; the code is native ES modules with no bundler, so WebStorm resolves imports and `node:test` files directly.
- **Test integration**: `tests/*.test.js` sit in a test source root, so the `node:test` files are navigable and the `node --test` runner is the same one used in CI-free local runs.
- **One real logic bug was caught while reviewing the module under the IDE:** `if (!picks + bans)` in `metaStrength()` — an operator-precedence mistake (`!picks` is coerced to a number, then added to `bans`, which is truthy for any champion) that made every meta score `0`. It showed up as an identical score bar on every recommendation and was confirmed by a unit test; the fix is `if (picks + bans === 0)`.
