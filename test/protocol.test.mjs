import test from 'node:test';
import assert from 'node:assert/strict';
import { generateSecretKey, getPublicKey, verifyEvent } from 'nostr-tools/pure';
import * as p from '../src/protocol.js';

const a = generateSecretKey(), b = generateSecretKey(), c = generateSecretKey();

test('planes carry valid signatures and work', async () => {
  const ev = await p.makePlane(a, 'hello "quotes"\nand 🌼');
  assert.ok(verifyEvent(ev) && p.plausible(ev));
  assert.ok(!p.plausible({ ...ev, id: 'f'.repeat(64) }));
  assert.ok(!p.plausible({ ...ev, created_at: ev.created_at - 8 * 86400 }));
});

test('only the recipient can open a letter', async () => {
  const ev = await p.makeLetter(a, getPublicKey(b), 'plane1', 'hi 🌙');
  assert.ok(!ev.content.includes('hi 🌙') && !ev.content.includes('plane1'));
  assert.deepEqual(p.openLetter(b, ev), { plane: 'plane1', text: 'hi 🌙' });
  assert.equal(p.openLetter(c, ev), null);
});

test('picking a plane', () => {
  const mk = (id, pubkey, content) => [id, { id, pubkey, content, created_at: p.now() }];
  const planes = new Map([mk('1', 'me', 'mine'), mk('2', 'x', 'hello'), mk('3', 'y', 'you are ugly'), mk('4', 'z', 'good day')]);
  const base = { planes, landings: new Map(), me: 'me', seen: {}, blocked: [] };
  const got = (o = {}) => { const s = new Set(); for (let i = 0; i < 60; i++) s.add(p.pickPlane({ ...base, ...o })?.id); return [...s].sort(); };
  assert.deepEqual(got(), ['2', '4']);
  assert.deepEqual(got({ seen: { 2: 1 } }), ['4']);
  assert.deepEqual(got({ blocked: ['x', 'z'] }), [undefined]);
  assert.deepEqual(got({ landings: new Map([['2', new Map([['q', { content: 'opened' }]])]]) }), ['4']);
  assert.deepEqual(got({ landings: new Map([['2', new Map([['q', { content: 'released' }]])]]) }), ['4'], 'no second flight');
});

test('flooding does not improve the odds', () => {
  const planes = new Map([['k', { id: 'k', pubkey: 'kind', content: 'be well', created_at: p.now() }]]);
  for (let i = 0; i < 99; i++) planes.set('s' + i, { id: 's' + i, pubkey: 'flood', content: 'note ' + i, created_at: p.now() });
  let kind = 0;
  for (let i = 0; i < 300; i++) kind += p.pickPlane({ planes, landings: new Map(), me: 'me', seen: {}, blocked: [] }).id === 'k';
  assert.ok(kind > 90, `${kind} of 300`);
});

test('a conversation opens only when the thrower writes back', () => {
  const t = (mine, ...from) => ({ mine, messages: from.map((f) => ({ from: f })) });
  assert.ok(p.canWrite(t(false)));
  assert.ok(!p.canWrite(t(false, 'me')));
  assert.ok(p.canWrite(t(false, 'me', 'them')));
  assert.ok(p.accepts(t(true)));
  assert.ok(!p.accepts(t(true, 'them')));
  assert.ok(p.accepts(t(true, 'them', 'me')));
  assert.ok(!p.accepts(t(false)), 'the thrower cannot write to a reader who has not answered');
  assert.ok(p.accepts(t(false, 'me')));
});
