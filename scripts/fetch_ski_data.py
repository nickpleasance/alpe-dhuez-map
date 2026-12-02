"""Download OpenSkiMap runs + lifts, clip to the Alpe d'Huez Grand Domaine, and
write small GeoJSON files for the web map.

Stdlib only (no pip installs). Usage, from the repo root:

    python scripts/fetch_ski_data.py            # uses cached downloads if present
    python scripts/fetch_ski_data.py --refresh  # re-download from OpenSkiMap

Outputs:
    public/data/runs.geojson
    public/data/lifts.geojson

It also attaches the YouTube videos from public/data/featured.json to every
run/lift segment whose name matches (loosely), and prints the names that did
not match so they can be fixed by hand rather than guessed.

Data © OpenStreetMap contributors, processed by OpenSkiMap.org (ODbL).
"""

from __future__ import annotations

import argparse
import gzip
import json
import re
import shutil
import sys
import unicodedata
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / "scripts" / ".cache"
OUT = ROOT / "public" / "data"
BASE_URL = "https://tiles.openskimap.org/geojson/{}.geojson"

# Generous box around the Grand Domaine: Alpe d'Huez, Oz, Vaujany,
# Villard-Reculas and Auris. (min_lon, min_lat, max_lon, max_lat)
BBOX = (5.98, 45.03, 6.18, 45.18)

# Douglas-Peucker tolerance in degrees (~2 m) and output precision (~1 m).
SIMPLIFY_TOL = 0.00002
PRECISION = 5

# OpenSkiMap difficulty -> French piste colour. In France OSM tags green
# pistes as "novice", blue as "easy", red as "intermediate", black as
# "advanced"; "expert" is treated as black too.
FRENCH_GRADE = {
    "novice": "green",
    "easy": "blue",
    "intermediate": "red",
    "advanced": "black",
    "expert": "black",
    "extreme": "black",
    "freeride": "freeride",
}


# --------------------------------------------------------------------------
# Download + streaming
# --------------------------------------------------------------------------

def cached_gz(name: str, refresh: bool) -> Path:
    """Return the path to a gzipped copy of an OpenSkiMap file, downloading it if needed."""
    CACHE.mkdir(parents=True, exist_ok=True)
    path = CACHE / f"{name}.geojson.gz"
    if path.exists() and not refresh:
        return path
    url = BASE_URL.format(name)
    print(f"Downloading {url} ...", file=sys.stderr)
    req = urllib.request.Request(
        url, headers={"Accept-Encoding": "gzip", "User-Agent": "alpe-dhuez-map/0.1"}
    )
    tmp = path.with_suffix(".part")
    with urllib.request.urlopen(req) as resp, open(tmp, "wb") as fh:
        if resp.headers.get("Content-Encoding") != "gzip":
            # Server sent plain JSON: compress it ourselves so the cache format is uniform.
            with gzip.open(fh, "wb") as gz:
                shutil.copyfileobj(resp, gz)
        else:
            shutil.copyfileobj(resp, fh)
    tmp.replace(path)
    return path


def iter_features(path: Path):
    """Stream features from an OpenSkiMap FeatureCollection.

    OpenSkiMap writes one feature per line (separated by ',' lines), so we can
    parse line by line instead of loading hundreds of MB into memory.
    """
    with gzip.open(path, "rt", encoding="utf-8") as fh:
        for line in fh:
            line = line.strip().rstrip(",")
            if line.startswith('{"type": "FeatureCollection"') or not line.startswith("{"):
                continue
            yield json.loads(line)


# --------------------------------------------------------------------------
# Geometry helpers
# --------------------------------------------------------------------------

def coords_of(geom: dict):
    """Yield every [lon, lat, ...] position in a geometry."""
    t, c = geom["type"], geom["coordinates"]
    if t == "Point":
        yield c
    elif t in ("LineString", "MultiPoint"):
        yield from c
    elif t in ("Polygon", "MultiLineString"):
        for ring in c:
            yield from ring
    elif t == "MultiPolygon":
        for poly in c:
            for ring in poly:
                yield from ring


def in_bbox(geom: dict) -> bool:
    lo_x, lo_y, hi_x, hi_y = BBOX
    return any(lo_x <= p[0] <= hi_x and lo_y <= p[1] <= hi_y for p in coords_of(geom))


def _perp_dist(p, a, b) -> float:
    (x, y), (x1, y1), (x2, y2) = p, a, b
    dx, dy = x2 - x1, y2 - y1
    if dx == 0 and dy == 0:
        return ((x - x1) ** 2 + (y - y1) ** 2) ** 0.5
    t = max(0.0, min(1.0, ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy)))
    px, py = x1 + t * dx, y1 + t * dy
    return ((x - px) ** 2 + (y - py) ** 2) ** 0.5


def simplify(line: list, tol: float) -> list:
    """Iterative Douglas-Peucker on a list of [lon, lat] points."""
    if len(line) < 3:
        return line
    keep = [False] * len(line)
    keep[0] = keep[-1] = True
    stack = [(0, len(line) - 1)]
    while stack:
        s, e = stack.pop()
        best, idx = 0.0, -1
        for i in range(s + 1, e):
            d = _perp_dist(line[i], line[s], line[e])
            if d > best:
                best, idx = d, i
        if best > tol and idx != -1:
            keep[idx] = True
            stack.append((s, idx))
            stack.append((idx, e))
    return [p for p, k in zip(line, keep) if k]


def clean_line(line: list) -> list:
    pts = [[round(p[0], PRECISION), round(p[1], PRECISION)] for p in line]
    pts = simplify(pts, SIMPLIFY_TOL)
    # drop consecutive duplicates introduced by rounding
    out = [pts[0]]
    for p in pts[1:]:
        if p != out[-1]:
            out.append(p)
    return out


def clean_geometry(geom: dict) -> dict | None:
    t, c = geom["type"], geom["coordinates"]
    if t == "LineString":
        line = clean_line(c)
        return {"type": t, "coordinates": line} if len(line) >= 2 else None
    if t == "MultiLineString":
        lines = [l for l in (clean_line(x) for x in c) if len(l) >= 2]
        return {"type": t, "coordinates": lines} if lines else None
    if t == "Polygon":
        rings = [r for r in (clean_line(x) for x in c) if len(r) >= 4]
        return {"type": t, "coordinates": rings} if rings else None
    if t == "MultiPolygon":
        polys = []
        for poly in c:
            rings = [r for r in (clean_line(x) for x in poly) if len(r) >= 4]
            if rings:
                polys.append(rings)
        return {"type": t, "coordinates": polys} if polys else None
    return None


# --------------------------------------------------------------------------
# Ski area + feature filtering
# --------------------------------------------------------------------------

def find_ski_area_ids(refresh: bool) -> dict[str, str]:
    """Ski areas in the bbox whose name mentions Huez (the Grand Domaine).

    Les Deux Alpes' marker also falls inside the box, so we match by name
    rather than location alone.
    """
    ids = {}
    for f in iter_features(cached_gz("ski_areas", refresh)):
        p = f["properties"]
        name = p.get("name") or ""
        if (f.get("geometry") and in_bbox(f["geometry"]) and "huez" in name.lower()
                and "downhill" in (p.get("activities") or [])):
            ids[p["id"]] = name
    return ids


def area_ids(props: dict) -> set[str]:
    out = set()
    for a in props.get("skiAreas") or []:
        if isinstance(a, dict):
            out.add((a.get("properties") or a).get("id"))
        elif isinstance(a, str):
            out.add(a)
    return out


def area_polygons(props: dict, ski_area_ids: set[str]) -> list[list]:
    """Outer rings of the matching ski-area polygons embedded in a feature."""
    rings = []
    for a in props.get("skiAreas") or []:
        if not isinstance(a, dict) or (a.get("properties") or {}).get("id") not in ski_area_ids:
            continue
        g = a.get("geometry") or {}
        if g.get("type") == "Polygon":
            rings.append(g["coordinates"][0])
        elif g.get("type") == "MultiPolygon":
            rings.extend(p[0] for p in g["coordinates"])
    return rings


def point_in_ring(pt, ring) -> bool:
    x, y = pt[0], pt[1]
    inside = False
    j = len(ring) - 1
    for i in range(len(ring)):
        xi, yi = ring[i][0], ring[i][1]
        xj, yj = ring[j][0], ring[j][1]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
            inside = not inside
        j = i
    return inside


class AreaFilter:
    """Keep features assigned to the Grand Domaine, plus unassigned features
    (e.g. short link runs OpenSkiMap didn't attach to an area) that lie inside
    the Grand Domaine outline."""

    def __init__(self, ski_area_ids: set[str]):
        self.ids = ski_area_ids
        self.rings: list[list] = []

    def __call__(self, f: dict) -> bool:
        if not f.get("geometry") or not in_bbox(f["geometry"]):
            return False
        props = f["properties"]
        ids = area_ids(props)
        if ids:
            if ids & self.ids:
                if not self.rings:
                    self.rings = area_polygons(props, self.ids)
                return True
            return False
        pts = list(coords_of(f["geometry"]))
        mid = pts[len(pts) // 2]
        return any(point_in_ring(mid, r) for r in self.rings)


def slim_run(f: dict) -> dict | None:
    p = f["properties"]
    uses = p.get("uses") or []
    if "downhill" not in uses:
        return None
    if p.get("status") not in (None, "operating"):
        return None
    geom = clean_geometry(f["geometry"])
    if not geom:
        return None
    difficulty = p.get("difficulty")
    props = {
        "id": p.get("id"),
        "name": p.get("name"),
        "ref": p.get("ref"),
        "difficulty": difficulty,
        "grade": FRENCH_GRADE.get(difficulty or "", "unknown"),
    }
    return {"type": "Feature", "properties": {k: v for k, v in props.items() if v is not None}, "geometry": geom}


def slim_lift(f: dict) -> dict | None:
    p = f["properties"]
    if p.get("status") not in (None, "operating"):
        return None
    geom = clean_geometry(f["geometry"])
    if not geom:
        return None
    props = {
        "id": p.get("id"),
        "name": p.get("name"),
        "ref": p.get("ref"),
        "liftType": p.get("liftType"),
    }
    return {"type": "Feature", "properties": {k: v for k, v in props.items() if v is not None}, "geometry": geom}


# --------------------------------------------------------------------------
# Featured video matching
# --------------------------------------------------------------------------

ABBREVIATIONS = {"bd": "boulevard", "st": "saint", "ste": "sainte"}
ARTICLES = {"le", "la", "les", "l", "du", "de", "des", "d"}


def norm_name(name: str) -> str:
    """Accent/case/punctuation-insensitive key; drops articles and plural 's'."""
    s = unicodedata.normalize("NFKD", name)
    s = "".join(ch for ch in s if not unicodedata.combining(ch)).lower()
    s = re.sub(r"[^a-z0-9]+", " ", s)
    words = []
    for w in s.split():
        w = ABBREVIATIONS.get(w, w)
        if w in ARTICLES:
            continue
        if len(w) > 3 and w.endswith("s"):
            w = w[:-1]
        words.append(w)
    return " ".join(words)


def fuzzy_key(key: str) -> str:
    """Looser key for spelling variants: collapse doubled letters and drop a
    trailing 'e' per word (Chavanus/Chavannus, Carrelete/Carrelet, Ancoli/Ancolie)."""
    words = []
    for w in key.split():
        w = re.sub(r"(.)\1+", r"\1", w)
        if len(w) > 3 and w.endswith("e"):
            w = w[:-1]
        words.append(w)
    return " ".join(words)


def name_parts(name: str) -> list[str]:
    """OSM sometimes joins several piste names in one feature: 'Poutran, Chardons'."""
    return [n for n in (x.strip() for x in name.split(",")) if n]


def attach_videos(runs: list[dict], lifts: list[dict]) -> None:
    featured = json.loads((OUT / "featured.json").read_text(encoding="utf-8"))
    for kind, entries, feats in (("lift", featured.get("lifts", []), lifts), ("run", featured.get("runs", []), runs)):
        by_key: dict[str, list[dict]] = {}
        by_fuzzy: dict[str, list[dict]] = {}
        for f in feats:
            for part in name_parts(f["properties"].get("name") or ""):
                k = norm_name(part)
                by_key.setdefault(k, []).append(f)
                by_fuzzy.setdefault(fuzzy_key(k), []).append(f)
        unmatched = []
        for e in entries:
            key = norm_name(e["name"])
            hits = by_key.get(key, [])
            if not hits:
                hits = by_fuzzy.get(fuzzy_key(key), [])
                if hits:
                    osm = sorted({h["properties"]["name"] for h in hits})
                    print(f"  fuzzy {kind} match: {e['name']!r} -> {osm}", file=sys.stderr)
            if not hits:
                unmatched.append(e)
                continue
            for f in {id(h): h for h in hits}.values():
                p = f["properties"]
                p["videoId"] = e["videoId"]
                p["start"] = e.get("start", 0)
                if e.get("end"):  # = the next chapter's start: where "Ride it" stops
                    p["end"] = e["end"]
                if e.get("headline"):
                    p["headline"] = True
                if e.get("blurb"):
                    p["blurb"] = e["blurb"]
                if e.get("grade") and p.get("grade") not in (None, "unknown") and e["grade"] != p["grade"]:
                    print(f"  note: {kind} '{e['name']}' graded {e['grade']} in featured.json, "
                          f"{p['grade']} in OpenSkiMap ({p.get('name')})", file=sys.stderr)
        matched = len(entries) - len(unmatched)
        print(f"Featured {kind}s matched: {matched}/{len(entries)}", file=sys.stderr)
        for e in unmatched:
            print(f"  UNMATCHED {kind}: {e['name']!r} (key '{norm_name(e['name'])}')", file=sys.stderr)


# --------------------------------------------------------------------------

def write_fc(path: Path, feats: list[dict]) -> None:
    fc = {
        "type": "FeatureCollection",
        "attribution": "© OpenStreetMap contributors, OpenSkiMap.org (ODbL)",
        "features": feats,
    }
    path.write_text(json.dumps(fc, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"Wrote {path.relative_to(ROOT)}: {len(feats)} features, {path.stat().st_size / 1024:.0f} KB",
          file=sys.stderr)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--refresh", action="store_true", help="re-download OpenSkiMap files")
    args = ap.parse_args()

    areas = find_ski_area_ids(args.refresh)
    print("Ski areas in bbox:", file=sys.stderr)
    for i, n in areas.items():
        print(f"  {n}  [{i}]", file=sys.stderr)
    if not areas:
        sys.exit("No Alpe d'Huez ski area found in OpenSkiMap data.")
    # Lifts first: they are reliably assigned to the ski area, so the filter
    # learns the Grand Domaine outline before it sees unassigned runs.
    keep = AreaFilter(set(areas))
    lifts = [l for f in iter_features(cached_gz("lifts", args.refresh))
             if keep(f) and (l := slim_lift(f))]
    runs = [r for f in iter_features(cached_gz("runs", args.refresh))
            if keep(f) and (r := slim_run(f))]

    attach_videos(runs, lifts)

    tele = [l for l in lifts if "telecentre" in norm_name(l["properties"].get("name", "")).replace(" ", "")]
    if tele:
        print(f"Télécentre lift found: {len(tele)} segment(s): "
              f"{sorted({l['properties']['name'] for l in tele})}", file=sys.stderr)
    else:
        print("WARNING: no lift named like 'Télécentre' found. Check lift names by hand.", file=sys.stderr)

    OUT.mkdir(parents=True, exist_ok=True)
    write_fc(OUT / "runs.geojson", runs)
    write_fc(OUT / "lifts.geojson", lifts)


if __name__ == "__main__":
    main()
