// Buduje app/catalog-XX.js z Radio Browser i wpisuje serwery do CSP w app/index.html.
// Każda stacja musi oddać ramki, które rozumie app/stream.js. Użycie: node tools/build-catalog.js
const fs = require('fs'), path = require('path');
const { splitFrames, parsePlaylist, sameOrigin, id3Length } = require('../app/stream.js');
const APP = path.join(__dirname, '..', 'app');
const STATIONS = new Function(fs.readFileSync(path.join(APP, 'stations.js'), 'utf8') + '; return STATIONS;')();
const COUNTRIES = ['PL', 'JP'], UA = { 'User-Agent': 'TizenRadio-catalog/1.0' };
const NETWORKS = {
  PL: [['RMF', /\brmf/i], ['Eska', /\beska/i], ['Radio ZET', /\bzet\b/i], ['Polskie Radio', /polskie radio|^pr\d|jedynka|dwójka|trójka|czwórka/i], ['Antyradio', /anty ?radio/i],
    ['Meloradio', /melo ?radio/i], ['Chillizet', /chilli/i], ['VOX FM', /\bvox/i], ['Złote Przeboje', /z[łl]ote ?przeboje/i], ['Radio Plus', /radio plus/i], ['RadioParty', /radio ?party/i]],
  JP: [['NHK', /\bnhk/i], ['J-Pop i anime', /anime|j-?pop|vocaloid|otaku/i]]
};
const REST = 'Pozostałe', PER_COUNTRY = 600, PARALLEL = 24;
const norm = s => s.toLowerCase().replace(/ł/g, 'l').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\b(\d+ ?k(b(it)?|bps)?|mp3|aac\+?|https?|hq)\b/g, '').replace(/[^\p{L}\p{N}]+/gu, '');
const registrable = h => { const p = h.split('.'); return p.slice(/^(co|com|net|org|ne|or|ac|go)$/.test(p[p.length - 2]) && p[p.length - 1].length === 2 ? -3 : -2).join('.'); };
// Tylko publiczne nazwy DNS: bez adresów IP i nazw lokalnych.
const safe = u => { try { const x = new URL(u); return x.protocol === 'https:' && !x.username && /^[a-z0-9.-]+\.[a-z]{2,}$/.test(x.hostname) && !/\.(local|lan|home|internal|localhost|test)$/.test(x.hostname); } catch { return false; } };

// Przechodzi przekierowania ręcznie, żeby żaden skok nie ominął kontroli. Zwraca {res, hops}.
async function open(url, signal) {
  const hops = [];
  for (let i = 0; i < 6; i++) {
    if (!safe(url)) throw new Error('niedozwolony adres');
    hops.push(new URL(url).origin);
    const res = await fetch(url, { redirect: 'manual', signal, headers: UA });
    const to = res.headers.get('location');
    if (res.status < 300 || res.status >= 400 || !to) { if (!res.ok) throw new Error('HTTP ' + res.status); return { res, hops }; }
    url = new URL(to, url).href;
  }
  throw new Error('za dużo przekierowań');
}
async function bytes(res, max) {
  const r = res.body.getReader(), parts = [];
  for (let n = 0; n < max;) { const x = await r.read(); if (x.done) break; parts.push(x.value); n += x.value.length; }
  r.cancel().catch(() => {});
  return new Uint8Array(Buffer.concat(parts));
}
async function limited(ms, fn) {
  const c = new AbortController(), t = setTimeout(() => c.abort(), ms);
  try { return await fn(c.signal); } catch { return null; } finally { clearTimeout(t); c.abort(); }
}
const playable = b => splitFrames(b.subarray(id3Length(b))).frames.length >= 5;
// Zwraca serwery na drodze do dźwięku albo null.
const probe = url => limited(12000, async signal => {
  if (!/\.m3u8/.test(url)) { const { res, hops } = await open(url, signal); return playable(await bytes(res, 24000)) ? hops : null; }
  const text = async u => { const { res, hops } = await open(u, signal); if (hops.length > 1) throw new Error('HLS nie może przekierowywać'); return Buffer.from(await bytes(res, 65536)).toString(); };
  let u = url, p = parsePlaylist(await text(u));
  if (p.variant) { u = sameOrigin(p.variant, u); p = parsePlaylist(await text(u)); }
  const { res, hops } = await open(sameOrigin(p.segs[p.segs.length - 1], u), signal);
  return hops.length === 1 && playable(await bytes(res, 24000)) ? hops : null;
});
const logo = url => limited(8000, async signal => {
  const { res, hops } = await open(url, signal);
  if (!/^image\/(png|jpeg|webp|svg|x-icon|vnd)/.test(res.headers.get('content-type') || '')) return null;
  return (await bytes(res, 200001)).length <= 200000 ? hops : null; // większe obciążałyby TV
});
async function pool(list, fn) { let i = 0; await Promise.all(Array.from({ length: PARALLEL }, async () => { while (i < list.length) { const k = i++; await fn(list[k], k); } })); }
// Zmienne węzły tego samego nadawcy (n01.x.pl, n02.x.pl) zwijamy do *.x.pl.
function allow(set, hops) {
  for (const o of hops) set.add(o);
  for (let i = 1; i < hops.length; i++) {
    const a = new URL(hops[i - 1]), b = new URL(hops[i]);
    if (registrable(a.hostname) === registrable(b.hostname) && a.hostname !== b.hostname) set.add('https://*.' + registrable(b.hostname) + (b.port ? ':' + b.port : ''));
  }
}
function compact(set) {
  const wild = [...set].filter(x => x.includes('*.'));
  return [...set].filter(x => x.includes('*.') || !wild.some(w => { const m = w.match(/^https:\/\/\*\.([^:]+)(:\d+)?$/), u = new URL(x); return u.hostname.endsWith('.' + m[1]) && (u.port ? ':' + u.port : '') === (m[2] || ''); })).sort();
}
async function api(cc) {
  for (const h of ['de1', 'de2', 'fi1', 'all']) try {
    const r = await fetch(`https://${h}.api.radio-browser.info/json/stations/search?countrycode=${cc}&hidebroken=true&order=clickcount&reverse=true&limit=5000`, { headers: UA, signal: AbortSignal.timeout(40000) });
    if (r.ok) return await r.json();
  } catch {}
  throw new Error('Radio Browser nie odpowiada');
}

(async () => {
  const streams = new Set(), images = new Set(), out = {};
  for (const s of STATIONS) {
    if (s[2]) images.add(new URL(s[2]).origin);
    for (const u of s.slice(3)) allow(streams, await probe(u) || [new URL(u).origin]);
  }
  // Węzły, które wybiera nadawca dopiero w chwili połączenia.
  for (const d of ['*.rmfstream.pl', '*.cdn.eurozet.pl', '*.smcdn.pl', '*.polskieradio.pl', '*.rcs.revma.com', '*.dcs.redcdn.pl']) streams.add('https://' + d);
  for (const cc of COUNTRIES) {
    const seen = new Set(STATIONS.flatMap(s => s.slice(3))), names = new Set(STATIONS.map(s => norm(s[0]))), raw = [], all = await api(cc);
    for (const x of all) {
      const url = x.url_resolved || x.url, key = url.replace(/[?#].*/, '');
      if (!safe(url) || /[?&](rj-tok|token|sid|expires|sig)=/i.test(url) && !/[?&]sid=\d+$/.test(url) || seen.has(url) || seen.has(key)) continue;
      seen.add(url); seen.add(key);
      const name = x.name.replace(/\s+/g, ' ').replace(/^[\s\-_|.*]+/, '').trim().slice(0, 40);
      if (name && raw.length < PER_COUNTRY) raw.push({ name, url, logo: safe(x.favicon) ? x.favicon : '' });
    }
    let bad = 0;
    await pool(raw, async s => {
      // Drugie podejście odsiewa chwilowe błędy i zbiera kolejne węzły CDN.
      const a = await probe(s.url), b = await probe(s.url);
      if (!a && !b) { bad++; return; }
      s.hops = [a, b].filter(Boolean);
      if (s.logo) s.logoHops = await logo(s.logo);
    });
    const merged = new Map();
    for (const s of raw) {
      if (!s.hops) continue;
      const k = norm(s.name) || s.name;
      if (names.has(k)) continue; // jest już w stations.js
      const old = merged.get(k);
      if (old) { if (old.urls.length < 2) { old.urls.push(s.url); s.hops.forEach(h => allow(streams, h)); } continue; }
      s.hops.forEach(h => allow(streams, h));
      if (s.logoHops) s.logoHops.forEach(o => images.add(o)); else s.logo = '';
      merged.set(k, { name: s.name, logo: s.logo, urls: [s.url] });
    }
    const groups = NETWORKS[cc].map(([n, re]) => [n, re, []]).concat([[REST, /./s, []]]);
    for (const s of merged.values()) groups.find(g => g[1].test(s.name))[2].push([s.name, s.logo, ...s.urls]);
    out[cc] = groups.filter(g => g[2].length).map(g => [g[0], g[2]]);
    console.log(cc, 'w katalogu', all.length, 'sprawdzone', raw.length, 'odrzucone', bad, 'stacje', merged.size, 'z logo', [...merged.values()].filter(s => s.logo).length, '|', out[cc].map(g => g[0] + ' ' + g[1].length).join(', '));
  }
  if (!COUNTRIES.every(cc => out[cc].length)) throw new Error('pusty katalog, niczego nie zapisuję');
  for (const cc of COUNTRIES) fs.writeFileSync(path.join(APP, `catalog-${cc.toLowerCase()}.js`),
    '// Wygenerowane przez tools/build-catalog.js z Radio Browser. Nie edytuj ręcznie.\n' +
    `(window.CATALOG = window.CATALOG || {}).${cc} = [\n` + out[cc].map(([n, l]) => `[${JSON.stringify(n)}, [\n${l.map(s => JSON.stringify(s)).join(',\n')}\n]]`).join(',\n') + '\n];\n');
  const f = path.join(APP, 'index.html'), html = fs.readFileSync(f, 'utf8');
  const next = html.replace(/img-src [^;]*;/, 'img-src ' + compact(images).join(' ') + ';').replace(/connect-src [^;]*;/, 'connect-src ' + compact(streams).join(' ') + ';');
  fs.writeFileSync(f, next);
  console.log('CSP: strumienie', compact(streams).length, 'obrazy', compact(images).length, 'index.html', next.length, 'B');
  process.exit();
})().catch(e => { console.error(e); process.exit(1); });
