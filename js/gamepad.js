// =========================================================================
//  CONTROL / GAMEPAD (Bluetooth o cable): Xbox, PlayStation, genéricos…
//  Usa la Gamepad API del navegador y convierte los botones en las mismas
//  teclas que ya entiende el juego (igual que touch.js y remote.js).
//
//  Carrera:  A / X(PS)      = acelerar        (también RT / R2)
//            B / Círculo    = frenar / derrape (también LT / L2 y X / Cuadrado)
//            Y / Triángulo, LB, RB = usar poder
//            Stick izquierdo o cruceta = girar
//            Start / Options = pausa
//  Menús:    A = confirmar · B = volver · stick o cruceta = moverse
//
//  Pantalla dividida: el 1er control maneja al J1 (izquierda, WASD) y el
//  2º control al J2 (derecha, flechas).
// =========================================================================
(function () {
  if (!("getGamepads" in navigator)) return;

  const K = (code, key) => ({ code, key });
  const KEYS = {
    W: K("KeyW", "w"), A: K("KeyA", "a"), S: K("KeyS", "s"), D: K("KeyD", "d"),
    SPACE: K("Space", " "), F: K("KeyF", "f"), G: K("KeyG", "g"),
    UP: K("ArrowUp", "ArrowUp"), DOWN: K("ArrowDown", "ArrowDown"),
    LEFT: K("ArrowLeft", "ArrowLeft"), RIGHT: K("ArrowRight", "ArrowRight"),
    SHIFTR: K("ShiftRight", "Shift"), ENTER: K("Enter", "Enter"), ESC: K("Escape", "Escape"),
  };

  function isRacing() {
    if (window.OnlineRace && window.OnlineRace.active && window.__netRace && !window.__netRace.finished) return true;
    return typeof state !== "undefined" && state === "race" &&
      typeof currentRace !== "undefined" && currentRace && !currentRace.finished && !currentRace.paused;
  }
  function splitScreen() {
    return typeof currentRace !== "undefined" && currentRace && currentRace.players && currentRace.players.length > 1;
  }

  // Botón lógico -> tecla, según jugador (0 = J1, 1 = J2) y si estamos corriendo
  function keyFor(btn, player) {
    const p2 = player === 1;
    if (isRacing()) {
      // con 1 jugador el juego acepta flechas y WASD; en dividida J1 = WASD, J2 = flechas
      const set = (p2 || !splitScreen())
        ? { up: KEYS.UP, down: KEYS.DOWN, left: KEYS.LEFT, right: KEYS.RIGHT, use: p2 ? KEYS.SHIFTR : KEYS.SPACE }
        : { up: KEYS.W, down: KEYS.S, left: KEYS.A, right: KEYS.D, use: KEYS.SPACE };
      switch (btn) {
        case "accel": return set.up;
        case "brake": return set.down;
        case "left": return set.left;
        case "right": return set.right;
        case "use": return set.use;
        case "start": return p2 ? null : KEYS.ESC;   // pausa (solo el control 1)
      }
      return null;
    }
    // menús: J1 navega con flechas/Enter/Esc; J2 con WASD/F/G (como el celular)
    switch (btn) {
      case "up": return p2 ? KEYS.W : KEYS.UP;
      case "down": return p2 ? KEYS.S : KEYS.DOWN;
      case "left": return p2 ? KEYS.A : KEYS.LEFT;
      case "right": return p2 ? KEYS.D : KEYS.RIGHT;
      case "ok": case "start": return p2 ? KEYS.F : KEYS.ENTER;
      case "back": return p2 ? KEYS.G : KEYS.ESC;
    }
    return null;
  }

  function send(type, k) {
    window.dispatchEvent(new KeyboardEvent(type, { code: k.code, key: k.key, bubbles: true, cancelable: true }));
  }

  // Estado por control: qué tecla tiene apretada cada botón lógico
  const held = new Map();   // "padIndex:btn" -> key
  const DEAD = 0.45;
  const frozenIds = new Set();   // botones apretados al cambiar de modo (se ignoran hasta soltarlos)

  function readPad(gp) {
    const b = (i) => !!(gp.buttons[i] && (gp.buttons[i].pressed || gp.buttons[i].value > 0.5));
    const ax = gp.axes[0] || 0, ay = gp.axes[1] || 0;
    // Algunos controles genéricos mandan la cruceta como eje 9 ("hat")
    let hatL = false, hatR = false, hatU = false, hatD = false;
    if (gp.mapping !== "standard" && gp.axes.length > 9) {
      const h = gp.axes[9];   // la cruceta de los controles genéricos suele llegar aquí
      if (h > -1.05 && h < 1.05 && Math.abs(h) > 0.01) {
        const dir = Math.round((h + 1) / (2 / 7));   // 0=arriba … 7
        hatU = dir === 0 || dir === 1 || dir === 7;
        hatR = dir >= 1 && dir <= 3;
        hatD = dir >= 3 && dir <= 5;
        hatL = dir >= 5 && dir <= 7;
      }
    }
    if (gp.mapping !== "standard") {
      // Controles en modo "genérico" (DirectInput / Android: GameSir, 8BitDo,
      // controles chinos…): los números de botón cambian. Usamos el diseño más
      // común: 0=A 1=B 3=X 4=Y, 6/7=L1/R1, 8/9=L2/R2, 11=Start (o 9 si tiene pocos).
      const few = gp.buttons.length <= 12;
      return {
        up: ay < -DEAD || hatU || b(12), down: ay > DEAD || hatD || b(13),
        left: ax < -DEAD || hatL || b(14), right: ax > DEAD || hatR || b(15),
        a: b(0), b: b(1), x: b(few ? 2 : 3), y: b(few ? 3 : 4),
        lb: b(few ? 4 : 6), rb: b(few ? 5 : 7), lt: b(few ? 6 : 8), rt: b(few ? 7 : 9),
        select: b(few ? 8 : 10), start: b(few ? 9 : 11),
      };
    }
    return {
      up: b(12) || ay < -DEAD || hatU,
      down: b(13) || ay > DEAD || hatD,
      left: b(14) || ax < -DEAD || hatL,
      right: b(15) || ax > DEAD || hatR,
      a: b(0), b: b(1), x: b(2), y: b(3),
      lb: b(4), rb: b(5), lt: b(6), rt: b(7),
      select: b(8), start: b(9),
    };
  }

  function logicalButtons(s, racing) {
    if (racing) {
      return {
        accel: s.a || s.rt,
        brake: s.b || s.x || s.lt || s.down,
        left: s.left, right: s.right,
        use: s.y || s.lb || s.rb,
        start: s.start,
      };
    }
    return { up: s.up, down: s.down, left: s.left, right: s.right, ok: s.a, back: s.b, start: s.start };
  }

  function release(prefix) {
    for (const [id, k] of [...held]) {
      if (!prefix || id.startsWith(prefix)) { send("keyup", k); held.delete(id); }
    }
  }

  let lastRacing = null;
  let lastActivity = 0;   // (por si se quiere saber si el control está en uso)
  function poll() {
    try { pollOnce(); } catch (err) { console.warn("[control]", err); }
    requestAnimationFrame(poll);   // pase lo que pase, sigue leyendo el control
  }
  function pollOnce() {
    const pads = navigator.getGamepads ? [...navigator.getGamepads()].filter((g) => g && g.connected !== false) : [];
    const racing = isRacing();
    // cambian las teclas (p.ej. al pausar con Start): suelta todo y "congela" SOLO
    // los botones que sigan apretados, hasta que se suelten, para que el mismo
    // Start no confirme de una vez la primera opción del menú de pausa.
    const changed = lastRacing !== null && racing !== lastRacing;
    if (racing !== lastRacing) { release(); lastRacing = racing; }
    pads.forEach((gp, n) => {
      const player = Math.min(n, 1);
      const s = readPad(gp);
      const L = logicalButtons(s, racing);
      if (diag) diag(gp, s);
      for (const btn in L) {
        const id = gp.index + ":" + btn;
        if (changed && L[btn]) frozenIds.add(id);
        if (frozenIds.has(id)) { if (!L[btn]) frozenIds.delete(id); continue; }
        const k = L[btn] ? keyFor(btn, player) : null;
        const prev = held.get(id);
        if (prev && (!k || prev.code !== k.code)) { send("keyup", prev); held.delete(id); }
        if (k && !held.has(id)) {
          send("keydown", k); held.set(id, k);
          lastActivity = performance.now();
          // en los menús, un toque = una tecla (si no, se queda "pegada" la navegación)
          if (!racing) { send("keyup", k); }
        }
      }
    });
  }

  // DIAGNÓSTICO: abre el juego con  ?control  al final del link para ver en
  // pantalla qué botones y ejes manda tu control.
  let diag = null;
  if (/[?&]control\b/.test(location.search)) {
    const box = document.createElement("div");
    box.style.cssText = "position:fixed;left:8px;bottom:8px;z-index:300;background:rgba(0,0,0,.85);color:#0f0;" +
      "font:12px monospace;padding:8px;border-radius:8px;max-width:60vw;white-space:pre-wrap;pointer-events:none";
    document.addEventListener("DOMContentLoaded", () => document.body.appendChild(box));
    if (document.body) document.body.appendChild(box);
    const lines = {};
    diag = (gp, s) => {
      const btns = gp.buttons.map((b, i) => (b.pressed || b.value > 0.5) ? i : null).filter((v) => v !== null);
      const ax = gp.axes.map((a) => a.toFixed(2)).join(" ");
      const on = Object.keys(s).filter((k) => s[k]).join(",");
      lines[gp.index] = "#" + gp.index + " " + gp.id.slice(0, 40) + "\nmapping: " + (gp.mapping || "(genérico)") +
        "  botones: [" + btns.join(",") + "]\nejes: " + ax + "\njuego lee: " + (on || "-");
      box.textContent = Object.values(lines).join("\n\n");
    };
  }

  // Aviso en pantalla al conectar / desconectar
  function toast(text) {
    let el = document.getElementById("pad-toast");
    if (!el) {
      el = document.createElement("div");
      el.id = "pad-toast";
      el.style.cssText = "position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:200;" +
        "background:rgba(0,0,0,.8);color:#ffe600;font-weight:900;padding:10px 18px;border-radius:12px;" +
        "border:2px solid #ffe600;font-size:15px;pointer-events:none;transition:opacity .4s;opacity:0;";
      document.body.appendChild(el);
    }
    el.textContent = text;
    el.style.opacity = "1";
    clearTimeout(el._t);
    el._t = setTimeout(() => { el.style.opacity = "0"; }, 2600);
  }
  window.addEventListener("gamepadconnected", (e) => {
    const n = [...navigator.getGamepads()].filter(Boolean).length;
    toast("🎮 Control " + n + " conectado" + (e.gamepad.mapping === "standard" ? "" : " (modo genérico)"));
    console.log("[control]", e.gamepad.id, "mapping:", e.gamepad.mapping || "(ninguno)", "botones:", e.gamepad.buttons.length, "ejes:", e.gamepad.axes.length);
  });
  window.addEventListener("gamepaddisconnected", (e) => {
    release(e.gamepad.index + ":");
    toast("🎮 Control desconectado");
  });

  requestAnimationFrame(poll);
})();
