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

const TERRAIN_TILES = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';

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
  'headline-marker': ['!=', ['get', 'kind'], 'lift'],
};

/** Canvas-drawn ▶ badges: a coloured disc with a ring and a white triangle. */
export function addPlayIcons(map: import('maplibre-gl').Map): void {
  const make = (fill: string, ring: string, size: number, ringWidth: number) => {
    const ratio = 2;
    const px = size * ratio;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = px;
    const ctx = canvas.getContext('2d')!;
    const r = px / 2;
    ctx.beginPath();
    ctx.arc(r, r, r - ringWidth * ratio * 0.5 - 1, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.lineWidth = ringWidth * ratio;
    ctx.strokeStyle = ring;
    ctx.stroke();
    // triangle, nudged right so it looks optically centred
    const t = px * 0.2;
    ctx.beginPath();
    ctx.moveTo(r - t * 0.75, r - t);
    ctx.lineTo(r + t * 1.15, r);
    ctx.lineTo(r - t * 0.75, r + t);
    ctx.closePath();
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    return { image: ctx.getImageData(0, 0, px, px), pixelRatio: ratio };
  };
  for (const g of GRADES) {
    const { image, pixelRatio } = make(GRADE_COLORS[g], GLOW_COLOR, 26, 2.5);
    map.addImage(`play-${g}`, image, { pixelRatio });
  }
  const unknown = make(UNKNOWN_RUN, GLOW_COLOR, 26, 2.5);
  map.addImage('play-unknown', unknown.image, { pixelRatio: unknown.pixelRatio });
  const mini = make('#2b3038', '#ffffff', 16, 1.5);
  map.addImage('play-mini', mini.image, { pixelRatio: mini.pixelRatio });
  const lift = make('#2b3038', TELECENTRE_COLOR, 24, 2.5);
  map.addImage('play-lift', lift.image, { pixelRatio: lift.pixelRatio });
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
  glyphs: 'https://protomaps.github.io/basemaps-assets/fonts/{fontstack}/{range}.pbf',
  sources: {
    satellite: {
      type: 'raster',
      tiles: [
        'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      ],
      tileSize: 256,
      maxzoom: 18,
      attribution:
        'Imagery © <a href="https://www.esri.com/">Esri</a>, Maxar, Earthstar Geographics',
    },
    // Separate DEM sources for terrain and hillshade (MapLibre recommends not sharing one).
    terrain: {
      type: 'raster-dem',
      tiles: [TERRAIN_TILES],
      encoding: 'terrarium',
      tileSize: 256,
      maxzoom: 15,
      attribution:
        'Terrain: <a href="https://registry.opendata.aws/terrain-tiles/">AWS Terrain Tiles</a> (Mapzen)',
    },
    hillshade: {
      type: 'raster-dem',
      tiles: [TERRAIN_TILES],
      encoding: 'terrarium',
      tileSize: 256,
      maxzoom: 15,
    },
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
    { id: 'background', type: 'background', paint: { 'background-color': '#2b3038' } },
    { id: 'satellite', type: 'raster', source: 'satellite' },
    {
      id: 'hillshade',
      type: 'hillshade',
      source: 'hillshade',
      paint: {
        'hillshade-exaggeration': 0.35,
        'hillshade-shadow-color': '#1c2430',
        'hillshade-highlight-color': '#ffffff',
      },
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

    // ---- Labels ----
    {
      id: 'runs-label',
      type: 'symbol',
      source: 'runs',
      filter: RUN_LAYER_FILTERS['runs-label'],
      minzoom: 14,
      layout: {
        'symbol-placement': 'line',
        'text-field': ['get', 'name'],
        'text-font': ['Noto Sans Medium'],
        'text-size': 12,
        'symbol-spacing': 300,
        // small ▶ icon in front of the name when the run has a video
        // (the label font has no ▶ glyph, so it's a canvas-drawn image)
        'icon-image': ['case', ['has', 'videoId'], 'play-mini', ''],
        'icon-anchor': 'right',
        'icon-offset': [-2, 0],
        'text-anchor': 'left',
      },
      paint: { 'text-color': '#ffffff', 'text-halo-color': gradeColor, 'text-halo-width': 1.6 },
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
        'text-font': ['Noto Sans Regular'],
        'text-size': 11,
      },
      paint: { 'text-color': '#23262d', 'text-halo-color': '#ffffff', 'text-halo-width': 1.4 },
    },
    {
      // Point label at the lift's midpoint: the text is longer than the lift
      // line itself, so line placement would drop it.
      id: 'telecentre-label',
      type: 'symbol',
      source: 'telecentre-point',
      layout: {
        'text-field': 'Télécentre\nright by the apartment',
        'text-font': ['Noto Sans Medium'],
        'text-size': 13,
        'text-allow-overlap': true,
        // ▶ badge sits on the lift itself, label to its left
        'icon-image': 'play-lift',
        'icon-allow-overlap': true,
        'icon-ignore-placement': true,
        // to the left of the lift, so it doesn't collide with the apartment pin's label
        'text-anchor': 'right',
        'text-justify': 'right',
        'text-offset': [-1, 0],
      },
      paint: { 'text-color': '#2b3038', 'text-halo-color': TELECENTRE_COLOR, 'text-halo-width': 2.5 },
    },
    {
      // ▶ badge on headline runs (Sarenne, Le Tunnel), coloured by grade
      id: 'headline-marker',
      type: 'symbol',
      source: 'headline-points',
      filter: RUN_LAYER_FILTERS['headline-marker'],
      layout: {
        'icon-image': ['concat', 'play-', ['get', 'grade']],
        'icon-allow-overlap': true,
        'icon-ignore-placement': true,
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
export const TAPPABLE_LAYERS = ['headline-marker', 'lifts-hit', 'runs-hit'];
