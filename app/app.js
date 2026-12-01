'use strict';
var COLS = 6;
// Strzałki po siatce: lewo/prawo zawija całą listę, góra/dół kolumnę.
function move(i, code, n) {
  if (code === 37) return (i + n - 1) % n;
  if (code === 39) return (i + 1) % n;
  var rows = Math.ceil(n / COLS), c = i % COLS, r = Math.floor(i / COLS);
  do r = (r + (code === 40 ? 1 : rows - 1)) % rows; while (r * COLS + c >= n);
  return r * COLS + c;
}
function retryDelay(round) { return Math.min(30000, 1000 * Math.pow(2, round)); }

if (typeof document === 'undefined') module.exports = { move: move, retryDelay: retryDelay };
else (function () {
  var URL0 = 3, DIGIT_MS = 1200, ZAP_MS = 150;
  var $ = function (id) { return document.getElementById(id); };
  var ui = { name: $('name'), status: $('status'), clock: $('clock') };
  var n = STATIONS.length, saved = 0;
  try { saved = Number(localStorage.getItem('station')); } catch (e) {}
  var cur = saved >= 0 && saved < n && saved % 1 === 0 ? saved : 0;
  var focus = cur, playing = false, mirror = 0, round = 0, digits = '';
  var tRetry, tZap, tDigit, stream = null;

  var tiles = STATIONS.map(function (s, i) {
    var d = document.createElement('div'), l = document.createElement(s[2] ? 'img' : 'b'), t = document.createElement('span');
    d.className = 's';
    d.style.setProperty('--c', s[1]);
    // Loga wczytujemy z serwerów stacji (cudze znaki, nie ma ich w repozytorium); bez nich zostaje napis.
    if (s[2]) {
      l.alt = '';
      l.onerror = function () { var b = document.createElement('b'); b.textContent = s[0]; l.replaceWith(b); };
      l.referrerPolicy = 'no-referrer';
      l.decoding = 'async';
      l.src = s[2];
    } else l.textContent = s[0];
    t.textContent = (i + 1) + '  ' + s[0];
    d.append(l, t);
    d.onclick = function () { setFocus(i); ok(); };
    return d;
  });
  $('grid').append.apply($('grid'), tiles);

  function status(t, live) { ui.status.textContent = t; document.body.className = live ? 'live' : ''; }
  function setFocus(i) {
    tiles[focus].classList.remove('focus');
    focus = i;
    tiles[i].classList.add('focus');
  }
  function select(i) {
    tiles[cur].classList.remove('play');
    cur = i;
    tiles[i].classList.add('play');
    ui.name.textContent = STATIONS[i][0];
    document.body.style.setProperty('--c', STATIONS[i][1]);
  }
  // Zrywa połączenie, zamiast zostawiać stary bufor.
  function drop() {
    clearTimeout(tRetry); clearTimeout(tZap); tZap = 0;
    if (stream) { stream.stop(); stream = null; }
  }
  function live() { round = 0; status('Na żywo', true); }
  function connect() {
    drop();
    status('Łączenie…');
    stream = playStream(STATIONS[cur][URL0 + mirror], {
      playing: live,
      waiting: function () { status('Buforowanie…'); },
      fail: fail
    });
  }
  function fail() {
    if (!playing) return;
    drop();
    var wait = 100;
    if (++mirror >= STATIONS[cur].length - URL0) {
      mirror = 0;
      wait = retryDelay(round++);
      status('Brak sygnału, ponawiam…');
    }
    tRetry = setTimeout(connect, wait);
  }

  function play(i) {
    select(i);
    mirror = round = 0;
    playing = true;
    try { localStorage.setItem('station', i); } catch (e) {}
    connect();
  }
  function stop() { playing = false; drop(); suspendAudio(); status('Zatrzymano'); }
  function toggle() { if (playing) stop(); else play(cur); }
  function ok() { if (focus === cur) toggle(); else play(focus); }
  // Seria CH+ łączy się dopiero z ostatnią stacją.
  function zap(d) {
    var i = (cur + d + n) % n;
    select(i);
    setFocus(i);
    drop();
    status('Łączenie…');
    tZap = setTimeout(play, ZAP_MS, i);
  }
  function tune() {
    var i = Number(digits) - 1;
    digits = '';
    if (i >= 0 && i < n) { setFocus(i); play(i); } else status('Nie ma takiej stacji');
  }
  function digit(d) {
    clearTimeout(tDigit);
    digits += d;
    status('Stacja ' + digits);
    if (digits.length > 1 || Number(digits) * 10 > n) tune(); else tDigit = setTimeout(tune, DIGIT_MS);
  }

  function tick() {
    var d = new Date();
    ui.clock.textContent = ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
    setTimeout(tick, 60000 - Date.now() % 60000 + 50);
  }

  document.addEventListener('keydown', function (e) {
    var k = e.keyCode;
    if (k === 427 || k === 33) zap(1);
    else if (k === 428 || k === 34) zap(-1);
    else if (k === 10252 || k === 179) toggle();
    else if (k === 415) { if (!playing) play(cur); }
    else if (k === 19 || k === 413) { if (playing) stop(); }
    else if (k >= 37 && k <= 40) setFocus(move(focus, k, n));
    else if (k >= 48 && k <= 57) digit(String(k - 48));
    else if (k === 10009 && window.tizen) { stop(); tizen.application.getCurrentApplication().exit(); return; }
    else if (k === 13) ok();
    else return;
    e.preventDefault();
  });
  // Zmierzone na TV (Tizen 10): wygaszacz odbiera tylko fokus i aplikacja zostaje "visible", więc radio gra.
  // "hidden" oznacza Home albo inną aplikację. Nie da się ich odróżnić, więc milkniemy od razu,
  // żeby nie grać razem np. z YouTube. Po powrocie wracamy do stacji na żywo.
  var resume = false;
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) {
      resume = playing || !!tZap;
      clearTimeout(tDigit);
      digits = '';
      if (resume) stop();
    } else if (resume) { resume = false; play(cur); }
  });
  if (window.tizen) try {
    tizen.tvinputdevice.registerKeyBatch(['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', 'ChannelUp', 'ChannelDown', 'MediaPlayPause', 'MediaPlay', 'MediaPause', 'MediaStop']);
  } catch (e) { console.warn('registerKeyBatch', e.message); }

  // Uchwyt dla testów przez debugger.
  window.radio = {
    play: play, stop: stop,
    state: function () { return { cur: cur, focus: focus, playing: playing, mirror: mirror, ahead: stream ? +stream.ahead().toFixed(1) : null, status: ui.status.textContent }; }
  };
  // Wersja z zainstalowanego pakietu, nie z kodu: pokazuje, czy aktualizacja naprawdę weszła.
  try { $('version').textContent = 'v' + tizen.application.getAppInfo().version; } catch (e) {}
  setFocus(cur);
  tick();
  play(cur);
})();
