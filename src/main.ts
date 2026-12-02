import maplibregl, { type GeoJSONSource, type LngLatLike } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import './style.css';
import {
  GRADES,
  GRADE_COLORS,
  RUN_LAYER_FILTERS,
  TAPPABLE_LAYERS,
  TELECENTRE,
  TELECENTRE_COLOR,
  TILE_BOUNDS,
  UNKNOWN_RUN,
  addPlayIcons,
  dataUrl,
  gradeFilter,
  mapStyle,
  type Grade,
} from './mapStyle';
import { hydrateIcons } from './icons';
import { addPins, closePinPopup, fetchPins, type PinLayer } from './pins';
import { frameRoute, prefersReducedMotion, startRide, type Ride } from './ride';
import { closeSheet, openSheet, prewarmVideo, setRideProgress, setRiding, sheetInsets } from './sheet';
import { playerReady } from './video';

type FC = GeoJSON.FeatureCollection<GeoJSON.Geometry, Record<string, any>>;
type Feat = FC['features'][number];

// Kick off the data downloads straight away (index.html preloads them), in
// parallel with the map style, instead of waiting for the style to load first.
const getJson = (file: string) => fetch(dataUrl(file)).then((r) => r.json());
const dataReady = Promise.all([getJson('runs.geojson'), getJson('lifts.geojson')]) as Promise<[FC, FC]>;
const pinsReady = fetchPins();

// Opening view / "Whole resort": tilted 3D, looking north-east from above the
// village up the Grand Domaine, with the apartment (Vieil Alpe) low in the frame.
const RESORT_VIEW = {
  center: [6.0775, 45.0995] as LngLatLike,
  zoom: window.innerWidth < 600 ? 12.75 : 13.1,
  pitch: 60,
  bearing: 55,
};
// "Back to apartment": the village around the apartment, close enough to read the pins.
const APARTMENT: [number, number] = [6.06492, 45.09088];
// Looking south over the village: the bars on route du Coulet (just north of
// the apartment) then sit in front of its pin instead of hidden behind it.
const TOWN_VIEW = { center: [6.065, 45.0905] as LngLatLike, zoom: 15.6, pitch: 55, bearing: 200 };
// Camera moves: one smooth move, ~1 s, gentle zoom-out arc.
// (Each also clears any padding a "Ride it" left behind.)
const MOVE = { duration: 1100, curve: 1.2, essential: true, padding: { top: 0, bottom: 0, left: 0, right: 0 } };
const isPhone = window.matchMedia('(pointer: coarse)').matches;

hydrateIcons();

const map = new maplibregl.Map({
  container: 'map',
  style: mapStyle,
  ...RESORT_VIEW,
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
  fadeDuration: 150, // snappier label / icon fades
  renderWorldCopies: false,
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
  map.easeTo({ pitch: map.getPitch() < 10 ? RESORT_VIEW.pitch : 0, duration: 700 }),
);
document.getElementById('zoom-in')!.addEventListener('click', () => map.zoomIn());
document.getElementById('zoom-out')!.addEventListener('click', () => map.zoomOut());

// Keep the attribution button just above the floating dock.
const dock = document.querySelector('.dock') as HTMLElement;
new ResizeObserver(() => {
  const h = window.innerHeight - dock.getBoundingClientRect().top + 8;
  document.documentElement.style.setProperty('--dock-h', `${Math.round(h)}px`);
}).observe(dock);

// Launch screen: stays up until everything heavy is done, so the map is smooth
// from the first swipe: every tile of the opening view loaded ('load'), the
// YouTube player booted in the background (it's ~1 MB of script that would
// otherwise compete with your first pans), and the map settled ('idle').
// Never longer than 15 s, whatever happens.
const splash = document.getElementById('splash');
const hideSplash = () => {
  if (!splash || splash.classList.contains('hide')) return;
  splash.classList.add('hide');
  setTimeout(() => splash.remove(), 600);
};
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const progress = (p: number) => splash?.style.setProperty('--p', String(p));
map.once('style.load', () => progress(0.2));
map.once('render', () => progress(0.4));
(async () => {
  await new Promise<void>((r) => map.once('load', () => r()));
  progress(0.65);
  const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;
  // Phones: no background player. A YouTube player booted while its box is
  // hidden plays black on iPhones, so there it starts on the first video tap.
  if (!saveData && !isPhone) {
    const [r, l] = await dataReady;
    // the Télécentre is the highlighted one, so it's the likeliest first tap
    const first =
      l.features.find((f) => f.properties.name === TELECENTRE && f.properties.videoId) ??
      r.features.find((f) => f.properties.videoId);
    if (first) {
      prewarmVideo(first.properties.videoId);
      // ready + a moment for the player's own start-up work to finish
      await Promise.race([playerReady().then(() => wait(800)), wait(7000)]);
    }
  }
  progress(0.9);
  await Promise.race([new Promise<void>((r) => map.once('idle', () => r())), wait(3000)]);
  progress(1);
  await wait(350); // let the bar fill before fading
  hideSplash();
})();
setTimeout(hideSplash, 15000);
// Startup timing marks (DevTools > Performance, or performance.getEntriesByType('mark')).
performance.mark('map-created');
map.once('style.load', () => performance.mark('style-loaded'));
map.once('render', () => performance.mark('first-render'));
map.once('load', () => performance.mark('map-loaded'));


// ---------------------------------------------------------------------------
// Desktop: the glass panels drop their backdrop blur while the map moves (it
// would be re-blurred every frame), and get it back ~200 ms after it stops.
// Phones have no blur at all (style.css), so nothing happens there.
// (Don't change the pixel ratio mid-move: that resizes the map, which cut
// short every swipe on iPhone.)
// ---------------------------------------------------------------------------

let settleTimer = 0;
let moving = false;
let probing = false; // frame() moves the camera invisibly to measure; ignore those
if (!isPhone) {
  map.on('movestart', () => {
    if (probing) return;
    clearTimeout(settleTimer);
    if (moving) return;
    moving = true;
    document.body.classList.add('map-moving');
  });
  map.on('moveend', () => {
    if (probing) return;
    clearTimeout(settleTimer);
    settleTimer = window.setTimeout(() => {
      moving = false;
      document.body.classList.remove('map-moving');
    }, 200);
  });
}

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

/** Point `f` of the way along the longest line, starting from the end nearer the apartment. */
function alongFromHome(features: Feat[], f: number): GeoJSON.Position | null {
  const lines = features.flatMap((x) => lineCoords(x.geometry));
  if (!lines.length) return null;
  let line = lines.reduce((a, b) => (lineLength(b) > lineLength(a) ? b : a));
  const d = (p: GeoJSON.Position) => Math.hypot(p[0] - APARTMENT[0], p[1] - APARTMENT[1]);
  if (d(line[0]) > d(line[line.length - 1])) line = [...line].reverse();
  const target = lineLength(line) * f;
  let acc = 0;
  for (let i = 1; i < line.length; i++) {
    const seg = Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]);
    if (acc + seg >= target) {
      const t = (target - acc) / (seg || 1);
      return [line[i - 1][0] + (line[i][0] - line[i - 1][0]) * t, line[i - 1][1] + (line[i][1] - line[i - 1][1]) * t];
    }
    acc += seg;
  }
  return line[line.length - 1];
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
  // Label + ▶ part-way up the lift, not at its middle: the middle is right by
  // the apartment pin, which would cover it.
  const teleMid = alongFromHome(tele, 0.72) ?? midpoint(tele);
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
  (map.getSource('video-points') as GeoJSONSource).setData({ type: 'FeatureCollection', features: points });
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

let ride: Ride | null = null;

function stopRide() {
  ride?.stop(); // its onEnd resets the sheet
  ride = null;
}

/** The map area left free by the open sheet (phones: above it; desktop: left of it). */
const freeArea = () => {
  const inset = sheetInsets();
  return { bottom: window.innerHeight - inset.bottom, right: window.innerWidth - inset.right };
};

function rideHooks(kind: 'run' | 'lift', segs: Feat[], p: Record<string, any>) {
  const lines = segs.flatMap((f) => (f.geometry.type.endsWith('Polygon') ? [] : lineCoords(f.geometry)));
  if (!lines.length) return undefined;
  const reduced = prefersReducedMotion();
  const color = kind === 'lift' ? TELECENTRE_COLOR : (GRADE_COLORS[p.grade as Grade] ?? UNKNOWN_RUN);
  return {
    label: reduced ? 'View route' : 'Ride it',
    start() {
      if (reduced) {
        const inset = sheetInsets();
        frameRoute(map, kind, lines, { top: 60, left: 40, right: inset.right + 40, bottom: inset.bottom + 40 });
        return;
      }
      stopRide();
      setRiding(true); // compact sheet first, so the free area is measured right
      requestAnimationFrame(() => {
        ride = startRide(map, {
          kind,
          lines,
          start: p.videoId ? (p.start ?? 0) : undefined,
          end: p.end,
          hasVideo: !!p.videoId,
          color,
          free: freeArea(),
          onProgress: setRideProgress,
          onEnd: () => {
            ride = null;
            setRiding(false);
          },
        });
        if (!ride) setRiding(false);
      });
    },
    stop: stopRide,
  };
}

function select(kind: 'run' | 'lift', props: Record<string, any>) {
  closePinPopup();
  stopRide();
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
    () => {
      stopRide();
      highlight([]);
    },
    rideHooks(kind, segs, p),
  );
  highlight(segs);

  const bounds = boundsOf(segs);
  if (bounds) {
    // wait a frame so the sheet has its final height
    requestAnimationFrame(() => frame(segs, bounds));
  }
}

/**
 * Show the whole run/lift in the part of the map the sheet leaves free, in one
 * smooth move.
 *
 * fitBounds works on flat 2D bounds; with tilted 3D terrain the high end of a
 * long run (Pic Blanc, 3300 m) projects above the frame. So the final view is
 * worked out first, invisibly: jump the camera there, measure where the line
 * really lands (terrain included), zoom out / recentre to fit, a few times,
 * then put the camera back. That all happens inside one task, before the next
 * frame is drawn. Then a single animated move goes to the result.
 */
/** Move a camera centre so the view shifts by (dx, dy) screen pixels (flat-ground estimate). */
function shiftByPixels(c: maplibregl.LngLat, dx: number, dy: number, v: { zoom: number; bearing: number; pitch: number }) {
  const mpp = (78271.5 * Math.cos((c.lat * Math.PI) / 180)) / 2 ** v.zoom; // metres per CSS pixel
  const right = dx * mpp;
  const forward = (-dy * mpp) / Math.max(Math.cos((v.pitch * Math.PI) / 180), 0.35);
  const b = (v.bearing * Math.PI) / 180;
  const east = right * Math.cos(b) + forward * Math.sin(b);
  const north = -right * Math.sin(b) + forward * Math.cos(b);
  return new maplibregl.LngLat(c.lng + east / (111320 * Math.cos((c.lat * Math.PI) / 180)), c.lat + north / 111320);
}

function frame(segs: Feat[], bounds: maplibregl.LngLatBounds) {
  const pad = Math.min(60, window.innerWidth * 0.12);
  const inset = sheetInsets();
  const W = window.innerWidth;
  const H = window.innerHeight;
  const box = { left: pad, top: pad + 20, right: W - inset.right - pad, bottom: H - inset.bottom - pad };
  const target = map.cameraForBounds(bounds, {
    padding: { top: box.top, left: box.left, right: W - box.right, bottom: H - box.bottom },
    bearing: map.getBearing(),
    maxZoom: 16,
  });
  if (!target?.center || target.zoom === undefined) return;
  let view = {
    center: maplibregl.LngLat.convert(target.center),
    zoom: target.zoom,
    bearing: map.getBearing(),
    pitch: Math.min(map.getPitch(), 55),
    padding: MOVE.padding,
  };

  const pts = segs.flatMap((f) => lineCoords(f.geometry)).flat();
  const mid = { x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 };
  const before = {
    center: map.getCenter(),
    zoom: map.getZoom(),
    bearing: map.getBearing(),
    pitch: map.getPitch(),
    padding: map.getPadding(),
    elevation: map.transform.elevation,
  };
  probing = true;
  try {
    for (let i = 0; i < 5; i++) {
      // at the ground height there, which is where the flight + settle end up
      map.jumpTo({ ...view, elevation: map.queryTerrainElevation(view.center) ?? undefined });
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const p of pts) {
        const q = map.project([p[0], p[1]]);
        minX = Math.min(minX, q.x);
        maxX = Math.max(maxX, q.x);
        minY = Math.min(minY, q.y);
        maxY = Math.max(maxY, q.y);
      }
      if (!Number.isFinite(minX)) break;
      const over = Math.max((maxX - minX) / (box.right - box.left), (maxY - minY) / (box.bottom - box.top));
      // move the camera so the line's middle lands on the free box's middle
      const dx = (minX + maxX) / 2 - mid.x;
      const dy = (minY + maxY) / 2 - mid.y;
      // (not map.unproject: over terrain it reads the depth of the last frame
      // actually drawn, which these invisible jumps never draw)
      const center = shiftByPixels(view.center, dx, dy, view);
      const dz = over > 1.02 ? -Math.min(Math.log2(over * 1.04), 1.5) : 0;
      view = { ...view, center, zoom: Math.min(view.zoom + dz, 16) };
      if (dz === 0 && Math.abs(dx) < 10 && Math.abs(dy) < 10) break;
    }
  } finally {
    map.jumpTo(before);
    probing = false;
  }
  map.flyTo({ ...view, ...MOVE });
  settleElevation();
}

let pins: PinLayer | null = null;

map.on('click', (e) => {
  foldLegendOnPhone();
  // Pins and "N places" bubbles first: they sit on top of everything.
  if (pins?.handleClick(e)) return;
  // Every other tap on the map dismisses what was open before it.
  closePinPopup();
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
  if (f.layer.id === 'telecentre-label') select('lift', { name: TELECENTRE });
  else select(f.layer.id === 'lifts-hit' ? 'lift' : 'run', f.properties);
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
      // a plain wider white line under the selected run (no blur: blur is costly at 2x)
      paint: {
        'line-color': '#ffffff',
        'line-width': ['interpolate', ['linear'], ['zoom'], 11, 6, 14, 10, 17, 16],
        'line-opacity': 0.9,
      },
    },
    'runs-line',
  );

  await loadData();
  pins = await addPins(
    map,
    pinsReady,
    () => {
      closeSheet();
      foldLegendOnPhone();
    },
    settleElevation,
  );

  for (const btn of document.querySelectorAll<HTMLButtonElement>('.icon-toggle')) {
    btn.addEventListener('click', () => {
      const on = btn.getAttribute('aria-pressed') !== 'true';
      btn.setAttribute('aria-pressed', String(on));
      pins?.setVisible(btn.dataset.kind as 'shop' | 'food', on);
    });
  }
});

const goTo = (view: typeof TOWN_VIEW) => {
  closeSheet();
  closePinPopup();
  foldLegendOnPhone();
  map.flyTo({ ...view, ...MOVE });
  settleElevation();
};

/**
 * After a programmatic flight, MapLibre keeps the centre height it estimated
 * from the coarse terrain seen at take-off, which can be ~200 m off once the
 * detailed terrain arrives, shifting the whole view up or down. Ease it onto
 * the real ground (a small, quick settle).
 */
let userMoves = 0;
map.on('movestart', (e) => {
  if ((e as { originalEvent?: Event }).originalEvent) userMoves++;
});
function settleElevation() {
  const mark = userMoves;
  // The detailed terrain tiles are requested only once the flight ends, so look
  // a few times over the next ~1.5 s; stop as soon as the user takes over.
  map.once('moveend', () => {
    const check = (tries: number) => {
      if (probing || ride || userMoves !== mark || map.isMoving()) return;
      const ground = map.queryTerrainElevation(map.getCenter());
      const from = map.transform.elevation;
      if (ground !== null && Math.abs(ground - from) > 15) {
        // easeTo/flyTo ignore `elevation` (only jumpTo honours it), so animate it here
        const t0 = performance.now();
        const step = () => {
          if (userMoves !== mark) return;
          const t = Math.min((performance.now() - t0) / 450, 1);
          map.jumpTo({ elevation: from + (ground - from) * (1 - (1 - t) ** 3) });
          if (t < 1) requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      } else if (tries > 0) {
        setTimeout(() => check(tries - 1), 350);
      }
    };
    setTimeout(() => check(4), 150);
  });
}
document.getElementById('home-btn')!.addEventListener('click', () => goTo(TOWN_VIEW));
document.getElementById('resort-btn')!.addEventListener('click', () => goTo(RESORT_VIEW));

// Handy while developing: the map and a run picker, from the console.
Object.assign(window, { map, selectRun: (name: string) => select('run', { name, grade: runs.features.find((f) => f.properties.name === name)?.properties.grade }) });
