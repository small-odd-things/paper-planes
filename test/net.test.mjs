import test from 'node:test';
import assert from 'node:assert/strict';
import { WebSocketServer } from 'ws';
import { generateSecretKey } from 'nostr-tools/pure';
import { Network } from '../src/net.js';
import * as sky from '../src/protocol.js';

test('a lying relay cannot change words under a good signature', async (t) => {
  const real = await sky.makePlane(generateSecretKey(), 'genuine words');
  const relay = new WebSocketServer({ port: 7990 });
  t.after(() => setImmediate(() => process.exit()));
  relay.on('connection', (ws) => {
    let asked = 0;
    ws.on('message', (raw) => {
      const [type, id] = JSON.parse(raw);
      if (type !== 'REQ') return;
      ws.send(JSON.stringify(['EVENT', id, asked++ ? { ...real, content: 'forged' } : real]));
      ws.send(JSON.stringify(['EOSE', id]));
    });
  });
  const net = new Network(['ws://localhost:7990'], { accept: sky.plausible });
  while (!net.online) await new Promise((r) => setTimeout(r, 20));
  const seen = [];
  for (let i = 0; i < 2; i++) await new Promise((done) => net.subscribe({}, (e) => seen.push(e.content), done));
  assert.deepEqual(seen, ['genuine words', 'genuine words']);
});
