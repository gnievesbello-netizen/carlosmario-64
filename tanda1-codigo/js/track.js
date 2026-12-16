// Sistema de MUNDOS del Grand Prix de Carlos Mario 64.
// Cada mundo define sus puntos de control (curva cerrada Catmull-Rom en XZ,
// con 'y' para lomas y bajadas), su ancho de carretera, su tema de colores y
// sus adornos especiales (túneles, estatuas, colinas, edificios).
//
// Globals mutables que consume race.js: TRACK_CURVE, TRACK_LENGTH,
// ROAD_WIDTH, ROAD_HALF, WORLD. Se cambian con setWorld(i).

// ---------- Definición de los tres mundos ----------
const WORLDS = [
  // ---------------- MUNDO 1: el circuito original (plano) ----------------
  {
    id: "carlosmario",
    name: "COLOMBIA CITY",
    subtitle: "COLOMBIA CITY",
    roadWidth: 34,
    // Circuito urbano: recta de meta larga, chicanas, una horquilla y eses.
    build: function () {
      const P = [
        [   0,  300], [-150,  300], [-280,  290], [-360,  230], [-380,  130],  // recta de meta y curva
        [-330,   60], [-250,   40], [-200,  -20], [-230, -100], [-330, -130],  // chicana
        [-400, -200], [-380, -300], [-290, -350], [-170, -330], [-100, -260],  // horquilla de abajo
        [ -20, -200], [  60, -250], [ 120, -340], [ 230, -370], [ 340, -320],  // eses
        [ 380, -220], [ 320, -140], [ 230, -110], [ 200,  -30], [ 260,   40],  // bajada en zigzag
        [ 370,   60], [ 420,  150], [ 380,  250], [ 280,  300], [ 150,  305],  // curva final
      ];
      return P.map((p) => new THREE.Vector3(p[0], 0, p[1]));
    },
    theme: {
      sky: ["#1f78e0", "#7fc0ff", "#d9f0ff"],
      fog: [0xbfe3ff, 110, 380],
      hemi: [0xffffff, 0x557733],
      grass: ["#3f9e3f", "#46ab46"],
      wall: ["#f4c20d", "#1d4ed8"],   // bloques azul/amarillo
      pano: "hills",
    },
    features: {},
  },

  // ---------------- MUNDO 2: lomas, bajadas y túneles ----------------
  {
    id: "lomas",
    name: "MUNDO 2",
    subtitle: "LOMAS Y TÚNELES",
    roadWidth: 36,
    // Recorrido largo y ondulado por el campo: curvas enlazadas, lomas y
    // bajadas que se mantienen SOBRE el césped (no trincheras). [x, z, altura]
    build: function () {
      const P = [
        [   0, -330,  8], [ 160, -340, 14], [ 300, -300, 22], [ 400, -200, 18], [ 420,  -80,  8],
        [ 350,    0,  4], [ 250,   20, 10], [ 200,  100, 18], [ 250,  190, 24], [ 360,  230, 20],
        [ 430,  320, 12], [ 380,  420,  6], [ 250,  440,  4], [ 120,  380, 10], [  40,  280, 18],
        [ -60,  250, 24], [-160,  310, 18], [-280,  360, 10], [-390,  310,  6], [-430,  190, 10],
        [-360,  100, 16], [-250,   60, 22], [-200,  -30, 16], [-260, -120, 10], [-380, -160,  6],
        [-430, -260,  8], [-360, -340, 12], [-220, -350, 10], [-110, -330,  8],
      ];
      return P.map((p) => new THREE.Vector3(p[0], p[2], p[1]));
    },
    theme: {
      sky: ["#ffd54a", "#ffe9a0", "#eaf7c8"],   // cielo cálido estilo pradera
      fog: [0xf3eab0, 150, 460],
      hemi: [0xfff3c4, 0x6b8f3a],
      grass: ["#4fb24a", "#58c152"],
      wall: ["#e84d3d", "#2f8f36"],             // bloques rojo/verde
      pano: "bighills",
    },
    features: {
      // túneles: tramos (u0..u1) donde la pista pasa bajo una bóveda
      tunnels: [{ u0: 0.16, u1: 0.22 }, { u0: 0.62, u1: 0.68 }],
      bigHills: true,
    },
  },

  // ---------------- MUNDO 3: circuito del estadio (serpenteante, con rampas) --
  {
    id: "estadio",
    name: "MUNDO 3",
    subtitle: "ESTADIO DE LAS ESTATUAS",
    roadWidth: 38,
    // Trazado complejo inspirado en el mapa: horquillas, eses y rectas.
    // Algunos puntos llevan altura (y) para formar RAMPAS con salto.
    build: function () {
      const P = [
        [ -50, 240,  0],   // 0  meta (recta inferior)
        [-205, 235,  0],   // 1  recta inferior-izq
        [-305, 165,  0],   // 2  curva inferior-izq
        [-305,  35,  0],   // 3  recta izquierda
        [-225, -25,  0],   // 4  entra (pellizco izq)
        [-290,-125,  0],   // 5  sale, sube
        [-225,-220,  0],   // 6  esquina superior-izq
        [-105,-220,  0],   // 7  recta superior
        [ -70,-105,  0],   // 8  ese: baja
        [  35,-130,  0],   // 9  ese: vuelve
        [  45,-235,  0],   // 10 pico superior-centro
        [ 180,-230,  0],   // 11 recta superior-der
        [ 300,-150,  0],   // 12 esquina superior-der
        [ 250, -35,  0],   // 13 pellizco der
        [ 325,  65,  0],   // 14 panza derecha
        [ 280, 170,  0],   // 15 baja por la derecha
        [ 210, 240,  0],   // 16 esquina inferior-der (entra a la recta de meta)
        // La recta de meta es un tramo limpio z=240 desde aquí hasta el punto 0.
        // (Antes había una horquilla que se doblaba sobre la meta y hacía que
        //  la parrilla de salida apareciera dentro de un muro cruzado.)
      ];
      const K = 1.35;   // agrandado: más largo, mismas curvas
      return P.map((p) => new THREE.Vector3(p[0] * K, p[2], p[1] * K));
    },
    theme: {
      sky: ["#1f9fd0", "#7fd4e8", "#eafbff"],   // cielo de estadio, azul brillante
      fog: [0xdff4ff, 170, 540],
      hemi: [0xffffff, 0x4f6a44],
      grass: ["#49ab49", "#57bb57"],
      wall: ["#ffffff", "#e23b3b"],             // vallas rojo/blanco
      pano: "city",
    },
    features: {
      // estatuas DORADAS grandes, junto a la pista para que se vean al pasar
      statues: [
        { type: "man",   x: -162, z: 162, scale: 3.0, rot: 0.9 },
        { type: "woman", x:  162, z: -81, scale: 3.0, rot: -1.2 },
      ],
      fountain: { x: 10, z: 10, radius: 30 },
      buildings: true,
      grandstand: { u0: 0.015, u1: 0.075 },      // gradería junto a la recta de meta
      ramps: [0.21, 0.52, 0.80],                  // paneles-rampa (salto pequeño)
    },
  },

  // ---------------- MUNDO 4: Navidad colombiana (de noche, pólvora) ----------
  {
    id: "navidad",
    name: "MUNDO 4",
    subtitle: "NAVIDAD COLOMBIANA",
    roadWidth: 36,
    // Pueblo de montaña en diciembre: subidas y bajadas EMPINADAS.
    // Calles del pueblo que suben y bajan, con varias curvas cerradas. [x, z, altura]
    build: function () {
      const P = [
        [   0,  330, 20], [-170,  320, 30], [-320,  260, 40], [-400,  140, 34], [-370,   20, 22],
        [-280,  -20, 14], [-230, -110, 10], [-290, -200, 16], [-400, -250, 26], [-420, -360, 34],
        [-300, -420, 40], [-160, -380, 32], [ -80, -290, 22], [  20, -250, 14], [ 120, -310, 10],
        [ 250, -380, 16], [ 370, -330, 26], [ 400, -210, 36], [ 320, -120, 42], [ 220,  -60, 34],
        [ 200,   40, 24], [ 280,  120, 16], [ 400,  160, 12], [ 430,  270, 18], [ 330,  340, 24],
        [ 170,  345, 22],
      ];
      return P.map((p) => new THREE.Vector3(p[0], p[2], p[1]));
    },
    theme: {
      sky: ["#04060f", "#0a1430", "#2a1d3a"],     // noche: cenit negro-azul, horizonte morado
      fog: [0x0a1226, 150, 500],
      hemi: [0x2a3a66, 0x0a0c16],                 // luna tenue arriba, suelo oscuro
      grass: ["#16311d", "#1b3b24"],              // césped oscuro de noche
      wall: ["#c81d25", "#1f8a3b"],               // vallas rojo/verde navidad
      pano: "night",
      night: true,
    },
    features: {
      bigHills: true,
      fireworks: true,                            // pólvora estallando en el cielo
      christmas: true,                            // casas con luces + iglesia + pinos
      // muñecos de año viejo SENTADOS al borde de la pista (nunca en el asfalto).
      // u = punto del circuito (0..1), side = 1 derecha / -1 izquierda.
      anoViejos: [
        { u: 0.08, side: 1, scale: 1.2 },
        { u: 0.30, side: -1, scale: 1.2 },
        { u: 0.55, side: 1, scale: 1.2 },
        { u: 0.80, side: -1, scale: 1.2 },
      ],
    },
  },

  // ================= COPA 2 =================

  // ---------------- MUNDO 5: MONSERRATE (subir y bajar la montaña) ----------
  {
    id: "monserrate",
    name: "MUNDO 5",
    subtitle: "MONSERRATE",
    roadWidth: 34,
    // Sube por el lado occidental en zigzag hasta la cima (santuario) y baja
    // por el lado oriental. La altura sale del relieve de la montaña.
    build: function () {
      const up = [
        [   0, 440], [-150, 415], [-283, 337], [-390, 215], [-433,  76], [-425, -60],
        [-395,-170], [-330,-195], [-300,-110], [-330,   0], [-286, 165], [-200, 262],
        [-130, 245], [-110, 190], [-190, 110], [-220,   0], [-190,-110], [-130,-140],
        [ -55, -95],
      ];
      // la bajada es el espejo de la subida (x -> -x), recorrida al revés
      const down = up.slice(1).reverse().map(([x, z]) => [-x, z]);
      const P = up.concat([[0, -112]], down);
      return P.map(([x, z]) => new THREE.Vector3(x, monserrateHeight(x, z) + 1.2, z));
    },
    theme: {
      sky: ["#4f8fd8", "#a9d2f5", "#e8f4ff"],
      fog: [0xd6e8f5, 200, 620],
      hemi: [0xffffff, 0x4d6b3a],
      grass: ["#3f8f3a", "#4a9c40"],
      wall: ["#ffffff", "#c0392b"],
      pano: "hills",
    },
    features: { mountain: true, sanctuary: true },
  },

  // ---------------- MUNDO 6: YO ME LLAMO (el escenario del programa) --------
  {
    id: "yomellamo",
    name: "MUNDO 6",
    subtitle: "YO ME LLAMO",
    roadWidth: 34,
    build: function () {
      const P = [
        [   0,  250], [-180,  250], [-320,  200], [-380,   80], [-330,  -30], [-220,  -40],
        [-150,   30], [ -60,   40], [   0,  -40], [ -40, -150], [-160, -200], [-300, -260],
        [-250, -380], [ -80, -390], [  80, -330], [ 200, -380], [ 340, -330], [ 400, -200],
        [ 330, -100], [ 220, -120], [ 150,  -40], [ 230,   60], [ 360,  100], [ 400,  220],
        [ 300,  280], [ 150,  260],
      ];
      return P.map((p) => new THREE.Vector3(p[0], 0, p[1]));
    },
    theme: {
      sky: ["#0b0420", "#2a0e4a", "#5a1d6e"],     // estudio de TV: oscuro con luces
      fog: [0x1a0b2e, 180, 600],
      hemi: [0x8f7ad8, 0x1a1030],
      grass: ["#1d1530", "#241a3a"],              // piso del set
      wall: ["#f5c518", "#7b2cbf"],               // dorado / morado
      pano: "night",
      night: true,
      studio: true,
    },
    features: { yomellamo: true },
  },

  // ---------------- MUNDO 7: ARA (alrededor del supermercado) ---------------
  {
    id: "ara",
    name: "MUNDO 7",
    subtitle: "SUPERMERCADO ARA",
    roadWidth: 36,
    build: function () {
      const P = [
        [   0,  320], [-200,  320], [-360,  260], [-420,  120], [-400,  -40], [-330, -140],
        [-230, -120], [-170, -200], [-220, -300], [-120, -380], [  40, -350], [ 110, -250],
        [ 230, -300], [ 360, -260], [ 420, -120], [ 350,    0], [ 250,   20], [ 220,  120],
        [ 320,  200], [ 260,  300], [ 130,  320],
      ];
      return P.map((p) => new THREE.Vector3(p[0], 0, p[1]));
    },
    theme: {
      sky: ["#ff9a3c", "#ffc27a", "#ffe9c7"],     // atardecer naranja Ara
      fog: [0xffe0b8, 200, 620],
      hemi: [0xffffff, 0x8a6a40],
      grass: ["#6b6b70", "#737378"],              // parqueadero
      wall: ["#f7941d", "#e2231a"],               // naranja / rojo
      pano: "hills",
    },
    features: { store: "ara" },
  },

  // ---------------- MUNDO 8: D1 (entre las góndolas) ------------------------
  {
    id: "d1",
    name: "MUNDO 8",
    subtitle: "TIENDA D1",
    roadWidth: 34,
    build: function () {
      const P = [
        [   0,  300], [-200,  300], [-330,  280], [-360,  170], [-250,  140], [-120,  150],
        [ -60,   80], [-150,   10], [-300,    0], [-370,  -80], [-330, -190], [-200, -200],
        [ -80, -180], [   0, -260], [  80, -360], [ 240, -360], [ 340, -280], [ 330, -160],
        [ 220, -120], [ 140,  -40], [ 220,   40], [ 340,   60], [ 380,  170], [ 300,  280],
        [ 150,  300],
      ];
      return P.map((p) => new THREE.Vector3(p[0], 0, p[1]));
    },
    theme: {
      sky: ["#e8eef5", "#f4f7fa", "#ffffff"],
      fog: [0xf2f2f2, 200, 620],
      hemi: [0xffffff, 0x9a9a9a],
      grass: ["#d9d9d9", "#e3e3e3"],              // baldosa clara
      wall: ["#e2231a", "#ffffff"],               // rojo / blanco D1
      pano: "hills",
    },
    features: { store: "d1", shelves: true },
  },
];

// Relieve de Monserrate: cerro con cima en el centro (se usa para la pista y el terreno)
function monserrateHeight(x, z) {
  const r = Math.hypot(x, z);
  const R = 560, H = 130;
  if (r >= R) return 0;
  const t = 1 - r / R;
  return H * Math.pow(t, 1.2);
}

// ---------- Estado activo (lo que lee race.js) ----------
let WORLD = WORLDS[0];
let ROAD_WIDTH = WORLD.roadWidth;
let ROAD_HALF = ROAD_WIDTH / 2;
let TRACK_CURVE = new THREE.CatmullRomCurve3(WORLD.build(), true, "catmullrom", 0.5);
let TRACK_LENGTH = TRACK_CURVE.getLength();

// Cambia el mundo activo (0..2) y reconstruye la curva global.
function setWorld(index) {
  WORLD = WORLDS[((index % WORLDS.length) + WORLDS.length) % WORLDS.length];
  ROAD_WIDTH = WORLD.roadWidth;
  ROAD_HALF = ROAD_WIDTH / 2;
  TRACK_CURVE = new THREE.CatmullRomCurve3(WORLD.build(), true, "catmullrom", 0.5);
  TRACK_LENGTH = TRACK_CURVE.getLength();
  return WORLD;
}

// Posición y marco de referencia en el parámetro u (0..1).
// pos incluye la altura (y) para las lomas; la normal es horizontal.
function trackFrame(u) {
  u = ((u % 1) + 1) % 1;
  const pos = TRACK_CURVE.getPointAt(u);
  const tangent = TRACK_CURVE.getTangentAt(u).normalize();
  const normal = new THREE.Vector3(-tangent.z, 0, tangent.x).normalize();
  return { pos, tangent, normal };
}

// Puntos 2D (XZ) para dibujar el minimapa
function minimapPoints(samples = 120) {
  const arr = [];
  for (let i = 0; i <= samples; i++) {
    const p = TRACK_CURVE.getPointAt(i / samples);
    arr.push({ x: p.x, z: p.z });
  }
  return arr;
}
