import maplibregl, { type GeoJSONSource, type LngLatLike } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import './style.css';
import {
  GRADES,
  RUN_LAYER_FILTERS,
  TAPPABLE_LAYERS,
  TELECENTRE,
  addPlayIcons,
  dataUrl,
  gradeFilter,
  mapStyle,
  type Grade,
} from './mapStyle';
import { addPins } from './pins';
import { closeSheet, openSheet, sheetInsets } from './sheet';

type FC = GeoJSON.FeatureCollection<GeoJSON.Geometry, Record<string, any>>;
type Feat = FC['features'][number];

// Opening view: tilted 3D, looking north-east from above the village up the
// Grand Domaine, with the apartment (Vieil Alpe) in the lower part of the frame.
const HOME_VIEW = {
  center: [6.0775, 45.0995] as LngLatLike,
  zoom: window.innerWidth < 600 ? 12.75 : 13.1,
  pitch: 60,
  bearing: 55,
};

const map = new maplibregl.Map({
  container: 'map',
  style: mapStyle,
  ...HOME_VIEW,
  maxPitch: 80,
  attributionControl: false,
});

map.addControl(
  new maplibregl.AttributionControl({
    compact: true,
    customAttribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  }),
  'bottom-right',
);
map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'top-right');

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
  [runs, lifts] = await Promise.all([
    fetch(dataUrl('runs.geojson')).then((r) => r.json()),
    fetch(dataUrl('lifts.geojson')).then((r) => r.json()),
  ]);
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

  // One ▶ badge per headline run, on its longest segment.
  const groups = new Map<string, Feat[]>();
  for (const f of runs.features) {
    if (!f.properties.headline) continue;
    const key = `${f.properties.name}|${f.properties.grade}`;
    groups.set(key, [...(groups.get(key) ?? []), f]);
  }
  const points: Feat[] = [];
  for (const feats of groups.values()) {
    const mid = midpoint(feats);
    if (mid) {
      points.push({
        type: 'Feature',
        properties: { ...feats[0].properties, kind: 'run' },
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

function select(kind: 'run' | 'lift', props: Record<string, any>) {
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
// (which only fires once every satellite + terrain tile is in).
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
  const pins = await addPins(map);

  const shopsBtn = document.getElementById('shops-toggle') as HTMLButtonElement;
  shopsBtn.addEventListener('click', () => {
    const on = shopsBtn.getAttribute('aria-pressed') !== 'true';
    shopsBtn.setAttribute('aria-pressed', String(on));
    pins.setShopsVisible(on);
  });

  document.getElementById('home-btn')!.addEventListener('click', () => {
    closeSheet();
    map.flyTo({ ...HOME_VIEW, duration: 2000, essential: true });
  });
});

// Handy while developing: expose the map for console inspection.
(window as unknown as { map: maplibregl.Map }).map = map;
