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
| `public/data/featured.json` | Hand-written: run/lift → YouTube video + start time |
| `public/data/pins.json` | Hand-written: our pins, checked on satellite imagery |
| `public/og-image.jpg` | `python scripts/make_og_image.py` over a map capture (link preview) |

The fetch script also matches `featured.json` names to the OpenSkiMap runs and prints anything it couldn't match.

## Deploy

Pushing to `main` builds and deploys to GitHub Pages (`.github/workflows/deploy.yml`).
In the repo settings, **Pages → Build and deployment → Source** must be **GitHub Actions**.

## Credits

Map data © OpenStreetMap contributors, OpenSkiMap (ODbL). Imagery © Esri, Maxar, Earthstar Geographics.
Terrain: AWS Terrain Tiles (Mapzen). Videos: Chasing Snow on YouTube.
Community data may have gaps: for reference, not navigation.
