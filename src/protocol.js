// The rules of the sky, as Nostr events. No network or browser code in here.
import { finalizeEvent, getPublicKey } from 'nostr-tools/pure';
import * as nip44 from 'nostr-tools/nip44';
import { sha256 } from '@noble/hashes/sha2.js';
import { check, sanitize } from './filter.js';

export const TOPIC = 'paper-planes-v1';
export const PLANE = 4781;    // public message, in the air until someone opens it
export const LANDING = 4782;  // "I opened this plane"
export const LETTER = 4783;   // encrypted reply between two people

const DAY = 86400;
export const PLANE_LIFE = 7 * DAY;
export const LETTER_LIFE = 30 * DAY;

// Proof of work: a few seconds of computing for one person, but it adds up for
// anyone trying to fill the sky with junk or mark every plane as opened.
export const WORK = { [PLANE]: 16, [LANDING]: 16, [LETTER]: 14 };

// Openings by one key that count within a plane's lifetime. Beyond this it's a bot.
export const MAX_OPENED = 100;

export const now = () => Math.floor(Date.now() / 1000);
export const tag = (ev, name) => ev.tags.find((t) => t[0] === name)?.[1];

export function zeroBits(bytes) {
  let n = 0;
  for (const b of bytes) {
    if (b === 0) { n += 8; continue; }
    return n + Math.clz32(b) - 24;
  }
  return n;
}

const fromHex = (hex) => Uint8Array.from(hex.match(/../g) ?? [], (h) => parseInt(h, 16));
export const hasWork = (ev) => zeroBits(fromHex(ev.id)) >= WORK[ev.kind];

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

// While pace.gentle is true, most of each frame is left free for animation. It can
// be switched off midway, when the result is needed at once.
async function mine(sk, kind, content, tags, pace = {}) {
  const pubkey = getPublicKey(sk);
  const created_at = now();
  const bits = WORK[kind];
  const enc = new TextEncoder();
  const mark = '@@nonce@@';
  const build = (nonce) => [...tags, ['nonce', nonce, String(bits)]];
  const json = JSON.stringify([0, pubkey, created_at, kind, build(mark), content]);
  const at = json.indexOf(mark);
  const head = json.slice(0, at), tail = json.slice(at + mark.length);
  let slice = Date.now();
  for (let n = 0; ; n++) {
    if (zeroBits(sha256(enc.encode(head + n + tail))) >= bits) {
      return finalizeEvent({ kind, created_at, tags: build(String(n)), content }, sk);
    }
    if (n % 64 === 0 && Date.now() - slice > (pace.gentle ? 3 : 10)) { await pause(pace.gentle ? 12 : 0); slice = Date.now(); }
  }
}

const expires = (life) => ['expiration', String(now() + life)];

export const makePlane = (sk, text) =>
  mine(sk, PLANE, sanitize(text), [['t', TOPIC], expires(PLANE_LIFE)]);

export const makeLanding = (sk, plane, pace) =>
  mine(sk, LANDING, 'opened', [['t', TOPIC], ['e', plane.id], ['p', plane.pubkey], expires(PLANE_LIFE)], pace);

export function makeLetter(sk, to, planeId, text) {
  const key = nip44.getConversationKey(sk, to);
  const body = nip44.encrypt(JSON.stringify({ plane: planeId, text: sanitize(text) }), key);
  return mine(sk, LETTER, body, [['p', to], expires(LETTER_LIFE)]);
}

export function openLetter(sk, ev) {
  try {
    const body = JSON.parse(nip44.decrypt(ev.content, nip44.getConversationKey(sk, ev.pubkey)));
    if (typeof body.plane !== 'string' || typeof body.text !== 'string') return null;
    return { plane: body.plane, text: sanitize(body.text) };
  } catch { return null; }
}

const LIFE = { [PLANE]: PLANE_LIFE, [LANDING]: PLANE_LIFE, [LETTER]: LETTER_LIFE };

// Cheap checks, run before the costly signature check.
export function plausible(ev) {
  if (!ev || !LIFE[ev.kind] || !Array.isArray(ev.tags) || typeof ev.content !== 'string') return false;
  if (!/^[0-9a-f]{64}$/.test(ev.id) || !/^[0-9a-f]{64}$/.test(ev.pubkey)) return false;
  if (ev.content.length > 8000 || !Number.isInteger(ev.created_at)) return false;
  const age = now() - ev.created_at;
  return age > -600 && age < LIFE[ev.kind] && hasWork(ev);
}

// One plane, one reader: once somebody opens it, it never flies again.
// landings: Map of pubkey -> landing event.
export const isHeld = (landings) => !!landings?.size;

const squash = (t) => t.toLowerCase().replace(/[^\p{L}\p{N}\p{S}]+/gu, '');

// Pick a random *author* first, then one of their planes, so a flood of planes
// from one person is no likelier to land than a single plane from another.
export function pickPlane({ planes, landings, me, seen, blocked, random = Math.random }) {
  const byAuthor = new Map(), texts = new Set();
  for (const p of planes.values()) {
    if (p.pubkey === me || seen[p.id] || blocked.includes(p.pubkey)) continue;
    if (now() - p.created_at > PLANE_LIFE || isHeld(landings.get(p.id))) continue;
    if (!check(p.content, 'plane').ok) continue;
    const key = squash(p.content);
    if (texts.has(key)) continue;
    texts.add(key);
    byAuthor.set(p.pubkey, [...(byAuthor.get(p.pubkey) ?? []), p]);
  }
  const pick = (a) => a[Math.floor(random() * a.length)];
  const group = pick([...byAuthor.values()]);
  return group ? pick(group) : null;
}

// ---- Conversations -----------------------------------------------------------
// A thread is { plane, peer, planeText, mine, messages: [{ id, from, text, at }] }.
// `mine` means I threw the plane. Whoever answers a plane gets one letter; the
// conversation only opens once the thrower writes back. An opened plane that
// hasn't been answered is a thread with no messages, and nobody can write into it.

const count = (thread, from) => thread.messages.filter((m) => m.from === from).length;
export const canWrite = (thread) => thread.mine || count(thread, 'me') === 0 || count(thread, 'them') > 0;
// A plane has one reader, or a couple if they opened it at the same moment. More
// answers than that are bots.
export const MAX_ANSWERS = 3;
export const accepts = (thread) => count(thread, 'me') > 0 || (thread.mine && count(thread, 'them') === 0);
