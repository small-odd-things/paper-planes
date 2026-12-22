// Colour helpers and seeded randomness shared by the painted scenes.
import { mix } from './plane.js';

export const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
export const css = (c, a = 1) => `rgba(${c.map(Math.round).join(',')},${a})`;
export const blend = (a, b, t) => a.map((v, i) => mix(v, b[i], t));
export const tone = (c, k) => (k > 0 ? blend(c, [255, 255, 255], k) : blend(c, [10, 14, 26], -k));
export const ACCENTS = ['#f6ead2', '#d98f5c', '#6f9c94', '#c4573f', '#e7bd6b', '#a9b8a0'].map(rgb);

export function dice(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
