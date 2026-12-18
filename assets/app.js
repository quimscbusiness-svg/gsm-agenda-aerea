/* GSM · Agenda aérea — aplicación (React 18 sin compilación + Supabase). */
{
"use strict";
const { useEffect, useRef, useState } = React;
const h = React.createElement, Frag = React.Fragment;
const G = window.GSM;
const CFG = Object.assign({ supabaseUrl: "", supabaseKey: "", allowedDomain: "gsmsa.es", accessMode: "password", microsoftLogin: false, pollSeconds: 30 }, window.GSM_CONFIG || {});
const PWD = CFG.accessMode !== "code";
const DOMAIN = String(CFG.allowedDomain || "gsmsa.es").toLowerCase();
const DEMO = /(?:^|[?&])demo(?:[=&]|$)/.test(location.search.slice(1));
const cx = (...a) => a.filter(Boolean).join(" ");
let TODAY = G.today();
const sit = (o) => o.sp && o.st !== "Cancelado" ? SP.stages[o.sp.stage] : G.sit(o, TODAY);
const fmtD = (s, o) => new Intl.DateTimeFormat("es-ES", o).format(new Date(`${s}T12:00:00`));
const fmtDT = (s) => { try { return new Intl.DateTimeFormat("es-ES", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(s)); } catch (e) { return String(s || ""); } };
const fmtAgo = (s) => {
  const m = Math.round((Date.now() - new Date(s).getTime()) / 60000);
  return m < 1 ? "ahora" : m < 60 ? `hace ${m} min` : m < 1440 ? `hace ${Math.round(m / 60)} h` : fmtDT(s);
};
const cap = (s) => s.replace(/^./, (c) => c.toUpperCase());
const initials = (n, e) => { const w = String(n || e || "?").replace(/@.*/, "").split(/[\s._-]+/).filter(Boolean); return ((w[0] || "?")[0] + (w[1] ? w[1][0] : "")).toUpperCase(); };
const emailOk = (e) => new RegExp(`^[a-z0-9._%+-]+@${DOMAIN.replace(/\./g, "\\.")}$`).test(String(e || "").toLowerCase());
const debounce = (f, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => f(...a), ms); }; };
const download = (name, data, type) => {
  const url = URL.createObjectURL(new Blob([data], { type })), a = document.createElement("a");
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 3000);
};

/* =====================================================================
   Datos: Supabase (producción) o demostración (?demo, datos ficticios)
   ===================================================================== */
const fromDb = (r) => ({
  e: r.e, t: r.t, c: r.c || "", a: r.a || "", o: r.o || "", d: r.d || "", s: String(r.s || "").slice(0, 10), l: String(r.l || r.s || "").slice(0, 10), lp: !!r.lp, hs: r.hs || "", hl: r.hl || "", vu: r.vu || "",
  pz: r.pz ?? null, kg: r.kg === null || r.kg === undefined ? null : Number(r.kg), st: r.st, cl: r.cl || "", n: r.n || "", resp: r.resp || null,
  rev: r.rev, createdAt: r.created_at, createdBy: r.created_by, updatedAt: r.updated_at, updatedBy: r.updated_by
});
const toDb = (o) => { const r = {}; G.FIELDS.forEach((k) => { if (k in o) r[k] = o[k]; }); return r; };
function errText(e) {
  const m = String((e && (e.message || e.error_description)) || e || ""), c = e && (e.code || e.error_code);
  if (e && e.conflict) return "Otro compañero ha cambiado este expediente.";
  if (e && e.friendly) return m;
  if (c === "invalid_credentials" || /invalid login credentials/i.test(m)) return "Correo o contraseña incorrectos.";
  if (c === "email_not_confirmed") return "Esta cuenta aún no está confirmada. Pide ayuda a un administrador.";
  if (c === "same_password") return "La nueva contraseña tiene que ser distinta de la actual.";
  if (c === "weak_password" || /password should be|weak password/i.test(m)) return "La contraseña es demasiado débil: usa al menos 10 caracteres, con letras y números.";
  if (c === "email_address_not_authorized" || /not authorized/i.test(m)) return "El correo de la agenda aún no puede enviar a esta dirección: falta configurar el servidor de correo (SMTP). Avisa al administrador.";
  if (c === "over_email_send_rate_limit" || c === "over_request_rate_limit" || /rate limit|429/i.test(m)) return "Demasiados intentos seguidos. Espera un minuto y vuelve a probar.";
  if (c === "otp_expired" || /expired|invalid.*(otp|token)|token.*invalid/i.test(m)) return "El código no es correcto o ha caducado. Pide uno nuevo.";
  if (/Database error saving new user|registrarse cuentas|Solo pueden/i.test(m)) return `Solo pueden entrar cuentas @${DOMAIN}.`;
  if (/last_admin/.test(m)) return "Debe quedar al menos un administrador activo.";
  if (/check constraint|violates/i.test(m)) return "Datos no válidos: revisa los campos.";
  if (/Failed to fetch|NetworkError|fetch failed|Load failed/i.test(m)) return "Sin conexión con la base de datos. Revisa tu conexión a internet.";
  return m || "Ha ocurrido un error.";
}
const conflictErr = (item) => Object.assign(new Error("conflict"), { conflict: true, item });

function makeSupabase() {
  const sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseKey, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: "pkce" } });
  const ok = ({ data, error }) => { if (error) throw error; return data; };
  // Función Edge «cuentas»: la clave pública va solo en «apikey»; la sesión, en Authorization.
  const fn = async (action, body, asUser) => {
    const headers = { "Content-Type": "application/json", apikey: CFG.supabaseKey };
    if (asUser) { const s = ok(await sb.auth.getSession()).session; if (!s) throw Object.assign(new Error("Tu sesión ha caducado. Vuelve a entrar."), { friendly: true }); headers.Authorization = "Bearer " + s.access_token; }
    const r = await fetch(`${CFG.supabaseUrl}/functions/v1/cuentas`, { method: "POST", headers, body: JSON.stringify({ action, ...body }) });
    let j = {}; try { j = await r.json(); } catch (e) {}
    if (!r.ok) throw Object.assign(new Error(j.message || `Error ${r.status}`), { code: j.error, status: r.status, friendly: !!j.message });
    return j;
  };
  return {
    kind: "supabase",
    folders: async (after) => ok(await sb.rpc("gsm_folders", { p_after: after })),
    signInPassword: async (email, password) => ok(await sb.auth.signInWithPassword({ email, password })),
    register: (email, password, name) => fn("registro", { email, password, name }),
    resetPassword: (id) => fn("restablecer", { user_id: id }, true),
    changePassword: async (password) => ok(await sb.auth.updateUser({ password })),
    getSession: async () => ok(await sb.auth.getSession()).session,
    onAuth: (cb) => { const { data } = sb.auth.onAuthStateChange((ev, s) => setTimeout(() => cb(ev, s), 0)); return () => data.subscription.unsubscribe(); },
    sendCode: async (email) => ok(await sb.auth.signInWithOtp({ email, options: { shouldCreateUser: true } })),
    verifyCode: async (email, token) => ok(await sb.auth.verifyOtp({ email, token, type: "email" })),
    microsoft: async () => ok(await sb.auth.signInWithOAuth({ provider: "azure", options: { scopes: "openid email profile", redirectTo: location.origin + location.pathname } })),
    signOut: async () => { await sb.auth.signOut(); },
    me: async () => ok(await sb.rpc("me")),
    setName: async (n) => ok(await sb.rpc("set_my_name", { p_name: n })),
    loadOps: async () => ok(await sb.from("ops").select("*").order("s", { ascending: true }).limit(10000)).map(fromDb),
    loadPeople: async () => ok(await sb.from("profiles").select("id,email,full_name,role,active,created_at,last_seen_at").order("email")),
    history: async (key, limit) => {
      let q = sb.from("audit_log").select("id,at,user_email,action,entity,key,via,fields,before,after").order("id", { ascending: false }).limit(limit || 40);
      if (key) q = q.eq("entity", "op").eq("key", key);
      return ok(await q);
    },
    save: async (op, rev) => {
      const r = ok(await sb.rpc("save_op", { p_op: toDb(op), p_rev: rev || 0 }));
      if (r.status === "conflict") throw conflictErr(r.item ? fromDb(r.item) : null);
      return fromDb(r.item);
    },
    del: async (op) => {
      const r = ok(await sb.rpc("delete_op", { p_e: op.e, p_rev: op.rev || 0 }));
      if (r.status === "conflict") throw conflictErr(r.item ? fromDb(r.item) : null);
    },
    bulk: async (items) => ok(await sb.rpc("import_ops", { p_items: items.map(toDb) })),
    updateUser: async (id, p) => ok(await sb.rpc("admin_update_user", { p_id: id, p_role: p.role ?? null, p_active: p.active ?? null, p_name: p.full_name ?? null })),
    setDefaultRole: async (r) => ok(await sb.rpc("admin_set_default_role", { p_role: r })),
    subscribe: (me, H) => {
      let state = { name: me.full_name || me.email, email: me.email, editing: null, view: "panel", at: new Date().toISOString() };
      const ch = sb.channel("agenda:equipo", { config: { private: true, presence: { key: me.id } } });
      ch.on("postgres_changes", { event: "*", schema: "public", table: "ops" }, (p) => { if (p.eventType === "DELETE") { if (p.old && p.old.e) H.opDelete(p.old.e); else H.resync(); } else H.opUpsert(fromDb(p.new)); })
        .on("postgres_changes", { event: "*", schema: "public", table: "profiles" }, (p) => { if (p.eventType !== "DELETE") H.personUpsert(p.new); })
        .on("presence", { event: "sync" }, () => H.presence(ch.presenceState()))
        .subscribe((status) => {
          H.status(status === "SUBSCRIBED" ? "live" : status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED" ? "off" : "connecting");
          if (status === "SUBSCRIBED") { ch.track(state).catch(() => {}); H.resync(); }
        });
      return { track: (x) => { state = { ...state, ...x, at: new Date().toISOString() }; ch.track(state).catch(() => {}); }, close: () => sb.removeChannel(ch) };
    }
  };
}

function makeDemo() {
  const D = (n) => G.addD(G.today(), n);
  const awb = (p, b) => { const s = String(b).padStart(7, "0"); return `${p}-${s}${Number(s) % 7}`; };
  const me = { id: "demo-yo", email: `demo@${DOMAIN}`, full_name: "Usuario demo", role: "admin", active: true, allowed_domain: DOMAIN, default_role: "operador" };
  let people = [
    { ...me, created_at: new Date().toISOString(), last_seen_at: new Date().toISOString() },
    { id: "demo-ana", email: `ana.demo@${DOMAIN}`, full_name: "Ana Demo", role: "operador", active: true, created_at: new Date().toISOString(), last_seen_at: new Date().toISOString() },
    { id: "demo-luis", email: `luis.demo@${DOMAIN}`, full_name: "Luis Demo", role: "lector", active: true, created_at: new Date().toISOString(), last_seen_at: null }
  ];
  const base = { lp: false, hs: "", hl: "", vu: "", pz: null, kg: null, st: "Activo", n: "", resp: null };
  let ops = [
    { ...base, e: "BEA990101", t: "X", c: "QR", a: awb("157", 1234567), o: "BCN", d: "DOH", s: D(0), hs: "08:35", l: D(0), hl: "16:20", vu: "QR138", pz: 7, kg: 160, cl: "CLIENTE DEMO 1", resp: "demo-yo" },
    { ...base, e: "BEA990102", t: "X", c: "LH", a: awb("020", 2811477), o: "BCN", d: "PEK", s: D(1), hs: "18:20", l: D(2), hl: "10:05", vu: "LH1815 / LH722", pz: 4, kg: 436, cl: "CLIENTE DEMO 2", resp: "demo-ana", n: "Refrigerado +2/+8 °C" },
    { ...base, e: "BIA990103", t: "I", c: "CA", a: awb("999", 9728844), o: "SZX", d: "BCN", s: D(-1), l: D(-1), lp: true, cl: "IMPORTADOR DEMO" },
    { ...base, e: "BEA990104", t: "X", c: "TK", a: awb("235", 4700519), o: "BCN", d: "CPT", s: D(-2), l: D(0), hl: "12:05", vu: "TK1856 / TK0044", pz: 2, kg: 72, cl: "CLIENTE DEMO 3", resp: "demo-ana" },
    { ...base, e: "BEA990105", t: "X", c: "LX", a: awb("724", 8876906), o: "BCN", d: "PUJ", s: D(3), hs: "19:55", l: D(4), lp: true, vu: "LX1957", pz: 1, kg: 16, cl: "CLIENTE DEMO 4", resp: "demo-yo" },
    { ...base, e: "BEA990106", t: "X", c: "EY", a: awb("607", 5684794), o: "BCN", d: "CGK", s: D(-5), l: D(-3), cl: "CLIENTE DEMO 5" },
    { ...base, e: "BEA990107", t: "X", c: "DL", a: awb("006", 3355104), o: "BCN", d: "MIA", s: D(6), l: D(6), pz: 3, kg: 170, cl: "CLIENTE DEMO 6" },
    { ...base, e: "BEA990108", t: "X", c: "QR", a: awb("157", 5407953), o: "BCN", d: "KUL", s: D(9), l: D(10), st: "Cancelado", cl: "CLIENTE DEMO 1" }
  ].map((o) => ({ ...o, rev: 1, updatedAt: new Date().toISOString(), updatedBy: "demo-yo" }));
  let audit = [], aid = 1, H = null, authCb = null, signed = true;
  const log = (action, key, fields, before, after) => audit.unshift({ id: aid++, at: new Date().toISOString(), user_email: me.email, action, entity: "op", key, via: "web", fields, before, after });
  const later = (f) => setTimeout(f, 30);
  return {
    kind: "demo",
    folders: async () => SP.demo(G.today()),
    getSession: async () => (signed ? { user: { email: me.email } } : null),
    onAuth: (cb) => { authCb = cb; return () => (authCb = null); },
    sendCode: async () => {}, verifyCode: async () => { signed = true; later(() => authCb && authCb("SIGNED_IN", {})); },
    signInPassword: async () => { signed = true; later(() => authCb && authCb("SIGNED_IN", {})); },
    register: async () => ({ ok: true, active: true }), changePassword: async () => {},
    resetPassword: async () => ({ ok: true, password: "Demo-2468-Xk7p-35" }),
    microsoft: async () => {}, signOut: async () => { signed = false; later(() => authCb && authCb("SIGNED_OUT", null)); },
    me: async () => ({ ...people.find((p) => p.id === me.id), allowed_domain: DOMAIN, default_role: me.default_role }),
    setName: async (n) => { people = people.map((p) => (p.id === me.id ? { ...p, full_name: n } : p)); later(() => H && H.personUpsert(people.find((p) => p.id === me.id))); },
    loadOps: async () => ops.map((o) => ({ ...o })),
    loadPeople: async () => people.map((p) => ({ ...p })),
    history: async (key, limit) => audit.filter((x) => !key || x.key === key).slice(0, limit || 40),
    save: async (op, rev) => {
      const cur = ops.find((x) => x.e === op.e);
      if ((rev || 0) === 0 ? cur : !cur || cur.rev !== rev) throw conflictErr(cur ? { ...cur } : null);
      const it = { ...toDb(op), rev: cur ? cur.rev + 1 : 1, updatedAt: new Date().toISOString(), updatedBy: me.id };
      const fields = cur ? G.FIELDS.filter((k) => String(cur[k] ?? "") !== String(it[k] ?? "")) : [];
      ops = cur ? ops.map((x) => (x.e === op.e ? it : x)) : [...ops, it];
      log(cur ? "update" : "create", op.e, fields, cur ? toDb(cur) : null, toDb(it));
      later(() => H && H.opUpsert({ ...it }));
      return { ...it };
    },
    del: async (op) => {
      const cur = ops.find((x) => x.e === op.e);
      if (!cur || cur.rev !== op.rev) throw conflictErr(cur ? { ...cur } : null);
      ops = ops.filter((x) => x.e !== op.e); log("delete", op.e, [], toDb(cur), null);
      later(() => H && H.opDelete(op.e));
    },
    bulk: async (items) => {
      let c = 0, u = 0;
      items.forEach((it) => { const i = ops.findIndex((x) => x.e === it.e); if (i >= 0) { ops[i] = { ...ops[i], ...it, rev: ops[i].rev + 1, updatedAt: new Date().toISOString() }; u++; } else { ops.push({ ...G.EMPTY, ...it, rev: 1, updatedAt: new Date().toISOString() }); c++; } log(i >= 0 ? "update" : "create", it.e, [], null, it); });
      return { created: c, updated: u, errors: [] };
    },
    updateUser: async (id, p) => {
      const t = people.find((x) => x.id === id), n = { ...t, ...p };
      if (t.role === "admin" && t.active && !(n.role === "admin" && n.active) && !people.some((x) => x.id !== id && x.role === "admin" && x.active)) throw new Error("last_admin");
      people = people.map((x) => (x.id === id ? n : x)); later(() => H && H.personUpsert(n)); return n;
    },
    setDefaultRole: async (r) => { me.default_role = r; },
    subscribe: (m, handlers) => {
      H = handlers; let st = { name: m.full_name || m.email, email: m.email, editing: null };
      const push = () => H && H.presence({ [m.id]: [st], "demo-ana": [{ name: "Ana Demo", email: `ana.demo@${DOMAIN}`, editing: "BEA990102" }] });
      later(() => { H.status("live"); push(); });
      return { track: (x) => { st = { ...st, ...x }; push(); }, close: () => (H = null) };
    }
  };
}

/* =====================================================================
   Estado de la agenda (sesión, datos, tiempo real, presencia)
   ===================================================================== */
function useAgenda() {
  const [phase, setPhase] = useState("boot");
  const [me, setMe] = useState(null), [ops, setOps] = useState([]), [people, setPeople] = useState([]), [recent, setRecent] = useState([]);
  const [rt, setRt] = useState("connecting"), [online, setOnline] = useState({}), [err, setErr] = useState(""), [sync, setSync] = useState(null);
  const B = useRef(null), sub = useRef(null), entering = useRef(false), phaseRef = useRef("boot"), meRef = useRef(null);
  phaseRef.current = phase; meRef.current = me;
  const upOp = (it) => setOps((L) => { const i = L.findIndex((x) => x.e === it.e); if (i < 0) return [...L, it]; if ((L[i].rev || 0) > (it.rev || 0)) return L; const n = [...L]; n[i] = it; return n; });
  const rmOp = (e) => setOps((L) => L.filter((x) => x.e !== e));
  const upPerson = (p) => setPeople((L) => { const i = L.findIndex((x) => x.id === p.id); if (i < 0) return [...L, p]; const n = [...L]; n[i] = { ...L[i], ...p }; return n; });
  const recentRef = useRef(debounce(async () => { try { setRecent(await B.current.history(null, 30)); } catch (e) {} }, 700));
  const loadAll = async () => {
    const [o, p] = await Promise.all([B.current.loadOps(), B.current.loadPeople()]);
    setOps(o); setPeople(p); setSync(new Date()); recentRef.current();
  };
  const refreshMe = async () => {
    const m = await B.current.me();
    if (!m || !m.active) { if (sub.current) sub.current.close(); sub.current = null; setMe(m); setPhase(m ? "inactive" : "error"); return; }
    setMe(m);
  };
  const enter = async () => {
    if (entering.current) return; entering.current = true;
    try {
      const m = await B.current.me();
      if (!m) { setErr("Tu usuario no tiene perfil en la agenda. Pide ayuda a un administrador."); setPhase("error"); return; }
      setMe(m);
      if (!m.active) { setPhase("inactive"); return; }
      await loadAll();
      setPhase("ready");
      if (sub.current) sub.current.close();
      sub.current = B.current.subscribe(m, {
        opUpsert: (it) => { upOp(it); setSync(new Date()); recentRef.current(); },
        opDelete: (e) => { rmOp(e); setSync(new Date()); recentRef.current(); },
        personUpsert: (p) => { upPerson(p); if (meRef.current && p.id === meRef.current.id) refreshMe().catch(() => {}); },
        presence: (st) => setOnline(st || {}),
        status: setRt,
        resync: () => loadAll().catch(() => {})
      });
    } catch (e) { setErr(errText(e)); setPhase("error"); }
    finally { entering.current = false; }
  };
  useEffect(() => {
    if (!DEMO && (!CFG.supabaseUrl || !CFG.supabaseKey || !window.supabase)) { setPhase("setup"); return; }
    let off = () => {};
    try { B.current = DEMO ? makeDemo() : makeSupabase(); } catch (e) { setErr(errText(e)); setPhase("error"); return; }
    (async () => {
      try {
        off = B.current.onAuth((ev) => {
          if (ev === "SIGNED_OUT") { if (sub.current) sub.current.close(); sub.current = null; setMe(null); setOps([]); setOnline({}); setPhase("login"); }
          else if (ev === "SIGNED_IN" && phaseRef.current !== "ready") enter();
        });
        const s = await B.current.getSession();
        if (s) await enter(); else setPhase("login");
      } catch (e) { setErr(errText(e)); setPhase("error"); }
    })();
    return () => { off(); if (sub.current) sub.current.close(); };
  }, []);
  // Cuenta pendiente de aprobación: comprueba sola cada 20 s si ya tiene acceso.
  useEffect(() => {
    if (phase !== "inactive") return;
    const t = setInterval(() => { if (document.visibilityState === "visible") enter(); }, 20000);
    return () => clearInterval(t);
  }, [phase]);
  // Red de seguridad: si el tiempo real se corta, recarga cada pollSeconds; y siempre al volver a la pestaña.
  useEffect(() => {
    if (phase !== "ready") return;
    let last = Date.now();
    const re = () => { if (Date.now() - last > 8000) { last = Date.now(); loadAll().catch(() => {}); } };
    const onVis = () => { if (document.visibilityState === "visible") re(); };
    document.addEventListener("visibilitychange", onVis); window.addEventListener("online", re);
    const t = rt !== "live" ? setInterval(() => { if (document.visibilityState === "visible") loadAll().catch(() => setRt("off")); }, Math.max(10, Number(CFG.pollSeconds) || 30) * 1000) : null;
    return () => { document.removeEventListener("visibilitychange", onVis); window.removeEventListener("online", re); if (t) clearInterval(t); };
  }, [phase, rt]);
  const api = {
    folders: (after) => B.current.folders(after),
    save: async (op, rev) => { const it = await B.current.save(op, rev); upOp(it); recentRef.current(); return it; },
    del: async (op) => { await B.current.del(op); rmOp(op.e); recentRef.current(); },
    bulk: async (items) => { const r = await B.current.bulk(items); await loadAll(); return r; },
    updateUser: async (id, p) => { const r = await B.current.updateUser(id, p); upPerson(r); if (me && id === me.id) await refreshMe(); return r; },
    setDefaultRole: async (r) => { await B.current.setDefaultRole(r); setMe((m) => ({ ...m, default_role: r })); },
    setName: async (n) => { await B.current.setName(n); await refreshMe(); upPerson({ id: me.id, full_name: n }); },
    history: (key, limit) => B.current.history(key, limit),
    track: (x) => sub.current && sub.current.track(x),
    sendCode: (e) => B.current.sendCode(e), verifyCode: (e, c) => B.current.verifyCode(e, c), microsoft: () => B.current.microsoft(),
    signInPassword: (e, p) => B.current.signInPassword(e, p), register: (e, p, n) => B.current.register(e, p, n),
    resetPassword: (id) => B.current.resetPassword(id), changePassword: (p) => B.current.changePassword(p), recheck: () => enter(),
    signOut: () => B.current.signOut(), reload: () => loadAll()
  };
  return { phase, me, ops, people, recent, rt, online, err, sync, api };
}

/* =====================================================================
   Componentes de diseño (paleta y estilo originales de la agenda)
   ===================================================================== */
const inp = "rounded-lg border border-line bg-polar px-2.5 py-1.5 text-sm text-ink focus:outline-none focus:ring-2 focus:ring-ink";
const fbtn = "rounded-lg border px-3 py-1.5 text-sm transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink";
const btnW = cx(fbtn, "border-line bg-white text-ink hover:border-glacier-500");
const btnR = "rounded-lg bg-racing px-3.5 py-1.5 text-sm font-medium text-white transition-colors duration-150 hover:bg-racing-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2 disabled:opacity-50";
const Seg = ({ v, set, items }) => items.map(([k, l]) => h("button", { key: k, type: "button", "aria-pressed": v === k, onClick: () => set(k), className: cx(fbtn, v === k ? "border-racing bg-racing/10 font-medium text-racing" : "border-line bg-white text-ink/70 hover:border-glacier-500") }, l));
const SitTag = ({ o }) => {
  if (o.sp && o.st !== "Cancelado") return h("span", { className:"stage-tag " + o.sp.stage },
    h(Icon, { kind:o.sp.stage, size:15 }), sit(o));
  const s = o.st === "Cancelado" ? "Cancelado" : sit(o);
  return h(Frag, null,
    h("span", { className: cx("whitespace-nowrap rounded-full px-2 py-0.5 text-[11px]", s.includes("hoy") ? "border border-racing font-semibold text-racing" : s === "Cancelado" ? "bg-polar text-ink/40 line-through" : s === "En vuelo" ? "bg-glacier-700 text-white" : "bg-glacier-50 text-ink/60") }, s),
    o.lp && o.st !== "Cancelado" && h("span", { className: "ml-1 whitespace-nowrap rounded-full border border-dashed border-glacier-500 px-2 py-0.5 text-[11px] text-glacier-700" }, "llegada sin confirmar"));
};
const Pnl = ({ t, d, className = "", right, children }) => h("section", { className: cx("min-w-0 rounded-2xl border border-line bg-white p-5", className) },
  h("div", { className: "flex items-start gap-2" }, h("div", { className: "min-w-0 flex-1" }, h("h3", { className: "text-base font-semibold tracking-tight text-ink" }, t), d && h("p", { className: "text-xs text-ink/55" }, d)), right),
  h("div", { className: "mt-3" }, children));
const Bars = ({ items }) => {
  const m = Math.max(1, ...items.map((x) => x[1]));
  return items.length ? h("ul", { className: "space-y-2" }, items.map(([k, v]) => h("li", { key: k, className: "flex items-center gap-3 text-sm" }, h("span", { className: "w-12 font-mono text-xs text-ink/70" }, k), h("span", { className: "h-2.5 flex-1 overflow-hidden rounded-full bg-glacier-50" }, h("span", { className: "block h-full rounded-full bg-glacier-500 transition-all duration-200", style: { width: `${(v / m) * 100}%` } })), h("span", { className: "w-6 text-right text-xs text-ink/60" }, v)))) : h("p", { className: "text-sm text-ink/50" }, "Sin datos todavía.");
};
const Empty = ({ children }) => h("p", { className: "rounded-xl border border-dashed border-glacier-500 bg-glacier-50 p-6 text-center text-sm text-ink/70" }, children);
const Msg = ({ m }) => (m ? h("div", { role: "alert", className: cx("mt-4 rounded-xl border px-3 py-2 text-sm", m.t === "err" ? "border-racing bg-racing/10 text-racing" : "border-glacier-500 bg-glacier-50 text-ink") }, h("ul", { className: "list-disc space-y-0.5 pl-4" }, m.m.map((x, i) => h("li", { key: i }, x)))) : null);
const Avatar = ({ p, me, editing, size }) => h("span", {
  title: `${p.name || p.email}${editing ? ` · editando ${editing}` : ""}`,
  className: cx("relative inline-flex shrink-0 items-center justify-center rounded-full border-2 font-semibold", size === "lg" ? "h-9 w-9 text-xs" : "h-7 w-7 text-[11px]", me ? "border-racing bg-white text-ink" : "border-glacier-100 bg-glacier-500 text-white")
}, initials(p.name, p.email), editing && h("span", { className: "absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-white bg-racing" }));
const Modal = ({ label, close, wide, children }) => {
  const ref = useRef(null);
  useEffect(() => {
    const f = (e) => e.key === "Escape" && close();
    window.addEventListener("keydown", f);
    const el = ref.current && ref.current.querySelector("[data-autofocus],input:not([readonly]):not([type=checkbox]),select,textarea");
    if (el) el.focus();
    return () => window.removeEventListener("keydown", f);
  }, []);
  return h("div", { className: "no-print fixed inset-0 z-50 flex items-end justify-center bg-ink/40 p-3 sm:items-center", onMouseDown: (e) => e.target === e.currentTarget && close() },
    h("div", { ref, role: "dialog", "aria-modal": "true", "aria-label": label, className: cx("max-h-[92vh] w-full overflow-y-auto rounded-2xl border border-line bg-white p-5", wide ? "max-w-2xl" : "max-w-lg") }, children));
};
const Brand = ({ size }) => h("img", { className: size ? "gsm-brand large" : "gsm-brand", src:"assets/gsm.png", alt:"GSM" });

/* =====================================================================
   Acceso: código por correo @gsmsa.es
   ===================================================================== */
function Shell({ children }) {
  return h("div", { className: "grid min-h-screen bg-polar font-sans text-ink antialiased md:grid-cols-2" },
    h("div", { className: "relative hidden flex-col justify-between overflow-hidden bg-glacier-100 p-10 md:flex" },
      h(Brand, { size: "text-2xl" }),
      h("div", null, h("h2", { className: "max-w-md text-4xl font-semibold leading-[1.02] tracking-[-0.035em]" }, "De la recogida a la entrega."),
        h("ul", { className: "mt-6 space-y-2 text-sm text-ink/75" }, ["Panel, agenda, calendario y tabla", "Compartida en directo con el departamento aéreo", `Solo cuentas @${DOMAIN}`].map((x) => h("li", { key: x, className: "flex items-center gap-2" }, h("span", { className: "h-1.5 w-1.5 rounded-full bg-racing" }), x)))),
      h("p", { className: "text-xs text-ink/55" }, "Gestión de Servicios Marítimos, Aéreos y Terrestres, S.A.")),
    h("div", { className: "flex items-center justify-center p-5" }, h("div", { className: "w-full max-w-sm rounded-2xl border border-line bg-white p-7" }, h("span", { className: "md:hidden" }, h(Brand)), children)));
}
function CodeLogin({ api }) {
  const [step, setStep] = useState("email"), [user, setUser] = useState(""), [code, setCode] = useState(""), [busy, setBusy] = useState(false), [msg, setMsg] = useState(""), [wait, setWait] = useState(0);
  const email = (user.includes("@") ? user : `${user}@${DOMAIN}`).trim().toLowerCase();
  useEffect(() => { if (!wait) return; const t = setTimeout(() => setWait(wait - 1), 1000); return () => clearTimeout(t); }, [wait]);
  const send = async (ev) => {
    if (ev) ev.preventDefault(); setMsg("");
    if (!emailOk(email)) return setMsg(`Usa tu correo corporativo @${DOMAIN}.`);
    setBusy(true);
    try { await api.sendCode(email); setStep("code"); setWait(60); setCode(""); }
    catch (e) { setMsg(errText(e)); }
    finally { setBusy(false); }
  };
  const verify = async (ev) => {
    ev.preventDefault(); setMsg("");
    const c = code.replace(/\D/g, "");
    if (c.length < 6) return setMsg("Escribe el código que te hemos enviado.");
    setBusy(true);
    try { await api.verifyCode(email, c); setMsg(""); }
    catch (e) { setMsg(errText(e)); setBusy(false); }
  };
  return h(Shell, null,
    h("h1", { className: "mt-4 text-2xl font-semibold tracking-[-0.03em]" }, "Accede a tu agenda"),
    step === "email" ? h("form", { onSubmit: send, noValidate: true },
      h("p", { className: "mt-1 text-sm text-ink/60" }, "Te enviaremos un código de acceso a tu correo. La primera vez, así te registras."),
      h("label", { htmlFor: "login-email", className: "mt-6 block text-xs text-ink/65" }, "Correo corporativo"),
      h("div", { className: "mt-1 flex items-stretch overflow-hidden rounded-lg border border-line bg-polar focus-within:ring-2 focus-within:ring-ink" },
        h("input", { id: "login-email", type: "text", inputMode: "email", autoComplete: "username", value: user, onChange: (e) => setUser(e.target.value.trim()), placeholder: "nombre", className: "min-w-0 flex-1 bg-transparent px-3 py-2.5 text-base text-ink focus:outline-none", "data-autofocus": true }),
        !user.includes("@") && h("span", { className: "flex items-center border-l border-line bg-glacier-50 px-3 text-sm text-ink/70" }, "@" + DOMAIN)),
      h("button", { type: "submit", disabled: busy || !user, className: cx(btnR, "mt-5 w-full py-3 text-base") }, busy ? "Enviando…" : "Enviarme el código"),
      CFG.microsoftLogin && h("button", { type: "button", onClick: () => api.microsoft().catch((e) => setMsg(errText(e))), className: cx(btnW, "mt-3 w-full py-3") }, "Entrar con Microsoft 365"))
    : h("form", { onSubmit: verify, noValidate: true },
      h("p", { className: "mt-1 text-sm text-ink/60" }, "Hemos enviado un código a ", h("b", { className: "text-ink" }, email), ". Mira también en correo no deseado."),
      h("label", { htmlFor: "login-code", className: "mt-6 block text-xs text-ink/65" }, "Código"),
      h("input", { id: "login-code", type: "text", inputMode: "numeric", autoComplete: "one-time-code", maxLength: 10, value: code, onChange: (e) => setCode(e.target.value.replace(/\D/g, "")), className: cx(inp, "mt-1 w-full py-2.5 text-center font-mono text-2xl tracking-[0.4em]"), "data-autofocus": true }),
      h("button", { type: "submit", disabled: busy, className: cx(btnR, "mt-5 w-full py-3 text-base") }, busy ? "Entrando…" : "Entrar"),
      h("div", { className: "mt-4 flex items-center justify-between text-xs" },
        h("button", { type: "button", onClick: () => { setStep("email"); setMsg(""); }, className: "text-glacier-700 underline" }, "Cambiar correo"),
        h("button", { type: "button", disabled: wait > 0 || busy, onClick: () => send(), className: "text-glacier-700 underline disabled:text-ink/40 disabled:no-underline" }, wait > 0 ? `Reenviar en ${wait} s` : "Reenviar código"))),
    msg && h("p", { role: "alert", className: "mt-4 rounded-lg border border-racing bg-racing/10 px-3 py-2 text-sm text-racing" }, msg),
    h("p", { className: "mt-5 text-xs text-ink/50" }, `Solo pueden entrar cuentas @${DOMAIN}. Tus datos de acceso los gestiona Supabase; la agenda no guarda contraseñas.`));
}
const pwProblem = (p) => (String(p).length < 10 ? "La contraseña debe tener al menos 10 caracteres." : new TextEncoder().encode(p).length > 72 ? "La contraseña es demasiado larga (máximo 72 caracteres)." : !/[A-Za-zÀ-ÿ]/.test(p) || !/[0-9]/.test(p) ? "La contraseña debe tener letras y números." : "");
const UserField = ({ id, user, setUser }) => h(Frag, null,
  h("label", { htmlFor: id, className: "mt-5 block text-xs text-ink/65" }, "Correo corporativo"),
  h("div", { className: "mt-1 flex items-stretch overflow-hidden rounded-lg border border-line bg-polar focus-within:ring-2 focus-within:ring-ink" },
    h("input", { id, type: "text", inputMode: "email", autoComplete: "username", autoCapitalize: "none", spellCheck: false, value: user, onChange: (e) => setUser(e.target.value.trim()), placeholder: "nombre", className: "min-w-0 flex-1 bg-transparent px-3 py-2.5 text-base text-ink focus:outline-none" }),
    !user.includes("@") && h("span", { className: "flex items-center border-l border-line bg-glacier-50 px-3 text-sm text-ink/70" }, "@" + DOMAIN)));
const PwField = ({ id, label, value, set, auto, show }) => h(Frag, null,
  h("label", { htmlFor: id, className: "mt-4 block text-xs text-ink/65" }, label),
  h("input", { id, type: show ? "text" : "password", autoComplete: auto, value, onChange: (e) => set(e.target.value), className: cx(inp, "mt-1 w-full py-2.5 text-base") }));
function Login({ api }) {
  const [mode, setMode] = useState(/(?:^|[?&])registro(?:[=&]|$)/.test(location.search.slice(1)) ? "crear" : "entrar");
  const [user, setUser] = useState(""), [pw, setPw] = useState(""), [pw2, setPw2] = useState(""), [name, setName] = useState(""), [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false), [msg, setMsg] = useState("");
  const email = (user.includes("@") ? user : `${user}@${DOMAIN}`).trim().toLowerCase();
  const go = (m) => { setMode(m); setMsg(""); setPw(""); setPw2(""); };
  const entrar = async (ev) => {
    ev.preventDefault(); setMsg("");
    if (!emailOk(email)) return setMsg(`Usa tu correo corporativo @${DOMAIN}.`);
    if (!pw) return setMsg("Escribe tu contraseña.");
    setBusy(true);
    try { await api.signInPassword(email, pw); } catch (e) { setMsg(errText(e)); setBusy(false); }
  };
  const crear = async (ev) => {
    ev.preventDefault(); setMsg("");
    if (name.trim().length < 2) return setMsg("Escribe tu nombre y apellido.");
    if (!emailOk(email)) return setMsg(`Usa tu correo corporativo @${DOMAIN}.`);
    const p = pwProblem(pw); if (p) return setMsg(p);
    if (pw !== pw2) return setMsg("Las dos contraseñas no coinciden.");
    setBusy(true);
    try { await api.register(email, pw, name.trim()); await api.signInPassword(email, pw); }
    catch (e) { setMsg(errText(e)); setBusy(false); }
  };
  const showBox = h("label", { className: "mt-3 flex items-center gap-2 text-xs text-ink/65" }, h("input", { type: "checkbox", checked: show, onChange: (e) => setShow(e.target.checked) }), "Mostrar contraseña");
  return h(Shell, null,
    mode === "entrar" ? h("form", { onSubmit: entrar, noValidate: true },
      h("h1", { className: "mt-4 text-2xl font-semibold tracking-[-0.03em]" }, "Accede a tu agenda"),
      h("p", { className: "mt-1 text-sm text-ink/60" }, "Entra con tu correo de GSM y tu contraseña."),
      h(UserField, { id: "login-email", user, setUser }),
      h(PwField, { id: "login-pw", label: "Contraseña", value: pw, set: setPw, auto: "current-password", show }),
      showBox,
      h("button", { type: "submit", disabled: busy || !user, className: cx(btnR, "mt-5 w-full py-3 text-base") }, busy ? "Entrando…" : "Entrar"),
      h("button", { type: "button", onClick: () => go("crear"), className: cx(btnW, "mt-3 w-full py-2.5") }, "¿Primera vez? Crea tu cuenta"),
      h("p", { className: "mt-4 text-xs text-ink/55" }, "¿Has olvidado la contraseña? Pide a un administrador del departamento que te la restablezca desde «Equipo»."))
    : h("form", { onSubmit: crear, noValidate: true },
      h("h1", { className: "mt-4 text-2xl font-semibold tracking-[-0.03em]" }, "Crea tu cuenta"),
      h("p", { className: "mt-1 text-sm text-ink/60" }, "Con tu correo de GSM. Después, un administrador del departamento aéreo aprueba tu acceso."),
      h("label", { htmlFor: "reg-name", className: "mt-5 block text-xs text-ink/65" }, "Nombre y apellido"),
      h("input", { id: "reg-name", value: name, onChange: (e) => setName(e.target.value), maxLength: 80, autoComplete: "name", className: cx(inp, "mt-1 w-full py-2.5 text-base") }),
      h(UserField, { id: "reg-email", user, setUser }),
      h(PwField, { id: "reg-pw", label: "Contraseña (mínimo 10 caracteres, letras y números)", value: pw, set: setPw, auto: "new-password", show }),
      h(PwField, { id: "reg-pw2", label: "Repite la contraseña", value: pw2, set: setPw2, auto: "new-password", show }),
      showBox,
      h("button", { type: "submit", disabled: busy, className: cx(btnR, "mt-5 w-full py-3 text-base") }, busy ? "Creando la cuenta…" : "Crear cuenta"),
      h("button", { type: "button", onClick: () => go("entrar"), className: "mt-4 text-xs text-glacier-700 underline" }, "Ya tengo cuenta: entrar")),
    msg && h("p", { role: "alert", className: "mt-4 rounded-lg border border-racing bg-racing/10 px-3 py-2 text-sm text-racing" }, msg),
    h("p", { className: "mt-5 text-xs text-ink/50" }, `Solo cuentas @${DOMAIN}. Supabase guarda la contraseña cifrada: nadie del equipo puede verla.`));
}
const Notice = ({ title, children }) => h(Shell, null, h("h1", { className: "mt-4 text-2xl font-semibold tracking-[-0.03em]" }, title), children);

/* =====================================================================
   Vistas
   ===================================================================== */
const SP = window.GSMFolders;
const icons = {
  PICK: "M2 6h12v11H8m-4 0H2V6m12 4h4l4 4v3h-2m-4 0h-2M8 18a2 2 0 1 1-4 0 2 2 0 0 1 4 0m12 0a2 2 0 1 1-4 0 2 2 0 0 1 4 0",
  FOH: "M2 3h3l3 15h13M10 19a1.5 1.5 0 1 1-3 0 1.5 1.5 0 1 1 3 0M21 19a1.5 1.5 0 1 1-3 0 1.5 1.5 0 1 1 3 0M10 6h10v9H10zM15 6v4",
  S: "M2 21h20M3 11l4 1 4-2-5-6 3-1 7 5 4-2q3-1 2 2l-15 8-4-1z",
  L: "M2 21h20M3 4l3 1 2 4 4 1 1-7 3 1 1 8 4 1q3 2 0 3L4 12z",
  transit: "M3 10h6l6-8h2l-3 8h6q4 2 0 4h-6l3 8h-2l-6-8H3l-2 2V8z",
  issue: "M12 3 2 21h20L12 3zm0 6v5m0 3v.2",
  customs: "M2 8l10-5 10 5H2zm3 3v7m5-7v7m4-7v7m5-7v7M2 21h20",
  delivered: "M3 12l6 6L21 6",
  tracking: "M3 11a8 8 0 1 0 16 0 8 8 0 1 0-16 0m14 6 5 5m-11-15v5l3 2",
  invoice: "M5 3h14v18l-3-2-4 2-4-2-3 2zM9 8h6m-6 4h6",
  folder: "M2 6q0-2 2-2h6l2 3h8q2 0 2 2v10H2z"
};
const iconKey = { pickupToday:"PICK", pickup:"PICK", delivery:"PICK", DELIVERY:"PICK", courier:"PICK",
  fsu:"FOH", terminal:"FOH", RCS:"FOH", RCF:"FOH", DEP:"S", ARR:"L", arrived:"L", noa:"L",
  DLV:"delivered", pod:"invoice", draft:"invoice", review:"issue" };
function Icon({ kind, size = 17 }) {
  return h("svg", { viewBox:"0 0 24 24", width:size, height:size, fill:"none", stroke:"currentColor",
    strokeWidth:1.75, strokeLinecap:"round", strokeLinejoin:"round", "aria-hidden":true, className:"gsm-icon" },
    h("path", { d:icons[iconKey[kind] || kind] || icons.folder }));
}
const eventIcon = x => x.k === "NOW" ? x.o.sp.stage : x.k;
const eventGroup = { PICK:"PICK", DELIVERY:"PICK", FOH:"FOH", RCS:"FOH", RCF:"FOH", S:"S", DEP:"S", L:"L", ARR:"L" };
function useFolders(api, userId) {
  const [feed, setFeed] = useState(null);
  const [status, setStatus] = useState("loading");
  useEffect(() => {
    let previous = null, stopped = false, busy = false;
    async function read() {
      if (busy || document.hidden) return;
      busy = true;
      try {
        const data = await api.folders(previous);
        if (stopped) return;
        if (data) { setFeed(data); previous = data.seen; }
        setStatus(previous ? Date.now() - Date.parse(previous) > 5 * 60000 ? "late" : "ok" : "empty");
      } catch {
        if (!stopped) setStatus("error");
      } finally { busy = false; }
    }
    read();
    const timer = setInterval(read, 30000);
    document.addEventListener("visibilitychange", read);
    window.addEventListener("online", read);
    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", read);
      window.removeEventListener("online", read);
    };
  }, [userId]);
  return { feed, status };
}
function FolderSignal({ feed, status }) {
  const source = feed?.mode === "onedrive" ? "SharePoint vía OneDrive" : feed?.mode === "demo" ? "Simulación" : "SharePoint";
  const state = { loading:"Consultando carpetas…", empty:"Pendiente de la primera lectura",
    late:"Lectura desactualizada", error:"Sin conexión con las carpetas" }[status];
  return h("span", { className:"feed-signal " + status, role:"status" }, source, " · ",
    state && state + (feed ? " · " : ""), feed && "Última lectura " + fmtDT(feed.seen));
}
function Operations({ ops, open, onDay, inspect }) {
  const cases = ops.filter(o => o.sp && o.st !== "Cancelado");
  const [choice, change] = useState("");
  if (!cases.length) return null;
  const counts = {};
  cases.forEach(o => { counts[o.sp.stage] = (counts[o.sp.stage] || 0) + 1; });
  const active = counts[choice] ? choice : "";
  const today = cases.flatMap(o => SP.timeline(o, TODAY, false)).filter(e => e.d === TODAY);
  const moving = new Set(today.map(x => x.o.e));
  const visible = cases.filter(o => !active || o.sp.stage === active).sort((a,b) => {
    const rank = o => ["issue","review"].includes(o.sp.stage) ? 0 : moving.has(o.e) ? 1 : 2;
    return rank(a)-rank(b) || a.e.localeCompare(b.e);
  });
  const pick = (k, label, count) => h("button", { key:k, "aria-pressed":active === k, onClick:() => change(k) },
    k && h(Icon, {kind:k}), label, h("b", null, count));
  return h("section", { className:"ops-board" },
    h("div", { className:"ops-head" },
      h("div",null, h("p", null, cap(fmtD(TODAY, { weekday:"long", day:"numeric", month:"long" }))),
        h("h2", null,"Expedientes en curso")),
      h("button", { className:"ops-jump", onClick:() => onDay(TODAY) }, today.length, " movimientos hoy ↗")),
    h("div",{ className:"stage-list" }, pick("", "Todos", cases.length),
      Object.keys(counts).sort((a,b) => counts[b]-counts[a]).map(k => pick(k, SP.stages[k], counts[k]))),
    h("div", { className:"ops-list" }, visible.map(o => {
      const events = SP.timeline(o, TODAY, false).filter(x => x.k !== "MOVE");
      const confirmed = events.filter(x => x.d === TODAY && x.source === "fsu").at(-1);
      const next = confirmed || events.find(x => x.d >= TODAY) || events.at(-1);
      return h("button", { key:o.e, onClick:() => open(o) },
        h("strong",null,o.e), h("span",null,G.TP[o.t]," · ", o.o || "—", " → ", o.d || "—"),
        h(SitTag,{o}), h("span",{ className:"next-event" },next ?
          [G.dmy(next.d).slice(0,5),next.t,next.label].filter(Boolean).join(" · ") : "Sin fecha confirmada"), h("span",null,"↗"));
    })),
    h("button", { className:"ops-all", onClick:() => inspect(active) }, "Ver en la tabla · ", visible.length, " →"));
}
function FolderInfo({ o }) {
  const events = SP.timeline(o, TODAY, false);
  return h("section", { className:"folder-info" },
    h("h4",null,"SharePoint · ", o.sp.rows.length > 1 ? "Revisar ubicaciones" : "Carpeta actual"),
    o.sp.rows.map((r,i) => h("p",{key:i}, G.TP[r.t], " / ",r.folder || "Raíz", r.o && " · "+r.o+" → "+r.d,
      o.sp.rows.length > 1 && r.events.filter(x => ["S","L"].includes(x.k)).map(x => " · " + SP.labels[x.k] + " " + G.dmy(x.d)).join(""),
      r.warnings ? " · Revisar documentos" : "")),
    events.length > 0 && h("ol",null,events.map(x => h("li",{key:x.id},
      h(Icon,{kind:x.k}),h("time",null,G.dmy(x.d)," ",x.t), h("strong",null,x.label, x.airport && " · "+x.airport),
      h("small",null,{fsu:"FSU "+x.k,folder:"Carpeta",order:"Albarán",manual:"Agenda",sync:"SharePoint"}[x.source])))),
    !events.length && h("p",null,"Pendiente de fechas operativas."),
    o.sp.moves.length > 0 && h("small", null, "Ubicación observada el ",fmtDT(o.sp.moves[0].at)));
}

const hit = (o, F, meId) => {
  const q = G.deacc(F.q).toLowerCase().trim();
  const hay = G.deacc([o.e, o.cl, o.a, (o.a || "").replace("-", ""), o.c, o.o, o.d, o.n, o.vu, sit(o), ...(o.sp?.rows || []).map(r => r.folder), G.city(o.d), G.city(o.o)].join(" ")).toLowerCase();
  const s = o.st === "Cancelado" ? "Cancelado" : sit(o);
  return (!q || q.split(/\s+/).every((w) => hay.includes(w))) && (!F.t || o.t === F.t) && (!F.c || o.c === F.c) && (!F.d || o.d === F.d) && (!F.sit || s === F.sit) && (!F.folders || !!o.sp)
    && (!F.resp || (F.resp === "mine" ? o.resp === meId : F.resp === "none" ? !o.resp : o.resp === F.resp))
    && (F.canc || F.sit === "Cancelado" || o.st !== "Cancelado");
};
const evsIn = (ops, F, meId, a, b) => ops.filter(o => hit(o, F, meId))
  .flatMap(o => SP.timeline(o, TODAY))
  .filter(x => x.d >= a && x.d <= b && (!F.ev || (eventGroup[x.k] || x.k) === F.ev))
  .sort((x,y) => x.d.localeCompare(y.d) || Number(x.k === "NOW") - Number(y.k === "NOW")
    || (x.t || "99").localeCompare(y.t || "99") || x.o.e.localeCompare(y.o.e));

function Panel({ ops, open, go, recent, nameOf, meId }) {
  const live = ops.filter((o) => o.st !== "Cancelado"), n = (f) => live.filter(f).length, w7 = G.addD(TODAY, 7);
  const KP = [["Salidas previstas hoy", n((o) => o.s === TODAY), 1], ["Llegadas previstas hoy", n((o) => !o.lp && o.l === TODAY), 1], ["En tránsito", n((o) => ["En vuelo","En tránsito"].includes(sit(o)))], ["Próx. 7 días", n((o) => (o.s > TODAY && o.s <= w7) || (!o.lp && o.l > TODAY && o.l <= w7))], ["Programadas", n((o) => o.s > TODAY)], ["Llegadas pasadas", n((o) => o.l && !o.lp && o.l < TODAY)]];
  const days = Array.from({ length: 14 }, (_, i) => G.addD(TODAY, i)), cnt = (d) => ({ S: live.filter((o) => o.s === d).length, L: live.filter((o) => !o.lp && o.l === d).length });
  const mx = Math.max(1, ...days.map((d) => { const c = cnt(d); return c.S + c.L; }));
  const top = (k) => Object.entries(live.reduce((a, o) => (o[k] && (a[o[k]] = (a[o[k]] || 0) + 1), a), {})).sort((a, b) => b[1] - a[1]).slice(0, 6);
  const hoy = live.flatMap((o) => [["S", o.s, o.hs], ["L", o.lp ? "" : o.l, o.hl]].filter((x) => x[1] === TODAY).map(([k, , t]) => ({ o, k, t }))).sort((a, b) => (a.t || "99").localeCompare(b.t || "99"));
  const mine = live.filter((o) => o.resp === meId && o.st === "Activo" && (o.lp || o.l >= TODAY)).sort((a, b) => a.s.localeCompare(b.s));
  const rev = live.filter((o) => o.st === "Activo" && !o.folderOnly).map((o) => {
    const m = G.mawb(o.a), why = [];
    if (o.lp) why.push("llegada sin confirmar");
    if (m.empty) why.push("sin AWB"); else if (m.bad || !m.ok) why.push("AWB con dígito de control incorrecto");
    if (o.a && live.some((x) => x !== o && x.a === o.a)) why.push("AWB repetido");
    if (!o.resp) why.push("sin responsable");
    return { o, why };
  }).filter((x) => x.why.length);
  const row = (o, right, k) => h("li", { key: o.e + (k || "") }, h("button", { onClick: () => open(o), className: "flex w-full flex-wrap items-center gap-x-2 gap-y-1 rounded-lg bg-polar px-3 py-2 text-left text-sm transition-colors duration-150 hover:bg-glacier-50" }, right));
  return h("div", { className: "space-y-4" },
    h("dl", { className: "grid grid-cols-2 gap-3 md:grid-cols-6" }, KP.map(([l, v, hot]) => h("div", { key: l, className: "rounded-2xl border border-line bg-white p-4" }, h("dd", { className: cx("text-3xl font-semibold tracking-[-0.03em]", hot && v ? "text-racing" : "text-ink") }, v), h("dt", { className: "text-xs text-ink/60" }, l)))),
    h("div", { className: "grid grid-cols-1 gap-4 lg:grid-cols-3" },
      h(Pnl, { className: "lg:col-span-2", t: "Movimientos de los próximos 14 días", d: "Salidas y llegadas por día · pulsa un día para verlo" },
        h("div", { className: "flex h-44 items-end gap-1.5", role: "img", "aria-label": "Gráfico de salidas y llegadas de los próximos 14 días" }, days.map((d) => {
          const c = cnt(d);
          return h("button", { key: d, onClick: () => go(d), title: `${fmtD(d, { day: "numeric", month: "short" })}: ${c.S} salidas, ${c.L} llegadas`, className: "group flex h-full flex-1 flex-col justify-end gap-0.5 text-center focus-visible:outline-none" },
            h("span", { className: "flex flex-col justify-end overflow-hidden rounded-md", style: { height: `${((c.S + c.L) / mx) * 80}%`, minHeight: c.S + c.L ? 6 : 0 } }, h("span", { className: "bg-glacier-100", style: { flex: c.L } }), h("span", { className: "bg-glacier-500 transition-colors duration-150 group-hover:bg-ink", style: { flex: c.S } })),
            h("span", { className: cx("text-[10px]", d === TODAY ? "rounded bg-racing font-bold text-white" : "text-ink/50") }, +d.slice(8)));
        })),
        h("p", { className: "mt-3 flex gap-4 text-xs text-ink/60" }, h("span", null, h("i", { className: "mr-1 inline-block h-2 w-2 rounded-sm bg-glacier-500" }), "Salidas"), h("span", null, h("i", { className: "mr-1 inline-block h-2 w-2 rounded-sm bg-glacier-100" }), "Llegadas"))),
      h(Pnl, { t: "Hoy", d: cap(fmtD(TODAY, { weekday: "long", day: "numeric", month: "long" })) },
        hoy.length ? h("ul", { className: "space-y-1.5" }, hoy.map(({ o, k, t }) => row(o, [
          h("span", { key: 1, className: cx("text-xs font-semibold", k === "S" ? "text-glacier-700" : "text-ink/50") }, h(Icon, {kind:k})),
          h("b", { key: 2, className: "font-mono text-xs" }, o.e),
          t && h("span", { key: 3, className: "font-mono text-xs text-ink/60" }, t),
          h("span", { key: 4, className: "ml-auto whitespace-nowrap text-xs text-ink/60" }, o.o, " → ", o.d)], k))) : h("p", { className: "text-sm text-ink/50" }, "Sin movimientos hoy.")),
      h(Pnl, { t: "Mis expedientes", d: "Activos en los que eres responsable" },
        mine.length ? h("ul", { className: "space-y-1.5" }, mine.slice(0, 8).map((o) => row(o, [h("b", { key: 1, className: "font-mono text-xs" }, o.e), h("span", { key: 2, className: "whitespace-nowrap text-xs text-ink/60" }, o.o, " → ", o.d), h("span", { key: 3, className: "ml-auto" }, h(SitTag, { o }))]))) : h("p", { className: "text-sm text-ink/50" }, "No tienes expedientes asignados. Asígnate uno desde su ficha.")),
      h(Pnl, { t: "Últimos cambios", d: "Lo que ha hecho el equipo" },
        recent.filter((x) => x.entity === "op").length ? h("ul", { className: "space-y-2 text-xs" }, recent.filter((x) => x.entity === "op").slice(0, 7).map((x) => h("li", { key: x.id, className: "flex gap-2" },
          h("span", { className: "w-16 shrink-0 text-ink/50" }, fmtAgo(x.at)),
          h("span", { className: "min-w-0" }, h("b", { className: "text-ink" }, nameOf(x.user_email)), " ", ACT[x.action] || x.action, " ", h("button", { onClick: () => { const o = ops.find((y) => y.e === x.key); if (o) open(o); }, className: "font-mono text-glacier-700 underline" }, x.key), x.via === "import" ? " (CSV)" : "")))) : h("p", { className: "text-sm text-ink/50" }, "Sin cambios todavía.")),
      h(Pnl, { t: "Por aerolínea y destino", d: "Expedientes activos y programados" }, h("div", { className: "grid grid-cols-2 gap-4" },
        h("div", { className: "min-w-0" }, h("p", { className: "mb-2 text-xs text-ink/55" }, "Aerolínea"), h(Bars, { items: top("c") })),
        h("div", { className: "min-w-0" }, h("p", { className: "mb-2 text-xs text-ink/55" }, "Destino"), h(Bars, { items: top("d") })))),
      rev.length > 0 && h(Pnl, { className: "lg:col-span-3", t: "Por revisar", d: "Expedientes activos con datos por completar o confirmar" },
        h("ul", { className: "grid gap-1.5 md:grid-cols-2" }, rev.map(({ o, why }) => row(o, [h("b", { key: 1, className: "font-mono text-xs" }, o.e), h("span", { key: 2, className: "whitespace-nowrap text-xs text-ink/60" }, o.o || "—", " → ", o.d || "—"), h("span", { key: 3, className: "ml-auto text-right text-xs font-medium text-racing" }, why.join(" · "))]))))));
}
const ACT = { create: "creó", update: "modificó", delete: "eliminó", login: "entró", "user.signup": "se registró", "user.update": "cambió el usuario", "user.password_reset": "restableció la contraseña de", "settings.update": "cambió los ajustes" };

function Row({ e, open, cw, edit, del, nameOf, editing }) {
  const { o, k, t } = e, [arm, setArm] = useState(false);
  return h("li", { className: cx("flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border border-line border-l-4 bg-white px-3 py-2.5 transition-colors duration-150 hover:bg-glacier-50", k === "S" ? "border-l-glacier-500" : "border-l-glacier-100") },
    h("button", { onClick: () => open(o), className: "flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink" },
      h("span", { className:"event-title" }, h(Icon,{kind:eventIcon(e)}), e.k === "NOW" ? "Estado actual" : e.label),
      h("span", { className: "w-11 font-mono text-xs text-ink/70" }, t || "—"),
      h("b", { className: "font-mono text-sm text-ink" }, o.e),
      h("span", { className: "text-sm font-semibold text-ink" }, o.o || "—", " → ", o.d || "—"),
      h("span", { className: "rounded-md border border-glacier-100 bg-glacier-50 px-1.5 text-xs text-ink/80" }, o.c || "—"),
      o.vu && h("span", { className: "hidden font-mono text-xs text-ink/60 md:inline" }, o.vu),
      h("span", { className: "hidden max-w-[14rem] truncate text-xs text-ink/55 lg:inline" }, o.cl),
      o.resp && h("span", { className: "hidden text-xs text-glacier-700 sm:inline" }, "· ", nameOf(o.resp)),
      editing && h("span", { className: "text-xs font-medium text-racing" }, "✎ ", editing),
      h("span", { className: "ml-auto" }, h(SitTag, { o }))),
    cw && !o.folderOnly && h("span", { className: "no-print flex gap-1" },
      h("button", { "aria-label": `Editar ${o.e}`, onClick: () => edit(o), className: "rounded-md px-1.5 text-ink/50 hover:bg-glacier-100 hover:text-ink" }, "✎"),
      h("button", { "aria-label": arm ? `Confirmar eliminar ${o.e}` : `Eliminar ${o.e}`, onClick: () => (arm ? (del(o), setArm(false)) : setArm(true)), onBlur: () => setArm(false), className: cx("rounded-md px-1.5", arm ? "bg-racing text-xs text-white" : "text-ink/50 hover:bg-racing/10 hover:text-racing") }, arm ? "¿Eliminar?" : "✕")));
}
function Agenda({ E, ...p }) {
  const days = [...new Set(E.map((x) => x.d))];
  if (!days.length) return h(Empty, null, "No hay movimientos con estos filtros. Prueba otro rango o limpia los filtros.");
  return days.map((d) => h("div", { key: d, className: "print-avoid" },
    h("h4", { className: "mb-2 mt-5 flex items-center gap-2 text-sm font-semibold text-ink" }, cap(fmtD(d, { weekday: "long", day: "numeric", month: "long" })), (d === TODAY || d === G.addD(TODAY, 1)) && h("span", { className: cx("rounded-full px-2 py-0.5 text-[10px] font-bold", d === TODAY ? "bg-racing text-white" : "bg-glacier-100 text-ink") }, d === TODAY ? "HOY" : "Mañana")),
    h("ul", { className: "space-y-1.5" }, E.filter((x) => x.d === d).map((e) => h(Row, { key: e.id, e, editing: p.editingOf(e.o.e), ...p })))));
}
function Cal({ E, st, cur, move, open, day }) {
  const by = {};
  E.forEach((e) => (by[e.d] = by[e.d] || []).push(e));
  return h("div", null,
    h("div", { className: "mb-3 flex items-center gap-2" }, h("h3", { className: "text-lg font-semibold text-ink" }, cap(fmtD(cur, { month: "long", year: "numeric" }))),
      h("span", { className: "no-print ml-auto flex gap-1" }, h("button", { className: btnW, onClick: () => move(-1), "aria-label": "Mes anterior" }, "◀"), h("button", { className: btnW, onClick: () => move(0) }, "Hoy"), h("button", { className: btnW, onClick: () => move(1), "aria-label": "Mes siguiente" }, "▶"))),
    h("div", { className:"cal-legend" }, [["PICK","Recogida"],["FOH","Terminal y FSU"],["S","Salida"],["L","Llegada"],["tracking","Seguimiento"],["issue","Revisar"]].map(([kind,label]) => h("span", {key:kind}, h(Icon,{kind}),label))),
    h("div", { className: "grid grid-cols-7 gap-1" }, ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"].map((x) => h("div", { key: x, className: "text-center text-[11px] uppercase text-ink/50" }, x)),
      Array.from({ length: 42 }, (_, i) => {
        const d = G.addD(st, i), L = by[d] || [];
        return h("div", { key: d, className: cx("flex min-h-[64px] min-w-0 flex-col gap-0.5 rounded-lg border bg-white p-1 sm:min-h-[96px]", d === TODAY ? "border-2 border-racing" : "border-line", d.slice(0, 7) !== cur.slice(0, 7) && "opacity-45") },
          h("button", { onClick: () => day(d), className: cx("text-left text-xs", d === TODAY ? "font-bold text-racing" : "text-ink/55") }, +d.slice(8)),
          L.slice(0, 3).map(e => h("button", { key:e.id, onClick:() => open(e.o),
            title:[e.o.e, e.label, e.t, e.o.o, e.o.d, e.o.cl].filter(Boolean).join(" · "),
            "aria-label":[e.o.e, e.label, e.t].filter(Boolean).join(" · "), className:"cal-event " + eventIcon(e) },
            h(Icon,{ kind:eventIcon(e), size:14 }), h("span",null,e.o.e))),
          L.length > 3 && h("button", { onClick: () => day(d), className: "text-left text-[11px] text-glacier-700" }, "+", L.length - 3, " más"));
      })));
}
const COLS = [["e", "Expediente"], ["t", "Tipo"], ["c", "Cía"], ["r", "Ruta"], ["s", "Salida"], ["l", "Llegada"], ["sit", "Situación"], ["resp", "Responsable"], ["cl", "Cliente"], ["a", "AWB"]];
function Tabla({ L, open, nameOf }) {
  const [sk, setSk] = useState("s"), [sd, setSd] = useState(1);
  const g = (o) => (sk === "sit" ? (o.st === "Cancelado" ? "Cancelado" : sit(o)) : sk === "r" ? `${o.o}${o.d}` : sk === "t" ? G.TP[o.t] : sk === "resp" ? nameOf(o.resp) : sk === "s" ? o.s + (o.hs || "") : sk === "l" ? o.l + (o.hl || "") : o[sk] || "");
  const R = [...L].sort((a, b) => String(g(a)).localeCompare(String(g(b))) * sd || a.e.localeCompare(b.e));
  if (!R.length) return h(Empty, null, "No hay operaciones con estos filtros.");
  const dt = (d, t) => (d ? h(Frag, null, fmtD(d, { day: "2-digit", month: "short" }), t && h("span", { className: "ml-1 font-mono text-xs text-ink/55" }, t)) : "—");
  return h("div", { className: "overflow-x-auto rounded-xl border border-line bg-white" }, h("table", { className: "w-full min-w-[960px] border-collapse text-sm" },
    h("thead", null, h("tr", null, COLS.map(([k, l]) => h("th", { key: k, scope: "col", "aria-sort": sk === k ? (sd > 0 ? "ascending" : "descending") : "none", className: "bg-glacier-50 p-0 text-left text-xs" }, h("button", { onClick: () => { setSd(sk === k ? -sd : 1); setSk(k); }, className: "w-full whitespace-nowrap px-3 py-2.5 text-left font-semibold text-ink/80 hover:text-ink" }, l, sk === k ? (sd > 0 ? " ▲" : " ▼") : ""))))),
    h("tbody", null, R.map((o) => h("tr", { key: o.e, tabIndex: 0, onClick: () => open(o), onKeyDown: (ev) => ev.key === "Enter" && open(o), className: "cursor-pointer border-t border-line transition-colors duration-150 hover:bg-glacier-50 focus:bg-glacier-50 focus:outline-none" },
      h("td", { className: "px-3 py-2" }, h("b", { className: "font-mono text-xs" }, o.e)),
      h("td", { className: "px-3 py-2" }, G.TP[o.t]),
      h("td", { className: "px-3 py-2" }, o.c),
      h("td", { className: "whitespace-nowrap px-3 py-2 font-semibold" }, o.o || "—", " → ", o.d || "—"),
      h("td", { className: "whitespace-nowrap px-3 py-2" }, dt(o.s, o.hs)),
      h("td", { className: "whitespace-nowrap px-3 py-2" }, o.lp ? h("span", { className: "text-glacier-700" }, "por confirmar") : dt(o.l, o.hl)),
      h("td", { className: "px-3 py-2" }, h(SitTag, { o })),
      h("td", { className: "whitespace-nowrap px-3 py-2 text-ink/70" }, o.resp ? nameOf(o.resp) : "—"),
      h("td", { className: "max-w-[14rem] truncate px-3 py-2 text-ink/70" }, o.cl),
      h("td", { className: "px-3 py-2 font-mono text-xs text-ink/60" }, o.a))))));
}

/* ---------- Equipo: usuarios, ajustes e historial ---------- */
function Team({ me, people, onlineIds, api, flash }) {
  const admin = me.role === "admin";
  const [audit, setAudit] = useState(null), [ask, setAsk] = useState(null), [rst, setRst] = useState(null), [tmp, setTmp] = useState(null), [rbusy, setRbusy] = useState(false);
  const url = location.origin + location.pathname.replace(/index\.html$/, "") + (PWD ? "?registro" : "");
  const pending = people.filter((u) => !u.active);
  const doReset = async () => {
    setRbusy(true);
    try { const r = await api.resetPassword(rst.id); setTmp({ u: rst, password: r.password }); setRst(null); if (admin) api.history(null, 200).then(setAudit).catch(() => {}); }
    catch (e) { flash(errText(e)); setRst(null); } finally { setRbusy(false); }
  };
  useEffect(() => { if (admin) api.history(null, 200).then(setAudit).catch(() => setAudit([])); }, [admin]);
  const change = (u, p) => (u.id === me.id && ((p.role && p.role !== "admin") || p.active === false) ? setAsk({ u, p }) : doChange(u, p));
  const doChange = async (u, p) => { try { await api.updateUser(u.id, p); flash("Usuario actualizado"); if (admin) api.history(null, 200).then(setAudit).catch(() => {}); } catch (e) { flash(errText(e)); } };
  const admins = people.filter((u) => u.role === "admin" && u.active).length;
  const sorted = [...people].sort((a, b) => (b.active - a.active) || (a.full_name || a.email).localeCompare(b.full_name || b.email));
  return h("div", { className: "grid grid-cols-1 gap-4 lg:grid-cols-3" },
    admin && pending.length > 0 && h("section", { className: "rounded-2xl border border-racing bg-racing/5 p-5 lg:col-span-3", "aria-label": "Cuentas sin acceso" },
      h("h2", { className: "text-base font-semibold" }, pending.length === 1 ? "1 cuenta espera tu aprobación" : `${pending.length} cuentas esperan tu aprobación`),
      h("p", { className: "mt-0.5 text-xs text-ink/60" }, "Da acceso solo a compañeros que reconozcas. Si no conoces a alguien, déjalo sin acceso."),
      h("ul", { className: "mt-3 space-y-2" }, pending.map((u) => h("li", { key: u.id, className: "flex flex-wrap items-center gap-3 rounded-xl bg-white px-3 py-2 text-sm" },
        h("span", { className: "min-w-0 flex-1" }, h("b", null, u.full_name || "Sin nombre"), " ", h("span", { className: "font-mono text-xs text-ink/60" }, u.email), u.created_at ? h("span", { className: "ml-2 text-xs text-ink/50" }, "· registrado ", fmtAgo(u.created_at)) : null),
        h("button", { onClick: () => doChange(u, { active: true }), className: btnR }, "Dar acceso"))))),
    h(Pnl, { className: "lg:col-span-2", t: "Equipo del departamento", d: admin ? `Solo cuentas @${DOMAIN}. Siempre queda al menos un administrador activo (ahora: ${admins}).` : "Compañeros con acceso a la agenda." },
      h("div", { className: "overflow-x-auto" }, h("table", { className: "w-full min-w-[600px] border-collapse text-sm" },
        h("thead", null, h("tr", null, ["", "Nombre", "Correo", "Rol", "Acceso", "Última visita", ...(admin && PWD ? [""] : [])].map((x, i) => h("th", { key: i, className: "bg-glacier-50 px-3 py-2 text-left text-xs font-semibold text-ink/80" }, x)))),
        h("tbody", null, sorted.map((u) => h("tr", { key: u.id, className: cx("border-t border-line", !u.active && "opacity-50") },
          h("td", { className: "px-3 py-2" }, h("span", { className: cx("inline-block h-2.5 w-2.5 rounded-full", onlineIds.includes(u.id) ? "bg-glacier-500" : "bg-line"), title: onlineIds.includes(u.id) ? "Conectado ahora" : "Desconectado" })),
          h("td", { className: "px-3 py-2" }, u.full_name || "—", u.id === me.id && h("span", { className: "ml-1 text-xs text-ink/50" }, "(tú)")),
          h("td", { className: "px-3 py-2 font-mono text-xs" }, u.email),
          h("td", { className: "px-3 py-2" }, admin ? h("select", { "aria-label": `Rol de ${u.email}`, value: u.role, onChange: (e) => change(u, { role: e.target.value }), className: cx(inp, "w-auto") }, ["admin", "operador", "lector"].map((r) => h("option", { key: r, value: r }, r))) : u.role),
          h("td", { className: "px-3 py-2" }, admin ? h("input", { type: "checkbox", "aria-label": `Activo ${u.email}`, checked: !!u.active, onChange: (e) => change(u, { active: e.target.checked }) }) : u.active ? "sí" : "no"),
          h("td", { className: "whitespace-nowrap px-3 py-2 text-xs text-ink/60" }, u.last_seen_at ? fmtAgo(u.last_seen_at) : "—"),
          admin && PWD && h("td", { className: "px-3 py-2 text-right" }, u.id !== me.id && h("button", { onClick: () => setRst(u), className: cx(fbtn, "border-line bg-white px-2 py-1 text-xs text-ink hover:border-glacier-500"), "aria-label": `Restablecer la contraseña de ${u.email}` }, "Contraseña"))))))),
      h("p", { className: "mt-3 text-xs text-ink/55" }, "admin: todo, incluido el equipo · operador: crear, editar, importar y exportar · lector: solo consulta. Para traspasar la administración, nombra admin a otra persona y después cambia tu rol.")),
    h("div", { className: "space-y-4" },
      h(Pnl, { t: "Invitar a un compañero", d: PWD ? `Comparte este enlace. Crea su cuenta con su correo @${DOMAIN} y después tú le das acceso aquí.` : `Comparte este enlace. Entra con su correo @${DOMAIN} y queda registrado.` },
        h("div", { className: "flex gap-2" }, h("input", { readOnly: true, value: url, className: cx(inp, "min-w-0 flex-1 font-mono text-xs"), onFocus: (e) => e.target.select() }),
          h("button", { className: btnW, onClick: () => navigator.clipboard.writeText(url).then(() => flash("Enlace copiado"), () => flash("Cópialo a mano")) }, "Copiar")),
        admin && h("label", { className: "mt-4 flex flex-col gap-1 text-xs text-ink/65" }, "Los nuevos registros entran como",
          h("select", { value: me.default_role || "operador", onChange: (e) => api.setDefaultRole(e.target.value).then(() => flash("Ajuste guardado"), (er) => flash(errText(er))), className: cx(inp, "w-full") }, h("option", { value: "operador" }, "operador (pueden editar)"), h("option", { value: "lector" }, "lector (solo consulta; tú decides quién edita)")))),
      admin && h(Pnl, { t: "Historial completo", d: "Últimos 200 movimientos (expedientes, usuarios y accesos)" },
        !audit ? h("p", { className: "text-sm text-ink/50" }, "Cargando…") : audit.length ? h("ol", { className: "max-h-[420px] space-y-2 overflow-y-auto text-xs" }, audit.map((x) => h("li", { key: x.id, className: "rounded-lg bg-polar px-3 py-2" }, h("span", { className: "text-ink/55" }, fmtDT(x.at)), h("br"), h("b", null, x.user_email || "sistema"), " ", ACT[x.action] || x.action, " ", h("span", { className: "font-mono" }, x.key || ""), x.fields && x.fields.length ? h("span", { className: "text-ink/55" }, " (", x.fields.map((k) => G.LABEL[k] || k).join(", "), ")") : null, x.via === "import" ? h("span", { className: "text-ink/55" }, " · CSV") : null))) : h("p", { className: "text-sm text-ink/50" }, "Sin movimientos."))),
    rst && h(Modal, { label: "Restablecer contraseña", close: () => setRst(null) },
      h("h3", { className: "text-lg font-semibold" }, "¿Restablecer la contraseña?"),
      h("p", { className: "mt-2 text-sm text-ink/70" }, "Se creará una contraseña temporal para ", h("b", null, rst.full_name || rst.email), ". La anterior dejará de funcionar. Dásela en persona o por Teams, y pídele que la cambie en «Mi cuenta»."),
      h("div", { className: "mt-5 flex justify-end gap-2" }, h("button", { onClick: () => setRst(null), className: btnW }, "Cancelar"), h("button", { onClick: doReset, disabled: rbusy, className: btnR }, rbusy ? "Creando…" : "Crear contraseña temporal"))),
    tmp && h(Modal, { label: "Contraseña temporal", close: () => setTmp(null) },
      h("h3", { className: "text-lg font-semibold" }, "Contraseña temporal"),
      h("p", { className: "mt-1 text-sm text-ink/65" }, "Para ", h("b", null, tmp.u.full_name || tmp.u.email), ". Solo se muestra esta vez."),
      h("div", { className: "mt-4 flex gap-2" }, h("input", { readOnly: true, value: tmp.password, className: cx(inp, "min-w-0 flex-1 py-2 text-center font-mono text-lg tracking-wider"), onFocus: (e) => e.target.select() }),
        h("button", { className: btnW, onClick: () => navigator.clipboard.writeText(tmp.password).then(() => flash("Copiada"), () => flash("Cópiala a mano")) }, "Copiar")),
      h("div", { className: "mt-5 flex justify-end" }, h("button", { onClick: () => setTmp(null), className: btnR }, "Hecho"))),
    ask && h(Modal, { label: "Confirmar", close: () => setAsk(null) },
      h("h3", { className: "text-lg font-semibold" }, "¿Seguro?"),
      h("p", { className: "mt-2 text-sm text-ink/70" }, ask.p.active === false ? "Vas a desactivar tu propia cuenta y perderás el acceso." : "Vas a quitarte el rol de administrador. Antes, asegúrate de que otra persona es admin."),
      h("div", { className: "mt-5 flex justify-end gap-2" }, h("button", { onClick: () => setAsk(null), className: btnW }, "Cancelar"), h("button", { onClick: () => { doChange(ask.u, ask.p); setAsk(null); }, className: btnR }, "Sí, continuar"))));
}

/* ---------- Historial de un expediente ---------- */
function History({ e, api, nameOf, nonce }) {
  const [L, setL] = useState(null);
  useEffect(() => { let ok = true; api.history(e, 25).then((x) => ok && setL(x), () => ok && setL([])); return () => (ok = false); }, [e, nonce]);
  const show = (k, v) => (v === null || v === undefined || v === "" ? "—" : k === "lp" ? (v ? "sí" : "no") : (k === "s" || k === "l") ? G.dmy(v) : k === "resp" ? nameOf(v) : String(v));
  if (!L) return h("p", { className: "text-xs text-ink/50" }, "Cargando historial…");
  if (!L.length) return h("p", { className: "text-xs text-ink/50" }, "Sin cambios registrados.");
  return h("ol", { className: "max-h-56 space-y-1.5 overflow-y-auto text-xs" }, L.map((x) => h("li", { key: x.id, className: "rounded-lg bg-polar px-3 py-1.5" },
    h("span", { className: "text-ink/55" }, fmtDT(x.at), " · "), h("b", null, nameOf(x.user_email)), " ", ACT[x.action] || x.action, x.via === "import" ? " (CSV)" : "",
    x.action === "update" && x.fields && x.fields.length ? h("ul", { className: "mt-0.5 text-ink/70" }, x.fields.slice(0, 6).map((k) => h("li", { key: k }, `${G.LABEL[k] || k}: ${show(k, x.before && x.before[k])} → ${show(k, x.after && x.after[k])}`))) : null)));
}

/* ---------- Borrador de correo al cliente ---------- */
function Mail({ o, close, flash }) {
  const [v, setV] = useState(G.mailVariant(o, TODAY)), [m, setM] = useState(G.buildMail(o, G.mailVariant(o, TODAY)));
  useEffect(() => setM(G.buildMail(o, v)), [v]);
  const copy = () => navigator.clipboard.writeText(`Asunto: ${m.subject}\n\n${m.body}`).then(() => flash("Correo copiado"), () => flash("No se ha podido copiar"));
  const mailto = `mailto:?subject=${encodeURIComponent(m.subject)}&body=${encodeURIComponent(m.body)}`;
  return h(Modal, { label: "Correo al cliente", close, wide: true },
    h("h3", { className: "text-lg font-semibold" }, "Correo de estado · ", h("span", { className: "font-mono" }, o.e)),
    h("p", { className: "mt-1 text-xs text-ink/55" }, "Borrador: revísalo antes de enviarlo. La agenda no envía nada por su cuenta."),
    h("div", { className: "mt-3 flex flex-wrap gap-2" }, h(Seg, { v, set: setV, items: [["salida", "Salida prevista"], ["transito", "En tránsito"], ["llegado", "Llegado"], ["entregado", "Entregado"]] })),
    h("label", { className: "mt-4 flex flex-col gap-1 text-xs text-ink/65" }, "Asunto", h("input", { value: m.subject, onChange: (e) => setM({ ...m, subject: e.target.value }), className: cx(inp, "w-full") })),
    h("label", { className: "mt-3 flex flex-col gap-1 text-xs text-ink/65" }, "Texto", h("textarea", { rows: 9, value: m.body, onChange: (e) => setM({ ...m, body: e.target.value }), className: cx(inp, "w-full font-sans") })),
    h("div", { className: "mt-5 flex flex-wrap justify-end gap-2" }, h("button", { onClick: close, className: btnW }, "Cerrar"), h("a", { href: mailto, className: btnW }, "Abrir en Outlook"), h("button", { onClick: copy, className: btnR }, "Copiar")));
}

/* =====================================================================
   Aplicación
   ===================================================================== */
const VIEWS = { panel: "panel", agenda: "agenda", calendario: "cal", tabla: "tabla", equipo: "team" };
const HASH = { panel: "panel", agenda: "agenda", cal: "calendario", tabla: "tabla", team: "equipo" };
const hashView = () => VIEWS[location.hash.slice(1)] || "panel";
const F0 = { q: "", t: "", c: "", d: "", ev: "", sit: "", resp: "", r: "7", canc: false };

function Main({ A }) {
  const { me, ops: manual, people, recent, rt, online, sync, api } = A;
  const { feed, status } = useFolders(api, me.id);
  const ops = SP.combine(manual, feed, TODAY);
  const [v, setV] = useState(hashView()), [F, setF] = useState(F0), [, setTick] = useState(0);
  const [a0, setA0] = useState(TODAY), [cur, setCur] = useState(TODAY), [form, setForm] = useState(null), [fmsg, setFmsg] = useState(null), [detE, setDetE] = useState(null), [arm, setArm] = useState(0);
  const [msg, setMsg] = useState(""), [imp, setImp] = useState(null), [busy, setBusy] = useState(false), [mail, setMail] = useState(null), [askName, setAskName] = useState(!me.full_name), [nm, setNm] = useState("");
  const [acct, setAcct] = useState(false), [anm, setAnm] = useState(""), [np, setNp] = useState(""), [np2, setNp2] = useState(""), [amsg, setAmsg] = useState(null), [abusy, setAbusy] = useState(false);
  const openAcct = () => { setAnm(me.full_name || ""); setNp(""); setNp2(""); setAmsg(null); setAcct(true); };
  const saveName = async (e) => { e.preventDefault(); if (!anm.trim()) return; try { await api.setName(anm.trim()); flash("Nombre guardado"); } catch (er) { setAmsg({ t: "err", m: [errText(er)] }); } };
  const savePw = async (e) => {
    e.preventDefault(); setAmsg(null);
    const pr = pwProblem(np); if (pr) return setAmsg({ t: "err", m: [pr] });
    if (np !== np2) return setAmsg({ t: "err", m: ["Las dos contraseñas no coinciden."] });
    setAbusy(true);
    try { await api.changePassword(np); setNp(""); setNp2(""); setAmsg({ t: "ok", m: ["Contraseña cambiada. Úsala la próxima vez que entres."] }); }
    catch (er) { setAmsg({ t: "err", m: [errText(er)] }); } finally { setAbusy(false); }
  };
  const fi = useRef(null), mt = useRef(null), qref = useRef(null);
  const cw = me.role === "admin" || me.role === "operador";
  const det = detE ? ops.find((x) => x.e === detE) || null : null;
  const byId = {}; people.forEach((p) => (byId[p.id] = p, byId[p.email] = p));
  const nameOf = (x) => { if (!x) return "—"; const p = byId[x]; return p ? p.full_name || p.email.replace(/@.*/, "") : String(x).replace(/@.*/, ""); };
  const others = Object.entries(online).map(([id, metas]) => ({ id, ...(metas[metas.length - 1] || {}) })).filter((p) => p.id !== me.id);
  const editingOf = (e) => { const p = others.find((x) => x.editing === e); return p ? (p.name || p.email || "").split(" ")[0] : ""; };
  useEffect(() => { const f = () => setV(hashView()); window.addEventListener("hashchange", f); return () => window.removeEventListener("hashchange", f); }, []);
  useEffect(() => { const t = setInterval(() => { const n = G.today(); if (n !== TODAY) { TODAY = n; setA0(d => d === G.addD(n, -1) ? n : d); setCur(d => d === G.addD(n, -1) ? n : d); setTick((x) => x + 1); } }, 60000); return () => clearInterval(t); }, []);
  useEffect(() => { api.track({ view: v, editing: form && form._ed ? form.e : null, name: me.full_name || me.email }); }, [v, form && form._ed ? form.e : null, me.full_name]);
  const goV = (k) => { setV(k); try { history.replaceState(null, "", "#" + HASH[k]); } catch (e) { location.hash = HASH[k]; } };
  const set = (k) => (x) => setF((s) => ({ ...s, [k]: x }));
  const flash = (m) => { setMsg(m); clearTimeout(mt.current); mt.current = setTimeout(() => setMsg(""), 3800); };
  const uniq = (k) => [...new Set(ops.map((o) => o[k]).filter(Boolean))].sort();
  const open = (o) => { setArm(0); setDetE(o.e); };
  const edit = (o) => { setFmsg(null); setForm({ ...G.EMPTY, ...o, _ed: o.folderOnly ? 0 : 1, _ok: 0 }); };
  const create = () => { setFmsg(null); setForm({ ...G.EMPTY, resp: me.id, _ed: 0, _ok: 0 }); };
  const chg = (k, x) => { setFmsg(null); setForm((f) => ({ ...f, [k]: x, _ok: 0 })); };
  // Atajos de teclado: N nueva · / buscar · 1-5 vistas.
  useEffect(() => {
    const f = (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey || form || detE || imp || mail || askName || acct) return;
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement && document.activeElement.tagName)) return;
      if (e.key === "n" && cw) { e.preventDefault(); create(); }
      else if (e.key === "/") { e.preventDefault(); if (v === "panel" || v === "team") goV("tabla"); setTimeout(() => qref.current && qref.current.focus(), 50); }
      else if (/^[1-5]$/.test(e.key)) goV(["panel", "agenda", "cal", "tabla", "team"][+e.key - 1]);
    };
    window.addEventListener("keydown", f); return () => window.removeEventListener("keydown", f);
  });
  const save = async () => {
    const isNew = !form._ed, { o, errs, warns } = G.check(form, manual, isNew);
    if (errs.length) return setFmsg({ t: "err", m: errs });
    if (warns.length && !form._ok) { setForm({ ...form, _ok: 1 }); return setFmsg({ t: "warn", m: [...warns, "Si es correcto, pulsa «Guardar igualmente»."] }); }
    setBusy(true);
    try { const it = await api.save(o, isNew ? 0 : form.rev); flash(`Guardado ${it.e}`); setForm(null); setFmsg(null); setDetE(it.e); }
    catch (er) {
      if (er.conflict) {
        const it = er.item;
        if (!it) { setForm((f) => ({ ...f, _ed: 0, rev: 0, _ok: 1 })); setFmsg({ t: "err", m: ["Otro compañero ha eliminado este expediente mientras lo editabas.", "Si quieres conservarlo, pulsa «Guardar igualmente» para crearlo de nuevo."] }); return; }
        const sh = (k, x) => (k === "lp" ? (x ? "sí" : "no") : (k === "s" || k === "l") && x ? G.dmy(x) : k === "resp" ? nameOf(x) : String(x ?? "") || "vacío");
        const dif = G.FIELDS.filter((k) => String(it[k] ?? "") !== String(o[k] ?? "")).map((k) => `${G.LABEL[k]}: ahora «${sh(k, it[k])}» (tú: «${sh(k, o[k])}»)`);
        setForm((f) => ({ ...f, _ed: 1, rev: it.rev, _ok: 1 }));
        setFmsg({ t: "err", m: [`${nameOf(it.updatedBy)} ha cambiado este expediente${it.updatedAt ? " (" + fmtDT(it.updatedAt) + ")" : ""}.`, ...dif, "Si tus datos son los buenos, pulsa «Guardar igualmente»."] });
      } else setFmsg({ t: "err", m: [errText(er)] });
    } finally { setBusy(false); }
  };
  const rm = async (o) => { try { await api.del(o); flash(`Eliminado ${o.e}`); if (detE === o.e) setDetE(null); } catch (er) { flash(er.conflict ? "Otro compañero ha cambiado o eliminado este expediente. Revisa los datos actuales." : errText(er)); } };
  const pick = async (file) => {
    const res = G.parseCsv(await file.text(), manual, people);
    if (!res.rows.length && !res.errs.length) return flash("No hay filas válidas en el CSV");
    setImp({ ...res, name: file.name, nNew: res.rows.filter((o) => !manual.some((x) => x.e === o.e)).length });
  };
  const doImp = async () => {
    setBusy(true);
    try { const r = await api.bulk(imp.rows); flash(`Importado: ${r.created || 0} nuevos y ${r.updated || 0} actualizados` + (r.errors && r.errors.length ? `, ${r.errors.length} con error` : "")); setImp(null); }
    catch (er) { flash(errText(er)); } finally { setBusy(false); }
  };
  const filtered = ops.filter((o) => hit(o, F, me.id));
  const gs = G.addD(cur.slice(0, 8) + "01", -((new Date(`${cur.slice(0, 8)}01T12:00:00`).getDay() + 6) % 7));
  const b = F.r === "1" ? a0 : F.r === "7" ? G.addD(a0, 6) : F.r === "30" ? G.addD(a0, 29) : "9999", a = F.r === "todo" ? "0000" : a0;
  const goDay = (d) => { setA0(d); setF((s) => ({ ...s, r: "1" })); goV("agenda"); };
  const step = (n) => setA0(G.addD(a0, n * (F.r === "1" ? 1 : F.r === "30" ? 30 : 7)));
  const filt = v !== "panel" && v !== "team";
  const hhmmss = (d) => (d ? d.toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" }) : "");
  const rtTxt = rt === "live" ? `● Equipo en directo${DEMO ? " · demostración" : ""}` : rt === "connecting" ? "○ Conectando…" : `● Sin tiempo real · actualizado ${hhmmss(sync)}`;
  const m = det ? G.mawb(det.a) : null, tu = det ? G.trackUrl(det.a) : "", fm = form ? G.mawb(form.a) : null;
  const tabs = [["panel", "Panel"], ["agenda", "Agenda"], ["cal", "Calendario"], ["tabla", "Tabla"], ["team", "Equipo"]];
  const activePeople = people.filter((p) => p.active);
  const nPending = me.role === "admin" ? people.filter((p) => !p.active).length : 0;
  const detEditing = det ? editingOf(det.e) : "", formEditing = form && form._ed ? editingOf(form.e) : "";
  return h("div", { className: "min-h-screen bg-polar font-sans text-ink antialiased" },
    h("header", { className: "no-print sticky top-0 z-40 border-b-[3px] border-racing bg-glacier-100" }, h("div", { className: "mx-auto flex max-w-6xl flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2.5" },
      h(Brand),
      h("nav", { "aria-label": "Vistas", className: "flex flex-wrap gap-1" }, tabs.map(([k, l]) => h("button", { key: k, "aria-current": v === k ? "page" : undefined, onClick: () => goV(k), className: cx("rounded-lg px-3 py-1.5 text-sm transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink", v === k ? "bg-white font-semibold text-ink shadow-sm" : "text-ink/70 hover:bg-white/60") }, l,
        k === "team" && nPending > 0 && h("span", { className: "ml-1.5 inline-flex min-w-[1.25rem] items-center justify-center rounded-full bg-racing px-1 text-[11px] font-semibold text-white", title: "Cuentas esperando aprobación", "aria-label": `${nPending} pendientes` }, nPending)))),
      h("span", { className: "ml-auto flex items-center gap-3 text-sm" },
        others.length > 0 && h("span", { className: "flex items-center pl-2", "aria-label": `${others.length} compañeros conectados` }, others.slice(0, 5).map((p) => h("span", { key: p.id, className: "-ml-2" }, h(Avatar, { p, editing: p.editing }))), others.length > 5 && h("span", { className: "ml-1 text-xs text-ink/60" }, "+", others.length - 5)),
        h("button", { onClick: openAcct, title: "Mi cuenta", className: "flex items-center gap-2 rounded-lg px-1 py-0.5 hover:bg-white/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink" }, h(Avatar, { p: { name: me.full_name, email: me.email }, me: true }), h("span", { className: "hidden max-w-[10rem] truncate text-ink/80 sm:inline" }, me.full_name || me.email), h("span", { className: "rounded-md border border-glacier-500 bg-white/60 px-1.5 text-xs text-glacier-700" }, me.role)),
        h("button", { onClick: () => api.signOut(), className: "rounded-lg border border-ink/20 bg-white px-3 py-1.5 hover:border-glacier-500" }, "Salir")))),
    h("main", { className: "mx-auto max-w-6xl px-4 pb-16 pt-5" },
      DEMO && h("p", { className: "no-print mb-4 rounded-xl border border-dashed border-glacier-500 bg-glacier-50 px-4 py-2.5 text-sm text-ink/75" }, h("b", null, "Demostración. "), "Datos ficticios que solo viven en esta pestaña. Para la agenda real, abre la dirección sin «?demo»."),
      h("p", { className: "print-only mb-2 text-xs text-ink/60" }, `GSM · Agenda aérea — impreso el ${fmtDT(new Date())} por ${me.full_name || me.email}`),
      h("div", { className: "mb-4 flex flex-wrap items-center gap-2" },
        h("h1", { className: "mr-auto text-2xl font-semibold tracking-[-0.03em]" }, { panel: "Panel de operaciones", agenda: "Agenda", cal: "Calendario", tabla: "Tabla de operaciones", team: "Equipo" }[v]),
        h("span", { className: cx("no-print text-xs", rt === "off" ? "text-racing" : "text-ink/55"), title: rt === "live" ? "Los cambios de los compañeros aparecen al instante" : "Se recarga cada pocos segundos" }, rtTxt, !cw ? " · solo lectura" : ""),
        v !== "team" && h(Frag, null,
          cw && h("button", { onClick: create, className: cx("no-print", btnR), title: "Atajo: N" }, "+ Operación"),
          cw && h("button", { onClick: () => fi.current.click(), title: "Columnas: expediente; tipo; cia; awb; origen; destino; salida; hora_salida; llegada; hora_llegada; pendiente; vuelos; bultos; kg; estado; cliente; responsable; notas", className: cx("no-print", btnW) }, "Importar CSV"),
          cw && h("input", { ref: fi, type: "file", accept: ".csv,text/csv,text/plain", hidden: true, onChange: (e) => { const x = e.target.files[0]; e.target.value = ""; if (x) pick(x); } }),
          h("button", { onClick: () => { download(`agenda_aerea_gsm_${TODAY}.csv`, G.toCsv(manual, people), "text/csv;charset=utf-8"); flash(`Exportadas ${manual.length} fichas manuales`); }, className: cx("no-print", btnW) }, "Exportar CSV", feed && " de fichas"),
          h("button", { onClick: () => { download(`agenda_aerea_gsm.ics`, G.buildIcs(filtered, new Date(), SP.timeline), "text/calendar;charset=utf-8"); flash("Calendario descargado con los hitos fechados"); }, className: cx("no-print", btnW), title: "Descarga un .ics con los expedientes filtrados para abrirlo en Outlook o Google Calendar" }, "Outlook (.ics)"),
          (v === "agenda" || v === "tabla") && h("button", { onClick: () => window.print(), className: cx("no-print", btnW) }, "Imprimir"))),
      v !== "team" && h(FolderSignal, { feed, status }),
      v === "panel" && h(Operations, { ops, open, onDay:d => { setF(F0); goDay(d); }, inspect:stage => { setF({ ...F0, sit:SP.stages[stage] || "", folders:true }); goV("tabla"); } }),
      filt && h("div", { className: "no-print mb-4 flex flex-wrap items-center gap-2 rounded-2xl border border-line bg-white p-3" },
        h("input", { ref: qref, type: "search", value: F.q, onChange: (e) => set("q")(e.target.value), "aria-label": "Buscar", placeholder: "Buscar expediente, cliente, AWB, ciudad…  ( / )", className: cx(inp, "w-full sm:w-64") }),
        h(Seg, { v: F.t, set: set("t"), items: [["", "Todo"], ["X", "Export"], ["I", "Import"], ["C", "Cross"]] }),
        h("select", { "aria-label": "Aerolínea", value: F.c, onChange: (e) => set("c")(e.target.value), className: cx(inp, "w-auto") }, h("option", { value: "" }, "Aerolínea: todas"), uniq("c").map((x) => h("option", { key: x }, x))),
        h("select", { "aria-label": "Destino", value: F.d, onChange: (e) => set("d")(e.target.value), className: cx(inp, "w-auto") }, h("option", { value: "" }, "Destino: todos"), uniq("d").map((x) => h("option", { key: x }, x))),
        h("select", { "aria-label": "Situación", value: F.sit, onChange: (e) => set("sit")(e.target.value), className: cx(inp, "w-auto") }, h("option", { value: "" }, "Situación: todas"), [...G.SITS, ...new Set(ops.filter(o => o.sp && o.st !== "Cancelado").map(sit))].map((x) => h("option", { key: x }, x))),
        h("select", { "aria-label": "Responsable", value: F.resp, onChange: (e) => set("resp")(e.target.value), className: cx(inp, "w-auto") }, h("option", { value: "" }, "Responsable: todos"), h("option", { value: "mine" }, "Mis expedientes"), h("option", { value: "none" }, "Sin responsable"), activePeople.map((p) => h("option", { key: p.id, value: p.id }, p.full_name || p.email))),
        v !== "tabla" && h(Seg, { v: F.ev, set: set("ev"), items: [["", "Todo"], ["PICK","Recogidas y entregas"], ["FOH","Terminal y FSU"], ["S", "Salidas"], ["L", "Llegadas"]] }),
        feed && h("label", { className:"text-xs" }, h("input", { type:"checkbox", checked:!!F.folders, onChange:e => set("folders")(e.target.checked) }), " Solo SharePoint"),
        h("label", { className: "flex items-center gap-1.5 text-xs text-ink/70" }, h("input", { type: "checkbox", checked: F.canc, onChange: (e) => set("canc")(e.target.checked) }), "Ver cancelados"),
        h("button", { onClick: () => setF(F0), className: "text-xs text-glacier-700 underline" }, "Limpiar")),
      v === "agenda" && h("div", { className: "no-print mb-2 flex flex-wrap items-center gap-2" },
        h(Seg, { v: F.r, set: set("r"), items: [["1", "Día"], ["7", "7 días"], ["30", "30 días"], ["todo", "Todo"]] }),
        h("span", { className: "flex gap-1" }, h("button", { className: btnW, onClick: () => step(-1), "aria-label": "Anterior" }, "◀"), h("input", { type: "date", value: a0, onChange: (e) => e.target.value && setA0(e.target.value), "aria-label": "Fecha de inicio", className: cx(inp, "w-auto") }), h("button", { className: btnW, onClick: () => step(1), "aria-label": "Siguiente" }, "▶"), h("button", { className: btnW, onClick: () => setA0(TODAY) }, "Hoy"))),
      v === "panel" ? h(Panel, { ops, open, go: d => { setF(F0); goDay(d); }, recent, nameOf, meId: me.id })
        : v === "agenda" ? h(Agenda, { E: evsIn(ops, F, me.id, a, b), open, cw, edit, del: rm, nameOf, editingOf })
        : v === "cal" ? h(Cal, { E: evsIn(ops, F, me.id, gs, G.addD(gs, 41)), st: gs, cur, move: (n) => setCur(n ? G.addM(cur, n) : TODAY), open, day: goDay })
        : v === "team" ? h(Team, { me, people, onlineIds: [me.id, ...others.map((p) => p.id)], api, flash })
        : h(Tabla, { L: filtered, open, nameOf })),
    h("footer", { className: "no-print mx-auto max-w-6xl px-4 pb-8 text-xs text-ink/45" }, "Atajos: N nueva operación · / buscar · 1–5 cambiar de vista · Esc cerrar. Fechas y horas: locales del aeropuerto."),
    det && !form && h(Modal, { label: "Ficha de operación", close: () => { setDetE(null); setArm(0); }, wide: true },
      h("h3", { className: "flex flex-wrap items-center gap-2 text-lg font-semibold" }, h("span", { className: "font-mono" }, det.e), h("span", { className: "rounded-md border border-glacier-100 bg-glacier-50 px-1.5 text-xs font-normal" }, G.TP[det.t]), h(SitTag, { o: det })),
      det.sp && h(FolderInfo, {o:det}),
      detEditing && h("p", { className: "mt-2 rounded-lg border border-racing bg-racing/10 px-3 py-1.5 text-xs text-racing" }, `${detEditing} está editando este expediente ahora mismo.`),
      h("dl", { className: "mt-3 grid grid-cols-[120px_1fr] gap-y-1.5 text-sm" }, [
        ["Ruta", `${det.o || "—"} → ${det.d || "—"}${det.o || det.d ? `  (${G.city(det.o) || "?"} → ${G.city(det.d) || "?"})` : ""}`],
        ["Aerolínea", det.c ? det.c + (m && m.car ? ` · ${m.car.n}` : "") : "—"],
        ["AWB", det.a ? det.a + (m && (m.bad || (!m.empty && !m.ok)) ? " · dígito de control incorrecto" : "") : "—"],
        ["Vuelos", det.vu || "—"],
        ["Salida", det.s ? cap(fmtD(det.s, { weekday: "long", day: "numeric", month: "long" })) + (det.hs ? ` · ${det.hs} h` : "") : "—"],
        ["Llegada", det.lp ? "Pendiente de confirmar" : det.l ? cap(fmtD(det.l, { weekday: "long", day: "numeric", month: "long" })) + (det.hl ? ` · ${det.hl} h` : "") : "—"],
        ["Carga", det.pz || det.kg ? [det.pz ? `${det.pz} bultos` : "", det.kg ? `${String(det.kg).replace(".", ",")} kg` : ""].filter(Boolean).join(" · ") : "—"],
        ["Situación", det.folderOnly ? sit(det) : `${det.st === "Cancelado" ? "Cancelado" : sit(det)} · ERP: ${det.st}`],
        ["Cliente", det.cl || "—"],
        ["Responsable", det.resp ? nameOf(det.resp) : "—"],
        ["Notas", det.n || "—"],
        ["Modificado", det.updatedAt ? `${fmtDT(det.updatedAt)}${det.updatedBy ? " · " + nameOf(det.updatedBy) : ""}` : "—"]
      ].map(([k, x]) => h(Frag, { key: k }, h("dt", { className: "text-ink/55" }, k), h("dd", { className: "min-w-0 whitespace-pre-wrap break-words" }, x)))),
      h("div", { className: "mt-5 flex flex-wrap justify-end gap-2" },
        tu && h("a", { href: tu, target: "_blank", rel: "noopener noreferrer", className: btnW }, "Tracking oficial ↗"),
        !det.folderOnly && h("button", { onClick: () => setMail(det), className: btnW }, "Correo al cliente"),
        cw && !det.folderOnly && h("button", { onClick: () => (arm ? (rm(det), setArm(0)) : setArm(1)), className: cx(btnW, "hover:border-racing hover:text-racing") }, arm ? "¿Seguro? Pulsa otra vez" : "Eliminar"),
        cw && !det.folderOnly && !det.resp && h("button", { onClick: () => api.save({ ...det, resp: me.id }, det.rev).then(() => flash("Ahora eres el responsable"), (er) => flash(er.conflict ? "Otro compañero acaba de cambiarlo; vuelve a intentarlo." : errText(er))), className: btnW }, "Asignármelo"),
        cw && h("button", { onClick: () => edit(det), className: btnW }, det.folderOnly ? "Completar ficha" : "Editar"),
        h("button", { disabled: true, title: "Disponible al conectar con el ERP", className: "cursor-not-allowed rounded-lg border border-line px-3 py-1.5 text-sm text-ink/40" }, "Abrir en SOLPORT"),
        h("button", { onClick: () => { setDetE(null); setArm(0); }, className: "rounded-lg bg-ink px-3 py-1.5 text-sm text-white" }, "Cerrar")),
      h("div", { className: "mt-5 border-t border-line pt-4" }, h("h4", { className: "mb-2 text-sm font-semibold" }, "Historial"), h(History, { e: det.e, api, nameOf, nonce: det.rev }))),
    form && h(Modal, { label: "Operación", close: () => { setForm(null); setFmsg(null); }, wide: true },
      h("h3", { className: "text-lg font-semibold" }, form._ed ? `Editar ${form.e}` : "Nueva operación"),
      formEditing && h("p", { className: "mt-2 rounded-lg border border-racing bg-racing/10 px-3 py-1.5 text-xs text-racing" }, `${formEditing} también está editando este expediente. Si los dos guardáis, la agenda os avisará.`),
      h("div", { className: "mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4" },
        h(Fld, { k: "e", l: "Nº expediente", form, chg, ph: "BEA260001", ro: !!form._ed || form.folderOnly, span: 2 }),
        h("label", { className: "col-span-2 flex flex-col gap-1 text-xs text-ink/65" }, "Tipo", h("select", { value: form.t, onChange: (e) => chg("t", e.target.value), className: cx(inp, "w-full") }, h("option", { value: "X" }, "Export"), h("option", { value: "I" }, "Import"), h("option", { value: "C" }, "Cross-trade"))),
        h("label", { className: "col-span-2 flex min-w-0 flex-col gap-1 text-xs text-ink/65" }, "AWB (MAWB)",
          h("input", { value: form.a || "", onChange: (e) => chg("a", e.target.value), placeholder: "157-12345678", className: cx(inp, "w-full font-mono") }),
          fm && h("span", { className: cx("text-[11px]", fm.bad || (!fm.empty && !fm.ok) ? "text-racing" : "text-ink/55") }, fm.empty ? "Prefijo de 3 dígitos + 8 dígitos" : fm.bad ? fm.msg : !fm.ok ? `Dígito de control: debería acabar en ${fm.cd}` : fm.car ? `✓ ${fm.car.n}` : "✓ Prefijo sin aerolínea registrada")),
        h(Fld, { k: "c", l: "Aerolínea (IATA)", form, chg, ph: "QR" }),
        h(Fld, { k: "vu", l: "Vuelos", form, chg, ph: "QR138 / QR165" }),
        h(Fld, { k: "o", l: "Origen (IATA)", form, chg, ph: "BCN" }),
        h(Fld, { k: "d", l: "Destino (IATA)", form, chg, ph: "KUL" }),
        h(Fld, { k: "pz", l: "Bultos", form, chg, ph: "7", type: "text", im: "numeric" }),
        h(Fld, { k: "kg", l: "Kg", form, chg, ph: "160", type: "text", im: "decimal" }),
        h(Fld, { k: "s", l: "Fecha de salida", form, chg, type: "date" }),
        h(Fld, { k: "hs", l: "Hora salida (local)", form, chg, type: "time" }),
        h(Fld, { k: "l", l: "Fecha de llegada", form, chg, type: "date" }),
        h(Fld, { k: "hl", l: "Hora llegada (local)", form, chg, type: "time" }),
        h("label", { className: "col-span-2 flex items-center gap-2 text-xs text-ink/70 sm:col-span-4" }, h("input", { type: "checkbox", checked: !!form.lp, onChange: (e) => chg("lp", e.target.checked) }), "Llegada pendiente de confirmar"),
        h(Fld, { k: "cl", l: "Cliente (SOLPORT)", form, chg, span: 2 }),
        h("label", { className: "flex flex-col gap-1 text-xs text-ink/65" }, "Responsable", h("select", { value: form.resp || "", onChange: (e) => chg("resp", e.target.value || null), className: cx(inp, "w-full") }, h("option", { value: "" }, "— Sin asignar —"), activePeople.map((p) => h("option", { key: p.id, value: p.id }, p.full_name || p.email)))),
        h("label", { className: "flex flex-col gap-1 text-xs text-ink/65" }, "Estado", h("select", { value: form.st, onChange: (e) => chg("st", e.target.value), className: cx(inp, "w-full") }, h("option", null, "Activo"), h("option", null, "Ultimado"), h("option", null, "Cancelado"))),
        h("label", { className: "col-span-2 flex flex-col gap-1 text-xs text-ink/65 sm:col-span-4" }, "Notas operativas (LAT, discrepancias, temperatura; sin importes ni datos personales)", h("textarea", { rows: 3, value: form.n || "", onChange: (e) => chg("n", e.target.value), className: cx(inp, "w-full") }))),
      h(Msg, { m: fmsg }),
      h("div", { className: "mt-5 flex justify-end gap-2" },
        h("button", { onClick: () => { setForm(null); setFmsg(null); }, className: btnW }, "Cancelar"),
        h("button", { onClick: save, disabled: busy, className: btnR }, busy ? "Guardando…" : form._ok ? "Guardar igualmente" : "Guardar"))),
    imp && h(Modal, { label: "Importar CSV", close: () => setImp(null) },
      h("h3", { className: "text-lg font-semibold" }, "Importar ", h("span", { className: "font-mono text-base" }, imp.name)),
      h("p", { className: "mt-2 text-sm text-ink/70" }, `${imp.rows.length} expedientes válidos: ${imp.nNew} nuevos y ${imp.rows.length - imp.nNew} que actualizan uno existente. Las columnas que no vengan en el archivo se conservan.`),
      imp.errs.length > 0 && h(Msg, { m: { t: "err", m: [`${imp.errs.length} filas no se importarán:`, ...imp.errs.slice(0, 8), ...(imp.errs.length > 8 ? [`…y ${imp.errs.length - 8} más`] : [])] } }),
      imp.warns.length > 0 && h(Msg, { m: { t: "warn", m: ["Revisa también:", ...imp.warns.slice(0, 8), ...(imp.warns.length > 8 ? [`…y ${imp.warns.length - 8} más`] : [])] } }),
      h("div", { className: "mt-5 flex justify-end gap-2" }, h("button", { onClick: () => setImp(null), className: btnW }, "Cancelar"),
        imp.rows.length > 0 && h("button", { onClick: doImp, disabled: busy, className: btnR }, busy ? "Importando…" : `Importar ${imp.rows.length}`))),
    mail && h(Mail, { o: mail, close: () => setMail(null), flash }),
    acct && h(Modal, { label: "Mi cuenta", close: () => setAcct(false) },
      h("h3", { className: "text-lg font-semibold" }, "Mi cuenta"),
      h("p", { className: "mt-0.5 font-mono text-xs text-ink/60" }, me.email, " · ", me.role),
      h("form", { onSubmit: saveName, className: "mt-4 flex items-end gap-2" },
        h("label", { className: "flex min-w-0 flex-1 flex-col gap-1 text-xs text-ink/65" }, "Nombre y apellido", h("input", { value: anm, onChange: (e) => setAnm(e.target.value), maxLength: 80, className: cx(inp, "w-full") })),
        h("button", { className: btnW }, "Guardar")),
      PWD && h("form", { onSubmit: savePw, className: "mt-5 border-t border-line pt-4" },
        h("p", { className: "text-sm font-medium" }, "Cambiar contraseña"),
        h("label", { className: "mt-2 flex flex-col gap-1 text-xs text-ink/65" }, "Nueva contraseña (mínimo 10, letras y números)", h("input", { type: "password", autoComplete: "new-password", value: np, onChange: (e) => setNp(e.target.value), className: cx(inp, "w-full") })),
        h("label", { className: "mt-2 flex flex-col gap-1 text-xs text-ink/65" }, "Repítela", h("input", { type: "password", autoComplete: "new-password", value: np2, onChange: (e) => setNp2(e.target.value), className: cx(inp, "w-full") })),
        h("div", { className: "mt-3 flex justify-end" }, h("button", { disabled: abusy, className: btnR }, abusy ? "Guardando…" : "Cambiar contraseña"))),
      h(Msg, { m: amsg }),
      h("div", { className: "mt-5 flex justify-end" }, h("button", { onClick: () => setAcct(false), className: btnW }, "Cerrar"))),
    askName && h(Modal, { label: "Tu nombre", close: () => setAskName(false) },
      h("h3", { className: "text-lg font-semibold" }, "¡Bienvenido a la agenda!"),
      h("p", { className: "mt-1 text-sm text-ink/65" }, "¿Cómo te llamas? Así tus compañeros sabrán quién hace cada cambio."),
      h("form", { onSubmit: (e) => { e.preventDefault(); if (!nm.trim()) return; api.setName(nm.trim()).then(() => { setAskName(false); flash("¡Listo!"); }, (er) => flash(errText(er))); } },
        h("input", { value: nm, onChange: (e) => setNm(e.target.value), placeholder: "Nombre y apellido", maxLength: 80, className: cx(inp, "mt-4 w-full py-2 text-base") }),
        h("div", { className: "mt-5 flex justify-end gap-2" }, h("button", { type: "button", onClick: () => setAskName(false), className: btnW }, "Más tarde"), h("button", { className: btnR }, "Guardar")))),
    h("p", { role: "status", className: cx("no-print pointer-events-none fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-full bg-ink px-4 py-2 text-sm text-white transition-opacity duration-200", msg ? "opacity-100" : "opacity-0") }, msg));
}
function Fld({ k, l, form, chg, ph, type, ro, span, im }) {
  return h("label", { className: cx("flex min-w-0 flex-col gap-1 text-xs text-ink/65", span === 2 && "col-span-2") }, l,
    h("input", { type: type || "text", inputMode: im, value: form[k] ?? "", readOnly: !!ro, placeholder: ph, onChange: (e) => chg(k, e.target.value), className: cx(inp, "w-full", ro && "text-ink/50", (k === "e" || k === "vu") && "font-mono") }));
}

function App() {
  const A = useAgenda();
  if (A.phase === "boot") return h("p", { className: "p-10 text-center text-sm text-ink/60" }, "Cargando la agenda…");
  if (A.phase === "setup") return h(Notice, { title: "Falta la configuración" }, h("p", { className: "mt-2 text-sm text-ink/70" }, "Esta copia de la agenda no tiene todavía la dirección y la clave pública de Supabase en ", h("code", null, "config.js"), ". Sigue la guía ", h("b", null, "docs/PUESTA_EN_MARCHA.md"), " del repositorio."), h("a", { href: "?demo", className: cx(btnW, "mt-5 inline-flex") }, "Ver la demostración"));
  if (A.phase === "login") return h(PWD ? Login : CodeLogin, { api: A.api });
  if (A.phase === "inactive") return h(Notice, { title: "Esperando aprobación" },
    h("p", { className: "mt-2 text-sm text-ink/70" }, "Tu cuenta ", h("b", { className: "text-ink" }, (A.me && A.me.email) || ""), " está creada, pero todavía no tiene acceso a la agenda."),
    h("p", { className: "mt-2 text-sm text-ink/70" }, "Un administrador del departamento aéreo tiene que aprobarla en «Equipo». Esta pantalla se abrirá sola cuando lo haga."),
    h("button", { onClick: () => A.api.recheck(), className: cx(btnR, "mt-5 w-full py-2.5") }, "Comprobar ahora"),
    h("button", { onClick: () => A.api.signOut(), className: cx(btnW, "mt-2 w-full") }, "Salir"));
  if (A.phase === "error") return h(Notice, { title: "No se ha podido abrir la agenda" }, h("p", { className: "mt-2 text-sm text-ink/70" }, A.err || "Error desconocido."), h("button", { onClick: () => location.reload(), className: cx(btnR, "mt-5 w-full py-2.5") }, "Reintentar"), h("button", { onClick: () => A.api.signOut().finally(() => location.reload()), className: cx(btnW, "mt-2 w-full") }, "Salir"));
  return h(Main, { A, key:A.me.id });
}

ReactDOM.createRoot(document.getElementById("root")).render(h(App));
}
