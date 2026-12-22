// The long way round: straight down over the rooftops, then far enough out to
// see the Earth. The route is make-believe. Nobody's location is known, so it
// runs between a city in your own time zone and one picked at random.
import { geoCircle, geoDistance, geoInterpolate, geoOrthographic, geoPath } from 'd3-geo';
import { feature } from 'topojson-client';
import atlas from 'world-atlas/land-110m.json';
import { clamp, drawPlane, mix, smooth } from './plane.js';
import { ACCENTS, blend, css, dice, tone } from './paint.js';

const LAND = feature(atlas, atlas.objects.land);

// [longitude, latitude, time zone region, usual hours from UTC]
const CITIES = [
  [77.2, 28.6, 'Asia', 5.5], [90.4, 23.8, 'Asia', 6], [100.5, 13.8, 'Asia', 7], [121.5, 31.2, 'Asia', 8], [139.7, 35.7, 'Asia', 9],
  [55.3, 25.2, 'Asia', 4], [67, 24.9, 'Asia', 5], [151.2, -33.9, 'Australia', 10], [174.8, -36.9, 'Pacific', 12],
  [29, 41, 'Europe', 3], [23.7, 38, 'Europe', 2], [13.4, 52.5, 'Europe', 1], [-0.1, 51.5, 'Europe', 0], [-3.7, 40.4, 'Europe', 1],
  [31.2, 30, 'Africa', 2], [36.8, -1.3, 'Africa', 3], [18.4, -33.9, 'Africa', 2], [3.4, 6.5, 'Africa', 1], [-17.4, 14.7, 'Africa', 0],
  [-46.6, -23.5, 'America', -3], [-74, 40.7, 'America', -5], [-74.1, 4.7, 'America', -5], [-87.6, 41.9, 'America', -6],
  [-99.1, 19.4, 'America', -6], [-105, 39.7, 'America', -7], [-118.2, 34, 'America', -8], [-150, 61.2, 'America', -9],
  [-157.9, 21.3, 'Pacific', -10], [-22, 64.1, 'Atlantic', 0],
];

function homeCity() {
  const offset = -new Date().getTimezoneOffset() / 60, region = Intl.DateTimeFormat().resolvedOptions().timeZone?.split('/')[0];
  const miss = (c) => Math.abs(c[3] - offset) + (c[2] === region ? 0 : 1.5);
  return CITIES.reduce((a, b) => (miss(b) < miss(a) ? b : a)).slice(0, 2);
}

function farCity(from) {
  const far = CITIES.map((c) => c.slice(0, 2)).filter((c) => { const d = geoDistance(from, c); return d > 0.6 && d < 2.3; });
  return far[Math.floor(Math.random() * far.length)];
}

// The point on Earth where it is midnight right now.
function midnight() {
  const d = new Date(), day = (Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - Date.UTC(d.getUTCFullYear(), 0, 0)) / 864e5;
  const tilt = -23.44 * Math.cos((2 * Math.PI * (day + 10)) / 365);
  return [-15 * (d.getUTCHours() + d.getUTCMinutes() / 60), -tilt];
}

const WEATHER = (() => {
  const r = dice(77);
  return Array.from({ length: 13 }, () => {
    const lon = r() * 360 - 180, lat = r() * 110 - 55;
    return Array.from({ length: 4 }, (_, i) => geoCircle().center([lon + i * (4 + r() * 3), lat + r() * 5 - 2.5]).radius(2 + r() * 3.2).precision(12)());
  });
})();

// ---- Which part of the trip is on screen, second by second ----------------------

const TRIPS = {
  depart: [['balcony', 3.3], ['city', 4.6], ['globe', 7.4], ['balcony', 1.6]],
  arrive: [['balcony', 0.8], ['globe', 6.2], ['city', 4], ['balcony', 1.6]],
};
const CALM = [['balcony', 0.6], ['globe', 3.8], ['balcony', 0.6]];

export class Journey {
  constructor(kind, calm) {
    this.kind = kind;
    this.calm = calm;
    this.stages = calm ? CALM : TRIPS[kind];
    this.length = this.stages.reduce((n, [, s]) => n + s, 0);
    const home = homeCity(), away = farCity(home);
    this.route = kind === 'depart' ? [home, away] : [away, home];
    this.exit = null;
  }

  skip(s) { this.exit ??= s; }

  // { stage, last, t: 0..1 within the stage, s: seconds into it, cover: 0..1 cloud }
  at(s) {
    const wipe = this.calm ? 0.5 : 0.8;
    if (this.exit !== null && s >= this.exit) {
      const since = s - this.exit, quick = 0.45, [, end] = this.stages.at(-1);
      if (since >= quick) return { stage: 'balcony', last: true, t: (since - quick) / end, s: since - quick, cover: clamp(1 - (since - quick) / quick) , over: since - quick > end };
      const frozen = this.#plain(this.exit, wipe);
      return { ...frozen, cover: Math.max(frozen.cover, clamp(since / (quick * 0.8))) };
    }
    return this.#plain(s, wipe);
  }

  #plain(s, wipe) {
    let from = 0, cover = 0, now = null;
    this.stages.forEach(([stage, length], i) => {
      if (i) cover = Math.max(cover, clamp(1.12 * (1 - Math.abs(s - from) / wipe)));
      if (s >= from) now = { stage, last: i === this.stages.length - 1, t: clamp((s - from) / length), s: s - from };
      from += length;
    });
    return { ...now, cover, over: s >= from };
  }
}

// ---- Painting ---------------------------------------------------------------------

const overhead = (x, y) => ({ cx: x, hy: y, f: 1000 });
function planeFromAbove(ctx, x, y, [dx, dy], bank, px, paper, alpha = 1) {
  drawPlane(ctx, overhead(x, y), { pos: [0, 0, 10], dir: [dx, -dy, 0], bank, size: px / 100, alpha, above: true }, paper);
}

const TILE = 1400;

export class Aerial {
  constructor() {
    const r = dice(9);
    this.stars = Array.from({ length: 220 }, () => [r(), r(), 0.4 + r() * 1.1, 0.25 + r() * 0.7]);
    this.puffs = Array.from({ length: 22 }, () => [r() * 2 - 1, r() * 2 - 1, 0.5 + r() * 0.6, r()]);
    this.puff = document.createElement('canvas');
    this.puff.width = this.puff.height = 256;
  }

  setColours(pal) {
    this.pal = pal;
    this.tile = null;
    this.cloud = blend(pal.cloud, [255, 255, 255], 0.15 + pal.sun * 0.5);
    const c = this.puff.getContext('2d'), g = c.createRadialGradient(128, 128, 0, 128, 128, 128);
    c.clearRect(0, 0, 256, 256);
    g.addColorStop(0, css(this.cloud));
    g.addColorStop(0.55, css(this.cloud, 0.85));
    g.addColorStop(1, css(this.cloud, 0));
    c.fillStyle = g;
    c.fillRect(0, 0, 256, 256);
  }

  // Rooftops from straight above. Edges fall on roads, so the tile repeats cleanly.
  #cityTile() {
    const { pal } = this, r = dice(41), k = 1.5, tile = document.createElement('canvas');
    tile.width = tile.height = TILE * k;
    const c = tile.getContext('2d');
    c.scale(k, k);
    const box = (x, y, w, h, col, a = 1) => { c.fillStyle = css(col, a); c.fillRect(x, y, w, h); };
    const dot = (x, y, rad, col, a = 1) => { c.fillStyle = css(col, a); c.beginPath(); c.arc(x, y, rad, 0, 7); c.fill(); };
    const road = tone(blend(pal.ledge, pal.city, 0.35), -0.08), dark = [20, 16, 26];
    box(0, 0, TILE, TILE, road);
    const tree = (x, y, s) => { dot(x + s * 0.3, y + s * 0.35, s, dark, 0.22); dot(x, y, s, tone(pal.leaf, r() * 0.2 - 0.08)); dot(x - s * 0.25, y - s * 0.28, s * 0.5, tone(pal.leaf, 0.2)); };

    const building = (x, y, w, h) => {
      const col = tone(blend(pal.near, ACCENTS[Math.floor(r() * ACCENTS.length)], (0.15 + r() * 0.6) * (0.3 + pal.sun * 0.7)), 0.06 + r() * 0.12), tall = 5 + r() * 12;
      box(x + tall * 0.5, y + tall * 0.6, w, h, dark, 0.25);
      box(x, y, w, h, tone(col, 0.28));
      box(x + 2.5, y + 2.5, w - 5, h - 5, col);
      box(x + 2.5, y + 2.5, w - 5, 3, dark, 0.14);
      if (w < 30 || h < 30) return;
      const px = x + 7 + r() * (w - 30), py = y + 7 + r() * (h - 30), kind = r();
      if (kind < 0.35) { box(px + 3, py + 4, 15, 12, dark, 0.2); box(px, py, 15, 12, tone(col, 0.2)); dot(px + 7, py + 6, 4, tone(blend(pal.city, pal.hill, 0.6), -0.4)); }
      else if (kind < 0.55) for (let i = 0; i < 3; i++) box(px + i * 6, py, 4.5, 13, blend([44, 74, 104], pal.wall, 0.3));
      else if (kind < 0.75) for (let i = 0; i < 4; i++) box(px - 2 + i * 5.5, py + 4, 4, 6, tone(ACCENTS[Math.floor(r() * 6)], -0.3 * (1 - pal.sun)));
      else if (kind < 0.88) { tree(px + 3, py + 4, 4); tree(px + 11, py + 9, 5); }
      if (r() < pal.lit * 0.5) { dot(x + w * r(), y + h, 7, [255, 200, 110], 0.3); dot(x + w * 0.5, y + h, 2.4, [255, 224, 160]); }
    };
    const block = (x, y, w, h) => {
      if (r() < 0.13) { // a park
        box(x, y, w, h, tone(pal.leaf, 0.25));
        box(x + w * 0.46, y, 6, h, road); box(x, y + h * 0.5, w, 6, road);
        for (let i = 0; i < (w * h) / 420; i++) tree(x + 8 + r() * (w - 16), y + 8 + r() * (h - 16), 5 + r() * 6);
        return;
      }
      const plot = (a, b, u, v) => {
        if (Math.max(u, v) < 62 || (Math.max(u, v) < 90 && r() < 0.35)) return building(a + 1.5, b + 1.5, u - 3, v - 3);
        const q = 0.36 + r() * 0.28;
        if (u > v) { plot(a, b, u * q, v); plot(a + u * q, b, u * (1 - q), v); } else { plot(a, b, u, v * q); plot(a, b + v * q, u, v * (1 - q)); }
      };
      plot(x, y, w, h);
    };
    const split = (x, y, w, h, street) => {
      if (Math.max(w, h) < 230) {
        block(x + street, y + street, w - 2 * street, h - 2 * street);
        for (let i = 0; i < 3; i++) if (r() < 0.6) tree(x + street + r() * (w - 2 * street), y + street * 0.5, 4 + r() * 2);
        return;
      }
      const q = 0.38 + r() * 0.24;
      if (w > h) { split(x, y, w * q, h, street); split(x + w * q, y, w * (1 - q), h, street); } else { split(x, y, w, h * q, street); split(x, y + h * q, w, h * (1 - q), street); }
    };
    split(0, 0, TILE, TILE, 7);
    return tile;
  }

  drawCity(ctx, view, { t, s, zoomOut }) {
    const { W, H } = view, { pal } = this;
    this.tile ??= ctx.createPattern(this.#cityTile(), 'repeat');
    const up = zoomOut ? t : 1 - t, scale = Math.min(1.25, Math.max(1, W / 1300)) * 1.5 * (0.6 / 1.5) ** smooth(up);
    const where = (q) => [Math.sin(q * 0.9) * 120, -q * 150], [x, y] = where(s), [x2, y2] = where(s + 0.05);
    const bank = -Math.cos(s * 0.9 + 1.57) * 0.45, cx = W / 2, cy = H * 0.5;
    const ground = (k, fn) => { ctx.save(); ctx.translate(cx, cy); ctx.scale(k, k); ctx.translate(-x, -y); fn(); ctx.restore(); };
    ground(scale, () => {
      ctx.scale(1 / 1.5, 1 / 1.5);
      ctx.fillStyle = this.tile;
      const reach = (Math.hypot(W, H) / scale) * 1.5;
      ctx.fillRect(x * 1.5 - reach, y * 1.5 - reach, reach * 2, reach * 2);
    });
    const px = mix(150, 92, up) * clamp(Math.min(W, H) / 700, 0.75, 1.15), drop = mix(38, 95, up);
    planeFromAbove(ctx, cx + drop * 0.7, cy + drop, [x2 - x, y2 - y], bank, px * mix(0.75, 0.32, up), [16, 12, 24], 0.24);
    // clouds slip by between the camera and the roofs
    ground(scale * 1.7, () => {
      for (const [a, b, size, k] of this.puffs.slice(0, 12)) {
        const w = 330 * size, px2 = a * 900, py2 = y + ((((b * 900 - y) % 1100) + 1100) % 1100) - 550;
        ctx.globalAlpha = (0.25 + k * 0.5) * smooth(up * 1.6);
        for (let i = 0; i < 3; i++) ctx.drawImage(this.puff, px2 + i * w * 0.32 - w / 2, py2 + (i % 2) * w * 0.1 - w / 4, w * 0.75, w * 0.5);
      }
    });
    planeFromAbove(ctx, cx, cy, [x2 - x, y2 - y], bank, px, pal.paper);
  }

  drawGlobe(ctx, view, { t, route, zoomOut, calm }) {
    const { W, H } = view, full = Math.min(W * 0.43, H * 0.37);
    const far = calm ? 1 : smooth(zoomOut ? t / 0.5 : (1 - t) / 0.42);
    const R = full * 7 ** (1 - far), along = geoInterpolate(...route), u = calm ? 0.1 + t * 0.8 : zoomOut ? 0.03 + smooth(t * 0.93) * 0.9 : 0.12 + smooth(t) * 0.88;
    const here = along(u), eye = geoInterpolate(here, along(0.5))(calm ? 1 : 0.4 * far), cx = W / 2, cy = H * 0.47;

    const space = ctx.createLinearGradient(0, 0, 0, H);
    space.addColorStop(0, '#081320');
    space.addColorStop(1, '#17324a');
    ctx.fillStyle = space;
    ctx.fillRect(0, 0, W, H);
    for (const [x, y, size, a] of this.stars) { ctx.fillStyle = `rgba(240,238,222,${a})`; ctx.beginPath(); ctx.arc(x * W, y * H, size, 0, 7); ctx.fill(); }

    const globe = geoOrthographic().rotate([-eye[0], -eye[1]]).scale(R).translate([cx, cy]).clipAngle(90).precision(0.6);
    const path = geoPath(globe, ctx), fill = (shape, colour) => { ctx.beginPath(); path(shape); ctx.fillStyle = colour; ctx.fill(); };
    const disc = () => { ctx.beginPath(); ctx.arc(cx, cy, R, 0, 7); };

    const air = ctx.createRadialGradient(cx, cy, R * 0.97, cx, cy, R * 1.22);
    air.addColorStop(0, 'rgba(150,214,222,.6)');
    air.addColorStop(0.3, 'rgba(120,190,210,.2)');
    air.addColorStop(1, 'rgba(120,190,210,0)');
    ctx.fillStyle = air;
    ctx.beginPath(); ctx.arc(cx, cy, R * 1.22, 0, 7); ctx.fill();
    const sea = ctx.createRadialGradient(cx - R * 0.35, cy - R * 0.4, R * 0.1, cx, cy, R * 1.05);
    sea.addColorStop(0, '#6db7bf');
    sea.addColorStop(0.65, '#3f8fa5');
    sea.addColorStop(1, '#2a6b87');
    disc(); ctx.fillStyle = sea; ctx.fill();

    ctx.save();
    disc(); ctx.clip();
    // land as a cut sheet of paper, lifted a little off the sea
    ctx.save(); ctx.translate(R * 0.006, R * 0.012); fill(LAND, 'rgba(16,52,72,.38)'); ctx.restore();
    fill(LAND, '#ecdcb0');
    ctx.save(); ctx.beginPath(); path(LAND); ctx.clip();
    for (const [lon, lat, rad, col] of [[20, 4, 17, '#8fae7a'], [-61, -5, 19, '#8fae7a'], [108, 6, 20, '#8fae7a'], [80, 21, 11, '#a9b87f'], [-85, 42, 15, '#a9b87f'], [15, 51, 15, '#a9b87f'], [112, 29, 12, '#a9b87f'],
      [95, 60, 27, '#9db48c'], [-105, 57, 20, '#9db48c'], [10, 24, 15, '#e3bd7f'], [47, 24, 9, '#e3bd7f'], [133, -25, 13, '#dfa673'], [-42, 73, 14, '#f8f5ea'], [0, -90, 27, '#f8f5ea']]) {
      if (geoDistance([lon, lat], eye) > 1.5) continue;
      const [x, y] = globe([lon, lat]), wide = R * Math.sin((rad * 1.15 * Math.PI) / 180), g = ctx.createRadialGradient(x, y, 0, x, y, wide);
      g.addColorStop(0, col); g.addColorStop(0.5, `${col}cc`); g.addColorStop(1, `${col}00`);
      ctx.fillStyle = g;
      ctx.fillRect(x - wide, y - wide, wide * 2, wide * 2);
    }
    ctx.restore();
    ctx.globalAlpha = 0.5;
    ctx.fillStyle = '#fffdf4';
    for (const system of WEATHER) { ctx.beginPath(); system.forEach((c) => path(c)); ctx.fill(); }
    ctx.globalAlpha = 1;
    const dark = midnight();
    for (let rad = 92; rad > 74; rad -= 1.5) fill(geoCircle().center(dark).radius(rad)(), 'rgba(9,20,44,.075)');
    for (const [lon, lat] of CITIES) if (geoDistance([lon, lat], dark) < 1.45 && geoDistance([lon, lat], eye) < 1.5) {
      const [x, y] = globe([lon, lat]);
      ctx.fillStyle = 'rgba(255,205,120,.28)'; ctx.beginPath(); ctx.arc(x, y, 6, 0, 7); ctx.fill();
      ctx.fillStyle = '#ffe3a6'; ctx.beginPath(); ctx.arc(x, y, 1.7, 0, 7); ctx.fill();
    }
    ctx.restore();

    // The plane flies a little above the surface, highest halfway.
    const lift = (q) => { const [x, y] = globe(along(q)), h = 1 + 0.09 * Math.sin(Math.PI * clamp(q)); return [cx + (x - cx) * h, cy + (y - cy) * h]; };
    const inFront = (q) => geoDistance(along(q), eye) < 1.5;
    ctx.save();
    ctx.setLineDash([2, 9]); ctx.lineCap = 'round'; ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(255,253,244,.9)';
    ctx.beginPath();
    let pen = false;
    for (let i = 0; i <= 60; i++) { const q = (i / 60) * u; if (inFront(q)) { pen ? ctx.lineTo(...lift(q)) : ctx.moveTo(...lift(q)); pen = true; } else pen = false; }
    ctx.stroke();
    ctx.restore();
    const [x, y] = lift(u), [bx, by] = lift(u - 0.01), [ax, ay] = lift(u + 0.01), [gx, gy] = globe(here);
    const px = clamp(full * 0.27, 46, 84);
    planeFromAbove(ctx, gx + px * 0.12, gy + px * 0.2, [ax - bx, ay - by], 0, px * 0.8, [10, 26, 40], 0.3);
    planeFromAbove(ctx, x, y, [ax - bx, ay - by], Math.sin(t * 9) * 0.22, px, [255, 253, 246]);
  }

  // Cloud closing over the lens. cover 1 hides everything, so the view behind can change.
  drawCover(ctx, { W, H }, cover, s, calm) {
    if (cover <= 0) return;
    if (!calm) {
      const big = Math.max(W, H);
      ctx.globalAlpha = clamp(cover * 1.5);
      for (const [a, b, size, k] of this.puffs) {
        const w = big * size * (0.55 + cover * 0.5), out = 1.15 - cover * 0.45;
        ctx.drawImage(this.puff, W / 2 + a * W * 0.6 * out - w / 2, H / 2 + b * H * 0.6 * out + Math.sin(s + k * 6) * 12 - w * 0.35, w, w * 0.7);
      }
    }
    ctx.globalAlpha = calm ? cover : smooth((cover - 0.45) / 0.45);
    ctx.fillStyle = css(this.cloud);
    ctx.fillRect(0, 0, W, H);
    ctx.globalAlpha = 1;
  }
}
