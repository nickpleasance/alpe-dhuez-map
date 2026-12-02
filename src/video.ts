/**
 * One YouTube player, started quietly in the background once the map is up,
 * then reused for every run. The slow part of an embed is booting the player
 * (≈1 MB of YouTube scripts plus several round trips); with it already running,
 * a tap only has to switch video, which starts in well under a second.
 *
 * Talks to the iframe with YouTube's postMessage protocol (what the official
 * IFrame API does under the hood), so no extra script is loaded.
 */
const ORIGIN = 'https://www.youtube-nocookie.com';

let box: HTMLElement | null = null;
let iframe: HTMLIFrameElement | null = null;
let ready = false;
let queue: (() => void)[] = [];
let listenTimer = 0;
let revealTimer = 0;
let waitingToReveal = false;
let onReady: () => void = () => {};
const readyPromise = new Promise<void>((r) => (onReady = r));

/** Resolves once the background player has booted and answered. */
export const playerReady = (): Promise<void> => readyPromise;

/** YouTube player states: -1 unstarted, 0 ended, 1 playing, 2 paused, 3 buffering, 5 cued. */
export const PLAYING = 1;
/** Last playback report from the player, and when it arrived (performance.now()). */
const playback = { time: 0, at: 0, state: -1, rate: 1 };

/**
 * Where the video is now: the last reported time, moved on by the time since
 * that report while it's playing (the player only reports a few times a second).
 */
export function videoTime(): { time: number; state: number } {
  const dt = playback.state === PLAYING ? ((performance.now() - playback.at) / 1000) * playback.rate : 0;
  return { time: playback.time + dt, state: playback.state };
}

function post(msg: object) {
  iframe?.contentWindow?.postMessage(JSON.stringify({ ...msg, id: 1, channel: 'widget' }), ORIGIN);
}

function command(func: string, args: unknown[] = []) {
  const send = () => post({ event: 'command', func, args });
  if (ready) send();
  else queue.push(send);
}

/** Show the video (fade out the thumbnail) once it's actually playing. */
function reveal() {
  waitingToReveal = false;
  clearTimeout(revealTimer);
  box?.classList.remove('loading');
}

function onMessage(e: MessageEvent) {
  if (e.origin !== ORIGIN || !iframe || e.source !== iframe.contentWindow) return;
  let data: { event?: string; info?: any };
  try {
    data = typeof e.data === 'string' ? JSON.parse(e.data) : e.data;
  } catch {
    return;
  }
  if (!ready && (data.event === 'onReady' || data.event === 'initialDelivery' || data.event === 'infoDelivery')) {
    ready = true;
    onReady();
    clearInterval(listenTimer);
    const q = queue;
    queue = [];
    q.forEach((f) => f());
  }
  const state = data.event === 'onStateChange' ? data.info : data.info?.playerState;
  const info = data.info;
  if (info && typeof info === 'object') {
    if (typeof info.currentTime === 'number') {
      playback.time = info.currentTime;
      playback.at = performance.now();
    }
    if (typeof info.playbackRate === 'number') playback.rate = info.playbackRate;
  }
  if (typeof state === 'number' && state !== playback.state) {
    // re-anchor the clock on every state change, so a pause holds the time
    playback.time = videoTime().time;
    playback.at = performance.now();
    playback.state = state;
  }
  if (waitingToReveal && state === 1) reveal(); // 1 = playing
}

/** Start the background player. Safe to call more than once. */
export function warmPlayer(container: HTMLElement, videoId: string): void {
  if (iframe) return;
  box = container;
  iframe = document.createElement('iframe');
  iframe.src =
    `${ORIGIN}/embed/${encodeURIComponent(videoId)}?enablejsapi=1&playsinline=1&mute=1&rel=0` +
    `&modestbranding=1&origin=${encodeURIComponent(location.origin)}`;
  iframe.title = 'Ski run video';
  iframe.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
  iframe.allowFullscreen = true;
  iframe.tabIndex = -1;
  container.append(iframe);
  window.addEventListener('message', onMessage);
  // The player only starts talking once we say we're listening; repeat until it
  // answers, but give up after ~10 s (no signal on the mountain, or YouTube
  // blocked): the sheet's "Watch on YouTube" link still works then.
  iframe.addEventListener('load', () => {
    clearInterval(listenTimer);
    let tries = 0;
    listenTimer = window.setInterval(() => {
      if (ready || ++tries > 40) clearInterval(listenTimer);
      else post({ event: 'listening' });
    }, 250);
    post({ event: 'listening' });
  });
}

/** Play a video from `start` seconds, muted (so phones allow autoplay). */
export function playVideo(container: HTMLElement, videoId: string, start: number): void {
  warmPlayer(container, videoId); // no-op if already warm
  container.style.setProperty('--poster', `url("https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/hqdefault.jpg")`);
  container.classList.add('loading');
  waitingToReveal = true;
  // If autoplay is blocked or slow, still show the player (with its own play button).
  clearTimeout(revealTimer);
  revealTimer = window.setTimeout(reveal, 3500);
  // until the player reports in, assume the new video sits at its start
  playback.time = start;
  playback.at = performance.now();
  playback.state = -1;
  command('mute');
  command('loadVideoById', [{ videoId, startSeconds: start }]);
}

/** Jump to `seconds` in the current video and make sure it's playing. */
export function seekVideo(seconds: number): void {
  playback.time = seconds;
  playback.at = performance.now();
  command('seekTo', [seconds, true]);
  command('playVideo');
}

export function stopVideo(): void {
  waitingToReveal = false;
  clearTimeout(revealTimer);
  if (iframe) command('pauseVideo');
}
