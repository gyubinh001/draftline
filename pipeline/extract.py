#!/usr/bin/env python3
"""Extract structured game records from the GRID event feeds.

Reads the licensed Sky's The Limit 2026 GRID starter data (never committed) and
writes one JSON object per professional game to ``build/games.jsonl``.

Usage:
    STL_DATA_DIR=/path/to/stl-hackathon-2026-grid-starter python3 pipeline/extract.py

The output is an intermediate artifact: ``pipeline/aggregate.py`` turns it into
the small, committable aggregates under ``data/``.
"""
from __future__ import annotations

import argparse
import csv
import json
import os
import sys
from concurrent.futures import ProcessPoolExecutor
from datetime import datetime, timezone
from pathlib import Path

import zstandard

ROOT = Path(__file__).resolve().parent.parent
BUILD = ROOT / "build"

DRAKE_TYPES = {
    "slayCloudDrake": "cloud",
    "slayInfernalDrake": "infernal",
    "slayMountainDrake": "mountain",
    "slayOceanDrake": "ocean",
    "slayHextechDrake": "hextech",
    "slayChemtechDrake": "chemtech",
    "slayElderDragon": "elder",
}
OBJECTIVE_TYPES = {
    "slayRiftHerald": "herald",
    "slayVoidGrub": "grub",
    "slayBaron": "baron",
    "slayVoraciousAtakhan": "atakhan",
}


def _ts(value: str) -> float:
    """ISO-8601 UTC timestamp -> epoch seconds."""
    return datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp()


def _champion_name(raw: str | None) -> str:
    """Normalise champion names (some feeds wrap a name in stray quotes)."""
    return (raw or "").strip().strip("'\"").strip()


def _team_of(event: dict) -> tuple[str | None, str | None]:
    """Return (team_id, side) for an event whose actor is a team or a player."""
    actor = event.get("actor") or {}
    state = actor.get("state") or {}
    if actor.get("type") == "team":
        return state.get("id"), state.get("side")
    if actor.get("type") == "player":
        return state.get("teamId"), state.get("side")
    return None, None


def extract_series(path: str) -> dict:
    """Parse a single GRID series file into a list of game records."""
    games: list[dict] = []
    current: dict | None = None
    player_worth: dict[str, tuple[str, int, float]] = {}
    gold_snapshot: dict | None = None
    finished = False
    # Drafts happen before the game clock starts, so picks and bans are buffered
    # until the next series-started-game event opens a game record.
    pending: dict[str, list] = {"picks": [], "bans": []}

    def start_game(game_id: str, start_ts: float) -> None:
        nonlocal current, player_worth, gold_snapshot, finished
        current = {
            "game_id": game_id,
            "started_at": datetime.fromtimestamp(start_ts, tz=timezone.utc).isoformat(),
            "picks": [],
            "bans": [],
            "first": {},
            "objectives": {},
            "kills": {},
            "towers": {},
            "gold15": None,
            "winner_team_id": None,
            "winner_side": None,
            "duration_s": None,
        }
        current["picks"] = pending["picks"]
        current["bans"] = pending["bans"]
        pending["picks"] = []
        pending["bans"] = []
        player_worth = {}
        gold_snapshot = None
        finished = False
        games.append(current)

    with zstandard.open(path, "rt", encoding="utf-8") as handle:
        for line in handle:
            envelope = json.loads(line)
            ts = _ts(envelope["occurredAt"])
            for event in envelope.get("events", []):
                etype = event.get("type", "")
                if etype == "series-started-game":
                    started = ((event.get("actor") or {}).get("stateDelta") or {}).get("games") or []
                    game_id = started[-1]["id"] if started else f"{path}-{len(games)}"
                    start_game(game_id, ts)
                    continue
                if current is None and etype not in ("team-picked-character", "team-banned-character"):
                    continue
                team_id, side = _team_of(event)

                if etype in ("team-picked-character", "team-banned-character"):
                    name = _champion_name(((event.get("target") or {}).get("state") or {}).get("name"))
                    slot = "picks" if etype == "team-picked-character" else "bans"
                    drafting = current is not None and not finished
                    target = current[slot] if drafting else pending[slot]
                    target.append(
                        {"order": len(target) + 1, "team_id": team_id,
                         "side": side, "champion": name,
                         "clock_s": 0 if not drafting else round(ts - _ts(current["started_at"]))}
                    )
                    continue
                if current is None:
                    continue
                clock = ts - _ts(current["started_at"])

                if etype == "team-won-game":
                    current["winner_team_id"] = team_id
                    current["winner_side"] = side
                    current["duration_s"] = round(clock)
                    finished = True
                elif etype == "player-killed-player":
                    if team_id:
                        current["kills"][team_id] = current["kills"].get(team_id, 0) + 1
                        current["first"].setdefault("blood", team_id)
                elif etype in ("player-completed-destroyTower", "team-completed-destroyTower"):
                    if team_id:
                        current["towers"][team_id] = current["towers"].get(team_id, 0) + 1
                        current["first"].setdefault("tower", team_id)
                elif etype.startswith("player-completed-slay") or etype.startswith("team-completed-slay"):
                    key = etype.split("-")[-1]
                    label = DRAKE_TYPES.get(key) or OBJECTIVE_TYPES.get(key)
                    if label and team_id:
                        bucket = current["objectives"].setdefault(label, {})
                        bucket[team_id] = bucket.get(team_id, 0) + 1
                        current["first"].setdefault(f"first_{label}", team_id)

                actor = event.get("actor") or {}
                if actor.get("type") == "player" and team_id:
                    game_state = (actor.get("state") or {}).get("game") or {}
                    net_worth = game_state.get("netWorth")
                    if isinstance(net_worth, (int, float)):
                        player_worth[actor["id"]] = (team_id, int(net_worth), clock)
                    if 600 <= clock <= 1200 and player_worth:
                        sums: dict[str, int] = {}
                        for tid, worth, _ in player_worth.values():
                            sums[tid] = sums.get(tid, 0) + worth
                        if gold_snapshot is None or abs(clock - 900) < abs(gold_snapshot["clock_s"] - 900):
                            gold_snapshot = {"clock_s": round(clock), "by_team": sums}

    for game in games:
        if game["gold15"] is None and gold_snapshot is not None:
            game["gold15"] = gold_snapshot
    return {"path": path, "games": games}


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--data-dir", default=os.environ.get("STL_DATA_DIR", ""))
    parser.add_argument("--limit", type=int, default=0)
    parser.add_argument("--workers", type=int, default=2)
    args = parser.parse_args()

    data_dir = Path(args.data_dir or "/workspace/hackathon-data/grid")
    if not data_dir.exists():
        print(f"GRID data not found at {data_dir}. Set STL_DATA_DIR.", file=sys.stderr)
        return 2

    files = sorted((data_dir / "lol").glob("events_*.jsonl.zst"))
    if args.limit:
        files = files[: args.limit]
    print(f"parsing {len(files)} series files from {data_dir}")

    BUILD.mkdir(parents=True, exist_ok=True)
    series_meta = _load_meta(data_dir / "lol" / "series.csv", "series_id")
    game_meta = _load_meta(data_dir / "meta" / "games.csv", "game_id")

    total_games = 0
    with (BUILD / "games.jsonl").open("w", encoding="utf-8") as out:
        with ProcessPoolExecutor(max_workers=args.workers) as pool:
            for index, result in enumerate(
                pool.map(extract_series, [str(p) for p in files], chunksize=4), start=1
            ):
                series_id = Path(result["path"]).name.split("_")[1]
                meta = series_meta.get(series_id, {})
                for game in result["games"]:
                    game["series_id"] = series_id
                    game["event"] = meta.get("event")
                    game["stage"] = meta.get("stage")
                    game["scheduled_start"] = meta.get("scheduled_start")
                    info = game_meta.get(game["game_id"], {})
                    game["game_number"] = _int(info.get("game_number"))
                    game["patch"] = info.get("patch")
                    game["teams"] = {
                        info.get("team1_id"): info.get("team1_name"),
                        info.get("team2_id"): info.get("team2_name"),
                    }
                    if game["winner_team_id"]:
                        game["teams"].setdefault(game["winner_team_id"], None)
                    for rec in game["picks"] + game["bans"]:
                        rec["team_name"] = game["teams"].get(rec["team_id"])
                    out.write(json.dumps(game, ensure_ascii=False) + "\n")
                    total_games += 1
                if index % 100 == 0:
                    print(f"  {index}/{len(files)} series, {total_games} games", flush=True)

    print(f"wrote {total_games} games to {BUILD / 'games.jsonl'}")
    return 0


def _int(value):
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def _load_meta(path: Path, key: str) -> dict[str, dict]:
    meta: dict[str, dict] = {}
    if not path.exists():
        return meta
    with path.open(encoding="utf-8") as handle:
        for row in csv.DictReader(handle):
            meta[row[key]] = row
    return meta


if __name__ == "__main__":
    raise SystemExit(main())
