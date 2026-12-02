# Alpe d'Huez 3D Ski Map

A phone-friendly 3D map of Alpe d'Huez for our ski trip: where we're staying, every run and lift
coloured by difficulty, and videos of the runs. View-only, no backend. See [PLAN.md](PLAN.md) for the brief.

## Run locally

```sh
npm install
npm run dev      # http://localhost:5173
npm run build    # type-check + production build into dist/
```

## Data

| File | Source |
|---|---|
| `public/data/runs.geojson`, `lifts.geojson` | `python scripts/fetch_ski_data.py` (OpenSkiMap, clipped to the Grand Domaine; add `--refresh` to re-download) |
| `public/tiles/` | `python scripts/fetch_tiles.py`: basemap vector tiles (OpenFreeMap, z10–14) and terrain (AWS, z9–13) for the local area only, self-hosted so phones load fast |
| `public/data/featured.json` | Hand-written: run/lift → YouTube video + start time |
| `public/data/pins.json` | Hand-written: our pins, checked on satellite imagery |
| `public/fonts/` | Map label fonts (Noto Sans, Latin ranges) from protomaps basemaps-assets, self-hosted |
| `public/apple-touch-icon.png`, `icon-*.png`, `icon.svg` | `python scripts/make_icons.py` (home-screen / tab icon) |
| `public/og-image.jpg` | `python scripts/make_og_image.py` over a map capture (link preview) |

`public/sw.js` caches the app and every tile it has shown, so repeat visits are instant and the map
works with no signal on the mountain. **If you regenerate `public/tiles/`, bump `TILES` in `sw.js`**,
or returning phones keep the old tiles.

The fetch script also matches `featured.json` names to the OpenSkiMap runs and prints anything it couldn't match.

## Deploy

Pushing to `main` builds and deploys to GitHub Pages (`.github/workflows/deploy.yml`).
In the repo settings, **Pages → Build and deployment → Source** must be **GitHub Actions**.

## Credits

Map data © OpenStreetMap contributors, OpenSkiMap (ODbL). Basemap tiles: OpenFreeMap, © OpenMapTiles.
Terrain: AWS Terrain Tiles (Mapzen). Videos: Chasing Snow on YouTube.
Community data may have gaps: for reference, not navigation.
