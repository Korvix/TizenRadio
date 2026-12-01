'use strict';
var COLS = 6, TILE_H = 177, GAP = 24, HEAD_H = 56, BAR_H = 72, VIEW_H = 4 * TILE_H + 3 * GAP, URL0 = 3;
function retryDelay(round) { return Math.min(30000, 1000 * Math.pow(2, round)); }
// Bez wielkości liter i polskich znaków: "zlote" znajduje "Złote".
function norm(s) { return s.toLowerCase().replace(/ł/g, 'l').normalize('NFD').replace(/[̀-ͯ]/g, ''); }
// sections: [{title, items}]. Wiersz 0 to pasek z wyszukiwarką; wiersze bez items nie przyjmują fokusu.
function layout(sections, bar) {
  var rows = [{ type: 'bar', y: 0, h: BAR_H, items: bar }], y = BAR_H + GAP;
  sections.forEach(function (s) {
    if (s.title) { rows.push({ type: 'head', y: y, h: HEAD_H, title: s.title, items: [] }); y += HEAD_H; }
    for (var i = 0; i < s.items.length; i += COLS) {
      rows.push({ type: 'tiles', y: y, h: TILE_H, items: s.items.slice(i, i + COLS), fav: s.fav ? i + 1 : 0 });
      y += TILE_H + GAP;
    }
  });
  return rows;
}
// Strzałki: góra/dół między wierszami z fokusem, lewo/prawo przechodzi do sąsiedniego wiersza kafelków.
function move(rows, p, code) {
  var d = code === 37 || code === 38 ? -1 : 1, r = p.r, c = p.c;
  if (code === 37 || code === 39) {
    c += d;
    if (rows[r].items[c]) return { r: r, c: c };
    if (rows[r].type === 'bar') return p;
  }
  do r += d; while (rows[r] && !rows[r].items.length);
  if (!rows[r] || code === 37 && rows[r].type === 'bar') return p;
  if (code === 37) c = rows[r].items.length - 1;
  if (code === 39) c = 0;
  return { r: r, c: Math.min(c, rows[r].items.length - 1) };
}
// Przewija tylko tyle, żeby wiersz (z nagłówkiem nad nim) był widoczny.
function scrollFor(rows, r, scroll) {
  var top = rows[r].y, end = top + rows[r].h;
  if (rows[r - 1] && rows[r - 1].type === 'head') top = rows[r - 1].y;
  return top < scroll ? top : end > scroll + VIEW_H ? end - VIEW_H : scroll;
}
// Stacja z pamięci TV lub katalogu: tablica tekstów z adresami https.
function valid(s) {
  return Array.isArray(s) && s.length > URL0 && s.every(function (x) { return typeof x === 'string'; }) &&
    s.slice(URL0).every(function (u) { return /^https:\/\//.test(u); }) && (!s[2] || /^https:\/\//.test(s[2])) && /^(#|hsl)/.test(s[1]);
}
function toggled(list, s) {
  var rest = list.filter(function (x) { return x[URL0] !== s[URL0]; });
  return rest.length < list.length ? rest : list.concat([s]);
}
// Katalog nie ma kolorów: stały odcień z nazwy.
function withColor(e) {
  var h = 0;
  for (var i = 0; i < e[0].length; i++) h = (h * 31 + e[0].charCodeAt(i)) % 360;
  return [e[0], 'hsl(' + h + ',70%,58%)', e[1]].concat(e.slice(2));
}

if (typeof document === 'undefined') module.exports = { move: move, retryDelay: retryDelay, norm: norm, layout: layout, scrollFor: scrollFor, valid: valid, toggled: toggled, withColor: withColor, COLS: COLS, VIEW_H: VIEW_H };
else (function () {
  var DIGIT_MS = 1200, ZAP_MS = 150, HOLD_MS = 600, LOGO_MS = 150, TOAST_MS = 2000, MAX_RESULTS = 120, BUFFER = 220;
  var COUNTRIES = [['PL', 'Polska'], ['JP', 'Japonia']];
  var $ = function (id) { return document.getElementById(id); };
  var ui = { name: $('name'), status: $('status'), clock: $('clock'), list: $('list'), toast: $('toast') };
  function load(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } }
  function save(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }

  var favs = load('favs'), cur = load('now'), country = load('country');
  favs = Array.isArray(favs) ? favs.filter(valid) : STATIONS.slice();
  // Do 1.1.3 zapisywany był numer stacji.
  if (!valid(cur)) cur = STATIONS[load('station')] || favs[0] || STATIONS[0];
  if (!COUNTRIES.some(function (c) { return c[0] === country; })) country = 'PL';
  var playing = false, mirror = 0, round = 0, digits = '', stream = null, query = '';
  var tRetry, tZap, tDigit, tHold, tLogo, tToast, tSearch;
  var rows = [], live = {}, at = { r: 0, c: 0 }, scroll = 0, logos = {}, search = {}, loading = {};

  function status(t, on) { ui.status.textContent = t; document.body.classList.toggle('live', !!on); }
  function toast(t) {
    ui.toast.textContent = t;
    ui.toast.classList.add('on');
    clearTimeout(tToast);
    tToast = setTimeout(function () { ui.toast.classList.remove('on'); }, TOAST_MS);
  }
  function same(a, b) { return a[URL0] === b[URL0]; }
  function isFav(s) { return favs.some(function (f) { return same(f, s); }); }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text) e.textContent = text;
    return e;
  }

  // --- Lista: w DOM są tylko wiersze w pobliżu ekranu ---
  var input = el('input');
  input.type = 'search';
  input.placeholder = 'Szukaj stacji';
  input.setAttribute('aria-label', 'Szukaj stacji');
  function tile(s, i, row) {
    var d = el('div', 's'), b = el('b', '', s[0]), t = el('span', '', (row.fav ? row.fav + i + '  ' : isFav(s) ? '★ ' : '') + s[0]);
    d.style.setProperty('--c', s[1]);
    if (s[0].length > 20) d.classList.add('long');
    if (same(s, cur)) d.classList.add('play');
    d.append(b, t);
    d.station = s;
    if (logos[s[2]] === 1) showLogo(d);
    return d;
  }
  function showLogo(d) {
    var img = new Image(), src = d.station[2];
    img.alt = '';
    img.referrerPolicy = 'no-referrer';
    img.decoding = 'async';
    img.onload = function () {
      if (img.naturalWidth < 24 || img.naturalHeight < 16) { logos[src] = 2; return; } // pusty piksel zamiast logo
      logos[src] = 1;
      if (d.firstChild.tagName === 'B') d.replaceChild(img, d.firstChild);
    };
    img.onerror = function () { logos[src] = 2; };
    img.src = src;
  }
  // Loga dopiero, gdy przewijanie stanie.
  function loadLogos() {
    for (var r in live) if (rows[r].type === 'tiles') live[r].childNodes.forEach(function (d) {
      if (d.station[2] && !logos[d.station[2]] && !d.asked) { d.asked = true; showLogo(d); }
    });
  }
  function build(r) {
    var row = rows[r], e = el('div', 'row ' + row.type);
    e.style.top = row.y + 'px';
    if (row.type === 'head') e.textContent = row.title;
    else if (row.type === 'bar') {
      e.append(input);
      COUNTRIES.forEach(function (c) { e.append(el('div', 'btn' + (c[0] === country ? ' on' : ''), c[1])); });
    } else row.items.forEach(function (s, i) { e.append(tile(s, i, row)); });
    return e;
  }
  function paint() {
    var r, row;
    for (r in live) if (r > 0 && (rows[r].y + rows[r].h < scroll - BUFFER || rows[r].y > scroll + VIEW_H + BUFFER)) { live[r].remove(); delete live[r]; }
    for (r = 0; r < rows.length; r++) {
      row = rows[r];
      if (row.y > scroll + VIEW_H + BUFFER) break;
      if (!live[r] && (r === 0 || row.y + row.h >= scroll - BUFFER)) ui.list.append(live[r] = build(r));
    }
    ui.list.style.transform = 'translateY(' + -scroll + 'px)';
    clearTimeout(tLogo);
    tLogo = setTimeout(loadLogos, LOGO_MS);
  }
  function focusEl() { return live[at.r] && live[at.r].childNodes[at.c]; }
  function setFocus(p) {
    var e = focusEl();
    if (e) e.classList.remove('focus');
    at = p;
    scroll = scrollFor(rows, at.r, scroll);
    paint();
    if (e = focusEl()) e.classList.add('focus');
  }
  function groups(c) {
    return ((window.CATALOG || {})[c] || []).map(function (g) { return { title: g[0], items: g.items || (g.items = g[1].map(withColor)) }; });
  }
  // Indeks wyszukiwarki budowany raz na zestaw katalogów.
  function all() {
    var key = Object.keys(window.CATALOG || {}).join();
    if (search.key !== key) {
      var list = STATIONS.slice();
      COUNTRIES.forEach(function (c) { groups(c[0]).forEach(function (g) { list = list.concat(g.items); }); });
      search = { key: key, list: list.map(function (s) { return { s: s, t: norm(s[0]) }; }) };
    }
    return favs.map(function (s) { return { s: s, t: norm(s[0]) }; }).concat(search.list);
  }
  function sections() {
    var q = norm(query).trim();
    if (q) {
      var seen = {}, hits = [], words = q.split(/\s+/);
      all().forEach(function (x) {
        if (hits.length < MAX_RESULTS && !seen[x.s[URL0]] && words.every(function (w) { return x.t.indexOf(w) >= 0; })) { seen[x.s[URL0]] = 1; hits.push(x.s); }
      });
      return [{ title: hits.length ? 'Wyniki: ' + hits.length + (hits.length === MAX_RESULTS ? ' (pierwsze)' : '') : 'Nic nie znaleziono', items: hits }];
    }
    var out = [{ title: favs.length ? '' : 'Brak ulubionych. Przytrzymaj OK na stacji, aby ją dodać.', items: favs, fav: true }];
    if (country === 'PL') out.push({ title: 'Popularne', items: STATIONS });
    return out.concat(groups(country));
  }
  function home() { for (var r = 1; r < rows.length; r++) if (rows[r].items.length) return r; return 0; }
  // keep: true zostaje w tym samym miejscu ekranu, 'bar' zostaje na wyszukiwarce, false wraca na początek.
  function rebuild(keep) {
    var old = rows[at.r], anchor = old && old.items[at.c], shift = old ? old.y - scroll : 0, p = null, r;
    for (r in live) if (r > 0 || keep !== 'bar') { live[r].remove(); delete live[r]; }
    rows = layout(sections(), ['q'].concat(COUNTRIES.map(function (c) { return c[0]; })));
    if (keep === 'bar') { scroll = 0; return setFocus({ r: 0, c: at.c }); }
    if (keep && old && old.type === 'tiles' && !old.fav) rows.forEach(function (row, i) {
      var c = row.fav ? -1 : row.items.indexOf(anchor);
      if (!p && c >= 0) p = { r: i, c: c };
    });
    if (keep && !p) p = { r: Math.min(at.r, rows.length - 1), c: at.c };
    if (!p || !rows[p.r].items.length) p = { r: home(), c: 0 };
    p.c = Math.min(p.c, rows[p.r].items.length - 1);
    if (keep) scroll = Math.max(0, rows[p.r].y - shift);
    else scroll = rows[p.r - 1] && rows[p.r - 1].type === 'head' ? rows[p.r - 1].y : rows[p.r].y;
    setFocus(p);
  }
  function loadCatalog(c, then) {
    if ((window.CATALOG || {})[c]) return then();
    if (loading[c]) { loading[c].push(then); return; }
    loading[c] = [then];
    var s = el('script');
    s.src = 'catalog-' + c.toLowerCase() + '.js';
    s.onload = s.onerror = function () {
      var l = loading[c];
      delete loading[c];
      l.forEach(function (f) { f(); });
    };
    document.head.append(s);
  }
  function pickCountry(c) {
    country = c;
    save('country', c);
    loadCatalog(c, function () {
      if (country !== c) return;
      query = input.value = '';
      rebuild(false);
      // Skok do pierwszej sekcji pod ulubionymi, z nagłówkiem u góry.
      for (var r = 1; r < rows.length; r++) if (rows[r].type === 'tiles' && !rows[r].fav) { scroll = rows[r - 1].y; return setFocus({ r: r, c: 0 }); }
    });
  }
  function openSearch() {
    COUNTRIES.forEach(function (c) { loadCatalog(c[0], function () { if (query.trim() && document.activeElement === input) rebuild('bar'); }); });
    input.focus();
  }
  input.addEventListener('input', function () {
    clearTimeout(tSearch);
    tSearch = setTimeout(function () { query = input.value; rebuild('bar'); }, 80);
  });
  function leaveSearch() {
    clearTimeout(tSearch);
    input.blur();
    if (query !== input.value) { query = input.value; rebuild('bar'); }
    if (query.trim() && rows.length > 2) setFocus({ r: home(), c: 0 });
  }
  function clearSearch() { clearTimeout(tSearch); query = input.value = ''; input.blur(); rebuild(false); }

  // --- Odtwarzanie ---
  function select(s) {
    for (var r in live) if (rows[r].type === 'tiles') live[r].childNodes.forEach(function (d) { d.classList.toggle('play', same(d.station, s)); });
    cur = s;
    ui.name.textContent = s[0];
    document.body.style.setProperty('--c', s[1]);
  }
  // Zrywa połączenie, zamiast zostawiać stary bufor.
  function drop() {
    clearTimeout(tRetry); clearTimeout(tZap); tZap = 0;
    if (stream) { stream.stop(); stream = null; }
  }
  function connect() {
    drop();
    status('Łączenie…');
    stream = playStream(cur[URL0 + mirror], {
      playing: function () { round = 0; status('Na żywo', true); },
      waiting: function () { status('Buforowanie…'); },
      fail: fail
    });
  }
  function fail() {
    if (!playing) return;
    drop();
    var wait = 100;
    if (++mirror >= cur.length - URL0) {
      mirror = 0;
      wait = retryDelay(round++);
      status('Brak sygnału, ponawiam…');
    }
    tRetry = setTimeout(connect, wait);
  }
  function play(s) {
    select(s);
    mirror = round = 0;
    playing = true;
    save('now', s);
    connect();
  }
  function stop() { playing = false; drop(); suspendAudio(); status('Zatrzymano'); }
  function toggle() { if (playing) stop(); else play(cur); }
  function item() { return rows[at.r].items[at.c]; }
  function ok() {
    var s = item();
    if (rows[at.r].type === 'bar') { if (at.c) pickCountry(s); else openSearch(); }
    else if (same(s, cur)) toggle();
    else play(s);
  }
  function favorite() {
    if (rows[at.r].type !== 'tiles') return;
    var s = item();
    favs = toggled(favs, s);
    save('favs', favs);
    toast(isFav(s) ? '★ Dodano: ' + s[0] : 'Usunięto: ' + s[0]);
    rebuild(true);
  }
  // CH przełącza ulubione. Seria CH+ łączy się dopiero z ostatnią stacją.
  function zap(d) {
    if (!favs.length) return;
    var i = -1;
    favs.forEach(function (f, k) { if (same(f, cur)) i = k; });
    var s = favs[i < 0 ? (d > 0 ? 0 : favs.length - 1) : (i + d + favs.length) % favs.length];
    select(s);
    drop();
    status('Łączenie…');
    tZap = setTimeout(play, ZAP_MS, s);
  }
  function tune() {
    var s = favs[Number(digits) - 1];
    digits = '';
    if (s) play(s); else status('Nie ma takiej stacji', playing);
  }
  function digit(d) {
    clearTimeout(tDigit);
    digits += d;
    status('Stacja ' + digits, playing);
    if (digits.length > 1 || Number(digits) * 10 > favs.length) tune(); else tDigit = setTimeout(tune, DIGIT_MS);
  }
  function back() {
    if (query) return clearSearch();
    if (at.r !== home() || scroll > rows[home()].y) { scroll = rows[home()].y; return setFocus({ r: home(), c: 0 }); }
    if (window.tizen) { stop(); tizen.application.getCurrentApplication().exit(); }
  }
  function tick() {
    var d = new Date();
    ui.clock.textContent = ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
    setTimeout(tick, 60000 - Date.now() % 60000 + 50);
  }

  document.addEventListener('keydown', function (e) {
    var k = e.keyCode, typing = document.activeElement === input;
    // Klawiatura TV: 65376 gotowe, 65385 anuluj.
    if (typing) {
      if (k === 13 || k === 65376 || k === 40 || k === 65385) { leaveSearch(); e.preventDefault(); }
      else if (k === 10009 || k === 27) { if (query || input.value) clearSearch(); else input.blur(); e.preventDefault(); }
      return;
    }
    if (k === 427 || k === 33) zap(1);
    else if (k === 428 || k === 34) zap(-1);
    else if (k === 10252 || k === 179) toggle();
    else if (k === 415) { if (!playing) play(cur); }
    else if (k === 19 || k === 413) { if (playing) stop(); }
    else if (k >= 37 && k <= 40) { clearTimeout(tHold); tHold = 0; setFocus(move(rows, at, k)); }
    else if (k >= 48 && k <= 57) digit(String(k - 48));
    else if (k === 405) { if (!e.repeat) favorite(); }
    else if (k === 10009 || k === 27) back();
    // OK: krótko gra, przytrzymanie zmienia ulubione. Działa dopiero puszczenie klawisza.
    else if (k === 13) { if (!tHold && !e.repeat) tHold = setTimeout(function () { tHold = -1; favorite(); }, HOLD_MS); }
    else return;
    e.preventDefault();
  });
  document.addEventListener('keyup', function (e) {
    if (e.keyCode !== 13) return;
    var short = tHold > 0;
    clearTimeout(tHold);
    tHold = 0;
    if (short && document.activeElement !== input) ok();
  });
  // Pilot w trybie wskaźnika i mysz w emulatorze.
  ui.list.addEventListener('click', function (e) {
    for (var r in live) for (var c = 0; c < live[r].childNodes.length; c++) if (live[r].childNodes[c].contains(e.target) && rows[r].items.length) {
      setFocus({ r: Number(r), c: c });
      return ok();
    }
  });
  // Zmierzone na TV (Tizen 10): wygaszacz odbiera tylko fokus i aplikacja zostaje "visible", więc radio gra.
  // "hidden" oznacza Home albo inną aplikację. Nie da się ich odróżnić, więc milkniemy od razu,
  // żeby nie grać razem np. z YouTube. Po powrocie wracamy do stacji na żywo.
  var resume = false;
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) {
      resume = playing || !!tZap;
      clearTimeout(tDigit);
      clearTimeout(tHold);
      tHold = 0;
      digits = '';
      if (resume) stop();
    } else if (resume) { resume = false; play(cur); }
  });
  if (window.tizen) try {
    tizen.tvinputdevice.registerKeyBatch(['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', 'ChannelUp', 'ChannelDown', 'MediaPlayPause', 'MediaPlay', 'MediaPause', 'MediaStop', 'ColorF2Yellow']);
  } catch (e) { console.warn('registerKeyBatch', e.message); }

  // Uchwyt dla testów przez debugger.
  window.radio = {
    play: function (i) { play(STATIONS[i]); }, playEntry: play, stop: stop,
    state: function () {
      return { cur: cur[0], at: at, focus: rows[at.r].type === 'tiles' ? item()[0] : item(), playing: playing, mirror: mirror, ahead: stream ? +stream.ahead().toFixed(1) : null,
        status: ui.status.textContent, favs: favs.length, query: query, country: country, rows: rows.length, live: Object.keys(live).length, scroll: scroll };
    }
  };
  // Wersja z zainstalowanego pakietu, nie z kodu: pokazuje, czy aktualizacja naprawdę weszła.
  try { $('version').textContent = 'v' + tizen.application.getAppInfo().version; } catch (e) {}
  tick();
  rebuild(false);
  play(cur);
  // Najpierw dźwięk i ulubione, katalog zaraz potem.
  setTimeout(function () { loadCatalog(country, function () { if (!query) rebuild(at.r > 0); }); }, 300);
})();
