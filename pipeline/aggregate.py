#!/usr/bin/env python3
"""Turn the extracted games into the small aggregates the web app ships with.

Input : build/games.jsonl          (from pipeline/extract.py, git-ignored)
Output: data/manifest.json, data/champion_stats.json, data/team_profiles.json,
        data/matchups.json, data/synergies.json, data/drafts.json

Everything here is aggregate: counts, rates and role assignments. The licensed
match data itself never leaves build/.
"""
from __future__ import annotations

import itertools
import json
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BUILD = ROOT / "build"
DATA = ROOT / "data"

ROLES = ["TOP", "JUNGLE", "MIDDLE", "BOTTOM", "SUPPORT"]
ROLE_KO = {"TOP": "탑", "JUNGLE": "정글", "MIDDLE": "미드", "BOTTOM": "바텀", "SUPPORT": "서폿"}
RECENT_DAYS = 120


def league_of(event: str | None) -> str:
    if not event:
        return "Other"
    for key in ("LTA North", "LTA South", "LCK", "LEC", "LCS"):
        if event.startswith(key):
            return key
    return "Other"


def load_games() -> tuple[list[dict], int]:
    path = BUILD / "games.jsonl"
    with path.open(encoding="utf-8") as handle:
        raw = [json.loads(line) for line in handle]
    clean = [
        game
        for game in raw
        if len(game["picks"]) == 10
        and len(game["bans"]) == 10
        and game["winner_team_id"]
        and len({pick["team_id"] for pick in game["picks"]}) == 2
        and all(game["teams"].get(pick["team_id"]) for pick in game["picks"])
    ]
    return clean, len(raw) - len(clean)


def assign_roles(champions: list[str], priors: dict[str, list[str]]) -> dict[str, str]:
    """Best assignment of five drafted champions to the five roles.

    Exhaustive over 5! orderings; a champion keeps its natural role when possible
    and an off-role pick costs nothing more than a lower score.
    """
    best: tuple[float, dict[str, str]] | None = None
    for ordering in itertools.permutations(ROLES):
        score = 0.0
        for champ, role in zip(champions, ordering):
            listed = priors.get(champ, [])
            if not listed:
                score += 0.35
            elif role == listed[0]:
                score += 1.0
            elif role in listed:
                score += 0.8
            else:
                score += 0.1
        if best is None or score > best[0]:
            best = (score, dict(zip(champions, ordering)))
    return best[1] if best else {}


def role_of(drafted: dict[str, str], champion: str, fallback: list[str]) -> str:
    role = drafted.get(champion)
    if role:
        return role
    return fallback[0] if fallback else "MIDDLE"


def rate(part: int, whole: int) -> float | None:
    return round(part / whole, 4) if whole else None


def main() -> int:
    champions_file = json.loads((DATA / "champions.json").read_text(encoding="utf-8"))
    priors = {champ["name"]: champ["positions"] for champ in champions_file["champions"]}

    games, dropped = load_games()
    if not games:
        raise SystemExit("no clean games to aggregate")

    dated = sorted(game["scheduled_start"] or game["started_at"] for game in games)
    last_date = datetime.fromisoformat(dated[-1].replace("Z", "+00:00"))
    recent_cut = last_date.timestamp() - RECENT_DAYS * 86400

    champ_stats: dict[str, dict] = defaultdict(lambda: {
        "picks": 0, "bans": 0, "wins": 0,
        "roles": defaultdict(lambda: {"picks": 0, "wins": 0}),
        "sides": {"blue": {"picks": 0, "wins": 0}, "red": {"picks": 0, "wins": 0}},
        "firstPick": {"count": 0, "wins": 0},
        "pickSlots": Counter(),
        "banSlots": Counter(),
        "byLeague": defaultdict(lambda: {"picks": 0, "wins": 0, "bans": 0}),
        "recent": {"picks": 0, "wins": 0},
        "patches": Counter(),
    })

    team_profiles: dict[str, dict] = {}
    matchup: dict[tuple[str, str, str], list[int]] = defaultdict(lambda: [0, 0])
    synergy: dict[tuple[str, str], list[int]] = defaultdict(lambda: [0, 0])
    drafts: list[dict] = []

    for game in games:
        league = league_of(game["event"])
        recent = (game["scheduled_start"] or game["started_at"])
        recent = datetime.fromisoformat(recent.replace("Z", "+00:00")).timestamp() >= recent_cut
        by_side = {"blue": [], "red": []}
        for pick in game["picks"]:
            by_side[pick["side"]].append(pick["champion"])

        drafted_roles = {
            side: assign_roles(by_side[side], priors) for side in ("blue", "red")
        }
        role_lookup = {}
        for side in ("blue", "red"):
            for champ, role in drafted_roles[side].items():
                role_lookup[(side, champ)] = role

        winner_side = game["winner_side"]
        for pick in game["picks"]:
            champ = pick["champion"]
            stat = champ_stats[champ]
            side = pick["side"]
            won = side == winner_side
            role = role_lookup[(side, champ)]
            stat["picks"] += 1
            stat["wins"] += int(won)
            stat["roles"][role]["picks"] += 1
            stat["roles"][role]["wins"] += int(won)
            stat["sides"][side]["picks"] += 1
            stat["sides"][side]["wins"] += int(won)
            stat["pickSlots"][pick["order"]] += 1
            stat["byLeague"][league]["picks"] += 1
            stat["byLeague"][league]["wins"] += int(won)
            stat["patches"][game["patch"]] += 1
            if recent:
                stat["recent"]["picks"] += 1
                stat["recent"]["wins"] += int(won)
            if side == "blue" and pick["order"] == 1:
                stat["firstPick"]["count"] += 1
                stat["firstPick"]["wins"] += int(won)

        for ban in game["bans"]:
            stat = champ_stats[ban["champion"]]
            stat["bans"] += 1
            stat["banSlots"][1 if ban["order"] <= 6 else 2] += 1
            stat["byLeague"][league]["bans"] += 1

        # champion vs champion, same role, opposite sides
        for role in ROLES:
            blue_champ = next((c for (s, c), r in role_lookup.items() if s == "blue" and r == role), None)
            red_champ = next((c for (s, c), r in role_lookup.items() if s == "red" and r == role), None)
            if not blue_champ or not red_champ or blue_champ == red_champ:
                continue
            cell = matchup[(blue_champ, red_champ, role)]
            cell[0] += 1
            cell[1] += int(winner_side == "blue")

        # same-team pairs
        for side in ("blue", "red"):
            won = int(side == winner_side)
            for first, second in itertools.combinations(sorted(by_side[side]), 2):
                cell = synergy[(first, second)]
                cell[0] += 1
                cell[1] += won

        # team profile
        for side in ("blue", "red"):
            team_id = next(p["team_id"] for p in game["picks"] if p["side"] == side)
            name = game["teams"][team_id]
            profile = team_profiles.setdefault(
                team_id,
                {
                    "id": team_id, "name": name, "games": 0, "wins": 0,
                    "sides": {"blue": {"games": 0, "wins": 0}, "red": {"games": 0, "wins": 0}},
                    "leagues": Counter(), "patches": Counter(),
                    "firstBlood": 0, "firstTower": 0, "firstHerald": 0, "firstBaron": 0,
                    "grubs": 0, "durations": [], "gold15Diff": [],
                    "kills": 0, "towers": 0,
                    "picks": Counter(), "rolePicks": defaultdict(Counter),
                    "bans": Counter(), "bannedAgainst": Counter(),
                    "firstPicks": Counter(), "sidePicks": {"blue": Counter(), "red": Counter()},
                    "recentResults": [],
                },
            )
            won = side == winner_side
            profile["games"] += 1
            profile["wins"] += int(won)
            profile["sides"][side]["games"] += 1
            profile["sides"][side]["wins"] += int(won)
            profile["leagues"][league] += 1
            profile["patches"][game["patch"]] += 1
            profile["firstBlood"] += int(game["first"].get("blood") == team_id)
            profile["firstTower"] += int(game["first"].get("tower") == team_id)
            profile["firstHerald"] += int(game["first"].get("first_herald") == team_id)
            profile["firstBaron"] += int(game["first"].get("first_baron") == team_id)
            profile["grubs"] += game["objectives"].get("grub", {}).get(team_id, 0)
            profile["kills"] += game["kills"].get(team_id, 0)
            profile["towers"] += game["towers"].get(team_id, 0)
            # feeds occasionally carry a broken clock; keep averages plausible
            if game["duration_s"] and 600 <= game["duration_s"] <= 7200:
                profile["durations"].append(game["duration_s"])
            if game["gold15"]:
                own = game["gold15"]["by_team"].get(team_id)
                other = sum(v for k, v in game["gold15"]["by_team"].items() if k != team_id)
                if own is not None and other:
                    profile["gold15Diff"].append(own - other)
            for champ, role in drafted_roles[side].items():
                profile["picks"][champ] += 1
                profile["rolePicks"][role][champ] += 1
            for ban in game["bans"]:
                if ban["team_id"] == team_id:
                    profile["bans"][ban["champion"]] += 1
                else:
                    profile["bannedAgainst"][ban["champion"]] += 1
            first_pick = next((p["champion"] for p in game["picks"] if p["side"] == side and p["order"] == 1), None)
            if first_pick:
                profile["firstPicks"][first_pick] += 1
            for champ in by_side[side]:
                profile["sidePicks"][side][champ] += 1
            profile["recentResults"].append(1 if won else 0)

        if league == "Other":
            pass

        drafts.append(
            {
                "seriesId": game["series_id"],
                "game": game["game_number"],
                "date": game["scheduled_start"],
                "event": game["event"],
                "stage": game["stage"],
                "patch": game["patch"],
                "winner": winner_side,
                "teams": {"blue": game["teams"].get(next(p["team_id"] for p in game["picks"] if p["side"] == "blue")),
                          "red": game["teams"].get(next(p["team_id"] for p in game["picks"] if p["side"] == "red"))},
                "picks": [
                    {"order": p["order"], "side": p["side"], "champion": p["champion"],
                     "role": role_lookup[(p["side"], p["champion"])]}
                    for p in game["picks"]
                ],
                "bans": [{"order": b["order"], "side": b["side"], "champion": b["champion"]} for b in game["bans"]],
            }
        )

    total_games = len(games)
    champion_payload = {}
    for champ, stat in champ_stats.items():
        picks, bans = stat["picks"], stat["bans"]
        champion_payload[champ] = {
            "picks": picks,
            "bans": bans,
            "wins": stat["wins"],
            "presence": round((picks + bans) / total_games, 4),
            "winRate": rate(stat["wins"], picks),
            "roles": {role: {"picks": v["picks"], "wins": v["wins"]} for role, v in stat["roles"].items()},
            "sides": stat["sides"],
            "firstPick": stat["firstPick"],
            "avgPickSlot": round(sum(slot * n for slot, n in stat["pickSlots"].items()) / picks, 2) if picks else None,
            "banPhase": {"first": stat["banSlots"].get(1, 0), "second": stat["banSlots"].get(2, 0)},
            "byLeague": {k: dict(v) for k, v in stat["byLeague"].items()},
            "recent": stat["recent"],
            "patches": dict(stat["patches"].most_common(5)),
        }

    profile_payload = {}
    for team_id, profile in team_profiles.items():
        games_n = profile["games"]
        profile_payload[team_id] = {
            "id": team_id,
            "name": profile["name"],
            "games": games_n,
            "wins": profile["wins"],
            "winRate": rate(profile["wins"], games_n),
            "sides": profile["sides"],
            "leagues": [k for k, _ in profile["leagues"].most_common(3)],
            "patches": [k for k, _ in profile["patches"].most_common(3)],
            "objectiveRates": {
                "firstBlood": rate(profile["firstBlood"], games_n),
                "firstTower": rate(profile["firstTower"], games_n),
                "firstHerald": rate(profile["firstHerald"], games_n),
                "firstBaron": rate(profile["firstBaron"], games_n),
                "grubsPerGame": round(profile["grubs"] / games_n, 2),
            },
            "avgDurationMin": round(sum(profile["durations"]) / len(profile["durations"]) / 60, 1) if profile["durations"] else None,
            "avgGold15Diff": round(sum(profile["gold15Diff"]) / len(profile["gold15Diff"])) if profile["gold15Diff"] else None,
            "killsPerGame": round(profile["kills"] / games_n, 2),
            "towersPerGame": round(profile["towers"] / games_n, 2),
            "championPool": [{"champion": champ, "picks": n} for champ, n in profile["picks"].most_common(30)],
            "rolePools": {role: [{"champion": c, "picks": n} for c, n in pool.most_common(8)]
                          for role, pool in profile["rolePicks"].items()},
            "topBans": [{"champion": c, "bans": n} for c, n in profile["bans"].most_common(12)],
            "bannedAgainst": [{"champion": c, "bans": n} for c, n in profile["bannedAgainst"].most_common(12)],
            "firstPicks": [{"champion": c, "count": n} for c, n in profile["firstPicks"].most_common(8)],
            "recentForm": profile["recentResults"][-10:],
        }

    matchup_payload = [
        {"a": a, "b": b, "role": role, "games": cell[0], "aWins": cell[1]}
        for (a, b, role), cell in matchup.items()
        if cell[0] >= 3
    ]
    synergy_payload = [
        {"a": a, "b": b, "games": cell[0], "wins": cell[1]}
        for (a, b), cell in synergy.items()
        if cell[0] >= 5
    ]

    generated = datetime.now(timezone.utc).isoformat(timespec="seconds")
    manifest = {
        "generatedAt": generated,
        "engineVersion": "1.0.0",
        "source": "GRID esports event data, Sky's The Limit 2026 hackathon starter (licensed for this project only)",
        "coverage": {
            "series": len({game["series_id"] for game in games}),
            "games": total_games,
            "droppedIncompleteGames": dropped,
            "firstGame": dated[0],
            "lastGame": dated[-1],
            "leagues": sorted({league_of(game["event"]) for game in games}),
            "patches": sorted({game["patch"] for game in games if game["patch"]}),
            "recentWindowDays": RECENT_DAYS,
        },
        "counts": {
            "champions": len(champion_payload),
            "teams": len(profile_payload),
            "matchupPairs": len(matchup_payload),
            "synergyPairs": len(synergy_payload),
            "draftReplays": len(drafts),
        },
    }

    DATA.mkdir(parents=True, exist_ok=True)
    _write(DATA / "manifest.json", manifest)
    _write(DATA / "champion_stats.json", champion_payload)
    _write(DATA / "team_profiles.json", profile_payload)
    _write(DATA / "matchups.json", matchup_payload)
    _write(DATA / "synergies.json", synergy_payload)
    _write(DATA / "drafts.json", sorted(drafts, key=lambda d: (d["date"] or "", d["game"] or 0), reverse=True))
    print(json.dumps(manifest["counts"], indent=1))
    return 0


def _write(path: Path, payload) -> None:
    path.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"  {path.name}: {path.stat().st_size / 1024:.0f} KB")


if __name__ == "__main__":
    raise SystemExit(main())
