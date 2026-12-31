// ---------- CONFIGURACIÓN DE SONIDO (se guarda en el navegador) ----------
// Cada volumen va de 0 a 100. "general" multiplica a todos.
const SETTINGS_KEY = "cm64_settings";
const SETTINGS_DEFAULT = { general: 100, music: 100, voice: 100, sfx: 100, engine: 100 };
const settings = (() => {
  try { return Object.assign({}, SETTINGS_DEFAULT, JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}")); }
  catch (e) { return Object.assign({}, SETTINGS_DEFAULT); }
})();
function volOf(kind) { return (settings.general / 100) * (settings[kind] / 100); }
function saveSettings() { try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch (e) {} }

// Buses de WebAudio: cada tipo de sonido pasa por su propio control de volumen
const audioBuses = {};
function outBus(kind) {
  const ctx = sfxCtx;
  if (!audioBuses[kind]) {
    const g = ctx.createGain();
    g.gain.value = volOf(kind);
    g.connect(ctx.destination);
    audioBuses[kind] = g;
  }
  return audioBuses[kind];
}
// <audio> HTML: guardamos su volumen "de fábrica" y le aplicamos el ajuste
const htmlAudios = [];   // [elemento, tipo]
function regAudio(a, kind) { a.dataset.base = a.volume; htmlAudios.push([a, kind]); a.volume = Math.min(1, a.volume * volOf(kind)); return a; }
function setBaseVolume(a, v) { a.dataset.base = v; const e = htmlAudios.find((x) => x[0] === a); a.volume = Math.min(1, v * (e ? volOf(e[1]) : 1)); }
function applyVolumes() {
  for (const k in audioBuses) audioBuses[k].gain.value = volOf(k);
  for (const [a, kind] of htmlAudios) a.volume = Math.min(1, (+a.dataset.base || 0) * volOf(kind));
}


// Máquina de estados: Title -> Mode Select -> Character Select -> World Intro -> Race

const screens = {
  title: document.getElementById("screen-title"),
  mode: document.getElementById("screen-mode"),
  select: document.getElementById("screen-select"),
  mapselect: document.getElementById("screen-mapselect"),
  kartselect: document.getElementById("screen-kartselect"),
  worldintro: document.getElementById("screen-worldintro"),
  race: document.getElementById("screen-race"),
  standings: document.getElementById("screen-standings"),
  champion: document.getElementById("screen-champion"),
  online: document.getElementById("screen-online"),
  lobby: document.getElementById("screen-lobby"),
};

let state = "title";
let modeIndex = 0; // 0 = 1 jugador, 1 = 2 jugadores (pantalla dividida)
let charIndex = 0;
let cupIndex = 0;  // copa seleccionada en el MAP SELECT
let selectedCharacter = null;        // 1er jugador (compat)
let selectedCharacters = [];         // personajes elegidos (1 o 2)
let numPlayers = 1;                  // 1 o 2 jugadores
let selectingPlayer = 0;            // a quién le toca elegir (0 = J1, 1 = J2)
let playerPicks = [null, null];     // índice de personaje elegido por cada jugador
let currentRace = null;

// ---------- ANALÍTICA (Google Tag Manager / dataLayer) ----------
// Empuja un evento al dataLayer para medir cómo se juega (no solo visitas).
// En GTM se crean triggers de "evento personalizado" con estos nombres.
function track(event, params) {
  try {
    window.dataLayer = window.dataLayer || [];
    window.dataLayer.push(Object.assign({ event: "cm64_" + event }, params || {}));
  } catch (_) {}
}
window.track = track;

// ¿este id de personaje es de un jugador humano? (1 o 2 jugadores)
function isHuman(id) {
  if (numPlayers > 1 && selectedCharacters.length) {
    return selectedCharacters.some((c) => c && c.id === id);
  }
  return selectedCharacter && selectedCharacter.id === id;
}

// ---------- COPAS ----------
// La copa "COLOMBIA CITY" corre todos los mundos seguidos (Gran Premio),
// incluido el Mundo 4 de Navidad. Las demás copas quedan bloqueadas
// ("próximamente") mientras se terminan de hacer.
const CUPS = [
  { name: "COLOMBIA CITY", maps: [0, 1, 2, 3], locked: false },
  { name: "COPA PARCERA", maps: [4, 5, 6, 7], locked: false },   // Monserrate, Yo Me Llamo, Ara y D1
  { name: "PRÓXIMAMENTE", maps: null, locked: true },
  { name: "PRÓXIMAMENTE", maps: null, locked: true },
];

// ---------- GRAN PREMIO: 3 mundos, puntos acumulados ----------
// Puntos por puesto (8 corredores), estilo Mario Kart.
const PLACE_POINTS = [15, 12, 10, 8, 6, 4, 2, 1];
let gp = null;         // { worldIndex, totals: {id: puntos}, lastOrder, recorded }

function startGrandPrix(mapList) {
  const totals = {};
  CHARACTERS.forEach((c) => { totals[c.id] = 0; });
  gp = {
    mapList: mapList && mapList.length ? mapList : [0],
    mapPos: 0,
    worldIndex: (mapList && mapList.length ? mapList : [0])[0],
    totals, lastOrder: null, recorded: false,
  };
}

// Suma los puntos del mundo recién corrido (se llama una sola vez por carrera)
function recordRaceResult(order) {
  hidePauseUI();                // ya cruzó la meta: no hay nada que pausar
  if (!gp || gp.recorded) return;
  order.forEach((e, i) => {
    gp.totals[e.id] = (gp.totals[e.id] || 0) + (PLACE_POINTS[i] || 0);
  });
  gp.lastOrder = order;
  gp.recorded = true;

  // Puesto del/los jugador(es) humano(s) en esta carrera
  const human = order
    .map((e, i) => ({ id: e.id, place: i + 1 }))
    .filter((e) => isHuman(e.id));
  const w = WORLDS[gp.worldIndex] || {};
  track("race_finish", {
    race_number: gp.mapPos + 1,
    world: w.name || null,
    players: numPlayers,
    player1_place: human[0] ? human[0].place : null,
    player2_place: human[1] ? human[1].place : null,
  });
}

// Orden de parrilla para la próxima carrera (ids de delante hacia atrás).
// Mundo 1: parrilla aleatoria (no siempre sale de primero).
// Mundos 2 y 3: según el orden de llegada de la carrera anterior.
function gridForCurrentRace() {
  if (gp.lastOrder && gp.lastOrder.length) {
    return gp.lastOrder.map((e) => e.id);
  }
  // aleatoria para la primera carrera
  const ids = CHARACTERS.map((c) => c.id);
  for (let i = ids.length - 1; i > 0; i--) {
    const j = (Math.random() * (i + 1)) | 0;
    [ids[i], ids[j]] = [ids[j], ids[i]];
  }
  return ids;
}

// Ranking acumulado ordenado (de más a menos puntos)
function gpRanking() {
  // solo los que corrieron este Gran Premio (no los 22 personajes del juego)
  const raced = CHARACTERS.filter((c) => (gp.totals && gp.totals[c.id] !== undefined) || isHuman(c.id));
  return (raced.length >= 3 ? raced : CHARACTERS)
    .map((c) => ({ character: c, points: gp.totals[c.id] || 0 }))
    .sort((a, b) => b.points - a.points);
}

// ---------- MÚSICA DE FONDO: pool aleatorio ----------
// Ya NO va una canción fija por mundo: en cada carrera se elige una al azar de
// todo el repertorio para que no suene siempre lo mismo. Se evita repetir la
// que acaba de sonar.
const MUSIC_POOL = [
  encodeURI("sonidos/LA PELEA CON EL DIABLO-OCTAVIO MEZA.mp3"),
  "sonidos/mundo2_full.mp3",
  "sonidos/mundo3_full.mp3",
  "sonidos/mundo4_full.mp3",
  "sonidos/extra1.mp3",
  "sonidos/extra2.mp3",
  "sonidos/extra3.mp3",
  "sonidos/extra4.mp3",
  "sonidos/la_vecina_con_antena.mp3",   // Yeison Jiménez
  "sonidos/olvidala.mp3",               // Binomio de Oro
  "sonidos/sin_sentimiento.mp3",        // Grupo Niche
  "sonidos/solo_tu.mp3",                // también entra al sorteo (y sigue fija en la tabla de campeones)
  "sonidos/la_plata.mp3",               // Diomedes Díaz
  "sonidos/amarte_mas_no_pude.mp3",     // Diomedes Díaz
  "sonidos/abelardo_gonorrea.mp3",
];
let lastMusicSrc = null; // última pista elegida (para no repetirla de seguido)
// Devuelve una pista al azar del pool, distinta de la anterior si se puede.
function pickRandomMusic() {
  const opciones = MUSIC_POOL.filter((s) => s !== lastMusicSrc);
  const lista = opciones.length ? opciones : MUSIC_POOL;
  const src = lista[(Math.random() * lista.length) | 0];
  lastMusicSrc = src;
  return src;
}
const bgMusic = new Audio(MUSIC_POOL[0]);
bgMusic.loop = false;   // al terminar una canción suena OTRA al azar (ver "ended")
bgMusic.preload = "auto";
bgMusic.volume = 0.5;
regAudio(bgMusic, "music");
let musicStarted = false;
let userPausedMusic = false; // true si el jugador la pausó a propósito
const musicBtn = document.getElementById("music-toggle");

// Volumen de la música de fondo por mundo. Los mundos 2 y 3 (índices 1 y 2)
// van un poco más bajos para que no tapen los efectos y las voces.
const WORLD_MUSIC_VOL = [0.5, 0.3, 0.3, 0.5];

// Elige una canción AL AZAR para la carrera. El worldIndex ya no decide la
// pista, solo el volumen (mundos 2 y 3 van más bajos para no tapar efectos).
// En ONLINE el host pasa `forcedSrc` para que TODA la sala oiga la misma
// canción (el invitado no elige al azar, usa la que manda el host).
function setMusicForWorld(worldIndex, forcedSrc) {
  const src = forcedSrc || pickRandomMusic();
  lastMusicSrc = src;
  setBaseVolume(bgMusic, WORLD_MUSIC_VOL[worldIndex] ?? 0.5);
  bgMusic.src = src;
  bgMusic.load();
}

// Cuando termina una canción (en menús o en carrera) arranca otra al azar
bgMusic.addEventListener("ended", () => {
  if (userPausedMusic || state === "champion") return;
  const vol = +bgMusic.dataset.base || 0.5;
  bgMusic.src = pickRandomMusic();
  setBaseVolume(bgMusic, vol);
  bgMusic.play().then(updateMusicBtn).catch(() => {});
});

// MÚSICA EN LOS MENÚS (desde la pantalla de inicio): una canción al azar que
// sigue sonando entre pantallas. Al volver de una carrera se sortea otra.
let menuMusicOn = false;
function startMenuMusic(fresh) {
  if (userPausedMusic || !audioUnlocked) return;
  if (menuMusicOn && !fresh && !bgMusic.paused) return;
  menuMusicOn = true;
  setMusicForWorld(0);
  bgMusic.play().then(updateMusicBtn).catch(() => { menuMusicOn = false; });
}

function updateMusicBtn() {
  const off = bgMusic.paused || bgMusic.muted;
  musicBtn.textContent = off ? "🔇" : "🔊";
  musicBtn.classList.toggle("muted", off);
}
// La canción SOLO suena en la carrera (no en los menús). Se llama en startRace().
function startMusic() {
  ensureSfx();
  if (userPausedMusic) return;         // si el jugador la apagó, respétalo
  musicStarted = true;
  menuMusicOn = false;
  bgMusic.currentTime = 0;             // arranca desde el inicio al empezar el mundo
  bgMusic.play().then(updateMusicBtn).catch(() => {});
}
function stopMusic() {
  bgMusic.pause();
  updateMusicBtn();
}
// "Solo Tú" (Abelardo): suena en la tabla de ganadores al final del Gran Premio
const championSong = new Audio("sonidos/solo_tu.mp3?v=1");
championSong.preload = "auto";
championSong.loop = true;
championSong.volume = 0.55;
regAudio(championSong, "music");
function startChampionSong() {
  if (userPausedMusic) return;           // si apagó la música, respétalo
  try { championSong.currentTime = 0; championSong.play().catch(() => {}); } catch (e) {}
}
function stopChampionSong() {
  if (!championSong.paused) championSong.pause();
}

function toggleMusic() {
  if (bgMusic.paused) {
    userPausedMusic = false;
    if (state === "champion") { startChampionSong(); updateMusicBtn(); return; }
    if (!bgMusic.currentSrc) setMusicForWorld(0);
    bgMusic.play().catch(() => {});
  }
  else { userPausedMusic = true; bgMusic.pause(); }
  updateMusicBtn();
}
musicBtn.addEventListener("click", (e) => { e.stopPropagation(); toggleMusic(); });
updateMusicBtn();

// ---------- SONIDO DE CHOQUE (golpe de machete, cargado por Web Audio) ----------
let sfxCtx = null;
let bumpBuffer = null;        // sonido decodificado del choque
let lastBump = 0;             // antirrebote entre golpes muy seguidos

function ensureSfx() {
  if (!sfxCtx) {
    try { sfxCtx = new (window.AudioContext || window.webkitAudioContext)(); }
    catch (e) { return null; }
    // carga y decodifica el mp3 del golpe una sola vez
    fetch("sonidos/golpe_choque.mp3")
      .then((r) => r.arrayBuffer())
      .then((ab) => sfxCtx.decodeAudioData(ab, (b) => { bumpBuffer = b; }))
      .catch(() => {});
    loadCrashBuffers();   // carga los clips de choque A/B una sola vez
    loadOneShots();       // carga rayo / rempálago / inicio / retén como buffers
  }
  if (sfxCtx.state === "suspended") sfxCtx.resume();
  return sfxCtx;
}

// ---------- CLIPS DE EVENTO POR WEBAUDIO (rayo, rempálago, inicio) ----------
// Antes eran <audio> HTML de UNA instancia: a veces no sonaban (no habían
// cargado, no se pueden solapar, o iOS limita los <audio> simultáneos).
// Cargándolos en buffers y reproduciéndolos por el AudioContext ya desbloqueado
// SIEMPRE suenan y pueden solaparse sin cortarse.
const sfxOneShots = {
  rayo:      { url: "sonidos/rayo.mp3",      vol: 0.9,  buffer: null, loading: false },
  rempalago: { url: "sonidos/rempalago.mp3", vol: 1.0,  buffer: null, loading: false },
  inicio:    { url: "sonidos/inicio.mp3",    vol: 0.95, buffer: null, loading: false },
  reten:     { url: "sonidos/reten.mp3",     vol: 1.0,  buffer: null, loading: false },
};
function loadOneShots() {
  if (!sfxCtx) return;
  Object.values(sfxOneShots).forEach((s) => {
    if (s.buffer || s.loading) return;
    s.loading = true;
    fetch(s.url)
      .then((r) => r.arrayBuffer())
      .then((ab) => sfxCtx.decodeAudioData(
        ab,
        (b) => { s.buffer = b; s.loading = false; },
        () => { s.loading = false; }
      ))
      .catch(() => { s.loading = false; });
  });
}
// Reproduce el clip por WebAudio si ya está decodificado. Devuelve true si sonó.
function playOneShot(name) {
  const s = sfxOneShots[name];
  if (!s) return false;
  const ctx = ensureSfx();
  if (!ctx || !s.buffer) return false;
  const src = ctx.createBufferSource();
  src.buffer = s.buffer;
  const g = ctx.createGain();
  g.gain.value = s.vol;
  src.connect(g).connect(outBus("sfx"));
  src.start();
  return true;
}

function playBump() {
  const ctx = ensureSfx();
  if (!ctx) return;
  const now = performance.now();
  if (now - lastBump < 60) return;   // evita solapes molestos
  lastBump = now;
  if (bumpBuffer) {
    const src = ctx.createBufferSource();
    src.buffer = bumpBuffer;
    const g = ctx.createGain();
    g.gain.value = 0.9;
    src.connect(g).connect(outBus("sfx"));
    src.start();
  }
}
window.playBump = playBump;

// ---------- PÓLVORA: estallido sintetizado (Mundo 4, Navidad) ----------
// No usa mp3: genera el "boom" grave + crepitar con ruido blanco y WebAudio,
// así cada fuego artificial suena distinto. Volumen bajo para no tapar la música.
let lastPolvora = 0;
function playPolvora() {
  const ctx = sfxCtx;                     // solo si el audio ya está activo
  if (!ctx || ctx.state !== "running") return;
  const now = performance.now();
  if (now - lastPolvora < 120) return;    // evita solapes
  lastPolvora = now;
  const t0 = ctx.currentTime;
  // "boom" grave
  const osc = ctx.createOscillator();
  osc.type = "sine";
  osc.frequency.setValueAtTime(130, t0);
  osc.frequency.exponentialRampToValueAtTime(42, t0 + 0.35);
  const bg = ctx.createGain();
  bg.gain.setValueAtTime(0.18, t0);
  bg.gain.exponentialRampToValueAtTime(0.001, t0 + 0.4);
  osc.connect(bg).connect(outBus("sfx"));
  osc.start(t0); osc.stop(t0 + 0.45);
  // crepitar: ráfaga de ruido blanco
  const dur = 0.5;
  const buf = ctx.createBuffer(1, (ctx.sampleRate * dur) | 0, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length);
  const noise = ctx.createBufferSource(); noise.buffer = buf;
  const hp = ctx.createBiquadFilter(); hp.type = "highpass"; hp.frequency.value = 1200;
  const ng = ctx.createGain();
  ng.gain.setValueAtTime(0.0, t0 + 0.05);
  ng.gain.linearRampToValueAtTime(0.12, t0 + 0.09);
  ng.gain.exponentialRampToValueAtTime(0.001, t0 + 0.5);
  noise.connect(hp).connect(ng).connect(outBus("sfx"));
  noise.start(t0 + 0.05);
}
window.playPolvora = playPolvora;

// ---------- SONIDO DE CHOQUE REAL (clip de YouTube, alterna A/B) ----------
// Suena cuando un kart se estrella. Se oye más fuerte cuanto más cerca está el
// choque del jugador y baja con la distancia (atenuación espacial).
let crashBuffers = [];        // [choqueA, choqueB] decodificados
let lastCrash = 0;            // antirrebote
function loadCrashBuffers() {
  if (!sfxCtx) return;
  ["sonidos/choqueA.mp3", "sonidos/choqueB.mp3"].forEach((url, i) => {
    fetch(url)
      .then((r) => r.arrayBuffer())
      .then((ab) => sfxCtx.decodeAudioData(ab, (b) => { crashBuffers[i] = b; }))
      .catch(() => {});
  });
}
// dist = distancia del choque al jugador (unidades de mundo). 0 = encima.
function playCrash(dist = 0) {
  const ctx = ensureSfx();
  if (!ctx) return;
  const now = performance.now();
  if (now - lastCrash < 80) return;     // evita solapes molestos
  lastCrash = now;
  const buf = crashBuffers[Math.random() < 0.5 ? 0 : 1];
  if (!buf) return;
  // Atenuación: full hasta ~6 u., se apaga hacia ~90 u. (nada más lejos)
  const FALLOFF = 90;
  let vol = 1 - Math.max(0, dist - 6) / FALLOFF;
  vol = Math.max(0, Math.min(1, vol));
  if (vol <= 0.02) return;              // demasiado lejos: ni suena
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const g = ctx.createGain();
  g.gain.value = vol * 0.95;
  src.connect(g).connect(outBus("sfx"));
  src.start();
}
window.playCrash = playCrash;

// Sonido de recoger la caja mágica (chirp sintetizado, sin archivo)
// Moneda recogida: "cling" corto de dos notas
function playCoin() {
  const ctx = ensureSfx();
  if (!ctx) return;
  const t0 = ctx.currentTime;
  [[988, 0], [1319, 0.06]].forEach(([f, d]) => {
    const o = ctx.createOscillator(); o.type = "square";
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0 + d);
    g.gain.exponentialRampToValueAtTime(0.12, t0 + d + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + d + (d ? 0.22 : 0.07));
    o.frequency.setValueAtTime(f, t0 + d);
    o.connect(g).connect(outBus("sfx"));
    o.start(t0 + d); o.stop(t0 + d + 0.25);
  });
}
window.playCoin = playCoin;

function playItem() {
  const ctx = ensureSfx();
  if (!ctx) return;
  const t0 = ctx.currentTime;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(0.3, t0 + 0.02);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.4);
  g.connect(outBus("sfx"));
  [660, 880, 1320].forEach((f, i) => {
    const o = ctx.createOscillator();
    o.type = "triangle";
    o.frequency.setValueAtTime(f, t0 + i * 0.07);
    o.connect(g);
    o.start(t0 + i * 0.07);
    o.stop(t0 + i * 0.07 + 0.1);
  });
}
window.playItem = playItem;

// Ruido blanco reutilizable (para fuego y trueno)
function noiseBurst(ctx, t0, dur, filterType, freq, gainVal) {
  const n = Math.floor(ctx.sampleRate * dur);
  const buf = ctx.createBuffer(1, n, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const flt = ctx.createBiquadFilter();
  flt.type = filterType; flt.frequency.value = freq;
  const g = ctx.createGain();
  g.gain.setValueAtTime(gainVal, t0);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  src.connect(flt).connect(g).connect(outBus("sfx"));
  src.start(t0); src.stop(t0 + dur);
}

// Disparo de caparazón (pew descendente)
function playShoot() {
  const ctx = ensureSfx(); if (!ctx) return;
  const t0 = ctx.currentTime;
  const o = ctx.createOscillator(); o.type = "square";
  o.frequency.setValueAtTime(880, t0);
  o.frequency.exponentialRampToValueAtTime(180, t0 + 0.22);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.25, t0);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.25);
  o.connect(g).connect(outBus("sfx"));
  o.start(t0); o.stop(t0 + 0.26);
}
window.playShoot = playShoot;

// Bola de fuego (whoosh con crepitar)
function playFire() {
  const ctx = ensureSfx(); if (!ctx) return;
  const t0 = ctx.currentTime;
  noiseBurst(ctx, t0, 0.35, "bandpass", 1200, 0.35);
  const o = ctx.createOscillator(); o.type = "sawtooth";
  o.frequency.setValueAtTime(320, t0);
  o.frequency.exponentialRampToValueAtTime(90, t0 + 0.3);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.2, t0);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.32);
  o.connect(g).connect(outBus("sfx"));
  o.start(t0); o.stop(t0 + 0.33);
}
window.playFire = playFire;

// Trueno / rayo: clip real de relámpago (YouTube seg 1-3)
const rayoSound = new Audio("sonidos/rayo.mp3");
rayoSound.preload = "auto";
rayoSound.volume = 0.9;
regAudio(rayoSound, "sfx");
function playThunder() {
  if (playOneShot("rayo")) return;   // WebAudio (fiable) si ya está cargado
  try { rayoSound.currentTime = 0; rayoSound.play().catch(() => {}); } catch (e) {}
}
window.playThunder = playThunder;

// REMPÁLAGO: audio extra que suena junto al trueno (YouTube short, desde seg 3)
const rempalagoSound = new Audio("sonidos/rempalago.mp3");
rempalagoSound.preload = "auto";
rempalagoSound.volume = 1.0;
regAudio(rempalagoSound, "sfx");
function playRempalago() {
  if (playOneShot("rempalago")) return;
  try { rempalagoSound.currentTime = 0; rempalagoSound.play().catch(() => {}); } catch (e) {}
}
window.playRempalago = playRempalago;

// Retén de la patria: el audio del policía que te "retiene" unos segundos.
// Igual que las voces y los demás clips: por WebAudio (fiable en celular/online),
// con el <audio> HTML solo de respaldo. Como el retén se puede CORTAR antes de
// tiempo (terminar la carrera, salir del retén), guardamos el nodo para pararlo.
const retenSound = new Audio("sonidos/reten.mp3?v=42");
retenSound.preload = "auto";
retenSound.volume = 1.0;
regAudio(retenSound, "sfx");
let retenSrc = null;   // nodo WebAudio en curso (si sonó por ahí)
function playReten() {
  stopReten();
  const ctx = (typeof ensureSfx === "function") ? ensureSfx() : null;
  const s = sfxOneShots.reten;
  if (ctx && s && s.buffer) {              // camino fiable: WebAudio
    const src = ctx.createBufferSource();
    src.buffer = s.buffer;
    const g = ctx.createGain();
    g.gain.value = s.vol;
    src.connect(g).connect(outBus("sfx"));
    src.onended = () => { if (retenSrc === src) retenSrc = null; };
    src.start();
    retenSrc = src;
    return;
  }
  if (typeof loadOneShots === "function") loadOneShots();   // deja el buffer listo
  try { retenSound.currentTime = 0; retenSound.play().catch(() => {}); } catch (e) {}  // respaldo
}
function stopReten() {
  if (retenSrc) { try { retenSrc.stop(); } catch (_) {} retenSrc = null; }
  try { retenSound.pause(); retenSound.currentTime = 0; } catch (e) {}
}
window.playReten = playReten;
window.stopReten = stopReten;

// Sonido de arranque de carrera (YouTube seg 5-8)
const startSound = new Audio("sonidos/inicio.mp3");
startSound.preload = "auto";
startSound.volume = 0.95;
regAudio(startSound, "sfx");
function playRaceStart() {
  if (playOneShot("inicio")) return;
  try { startSound.currentTime = 0; startSound.play().catch(() => {}); } catch (e) {}
}
window.playRaceStart = playRaceStart;

// Estrella: arpegio brillante tipo invencibilidad
function playStar() {
  const ctx = ensureSfx(); if (!ctx) return;
  const t0 = ctx.currentTime;
  const notes = [523, 659, 784, 1047, 1319, 1568]; // Do-Mi-Sol-Do-Mi-Sol ascendente
  notes.forEach((f, i) => {
    const o = ctx.createOscillator(); o.type = "square";
    const g = ctx.createGain();
    const t = t0 + i * 0.09;
    o.frequency.setValueAtTime(f, t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.22, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
    o.connect(g).connect(outBus("sfx"));
    o.start(t); o.stop(t + 0.19);
  });
}
window.playStar = playStar;

// ---------- MOTOR: sonido continuo de carro acelerando ----------
let engine = null;
function startEngine() {
  const ctx = ensureSfx(); if (!ctx || engine) return;
  const osc1 = ctx.createOscillator(); osc1.type = "sawtooth";
  const osc2 = ctx.createOscillator(); osc2.type = "square"; osc2.detune.value = -8;
  const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 700;
  const g = ctx.createGain(); g.gain.value = 0.0001;
  osc1.connect(lp); osc2.connect(lp); lp.connect(g); g.connect(outBus("engine"));
  osc1.start(); osc2.start();
  g.gain.setTargetAtTime(0.025, ctx.currentTime, 0.3); // fade in (volumen más bajo)
  engine = { ctx, osc1, osc2, lp, g };
}
function setEngineLevel(pct) {
  if (!engine) return;
  pct = Math.max(0, Math.min(1, pct));
  const t = engine.ctx.currentTime;
  const f = 55 + pct * 150;                 // rpm sube con la velocidad
  engine.osc1.frequency.setTargetAtTime(f, t, 0.08);
  engine.osc2.frequency.setTargetAtTime(f * 0.5, t, 0.08);
  engine.lp.frequency.setTargetAtTime(500 + pct * 1700, t, 0.1);
  engine.g.gain.setTargetAtTime(0.02 + pct * 0.03, t, 0.1); // volumen más bajo
}
function stopEngine() {
  if (!engine) return;
  const e = engine; engine = null;
  e.g.gain.setTargetAtTime(0.0001, e.ctx.currentTime, 0.15);
  setTimeout(() => { try { e.osc1.stop(); e.osc2.stop(); } catch (_) {} }, 400);
}
window.startEngine = startEngine;
window.setEngineLevel = setEngineLevel;
window.stopEngine = stopEngine;

// Activar poder (zap ascendente)
function playPowerUse() {
  const ctx = ensureSfx(); if (!ctx) return;
  const t0 = ctx.currentTime;
  const o = ctx.createOscillator(); o.type = "triangle";
  o.frequency.setValueAtTime(300, t0);
  o.frequency.exponentialRampToValueAtTime(1200, t0 + 0.18);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.2, t0);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.22);
  o.connect(g).connect(outBus("sfx"));
  o.start(t0); o.stop(t0 + 0.23);
}
window.playPowerUse = playPowerUse;

// GRANIZO: tamborileo de bolitas de hielo (ruido en ráfagas cortas)
function playHail() {
  const ctx = ensureSfx(); if (!ctx) return;
  const t0 = ctx.currentTime;
  const len = Math.floor(ctx.sampleRate * 0.03);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const hp = ctx.createBiquadFilter(); hp.type = "highpass"; hp.frequency.value = 2500;
  const g = ctx.createGain(); g.gain.value = 0.35;
  hp.connect(g).connect(outBus("sfx"));
  for (let k = 0; k < 70; k++) {
    const src = ctx.createBufferSource(); src.buffer = buf;
    src.playbackRate.value = 0.7 + Math.random() * 0.8;
    const gk = ctx.createGain(); gk.gain.value = 0.3 + Math.random() * 0.7;
    src.connect(gk).connect(hp);
    src.start(t0 + 0.15 + Math.random() * 2.2);
  }
}
window.playHail = playHail;

// "Pipipipi" (Don Ramón): cuando le pegan a alguien con un poder
const donRamonSound = new Audio("sonidos/donramon.mp3?v=1");
donRamonSound.preload = "auto";
donRamonSound.volume = 0.85;
regAudio(donRamonSound, "sfx");
function playDonRamon() {
  try { donRamonSound.currentTime = 0; donRamonSound.play().catch(() => {}); } catch (e) {}
}
window.playDonRamon = playDonRamon;

// Desbloqueo de audio: los <audio> HTML (música, trueno, rempálago, inicio)
// quedan bloqueados por el navegador hasta que haya un gesto REAL en el PC.
// Al jugar solo desde el celular ese gesto no ocurre y, por ejemplo, el trueno
// se queda mudo. Esta función "ceba" cada clip (play+pause en silencio) para
// dejarlos listos. Debe llamarse desde un gesto real (click/tecla en el PC) o
// desde el botón "activar sonido" del panel del control.
let audioUnlocked = false;
function primeAudioEl(a) {
  if (!a || !a.paused) return;
  try {
    const wasMuted = a.muted;
    a.muted = true;
    const p = a.play();
    const restore = () => { try { a.pause(); a.currentTime = 0; a.muted = wasMuted; } catch (_) {} };
    if (p && p.then) p.then(restore).catch(() => { a.muted = wasMuted; });
    else restore();
  } catch (_) {}
}
function unlockAllAudio() {
  if (audioUnlocked) return;
  const ctx = ensureSfx();
  if (ctx && ctx.state === "suspended") ctx.resume().catch(() => {});
  [rayoSound, rempalagoSound, retenSound, startSound, championSong, donRamonSound].forEach(primeAudioEl);
  // Voces de los personajes (se crean más abajo; ya existen cuando esto corre).
  if (typeof charVoices !== "undefined") Object.values(charVoices).forEach(primeAudioEl);
  // Y decodifica las voces como buffers de WebAudio para que siempre suenen.
  if (typeof loadAllVoices === "function") loadAllVoices();
  audioUnlocked = true;
  // primera interacción: arranca la música de los menús (desde el inicio)
  if (state !== "race" && state !== "champion") startMenuMusic(true);
}
window.unlockAllAudio = unlockAllAudio;

// ---------- PÚBLICO: corea bajito "¡Abelardo gonorrea, la gente no copea!" ----------
// Usa la voz del navegador (sin archivos). Suena bajito, como chiste de fondo,
// cada vez que pasas cerca de un grupo de público. Respeta el volumen de VOCES.
let crowdOn = false, crowdNext = 0, crowdVoice = null;
function pickCrowdVoice() {
  if (crowdVoice || !window.speechSynthesis) return crowdVoice;
  const vs = speechSynthesis.getVoices();
  crowdVoice = vs.find((v) => /es[-_](CO|MX|US|419)/i.test(v.lang)) || vs.find((v) => /^es/i.test(v.lang)) || null;
  return crowdVoice;
}
if (window.speechSynthesis) speechSynthesis.onvoiceschanged = () => { crowdVoice = null; pickCrowdVoice(); };
function crowdNear(on) {
  if (!window.speechSynthesis) return;
  const now = performance.now();
  if (!on) { if (crowdOn) { crowdOn = false; try { speechSynthesis.cancel(); } catch (_) {} } return; }
  const vol = volOf("voice") * 0.35;
  if (vol <= 0.01) return;
  if (now < crowdNext) return;          // espera entre cánticos (aunque se aleje y vuelva)
  crowdOn = true;
  crowdNext = now + 6500 + Math.random() * 2500;
  try {
    // dos "personas" a la vez, con tonos distintos, para que suene a coro
    [0.85, 1.25].forEach((pitch, i) => {
      const u = new SpeechSynthesisUtterance("¡Abelardo gonorrea, la gente no copea!");
      const v = pickCrowdVoice(); if (v) u.voice = v;
      u.lang = (v && v.lang) || "es-CO";
      u.volume = vol * (i ? 0.7 : 1); u.rate = 1.15; u.pitch = pitch;
      speechSynthesis.speak(u);
    });
  } catch (_) {}
}
window.crowdNear = crowdNear;

// precalienta el AudioContext (para el golpe) con la primera interacción.
// Solo los gestos REALES (isTrusted) sirven para desbloquear audio; las teclas
// sintéticas del control del celular no cuentan para el navegador.
window.addEventListener("pointerdown", (e) => { ensureSfx(); if (e.isTrusted) unlockAllAudio(); });
window.addEventListener("keydown", (e) => { ensureSfx(); if (e.isTrusted) unlockAllAudio(); });

// Al volver a la app (celular desbloqueado, cambio de pestaña), el navegador
// suele dejar el AudioContext "suspendido": reanúdalo para que los sonidos
// vuelvan a oírse sin tener que recargar.
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && sfxCtx && sfxCtx.state === "suspended") {
    sfxCtx.resume().catch(() => {});
  }
});

// ---------- VOCES DE PERSONAJE (al seleccionar en la pantalla de personajes) ----------
const charVoices = {};
CHARACTERS.forEach((c) => {
  const a = new Audio(`sonidos/voces/${c.id}.mp3`);
  a.preload = "auto";
  a.volume = 0.9;
  regAudio(a, "voice");
  charVoices[c.id] = a;
});

// Voces también por WebAudio: los <audio> HTML a veces no sonaban (no habían
// cargado o iOS limita los simultáneos). Con buffers decodificados y el
// AudioContext ya desbloqueado, SIEMPRE se oyen. El <audio> queda de respaldo.
const voiceBuffers = {};     // id -> AudioBuffer ya decodificado
const voiceLoading = {};     // id -> true mientras descarga
function loadVoice(id) {
  if (!sfxCtx || voiceBuffers[id] || voiceLoading[id]) return;
  voiceLoading[id] = true;
  fetch(`sonidos/voces/${id}.mp3`)
    .then((r) => r.arrayBuffer())
    .then((ab) => sfxCtx.decodeAudioData(
      ab,
      (b) => { voiceBuffers[id] = b; voiceLoading[id] = false; },
      () => { voiceLoading[id] = false; }
    ))
    .catch(() => { voiceLoading[id] = false; });
}
function loadAllVoices() {
  if (!sfxCtx || typeof CHARACTERS === "undefined") return;
  CHARACTERS.forEach((c) => loadVoice(c.id));
}

let currentVoice = null;      // <audio> HTML en curso (respaldo)
let currentVoiceSrc = null;   // nodo WebAudio en curso
function stopCharVoice() {
  if (currentVoiceSrc) { try { currentVoiceSrc.stop(); } catch (_) {} currentVoiceSrc = null; }
  if (currentVoice) { currentVoice.pause(); currentVoice.currentTime = 0; currentVoice = null; }
}
function playCharVoice(id) {
  stopCharVoice();
  const ctx = ensureSfx();
  const buf = voiceBuffers[id];
  if (ctx && buf) {                         // camino fiable: WebAudio
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const g = ctx.createGain();
    g.gain.value = 0.9;
    src.connect(g).connect(outBus("voice"));
    src.onended = () => { if (currentVoiceSrc === src) currentVoiceSrc = null; };
    src.start();
    currentVoiceSrc = src;
    return;
  }
  loadVoice(id);                            // deja el buffer listo para la próxima
  const a = charVoices[id];                 // respaldo: <audio> HTML
  if (!a) return;
  a.currentTime = 0;
  a.play().catch(() => {});
  currentVoice = a;
}
window.playCharVoice = playCharVoice;
window.stopCharVoice = stopCharVoice;

function showScreen(name) {
  Object.values(screens).forEach((s) => s.classList.remove("active"));
  screens[name].classList.add("active");
  const prevState = state;
  state = name;
  if (name === "title") setTimeout(() => placeTitleEgg(), 0);
  // la pausa solo existe dentro de una carrera fuera de línea (startRace la muestra)
  hidePauseUI();
  // al salir de la selección, corta la voz del personaje
  if (name !== "select") stopCharVoice();
  // música: en la carrera la pone startRace(); en los menús suena una al azar;
  // en la tabla de campeones calla para que suene "Solo Tú"
  const fromRace = prevState === "race";
  if (name === "champion") { stopMusic(); menuMusicOn = false; }
  else if (name !== "race") {
    if (fromRace) { stopMusic(); menuMusicOn = false; }
    startMenuMusic();
  }
  // el motor solo suena en la carrera
  if (name !== "race") stopEngine();
  // el panel del QR del celular tapa las rejillas de personaje/carro: se pliega solo ahí
  const rp = document.getElementById("remote-panel");
  if (rp) {
    const btn = rp.querySelector("#remote-collapse");
    const pick = name === "select" || name === "kartselect" || name === "standings" || name === "champion";
    if (pick && !rp.classList.contains("collapsed")) { rp.classList.add("collapsed"); rp.dataset.auto = "1"; if (btn) btn.textContent = "📱"; }
    if (!pick && rp.dataset.auto) { rp.classList.remove("collapsed"); delete rp.dataset.auto; if (btn) btn.textContent = "—"; }
  }
  // en la carrera el botón ⚙️ baja (debajo de la pausa) para no tapar el tiempo
  document.getElementById("settings-btn")?.classList.toggle("in-race", name === "race");
  // tabla de ganadores del Gran Premio: suena "Solo Tú"
  if (name === "champion") startChampionSong();
  else stopChampionSong();
}

// ---------- MODE SELECT ----------
function renderModeSelect() {
  document.querySelectorAll(".mode-box").forEach((box, i) => {
    box.classList.toggle("selected", i === modeIndex);
  });
}

// Elige un modo: 0 = 1 jugador, 1 = 2 jugadores (pantalla dividida), 2 = ONLINE.
function chooseMode(i) {
  modeIndex = i;
  renderModeSelect();
  if (i === 2) {
    track("mode_select", { players: "online" });
    if (window.Online) window.Online.enter();
    return;
  }
  numPlayers = i === 1 ? 2 : 1;
  track("mode_select", { players: numPlayers });
  startCharSelect();
}

// Clic/tap directo en una caja de modo (más cómodo en celular que el d-pad).
document.querySelectorAll("#screen-mode .mode-box").forEach((box, i) => {
  box.addEventListener("click", () => chooseMode(i));
});

// ---------- CHARACTER SELECT ----------
const charGrid = document.getElementById("char-grid");
CHARACTERS.forEach((c, i) => {
  const box = document.createElement("div");
  box.className = "char-box";
  box.dataset.index = i;
  box.innerHTML = `
    <div class="player-badge">1</div>
    <img class="char-photo" src="${menuPhotoOf(c)}" alt="${c.name}" />
    <div class="char-name">${c.name}</div>
  `;
  // Un toque elige; tocar otra vez el mismo personaje lo confirma (sirve en celular y PC).
  box.addEventListener("click", () => {
    if (charIndex === i) { confirmCharacter(); return; }
    charIndex = i;
    renderCharSelect();
  });
  charGrid.appendChild(box);
});

// Prepara la pantalla de selección al entrar (reinicia las elecciones)
function startCharSelect() {
  selectingPlayer = 0;
  playerPicks = [null, null];
  selectedCharacters = [];
  charIndex = 0;
  showScreen("select");   // activa la pantalla…
  renderCharSelect();     // …para que suene la voz del 1er personaje
}

// Barras de estadísticas (1 a 5) del personaje elegido
const STAT_ROWS = [["VELOCIDAD", "speed"], ["ARRANQUE", "accel"], ["PESO", "weight"], ["MANEJO", "handling"]];
let statRange = null;
function renderStats(c) {
  const el = document.getElementById("selected-stats");
  if (!el || typeof statsOf !== "function") return;
  if (!statRange) {
    statRange = {};
    const all = CHARACTERS.map(statsOf);
    for (const [, k] of STAT_ROWS) {
      const v = all.map((s) => s[k]);
      statRange[k] = [Math.min(...v), Math.max(...v)];
    }
  }
  const s = statsOf(c);
  el.innerHTML = STAT_ROWS.map(([label, k]) => {
    const [lo, hi] = statRange[k];
    const n = Math.max(1, Math.min(5, Math.round(1 + ((s[k] - lo) / Math.max(1e-6, hi - lo)) * 4)));
    let bar = "";
    for (let i = 1; i <= 5; i++) bar += `<i class="${i <= n ? "on" : ""}"></i>`;
    return `<span>${label}</span><span class="bar">${bar}</span>`;
  }).join("");
}

function renderCharSelect() {
  const boxes = charGrid.querySelectorAll(".char-box");
  boxes.forEach((box, i) => {
    box.classList.toggle("selected", i === charIndex);
    if (i === charIndex && state === "select") box.scrollIntoView({ block: "nearest" });
    // marca el personaje ya tomado por el otro jugador (J1) y los badges
    const takenByP1 = playerPicks[0] === i;
    const takenByP2 = playerPicks[1] === i;
    box.classList.toggle("taken", (takenByP1 && selectingPlayer !== 0) || (takenByP2 && selectingPlayer !== 1));
    const badge = box.querySelector(".player-badge");
    if (takenByP1 || takenByP2) {
      badge.style.display = "block";
      badge.textContent = takenByP1 ? "1" : "2";
      badge.classList.toggle("p2", takenByP2);
    } else {
      badge.style.display = "none";
    }
  });
  const c = CHARACTERS[charIndex];
  document.getElementById("selected-face").style.backgroundImage = `url(${menuPhotoOf(c)})`;
  const tag = numPlayers > 1 ? `J${selectingPlayer + 1}: ` : "";
  document.getElementById("selected-name").textContent = tag + c.name;
  const kk = KARTS.find((k) => k.id === ((CHAR_LOOKS[c.id] && CHAR_LOOKS[c.id].kart) || "clasica"));
  const nSkins = (CHAR_SKINS[c.id] || []).length;
  document.getElementById("selected-kart").textContent =
    `🚗 ${kk ? kk.name : ""}` + (nSkins > 1 ? `  ·  👕 ${nSkins} TRAJES` : "");
  renderStats(c);
  // título indica quién elige en 2 jugadores
  const title = document.querySelector(".player-select-title .title-text");
  if (title) title.textContent = numPlayers > 1 ? `ELIGE JUGADOR ${selectingPlayer + 1}` : "PLAYER SELECT";
  // suena la voz del personaje resaltado (solo dentro de la pantalla de selección)
  if (state === "select") playCharVoice(c.id);
}

function confirmCharacter() {
  // J2 no puede repetir el personaje de J1
  if (numPlayers === 2 && selectingPlayer === 1 && charIndex === playerPicks[0]) return;

  playerPicks[selectingPlayer] = charIndex;
  selectedCharacters[selectingPlayer] = CHARACTERS[charIndex];
  startKartSelect();   // ahora elige el carro
}

// ---------- KART SELECT: elegir el carro después del personaje ----------
let kartIndex = 0;
let kartBuilder = null, kartRenderer = null, kartScene = null, kartCam = null, kartModel = null, kartRaf = 0;
const kartThumbs = {};   // miniaturas generadas en 3D (dataURL) por personaje+carro

function kartPreviewSetup() {
  if (kartRenderer || typeof THREE === "undefined") return;
  kartBuilder = Object.create(Race.prototype);   // solo para usar el constructor de karts
  kartBuilder.maxAniso = 1;
  const canvas = document.getElementById("kart-preview");
  kartRenderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
  kartRenderer.setSize(640, 400, false);
  kartRenderer.setClearColor(0x000000, 0);
  kartScene = new THREE.Scene();
  kartScene.add(new THREE.HemisphereLight(0xffffff, 0x557733, 1.2));
  const dl = new THREE.DirectionalLight(0xffffff, 1.1); dl.position.set(5, 10, 8); kartScene.add(dl);
  kartCam = new THREE.PerspectiveCamera(32, 640 / 400, 0.1, 100);
  kartCam.position.set(0, 4.2, 11.5); kartCam.lookAt(0, 1.1, 0);
}
function kartModelFor(ch, kartId) {
  const k = kartBuilder._makeBalineraKart(Object.assign({}, ch, { kart: kartId }));
  k.group.position.y = 0;
  return k;
}
// Miniaturas: se dibujan una vez por personaje con el mismo renderizador
function kartThumbsFor(ch, force) {
  if (kartThumbs[ch.id] && !force) return kartThumbs[ch.id];
  const out = {};
  if (kartModel) kartModel.group.visible = false;   // que no salga en las miniaturas
  for (const k of KARTS) {
    const m = kartModelFor(ch, k.id);
    m.group.rotation.y = 0.7;
    kartScene.add(m.group);
    kartRenderer.render(kartScene, kartCam);
    out[k.id] = kartRenderer.domElement.toDataURL("image/png");
    kartScene.remove(m.group);
  }
  if (kartModel) kartModel.group.visible = true;
  kartThumbs[ch.id] = out;
  return out;
}
function startKartSelect() {
  kartPreviewSetup();
  const ch = selectedCharacters[selectingPlayer];
  const own = (CHAR_LOOKS[ch.id] && CHAR_LOOKS[ch.id].kart) || "clasica";
  const prevPick = ch.kart || own;      // si vuelve atrás, conserva el que ya había elegido
  kartIndex = Math.max(0, KARTS.findIndex((k) => k.id === prevPick));
  const thumbs = kartRenderer ? kartThumbsFor(ch) : {};
  const grid = document.getElementById("kart-grid");
  grid.innerHTML = "";
  KARTS.forEach((k, i) => {
    const box = document.createElement("div");
    box.className = "kart-box";
    box.innerHTML = (k.id === own ? `<div class="kart-own">SUYO</div>` : "") +
      `<img src="${thumbs[k.id] || ""}" alt="" /><div class="kart-label">${k.name}</div>`;
    box.addEventListener("click", () => { if (kartIndex === i) confirmKart(); else { kartIndex = i; renderKartSelect(); } });
    grid.appendChild(box);
  });
  document.getElementById("kart-face").style.backgroundImage = `url(${menuPhotoOf(ch)})`;
  renderSkinBar();
  const title = document.querySelector(".kart-select-title .title-text");
  if (title) title.textContent = numPlayers > 1 ? `J${selectingPlayer + 1}: ELIGE TU CARRO` : "ELIGE TU CARRO";
  showScreen("kartselect");
  renderKartSelect();
  // la cara del piloto carga un instante después: redibuja las miniaturas
  if (kartRenderer && !kartThumbs[ch.id + ":ok"]) {
    setTimeout(() => {
      if (state !== "kartselect") return;
      const t2 = kartThumbsFor(ch, true);
      kartThumbs[ch.id + ":ok"] = true;
      document.querySelectorAll("#kart-grid .kart-box img").forEach((img, i) => { img.src = t2[KARTS[i].id]; });
      renderKartSelect();
    }, 700);
  }
  cancelAnimationFrame(kartRaf);
  const spin = () => {
    if (state !== "kartselect") return;
    if (kartModel) {
      kartModel.group.rotation.y += 0.012;
      if (kartModel.anim && kartModel.anim.prop) kartModel.anim.prop.rotation.z += 0.4;
      if (kartModel.anim && kartModel.anim.legs) kartModel.anim.legs.forEach((lg, i) => { lg.rotation.x = Math.sin(performance.now() / 160 + (i === 0 || i === 3 ? 0 : Math.PI)) * 0.4; });
      kartRenderer.render(kartScene, kartCam);
    }
    kartRaf = requestAnimationFrame(spin);
  };
  kartRaf = requestAnimationFrame(spin);
}
// Trajes alternativos (por ejemplo Pastrana con el uniforme del SENA)
function renderSkinBar() {
  const bar = document.getElementById("skin-bar");
  const ch = selectedCharacters[selectingPlayer];
  const skins = CHAR_SKINS[ch.id];
  if (!skins) { bar.style.display = "none"; bar.innerHTML = ""; return; }
  bar.style.display = "flex";
  bar.innerHTML = `<span>TRAJE (tecla T):</span>` + skins.map((s, i) =>
    `<button class="skin-chip${(ch.skin || "") === s.id ? " on" : ""}" data-i="${i}">${s.name}</button>`).join("");
  bar.querySelectorAll(".skin-chip").forEach((b) => b.addEventListener("click", (e) => {
    e.stopPropagation(); setSkin(skins[+b.dataset.i].id);
  }));
}
function setSkin(id) {
  const ch = selectedCharacters[selectingPlayer];
  selectedCharacters[selectingPlayer] = Object.assign({}, ch, { skin: id });
  delete kartThumbs[ch.id]; delete kartThumbs[ch.id + ":ok"];
  const thumbs = kartThumbsFor(selectedCharacters[selectingPlayer], true);
  document.querySelectorAll("#kart-grid .kart-box img").forEach((img, i) => { img.src = thumbs[KARTS[i].id]; });
  renderSkinBar();
  renderKartSelect();
}
function cycleSkin() {
  const ch = selectedCharacters[selectingPlayer];
  const skins = CHAR_SKINS[ch.id];
  if (!skins) return;
  const i = skins.findIndex((s) => s.id === (ch.skin || ""));
  setSkin(skins[(i + 1) % skins.length].id);
}

function renderKartSelect() {
  const ch = selectedCharacters[selectingPlayer];
  const k = KARTS[kartIndex];
  document.querySelectorAll("#kart-grid .kart-box").forEach((b, i) => {
    b.classList.toggle("selected", i === kartIndex);
    if (i === kartIndex && state === "kartselect") b.scrollIntoView({ block: "nearest" });
  });
  document.getElementById("kart-name").textContent = k.name;
  // estadísticas con este carro
  const el = document.getElementById("kart-stats");
  const tmp = document.getElementById("selected-stats");
  renderStats(Object.assign({}, ch, { kart: k.id }));
  el.innerHTML = tmp.innerHTML;
  if (kartRenderer) {
    const rot = kartModel ? kartModel.group.rotation.y : -0.6;
    if (kartModel) kartScene.remove(kartModel.group);
    kartModel = kartModelFor(ch, k.id);
    kartModel.group.rotation.y = rot;
    kartScene.add(kartModel.group);
    kartRenderer.render(kartScene, kartCam);
  }
}
function confirmKart() {
  const base = CHARACTERS[playerPicks[selectingPlayer]];
  const skin = (selectedCharacters[selectingPlayer] || {}).skin || "";
  selectedCharacters[selectingPlayer] = Object.assign({}, base, { kart: KARTS[kartIndex].id, skin });

  // En 2 jugadores, tras J1 le toca a J2
  if (numPlayers === 2 && selectingPlayer === 0) {
    selectingPlayer = 1;
    charIndex = playerPicks[0] === 0 ? 1 : 0;  // cursor en un personaje libre
    showScreen("select");
    renderCharSelect();
    return;
  }

  // Listo: finaliza la selección
  selectedCharacter = selectedCharacters[0];
  const chosen = selectedCharacters.slice(0, numPlayers).filter(Boolean);
  track("character_select", {
    players: numPlayers,
    character_1: chosen[0] ? chosen[0].name : null,
    character_2: chosen[1] ? chosen[1].name : null,
    characters: chosen.map((c) => c.name).join(", "),
  });
  document.getElementById("worldintro-face").style.backgroundImage = `url(${selectedCharacter.photo})`;
  cupIndex = 0;
  showScreen("mapselect");
  renderMapSelect();
}

// ---------- MAP SELECT ----------
// Clic en las copas (solo las desbloqueadas)
document.querySelectorAll("#screen-mapselect .cup-box").forEach((box, i) => {
  box.addEventListener("click", () => {
    if (CUPS[i].locked) return;
    if (cupIndex === i) { confirmCup(); return; }   // segundo toque = correr
    cupIndex = i; renderMapSelect();
  });
});

function renderMapSelect() {
  const boxes = document.querySelectorAll("#screen-mapselect .cup-box");
  boxes.forEach((box, i) => {
    box.classList.toggle("selected", i === cupIndex && !CUPS[i].locked);
  });
  renderPreviews(CUPS[cupIndex].maps);
  renderDifficulty();
}

// ---------- DIFICULTAD (50cc / 100cc / 150cc) ----------
function renderDifficulty() {
  const d = currentDifficulty();
  const picker = document.getElementById("difficulty-picker");
  if (!picker) return;
  picker.dataset.diff = d.id;
  document.getElementById("diff-cc").textContent = d.cc;
  document.getElementById("diff-name").textContent = d.name;
}
function changeDifficulty(dir) {
  const next = Math.max(0, Math.min(DIFFICULTIES.length - 1, difficultyIndex + dir));
  if (next === difficultyIndex) return;
  difficultyIndex = next;
  try { localStorage.setItem("cm64_difficulty", currentDifficulty().id); } catch (_) {}
  renderDifficulty();
}
document.querySelectorAll("#difficulty-picker .diff-arrow").forEach((btn) => {
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    changeDifficulty(Number(btn.dataset.dir));
  });
});

// Muestra la vista previa: si la copa tiene varios mapas, dibuja los tres
// trazados (con su nombre) para ver cómo son las pistas. Si está bloqueada, "?".
function renderPreviews(maps) {
  const cont = document.getElementById("map-previews");
  if (!cont) return;
  cont.innerHTML = "";
  const list = maps && maps.length ? maps : [-1];
  list.forEach((wi) => {
    const wrap = document.createElement("div");
    wrap.className = "map-thumb";
    const cv = document.createElement("canvas");
    cv.width = 260; cv.height = wi >= 0 && maps.length > 1 ? 110 : 150;
    wrap.appendChild(cv);
    if (wi >= 0) {
      const lb = document.createElement("div");
      lb.className = "thumb-label";
      lb.textContent = `${maps.length > 1 ? (maps.indexOf(wi) + 1) + ". " : ""}${WORLDS[wi].subtitle}`;
      wrap.appendChild(lb);
    }
    cont.appendChild(wrap);
    drawMapPreview(cv, wi);
  });
}

// Dibuja el trazado de un mapa en el canvas dado
function drawMapPreview(cv, worldIndex) {
  if (!cv) return;
  const ctx = cv.getContext("2d");
  const W = cv.width, H = cv.height;
  if (worldIndex < 0) {
    ctx.fillStyle = "#1a1030"; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = "#6a5a9a"; ctx.font = "bold 40px 'Courier New'";
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText("?", W / 2, H / 2);
    return;
  }
  setWorld(worldIndex);                 // fija la curva del mapa a previsualizar
  const pts = minimapPoints(180);
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const p of pts) {
    minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
    minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z);
  }
  const pad = 16;
  const sc = Math.min((W - pad * 2) / (maxX - minX), (H - pad * 2) / (maxZ - minZ));
  const ox = (W - (maxX - minX) * sc) / 2 - minX * sc;
  const oy = (H - (maxZ - minZ) * sc) / 2 - minZ * sc;
  const toXY = (x, z) => [x * sc + ox, z * sc + oy];

  // fondo: césped
  ctx.fillStyle = "#4bb04b"; ctx.fillRect(0, 0, W, H);
  // cinta de asfalto con grosor proporcional al ancho real de la pista
  ctx.lineJoin = "round"; ctx.lineCap = "round";
  const roadPx = Math.max(7, ROAD_WIDTH * sc);
  const path = () => {
    ctx.beginPath();
    pts.forEach((p, i) => { const [X, Y] = toXY(p.x, p.z); i ? ctx.lineTo(X, Y) : ctx.moveTo(X, Y); });
    ctx.closePath();
  };
  ctx.strokeStyle = "#2f2f33"; ctx.lineWidth = roadPx + 3; path(); ctx.stroke();
  ctx.strokeStyle = "#6a6a70"; ctx.lineWidth = roadPx; path(); ctx.stroke();
  ctx.strokeStyle = "#ffffff"; ctx.lineWidth = Math.max(1.2, roadPx * 0.12);
  ctx.setLineDash([5, 7]); path(); ctx.stroke();
  ctx.setLineDash([]);
  // punto de salida (rojo)
  const [sX, sY] = toXY(pts[0].x, pts[0].z);
  const m = Math.max(4, roadPx * 0.6);
  ctx.fillStyle = "#e23b3b"; ctx.fillRect(sX - m / 2, sY - m / 2, m, m);
}

function confirmCup() {
  const cup = CUPS[cupIndex];
  if (!cup || cup.locked || !cup.maps) return;
  track("grand_prix_start", {
    cup: cup.name,
    races: cup.maps.length,
    players: numPlayers,
    difficulty: currentDifficulty().cc,
    character: selectedCharacter ? selectedCharacter.name : null,
  });
  startGrandPrix(cup.maps);   // corre la copa (sus mapas en orden)
  showWorldIntro();
}

// ---------- WORLD INTRO (dinámica según el mundo del GP) ----------
function showWorldIntro() {
  const w = WORLDS[gp.worldIndex];
  document.getElementById("worldintro-progress").textContent =
    (gp.mapList.length > 1 ? `CARRERA ${gp.mapPos + 1} DE ${gp.mapList.length}` : "CARRERA") +
    ` · ${currentDifficulty().cc}`;
  document.getElementById("worldintro-title").textContent = w.name;
  document.getElementById("worldintro-name").textContent = w.subtitle;
  document.getElementById("worldintro-face").style.backgroundImage = `url(${selectedCharacter.photo})`;
  showScreen("worldintro");
}

// ---------- RACE ----------
function startRace() {
  setWorld(gp.worldIndex);    // fija el mundo activo antes de construir la pista
  gp.recorded = false;
  const w = WORLDS[gp.worldIndex] || {};
  track("race_start", {
    race_number: gp.mapPos + 1,
    total_races: gp.mapList.length,
    world: w.name || null,
    world_subtitle: w.subtitle || null,
    players: numPlayers,
  });
  showScreen("race");
  const canvas = document.getElementById("race-canvas");
  if (currentRace) currentRace.stop();
  const grid = gridForCurrentRace();
  // 1 jugador: pasa el personaje; 2 jugadores: pasa el array de personajes
  const chars = numPlayers > 1 && selectedCharacters.length > 1
    ? selectedCharacters.slice(0, numPlayers)
    : selectedCharacter;
  currentRace = new Race(canvas, chars, (order) => recordRaceResult(order), grid);
  currentRace.start();
  pauseBtn.classList.remove("hidden");   // botón de pausa (útil en celular)
  setMusicForWorld(gp.worldIndex); // cada mundo con su propia canción
  startMusic(); // la canción arranca aquí, al iniciar la carrera
}

// ---------- STANDINGS (acumulado entre mundos) ----------
function showStandings() {
  const ranking = gpRanking();
  const isLast = gp.mapPos >= gp.mapList.length - 1;
  document.getElementById("standings-head").textContent =
    gp.mapList.length > 1
      ? `CLASIFICACIÓN · CARRERA ${gp.mapPos + 1} DE ${gp.mapList.length}`
      : "CLASIFICACIÓN";
  const listEl = document.getElementById("standings-list");
  listEl.innerHTML = "";
  ranking.forEach((e, i) => {
    const me = isHuman(e.character.id);
    const row = document.createElement("div");
    row.className = "standings-row" + (me ? " me" : "");
    row.innerHTML =
      `<span class="st-pos">${i + 1}º</span>` +
      `<img src="${e.character.photo}" />` +
      `<span class="st-name">${e.character.name}</span>` +
      `<span class="st-pts">${e.points} pts</span>`;
    listEl.appendChild(row);
  });
  document.getElementById("standings-hint").textContent =
    isLast ? "ENTER para ver al CAMPEÓN" : "ENTER para el siguiente mundo";
  showScreen("standings");
}

// ---------- CHAMPION (fin del Gran Premio) ----------
function showChampion() {
  const ranking = gpRanking();
  const champ = ranking[0];
  const humanRank = ranking.findIndex((e) => isHuman(e.character.id));
  track("grand_prix_finish", {
    champion: champ.character.name,
    champion_points: champ.points,
    players: numPlayers,
    player_won: humanRank === 0,
    player_rank: humanRank >= 0 ? humanRank + 1 : null,
  });
  document.getElementById("champ-name").textContent = champ.character.name;
  document.getElementById("champ-points").textContent = `${champ.points} puntos`;

  // Podio top 3 (slots 1, 2 y 3)
  for (let pos = 1; pos <= 3; pos++) {
    const slot = document.querySelector(`.podium-slot.slot-${pos}`);
    if (!slot) continue;
    const e = ranking[pos - 1];
    if (!e) { slot.style.visibility = "hidden"; continue; }
    slot.style.visibility = "visible";
    slot.querySelector(".podium-face").style.backgroundImage = `url(${e.character.photo})`;
    slot.querySelector(".podium-name").textContent = e.character.name;
    slot.classList.toggle("me", isHuman(e.character.id));
  }

  // La lista de abajo muestra del 4º en adelante (el top 3 ya está en el podio)
  const listEl = document.getElementById("champ-list");
  listEl.innerHTML = "";
  ranking.slice(3).forEach((e, idx) => {
    const i = idx + 3;
    const me = isHuman(e.character.id);
    const row = document.createElement("div");
    row.className = "standings-row" + (me ? " me" : "");
    row.innerHTML =
      `<span class="st-pos">${i + 1}º</span>` +
      `<img src="${e.character.photo}" />` +
      `<span class="st-name">${e.character.name}</span>` +
      `<span class="st-pts">${e.points} pts</span>`;
    listEl.appendChild(row);
  });
  listEl.style.display = ranking.length > 3 ? "flex" : "none";
  showScreen("champion");
}

// Avanza tras ver la clasificación: siguiente mundo o campeón final
function advanceAfterStandings() {
  if (gp.mapPos >= gp.mapList.length - 1) {
    showChampion();
  } else {
    gp.mapPos += 1;
    gp.worldIndex = gp.mapList[gp.mapPos];
    showWorldIntro();
  }
}

// ---------- PAUSA (solo carreras fuera de línea) ----------
const pauseMenu = document.getElementById("pause-menu");
const pauseBtn = document.getElementById("pause-btn");
const pauseOpts = Array.from(pauseMenu.querySelectorAll(".pause-opt"));
let pauseIndex = 0;

function isPaused() { return !!(currentRace && currentRace.paused); }

function hidePauseUI() {
  // por id (no por las constantes) para poder llamarse antes de que existan
  document.getElementById("pause-menu")?.classList.remove("show");
  document.getElementById("pause-btn")?.classList.add("hidden");
}

function renderPause() {
  pauseOpts.forEach((b, i) => b.classList.toggle("selected", i === pauseIndex));
}

function openPause() {
  if (state !== "race" || !currentRace || currentRace.finished) return;
  if (window.OnlineRace && window.OnlineRace.active) return;   // online no se pausa
  if (!currentRace.pause()) return;
  pauseIndex = 0;
  renderPause();
  const d = currentDifficulty();
  const w = gp ? WORLDS[gp.worldIndex] : null;
  document.getElementById("pause-diff").textContent =
    (w ? w.subtitle + " · " : "") + `${d.cc} ${d.name}`;
  pauseMenu.classList.add("show");
  bgMusic.pause();
  updateMusicBtn();
  stopEngine();
  if (window.stopReten) window.stopReten();
  stopCharVoice();
}

function resumePause() {
  if (!isPaused()) return;
  pauseMenu.classList.remove("show");
  currentRace.resume();
  if (!userPausedMusic) bgMusic.play().then(updateMusicBtn).catch(() => {});
  if (currentRace.phase === "racing") startEngine();
}

function pauseAction(act) {
  if (!isPaused()) return;
  if (act === "resume") { resumePause(); return; }
  if (act === "settings") { openSettings(); return; }
  pauseMenu.classList.remove("show");
  currentRace.stop();
  if (act === "restart") {
    track("race_restart", { world: WORLDS[gp.worldIndex]?.name || null });
    startRace();                       // misma carrera desde la parrilla
  } else if (act === "quit") {
    track("race_quit", { world: WORLDS[gp.worldIndex]?.name || null });
    currentRace = null;
    gp = null;
    showScreen("title");
  }
}

pauseOpts.forEach((b, i) => {
  b.addEventListener("click", (e) => { e.stopPropagation(); pauseIndex = i; pauseAction(b.dataset.act); });
});
pauseBtn.addEventListener("click", (e) => { e.stopPropagation(); openPause(); });
pauseBtn.addEventListener("touchstart", (e) => e.stopPropagation(), { passive: true });
// Si la pestaña se oculta (llamada, cambio de app) se pausa sola.
document.addEventListener("visibilitychange", () => {
  if (document.hidden && state === "race") openPause();
});

// ---------- INPUT GLOBAL ----------
// En los menús aceptamos flechas + WASD y Enter/Space/F (confirmar) y Esc/G
// (volver), para que cualquiera de los dos mandos (teclado o celular J1/J2)
// pueda navegar.
function navAction(code) {
  if (code === "ArrowLeft" || code === "KeyA") return "left";
  if (code === "ArrowRight" || code === "KeyD") return "right";
  if (code === "ArrowUp" || code === "KeyW") return "up";
  if (code === "ArrowDown" || code === "KeyS") return "down";
  if (code === "Enter" || code === "Space" || code === "KeyF") return "ok";
  if (code === "Escape" || code === "KeyG") return "back";
  return null;
}

// ---------- MENÚ DE CONFIGURACIÓN (botón ⚙️) ----------
const SETTING_ROWS = [
  ["general", "🔈 VOLUMEN GENERAL"],
  ["music", "🎵 MÚSICA"],
  ["voice", "🗣️ VOCES DE LOS PERSONAJES"],
  ["sfx", "💥 EFECTOS (poderes, golpes, monedas)"],
  ["engine", "🏎️ MOTOR DEL CARRO"],
];
const settingsPanel = document.getElementById("settings-panel");
const settingsList = document.getElementById("settings-list");
let settingsRow = 0;
let settingsPausedRace = false;
SETTING_ROWS.forEach(([k, label], i) => {
  const row = document.createElement("div");
  row.className = "set-row";
  row.innerHTML = `<div class="set-label">${label}</div>
    <div class="set-ctrl"><button type="button" class="set-step" data-d="-10">−</button>
    <input type="range" min="0" max="100" step="5" value="${settings[k]}" data-k="${k}" />
    <button type="button" class="set-step" data-d="10">+</button>
    <span class="set-val">${settings[k]}%</span></div>`;
  row.addEventListener("pointerdown", () => { settingsRow = i; renderSettings(); });
  row.querySelector("input").addEventListener("input", (ev) => setSetting(k, +ev.target.value));
  row.querySelectorAll(".set-step").forEach((b) => b.addEventListener("click", (ev) => {
    ev.stopPropagation(); setSetting(k, settings[k] + +b.dataset.d);
  }));
  settingsList.appendChild(row);
});
function setSetting(k, v) {
  settings[k] = Math.max(0, Math.min(100, Math.round(v / 5) * 5));
  saveSettings();
  applyVolumes();
  renderSettings();
}
function renderSettings() {
  settingsList.querySelectorAll(".set-row").forEach((row, i) => {
    const k = SETTING_ROWS[i][0];
    row.classList.toggle("selected", i === settingsRow);
    row.querySelector("input").value = settings[k];
    row.querySelector(".set-val").textContent = settings[k] + "%";
    row.classList.toggle("off", settings[k] === 0);
  });
}
function openSettings() {
  // en una carrera fuera de línea, la pone en pausa mientras se ajusta
  settingsPausedRace = false;
  if (state === "race" && currentRace && !isPaused() && !(window.OnlineRace && window.OnlineRace.active) && !currentRace.finished) {
    if (currentRace.pause()) settingsPausedRace = true;
  }
  settingsRow = 0;
  renderSettings();
  settingsPanel.classList.add("show");
}
function closeSettings() {
  settingsPanel.classList.remove("show");
  if (settingsPausedRace && currentRace && isPaused()) currentRace.resume();
  settingsPausedRace = false;
}
function settingsOpen() { return settingsPanel.classList.contains("show"); }
document.getElementById("settings-btn").addEventListener("click", (e) => {
  e.stopPropagation(); settingsOpen() ? closeSettings() : openSettings();
});
document.getElementById("settings-close").addEventListener("click", (e) => { e.stopPropagation(); closeSettings(); });
document.getElementById("settings-reset").addEventListener("click", (e) => {
  e.stopPropagation(); Object.assign(settings, SETTINGS_DEFAULT); saveSettings(); applyVolumes(); renderSettings();
});
settingsPanel.addEventListener("click", (e) => { if (e.target === settingsPanel) closeSettings(); });
// Con el menú abierto, el teclado (y el control del celular) lo maneja él
window.addEventListener("keydown", (e) => {
  if (!settingsOpen()) return;
  const act = navAction(e.code);
  if (act === "up") settingsRow = (settingsRow + SETTING_ROWS.length - 1) % SETTING_ROWS.length;
  else if (act === "down") settingsRow = (settingsRow + 1) % SETTING_ROWS.length;
  else if (act === "left") { const k = SETTING_ROWS[settingsRow][0]; setSetting(k, settings[k] - 5); }
  else if (act === "right") { const k = SETTING_ROWS[settingsRow][0]; setSetting(k, settings[k] + 5); }
  else if (act === "ok" || act === "back" || e.code === "KeyC") closeSettings();
  else return;
  renderSettings();
  e.preventDefault();
  e.stopImmediatePropagation();
}, true);

window.addEventListener("keydown", (e) => {
  // Si se está escribiendo en un campo (p.ej. el código de sala online), el
  // teclado es para el texto, no para navegar el juego.
  const tag = (e.target && e.target.tagName) || "";
  if (tag === "INPUT" || tag === "TEXTAREA") return;
  if (e.code === "KeyM") { toggleMusic(); return; } // tecla M: pausar/activar música
  if (e.code === "KeyC") { openSettings(); return; } // tecla C: configuración
  const act = navAction(e.code);
  switch (state) {
    case "title":
      if (act === "ok") {
        modeIndex = 0;
        renderModeSelect();
        showScreen("mode");
      }
      break;

    case "mode":
      if (act === "left") { modeIndex = Math.max(0, modeIndex - 1); renderModeSelect(); }
      if (act === "right") { modeIndex = Math.min(2, modeIndex + 1); renderModeSelect(); }
      if (act === "ok") chooseMode(modeIndex);
      if (act === "back") showScreen("title");
      break;

    case "select": {
      const cols = 8;
      const prev = charIndex;
      if (act === "right") charIndex = Math.min(CHARACTERS.length - 1, charIndex + 1);
      if (act === "left") charIndex = Math.max(0, charIndex - 1);
      if (act === "down") charIndex = Math.min(CHARACTERS.length - 1, charIndex + cols);
      if (act === "up") charIndex = Math.max(0, charIndex - cols);
      if (charIndex !== prev) renderCharSelect();   // solo re-suena si cambió
      if (act === "ok") confirmCharacter();
      if (act === "back") {
        // en 2 jugadores, si J2 está eligiendo, Esc vuelve a la elección de J1
        if (numPlayers === 2 && selectingPlayer === 1) {
          selectingPlayer = 0;
          charIndex = playerPicks[0] ?? 0;
          renderCharSelect();
        } else {
          showScreen("mode");
        }
      }
      break;
    }

    case "kartselect": {
      if (e.code === "KeyT") { cycleSkin(); break; }   // cambiar traje
      const cols = 7, prev = kartIndex;
      if (act === "right") kartIndex = Math.min(KARTS.length - 1, kartIndex + 1);
      if (act === "left") kartIndex = Math.max(0, kartIndex - 1);
      if (act === "down") kartIndex = Math.min(KARTS.length - 1, kartIndex + cols);
      if (act === "up") kartIndex = Math.max(0, kartIndex - cols);
      if (kartIndex !== prev) renderKartSelect();
      if (act === "ok") confirmKart();
      if (act === "back") { showScreen("select"); charIndex = playerPicks[selectingPlayer] ?? 0; renderCharSelect(); }
      break;
    }

    case "mapselect": {
      const unlocked = CUPS.map((c, i) => i).filter((i) => !CUPS[i].locked);
      const cur = Math.max(0, unlocked.indexOf(cupIndex));
      if (act === "right") { cupIndex = unlocked[Math.min(unlocked.length - 1, cur + 1)]; renderMapSelect(); }
      if (act === "up") changeDifficulty(1);
      if (act === "down") changeDifficulty(-1);
      if (act === "left") { cupIndex = unlocked[Math.max(0, cur - 1)]; renderMapSelect(); }
      if (act === "ok") confirmCup();
      if (act === "back") startKartSelect();
      break;
    }

    case "worldintro":
      if (act === "ok") startRace();
      if (act === "back") { showScreen("mapselect"); renderMapSelect(); }
      break;

    case "race":
      // Carrera online: la maneja OnlineRace (su propio teclado y vuelta a sala).
      if (window.OnlineRace && window.OnlineRace.active) break;
      // tras la meta: ENTER/ESC/F pasan a la clasificación del Gran Premio
      if (isPaused()) {
        // menú de pausa: ↑ ↓ elige, ENTER confirma, ESC / P continúan
        if (act === "up") { pauseIndex = (pauseIndex + pauseOpts.length - 1) % pauseOpts.length; renderPause(); }
        else if (act === "down") { pauseIndex = (pauseIndex + 1) % pauseOpts.length; renderPause(); }
        else if (act === "ok") pauseAction(pauseOpts[pauseIndex].dataset.act);
        else if (act === "back" || e.code === "KeyP") resumePause();
        e.preventDefault();
      } else if (currentRace && currentRace.finished && (act === "ok" || act === "back")) {
        currentRace.stop();
        showStandings();
      } else if (e.code === "Escape" || e.code === "KeyP") {
        openPause();      // ESC / P: pausa (antes abandonaba la carrera de golpe)
      }
      break;

    case "standings":
      if (window.OnlineRace && window.OnlineRace.inGp) break;  // online: lo maneja OnlineRace
      if (act === "ok") advanceAfterStandings();
      break;

    case "champion":
      if (window.OnlineRace && window.OnlineRace.inGp) break;  // online: lo maneja OnlineRace
      if (act === "ok" || act === "back") showScreen("title");
      break;
  }
});

// ---------- TOCAR LA PANTALLA PARA SEGUIR (celular y mouse) ----------
// En la portada, la intro del mundo, la clasificación, el campeón y al terminar la
// carrera, un toque en cualquier parte equivale a ENTER.
function tapAdvances() {
  if (window.OnlineRace && (window.OnlineRace.active || window.OnlineRace.inGp)) return false;
  if (settingsOpen()) return false;
  if (state === "title" || state === "worldintro" || state === "standings" || state === "champion") return true;
  return state === "race" && currentRace && currentRace.finished && !isPaused();
}
document.addEventListener("click", (e) => {
  if (!e.isTrusted || !tapAdvances()) return;
  if (e.target.closest && e.target.closest("button, a, input, #touch-pad, #remote-panel, #settings-panel, #title-egg")) return;
  window.dispatchEvent(new KeyboardEvent("keydown", { code: "Enter", key: "Enter", bubbles: true }));
});

// ---------- EASTER EGG: el 64 de la portada se vuelve 67 ----------
const titleEgg = document.getElementById("title-egg");
const titleBg = document.querySelector("#screen-title .title-bg");
// La portada usa object-fit: cover, así que calculamos dónde quedó el "64" en pantalla.
const EGG_BOX = { x0: 0.355, x1: 0.565, y0: 0.245, y1: 0.49 };   // fracción de la imagen
function placeTitleEgg() {
  if (!titleEgg || !titleBg || !titleBg.naturalWidth) return;
  const W = titleBg.clientWidth, H = titleBg.clientHeight;
  const sc = Math.max(W / titleBg.naturalWidth, H / titleBg.naturalHeight);
  const iw = titleBg.naturalWidth * sc, ih = titleBg.naturalHeight * sc;
  const ox = (W - iw) / 2, oy = (H - ih) / 2;
  titleEgg.style.left = (ox + EGG_BOX.x0 * iw) + "px";
  titleEgg.style.top = (oy + EGG_BOX.y0 * ih) + "px";
  titleEgg.style.width = ((EGG_BOX.x1 - EGG_BOX.x0) * iw) + "px";
  titleEgg.style.height = ((EGG_BOX.y1 - EGG_BOX.y0) * ih) + "px";
  titleEgg.style.fontSize = ((EGG_BOX.y1 - EGG_BOX.y0) * ih * 0.95) + "px";
}
if (titleEgg && titleBg) {
  if (titleBg.complete) placeTitleEgg(); else titleBg.addEventListener("load", placeTitleEgg);
  window.addEventListener("resize", placeTitleEgg);
  window.addEventListener("orientationchange", () => setTimeout(placeTitleEgg, 300));
  titleEgg.addEventListener("click", (e) => {
    e.stopPropagation();
    const on = !titleEgg.classList.contains("is67");
    titleEgg.classList.remove("pop"); void titleEgg.offsetWidth;
    titleEgg.classList.toggle("is67", on);
    titleEgg.classList.add("pop");
    try { if (on) playDonRamon(); } catch (_) {}
  });
}

// Inicializa
renderModeSelect();
renderCharSelect();
showScreen("title");

// Analítica: el juego cargó. Distingue si se abre en celular/tablet o PC.
const isTouchDevice =
  "ontouchstart" in window || (navigator.maxTouchPoints && navigator.maxTouchPoints > 0);
track("game_loaded", { device: isTouchDevice ? "touch" : "desktop" });
