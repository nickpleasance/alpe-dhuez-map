import maplibregl, { type GeoJSONSource, type LngLatLike } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import './style.css';
import {
  GRADES,
  RUN_LAYER_FILTERS,
  TAPPABLE_LAYERS,
  TELECENTRE,
  TILE_BOUNDS,
  addPlayIcons,
  dataUrl,
  gradeFilter,
  mapStyle,
  type Grade,
} from './mapStyle';
import { hydrateIcons } from './icons';
import { addPins, closePinPopup, fetchPins } from './pins';
import { closeSheet, openSheet, prewarmVideo, sheetInsets } from './sheet';

type FC = GeoJSON.FeatureCollection<GeoJSON.Geometry, Record<string, any>>;
type Feat = FC['features'][number];

// Kick off the data downloads straight away (index.html preloads them), in
// parallel with the map style, instead of waiting for the style to load first.
const getJson = (file: string) => fetch(dataUrl(file)).then((r) => r.json());
const dataReady = Promise.all([getJson('runs.geojson'), getJson('lifts.geojson')]) as Promise<[FC, FC]>;
const pinsReady = fetchPins();

// Opening view: tilted 3D, looking north-east from above the village up the
// Grand Domaine, with the apartment (Vieil Alpe) in the lower part of the frame.
const HOME_VIEW = {
  center: [6.0775, 45.0995] as LngLatLike,
  zoom: window.innerWidth < 600 ? 12.75 : 13.1,
  pitch: 60,
  bearing: 55,
};

hydrateIcons();

const map = new maplibregl.Map({
  container: 'map',
  style: mapStyle,
  ...HOME_VIEW,
  // Stay over the local area: only its tiles exist, and a lower max tilt
  // keeps far-off horizon tiles from being requested.
  maxBounds: [
    [TILE_BOUNDS[0], TILE_BOUNDS[1]],
    [TILE_BOUNDS[2], TILE_BOUNDS[3]],
  ],
  minZoom: 11,
  maxZoom: 17.5,
  maxPitch: 70,
  // iPhones are 3x screens: rendering a 3D map at 3x is 2.25x the pixels of 2x
  // for no visible gain, and the GPU cost is what makes panning stutter.
  pixelRatio: Math.min(window.devicePixelRatio || 1, 2),
  attributionControl: false,
});

map.addControl(
  new maplibregl.AttributionControl({
    compact: true,
    customAttribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  }),
  'bottom-right',
);

// ---------------------------------------------------------------------------
// Map buttons (top right): compass, 2D/3D, zoom
// ---------------------------------------------------------------------------

const needle = document.querySelector('#compass .needle') as HTMLElement;
const pitchBtn = document.getElementById('pitch-btn') as HTMLButtonElement;
function syncMapButtons() {
  needle.style.transform = `rotate(${-map.getBearing()}deg)`;
  const flat = map.getPitch() < 10;
  pitchBtn.textContent = flat ? '3D' : '2D';
  pitchBtn.setAttribute('aria-label', flat ? 'Switch to 3D view' : 'Switch to 2D view');
}
map.on('rotate', syncMapButtons);
map.on('pitchend', syncMapButtons);
syncMapButtons();
document.getElementById('compass')!.addEventListener('click', () => map.easeTo({ bearing: 0, duration: 600 }));
pitchBtn.addEventListener('click', () =>
  map.easeTo({ pitch: map.getPitch() < 10 ? HOME_VIEW.pitch : 0, duration: 700 }),
);
document.getElementById('zoom-in')!.addEventListener('click', () => map.zoomIn());
document.getElementById('zoom-out')!.addEventListener('click', () => map.zoomOut());

// Keep the attribution button just above the floating dock.
const dock = document.querySelector('.dock') as HTMLElement;
new ResizeObserver(() => {
  const h = window.innerHeight - dock.getBoundingClientRect().top + 8;
  document.documentElement.style.setProperty('--dock-h', `${Math.round(h)}px`);
}).observe(dock);

// Launch screen: fade out once the first full view has rendered, but never
// hold it more than 2 s after the map first draws (far-off tiles on a slow
// connection can keep 'load' waiting), nor 8 s in total.
const splash = document.getElementById('splash');
const hideSplash = () => {
  if (!splash || splash.classList.contains('hide')) return;
  splash.classList.add('hide');
  setTimeout(() => splash.remove(), 600);
};
map.once('load', hideSplash);
map.once('render', () => setTimeout(hideSplash, 2000));
// Startup timing marks (DevTools > Performance, or performance.getEntriesByType('mark')).
performance.mark('map-created');
map.once('style.load', () => performance.mark('style-loaded'));
map.once('render', () => performance.mark('first-render'));
map.once('load', () => performance.mark('map-loaded'));

// Once the map is fully in, boot the YouTube player in the background so the
// first run tapped plays almost straight away. Skipped in data-saver mode.
map.once('load', () => {
  const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;
  if (saveData) return;
  const idle = window.requestIdleCallback ?? ((cb: () => void) => setTimeout(cb, 1500));
  idle(() => {
    dataReady.then(([r]) => {
      const first = r.features.find((f) => f.properties.headline && f.properties.videoId) ?? r.features.find((f) => f.properties.videoId);
      if (first) prewarmVideo(first.properties.videoId);
    });
  });
});
setTimeout(hideSplash, 8000);

// Offline + instant repeat visits: cache the app and every tile seen (public/sw.js).
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}

// ---------------------------------------------------------------------------
// Geometry helpers
// ---------------------------------------------------------------------------

function lineCoords(g: GeoJSON.Geometry): GeoJSON.Position[][] {
  switch (g.type) {
    case 'LineString':
      return [g.coordinates];
    case 'MultiLineString':
    case 'Polygon':
      return g.coordinates;
    case 'MultiPolygon':
      return g.coordinates.flat();
    default:
      return [];
  }
}

function lineLength(c: GeoJSON.Position[]): number {
  let d = 0;
  for (let i = 1; i < c.length; i++) d += Math.hypot(c[i][0] - c[i - 1][0], c[i][1] - c[i - 1][1]);
  return d;
}

function midpoint(features: Feat[]): GeoJSON.Position | null {
  const lines = features.flatMap((f) => lineCoords(f.geometry));
  if (!lines.length) return null;
  const longest = lines.reduce((a, b) => (lineLength(b) > lineLength(a) ? b : a));
  return longest[Math.floor(longest.length / 2)];
}

function boundsOf(features: Feat[]): maplibregl.LngLatBounds | null {
  const b = new maplibregl.LngLatBounds();
  let any = false;
  for (const f of features)
    for (const line of lineCoords(f.geometry))
      for (const p of line) {
        b.extend([p[0], p[1]]);
        any = true;
      }
  return any ? b : null;
}

// ---------------------------------------------------------------------------
// Data
// ---------------------------------------------------------------------------

let runs: FC = { type: 'FeatureCollection', features: [] };
let lifts: FC = { type: 'FeatureCollection', features: [] };

/** All segments that belong to the same named run/lift (OSM splits runs into pieces). */
function segmentsOf(kind: 'run' | 'lift', props: Record<string, any>): Feat[] {
  const fc = kind === 'run' ? runs : lifts;
  if (!props.name) return fc.features.filter((f) => f.properties.id === props.id);
  return fc.features.filter(
    (f) => f.properties.name === props.name && (kind === 'lift' || f.properties.grade === props.grade),
  );
}

async function loadData() {
  [runs, lifts] = await dataReady;
  (map.getSource('runs') as GeoJSONSource).setData(runs);
  (map.getSource('lifts') as GeoJSONSource).setData(lifts);

  const tele = lifts.features.filter((f) => f.properties.name === TELECENTRE);
  const teleMid = midpoint(tele);
  if (teleMid) {
    (map.getSource('telecentre-point') as GeoJSONSource).setData({
      type: 'Feature',
      properties: {},
      geometry: { type: 'Point', coordinates: teleMid },
    });
  } else {
    console.warn('Télécentre lift not found in lifts.geojson');
  }

  // One ▶ badge per run that has a video, on its longest segment.
  const groups = new Map<string, Feat[]>();
  for (const f of runs.features) {
    if (!f.properties.videoId) continue;
    const key = `${f.properties.name}|${f.properties.grade}`;
    groups.set(key, [...(groups.get(key) ?? []), f]);
  }
  const points: Feat[] = [];
  for (const feats of groups.values()) {
    const mid = midpoint(feats);
    if (mid) {
      const length = feats.flatMap((f) => lineCoords(f.geometry)).reduce((s, c) => s + lineLength(c), 0);
      points.push({
        type: 'Feature',
        properties: { ...feats[0].properties, kind: 'run', length },
        geometry: { type: 'Point', coordinates: mid },
      });
    }
  }
  (map.getSource('headline-points') as GeoJSONSource).setData({ type: 'FeatureCollection', features: points });
}

// ---------------------------------------------------------------------------
// Tap a run or lift -> bottom sheet + frame it
// ---------------------------------------------------------------------------

const SELECTED_SOURCE = 'selected';

function highlight(features: Feat[]) {
  (map.getSource(SELECTED_SOURCE) as GeoJSONSource | undefined)?.setData({
    type: 'FeatureCollection',
    features,
  });
}

/** On phones the open legend covers much of the map: fold it when the map is used. */
function foldLegendOnPhone() {
  if (window.matchMedia('(min-width: 700px)').matches) return;
  legend.classList.remove('open');
  legendBtn.setAttribute('aria-expanded', 'false');
}

function select(kind: 'run' | 'lift', props: Record<string, any>) {
  closePinPopup();
  const segs = segmentsOf(kind, props);
  const p = segs[0]?.properties ?? props;
  openSheet(
    {
      kind,
      name: p.name ?? (kind === 'run' ? 'Unnamed run' : 'Unnamed lift'),
      grade: p.grade,
      liftType: p.liftType,
      blurb: p.blurb,
      videoId: p.videoId,
      start: p.start,
    },
    () => highlight([]),
  );
  highlight(segs);

  const bounds = boundsOf(segs);
  if (bounds) {
    // wait a frame so the sheet has its final height
    requestAnimationFrame(() => frame(segs, bounds));
  }
}

/** Ease the camera to show the whole run/lift in the part of the map the sheet leaves free. */
function frame(segs: Feat[], bounds: maplibregl.LngLatBounds) {
  const pad = Math.min(60, window.innerWidth * 0.12);
  const inset = sheetInsets();
  const box = {
    left: pad,
    top: pad + 20,
    right: window.innerWidth - inset.right - pad,
    bottom: window.innerHeight - inset.bottom - pad,
  };
  map.fitBounds(bounds, {
    padding: { top: box.top, left: box.left, right: window.innerWidth - box.right, bottom: window.innerHeight - box.bottom },
    bearing: map.getBearing(),
    pitch: Math.min(map.getPitch(), 55),
    maxZoom: 16,
    duration: 1200,
  });

  // fitBounds works on flat 2D bounds; with tilted 3D terrain the high end of
  // a long run (Pic Blanc, 3300 m) projects above the frame. After each move
  // (when terrain heights are current) measure where the line really lands
  // and zoom out around the middle of the free area until it fits.
  const pts = segs.flatMap((f) => lineCoords(f.geometry)).flat();
  const mid: [number, number] = [(box.left + box.right) / 2, (box.top + box.bottom) / 2];
  let tries = 0;
  const check = () => {
    if (++tries > 4) return;
    const proj = pts.map((p) => map.project([p[0], p[1]]));
    // distance of the furthest point from the box centre, relative to the box half-size
    let over = 0;
    for (const q of proj) {
      over = Math.max(
        over,
        Math.abs(q.x - mid[0]) / ((box.right - box.left) / 2),
        Math.abs(q.y - mid[1]) / ((box.bottom - box.top) / 2),
      );
    }
    if (!Number.isFinite(over) || over <= 1.02) return;
    map.once('moveend', check);
    map.easeTo({
      zoom: map.getZoom() - Math.min(Math.max(Math.log2(over * 1.08), 0.25), 1.5),
      around: map.unproject(mid),
      duration: 500,
    });
  };
  map.once('moveend', check);
}

map.on('click', (e) => {
  // Taps on a pin open its popup (handled by the marker); don't also select the run under it.
  if ((e.originalEvent.target as Element | null)?.closest?.('.maplibregl-marker')) return;
  // Every tap on the map dismisses what was open before it.
  closePinPopup();
  foldLegendOnPhone();
  const r = 12; // generous touch radius
  const hits = map.queryRenderedFeatures(
    [
      [e.point.x - r, e.point.y - r],
      [e.point.x + r, e.point.y + r],
    ],
    { layers: TAPPABLE_LAYERS },
  );
  if (!hits.length) {
    closeSheet();
    return;
  }
  // Prefer the closest-to-top layer, then lifts over runs (lifts sit on top of runs).
  hits.sort((a, b) => TAPPABLE_LAYERS.indexOf(a.layer.id) - TAPPABLE_LAYERS.indexOf(b.layer.id));
  const f = hits[0];
  select(f.layer.id === 'lifts-hit' ? 'lift' : 'run', f.properties);
});

for (const id of TAPPABLE_LAYERS) {
  map.on('mouseenter', id, () => (map.getCanvas().style.cursor = 'pointer'));
  map.on('mouseleave', id, () => (map.getCanvas().style.cursor = ''));
}

// ---------------------------------------------------------------------------
// Controls: grade chips, shops toggle, back to apartment, legend
// ---------------------------------------------------------------------------

const activeGrades = new Set<Grade>(GRADES);

function applyGradeFilter() {
  const gf = gradeFilter(activeGrades);
  for (const [layer, base] of Object.entries(RUN_LAYER_FILTERS)) {
    map.setFilter(layer, gf ? (['all', base, gf] as maplibregl.FilterSpecification) : base);
  }
}

document.querySelectorAll<HTMLButtonElement>('.chip[data-grade]').forEach((chip) => {
  chip.addEventListener('click', () => {
    const g = chip.dataset.grade as Grade;
    if (activeGrades.has(g)) activeGrades.delete(g);
    else activeGrades.add(g);
    // Never allow "nothing": turning off the last chip turns everything back on.
    if (activeGrades.size === 0) GRADES.forEach((x) => activeGrades.add(x));
    document.querySelectorAll<HTMLButtonElement>('.chip[data-grade]').forEach((c) => {
      c.setAttribute('aria-pressed', String(activeGrades.has(c.dataset.grade as Grade)));
    });
    applyGradeFilter();
  });
});

const legend = document.getElementById('legend') as HTMLElement;
const legendBtn = document.getElementById('legend-toggle') as HTMLButtonElement;
legendBtn.addEventListener('click', () => {
  const open = legend.classList.toggle('open');
  legendBtn.setAttribute('aria-expanded', String(open));
});
// Compact attribution starts expanded; fold it so it doesn't cover the map on phones.
map.once('load', () => {
  document.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show');
});

// Start with the legend open on larger screens, folded on phones.
if (window.matchMedia('(min-width: 700px)').matches) {
  legend.classList.add('open');
  legendBtn.setAttribute('aria-expanded', 'true');
}

// Add our data as soon as the style is ready, without waiting for 'load'
// (which only fires once every basemap + terrain tile is in).
map.once('style.load', async () => {
  addPlayIcons(map);
  map.addSource(SELECTED_SOURCE, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  map.addLayer(
    {
      id: 'selected-line',
      type: 'line',
      source: SELECTED_SOURCE,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#ffffff', 'line-width': 9, 'line-opacity': 0.85, 'line-blur': 2 },
    },
    'runs-line',
  );

  await loadData();
  const pins = await addPins(map, pinsReady, () => {
    closeSheet();
    foldLegendOnPhone();
  });

  const shopsBtn = document.getElementById('shops-toggle') as HTMLButtonElement;
  shopsBtn.addEventListener('click', () => {
    const on = shopsBtn.getAttribute('aria-pressed') !== 'true';
    shopsBtn.setAttribute('aria-pressed', String(on));
    pins.setShopsVisible(on);
  });

  document.getElementById('home-btn')!.addEventListener('click', () => {
    closeSheet();
    closePinPopup();
    map.flyTo({ ...HOME_VIEW, duration: 2000, essential: true });
  });
});

// Handy while developing: expose the map for console inspection.
(window as unknown as { map: maplibregl.Map }).map = map;
