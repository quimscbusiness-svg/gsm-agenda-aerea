/* GSM · Agenda aérea — lógica sin interfaz (fechas, situación, MAWB, validación, CSV, correo, calendario).
   Se usa en el navegador (window.GSM) y en los tests de Node (globalThis.GSM). */
(function (root) {
  "use strict";
  const pad = (n) => String(n).padStart(2, "0");
  const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const today = () => iso(new Date());
  const addD = (s, n) => { const d = new Date(`${s}T12:00:00`); d.setDate(d.getDate() + n); return iso(d); };
  const addM = (s, n) => { const d = new Date(`${s}T12:00:00`); d.setDate(1); d.setMonth(d.getMonth() + n); return iso(d); };
  const dmy = (s) => (s ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}` : "");
  const deacc = (s) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "");

  /* ---------- Situación calculada ---------- */
  function sit(o, T) {
    T = T || today();
    if (o.st === "Cancelado") return "Cancelado";
    if (o.s > T) return "Programado";
    if (o.s === T) return "Sale hoy";
    if (o.lp) return "En vuelo";
    if (o.l === T) return "Llega hoy";
    return o.l > T ? "En vuelo" : "Llegado";
  }
  const SITS = ["Programado", "Sale hoy", "En vuelo", "Llega hoy", "Llegado", "Cancelado"];
  const TP = { X: "Export", I: "Import", C: "Cross-trade" };

  /* ---------- Aerolíneas por prefijo de MAWB (tracker oficial) ---------- */
  const CARR = {
    "157": { c: "QR", n: "Qatar Airways Cargo", u: "https://www.qrcargo.com/s/track-your-shipment?documentType=MAWB&documentPrefix=157&documentNumber={n}" },
    "020": { c: "LH", n: "Lufthansa Cargo", u: "https://www.lufthansa-cargo.com/en/eservices/etracking/awb-details/-/awb/020/{n}?searchFilter=awb" },
    "047": { c: "TP", n: "TAP Air Cargo", u: "https://www.tapcargo.com/en/e-tracking-results?ciaCode=047&awb={n}" },
    "724": { c: "LX", n: "Swiss WorldCargo", u: "https://offerandorder.swissworldcargo.com" },
    "235": { c: "TK", n: "Turkish Cargo", u: "https://www.turkishcargo.com/en/cargo-tracking?quick=true&awbInput=235-{n}&awbPrefix=235&awbNumber={n}" },
    "057": { c: "AF", n: "AF-KLM Cargo", u: "https://www.afklcargo.com/mycargo/shipment/detail/057-{n}" },
    "074": { c: "KL", n: "AF-KLM Cargo", u: "https://www.afklcargo.com/mycargo/shipment/detail/074-{n}" },
    "607": { c: "EY", n: "Etihad Cargo", u: "https://www.etihadcargo.com/en/e-services/track-shipment" },
    "006": { c: "DL", n: "Delta Cargo", u: "https://www.deltacargo.com/Cargo/trackShipment?awbNumber=006{n}" },
    "999": { c: "CA", n: "Air China Cargo", u: "https://www.airchinacargo.com/cargo_en/gzcx/hkyd/list/index_pc.html" },
    "996": { c: "UX", n: "Air Europa Cargo", u: "https://www.uxtracking.com/tracking.asp" },
    "112": { c: "CK", n: "China Cargo Airlines", u: "https://www.ckair.com/cargo-tracking.html" },
    "805": { c: "4X", n: "Mercury Air Cargo (sin tracker web)", u: "" },
    "016": { c: "UA", n: "United Cargo (prefijo por confirmar)", u: "https://www.unitedcargo.com/en/us/track" },
    "172": { c: "CV", n: "Cargolux (prefijo por confirmar)", u: "https://www.cargolux.com/track-and-Trace" },
    "176": { c: "EK", n: "Emirates SkyCargo (prefijo por confirmar)", u: "https://eskycargo.emirates.com/app/offerandorder/#/home/find-offer" }
  };
  function mawb(a) {
    const v = String(a || "").trim();
    if (!v) return { empty: true };
    const m = v.replace(/\s/g, "").match(/^(\d{3})-?(\d{8})$/);
    if (!m) return { bad: true, msg: "formato PPP-NNNNNNNN (3 + 8 dígitos)" };
    const cd = Number(m[2].slice(0, 7)) % 7;
    return { n: `${m[1]}-${m[2]}`, pre: m[1], ser: m[2], car: CARR[m[1]], ok: cd === Number(m[2][7]), cd };
  }
  const trackUrl = (a) => { const m = mawb(a); return m.ok && m.car && m.car.u ? m.car.u.replace(/\{n\}/g, m.ser) : ""; };

  /* ---------- Ciudades en castellano (para el correo) ---------- */
  const CITY = {
    BCN: "Barcelona", MAD: "Madrid", BIO: "Bilbao", VLC: "Valencia", AGP: "Málaga", SVQ: "Sevilla", ZAZ: "Zaragoza", LPA: "Las Palmas de Gran Canaria", TFN: "Tenerife",
    DOH: "Doha", DXB: "Dubái", AUH: "Abu Dabi", IST: "Estambul", FRA: "Fráncfort", MUC: "Múnich", BRU: "Bruselas", AMS: "Ámsterdam", CDG: "París", LHR: "Londres",
    LIS: "Lisboa", OPO: "Oporto", ZRH: "Zúrich", GVA: "Ginebra", MXP: "Milán", FCO: "Roma", VIE: "Viena", CPH: "Copenhague", WAW: "Varsovia", ATH: "Atenas",
    KUL: "Kuala Lumpur", SIN: "Singapur", BKK: "Bangkok", CGK: "Yakarta", HAN: "Hanói", SGN: "Ciudad Ho Chi Minh", MNL: "Manila", HKG: "Hong Kong", TPE: "Taipéi",
    PEK: "Pekín", PVG: "Shanghái", CAN: "Cantón", SZX: "Shenzhen", TAO: "Qingdao", WUH: "Wuhan", ICN: "Seúl", NRT: "Tokio", HND: "Tokio", DEL: "Nueva Delhi",
    BOM: "Bombay", HYD: "Hyderabad", MAA: "Chennai", BLR: "Bangalore", KHI: "Karachi", TBS: "Tiflis", EVN: "Ereván", GYD: "Bakú", TLV: "Tel Aviv", AMM: "Amán",
    CAI: "El Cairo", CMN: "Casablanca", ALG: "Argel", TUN: "Túnez", LOS: "Lagos", ACC: "Acra", ABJ: "Abiyán", DKR: "Dakar", OUA: "Uagadugú", NBO: "Nairobi",
    ADD: "Adís Abeba", JNB: "Johannesburgo", CPT: "Ciudad del Cabo", JED: "Yeda", RUH: "Riad", KWI: "Kuwait", BAH: "Baréin", MCT: "Mascate",
    JFK: "Nueva York", EWR: "Newark", MIA: "Miami", ATL: "Atlanta", ORD: "Chicago", LAX: "Los Ángeles", IAH: "Houston", YYZ: "Toronto", YUL: "Montreal",
    MEX: "Ciudad de México", GUA: "Ciudad de Guatemala", SJO: "San José", PTY: "Ciudad de Panamá", BOG: "Bogotá", UIO: "Quito", LIM: "Lima", SCL: "Santiago de Chile",
    EZE: "Buenos Aires", GRU: "São Paulo", GIG: "Río de Janeiro", MVD: "Montevideo", SDQ: "Santo Domingo", PUJ: "Punta Cana", HAV: "La Habana", SJU: "San Juan",
    SYD: "Sídney", MEL: "Melbourne", AKL: "Auckland"
  };
  const city = (c) => CITY[c] || c || "";

  /* ---------- Normalización y validación de un expediente ---------- */
  const EMPTY = { e: "", t: "X", c: "", a: "", o: "", d: "", s: "", l: "", lp: false, hs: "", hl: "", vu: "", pz: null, kg: null, st: "Activo", cl: "", n: "", resp: null };
  const FIELDS = ["e", "t", "c", "a", "o", "d", "s", "l", "lp", "hs", "hl", "vu", "pz", "kg", "st", "cl", "n", "resp"];
  const LABEL = { e: "Expediente", t: "Tipo", c: "Aerolínea", a: "AWB", o: "Origen", d: "Destino", s: "Salida", l: "Llegada", lp: "Llegada pendiente", hs: "Hora salida", hl: "Hora llegada", vu: "Vuelos", pz: "Bultos", kg: "Kg", st: "Estado", cl: "Cliente", n: "Notas", resp: "Responsable" };
  function hhmm(v) {
    v = String(v ?? "").trim(); if (!v) return "";
    const m = v.match(/^(\d{1,2})[:.h]?(\d{2})$/); if (!m) return null;
    const H = +m[1], M = +m[2]; return H < 24 && M < 60 ? `${pad(H)}:${pad(M)}` : null;
  }
  const num = (v, int) => {
    if (v === null || v === undefined || String(v).trim() === "") return null;
    const s = String(v).trim().replace(/\s/g, "");
    const x = Number(s.includes(",") ? s.replace(/\./g, "").replace(",", ".") : s); // 1.234,5 · 160,5 · 160.5
    if (!isFinite(x) || x < 0 || (int && !Number.isInteger(x))) return NaN;
    return x;
  };
  function check(raw, ops, isNew) {
    const o = { ...EMPTY, ...raw }, errs = [], warns = [];
    ["e", "c", "o", "d", "a", "cl", "n", "s", "l", "vu"].forEach((k) => (o[k] = String(o[k] ?? "").trim()));
    o.e = o.e.toUpperCase().replace(/\s+/g, ""); o.c = o.c.toUpperCase(); o.o = o.o.toUpperCase(); o.d = o.d.toUpperCase();
    if (!/^[A-Z]{2,5}\d{4,9}$/.test(o.e)) errs.push("Nº de expediente no válido (p. ej. BEA260001).");
    else if (isNew && ops.some((x) => x.e === o.e)) errs.push(`El expediente ${o.e} ya existe.`);
    if (!["X", "I", "C"].includes(o.t)) errs.push("Tipo: Export, Import o Cross-trade.");
    if (o.c && !/^[A-Z0-9]{2}$/.test(o.c)) errs.push("Aerolínea: código IATA de 2 caracteres (QR, LH…).");
    if (o.o && !/^[A-Z]{3}$/.test(o.o)) errs.push("Origen: código IATA de 3 letras.");
    if (o.d && !/^[A-Z]{3}$/.test(o.d)) errs.push("Destino: código IATA de 3 letras.");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(o.s)) errs.push("Falta la fecha de salida.");
    if (o.l && o.s && o.l < o.s) errs.push("La llegada es anterior a la salida.");
    if (!o.l && o.s) { o.l = o.s; o.lp = true; }
    o.lp = !!o.lp;
    const hs = hhmm(o.hs), hl = hhmm(o.hl);
    if (hs === null) errs.push("Hora de salida: formato HH:MM."); else o.hs = hs;
    if (hl === null) errs.push("Hora de llegada: formato HH:MM."); else o.hl = hl;
    const pz = num(o.pz, true), kg = num(o.kg, false);
    if (Number.isNaN(pz)) errs.push("Bultos: número entero."); else o.pz = pz;
    if (Number.isNaN(kg)) errs.push("Kg: número (usa coma o punto para decimales)."); else o.kg = kg === null ? null : Math.round(kg * 100) / 100;
    if (o.vu.length > 80) errs.push("Vuelos: máximo 80 caracteres.");
    if (o.cl.length > 160) errs.push("Cliente: máximo 160 caracteres.");
    if (o.n.length > 2000) errs.push("Notas: máximo 2000 caracteres.");
    if (!["Activo", "Ultimado", "Cancelado"].includes(o.st)) o.st = "Activo";
    o.resp = o.resp || null;
    if (!o.o || !o.d) warns.push("Falta el origen o el destino.");
    const m = mawb(o.a);
    if (m.bad) errs.push("AWB: " + m.msg + ".");
    else if (!m.empty) {
      o.a = m.n;
      if (!m.ok) warns.push(`AWB ${m.n}: el dígito de control no cuadra (debería acabar en ${m.cd}).`);
      if (m.car && o.c && m.car.c !== o.c) warns.push(`El prefijo ${m.pre} es de ${m.car.c} (${m.car.n}) y la aerolínea indicada es ${o.c}.`);
      if (m.car && !o.c) o.c = m.car.c;
      const dup = ops.find((x) => x.a === o.a && x.e !== o.e);
      if (dup) warns.push(`El AWB ${o.a} ya está en el expediente ${dup.e}.`);
    }
    const clean = {}; FIELDS.forEach((k) => (clean[k] = o[k]));
    return { o: clean, errs, warns };
  }

  /* ---------- CSV ---------- */
  function csvRows(t) {
    const first = t.split(/\r?\n/).find((x) => x.trim()) || "";
    const dl = (first.match(/;/g) || []).length >= (first.match(/,/g) || []).length ? ";" : ",";
    const rows = []; let row = [], f = "", q = false;
    for (let i = 0; i < t.length; i++) {
      const ch = t[i];
      if (q) { if (ch === '"') { if (t[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += ch; }
      else if (ch === '"') q = true;
      else if (ch === dl) { row.push(f); f = ""; }
      else if (ch === "\n" || ch === "\r") { if (ch === "\r" && t[i + 1] === "\n") i++; row.push(f); rows.push(row); row = []; f = ""; }
      else f += ch;
    }
    if (f !== "" || row.length) { row.push(f); rows.push(row); }
    return rows.filter((r) => r.some((c) => c.trim()));
  }
  const mk = (y, mo, d) => { const dt = new Date(y, mo - 1, d, 12); return dt.getFullYear() === y && dt.getMonth() === mo - 1 && dt.getDate() === d ? iso(dt) : null; };
  function nd(s) {
    s = String(s || "").trim(); if (!s) return "";
    let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/); if (m) return mk(+m[1], +m[2], +m[3]);
    m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/); if (m) { let y = +m[3]; if (y < 100) y += 2000; return mk(y, +m[2], +m[1]); }
    return null;
  }
  const HK = { expediente: "e", exp: "e", tipo: "t", cia: "c", aerolinea: "c", awb: "a", mawb: "a", origen: "o", destino: "d", salida: "s", fecha_salida: "s", etd: "s", hora_salida: "hs", llegada: "l", fecha_llegada: "l", eta: "l", hora_llegada: "hl", pendiente: "lp", llegada_pendiente: "lp", vuelos: "vu", vuelo: "vu", bultos: "pz", piezas: "pz", kg: "kg", peso: "kg", estado: "st", cliente: "cl", responsable: "resp", notas: "n", observaciones: "n" };
  const CSVH = ["expediente", "tipo", "cia", "awb", "origen", "destino", "salida", "hora_salida", "llegada", "hora_llegada", "pendiente", "vuelos", "bultos", "kg", "estado", "cliente", "responsable", "notas"];
  const CSVK = ["e", "t", "c", "a", "o", "d", "s", "hs", "l", "hl", "lp", "vu", "pz", "kg", "st", "cl", "resp", "n"];
  // people: [{id,email}] para traducir la columna «responsable» (correo) a id.
  function parseCsv(text, ops, people) {
    const R = csvRows(String(text).replace(/^\uFEFF/, ""));
    const out = [], errs = [], warns = [];
    if (!R.length) return { rows: out, errs: ["El archivo está vacío."], warns };
    const hdr = R[0].map((x) => HK[deacc(x).toLowerCase().trim().replace(/\s+/g, "_")]);
    const hasH = hdr.filter(Boolean).length >= 3;
    const keys = hasH ? hdr : ["e", "t", "c", "a", "o", "d", "s", "l", "st", "cl", "lp", "n"];
    R.slice(hasH ? 1 : 0).forEach((r, i) => {
      const line = i + (hasH ? 2 : 1), g = {};
      keys.forEach((k, j) => { if (k) g[k] = String(r[j] ?? "").trim(); });
      const e = String(g.e || "").toUpperCase(), s = nd(g.s), l = nd(g.l);
      if (s === null || l === null) return errs.push(`Fila ${line} (${e || "sin expediente"}): fecha no válida; usa DD/MM/AAAA o AAAA-MM-DD.`);
      const p = deacc(g.t).toLowerCase(), st0 = deacc(g.st).toLowerCase();
      const raw = {
        e, t: p.startsWith("i") ? "I" : p.startsWith("c") ? "C" : p ? "X" : e.startsWith("BIA") ? "I" : "X",
        c: g.c, a: g.a, o: g.o, d: g.d, s, l, hs: g.hs, hl: g.hl, vu: g.vu, pz: g.pz, kg: g.kg, cl: g.cl,
        lp: "lp" in g ? /^(s|si|sí|x|1|true|yes|y)$/i.test(g.lp) : !l,
        st: st0.startsWith("u") ? "Ultimado" : st0.startsWith("c") ? "Cancelado" : "Activo"
      };
      if ("n" in g) raw.n = g.n;
      if ("resp" in g && g.resp) {
        const pr = (people || []).find((x) => x.email.toLowerCase() === g.resp.toLowerCase());
        if (pr) raw.resp = pr.id; else warns.push(`Fila ${line}: responsable «${g.resp}» no está dado de alta; se deja vacío.`);
      }
      const others = ops.filter((x) => x.e !== e).concat(out.filter((x) => x.e !== e));
      const { o, errs: E, warns: W } = check(raw, others, false);
      if (E.length) return errs.push(`Fila ${line} (${e || "sin expediente"}): ${E.join(" ")}`);
      // Lo que no viene en el CSV no se toca en la base de datos (se conserva).
      ["n", "hs", "hl", "vu", "pz", "kg"].forEach((k) => { if (!(k in g)) delete o[k]; });
      if (!("resp" in raw)) delete o.resp;
      if (W.length) warns.push(`${o.e}: ${W.join(" ")}`);
      const k = out.findIndex((x) => x.e === o.e); if (k >= 0) out[k] = o; else out.push(o);
    });
    return { rows: out, errs, warns };
  }
  function toCsv(ops, people) {
    const em = (id) => ((people || []).find((p) => p.id === id) || {}).email || "";
    return "\uFEFF" + CSVH.join(";") + "\r\n" + [...ops].sort((a, b) => a.s.localeCompare(b.s) || a.e.localeCompare(b.e)).map((o) => CSVK.map((k) => {
      let v = o[k];
      if (k === "s" || k === "l") v = dmy(v);
      if (k === "lp") v = v ? "sí" : "";
      if (k === "kg" && v !== null && v !== undefined && v !== "") v = String(v).replace(".", ",");
      if (k === "resp") v = em(v);
      return `"${String(v ?? "").replace(/"/g, '""')}"`;
    }).join(";")).join("\r\n") + "\r\n";
  }

  /* ---------- Correo de estado al cliente (borrador) ---------- */
  function mailVariant(o, T) {
    const s = sit(o, T);
    return s === "Llegado" ? "llegado" : s === "En vuelo" || s === "Llega hoy" ? "transito" : "salida";
  }
  function buildMail(o, variant) {
    const carga = o.pz || o.kg ? ` (${[o.pz ? `${o.pz} ${o.pz === 1 ? "bulto" : "bultos"}` : "", o.kg ? `${String(o.kg).replace(".", ",")} kg` : ""].filter(Boolean).join(", ")})` : "";
    const a = (h) => (h ? ` a las ${h} h` : "");
    const vuelo = o.vu ? ` en el vuelo ${o.vu}` : "";
    const D = city(o.d), O = city(o.o);
    const txt = {
      salida: `tiene salida prevista desde ${O} el ${dmy(o.s)}${a(o.hs)}${vuelo}, con llegada prevista a ${D} el ${dmy(o.l)}${o.lp ? " (pendiente de confirmar)" : a(o.hl)}`,
      transito: `se encuentra en tránsito${vuelo}, con llegada prevista a ${D} el ${dmy(o.l)}${o.lp ? " (pendiente de confirmar)" : a(o.hl)}`,
      llegado: `ha llegado a ${D} y está disponible para su recogida desde el ${dmy(o.l)}`,
      entregado: `fue entregado al destinatario en ${D} el ${dmy(o.l)}`
    }[variant || "salida"];
    const subject = `Estado envío ${o.e}${o.a ? ` – AWB ${o.a}` : ""}${o.o || o.d ? ` – ${o.o || "?"}/${o.d || "?"}` : ""}`;
    const body = `Estimados:\n\nLes informamos de que su envío${carga} ${txt}.\n\nQuedamos a su disposición.\n\nSaludos cordiales,\n`;
    return { subject, body };
  }

  /* ---------- Calendario .ics (Outlook, Google) ---------- */
  function icsEsc(s) { return String(s ?? "").replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n"); }
  function fold(line) {
    const out = []; let cur = "";
    for (const ch of line) { if (new TextEncoder().encode(cur + ch).length > 74) { out.push(cur); cur = " " + ch; } else cur += ch; }
    out.push(cur); return out.join("\r\n");
  }
  function buildIcs(ops, stamp, timeline) {
    const ymd = (s) => s.replace(/-/g, "");
    const now = (stamp || new Date()).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
    const L = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//GSM//Agenda aerea//ES", "CALSCALE:GREGORIAN", "METHOD:PUBLISH", "X-WR-CALNAME:GSM · Agenda aérea"];
    const ev = (o, k, event) => {
      const date = event ? event.d : k === "S" ? o.s : o.l, h = event ? event.t : k === "S" ? o.hs : o.hl;
      const sum = `${event ? event.label : k === "S" ? "↗ Sale" : "↘ Llega"} ${o.e} ${o.o || "?"}→${o.d || "?"}${h ? " " + h : ""}${o.vu ? " · " + o.vu : ""}`;
      const desc = [`Expediente: ${o.e} (${TP[o.t] || o.t})`, o.a && `AWB: ${o.a}`, o.c && `Aerolínea: ${o.c}`, o.cl && `Cliente: ${o.cl}`, h && `Hora local del aeropuerto: ${h}`, o.lp && k === "L" && "Llegada pendiente de confirmar", o.n && `Notas: ${o.n}`].filter(Boolean).join("\n");
      const uid = event && (!["S","L"].includes(k) || !o[k.toLowerCase()])
        ? [k,date,h,event.airport].filter(Boolean).join("-") : k;
      L.push("BEGIN:VEVENT", `UID:${o.e}-${uid}@agenda.gsmsa.es`, `DTSTAMP:${now}`, `DTSTART;VALUE=DATE:${ymd(date)}`, `DTEND;VALUE=DATE:${ymd(addD(date, 1))}`,
        fold(`SUMMARY:${icsEsc(sum)}`), fold(`DESCRIPTION:${icsEsc(desc)}`), "TRANSP:TRANSPARENT", "END:VEVENT");
    };
    ops.filter((o) => o.st !== "Cancelado").forEach((o) => {
      if (timeline && o.sp) {
        timeline(o, today(), false).filter(x => x.k !== "MOVE").forEach(x => ev(o, x.k, x));
      } else {
        if (o.s) ev(o, "S");
        if (!o.lp && o.l) ev(o, "L");
      }
    });
    L.push("END:VCALENDAR");
    return L.join("\r\n") + "\r\n";
  }

  root.GSM = { pad, iso, today, addD, addM, dmy, deacc, sit, SITS, TP, CARR, mawb, trackUrl, CITY, city, EMPTY, FIELDS, LABEL, hhmm, num, check, csvRows, nd, parseCsv, toCsv, CSVH, mailVariant, buildMail, buildIcs };
})(typeof window !== "undefined" ? window : globalThis);
