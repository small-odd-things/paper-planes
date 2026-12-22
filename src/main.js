import { check, sanitize, length, MAX_CHARS, WHY } from './filter.js';
import { Network, PUBLIC_RELAYS } from './net.js';
import * as sky from './protocol.js';
import { Scene } from './scene.js';
import { state, save, erase, sk, me } from './store.js';

const $ = (id) => document.getElementById(id);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const make = (tagName, className, text) => {
  const el = document.createElement(tagName);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
};

const params = new URLSearchParams(location.search);
const isLocal = ['localhost', '127.0.0.1'].includes(location.hostname);
const relays = isLocal && params.get('relay') ? params.get('relay').split(',') : PUBLIC_RELAYS;
const hour = params.has('hour') ? Math.min(24, Math.max(0, Number(params.get('hour')) || 0)) : null;

// ---- The scene ---------------------------------------------------------------

const tripText = {};
const scene = new Scene($('scene'), {
  hour,
  onColours: ({ wall }, s) => {
    document.documentElement.style.setProperty('--wall', wall);
    $('landed').style.left = `${s.W / 2}px`;
    $('landed').style.top = `${s.ledge - 14}px`;
  },
  // The buttons step aside while the view is up in the air.
  onTrip: (kind) => {
    document.body.classList.toggle('away', !!kind);
    $('trip').hidden = !kind;
    if (kind) $('trip').firstElementChild.textContent = tripText[kind];
  },
});

let toastTimer;
function toast(text) {
  $('toast').textContent = text;
  $('toast').classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.remove('on'), 5000);
}

// ---- What we know about the sky -----------------------------------------------

const planes = new Map();    // id -> plane event
const landings = new Map();  // plane id -> Map(pubkey -> landing)
const opened = new Map();    // pubkey -> Set of plane ids they opened
let slow = false;
let launching = null;        // my plane, until its throw has played out

const net = new Network(relays, { accept: sky.plausible, onStatus: () => showSky() });

let skyTimer;
function showSky() {
  clearTimeout(skyTimer);
  skyTimer = setTimeout(() => {
    const flying = [...planes.values()].filter((p) => p.id !== launching && !sky.isHeld(landings.get(p.id)) && !state.blocked.includes(p.pubkey)
      && sky.now() - p.created_at < sky.PLANE_LIFE && check(p.content).ok).length;
    scene.setInAir(flying);
    $('sky').textContent = !net.online ? (slow ? 'Can’t reach the network. Trying again…' : 'Looking at the sky…')
      : flying === 0 ? 'The sky is empty. Throw the first plane.'
        : flying === 1 ? '1 plane in the air' : `${flying} planes in the air`;
  }, 150);
}

function onPlane(ev) {
  if (sky.tag(ev, 't') !== sky.TOPIC) return;
  planes.set(ev.id, ev);
  showSky();
}

function onLanding(ev) {
  const id = sky.tag(ev, 'e');
  if (!id || ev.pubkey === (planes.get(id)?.pubkey ?? null)) return;
  const theirs = opened.get(ev.pubkey) ?? new Set();
  if (!theirs.has(id) && theirs.size >= sky.MAX_OPENED) return;
  opened.set(ev.pubkey, theirs.add(id));
  if (!landings.has(id)) landings.set(id, new Map());
  landings.get(id).set(ev.pubkey, ev);
  const mine = state.sent.find((s) => s.id === id);
  if (mine && ev.pubkey !== me && !mine.landed) {
    mine.landed = true;
    save();
    toast('Your plane landed. Someone is reading it.');
    refreshLetters();
  }
  showSky();
}

// ---- Letters -------------------------------------------------------------------

const keyOf = (plane, peer) => `${plane}:${peer}`;
const waiting = [];          // thread keys whose letters are still to fly in
let openThread = null;

function onLetter(ev) {
  if (state.seen[ev.id] || ev.pubkey === me || state.blocked.includes(ev.pubkey)) return;
  const letter = sky.openLetter(sk, ev);
  state.seen[ev.id] = ev.created_at;
  if (!letter) return void save();

  const key = keyOf(letter.plane, ev.pubkey);
  let thread = state.threads[key];
  if (!thread) {
    const sent = state.sent.find((s) => s.id === letter.plane);
    if (!sent) return void save(); // not an answer to anything I threw
    if (Object.values(state.threads).filter((t) => t.plane === sent.id).length >= sky.MAX_ANSWERS) return void save();
    thread = { plane: sent.id, peer: ev.pubkey, planeText: sent.text, mine: true, unread: 0, messages: [] };
  }
  if (!sky.accepts(thread)) return void save();

  const verdict = check(letter.text, 'reply');
  const fine = verdict.ok || verdict.reason === 'care';
  if (!fine && !thread.messages.some((m) => m.from === 'them')) return void save(); // first words were abuse: drop
  thread.messages.push({ id: ev.id, from: 'them', at: ev.created_at, text: fine ? letter.text : '', hidden: !fine });
  thread.messages.sort((a, b) => a.at - b.at);
  state.threads[key] = thread;
  if (openThread === key && $('letters').open) showThread(key);
  else {
    thread.unread++;
    if (!waiting.includes(key)) waiting.push(key);
    schedule(1500);
  }
  save();
  refreshLetters();
}

async function sendLetter(thread, text) {
  const ev = await sky.makeLetter(sk, thread.peer, thread.plane, text);
  if (!await net.publish(ev)) return false;
  thread.messages.push({ id: ev.id, from: 'me', at: ev.created_at, text: sanitize(text) });
  state.threads[keyOf(thread.plane, thread.peer)] = thread;
  save();
  return true;
}

function block(pubkey) {
  state.blocked.push(pubkey);
  for (const [k, t] of Object.entries(state.threads)) if (t.peer === pubkey) delete state.threads[k];
  save();
  refreshLetters();
  showSky();
  toast('Blocked. Their planes won’t land here again.');
}

function ago(at) {
  const s = sky.now() - at;
  if (s < 3600) return s < 120 ? 'just now' : `${Math.floor(s / 60)} minutes ago`;
  const [n, unit] = s < 86400 ? [Math.floor(s / 3600), 'hour'] : [Math.floor(s / 86400), 'day'];
  return `${n} ${unit}${n > 1 ? 's' : ''} ago`;
}

const latest = (t) => t.messages.at(-1) ?? { from: 'them', text: t.planeText, at: t.at };

function refreshLetters() {
  const threads = Object.entries(state.threads).sort(([, a], [, b]) => latest(b).at - latest(a).at);
  const unread = threads.reduce((n, [, t]) => n + t.unread, 0);
  $('badge').hidden = !unread;
  $('badge').textContent = unread;

  $('threads').replaceChildren(...(threads.length ? threads.map(([key, t]) => {
    const last = latest(t), b = make('button', t.unread ? 'item new' : 'item');
    b.append(make('b', '', last.hidden ? 'Hidden by the filter' : last.text),
      make('span', '', t.unread ? 'New letter' : !t.messages.length ? 'Waiting for your reply' : `${last.from === 'me' ? 'You wrote' : 'They wrote'} ${ago(last.at)}`));
    b.onclick = () => showThread(key);
    return b;
  }) : [make('p', 'small', 'No letters yet. Planes you open are kept here.')]));

  $('sent').replaceChildren(...(state.sent.length ? state.sent.toReversed().slice(0, 30).map((s) => {
    const d = make('div', 'item');
    const answered = threads.some(([, t]) => t.plane === s.id);
    d.append(make('b', '', s.text), make('span', '', answered ? 'Someone wrote back' : s.landed ? 'Landed on a balcony'
      : sky.now() - s.at > sky.PLANE_LIFE ? 'Drifted away unread' : 'Still in the air'));
    return d;
  }) : [make('p', 'small', 'None so far.')]));
}

function showThread(key) {
  const t = state.threads[key];
  if (!t) return showList();
  openThread = key;
  t.unread = 0;
  if (waiting.includes(key)) waiting.splice(waiting.indexOf(key), 1);
  save();
  refreshLetters();
  $('list').hidden = true;
  $('thread').hidden = false;
  const first = { from: t.mine ? 'me' : 'them', text: t.planeText };
  $('messages').replaceChildren(...[first, ...t.messages].map((m) => {
    const d = make('div', m.from), p = make('p', m.hidden ? 'gone' : 'hand', m.hidden ? 'The filter hid this letter.' : m.text);
    p.dir = 'auto';
    d.append(p);
    return d;
  }));
  const can = sky.canWrite(t);
  $('thread-form').hidden = !can;
  $('thread-wait').textContent = can ? '' : 'Your reply is on its way. If they answer, you can keep writing to each other.';
  if (!$('letters').open) $('letters').showModal();
  $('letters').scrollTop = $('letters').scrollHeight;
}

function showList() {
  openThread = null;
  $('thread').hidden = true;
  $('list').hidden = false;
  refreshLetters();
}

// ---- Arrivals --------------------------------------------------------------------

const WELCOME = 'Hello, and welcome to your balcony. 🌿\nIt’s good that you’re here. Whenever you’re ready, write something you wish someone had told you today, and send it out.';
let visit = null;            // what is on the ledge now
let timer;

function schedule(ms) {
  if (visit) return;
  clearTimeout(timer);
  timer = setTimeout(arrive, ms);
}
const later = () => schedule(waiting.length ? 1500 : 20000 + Math.random() * 25000);

async function arrive() {
  if (visit || !state.started) return;
  if (document.querySelector('dialog[open]') || document.hidden) return schedule(2500);

  let next = null;
  if (waiting.length) next = { kind: 'letter', key: waiting.shift() };
  else if (!state.welcomed) next = { kind: 'welcome' };
  else {
    const ev = sky.pickPlane({ planes, landings, me, seen: state.seen, blocked: state.blocked });
    if (!ev) return schedule(6000);
    visit = { kind: 'checking' };
    (await net.query({ kinds: [sky.LANDING], '#e': [ev.id] })).forEach(onLanding);
    visit = null;
    if (sky.isHeld(landings.get(ev.id))) return schedule(500);
    // Prepared during the flight, so it can be announced the moment it's opened.
    const pace = { gentle: true };
    next = { kind: 'plane', ev, pace, landing: sky.makeLanding(sk, ev, pace) };
  }
  if (next.kind === 'letter' && !state.threads[next.key]?.unread) return schedule(500);
  visit = next;
  tripText.arrive = next.kind === 'letter' ? 'A reply is on its way to you' : 'A plane is on its way to you';
  await scene.land();
  $('landed').firstElementChild.textContent = next.kind === 'letter' ? 'A letter came back. Open it' : 'A plane landed. Open it';
  $('landed').hidden = false;
}

function clearLedge() {
  scene.parked = false;
  $('landed').hidden = true;
  visit = null;
  later();
}

$('landed').onclick = async () => {
  if (visit.kind === 'plane' && sky.isHeld(landings.get(visit.ev.id))) {
    clearLedge();
    schedule(3000);
    return toast('Someone else picked this one up first. Another may be along soon.');
  }
  if (visit.kind === 'letter') {
    const { key } = visit;
    clearLedge();
    return showThread(key);
  }
  const welcome = visit.kind === 'welcome';
  $('read-title').textContent = welcome ? 'This one came with the balcony' : 'From a stranger';
  $('read-text').textContent = welcome ? WELCOME : sanitize(visit.ev.content);
  $('reply-open').hidden = $('read-block').hidden = welcome;
  $('later').textContent = welcome ? 'Put it away' : 'Reply later';
  $('reply').hidden = true;
  $('reply').querySelector('textarea').value = $('reply').querySelector('.note').textContent = '';
  $('read-actions').hidden = false;
  disarm($('read-block'));
  $('read').showModal();
  $('read-text').focus();
  if (welcome) { state.welcomed = true; save(); return; }
  // Kept from the moment it's opened, so closing the page doesn't lose it.
  const { ev, landing, pace } = visit;
  pace.gentle = false;
  state.seen[ev.id] = sky.now();
  state.threads[keyOf(ev.id, ev.pubkey)] = { plane: ev.id, peer: ev.pubkey, planeText: sanitize(ev.content), mine: false, unread: 0, at: sky.now(), messages: [] };
  save();
  refreshLetters();
  net.publish(await landing);
};

// Closing without answering keeps the plane in Letters.
let leaving = false;
$('later').onclick = () => $('read').close();
$('read').onclose = () => {
  if (!visit || leaving) return;
  if (visit.kind === 'plane') toast('It’s in your Letters whenever you want to answer.');
  clearLedge();
};

$('reply-open').onclick = () => {
  $('read-actions').hidden = true;
  $('reply').hidden = false;
  $('reply').querySelector('textarea').focus();
};
$('reply-cancel').onclick = () => { $('reply').hidden = true; $('read-actions').hidden = false; };

// ---- Writing -----------------------------------------------------------------------

// Folds a sheet along its creases and drops it into the hand.
async function fold(dialog) {
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const flat = 'polygon(100% 0, 100% 36%, 100% 100%, 0 100%, 0 36%, 0 0, 50% 0)';
    const corners = 'polygon(50% 0, 100% 36%, 100% 100%, 0 100%, 0 36%, 50% 0, 50% 0)';
    const dart = 'polygon(50% 0, 62% 36%, 74% 100%, 26% 100%, 38% 36%, 50% 0, 50% 0)';
    await dialog.animate([
      { clipPath: flat, transform: 'none', opacity: 1 },
      { clipPath: corners, transform: 'scale(.86)', opacity: 1, offset: 0.4 },
      { clipPath: dart, transform: 'scale(.62)', opacity: 1, offset: 0.75 },
      { clipPath: dart, transform: 'translateY(26vh) scale(.22)', opacity: 0 },
    ], { duration: 850, easing: 'ease-in-out', fill: 'none' }).finished;
  }
  dialog.close();
}

function writer(form, mode, send) {
  const box = form.querySelector('textarea'), note = form.querySelector('.note');
  const left = form.querySelector('.left'), button = form.querySelector('.ink'), label = button.textContent;
  let cared = null;
  const complain = (reason) => {
    note.textContent = WHY[reason];
    if (reason !== 'care') return;
    const a = make('a', '', 'Open findahelpline.com');
    Object.assign(a, { href: 'https://findahelpline.com', target: '_blank', rel: 'noopener noreferrer' });
    note.append(' ', a);
  };
  box.oninput = () => {
    note.textContent = '';
    const n = MAX_CHARS - length(box.value.trim());
    left.textContent = n < 80 ? `${n} left` : '';
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (button.disabled) return;
    const text = sanitize(box.value), verdict = check(text, mode);
    if (!verdict.ok) {
      complain(verdict.reason);
      // In a reply it can still be sent, by pressing the button again.
      if (verdict.reason !== 'care' || mode === 'plane' || cared !== text) { cared = text; return; }
    }
    button.disabled = true;
    button.textContent = mode === 'plane' ? 'Folding…' : 'Sending…';
    const sent = await send(text).catch((err) => { console.error(err); return false; });
    button.disabled = false;
    button.textContent = label;
    if (!sent) { note.textContent = 'Couldn’t reach the network, so it’s still here with you. Try again in a moment.'; return; }
    box.value = note.textContent = '';
    left.textContent = '';
    await sent.after?.();
  };
}

writer($('write').querySelector('form'), 'plane', async (text) => {
  const ev = await sky.makePlane(sk, text);
  launching = ev.id;
  if (!await net.publish(ev)) return false;
  state.sent.push({ id: ev.id, text, at: ev.created_at });
  state.seen[ev.id] = ev.created_at; // never land on my own balcony
  save();
  return { after: async () => { tripText.depart = 'Looking for a balcony'; await fold($('write')); await scene.throwPlane(); launching = null; onPlane(ev); refreshLetters(); } };
});

writer($('reply'), 'reply', async (text) => {
  const { ev } = visit;
  if (!await sendLetter(state.threads[keyOf(ev.id, ev.pubkey)], text)) return false;
  return { after: async () => {
    leaving = true;
    tripText.depart = 'Your reply is on its way';
    await fold($('read'));
    $('landed').hidden = true;
    refreshLetters();
    await scene.leave();
    leaving = false;
    clearLedge();
  } };
});

writer($('thread-form'), 'reply', async (text) => {
  const key = openThread;
  if (!await sendLetter(state.threads[key], text)) return false;
  return { after: () => { if (openThread === key) showThread(key); } };
});

// ---- Buttons --------------------------------------------------------------------------

// Destructive buttons ask once more in place.
const disarm = (b) => { b.textContent = b.dataset.label ??= b.textContent; delete b.dataset.armed; };
function confirmed(button, question, act) {
  button.onclick = () => {
    if (button.dataset.armed) { disarm(button); return act(); }
    disarm(button);
    button.dataset.armed = '1';
    button.textContent = question;
    setTimeout(() => disarm(button), 4000);
  };
}
confirmed($('read-block'), 'Block for good?', () => { block(visit.ev.pubkey); clearLedge(); $('read').close(); });
confirmed($('thread-block'), 'Block for good?', () => { block(state.threads[openThread].peer); showList(); });
confirmed($('erase'), 'Erase letters and key?', erase);

$('skip').onclick = () => scene.skip();
addEventListener('keydown', (e) => { if (e.key === 'Escape') scene.skip(); });

$('open-write').onclick = () => $('write').showModal();
$('open-about').onclick = () => $('about').showModal();
$('open-letters').onclick = () => { showList(); $('letters').showModal(); };
$('thread-back').onclick = showList;
$('letters').onclose = () => { openThread = null; };
document.querySelectorAll('[data-close]').forEach((b) => { b.onclick = () => b.closest('dialog').close(); });
// A stray tap or Escape shouldn't throw away a half-written reply.
const drafting = (d) => d === $('read') && !$('reply').hidden && $('reply').querySelector('textarea').value.trim();
$('read').oncancel = (e) => { if (drafting($('read'))) e.preventDefault(); };
document.querySelectorAll('dialog:not(#intro)').forEach((d) => {
  d.addEventListener('pointerdown', (e) => {
    const r = d.getBoundingClientRect();
    if (e.target === d && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) && !drafting(d)) d.close();
  });
});

$('intro').oncancel = (e) => e.preventDefault();
$('start').onclick = async () => {
  state.started = true;
  const kept = save();
  $('intro').close();
  schedule(1200);
  if (!kept) { await wait(600); toast('This browser won’t save your letters. They’ll be gone when you close the page.'); }
};

// ---- Begin -------------------------------------------------------------------------------

const since = (life) => sky.now() - life;
net.subscribe({ kinds: [sky.PLANE], '#t': [sky.TOPIC], since: since(sky.PLANE_LIFE), limit: 200 }, onPlane, showSky);
// Relays only return the newest few hundred, so ask day by day: a burst of junk
// today can't push out everything thrown earlier in the week.
for (let day = 1; day < 7; day++) {
  const stop = net.subscribe({ kinds: [sky.PLANE], '#t': [sky.TOPIC], since: since((day + 1) * 86400), until: since(day * 86400), limit: 100 }, onPlane);
  setTimeout(stop, 25000);
}
net.subscribe({ kinds: [sky.LANDING], '#t': [sky.TOPIC], since: since(sky.PLANE_LIFE), limit: 400 }, onLanding);
net.subscribe({ kinds: [sky.LANDING], '#p': [me], since: since(sky.PLANE_LIFE), limit: 200 }, onLanding);
net.subscribe({ kinds: [sky.LETTER], '#p': [me], since: since(sky.LETTER_LIFE), limit: 300 }, onLetter);
setTimeout(() => { slow = true; showSky(); }, 7000);

for (const [key, t] of Object.entries(state.threads)) if (t.unread) waiting.push(key);
refreshLetters();
if (state.started) schedule(3000);
else $('intro').showModal();
