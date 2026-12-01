const a = require('assert'), { move, retryDelay } = require('./app/app.js');
a.equal(move(0, 37, 24), 23); a.equal(move(23, 39, 24), 0);
a.equal(move(0, 38, 24), 18); a.equal(move(20, 40, 24), 2);
a.equal(move(5, 40, 8), 5); a.equal(move(0, 38, 8), 6); // niepełny ostatni rząd
a.equal(retryDelay(0), 1000); a.equal(retryDelay(9), 30000);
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
console.log('OK');
