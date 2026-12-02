# Alpe d'Huez 3D Ski Map — Project Brief

## Goal
A single shareable link, posted in our ski-trip WhatsApp community, that opens a phone-friendly
3D map of Alpe d'Huez. People should be able to see:
1. Where we're staying
2. What runs and lifts there are, and how hard they are

View-only. No accounts, no live GPS, no backend.

## Trip context
- Resort: Alpe d'Huez (Grand Domaine)
- Dates: around 27 Mar – 3 Apr 2027
- Group: mixed ability (beginners to confident skiers)
- Accommodation: Résidence Maison de l'Alpe, 63 route de la Poste, Quartier du Vieil Alpe,
  38750 L'Alpe d'Huez (just above the Tourist Office, about 50 m from the slopes).
  It sits right at the bottom of the **Télécentre** lift, which runs through the village.
  **Check every pin position by eye on satellite imagery. Don't trust geocoding alone.**

## Pins (public/data/pins.json)
| Pin | Category | Location info |
|---|---|---|
| 🏠 Résidence Maison de l'Alpe | home | 63 route de la Poste, Vieil Alpe |
| 🍾 La Folie Douce | apres | Top of the Marmottes 1 lift (from Les Bergers), 2300 m. Tourism-office coords: 45.103971, 6.096168 |
| 🍺 Moose Bar | apres | 82 route des Outaris |
| 🎸 Underground Bar ("The Undie") | apres | 164 chemin de la Chapelle |
| 🛒 Sherpa | shop | 96 route de la Poste (closest shop, a few doors from the apartment) |
| 🛒 Carrefour Montagne | shop | 15 avenue de l'Étendard (bigger supermarket, resort centre) |
| 🛒 Spar | shop | 205 avenue des Jeux |

Each pin: name, category, emoji, short note, optional link. Popups show name + note.

### Street View button (every pin)
- Each popup gets a "👀 Street View" button that opens Google Maps' Street View at that spot:
  `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=LAT,LNG`
  (optional `&heading=` to face the building). On phones this opens the Google Maps app. No API key needed.
- Store an optional `streetview: {lat, lng, heading}` per pin, because the best panorama point is often
  on the road outside, not the pin itself.
- Pins with no useful coverage (likely La Folie Douce up at 2300 m) hide the button
  or link to a photo instead.

## Highlighted lift
- Draw the **Télécentre** lift thicker or in an accent colour, labelled "Télécentre — right by the apartment".
  Find it by name in the OpenSkiMap lifts data. If it's missing or named differently, flag it rather than guess.
- It's also a headline item with a video. See "Run and lift videos".

## Stack
- **MapLibre GL JS**: free, no Mapbox billing, supports 3D terrain
- **Terrain DEM**: AWS Terrain Tiles (terrarium encoding, free, no key) or a MapTiler free-tier key
- **Base map**: satellite or topo raster/vector tiles (MapTiler free tier, or ESRI World Imagery with attribution)
- **Pistes and lifts**: OpenSkiMap GeoJSON (runs + lifts), clipped to the Alpe d'Huez Grand Domaine
  by a Python preprocessing script. Commit the clipped files into the repo as static assets.
- **Build**: Vite + plain TypeScript (no framework; keep the bundle small for the WhatsApp in-app browser)
- **Hosting**: GitHub Pages via GitHub Actions (free, HTTPS)

## Repo layout
```
alpe-dhuez-map/
├─ scripts/fetch_ski_data.py   # download OpenSkiMap runs/lifts, clip to bbox, write GeoJSON
├─ public/data/runs.geojson
├─ public/data/lifts.geojson
├─ public/data/pins.json       # our points: accommodation, etc.
├─ public/data/featured.json   # run/lift → YouTube video + start time (supplied)
├─ public/og-image.jpg         # WhatsApp link preview image (1200×630)
├─ src/main.ts
├─ src/style.css
├─ index.html                  # includes Open Graph meta tags
└─ .github/workflows/deploy.yml
```

## Run and lift videos
**`featured.json` is already written. Copy it to `public/data/featured.json`.** It holds:
- 1 lift (Télécentre) and 55 runs, each with a YouTube `videoId` and a `start` time (seconds). The runs were
  taken from the chapter markers of every video in Chasing Snow's "Alpe d'Huez - France" playlist (23 videos).
- `headline: true` on the three highlights: **Télécentre, Sarenne, Le Tunnel**.

Matching: chapter names won't always match the OpenSkiMap names exactly (accents, "Bd." = Boulevard,
"Chez Rogers" vs "Chez Roger", "Les/Le" prefixes, and some runs split into several OSM segments). Match loosely
(normalised, accent-insensitive), attach the video to every segment with that name, and **print a list of
unmatched names** rather than guessing.

Behaviour:
- **Headline items** get a subtle glow and a small ▶ marker. **Every other run with a video** just shows a small ▶ in
  its sheet/label (no markers everywhere, to avoid clutter).
- Tapping any run opens the sheet. If the run has a video it's embedded; if not, the sheet shows name + grade only.
- Tapping one slides up a **bottom sheet** (not a tiny popup) with the name, grade, a one-line blurb and the
  **YouTube video embedded inline**, already loaded at the start time, so one tap is enough.
  Try `autoplay=1&mute=1&playsinline=1` (mobile browsers only autoplay when muted). If autoplay is blocked,
  the player shows ready to play at the right timestamp.
- Use `youtube-nocookie.com/embed/ID?start=N&playsinline=1`. Only create the iframe on tap (keeps the load light).
- Always include a "Watch on YouTube" fallback link (some videos block embedding, and WhatsApp's browser can be fussy).
- While the sheet is open, the camera eases to frame the whole run or lift.
- Stretch goal: "▶ Ride it" moves the camera along the line while the video plays.

## Features (v1: all that's needed)
- Opens tilted in 3D, framed on the resort with the accommodation in view
- Terrain with mild exaggeration (~1.3×), plus hillshade
- Runs coloured by French grading: green / blue / red / black (map OpenSkiMap difficulty → colour)
- Lifts drawn as thin dark lines with a small icon/label
- Big, obvious "🏠 Our apartment" pin with a popup (name + address)
- Après pins (Folie Douce, Moose Bar, Underground) always visible
- **"🛒 Shops" toggle**, off by default, that shows the supermarket pins.
  Optionally also pull `shop=supermarket|convenience` from OpenStreetMap for the resort so nothing's missed.
- Tap a run or lift → popup with name and grade
- Difficulty filter chips (Green / Blue / Red / Black) so beginners can show only easy runs
- "Back to apartment" button that re-centres the camera
- Simple legend
- Attribution visible: © OpenStreetMap contributors, OpenSkiMap (ODbL), terrain/base-map provider
- Small note linking to the official Alpe d'Huez piste map ("for reference, not navigation")

## Nice-to-haves (only if v1 is done)
- Extra pins: ski hire, lift pass office, main meeting point
- A slow auto-rotate "fly-in" on first load

## Design
- Clean and minimal; soft dim dark UI (not near-black), readable on small screens
- Large tap targets; controls at the bottom for thumb reach

## Constraints and checks
- Must work in WhatsApp's in-app browser on iPhone **and** Android. Test early, after the first deploy.
- Aim for < 3 MB initial load. Simplify GeoJSON geometry if needed.
- Open Graph tags (og:title, og:description, og:image) so the link shows a preview card in WhatsApp.
- Community data may have gaps. Don't present it as a safety map.

## Build order
1. Scaffold Vite + TS, add MapLibre, render terrain + base map centred on Alpe d'Huez
2. Write `fetch_ski_data.py`, generate runs/lifts GeoJSON, render with difficulty colours
3. Add the accommodation pin, popups, legend, filters, back-to-apartment button
4. Add Open Graph tags and the preview image
5. Deploy to GitHub Pages, then test the link inside WhatsApp on both phone types
6. Polish (styling, load speed), then share in the community
