'use strict';
/* Angle — stima l'angolo in gradi. Implementazione originale PewPlay:
   goniometro su canvas, due modi (giro completo / mezzo giro), quattro
   tentativi con indizi caldo-freddo, serie e record salvati sul dispositivo.
   HUD senza barre: modalità alto-sinistra, serie/punteggio grandi
   alto-centro, fullscreen rosso alto-destra anche in menu. */

var $ = function (id) { return document.getElementById(id); };
var PREFIX = 'angle:';
var MODES = {
  full: { max: 359, label: 'Full Turn' },
  half: { max: 180, label: 'Half Turn' }
};
var MAX_TRIES = 4;
var POINTS = [100, 75, 50, 25];
/* Fasce di indizio: distanza in gradi -> nome, simbolo (non solo colore) */
var BANDS = [
  { upTo: 5,   key: 'boiling',  name: 'Boiling',  mark: '●●●' },
  { upTo: 10,  key: 'hot',      name: 'Hot',      mark: '●●' },
  { upTo: 25,  key: 'warm',     name: 'Warm',     mark: '●' },
  { upTo: 50,  key: 'cool',     name: 'Cool',     mark: '○' },
  { upTo: 90,  key: 'cold',     name: 'Cold',     mark: '○○' },
  { upTo: 999, key: 'freezing', name: 'Freezing', mark: '○○○' }
];

function load(key, fallback) {
  try {
    var v = localStorage.getItem(PREFIX + key);
    return v === null ? fallback : JSON.parse(v);
  } catch (e) { return fallback; }
}
function save(key, value) {
  try { localStorage.setItem(PREFIX + key, JSON.stringify(value)); } catch (e) { /* pieno o bloccato */ }
}

var state = {
  mode: 'full',
  angle: 0,          /* risposta del turno, in gradi */
  base: 0,           /* orientamento del raggio di partenza, in gradi */
  typed: '',
  triesLeft: MAX_TRIES,
  guesses: [],
  over: false,
  paused: false,
  revealed: false,
  score: 0,
  guides: load('guides', true),
  muted: load('muted', false),
  streak: { full: load('streak-full', 0), half: load('streak-half', 0) },
  best: { full: load('best-full', 0), half: load('best-half', 0) },
  solved: load('solved', 0),
  rounds: load('rounds', 0)
};

/* ---------- audio da codice ---------- */
var audioCtx = null;
function tone(freq, dur, delay, type) {
  if (state.muted) return;
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    var t = audioCtx.currentTime + (delay || 0);
    var osc = audioCtx.createOscillator(), gain = audioCtx.createGain();
    osc.type = type || 'sine';
    osc.frequency.setValueAtTime(freq, t);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.16, t + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(gain); gain.connect(audioCtx.destination);
    osc.start(t); osc.stop(t + dur + 0.05);
  } catch (e) { /* niente audio */ }
}
function sndKey() { tone(660, 0.07, 0, 'triangle'); }
function sndBad() { tone(196, 0.16, 0, 'triangle'); tone(165, 0.2, 0.09, 'triangle'); }
function sndNear() { tone(880, 0.12, 0, 'triangle'); tone(1175, 0.16, 0.09, 'triangle'); }
function sndWin() { [523, 659, 784, 1047].forEach(function (f, i) { tone(f, 0.22, i * 0.1, 'triangle'); }); }
function sndLose() { [392, 330, 262].forEach(function (f, i) { tone(f, 0.24, i * 0.13, 'triangle'); }); }

/* ---------- goniometro su canvas ---------- */
var canvas = $('board'), ctx = canvas.getContext('2d');
var reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function palette() {
  var light = document.documentElement.getAttribute('data-theme') === 'light';
  return light ? {
    bg1: '#f2f8f4', bg2: '#dcebe4', ring: '#7fb3a8', tick: '#5d968c', guide: 'rgba(29,122,114,.45)',
    wedge: 'rgba(255,90,74,.20)', arc: '#e5483a', base: '#1d8a80',
    ray: '#c78f0a', vertex: '#123a40', vertexRing: '#ffffff', label: '#123a40', dot: 'rgba(18,58,64,.10)'
  } : {
    bg1: '#17545c', bg2: '#0b2429', ring: '#2c6b72', tick: '#4b9296', guide: 'rgba(140,210,200,.40)',
    wedge: 'rgba(255,107,94,.22)', arc: '#ff6b5e', base: '#2ea8a0',
    ray: '#f2c14e', vertex: '#ffffff', vertexRing: '#0f2e33', label: '#ffffff', dot: 'rgba(255,255,255,.07)'
  };
}
function fitCanvas() {
  var wrap = $('board-wrap');
  var size = Math.max(180, Math.floor(Math.min(wrap.clientWidth, wrap.clientHeight)));
  var dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.style.width = size + 'px';
  canvas.style.height = size + 'px';
  canvas.width = Math.round(size * dpr);
  canvas.height = Math.round(size * dpr);
  draw();
}
function point(cx, cy, r, deg) {
  var a = deg * Math.PI / 180;
  return [cx + r * Math.cos(a), cy - r * Math.sin(a)];
}
function draw() {
  var w = canvas.width, h = canvas.height;
  if (!w) return;
  var p = palette();
  var cx = w / 2, cy = h / 2, R = Math.min(w, h) * 0.42;
  ctx.clearRect(0, 0, w, h);
  ctx.lineCap = 'round';
  var bg = ctx.createRadialGradient(cx, cy, R * 0.1, cx, cy, R * 1.55);
  bg.addColorStop(0, p.bg1); bg.addColorStop(1, p.bg2);
  ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h);
  /* griglia di punti tenue: il campo è pieno, non vuoto */
  ctx.fillStyle = p.dot;
  var step = R * 0.16;
  for (var gx = step / 2; gx < w; gx += step)
    for (var gy = step / 2; gy < h; gy += step) {
      ctx.beginPath(); ctx.arc(gx, gy, Math.max(1.4, R * 0.006), 0, Math.PI * 2); ctx.fill();
    }
  /* anello interno del goniometro */
  ctx.strokeStyle = p.ring; ctx.lineWidth = Math.max(1.5, R * 0.008);
  ctx.beginPath(); ctx.arc(cx, cy, R * 0.82, 0, Math.PI * 2); ctx.stroke();

  /* anello del goniometro e tacche ogni 30 gradi */
  ctx.strokeStyle = p.ring; ctx.lineWidth = Math.max(2, R * 0.012);
  ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.stroke();
  ctx.strokeStyle = p.tick;
  for (var t = 0; t < 360; t += 10) {
    var major = t % 30 === 0;
    var a1 = point(cx, cy, R * (major ? 0.925 : 0.96), state.base + t);
    var a2 = point(cx, cy, R, state.base + t);
    ctx.lineWidth = Math.max(major ? 2 : 1.2, R * (major ? 0.014 : 0.007));
    ctx.beginPath(); ctx.moveTo(a1[0], a1[1]); ctx.lineTo(a2[0], a2[1]); ctx.stroke();
  }

  /* guide a 90/180/270 gradi dal raggio di partenza */
  if (state.guides) {
    ctx.strokeStyle = p.guide; ctx.lineWidth = Math.max(2, R * 0.012);
    ctx.setLineDash([R * 0.05, R * 0.045]);
    [90, 180, 270].forEach(function (g) {
      if (state.mode === 'half' && g === 270) return;
      var e = point(cx, cy, R * 0.97, state.base + g);
      ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(e[0], e[1]); ctx.stroke();
    });
    ctx.setLineDash([]);
  }

  var start = state.base, end = state.base + state.angle;
  var arcR = R * 0.62;

  /* spicchio dell'angolo (sweep antiorario = angoli canvas negativi) */
  if (state.angle > 0) {
    var wg = ctx.createRadialGradient(cx, cy, R * 0.05, cx, cy, arcR);
    wg.addColorStop(0, 'rgba(255,107,94,.34)'); wg.addColorStop(1, p.wedge);
    ctx.fillStyle = wg;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, arcR, -start * Math.PI / 180, -end * Math.PI / 180, true);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = p.arc; ctx.lineWidth = Math.max(4, R * 0.035);
    ctx.beginPath();
    ctx.arc(cx, cy, arcR, -start * Math.PI / 180, -end * Math.PI / 180, true);
    ctx.stroke();
  } else {
    var dot = point(cx, cy, arcR, start);
    ctx.fillStyle = p.arc;
    ctx.beginPath(); ctx.arc(dot[0], dot[1], Math.max(5, R * 0.035), 0, Math.PI * 2); ctx.fill();
  }

  /* i due raggi: partenza verde acqua, arrivo oro */
  var rayW = Math.max(5, R * 0.045);
  var b = point(cx, cy, R * 1.02, start);
  ctx.strokeStyle = p.base; ctx.lineWidth = rayW;
  ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(b[0], b[1]); ctx.stroke();
  var e2 = point(cx, cy, R * 1.02, end);
  ctx.strokeStyle = p.ray;
  ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(e2[0], e2[1]); ctx.stroke();

  /* vertice */
  ctx.fillStyle = p.vertex; ctx.strokeStyle = p.vertexRing;
  ctx.lineWidth = Math.max(2, R * 0.016);
  ctx.beginPath(); ctx.arc(cx, cy, Math.max(6, R * 0.045), 0, Math.PI * 2);
  ctx.fill(); ctx.stroke();

  /* risposta rivelata a fine turno */
  if (state.revealed) {
    ctx.fillStyle = p.label;
    ctx.font = '800 ' + Math.round(R * 0.34) + 'px system-ui, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(state.angle + '°', cx, cy + R * 0.02);
  }
}

/* ---------- interfaccia ---------- */
function bandFor(diff) {
  for (var i = 0; i < BANDS.length; i++) if (diff <= BANDS[i].upTo) return BANDS[i];
  return BANDS[BANDS.length - 1];
}
function refreshStats() {
  $('hud-mode-name').textContent = MODES[state.mode].label;
  $('sb-range').textContent = '0°–' + MODES[state.mode].max + '°';
  $('streak').textContent = state.streak[state.mode];
  $('best').textContent = state.best[state.mode];
  $('score').textContent = state.score;
}
function refreshGuess() {
  $('guess-num').textContent = state.typed === '' ? '–' : state.typed;
  $('guess').setAttribute('aria-label',
    state.typed === '' ? 'Your guess, empty' : 'Your guess: ' + state.typed + ' degrees');
}
function refreshTries() {
  var box = $('tries'); box.innerHTML = '';
  for (var i = 0; i < MAX_TRIES; i++) {
    var d = document.createElement('span');
    d.className = 'dot' + (i < MAX_TRIES - state.triesLeft ? ' used' : '');
    box.appendChild(d);
  }
  box.setAttribute('aria-label', state.triesLeft + ' of ' + MAX_TRIES + ' attempts left');
}
function setMsg(text) { $('msg').textContent = text; }
function addChip(guess, band) {
  var li = document.createElement('li');
  li.className = 'band-' + band.key;
  li.innerHTML = '';
  li.appendChild(document.createTextNode(guess + '° '));
  var small = document.createElement('small');
  small.textContent = band.mark + ' ' + band.name;
  li.appendChild(small);
  $('chips').appendChild(li);
}
function refreshRecord() {
  var parts = [];
  if (state.best.full) parts.push('Full Turn best streak: ' + state.best.full);
  if (state.best.half) parts.push('Half Turn best streak: ' + state.best.half);
  if (state.rounds) parts.push('Solved ' + state.solved + ' of ' + state.rounds + ' angles');
  $('record').textContent = parts.join('  ·  ');
}
function refreshSound() {
  $('btn-sound').setAttribute('aria-pressed', String(!state.muted));
  $('btn-sound').setAttribute('aria-label', state.muted ? 'Sound off' : 'Sound on');
  $('btn-sound').querySelector('.wave').style.opacity = state.muted ? '0.25' : '1';
}
function refreshGuides() {
  $('btn-guides').textContent = state.guides ? 'Guides on' : 'Guides off';
  $('btn-guides').setAttribute('aria-pressed', String(state.guides));
}
function setInputEnabled(on) {
  $('btn-check').disabled = !on;
  var keys = $('keypad').querySelectorAll('button');
  for (var i = 0; i < keys.length; i++) keys[i].disabled = !on;
  $('btn-skip').disabled = !on;
}

/* ---------- flusso di gioco ---------- */
function newRound() {
  var max = MODES[state.mode].max;
  state.angle = Math.floor(Math.random() * (max + 1));
  state.base = Math.floor(Math.random() * 360);
  state.typed = '';
  state.triesLeft = MAX_TRIES;
  state.guesses = [];
  state.over = false;
  state.revealed = false;
  $('chips').innerHTML = '';
  setMsg('Four guesses. Boiling means within 5°.');
  refreshGuess(); refreshTries(); refreshStats();
  setInputEnabled(true);
  fitCanvas();
}
function startMode(mode) {
  state.mode = mode;
  state.score = 0;
  $('start').classList.add('hidden');
  $('play').classList.remove('hidden');
  $('btn-pause').classList.remove('hidden');
  hideOverlay();
  newRound();
}
function toMenu() {
  state.paused = false;
  hideOverlay();
  $('play').classList.add('hidden');
  $('btn-pause').classList.add('hidden');
  $('start').classList.remove('hidden');
  $('start').scrollTop = 0;
  refreshRecord();
}
function persistStreak() {
  save('streak-' + state.mode, state.streak[state.mode]);
  save('best-' + state.mode, state.best[state.mode]);
}
function endRound(solved, skipped) {
  state.over = true;
  state.revealed = true;
  state.rounds += 1;
  if (solved) state.solved += 1;
  save('solved', state.solved); save('rounds', state.rounds);
  if (!solved) state.streak[state.mode] = 0;
  persistStreak();
  refreshStats(); setInputEnabled(false); draw();
  var wait = reducedMotion ? 60 : 750;
  setTimeout(function () {
    if (solved) {
      var used = MAX_TRIES - state.triesLeft;
      showOverlay('Solved in ' + used + (used === 1 ? ' guess' : ' guesses'),
        'It was ' + state.angle + '°. Streak: ' + state.streak[state.mode] +
        ' (best ' + state.best[state.mode] + '). Score: ' + state.score + '.',
        'Next angle', newRound);
    } else {
      showOverlay(skipped ? 'Skipped' : 'Out of guesses',
        'It was ' + state.angle + '°. Your streak starts again from zero — ' +
        'best in ' + MODES[state.mode].label + ': ' + state.best[state.mode] + '.',
        'Next angle', newRound);
    }
  }, wait);
}
function shakeGuess() {
  var g = $('guess');
  g.classList.remove('shake');
  void g.offsetWidth;
  g.classList.add('shake');
}
function check() {
  if (state.over || state.paused) return;
  if (state.typed === '') { setMsg('Type a guess first.'); shakeGuess(); return; }
  var guess = parseInt(state.typed, 10);
  var max = MODES[state.mode].max;
  if (guess > max) {
    setMsg('Too big: ' + MODES[state.mode].label + ' goes up to ' + max + '°.');
    shakeGuess(); sndBad(); return;
  }
  if (state.guesses.indexOf(guess) !== -1) {
    setMsg('You already tried ' + guess + '°.'); shakeGuess(); return;
  }
  state.guesses.push(guess);
  state.triesLeft -= 1;
  state.typed = '';
  refreshGuess(); refreshTries();

  if (guess === state.angle) {
    var pts = POINTS[MAX_TRIES - state.triesLeft - 1];
    state.score += pts;
    state.streak[state.mode] += 1;
    if (state.streak[state.mode] > state.best[state.mode]) {
      state.best[state.mode] = state.streak[state.mode];
    }
    setMsg('Exactly right: ' + guess + '°! +' + pts + ' points.');
    sndWin();
    endRound(true, false);
    return;
  }
  var band = bandFor(Math.abs(guess - state.angle));
  addChip(guess, band);
  if (band.key === 'boiling' || band.key === 'hot') sndNear(); else sndBad();
  if (state.triesLeft === 0) {
    setMsg(band.name + ' — but that was the last guess.');
    sndLose();
    endRound(false, false);
  } else {
    setMsg(band.mark + ' ' + band.name + '! ' + state.triesLeft +
      (state.triesLeft === 1 ? ' guess' : ' guesses') + ' left.');
  }
}
function skip() {
  if (state.over || state.paused) return;
  setMsg('Skipped. It was ' + state.angle + '°.');
  sndLose();
  endRound(false, true);
}
function pressKey(k) {
  if (state.over || state.paused) return;
  if (k === 'back') state.typed = state.typed.slice(0, -1);
  else if (k === 'clear') state.typed = '';
  else if (state.typed.length < 3) {
    if (state.typed === '0') state.typed = k;
    else state.typed += k;
  } else { shakeGuess(); return; }
  sndKey();
  refreshGuess();
}

/* ---------- pannello pausa / fine ---------- */
var overlayAction = null;
function showOverlay(eyebrow, text, primaryLabel, action) {
  $('ov-title').textContent = eyebrow;
  $('ov-text').textContent = text;
  $('ov-primary').textContent = primaryLabel;
  overlayAction = action;
  $('overlay').classList.remove('hidden');
  $('ov-primary').focus();
}
function hideOverlay() { $('overlay').classList.add('hidden'); overlayAction = null; }
function pause() {
  if (state.over || $('play').classList.contains('hidden')) return;
  state.paused = true;
  showOverlay('Paused', 'The angle is hidden while you pause. ' +
    'Streak: ' + state.streak[state.mode] + ' · Score: ' + state.score + '.',
    'Resume', function () { state.paused = false; hideOverlay(); });
}

/* ---------- eventi ---------- */
$('btn-full').addEventListener('click', function () { this.blur(); startMode('full'); });
$('btn-half').addEventListener('click', function () { this.blur(); startMode('half'); });
$('btn-check').addEventListener('click', function () { this.blur(); check(); });
$('btn-skip').addEventListener('click', function () { this.blur(); skip(); });
$('btn-pause').addEventListener('click', function () { this.blur(); pause(); });
$('btn-sound').addEventListener('click', function () {
  this.blur();
  state.muted = !state.muted;
  save('muted', state.muted);
  refreshSound();
  if (!state.muted) sndKey();
});
$('btn-guides').addEventListener('click', function () {
  this.blur();
  state.guides = !state.guides;
  save('guides', state.guides);
  refreshGuides(); draw();
});
$('keypad').addEventListener('click', function (ev) {
  var btn = ev.target.closest('button');
  if (!btn || btn.disabled) return;
  btn.blur();
  pressKey(btn.getAttribute('data-k'));
});
$('ov-primary').addEventListener('click', function () {
  this.blur();
  var action = overlayAction;
  hideOverlay();
  if (action) action();
});
$('ov-secondary').addEventListener('click', function () { this.blur(); toMenu(); });

document.addEventListener('keydown', function (ev) {
  if (ev.key === ' ' || ev.key.indexOf('Arrow') === 0) ev.preventDefault();
  if (ev.key === 'Escape' && fsElement()) return; /* Esc esce dal fullscreen, niente pausa */
  var overlayOpen = !$('overlay').classList.contains('hidden');
  if (overlayOpen) {
    if (ev.key === 'Enter' || ev.key === ' ' || ev.key === 'Escape') { ev.preventDefault(); $('ov-primary').click(); }
    return;
  }
  if ($('play').classList.contains('hidden')) return;
  if (/^[0-9]$/.test(ev.key)) pressKey(ev.key);
  else if (ev.key === 'Backspace') { ev.preventDefault(); pressKey('back'); }
  else if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); check(); }
  else if (ev.key === 'Escape') {
    if (state.typed !== '') pressKey('clear');
    else pause();
  }
  else if (ev.key === 'p' || ev.key === 'P') pause();
});
document.addEventListener('visibilitychange', function () {
  if (document.hidden) pause();
});
window.addEventListener('resize', function () {
  if (!$('play').classList.contains('hidden')) fitCanvas();
});
/* il pannello laterale cresce coi chip: il canvas resta quadrato */
if (window.ResizeObserver) {
  new ResizeObserver(function () {
    if (!$('play').classList.contains('hidden')) fitCanvas();
  }).observe($('board-wrap'));
}
document.addEventListener('pewplay-theme', draw);

/* ---------- fullscreen: pulsante rosso dentro il gioco, anche in menu ----------
   Safari iPhone non ha il fullscreen degli elementi: pulsante nascosto.
   Se la richiesta viene rifiutata (iframe senza allowfullscreen) si nasconde. */
var btnFs = $('btn-fullscreen');
function fsElement() { return document.fullscreenElement || document.webkitFullscreenElement || null; }
function fsSupported() {
  var el = document.documentElement;
  return !!((document.fullscreenEnabled || document.webkitFullscreenEnabled) &&
            (el.requestFullscreen || el.webkitRequestFullscreen));
}
function syncFs() { btnFs.setAttribute('aria-label', fsElement() ? 'Exit fullscreen' : 'Enter fullscreen'); }
if (!fsSupported()) btnFs.classList.add('hidden');
document.addEventListener('fullscreenchange', syncFs);
document.addEventListener('webkitfullscreenchange', syncFs);
btnFs.addEventListener('click', function () {
  this.blur();
  try {
    var pr;
    if (fsElement()) pr = document.exitFullscreen ? document.exitFullscreen() : document.webkitExitFullscreen();
    else {
      var el = document.documentElement;
      pr = el.requestFullscreen ? el.requestFullscreen() : el.webkitRequestFullscreen();
    }
    if (pr && pr.catch) pr.catch(function () { btnFs.classList.add('hidden'); });
  } catch (err) { btnFs.classList.add('hidden'); }
});

refreshRecord();
refreshSound();
refreshGuides();
