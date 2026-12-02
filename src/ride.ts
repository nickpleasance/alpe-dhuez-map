/**
 * "▶ Ride it": the camera follows a run (downhill) or lift (uphill) in 3D,
 * in step with the video playing in the sheet.
 *
 * Path: the run's OSM segments chained end to end (longest chain wins),
 * pointed downhill using the terrain, and smoothed (Chaikin) so the camera
 * doesn't jerk at OSM kinks.
 * Timing: the video's clock (start..end seconds) maps onto distance along the
 * path. With no end time, ~60 km/h along the line, capped at 90 s. When the
 * video is paused or buffering, the camera holds.
 * Camera: requestAnimationFrame + jumpTo (one cheap camera set per frame), a
 * chase view looking ~150 m ahead, with the bearing low-pass filtered so turns
 * are gentle. Any touch, drag, pinch or wheel on the map stops it.
 */
import maplibregl from 'maplibre-gl';
import { PLAYING, seekVideo, videoTime } from './video';

type Pos = [number, number];

export interface RideOptions {
  kind: 'run' | 'lift';
  lines: GeoJSON.Position[][];
  /** video chapter, seconds; omit for a clock-timed ride */
  start?: number;
  end?: number;
  hasVideo: boolean;
  color: string;
  /** screen y (px) of the bottom of the map area the sheet leaves free, and its right edge */
  free: { bottom: number; right: number };
  onProgress(fraction: number): void;
  /** called once, however the ride ends (finished, touched, stopped) */
  onEnd(): void;
}

export interface Ride {
  stop(): void;
}

const M_PER_DEG = 111320;
const LOOK_AHEAD = 150; // m
// Where the dot sits: 68% of the way down the part of the screen the sheet
// leaves free, so you see plenty of the run ahead.
const DOT_Y = 0.68;
const NO_PADDING = { top: 0, bottom: 0, left: 0, right: 0 };
const FALLBACK_SPEED = 60 / 3.6; // m/s
const MAX_FALLBACK = 90; // s

/** Fast flat-earth distance in metres; fine at run scale. */
function dist(a: GeoJSON.Position, b: GeoJSON.Position): number {
  const kx = Math.cos((((a[1] + b[1]) / 2) * Math.PI) / 180);
  return Math.hypot((b[0] - a[0]) * kx, b[1] - a[1]) * M_PER_DEG;
}

function length(line: GeoJSON.Position[]): number {
  let d = 0;
  for (let i = 1; i < line.length; i++) d += dist(line[i - 1], line[i]);
  return d;
}

/** Join segments whose ends touch (within `tol` m) into chains; return the longest. */
export function longestChain(lines: GeoJSON.Position[][], tol = 15): GeoJSON.Position[] {
  const pool = lines.filter((l) => l.length > 1).map((l) => l.slice());
  let best: GeoJSON.Position[] = [];
  while (pool.length) {
    let chain = pool.shift()!;
    let grew = true;
    while (grew) {
      grew = false;
      for (let i = 0; i < pool.length; i++) {
        const s = pool[i];
        const head = chain[0];
        const tail = chain[chain.length - 1];
        let joined: GeoJSON.Position[] | null = null;
        if (dist(tail, s[0]) < tol) joined = chain.concat(s.slice(1));
        else if (dist(tail, s[s.length - 1]) < tol) joined = chain.concat(s.slice(0, -1).reverse());
        else if (dist(head, s[s.length - 1]) < tol) joined = s.concat(chain.slice(1));
        else if (dist(head, s[0]) < tol) joined = s.slice(1).reverse().concat(chain);
        if (joined) {
          chain = joined;
          pool.splice(i, 1);
          grew = true;
          break;
        }
      }
    }
    if (length(chain) > length(best)) best = chain;
  }
  return best;
}

/** Chaikin corner cutting; keeps both end points. */
export function chaikin(line: GeoJSON.Position[], passes = 2): GeoJSON.Position[] {
  let pts = line;
  for (let p = 0; p < passes; p++) {
    if (pts.length < 3) return pts;
    const out: GeoJSON.Position[] = [pts[0]];
    for (let i = 0; i < pts.length - 1; i++) {
      const [a, b] = [pts[i], pts[i + 1]];
      out.push([0.75 * a[0] + 0.25 * b[0], 0.75 * a[1] + 0.25 * b[1]]);
      out.push([0.25 * a[0] + 0.75 * b[0], 0.25 * a[1] + 0.75 * b[1]]);
    }
    out.push(pts[pts.length - 1]);
    pts = out;
  }
  return pts;
}

/** A path you can sample by distance. */
class Path {
  readonly pts: GeoJSON.Position[];
  readonly cum: number[];
  readonly total: number;
  constructor(pts: GeoJSON.Position[]) {
    this.pts = pts;
    this.cum = [0];
    for (let i = 1; i < pts.length; i++) this.cum.push(this.cum[i - 1] + dist(pts[i - 1], pts[i]));
    this.total = this.cum[this.cum.length - 1];
  }
  at(d: number): Pos {
    const s = Math.min(Math.max(d, 0), this.total);
    let lo = 0;
    let hi = this.cum.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (this.cum[mid] <= s) lo = mid;
      else hi = mid;
    }
    const seg = this.cum[hi] - this.cum[lo] || 1;
    const t = (s - this.cum[lo]) / seg;
    const a = this.pts[lo];
    const b = this.pts[hi];
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  }
}

function bearing(a: Pos, b: Pos): number {
  const kx = Math.cos((a[1] * Math.PI) / 180);
  return (Math.atan2((b[0] - a[0]) * kx, b[1] - a[1]) * 180) / Math.PI;
}

/** Smallest signed angle from a to b, degrees. */
const turn = (a: number, b: number) => ((((b - a) % 360) + 540) % 360) - 180;

/** The ride path: chained, pointed the right way (runs downhill, lifts uphill), smoothed. */
export function ridePath(map: maplibregl.Map, kind: 'run' | 'lift', lines: GeoJSON.Position[][]): GeoJSON.Position[] {
  const chain = longestChain(lines);
  if (chain.length < 2) return chain;
  const first = chain[0];
  const last = chain[chain.length - 1];
  // Terrain height if its tile is loaded, else the elevation OSM sometimes stores as z.
  const h = (p: GeoJSON.Position) => map.queryTerrainElevation([p[0], p[1]]) ?? p[2] ?? null;
  const h0 = h(first);
  const h1 = h(last);
  if (h0 !== null && h1 !== null) {
    const downhill = h0 >= h1;
    if ((kind === 'run') !== downhill) chain.reverse();
  }
  return chaikin(chain, 2);
}

export const prefersReducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Reduced motion: no fly-through, just a still view of the whole line from
 * behind its start, looking the way you'd travel.
 */
export function frameRoute(map: maplibregl.Map, kind: 'run' | 'lift', lines: GeoJSON.Position[][], padding: maplibregl.PaddingOptions) {
  const pts = ridePath(map, kind, lines);
  if (pts.length < 2) return;
  const b = new maplibregl.LngLatBounds();
  pts.forEach((p) => b.extend([p[0], p[1]]));
  const path = new Path(pts);
  map.fitBounds(b, {
    padding,
    bearing: bearing(path.at(0), path.at(path.total)),
    pitch: 55,
    duration: 0,
  });
}

export function startRide(map: maplibregl.Map, o: RideOptions): Ride | null {
  const pts = ridePath(map, o.kind, o.lines);
  if (pts.length < 2) return null;
  const path = new Path(pts);

  const clockDuration = Math.min(path.total / FALLBACK_SPEED, MAX_FALLBACK);
  const hasChapter = o.hasVideo && o.start !== undefined;
  const duration = hasChapter && o.end !== undefined && o.end > o.start! ? o.end - o.start! : clockDuration;

  // "You are here" dot: one small DOM marker (cheap; it sits on the terrain).
  const dot = document.createElement('div');
  dot.className = 'ride-dot';
  dot.style.setProperty('--c', o.color);
  const marker = new maplibregl.Marker({ element: dot }).setLngLat(path.at(0) as Pos).addTo(map);

  let raf = 0;
  let ended = false;
  let useClock = !hasChapter;
  let clock0 = 0; // performance.now() when the clock-timed ride started
  let lastFrame = 0;
  let lastF = 0;
  let smoothBearing = bearing(path.at(0), path.at(LOOK_AHEAD));
  const zoom = window.innerWidth < 600 ? 15.6 : 16;
  const pitch = 67;
  // The camera centres on the dot itself (so its height follows the dot's
  // terrain, even over a summit); padding moves that centre point down to DOT_Y.
  const padding = {
    top: Math.round(o.free.bottom * (2 * DOT_Y - 1)),
    bottom: Math.round(window.innerHeight - o.free.bottom),
    left: 0,
    right: Math.round(window.innerWidth - o.free.right),
  };
  const ground = (p: Pos) => map.queryTerrainElevation(p) ?? undefined;

  const pose = (d: number) => {
    const here = path.at(d);
    const ahead = path.at(d + LOOK_AHEAD);
    const want = d + LOOK_AHEAD <= path.total ? bearing(here, ahead) : smoothBearing;
    return { here, want };
  };

  const stopEvents = ['pointerdown', 'wheel', 'touchstart'] as const;
  const container = map.getCanvasContainer();
  const onTouch = () => stop();

  function stop(finished = false) {
    if (ended) return;
    ended = true;
    cancelAnimationFrame(raf);
    map.stop();
    marker.remove();
    // Hand the map back without the ride's offset. After a touch, the next
    // camera move (they all reset padding) takes care of it instead, so the
    // view doesn't jump under the user's finger.
    if (finished) map.easeTo({ padding: NO_PADDING, duration: 600 });
    stopEvents.forEach((ev) => container.removeEventListener(ev, onTouch));
    o.onEnd();
  }

  function frame(now: number) {
    if (ended) return;
    let t: number;
    if (useClock) {
      t = (now - clock0) / 1000;
    } else {
      const v = videoTime();
      // YouTube never started (blocked, offline): fall back to the clock
      if (v.state !== PLAYING && now - clock0 > 6000 && v.time <= o.start! + 0.1) {
        useClock = true;
        clock0 = now;
        t = 0;
      } else {
        t = v.time - o.start!;
        // An advert reports its own clock (near 0): hold where we are.
        if (t < -1 && lastF > 0) t = lastF * duration;
      }
    }
    const f = Math.min(Math.max(t / duration, 0), 1);
    lastF = f;
    const d = f * path.total;
    const { here, want } = pose(d);
    // low-pass the bearing (time-constant ~0.8 s), so the camera turns gently
    const dt = lastFrame ? Math.min((now - lastFrame) / 1000, 0.1) : 0;
    lastFrame = now;
    smoothBearing += turn(smoothBearing, want) * (1 - Math.exp(-dt / 0.8));
    marker.setLngLat(here);
    map.jumpTo({ center: here, elevation: ground(here), bearing: smoothBearing, pitch, zoom, padding });
    o.onProgress(f);
    if (f >= 1) {
      stop(true);
      return;
    }
    raf = requestAnimationFrame(frame);
  }

  // Fly to the start, then sync the video to the chapter start and go.
  map.easeTo({
    center: path.at(0),
    bearing: smoothBearing,
    pitch,
    zoom,
    padding,
    duration: 1100,
    easing: (x) => 1 - (1 - x) ** 3,
  });
  map.once('moveend', () => {
    if (ended) return;
    // listen for touches only once the scripted intro move is done
    stopEvents.forEach((ev) => container.addEventListener(ev, onTouch, { passive: true }));
    if (hasChapter) seekVideo(o.start!);
    clock0 = performance.now();
    raf = requestAnimationFrame(frame);
  });
  // A touch during the intro also cancels it.
  stopEvents.forEach((ev) => container.addEventListener(ev, onTouch, { passive: true, once: true }));

  return { stop };
}
