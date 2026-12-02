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
    clearInterval(listenTimer);
    const q = queue;
    queue = [];
    q.forEach((f) => f());
  }
  const state = data.event === 'onStateChange' ? data.info : data.info?.playerState;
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
  // The player only starts talking once we say we're listening; repeat until it answers.
  iframe.addEventListener('load', () => {
    clearInterval(listenTimer);
    listenTimer = window.setInterval(() => post({ event: 'listening' }), 250);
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
  command('mute');
  command('loadVideoById', [{ videoId, startSeconds: start }]);
}

export function stopVideo(): void {
  waitingToReveal = false;
  clearTimeout(revealTimer);
  if (iframe) command('pauseVideo');
}
