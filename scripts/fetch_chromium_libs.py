#!/usr/bin/env python3
"""Fetch the shared libraries Chromium needs into a private sysroot.

The container has no root and no apt sources, so this pulls the Debian trixie
package index, resolves the sonames the bundled Chromium is missing, extracts
those .debs into tools/sysroot, and points LD_LIBRARY_PATH at the result.
Used only for local screenshot/QA runs; it is not part of the product.
"""
import gzip
import io
import os
import re
import subprocess
import sys
import urllib.request
from pathlib import Path

MIRROR = "https://deb.debian.org/debian"
SUITE = "trixie"
ROOT = Path("/workspace/tools/sysroot")
CACHE = Path("/workspace/tmp/deb")
CHROME = Path.home() / ".cache/ms-playwright/chromium-1194/chrome-linux/chrome"


def fetch(url: str) -> bytes:
    with urllib.request.urlopen(url, timeout=120) as response:
        return response.read()


def load_contents() -> dict[str, str]:
    cached = CACHE / "Contents-amd64.gz"
    if not cached.exists():
        print("downloading Contents index…")
        data = fetch(f"{MIRROR}/dists/{SUITE}/main/Contents-amd64.gz")
        cached.parent.mkdir(parents=True, exist_ok=True)
        cached.write_bytes(data)
    mapping: dict[str, str] = {}
    with gzip.open(cached, "rt", errors="ignore") as handle:
        for line in handle:
            if "lib" not in line:
                continue
            parts = line.rstrip("\n").split()
            if len(parts) != 2:
                continue
            path, packages = parts
            if not path.startswith("usr/lib/x86_64-linux-gnu/"):
                continue
            name = path.rsplit("/", 1)[-1]
            if ".so" not in name:
                continue
            for entry in packages.split(","):
                package = entry.strip().split("/")[-1]
                mapping.setdefault(name, package)
    return mapping


def load_packages() -> dict[str, str]:
    cached = CACHE / "Packages.gz"
    if not cached.exists():
        print("downloading Packages index…")
        data = fetch(f"{MIRROR}/dists/{SUITE}/main/binary-amd64/Packages.gz")
        CACHE.mkdir(parents=True, exist_ok=True)
        cached.write_bytes(data)
    mapping: dict[str, str] = {}
    with gzip.open(cached, "rt", errors="ignore") as handle:
        block: dict[str, str] = {}
        for line in handle:
            if line.strip() == "":
                if "Package" in block and "Filename" in block:
                    mapping[block["Package"]] = block["Filename"]
                block = {}
                continue
            if line.startswith("Package:"):
                block["Package"] = line.split(":", 1)[1].strip()
            elif line.startswith("Filename:"):
                block["Filename"] = line.split(":", 1)[1].strip()
    return mapping


def missing(path: Path) -> list[str]:
    env = {**os.environ, "LD_LIBRARY_PATH": str(ROOT / "usr/lib/x86_64-linux-gnu")}
    result = subprocess.run(["ldd", str(path)], capture_output=True, text=True, env=env)
    names = set()
    for line in result.stdout.splitlines():
        if "not found" in line:
            names.add(line.strip().split(" =>")[0].strip())
    return sorted(names)


def extract(package: str, filename: str) -> None:
    CACHE.mkdir(parents=True, exist_ok=True)
    deb = CACHE / f"{package}.deb"
    if not deb.exists():
        deb.write_bytes(fetch(f"{MIRROR}/{filename}"))
    subprocess.run(["dpkg-deb", "-x", str(deb), str(ROOT)], check=True)
    print(f"  extracted {package}")


def main() -> int:
    contents = load_contents()
    packages = load_packages()
    ROOT.mkdir(parents=True, exist_ok=True)

    for round_index in range(6):
        names = missing(CHROME)
        if not names:
            print("all libraries resolved")
            return 0
        print(f"round {round_index + 1}: {len(names)} missing")
        progressed = False
        for name in names:
            package = contents.get(name)
            if not package or package not in packages:
                print(f"  no package for {name}")
                continue
            extract(package, packages[package])
            progressed = True
        if not progressed:
            print("stuck:", names)
            return 1
    print("still missing:", missing(CHROME))
    return 1


if __name__ == "__main__":
    sys.exit(main())
