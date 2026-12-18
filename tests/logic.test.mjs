// Pruebas de la lógica sin interfaz (assets/logic.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const ctx = { TextEncoder, Intl, Date, Math, Number, String, Object, Array, JSON, RegExp, isFinite };
ctx.globalThis = ctx;
vm.runInNewContext(readFileSync(new URL("../assets/logic.js", import.meta.url), "utf8"), ctx);
const G = ctx.GSM;
const plain = (x) => JSON.parse(JSON.stringify(x));

test("MAWB: formato, dígito de control y aerolínea por prefijo", () => {
  assert.equal(G.mawb("157-12345675").ok, true);
  assert.equal(G.mawb("157 1234 5675").n, "157-12345675");
  assert.equal(G.mawb("15712345675").car.c, "QR");
  const bad = G.mawb("157-12345676"); assert.equal(bad.ok, false); assert.equal(bad.cd, 5);
  assert.equal(G.mawb("157-123").bad, true);
  assert.ok(G.trackUrl("020-22222222").includes("/awb/020/22222222"));
  assert.equal(G.trackUrl("157-12345676"), "");
});

test("situación calculada", () => {
  const T = "2026-12-03", o = (s, l, x = {}) => ({ s, l, st: "Activo", ...x });
  assert.equal(G.sit(o("2026-12-04", "2026-12-05"), T), "Programado");
  assert.equal(G.sit(o("2026-12-03", "2026-12-04"), T), "Sale hoy");
  assert.equal(G.sit(o("2026-12-02", "2026-12-04"), T), "En vuelo");
  assert.equal(G.sit(o("2026-12-01", "2026-12-03"), T), "Llega hoy");
  assert.equal(G.sit(o("2026-11-30", "2026-12-01"), T), "Llegado");
  assert.equal(G.sit(o("2026-12-01", "2026-12-01", { lp: true }), T), "En vuelo");
  assert.equal(G.sit(o("2026-12-01", "2026-12-02", { st: "Cancelado" }), T), "Cancelado");
});

test("validación: normaliza, avisa y bloquea", () => {
  const { o, errs, warns } = plain(G.check({ e: " bea260001 ", t: "X", a: "157 12345675", o: "bcn", d: "kul", s: "2026-12-03", hs: "8.35", pz: "7", kg: "160,5" }, [], true));
  assert.deepEqual(errs, []);
  assert.equal(o.e, "BEA260001"); assert.equal(o.c, "QR"); assert.equal(o.a, "157-12345675"); assert.equal(o.hs, "08:35");
  assert.equal(o.l, "2026-12-03"); assert.equal(o.lp, true); assert.equal(o.pz, 7); assert.equal(o.kg, 160.5);
  assert.deepEqual(warns, []);
  assert.equal(G.num("1.234,5"), 1234.5);
  const dup = G.check({ e: "BEA2", t: "X", s: "" }, [{ e: "BEA2" }], true);
  assert.ok(dup.errs.length >= 2);
  const w = G.check({ e: "BEA1000", t: "X", s: "2026-12-03", a: "157-12345676", c: "LH", o: "BCN", d: "DOH" }, [{ e: "BEA9999", a: "157-12345676" }], true);
  assert.equal(w.warns.length, 3);
  assert.ok(G.check({ e: "BEA1000", t: "X", s: "2026-12-03", hs: "25:00", pz: "1,5" }, [], true).errs.length === 2);
});

test("CSV: separador, BOM, fechas, pendiente, responsable y columnas ausentes", () => {
  const people = [{ id: "u1", email: "luis@gsmsa.es" }];
  const csv = "\ufeffexpediente;tipo;cia;awb;origen;destino;salida;llegada;estado;cliente;responsable\r\n" +
    '"BEA1001";X;QR;157-12345675;BCN;KUL;03/12/2026;04/12/2026;Activo;"CLIENTE; S.L.";luis@gsmsa.es\r\n' +
    "BIA2002;import;CA;999-44444444;SZX;BCN;2026-12-02;;;IMPORTADOR;nadie@gsmsa.es\r\n" +
    "BEA3003;X;;;BCN;DOH;31/02/2026;;;;\r\n";
  const r = plain(G.parseCsv(csv, [], people));
  assert.equal(r.rows.length, 2); assert.equal(r.errs.length, 1);
  assert.equal(r.rows[0].cl, "CLIENTE; S.L."); assert.equal(r.rows[0].resp, "u1"); assert.equal(r.rows[0].s, "2026-12-03");
  assert.equal(r.rows[1].t, "I"); assert.equal(r.rows[1].lp, true); assert.equal(r.rows[1].l, "2026-12-02");
  assert.ok(!("n" in r.rows[0]) && !("hs" in r.rows[0]), "lo que no viene en el CSV no se envía (se conserva)");
  assert.ok(r.warns.some((x) => x.includes("nadie@gsmsa.es")));
  const out = G.toCsv([{ e: "BEA1001", t: "X", c: "QR", a: "", o: "BCN", d: "KUL", s: "2026-12-03", l: "2026-12-04", lp: false, hs: "08:35", hl: "", vu: "", pz: 7, kg: 160.5, st: "Activo", cl: 'A "B"', n: "", resp: "u1" }], people);
  assert.ok(out.startsWith("\ufeffexpediente;tipo"));
  assert.ok(out.includes('"03/12/2026"') && out.includes('"160,5"') && out.includes('"A ""B"""') && out.includes('"luis@gsmsa.es"'));
  const back = plain(G.parseCsv(out, [], people)); assert.equal(back.rows[0].kg, 160.5); assert.equal(back.rows[0].hs, "08:35");
});

test("correo de estado al cliente", () => {
  const o = { e: "BEA260001", a: "157-12345675", o: "BCN", d: "KUL", s: "2026-12-03", hs: "08:35", l: "2026-12-04", hl: "21:10", vu: "QR138 / QR165", pz: 7, kg: 160, lp: false, st: "Activo" };
  const m = G.buildMail(o, "transito");
  assert.equal(m.subject, "Estado envío BEA260001 – AWB 157-12345675 – BCN/KUL");
  assert.ok(m.body.includes("(7 bultos, 160 kg) se encuentra en tránsito en el vuelo QR138 / QR165, con llegada prevista a Kuala Lumpur el 04/12/2026 a las 21:10 h."));
  assert.ok(G.buildMail({ ...o, d: "CPT" }, "llegado").body.includes("ha llegado a Ciudad del Cabo y está disponible para su recogida desde el 04/12/2026"));
  assert.ok(!G.buildMail({ ...o, pz: null, kg: null }, "salida").body.includes("("));
  assert.equal(G.mailVariant(o, "2026-12-03"), "salida");
  assert.equal(G.mailVariant(o, "2026-12-05"), "llegado");
});

test("calendario .ics", () => {
  const ics = G.buildIcs([
    { e: "BEA1", t: "X", s: "2026-12-03", l: "2026-12-04", hs: "08:35", hl: "", lp: false, st: "Activo", o: "BCN", d: "KUL", cl: "A, B; C" },
    { e: "BIA2", t: "I", s: "2026-12-02", l: "2026-12-02", lp: true, st: "Activo", o: "SZX", d: "BCN" },
    { e: "BEA3", t: "X", s: "2026-12-05", l: "2026-12-05", st: "Cancelado" }
  ], new Date("2026-12-01T10:00:00Z"));
  assert.equal((ics.match(/BEGIN:VEVENT/g) || []).length, 3);
  assert.ok(ics.includes("DTSTART;VALUE=DATE:20261203") && ics.includes("DTEND;VALUE=DATE:20261204"));
  assert.ok(ics.includes("Cliente: A\\, B\\; C"));
  assert.ok(ics.split("\r\n").every((l) => new TextEncoder().encode(l).length <= 75));
});

vm.runInNewContext(readFileSync(new URL("../assets/folders.js", import.meta.url), "utf8"), ctx);
const SP = ctx.GSMFolders;
const day = "2026-12-18";
const folder = { e:"BEA990500", t:"X", stage:"fsu", folder:"03_FSU", events:[] };
test("Carpetas sin fecha visibles hoy, sin vuelos inventados", () => {
  const [o] = SP.combine([], {rows:[folder]}, day);
  assert.equal(o.sp.stage,"fsu");
  assert.deepEqual(plain(SP.timeline(o,day).map(x => [x.k,x.d])), [["NOW",day]]);
  assert.ok(!G.buildIcs([o],new Date(),SP.timeline).includes("BEGIN:VEVENT"));
});
test("Una referencia repetida conserva las ubicaciones y la ficha manual", () => {
  const manual = {e:folder.e,n:"Nota",rev:8,s:day,lp:true,hs:"08:00"};
  const [o,extra] = SP.combine([manual],{rows:[folder,{...folder,stage:"tracking",events:[{k:"S",d:"2026-12-21"}]}]},day);
  assert.equal(extra,undefined);
  assert.equal(o.sp.stage,"review");
  assert.equal(o.sp.rows.length,2);
  assert.equal(o.n,"Nota");
  assert.equal(o.rev,8);
  assert.deepEqual(plain(SP.timeline(o,day).map(x=>x.d)),[day]);
});
test("Recogida, FOH, RCS y salida real tienen hitos distintos", () => {
  const events = [{k:"PICK",d:day,t:"09:00"},{k:"FOH",d:day,t:"11:00"},{k:"RCS",d:day,t:"12:00"},{k:"DEP",d:day,t:"15:00"}];
  for (const [i,stage] of ["pickupToday","terminal","terminal","transit"].entries()) {
    const [o] = SP.combine([],{rows:[{...folder,events:events.slice(0,i+1)}]},day);
    assert.equal(o.sp.stage,stage);
    assert.equal(SP.timeline(o,day).length,i+1);
    assert.equal(G.buildIcs([o],new Date(),SP.timeline).split("BEGIN:VEVENT").length,i+2);
  }
  const [o] = SP.combine([],{rows:[{...folder,stage:"tracking",events:[{k:"S",d:"2026-12-16"}]}]},day);
  assert.equal(o.sp.stage,"tracking");
});
