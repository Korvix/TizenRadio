'use strict';
// Odtwarzacz MP3/AAC, ciągłych i HLS (segmenty .aac): fetch -> WebCodecs -> Web Audio.
// Natywny <audio> w Tizen zgłasza "playing", a potem potrafi milczeć kilkanaście sekund.

// Nagłówek ramki pod b[i]: {len, codec, rate, ch} albo null.
function frameAt(b, i) {
  if (i + 7 > b.length || b[i] !== 255) return null;
  if ((b[i + 1] & 0xf6) === 0xf0) { // AAC ADTS
    var rate = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000][(b[i + 2] >> 2) & 15];
    var len = ((b[i + 3] & 3) << 11) | (b[i + 4] << 3) | (b[i + 5] >> 5);
    var ch = ((b[i + 2] & 1) << 2) | (b[i + 3] >> 6);
    return rate && len > 7 && ch ? { len: len, codec: 'mp4a.40.2', rate: rate, ch: ch } : null;
  }
  if ((b[i + 1] & 0xe6) !== 0xe2) return null; // MPEG Layer III
  var ver = (b[i + 1] >> 3) & 3, bi = b[i + 2] >> 4, si = (b[i + 2] >> 2) & 3;
  if (ver === 1 || si === 3 || bi === 0 || bi === 15) return null;
  var v1 = ver === 3;
  var br = (v1 ? [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320] : [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160])[bi];
  var sr = [44100, 48000, 32000][si] / (v1 ? 1 : ver === 2 ? 2 : 4);
  return { len: Math.floor((v1 ? 144000 : 72000) * br / sr) + ((b[i + 2] >> 1) & 1), codec: 'mp3', rate: sr, ch: (b[i + 3] >> 6) === 3 ? 1 : 2 };
}
// Wycina pełne ramki; ramka liczy się dopiero, gdy zaraz za nią stoi następny pasujący nagłówek.
function splitFrames(b) {
  var out = [], i = 0;
  while (i + 7 <= b.length) {
    var f = frameAt(b, i);
    if (!f) { i++; continue; }
    if (i + f.len + 7 > b.length) break;
    var g = frameAt(b, i + f.len);
    if (!g || g.codec !== f.codec || g.rate !== f.rate) { i++; continue; }
    f.data = b.subarray(i, i + f.len);
    out.push(f);
    i += f.len;
  }
  return { frames: out, rest: b.slice(i) };
}

// Długość znacznika ID3v2 na początku segmentu (0 = brak; wymaga 10 bajtów).
function id3Length(b) {
  return b.length >= 10 && b[0] === 73 && b[1] === 68 && b[2] === 51 ? 10 + (b[6] << 21 | b[7] << 14 | b[8] << 7 | b[9]) : 0;
}
// Playlista HLS: {variant} dla głównej albo {seq, target, segs} dla listy segmentów.
function parsePlaylist(text) {
  var lines = text.split(/\r?\n/).filter(Boolean), uris = lines.filter(function (l) { return l[0] !== '#'; });
  if (lines[0] !== '#EXTM3U') throw new Error('to nie jest playlista');
  if (/#EXT-X-KEY:METHOD=(?!NONE)/.test(text)) throw new Error('strumień szyfrowany');
  if (/#EXT-X-STREAM-INF/.test(text)) return { variant: uris[0] };
  return { seq: Number((text.match(/#EXT-X-MEDIA-SEQUENCE:(\d+)/) || [0, 0])[1]), target: Number((text.match(/#EXT-X-TARGETDURATION:(\d+)/) || [0, 10])[1]), segs: uris };
}

// Adres z playlisty: tylko ten sam serwer i protokół, żeby nie skierowała aplikacji np. w sieć domową.
function sameOrigin(uri, base) {
  var u = new URL(uri, base);
  if (u.origin !== new URL(base).origin) throw new Error('obcy adres w playliście');
  return u.href;
}

if (typeof document === 'undefined') module.exports = { sameOrigin: sameOrigin, frameAt: frameAt, splitFrames: splitFrames, id3Length: id3Length, parsePlaylist: parsePlaylist };
else (function () {
  var LEAD = 0.12, REBUFFER = 1, BATCH = 4, MAX_AHEAD = 30, MAX_QUEUE = 200, NO_DATA_MS = 8000, DRAIN_MS = 2000, FADE = 0.03, STUCK_MS = 4000;
  var contexts = {}, active = null;
  // Usypiamy dopiero po odegraniu ciszy: natychmiastowe suspend() zostawia w buforze wyjścia
  // końcówkę starej stacji, która odzywa się przy następnym wybudzeniu.
  function suspendLater(c) {
    clearTimeout(c.drain);
    c.drain = setTimeout(function () { c.suspend(); }, DRAIN_MS);
  }
  function wake(c) { clearTimeout(c.drain); if (c.state !== 'running') c.resume(); }
  // Wyjście, które system zatrzymał na dobre: następne połączenie dostanie nowe.
  function retire(c) {
    if (contexts[c.sampleRate] === c) delete contexts[c.sampleRate];
    if (active === c) active = null;
    c.close().catch(function () {});
  }
  // Kontekst w częstotliwości stacji: jedno ciągłe przepróbkowanie na wyjściu, bez trzasków na łączeniach.
  function context(rate) {
    if (active && active.sampleRate !== rate) suspendLater(active);
    active = contexts[rate] || (contexts[rate] = new AudioContext({ sampleRate: rate }));
    wake(active);
    return active;
  }
  // on: {playing, waiting, fail}. Zwraca {stop, ahead}.
  window.playStream = function (url, on) {
    var dead = false, abort = new AbortController(), rest = new Uint8Array(0), decoder, ctx, gain;
    var at = 0, nodes = new Set(), batch = [], ts = 0, lastData = Date.now(), garbage = 0, ended = false, sounding = false, clock = -1, frozen = 0;
    function ahead() { return ctx ? at - ctx.currentTime : 0; }
    function stop() {
      if (dead) return;
      dead = true;
      clearInterval(timer);
      abort.abort();
      if (decoder && decoder.state !== 'closed') decoder.close();
      batch.forEach(function (d) { d.close(); });
      if (!gain) return;
      // Krótkie wyciszenie zamiast cięcia w pół fali.
      gain.gain.cancelScheduledValues(0);
      gain.gain.setTargetAtTime(0, ctx.currentTime, FADE / 4);
      nodes.forEach(function (s) { s.onended = null; s.stop(ctx.currentTime + FADE); });
      nodes.clear();
      setTimeout(function () { gain.disconnect(); }, 200);
    }
    function end(why) { if (!dead) { stop(); on[why](); } }
    function flush() {
      if (!batch.length) return;
      var rate = batch[0].sampleRate, ch = Math.min(2, batch[0].numberOfChannels), total = 0, pos = 0;
      batch.forEach(function (d) { total += d.numberOfFrames; });
      if (!gain) { ctx = context(rate); gain = ctx.createGain(); gain.gain.value = 0; gain.connect(ctx.destination); }
      var buf = ctx.createBuffer(ch, total, rate);
      batch.forEach(function (d) {
        for (var c = 0; c < ch; c++) d.copyTo(buf.getChannelData(c).subarray(pos, pos + d.numberOfFrames), { planeIndex: c, format: 'f32-planar' });
        pos += d.numberOfFrames;
        d.close();
      });
      batch = [];
      var now = ctx.currentTime;
      if (at < now + 0.01) at = now + (sounding ? REBUFFER : LEAD);
      var s = ctx.createBufferSource();
      s.buffer = buf;
      s.connect(gain);
      var s0 = at;
      s.start(at);
      at += buf.duration;
      nodes.add(s);
      s.onended = function () { nodes.delete(s); s.disconnect(); };
      if (!sounding) { gain.gain.setTargetAtTime(1, s0, FADE / 3); sounding = true; on.playing(); }
    }
    function output(d) {
      if (dead) { d.close(); return; }
      if (batch.length && (batch[0].sampleRate !== d.sampleRate || batch[0].numberOfChannels !== d.numberOfChannels)) flush();
      batch.push(d);
      if (batch.length >= BATCH) flush();
    }
    function feed(chunk) {
      var b = new Uint8Array(rest.length + chunk.length);
      b.set(rest);
      b.set(chunk, rest.length);
      var r = splitFrames(b);
      // Śmieci bez żadnej ramki (np. strona HTML zamiast dźwięku).
      if (!sounding && (garbage = r.frames.length ? 0 : garbage + chunk.length) > 65536) return end('fail');
      rest = r.rest;
      r.frames.forEach(function (f) {
        if (!decoder) {
          decoder = new AudioDecoder({ output: output, error: function () { end('fail'); } });
          decoder.configure({ codec: f.codec, sampleRate: f.rate, numberOfChannels: f.ch });
        }
        decoder.decode(new EncodedAudioChunk({ type: 'key', timestamp: ts, data: f.data }));
        ts += 20000;
      });
    }
    function get(u, redirect) {
      return fetch(u, { signal: abort.signal, cache: 'no-store', redirect: redirect || 'follow' }).then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r;
      });
    }
    function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
    // Znacznik ID3 między segmentami HLS rozciąłby ostatnią ramkę poprzedniego.
    async function pump(res, segment) {
      var reader = res.body.getReader(), head = segment ? new Uint8Array(0) : null, skip = 0;
      while (!dead) {
        var x = await reader.read();
        if (dead || x.done) return;
        var b = x.value;
        lastData = Date.now();
        if (head) {
          var h = new Uint8Array(head.length + b.length);
          h.set(head);
          h.set(b, head.length);
          if (h.length < 10) { head = h; continue; }
          head = null;
          skip = id3Length(h);
          b = h;
        }
        if (skip) { var k = Math.min(skip, b.length); skip -= k; b = b.subarray(k); }
        if (b.length) feed(b);
        while (!dead && (ahead() > MAX_AHEAD || decoder && decoder.decodeQueueSize > MAX_QUEUE)) { await wait(ahead() > MAX_AHEAD ? 500 : 20); lastData = Date.now(); }
      }
    }
    async function hls() {
      var u = url, p = parsePlaylist(await (await get(u, 'error')).text()), next = -1;
      if (p.variant) { u = sameOrigin(p.variant, u); p = parsePlaylist(await (await get(u, 'error')).text()); }
      while (!dead) {
        // Start od przedostatniego segmentu: zapas na czas do pojawienia się kolejnego.
        if (next < 0) next = p.seq + Math.max(0, p.segs.length - 2);
        if (next < p.seq || next > p.seq + p.segs.length) next = p.seq; // wypadliśmy z okna albo serwer zaczął od nowa
        for (; !dead && next < p.seq + p.segs.length; next++) await pump(await get(sameOrigin(p.segs[next - p.seq], u), 'error'), true);
        await wait(p.target * 250);
        if (!dead) p = parsePlaylist(await (await get(u, 'error')).text());
      }
    }
    async function run() {
      try {
        if (/\.m3u8/.test(url)) await hls(); else await pump(await get(url));
      } catch (e) {}
      ended = true;
    }
    // Po zerwaniu dogrywa bufor i dopiero wtedy zgłasza awarię.
    // Zgłoszone z TV: aplikacja pokazywała "Na żywo", a dźwięku nie było. Dane płynęły, ale system
    // zatrzymał wyjście audio (np. przy Daily Board), więc zegar dźwięku stoi. Najpierw wznawiamy,
    // a gdy to nie pomoże, łączymy od nowa na świeżym wyjściu.
    var timer = setInterval(function () {
      if (ctx && sounding) {
        var t = ctx.currentTime;
        if (t !== clock) { clock = t; frozen = 0; }
        else if ((frozen += 500) >= STUCK_MS) { retire(ctx); return end('fail'); }
        else if (ctx.state !== 'running') ctx.resume();
      }
      if (ahead() > 0.3) return;
      if (ended || Date.now() - lastData > NO_DATA_MS) end('fail');
      else if (sounding && ahead() < 0) { sounding = false; on.waiting(); }
    }, 500);
    run();
    return { stop: stop, ahead: ahead };
  };
  window.suspendAudio = function () { if (active) suspendLater(active); };
})();
