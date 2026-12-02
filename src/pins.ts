/**
 * Town pins (apartment, bars, food, shops) drawn by the GPU as a symbol layer,
 * not as DOM markers: DOM markers are moved by JavaScript on every frame in 3D,
 * which is what made panning on phones feel heavy.
 *
 * - Pins closer than ~30 px merge into one bubble ("3 places"); tap it to zoom in.
 *   The apartment joins the grouping, so a shop next door shows as "+1" on
 *   the house instead of hiding under it.
 * - Below zoom 14 the village pins collapse into one "🍻 N places in town" pill
 *   next to the apartment. Out-of-town pins (La Folie Douce) always show.
 */
import maplibregl, { type GeoJSONSource, type MapLayerMouseEvent } from 'maplibre-gl';
import { icon, iconSvg, type IconName } from './icons';
import { dataUrl } from './mapStyle';

export type Category = 'home' | 'apres' | 'food' | 'shop';

export interface Pin {
  id: string;
  name: string;
  category: Category;
  icon: IconName;
  address?: string;
  note: string;
  /** opening / party times */
  when?: string;
  /** food prices */
  price?: string;
  lat: number;
  lng: number;
  link?: string;
  approx?: boolean;
  /** Apartment only: best panorama point (often the road outside). */
  streetview?: { lat: number; lng: number; heading?: number } | null;
}

/** Where the village is: pins inside collapse into one bubble when zoomed out. */
const VILLAGE: [number, number, number, number] = [6.054, 45.083, 6.08, 45.099];
const inVillage = (p: Pin) => p.lng > VILLAGE[0] && p.lat > VILLAGE[1] && p.lng < VILLAGE[2] && p.lat < VILLAGE[3];

/** Below this zoom the village pins are one bubble. */
export const TOWN_ZOOM = 14;

const COLORS: Record<Category, string> = {
  home: '#ffb020',
  apres: '#d6336c',
  food: '#e8590c',
  shop: '#1a9b85',
};
const INK = '#1d1d1f';
const FONT = "-apple-system, BlinkMacSystemFont, 'SF Pro Text', system-ui, 'Segoe UI', Roboto, sans-serif";
const RATIO = 3; // crisp on 3x phone screens

export function streetViewUrl(pin: Pin): string | null {
  if (pin.category !== 'home' || !pin.streetview) return null;
  const sv = pin.streetview;
  let url = `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${sv.lat},${sv.lng}`;
  if (sv.heading !== undefined) url += `&heading=${sv.heading}`;
  return url;
}

/** Straight-line metres between two points (haversine). */
function metres(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const R = 6371000;
  const toRad = Math.PI / 180;
  const dLat = (bLat - aLat) * toRad;
  const dLng = (bLng - aLng) * toRad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * toRad) * Math.cos(bLat * toRad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** "~N min walk": straight line × 1.4 (streets aren't straight) at 75 m/min. */
export function walkMinutes(home: Pin, pin: Pin): number {
  return Math.max(1, Math.round((metres(home.lat, home.lng, pin.lat, pin.lng) * 1.4) / 75));
}

// ---------------------------------------------------------------------------
// Popup
// ---------------------------------------------------------------------------

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}

function infoRow(name: IconName, text: string, cls = '') {
  const row = el('div', `pin-row ${cls}`);
  row.innerHTML = icon(name, 15);
  row.append(el('span', undefined, text));
  return row;
}

function popupContent(pin: Pin, home: Pin): HTMLElement {
  const box = el('div', 'pin-popup');
  const h = el('h3');
  const badge = el('span', `popup-icon popup-icon-${pin.category}`);
  badge.innerHTML = icon(pin.icon, 16);
  h.append(badge, document.createTextNode(pin.name));
  box.append(h);
  if (pin.address) box.append(el('p', 'pin-address', pin.address));
  box.append(el('p', 'pin-note', pin.note));

  const rows = el('div', 'pin-rows');
  if (pin.when) rows.append(infoRow('clock', pin.when));
  if (pin.price) rows.append(infoRow('euro', pin.price));
  if (pin.category !== 'home') {
    rows.append(
      inVillage(pin)
        ? infoRow('walk', `~${walkMinutes(home, pin)} min walk from the apartment`)
        : infoRow('mountain', 'On the mountain: ski or take the lift there'),
    );
  }
  if (rows.childElementCount) box.append(rows);

  const actions = el('div', 'pin-actions');
  const sv = streetViewUrl(pin);
  if (sv) {
    const a = el('a', 'btn press');
    a.innerHTML = `${icon('eye', 16)}<span>Street View</span>`;
    a.href = sv;
    a.target = '_blank';
    a.rel = 'noopener';
    actions.append(a);
  }
  if (pin.link) {
    const a = el('a', 'btn btn-ghost press');
    a.innerHTML = `<span>Website</span>${icon('external', 14)}`;
    a.href = pin.link;
    a.target = '_blank';
    a.rel = 'noopener';
    actions.append(a);
  }
  if (actions.childElementCount) box.append(actions);
  return box;
}

// Only one pin popup is open at a time.
let openPopup: maplibregl.Popup | null = null;
let openId: string | null = null;

/** Close whichever pin popup is open (if any). */
export function closePinPopup(): void {
  openPopup?.remove();
  openPopup = null;
  openId = null;
}

// ---------------------------------------------------------------------------
// Pin images (drawn once on canvases, then rendered by the GPU)
// ---------------------------------------------------------------------------

function loadSvg(svg: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  });
}

function canvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = Math.ceil(w * RATIO);
  c.height = Math.ceil(h * RATIO);
  const ctx = c.getContext('2d')!;
  ctx.scale(RATIO, RATIO);
  return ctx;
}

function shadow(ctx: CanvasRenderingContext2D, on: boolean) {
  ctx.shadowColor = on ? 'rgba(20, 26, 34, 0.32)' : 'transparent';
  ctx.shadowBlur = on ? 6 : 0;
  ctx.shadowOffsetY = on ? 2 : 0;
}

function pill(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) {
  const r = h / 2;
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

const PAD = 6; // room for the drop shadow

/**
 * A round pin with a pointer tail, icon in the middle, optionally a label
 * pill above it ("Our apartment") and a count badge ("+2").
 */
function drawPin(
  glyph: HTMLImageElement,
  opts: { size: number; fill: string; label?: string; badge?: string },
): { data: ImageData; height: number } {
  const { size, fill } = opts;
  const border = size > 40 ? 3 : 2.5;
  const tail = 7;
  const labelH = opts.label ? 26 : 0;
  const gap = opts.label ? 5 : 0;
  const font = `650 13px ${FONT}`;
  const meas = canvas(1, 1);
  meas.font = font;
  const labelW = opts.label ? meas.measureText(opts.label).width + 22 : 0;
  const badgeFont = `700 12px ${FONT}`;
  meas.font = badgeFont;
  const badgeW = opts.badge ? Math.max(22, meas.measureText(opts.badge).width + 12) : 0;
  const w = Math.max(size + badgeW, labelW) + PAD * 2;
  const h = labelH + gap + size + tail + PAD * 2;
  const ctx = canvas(w, h);
  const cx = w / 2;
  const cy = PAD + labelH + gap + size / 2;

  // white disc + tail (with shadow), then the coloured disc
  shadow(ctx, true);
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.arc(cx, cy, size / 2, 0, Math.PI * 2);
  ctx.moveTo(cx - 6, cy + size / 2 - 2);
  ctx.lineTo(cx, cy + size / 2 + tail);
  ctx.lineTo(cx + 6, cy + size / 2 - 2);
  ctx.fill();
  shadow(ctx, false);
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.arc(cx, cy, size / 2 - border, 0, Math.PI * 2);
  ctx.fill();
  const g = size * 0.5;
  ctx.drawImage(glyph, cx - g / 2, cy - g / 2, g, g);

  if (opts.label) {
    shadow(ctx, true);
    ctx.fillStyle = 'rgba(250, 251, 253, 0.96)';
    pill(ctx, cx - labelW / 2, PAD, labelW, labelH);
    ctx.fill();
    shadow(ctx, false);
    ctx.fillStyle = INK;
    ctx.font = font;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(opts.label, cx, PAD + labelH / 2 + 0.5);
  }
  if (opts.badge) {
    const bh = 22;
    const bx = cx + size / 2 - 10;
    const by = cy - size / 2 - 4;
    shadow(ctx, true);
    ctx.fillStyle = INK;
    pill(ctx, bx, by, badgeW, bh);
    ctx.fill();
    shadow(ctx, false);
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 2;
    pill(ctx, bx, by, badgeW, bh);
    ctx.stroke();
    ctx.fillStyle = '#fff';
    ctx.font = badgeFont;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(opts.badge, bx + badgeW / 2, by + bh / 2 + 0.5);
  }
  return { data: ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height), height: h };
}

/** A glass pill with text: "🍻 9 places in town", "3 places". */
export function drawPill(text: string, opts: { dark?: boolean; size?: number } = {}): ImageData {
  const size = opts.size ?? 14;
  const font = `650 ${size}px ${FONT}`;
  const meas = canvas(1, 1);
  meas.font = font;
  const h = size + 16;
  const w = meas.measureText(text).width + 24 + PAD * 2;
  const ctx = canvas(w, h + PAD * 2);
  shadow(ctx, true);
  ctx.fillStyle = opts.dark ? 'rgba(29, 29, 31, 0.92)' : 'rgba(250, 251, 253, 0.97)';
  pill(ctx, PAD, PAD, w - PAD * 2, h);
  ctx.fill();
  shadow(ctx, false);
  ctx.fillStyle = opts.dark ? '#fff' : INK;
  ctx.font = font;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, w / 2, PAD + h / 2 + 0.5);
  return ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height);
}

/** Pixel height of each pin image, for placing the popup just above it. */
const SIZES: Record<Category, number> = { home: 46, apres: 34, food: 32, shop: 30 };

async function addPinImages(map: maplibregl.Map, pins: Pin[], maxCount: number) {
  const glyphs = new Map<string, HTMLImageElement>();
  await Promise.all(
    pins.map(async (p) => {
      const key = `${p.icon}|${p.category}`;
      if (glyphs.has(key)) return;
      glyphs.set(key, await loadSvg(iconSvg(p.icon, p.category === 'home' ? INK : '#ffffff', 2.4)));
    }),
  );
  const add = (id: string, data: ImageData) => {
    if (!map.hasImage(id)) map.addImage(id, data, { pixelRatio: RATIO });
  };
  for (const p of pins) {
    const glyph = glyphs.get(`${p.icon}|${p.category}`)!;
    const opts = { size: SIZES[p.category], fill: COLORS[p.category] };
    if (p.category === 'home') {
      add('pin-home', drawPin(glyph, { ...opts, label: 'Our apartment' }).data);
      // the apartment with nearby pins merged into it: "+N"
      for (let n = 1; n <= maxCount; n++) add(`pin-home-${n}`, drawPin(glyph, { ...opts, label: 'Our apartment', badge: `+${n}` }).data);
    } else {
      add(`pin-${p.category}-${p.icon}`, drawPin(glyph, opts).data);
    }
  }
  for (let n = 2; n <= maxCount; n++) add(`cluster-${n}`, drawPill(`${n} places`, { dark: true, size: 13 }));
}

// ---------------------------------------------------------------------------
// Layers
// ---------------------------------------------------------------------------

export interface PinLayer {
  home: Pin;
  /** Pin layer ids, topmost first (main.ts checks these before runs on tap). */
  layers: string[];
  setVisible(category: 'shop' | 'food', visible: boolean): void;
  /** Handle a tap; returns true if it hit a pin or a bubble. */
  handleClick(e: MapLayerMouseEvent | maplibregl.MapMouseEvent): boolean;
}

/** Start the download early (main.ts calls this before the map exists). */
export const fetchPins = (): Promise<{ pins: Pin[] }> => fetch(dataUrl('pins.json')).then((r) => r.json());

const toFeature = (p: Pin): GeoJSON.Feature<GeoJSON.Point> => ({
  type: 'Feature',
  properties: {
    id: p.id,
    category: p.category,
    image: p.category === 'home' ? 'pin-home' : `pin-${p.category}-${p.icon}`,
    home: p.category === 'home' ? 1 : 0,
    // small pins draw over the (big, tall) apartment pin, so none hides behind it
    sort: { home: 0, shop: 1, food: 2, apres: 3 }[p.category],
  },
  geometry: { type: 'Point', coordinates: [p.lng, p.lat] },
});

/**
 * @param onOpen called just before a pin's popup opens, so the caller can
 *   dismiss everything else (run sheet, legend).
 */
export async function addPins(
  map: maplibregl.Map,
  data: Promise<{ pins: Pin[] }>,
  onOpen: () => void,
  /** called after each camera move the pins start (main.ts settles the camera height) */
  afterMove: () => void = () => {},
): Promise<PinLayer> {
  const { pins } = await data;
  const home = pins.find((p) => p.category === 'home');
  if (!home) throw new Error('pins.json has no home pin');
  const byId = new Map(pins.map((p) => [p.id, p]));
  const town = pins.filter(inVillage);
  const far = pins.filter((p) => !inVillage(p));
  const visible = new Set<Category>(['home', 'apres']);

  await addPinImages(map, pins, town.length);

  const townData = () => ({
    type: 'FeatureCollection' as const,
    features: town.filter((p) => visible.has(p.category)).map(toFeature),
  });
  const summaryData = () => {
    const n = town.filter((p) => p.category !== 'home' && visible.has(p.category)).length;
    const img = `town-${n}`;
    if (!map.hasImage(img)) map.addImage(img, drawPill(`🍻 ${n} places in town`), { pixelRatio: RATIO });
    return {
      type: 'FeatureCollection' as const,
      features: [{ ...toFeature(home), properties: { ...toFeature(home).properties, pill: img } }],
    };
  };

  map.addSource('pins-town', {
    type: 'geojson',
    data: townData(),
    cluster: true,
    clusterRadius: 32,
    clusterMaxZoom: 16,
    clusterProperties: { home: ['max', ['get', 'home']] },
  });
  map.addSource('pins-far', {
    type: 'geojson',
    data: { type: 'FeatureCollection', features: far.filter((p) => visible.has(p.category)).map(toFeature) },
  });
  map.addSource('pins-summary', { type: 'geojson', data: summaryData() });

  // Route du Coulet: Smithy's, L'Igloo and Eight/Caves are all on it.
  map.addImage('coulet-label', drawPill('🌙 Route du Coulet: bars + clubs', { size: 12 }), { pixelRatio: RATIO });
  map.addSource('coulet', {
    type: 'geojson',
    data: { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [6.0651, 45.09195] } },
  });
  map.addLayer({
    id: 'coulet-label',
    type: 'symbol',
    source: 'coulet',
    minzoom: 15,
    // hangs just below the street, clear of the pins (which stand up from their spot)
    layout: { 'icon-image': 'coulet-label', 'icon-anchor': 'top', 'icon-offset': [0, 6], 'icon-allow-overlap': true },
  });

  const pinLayout = {
    'icon-anchor': 'bottom' as const,
    'icon-allow-overlap': true,
    'icon-offset': [0, PAD] as [number, number],
  };
  const isCluster: maplibregl.FilterSpecification = ['has', 'point_count'];

  // At town zoom: single pins, "N places" bubbles, and the apartment with "+N".
  map.addLayer({
    id: 'pins-cluster',
    type: 'symbol',
    source: 'pins-town',
    minzoom: TOWN_ZOOM,
    filter: ['all', isCluster, ['==', ['get', 'home'], 0]],
    layout: {
      'icon-image': ['concat', 'cluster-', ['to-string', ['get', 'point_count']]],
      'icon-allow-overlap': true,
    },
  });
  map.addLayer({
    id: 'pins-home-cluster',
    type: 'symbol',
    source: 'pins-town',
    minzoom: TOWN_ZOOM,
    filter: ['all', isCluster, ['==', ['get', 'home'], 1]],
    layout: { ...pinLayout, 'icon-image': ['concat', 'pin-home-', ['to-string', ['-', ['get', 'point_count'], 1]]] },
  });
  map.addLayer({
    id: 'pins',
    type: 'symbol',
    source: 'pins-town',
    minzoom: TOWN_ZOOM,
    filter: ['!', isCluster],
    layout: { ...pinLayout, 'icon-image': ['get', 'image'], 'symbol-sort-key': ['get', 'sort'] },
  });
  // Zoomed out: the apartment and one "🍻 N places in town" pill beside it.
  map.addLayer({
    id: 'pins-summary-pill',
    type: 'symbol',
    source: 'pins-summary',
    maxzoom: TOWN_ZOOM,
    layout: {
      'icon-image': ['get', 'pill'],
      // just under the apartment pin
      'icon-anchor': 'top',
      'icon-offset': [0, 4],
      'icon-allow-overlap': true,
      'icon-ignore-placement': true,
    },
  });
  map.addLayer({
    id: 'pins-summary',
    type: 'symbol',
    source: 'pins-summary',
    maxzoom: TOWN_ZOOM,
    layout: { ...pinLayout, 'icon-image': 'pin-home' },
  });
  map.addLayer({
    id: 'pins-far',
    type: 'symbol',
    source: 'pins-far',
    layout: { ...pinLayout, 'icon-image': ['get', 'image'] },
  });

  const layers = ['pins-summary', 'pins-summary-pill', 'pins-home-cluster', 'pins', 'pins-far', 'pins-cluster'];
  for (const id of layers) {
    map.on('mouseenter', id, () => (map.getCanvas().style.cursor = 'pointer'));
    map.on('mouseleave', id, () => (map.getCanvas().style.cursor = ''));
  }

  // Small pop-in (scale 0.8 -> 1) as the village pins appear at town zoom.
  let wasTown = map.getZoom() >= TOWN_ZOOM;
  let popAnim = 0;
  const popIn = () => {
    cancelAnimationFrame(popAnim);
    const t0 = performance.now();
    const step = () => {
      const t = Math.min(1, (performance.now() - t0) / 220);
      const s = 0.8 + 0.2 * (1 - (1 - t) ** 3);
      for (const id of ['pins', 'pins-home-cluster', 'pins-cluster']) map.setLayoutProperty(id, 'icon-size', s);
      if (t < 1) popAnim = requestAnimationFrame(step);
    };
    step();
  };
  map.on('zoomend', () => {
    const isTown = map.getZoom() >= TOWN_ZOOM;
    if (isTown && !wasTown) popIn();
    wasTown = isTown;
  });

  function openPin(pin: Pin) {
    if (openId === pin.id) {
      closePinPopup();
      return;
    }
    closePinPopup();
    onOpen();
    const offset = SIZES[pin.category] + 9 + (pin.category === 'home' ? 31 : 0);
    const popup = new maplibregl.Popup({ offset, maxWidth: '300px', focusAfterOpen: false })
      .setLngLat([pin.lng, pin.lat])
      .setDOMContent(popupContent(pin, home!))
      .addTo(map);
    popup.on('close', () => {
      if (openPopup === popup) {
        openPopup = null;
        openId = null;
      }
    });
    openPopup = popup;
    openId = pin.id;
  }

  const zoomTo = (center: maplibregl.LngLatLike, zoom: number) => {
    map.easeTo({
      center,
      zoom,
      padding: { top: 0, bottom: 0, left: 0, right: 0 },
      duration: 900,
      easing: (t) => 1 - (1 - t) ** 3,
    });
    afterMove();
  };

  function handleClick(e: maplibregl.MapMouseEvent): boolean {
    const r = 6;
    const hits = map.queryRenderedFeatures(
      [
        [e.point.x - r, e.point.y - r],
        [e.point.x + r, e.point.y + r],
      ],
      { layers: layers.filter((id) => map.getLayer(id)) },
    );
    if (!hits.length) return false;
    hits.sort((a, b) => layers.indexOf(a.layer.id) - layers.indexOf(b.layer.id));
    const f = hits[0];
    const coords = (f.geometry as GeoJSON.Point).coordinates as [number, number];
    switch (f.layer.id) {
      case 'pins-summary-pill':
        closePinPopup();
        zoomTo([home!.lng, home!.lat], 15.6);
        return true;
      case 'pins-cluster':
      case 'pins-home-cluster': {
        closePinPopup();
        const src = map.getSource('pins-town') as GeoJSONSource;
        src.getClusterExpansionZoom(f.properties.cluster_id).then((z) => zoomTo(coords, Math.min(z + 0.4, 17.5)));
        return true;
      }
      default: {
        const pin = byId.get(f.properties.id);
        if (pin) openPin(pin);
        return true;
      }
    }
  }

  return {
    home,
    layers,
    handleClick,
    setVisible(category, on) {
      if (on) visible.add(category);
      else visible.delete(category);
      (map.getSource('pins-town') as GeoJSONSource).setData(townData());
      (map.getSource('pins-summary') as GeoJSONSource).setData(summaryData());
      if (!on && openId && byId.get(openId)?.category === category) closePinPopup();
    },
  };
}
