// Datos de los personajes jugables de Carlos Mario 64
const CHARACTERS = [
  { id: "betty",       name: "BETTY",        photo: "assets/characters/betty.png",       color: "#e84393" },
  { id: "diomedes",    name: "DIOMEDES",     photo: "assets/characters/diomedes.png",    color: "#2d3436" },
  { id: "yupitayson",  name: "YUPITAYSON",   photo: "assets/characters/yupitayson.png",  color: "#0984e3" },
  { id: "jijiji",      name: "JIJIJI",       photo: "assets/characters/jijiji.png",      color: "#e17055" },
  { id: "jmario",      name: "J MARIO",      photo: "assets/characters/jmario.png",      color: "#d63031" },
  { id: "elnuevorey",  name: "EL NUEVO REY", photo: "assets/characters/elnuevorey.png",  color: "#8e44ad" },
  { id: "westcol",     name: "WESTCOL",      photo: "assets/characters/westcol.png",     color: "#00b894" },
  { id: "octaviomesa", name: "OCTAVIO MESA", photo: "assets/characters/octaviomesa.png", color: "#dfe6e9" },
  { id: "presi",       name: "EL PRESI",     photo: "assets/characters/presi.png",       color: "#f1c40f" },
  { id: "uribito",     name: "EL URIBITO",   photo: "assets/characters/uribito.png",     color: "#273c75" },
  { id: "gallo",       name: "EL GALLO",     photo: "assets/characters/gallo.png",       color: "#c0392b" },
  { id: "epacolombia", name: "EPA COLOMBIA", photo: "assets/characters/epacolombia.png", color: "#fdcb6e" },
  { id: "cevichica",   name: "CEVICHICA",    photo: "assets/characters/cevichica.png",   color: "#27ae60" },
  { id: "talcual",     name: "TAL CUAL",     photo: "assets/characters/talcual.png",     color: "#e8732a" },
  { id: "granocafe",   name: "GRANO DE CAFÉ", photo: "assets/characters/granocafe.png",  color: "#f2c21b" },
  { id: "padreminuto", name: "PADRE MINUTO", photo: "assets/characters/padreminuto.png", color: "#6c3483" },
  { id: "pabloescobar", name: "PABLO ESCOBAR", photo: "assets/characters/pabloescobar.png", color: "#6b7a3a" },
  { id: "jamestombo",  name: "JAMES TOMBO",  photo: "assets/characters/jamestombo.png",  color: "#9acd32" },
  { id: "edwardporras", name: "EDWARD PORRAS", photo: "assets/characters/edwardporras.png", color: "#1f3a93" },
  { id: "yeisonjimenez", name: "YEISON JIMÉNEZ", photo: "assets/characters/yeisonjimenez.png", color: "#b8862b" },
  { id: "pastrana",    name: "PASTRANA",     photo: "assets/characters/pastrana.png",    color: "#8b1a2b" },
  { id: "amparo",      name: "AMPARO",       photo: "assets/characters/amparo.png",      color: "#c0392b" },
  { id: "esperanza",   name: "ESPERANZA",    photo: "assets/characters/esperanza.png",   color: "#d4a373" },
  // menuPhoto: foto de los menús (blanco y negro); photo: la que sale en carrera (a color)
  { id: "colmenares",  name: "COLMENARES",   photo: "assets/characters/colmenares.png", menuPhoto: "assets/characters/colmenares_menu.png", color: "#2c3e50" },
];
// Foto para los menús de selección (si el personaje no tiene una aparte, usa la normal)
function menuPhotoOf(c) { return (c && (c.menuPhoto || c.photo)) || ""; }

// Poderes que entrega la caja mágica (Aguardiente Amarillo)
// NOTA: los ids verde/rojo/azul se conservan por compatibilidad del motor,
// pero ahora son comida colombiana: empanada, pandebono y buñuelo.
const POWERS = [
  { id: "platano",  name: "PLÁTANO",          emoji: "🍌", color: "#f4d03f" },
  { id: "verde",    name: "EMPANADA",         emoji: "🥟", color: "#e8720e" },
  { id: "rojo",     name: "PANDEBONO",        emoji: "🥯", color: "#e0a62a" },
  { id: "azul",     name: "BUÑUELO",          emoji: "🟤", color: "#e59412" },
  { id: "turbo",    name: "VIVE 100",         emoji: "⚡", color: "#2e7d32" },
  { id: "estrella", name: "CHONTADURO DORADO", emoji: "✨", color: "#ffd21a" },
  { id: "rayo",     name: "GRANIZO",           emoji: "🌨️", color: "#9fd3ff" },
  { id: "blooper",  name: "BANDEJA PAISA",     emoji: "🍲", color: "#6f4e37" },
  { id: "fuego",    name: "TRIPLE AREPA DE HUEVO", emoji: "🍳", color: "#e0a62a" },
  // Inmortal unos segundos (como el chontaduro) pero te cobra monedas
  { id: "bolsa",    name: "LA BOLSA",          emoji: "🛍️", color: "#ff4fa3" },
  // Se lanza al de adelante y lo deja congelado y lento
  { id: "bonice",   name: "BON ICE",           emoji: "🧊", color: "#7ed957" },
  // Vuela directo al que va de PRIMERO y lo tumba
  { id: "bota",     name: "LA BOTA",           emoji: "🥾", color: "#d0d0d0" },
  // Te da 3 monedas de 500 (sale más a los que van adelante)
  { id: "monedas",  name: "MONEDAS",           emoji: "🪙", color: "#f5c542" },
  // Hipopótamo de Didi: piloto automático a toda velocidad, tumba a los que toca
  { id: "didi",     name: "HIPOPÓTAMO DIDI",   emoji: "🦛", color: "#ff7a1a" },
  // Te vuelves fantasma unos segundos y le robas el poder a otro
  { id: "chirrete", name: "EL CHIRRETE",       emoji: "🕶️", color: "#b9a37e" },
];

// Niveles de dificultad (cilindrada, estilo karts). Solo cambian a los RIVALES:
// su velocidad, cuánto se "estiran" para alcanzarte, cada cuánto atacan al
// líder y qué tan rápido usan sus poderes. 150cc es la dificultad original.
const DIFFICULTIES = [
  { id: "facil",   cc: "50cc",  name: "FÁCIL",
    skill: [0.84, 0.10], rubberMax: 0.12, rubberMin: -0.18,
    aggro: [6.0, 4.0], blueChance: 0.08, useDelay: [1.8, 2.5] },
  { id: "normal",  cc: "100cc", name: "NORMAL",
    skill: [0.97, 0.13], rubberMax: 0.25, rubberMin: -0.14,
    aggro: [3.5, 2.5], blueChance: 0.20, useDelay: [0.9, 1.8] },
  { id: "dificil", cc: "150cc", name: "DIFÍCIL",
    skill: [1.10, 0.22], rubberMax: 0.40, rubberMin: -0.10,
    aggro: [1.8, 1.8], blueChance: 0.35, useDelay: [0.4, 1.2] },
];
// Dificultad activa (la elige el jugador en MAP SELECT; se recuerda en el navegador)
let difficultyIndex = (() => {
  try {
    const i = DIFFICULTIES.findIndex((d) => d.id === localStorage.getItem("cm64_difficulty"));
    return i >= 0 ? i : 1;
  } catch (_) { return 1; }
})();
function currentDifficulty() { return DIFFICULTIES[difficultyIndex] || DIFFICULTIES[1]; }

// Aspecto físico del piloto 3D de cada personaje (la cara es la foto).
//  build:  "normal" | "gordito" | "robusto" | "flaco" | "nino"
//  skin:   color de piel (cuello y manos)       hair: color de pelo
//  hairStyle: "corto" | "largo" | "crespo" | "calvo"
//  shirt / pants: colores de la ropa (shirt por defecto = color del personaje)
//  extras: accesorios ("sombrero_vueltiao", "gorro_colombia", "corona",
//          "corbata", "saco", "carriel", "tirantes", "cadena")
//  kart:   estilo del carro: "clasica" (balinera de madera), "carreras",
//          "chiva", "jeep" (Willys) o "transmilenio" (miniatura)
const CHAR_LOOKS = {
  betty:       { kart: "clasica",    build: "normal",  skin: "#e0b089", hair: "#1a1410", hairStyle: "largo",  shirt: "#c0392b", pants: "#5d4037" },
  cevichica:   { kart: "clasica",    build: "gordito", skin: "#6b4226", hair: "#111111", hairStyle: "crespo", shirt: "#f4d03f", pants: "#8e44ad" },
  diomedes:    { kart: "chiva",      build: "gordito", skin: "#b5835a", hair: "#111111", hairStyle: "corto",  shirt: "#1e1e1e", pants: "#1e1e1e", extras: ["cadena"] },
  yupitayson:  { kart: "carreras",   build: "flaco",   skin: "#4a2e1d", hair: "#0d0d0d", hairStyle: "corto",  shirt: "#f5f5f5", pants: "#222831", extras: ["corbata"] },
  jijiji:      { kart: "jeep",       build: "robusto", skin: "#c68e64", hair: "#1a1a1a", hairStyle: "corto",  shirt: "#8fb8de", pants: "#2c3e50" },
  jmario:      { kart: "carreras",   build: "robusto", skin: "#e3b48f", hair: "#e3b48f", hairStyle: "calvo",  shirt: "#1f2a44", pants: "#3b3b3b" },
  elnuevorey:  { kart: "clasica",    build: "nino",    skin: "#f0c8a0", hair: "#5a3a22", hairStyle: "crespo", shirt: "#cfe3f5", pants: "#34495e", extras: ["tirantes", "corona"] },
  westcol:     { kart: "carreras",   build: "flaco",   skin: "#c99a70", hair: "#0f0f0f", hairStyle: "corto",  shirt: "#4a6fa5", pants: "#1c1c1c" },
  octaviomesa: { kart: "chiva",      build: "flaco",   skin: "#c08a5e", hair: "#9e9e9e", hairStyle: "corto",  shirt: "#f7f7f2", pants: "#f0ede4", extras: ["sombrero_vueltiao", "carriel"] },
  presi:       { kart: "jeep",       build: "robusto", skin: "#c99c74", hair: "#8a8a8a", hairStyle: "corto",  shirt: "#efe6d2", pants: "#efe6d2", extras: ["saco"] },
  uribito:     { kart: "jeep",       build: "flaco",   skin: "#e2b694", hair: "#eeeeee", hairStyle: "corto",  shirt: "#2b2f3a", pants: "#2b2f3a", extras: ["saco", "corbata"] },
  gallo:       { kart: "carreras",   build: "normal",  skin: "#e6b896", hair: "#20150f", hairStyle: "largo",  shirt: "#151515", pants: "#151515" },
  talcual:     { kart: "transmilenio", build: "normal", skin: "#f2c9a0", hair: "#141414", hairStyle: "corto", shirt: "#e8732a", pants: "#2c3e50" },
  granocafe:   { kart: "jeep",       build: "gordito", skin: "#f7f7f7", hair: "#f2c21b", hairStyle: "corto",  shirt: "#f2c21b", pants: "#d62828" },
  padreminuto: { kart: "transmilenio", build: "flaco", skin: "#e9c2a0", hair: "#d9d9d9", hairStyle: "corto",  shirt: "#151515", pants: "#151515", extras: ["alzacuello"] },
  pabloescobar: { kart: "chiva",     build: "robusto", skin: "#e0b490", hair: "#1a1410", hairStyle: "corto",  shirt: "#7d8460", pants: "#3a3a3a" },
  jamestombo:  { kart: "carreras",   build: "normal",  skin: "#d9a77c", hair: "#1a1a1a", hairStyle: "corto",  shirt: "#c6f000", pants: "#3d4a2a", extras: ["gorra_policia"] },
  edwardporras: { kart: "transmilenio", build: "robusto", skin: "#e8b48f", hair: "#1c1510", hairStyle: "corto", shirt: "#1d2540", pants: "#2a2a30", extras: ["saco"] },
  yeisonjimenez: { kart: "avioneta", build: "normal", skin: "#d6a17a", hair: "#151010", hairStyle: "corto", shirt: "#e6dcc6", pants: "#2b2b33", extras: ["sombrero_vaquero", "cadena"] },
  pastrana:    { kart: "jeep",       build: "normal",  skin: "#e6bc98", hair: "#6b5a4a", hairStyle: "corto",  shirt: "#3a3f47", pants: "#3a3f47", extras: ["saco", "corbata"] },
  amparo:      { kart: "carreras",   build: "flaco",   skin: "#f0c8a6", hair: "#a8743c", hairStyle: "largo",  shirt: "#232a3a", pants: "#232a3a" },
  colmenares:  { kart: "clasica",    build: "flaco",   skin: "#b07a52", hair: "#120c08", hairStyle: "crespo", shirt: "#f2f2f2", pants: "#1c1c24", extras: ["saco", "corbata"] },
  esperanza:   { kart: "taxi",       build: "normal",  skin: "#c99572", hair: "#1a1210", hairStyle: "largo",  shirt: "#c9c2b8", pants: "#2b2b33", extras: ["cadena"] },
  epacolombia: { kart: "chiva",      build: "normal",  skin: "#d9a57c", hair: "#2a1a10", hairStyle: "largo",  shirt: "#fcd116", pants: "#003893", extras: ["gorro_colombia"] },
};
// ESTADÍSTICAS: salen de la contextura del piloto y del tipo de carro.
//  speed = velocidad máxima, accel = arranque, weight = peso (empuja más y
//  lo mueven menos en los choques), handling = qué tan rápido gira.
// Las diferencias son pequeñas a propósito: todos pueden ganar.
const BUILD_STATS = {
  gordito: { speed: 0.96, accel: 0.90, weight: 1.55, handling: 0.92 },
  robusto: { speed: 0.98, accel: 0.95, weight: 1.30, handling: 0.96 },
  normal:  { speed: 1.00, accel: 1.00, weight: 1.00, handling: 1.00 },
  flaco:   { speed: 1.02, accel: 1.07, weight: 0.80, handling: 1.05 },
  nino:    { speed: 1.03, accel: 1.12, weight: 0.65, handling: 1.08 },
};
const KART_STATS = {          // se suman a lo de la contextura
  clasica:      { speed: 0,     accel: 0.02,  weight: 0,     handling: 0.03 },
  carreras:     { speed: 0.015, accel: 0,     weight: -0.05, handling: 0.02 },
  chiva:        { speed: -0.01, accel: -0.03, weight: 0.20,  handling: -0.03 },
  jeep:         { speed: 0,     accel: 0,     weight: 0.10,  handling: 0 },
  transmilenio: { speed: -0.01, accel: -0.04, weight: 0.25,  handling: -0.04 },
  avioneta:     { speed: 0.015, accel: 0.02,  weight: -0.10, handling: 0 },
  taxi:         { speed: 0.01,  accel: 0.03,  weight: 0.05,  handling: 0.02 },
  moto:         { speed: 0.02,  accel: 0.06,  weight: -0.20, handling: 0.06 },
  willys:       { speed: 0,     accel: 0.01,  weight: 0.10,  handling: 0 },
  brasilia:     { speed: 0.01,  accel: -0.05, weight: 0.30,  handling: -0.05 },
  tractomula:   { speed: 0,     accel: -0.07, weight: 0.45,  handling: -0.07 },
  bicicleta:    { speed: -0.01, accel: 0.08,  weight: -0.30, handling: 0.08 },
  mula:         { speed: -0.03, accel: 0.03,  weight: 0.05,  handling: 0.07 },
  torito:       { speed: -0.02, accel: 0.03,  weight: -0.05, handling: 0.03 },
  motocarro:    { speed: -0.01, accel: 0.02,  weight: 0,     handling: 0 },
  tanqueta:     { speed: -0.02, accel: -0.08, weight: 0.60,  handling: -0.08 },
  motourbana:   { speed: 0.015, accel: 0.06,  weight: -0.20, handling: 0.06 },
  motopolicia:  { speed: 0.025, accel: 0.05,  weight: -0.15, handling: 0.05 },
  buseta:       { speed: 0,     accel: -0.03, weight: 0.20,  handling: -0.02 },
};

// Carros que se pueden elegir (pantalla ELIGE TU CARRO, después del personaje)
const KARTS = [
  { id: "clasica",      name: "BALINERA CLÁSICA" },
  { id: "carreras",     name: "BÓLIDO DE CARRERAS" },
  { id: "chiva",        name: "CHIVA" },
  { id: "jeep",         name: "JEEP WILLYS" },
  { id: "willys",       name: "WILLYS CAFETERO" },
  { id: "transmilenio", name: "TRANSMILENIO" },
  { id: "brasilia",     name: "BUS EXPRESO BRASILIA" },
  { id: "tractomula",   name: "TRACTOMULA" },
  { id: "taxi",         name: "TAXI AMARILLO" },
  { id: "moto",         name: "MOTO" },
  { id: "bicicleta",    name: "BICICLETA" },
  { id: "mula",         name: "MULA DE CARGA" },
  { id: "torito",       name: "TORITO VAQUITA" },
  { id: "motocarro",    name: "MOTOCARRO" },
  { id: "tanqueta",     name: "TANQUETA DE POLICÍA" },
  { id: "motourbana",   name: "MOTO URBANA" },
  { id: "motopolicia",  name: "MOTO DE POLICÍA" },
  { id: "buseta",       name: "BUSETA ESCOLAR" },
  { id: "avioneta",     name: "AVIONETA DE YEISON JIMÉNEZ" },
];
// Trajes alternativos ("skins") que se eligen en la pantalla del carro
const CHAR_SKINS = {
  pastrana: [
    { id: "", name: "TRAJE" },
    { id: "sena", name: "UNIFORME DEL SENA", look: { shirt: "#1f2a4a", pants: "#1f2a4a", extras: ["logo_sena"] } },
  ],
  jamestombo: [
    { id: "", name: "POLICÍA" },
    { id: "seleccion", name: "CAMISETA DE LA SELECCIÓN", look: { shirt: "#fcd116", pants: "#003893", extras: ["camiseta_seleccion"] } },
  ],
};

function statsOf(character) {
  const look = lookOf(character);
  const b = BUILD_STATS[look.build] || BUILD_STATS.normal;
  const k = KART_STATS[look.kart || "clasica"] || KART_STATS.clasica;
  return {
    speed: b.speed + k.speed, accel: b.accel + k.accel,
    weight: b.weight + k.weight, handling: b.handling + k.handling,
  };
}

function lookOf(character) {
  return Object.assign(
    { build: "normal", skin: "#c69b72", hair: "#241a12", hairStyle: "corto", shirt: null, pants: "#27384f", extras: [] },
    (character && CHAR_LOOKS[character.id]) || {},
    // el carro que el jugador eligió (si eligió uno distinto al suyo)
    character && character.kart ? { kart: character.kart } : {},
    // traje alternativo elegido (por ejemplo, el uniforme del SENA)
    (character && character.skin && CHAR_SKINS[character.id] &&
      (CHAR_SKINS[character.id].find((s) => s.id === character.skin) || {}).look) || {}
  );
}
