// A small Nostr client: talks to several public relays at once, reconnects,
// removes duplicates and checks signatures.
import { verifyEvent } from 'nostr-tools/pure';

export const PUBLIC_RELAYS = [
  'wss://relay.damus.io',
  'wss://nos.lol',
  'wss://relay.primal.net',
  'wss://offchain.pub',
  'wss://nostr.mom',
];

export class Network {
  constructor(urls, { accept, onStatus = () => {} }) {
    this.accept = accept;
    this.onStatus = onStatus;
    this.subs = new Map();
    this.known = new Map(); // id -> the event whose signature was checked
    this.queue = [];
    this.nextId = 1;
    this.relays = urls.map((url) => ({ url, ws: null, open: false, wait: 1000, oks: new Map() }));
    this.relays.forEach((r) => this.#connect(r));
    globalThis.addEventListener?.('online', () => this.relays.forEach((r) => {
      if (!r.ws) { clearTimeout(r.timer); this.#connect(r); }
    }));
  }

  get online() { return this.relays.filter((r) => r.open).length; }

  #connect(relay) {
    let ws;
    try { ws = new WebSocket(relay.url); } catch { return this.#retry(relay); }
    relay.ws = ws;
    ws.onopen = () => {
      relay.open = true;
      relay.wait = 1000;
      for (const [id, sub] of this.subs) this.#request(relay, id, sub);
      this.onStatus(this.online);
    };
    ws.onmessage = (m) => this.#receive(relay, m.data);
    ws.onclose = () => {
      const was = relay.open;
      relay.open = false;
      relay.ws = null;
      for (const done of relay.oks.values()) done(false);
      relay.oks.clear();
      for (const [id, sub] of this.subs) this.#finish(relay, id, sub);
      if (was) this.onStatus(this.online);
      this.#retry(relay);
    };
  }

  #retry(relay) {
    relay.timer = setTimeout(() => this.#connect(relay), relay.wait * (0.7 + Math.random() * 0.6));
    relay.wait = Math.min(relay.wait * 2, 60000);
  }

  #request(relay, id, sub) {
    sub.waiting.add(relay);
    relay.ws.send(JSON.stringify(['REQ', id, sub.filter]));
  }

  #finish(relay, id, sub) {
    if (sub.waiting.delete(relay)) this.#push(() => { if (!sub.waiting.size) sub.done?.(); });
  }

  #receive(relay, data) {
    let msg;
    try { msg = JSON.parse(data); } catch { return; }
    if (!Array.isArray(msg)) return;
    const [type, id, value] = msg;
    if (type === 'EVENT') {
      const sub = this.subs.get(id);
      if (sub) this.#push(() => this.#deliver(value, sub));
    } else if (type === 'EOSE' || type === 'CLOSED') {
      const sub = this.subs.get(id);
      if (sub) this.#finish(relay, id, sub);
    } else if (type === 'OK') {
      relay.oks.get(id)?.(value === true);
      relay.oks.delete(id);
    }
  }

  // Signature checks are slow, so work through arrivals in short slices.
  #push(job) {
    this.queue.push(job);
    if (this.queue.length === 1) setTimeout(() => this.#drain());
  }

  #drain() {
    const start = performance.now();
    while (this.queue.length && performance.now() - start < 8) {
      try { this.queue[0](); } catch (e) { console.error(e); }
      this.queue.shift();
    }
    if (this.queue.length) setTimeout(() => this.#drain());
  }

  #deliver(ev, sub) {
    if (!this.accept(ev)) return;
    if (!this.known.has(ev.id)) {
      if (!verifyEvent(ev)) return;
      this.known.set(ev.id, ev);
    }
    // Always use the checked copy: a relay could resend a good id with other words.
    ev = this.known.get(ev.id);
    // Keyed on id + sub, so each subscriber hears about an event once.
    if (sub.heard.has(ev.id)) return;
    sub.heard.add(ev.id);
    sub.onEvent(ev);
  }

  subscribe(filter, onEvent, done) {
    const id = `pp${this.nextId++}`;
    const sub = { filter, onEvent, waiting: new Set(), heard: new Set(), done };
    this.subs.set(id, sub);
    for (const r of this.relays) if (r.open) this.#request(r, id, sub);
    return () => {
      this.subs.delete(id);
      for (const r of this.relays) if (r.open) r.ws.send(JSON.stringify(['CLOSE', id]));
    };
  }

  query(filter, ms = 2500) {
    return new Promise((resolve) => {
      const found = [];
      let timer;
      const finish = () => { clearTimeout(timer); stop(); resolve(found); };
      const stop = this.subscribe(filter, (ev) => found.push(ev), () => finish());
      timer = setTimeout(finish, this.online ? ms : 0);
    });
  }

  // True as soon as one relay has stored the event.
  publish(ev, ms = 8000) {
    const open = this.relays.filter((r) => r.open);
    if (!open.length) return Promise.resolve(false);
    return new Promise((resolve) => {
      let left = open.length;
      const timer = setTimeout(() => resolve(false), ms);
      for (const r of open) {
        r.oks.set(ev.id, (ok) => {
          left--;
          if (ok || !left) { clearTimeout(timer); resolve(ok); }
        });
        r.ws.send(JSON.stringify(['EVENT', ev]));
      }
    });
  }
}
