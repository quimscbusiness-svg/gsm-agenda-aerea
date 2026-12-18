// Servidor de PRUEBAS que imita Supabase sobre la migración real (PGlite):
// Auth por código (siempre 123456), RPC, lecturas con RLS, cambios en tiempo real y presencia (SSE).
// Solo para tests: node tests/e2e/fake-server.mjs [puerto]
import http from "node:http";
import { readFileSync, readdirSync, existsSync, statSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";

import { fileURLToPath } from "node:url";
const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const PORT = Number(process.argv[2] || 8899);
const db = new PGlite();
const STUB = `
create role anon nologin; create role authenticated nologin; create role supabase_auth_admin nologin; create role service_role nologin;
create schema auth;
create table auth.users (id uuid primary key default gen_random_uuid(), email text unique, raw_user_meta_data jsonb default '{}'::jsonb, created_at timestamptz default now());
create function auth.uid() returns uuid language sql stable as $$ select nullif(coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb ->> 'sub', '')::uuid $$;
create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
grant usage on schema auth to anon, authenticated; grant execute on all functions in schema auth to anon, authenticated;
grant usage on schema public to anon, authenticated;
create schema realtime; create table realtime.messages (id bigserial primary key, topic text, extension text);
create function realtime.topic() returns text language sql stable as $$ select current_setting('realtime.topic', true) $$;
create publication supabase_realtime;`;
await db.exec(STUB);
for (const f of readdirSync(join(ROOT, "supabase/migrations")).filter((f) => f.endsWith(".sql")).sort()) await db.exec(readFileSync(join(ROOT, "supabase/migrations", f), "utf8"));

const tokens = new Map(); // token -> {id,email}
const passwords = new Map(); // email -> contraseña (solo pruebas)
const clients = new Set(); // SSE {res, user}
const presence = new Map(); // key -> {meta, user}
let snap = { ops: new Map(), profiles: new Map() };

const as = (user, sql, params = []) => db.transaction(async (tx) => {
  await tx.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: user.id, email: user.email, role: "authenticated" })]);
  await tx.query("set local role authenticated");
  return tx.query(sql, params);
});
const send = (res, code, obj) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(obj)); };
const body = (req) => new Promise((r) => { let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => { try { r(b ? JSON.parse(b) : {}); } catch { r({}); } }); });
const userOf = (req, url) => tokens.get((req.headers.authorization || "").replace(/^Bearer /, "") || url.searchParams.get("token"));
const pgErr = (e) => ({ message: e.message, code: e.code || "P0001" });

async function emitChanges() {
  const ops = new Map((await db.query("select to_jsonb(r_) j from public.ops r_")).rows.map((r) => [r.j.e, r.j]));
  const profs = new Map((await db.query("select to_jsonb(r_) j from public.profiles r_")).rows.map((r) => [r.j.id, r.j]));
  const ev = [];
  for (const [k, v] of ops) { const o = snap.ops.get(k); if (!o) ev.push({ table: "ops", eventType: "INSERT", new: v, old: {} }); else if (o.rev !== v.rev) ev.push({ table: "ops", eventType: "UPDATE", new: v, old: { e: k } }); }
  for (const k of snap.ops.keys()) if (!ops.has(k)) ev.push({ table: "ops", eventType: "DELETE", new: {}, old: { e: k } });
  for (const [k, v] of profs) { const o = snap.profiles.get(k); if (!o || JSON.stringify(o) !== JSON.stringify(v)) ev.push({ table: "profiles", eventType: o ? "UPDATE" : "INSERT", new: v, old: {} }); }
  snap = { ops, profiles: profs };
  for (const c of clients) {
    const member = (await as(c.user, "select public.is_member() m")).rows[0].m;
    if (member) for (const e of ev) c.res.write(`data: ${JSON.stringify({ type: "postgres_changes", ...e })}\n\n`);
  }
}
const pushPresence = () => {
  const state = {}; for (const [k, v] of presence) state[k] = [v.meta];
  for (const c of clients) c.res.write(`data: ${JSON.stringify({ type: "presence", state })}\n\n`);
};
await emitChanges();

const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css", ".png": "image/png", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".txt": "text/plain" };
http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const p = url.pathname;
  try {
    if (p === "/sb/auth/otp" && req.method === "POST") {
      const { email } = await body(req);
      const ex = await db.query("select id from auth.users where lower(email) = lower($1)", [email]);
      if (!ex.rows.length) {
        try { await db.query("insert into auth.users (email) values (lower($1))", [email]); await emitChanges(); }
        catch (e) { return send(res, 500, { code: "unexpected_failure", message: "Database error saving new user" }); }
      }
      return send(res, 200, {});
    }
    if (p === "/sb/auth/verify" && req.method === "POST") {
      const { email, token } = await body(req);
      if (token !== "123456") return send(res, 403, { code: "otp_expired", message: "Token has expired or is invalid" });
      const u = (await db.query("select id, email from auth.users where lower(email) = lower($1)", [email])).rows[0];
      if (!u) return send(res, 403, { code: "otp_expired", message: "Token has expired or is invalid" });
      const t = randomUUID(); tokens.set(t, u);
      return send(res, 200, { access_token: t, user: u });
    }
    // Acceso con contraseña (imita a Supabase Auth).
    if (p === "/sb/auth/password" && req.method === "POST") {
      const { email, password } = await body(req), e = String(email || "").toLowerCase();
      const u = (await db.query("select id, email from auth.users where lower(email) = $1", [e])).rows[0];
      if (!u || passwords.get(e) !== password) return send(res, 400, { code: "invalid_credentials", message: "Invalid login credentials" });
      const t = randomUUID(); tokens.set(t, u);
      return send(res, 200, { access_token: t, user: u });
    }
    if (p === "/sb/auth/user" && req.method === "PUT") {
      const u = userOf(req, url); if (!u) return send(res, 401, { message: "JWT expired" });
      const { password } = await body(req);
      if (passwords.get(u.email) === password) return send(res, 422, { code: "same_password", message: "New password should be different from the old password." });
      passwords.set(u.email, password); return send(res, 200, { user: u });
    }
    // Copia de la función Edge «cuentas» (mismas reglas y mensajes) sobre la misma base de datos.
    if (p === "/sb/functions/v1/cuentas" && req.method === "POST") {
      const b = await body(req);
      const fail = (code, error, message) => send(res, code, { error, message });
      const emailOk = (e) => /^[a-z0-9._%+-]+@gsmsa\.es$/.test(e);
      if (b.action === "registro") {
        const email = String(b.email || "").trim().toLowerCase(), pw = String(b.password || ""), name = String(b.name || "").trim().slice(0, 80);
        if (!emailOk(email)) return fail(400, "domain", "Usa tu correo corporativo @gsmsa.es.");
        if (pw.length < 10 || !/[A-Za-z]/.test(pw) || !/[0-9]/.test(pw)) return fail(400, "weak_password", "La contraseña debe tener al menos 10 caracteres.");
        if (name.length < 2) return fail(400, "name", "Escribe tu nombre y apellido.");
        if ((await db.query("select public.pending_signups() n")).rows[0].n >= 25) return fail(429, "too_many_pending", "Hay demasiadas cuentas esperando aprobación.");
        if ((await db.query("select 1 from auth.users where lower(email) = $1", [email])).rows.length) return fail(409, "email_exists", "Ya hay una cuenta con ese correo. Entra con tu contraseña o pide a un administrador que te la restablezca.");
        let id;
        try { id = (await db.query("insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id", [email, { full_name: name }])).rows[0].id; }
        catch (e) { return fail(400, "domain", "Solo pueden registrarse cuentas @gsmsa.es."); }
        passwords.set(email, pw); await emitChanges();
        const pr = (await db.query("select active, role from public.profiles where id = $1", [id])).rows[0];
        return send(res, 201, { ok: true, active: pr.active, role: pr.role });
      }
      if (b.action === "restablecer") {
        const u = userOf(req, url); if (!u) return fail(401, "auth", "Tienes que entrar en la agenda.");
        const me = (await db.query("select id, email, role, active from public.profiles where id = $1", [u.id])).rows[0];
        if (!me || me.role !== "admin" || !me.active) return fail(403, "forbidden", "Solo un administrador puede restablecer contraseñas.");
        const t = (await db.query("select id, email from public.profiles where id = $1", [String(b.user_id || "")])).rows[0];
        if (!t) return fail(404, "user", "Ese usuario no existe.");
        if (t.id === me.id) return fail(400, "self", "Tu propia contraseña la cambias en «Mi cuenta».");
        const pw = "Temp-" + randomUUID().slice(0, 8) + "-42"; passwords.set(t.email, pw);
        await db.query("insert into public.audit_log (user_id, user_email, action, entity, key) values ($1, $2, 'user.password_reset', 'user', $3)", [me.id, me.email, t.email]);
        return send(res, 200, { ok: true, password: pw });
      }
      return fail(400, "action", "Acción desconocida.");
    }
    if (p.startsWith("/sb/rpc/") && req.method === "POST") {
      const u = userOf(req, url); if (!u) return send(res, 401, { message: "JWT expired", code: "PGRST301" });
      const fn = p.slice(8).replace(/[^a-z_]/g, ""), args = await body(req), keys = Object.keys(args);
      try {
        const r = await as(u, `select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(", ")}) as r`, keys.map((k) => args[k]));
        send(res, 200, r.rows[0].r ?? null);
        if (fn !== "me" && fn !== "gsm_folders") emitChanges();
      } catch (e) { send(res, 400, pgErr(e)); }
      return;
    }
    if (p.startsWith("/sb/rest/") && req.method === "GET") {
      const u = userOf(req, url); if (!u) return send(res, 401, { message: "JWT expired" });
      const table = { ops: "ops", profiles: "profiles", audit_log: "audit_log" }[p.slice(9)];
      if (!table) return send(res, 404, { message: "not found" });
      const where = [], params = [];
      for (const [k, v] of url.searchParams) if (k.startsWith("eq.")) { params.push(v); where.push(`${k.slice(3).replace(/[^a-z_]/g, "")} = $${params.length}`); }
      const order = (url.searchParams.get("order") || "").split(".");
      const sql = `select to_jsonb(r_) j from public.${table} r_${where.length ? " where " + where.join(" and ") : ""}${order[0] ? ` order by ${order[0].replace(/[^a-z_]/g, "")} ${order[1] === "desc" ? "desc" : "asc"}` : ""} limit ${Number(url.searchParams.get("limit")) || 10000}`;
      try { send(res, 200, (await as(u, sql, params)).rows.map((r) => r.j)); } catch (e) { send(res, 400, pgErr(e)); }
      return;
    }
    if (p === "/sb/realtime") {
      const u = userOf(req, url); if (!u) return send(res, 401, {});
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
      res.write(`data: ${JSON.stringify({ type: "status", status: "SUBSCRIBED" })}\n\n`);
      const c = { res, user: u, key: url.searchParams.get("key") };
      clients.add(c);
      req.on("close", () => { clients.delete(c); if (c.key) { presence.delete(c.key); pushPresence(); } });
      return;
    }
    if (p === "/sb/presence" && req.method === "POST") {
      const u = userOf(req, url); if (!u) return send(res, 401, {});
      const { key, meta } = await body(req); presence.set(key, { meta, user: u }); pushPresence();
      return send(res, 200, {});
    }
    // Ficheros del sitio; supabase.js se sustituye por el cliente falso y config.js apunta aquí.
    if (p === "/config.js") { res.writeHead(200, { "Content-Type": MIME[".js"] }); return res.end(`window.GSM_CONFIG={supabaseUrl:"http://localhost:${PORT}/sb",supabaseKey:"sb_publishable_test",allowedDomain:"gsmsa.es",pollSeconds:30};`); }
    if (p === "/assets/vendor/supabase.js") { res.writeHead(200, { "Content-Type": MIME[".js"] }); return res.end(readFileSync(new URL("./fake-supabase-client.js", import.meta.url))); }
    const f = normalize(join(ROOT, p === "/" ? "index.html" : decodeURIComponent(p)));
    if (!f.startsWith(ROOT) || !existsSync(f) || statSync(f).isDirectory()) return send(res, 404, {});
    res.writeHead(200, { "Content-Type": MIME[extname(f)] || "application/octet-stream" }); res.end(readFileSync(f));
  } catch (e) { console.error(e); send(res, 500, { message: String(e) }); }
}).listen(PORT, "localhost", () => console.log("fake supabase on", PORT));
