"""Download the map + terrain tiles for the local area only, and save them as
static files the site serves itself (fast on phones: one nearby CDN, no
far-away tile servers, nothing outside the resort).

Stdlib + Pillow. Usage, from the repo root:

    python scripts/fetch_tiles.py            # skip tiles already on disk
    python scripts/fetch_tiles.py --refresh  # re-download everything

Writes:
    public/tiles/base/{z}/{x}/{y}.pbf    vector basemap (OpenMapTiles schema, via OpenFreeMap)
    public/tiles/dem/{z}/{x}/{y}.webp    terrain (AWS Terrain Tiles, terrarium), lossless WebP

Map data © OpenStreetMap contributors (ODbL), OpenMapTiles schema, served by OpenFreeMap.
Terrain: AWS Terrain Tiles / Mapzen (various sources, see registry.opendata.aws/terrain-tiles).
"""

from __future__ import annotations

import argparse
import gzip
import io
import json
import math
import sys
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "public" / "tiles"

# Tiles cover the ski area plus a margin, so the 3D terrain doesn't end in a
# cliff right at the edge of the map. Keep in sync with TILE_BOUNDS in src/mapStyle.ts.
# (min_lon, min_lat, max_lon, max_lat)
TILE_BBOX = (5.96, 45.00, 6.21, 45.22)

BASE_ZOOMS = range(10, 15)  # OpenMapTiles maxzoom is 14; MapLibre overzooms beyond
DEM_ZOOMS = range(9, 14)  # ~19 m/px at z13 is plenty for 1.3x terrain

UA = {"User-Agent": "alpe-dhuez-map tile prefetch (one-off, small area)"}


def tile_range(z: int):
    def x_of(lon):
        return int((lon + 180) / 360 * 2**z)

    def y_of(lat):
        r = math.radians(lat)
        return int((1 - math.asinh(math.tan(r)) / math.pi) / 2 * 2**z)

    lo_x, lo_y, hi_x, hi_y = TILE_BBOX
    for x in range(x_of(lo_x), x_of(hi_x) + 1):
        for y in range(y_of(hi_y), y_of(lo_y) + 1):
            yield x, y


def get(url: str) -> bytes | None:
    req = urllib.request.Request(url, headers={**UA, "Accept-Encoding": "gzip"})
    for attempt in range(4):
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                data = r.read()
                if r.headers.get("Content-Encoding") == "gzip" or data[:2] == b"\x1f\x8b":
                    data = gzip.decompress(data)
                return data
        except urllib.error.HTTPError as e:
            if e.code in (204, 404):
                return None  # empty tile
            time.sleep(1 + attempt)
        except OSError:
            time.sleep(1 + attempt)
    raise RuntimeError(f"failed: {url}")


def base_template() -> str:
    tj = json.loads(get("https://tiles.openfreemap.org/planet"))
    return tj["tiles"][0]


def fetch_base(tpl: str, z: int, x: int, y: int, refresh: bool) -> int:
    path = OUT / "base" / str(z) / str(x) / f"{y}.pbf"
    if path.exists() and not refresh:
        return path.stat().st_size
    data = get(tpl.format(z=z, x=x, y=y))
    if not data:
        return 0
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    return len(data)


def fetch_dem(z: int, x: int, y: int, refresh: bool) -> int:
    path = OUT / "dem" / str(z) / str(x) / f"{y}.webp"
    if path.exists() and not refresh:
        return path.stat().st_size
    data = get(f"https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png")
    if not data:
        return 0
    path.parent.mkdir(parents=True, exist_ok=True)
    save_dem(Image.open(io.BytesIO(data)), path)
    return path.stat().st_size


def save_dem(img: Image.Image, path: Path) -> None:
    """Drop sub-metre detail, then save as lossless WebP.

    Terrarium packs height as R*256 + G + B/256 - 32768. The blue channel
    (sub-metre fraction) is mostly noise and barely compresses: zeroing it
    (heights floored to whole metres) makes tiles ~4x smaller, with no visible
    difference at map scale. Idempotent, so --requantize can re-run safely.
    """
    r, g, _ = img.convert("RGB").split()
    zero = Image.new("L", img.size, 0)
    Image.merge("RGB", (r, g, zero)).save(path, "WEBP", lossless=True, quality=100, method=6)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--refresh", action="store_true")
    ap.add_argument("--requantize", action="store_true", help="re-encode existing terrain tiles in place, no download")
    args = ap.parse_args()

    if args.requantize:
        files = sorted((OUT / "dem").rglob("*.webp"))
        with ThreadPoolExecutor(max_workers=8) as pool:
            list(pool.map(lambda p: save_dem(Image.open(p), p), files))
        size = sum(p.stat().st_size for p in files)
        print(f"re-encoded {len(files)} terrain tiles: {size / 1024 / 1024:.1f} MB", file=sys.stderr)
        return

    tpl = base_template()
    print(f"basemap tiles: {tpl}", file=sys.stderr)
    jobs = [("base", z, x, y) for z in BASE_ZOOMS for x, y in tile_range(z)]
    jobs += [("dem", z, x, y) for z in DEM_ZOOMS for x, y in tile_range(z)]

    def run(job):
        kind, z, x, y = job
        n = fetch_base(tpl, z, x, y, args.refresh) if kind == "base" else fetch_dem(z, x, y, args.refresh)
        return kind, z, n

    totals: dict[tuple[str, int], list[int]] = {}
    with ThreadPoolExecutor(max_workers=6) as pool:
        for kind, z, n in pool.map(run, jobs):
            t = totals.setdefault((kind, z), [0, 0])
            t[0] += 1
            t[1] += n
    for (kind, z), (count, size) in sorted(totals.items()):
        print(f"  {kind:4} z{z:<2} {count:4} tiles {size / 1024:8.0f} KB", file=sys.stderr)
    total = sum(s for _, s in totals.values())
    print(f"total {total / 1024 / 1024:.1f} MB on disk (only what's in view is downloaded)", file=sys.stderr)


if __name__ == "__main__":
    main()
