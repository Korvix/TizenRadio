const a = require('assert'), L = require('./app/app.js');
a.equal(L.retryDelay(0), 1000); a.equal(L.retryDelay(9), 30000);
// Układ: pasek, 8 ulubionych (2 wiersze), nagłówek, 3 stacje.
const n = k => Array.from({ length: k }, (_, i) => 's' + i);
const rows = L.layout([{ title: '', items: n(8), fav: true }, { title: 'RMF', items: n(3) }], ['q', 'PL', 'JP']);
a.deepEqual(rows.map(r => r.type), ['bar', 'tiles', 'tiles', 'head', 'tiles']);
a.deepEqual(rows.map(r => r.fav), [undefined, 1, 7, undefined, 0]);
for (let i = 1; i < rows.length; i++) a.ok(rows[i].y >= rows[i - 1].y + rows[i - 1].h);
const go = (r, c, k) => Object.values(L.move(rows, { r, c }, k)).join();
a.equal(go(1, 5, 39), '2,0'); a.equal(go(2, 0, 37), '1,5'); a.equal(go(1, 5, 40), '2,1'); // prawo/lewo przez wiersze, dół przycina kolumnę
a.equal(go(2, 1, 40), '4,1'); a.equal(go(4, 2, 38), '2,1'); // pomija nagłówek
a.equal(go(4, 2, 39), '4,2'); a.equal(go(4, 0, 40), '4,0'); // koniec listy
a.equal(go(1, 0, 37), '1,0'); a.equal(go(1, 4, 38), '0,2'); // lewo nie ucieka na pasek, góra tak
a.equal(go(0, 2, 39), '0,2'); a.equal(go(0, 0, 37), '0,0'); a.equal(go(0, 1, 40), '1,1');
a.equal(L.scrollFor(rows, 1, rows[1].y), rows[1].y); a.equal(L.scrollFor(rows, 0, 96), 0);
a.equal(L.scrollFor(rows, 4, 9999), rows[3].y); // w górę pokazuje też nagłówek
a.equal(L.norm('Złote ŚWIATY'), 'zlote swiaty');
const X = ['x', '#fff', '', 'https://x/'], Y = ['y', 'hsl(1,70%,58%)', 'https://l/', 'https://y/'];
a.deepEqual(L.toggled([X], Y), [X, Y]); a.deepEqual(L.toggled([X, Y], ['inna', '#000', '', 'https://x/']), [Y]);
a.ok(L.valid(X) && L.valid(Y));
for (const bad of [null, {}, ['a'], ['a', '#f', ''], ['a', '#f', '', 'http://x/'], ['a', '#f', 'http://l', 'https://x/'], ['a', '#f', '', 5], ['a', 'url(x)', '', 'https://x/']]) a.ok(!L.valid(bad));
const { splitFrames, id3Length, parsePlaylist, sameOrigin } = require('./app/stream.js');
// MP3 128 kb/s 48 kHz = 384 B; ADTS 48 kHz stereo, 100 B.
const mp3 = Buffer.alloc(384); mp3.set([0xff, 0xfb, 0x94, 0x00]);
const aac = Buffer.alloc(100); aac.set([0xff, 0xf1, 0x4c, 0x80, 100 >> 3, (100 & 7) << 5, 0]);
let r = splitFrames(Buffer.concat([Buffer.from([1, 255, 2]), mp3, mp3, mp3])); // śmieci na początku; ostatnia czeka na następną
a.equal(r.frames.length, 2); a.equal(r.frames[0].rate, 48000); a.equal(r.rest.length, 384);
r = splitFrames(Buffer.concat([aac, aac, aac.subarray(0, 50)]));
a.equal(r.frames.length, 2); a.equal(r.frames[0].ch, 2); a.equal(r.rest.length, 50);
a.equal(splitFrames(Buffer.from('<html>brak dzwieku</html>')).frames.length, 0);
a.equal(id3Length(Buffer.from([73, 68, 51, 4, 0, 0, 0, 0, 1, 5, 9])), 10 + 133); a.equal(id3Length(aac), 0);
a.deepEqual(parsePlaylist('#EXTM3U\n#EXT-X-TARGETDURATION:11\r\n#EXT-X-MEDIA-SEQUENCE:7\n#EXTINF:9.9,\na.aac\n#EXTINF:9.9,\nb.aac\n'), { seq: 7, target: 11, segs: ['a.aac', 'b.aac'] });
a.equal(parsePlaylist('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\nx.m3u8').variant, 'x.m3u8');
a.throws(() => parsePlaylist('<html>')); a.throws(() => parsePlaylist('#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="k"\n'));
a.equal(sameOrigin('b/c.aac', 'https://x.pl/a/p.m3u8'), 'https://x.pl/a/b/c.aac');
for (const bad of ['http://192.168.0.1/', '//zly.pl/a', 'http://x.pl/a']) a.throws(() => sameOrigin(bad, 'https://x.pl/a/p.m3u8'));
// Każdy adres: HTTPS i dopuszczony przez CSP.
const fs = require('fs'), path = require('path'), read = f => fs.readFileSync(path.join(__dirname, 'app', f), 'utf8');
const STATIONS = new Function(read('stations.js') + '; return STATIONS;')();
const csp = Object.fromEntries(read('index.html').match(/Content-Security-Policy" content="([^"]+)"/)[1].split('; ').map(d => [d.split(' ')[0], d.split(' ').slice(1)]));
const allowed = (u, rule) => csp[rule].some(h => h.startsWith('https://*.') ? new URL(u).protocol === 'https:' && new URL(u).port === (h.split(':')[2] || '') && new URL(u).hostname.endsWith(h.slice(9).split(':')[0]) : new URL(u).origin === h);
a.ok(!allowed('http://ic1.smcdn.pl/', 'connect-src') && !allowed('https://192.168.0.1/', 'connect-src') && !allowed('https://zlysmcdn.pl/', 'connect-src'));
const window = {};
for (const c of ['pl', 'jp']) new Function('window', read(`catalog-${c}.js`).replace('(window.CATALOG', 'const CATALOG = 0;\n(window.CATALOG'))(window);
const list = Object.values(window.CATALOG).flatMap(c => c.flatMap(g => g[1].map(L.withColor)));
a.ok(list.length > 300 && list.every(L.valid));
a.equal(new Set([...STATIONS, ...list].map(s => s[3])).size, STATIONS.length + list.length, 'powtórzony adres');
for (const [name, , logo, ...urls] of [...STATIONS, ...list]) {
  a.ok(urls.length, name);
  if (logo) a.ok(allowed(logo, 'img-src'), name + ' ' + logo);
  for (const u of urls) a.ok(allowed(u, 'connect-src'), name + ' ' + u);
}
console.log('OK');
