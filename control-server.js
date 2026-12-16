// =============================================================================
//  Carlos Mario 64 — Servidor del control remoto por celular
//  -----------------------------------------------------------
//  Un único servidor Node SIN dependencias (solo módulos nativos) que:
//    1. Sirve el juego completo (index.html, js, css, imágenes, sonidos…).
//    2. Sirve la página del control en  /control
//    3. Hace de "relay" WebSocket: reenvía las pulsaciones del celular (pad)
//       al navegador del PC donde corre el juego (game).
//    4. Expone /whoami con la URL de red local para pintar el QR.
//
//  Arráncalo con:  node control-server.js
// =============================================================================

const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const os = require("os");

// Los archivos del juego viven en public/ (misma carpeta que sube Cloudflare).
// Si NO hay carpeta public/ (por ejemplo, porque se subió todo a la raíz del
// repositorio desde la página de GitHub), se sirve directamente desde la raíz.
const ROOT = fs.existsSync(path.join(__dirname, "public", "index.html"))
  ? path.join(__dirname, "public")
  : __dirname;
// Puerto por argumento (node control-server.js 8001) o variable PORT; si no, 8000.
const DEFAULT_PORT = parseInt(process.argv[2] || process.env.PORT || "8000", 10);

// ---------- Tipos MIME básicos ----------
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".mp3": "audio/mpeg",
  ".ogg": "audio/ogg",
  ".wav": "audio/wav",
  ".m4a": "audio/mp4",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
};

// ---------- IP de red local (para el QR) ----------
function getLocalIP() {
  const ifaces = os.networkInterfaces();
  // Preferimos rangos de red doméstica típicos.
  for (const name of Object.keys(ifaces)) {
    for (const net of ifaces[name]) {
      if (net.family === "IPv4" && !net.internal) {
        return net.address;
      }
    }
  }
  return "127.0.0.1";
}

// =============================================================================
//  SERVIDOR HTTP (archivos estáticos + rutas especiales)
// =============================================================================
const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://localhost");
  let pathname = decodeURIComponent(url.pathname);

  // Ruta especial: la página del control.
  if (pathname === "/control" || pathname === "/control/") {
    pathname = "/control.html";
  }

  // Ruta especial: ¿cuál es mi URL de red? (para el QR del juego)
  if (pathname === "/whoami") {
    const ip = getLocalIP();
    const port = server.address().port;
    res.writeHead(200, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    });
    res.end(JSON.stringify({ ip, port, control: `http://${ip}:${port}/control` }));
    return;
  }

  if (pathname === "/") pathname = "/index.html";

  // Resolución segura dentro de ROOT (evita salir de la carpeta del juego)
  const filePath = path.normalize(path.join(ROOT, pathname));
  if (!filePath.startsWith(ROOT)) {
    res.writeHead(403).end("Forbidden");
    return;
  }

  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("404 — no encontrado: " + pathname);
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      "Content-Type": MIME[ext] || "application/octet-stream",
      "Cache-Control": "no-store",
    });
    fs.createReadStream(filePath).pipe(res);
  });
});

// =============================================================================
//  RELAY WEBSOCKET (implementación mínima, sin librerías)
// =============================================================================
const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const clients = new Set(); // { socket, role: 'game' | 'pad' }

function wsAccept(key) {
  return crypto
    .createHash("sha1")
    .update(key + WS_GUID)
    .digest("base64");
}

// Codifica un texto como frame WebSocket del servidor (sin máscara).
function encodeFrame(text) {
  const payload = Buffer.from(text, "utf8");
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.from([0x81, len]);
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 127;
    header.writeUInt32BE(0, 2);
    header.writeUInt32BE(len, 6);
  }
  return Buffer.concat([header, payload]);
}

function sendTo(client, obj) {
  try {
    client.socket.write(encodeFrame(JSON.stringify(obj)));
  } catch (_) {}
}

// Reenvía SOLO a los clientes de la misma sala (room). Así dos PCs distintos
// que abran el juego a la vez (p.ej. en Render) no se pisan: cada uno tiene su
// propia sala y sus celulares solo controlan SU juego.
function broadcast(role, room, obj, except) {
  for (const c of clients) {
    if (c.role === role && c.room === room && c !== except) sendTo(c, obj);
  }
}

function countRole(role, room) {
  let n = 0;
  for (const c of clients) if (c.role === role && c.room === room) n++;
  return n;
}

// Asigna un "slot" de jugador (1 o 2) al celular que se conecta DENTRO de su
// sala: el primer celular libre es J1, el segundo J2. Un 3er celular comparte J1.
function assignSlot(room) {
  const used = new Set();
  for (const c of clients) if (c.role === "pad" && c.room === room && c.slot) used.add(c.slot);
  if (!used.has(1)) return 1;
  if (!used.has(2)) return 2;
  return 1;
}

// ---------- Multijugador ONLINE (rol "player"), igual que en worker.js ----------
// Cada "player" es un jugador con su propia pantalla. El host (menor pid) simula
// la carrera y manda el estado; los invitados mandan input y dibujan.
function players(room) {
  return [...clients]
    .filter((c) => c.role === "player" && c.room === room)
    .sort((a, b) => (a.pid || 0) - (b.pid || 0));
}

function assignPid(room) {
  const used = new Set(players(room).map((c) => c.pid));
  for (let p = 1; p <= 4; p++) if (!used.has(p)) return p;
  return null;
}

function hostSocket(room) {
  const ps = players(room);
  return ps.length ? ps[0] : null;
}

function rosterData(room) {
  const host = hostSocket(room);
  return players(room).map((c) => ({
    pid: c.pid, name: c.name || null, char: c.char || null, host: c === host,
  }));
}

function broadcastToPlayers(room, obj, except) {
  for (const c of players(room)) if (c !== except) sendTo(c, obj);
}

function broadcastRoster(room) {
  broadcastToPlayers(room, { t: "roster", players: rosterData(room) });
}

server.on("upgrade", (req, socket) => {
  const key = req.headers["sec-websocket-key"];
  if (!key) {
    socket.destroy();
    return;
  }
  socket.write(
    "HTTP/1.1 101 Switching Protocols\r\n" +
      "Upgrade: websocket\r\n" +
      "Connection: Upgrade\r\n" +
      "Sec-WebSocket-Accept: " + wsAccept(key) + "\r\n\r\n"
  );

  const client = { socket, role: null };
  clients.add(client);

  let buffer = Buffer.alloc(0);

  socket.on("data", (data) => {
    buffer = Buffer.concat([buffer, data]);
    // Procesa todos los frames completos que haya en el buffer.
    while (buffer.length >= 2) {
      const fin = (buffer[0] & 0x80) !== 0;
      const opcode = buffer[0] & 0x0f;
      const masked = (buffer[1] & 0x80) !== 0;
      let len = buffer[1] & 0x7f;
      let offset = 2;

      if (len === 126) {
        if (buffer.length < 4) return;
        len = buffer.readUInt16BE(2);
        offset = 4;
      } else if (len === 127) {
        if (buffer.length < 10) return;
        len = Number(buffer.readBigUInt64BE(2));
        offset = 10;
      }

      const maskLen = masked ? 4 : 0;
      if (buffer.length < offset + maskLen + len) return; // frame incompleto

      let payload;
      if (masked) {
        const mask = buffer.slice(offset, offset + 4);
        payload = Buffer.alloc(len);
        const body = buffer.slice(offset + 4, offset + 4 + len);
        for (let i = 0; i < len; i++) payload[i] = body[i] ^ mask[i & 3];
      } else {
        payload = buffer.slice(offset, offset + len);
      }
      buffer = buffer.slice(offset + maskLen + len);

      if (opcode === 0x8) {
        // close
        socket.end();
        return;
      } else if (opcode === 0x9) {
        // ping -> pong
        socket.write(Buffer.concat([Buffer.from([0x8a, 0x00])]));
        continue;
      } else if (opcode === 0x1 && fin) {
        handleMessage(client, payload.toString("utf8"));
      }
    }
  });

  const cleanup = () => {
    if (!clients.has(client)) return;
    const wasHost = client.role === "player" && hostSocket(client.room) === client;
    clients.delete(client);
    // Avisa a la otra parte (de la MISMA sala) que alguien se fue.
    if (client.role === "player") {
      // El socket ya salió de clients, así que el roster refleja el nuevo host.
      broadcastToPlayers(client.room, { t: "roster", players: rosterData(client.room), hostLeft: wasHost });
    } else if (client.role === "pad") {
      broadcast("game", client.room, { t: "presence", role: "pad", count: countRole("pad", client.room) });
    } else if (client.role === "game") {
      broadcast("pad", client.room, { t: "presence", role: "game", count: countRole("game", client.room) });
    }
  };
  socket.on("close", cleanup);
  socket.on("error", cleanup);
  socket.on("end", cleanup);
});

function handleMessage(client, raw) {
  let msg;
  try {
    msg = JSON.parse(raw);
  } catch (_) {
    return;
  }

  if (msg.t === "hello") {
    // Sala: la manda el juego (QR) y el celular (desde el parámetro ?room=).
    // Sin sala válida van todos a "default" (compatibilidad hacia atrás).
    client.room =
      typeof msg.room === "string" && msg.room.trim()
        ? msg.room.trim().slice(0, 32)
        : "default";

    // ---- Jugador ONLINE ----
    if (msg.role === "player") {
      const pid = assignPid(client.room);
      if (pid === null) { sendTo(client, { t: "full" }); return; }
      client.role = "player";
      client.pid = pid;
      client.name = (msg.name || "").slice(0, 24);
      client.char = msg.char || null;
      sendTo(client, { t: "welcome", pid, host: hostSocket(client.room) === client });
      broadcastRoster(client.room);
      return;
    }

    client.role = msg.role === "game" ? "game" : "pad";
    if (client.role === "pad") {
      client.slot = assignSlot(client.room);   // 1 = J1, 2 = J2 (por sala)
      sendTo(client, { t: "slot", slot: client.slot }); // el celular sabe qué jugador es
    }
    // Confirma al recién llegado cuántos del otro lado hay en SU sala.
    const otherRole = client.role === "pad" ? "game" : "pad";
    sendTo(client, { t: "presence", role: otherRole, count: countRole(otherRole, client.room) });
    // Y avisa al otro lado (misma sala) que apareció.
    broadcast(otherRole, client.room, { t: "presence", role: client.role, count: countRole(client.role, client.room) });
    return;
  }

  // ---- Online: elegir/actualizar personaje y nombre ----
  if (msg.t === "pick") {
    if (client.role !== "player") return;
    if (typeof msg.char === "string") client.char = msg.char;
    if (typeof msg.name === "string") client.name = msg.name.slice(0, 24);
    broadcastRoster(client.room);
    return;
  }

  // ---- Online: el host arranca (misma semilla/roster para todos) ----
  if (msg.t === "start") {
    if (client.role !== "player" || hostSocket(client.room) !== client) return;
    broadcastToPlayers(client.room,
      { t: "start", seed: msg.seed, world: msg.world, cup: msg.cup, roster: msg.roster, music: msg.music }, client);
    return;
  }

  // ---- Online: clasificación / campeón del campeonato (host -> todos) ----
  if (msg.t === "gp") {
    if (client.role !== "player" || hostSocket(client.room) !== client) return;
    broadcastToPlayers(client.room,
      { t: "gp", phase: msg.phase, points: msg.points, raceNum: msg.raceNum, totalRaces: msg.totalRaces }, client);
    return;
  }

  // ---- Online: input del invitado -> solo al host ----
  if (msg.t === "input") {
    if (client.role !== "player") return;
    const host = hostSocket(client.room);
    if (host && host !== client) sendTo(host, { t: "input", pid: client.pid, keys: msg.keys });
    return;
  }

  // ---- Online: estado del host -> a todos los invitados ----
  if (msg.t === "state") {
    if (client.role !== "player" || hostSocket(client.room) !== client) return;
    broadcastToPlayers(client.room, { t: "state", s: msg.s }, client);
    return;
  }

  if (msg.t === "btn") {
    // El celular manda pulsaciones -> se reenvían solo a los juegos de SU sala,
    // con el slot del celular para que el juego sepa a qué jugador controla.
    if (client.role !== "game") {
      broadcast("game", client.room, { t: "btn", b: msg.b, p: msg.p, slot: client.slot || 1 });
    }
    return;
  }

  if (msg.t === "ping") {
    sendTo(client, { t: "pong" });
  }
}

// =============================================================================
//  ARRANQUE (busca un puerto libre a partir del 8000)
// =============================================================================
function listen(port) {
  server.once("error", (err) => {
    if (err.code === "EADDRINUSE" && port < DEFAULT_PORT + 50) {
      listen(port + 1);
    } else {
      console.error("No pude arrancar el servidor:", err.message);
      process.exit(1);
    }
  });
  server.listen(port, () => {
    const ip = getLocalIP();
    console.log("");
    console.log("  🏁  CARLOS MARIO 64  —  con control por celular");
    console.log("  ---------------------------------------------------");
    console.log("  En este PC (el juego):   http://localhost:" + port);
    console.log("  Control (celular, QR):   http://" + ip + ":" + port + "/control");
    console.log("  ---------------------------------------------------");
    console.log("  El PC y el celular deben estar en la MISMA red WiFi.");
    console.log("  Deja esta ventana abierta mientras juegas.");
    console.log("");
  });
}

listen(DEFAULT_PORT);
