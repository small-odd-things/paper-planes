// A paper plane as four folded facets, flown along a curve and drawn with a
// simple perspective camera. x is right, y is up, z is away from the balcony.

const V = {
  add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  mul: (a, k) => [a[0] * k, a[1] * k, a[2] * k],
  dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  norm: (a) => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; },
};
export const mix = (a, b, t) => a + (b - a) * t;
const mix3 = (a, b, t) => a.map((v, i) => mix(v, b[i], t));
export const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
export const smooth = (t) => { t = clamp(t); return t * t * (3 - 2 * t); };

// Body frame: x right wing, y up, z nose.
const NOSE = [0, 0, 0.56], WING_L = [-0.36, 0.07, -0.44], WING_R = [0.36, 0.07, -0.44];
const FOLD_L = [-0.045, 0.03, -0.44], FOLD_R = [0.045, 0.03, -0.44], KEEL = [0, -0.15, -0.42];
const FACETS = [
  [NOSE, FOLD_L, KEEL], [NOSE, FOLD_R, KEEL],
  [NOSE, WING_L, FOLD_L], [NOSE, WING_R, FOLD_R],
];
const LIGHT = V.norm([-0.45, 0.85, -0.3]);

export function project(cam, p) {
  const z = Math.max(p[2], 0.05);
  return [cam.cx + (cam.f * p[0]) / z, cam.hy - (cam.f * p[1]) / z];
}

const shade = ([r, g, b], k) => `rgb(${(r * k) | 0},${(g * k) | 0},${(b * k) | 0})`;

export function drawPlane(ctx, cam, { pos, dir, bank = 0, size = 0.5, alpha = 1, above = false }, paper) {
  const f = V.norm(dir);
  const side = V.norm(V.cross(above ? [0, 0, -1] : [0, 1, 0], f));
  const up0 = V.cross(f, side);
  const c = Math.cos(bank), s = Math.sin(bank);
  const right = V.add(V.mul(side, c), V.mul(up0, s));
  const up = V.sub(V.mul(up0, c), V.mul(side, s));
  const world = (p) => V.add(pos, V.mul(V.add(V.add(V.mul(right, p[0]), V.mul(up, p[1])), V.mul(f, p[2])), size));

  const facets = FACETS.map((facet) => {
    const w = facet.map(world);
    const n = V.norm(V.cross(V.sub(w[1], w[0]), V.sub(w[2], w[0])));
    const facing = V.dot(n, w[0]) > 0 ? V.mul(n, -1) : n;
    return { w, depth: (w[0][2] + w[1][2] + w[2][2]) / 3, k: 0.76 + 0.24 * clamp(V.dot(facing, LIGHT) * 0.75 + 0.4) };
  }).sort((a, b) => b.depth - a.depth);

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.lineJoin = 'round';
  for (const { w, k } of facets) {
    ctx.beginPath();
    for (const p of w) ctx.lineTo(...project(cam, p));
    ctx.closePath();
    ctx.fillStyle = ctx.strokeStyle = shade(paper, k);
    ctx.lineWidth = 0.6;
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}

function spline(points, t) {
  const n = points.length - 1, x = clamp(t) * n, i = Math.min(Math.floor(x), n - 1), u = x - i;
  const p = (k) => points[clamp(k, 0, n)];
  const [a, b, c, d] = [p(i - 1), p(i), p(i + 1), p(i + 2)];
  return b.map((_, k) => 0.5 * (2 * b[k] + (c[k] - a[k]) * u + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * u * u
    + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * u * u * u));
}

// Position, heading and lean at time t of a path.
function follow(points, t) {
  const e = 0.012;
  const at = spline(points, t), before = spline(points, t - e), after = spline(points, t + e);
  const d1 = V.sub(at, before), d2 = V.sub(after, at);
  const dir = V.add(d1, d2);
  const h1 = Math.atan2(d1[0], d1[2]), h2 = Math.atan2(d2[0], d2[2]);
  let turn = h2 - h1;
  if (turn > Math.PI) turn -= 2 * Math.PI;
  if (turn < -Math.PI) turn += 2 * Math.PI;
  return { pos: at, dir: Math.hypot(...dir) < 1e-6 ? [0, 0, 1] : dir, bank: clamp(-turn * 6, -1.1, 1.1) };
}

export const REST_DIR = [-0.8, 0.1, -0.42];
const REST_BANK = 0.62;

// Flight paths are plotted on the screen, so the whole flight stays in view on
// a phone as well as a wide monitor. Each point is [across, down, distance]:
// across runs from -1 (left edge) to 1 (right edge), down from 0 to 1.
const plot = ({ W, H, cam }, points) => points.map(([across, down, z]) =>
  [(across * W * z) / (2 * cam.f), ((cam.hy - down * H) * z) / cam.f, z]);

// In from the edge of the sky, two wide turns over the city, then down.
export function landing(view, calm = false) {
  const { rest } = view;
  const path = calm
    ? [...plot(view, [[0.7, 0.2, 12], [0.55, 0.36, 7.5]]), V.add(rest, [0.35, 0.22, 0.6]), rest]
    : [...plot(view, [[1.2, 0.2, 12], [0.55, 0.14, 10.2], [-0.25, 0.18, 8.6], [-0.7, 0.28, 7.4], [-0.4, 0.38, 6.5],
      [0.25, 0.36, 5.9], [0.66, 0.4, 5.2], [0.52, 0.53, 4.4]]), V.add(rest, [0.36, 0.2, 0.55]), V.add(rest, [0.13, 0.03, 0.1]), rest];
  return { duration: calm ? 3500 : 8000, at(t) {
    const s = follow(path, 1 - (1 - t) ** 1.35);
    const settle = smooth((t - 0.82) / 0.16);
    return { ...s, dir: mix3(V.norm(s.dir), REST_DIR, settle), bank: mix(s.bank, REST_BANK, settle), alpha: clamp(t * 12), shadow: settle };
  } };
}

export const resting = (rest) => ({ pos: rest, dir: REST_DIR, bank: REST_BANK, shadow: 1 });

// Off the ledge or out of the hand, over the rooftops and up. The last points
// are above the top of the screen: the camera tilts up to follow.
export function climb(view, from) {
  const path = [from, V.add(from, [-0.04, 0.22, 0.8]), ...plot(view, [[-0.3, 0.5, 5], [-0.45, 0.32, 6.2], [-0.1, 0.1, 7.4], [0.25, -0.14, 8.6], [0.2, -0.45, 10]])];
  return { at(t) {
    const s = follow(path, t);
    return { ...s, dir: mix3([0, 0.12, 1], V.norm(s.dir), smooth(t * 5)), alpha: clamp(t * 25) };
  } };
}

// Planes still in the air, circling over the city.
export function drifting(seed) {
  const r = (n) => { const x = Math.sin(seed * 127.1 + n * 311.7) * 43758.5453; return x - Math.floor(x); };
  const z = 34 + r(1) * 40, spread = z * (0.25 + r(2) * 0.3), y = z * (0.1 + r(3) * 0.27);
  const speed = (0.05 + r(4) * 0.05) * (r(5) > 0.5 ? 1 : -1), start = r(6) * 6.28;
  const where = (s) => { const a = start + s * speed; return [Math.sin(a) * spread + Math.sin(a * 2.3) * 3, y + Math.sin(a * 1.7 + start) * 1.4, z + Math.cos(a) * 14]; };
  // squeeze narrows the circle on narrow screens
  return (seconds, squeeze = 1) => { const pos = where(seconds), dir = V.sub(where(seconds + 0.2), pos); pos[0] *= squeeze; return { pos, dir, bank: speed > 0 ? -0.5 : 0.5, size: 1.5 }; };
}
