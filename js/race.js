// Motor de carrera 3D (Three.js / WebGL) estilo Mario Kart 64.
// Cámara de persecución detrás del kart, carretera 3D, rivales en sprites,
// césped, árboles, muro a rayas y niebla para el look clásico de N64.

const MAX_SPEED = 85;        // unidades/seg
const ACCEL = 55;
const BRAKE = 95;
const OFFROAD_MAX = MAX_SPEED * 0.45;
const OFFROAD_DECEL = 70;
const STEER = 16;            // desplazamiento lateral por seg a velocidad máxima
const CENTRIFUGAL = 28;
const TURN_RATE = 2.3;         // rad/seg que gira el carro con el volante a fondo
const SELF_ALIGN = 0.5;        // enderezado suave al soltar (0 = nada)      // deriva muy leve hacia afuera (no "guía" el carro; el volante manda)
const COIN_MAX = 10;          // máximo de monedas que se pueden cargar
const COIN_BONUS = 0.008;     // +0,8 % de velocidad máxima por moneda (hasta +8 %)
const COIN_LOSS = 3;          // monedas que se pierden con cada golpe
const COIN_R = 0.62;          // radio de la moneda (pequeña, no estorba la vista)
const COIN_PICK_R2 = 2.4 * 2.4;
const DIDI_TIME = 4.2;      // hipopótamo Didi: segundos de piloto automático
const DIDI_SPEED = 1.9;     // x MAX_SPEED
const GHOST_TIME = 4.0;     // el chirrete: segundos de fantasma
const BOLSA_COST = 4;         // monedas que cobra LA BOLSA
const FREEZE_TIME = 3.5;      // segundos congelado por el BON ICE
const DRIFT_T1 = 0.7;         // segundos de derrape para el turbo chico (chispas azules)
const DRIFT_T2 = 1.6;         // … y para el súper turbo (chispas naranjas)
const CURVE_PROBE = 6;        // distancia (unidades) para medir cuánto curva la pista
const FIELD_SIZE = 8;        // corredores en pista SIEMPRE (jugadores + rivales), pase lo que pase

class Race {
  // characters: un personaje (1 jugador) o un array de personajes (pantalla dividida)
  constructor(canvas, characters, onFinish, gridOrder) {
    this.canvas = canvas;
    this.characterList = Array.isArray(characters) ? characters : [characters];
    this.numPlayers = this.characterList.length;
    this.character = this.characterList[0]; // compat: 1er jugador
    this.onFinish = onFinish || null;   // callback del Grand Prix (orden final)
    this.gridOrder = gridOrder || null; // orden de parrilla (ids delante→atrás)
    this.world = WORLD;                  // mundo activo (ya fijado por setWorld)

    this.totalLaps = 3;
    this.difficulty = currentDifficulty();   // fija la dificultad para toda la carrera
    this.paused = false;
    this.raceTime = 0;
    this.finished = false;     // true cuando TODOS los humanos terminaron
    this.started = false;
    this.running = false;

    // Máquina de la intro: toma frontal -> toma trasera -> semáforo -> carrera
    this.phase = "introFront";
    this.phaseTime = 0;
    this.INTRO_FRONT = 2.0;
    this.INTRO_BACK = 1.6;
    this.LIGHT_STEP = 1.0;   // duración de cada luz del semáforo

    this.projectiles = [];     // caparazones / bolas de fuego en vuelo
    this.bananas = [];         // plátanos sobre la pista
    this._contacts = new Set();// pares de corredores en contacto (anti-rebote)
    this._finishSeq = 0;       // contador de orden de llegada (humanos y rivales)

    this.keys = {};
    this._onKeyDown = (e) => { if (!this.paused) this.keys[e.code] = true; };
    this._onKeyUp = (e) => { this.keys[e.code] = false; };
    this._loop = this._loop.bind(this);

    this._initThree();
    this._buildWorld();
    this._buildRacers();
    this._buildItemBoxes();
    this._buildCoins();
    this._buildHUD();
  }

  // Progreso para clasificar: los que cruzaron la meta van por orden de llegada
  // (el 1ro en cruzar, primero); los demás por distancia recorrida.
  _rankOf(r) {
    if (r.finished) return this.totalLaps + 1 - (r.finishOrder || 0) * 0.0001;
    return r.progress ?? 0;
  }

  // ¿alguna de las teclas del mapa de un jugador está pulsada?
  _pressed(codes) {
    for (const c of codes) if (this.keys[c]) return true;
    return false;
  }

  // Lee el input de un jugador como booleanos {accel,brake,left,right,use}.
  // Online: un jugador remoto (en el host) trae su input por la red en P.netInput;
  // los jugadores locales lo leen del teclado/táctil con su mapa de teclas.
  _readInput(P) {
    if (P.netInput) return P.netInput;
    return {
      accel: this._pressed(P.inputMap.accel),
      brake: this._pressed(P.inputMap.brake),
      left: this._pressed(P.inputMap.left),
      right: this._pressed(P.inputMap.right),
      use: this._pressed(P.inputMap.use),
    };
  }

  // Mapa de teclas por jugador. Con 1 jugador acepta flechas Y WASD.
  _inputMapFor(index) {
    if (this.numPlayers === 1) {
      return {
        accel: ["ArrowUp", "KeyW"], brake: ["ArrowDown", "KeyS"],
        left: ["ArrowLeft", "KeyA"], right: ["ArrowRight", "KeyD"],
        use: ["Space", "ShiftLeft", "ShiftRight"],
      };
    }
    // Pantalla dividida: J1 (mitad IZQUIERDA) usa WASD, el lado izquierdo del
    // teclado; J2 (mitad DERECHA) usa las flechas.
    if (index === 0) {
      return {
        accel: ["KeyW"], brake: ["KeyS"],
        left: ["KeyA"], right: ["KeyD"], use: ["Space", "KeyF", "ShiftLeft"],
      };
    }
    return {
      accel: ["ArrowUp"], brake: ["ArrowDown"],
      left: ["ArrowLeft"], right: ["ArrowRight"], use: ["ShiftRight", "Enter", "NumpadEnter", "Numpad0", "KeyL"],
    };
  }

  // ---------------- Three.js base ----------------
  _initThree() {
    // En CELULAR el GPU es el cuello de botella (por eso "se traba al andar").
    // Renderizar a 2× con antialias cuesta ~2,5× más píxeles que a 1,5× sin él.
    // Bajamos ambos en móvil: mucho más fluido y casi no se nota en pantalla chica.
    const isMobile = (window.matchMedia && window.matchMedia("(pointer: coarse)").matches) ||
      /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || "");
    const renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: !isMobile,
      powerPreference: "high-performance",
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isMobile ? 1.5 : 2));
    renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer = renderer;

    const th = this.world.theme;
    const scene = new THREE.Scene();
    scene.background = this._skyTexture();
    scene.fog = new THREE.Fog(th.fog[0], th.fog[1], th.fog[2]);
    this.scene = scene;

    this.maxAniso = Math.min(4, renderer.capabilities.getMaxAnisotropy());

    const night = !!th.night;
    scene.add(new THREE.HemisphereLight(th.hemi[0], th.hemi[1], night ? 0.85 : 1.05));
    // De día: sol blanco fuerte. De noche: luz de luna azulada y tenue.
    const sun = new THREE.DirectionalLight(night ? 0x9fb4ff : 0xffffff, night ? 0.3 : 0.75);
    sun.position.set(80, 160, 60);
    scene.add(sun);
    if (night) {
      // relleno cálido bajo, como el resplandor de las luces del pueblo
      scene.add(new THREE.AmbientLight(0x3a2a44, 0.6));
    }
  }

  _skyTexture() {
    const c = document.createElement("canvas");
    c.width = 16; c.height = 256;
    const g = c.getContext("2d");
    const sky = this.world.theme.sky;
    const grad = g.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0, sky[0]);
    grad.addColorStop(0.55, sky[1]);
    grad.addColorStop(1, sky[2]);
    g.fillStyle = grad;
    g.fillRect(0, 0, 16, 256);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  // ---------------- Mundo (carretera, césped, adornos) ----------------
  _buildWorld() {
    // ¿esta pista tiene lomas? (Mundo 2). Con lomas, el relieve baja bastante,
    // así que ponemos el césped MÁS ABAJO que el punto más hondo de la pista
    // para que nunca cubra la carretera ni el kart (antes "el pasto tapaba").
    const hasHills = !!(this.world.features && (this.world.features.bigHills || this.world.features.mountain));
    const GROUND_Y = hasHills ? -7 : -0.3;

    // Césped
    const grassTex = this._grassTexture();
    const grass = new THREE.Mesh(
      new THREE.PlaneGeometry(4000, 4000),
      new THREE.MeshLambertMaterial({ map: grassTex })
    );
    grass.rotation.x = -Math.PI / 2;
    grass.position.y = GROUND_Y;
    this.scene.add(grass);

    // Carretera como cinta a lo largo de la curva (más segmentos si la pista es larga)
    const segs = Math.max(420, Math.ceil(TRACK_LENGTH / 4));
    const roadTex = this._roadTexture();
    roadTex.wrapT = THREE.RepeatWrapping;
    roadTex.wrapS = THREE.ClampToEdgeWrapping;
    roadTex.repeat.set(1, segs / 6);
    roadTex.anisotropy = this.maxAniso;

    const positions = [], uvs = [], indices = [];
    const rumbleL = { pos: [], uv: [], idx: [] };
    const rumbleR = { pos: [], uv: [], idx: [] };
    const wall = { pos: [], uv: [], idx: [] };    // muro derecho (a rayas)
    const wallL = { pos: [], uv: [], idx: [] };   // muro izquierdo (a rayas)
    const skirt = { pos: [], uv: [], idx: [] };   // faldón que baja la pista al terreno
    const RUMBLE = 2.2, WALL_H = 3.5;
    // (hasHills y GROUND_Y se definieron arriba, junto al césped)

    for (let i = 0; i <= segs; i++) {
      const u = i / segs;
      const f = trackFrame(u);
      const n = f.normal;
      const ey = f.pos.y;   // altura de la pista en este punto (lomas)
      const lx = f.pos.x - n.x * ROAD_HALF, lz = f.pos.z - n.z * ROAD_HALF;
      const rx = f.pos.x + n.x * ROAD_HALF, rz = f.pos.z + n.z * ROAD_HALF;
      positions.push(lx, ey, lz, rx, ey, rz);
      const v = i;
      uvs.push(0, v, 1, v);

      // rumble izquierda
      rumbleL.pos.push(lx - n.x * RUMBLE, ey + 0.02, lz - n.z * RUMBLE, lx, ey + 0.02, lz);
      rumbleL.uv.push(0, v, 1, v);
      // rumble derecha
      rumbleR.pos.push(rx, ey + 0.02, rz, rx + n.x * RUMBLE, ey + 0.02, rz + n.z * RUMBLE);
      rumbleR.uv.push(0, v, 1, v);
      // muro exterior derecha (a rayas)
      const wx = rx + n.x * (RUMBLE + 0.5), wz = rz + n.z * (RUMBLE + 0.5);
      wall.pos.push(wx, ey, wz, wx, ey + WALL_H, wz);
      wall.uv.push(u, 0, u, 1);
      // muro exterior izquierda (a rayas)
      const wlx = lx - n.x * (RUMBLE + 0.5), wlz = lz - n.z * (RUMBLE + 0.5);
      wallL.pos.push(wlx, ey, wlz, wlx, ey + WALL_H, wlz);
      wallL.uv.push(u, 0, u, 1);

      // faldón de césped: dos paredes verticales que bajan de los bordes al suelo
      if (hasHills) {
        const olx = lx - n.x * RUMBLE, olz = lz - n.z * RUMBLE;   // borde exterior izq
        const orx = rx + n.x * (RUMBLE + 0.5), orz = rz + n.z * (RUMBLE + 0.5);
        // base del faldón: nunca por encima de la pista (evita faldón invertido)
        const gy = Math.min(GROUND_Y, ey - 0.01);
        // orden: izq-top, izq-ground, der-top, der-ground (dos tiras)
        skirt.pos.push(olx, ey, olz, olx, gy, olz, orx, ey, orz, orx, gy, orz);
        skirt.uv.push(0, 0, 0, 1, 0, 0, 0, 1);
      }

      if (i < segs) {
        const a = i * 2;
        indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
        rumbleL.idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
        rumbleR.idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
        wall.idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
        wallL.idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
        if (hasHills) {
          const s = i * 4;   // 4 vértices de faldón por segmento
          // tira izquierda (vértices s, s+1 y s+4, s+5)
          skirt.idx.push(s, s + 1, s + 4, s + 1, s + 5, s + 4);
          // tira derecha (vértices s+2, s+3 y s+6, s+7)
          skirt.idx.push(s + 2, s + 3, s + 6, s + 3, s + 7, s + 6);
        }
      }
    }

    this.scene.add(this._mesh(positions, uvs, indices,
      new THREE.MeshLambertMaterial({ map: roadTex }), 0.01));

    const rumbleMat = new THREE.MeshLambertMaterial({ map: this._rumbleTexture() });
    rumbleMat.map.wrapS = THREE.RepeatWrapping;
    rumbleMat.map.repeat.set(segs / 3, 1);
    rumbleMat.map.rotation = Math.PI / 2;
    this.scene.add(this._mesh(rumbleL.pos, rumbleL.uv, rumbleL.idx, rumbleMat.clone()));
    this.scene.add(this._mesh(rumbleR.pos, rumbleR.uv, rumbleR.idx, rumbleMat.clone()));

    const wallTex = this._wallTexture();
    wallTex.wrapS = THREE.RepeatWrapping;
    wallTex.repeat.set(segs / 8, 1);
    wallTex.anisotropy = this.maxAniso;
    this.scene.add(this._mesh(wall.pos, wall.uv, wall.idx,
      new THREE.MeshLambertMaterial({ map: wallTex, side: THREE.DoubleSide })));
    const wallTexL = this._wallTexture();
    wallTexL.wrapS = THREE.RepeatWrapping;
    wallTexL.repeat.set(segs / 8, 1);
    wallTexL.anisotropy = this.maxAniso;
    this.scene.add(this._mesh(wallL.pos, wallL.uv, wallL.idx,
      new THREE.MeshLambertMaterial({ map: wallTexL, side: THREE.DoubleSide })));

    // Faldón de césped bajo la pista (solo mundos con lomas)
    if (hasHills && skirt.pos.length) {
      const skirtMat = new THREE.MeshLambertMaterial({
        color: new THREE.Color(this.world.theme.grass[0]), side: THREE.DoubleSide,
      });
      this.scene.add(this._mesh(skirt.pos, skirt.uv, skirt.idx, skirtMat));
    }

    // Línea de meta
    this._buildFinishLine();

    // Semáforo de salida flotante
    this._buildStartLights();

    // Monserrate: el cerro va antes de los árboles (que se apoyan en él)
    const feat0 = this.world.features || {};
    if (feat0.mountain) this._buildMountain();

    // Árboles, arbustos y flores
    this._buildTrees();

    // Público a los lados de la pista (corean "¡Abelardo gonorrea, la gente no copea!")
    this._buildCrowds();

    // Montañas de fondo, nubes y flores
    this._buildScenery();

    // Adornos especiales del mundo activo
    const feat = this.world.features || {};
    if (feat.tunnels) this._buildTunnels(feat.tunnels);
    if (feat.bigHills) this._buildBigHills();
    if (feat.fountain) this._buildFountain(feat.fountain);
    if (feat.statues) this._buildStatues(feat.statues);
    if (feat.grandstand) this._buildStadium(feat.grandstand);
    if (feat.ramps) this._buildRampPads(feat.ramps);
    if (feat.buildings) this._buildBuildings();
    if (feat.christmas) this._buildChristmasTown();
    if (feat.anoViejos) this._buildAnoViejos(feat.anoViejos);
    if (feat.fireworks) this._buildFireworks();
    if (feat.sanctuary) this._buildSanctuary();
    if (feat.yomellamo) this._buildYoMeLlamo();
    if (feat.store) this._buildSupermarket(feat.store);

    // Vallas publicitarias y tiendas con logos (no en el pueblo navideño de noche)
    if (!this.world.theme.night) {
      this._loadAds();
      this._buildBillboards();
      this._buildStores();
    }

    // Retenes de la patria: controles de policía repartidos por la pista
    this._buildRetenes();
  }

  // =====================================================================
  //  COPA 2: Monserrate, Yo Me Llamo, Ara y D1
  // =====================================================================

  // Altura del terreno en (x, z). En Monserrate es el cerro, recortado o
  // rellenado junto a la carretera para que la vía quede siempre apoyada.
  _groundY(x, z) {
    if (!this._terrainFn) return 0;
    return this._terrainFn(x, z);
  }

  // Muestras de la pista en cubetas de 40x40 para buscar el punto más cercano rápido
  _trackBuckets() {
    if (this._tb) return this._tb;
    const N = Math.ceil(TRACK_LENGTH / 4), cell = 40, map = new Map();
    for (let i = 0; i < N; i++) {
      const p = TRACK_CURVE.getPointAt(i / N);
      const k = Math.floor(p.x / cell) + "," + Math.floor(p.z / cell);
      if (!map.has(k)) map.set(k, []);
      map.get(k).push(p);
    }
    return (this._tb = { map, cell });
  }
  _nearestTrackPoint(x, z, maxCells = 2) {
    const { map, cell } = this._trackBuckets();
    const cx = Math.floor(x / cell), cz = Math.floor(z / cell);
    let best = null, bd = Infinity;
    for (let i = -maxCells; i <= maxCells; i++) for (let j = -maxCells; j <= maxCells; j++) {
      const arr = map.get((cx + i) + "," + (cz + j));
      if (!arr) continue;
      for (const p of arr) {
        const d = (p.x - x) * (p.x - x) + (p.z - z) * (p.z - z);
        if (d < bd) { bd = d; best = p; }
      }
    }
    return best ? { p: best, d: Math.sqrt(bd) } : null;
  }

  // El punto del terreno más alejado de la pista (para poner edificios grandes)
  _emptySpot(avoid = [], range = 380) {
    let best = null, bd = -1;
    for (let x = -range; x <= range; x += 20) for (let z = -range; z <= range; z += 20) {
      const n = this._nearestTrackPoint(x, z, 6);
      let d = n ? n.d : 999;
      for (const a of avoid) d = Math.min(d, Math.hypot(a.x - x, a.z - z) - (a.r || 0));
      if (d > bd) { bd = d; best = { x, z, d }; }
    }
    return best;
  }

  // Ángulo para que un objeto en (x, z) mire hacia la pista
  _faceTrack(x, z) {
    const n = this._nearestTrackPoint(x, z, 8);
    if (!n) return 0;
    return Math.atan2(n.p.x - x, n.p.z - z);
  }

  // Lista de cosas animadas del escenario (reflectores, teleférico, loros…)
  _addDecorAnim(fn) { (this._decor || (this._decor = [])).push(fn); }
  _updateDecor(dt) {
    if (this._hail && this._hail.length) this._updateHail(dt);
    if (!this._decor) return;
    this._decorT = (this._decorT || 0) + dt;
    for (const fn of this._decor) fn(this._decorT, dt);
  }

  // ---------------- MONSERRATE: el cerro ----------------
  _buildMountain() {
    const band = ROAD_HALF + 4;
    this._terrainFn = (x, z) => {
      const h0 = monserrateHeight(x, z);
      const n = this._nearestTrackPoint(x, z, 2);
      if (!n) return h0;
      const target = n.p.y - 0.9;                       // justo debajo de la vía
      const off = Math.max(0, n.d - band) * 0.7;        // talud a lado y lado
      return h0 > target ? Math.min(h0, target + off) : Math.max(h0, target - off);
    };
    const S = Math.ceil(2 * (Math.max(620, this._trackExtent() + 260) + 40)), SEG = 180;   // cubre hasta el panorama
    const geo = new THREE.PlaneGeometry(S, S, SEG, SEG);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position;
    const colors = [];
    const low = new THREE.Color(this.world.theme.grass[0]), high = new THREE.Color(0x6f7f4a), rock = new THREE.Color(0x8a8270);
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      const y = this._terrainFn(x, z);
      pos.setY(i, y);
      const t = Math.min(1, y / 130);
      const c = low.clone().lerp(high, t);
      if (y > 112) c.lerp(rock, (y - 112) / 18);
      colors.push(c.r, c.g, c.b);
    }
    geo.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
    geo.computeVertexNormals();
    const tex = this._grassTexture();
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(60, 60);
    const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ map: tex, vertexColors: true }));
    mesh.position.y = -0.05;
    this.scene.add(mesh);
  }

  // Santuario blanco en la cima + teleférico que sube desde abajo
  _buildSanctuary() {
    const top = monserrateHeight(0, 0);
    const white = new THREE.MeshLambertMaterial({ color: 0xf4f1ea });
    const roofMat = new THREE.MeshLambertMaterial({ color: 0x9c3b2a });
    const dark = new THREE.MeshLambertMaterial({ color: 0x3a2a20 });
    const g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.BoxGeometry(22, 16, 40), white); body.position.y = 8; g.add(body);
    const roof = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 14, 8, 4, 1), roofMat);
    roof.rotation.y = Math.PI / 4; roof.scale.set(1.1, 1, 2.0); roof.position.y = 20; g.add(roof);
    for (const sx of [-8, 8]) {
      const tower = new THREE.Mesh(new THREE.BoxGeometry(7, 30, 7), white); tower.position.set(sx, 15, 22); g.add(tower);
      const dome = new THREE.Mesh(new THREE.SphereGeometry(4.2, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), roofMat);
      dome.position.set(sx, 30, 22); g.add(dome);
      const bell = new THREE.Mesh(new THREE.BoxGeometry(3, 4, 0.4), dark); bell.position.set(sx, 24, 25.6); g.add(bell);
    }
    const door = new THREE.Mesh(new THREE.BoxGeometry(5, 8, 0.4), dark); door.position.set(0, 4, 20.2); g.add(door);
    const crossMat = new THREE.MeshLambertMaterial({ color: 0xffd34d, emissive: 0x403000 });
    const cv = new THREE.Mesh(new THREE.BoxGeometry(0.8, 7, 0.8), crossMat); cv.position.set(0, 37, 22); g.add(cv);
    const ch = new THREE.Mesh(new THREE.BoxGeometry(4, 0.8, 0.8), crossMat); ch.position.set(0, 38.5, 22); g.add(ch);
    g.position.set(0, top - 1, 0);
    g.rotation.y = Math.PI;   // la fachada mira al sur (de donde sale la carrera)
    this.scene.add(g);

    // Teleférico: cable desde la cima hasta la base (por encima de la pista)
    const A = new THREE.Vector3(10, top + 16, 10), B = new THREE.Vector3(560, 30, 560);
    const len = A.distanceTo(B);
    const cableGeo = new THREE.CylinderGeometry(0.25, 0.25, len, 6);
    const cable = new THREE.Mesh(cableGeo, new THREE.MeshLambertMaterial({ color: 0x222222 }));
    cable.position.copy(A).add(B).multiplyScalar(0.5);
    cable.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), B.clone().sub(A).normalize());
    this.scene.add(cable);
    const cabins = [0, 0.5].map((off) => {
      const c = new THREE.Group();
      const box = new THREE.Mesh(new THREE.BoxGeometry(6, 5, 8), new THREE.MeshLambertMaterial({ color: 0xd62828 }));
      box.position.y = -5; c.add(box);
      const win = new THREE.Mesh(new THREE.BoxGeometry(6.2, 2, 6), new THREE.MeshLambertMaterial({ color: 0xbfe3ff }));
      win.position.y = -4.2; c.add(win);
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.4, 5, 0.4), new THREE.MeshLambertMaterial({ color: 0x333333 }));
      arm.position.y = -1.5; c.add(arm);
      this.scene.add(c);
      return { c, off };
    });
    this._addDecorAnim((t) => {
      for (const k of cabins) {
        const s = (t * 0.03 + k.off) % 2;
        const f = s < 1 ? s : 2 - s;          // sube y baja
        k.c.position.copy(A).lerp(B, f);
      }
    });
  }

  // ---------------- YO ME LLAMO: el escenario ----------------
  _buildYoMeLlamo() {
    const spot = this._emptySpot([], 300);
    const g = new THREE.Group();
    // tarima
    const stageMat = new THREE.MeshLambertMaterial({ color: 0x1b1030 });
    const edgeMat = new THREE.MeshLambertMaterial({ color: 0xf5c518, emissive: 0x5a4300 });
    const stage = new THREE.Mesh(new THREE.BoxGeometry(70, 4, 36), stageMat); stage.position.y = 2; g.add(stage);
    const edge = new THREE.Mesh(new THREE.BoxGeometry(71, 0.8, 0.8), edgeMat); edge.position.set(0, 4.2, 18); g.add(edge);
    // pantalla gigante con el logo
    const logo = this._canvasTexture((c, w, h) => {
      const gr = c.createLinearGradient(0, 0, 0, h);
      gr.addColorStop(0, "#3a0d6b"); gr.addColorStop(1, "#12062a");
      c.fillStyle = gr; c.fillRect(0, 0, w, h);
      for (let i = 0; i < 90; i++) {
        c.fillStyle = `rgba(255,${200 + Math.random() * 55 | 0},120,${0.3 + Math.random() * 0.6})`;
        c.beginPath(); c.arc(Math.random() * w, Math.random() * h, 1 + Math.random() * 2.5, 0, Math.PI * 2); c.fill();
      }
      c.textAlign = "center"; c.textBaseline = "middle";
      c.font = "900 120px Arial Black, Arial, sans-serif";
      c.lineWidth = 14; c.strokeStyle = "#5a1d00"; c.strokeText("YO ME", w / 2, h * 0.34);
      c.strokeText("LLAMO", w / 2, h * 0.72);
      const gold = c.createLinearGradient(0, h * 0.2, 0, h * 0.85);
      gold.addColorStop(0, "#fff3a0"); gold.addColorStop(0.5, "#f5c518"); gold.addColorStop(1, "#c8860a");
      c.fillStyle = gold; c.fillText("YO ME", w / 2, h * 0.34); c.fillText("LLAMO", w / 2, h * 0.72);
    }, 512, 384);
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(56, 42), new THREE.MeshBasicMaterial({ map: logo }));
    screen.position.set(0, 27, -15); g.add(screen);
    const frame = new THREE.Mesh(new THREE.BoxGeometry(60, 46, 1), edgeMat); frame.position.set(0, 27, -15.7); g.add(frame);
    // arco de bombillos alrededor de la pantalla
    const bulbMat = new THREE.MeshBasicMaterial({ color: 0xfff1a8 });
    const bulbs = [];
    for (let i = 0; i <= 24; i++) {
      const a = Math.PI * (i / 24);
      const b = new THREE.Mesh(new THREE.SphereGeometry(0.9, 8, 6), bulbMat.clone());
      b.position.set(Math.cos(a) * 34, 27 + Math.sin(a) * 30, -14); g.add(b); bulbs.push(b);
    }
    // micrófono gigante en el centro de la tarima
    const micMat = new THREE.MeshLambertMaterial({ color: 0x2b2b2b });
    const stand = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 14, 8), micMat); stand.position.set(0, 11, 6); g.add(stand);
    const base = new THREE.Mesh(new THREE.CylinderGeometry(3, 3, 0.6, 16), micMat); base.position.set(0, 4.3, 6); g.add(base);
    const mic = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.6, 3.5, 12), micMat); mic.position.set(0, 19, 6); g.add(mic);
    const grill = new THREE.Mesh(new THREE.SphereGeometry(1.4, 12, 10), new THREE.MeshLambertMaterial({ color: 0xc0c0c0, emissive: 0x222222 }));
    grill.position.set(0, 21.4, 6); g.add(grill);
    // mesa del jurado (3 sillas rojas) frente a la tarima
    const desk = new THREE.Mesh(new THREE.BoxGeometry(30, 4, 5), new THREE.MeshLambertMaterial({ color: 0x7b2cbf }));
    desk.position.set(0, 2, 32); g.add(desk);
    const deskTop = new THREE.Mesh(new THREE.BoxGeometry(31, 0.6, 6), edgeMat); deskTop.position.set(0, 4.3, 32); g.add(deskTop);
    for (const sx of [-9, 0, 9]) {
      const chair = new THREE.Mesh(new THREE.BoxGeometry(4, 7, 1), new THREE.MeshLambertMaterial({ color: 0xc81d25 }));
      chair.position.set(sx, 3.5, 36); g.add(chair);
    }
    // reflectores con haces de luz que se mueven
    const beamMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.16, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
    const beamCols = [0xff4fd8, 0x4fc3ff, 0xfff15a, 0x7dff6a, 0xff8a3d, 0xb36bff];
    const beams = beamCols.map((col, i) => {
      const piv = new THREE.Group();
      piv.position.set(-30 + i * 12, 48, -12);
      const cone = new THREE.Mesh(new THREE.ConeGeometry(9, 70, 16, 1, true), beamMat.clone());
      cone.material.color.setHex(col);
      cone.position.y = -35;
      piv.add(cone);
      const lamp = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 1.6, 2.5, 10), micMat); piv.add(lamp);
      g.add(piv);
      return piv;
    });
    g.position.set(spot.x, 0, spot.z);
    g.rotation.y = this._faceTrack(spot.x, spot.z);
    // si hay poco espacio, se achica un poco para no invadir la pista
    const sc = Math.max(0.55, Math.min(1, (spot.d - 10) / 60));
    g.scale.setScalar(sc);
    this.scene.add(g);
    this._addDecorAnim((t) => {
      beams.forEach((b, i) => {
        b.rotation.z = Math.sin(t * 0.9 + i) * 0.6;
        b.rotation.x = 0.5 + Math.cos(t * 0.7 + i * 1.7) * 0.35;
      });
      bulbs.forEach((b, i) => { b.material.color.setHex(((i + Math.floor(t * 4)) % 3) ? 0xfff1a8 : 0xff4fd8); });
    });
    // reflectores grandes alrededor de la pista que barren el cielo
    for (let i = 0; i < 8; i++) {
      const u = i / 8 + 0.03, f = trackFrame(u), side = i % 2 ? 1 : -1;
      const d = ROAD_HALF + 12;
      const piv = new THREE.Group();
      piv.position.set(f.pos.x + f.normal.x * d * side, 0, f.pos.z + f.normal.z * d * side);
      const cone = new THREE.Mesh(new THREE.ConeGeometry(10, 120, 16, 1, true), beamMat.clone());
      cone.material.color.setHex(beamCols[i % beamCols.length]);
      cone.material.opacity = 0.1;
      cone.rotation.x = Math.PI; cone.position.y = 60;
      piv.add(cone);
      this.scene.add(piv);
      this._addDecorAnim((t) => { piv.rotation.z = Math.sin(t * 0.6 + i) * 0.45; piv.rotation.x = Math.cos(t * 0.5 + i * 2) * 0.3; });
    }
  }

  // ---------------- ARA / D1: el supermercado ----------------
  _buildSupermarket(brand) {
    this._loadAds();
    const logoTex = this.adTex[brand];
    const main = brand === "ara" ? 0xf7941d : 0xe2231a;
    const accent = brand === "ara" ? 0xe2231a : 0xffffff;
    const spots = [];
    const makeStore = (scale) => {
      const s = this._emptySpot(spots, 330);
      if (!s || s.d < 40) return null;
      const W = Math.min(110, (s.d - 14) * 1.3) * scale, D = W * 0.6, H = 22 * scale;
      const g = new THREE.Group();
      const body = new THREE.Mesh(new THREE.BoxGeometry(W, H, D), new THREE.MeshLambertMaterial({ color: 0xf5f5f5 }));
      body.position.y = H / 2; g.add(body);
      const band = new THREE.Mesh(new THREE.BoxGeometry(W + 1, H * 0.35, D + 1), new THREE.MeshLambertMaterial({ color: main }));
      band.position.y = H * 0.82; g.add(band);
      const stripe = new THREE.Mesh(new THREE.BoxGeometry(W + 1.2, 1.2, D + 1.2), new THREE.MeshLambertMaterial({ color: accent }));
      stripe.position.y = H * 0.62; g.add(stripe);
      const logo = new THREE.Mesh(new THREE.PlaneGeometry(H * 0.9, H * 0.9 * (logoTex.image && logoTex.image.height ? logoTex.image.height / logoTex.image.width : 0.9)), new THREE.MeshBasicMaterial({ map: logoTex, transparent: true }));
      logo.position.set(0, H * 0.8, D / 2 + 0.8); g.add(logo);
      const glass = new THREE.Mesh(new THREE.BoxGeometry(W * 0.7, H * 0.4, 0.4), new THREE.MeshLambertMaterial({ color: 0x9fd3ef, emissive: 0x1a3040 }));
      glass.position.set(0, H * 0.22, D / 2 + 0.3); g.add(glass);
      g.position.set(s.x, 0, s.z);
      g.rotation.y = this._faceTrack(s.x, s.z);
      this.scene.add(g);
      spots.push({ x: s.x, z: s.z, r: W * 0.6 });
      return g;
    };
    makeStore(1);
    makeStore(0.7);

    // carritos de mercado regados junto a la pista
    const cartMat = new THREE.MeshLambertMaterial({ color: 0xb8bcc4 });
    const handleMat = new THREE.MeshLambertMaterial({ color: main });
    for (let i = 0; i < 16; i++) {
      const u = (i + 0.37) / 16, f = trackFrame(u), side = i % 2 ? 1 : -1;
      const d = ROAD_HALF + 8 + (i % 3) * 3;
      const x = f.pos.x + f.normal.x * d * side, z = f.pos.z + f.normal.z * d * side;
      if (this._nearTrack(x, z, ROAD_HALF + 4)) continue;
      const c = new THREE.Group();
      const basket = new THREE.Mesh(new THREE.BoxGeometry(2.4, 1.6, 3.2), cartMat); basket.position.y = 1.9; c.add(basket);
      const handle = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.25, 0.25), handleMat); handle.position.set(0, 3, -1.8); c.add(handle);
      for (const [wx, wz] of [[-1, -1.3], [1, -1.3], [-1, 1.3], [1, 1.3]]) {
        const w = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.2, 8), new THREE.MeshLambertMaterial({ color: 0x222222 }));
        w.rotation.z = Math.PI / 2; w.position.set(wx, 0.3, wz); c.add(w);
      }
      c.position.set(x, 0, z); c.rotation.y = Math.random() * Math.PI * 2;
      this.scene.add(c);
    }
    // pilas de cajas de productos
    const boxCols = [0xf4d03f, 0x2e86de, 0xe74c3c, 0x27ae60, 0xf39c12, 0xffffff];
    for (let i = 0; i < 14; i++) {
      const u = (i + 0.7) / 14, f = trackFrame(u), side = i % 2 ? -1 : 1;
      const d = ROAD_HALF + 14;
      const x = f.pos.x + f.normal.x * d * side, z = f.pos.z + f.normal.z * d * side;
      if (this._nearTrack(x, z, ROAD_HALF + 8)) continue;
      const n = 3 + (i % 3);
      for (let k = 0; k < n; k++) {
        const b = new THREE.Mesh(new THREE.BoxGeometry(3, 2.4, 3), new THREE.MeshLambertMaterial({ color: boxCols[(i + k) % boxCols.length] }));
        b.position.set(x + (k % 2) * 3.1, 1.2 + Math.floor(k / 2) * 2.4, z);
        b.rotation.y = Math.random() * 0.3;
        this.scene.add(b);
      }
    }
    if (brand === "ara") this._buildParrot(spots);
    if (this.world.features.shelves) this._buildShelves();
  }

  // Guacamaya gigante de Ara (roja con alas amarillo/azul/verde) que aletea
  _buildParrot(avoid) {
    const s = this._emptySpot(avoid, 330);
    if (!s || s.d < 18) return;
    const g = new THREE.Group();
    const red = new THREE.MeshLambertMaterial({ color: 0xe2231a });
    const body = new THREE.Mesh(new THREE.SphereGeometry(4, 16, 12), red); body.scale.set(1, 1.6, 1); body.position.y = 12; g.add(body);
    const head = new THREE.Mesh(new THREE.SphereGeometry(2.8, 16, 12), red); head.position.set(0, 19, 1); g.add(head);
    const face = new THREE.Mesh(new THREE.SphereGeometry(1.6, 12, 10), new THREE.MeshLambertMaterial({ color: 0xffffff })); face.position.set(0, 19.2, 3); g.add(face);
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.5, 8, 6), new THREE.MeshLambertMaterial({ color: 0x111111 })); eye.position.set(0, 19.6, 4.3); g.add(eye);
    const beak = new THREE.Mesh(new THREE.ConeGeometry(1.1, 2.6, 10), new THREE.MeshLambertMaterial({ color: 0xf2e6c9 }));
    beak.rotation.x = Math.PI / 2 + 0.6; beak.position.set(0, 18, 4.2); g.add(beak);
    const tail = new THREE.Mesh(new THREE.BoxGeometry(2, 10, 0.6), new THREE.MeshLambertMaterial({ color: 0x2e86de }));
    tail.position.set(0, 4, -3.5); tail.rotation.x = -0.35; g.add(tail);
    const wingCols = [0xf4d03f, 0x2e86de, 0x27ae60];
    const wings = [-1, 1].map((side) => {
      const piv = new THREE.Group(); piv.position.set(side * 3.5, 15, 0);
      wingCols.forEach((col, i) => {
        const f = new THREE.Mesh(new THREE.BoxGeometry(7 - i, 0.6, 3), new THREE.MeshLambertMaterial({ color: col }));
        f.position.set(side * (3.5 - i * 0.4), -i * 1.6, 0); piv.add(f);
      });
      g.add(piv); return { piv, side };
    });
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 1, 6, 8), new THREE.MeshLambertMaterial({ color: 0x7b4a24 }));
    post.position.y = 3; g.add(post);
    g.position.set(s.x, 0, s.z);
    g.rotation.y = this._faceTrack(s.x, s.z);
    this.scene.add(g);
    this._addDecorAnim((t) => { for (const w of wings) w.piv.rotation.z = w.side * (0.3 + Math.sin(t * 5) * 0.5); });
  }

  // Góndolas con productos a lado y lado de la pista (D1)
  _buildShelves() {
    const tex = this._canvasTexture((g, w, h) => {
      g.fillStyle = "#e9e9e9"; g.fillRect(0, 0, w, h);
      const cols = ["#e2231a", "#f4d03f", "#2e86de", "#27ae60", "#ff8a3d", "#8e44ad", "#ffffff", "#1abc9c"];
      for (let row = 0; row < 4; row++) {
        const y0 = row * (h / 4);
        g.fillStyle = "#9a9a9a"; g.fillRect(0, y0 + h / 4 - 6, w, 6);   // repisa
        for (let x = 4; x < w - 10; x += 14 + Math.random() * 8) {
          const ph = 18 + Math.random() * 24;
          g.fillStyle = cols[(Math.random() * cols.length) | 0];
          g.fillRect(x, y0 + h / 4 - 6 - ph, 10 + Math.random() * 6, ph);
        }
      }
    }, 256, 256);
    tex.wrapS = THREE.RepeatWrapping;
    const mat = new THREE.MeshLambertMaterial({ map: tex });
    const side = new THREE.MeshLambertMaterial({ color: 0xd0d0d0 });
    const count = Math.round(TRACK_LENGTH / 32);
    for (let i = 0; i < count; i++) {
      if (i % 6 === 5) continue;                          // huecos entre góndolas
      const u = i / count, f = trackFrame(u);
      for (const sgn of [-1, 1]) {
        const d = ROAD_HALF + 9;
        const x = f.pos.x + f.normal.x * d * sgn, z = f.pos.z + f.normal.z * d * sgn;
        if (this._nearTrack(x, z, ROAD_HALF + 5)) continue;
        const shelf = new THREE.Mesh(new THREE.BoxGeometry(24, 9, 3), [side, side, side, side, mat, mat]);
        shelf.position.set(x, 4.5, z);
        shelf.rotation.y = Math.atan2(-f.tangent.z, f.tangent.x);   // a lo largo de la pista
        this.scene.add(shelf);
      }
    }
  }

  // ---------------- Publicidad: vallas y tiendas (D1, ara, jovex) ----------
  _loadAds() {
    if (this.adTex) return;
    const loader = new THREE.TextureLoader();
    const load = (f) => {
      const t = loader.load(`assets/ui/ads/${f}`);
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = this.maxAniso;
      return t;
    };
    this.adTex = { jovex: load("jovex.png"), d1: load("d1.png"), ara: load("ara.png"), kingpapa: load("kingpapa.png") };
  }

  // Vallas publicitarias alrededor de la pista, justo por fuera del muro,
  // mirando hacia la pista. Intercala Jovex y KingPapa (D1 y ara van en tiendas).
  _buildBillboards() {
    const postMat = new THREE.MeshLambertMaterial({ color: 0x4a4a52 });
    const frameMat = new THREE.MeshLambertMaterial({ color: 0x1b1b22 });
    const W = 13, H = 5.2;                 // tamaño del panel
    const dist = ROAD_HALF + 7;            // separación de la pista
    const count = Math.round(18 * Math.max(1, TRACK_LENGTH / 1600));   // cantidad alrededor del circuito
    // Solo unas pocas vallas son de KingPapa (máx 3); el resto, Jovex.
    const kingSet = new Set([3, 9, 14]);
    for (let i = 0; i < count; i++) {
      const u = i / count;
      const side = i % 2 === 0 ? 1 : -1;
      const f = trackFrame(u);
      const bx = f.pos.x + f.normal.x * dist * side;
      const bz = f.pos.z + f.normal.z * dist * side;
      const ey = f.pos.y;
      const group = new THREE.Group();
      // postes
      const postGeo = new THREE.BoxGeometry(0.5, H, 0.5);
      const pL = new THREE.Mesh(postGeo, postMat); pL.position.set(-W / 2 + 1, H / 2, 0); group.add(pL);
      const pR = new THREE.Mesh(postGeo, postMat); pR.position.set(W / 2 - 1, H / 2, 0); group.add(pR);
      // marco + panel con el anuncio
      const frame = new THREE.Mesh(new THREE.BoxGeometry(W + 0.6, H + 0.6, 0.3), frameMat);
      frame.position.set(0, H + H / 2, 0.0); group.add(frame);
      const adMat = new THREE.MeshBasicMaterial({ map: kingSet.has(i) ? this.adTex.kingpapa : this.adTex.jovex });
      const panel = new THREE.Mesh(new THREE.PlaneGeometry(W, H), adMat);
      panel.position.set(0, H + H / 2, 0.2); group.add(panel);

      group.position.set(bx, ey, bz);
      // mira hacia la pista (el +Z del panel apunta hacia el centro de la pista)
      group.rotation.y = Math.atan2(-f.normal.x * side, -f.normal.z * side);
      this.scene.add(group);
    }
  }

  // Tiendas D1 (roja) y ara (naranja) a los laterales de la pista, con su logo.
  _buildStores() {
    const spec = [
      { tex: this.adTex.d1,  wall: 0xffffff, band: 0xe2231a, u: 0.34, side: 1 },
      { tex: this.adTex.ara, wall: 0xffffff, band: 0xf26b21, u: 0.70, side: -1 },
      { tex: this.adTex.d1,  wall: 0xffffff, band: 0xe2231a, u: 0.86, side: -1 },
      { tex: this.adTex.ara, wall: 0xffffff, band: 0xf26b21, u: 0.12, side: 1 },
    ];
    const offset = ROAD_HALF + 20;
    for (const s of spec) {
      const f = trackFrame(s.u);
      const g = this._makeStore(s.tex, s.wall, s.band);
      g.position.set(
        f.pos.x + f.normal.x * offset * s.side,
        f.pos.y,
        f.pos.z + f.normal.z * offset * s.side
      );
      const yaw = Math.atan2(-f.normal.x * s.side, -f.normal.z * s.side);
      g.rotation.y = yaw;   // la fachada mira a la pista
      this.scene.add(g);
    }
  }

  // Construye una tienda: cuerpo blanco, franja (fascia) de color de marca y
  // un gran letrero con el logo sobre la fachada que mira a la pista (+Z local).
  _makeStore(logoTex, wallColor, bandColor) {
    const g = new THREE.Group();
    const wallMat = new THREE.MeshLambertMaterial({ color: wallColor });
    const bandMat = new THREE.MeshLambertMaterial({ color: bandColor });
    const glassMat = new THREE.MeshLambertMaterial({ color: 0x2a3a46 });
    const W = 26, Hh = 14, D = 20;
    // cuerpo
    const body = new THREE.Mesh(new THREE.BoxGeometry(W, Hh, D), wallMat);
    body.position.y = Hh / 2; g.add(body);
    // fascia de color en la parte alta de la fachada (+Z)
    const fascia = new THREE.Mesh(new THREE.BoxGeometry(W + 0.4, 4, 1.2), bandMat);
    fascia.position.set(0, Hh - 2.5, D / 2); g.add(fascia);
    // zócalo de color abajo
    const base = new THREE.Mesh(new THREE.BoxGeometry(W + 0.4, 2, 1.0), bandMat);
    base.position.set(0, 1, D / 2 + 0.1); g.add(base);
    // vitrina (vidrio) en la planta baja
    const glass = new THREE.Mesh(new THREE.BoxGeometry(W * 0.7, 6, 0.6), glassMat);
    glass.position.set(0, 5, D / 2 + 0.3); g.add(glass);
    // gran letrero cuadrado con el logo, montado sobre el techo-fachada
    const signSize = 7;
    const signMat = new THREE.MeshBasicMaterial({ map: logoTex });
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(signSize, signSize), signMat);
    sign.position.set(0, Hh + signSize / 2 - 1, D / 2 + 0.3); g.add(sign);
    // marco del letrero
    const signFrame = new THREE.Mesh(new THREE.BoxGeometry(signSize + 0.8, signSize + 0.8, 0.4), bandMat);
    signFrame.position.set(0, Hh + signSize / 2 - 1, D / 2 + 0.1); g.add(signFrame);
    return g;
  }

  // ---------------- Retenes de la patria (policías en la carretera) ----------
  // Policías parados en la pista, como obstáculos/personas. Si te chocas con uno
  // te retiene; pero van en distintos carriles, así que se pueden ESQUIVAR.
  _buildRetenes() {
    const loader = new THREE.TextureLoader();
    const tex = loader.load("assets/characters/reten_policia.png");
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = this.maxAniso;

    const spots = [
      { u: 0.22, lateral: 0 },
      { u: 0.40, lateral: -9 },
      { u: 0.58, lateral: 9 },
      { u: 0.76, lateral: 0 },
      { u: 0.90, lateral: -7 },
    ];
    this.retenes = [];
    const W = 7, H = W * (772 / 960);   // proporción real de la imagen
    for (const s of spots) {
      const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false });
      const sprite = new THREE.Sprite(mat);
      sprite.scale.set(W, H, 1);
      const f = trackFrame(s.u);
      const x = f.pos.x + f.normal.x * s.lateral;
      const z = f.pos.z + f.normal.z * s.lateral;
      sprite.position.set(x, f.pos.y + H / 2, z);   // parado sobre el suelo
      this.scene.add(sprite);
      this.retenes.push({ u: s.u, lateral: s.lateral, x, z, sprite });
    }
  }

  // Colisión con los policías: si un jugador los toca, lo retienen (igual que
  // recoger una caja, pero en vez de dar poder, te congela).
  _updateRetenes(dt) {
    if (!this.retenes) return;
    for (const P of this.players) {
      if (P.reten || P.finished || P.retenCd > 0 || !P.xz) continue;
      for (const g of this.retenes) {
        const dx = g.x - P.xz.x, dz = g.z - P.xz.z;
        if (dx * dx + dz * dz < 20) { this._startReten(P); break; }  // radio ~4.5
      }
    }
    // los bots también caen en el retén (si no lo esquivan)
    for (const r of this.rivals) {
      if (r.reten || r.finished || (r.retenCd || 0) > 0 || !r.xz) continue;
      if (r.didi > 0 || r.ghost > 0 || r.star > 0) continue;
      for (const g of this.retenes) {
        const dx = g.x - r.xz.x, dz = g.z - r.xz.z;
        if (dx * dx + dz * dz < 20) {
          r.reten = { t: 0, dur: 3.2 };
          r.speed = 0; r.boost = 0;
          // si el jugador lo tiene cerca, que vea que lo pararon
          const near = this.players.some((P) => P.xz && Math.hypot(P.xz.x - r.xz.x, P.xz.z - r.xz.z) < 60);
          if (near) this._announce(`🚓 ¡RETUVIERON A ${r.character.name}!`, "#5aa0ff");
          break;
        }
      }
    }
  }

  // IA: ¿a qué carril de la pista quiere ir el bot? Busca cajas de poder en
  // cualquier carril (no solo el centro) y esquiva los retenes de la patria.
  _rivalLane(r) {
    const L = TRACK_LENGTH;
    const ahead = (u) => (((u - r.u) % 1) + 1) % 1 * L;      // distancia por pista
    // 1) esquivar un retén que viene cerca en su carril
    if (this.retenes) {
      for (const g of this.retenes) {
        const d = ahead(g.u);
        if (d > 4 && d < 70) {
          if (r._dodgeFor !== g) { r._dodgeFor = g; r._dodges = Math.random() < (r.dodgeSkill ?? 0.65); }
          if (r._dodges && Math.abs(r.lateral - g.lateral) < 8) {
            return g.lateral + (g.lateral > 0 ? -9 : g.lateral < 0 ? 9 : (r.phase > Math.PI ? 9 : -9));
          }
        }
      }
    }
    // 2) sin poder: ir por una caja de la próxima fila (cada bot elige su carril)
    if (!r.heldPower && this.items) {
      let best = null, bestD = 220;
      for (const it of this.items) {
        if (!it.active) continue;
        const d = ahead(it.u);
        if (d > 3 && d < bestD + 0.5) {
          // entre cajas de la misma fila, prefiere la de "su" carril favorito
          const pref = Math.abs(it.lateral - (r.favLane ?? 0));
          if (!best || d < bestD - 1 || (Math.abs(d - bestD) <= 1 && pref < best.pref)) { best = { it, pref }; bestD = d; }
        }
      }
      if (best) return best.it.lateral;
    }
    return null;
  }

  // ---------------- Rampas-panel (Mundo 3) ----------------
  // Cuña baja con galones (como panel de salto de Mario Kart). Da un salto chico.
  _chevronTexture() {
    return this._canvasTexture((g, w, h) => {
      g.fillStyle = "#ff7a1a"; g.fillRect(0, 0, w, h);           // naranja
      g.strokeStyle = "#ffd21a"; g.lineWidth = h * 0.12;         // galones amarillos
      for (let i = -2; i < 10; i++) {
        const x = (i / 6) * w;
        g.beginPath();
        g.moveTo(x, 0); g.lineTo(x + w / 12, h / 2); g.lineTo(x, h); g.stroke();
      }
    }, 128, 64);
  }

  _buildRampPads(ramps) {
    const bodyMat = new THREE.MeshLambertMaterial({ color: 0xe8661a });
    const chevTex = this._chevronTexture();
    chevTex.wrapS = THREE.RepeatWrapping; chevTex.repeat.set(2, 1);
    chevTex.anisotropy = this.maxAniso;
    const topMat = new THREE.MeshLambertMaterial({ map: chevTex });
    const W = ROAD_WIDTH * 0.72, Lr = 12, H = 1.8;             // ancho, largo, alto

    for (const u of ramps) {
      const f = trackFrame(u);
      // cuña: triángulo lateral (sube de 0 en la entrada a H en la salida)
      const geo = new THREE.BufferGeometry();
      const pos = [
        -W / 2, 0, -Lr / 2,  W / 2, 0, -Lr / 2,   // 0,1 entrada (bajo)
        -W / 2, 0,  Lr / 2,  W / 2, 0,  Lr / 2,   // 2,3 salida (bajo)
        -W / 2, H,  Lr / 2,  W / 2, H,  Lr / 2,   // 4,5 salida (alto)
      ];
      const idx = [
        0, 1, 5, 0, 5, 4,   // superficie de la rampa (entra→sube) -> galones
        0, 2, 3, 0, 3, 1,   // base
        2, 4, 5, 2, 5, 3,   // pared trasera (salida)
        0, 4, 2,            // lado izq
        1, 3, 5,            // lado der
      ];
      const uv = [0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 1];
      geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
      geo.setIndex(idx);
      geo.computeVertexNormals();
      // grupos: tris 0-1 (6 índices) = superficie con galones; el resto = cuerpo
      geo.addGroup(0, 6, 0);
      geo.addGroup(6, idx.length - 6, 1);
      const ramp = new THREE.Mesh(geo, [topMat, bodyMat]);
      ramp.position.set(f.pos.x, f.pos.y + 0.03, f.pos.z);
      ramp.rotation.y = Math.atan2(f.tangent.x, f.tangent.z);
      this.scene.add(ramp);
    }
  }

  // ---------------- Estadio con graderías (Mundo 3) ----------------
  _buildStadium(gs) {
    // gradería principal a un lado de la recta de meta (como un estadio)
    this._buildGrandstand(gs, 1);
  }

  // Textura de público: base de asientos azules con filas y gente dispersa
  _crowdTexture() {
    return this._canvasTexture((g, w, h) => {
      g.fillStyle = "#3a5b92"; g.fillRect(0, 0, w, h);       // asientos azules
      g.strokeStyle = "rgba(255,255,255,0.14)"; g.lineWidth = 2;
      for (let y = 8; y < h; y += 13) { g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); }
      // público: puntos en tonos de piel y ropa (apagados, no arcoíris)
      const cols = ["#e8b48c", "#c98a5e", "#ffffff", "#d14b4b", "#2d3a52", "#f0d35a", "#9aa7b5", "#e0e0e0"];
      for (let i = 0; i < 320; i++) {
        g.fillStyle = cols[(Math.random() * cols.length) | 0];
        g.beginPath(); g.arc(Math.random() * w, Math.random() * h, 3.0, 0, Math.PI * 2); g.fill();
      }
    }, 256, 128);
  }

  // Una gradería estilo estadio: GRADAS ESCALONADAS (filas de público que miran
  // a la pista) + techo volado sobre columnas. El público va en la cara vertical
  // de cada escalón, así se ve de frente (no en ángulo rasante).
  _buildGrandstand(gs, side) {
    const mid = (gs.u0 + gs.u1) / 2;
    const f = trackFrame(mid);
    const L = Math.max(90, (gs.u1 - gs.u0) * TRACK_LENGTH);   // largo
    const offset = ROAD_HALF + 24;                            // retirada de la pista

    const group = new THREE.Group();
    const crowdMat = new THREE.MeshLambertMaterial({ map: this._crowdTexture() });
    crowdMat.map.wrapS = crowdMat.map.wrapT = THREE.RepeatWrapping;
    crowdMat.map.repeat.set(Math.max(4, L / 30), 1);
    const concrete = new THREE.MeshLambertMaterial({ color: 0xd7dbe0 });   // grada (hormigón)
    const steel = new THREE.MeshLambertMaterial({ color: 0xb9c0c8 });
    const roofMat = new THREE.MeshLambertMaterial({ color: 0xe23b3b, side: THREE.DoubleSide }); // techo rojo

    const rows = 7;            // filas de gradas
    const step = 2.2;          // alto de cada escalón
    const depth = 2.6;         // fondo de cada escalón
    // La FACHADA (público) mira hacia la pista = local +X. Las gradas suben
    // hacia -X (al fondo), así el público queda de frente a la pista.
    const baseH = 2.5;
    const base = new THREE.Mesh(new THREE.BoxGeometry(rows * depth + 2, baseH, L), concrete);
    base.position.set(-rows * depth / 2, baseH / 2, 0); group.add(base);

    // colores de camiseta para las personitas del público
    const shirtCols = [0xd14b4b, 0x2d6cc0, 0xf0d35a, 0x3aa33f, 0xe0e0e0, 0xe87fb0, 0x9b59b6, 0xff8a3d];
    const skinMat = new THREE.MeshLambertMaterial({ color: 0xe8b48c });

    for (let r = 0; r < rows; r++) {
      const y = baseH + r * step;
      const x = -r * depth;
      // contrahuella vertical con el PÚBLICO mirando a la pista (cara +X)
      const faceMats = [crowdMat, steel, steel, steel, steel, steel]; // +X,-X,+Y,-Y,+Z,-Z
      const riser = new THREE.Mesh(new THREE.BoxGeometry(0.4, step, L), faceMats);
      riser.position.set(x, y + step / 2, 0); group.add(riser);
      // huella horizontal (piso del escalón)
      const tread = new THREE.Mesh(new THREE.BoxGeometry(depth, 0.4, L), concrete);
      tread.position.set(x - depth / 2, y, 0); group.add(tread);

      // personitas sentadas en el escalón, mirando a la pista (+X)
      const nPeople = Math.max(5, Math.round(L / 9));
      for (let p = 0; p < nPeople; p++) {
        const pz = -L / 2 + 3 + (p + (r % 2) * 0.5) * (L / nPeople);
        const sMat = new THREE.MeshLambertMaterial({ color: shirtCols[(Math.random() * shirtCols.length) | 0] });
        const bodyH = 1.1;
        const bodyM = new THREE.Mesh(new THREE.BoxGeometry(0.7, bodyH, 0.7), sMat);
        bodyM.position.set(x - 1.0, y + bodyH / 2 + 0.2, pz); group.add(bodyM);
        const headM = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.55, 0.55), skinMat);
        headM.position.set(x - 1.0, y + bodyH + 0.5, pz); group.add(headM);
      }
    }

    // muro trasero (al fondo, lado -X)
    const backH = baseH + rows * step + 2;
    const back = new THREE.Mesh(new THREE.BoxGeometry(1.5, backH, L + 2), concrete);
    back.position.set(-rows * depth - 0.5, backH / 2, 0); group.add(back);

    // techo volado hacia la pista (+X) sobre columnas, sin tapar el asfalto
    const roofD = rows * depth + 4;
    const roof = new THREE.Mesh(new THREE.BoxGeometry(roofD, 1.0, L + 4), roofMat);
    roof.position.set(-rows * depth / 2 + 1, backH + 2, 0);
    roof.rotation.z = -0.12; group.add(roof);
    for (let i = 0; i < 6; i++) {
      const zz = -L / 2 + 6 + (i * (L - 12)) / 5;
      const col = new THREE.Mesh(new THREE.BoxGeometry(1.0, backH + 2, 1.0), steel);
      col.position.set(1, (backH + 2) / 2, zz); group.add(col);
    }

    const yaw = Math.atan2(f.tangent.x, f.tangent.z);
    group.position.set(
      f.pos.x + f.normal.x * offset * side,
      f.pos.y,
      f.pos.z + f.normal.z * offset * side
    );
    // que las gradas miren hacia la pista en ambos lados
    group.rotation.y = yaw + (side === 1 ? 0 : Math.PI);
    this.scene.add(group);
  }

  // ---------------- Túneles (Mundo 2) ----------------
  // Túnel de LADRILLO con BÓVEDA ARQUEADA (como Mario Kart 64): paredes rectas
  // que suben a un arco de medio punto, textura de ladrillo cálido con emisión
  // propia y luces en el techo. Sin colina verde encima (eso tapaba la cámara).
  _buildTunnels(tunnels) {
    const brickTex = this._brickTexture();
    brickTex.wrapS = brickTex.wrapT = THREE.RepeatWrapping;
    brickTex.anisotropy = this.maxAniso;
    const innerMat = new THREE.MeshLambertMaterial({
      map: brickTex, side: THREE.DoubleSide, emissive: 0x4a3a18, emissiveMap: brickTex,
    });

    const SIDE = ROAD_HALF + 1.5;   // media anchura interior
    const wallH = 4.0;              // alto de la pared recta antes del arco

    // Perfil de la bóveda (de la base izq, subiendo por el arco, a la base der)
    const prof = [{ s: -SIDE, h: 0 }, { s: -SIDE, h: wallH }];
    const archN = 12;
    for (let k = 0; k <= archN; k++) {
      const a = Math.PI - (Math.PI * k) / archN;         // PI → 0
      prof.push({ s: SIDE * Math.cos(a), h: wallH + SIDE * Math.sin(a) });
    }
    prof.push({ s: SIDE, h: 0 });
    // longitud acumulada del perfil (para la V del ladrillo)
    const profLen = [0];
    for (let k = 1; k < prof.length; k++) {
      profLen.push(profLen[k - 1] + Math.hypot(prof[k].s - prof[k - 1].s, prof[k].h - prof[k - 1].h));
    }
    const topH = wallH + SIDE;      // altura de la clave del arco
    const brickScale = 7;           // tamaño del ladrillo en unidades

    for (const t of tunnels) {
      const span = t.u1 - t.u0;
      const steps = Math.max(16, Math.round(span * TRACK_LENGTH / 4));
      const pos = [], uv = [], idx = [];
      const row = prof.length;
      let along = 0, prev = null;

      for (let i = 0; i <= steps; i++) {
        const u = t.u0 + (span * i) / steps;
        const f = trackFrame(u);
        if (prev) along += Math.hypot(f.pos.x - prev.x, f.pos.z - prev.z);
        prev = { x: f.pos.x, z: f.pos.z };
        for (let j = 0; j < row; j++) {
          pos.push(
            f.pos.x + f.normal.x * prof[j].s,
            f.pos.y + prof[j].h,
            f.pos.z + f.normal.z * prof[j].s
          );
          uv.push(along / brickScale, profLen[j] / brickScale);
        }
        if (i < steps) {
          for (let j = 0; j < row - 1; j++) {
            const a = i * row + j, b = a + row;
            idx.push(a, b, a + 1, a + 1, b, b + 1);
          }
        }
      }
      this.scene.add(this._mesh(pos, uv, idx, innerMat));

      // Luces del techo (lámpara + foco cálido), como en la referencia
      const lenU = span * TRACK_LENGTH;
      const nLamps = Math.max(2, Math.round(lenU / 20));
      const lampGeo = new THREE.BoxGeometry(3.2, 0.5, 1.8);
      const lampMat = new THREE.MeshBasicMaterial({ color: 0xfff2c4 });
      for (let k = 0; k < nLamps; k++) {
        const u = t.u0 + span * ((k + 0.5) / nLamps);
        const f = trackFrame(u);
        const lamp = new THREE.Mesh(lampGeo, lampMat);
        lamp.position.set(f.pos.x, f.pos.y + topH - 1.4, f.pos.z);
        lamp.rotation.y = Math.atan2(f.tangent.x, f.tangent.z);
        this.scene.add(lamp);
        const glow = new THREE.PointLight(0xffe6a8, 1.2, 50, 1.4);
        glow.position.set(f.pos.x, f.pos.y + topH - 3, f.pos.z);
        this.scene.add(glow);
      }
    }
  }

  // Grandes colinas verdes de fondo (Mundo 2: look de pradera)
  _buildBigHills() {
    const hillMat = new THREE.MeshLambertMaterial({ color: 0x5bb24a, flatShading: true });
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2 + 0.3;
      const r = 70 + Math.random() * 90;              // radio 70..160
      // distancia garantizando que la BASE (d - r) quede lejos de la pista,
      // para que ninguna colina invada ni tape el circuito
      const d = Math.max(440, this._trackExtent() + 40) + r + Math.random() * 180;   // base fuera de la pista
      const hill = new THREE.Mesh(new THREE.ConeGeometry(r, r * 1.15, 14), hillMat);
      hill.position.set(Math.cos(a) * d, r * 0.3 - 20, Math.sin(a) * d);
      this.scene.add(hill);
    }
  }

  // ---------------- Fuente central (Mundo 3) ----------------
  _buildFountain(fc) {
    const group = new THREE.Group();
    const stone = new THREE.MeshLambertMaterial({ color: 0xcfc3a8 });
    const water = new THREE.MeshLambertMaterial({ color: 0x4fb3d9, transparent: true, opacity: 0.85 });
    // base circular escalonada
    const base = new THREE.Mesh(new THREE.CylinderGeometry(fc.radius, fc.radius + 4, 3, 40), stone);
    base.position.y = 1.5; group.add(base);
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(fc.radius - 3, fc.radius - 3, 4, 40), stone);
    rim.position.y = 3; group.add(rim);
    const pool = new THREE.Mesh(new THREE.CylinderGeometry(fc.radius - 6, fc.radius - 6, 1.2, 40), water);
    pool.position.y = 4.4; group.add(pool);
    // pilar central + copa (como la campana de la fuente de referencia)
    const col = new THREE.Mesh(new THREE.CylinderGeometry(4, 6, 14, 20), stone);
    col.position.y = 11; group.add(col);
    const bell = new THREE.Mesh(new THREE.ConeGeometry(10, 8, 20), stone);
    bell.position.y = 20; group.add(bell);
    group.position.set(fc.x, 0, fc.z);
    this.scene.add(group);
    this.fountainCenter = { x: fc.x, z: fc.z };
  }

  // ---------------- Estatuas de bronce (Mundo 3) ----------------
  _bronzeMat() {
    return new THREE.MeshLambertMaterial({ color: 0xffcf3f, emissive: 0x6b4e12 }); // dorado brillante
  }

  _buildStatues(statues) {
    for (const s of statues) {
      const g = s.type === "woman" ? this._statueWoman() : this._statueMan();
      g.position.set(s.x, 0, s.z);
      g.rotation.y = s.rot || 0;
      g.scale.multiplyScalar(s.scale || 1);
      this.scene.add(g);
    }
  }

  // Pedestal de piedra reutilizable
  _pedestal(w, d) {
    const stone = new THREE.MeshLambertMaterial({ color: 0xbdb49a });
    const ped = new THREE.Mesh(new THREE.BoxGeometry(w, 3, d), stone);
    ped.position.y = 1.5;
    return ped;
  }

  // Hombre sentado en una banca (estatua dorada, estilo homenaje)
  _statueMan() {
    const g = new THREE.Group();
    const bz = this._bronzeMat();
    g.add(this._pedestal(10, 8));
    // banca
    const bench = new THREE.Mesh(new THREE.BoxGeometry(9, 0.8, 4), bz);
    bench.position.y = 5; g.add(bench);
    const backrest = new THREE.Mesh(new THREE.BoxGeometry(9, 3, 0.6), bz);
    backrest.position.set(0, 6.8, -1.7); g.add(backrest);
    // cuerpo sentado
    const pelvis = new THREE.Mesh(new THREE.BoxGeometry(3.4, 1.6, 3), bz);
    pelvis.position.set(0, 6, -0.3); g.add(pelvis);
    const torso = new THREE.Mesh(new THREE.BoxGeometry(3.4, 4, 2.4), bz);
    torso.position.set(0, 8.6, -0.8); torso.rotation.x = -0.12; g.add(torso);
    // muslos hacia adelante + pantorrillas hacia abajo
    const thighGeo = new THREE.BoxGeometry(1.3, 1.3, 4);
    const thighL = new THREE.Mesh(thighGeo, bz); thighL.position.set(-0.9, 5.9, 1.8); g.add(thighL);
    const thighR = new THREE.Mesh(thighGeo, bz); thighR.position.set(0.9, 5.9, 1.8); g.add(thighR);
    const shinGeo = new THREE.BoxGeometry(1.2, 4, 1.2);
    const shinL = new THREE.Mesh(shinGeo, bz); shinL.position.set(-0.9, 3.6, 3.6); g.add(shinL);
    const shinR = new THREE.Mesh(shinGeo, bz); shinR.position.set(0.9, 3.6, 3.6); g.add(shinR);
    // brazos: uno sobre el espaldar, el otro con la mano abierta (saludo)
    const armGeo = new THREE.BoxGeometry(1, 3.4, 1);
    const armL = new THREE.Mesh(armGeo, bz); armL.position.set(-2.4, 8.4, -0.4); armL.rotation.z = 0.5; g.add(armL);
    const armR = new THREE.Mesh(armGeo, bz); armR.position.set(2.4, 8.6, 0.6); armR.rotation.z = -0.9; g.add(armR);
    const hand = new THREE.Mesh(new THREE.BoxGeometry(1.2, 1.2, 1.2), bz);
    hand.position.set(3.7, 9.6, 1.1); g.add(hand);
    // cabeza con sonrisa (solo silueta)
    const neck = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), bz); neck.position.set(0, 10.8, -0.9); g.add(neck);
    const head = new THREE.Mesh(new THREE.BoxGeometry(2.2, 2.6, 2.2), bz); head.position.set(0, 12.4, -0.9); g.add(head);
    return g;
  }

  // Mujer de pie con falda al viento (estatua dorada)
  _statueWoman() {
    const g = new THREE.Group();
    const bz = this._bronzeMat();
    g.add(this._pedestal(8, 8));
    // falda larga tipo cono (vuelo)
    const skirt = new THREE.Mesh(new THREE.ConeGeometry(4.5, 9, 16), bz);
    skirt.position.y = 7.5; g.add(skirt);
    // tela al viento (plano lateral)
    const cloth = new THREE.Mesh(new THREE.BoxGeometry(0.4, 9, 6), bz);
    cloth.position.set(4, 7.5, 0); cloth.rotation.z = -0.5; g.add(cloth);
    // torso
    const torso = new THREE.Mesh(new THREE.BoxGeometry(2.6, 3.6, 1.8), bz);
    torso.position.y = 13; g.add(torso);
    // brazos
    const armGeo = new THREE.BoxGeometry(0.8, 3.4, 0.8);
    const armL = new THREE.Mesh(armGeo, bz); armL.position.set(-1.8, 12.8, 0.2); armL.rotation.z = 0.35; g.add(armL);
    const armR = new THREE.Mesh(armGeo, bz); armR.position.set(1.8, 12.8, 0.2); armR.rotation.z = -0.35; g.add(armR);
    // cabeza + melena
    const head = new THREE.Mesh(new THREE.BoxGeometry(1.8, 2.2, 1.8), bz); head.position.y = 16; g.add(head);
    const hair = new THREE.Mesh(new THREE.BoxGeometry(2.6, 3.2, 2.4), bz); hair.position.set(0, 16, -0.5); g.add(hair);
    return g;
  }

  // ---------------- Edificios de la plaza (Mundo 3) ----------------
  _buildBuildings() {
    const wallMats = [0xe9d8b0, 0xd9c48c, 0xe7c7a0].map((c) => new THREE.MeshLambertMaterial({ color: c }));
    const roofMat = new THREE.MeshLambertMaterial({ color: 0xc24b3a });
    // casas en el infield central (lejos de la pista y de la fuente)
    const spots = [[-75, -55], [75, -55], [-75, 60], [75, 60]];
    for (let i = 0; i < spots.length; i++) {
      const [x, z] = spots[i];
      const grp = new THREE.Group();
      const w = 20 + Math.random() * 14, h = 14 + Math.random() * 10, d = 18 + Math.random() * 12;
      const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), wallMats[i % wallMats.length]);
      body.position.y = h / 2; grp.add(body);
      const roof = new THREE.Mesh(new THREE.ConeGeometry(w * 0.8, 8, 4), roofMat);
      roof.position.y = h + 4; roof.rotation.y = Math.PI / 4; grp.add(roof);
      grp.position.set(x, 0, z);
      this.scene.add(grp);
    }
    // unas palmeras cerca de la fuente
    const trunkMat = new THREE.MeshLambertMaterial({ color: 0x8a5a2b });
    const palmMat = new THREE.MeshLambertMaterial({ color: 0x2f8f36, flatShading: true });
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const x = Math.cos(a) * 70, z = Math.sin(a) * 70;
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 1, 12, 7), trunkMat);
      trunk.position.set(x, 6, z); this.scene.add(trunk);
      const top = new THREE.Mesh(new THREE.IcosahedronGeometry(3.5, 0), palmMat);
      top.position.set(x, 12.5, z); this.scene.add(top);
    }
  }

  _buildStartLights() {
    const group = new THREE.Group();
    // caja del semáforo flotante (sin poste, para no tapar la cámara)
    const housing = new THREE.Mesh(
      new THREE.BoxGeometry(2.6, 6.4, 1.2),
      new THREE.MeshLambertMaterial({ color: 0x111111 })
    );
    housing.position.y = 10;
    group.add(housing);

    // tres luces (rojo, amarillo, verde)
    const lightDefs = [
      { on: 0xff2b2b, off: 0x4a0d0d, y: 11.8 },
      { on: 0xffd21a, off: 0x4a3d0a, y: 10.0 },
      { on: 0x27e23a, off: 0x0d4a16, y: 8.2 },
    ];
    this.lightBulbs = lightDefs.map((d) => {
      const mat = new THREE.MeshLambertMaterial({ color: d.off, emissive: 0x000000 });
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.85, 16, 16), mat);
      bulb.position.set(0, d.y, 0.68);
      group.add(bulb);
      return { mat, on: d.on, off: d.off };
    });

    // Flotando sobre la pista, bastante adelante de la meta
    const f = trackFrame(26 / TRACK_LENGTH);
    group.position.set(f.pos.x, f.pos.y, f.pos.z);
    group.visible = false;
    this.scene.add(group);
    this.startLights = group;
  }

  // level: 0 nada, 1 rojo, 2 rojo+amarillo, 3 verde
  _setStartLights(level) {
    this._lightsLevel = level;   // recordado para enviarlo a los invitados (online)
    if (!this.lightBulbs) return;
    const states = [
      [false, false, false],
      [true, false, false],
      [true, true, false],
      [false, false, true],
    ][level];
    this.lightBulbs.forEach((b, i) => {
      if (states[i]) { b.mat.color.setHex(b.on); b.mat.emissive.setHex(b.on); }
      else { b.mat.color.setHex(b.off); b.mat.emissive.setHex(0x000000); }
    });
  }

  _mesh(pos, uv, idx, material, yOffset = 0) {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, material);
    m.position.y = yOffset;
    return m;
  }

  _buildFinishLine() {
    const f = trackFrame(0.0005);
    const tex = this._checkerTexture();
    tex.wrapS = THREE.RepeatWrapping;
    tex.repeat.set(ROAD_WIDTH / 2.5, 1);
    const plane = new THREE.Mesh(
      new THREE.PlaneGeometry(ROAD_WIDTH, 5),
      new THREE.MeshBasicMaterial({ map: tex })
    );
    plane.rotation.x = -Math.PI / 2;
    const angle = Math.atan2(f.tangent.x, f.tangent.z);
    plane.rotation.z = angle;
    plane.position.set(f.pos.x, f.pos.y + 0.05, f.pos.z);
    this.scene.add(plane);
  }

  // ¿el punto (x,z) está sobre/cerca de CUALQUIER parte de la pista? Se usa para
  // no plantar árboles/flores encima del asfalto en circuitos serpenteantes
  // (el Mundo 3 se cruza consigo mismo y causaba distorsión en el piso).
  // Qué tan lejos del centro llega la pista (para poner montañas, nubes y
  // pólvora siempre POR FUERA del circuito, sea del tamaño que sea)
  _trackExtent() {
    if (this._ext) return this._ext;
    let m = 0;
    for (let i = 0; i < 200; i++) {
      const p = TRACK_CURVE.getPointAt(i / 200);
      m = Math.max(m, Math.hypot(p.x, p.z));
    }
    return (this._ext = m + ROAD_HALF + 10);
  }

  _nearTrack(x, z, margin) {
    if (!this._trackSamples) {
      this._trackSamples = [];
      const N = Math.max(260, Math.ceil(TRACK_LENGTH / 5));
      for (let i = 0; i < N; i++) {
        const p = TRACK_CURVE.getPointAt(i / N);
        this._trackSamples.push({ x: p.x, z: p.z });
      }
    }
    const m2 = margin * margin;
    for (const p of this._trackSamples) {
      const dx = p.x - x, dz = p.z - z;
      if (dx * dx + dz * dz < m2) return true;
    }
    return false;
  }

  // ---------------- PÚBLICO junto a la pista ----------------
  // Grupitos de personas (cuerpo + cabeza) que saltan y levantan los brazos.
  // Cuando pasas cerca, sale el globito con el cántico y (bajito) la voz.
  _buildCrowds() {
    const CHANT = "¡ABELARDO GONORREA, LA GENTE NO COPEA!";
    const groups = Math.round(9 * Math.max(1, TRACK_LENGTH / 1800));
    const bodyGeo = new THREE.BoxGeometry(0.9, 1.3, 0.6);
    const headGeo = new THREE.SphereGeometry(0.42, 10, 8);
    const armGeo = new THREE.BoxGeometry(0.22, 0.9, 0.22);
    const shirts = [0xfcd116, 0x003893, 0xce1126, 0xffffff, 0xfcd116, 0x1e8449, 0xff7f00].map((c) => new THREE.MeshLambertMaterial({ color: c }));
    const skins = [0xf1c27d, 0xc68642, 0x8d5524, 0xe0ac69].map((c) => new THREE.MeshLambertMaterial({ color: c }));
    // globito de texto (mismo para todos)
    const cv = document.createElement("canvas"); cv.width = 512; cv.height = 128;
    const cx = cv.getContext("2d");
    cx.fillStyle = "#fff"; cx.strokeStyle = "#000"; cx.lineWidth = 6;
    cx.beginPath(); cx.roundRect ? cx.roundRect(6, 6, 500, 92, 26) : cx.rect(6, 6, 500, 92); cx.fill(); cx.stroke();
    cx.beginPath(); cx.moveTo(230, 96); cx.lineTo(256, 124); cx.lineTo(280, 96); cx.fill(); cx.stroke();
    cx.fillStyle = "#c0392b"; cx.font = "900 30px Arial Black, Arial, sans-serif"; cx.textAlign = "center"; cx.textBaseline = "middle";
    cx.fillText("¡ABELARDO GONORREA,", 256, 36); cx.fillText("LA GENTE NO COPEA!", 256, 72);
    const bubbleTex = new THREE.CanvasTexture(cv);
    this._crowds = [];
    for (let gi = 0; gi < groups; gi++) {
      const u = (gi + 0.5) / groups + 0.013;
      const f = trackFrame(u);
      const side = gi % 2 === 0 ? 1 : -1;
      const dist = ROAD_HALF + 6;
      const cxp = f.pos.x + f.normal.x * dist * side, czp = f.pos.z + f.normal.z * dist * side;
      if (this._nearTrack(cxp, czp, ROAD_HALF + 3)) continue;
      const g = new THREE.Group();
      g.position.set(cxp, f.pos.y, czp);
      g.rotation.y = Math.atan2(-f.normal.x * side, -f.normal.z * side);   // miran hacia la pista
      const people = [];
      const n = 9 + (gi % 4);
      for (let k = 0; k < n; k++) {
        const pp = new THREE.Group();
        const body = new THREE.Mesh(bodyGeo, shirts[(gi * 3 + k) % shirts.length]);
        body.position.y = 1.0;
        const head = new THREE.Mesh(headGeo, skins[(gi + k * 2) % skins.length]);
        head.position.y = 2.05;
        const armL = new THREE.Mesh(armGeo, skins[(gi + k * 2) % skins.length]);
        const armR = armL.clone();
        armL.position.set(-0.58, 1.75, 0); armR.position.set(0.58, 1.75, 0);
        pp.add(body, head, armL, armR);
        // filas de 2-3 de fondo, separados a lo largo de la pista
        pp.position.set(((k % 5) - 2) * 1.4 + (Math.random() - 0.5) * 0.4, 0, -Math.floor(k / 5) * 1.6 + (Math.floor(k / 5) ? 0 : 0));
        pp.position.y = Math.floor(k / 5) * 0.5;   // los de atrás un poco más altos (en grada)
        pp.userData = { ph: Math.random() * Math.PI * 2, armL, armR, baseY: pp.position.y };
        g.add(pp); people.push(pp);
      }
      // tarima/grada bajita para que se vean por encima de la valla
      const riser = new THREE.Mesh(new THREE.BoxGeometry(7.6, 1.4, 4), new THREE.MeshLambertMaterial({ color: 0x9aa3ad }));
      riser.position.set(0, -0.7 + 1.4, -0.9);
      g.add(riser);
      for (const pp of people) { pp.position.y += 1.4; pp.userData.baseY += 1.4; }
      g.scale.setScalar(1.35);
      const bubble = new THREE.Sprite(new THREE.SpriteMaterial({ map: bubbleTex, transparent: true, depthWrite: false, opacity: 0 }));
      bubble.scale.set(11, 2.75, 1);
      bubble.position.set(0, 6.4, 0);
      g.add(bubble);
      this.scene.add(g);
      this._crowds.push({ g, people, bubble, x: cxp, z: czp, show: 0 });
    }
    this._crowdChant = CHANT;
    this._addDecorAnim((t, dt) => this._updateCrowds(t, dt));
  }

  _updateCrowds(t, dt) {
    if (!this._crowds || !this._crowds.length) return;
    // jugador de referencia (en pantalla dividida, el más cercano a cada grupo)
    let nearest = Infinity;
    for (const c of this._crowds) {
      let d = Infinity;
      for (const P of this.players || []) {
        const pos = P.kart && P.kart.group.position;
        if (pos) d = Math.min(d, Math.hypot(pos.x - c.x, pos.z - c.z));
      }
      nearest = Math.min(nearest, d);
      const close = d < 70;
      const hype = close ? 1 : 0.35;
      // saltan y agitan los brazos (más cuando pasas)
      for (const pp of c.people) {
        const u = pp.userData, w = t * (close ? 9 : 4) + u.ph;
        pp.position.y = u.baseY + Math.max(0, Math.sin(w)) * 0.45 * hype;
        const a = Math.PI * (close ? 0.85 : 0.15) + Math.sin(w * 1.3) * 0.35 * hype;
        u.armL.rotation.z = a; u.armR.rotation.z = -a;
        u.armL.position.y = u.armR.position.y = close ? 2.15 : 1.75;
      }
      c.show += ((close ? 1 : 0) - c.show) * Math.min(1, dt * 4);
      c.bubble.material.opacity = c.show;
      c.bubble.position.y = 6.4 + Math.sin(t * 3) * 0.15;
    }
    // el cántico (bajito) cuando pasas cerca de un grupo
    if (window.crowdNear) window.crowdNear(nearest < 55 && this.running && !this.paused && !this.finished);
  }

  _buildTrees() {
    const trunkMat = new THREE.MeshLambertMaterial({ map: this._woodTexture() });
    const foliageTex = this._foliageTexture();
    const leafMat = new THREE.MeshLambertMaterial({ map: foliageTex, flatShading: true });
    const trunkGeo = new THREE.CylinderGeometry(0.4, 0.6, 3, 7);
    // follaje en varias esferas apiladas para un árbol más frondoso
    const leafGeos = [
      new THREE.IcosahedronGeometry(2.6, 0),
      new THREE.IcosahedronGeometry(2.0, 0),
      new THREE.IcosahedronGeometry(1.5, 0),
    ];
    const bushMat = new THREE.MeshLambertMaterial({ map: foliageTex, flatShading: true });
    const bushGeo = new THREE.IcosahedronGeometry(1.3, 0);

    const count = Math.round(60 * Math.max(1, TRACK_LENGTH / 1800));   // más árboles en pistas largas
    for (let i = 0; i < count; i++) {
      const u = i / count;
      const f = trackFrame(u);
      // alterna árboles en ambos lados, a distintas distancias
      const side = i % 2 === 0 ? -1 : 1;
      const dist = ROAD_HALF + 8 + (i % 4) * 6 + Math.random() * 6;
      const x = f.pos.x + f.normal.x * dist * side;
      const z = f.pos.z + f.normal.z * dist * side;
      // no plantar sobre otra parte de la pista (evita follaje sobre el asfalto)
      if (this._nearTrack(x, z, ROAD_HALF + 5)) continue;

      const g = new THREE.Group();
      const trunk = new THREE.Mesh(trunkGeo, trunkMat);
      trunk.position.y = 1.5;
      g.add(trunk);
      let y = 3.4;
      leafGeos.forEach((geo, k) => {
        const leaf = new THREE.Mesh(geo, leafMat);
        leaf.position.y = y;
        leaf.rotation.y = Math.random() * Math.PI;
        g.add(leaf);
        y += 1.4 - k * 0.2;
      });
      g.position.set(x, this._groundY(x, z), z);
      const s = 0.85 + Math.random() * 0.7;
      g.scale.set(s, s, s);
      this.scene.add(g);

      // arbusto al pie de algunos árboles (si no cae sobre la pista)
      if (i % 2 === 0) {
        const bx = x + (Math.random() - 0.5) * 6, bz = z + (Math.random() - 0.5) * 6;
        if (!this._nearTrack(bx, bz, ROAD_HALF + 3)) {
          const bush = new THREE.Mesh(bushGeo, bushMat);
          bush.position.set(bx, this._groundY(bx, bz) + 0.8, bz);
          bush.scale.setScalar(0.7 + Math.random() * 0.6);
          this.scene.add(bush);
        }
      }
    }
  }

  _buildScenery() {
    const night = !!this.world.theme.night;
    if (night) { this._buildNightScenery(); return; }
    // Panorama de montañas verdes alrededor (cilindro con textura pintada)
    const panoTex = this._canvasTexture((g, w, h) => {
      const sky = g.createLinearGradient(0, 0, 0, h);
      sky.addColorStop(0, "#9fd8ff"); sky.addColorStop(1, "#cfeeff");
      g.fillStyle = sky; g.fillRect(0, 0, w, h);
      // capas de colinas
      const layers = [["#6fae5a", 0.55], ["#5c9e4a", 0.68], ["#4a8a3b", 0.82]];
      for (const [color, base] of layers) {
        g.fillStyle = color;
        g.beginPath();
        g.moveTo(0, h);
        let x = 0;
        g.lineTo(0, h * base);
        while (x < w) {
          const peak = h * base - (40 + Math.random() * 90);
          g.quadraticCurveTo(x + 40, peak, x + 90, h * base);
          x += 90;
        }
        g.lineTo(w, h); g.closePath(); g.fill();
      }
    }, 1024, 256);
    panoTex.wrapS = THREE.RepeatWrapping;
    panoTex.repeat.set(4, 1);
    const pano = new THREE.Mesh(
      new THREE.CylinderGeometry(Math.max(620, this._trackExtent() + 260), Math.max(620, this._trackExtent() + 260), 220, 48, 1, true),
      new THREE.MeshBasicMaterial({ map: panoTex, side: THREE.BackSide, fog: false })
    );
    pano.position.y = 60;
    this.scene.add(pano);

    // Nubes (sprites blancos en el cielo)
    const cloudTex = this._canvasTexture((g, w, h) => {
      g.clearRect(0, 0, w, h);
      g.fillStyle = "rgba(255,255,255,0.95)";
      const blobs = [[64, 70, 40], [110, 80, 34], [160, 72, 30], [95, 55, 30], [135, 58, 26]];
      for (const [x, y, r] of blobs) { g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill(); }
    }, 220, 128);
    for (let i = 0; i < 9; i++) {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: cloudTex, transparent: true, fog: false, depthWrite: false }));
      const a = Math.random() * Math.PI * 2;
      const d = Math.max(300, this._trackExtent() - 150) + Math.random() * 200;
      s.position.set(Math.cos(a) * d, 90 + Math.random() * 60, Math.sin(a) * d);
      const sc = 60 + Math.random() * 50;
      s.scale.set(sc * 1.7, sc, 1);
      this.scene.add(s);
    }

    // Flores de colores sobre el césped
    const flowerTex = this._canvasTexture((g, w, h) => {
      g.clearRect(0, 0, w, h);
      const petals = ["#ff5d8f", "#ffd93d", "#ff8c42", "#c77dff", "#ffffff"];
      g.fillStyle = petals[(Math.random() * petals.length) | 0];
      for (let k = 0; k < 5; k++) {
        const ang = (k / 5) * Math.PI * 2;
        g.beginPath();
        g.arc(32 + Math.cos(ang) * 14, 32 + Math.sin(ang) * 14, 11, 0, Math.PI * 2);
        g.fill();
      }
      g.fillStyle = "#ffdf3d";
      g.beginPath(); g.arc(32, 32, 9, 0, Math.PI * 2); g.fill();
    }, 64, 64);
    const flowers = Math.round(70 * Math.max(1, TRACK_LENGTH / 1600));
    for (let i = 0; i < flowers; i++) {
      const u = Math.random();
      const f = trackFrame(u);
      const side = Math.random() < 0.5 ? -1 : 1;
      const dist = ROAD_HALF + 4 + Math.random() * 40;
      const fx = f.pos.x + f.normal.x * dist * side, fz = f.pos.z + f.normal.z * dist * side;
      if (this._nearTrack(fx, fz, ROAD_HALF + 2)) continue;   // no sobre el asfalto
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: flowerTex, transparent: true, depthWrite: false }));
      s.position.set(fx, this._groundY(fx, fz) + 0.8, fz);
      s.scale.setScalar(1.3);
      this.scene.add(s);
    }
  }

  // ---------------- Escenario NOCTURNO (Mundo 4: Navidad) ----------------
  _buildNightScenery() {
    // Panorama: montañas oscuras en silueta con lucecitas del pueblo en la falda.
    const panoTex = this._canvasTexture((g, w, h) => {
      const sky = g.createLinearGradient(0, 0, 0, h);
      sky.addColorStop(0, "#05070f");
      sky.addColorStop(0.6, "#0b1430");
      sky.addColorStop(1, "#241836");       // resplandor morado del horizonte
      g.fillStyle = sky; g.fillRect(0, 0, w, h);
      // capas de montañas negras
      const layers = [["#0c1526", 0.58], ["#0a1120", 0.70], ["#070c18", 0.84]];
      for (const [color, base] of layers) {
        g.fillStyle = color;
        g.beginPath(); g.moveTo(0, h); g.lineTo(0, h * base);
        let x = 0;
        while (x < w) {
          const peak = h * base - (40 + Math.random() * 90);
          g.quadraticCurveTo(x + 40, peak, x + 90, h * base);
          x += 90;
        }
        g.lineTo(w, h); g.closePath(); g.fill();
      }
      // lucecitas del pueblo salpicadas en la falda de la montaña
      const tints = ["#ffd98a", "#ff6b6b", "#7dff8a", "#89c9ff", "#fff2b0"];
      for (let i = 0; i < 260; i++) {
        g.fillStyle = tints[(Math.random() * tints.length) | 0];
        const y = h * (0.6 + Math.random() * 0.32);
        g.fillRect(Math.random() * w, y, 1.6, 1.6);
      }
    }, 1024, 256);
    panoTex.wrapS = THREE.RepeatWrapping;
    panoTex.repeat.set(4, 1);
    const pano = new THREE.Mesh(
      new THREE.CylinderGeometry(Math.max(620, this._trackExtent() + 260), Math.max(620, this._trackExtent() + 260), 220, 48, 1, true),
      new THREE.MeshBasicMaterial({ map: panoTex, side: THREE.BackSide, fog: false })
    );
    pano.position.y = 60;
    this.scene.add(pano);

    // Campo de estrellas (puntos blancos altos en el cielo)
    const starGeo = new THREE.BufferGeometry();
    const N = 600, sp = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      const a = Math.random() * Math.PI * 2;
      const d = 400 + Math.random() * 180;
      sp[i * 3] = Math.cos(a) * d;
      sp[i * 3 + 1] = 120 + Math.random() * 260;
      sp[i * 3 + 2] = Math.sin(a) * d;
    }
    starGeo.setAttribute("position", new THREE.BufferAttribute(sp, 3));
    const stars = new THREE.Points(starGeo, new THREE.PointsMaterial({
      map: this._sparkTexture(), color: 0xffffff, size: 3.5, sizeAttenuation: false,
      transparent: true, opacity: 0.95, depthWrite: false, fog: false,
    }));
    stars.frustumCulled = false;
    this.scene.add(stars);

    // Luna
    const moon = new THREE.Mesh(
      new THREE.SphereGeometry(26, 24, 24),
      new THREE.MeshBasicMaterial({ color: 0xf3f0d8, fog: false })
    );
    moon.position.set(-320, 230, -260);
    this.scene.add(moon);
  }

  // ---------------- Fuegos artificiales / pólvora (Mundo 4) ----------------
  // Textura redonda y suave (brillo radial) para que los Points se vean como
  // chispas/estrellas y NO como cuadrados.
  _sparkTexture() {
    if (this._sparkTex) return this._sparkTex;
    const c = document.createElement("canvas");
    c.width = c.height = 64;
    const g = c.getContext("2d");
    const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, "rgba(255,255,255,1)");
    grad.addColorStop(0.35, "rgba(255,255,255,0.85)");
    grad.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    this._sparkTex = t;
    return t;
  }

  _buildFireworks() {
    this.fireworks = [];
    const COLORS = [0xff4d4d, 0x4dff6a, 0xffd24d, 0x4db6ff, 0xff6bd6, 0xffffff, 0xb36bff];
    const COUNT = 16;                       // estallidos simultáneos en el cielo
    const spark = this._sparkTexture();
    for (let i = 0; i < COUNT; i++) {
      const N = 160;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(N * 3), 3));
      const mat = new THREE.PointsMaterial({
        map: spark, color: 0xffffff, size: 11, sizeAttenuation: true, transparent: true,
        opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
      });
      const pts = new THREE.Points(geo, mat);
      pts.frustumCulled = false;            // nunca recortar (el origen cambia cada ciclo)
      this.scene.add(pts);
      const b = {
        pts, geo, mat, N, colors: COLORS,
        origin: new THREE.Vector3(),
        vel: new Float32Array(N * 3),
        t: 0, life: 1.8, wait: 0.2 + i * 0.35 + Math.random() * 0.6, // arranque escalonado
      };
      this.fireworks.push(b);
    }
  }

  _resetFirework(b) {
    // En el cielo, bien ALTO y POR FUERA del anillo de la pista (radio ~235),
    // para que las chispas que caen nunca lluevan sobre la cámara del jugador.
    const a = Math.random() * Math.PI * 2;
    const d = this._trackExtent() + 30 + Math.random() * 200;
    b.origin.set(Math.cos(a) * d, 175 + Math.random() * 135, Math.sin(a) * d);
    b.mat.color.setHex(b.colors[(Math.random() * b.colors.length) | 0]);
    b.life = 1.2 + Math.random() * 1.0;
    b.t = 0;
    const spd = 40 + Math.random() * 42;
    for (let i = 0; i < b.N; i++) {
      // dirección aleatoria sobre una esfera -> estallido redondo
      const th = Math.acos(2 * Math.random() - 1), ph = Math.random() * Math.PI * 2;
      const r = spd * (0.55 + Math.random() * 0.45);
      b.vel[i * 3] = Math.sin(th) * Math.cos(ph) * r;
      b.vel[i * 3 + 1] = Math.cos(th) * r;
      b.vel[i * 3 + 2] = Math.sin(th) * Math.sin(ph) * r;
    }
    // no en todos los estallidos, para una cadencia de pólvora más natural
    if (Math.random() < 0.45 && window.playPolvora) window.playPolvora();
  }

  _updateFireworks(dt) {
    if (!this.fireworks) return;
    const G = 11;
    for (const b of this.fireworks) {
      if (b.wait > 0) {
        b.wait -= dt;
        b.mat.opacity = 0;
        if (b.wait > 0) continue;
        this._resetFirework(b);     // se acabó la espera: lanza el estallido
      }
      b.t += dt;
      const p = b.geo.attributes.position.array, t = b.t;
      for (let i = 0; i < b.N; i++) {
        const k = i * 3;
        p[k]     = b.origin.x + b.vel[k] * t;
        p[k + 1] = b.origin.y + b.vel[k + 1] * t - 0.5 * G * t * t;
        p[k + 2] = b.origin.z + b.vel[k + 2] * t;
      }
      b.geo.attributes.position.needsUpdate = true;
      // destello fuerte al inicio que se apaga poco a poco
      b.mat.opacity = Math.max(0, 1 - t / b.life);
      b.mat.size = 11 * (1 - 0.35 * (t / b.life));
      if (t >= b.life) b.wait = 0.25 + Math.random() * 1.8;
    }
  }

  // ---------------- Pueblo navideño: casas con luces + iglesia (Mundo 4) ----
  _buildChristmasTown() {
    const LIGHTS = [0xff4d4d, 0x4dff6a, 0xffd24d, 0x4db6ff, 0xff6bd6];
    // casas con techo a dos aguas y ristras de luces de colores en el alero
    const wallMats = [0xe9d8b0, 0xcdb48c, 0xb0623f, 0x8fa9c0].map(
      (c) => new THREE.MeshLambertMaterial({ color: c })
    );
    const roofMat = new THREE.MeshLambertMaterial({ color: 0x5a3326 });
    const winMat = new THREE.MeshBasicMaterial({ color: 0xffe6a0 });   // ventanas encendidas
    const spots = [[-80, -60], [80, -60], [-80, 70], [95, 75], [0, -150], [-150, 20]];
    for (let i = 0; i < spots.length; i++) {
      const [x, z] = spots[i];
      if (this._nearTrack(x, z, ROAD_HALF + 10)) continue;
      const grp = new THREE.Group();
      const w = 20 + Math.random() * 12, h = 13 + Math.random() * 8, d = 18 + Math.random() * 10;
      const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), wallMats[i % wallMats.length]);
      body.position.y = h / 2; grp.add(body);
      const roof = new THREE.Mesh(new THREE.ConeGeometry(w * 0.82, 7, 4), roofMat);
      roof.position.y = h + 3.5; roof.rotation.y = Math.PI / 4; grp.add(roof);
      // ventanas encendidas en la fachada
      for (const sx of [-w / 4, w / 4]) {
        const win = new THREE.Mesh(new THREE.PlaneGeometry(3.5, 4), winMat);
        win.position.set(sx, h * 0.5, d / 2 + 0.05); grp.add(win);
      }
      // ristra de luces de colores bajo el alero (esferitas emisivas)
      const nb = 14;
      for (let b = 0; b <= nb; b++) {
        const color = LIGHTS[b % LIGHTS.length];
        const bulb = new THREE.Mesh(
          new THREE.SphereGeometry(0.45, 8, 8),
          new THREE.MeshBasicMaterial({ color })
        );
        const t = b / nb;
        bulb.position.set(-w / 2 + t * w, h + 0.4 + Math.sin(t * Math.PI) * 0.6, d / 2 + 0.3);
        grp.add(bulb);
      }
      grp.position.set(x, this._nearestTrackY(x, z) - 1, z);
      this.scene.add(grp);
    }

    // Iglesia del pueblo: colocada en un claro del infield, lejos de la pista.
    // Se buscan varios puntos y se usa el primero que no toque el asfalto.
    const churchSpots = [[0, 0], [-40, 20], [40, -20], [0, 40], [0, -40]];
    for (const [cx, cz] of churchSpots) {
      if (!this._nearTrack(cx, cz, ROAD_HALF + 55)) { this._buildChurch(cx, cz); break; }
    }

    // Árboles de Navidad grandes con luces y estrella en la punta.
    this._buildChristmasTrees();
  }

  // Estrella de 5 puntas con brillo (para la punta de los pinos)
  _starTexture() {
    return this._canvasTexture((g, w, h) => {
      g.clearRect(0, 0, w, h);
      const cx = w / 2, cy = h / 2, R = w * 0.46, r = R * 0.42;
      g.fillStyle = "#fff6b0";
      g.shadowColor = "#ffe24d"; g.shadowBlur = w * 0.18;
      g.beginPath();
      for (let i = 0; i < 10; i++) {
        const ang = -Math.PI / 2 + i * Math.PI / 5;
        const rad = i % 2 === 0 ? R : r;
        const px = cx + Math.cos(ang) * rad, py = cy + Math.sin(ang) * rad;
        i === 0 ? g.moveTo(px, py) : g.lineTo(px, py);
      }
      g.closePath(); g.fill();
    }, 64, 64);
  }

  _buildChristmasTrees() {
    const green = new THREE.MeshLambertMaterial({ color: 0x1f6b35, flatShading: true });
    const trunkMat = new THREE.MeshLambertMaterial({ color: 0x5a3a22 });
    const LIGHTS = [0xff4d4d, 0x4dff6a, 0xffd24d, 0x4db6ff, 0xff6bd6, 0xffffff];
    const starTex = this._starTexture();
    // pinos repartidos al borde de la pista, en ambos lados
    const specs = [
      { u: 0.03, side: -1 }, { u: 0.18, side: 1 }, { u: 0.33, side: -1 },
      { u: 0.47, side: 1 }, { u: 0.62, side: -1 }, { u: 0.74, side: 1 },
      { u: 0.86, side: -1 }, { u: 0.95, side: 1 },
    ];
    for (const sp of specs) {
      const f = trackFrame(sp.u);
      const dist = ROAD_HALF + 16;
      const x = f.pos.x + f.normal.x * dist * sp.side;
      const z = f.pos.z + f.normal.z * dist * sp.side;
      if (this._nearTrack(x, z, ROAD_HALF + 7)) continue;   // nunca sobre el asfalto
      const g = new THREE.Group();
      // tronco
      const tk = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 1.1, 3, 8), trunkMat);
      tk.position.y = 1.5; g.add(tk);
      // copa en tres pisos de conos
      const tiers = [{ r: 5, h: 7, y: 5.5 }, { r: 3.9, h: 6, y: 9.5 }, { r: 2.7, h: 5, y: 13 }];
      for (const t of tiers) {
        const cone = new THREE.Mesh(new THREE.ConeGeometry(t.r, t.h, 10), green);
        cone.position.y = t.y; g.add(cone);
      }
      // luces de colores salpicadas por la copa (esferitas emisivas)
      for (let k = 0; k < 28; k++) {
        const yy = 4 + Math.random() * 11;
        const rad = ((16 - yy) / 2.6) * (0.55 + Math.random() * 0.5);
        const ang = Math.random() * Math.PI * 2;
        const bulb = new THREE.Mesh(
          new THREE.SphereGeometry(0.32, 6, 6),
          new THREE.MeshBasicMaterial({ color: LIGHTS[k % LIGHTS.length] })
        );
        bulb.position.set(Math.cos(ang) * rad, yy, Math.sin(ang) * rad);
        g.add(bulb);
      }
      // estrella dorada que brilla en la punta
      const star = new THREE.Sprite(new THREE.SpriteMaterial({
        map: starTex, transparent: true, depthWrite: false,
        blending: THREE.AdditiveBlending, fog: false,
      }));
      star.position.y = 17.3; star.scale.setScalar(4.2);
      g.add(star);

      g.position.set(x, f.pos.y - 1, z);
      this.scene.add(g);
    }
  }

  // Iglesia estilo colonial: nave con techo a dos aguas, campanario con cúpula,
  // cruz, puerta y vitrales iluminados. Mide bien y se arma sobre su propia base.
  _buildChurch(x, z) {
    const g = new THREE.Group();
    const stone = new THREE.MeshLambertMaterial({ color: 0xe6ddc4 });
    const roofMat = new THREE.MeshLambertMaterial({ color: 0x7a2d24 });
    const glow = new THREE.MeshBasicMaterial({ color: 0xffd98a });
    const NW = 20, NH = 18, ND = 30;        // nave: ancho, alto, fondo

    // nave
    const nave = new THREE.Mesh(new THREE.BoxGeometry(NW, NH, ND), stone);
    nave.position.y = NH / 2; g.add(nave);
    // techo a dos aguas: prisma triangular (3 lados) ACOSTADO a lo largo del fondo
    const roof = new THREE.Mesh(new THREE.CylinderGeometry(NW * 0.62, NW * 0.62, ND, 3), roofMat);
    roof.rotation.x = Math.PI / 2;          // el eje del prisma queda a lo largo de Z
    roof.rotation.y = Math.PI / 6;          // apoya el lomo arriba (cumbrera)
    roof.position.y = NH + NW * 0.30; g.add(roof);

    // campanario al frente (sobre la fachada +Z)
    const TW = 9, TH = 30;
    const tower = new THREE.Mesh(new THREE.BoxGeometry(TW, TH, TW), stone);
    tower.position.set(0, TH / 2, ND / 2 + 1); g.add(tower);
    // arco del campanario (hueco iluminado)
    const belfry = new THREE.Mesh(new THREE.PlaneGeometry(4.5, 6), glow);
    belfry.position.set(0, TH - 7, ND / 2 + TW / 2 + 1.05); g.add(belfry);
    // cúpula + cruz
    const dome = new THREE.Mesh(new THREE.ConeGeometry(TW * 0.7, 8, 12), roofMat);
    dome.position.set(0, TH + 4, ND / 2 + 1); g.add(dome);
    const crossMat = new THREE.MeshBasicMaterial({ color: 0xfff2c0 });
    const cv = new THREE.Mesh(new THREE.BoxGeometry(0.7, 4.5, 0.7), crossMat);
    cv.position.set(0, TH + 11, ND / 2 + 1); g.add(cv);
    const ch = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.7, 0.7), crossMat);
    ch.position.set(0, TH + 11, ND / 2 + 1); g.add(ch);

    // puerta y vitrales iluminados en la fachada (+Z)
    const door = new THREE.Mesh(new THREE.PlaneGeometry(4.5, 8), glow);
    door.position.set(0, 4, ND / 2 + 0.1); g.add(door);
    // vitrales a los lados (caras +X y -X de la nave)
    for (const sx of [-1, 1]) {
      for (let k = -1; k <= 1; k++) {
        const win = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 6), glow);
        win.position.set(sx * (NW / 2 + 0.1), 10, k * 8);
        win.rotation.y = sx * Math.PI / 2; g.add(win);
      }
    }
    // luz cálida que baña la fachada
    const lamp = new THREE.PointLight(0xffcf8a, 1.4, 140, 2);
    lamp.position.set(0, 16, ND / 2 + 14); g.add(lamp);

    g.position.set(x, this._nearestTrackY(x, z) - 2, z);
    g.rotation.y = Math.atan2(-x, -z);      // la fachada mira hacia el centro/pista
    this.scene.add(g);
  }

  // Altura (y) de la carretera más cercana a (x,z). En los mundos con lomas la
  // pista flota sobre el césped, así que los adornos de borde se apoyan a ESA
  // altura para no quedar enterrados (antes solo asomaba el sombrero).
  _nearestTrackY(x, z) {
    let best = Infinity, by = 0;
    const N = 240;
    for (let i = 0; i < N; i++) {
      const p = TRACK_CURVE.getPointAt(i / N);
      const dx = p.x - x, dz = p.z - z, d = dx * dx + dz * dz;
      if (d < best) { best = d; by = p.y; }
    }
    return by;
  }

  // ---------------- Muñecos de AÑO VIEJO sentados (Mundo 4) ----------------
  // Van SIEMPRE al borde de la pista (por fuera del muro), mirando a la carrera.
  _buildAnoViejos(list) {
    for (const s of list) {
      const side = s.side || 1;
      const f = trackFrame(s.u);
      const dist = ROAD_HALF + 9 + (s.dist || 0);
      const x = f.pos.x + f.normal.x * dist * side;
      const z = f.pos.z + f.normal.z * dist * side;
      const g = this._anoViejo();
      g.position.set(x, f.pos.y - 1, z);
      // la cara/frente del muñeco (+Z local) mira hacia la pista
      g.rotation.y = Math.atan2(-f.normal.x * side, -f.normal.z * side) + (s.rot || 0);
      g.scale.multiplyScalar(s.scale || 1);
      this.scene.add(g);
    }
  }

  // Muñeco de trapo sentado: camisa roja, pantalón blanco, sombrero, guantes
  // negros, franjas naranjas reflectivas y botella de aguardiente en la mano.
  _anoViejo() {
    const g = new THREE.Group();
    const shirt = new THREE.MeshLambertMaterial({ color: 0xc94f55 });   // camisa rosada/roja
    const pants = new THREE.MeshLambertMaterial({ color: 0xeeeae0 });   // pantalón blanco
    const glove = new THREE.MeshLambertMaterial({ color: 0x111111 });   // guantes negros
    const skin = new THREE.MeshLambertMaterial({ color: 0xd9a06a });
    const hair = new THREE.MeshLambertMaterial({ color: 0x111111 });
    const hatMat = new THREE.MeshLambertMaterial({ color: 0xf2ead2 });  // sombrero paisa
    const vest = new THREE.MeshLambertMaterial({ color: 0xff7a1a, emissive: 0x5a2600 }); // reflectivo
    const bottleMat = new THREE.MeshLambertMaterial({ color: 0xc98a2a, emissive: 0x3a2706 });

    // silla plástica roja de fondo
    const chair = new THREE.MeshLambertMaterial({ color: 0x9a2b2b });
    const seat = new THREE.Mesh(new THREE.BoxGeometry(5, 0.5, 4.5), chair);
    seat.position.set(0, 3, 0); g.add(seat);
    const back = new THREE.Mesh(new THREE.BoxGeometry(5, 5, 0.5), chair);
    back.position.set(0, 5.5, -2); g.add(back);

    // pelvis + torso (sentado, apoyado en la silla)
    const pelvis = new THREE.Mesh(new THREE.BoxGeometry(3.4, 1.6, 2.8), pants);
    pelvis.position.set(0, 3.9, -0.4); g.add(pelvis);
    const torso = new THREE.Mesh(new THREE.BoxGeometry(3.6, 4.4, 2.4), shirt);
    torso.position.set(0, 6.6, -0.8); torso.rotation.x = -0.1; g.add(torso);

    // muslos hacia adelante + pantorrillas hacia abajo (pantalón blanco)
    const thighGeo = new THREE.BoxGeometry(1.4, 1.4, 4);
    for (const sx of [-0.9, 0.9]) {
      const th = new THREE.Mesh(thighGeo, pants); th.position.set(sx, 3.9, 1.6); g.add(th);
      const shin = new THREE.Mesh(new THREE.BoxGeometry(1.3, 4, 1.3), pants);
      shin.position.set(sx, 1.9, 3.3); g.add(shin);
      const boot = new THREE.Mesh(new THREE.BoxGeometry(1.5, 1, 2.2), glove);
      boot.position.set(sx, 0.4, 4.1); g.add(boot);
    }

    // brazos con franja reflectiva y guante; el derecho sostiene la botella
    const armGeo = new THREE.BoxGeometry(1.1, 3.6, 1.1);
    const armL = new THREE.Mesh(armGeo, shirt); armL.position.set(-2.4, 6.4, -0.2); armL.rotation.z = 0.35; g.add(armL);
    const armR = new THREE.Mesh(armGeo, shirt); armR.position.set(2.4, 6.2, 0.4); armR.rotation.z = -0.5; g.add(armR);
    // franjas naranjas en las muñecas
    for (const [sx, sy] of [[-2.7, 4.9], [2.8, 4.8]]) {
      const band = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.6, 1.25), vest);
      band.position.set(sx, sy, 0.1); g.add(band);
    }
    const handL = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.1, 1.1), glove); handL.position.set(-2.9, 4.4, 0); g.add(handL);
    const handR = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.1, 1.1), glove); handR.position.set(3.0, 4.3, 0.6); g.add(handR);
    // botella de aguardiente en la mano derecha / regazo
    const bottle = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.7, 3.2, 10), bottleMat);
    bottle.position.set(1.5, 5.2, 1.6); bottle.rotation.x = 0.5; g.add(bottle);
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 1.2, 8), bottleMat);
    neck.position.set(1.9, 6.6, 1.0); neck.rotation.x = 0.5; g.add(neck);

    // cabeza: cara de trapo, pelo negro y sombrero paisa
    const head = new THREE.Mesh(new THREE.BoxGeometry(2.4, 2.6, 2.3), skin);
    head.position.set(0, 10, -0.9); g.add(head);
    const hairTop = new THREE.Mesh(new THREE.BoxGeometry(2.7, 1.4, 2.6), hair);
    hairTop.position.set(0, 11.2, -1.1); g.add(hairTop);
    // bigote
    const mous = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.4, 0.3), hair);
    mous.position.set(0, 9.4, 0.3); g.add(mous);
    // sombrero: ala + copa
    const brim = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 2.6, 0.25, 16), hatMat);
    brim.position.set(0, 11.9, -0.9); g.add(brim);
    const crown = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.6, 1.4, 16), hatMat);
    crown.position.set(0, 12.6, -0.9); g.add(crown);
    const bandHat = new THREE.Mesh(new THREE.CylinderGeometry(1.55, 1.62, 0.4, 16), new THREE.MeshLambertMaterial({ color: 0x2a2a2a }));
    bandHat.position.set(0, 12.1, -0.9); g.add(bandHat);
    return g;
  }

  // ---------------- Karts (carros de balineras colombianos) ----------------
  _buildRacers() {
    const playerIds = this.characterList.map((c) => c.id);
    // Orden de parrilla (ids de delante hacia atrás). Si el GP no lo pasó,
    // se arma uno por defecto con los jugadores adelante.
    let grid = this.gridOrder;
    if (!grid || !grid.length) {
      grid = playerIds.concat(
        CHARACTERS.filter((c) => !playerIds.includes(c.id)).map((c) => c.id)
      );
    }
    // Rivales: completan la parrilla hasta FIELD_SIZE corredores en total, en el
    // orden de la parrilla (así en cada Gran Premio corren rivales distintos)
    const pool = grid.map((id) => CHARACTERS.find((c) => c.id === id)).filter(Boolean)
      .concat(CHARACTERS.filter((c) => !grid.includes(c.id)));
    const rivalChars = pool.filter((c) => !playerIds.includes(c.id))
      .slice(0, Math.max(0, FIELD_SIZE - this.characterList.length));
    // la parrilla queda solo con los que corren (sin huecos)
    const racing = new Set(playerIds.concat(rivalChars.map((c) => c.id)));
    grid = grid.filter((id) => racing.has(id));
    for (const id of playerIds) if (!grid.includes(id)) grid.push(id);
    for (const c of rivalChars) if (!grid.includes(c.id)) grid.push(c.id);
    // slot de salida por id: fila (de a 2) y lado
    const slotOf = {};
    grid.forEach((id, idx) => {
      const row = Math.floor(idx / 2), col = idx % 2;
      slotOf[id] = {
        u: (-(4 + row * 9)) / TRACK_LENGTH,     // escalonados detrás de la meta
        lateral: col === 0 ? -5.5 : 5.5,
      };
    });

    // Jugadores (1 o 2): cada uno con su kart, cámara, mapa de teclas y HUD
    this.players = this.characterList.map((c, i) => {
      const kart = this._makeBalineraKart(c);
      this.scene.add(kart.group);
      const ps = slotOf[c.id] || { u: -i * 9 / TRACK_LENGTH, lateral: 0 };
      const camera = new THREE.PerspectiveCamera(72, 1, 0.1, 2000);
      return {
        isPlayer: true, index: i, character: c, kart,
        inputMap: this._inputMapFor(i),
        u: ps.u, lateral: ps.lateral, speed: 0, heading: 0, lap: 1,
        steerYaw: 0, wheelSteer: 0, air: null, _lastU: ps.u,
        heldPower: null, boost: 0, star: 0, slow: 0, shrink: 0,
        playerSpin: 0, playerSpinAngle: 0, _usePrev: false,
        finished: false, finishTime: 0, place: 1, shake: 0,
        camera, camPos: new THREE.Vector3(), camLook: new THREE.Vector3(),
        xz: null, pos: null, progress: 0,
      };
    });

    // Rivales (ya elegidos arriba, en el orden de la parrilla)
    const rivals = rivalChars;
    this.rivals = rivals.map((c) => {
      const kart = this._makeBalineraKart(c);
      this.scene.add(kart.group);
      const s = slotOf[c.id] || { u: -8 / TRACK_LENGTH, lateral: 0 };
      return {
        isPlayer: false,
        character: c,
        kart,
        u: s.u,
        lateral: s.lateral,
        laps: 0,
        speed: 0,
        skill: this.difficulty.skill[0] + Math.random() * this.difficulty.skill[1], // según la dificultad
        phase: Math.random() * Math.PI * 2,
        wobble: Math.random() * Math.PI * 2,
        bumpTimer: 0,
      };
    });

    // Lista unificada de corredores (jugadores + rivales) con id estable
    this.racers = this.players.concat(this.rivals);
    this.racers.forEach((r, i) => { r.rid = i; });
  }

  // Construye un carro de balinera: tabla de madera, asiento, barandas
  // pintadas, eje de dirección y ruedas pequeñas tipo balinera. Mira a +Z.
  _makeBalineraKart(character) {
    const group = new THREE.Group();
    const frameColor = new THREE.Color(character.color || "#2aa0d8");
    const lam = (c) => new THREE.MeshLambertMaterial({ color: c });
    const style = lookOf(character).kart || "clasica";
    const num = Math.max(1, CHARACTERS.findIndex((c) => c.id === character.id) + 1);
    const plateMat = new THREE.MeshLambertMaterial({ map: this._plateTexture(num, character.color) });
    const metalMat = lam(0x9aa0a6);
    const seatMat = lam(0x151515);
    const tireMat = lam(0x1b1b1b);
    const hubMat = lam(0xd9b400);
    const add = (geo, mat, x, y, z, rx = 0, ry = 0, rz = 0) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z); m.rotation.set(rx, ry, rz);
      group.add(m); return m;
    };
    const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);

    // ruedas: [x, z, radio, ancho]; las dos primeras son las delanteras (giran)
    const makeWheels = (list, hub = hubMat) => list.map(([x, z, r, w]) => {
      const tg = new THREE.CylinderGeometry(r, r, w, 16); tg.rotateZ(Math.PI / 2);
      const hg = new THREE.CylinderGeometry(r * 0.42, r * 0.42, w + 0.04, 10); hg.rotateZ(Math.PI / 2);
      const wg = new THREE.Group();
      wg.add(new THREE.Mesh(tg, tireMat));
      wg.add(new THREE.Mesh(hg, hub));
      wg.position.set(x, r - 0.02, z);
      group.add(wg);
      return wg;
    });
    const seat = (backH = 0.75) => {
      add(box(1.0, 0.16, 1.2), seatMat, 0, 0.78, -0.4);
      add(box(1.0, backH, 0.18), seatMat, 0, 0.82 + backH / 2, -1.0, -0.18);
    };
    const headlight = (x, y, z) => {
      const g = new THREE.CylinderGeometry(0.16, 0.16, 0.1, 14); g.rotateX(Math.PI / 2);
      add(g, new THREE.MeshLambertMaterial({ color: 0xfff6c8, emissive: 0x777040 }), x, y, z);
    };
    let wheels, exhausts = [], prop = null, legs = null;
    // vehículos de 2 ruedas o patas: el motor espera 4 "ruedas" (2 delanteras + 2 traseras)
    const ghostWheel = (z) => { const g = new THREE.Group(); g.position.set(0, 0.5, z); group.add(g); return g; };

    if (style === "carreras") {
      // ---- Bólido de carreras: trompa, pontones, alerón y escapes ----
      const bodyMat = lam(frameColor);
      const darkMat = lam(0x222226);
      const stripeMat = lam(0xffffff);
      add(box(1.5, 0.18, 4.4), darkMat, 0, 0.42, 0);                         // piso
      add(box(1.0, 0.36, 1.7), bodyMat, 0, 0.66, 1.45);                       // trompa
      add(box(0.8, 0.26, 0.9), bodyMat, 0, 0.6, 2.55, -0.18);                 // punta
      add(box(1.9, 0.08, 0.5), darkMat, 0, 0.42, 2.85);                       // alerón delantero
      add(box(0.2, 0.37, 1.72), stripeMat, 0, 0.665, 1.45);                   // franja central
      for (const s of [-1, 1]) {
        add(box(0.42, 0.5, 1.7), bodyMat, s * 0.78, 0.7, -0.35);              // pontones
        add(box(0.43, 0.1, 1.72), stripeMat, s * 0.78, 0.86, -0.35);
        const pl = add(box(0.02, 0.36, 0.5), plateMat, s * 1.0, 0.7, -0.35);  // número
        pl.rotation.y = s > 0 ? 0 : Math.PI;
        add(box(0.08, 0.9, 0.3), darkMat, s * 0.7, 1.25, -2.05);              // patas del alerón
        add(box(0.08, 0.5, 0.7), darkMat, s * 1.05, 1.7, -2.05);              // placas laterales
      }
      add(box(2.1, 0.08, 0.62), bodyMat, 0, 1.72, -2.05, 0.12);               // alerón trasero
      add(box(1.2, 0.5, 0.9), bodyMat, 0, 0.75, -1.55);                       // motor
      const pipe = new THREE.CylinderGeometry(0.1, 0.12, 0.5, 10); pipe.rotateX(Math.PI / 2);
      add(pipe, metalMat, -0.3, 0.85, -2.1); add(pipe, metalMat, 0.3, 0.85, -2.1);
      exhausts = [[-0.3, 0.85, -2.35], [0.3, 0.85, -2.35]];
      seat(0.7);
      wheels = makeWheels([[-0.95, 1.55, 0.42, 0.32], [0.95, 1.55, 0.42, 0.32], [-1.02, -1.55, 0.56, 0.44], [1.02, -1.55, 0.56, 0.44]], lam(0xcfd3d8));

    } else if (style === "chiva") {
      // ---- Chiva: carrocería de madera pintada con los colores de la chiva ----
      const chivaMat = new THREE.MeshLambertMaterial({ map: this._chivaTexture(character.color) });
      const woodMat = new THREE.MeshLambertMaterial({ map: this._woodTexture() });
      add(box(1.75, 0.25, 4.4), woodMat, 0, 0.58, 0);                         // plataforma
      for (const s of [-1, 1]) add(box(0.1, 0.62, 3.4), chivaMat, s * 0.86, 1.0, -0.3); // costados
      add(box(1.75, 0.95, 0.35), chivaMat, 0, 1.12, 1.98);                    // frente
      add(box(1.4, 0.3, 0.06), lam(0x222222), 0, 0.86, 2.17);                 // parrilla
      const pl = add(box(0.55, 0.3, 0.02), plateMat, 0, 1.38, 2.17);          // número
      add(box(1.9, 0.14, 0.18), metalMat, 0, 0.62, 2.25);                     // bómper
      headlight(-0.6, 1.2, 2.17); headlight(0.6, 1.2, 2.17);
      add(box(1.75, 0.62, 0.1), chivaMat, 0, 1.0, -2.05);                     // atrás
      // carga en la parte de atrás: bulto, caja de frutas y racimo de plátano
      add(box(0.55, 0.4, 0.45), lam(0x8d6e63), -0.38, 0.9, -1.6);
      add(new THREE.SphereGeometry(0.3, 10, 8), lam(0xd7ccc8), 0.35, 0.95, -1.55);
      add(new THREE.CylinderGeometry(0.14, 0.2, 0.45, 8), lam(0xf4d03f), 0.0, 1.2, -1.75, 0, 0, 0.5);
      const pipe = new THREE.CylinderGeometry(0.09, 0.09, 0.4, 8); pipe.rotateX(Math.PI / 2);
      add(pipe, metalMat, 0.55, 0.55, -2.2);
      exhausts = [[0.55, 0.55, -2.42]];
      seat(0.7);
      wheels = makeWheels([[-0.92, 1.6, 0.46, 0.3], [0.92, 1.6, 0.46, 0.3], [-0.92, -1.6, 0.46, 0.3], [0.92, -1.6, 0.46, 0.3]], lam(0xc0392b));

    } else if (style === "jeep" || style === "willys") {
      // ---- Jeep Willys (el "yipao" del Eje Cafetero). "willys" = el rojo con bandera y carga ----
      const bodyMat = style === "willys" ? lam(0xc8201e) : lam(frameColor);
      const darkMat = lam(0x1d1d1d);
      add(box(1.55, 0.2, 3.9), darkMat, 0, 0.5, 0);                           // chasis
      add(box(1.55, 0.55, 1.1), bodyMat, 0, 0.95, 1.62);                      // capó
      const grille = add(box(1.2, 0.55, 0.05), new THREE.MeshLambertMaterial({ map: this._grilleTexture() }), 0, 0.92, 2.19);
      headlight(-0.52, 0.98, 2.2); headlight(0.52, 0.98, 2.2);
      for (const s of [-1, 1]) {
        add(box(0.1, 0.55, 2.6), bodyMat, s * 0.78, 0.95, -0.45);             // costados
        add(box(0.42, 0.1, 1.0), bodyMat, s * 0.92, 1.0, 1.45);               // guardabarros
        add(box(0.42, 0.1, 0.95), bodyMat, s * 0.92, 1.0, -1.3);
        add(box(0.07, 0.75, 0.07), darkMat, s * 0.72, 1.58, 1.12, -0.2);      // marco del parabrisas
      }
      add(box(1.5, 0.07, 0.07), darkMat, 0, 1.95, 1.05);
      add(box(1.55, 0.55, 0.1), bodyMat, 0, 0.95, -1.75);                     // atrás
      const pl = add(box(0.55, 0.26, 0.02), plateMat, 0, 1.38, 2.08, -0.35);  // número sobre el capó
      pl.rotation.x = -Math.PI / 2 + 0.05; pl.position.set(0, 1.235, 1.62);
      const spare = new THREE.TorusGeometry(0.33, 0.13, 8, 16);
      add(spare, tireMat, 0, 1.1, -1.92);                                     // llanta de repuesto
      add(new THREE.CylinderGeometry(0.15, 0.15, 0.1, 10).rotateX(Math.PI / 2), hubMat, 0, 1.1, -1.95);
      const pipe = new THREE.CylinderGeometry(0.08, 0.08, 0.4, 8); pipe.rotateX(Math.PI / 2);
      add(pipe, metalMat, 0.55, 0.45, -1.95);
      exhausts = [[0.55, 0.45, -2.17]];
      seat(0.75);
      wheels = makeWheels([[-0.88, 1.45, 0.5, 0.34], [0.88, 1.45, 0.5, 0.34], [-0.88, -1.3, 0.5, 0.34], [0.88, -1.3, 0.5, 0.34]], style === "willys" ? lam(0xc8201e) : lam(0xbfc4c9));
      if (style === "willys") {
        // bultos de café atrás y la bandera de Colombia ondeando
        add(box(0.6, 0.45, 0.55), lam(0xc9b48a), -0.35, 1.1, -1.35);
        add(box(0.6, 0.45, 0.55), lam(0xb89f72), 0.3, 1.15, -1.4, 0, 0.3);
        add(new THREE.CylinderGeometry(0.03, 0.03, 1.9, 6), lam(0xdddddd), 0.62, 1.9, -1.6);
        const fl = new THREE.Mesh(new THREE.PlaneGeometry(0.95, 0.62), new THREE.MeshLambertMaterial({ map: this._flagTexture(), side: THREE.DoubleSide }));
        fl.position.set(0.62, 2.5, -2.08); fl.rotation.y = Math.PI / 2;
        group.add(fl);
        this._flagOf = fl;
      }

    } else if (style === "transmilenio") {
      // ---- TransMilenio miniatura: bus rojo articulado (techo abierto para ver al piloto) ----
      const sideMat = new THREE.MeshLambertMaterial({ map: this._transmilenioTexture() });
      const redMat = lam(0xd71920);
      const darkMat = lam(0x1d1d1d);
      const glassMat = new THREE.MeshLambertMaterial({ color: 0x2b3a4a, emissive: 0x0b1118 });
      add(box(1.7, 0.2, 3.7), darkMat, 0, 0.45, 0.4);                          // piso del vagón delantero
      for (const s of [-1, 1]) {
        const side = add(box(0.08, 0.85, 3.3), sideMat, s * 0.86, 0.98, 0.25); // costados con ventanas
        if (s < 0) side.rotation.y = Math.PI;
      }
      add(box(1.7, 1.25, 0.5), redMat, 0, 1.15, 2.05);                         // frente
      add(box(1.5, 0.55, 0.04), glassMat, 0, 1.38, 2.31);                      // parabrisas
      add(box(0.9, 0.16, 0.04), lam(0x111111), 0, 1.73, 2.31);                 // letrero de ruta
      add(box(0.88, 0.12, 0.05), new THREE.MeshLambertMaterial({ color: 0xffb000, emissive: 0x6a4500 }), 0, 1.73, 2.33);
      add(box(1.75, 0.18, 0.12), lam(0x333333), 0, 0.55, 2.33);                // bómper
      headlight(-0.6, 0.78, 2.32); headlight(0.6, 0.78, 2.32);
      const pl = add(box(0.5, 0.22, 0.02), plateMat, 0, 0.98, 2.32);
      add(box(1.7, 0.85, 0.1), redMat, 0, 0.98, -1.45);                         // cierre del 1er vagón
      // fuelle del articulado (gris, con pliegues)
      for (let i = 0; i < 4; i++) add(box(1.55, 0.9, 0.08), lam(i % 2 ? 0x555555 : 0x3a3a3a), 0, 0.98, -1.58 - i * 0.1);
      // segundo vagón, más bajito
      add(box(1.7, 0.2, 1.9), darkMat, 0, 0.45, -2.85);
      for (const s of [-1, 1]) {
        const side = add(box(0.08, 0.85, 1.7), sideMat, s * 0.86, 0.98, -2.85);
        if (s < 0) side.rotation.y = Math.PI;
      }
      add(box(1.7, 0.85, 0.12), redMat, 0, 0.98, -3.75);
      add(box(1.7, 0.1, 1.9), redMat, 0, 1.45, -2.85);                          // techo del 2º vagón
      const pipe = new THREE.CylinderGeometry(0.08, 0.08, 0.35, 8); pipe.rotateX(Math.PI / 2);
      add(pipe, metalMat, 0.55, 0.5, -3.9);
      exhausts = [[0.55, 0.5, -4.1]];
      seat(0.7);
      wheels = makeWheels([[-0.9, 1.5, 0.42, 0.3], [0.9, 1.5, 0.42, 0.3], [-0.9, -0.9, 0.42, 0.3], [0.9, -0.9, 0.42, 0.3], [-0.9, -3.1, 0.42, 0.3], [0.9, -3.1, 0.42, 0.3]], lam(0xcfd3d8));

    } else if (style === "avioneta") {
      // ---- Avioneta: fuselaje blanco con franja, hélice, alas, cola y tren de aterrizaje ----
      const bodyMat = lam(0xf4f4f0);
      const colMat = lam(frameColor);
      const darkMat = lam(0x222226);
      const glassMat = new THREE.MeshLambertMaterial({ color: 0x6fa8d6, emissive: 0x10283a, transparent: true, opacity: 0.6 });
      add(box(1.25, 0.62, 3.4), bodyMat, 0, 0.82, 0.1);                        // fuselaje (cabina abierta)
      add(box(1.27, 0.14, 3.42), colMat, 0, 0.98, 0.1);                         // franja de color
      const nose = new THREE.CylinderGeometry(0.42, 0.62, 1.0, 14); nose.rotateX(Math.PI / 2);
      add(nose, bodyMat, 0, 0.88, 2.3);                                          // trompa
      const spin = new THREE.ConeGeometry(0.24, 0.45, 12); spin.rotateX(Math.PI / 2);
      add(spin, colMat, 0, 0.88, 2.98);                                          // cono de la hélice
      prop = new THREE.Group();
      prop.position.set(0, 0.88, 2.86);
      for (const a of [0, Math.PI / 2]) {
        const blade = new THREE.Mesh(box(0.14, 1.9, 0.05), darkMat);
        blade.rotation.z = a; prop.add(blade);
      }
      group.add(prop);
      add(box(1.1, 0.5, 0.06), glassMat, 0, 1.38, 0.75, -0.5);                  // parabrisas
      // alas (pegadas abajo, con puntas de color)
      add(box(4.6, 0.1, 1.05), bodyMat, 0, 0.6, 0.55);
      for (const s of [-1, 1]) add(box(0.5, 0.12, 1.07), colMat, s * 2.08, 0.6, 0.55);
      const pl = add(box(0.02, 0.36, 0.55), plateMat, 0.64, 0.8, -0.8);         // número a un lado
      const pl2 = add(box(0.02, 0.36, 0.55), plateMat, -0.64, 0.8, -0.8); pl2.rotation.y = Math.PI;
      // cola: cono + estabilizadores + timón
      const tail = new THREE.CylinderGeometry(0.62, 0.2, 1.6, 12); tail.rotateX(Math.PI / 2);
      add(tail, bodyMat, 0, 0.92, -2.35);
      add(box(1.9, 0.08, 0.6), bodyMat, 0, 1.0, -2.9);
      add(box(0.08, 0.95, 0.7), colMat, 0, 1.45, -2.9, 0.15);
      // tren de aterrizaje
      for (const s of [-1, 1]) add(box(0.08, 0.5, 0.08), metalMat, s * 0.75, 0.45, 1.1, 0, 0, s * 0.3);
      exhausts = [[0.4, 0.6, -1.5], [-0.4, 0.6, -1.5]];
      seat(0.7);
      wheels = makeWheels([[-0.85, 1.1, 0.4, 0.26], [0.85, 1.1, 0.4, 0.26], [-0.3, -2.7, 0.24, 0.16], [0.3, -2.7, 0.24, 0.16]], lam(0xcfd3d8));

    } else if (style === "taxi") {
      // ---- Taxi amarillo (convertible, para que se vea el piloto) con su letrero ----
      const yellow = lam(0xffd200);
      const darkMat = lam(0x1d1d1d);
      const checkMat = new THREE.MeshLambertMaterial({ map: this._canvasTexture((g, w, h) => {
        g.fillStyle = "#ffd200"; g.fillRect(0, 0, w, h);
        const n = 16, cw = w / n, ch = h / 2;
        for (let i = 0; i < n; i++) for (let j = 0; j < 2; j++) {
          g.fillStyle = (i + j) % 2 ? "#111" : "#fff"; g.fillRect(i * cw, j * ch, cw, ch);
        }
      }, 256, 32) });
      const glassMat = new THREE.MeshLambertMaterial({ color: 0x2b3a4a, emissive: 0x0b1118 });
      add(box(1.7, 0.2, 4.0), darkMat, 0, 0.45, 0);                            // chasis
      add(box(1.7, 0.55, 1.3), yellow, 0, 0.85, 1.4);                          // capó
      add(box(1.7, 0.55, 1.1), yellow, 0, 0.85, -1.5);                         // baúl
      for (const s of [-1, 1]) {
        add(box(0.1, 0.6, 3.9), yellow, s * 0.86, 0.85, 0);                    // puertas
        const st = add(box(0.02, 0.16, 3.9), checkMat, s * 0.92, 0.95, 0);     // franja de cuadritos
        if (s < 0) st.rotation.y = Math.PI;
      }
      add(box(1.5, 0.55, 0.05), glassMat, 0, 1.38, 0.75, -0.45);               // parabrisas
      add(box(1.6, 0.14, 0.12), darkMat, 0, 0.55, 2.05);                       // bómper
      add(box(1.2, 0.3, 0.04), new THREE.MeshLambertMaterial({ map: this._grilleTexture() }), 0, 0.8, 2.06);
      headlight(-0.6, 0.85, 2.06); headlight(0.6, 0.85, 2.06);
      add(box(0.55, 0.26, 0.02), plateMat, 0, 0.6, -2.06);                     // placa
      // barra de atrás con el letrero de TAXI
      for (const s of [-1, 1]) add(box(0.08, 0.75, 0.08), darkMat, s * 0.7, 1.45, -1.05);
      add(box(1.5, 0.08, 0.08), darkMat, 0, 1.82, -1.05);
      add(box(0.9, 0.32, 0.3), new THREE.MeshLambertMaterial({ map: this._canvasTexture((g, w, h) => {
        g.fillStyle = "#fff8d0"; g.fillRect(0, 0, w, h);
        g.fillStyle = "#111"; g.font = "bold 40px Arial"; g.textAlign = "center"; g.textBaseline = "middle";
        g.fillText("TAXI", w / 2, h / 2 + 2);
      }, 128, 48), emissive: 0x403a10 }), 0, 2.02, -1.05);
      const pipe = new THREE.CylinderGeometry(0.07, 0.07, 0.35, 8); pipe.rotateX(Math.PI / 2);
      add(pipe, metalMat, 0.55, 0.45, -2.05);
      exhausts = [[0.55, 0.45, -2.25]];
      seat(0.75);
      wheels = makeWheels([[-0.86, 1.35, 0.42, 0.3], [0.86, 1.35, 0.42, 0.3], [-0.86, -1.35, 0.42, 0.3], [0.86, -1.35, 0.42, 0.3]], lam(0xcfd3d8));

    } else if (style === "brasilia" || style === "tractomula") {
      // ---- Bus Expreso Brasilia / Tractomula: largos y pesados (techo abierto sobre el piloto) ----
      const bus = style === "brasilia";
      const white = lam(0xf6f6f6);
      const darkMat = lam(0x1d1d1d);
      const chrome = lam(0xd8dde2);
      const glassMat = new THREE.MeshLambertMaterial({ color: 0x2b3a4a, emissive: 0x0b1118 });
      if (bus) {
        const sideMat = new THREE.MeshLambertMaterial({ map: this._canvasTexture((g, w, h) => {
          g.fillStyle = "#f6f6f6"; g.fillRect(0, 0, w, h);
          g.fillStyle = "#1d2b3a"; g.fillRect(0, h * 0.12, w, h * 0.3);          // ventanas
          g.lineWidth = h * 0.09;
          for (const [c, o] of [["#d01e2e", 0], ["#1f3f9a", h * 0.12], ["#d01e2e", h * 0.24]]) {
            g.strokeStyle = c; g.beginPath(); g.moveTo(0, h * 0.95 - o);
            g.bezierCurveTo(w * 0.3, h * 0.4 - o, w * 0.55, h * 1.0 - o, w, h * 0.5 - o); g.stroke();
          }
          g.fillStyle = "#d01e2e"; g.font = `bold ${h * 0.16}px Arial`; g.fillText("expreso brasilia", w * 0.55, h * 0.62);
        }, 512, 128) });
        add(box(1.8, 0.2, 5.6), darkMat, 0, 0.45, -0.6);                         // piso
        for (const s of [-1, 1]) {
          const side = add(box(0.08, 1.0, 5.4), sideMat, s * 0.9, 1.05, -0.6);
          if (s < 0) side.rotation.y = Math.PI;
        }
        add(box(1.8, 1.4, 0.4), white, 0, 1.25, 2.1);                           // frente
        add(box(1.6, 0.7, 0.04), glassMat, 0, 1.5, 2.31);
        add(box(1.8, 0.2, 0.08), lam(0xd01e2e), 0, 0.75, 2.32);
        headlight(-0.62, 0.85, 2.33); headlight(0.62, 0.85, 2.33);
        add(box(0.5, 0.22, 0.02), plateMat, 0, 0.6, 2.33);
        add(box(1.8, 1.0, 0.12), white, 0, 1.05, -3.35);                         // atrás
        add(box(1.8, 0.1, 2.6), white, 0, 1.6, -2.0);                            // techo de atrás
        for (const s of [-1, 1]) add(box(0.06, 0.06, 0.5), darkMat, s * 1.0, 1.55, 2.0); // espejos
        exhausts = [[0.6, 0.5, -3.5]];
        seat(0.7);
        wheels = makeWheels([[-0.9, 1.4, 0.45, 0.3], [0.9, 1.4, 0.45, 0.3], [-0.9, -2.3, 0.45, 0.3], [0.9, -2.3, 0.45, 0.3], [-0.9, -1.4, 0.45, 0.3], [0.9, -1.4, 0.45, 0.3]], lam(0xcfd3d8));
      } else {
        // cabina blanca con parrilla cromada y tráiler gris
        add(box(1.8, 0.25, 6.4), darkMat, 0, 0.5, -1.0);                         // chasis largo
        add(box(1.8, 0.9, 1.3), white, 0, 1.05, 1.75);                           // trompa
        add(box(1.3, 0.75, 0.06), new THREE.MeshLambertMaterial({ map: this._grilleTexture() }), 0, 1.05, 2.42);
        add(box(1.9, 0.22, 0.25), chrome, 0, 0.55, 2.5);                         // bómper cromado
        headlight(-0.72, 1.0, 2.42); headlight(0.72, 1.0, 2.42);
        add(box(0.5, 0.22, 0.02), plateMat, 0, 0.55, 2.64);
        for (const s of [-1, 1]) {
          add(box(0.1, 0.95, 1.5), white, s * 0.9, 1.1, 0.2);                   // puertas de la cabina
          add(new THREE.CylinderGeometry(0.1, 0.1, 1.7, 8), chrome, s * 0.95, 1.9, -0.75); // chimeneas
          add(box(0.08, 0.35, 0.2), chrome, s * 1.02, 1.6, 1.05);               // espejos
        }
        add(box(1.7, 0.6, 0.05), glassMat, 0, 1.75, 0.95, -0.35);              // parabrisas
        add(box(1.8, 1.25, 0.2), white, 0, 1.25, -0.85);                        // espaldar de la cabina
        // tráiler
        add(box(1.9, 1.5, 3.2), lam(0x8f9499), 0, 1.6, -3.1);
        add(box(1.92, 0.12, 3.22), lam(0xd01e2e), 0, 0.95, -3.1);
        exhausts = [[0.95, 2.8, -0.75], [-0.95, 2.8, -0.75]];
        seat(0.7);
        wheels = makeWheels([[-0.92, 1.6, 0.5, 0.32], [0.92, 1.6, 0.5, 0.32], [-0.92, -1.3, 0.5, 0.32], [0.92, -1.3, 0.5, 0.32], [-0.92, -3.9, 0.5, 0.32], [0.92, -3.9, 0.5, 0.32]], chrome);
      }

    } else if (style === "bicicleta") {
      // ---- Bicicleta: marco del color del piloto, llantas delgadas ----
      const frameMat = lam(frameColor);
      const darkMat = lam(0x151515);
      add(box(0.1, 0.1, 1.9), frameMat, 0, 0.95, 0.2, 0.12);                  // tubo superior
      add(box(0.1, 0.1, 1.7), frameMat, 0, 0.65, 0.35, -0.35);                // tubo inferior
      add(box(0.1, 0.7, 0.1), frameMat, 0, 0.6, -0.45, 0.25);                 // tubo del sillín
      add(box(0.08, 0.08, 1.2), frameMat, 0, 0.45, -0.95);                    // vainas
      add(box(0.1, 0.9, 0.1), darkMat, 0, 0.85, 1.2, 0.3);                    // horquilla
      add(box(1.1, 0.07, 0.07), darkMat, 0, 1.35, 1.0);                       // manubrio
      add(box(0.4, 0.12, 0.6), seatMat, 0, 0.82, -0.45);                      // sillín
      add(new THREE.CylinderGeometry(0.18, 0.18, 0.06, 12).rotateZ(Math.PI / 2), metalMat, 0.08, 0.42, -0.1); // plato
      add(box(0.35, 0.22, 0.02), plateMat, 0, 0.75, -1.35);
      exhausts = [[0, 0.5, -1.5]];
      const real = makeWheels([[0, 1.45, 0.55, 0.08], [0, -1.3, 0.55, 0.08]], lam(0x8a8f96));
      wheels = [real[0], ghostWheel(1.45), real[1], ghostWheel(-1.3)];

    } else if (style === "mula") {
      // ---- Mula de carga: con bultos a los lados; camina con sus patas ----
      const hide = lam(0x3b2a20);
      const dark = lam(0x1e1510);
      add(box(0.95, 0.85, 2.3), hide, 0, 1.35, 0);                             // cuerpo
      const neck = add(box(0.45, 0.95, 0.5), hide, 0, 1.95, 1.2, 0.6);         // cuello
      add(box(0.42, 0.45, 0.95), hide, 0, 2.3, 1.75, 0.2);                     // cabeza
      add(box(0.36, 0.3, 0.3), lam(0x9a8a7a), 0, 2.2, 2.2, 0.2);               // hocico
      for (const s of [-1, 1]) add(box(0.1, 0.55, 0.15), hide, s * 0.15, 2.75, 1.55, -0.3, 0, s * 0.25); // orejas
      add(box(0.12, 0.6, 0.1), dark, 0, 1.4, -1.25, -0.5);                     // cola
      add(box(1.0, 0.12, 1.1), lam(0xb03a2e), 0, 1.82, -0.2);                  // enjalma
      for (const s of [-1, 1]) {
        add(box(0.5, 0.75, 0.9), lam(0xd9c58e), s * 0.72, 1.45, -0.55);        // bultos
        add(box(0.52, 0.08, 0.92), lam(0x8d6e4a), s * 0.72, 1.6, -0.55);
      }
      add(box(0.45, 0.3, 0.02), plateMat, 0, 1.4, -1.16);
      legs = [];
      for (const [x, z] of [[-0.3, 0.85], [0.3, 0.85], [-0.3, -0.85], [0.3, -0.85]]) {
        const lg = new THREE.Group(); lg.position.set(x, 0.95, z);
        const m = new THREE.Mesh(box(0.2, 0.95, 0.2), hide); m.position.y = -0.47; lg.add(m);
        const hoof = new THREE.Mesh(box(0.22, 0.12, 0.24), dark); hoof.position.y = -0.92; lg.add(hoof);
        group.add(lg); legs.push(lg);
      }
      exhausts = [[0, 1.3, -1.3]];
      wheels = [ghostWheel(0.85), ghostWheel(0.85), ghostWheel(-0.85), ghostWheel(-0.85)];

    } else if (style === "torito") {
      // ---- Torito (mototaxi) decorado de vaca, con cabeza de vaca adelante ----
      const cowMat = new THREE.MeshLambertMaterial({ map: this._canvasTexture((g, w, h) => {
        g.fillStyle = "#f7f7f2"; g.fillRect(0, 0, w, h);
        g.fillStyle = "#111";
        for (const [x, y, r] of [[30, 30, 22], [95, 70, 28], [170, 25, 18], [210, 90, 24], [60, 105, 14], [140, 110, 16]]) {
          g.beginPath(); g.ellipse(x, y, r, r * 0.75, 0.4, 0, Math.PI * 2); g.fill();
        }
      }, 256, 128) });
      const darkMat = lam(0x1d1d1d);
      add(box(1.55, 0.2, 3.2), darkMat, 0, 0.45, -0.3);                        // piso
      add(box(0.9, 1.1, 0.7), cowMat, 0, 1.05, 1.35);                          // trompa
      for (const s of [-1, 1]) {
        const side = add(box(0.08, 0.7, 2.4), cowMat, s * 0.78, 0.85, -0.55);  // costados
        if (s < 0) side.rotation.y = Math.PI;
      }
      add(box(1.55, 0.7, 0.1), cowMat, 0, 0.85, -1.8);
      headlight(0, 1.25, 1.72);
      add(box(0.45, 0.22, 0.02), plateMat, 0, 0.7, 1.71);
      add(box(1.0, 0.06, 0.06), darkMat, 0, 1.6, 1.0);                         // manubrio
      // cabeza de vaca (blanca con manchas, ojos y cachos)
      const head = new THREE.Group(); head.position.set(0, 2.05, 1.45); group.add(head);
      const hm = new THREE.Mesh(box(0.75, 0.75, 0.65), cowMat); head.add(hm);
      const snout = new THREE.Mesh(box(0.6, 0.35, 0.25), lam(0xf2a7b3)); snout.position.set(0, -0.25, 0.4); head.add(snout);
      for (const s of [-1, 1]) {
        const eye = new THREE.Mesh(box(0.14, 0.14, 0.04), lam(0x111111)); eye.position.set(s * 0.18, 0.1, 0.33); head.add(eye);
        const horn = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.3, 8), lam(0xf0e0a0)); horn.position.set(s * 0.25, 0.5, 0); horn.rotation.z = -s * 0.4; head.add(horn);
        const ear = new THREE.Mesh(box(0.3, 0.12, 0.12), cowMat); ear.position.set(s * 0.48, 0.2, 0); head.add(ear);
      }
      exhausts = [[0.5, 0.45, -1.95]];
      seat(0.7);
      const real = makeWheels([[0, 1.45, 0.4, 0.22], [-0.8, -1.2, 0.42, 0.26], [0.8, -1.2, 0.42, 0.26]], lam(0xcfd3d8));
      wheels = [real[0], ghostWheel(1.45), real[1], real[2]];

    } else if (style === "motocarro") {
      // ---- Motocarro: moto adelante y carrito rojo con techo atrás ----
      const red = lam(0xc8201e);
      const darkMat = lam(0x1d1d1d);
      add(box(0.32, 0.22, 1.8), metalMat, 0, 0.62, 0.7);                       // chasis de la moto
      add(box(0.55, 0.38, 0.8), lam(0x222222), 0, 1.0, 0.9);                   // tanque
      add(box(0.12, 1.0, 0.12), metalMat, 0, 0.85, 1.55, 0.35);
      add(box(1.2, 0.08, 0.08), darkMat, 0, 1.35, 1.35);
      headlight(0, 1.12, 1.78);
      add(box(0.55, 0.16, 1.0), seatMat, 0, 0.86, -0.3);
      // carrito
      add(box(1.6, 0.15, 1.6), red, 0, 0.6, -1.6);
      add(box(1.4, 0.35, 0.9), seatMat, 0, 0.85, -1.75);                       // banca de pasajeros
      for (const [x, z] of [[-0.75, -0.85], [0.75, -0.85], [-0.75, -2.35], [0.75, -2.35]]) add(box(0.07, 1.9, 0.07), red, x, 1.55, z);
      add(box(1.7, 0.1, 1.7), red, 0, 2.5, -1.6);                              // techo
      add(box(1.72, 0.18, 1.72), lam(0x111111), 0, 2.38, -1.6);
      add(box(0.45, 0.22, 0.02), plateMat, 0, 0.75, -2.42);
      exhausts = [[0.3, 0.5, 0.0]];
      const real = makeWheels([[0, 1.6, 0.45, 0.2], [-0.85, -1.6, 0.42, 0.2], [0.85, -1.6, 0.42, 0.2]], lam(0xbfc4c9));
      wheels = [real[0], ghostWheel(1.6), real[1], real[2]];

    } else if (style === "tanqueta") {
      // ---- Tanqueta de la policía: negra, blindada, con pala adelante ----
      const blk = lam(0x22262a);
      const darkMat = lam(0x111111);
      const stripe = new THREE.MeshLambertMaterial({ map: this._canvasTexture((g, w, h) => {
        g.fillStyle = "#e8741a"; g.fillRect(0, 0, w * 0.55, h);
        g.fillStyle = "#1f8a3c"; g.fillRect(w * 0.55, 0, w * 0.45, h);
        g.fillStyle = "#fff"; g.font = `bold ${h * 0.7}px Arial`; g.textBaseline = "middle";
        g.fillText("POLICÍA", w * 0.05, h * 0.55);
      }, 256, 32) });
      add(box(1.95, 0.3, 4.6), darkMat, 0, 0.55, -0.2);                        // chasis
      add(box(1.95, 0.9, 1.3), blk, 0, 1.1, 1.35);                             // trompa blindada
      add(box(1.4, 0.3, 0.05), new THREE.MeshLambertMaterial({ color: 0x334455, emissive: 0x0a1118 }), 0, 1.4, 2.01);
      for (const s of [-1, 1]) {
        add(box(0.12, 1.1, 3.2), blk, s * 0.95, 1.2, -0.7);                    // costados
        const st = add(box(0.02, 0.2, 2.6), stripe, s * 1.02, 1.25, -0.7);
        if (s < 0) st.rotation.y = Math.PI;
      }
      add(box(1.95, 1.1, 0.15), blk, 0, 1.2, -2.3);
      add(box(2.3, 0.6, 0.3), lam(0x2e2e2e), 0, 0.65, 2.35, -0.3);            // pala
      add(box(2.3, 0.1, 0.32), lam(0xd01e2e), 0, 0.95, 2.3, -0.3);
      headlight(-0.7, 1.2, 2.02); headlight(0.7, 1.2, 2.02);
      add(box(0.6, 0.1, 0.2), new THREE.MeshLambertMaterial({ color: 0x2255ff, emissive: 0x1133aa }), -0.4, 1.8, 1.7);  // sirena
      add(box(0.6, 0.1, 0.2), new THREE.MeshLambertMaterial({ color: 0xff2222, emissive: 0xaa1111 }), 0.4, 1.8, 1.7);
      add(box(0.5, 0.22, 0.02), plateMat, 0, 0.7, -2.39);
      exhausts = [[0.7, 0.6, -2.45]];
      seat(0.7);
      wheels = makeWheels([[-0.98, 1.4, 0.58, 0.4], [0.98, 1.4, 0.58, 0.4], [-0.98, -1.6, 0.58, 0.4], [0.98, -1.6, 0.58, 0.4]], lam(0x777777));

    } else if (style === "buseta") {
      // ---- Buseta escolar blanca (techo abierto sobre el piloto) con letrero ESCOLAR ----
      const white = lam(0xf4f4f4);
      const darkMat = lam(0x1d1d1d);
      const sideMat = new THREE.MeshLambertMaterial({ map: this._canvasTexture((g, w, h) => {
        g.fillStyle = "#f4f4f4"; g.fillRect(0, 0, w, h);
        g.fillStyle = "#2b3a4a";
        for (let i = 0; i < 4; i++) g.fillRect(w * (0.04 + i * 0.24), h * 0.1, w * 0.2, h * 0.42);
        g.fillStyle = "#2e7d32"; g.fillRect(0, h * 0.68, w, h * 0.1);
      }, 256, 64) });
      const signMat = new THREE.MeshLambertMaterial({ map: this._canvasTexture((g, w, h) => {
        g.fillStyle = "#ffd200"; g.fillRect(0, 0, w, h);
        g.fillStyle = "#111"; g.font = `bold ${h * 0.7}px Arial`; g.textAlign = "center"; g.textBaseline = "middle";
        g.fillText("ESCOLAR", w / 2, h / 2 + 2);
      }, 192, 48), emissive: 0x2a2200 });
      add(box(1.75, 0.2, 4.4), darkMat, 0, 0.45, -0.3);
      add(box(1.75, 0.8, 1.0), white, 0, 0.95, 1.55);                          // trompa
      add(box(1.55, 0.6, 0.05), new THREE.MeshLambertMaterial({ color: 0x2b3a4a, emissive: 0x0b1118 }), 0, 1.55, 1.05, -0.4);
      add(box(1.1, 0.28, 0.04), signMat, 0, 0.98, 2.06);                       // letrero adelante
      headlight(-0.62, 0.8, 2.06); headlight(0.62, 0.8, 2.06);
      for (const s of [-1, 1]) {
        const side = add(box(0.08, 1.1, 3.4), sideMat, s * 0.88, 1.1, -0.7);
        if (s < 0) side.rotation.y = Math.PI;
      }
      add(box(1.75, 1.1, 0.12), white, 0, 1.1, -2.45);
      add(box(1.1, 0.28, 0.04), signMat, 0, 1.4, -2.52).rotation.y = Math.PI;  // letrero atrás
      add(box(1.75, 0.1, 2.0), white, 0, 1.7, -1.4);                           // techo de atrás
      add(box(0.5, 0.22, 0.02), plateMat, 0, 0.7, -2.52);
      exhausts = [[0.55, 0.45, -2.6]];
      seat(0.7);
      wheels = makeWheels([[-0.88, 1.4, 0.44, 0.3], [0.88, 1.4, 0.44, 0.3], [-0.88, -1.7, 0.44, 0.3], [0.88, -1.7, 0.44, 0.3]], lam(0xcfd3d8));

    } else if (style === "moto" || style === "motourbana" || style === "motopolicia") {
      // ---- Moto: tanque del color del personaje (o gris urbana / verde neón de la policía) ----
      const bodyMat = lam(style === "motourbana" ? 0x8f9aa6 : style === "motopolicia" ? 0xc6f000 : frameColor);
      const darkMat = lam(0x1d1d1d);
      add(box(0.32, 0.22, 2.6), metalMat, 0, 0.62, 0);                         // chasis
      add(box(0.62, 0.4, 0.9), bodyMat, 0, 1.0, 0.55);                         // tanque
      add(box(0.55, 0.16, 1.3), seatMat, 0, 0.86, -0.45);                      // sillín
      add(box(0.5, 0.35, 0.6), darkMat, 0, 0.6, 0.0);                          // motor
      add(box(0.12, 1.0, 0.12), metalMat, 0, 0.85, 1.25, 0.35);                // horquilla
      add(box(1.3, 0.08, 0.08), darkMat, 0, 1.35, 1.05);                       // manubrio
      for (const s of [-1, 1]) add(box(0.1, 0.1, 0.22), lam(0x333333), s * 0.62, 1.35, 1.0);
      headlight(0, 1.12, 1.48);
      add(box(0.55, 0.3, 0.02), plateMat, 0, 0.95, -1.2);                      // placa
      add(box(0.7, 0.08, 0.7), bodyMat, 0, 0.98, -1.0);                        // guardabarros
      const pipe = new THREE.CylinderGeometry(0.09, 0.11, 1.1, 10); pipe.rotateX(Math.PI / 2);
      add(pipe, metalMat, 0.35, 0.5, -0.7);
      exhausts = [[0.35, 0.5, -1.3]];
      if (style === "motopolicia") {
        // baúl atrás, letrero POLICÍA en el tanque y luces de sirena
        add(box(0.75, 0.5, 0.6), bodyMat, 0, 1.25, -1.35);
        for (const s of [-1, 1]) {
          const t = add(box(0.02, 0.18, 0.7), new THREE.MeshLambertMaterial({ map: this._canvasTexture((g, w, h) => {
            g.fillStyle = "#c6f000"; g.fillRect(0, 0, w, h);
            g.fillStyle = "#123"; g.font = `bold ${h * 0.75}px Arial`; g.textAlign = "center"; g.textBaseline = "middle";
            g.fillText("POLICÍA", w / 2, h / 2 + 1);
          }, 128, 32) }), s * 0.32, 1.05, 0.55);
          if (s < 0) t.rotation.y = Math.PI; else t.rotation.y = 0;
        }
        add(box(0.12, 0.1, 0.12), new THREE.MeshLambertMaterial({ color: 0x2255ff, emissive: 0x1133aa }), -0.25, 1.55, -1.35);
        add(box(0.12, 0.1, 0.12), new THREE.MeshLambertMaterial({ color: 0xff2222, emissive: 0xaa1111 }), 0.25, 1.55, -1.35);
      }
      const real = makeWheels([[0, 1.3, 0.5, 0.2], [0, -1.15, 0.52, 0.24]], lam(style === "motopolicia" ? 0x333333 : 0xbfc4c9));
      // el motor espera 4 "ruedas" (2 delanteras que giran + 2 traseras con chispas)
      wheels = [real[0], ghostWheel(1.3), real[1], ghostWheel(-1.15)];

    } else {
      // ---- Balinera clásica de madera (la original), con número y bandera ----
      const woodMat = new THREE.MeshLambertMaterial({ map: this._woodTexture() });
      const frameMat = lam(frameColor);
      add(box(1.15, 0.22, 4.3), woodMat, 0, 0.55, 0);                         // tabla
      add(box(0.16, 0.3, 4.3), frameMat, -0.64, 0.64, 0);                     // barandas
      add(box(0.16, 0.3, 4.3), frameMat, 0.64, 0.64, 0);
      add(box(2.0, 0.16, 0.18), metalMat, 0, 0.42, 1.95);                     // ejes
      add(box(2.0, 0.16, 0.18), metalMat, 0, 0.42, -1.95);
      add(box(0.12, 1.5, 0.12), frameMat, -0.55, 1.2, 1.9, 0.25);             // arco
      add(box(0.12, 1.5, 0.12), frameMat, 0.55, 1.2, 1.9, 0.25);
      add(box(1.25, 0.12, 0.12), frameMat, 0, 1.9, 2.3);
      add(box(0.6, 0.34, 0.03), plateMat, 0, 0.82, 2.17);                     // número
      // banderita de Colombia en un palito atrás
      add(new THREE.CylinderGeometry(0.03, 0.03, 1.7, 6), lam(0xdddddd), -0.5, 1.5, -2.0);
      const flag = new THREE.Mesh(new THREE.PlaneGeometry(0.75, 0.5), new THREE.MeshLambertMaterial({ map: this._flagTexture(), side: THREE.DoubleSide }));
      flag.position.set(-0.5, 2.1, -2.38); flag.rotation.y = Math.PI / 2;
      group.add(flag);
      seat(0.75);
      wheels = makeWheels([[-0.78, 1.75, 0.42, 0.26], [0.78, 1.75, 0.42, 0.26], [-0.82, -1.75, 0.42, 0.26], [0.82, -1.75, 0.42, 0.26]]);
      this._flagOf = flag;
    }

    // llamas del turbo (se ven solo con el turbo / chontaduro)
    const flames = exhausts.map(([x, y, z]) => {
      const fg = new THREE.Group();
      const outer = new THREE.Mesh(new THREE.ConeGeometry(0.24, 1.1, 10), new THREE.MeshBasicMaterial({ color: 0xff7a00, transparent: true, opacity: 0.9 }));
      const inner = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.7, 8), new THREE.MeshBasicMaterial({ color: 0xfff27a }));
      outer.rotation.x = inner.rotation.x = -Math.PI / 2;
      outer.position.z = -0.55; inner.position.z = -0.35;
      fg.add(outer); fg.add(inner);
      fg.position.set(x, y, z);
      fg.visible = false;
      group.add(fg);
      return fg;
    });
    // chispas del derrape junto a las ruedas traseras
    if (!this._sparkTex) this._sparkTex = this._sparkTexture();
    const sparks = wheels.slice(2, 4).map((w) => {
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: this._sparkTex, color: 0xffffff, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
      sp.position.set(w.position.x, 0.35, w.position.z - 0.3);
      sp.visible = false;
      group.add(sp);
      return sp;
    });

    // bloque de hielo (BON ICE): envuelve el carro cuando está congelado
    const ice = new THREE.Mesh(
      new THREE.BoxGeometry(2.6, 2.9, (style === "transmilenio" || style === "brasilia" || style === "tractomula") ? 6.6 : 5.2),
      new THREE.MeshLambertMaterial({ color: 0xbfefff, emissive: 0x2a5a70, transparent: true, opacity: 0.45, depthWrite: false })
    );
    ice.position.set(0, 1.45, (style === "transmilenio" || style === "brasilia" || style === "tractomula") ? -0.7 : 0);
    ice.visible = false;
    group.add(ice);
    const flag = style === "clasica" || style === "willys" || !style ? this._flagOf : null;
    this._flagOf = null;

    // ---- Conductor: persona 3D sentada manejando, con contextura y ----
    // ---- accesorios propios de cada personaje (ver CHAR_LOOKS en data.js) ----
    const look = lookOf(character);
    const extras = new Set(look.extras || []);
    const shirtMat = lam(look.shirt ? new THREE.Color(look.shirt) : frameColor);
    const pantsMat = lam(look.pants);
    const shoeMat = lam(0x161616);
    const skinMat = lam(look.skin);
    const hairMat = look.hairStyle === "calvo" ? skinMat : lam(look.hair);
    const neckMat = skinMat;

    // Medidas según la contextura
    const B = {
      normal:  { tw: 0.92, td: 0.56, th: 1.05, sx: 0.5,  hw: 0.86, legW: 0.26, belly: 0 },
      flaco:   { tw: 0.74, td: 0.46, th: 1.08, sx: 0.42, hw: 0.82, legW: 0.22, belly: 0 },
      robusto: { tw: 1.08, td: 0.7,  th: 1.05, sx: 0.58, hw: 0.92, legW: 0.3,  belly: 0.36 },
      gordito: { tw: 1.42, td: 0.9,  th: 1.0,  sx: 0.76, hw: 1.02, legW: 0.38, belly: 0.64 },
      nino:    { tw: 0.86, td: 0.52, th: 0.95, sx: 0.47, hw: 0.95, legW: 0.24, belly: 0 },
    }[look.build] || null;
    const M = B || { tw: 0.92, td: 0.56, th: 1.05, sx: 0.5, hw: 0.86, legW: 0.26, belly: 0 };

    const driver = new THREE.Group();     // todo el piloto (se inclina en curvas)
    group.add(driver);

    // torso (pivote en la cadera para poder inclinarlo)
    const torsoPivot = new THREE.Group();
    torsoPivot.position.set(0, 0.95, -0.4);
    driver.add(torsoPivot);
    const torso = new THREE.Mesh(new THREE.BoxGeometry(M.tw, M.th, M.td), shirtMat);
    torso.position.set(0, M.th / 2 + 0.03, 0);
    torsoPivot.add(torso);
    if (M.belly > 0) {
      // barriga redonda que sobresale por delante
      const belly = new THREE.Mesh(new THREE.SphereGeometry(M.belly, 14, 10), shirtMat);
      belly.scale.set(1.45, 1.05, 1);
      belly.position.set(0, 0.42, M.td / 2 - M.belly * 0.35);
      torsoPivot.add(belly);
    }
    // superficie del pecho a la altura y (si hay barriga, por encima de ella)
    const bellyCy = 0.42, bellyCz = M.td / 2 - M.belly * 0.35, bellyRy = M.belly * 1.05;
    const frontAt = (y) => {
      let z = M.td / 2 + 0.01;
      if (M.belly > 0 && Math.abs(y - bellyCy) < bellyRy) {
        z = Math.max(z, bellyCz + M.belly * Math.sqrt(1 - ((y - bellyCy) / bellyRy) ** 2) + 0.01);
      }
      return z;
    };
    const chestFront = frontAt(M.th * 0.68);
    if (extras.has("saco")) {
      // saco abierto: franja de camisa clara al frente + solapas
      const strip = new THREE.Mesh(new THREE.BoxGeometry(M.tw * 0.28, M.th * 0.6, 0.04), lam(0xdfe9f5));
      strip.position.set(0, M.th * 0.68, chestFront);
      torsoPivot.add(strip);
    }
    if (extras.has("corbata")) {
      const tie = new THREE.Mesh(new THREE.BoxGeometry(0.11, M.th * 0.55, 0.05), lam(extras.has("saco") ? 0x8b1a1a : 0x1c1c1c));
      tie.position.set(0, M.th * 0.68, chestFront + 0.02);
      torsoPivot.add(tie);
    }
    if (extras.has("camiseta_seleccion")) {
      // camiseta amarilla de la Selección: el 10 adelante y atrás, escudo y cuello tricolor
      const numTex = (big) => this._canvasTexture((g, w, h) => {
        g.clearRect(0, 0, w, h);
        g.fillStyle = "#003893"; g.strokeStyle = "#ce1126"; g.lineWidth = 4;
        g.font = `bold ${big ? 92 : 80}px Arial`; g.textAlign = "center"; g.textBaseline = "middle";
        g.strokeText("10", w / 2, h / 2 + 4); g.fillText("10", w / 2, h / 2 + 4);
      }, 128, 128);
      const back = new THREE.Mesh(new THREE.PlaneGeometry(M.tw * 0.7, M.th * 0.6), new THREE.MeshLambertMaterial({ transparent: true, map: numTex(true) }));
      back.position.set(0, M.th * 0.55, -(M.td / 2 + 0.03)); back.rotation.y = Math.PI;
      torsoPivot.add(back);
      const front = new THREE.Mesh(new THREE.PlaneGeometry(M.tw * 0.3, M.th * 0.28), new THREE.MeshLambertMaterial({ transparent: true, map: numTex(false) }));
      front.position.set(-M.tw * 0.18, M.th * 0.4, chestFront + 0.03);
      torsoPivot.add(front);
      const crest = new THREE.Mesh(new THREE.PlaneGeometry(M.tw * 0.16, M.th * 0.2), new THREE.MeshLambertMaterial({ map: this._flagTexture() }));
      crest.position.set(M.tw * 0.22, M.th * 0.72, chestFront + 0.03);
      torsoPivot.add(crest);
      const collar = new THREE.Mesh(new THREE.BoxGeometry(M.tw * 0.5, 0.06, 0.05), lam(0xce1126));
      collar.position.set(0, M.th * 0.95, chestFront + 0.02);
      torsoPivot.add(collar);
    }
    if (extras.has("logo_sena")) {
      // logo del SENA bordado en el pecho (blanco sobre azul oscuro)
      const logo = new THREE.Mesh(new THREE.PlaneGeometry(M.tw * 0.42, M.th * 0.36), new THREE.MeshLambertMaterial({
        transparent: true, map: this._canvasTexture((g, w, h) => {
          g.clearRect(0, 0, w, h);
          g.strokeStyle = "#ffffff"; g.fillStyle = "#ffffff"; g.lineWidth = 7; g.lineCap = "round";
          g.beginPath(); g.arc(w / 2, h * 0.16, 8, 0, Math.PI * 2); g.fill();        // cabecita
          g.beginPath(); g.moveTo(w * 0.22, h * 0.62); g.lineTo(w / 2, h * 0.28); g.lineTo(w * 0.78, h * 0.62); g.stroke();
          g.beginPath(); g.moveTo(w * 0.3, h * 0.42); g.lineTo(w * 0.7, h * 0.42); g.stroke();
          g.font = "bold 30px Arial"; g.textAlign = "center"; g.fillText("SENA", w / 2, h * 0.92);
        }, 128, 128),
      }));
      logo.position.set(M.tw * 0.2, M.th * 0.7, chestFront + 0.03);
      torsoPivot.add(logo);
    }
    if (extras.has("tirantes")) {
      const supMat = lam(0x2c3e50);
      for (const sx of [-1, 1]) {
        const s = new THREE.Mesh(new THREE.BoxGeometry(0.08, M.th, 0.04), supMat);
        s.position.set(sx * M.tw * 0.25, M.th / 2, chestFront);
        torsoPivot.add(s);
        const sb = s.clone(); sb.position.z = -(M.td / 2 + 0.01); torsoPivot.add(sb);
      }
    }
    if (extras.has("carriel")) {
      // correa cruzada + bolso de cuero (el carriel paisa)
      const leather = lam(0x7b4a24);
      const strap = new THREE.Mesh(new THREE.BoxGeometry(0.1, M.th * 1.25, 0.04), leather);
      strap.position.set(0, M.th * 0.5, chestFront + 0.01); strap.rotation.z = 0.75;
      torsoPivot.add(strap);
      const bag = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.3, 0.16), leather);
      bag.position.set(M.tw / 2 + 0.08, 0.12, 0.05);
      torsoPivot.add(bag);
    }

    // brazos: pivote en el hombro; la pose de reposo apunta al volante
    const armLen = 0.92;
    const armGeo = new THREE.BoxGeometry(look.build === "gordito" ? 0.3 : 0.22, armLen, look.build === "gordito" ? 0.3 : 0.22);
    const handGeo = new THREE.BoxGeometry(0.22, 0.22, 0.22);
    const makeArm = (side) => {
      const pivot = new THREE.Group();
      pivot.position.set(side * M.sx, M.th - 0.1, 0);
      const arm = new THREE.Mesh(armGeo, shirtMat);
      arm.position.y = -armLen / 2;
      pivot.add(arm);
      const hand = new THREE.Mesh(handGeo, skinMat);
      hand.position.y = -armLen - 0.08;
      pivot.add(hand);
      torsoPivot.add(pivot);
      return pivot;
    };
    const armL = makeArm(-1), armR = makeArm(1);
    // ángulos de reposo: hacia adelante y abajo, cerrando hacia el volante
    const restX = -1.0, restZ = Math.max(0.06, (M.sx - 0.34) * 0.45);
    armL.rotation.set(restX, 0, -restZ);
    armR.rotation.set(restX, 0, restZ);

    // volante
    const wheel = new THREE.Mesh(
      new THREE.TorusGeometry(0.42, 0.08, 8, 20),
      lam(0x1a1a1a)
    );
    wheel.position.set(0, 1.18, 0.55);
    wheel.rotation.x = 1.15;
    group.add(wheel);

    // piernas hacia adelante + zapatos
    const legGeo = new THREE.BoxGeometry(M.legW, M.legW, 1.25);
    const legX = Math.max(0.24, M.tw * 0.28);
    const legL = new THREE.Mesh(legGeo, pantsMat); legL.position.set(-legX, 0.95, 0.35); legL.rotation.x = 0.1; driver.add(legL);
    const legR = new THREE.Mesh(legGeo, pantsMat); legR.position.set(legX, 0.95, 0.35); legR.rotation.x = 0.1; driver.add(legR);
    const shoeGeo = new THREE.BoxGeometry(0.3, 0.26, 0.42);
    const shoeL = new THREE.Mesh(shoeGeo, shoeMat); shoeL.position.set(-legX, 0.82, 1.05); driver.add(shoeL);
    const shoeR = new THREE.Mesh(shoeGeo, shoeMat); shoeR.position.set(legX, 0.82, 1.05); driver.add(shoeR);

    // cabeza (pivote en el cuello para girarla hacia la curva)
    const headPivot = new THREE.Group();
    headPivot.position.set(0, M.th + 0.03, 0);
    torsoPivot.add(headPivot);
    const neck = new THREE.Mesh(new THREE.BoxGeometry(look.build === "gordito" ? 0.5 : 0.3, 0.25, 0.3), neckMat);
    neck.position.set(0, 0.1, 0);
    headPivot.add(neck);
    if (extras.has("alzacuello")) {
      const collar = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.12, 0.04), lam(0xffffff));
      collar.position.set(0, 0.05, 0.17);
      headPivot.add(collar);
    }
    if (extras.has("cadena")) {
      const chain = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.035, 6, 18), lam(0xe0b021));
      chain.rotation.x = Math.PI / 2 - 0.35;
      chain.position.set(0, 0.0, 0.08);
      headPivot.add(chain);
    }

    // la FOTO va solo en la cara frontal (+Z); de lado/atrás, pelo
    const HW = M.hw, HH = 0.92, HD = 0.7;
    const faceMat = new THREE.MeshLambertMaterial({ map: this._headFaceTexture(character) });
    const headMats = [hairMat, hairMat, hairMat, neckMat, faceMat, hairMat]; // +X,-X,+Y,-Y,+Z,-Z
    const head = new THREE.Mesh(new THREE.BoxGeometry(HW, HH, HD), headMats);
    head.position.set(0, 0.22 + HH / 2, 0.02);
    headPivot.add(head);
    const headTop = head.position.y + HH / 2;

    if (look.hairStyle === "largo") {
      // melena que cae por detrás hasta los hombros
      const mane = new THREE.Mesh(new THREE.BoxGeometry(HW + 0.08, HH + 0.35, 0.26), hairMat);
      mane.position.set(0, head.position.y - 0.12, -HD / 2 - 0.08);
      headPivot.add(mane);
    } else if (look.hairStyle === "crespo") {
      // pelo crespo: bolas de pelo encima y atrás
      const curlGeo = new THREE.SphereGeometry(0.24, 8, 6);
      const spots = [[-0.28, 0.05, 0.05], [0, 0.12, 0.08], [0.28, 0.05, 0.05], [-0.22, 0.0, -0.25], [0.22, 0.0, -0.25], [0, 0.08, -0.2]];
      for (const s of spots) {
        const curl = new THREE.Mesh(curlGeo, hairMat);
        curl.position.set(s[0] * HW / 0.86, headTop + s[1] - 0.05, s[2]);
        headPivot.add(curl);
      }
    }

    // sombreros y gorros
    if (extras.has("sombrero_vueltiao")) {
      // sombrero vueltiao: ala ancha + copa, blanco con franjas negras
      const tex = this._canvasTexture((g, w, h) => {
        g.fillStyle = "#f4efe0"; g.fillRect(0, 0, w, h);
        g.fillStyle = "#1a1a1a";
        for (let y = 10; y < h; y += 42) g.fillRect(0, y, w, 12);
        for (let x = 0; x < w; x += 16) for (let y = 30; y < h; y += 42) g.fillRect(x, y, 8, 6);
      }, 128, 128);
      const hatMat = new THREE.MeshLambertMaterial({ map: tex });
      const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 0.95, 0.06, 24), hatMat);
      brim.position.set(0, headTop - 0.06, 0.02);
      headPivot.add(brim);
      const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.48, 0.42, 20), hatMat);
      crown.position.set(0, headTop + 0.15, 0.02);
      headPivot.add(crown);
    }
    if (extras.has("sombrero_vaquero")) {
      // sombrero vaquero: ala ancha levantada a los lados + copa con hendidura
      const hatMat = lam(0xe9e1d2);
      const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.88, 0.88, 0.05, 24), hatMat);
      brim.scale.set(1.0, 1, 0.82);
      brim.position.set(0, headTop - 0.04, 0.02);
      headPivot.add(brim);
      for (const s of [-1, 1]) {
        const lip = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.05, 1.1), hatMat);
        lip.position.set(s * 0.78, headTop + 0.06, 0.02); lip.rotation.z = s * 0.6;
        headPivot.add(lip);
      }
      const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.46, 0.5, 20), hatMat);
      crown.position.set(0, headTop + 0.2, 0.02);
      headPivot.add(crown);
      const dent = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.6), lam(0xcfc5b2));
      dent.position.set(0, headTop + 0.44, 0.02);
      headPivot.add(dent);
      const band = new THREE.Mesh(new THREE.CylinderGeometry(0.465, 0.47, 0.08, 20), lam(0x9a9a9a));
      band.position.set(0, headTop + 0.0, 0.02);
      headPivot.add(band);
    }
    if (extras.has("gorro_colombia")) {
      // gorro de bufón tricolor (amarillo, azul y rojo) con pompones
      const cols = [0xfcd116, 0x003893, 0xce1126];
      const band = new THREE.Mesh(new THREE.CylinderGeometry(HW * 0.62, HW * 0.62, 0.18, 16), lam(0xfcd116));
      band.position.set(0, headTop + 0.02, 0);
      headPivot.add(band);
      cols.forEach((c, i) => {
        const a = (i - 1) * 0.85;
        const cone = new THREE.Mesh(new THREE.ConeGeometry(0.2, 0.75, 10), lam(c));
        cone.position.set(Math.sin(a) * 0.36, headTop + 0.38, 0);
        cone.rotation.z = -a * 0.9;
        headPivot.add(cone);
        const pom = new THREE.Mesh(new THREE.SphereGeometry(0.09, 8, 6), lam(0xffffff));
        pom.position.set(Math.sin(a) * 0.36 + Math.sin(a * 0.9) * 0.36, headTop + 0.38 + Math.cos(a * 0.9) * 0.37, 0);
        headPivot.add(pom);
      });
    }
    if (extras.has("gorra_policia")) {
      // gorra verde oliva de policía con visera negra y escudo
      const capMat = lam(0x3d4a2a);
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(HW * 0.58, HW * 0.6, 0.26, 16), capMat);
      cap.position.set(0, headTop + 0.1, 0);
      headPivot.add(cap);
      const visor = new THREE.Mesh(new THREE.BoxGeometry(HW * 0.9, 0.05, 0.38), lam(0x111111));
      visor.position.set(0, headTop - 0.01, HD / 2 + 0.12);
      headPivot.add(visor);
      const badge = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.14, 0.03), lam(0xe0b021));
      badge.position.set(0, headTop + 0.12, HW * 0.58);
      headPivot.add(badge);
    }
    if (extras.has("corona")) {
      // coronita dorada de "El Nuevo Rey"
      const gold = new THREE.MeshLambertMaterial({ color: 0xffc928, emissive: 0x3a2a00 });
      const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.34, 0.14, 16, 1, true), gold);
      ring.material.side = THREE.DoubleSide;
      ring.position.set(0, headTop + 0.26, 0);
      headPivot.add(ring);
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2;
        const spike = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.2, 6), gold);
        spike.position.set(Math.cos(a) * 0.32, headTop + 0.42, Math.sin(a) * 0.32);
        headPivot.add(spike);
      }
    }

    // el niño es más pequeño (se escala desde el asiento)
    if (look.build === "nino") {
      driver.scale.setScalar(0.8);
      driver.position.set(0, 0.2, -0.08);
    }
    if (style === "mula") driver.position.y += 1.0;          // va montado encima de la mula

    const anim = {
      driver, torso: torsoPivot, head: headPivot, armL, armR, flames, flag, ice, sparks, prop, legs,
      restX, restZ, seed: Math.random() * Math.PI * 2,
      // valores suavizados
      hy: 0, hx: 0, tz: 0, tx: 0, lx: restX, lz: -restZ, rx: restX, rz: restZ, bob: 0,
    };
    return { group, wheels, head: headPivot, anim };
  }

  // Textura de la cara que rellena la cara frontal de la cabeza
  _headFaceTexture(character) {
    const c = document.createElement("canvas");
    c.width = c.height = 256;
    const g = c.getContext("2d");
    g.fillStyle = "#caa079"; g.fillRect(0, 0, 256, 256);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = this.maxAniso;
    const img = new Image();
    img.onload = () => {
      // "cover": rellena 256x256 centrando la cara
      const s = Math.max(256 / img.width, 256 / img.height);
      const dw = img.width * s, dh = img.height * s;
      g.drawImage(img, (256 - dw) / 2, (256 - dh) / 2, dw, dh);
      tex.needsUpdate = true;
    };
    img.src = character.photo;
    return tex;
  }

  // ---------------- Texturas procedurales ----------------
  _canvasTexture(draw, w = 256, h = 256) {
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    draw(c.getContext("2d"), w, h);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }

  _grassTexture() {
    const t = this._canvasTexture((g, w, h) => {
      const gc = this.world.theme.grass;
      const base = g.createLinearGradient(0, 0, w, h);
      base.addColorStop(0, gc[0]); base.addColorStop(1, gc[1]);
      g.fillStyle = base; g.fillRect(0, 0, w, h);
      // matas de pasto en varios tonos
      const shades = ["#2f8a2f", "#37902f", "#4bb04b", "#58bf58", "#2a7f2a"];
      for (let i = 0; i < 2600; i++) {
        g.strokeStyle = shades[(Math.random() * shades.length) | 0];
        g.lineWidth = 1;
        const x = Math.random() * w, y = Math.random() * h;
        g.beginPath(); g.moveTo(x, y); g.lineTo(x + (Math.random() - 0.5) * 3, y - 3 - Math.random() * 3); g.stroke();
      }
    }, 256, 256);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(160, 160);
    t.anisotropy = this.maxAniso;
    return t;
  }

  // Placa con el número del corredor
  _plateTexture(num, color) {
    return this._canvasTexture((g, w, h) => {
      g.fillStyle = "#ffffff"; g.fillRect(0, 0, w, h);
      g.strokeStyle = color || "#222"; g.lineWidth = 14; g.strokeRect(7, 7, w - 14, h - 14);
      g.fillStyle = "#111"; g.font = "bold 92px Arial, sans-serif";
      g.textAlign = "center"; g.textBaseline = "middle";
      g.fillText(String(num), w / 2, h / 2 + 4);
    }, 192, 112);
  }

  // Bandera de Colombia (amarillo el doble de ancho que azul y rojo)
  _flagTexture() {
    return this._canvasTexture((g, w, h) => {
      g.fillStyle = "#fcd116"; g.fillRect(0, 0, w, h / 2);
      g.fillStyle = "#003893"; g.fillRect(0, h / 2, w, h / 4);
      g.fillStyle = "#ce1126"; g.fillRect(0, h * 3 / 4, w, h / 4);
    }, 96, 64);
  }

  // Franjas y rombos pintados de la chiva
  _chivaTexture(color) {
    return this._canvasTexture((g, w, h) => {
      const bands = [color || "#e84393", "#fcd116", "#1d4ed8", "#ce1126", "#27ae60", color || "#e84393"];
      const bh = h / bands.length;
      bands.forEach((c, i) => { g.fillStyle = c; g.fillRect(0, i * bh, w, bh); });
      g.fillStyle = "#ffffff";
      for (let x = 0; x < w; x += 32) {
        const y = bh * 2.5;
        g.beginPath(); g.moveTo(x + 16, y - 12); g.lineTo(x + 28, y); g.lineTo(x + 16, y + 12); g.lineTo(x + 4, y); g.fill();
      }
      g.fillStyle = "rgba(0,0,0,0.35)";
      for (let i = 1; i < bands.length; i++) g.fillRect(0, i * bh - 2, w, 4);
    }, 256, 128);
  }

  // Costado del TransMilenio: rojo, franja de ventanas y letrero
  _transmilenioTexture() {
    return this._canvasTexture((g, w, h) => {
      g.fillStyle = "#d71920"; g.fillRect(0, 0, w, h);
      g.fillStyle = "#1f2b38";
      for (let x = 8; x < w - 8; x += 40) g.fillRect(x, 10, 32, 50);
      g.fillStyle = "#ffffff"; g.fillRect(0, 70, w, 8);
      g.font = "bold 26px Arial, sans-serif"; g.textBaseline = "middle";
      g.fillText("TransMilenio", 14, 100);
    }, 256, 128);
  }

  // Parrilla vertical del Willys
  _grilleTexture() {
    return this._canvasTexture((g, w, h) => {
      g.fillStyle = "#2b2b2b"; g.fillRect(0, 0, w, h);
      g.fillStyle = "#0b0b0b";
      for (let i = 0; i < 7; i++) g.fillRect(14 + i * 34, 14, 16, h - 28);
    }, 256, 128);
  }

  _woodTexture() {
    return this._canvasTexture((g, w, h) => {
      g.fillStyle = "#8a5a2b"; g.fillRect(0, 0, w, h);
      for (let i = 0; i < 40; i++) {
        g.strokeStyle = `rgba(90,55,25,${0.2 + Math.random() * 0.3})`;
        g.lineWidth = 1 + Math.random() * 2;
        g.beginPath();
        const y = Math.random() * h;
        g.moveTo(0, y);
        g.bezierCurveTo(w * 0.3, y + 8, w * 0.6, y - 8, w, y + 4);
        g.stroke();
      }
    }, 128, 128);
  }

  _foliageTexture() {
    return this._canvasTexture((g, w, h) => {
      g.fillStyle = "#2f8f36"; g.fillRect(0, 0, w, h);
      for (let i = 0; i < 400; i++) {
        const greens = ["#267a2d", "#3aa33f", "#1f6b26", "#45b84a"];
        g.fillStyle = greens[(Math.random() * greens.length) | 0];
        const r = 3 + Math.random() * 7;
        g.beginPath();
        g.arc(Math.random() * w, Math.random() * h, r, 0, Math.PI * 2);
        g.fill();
      }
    }, 128, 128);
  }

  _roadTexture() {
    return this._canvasTexture((g, w, h) => {
      g.fillStyle = "#828282"; g.fillRect(0, 0, w, h);
      for (let i = 0; i < 1200; i++) {
        const v = 118 + Math.floor(Math.random() * 28);
        g.fillStyle = `rgb(${v},${v},${v})`;
        g.fillRect(Math.random() * w, Math.random() * h, 2, 2);
      }
      // líneas blancas de borde
      g.fillStyle = "#efefef";
      g.fillRect(5, 0, 5, h); g.fillRect(w - 10, 0, 5, h);
      // línea central blanca discontinua (como raceway)
      g.fillStyle = "#f4f4f4";
      g.fillRect(w / 2 - 3, 0, 6, h * 0.42);
    });
  }

  _rumbleTexture() {
    return this._canvasTexture((g, w, h) => {
      for (let i = 0; i < 8; i++) {
        g.fillStyle = i % 2 ? "#d63031" : "#f3f3f3";
        g.fillRect((i * w) / 8, 0, w / 8, h);
      }
    }, 128, 16);
  }

  // Textura de ladrillo cálido para el interior de los túneles (estilo MK64)
  _brickTexture() {
    return this._canvasTexture((g, w, h) => {
      g.fillStyle = "#a9823f"; g.fillRect(0, 0, w, h);      // mortero tostado
      const rows = 8, bh = h / rows;
      const bricks = ["#c79a4e", "#bd8f45", "#cfa659", "#b5863d", "#c89b50"];
      for (let r = 0; r < rows; r++) {
        const off = (r % 2) * (w / 14);                      // traba de hiladas
        for (let x = -w / 14; x < w; x += w / 7) {
          g.fillStyle = bricks[(Math.random() * bricks.length) | 0];
          g.fillRect(x + off + 1.5, r * bh + 1.5, w / 7 - 3, bh - 3);
        }
      }
      // sombreado inferior para dar profundidad
      const sh = g.createLinearGradient(0, 0, 0, h);
      sh.addColorStop(0, "rgba(0,0,0,0.28)");
      sh.addColorStop(0.5, "rgba(0,0,0,0)");
      sh.addColorStop(1, "rgba(0,0,0,0.22)");
      g.fillStyle = sh; g.fillRect(0, 0, w, h);
    }, 256, 256);
  }

  _wallTexture() {
    return this._canvasTexture((g, w, h) => {
      const wc = this.world.theme.wall;
      for (let i = 0; i < 6; i++) {
        g.fillStyle = i % 2 ? wc[0] : wc[1];
        g.fillRect((i * w) / 6, 0, w / 6, h);
      }
    }, 96, 48);
  }

  _checkerTexture() {
    return this._canvasTexture((g, w, h) => {
      const n = 6;
      for (let y = 0; y < 2; y++)
        for (let x = 0; x < n; x++) {
          g.fillStyle = (x + y) % 2 ? "#111" : "#f5f5f5";
          g.fillRect((x * w) / n, (y * h) / 2, w / n, h / 2);
        }
    }, 128, 64);
  }

  _faceTexture(character) {
    const c = document.createElement("canvas");
    c.width = c.height = 256;
    const g = c.getContext("2d");
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const img = new Image();
    img.onload = () => {
      g.clearRect(0, 0, 256, 256);
      g.save();
      g.beginPath(); g.arc(128, 128, 118, 0, Math.PI * 2); g.closePath(); g.clip();
      g.drawImage(img, 8, 8, 240, 240);
      g.restore();
      g.lineWidth = 12; g.strokeStyle = character.color || "#fff";
      g.beginPath(); g.arc(128, 128, 118, 0, Math.PI * 2); g.stroke();
      g.lineWidth = 5; g.strokeStyle = "#ffffff";
      g.beginPath(); g.arc(128, 128, 118, 0, Math.PI * 2); g.stroke();
      tex.needsUpdate = true;
    };
    img.src = character.photo;
    return tex;
  }

  _kartSpriteTexture(character) {
    const c = document.createElement("canvas");
    c.width = c.height = 256;
    const g = c.getContext("2d");
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const draw = (img) => {
      g.clearRect(0, 0, 256, 256);
      // ruedas
      g.fillStyle = "#111";
      g.fillRect(40, 150, 36, 70);
      g.fillRect(180, 150, 36, 70);
      // cuerpo
      g.fillStyle = character.color || "#d63031";
      g.beginPath(); g.roundRect(58, 120, 140, 95, 22); g.fill();
      g.lineWidth = 4; g.strokeStyle = "#000"; g.stroke();
      // cara
      g.save();
      g.beginPath(); g.arc(128, 95, 72, 0, Math.PI * 2); g.closePath(); g.clip();
      if (img) g.drawImage(img, 56, 23, 144, 144);
      else { g.fillStyle = "#eee"; g.fillRect(56, 23, 144, 144); }
      g.restore();
      g.lineWidth = 8; g.strokeStyle = character.color || "#fff";
      g.beginPath(); g.arc(128, 95, 72, 0, Math.PI * 2); g.stroke();
      g.lineWidth = 3; g.strokeStyle = "#fff";
      g.beginPath(); g.arc(128, 95, 72, 0, Math.PI * 2); g.stroke();
      tex.needsUpdate = true;
    };
    draw(null);
    const img = new Image();
    img.onload = () => draw(img);
    img.src = character.photo;
    return tex;
  }

  // ---------------- Cajas mágicas (Aguardiente Amarillo) ----------------
  _buildItemBoxes() {
    // Textura de la caja (imagen con fondo recortado) en un billboard flotante
    const tex = new THREE.TextureLoader().load("assets/ui/caja.png");
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = this.maxAniso;
    this.itemTex = tex;

    // Texturas de los poderes (iconos estilo Mario Kart con fondo recortado)
    const loader = new THREE.TextureLoader();
    this.powerTex = {};
    ["verde", "rojo", "azul", "fuego", "arepa", "platano", "turbo", "estrella", "rayo", "blooper", "bolsa", "bonice", "bota", "monedas", "didi", "chirrete"].forEach((id) => {
      const t = loader.load(`assets/ui/powers/${id}.png?v=16`);
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = this.maxAniso;
      this.powerTex[id] = t;
    });
    // Textura de llama para la bola de fuego (gradiente radial, additivo)
    this.fireTex = this._fireTexture();
    // Hipopótamo de Didi "montado" sobre el kart (como una bala)
    this.didiRideTex = loader.load("assets/ui/didi_ride.png?v=1");
    this.didiRideTex.colorSpace = THREE.SRGBColorSpace;
    this.chirreteRideTex = loader.load("assets/ui/chirrete_ride.png?v=1");
    this.chirreteRideTex.colorSpace = THREE.SRGBColorSpace;

    this.items = [];
    // Filas de 3 cajas en varios tramos de la pista (como en Mario Kart)
    // una fila cada ~480 unidades de pista (mínimo 6 filas)
    const nRows = Math.max(6, Math.round(TRACK_LENGTH / 480));
    const spots = Array.from({ length: nRows }, (_, i) => 0.12 + i / nRows);
    this._itemSpots = spots;
    const lanes = [-10, 0, 10];
    for (const u of spots) {
      for (const lat of lanes) {
        const mat = new THREE.SpriteMaterial({
          map: tex, transparent: true, depthWrite: false,
        });
        const sprite = new THREE.Sprite(mat);
        sprite.scale.set(3.0, 5.8, 1); // proporción alta de la cajita
        const f = trackFrame(u);
        sprite.position.set(f.pos.x + f.normal.x * lat, f.pos.y + 3.4, f.pos.z + f.normal.z * lat);
        this.scene.add(sprite);
        this.items.push({ sprite, u, lateral: lat, active: true, respawn: 0, bob: Math.random() * Math.PI * 2 });
      }
    }
  }

  // ---------------- MONEDAS DE 500 ----------------
  // Monedas pequeñas regadas por la pista. Cada una suma un poquito de
  // velocidad máxima (COIN_BONUS por moneda, hasta COIN_MAX). Al recibir un
  // golpe se pierden algunas, que saltan al piso y cualquiera las puede recoger.
  _buildCoins() {
    const tex = new THREE.TextureLoader().load("assets/ui/moneda500.png?v=1");
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = this.maxAniso;
    const faceMat = new THREE.MeshLambertMaterial({ map: tex, emissive: 0x2a2208 });
    const edgeMat = new THREE.MeshLambertMaterial({ color: 0xb9b2a0, emissive: 0x1e1c16 });
    const geo = new THREE.CylinderGeometry(COIN_R, COIN_R, 0.12, 24);
    geo.rotateX(Math.PI / 2);                  // la cara mira hacia adelante (eje Z)
    this._coinGeo = geo;
    this._coinMats = [edgeMat, faceMat, faceMat];

    this.coins = [];
    this.looseCoins = [];
    // filas de monedas entre las cajas de poderes (que están en 0.12, 0.28, …)
    // una fila de monedas a mitad de camino entre cada fila de cajas
    const lats = [-8, 7, 0, -10, 9, -3, 5, -6, 10, -1];
    const spots = this._itemSpots || [0.12, 0.28, 0.44, 0.60, 0.76, 0.92];
    const gap = 1 / spots.length;
    const rows = spots.map((u, i) => ({ u: (u + gap / 2) % 1, lat: lats[i % lats.length] }));
    const stepU = 3.2 / TRACK_LENGTH;           // ~3 unidades entre monedas
    const safe = ROAD_HALF - 3;
    for (const row of rows) {
      for (let i = 0; i < 5; i++) {
        const lat = Math.max(-safe, Math.min(safe, row.lat));
        this._addCoin((row.u + i * stepU) % 1, lat);
      }
    }
    // algunas sueltas en zigzag, para tentar a salirse de la trazada
    const loose = Math.max(8, Math.round(TRACK_LENGTH / 280));
    for (let i = 0; i < loose; i++) {
      const u = 0.1 + i * (0.84 / loose);
      const lat = (i % 2 ? 1 : -1) * Math.min(safe, 12);
      this._addCoin(u % 1, lat);
    }
  }

  _addCoin(u, lateral) {
    const mesh = new THREE.Mesh(this._coinGeo, this._coinMats);
    const f = trackFrame(u);
    const x = f.pos.x + f.normal.x * lateral, z = f.pos.z + f.normal.z * lateral;
    mesh.position.set(x, f.pos.y + 1.25, z);
    mesh.rotation.y = Math.random() * Math.PI;
    this.scene.add(mesh);
    this.coins.push({ mesh, x, z, baseY: f.pos.y + 1.25, active: true, respawn: 0, bob: Math.random() * 6 });
  }

  _coinsOf(r) { return r.coins || 0; }

  // Suma (o resta) monedas a un corredor, con tope
  _addCoins(r, n) {
    r.coins = Math.max(0, Math.min(COIN_MAX, (r.coins || 0) + n));
    if (r.isPlayer) this._updateCoinHUD(r);
  }

  _updateCoinHUD(P) {
    const el = P.hud && P.hud.coins;
    if (!el) return;
    const c = P.coins || 0;
    el.num.textContent = c;
    el.box.classList.toggle("full", c >= COIN_MAX);
    el.box.classList.remove("pop"); void el.box.offsetWidth; el.box.classList.add("pop");
  }

  // Al recibir un golpe: pierde monedas, que saltan al piso alrededor
  _loseCoins(r, n) {
    const have = r.coins || 0;
    const lost = Math.min(have, n);
    if (!lost) return;
    this._addCoins(r, -lost);
    const g = r.kart.group.position;
    for (let i = 0; i < lost; i++) {
      const mesh = new THREE.Mesh(this._coinGeo, this._coinMats);
      mesh.position.set(g.x, g.y + 1.5, g.z);
      this.scene.add(mesh);
      const a = Math.random() * Math.PI * 2, sp = 5 + Math.random() * 4;
      this.looseCoins.push({
        mesh, vx: Math.cos(a) * sp, vy: 9 + Math.random() * 4, vz: Math.sin(a) * sp,
        groundY: g.y + 0.9, t: 0, owner: r,
      });
    }
  }

  _updateCoins(dt) {
    this._spinCoins(dt);
    // monedas fijas: recoger y reaparecer
    for (const c of this.coins) {
      if (!c.active) {
        c.respawn -= dt;
        if (c.respawn <= 0) { c.active = true; c.mesh.visible = true; }
        continue;
      }
      for (const r of this.racers) {
        if (!r.xz || r.finished || (r.coins || 0) >= COIN_MAX) continue;
        const dx = c.x - r.xz.x, dz = c.z - r.xz.z;
        if (dx * dx + dz * dz < COIN_PICK_R2) {
          c.active = false; c.mesh.visible = false; c.respawn = 10;
          this._addCoins(r, 1);
          if (r.isPlayer && window.playCoin) window.playCoin();
          break;
        }
      }
    }
    // monedas sueltas (las que se le cayeron a alguien)
    for (let i = this.looseCoins.length - 1; i >= 0; i--) {
      const L = this.looseCoins[i];
      L.t += dt;
      const m = L.mesh.position;
      if (m.y > L.groundY || L.vy > 0) {
        L.vy -= 30 * dt;
        m.x += L.vx * dt; m.y += L.vy * dt; m.z += L.vz * dt;
        if (m.y <= L.groundY) { m.y = L.groundY; L.vy = 0; L.vx = 0; L.vz = 0; }
      }
      L.mesh.rotation.y += dt * 8;
      let gone = L.t > 7;
      // se pueden recoger tras un instante (el dueño también, si vuelve por ellas)
      if (!gone && L.t > 0.7) {
        for (const r of this.racers) {
          if (!r.xz || r.finished || (r.coins || 0) >= COIN_MAX) continue;
          if (r === L.owner && L.t < 1.5) continue;
          const dx = m.x - r.xz.x, dz = m.z - r.xz.z;
          if (dx * dx + dz * dz < COIN_PICK_R2) {
            this._addCoins(r, 1);
            if (r.isPlayer && window.playCoin) window.playCoin();
            gone = true;
            break;
          }
        }
      }
      if (L.t > 5.5) L.mesh.visible = Math.floor(L.t * 10) % 2 === 0;   // parpadea antes de irse
      if (gone) { this.scene.remove(L.mesh); this.looseCoins.splice(i, 1); }
    }
  }

  // giro y flote de las monedas (también lo usa el invitado online)
  _spinCoins(dt) {
    if (!this.coins) return;
    for (const c of this.coins) {
      if (!c.active) continue;
      c.bob += dt * 2.5;
      c.mesh.rotation.y += dt * 3;
      c.mesh.position.y = c.baseY + Math.sin(c.bob) * 0.18;
    }
  }

  _fireTexture() {
    const t = this._canvasTexture((g, w, h) => {
      g.clearRect(0, 0, w, h);
      const cx = w / 2, cy = h / 2;
      const grad = g.createRadialGradient(cx, cy, 2, cx, cy, w / 2);
      grad.addColorStop(0, "rgba(255,255,220,1)");
      grad.addColorStop(0.3, "rgba(255,210,70,0.95)");
      grad.addColorStop(0.6, "rgba(255,110,20,0.85)");
      grad.addColorStop(1, "rgba(200,30,0,0)");
      g.fillStyle = grad;
      g.beginPath(); g.arc(cx, cy, w / 2, 0, Math.PI * 2); g.fill();
    }, 128, 128);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }

  _updateItems(dt) {
    for (const it of this.items) {
      // respawn tras recogerla
      if (!it.active) {
        it.respawn -= dt;
        if (it.respawn <= 0) { it.active = true; it.sprite.visible = true; }
        else { it.sprite.visible = false; continue; }
      }
      // posición sobre la pista + bob flotante
      it.bob += dt * 3;
      const f = trackFrame(it.u);
      const x = f.pos.x + f.normal.x * it.lateral;
      const z = f.pos.z + f.normal.z * it.lateral;
      it.sprite.position.set(x, f.pos.y + 3.4 + Math.sin(it.bob) * 0.4, z);
      it.sprite.material.rotation = Math.sin(it.bob * 0.5) * 0.25;

      // ¿la toca algún corredor que no lleve poder? (jugadores y rivales)
      for (const r of this.racers) {
        if (r.heldPower || !r.xz) continue;
        const dx = x - r.xz.x, dz = z - r.xz.z;
        if (dx * dx + dz * dz < 16) { // radio ~4
          it.active = false; it.respawn = 4.5; it.sprite.visible = false;
          if (r.isPlayer) this._givePower(r);
          else this._giveRivalPower(r);
          break;
        }
      }
    }
  }

  // Elige un poder al azar y lo pone en la mano del jugador
  // Puesto relativo: 0 = va de primero, 1 = va de último
  _rankFrac(r) {
    const n = this.racers.length;
    if (n < 2) return 0;
    const mine = this._rankOf(r);
    let ahead = 0;
    for (const o of this.racers) if (o !== r && this._rankOf(o) > mine) ahead++;
    return ahead / (n - 1);
  }

  // Bolsa de poderes según el puesto (como en los karts de verdad): adelante
  // salen defensas y monedas; atrás, velocidad y ataques para remontar.
  _powerPoolFor(r) {
    const f = this._rankFrac(r);
    if (f <= 0.001) return ["platano", "platano", "platano", "verde", "verde", "monedas", "monedas", "monedas", "bonice"];   // 1ro
    if (f < 0.35) return ["platano", "platano", "verde", "verde", "rojo", "monedas", "monedas", "bonice", "blooper"];
    if (f < 0.65) return ["rojo", "rojo", "verde", "fuego", "turbo", "bonice", "blooper", "chirrete", "bota", "monedas"];
    if (f < 0.9)  return ["turbo", "turbo", "rojo", "fuego", "azul", "bota", "bota", "estrella", "bolsa", "chirrete", "didi", "rayo"];
    return ["turbo", "turbo", "estrella", "estrella", "didi", "didi", "didi", "bota", "bota", "rayo", "bolsa", "chirrete"];  // último
  }

  _givePower(P) {
    const pool = this._powerPoolFor(P);
    const id = pool[(Math.random() * pool.length) | 0];
    const p = POWERS.find((x) => x.id === id) || POWERS[0];
    P.heldPower = p;
    this._updateItemHUD(P);
    this._announcePower(p);
    if (window.playItem) window.playItem();
  }

  // Da un poder a un rival (pool ofensivo) y programa cuándo lo usará
  _giveRivalPower(r) {
    // pool muy ofensivo: abundan los caparazones teledirigidos (rojo/azul)
    // para castigar a quien va de primero
    const pool = this._powerPoolFor(r);
    const id = pool[(Math.random() * pool.length) | 0];
    r.heldPower = POWERS.find((p) => p.id === id);
    const ud = this.difficulty.useDelay;
    r.useTimer = ud[0] + Math.random() * ud[1];   // en 150cc lo usan rapidísimo
  }

  // Un rival usa su poder
  _rivalUseItem(r) {
    const p = r.heldPower;
    r.heldPower = null;
    const prog = r.progress ?? (r.laps + r.u);
    switch (p.id) {
      case "turbo":   r.boost = Math.max(r.boost || 0, 1.8); break;
      case "platano": this._dropBananaAt(r.u - 5 / TRACK_LENGTH, r.lateral, r); break;
      case "blooper": this._castBlooper(r); break;
      case "verde":   this._launchShellFrom("verde", r, null); break;
      case "fuego":   this._launchShellFrom("fuego", r, null); break;
      case "rojo":    this._launchShellFrom("rojo", r, this._pickTargetAhead(prog, r)); break;
      case "azul":    this._launchShellFrom("azul", r, this._pickLeader(r)); break;
      case "bota":    this._launchShellFrom("bota", r, this._pickLeader(r)); break;
      case "bonice":  this._launchShellFrom("bonice", r, this._pickTargetAhead(prog, r)); break;
      case "estrella": r.star = 6.0; r.boost = Math.max(r.boost || 0, 6.0); break;
      case "bolsa":   r.star = 5.0; r.boost = Math.max(r.boost || 0, 5.0); this._addCoins(r, -BOLSA_COST); break;
      case "monedas": this._addCoins(r, 3); break;
      case "rayo":    this._castLightning(r); break;
      case "didi":    this._startDidi(r); break;
      case "chirrete": this._startGhost(r); break;
    }
  }

  // Estadísticas del corredor (contextura + carro), ver statsOf en data.js
  _stats(r) { return r.stats || (r.stats = statsOf(r.character)); }

  // Foto grande del chirrete en el centro de la pantalla
  _chirretePop(text) {
    this._netEmit({ k: "chir", t: text });
    const el = document.getElementById("chirrete-pop");
    if (!el) return;
    el.querySelector("span").textContent = text;
    el.classList.remove("show"); void el.offsetWidth; el.classList.add("show");
  }

  // "Pipipipi" de Don Ramón cuando le pegan a alguien con un poder (si hay un
  // humano metido, y sin repetirse a cada rato)
  _ouch(victim, owner) {
    if (!(victim && victim.isPlayer) && !(owner && owner.isPlayer)) return;
    const now = this.raceTime || 0;
    if (now - (this._lastOuch ?? -9) < 1.5) return;
    this._lastOuch = now;
    if (window.playDonRamon) window.playDonRamon();
    this._netEmit({ k: "sfx", s: "playDonRamon" });
  }

  // ¿no le entra nada? (estrella, bolsa, hipopótamo o fantasma)
  _invincible(r) {
    return (r.star > 0) || (r.didi > 0) || (r.ghost > 0);
  }

  // HIPOPÓTAMO DIDI (como una bala): piloto automático a toda, por el centro
  // de la pista, adelantando puestos y tumbando a los que toque.
  _startDidi(r) {
    r.didi = DIDI_TIME;
    r.boost = Math.max(r.boost || 0, DIDI_TIME);
    r.spin = 0; r.playerSpin = 0; r.slow = 0;
    if (r.drift) r.drift = null;
    if (r.isPlayer) {
      this._announce("🦛 ¡HIPOPÓTAMO DIDI!", "#ff7a1a");
      if (window.playStar) window.playStar();
    }
  }

  // EL CHIRRETE (como un fantasma): te vuelves transparente e intocable y le
  // robas el poder a otro (mejor al que va adelante). Si nadie tiene poder,
  // le roba monedas.
  _startGhost(r) {
    r.ghost = GHOST_TIME;
    const mine = this._rankOf(r);
    const withItem = this.racers.filter((o) => o !== r && o.heldPower && !o.finished);
    let victim = null;
    if (withItem.length) {
      const ahead = withItem.filter((o) => this._rankOf(o) > mine);
      const list = ahead.length ? ahead : withItem;
      victim = list[(Math.random() * list.length) | 0];
      const loot = victim.heldPower;
      victim.heldPower = null;
      if (victim.isPlayer) {
        this._updateItemHUD(victim);
        if (!r.isPlayer) this._chirretePop(`¡TE ROBÓ ${loot.name}!`);
      }
      r.heldPower = loot;
      if (r.isPlayer) this._updateItemHUD(r);
      else { const ud = this.difficulty.useDelay; r.useTimer = ud[0] + Math.random() * ud[1]; }
      if (r.isPlayer) this._chirretePop(`¡ROBASTE ${loot.name}!`);
    } else {
      // nadie tiene poder: le roba monedas al que más tenga
      const rich = this.racers.filter((o) => o !== r && (o.coins || 0) > 0)
        .sort((a, b) => (b.coins || 0) - (a.coins || 0))[0];
      if (rich) {
        const n = Math.min(3, rich.coins || 0);
        this._addCoins(rich, -n);
        this._addCoins(r, n);
        if (r.isPlayer || rich.isPlayer) this._chirretePop(`¡${r.isPlayer ? "ROBASTE" : "TE ROBÓ"} ${n} MONEDAS!`);
      } else if (r.isPlayer) this._chirretePop("¡EL CHIRRETE!");
    }
    if (window.playPowerUse && (r.isPlayer || (victim && victim.isPlayer))) window.playPowerUse();
  }

  _announcePower(p) {
    this._announce(`${p.emoji} ${p.name}`, p.color);
  }

  // Aviso genérico en pantalla (reutiliza el cartel de poderes)
  _announce(text, color) {
    this._netEmit({ k: "ann", t: text, c: color });   // que los invitados lo vean igual
    const el = document.getElementById("powerup-announce");
    if (!el) return;
    el.textContent = text;
    el.style.color = color || "#fff";
    el.classList.remove("show");
    void el.offsetWidth; // reinicia la animación
    el.classList.add("show");
  }

  // Altura vertical del salto (parábola), 0 si está en el suelo
  _airHeight(air) {
    if (!air) return 0;
    return Math.max(0, air.vy * air.t - 0.5 * air.g * air.t * air.t);
  }

  // ¿se cruzó el parámetro 'target' al pasar de prev a cur (con wrap 1→0)?
  _crossedU(prev, cur, target) {
    if (cur >= prev) return target > prev && target <= cur;
    return target > prev || target <= cur;   // dio la vuelta
  }

  _updateItemHUD(P) {
    const h = P.hud && P.hud.item;
    if (!h) return;
    if (P.heldPower) {
      h.box.classList.remove("empty");
      h.box.classList.add("ready");
      h.img.src = `assets/ui/powers/${P.heldPower.id}.png?v=16`;
      h.name.textContent = P.heldPower.name;
    } else {
      h.box.classList.add("empty");
      h.box.classList.remove("ready");
      h.img.removeAttribute("src");
      h.name.textContent = "";
    }
  }

  // Usa el poder en mano
  _useItem(P) {
    const p = P.heldPower;
    if (!p) return;
    P.heldPower = null;
    this._updateItemHUD(P);
    // Cartel al LANZAR (se ve en el host y, por evento, en los invitados).
    if (this.net) this._announce("💥 " + p.name, p.color);

    switch (p.id) {
      case "turbo":    P.boost = Math.max(P.boost, 1.8); P.speed = Math.max(P.speed, MAX_SPEED * 1.15); if (window.playPowerUse) window.playPowerUse(); break;
      case "estrella": P.star = 7.0; P.boost = Math.max(P.boost, 7.0); if (window.playStar) window.playStar(); break;
      case "rayo":     this._castLightning(P); break;
      case "blooper":  this._castBlooper(P); break;
      case "platano":  this._dropBanana(P); if (window.playPowerUse) window.playPowerUse(); break;
      case "verde":    this._launchShell("verde", P); break;
      case "rojo":     this._launchShell("rojo", P); break;
      case "azul":     this._launchShell("azul", P); break;
      case "fuego":    this._launchShell("fuego", P); this._launchShell("fuego", P, 4); this._launchShell("fuego", P, -4); break;
      case "bolsa":    // inmortal (y veloz) unos segundos, pero cobra monedas
        P.star = 6.0; P.boost = Math.max(P.boost, 6.0);
        this._addCoins(P, -BOLSA_COST);
        if (window.playStar) window.playStar();
        break;
      case "bonice":   this._launchShell("bonice", P); break;
      case "bota":     this._launchShell("bota", P); break;
      case "monedas":  this._addCoins(P, 3); if (window.playCoin) window.playCoin(); break;
      case "didi":     this._startDidi(P); break;
      case "chirrete": this._startGhost(P); break;
    }
  }

  // REMPÁLAGO: relámpago en pantalla, trueno + audio del rempálago y encoge/ralentiza a todos menos al lanzador
  _castLightning(caster) {
    this._netEmit({ k: "flash" });
    this._netEmit({ k: "sfx", s: "playThunder" });
    const fl = document.getElementById("flash-overlay");
    if (fl) { fl.classList.remove("flash"); void fl.offsetWidth; fl.classList.add("flash"); }
    if (window.playThunder) window.playThunder();
    if (window.playHail) window.playHail();
    this._netEmit({ k: "sfx", s: "playHail" });
    for (const r of this.racers) {
      if (r === caster || r.finished) continue;
      if (this._invincible(r)) continue;   // estrella, hipopótamo y fantasma ni lo sienten
      this._spawnHail(r);
      if (r.isPlayer) { r.speed *= 0.5; r.boost = 0; r.slow = Math.max(r.slow || 0, 3.0); r.shrink = Math.max(r.shrink || 0, 6.0); }
      else { r.shrink = 6.0; r.slow = Math.max(r.slow || 0, 4.0); }
      this._loseCoins(r, 2);   // el rempálago también tumba monedas
    }
    const el = document.getElementById("powerup-announce");
    if (el) { el.textContent = "🌨️ ¡GRANIZADA!"; el.style.color = "#bfe6ff"; el.classList.remove("show"); void el.offsetWidth; el.classList.add("show"); }
  }

  // Bolitas de granizo cayendo sobre un corredor (~2.5 s)
  _spawnHail(r) {
    const N = 70, pos = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      const a = Math.random() * Math.PI * 2, d = Math.sqrt(Math.random()) * 5.5;
      pos[i * 3] = Math.cos(a) * d; pos[i * 3 + 1] = Math.random() * 14; pos[i * 3 + 2] = Math.sin(a) * d;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    if (!this._hailMat) this._hailMat = new THREE.PointsMaterial({ color: 0xeaf7ff, size: 0.55, sizeAttenuation: true });
    const pts = new THREE.Points(geo, this._hailMat);
    pts.frustumCulled = false;
    this.scene.add(pts);
    (this._hail || (this._hail = [])).push({ pts, r, t: 2.6 });
  }
  _updateHail(dt) {
    for (let i = this._hail.length - 1; i >= 0; i--) {
      const h = this._hail[i];
      h.t -= dt;
      if (h.t <= 0) { this.scene.remove(h.pts); h.pts.geometry.dispose(); this._hail.splice(i, 1); continue; }
      const g = h.r.kart.group.position;
      h.pts.position.set(g.x, g.y, g.z);
      const a = h.pts.geometry.attributes.position;
      for (let k = 1; k < a.array.length; k += 3) {
        a.array[k] -= 26 * dt;
        if (a.array[k] < 0.2) a.array[k] += h.t > 0.6 ? 14 : 0;   // al final deja de caer
      }
      a.needsUpdate = true;
    }
  }

  // BLOOPER: tinta a quien va delante del lanzador
  _castBlooper(caster) {
    const cp = caster.progress ?? 0;
    for (const r of this.racers) {
      if (r === caster) continue;
      const rp = r.progress ?? 0;
      if (rp <= cp) continue;             // sólo a los que van delante
      if (r.isPlayer) {
        r.slow = Math.max(r.slow || 0, 3.0);
        r.speed *= 0.8;
        this._inkPlayer(r, 1600);          // tinta en la pantalla de ese jugador
      } else {
        r.slow = Math.max(r.slow || 0, 3.0);
      }
    }
    // el que la lanza NO se mancha (antes en pantalla dividida tapaba a los dos)
    if (caster.isPlayer && window.playPowerUse) window.playPowerUse();
  }

  // Muestra el chorro de tinta en la pantalla del jugador dado
  _inkPlayer(P, ms) {
    const ink = (P.hud && P.hud.ink) || document.getElementById("ink-overlay");
    if (!ink) return;
    ink.classList.add("show");
    clearTimeout(P._inkTimer);
    P._inkTimer = setTimeout(() => ink.classList.remove("show"), ms);
  }

  // PLÁTANO: suelta una trampa detrás del jugador
  _dropBanana(P) {
    this._dropBananaAt(P.u - 6 / TRACK_LENGTH, P.lateral, P);
  }

  _dropBananaAt(u, lateral, owner) {
    const mat = new THREE.SpriteMaterial({ map: this.powerTex.platano, transparent: true, depthWrite: false });
    const mesh = new THREE.Sprite(mat);
    mesh.scale.set(2.4, 2.4, 1);
    this.scene.add(mesh);
    this.bananas.push({ mesh, u, lateral, owner, life: 18, arm: 0.5 });
  }

  // Lanza caparazón / bola de fuego de un jugador (owner = objeto jugador)
  _launchShell(kind, owner, latOffset = 0) {
    let target = null;
    if (kind === "rojo") target = this._pickTargetAhead(owner.progress ?? 0, owner);
    if (kind === "azul" || kind === "bota") target = this._pickLeader(owner);
    if (kind === "bonice") target = this._pickTargetAhead(owner.progress ?? 0, owner);
    this._launchShellFrom(kind, owner, target, latOffset);
  }

  // Lanza un proyectil desde cualquier corredor (owner = objeto jugador o rival)
  _launchShellFrom(kind, owner, target, latOffset = 0) {
    const isFire = kind === "fuego";
    // "Triple arepa de huevo": se lanzan tres arepas (cada proyectil usa la arepa individual).
    const texId = kind === "fuego" ? "arepa" : kind;
    const mat = new THREE.SpriteMaterial({ map: this.powerTex[texId], transparent: true, depthWrite: false });
    const mesh = new THREE.Sprite(mat);
    mesh.scale.set(2.4, 2.4, 1);
    this.scene.add(mesh);

    this.projectiles.push({
      kind, owner, mesh, target,
      u: owner.u + 2 / TRACK_LENGTH,
      lateral: owner.lateral + latOffset,
      speed: MAX_SPEED * (kind === "azul" || kind === "bota" ? 1.9 : 1.6),
      life: isFire ? 3.0 : (kind === "azul" || kind === "bota" ? 20.0 : 6.0),
    });
    if (isFire) { if (window.playFire) window.playFire(); }
    else { if (window.playShoot) window.playShoot(); }
  }

  // El corredor delante más cercano al progreso dado
  _pickTargetAhead(prog, owner) {
    let best = null, bestGap = Infinity;
    for (const r of this.racers) {
      if (r === owner || !r.xz) continue;
      const gap = (r.progress ?? 0) - prog;
      if (gap > 0 && gap < bestGap) { bestGap = gap; best = r; }
    }
    return best;
  }

  _pickLeader(owner) {
    let best = null, bestProg = -Infinity;
    for (const r of this.racers) {
      if (r === owner || !r.xz) continue;
      const rp = r.progress ?? 0;
      if (rp > bestProg) { bestProg = rp; best = r; }
    }
    return best;
  }

  // BON ICE: queda congelado (bloque de hielo) y lento unos segundos
  _freezeRacer(r) {
    if (this._invincible(r)) return false;
    r.slow = Math.max(r.slow || 0, FREEZE_TIME);
    r.speed *= 0.55;
    r.frozenUntil = this.raceTime + FREEZE_TIME;
    if (r.isPlayer) {
      r.shake = Math.max(r.shake || 0, 0.2);
      this._setMessage("¡CONGELADO!", r);
      setTimeout(() => { if (this.running && !r.finished) this._setMessage("", r); }, 1200);
    }
    if (window.playBump) window.playBump();
    return true;
  }

  _spinOut(r, duration) {
    r.spin = Math.max(r.spin || 0, duration);
    r.speed *= 0.2;
    r.bumpTimer = Math.max(r.bumpTimer || 0, 0.3);
  }

  // Un corredor recibe un impacto (gira y frena). Jugador invencible con estrella.
  _hitRacer(r, spinDur) {
    if (r.isPlayer) return this._hitPlayer(r, spinDur);
    if (this._invincible(r)) return false;
    this._spinOut(r, spinDur);
    this._loseCoins(r, COIN_LOSS);
    if (window.playBump) window.playBump();
    return true;
  }

  // El jugador recibe un impacto (gira y frena); invencible con estrella
  _hitPlayer(P, spinDur) {
    if (this._invincible(P)) return false;
    P.speed *= 0.3;
    P.shake = Math.max(P.shake, 0.35);
    P.playerSpin = Math.max(P.playerSpin || 0, spinDur);
    P.ang = (P.ang || 0) * 0.3;
    this._loseCoins(P, COIN_LOSS);
    if (window.playBump) window.playBump();
    // ONLINE: avisa YA al invitado golpeado para que SU predicción aplique el
    // mismo frenazo al instante (sin esperar al snapshot). Así su carro no sigue
    // de largo a toda velocidad para luego pegar un salto atrás al reconciliar.
    this._netEmit({ k: "hit", i: P.index, s: spinDur });
    return true;
  }

  // Explosión de la bota al llegar al primero (bola de fuego que crece y se apaga)
  _spawnBlast(x, y, z) {
    if (!this.blasts) this.blasts = [];
    const m = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12),
      new THREE.MeshBasicMaterial({ color: 0xff5a00, transparent: true, opacity: 0.9, depthWrite: false, fog: false }));
    const core = new THREE.Mesh(new THREE.SphereGeometry(0.6, 12, 10),
      new THREE.MeshBasicMaterial({ color: 0xffe14a, transparent: true, opacity: 1, depthWrite: false, fog: false, blending: THREE.AdditiveBlending }));
    m.add(core);
    m.position.set(x, y + 1.5, z);
    this.scene.add(m);
    this.blasts.push({ m, core, t: 0 });
    if (window.playCrash) window.playCrash(); else if (window.playBump) window.playBump();
  }
  _updateBlasts(dt) {
    if (!this.blasts) return;
    for (let i = this.blasts.length - 1; i >= 0; i--) {
      const b = this.blasts[i];
      b.t += dt;
      const k = b.t / 0.9;
      b.m.scale.setScalar(1 + k * 9);
      b.m.material.opacity = Math.max(0, 0.9 * (1 - k * k));
      b.core.material.opacity = Math.max(0, 1 - k * k * 1.3);
      if (k >= 1) { this.scene.remove(b.m); b.m.geometry.dispose(); b.m.material.dispose(); this.blasts.splice(i, 1); }
    }
  }

  // la bota atropella a quien encuentre en el camino: voltereta corta, y sigue su viaje
  _botaRunOver(p, r) {
    if (!p.runOver) p.runOver = new Set();
    if (p.runOver.has(r)) return;
    p.runOver.add(r);
    if (this._hitRacer(r, r.isPlayer ? 0.8 : 1.0)) {
      r.air = { t: 0, dur: (2 * 8) / 40, vy: 8, g: 40 };      // saltito / voltereta
      this._ouch(r, p.owner);
      if (r.isPlayer) this._flashMessage("🥾 ¡LA BOTA TE PASÓ POR ENCIMA!", r, 1400);
    }
  }

  // al llegar al primero: explosión que también tumba a los que estén pegados a él
  _botaExplode(p, leader) {
    const c = leader.xz || p.mesh.position;
    this._spawnBlast(c.x, (leader.kart && leader.kart.group.position.y) || p.mesh.position.y - 1.4, c.z);
    for (const q of this.racers) {
      if (q === leader || q === p.owner || !q.xz) continue;
      const dx = q.xz.x - c.x, dz = q.xz.z - c.z;
      if (dx * dx + dz * dz < 10 * 10 && this._hitRacer(q, q.isPlayer ? 1.2 : 1.6)) {
        q.air = { t: 0, dur: (2 * 10) / 40, vy: 10, g: 40 };
        this._ouch(q, p.owner);
        if (q.isPlayer) this._flashMessage("💥 ¡TE ALCANZÓ LA EXPLOSIÓN!", q, 1400);
      }
    }
  }

  _updateProjectiles(dt) {
    this._updateBlasts(dt);
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      p.life -= dt;

      // homing: ajusta lateral hacia el objetivo (cualquier corredor)
      const seeker = p.kind === "azul" || p.kind === "bota";
      // la bota y el buñuelo van por el PRIMERO: si ese ya llegó, buscan al nuevo líder
      if (seeker && (!p.target || p.target.finished)) p.target = this._pickLeader(p.owner);
      if ((p.kind === "rojo" || seeker || p.kind === "bonice") && p.target) {
        const tl = p.target.lateral;
        if (tl != null) p.lateral += (tl - p.lateral) * Math.min(1, dt * 3);
      }
      let gapU = 0;
      if (seeker && p.target && p.target.u != null) {
        gapU = ((p.target.u - p.u) % 1 + 1) % 1;            // distancia por pista hasta el líder
        const gap = gapU * TRACK_LENGTH;
        // lejos: vuela rapidísimo; cerca: se pega al líder
        p.speed = MAX_SPEED * (gap > 250 ? 3.4 : 2.2);
        if (gap < 30) p.lateral = p.target.lateral;
      }
      const stepU = (p.speed * dt) / TRACK_LENGTH;
      p.u += stepU;

      const f = trackFrame(p.u);
      const x = f.pos.x + f.normal.x * p.lateral;
      const z = f.pos.z + f.normal.z * p.lateral;
      p.mesh.position.set(x, f.pos.y + 1.4, z);

      // las arepas de huevo giran suave en el aire
      if (p.kind === "fuego") {
        p.mesh.material.rotation += dt * 4;
      }
      if (p.kind === "bota" || p.kind === "bonice") p.mesh.material.rotation += dt * 7;   // da vueltas en el aire

      // colisión: todos menos el dueño
      let hit = false;
      for (const r of this.racers) {
        if (r === p.owner || !r.xz) continue;
        const dx = r.xz.x - x, dz = r.xz.z - z;
        if (p.kind === "bota" && p.target && r !== p.target) {
          // va tan rápido que miramos si PASÓ por encima en este cuadro (no solo si está cerca)
          const back = ((p.u - (r.u ?? -9)) % 1 + 1) % 1;            // cuánto quedó atrás de la bota
          const crossed = back <= stepU + 2 / TRACK_LENGTH && Math.abs((r.lateral ?? 99) - p.lateral) < 4;
          if (crossed || dx * dx + dz * dz < 9) this._botaRunOver(p, r);
          continue;                                                     // y sigue derecho al primero
        }
        // la bota/buñuelo no se pasa de largo aunque vaya rapidísimo
        const caught = seeker && r === p.target && gapU <= stepU + 1.5 / TRACK_LENGTH;
        if (caught || dx * dx + dz * dz < 9) {
          if (p.kind === "bonice") {
            if (this._freezeRacer(r)) { hit = true; this._ouch(r, p.owner); break; }
            continue;
          }
          if (p.kind === "bota" && p.runOver && p.runOver.has(r)) {   // ya lo atropelló de camino: solo explota
            this._botaExplode(p, r); hit = true; break;
          }
          const big = p.kind === "azul" || p.kind === "bota";
          if (this._hitRacer(r, big ? (r.isPlayer ? 1.6 : 2.2) : (r.isPlayer ? 1.0 : 1.3))) {
            hit = true;
            this._ouch(r, p.owner);
            if (p.kind === "bota") {
              r.air = { t: 0, dur: (2 * 13) / 40, vy: 13, g: 40 };   // ¡la patada lo tumba por los aires!
              this._botaExplode(p, r);
              if (r.isPlayer) this._flashMessage("¡TE TUMBÓ LA BOTA!", r, 1400);
              else if (p.owner && p.owner.isPlayer) this._announce("🥾 ¡TUMBASTE AL PRIMERO!", "#d0d0d0");
            }
            break;
          }
          if (caught) {                         // era invencible: igual explota (a él no le hace nada)
            if (p.kind === "bota") this._botaExplode(p, r);
            hit = true; break;
          }
        }
      }

      if (hit || p.life <= 0) {
        this.scene.remove(p.mesh);
        this.projectiles.splice(i, 1);
      }
    }
  }

  _updateBananas(dt) {
    for (let i = this.bananas.length - 1; i >= 0; i--) {
      const b = this.bananas[i];
      b.life -= dt;
      if (b.arm > 0) b.arm -= dt;
      const f = trackFrame(b.u);
      const x = f.pos.x + f.normal.x * b.lateral;
      const z = f.pos.z + f.normal.z * b.lateral;
      b.mesh.position.set(x, f.pos.y + 1.1, z);
      b.mesh.material.rotation += dt * 1.5;

      let hit = false;
      if (b.arm <= 0) { // armado: ya puede golpear (evita reventar al instante)
        for (const r of this.racers) {
          if (r === b.owner || !r.xz) continue;
          const dx = r.xz.x - x, dz = r.xz.z - z;
          if (dx * dx + dz * dz < 6.25) {
            if (this._hitRacer(r, 1.0)) { hit = true; this._ouch(r, b.owner); break; }
          }
        }
      }
      if (hit || b.life <= 0) {
        this.scene.remove(b.mesh);
        this.bananas.splice(i, 1);
      }
    }
  }

  // ---------------- HUD (uno por jugador) ----------------
  _buildHUD() {
    const root = document.getElementById("hud-root");
    root.innerHTML = "";
    root.classList.toggle("split", this.players.length > 1);

    // límites del minimapa (comunes a todas las vistas)
    this.miniPts = minimapPoints();
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const p of this.miniPts) {
      minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
      minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z);
    }
    this.miniBounds = { minX, maxX, minZ, maxZ };

    const total = FIELD_SIZE; // 8 marcos de posición (tantos como corredores en pista)
    for (const P of this.players) {
      const view = document.createElement("div");
      view.className = "hud-view p" + (P.index + 1);
      view.innerHTML =
        '<div class="hud-ink"></div>' +   // tinta de la bandeja paisa SOLO en la pantalla de este jugador
        '<div class="hud-positions"></div>' +
        `<div class="hud-lap">LAP 1/${this.totalLaps}</div>` +
        '<div class="hud-time">0\'00"00</div>' +
        '<div class="hud-place">1<span>st</span></div>' +
        '<div class="hud-coins"><img src="assets/ui/moneda500.png?v=1" alt="" /><span class="hud-coins-x">×</span><span class="hud-coins-n">0</span></div>' +
        '<canvas class="hud-minimap" width="180" height="180"></canvas>' +
        '<div class="race-message"></div>' +
        '<div class="hud-item empty"><img class="hud-item-img" alt="" /><span class="hud-item-name"></span></div>' +
        '<div class="hud-reten"><img class="hud-reten-img" src="assets/characters/reten_policia.png" alt="" /><div class="hud-reten-label">RETÉN DE LA PATRIA</div></div>' +
        (this.players.length > 1 ? `<div class="hud-ptag">P${P.index + 1}</div>` : "");
      root.appendChild(view);

      const positions = view.querySelector(".hud-positions");
      const posSlots = [];
      for (let i = 0; i < total; i++) {
        const slot = document.createElement("div");
        slot.className = "pos-slot";
        slot.innerHTML = `<div class="pos-frame"><img class="pos-face" /><span class="pos-num">${i + 1}</span></div>`;
        positions.appendChild(slot);
        posSlots.push(slot);
      }
      P.hud = {
        root: view,
        lap: view.querySelector(".hud-lap"),
        time: view.querySelector(".hud-time"),
        place: view.querySelector(".hud-place"),
        coins: { box: view.querySelector(".hud-coins"), num: view.querySelector(".hud-coins-n") },
        positions, posSlots,
        minimap: view.querySelector(".hud-minimap"),
        message: view.querySelector(".race-message"),
        ink: view.querySelector(".hud-ink"),
        reten: view.querySelector(".hud-reten"),
        item: {
          box: view.querySelector(".hud-item"),
          img: view.querySelector(".hud-item-img"),
          name: view.querySelector(".hud-item-name"),
        },
      };
      this._updateItemHUD(P);
    }
  }

  // Pone el mensaje central ("¡YA!", "¡META!") en la vista de P (o en todas)
  // Mensaje que se borra solo después de `ms` (si nadie lo cambió entretanto)
  _flashMessage(text, P, ms) {
    this._setMessage(text, P);
    setTimeout(() => {
      if (P && P.hud && P.hud.message && P.hud.message.textContent === text) this._setMessage("", P);
    }, ms || 1200);
  }

  _setMessage(text, P) {
    const list = P ? [P] : this.players;
    for (const q of list) if (q.hud && q.hud.message) q.hud.message.textContent = text;
  }

  // ---------------- Retén de la patria ----------------
  // Empieza el retén: congela al jugador, guarda la cámara, enseña el overlay
  // con la policía y lanza el audio. Solo players son humanos (los bots son
  // rivals), así que cualquier jugador que caiga oye la voz (P1 y P2).
  _startReten(P) {
    P.reten = { t: 0, dur: 3.2 };
    P.ang = 0;
    P.speed = 0;
    P.boost = 0; P.star = 0;
    if (P.hud && P.hud.reten) P.hud.reten.classList.add("show");
    this._setMessage("¡RETÉN DE LA PATRIA!", P);
    if (window.playReten) window.playReten();
  }

  _endReten(P) {
    P.reten = null;
    P.retenCd = 4.0;   // no vuelve a caer en el mismo retén al arrancar
    if (P.hud && P.hud.reten) P.hud.reten.classList.remove("show");
    this._setMessage("", P);
    // El audio ya es corto (~2.3s) y suele terminar solo; no lo cortamos al
    // salir para no silenciar al otro jugador si él sigue retenido.
  }

  // Cámara durante el retén: zoom lento hacia el personaje, de frente.
  _updateRetenCamera(P) {
    const g = P.kart.group.position;
    const yaw = P.kart.group.rotation.y;
    const prog = Math.min(1, P.reten.t / 1.0);          // 1s de acercamiento
    const dist = 11 - 6 * prog;                          // de 11 a 5 (zoom in)
    const height = 4.5 - 2.0 * prog;
    // delante del kart (mira +Z local), mirando a la cara del personaje
    P.camera.position.set(
      g.x + Math.sin(yaw) * dist,
      g.y + height,
      g.z + Math.cos(yaw) * dist
    );
    P.camera.lookAt(g.x, g.y + 2.2, g.z);
  }

  // ---------------- Ciclo ----------------
  start() {
    window.addEventListener("keydown", this._onKeyDown);
    window.addEventListener("keyup", this._onKeyUp);
    this._resizeHandler = () => this.resize();
    window.addEventListener("resize", this._resizeHandler);
    this.resize();
    this.running = true;
    this.lastTs = performance.now();
    this._setMessage("");
    for (const P of this.players) { P.heldPower = null; this._updateItemHUD(P); }
    // limpia overlays de una carrera anterior
    document.getElementById("race-results")?.classList.remove("show");
    document.getElementById("ink-overlay")?.classList.remove("show");
    document.getElementById("flash-overlay")?.classList.remove("flash");
    this.phase = "introFront";
    this.phaseTime = 0;
    this._placeRacers();
    // inicializa la cámara de cada jugador para evitar un salto en el 1er frame
    for (const P of this.players) {
      const f = P.pos; const g = P.kart.group.position;
      P.camPos.set(g.x - f.tangent.x * 11, g.y + 6, g.z - f.tangent.z * 11);
      P.camLook.set(g.x + f.tangent.x * 14, g.y + 2.2, g.z + f.tangent.z * 14);
    }
    requestAnimationFrame(this._loop);
  }

  stop() {
    this.running = false;
    if (window.crowdNear) window.crowdNear(false);
    if (window.stopReten) window.stopReten();
    window.removeEventListener("keydown", this._onKeyDown);
    window.removeEventListener("keyup", this._onKeyUp);
    window.removeEventListener("resize", this._resizeHandler);
    document.getElementById("race-results")?.classList.remove("show");
    document.getElementById("ink-overlay")?.classList.remove("show");
    document.getElementById("flash-overlay")?.classList.remove("flash");
    if (this.renderer) this.renderer.dispose();
  }

  // ---------------- Pausa (solo fuera de línea) ----------------
  pause() {
    if (this.paused || this.net || !this.running) return false;
    this.paused = true;
    if (window.crowdNear) window.crowdNear(false);
    this.keys = {};                       // suelta todas las teclas
    for (const P of this.players) P._usePrev = true;  // que no dispare el poder al volver
    return true;
  }

  resume() {
    if (!this.paused) return;
    this.paused = false;
    this.keys = {};
    this.lastTs = performance.now();      // evita un salto de tiempo al volver
  }

  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.renderer.setSize(w, h);
  }

  // Rectángulo (en píxeles) de la vista de un jugador. Pantalla dividida
  // vertical: jugador 1 a la izquierda, jugador 2 a la derecha.
  _viewportFor(index, w, h) {
    if (this.players.length === 1) return { x: 0, y: 0, w, h };
    const half = Math.floor(w / 2);
    if (index === 0) return { x: 0, y: 0, w: half, h };
    return { x: half, y: 0, w: w - half, h };
  }

  // =========================================================================
  //  NETCODE ONLINE — host autoritativo / invitado "réplica"
  //  -------------------------------------------------------------------------
  //  HOST: simula todo (jugadores humanos + rivales IA) y manda "snapshots" con
  //        la transformada de cada kart ~15/seg. Los jugadores remotos le llegan
  //        por la red (P.netInput); su propio jugador usa teclado/táctil.
  //  INVITADO: no simula nada. Cada snapshot coloca los karts (interpolados),
  //        mueve su cámara y pinta su HUD. Manda su input al host.
  // =========================================================================
  // cfg = { role:'host'|'guest', localIndex }
  setNet(cfg) {
    this.net = cfg;
    const full = {
      accel: ["ArrowUp", "KeyW"], brake: ["ArrowDown", "KeyS"],
      left: ["ArrowLeft", "KeyA"], right: ["ArrowRight", "KeyD"],
      use: ["Space", "ShiftLeft", "ShiftRight", "KeyF"],
    };
    this.players.forEach((P, i) => {
      if (i === cfg.localIndex) {
        P._isLocal = true;
        P.inputMap = full;              // el jugador local maneja con teclado/táctil
      } else if (cfg.role === "host") {
        P.netInput = { accel: false, brake: false, left: false, right: false, use: false };
      }
    });
    // Online = una sola vista (la del jugador local), nunca pantalla dividida.
    const root = document.getElementById("hud-root");
    if (root) root.classList.remove("split");
    this.players.forEach((P, i) => {
      if (P.hud && P.hud.root && i !== cfg.localIndex) P.hud.root.style.display = "none";
    });
    this._netTargets = null;
    this._lastPh = 0;
  }

  // Input del jugador local (para que el invitado lo mande al host).
  netLocalInput() {
    return this._readInput(this.players[this.net.localIndex]);
  }

  // El host registra el input de un jugador remoto (por su índice en players).
  setRemoteInput(index, keys) {
    const P = this.players[index];
    if (!P || !P.netInput) return;
    P.netInput.accel = !!keys.accel; P.netInput.brake = !!keys.brake;
    P.netInput.left = !!keys.left; P.netInput.right = !!keys.right;
    P.netInput.use = !!keys.use;
  }

  // El host apila un evento de efecto (cartel de poder, destello…) para enviarlo
  // a los invitados en el próximo snapshot, y que lo vean/oigan igual que el host.
  _netEmit(ev) {
    if (this.net && this.net.role === "host") {
      (this._netEvents || (this._netEvents = [])).push(ev);
    }
  }

  // Foto compacta del estado (host -> invitados). Por corredor:
  //   [x, y, z, rotY, rotZ, escala, progreso]
  // Por jugador, además de HUD: u/lateral (para reconciliar la predicción del
  // invitado) y los modificadores activos (turbo, estrella, lentitud, trompo…).
  netSnapshot() {
    const r2 = (n) => Math.round(n * 100) / 100;
    const r3 = (n) => Math.round(n * 1000) / 1000;
    const r = this.racers.map((rc) => {
      const g = rc.kart.group;
      const prog = rc.isPlayer ? (rc.progress || 0) : ((rc.laps || 0) + (rc.u || 0));
      const base = [r2(g.position.x), r2(g.position.y), r2(g.position.z),
              r3(g.rotation.y), r3(g.rotation.z), r2(g.scale.x), r3(prog)];
      // Si ya cruzó la meta, mandamos su ORDEN de llegada (8º elemento). Así el
      // invitado congela su puesto en vez de seguir ordenándolo por "progreso"
      // (que sigue creciendo mientras el carro sigue rodando tras terminar).
      if (rc.finished) base.push(rc.finishOrder || 0);
      return base;
    });
    // Solo u/lat/l van siempre; el resto se OMITE cuando está en su valor por
    // defecto (0 / false / null). Así cada snapshot pesa mucho menos en la red
    // (menos bytes = menos cola en celular). El invitado ya los lee con `|| 0`.
    const p = this.players.map((P) => {
      const o = { u: r3(P.u), lat: r2(P.lateral), l: P.lap };
      if (P.finished) { o.f = 1; o.fo = P.finishOrder || 0; }
      if (P.heldPower) o.h = P.heldPower.id;
      if (P.coins) o.c = P.coins;
      if (P.boost) o.bo = r2(P.boost);
      if (P.star) o.st = r2(P.star);
      if (P.didi > 0) o.dd = r2(P.didi);
      if (P.ghost > 0) o.gh = r2(P.ghost);
      if (P.slow) o.sl = r2(P.slow);
      if (P.shrink) o.sh = r2(P.shrink);
      if (P.playerSpin) o.sp = r2(P.playerSpin);
      if (P.reten) { const rt = r2(Math.max(0, P.reten.dur - P.reten.t)); if (rt > 0) o.rt = rt; }
      return o;
    });
    const ph = this.phase === "racing" ? 1 : (this.phase === "finished" ? 2 : 0);
    const ev = this._netEvents && this._netEvents.length ? this._netEvents : null;
    this._netEvents = [];
    const over = this.players.every((q) => q.finished) ? 1 : 0;
    // Proyectiles (caparazones, arepas) y plátanos en pista -> [x,y,z, textura]
    // para que el invitado los VEA (son sprites con la misma powerTex).
    const fx = [];
    for (const pr of this.projectiles) {
      const m = pr.mesh.position;
      fx.push([r2(m.x), r2(m.y), r2(m.z), pr.kind === "fuego" ? "arepa" : pr.kind]);
    }
    for (const bn of this.bananas) {
      const m = bn.mesh.position;
      fx.push([r2(m.x), r2(m.y), r2(m.z), "platano"]);
    }
    // monedas recogidas (ocultas) para que el invitado no vea las que ya no están
    const co = [];
    if (this.coins) this.coins.forEach((c, i) => { if (!c.active) co.push(i); });
    // hipopótamo (1) / fantasma (2) de cada corredor, para que el invitado lo vea
    const vf = this.racers.map((rc) => (rc.didi > 0 ? 1 : 0) | (rc.ghost > 0 ? 2 : 0));
    return { t: r2(this.raceTime), ph, lt: this._lightsLevel || 0, r, p, ev,
             fx: fx.length ? fx : null, over, co: co.length ? co : null,
             vf: vf.some((v) => v) ? vf : null };
  }

  // El invitado guarda un BUFFER de snapshots (con su hora de llegada) para
  // reproducir a los demás corredores con un pequeño retardo fijo (ver
  // _netGuestUpdate). Procesa los eventos de efecto una sola vez por snapshot.
  netApply(s) {
    const now = performance.now();
    const buf = this._snapBuf || (this._snapBuf = []);
    buf.push({ r: now, s });
    // Mantén ~0,6 s de historia (sobra para el buffer de reproducción); descarta
    // lo más viejo pero deja siempre al menos 2 para poder interpolar.
    while (buf.length > 2 && now - buf[0].r > 600) buf.shift();
    if (buf.length > 24) buf.shift();     // tope duro de seguridad
    if (s.ev) for (const ev of s.ev) this._netPlayEvent(ev);
    // monedas: cuántas lleva cada jugador y cuáles están recogidas
    s.p.forEach((pm, i) => {
      const P = this.players[i]; if (!P) return;
      const c = pm.c || 0;
      if (c !== (P.coins || 0)) {
        if (i === this.net.localIndex && c > (P.coins || 0) && window.playCoin) window.playCoin();
        P.coins = c; this._updateCoinHUD(P);
      }
    });
    if (this.coins) {
      const hidden = new Set(s.co || []);
      this.coins.forEach((c, i) => { c.active = !hidden.has(i); c.mesh.visible = c.active; });
    }
  }

  // El invitado reproduce un evento de efecto recibido del host.
  _netPlayEvent(ev) {
    if (ev.k === "ann") {
      this._announce(ev.t, ev.c);
    } else if (ev.k === "chir") {
      this._chirretePop(ev.t);
    } else if (ev.k === "flash") {
      const fl = document.getElementById("flash-overlay");
      if (fl) { fl.classList.remove("flash"); void fl.offsetWidth; fl.classList.add("flash"); }
    } else if (ev.k === "sfx" && ev.s && window[ev.s]) {
      window[ev.s]();
    } else if (ev.k === "hit") {
      // El host avisa que ME golpearon: aplico el frenazo a MI predicción local
      // de inmediato, igual que lo hizo el host. Esto mantiene mi carro pegado a
      // la posición autoritativa y evita el "salto" al reconciliar.
      if (this.net && ev.i === this.net.localIndex) {
        const P = this.players[ev.i];
        if (P && !(P.star > 0)) {
          P.speed *= 0.3;
          P.shake = Math.max(P.shake || 0, 0.35);
          P.playerSpin = Math.max(P.playerSpin || 0, ev.s || 1);
        }
      }
    }
  }

  // Un frame del invitado: PREDICE su propio kart al instante (física local) y
  // solo interpola a los demás corredores desde los snapshots del host.
  _netGuestUpdate(dt) {
    this._spinCoins(dt);
    this._updateDecor(dt);
    const buf = this._snapBuf;
    if (!buf || !buf.length) return;
    const now = performance.now();
    const newest = buf[buf.length - 1];
    const b = newest.s;                 // ÚLTIMO estado autoritativo (HUD, reconcile, fase)
    const s = b;
    const li = this.net.localIndex;
    const own = this.players[li];
    // Predecir solo cuando ya está en carrera y no ha terminado; en intro y tras
    // la meta, el host manda todo (karts en parrilla / crucero).
    const predictOwn = s.ph >= 1 && !(s.p[li] && s.p[li].f);

    // ---- BUFFER DE REPRODUCCIÓN para los DEMÁS corredores ----
    // En vez de "seguir el último snapshot y extrapolar" (que al perder o retrasar
    // un paquete se ve en CÁMARA LENTA), reproducimos con un retardo fijo: pintamos
    // el estado de hace DELAY ms, interpolando SIEMPRE entre dos snapshots reales
    // que lo rodean. Así los rivales van a velocidad CONSTANTE aunque la red llegue
    // irregular; un snapshot perdido baja el detalle, no frena la escena.
    const DELAY = 100;                  // ms de retardo (≈2-3 snapshots); invisible en rivales
    let pt = now - DELAY;
    if (pt < buf[0].r) pt = buf[0].r;
    if (pt > newest.r) pt = newest.r;   // sin datos nuevos: se queda en el último (no extrapola)
    let lo = buf[0], hi = buf[buf.length - 1];
    for (let k = 0; k < buf.length - 1; k++) {
      if (buf[k].r <= pt && buf[k + 1].r >= pt) { lo = buf[k]; hi = buf[k + 1]; break; }
    }
    const span = Math.max(1, hi.r - lo.r);
    let alpha = (pt - lo.r) / span;
    if (alpha < 0) alpha = 0; else if (alpha > 1) alpha = 1;
    const a = lo.s, bi = hi.s;          // par de snapshots para la interpolación VISUAL
    const lerp = (x, y) => x + (y - x) * alpha;
    this.racers.forEach((rc, i) => {
      if (i === li && predictOwn) return;     // el propio kart se predice aparte
      const da = (a && a.r[i]) || bi.r[i];
      const db = bi.r[i]; if (!db) return;
      const g = rc.kart.group;
      g.position.set(lerp(da[0], db[0]), lerp(da[1], db[1]), lerp(da[2], db[2]));
      g.rotation.y = this._lerpAngle(da[3], db[3], alpha);
      g.rotation.z = lerp(da[4], db[4]);
      g.scale.setScalar(lerp(da[5], db[5]));
      rc.xz = { x: g.position.x, z: g.position.z };
      // Progreso/llegada desde el ÚLTIMO snapshot (la tabla de posiciones va al día,
      // aunque el carro se dibuje con el pequeño retardo de reproducción).
      const latest = b.r[i] || db;
      rc.progress = latest[6];
      // 8º elemento = orden de llegada: el host dice que este corredor ya terminó.
      // Con esto _rankOf congela su puesto (no se reordena mientras sigue rodando).
      if (latest.length > 7) { rc.finished = true; rc.finishOrder = latest[7]; }
      else { rc.finished = false; rc.finishOrder = 0; }
      for (const w of rc.kart.wheels) w.rotation.x += 0.25;
      const vfl = (b.vf && b.vf[i]) || 0;
      this._animateDriver(rc.kart, {
        steer: 0, spin: false, finished: rc.finished, finishOrder: rc.finishOrder, speed: MAX_SPEED * 0.8,
        didi: !!(vfl & 1), ghost: !!(vfl & 2),
      });
    });

    // ---- HUD / estado de todos los jugadores (vuelta, poder, terminado) ----
    s.p.forEach((pm, i) => {
      const P = this.players[i]; if (!P) return;
      P.lap = pm.l; P.finished = !!pm.f; P.finishOrder = pm.fo || 0;
      const heldId = pm.h || null;
      if (((P.heldPower && P.heldPower.id) || null) !== heldId) {
        P.heldPower = heldId ? POWERS.find((x) => x.id === heldId) : null;
        this._updateItemHUD(P);
      }
    });

    // ---- MI kart: predicción local + reconciliación suave con el host ----
    if (predictOwn) {
      const pm = s.p[li];
      this._applyMods(own, pm);               // turbo/estrella/lentitud/trompo del host
      this._predicting = true;
      this._updatePlayer(own, dt);            // física real, respuesta instantánea
      this._predicting = false;
      if (own.playerSpin > 0) { own.playerSpin -= dt; own.playerSpinAngle = (own.playerSpinAngle || 0) + dt * 16; }
      else own.playerSpinAngle = 0;
      this._reconcile(own, pm, dt);           // corrige deriva (choques, ítems del host)
      this._placeOne(own);
    }

    this.raceTime = s.t;

    // ---- RETÉN DE LA PATRIA: audio "Bienvenido a la patria Milagro" + cartel ----
    // El host congela mi kart (vía el modificador rt); aquí el invitado detecta
    // cuándo SU carro cae/sale del retén para oír el audio y ver el overlay.
    const L = this.players[li];
    const inReten = !!(s.p[li] && s.p[li].rt > 0);
    if (inReten && !this._retenShown) {
      this._retenShown = true;
      if (L.hud && L.hud.reten) L.hud.reten.classList.add("show");
      this._setMessage("¡RETÉN DE LA PATRIA!", L);
      if (window.playReten) window.playReten();
    } else if (!inReten && this._retenShown) {
      this._retenShown = false;
      if (L.hud && L.hud.reten) L.hud.reten.classList.remove("show");
      this._setMessage("", L);
      if (window.stopReten) window.stopReten();
    }

    // Semáforo de arranque y "¡YA!" al pasar a carrera.
    if (s.ph === 0) {
      if (this.startLights) this.startLights.visible = s.lt > 0;
      this._setStartLights(s.lt);
    } else if (this._lastPh === 0 && s.ph >= 1) {
      if (this.startLights) this.startLights.visible = false;
      const L = this.players[this.net.localIndex];
      this._setMessage("¡YA!", L);
      setTimeout(() => { if (this.running) this._setMessage("", L); }, 700);
      if (window.startEngine) window.startEngine();
    }
    this._lastPh = s.ph;

    // Proyectiles/plátanos del host: interpolados (con el mismo par retardado que
    // los karts) para que vuelen suaves y acompañen a los corredores.
    let fxList = bi.fx || [];
    if (a && a.fx && bi.fx && a.fx.length === bi.fx.length) {
      fxList = bi.fx.map((d, i) => {
        const e = a.fx[i];
        return [lerp(e[0], d[0]), lerp(e[1], d[1]), lerp(e[2], d[2]), d[3]];
      });
    }
    this._syncFxGhosts(fxList);
    this._netCamera(this.players[this.net.localIndex]);
    this._updateHUD();

    // Resultados: al cruzar MI meta (o cuando ya terminaron todos).
    const ownFin = s.p[li] && s.p[li].f;
    if ((ownFin || s.over) && !this._netOver) {
      this._netOver = true;
      this.finished = true;
      this._showResults();
    }
  }

  // Interpolación angular por el camino más corto.
  _lerpAngle(a, b, k) {
    const d = Math.atan2(Math.sin(b - a), Math.cos(b - a));
    return a + d * k;
  }

  // Cámara de persecución del invitado, derivada solo de la transformada del kart.
  _netCamera(P) {
    if (!P) return;
    const g = P.kart.group.position;
    // La cámara sigue la dirección de la PISTA (tangente), NO la rotación visual
    // del kart. Clave durante un trompo: el carro gira en el sitio pero la cámara
    // se queda detrás, igual que en el host; si no, orbitaría como un remolino.
    let fx, fz;
    if (P.pos && P.pos.tangent) { fx = P.pos.tangent.x; fz = P.pos.tangent.z; }
    else { const ry = P.kart.group.rotation.y; fx = Math.sin(ry); fz = Math.cos(ry); }
    const back = 11, height = 6, look = 14;
    const tp = new THREE.Vector3(g.x - fx * back, g.y + height, g.z - fz * back);
    const tl = new THREE.Vector3(g.x + fx * look, g.y + 2.2, g.z + fz * look);
    if (!P._camInit) { P.camPos.copy(tp); P.camLook.copy(tl); P._camInit = true; }
    P.camPos.lerp(tp, 0.2); P.camLook.lerp(tl, 0.2);
    P.camera.position.copy(P.camPos);
    P.camera.lookAt(P.camLook);
  }

  // El invitado dibuja los proyectiles/plátanos del host con un pool de sprites
  // reutilizable (mismas texturas powerTex que usa el host).
  _syncFxGhosts(list) {
    const pool = this._fxGhosts || (this._fxGhosts = []);
    while (pool.length < list.length) {
      const mat = new THREE.SpriteMaterial({ transparent: true, depthWrite: false });
      const sp = new THREE.Sprite(mat);
      sp.scale.set(2.4, 2.4, 1);
      this.scene.add(sp);
      pool.push(sp);
    }
    while (pool.length > list.length) {
      const sp = pool.pop();
      this.scene.remove(sp);
    }
    list.forEach((d, i) => {
      const sp = pool[i];
      const tex = this.powerTex && this.powerTex[d[3]];
      if (tex && sp.material.map !== tex) { sp.material.map = tex; sp.material.needsUpdate = true; }
      sp.position.set(d[0], d[1], d[2]);
      sp.visible = true;
    });
  }

  // Aplica al propio kart los modificadores que decide el host (el invitado no
  // los calcula: los recibe y su predicción los respeta).
  _applyMods(P, pm) {
    if (!pm) return;
    P.boost = pm.bo || 0; P.star = pm.st || 0; P.slow = pm.sl || 0; P.shrink = pm.sh || 0;
    P.didi = pm.dd || 0; P.ghost = pm.gh || 0;
    P.playerSpin = pm.sp || 0;
    // Retén de la patria: el host dicta el tiempo restante; congela la predicción.
    if (pm.rt > 0) { if (!P.reten) P.reten = { t: 0, dur: pm.rt }; else { P.reten.dur = pm.rt; P.reten.t = 0; } }
    else P.reten = null;
  }

  // Reconcilia suavemente el kart predicho hacia la posición autoritativa del
  // host (en u/lateral). Normalmente es un ajuste mínimo; tras un choque o un
  // ítem del host, converge en unos frames (sin saltos bruscos).
  _reconcile(P, pm, dt) {
    if (!pm || pm.u == null) return;
    P.lap = pm.l;   // la vuelta la cuenta el host (autoritativo)
    const k = Math.min(1, (dt || 0.016) * 5);            // ~0.2 s de acercamiento suave
    let du = pm.u - P.u;
    if (du > 0.5) du -= 1; else if (du < -0.5) du += 1;   // vuelta (wrap, camino corto)
    // ZONA MUERTA: bajo este umbral la diferencia es solo el retraso normal de la
    // red (el host va un poco atrás). Corregirla produce TIRONES, así que la
    // ignoramos y dejamos que mande la predicción local (suave). Solo corregimos
    // desincronizaciones grandes: un choque fuerte, un retén, un teletransporte.
    // (No re-normalizamos u a [0,1): el host usa la misma convención; trackFrame
    //  ya hace el módulo, y la parrilla está en u negativa detrás de la meta.)
    const adu = Math.abs(du);
    if (adu > 0.25) P.u += du;                 // teletransporte/desync enorme: iguala ya
    else if (adu > 0.05) P.u += du * k;        // desfase real (golpe/ítem): GLIDE, sin salto
    const dlat = pm.lat - P.lateral;
    const adl = Math.abs(dlat);
    if (adl > 8) P.lateral += dlat;            // empujón lateral enorme: iguala
    else if (adl > 3) P.lateral += dlat * k;   // empujón lateral fuerte: suave
  }

  // Coloca UN solo kart desde su u/lateral (igual que _placeRacers, para el
  // propio kart del invitado que se mueve por predicción).
  _placeOne(P) {
    const WALL = ROAD_HALF + 1.2;
    P.lateral = Math.max(-WALL, Math.min(WALL, P.lateral));
    const pf = trackFrame(P.u);
    const px = pf.pos.x + pf.normal.x * P.lateral;
    const pz = pf.pos.z + pf.normal.z * P.lateral;
    P.kart.group.position.set(px, pf.pos.y + this._airHeight(P.air), pz);
    const yaw = Math.atan2(pf.tangent.x, pf.tangent.z);
    P.kart.group.rotation.y = yaw + (P.steerYaw || 0) + (P.playerSpin > 0 ? (P.playerSpinAngle || 0) : 0);
    P.kart.group.rotation.z = P.heading;
    let scl = P.star > 0 ? 1 + Math.abs(Math.sin(this.raceTime * 20)) * 0.12 : 1;
    if (P.shrink > 0) scl *= 0.5;
    P.kart.group.scale.setScalar(scl);
    P.kart.wheels.forEach((w, i) => {
      w.rotation.x += P.speed * 0.03;
      if (i < 2) w.rotation.y = P.wheelSteer || 0;
    });
    P.pos = pf;
    P.xz = { x: px, z: pz };
    P.progress = (P.lap - 1) + P.u;
  }

  _loop(ts) {
    if (!this.running) return;
    const dt = Math.min(0.05, (ts - this.lastTs) / 1000);
    this.lastTs = ts;
    if (!this.paused) this.update(dt);   // en pausa se congela todo (se sigue dibujando)

    const renderer = this.renderer;

    // Online: una sola vista a pantalla completa (la del jugador local).
    if (this.net) {
      const P = this.players[this.net.localIndex];
      const W = window.innerWidth, H = window.innerHeight;
      renderer.setScissorTest(false);
      renderer.setViewport(0, 0, W, H);
      P.camera.aspect = W / H;
      P.camera.updateProjectionMatrix();
      renderer.render(this.scene, P.camera);
      requestAnimationFrame(this._loop);
      return;
    }

    renderer.setScissorTest(this.players.length > 1);
    for (const P of this.players) {
      const vp = this._viewportFor(P.index, window.innerWidth, window.innerHeight);
      renderer.setViewport(vp.x, vp.y, vp.w, vp.h);
      renderer.setScissor(vp.x, vp.y, vp.w, vp.h);
      P.camera.aspect = vp.w / vp.h;
      P.camera.updateProjectionMatrix();
      renderer.render(this.scene, P.camera);
    }
    renderer.setScissorTest(false);
    requestAnimationFrame(this._loop);
  }

  update(dt) {
    // Invitado online: no simula; solo refleja el estado que manda el host.
    if (this.net && this.net.role === "guest") { this._netGuestUpdate(dt); return; }

    this.phaseTime += dt;

    if (this.phase !== "racing" && this.phase !== "finished") {
      this._updateIntro(dt);
      this._placeRacers();
      this._updateFireworks(dt);
      this._updateDecor(dt);
      this._updateHUD();
      return;
    }

    if (!this.finished) this.raceTime += dt;

    for (const P of this.players) {
      if (!P.finished) {
        this._updatePlayer(P, dt);
        // usar el poder en mano, detectando el flanco de pulsación
        const useKey = this._readInput(P).use;
        if (useKey && !P._usePrev) this._useItem(P);
        P._usePrev = useKey;
      } else {
        this._coastPlayer(P, dt);   // tras la meta el jugador sigue rodando
      }
      // temporizadores de estado del jugador
      if (P.boost > 0) P.boost -= dt;
      if (P.star > 0) P.star -= dt;
      if (P.didi > 0) P.didi -= dt;
      if (P.ghost > 0) P.ghost -= dt;
      if (P.slow > 0) P.slow -= dt;
      if (P.shrink > 0) P.shrink -= dt;
      if (P.playerSpin > 0) { P.playerSpin -= dt; P.playerSpinAngle = (P.playerSpinAngle || 0) + dt * 16; }
      else P.playerSpinAngle = 0;
      if (P.shake > 0) P.shake = Math.max(0, P.shake - dt * 3);
    }

    // sonido del motor según la velocidad del jugador 1
    if (window.setEngineLevel) window.setEngineLevel(this.players[0].speed / MAX_SPEED);

    this._updateRivals(dt);
    if (!this.finished) this._updateAggression(dt);
    this._placeRacers();
    this._updateRetenes(dt);
    this._updateItems(dt);
    this._updateCoins(dt);
    this._updateProjectiles(dt);
    this._updateBananas(dt);
    this._updateFireworks(dt);
    this._updateDecor(dt);
    this._handleCollisions();

    for (const P of this.players) {
      if (P.finished) { P.finishTime += dt; this._updateFinishCamera(P); }
      else if (P.reten) this._updateRetenCamera(P);
      else this._updateCamera(P, 0.14);
    }
    this._updateHUD();
  }

  // Tras cruzar la meta: el kart sigue en marcha (crucero) y se centra
  _coastPlayer(P, dt) {
    P.speed += (MAX_SPEED * 0.72 - P.speed) * Math.min(1, dt * 0.8);
    P.lateral += (0 - P.lateral) * Math.min(1, dt * 1.5);
    P.heading += (0 - P.heading) * Math.min(1, dt * 6);
    P.ang = (P.ang || 0) * (1 - Math.min(1, dt * 3));
    P.steerYaw = -(P.ang || 0);
    P.u += (P.speed * dt) / TRACK_LENGTH;
    if (P.u >= 1) P.u -= 1;
  }

  // Cámara de resultados: orbita alrededor del kart mostrando todos los ángulos
  _updateFinishCamera(P) {
    const px = P.kart.group.position.x;
    const py = P.kart.group.position.y;
    const pz = P.kart.group.position.z;
    const t = P.finishTime;
    const ang = t * 1.0;                 // giro continuo (frente, lados, atrás)
    const dist = 12;
    const h = 4.5 + Math.sin(t * 0.7) * 2.5;
    P.camera.position.set(px + Math.cos(ang) * dist, py + h, pz + Math.sin(ang) * dist);
    P.camera.lookAt(px, py + 2.2, pz);
  }

  // Panel de resultados finales
  _showResults() {
    const panel = document.getElementById("race-results");
    if (!panel) return;
    // por si alguien terminó dentro de un retén: corta audio y overlay
    if (window.stopReten) window.stopReten();
    for (const P of this.players) {
      P.reten = null;
      if (P.hud && P.hud.reten) P.hud.reten.classList.remove("show");
    }
    // Orden final combinando jugadores y rivales por progreso.
    // Los jugadores que terminaron cuentan como vueltas completas; se ordenan
    // entre sí por el orden en que cruzaron (finishOrder).
    const ranking = this.racers
      .map((r) => ({ r, progress: this._rankOf(r) }))
      .sort((a, b) => b.progress - a.progress);

    const listEl = document.getElementById("results-list");
    listEl.innerHTML = "";
    ranking.forEach((e, i) => {
      const me = e.r.isPlayer;
      const row = document.createElement("div");
      row.className = "results-row" + (me ? " me" : "");
      const face = e.r.character.photo;
      const name = e.r.character.name;
      const tag = me && this.players.length > 1 ? ` <b>P${e.r.index + 1}</b>` : "";
      row.innerHTML = `<span class="rr-pos">${i + 1}º</span><img src="${face}" /><span>${name}${tag}</span>`;
      listEl.appendChild(row);
      if (me) e.r.place = i + 1;
    });
    const placeEl = document.getElementById("results-place");
    placeEl.textContent = this.players.length > 1
      ? this.players.map((P) => `P${P.index + 1}: ${P.place}º`).join("   ")
      : `${this.players[0].place}º LUGAR`;
    // Online: una sola vista -> muestra TU puesto y el aviso del campeonato.
    if (this.net) {
      const li = this.net.localIndex;
      placeEl.textContent = `${this.players[li].place}º LUGAR`;
      const hint = panel.querySelector(".results-hint");
      if (hint) hint.textContent = this.net.role === "host"
        ? "A / ENTER: clasificación"
        : "Esperando al anfitrión…";
    }
    panel.classList.add("show");

    // Orden final (para el acumulado del Grand Prix)
    this.finalOrder = ranking.map((e) => ({
      id: e.r.character.id, name: e.r.character.name,
      photo: e.r.character.photo, isPlayer: !!e.r.isPlayer,
    }));
    if (this.onFinish) this.onFinish(this.finalOrder, this.players[0].place);
  }

  // Colisiones arcade: "pum" al golpear (un solo impulso), se separan y frenan.
  // Unificado: todos contra todos (jugador↔jugador, jugador↔rival, rival↔rival).
  _handleCollisions() {
    const R = 3.2;            // radio de choque entre carros
    const rs = this.racers;
    for (let i = 0; i < rs.length; i++) {
      for (let j = i + 1; j < rs.length; j++) {
        const a = rs[i], b = rs[j];
        if (!a.xz || !b.xz) continue;
        const dx = b.xz.x - a.xz.x, dz = b.xz.z - a.xz.z;
        const d = Math.hypot(dx, dz);
        const key = i + "-" + j;
        if (d > 0.001 && d < R) {
          const overlap = R - d;
          const dir = Math.sign(a.lateral - b.lateral) || (i % 2 ? 1 : -1);
          // el más pesado se mueve menos y empuja más
          const wa = this._stats(a).weight, wb = this._stats(b).weight;
          a.lateral += dir * overlap * (wb / (wa + wb));
          b.lateral -= dir * overlap * (wa / (wa + wb));
          if (!this._contacts.has(key)) {          // instante del golpe
            this._contacts.add(key);
            this._onBump(a, b);
          }
        } else {
          this._contacts.delete(key);
        }
      }
    }
  }

  // Resuelve un choque recién iniciado entre dos corredores
  _onBump(a, b) {
    if (a.ghost > 0 || b.ghost > 0) return;          // el fantasma no choca
    const aStar = a.star > 0 || a.didi > 0;
    const bStar = b.star > 0 || b.didi > 0;
    const involvesPlayer = a.isPlayer || b.isPlayer;
    if (aStar && !bStar) { this._bumpVictim(b); this._bumpShake(a); this._ouch(b, a); }
    else if (bStar && !aStar) { this._bumpVictim(a); this._bumpShake(b); this._ouch(a, b); }
    else {
      // choque normal: ambos frenan; el más liviano frena más y sale empujado
      this._bumpSlow(a, b); this._bumpSlow(b, a);
      this._bumpShake(a); this._bumpShake(b);
    }
    if (involvesPlayer) {
      if (window.playBump) window.playBump();
      if (window.playCrash) window.playCrash(0);
    }
  }

  _bumpSlow(r, other) {
    // f > 1: el otro pesa más que yo (me frena y me empuja más)
    const f = other ? Math.max(0.4, Math.min(1.6, this._stats(other).weight / this._stats(r).weight)) : 1;
    if (r.isPlayer) r.speed *= Math.max(0.2, 1 - 0.5 * f);
    else { r.speed *= Math.max(0.3, 1 - 0.4 * f); r.bumpTimer = 0.4; }
    if (other && f > 1.25) {
      // empujón extra hacia afuera (lo saca de su línea)
      const dir = Math.sign(r.lateral - other.lateral) || 1;
      r.lateral += dir * (f - 1) * 2.2;
      if (r.isPlayer) r.shake = Math.max(r.shake || 0, 0.2);
    }
  }
  _bumpVictim(r) {               // golpeado por una estrella: sale girando
    if (r.isPlayer) this._hitPlayer(r, 1.2);
    else this._spinOut(r, 1.4);
  }
  _bumpShake(r) { if (r.isPlayer) r.shake = Math.max(r.shake || 0, 0.12); }

  _updateIntro(dt) {
    this._placeRacers();            // karts quietos en la parrilla

    if (this.phase === "introFront") {
      for (const P of this.players) this._introFrontCam(P);
      this.startLights.visible = false;
      this._setMessage("");
      if (this.phaseTime >= this.INTRO_FRONT) { this.phase = "introBack"; this.phaseTime = 0; }

    } else if (this.phase === "introBack") {
      for (const P of this.players) this._introBackCam(P);
      if (this.phaseTime >= this.INTRO_BACK) {
        this.phase = "lights"; this.phaseTime = 0; this.lightLevel = 0;
        this.startLights.visible = true;
      }

    } else if (this.phase === "lights") {
      // SEMÁFORO flotante: rojo -> amarillo -> verde
      for (const P of this.players) this._updateCamera(P, 0.14);  // ya en posición de juego
      this._billboardLights();
      const step = Math.floor(this.phaseTime / this.LIGHT_STEP);
      if (step === 0) this._setStartLights(1);        // rojo
      else if (step === 1) this._setStartLights(2);   // rojo + amarillo
      else {
        this._setStartLights(3);                       // verde -> ¡arranca!
        this.phase = "racing";
        this.started = true;
        if (window.playRaceStart) window.playRaceStart();  // audio de arranque
        if (window.startEngine) window.startEngine();       // motor de los carros
        this._setMessage("¡YA!");
        setTimeout(() => { if (!this.finished) this._setMessage(""); }, 700);
        setTimeout(() => { if (this.startLights) this.startLights.visible = false; }, 500);
      }
    }
  }

  // TOMA DE FRENTE: cámara delante del kart, mirándolo, con paneo lento
  _introFrontCam(P) {
    const f = P.pos; const g = P.kart.group.position;
    const t = this.phaseTime / this.INTRO_FRONT;
    const ang = -0.9 + t * 1.8;   // orbita suave por el frente
    const dist = 12;
    P.camera.position.set(
      g.x + f.tangent.x * dist + f.normal.x * Math.sin(ang) * 6,
      g.y + 3.4,
      g.z + f.tangent.z * dist + f.normal.z * Math.sin(ang) * 6
    );
    P.camera.lookAt(g.x, g.y + 2.3, g.z);
  }

  // TOMA DE ATRÁS: cámara baja detrás que sube a la posición de juego
  _introBackCam(P) {
    const f = P.pos; const g = P.kart.group.position;
    const t = Math.min(1, this.phaseTime / this.INTRO_BACK);
    const back = 7 + t * 4, height = 2 + t * 4;
    P.camera.position.set(g.x - f.tangent.x * back, g.y + height, g.z - f.tangent.z * back);
    P.camera.lookAt(g.x + f.tangent.x * 6, g.y + 2.2, g.z + f.tangent.z * 6);
    P.camPos.copy(P.camera.position);
    P.camLook.set(g.x + f.tangent.x * 14, g.y + 2.2, g.z + f.tangent.z * 14);
  }

  _billboardLights() {
    if (!this.startLights) return;
    const cam = this.players[0].camera;
    this.startLights.rotation.y = Math.atan2(
      cam.position.x - this.startLights.position.x,
      cam.position.z - this.startLights.position.z
    );
  }

  // Termina el derrape: si se cargó lo suficiente, da un turbo
  _endDrift(P) {
    const t = P.drift ? P.drift.t : 0;
    P.drift = null;
    const lvl = t >= DRIFT_T2 ? 2 : t >= DRIFT_T1 ? 1 : 0;
    if (!lvl) return;
    P.boost = Math.max(P.boost || 0, lvl === 2 ? 1.3 : 0.7);
    P.speed = Math.max(P.speed, MAX_SPEED * (lvl === 2 ? 1.2 : 1.1));
    if (window.playPowerUse) window.playPowerUse();
    this._setMessage(lvl === 2 ? "¡SÚPER DERRAPE!" : "¡DERRAPE!", P);
    clearTimeout(P._driftMsg);
    P._driftMsg = setTimeout(() => { if (this.running && !P.finished) this._setMessage("", P); }, 700);
  }

  _updatePlayer(P, dt) {
    // RETÉN DE LA PATRIA: si está retenido, se queda quieto mientras suena el
    // audio del policía y la cámara hace zoom. Se libera al terminar.
    if (P.reten) {
      P.reten.t += dt;
      P.speed = 0;
      if (P.reten.t >= P.reten.dur) this._endReten(P);
      return;
    }
    if (P.retenCd > 0) P.retenCd -= dt;

    const inp = this._readInput(P);
    const accel = inp.accel, brake = inp.brake, left = inp.left, right = inp.right;
    const boosting = P.boost > 0 || P.star > 0;
    const S = this._stats(P);
    let maxSpeed = MAX_SPEED * S.speed * (1 + (P.coins || 0) * COIN_BONUS);   // monedas: un poquito más rápido
    if (boosting) maxSpeed = MAX_SPEED * 1.5 * S.speed;
    if (P.slow > 0) maxSpeed *= 0.5;   // rempálago / bandeja paisa de otro jugador
    const didi = P.didi > 0;
    if (didi) { maxSpeed = MAX_SPEED * DIDI_SPEED; P.speed = maxSpeed; P.drift = null; }

    // ----- DERRAPE: freno + giro a buena velocidad. Mientras más dure, más
    // turbo da al soltar el freno (chispas blancas -> azules -> naranjas) -----
    const steerDir = (right ? 1 : 0) - (left ? 1 : 0);
    if (!didi && !P.drift && brake && steerDir !== 0 && P.speed > MAX_SPEED * 0.45 && !P.air) {
      P.drift = { dir: steerDir, t: 0 };
    }
    if (P.drift && (!brake || P.speed < MAX_SPEED * 0.3 || P.playerSpin > 0 || P.slow > 0)) this._endDrift(P);
    const drifting = !!P.drift;

    if (boosting) P.speed += ACCEL * 1.6 * S.accel * dt;
    else if (drifting) P.speed -= 6 * dt;          // el derrape casi no frena
    else if (accel) P.speed += ACCEL * S.accel * dt;
    else if (brake) P.speed -= BRAKE * dt;
    else P.speed -= ACCEL * 0.45 * dt;
    P.speed = Math.max(0, Math.min(maxSpeed, P.speed));

    const speedPct = P.speed / MAX_SPEED;
    let steerInput = 0;
    if (left) steerInput -= 1;
    if (right) steerInput += 1;
    // volante suavizado (sin tirones al tocar la flecha)
    P.steerSm = (P.steerSm || 0) + (steerInput - (P.steerSm || 0)) * Math.min(1, dt * 10);
    let latInput = P.steerSm;
    if (drifting) {
      // derrapando: el carro se va hacia el lado del derrape; el volante abre o cierra
      latInput = P.drift.dir * 0.75 + steerInput * 0.45;
      P.drift.t += dt * (steerInput === P.drift.dir ? 1.5 : 0.9);
    }
    // ===== MANEJO LIBRE: el carro va hacia donde APUNTA =====
    // P.ang = hacia dónde apunta el carro respecto a la pista (+ = derecha).
    // El volante gira el carro; si la pista curva y no giras, la pista "se te va"
    // y terminas contra el muro. Sin imán que te lleve por el centro.
    const f0 = trackFrame(P.u);
    const f1 = trackFrame(P.u + CURVE_PROBE / TRACK_LENGTH);   // misma distancia en cualquier pista
    const curveAmt = f1.tangent.clone().sub(f0.tangent).dot(f0.normal);
    if (P.ang == null) P.ang = 0;
    if (didi) {
      // piloto automático: el hipopótamo va solito por el centro de la pista
      P.lateral += (0 - P.lateral) * Math.min(1, dt * 2.5);
      P.ang += (0 - P.ang) * Math.min(1, dt * 4);
      latInput = 0; steerInput = 0;
    } else {
      const grip = Math.min(1, 0.15 + speedPct * 1.4);          // parado casi no gira
      let turn = latInput * TURN_RATE * S.handling * grip;
      if (drifting) turn = (P.drift.dir * 0.45 + steerInput * 0.4) * TURN_RATE * grip;   // derrape: gira solo, el volante lo abre o lo cierra
      P.ang += turn * dt;
      // la pista curva: lo que avanzas sin girar te deja apuntando hacia afuera
      P.ang -= (curveAmt / CURVE_PROBE) * P.speed * Math.cos(P.ang) * dt;
      // auto-alineado MUY suave solo si sueltas el volante (no te mete en la curva)
      if (steerInput === 0 && !drifting) P.ang -= P.ang * Math.min(1, dt * SELF_ALIGN);
      P.ang = Math.max(-1.1, Math.min(1.1, P.ang));
      P.lateral += Math.sin(P.ang) * P.speed * dt;
      if (drifting) P.lateral += P.drift.dir * -0.12 * P.speed * dt * 0.35;   // el derrape patina un poquito hacia afuera
    }

    // REBOTE contra el muro (velocidad lateral que se apaga sola)
    if (P.wallKick) {
      P.lateral += P.wallKick * dt;
      P.wallKick *= Math.max(0, 1 - dt * 4);
      if (Math.abs(P.wallKick) < 0.3) P.wallKick = 0;
    }
    if (P.wallCd > 0) P.wallCd -= dt;
    // FUERA DEL ASFALTO (el borde de la pista): frena como pasto
    if (!didi && !P.air && Math.abs(P.lateral) > ROAD_HALF - 0.3 && P.star <= 0) {
      const cap = MAX_SPEED * 0.62 * S.speed;
      if (P.speed > cap) P.speed = Math.max(cap, P.speed - BRAKE * 0.9 * dt);
      P.shake = Math.max(P.shake, 0.025);
    }
    // MURO SÓLIDO: chocar de frente frena en seco y rebota hacia la pista;
    // ir raspando la valla va frenando.
    const LIMIT = ROAD_HALF + 1.5;
    if (P.lateral > LIMIT || P.lateral < -LIMIT) {
      const side = P.lateral > 0 ? 1 : -1;
      P.lateral = side * LIMIT;
      if (P.speed > MAX_SPEED * 0.3 && !(P.wallCd > 0) && !didi) {
        const hard = P.star > 0 ? 0.85 : 0.55 + 0.15 * Math.max(0, Math.min(1, (S.weight || 1) - 0.7));  // los pesados pierden menos
        P.speed *= hard;
        P.wallKick = -side * (14 + 14 * speedPct);   // rebote hacia adentro
        P.ang = -side * Math.abs(P.ang || 0) * 0.35;   // sale apuntando de vuelta a la pista
        P.wallCd = 0.6;
        P.shake = Math.max(P.shake, 0.22);
        P.drift = null;                              // el choque corta el derrape (sin turbo)
        if (window.playBump) window.playBump();
      } else if (P.speed > MAX_SPEED * 0.3) {
        P.speed -= BRAKE * 0.5 * dt;                // raspando la valla
        if ((P.ang || 0) * side > 0) P.ang *= 0.85;   // la valla endereza el carro
        P.shake = Math.max(P.shake, 0.06);
      }
    }
    // inclinación del cuerpo (lean) hacia la curva, más marcada.
    // Nota: signo invertido para que el banqueo y el ángulo coincidan con el
    // sentido real del giro (izquierda = se angula a la izquierda en pantalla).
    P.heading += ((-steerInput * 0.5 * speedPct) - P.heading) * Math.min(1, dt * 8);

    // GIRO VISUAL (yaw): el kart se angula al volante, como un carro de verdad
    const targetYaw = P.drift   // (el choque contra el muro puede cortar el derrape en este mismo cuadro)
      ? -P.drift.dir * 0.6 - (P.ang || 0) - steerInput * 0.1      // de lado, como en un derrape
      : -(P.ang || 0) - steerInput * 0.12 * speedPct;              // apunta hacia donde va
    P.steerYaw = (P.steerYaw || 0) + (targetYaw - (P.steerYaw || 0)) * Math.min(1, dt * 8);
    // ruedas delanteras giran con el volante
    P.wheelSteer = (P.wheelSteer || 0) + (-steerInput * 0.55 - (P.wheelSteer || 0)) * Math.min(1, dt * 12);

    // ----- RAMPAS-PANEL: al cruzar una rampa, SALTO PEQUEÑO + impulso -----
    if (P.air) {
      P.air.t += dt;
      if (P.air.t >= P.air.dur) {             // aterriza
        P.air = null;
        P.shake = Math.max(P.shake, 0.08);
      }
    }
    const ramps = this.world.features && this.world.features.ramps;
    if (ramps && !P.air) {
      const prevU = P._lastU ?? P.u;
      const nextU = P.u + (P.speed * dt) / TRACK_LENGTH;
      for (const ru of ramps) {
        if (this._crossedU(prevU, nextU, ru) && P.speed > MAX_SPEED * 0.3) {
          // SALTO + TURBO: la rampa lanza el carro y le da un impulso
          const vy = 14, g = 40;                    // salto un poco más alto (~2.4)
          P.air = { t: 0, dur: (2 * vy) / g, vy, g };
          P.boost = Math.max(P.boost, 1.3);
          P.speed = Math.max(P.speed, MAX_SPEED * 1.1);
          if (!this.net || P === this.players[this.net.localIndex]) this._setMessage("🚀 ¡TURBO!", P);
          setTimeout(() => { if (P.hud && P.hud.message && P.hud.message.textContent === "🚀 ¡TURBO!") this._setMessage("", P); }, 700);
          if (window.playPowerUse) window.playPowerUse();
          break;
        }
      }
    }
    P._lastU = P.u;

    P.u += (P.speed * Math.cos(P.ang || 0) * dt) / TRACK_LENGTH;
    if (P.u >= 1) {
      P.u -= 1;
      // El invitado prediciendo su kart NO cuenta vueltas ni cruza meta: eso lo
      // decide el host (autoritativo) y llega por snapshot.
      if (this._predicting) { P._lastU = P.u; return; }
      P.lap += 1;
      if (P.lap > this.totalLaps) {
        P.finished = true;
        P.lap = this.totalLaps;
        P.finishTime = 0;
        P.finishOrder = ++this._finishSeq;
        this._setMessage("¡META!", P);
        setTimeout(() => { if (P.finished) this._setMessage("", P); }, 1200);
        if (this.net) {
          // Online: cada quien ve sus resultados al cruzar SU meta; el host
          // sigue simulando para los que aún corren (no detiene la partida).
          if (P === this.players[this.net.localIndex] && !this._resultsShown) {
            this._resultsShown = true;
            this._showResults();
          }
        } else if (this.players.every((q) => q.finished)) {
          // Offline: los resultados salen cuando TODOS los humanos cruzaron.
          this.finished = true;
          this.phase = "finished";
          this._showResults();
        }
      }
    }
  }

  _updateRivals(dt) {
    // referencia de "goma elástica": el humano que va más adelante
    const playerProg = Math.max(...this.players.map((P) => (P.lap - 1) + P.u));
    for (const r of this.rivals) {
      if (r.favLane == null) { r.favLane = [-10, 0, 10][(Math.random() * 3) | 0]; r.dodgeSkill = 0.45 + Math.random() * 0.45; }
      // RETÉN DE LA PATRIA: el bot se queda quieto hasta que lo sueltan
      if (r.reten) {
        r.reten.t += dt;
        r.speed = 0;
        if (r.reten.t >= r.reten.dur) { r.reten = null; r.retenCd = 4.0; }
        r.progress = r.laps + r.u;
        continue;
      }
      if (r.retenCd > 0) r.retenCd -= dt;
      // velocidad objetivo = más alta que el jugador, pero frenando en curvas
      const f0 = trackFrame(r.u);
      const f1 = trackFrame(r.u + CURVE_PROBE / TRACK_LENGTH);
      const curve = Math.abs(f1.tangent.clone().sub(f0.tangent).dot(f0.normal));
      const curveSlow = Math.max(0.92, 1 - curve * 4); // casi no frenan en curva
      const RS = this._stats(r);
      let target = MAX_SPEED * r.skill * RS.speed * curveSlow * (1 + (r.coins || 0) * COIN_BONUS);

      // "goma elástica": el rival que va detrás del jugador acelera para
      // alcanzarlo; el que va muy adelante se modera. Carrera siempre peleada.
      const behind = playerProg - (r.progress ?? (r.laps + r.u));
      const D = this.difficulty;
      const rubber = 1 + Math.max(D.rubberMin, Math.min(D.rubberMax, behind * 0.9));
      target *= rubber;
      if (r.bumpTimer > 0) { r.bumpTimer -= dt; target *= 0.45; }
      // efectos de poderes
      if (r.spin > 0)   { r.spin -= dt;   target *= 0.15; r.spinAngle = (r.spinAngle || 0) + dt * 14; }
      if (r.slow > 0)   { r.slow -= dt;   target *= 0.5; }
      if (r.shrink > 0) { r.shrink -= dt; target *= 0.75; }
      if (r.boost > 0)  { r.boost -= dt;  target *= 1.45; }
      if (r.star > 0) r.star -= dt;
      if (r.ghost > 0) r.ghost -= dt;
      if (r.didi > 0) { r.didi -= dt; r.spin = 0; r.speed = target = MAX_SPEED * DIDI_SPEED; }

      // acelera/frena hacia el objetivo (misma dinámica que el jugador)
      if (r.speed < target) r.speed = Math.min(target, r.speed + ACCEL * RS.accel * dt);
      else r.speed = Math.max(target, r.speed - BRAKE * 0.6 * dt);

      // salto pequeño en rampas-panel (cosmético para el rival)
      const ramps = this.world.features && this.world.features.ramps;
      if (r.air) {
        r.air.t += dt;
        if (r.air.t >= r.air.dur) r.air = null;
      } else if (ramps) {
        const nextU = r.u + (r.speed * dt) / TRACK_LENGTH;
        for (const ru of ramps) {
          if (this._crossedU(r._lastU ?? r.u, nextU, ru) && r.speed > MAX_SPEED * 0.3) {
            r.air = { t: 0, dur: (2 * 12) / 42, vy: 12, g: 42 };
            r.boost = Math.max(r.boost || 0, 1.3);    // los bots también ganan turbo
            break;
          }
        }
      }
      r._lastU = r.u;

      // IA de línea: busca una trazada suave con leve vaivén
      r.wobble += dt * 0.7;
      const lane = r.didi > 0 ? null : this._rivalLane(r);
      const targetLat = lane != null ? lane : Math.sin(r.wobble + r.phase) * 4.5;
      r.lateral += ((r.didi > 0 ? 0 : targetLat) - r.lateral) * Math.min(1, dt * (r.didi > 0 ? 2.5 : 1.8));
      r.lateral = Math.max(-ROAD_HALF + 2, Math.min(ROAD_HALF - 2, r.lateral));
      // giro visual del rival hacia su trazada
      const rTarget = Math.max(-0.4, Math.min(0.4, (targetLat - r.lateral) * 0.1));
      r.steerYaw = (r.steerYaw || 0) + (rTarget - (r.steerYaw || 0)) * Math.min(1, dt * 5);

      r.u += (r.speed * dt) / TRACK_LENGTH;
      if (r.u >= 1) {
        r.u -= 1; r.laps += 1;
        if (!r.finished && r.laps >= this.totalLaps) {
          r.finished = true; r.finishOrder = ++this._finishSeq;
        }
      }
      r.progress = r.laps + r.u;

      // el rival usa su poder cuando vence su temporizador
      if (r.heldPower) {
        r.useTimer -= dt;
        if (r.useTimer <= 0) this._rivalUseItem(r);
      }
    }
  }

  // Al que va de PRIMERO siempre le tiran durísimo: cada pocos segundos un
  // rival que va detrás del líder le lanza un caparazón teledirigido.
  _updateAggression(dt) {
    const D = this.difficulty;
    this._aggroTimer = (this._aggroTimer ?? D.aggro[0] + 0.2) - dt;
    if (this._aggroTimer > 0) return;
    this._aggroTimer = D.aggro[0] + Math.random() * D.aggro[1];   // ataque al líder (más seguido en 150cc)

    // ¿quién va de primero? (cualquier corredor, humano o rival)
    let leader = null, leaderProg = -Infinity;
    for (const r of this.racers) {
      const rp = this._rankOf(r);
      if (rp > leaderProg) { leaderProg = rp; leader = r; }
    }

    // sólo disparan los rivales que van por detrás del líder
    const shooters = this.rivals.filter(
      (r) => r !== leader && this._rankOf(r) < leaderProg && !r.spin
    );
    if (!shooters.length) return;
    const shooter = shooters[(Math.random() * shooters.length) | 0];
    const kind = Math.random() < D.blueChance ? "azul" : "rojo";  // azul = castigo seguro al líder
    this._launchShellFrom(kind, shooter, leader);
  }

  _placeRacers() {
    // TOPE DURO definitivo: ni el jugador ni los rivales pueden pasar la valla,
    // pase lo que pase (choques, centrífuga, etc.). Es la única fuente de verdad.
    const WALL = ROAD_HALF + 1.2;

    // jugadores
    for (const P of this.players) {
      P.lateral = Math.max(-WALL, Math.min(WALL, P.lateral));
      const pf = trackFrame(P.u);
      const px = pf.pos.x + pf.normal.x * P.lateral;
      const pz = pf.pos.z + pf.normal.z * P.lateral;
      P.kart.group.position.set(px, pf.pos.y + this._airHeight(P.air), pz);
      const yaw = Math.atan2(pf.tangent.x, pf.tangent.z);
      // trompo al recibir un impacto + giro del volante (yaw) para que se sienta carro
      P.kart.group.rotation.y = yaw + (P.steerYaw || 0) + (P.playerSpin > 0 ? (P.playerSpinAngle || 0) : 0);
      P.kart.group.rotation.z = P.heading;   // banqueo hacia el lado del giro
      // destello de la superestrella (invencible) o encogido por rempálago
      let scl = P.star > 0 ? 1 + Math.abs(Math.sin(this.raceTime * 20)) * 0.12 : 1;
      if (P.shrink > 0) scl *= 0.5;
      P.kart.group.scale.setScalar(scl);
      P.kart.wheels.forEach((w, i) => {
        w.rotation.x += P.speed * 0.03;
        if (i < 2) w.rotation.y = P.wheelSteer || 0;   // ruedas delanteras giran
      });
      P.pos = pf;
      P.xz = { x: px, z: pz };
      P.progress = (P.lap - 1) + P.u;
      this._animateDriver(P.kart, {
        steer: P.steerYaw, spin: P.playerSpin > 0, finished: P.finished,
        finishOrder: P.finishOrder, boost: P.boost > 0, speed: P.speed,
        frozen: (P.frozenUntil || 0) > this.raceTime, didi: P.didi > 0, ghost: P.ghost > 0,
        drift: P.drift ? (P.drift.t >= DRIFT_T2 ? 3 : P.drift.t >= DRIFT_T1 ? 2 : 1) : 0,
      });
    }

    // rivales
    for (const r of this.rivals) {
      r.lateral = Math.max(-WALL, Math.min(WALL, r.lateral));  // tampoco pasan la valla
      const f = trackFrame(r.u);
      const x = f.pos.x + f.normal.x * r.lateral;
      const z = f.pos.z + f.normal.z * r.lateral;
      r.kart.group.position.set(x, f.pos.y + this._airHeight(r.air), z);
      r.kart.group.rotation.y = Math.atan2(f.tangent.x, f.tangent.z) + (r.steerYaw || 0) + (r.spin > 0 ? (r.spinAngle || 0) : 0);
      const scl = r.shrink > 0 ? 0.5 : 1;
      r.kart.group.scale.setScalar(scl);
      for (const w of r.kart.wheels) w.rotation.x += r.speed * 0.03;
      r.xz = { x, z };
      // Progreso del rival SIEMPRE definido (también en la parrilla/intro, antes
      // de que corra _updateRivals): si no, en la salida su progreso es undefined
      // (se lee como 0) y la posición inicial del jugador sale mal y cambia al
      // arrancar. Con esto la posición de salida es estable y la real de la parrilla.
      r.progress = r.laps + r.u;
      this._animateDriver(r.kart, {
        steer: r.steerYaw, spin: r.spin > 0, finished: r.finished,
        finishOrder: r.finishOrder, boost: r.boost > 0, speed: r.speed,
        frozen: (r.frozenUntil || 0) > this.raceTime, didi: r.didi > 0, ghost: r.ghost > 0,
      });
    }
  }

  // Hipopótamo Didi encima del kart y kart transparente cuando es fantasma
  _kartPowerLook(kart, st) {
    const A = kart.anim;
    if (st.didi && !A.didiSprite && this.didiRideTex) {
      const m = new THREE.SpriteMaterial({ map: this.didiRideTex, transparent: true, depthWrite: false });
      A.didiSprite = new THREE.Sprite(m);
      A.didiSprite.scale.set(5.2, 5.2, 1);
      A.didiSprite.position.set(0, 3.6, 0);
      kart.group.add(A.didiSprite);
    }
    if (A.didiSprite) {
      A.didiSprite.visible = !!st.didi;
      if (st.didi) A.didiSprite.material.rotation = Math.sin(performance.now() / 90) * 0.12;
    }
    if (st.ghost && !A.chirSprite && this.chirreteRideTex) {
      const m = new THREE.SpriteMaterial({ map: this.chirreteRideTex, transparent: true, depthWrite: false });
      A.chirSprite = new THREE.Sprite(m);
      A.chirSprite.scale.set(4.6, 4.6, 1);
      A.chirSprite.position.set(0, 3.6, 0);
      kart.group.add(A.chirSprite);
    }
    if (A.chirSprite) {
      A.chirSprite.visible = !!st.ghost;
      if (st.ghost) A.chirSprite.position.y = 3.6 + Math.sin(performance.now() / 180) * 0.25;
    }
    const ghost = false;   // ya no se vuelve transparente: aparece la foto del chirrete
    if (ghost || A.ghostOn) {
      kart.group.traverse((o) => {
        const m = o.material;
        if (!m || Array.isArray(m) || o === A.didiSprite) return;
        if (!o.userData.ownMat) {
          o.material = m.clone();
          o.userData.ownMat = true;
          o.userData.baseOp = m.opacity;
          o.userData.baseTr = m.transparent;
        }
        const mm = o.material;
        if (ghost) {
          mm.transparent = true;
          mm.opacity = o.userData.baseOp * (0.28 + Math.abs(Math.sin(performance.now() / 160)) * 0.12);
        } else {
          mm.transparent = o.userData.baseTr;
          mm.opacity = o.userData.baseOp;
        }
      });
      A.ghostOn = ghost;
    }
  }

  // Anima al piloto: mira hacia la curva, se inclina, saluda en la intro,
  // se asusta cuando le pegan y celebra (o se lamenta) al llegar a la meta.
  //   st = { steer, spin, finished, finishOrder, boost, speed }
  _animateDriver(kart, st) {
    const A = kart && kart.anim;
    if (!A) return;
    this._kartPowerLook(kart, st);
    const t = performance.now() / 1000 + A.seed;
    const k = 0.18;                        // suavizado por frame
    const lerp = (key, target, f = k) => { A[key] += (target - A[key]) * f; };
    const steer = Math.max(-0.5, Math.min(0.5, st.steer || 0));
    const intro = this.phase === "introFront" || this.phase === "introBack" || this.phase === "lights";

    // valores por defecto: manejando
    let hy = steer * 1.6, hx = 0, tz = -steer * 0.5, tx = 0;
    let lx = A.restX, lz = -A.restZ, rx = A.restX, rz = A.restZ, bob = 0;
    const spd = Math.min(1, (st.speed || 0) / MAX_SPEED);
    bob = Math.sin(t * 18) * 0.025 * spd;            // vibración de la balinera
    if (st.boost) { tx = -0.25; hx = -0.15; }        // el turbo lo echa para atrás

    if (st.spin) {
      // ¡le pegaron! brazos arriba, cabeza que bailotea
      lx = -2.7; lz = -0.6 - Math.sin(t * 20) * 0.3;
      rx = -2.7; rz = 0.6 + Math.sin(t * 20) * 0.3;
      hy = Math.sin(t * 14) * 0.6; hx = Math.sin(t * 9) * 0.2;
      tz = Math.sin(t * 12) * 0.15;
    } else if (st.finished) {
      if ((st.finishOrder || 99) <= 3) {
        // podio: celebra con los dos brazos y saltito
        lx = -2.9; lz = -0.3 - Math.sin(t * 8) * 0.35;
        rx = -2.9; rz = 0.3 + Math.sin(t * 8) * 0.35;
        hy = Math.sin(t * 3) * 0.3; hx = -0.2;
        bob = Math.abs(Math.sin(t * 6)) * 0.18;
      } else {
        // llegó de último: cabeza gacha
        hx = 0.45; hy = Math.sin(t * 1.5) * 0.15; tx = 0.15;
      }
    } else if (intro) {
      // saludo al público antes del semáforo (brazo derecho)
      rx = -2.6; rz = 0.35 + Math.sin(t * 9) * 0.45;
      hy = Math.sin(t * 1.3) * 0.35;
    }

    lerp("hy", hy); lerp("hx", hx); lerp("tz", tz, 0.12); lerp("tx", tx, 0.12);
    lerp("lx", lx, 0.22); lerp("lz", lz, 0.22); lerp("rx", rx, 0.22); lerp("rz", rz, 0.22);
    lerp("bob", bob, 0.3);
    A.head.rotation.set(A.hx, A.hy, 0);
    A.torso.rotation.set(A.tx, 0, A.tz);
    A.armL.rotation.set(A.lx, 0, A.lz);
    A.armR.rotation.set(A.rx, 0, A.rz);
    if (A.prop) A.prop.rotation.z += 0.35 + spd * 0.6;   // la hélice de la avioneta
    if (A.legs) {                                         // la mula camina / trota
      const ph = t * (4 + spd * 10);
      A.legs.forEach((lg, i) => { lg.rotation.x = Math.sin(ph + (i === 0 || i === 3 ? 0 : Math.PI)) * 0.55 * Math.max(0.15, spd); });
    }
    if (A.flames) {
      const on = !!st.boost;
      for (const f of A.flames) {
        f.visible = on;
        if (on) f.scale.set(1, 1, 0.8 + Math.random() * 0.6);
      }
    }
    if (A.ice) A.ice.visible = !!st.frozen;
    if (A.sparks) {
      const lvl = st.drift || 0;
      const col = lvl >= 3 ? 0xff8a1d : lvl === 2 ? 0x3fa9ff : 0xfff6d0;
      for (const sp of A.sparks) {
        sp.visible = lvl > 0;
        if (lvl > 0) {
          sp.material.color.setHex(col);
          const sc = (lvl >= 2 ? 1.6 : 1.0) * (0.7 + Math.random() * 0.6);
          sp.scale.set(sc, sc, 1);
        }
      }
    }
    if (A.flag) A.flag.rotation.y = Math.PI / 2 + Math.sin(t * 7) * 0.25 * (0.3 + spd);
    A.driver.position.y = (A.driver.userData.baseY ?? (A.driver.userData.baseY = A.driver.position.y)) + A.bob;
  }

  _updateCamera(P, lerp) {
    const f = P.pos;
    const back = 11, height = 6, look = 14;
    const px = P.kart.group.position.x;
    const py = P.kart.group.position.y;
    const pz = P.kart.group.position.z;
    // la cámara mira hacia donde apunta el carro (no pegada a la pista)
    const yaw = Math.atan2(f.tangent.x, f.tangent.z) - (P.ang || 0) * 0.75;
    const tx = Math.sin(yaw), tz = Math.cos(yaw);
    const targetPos = new THREE.Vector3(px - tx * back, py + height, pz - tz * back);
    const targetLook = new THREE.Vector3(px + tx * look, py + 2.2, pz + tz * look);
    P.camPos.lerp(targetPos, lerp);
    P.camLook.lerp(targetLook, lerp);
    P.camera.position.copy(P.camPos);
    if (P.shake > 0) {
      P.camera.position.x += (Math.random() - 0.5) * P.shake * 1.6;
      P.camera.position.y += (Math.random() - 0.5) * P.shake * 1.6;
    }
    P.camera.lookAt(P.camLook);
  }

  _updateHUD() {
    const t = this.raceTime;
    const m = Math.floor(t / 60);
    const s = Math.floor(t % 60);
    const cs = Math.floor((t * 100) % 100);
    const timeStr = `${m}'${String(s).padStart(2, "0")}"${String(cs).padStart(2, "0")}`;

    // ranking global (todos los corredores) por progreso
    const ranking = this.racers
      .map((r) => ({ r, progress: this._rankOf(r) }))
      .sort((a, b) => b.progress - a.progress);

    const suffix = ["th", "st", "nd", "rd"];
    for (const P of this.players) {
      const h = P.hud; if (!h) continue;
      h.lap.textContent = `LAP ${Math.min(P.lap, this.totalLaps)}/${this.totalLaps}`;
      h.time.textContent = timeStr;

      let place = 1;
      ranking.forEach((entry, i) => {
        const slot = h.posSlots[i]; if (!slot) return;
        slot.querySelector(".pos-num").textContent = i + 1;
        slot.querySelector(".pos-face").src = entry.r.character.photo;
        const mine = entry.r === P;
        slot.classList.toggle("is-player", mine);
        if (mine) place = i + 1;
      });

      const ord = (place % 10 < 4 && Math.floor(place / 10) !== 1) ? suffix[place % 10] : "th";
      h.place.innerHTML = `${place}<span>${ord}</span>`;

      this._drawMinimap(P, ranking);
    }
  }

  _drawMinimap(P) {
    const cv = P.hud && P.hud.minimap;
    if (!cv) return;
    const ctx = cv.getContext("2d");
    const W = cv.width, H = cv.height;
    ctx.clearRect(0, 0, W, H);
    const b = this.miniBounds;
    const pad = 14;
    const sx = (W - pad * 2) / (b.maxX - b.minX);
    const sz = (H - pad * 2) / (b.maxZ - b.minZ);
    const sc = Math.min(sx, sz);
    const toXY = (x, z) => [pad + (x - b.minX) * sc, pad + (z - b.minZ) * sc];

    ctx.strokeStyle = "rgba(255,255,255,0.9)";
    ctx.lineWidth = 5;
    ctx.beginPath();
    this.miniPts.forEach((p, i) => {
      const [X, Y] = toXY(p.x, p.z);
      if (i === 0) ctx.moveTo(X, Y); else ctx.lineTo(X, Y);
    });
    ctx.stroke();

    // los demás corredores
    for (const r of this.racers) {
      if (r === P || !r.xz) continue;
      const [X, Y] = toXY(r.xz.x, r.xz.z);
      ctx.fillStyle = r.character.color || "#fff";
      ctx.beginPath(); ctx.arc(X, Y, 4, 0, Math.PI * 2); ctx.fill();
    }
    // este jugador (punto grande con borde)
    if (P.xz) {
      const [X, Y] = toXY(P.xz.x, P.xz.z);
      ctx.fillStyle = "#fff";
      ctx.beginPath(); ctx.arc(X, Y, 6, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = "#000"; ctx.lineWidth = 2; ctx.stroke();
    }
  }
}
