import type {
  ExpressionSpecification,
  FilterSpecification,
  StyleSpecification,
} from 'maplibre-gl';

export const dataUrl = (file: string) =>
  new URL(`${import.meta.env.BASE_URL}data/${file}`, location.href).href;

export type Grade = 'green' | 'blue' | 'red' | 'black';
export const GRADES: Grade[] = ['green', 'blue', 'red', 'black'];

// French piste colours, keyed by the `grade` property written by fetch_ski_data.py.
export const GRADE_COLORS: Record<Grade, string> = {
  green: '#2fa84f',
  blue: '#2b6fd6',
  red: '#e03a2f',
  black: '#111317',
};
export const UNKNOWN_RUN = '#9aa3ad';
export const TELECENTRE = 'Télécentre';
export const TELECENTRE_COLOR = '#ffb020';
const GLOW_COLOR = '#fff3b0';

// Absolute URL (tile requests run in workers, which can't resolve relative
// URLs). Resolve only the base: new URL() would escape the {z}/{x}/{y} braces.
const assetUrl = (path: string) => new URL(import.meta.env.BASE_URL, location.href).href + path;

// Self-hosted tiles for the local area only (scripts/fetch_tiles.py). Keep in
// sync with TILE_BBOX there. Nothing outside is requested.
export const TILE_BOUNDS: [number, number, number, number] = [5.96, 45.0, 6.21, 45.22];
// The "local area": everything outside gets a soft dark border. Must sit inside TILE_BOUNDS.
export const AREA: [number, number, number, number] = [6.0, 45.03, 6.17, 45.19];
const BASE_TILES = assetUrl('tiles/base/{z}/{x}/{y}.pbf');
const TERRAIN_TILES = assetUrl('tiles/dem/{z}/{x}/{y}.webp');

// Simplified "piste map" palette: snowy ground, soft forest, rock, ice.
const C = {
  snow: '#f3f5f8',
  wood: '#c6d6c1',
  grass: '#eef2ec',
  rock: '#e1e2e5',
  ice: '#ffffff',
  water: '#9fc6e3',
  town: '#e8e3dc',
  road: '#ffffff',
  roadCase: '#bfc5cd',
  path: '#aab1ba',
  building: '#d8d1c7',
  label: '#3a414b',
  border: '#2b3038',
};

// We're based in Alpe d'Huez, so the only place names shown are the resort
// and its quarters (Vieil Alpe, Les Jeux, L'Éclose…), and the only peak is the
// top of the ski area. Everything else (Huez, Villard-Reculas, Oz, the ~200
// surrounding summits and passes) was noise.
const RESORT: GeoJSON.Polygon = {
  type: 'Polygon',
  coordinates: [[[6.054, 45.083], [6.092, 45.083], [6.092, 45.103], [6.054, 45.103], [6.054, 45.083]]],
};
const SHOWN_PEAKS = ['Pic Blanc'];

/** World polygon with the local area cut out: drawn as the dark border. */
function outsideMask(): GeoJSON.Feature<GeoJSON.Polygon> {
  const [w, s, e, n] = AREA;
  return {
    type: 'Feature',
    properties: {},
    geometry: {
      type: 'Polygon',
      coordinates: [
        [[-180, -85], [180, -85], [180, 85], [-180, 85], [-180, -85]],
        [[w, s], [w, n], [e, n], [e, s], [w, s]],
      ],
    },
  };
}

const IS_TELECENTRE: FilterSpecification = ['==', ['get', 'name'], TELECENTRE];
const isLine: FilterSpecification = ['==', ['geometry-type'], 'LineString'];
const isPolygon: FilterSpecification = ['==', ['geometry-type'], 'Polygon'];
const isKnownGrade: FilterSpecification = ['in', ['get', 'grade'], ['literal', GRADES]];
const isHeadline: FilterSpecification = ['==', ['get', 'headline'], true];

const gradeColor: ExpressionSpecification = [
  'match',
  ['get', 'grade'],
  'green', GRADE_COLORS.green,
  'blue', GRADE_COLORS.blue,
  'red', GRADE_COLORS.red,
  'black', GRADE_COLORS.black,
  UNKNOWN_RUN,
];

/**
 * Base filters for every run layer. The grade filter chips are AND-ed onto
 * these at runtime (see gradeFilter()).
 */
export const RUN_LAYER_FILTERS: Record<string, FilterSpecification> = {
  'runs-area': isPolygon,
  'runs-glow': ['all', isLine, isHeadline],
  'runs-casing': isLine,
  'runs-line': ['all', isLine, isKnownGrade],
  'runs-line-unknown': ['all', isLine, ['!', isKnownGrade]],
  'runs-hit': isLine,
  'runs-label': ['all', isLine, ['has', 'name']],
  'video-marker': ['all', ['!=', ['get', 'kind'], 'lift'], ['!', isHeadline]],
  'headline-marker': ['all', ['!=', ['get', 'kind'], 'lift'], isHeadline],
};

/**
 * Canvas-drawn ▶ badges: a coloured disc with a ring, a white triangle and a
 * soft drop shadow, so they stand out on the white snow.
 *   play-{grade}      every run with a video (white ring)
 *   play-{grade}-top  headline runs (bigger, gold ring)
 *   play-lift         Télécentre
 */
export function addPlayIcons(map: import('maplibre-gl').Map): void {
  const ratio = 3; // crisp on 3x phone screens
  const make = (fill: string, ring: string, size: number, ringWidth: number) => {
    const shadow = 3; // room around the disc for the shadow
    const px = (size + shadow * 2) * ratio;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = px;
    const ctx = canvas.getContext('2d')!;
    const c = px / 2;
    const r = (size / 2) * ratio;
    ctx.save();
    ctx.shadowColor = 'rgba(20, 30, 50, 0.45)';
    ctx.shadowBlur = 4 * ratio;
    ctx.shadowOffsetY = 1 * ratio;
    ctx.beginPath();
    ctx.arc(c, c, r, 0, Math.PI * 2);
    ctx.fillStyle = ring;
    ctx.fill();
    ctx.restore();
    ctx.beginPath();
    ctx.arc(c, c, r - ringWidth * ratio, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
    // triangle, nudged right so it looks optically centred
    const t = r * 0.4;
    ctx.beginPath();
    ctx.moveTo(c - t * 0.75, c - t);
    ctx.lineTo(c + t * 1.15, c);
    ctx.lineTo(c - t * 0.75, c + t);
    ctx.closePath();
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    return ctx.getImageData(0, 0, px, px);
  };
  const add = (id: string, img: ImageData) => map.addImage(id, img, { pixelRatio: ratio });
  for (const g of GRADES) {
    add(`play-${g}`, make(GRADE_COLORS[g], '#ffffff', 24, 2.5));
    add(`play-${g}-top`, make(GRADE_COLORS[g], TELECENTRE_COLOR, 32, 3));
  }
  add('play-unknown', make(UNKNOWN_RUN, '#ffffff', 24, 2.5));
  add('play-unknown-top', make(UNKNOWN_RUN, TELECENTRE_COLOR, 32, 3));
  add('play-lift', make('#2b3038', TELECENTRE_COLOR, 28, 3));
}

/** Show only the chosen grades. Ungraded runs only show when every chip is on. */
export function gradeFilter(active: Set<Grade>): FilterSpecification | null {
  if (active.size === GRADES.length) return null;
  return ['in', ['get', 'grade'], ['literal', [...active]]];
}

const lineWidth = (a: number, b: number, c: number): ExpressionSpecification => [
  'interpolate', ['linear'], ['zoom'], 11, a, 14, b, 17, c,
];

export const mapStyle: StyleSpecification = {
  version: 8,
  // Self-hosted label fonts (Latin + punctuation ranges only), from
  // protomaps basemaps-assets: no extra third-party connection on first load.
  glyphs: assetUrl('fonts/{fontstack}/{range}.pbf'),
  sources: {
    base: {
      type: 'vector',
      tiles: [BASE_TILES],
      bounds: TILE_BOUNDS,
      minzoom: 10,
      maxzoom: 14,
      attribution:
        '<a href="https://openfreemap.org">OpenFreeMap</a> © <a href="https://www.openmaptiles.org/">OpenMapTiles</a>',
    },
    // Terrain and hillshade read the same files. tileSize 512 on 256 px tiles =
    // one zoom level coarser: a quarter of the downloads, still ~40 m detail at
    // the opening view. Hillshade stops at z12 so it reuses the tiles terrain
    // already fetched (HTTP / service-worker cache hits) instead of pulling z13.
    terrain: {
      type: 'raster-dem',
      tiles: [TERRAIN_TILES],
      bounds: TILE_BOUNDS,
      encoding: 'terrarium',
      tileSize: 512,
      minzoom: 9,
      maxzoom: 13,
      attribution:
        'Terrain: <a href="https://registry.opendata.aws/terrain-tiles/">AWS Terrain Tiles</a> (Mapzen)',
    },
    hillshade: {
      type: 'raster-dem',
      tiles: [TERRAIN_TILES],
      bounds: TILE_BOUNDS,
      encoding: 'terrarium',
      tileSize: 512,
      minzoom: 9,
      maxzoom: 12,
    },
    mask: { type: 'geojson', data: outsideMask() },
    runs: {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: [] },
      attribution: '<a href="https://openskimap.org">OpenSkiMap</a> (ODbL)',
    },
    lifts: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
    // Points computed at load: Télécentre label anchor and ▶ markers for headline items.
    'telecentre-point': { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
    'headline-points': { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
  },
  layers: [
    { id: 'background', type: 'background', paint: { 'background-color': C.snow } },
    {
      id: 'landcover-grass',
      type: 'fill',
      source: 'base',
      'source-layer': 'landcover',
      filter: ['in', ['get', 'class'], ['literal', ['grass', 'farmland', 'wetland']]],
      paint: { 'fill-color': C.grass },
    },
    {
      id: 'landcover-rock',
      type: 'fill',
      source: 'base',
      'source-layer': 'landcover',
      filter: ['in', ['get', 'class'], ['literal', ['rock', 'sand']]],
      paint: { 'fill-color': C.rock },
    },
    {
      id: 'landcover-ice',
      type: 'fill',
      source: 'base',
      'source-layer': 'landcover',
      filter: ['==', ['get', 'class'], 'ice'],
      paint: { 'fill-color': C.ice },
    },
    {
      id: 'landuse-town',
      type: 'fill',
      source: 'base',
      'source-layer': 'landuse',
      filter: ['in', ['get', 'class'], ['literal', ['residential', 'commercial', 'retail', 'school']]],
      paint: { 'fill-color': C.town, 'fill-opacity': 0.8 },
    },
    {
      id: 'landcover-wood',
      type: 'fill',
      source: 'base',
      'source-layer': 'landcover',
      filter: ['==', ['get', 'class'], 'wood'],
      paint: { 'fill-color': C.wood, 'fill-opacity': 0.9 },
    },
    {
      id: 'hillshade',
      type: 'hillshade',
      source: 'hillshade',
      paint: {
        'hillshade-exaggeration': 0.4,
        'hillshade-shadow-color': '#7d8ba0',
        'hillshade-highlight-color': '#ffffff',
        'hillshade-accent-color': '#b4bfcd',
      },
    },
    {
      id: 'water',
      type: 'fill',
      source: 'base',
      'source-layer': 'water',
      filter: ['!=', ['get', 'class'], 'swimming_pool'],
      paint: { 'fill-color': C.water },
    },
    {
      id: 'waterway',
      type: 'line',
      source: 'base',
      'source-layer': 'waterway',
      filter: ['!=', ['get', 'brunnel'], 'tunnel'],
      paint: { 'line-color': C.water, 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 0.6, 16, 2] },
    },
    {
      id: 'paths',
      type: 'line',
      source: 'base',
      'source-layer': 'transportation',
      minzoom: 14,
      filter: ['in', ['get', 'class'], ['literal', ['path', 'track']]],
      paint: { 'line-color': C.path, 'line-width': 0.8, 'line-dasharray': [3, 2], 'line-opacity': 0.7 },
    },
    {
      id: 'roads-casing',
      type: 'line',
      source: 'base',
      'source-layer': 'transportation',
      filter: ['in', ['get', 'class'], ['literal', ['primary', 'secondary', 'tertiary', 'minor', 'service']]],
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: {
        'line-color': C.roadCase,
        'line-width': ['interpolate', ['linear'], ['zoom'], 11, 1.2, 14, 3.5, 17, 10],
      },
    },
    {
      id: 'roads',
      type: 'line',
      source: 'base',
      'source-layer': 'transportation',
      filter: ['in', ['get', 'class'], ['literal', ['primary', 'secondary', 'tertiary', 'minor', 'service']]],
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: {
        'line-color': C.road,
        'line-width': ['interpolate', ['linear'], ['zoom'], 11, 0.4, 14, 2, 17, 7.5],
      },
    },
    {
      // the dark border outside the local area
      id: 'outside',
      type: 'fill',
      source: 'mask',
      paint: { 'fill-color': C.border, 'fill-opacity': 0.82 },
    },
    {
      id: 'outside-edge',
      type: 'line',
      source: 'mask',
      paint: { 'line-color': '#ffffff', 'line-opacity': 0.7, 'line-width': 2 },
    },

    // ---- Runs ----
    {
      id: 'runs-area',
      type: 'fill',
      source: 'runs',
      filter: RUN_LAYER_FILTERS['runs-area'],
      paint: { 'fill-color': gradeColor, 'fill-opacity': 0.18 },
    },
    {
      // subtle glow under the headline runs (Sarenne, Le Tunnel)
      id: 'runs-glow',
      type: 'line',
      source: 'runs',
      filter: RUN_LAYER_FILTERS['runs-glow'],
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: { 'line-color': GLOW_COLOR, 'line-opacity': 0.55, 'line-width': lineWidth(8, 12, 20), 'line-blur': 6 },
    },
    {
      // light halo so blue/black runs stay readable on dark rock and forest
      id: 'runs-casing',
      type: 'line',
      source: 'runs',
      filter: RUN_LAYER_FILTERS['runs-casing'],
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: { 'line-color': '#ffffff', 'line-opacity': 0.55, 'line-width': lineWidth(2.5, 4.5, 9) },
    },
    {
      id: 'runs-line',
      type: 'line',
      source: 'runs',
      filter: RUN_LAYER_FILTERS['runs-line'],
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: { 'line-color': gradeColor, 'line-width': lineWidth(1.5, 3, 6) },
    },
    {
      // ungraded / freeride segments: grey dashes, so they don't read as a real grade
      id: 'runs-line-unknown',
      type: 'line',
      source: 'runs',
      filter: RUN_LAYER_FILTERS['runs-line-unknown'],
      paint: { 'line-color': UNKNOWN_RUN, 'line-dasharray': [2, 1.5], 'line-width': lineWidth(1.2, 2.4, 5) },
    },
    {
      // wide invisible line: makes runs easy to tap with a finger
      id: 'runs-hit',
      type: 'line',
      source: 'runs',
      filter: RUN_LAYER_FILTERS['runs-hit'],
      paint: { 'line-color': '#000', 'line-opacity': 0, 'line-width': 22 },
    },

    // ---- Lifts ----
    {
      id: 'lifts-casing',
      type: 'line',
      source: 'lifts',
      paint: {
        'line-color': '#ffffff',
        'line-opacity': 0.5,
        'line-width': ['interpolate', ['linear'], ['zoom'], 11, 2, 15, 3.5],
      },
    },
    {
      id: 'lifts-line',
      type: 'line',
      source: 'lifts',
      filter: ['!', IS_TELECENTRE],
      paint: {
        'line-color': '#23262d',
        'line-width': ['interpolate', ['linear'], ['zoom'], 11, 1, 15, 1.8],
      },
    },
    {
      id: 'telecentre-glow',
      type: 'line',
      source: 'lifts',
      filter: IS_TELECENTRE,
      paint: { 'line-color': TELECENTRE_COLOR, 'line-opacity': 0.4, 'line-width': 14, 'line-blur': 6 },
    },
    {
      id: 'telecentre-line',
      type: 'line',
      source: 'lifts',
      filter: IS_TELECENTRE,
      layout: { 'line-cap': 'round' },
      paint: { 'line-color': TELECENTRE_COLOR, 'line-width': 4.5 },
    },
    {
      id: 'lifts-hit',
      type: 'line',
      source: 'lifts',
      paint: { 'line-color': '#000', 'line-opacity': 0, 'line-width': 22 },
    },

    // ---- 3D buildings (OpenStreetMap footprints + heights) ----
    {
      id: 'buildings-3d',
      type: 'fill-extrusion',
      source: 'base',
      'source-layer': 'building',
      minzoom: 14,
      paint: {
        'fill-extrusion-color': C.building,
        // grow in as you zoom past 14 so they don't pop
        'fill-extrusion-height': [
          'interpolate', ['linear'], ['zoom'],
          14, 0,
          15, ['max', ['coalesce', ['get', 'render_height'], 8], 6],
        ],
        'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
        'fill-extrusion-opacity': 0.92,
      },
    },

    // ---- Labels ----
    {
      id: 'peak-labels',
      type: 'symbol',
      source: 'base',
      'source-layer': 'mountain_peak',
      filter: ['in', ['get', 'name'], ['literal', SHOWN_PEAKS]],
      minzoom: 11,
      layout: {
        'text-field': ['concat', ['get', 'name'], '\n', ['to-string', ['get', 'ele']], ' m'],
        'text-font': ['Noto Sans Regular'],
        'text-size': 11,
        'symbol-sort-key': ['-', 0, ['get', 'ele']],
      },
      paint: { 'text-color': '#55606d', 'text-halo-color': '#ffffff', 'text-halo-width': 1.4 },
    },
    {
      id: 'place-labels',
      type: 'symbol',
      source: 'base',
      'source-layer': 'place',
      filter: [
        'all',
        ['in', ['get', 'class'], ['literal', ['town', 'village', 'hamlet', 'suburb', 'neighbourhood', 'quarter']]],
        ['within', RESORT],
      ],
      minzoom: 11,
      layout: {
        'text-field': ['get', 'name'],
        'text-font': ['Noto Sans Medium'],
        'text-size': ['match', ['get', 'class'], ['town', 'village'], 15, 12],
        'text-transform': 'uppercase',
        'text-letter-spacing': 0.08,
        'symbol-sort-key': ['match', ['get', 'class'], ['town', 'village'], 0, 1],
      },
      paint: { 'text-color': C.label, 'text-halo-color': '#ffffff', 'text-halo-width': 1.6 },
    },
    {
      id: 'runs-label',
      type: 'symbol',
      source: 'runs',
      filter: RUN_LAYER_FILTERS['runs-label'],
      minzoom: 13,
      layout: {
        'symbol-placement': 'line',
        'text-field': ['get', 'name'],
        'text-font': ['Noto Sans Medium'],
        'text-size': ['interpolate', ['linear'], ['zoom'], 13, 12.5, 15, 14.5, 17, 16],
        // In 3D, line labels default to lying flat on the slope, so the tilt
        // squashes and blurs them. 'viewport' keeps each letter upright and
        // facing the screen (still following the run), so names stay crisp.
        'text-pitch-alignment': 'viewport',
        'text-max-angle': 35,
        'text-padding': 3,
        'symbol-spacing': 260,
      },
      // thick halo in the run's colour: reads like a little coloured tag
      paint: { 'text-color': '#ffffff', 'text-halo-color': gradeColor, 'text-halo-width': 2.4 },
    },
    {
      id: 'lifts-label',
      type: 'symbol',
      source: 'lifts',
      filter: ['all', ['has', 'name'], ['!', IS_TELECENTRE]],
      minzoom: 14,
      layout: {
        'symbol-placement': 'line-center',
        'text-field': ['concat', '⇡ ', ['get', 'name']],
        'text-font': ['Noto Sans Medium'],
        'text-size': ['interpolate', ['linear'], ['zoom'], 14, 12, 17, 14],
        'text-pitch-alignment': 'viewport',
      },
      paint: { 'text-color': '#23262d', 'text-halo-color': '#ffffff', 'text-halo-width': 2 },
    },
    {
      // Point label at the lift's midpoint: the text is longer than the lift
      // line itself, so line placement would drop it.
      id: 'telecentre-label',
      type: 'symbol',
      source: 'telecentre-point',
      layout: {
        'text-field': 'Télécentre',
        'text-font': ['Noto Sans Medium'],
        'text-size': 13,
        'text-allow-overlap': true,
        // ▶ badge sits on the lift itself, label to its left
        'icon-image': 'play-lift',
        'icon-allow-overlap': true,
        'icon-ignore-placement': true,
        // to the left of the lift, so it doesn't collide with the apartment pin's label
        // up and to the left, clear of the apartment pin that sits at its foot
        'text-anchor': 'bottom-right',
        'text-justify': 'right',
        'text-offset': [-0.9, -0.5],
      },
      paint: { 'text-color': '#2b3038', 'text-halo-color': TELECENTRE_COLOR, 'text-halo-width': 2.5 },
    },
    {
      // ▶ badge on every run with a video, coloured by grade. Where badges
      // would overlap (zoomed out) some hide, and reappear as you zoom in.
      // Above the text labels, so a badge wins over a run name.
      id: 'video-marker',
      type: 'symbol',
      source: 'headline-points',
      filter: RUN_LAYER_FILTERS['video-marker'],
      layout: {
        'icon-image': ['concat', 'play-', ['get', 'grade']],
        'icon-padding': 3,
        // longer runs first, so the big ones keep their badge when crowded
        'symbol-sort-key': ['-', 0, ['coalesce', ['get', 'length'], 0]],
      },
    },
    {
      // bigger gold-ringed ▶ on the headline runs (Sarenne, Tunnel): always shown
      id: 'headline-marker',
      type: 'symbol',
      source: 'headline-points',
      filter: RUN_LAYER_FILTERS['headline-marker'],
      layout: {
        'icon-image': ['concat', 'play-', ['get', 'grade'], '-top'],
        'icon-allow-overlap': true,
      },
    },
  ],
  terrain: { source: 'terrain', exaggeration: 1.3 },
  sky: {
    'sky-color': '#7fa7d6',
    'horizon-color': '#d9e6f2',
    'fog-color': '#d9e6f2',
    'sky-horizon-blend': 0.6,
    'horizon-fog-blend': 0.6,
    'fog-ground-blend': 0.9,
    'atmosphere-blend': 0.6,
  },
};

/** Layers a tap can select, topmost first. */
export const TAPPABLE_LAYERS = ['headline-marker', 'video-marker', 'lifts-hit', 'runs-hit'];
