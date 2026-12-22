// Everything the site remembers lives in this browser and nowhere else.
import { generateSecretKey, getPublicKey } from 'nostr-tools/pure';

const KEY = 'paper-planes';
const hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
const bytes = (h) => Uint8Array.from(h.match(/../g), (x) => parseInt(x, 16));

const fresh = () => ({ sk: hex(generateSecretKey()), started: false, welcomed: false, seen: {}, blocked: [], sent: [], threads: {} });

function read() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY));
    if (/^[0-9a-f]{64}$/.test(saved?.sk)) return { ...fresh(), ...saved };
  } catch { /* storage blocked or damaged: start over */ }
  return fresh();
}

export const state = read();
export const sk = bytes(state.sk);
export const me = getPublicKey(sk);

export function save() {
  const old = Math.floor(Date.now() / 1000) - 40 * 86400;
  for (const id in state.seen) if (state.seen[id] < old) delete state.seen[id];
  try { localStorage.setItem(KEY, JSON.stringify(state)); return true; } catch { return false; }
}

// Another tab changed something: take its version, but keep the same objects.
globalThis.addEventListener?.('storage', (e) => {
  if (e.key !== KEY) return;
  // A different key means this tab would be writing as somebody else.
  if (!e.newValue || read().sk !== state.sk) return location.reload();
  Object.assign(state, read());
});

export function erase() {
  try { localStorage.removeItem(KEY); } catch { /* nothing stored */ }
  location.reload();
}

save();
