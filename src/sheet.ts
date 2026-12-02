/** Bottom sheet that shows a run or lift, with its YouTube video embedded inline. */
import { icon } from './icons';
import { playVideo, stopVideo, warmPlayer } from './video';

export interface SheetItem {
  kind: 'run' | 'lift';
  name: string;
  grade?: string;
  liftType?: string;
  blurb?: string;
  videoId?: string;
  start?: number;
}

/** "▶ Ride it" button handlers for the item on the sheet. */
export interface RideHooks {
  /** label when not riding, e.g. "Ride it" or "View route" (reduced motion) */
  label: string;
  start(): void;
  stop(): void;
}

const GRADE_LABEL: Record<string, string> = {
  green: 'Green · beginner',
  blue: 'Blue · easy',
  red: 'Red · intermediate',
  black: 'Black · difficult',
  freeride: 'Freeride',
  unknown: 'Ungraded',
};

const GRADE_BLURB: Record<string, string> = {
  green: 'Gentle and wide. Fine for beginners.',
  blue: 'Easy cruising once you can turn and stop with confidence.',
  red: 'Steeper and narrower in places. For confident skiers.',
  black: 'Steep, often icy or mogulled. Experienced skiers only.',
};

const LIFT_LABEL: Record<string, string> = {
  gondola: 'Gondola',
  chair_lift: 'Chairlift',
  platter: 'Button lift',
  drag_lift: 'Drag lift',
  t_bar: 'T-bar',
  rope_tow: 'Rope tow',
  magic_carpet: 'Magic carpet',
  cable_car: 'Cable car',
  funicular: 'Funicular',
  mixed_lift: 'Gondola + chairs',
};

const root = document.getElementById('sheet') as HTMLElement;
const title = root.querySelector('.sheet-title') as HTMLElement;
const badge = root.querySelector('.sheet-badge') as HTMLElement;
const blurb = root.querySelector('.sheet-blurb') as HTMLElement;
const video = root.querySelector('.sheet-video') as HTMLElement;
const ytLink = root.querySelector('.sheet-yt') as HTMLAnchorElement;
const closeBtn = root.querySelector('.sheet-close') as HTMLButtonElement;
const rideRow = root.querySelector('.sheet-ride') as HTMLElement;
const rideBtn = root.querySelector('.ride-btn') as HTMLButtonElement;
const rideBar = root.querySelector('.ride-progress i') as HTMLElement;

let onClose: (() => void) | null = null;
let ride: RideHooks | null = null;
let riding = false;

function rideLabel() {
  rideBtn.innerHTML = riding
    ? `${icon('stop', 15)}<span>Stop</span>`
    : `${icon('play', 15)}<span>${ride?.label ?? 'Ride it'}</span>`;
  rideBtn.setAttribute('aria-pressed', String(riding));
}

/** Reflect the ride state on the sheet (main.ts calls this when a ride starts or ends). */
export function setRiding(on: boolean): void {
  riding = on;
  root.classList.toggle('riding', on);
  document.body.classList.toggle('riding', on);
  if (!on) setRideProgress(0);
  rideLabel();
}

export function setRideProgress(fraction: number): void {
  rideBar.style.transform = `scaleX(${fraction})`;
}

rideBtn.addEventListener('click', () => {
  if (!ride) return;
  if (riding) ride.stop();
  else ride.start();
});

export function openSheet(item: SheetItem, closed?: () => void, rideHooks?: RideHooks): void {
  if (riding) ride?.stop();
  onClose = closed ?? null;
  ride = rideHooks ?? null;
  rideRow.hidden = !ride;
  setRiding(false);
  title.textContent = item.name;

  if (item.kind === 'run') {
    const g = item.grade ?? 'unknown';
    badge.textContent = GRADE_LABEL[g] ?? g;
    badge.dataset.grade = g;
    blurb.textContent = item.blurb ?? GRADE_BLURB[g] ?? '';
  } else {
    badge.textContent = `Lift · ${LIFT_LABEL[item.liftType ?? ''] ?? 'Lift'}`;
    badge.dataset.grade = 'lift';
    blurb.textContent = item.blurb ?? '';
  }
  blurb.hidden = !blurb.textContent;

  if (item.videoId) {
    const start = Math.max(0, Math.floor(item.start ?? 0));
    video.classList.remove('off');
    playVideo(video, item.videoId, start);
    ytLink.href = `https://www.youtube.com/watch?v=${encodeURIComponent(item.videoId)}&t=${start}s`;
    ytLink.hidden = false;
  } else {
    stopVideo();
    video.classList.add('off');
    ytLink.hidden = true;
  }

  root.classList.add('open');
  root.setAttribute('aria-hidden', 'false');
  document.body.classList.add('sheet-open');
}

export function closeSheet(): void {
  if (!root.classList.contains('open')) return;
  root.classList.remove('open');
  root.setAttribute('aria-hidden', 'true');
  document.body.classList.remove('sheet-open');
  if (riding) ride?.stop();
  ride = null;
  stopVideo(); // pause, but keep the player warm for the next run
  const cb = onClose;
  onClose = null;
  cb?.();
}

/** Boot the video player in the background so the first tap plays quickly. */
export function prewarmVideo(videoId: string): void {
  warmPlayer(video, videoId);
}

/** Map padding needed so the open sheet doesn't cover what we frame. */
export function sheetInsets(): { bottom: number; right: number } {
  // Laid-out size, not getBoundingClientRect(): right after opening, the sheet
  // is still sliding in (transformed), so its on-screen position is wrong.
  const docked = window.matchMedia('(min-width: 900px)').matches;
  // docked: the bottom controls stay visible, so keep clear of them too
  const controls = document.getElementById('controls')?.offsetHeight ?? 0;
  return docked ? { bottom: controls, right: root.offsetWidth + 24 } : { bottom: root.offsetHeight, right: 0 };
}

closeBtn.addEventListener('click', closeSheet);

// Swipe down on the grabber / header to dismiss (phones, where it's a bottom sheet).
const handle = [root.querySelector('.sheet-grip'), root.querySelector('.sheet-head')] as HTMLElement[];
let drag: { id: number; y0: number; t0: number; dy: number } | null = null;
for (const h of handle) {
  h.style.touchAction = 'none';
  h.addEventListener('pointerdown', (e) => {
    if (window.matchMedia('(min-width: 900px)').matches) return;
    if ((e.target as Element).closest('button')) return;
    drag = { id: e.pointerId, y0: e.clientY, t0: performance.now(), dy: 0 };
    h.setPointerCapture(e.pointerId);
    root.classList.add('dragging');
  });
  h.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dy = e.clientY - drag.y0;
    // follow the finger downwards; resist (rubber-band) upwards
    drag.dy = dy > 0 ? dy : -Math.sqrt(-dy) * 2;
    root.style.setProperty('--drag', `${drag.dy}px`);
  });
  const end = (e: PointerEvent) => {
    if (!drag || e.pointerId !== drag.id) return;
    const v = drag.dy / Math.max(1, performance.now() - drag.t0); // px/ms
    const dismiss = drag.dy > root.offsetHeight * 0.3 || (drag.dy > 30 && v > 0.5);
    drag = null;
    root.classList.remove('dragging');
    root.style.removeProperty('--drag');
    if (dismiss) closeSheet();
  };
  h.addEventListener('pointerup', end);
  h.addEventListener('pointercancel', end);
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeSheet();
});
