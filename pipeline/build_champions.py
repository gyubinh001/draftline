#!/usr/bin/env python3
"""Build ``data/champions.json``: champion identity, art key and role priors.

Sources
-------
* Data Dragon (Riot, public CDN, no key): champion names and ids in the current patch.
* Public champion metadata (cached in ``build/meraki_champions.json``): the
  positions a champion has historically been played in.
* The GRID draft corpus itself: roles for champions that have no external
  position data yet are inferred from the role slots their team compositions
  leave open (see ``infer_missing_positions``).

Role priors are *priors*: the draft engine treats a champion listed in a role as
a natural fit and still allows off-role picks, exactly like a real draft board.
"""
from __future__ import annotations

import json
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BUILD = ROOT / "build"
DATA = ROOT / "data"

ROLES = ["TOP", "JUNGLE", "MIDDLE", "BOTTOM", "SUPPORT"]
DD_VERSIONS = "https://ddragon.leagueoflegends.com/api/versions.json"
DD_CHAMPIONS = "https://ddragon.leagueoflegends.com/cdn/{version}/data/en_US/champion.json"
MERAKI_CHAMPIONS = "https://cdn.merakianalytics.com/riot/lol/resources/latest/en-US/champions.json"


def fetch_json(url: str) -> dict:
    with urllib.request.urlopen(url, timeout=60) as response:
        return json.loads(response.read().decode("utf-8"))


def load_cached(path: Path, url: str) -> dict:
    if path.exists():
        return json.loads(path.read_text(encoding="utf-8"))
    payload = fetch_json(url)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload), encoding="utf-8")
    return payload


def load_games() -> list[dict]:
    path = BUILD / "games.jsonl"
    if not path.exists():
        sys.exit("build/games.jsonl not found - run pipeline/extract.py first")
    with path.open(encoding="utf-8") as handle:
        return [json.loads(line) for line in handle]


def infer_missing_positions(games: list[dict], positions: dict[str, list[str]]) -> dict[str, list[str]]:
    """Guess positions for champions with no external data from draft context.

    A champion that keeps being drafted next to the same four roles is filling the
    fifth one. Each pass votes with the roles its teammates already cover, assigns
    the role that is most conspicuously absent, then repeats so the next champion
    benefits from what the previous pass learned.
    """
    teams: list[list[str]] = []
    for game in games:
        if len(game["picks"]) != 10 or len(game["bans"]) != 10:
            continue
        for side in {pick["side"] for pick in game["picks"]}:
            team = [pick["champion"] for pick in game["picks"] if pick["side"] == side]
            if len(team) == 5:
                teams.append(team)

    inferred: dict[str, list[str]] = {}
    for _ in range(4):
        votes: dict[str, dict[str, int]] = {}
        seen: dict[str, int] = {}
        for team in teams:
            known = [champ for champ in team if champ in positions or champ in inferred]
            unknown = [champ for champ in team if champ not in positions and champ not in inferred]
            if not unknown:
                continue
            covered = [
                (positions.get(champ) or inferred.get(champ) or [None])[0]
                for champ in known
            ]
            for champ in unknown:
                seen[champ] = seen.get(champ, 0) + 1
                tally = votes.setdefault(champ, {})
                for role in covered:
                    if role:
                        tally[role] = tally.get(role, 0) + 1
        gained = 0
        for champ, tally in votes.items():
            appearances = seen[champ]
            if appearances < 4:
                continue
            scored = {role: tally.get(role, 0) for role in ROLES}
            role, count = min(scored.items(), key=lambda item: item[1])
            if count <= appearances * 0.45:
                inferred[champ] = [role]
                gained += 1
        if not gained:
            break
    return inferred


def main() -> int:
    versions = load_cached(BUILD / "ddragon_versions.json", DD_VERSIONS)
    latest = versions[0]
    ddragon = load_cached(
        BUILD / f"ddragon_champions_{latest}.json", DD_CHAMPIONS.format(version=latest)
    )["data"]
    meraki = load_cached(BUILD / "meraki_champions.json", MERAKI_CHAMPIONS)

    by_name = {entry["name"]: entry["id"] for entry in ddragon.values()}

    positions: dict[str, list[str]] = {}
    for name, dd_id in by_name.items():
        meta = meraki.get(dd_id)
        if meta and meta.get("positions"):
            positions[name] = [pos for pos in meta["positions"] if pos in ROLES] or ["MIDDLE"]

    games = load_games()
    played = {rec["champion"] for game in games for rec in game["picks"] + game["bans"]}
    inferred = infer_missing_positions(games, positions)

    champions = []
    for name in sorted(played):
        dd_id = by_name.get(name)
        if dd_id is None:
            continue
        roles = positions.get(name)
        source = "metadata"
        if not roles and name in inferred:
            roles, source = inferred[name], "inferred"
        champions.append(
            {
                "id": dd_id,
                "name": name,
                "positions": roles or [],
                "positionSource": source if roles else "unknown",
                "art": f"https://ddragon.leagueoflegends.com/cdn/{latest}/img/champion/{dd_id}.png",
            }
        )

    DATA.mkdir(parents=True, exist_ok=True)
    (DATA / "champions.json").write_text(
        json.dumps(
            {
                "patch": latest,
                "roles": ROLES,
                "count": len(champions),
                "champions": champions,
            },
            ensure_ascii=False,
            indent=1,
        ),
        encoding="utf-8",
    )
    unknown = [c["name"] for c in champions if not c["positions"]]
    print(f"wrote {len(champions)} champions (patch {latest}); no position data: {unknown}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
