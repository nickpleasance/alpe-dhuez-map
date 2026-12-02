/**
 * Small line icons (24×24, stroke = currentColor) used for pins, the legend
 * and buttons instead of emoji, so they look the same on every phone.
 */
const PATHS = {
  home: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9v11h5v-6h4v6h5V9"/>',
  cocktail: '<path d="M4 4h16l-8 9z"/><path d="M12 13v7"/><path d="M8 20h8"/><path d="m16 4 2.5-2"/>',
  beer: '<path d="M5 6h10v14H5z"/><path d="M15 9h2.5a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H15"/><path d="M8 10v6M12 10v6"/>',
  music: '<path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/>',
  cart: '<path d="M2.5 3.5h2.2l2.4 11.2h10.4l2.1-7.9H6.1"/><circle cx="9" cy="19.5" r="1.5"/><circle cx="17" cy="19.5" r="1.5"/>',
  eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  external: '<path d="M14 4h6v6"/><path d="M20 4 11 13"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  play: '<path d="M8 5.5v13l11-6.5z" fill="currentColor" stroke="none"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
  // compass needle: red north half, grey south half (fills, no stroke)
  compass:
    '<path d="M12 2.5 15 12H9z" fill="#ff3b30" stroke="none"/><path d="M12 21.5 9 12h6z" fill="currentColor" opacity=".45" stroke="none"/>',
  // Lucide "utensils" (ISC licence)
  fork: '<path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2"/><path d="M7 2v20"/><path d="M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7"/>',
  mountain: '<path d="m8 3 4 8 5-5 5 15H2L8 3z"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  walk: '<circle cx="13" cy="4" r="2"/><path d="m9 21 3-7 3 3v4"/><path d="m6 12 3-3h4l2 3 3 1"/><path d="m12 14-2-5"/>',
  euro: '<path d="M18 7a6 6 0 1 0 0 10"/><path d="M4 10h10M4 14h10"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" stroke="none"/>',
  key: '<path d="M4 6h3M4 12h3M4 18h3"/><path d="M10 6h10M10 12h10M10 18h10"/>',
} as const;

export type IconName = keyof typeof PATHS;

/** Raw SVG markup, for drawing icons onto canvases (map pin images). */
export function iconSvg(name: IconName, color: string, strokeWidth = 2): string {
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" fill="none" ` +
    `stroke="${color}" color="${color}" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round">` +
    PATHS[name].replace(/currentColor/g, color) +
    '</svg>'
  );
}

export function icon(name: IconName, size = 20, strokeWidth = 2): string {
  return (
    `<svg class="icon" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" ` +
    `stroke="currentColor" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round" ` +
    `aria-hidden="true">${PATHS[name]}</svg>`
  );
}

/** Replace every <i data-icon="name" data-size="n"></i> placeholder in the page. */
export function hydrateIcons(root: ParentNode = document): void {
  root.querySelectorAll<HTMLElement>('[data-icon]').forEach((el) => {
    const name = el.dataset.icon as IconName;
    if (!(name in PATHS)) return;
    el.outerHTML = icon(name, Number(el.dataset.size ?? 18));
  });
}
