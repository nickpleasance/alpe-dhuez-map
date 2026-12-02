import maplibregl from 'maplibre-gl';
import { icon, type IconName } from './icons';
import { dataUrl } from './mapStyle';

export interface Pin {
  id: string;
  name: string;
  category: 'home' | 'apres' | 'shop';
  icon: IconName;
  note: string;
  lat: number;
  lng: number;
  link?: string;
  approx?: boolean;
  /** Best panorama point (often the road outside). null = no coverage, hide the button. */
  streetview?: { lat: number; lng: number; heading?: number } | null;
}

export function streetViewUrl(pin: Pin): string | null {
  if (pin.streetview === null) return null;
  const sv = pin.streetview ?? { lat: pin.lat, lng: pin.lng };
  let url = `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${sv.lat},${sv.lng}`;
  if (sv.heading !== undefined) url += `&heading=${sv.heading}`;
  return url;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}

function popupContent(pin: Pin): HTMLElement {
  const box = el('div', 'pin-popup');
  const h = el('h3');
  const badge = el('span', `popup-icon popup-icon-${pin.category}`);
  badge.innerHTML = icon(pin.icon, 16);
  h.append(badge, document.createTextNode(pin.name));
  box.append(h, el('p', undefined, pin.note));
  const actions = el('div', 'pin-actions');
  const sv = streetViewUrl(pin);
  if (sv) {
    const a = el('a', 'btn');
    a.innerHTML = `${icon('eye', 16)}<span>Street View</span>`;
    a.href = sv;
    a.target = '_blank';
    a.rel = 'noopener';
    actions.append(a);
  }
  if (pin.link) {
    const a = el('a', 'btn btn-ghost');
    a.innerHTML = `<span>Website</span>${icon('external', 14)}`;
    a.href = pin.link;
    a.target = '_blank';
    a.rel = 'noopener';
    actions.append(a);
  }
  if (actions.childElementCount) box.append(actions);
  return box;
}

export interface PinLayer {
  home: Pin;
  setShopsVisible(visible: boolean): void;
}

/** Start the download early (main.ts calls this before the map exists). */
export const fetchPins = (): Promise<{ pins: Pin[] }> => fetch(dataUrl('pins.json')).then((r) => r.json());

export async function addPins(map: maplibregl.Map, data: Promise<{ pins: Pin[] }>): Promise<PinLayer> {
  const { pins } = await data;
  const shopMarkers: maplibregl.Marker[] = [];
  const shown = new Set<maplibregl.Marker>();
  let home: Pin | undefined;

  for (const pin of pins) {
    const node = el('button', `pin pin-${pin.category}`);
    node.type = 'button';
    node.setAttribute('aria-label', pin.name);
    const head = el('span', 'pin-head');
    head.innerHTML = icon(pin.icon, pin.category === 'home' ? 24 : 18, 2.2);
    node.append(head);
    if (pin.category === 'home') {
      node.append(el('span', 'pin-label', 'Our apartment'));
      home = pin;
    }
    const marker = new maplibregl.Marker({
      element: node,
      anchor: 'bottom',
      // pins stay readable behind 3D buildings / ridges; the apartment fully so
      opacityWhenCovered: pin.category === 'home' ? '1' : '0.55',
    }).setLngLat([pin.lng, pin.lat]);

    // Toggle the popup ourselves rather than with marker.setPopup(): MapLibre
    // ignores taps on a marker it considers covered (behind terrain/buildings),
    // which would make the apartment pin (always opaque) and any pin behind a
    // building untappable. stopPropagation keeps the map's click (which closes
    // popups and selects runs) from firing for the same tap.
    const popup = new maplibregl.Popup({ offset: pin.category === 'home' ? 88 : 46, maxWidth: '280px' }).setDOMContent(
      popupContent(pin),
    );
    node.addEventListener('click', (e) => {
      e.stopPropagation();
      if (popup.isOpen()) popup.remove();
      else popup.setLngLat(marker.getLngLat()).addTo(map);
    });

    if (pin.category === 'shop') shopMarkers.push(marker);
    else shown.add(marker.addTo(map));
  }

  if (!home) throw new Error('pins.json has no home pin');

  // HTML markers read the terrain height only when the camera moves, so a pin
  // placed before its DEM tile arrived floats at the wrong height (very visible
  // for La Folie Douce at 2300 m). Re-place them as terrain tiles load.
  let queued = false;
  map.on('sourcedata', (e) => {
    if (e.sourceId !== 'terrain' || queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      for (const m of shown) m.setLngLat(m.getLngLat());
    });
  });

  return {
    home,
    setShopsVisible(visible) {
      for (const m of shopMarkers) {
        if (visible) shown.add(m.addTo(map));
        else {
          m.remove();
          shown.delete(m);
        }
      }
    },
  };
}
