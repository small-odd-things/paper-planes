// A tiny in-memory Nostr relay for local testing. Not for production.
import { WebSocketServer } from 'ws';

export function startRelay(port = 7777) {
  const events = [];
  const wss = new WebSocketServer({ port });
  const matches = (f, e) => (!f.kinds || f.kinds.includes(e.kind)) && (!f.ids || f.ids.includes(e.id))
    && (!f.authors || f.authors.includes(e.pubkey)) && (!f.since || e.created_at >= f.since) && (!f.until || e.created_at <= f.until)
    && Object.keys(f).filter((k) => k[0] === '#').every((k) => e.tags.some((t) => t[0] === k[1] && f[k].includes(t[1])));
  wss.on('connection', (ws) => {
    ws.subs = new Map();
    ws.on('message', (raw) => {
      const [type, a, ...rest] = JSON.parse(raw);
      if (type === 'REQ') {
        ws.subs.set(a, rest);
        events.filter((e) => rest.some((f) => matches(f, e))).sort((x, y) => y.created_at - x.created_at)
          .slice(0, rest[0].limit ?? 500).forEach((e) => ws.send(JSON.stringify(['EVENT', a, e])));
        ws.send(JSON.stringify(['EOSE', a]));
      } else if (type === 'CLOSE') ws.subs.delete(a);
      else if (type === 'EVENT') {
        if (!events.some((e) => e.id === a.id)) {
          events.push(a);
          for (const c of wss.clients) for (const [id, fs] of c.subs ?? []) {
            if (fs.some((f) => matches(f, a))) c.send(JSON.stringify(['EVENT', id, a]));
          }
        }
        ws.send(JSON.stringify(['OK', a.id, true, '']));
      }
    });
  });
  return { events, close: () => { wss.clients.forEach((c) => c.terminate()); wss.close(); } };
}

if (process.argv[1] === import.meta.filename) {
  startRelay();
  console.log('Test relay on ws://localhost:7777');
}
