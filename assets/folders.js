/* Agenda y documentos comparten referencia. Las fichas manuales conservan su propia revisión. */
(function (root) {
  "use strict";
  const stages = {
    prep: "En preparación", draft: "Pendiente de borrador AWB", fsu: "Pendiente de FSU",
    customs: "En despacho", prealert: "Pendiente de prealerta", invoice: "Facturación",
    tracking: "En seguimiento", pod: "Pendiente de POD", issue: "Incidencia", noa: "Pendiente de NOA",
    courier: "Cesión a courier", pending: "Pendiente", pickup: "En recogida", transit: "En tránsito",
    terminal: "En terminal", delivered: "Entregado", delivery: "En reparto", review: "Varias carpetas"
  };
  const labels = {
    S: "Salida prevista", L: "Llegada prevista", PICK: "Recogida prevista", DELIVERY: "Entrega prevista",
    FOH: "Entrada en terminal", RCS: "Carga aceptada", DEP: "Despegue confirmado",
    ARR: "Llegada confirmada", RCF: "Recibido en destino", DLV: "Entregado", MOVE: "Cambio de carpeta"
  };
  const compare = (a, b) => a.d.localeCompare(b.d) || (a.t || "99").localeCompare(b.t || "99") || a.k.localeCompare(b.k);
  function stageFor(rows, events, today) {
    if (rows.length > 1) return "review";
    const stage = rows[0].stage;
    if (["issue","invoice","pod","customs","courier","delivered","delivery"].includes(stage)) return stage;
    const occurred = events.filter(x => x.d <= today);
    const last = occurred.filter(x => ["FOH","RCS","DEP","ARR","RCF","DLV"].includes(x.k)).at(-1);
    if (last && last.k === "DLV") return "delivered";
    if (last && last.k === "DEP") return "transit";
    if (last && ["ARR","RCF"].includes(last.k)) return "arrived";
    if (last && ["prep","fsu","draft","pickup","terminal"].includes(stage)) return "terminal";
    if (["prep","draft","fsu"].includes(stage) && occurred.some(x => x.k === "PICK" && x.d === today)) return "pickupToday";
    return stage;
  }
  stages.arrived = "Llegada registrada";
  stages.pickupToday = "Recogida prevista hoy";

  function combine(manual, feed, today) {
    const byRef = new Map(manual.map(o => [o.e, o]));
    const groups = new Map();
    for (const row of feed?.rows || []) {
      if (!groups.has(row.e)) groups.set(row.e, []);
      groups.get(row.e).push(row);
    }
    for (const [e, rows] of groups) {
      const saved = byRef.get(e);
      const events = new Map();
      for (const row of rows) {
        for (const x of row.events) {
          if (saved && (x.k === "S" || x.k === "L")) continue;
          events.set([x.k, x.d, x.t, x.airport].join("/"), x);
        }
      }
      const docs = [...events.values()].sort(compare);
      const single = key => {
        const values = [...new Set(rows.map(r => r[key]).filter(Boolean))];
        return values.length === 1 ? values[0] : "";
      };
      const date = k => {
        const dates = docs.filter(x => x.k === k);
        return dates.length === 1 ? dates[0].d : "";
      };
      const defaults = { ...root.GSM.EMPTY, e, t: single("t") || rows[0].t, o: single("o"), d: single("d"),
        s: date("S"), l: date("L"), lp: !date("L"), rev: 0 };
      const stage = stageFor(rows, docs, today);
      const moves = (feed.moves || []).filter(m => m.e === e);
      byRef.set(e, { ...defaults, ...saved, folderOnly: !saved, sp: { rows, docs, moves, stage } });
    }
    return [...byRef.values()];
  }

  function timeline(o, today, showCurrent = true) {
    const events = [...(o.sp?.docs || [])];
    if (!o.folderOnly) {
      if (o.s) events.push({ k: "S", d: o.s, t: o.hs, source: "manual" });
      if (o.l && !o.lp) events.push({ k: "L", d: o.l, t: o.hl, source: "manual" });
    }
    if (o.sp && o.st !== "Cancelado") {
      const movements = o.sp.moves;
      for (const m of movements.slice(0, -1)) {
        if (!m.folders.length) continue;
        const at = new Date(m.at);
        const d = at.toLocaleDateString("sv-SE", { timeZone: "Europe/Madrid" });
        events.push({ k: "MOVE", d, t: at.toLocaleTimeString("es-ES", { timeZone: "Europe/Madrid", hour: "2-digit", minute: "2-digit" }),
          label: "Cambio a " + m.folders.join(" / "), source: "sync" });
      }
      if (showCurrent && !events.some(x => x.d === today)) {
        events.push({ k: "NOW", d: today, label: stages[o.sp.stage], source: "sync" });
      }
    }
    return events.sort(compare).map((x, i) => ({ ...x, o, label: x.label || labels[x.k], id: o.e + "-" + i }));
  }
  function demo(day) {
    return { seen: new Date().toISOString(), mode: "demo", moves: [], rows: [
      { e: "BEA990101", t: "X", stage: "tracking", folder: "08_TRACKING", events: [{ k:"DEP", d:day, t:"08:42", airport:"BCN", source:"fsu" }] },
      { e: "BEA990102", t: "X", stage: "fsu", folder: "03_PENDIENTE FSU", events: [{ k:"PICK", d:day, t:"09:30", source:"order" }] },
      { e: "BIA990103", t: "I", stage: "noa", folder: "02_Pdte NOA", events: [] },
      { e: "BEA990109", t: "X", o:"MAD", d:"SCL", stage: "fsu", folder: "03_PENDIENTE FSU", events: [{ k:"FOH", d:day, t:"11:20", source:"fsu", airport:"MAD" }] },
      { e: "BIA990110", t: "I", o:"ORD", d:"BCN", stage:"customs", folder:"03_En despacho", events:[] },
      { e: "BEA990111", t: "X", o:"BIO", d:"DXB", stage:"issue", folder:"99_INCIDENCIAS", events:[] }
    ] };
  }
  root.GSMFolders = { combine, timeline, stages, labels, demo };
})(typeof window !== "undefined" ? window : globalThis);
