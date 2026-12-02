/** Bottom sheet that shows a run or lift, with its YouTube video embedded inline. */

export interface SheetItem {
  kind: 'run' | 'lift';
  name: string;
  grade?: string;
  liftType?: string;
  blurb?: string;
  videoId?: string;
  start?: number;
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

let onClose: (() => void) | null = null;

export function openSheet(item: SheetItem, closed?: () => void): void {
  onClose = closed ?? null;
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

  // Only build the iframe on tap, to keep the initial page light.
  video.replaceChildren();
  if (item.videoId) {
    const start = Math.max(0, Math.floor(item.start ?? 0));
    const iframe = document.createElement('iframe');
    iframe.src =
      `https://www.youtube-nocookie.com/embed/${encodeURIComponent(item.videoId)}` +
      `?start=${start}&autoplay=1&mute=1&playsinline=1&rel=0&modestbranding=1`;
    iframe.title = `${item.name}: ski video`;
    iframe.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
    iframe.allowFullscreen = true;
    iframe.loading = 'eager';
    video.append(iframe);
    video.hidden = false;
    ytLink.href = `https://www.youtube.com/watch?v=${encodeURIComponent(item.videoId)}&t=${start}s`;
    ytLink.hidden = false;
  } else {
    video.hidden = true;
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
  video.replaceChildren(); // stop playback
  const cb = onClose;
  onClose = null;
  cb?.();
}

/** Map padding needed so the open sheet doesn't cover what we frame. */
export function sheetInsets(): { bottom: number; right: number } {
  const r = root.getBoundingClientRect();
  const docked = window.matchMedia('(min-width: 900px)').matches;
  // docked: the bottom controls stay visible, so keep clear of them too
  const controls = document.getElementById('controls')?.getBoundingClientRect().height ?? 0;
  return docked ? { bottom: controls, right: window.innerWidth - r.left } : { bottom: r.height, right: 0 };
}

closeBtn.addEventListener('click', closeSheet);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeSheet();
});
