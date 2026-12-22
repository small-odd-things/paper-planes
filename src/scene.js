// The view from the balcony. Drawn once per size and time of day, then
// composited each frame with drifting clouds, laundry and planes.
import { Aerial, Journey } from './journey.js';
import { ACCENTS, blend, css, dice, rgb, tone } from './paint.js';
import { clamp, climb, drawPlane, drifting, landing, mix, project, resting, smooth } from './plane.js';

const palette = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'string' ? rgb(v) : v]));
const NIGHT = palette({ top: '#0b1826', mid: '#17304a', low: '#3d5566', hill: '#1d3347', far: '#20364a', city: '#182a3c', near: '#13202f', ledge: '#4a5866', wall: '#111b27', leaf: '#1d3a38', pot: '#4b3230', cloud: '#2b465c', paper: '#dfe5ea', lit: 1, sun: 0 });
const DAWN = palette({ top: '#7ea6b4', mid: '#dccab6', low: '#f6cda0', hill: '#a9b0aa', far: '#bda596', city: '#a98676', near: '#85645a', ledge: '#dcc4aa', wall: '#59423d', leaf: '#4a6a55', pot: '#a35f45', cloud: '#fbe6d0', paper: '#fff4e6', lit: 0.4, sun: 0.35 });
const DAY = palette({ top: '#4f9fb3', mid: '#9ccfca', low: '#f1e9cb', hill: '#92b7a8', far: '#d9c6a4', city: '#d9a679', near: '#c07a55', ledge: '#f0e2c8', wall: '#7b4030', leaf: '#3f7a55', pot: '#b9603c', cloud: '#fbf8ea', paper: '#fffdf6', lit: 0, sun: 1 });
const DUSK = palette({ top: '#1f4a63', mid: '#c4705d', low: '#f5b76c', hill: '#84606a', far: '#7c5560', city: '#5f3f4e', near: '#422c3c', ledge: '#b98a6e', wall: '#2d1f29', leaf: '#33504a', pot: '#7e4236', cloud: '#e59a74', paper: '#ffe9d0', lit: 0.85, sun: 0.2 });
const CLOCK = [[0, NIGHT], [4.8, NIGHT], [6.4, DAWN], [8.5, DAY], [16.2, DAY], [18.4, DUSK], [20.2, NIGHT], [24, NIGHT]];

function colours(hour) {
  const i = CLOCK.findIndex(([h], n) => hour >= h && hour <= CLOCK[n + 1][0]);
  const [h0, a] = CLOCK[i], [h1, b] = CLOCK[i + 1], t = smooth((hour - h0) / (h1 - h0));
  return Object.fromEntries(Object.keys(a).map((k) => [k, Array.isArray(a[k]) ? blend(a[k], b[k], t) : mix(a[k], b[k], t)]));
}

export class Scene {
  constructor(canvas, { hour = null, onColours = () => {}, onTrip = () => {} } = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.fixedHour = hour;
    this.onColours = onColours;
    this.onTrip = onTrip;
    this.aerial = new Aerial();
    this.trip = null;
    this.drifters = [];
    this.flights = [];
    this.parked = false;
    this.still = matchMedia('(prefers-reduced-motion: reduce)');
    addEventListener('resize', () => this.layout());
    setInterval(() => this.layout(), 5 * 60000);
    this.layout();
    requestAnimationFrame((t) => this.#frame(t));
  }

  get hour() {
    const d = new Date();
    return this.fixedHour ?? d.getHours() + d.getMinutes() / 60;
  }

  layout() {
    const W = innerWidth, H = innerHeight, dpr = Math.min(devicePixelRatio || 1, 2);
    Object.assign(this, { W, H, dpr, u: H / 100, hy: H * 0.5, ledge: H * 0.735, lip: H * 0.8 });
    this.canvas.width = W * dpr;
    this.canvas.height = H * dpr;
    this.cam = { cx: W / 2, hy: this.hy, f: H * 0.9 };
    // Where a plane comes to rest: on the ledge, near the middle.
    const z = 3, y = this.ledge + (this.lip - this.ledge) * 0.55;
    this.rest = [0, -((y - this.hy) * z) / this.cam.f + 0.07, z];
    this.pal = colours(this.hour);
    this.aerial.setColours(this.pal);
    this.above = H * 0.7; // extra sky, for when the camera tilts up
    this.sky = this.#layer((c) => this.#paintSky(c), this.above);
    this.city = this.#layer((c) => this.#paintCity(c));
    this.front = this.#layer((c) => this.#paintBalcony(c));
    this.onColours({ wall: css(this.pal.wall), paper: css(this.pal.paper), top: css(this.pal.top) }, this);
  }

  #layer(paint, above = 0) {
    const c = document.createElement('canvas');
    c.width = this.canvas.width;
    c.height = this.canvas.height + above * this.dpr;
    const ctx = c.getContext('2d');
    ctx.scale(this.dpr, this.dpr);
    ctx.translate(0, above);
    paint(ctx);
    return c;
  }

  // ---- Planes ------------------------------------------------------------------

  setInAir(n) {
    const want = Math.min(n, 14);
    while (this.drifters.length < want) this.drifters.push(drifting(this.drifters.length + 1));
    this.drifters.length = want;
  }

  #fly(flight) {
    if (document.hidden) return Promise.resolve();
    return new Promise((done) => this.flights.push({ ...flight, start: null, done }));
  }

  // Clouds, rooftops, the Earth. onBalcony runs when the view is home again.
  #travel(kind, { from, onBalcony = () => {} }) {
    if (document.hidden) { onBalcony(); return Promise.resolve(); }
    const calm = this.still.matches;
    return new Promise((done) => {
      this.trip = { journey: new Journey(kind, calm), climb: from && !calm ? climb(this, from) : null, start: null, home: false, onBalcony, done };
      this.onTrip(kind);
    });
  }

  skip() { this.trip?.journey.skip(this.trip.now ?? 0); }

  async land() {
    await new Promise((landed) => this.#travel('arrive', { onBalcony: () => this.#fly(landing(this, this.still.matches)).then(landed) }));
    this.parked = true;
  }
  leave() { this.parked = false; return this.#travel('depart', { from: this.rest }); }
  throwPlane() { return this.#travel('depart', { from: [0, -0.62, 2.1] }); }

  // ---- Every frame -------------------------------------------------------------

  #frame(ms) {
    const { ctx, W, H, pal } = this, s = this.still.matches ? 0 : ms / 1000;
    requestAnimationFrame((t) => this.#frame(t));
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    const trip = this.trip;
    let view = null, tilt = 0;
    if (trip) {
      trip.start ??= ms;
      trip.now = (ms - trip.start) / 1000;
      const { journey } = trip, zoomOut = journey.kind === 'depart', { calm } = journey;
      view = journey.at(trip.now);
      if (view.last && !trip.home) { trip.home = true; this.onTrip(null); trip.onBalcony(); }
      if (view.over) { this.trip = null; trip.done(); view = null; }
      else if (view.stage !== 'balcony') {
        if (view.stage === 'city') this.aerial.drawCity(ctx, this, { ...view, zoomOut });
        else this.aerial.drawGlobe(ctx, this, { ...view, zoomOut, calm, route: journey.route });
        return this.aerial.drawCover(ctx, this, view.cover, s, calm);
      } else if (!calm) tilt = H * (view.last ? 0.4 * (1 - smooth(view.t)) : zoomOut ? 0.7 * smooth((view.t - 0.3) / 0.7) : 0);
    }

    ctx.translate(0, tilt);
    ctx.drawImage(this.sky, 0, -this.above, W, H + this.above);
    this.#clouds(ctx, s);
    ctx.drawImage(this.city, 0, 0, W, H);
    this.#laundry(ctx, s);
    const paper = pal.paper;
    for (const d of this.drifters) drawPlane(ctx, this.cam, d(s, clamp(W / H, 0.4, 1)), paper);

    const near = [];
    if (view && !view.last && trip.climb) {
      const p = trip.climb.at(view.t);
      p.pos[2] > 4.2 ? drawPlane(ctx, this.cam, p, paper) : near.push(p);
    }
    for (const f of [...this.flights]) {
      f.start ??= ms;
      const t = (ms - f.start) / f.duration;
      if (t >= 1) { this.flights.splice(this.flights.indexOf(f), 1); f.done(); if (this.parked) near.push(resting(this.rest)); continue; }
      const p = f.at(t);
      p.pos[2] > 4.2 ? drawPlane(ctx, this.cam, p, paper) : near.push(p);
    }
    ctx.drawImage(this.front, 0, 0, W, H);
    if (this.parked && !near.length) near.push(resting(this.rest));
    for (const p of near) {
      if (p.shadow) this.#shadow(ctx, p);
      drawPlane(ctx, this.cam, p, paper);
    }
    if (view) {
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      this.aerial.drawCover(ctx, this, view.cover, s, trip.journey.calm);
    }
  }

  #shadow(ctx, p) {
    const lift = Math.max(0, p.pos[1] - this.rest[1]);
    const [x, y] = project(this.cam, [p.pos[0], this.rest[1] - 0.07, p.pos[2]]);
    const w = (0.27 * this.cam.f) / p.pos[2];
    ctx.save();
    ctx.translate(x + w * 0.1, y);
    ctx.scale(1, 0.2);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, w * 1.15);
    g.addColorStop(0, css([20, 14, 20], 0.42 * p.shadow * (1 - clamp(lift * 3))));
    g.addColorStop(1, css([20, 14, 20], 0));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, w * 1.15, 0, 7);
    ctx.fill();
    ctx.restore();
  }

  // ---- Painting ----------------------------------------------------------------

  #paintSky(c) {
    const { W, H, pal, hy, u } = this;
    const g = c.createLinearGradient(0, 0, 0, hy + 4 * u);
    g.addColorStop(0, css(pal.top));
    g.addColorStop(0.62, css(pal.mid));
    g.addColorStop(1, css(pal.low));
    c.fillStyle = g;
    c.fillRect(0, -this.above, W, H + this.above);
    const r = dice(5), dark = clamp((pal.lit - 0.75) * 4) * (1 - clamp(pal.sun * 4));
    for (let i = 0; i < 130; i++) {
      c.fillStyle = css([240, 240, 225], dark * (0.25 + r() * 0.65));
      c.beginPath();
      c.arc(r() * W, r() ** 1.4 * hy * 0.9, 0.4 + r() * 0.9, 0, 7);
      c.fill();
    }
    // Sun by day, moon by night, each crossing the sky on its own arc.
    const h = this.hour, isSun = h > 5.6 && h < 19;
    const t = isSun ? (h - 5.6) / 13.4 : ((h - 19 + 24) % 24) / 10.6;
    const x = W * (0.12 + 0.76 * t), y = hy + 2 * u - Math.sin(Math.PI * t) * hy * 0.72;
    const disc = isSun ? blend([255, 214, 140], [255, 250, 226], pal.sun) : [236, 236, 218];
    const glow = c.createRadialGradient(x, y, 0, x, y, 30 * u);
    glow.addColorStop(0, css(disc, isSun ? 0.5 : 0.2));
    glow.addColorStop(1, css(disc, 0));
    c.fillStyle = glow;
    c.fillRect(0, -this.above, W, H + this.above);
    c.fillStyle = css(disc);
    c.beginPath();
    c.arc(x, y, (isSun ? 4.4 : 3.2) * u, 0, 7);
    c.fill();
  }

  #clouds(c, s) {
    const { W, u, pal } = this, r = dice(21);
    for (let i = 0; i < 7; i++) {
      const w = (18 + r() * 26) * u, y = (10 + r() * 30) * u, span = W + 2 * w;
      const x = ((r() * span + s * (1.2 + r() * 2)) % span) - w;
      c.fillStyle = css(pal.cloud, 0.34 + r() * 0.3);
      c.beginPath();
      // flat-bottomed, like paper cut-outs
      const lumps = 3 + Math.floor(r() * 2);
      c.moveTo(x, y);
      for (let k = 0; k < lumps; k++) {
        const lw = w / lumps, tall = lw * (0.28 + r() * 0.3) * (k === 0 || k === lumps - 1 ? 0.7 : 1.25);
        c.bezierCurveTo(x + k * lw, y - tall, x + (k + 1) * lw, y - tall, x + (k + 1) * lw, y);
      }
      c.closePath();
      c.fill();
    }
  }

  #paintCity(c) {
    const { W, H, hy, u, pal } = this;
    for (const [amp, base, k] of [[5, -3.5, 0.25], [3.5, -0.5, 0]]) {
      c.fillStyle = css(blend(tone(pal.hill, 0), pal.low, k + 0.15));
      c.beginPath();
      c.moveTo(0, H);
      for (let x = 0; x <= W + 8; x += 8) {
        const q = x / u;
        c.lineTo(x, hy + base * u - (Math.sin(q * 0.045 + amp) + 0.5 * Math.sin(q * 0.11 + amp * 2)) * amp * 0.5 * u);
      }
      c.lineTo(W, H);
      c.fill();
    }
    this.lines = [];
    const row = (seed, wide, top, vary, base, detail) => {
      const r = dice(seed);
      // Build outward from the centre so the view is alike on any screen width.
      for (const sideways of [1, -1]) {
        let x = sideways > 0 ? -wide * 0.4 * u : -wide * 0.4 * u;
        while (Math.abs(x) < W / 2 + wide * 2 * u) {
          const w = wide * (0.65 + r() * 0.8) * u, y = hy + (top - r() * vary) * u;
          const left = W / 2 + (sideways > 0 ? x : x - w);
          const col = tone(blend(base, ACCENTS[Math.floor(r() * ACCENTS.length)], (0.1 + r() * 0.4) * (0.25 + pal.sun * 0.75)), r() * 0.12 - 0.06);
          this.#building(c, r, left, y, w, col, detail);
          x += sideways * w * (detail === 2 ? 1.02 : 0.96);
        }
      }
    };
    row(3, 4.2, 1.5, 5.5, blend(pal.far, pal.low, 0.35), 0);
    this.#haze(c, 0.28);
    row(11, 9, 7, 7.5, pal.city, 1);
    this.#haze(c, 0.14);
    row(29, 21, 17.5, 6, pal.near, 2);
  }

  #haze(c, a) {
    const g = c.createLinearGradient(0, this.hy - 8 * this.u, 0, this.hy + 16 * this.u);
    g.addColorStop(0, css(this.pal.low, 0));
    g.addColorStop(0.6, css(this.pal.low, a));
    g.addColorStop(1, css(this.pal.low, a * 0.6));
    c.fillStyle = g;
    c.fillRect(0, this.hy - 8 * this.u, this.W, 26 * this.u);
  }

  #building(c, r, x, y, w, col, detail) {
    const { H, u, pal } = this, box = (bx, by, bw, bh, k = col) => { c.fillStyle = css(k); c.fillRect(bx, by, bw, bh); };
    const roof = [0.35, 0.9, 2.6][detail] * u, shadow = tone(col, -0.2);
    if (detail && r() > 0.35) { // stair room and water tank
      const sw = w * (0.2 + r() * 0.12), sh = (detail === 2 ? 5 : 2) * u, sx = x + w * (0.08 + r() * 0.5);
      box(sx, y - sh, sw, sh + roof * 0.4, tone(col, -0.07));
      box(sx - 0.2 * u, y - sh - 0.35 * u, sw + 0.4 * u, 0.5 * u, tone(col, 0.14));
      if (detail === 2) box(sx + sw * 0.32, y - sh * 0.66, sw * 0.32, sh * 0.66 + roof * 0.2, shadow);
      if (r() > 0.4) {
        const tw = (detail === 2 ? 3.2 : 1.4) * u, th = tw * 0.85, tx = sx + sw * 0.3, ty = y - sh - 0.35 * u;
        c.fillStyle = css(tone(blend(pal.city, pal.hill, 0.6), -0.45));
        c.beginPath();
        c.roundRect(tx, ty - th, tw, th, [tw * 0.3, tw * 0.3, 0, 0]);
        c.fill();
      }
    } else if (detail && r() > 0.4) {
      c.strokeStyle = css(shadow);
      c.lineWidth = Math.max(1, 0.14 * u);
      const ax = x + w * (0.2 + r() * 0.6), ah = (detail === 2 ? 7 : 3.5) * u;
      c.beginPath();
      c.moveTo(ax, y); c.lineTo(ax, y - ah);
      for (const k of [0.95, 0.8, 0.65]) { c.moveTo(ax - ah * 0.16 * k, y - ah * k); c.lineTo(ax + ah * 0.16 * k, y - ah * k); }
      c.stroke();
    }
    box(x, y, w, H - y);
    box(x, y, w, roof, tone(col, 0.2));              // terrace floor
    box(x, y + roof, w, 0.45 * u * (detail + 1) * 0.6, tone(col, 0.32)); // parapet edge
    box(x + w * 0.93, y + roof, w * 0.07, H - y, shadow);
    if (detail === 2 && w > 17 * u && r() > 0.25) {
      this.lines.push({ x: x + w * 0.1, y: y - 4.2 * u, w: w * 0.8, base: y + 0.6 * u, seed: Math.floor(r() * 999) });
    }
    if (!detail) return;
    const cell = (detail === 2 ? 5 : 2.4) * u, ww = cell * 0.44, wh = cell * 0.56;
    const cols = Math.floor((w * 0.9) / cell), pad = (w * 0.93 - cols * cell) / 2;
    for (let j = 0; j < 7; j++) for (let i = 0; i < cols; i++) {
      const wx = x + pad + i * cell + (cell - ww) / 2, wy = y + roof + cell * 0.55 + j * cell * 1.15, on = r() < pal.lit * 0.55, warm = r();
      box(wx, wy, ww, wh, on ? blend([255, 196, 105], [255, 231, 172], warm) : tone(col, -0.38));
      box(wx - ww * 0.12, wy + wh, ww * 1.24, 0.22 * u * detail * 0.7, tone(col, 0.25));
    }
  }

  #laundry(c, s) {
    const { u, pal } = this;
    for (const l of this.lines) {
      const r = dice(l.seed), sag = 0.9 * u;
      c.strokeStyle = css(tone(pal.near, -0.4), 0.9);
      c.lineWidth = Math.max(1, 0.16 * u);
      c.beginPath();
      c.moveTo(l.x, l.base); c.lineTo(l.x, l.y);
      c.quadraticCurveTo(l.x + l.w / 2, l.y + sag * 2, l.x + l.w, l.y);
      c.lineTo(l.x + l.w, l.base);
      c.stroke();
      for (let q = 0.08; q < 0.86;) {
        const w = (1.6 + r() * 1.6) * u, h = (1.9 + r() * 1.5) * u, x = l.x + l.w * q, y = l.y + sag * 4 * q * (1 - q);
        const sway = Math.sin(s * 1.3 + l.seed + q * 5) * 0.3 * u;
        c.fillStyle = css(tone(blend(ACCENTS[Math.floor(r() * 6)], pal.near, 0.55 - pal.sun * 0.45), 0.05));
        c.beginPath();
        c.moveTo(x, y); c.lineTo(x + w, y + 0.1 * u); c.lineTo(x + w + sway, y + h); c.lineTo(x + sway * 0.8, y + h);
        c.fill();
        q += (w + 0.7 * u + r() * u) / l.w;
      }
    }
  }

  #paintBalcony(c) {
    const { W, H, u, pal, ledge, lip } = this;
    c.fillStyle = css(pal.ledge);
    c.fillRect(0, ledge, W, lip - ledge);
    const g = c.createLinearGradient(0, ledge, 0, lip);
    g.addColorStop(0, css(tone(pal.ledge, -0.12), 0.9));
    g.addColorStop(0.35, css(pal.ledge, 0));
    c.fillStyle = g;
    c.fillRect(0, ledge, W, lip - ledge);
    c.fillStyle = css(tone(pal.ledge, 0.3));
    c.fillRect(0, lip - 0.5 * u, W, 0.5 * u);
    c.fillStyle = css(tone(pal.ledge, -0.28));
    c.fillRect(0, lip - 1, W, 1.3 * u + 3);
    c.fillStyle = css(pal.wall);
    c.fillRect(0, lip + 1.3 * u, W, H);
    const s = c.createLinearGradient(0, lip, 0, lip + 6 * u);
    s.addColorStop(0, css([8, 6, 12], 0.38));
    s.addColorStop(1, css([8, 6, 12], 0));
    c.fillStyle = s;
    c.fillRect(0, lip + 1.3 * u, W, 6 * u);

    const room = clamp(W / (100 * u), 0.42, 1.2), k = clamp(room * 1.25, 0.62, 1);
    const y = ledge + (lip - ledge) * 0.5;
    this.#pot(c, W * 0.5 - Math.min(W * 0.4, 62 * u), y, 9 * k, 24 * k, 13, 0.95, 3, 0);
    this.#pot(c, W * 0.5 + Math.min(W * 0.41, 60 * u), y, 8 * k, 13 * k, 17, 1.25, 8, 0.6);
    if (W > 95 * u) {
      this.#pot(c, W * 0.5 - Math.min(W * 0.4, 62 * u) + 12 * u, y + 0.9 * u, 6, 9, 12, 1.2, 14, 0.25);
      this.#cat(c, W * 0.5 + Math.min(W * 0.41, 60 * u) - 19 * u, y + 0.6 * u);
    }
  }

  #pot(c, x, y, wide, tall, leaves, fan, seed, flowers) {
    const { u, pal } = this, r = dice(seed), w = wide * u, h = w * 0.82, top = y - h;
    c.fillStyle = css([20, 14, 20], 0.2);
    c.beginPath(); c.ellipse(x + w * 0.12, y, w * 0.52, w * 0.09, 0, 0, 7); c.fill();
    const blooms = [];
    for (let i = 0; i < leaves; i++) {
      const a = ((i * 7) % leaves / (leaves - 1) - 0.5) * 2 * fan + (r() - 0.5) * 0.2, len = tall * u * (0.7 + r() * 0.35) * (1 - Math.abs(a) * 0.14);
      const ex = x + Math.sin(a) * len, ey = top - Math.cos(a) * len + Math.abs(a) * len * 0.22;
      const mx = x + Math.sin(a) * len * 0.42, my = top - len * 0.6, fat = len * 0.085 + 0.4 * u;
      c.fillStyle = css(tone(pal.leaf, r() * 0.24 - 0.14));
      c.beginPath();
      c.moveTo(x + a * w * 0.12, top + u);
      c.quadraticCurveTo(mx - fat, my - fat * 0.4, ex, ey);
      c.quadraticCurveTo(mx + fat, my + fat * 1.4, x + a * w * 0.12, top + u);
      c.fill();
      if (r() < flowers) blooms.push([ex, ey, 0.75 + r() * 0.5]);
    }
    for (const [bx, by, s] of blooms) for (let p = 0; p < 5; p++) {
      c.fillStyle = css(blend(rgb(p % 2 ? '#d8486b' : '#e9627f'), pal.wall, 0.45 - pal.sun * 0.4));
      c.beginPath(); c.arc(bx + Math.cos(p * 1.257) * 0.7 * u * s, by + Math.sin(p * 1.257) * 0.7 * u * s, 0.72 * u * s, 0, 7); c.fill();
    }
    c.fillStyle = css(pal.pot);
    c.beginPath(); c.moveTo(x - w * 0.42, top); c.lineTo(x + w * 0.42, top); c.lineTo(x + w * 0.3, y); c.lineTo(x - w * 0.3, y); c.fill();
    c.fillStyle = css(tone(pal.pot, -0.18));
    c.beginPath(); c.moveTo(x + w * 0.12, top); c.lineTo(x + w * 0.42, top); c.lineTo(x + w * 0.3, y); c.lineTo(x + w * 0.1, y); c.fill();
    c.fillStyle = css(tone(pal.pot, 0.13));
    c.fillRect(x - w * 0.47, top - w * 0.05, w * 0.94, w * 0.17);
  }

  // Asleep. It has seen planes before.
  #cat(c, x, y) {
    const { u, pal } = this, fur = tone(blend(pal.wall, [70, 62, 66], 0.55), -0.15);
    c.fillStyle = css([20, 14, 20], 0.2);
    c.beginPath(); c.ellipse(x + 0.6 * u, y, 7.6 * u, 0.9 * u, 0, 0, 7); c.fill();
    c.fillStyle = c.strokeStyle = css(fur);
    c.beginPath();
    c.moveTo(x - 6 * u, y);
    c.bezierCurveTo(x - 6.6 * u, y - 4 * u, x - 2 * u, y - 5.8 * u, x + 1.5 * u, y - 5.2 * u);
    c.bezierCurveTo(x + 6 * u, y - 4.6 * u, x + 7.6 * u, y - 1.6 * u, x + 6.4 * u, y);
    c.fill();
    c.beginPath(); c.ellipse(x - 4.8 * u, y - 2.2 * u, 2.7 * u, 2.2 * u, 0, 0, 7); c.fill();
    c.beginPath();
    c.moveTo(x - 7.2 * u, y - 2.8 * u); c.lineTo(x - 6.8 * u, y - 5.3 * u); c.lineTo(x - 5.1 * u, y - 4.1 * u);
    c.lineTo(x - 4.4 * u, y - 4.2 * u); c.lineTo(x - 2.9 * u, y - 5.3 * u); c.lineTo(x - 2.5 * u, y - 2.8 * u);
    c.fill();
    c.lineWidth = 1.5 * u; c.lineCap = 'round';
    c.beginPath(); c.moveTo(x + 5.6 * u, y - 0.8 * u); c.quadraticCurveTo(x + 2 * u, y + 0.7 * u, x - 1.5 * u, y - 0.5 * u); c.stroke();
    c.strokeStyle = css(tone(fur, 0.45)); c.lineWidth = Math.max(1, 0.22 * u);
    for (const e of [-6, -3.9]) { c.beginPath(); c.arc(x + e * u, y - 2.6 * u, 0.55 * u, 0.3, 2.84); c.stroke(); }
  }
}
