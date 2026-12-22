# Paper Planes

Write something kind, fold it, throw it. It lands on a stranger's balcony. They can write back, answer later, or block.

The whole site is one file, `docs/index.html`. There is no server or database to run.

## Put it online

**GitHub Pages:** push this folder to a repository, then Settings → Pages → Deploy from a branch → `main`, folder `/docs`.
Any static host works too, or open the file directly in a browser.

## How it works

Messages travel over [Nostr](https://nostr.com), using public relays run by other people (listed in `src/net.js`).

| Event | Kind | Contents |
| --- | --- | --- |
| Plane | 4781 | Public text, expires after 7 days |
| Landing | 4782 | "I opened this" |
| Letter | 4783 | Reply, encrypted with NIP-44, expires after 30 days |

- One plane, one reader: once opened, a plane is never offered to anyone else. It stays in the reader's Letters until they answer or block.
- Planes only land while the site is open. Unopened planes wait up to 7 days, and replies wait up to 30.
- Whoever answers a plane gets one letter. The conversation opens when the thrower writes back.
- A random *author* is picked before a random plane, so flooding doesn't improve anyone's odds.
- Every event needs a little proof of work, which slows spam.
- Keys and letters are stored only in the visitor's browser.

## The filter

`src/filter.js` has the word lists and rules. It runs again on the reader's side, where a sender can't switch it off.
It covers English and some Hindi/Hinglish, and catches common disguises (`f u c k`, `b1tch`, look-alike letters).
It also stops links, phone numbers, handles and emails. It is a word filter: it misses subtle cruelty and other languages,
and sometimes stops an innocent message.

## The flight

`src/journey.js` draws the trip: rooftops from above, then the Earth. Stage lengths, in seconds, are in `TRIPS`.
The route is invented. It starts from a city matching the visitor's time zone, worked out in the browser and never sent.
Day and night on the globe are real. Coastlines come from [Natural Earth](https://www.naturalearthdata.com) (public domain).
Visitors who prefer reduced motion get a still globe and a short glide.

## Known limits

- Relays are run by volunteers. They can drop messages, refuse them or go offline.
- Anyone can read planes, and can see which anonymous keys write to each other. Letter text is encrypted.
- Two people can occasionally open the same plane at the same moment.
- Nobody can remove a message or ban a person for everyone. Blocking works per reader, and a new key gets around it.
- The 18+ check is only a button.

## Develop

```
npm install
npm run build     # writes docs/index.html
npm test          # filter and protocol rules
npm run relay     # local test relay on port 7777
npm run e2e       # browser tests, needs Playwright installed
```

To try both sides yourself, serve `docs/` on localhost and open `/?relay=ws://localhost:7777` in a normal and a private
window. `&hour=18.5` previews a time of day.

## License

MIT, see `LICENSE`. The built page also contains nostr-tools (Unlicense), the noble and scure libraries (MIT),
d3-geo and topojson-client (ISC), Natural Earth map data (public domain), and the Kalam and Mukta fonts (SIL Open Font License).
